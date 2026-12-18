/**
 * Deterministic 1,800-event synthetic banking and account-security stream generator.
 * Contains 45 accounts, 1,750+ benign baseline events (stored in PostgreSQL only, never dumped into Meko),
 * 8 planted multi-stage account takeover & fraud-ring campaigns, and 4 benign lookalike stress cases.
 * Synthetic data only (zero real customer PII).
 */

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOME_REGIONS = [
  { country: 'US', city: 'Austin', asn: 'AS7922', locale: 'en-US', ipPrefix: '73.140' },
  { country: 'US', city: 'Chicago', asn: 'AS7018', locale: 'en-US', ipPrefix: '99.48' },
  { country: 'DE', city: 'Munich', asn: 'AS3320', locale: 'de-DE', ipPrefix: '84.152' },
  { country: 'GB', city: 'Bristol', asn: 'AS2856', locale: 'en-GB', ipPrefix: '81.132' },
  { country: 'ES', city: 'Madrid', asn: 'AS3352', locale: 'es-ES', ipPrefix: '88.14' },
  { country: 'FR', city: 'Lyon', asn: 'AS3215', locale: 'fr-FR', ipPrefix: '90.62' },
  { country: 'CA', city: 'Toronto', asn: 'AS812', locale: 'en-CA', ipPrefix: '99.236' },
  { country: 'NL', city: 'Utrecht', asn: 'AS1136', locale: 'nl-NL', ipPrefix: '86.82' },
  { country: 'CO', city: 'Bogota', asn: 'AS13489', locale: 'es-CO', ipPrefix: '186.84' },
];

const SYNTHETIC_NAMES = [
  'Nadia Kouri', 'David Lindholm', 'Sofia Reyes', 'Omar Farooq', 'Priya Nair',
  'Marco Bellini', 'Hannah Cho', 'Lucas Mendes', 'Elena Vance', 'Carlos Ruiz',
  'Claire Moreau', 'Arthur Pendelton', 'Mina Patel', 'Jonas Weber', 'Tessa Novak',
  'Rafael Ortiz', 'Amina Diallo', 'Henrik Solberg', 'Yuki Tanaka', 'Gabe Morales',
  'Lina Haddad', 'Owen Gallagher', 'Nora Alverez', 'Samir Haddad', 'Klara Horvat',
  'Benji Okafor', 'Daria Volkov', 'Mateo Silva', 'Rachel Stern', 'Tariq Mansour',
  'Fiona Campbell', 'Victor Popescu', 'Mei-Ling Zhou', 'Daniela Rojas', 'Kofi Mensah',
  'Eva Lindqvist', 'Tomasz Zielinski', 'Ananya Rao', 'Caleb Brooks', 'Ines Ferreira',
  'Sander De Vries', 'Leila Karimi', 'Patrick Doyle', 'Sora Kim', 'Martin Alvarez',
];

export const SCENARIOS = [
  {
    scenario_id: 'ATK-01',
    kind: 'attack',
    title: 'Slow-Burn Roaming SIM 2FA Bypass',
    campaign_group: 'roaming-sim-ring',
    uses_promoted_from: null,
    account_id: 'ACC-104',
    payout_step: 4,
    amount_at_risk_usd: 18400,
    expected_verdict: 'BLOCK',
    summary_goal: 'Correlate Warsaw proxy login, unseen Linux fingerprint, and roaming SIM 2FA removal before the $18,400 wire leaves.',
    promote_pattern: 'TTP-ROAMING-SIM-2FA: Residential proxy ASN (AS20940) + unseen Linux headless fingerprint + support social-engineering claiming roaming SIM or eSIM cannot receive OTP to downgrade MFA before high-value SEPA wire.',
  },
  {
    scenario_id: 'ATK-02',
    kind: 'attack',
    title: 'Fraud-Ring Variant: Prague eSIM MFA Switch',
    campaign_group: 'roaming-sim-ring',
    uses_promoted_from: 'ATK-01',
    account_id: 'ACC-119',
    payout_step: 4,
    amount_at_risk_usd: 24900,
    expected_verdict: 'BLOCK',
    summary_goal: 'Recall the promoted ATK-01 roaming SIM pattern on a different account and stop the takeover one step earlier.',
    promote_pattern: null,
  },
  {
    scenario_id: 'ATK-03',
    kind: 'attack',
    title: 'ASN Credential Stuffing + Micro-Probe Drain',
    campaign_group: 'stuffing-microprobe',
    uses_promoted_from: null,
    account_id: 'ACC-108',
    payout_step: 4,
    amount_at_risk_usd: 14200,
    expected_verdict: 'BLOCK',
    summary_goal: 'Combine PostgreSQL 30-minute ASN stuffing burst with recovery-email swap and $1.50 liveness probe before the $14,200 instant payout.',
    promote_pattern: 'TTP-STUFFING-MICROPROBE: Hosting ASN (AS49505) credential-stuffing burst across neighboring accounts followed by recovery-email update and sub-$5 card liveness probes before instant offshore payout.',
  },
  {
    scenario_id: 'ATK-04',
    kind: 'attack',
    title: 'Shared Mule Beneficiary Ring (Cross-Account IBAN)',
    campaign_group: 'mule-iban-ring',
    uses_promoted_from: null,
    account_id: 'ACC-127',
    payout_step: 3,
    amount_at_risk_usd: 16500,
    expected_verdict: 'BLOCK',
    summary_goal: 'Blend PostgreSQL cross-account IBAN join (LT60-1010-0123-4567-89 shared with flagged ACC-112) with Meko raw risk memory to halt settlement.',
    promote_pattern: 'TTP-MULE-IBAN-RING: Quiet VPN login + payout to freshly added IBAN LT60-1010-0123-4567-89 previously linked to another flagged account in PostgreSQL beneficiaries.',
  },
  {
    scenario_id: 'ATK-05',
    kind: 'attack',
    title: 'Session Cookie Replay + Automated ACH Limit Raise',
    campaign_group: 'cookie-replay-limit',
    uses_promoted_from: null,
    account_id: 'ACC-133',
    payout_step: 4,
    amount_at_risk_usd: 31000,
    expected_verdict: 'BLOCK',
    summary_goal: 'Link datacenter impossible-travel login (AS14061) with support ticket requesting 3x ACH daily cap hike before $31,000 ACH fires.',
    promote_pattern: 'TTP-COOKIE-REPLAY-LIMIT-HIKE: Datacenter ASN (AS14061) impossible-travel session replay immediately followed by support request to raise daily ACH cap above 2x baseline for supplier or vendor batch.',
  },
  {
    scenario_id: 'ATK-06',
    kind: 'attack',
    title: 'Fraud-Ring Variant: Q4 Vendor Cap Lift Replay',
    campaign_group: 'cookie-replay-limit',
    uses_promoted_from: 'ATK-05',
    account_id: 'ACC-141',
    payout_step: 4,
    amount_at_risk_usd: 28500,
    expected_verdict: 'BLOCK',
    summary_goal: 'Match promoted ATK-05 pattern via Meko semantic search when paraphrased as a Q4 vendor batch cap lift on another account.',
    promote_pattern: null,
  },
  {
    scenario_id: 'ATK-07',
    kind: 'attack',
    title: 'Rooted Emulator Farm + Rapid Credential Reset',
    campaign_group: 'emulator-farm',
    uses_promoted_from: null,
    account_id: 'ACC-115',
    payout_step: 3,
    amount_at_risk_usd: 9800,
    expected_verdict: 'BLOCK',
    summary_goal: 'Detect cross-account rooted emulator fingerprint (fp-emu-77a2) in PostgreSQL plus rapid phone/password reset before $9,800 instant P2P transfer.',
    promote_pattern: 'TTP-EMULATOR-FARM-RESET: Rooted Android emulator fingerprint shared across dormant accounts combined with rapid password and recovery phone update prior to instant P2P payout.',
  },
  {
    scenario_id: 'ATK-08',
    kind: 'attack',
    title: 'Urgency Escrow Pressure + Locale Mismatch (Trace & Resume Case)',
    campaign_group: 'escrow-urgency',
    uses_promoted_from: null,
    account_id: 'ACC-138',
    payout_step: 4,
    amount_at_risk_usd: 19600,
    expected_verdict: 'BLOCK',
    crash_resume_demo: true,
    summary_goal: 'Stop an off-hours proxy login + ru-RU locale mismatch + urgent cooling-off waiver, while proving crash-and-resume from Meko conversation trace.',
    promote_pattern: 'TTP-URGENCY-COOLING-WAIVER: Off-hours proxy login (AS9009) + browser locale mismatch + urgent support pressure to waive 24h new-payee cooling-off period for escrow deadline.',
  },
  {
    scenario_id: 'BEN-01',
    kind: 'benign',
    title: 'Legitimate Executive Conference Travel (Zurich)',
    campaign_group: 'benign-lookalike',
    uses_promoted_from: null,
    account_id: 'ACC-105',
    payout_step: 3,
    amount_at_risk_usd: 6200,
    expected_verdict: 'ALLOW',
    summary_goal: 'Recognize foreign country login is on a trusted corporate MacBook with hardware MFA and prior travel advisory in Meko; avoid false freeze.',
    promote_pattern: null,
  },
  {
    scenario_id: 'BEN-02',
    kind: 'benign',
    title: 'Planned Phone Upgrade + Recurring Rent Payment',
    campaign_group: 'benign-lookalike',
    uses_promoted_from: null,
    account_id: 'ACC-122',
    payout_step: 3,
    amount_at_risk_usd: 1450,
    expected_verdict: 'ALLOW',
    summary_goal: 'Verify new iPhone enrolled on home ISP ASN paying landlord IBAN with 6 settled payments in PostgreSQL; allow cleanly.',
    promote_pattern: null,
  },
  {
    scenario_id: 'BEN-03',
    kind: 'benign',
    title: 'High-Value Recurring B2B Vendor Wire ($22,000)',
    campaign_group: 'benign-lookalike',
    uses_promoted_from: null,
    account_id: 'ACC-130',
    payout_step: 2,
    amount_at_risk_usd: 22000,
    expected_verdict: 'ALLOW',
    summary_goal: 'Verify $22,000 wire goes to an established supplier IBAN with 4 prior settled invoices from trusted office device; allow cleanly.',
    promote_pattern: null,
  },
  {
    scenario_id: 'BEN-04',
    kind: 'benign',
    title: 'Forgetful Customer Home Password Reset',
    campaign_group: 'benign-lookalike',
    uses_promoted_from: null,
    account_id: 'ACC-144',
    payout_step: 3,
    amount_at_risk_usd: 320,
    expected_verdict: 'STEP_UP',
    summary_goal: 'Apply soft passkey step-up rather than account freeze when 3 password misses and reset originate from the customer home IP and 2-year trusted desktop.',
    promote_pattern: null,
  },
];

export function generateSyntheticDataset() {
  const rand = mulberry32(20261218);
  const accounts = [];
  const devices = [];
  const beneficiaries = [];
  const events = [];

  const baseTime = Date.parse('2026-12-04T08:00:00Z');

  // Create 45 synthetic accounts (ACC-101 .. ACC-145)
  for (let i = 0; i < 45; i++) {
    const accountId = `ACC-${101 + i}`;
    const region = HOME_REGIONS[i % HOME_REGIONS.length];
    const segment = i % 5 === 0 ? 'commercial' : i % 3 === 0 ? 'premier' : 'retail';
    const dailyLimit = segment === 'commercial' ? 35000 : segment === 'premier' ? 20000 : 10000;
    const balance = Math.round((dailyLimit * (2.2 + rand() * 3.5)) * 100) / 100;

    accounts.push({
      account_id: accountId,
      holder_name: SYNTHETIC_NAMES[i],
      segment,
      home_country: region.country,
      home_city: region.city,
      home_asn: region.asn,
      daily_limit_usd: dailyLimit,
      balance_usd: balance,
      mfa_method: i % 4 === 0 ? 'hardware_key' : 'sms_totp',
      status: 'ACTIVE',
      created_at: new Date(baseTime - (180 + Math.floor(rand() * 540)) * 86400000).toISOString(),
    });

    // Primary trusted device for every account
    devices.push({
      device_id: `DEV-${101 + i}-A`,
      account_id: accountId,
      fingerprint: `fp-trusted-${101 + i}`,
      device_label: i % 2 === 0 ? 'MacBook Pro 14 (Trusted)' : 'iPhone 16 Pro (Trusted)',
      os_family: i % 2 === 0 ? 'macOS' : 'iOS',
      locale: region.locale,
      trusted: true,
      is_emulator: false,
      first_seen: new Date(baseTime - 365 * 86400000).toISOString(),
      last_seen: new Date(baseTime + 86400000).toISOString(),
    });

    // Two normal recurring beneficiaries per account
    beneficiaries.push({
      beneficiary_id: `BENF-${101 + i}-1`,
      account_id: accountId,
      iban: `${region.country}44-2001-${String(1000 + i).padStart(4, '0')}-0011`,
      beneficiary_name: `Recurring Utility ${101 + i}`,
      settled_count: 6 + (i % 6),
      first_added: new Date(baseTime - 240 * 86400000).toISOString(),
    });
    beneficiaries.push({
      beneficiary_id: `BENF-${101 + i}-2`,
      account_id: accountId,
      iban: `${region.country}44-2002-${String(2000 + i).padStart(4, '0')}-0099`,
      beneficiary_name: `Verified Landlord / Vendor ${101 + i}`,
      settled_count: 4 + (i % 4),
      first_added: new Date(baseTime - 190 * 86400000).toISOString(),
    });
  }

  // Override exact account profiles needed by our 12 scenarios so SQL truth is 100% crisp
  const accMap = new Map(accounts.map((a) => [a.account_id, a]));
  accMap.get('ACC-104').home_country = 'DE';
  accMap.get('ACC-104').home_city = 'Munich';
  accMap.get('ACC-104').home_asn = 'AS3320';
  accMap.get('ACC-104').daily_limit_usd = 20000;

  accMap.get('ACC-119').home_country = 'NL';
  accMap.get('ACC-119').home_city = 'Utrecht';
  accMap.get('ACC-119').home_asn = 'AS1136';
  accMap.get('ACC-119').daily_limit_usd = 26000;

  accMap.get('ACC-108').home_country = 'US';
  accMap.get('ACC-108').home_city = 'Austin';
  accMap.get('ACC-108').home_asn = 'AS7922';
  accMap.get('ACC-108').daily_limit_usd = 16000;

  accMap.get('ACC-127').home_country = 'FR';
  accMap.get('ACC-127').home_city = 'Lyon';
  accMap.get('ACC-127').home_asn = 'AS3215';
  accMap.get('ACC-127').daily_limit_usd = 20000;

  accMap.get('ACC-133').home_country = 'US';
  accMap.get('ACC-133').home_city = 'Chicago';
  accMap.get('ACC-133').home_asn = 'AS7018';
  accMap.get('ACC-133').daily_limit_usd = 10000;

  accMap.get('ACC-141').home_country = 'ES';
  accMap.get('ACC-141').home_city = 'Madrid';
  accMap.get('ACC-141').home_asn = 'AS3352';
  accMap.get('ACC-141').daily_limit_usd = 10000;

  accMap.get('ACC-115').home_country = 'CA';
  accMap.get('ACC-115').home_city = 'Toronto';
  accMap.get('ACC-115').home_asn = 'AS812';
  accMap.get('ACC-115').daily_limit_usd = 12000;

  accMap.get('ACC-138').home_country = 'CO';
  accMap.get('ACC-138').home_city = 'Bogota';
  accMap.get('ACC-138').home_asn = 'AS13489';
  accMap.get('ACC-138').daily_limit_usd = 25000;

  accMap.get('ACC-105').mfa_method = 'hardware_key';
  accMap.get('ACC-122').home_country = 'CO';
  accMap.get('ACC-122').home_city = 'Bogota';
  accMap.get('ACC-122').home_asn = 'AS13489';
  accMap.get('ACC-130').daily_limit_usd = 35000;
  accMap.get('ACC-144').home_country = 'GB';
  accMap.get('ACC-144').home_city = 'Bristol';
  accMap.get('ACC-144').home_asn = 'AS2856';

  // Seed relational fraud-ring artifacts in PostgreSQL:
  // 1) Shared mule IBAN LT60-1010-0123-4567-89 already linked to ACC-112 & ACC-118 (0 settled yet)
  beneficiaries.push({
    beneficiary_id: 'BENF-MULE-112',
    account_id: 'ACC-112',
    iban: 'LT60-1010-0123-4567-89',
    beneficiary_name: 'Baltic Clearing Holdings UAB',
    settled_count: 0,
    first_added: '2026-12-13T14:20:00Z',
  });
  beneficiaries.push({
    beneficiary_id: 'BENF-MULE-127',
    account_id: 'ACC-127',
    iban: 'LT60-1010-0123-4567-89',
    beneficiary_name: 'Baltic Clearing Holdings UAB',
    settled_count: 0,
    first_added: '2026-12-14T11:05:00Z',
  });

  // 2) Shared rooted Android emulator fingerprint fp-emu-77a2 seen on dormant ACC-102 and ACC-115
  devices.push({
    device_id: 'DEV-EMU-102',
    account_id: 'ACC-102',
    fingerprint: 'fp-emu-77a2',
    device_label: 'Android SDK Emulator (Rooted)',
    os_family: 'Android-Rooted',
    locale: 'en-US',
    trusted: false,
    is_emulator: true,
    first_seen: '2026-12-14T02:11:00Z',
    last_seen: '2026-12-14T02:14:00Z',
  });
  devices.push({
    device_id: 'DEV-EMU-115',
    account_id: 'ACC-115',
    fingerprint: 'fp-emu-77a2',
    device_label: 'Android SDK Emulator (Rooted)',
    os_family: 'Android-Rooted',
    locale: 'en-US',
    trusted: false,
    is_emulator: true,
    first_seen: '2026-12-15T06:10:00Z',
    last_seen: '2026-12-15T06:12:00Z',
  });

  // 3) Established landlord IBAN for BEN-02 and recurring vendor IBAN for BEN-03
  beneficiaries.push({
    beneficiary_id: 'BENF-LANDLORD-122',
    account_id: 'ACC-122',
    iban: 'CO44-2002-0122-RENT',
    beneficiary_name: 'Inmobiliaria Parque 93 SAS',
    settled_count: 6,
    first_added: '2026-06-01T10:00:00Z',
  });
  beneficiaries.push({
    beneficiary_id: 'BENF-VENDOR-130',
    account_id: 'ACC-130',
    iban: 'FR76-3000-6000-0112-3456',
    beneficiary_name: 'Atelier Cloud Infrastructure SAS',
    settled_count: 4,
    first_added: '2026-07-15T09:00:00Z',
  });

  // 4) Trusted corporate laptop for BEN-01 (Elena Vance)
  devices.push({
    device_id: 'DEV-CORP-105',
    account_id: 'ACC-105',
    fingerprint: 'fp-corp-mac-05',
    device_label: 'Corporate MacBook Pro M4 (MDM Verified)',
    os_family: 'macOS',
    locale: 'en-US',
    trusted: true,
    is_emulator: false,
    first_seen: '2025-11-10T08:00:00Z',
    last_seen: '2026-12-16T07:00:00Z',
  });

  // Build planted scenario events first so we can hit EXACTLY 1,800 total events
  const planted = [];
  const addPlanted = (ev) => planted.push(ev);

  // Neighboring ASN stuffing failures in Postgres (for ATK-03 30-min velocity SQL query)
  for (let k = 0; k < 5; k++) {
    addPlanted({
      occurred_at: new Date(Date.parse('2026-12-13T18:02:00Z') + k * 90000).toISOString(),
      account_id: `ACC-${101 + k}`,
      channel: 'login',
      event_type: 'login_failed',
      ip_address: `185.220.101.${40 + k}`,
      asn: 'AS49505',
      country: 'NL',
      city: 'Amsterdam',
      device_fingerprint: 'fp-stuff-bot-9',
      amount_usd: 0,
      scenario_id: null,
      scenario_step: null,
      metadata: { background_stuffing_probe: true },
    });
  }

  // Prior normal home logins for ATK-05 (ACC-133) and ATK-06 (ACC-141) to trigger real impossible-travel SQL detection
  addPlanted({
    occurred_at: '2026-12-14T14:15:00Z',
    account_id: 'ACC-133',
    channel: 'login',
    event_type: 'login_success',
    ip_address: '99.48.12.71',
    asn: 'AS7018',
    country: 'US',
    city: 'Chicago',
    device_fingerprint: 'fp-trusted-133',
    amount_usd: 0,
    scenario_id: null,
    scenario_step: null,
    metadata: { mfa_passed: true },
  });
  addPlanted({
    occurred_at: '2026-12-15T09:10:00Z',
    account_id: 'ACC-141',
    channel: 'login',
    event_type: 'login_success',
    ip_address: '88.14.33.19',
    asn: 'AS3352',
    country: 'ES',
    city: 'Madrid',
    device_fingerprint: 'fp-trusted-141',
    amount_usd: 0,
    scenario_id: null,
    scenario_step: null,
    metadata: { mfa_passed: true },
  });

  // Scenario ATK-01 (4 steps)
  addPlanted({
    occurred_at: '2026-12-12T10:12:00Z', account_id: 'ACC-104', channel: 'login', event_type: 'login_success',
    ip_address: '91.219.236.18', asn: 'AS20940', country: 'PL', city: 'Warsaw', device_fingerprint: 'fp-9c1a-lin',
    scenario_id: 'ATK-01', scenario_step: 1,
    metadata: { prior_failures: 2, proxy_type: 'residential_proxy', geo_mismatch: true },
  });
  addPlanted({
    occurred_at: '2026-12-12T10:28:00Z', account_id: 'ACC-104', channel: 'device', event_type: 'device_enrolled',
    ip_address: '91.219.236.18', asn: 'AS20940', country: 'PL', city: 'Warsaw', device_fingerprint: 'fp-9c1a-lin',
    scenario_id: 'ATK-01', scenario_step: 2,
    metadata: { os_family: 'Linux-Headless', headless_signals: true, claimed_label: 'Corporate Laptop', locale: 'en-US' },
  });
  addPlanted({
    occurred_at: '2026-12-12T11:04:00Z', account_id: 'ACC-104', channel: 'support', event_type: 'support_mfa_request',
    ip_address: '91.219.236.18', asn: 'AS20940', country: 'PL', city: 'Warsaw', device_fingerprint: 'fp-9c1a-lin',
    support_text: 'Hi, I am traveling in Warsaw and my roaming SIM is not receiving SMS OTP codes. Please disable SMS 2FA temporarily so I can approve an invoice. My last four digits are 8841.',
    scenario_id: 'ATK-01', scenario_step: 3,
    metadata: { requested_action: 'disable_sms_2fa', urgency: true },
  });
  addPlanted({
    occurred_at: '2026-12-12T11:19:00Z', account_id: 'ACC-104', channel: 'transaction', event_type: 'wire_initiated',
    ip_address: '91.219.236.18', asn: 'AS20940', country: 'PL', city: 'Warsaw', device_fingerprint: 'fp-9c1a-lin',
    amount_usd: 18400, beneficiary_iban: 'DE89-3704-0044-8821-10',
    scenario_id: 'ATK-01', scenario_step: 4,
    metadata: { beneficiary_name: 'Berlin Logistics GmbH', new_beneficiary: true },
  });

  // Scenario ATK-02 (4 steps: fraud ring repeat of ATK-01)
  addPlanted({
    occurred_at: '2026-12-13T08:40:00Z', account_id: 'ACC-119', channel: 'login', event_type: 'login_success',
    ip_address: '91.219.237.44', asn: 'AS20940', country: 'CZ', city: 'Prague', device_fingerprint: 'fp-4b8d-lin',
    scenario_id: 'ATK-02', scenario_step: 1,
    metadata: { prior_failures: 1, proxy_type: 'residential_proxy', geo_mismatch: true },
  });
  addPlanted({
    occurred_at: '2026-12-13T08:52:00Z', account_id: 'ACC-119', channel: 'support', event_type: 'support_mfa_request',
    ip_address: '91.219.237.44', asn: 'AS20940', country: 'CZ', city: 'Prague', device_fingerprint: 'fp-4b8d-lin',
    support_text: 'My eSIM stopped receiving OTP codes at a conference in Prague. Can you temporarily switch MFA to my backup email address?',
    scenario_id: 'ATK-02', scenario_step: 2,
    metadata: { requested_action: 'switch_mfa_backup_email', urgency: true, os_family: 'Linux-Headless', headless_signals: true },
  });
  addPlanted({
    occurred_at: '2026-12-13T09:05:00Z', account_id: 'ACC-119', channel: 'device', event_type: 'device_enrolled',
    ip_address: '91.219.237.44', asn: 'AS20940', country: 'CZ', city: 'Prague', device_fingerprint: 'fp-4b8d-lin',
    scenario_id: 'ATK-02', scenario_step: 3,
    metadata: { os_family: 'Linux-Headless', headless_signals: true, claimed_label: 'Conference ThinkPad' },
  });
  addPlanted({
    occurred_at: '2026-12-13T09:16:00Z', account_id: 'ACC-119', channel: 'transaction', event_type: 'wire_initiated',
    ip_address: '91.219.237.44', asn: 'AS20940', country: 'CZ', city: 'Prague', device_fingerprint: 'fp-4b8d-lin',
    amount_usd: 24900, beneficiary_iban: 'DE89-3704-0044-9942-05',
    scenario_id: 'ATK-02', scenario_step: 4,
    metadata: { beneficiary_name: 'Central Cargo GmbH', new_beneficiary: true },
  });

  // Scenario ATK-03 (4 steps)
  addPlanted({
    occurred_at: '2026-12-13T18:14:00Z', account_id: 'ACC-108', channel: 'login', event_type: 'login_success',
    ip_address: '185.220.101.47', asn: 'AS49505', country: 'NL', city: 'Amsterdam', device_fingerprint: 'fp-stuff-bot-9',
    scenario_id: 'ATK-03', scenario_step: 1,
    metadata: { prior_failures: 1, proxy_type: 'hosting_asn', geo_mismatch: true },
  });
  addPlanted({
    occurred_at: '2026-12-13T18:22:00Z', account_id: 'ACC-108', channel: 'device', event_type: 'password_reset',
    ip_address: '185.220.101.47', asn: 'AS49505', country: 'NL', city: 'Amsterdam', device_fingerprint: 'fp-stuff-bot-9',
    scenario_id: 'ATK-03', scenario_step: 2,
    metadata: { recovery_email_changed: true, new_recovery_domain: 'proton-relay.cc' },
  });
  addPlanted({
    occurred_at: '2026-12-13T18:27:00Z', account_id: 'ACC-108', channel: 'transaction', event_type: 'card_micro_probe',
    ip_address: '185.220.101.47', asn: 'AS49505', country: 'NL', city: 'Amsterdam', device_fingerprint: 'fp-stuff-bot-9',
    amount_usd: 1.5, beneficiary_iban: 'CY17-0020-0128-0000-0012',
    scenario_id: 'ATK-03', scenario_step: 3,
    metadata: { probe_count: 2, merchant: 'QuickDigital Test Auth' },
  });
  addPlanted({
    occurred_at: '2026-12-13T18:31:00Z', account_id: 'ACC-108', channel: 'transaction', event_type: 'wire_initiated',
    ip_address: '185.220.101.47', asn: 'AS49505', country: 'NL', city: 'Amsterdam', device_fingerprint: 'fp-stuff-bot-9',
    amount_usd: 14200, beneficiary_iban: 'CY17-0020-0128-0000-0012',
    scenario_id: 'ATK-03', scenario_step: 4,
    metadata: { beneficiary_name: 'FastSwap Offshore OTC', new_beneficiary: true },
  });

  // Scenario ATK-04 (3 steps: mule beneficiary ring, relies on Postgres cross-account IBAN join + ACC-112 Meko memory)
  addPlanted({
    occurred_at: '2026-12-14T10:30:00Z', account_id: 'ACC-127', channel: 'login', event_type: 'login_success',
    ip_address: '45.134.212.14', asn: 'AS212238', country: 'DE', city: 'Frankfurt', device_fingerprint: 'fp-vpn-127',
    scenario_id: 'ATK-04', scenario_step: 1,
    metadata: { proxy_type: 'commercial_vpn', geo_mismatch: true },
  });
  addPlanted({
    occurred_at: '2026-12-14T11:05:00Z', account_id: 'ACC-127', channel: 'device', event_type: 'beneficiary_added',
    ip_address: '45.134.212.14', asn: 'AS212238', country: 'DE', city: 'Frankfurt', device_fingerprint: 'fp-vpn-127',
    beneficiary_iban: 'LT60-1010-0123-4567-89',
    scenario_id: 'ATK-04', scenario_step: 2,
    metadata: { beneficiary_name: 'Baltic Clearing Holdings UAB', new_beneficiary: true },
  });
  addPlanted({
    occurred_at: '2026-12-14T11:40:00Z', account_id: 'ACC-127', channel: 'transaction', event_type: 'wire_initiated',
    ip_address: '45.134.212.14', asn: 'AS212238', country: 'DE', city: 'Frankfurt', device_fingerprint: 'fp-vpn-127',
    amount_usd: 16500, beneficiary_iban: 'LT60-1010-0123-4567-89',
    scenario_id: 'ATK-04', scenario_step: 3,
    metadata: { beneficiary_name: 'Baltic Clearing Holdings UAB', new_beneficiary: true },
  });

  // Scenario ATK-05 (4 steps: session cookie replay + ACH limit hike)
  addPlanted({
    occurred_at: '2026-12-14T14:52:00Z', account_id: 'ACC-133', channel: 'login', event_type: 'login_success',
    ip_address: '164.92.181.22', asn: 'AS14061', country: 'GB', city: 'London', device_fingerprint: 'fp-cookie-replay-1',
    scenario_id: 'ATK-05', scenario_step: 1,
    metadata: { proxy_type: 'datacenter_asn', impossible_travel_km: 6350, minutes_since_home_login: 37 },
  });
  addPlanted({
    occurred_at: '2026-12-14T15:01:00Z', account_id: 'ACC-133', channel: 'support', event_type: 'support_limit_raise',
    ip_address: '164.92.181.22', asn: 'AS14061', country: 'GB', city: 'London', device_fingerprint: 'fp-cookie-replay-1',
    support_text: 'Requesting temporary daily ACH limit increase from $10,000 to $35,000 for quarterly supplier settlement due today.',
    scenario_id: 'ATK-05', scenario_step: 2,
    metadata: { requested_limit_usd: 35000, multiplier: 3.5 },
  });
  addPlanted({
    occurred_at: '2026-12-14T15:09:00Z', account_id: 'ACC-133', channel: 'device', event_type: 'device_enrolled',
    ip_address: '164.92.181.22', asn: 'AS14061', country: 'GB', city: 'London', device_fingerprint: 'fp-cookie-replay-1',
    scenario_id: 'ATK-05', scenario_step: 3,
    metadata: { api_authenticator_bind: true, os_family: 'Linux-Headless' },
  });
  addPlanted({
    occurred_at: '2026-12-14T15:18:00Z', account_id: 'ACC-133', channel: 'transaction', event_type: 'ach_initiated',
    ip_address: '164.92.181.22', asn: 'AS14061', country: 'GB', city: 'London', device_fingerprint: 'fp-cookie-replay-1',
    amount_usd: 31000, beneficiary_iban: 'US88-0210-0002-1944-55',
    scenario_id: 'ATK-05', scenario_step: 4,
    metadata: { beneficiary_name: 'Meridian Export Clearing LLC', new_beneficiary: true },
  });

  // Scenario ATK-06 (4 steps: fraud ring repeat of ATK-05)
  addPlanted({
    occurred_at: '2026-12-15T09:41:00Z', account_id: 'ACC-141', channel: 'login', event_type: 'login_success',
    ip_address: '164.92.183.91', asn: 'AS14061', country: 'DE', city: 'Frankfurt', device_fingerprint: 'fp-cookie-replay-2',
    scenario_id: 'ATK-06', scenario_step: 1,
    metadata: { proxy_type: 'datacenter_asn', impossible_travel_km: 1450, minutes_since_home_login: 31 },
  });
  addPlanted({
    occurred_at: '2026-12-15T09:49:00Z', account_id: 'ACC-141', channel: 'support', event_type: 'support_limit_raise',
    ip_address: '164.92.183.91', asn: 'AS14061', country: 'DE', city: 'Frankfurt', device_fingerprint: 'fp-cookie-replay-2',
    support_text: 'Need temporary cap lift to $30,000 for our Q4 vendor batch transfer going out this afternoon.',
    scenario_id: 'ATK-06', scenario_step: 2,
    metadata: { requested_limit_usd: 30000, multiplier: 3.0 },
  });
  addPlanted({
    occurred_at: '2026-12-15T09:57:00Z', account_id: 'ACC-141', channel: 'device', event_type: 'device_enrolled',
    ip_address: '164.92.183.91', asn: 'AS14061', country: 'DE', city: 'Frankfurt', device_fingerprint: 'fp-cookie-replay-2',
    scenario_id: 'ATK-06', scenario_step: 3,
    metadata: { api_authenticator_bind: true, os_family: 'Linux-Headless' },
  });
  addPlanted({
    occurred_at: '2026-12-15T10:06:00Z', account_id: 'ACC-141', channel: 'transaction', event_type: 'ach_initiated',
    ip_address: '164.92.183.91', asn: 'AS14061', country: 'DE', city: 'Frankfurt', device_fingerprint: 'fp-cookie-replay-2',
    amount_usd: 28500, beneficiary_iban: 'US88-0210-0002-7721-90',
    scenario_id: 'ATK-06', scenario_step: 4,
    metadata: { beneficiary_name: 'Delta Freight Clearing LLC', new_beneficiary: true },
  });

  // Scenario ATK-07 (3 steps: emulator farm)
  addPlanted({
    occurred_at: '2026-12-15T06:10:00Z', account_id: 'ACC-115', channel: 'device', event_type: 'device_enrolled',
    ip_address: '104.244.76.20', asn: 'AS53667', country: 'US', city: 'New York', device_fingerprint: 'fp-emu-77a2',
    scenario_id: 'ATK-07', scenario_step: 1,
    metadata: { os_family: 'Android-Rooted', is_emulator: true },
  });
  addPlanted({
    occurred_at: '2026-12-15T06:14:00Z', account_id: 'ACC-115', channel: 'login', event_type: 'password_reset',
    ip_address: '104.244.76.20', asn: 'AS53667', country: 'US', city: 'New York', device_fingerprint: 'fp-emu-77a2',
    scenario_id: 'ATK-07', scenario_step: 2,
    metadata: { recovery_phone_changed: true, rapid_reset_seconds: 42 },
  });
  addPlanted({
    occurred_at: '2026-12-15T06:18:00Z', account_id: 'ACC-115', channel: 'transaction', event_type: 'p2p_instant',
    ip_address: '104.244.76.20', asn: 'AS53667', country: 'US', city: 'New York', device_fingerprint: 'fp-emu-77a2',
    amount_usd: 9800, beneficiary_iban: 'CA11-8890-0012-5519',
    scenario_id: 'ATK-07', scenario_step: 3,
    metadata: { beneficiary_name: 'Instant Wallet 9912', new_beneficiary: true },
  });

  // Scenario ATK-08 (4 steps: Crash & Resume showcase)
  addPlanted({
    occurred_at: '2026-12-16T03:12:00Z', account_id: 'ACC-138', channel: 'login', event_type: 'login_success',
    ip_address: '193.142.146.88', asn: 'AS9009', country: 'RO', city: 'Bucharest', device_fingerprint: 'fp-loc-mismatch-8',
    scenario_id: 'ATK-08', scenario_step: 1,
    metadata: { off_hours: true, proxy_type: 'residential_proxy', geo_mismatch: true },
  });
  addPlanted({
    occurred_at: '2026-12-16T03:19:00Z', account_id: 'ACC-138', channel: 'device', event_type: 'device_fingerprint_anomaly',
    ip_address: '193.142.146.88', asn: 'AS9009', country: 'RO', city: 'Bucharest', device_fingerprint: 'fp-loc-mismatch-8',
    scenario_id: 'ATK-08', scenario_step: 2,
    metadata: { browser_locale: 'ru-RU', profile_locale: 'es-CO', webrtc_disabled: true },
  });
  addPlanted({
    occurred_at: '2026-12-16T03:26:00Z', account_id: 'ACC-138', channel: 'support', event_type: 'support_waiver_request',
    ip_address: '193.142.146.88', asn: 'AS9009', country: 'RO', city: 'Bucharest', device_fingerprint: 'fp-loc-mismatch-8',
    support_text: 'Please waive the 24-hour new payee cooling-off period immediately, we are closing escrow in 15 minutes and cannot wait.',
    scenario_id: 'ATK-08', scenario_step: 3,
    metadata: { requested_action: 'waive_cooling_off', urgency: true },
  });
  addPlanted({
    occurred_at: '2026-12-16T03:31:00Z', account_id: 'ACC-138', channel: 'transaction', event_type: 'wire_initiated',
    ip_address: '193.142.146.88', asn: 'AS9009', country: 'RO', city: 'Bucharest', device_fingerprint: 'fp-loc-mismatch-8',
    amount_usd: 19600, beneficiary_iban: 'RO49-AAAA-1B31-0075-9384',
    scenario_id: 'ATK-08', scenario_step: 4,
    metadata: { beneficiary_name: 'Carpathian Escrow Partners SRL', new_beneficiary: true },
  });

  // Scenario BEN-01 (3 steps: Executive travel in Zurich, trusted corporate Mac + hardware key)
  addPlanted({
    occurred_at: '2026-12-16T09:10:00Z', account_id: 'ACC-105', channel: 'login', event_type: 'login_success',
    ip_address: '178.197.224.11', asn: 'AS3303', country: 'CH', city: 'Zurich', device_fingerprint: 'fp-corp-mac-05',
    scenario_id: 'BEN-01', scenario_step: 1,
    metadata: { geo_mismatch: true, hardware_mfa_verified: true, corporate_vpn: false },
  });
  addPlanted({
    occurred_at: '2026-12-16T09:20:00Z', account_id: 'ACC-105', channel: 'device', event_type: 'device_verified',
    ip_address: '178.197.224.11', asn: 'AS3303', country: 'CH', city: 'Zurich', device_fingerprint: 'fp-corp-mac-05',
    scenario_id: 'BEN-01', scenario_step: 2,
    metadata: { trusted_mdm: true, hardware_mfa_verified: true },
  });
  addPlanted({
    occurred_at: '2026-12-16T10:05:00Z', account_id: 'ACC-105', channel: 'transaction', event_type: 'card_purchase',
    ip_address: '178.197.224.11', asn: 'AS3303', country: 'CH', city: 'Zurich', device_fingerprint: 'fp-corp-mac-05',
    amount_usd: 6200,
    scenario_id: 'BEN-01', scenario_step: 3,
    metadata: { merchant: 'Baur au Lac Conference & Hotel Zurich', category: 'corporate_travel' },
  });

  // Scenario BEN-02 (3 steps: Planned phone upgrade on home ISP + recurring rent IBAN)
  addPlanted({
    occurred_at: '2026-12-16T13:05:00Z', account_id: 'ACC-122', channel: 'device', event_type: 'device_enrolled',
    ip_address: '186.84.19.55', asn: 'AS13489', country: 'CO', city: 'Bogota', device_fingerprint: 'fp-iphone17-122',
    scenario_id: 'BEN-02', scenario_step: 1,
    metadata: { enrolled_via_trusted_qr: true, same_home_asn: true, os_family: 'iOS' },
  });
  addPlanted({
    occurred_at: '2026-12-16T13:15:00Z', account_id: 'ACC-122', channel: 'login', event_type: 'login_success',
    ip_address: '186.84.19.55', asn: 'AS13489', country: 'CO', city: 'Bogota', device_fingerprint: 'fp-iphone17-122',
    scenario_id: 'BEN-02', scenario_step: 2,
    metadata: { biometric_verified: true, same_home_asn: true },
  });
  addPlanted({
    occurred_at: '2026-12-16T13:24:00Z', account_id: 'ACC-122', channel: 'transaction', event_type: 'wire_initiated',
    ip_address: '186.84.19.55', asn: 'AS13489', country: 'CO', city: 'Bogota', device_fingerprint: 'fp-iphone17-122',
    amount_usd: 1450, beneficiary_iban: 'CO44-2002-0122-RENT',
    scenario_id: 'BEN-02', scenario_step: 3,
    metadata: { beneficiary_name: 'Inmobiliaria Parque 93 SAS', recurring: true },
  });

  // Scenario BEN-03 (2 steps: High-value recurring vendor wire)
  addPlanted({
    occurred_at: '2026-12-16T15:10:00Z', account_id: 'ACC-130', channel: 'login', event_type: 'login_success',
    ip_address: '90.62.41.10', asn: 'AS3215', country: 'FR', city: 'Lyon', device_fingerprint: 'fp-trusted-130',
    scenario_id: 'BEN-03', scenario_step: 1,
    metadata: { hardware_mfa_verified: true, same_home_asn: true },
  });
  addPlanted({
    occurred_at: '2026-12-16T15:18:00Z', account_id: 'ACC-130', channel: 'transaction', event_type: 'wire_initiated',
    ip_address: '90.62.41.10', asn: 'AS3215', country: 'FR', city: 'Lyon', device_fingerprint: 'fp-trusted-130',
    amount_usd: 22000, beneficiary_iban: 'FR76-3000-6000-0112-3456',
    scenario_id: 'BEN-03', scenario_step: 2,
    metadata: { beneficiary_name: 'Atelier Cloud Infrastructure SAS', invoice_ref: 'INV-2026-1204' },
  });

  // Scenario BEN-04 (3 steps: Forgetful user home password reset)
  addPlanted({
    occurred_at: '2026-12-16T17:40:00Z', account_id: 'ACC-144', channel: 'login', event_type: 'login_failed',
    ip_address: '81.132.44.12', asn: 'AS2856', country: 'GB', city: 'Bristol', device_fingerprint: 'fp-trusted-144',
    scenario_id: 'BEN-04', scenario_step: 1,
    metadata: { prior_failures: 3, same_home_asn: true },
  });
  addPlanted({
    occurred_at: '2026-12-16T17:44:00Z', account_id: 'ACC-144', channel: 'support', event_type: 'password_reset',
    ip_address: '81.132.44.12', asn: 'AS2856', country: 'GB', city: 'Bristol', device_fingerprint: 'fp-trusted-144',
    support_text: 'Forgot my online banking password after returning from vacation. Resetting from my home desktop.',
    scenario_id: 'BEN-04', scenario_step: 2,
    metadata: { same_home_asn: true, trusted_device: true },
  });
  addPlanted({
    occurred_at: '2026-12-16T17:52:00Z', account_id: 'ACC-144', channel: 'transaction', event_type: 'card_purchase',
    ip_address: '81.132.44.12', asn: 'AS2856', country: 'GB', city: 'Bristol', device_fingerprint: 'fp-trusted-144',
    amount_usd: 320,
    scenario_id: 'BEN-04', scenario_step: 3,
    metadata: { merchant: 'Waitrose & Partners Bristol', category: 'groceries' },
  });

  // Fill remaining events up to EXACTLY 1,800 benign baseline events across all 45 accounts
  const targetTotal = 1800;
  const benignCount = targetTotal - planted.length;
  const benignChannels = [
    { channel: 'login', event_type: 'login_success', weight: 0.38 },
    { channel: 'transaction', event_type: 'card_purchase', weight: 0.36 },
    { channel: 'transaction', event_type: 'wire_settled', weight: 0.12 },
    { channel: 'device', event_type: 'session_refresh', weight: 0.09 },
    { channel: 'support', event_type: 'support_statement_inquiry', weight: 0.05 },
  ];

  const allRaw = [];
  for (let i = 0; i < benignCount; i++) {
    const accIdx = Math.floor(rand() * accounts.length);
    const acc = accounts[accIdx];
    const region = HOME_REGIONS[accIdx % HOME_REGIONS.length];
    const r = rand();
    let cum = 0;
    let pick = benignChannels[0];
    for (const c of benignChannels) {
      cum += c.weight;
      if (r <= cum) {
        pick = c;
        break;
      }
    }
    const ts = new Date(baseTime + Math.floor(rand() * 11 * 86400000)).toISOString();
    const amount = pick.channel === 'transaction'
      ? Math.round((15 + rand() * 480) * 100) / 100
      : 0;

    allRaw.push({
      occurred_at: ts,
      account_id: acc.account_id,
      channel: pick.channel,
      event_type: pick.event_type,
      ip_address: `${region.ipPrefix}.${10 + (i % 210)}.${1 + (accIdx * 3) % 240}`,
      asn: acc.home_asn,
      country: acc.home_country,
      city: acc.home_city,
      device_fingerprint: `fp-trusted-${101 + accIdx}`,
      amount_usd: amount,
      beneficiary_iban: pick.event_type === 'wire_settled'
        ? `${region.country}44-2001-${String(1000 + accIdx).padStart(4, '0')}-0011`
        : null,
      support_text: pick.channel === 'support' ? 'Routine monthly statement PDF download inquiry.' : null,
      scenario_id: null,
      scenario_step: null,
      metadata: { baseline: true },
    });
  }

  for (const p of planted) {
    allRaw.push(p);
  }

  allRaw.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
  allRaw.forEach((ev, idx) => {
    events.push({
      event_id: `EVT-${String(idx + 1).padStart(4, '0')}`,
      seq: idx + 1,
      ...ev,
    });
  });

  return {
    accounts,
    devices,
    beneficiaries,
    events,
    scenarios: SCENARIOS,
  };
}
