import React, { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  HeartPulse,
  Pill,
  ShieldAlert,
  Stethoscope,
  RefreshCw,
  ChevronLeft,
} from "lucide-react";
import { toPersianDigits } from "@avana/domain";
import {
  AggregateTypeBadge,
  ClinicalEvidencePanel,
  VerificationBadge,
  sanitizePocketDisplayText,
} from "./index.js";
import { BidiText } from "./BidiText.js";
import {
  Alert,
  Badge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/index.js";
import type {
  ConsumerCitationItem,
  ConsumerClinicalProfile,
  ConsumerClinicalSection,
  PocketRelatedEntitiesResponse,
  PublishedAssertionItem,
} from "../../lib/api/pocket.js";

export interface DrugMonographViewProps {
  profile: ConsumerClinicalProfile;
  relatedData?: PocketRelatedEntitiesResponse;
  isRelatedLoading: boolean;
  isRelatedError: boolean;
  onRetryRelated?: () => void;
}

const SEVERITY_MAP: Readonly<
  Record<string, { label: string; variant: "error" | "warning" | "info" | "neutral" }>
> = {
  critical: { label: "حیاتی / بحرانی", variant: "error" },
  major: { label: "شدید", variant: "error" },
  severe: { label: "شدید", variant: "error" },
  high: { label: "شدید", variant: "error" },
  contraindicated: { label: "منع مصرف قطعی", variant: "error" },
  moderate: { label: "متوسط", variant: "warning" },
  mild: { label: "خفیف", variant: "info" },
  minor: { label: "خفیف", variant: "info" },
  low: { label: "خفیف", variant: "info" },
};

const SAFETY_PROFILE_TYPE_LABELS: Readonly<Record<string, string>> = {
  contraindication: "مورد منع مصرف",
  warning: "هشدار بالینی",
  black_box_warning: "هشدار جعبه سیاه",
  adverse_effect: "عارضه جانبی",
  side_effect: "عارضه جانبی",
  precaution: "احتیاط مصرف",
};

function renderSeverityBadge(severity: string | null | undefined) {
  if (!severity) return null;
  const normalized = severity.trim().toLowerCase();
  const mapped = SEVERITY_MAP[normalized];
  if (mapped) {
    return (
      <Badge variant={mapped.variant} size="sm" className="whitespace-nowrap">
        {mapped.label}
      </Badge>
    );
  }
  return (
    <Badge variant="neutral" size="sm" className="whitespace-nowrap">
      <span dir="ltr">{severity}</span>
    </Badge>
  );
}

function collectCitations(assertions: readonly PublishedAssertionItem[]): ConsumerCitationItem[] {
  const map = new Map<string, ConsumerCitationItem>();
  for (const a of assertions) {
    for (const c of a.citations ?? []) {
      map.set(`${c.sourceTitle}:${c.locationReference}`, c);
    }
  }
  return Array.from(map.values());
}

function filterAssertionsByTypes(
  assertions: readonly PublishedAssertionItem[],
  types: readonly string[],
): PublishedAssertionItem[] {
  return assertions.filter((a) => types.includes((a.assertionType ?? "").trim().toLowerCase()));
}

function SectionHeader({
  title,
}: {
  icon?: React.ReactNode;
  title: string;
  count?: number;
}) {
  return (
    <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
      <div className="flex items-center gap-2">
        <h2 className="text-base md:text-lg font-bold text-[var(--color-text-primary)]">
          {title}
        </h2>
      </div>
    </div>
  );
}

function CompactEmptyNotice({ text }: { text: string }) {
  return (
    <p className="text-xs text-[var(--color-text-muted)] px-3.5 py-2.5 rounded-xl bg-[var(--color-surface-warm)]/40 border border-dashed border-[var(--color-border)]">
      {text}
    </p>
  );
}

export const DrugMonographView: React.FC<DrugMonographViewProps> = ({
  profile,
  relatedData,
  isRelatedLoading,
  isRelatedError,
  onRetryRelated,
}) => {
  const { identity, clinicalSections, specializedData, evidence } = profile;
  const assertions = evidence.assertions;

  const sectionByKey = useMemo(() => {
    const map = new Map<string, ConsumerClinicalSection>();
    for (const s of clinicalSections) {
      map.set(s.sectionKey, s);
    }
    return map;
  }, [clinicalSections]);

  // Per-section assertion buckets (strict explicit assertionType mapping)
  const moaAssertions = useMemo(
    () => filterAssertionsByTypes(assertions, ["mechanism_of_action", "pharmacology_mechanism"]),
    [assertions],
  );
  const dosingAssertions = useMemo(
    () => filterAssertionsByTypes(assertions, ["dosing", "dosing_rule"]),
    [assertions],
  );
  const renalAssertions = useMemo(
    () => filterAssertionsByTypes(assertions, ["renal_adjustment"]),
    [assertions],
  );
  const hepaticAssertions = useMemo(
    () => filterAssertionsByTypes(assertions, ["hepatic_adjustment"]),
    [assertions],
  );
  const safetyAssertions = useMemo(
    () =>
      filterAssertionsByTypes(assertions, [
        "contraindication",
        "safety_warning",
        "black_box_warning",
        "pregnancy_lactation",
      ]),
    [assertions],
  );
  const interactionAssertions = useMemo(
    () =>
      filterAssertionsByTypes(assertions, [
        "interaction",
        "drug_interaction",
        "high_risk_interaction",
      ]),
    [assertions],
  );
  const monitoringAssertions = useMemo(
    () => filterAssertionsByTypes(assertions, ["therapeutic_monitoring"]),
    [assertions],
  );
  const counselingAssertions = useMemo(
    () => filterAssertionsByTypes(assertions, ["counseling", "counseling_points"]),
    [assertions],
  );
  const toxicityAssertions = useMemo(
    () => filterAssertionsByTypes(assertions, ["toxicity_overdose"]),
    [assertions],
  );

  // Related groups
  const indicationEntities = useMemo(
    () =>
      relatedData?.groups.find((g) => g.relationshipCategory === "indicated_diseases")?.entities ??
      [],
    [relatedData],
  );
  const interactionEntities = useMemo(
    () =>
      relatedData?.groups.find((g) => g.relationshipCategory === "interactions")?.entities ?? [],
    [relatedData],
  );
  const treatmentEntities = useMemo(
    () =>
      relatedData?.groups.find((g) => g.relationshipCategory === "treatments")?.entities ?? [],
    [relatedData],
  );

  const moaSection = sectionByKey.get("mechanism_of_action");
  const adultDoseSection = sectionByKey.get("standard_adult_dose");
  const pediatricDoseSection = sectionByKey.get("pediatric_dose");
  const monitoringSection = sectionByKey.get("therapeutic_monitoring");
  const counselingSection = sectionByKey.get("counseling_points");
  const toxicitySection = sectionByKey.get("toxicity_and_overdose");

  const brandNames = identity.brandNames?.length ? identity.brandNames : [];

  const [monitoringTab, setMonitoringTab] = useState<"monitoring" | "counseling" | "toxicity">(
    "monitoring",
  );
  const [activeSection, setActiveSection] = useState<
    | "moa"
    | "indications"
    | "dosing"
    | "renal_hepatic"
    | "safety"
    | "interactions"
    | "monitoring"
    | "treatments"
    | null
  >(null);

  const [isEvidenceModalOpen, setIsEvidenceModalOpen] = useState(false);

  const allCitations = useMemo(() => {
    const map = new Map<string, ConsumerCitationItem>();
    for (const a of assertions) {
      for (const c of a.citations ?? []) {
        const key = `${c.sourceTitle}-${c.publicationDate ?? ""}-${c.canonicalUrl ?? ""}`;
        if (!map.has(key)) map.set(key, c);
      }
    }
    return Array.from(map.values());
  }, [assertions]);

  const hasVerifiedEvidence = evidence.totalVerifiedAssertions > 0;

  return (
    <div className="max-w-5xl mx-auto px-4 py-6" dir="rtl" data-testid="drug-monograph-view">
      {/* Breadcrumbs & Back Navigation */}
      <nav
        aria-label="راهنمای مسیر"
        className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-[var(--color-text-muted)]"
      >
        <Link
          to="/pocket/explorer?type=drug"
          className="inline-flex items-center gap-1 font-medium hover:text-[var(--color-primary)] transition-colors shrink-0 whitespace-nowrap"
        >
          <span>بازگشت به داروها</span>
        </Link>
        <span className="text-[var(--color-border)] shrink-0">|</span>
        <Link to="/pocket" className="hover:text-[var(--color-primary)] transition-colors shrink-0">
          خانه پاکت
        </Link>
        <span>/</span>
        <Link to="/pocket/explorer" className="hover:text-[var(--color-primary)] transition-colors shrink-0">
          کاوشگر
        </Link>
        <span>/</span>
        <Link to="/pocket/explorer?type=drug" className="hover:text-[var(--color-primary)] transition-colors shrink-0">
          داروها
        </Link>
        <span>/</span>
        <span className="font-semibold text-[var(--color-text-primary)]">{identity.nameFa}</span>
      </nav>

      {/* Unified Drug Monograph Container */}
      <div className="rounded-[20px] bg-[var(--color-surface)] border border-[var(--color-border)] shadow-xs divide-y divide-[var(--color-border)]">
        {/* Cohesive Drug Identity Header */}
        <header className="p-5 md:p-6 bg-gradient-to-l from-[#008080]/[0.05] via-transparent to-transparent">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2.5 flex-wrap">
                <h1 className="text-2xl md:text-3xl font-extrabold text-[var(--color-text-primary)] tracking-tight">
                  {identity.nameFa}
                </h1>
                {identity.nameEn && (
                  <bdi
                    className="text-sm md:text-base font-mono text-[var(--color-text-muted)] [unicode-bidi:isolate] break-words"
                    dir="ltr"
                  >
                    {identity.nameEn}
                  </bdi>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => setIsEvidenceModalOpen(true)}
                aria-label="شواهد و منابع علمی"
                className="group/ev-btn relative inline-flex items-center justify-center p-2 rounded-full bg-slate-100/90 dark:bg-slate-800/80 text-[#008080] dark:text-teal-300 border border-[var(--color-border)] hover:border-[#008080]/60 transition-colors cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span
                  role="tooltip"
                  className="pointer-events-none absolute top-full left-1/2 -translate-x-1/2 mt-2 z-[100] opacity-0 -translate-y-1 scale-95 group-hover/ev-btn:opacity-100 group-hover/ev-btn:translate-y-0 group-hover/ev-btn:scale-100 transition-all duration-150 whitespace-nowrap rounded-[10px] bg-[var(--color-surface)] text-[var(--color-text-primary)] border border-[var(--color-border)] shadow-lg px-2.5 py-1.5 text-[11px] font-medium flex items-center gap-1.5"
                >
                  <BookOpen className="w-3 h-3 shrink-0 text-[#008080]" />
                  <span>شواهد و منابع علمی ({toPersianDigits(allCitations.length)})</span>
                </span>
              </button>
              <AggregateTypeBadge type="drug" size="md" iconOnly />
              <VerificationBadge
                isVerified={hasVerifiedEvidence}
                verifiedAt={assertions[0]?.verifiedAt ?? null}
                size="md"
                className="whitespace-nowrap"
              />
            </div>
          </div>

          {(identity.classification || brandNames.length > 0) && (
            <div className="mt-3.5 pt-3.5 border-t border-[var(--color-border)]/70 flex items-center gap-2.5 flex-wrap">
              {identity.classification && (
                <span className="text-xs font-semibold px-3 py-1 rounded-full bg-slate-100/90 dark:bg-slate-800/80 text-[var(--color-text-secondary)] border border-[var(--color-border)] max-w-full break-words leading-relaxed">
                  رده دارویی: <BidiText text={identity.classification} />
                </span>
              )}
              {brandNames.length > 0 && (
                <span className="inline-flex items-center gap-1.5 text-xs px-3 py-1 rounded-full bg-slate-100/90 dark:bg-slate-800/80 text-[var(--color-text-secondary)] border border-[var(--color-border)] max-w-full break-words">
                  <span className="text-[var(--color-text-muted)]">نام‌های تجاری ثبت‌شده:</span>
                  <bdi className="font-mono font-semibold text-[var(--color-text-primary)] [unicode-bidi:isolate]" dir="ltr">
                    {brandNames.join("، ")}
                  </bdi>
                </span>
              )}
            </div>
          )}
        </header>

      {/* 2-Side Master-Detail Body */}
      <div className="flex flex-col md:flex-row min-h-[360px]">
        {/* Right Sidebar: Section Subheadings */}
        <aside
          aria-label="بخش‌های اطلاعات دارو"
          className="w-full md:w-64 lg:w-72 shrink-0 border-b md:border-b-0 md:border-l border-[var(--color-border)] bg-slate-50/60 dark:bg-slate-900/30 p-3 space-y-1"
        >
          {(
            [
              { key: "moa", title: "مکانیسم اثر", icon: <Activity className="w-4 h-4" /> },
              { key: "indications", title: "موارد مصرف (اندیکاسیون‌ها)", icon: <Stethoscope className="w-4 h-4" /> },
              { key: "dosing", title: "دوزاژ و نحوه مصرف", icon: <Pill className="w-4 h-4" /> },
              { key: "renal_hepatic", title: "تعدیل دوز کلیوی و کبدی", icon: <HeartPulse className="w-4 h-4" /> },
              { key: "safety", title: "ایمنی دارو (منع مصرف، هشدارها و عوارض)", icon: <ShieldAlert className="w-4 h-4" /> },
              { key: "interactions", title: "تداخلات دارویی", icon: <AlertTriangle className="w-4 h-4" /> },
              { key: "monitoring", title: "پایش، مشاوره و مسمومیت", icon: <BookOpen className="w-4 h-4" /> },
              ...(treatmentEntities.length > 0
                ? [{ key: "treatments" as const, title: "پروتکل‌های درمانی مرتبط", icon: <Stethoscope className="w-4 h-4" /> }]
                : []),
            ] as const
          ).map((item) => {
            const isActive = activeSection === item.key;
            return (
              <button
                key={item.key}
                type="button"
                aria-pressed={isActive}
                onClick={() => setActiveSection((prev) => (prev === item.key ? null : item.key))}
                className={`w-full text-right px-3 py-2.5 rounded-[12px] text-xs font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                  isActive
                    ? "bg-teal-50 dark:bg-teal-950/50 text-[#008080] dark:text-teal-300 border border-[#008080]/25 shadow-xs"
                    : "text-[var(--color-text-secondary)] hover:bg-slate-100/80 dark:hover:bg-slate-800/50 border border-transparent"
                }`}
              >
                <span className="truncate">{item.title}</span>
                <ChevronLeft
                  className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                    isActive ? "text-[#008080] -translate-x-0.5" : "text-[var(--color-text-muted)]"
                  }`}
                />
              </button>
            );
          })}
        </aside>

        {/* Left Content Panel */}
        <div className="flex-1 min-w-0">
          {activeSection === null && (
            <div className="h-full min-h-[300px] flex flex-col items-center justify-center text-center p-8 text-[var(--color-text-muted)]">
              <div className="w-12 h-12 rounded-2xl bg-teal-50/70 dark:bg-teal-950/40 text-[#008080] flex items-center justify-center mb-3">
                <BookOpen className="w-6 h-6" />
              </div>
              <p className="text-sm font-semibold text-[var(--color-text-primary)] mb-1">
                بخش مورد نظر را انتخاب کنید
              </p>
              <p className="text-xs text-[var(--color-text-secondary)] max-w-xs">
                برای مشاهده جزئیات بالینی، یکی از زیرتیترهای سمت راست را انتخاب نمایید.
              </p>
            </div>
          )}

      {/* Section 1: Mechanism of Action (Always visible) */}
      {activeSection === "moa" && (
      <section className="p-5 md:p-6">
        <SectionHeader icon={<Activity className="w-5 h-5" />} title="مکانیسم اثر" />
        {moaSection?.content ? (
          <>
            <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
              {sanitizePocketDisplayText(moaSection.content)}
            </p>
            <ClinicalEvidencePanel
              supportingAssertionIds={moaSection.supportingAssertionIds}
              citations={moaSection.citations}
              isClinicallyVerified={moaSection.isClinicallyVerified}
            />
          </>
        ) : moaAssertions.length > 0 ? (
          <div className="space-y-3">
            {moaAssertions.map((a) => (
              <div key={a.id} className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                <p>{sanitizePocketDisplayText(a.statementText)}</p>
                <ClinicalEvidencePanel
                  supportingAssertionIds={[a.id]}
                  citations={a.citations ?? []}
                  isClinicallyVerified={a.isClinicallyVerified}
                />
              </div>
            ))}
          </div>
        ) : (
          <CompactEmptyNotice text="اطلاعات مکانیسم اثر تأییدشده ثبت نشده است" />
        )}
      </section>
      )}

      {/* Section 2: Indications (Always visible, from /related) */}
      {activeSection === "indications" && (
      <section className="p-5 md:p-6">
        <SectionHeader
          icon={<Stethoscope className="w-5 h-5" />}
          title="موارد مصرف (اندیکاسیون‌ها)"
          count={indicationEntities.length}
        />
        {isRelatedLoading ? (
          <p className="text-xs text-[var(--color-text-muted)]">در حال بارگذاری موارد مصرف...</p>
        ) : isRelatedError ? (
          <Alert variant="warning" title="خطا در دریافت موارد مصرف">
            <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
              <span>امکان دریافت بیماری‌های مرتبط در حال حاضر وجود ندارد.</span>
              {onRetryRelated && (
                <button
                  type="button"
                  onClick={onRetryRelated}
                  className="inline-flex items-center gap-1 font-semibold text-[#008080] hover:underline"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>تلاش مجدد</span>
                </button>
              )}
            </div>
          </Alert>
        ) : indicationEntities.length === 0 ? (
          <CompactEmptyNotice text="مورد مصرف مرتبطی ثبت نشده است" />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {indicationEntities.map((dis) => (
              <Link
                key={dis.id}
                to={`/pocket/disease/${dis.id}`}
                className="p-3.5 rounded-[12px] bg-slate-50/70 dark:bg-slate-900/40 border border-[var(--color-border)] hover:border-[#008080] transition-colors flex items-start justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[var(--color-text-primary)]">
                    {dis.titleFa}
                  </div>
                  {dis.titleEn && (
                    <div className="text-xs font-mono text-[var(--color-text-muted)]" dir="ltr">
                      {dis.titleEn}
                    </div>
                  )}
                  {dis.clinicalNotes && (
                    <p className="text-xs text-[var(--color-text-secondary)] mt-1.5 leading-relaxed">
                      {sanitizePocketDisplayText(dis.clinicalNotes)}
                    </p>
                  )}
                </div>
                <ArrowLeft className="w-4 h-4 text-[#008080] shrink-0 mt-1" />
              </Link>
            ))}
          </div>
        )}
      </section>
      )}

      {/* Section 3: Dosage (Always visible) */}
      {activeSection === "dosing" && (
      <section className="p-5 md:p-6">
        <SectionHeader icon={<Pill className="w-5 h-5" />} title="دوزاژ و نحوه مصرف" />

        {!adultDoseSection?.content &&
        !pediatricDoseSection?.content &&
        specializedData.dosingRules.length === 0 &&
        dosingAssertions.length === 0 ? (
          <CompactEmptyNotice text="اطلاعات دوزاژ تأییدشده ثبت نشده است" />
        ) : (
          <div className="space-y-5">
            {adultDoseSection?.content && (
              <div className="p-4 rounded-[12px] bg-slate-50/70 dark:bg-slate-900/40 border border-[var(--color-border)]">
                <h3 className="text-xs font-bold text-[var(--color-text-primary)] mb-1.5">دوز استاندارد بزرگسالان</h3>
                <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                  {sanitizePocketDisplayText(adultDoseSection.content)}
                </p>
                <ClinicalEvidencePanel
                  supportingAssertionIds={adultDoseSection.supportingAssertionIds}
                  citations={adultDoseSection.citations}
                  isClinicallyVerified={adultDoseSection.isClinicallyVerified}
                />
              </div>
            )}

            {pediatricDoseSection?.content && (
              <div className="p-4 rounded-[12px] bg-slate-50/80 dark:bg-slate-900/40 border border-[var(--color-border)]">
                <h3 className="text-xs font-bold text-[var(--color-text-secondary)] mb-1.5">
                  دوز کودکان
                </h3>
                <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                  {sanitizePocketDisplayText(pediatricDoseSection.content)}
                </p>
                <ClinicalEvidencePanel
                  supportingAssertionIds={pediatricDoseSection.supportingAssertionIds}
                  citations={pediatricDoseSection.citations}
                  isClinicallyVerified={pediatricDoseSection.isClinicallyVerified}
                />
              </div>
            )}

            {specializedData.dosingRules.length > 0 && (
              <div>
                <h3 className="text-xs font-bold text-[var(--color-text-secondary)] mb-2">
                  جدول رژیم‌های دوزاژ ساختاریافته
                </h3>
                <div className="overflow-x-auto rounded-[12px] border border-[var(--color-border)]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>جمعیت هدف</TableHead>
                        <TableHead>مقدار دوز</TableHead>
                        <TableHead>راه مصرف</TableHead>
                        <TableHead>تواتر</TableHead>
                        <TableHead>توضیحات</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {specializedData.dosingRules.map((rule, idx) => (
                        <TableRow key={`${rule.assertionId}-${idx}`}>
                          <TableCell className="text-xs font-medium whitespace-nowrap">
                            {rule.populationTier}
                          </TableCell>
                          <TableCell className="text-xs font-mono whitespace-nowrap" dir="ltr">
                            {rule.doseAmountMin}
                            {rule.doseAmountMax ? ` - ${rule.doseAmountMax}` : ""} {rule.doseUnit}
                          </TableCell>
                          <TableCell className="text-xs whitespace-nowrap">{rule.route}</TableCell>
                          <TableCell className="text-xs whitespace-nowrap">
                            {rule.frequency}
                          </TableCell>
                          <TableCell className="text-xs text-[var(--color-text-secondary)] min-w-[180px]">
                            {sanitizePocketDisplayText(rule.instructionsPersian)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <ClinicalEvidencePanel
                  supportingAssertionIds={Array.from(
                    new Set(specializedData.dosingRules.map((r) => r.assertionId)),
                  )}
                  citations={collectCitations(
                    assertions.filter((a) =>
                      specializedData.dosingRules.some((r) => r.assertionId === a.id),
                    ),
                  )}
                  isClinicallyVerified={true}
                />
              </div>
            )}

            {dosingAssertions.length > 0 &&
              !adultDoseSection?.content &&
              !pediatricDoseSection?.content &&
              specializedData.dosingRules.length === 0 && (
                <div className="space-y-3">
                  {dosingAssertions.map((a) => (
                    <div
                      key={a.id}
                      className="p-3.5 rounded-[12px] bg-slate-50/70 dark:bg-slate-900/40 border border-[var(--color-border)]"
                    >
                      <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                        {sanitizePocketDisplayText(a.statementText)}
                      </p>
                      <ClinicalEvidencePanel
                        supportingAssertionIds={[a.id]}
                        citations={a.citations ?? []}
                        isClinicallyVerified={a.isClinicallyVerified}
                      />
                    </div>
                  ))}
                </div>
              )}
          </div>
        )}
      </section>
      )}

      {/* Section 4: Dose Adjustments (Renal & Hepatic) */}
      {activeSection === "renal_hepatic" && (
      <section className="p-5 md:p-6">
        <SectionHeader icon={<HeartPulse className="w-5 h-5" />} title="تعدیل دوز کلیوی و کبدی" />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Renal */}
          <div className="p-4 rounded-[14px] bg-slate-50/60 dark:bg-slate-900/30 border border-[var(--color-border)]">
            <h3 className="text-sm font-bold text-[var(--color-text-primary)] mb-3">
              تنظیم دوز کلیوی
            </h3>
            {specializedData.renalAdjustments.length > 0 ? (
              <>
                <div className="overflow-x-auto rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>بازه (mL/min)</TableHead>
                        <TableHead>دوز تعدیل‌شده</TableHead>
                        <TableHead>توصیه بالینی</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {specializedData.renalAdjustments.map((adj, idx) => (
                        <TableRow key={`${adj.assertionId}-${idx}`}>
                          <TableCell className="text-xs font-mono whitespace-nowrap" dir="ltr">
                            {adj.tierMinMlMin} - {adj.tierMaxMlMin}
                          </TableCell>
                          <TableCell className="text-xs whitespace-nowrap">
                            {adj.adjustedDoseAmount
                              ? `${adj.adjustedDoseAmount} ${adj.adjustedDoseUnit ?? ""}`
                              : adj.percentageOfNormalDose
                              ? `${adj.percentageOfNormalDose}%`
                              : adj.adjustmentType}
                          </TableCell>
                          <TableCell className="text-xs text-[var(--color-text-secondary)]">
                            {sanitizePocketDisplayText(adj.clinicalGuidancePersian)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <ClinicalEvidencePanel
                  supportingAssertionIds={Array.from(
                    new Set(specializedData.renalAdjustments.map((r) => r.assertionId)),
                  )}
                  citations={collectCitations(
                    assertions.filter((a) =>
                      specializedData.renalAdjustments.some((r) => r.assertionId === a.id),
                    ),
                  )}
                  isClinicallyVerified={true}
                />
              </>
            ) : renalAssertions.length > 0 ? (
              <div className="space-y-3">
                {renalAssertions.map((a) => (
                  <div key={a.id} className="text-xs text-[var(--color-text-primary)] leading-relaxed">
                    <p>{sanitizePocketDisplayText(a.statementText)}</p>
                    <ClinicalEvidencePanel
                      supportingAssertionIds={[a.id]}
                      citations={a.citations ?? []}
                      isClinicallyVerified={a.isClinicallyVerified}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--color-text-muted)]">
                تنظیم دوز کلیوی ساختاریافته‌ای برای این دارو ثبت نشده است.
              </p>
            )}
          </div>

          {/* Hepatic */}
          <div className="p-4 rounded-[14px] bg-slate-50/60 dark:bg-slate-900/30 border border-[var(--color-border)]">
            <h3 className="text-sm font-bold text-[var(--color-text-primary)] mb-3">
              تنظیم دوز کبدی
            </h3>
            {specializedData.hepaticAdjustments.length > 0 ? (
              <>
                <div className="overflow-x-auto rounded-[10px] border border-[var(--color-border)] bg-[var(--color-surface)]">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Child-Pugh</TableHead>
                        <TableHead>اقدام</TableHead>
                        <TableHead>توصیه بالینی</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {specializedData.hepaticAdjustments.map((adj, idx) => (
                        <TableRow key={`${adj.assertionId}-${idx}`}>
                          <TableCell className="text-xs font-mono whitespace-nowrap" dir="ltr">
                            {adj.childPughClass}
                          </TableCell>
                          <TableCell className="text-xs whitespace-nowrap">
                            {adj.percentageDoseReduction
                              ? `کاهش ${adj.percentageDoseReduction}%`
                              : adj.adjustmentAction}
                          </TableCell>
                          <TableCell className="text-xs text-[var(--color-text-secondary)]">
                            {sanitizePocketDisplayText(adj.clinicalGuidancePersian)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <ClinicalEvidencePanel
                  supportingAssertionIds={Array.from(
                    new Set(specializedData.hepaticAdjustments.map((r) => r.assertionId)),
                  )}
                  citations={collectCitations(
                    assertions.filter((a) =>
                      specializedData.hepaticAdjustments.some((r) => r.assertionId === a.id),
                    ),
                  )}
                  isClinicallyVerified={true}
                />
              </>
            ) : hepaticAssertions.length > 0 ? (
              <div className="space-y-3">
                {hepaticAssertions.map((a) => (
                  <div key={a.id} className="text-xs text-[var(--color-text-primary)] leading-relaxed">
                    <p>{sanitizePocketDisplayText(a.statementText)}</p>
                    <ClinicalEvidencePanel
                      supportingAssertionIds={[a.id]}
                      citations={a.citations ?? []}
                      isClinicallyVerified={a.isClinicallyVerified}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--color-text-muted)]">
                تنظیم دوز کبدی ساختاریافته‌ای برای این دارو ثبت نشده است.
              </p>
            )}
          </div>
        </div>
      </section>
      )}

      {/* Section 5: Drug Safety (Always visible — Contraindications, Warnings, Adverse Effects) */}
      {activeSection === "safety" && (
      <section className="p-5 md:p-6">
        <SectionHeader
          icon={<ShieldAlert className="w-5 h-5 text-rose-600" />}
          title="ایمنی دارو (منع مصرف، هشدارها و عوارض)"
          count={specializedData.safetyProfiles.length + safetyAssertions.length}
        />

        {specializedData.safetyProfiles.length === 0 && safetyAssertions.length === 0 ? (
          <CompactEmptyNotice text="پروفایل ایمنی یا هشدار تأییدشده‌ای ثبت نشده است" />
        ) : (
          <div className="space-y-4">
            {specializedData.safetyProfiles.length > 0 && (
              <div className="space-y-2.5">
                {specializedData.safetyProfiles.map((sp, idx) => {
                  const sev = (sp.severity || "").toLowerCase();
                  const dotColor =
                    sev === "critical" || sev === "severe" || sev === "life_threatening" || sp.profileType.toLowerCase() === "contraindication"
                      ? "bg-rose-500"
                      : sev === "moderate"
                      ? "bg-amber-500"
                      : "bg-slate-400";
                  const sevTextColor =
                    sev === "critical" || sev === "severe" || sev === "life_threatening"
                      ? "text-rose-600 dark:text-rose-400 font-semibold"
                      : sev === "moderate"
                      ? "text-amber-600 dark:text-amber-400 font-semibold"
                      : "text-[var(--color-text-secondary)]";
                  const typeLabel = SAFETY_PROFILE_TYPE_LABELS[sp.profileType.toLowerCase()] ?? sp.profileType;
                  const sevLabel =
                    sev === "critical" || sev === "life_threatening"
                      ? "حیاتی / بحرانی"
                      : sev === "severe"
                      ? "شدید"
                      : sev === "moderate"
                      ? "متوسط"
                      : sev === "mild"
                      ? "خفیف"
                      : sp.severity;

                  return (
                  <div
                    key={`${sp.assertionId}-${idx}`}
                    className="p-3.5 rounded-[12px] bg-slate-50/70 dark:bg-slate-900/40 border border-[var(--color-border)]"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap mb-1.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
                        <span className="text-xs font-bold text-[var(--color-text-primary)]">
                          {sp.clinicalTerm}
                        </span>
                      </div>
                      <span className="text-[11px] text-[var(--color-text-muted)] font-medium shrink-0">
                        {typeLabel}
                        {sevLabel ? (
                          <>
                            {" • "}
                            <span className={sevTextColor}>{sevLabel}</span>
                          </>
                        ) : null}
                      </span>
                    </div>
                    {sp.clinicalManagementNotes && (
                      <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
                        {sanitizePocketDisplayText(sp.clinicalManagementNotes)}
                      </p>
                    )}
                    <ClinicalEvidencePanel
                      supportingAssertionIds={[sp.assertionId]}
                      citations={collectCitations(assertions.filter((a) => a.id === sp.assertionId))}
                      isClinicallyVerified={true}
                    />
                  </div>
                  );
                })}
              </div>
            )}

            {specializedData.safetyProfiles.length === 0 && safetyAssertions.length > 0 && (
              <div className="space-y-3">
                {safetyAssertions.map((a) => {
                  const isCritical = a.assertionType === "contraindication" || a.assertionType === "black_box_warning";
                  return (
                  <div
                    key={a.id}
                    className="p-3.5 rounded-[12px] bg-slate-50/70 dark:bg-slate-900/40 border border-[var(--color-border)]"
                  >
                    <div className="flex items-center gap-2 mb-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${isCritical ? "bg-rose-500" : "bg-amber-500"}`}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-bold text-[var(--color-text-primary)]">
                        {a.assertionType === "contraindication"
                          ? "مورد منع مصرف"
                          : a.assertionType === "black_box_warning"
                          ? "هشدار حیاتی"
                          : "هشدار ایمنی بالینی"}
                      </span>
                    </div>
                    <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                      {sanitizePocketDisplayText(a.statementText)}
                    </p>
                    <ClinicalEvidencePanel
                      supportingAssertionIds={[a.id]}
                      citations={a.citations ?? []}
                      isClinicallyVerified={a.isClinicallyVerified}
                    />
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
      )}

      {/* Section 6: Drug Interactions */}
      {activeSection === "interactions" && (
      <section className="p-5 md:p-6">
        <SectionHeader
          icon={<AlertTriangle className="w-5 h-5 text-amber-600" />}
          title="تداخلات دارویی"
          count={interactionEntities.length + interactionAssertions.length}
        />

        {interactionEntities.length === 0 && interactionAssertions.length === 0 ? (
          <CompactEmptyNotice text="تداخل دارویی تأییدشده‌ای ثبت نشده است" />
        ) : (
          <div className="space-y-4">
            {interactionEntities.length > 0 && (
              <div className="space-y-3">
                {interactionEntities.map((inter) => (
                  <div
                    key={inter.id}
                    className="p-4 rounded-[12px] bg-slate-50/70 dark:bg-slate-900/40 border border-[var(--color-border)]"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                      <Link
                        to={`/pocket/drug/${inter.id}`}
                        className="text-sm font-bold text-[var(--color-text-primary)] hover:text-[#008080] inline-flex items-center gap-2"
                      >
                        <span>{inter.titleFa}</span>
                        {inter.titleEn && (
                          <span className="text-xs font-mono text-[var(--color-text-muted)]" dir="ltr">
                            {inter.titleEn}
                          </span>
                        )}
                      </Link>
                      {renderSeverityBadge(inter.interactionSeverity)}
                    </div>

                    {inter.interactionConsequence ? (
                      <div className="space-y-1 text-xs text-[var(--color-text-secondary)] leading-relaxed">
                        <p>
                          <strong className="text-[var(--color-text-primary)]">پیامد بالینی: </strong>
                          {inter.interactionConsequence}
                        </p>
                        {inter.interactionManagement && (
                          <p>
                            <strong className="text-[var(--color-text-primary)]">اقدام مدیریتی: </strong>
                            {inter.interactionManagement}
                          </p>
                        )}
                      </div>
                    ) : (
                      inter.clinicalNotes && (
                        <p className="text-xs text-[var(--color-text-secondary)] leading-relaxed">
                          {sanitizePocketDisplayText(inter.clinicalNotes)}
                        </p>
                      )
                    )}
                  </div>
                ))}
              </div>
            )}

            {interactionAssertions.length > 0 && (
              <div className="space-y-3">
                {interactionAssertions.map((a) => (
                  <div
                    key={a.id}
                    className="p-3.5 rounded-[12px] bg-slate-50/70 dark:bg-slate-900/40 border border-[var(--color-border)]"
                  >
                    <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                      {sanitizePocketDisplayText(a.statementText)}
                    </p>
                    <ClinicalEvidencePanel
                      supportingAssertionIds={[a.id]}
                      citations={a.citations ?? []}
                      isClinicallyVerified={a.isClinicallyVerified}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
      )}

      {/* Section 7: Monitoring, Counseling & Toxicity (Tabs for clean mobile scannability) */}
      {activeSection === "monitoring" && (
      <section className="p-5 md:p-6">
        <SectionHeader icon={<BookOpen className="w-5 h-5" />} title="پایش، مشاوره و مسمومیت" />

        <div className="flex items-center gap-2 border-b border-[var(--color-border)] pb-3 mb-4 flex-wrap">
          <button
            type="button"
            onClick={() => setMonitoringTab("monitoring")}
            className={`px-3 py-1.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
              monitoringTab === "monitoring"
                ? "bg-[#008080] text-white"
                : "bg-slate-100 dark:bg-slate-800 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            پایش درمان
          </button>
          <button
            type="button"
            onClick={() => setMonitoringTab("counseling")}
            className={`px-3 py-1.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
              monitoringTab === "counseling"
                ? "bg-[#008080] text-white"
                : "bg-slate-100 dark:bg-slate-800 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            نکات مشاوره بیمار
          </button>
          <button
            type="button"
            onClick={() => setMonitoringTab("toxicity")}
            className={`px-3 py-1.5 rounded-[10px] text-xs font-semibold transition-colors cursor-pointer ${
              monitoringTab === "toxicity"
                ? "bg-[#008080] text-white"
                : "bg-slate-100 dark:bg-slate-800 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
            }`}
          >
            مسمومیت و مصرف بیش‌ازحد
          </button>
        </div>

        {monitoringTab === "monitoring" && (
          <div>
            {monitoringSection?.content ? (
              <>
                <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                  {sanitizePocketDisplayText(monitoringSection.content)}
                </p>
                <ClinicalEvidencePanel
                  supportingAssertionIds={monitoringSection.supportingAssertionIds}
                  citations={monitoringSection.citations}
                  isClinicallyVerified={monitoringSection.isClinicallyVerified}
                />
              </>
            ) : monitoringAssertions.length > 0 ? (
              <div className="space-y-3">
                {monitoringAssertions.map((a) => (
                  <div key={a.id} className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                    <p>{sanitizePocketDisplayText(a.statementText)}</p>
                    <ClinicalEvidencePanel
                      supportingAssertionIds={[a.id]}
                      citations={a.citations ?? []}
                      isClinicallyVerified={a.isClinicallyVerified}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <CompactEmptyNotice text="اطلاعات پایش درمان ثبت نشده است" />
            )}
          </div>
        )}

        {monitoringTab === "counseling" && (
          <div>
            {counselingSection?.content ? (
              <>
                <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                  {sanitizePocketDisplayText(counselingSection.content)}
                </p>
                <ClinicalEvidencePanel
                  supportingAssertionIds={counselingSection.supportingAssertionIds}
                  citations={counselingSection.citations}
                  isClinicallyVerified={counselingSection.isClinicallyVerified}
                />
              </>
            ) : counselingAssertions.length > 0 ? (
              <div className="space-y-3">
                {counselingAssertions.map((a) => (
                  <div key={a.id} className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                    <p>{sanitizePocketDisplayText(a.statementText)}</p>
                    <ClinicalEvidencePanel
                      supportingAssertionIds={[a.id]}
                      citations={a.citations ?? []}
                      isClinicallyVerified={a.isClinicallyVerified}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <CompactEmptyNotice text="نکات مشاوره‌ای بیمار ثبت نشده است" />
            )}
          </div>
        )}

        {monitoringTab === "toxicity" && (
          <div>
            {toxicitySection?.content ? (
              <>
                <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                  {sanitizePocketDisplayText(toxicitySection.content)}
                </p>
                <ClinicalEvidencePanel
                  supportingAssertionIds={toxicitySection.supportingAssertionIds}
                  citations={toxicitySection.citations}
                  isClinicallyVerified={toxicitySection.isClinicallyVerified}
                />
              </>
            ) : toxicityAssertions.length > 0 ? (
              <div className="space-y-3">
                {toxicityAssertions.map((a) => (
                  <div key={a.id} className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                    <p>{sanitizePocketDisplayText(a.statementText)}</p>
                    <ClinicalEvidencePanel
                      supportingAssertionIds={[a.id]}
                      citations={a.citations ?? []}
                      isClinicallyVerified={a.isClinicallyVerified}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <CompactEmptyNotice text="اطلاعات مسمومیت و اوردوز ثبت نشده است" />
            )}
          </div>
        )}
      </section>
      )}

      {/* Related Treatment Protocols (if any) */}
      {activeSection === "treatments" && treatmentEntities.length > 0 && (
        <section className="p-5 md:p-6">
          <SectionHeader
            icon={<Stethoscope className="w-5 h-5" />}
            title="پروتکل‌های درمانی مرتبط"
            count={treatmentEntities.length}
          />
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {treatmentEntities.map((tr) => (
              <Link
                key={tr.id}
                to={`/pocket/treatment/${tr.id}`}
                className="p-3.5 rounded-[12px] bg-slate-50/70 dark:bg-slate-900/40 border border-[var(--color-border)] hover:border-[#008080] transition-colors flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold text-[var(--color-text-primary)]">
                    {tr.titleFa}
                  </div>
                  {tr.titleEn && (
                    <div className="text-xs font-mono text-[var(--color-text-muted)]" dir="ltr">
                      {tr.titleEn}
                    </div>
                  )}
                </div>
                <ArrowLeft className="w-4 h-4 text-[#008080] shrink-0" />
              </Link>
            ))}
          </div>
        </section>
      )}
        </div>
      </div>
      </div>

      {/* Centralized Evidence & Citations Modal */}
      {isEvidenceModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="شواهد و منابع علمی"
          onClick={() => setIsEvidenceModalOpen(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[80vh] overflow-y-auto rounded-[20px] bg-[var(--color-surface)] border border-[var(--color-border)] shadow-2xl p-5 md:p-6"
            dir="rtl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-[var(--color-border)]">
              <div className="flex items-center gap-2">
                <BookOpen className="w-5 h-5 text-[#008080]" />
                <h2 className="text-base md:text-lg font-bold text-[var(--color-text-primary)]">
                  شواهد و منابع علمی ({toPersianDigits(allCitations.length)} منبع)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsEvidenceModalOpen(false)}
                className="text-xs font-semibold px-3 py-1.5 rounded-[10px] bg-slate-100 dark:bg-slate-800 text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] cursor-pointer"
              >
                بستن
              </button>
            </div>

            {allCitations.length === 0 ? (
              <p className="text-xs text-[var(--color-text-muted)] py-6 text-center">
                منبع مکتوب برای این دارو ثبت نشده است.
              </p>
            ) : (
              <ul className="space-y-3">
                {allCitations.map((c, idx) => (
                  <li
                    key={`${c.sourceTitle}-${idx}`}
                    className="p-3.5 rounded-[14px] bg-slate-50/70 dark:bg-slate-900/40 border border-[var(--color-border)] text-xs space-y-1"
                  >
                    <div className="font-semibold text-[var(--color-text-primary)]">
                      {c.sourceTitle}
                    </div>
                    {(c.publisher || c.publicationDate || c.locationReference) && (
                      <div className="text-[var(--color-text-muted)]">
                        {[c.publisher, c.publicationDate, c.locationReference]
                          .filter(Boolean)
                          .join(" • ")}
                      </div>
                    )}
                    {c.canonicalUrl && (
                      <a
                        href={c.canonicalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block text-[#008080] hover:underline font-medium"
                        dir="ltr"
                      >
                        {c.canonicalUrl}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
