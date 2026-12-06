import React, { useState, useEffect, useRef } from "react";
import { useNavigate, Link } from "react-router-dom";
import {
  Pill,
  Activity,
  Stethoscope,
  AlertTriangle,
  Search,
  ArrowLeft,
} from "lucide-react";
import {
  ClinicalReviewerBanner,
  PocketSearchBar,
  PocketSearchDropdown,
  PocketSearchFilters,
  PocketSearchResultCard,
} from "../../components/pocket/index.js";
import {
  Button,
  Alert,
  EmptyState,
  Skeleton,
} from "../../components/ui/index.js";
import type {
  ClinicalAggregateType,
  ClinicalSearchAggregateType,
  PocketSearchSuggestion,
} from "../../lib/api/pocket.js";
import {
  usePocketSearch,
  usePocketSuggestions,
} from "../../hooks/usePocket.js";
import { usePocketPermissions } from "../../hooks/usePocketPermissions.js";
import { toPersianDigits } from "@avana/domain";

const PILLARS: Array<{
  type: ClinicalAggregateType;
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  colorClass: string;
  bgClass: string;
  borderClass: string;
}> = [
  {
    type: "drug",
    title: "داروها",
    description: "اطلاعات استاندارد دارویی، دوزاژ بالینی، تداخلات و هشدارهای مصرف.",
    icon: Pill,
    colorClass: "text-[#008080]",
    bgClass: "bg-teal-50 dark:bg-teal-950/40",
    borderClass: "hover:border-teal-400",
  },
  {
    type: "disease",
    title: "بیماری‌ها",
    description: "تعاریف بالینی، کدهای ICD-10، اتیولوژی، پاتوفیزیولوژی و نکات مهم تشخیصی.",
    icon: Activity,
    colorClass: "text-amber-600",
    bgClass: "bg-amber-50 dark:bg-amber-950/40",
    borderClass: "hover:border-amber-400",
  },
  {
    type: "treatment",
    title: "درمان‌ها",
    description: "استراتژی‌های دارویی و غیردارویی، خطوط درمان و پایش اثربخشی و ایمنی.",
    icon: Stethoscope,
    colorClass: "text-[#2b6d8f]",
    bgClass: "bg-blue-50 dark:bg-blue-950/40",
    borderClass: "hover:border-blue-400",
  },
  {
    type: "emergency",
    title: "اورژانس‌ها",
    description: "راهنماهای تریاژ فوری، معیارهای ارجاع و پروتکل‌های نجات‌بخش بالینی.",
    icon: AlertTriangle,
    colorClass: "text-rose-600",
    bgClass: "bg-rose-50 dark:bg-rose-950/40",
    borderClass: "hover:border-rose-400",
  },
];

export function PocketHomePage() {
  const navigate = useNavigate();
  const permissions = usePocketPermissions();

  // Search & Typeahead State
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [selectedType, setSelectedType] = useState<ClinicalSearchAggregateType>("all");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Debounce searchInput (300ms) for Typeahead Suggestions
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setDebouncedQuery("");
      setIsDropdownOpen(false);
      return;
    }

    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
      setIsDropdownOpen(true);
    }, 300);

    return () => clearTimeout(timer);
  }, [searchInput]);

  // Hook 1: Typeahead Suggestions
  const {
    data: suggestionsData,
    isLoading: isSuggestionsLoading,
    isError: isSuggestionsError,
  } = usePocketSuggestions({
    q: debouncedQuery,
    type: selectedType !== "all" ? selectedType : undefined,
    limit: 6,
  });

  const suggestions = suggestionsData?.suggestions ?? [];

  // Active search intent condition
  const hasSearchIntent = Boolean(
    submittedQuery.trim() || (selectedType !== "all" && searchInput.trim()),
  );

  const activeSearchTerm = submittedQuery.trim() || (selectedType !== "all" ? searchInput.trim() : undefined);

  // Hook 2: Full Unified Search
  const {
    data: searchResultsData,
    isLoading: isSearchLoading,
    error: searchError,
    refetch: refetchSearch,
  } = usePocketSearch(
    {
      q: activeSearchTerm,
      type: selectedType,
      limit: 20,
    },
    {
      enabled: hasSearchIntent,
    },
  );

  const searchResults = searchResultsData?.items ?? [];
  const totalResults = searchResultsData?.total ?? 0;

  // Search Execution & Selection Handlers
  const handleExecuteSearch = (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setSubmittedQuery(trimmed);
    setSearchInput(trimmed);
    setIsDropdownOpen(false);
    setSelectedIndex(-1);
  };

  const handleSelectSuggestion = (item: PocketSearchSuggestion) => {
    setIsDropdownOpen(false);
    navigate(`/pocket/${item.type}/${item.id}`);
  };

  const handleClearSearch = () => {
    setSearchInput("");
    setDebouncedQuery("");
    setSubmittedQuery("");
    setSelectedIndex(-1);
    setIsDropdownOpen(false);
    searchInputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      if (suggestions.length > 0) {
        e.preventDefault();
        setIsDropdownOpen(true);
        setSelectedIndex((prev) => (prev < suggestions.length - 1 ? prev + 1 : 0));
      }
    } else if (e.key === "ArrowUp") {
      if (suggestions.length > 0) {
        e.preventDefault();
        setIsDropdownOpen(true);
        setSelectedIndex((prev) => (prev > 0 ? prev - 1 : suggestions.length - 1));
      }
    } else if (e.key === "Enter") {
      if (isDropdownOpen && selectedIndex >= 0 && selectedIndex < suggestions.length) {
        e.preventDefault();
        handleSelectSuggestion(suggestions[selectedIndex]);
      } else {
        e.preventDefault();
        handleExecuteSearch(e.currentTarget.value || searchInput);
      }
    } else if (e.key === "Escape") {
      setIsDropdownOpen(false);
      setSelectedIndex(-1);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-6" dir="rtl">
      <header className="relative mb-6 overflow-hidden rounded-[20px] border border-teal-200/70 dark:border-teal-800/50 bg-gradient-to-l from-[#008080]/[0.07] via-teal-50/60 to-sky-50/70 dark:from-teal-950/45 dark:via-teal-950/25 dark:to-sky-950/35 px-6 py-5 shadow-xs">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 -right-12 h-36 w-36 rounded-full bg-[#008080]/10 blur-2xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-12 -left-12 h-36 w-36 rounded-full bg-sky-500/10 blur-2xl"
        />

        <div className="relative flex flex-col items-center justify-center text-center gap-2">
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-black tracking-tight text-[#008080] dark:text-teal-300">
            آوان‌کیت
          </h1>

          {permissions.canVerify && (
            <div className="mt-1">
              <Link
                to="/pocket/reviewer-workbench"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-white/80 dark:bg-teal-950/60 text-[#008080] dark:text-teal-300 border border-teal-200 dark:border-teal-800 text-xs font-semibold hover:bg-teal-100/70 transition-colors"
              >
                <span>میز کار داور بالینی</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </Link>
            </div>
          )}
        </div>
      </header>

      {/* Reviewer Status Banner (visible only to active clinical reviewers) */}
      {permissions.canVerify && (
        <section className="mb-6" aria-label="وضعیت داور بالینی">
          <ClinicalReviewerBanner />
        </section>
      )}

      {/* Prominent Unified Clinical Search Hub */}
      <section className="mb-8" aria-label="مرکز جستجوی بالینی">
        <div className="p-6 md:p-8 rounded-[20px] bg-[var(--color-surface)] border border-[var(--color-border)] shadow-xs">
          <div className="max-w-3xl mx-auto">
            <div className="text-center mb-6">
              <h2 className="text-xl md:text-2xl font-bold text-[var(--color-text-primary)] mb-2">
                جستجوی جامع در پایگاه دانش بالینی آوانا
              </h2>
              <p className="text-xs md:text-sm text-[var(--color-text-secondary)] leading-relaxed">
                دسترسی آنی به دوزاژ داروها، علائم و معیارهای بیماری‌ها، پروتکل‌های درمان و راهنماهای تریاژ اورژانس.
              </p>
            </div>

            {/* Search Input with Live Dropdown */}
            <div className="relative mb-4">
              <PocketSearchBar
                inputRef={searchInputRef}
                value={searchInput}
                onChange={(val) => {
                  setSearchInput(val);
                  setSelectedIndex(-1);
                }}
                onSearch={handleExecuteSearch}
                onClear={handleClearSearch}
                onKeyDown={handleKeyDown}
                onFocus={() => {
                  if (debouncedQuery.trim().length > 0) {
                    setIsDropdownOpen(true);
                  }
                }}
                isLoading={isSuggestionsLoading}
                isDropdownOpen={isDropdownOpen}
                activeDescendantId={
                  isDropdownOpen && selectedIndex >= 0 && selectedIndex < suggestions.length
                    ? `pocket-suggestion-item-${selectedIndex}`
                    : undefined
                }
              />

              <PocketSearchDropdown
                anchorRef={searchInputRef}
                isOpen={isDropdownOpen}
                suggestions={suggestions}
                isLoading={isSuggestionsLoading}
                isError={isSuggestionsError}
                query={searchInput}
                selectedIndex={selectedIndex}
                onSelect={handleSelectSuggestion}
                onSearchAll={handleExecuteSearch}
                onClose={() => setIsDropdownOpen(false)}
              />
            </div>

            {/* Pillar Filter Pills */}
            <div className="flex items-center justify-center">
              <PocketSearchFilters
                selectedType={selectedType}
                onSelectType={(newType) => {
                  setSelectedType(newType);
                  if (submittedQuery.trim() || searchInput.trim()) {
                    setIsDropdownOpen(false);
                  }
                }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Dynamic Area 1: Active Search Results View */}
      {hasSearchIntent && (
        <section className="mb-10" aria-label="نتایج جستجوی بالینی">
          <div className="flex items-center justify-between gap-4 mb-4 flex-wrap">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-bold text-[var(--color-text-primary)]">
                نتایج جستجو
              </h2>
              {activeSearchTerm && (
                <span className="text-xs text-[var(--color-text-muted)]">
                  برای «<span className="font-semibold text-[#008080]">{activeSearchTerm}</span>»
                </span>
              )}
              {selectedType !== "all" && (
                <span className="text-xs px-2.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/40 text-[#008080] font-medium border border-teal-200 dark:border-teal-800">
                  فیلتر: {PILLARS.find((p) => p.type === selectedType)?.title ?? selectedType}
                </span>
              )}
            </div>

            <div className="flex items-center gap-3">
              {!isSearchLoading && !searchError && (
                <span className="text-xs text-[var(--color-text-muted)]">
                  {toPersianDigits(totalResults)} موجودیت یافت شد
                </span>
              )}
              {activeSearchTerm && (
                <Link
                  to={`/pocket/explorer?q=${encodeURIComponent(activeSearchTerm)}${selectedType !== "all" ? `&type=${selectedType}` : ""}`}
                  className="text-xs font-semibold text-[#008080] bg-teal-50 dark:bg-teal-950/40 border border-teal-200 dark:border-teal-800 px-3 py-1.5 rounded-[8px] hover:bg-teal-100 dark:hover:bg-teal-900/40 flex items-center gap-1 transition-colors"
                  data-testid="view-in-explorer-link"
                >
                  <span>مشاهده در کاوشگر بالینی</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </Link>
              )}
              <button
                type="button"
                onClick={handleClearSearch}
                className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline"
              >
                پاک کردن جستجو
              </button>
            </div>
          </div>

          {/* Loading Skeletons */}
          {isSearchLoading && (
            <div className="space-y-4">
              <Skeleton height={140} width="100%" borderRadius="16px" />
              <Skeleton height={140} width="100%" borderRadius="16px" />
              <Skeleton height={140} width="100%" borderRadius="16px" />
            </div>
          )}

          {/* Error Alert */}
          {!isSearchLoading && searchError && (
            <Alert variant="error" title="خطا در بازیابی نتایج جستجو">
              <span>{searchError.message || "خطا در برقراری ارتباط با سرویس جستجوی بالینی."}</span>
              <button
                type="button"
                onClick={() => void refetchSearch()}
                className="mt-2 text-xs font-semibold underline block"
              >
                تلاش مجدد
              </button>
            </Alert>
          )}

          {/* Empty State */}
          {!isSearchLoading && !searchError && searchResults.length === 0 && (
            <EmptyState
              icon={<Search className="w-6 h-6 text-[#008080]" />}
              title={`هیچ موجودیتی برای «${activeSearchTerm}» یافت نشد`}
              description="املا را بررسی کنید، از کلمات کلیدی عام‌تر استفاده نمایید یا فیلتر رکن دیگری را انتخاب کنید."
              action={
                <Button variant="outline" size="sm" onClick={handleClearSearch}>
                  مشاهده تمام ارکان بالینی
                </Button>
              }
            />
          )}

          {/* Results Grid */}
          {!isSearchLoading && !searchError && searchResults.length > 0 && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {searchResults.map((item) => (
                  <PocketSearchResultCard
                    key={`${item.type}-${item.id}`}
                    item={item}
                    searchQuery={activeSearchTerm}
                  />
                ))}
              </div>
              {activeSearchTerm && (
                <div className="mt-6 flex justify-center">
                  <Link
                    to={`/pocket/explorer?q=${encodeURIComponent(activeSearchTerm)}${selectedType !== "all" ? `&type=${selectedType}` : ""}`}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-[12px] bg-[#008080] text-white hover:bg-[#006666] font-semibold text-sm transition-colors shadow-sm"
                    data-testid="explorer-footer-link"
                  >
                    <span>مشاهده تمام نتایج و صفحه‌بندی کامل در کاوشگر بالینی</span>
                    <ArrowLeft className="w-4 h-4" />
                  </Link>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {/* Dynamic Area 2: Default Hub View (Rendered when no search is active) */}
      {!hasSearchIntent && (
        <>
          {/* Four Clinical Pillars */}
          <section className="mb-10" aria-label="ارکان چهارگانه بالینی">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-[var(--color-text-primary)]">
                ارکان چهارگانه بالینی
              </h2>
              <Link
                to="/pocket/explorer"
                className="text-xs font-semibold text-[#008080] hover:underline flex items-center gap-1"
              >
                <span>مرورگر بالینی</span>
                <ArrowLeft className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {PILLARS.map((pillar) => {
                const Icon = pillar.icon;
                return (
                  <Link
                    key={pillar.type}
                    to={`/pocket/explorer?type=${pillar.type}`}
                    className={`group p-3.5 rounded-[14px] bg-[var(--color-surface)] border border-[var(--color-border)] ${pillar.borderClass} transition-all shadow-xs hover:shadow-sm flex items-center gap-3`}
                  >
                    <div className={`w-10 h-10 rounded-[11px] ${pillar.bgClass} ${pillar.colorClass} flex items-center justify-center shrink-0`}>
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-bold text-[var(--color-text-primary)] group-hover:text-[#008080] transition-colors">
                        {pillar.title}
                      </h3>
                      <p className="text-[11px] text-[var(--color-text-secondary)] truncate mt-0.5">
                        {pillar.description}
                      </p>
                    </div>
                    <ArrowLeft className="w-4 h-4 text-[var(--color-text-muted)] group-hover:text-[#008080] shrink-0 transition-transform group-hover:-translate-x-0.5" />
                  </Link>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
