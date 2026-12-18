# Playbook 01: Cross-Channel Account Takeover (ATO) Escalation

## Scope
Applies to retail and commercial deposit accounts monitored across login, device, support, and payment channels.

## Cross-Channel Escalation Rules
1. **Single weak signal (score 20 to 49):** Log a structured risk signal to `crosstrail-raw-signals`. Do not freeze the account on a single weak channel anomaly.
2. **Two correlated channel signals within 48 hours (combined score 65 to 84):** Require `STEP_UP` biometric or hardware-key challenge before any profile change, MFA change, or new beneficiary payout.
3. **Three correlated signals or two signals plus a confirmed intel match (score >= 85):** Immediately trigger `BLOCK` (temporary freeze) before fund settlement, write an immutable audit dossier artifact, and queue for analyst promotion to `crosstrail-confirmed-intel`.

## High-Confidence Correlated Signatures
- New residential proxy or datacenter ASN login combined with an unseen browser/headless fingerprint and a support request to weaken MFA or waive cooling-off periods.
- Cross-account credential stuffing burst on the same ASN followed by a recovery email change or micro-probe card authorizations under $5.
- Impossible travel (two active sessions separated by more than 1,500 km within 2 hours) paired with an automated daily limit increase request.

## Benign Restraint Rules (Avoid False Freezes)
- Traveling customers using an already-trusted corporate hardware device and hardware MFA key must not be frozen for geographic change alone.
- New phone enrollment initiated from a previously trusted device on the customer's home ASN with payments to a recurring beneficiary IBAN should pass without freeze.
- High-value wires to beneficiaries with 3 or more settled historical payments from the same trusted device and IP require no freeze.
