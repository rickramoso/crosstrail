import { readFileSync, existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const checks = [];
function assertCheck(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail });
}

const reportPath = path.join(ROOT, 'data', 'benchmark-report.json');
assertCheck('benchmark_report_exists', existsSync(reportPath), reportPath);
const report = JSON.parse(readFileSync(reportPath, 'utf8'));

assertCheck(
  'meko_zero_failed_calls',
  report.meko_mcp_calls_summary.failed_calls === 0 && report.meko_mcp_calls_summary.total_calls >= 140,
  `${report.meko_mcp_calls_summary.total_calls} calls, ${report.meko_mcp_calls_summary.failed_calls} failed`
);

assertCheck(
  'two_separate_governed_datapacks',
  Boolean(report.datapacks.projectId) &&
    Boolean(report.datapacks.rawSignalsId) &&
    Boolean(report.datapacks.confirmedIntelId) &&
    report.datapacks.rawSignalsId !== report.datapacks.confirmedIntelId,
  `project=${report.datapacks.projectId}, raw=${report.datapacks.rawSignalsId}, intel=${report.datapacks.confirmedIntelId}`
);

const tools = report.meko_mcp_calls_summary.by_tool || {};
const kbUploaded = (tools.knowledgebase_upload_file || 0) > 0 || (tools.knowledgebase_upload_document || 0) > 0;
const allSixPrimitives =
  (tools.conversation_add_message || 0) > 0 &&
  (tools.memory_add || 0) > 0 &&
  (tools.memory_promote || 0) > 0 &&
  kbUploaded &&
  (tools.artifact_put || 0) > 0 &&
  (tools.context_search || 0) > 0;
assertCheck('all_six_meko_context_primitives_exercised', allSixPrimitives, JSON.stringify(tools));

assertCheck(
  'postgres_1800_events_and_noise_filter',
  report.dataset_summary.total_events === 1800 &&
    report.dataset_summary.risk_signals_stored_in_meko > 0 &&
    report.dataset_summary.risk_signals_stored_in_meko < 80,
  `events=${report.dataset_summary.total_events}, meko_signals=${report.dataset_summary.risk_signals_stored_in_meko}, filtered=${report.dataset_summary.noise_filtered_pct}%`
);

assertCheck(
  'ab_beats_isolated_zero_false_positives',
  report.ab_comparison.meko_shared.attacks_caught_before_takeover === 8 &&
    report.ab_comparison.isolated.attacks_caught_before_takeover < 8 &&
    report.ab_comparison.meko_shared.false_positives === 0,
  `isolated=${report.ab_comparison.isolated.attacks_caught_before_takeover}/8, meko=${report.ab_comparison.meko_shared.attacks_caught_before_takeover}/8, fp=${report.ab_comparison.meko_shared.false_positives}`
);

assertCheck(
  'promoted_learning_recalled_on_ring_variants',
  Boolean(report.cases.find((c) => c.scenario_id === 'ATK-02')?.matched_promoted_learning) &&
    Boolean(report.cases.find((c) => c.scenario_id === 'ATK-06')?.matched_promoted_learning),
  'ATK-02 (from ATK-01) and ATK-06 (from ATK-05) recalled promoted learnings'
);

assertCheck(
  'real_meko_token_savings_measured',
  report.ab_comparison.token_efficiency.meko_searches >= 20 &&
    report.ab_comparison.token_efficiency.saved_pct >= 88,
  `saved_pct=${report.ab_comparison.token_efficiency.saved_pct}%, sent=${report.ab_comparison.token_efficiency.tokens_sent}, saved=${report.ab_comparison.token_efficiency.tokens_saved}`
);

assertCheck(
  'high_meko_context_relevance',
  (report.ab_comparison.token_efficiency.raw_context_relevance_pct ?? 0) >= 60 &&
    (report.ab_comparison.token_efficiency.intel_context_relevance_pct ?? 0) >= 55,
  `raw_relevance=${report.ab_comparison.token_efficiency.raw_context_relevance_pct}%, intel_relevance=${report.ab_comparison.token_efficiency.intel_context_relevance_pct}%`
);

assertCheck(
  'real_llm_adjudication_and_token_savings',
  report.ab_comparison.llm_efficiency.adjudication_calls >= 12 &&
    report.ab_comparison.llm_efficiency.llm_saved_pct >= 85,
  `calls=${report.ab_comparison.llm_efficiency.adjudication_calls} (live=${report.ab_comparison.llm_efficiency.live_adjudication_calls}), saved=${report.ab_comparison.llm_efficiency.llm_saved_pct}% (${report.ab_comparison.llm_efficiency.llm_tokens_saved} tokens)`
);

assertCheck(
  'datapack_governance_descriptions_and_opt_out',
  (report.datapacks.raw_signals.describe.description || '').length > 20 &&
    (report.datapacks.confirmed_intel.describe.description || '').length > 20 &&
    report.datapacks.confirmed_intel.describe.conversation_search_opt_out === true,
  'both datapacks documented and confirmed-intel conversation_search_opt_out=true'
);

assertCheck(
  'crash_and_resume_verified_zero_duplicates',
  report.crash_resume_proof.verified === true &&
    report.crash_resume_proof.duplicate_turns_created === 0 &&
    report.crash_resume_proof.reconstructed_strictly_from_meko === true,
  `conv=${report.crash_resume_proof.conversation_id}, dup=${report.crash_resume_proof.duplicate_turns_created}, recovered=${report.crash_resume_proof.recovered_turns_from_meko?.length}`
);

const agentsCode = readFileSync(path.join(ROOT, 'src', 'agents.js'), 'utf8');
const llmCode = readFileSync(path.join(ROOT, 'src', 'llm.js'), 'utf8');
assertCheck(
  'zero_hardcoded_shortcuts_or_local_paths',
  !/scenario_id\s*===\s*['"](ATK|BEN)-/.test(agentsCode) && !llmCode.includes('/home/openbot'),
  'no hardcoded scenario branches in agents.js and no local vault paths in llm.js'
);

assertCheck(
  'static_showcase_built',
  existsSync(path.join(ROOT, 'docs', 'index.html')) &&
    existsSync(path.join(ROOT, 'docs', 'styles.css')) &&
    existsSync(path.join(ROOT, 'docs', 'app.js')) &&
    existsSync(path.join(ROOT, 'docs', 'screenshots', 'meko-native-dashboard.png')) &&
    existsSync(path.join(ROOT, 'docs', 'CrossTrail-demo.mp4')) &&
    existsSync(path.join(ROOT, 'docs', 'CrossTrail-demo.srt')),
  'docs/index.html, styles.css, app.js, native Meko dashboard PNG, demo MP4, and SRT present'
);

assertCheck(
  'design_and_product_docs_present',
  existsSync(path.join(ROOT, 'DESIGN.md')) && existsSync(path.join(ROOT, 'PRODUCT.md')),
  'DESIGN.md and PRODUCT.md present'
);

// Scan all tracked source & doc files for secrets or em dashes
const dirsToScan = ['src', 'scripts', 'public', 'playbooks', 'test'];
const rootFiles = ['README.md', 'PRODUCT.md', 'DESIGN.md', 'package.json'];
const secretRe = /(AIza[0-9A-Za-z_-]{30,}|mko_tkn_[0-9A-Za-z_-]{10,}|ghp_[0-9A-Za-z]{20,}|sk-[0-9A-Za-z]{20,})/;
const emDashHits = [];
const secretHits = [];

const checkFile = (p) => {
  if (!existsSync(p)) return;
  const txt = readFileSync(p, 'utf8');
  if (secretRe.test(txt)) secretHits.push(path.relative(ROOT, p));
  if (txt.includes('\u2014')) emDashHits.push(path.relative(ROOT, p));
};

for (const rf of rootFiles) checkFile(path.join(ROOT, rf));
for (const d of dirsToScan) {
  const fullDir = path.join(ROOT, d);
  if (!existsSync(fullDir)) continue;
  for (const f of readdirSync(fullDir)) {
    if (f.endsWith('.js') || f.endsWith('.html') || f.endsWith('.css') || f.endsWith('.md')) {
      checkFile(path.join(fullDir, f));
    }
  }
}
checkFile(reportPath);

assertCheck('zero_leaked_secrets', secretHits.length === 0, secretHits.join(', ') || 'clean');
assertCheck('zero_em_dashes', emDashHits.length === 0, emDashHits.join(', ') || 'clean');

let failed = 0;
for (const c of checks) {
  console.log(`${c.ok ? 'PASS' : 'FAIL'} | ${c.name} | ${c.detail}`);
  if (!c.ok) failed += 1;
}

if (failed > 0) {
  console.error(`\n${failed} submission check(s) failed.`);
  process.exit(1);
}
console.log(`\nAll ${checks.length}/${checks.length} ContextCon submission checks passed.`);
