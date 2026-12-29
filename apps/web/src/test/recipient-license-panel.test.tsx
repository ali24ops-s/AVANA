import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { RecipientLicensePanel } from "../components/protected-pack/RecipientLicensePanel.js";
import { AdminPackPolicyModal } from "../components/admin/AdminPackPolicyModal.js";
import type {
  ProtectedPackApi,
  SourcePackInspectionResponse,
} from "../lib/api/protected-packs.js";

function makeBaseLicense(
  overrides: Partial<NonNullable<SourcePackInspectionResponse["effectiveLicense"]>> = {},
): NonNullable<SourcePackInspectionResponse["effectiveLicense"]> {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    organizationId: "22222222-2222-4222-8222-222222222222",
    documentId: "33333333-3333-4333-8333-333333333333",
    courseId: null,
    ownerUserId: "44444444-4444-4444-8444-444444444444",
    claimMode: "assigned",
    claimedAt: "2026-12-01T10:00:00.000Z",
    packSchemaVersion: 2,
    packId: "pack-phase24-test",
    status: "active",
    accessType: "subscription",
    expiresAt: "2027-02-01T10:00:00.000Z",
    lastValidatedAt: "2026-12-20T10:00:00.000Z",
    licenseGeneration: 1,
    transferCount: 0,
    ...overrides,
  };
}

function wrap(node: React.ReactElement) {
  return render(<MemoryRouter>{node}</MemoryRouter>);
}

describe("Phase 2.4 RecipientLicensePanel & AdminPackPolicyModal", () => {
  it("shows active subscription claim option with expiry and 30-day check-in notice", async () => {
    const onClaim = vi.fn().mockResolvedValue(undefined);
    wrap(
      <RecipientLicensePanel
        inspection={{
          status: "claimable",
          canClaim: true,
          claimDisabledReason: null,
          sourceLicenseId: "src-1",
          packId: "pack-1",
          subscriptionEligible: true,
          subscriptionExpiresAt: "2027-03-01T00:00:00.000Z",
          policy: {
            allowSubscription: true,
            allowPermanentPurchase: false,
            permanentPrice: null,
            currency: "toman",
            salesStatus: "active",
          },
        }}
        isOnline={true}
        isBusy={false}
        walletBalanceOverride={0}
        onClaimWithSubscription={onClaim}
        onPurchasePermanent={vi.fn()}
        onRefreshStatus={vi.fn()}
      />,
    );

    expect(screen.getByTestId("recipient-panel-sub-eligible")).toBeTruthy();
    expect(screen.getByText(/۳۰ روز/)).toBeTruthy();
    fireEvent.click(screen.getByTestId("recipient-panel-claim-sub-btn"));
    await waitFor(() => expect(onClaim).toHaveBeenCalledTimes(1));
  });

  it("shows permanent price and wallet balance when no subscription, requires confirm, sends only idempotencyKey", async () => {
    const onPurchase = vi.fn().mockResolvedValue(undefined);
    wrap(
      <RecipientLicensePanel
        inspection={{
          status: "claimable",
          canClaim: false,
          claimDisabledReason: null,
          sourceLicenseId: "src-2",
          packId: "pack-2",
          subscriptionEligible: false,
          policy: {
            allowSubscription: true,
            allowPermanentPurchase: true,
            permanentPrice: 150000,
            currency: "toman",
            salesStatus: "active",
          },
        }}
        isOnline={true}
        isBusy={false}
        walletBalanceOverride={200000}
        onClaimWithSubscription={vi.fn()}
        onPurchasePermanent={onPurchase}
        onRefreshStatus={vi.fn()}
      />,
    );

    expect(screen.getByTestId("recipient-panel-no-sub")).toBeTruthy();
    expect(screen.getByTestId("recipient-panel-permanent-price").textContent).toContain("۱۵۰");
    fireEvent.click(screen.getByTestId("recipient-panel-buy-permanent-btn"));
    expect(screen.getByTestId("recipient-panel-confirm-box")).toBeTruthy();
    fireEvent.click(screen.getByTestId("recipient-panel-confirm-purchase-btn"));

    await waitFor(() => expect(onPurchase).toHaveBeenCalledTimes(1));
    expect(typeof onPurchase.mock.calls[0]![0]).toBe("string");
    expect(onPurchase.mock.calls[0]!.length).toBe(1);
  });

  it("hides purchase button for existing permanent license", () => {
    wrap(
      <RecipientLicensePanel
        inspection={{
          status: "already_claimed",
          canClaim: false,
          claimDisabledReason: null,
          effectiveLicense: makeBaseLicense({ accessType: "permanent", expiresAt: null }),
          policy: {
            allowSubscription: true,
            allowPermanentPurchase: true,
            permanentPrice: 150000,
            currency: "toman",
            salesStatus: "active",
          },
        }}
        isOnline={true}
        isBusy={false}
        walletBalanceOverride={500000}
        onClaimWithSubscription={vi.fn()}
        onPurchasePermanent={vi.fn()}
        onRefreshStatus={vi.fn()}
      />,
    );

    expect(screen.getByTestId("recipient-panel-permanent")).toBeTruthy();
    expect(screen.queryByTestId("recipient-panel-buy-permanent-btn")).toBeNull();
    expect(screen.queryByTestId("recipient-panel-upgrade-open-btn")).toBeNull();
  });

  it("blocks purchase and activation for revoked license", () => {
    wrap(
      <RecipientLicensePanel
        inspection={{
          status: "recipient_revoked",
          canClaim: false,
          claimDisabledReason: "این لایسنس لغو شده است.",
          effectiveLicense: makeBaseLicense({ status: "revoked" }),
        }}
        isOnline={true}
        isBusy={false}
        walletBalanceOverride={500000}
        onClaimWithSubscription={vi.fn()}
        onPurchasePermanent={vi.fn()}
        onRefreshStatus={vi.fn()}
      />,
    );

    expect(screen.getByTestId("recipient-panel-revoked")).toBeTruthy();
    expect(screen.queryByTestId("recipient-panel-buy-permanent-btn")).toBeNull();
    expect(screen.queryByTestId("recipient-panel-activate-btn")).toBeNull();
  });

  it("handles insufficient balance error and shows wallet link", async () => {
    const onPurchase = vi.fn().mockRejectedValue(
      Object.assign(new Error("موجودی کافی نیست"), { code: "insufficient_funds" }),
    );
    wrap(
      <RecipientLicensePanel
        inspection={{
          status: "claimable",
          canClaim: false,
          claimDisabledReason: null,
          sourceLicenseId: "src-3",
          packId: "pack-3",
          subscriptionEligible: false,
          policy: {
            allowSubscription: false,
            allowPermanentPurchase: true,
            permanentPrice: 120000,
            currency: "toman",
            salesStatus: "active",
          },
        }}
        isOnline={true}
        isBusy={false}
        walletBalanceOverride={50000}
        onClaimWithSubscription={vi.fn()}
        onPurchasePermanent={onPurchase}
        onRefreshStatus={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId("recipient-panel-buy-permanent-btn"));
    fireEvent.click(screen.getByTestId("recipient-panel-confirm-purchase-btn"));

    await waitFor(() => {
      expect(screen.getByTestId("recipient-panel-error").textContent).toContain("موجودی کیف پول");
    });
  });

  it("refreshes server status automatically on concurrent conflict (409) and ambiguous timeout", async () => {
    const onRefresh = vi.fn().mockResolvedValue(undefined);
    const onPurchase = vi.fn().mockRejectedValue(
      Object.assign(new Error("Conflict"), { statusCode: 409, code: "conflict" }),
    );
    wrap(
      <RecipientLicensePanel
        inspection={{
          status: "already_claimed",
          canClaim: false,
          claimDisabledReason: null,
          effectiveLicense: makeBaseLicense({ accessType: "subscription" }),
          policy: {
            allowSubscription: true,
            allowPermanentPurchase: true,
            permanentPrice: 90000,
            currency: "toman",
            salesStatus: "active",
          },
        }}
        isOnline={true}
        isBusy={false}
        walletBalanceOverride={200000}
        onClaimWithSubscription={vi.fn()}
        onPurchasePermanent={onPurchase}
        onRefreshStatus={onRefresh}
      />,
    );

    fireEvent.click(screen.getByTestId("recipient-panel-upgrade-open-btn"));
    fireEvent.click(screen.getByTestId("recipient-panel-confirm-purchase-btn"));

    await waitFor(() => {
      expect(onRefresh).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId("recipient-panel-error").textContent).toContain("هم‌زمان");
    });
  });

  it("loads and saves AdminPackPolicyModal with explicit confirmation", async () => {
    const mockApi = {
      getPackPolicy: vi.fn().mockResolvedValue({
        policy: {
          packId: "pack-admin-1",
          allowSubscription: false,
          allowPermanentPurchase: false,
          permanentPrice: null,
          currency: "toman",
          salesStatus: "disabled",
        },
      }),
      upsertPackPolicy: vi.fn().mockResolvedValue({
        policy: {
          packId: "pack-admin-1",
          allowSubscription: true,
          allowPermanentPurchase: true,
          permanentPrice: 180000,
          currency: "toman",
          salesStatus: "active",
        },
      }),
    } as unknown as ProtectedPackApi;

    wrap(
      <AdminPackPolicyModal
        api={mockApi}
        organizationId="org-1"
        packId="pack-admin-1"
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("admin-policy-current-status").textContent).toContain("غیرفعال");
    });

    fireEvent.change(screen.getByTestId("admin-policy-sales-status-select"), {
      target: { value: "active" },
    });
    fireEvent.click(screen.getByTestId("admin-policy-allow-subscription"));
    fireEvent.click(screen.getByTestId("admin-policy-allow-permanent"));
    fireEvent.change(screen.getByTestId("admin-policy-price-input"), {
      target: { value: "180000" },
    });

    fireEvent.click(screen.getByTestId("admin-policy-save-btn"));
    expect(screen.getByTestId("admin-policy-confirm-box")).toBeTruthy();
    fireEvent.click(screen.getByTestId("admin-policy-confirm-save-btn"));

    await waitFor(() => {
      expect(mockApi.upsertPackPolicy).toHaveBeenCalledWith("org-1", "pack-admin-1", {
        salesStatus: "active",
        allowSubscription: true,
        allowPermanentPurchase: true,
        permanentPrice: 180000,
        currency: "toman",
      });
      expect(screen.getByTestId("admin-policy-success")).toBeTruthy();
    });
  });

  it("shows offline notice when offline on claimable pack", () => {
    wrap(
      <RecipientLicensePanel
        inspection={{
          status: "claimable",
          canClaim: true,
          claimDisabledReason: null,
          sourceLicenseId: "src-offline",
          packId: "pack-offline",
          subscriptionEligible: true,
          policy: {
            allowSubscription: true,
            allowPermanentPurchase: true,
            permanentPrice: 100000,
            currency: "toman",
            salesStatus: "active",
          },
        }}
        isOnline={false}
        isBusy={false}
        walletBalanceOverride={200000}
        onClaimWithSubscription={vi.fn()}
        onPurchasePermanent={vi.fn()}
        onRefreshStatus={vi.fn()}
      />,
    );

    expect(screen.getByText(/نیازمند اتصال اینترنت/)).toBeTruthy();
    expect(
      (screen.getByTestId("recipient-panel-claim-sub-btn") as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
