import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { MyProtectedPacksPage } from "../pages/account/MyProtectedPacksPage.js";

const mockListMyLicenses = vi.fn();
const mockTransferOwnLicense = vi.fn();

vi.mock("../lib/api/client.js", () => ({
  getApiBaseUrl: () => "",
  createApiClient: () => ({}),
}));

vi.mock("../lib/api/protected-packs.js", () => ({
  createProtectedPackApi: () => ({
    listMyLicenses: mockListMyLicenses,
    transferOwnLicense: mockTransferOwnLicense,
  }),
}));

const sampleLicense = {
  id: "lic-1",
  organizationId: "org-1",
  documentId: "doc-1",
  courseId: null,
  ownerUserId: "user-1",
  claimMode: "first_claim" as const,
  claimedAt: "2026-12-19T10:00:00.000Z",
  packSchemaVersion: 1,
  packId: "pack-cardio-01",
  status: "active" as const,
  licenseGeneration: 1,
  transferCount: 0,
  activeDevice: {
    id: "dev-1",
    deviceLabel: "MacBook Safari",
    status: "active" as const,
    activatedAt: "2026-12-19T10:05:00.000Z",
    lastVerifiedAt: "2026-12-19T10:05:00.000Z",
  },
  transfersUsed: 0,
  transfersRemaining: 2,
};

function renderPage() {
  return render(
    <MemoryRouter>
      <MyProtectedPacksPage />
    </MemoryRouter>,
  );
}

describe("MyProtectedPacksPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders loading and empty state", async () => {
    mockListMyLicenses.mockResolvedValueOnce({ licenses: [] });
    renderPage();
    expect(screen.getByTestId("my-packs-loading")).toBeInTheDocument();
    expect(await screen.findByTestId("my-packs-empty")).toBeInTheDocument();
  });

  it("renders API error message in Persian", async () => {
    mockListMyLicenses.mockRejectedValueOnce({ statusCode: 401, code: "unauthorized" });
    renderPage();
    const alert = await screen.findByTestId("my-packs-error");
    expect(alert.textContent).toContain("منقضی");
  });

  it("renders active pack, opens confirmation modal, and handles successful transfer", async () => {
    mockListMyLicenses
      .mockResolvedValueOnce({ licenses: [sampleLicense] })
      .mockResolvedValueOnce({
        licenses: [{ ...sampleLicense, activeDevice: null, transfersUsed: 1, transfersRemaining: 1 }],
      });
    mockTransferOwnLicense.mockResolvedValueOnce({ license: sampleLicense, revokedDevice: null });

    renderPage();
    expect(await screen.findByTestId("my-pack-card-lic-1")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("my-pack-transfer-btn-lic-1"));
    fireEvent.click(screen.getByTestId("confirm-self-transfer-btn"));

    await waitFor(() => {
      expect(mockTransferOwnLicense).toHaveBeenCalledWith("lic-1", "انتقال خودسرویس توسط کاربر");
    });
    expect(await screen.findByTestId("my-packs-success")).toBeInTheDocument();
  });

  it("shows error inside modal when transfer fails and supports Escape close", async () => {
    mockListMyLicenses.mockResolvedValueOnce({ licenses: [sampleLicense] });
    mockTransferOwnLicense.mockRejectedValueOnce(
      new Error("سقف انتقال خودکار لایسنس به پایان رسیده است."),
    );

    renderPage();
    await screen.findByTestId("my-pack-card-lic-1");
    fireEvent.click(screen.getByTestId("my-pack-transfer-btn-lic-1"));
    fireEvent.click(screen.getByTestId("confirm-self-transfer-btn"));

    const alert = await screen.findByTestId("my-pack-transfer-modal-error");
    expect(alert.textContent).toContain("سقف انتقال");

    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(screen.queryByTestId("my-pack-transfer-modal-backdrop")).not.toBeInTheDocument();
    });
  });

  it("renders suspended state guidance with disabled actions", async () => {
    mockListMyLicenses.mockResolvedValueOnce({
      licenses: [{ ...sampleLicense, status: "suspended" as const }],
    });
    renderPage();
    expect(await screen.findByTestId("my-pack-suspended-lic-1")).toBeInTheDocument();
    expect(screen.getByTestId("my-pack-transfer-btn-lic-1")).toBeDisabled();
  });
});
