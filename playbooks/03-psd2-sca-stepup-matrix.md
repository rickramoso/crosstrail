# Playbook 03: PSD2 Strong Customer Authentication (SCA) and Step-Up Matrix

## Decision Thresholds
- **ALLOW (risk < 50):** Proceed normally. Record only baseline telemetry in PostgreSQL; do not write noise into Meko memory.
- **STEP_UP (risk 50 to 79):** Hold transaction or profile change pending cryptographic passkey / hardware-key challenge. Persist signal in `crosstrail-raw-signals`.
- **BLOCK (risk >= 80):** Halt outbound wire, ACH, or instant P2P transfer prior to clearing. Freeze compromised session tokens, record full decision trace in Meko conversation with reasoning, and publish an immutable Audit Dossier via `artifact_put`.

## Auditability Requirement (2-Minute Regulatory Rule)
Every `STEP_UP` or `BLOCK` decision must allow an independent compliance auditor who has never seen the system to answer "Why did the agents do this?" in under two minutes using:
1. The exact PostgreSQL state snapshot (account baseline, velocity count, device trust, beneficiary history).
2. The Meko memories and knowledge playbook sections retrieved by each channel agent.
3. The plain-English causal chain connecting each agent's handoff.
