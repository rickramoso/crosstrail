import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MekoClient } from './meko-client.js';
import { PostgresLedger } from './pg-ledger.js';
import { generateSyntheticDataset, SCENARIOS } from './dataset.js';
import { runFullBenchmark, simulateLiveEvent } from './pipeline.js';
import { runCrashAndResumeProof } from './agents.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT, 'public');
const REPORT_PATH = path.join(ROOT, 'data', 'benchmark-report.json');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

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

function readBody(req) {
  return new Promise((resolve, reject) => {
    let buf = '';
    req.on('data', (chunk) => {
      buf += chunk;
      if (buf.length > 512 * 1024) {
        reject(new Error('Request body too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(buf ? JSON.parse(buf) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export async function startServer({ port = Number(process.env.PORT || 4321), host = '127.0.0.1' } = {}) {
  let state;
  let ledger;
  let meko;
  let datapacks;

  if (existsSync(REPORT_PATH)) {
    state = JSON.parse(readFileSync(REPORT_PATH, 'utf8'));
    const dataset = generateSyntheticDataset();
    ledger = new PostgresLedger();
    await ledger.connect();
    await ledger.seedDataset(dataset);
    for (const c of state.cases) {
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
    try {
      meko = new MekoClient();
      await meko.initialize();
      datapacks = {
        rawSignalsId: state.datapacks.rawSignalsId,
        confirmedIntelId: state.datapacks.confirmedIntelId,
      };
    } catch {
      meko = null;
      datapacks = null;
    }
  } else {
    const res = await runFullBenchmark({ liveLlm: false });
    state = res.report;
    ledger = res.ledger;
    meko = res.meko;
    datapacks = res.datapacks;
  }

  const datasetForResume = generateSyntheticDataset();

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
      const pathname = urlObj.pathname;

      if (req.method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, {
          live_meko_connected: Boolean(meko && datapacks),
          sql_presets: Object.entries(SAFE_SQL_PRESETS).map(([id, p]) => ({ id, title: p.title, sql: p.sql })),
          report: state,
        });
      }

      if (req.method === 'GET' && pathname.startsWith('/api/artifact/')) {
        const hash = pathname.slice('/api/artifact/'.length);
        const matchedCase = state.cases.find((c) => c.artifact?.content_hash === hash);
        if (meko && datapacks && matchedCase?.meko_intel_conversation_id) {
          const liveArt = await meko.artifactGet({
            datapack_id: datapacks.confirmedIntelId,
            conversation_id: matchedCase.meko_intel_conversation_id,
            agent_id: 'lead_investigator_agent',
            content_hash: hash,
          });
          return sendJson(res, 200, { source: 'live-meko-mcp', artifact: liveArt });
        }
        if (matchedCase?.artifact) {
          return sendJson(res, 200, {
            source: 'recorded-snapshot',
            artifact: { ...matchedCase.artifact, decoded_text: matchedCase.artifact.markdown },
          });
        }
        return sendJson(res, 404, { error: 'Artifact not found' });
      }

      if (req.method === 'POST' && pathname === '/api/sql-inspect') {
        const body = await readBody(req);
        const preset = SAFE_SQL_PRESETS[body.preset_id];
        if (!preset) {
          return sendJson(res, 400, { error: 'Unknown SQL preset id' });
        }
        const started = Date.now();
        const qr = await ledger.query(preset.sql);
        return sendJson(res, 200, {
          preset_id: body.preset_id,
          title: preset.title,
          sql: preset.sql,
          engine: ledger.engine,
          elapsed_ms: Date.now() - started,
          row_count: qr.rows.length,
          rows: qr.rows,
        });
      }

      if (req.method === 'POST' && pathname === '/api/simulate') {
        if (!meko || !datapacks) {
          return sendJson(res, 503, { error: 'Live Meko MCP daemon is not connected. Run `meko start`.' });
        }
        const body = await readBody(req);
        const result = await simulateLiveEvent({ ledger, meko, datapacks, input: body });
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/promote') {
        if (!meko || !datapacks) {
          return sendJson(res, 503, { error: 'Live Meko MCP daemon is not connected.' });
        }
        const body = await readBody(req);
        const patternText = String(body.pattern || '').trim();
        const scenarioId = String(body.scenario_id || 'ANALYST').trim();
        if (patternText.length < 16) {
          return sendJson(res, 400, { error: 'Provide a pattern description of at least 16 characters.' });
        }
        const conv = await meko.conversationCreate({
          datapack_id: datapacks.confirmedIntelId,
          agent_id: 'lead_investigator_agent',
          title: `Analyst Promotion: ${scenarioId}`,
          session_id: `analyst-promote-${Date.now()}`,
        });
        const added = await meko.memoryAdd({
          datapack_id: datapacks.confirmedIntelId,
          conversation_id: conv.id,
          agent_id: 'lead_investigator_agent',
          text: patternText,
          metadata: { source_scenario: scenarioId, promoted_by: 'human_fraud_analyst' },
        });
        const memId = added?.results?.[0]?.id;
        const prom = await meko.memoryPromote({
          datapack_id: datapacks.confirmedIntelId,
          conversation_id: conv.id,
          agent_id: 'lead_investigator_agent',
          memory_ids: [memId],
        });
        const desc = await meko.datapackDescribe(datapacks.confirmedIntelId);
        const rec = {
          scenario_id: scenarioId,
          campaign_group: 'analyst-verified',
          memory_id: memId,
          pattern: patternText,
          inserted_ids: prom?.inserted_ids || [],
          promoted_at: new Date().toISOString(),
        };
        state.promoted_learnings.unshift(rec);
        state.datapacks.confirmed_intel.describe = desc;
        return sendJson(res, 200, { promoted: rec, confirmed_intel_describe: desc });
      }

      if (req.method === 'POST' && pathname === '/api/crash-resume') {
        if (!meko || !datapacks) {
          return sendJson(res, 503, { error: 'Live Meko MCP daemon is not connected.' });
        }
        const atk08 = SCENARIOS.find((s) => s.scenario_id === 'ATK-08');
        const evs = datasetForResume.events
          .filter((e) => e.scenario_id === 'ATK-08')
          .sort((a, b) => a.scenario_step - b.scenario_step);
        const proof = await runCrashAndResumeProof({
          scenario: atk08,
          events: evs,
          ledger,
          meko,
          datapacks,
          runTag: `live-${Date.now()}`,
        });
        state.crash_resume_proof = proof;
        return sendJson(res, 200, proof);
      }

      // Serve static files cleanly from public/
      const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const filePath = path.resolve(PUBLIC_DIR, safeRel);
      if (!filePath.startsWith(PUBLIC_DIR) || !existsSync(filePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      res.end(readFileSync(filePath));
    } catch (err) {
      sendJson(res, 500, { error: err.message });
    }
  });

  await new Promise((resolve) => server.listen(port, host, resolve));
  return { server, url: `http://${host}:${port}`, ledger, meko };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { url } = await startServer();
  console.log(`CrossTrail workbench live at ${url}`);
}
