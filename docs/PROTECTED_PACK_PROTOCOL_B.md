# AVANA Protected Pack — Protocol B Specification (Secure First Claim)

**Status:** Approved / Implemented  
**Protocol Version:** `1` (`PROTECTED_PACK_PROTOCOL_VERSION = 1`)  
**Format Version:** `1` (`PROTECTED_PACK_FORMAT_VERSION = 1`)  
**Source of Truth:**
- `apps/api/src/modules/generation/protected-pack-crypto.ts`
- `apps/api/src/modules/generation/protected-pack-challenge-store.ts`
- `apps/api/src/modules/generation/protected-pack-license-service.ts`
- `apps/api/src/modules/generation/drizzle-protected-pack-license-store.ts`
- `apps/api/src/modules/generation/in-memory-protected-pack-license-store.ts`
- `apps/api/src/modules/generation/protected-pack-routes.ts`
- `packages/domain/src/protected-pack-client.ts`

This document records the exact, currently implemented **Protocol B** contract for unclaimed `first_claim` Protected Pack licenses. It does not introduce new cryptographic primitives or alter the existing protocol.

---

## 1. Purpose & Ownership Modes

Protected Pack licenses support two `claimMode` values:

- **`assigned`**: Issued with a non-null `owner_user_id`. Only the assigned owner (or an authorized org admin) may request a challenge and activate a device.
- **`first_claim`**: Issued with `owner_user_id = NULL` and `claimed_at = NULL`, plus an encrypted claim verifier (`encrypted_claim_verifier`, `verifier_iv`, `verifier_auth_tag`). The first authenticated user who proves possession of the pack password (via `claimProof`) and completes the device-bound challenge claims ownership atomically and binds the single allowed device.

After a `first_claim` license is claimed (`owner_user_id IS NOT NULL`, `claimed_at IS NOT NULL`), it behaves identically to an owned license for status inspection, transfer, deactivation, and revocation.

---

## 2. Challenge Lifecycle

**Endpoint:** `POST /v1/protected-packs/licenses/:licenseId/challenge`  
**Auth:** Required (`requireAuth`)  
**HTTP Rate Limit:** `20` requests / `1 minute`

1. Validate device public keys (`publicKeySign`, `publicKeyWrap`).
2. Load the license by `licenseId`. Return `not_found` (`404`) if missing.
3. Determine `isUnclaimedFirstClaim = (license.claimMode === "first_claim" && license.ownerUserId === null)`.
   - If `!isUnclaimedFirstClaim` and `license.ownerUserId !== actor.userId`, require organization authorization (`content:review`).
4. Enforce per-`(userId, licenseId)` Redis lock via `isUserLicenseLocked` (fail-closed on Redis outage).
5. Reject if `license.status !== "active"` (`forbidden`, `403`).
6. If `!isUnclaimedFirstClaim`, reject if `license.lockedUntil > now` (`too_many_requests`, `429`).
   - Unclaimed `first_claim` licenses deliberately bypass global `license.lockedUntil` so attackers cannot DoS-lock the real owner.
7. Reject if an active device already exists (`conflict`, `409`).
8. Generate a 32-byte random `base64url` challenge with TTL `<= 60` seconds (`PROTECTED_PACK_CHALLENGE_TTL_SECONDS = 60`), bound to:
   - `licenseId`
   - `userId` (`actor.userId`)
   - `licenseGeneration`
   - `publicKeySign` (trimmed SPKI base64)
   - `publicKeyWrap` (trimmed SPKI base64)
9. Append `challenge_created` event to `protected_pack_activation_events`.
10. Return `{ licenseId, challenge, expiresAt, claimMode, licenseGeneration, protocolVersion, userId }`.

---

## 3. Device Key Validation

Both server and client enforce strict SPKI DER key validation (`validateSpkiPublicKeys`):

- **`publicKeySign`**: ECDSA key on curve `prime256v1` (`P-256`). Generated on client as non-extractable (`extractable: false`).
- **`publicKeyWrap`**: RSA key with `modulusLength >= 2048`. Generated on client as non-extractable (`extractable: false`) and used for `RSA-OAEP` (`SHA-256`) wrapping of `S_server`.

Invalid or missing public keys fail immediately with `bad_request` (`400`).

---

## 4. Claim Proof (Zero-Password-Transmission)

The plaintext pack password is never transmitted to the server.

### Key Derivation
1. `K_pw = PBKDF2-HMAC-SHA256(password, salt, kdfIterations)` (32 bytes, `600_000` iterations).
2. `V_key = HKDF-SHA256(ikm = K_pw, salt = packId, info = "avana-protected-pack-v1-claim-verifier", length = 32)`.
   - Strictly domain-separated from `KEK` (`info = "avana-protected-pack-v1-kek"`). Possessing `V_key` cannot decrypt pack content.

At issuance time (`claimMode === "first_claim"`), `V_key` is encrypted with the server `ENCRYPTION_KEY` using `AES-256-GCM` and canonical AAD `{ purpose: "protected_pack_claim_verifier_v1", licenseId, packId }`, and stored in `encrypted_claim_verifier`, `verifier_iv`, `verifier_auth_tag`.

### Canonical Payload & Proof
```json
{
  "challenge": "<nonce>",
  "licenseGeneration": 1,
  "licenseId": "<uuid>",
  "protocolVersion": 1,
  "publicKeySign": "<spki-b64>",
  "publicKeyWrap": "<spki-b64>",
  "userId": "<uuid>"
}
```
Keys are ordered alphabetically (`buildCanonicalClaimProofPayload`).

- Client computes: `claimProof = base64(HMAC-SHA256(V_key, canonicalPayload))`.
- Server decrypts `V_key` with AAD verification, recomputes expected HMAC, compares using `crypto.timingSafeEqual`, and zeroes `V_key` in a `finally` block.
- Tampered or missing verifier columns fail closed with `internal_error` (`500`), never registering a device or releasing `S_server`.
- Invalid `claimProof` rejects with `forbidden` (`403`) and leaves `owner_user_id` as `NULL`.

---

## 5. Activation & Replay Protection

**Endpoint:** `POST /v1/protected-packs/licenses/:licenseId/activate`  
**Auth:** Required (`requireAuth`)  
**HTTP Rate Limit:** `15` requests / `1 minute`

1. Validate non-empty `challenge`, `challengeSignature`, and SPKI public keys.
2. Load license and verify authorization (`isUnclaimedFirstClaim` allows any authenticated user to attempt claiming with valid `claimProof`).
3. Enforce per-`(userId, licenseId)` Redis lock (`isUserLicenseLocked`, fail-closed).
4. **Atomic Single-Use Challenge Consumption:** Execute Redis Lua script `LUA_ATOMIC_GET_DEL` before verifying signature or `claimProof`.
   - Any missing, expired, reused, or concurrently consumed challenge returns `null`.
   - Also validate exact match on `userId`, `publicKeySign`, `publicKeyWrap`, and `licenseGeneration`.
   - Any mismatch records a per-`(userId, licenseId)` failure and returns `bad_request` (`400`).
5. **Device Signature Verification:** Verify ECDSA `SHA-256` (`ieee-p1363`) signature over canonical JSON `{ challenge, licenseId, publicKeyWrap }`. Failure records a per-`(userId, licenseId)` failure and returns `forbidden` (`403`).
6. **Claim Proof Verification (unclaimed `first_claim` only):** Constant-time verification described in Section 4. Failure records a per-`(userId, licenseId)` failure and returns `forbidden` (`403`).
7. **Atomic Registration & Share Release:** Call `registerDevice` / `registerDeviceAtomic`.
8. Clear per-`(userId, licenseId)` failures on success (`clearUserLicenseFailures`).
9. Wrap `S_server` with the device's `RSA-OAEP-SHA256` public key, zero plaintext `S_server` in `finally`, and return `{ licenseId, packId, deviceId, deviceLabel, wrappedServerShareB64 }`.

---

## 6. Atomic Registration & Race Condition Safety

Inside a single database transaction (`registerDeviceAtomic`):

1. Acquire row-level lock: `SELECT id FROM protected_pack_licenses WHERE id = $1 FOR UPDATE`.
2. Re-check `status === 'active'`.
3. Re-check `licenseGeneration === expectedLicenseGeneration` (when provided).
4. Check `lockedUntil` **only when `!isUnclaimedFirstClaim`** (preserving global lockout for `assigned` and post-claim licenses while preventing global DoS on unclaimed `first_claim`).
5. Verify no row exists in `protected_pack_devices` with `status = 'active'` for this `licenseId` (backed by unique partial index `idx_protected_pack_devices_one_active`). Any unique violation (`23505`) maps to `conflict` (`409`).
6. When `claimOwnerUserId` is provided: verify `claimMode === 'first_claim' && ownerUserId === null`. Otherwise throw `forbidden` (`403`).
7. Insert the single active device row.
8. Update license row: set `owner_user_id` and `claimed_at` (if claiming), reset `failed_activation_attempts = 0` and `locked_until = NULL`.
9. Append `activated` event to `protected_pack_activation_events` (append-only trigger blocks `UPDATE`/`DELETE`).

On any mid-transaction failure, the entire transaction rolls back — leaving `owner_user_id = NULL` and no active device registered.

---

## 7. Rate Limiting & Lockout Isolation

Two independent lockout layers exist:

| Scope | Mechanism | Applies To | Threshold / Window | Failure Mode |
|---|---|---|---|---|
| **Per `(userId, licenseId)`** | Redis atomic Lua (`LUA_ATOMIC_INCR_LOCK`) | All challenge/activation failures (including `first_claim`) | `5` failures / `15 min` (`900s`) | **Fail-closed** (`internal_error` if Redis unavailable) |
| **Global license (`failed_activation_attempts`, `locked_until`)** | PostgreSQL `protected_pack_licenses` | `assigned` and post-claim `registerDevice` rejections (`conflict` / `forbidden`) | `5` failures / `15 min` | Skipped for unclaimed `first_claim` |

When an unclaimed `first_claim` attempt fails in `registerDevice` with `conflict` or `forbidden`, the service records an `activation_rejected` audit event **without** calling `recordFailedActivationAttempt`, ensuring concurrent race losers or malicious users cannot DoS-lock the real owner.

In `production`, Redis is mandatory (`resolveProtectedPackChallengeStore` throws `internal_error` rather than falling back to in-memory storage).

---

## 8. Error Handling Summary

| Condition | DomainError Code | HTTP Status |
|---|---|---|
| Missing/invalid SPKI keys, missing fields, expired/replayed/mismatched challenge, stale `licenseGeneration` | `bad_request` | `400` |
| Unauthenticated request | `unauthorized` | `401` |
| Revoked/suspended license, invalid signature, invalid/forwarded `claimProof`, already claimed by another user, unauthorized org/owner | `forbidden` | `403` |
| License not found | `not_found` | `404` |
| Active device already bound | `conflict` | `409` |
| Per-user Redis lock (or global DB lock for `assigned`) | `too_many_requests` | `429` |
| Missing `ENCRYPTION_KEY`, tampered `encrypted_claim_verifier`, Redis unavailable in production/lock check, DB error | `internal_error` | `500` |
