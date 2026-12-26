import { useMemo, useState, type ReactNode } from "react";
import { toPersianDigits } from "@avana/domain";
import { sanitizePackHtml } from "../sanitize.js";
import type { PackLessonSession } from "../types.js";

export interface LessonRendererProps {
  title: string;
  sessions: PackLessonSession[];
  completedSessionIds?: string[];
  initialSessionIndex?: number;
  onToggleSessionComplete?: (sessionId: string) => void;
  onSessionIndexChange?: (index: number) => void;
  /**
   * Optional custom body renderer (e.g. Online MarkdownRenderer / LessonInteractiveContent).
   * When omitted, renders sanitized pre-rendered HTML from `session.renderedHtml` (Offline Pack v1).
   */
  renderSessionBody?: (
    session: PackLessonSession,
    searchQuery: string,
  ) => ReactNode;
  defaultTocOpen?: boolean;
  /** When false, renders only the shared lesson body container (used by Online LessonInteractiveContent). */
  showChrome?: boolean;
  className?: string;
}

function highlightHtmlText(html: string, query: string): string {
  const trimmed = query.trim();
  if (trimmed.length < 2) return html;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(${escaped})`, "gi");
  return html.replace(/(>[^<]+<)/g, (seg) =>
    seg.replace(re, '<mark class="search-hl">$1</mark>'),
  );
}

/**
 * Shared Lesson Renderer for AVANA Online & Offline Protected Pack Viewers.
 * - Offline mode: sanitizes & displays pre-rendered `session.renderedHtml` (Pack v1 compatible).
 * - Online mode: host can pass `renderSessionBody` to plug in MarkdownRenderer + annotations.
 * Zero dependencies on Backend, API, React Query, IndexedDB, Crypto, or Auth.
 */
export function LessonRenderer({
  title,
  sessions,
  completedSessionIds = [],
  initialSessionIndex = 0,
  onToggleSessionComplete,
  onSessionIndexChange,
  renderSessionBody,
  defaultTocOpen,
  showChrome = true,
  className = "",
}: LessonRendererProps) {
  const [activeIndex, setActiveIndex] = useState(initialSessionIndex);
  const [localCompletedIds, setLocalCompletedIds] = useState<string[]>([]);
  const [isTocOpen, setIsTocOpen] = useState<boolean>(() => {
    if (typeof defaultTocOpen === "boolean") return defaultTocOpen;
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return window.matchMedia("(min-width: 1024px)").matches;
    }
    return true;
  });
  const [searchQuery, setSearchQuery] = useState("");

  const effectiveCompletedIds = onToggleSessionComplete
    ? completedSessionIds
    : localCompletedIds;

  const q = searchQuery.trim().toLowerCase();
  const visibleSessions = useMemo(() => {
    if (!sessions || sessions.length === 0) return [];
    if (q.length < 2) {
      return sessions.map((session, idx) => ({ session, idx }));
    }
    return sessions
      .map((session, idx) => ({ session, idx }))
      .filter(
        ({ session }) =>
          session.plainText.toLowerCase().includes(q) ||
          session.title.toLowerCase().includes(q),
      );
  }, [sessions, q]);

  if (!sessions || sessions.length === 0) {
    return (
      <div
        dir="rtl"
        className={`avana-pack-renderer rounded-2xl border border-[#E2E7EA] bg-white p-6 text-center text-sm text-[#5B6268] shadow-[0_2px_8px_rgba(26,34,38,0.04)] ${className}`.trim()}
      >
        محتوای درسنامه در این بسته موجود نیست.
      </div>
    );
  }

  const safeIdx = Math.min(Math.max(activeIndex, 0), sessions.length - 1);
  const current = sessions[safeIdx];
  const isDone = effectiveCompletedIds.includes(current.id);
  const doneCount = sessions.filter((s) =>
    effectiveCompletedIds.includes(s.id),
  ).length;
  const safeHtml = renderSessionBody
    ? ""
    : highlightHtmlText(sanitizePackHtml(current.renderedHtml), searchQuery);

  if (!showChrome) {
    return (
      <div
        dir="rtl"
        data-testid="shared-lesson-body"
        style={{ backgroundColor: "transparent", color: "inherit" }}
        className={`avana-pack-renderer ${className}`.trim()}
      >
        {renderSessionBody ? (
          renderSessionBody(current, searchQuery)
        ) : (
          <article
            dir="rtl"
            className="pack-rich-content"
            dangerouslySetInnerHTML={{ __html: safeHtml }}
          />
        )}
      </div>
    );
  }

  const selectSession = (idx: number) => {
    const clamped = Math.min(Math.max(idx, 0), sessions.length - 1);
    setActiveIndex(clamped);
    onSessionIndexChange?.(clamped);
    if (typeof window !== "undefined" && typeof window.scrollTo === "function") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };

  const handleToggleDone = () => {
    if (onToggleSessionComplete) {
      onToggleSessionComplete(current.id);
    } else {
      setLocalCompletedIds((prev) =>
        prev.includes(current.id)
          ? prev.filter((id) => id !== current.id)
          : [...prev, current.id],
      );
    }
  };

  return (
    <div
      dir="rtl"
      className={`avana-pack-renderer grid grid-cols-1 gap-3 lg:gap-6 items-start ${
        isTocOpen ? "lg:grid-cols-[320px_minmax(0,1fr)]" : ""
      } ${className}`.trim()}
    >
      {/* Collapsible Table of Contents */}
      {isTocOpen && (
        <aside
          id="lessonTocAside"
          aria-label="فهرست جلسات درسنامه"
          className="bg-white border border-[#E2E7EA] rounded-2xl p-3 lg:px-3.5 lg:py-4 shadow-[0_2px_8px_rgba(26,34,38,0.03)] lg:sticky lg:top-[76px]"
        >
          <div className="px-1 pb-3 border-b border-[#EEF1F3] mb-2.5">
            <div className="text-[13.5px] font-extrabold text-[#1a2226] leading-normal">
              {title || "درسنامه"}
            </div>
            <div className="text-[11.5px] text-[#5B6268] mt-0.5">
              {toPersianDigits(doneCount)} از {toPersianDigits(sessions.length)}{" "}
              جلسه مطالعه‌شده
            </div>
          </div>

          <div className="mb-2.5">
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="جستجو در جلسات و متن..."
              className="w-full px-3 py-2 rounded-[10px] border border-[#E2E7EA] text-base md:text-[12.5px] bg-[#F7F9FA] text-[#1a2226] transition-colors focus:outline-none focus:border-[#008080] focus:bg-white"
            />
          </div>

          {q.length >= 2 && (
            <div className="text-[11.5px] text-[#5B6268] mx-1 mb-2">
              نتیجه: {toPersianDigits(visibleSessions.length)} جلسه
            </div>
          )}

          <nav className="flex flex-col gap-0.5 max-h-[260px] lg:max-h-[calc(100vh-250px)] overflow-y-auto pl-0.5">
            {visibleSessions.length > 0 ? (
              visibleSessions.map(({ session, idx }) => {
                const done = effectiveCompletedIds.includes(session.id);
                const isActive = idx === safeIdx;
                const numLabel = toPersianDigits(String(idx + 1).padStart(2, "0"));
                return (
                  <button
                    key={session.id || idx}
                    type="button"
                    aria-current={isActive ? "page" : "false"}
                    onClick={() => selectSession(idx)}
                    className={`w-full flex items-start gap-2.5 px-2.5 py-2 rounded-[10px] border-0 border-r-[3px] text-right cursor-pointer transition-colors ${
                      isActive
                        ? "bg-[#f0fafa] border-r-[#008080] text-[#006666] font-bold"
                        : "bg-transparent border-r-transparent text-[#3d4f55] hover:bg-[#008080]/[0.045] hover:text-[#1a2226]"
                    }`}
                  >
                    <span
                      className={`text-[11.5px] font-bold min-w-[20px] pt-0.5 shrink-0 ${
                        isActive ? "text-[#006666]" : "text-[#5B6268]"
                      }`}
                    >
                      {numLabel}
                    </span>
                    <span className="flex-1 text-[12.5px] leading-[1.55] min-w-0 break-words">
                      {session.title}
                    </span>
                    <span className="w-4 h-4 shrink-0 inline-flex items-center justify-center mt-0.5 text-[#3d8f6e]">
                      {done && (
                        <svg
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          className="w-3.5 h-3.5"
                          aria-hidden="true"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      )}
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="py-3 px-2 text-xs text-[#5B6268] text-center">
                جلسه‌ای یافت نشد.
              </div>
            )}
          </nav>
        </aside>
      )}

      {/* Main Lesson Content */}
      <section className="bg-white border border-[#E2E7EA] rounded-2xl p-4 sm:p-5 lg:px-10 lg:py-7.5 shadow-[0_2px_8px_rgba(26,34,38,0.04)] min-w-0">
        <header className="pb-4 mb-5.5 border-b border-[#EEF1F3]">
          <div className="flex items-center justify-between flex-wrap gap-2.5 mb-2.5 text-xs text-[#5B6268]">
            <div className="flex items-center flex-wrap gap-2">
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#f0fafa] text-[#006666] font-bold text-[11.5px]">
                جلسه {toPersianDigits(safeIdx + 1)} از{" "}
                {toPersianDigits(sessions.length)}
              </span>
              {current.estimatedMinutes != null && (
                <span>
                  • زمان مطالعه: {toPersianDigits(current.estimatedMinutes)} دقیقه
                </span>
              )}
              {isDone && (
                <span className="text-[#3d8f6e] font-bold">• مطالعه‌شده</span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsTocOpen((prev) => !prev)}
              aria-expanded={isTocOpen}
              aria-controls="lessonTocAside"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] lg:min-h-0 rounded-[10px] border text-xs font-bold cursor-pointer transition-all ${
                isTocOpen
                  ? "border-[#008080] bg-[#f0fafa] text-[#006666]"
                  : "border-[#E2E7EA] bg-white text-[#3d4f55] hover:border-[#008080] hover:text-[#006666] hover:bg-[#f0fafa]"
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="w-3.5 h-3.5"
                aria-hidden="true"
              >
                <line x1="8" y1="6" x2="21" y2="6" />
                <line x1="8" y1="12" x2="21" y2="12" />
                <line x1="8" y1="18" x2="21" y2="18" />
                <line x1="3" y1="6" x2="3.01" y2="6" />
                <line x1="3" y1="12" x2="3.01" y2="12" />
                <line x1="3" y1="18" x2="3.01" y2="18" />
              </svg>
              <span>{isTocOpen ? "بستن فهرست" : "فهرست جلسات"}</span>
            </button>
          </div>

          <h1 className="text-[20px] font-extrabold text-[#1a2226] leading-[1.45]">
            {current.title}
          </h1>
        </header>

        {renderSessionBody ? (
          <div dir="rtl" className="pack-rich-content">
            {renderSessionBody(current, searchQuery)}
          </div>
        ) : (
          <article
            dir="rtl"
            className="pack-rich-content"
            dangerouslySetInnerHTML={{ __html: safeHtml }}
          />
        )}

        <footer className="mt-8 pt-5 border-t border-[#EEF1F3] flex items-center justify-between gap-3 flex-wrap">
          <button
            type="button"
            onClick={handleToggleDone}
            className={`px-4 py-2 rounded-[10px] border text-[13px] font-bold cursor-pointer transition-all ${
              isDone
                ? "bg-[#e4f4ec] border-[#9ed4bb] text-[#3d8f6e]"
                : "bg-[#008080] border-[#008080] text-white hover:bg-[#006666]"
            }`}
          >
            {isDone
              ? "✓ این جلسه مطالعه شد (لغو وضعیت)"
              : "علامت‌گذاری به عنوان مطالعه‌شده"}
          </button>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={safeIdx === 0}
              onClick={() => selectSession(safeIdx - 1)}
              className="px-4 py-2 rounded-[10px] border border-[#E2E7EA] bg-white text-[#1a2226] text-[13px] font-bold cursor-pointer transition-all hover:border-[#008080] hover:text-[#006666] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              جلسه قبلی
            </button>
            <button
              type="button"
              disabled={safeIdx >= sessions.length - 1}
              onClick={() => selectSession(safeIdx + 1)}
              className="px-4 py-2 rounded-[10px] border border-[#E2E7EA] bg-white text-[#1a2226] text-[13px] font-bold cursor-pointer transition-all hover:border-[#008080] hover:text-[#006666] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              جلسه بعدی
            </button>
          </div>
        </footer>
      </section>
    </div>
  );
}
