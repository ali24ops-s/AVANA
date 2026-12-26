import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ProtectedPackEnvelope } from "@avana/domain";
import { ProtectedPackActivatePage } from "../pages/ProtectedPackActivatePage";

const authMocks = vi.hoisted(() => ({
  isAuthenticated: true,
  isLoading: false,
  user: {
    id: "user-1",
    email: "student@avana.ir",
    name: "دانشجوی آوانا",
    role: "student",
  } as {
    id: string;
    email?: string;
    name?: string;
    role?: string;
  } | null,
  memberships: [{ organization_id: "org-1", role: "student" }] as Array<{
    organization_id: string;
    role: string;
  }>,
}));

vi.mock("../providers/AuthProvider.js", () => ({
  useAuth: () => authMocks,
}));

const controllerMocks = vi.hoisted(() => ({
  parseProtectedPackHtml: vi.fn(),
  inspectDeviceLicenseState: vi.fn(),
  activatePackInViewer: vi.fn(),
}));

vi.mock("../lib/protected-pack/packViewerController.js", async () => {
  const actual = await vi.importActual<
    typeof import("../lib/protected-pack/packViewerController.js")
  >("../lib/protected-pack/packViewerController.js");
  return {
    ...actual,
    createBrowserIdbStore: () => ({}),
    parseProtectedPackHtml: controllerMocks.parseProtectedPackHtml,
    inspectDeviceLicenseState: controllerMocks.inspectDeviceLicenseState,
    activatePackInViewer: controllerMocks.activatePackInViewer,
  };
});

vi.mock("../lib/api/protected-packs.js", async () => {
  const actual = await vi.importActual<
    typeof import("../lib/api/protected-packs.js")
  >("../lib/api/protected-packs.js");
  return {
    ...actual,
    createProtectedPackApi: () => ({
      requestChallenge: vi.fn().mockResolvedValue({
        licenseId: "11111111-1111-4111-8111-111111111111",
        challenge: "challenge-123",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }),
      submitActivation: vi.fn().mockResolvedValue({
        licenseId: "11111111-1111-4111-8111-111111111111",
        packId: "22222222-2222-4222-8222-222222222222",
        deviceId: "device-1",
        wrappedServerShareB64: "c2hhcmU=",
      }),
      getLicenseStatus: vi.fn(),
    }),
  };
});

const SAMPLE_ENVELOPE: ProtectedPackEnvelope = {
  formatVersion: 1,
  packId: "22222222-2222-4222-8222-222222222222",
  licenseId: "11111111-1111-4111-8111-111111111111",
  algorithms: {
    cipher: "AES-256-GCM",
    kdf: "PBKDF2-SHA256",
    kdfIterations: 600_000,
    keyCombine: "HKDF-SHA256",
  },
  salt: "c2FsdA==",
  contentIv: "aXY=",
  contentAuthTag: "dGFn",
  ciphertext: "Y2lwaGVy",
  cekIv: "Y2VraXY=",
  cekAuthTag: "Y2VrdGFn",
  encryptedCek: "ZW5jY2Vr",
};

function renderPage(initialEntry = "/protected-pack/activate") {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <ProtectedPackActivatePage />
    </MemoryRouter>,
  );
}

describe("ProtectedPackActivatePage (Simple UX Redesign)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authMocks.isAuthenticated = true;
    authMocks.isLoading = false;
    authMocks.user = {
      id: "user-1",
      email: "student@avana.ir",
      name: "دانشجوی آوانا",
      role: "student",
    };
    authMocks.memberships = [{ organization_id: "org-1", role: "student" }];
    controllerMocks.parseProtectedPackHtml.mockReturnValue(SAMPLE_ENVELOPE);
    controllerMocks.inspectDeviceLicenseState.mockResolvedValue({
      status: "unactivated",
      record: null,
      envelope: SAMPLE_ENVELOPE,
    });
  });

  it("never renders manual inputs for License ID, Pack ID, pubSign, pubWrap, or challenge", () => {
    renderPage(
      "/protected-pack/activate?licenseId=11111111-1111-4111-8111-111111111111&packId=22222222-2222-4222-8222-222222222222&pubSign=abc&pubWrap=def",
    );

    expect(screen.queryByTestId("activate-license-id-input")).toBeNull();
    expect(screen.queryByTestId("activate-pub-sign-input")).toBeNull();
    expect(screen.queryByTestId("activate-pub-wrap-input")).toBeNull();
    expect(screen.queryByTestId("challenge-value-input")).toBeNull();
    expect(screen.queryByTestId("challenge-signature-input")).toBeNull();
    expect(screen.queryByTestId("activation-grant-output")).toBeNull();
    expect(screen.queryByTestId("request-challenge-button")).toBeNull();
  });

  it("prompts unauthenticated users to sign in with Persian copy", () => {
    authMocks.isAuthenticated = false;
    authMocks.user = null;

    renderPage("/protected-pack/activate?licenseId=11111111");

    expect(
      screen.getByTestId("protected-pack-auth-required"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /ورود به حساب کاربری آوانا/ }),
    ).toBeInTheDocument();
  });

  it("extracts pack info from HTML file, runs automatic activation on password submit, and shows Persian status steps", async () => {
    controllerMocks.activatePackInViewer.mockImplementation(
      async ({ transport }) => {
        await transport.requestChallenge({
          licenseId: SAMPLE_ENVELOPE.licenseId,
          publicKeySign: "pubSign",
          publicKeyWrap: "pubWrap",
        });
        await transport.submitActivation({
          licenseId: SAMPLE_ENVELOPE.licenseId,
          publicKeySign: "pubSign",
          publicKeyWrap: "pubWrap",
          challenge: "challenge-123",
          challengeSignature: "sig-123",
        });
        return {
          record: { licenseId: SAMPLE_ENVELOPE.licenseId, status: "active" },
          pack: {
            version: 1,
            packId: SAMPLE_ENVELOPE.packId,
            title: "بسته قلب و عروق",
            courseTitle: "داخلی",
            generatedAt: "2026-12-15T10:00:00Z",
            availableSections: ["lesson"],
            lesson: null,
            flashcards: null,
            quiz: null,
            reviewSummary: null,
            mindMapHtml: null,
          },
        };
      },
    );

    renderPage();

    const fileInput = screen.getByTestId(
      "protected-pack-file-input",
    ) as HTMLInputElement;
    const htmlFile = new File(
      ['<script id="avana-pack-encrypted-data">{}</script>'],
      "cardiology-pack.html",
      { type: "text/html" },
    );
    Object.defineProperty(htmlFile, "text", {
      value: async () => '<script id="avana-pack-encrypted-data">{}</script>',
    });

    fireEvent.change(fileInput, { target: { files: [htmlFile] } });

    await waitFor(() => {
      expect(
        screen.getByTestId("protected-pack-password-input"),
      ).toBeInTheDocument();
    });

    const passwordInput = screen.getByTestId("protected-pack-password-input");
    fireEvent.change(passwordInput, { target: { value: "MySecretPackPass!" } });

    const activateBtn = screen.getByTestId("protected-pack-activate-button");
    fireEvent.click(activateBtn);

    await waitFor(() => {
      expect(screen.getByTestId("activation-success-box")).toBeInTheDocument();
    });

    expect(screen.getByText("در حال شناسایی بسته")).toBeInTheDocument();
    expect(screen.getByText("در حال بررسی حساب کاربری")).toBeInTheDocument();
    expect(screen.getByText("در حال فعالسازی دستگاه")).toBeInTheDocument();
    expect(screen.getAllByText("فعالسازی موفق").length).toBeGreaterThanOrEqual(
      1,
    );
    expect(
      screen.getByText(/بسته «بسته قلب و عروق» با موفقیت روی این دستگاه فعال شد/),
    ).toBeInTheDocument();

    const openViewerLink = screen.getByTestId("open-in-pack-viewer-button");
    expect(openViewerLink.getAttribute("href")).toBe(
      `/pack-viewer?licenseId=${SAMPLE_ENVELOPE.licenseId}`,
    );
  });

  it("shows clear Persian error message and actionable solution on wrong password or single-device conflict", async () => {
    controllerMocks.activatePackInViewer.mockRejectedValueOnce(
      Object.assign(new Error("Conflict"), { code: "conflict", statusCode: 409 }),
    );

    renderPage();

    const fileInput = screen.getByTestId(
      "protected-pack-file-input",
    ) as HTMLInputElement;
    const htmlFile = new File(["<html></html>"], "pack.html", {
      type: "text/html",
    });
    Object.defineProperty(htmlFile, "text", {
      value: async () => "<html></html>",
    });
    fireEvent.change(fileInput, { target: { files: [htmlFile] } });

    await waitFor(() => {
      expect(
        screen.getByTestId("protected-pack-password-input"),
      ).toBeInTheDocument();
    });

    fireEvent.change(screen.getByTestId("protected-pack-password-input"), {
      target: { value: "pass" },
    });
    fireEvent.click(screen.getByTestId("protected-pack-activate-button"));

    await waitFor(() => {
      expect(
        screen.getByTestId("protected-pack-activate-error"),
      ).toBeInTheDocument();
    });

    expect(
      screen.getByText("این بسته قبلاً روی یک دستگاه دیگر فعال شده است."),
    ).toBeInTheDocument();
    expect(screen.getByText(/انتقال لایسنس/)).toBeInTheDocument();
  });

  it("hides technical diagnostics by default and unlocks them for admins only via Shift+A / Shift+ش", () => {
    vi.stubEnv("DEV", false);
    const { unmount } = renderPage();
    expect(screen.queryByTestId("protected-pack-admin-debug")).toBeNull();
    fireEvent.keyDown(window, { key: "A", code: "KeyA", shiftKey: true });
    expect(screen.queryByTestId("protected-pack-admin-debug")).toBeNull();
    unmount();

    authMocks.user = {
      id: "admin-1",
      email: "admin@avana.ir",
      role: "platform_admin",
    };
    renderPage();
    expect(screen.queryByTestId("protected-pack-admin-debug")).toBeNull();

    // Open with Shift+A
    fireEvent.keyDown(window, { key: "A", code: "KeyA", shiftKey: true });
    expect(screen.getByTestId("protected-pack-admin-debug")).toBeInTheDocument();

    // Hide with Shift+ش (Persian keyboard layout)
    fireEvent.keyDown(window, { key: "ش", code: "KeyA", shiftKey: true });
    expect(screen.queryByTestId("protected-pack-admin-debug")).toBeNull();

    // Open with Shift+ش
    fireEvent.keyDown(window, { key: "ش", code: "KeyA", shiftKey: true });
    expect(screen.getByTestId("protected-pack-admin-debug")).toBeInTheDocument();
    vi.unstubAllEnvs();
  });

  it("handles dragged-and-dropped HTML pack files in place without browser navigation", async () => {
    renderPage();

    const dropzone = screen.getByTestId("protected-pack-dropzone");
    const htmlFile = new File(["<html></html>"], "dropped-pack.html", {
      type: "text/html",
    });
    Object.defineProperty(htmlFile, "text", {
      value: async () => "<html></html>",
    });

    const dragOverEvent = new Event("dragover", { bubbles: true, cancelable: true });
    Object.defineProperty(dragOverEvent, "dataTransfer", {
      value: { dropEffect: "none", files: [htmlFile] },
    });
    fireEvent(dropzone, dragOverEvent);
    expect(dragOverEvent.defaultPrevented).toBe(true);

    const dropEvent = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(dropEvent, "dataTransfer", {
      value: { files: [htmlFile] },
    });
    fireEvent(dropzone, dropEvent);
    expect(dropEvent.defaultPrevented).toBe(true);

    await waitFor(() => {
      expect(
        screen.getByText(/فایل «dropped-pack.html» آماده فعالسازی است/),
      ).toBeInTheDocument();
    });
  });

  it("activates Format v2 passwordless packs without rendering a password input", async () => {
    const v2Envelope = {
      ...SAMPLE_ENVELOPE,
      formatVersion: 2 as const,
      salt: "",
      algorithms: {
        cipher: "AES-256-GCM" as const,
        kdf: "NONE" as const,
        kdfIterations: 0,
        keyCombine: "HKDF-SHA256" as const,
      },
    };
    controllerMocks.parseProtectedPackHtml.mockReturnValueOnce(v2Envelope);
    controllerMocks.activatePackInViewer.mockResolvedValueOnce({
      record: { licenseId: v2Envelope.licenseId, status: "active" },
      pack: {
        version: 1,
        packId: v2Envelope.packId,
        title: "بسته بدون رمز آوانا",
        courseTitle: "فارماکولوژی",
        generatedAt: "2026-12-25T10:00:00Z",
        availableSections: ["lesson"],
        lesson: null,
        flashcards: null,
        quiz: null,
        reviewSummary: null,
        mindMapHtml: null,
      },
    });

    renderPage();

    const fileInput = screen.getByTestId(
      "protected-pack-file-input",
    ) as HTMLInputElement;
    const htmlFile = new File(["<html></html>"], "v2-pack.html", {
      type: "text/html",
    });
    Object.defineProperty(htmlFile, "text", {
      value: async () => "<html></html>",
    });

    fireEvent.change(fileInput, { target: { files: [htmlFile] } });

    await waitFor(() => {
      expect(
        screen.getByTestId("protected-pack-passwordless-notice"),
      ).toBeInTheDocument();
    });

    expect(screen.queryByTestId("protected-pack-password-input")).toBeNull();
    const activateBtn = screen.getByTestId("protected-pack-activate-button");
    expect(activateBtn).not.toBeDisabled();
    fireEvent.click(activateBtn);

    await waitFor(() => {
      expect(screen.getByTestId("activation-success-box")).toBeInTheDocument();
    });
    expect(controllerMocks.activatePackInViewer).toHaveBeenCalledWith(
      expect.not.objectContaining({ password: expect.anything() }),
    );
  });
});
