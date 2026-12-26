import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CALLOUT_DEFINITIONS, type CalloutType } from "@avana/domain";
import { LessonInteractiveContent } from "../components/study/LessonInteractiveContent.js";
import { PackLessonViewer } from "../components/pack-viewer/PackLessonViewer.js";
import type { PackLessonSession } from "../lib/protected-pack/packViewerController.js";

const ALL_CALLOUT_TYPES: CalloutType[] = [
  "warning",
  "common-mistake",
  "important",
  "tip",
  "educational-tip",
  "clinical-point",
  "drug-application",
  "contraindication",
  "key-point",
  "understanding",
  "supplementary",
];

describe("Phase 3.2 Final Integration & Parity — Online & Offline Shared Lesson + Callout", () => {
  it("routes Online LessonInteractiveContent through shared LessonRenderer and CalloutRenderer for all 11 types", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const markdown = [
      "# عنوان درس آنلاین",
      "",
      ...ALL_CALLOUT_TYPES.map(
        (type) => `> ${CALLOUT_DEFINITIONS[type].defaultTitle}: محتوای ${type}`,
      ),
      "",
      "> اشتباه رایج: **برداشت اشتباه:** ARB سرفه ایجاد می‌کند. **توضیح صحیح:** ACE باعث سرفه می‌شود.",
    ].join("\n\n");

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <LessonInteractiveContent
          lessonId="online-lesson-1"
          lessonTitle="درس آنلاین مشترک"
          content={markdown}
        />
      </QueryClientProvider>,
    );

    const sharedBody = screen.getByTestId("shared-lesson-body");
    expect(sharedBody).toBeTruthy();
    expect(sharedBody.className).toContain("avana-pack-renderer");
    expect(sharedBody.getAttribute("dir")).toBe("rtl");

    for (const type of ALL_CALLOUT_TYPES) {
      const nodes = container.querySelectorAll(`[data-callout-type="${type}"]`);
      expect(nodes.length).toBeGreaterThanOrEqual(1);
    }

    expect(container.textContent).toContain("✕ برداشت اشتباه:");
    expect(container.textContent).toContain("✓ توضیح صحیح:");
  });

  it("routes Offline PackLessonViewer through shared LessonRenderer with all 11 callout HTML contracts and zero fetch calls", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const offlineHtml = [
      "<h1>درس آفلاین مشترک</h1>",
      ...ALL_CALLOUT_TYPES.map(
        (type) =>
          `<div class="lesson-callout callout-ultra" dir="rtl" data-testid="callout-${type}" data-callout-type="${type}">` +
          `<div class="callout-ultra-header"><span class="callout-ultra-title">${CALLOUT_DEFINITIONS[type].defaultTitle}</span>` +
          `<span class="callout-ultra-pip" aria-hidden="true"></span></div>` +
          `<div class="callout-ultra-content"><p>محتوای ${type}</p></div></div>`,
      ),
      '<script>window.__evil = 1</script>',
      '<a href="javascript:alert(1)">بد</a>',
    ].join("");

    const sessions: PackLessonSession[] = [
      {
        id: "offline-sess-1",
        title: "جلسه ۱",
        renderedHtml: offlineHtml,
        plainText: "درس آفلاین مشترک",
        estimatedMinutes: 5,
      },
    ];

    const { container } = render(
      <PackLessonViewer title="بسته آفلاین" sessions={sessions} />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("avana-pack-renderer");
    expect(root.getAttribute("dir")).toBe("rtl");

    for (const type of ALL_CALLOUT_TYPES) {
      const node = container.querySelector(`[data-callout-type="${type}"]`);
      expect(node).toBeTruthy();
      expect(node?.className).toContain("lesson-callout");
      expect(node?.className).toContain("callout-ultra");
    }

    expect(container.innerHTML).not.toContain("<script");
    expect(container.innerHTML).not.toContain("javascript:");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
