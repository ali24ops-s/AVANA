/**
 * Phase 2 Integration Test Suite:
 * Receipt Security, Ownership, Magic Bytes, Resubmission After Rejection,
 * Concurrency Protection, and Raw Payment Text Limit (3000 chars).
 */

import { describe, expect, it, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createApp } from "../server/createApp.js";
import { loadApiConfig } from "../config.js";
import { v1Routes } from "../routes/v1.js";
import {
  InMemorySessionStore,
  InMemoryUserStore,
} from "../modules/identity/test/in-memory-stores.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import { InMemoryCourseStore } from "../modules/courses/test/in-memory-stores.js";
import {
  InMemoryModuleStore,
  InMemoryLessonStore,
  InMemoryProgressStore,
} from "../modules/learning/test/in-memory-stores.js";
import {
  InMemoryCommerceStore,
  MockPaymentGateway,
} from "../modules/commerce/index.js";
import { LocalStorageProvider } from "../modules/storage/index.js";
import { InMemoryAuditStore } from "../observability/test/in-memory-stores.js";
import { AuditService } from "../observability/audit-service.js";
import { InMemoryAdminStore } from "../modules/admin/in-memory-stores.js";
import { asPaymentId, asProductId, asUserId, type UUID } from "@avana/domain";

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const VALID_WEBP = Buffer.concat([
  Buffer.from("RIFF", "ascii"),
  Buffer.from([0x10, 0x00, 0x00, 0x00]),
  Buffer.from("WEBP", "ascii"),
  Buffer.from("VP8 ", "ascii"),
]);

function makeTestConfig() {
  process.env.NODE_ENV = "test";
  process.env.AVANA_API_PORT = "0";
  return loadApiConfig();
}

function extractSessionToken(res: {
  cookies: Array<{ name: string; value: string }>;
}): string | undefined {
  return res.cookies.find((c) => c.name === "avana_session")?.value;
}

function buildMultipartBody(options: {
  filename: string;
  contentType: string;
  data: Buffer;
}): { body: Buffer; contentType: string } {
  const boundary = "----avana-phase2-receipt-boundary";
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${options.filename}"\r\nContent-Type: ${options.contentType}\r\n\r\n`,
    ),
    options.data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return {
    body,
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

describe("Phase 2: Receipt Security & Payment Resubmission Suite", () => {
  let config: ReturnType<typeof loadApiConfig>;
  let sessionStore: InMemorySessionStore;
  let userStore: InMemoryUserStore;
  let orgStore: InMemoryOrganizationStore;
  let courseStore: InMemoryCourseStore;
  let moduleStore: InMemoryModuleStore;
  let lessonStore: InMemoryLessonStore;
  let progressStore: InMemoryProgressStore;
  let commerceStore: InMemoryCommerceStore;
  let adminStore: InMemoryAdminStore;
  let paymentGateway: MockPaymentGateway;
  let storageProvider: LocalStorageProvider;
  let auditService: AuditService;
  let tmpDir: string;
  let phoneSeq = 700000;

  const productId = "99999999-9999-4999-8999-999999999999";

  beforeEach(async () => {
    config = makeTestConfig();
    sessionStore = new InMemorySessionStore();
    userStore = new InMemoryUserStore();
    orgStore = new InMemoryOrganizationStore();
    courseStore = new InMemoryCourseStore();
    moduleStore = new InMemoryModuleStore();
    lessonStore = new InMemoryLessonStore();
    progressStore = new InMemoryProgressStore();
    commerceStore = new InMemoryCommerceStore();
    adminStore = new InMemoryAdminStore(undefined, undefined, undefined, commerceStore);
    paymentGateway = new MockPaymentGateway();
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "avana-phase2-receipt-"));
    storageProvider = new LocalStorageProvider(tmpDir);
    auditService = new AuditService(new InMemoryAuditStore());

    const now = new Date().toISOString();
    await commerceStore.createProduct({
      id: asProductId(productId),
      code: "sub_phase2_test",
      type: "subscription",
      title: "اشتراک تست فاز دوم",
      description: "توضیح تست",
      price: 200_000,
      currency: "toman",
      targetType: "subscription",
      targetId: null,
      durationDays: 30,
      active: true,
      metadata: {},
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  async function buildTestApp() {
    const app = createApp({ config });
    await app.register(v1Routes, {
      config,
      sessionStore,
      userStore,
      organizationStore: orgStore,
      courseStore,
      moduleStore,
      lessonStore,
      progressStore,
      commerceStore,
      adminStore,
      paymentGateway,
      storageProvider,
      auditService,
    });
    await app.ready();
    return app;
  }

  async function registerUser(
    app: Awaited<ReturnType<typeof buildTestApp>>,
    email: string,
    role: "student" | "platform_admin" = "student",
  ) {
    phoneSeq += 1;
    const signupRes = await app.inject({
      method: "POST",
      url: "/v1/auth/register",
      payload: {
        email,
        password: "Password123!",
        name: "Phase2 User",
        phoneNumber: `0913${String(phoneSeq).padStart(7, "0")}`,
      },
    });
    const token = extractSessionToken(signupRes);
    const user = await userStore.findByEmail(email);
    if (role === "platform_admin" && user) {
      const storeMap = (userStore as unknown as {
        users?: Map<string, { globalRole?: string; role?: string }>;
      }).users;
      const record = storeMap?.get(user.id);
      if (record) {
        record.globalRole = "platform_admin";
        record.role = "platform_admin";
      }
    }
    return { token, userId: user?.id ?? "" };
  }

  async function uploadReceipt(
    app: Awaited<ReturnType<typeof buildTestApp>>,
    token: string | undefined,
    data: Buffer,
    contentType: string,
    filename = "receipt.jpg",
  ) {
    const mp = buildMultipartBody({ filename, contentType, data });
    return app.inject({
      method: "POST",
      url: "/v1/commerce/payments/receipt",
      headers: {
        "content-type": mp.contentType,
        ...(token ? { cookie: `avana_session=${token}` } : {}),
      },
      payload: mp.body,
    });
  }

  it("uploads valid JPEG/PNG/WebP with owner-scoped storage key", async () => {
    const app = await buildTestApp();
    const user = await registerUser(app, "valid-uploader@avana.ir");

    const jpgRes = await uploadReceipt(app, user.token, VALID_JPEG, "image/jpeg", "r.jpg");
    expect(jpgRes.statusCode).toBe(201);
    const jpgBody = JSON.parse(jpgRes.payload) as { storage_key: string; receipt_url: string };
    expect(jpgBody.storage_key.startsWith(`receipts/${user.userId.toLowerCase()}/`)).toBe(true);
    expect(jpgBody.storage_key.endsWith(".jpg")).toBe(true);

    const pngRes = await uploadReceipt(app, user.token, VALID_PNG, "image/png", "r.png");
    expect(pngRes.statusCode).toBe(201);
    expect(JSON.parse(pngRes.payload).storage_key.endsWith(".png")).toBe(true);

    const webpRes = await uploadReceipt(app, user.token, VALID_WEBP, "image/webp", "r.webp");
    expect(webpRes.statusCode).toBe(201);
    expect(JSON.parse(webpRes.payload).storage_key.endsWith(".webp")).toBe(true);
  });

  it("rejects spoofed MIME type and invalid magic bytes", async () => {
    const app = await buildTestApp();
    const user = await registerUser(app, "spoof@avana.ir");

    // Spoofed: PNG magic bytes declared as image/jpeg
    const spoofedRes = await uploadReceipt(app, user.token, VALID_PNG, "image/jpeg", "fake.jpg");
    expect(spoofedRes.statusCode).toBe(400);

    // Invalid magic bytes: plain text/HTML disguised as JPEG
    const invalidRes = await uploadReceipt(
      app,
      user.token,
      Buffer.from("<html><script>alert(1)</script></html>"),
      "image/jpeg",
      "xss.jpg",
    );
    expect(invalidRes.statusCode).toBe(400);
  });

  it("controls access to unattached receipt: owner=200, admin=200, otherUser=403", async () => {
    const app = await buildTestApp();
    const owner = await registerUser(app, "owner-unattached@avana.ir");
    const other = await registerUser(app, "other-unattached@avana.ir");
    const admin = await registerUser(app, "admin-unattached@avana.ir", "platform_admin");

    const uploadRes = await uploadReceipt(app, owner.token, VALID_JPEG, "image/jpeg");
    expect(uploadRes.statusCode).toBe(201);
    const { receipt_url } = JSON.parse(uploadRes.payload) as { receipt_url: string };

    const ownerGet = await app.inject({
      method: "GET",
      url: receipt_url,
      headers: { cookie: `avana_session=${owner.token}` },
    });
    expect(ownerGet.statusCode).toBe(200);

    const adminGet = await app.inject({
      method: "GET",
      url: receipt_url,
      headers: { cookie: `avana_session=${admin.token}` },
    });
    expect(adminGet.statusCode).toBe(200);

    const otherGet = await app.inject({
      method: "GET",
      url: receipt_url,
      headers: { cookie: `avana_session=${other.token}` },
    });
    expect(otherGet.statusCode).toBe(403);
  });

  it("blocks submitting payment with another user's receipt_url, external URL, or fake path", async () => {
    const app = await buildTestApp();
    const owner = await registerUser(app, "owner-submit@avana.ir");
    const attacker = await registerUser(app, "attacker-submit@avana.ir");

    const uploadRes = await uploadReceipt(app, owner.token, VALID_JPEG, "image/jpeg");
    const { receipt_url: ownersUrl } = JSON.parse(uploadRes.payload) as { receipt_url: string };

    // 1. Another user's receipt URL -> 403
    const stealRes = await app.inject({
      method: "POST",
      url: "/v1/commerce/payments/card-to-card",
      headers: { cookie: `avana_session=${attacker.token}` },
      payload: {
        product_id: productId,
        amount: 200_000,
        tracking_number: "TRK-STEAL-1",
        source_card_last4: "1234",
        receipt_url: ownersUrl,
      },
    });
    expect(stealRes.statusCode).toBe(403);

    // 2. External URL -> 400
    const externalRes = await app.inject({
      method: "POST",
      url: "/v1/commerce/payments/card-to-card",
      headers: { cookie: `avana_session=${attacker.token}` },
      payload: {
        product_id: productId,
        amount: 200_000,
        tracking_number: "TRK-EXT-1",
        source_card_last4: "1234",
        receipt_url: "https://evil.example/fake.jpg",
      },
    });
    expect(externalRes.statusCode).toBe(400);

    // 3. Fake / traversal path -> 400
    const traversalRes = await app.inject({
      method: "POST",
      url: "/v1/commerce/payments/card-to-card",
      headers: { cookie: `avana_session=${attacker.token}` },
      payload: {
        product_id: productId,
        amount: 200_000,
        tracking_number: "TRK-TRAV-1",
        source_card_last4: "1234",
        receipt_url: "/v1/commerce/receipts/receipts%2F..%2F..%2Fetc%2Fpasswd",
      },
    });
    expect(traversalRes.statusCode).toBe(400);
  });

  it("blocks reusing the same receipt_url across two payments", async () => {
    const app = await buildTestApp();
    const user = await registerUser(app, "reuse@avana.ir");

    const uploadRes = await uploadReceipt(app, user.token, VALID_JPEG, "image/jpeg");
    const { receipt_url } = JSON.parse(uploadRes.payload) as { receipt_url: string };

    const first = await app.inject({
      method: "POST",
      url: "/v1/commerce/payments/card-to-card",
      headers: { cookie: `avana_session=${user.token}` },
      payload: {
        product_id: productId,
        amount: 200_000,
        tracking_number: "TRK-REUSE-1",
        source_card_last4: "1111",
        receipt_url,
      },
    });
    expect(first.statusCode).toBe(201);
    const firstBody = JSON.parse(first.payload) as { paymentId: string };

    // Mark first payment rejected so user is allowed to submit another payment
    await commerceStore.updatePayment(asPaymentId(firstBody.paymentId as UUID), {
      status: "admin_rejected",
      rejectionReason: "تست رد",
    });

    const second = await app.inject({
      method: "POST",
      url: "/v1/commerce/payments/card-to-card",
      headers: { cookie: `avana_session=${user.token}` },
      payload: {
        product_id: productId,
        amount: 200_000,
        tracking_number: "TRK-REUSE-2",
        source_card_last4: "1111",
        receipt_url,
      },
    });
    expect(second.statusCode).toBe(409);
  });

  it("allows resubmission of same tracking number after admin_rejected while keeping rejected history", async () => {
    const app = await buildTestApp();
    const user = await registerUser(app, "resubmit@avana.ir");

    const first = await app.inject({
      method: "POST",
      url: "/v1/commerce/payments/card-to-card",
      headers: { cookie: `avana_session=${user.token}` },
      payload: {
        product_id: productId,
        amount: 200_000,
        tracking_number: "TRK-RESUBMIT-99",
        source_card_last4: "2222",
      },
    });
    expect(first.statusCode).toBe(201);
    const firstData = JSON.parse(first.payload) as { paymentId: string };

    // Admin rejects the first payment
    await commerceStore.updatePayment(asPaymentId(firstData.paymentId as UUID), {
      status: "admin_rejected",
      rejectionReason: "مبلغ اشتباه بود",
    });

    // User resubmits the SAME tracking number with corrected details
    const second = await app.inject({
      method: "POST",
      url: "/v1/commerce/payments/card-to-card",
      headers: { cookie: `avana_session=${user.token}` },
      payload: {
        product_id: productId,
        amount: 200_000,
        tracking_number: "TRK-RESUBMIT-99",
        source_card_last4: "2222",
      },
    });
    expect(second.statusCode).toBe(201);
    const secondData = JSON.parse(second.payload) as { paymentId: string };
    expect(secondData.paymentId).not.toBe(firstData.paymentId);

    // Rejected history row is preserved alongside the new pending_admin_review row
    const oldPayment = await commerceStore.findPaymentById(asPaymentId(firstData.paymentId as UUID));
    const newPayment = await commerceStore.findPaymentById(asPaymentId(secondData.paymentId as UUID));
    expect(oldPayment?.status).toBe("admin_rejected");
    expect(oldPayment?.rejectionReason).toBe("مبلغ اشتباه بود");
    expect(newPayment?.status).toBe("pending_admin_review");
    expect(newPayment?.idempotencyKey).toBe("pay_c2c_TRK-RESUBMIT-99:retry:2");
  });

  it("blocks resubmitting tracking number of an admin_approved payment", async () => {
    const app = await buildTestApp();
    const user1 = await registerUser(app, "approved1@avana.ir");
    const user2 = await registerUser(app, "approved2@avana.ir");

    const first = await app.inject({
      method: "POST",
      url: "/v1/commerce/payments/card-to-card",
      headers: { cookie: `avana_session=${user1.token}` },
      payload: {
        product_id: productId,
        amount: 200_000,
        tracking_number: "TRK-APPROVED-77",
        source_card_last4: "3333",
      },
    });
    expect(first.statusCode).toBe(201);
    const { paymentId } = JSON.parse(first.payload) as { paymentId: string };

    await commerceStore.updatePayment(asPaymentId(paymentId as UUID), {
      status: "admin_approved",
    });

    const dup = await app.inject({
      method: "POST",
      url: "/v1/commerce/payments/card-to-card",
      headers: { cookie: `avana_session=${user2.token}` },
      payload: {
        product_id: productId,
        amount: 200_000,
        tracking_number: "TRK-APPROVED-77",
        source_card_last4: "3333",
      },
    });
    expect(dup.statusCode).toBe(409);
  });

  it("prevents concurrent duplicate submissions with the same tracking number", async () => {
    const app = await buildTestApp();
    const user1 = await registerUser(app, "race-c2c-1@avana.ir");
    const user2 = await registerUser(app, "race-c2c-2@avana.ir");

    const [r1, r2] = await Promise.all([
      app.inject({
        method: "POST",
        url: "/v1/commerce/payments/card-to-card",
        headers: { cookie: `avana_session=${user1.token}` },
        payload: {
          product_id: productId,
          amount: 200_000,
          tracking_number: "TRK-CONCURRENT-55",
          source_card_last4: "4444",
        },
      }),
      app.inject({
        method: "POST",
        url: "/v1/commerce/payments/card-to-card",
        headers: { cookie: `avana_session=${user2.token}` },
        payload: {
          product_id: productId,
          amount: 200_000,
          tracking_number: "TRK-CONCURRENT-55",
          source_card_last4: "4444",
        },
      }),
    ]);

    const codes = [r1.statusCode, r2.statusCode].sort();
    expect(codes).toEqual([201, 409]);
  });

  it("rejects raw_payment_text exceeding 3000 characters in both extract and submit endpoints", async () => {
    const app = await buildTestApp();
    const user = await registerUser(app, "longtext@avana.ir");
    const tooLong = `شماره پیگیری: 123456 ${"آ".repeat(3005)}`;

    const extractRes = await app.inject({
      method: "POST",
      url: "/v1/commerce/card-to-card/extract",
      headers: { cookie: `avana_session=${user.token}` },
      payload: { text: tooLong },
    });
    expect(extractRes.statusCode).toBe(400);

    const submitRes = await app.inject({
      method: "POST",
      url: "/v1/commerce/payments/card-to-card",
      headers: { cookie: `avana_session=${user.token}` },
      payload: {
        product_id: productId,
        amount: 200_000,
        tracking_number: "TRK-LONG-1",
        source_card_last4: "5555",
        raw_payment_text: tooLong,
      },
    });
    expect(submitRes.statusCode).toBe(400);
  });
});
