import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateSyntheticDataset } from '../src/dataset.js';
import { PostgresLedger } from '../src/pg-ledger.js';
import { MekoClient } from '../src/meko-client.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('dataset generates exactly 1,800 synthetic multi-channel events across 45 accounts', () => {
  const ds = generateSyntheticDataset();
  assert.equal(ds.events.length, 1800);
  assert.equal(ds.accounts.length, 45);
  assert.equal(ds.scenarios.length, 12);
  assert.equal(ds.scenarios.filter((s) => s.kind === 'attack').length, 8);
  assert.equal(ds.scenarios.filter((s) => s.kind === 'benign').length, 4);

  const channels = new Set(ds.events.map((e) => e.channel));
  assert.ok(channels.has('login'));
  assert.ok(channels.has('device'));
  assert.ok(channels.has('support'));
  assert.ok(channels.has('transaction'));
});

test('PostgreSQL ledger detects mule IBAN ring, shared emulator, and 30m ASN stuffing burst', async () => {
  const ds = generateSyntheticDataset();
  const ledger = new PostgresLedger();
  await ledger.connect();
  try {
    await ledger.seedDataset(ds);

    const stats = await ledger.getSummaryStats();
    assert.equal(stats.counts.events, 1800);
    assert.equal(stats.counts.accounts, 45);

    // Cross-account mule IBAN join on ATK-04
    const atk04Step2 = ds.events.find((e) => e.scenario_id === 'ATK-04' && e.scenario_step === 2);
    const ctx04 = await ledger.getAccountContext(atk04Step2.account_id, atk04Step2);
    assert.ok(ctx04.beneficiary.other_accounts_with_iban.includes('ACC-112'));

    // Cross-account emulator fingerprint join on ATK-07
    const atk07Step1 = ds.events.find((e) => e.scenario_id === 'ATK-07' && e.scenario_step === 1);
    const ctx07 = await ledger.getAccountContext(atk07Step1.account_id, atk07Step1);
    assert.ok(ctx07.sharedDeviceAccounts.some((r) => r.account_id === 'ACC-102'));

    // 30-minute ASN stuffing burst on ATK-03
    const atk03Step1 = ds.events.find((e) => e.scenario_id === 'ATK-03' && e.scenario_step === 1);
    const ctx03 = await ledger.getAccountContext(atk03Step1.account_id, atk03Step1);
    assert.ok(ctx03.asnVelocity.failed_logins_30m >= 4);
  } finally {
    await ledger.close();
  }
});

test('recorded benchmark report passes all ContextCon Theme 03 and Meko governance invariants', () => {
  const reportPath = path.join(ROOT, 'data', 'benchmark-report.json');
  assert.ok(existsSync(reportPath), 'data/benchmark-report.json must exist');
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));

  // Zero failed MCP calls
  assert.equal(report.meko_mcp_calls_summary.failed_calls, 0);
  assert.ok(report.meko_mcp_calls_summary.total_calls >= 100);

  // Two distinct governed datapacks under one project
  assert.ok(report.datapacks.projectId, 'projectId must be populated');
  assert.ok(report.datapacks.rawSignalsId, 'rawSignalsId must be populated');
  assert.ok(report.datapacks.confirmedIntelId, 'confirmedIntelId must be populated');
  assert.notEqual(report.datapacks.rawSignalsId, report.datapacks.confirmedIntelId);

  // Noise discipline: only risk signals stored in Meko, not all 1,800 events
  assert.ok(report.dataset_summary.risk_signals_stored_in_meko > 0);
  assert.ok(report.dataset_summary.risk_signals_stored_in_meko < 80);
  assert.ok(report.dataset_summary.noise_filtered_pct > 95);

  // A/B proof: Meko beats Isolated cleanly with zero false freezes
  const iso = report.ab_comparison.isolated;
  const mk = report.ab_comparison.meko_shared;
  assert.equal(mk.attacks_caught_before_takeover, 8);
  assert.ok(mk.attacks_caught_before_takeover > iso.attacks_caught_before_takeover);
  assert.equal(mk.false_positives, 0);
  assert.ok(mk.avg_steps_early >= 1.25);

  // Fraud-ring repeat recall (promoted learning used across accounts)
  const atk02 = report.cases.find((c) => c.scenario_id === 'ATK-02');
  const atk06 = report.cases.find((c) => c.scenario_id === 'ATK-06');
  assert.ok(atk02.matched_promoted_learning, 'ATK-02 must recall promoted ATK-01 learning');
  assert.ok(atk06.matched_promoted_learning, 'ATK-06 must recall promoted ATK-05 learning');

  // Real Meko token savings measured by datapack_metrics + real LLM token savings
  assert.ok(report.ab_comparison.token_efficiency.meko_searches >= 20);
  assert.ok(report.ab_comparison.token_efficiency.saved_pct >= 85);
  assert.ok(report.ab_comparison.llm_efficiency.adjudication_calls >= 15);
  assert.ok(report.ab_comparison.llm_efficiency.llm_saved_pct >= 85);

  // Datapack descriptions and confirmed-intel search governance
  assert.ok((report.datapacks.raw_signals.describe.description || '').length > 20);
  assert.ok((report.datapacks.confirmed_intel.describe.description || '').length > 20);
  assert.equal(report.datapacks.confirmed_intel.describe.conversation_search_opt_out, true);

  // Crash & resume verified with zero duplicate turns AND strict reconstruction from Meko
  assert.equal(report.crash_resume_proof.verified, true);
  assert.equal(report.crash_resume_proof.duplicate_turns_created, 0);
  assert.equal(report.crash_resume_proof.reconstructed_strictly_from_meko, true);
  assert.equal(report.crash_resume_proof.recovered_turns_from_meko.length, 2);

  // Code hygiene: zero hardcoded scenario IDs in agent decision logic and zero machine-local paths in src/
  const agentsSrc = readFileSync(path.join(ROOT, 'src', 'agents.js'), 'utf8');
  assert.ok(!/scenario_id\s*===\s*['"](ATK|BEN)-/.test(agentsSrc), 'src/agents.js must not branch on hardcoded scenario IDs');
  const llmSrc = readFileSync(path.join(ROOT, 'src', 'llm.js'), 'utf8');
  assert.ok(!llmSrc.includes('/home/openbot'), 'src/llm.js must not embed local server paths');

  // Zero leaked secrets in report JSON
  const rawJson = readFileSync(reportPath, 'utf8');
  assert.ok(!/AIza[0-9A-Za-z_-]{30,}/.test(rawJson), 'Must not leak Gemini API keys');
  assert.ok(!/mko_tkn_[0-9A-Za-z_-]{10,}/.test(rawJson), 'Must not leak Meko Cloud tokens');
});

test('live Meko MCP artifact round-trip verifies immutable content hash', async () => {
  const reportPath = path.join(ROOT, 'data', 'benchmark-report.json');
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const atk01 = report.cases.find((c) => c.scenario_id === 'ATK-01');
  assert.ok(atk01.artifact.content_hash);

  const meko = new MekoClient();
  await meko.initialize();
  const fetched = await meko.artifactGet({
    datapack_id: report.datapacks.confirmedIntelId,
    conversation_id: atk01.meko_intel_conversation_id,
    agent_id: 'lead_investigator_agent',
    content_hash: atk01.artifact.content_hash,
  });
  assert.equal(fetched.content_hash, atk01.artifact.content_hash);
  assert.ok(fetched.decoded_text.includes('ATK-01'));
  assert.ok(fetched.decoded_text.includes('ACC-104'));
});
