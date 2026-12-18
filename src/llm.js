import { readFileSync, existsSync } from 'node:fs';

/**
 * Resolve Gemini API key from environment or OpenBot vault path if live LLM reasoning is requested.
 */
function resolveGeminiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY.trim();
  const vaultPath =
    '/home/openbot/.config/OpenBot/agent-api-keys/.vault/agent-153f74da-774e-4d31-a556-108c9fdf815e/GEMINI_API_KEY';
  if (existsSync(vaultPath)) {
    const val = readFileSync(vaultPath, 'utf8').trim();
    if (val) return val;
  }
  return null;
}

export class ReasoningLLM {
  constructor({ live = false, model = process.env.CROSSTRAIL_LLM_MODEL || 'gemini-3.1-flash-lite-preview' } = {}) {
    this.live = Boolean(live);
    this.model = model;
    this.apiKey = this.live ? resolveGeminiKey() : null;
    this.usage = { calls: 0, input_tokens: 0, output_tokens: 0, live_calls: 0 };
  }

  isLiveReady() {
    return Boolean(this.live && this.apiKey);
  }

  /**
   * Generate a crisp, plain-English 2-minute auditor explanation and reasoning narrative.
   * Uses real Gemini API when `--live-llm` is active, and deterministic grounded synthesis offline.
   */
  async synthesizeAuditNarrative({ scenario, verdict, riskScore, stepsEarly, sqlFacts, mekoHits, agentTurns }) {
    const prompt = [
      'You are the Lead Fraud Investigator summarizing an account-takeover decision for a non-technical bank compliance auditor.',
      'Write 3 concise plain-English sentences (under 95 words total). Do not use em dashes or marketing buzzwords.',
      'State: (1) the exact verdict and risk score, (2) which channel signals and PostgreSQL facts combined via Meko shared memory, and (3) what concrete outcome happened.',
      `Scenario: ${scenario.scenario_id} (${scenario.title}), Account: ${scenario.account_id}, Amount at risk: $${scenario.amount_at_risk_usd}`,
      `Final verdict: ${verdict} (risk ${riskScore}/100, caught ${stepsEarly} steps before payout)`,
      `PostgreSQL facts: ${JSON.stringify(sqlFacts)}`,
      `Meko retrieved context: ${JSON.stringify(mekoHits.slice(0, 4))}`,
      `Agent turns: ${JSON.stringify(agentTurns.map((t) => ({ agent: t.agent, channel: t.channel, signal: t.signalSummary, score: t.cumulativeScore })))}`,
    ].join('\n');

    if (this.isLiveReady()) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
        const resp = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.15, maxOutputTokens: 180 },
          }),
        });
        if (resp.ok) {
          const data = await resp.json();
          const text = (data?.candidates?.[0]?.content?.parts?.[0]?.text || '')
            .replace(/\u2014/g, ', ')
            .replace(/\s+/g, ' ')
            .trim();
          const u = data?.usageMetadata || {};
          this.usage.calls += 1;
          this.usage.live_calls += 1;
          this.usage.input_tokens += u.promptTokenCount || 0;
          this.usage.output_tokens += u.candidatesTokenCount || 0;
          if (text.length > 30) {
            return { text, source: `live:${this.model}` };
          }
        }
      } catch {
        // Fall through cleanly to grounded deterministic summary if API rate-limits
      }
    }

    // Grounded deterministic narrative built strictly from verified SQL + Meko facts
    const chain = agentTurns.map((t) => `${t.agent} (${t.channel}: ${t.signalSummary})`).join('; ');
    const intelNote = mekoHits.some((h) => h.source === 'confirmed_intel')
      ? 'Meko confirmed-intel search matched a previously promoted attacker signature across accounts.'
      : mekoHits.length > 0
        ? `Meko context_search connected ${mekoHits.length} prior cross-channel items and playbook rules.`
        : 'PostgreSQL baseline checks confirmed trusted device and beneficiary history with zero risk signals.';

    const outcomeLine = verdict === 'BLOCK'
      ? `CrossTrail froze ${scenario.account_id} ${stepsEarly} step(s) before the $${scenario.amount_at_risk_usd.toLocaleString('en-US')} transfer could clear.`
      : verdict === 'STEP_UP'
        ? `CrossTrail applied a soft passkey step-up on ${scenario.account_id} without freezing the account.`
        : `CrossTrail allowed the $${scenario.amount_at_risk_usd.toLocaleString('en-US')} activity on ${scenario.account_id} with zero customer disruption.`;

    const text = `Verdict ${verdict} at risk score ${riskScore}/100 for ${scenario.account_id}. ${intelNote} Evidence chain: ${chain}. ${outcomeLine}`;
    this.usage.calls += 1;
    this.usage.input_tokens += Math.ceil(prompt.length / 4);
    this.usage.output_tokens += Math.ceil(text.length / 4);
    return { text, source: 'grounded-policy' };
  }
}
