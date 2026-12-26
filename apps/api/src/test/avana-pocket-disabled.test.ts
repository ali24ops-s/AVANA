import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asOrganizationId, type OrgMembershipId, type UserId } from "@avana/domain";
import { loadApiConfig } from "../config.js";
import { createApp } from "../server/createApp.js";
import { SessionService } from "../modules/identity/session-service.js";
import {
  InMemorySessionStore,
  InMemoryUserStore,
} from "../modules/identity/test/in-memory-stores.js";
import { InMemoryOrganizationStore } from "../modules/organizations/test/in-memory-stores.js";
import { v1Routes } from "../routes/v1.js";
import type {
  AssertionConsumptionService,
  AssertionPublishingService,
  AssertionReviewService,
  AssertionVerificationService,
  PocketAdminService,
  PocketSearchService,
  ReviewerService,
  SafetyOverrideService,
} from "../modules/pocket/index.js";

describe("AVANA Pocket Temporary Disable (Backend Security)", () => {
  let sessionStore: InMemorySessionStore;
  let userStore: InMemoryUserStore;
  let orgStore: InMemoryOrganizationStore;

  let studentAuth: string;
  let teacherAuth: string;
  let adminAuth: string;
  let superAdminAuth: string;

  const sampleId = randomUUID();
  const conflictId = randomUUID();

  let mockGetDashboardSummary: ReturnType<typeof vi.fn>;
  let mockSearch: ReturnType<typeof vi.fn>;
  let mockGetMyReviewerStatus: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    delete process.env.FEATURE_AVANA_POCKET;

    sessionStore = new InMemorySessionStore();
    userStore = new InMemoryUserStore();
    orgStore = new InMemoryOrganizationStore();

    mockGetDashboardSummary = vi.fn().mockResolvedValue({ ok: true });
    mockSearch = vi.fn().mockResolvedValue({ items: [], total: 0 });
    mockGetMyReviewerStatus = vi.fn().mockResolvedValue({ isActiveReviewer: false });

    const now = new Date().toISOString();
    const orgId = asOrganizationId(randomUUID());

    const student = await userStore.createUserWithPassword({
      email: "student@avana.ir",
      name: "Student",
      passwordHash: "hash",
    });
    const teacher = await userStore.createUserWithPassword({
      email: "teacher@avana.ir",
      name: "Teacher",
      passwordHash: "hash",
    });
    const admin = await userStore.createUserWithPassword({
      email: "admin@avana.ir",
      name: "Admin",
      passwordHash: "hash",
      globalRole: "platform_admin",
    });
    const superAdmin = await userStore.createUserWithPassword({
      email: "super@avana.ir",
      name: "Super Admin",
      passwordHash: "hash",
      globalRole: "super_admin",
    });

    await orgStore.createWithAdminMembership({
      organization: {
        id: orgId,
        name: "Org",
        slug: `org-${orgId.slice(0, 8)}`,
        status: "active",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      membership: {
        id: randomUUID() as OrgMembershipId,
        organizationId: orgId,
        userId: admin.id,
        role: "organization_admin",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      auditEvents: [],
    });
    await orgStore.addMembership({
      id: randomUUID() as OrgMembershipId,
      organizationId: orgId,
      userId: teacher.id,
      role: "teacher",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    await orgStore.addMembership({
      id: randomUUID() as OrgMembershipId,
      organizationId: orgId,
      userId: student.id,
      role: "student",
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });

    const config = loadApiConfig({
      NODE_ENV: "test",
      PORT: "0",
      DATABASE_URL: "postgres://unused:unused@localhost:5432/unused",
      SESSION_SECRET: "test-session-secret-that-is-at-least-32-chars",
      CORS_ORIGIN: "http://localhost:5173",
    });
    const sessionService = new SessionService(sessionStore, config.session);
    const makeAuth = async (userId: UserId) => {
      const s = await sessionService.createSession(userId);
      return `Bearer ${s.sessionToken}`;
    };

    studentAuth = await makeAuth(student.id);
    teacherAuth = await makeAuth(teacher.id);
    adminAuth = await makeAuth(admin.id);
    superAdminAuth = await makeAuth(superAdmin.id);
  });

  function createStubServices() {
    const anyFn = () => vi.fn().mockResolvedValue({ ok: true });
    return {
      pocketReviewerService: {
        grantCredential: anyFn(),
        suspendCredential: anyFn(),
        revokeCredential: anyFn(),
        reactivateCredential: anyFn(),
        listCredentialEvents: anyFn(),
        getActiveCredentialForUser: mockGetMyReviewerStatus,
        listCredentials: anyFn(),
        getCredentialById: anyFn(),
      } as unknown as ReviewerService,
      pocketAssertionReviewService: {
        submitForReview: anyFn(),
        recordReviewDecision: anyFn(),
        withdrawFromReview: anyFn(),
        getAssertionHistory: anyFn(),
      } as unknown as AssertionReviewService,
      pocketAssertionVerificationService: {
        verifyAssertion: anyFn(),
        rejectVerification: anyFn(),
        reportConflict: anyFn(),
        resolveConflict: anyFn(),
        getAssertionVerifications: anyFn(),
      } as unknown as AssertionVerificationService,
      pocketAssertionPublishingService: {
        publishAssertion: anyFn(),
      } as unknown as AssertionPublishingService,
      pocketAssertionConsumptionService: {
        getPublishedAssertions: anyFn(),
        getEntityVersion: anyFn(),
        getPublishedAssertionById: anyFn(),
        getAggregateMetadata: anyFn(),
        getClinicalProfile: anyFn(),
      } as unknown as AssertionConsumptionService,
      pocketSearchService: {
        search: mockSearch,
        getSuggestions: anyFn(),
        getDiscovery: anyFn(),
        getRelatedEntities: anyFn(),
      } as unknown as PocketSearchService,
      pocketSafetyOverrideService: {
        activateOverride: anyFn(),
        clearOverride: anyFn(),
        listOverrides: anyFn(),
        getOverrideById: anyFn(),
      } as unknown as SafetyOverrideService,
      pocketAdminService: {
        getDashboardSummary: mockGetDashboardSummary,
        listAssertions: anyFn(),
        getAssertionDetail: anyFn(),
        listReviewerAssertions: anyFn(),
        getReviewerAssertionDetail: anyFn(),
      } as unknown as PocketAdminService,
    };
  }

  async function buildApp(envOverrides: Record<string, string> = {}) {
    const config = loadApiConfig({
      NODE_ENV: "test",
      PORT: "0",
      DATABASE_URL: "postgres://unused:unused@localhost:5432/unused",
      SESSION_SECRET: "test-session-secret-that-is-at-least-32-chars",
      CORS_ORIGIN: "http://localhost:5173",
      ...envOverrides,
    });
    const app = await createApp({ config, logger: false });
    await app.register(v1Routes, {
      config,
      sessionStore,
      userStore,
      organizationStore: orgStore,
      ...createStubServices(),
    });
    await app.ready();
    return app;
  }

  it("defaults features.avanaPocketEnabled to false and enables only when FEATURE_AVANA_POCKET=true", () => {
    expect(loadApiConfig({ NODE_ENV: "production" }).features?.avanaPocketEnabled).toBe(false);
    expect(
      loadApiConfig({ NODE_ENV: "production", FEATURE_AVANA_POCKET: "false" }).features
        ?.avanaPocketEnabled,
    ).toBe(false);
    expect(
      loadApiConfig({ NODE_ENV: "production", FEATURE_AVANA_POCKET: "true" }).features
        ?.avanaPocketEnabled,
    ).toBe(true);
  });

  it("blocks ALL 36 Pocket API endpoints for anon, student, teacher, platform_admin, and super_admin", async () => {
    const app = await buildApp();
    try {
      const endpoints: Array<{ method: "GET" | "POST"; url: string }> = [
        // Consumption (5)
        { method: "GET", url: `/v1/pocket/aggregates/drug/${sampleId}/assertions` },
        { method: "GET", url: `/v1/pocket/aggregates/drug/${sampleId}/version` },
        { method: "GET", url: `/v1/pocket/assertions/${sampleId}` },
        { method: "GET", url: `/v1/pocket/aggregates/drug/${sampleId}/metadata` },
        { method: "GET", url: `/v1/pocket/aggregates/drug/${sampleId}/clinical-profile` },
        // Publishing (1)
        { method: "POST", url: `/v1/pocket/assertions/${sampleId}/publish` },
        // Review (4)
        { method: "POST", url: `/v1/pocket/assertions/${sampleId}/submit-review` },
        { method: "POST", url: `/v1/pocket/assertions/${sampleId}/review-decision` },
        { method: "POST", url: `/v1/pocket/assertions/${sampleId}/withdraw-review` },
        { method: "GET", url: `/v1/pocket/assertions/${sampleId}/history` },
        // Verification (5)
        { method: "POST", url: `/v1/pocket/assertions/${sampleId}/verify` },
        { method: "POST", url: `/v1/pocket/assertions/${sampleId}/reject-verification` },
        { method: "POST", url: `/v1/pocket/assertions/conflicts` },
        { method: "POST", url: `/v1/pocket/assertions/conflicts/${conflictId}/resolve` },
        { method: "GET", url: `/v1/pocket/assertions/${sampleId}/verifications` },
        // Admin & Reviewer Workbench (5)
        { method: "GET", url: `/v1/pocket/admin/summary` },
        { method: "GET", url: `/v1/pocket/admin/assertions` },
        { method: "GET", url: `/v1/pocket/admin/assertions/${sampleId}` },
        { method: "GET", url: `/v1/pocket/reviewer/assertions` },
        { method: "GET", url: `/v1/pocket/reviewer/assertions/${sampleId}` },
        // Search & Discovery (4)
        { method: "GET", url: `/v1/pocket/search?q=aspirin` },
        { method: "GET", url: `/v1/pocket/search/suggestions?q=asp` },
        { method: "GET", url: `/v1/pocket/discovery` },
        { method: "GET", url: `/v1/pocket/aggregates/drug/${sampleId}/related` },
        // Reviewer Governance (8)
        { method: "POST", url: `/v1/pocket/reviewers/credentials` },
        { method: "POST", url: `/v1/pocket/reviewers/credentials/${sampleId}/suspend` },
        { method: "POST", url: `/v1/pocket/reviewers/credentials/${sampleId}/revoke` },
        { method: "POST", url: `/v1/pocket/reviewers/credentials/${sampleId}/reactivate` },
        { method: "GET", url: `/v1/pocket/reviewers/credentials/${sampleId}/events` },
        { method: "GET", url: `/v1/pocket/reviewers/me` },
        { method: "GET", url: `/v1/pocket/reviewers/credentials` },
        { method: "GET", url: `/v1/pocket/reviewers/credentials/${sampleId}` },
        // Safety Override (4)
        { method: "POST", url: `/v1/pocket/safety-overrides` },
        { method: "POST", url: `/v1/pocket/safety-overrides/${sampleId}/clear` },
        { method: "GET", url: `/v1/pocket/safety-overrides` },
        { method: "GET", url: `/v1/pocket/safety-overrides/${sampleId}` },
      ];

      expect(endpoints).toHaveLength(36);

      const callers = [
        { label: "anon", headers: {} as Record<string, string> },
        { label: "student", headers: { authorization: studentAuth } },
        { label: "teacher", headers: { authorization: teacherAuth } },
        { label: "platform_admin", headers: { authorization: adminAuth } },
        { label: "super_admin", headers: { authorization: superAdminAuth } },
      ];

      for (const ep of endpoints) {
        for (const caller of callers) {
          const res = await app.inject({
            method: ep.method,
            url: ep.url,
            headers: caller.headers,
            ...(ep.method === "POST" ? { payload: {} } : {}),
          });
          expect(
            res.statusCode,
            `${caller.label} ${ep.method} ${ep.url} should be 404`,
          ).toBe(404);
        }
      }

      // Confirm no underlying service handler was invoked
      expect(mockGetDashboardSummary).not.toHaveBeenCalled();
      expect(mockSearch).not.toHaveBeenCalled();
      expect(mockGetMyReviewerStatus).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("keeps independent AVANA endpoints healthy while Pocket is disabled", async () => {
    const app = await buildApp();
    try {
      const healthRes = await app.inject({ method: "GET", url: "/v1/health" });
      expect(healthRes.statusCode).toBe(200);

      const patternsRes = await app.inject({
        method: "GET",
        url: "/v1/question-patterns",
        headers: { authorization: studentAuth },
      });
      expect(patternsRes.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("re-enables Pocket APIs cleanly when FEATURE_AVANA_POCKET=true", async () => {
    const app = await buildApp({ FEATURE_AVANA_POCKET: "true" });
    try {
      const adminSummary = await app.inject({
        method: "GET",
        url: "/v1/pocket/admin/summary",
        headers: { authorization: adminAuth },
      });
      expect(adminSummary.statusCode).toBe(200);
      expect(mockGetDashboardSummary).toHaveBeenCalledTimes(1);

      const searchRes = await app.inject({
        method: "GET",
        url: "/v1/pocket/search?q=aspirin",
        headers: { authorization: studentAuth },
      });
      expect(searchRes.statusCode).toBe(200);
      expect(mockSearch).toHaveBeenCalledTimes(1);

      const reviewerRes = await app.inject({
        method: "GET",
        url: "/v1/pocket/reviewers/me",
        headers: { authorization: teacherAuth },
      });
      expect(reviewerRes.statusCode).toBe(200);
      expect(mockGetMyReviewerStatus).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });
});
