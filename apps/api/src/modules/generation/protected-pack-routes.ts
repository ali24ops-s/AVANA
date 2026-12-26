import type { FastifyPluginAsync } from "fastify";
import {
  asDocumentId,
  asOrganizationId,
  DomainError,
  type Actor,
  type Role,
} from "@avana/domain";
import {
  makeAuthMiddleware,
  type AuthMiddlewareDeps,
} from "../../http/authMiddleware.js";
import type { OrganizationStore } from "../organizations/organization-store.js";
import type { ProtectedPackChallengeStore } from "./protected-pack-challenge-store.js";
import { ProtectedPackLicenseService } from "./protected-pack-license-service.js";
import type {
  ProtectedPackClaimMode,
  ProtectedPackLicenseEntity,
  ProtectedPackLicenseStatus,
  ProtectedPackLicenseStore,
} from "./protected-pack-license-store.js";

export interface ProtectedPackRouteOptions {
  sessionService: AuthMiddlewareDeps["sessionService"];
  userStore: AuthMiddlewareDeps["userStore"];
  organizationStore?: OrganizationStore;
  licenseStore: ProtectedPackLicenseStore;
  challengeStore: ProtectedPackChallengeStore;
  serverEncryptionKey?: string | Buffer;
}

function getActor(request: unknown): Actor {
  const req = request as {
    user?: {
      userId: string;
      role: string;
      globalRole?: string | null;
    };
  };
  if (!req.user) {
    throw new DomainError("unauthorized", "احراز هویت الزامی است.");
  }
  return {
    userId: req.user.userId as Actor["userId"],
    role: req.user.role as Actor["role"],
    globalRole: (req.user.globalRole as Role) ?? null,
  };
}

function getClientMeta(request: unknown): {
  ipAddress: string | null;
  userAgent: string | null;
} {
  const req = request as {
    ip?: string;
    headers?: Record<string, string | string[] | undefined>;
  };
  const rawUa = req.headers?.["user-agent"];
  const userAgent = Array.isArray(rawUa) ? rawUa[0] ?? null : rawUa ?? null;
  return {
    ipAddress: req.ip ?? null,
    userAgent,
  };
}

/**
 * Strips encryptedServerShare, shareIv, shareAuthTag, and claim verifier secrets from HTTP responses.
 */
function toPublicLicenseView(license: ProtectedPackLicenseEntity) {
  return {
    id: license.id,
    organizationId: license.organizationId,
    documentId: license.documentId,
    courseId: license.courseId,
    ownerUserId: license.ownerUserId,
    claimMode: license.claimMode,
    claimedAt: license.claimedAt,
    packSchemaVersion: license.packSchemaVersion,
    packId: license.packId,
    status: license.status,
    licenseGeneration: license.licenseGeneration,
    transferCount: license.transferCount,
    failedActivationAttempts: license.failedActivationAttempts,
    lockedUntil: license.lockedUntil,
    createdAt: license.createdAt,
    revokedAt: license.revokedAt,
    revokedBy: license.revokedBy,
    revocationReason: license.revocationReason,
  };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertValidUuidParam(value: string | undefined, label: string): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || !UUID_RE.test(trimmed)) {
    throw new DomainError("bad_request", `شناسه ${label} نامعتبر است.`);
  }
  return trimmed;
}

export const protectedPackRoutes: FastifyPluginAsync<
  ProtectedPackRouteOptions
> = async (app, opts) => {
  app.addHook("onSend", async (_request, reply, payload) => {
    reply.header(
      "Cache-Control",
      "private, no-cache, no-store, must-revalidate",
    );
    reply.header("Pragma", "no-cache");
    return payload;
  });

  const { requireAuth } = makeAuthMiddleware({
    sessionService: opts.sessionService,
    userStore: opts.userStore,
  });

  const licenseService = new ProtectedPackLicenseService({
    licenseStore: opts.licenseStore,
    challengeStore: opts.challengeStore,
    orgStore: opts.organizationStore,
    serverEncryptionKey: opts.serverEncryptionKey,
  });

  // 1. POST /v1/protected-packs/licenses/:licenseId/challenge
  app.post(
    "/v1/protected-packs/licenses/:licenseId/challenge",
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    },
    async (request) => {
      const req = request as {
        params: { licenseId: string };
        body?: { publicKeySign?: unknown; publicKeyWrap?: unknown };
      };
      const actor = getActor(request);
      const { ipAddress, userAgent } = getClientMeta(request);
      const licenseId = assertValidUuidParam(req.params.licenseId, "لایسنس");

      const publicKeySign =
        typeof req.body?.publicKeySign === "string"
          ? req.body.publicKeySign
          : "";
      const publicKeyWrap =
        typeof req.body?.publicKeyWrap === "string"
          ? req.body.publicKeyWrap
          : "";

      return licenseService.createActivationChallenge({
        actor,
        licenseId,
        publicKeySign,
        publicKeyWrap,
        ipAddress,
        userAgent,
      });
    },
  );

  // 2. POST /v1/protected-packs/licenses/:licenseId/activate
  app.post(
    "/v1/protected-packs/licenses/:licenseId/activate",
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 15, timeWindow: "1 minute" } },
    },
    async (request) => {
      const req = request as {
        params: { licenseId: string };
        body?: {
          publicKeySign?: unknown;
          publicKeyWrap?: unknown;
          challenge?: unknown;
          challengeSignature?: unknown;
          claimProof?: unknown;
          deviceLabel?: unknown;
        };
      };
      const actor = getActor(request);
      const { ipAddress, userAgent } = getClientMeta(request);
      const licenseId = assertValidUuidParam(req.params.licenseId, "لایسنس");

      return licenseService.activateWithChallenge({
        actor,
        licenseId,
        publicKeySign:
          typeof req.body?.publicKeySign === "string"
            ? req.body.publicKeySign
            : "",
        publicKeyWrap:
          typeof req.body?.publicKeyWrap === "string"
            ? req.body.publicKeyWrap
            : "",
        challenge:
          typeof req.body?.challenge === "string" ? req.body.challenge : "",
        challengeSignature:
          typeof req.body?.challengeSignature === "string"
            ? req.body.challengeSignature
            : "",
        claimProof:
          typeof req.body?.claimProof === "string"
            ? req.body.claimProof
            : undefined,
        deviceLabel:
          typeof req.body?.deviceLabel === "string"
            ? req.body.deviceLabel.slice(0, 255)
            : null,
        ipAddress,
        userAgent,
      });
    },
  );

  // 3. GET /v1/organizations/:organizationId/protected-packs/licenses/:licenseId
  app.get(
    "/v1/organizations/:organizationId/protected-packs/licenses/:licenseId",
    { preHandler: [requireAuth] },
    async (request) => {
      const req = request as {
        params: { organizationId: string; licenseId: string };
      };
      const actor = getActor(request);
      const organizationId = asOrganizationId(
        assertValidUuidParam(req.params.organizationId, "سازمان"),
      );
      const licenseId = assertValidUuidParam(req.params.licenseId, "لایسنس");

      const result = await licenseService.getLicenseStatus(
        actor,
        organizationId,
        licenseId,
      );

      return {
        license: toPublicLicenseView(result.license),
        activeDevice: result.activeDevice
          ? {
              id: result.activeDevice.id,
              deviceLabel: result.activeDevice.deviceLabel,
              status: result.activeDevice.status,
              activatedAt: result.activeDevice.activatedAt,
              lastVerifiedAt: result.activeDevice.lastVerifiedAt,
            }
          : null,
      };
    },
  );

  // 4. POST /v1/organizations/:organizationId/protected-packs/licenses/:licenseId/deactivate
  app.post(
    "/v1/organizations/:organizationId/protected-packs/licenses/:licenseId/deactivate",
    { preHandler: [requireAuth] },
    async (request) => {
      const req = request as {
        params: { organizationId: string; licenseId: string };
        body?: { reason?: unknown };
      };
      const actor = getActor(request);
      const organizationId = asOrganizationId(
        assertValidUuidParam(req.params.organizationId, "سازمان"),
      );
      const licenseId = assertValidUuidParam(req.params.licenseId, "لایسنس");
      const { ipAddress, userAgent } = getClientMeta(request);
      const reason =
        typeof req.body?.reason === "string" && req.body.reason.trim()
          ? req.body.reason.trim()
          : "admin_deactivation";

      const result = await licenseService.deactivateDevice({
        actor,
        organizationId,
        licenseId,
        reason,
        ipAddress,
        userAgent,
      });

      return {
        license: toPublicLicenseView(result.license),
        deactivatedDevice: result.deactivatedDevice
          ? {
              id: result.deactivatedDevice.id,
              status: result.deactivatedDevice.status,
              revokedAt: result.deactivatedDevice.revokedAt,
            }
          : null,
      };
    },
  );

  // 5. POST /v1/organizations/:organizationId/protected-packs/licenses/:licenseId/transfer
  app.post(
    "/v1/organizations/:organizationId/protected-packs/licenses/:licenseId/transfer",
    { preHandler: [requireAuth] },
    async (request) => {
      const req = request as {
        params: { organizationId: string; licenseId: string };
        body?: { reason?: unknown; adminOverride?: unknown };
      };
      const actor = getActor(request);
      const organizationId = asOrganizationId(
        assertValidUuidParam(req.params.organizationId, "سازمان"),
      );
      const licenseId = assertValidUuidParam(req.params.licenseId, "لایسنس");
      const { ipAddress, userAgent } = getClientMeta(request);
      const reason =
        typeof req.body?.reason === "string" && req.body.reason.trim()
          ? req.body.reason.trim()
          : "license_transfer";

      const result = await licenseService.transferLicense({
        actor,
        organizationId,
        licenseId,
        reason,
        adminOverride: req.body?.adminOverride === true,
        ipAddress,
        userAgent,
      });

      return {
        license: toPublicLicenseView(result.license),
        revokedDevice: result.revokedDevice
          ? {
              id: result.revokedDevice.id,
              status: result.revokedDevice.status,
              revokedAt: result.revokedDevice.revokedAt,
            }
          : null,
      };
    },
  );

  // 6. GET /v1/organizations/:organizationId/protected-packs/licenses/:licenseId/events
  app.get(
    "/v1/organizations/:organizationId/protected-packs/licenses/:licenseId/events",
    { preHandler: [requireAuth] },
    async (request) => {
      const req = request as {
        params: { organizationId: string; licenseId: string };
      };
      const actor = getActor(request);
      const organizationId = asOrganizationId(
        assertValidUuidParam(req.params.organizationId, "سازمان"),
      );
      const licenseId = assertValidUuidParam(req.params.licenseId, "لایسنس");

      const events = await licenseService.listActivationEvents(
        actor,
        organizationId,
        licenseId,
      );

      return { events };
    },
  );

  // 7. GET /v1/protected-packs/my-licenses (Self-service user view)
  app.get(
    "/v1/protected-packs/my-licenses",
    { preHandler: [requireAuth] },
    async (request) => {
      const actor = getActor(request);
      const items = await licenseService.listMyLicenses(actor);
      return {
        licenses: items.map((item) => ({
          ...toPublicLicenseView(item.license),
          activeDevice: item.activeDevice
            ? {
                id: item.activeDevice.id,
                deviceLabel: item.activeDevice.deviceLabel,
                status: item.activeDevice.status,
                activatedAt: item.activeDevice.activatedAt,
                lastVerifiedAt: item.activeDevice.lastVerifiedAt,
              }
            : null,
          transfersUsed: item.transfersUsed,
          transfersRemaining: item.transfersRemaining,
        })),
      };
    },
  );

  // 8. POST /v1/protected-packs/licenses/:licenseId/transfer (Self-service owner transfer)
  app.post(
    "/v1/protected-packs/licenses/:licenseId/transfer",
    {
      preHandler: [requireAuth],
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (request) => {
      const req = request as {
        params: { licenseId: string };
        body?: { reason?: unknown };
      };
      const actor = getActor(request);
      const { ipAddress, userAgent } = getClientMeta(request);
      const licenseId = assertValidUuidParam(req.params.licenseId, "لایسنس");
      const reason =
        typeof req.body?.reason === "string" && req.body.reason.trim()
          ? req.body.reason.trim()
          : "self_service_transfer";

      const result = await licenseService.transferOwnLicense({
        actor,
        licenseId,
        reason,
        ipAddress,
        userAgent,
      });

      return {
        license: toPublicLicenseView(result.license),
        revokedDevice: result.revokedDevice
          ? {
              id: result.revokedDevice.id,
              status: result.revokedDevice.status,
              revokedAt: result.revokedDevice.revokedAt,
            }
          : null,
      };
    },
  );

  // 9. POST /v1/organizations/:organizationId/protected-packs/licenses/:licenseId/revoke
  app.post(
    "/v1/organizations/:organizationId/protected-packs/licenses/:licenseId/revoke",
    { preHandler: [requireAuth] },
    async (request) => {
      const req = request as {
        params: { organizationId: string; licenseId: string };
        body?: { reason?: unknown };
      };
      const actor = getActor(request);
      const organizationId = asOrganizationId(
        assertValidUuidParam(req.params.organizationId, "سازمان"),
      );
      const licenseId = assertValidUuidParam(req.params.licenseId, "لایسنس");
      const { ipAddress, userAgent } = getClientMeta(request);
      const reason =
        typeof req.body?.reason === "string" && req.body.reason.trim()
          ? req.body.reason.trim()
          : "admin_revocation";

      const revoked = await licenseService.revokeLicense({
        actor,
        organizationId,
        licenseId,
        reason,
        ipAddress,
        userAgent,
      });

      return { license: toPublicLicenseView(revoked) };
    },
  );

  // 10. GET /v1/organizations/:organizationId/protected-packs/licenses (Admin list)
  app.get(
    "/v1/organizations/:organizationId/protected-packs/licenses",
    { preHandler: [requireAuth] },
    async (request) => {
      const req = request as {
        params: { organizationId: string };
        query?: {
          documentId?: string;
          status?: string;
          claimMode?: string;
        };
      };
      const actor = getActor(request);
      const organizationId = asOrganizationId(
        assertValidUuidParam(req.params.organizationId, "سازمان"),
      );
      const statusRaw = req.query?.status;
      const status: ProtectedPackLicenseStatus | undefined =
        statusRaw === "active" ||
        statusRaw === "suspended" ||
        statusRaw === "revoked"
          ? statusRaw
          : undefined;
      const claimModeRaw = req.query?.claimMode;
      const claimMode: ProtectedPackClaimMode | undefined =
        claimModeRaw === "assigned" || claimModeRaw === "first_claim"
          ? claimModeRaw
          : undefined;

      const rawDocumentId =
        typeof req.query?.documentId === "string"
          ? req.query.documentId.trim()
          : "";
      const documentId = rawDocumentId
        ? asDocumentId(assertValidUuidParam(rawDocumentId, "سند"))
        : undefined;

      const items = await licenseService.listOrganizationLicenses(
        actor,
        organizationId,
        {
          documentId,
          status,
          claimMode,
        },
      );

      return {
        licenses: items.map((item) => ({
          ...toPublicLicenseView(item.license),
          activeDevice: item.activeDevice
            ? {
                id: item.activeDevice.id,
                deviceLabel: item.activeDevice.deviceLabel,
                status: item.activeDevice.status,
                activatedAt: item.activeDevice.activatedAt,
                lastVerifiedAt: item.activeDevice.lastVerifiedAt,
              }
            : null,
        })),
      };
    },
  );
};
