import { describe, expect, it } from "vitest";
import {
  buildClientPackAad,
  generateDeviceKeyPairs,
  getOrCreatePendingDeviceRecord,
  type IdbFactoryLike,
  PROTECTED_PACK_HKDF_INFO,
  PROTECTED_PACK_IDB_STORE,
  type ProtectedPackEnvelope,
  ProtectedPackIndexedDbStore,
  type ProtectedPackStoredLicenseRecord,
  type WebCryptoBufferSource,
  type WebSubtleCrypto,
} from "@avana/domain";
import {
  activatePackInViewer,
  formatPackViewerError,
  inspectDeviceLicenseState,
  parseProtectedPackHtml,
  unlockPackOfflineInViewer,
} from "../lib/protected-pack/packViewerController";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function createInMemoryIdbBacking(): {
  idbFactory: IdbFactoryLike;
  stores: Map<string, Map<string, unknown>>;
} {
  const stores = new Map<string, Map<string, unknown>>();

  const makeReq = <T>(exec: () => T) => {
    const req: Record<string, unknown> = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      try {
        req.result = exec();
        if (typeof req.onsuccess === "function") {
          (req.onsuccess as (ev: unknown) => void)({});
        }
      } catch (err) {
        req.error = err;
        if (typeof req.onerror === "function") {
          (req.onerror as (ev: unknown) => void)({});
        }
      }
    });
    return req;
  };

  const idbFactory: IdbFactoryLike = {
    open: (_name: string) => {
      const openReq: Record<string, unknown> = {
        result: undefined,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };
      const db = {
        objectStoreNames: {
          contains: (s: string) => stores.has(s),
        },
        createObjectStore: (s: string) => {
          if (!stores.has(s)) stores.set(s, new Map());
          return {};
        },
        transaction: (s: string) => ({
          objectStore: () => {
            const map = stores.get(s) ?? new Map<string, unknown>();
            stores.set(s, map);
            return {
              get: (k: string) => makeReq(() => map.get(k)),
              put: (v: { licenseId: string }) =>
                makeReq(() => {
                  map.set(v.licenseId, v);
                  return v.licenseId;
                }),
              delete: (k: string) =>
                makeReq(() => {
                  map.delete(k);
                  return undefined;
                }),
              getAll: () => makeReq(() => Array.from(map.values())),
            };
          },
        }),
        close: () => undefined,
      };
      openReq.result = db;
      queueMicrotask(() => {
        if (typeof openReq.onupgradeneeded === "function") {
          (openReq.onupgradeneeded as (ev: unknown) => void)({
            target: { result: db },
          });
        }
        if (typeof openReq.onsuccess === "function") {
          (openReq.onsuccess as (ev: unknown) => void)({
            target: { result: db },
          });
        }
      });
      return openReq as unknown as ReturnType<IdbFactoryLike["open"]>;
    },
  };

  return { idbFactory, stores };
}

function getWebSubtle(): WebSubtleCrypto {
  return globalThis.crypto.subtle as unknown as WebSubtleCrypto;
}

async function createTestProtectedPackFixture(params: {
  licenseId: string;
  packId: string;
  password: string;
  payload: Record<string, unknown>;
}): Promise<{
  envelope: ProtectedPackEnvelope;
  html: string;
  serverShare: Uint8Array;
  plaintextJson: string;
}> {
  const subtle = getWebSubtle();
  const encoder = new TextEncoder();
  const plaintextJson = JSON.stringify(params.payload);

  const cekRaw = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const serverShare = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const contentIv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const cekIv = globalThis.crypto.getRandomValues(new Uint8Array(12));

  const formatVersion = 1;
  const envelopeStub: ProtectedPackEnvelope = {
    formatVersion,
    packId: params.packId,
    licenseId: params.licenseId,
    algorithms: {
      cipher: "AES-256-GCM",
      kdf: "PBKDF2-SHA256",
      kdfIterations: 600_000,
      keyCombine: "HKDF-SHA256",
    },
    salt: bytesToBase64(salt),
    contentIv: bytesToBase64(contentIv),
    contentAuthTag: "",
    ciphertext: "",
    cekIv: bytesToBase64(cekIv),
    cekAuthTag: "",
    encryptedCek: "",
  };
  const aad = buildClientPackAad(envelopeStub);

  // Encrypt plaintext with CEK
  const cekKey = await subtle.importKey(
    "raw",
    cekRaw,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const encryptedContentWithTag = new Uint8Array(
    await subtle.encrypt(
      {
        name: "AES-GCM",
        iv: contentIv,
        additionalData: aad,
        tagLength: 128,
      },
      cekKey,
      encoder.encode(plaintextJson),
    ),
  );
  const ciphertext = encryptedContentWithTag.slice(
    0,
    encryptedContentWithTag.length - 16,
  );
  const contentAuthTag = encryptedContentWithTag.slice(
    encryptedContentWithTag.length - 16,
  );

  // Derive K_pw -> HKDF(K_pw || serverShare, packId, info) -> KEK
  const passwordKey = await subtle.importKey(
    "raw",
    encoder.encode(params.password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const kPwBits = await subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 600_000,
      hash: "SHA-256",
    },
    passwordKey,
    256,
  );
  const kPwBytes = new Uint8Array(kPwBits);
  const ikm = new Uint8Array(kPwBytes.byteLength + serverShare.byteLength);
  ikm.set(kPwBytes, 0);
  ikm.set(serverShare, kPwBytes.byteLength);

  const hkdfKey = await subtle.importKey("raw", ikm, "HKDF", false, [
    "deriveKey",
  ]);
  const kek = await subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: encoder.encode(params.packId),
      info: encoder.encode(PROTECTED_PACK_HKDF_INFO),
    },
    hkdfKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );

  const encryptedCekWithTag = new Uint8Array(
    await subtle.encrypt(
      {
        name: "AES-GCM",
        iv: cekIv,
        additionalData: aad,
        tagLength: 128,
      },
      kek,
      cekRaw,
    ),
  );
  const encryptedCek = encryptedCekWithTag.slice(
    0,
    encryptedCekWithTag.length - 16,
  );
  const cekAuthTag = encryptedCekWithTag.slice(
    encryptedCekWithTag.length - 16,
  );

  const envelope: ProtectedPackEnvelope = {
    ...envelopeStub,
    contentAuthTag: bytesToBase64(contentAuthTag),
    ciphertext: bytesToBase64(ciphertext),
    cekAuthTag: bytesToBase64(cekAuthTag),
    encryptedCek: bytesToBase64(encryptedCek),
  };

  const html = [
    "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'></head><body>",
    `<script id="avana-pack-encrypted-data" type="application/json">${JSON.stringify(envelope)}</script>`,
    "<div id='app'>Protected Pack</div></body></html>",
  ].join("");

  return { envelope, html, serverShare, plaintextJson };
}

async function wrapServerShareForDevice(
  publicKeyWrapSpkiBase64: string,
  serverShare: Uint8Array,
): Promise<string> {
  const subtle = getWebSubtle();
  const publicKey = await subtle.importKey(
    "spki",
    base64ToBytes(publicKeyWrapSpkiBase64),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"],
  );
  const encrypted = await subtle.encrypt(
    { name: "RSA-OAEP" },
    publicKey,
    serverShare,
  );
  return bytesToBase64(new Uint8Array(encrypted));
}

describe("Pack Viewer Web Crypto & IndexedDB integration", () => {
  it("extracts ProtectedPackEnvelope from HTML, activates with non-extractable keys, stores no raw CEK or plaintext, and unlocks offline without password", async () => {
    const subtle = getWebSubtle();
    const { idbFactory, stores } = createInMemoryIdbBacking();
    const idbStore = new ProtectedPackIndexedDbStore(idbFactory);

    const licenseId = "10000000-0000-4000-8000-000000000001";
    const packId = "20000000-0000-4000-8000-000000000002";
    const password = "Strong-Viewer-Password-99!";
    const secretMarker = "SUPER_SECRET_LESSON_CONTENT_XYZ";

    const fixture = await createTestProtectedPackFixture({
      licenseId,
      packId,
      password,
      payload: {
        version: 1,
        packId,
        title: "فیزیک یازدهم",
        courseTitle: "دوره نمونه",
        generatedAt: "2026-12-15T00:00:00Z",
        availableSections: ["lesson"],
        lesson: { title: secretMarker, body: secretMarker },
      },
    });

    // 1. Parse envelope from HTML
    const parsedEnvelope = parseProtectedPackHtml(fixture.html);
    expect(parsedEnvelope.licenseId).toBe(licenseId);
    expect(parsedEnvelope.packId).toBe(packId);
    expect(fixture.html).not.toContain(secretMarker);
    expect(fixture.html).not.toContain(password);

    // 2. Initial activation via transport (bound to Account A)
    const { record, pack } = await activatePackInViewer({
      envelope: parsedEnvelope,
      password,
      ownerUserId: "user-a",
      idbStore,
      subtle,
      transport: {
        requestChallenge: async (req) => ({
          challenge: "test-challenge-123",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          licenseId: req.licenseId,
        }),
        submitActivation: async (req) => ({
          licenseId,
          packId,
          deviceId: "device-1",
          wrappedServerShareB64: await wrapServerShareForDevice(
            req.publicKeyWrap,
            fixture.serverShare,
          ),
        }),
      },
    });

    expect(pack.title).toBe("فیزیک یازدهم");
    expect(record.status).toBe("active");
    expect(record.deviceSignPrivateKey.extractable).toBe(false);
    expect(record.deviceWrapPrivateKey.extractable).toBe(false);

    // 3. Verify IndexedDB does NOT contain plaintext, password, or raw CEK
    const storedMap = stores.get(PROTECTED_PACK_IDB_STORE);
    expect(storedMap).toBeDefined();
    const rawStoredRecord = storedMap?.get(licenseId) as
      | ProtectedPackStoredLicenseRecord
      | undefined;
    expect(rawStoredRecord).toBeDefined();

    const serializedMeta = JSON.stringify({
      ...rawStoredRecord,
      deviceSignPrivateKey: "[CryptoKey]",
      deviceWrapPrivateKey: "[CryptoKey]",
    });
    expect(serializedMeta).not.toContain(secretMarker);
    expect(serializedMeta).not.toContain(password);
    expect(rawStoredRecord?.wrappedCek?.byteLength).toBe(256);

    // 4. Subsequent passwordless offline unlock (simulating browser reopen with fresh store instance)
    const reopenedIdbStore = new ProtectedPackIndexedDbStore(idbFactory);
    expect(rawStoredRecord?.ownerUserId).toBe("user-a");
    const inspection = await inspectDeviceLicenseState({
      licenseId,
      idbStore: reopenedIdbStore,
      currentUserId: "user-a",
    });
    expect(inspection.status).toBe("active");

    const unlocked = await unlockPackOfflineInViewer({
      licenseId,
      idbStore: reopenedIdbStore,
      currentUserId: "user-a",
      subtle,
    });
    expect(unlocked.pack.title).toBe("فیزیک یازدهم");
    expect(JSON.stringify(unlocked.pack)).toContain(secretMarker);
  }, 20_000);

  it("recovers pending activation after refresh without regenerating device keys", async () => {
    const subtle = getWebSubtle();
    const { idbFactory } = createInMemoryIdbBacking();
    const storeBeforeRefresh = new ProtectedPackIndexedDbStore(idbFactory);

    const licenseId = "10000000-0000-4000-8000-000000000010";
    const packId = "20000000-0000-4000-8000-000000000011";
    const password = "Resume-Password-2026!";

    const fixture = await createTestProtectedPackFixture({
      licenseId,
      packId,
      password,
      payload: {
        version: 1,
        packId,
        title: "شیمی",
        courseTitle: "دوره شیمی",
        generatedAt: "2026-12-15T00:00:00Z",
        availableSections: ["lesson"],
      },
    });

    // Simulate interruption mid-activation (network error after challenge)
    await expect(
      activatePackInViewer({
        envelope: fixture.envelope,
        password,
        idbStore: storeBeforeRefresh,
        subtle,
        transport: {
          requestChallenge: async () => ({
            challenge: "c-1",
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            licenseId,
          }),
          submitActivation: async () => {
            throw new Error("Network offline");
          },
        },
      }),
    ).rejects.toThrow("Network offline");

    // Simulate page refresh (new store instance reading same IDB)
    const storeAfterRefresh = new ProtectedPackIndexedDbStore(idbFactory);
    const inspection = await inspectDeviceLicenseState({
      licenseId,
      idbStore: storeAfterRefresh,
    });
    expect(inspection.status).toBe("pending_resumable");
    expect(inspection.record?.publicKeySignSpkiB64).toBeTruthy();
    expect(inspection.record?.publicKeyWrapSpkiB64).toBeTruthy();
    expect(inspection.envelope?.packId).toBe(packId);

    const originalSignPub = inspection.record?.publicKeySignSpkiB64;
    const originalWrapPub = inspection.record?.publicKeyWrapSpkiB64;

    // Resume activation and verify the exact same device keys are reused
    let submittedSignPub = "";
    let submittedWrapPub = "";
    const resumed = await activatePackInViewer({
      envelope: fixture.envelope,
      password,
      idbStore: storeAfterRefresh,
      subtle,
      transport: {
        requestChallenge: async (req) => {
          expect(req.publicKeySign).toBe(originalSignPub);
          expect(req.publicKeyWrap).toBe(originalWrapPub);
          return {
            challenge: "c-2",
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
            licenseId,
          };
        },
        submitActivation: async (req) => {
          submittedSignPub = req.publicKeySign;
          submittedWrapPub = req.publicKeyWrap;
          return {
            licenseId,
            packId,
            deviceId: "device-resumed",
            wrappedServerShareB64: await wrapServerShareForDevice(
              req.publicKeyWrap,
              fixture.serverShare,
            ),
          };
        },
      },
    });

    expect(submittedSignPub).toBe(originalSignPub);
    expect(submittedWrapPub).toBe(originalWrapPub);
    expect(resumed.record.status).toBe("active");
  }, 20_000);

  it("detects corrupted or incompatible IndexedDB records safely", async () => {
    const subtle = getWebSubtle();
    const { idbFactory, stores } = createInMemoryIdbBacking();
    const idbStore = new ProtectedPackIndexedDbStore(idbFactory);

    const licenseId = "10000000-0000-4000-8000-000000000020";
    const packId = "20000000-0000-4000-8000-000000000021";

    // Case A: active record missing wrappedCek
    await getOrCreatePendingDeviceRecord({
      idbStore,
      licenseId,
      packId,
      subtle,
    });
    const stored = stores.get(PROTECTED_PACK_IDB_STORE)?.get(licenseId) as Record<
      string,
      unknown
    >;
    stored.status = "active";
    stored.wrappedCek = undefined;

    const missingWrapRes = await inspectDeviceLicenseState({
      licenseId,
      idbStore,
    });
    expect(missingWrapRes.status).toBe("corrupted");

    // Case B: extractable private key injected into IndexedDB
    const extractableKey = await subtle.generateKey(
      {
        name: "RSA-OAEP",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["encrypt", "decrypt"],
    );
    stored.deviceWrapPrivateKey = extractableKey.privateKey;
    const extractableRes = await inspectDeviceLicenseState({
      licenseId,
      idbStore,
    });
    expect(extractableRes.status).toBe("corrupted");

    // Case C: IndexedDB open/read error
    const failingStore = new ProtectedPackIndexedDbStore({
      open: () => {
        throw new Error("IDB disabled");
      },
    });
    const failedRes = await inspectDeviceLicenseState({
      licenseId,
      idbStore: failingStore,
    });
    expect(failedRes.status).toBe("corrupted");
  });

  it("rejects a second device attempting to unlock wrappedCek with its own private key", async () => {
    const subtle = getWebSubtle();
    const { idbFactory: idbFactoryA } = createInMemoryIdbBacking();
    const storeA = new ProtectedPackIndexedDbStore(idbFactoryA);

    const licenseId = "10000000-0000-4000-8000-000000000030";
    const packId = "20000000-0000-4000-8000-000000000031";
    const password = "Device-Bound-Password-123!";

    const fixture = await createTestProtectedPackFixture({
      licenseId,
      packId,
      password,
      payload: {
        version: 1,
        packId,
        title: "ریاضی",
        courseTitle: "دوره ریاضی",
        generatedAt: "2026-12-15T00:00:00Z",
        availableSections: ["lesson"],
      },
    });

    // Device A activates successfully
    const { record: deviceARecord } = await activatePackInViewer({
      envelope: fixture.envelope,
      password,
      idbStore: storeA,
      subtle,
      transport: {
        requestChallenge: async () => ({
          challenge: "c-device-a",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          licenseId,
        }),
        submitActivation: async (req) => ({
          licenseId,
          packId,
          deviceId: "device-a",
          wrappedServerShareB64: await wrapServerShareForDevice(
            req.publicKeyWrap,
            fixture.serverShare,
          ),
        }),
      },
    });

    // Device B has its own non-extractable keypair, and even if Device A's wrappedCek + envelope are copied,
    // Device B cannot unwrap CEK.
    const deviceBKeys = await generateDeviceKeyPairs(subtle);
    const { idbFactory: idbFactoryB } = createInMemoryIdbBacking();
    const storeB = new ProtectedPackIndexedDbStore(idbFactoryB);
    await storeB.saveLicenseRecord({
      ...deviceARecord,
      deviceSignPrivateKey: deviceBKeys.signKeyPair.privateKey,
      deviceWrapPrivateKey: deviceBKeys.wrapKeyPair.privateKey,
      publicKeySignSpkiB64: deviceBKeys.publicKeySignSpkiB64,
      publicKeyWrapSpkiB64: deviceBKeys.publicKeyWrapSpkiB64,
    });

    await expect(
      unlockPackOfflineInViewer({
        licenseId,
        envelope: fixture.envelope,
        idbStore: storeB,
        currentUserId: "user-b",
        subtle,
      }),
    ).rejects.toThrow();

    // Also verify unused import/type check stays clean
    const _check: WebCryptoBufferSource = new Uint8Array(1);
    expect(_check.byteLength).toBe(1);
  }, 20_000);

  it("rejects tampered HTML ciphertext/AAD/packId after activation and handles deleted IndexedDB record", async () => {
    const subtle = getWebSubtle();
    const { idbFactory } = createInMemoryIdbBacking();
    const idbStore = new ProtectedPackIndexedDbStore(idbFactory);

    const licenseId = "10000000-0000-4000-8000-000000000040";
    const packId = "20000000-0000-4000-8000-000000000041";
    const password = "Tamper-Check-Password-42!";

    const fixture = await createTestProtectedPackFixture({
      licenseId,
      packId,
      password,
      payload: {
        version: 1,
        packId,
        title: "زیست",
        courseTitle: "دوره زیست",
        generatedAt: "2026-12-15T00:00:00Z",
        availableSections: ["lesson"],
      },
    });

    await activatePackInViewer({
      envelope: fixture.envelope,
      password,
      idbStore,
      subtle,
      transport: {
        requestChallenge: async () => ({
          challenge: "c-tamper",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          licenseId,
        }),
        submitActivation: async (req) => ({
          licenseId,
          packId,
          deviceId: "device-tamper",
          wrappedServerShareB64: await wrapServerShareForDevice(
            req.publicKeyWrap,
            fixture.serverShare,
          ),
        }),
      },
    });

    // 1. Tampered ciphertext in re-imported HTML
    const ctBytes = base64ToBytes(fixture.envelope.ciphertext);
    ctBytes[0] ^= 0xff;
    const tamperedCipherEnvelope: ProtectedPackEnvelope = {
      ...fixture.envelope,
      ciphertext: bytesToBase64(ctBytes),
    };
    await expect(
      unlockPackOfflineInViewer({
        licenseId,
        envelope: tamperedCipherEnvelope,
        idbStore,
        currentUserId: "user-tamper",
        subtle,
      }),
    ).rejects.toThrow();

    // 2. Swapped packId in HTML (same licenseId, different packId)
    const swappedPackRes = await inspectDeviceLicenseState({
      licenseId,
      envelope: {
        ...fixture.envelope,
        packId: "99999999-0000-4000-8000-000000000099",
      },
      idbStore,
    });
    expect(swappedPackRes.status).toBe("corrupted");

    // 3. Malformed/incomplete envelope in HTML
    const malformedHtml = `<script id="avana-pack-encrypted-data" type="application/json">${JSON.stringify(
      {
        formatVersion: 1,
        licenseId,
        packId,
        ciphertext: "abc",
        encryptedCek: "def",
      },
    )}</script>`;
    expect(() => parseProtectedPackHtml(malformedHtml)).toThrow();

    // 4. Deleted IndexedDB record -> unactivated, offline unlock fails
    await idbStore.deleteLicenseRecord(licenseId);
    const deletedRes = await inspectDeviceLicenseState({
      licenseId,
      envelope: fixture.envelope,
      idbStore,
    });
    expect(deletedRes.status).toBe("unactivated");
    await expect(
      unlockPackOfflineInViewer({
        licenseId,
        envelope: fixture.envelope,
        idbStore,
        currentUserId: "user-tamper",
        subtle,
      }),
    ).rejects.toThrow();
  }, 20_000);

  it("recovers from wrong password without re-activating on backend, clears rejected challenges, deduplicates concurrent calls, and formats ApiErrors", async () => {
    const subtle = getWebSubtle();
    const { idbFactory } = createInMemoryIdbBacking();
    const idbStore = new ProtectedPackIndexedDbStore(idbFactory);
    const licenseId = "77777777-0000-4000-8000-000000000007";
    const packId = "88888888-0000-4000-8000-000000000008";
    const password = "correct-horse-battery";

    const fixture = await createTestProtectedPackFixture({
      licenseId,
      packId,
      password,
      payload: {
        version: 1,
        packId,
        title: "فیزیک",
        courseTitle: "دوره فیزیک",
        generatedAt: "2026-12-15T00:00:00Z",
        availableSections: ["lesson"],
      },
    });

    let challengeCount = 0;
    let activateCount = 0;
    let rejectFirstActivate = true;

    const transport = {
      requestChallenge: async () => {
        challengeCount += 1;
        return {
          challenge: `c-${challengeCount}`,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          licenseId,
        };
      },
      submitActivation: async (req: { publicKeyWrap: string }) => {
        activateCount += 1;
        if (rejectFirstActivate) {
          rejectFirstActivate = false;
          throw Object.assign(
            new Error("چالش فعالسازی نامعتبر، منقضی یا قبلاً استفاده شده است."),
            { code: "bad_request", statusCode: 400 },
          );
        }
        return {
          licenseId,
          packId,
          deviceId: "device-recover",
          wrappedServerShareB64: await wrapServerShareForDevice(
            req.publicKeyWrap,
            fixture.serverShare,
          ),
        };
      },
    };

    // 1. Server 400 rejection clears stale challenge so next attempt fetches a fresh challenge
    await expect(
      activatePackInViewer({
        envelope: fixture.envelope,
        password: "wrong-password",
        idbStore,
        subtle,
        transport,
      }),
    ).rejects.toThrow();
    const afterReject = await idbStore.getLicenseRecord(licenseId);
    expect(afterReject?.pendingChallenge).toBeNull();

    // 2. Wrong password after server grant succeeds -> persists wrappedServerShareB64
    await expect(
      activatePackInViewer({
        envelope: fixture.envelope,
        password: "wrong-password",
        idbStore,
        subtle,
        transport,
      }),
    ).rejects.toThrow();
    expect(challengeCount).toBe(2);
    expect(activateCount).toBe(2);

    const afterWrongPw = await idbStore.getLicenseRecord(licenseId);
    expect(afterWrongPw?.wrappedServerShareB64).toBeTruthy();

    // 3. Concurrent retries with correct password deduplicate and DO NOT hit backend again
    const [res1, res2] = await Promise.all([
      activatePackInViewer({
        envelope: fixture.envelope,
        password,
        idbStore,
        subtle,
        transport,
      }),
      activatePackInViewer({
        envelope: fixture.envelope,
        password,
        idbStore,
        subtle,
        transport,
      }),
    ]);
    expect(challengeCount).toBe(2);
    expect(activateCount).toBe(2);
    expect(res1.pack.title).toBe("فیزیک");
    expect(res2.pack.title).toBe("فیزیک");

    const activeRec = await idbStore.getLicenseRecord(licenseId);
    expect(activeRec?.status).toBe("active");
    expect(activeRec?.wrappedServerShareB64).toBeNull();

    // 4. ApiError formatting
    expect(
      formatPackViewerError({ code: "timeout", isTimeout: true, message: "timeout" }),
    ).toContain("مهلت زمانی");
    expect(
      formatPackViewerError({
        code: "service_unavailable",
        isNetworkError: true,
        message: "err",
      }),
    ).toContain("ارتباط با سرور");
    expect(
      formatPackViewerError({ code: "unauthorized", statusCode: 401, message: "unauth" }),
    ).toContain("حساب کاربری");
  }, 20_000);

  it("enforces fail-closed per-user isolation in IndexedDB across sign-out, account switch, and legacy ownerless records", async () => {
    const subtle = getWebSubtle();
    const { idbFactory, stores } = createInMemoryIdbBacking();
    const idbStore = new ProtectedPackIndexedDbStore(idbFactory);

    const licenseId = "aaaaaaaa-0000-4000-8000-000000000001";
    const packId = "bbbbbbbb-0000-4000-8000-000000000002";
    const password = "Isolation-Password-2026!";

    const fixture = await createTestProtectedPackFixture({
      licenseId,
      packId,
      password,
      payload: {
        version: 1,
        packId,
        title: "بسته اختصاصی کاربر الف",
        courseTitle: "دوره محرمانه",
        generatedAt: "2026-12-20T00:00:00Z",
        availableSections: ["lesson"],
      },
    });

    // Activate under Account A
    await activatePackInViewer({
      envelope: fixture.envelope,
      password,
      ownerUserId: "user-a",
      idbStore,
      subtle,
      transport: {
        requestChallenge: async (req) => ({
          challenge: "c-iso-1",
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
          licenseId: req.licenseId,
          userId: "user-a",
        }),
        submitActivation: async (req) => ({
          licenseId,
          packId,
          deviceId: "device-iso-a",
          wrappedServerShareB64: await wrapServerShareForDevice(
            req.publicKeyWrap,
            fixture.serverShare,
          ),
        }),
      },
    });

    // Dynamically import listDevicePacks so we keep top imports minimal
    const { listDevicePacks } = await import(
      "../lib/protected-pack/packViewerController"
    );

    // 1. Account A sees and unlocks offline without password
    expect(await listDevicePacks(idbStore, "user-a")).toHaveLength(1);
    const unlockedA = await unlockPackOfflineInViewer({
      licenseId,
      idbStore,
      currentUserId: "user-a",
      subtle,
    });
    expect(unlockedA.pack.title).toBe("بسته اختصاصی کاربر الف");

    // 2. After sign-out (currentUserId = null): list is empty, inspect/unlock denied, BUT IndexedDB record is preserved!
    expect(await listDevicePacks(idbStore, null)).toEqual([]);
    const signedOutInspect = await inspectDeviceLicenseState({
      licenseId,
      idbStore,
      currentUserId: null,
    });
    expect(signedOutInspect.status).toBe("corrupted");
    expect(signedOutInspect.denialReason).toBe("unauthenticated");
    await expect(
      unlockPackOfflineInViewer({
        licenseId,
        idbStore,
        currentUserId: null,
        subtle,
      }),
    ).rejects.toThrow();
    expect(await idbStore.getLicenseRecord(licenseId)).not.toBeNull();

    // 3. Account B cannot list, inspect, unlock, or overwrite Account A's pack
    expect(await listDevicePacks(idbStore, "user-b")).toEqual([]);
    const userBInspect = await inspectDeviceLicenseState({
      licenseId,
      idbStore,
      currentUserId: "user-b",
    });
    expect(userBInspect.status).toBe("corrupted");
    expect(userBInspect.denialReason).toBe("wrong_owner");
    await expect(
      unlockPackOfflineInViewer({
        licenseId,
        idbStore,
        currentUserId: "user-b",
        subtle,
      }),
    ).rejects.toThrow(/حساب کاربری دیگری/);
    await expect(
      getOrCreatePendingDeviceRecord({
        idbStore,
        licenseId,
        packId,
        ownerUserId: "user-b",
        subtle,
      }),
    ).rejects.toThrow(/حساب کاربری دیگری/);

    // 4. Legacy record missing ownerUserId fails closed (hidden & un-openable)
    const rawMap = stores.get(PROTECTED_PACK_IDB_STORE)!;
    const legacyRec = {
      ...(rawMap.get(licenseId) as ProtectedPackStoredLicenseRecord),
    };
    delete legacyRec.ownerUserId;
    rawMap.set(licenseId, legacyRec);

    expect(await listDevicePacks(idbStore, "user-a")).toEqual([]);
    const legacyInspect = await inspectDeviceLicenseState({
      licenseId,
      idbStore,
      currentUserId: "user-a",
    });
    expect(legacyInspect.status).toBe("corrupted");
    expect(legacyInspect.denialReason).toBe("missing_owner");
    await expect(
      unlockPackOfflineInViewer({
        licenseId,
        idbStore,
        currentUserId: "user-a",
        subtle,
      }),
    ).rejects.toThrow(/مالکیت حساب/);
  }, 20_000);
});
