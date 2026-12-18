# Playbook 04: Fraud-Ring Velocity and Shared Infrastructure Rules

## Cross-Account Ring Indicators (PostgreSQL + Meko)
1. **Shared Mule Beneficiary IBAN:** Any newly added beneficiary IBAN receiving transfers from 2 or more unrelated customer accounts within 7 days is a high-severity mule indicator (+55 risk when paired with any prior raw risk signal on the linked account).
2. **Shared Untrusted Device / Emulator Fingerprint:** A rooted or emulator fingerprint (`fp-emu-*`) observed across multiple accounts triggers immediate cross-account memory lookup in `crosstrail-raw-signals` and `crosstrail-confirmed-intel`.
3. **ASN Stuffing Cluster:** Four or more failed login attempts across distinct accounts from the same hosting or proxy ASN within 30 minutes elevates any subsequent successful login from that ASN to immediate cross-channel monitoring.
4. **Learning Promotion Governance:** Confirmed attacker TTPs verified by the Lead Investigator or human fraud analyst are promoted via `memory_promote` into `crosstrail-confirmed-intel` so future campaign variants on different accounts are stopped at Step 2 instead of Step 3 or 4.
