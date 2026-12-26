/* eslint-disable no-secrets/no-secrets */
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  asDocumentId,
  asOrganizationId,
  asUserId,
  buildActor,
  DomainError,
} from "@avana/domain";
import {
  InMemoryProtectedPackChallengeStore,
  RedisProtectedPackChallengeStore,
} from "../modules/generation/protected-pack-challenge-store.js";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import {
  computeClaimProof,
  deriveClaimVerifierKey,
  derivePasswordKey,
  PROTECTED_PACK_PROTOCOL_VERSION,
} from "../modules/generation/protected-pack-crypto.js";
import { ProtectedPackLicenseService } from "../modules/generation/protected-pack-license-service.js";
import type { Redis } from "ioredis";

const TEST_MASTER_KEY_HEX =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function createTestDeviceKeys() {
  const signPair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const wrapPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    signPrivateKey: signPair.privateKey,
    publicKeySign: signPair.publicKey
      .export({ format: "der", type: "spki" })
      .toString("base64"),
    publicKeyWrap: wrapPair.publicKey
      .export({ format: "der", type: "spki" })
      .toString("base64"),
  };
}

function signDeviceChallenge(
  signPrivateKey: ReturnType<typeof createTestDeviceKeys>["signPrivateKey"],
  challenge: string,
  licenseId: string,
  publicKeyWrap: string,
): string {
  const canonical = JSON.stringify({ challenge, licenseId, publicKeyWrap });
  return sign("sha256", Buffer.from(canonical, "utf8"), {
    key: signPrivateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64");
}

function computeTestClaimProof(params: {
  password: string;
  saltB64: string;
  iterations: number;
  packId: string;
  challenge: string;
  licenseGeneration: number;
  licenseId: string;
  publicKeySign: string;
  publicKeyWrap: string;
  userId: string;
}): string {
  const kPw = derivePasswordKey(
    params.password,
    Buffer.from(params.saltB64, "base64"),
    params.iterations,
  );
  const vKey = deriveClaimVerifierKey(kPw, params.packId);
  try {
    return computeClaimProof(vKey, {
      challenge: params.challenge,
      licenseGeneration: params.licenseGeneration,
      licenseId: params.licenseId,
      protocolVersion: PROTECTED_PACK_PROTOCOL_VERSION,
      publicKeySign: params.publicKeySign,
      publicKeyWrap: params.publicKeyWrap,
      userId: params.userId,
    });
  } finally {
    kPw.fill(0);
    vKey.fill(0);
  }
}

function setup() {
  const orgId = asOrganizationId("11111111-1111-4111-8111-111111111111");
  const otherOrgId = asOrganizationId("22222222-2222-4222-8222-222222222222");
  const docId = asDocumentId("33333333-3333-4333-8333-333333333333");
  const adminActor = buildActor({
    userId: asUserId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
    globalRole: "platform_admin",
    role: "platform_admin",
    memberships: [{ organizationId: orgId, role: "organization_admin" }],
  });
  const userA = buildActor({
    userId: asUserId("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
    role: "student",
    memberships: [],
  });
  const userB = buildActor({
    userId: asUserId("cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
    role: "student",
    memberships: [],
  });
  const otherOrgAdmin = buildActor({
    userId: asUserId("dddddddd-dddd-4ddd-8ddd-dddddddddddd"),
    role: "organization_admin",
    memberships: [{ organizationId: otherOrgId, role: "organization_admin" }],
  });

  const licenseStore = new InMemoryProtectedPackLicenseStore();
  const challengeStore = new InMemoryProtectedPackChallengeStore();
  const service = new ProtectedPackLicenseService({
    licenseStore,
    challengeStore,
    serverEncryptionKey: TEST_MASTER_KEY_HEX,
  });

  return {
    orgId,
    otherOrgId,
    docId,
    adminActor,
    userA,
    userB,
    otherOrgAdmin,
    licenseStore,
    challengeStore,
    service,
  };
}

describe("AVANA Protected Pack — Phase 2.2 Security Hardening", () => {
  it("1. rejects first_claim with wrong password (403), leaves ownerUserId null, registers no device, and returns no S_server", async () => {
    const ctx = setup();
    const { license, envelope } = await ctx.service.issueLicenseAndEncryptPack({
      actor: ctx.adminActor,
      organizationId: ctx.orgId,
      documentId: ctx.docId,
      claimMode: "first_claim",
      ownerUserId: null,
      packId: "pack-fc-wrong-pw",
      plaintext: JSON.stringify({ secret: "TOP_SECRET" }),
      password: "CorrectPassword!123",
    });

    expect(license.ownerUserId).toBeNull();
    expect(license.claimMode).toBe("first_claim");

    const device = createTestDeviceKeys();
    const ch = await ctx.service.createActivationChallenge({
      actor: ctx.userA,
      licenseId: license.id,
      publicKeySign: device.publicKeySign,
      publicKeyWrap: device.publicKeyWrap,
    });

    const wrongProof = computeTestClaimProof({
      password: "WrongPassword!999",
      saltB64: envelope.salt,
      iterations: envelope.algorithms.kdfIterations,
      packId: envelope.packId,
      challenge: ch.challenge,
      licenseGeneration: ch.licenseGeneration,
      licenseId: license.id,
      publicKeySign: device.publicKeySign,
      publicKeyWrap: device.publicKeyWrap,
      userId: ctx.userA.userId,
    });

    await expect(
      ctx.service.activateWithChallenge({
        actor: ctx.userA,
        licenseId: license.id,
        publicKeySign: device.publicKeySign,
        publicKeyWrap: device.publicKeyWrap,
        challenge: ch.challenge,
        challengeSignature: signDeviceChallenge(
          device.signPrivateKey,
          ch.challenge,
          license.id,
          device.publicKeyWrap,
        ),
        claimProof: wrongProof,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const reloaded = await ctx.licenseStore.findLicenseById(license.id);
    expect(reloaded?.ownerUserId).toBeNull();
    expect(reloaded?.claimedAt).toBeNull();
    expect(
      await ctx.licenseStore.findActiveDeviceByLicenseId(license.id),
    ).toBeUndefined();
  });

  it("2. blocks forwarding of User A challenge or claimProof to User B session", async () => {
    const ctx = setup();
    const { license, envelope } = await ctx.service.issueLicenseAndEncryptPack({
      actor: ctx.adminActor,
      organizationId: ctx.orgId,
      documentId: ctx.docId,
      claimMode: "first_claim",
      ownerUserId: null,
      packId: "pack-fc-forward",
      plaintext: "secret",
      password: "CorrectPassword!123",
    });

    // Case A: User A's challenge replayed by User B -> rejected (challenge_user_mismatch)
    const devA = createTestDeviceKeys();
    const chA = await ctx.service.createActivationChallenge({
      actor: ctx.userA,
      licenseId: license.id,
      publicKeySign: devA.publicKeySign,
      publicKeyWrap: devA.publicKeyWrap,
    });
    const proofA = computeTestClaimProof({
      password: "CorrectPassword!123",
      saltB64: envelope.salt,
      iterations: envelope.algorithms.kdfIterations,
      packId: envelope.packId,
      challenge: chA.challenge,
      licenseGeneration: chA.licenseGeneration,
      licenseId: license.id,
      publicKeySign: devA.publicKeySign,
      publicKeyWrap: devA.publicKeyWrap,
      userId: ctx.userA.userId,
    });

    await expect(
      ctx.service.activateWithChallenge({
        actor: ctx.userB,
        licenseId: license.id,
        publicKeySign: devA.publicKeySign,
        publicKeyWrap: devA.publicKeyWrap,
        challenge: chA.challenge,
        challengeSignature: signDeviceChallenge(
          devA.signPrivateKey,
          chA.challenge,
          license.id,
          devA.publicKeyWrap,
        ),
        claimProof: proofA,
      }),
    ).rejects.toMatchObject({ code: "bad_request" });

    // Case B: User B gets own challenge but forwards User A's claimProof -> rejected (403)
    const devB = createTestDeviceKeys();
    const chB = await ctx.service.createActivationChallenge({
      actor: ctx.userB,
      licenseId: license.id,
      publicKeySign: devB.publicKeySign,
      publicKeyWrap: devB.publicKeyWrap,
    });
    const proofBoundToUserA = computeTestClaimProof({
      password: "CorrectPassword!123",
      saltB64: envelope.salt,
      iterations: envelope.algorithms.kdfIterations,
      packId: envelope.packId,
      challenge: chB.challenge,
      licenseGeneration: chB.licenseGeneration,
      licenseId: license.id,
      publicKeySign: devB.publicKeySign,
      publicKeyWrap: devB.publicKeyWrap,
      userId: ctx.userA.userId, // wrong userId!
    });

    await expect(
      ctx.service.activateWithChallenge({
        actor: ctx.userB,
        licenseId: license.id,
        publicKeySign: devB.publicKeySign,
        publicKeyWrap: devB.publicKeyWrap,
        challenge: chB.challenge,
        challengeSignature: signDeviceChallenge(
          devB.signPrivateKey,
          chB.challenge,
          license.id,
          devB.publicKeyWrap,
        ),
        claimProof: proofBoundToUserA,
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    const reloaded = await ctx.licenseStore.findLicenseById(license.id);
    expect(reloaded?.ownerUserId).toBeNull();
  });

  it("3. allows exactly one winner under concurrent first_claim race condition", async () => {
    const ctx = setup();
    const { license, envelope } = await ctx.service.issueLicenseAndEncryptPack({
      actor: ctx.adminActor,
      organizationId: ctx.orgId,
      documentId: ctx.docId,
      claimMode: "first_claim",
      ownerUserId: null,
      packId: "pack-fc-race",
      plaintext: "secret",
      password: "RacePassword!123",
    });

    const devA = createTestDeviceKeys();
    const devB = createTestDeviceKeys();
    const [chA, chB] = await Promise.all([
      ctx.service.createActivationChallenge({
        actor: ctx.userA,
        licenseId: license.id,
        publicKeySign: devA.publicKeySign,
        publicKeyWrap: devA.publicKeyWrap,
      }),
      ctx.service.createActivationChallenge({
        actor: ctx.userB,
        licenseId: license.id,
        publicKeySign: devB.publicKeySign,
        publicKeyWrap: devB.publicKeyWrap,
      }),
    ]);

    const results = await Promise.allSettled([
      ctx.service.activateWithChallenge({
        actor: ctx.userA,
        licenseId: license.id,
        publicKeySign: devA.publicKeySign,
        publicKeyWrap: devA.publicKeyWrap,
        challenge: chA.challenge,
        challengeSignature: signDeviceChallenge(
          devA.signPrivateKey,
          chA.challenge,
          license.id,
          devA.publicKeyWrap,
        ),
        claimProof: computeTestClaimProof({
          password: "RacePassword!123",
          saltB64: envelope.salt,
          iterations: envelope.algorithms.kdfIterations,
          packId: envelope.packId,
          challenge: chA.challenge,
          licenseGeneration: chA.licenseGeneration,
          licenseId: license.id,
          publicKeySign: devA.publicKeySign,
          publicKeyWrap: devA.publicKeyWrap,
          userId: ctx.userA.userId,
        }),
      }),
      ctx.service.activateWithChallenge({
        actor: ctx.userB,
        licenseId: license.id,
        publicKeySign: devB.publicKeySign,
        publicKeyWrap: devB.publicKeyWrap,
        challenge: chB.challenge,
        challengeSignature: signDeviceChallenge(
          devB.signPrivateKey,
          chB.challenge,
          license.id,
          devB.publicKeyWrap,
        ),
        claimProof: computeTestClaimProof({
          password: "RacePassword!123",
          saltB64: envelope.salt,
          iterations: envelope.algorithms.kdfIterations,
          packId: envelope.packId,
          challenge: chB.challenge,
          licenseGeneration: chB.licenseGeneration,
          licenseId: license.id,
          publicKeySign: devB.publicKeySign,
          publicKeyWrap: devB.publicKeyWrap,
          userId: ctx.userB.userId,
        }),
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const reloaded = await ctx.licenseStore.findLicenseById(license.id);
    expect([ctx.userA.userId, ctx.userB.userId]).toContain(
      reloaded?.ownerUserId,
    );
    expect(reloaded?.claimedAt).not.toBeNull();
    // Ensure race loser did not trigger or increment global license lockout
    expect(reloaded?.failedActivationAttempts).toBe(0);
    expect(reloaded?.lockedUntil).toBeNull();
    const devices = await ctx.licenseStore.listDevicesByLicenseId(license.id);
    expect(devices.filter((d) => d.status === "active")).toHaveLength(1);
  });

  it("4. fails closed (500) on tampered encrypted_claim_verifier without releasing S_server", async () => {
    const ctx = setup();
    const { license, envelope } = await ctx.service.issueLicenseAndEncryptPack({
      actor: ctx.adminActor,
      organizationId: ctx.orgId,
      documentId: ctx.docId,
      claimMode: "first_claim",
      ownerUserId: null,
      packId: "pack-fc-tampered",
      plaintext: "secret",
      password: "TamperPassword!123",
    });

    // Tamper verifierAuthTag directly in store backing map
    const map = (ctx.licenseStore as unknown as {
      licenses: Map<string, { verifierAuthTag: string | null }>;
    }).licenses;
    const stored = map.get(license.id)!;
    stored.verifierAuthTag = "AAAA" + (stored.verifierAuthTag ?? "").slice(4);

    const devA = createTestDeviceKeys();
    const ch = await ctx.service.createActivationChallenge({
      actor: ctx.userA,
      licenseId: license.id,
      publicKeySign: devA.publicKeySign,
      publicKeyWrap: devA.publicKeyWrap,
    });

    await expect(
      ctx.service.activateWithChallenge({
        actor: ctx.userA,
        licenseId: license.id,
        publicKeySign: devA.publicKeySign,
        publicKeyWrap: devA.publicKeyWrap,
        challenge: ch.challenge,
        challengeSignature: signDeviceChallenge(
          devA.signPrivateKey,
          ch.challenge,
          license.id,
          devA.publicKeyWrap,
        ),
        claimProof: computeTestClaimProof({
          password: "TamperPassword!123",
          saltB64: envelope.salt,
          iterations: envelope.algorithms.kdfIterations,
          packId: envelope.packId,
          challenge: ch.challenge,
          licenseGeneration: ch.licenseGeneration,
          licenseId: license.id,
          publicKeySign: devA.publicKeySign,
          publicKeyWrap: devA.publicKeyWrap,
          userId: ctx.userA.userId,
        }),
      }),
    ).rejects.toMatchObject({ code: "internal_error" });

    expect(
      await ctx.licenseStore.findActiveDeviceByLicenseId(license.id),
    ).toBeUndefined();
  });

  it("5. enforces IDOR isolation for my-licenses, self-service transfer, cross-org list, and revoke", async () => {
    const ctx = setup();
    const { license } = await ctx.service.issueLicenseAndEncryptPack({
      actor: ctx.adminActor,
      organizationId: ctx.orgId,
      documentId: ctx.docId,
      claimMode: "assigned",
      ownerUserId: ctx.userA.userId,
      packId: "pack-idor-check",
      plaintext: "secret",
      password: "IdorPassword!123",
    });

    const userAList = await ctx.service.listMyLicenses(ctx.userA);
    const userBList = await ctx.service.listMyLicenses(ctx.userB);
    expect(userAList).toHaveLength(1);
    expect(userAList[0]?.license.id).toBe(license.id);
    expect(userBList).toHaveLength(0);

    // Non-owner cannot self-service transfer
    await expect(
      ctx.service.transferOwnLicense({
        actor: ctx.userB,
        licenseId: license.id,
        reason: "hijack",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });

    // Cross-organization admin cannot list org licenses
    await expect(
      ctx.service.listOrganizationLicenses(ctx.otherOrgAdmin, ctx.orgId),
    ).rejects.toMatchObject({ code: "forbidden" });

    // Non-admin cannot revoke license
    await expect(
      ctx.service.revokeLicense({
        actor: ctx.userA,
        organizationId: ctx.orgId,
        licenseId: license.id,
        reason: "unauthorized",
      }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("6. isolates per-user lockout so User B can still claim after User A hits 5 failures, and fails closed on Redis error", async () => {
    const ctx = setup();
    const { license, envelope } = await ctx.service.issueLicenseAndEncryptPack({
      actor: ctx.adminActor,
      organizationId: ctx.orgId,
      documentId: ctx.docId,
      claimMode: "first_claim",
      ownerUserId: null,
      packId: "pack-lock-isolation",
      plaintext: "secret",
      password: "RealPassword!123",
    });

    const devA = createTestDeviceKeys();
    for (let i = 0; i < 5; i += 1) {
      const ch = await ctx.service.createActivationChallenge({
        actor: ctx.userA,
        licenseId: license.id,
        publicKeySign: devA.publicKeySign,
        publicKeyWrap: devA.publicKeyWrap,
      });
      await expect(
        ctx.service.activateWithChallenge({
          actor: ctx.userA,
          licenseId: license.id,
          publicKeySign: devA.publicKeySign,
          publicKeyWrap: devA.publicKeyWrap,
          challenge: ch.challenge,
          challengeSignature: signDeviceChallenge(
            devA.signPrivateKey,
            ch.challenge,
            license.id,
            devA.publicKeyWrap,
          ),
          claimProof: "AAAA",
        }),
      ).rejects.toMatchObject({ code: "forbidden" });
    }

    // User A is now locked (429), while global license state remains unlocked
    const preClaimLicense = await ctx.licenseStore.findLicenseById(license.id);
    expect(preClaimLicense?.failedActivationAttempts).toBe(0);
    expect(preClaimLicense?.lockedUntil).toBeNull();

    await expect(
      ctx.service.createActivationChallenge({
        actor: ctx.userA,
        licenseId: license.id,
        publicKeySign: devA.publicKeySign,
        publicKeyWrap: devA.publicKeyWrap,
      }),
    ).rejects.toMatchObject({ code: "too_many_requests" });

    // User B is NOT affected and can claim successfully!
    const devB = createTestDeviceKeys();
    const chB = await ctx.service.createActivationChallenge({
      actor: ctx.userB,
      licenseId: license.id,
      publicKeySign: devB.publicKeySign,
      publicKeyWrap: devB.publicKeyWrap,
    });
    const granted = await ctx.service.activateWithChallenge({
      actor: ctx.userB,
      licenseId: license.id,
      publicKeySign: devB.publicKeySign,
      publicKeyWrap: devB.publicKeyWrap,
      challenge: chB.challenge,
      challengeSignature: signDeviceChallenge(
        devB.signPrivateKey,
        chB.challenge,
        license.id,
        devB.publicKeyWrap,
      ),
      claimProof: computeTestClaimProof({
        password: "RealPassword!123",
        saltB64: envelope.salt,
        iterations: envelope.algorithms.kdfIterations,
        packId: envelope.packId,
        challenge: chB.challenge,
        licenseGeneration: chB.licenseGeneration,
        licenseId: license.id,
        publicKeySign: devB.publicKeySign,
        publicKeyWrap: devB.publicKeyWrap,
        userId: ctx.userB.userId,
      }),
    });
    expect(granted.wrappedServerShareB64).toBeTruthy();

    // Redis failure fails closed (never bypasses rate limit)
    const brokenRedis = {
      get: async () => {
        throw new Error("Redis down");
      },
      eval: async () => {
        throw new Error("Redis down");
      },
    } as unknown as Redis;
    const brokenStore = new RedisProtectedPackChallengeStore(brokenRedis);
    await expect(
      brokenStore.isUserLicenseLocked({
        userId: ctx.userA.userId,
        licenseId: license.id,
      }),
    ).rejects.toBeInstanceOf(DomainError);
    await expect(
      brokenStore.recordUserLicenseFailure({
        userId: ctx.userA.userId,
        licenseId: license.id,
      }),
    ).rejects.toBeInstanceOf(DomainError);
  });

  it("7. leaves ownerUserId null and no device when registerDeviceAtomic fails mid-claim (rollback invariant)", async () => {
    const ctx = setup();
    const failingStore = Object.create(
      ctx.licenseStore,
    ) as InMemoryProtectedPackLicenseStore;
    failingStore.registerDeviceAtomic = async () => {
      throw new DomainError("internal_error", "Simulated DB failure during insert");
    };
    const svc = new ProtectedPackLicenseService({
      licenseStore: failingStore,
      challengeStore: ctx.challengeStore,
      serverEncryptionKey: TEST_MASTER_KEY_HEX,
    });

    const { license, envelope } = await ctx.service.issueLicenseAndEncryptPack({
      actor: ctx.adminActor,
      organizationId: ctx.orgId,
      documentId: ctx.docId,
      claimMode: "first_claim",
      ownerUserId: null,
      packId: "pack-fc-rollback",
      plaintext: "secret",
      password: "RollbackPassword!123",
    });

    const devA = createTestDeviceKeys();
    const ch = await svc.createActivationChallenge({
      actor: ctx.userA,
      licenseId: license.id,
      publicKeySign: devA.publicKeySign,
      publicKeyWrap: devA.publicKeyWrap,
    });

    await expect(
      svc.activateWithChallenge({
        actor: ctx.userA,
        licenseId: license.id,
        publicKeySign: devA.publicKeySign,
        publicKeyWrap: devA.publicKeyWrap,
        challenge: ch.challenge,
        challengeSignature: signDeviceChallenge(
          devA.signPrivateKey,
          ch.challenge,
          license.id,
          devA.publicKeyWrap,
        ),
        claimProof: computeTestClaimProof({
          password: "RollbackPassword!123",
          saltB64: envelope.salt,
          iterations: envelope.algorithms.kdfIterations,
          packId: envelope.packId,
          challenge: ch.challenge,
          licenseGeneration: ch.licenseGeneration,
          licenseId: license.id,
          publicKeySign: devA.publicKeySign,
          publicKeyWrap: devA.publicKeyWrap,
          userId: ctx.userA.userId,
        }),
      }),
    ).rejects.toThrow("Simulated DB failure");

    const reloaded = await ctx.licenseStore.findLicenseById(license.id);
    expect(reloaded?.ownerUserId).toBeNull();
    expect(reloaded?.claimedAt).toBeNull();
    expect(
      await ctx.licenseStore.findActiveDeviceByLicenseId(license.id),
    ).toBeUndefined();
  });

  it("8. does not allow unclaimed first_claim to be blocked by global lockedUntil, and does not bump global counter on first_claim conflict/forbidden", async () => {
    const ctx = setup();
    const { license, envelope } = await ctx.service.issueLicenseAndEncryptPack({
      actor: ctx.adminActor,
      organizationId: ctx.orgId,
      documentId: ctx.docId,
      claimMode: "first_claim",
      ownerUserId: null,
      packId: "pack-fc-no-global-lock",
      plaintext: "secret",
      password: "OwnerPassword!123",
    });

    // Simulate a legacy/external global lockedUntil being set on an unclaimed first_claim row
    const map = (ctx.licenseStore as unknown as {
      licenses: Map<string, { failedActivationAttempts: number; lockedUntil: string | null }>;
    }).licenses;
    const stored = map.get(license.id)!;
    stored.lockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    stored.failedActivationAttempts = 5;

    const devOwner = createTestDeviceKeys();
    const chOwner = await ctx.service.createActivationChallenge({
      actor: ctx.userB,
      licenseId: license.id,
      publicKeySign: devOwner.publicKeySign,
      publicKeyWrap: devOwner.publicKeyWrap,
    });
    const granted = await ctx.service.activateWithChallenge({
      actor: ctx.userB,
      licenseId: license.id,
      publicKeySign: devOwner.publicKeySign,
      publicKeyWrap: devOwner.publicKeyWrap,
      challenge: chOwner.challenge,
      challengeSignature: signDeviceChallenge(
        devOwner.signPrivateKey,
        chOwner.challenge,
        license.id,
        devOwner.publicKeyWrap,
      ),
      claimProof: computeTestClaimProof({
        password: "OwnerPassword!123",
        saltB64: envelope.salt,
        iterations: envelope.algorithms.kdfIterations,
        packId: envelope.packId,
        challenge: chOwner.challenge,
        licenseGeneration: chOwner.licenseGeneration,
        licenseId: license.id,
        publicKeySign: devOwner.publicKeySign,
        publicKeyWrap: devOwner.publicKeyWrap,
        userId: ctx.userB.userId,
      }),
    });
    expect(granted.wrappedServerShareB64).toBeTruthy();

    // Now test a second unclaimed first_claim license where registerDeviceAtomic fails 5 times
    // with conflict: global failedActivationAttempts must stay 0 and lockedUntil must stay null,
    // while activation_rejected audit events are still recorded.
    const { license: conflictLicense } = await ctx.service.issueLicenseAndEncryptPack({
      actor: ctx.adminActor,
      organizationId: ctx.orgId,
      documentId: ctx.docId,
      claimMode: "first_claim",
      ownerUserId: null,
      packId: "pack-fc-conflict-audit",
      plaintext: "secret",
      password: "ConflictPassword!123",
    });

    const devConflict = createTestDeviceKeys();
    const origRegister = ctx.licenseStore.registerDeviceAtomic.bind(ctx.licenseStore);
    ctx.licenseStore.registerDeviceAtomic = async () => {
      throw new DomainError("conflict", "Simulated concurrent winner");
    };
    try {
      for (let i = 0; i < 5; i += 1) {
        await expect(
          ctx.service.registerDevice({
            actor: ctx.userA,
            organizationId: ctx.orgId,
            licenseId: conflictLicense.id,
            publicKeySign: devConflict.publicKeySign,
            publicKeyWrap: devConflict.publicKeyWrap,
            claimOwnerUserId: ctx.userA.userId,
          }),
        ).rejects.toMatchObject({ code: "conflict" });
      }
    } finally {
      ctx.licenseStore.registerDeviceAtomic = origRegister;
    }

    const afterConflicts = await ctx.licenseStore.findLicenseById(conflictLicense.id);
    expect(afterConflicts?.failedActivationAttempts).toBe(0);
    expect(afterConflicts?.lockedUntil).toBeNull();

    const events = await ctx.licenseStore.listEventsByLicenseId(conflictLicense.id);
    const rejectedEvents = events.filter((e) => e.eventType === "activation_rejected");
    expect(rejectedEvents).toHaveLength(5);
  });

  it("9. preserves global lockout behavior on assigned licenses after 5 failed registerDevice attempts", async () => {
    const ctx = setup();
    const { license } = await ctx.service.issueLicenseAndEncryptPack({
      actor: ctx.adminActor,
      organizationId: ctx.orgId,
      documentId: ctx.docId,
      claimMode: "assigned",
      ownerUserId: ctx.userA.userId,
      packId: "pack-assigned-lockout",
      plaintext: "secret",
      password: "AssignedPassword!123",
    });

    const dev1 = createTestDeviceKeys();
    const dev2 = createTestDeviceKeys();
    await ctx.service.registerDevice({
      actor: ctx.userA,
      organizationId: ctx.orgId,
      licenseId: license.id,
      publicKeySign: dev1.publicKeySign,
      publicKeyWrap: dev1.publicKeyWrap,
    });

    // 5 conflicting attempts on an assigned license must still trigger global DB lockout
    for (let i = 0; i < 5; i += 1) {
      await expect(
        ctx.service.registerDevice({
          actor: ctx.userA,
          organizationId: ctx.orgId,
          licenseId: license.id,
          publicKeySign: dev2.publicKeySign,
          publicKeyWrap: dev2.publicKeyWrap,
        }),
      ).rejects.toMatchObject({ code: "conflict" });
    }

    const lockedLicense = await ctx.licenseStore.findLicenseById(license.id);
    expect(lockedLicense?.failedActivationAttempts).toBe(5);
    expect(lockedLicense?.lockedUntil).not.toBeNull();

    await expect(
      ctx.service.createActivationChallenge({
        actor: ctx.userA,
        licenseId: license.id,
        publicKeySign: dev2.publicKeySign,
        publicKeyWrap: dev2.publicKeyWrap,
      }),
    ).rejects.toMatchObject({ code: "too_many_requests" });
  });
});
