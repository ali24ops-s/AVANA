import { describe, expect, it } from "vitest";
import {
  ProtectedPackIndexedDbStore,
  type IdbDatabaseLike,
  type IdbFactoryLike,
  type IdbObjectStoreLike,
  type IdbRequestLike,
  type ProtectedPackEnvelope,
  type ProtectedPackStoredLicenseRecord,
  type WebCryptoKey,
} from "@avana/domain";
import { findRecipientLicenseRecordBySourceEnvelope } from "../lib/protected-pack/packViewerController.js";

function createMemoryIdb(): IdbFactoryLike {
  const stores = new Map<string, Map<string, unknown>>();
  const ensureStore = (name: string) => {
    let map = stores.get(name);
    if (!map) {
      map = new Map<string, unknown>();
      stores.set(name, map);
    }
    return map;
  };
  const makeReq = <T>(fn: () => T): IdbRequestLike<T> => {
    const req: IdbRequestLike<T> = {
      result: undefined as T,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      req.result = fn();
      req.onsuccess?.({});
    });
    return req;
  };
  return {
    open() {
      const db: IdbDatabaseLike = {
        objectStoreNames: { contains: (s) => stores.has(s) },
        createObjectStore: (s) => ensureStore(s),
        transaction(name) {
          const map = ensureStore(name);
          const objStore: IdbObjectStoreLike = {
            get: (k) => makeReq(() => map.get(k)),
            put: (v) =>
              makeReq(() => {
                const rec = v as { licenseId: string };
                map.set(rec.licenseId, v);
                return rec.licenseId;
              }),
            delete: (k) =>
              makeReq(() => {
                map.delete(k);
                return undefined;
              }),
            getAll: () => makeReq(() => Array.from(map.values())),
          };
          return { objectStore: () => objStore };
        },
        close() {},
      };
      const openReq = {
        result: db,
        error: null,
        onsuccess: null as ((ev: unknown) => void) | null,
        onerror: null as ((ev: unknown) => void) | null,
        onupgradeneeded: null as ((ev: unknown) => void) | null,
      };
      queueMicrotask(() => {
        openReq.onupgradeneeded?.({});
        openReq.onsuccess?.({});
      });
      return openReq;
    },
  };
}

function makeFakeKey(): WebCryptoKey {
  return { type: "private", extractable: false, usages: ["decrypt"] };
}

function makeEnvelope(licenseId: string, packId: string): ProtectedPackEnvelope {
  return {
    formatVersion: 2,
    packId,
    licenseId,
    algorithms: {
      cipher: "AES-256-GCM",
      kdf: "NONE",
      kdfIterations: 0,
      keyCombine: "HKDF-SHA256",
    },
    salt: "",
    contentIv: "iv",
    contentAuthTag: "tag",
    ciphertext: "ct",
    cekIv: "civ",
    cekAuthTag: "ctag",
    encryptedCek: "ecek",
  };
}

function makeRecord(params: {
  licenseId: string;
  ownerUserId: string;
  envelope: ProtectedPackEnvelope;
  status?: ProtectedPackStoredLicenseRecord["status"];
}): ProtectedPackStoredLicenseRecord {
  return {
    licenseId: params.licenseId,
    packId: params.envelope.packId,
    ownerUserId: params.ownerUserId,
    deviceId: "dev-1",
    deviceLabel: "Browser",
    status: params.status ?? "active",
    createdAt: new Date().toISOString(),
    activatedAt: new Date().toISOString(),
    deviceSignPrivateKey: makeFakeKey(),
    deviceWrapPrivateKey: makeFakeKey(),
    deviceWrapPublicKey: makeFakeKey(),
    wrappedCek: new ArrayBuffer(16),
    encryptedEnvelope: params.envelope,
  };
}

describe("findRecipientLicenseRecordBySourceEnvelope (offline HTML lookup)", () => {
  it("resolves recipient L_B by matching encryptedEnvelope.licenseId and ownerUserId without mixing accounts or packs", async () => {
    const idbStore = new ProtectedPackIndexedDbStore(createMemoryIdb());
    const envA = makeEnvelope("lic-source-A", "pack-1");
    const envOther = makeEnvelope("lic-source-OTHER", "pack-2");

    // Source owner A's own record
    await idbStore.saveLicenseRecord(
      makeRecord({ licenseId: "lic-source-A", ownerUserId: "user-A", envelope: envA }),
    );
    // Recipient B's record for pack-1
    await idbStore.saveLicenseRecord(
      makeRecord({ licenseId: "lic-recip-B1", ownerUserId: "user-B", envelope: envA }),
    );
    // Recipient B's record for pack-2
    await idbStore.saveLicenseRecord(
      makeRecord({ licenseId: "lic-recip-B2", ownerUserId: "user-B", envelope: envOther }),
    );
    // Recipient C's record for pack-1 (must NEVER be returned for user-B)
    await idbStore.saveLicenseRecord(
      makeRecord({ licenseId: "lic-recip-C1", ownerUserId: "user-C", envelope: envA }),
    );

    // User B re-selecting source HTML A offline gets L_B1
    const foundB1 = await findRecipientLicenseRecordBySourceEnvelope({
      sourceEnvelopeLicenseId: "lic-source-A",
      idbStore,
      currentUserId: "user-B",
    });
    expect(foundB1?.licenseId).toBe("lic-recip-B1");

    // User B re-selecting other HTML gets L_B2 (never mixed with pack-1)
    const foundB2 = await findRecipientLicenseRecordBySourceEnvelope({
      sourceEnvelopeLicenseId: "lic-source-OTHER",
      idbStore,
      currentUserId: "user-B",
    });
    expect(foundB2?.licenseId).toBe("lic-recip-B2");

    // User C gets L_C1 (never B's record)
    const foundC = await findRecipientLicenseRecordBySourceEnvelope({
      sourceEnvelopeLicenseId: "lic-source-A",
      idbStore,
      currentUserId: "user-C",
    });
    expect(foundC?.licenseId).toBe("lic-recip-C1");

    // User D with no local record gets null
    const foundD = await findRecipientLicenseRecordBySourceEnvelope({
      sourceEnvelopeLicenseId: "lic-source-A",
      idbStore,
      currentUserId: "user-D",
    });
    expect(foundD).toBeNull();

    // Unauthenticated user gets null
    const foundAnon = await findRecipientLicenseRecordBySourceEnvelope({
      sourceEnvelopeLicenseId: "lic-source-A",
      idbStore,
      currentUserId: null,
    });
    expect(foundAnon).toBeNull();
  });

  it("never returns source owner's own record as a recipient override", async () => {
    const idbStore = new ProtectedPackIndexedDbStore(createMemoryIdb());
    const envA = makeEnvelope("lic-source-A", "pack-1");
    await idbStore.saveLicenseRecord(
      makeRecord({ licenseId: "lic-source-A", ownerUserId: "user-A", envelope: envA }),
    );

    const found = await findRecipientLicenseRecordBySourceEnvelope({
      sourceEnvelopeLicenseId: "lic-source-A",
      idbStore,
      currentUserId: "user-A",
    });
    expect(found).toBeNull();
  });
});
