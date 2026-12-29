import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  asDocumentId,
  asOrganizationId,
  asUserId,
  buildActor,
  verifySignedLicenseGrantOffline,
  type OrganizationId,
  type UserId,
} from "@avana/domain";
import { InMemoryProtectedPackChallengeStore } from "../modules/generation/protected-pack-challenge-store.js";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import { ProtectedPackLicenseService } from "../modules/generation/protected-pack-license-service.js";
import {
  deriveGrantPublicKeySpkiPem,
  signLicenseGrant,
} from "../modules/generation/protected-pack-crypto.js";
import {
  generateDeviceKeyPairs,
  signActivationChallenge,
} from "../modules/generation/protected-pack-client.js";

const TEST_MASTER_KEY = randomBytes(32).toString("hex");
const { privateKey: GRANT_PRIV_PEM } = generateKeyPairSync("ec", {
  namedCurve: "prime256v1",
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});
const GRANT_PUB_PEM = deriveGrantPublicKeySpkiPem(GRANT_PRIV_PEM);
const KEY_RING = { v1: GRANT_PUB_PEM };

const DAY_MS = 24 * 60 * 60 * 1000;

describe("AVANA Pack — Stage 2 (Permanent Offline) & Stage 3 (Transfer Policy)", () => {
  let orgId: OrganizationId;
  let adminActor: ReturnType<typeof buildActor>;
  let ownerUserId: UserId;
  let ownerActor: ReturnType<typeof buildActor>;
  let licenseStore: InMemoryProtectedPackLicenseStore;
  let challengeStore: InMemoryProtectedPackChallengeStore;
  let service: ProtectedPackLicenseService;

  beforeEach(() => {
    orgId = asOrganizationId(randomUUID());
    const adminId = asUserId(randomUUID());
    ownerUserId = asUserId(randomUUID());
    adminActor = buildActor({
      userId: adminId,
      globalRole: "platform_admin",
      role: "platform_admin",
      memberships: [{ organizationId: orgId, role: "organization_admin" }],
    });
    ownerActor = buildActor({
      userId: ownerUserId,
      role: "student",
      memberships: [{ organizationId: orgId, role: "student" }],
    });
    licenseStore = new InMemoryProtectedPackLicenseStore();
    challengeStore = new InMemoryProtectedPackChallengeStore();
    service = new ProtectedPackLicenseService({
      licenseStore,
      challengeStore,
      serverEncryptionKey: TEST_MASTER_KEY,
      grantSigningConfig: { privateKeyPem: GRANT_PRIV_PEM, keyId: "v1" },
    });
  });

  async function issueAndActivatePermanent(packId: string) {
    const issued = await service.issueLicenseAndEncryptPack({
      actor: adminActor,
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      ownerUserId,
      packId,
      plaintext: JSON.stringify({ hello: "world" }),
    });
    const device = await generateDeviceKeyPairs();
    const challenge = await service.createActivationChallenge({
      actor: ownerActor,
      licenseId: issued.license.id,
      publicKeySign: device.publicKeySignSpkiB64,
      publicKeyWrap: device.publicKeyWrapSpkiB64,
    });
    const sig = await signActivationChallenge(
      {
        challenge: challenge.challenge,
        licenseId: issued.license.id,
        publicKeyWrapSpkiB64: device.publicKeyWrapSpkiB64,
      },
      device.signKeyPair.privateKey,
    );
    const activated = await service.activateWithChallenge({
      actor: ownerActor,
      licenseId: issued.license.id,
      publicKeySign: device.publicKeySignSpkiB64,
      publicKeyWrap: device.publicKeyWrapSpkiB64,
      challenge: challenge.challenge,
      challengeSignature: sig,
      deviceLabel: "Device 1",
    });
    return { license: issued.license, device, activated };
  }

  it("permanent grant has offlineValidUntil = null and remains valid after 1 year and 3 years offline", async () => {
    const t0 = new Date("2026-01-01T00:00:00.000Z");
    const device = await generateDeviceKeyPairs();
    const grant = signLicenseGrant({
      licenseId: randomUUID(),
      packId: "pack-perm-offline",
      userId: ownerUserId,
      devicePublicKeySign: device.publicKeySignSpkiB64,
      accessType: "permanent",
      expiresAt: null,
      licenseGeneration: 1,
      now: t0,
      signingConfig: { privateKeyPem: GRANT_PRIV_PEM, keyId: "v1" },
    });

    expect(grant.payload.offlineValidUntil).toBeNull();

    const after1Year = await verifySignedLicenseGrantOffline({
      grant,
      publicKeyRing: KEY_RING,
      expectedLicenseId: grant.payload.licenseId,
      expectedPackId: "pack-perm-offline",
      expectedUserId: ownerUserId,
      expectedDevicePublicKeySign: device.publicKeySignSpkiB64,
      nowMs: t0.getTime() + 365 * DAY_MS,
    });
    expect(after1Year).toEqual({ valid: true });

    const after3Years = await verifySignedLicenseGrantOffline({
      grant,
      publicKeyRing: KEY_RING,
      expectedLicenseId: grant.payload.licenseId,
      expectedPackId: "pack-perm-offline",
      expectedUserId: ownerUserId,
      expectedDevicePublicKeySign: device.publicKeySignSpkiB64,
      nowMs: t0.getTime() + 3 * 365 * DAY_MS,
    });
    expect(after3Years).toEqual({ valid: true });
  });

  it("subscription grant still enforces 30-day offline check-in and subscription expiry", async () => {
    const t0 = new Date("2026-01-01T00:00:00.000Z");
    const subExpires = new Date(t0.getTime() + 60 * DAY_MS).toISOString();
    const device = await generateDeviceKeyPairs();
    const grant = signLicenseGrant({
      licenseId: randomUUID(),
      packId: "pack-sub-offline",
      userId: ownerUserId,
      devicePublicKeySign: device.publicKeySignSpkiB64,
      accessType: "subscription",
      expiresAt: subExpires,
      licenseGeneration: 1,
      now: t0,
      signingConfig: { privateKeyPem: GRANT_PRIV_PEM, keyId: "v1" },
    });

    expect(grant.payload.offlineValidUntil).toBe(
      new Date(t0.getTime() + 30 * DAY_MS).toISOString(),
    );

    const day29 = await verifySignedLicenseGrantOffline({
      grant,
      publicKeyRing: KEY_RING,
      expectedLicenseId: grant.payload.licenseId,
      expectedPackId: "pack-sub-offline",
      expectedUserId: ownerUserId,
      expectedDevicePublicKeySign: device.publicKeySignSpkiB64,
      nowMs: t0.getTime() + 29 * DAY_MS,
    });
    expect(day29).toEqual({ valid: true });

    const day31 = await verifySignedLicenseGrantOffline({
      grant,
      publicKeyRing: KEY_RING,
      expectedLicenseId: grant.payload.licenseId,
      expectedPackId: "pack-sub-offline",
      expectedUserId: ownerUserId,
      expectedDevicePublicKeySign: device.publicKeySignSpkiB64,
      nowMs: t0.getTime() + 31 * DAY_MS,
    });
    expect(day31).toEqual({ valid: false, reason: "offline_checkin_expired" });

    const day61 = await verifySignedLicenseGrantOffline({
      grant,
      publicKeyRing: KEY_RING,
      expectedLicenseId: grant.payload.licenseId,
      expectedPackId: "pack-sub-offline",
      expectedUserId: ownerUserId,
      expectedDevicePublicKeySign: device.publicKeySignSpkiB64,
      nowMs: t0.getTime() + 61 * DAY_MS,
    });
    expect(day61).toEqual({ valid: false, reason: "subscription_expired" });
  });

  it("revocation is enforced on the first online reconnect (refreshLicenseGrant) and bumps generation", async () => {
    const { license, device, activated } =
      await issueAndActivatePermanent("pack-revoke-reconnect");
    expect(activated.signedGrant?.payload.offlineValidUntil).toBeNull();

    const okRefresh = await service.refreshLicenseGrant({
      actor: ownerActor,
      licenseId: license.id,
      devicePublicKeySign: device.publicKeySignSpkiB64,
    });
    expect(okRefresh.signedGrant?.payload.offlineValidUntil).toBeNull();

    const revoked = await service.revokeLicense({
      actor: adminActor,
      organizationId: orgId,
      licenseId: license.id,
      reason: "admin_revocation_test",
    });
    expect(revoked.status).toBe("revoked");
    expect(revoked.licenseGeneration).toBeGreaterThan(license.licenseGeneration);

    await expect(
      service.refreshLicenseGrant({
        actor: ownerActor,
        licenseId: license.id,
        devicePublicKeySign: device.publicKeySignSpkiB64,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("blocks self-service transfer for subscription licenses, allows support/admin override", async () => {
    const subLicense = await licenseStore.createLicenseWithIssuedEvent({
      organizationId: orgId,
      documentId: asDocumentId(randomUUID()),
      courseId: null,
      ownerUserId,
      packId: "pack-sub-transfer",
      accessType: "subscription",
      expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(),
      encryptedServerShare: "enc",
      shareIv: "iv",
      shareAuthTag: "tag",
      actorUserId: ownerUserId,
    });

    await expect(
      service.transferOwnLicense({
        actor: ownerActor,
        licenseId: subLicense.id,
        reason: "user_wants_new_laptop",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const overridden = await service.transferLicense({
      actor: adminActor,
      organizationId: orgId,
      licenseId: subLicense.id,
      reason: "support_approved_hardware_failure",
      adminOverride: true,
    });
    expect(overridden.license.licenseGeneration).toBe(
      subLicense.licenseGeneration + 1,
    );
  });

  it("enforces 90-day cooldown for permanent self-service transfers (no 2-transfer cap) and prevents two active devices", async () => {
    const { license, device } = await issueAndActivatePermanent(
      "pack-perm-transfer-90d",
    );
    const t0 = new Date("2026-01-01T00:00:00.000Z");

    const first = await service.transferLicense({
      actor: ownerActor,
      organizationId: orgId,
      licenseId: license.id,
      reason: "new_phone_1",
      now: t0,
    });
    expect(first.revokedDevice?.status).toBe("revoked");
    expect(first.license.lastSelfTransferAt).toBe(t0.toISOString());
    expect(first.license.transferCount).toBe(1);

    const device2 = await generateDeviceKeyPairs();
    const ch2 = await service.createActivationChallenge({
      actor: ownerActor,
      licenseId: license.id,
      publicKeySign: device2.publicKeySignSpkiB64,
      publicKeyWrap: device2.publicKeyWrapSpkiB64,
    });
    const sig2 = await signActivationChallenge(
      {
        challenge: ch2.challenge,
        licenseId: license.id,
        publicKeyWrapSpkiB64: device2.publicKeyWrapSpkiB64,
      },
      device2.signKeyPair.privateKey,
    );
    await service.activateWithChallenge({
      actor: ownerActor,
      licenseId: license.id,
      publicKeySign: device2.publicKeySignSpkiB64,
      publicKeyWrap: device2.publicKeyWrapSpkiB64,
      challenge: ch2.challenge,
      challengeSignature: sig2,
      deviceLabel: "Device 2",
    });

    await expect(
      service.createActivationChallenge({
        actor: ownerActor,
        licenseId: license.id,
        publicKeySign: device.publicKeySignSpkiB64,
        publicKeyWrap: device.publicKeyWrapSpkiB64,
      }),
    ).rejects.toMatchObject({ code: "conflict" });

    await expect(
      service.transferLicense({
        actor: ownerActor,
        organizationId: orgId,
        licenseId: license.id,
        reason: "too_early",
        now: new Date(t0.getTime() + 89 * DAY_MS),
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const t90 = new Date(t0.getTime() + 90 * DAY_MS);
    const second = await service.transferLicense({
      actor: ownerActor,
      organizationId: orgId,
      licenseId: license.id,
      reason: "new_phone_2",
      now: t90,
    });
    expect(second.license.transferCount).toBe(2);
    expect(second.license.lastSelfTransferAt).toBe(t90.toISOString());

    const t180 = new Date(t0.getTime() + 180 * DAY_MS);
    const third = await service.transferLicense({
      actor: ownerActor,
      organizationId: orgId,
      licenseId: license.id,
      reason: "new_phone_3",
      now: t180,
    });
    expect(third.license.transferCount).toBe(3);
    expect(third.license.lastSelfTransferAt).toBe(t180.toISOString());

    const overridden = await service.transferLicense({
      actor: adminActor,
      organizationId: orgId,
      licenseId: license.id,
      reason: "support_override",
      adminOverride: true,
      now: new Date(t0.getTime() + 181 * DAY_MS),
    });
    expect(overridden.license.transferCount).toBe(3);
    expect(overridden.license.lastSelfTransferAt).toBe(t180.toISOString());
  });
});
