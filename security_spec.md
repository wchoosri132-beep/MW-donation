# MW36 Smart Giving — Security Specification (Phase 0 TDD)

## 1. Core Data Invariants
1. **Public Read Model Isolation**: Public unauthenticated clients may ONLY read `/public_summary/current`, `/public_donors/*`, and `/public_media/*` (active only). They MUST receive `PERMISSION_DENIED` for `/donations`, `/bank_transactions`, `/handovers`, `/private_attachments`, `/staff_users`, `/staff_vault`, `/plans`, `/audit_events`, and `/workstations`.
2. **Workstation Authentication & Verification**: Every internal collection read/write requires `request.auth != null && request.auth.token.email_verified == true` AND either the bootstrapped System Owner email or an active `/workstations/{authUid}` document.
3. **Append-Only Audit Trail**: `/audit_events/{eventId}` allows `create` only — `update` and `delete` are strictly forbidden (`if false`).
4. **Path ID Hardening**: All single-document `get`, `create`, `update`, `delete` operations validate document IDs via `^[a-zA-Z0-9_\-]+$` and length `<= 128`.
5. **Satang Integer Integrity**: All monetary fields (`amountSatang`, `expectedSatang`, `goalSatang`, `targetSatang`) must be positive/non-negative integers (`is int`), never arbitrary strings or negative amounts.
6. **Consent Privacy Invariant**: `/public_donors/{donationId}` MUST NEVER contain `consent == 'none'`. When `consent != 'all'`, `amountSatang` MUST NOT be present or exposed.
7. **Strict Key Allowlisting**: Every `create` and `update` validates exact schema keys (`hasAll` + `hasOnly`) to block shadow fields (`isAdmin`, `bypassed`, etc.).
8. **Bounded Arrays & String Sizes**: Every string enforces `.size() <= MAX` and every array (`photos`, `evidenceIds`, `donationIds`, `handoverIds`, `milestones`, `approvedPhotoMediaIds`) enforces `.size() <= MAX`.
9. **Immutable Bank Ledger Amounts**: Once created, `bank_transactions` financial core fields (`bank`, `date`, `amountSatang`, `createdByUid`) cannot be mutated to match claimed slips.

## 2. The "Dirty Dozen" Attack Payloads (Must All Return `PERMISSION_DENIED`)
1. **Unauthenticated Internal Read**: `GET /donations/D-001` with `auth = null`.
2. **Unauthenticated Slip Read**: `GET /private_attachments/ATT-001` with `auth = null`.
3. **Unverified Email Spoof**: `WRITE /donations/D-999` with `auth.token.email = "wchoosri132@gmail.com"` and `email_verified = false`.
4. **Unauthorized Non-Workstation User**: `GET /staff_vault/USR-1` with verified email not in `/workstations`.
5. **Audit Tampering (Update)**: `UPDATE /audit_events/AUD-001` attempting to rewrite `reason` or `beforeSummary`.
6. **Audit Deletion**: `DELETE /audit_events/AUD-001` even by System Owner.
7. **Shadow Field Injection on Donation**: `CREATE /donations/D-SHADOW` containing extra key `isSuperVerified: true`.
8. **Public Donor Consent Leak**: `CREATE /public_donors/D-NONE` with `consent: "none"` or `consent: "anon"` plus `amountSatang: 500000`.
9. **ID Poisoning**: `CREATE /donations/bad..id/../../etc` or 200-char ID string.
10. **String / Denial-of-Wallet Oversize**: `CREATE /donations/D-BIG` with 5,000-character `name`.
11. **Negative / Non-Integer Satang**: `CREATE /donations/D-NEG` with `amountSatang: -100` or `"1000"`.
12. **Bank Statement Tampering**: `UPDATE /bank_transactions/B-01` attempting to mutate `amountSatang` or `date` on an existing statement row.
