import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LessonRenderer } from "../lesson/LessonRenderer.js";
import type { PackLessonSession } from "../types.js";

afterEach(cleanup);

const PACK_V1_SESSIONS: PackLessonSession[] = [
  {
    id: "sess-1",
    title: "مقدمه فارماکولوژی قلب",
    estimatedMinutes: 8,
    plainText: "داروهای مهارکننده ACE باعث کاهش فشار خون می‌شوند.",
    renderedHtml: [
      "<h1>مقدمه</h1>",
      "<p>داروهای مهارکننده ACE باعث کاهش فشار خون می‌شوند.</p>",
      "<ul><li>کاپتوپریل</li><li>انالاپریل</li></ul>",
      '<table><thead><tr><th>دارو</th><th>نکته</th></tr></thead><tbody><tr><td>Lisinopril</td><td>بدون نیاز به پیش‌دارو</td></tr></tbody></table>',
      "<blockquote>نکته مرجع بالینی</blockquote>",
      '<a href="https://avana.ir/docs">مستندات</a>',
      '<a href="javascript:alert(1)">لینک ناامن</a>',
      '<img src="data:image/png;base64,iVBORw0KGgo=" alt="نمودار" />',
      '<img src="https://evil.example/track.png" alt="ردیاب" />',
      '<script>window.__xss = true;</script>',
      '<iframe src="https://evil.example"></iframe>',
      '<div class="lesson-callout callout-ultra"><span class="callout-ultra-title">نکته بالینی</span></div>',
      '<span class="katex"><span class="katex-html">P = Q × R</span></span>',
    ].join(""),
  },
  {
    id: "sess-2",
    title: "مسدودکننده‌های بتا",
    estimatedMinutes: 12,
    plainText: "پروپرانولول یک بتابلاکر غیرانتخابی است.",
    renderedHtml: "<p>پروپرانولول یک بتابلاکر غیرانتخابی است.</p>",
  },
];

describe("@avana/pack-renderer LessonRenderer", () => {
  it("renders Pack v1 offline HTML safely under .avana-pack-renderer with RTL and zero network calls", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { container } = render(
      <LessonRenderer title="درسنامه قلب" sessions={PACK_V1_SESSIONS} />,
    );

    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("avana-pack-renderer");
    expect(root.getAttribute("dir")).toBe("rtl");

    const article = container.querySelector("article.pack-rich-content");
    expect(article).toBeTruthy();
    expect(article?.innerHTML).toContain("<h1>مقدمه</h1>");
    expect(article?.innerHTML).toContain("<table>");
    expect(article?.innerHTML).toContain("<blockquote>");
    expect(article?.innerHTML).toContain('href="https://avana.ir/docs"');
    expect(article?.innerHTML).toContain("lesson-callout callout-ultra");
    expect(article?.innerHTML).toContain("katex-html");
    expect(article?.innerHTML).toContain('alt="نمودار"');

    // Security assertions: unsafe elements/URLs stripped
    expect(article?.innerHTML).not.toContain("<script");
    expect(article?.innerHTML).not.toContain("<iframe");
    expect(article?.innerHTML).not.toContain("javascript:");
    expect(article?.innerHTML).not.toContain("evil.example");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("supports TOC search filtering, highlight, session switching, and completion toggle", () => {
    const onToggle = vi.fn();
    const onIndexChange = vi.fn();

    render(
      <LessonRenderer
        title="درسنامه قلب"
        sessions={PACK_V1_SESSIONS}
        completedSessionIds={["sess-1"]}
        onToggleSessionComplete={onToggle}
        onSessionIndexChange={onIndexChange}
      />,
    );

    const searchInput = screen.getByPlaceholderText("جستجو در جلسات و متن...");
    fireEvent.change(searchInput, { target: { value: "بتابلاکر" } });
    expect(screen.getByText(/نتیجه: ۱ جلسه/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /مسدودکننده‌های بتا/ }));
    expect(onIndexChange).toHaveBeenCalledWith(1);
    expect(document.querySelector("mark.search-hl")?.textContent).toBe("بتابلاکر");

    fireEvent.click(
      screen.getByRole("button", { name: /علامت‌گذاری به عنوان مطالعه‌شده/ }),
    );
    expect(onToggle).toHaveBeenCalledWith("sess-2");
  });

  it("supports custom renderSessionBody slot for Online Markdown/interactive integration", () => {
    render(
      <LessonRenderer
        title="درسنامه آنلاین"
        sessions={PACK_V1_SESSIONS}
        renderSessionBody={(session, query) => (
          <div data-testid="online-body">
            {session.id}:{query}
          </div>
        )}
      />,
    );

    expect(screen.getByTestId("online-body").textContent).toBe("sess-1:");
    expect(document.querySelector("article.pack-rich-content")).toBeNull();
  });

  it("renders empty state when no sessions exist", () => {
    render(<LessonRenderer title="خالی" sessions={[]} />);
    expect(
      screen.getByText("محتوای درسنامه در این بسته موجود نیست."),
    ).toBeTruthy();
  });

  it("defaults TOC to closed on mobile viewports (<1024px) and open on desktop (>=1024px)", () => {
    const orig = window.matchMedia;
    try {
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
        onchange: null,
      }));
      const { unmount } = render(
        <LessonRenderer title="موبایل" sessions={PACK_V1_SESSIONS} />,
      );
      expect(document.getElementById("lessonTocAside")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /فهرست/ }));
      expect(document.getElementById("lessonTocAside")).toBeTruthy();
      unmount();

      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
        onchange: null,
      }));
      render(<LessonRenderer title="دسکتاپ" sessions={PACK_V1_SESSIONS} />);
      expect(document.getElementById("lessonTocAside")).toBeTruthy();
    } finally {
      window.matchMedia = orig;
    }
  });
});
