import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS accounts (
  account_id TEXT PRIMARY KEY,
  holder_name TEXT NOT NULL,
  segment TEXT NOT NULL,
  home_country TEXT NOT NULL,
  home_city TEXT NOT NULL,
  home_asn TEXT NOT NULL,
  daily_limit_usd NUMERIC(12,2) NOT NULL,
  balance_usd NUMERIC(12,2) NOT NULL,
  mfa_method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  device_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  fingerprint TEXT NOT NULL,
  device_label TEXT NOT NULL,
  os_family TEXT NOT NULL,
  locale TEXT NOT NULL,
  trusted BOOLEAN NOT NULL DEFAULT FALSE,
  is_emulator BOOLEAN NOT NULL DEFAULT FALSE,
  first_seen TIMESTAMPTZ NOT NULL,
  last_seen TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_devices_fingerprint ON devices(fingerprint);
CREATE INDEX IF NOT EXISTS idx_devices_account ON devices(account_id);

CREATE TABLE IF NOT EXISTS beneficiaries (
  beneficiary_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  iban TEXT NOT NULL,
  beneficiary_name TEXT NOT NULL,
  settled_count INTEGER NOT NULL DEFAULT 0,
  first_added TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_beneficiaries_iban ON beneficiaries(iban);

CREATE TABLE IF NOT EXISTS events (
  event_id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  channel TEXT NOT NULL,
  event_type TEXT NOT NULL,
  ip_address TEXT NOT NULL,
  asn TEXT NOT NULL,
  country TEXT NOT NULL,
  city TEXT NOT NULL,
  device_fingerprint TEXT NOT NULL,
  amount_usd NUMERIC(12,2) DEFAULT 0,
  beneficiary_iban TEXT,
  support_text TEXT,
  scenario_id TEXT,
  scenario_step INTEGER,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_events_account_time ON events(account_id, occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_asn_type ON events(asn, event_type);
CREATE INDEX IF NOT EXISTS idx_events_scenario ON events(scenario_id);

CREATE TABLE IF NOT EXISTS enforcement_decisions (
  decision_id TEXT PRIMARY KEY,
  scenario_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  mode TEXT NOT NULL,
  verdict TEXT NOT NULL,
  risk_score INTEGER NOT NULL,
  decided_at_step INTEGER NOT NULL,
  payout_step INTEGER,
  steps_early INTEGER NOT NULL DEFAULT 0,
  amount_at_risk_usd NUMERIC(12,2) NOT NULL DEFAULT 0,
  meko_conversation_id TEXT,
  meko_artifact_hash TEXT,
  summary TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

export class PostgresLedger {
  constructor({ databaseUrl = process.env.DATABASE_URL, dataDir = null } = {}) {
    this.databaseUrl = databaseUrl || null;
    this.dataDir = dataDir;
    this.engine = this.databaseUrl ? 'external-postgres' : 'pglite-postgres';
    this.client = null;
    this.pool = null;
  }

  async connect() {
    if (this.databaseUrl) {
      this.pool = new pg.Pool({ connectionString: this.databaseUrl });
      await this.pool.query('SELECT 1');
      await this.pool.query(SCHEMA_SQL);
    } else {
      this.client = this.dataDir ? new PGlite(this.dataDir) : new PGlite();
      await this.client.exec(SCHEMA_SQL);
    }
    const ver = await this.query('SELECT version() AS version');
    this.version = ver.rows[0]?.version || 'PostgreSQL';
    return this;
  }

  async close() {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
    if (this.client) {
      await this.client.close();
      this.client = null;
    }
  }

  async query(sql, params = []) {
    if (this.pool) {
      return this.pool.query(sql, params);
    }
    return this.client.query(sql, params);
  }

  async resetTables() {
    const sql = `
      TRUNCATE TABLE enforcement_decisions, events, beneficiaries, devices, accounts CASCADE;
    `;
    await this.query(sql);
  }

  async seedDataset({ accounts, devices, beneficiaries, events }) {
    await this.resetTables();

    for (const a of accounts) {
      await this.query(
        `INSERT INTO accounts (account_id, holder_name, segment, home_country, home_city, home_asn, daily_limit_usd, balance_usd, mfa_method, status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [
          a.account_id, a.holder_name, a.segment, a.home_country, a.home_city,
          a.home_asn, a.daily_limit_usd, a.balance_usd, a.mfa_method, a.status, a.created_at,
        ]
      );
    }

    for (const d of devices) {
      await this.query(
        `INSERT INTO devices (device_id, account_id, fingerprint, device_label, os_family, locale, trusted, is_emulator, first_seen, last_seen)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          d.device_id, d.account_id, d.fingerprint, d.device_label, d.os_family,
          d.locale, d.trusted, d.is_emulator, d.first_seen, d.last_seen,
        ]
      );
    }

    for (const b of beneficiaries) {
      await this.query(
        `INSERT INTO beneficiaries (beneficiary_id, account_id, iban, beneficiary_name, settled_count, first_added)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [b.beneficiary_id, b.account_id, b.iban, b.beneficiary_name, b.settled_count, b.first_added]
      );
    }

    const chunkSize = 100;
    const cols = 17;
    for (let i = 0; i < events.length; i += chunkSize) {
      const chunk = events.slice(i, i + chunkSize);
      const ph17 = [];
      const vals17 = [];
      chunk.forEach((ev, idx) => {
        const b = idx * cols;
        ph17.push(
          `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11},$${b + 12},$${b + 13},$${b + 14},$${b + 15},$${b + 16},$${b + 17}::jsonb)`
        );
        vals17.push(
          ev.event_id,
          ev.seq,
          ev.occurred_at,
          ev.account_id,
          ev.channel,
          ev.event_type,
          ev.ip_address,
          ev.asn,
          ev.country,
          ev.city,
          ev.device_fingerprint,
          ev.amount_usd || 0,
          ev.beneficiary_iban || null,
          ev.support_text || null,
          ev.scenario_id || null,
          ev.scenario_step ?? null,
          JSON.stringify(ev.metadata || {})
        );
      });
      await this.query(
        `INSERT INTO events (event_id, seq, occurred_at, account_id, channel, event_type, ip_address, asn, country, city, device_fingerprint, amount_usd, beneficiary_iban, support_text, scenario_id, scenario_step, metadata)
         VALUES ${ph17.join(',')}`,
        vals17
      );
    }
  }

  /**
   * Blended PostgreSQL context queries executed live by each specialized fraud agent.
   * Returns both the SQL string (for full decision-trace auditability) and exact rows.
   */
  async getAccountContext(accountId, event) {
    const accountSql = `SELECT account_id, holder_name, segment, home_country, home_city, home_asn, daily_limit_usd::float AS daily_limit_usd, balance_usd::float AS balance_usd, mfa_method, status
FROM accounts WHERE account_id = $1;`;
    const accountRes = await this.query(accountSql, [accountId]);

    const deviceSql = `SELECT fingerprint, device_label, os_family, locale, trusted, is_emulator,
  (SELECT COUNT(DISTINCT account_id)::int FROM devices d2 WHERE d2.fingerprint = $2) AS linked_accounts
FROM devices WHERE account_id = $1 AND fingerprint = $2;`;
    const deviceRes = await this.query(deviceSql, [accountId, event.device_fingerprint]);

    const sharedDeviceSql = `SELECT DISTINCT account_id, device_label, is_emulator
FROM devices WHERE fingerprint = $1 AND account_id <> $2;`;
    const sharedDeviceRes = await this.query(sharedDeviceSql, [event.device_fingerprint, accountId]);

    const asnVelocitySql = `SELECT COUNT(*)::int AS failed_logins_30m,
  COUNT(DISTINCT account_id)::int AS distinct_accounts_targeted
FROM events
WHERE asn = $1
  AND event_type = 'login_failed'
  AND occurred_at BETWEEN ($2::timestamptz - INTERVAL '30 minutes') AND $2::timestamptz;`;
    const asnVelocityRes = await this.query(asnVelocitySql, [event.asn, event.occurred_at]);

    let beneficiaryInfo = null;
    let beneficiarySql = null;
    if (event.beneficiary_iban) {
      beneficiarySql = `SELECT
  COALESCE((SELECT settled_count FROM beneficiaries WHERE account_id = $1 AND iban = $2 LIMIT 1), 0)::int AS account_settled_count,
  (SELECT COUNT(DISTINCT account_id)::int FROM beneficiaries WHERE iban = $2) AS total_accounts_with_iban,
  ARRAY(SELECT DISTINCT account_id FROM beneficiaries WHERE iban = $2 AND account_id <> $1) AS other_accounts_with_iban;`;
      const bRes = await this.query(beneficiarySql, [accountId, event.beneficiary_iban]);
      beneficiaryInfo = bRes.rows[0] || null;
    }

    const recentGeoSql = `SELECT country, city, asn, occurred_at, device_fingerprint
FROM events
WHERE account_id = $1
  AND channel = 'login'
  AND event_type = 'login_success'
  AND occurred_at < $2::timestamptz
ORDER BY occurred_at DESC
LIMIT 3;`;
    const recentGeoRes = await this.query(recentGeoSql, [accountId, event.occurred_at]);

    return {
      account: accountRes.rows[0] || null,
      device: deviceRes.rows[0] || null,
      sharedDeviceAccounts: sharedDeviceRes.rows,
      asnVelocity: asnVelocityRes.rows[0] || { failed_logins_30m: 0, distinct_accounts_targeted: 0 },
      beneficiary: beneficiaryInfo,
      recentLogins: recentGeoRes.rows,
      sqlTrace: [
        { label: 'Account baseline & limits', sql: accountSql.replace('$1', `'${accountId}'`) },
        { label: 'Device trust & cross-account fingerprint join', sql: deviceSql.replace('$1', `'${accountId}'`).replace('$2', `'${event.device_fingerprint}'`) },
        { label: '30-minute ASN credential-stuffing velocity', sql: asnVelocitySql.replace('$1', `'${event.asn}'`).replace('$2', `'${event.occurred_at}'`) },
        ...(beneficiarySql
          ? [{ label: 'Beneficiary IBAN settlement history & mule-ring join', sql: beneficiarySql.replaceAll('$1', `'${accountId}'`).replaceAll('$2', `'${event.beneficiary_iban}'`) }]
          : []),
      ],
    };
  }

  async recordDecision(decision) {
    await this.query(
      `INSERT INTO enforcement_decisions (
        decision_id, scenario_id, account_id, mode, verdict, risk_score,
        decided_at_step, payout_step, steps_early, amount_at_risk_usd,
        meko_conversation_id, meko_artifact_hash, summary
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
      ON CONFLICT (decision_id) DO UPDATE SET
        verdict = EXCLUDED.verdict,
        risk_score = EXCLUDED.risk_score,
        decided_at_step = EXCLUDED.decided_at_step,
        steps_early = EXCLUDED.steps_early,
        meko_conversation_id = EXCLUDED.meko_conversation_id,
        meko_artifact_hash = EXCLUDED.meko_artifact_hash,
        summary = EXCLUDED.summary`,
      [
        decision.decision_id,
        decision.scenario_id,
        decision.account_id,
        decision.mode,
        decision.verdict,
        decision.risk_score,
        decision.decided_at_step,
        decision.payout_step ?? null,
        decision.steps_early || 0,
        decision.amount_at_risk_usd || 0,
        decision.meko_conversation_id || null,
        decision.meko_artifact_hash || null,
        decision.summary,
      ]
    );
  }

  async getSummaryStats() {
    const counts = await this.query(`
      SELECT
        (SELECT COUNT(*)::int FROM accounts) AS accounts,
        (SELECT COUNT(*)::int FROM devices) AS devices,
        (SELECT COUNT(*)::int FROM beneficiaries) AS beneficiaries,
        (SELECT COUNT(*)::int FROM events) AS events,
        (SELECT COUNT(*)::int FROM enforcement_decisions) AS decisions;
    `);
    const channels = await this.query(`
      SELECT channel, COUNT(*)::int AS count
      FROM events
      GROUP BY channel
      ORDER BY count DESC;
    `);
    return {
      engine: this.engine,
      version: this.version,
      counts: counts.rows[0],
      channels: channels.rows,
    };
  }
}
