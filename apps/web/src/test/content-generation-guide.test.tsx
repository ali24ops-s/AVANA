import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ContentGenerationGuideModal } from "../components/documents/ContentGenerationGuideModal.js";
import { CourseDocumentsView } from "../components/documents/CourseDocumentsView.js";
import * as AuthProviderModule from "../providers/AuthProvider.js";
import type { UserResource } from "@avana/contracts";

const createMockLocalStorage = () => {
  let store: Record<string, string> = {};
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = String(value);
    },
    removeItem: (key: string) => {
      delete store[key];
    },
    clear: () => {
      store = {};
    },
  };
};

const mockLocalStorage = createMockLocalStorage();
Object.defineProperty(window, "localStorage", {
  value: mockLocalStorage,
  writable: true,
  configurable: true,
});

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

describe("Content Generation Onboarding Guide", () => {
  const mockOrgId = "00000000-0000-0000-0000-000000000001";
  const mockCourseId1 = "course-math-101";
  const mockCourseId2 = "course-physics-202";

  beforeEach(() => {
    mockLocalStorage.clear();
    vi.restoreAllMocks();

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ request_id: "req-guide-test", items: [] }),
    });
  });

  afterEach(() => {
    mockLocalStorage.clear();
  });

  describe("ContentGenerationGuideModal Component", () => {
    it("renders dialog with 5 collapsed accordion tips initially, encouragement message, and RTL layout", () => {
      const handleClose = vi.fn();
      const handleStartLearning = vi.fn();

      render(
        <ContentGenerationGuideModal
          isOpen={true}
          onClose={handleClose}
          onStartLearning={handleStartLearning}
        />,
      );

      // Title & Subtitle
      expect(
        screen.getByText("راهنمای تولید محتوای هوشمند در آوانا"),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/۵ نکته کلیدی برای تولید دقیق‌ترین درسنامه‌ها/),
      ).toBeInTheDocument();

      // All 5 tip titles are visible and collapsed initially
      const tipChecks = [
        {
          testId: "guide-tip-readability",
          title: /کیفیت خوانش فایل/,
          desc: /بالاتر از ۹۰٪ انتخاب کنید/,
        },
        {
          testId: "guide-tip-low-quality",
          title: /فایل‌های کم‌کیفیت یا اسکن‌شده/,
          desc: /Word/,
        },
        {
          testId: "guide-tip-large-files",
          title: /فایل‌های حجیم و منابع بزرگ/,
          desc: /فصل‌ها یا بخش‌های کوچک‌تر/,
        },
        {
          testId: "guide-tip-library",
          title: /بررسی کتابخونه آوانا پیش از تولید/,
          desc: /پرداخت هزینه غیرضروری/,
        },
        {
          testId: "guide-tip-reproduction",
          title: /خروجی غیرعادی ضعیف و بازتولید/,
          desc: /هزینه اضافی بدون تغییر نتیجه/,
        },
      ];

      for (const tip of tipChecks) {
        const container = screen.getByTestId(tip.testId);
        expect(container).toBeInTheDocument();
        const trigger = screen.getByRole("button", { name: tip.title });
        expect(trigger).toBeVisible();
        expect(trigger).toHaveAttribute("aria-expanded", "false");

        const panelId = trigger.getAttribute("aria-controls");
        expect(panelId).toBeTruthy();
        const panel = document.getElementById(panelId!);
        expect(panel).toHaveAttribute("aria-hidden", "true");
        expect(panel).toHaveClass("grid-rows-[0fr]", "invisible");
        expect(screen.getByText(tip.desc)).toBeInTheDocument();
      }

      // Encouraging closing message
      const closing = screen.getByTestId("guide-closing-encouragement");
      expect(closing).toBeInTheDocument();
      expect(closing).toHaveTextContent(/آماده‌اید؟/);
      expect(closing).toHaveTextContent(/یک فصل باکیفیت و با حجم مناسب/);

      // Action button
      const confirmBtn = screen.getByRole("button", {
        name: /متوجه شدم و شروع/,
      });
      expect(confirmBtn).toBeInTheDocument();
      fireEvent.click(confirmBtn);

      expect(handleClose).toHaveBeenCalledTimes(1);
      expect(handleStartLearning).toHaveBeenCalledTimes(1);
    });

    it("toggles accordion items on click and allows at most one open item at a time", () => {
      render(<ContentGenerationGuideModal isOpen={true} onClose={vi.fn()} />);

      const trigger1 = screen.getByRole("button", { name: /کیفیت خوانش فایل/ });
      const trigger2 = screen.getByRole("button", {
        name: /فایل‌های کم‌کیفیت یا اسکن‌شده/,
      });
      const panel1 = document.getElementById(
        trigger1.getAttribute("aria-controls")!,
      )!;
      const panel2 = document.getElementById(
        trigger2.getAttribute("aria-controls")!,
      )!;

      // Initially both collapsed
      expect(trigger1).toHaveAttribute("aria-expanded", "false");
      expect(trigger2).toHaveAttribute("aria-expanded", "false");
      expect(panel1).toHaveAttribute("aria-hidden", "true");
      expect(panel2).toHaveAttribute("aria-hidden", "true");

      // Click item 1 -> opens item 1
      fireEvent.click(trigger1);
      expect(trigger1).toHaveAttribute("aria-expanded", "true");
      expect(panel1).toHaveAttribute("aria-hidden", "false");
      expect(panel1).toHaveClass("grid-rows-[1fr]", "visible");
      expect(trigger2).toHaveAttribute("aria-expanded", "false");
      expect(panel2).toHaveAttribute("aria-hidden", "true");

      // Click item 2 -> opens item 2 and closes item 1
      fireEvent.click(trigger2);
      expect(trigger2).toHaveAttribute("aria-expanded", "true");
      expect(panel2).toHaveAttribute("aria-hidden", "false");
      expect(panel2).toHaveClass("grid-rows-[1fr]", "visible");
      expect(trigger1).toHaveAttribute("aria-expanded", "false");
      expect(panel1).toHaveAttribute("aria-hidden", "true");
      expect(panel1).toHaveClass("grid-rows-[0fr]", "invisible");

      // Click item 2 again -> closes item 2
      fireEvent.click(trigger2);
      expect(trigger2).toHaveAttribute("aria-expanded", "false");
      expect(panel2).toHaveAttribute("aria-hidden", "true");
      expect(panel2).toHaveClass("grid-rows-[0fr]", "invisible");
    });

    it("resets open accordion item when modal closes and reopens", () => {
      const { rerender } = render(
        <ContentGenerationGuideModal isOpen={true} onClose={vi.fn()} />,
      );

      const trigger1 = screen.getByRole("button", { name: /کیفیت خوانش فایل/ });
      fireEvent.click(trigger1);
      expect(trigger1).toHaveAttribute("aria-expanded", "true");

      // Close modal
      rerender(<ContentGenerationGuideModal isOpen={false} onClose={vi.fn()} />);
      // Reopen modal
      rerender(<ContentGenerationGuideModal isOpen={true} onClose={vi.fn()} />);

      const reopenedTrigger1 = screen.getByRole("button", {
        name: /کیفیت خوانش فایل/,
      });
      expect(reopenedTrigger1).toHaveAttribute("aria-expanded", "false");
    });

    it("triggers onClose when clicking header close button", () => {
      const handleClose = vi.fn();

      render(
        <ContentGenerationGuideModal isOpen={true} onClose={handleClose} />,
      );

      const closeBtn = screen.getByLabelText("بستن پنجره");
      expect(closeBtn).toBeInTheDocument();
      fireEvent.click(closeBtn);

      expect(handleClose).toHaveBeenCalledTimes(1);
    });
  });

  describe("Integrated Behavior in CourseDocumentsView", () => {
    it("1. Automatically opens guide modal on first visit to documents tab", async () => {
      const queryClient = createTestQueryClient();

      render(
        <QueryClientProvider client={queryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId1}
            isActiveTab={true}
          />
        </QueryClientProvider>,
      );

      // Modal appears automatically
      await waitFor(() => {
        expect(
          screen.getByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).toBeInTheDocument();
      });

      // Five tips are shown
      expect(screen.getByTestId("guide-tip-readability")).toBeInTheDocument();
      expect(screen.getByTestId("guide-tip-low-quality")).toBeInTheDocument();
      expect(screen.getByTestId("guide-tip-large-files")).toBeInTheDocument();
      expect(screen.getByTestId("guide-tip-library")).toBeInTheDocument();
      expect(screen.getByTestId("guide-tip-reproduction")).toBeInTheDocument();
    });

    it("2. Does NOT show guide automatically when active tab is not documents", async () => {
      const queryClient = createTestQueryClient();

      render(
        <QueryClientProvider client={queryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId1}
            isActiveTab={false}
          />
        </QueryClientProvider>,
      );

      // Guide modal should NOT be displayed
      expect(
        screen.queryByText("راهنمای تولید محتوای هوشمند در آوانا"),
      ).not.toBeInTheDocument();
    });

    it("3. Does NOT show again after closing and re-rendering (persisted in localStorage)", async () => {
      const queryClient = createTestQueryClient();

      const { unmount } = render(
        <QueryClientProvider client={queryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId1}
            isActiveTab={true}
          />
        </QueryClientProvider>,
      );

      // Wait for modal to appear
      await waitFor(() => {
        expect(
          screen.getByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).toBeInTheDocument();
      });

      // Close modal
      const confirmBtn = screen.getByRole("button", {
        name: /متوجه شدم و شروع/,
      });
      fireEvent.click(confirmBtn);

      // Verify stored in localStorage (guest user when no auth provider)
      expect(
        window.localStorage.getItem(
          `avana_content_guide_seen_guest_${mockCourseId1}`,
        ),
      ).toBe("true");

      unmount();

      // Re-mount / simulate page reload with fresh queryClient
      const freshQueryClient = createTestQueryClient();
      render(
        <QueryClientProvider client={freshQueryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId1}
            isActiveTab={true}
          />
        </QueryClientProvider>,
      );

      // Modal should NOT be open
      expect(
        screen.queryByText("راهنمای تولید محتوای هوشمند در آوانا"),
      ).not.toBeInTheDocument();
    });

    it("4. Maintains independent status per course (shows automatically for course 2 even if course 1 is seen)", async () => {
      // Mark course 1 as seen
      window.localStorage.setItem(
        `avana_content_guide_seen_guest_${mockCourseId1}`,
        "true",
      );

      const queryClient = createTestQueryClient();

      render(
        <QueryClientProvider client={queryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId2}
            isActiveTab={true}
          />
        </QueryClientProvider>,
      );

      // Course 2 was never seen, so guide MUST appear
      await waitFor(() => {
        expect(
          screen.getByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).toBeInTheDocument();
      });
    });

    it("5. Scopes viewed state to authenticated user and preserves guest isolation", async () => {
      const mockUser1 = { id: "user-alpha-123" } as unknown as UserResource;
      const mockUser2 = { id: "user-beta-456" } as unknown as UserResource;

      // Mock useAuth returning user 1
      const useAuthSpy = vi.spyOn(AuthProviderModule, "useAuth");
      useAuthSpy.mockReturnValue({
        user: mockUser1,
        memberships: [],
        isLoading: false,
        isAuthenticated: true,
        isEmailVerified: true,
        isPhoneVerified: true,
        isVerified: true,
        signIn: vi.fn(),
        workerAutoLogin: vi.fn(),
        sendPhoneLoginOtp: vi.fn(),
        verifyPhoneLoginOtp: vi.fn(),
        signUp: vi.fn(),
        sendVerification: vi.fn(),
        verifyChannel: vi.fn(),
        verifyEmail: vi.fn(),
        resendVerification: vi.fn(),
        forgotPassword: vi.fn(),
        resetPassword: vi.fn(),
        updateProfile: vi.fn(),
        signOut: vi.fn(),
        clearError: vi.fn(),
        error: null,
      });

      const queryClient = createTestQueryClient();

      const { unmount } = render(
        <QueryClientProvider client={queryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId1}
            isActiveTab={true}
          />
        </QueryClientProvider>,
      );

      // Modal opens for user 1
      await waitFor(() => {
        expect(
          screen.getByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).toBeInTheDocument();
      });

      // User 1 closes guide
      fireEvent.click(screen.getByRole("button", { name: /متوجه شدم و شروع/ }));

      // Key must be saved for user 1 specifically
      expect(
        window.localStorage.getItem(
          `avana_content_guide_seen_user-alpha-123_${mockCourseId1}`,
        ),
      ).toBe("true");
      expect(
        window.localStorage.getItem(
          `avana_content_guide_seen_user-beta-456_${mockCourseId1}`,
        ),
      ).toBeNull();
      expect(
        window.localStorage.getItem(
          `avana_content_guide_seen_guest_${mockCourseId1}`,
        ),
      ).toBeNull();

      unmount();

      // Now switch to user 2 in same browser session
      useAuthSpy.mockReturnValue({
        user: mockUser2,
        memberships: [],
        isLoading: false,
        isAuthenticated: true,
        isEmailVerified: true,
        isPhoneVerified: true,
        isVerified: true,
        signIn: vi.fn(),
        workerAutoLogin: vi.fn(),
        sendPhoneLoginOtp: vi.fn(),
        verifyPhoneLoginOtp: vi.fn(),
        signUp: vi.fn(),
        sendVerification: vi.fn(),
        verifyChannel: vi.fn(),
        verifyEmail: vi.fn(),
        resendVerification: vi.fn(),
        forgotPassword: vi.fn(),
        resetPassword: vi.fn(),
        updateProfile: vi.fn(),
        signOut: vi.fn(),
        clearError: vi.fn(),
        error: null,
      });

      const freshQueryClient = createTestQueryClient();
      render(
        <QueryClientProvider client={freshQueryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId1}
            isActiveTab={true}
          />
        </QueryClientProvider>,
      );

      // Guide MUST open for user 2 because user 2 hasn't seen it yet
      await waitFor(() => {
        expect(
          screen.getByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).toBeInTheDocument();
      });
    });

    it("6. Re-opens guide via 'راهنمای تولید محتوا' toolbar button without breaking auto-show suppression", async () => {
      // Mark as seen initially
      window.localStorage.setItem(
        `avana_content_guide_seen_guest_${mockCourseId1}`,
        "true",
      );

      const queryClient = createTestQueryClient();

      render(
        <QueryClientProvider client={queryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId1}
            isActiveTab={true}
          />
        </QueryClientProvider>,
      );

      // Not open automatically
      expect(
        screen.queryByText("راهنمای تولید محتوای هوشمند در آوانا"),
      ).not.toBeInTheDocument();

      // Toolbar button exists
      const guideBtn = screen.getByRole("button", {
        name: /راهنمای تولید محتوا/,
      });
      expect(guideBtn).toBeInTheDocument();

      // Click to open manually
      fireEvent.click(guideBtn);

      await waitFor(() => {
        expect(
          screen.getByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).toBeInTheDocument();
      });

      // Close manually opened modal
      fireEvent.click(screen.getByRole("button", { name: /متوجه شدم و شروع/ }));

      // Key is still intact
      expect(
        window.localStorage.getItem(
          `avana_content_guide_seen_guest_${mockCourseId1}`,
        ),
      ).toBe("true");
    });

    it("7. Does NOT block file upload or multi-source generation controls", async () => {
      const queryClient = createTestQueryClient();

      render(
        <QueryClientProvider client={queryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId1}
            isActiveTab={true}
          />
        </QueryClientProvider>,
      );

      // Guide is open
      await waitFor(() => {
        expect(
          screen.getByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).toBeInTheDocument();
      });

      // Close guide
      fireEvent.click(screen.getByRole("button", { name: /متوجه شدم و شروع/ }));

      // File upload dropzone is fully interactive and functional
      expect(
        screen.getByText(/برای انتخاب فایل کلیک کنید یا فایل را به اینجا بکشید/),
      ).toBeInTheDocument();

      const multiModeBtn = screen.getByRole("button", {
        name: /تولید محتوا از چند فایل/,
      });
      expect(multiModeBtn).toBeInTheDocument();
      fireEvent.click(multiModeBtn);

      // Switches cleanly to multi-file mode
      expect(screen.getByText("حالت چندفایلی")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /بازگشت به حالت یک فایل/ }),
      ).toBeInTheDocument();
    });

    it("8. Closes guide when pressing Escape key and saves viewed state", async () => {
      const queryClient = createTestQueryClient();

      render(
        <QueryClientProvider client={queryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId1}
            isActiveTab={true}
          />
        </QueryClientProvider>,
      );

      await waitFor(() => {
        expect(
          screen.getByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).toBeInTheDocument();
      });

      // Press Escape key
      fireEvent.keyDown(window, { key: "Escape" });

      await waitFor(() => {
        expect(
          screen.queryByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).not.toBeInTheDocument();
      });

      expect(
        window.localStorage.getItem(
          `avana_content_guide_seen_guest_${mockCourseId1}`,
        ),
      ).toBe("true");
    });

    it("9. Handles localStorage errors gracefully (e.g. private browsing quota/security exception)", async () => {
      // Force localStorage.getItem to throw
      vi.spyOn(mockLocalStorage, "getItem").mockImplementation(() => {
        throw new Error("SecurityError: Access is denied for this document");
      });
      const setItemSpy = vi
        .spyOn(mockLocalStorage, "setItem")
        .mockImplementation(() => {
          throw new Error("QuotaExceededError");
        });

      const queryClient = createTestQueryClient();

      render(
        <QueryClientProvider client={queryClient}>
          <CourseDocumentsView
            organizationId={mockOrgId}
            courseId={mockCourseId1}
            isActiveTab={true}
          />
        </QueryClientProvider>,
      );

      // Should open safely without crashing
      await waitFor(() => {
        expect(
          screen.getByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).toBeInTheDocument();
      });

      // Close modal - setItem will throw, but handled gracefully via inMemorySeenKeys
      fireEvent.click(screen.getByRole("button", { name: /متوجه شدم و شروع/ }));

      await waitFor(() => {
        expect(
          screen.queryByText("راهنمای تولید محتوای هوشمند در آوانا"),
        ).not.toBeInTheDocument();
      });

      expect(setItemSpy).toHaveBeenCalled();
    });
  });
});
