/* eslint-disable no-secrets/no-secrets */
import { createPublicKey, publicEncrypt, randomBytes } from "node:crypto";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { asDocumentId } from "@avana/domain";
import { buildAvanaPackHtml } from "../modules/generation/pack-html-template.js";
import {
  decryptServerShare,
  encryptProtectedPack,
} from "../modules/generation/protected-pack-crypto.js";
import {
  activateAndWrapCekForDevice,
  type ActivationTransport,
  base64ToUint8Array,
  buildProtectedPackClientScript,
  generateDeviceKeyPairs,
  getOrCreatePendingDeviceRecord,
  type IdbFactoryLike,
  ProtectedPackIndexedDbStore,
  runClientActivationFlow,
  serializeChallengePayload,
  signActivationChallenge,
  unlockOfflineWithDeviceKey,
  unwrapServerShareWithDeviceKey,
} from "../modules/generation/protected-pack-client.js";

const TEST_SERVER_KEY = randomBytes(32).toString("hex");
const DOC_ID = asDocumentId("30000000-0000-4000-8000-000000000099");

/**
 * Minimal in-memory IDBFactory shim so ProtectedPackIndexedDbStore can be tested
 * with real CryptoKey objects in Node/Vitest without external dependencies.
 */
function createInMemoryIdbFactory(): IdbFactoryLike {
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

  return {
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
            };
          },
        }),
        close: () => undefined,
      };
      openReq.result = db;
      queueMicrotask(() => {
        if (typeof openReq.onupgradeneeded === "function") {
          (openReq.onupgradeneeded as (ev: unknown) => void)({});
        }
        if (typeof openReq.onsuccess === "function") {
          (openReq.onsuccess as (ev: unknown) => void)({});
        }
      });
      return openReq as unknown as ReturnType<IdbFactoryLike["open"]>;
    },
  };
}

function wrapShareForDevicePublicKey(
  sServer: Buffer,
  publicKeyWrapSpkiB64: string,
): string {
  const der = Buffer.from(publicKeyWrapSpkiB64, "base64");
  const keyObj = createPublicKey({ key: der, format: "der", type: "spki" });
  const encrypted = publicEncrypt(
    {
      key: keyObj,
      padding: 4, // RSA_PKCS1_OAEP_PADDING
      oaepHash: "sha256",
    },
    sServer,
  );
  return encrypted.toString("base64");
}

describe("AVANA Protected Pack — Phase 2.2 Client Crypto, IndexedDB & HTML Engine", () => {
  it("decrypts on initial activation, wraps CEK with non-extractable device key, and re-opens offline without password", async () => {
    const plaintext = JSON.stringify({
      version: 1,
      packId: "pack-client-1",
      title: "قلب و عروق",
      secretLesson: "محتوای آموزشی محافظت‌شده",
    });
    const password = "ClientStrongPassword!2026";
    const licenseId = "lic-client-1";
    const packId = "pack-client-1";

    const { envelope, serverShare } = encryptProtectedPack({
      plaintext,
      password,
      packId,
      licenseId,
      serverEncryptionKey: TEST_SERVER_KEY,
    });

    // Device 1 generates non-extractable keys
    const device1Keys = await generateDeviceKeyPairs();
    expect(device1Keys.signKeyPair.privateKey.extractable).toBe(false);
    expect(device1Keys.wrapKeyPair.privateKey.extractable).toBe(false);

    // Proof-of-possession signature over deterministic challenge payload
    const sig = await signActivationChallenge(
      {
        challenge: "server-nonce-123",
        licenseId,
        publicKeyWrapSpkiB64: device1Keys.publicKeyWrapSpkiB64,
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
      device1Keys.signKeyPair.privateKey,
    );
    expect(sig.length).toBeGreaterThan(20);

    // Server unwraps S_server and wraps it for Device 1's publicKeyWrap
    const sServer = decryptServerShare(
      serverShare,
      licenseId,
      packId,
      TEST_SERVER_KEY,
    );
    const wrappedShareB64 = wrapShareForDevicePublicKey(
      sServer,
      device1Keys.publicKeyWrapSpkiB64,
    );
    const unwrappedShareOnClient = await unwrapServerShareWithDeviceKey({
      wrappedServerShareB64: wrappedShareB64,
      deviceWrapPrivateKey: device1Keys.wrapKeyPair.privateKey,
    });

    // Initial activation: password entered ONCE -> CEK unwrapped & re-wrapped with device key
    const { wrappedCek, plaintextJson } = await activateAndWrapCekForDevice({
      envelope,
      password,
      serverShareBytes: unwrappedShareOnClient,
      deviceWrapPublicKey: device1Keys.wrapKeyPair.publicKey,
    });
    expect(plaintextJson).toBe(plaintext);

    // Store in IndexedDB (never localStorage)
    const idbStore = new ProtectedPackIndexedDbStore(createInMemoryIdbFactory());
    await idbStore.saveLicenseRecord({
      licenseId,
      packId,
      deviceId: "dev-1",
      deviceLabel: "Test Browser",
      status: "active",
      createdAt: new Date().toISOString(),
      activatedAt: new Date().toISOString(),
      deviceSignPrivateKey: device1Keys.signKeyPair.privateKey,
      deviceWrapPrivateKey: device1Keys.wrapKeyPair.privateKey,
      deviceWrapPublicKey: device1Keys.wrapKeyPair.publicKey,
      wrappedCek,
    });

    // Subsequent offline open: NO password required!
    const stored = await idbStore.getLicenseRecord(licenseId);
    expect(stored).not.toBeNull();
    const offlinePlaintext = await unlockOfflineWithDeviceKey({
      envelope,
      wrappedCek: stored!.wrappedCek,
      deviceWrapPrivateKey: stored!.deviceWrapPrivateKey,
    });
    expect(offlinePlaintext).toBe(plaintext);
  });

  it("rejects wrong password during initial activation", async () => {
    const { envelope, serverShare } = encryptProtectedPack({
      plaintext: "secret-content",
      password: "RightPassword!99",
      packId: "pack-wrong-pw",
      licenseId: "lic-wrong-pw",
      serverEncryptionKey: TEST_SERVER_KEY,
    });
    const deviceKeys = await generateDeviceKeyPairs();
    const sServer = decryptServerShare(
      serverShare,
      "lic-wrong-pw",
      "pack-wrong-pw",
      TEST_SERVER_KEY,
    );

    await expect(
      activateAndWrapCekForDevice({
        envelope,
        password: "WrongPassword!99",
        serverShareBytes: new Uint8Array(sServer),
        deviceWrapPublicKey: deviceKeys.wrapKeyPair.publicKey,
      }),
    ).rejects.toThrow();
  });

  it("rejects ciphertext and AAD tampering on client decryption", async () => {
    const { envelope, serverShare } = encryptProtectedPack({
      plaintext: "secret-content",
      password: "RightPassword!99",
      packId: "pack-tamper",
      licenseId: "lic-tamper",
      serverEncryptionKey: TEST_SERVER_KEY,
    });
    const deviceKeys = await generateDeviceKeyPairs();
    const sServer = decryptServerShare(
      serverShare,
      "lic-tamper",
      "pack-tamper",
      TEST_SERVER_KEY,
    );

    const { wrappedCek } = await activateAndWrapCekForDevice({
      envelope,
      password: "RightPassword!99",
      serverShareBytes: new Uint8Array(sServer),
      deviceWrapPublicKey: deviceKeys.wrapKeyPair.publicKey,
    });

    // Tamper ciphertext
    const tamperedCipher = {
      ...envelope,
      ciphertext: Buffer.from("tampered-bytes").toString("base64"),
    };
    await expect(
      unlockOfflineWithDeviceKey({
        envelope: tamperedCipher,
        wrappedCek,
        deviceWrapPrivateKey: deviceKeys.wrapKeyPair.privateKey,
      }),
    ).rejects.toThrow();

    // Tamper AAD (licenseId)
    const tamperedAad = {
      ...envelope,
      licenseId: "lic-other",
    };
    await expect(
      unlockOfflineWithDeviceKey({
        envelope: tamperedAad,
        wrappedCek,
        deviceWrapPrivateKey: deviceKeys.wrapKeyPair.privateKey,
      }),
    ).rejects.toThrow();
  });

  it("prevents a second device from unwrapping wrappedCek or wrappedServerShare", async () => {
    const { envelope, serverShare } = encryptProtectedPack({
      plaintext: "secret-content",
      password: "RightPassword!99",
      packId: "pack-dev2",
      licenseId: "lic-dev2",
      serverEncryptionKey: TEST_SERVER_KEY,
    });

    const device1 = await generateDeviceKeyPairs();
    const device2 = await generateDeviceKeyPairs();
    const sServer = decryptServerShare(
      serverShare,
      "lic-dev2",
      "pack-dev2",
      TEST_SERVER_KEY,
    );
    const wrappedShareForDev1 = wrapShareForDevicePublicKey(
      sServer,
      device1.publicKeyWrapSpkiB64,
    );

    const { wrappedCek } = await activateAndWrapCekForDevice({
      envelope,
      password: "RightPassword!99",
      serverShareBytes: new Uint8Array(sServer),
      deviceWrapPublicKey: device1.wrapKeyPair.publicKey,
    });

    // Device 2 cannot unwrap Device 1's wrappedServerShare
    await expect(
      unwrapServerShareWithDeviceKey({
        wrappedServerShareB64: wrappedShareForDev1,
        deviceWrapPrivateKey: device2.wrapKeyPair.privateKey,
      }),
    ).rejects.toThrow();

    // Device 2 cannot unwrap Device 1's wrappedCek
    await expect(
      unlockOfflineWithDeviceKey({
        envelope,
        wrappedCek,
        deviceWrapPrivateKey: device2.wrapKeyPair.privateKey,
      }),
    ).rejects.toThrow();
  });

  it("handles cleared IndexedDB gracefully without exposing content", async () => {
    const idbStore = new ProtectedPackIndexedDbStore(createInMemoryIdbFactory());
    const keys = await generateDeviceKeyPairs();
    await idbStore.saveLicenseRecord({
      licenseId: "lic-clear",
      packId: "pack-clear",
      deviceId: "dev-1",
      deviceLabel: "Browser",
      status: "active",
      createdAt: new Date().toISOString(),
      activatedAt: new Date().toISOString(),
      deviceSignPrivateKey: keys.signKeyPair.privateKey,
      deviceWrapPrivateKey: keys.wrapKeyPair.privateKey,
      deviceWrapPublicKey: keys.wrapKeyPair.publicKey,
      wrappedCek: new ArrayBuffer(16),
    });

    await idbStore.deleteLicenseRecord("lic-clear");
    const afterClear = await idbStore.getLicenseRecord("lic-clear");
    expect(afterClear).toBeNull();
  });

  it("renders Protected Pack HTML with zero plaintext content in DOM/HTML before activation and never touches localStorage for keys", () => {
    const secretMarker = "UNIQUE_PROTECTED_LESSON_BODY_XYZ_999";
    const password = "ProtectedHtmlPassword!2026";
    const packId = "doc-protected-1";
    const licenseId = "lic-html-1";

    const html = buildAvanaPackHtml(
      {
        packId,
        documentId: DOC_ID,
        title: "درس آزمایشی محافظت‌شده",
        generatedAt: "2026-12-15T00:00:00.000Z",
        lesson: {
          title: "درسنامه محرمانه",
          sessions: [
            {
              id: "s1",
              title: "جلسه اول",
              contentMarkdown: secretMarker,
            },
          ],
        },
      },
      {
        encryptionLayer: {
          enabled: true,
          transformPayload: (serializedJson) => {
            const { envelope } = encryptProtectedPack({
              plaintext: serializedJson,
              password,
              packId,
              licenseId,
              serverEncryptionKey: TEST_SERVER_KEY,
            });
            return {
              encryptedPayload: JSON.stringify(envelope),
              unlockShellHtml: buildProtectedPackClientScript(),
            };
          },
        },
      },
    );

    expect(html).not.toContain(secretMarker);
    expect(html).not.toContain(password);
    expect(html).toContain('id="avana-pack-encrypted-data"');
    expect(html).not.toContain('id="avana-pack-data"');

    const dom = new JSDOM(html, {
      runScripts: "dangerously",
      url: "https://offline.avana.local/protected-pack.html",
    });
    const doc = dom.window.document;

    // Without Web Crypto / IndexedDB in JSDOM, it shows safe Persian error/activation notice and zero content
    expect(doc.getElementById("packMain")?.textContent).not.toContain(secretMarker);
    expect(dom.window.localStorage.length).toBe(0);
  });

  it("keeps Standard Pack HTML output intact when encryptionLayer is omitted", () => {
    const marker = "STANDARD_PACK_VISIBLE_CONTENT_123";
    const html = buildAvanaPackHtml({
      packId: "pack-standard-1",
      documentId: DOC_ID,
      title: "درس استاندارد ادمین",
      generatedAt: "2026-12-15T00:00:00.000Z",
      lesson: {
        title: "درسنامه",
        sessions: [{ id: "s1", title: "جلسه", contentMarkdown: marker }],
      },
    });

    expect(html).toContain('id="avana-pack-data"');
    expect(html).not.toContain('id="avana-pack-encrypted-data"');
    expect(html).toContain(marker);
  });

  it("persists pending CryptoKeys in IndexedDB, restores across refresh, and prevents duplicate key generation", async () => {
    const idbFactory = createInMemoryIdbFactory();
    const storeBeforeRefresh = new ProtectedPackIndexedDbStore(idbFactory);

    const first = await getOrCreatePendingDeviceRecord({
      idbStore: storeBeforeRefresh,
      licenseId: "lic-pending-1",
      packId: "pack-pending-1",
    });

    expect(first.status).toBe("pending");
    expect(first.deviceSignPrivateKey.extractable).toBe(false);
    expect(first.deviceWrapPrivateKey.extractable).toBe(false);

    // Simulate page refresh with a new store instance reading the same IndexedDB
    const storeAfterRefresh = new ProtectedPackIndexedDbStore(idbFactory);
    const second = await getOrCreatePendingDeviceRecord({
      idbStore: storeAfterRefresh,
      licenseId: "lic-pending-1",
      packId: "pack-pending-1",
    });

    expect(second.status).toBe("pending");
    expect(second.publicKeySignSpkiB64).toBe(first.publicKeySignSpkiB64);
    expect(second.publicKeyWrapSpkiB64).toBe(first.publicKeyWrapSpkiB64);
  });

  it("signs challenge deterministically with ECDSA P-256 SHA-256 and rejects expired/invalid challenges", async () => {
    const keys = await generateDeviceKeyPairs();
    const challenge = "nonce-abc-123";
    const licenseId = "lic-sig-1";
    const futureIso = new Date(Date.now() + 60_000).toISOString();

    const sigB64 = await signActivationChallenge(
      {
        challenge,
        licenseId,
        publicKeyWrapSpkiB64: keys.publicKeyWrapSpkiB64,
        expiresAt: futureIso,
      },
      keys.signKeyPair.privateKey,
    );

    const canonicalPayload = serializeChallengePayload({
      challenge,
      licenseId,
      publicKeyWrapSpkiB64: keys.publicKeyWrapSpkiB64,
    });
    const verified = await globalThis.crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      keys.signKeyPair.publicKey as unknown as globalThis.CryptoKey,
      base64ToUint8Array(sigB64),
      new TextEncoder().encode(canonicalPayload),
    );
    expect(verified).toBe(true);

    // Expired challenge must be rejected
    await expect(
      signActivationChallenge(
        {
          challenge,
          licenseId,
          publicKeyWrapSpkiB64: keys.publicKeyWrapSpkiB64,
          expiresAt: new Date(Date.now() - 5_000).toISOString(),
        },
        keys.signKeyPair.privateKey,
      ),
    ).rejects.toThrow(/منقضی/);

    // Empty challenge must be rejected
    await expect(
      signActivationChallenge(
        {
          challenge: "   ",
          licenseId,
          publicKeyWrapSpkiB64: keys.publicKeyWrapSpkiB64,
        },
        keys.signKeyPair.privateKey,
      ),
    ).rejects.toThrow();
  });

  it("recovers from network errors and expired challenges without regenerating device keys, then cleans up temp fields", async () => {
    const logSpy = vi.spyOn(console, "log");
    const errorSpy = vi.spyOn(console, "error");
    const warnSpy = vi.spyOn(console, "warn");

    try {
      const plaintext = JSON.stringify({ title: "بسته بازیابی‌شده" });
      const password = "RecoveryPassword!2026";
      const packId = "pack-recovery-1";
      const licenseId = "lic-recovery-1";

      const { envelope, serverShare } = encryptProtectedPack({
        plaintext,
        password,
        packId,
        licenseId,
        serverEncryptionKey: TEST_SERVER_KEY,
      });
      const sServer = decryptServerShare(
        serverShare,
        licenseId,
        packId,
        TEST_SERVER_KEY,
      );

      const idbStore = new ProtectedPackIndexedDbStore(createInMemoryIdbFactory());
      let challengeCount = 0;
      let submitCount = 0;
      const seenPublicKeys: string[] = [];
      const seenPayloads: unknown[] = [];

      const transport: ActivationTransport = {
        async requestChallenge(input) {
          seenPayloads.push(input);
          seenPublicKeys.push(input.publicKeyWrap);
          challengeCount += 1;
          if (challengeCount === 1) {
            // First challenge is already expired -> forces refresh on retry without key regen
            return {
              licenseId,
              challenge: "expired-nonce",
              expiresAt: new Date(Date.now() - 1_000).toISOString(),
            };
          }
          return {
            licenseId,
            challenge: "valid-nonce-2",
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          };
        },
        async submitActivation(input) {
          seenPayloads.push(input);
          seenPublicKeys.push(input.publicKeyWrap);
          submitCount += 1;
          if (submitCount === 1) {
            throw new Error("NETWORK_TIMEOUT");
          }
          return {
            licenseId,
            packId,
            deviceId: "dev-recovered-1",
            deviceLabel: "Desktop",
            wrappedServerShareB64: wrapShareForDevicePublicKey(
              sServer,
              input.publicKeyWrap,
            ),
          };
        },
      };

      // Attempt 1: expired challenge -> fails & records `failed` state
      await expect(
        runClientActivationFlow({ envelope, password, idbStore, transport }),
      ).rejects.toThrow();
      const afterFirstFail = await idbStore.getLicenseRecord(licenseId);
      expect(afterFirstFail?.status).toBe("failed");

      // Attempt 2: valid challenge, network timeout on submit -> preserves keys & clears single-use challenge
      // so the next retry immediately fetches a fresh challenge for idempotent same-device recovery
      await expect(
        runClientActivationFlow({ envelope, password, idbStore, transport }),
      ).rejects.toThrow("NETWORK_TIMEOUT");
      const afterNetworkFail = await idbStore.getLicenseRecord(licenseId);
      expect(afterNetworkFail?.status).toBe("failed");
      expect(afterNetworkFail?.pendingChallenge).toBeNull();

      // Attempt 3: succeeds using the exact same device keys and cleans up temporary fields
      const success = await runClientActivationFlow({
        envelope,
        password,
        idbStore,
        transport,
      });
      expect(success.plaintextJson).toBe(plaintext);
      expect(success.record.status).toBe("active");
      expect(success.record.pendingChallenge).toBeNull();
      expect(success.record.challengeExpiresAt).toBeNull();
      expect(success.record.challengeSignature).toBeNull();
      expect(success.record.lastError).toBeNull();

      // Same device public key used across all retries (no duplicate device identity)
      expect(new Set(seenPublicKeys).size).toBe(1);

      // No private key, password, or plaintext ever sent to API or logged
      const serializedPayloads = JSON.stringify(seenPayloads);
      expect(serializedPayloads).not.toContain(password);
      expect(serializedPayloads).not.toContain(plaintext);
      expect(serializedPayloads).not.toContain("PRIVATE KEY");

      const allLogs = [
        ...logSpy.mock.calls,
        ...errorSpy.mock.calls,
        ...warnSpy.mock.calls,
      ]
        .flat()
        .map(String)
        .join(" ");
      expect(allLogs).not.toContain(password);
      expect(allLogs).not.toContain(plaintext);
    } finally {
      logSpy.mockRestore();
      errorSpy.mockRestore();
      warnSpy.mockRestore();
    }
  });

  it("renders simplified Persian HTML activation shell without manual challenge/ECDSA/grant inputs or key params in URL", () => {
    const scriptHtml = buildProtectedPackClientScript({
      activationPortalUrl: "https://aavana.ir/protected-pack/activate",
    });

    expect(scriptHtml).not.toContain("ppChallengeInput");
    expect(scriptHtml).not.toContain("ppSignChallengeBtn");
    expect(scriptHtml).not.toContain("ppGrantInput");
    expect(scriptHtml).not.toContain('url.searchParams.set("pubSign"');
    expect(scriptHtml).not.toContain('url.searchParams.set("pubWrap"');
    expect(scriptHtml).toContain("شناسایی بسته");
    expect(scriptHtml).toContain("بررسی حساب کاربری");
    expect(scriptHtml).toContain("فعالسازی دستگاه");
    expect(scriptHtml).toContain("بازگشایی بسته");
    expect(scriptHtml).toContain("فعالسازی موفق");
    expect(scriptHtml).toContain("ppOpenPortalBtn");
    expect(scriptHtml).toContain("ppOpenViewerBtn");
  });
});
