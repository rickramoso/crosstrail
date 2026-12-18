import { mkdirSync, readFileSync, writeFileSync, copyFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PostgresLedger } from '../src/pg-ledger.js';
import { generateSyntheticDataset } from '../src/dataset.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DOCS_DIR = path.join(ROOT, 'docs');
const PUBLIC_DIR = path.join(ROOT, 'public');
const REPORT_PATH = path.join(ROOT, 'data', 'benchmark-report.json');

const SAFE_SQL_PRESETS = {
  mule_ibans: {
    title: 'Shared beneficiary IBANs across unrelated accounts (fraud-ring join)',
    sql: `SELECT iban, beneficiary_name, COUNT(DISTINCT account_id)::int AS linked_accounts,
  SUM(settled_count)::int AS total_settled,
  STRING_AGG(account_id, ', ' ORDER BY account_id) AS accounts
FROM beneficiaries
GROUP BY iban, beneficiary_name
HAVING COUNT(DISTINCT account_id) > 1
ORDER BY linked_accounts DESC;`,
  },
  shared_emulators: {
    title: 'Cross-account untrusted or emulator device fingerprints',
    sql: `SELECT fingerprint, device_label, is_emulator,
  COUNT(DISTINCT account_id)::int AS linked_accounts,
  STRING_AGG(account_id, ', ' ORDER BY account_id) AS accounts
FROM devices
WHERE is_emulator = TRUE OR trusted = FALSE
GROUP BY fingerprint, device_label, is_emulator
ORDER BY linked_accounts DESC;`,
  },
  asn_stuffing: {
    title: 'ASNs with credential-stuffing bursts (failed logins across accounts)',
    sql: `SELECT asn, country, city,
  COUNT(*)::int AS failed_attempts,
  COUNT(DISTINCT account_id)::int AS accounts_targeted
FROM events
WHERE event_type = 'login_failed'
GROUP BY asn, country, city
ORDER BY failed_attempts DESC
LIMIT 8;`,
  },
  decisions_ab: {
    title: 'Enforcement decisions ledger (Isolated vs Meko Collective)',
    sql: `SELECT scenario_id, account_id, mode, verdict, risk_score,
  decided_at_step, payout_step, steps_early, amount_at_risk_usd::float AS amount_usd
FROM enforcement_decisions
ORDER BY scenario_id, mode;`,
  },
  channel_volume: {
    title: '1,800-event multi-channel stream volume (PostgreSQL baseline vs planted)',
    sql: `SELECT channel,
  COUNT(*)::int AS total_events,
  COUNT(*) FILTER (WHERE scenario_id IS NULL)::int AS benign_baseline,
  COUNT(*) FILTER (WHERE scenario_id IS NOT NULL)::int AS planted_scenario_events
FROM events
GROUP BY channel
ORDER BY total_events DESC;`,
  },
};

const report = JSON.parse(readFileSync(REPORT_PATH, 'utf8'));

// Execute all 5 PostgreSQL inspection queries once against the seeded PostgreSQL ledger so the static GitHub Pages snapshot carries real PostgreSQL query outputs
const ledger = new PostgresLedger();
await ledger.connect();
await ledger.seedDataset(generateSyntheticDataset());
for (const c of report.cases) {
  if (c.isolated_comparison) {
    await ledger.recordDecision({
      decision_id: `DEC-ISO-${c.scenario_id}`,
      scenario_id: c.scenario_id,
      account_id: c.account_id,
      mode: 'isolated',
      verdict: c.isolated_comparison.verdict,
      risk_score: c.isolated_comparison.risk_score,
      decided_at_step: c.isolated_comparison.decided_at_step,
      payout_step: c.payout_step,
      steps_early: c.isolated_comparison.steps_early,
      amount_at_risk_usd: c.amount_at_risk_usd,
      meko_conversation_id: null,
      meko_artifact_hash: null,
      summary: `Isolated ${c.isolated_comparison.verdict}`,
    });
  }
  await ledger.recordDecision({
    decision_id: `DEC-MEKO-${c.scenario_id}`,
    scenario_id: c.scenario_id,
    account_id: c.account_id,
    mode: 'meko',
    verdict: c.verdict,
    risk_score: c.risk_score,
    decided_at_step: c.decided_at_step,
    payout_step: c.payout_step,
    steps_early: c.steps_early,
    amount_at_risk_usd: c.amount_at_risk_usd,
    meko_conversation_id: c.meko_conversation_id,
    meko_artifact_hash: c.artifact?.content_hash || null,
    summary: c.audit_narrative,
  });
}

const staticSqlResults = {};
for (const [id, p] of Object.entries(SAFE_SQL_PRESETS)) {
  const t0 = Date.now();
  const qr = await ledger.query(p.sql);
  staticSqlResults[id] = {
    preset_id: id,
    title: p.title,
    sql: p.sql,
    engine: ledger.engine,
    elapsed_ms: Math.max(1, Date.now() - t0),
    row_count: qr.rows.length,
    rows: qr.rows,
  };
}
await ledger.close();

mkdirSync(path.join(DOCS_DIR, 'fonts'), { recursive: true });
for (const f of readdirSync(path.join(PUBLIC_DIR, 'fonts'))) {
  copyFileSync(path.join(PUBLIC_DIR, 'fonts', f), path.join(DOCS_DIR, 'fonts', f));
}
copyFileSync(path.join(PUBLIC_DIR, 'styles.css'), path.join(DOCS_DIR, 'styles.css'));
copyFileSync(path.join(PUBLIC_DIR, 'app.js'), path.join(DOCS_DIR, 'app.js'));

const snapshotPayload = {
  live_meko_connected: false,
  sql_presets: Object.entries(SAFE_SQL_PRESETS).map(([id, p]) => ({ id, title: p.title, sql: p.sql })),
  static_sql_results: staticSqlResults,
  report,
};

const safeJson = JSON.stringify(snapshotPayload).replace(/<\/script/gi, '<\\/script');
const html = readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8').replace(
  '<script src="app.js" defer></script>',
  `<script>window.__CROSSTRAIL_SNAPSHOT__ = ${safeJson};</script>\n  <script src="app.js" defer></script>`
);

writeFileSync(path.join(DOCS_DIR, 'index.html'), html, 'utf8');
console.log('Built static GitHub Pages workbench:', path.join(DOCS_DIR, 'index.html'), `(${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
