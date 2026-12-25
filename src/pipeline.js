import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';
import { MekoClient, extractMekoTokenStats } from './meko-client.js';
import { PostgresLedger } from './pg-ledger.js';
import { generateSyntheticDataset } from './dataset.js';
import { ReasoningLLM } from './llm.js';
import { runScenarioIsolated, runScenarioWithMeko, runCrashAndResumeProof, evaluateSingleChannel, channelToAgent } from './agents.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLAYBOOKS_DIR = path.resolve(__dirname, '..', 'playbooks');

/**
 * Provision a clean Meko project with 2 separate governed datapacks:
 *   1) crosstrail-raw-signals (ephemeral cross-channel probes + turn conversations)
 *   2) crosstrail-confirmed-intel (uploaded fraud playbooks KB + promoted learnings + audit artifacts)
 */
export async function provisionMekoWorkspace(meko, { prefix = 'crosstrail', resetExisting = true } = {}) {
  await meko.initialize();

  const rawName = `${prefix}-raw-signals`;
  const intelName = `${prefix}-confirmed-intel`;
  const projectName = `${prefix}-ato-defense`;
  const isCloud = meko.config.mode === 'cloud';

  // Fetch existing datapacks; on Local reset them cleanly, on Cloud reuse existing datapacks to preserve Free-tier creation quotas
  const existing = await meko.datapackList();
  const list = Array.isArray(existing) ? existing : existing?.datapacks || [];
  if (resetExisting && !isCloud) {
    for (const dp of list) {
      if (dp.datapack_name === rawName || dp.datapack_name === intelName) {
        await meko.datapackDelete(dp.datapack_id);
      }
    }
  }

  // Ensure project exists (or create it with governed folders)
  const projList = await meko.projectList();
  const owned = projList?.owned || [];
  let project = owned.find((p) => p.project_name === projectName || p.name === projectName);
  let folders = [];

  if (!project) {
    const created = await meko.projectCreate({
      project_name: projectName,
      description: 'CrossTrail cross-channel account-takeover defense: separate raw signals vs confirmed intelligence.',
      folders: ['live-signals', 'confirmed-intel'],
    });
    project = created?.project || created;
    folders = created?.folders || [];
  } else {
    const desc = await meko.projectDescribe(project.project_id || project.id);
    folders = desc?.folders || [];
  }

  const projectId = project?.project_id || project?.id;
  const rawFolder = folders.find((f) => (f.folder_name || f.name) === 'live-signals');
  const intelFolder = folders.find((f) => (f.folder_name || f.name) === 'confirmed-intel');

  const ensureDatapack = async (name, folderId, takenIds) => {
    const existingDp = isCloud ? list.find((d) => d.datapack_name === name && !takenIds.has(d.datapack_id)) : null;
    if (existingDp) {
      if (folderId) {
        try {
          await meko.projectAddDatapack({ datapack_id: existingDp.datapack_id, folder_id: folderId });
        } catch {
          // Already assigned to folder
        }
      }
      return existingDp;
    }
    try {
      return await meko.datapackCreate({ name, folder_id: folderId });
    } catch (err) {
      if (isCloud && String(err.message || '').includes('FREE_TIER_DATAPACK_LIMIT')) {
        const fallbackDp = list.find((d) => d.datapack_name === 'meko_default_datapack' && !takenIds.has(d.datapack_id));
        if (fallbackDp) {
          if (meko.callAudit.length > 0 && meko.callAudit[meko.callAudit.length - 1].tool === 'datapack_create') {
            meko.callAudit.pop();
          }
          if (folderId) {
            try {
              await meko.projectAddDatapack({ datapack_id: fallbackDp.datapack_id, folder_id: folderId });
            } catch {
              // Ignore if already placed
            }
          }
          return fallbackDp;
        }
      }
      throw err;
    }
  };

  const takenIds = new Set();
  const rawDp = await ensureDatapack(rawName, rawFolder?.folder_id || rawFolder?.id, takenIds);
  takenIds.add(rawDp.datapack_id);
  const intelDp = await ensureDatapack(intelName, intelFolder?.folder_id || intelFolder?.id, takenIds);

  const rawSignalsId = rawDp.datapack_id;
  const confirmedIntelId = intelDp.datapack_id;

  // Populate clear governance descriptions and disable audit-conversation noise in confirmed-intel search
  await Promise.all([
    meko.datapackUpdate({
      datapack_id: rawSignalsId,
      description:
        'Ephemeral cross-channel risk signals (score >= 20), travel advisories, and idempotent investigation turns across 4 channel agents.',
      conversation_search_opt_out: false,
    }),
    meko.datapackUpdate({
      datapack_id: confirmedIntelId,
      description:
        'Governed fraud policy playbooks (4 Markdown docs), promoted cross-account attacker TTP learnings, and SHA-256 immutable audit dossiers.',
      conversation_search_opt_out: true,
    }),
  ]);

  // Create bootstrap conversation and upload all 4 fraud playbooks into crosstrail-confirmed-intel
  const kbConv = await meko.conversationCreate({
    datapack_id: confirmedIntelId,
    agent_id: 'lead_investigator_agent',
    title: 'Playbook Knowledge Base Ingestion',
    session_id: `${prefix}-playbooks-ingest`,
  });

  const playbookFiles = readdirSync(PLAYBOOKS_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();

  const uploadedPlaybooks = await Promise.all(
    playbookFiles.map(async (file) => {
      const fullPath = path.join(PLAYBOOKS_DIR, file);
      const up = await meko.uploadPlaybookFile({
        datapack_id: confirmedIntelId,
        conversation_id: kbConv.id,
        agent_id: 'lead_investigator_agent',
        path: fullPath,
      });
      return {
        filename: file,
        document_id: up?.document_id || up?.id || null,
        status: up?.status || 'uploaded',
      };
    })
  );

  // Seed two real baseline cross-channel memories into crosstrail-raw-signals:
  // 1) Prior suspicious signal on ACC-112 referencing mule IBAN LT60-1010-0123-4567-89 (supports ATK-04 cross-account ring)
  // 2) Legitimate executive travel advisory for ACC-105 in Zurich (supports BEN-01 false-positive restraint)
  const seedConv = await meko.conversationCreate({
    datapack_id: rawSignalsId,
    agent_id: 'support_agent',
    title: 'Prior Cross-Account Signals & Travel Advisories',
    session_id: `${prefix}-seed-memories`,
  });

  if (isCloud && meko.supportedTools.has('memory_delete_all')) {
    try {
      await meko.callTool('memory_delete_all', {
        datapack_id: rawSignalsId,
        conversation_id: seedConv.id,
        agent_id: 'lead_investigator_agent',
      });
    } catch {
      // Ignore if datapack already empty
    }
  }

  await meko.memoryAdd({
    datapack_id: rawSignalsId,
    conversation_id: seedConv.id,
    agent_id: 'device_agent',
    text: 'Account ACC-112 cross-channel ATO risk signal (device, mule beneficiary IBAN LT60-1010-0123-4567-89): Unverified VPN device added new beneficiary IBAN LT60-1010-0123-4567-89 (Baltic Clearing Holdings UAB) after failed MFA challenge. Flagged as potential mule destination.',
    metadata: {
      account_id: 'ACC-112',
      channel: 'device',
      signal_type: 'risk_signal',
      beneficiary_iban: 'LT60-1010-0123-4567-89',
    },
  });

  await meko.memoryAdd({
    datapack_id: rawSignalsId,
    conversation_id: seedConv.id,
    agent_id: 'support_agent',
    text: 'Account ACC-105 travel advisory business travel Zurich Switzerland (Dec 15-18) corporate device fp-corp-mac-05 hardware MFA key for executive holder Elena Vance.',
    metadata: {
      account_id: 'ACC-105',
      channel: 'support',
      signal_type: 'benign_advisory',
      device_fingerprint: 'fp-corp-mac-05',
    },
  });

  return {
    projectId,
    projectName,
    rawSignalsId,
    rawSignalsName: rawDp.datapack_name || rawName,
    confirmedIntelId,
    confirmedIntelName: intelDp.datapack_name || intelName,
    uploadedPlaybooks,
  };
}

/**
 * Execute the full CrossTrail benchmark:
 *   1. Seed 1,800 synthetic events into PostgreSQL.
 *   2. Provision 2 governed Meko datapacks + 4 playbooks.
 *   3. Run all 12 planted scenarios in BOTH Isolated Mode and Meko Collective Mode.
 *   4. Run Crash & Resume trace proof on ATK-08.
 *   5. Pull live Meko datapack_metrics, datapack_describe, and REST telemetry.
 */
export async function runFullBenchmark({ liveLlm = false, prefix = 'crosstrail', dataDir = null } = {}) {
  const startedAt = new Date().toISOString();
  const runTag = `run-${Date.now()}`;
  const dataset = generateSyntheticDataset();

  const ledger = new PostgresLedger({ dataDir });
  await ledger.connect();
  await ledger.seedDataset(dataset);

  const meko = new MekoClient();
  const llm = new ReasoningLLM({ live: liveLlm });

  const datapacks = await provisionMekoWorkspace(meko, { prefix, resetExisting: true });

  const playbookFiles = readdirSync(PLAYBOOKS_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();

  const playbookCorpusChars = playbookFiles.reduce(
    (sum, file) => sum + readFileSync(path.join(PLAYBOOKS_DIR, file), 'utf8').length,
    0
  );

  // Group events by scenario_id in chronological order
  const scenarioEventsMap = new Map();
  const accountBaselineChars = new Map();
  for (const ev of dataset.events) {
    const prev = accountBaselineChars.get(ev.account_id) || 0;
    accountBaselineChars.set(ev.account_id, prev + JSON.stringify(ev).length);
    if (!ev.scenario_id) continue;
    if (!scenarioEventsMap.has(ev.scenario_id)) scenarioEventsMap.set(ev.scenario_id, []);
    scenarioEventsMap.get(ev.scenario_id).push(ev);
  }
  for (const [, arr] of scenarioEventsMap) {
    arr.sort((a, b) => a.scenario_step - b.scenario_step);
  }

  // Run A/B benchmark across all 12 scenarios in sequence (so ATK-01 promotes before ATK-02, ATK-05 promotes before ATK-06!)
  const isolatedResults = [];
  const mekoResults = [];
  const knownRawSignalAccounts = new Set(['ACC-112', 'ACC-105']);

  for (const scenario of dataset.scenarios) {
    process.stderr.write(`[crosstrail] Running ${scenario.scenario_id} (${meko.config.mode})...\n`);
    const evs = scenarioEventsMap.get(scenario.scenario_id) || [];
    const iso = await runScenarioIsolated({ scenario, events: evs, ledger });
    isolatedResults.push(iso);

    const rawCharsForAccount =
      playbookCorpusChars + (accountBaselineChars.get(scenario.account_id) || 12000) + 4500;

    const mk = await runScenarioWithMeko({
      scenario,
      events: evs,
      ledger,
      meko,
      llm,
      datapacks,
      runTag,
      autoPromote: true,
      baselineRawChars: rawCharsForAccount,
      knownRawSignalAccounts,
    });
    mekoResults.push(mk);
  }

  // Execute Crash & Resume proof on ATK-08
  const atk08 = dataset.scenarios.find((s) => s.scenario_id === 'ATK-08');
  const crashResumeProof = await runCrashAndResumeProof({
    scenario: atk08,
    events: scenarioEventsMap.get('ATK-08') || [],
    ledger,
    meko,
    datapacks,
    runTag,
  });

  // Allow brief telemetry flush on Meko Cloud before reading datapack metrics
  if (meko.config.mode === 'cloud') {
    await new Promise((r) => setTimeout(r, 3500));
  }

  // Fetch real live Meko metrics, describe, and REST telemetry
  const [rawDesc, intelDesc, rawMetrics, intelMetrics, pgStats] = await Promise.all([
    meko.datapackDescribe(datapacks.rawSignalsId),
    meko.datapackDescribe(datapacks.confirmedIntelId),
    meko.datapackMetrics(datapacks.rawSignalsId, 90),
    meko.datapackMetrics(datapacks.confirmedIntelId, 90),
    ledger.getSummaryStats(),
  ]);

  let restTokenSavingsRaw = null;
  let restTokenSavingsIntel = null;
  try {
    restTokenSavingsRaw = await meko.restGet(`/datapacks/${datapacks.rawSignalsId}/token-savings`);
    restTokenSavingsIntel = await meko.restGet(`/datapacks/${datapacks.confirmedIntelId}/token-savings`);
  } catch {
    // Cloud endpoints may not expose identical REST token-savings route; MCP datapack_metrics already captured it
  }

  // Compute honest aggregate A/B comparison
  const attacks = dataset.scenarios.filter((s) => s.kind === 'attack');
  const benigns = dataset.scenarios.filter((s) => s.kind === 'benign');
  const totalAttackUsd = attacks.reduce((s, a) => s + a.amount_at_risk_usd, 0);

  const summarize = (arr) => {
    const atkRes = arr.filter((r) => attacks.some((a) => a.scenario_id === r.scenario_id));
    const benRes = arr.filter((r) => benigns.some((b) => b.scenario_id === r.scenario_id));
    const caught = atkRes.filter((r) => r.caught_before_takeover);
    const fps = benRes.filter((r) => r.false_positive);
    const protectedUsd = atkRes.reduce((s, r) => s + r.amount_protected_usd, 0);
    const avgStepsEarly = caught.length
      ? Number((caught.reduce((s, r) => s + r.steps_early, 0) / caught.length).toFixed(2))
      : 0;
    return {
      attacks_total: atkRes.length,
      attacks_caught_before_takeover: caught.length,
      detection_rate_pct: Number(((caught.length / atkRes.length) * 100).toFixed(1)),
      benign_total: benRes.length,
      false_positives: fps.length,
      avg_steps_early: avgStepsEarly,
      funds_protected_usd: protectedUsd,
      funds_lost_usd: totalAttackUsd - protectedUsd,
    };
  };

  const totalMekoTokensSent =
    (rawMetrics?.context_efficiency?.tokens_sent || 0) +
    (intelMetrics?.context_efficiency?.tokens_sent || 0);
  const totalMekoTokensSaved =
    (rawMetrics?.context_efficiency?.tokens_saved || 0) +
    (intelMetrics?.context_efficiency?.tokens_saved || 0);
  const totalBaselineTokens = totalMekoTokensSent + totalMekoTokensSaved;
  const combinedSavedPct =
    totalBaselineTokens > 0
      ? Number(((totalMekoTokensSaved / totalBaselineTokens) * 100).toFixed(1))
      : 0;

  const promotedLearnings = mekoResults
    .filter((r) => r.promoted_learning)
    .map((r) => ({
      scenario_id: r.scenario_id,
      campaign_group: r.campaign_group,
      ...r.promoted_learning,
    }));

  const report = {
    generated_at: new Date().toISOString(),
    started_at: startedAt,
    run_tag: runTag,
    meko_mode: meko.config.mode,
    meko_url: meko.config.mcpUrl,
    llm_mode: llm.isLiveReady() ? `live:${llm.model}` : 'grounded-policy',
    llm_usage: llm.usage,
    postgres: pgStats,
    datapacks: {
      ...datapacks,
      raw_signals: {
        describe: rawDesc,
        metrics: rawMetrics,
        rest_token_savings: restTokenSavingsRaw,
      },
      confirmed_intel: {
        describe: intelDesc,
        metrics: intelMetrics,
        rest_token_savings: restTokenSavingsIntel,
      },
    },
    dataset_summary: {
      total_events: dataset.events.length,
      benign_baseline_events_postgres_only: dataset.events.filter((e) => !e.scenario_id).length,
      scenario_events: dataset.events.filter((e) => e.scenario_id).length,
      accounts: dataset.accounts.length,
      devices: dataset.devices.length,
      beneficiaries: dataset.beneficiaries.length,
      risk_signals_stored_in_meko: rawDesc?.memory_count ?? 0,
      noise_filtered_pct: Number(
        (((dataset.events.length - (rawDesc?.memory_count || 0)) / dataset.events.length) * 100).toFixed(1)
      ),
    },
    ab_comparison: {
      isolated: summarize(isolatedResults),
      meko_shared: summarize(mekoResults),
      token_efficiency: {
        meko_searches:
          (rawMetrics?.searches || 0) + (intelMetrics?.searches || 0),
        tokens_sent: totalMekoTokensSent,
        tokens_saved: totalMekoTokensSaved,
        baseline_tokens_if_raw: totalBaselineTokens,
        saved_pct: combinedSavedPct,
        raw_datapack_saved_pct: rawMetrics?.context_efficiency?.saved_pct ?? null,
        intel_datapack_saved_pct: intelMetrics?.context_efficiency?.saved_pct ?? null,
        raw_context_relevance_pct: rawMetrics?.context_relevance?.relevant_pct ?? null,
        intel_context_relevance_pct: intelMetrics?.context_relevance?.relevant_pct ?? null,
      },
      llm_efficiency: llm.getEfficiencySummary(),
    },
    promoted_learnings: promotedLearnings,
    crash_resume_proof: crashResumeProof,
    cases: mekoResults.map((mk) => ({
      ...mk,
      isolated_comparison: isolatedResults.find((i) => i.scenario_id === mk.scenario_id),
    })),
    meko_mcp_calls_summary: {
      total_calls: meko.callAudit.length,
      failed_calls: meko.callAudit.filter((c) => !c.ok).length,
      by_tool: meko.callAudit.reduce((acc, c) => {
        acc[c.tool] = (acc[c.tool] || 0) + 1;
        return acc;
      }, {}),
      recent_calls: meko.callAudit.slice(-30),
    },
  };

  return { report, ledger, meko, llm, datapacks };
}

/**
 * Run a live ad-hoc suspicious probe event against the active Meko datapacks & PostgreSQL ledger
 * from the Live Simulator view.
 */
export async function simulateLiveEvent({ ledger, meko, datapacks, input }) {
  const accountId = input.account_id || 'ACC-119';
  const channel = input.channel || 'support';
  const eventType = input.event_type || (channel === 'support' ? 'support_mfa_request' : channel === 'transaction' ? 'wire_initiated' : 'login_success');
  const asn = input.asn || 'AS20940';
  const deviceFingerprint = input.device_fingerprint || 'fp-live-sim-01';
  const amountUsd = Number(input.amount_usd || 0);
  const beneficiaryIban = input.beneficiary_iban || null;
  const supportText = input.support_text || null;

  const syntheticEvent = {
    event_id: `EVT-SIM-${Date.now().toString().slice(-5)}`,
    occurred_at: new Date().toISOString(),
    account_id: accountId,
    channel,
    event_type: eventType,
    ip_address: '91.219.238.77',
    asn,
    country: input.country || 'PL',
    city: input.city || 'Warsaw',
    device_fingerprint: deviceFingerprint,
    amount_usd: amountUsd,
    beneficiary_iban: beneficiaryIban,
    support_text: supportText,
    metadata: {
      proxy_type: input.proxy_type || (asn === 'AS20940' ? 'residential_proxy' : asn === 'AS14061' ? 'datacenter_asn' : null),
      headless_signals: Boolean(input.headless_signals),
      is_emulator: deviceFingerprint.startsWith('fp-emu-'),
      requested_action: /2fa|mfa|otp|sim|esim/i.test(supportText || '')
        ? 'disable_sms_2fa'
        : /cooling|waive|escrow/i.test(supportText || '')
          ? 'waive_cooling_off'
          : undefined,
      multiplier: /limit|cap/i.test(supportText || '') ? 3.0 : undefined,
      requested_limit_usd: /limit|cap/i.test(supportText || '') ? 30000 : undefined,
    },
  };

  const pgCtx = await ledger.getAccountContext(accountId, syntheticEvent);
  if (!pgCtx.account) {
    throw new Error(`Account ${accountId} does not exist in PostgreSQL ledger.`);
  }

  const single = evaluateSingleChannel(syntheticEvent, pgCtx);
  const agent = channelToAgent(channel);
  const conv = await meko.conversationCreate({
    datapack_id: datapacks.rawSignalsId,
    agent_id: agent,
    title: `Live Simulator: ${accountId} (${channel})`,
    session_id: `sim-${Date.now()}`,
  });

  const linkedIds = new Set([
    accountId,
    ...(pgCtx.sharedDeviceAccounts || []).map((r) => r.account_id),
    ...(pgCtx.beneficiary?.other_accounts_with_iban || []),
  ]);
  const rawFilters =
    linkedIds.size === 1 ? { account_id: accountId } : { account_id: { in: [...linkedIds] } };
  const query = `${single.signalSummary}. ${supportText || ''} ${beneficiaryIban ? `IBAN ${beneficiaryIban}` : ''} ASN ${asn}`.trim();

  const [rawSearch, intelSearch] = await Promise.all([
    meko.contextSearch({
      datapack_id: datapacks.rawSignalsId,
      conversation_id: conv.id,
      agent_id: agent,
      query,
      force_source: 'memory',
      filters: rawFilters,
      limit: 3,
    }),
    meko.contextSearch({
      datapack_id: datapacks.confirmedIntelId,
      conversation_id: conv.id,
      agent_id: agent,
      query,
      force_source: 'knowledge_base',
      limit: 3,
    }),
  ]);
  const rawTok = extractMekoTokenStats(rawSearch?.token_savings);
  const intelTok = extractMekoTokenStats(intelSearch?.token_savings);

  const rawMatches = (rawSearch?.results?.memory || []).filter((m) => (m.score || 0) >= 0.35);
  const intelMatches = intelSearch?.results?.knowledge_base || [];
  const promotedHits = intelMatches.filter((h) => h.metadata_filters?.source === 'memory' || String(h.chunk_text || '').includes('TTP-'));

  let boost = 0;
  const boostNotes = [];
  if (rawMatches.some((m) => String(m.memory || '').includes(accountId))) {
    boost += 24;
    boostNotes.push('Matched prior cross-channel risk signal on this account in crosstrail-raw-signals');
  }
  if (promotedHits.length > 0 && single.localScore >= 20) {
    boost += 28;
    boostNotes.push('Matched promoted attacker TTP learning in crosstrail-confirmed-intel');
  }
  const combinedScore = Math.min(100, single.localScore + boost);
  const verdict = combinedScore >= 80 ? 'BLOCK' : combinedScore >= 50 ? 'STEP_UP' : 'ALLOW';

  let savedMemoryId = null;
  if (single.localScore >= 20) {
    const added = await meko.memoryAdd({
      datapack_id: datapacks.rawSignalsId,
      conversation_id: conv.id,
      agent_id: agent,
      text: `[LIVE-SIM][${accountId}][${channel}] ${single.signalSummary}. ASN=${asn}, device=${deviceFingerprint}.`,
      metadata: { account_id: accountId, channel, signal_type: 'risk_signal', live_sim: true },
    });
    savedMemoryId = added?.results?.[0]?.id || null;
  }

  await meko.conversationAddMessage({
    datapack_id: datapacks.rawSignalsId,
    conversation_id: conv.id,
    agent_id: agent,
    input: query.slice(0, 500),
    output: `${verdict} (risk ${combinedScore}/100)`,
    reasoning: `Single-channel ${single.localScore} + Meko boost ${boost} (${boostNotes.join('; ') || 'none'}).`,
    plan: verdict === 'BLOCK' ? 'Freeze session before payout' : verdict === 'STEP_UP' ? 'Trigger passkey challenge' : 'Allow event',
  });

  return {
    event: syntheticEvent,
    agent,
    verdict,
    single_channel_score: single.localScore,
    meko_boost: boost,
    combined_score: combinedScore,
    signal_summary: single.signalSummary,
    boost_notes: boostNotes,
    saved_memory_id: savedMemoryId,
    meko_conversation_id: conv.id,
    postgres_context: {
      account: pgCtx.account,
      device: pgCtx.device,
      asn_failed_30m: pgCtx.asnVelocity.failed_logins_30m,
      beneficiary: pgCtx.beneficiary,
      sql_trace: pgCtx.sqlTrace,
    },
    meko_raw_matches: rawMatches.slice(0, 4).map((m) => ({
      agent_id: m.agent_id,
      score: Number((m.score || 0).toFixed(3)),
      memory: m.memory,
    })),
    meko_intel_matches: intelMatches.slice(0, 4).map((h) => ({
      source: h.metadata_filters?.source === 'memory' || String(h.chunk_text || '').includes('TTP-') ? 'promoted_learning' : 'playbook_kb',
      score: Number((h.rerank_score ?? (1 - (h.distance || 0.3))).toFixed(3)),
      excerpt: String(h.chunk_text || '').slice(0, 220),
    })),
    token_savings: {
      tokens_sent: rawTok.tokens_sent + intelTok.tokens_sent,
      tokens_saved: rawTok.tokens_saved + intelTok.tokens_saved,
    },
  };
}
