import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runFullBenchmark } from '../src/pipeline.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const liveLlm = process.argv.includes('--live-llm');

const { report, ledger } = await runFullBenchmark({ liveLlm, prefix: 'crosstrail' });
await ledger.close();

mkdirSync(path.join(rootDir, 'data'), { recursive: true });
const outPath = path.join(rootDir, 'data', 'benchmark-report.json');
writeFileSync(outPath, JSON.stringify(report, null, 2), 'utf8');

console.log('=== CROSSTRAIL BENCHMARK COMPLETE ===');
console.log('Output:', outPath);
console.log('Meko mode:', report.meko_mode, '| LLM mode:', report.llm_mode);
console.log('PostgreSQL:', report.postgres.engine, '|', report.postgres.version.split(' on ')[0]);
console.log('Dataset:', report.dataset_summary);
console.log('\nA/B COMPARISON:');
console.log('  Isolated    :', report.ab_comparison.isolated);
console.log('  Meko Shared :', report.ab_comparison.meko_shared);
console.log('  Token Savings:', report.ab_comparison.token_efficiency);
console.log('  LLM Savings  :', report.ab_comparison.llm_efficiency);
console.log('\nCRASH & RESUME PROOF (ATK-08):', report.crash_resume_proof);
console.log('\nMCP CALLS SUMMARY:', report.meko_mcp_calls_summary.total_calls, 'total,', report.meko_mcp_calls_summary.failed_calls, 'failed');
console.log('By tool:', report.meko_mcp_calls_summary.by_tool);
console.log('\nCASE VERDICTS:');
for (const c of report.cases) {
  const iso = c.isolated_comparison;
  console.log(
    `  ${c.scenario_id.padEnd(6)} | ${c.kind.padEnd(6)} | ISO: ${iso.verdict.padEnd(7)} (step ${iso.decided_at_step}/${c.total_steps}, early=${iso.steps_early}) | MEKO: ${c.verdict.padEnd(7)} (step ${c.decided_at_step}/${c.total_steps}, early=${c.steps_early}, risk=${c.risk_score}) | promotedMatch=${Boolean(c.matched_promoted_learning)} | artifact=${c.artifact.content_hash?.slice(0, 12)}`
  );
}
