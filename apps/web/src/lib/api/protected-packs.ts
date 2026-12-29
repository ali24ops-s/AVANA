import type {
  ActivationChallengeResponse,
  ActivationGrantPayload,
  ActivationTransport,
} from "@avana/domain";
import type { ApiClient } from "./client.js";

export interface ProtectedPackLicensePublicView {
  id: string;
  organizationId: string;
  documentId: string;
  courseId: string | null;
  sourceLicenseId?: string | null;
  ownerUserId: string | null;
  claimMode: "assigned" | "first_claim";
  claimedAt: string | null;
  packSchemaVersion: number;
  packId: string;
  status: "active" | "suspended" | "revoked";
  accessType?: "permanent" | "subscription";
  expiresAt?: string | null;
  walletTransactionId?: string | null;
  paidAmount?: number | null;
  lastValidatedAt?: string | null;
  lastGrantIssuedAt?: string | null;
  licenseGeneration: number;
  transferCount: number;
  lastSelfTransferAt?: string | null;
  refundedAt?: string | null;
  refundTransactionId?: string | null;
  refundedBy?: string | null;
  refundReason?: string | null;
}

export interface ProtectedPackLicenseStatusResponse {
  license: ProtectedPackLicensePublicView;
  activeDevice: {
    id: string;
    deviceLabel: string | null;
    status: "active" | "revoked";
    activatedAt: string;
    lastVerifiedAt: string;
  } | null;
}

export interface MyProtectedPackLicensesResponse {
  licenses: Array<
    ProtectedPackLicensePublicView & {
      activeDevice: ProtectedPackLicenseStatusResponse["activeDevice"];
      transfersUsed: number;
      transfersRemaining: number;
    }
  >;
}

export interface OrganizationProtectedPackLicensesResponse {
  licenses: Array<
    ProtectedPackLicensePublicView & {
      activeDevice: ProtectedPackLicenseStatusResponse["activeDevice"];
    }
  >;
}

export interface ProtectedPackActivationEventView {
  id: string;
  licenseId: string;
  deviceId: string | null;
  actorUserId: string | null;
  eventType: string;
  ipAddress: string | null;
  userAgent: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

const PROTECTED_PACK_REQUEST_TIMEOUT_MS = 20_000;

function createTimeoutSignal(
  timeoutMs: number = PROTECTED_PACK_REQUEST_TIMEOUT_MS,
): { signal?: AbortSignal; cleanup: () => void } {
  if (typeof AbortController === "undefined") {
    return { signal: undefined, cleanup: () => {} };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Request timeout", "TimeoutError"));
  }, timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  };
}

export type SourcePackInspectionStatus =
  | "source_owner"
  | "already_claimed"
  | "recipient_revoked"
  | "claimable"
  | "derived_source_not_allowed"
  | "unclaimed_first_claim"
  | "source_revoked"
  | "claim_disabled";

export interface SourcePackInspectionResponse {
  sourceLicenseId?: string;
  packId?: string;
  documentId?: string;
  courseId?: string | null;
  packSchemaVersion?: number;
  sourceStatus?: "active" | "suspended" | "revoked";
  sourceClaimMode?: "assigned" | "first_claim";
  status: SourcePackInspectionStatus;
  isSourceOwner?: boolean;
  canClaim: boolean;
  claimDisabledReason: string | null;
  effectiveLicense?: ProtectedPackLicensePublicView | null;
  activeDevice?: ProtectedPackLicenseStatusResponse["activeDevice"];
  policy?: ProtectedPackPolicyPublicView;
  subscriptionEligible?: boolean;
  subscriptionExpiresAt?: string | null;
  canUpgradeToPermanent?: boolean;
}

export interface ProtectedPackPolicyPublicView {
  allowSubscription: boolean;
  allowPermanentPurchase: boolean;
  permanentPrice: number | null;
  currency: string;
  salesStatus: "disabled" | "active" | "paused";
}

export interface PurchasePermanentLicenseResponse {
  license: ProtectedPackLicensePublicView;
  alreadyPermanent: boolean;
  chargedAmount: number;
  walletTransactionId: string | null;
  signedGrant?: import("@avana/domain").SignedLicenseGrant;
}

export interface RefreshLicenseGrantResponse {
  license: ProtectedPackLicensePublicView;
  subscriptionExtended: boolean;
  signedGrant?: import("@avana/domain").SignedLicenseGrant;
}

export interface ClaimRecipientLicenseResponse {
  license: ProtectedPackLicensePublicView;
  created: boolean;
  alreadyOwned: boolean;
}

export interface RefundPermanentLicenseResponse {
  license: ProtectedPackLicensePublicView;
  revokedDevice: { id: string; status: string; revokedAt: string | null } | null;
  refundedAmount: number;
  originalWalletTransactionId: string;
  refundTransactionId: string;
}

export function createProtectedPackApi(client: ApiClient) {
  return {
    async inspectSourcePack(
      sourceLicenseId: string,
    ): Promise<SourcePackInspectionResponse> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.get<SourcePackInspectionResponse>(
          `/v1/protected-packs/source/${encodeURIComponent(sourceLicenseId)}/inspect`,
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async claimRecipientLicense(
      sourceLicenseId: string,
    ): Promise<ClaimRecipientLicenseResponse> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<ClaimRecipientLicenseResponse>(
          `/v1/protected-packs/source/${encodeURIComponent(sourceLicenseId)}/claim`,
          {},
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async purchaseLicense(
      licenseId: string,
      idempotencyKey?: string,
    ): Promise<PurchasePermanentLicenseResponse> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<PurchasePermanentLicenseResponse>(
          `/v1/protected-packs/licenses/${encodeURIComponent(licenseId)}/purchase`,
          { ...(idempotencyKey ? { idempotencyKey } : {}) },
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async purchaseFromSource(
      sourceLicenseId: string,
      idempotencyKey?: string,
    ): Promise<PurchasePermanentLicenseResponse> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<PurchasePermanentLicenseResponse>(
          `/v1/protected-packs/source/${encodeURIComponent(sourceLicenseId)}/purchase`,
          { ...(idempotencyKey ? { idempotencyKey } : {}) },
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async refreshLicenseGrant(
      licenseId: string,
      devicePublicKeySign?: string,
    ): Promise<RefreshLicenseGrantResponse> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<RefreshLicenseGrantResponse>(
          `/v1/protected-packs/licenses/${encodeURIComponent(licenseId)}/refresh`,
          {
            ...(devicePublicKeySign ? { devicePublicKeySign } : {}),
          },
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async getPackPolicy(
      organizationId: string,
      packId: string,
    ): Promise<{ policy: ProtectedPackPolicyPublicView & { packId: string } }> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.get(
          `/v1/organizations/${encodeURIComponent(organizationId)}/protected-packs/${encodeURIComponent(packId)}/policy`,
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async upsertPackPolicy(
      organizationId: string,
      packId: string,
      body: ProtectedPackPolicyPublicView,
    ): Promise<{ policy: ProtectedPackPolicyPublicView & { packId: string } }> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.put(
          `/v1/organizations/${encodeURIComponent(organizationId)}/protected-packs/${encodeURIComponent(packId)}/policy`,
          body,
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async requestChallenge(
      licenseId: string,
      body: { publicKeySign: string; publicKeyWrap: string },
    ): Promise<ActivationChallengeResponse> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<ActivationChallengeResponse>(
          `/v1/protected-packs/licenses/${encodeURIComponent(licenseId)}/challenge`,
          body,
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async submitActivation(
      licenseId: string,
      body: {
        publicKeySign: string;
        publicKeyWrap: string;
        challenge: string;
        challengeSignature: string;
        claimProof?: string;
        deviceLabel?: string | null;
      },
    ): Promise<ActivationGrantPayload> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<ActivationGrantPayload>(
          `/v1/protected-packs/licenses/${encodeURIComponent(licenseId)}/activate`,
          body,
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async getLicenseStatus(
      organizationId: string,
      licenseId: string,
    ): Promise<ProtectedPackLicenseStatusResponse> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.get<ProtectedPackLicenseStatusResponse>(
          `/v1/organizations/${encodeURIComponent(organizationId)}/protected-packs/licenses/${encodeURIComponent(licenseId)}`,
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async listMyLicenses(): Promise<MyProtectedPackLicensesResponse> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.get<MyProtectedPackLicensesResponse>(
          "/v1/protected-packs/my-licenses",
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async transferOwnLicense(licenseId: string, reason?: string) {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<{
          license: ProtectedPackLicensePublicView;
          revokedDevice: { id: string; status: string; revokedAt: string | null } | null;
        }>(
          `/v1/protected-packs/licenses/${encodeURIComponent(licenseId)}/transfer`,
          { reason },
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async revokeLicense(organizationId: string, licenseId: string, reason: string) {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<{ license: ProtectedPackLicensePublicView }>(
          `/v1/organizations/${encodeURIComponent(organizationId)}/protected-packs/licenses/${encodeURIComponent(licenseId)}/revoke`,
          { reason },
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async refundLicense(
      organizationId: string,
      licenseId: string,
      reason: string,
    ): Promise<RefundPermanentLicenseResponse> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<RefundPermanentLicenseResponse>(
          `/v1/organizations/${encodeURIComponent(organizationId)}/protected-packs/licenses/${encodeURIComponent(licenseId)}/refund`,
          { reason },
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async listOrganizationLicenses(
      organizationId: string,
      filter?: {
        documentId?: string;
        status?: "active" | "suspended" | "revoked";
        claimMode?: "assigned" | "first_claim";
      },
    ): Promise<OrganizationProtectedPackLicensesResponse> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        const params = new URLSearchParams();
        if (filter?.documentId) params.set("documentId", filter.documentId);
        if (filter?.status) params.set("status", filter.status);
        if (filter?.claimMode) params.set("claimMode", filter.claimMode);
        const qs = params.toString();
        return await client.get<OrganizationProtectedPackLicensesResponse>(
          `/v1/organizations/${encodeURIComponent(organizationId)}/protected-packs/licenses${qs ? `?${qs}` : ""}`,
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async deactivateDevice(
      organizationId: string,
      licenseId: string,
      reason: string,
    ) {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<{
          license: ProtectedPackLicensePublicView;
          deactivatedDevice: { id: string; status: string; revokedAt: string | null } | null;
        }>(
          `/v1/organizations/${encodeURIComponent(organizationId)}/protected-packs/licenses/${encodeURIComponent(licenseId)}/deactivate`,
          { reason },
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async adminTransferLicense(
      organizationId: string,
      licenseId: string,
      reason: string,
    ) {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.post<{
          license: ProtectedPackLicensePublicView;
          revokedDevice: { id: string; status: string; revokedAt: string | null } | null;
        }>(
          `/v1/organizations/${encodeURIComponent(organizationId)}/protected-packs/licenses/${encodeURIComponent(licenseId)}/transfer`,
          { reason, adminOverride: true },
          { signal },
        );
      } finally {
        cleanup();
      }
    },

    async listActivationEvents(
      organizationId: string,
      licenseId: string,
    ): Promise<{ events: ProtectedPackActivationEventView[] }> {
      const { signal, cleanup } = createTimeoutSignal();
      try {
        return await client.get<{ events: ProtectedPackActivationEventView[] }>(
          `/v1/organizations/${encodeURIComponent(organizationId)}/protected-packs/licenses/${encodeURIComponent(licenseId)}/events`,
          { signal },
        );
      } finally {
        cleanup();
      }
    },
  };
}

export type ProtectedPackApi = ReturnType<typeof createProtectedPackApi>;

export function createProtectedPackActivationTransport(
  api: ProtectedPackApi,
  deviceLabel?: string | null,
): ActivationTransport {
  return {
    requestChallenge(input) {
      return api.requestChallenge(input.licenseId, {
        publicKeySign: input.publicKeySign,
        publicKeyWrap: input.publicKeyWrap,
      });
    },
    submitActivation(input) {
      return api.submitActivation(input.licenseId, {
        publicKeySign: input.publicKeySign,
        publicKeyWrap: input.publicKeyWrap,
        challenge: input.challenge,
        challengeSignature: input.challengeSignature,
        ...(input.claimProof ? { claimProof: input.claimProof } : {}),
        deviceLabel: deviceLabel ?? null,
      });
    },
  };
}
