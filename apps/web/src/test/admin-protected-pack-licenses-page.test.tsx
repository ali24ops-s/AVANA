import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AdminProtectedPackLicensesPage } from "../pages/admin/AdminProtectedPackLicensesPage.js";

const mockListOrgLicenses = vi.fn();
const mockDeactivateDevice = vi.fn();
const mockAdminTransfer = vi.fn();
const mockRevokeLicense = vi.fn();
const mockRefundLicense = vi.fn();
const mockListEvents = vi.fn();
let mockIsAdmin = true;
let mockMemberships: Array<{ organization_id: string; organization_name?: string; role: string }> = [
  { organization_id: "org-1", organization_name: "سازمان تست ۱", role: "organization_admin" },
];

vi.mock("../providers/AuthProvider.js", () => ({
  useAuth: () => ({
    user: { id: "admin-1", role: mockIsAdmin ? "platform_admin" : "student", global_role: mockIsAdmin ? "platform_admin" : null },
    memberships: mockIsAdmin ? mockMemberships : [],
  }),
}));

vi.mock("../utils/adminPermissions.js", () => ({
  isUserAdmin: () => mockIsAdmin,
}));

vi.mock("../lib/api/client.js", () => ({
  getApiBaseUrl: () => "",
  createApiClient: () => ({}),
}));

vi.mock("../lib/api/protected-packs.js", () => ({
  createProtectedPackApi: () => ({
    listOrganizationLicenses: mockListOrgLicenses,
    deactivateDevice: mockDeactivateDevice,
    adminTransferLicense: mockAdminTransfer,
    revokeLicense: mockRevokeLicense,
    refundLicense: mockRefundLicense,
    listActivationEvents: mockListEvents,
  }),
}));

const sampleOrgLicense = {
  id: "lic-org-1",
  organizationId: "org-1",
  documentId: "doc-1",
  courseId: null,
  ownerUserId: "user-9",
  claimMode: "assigned" as const,
  claimedAt: null,
  packSchemaVersion: 1,
  packId: "pack-pharma-01",
  status: "active" as const,
  licenseGeneration: 1,
  transferCount: 0,
  activeDevice: {
    id: "dev-9",
    deviceLabel: "iPhone Safari",
    status: "active" as const,
    activatedAt: "2026-12-19T09:00:00.000Z",
    lastVerifiedAt: "2026-12-19T09:00:00.000Z",
  },
};

function renderPage() {
  return render(
    <MemoryRouter>
      <AdminProtectedPackLicensesPage />
    </MemoryRouter>,
  );
}

describe("AdminProtectedPackLicensesPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsAdmin = true;
    mockMemberships = [
      { organization_id: "org-1", organization_name: "سازمان تست ۱", role: "organization_admin" },
    ];
  });

  it("blocks unauthorized users", () => {
    mockIsAdmin = false;
    renderPage();
    expect(screen.getByTestId("admin-licenses-forbidden")).toBeInTheDocument();
  });

  it("renders empty state and API error state", async () => {
    mockListOrgLicenses.mockResolvedValueOnce({ licenses: [] });
    renderPage();
    expect(await screen.findByTestId("admin-licenses-empty")).toBeInTheDocument();

    mockListOrgLicenses.mockRejectedValueOnce({ statusCode: 403, code: "forbidden" });
    renderPage();
    expect(await screen.findByTestId("admin-licenses-error")).toBeInTheDocument();
  });

  it("supports deactivate with mandatory reason and refreshes list", async () => {
    mockListOrgLicenses
      .mockResolvedValueOnce({ licenses: [sampleOrgLicense] })
      .mockResolvedValueOnce({ licenses: [{ ...sampleOrgLicense, activeDevice: null }] });
    mockDeactivateDevice.mockResolvedValueOnce({ license: sampleOrgLicense, deactivatedDevice: null });

    renderPage();
    await screen.findByTestId("admin-license-card-lic-org-1");
    fireEvent.click(screen.getByTestId("admin-deactivate-btn-lic-org-1"));
    expect(screen.getByTestId("admin-confirm-action-btn")).toBeDisabled();

    fireEvent.change(screen.getByTestId("admin-action-reason-input"), {
      target: { value: "device reset by support" },
    });
    fireEvent.click(screen.getByTestId("admin-confirm-action-btn"));

    await waitFor(() => {
      expect(mockDeactivateDevice).toHaveBeenCalledWith(
        "org-1",
        "lic-org-1",
        "device reset by support",
      );
    });
    expect(await screen.findByTestId("admin-licenses-success")).toBeInTheDocument();
  });

  it("supports revoke success/failure and shows event history", async () => {
    mockListOrgLicenses
      .mockResolvedValueOnce({ licenses: [sampleOrgLicense] })
      .mockResolvedValueOnce({ licenses: [{ ...sampleOrgLicense, status: "revoked" }] });
    mockListEvents.mockResolvedValueOnce({
      events: [
        {
          id: "ev-1",
          licenseId: "lic-org-1",
          deviceId: null,
          actorUserId: "admin-1",
          eventType: "issued",
          ipAddress: null,
          userAgent: null,
          metadata: {},
          createdAt: "2026-12-19T08:00:00.000Z",
        },
      ],
    });
    mockRevokeLicense.mockRejectedValueOnce(new Error("خطای موقت"));

    renderPage();
    await screen.findByTestId("admin-license-card-lic-org-1");

    fireEvent.click(screen.getByTestId("admin-events-btn-lic-org-1"));
    expect(await screen.findByText("issued")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("admin-revoke-btn-lic-org-1"));
    fireEvent.change(screen.getByTestId("admin-action-reason-input"), {
      target: { value: "chargeback" },
    });
    fireEvent.click(screen.getByTestId("admin-confirm-action-btn"));
    expect(await screen.findByTestId("admin-action-modal-error")).toBeInTheDocument();

    mockRevokeLicense.mockResolvedValueOnce({ license: { ...sampleOrgLicense, status: "revoked" } });
    fireEvent.click(screen.getByTestId("admin-confirm-action-btn"));
    await waitFor(() => {
      expect(mockRevokeLicense).toHaveBeenCalledTimes(2);
    });
  });

  it("does not call API without valid org selection and supports multi-org switching", async () => {
    mockMemberships = [];
    renderPage();
    expect(screen.getByTestId("admin-no-org")).toBeInTheDocument();
    expect(mockListOrgLicenses).not.toHaveBeenCalled();

    mockMemberships = [
      { organization_id: "org-1", organization_name: "سازمان یک", role: "organization_admin" },
      { organization_id: "org-2", organization_name: "سازمان دو", role: "organization_admin" },
    ];
    mockListOrgLicenses.mockResolvedValueOnce({ licenses: [sampleOrgLicense] });
    renderPage();
    expect(screen.getAllByTestId("admin-org-required").length).toBeGreaterThan(0);
    expect(mockListOrgLicenses).not.toHaveBeenCalled();

    const selector = screen.getByTestId("admin-org-selector");
    fireEvent.change(selector, { target: { value: "org-2" } });
    await waitFor(() => {
      expect(mockListOrgLicenses).toHaveBeenCalledWith("org-2", {});
    });
  });

  it("maps 429 and 500 errors to Persian messages", async () => {
    mockListOrgLicenses.mockRejectedValueOnce({ statusCode: 429, code: "too_many_requests" });
    renderPage();
    expect((await screen.findByTestId("admin-licenses-error")).textContent).toContain("بیش از حد");

    mockListOrgLicenses.mockRejectedValueOnce({ statusCode: 500, code: "internal_error" });
    renderPage();
    await waitFor(() => {
      const alerts = screen.getAllByTestId("admin-licenses-error");
      expect(alerts.some((a) => a.textContent?.includes("خطای موقت در سرور"))).toBe(true);
    });
  });

  it("supports permanent license refund + revoke flow and updates card status to refunded", async () => {
    const paidPermanent = {
      ...sampleOrgLicense,
      id: "lic-paid-1",
      accessType: "permanent" as const,
      paidAmount: 15_000,
      walletTransactionId: "tx-orig-1",
      refundedAt: null,
      refundTransactionId: null,
    };
    const refundedState = {
      ...paidPermanent,
      status: "revoked" as const,
      activeDevice: null,
      licenseGeneration: 2,
      refundedAt: "2026-12-29T16:00:00.000Z",
      refundTransactionId: "tx-refund-1",
      refundReason: "technical_issue_verified",
    };

    mockListOrgLicenses
      .mockResolvedValueOnce({ licenses: [paidPermanent] })
      .mockResolvedValueOnce({ licenses: [refundedState] });
    mockRefundLicense.mockResolvedValueOnce({
      license: refundedState,
      revokedDevice: { id: "dev-9", status: "revoked", revokedAt: "2026-12-29T16:00:00.000Z" },
      refundedAmount: 15_000,
      originalWalletTransactionId: "tx-orig-1",
      refundTransactionId: "tx-refund-1",
    });

    renderPage();
    await screen.findByTestId("admin-license-card-lic-paid-1");
    const refundBtn = screen.getByTestId("admin-refund-btn-lic-paid-1");
    expect(refundBtn).not.toBeDisabled();

    fireEvent.click(refundBtn);
    expect(screen.getByTestId("admin-refund-summary")).toBeInTheDocument();
    expect(screen.getByTestId("admin-refund-amount").textContent).toContain("۱۵,۰۰۰ تومان");
    expect(screen.getByTestId("admin-confirm-action-btn")).toBeDisabled();

    fireEvent.change(screen.getByTestId("admin-action-reason-input"), {
      target: { value: "technical_issue_verified" },
    });
    fireEvent.click(screen.getByTestId("admin-confirm-action-btn"));

    await waitFor(() => {
      expect(mockRefundLicense).toHaveBeenCalledWith(
        "org-1",
        "lic-paid-1",
        "technical_issue_verified",
      );
    });
    expect((await screen.findByTestId("admin-licenses-success")).textContent).toContain(
      "tx-refund-1",
    );
    expect((await screen.findByTestId("admin-license-status-lic-paid-1")).textContent).toBe(
      "بازپرداخت‌شده",
    );
    expect(screen.getByTestId("admin-license-refund-meta-lic-paid-1")).toBeInTheDocument();
    expect(screen.getByTestId("admin-refund-btn-lic-paid-1")).toBeDisabled();
  });

  it("disables refund button for subscription, free, revoked, and already refunded licenses", async () => {
    mockListOrgLicenses.mockResolvedValueOnce({
      licenses: [
        { ...sampleOrgLicense, id: "lic-sub", accessType: "subscription" as const, paidAmount: null, walletTransactionId: null },
        { ...sampleOrgLicense, id: "lic-free", accessType: "permanent" as const, paidAmount: null, walletTransactionId: null },
        { ...sampleOrgLicense, id: "lic-rev", accessType: "permanent" as const, status: "revoked" as const, paidAmount: 10_000, walletTransactionId: "tx-1" },
        { ...sampleOrgLicense, id: "lic-ref", accessType: "permanent" as const, status: "revoked" as const, paidAmount: 10_000, walletTransactionId: "tx-2", refundedAt: "2026-12-29T16:00:00.000Z", refundTransactionId: "tx-r2" },
      ],
    });

    renderPage();
    await screen.findByTestId("admin-license-card-lic-sub");
    expect(screen.getByTestId("admin-refund-btn-lic-sub")).toBeDisabled();
    expect(screen.getByTestId("admin-refund-btn-lic-free")).toBeDisabled();
    expect(screen.getByTestId("admin-refund-btn-lic-rev")).toBeDisabled();
    expect(screen.getByTestId("admin-refund-btn-lic-ref")).toBeDisabled();
  });

  it("maps duplicate 409 refund conflict error clearly inside the modal", async () => {
    mockListOrgLicenses.mockResolvedValueOnce({
      licenses: [
        {
          ...sampleOrgLicense,
          id: "lic-dup",
          accessType: "permanent" as const,
          paidAmount: 20_000,
          walletTransactionId: "tx-dup",
        },
      ],
    });
    mockRefundLicense.mockRejectedValueOnce({
      statusCode: 409,
      code: "conflict",
      message: "این مجوز قبلاً بازپرداخت شده است.",
    });

    renderPage();
    await screen.findByTestId("admin-license-card-lic-dup");
    fireEvent.click(screen.getByTestId("admin-refund-btn-lic-dup"));
    fireEvent.change(screen.getByTestId("admin-action-reason-input"), {
      target: { value: "duplicate_try" },
    });
    fireEvent.click(screen.getByTestId("admin-confirm-action-btn"));

    expect((await screen.findByTestId("admin-action-modal-error")).textContent).toContain(
      "قبلاً بازپرداخت شده است",
    );
  });
});
