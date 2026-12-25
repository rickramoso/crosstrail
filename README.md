# CrossTrail

[![Meko context](https://raw.githubusercontent.com/yugabyte/meko/main/assets/badges/meko-context.svg)](https://mekodata.ai)

CrossTrail is a multi-agent account-takeover defense workbench built for Yugabyte ContextCon (Theme 03: Agentic Fraud Detection, "Remember the Attacker").

Five specialized channel agents share cross-channel risk signals through Yugabyte Meko over Streamable HTTP MCP (`/mcp`), query a relational PostgreSQL 16 ledger, and run live structured LLM adjudication (`gemini-3.1-flash-lite-preview`) on Meko-filtered context to stop multi-stage account takeovers before outbound transfers settle. Every decision produces a plain-English two-minute explanation, an immutable SHA-256 content-hashed audit dossier stored in Meko, and verified crash-and-resume recovery.

- **Live interactive workbench (zero setup):** [rickramoso.github.io/crosstrail](https://rickramoso.github.io/crosstrail/)
- **Narrated walkthrough video (3m 04s, 1080p + English captions):** [YouTube (youtu.be/U9GwgZUBwRg)](https://youtu.be/U9GwgZUBwRg) · [Direct MP4](https://rickramoso.github.io/crosstrail/CrossTrail-demo.mp4) · [English SRT](https://rickramoso.github.io/crosstrail/CrossTrail-demo.srt)
- **Pitch deck (9 slides, PDF):** [docs/CrossTrail-ContextCon-Deck.pdf](docs/CrossTrail-ContextCon-Deck.pdf)
- **ContextCon track:** Theme 03, Agentic Fraud Detection (also demonstrates Theme 07 two-minute auditability and Theme 08 measured token efficiency)

![CrossTrail Case Walkthrough showing ATK-02 fraud-ring recall and the 4-Channel Signal Relay Strip](docs/screenshots/case-walkthrough-light.png)

## Measured A/B results on 1,800 synthetic events

All figures below come from running `npm run benchmark:live` against a live Meko `1.20261215.0` daemon, PostgreSQL 16.4 (`@electric-sql/pglite` locally, compatible with YugabyteDB and Meko AMP Postgres via `DATABASE_URL`), and `gemini-3.1-flash-lite-preview` (`30/30` live calls: `18/18` structured turn adjudications and `12/12` auditor narratives). Full telemetry is saved in [`data/benchmark-report.json`](data/benchmark-report.json).

| Metric | Isolated agents (no Meko) | Meko collective memory | Measured delta |
|---|---|---|---|
| Attacks stopped before payout | 0 / 8 (0.0%) | 8 / 8 (100.0%) | +8 attacks stopped |
| Benign lookalike false freezes | 0 / 4 | 0 / 4 | 0 false positives |
| Precision / Recall (attack detection) | N/A / 0.0% (0 TP, 0 FP) | **100.0% / 100.0%** (8 TP, 0 FP, 0 FN) | +100.0 pp recall, 0 false freezes |
| Average steps caught before payout | 0.00 steps | 1.63 steps | +1.63 steps earlier |
| Funds protected before clearing | $0 | $162,900 | +$162,900 protected |
| Meko `context_search` tokens (`datapack_metrics`) | 347,000 raw baseline | 25,000 sent (30 searches) | **92.8% reduction** (322,000 saved) |
| Live LLM adjudication prompts (`18/18` Gemini calls) | 130,740 raw prompt ($0.0148) | 12,091 Meko prompt ($0.0030) | **90.8% reduction** (118,649 saved) |
| Meko MCP calls (`16` tools exercised) | 0 | 169 calls, 0 failed | 100% call success |

Out of 1,800 synthetic events stored in PostgreSQL across 45 accounts, CrossTrail keeps 1,759 routine events in SQL only and writes only 19 high-signal risk memories into `crosstrail-raw-signals` (**98.9%** noise filtered out of Meko).

![Controlled A/B Benchmark, 92.8% Meko savings, and 90.8% live LLM savings](docs/screenshots/ab-benchmark-light.png)

## Live Yugabyte Meko native dashboard proof

Both governed datapacks live inside project `crosstrail-ato-defense` with explicit governance descriptions, `force_source` + metadata `filters` on `raw-signals`, and `conversation_search_opt_out: true` on `confirmed-intel`:

| Datapack | Role & governance | Measured savings (`datapack_metrics`) | Live contents |
|---|---|---|---|
| `crosstrail-raw-signals` | Ephemeral risk signals (`score >= 20`), travel advisories, and idempotent turns (`force_source: "memory"`, `filters: account_id`) | **98% saved** (`3,000` sent vs `120,000` baseline) | 19 risk memories, 14 conversations |
| `crosstrail-confirmed-intel` | 4 fraud policy playbooks, promoted collective TTPs, and SHA-256 audit dossiers (`force_source: "knowledge_base"`, `conversation_search_opt_out: true`) | **90% saved** (`22,000` sent vs `227,000` baseline) | 4 KB files (16 chunks), 6 promoted learnings, 12 SHA-256 artifacts |

![Live Yugabyte Meko native dashboard showing crosstrail-confirmed-intel at 90% saved with 4 knowledge files, 6 collective memories, and 12 artifacts](docs/screenshots/meko-native-dashboard.png)

## How CrossTrail uses Meko and PostgreSQL

```mermaid
flowchart LR
  Stream["1,800 Multi-Channel Events"] --> PG["PostgreSQL 16 / Meko AMP Ledger\n(accounts, devices, beneficiaries, events)"]
  PG --> Agents["Channel Agents\nlogin · device · support · transaction"]
  Agents -->|"memory_add (risk signals only)\nconversation_add_message (reasoning + seed)"| RawDP["Datapack 1:\ncrosstrail-raw-signals\n(98% saved, account_id filter)"]
  Agents -->|"context_search (KB + promoted TTPs)\n+ live Gemini JSON adjudication"| IntelDP["Datapack 2:\ncrosstrail-confirmed-intel\n(90% saved, conv opt-out)"]
  Lead["lead_investigator_agent"] -->|"artifact_put (SHA-256 dossier)\nmemory_promote (confirmed TTPs)"| IntelDP
  RawDP -->|"cross-channel recall"| Lead
  IntelDP -->|"promoted TTPs stop\nATK-02 and ATK-06 earlier"| Agents
```

CrossTrail exercises every Meko context capability across 16 live MCP tools (`0` failed calls):

1. **Separate governed datapacks (`project_create`, `datapack_create`, `datapack_update`).** `crosstrail-raw-signals` stores ephemeral cross-channel risk memories and per-agent turns. `crosstrail-confirmed-intel` stores the four fraud playbooks, promoted attacker signatures, and immutable audit artifacts with `conversation_search_opt_out: true` so audit logs never pollute retrieval.
2. **Knowledge base (`knowledgebase_upload_file` and filtered `context_search`).** Four policy playbooks in `playbooks/` (ATO escalation, social-engineering support policy, PSD2 SCA step-up matrix, and fraud-ring velocity rules) are indexed into `crosstrail-confirmed-intel` (16 chunks) and retrieved strictly on suspicious turns (`localScore >= 20` or prior risk signals).
3. **Collective memory and learning promotion (`memory_add` and `memory_promote`).** After `ATK-01` (Warsaw residential proxy plus roaming SIM 2FA downgrade) is blocked at Step 3, `lead_investigator_agent` promotes its TTP signature to `crosstrail-confirmed-intel`. When a different account (`ACC-119`, `ATK-02`) sees a paraphrased Prague eSIM MFA switch, live Gemini adjudication reads the promoted learning from Meko and freezes the account at Step 2 (two steps before the $24,900 wire). The same cross-account recall stops `ATK-06` at Step 1 (three steps before the $28,500 ACH).
4. **PostgreSQL blended inside the context.** Each agent runs real SQL queries against `accounts`, `devices`, `beneficiaries`, and `events` to detect 30-minute ASN credential-stuffing bursts (`ATK-03`), shared mule beneficiary IBAN joins (`ATK-04`), shared rooted Android emulator joins (`ATK-07`), and trusted recurring beneficiaries (`BEN-01` through `BEN-04`, keeping false freezes at zero). Linked account IDs from PostgreSQL joins feed directly into Meko's `filters` parameter.
5. **Immutable decision artifacts (`artifact_put` and `artifact_get`).** Every investigation stores a Markdown audit dossier in `crosstrail-confirmed-intel` keyed by SHA-256 content hash. Automated tests and the workbench verify hashes live via `artifact_get`.
6. **Verified crash and resume (`conversation_get` and idempotent `seed`).** `ATK-08` runs Steps 1 and 2 inside an isolated pre-crash scope that drops all local turn variables, reloads the trace strictly from Meko `conversation_get` (reconstructing `Step 1: 32/100 + Step 2: 33/100 = 65`), replays Step 2 with the identical `seed` (`0` duplicates created), and resumes at Step 3 to block the $19,600 wire (`risk 88/100`).

![Dual-datapack governance and live PostgreSQL explorer in dark mode](docs/screenshots/meko-postgres-dark.png)

## Engineering optimization trail (v1 baseline to v2 submission)

Before freezing the repository, a code and telemetry audit surfaced six concrete gaps that were fixed and locked behind automated tests (`npm test` and `npm run verify`):

| Area audited | Initial v1 baseline | Optimized v2 build | Verified gain |
|---|---|---|---|
| Meko `context_search` efficiency | `109,600` tokens sent (`83.6%` saved; `limit: 8-10`, unfiltered `auto`) | **`25,000` tokens sent (`92.8%` saved)** via `force_source`, `account_id` `filters`, `limit: 3`, and benign KB gating | **-77.2% fewer tokens sent** (`raw-signals` 78% -> 98%, `confirmed-intel` 88% -> 90%) |
| Low-relevance retrieval clutter | `230` low hits in `raw-signals`, `37` in `confirmed-intel` | **`10` low hits in `raw-signals`**, `17` in `confirmed-intel`; `conversation_search_opt_out: true` | **-95.7%** noise in `raw-signals` |
| LLM agent adjudication | Post-hoc narrator only (`12` calls); no turn-level LLM decisions | **`18/18` live structured JSON turn adjudications** + `12/12` narratives (`30/30` live Gemini calls) with `HTTP 429` pacing/retry | **90.8% real LLM prompt reduction** (`12,091` vs `130,740` raw baseline; `$0.0030` vs `$0.0148`) |
| Code integrity (`src/agents.js`) | Hardcoded `BEN-04` branch, `78` cap, campaign regexes, local `beforeCrashTurns` read | Pure behavioral policy, uncapped single-channel scores, LLM + semantic TTP recall, Crash & Resume parsed strictly from `conversation_get` | Verified by `zero_hardcoded_shortcuts_or_local_paths` and `reconstructed_strictly_from_meko` checks |
| Repo portability & UI polish | Local server fallback path in `src/llm.js`; literal backticks in static UI notes; asymmetric 3+1 tile grid | Environment-only `GEMINI_API_KEY`, clean UI copy, balanced `2x2` and `3x2` grids, native Meko UI screenshots, and 1080p narrated demo video | `16/16` verify checks, `4/4` tests, `impeccable detect` = `[]`, `0 px` overflow across 3 viewports |

## Case matrix (8 planted attacks and 4 benign lookalikes)

| Case | Account | Type | Amount at risk | Isolated result | Meko result | Steps early | Promoted recall |
|---|---|---|---|---|---|---|---|
| `ATK-01` | `ACC-104` | Attack | $18,400 | `ALLOW` (step 4) | `BLOCK` (step 3, risk 100) | 1 step | No (source TTP) |
| `ATK-02` | `ACC-119` | Attack | $24,900 | `ALLOW` (step 4) | `BLOCK` (step 2, risk 100) | 2 steps | Yes (`ATK-01`, live LLM) |
| `ATK-03` | `ACC-108` | Attack | $14,200 | `STEP_UP` (step 1) | `BLOCK` (step 2, risk 82) | 2 steps | No (source TTP) |
| `ATK-04` | `ACC-127` | Attack | $16,500 | `STEP_UP` (step 3) | `BLOCK` (step 2, risk 82) | 1 step | No (PG mule join) |
| `ATK-05` | `ACC-133` | Attack | $31,000 | `STEP_UP` (step 1) | `BLOCK` (step 2, risk 85) | 2 steps | No (source TTP) |
| `ATK-06` | `ACC-141` | Attack | $28,500 | `STEP_UP` (step 1) | `BLOCK` (step 1, risk 84) | 3 steps | Yes (`ATK-05`, live LLM) |
| `ATK-07` | `ACC-115` | Attack | $9,800 | `STEP_UP` (step 1) | `BLOCK` (step 2, risk 100) | 1 step | No (PG emulator join) |
| `ATK-08` | `ACC-138` | Attack | $19,600 | `ALLOW` (step 4) | `BLOCK` (step 3, risk 100) | 1 step | No (Crash & Resume) |
| `BEN-01` | `ACC-105` | Benign | $6,200 | `ALLOW` (step 3) | `ALLOW` (step 3, risk 6) | 0 | No (travel memory) |
| `BEN-02` | `ACC-122` | Benign | $1,450 | `ALLOW` (step 3) | `ALLOW` (step 3, risk 8) | 0 | No (home ASN + rent) |
| `BEN-03` | `ACC-130` | Benign | $22,000 | `ALLOW` (step 2) | `ALLOW` (step 2, risk 6) | 0 | No (4 prior wires) |
| `BEN-04` | `ACC-144` | Benign | $320 | `STEP_UP` (step 2) | `STEP_UP` (step 2, risk 54) | 0 | No (soft passkey) |

## Run CrossTrail locally

### Prerequisites

- Node.js 22 or newer
- Yugabyte Meko local binary (`curl -fsSL https://mekodata.ai/install.sh | sh`) or a Meko Cloud API key

### Start Meko and run the benchmark

```bash
meko start
meko status

npm install
npm run benchmark          # Runs all 1,800 events against live Meko + PostgreSQL (0 API quota)
npm test                   # Runs automated dataset, PostgreSQL, Meko MCP, and code-hygiene tests
npm run verify             # Verifies all 16 ContextCon submission invariants and secret hygiene
npm start                  # Starts live CrossTrail workbench on http://127.0.0.1:4321
```

To run full live Gemini turn adjudications and two-minute auditor narratives, export `GEMINI_API_KEY`:

```bash
GEMINI_API_KEY="your-key" npm run benchmark:live
```

### Connect to Meko Cloud and Meko AMP Postgres

CrossTrail auto-detects local Meko via `meko token --json` and runs embedded PostgreSQL 16 (`@electric-sql/pglite`) with zero external database setup. To run against Meko Cloud and an external PostgreSQL, YugabyteDB, or Meko AMP database, set these environment variables:

```bash
export MEKO_MCP_URL="https://mcp.mekodata.ai/mcp"
export MEKO_API_KEY="mko_tkn_..."
export DATABASE_URL="postgres://cloud_admin:password@your-amp-host:5432/postgres?sslmode=require"
npm run benchmark
npm start
```

### Rebuild the static GitHub Pages snapshot and walkthrough video

```bash
npm run build:static
GEMINI_API_KEY="your-key" npm run video
```

## Repository layout

- `src/meko-client.js`: Streamable HTTP MCP client (`/mcp`), `datapack_update`, accurate per-source token extractor, and REST telemetry wrapper for Meko Local and Meko Cloud.
- `src/pg-ledger.js`: Dual-mode PostgreSQL 16 ledger (`@electric-sql/pglite` locally, `pg` Pool for YugabyteDB and Meko AMP Postgres).
- `src/dataset.js`: Deterministic 1,800-event synthetic generator (45 accounts, 8 multi-stage attack campaigns, 4 benign lookalikes, zero real PII).
- `src/llm.js`: Live Gemini structured JSON turn adjudicator, real prompt token/USD savings tracker, `HTTP 429` retry/pacing, and grounded offline fallback.
- `src/agents.js`: Five channel and investigator agents, filtered Meko search across 2 datapacks, Isolated vs Meko Collective execution, SHA-256 artifact publishing, TTP promotion, and genuine Meko-reconstructed Crash & Resume proof.
- `src/pipeline.js`: End-to-end orchestration, dual-datapack provisioning, live metrics collection, and ad-hoc event simulation.
- `src/server.js`: HTTP API and live workbench server.
- `playbooks/`: Four fraud policy documents uploaded to `crosstrail-confirmed-intel`.
- `public/` and `docs/`: Live workbench source, static GitHub Pages build, evidence screenshots, and 1080p walkthrough video (`docs/CrossTrail-demo.mp4` + `docs/CrossTrail-demo.srt`).
- `scripts/make-demo-video.py`: Reproducible 1080p narrated demo generator.
- `PRODUCT.md` and `DESIGN.md`: Product specification and linted Google `DESIGN.md` token specification.

## License

Apache-2.0. All customer profiles, accounts, IBANs, and events are synthetic data created for demonstration and evaluation.
