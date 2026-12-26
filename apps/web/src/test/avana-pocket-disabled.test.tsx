import { describe, it, expect } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AVANA_POCKET_ENABLED } from "../config/features.js";
import { getVisibleNavItems } from "../components/admin/adminNavigation.js";
import { router } from "../routes/index.js";

type RouteConfig = {
  path?: string;
  index?: boolean;
  children?: RouteConfig[];
  element?: React.ReactNode;
};

function findRoute(
  routes: RouteConfig[],
  predicate: (r: RouteConfig) => boolean,
): RouteConfig | undefined {
  for (const r of routes) {
    if (predicate(r)) return r;
    if (r.children) {
      const found = findRoute(r.children, predicate);
      if (found) return found;
    }
  }
  return undefined;
}

describe("AVANA Pocket Temporary Disable (Frontend & Admin)", () => {
  it("has AVANA_POCKET_ENABLED default set to false", () => {
    expect(AVANA_POCKET_ENABLED).toBe(false);
  });

  it("hides 'مدیریت Pocket' from admin navigation for all roles", () => {
    for (const role of [
      "platform_admin",
      "support_agent",
      "content_worker",
      "course_editor",
    ]) {
      const items = getVisibleNavItems(role);
      expect(
        items.some((item) => item.id === "pocket" || item.href === "/admin/pocket"),
        `role=${role} should not see Pocket nav item`,
      ).toBe(false);
    }
  });

  it("blocks all user & reviewer direct Pocket routes with NotFoundPage", () => {
    const routes = router.routes as RouteConfig[];
    const userPocketGroup = findRoute(routes, (r) => r.path === "pocket" && Array.isArray(r.children));
    expect(userPocketGroup).toBeDefined();

    const children = userPocketGroup!.children!;
    const cases: Array<{ path: string; route?: RouteConfig }> = [
      { path: "/pocket", route: children.find((c) => c.index) },
      { path: "/pocket/explorer", route: children.find((c) => c.path === "explorer") },
      { path: "/pocket/drug/123", route: children.find((c) => c.path === ":type/:id") },
      { path: "/pocket/assertions/123", route: children.find((c) => c.path === "assertions/:id") },
      {
        path: "/pocket/reviewer-workbench",
        route: children.find((c) => c.path === "reviewer-workbench"),
      },
      {
        path: "/pocket/reviewer-workbench/123",
        route: children.find((c) => c.path === "reviewer-workbench/:id"),
      },
    ];

    for (const c of cases) {
      expect(c.route, `route for ${c.path} should exist`).toBeDefined();
      const { unmount } = render(
        <MemoryRouter initialEntries={[c.path]}>
          <Routes>
            <Route path={c.path} element={c.route!.element} />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.queryByText(/دانشنامه بالینی/i)).not.toBeInTheDocument();
      expect(screen.getByText(/404|صفحه.*یافت نشد|پیدا نشد/i)).toBeInTheDocument();
      unmount();
    }
  });

  it("redirects all admin direct Pocket routes to /admin/dashboard", async () => {
    const routes = router.routes as RouteConfig[];
    const adminRoute = findRoute(routes, (r) => r.path === "admin" && Array.isArray(r.children));
    expect(adminRoute).toBeDefined();

    const adminChildren = adminRoute!.children!;
    const paths = [
      "pocket",
      "pocket/assertions",
      "pocket/assertions/:id",
      "pocket/reviewers",
      "pocket/safety-overrides",
    ];

    for (const p of paths) {
      const target = adminChildren.find((c) => c.path === p);
      expect(target, `admin route ${p} should exist`).toBeDefined();

      const { unmount } = render(
        <MemoryRouter initialEntries={[`/admin/${p}`]}>
          <Routes>
            <Route path={`/admin/${p}`} element={target!.element} />
            <Route
              path="/admin/dashboard"
              element={<div data-testid="admin-dashboard">Dashboard</div>}
            />
          </Routes>
        </MemoryRouter>,
      );

      await waitFor(() => {
        expect(screen.getByTestId("admin-dashboard")).toBeInTheDocument();
      });
      unmount();
    }
  });

  it("leaves AVANA Pack admin navigation and routes intact", () => {
    const courseEditorNav = getVisibleNavItems("course_editor");
    expect(courseEditorNav.some((i) => i.id === "protected-packs")).toBe(true);

    const routes = router.routes as RouteConfig[];
    expect(findRoute(routes, (r) => r.path === "/pack-viewer")).toBeDefined();
    expect(findRoute(routes, (r) => r.path === "/protected-pack/activate")).toBeDefined();
  });
});
