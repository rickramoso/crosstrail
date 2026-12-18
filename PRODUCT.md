# CrossTrail

## Product Truth

CrossTrail is an open-source multi-agent account-takeover defense workbench built for Yugabyte ContextCon (Theme 03: Agentic Fraud Detection, "Remember the Attacker").

### Problem

Account takeover happens across disconnected channels: a credential-stuffing login, an unfamiliar device enrollment, a social-engineering password reset through support, and a high-value wire transfer to a fresh beneficiary. When channel-specific AI agents inspect their own slice in isolation, each fragment looks benign enough to pass until money leaves the account. When an account is frozen, risk analysts and regulators still need a plain-English explanation of why the agents acted within two minutes.

### Audience

1. Bank and fintech fraud-operations analysts reviewing step-up holds and account freezes.
2. Compliance auditors and non-technical reviewers checking why an automated decision happened.
3. ContextCon judges evaluating Meko collective memory, separate datapacks, PostgreSQL blending, decision traces, and token efficiency.

### Core Workflow

1. Ingest a deterministic 1,800-event multi-channel synthetic stream (logins, device fingerprints, password resets, support chats, and wire/card transfers) across 45 accounts into PostgreSQL (embedded PGlite locally, or native PostgreSQL / YugabyteDB / Meko AMP via `DATABASE_URL`).
2. Route suspicious fragments to five specialized agents connected to Yugabyte Meko over Streamable HTTP MCP (`/mcp`): `login_agent`, `device_agent`, `support_agent`, `transaction_agent`, and `lead_investigator_agent`.
3. Separate context across two governed Meko datapacks inside one project (`crosstrail-ato-defense`):
   - `crosstrail-raw-signals`: receives only anomalous cross-channel risk signals (`memory_add`) and per-agent investigation turns with explicit `reasoning`, `plan`, and idempotent `seed` (`conversation_add_message`). Benign baseline traffic stays in PostgreSQL and never pollutes Meko memory.
   - `crosstrail-confirmed-intel`: holds uploaded fraud playbooks (`knowledgebase_upload_file`), promoted collective attack signatures (`memory_promote`), and content-hashed decision audit dossiers (`artifact_put` / `artifact_get`).
4. Blend relational PostgreSQL SQL truth (velocity windows, beneficiary IBAN reuse across accounts, device-ring joins, account risk baselines) with Meko semantic hybrid search (`context_search`) so agents stop multi-step takeovers before funds move.
5. Promote confirmed campaign signatures into collective learnings so later fraud-ring variants are caught earlier with fewer tokens, and expose every decision through a two-minute trace walkthrough and crash-and-resume replay.

### Measured Evidence Targets (Verified From Real Runs Only)

All numbers shown in the UI and README come directly from running the real multi-agent pipeline against the running Meko server and PostgreSQL ledger:
- Isolated mode (no shared Meko memory) vs Meko Collective Memory mode on the exact same 1,800-event stream (8 planted multi-stage takeover and fraud-ring campaigns plus 4 benign lookalike stress cases).
- Attacks caught before transfer completion, false positive count, steps caught early, funds protected, and real Meko `datapack_metrics` token savings (`tokens_sent`, `tokens_saved`, `savings_pct`).
- Zero fabricated statistics, zero real customer PII, synthetic dataset only.
