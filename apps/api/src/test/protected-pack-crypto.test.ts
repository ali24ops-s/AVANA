/* eslint-disable no-secrets/no-secrets */
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decryptProtectedPackEnvelope,
  decryptServerShare,
  encryptProtectedPack,
  PROTECTED_PACK_FORMAT_VERSION,
  PROTECTED_PACK_PBKDF2_ITERATIONS,
  resolveServerEncryptionKey,
} from "../modules/generation/protected-pack-crypto.js";

const TEST_MASTER_KEY_HEX = randomBytes(32).toString("hex");

function flipLastBase64Char(b64: string): string {
  const buf = Buffer.from(b64, "base64");
  buf[buf.length - 1] = buf[buf.length - 1]! ^ 0xff;
  return buf.toString("base64");
}

describe("AVANA Protected Pack — Cryptographic Foundation", () => {
  it("generates unique random keys, salts, and independent IVs on every encryption", () => {
    const input = {
      plaintext: JSON.stringify({ title: "درس اول", content: "محتوای محرمانه آوانا" }),
      password: "StrongPassword!2026",
      packId: "doc-1-course-1",
      licenseId: "11111111-1111-4111-8111-111111111111",
      serverEncryptionKey: TEST_MASTER_KEY_HEX,
    };

    const a = encryptProtectedPack(input);
    const b = encryptProtectedPack(input);

    expect(a.envelope.salt).not.toBe(b.envelope.salt);
    expect(a.envelope.contentIv).not.toBe(b.envelope.contentIv);
    expect(a.envelope.cekIv).not.toBe(b.envelope.cekIv);
    expect(a.envelope.contentIv).not.toBe(a.envelope.cekIv);
    expect(a.serverShare.shareIv).not.toBe(b.serverShare.shareIv);
    expect(a.envelope.ciphertext).not.toBe(b.envelope.ciphertext);
    expect(a.envelope.encryptedCek).not.toBe(b.envelope.encryptedCek);
    expect(a.serverShare.encryptedServerShare).not.toBe(
      b.serverShare.encryptedServerShare,
    );
  });

  it("encrypts and decrypts payload successfully with matching password and server share", () => {
    const plaintext = JSON.stringify({
      title: "زیست‌شناسی سلولی",
      sections: ["lesson", "flashcards", "quiz"],
    });
    const password = "AvanaUserSecret#99";
    const packId = "doc-42-course-7";
    const licenseId = "22222222-2222-4222-8222-222222222222";

    const { envelope, serverShare } = encryptProtectedPack({
      plaintext,
      password,
      packId,
      licenseId,
      serverEncryptionKey: TEST_MASTER_KEY_HEX,
    });

    expect(envelope.formatVersion).toBe(PROTECTED_PACK_FORMAT_VERSION);
    expect(envelope.algorithms).toEqual({
      cipher: "AES-256-GCM",
      kdf: "PBKDF2-SHA256",
      kdfIterations: PROTECTED_PACK_PBKDF2_ITERATIONS,
      keyCombine: "HKDF-SHA256",
    });

    const unwrappedShare = decryptServerShare(
      serverShare,
      licenseId,
      packId,
      TEST_MASTER_KEY_HEX,
    );
    expect(unwrappedShare.length).toBe(32);

    const decrypted = decryptProtectedPackEnvelope(
      envelope,
      password,
      unwrappedShare,
    );
    expect(decrypted).toBe(plaintext);
  });

  it("rejects decryption with wrong password", () => {
    const { envelope, serverShare } = encryptProtectedPack({
      plaintext: "secret-educational-content",
      password: "CorrectPassword123",
      packId: "pack-1",
      licenseId: "lic-1",
      serverEncryptionKey: TEST_MASTER_KEY_HEX,
    });

    const sServer = decryptServerShare(
      serverShare,
      "lic-1",
      "pack-1",
      TEST_MASTER_KEY_HEX,
    );

    expect(() =>
      decryptProtectedPackEnvelope(envelope, "WrongPassword123", sServer),
    ).toThrow();
  });

  it("rejects tampering with ciphertext", () => {
    const { envelope, serverShare } = encryptProtectedPack({
      plaintext: "secret-educational-content",
      password: "CorrectPassword123",
      packId: "pack-2",
      licenseId: "lic-2",
      serverEncryptionKey: TEST_MASTER_KEY_HEX,
    });
    const sServer = decryptServerShare(
      serverShare,
      "lic-2",
      "pack-2",
      TEST_MASTER_KEY_HEX,
    );

    const tampered = {
      ...envelope,
      ciphertext: flipLastBase64Char(envelope.ciphertext),
    };

    expect(() =>
      decryptProtectedPackEnvelope(tampered, "CorrectPassword123", sServer),
    ).toThrow();
  });

  it("rejects tampering with authentication tags", () => {
    const { envelope, serverShare } = encryptProtectedPack({
      plaintext: "secret-educational-content",
      password: "CorrectPassword123",
      packId: "pack-3",
      licenseId: "lic-3",
      serverEncryptionKey: TEST_MASTER_KEY_HEX,
    });
    const sServer = decryptServerShare(
      serverShare,
      "lic-3",
      "pack-3",
      TEST_MASTER_KEY_HEX,
    );

    expect(() =>
      decryptProtectedPackEnvelope(
        { ...envelope, contentAuthTag: flipLastBase64Char(envelope.contentAuthTag) },
        "CorrectPassword123",
        sServer,
      ),
    ).toThrow();

    expect(() =>
      decryptProtectedPackEnvelope(
        { ...envelope, cekAuthTag: flipLastBase64Char(envelope.cekAuthTag) },
        "CorrectPassword123",
        sServer,
      ),
    ).toThrow();

    expect(() =>
      decryptServerShare(
        { ...serverShare, shareAuthTag: flipLastBase64Char(serverShare.shareAuthTag) },
        "lic-3",
        "pack-3",
        TEST_MASTER_KEY_HEX,
      ),
    ).toThrow();
  });

  it("rejects tampering with AAD metadata (packId, licenseId, or algorithms)", () => {
    const { envelope, serverShare } = encryptProtectedPack({
      plaintext: "secret-educational-content",
      password: "CorrectPassword123",
      packId: "pack-4",
      licenseId: "lic-4",
      serverEncryptionKey: TEST_MASTER_KEY_HEX,
    });
    const sServer = decryptServerShare(
      serverShare,
      "lic-4",
      "pack-4",
      TEST_MASTER_KEY_HEX,
    );

    expect(() =>
      decryptProtectedPackEnvelope(
        { ...envelope, licenseId: "lic-tampered" },
        "CorrectPassword123",
        sServer,
      ),
    ).toThrow();

    expect(() =>
      decryptProtectedPackEnvelope(
        {
          ...envelope,
          algorithms: { ...envelope.algorithms, kdfIterations: 1000 },
        },
        "CorrectPassword123",
        sServer,
      ),
    ).toThrow();
  });

  it("never includes plaintext content or password in encrypted output", () => {
    const secretMarker = "UNIQUE_PLAINTEXT_MARKER_987654";
    const password = "UniqueUserPassword!987";

    const { envelope, serverShare } = encryptProtectedPack({
      plaintext: JSON.stringify({ lesson: secretMarker }),
      password,
      packId: "pack-5",
      licenseId: "lic-5",
      serverEncryptionKey: TEST_MASTER_KEY_HEX,
    });

    const serialized = JSON.stringify({ envelope, serverShare });
    expect(serialized).not.toContain(secretMarker);
    expect(serialized).not.toContain(password);
  });

  it("fails closed when ENCRYPTION_KEY is missing or malformed", () => {
    const prev = process.env.ENCRYPTION_KEY;
    try {
      delete process.env.ENCRYPTION_KEY;
      expect(() => resolveServerEncryptionKey()).toThrow(/ENCRYPTION_KEY/);

      process.env.ENCRYPTION_KEY = "too-short";
      expect(() => resolveServerEncryptionKey()).toThrow(/ENCRYPTION_KEY/);

      expect(() =>
        encryptProtectedPack({
          plaintext: "hello",
          password: "ValidPassword123",
          packId: "pack-6",
          licenseId: "lic-6",
        }),
      ).toThrow(/ENCRYPTION_KEY/);
    } finally {
      if (prev === undefined) {
        delete process.env.ENCRYPTION_KEY;
      } else {
        process.env.ENCRYPTION_KEY = prev;
      }
    }
  });

  it("encrypts and decrypts passwordless Format v2 assigned packs, rejects first_claim on v2, and blocks v2->v1 downgrade", () => {
    const plaintext = JSON.stringify({ lesson: "V2_SECRET_CONTENT" });

    // first_claim MUST remain v1 with password (Protocol B)
    expect(() =>
      encryptProtectedPack({
        plaintext,
        packId: "pack-v2-invalid",
        licenseId: "lic-v2-invalid",
        claimMode: "first_claim",
        formatVersion: 2,
        serverEncryptionKey: TEST_MASTER_KEY_HEX,
      }),
    ).toThrow(/first_claim/);

    const { envelope, serverShare, claimVerifier } = encryptProtectedPack({
      plaintext,
      packId: "pack-v2-ok",
      licenseId: "lic-v2-ok",
      claimMode: "assigned",
      formatVersion: 2,
      serverEncryptionKey: TEST_MASTER_KEY_HEX,
    });

    expect(envelope.formatVersion).toBe(2);
    expect(envelope.algorithms.kdf).toBe("NONE");
    expect(envelope.algorithms.kdfIterations).toBe(0);
    expect(claimVerifier).toBeUndefined();
    expect(JSON.stringify({ envelope, serverShare })).not.toContain("V2_SECRET_CONTENT");

    const sServer = decryptServerShare(
      serverShare,
      "lic-v2-ok",
      "pack-v2-ok",
      TEST_MASTER_KEY_HEX,
    );

    expect(decryptProtectedPackEnvelope(envelope, undefined, sServer)).toBe(plaintext);

    // Wrong server share fails decryption
    expect(() =>
      decryptProtectedPackEnvelope(envelope, undefined, randomBytes(32)),
    ).toThrow();

    // Downgrading formatVersion 2 -> 1 fails AAD check
    expect(() =>
      decryptProtectedPackEnvelope(
        {
          ...envelope,
          formatVersion: 1,
          algorithms: { ...envelope.algorithms, kdf: "PBKDF2-SHA256", kdfIterations: 1000 },
          salt: randomBytes(16).toString("base64"),
        },
        "any-password",
        sServer,
      ),
    ).toThrow();
  });
});
