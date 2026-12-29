/* eslint-disable no-secrets/no-secrets */
import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  asDocumentId,
  asOrganizationId,
  asUserId,
  buildActor,
} from "@avana/domain";
import { decryptProtectedPackEnvelope } from "../modules/generation/protected-pack-crypto.js";
import { InMemoryProtectedPackLicenseStore } from "../modules/generation/in-memory-protected-pack-license-store.js";
import { ProtectedPackLicenseService } from "../modules/generation/protected-pack-license-service.js";

const TEST_MASTER_KEY = randomBytes(32).toString("hex");
const ORG_A = asOrganizationId("10000000-0000-4000-8000-000000000001");
const ORG_B = asOrganizationId("20000000-0000-4000-8000-000000000002");
const DOC_1 = asDocumentId("30000000-0000-4000-8000-000000000001");
const ADMIN_A = buildActor({
  userId: asUserId("40000000-0000-4000-8000-000000000001"),
  role: "organization_admin",
  memberships: [{ organizationId: ORG_A, role: "organization_admin" }],
});
const STUDENT_A = buildActor({
  userId: asUserId("40000000-0000-4000-8000-000000000002"),
  role: "student",
  memberships: [{ organizationId: ORG_A, role: "student" }],
});
const ADMIN_B = buildActor({
  userId: asUserId("50000000-0000-4000-8000-000000000001"),
  role: "organization_admin",
  memberships: [{ organizationId: ORG_B, role: "organization_admin" }],
});

function createTestService(encryptionKey: string | undefined = TEST_MASTER_KEY) {
  const store = new InMemoryProtectedPackLicenseStore();
  const service = new ProtectedPackLicenseService({
    licenseStore: store,
    serverEncryptionKey: encryptionKey,
  });
  return { store, service };
}

describe("AVANA Protected Pack — License Service & Security", () => {
  it("issues a license, binds first device, and allows decryption without storing password or secrets", async () => {
    const logSpy = vi.spyOn(console, "log");
    const errorSpy = vi.spyOn(console, "error");
    const warnSpy = vi.spyOn(console, "warn");
    const password = "MyVerySecretPassword!42";
    const plaintext = JSON.stringify({ lesson: "محتوای آموزشی رمزنگاری‌شده" });

    try {
      const { service } = createTestService();
      const { license, envelope } = await service.issueLicenseAndEncryptPack({
        actor: ADMIN_A,
        organizationId: ORG_A,
        documentId: DOC_1,
        ownerUserId: STUDENT_A.userId,
        packId: `${DOC_1}-org`,
        plaintext,
        password,
      });

      expect(license.status).toBe("active");
      expect(license.organizationId).toBe(ORG_A);
      expect(JSON.stringify(license)).not.toContain(password);
      expect(JSON.stringify(envelope)).not.toContain(password);

      const activation = await service.registerDevice({
        actor: STUDENT_A,
        organizationId: ORG_A,
        licenseId: license.id,
        publicKeySign: "pub-sign-device-1",
        publicKeyWrap: "pub-wrap-device-1",
        deviceLabel: "MacBook Chrome",
      });

      expect(activation.device.status).toBe("active");
      expect(activation.device.deviceLabel).toBe("MacBook Chrome");

      const decrypted = decryptProtectedPackEnvelope(
        envelope,
        password,
        activation.serverShare,
      );
      expect(decrypted).toBe(plaintext);

      const allLogs = [
        ...logSpy.mock.calls,
        ...errorSpy.mock.calls,
        ...warnSpy.mock.calls,
      ]
        .flat()
        .map(String)
        .join(" ");
      expect(allLogs).not.toContain(password);
      expect(allLogs).not.toContain(TEST_MASTER_KEY);
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it("rejects a second device and logs activation_rejected event", async () => {
    const { service } = createTestService();
    const { license } = await service.issueLicenseAndEncryptPack({
      actor: ADMIN_A,
      organizationId: ORG_A,
      documentId: DOC_1,
      ownerUserId: STUDENT_A.userId,
      packId: "pack-single-device",
      plaintext: "content",
      password: "Password!1234",
    });

    await service.registerDevice({
      actor: STUDENT_A,
      organizationId: ORG_A,
      licenseId: license.id,
      publicKeySign: "device-1-sign",
      publicKeyWrap: "device-1-wrap",
      deviceLabel: "Device 1",
    });

    await expect(
      service.registerDevice({
        actor: STUDENT_A,
        organizationId: ORG_A,
        licenseId: license.id,
        publicKeySign: "device-2-sign",
        publicKeyWrap: "device-2-wrap",
        deviceLabel: "Device 2",
      }),
    ).rejects.toThrow(/دستگاه دیگر/);

    const events = await service.listActivationEvents(ADMIN_A, ORG_A, license.id);
    expect(events.map((e) => e.eventType)).toEqual([
      "issued",
      "activated",
      "activation_rejected",
    ]);
  });

  it("prevents concurrent race condition when two devices activate simultaneously", async () => {
    const { service } = createTestService();
    const { license } = await service.issueLicenseAndEncryptPack({
      actor: ADMIN_A,
      organizationId: ORG_A,
      documentId: DOC_1,
      ownerUserId: STUDENT_A.userId,
      packId: "pack-race",
      plaintext: "content",
      password: "Password!1234",
    });

    const results = await Promise.allSettled([
      service.registerDevice({
        actor: STUDENT_A,
        organizationId: ORG_A,
        licenseId: license.id,
        publicKeySign: "race-1-sign",
        publicKeyWrap: "race-1-wrap",
        deviceLabel: "Race Device 1",
      }),
      service.registerDevice({
        actor: STUDENT_A,
        organizationId: ORG_A,
        licenseId: license.id,
        publicKeySign: "race-2-sign",
        publicKeyWrap: "race-2-wrap",
        deviceLabel: "Race Device 2",
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });

  it("supports admin deactivation and authorized license transfer with cap enforcement", async () => {
    const { service } = createTestService();
    const { license } = await service.issueLicenseAndEncryptPack({
      actor: ADMIN_A,
      organizationId: ORG_A,
      documentId: DOC_1,
      ownerUserId: STUDENT_A.userId,
      packId: "pack-transfer",
      plaintext: "content",
      password: "Password!1234",
    });

    await service.registerDevice({
      actor: STUDENT_A,
      organizationId: ORG_A,
      licenseId: license.id,
      publicKeySign: "dev-1-sign",
      publicKeyWrap: "dev-1-wrap",
      deviceLabel: "Old Laptop",
    });

    // Admin deactivation frees the slot
    const deact = await service.deactivateDevice({
      actor: ADMIN_A,
      organizationId: ORG_A,
      licenseId: license.id,
      reason: "Hardware replacement",
    });
    expect(deact.deactivatedDevice?.status).toBe("revoked");

    // Re-bind on new device
    await service.registerDevice({
      actor: STUDENT_A,
      organizationId: ORG_A,
      licenseId: license.id,
      publicKeySign: "dev-2-sign",
      publicKeyWrap: "dev-2-wrap",
      deviceLabel: "New Laptop",
    });

    // Self-service transfer (1 & 2 succeed, 3rd blocked without adminOverride)
    const t1 = await service.transferLicense({
      actor: STUDENT_A,
      organizationId: ORG_A,
      licenseId: license.id,
      reason: "Lost device",
    });
    expect(t1.license.transferCount).toBe(1);
    expect(t1.revokedDevice?.status).toBe("revoked");

    // Immediate 2nd self-service transfer within 90 days is rejected
    await expect(
      service.transferLicense({
        actor: STUDENT_A,
        organizationId: ORG_A,
        licenseId: license.id,
        reason: "Too early transfer",
      }),
    ).rejects.toThrow(/۹۰ روز/);

    // 2nd self-service transfer after 90 days succeeds
    const after90Days = new Date(Date.now() + 91 * 24 * 60 * 60 * 1000);
    const t2 = await service.transferLicense({
      actor: STUDENT_A,
      organizationId: ORG_A,
      licenseId: license.id,
      reason: "Browser reset after 90 days",
      now: after90Days,
    });
    expect(t2.license.transferCount).toBe(2);

    // Admin override succeeds even inside the 90-day cooldown
    const t3 = await service.transferLicense({
      actor: ADMIN_A,
      organizationId: ORG_A,
      licenseId: license.id,
      reason: "Admin approved replacement",
      adminOverride: true,
    });
    expect(t3.license.transferCount).toBe(2);
  });

  it("prevents mutating historical events returned by listActivationEvents", async () => {
    const { service } = createTestService();
    const { license } = await service.issueLicenseAndEncryptPack({
      actor: ADMIN_A,
      organizationId: ORG_A,
      documentId: DOC_1,
      packId: "pack-events",
      plaintext: "content",
      password: "Password!1234",
    });

    const eventsFirst = await service.listActivationEvents(
      ADMIN_A,
      ORG_A,
      license.id,
    );
    eventsFirst[0]!.eventType = "revoked";

    const eventsSecond = await service.listActivationEvents(
      ADMIN_A,
      ORG_A,
      license.id,
    );
    expect(eventsSecond[0]!.eventType).toBe("issued");
  });

  it("blocks cross-organization access on all license operations", async () => {
    const { service } = createTestService();
    const { license } = await service.issueLicenseAndEncryptPack({
      actor: ADMIN_A,
      organizationId: ORG_A,
      documentId: DOC_1,
      packId: "pack-cross-org",
      plaintext: "content",
      password: "Password!1234",
    });

    await expect(
      service.issueLicenseAndEncryptPack({
        actor: ADMIN_B,
        organizationId: ORG_A,
        documentId: DOC_1,
        packId: "pack-cross-org-2",
        plaintext: "content",
        password: "Password!1234",
      }),
    ).rejects.toThrow(/مجوز/);

    await expect(
      service.getLicenseStatus(ADMIN_B, ORG_B, license.id),
    ).rejects.toThrow(/یافت نشد/);

    await expect(
      service.deactivateDevice({
        actor: ADMIN_B,
        organizationId: ORG_A,
        licenseId: license.id,
        reason: "Cross org attempt",
      }),
    ).rejects.toThrow(/مجوز/);
  });

  it("rejects license issuance when ENCRYPTION_KEY is missing", async () => {
    const prev = process.env.ENCRYPTION_KEY;
    try {
      delete process.env.ENCRYPTION_KEY;
      const service = new ProtectedPackLicenseService({
        licenseStore: new InMemoryProtectedPackLicenseStore(),
      });
      await expect(
        service.issueLicenseAndEncryptPack({
          actor: ADMIN_A,
          organizationId: ORG_A,
          documentId: DOC_1,
          packId: "pack-no-key",
          plaintext: "content",
          password: "Password!1234",
        }),
      ).rejects.toThrow(/ENCRYPTION_KEY/);
    } finally {
      if (prev === undefined) {
        delete process.env.ENCRYPTION_KEY;
      } else {
        process.env.ENCRYPTION_KEY = prev;
      }
    }
  });

  it("increments licenseGeneration on deactivate without changing transferCount and rolls back cleanly on failure", async () => {
    const { store, service } = createTestService();
    const { license } = await service.issueLicenseAndEncryptPack({
      actor: ADMIN_A,
      organizationId: ORG_A,
      documentId: DOC_1,
      ownerUserId: STUDENT_A.userId,
      packId: "pack-gen-store",
      plaintext: "content",
      password: "Password!1234",
    });

    expect(license.licenseGeneration).toBe(1);
    expect(license.transferCount).toBe(0);

    const deact = await store.deactivateDeviceAtomic({
      licenseId: license.id,
      organizationId: ORG_A,
      actorUserId: ADMIN_A.userId,
      reason: "Admin reset",
    });
    expect(deact.license.licenseGeneration).toBe(2);
    expect(deact.license.transferCount).toBe(0);

    // Reject stale expectedLicenseGeneration inside atomic registerDeviceAtomic
    await expect(
      store.registerDeviceAtomic({
        licenseId: license.id,
        organizationId: ORG_A,
        publicKeySign: "k-sign",
        publicKeyWrap: "k-wrap",
        deviceLabel: "Stale Gen Device",
        expectedLicenseGeneration: 1,
        actorUserId: STUDENT_A.userId,
      }),
    ).rejects.toThrow(/نسل قبلی/);

    // Failed deactivate (wrong org) must not mutate licenseGeneration or append events
    const eventsBefore = await store.listEventsByLicenseId(license.id);
    await expect(
      store.deactivateDeviceAtomic({
        licenseId: license.id,
        organizationId: ORG_B,
        actorUserId: ADMIN_A.userId,
        reason: "Invalid org",
      }),
    ).rejects.toThrow(/یافت نشد/);

    const afterFailed = await store.findLicenseById(license.id, ORG_A);
    const eventsAfter = await store.listEventsByLicenseId(license.id);
    expect(afterFailed?.licenseGeneration).toBe(2);
    expect(eventsAfter).toHaveLength(eventsBefore.length);
  });
});
