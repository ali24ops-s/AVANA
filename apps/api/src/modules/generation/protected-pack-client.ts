/* eslint-disable no-secrets/no-secrets */
import {
  PROTECTED_PACK_HKDF_INFO,
  PROTECTED_PACK_IDB_NAME,
  PROTECTED_PACK_IDB_STORE,
  PROTECTED_PACK_IDB_VERSION,
  PROTECTED_PACK_V2_HKDF_INFO,
} from "@avana/domain";

export {
  activateAndWrapCekForDevice,
  type ActivationChallengeResponse,
  type ActivationGrantPayload,
  type ActivationTransport,
  arrayBufferToBase64,
  base64ToUint8Array,
  buildClientPackAad,
  decryptContentWithCek,
  extractProtectedPackEnvelopeFromHtml,
  generateDeviceKeyPairs,
  getOrCreatePendingDeviceRecord,
  type IdbDatabaseLike,
  type IdbFactoryLike,
  type IdbObjectStoreLike,
  type IdbOpenRequestLike,
  type IdbRequestLike,
  isChallengeExpired,
  PROTECTED_PACK_HKDF_INFO,
  PROTECTED_PACK_IDB_NAME,
  PROTECTED_PACK_IDB_STORE,
  PROTECTED_PACK_IDB_VERSION,
  type ProtectedPackClientActivationState,
  type ProtectedPackDeviceKeys,
  ProtectedPackIndexedDbStore,
  type ProtectedPackStoredLicenseRecord,
  runClientActivationFlow,
  serializeChallengePayload,
  signActivationChallenge,
  unlockOfflineWithDeviceKey,
  unwrapServerShareWithDeviceKey,
  type WebCryptoBufferSource,
  type WebCryptoKey,
  type WebCryptoKeyPair,
  type WebSubtleCrypto,
} from "@avana/domain";

export interface BuildProtectedPackClientScriptOptions {
  activationPortalUrl?: string;
}

/**
 * Generates the self-contained browser runtime for Protected Pack HTML files.
 * Zero external dependencies, zero localStorage key storage, Web Crypto + IndexedDB only.
 */
export function buildProtectedPackClientScript(
  options?: BuildProtectedPackClientScriptOptions,
): string {
  const portalUrl = options?.activationPortalUrl ?? "https://aavana.ir/protected-pack/activate";
  const escapedPortalUrl = JSON.stringify(portalUrl);

  return `
  <script>
    (function () {
      const ACTIVATION_PORTAL_URL = ${escapedPortalUrl};
      const IDB_NAME = "${PROTECTED_PACK_IDB_NAME}";
      const IDB_VERSION = ${PROTECTED_PACK_IDB_VERSION};
      const IDB_STORE = "${PROTECTED_PACK_IDB_STORE}";
      const HKDF_INFO = "${PROTECTED_PACK_HKDF_INFO}";
      const HKDF_INFO_V2 = "${PROTECTED_PACK_V2_HKDF_INFO}";

      const encEl = document.getElementById("avana-pack-encrypted-data");
      const mainEl = document.getElementById("packMain");
      const navEl = document.getElementById("packNav");
      if (!encEl || !mainEl) return;

      let ENVELOPE = null;
      try {
        ENVELOPE = JSON.parse(encEl.textContent || "{}");
      } catch (e) {
        mainEl.innerHTML = "<div class='card' style='border-color:var(--avana-error-border);background:var(--avana-error-bg);color:var(--avana-error);'>ساختار بسته محافظت‌شده نامعتبر یا آسیب‌دیده است.</div>";
        return;
      }

      function b64ToBytes(b64) {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
      }

      function bytesToB64(buf) {
        const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return btoa(bin);
      }

      function concatBytes(a, b) {
        const out = new Uint8Array(a.byteLength + b.byteLength);
        out.set(a, 0);
        out.set(b, a.byteLength);
        return out;
      }

      function buildAad(env) {
        return new TextEncoder().encode(JSON.stringify({
          formatVersion: env.formatVersion,
          packId: env.packId,
          licenseId: env.licenseId,
          cipher: env.algorithms.cipher,
          kdf: env.algorithms.kdf,
          kdfIterations: env.algorithms.kdfIterations,
          keyCombine: env.algorithms.keyCombine
        }));
      }

      function openDb() {
        return new Promise((resolve, reject) => {
          if (!window.indexedDB) {
            reject(new Error("مرورگر شما از حافظه امن IndexedDB پشتیبانی نمی‌کند."));
            return;
          }
          const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
              db.createObjectStore(IDB_STORE, { keyPath: "licenseId" });
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error || new Error("خطا در دسترسی به حافظه دستگاه."));
        });
      }

      async function getDeviceRecord(licenseId) {
        const db = await openDb();
        try {
          return await new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, "readonly");
            const req = tx.objectStore(IDB_STORE).get(licenseId);
            req.onsuccess = () => resolve(req.result || null);
            req.onerror = () => reject(req.error || new Error("خطا در خواندن اطلاعات فعالسازی."));
          });
        } finally {
          db.close();
        }
      }

      async function saveDeviceRecord(rec) {
        const db = await openDb();
        try {
          await new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, "readwrite");
            const req = tx.objectStore(IDB_STORE).put(rec);
            req.onsuccess = () => resolve();
            req.onerror = () => reject(req.error || new Error("خطا در ذخیره اطلاعات فعالسازی."));
          });
        } finally {
          db.close();
        }
      }

      async function decryptWithCek(cekKey) {
        const contentIv = b64ToBytes(ENVELOPE.contentIv);
        const cipherAndTag = concatBytes(b64ToBytes(ENVELOPE.ciphertext), b64ToBytes(ENVELOPE.contentAuthTag));
        const aad = buildAad(ENVELOPE);
        const plainBuf = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: contentIv, additionalData: aad, tagLength: 128 },
          cekKey,
          cipherAndTag
        );
        return new TextDecoder().decode(plainBuf);
      }

      async function tryOfflineUnlock(rec) {
        if (!rec || rec.status !== "active" || !rec.wrappedCek || !rec.deviceWrapPrivateKey) {
          throw new Error("اطلاعات فعالسازی دستگاه ناقص یا آسیب‌دیده است.");
        }
        const cekKey = await crypto.subtle.unwrapKey(
          "raw",
          rec.wrappedCek,
          rec.deviceWrapPrivateKey,
          { name: "RSA-OAEP" },
          { name: "AES-GCM", length: 256 },
          false,
          ["decrypt"]
        );
        const jsonStr = await decryptWithCek(cekKey);
        const packObj = JSON.parse(jsonStr);
        launchDecryptedPack(packObj, rec);
      }

      function launchDecryptedPack(packObj, rec) {
        if (typeof window.__AVANA_BOOT_PROTECTED_PACK__ === "function") {
          window.__AVANA_BOOT_PROTECTED_PACK__(packObj);
        }
        if (navEl && !document.getElementById("protectedLockBtn")) {
          const lockBtn = document.createElement("button");
          lockBtn.type = "button";
          lockBtn.id = "protectedLockBtn";
          lockBtn.className = "nav-btn";
          lockBtn.style.marginRight = "auto";
          lockBtn.title = "دستگاه فعال: " + (rec.deviceLabel || "مرورگر فعلی");
          lockBtn.textContent = "🔒 قفل کردن بسته";
          lockBtn.addEventListener("click", () => {
            if (navEl) navEl.innerHTML = "";
            renderLockedSummaryScreen(rec);
          });
          navEl.appendChild(lockBtn);
        }
      }

      function renderLockedSummaryScreen(rec) {
        mainEl.innerHTML =
          '<div class="card" style="max-width:520px;margin:32px auto;text-align:center;">' +
            '<h2 style="font-size:18px;font-weight:800;color:var(--avana-teal-dark);margin-bottom:8px;">بسته قفل شد</h2>' +
            '<p style="font-size:13px;color:var(--avana-text-sec);margin-bottom:16px;">این دستگاه فعال است و برای بازگشایی مجدد نیازی به اینترنت یا ورود دوباره رمز نیست.</p>' +
            '<button type="button" class="btn btn-primary" id="reopenOfflineBtn">بازگشایی آفلاین بسته</button>' +
          '</div>';
        document.getElementById("reopenOfflineBtn").addEventListener("click", () => {
          tryOfflineUnlock(rec).catch((err) => renderActivationScreen(err.message));
        });
      }

      async function generateKeys() {
        const signPair = await crypto.subtle.generateKey(
          { name: "ECDSA", namedCurve: "P-256" },
          false,
          ["sign", "verify"]
        );
        const wrapPair = await crypto.subtle.generateKey(
          {
            name: "RSA-OAEP",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256"
          },
          false,
          ["wrapKey", "unwrapKey", "decrypt"]
        );
        const pubSign = bytesToB64(await crypto.subtle.exportKey("spki", signPair.publicKey));
        const pubWrap = bytesToB64(await crypto.subtle.exportKey("spki", wrapPair.publicKey));
        return { signPair, wrapPair, pubSign, pubWrap };
      }

      async function getOrCreatePendingRecord() {
        const existing = await getDeviceRecord(ENVELOPE.licenseId);
        if (existing && (existing.status === "pending" || existing.status === "challenge_received" || existing.status === "activation_submitted" || existing.status === "failed")) {
          if (existing.licenseId === ENVELOPE.licenseId && existing.deviceSignPrivateKey && existing.deviceWrapPrivateKey) {
            return existing;
          }
        }
        const keys = await generateKeys();
        const rec = {
          licenseId: ENVELOPE.licenseId,
          packId: ENVELOPE.packId,
          deviceId: null,
          deviceLabel: null,
          status: "pending",
          createdAt: new Date().toISOString(),
          activatedAt: null,
          deviceSignPrivateKey: keys.signPair.privateKey,
          deviceSignPublicKey: keys.signPair.publicKey,
          deviceWrapPrivateKey: keys.wrapPair.privateKey,
          deviceWrapPublicKey: keys.wrapPair.publicKey,
          publicKeySignSpkiB64: keys.pubSign,
          publicKeyWrapSpkiB64: keys.pubWrap,
          wrappedCek: null,
          pendingChallenge: null,
          challengeExpiresAt: null,
          challengeSignature: null,
          lastError: null
        };
        await saveDeviceRecord(rec);
        return rec;
      }

      async function completeInitialActivation(password, grantObj, pendingRec) {
        if (!grantObj || grantObj.licenseId !== ENVELOPE.licenseId || grantObj.packId !== ENVELOPE.packId) {
          throw new Error("شناسه لایسنس یا بسته در مجوز فعالسازی مطابقت ندارد.");
        }
        const wrappedShareBytes = b64ToBytes(grantObj.wrappedServerShareB64);
        const sServerBuf = await crypto.subtle.decrypt(
          { name: "RSA-OAEP" },
          pendingRec.deviceWrapPrivateKey,
          wrappedShareBytes
        );
        const sServer = new Uint8Array(sServerBuf);
        let kek;
        if (ENVELOPE.formatVersion === 2 && ENVELOPE.algorithms && ENVELOPE.algorithms.kdf === "NONE") {
          const hkdfKey = await crypto.subtle.importKey("raw", sServer, "HKDF", false, ["deriveKey"]);
          sServer.fill(0);
          kek = await crypto.subtle.deriveKey(
            {
              name: "HKDF",
              hash: "SHA-256",
              salt: new TextEncoder().encode(ENVELOPE.packId),
              info: new TextEncoder().encode(HKDF_INFO_V2)
            },
            hkdfKey,
            { name: "AES-GCM", length: 256 },
            false,
            ["decrypt"]
          );
        } else {
          const pwBytes = new TextEncoder().encode(password);
          const basePwKey = await crypto.subtle.importKey("raw", pwBytes, "PBKDF2", false, ["deriveBits"]);
          pwBytes.fill(0);

          const kPwBits = await crypto.subtle.deriveBits(
            {
              name: "PBKDF2",
              salt: b64ToBytes(ENVELOPE.salt),
              iterations: ENVELOPE.algorithms.kdfIterations,
              hash: "SHA-256"
            },
            basePwKey,
            256
          );
          const kPw = new Uint8Array(kPwBits);
          const ikm = concatBytes(kPw, sServer);
          kPw.fill(0);
          sServer.fill(0);

          const hkdfKey = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveKey"]);
          ikm.fill(0);

          kek = await crypto.subtle.deriveKey(
            {
              name: "HKDF",
              hash: "SHA-256",
              salt: new TextEncoder().encode(ENVELOPE.packId),
              info: new TextEncoder().encode(HKDF_INFO)
            },
            hkdfKey,
            { name: "AES-GCM", length: 256 },
            false,
            ["decrypt"]
          );
        }

        const cekCipherAndTag = concatBytes(b64ToBytes(ENVELOPE.encryptedCek), b64ToBytes(ENVELOPE.cekAuthTag));
        const aad = buildAad(ENVELOPE);
        const cekRawBuf = await crypto.subtle.decrypt(
          { name: "AES-GCM", iv: b64ToBytes(ENVELOPE.cekIv), additionalData: aad, tagLength: 128 },
          kek,
          cekCipherAndTag
        );

        const cekRaw = new Uint8Array(cekRawBuf);
        try {
          const transientCek = await crypto.subtle.importKey(
            "raw",
            cekRaw,
            { name: "AES-GCM", length: 256 },
            true,
            ["decrypt"]
          );
          const wrappedCek = await crypto.subtle.wrapKey(
            "raw",
            transientCek,
            pendingRec.deviceWrapPublicKey,
            { name: "RSA-OAEP" }
          );
          const nonExtractableCek = await crypto.subtle.importKey(
            "raw",
            cekRaw,
            { name: "AES-GCM", length: 256 },
            false,
            ["decrypt"]
          );
          const plainJson = await decryptWithCek(nonExtractableCek);
          const rec = {
            licenseId: ENVELOPE.licenseId,
            packId: ENVELOPE.packId,
            deviceId: grantObj.deviceId || "active-device",
            deviceLabel: grantObj.deviceLabel || navigator.platform || "مرورگر",
            status: "active",
            createdAt: pendingRec.createdAt || new Date().toISOString(),
            activatedAt: new Date().toISOString(),
            deviceSignPrivateKey: pendingRec.deviceSignPrivateKey,
            deviceSignPublicKey: pendingRec.deviceSignPublicKey,
            deviceWrapPrivateKey: pendingRec.deviceWrapPrivateKey,
            deviceWrapPublicKey: pendingRec.deviceWrapPublicKey,
            publicKeySignSpkiB64: pendingRec.publicKeySignSpkiB64,
            publicKeyWrapSpkiB64: pendingRec.publicKeyWrapSpkiB64,
            wrappedCek: wrappedCek,
            pendingChallenge: null,
            challengeExpiresAt: null,
            challengeSignature: null,
            lastError: null
          };
          await saveDeviceRecord(rec);
          launchDecryptedPack(JSON.parse(plainJson), rec);
        } finally {
          cekRaw.fill(0);
        }
      }

      function buildPortalOrigin() {
        try {
          return new URL(ACTIVATION_PORTAL_URL).origin;
        } catch {
          return "https://aavana.ir";
        }
      }

      function renderActivationScreen(errorMsg) {
        if (navEl) navEl.innerHTML = "";

        const steps = [
          { label: "شناسایی بسته", done: true },
          { label: "بررسی حساب کاربری", done: false },
          { label: "فعالسازی دستگاه", done: false },
          { label: "بازگشایی بسته", done: false },
          { label: "فعالسازی موفق", done: false }
        ];

        const stepsHtml = steps
          .map((s, idx) =>
            '<span style="display:inline-flex;align-items:center;gap:5px;white-space:nowrap;">' +
              (idx > 0
                ? '<span aria-hidden="true" style="color:var(--avana-text-muted);font-size:11px;opacity:0.7;">←</span>'
                : '') +
              '<span style="display:inline-flex;align-items:center;padding:3px 8px;border-radius:999px;font-size:11px;font-weight:' + (s.done ? '700' : '600') + ';' +
              (s.done
                ? 'background:var(--avana-teal-soft);color:var(--avana-teal-dark);border:1px solid #b8e0e0;'
                : 'background:#ffffff;color:var(--avana-text-muted);border:1px solid var(--avana-divider);') +
              '">' + s.label + '</span>' +
            '</span>'
          )
          .join("");

        mainEl.innerHTML =
          '<div class="card" style="max-width:680px;margin:28px auto;">' +
            '<div style="display:flex;align-items:center;gap:10px;margin-bottom:14px;">' +
              '<span style="display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:10px;background:var(--avana-teal-soft);color:var(--avana-teal);font-size:18px;">🔐</span>' +
              '<div>' +
                '<h1 style="font-size:17px;font-weight:800;color:var(--avana-teal-dark);">فعالسازی بسته آموزشی آوانا</h1>' +
                '<div style="font-size:12px;color:var(--avana-text-muted);">فعالسازی تک‌دستگاه • خودکار و بدون نیاز به کدهای فنی</div>' +
              '</div>' +
            '</div>' +
            '<div style="padding:12px 14px;border-radius:10px;background:#f0fafa;border:1px solid #b8e0e0;border-right:4px solid var(--avana-teal);margin-bottom:14px;">' +
              '<p style="font-size:13.5px;color:#1a2226;line-height:1.9;margin:0;font-weight:500;">' +
                'این بسته محافظت‌شده است و <strong style="color:var(--avana-teal-dark);">فقط روی یک دستگاه</strong> فعال می‌شود. برای فعالسازی امن، وارد پورتال آوانا شوید و فایل همین بسته را انتخاب کنید تا فرآیند بررسی حساب و فعالسازی به‌صورت <strong style="color:var(--avana-teal-dark);">خودکار</strong> انجام شود. پس از فعالسازی، تمام مراجعات بعدی در Pack Viewer آوانا <strong style="color:var(--avana-teal-dark);">بدون اینترنت و بدون ورود مجدد رمز</strong> انجام می‌شود.' +
              '</p>' +
            '</div>' +
            '<div style="margin-bottom:16px;padding:11px 12px;border-radius:10px;background:var(--avana-surface-alt,#f8fafb);border:1px solid var(--avana-divider);">' +
              '<div style="font-size:11.5px;font-weight:700;color:var(--avana-text-sec);margin-bottom:8px;">مراحل خودکار پس از ورود به پورتال (نیازی به انجام دستی نیست):</div>' +
              '<div style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;">' +
                stepsHtml +
              '</div>' +
            '</div>' +
            (errorMsg
              ? '<div id="ppErrorBox" style="margin-bottom:12px;padding:10px 12px;border-radius:10px;background:var(--avana-error-bg);border:1px solid var(--avana-error-border);color:var(--avana-error);font-size:12.5px;">' + errorMsg + '</div>'
              : '<div id="ppErrorBox" style="display:none;margin-bottom:12px;padding:10px 12px;border-radius:10px;background:var(--avana-error-bg);border:1px solid var(--avana-error-border);color:var(--avana-error);font-size:12.5px;"></div>') +
            '<div style="display:flex;flex-direction:column;gap:10px;">' +
              '<button type="button" class="btn btn-primary" id="ppOpenPortalBtn" style="justify-content:center;">ورود به پورتال آوانا برای فعالسازی خودکار</button>' +
              '<button type="button" class="btn" id="ppOpenViewerBtn" style="justify-content:center;border-color:var(--avana-teal);color:var(--avana-teal-dark);">باز کردن در نمایشگر آفلاین آوانا (Pack Viewer)</button>' +
            '</div>' +
          '</div>';

        const showErr = (msg) => {
          const box = document.getElementById("ppErrorBox");
          if (box) {
            box.textContent = msg;
            box.style.display = "block";
          }
        };

        document.getElementById("ppOpenPortalBtn").addEventListener("click", () => {
          try {
            const url = new URL(ACTIVATION_PORTAL_URL);
            url.searchParams.set("licenseId", ENVELOPE.licenseId);
            url.searchParams.set("packId", ENVELOPE.packId);
            window.open(url.toString(), "_blank", "noopener");
          } catch (err) {
            showErr(err && err.message ? err.message : "خطا در باز کردن پورتال فعالسازی.");
          }
        });

        document.getElementById("ppOpenViewerBtn").addEventListener("click", () => {
          try {
            const viewerUrl = new URL("/pack-viewer", buildPortalOrigin());
            viewerUrl.searchParams.set("licenseId", ENVELOPE.licenseId);
            window.open(viewerUrl.toString(), "_blank", "noopener");
          } catch (err) {
            showErr(err && err.message ? err.message : "خطا در باز کردن نمایشگر آفلاین آوانا.");
          }
        });
      }

      // Boot sequence: check IndexedDB first for passwordless offline unlock or pending recovery
      if (!window.crypto || !window.crypto.subtle) {
        mainEl.innerHTML = "<div class='card' style='border-color:var(--avana-error-border);background:var(--avana-error-bg);color:var(--avana-error);'>مرورگر یا بستر فعلی از Web Crypto API پشتیبانی نمی‌کند. لطفاً از نسخه جدید Chrome، Firefox، Edge یا Safari استفاده کنید.</div>";
        return;
      }

      getDeviceRecord(ENVELOPE.licenseId)
        .then((rec) => {
          if (rec && rec.status === "active") {
            return tryOfflineUnlock(rec).catch(() => {
              renderActivationScreen("اطلاعات فعالسازی این دستگاه آسیب‌دیده یا معتبر نیست. در صورت پاک‌شدن حافظه مرورگر، از مسیر انتقال لایسنس در پنل آوانا استفاده کنید.", null);
            });
          }
          if (rec && (rec.status === "pending" || rec.status === "challenge_received" || rec.status === "activation_submitted" || rec.status === "failed")) {
            renderActivationScreen(null, rec);
            return;
          }
          renderActivationScreen(null, null);
        })
        .catch(() => {
          renderActivationScreen("امکان دسترسی به حافظه امن دستگاه (IndexedDB) وجود ندارد. لطفاً مطمئن شوید در حالت ناشناس (Incognito) نیستید و ذخیره‌سازی مرورگر فعال است.", null);
        });
    })();
  </script>`;
}
