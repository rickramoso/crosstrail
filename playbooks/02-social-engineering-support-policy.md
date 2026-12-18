# Playbook 02: Social-Engineering Support Channel Policy

## Mandatory Guardrails for Support Agents
1. **MFA Downgrade Lockout:** Never disable SMS/TOTP 2FA, switch MFA to backup email, or reset authenticator keys if any unseen device or new foreign ASN signal occurred on the account within the past 24 hours.
2. **Urgency Pressure Indicator:** Explicit urgency phrases ("closing escrow in 15 minutes", "waive the 24-hour payee cooling-off period", "roaming SIM cannot receive OTP") are social-engineering red flags when combined with a new device or locale mismatch.
3. **Daily Limit Increase Rule:** Requests to raise daily ACH or wire caps by more than 2x baseline require cross-channel verification against active session locations in PostgreSQL and Meko raw-signal memory.
4. **Legitimate Lockout Recovery:** Password resets from a customer's long-standing home IP and trusted desktop device with no new payee additions may proceed with soft `STEP_UP` verification only.
