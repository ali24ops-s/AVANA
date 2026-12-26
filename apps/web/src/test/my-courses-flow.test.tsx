/**
 * Frontend Tests for "My Courses" (دوره‌های من) User Flow.
 *
 * Tests:
 * 1. Automatic modal opening for first-time user without courses.
 * 2. Course selection in modal and persisting with "تأیید و ادامه".
 * 3. Opening modal via "+ افزودن دوره" CTA button with preselected courses.
 * 4. Deleting a course with confirmation dialog.
 * 5. Empty state presentation when no courses remain without auto-modal looping.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CourseListPage, formatWorkspaceName } from "../pages/CourseListPage.js";
import { AuthProvider } from "../providers/AuthProvider.js";

beforeEach(() => {
  if (typeof localStorage !== "undefined") {
    localStorage.setItem("avana_auth_token", "test-token");
  }
});

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });
}

describe("My Courses (دوره‌های من) Complete Frontend Flow", () => {
  const orgId = "org-my-courses-123";
  const course1 = {
    id: "00000000-0000-4000-8000-000000000001",
    organization_id: orgId,
    title: "فارماکولوژی ۱",
    subject: "داروسازی",
    exam_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    archived: false,
  };
  const course2 = {
    id: "00000000-0000-4000-8000-000000000002",
    organization_id: orgId,
    title: "فیزیولوژی ۱",
    subject: "پزشکی",
    exam_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    archived: false,
  };

  it("opens modal automatically for new user without courses and allows selecting courses", async () => {
    const queryClient = createTestQueryClient();
    let myCoursesList: CourseResource[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
      const urlStr = url.toString();
      const method = init?.method || "GET";

      if (urlStr.includes("/v1/me")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              user: { id: "user-1", email: "student@example.com", name: "دانشجو" },
              memberships: [{ organization_id: orgId, role: "student" }],
            }),
          text: () =>
            Promise.resolve(
              JSON.stringify({
                user: { id: "user-1", email: "student@example.com", name: "دانشجو" },
                memberships: [{ organization_id: orgId, role: "student" }],
              }),
            ),
        } as Response);
      }

      if (urlStr.includes("/v1/organizations") && !urlStr.includes("/courses")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [{ id: orgId, name: "دانشکده پزشکی" }] }),
          text: () => Promise.resolve(JSON.stringify({ items: [{ id: orgId, name: "دانشکده پزشکی" }] })),
        } as Response);
      }

      if (urlStr.includes(`/v1/organizations/${orgId}/courses/my`)) {
        if (method === "PUT") {
          let bodyObj: { course_ids?: string[] } = {};
          if (typeof init?.body === "string") {
            bodyObj = JSON.parse(init.body) as { course_ids?: string[] };
          } else if (init?.body && typeof init.body === "object") {
            bodyObj = init.body as { course_ids?: string[] };
          }
          const ids = bodyObj.course_ids || [];
          myCoursesList = [course1, course2].filter((c) => ids.includes(c.id));
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ items: myCoursesList }),
            text: () => Promise.resolve(JSON.stringify({ items: myCoursesList })),
          } as Response);
        }

        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: myCoursesList }),
          text: () => Promise.resolve(JSON.stringify({ items: myCoursesList })),
        } as Response);
      }


      if (urlStr.includes(`/v1/organizations/${orgId}/courses`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [course1, course2] }),
          text: () => Promise.resolve(JSON.stringify({ items: [course1, course2] })),
        } as Response);
      }

      if (urlStr.includes("/progress")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ total_lessons: 5, completed_lessons: 2, percentage: 40 }),
          text: () => Promise.resolve(JSON.stringify({ total_lessons: 5, completed_lessons: 2, percentage: 40 })),
        } as Response);
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({}),
        text: () => Promise.resolve(JSON.stringify({})),
      } as Response);
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/courses"]}>
          <AuthProvider>
            <CourseListPage />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Verify modal title appears automatically
    await waitFor(() => {
      expect(
        screen.getByText("دوره‌های مورد علاقه‌ات را انتخاب کن"),
      ).toBeDefined();
    });

    // Both courses are rendered in the modal
    expect(screen.getByText("فارماکولوژی ۱")).toBeDefined();
    expect(screen.getByText("فیزیولوژی ۱")).toBeDefined();

    // Select course 1 (click on the card button)
    const course1Btn = screen.getByRole("button", { name: /فارماکولوژی ۱/ });
    fireEvent.click(course1Btn);

    // Submit selection
    const confirmButton = screen.getByRole("button", { name: "تأیید و ادامه" });
    fireEvent.click(confirmButton);

    // Modal closes and course 1 appears in My Courses
    expect(await screen.findByText(/1|۱\s*دوره در لیست شما/)).toBeDefined();
  });


  it("opens delete confirmation modal and removes course from user list", async () => {
    const queryClient = createTestQueryClient();
    let myCoursesList = [course1];

    vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
      const urlStr = url.toString();
      const method = init?.method || "GET";

      if (urlStr.includes("/v1/me")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              user: { id: "user-1", email: "student@example.com", name: "دانشجو" },
              memberships: [{ organization_id: orgId, role: "student" }],
            }),
          text: () =>
            Promise.resolve(
              JSON.stringify({
                user: { id: "user-1", email: "student@example.com", name: "دانشجو" },
                memberships: [{ organization_id: orgId, role: "student" }],
              }),
            ),
        } as Response);
      }

      if (urlStr.includes("/v1/organizations") && !urlStr.includes("/courses")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [{ id: orgId, name: "دانشکده پزشکی" }] }),
          text: () => Promise.resolve(JSON.stringify({ items: [{ id: orgId, name: "دانشکده پزشکی" }] })),
        } as Response);
      }

      if (urlStr.includes(`/v1/organizations/${orgId}/courses/my/${course1.id}`)) {
        if (method === "DELETE") {
          myCoursesList = [];
          return Promise.resolve({
            ok: true,
            status: 204,
            json: () => Promise.resolve({}),
            text: () => Promise.resolve(""),
          } as Response);
        }
      }

      if (urlStr.includes(`/v1/organizations/${orgId}/courses/my`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: myCoursesList }),
          text: () => Promise.resolve(JSON.stringify({ items: myCoursesList })),
        } as Response);
      }

      if (urlStr.includes(`/v1/organizations/${orgId}/courses`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [course1, course2] }),
          text: () => Promise.resolve(JSON.stringify({ items: [course1, course2] })),
        } as Response);
      }

      if (urlStr.includes("/progress")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ total_lessons: 5, completed_lessons: 2, percentage: 40 }),
          text: () => Promise.resolve(JSON.stringify({ total_lessons: 5, completed_lessons: 2, percentage: 40 })),
        } as Response);
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({}),
        text: () => Promise.resolve(JSON.stringify({})),
      } as Response);
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/courses"]}>
          <AuthProvider>
            <CourseListPage />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Initial page shows Course 1
    const deleteButton = await screen.findByLabelText("حذف از دوره‌های من");
    fireEvent.click(deleteButton);

    // Confirmation modal should be visible
    expect(await screen.findByText("حذف از دوره‌های من")).toBeDefined();
    expect(
      screen.getByText(/آیا مطمئن هستید که می‌خواهید دوره/),
    ).toBeDefined();

    // Click "حذف دوره" confirm button
    const confirmDeleteBtn = screen.getByRole("button", { name: "حذف دوره" });
    fireEvent.click(confirmDeleteBtn);

    // Verify empty state is rendered
    expect(
      await screen.findByText("هنوز دوره‌ای به لیست شما اضافه نشده است"),
    ).toBeDefined();
  });

  it("does NOT auto-open modal for user with existing courses, but opens on clicking CTA", async () => {
    const queryClient = createTestQueryClient();

    vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
      const urlStr = url.toString();

      if (urlStr.includes("/v1/me")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              user: { id: "user-1", email: "student@example.com", name: "دانشجو" },
              memberships: [{ organization_id: orgId, role: "student" }],
            }),
          text: () =>
            Promise.resolve(
              JSON.stringify({
                user: { id: "user-1", email: "student@example.com", name: "دانشجو" },
                memberships: [{ organization_id: orgId, role: "student" }],
              }),
            ),
        } as Response);
      }

      if (urlStr.includes("/v1/organizations") && !urlStr.includes("/courses")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [{ id: orgId, name: "دانشکده پزشکی" }] }),
          text: () => Promise.resolve(JSON.stringify({ items: [{ id: orgId, name: "دانشکده پزشکی" }] })),
        } as Response);
      }

      if (urlStr.includes(`/v1/organizations/${orgId}/courses/my`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [course1] }),
          text: () => Promise.resolve(JSON.stringify({ items: [course1] })),
        } as Response);
      }

      if (urlStr.includes(`/v1/organizations/${orgId}/courses`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [course1, course2] }),
          text: () => Promise.resolve(JSON.stringify({ items: [course1, course2] })),
        } as Response);
      }

      if (urlStr.includes("/progress")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ total_lessons: 5, completed_lessons: 2, percentage: 40 }),
          text: () => Promise.resolve(JSON.stringify({ total_lessons: 5, completed_lessons: 2, percentage: 40 })),
        } as Response);
      }

      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({}),
        text: () => Promise.resolve(JSON.stringify({})),
      } as Response);
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/courses"]}>
          <AuthProvider>
            <CourseListPage />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Initial page shows Course 1 directly
    expect(await screen.findByText("فارماکولوژی ۱")).toBeDefined();

    // Modal should NOT be open
    expect(screen.queryByText("دوره‌های مورد علاقه‌ات را انتخاب کن")).toBeNull();

    // Click "+ افزودن دوره" CTA button in header
    const addCourseBtns = screen.getAllByRole("button", { name: /افزودن دوره/ });
    fireEvent.click(addCourseBtns[0]);


    // Modal opens
    expect(
      await screen.findByText("دوره‌های مورد علاقه‌ات را انتخاب کن"),
    ).toBeDefined();

    // 1 course is preselected (course1)
    expect(screen.getByText(/دوره انتخاب شده/)).toBeDefined();

    // Click "انصراف" to close

    const cancelBtn = screen.getByRole("button", { name: "انصراف" });
    fireEvent.click(cancelBtn);

    // Modal closes
    await waitFor(() => {
      expect(screen.queryByText("دوره‌های مورد علاقه‌ات را انتخاب کن")).toBeNull();
    });
  });

  describe("Workspace name presentation & legacy ID sanitization regression tests", () => {
    it("formatWorkspaceName sanitizes legacy ID patterns and preserves normal names", () => {
      // Input: "فضای یادگیری 79bda286" -> Expected: "فضای یادگیری"
      expect(formatWorkspaceName("فضای یادگیری 79bda286")).toBe("فضای یادگیری");
      // Input with full UUID legacy pattern
      expect(formatWorkspaceName("فضای یادگیری 79bda286-08a4-4a16-9340-4106864e0732")).toBe("فضای یادگیری");
      // Persian clean name preserved
      expect(formatWorkspaceName("فضای یادگیری آوانا")).toBe("فضای یادگیری آوانا");
      // Persian name with number preserved
      expect(formatWorkspaceName("فضای یادگیری 2")).toBe("فضای یادگیری 2");
      // Non-matching course/workspace title preserved
      expect(formatWorkspaceName("درس زیست 12345678")).toBe("درس زیست 12345678");
    });

    it("renders legacy organization name 'فضای یادگیری 79bda286' cleanly as 'فضای یادگیری' in UI header", async () => {
      const queryClient = createTestQueryClient();

      vi.spyOn(globalThis, "fetch").mockImplementation((url) => {
        const urlStr = url.toString();

        if (urlStr.includes("/v1/me")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                user: { id: "user-1", email: "student@example.com", name: "دانشجو" },
                memberships: [{ organization_id: orgId, role: "student" }],
              }),
            text: () =>
              Promise.resolve(
                JSON.stringify({
                  user: { id: "user-1", email: "student@example.com", name: "دانشجو" },
                  memberships: [{ organization_id: orgId, role: "student" }],
                }),
              ),
          } as Response);
        }

        if (urlStr.includes("/v1/organizations") && !urlStr.includes("/courses")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () =>
              Promise.resolve({
                items: [{ id: orgId, name: "فضای یادگیری 79bda286" }],
              }),
            text: () =>
              Promise.resolve(
                JSON.stringify({
                  items: [{ id: orgId, name: "فضای یادگیری 79bda286" }],
                }),
              ),
          } as Response);
        }

        if (urlStr.includes(`/v1/organizations/${orgId}/courses/my`)) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ items: [course1] }),
            text: () => Promise.resolve(JSON.stringify({ items: [course1] })),
          } as Response);
        }

        if (urlStr.includes(`/v1/organizations/${orgId}/courses`)) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ items: [course1, course2] }),
            text: () => Promise.resolve(JSON.stringify({ items: [course1, course2] })),
          } as Response);
        }

        if (urlStr.includes("/v1/learning/courses/")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ total_lessons: 5, completed_lessons: 2, percentage: 40 }),
            text: () => Promise.resolve(JSON.stringify({ total_lessons: 5, completed_lessons: 2, percentage: 40 })),
          } as Response);
        }

        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({}),
          text: () => Promise.resolve(JSON.stringify({})),
        } as Response);
      });

      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={["/courses"]}>
            <AuthProvider>
              <CourseListPage />
            </AuthProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );

      // Visible text in header should be "فضای یادگیری"
      expect(await screen.findByText("فضای یادگیری")).toBeDefined();
      // Should NOT contain the technical ID "79bda286" anywhere
      expect(screen.queryByText("فضای یادگیری 79bda286")).toBeNull();
      // Course is still rendered using the underlying organization ID
      expect(await screen.findByText("فارماکولوژی ۱")).toBeDefined();
    });
  });

  it("excludes hidden/inaccessible courses from PUT payload, allows adding multiple valid courses, and updates exact my-courses cache key", async () => {
    const queryClient = createTestQueryClient();
    const hiddenLegacyCourse = {
      id: "00000000-0000-4000-8000-000000000099",
      organization_id: "system-org",
      title: "فارماکولوژی ۲",
      subject: "داروسازی",
      exam_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      archived: false,
    };

    let putCourseIds: string[] | null = null;
    let myCoursesList = [course1, hiddenLegacyCourse];

    vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
      const urlStr = url.toString();
      const method = init?.method || "GET";

      if (urlStr.includes("/v1/me")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              user: { id: "user-1", email: "student@example.com", name: "دانشجو" },
              memberships: [{ organization_id: orgId, role: "student" }],
            }),
        } as Response);
      }

      if (urlStr.includes("/v1/organizations") && !urlStr.includes("/courses")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [{ id: orgId, name: "دانشکده پزشکی" }] }),
        } as Response);
      }

      if (urlStr.includes(`/v1/organizations/${orgId}/courses/my`)) {
        if (method === "PUT") {
          const bodyObj = JSON.parse(String(init?.body ?? "{}")) as { course_ids?: string[] };
          putCourseIds = bodyObj.course_ids ?? [];
          myCoursesList = [course1, course2].filter((c) => putCourseIds!.includes(c.id));
          return Promise.resolve({
            ok: true,
            status: 200,
            json: () => Promise.resolve({ items: myCoursesList }),
          } as Response);
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: myCoursesList }),
        } as Response);
      }

      if (urlStr.includes(`/v1/organizations/${orgId}/courses`)) {
        // Hidden legacy course is NOT in availableCourses
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [course1, course2] }),
        } as Response);
      }

      if (urlStr.includes("/progress")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ total_lessons: 5, completed_lessons: 2, percentage: 40 }),
        } as Response);
      }

      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) } as Response);
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/courses"]}>
          <AuthProvider>
            <CourseListPage />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("فارماکولوژی ۱")).toBeDefined();

    const addCourseBtns = screen.getAllByRole("button", { name: /افزودن دوره/ });
    fireEvent.click(addCourseBtns[0]);

    expect(await screen.findByText("دوره‌های مورد علاقه‌ات را انتخاب کن")).toBeDefined();

    // Select course2 in addition to preselected course1
    const course2Btn = screen.getByRole("button", { name: /فیزیولوژی ۱/ });
    fireEvent.click(course2Btn);

    const confirmBtn = screen.getByRole("button", { name: "تأیید و ادامه" });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(putCourseIds).not.toBeNull();
    });

    expect(putCourseIds!.slice().sort()).toEqual([course1.id, course2.id].sort());
    expect(putCourseIds).not.toContain(hiddenLegacyCourse.id);

    await waitFor(() => {
      expect(screen.queryByText("دوره‌های مورد علاقه‌ات را انتخاب کن")).toBeNull();
    });

    const cached = queryClient.getQueryData<{ items: Array<{ id: string }> }>([
      "my-courses",
      orgId,
      "user-1",
    ]);
    expect(cached?.items.map((c) => c.id).sort()).toEqual([course1.id, course2.id].sort());
  });

  it("displays a clear Persian error message inside CourseSelectionModal when sync fails", async () => {
    const queryClient = createTestQueryClient();

    vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
      const urlStr = url.toString();
      const method = init?.method || "GET";

      if (urlStr.includes("/v1/me")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              user: { id: "user-1", email: "student@example.com", name: "دانشجو" },
              memberships: [{ organization_id: orgId, role: "student" }],
            }),
        } as Response);
      }

      if (urlStr.includes("/v1/organizations") && !urlStr.includes("/courses")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [{ id: orgId, name: "دانشکده پزشکی" }] }),
        } as Response);
      }

      if (urlStr.includes(`/v1/organizations/${orgId}/courses/my`)) {
        if (method === "PUT") {
          return Promise.resolve({
            ok: false,
            status: 404,
            json: () =>
              Promise.resolve({
                request_id: "req-sync-fail",
                error: { code: "not_found", message: "Course not found" },
              }),
          } as Response);
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [course1] }),
        } as Response);
      }

      if (urlStr.includes(`/v1/organizations/${orgId}/courses`)) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ items: [course1, course2] }),
        } as Response);
      }

      if (urlStr.includes("/progress")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ total_lessons: 5, completed_lessons: 2, percentage: 40 }),
        } as Response);
      }

      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({}) } as Response);
    });

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/courses"]}>
          <AuthProvider>
            <CourseListPage />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("فارماکولوژی ۱")).toBeDefined();

    const addCourseBtns = screen.getAllByRole("button", { name: /افزودن دوره/ });
    fireEvent.click(addCourseBtns[0]);

    expect(await screen.findByText("دوره‌های مورد علاقه‌ات را انتخاب کن")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /فیزیولوژی ۱/ }));
    fireEvent.click(screen.getByRole("button", { name: "تأیید و ادامه" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBeTruthy();
    expect(alert.textContent).not.toContain("Course not found");
    // Modal stays open so user can retry or adjust selection
    expect(screen.getByText("دوره‌های مورد علاقه‌ات را انتخاب کن")).toBeDefined();
  });
});
