/**
 * Gemini Flash-Lite pricing baseline (USD per 1M tokens) used strictly for transparent cost estimation.
 * Override with CROSSTRAIL_INPUT_USD_PER_1M / CROSSTRAIL_OUTPUT_USD_PER_1M if using another model.
 */
export const DEFAULT_INPUT_USD_PER_1M = Number(process.env.CROSSTRAIL_INPUT_USD_PER_1M || 0.1);
export const DEFAULT_OUTPUT_USD_PER_1M = Number(process.env.CROSSTRAIL_OUTPUT_USD_PER_1M || 0.4);

function estimateTokens(text) {
  return Math.max(1, Math.ceil(String(text || '').length / 4));
}

function estimateUsd(inputTokens, outputTokens) {
  const cost =
    (inputTokens / 1_000_000) * DEFAULT_INPUT_USD_PER_1M +
    (outputTokens / 1_000_000) * DEFAULT_OUTPUT_USD_PER_1M;
  return Number(cost.toFixed(6));
}

function resolveGeminiKey() {
  const key = process.env.GEMINI_API_KEY;
  return key && key.trim() ? key.trim() : null;
}

export class ReasoningLLM {
  constructor({ live = false, model = process.env.CROSSTRAIL_LLM_MODEL || 'gemini-3.1-flash-lite-preview' } = {}) {
    this.live = Boolean(live);
    this.model = model;
    this.apiKey = this.live ? resolveGeminiKey() : null;
    this.minIntervalMs = Number(process.env.CROSSTRAIL_LLM_PACING_MS || 2200);
    this.lastCallAt = 0;
    this.usage = {
      calls: 0,
      live_calls: 0,
      adjudication_calls: 0,
      live_adjudication_calls: 0,
      narrative_calls: 0,
      live_narrative_calls: 0,
      input_tokens: 0,
      output_tokens: 0,
      adjudication_prompt_tokens: 0,
      adjudication_output_tokens: 0,
      baseline_raw_prompt_tokens: 0,
    };
  }

  isLiveReady() {
    return Boolean(this.live && this.apiKey);
  }

  async _callGemini(body, maxRetries = 3) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const waitMs = Math.max(0, this.lastCallAt + this.minIntervalMs - Date.now());
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      this.lastCallAt = Date.now();
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(25000),
      });
      if (resp.ok) {
        return await resp.json();
      }
      if ((resp.status === 429 || resp.status === 503) && attempt < maxRetries) {
        const retryAfterSec = Number(resp.headers.get('retry-after') || 0);
        const backoffMs = retryAfterSec > 0 ? retryAfterSec * 1000 : (attempt + 1) * 5000;
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }
      throw new Error(`Gemini HTTP ${resp.status}`);
    }
    throw new Error('Gemini retries exhausted');
  }

  getEfficiencySummary() {
    const mekoPrompt = this.usage.adjudication_prompt_tokens;
    const rawBaseline = this.usage.baseline_raw_prompt_tokens;
    const saved = Math.max(0, rawBaseline - mekoPrompt);
    const savedPct = rawBaseline > 0 ? Number(((saved / rawBaseline) * 100).toFixed(1)) : 0;
    return {
      model: this.isLiveReady() ? `live:${this.model}` : 'grounded-policy',
      adjudication_calls: this.usage.adjudication_calls,
      live_adjudication_calls: this.usage.live_adjudication_calls,
      narrative_calls: this.usage.narrative_calls,
      live_narrative_calls: this.usage.live_narrative_calls,
      meko_prompt_tokens: mekoPrompt,
      baseline_raw_prompt_tokens: rawBaseline,
      llm_tokens_saved: saved,
      llm_saved_pct: savedPct,
      total_input_tokens: this.usage.input_tokens,
      total_output_tokens: this.usage.output_tokens,
      estimated_cost_usd_with_meko: estimateUsd(this.usage.input_tokens, this.usage.output_tokens),
      estimated_cost_usd_without_meko: estimateUsd(
        Math.max(this.usage.input_tokens, rawBaseline + (this.usage.input_tokens - mekoPrompt)),
        this.usage.output_tokens
      ),
      rates_usd_per_1m: {
        input: DEFAULT_INPUT_USD_PER_1M,
        output: DEFAULT_OUTPUT_USD_PER_1M,
      },
    };
  }

  /**
   * Real LLM agent turn adjudication using strictly Meko-curated context + compact PostgreSQL facts.
   * Also accounts for the exact raw baseline prompt size that would be required without Meko filtering.
   */
  async adjudicateTurn({
    agent,
    event,
    single,
    pgFacts,
    priorRiskSignals,
    benignAdvisories,
    promotedHits,
    playbookHits,
    baselineRawChars,
  }) {
    const compactContext = {
      agent,
      channel: event.channel,
      event_type: event.event_type,
      account_id: event.account_id,
      asn: event.asn,
      city: event.city,
      country: event.country,
      device_fingerprint: event.device_fingerprint,
      amount_usd: event.amount_usd || 0,
      beneficiary_iban: event.beneficiary_iban || null,
      support_text: event.support_text ? String(event.support_text).slice(0, 220) : null,
      single_channel_score: single.localScore,
      single_channel_signals: single.reasons,
      postgres_facts: pgFacts,
      meko_raw_signals: priorRiskSignals.slice(0, 3).map((m) => ({
        agent: m.agent_id,
        account_id: m.metadata?.account_id || null,
        score: Number((m.score || 0).toFixed(3)),
        memory: String(m.memory || '').slice(0, 220),
      })),
      meko_travel_advisories: benignAdvisories.slice(0, 1).map((m) => String(m.memory || '').slice(0, 180)),
      meko_promoted_ttps: promotedHits.slice(0, 2).map((h) => ({
        rerank_score: h.rerank_score !== undefined ? Number(h.rerank_score.toFixed(3)) : null,
        distance: h.distance !== undefined ? Number(h.distance.toFixed(3)) : null,
        pattern: String(h.chunk_text || '').slice(0, 240),
      })),
      meko_playbooks: playbookHits.slice(0, 2).map((h) => ({
        rerank_score: h.rerank_score !== undefined ? Number(h.rerank_score.toFixed(3)) : null,
        excerpt: String(h.chunk_text || '').slice(0, 220),
      })),
    };

    const prompt = [
      `You are ${agent} inside CrossTrail, a multi-agent banking account-takeover defense system.`,
      'Evaluate the current event using ONLY the PostgreSQL facts and Meko retrieved context below.',
      'Return strict JSON with keys:',
      '- verdict: "ALLOW" | "STEP_UP" | "BLOCK"',
      '- confidence: number between 0 and 1',
      '- promoted_ttp_matched: boolean (true ONLY when a retrieved entry in meko_promoted_ttps semantically matches the tactic, channel abuse, or fraud-ring indicator in THIS event, including paraphrased variants across accounts)',
      '- matched_ttp_code: string or null (exact TTP-* code from meko_promoted_ttps if matched, else null)',
      '- cited_playbook: string or null (playbook name/number if relevant)',
      '- rationale: one concise plain-English sentence (no em dashes, under 35 words)',
      'Policy rules:',
      '1. Never BLOCK a customer whose device is trusted and who is paying an established beneficiary (settled >= 3) or resetting password from home ASN with zero prior cross-channel risk signals.',
      '2. Recommend BLOCK when 2+ independent channel signals corroborate takeover, or when a strong local anomaly matches a promoted cross-account TTP or shared mule/emulator join.',
      `Context JSON:\n${JSON.stringify(compactContext)}`,
    ].join('\n');

    const baselineRawTokens = estimateTokens(prompt) + Math.ceil((baselineRawChars || 18000) / 4);

    if (this.isLiveReady()) {
      try {
        const data = await this._callGemini({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 220,
            responseMimeType: 'application/json',
          },
        });
        const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const parsed = JSON.parse(rawText);
        const u = data?.usageMetadata || {};
        const promptToks = u.promptTokenCount || estimateTokens(prompt);
        const outToks = u.candidatesTokenCount || estimateTokens(rawText);

        this.usage.calls += 1;
        this.usage.live_calls += 1;
        this.usage.adjudication_calls += 1;
        this.usage.live_adjudication_calls += 1;
        this.usage.input_tokens += promptToks;
        this.usage.output_tokens += outToks;
        this.usage.adjudication_prompt_tokens += promptToks;
        this.usage.adjudication_output_tokens += outToks;
        this.usage.baseline_raw_prompt_tokens += baselineRawTokens;

        const verdict = ['ALLOW', 'STEP_UP', 'BLOCK'].includes(parsed?.verdict) ? parsed.verdict : 'STEP_UP';
        return {
          verdict,
          confidence: Number(Math.min(1, Math.max(0, Number(parsed?.confidence ?? 0.8))).toFixed(2)),
          promoted_ttp_matched: Boolean(parsed?.promoted_ttp_matched),
          matched_ttp_code: parsed?.matched_ttp_code ? String(parsed.matched_ttp_code).slice(0, 48) : null,
          cited_playbook: parsed?.cited_playbook ? String(parsed.cited_playbook).slice(0, 64) : null,
          rationale: String(parsed?.rationale || 'Evaluated against Meko shared signals and PostgreSQL facts.')
            .replace(/\u2014/g, ', ')
            .replace(/\s+/g, ' ')
            .trim(),
          source: `live:${this.model}`,
          prompt_tokens: promptToks,
          output_tokens: outToks,
          baseline_raw_tokens: baselineRawTokens,
          llm_tokens_saved: Math.max(0, baselineRawTokens - promptToks),
        };
      } catch {
        // Fall through cleanly to grounded deterministic adjudication if API fails or quota is absent
      }
    }

    // Grounded deterministic adjudication (offline / zero-API-quota mode)
    const promptToks = estimateTokens(prompt);
    const outToks = 48;
    this.usage.calls += 1;
    this.usage.adjudication_calls += 1;
    this.usage.input_tokens += promptToks;
    this.usage.output_tokens += outToks;
    this.usage.adjudication_prompt_tokens += promptToks;
    this.usage.adjudication_output_tokens += outToks;
    this.usage.baseline_raw_prompt_tokens += baselineRawTokens;

    const topPromoted = promotedHits[0];
    const promotedMatched = Boolean(
      topPromoted &&
        ((topPromoted.rerank_score !== undefined && topPromoted.rerank_score >= 0.65) ||
          (topPromoted.rerank_score === undefined && (topPromoted.distance ?? 1) <= 0.5))
    );
    const codeMatch = topPromoted ? String(topPromoted.chunk_text || '').match(/TTP-[A-Z0-9-]+/) : null;
    const pbMatch = playbookHits[0]
      ? String(playbookHits[0].chunk_text || '').match(/Playbook\s+\d+[^.\n]*/i)
      : null;

    const verdict =
      promotedMatched || (priorRiskSignals.length > 0 && single.localScore >= 32)
        ? 'BLOCK'
        : single.localScore >= 50 || priorRiskSignals.length > 0
          ? 'STEP_UP'
          : 'ALLOW';

    return {
      verdict,
      confidence: promotedMatched ? 0.91 : priorRiskSignals.length > 0 ? 0.86 : 0.78,
      promoted_ttp_matched: promotedMatched,
      matched_ttp_code: promotedMatched && codeMatch ? codeMatch[0] : null,
      cited_playbook: pbMatch ? pbMatch[0].slice(0, 64) : null,
      rationale: promotedMatched
        ? `Matched promoted Meko TTP (${codeMatch ? codeMatch[0] : 'collective signature'}) with single-channel risk ${single.localScore}/100.`
        : priorRiskSignals.length > 0
          ? `Correlated ${priorRiskSignals.length} prior Meko cross-channel signal(s) with local risk ${single.localScore}/100.`
          : `Evaluated local risk ${single.localScore}/100 against PostgreSQL baseline and policy rules.`,
      source: 'grounded-policy',
      prompt_tokens: promptToks,
      output_tokens: outToks,
      baseline_raw_tokens: baselineRawTokens,
      llm_tokens_saved: Math.max(0, baselineRawTokens - promptToks),
    };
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
        const data = await this._callGemini({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.15, maxOutputTokens: 180 },
        });
        const text = (data?.candidates?.[0]?.content?.parts?.[0]?.text || '')
          .replace(/\u2014/g, ', ')
          .replace(/\s+/g, ' ')
          .trim();
        const u = data?.usageMetadata || {};
        const promptToks = u.promptTokenCount || estimateTokens(prompt);
        const outToks = u.candidatesTokenCount || estimateTokens(text);
        this.usage.calls += 1;
        this.usage.live_calls += 1;
        this.usage.narrative_calls += 1;
        this.usage.live_narrative_calls += 1;
        this.usage.input_tokens += promptToks;
        this.usage.output_tokens += outToks;
        if (text.length > 30) {
          return { text, source: `live:${this.model}`, prompt_tokens: promptToks, output_tokens: outToks };
        }
      } catch {
        // Fall through cleanly to grounded deterministic summary if API rate-limits
      }
    }

    const chain = agentTurns.map((t) => `${t.agent} (${t.channel}: ${t.signalSummary})`).join('; ');
    const intelNote = mekoHits.some((h) => h.source === 'confirmed_intel')
      ? 'Meko confirmed-intel search matched a previously promoted attacker signature across accounts.'
      : mekoHits.length > 0
        ? `Meko context_search connected ${mekoHits.length} prior cross-channel items and playbook rules.`
        : 'PostgreSQL baseline checks confirmed trusted device and beneficiary history with zero risk signals.';

    const outcomeLine =
      verdict === 'BLOCK'
        ? `CrossTrail froze ${scenario.account_id} ${stepsEarly} step(s) before the $${scenario.amount_at_risk_usd.toLocaleString('en-US')} transfer could clear.`
        : verdict === 'STEP_UP'
          ? `CrossTrail applied a soft passkey step-up on ${scenario.account_id} without freezing the account.`
          : `CrossTrail allowed the $${scenario.amount_at_risk_usd.toLocaleString('en-US')} activity on ${scenario.account_id} with zero customer disruption.`;

    const text = `Verdict ${verdict} at risk score ${riskScore}/100 for ${scenario.account_id}. ${intelNote} Evidence chain: ${chain}. ${outcomeLine}`;
    const promptToks = estimateTokens(prompt);
    const outToks = estimateTokens(text);
    this.usage.calls += 1;
    this.usage.narrative_calls += 1;
    this.usage.input_tokens += promptToks;
    this.usage.output_tokens += outToks;
    return { text, source: 'grounded-policy', prompt_tokens: promptToks, output_tokens: outToks };
  }
}
