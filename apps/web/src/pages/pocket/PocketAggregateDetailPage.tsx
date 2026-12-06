import React, { useMemo, useState } from "react";
import { useParams, Link } from "react-router-dom";
import {
  Layers,
  FileText,
  Activity,
  AlertTriangle,
  Clock,
  Pill,
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronLeft,
} from "lucide-react";
import { toPersianDigits } from "@avana/domain";
import {
  PocketPageHeader,
  AggregateTypeBadge,
  AssertionCard,
  ClinicalEvidencePanel,
  PocketRelatedEntitiesSection,
  DrugMonographView,
  VerificationBadge,
  sanitizePocketDisplayText,
} from "../../components/pocket/index.js";
import { BidiText } from "../../components/pocket/BidiText.js";
import {
  Skeleton,
  Alert,
  EmptyState,
  Card,
} from "../../components/ui/index.js";
import {
  CLINICAL_AGGREGATE_TYPES,
  type ClinicalAggregateType,
} from "../../lib/api/pocket.js";
import { usePocketConsumption } from "../../hooks/usePocketConsumption.js";
import { usePocketAggregateMetadata } from "../../hooks/usePocketAggregateMetadata.js";
import { usePocketClinicalProfile } from "../../hooks/usePocketClinicalProfile.js";
import { usePocketRelatedEntities } from "../../hooks/usePocketRelatedEntities.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG_REGEX = /^[a-zA-Z0-9_.-]+$/;

const PILLAR_METADATA_CONFIG: Record<
  ClinicalAggregateType,
  {
    classificationLabel: string;
    summaryLabel: string;
  }
> = {
  drug: {
    classificationLabel: "رده دارویی",
    summaryLabel: "مکانیسم اثر",
  },
  disease: {
    classificationLabel: "کد طبقه‌بندی (ICD-10)",
    summaryLabel: "تعریف و پاتوفیزیولوژی",
  },
  treatment: {
    classificationLabel: "مدالیته و نوع درمان",
    summaryLabel: "استراتژی درمانی و فارماکولوژیک",
  },
  emergency: {
    classificationLabel: "رده و سطح تریاژ",
    summaryLabel: "راهنمای فوری تریاژ و مدیریت بحران",
  },
};

interface AssertionSectionMeta {
  key: string;
  title: string;
  order: number;
}

const ASSERTION_SECTION_MAP: Readonly<Record<string, AssertionSectionMeta>> = {
  general_info: { key: "overview", title: "اطلاعات پایه و کلیات", order: 1 },
  general_information: { key: "overview", title: "اطلاعات پایه و کلیات", order: 1 },
  definition: { key: "definition", title: "تعریف و کلیات", order: 1 },
  epidemiology: { key: "epidemiology", title: "اپیدمیولوژی", order: 2 },
  etiology: { key: "etiology", title: "اتیولوژی و علل", order: 3 },
  pathophysiology: { key: "pathophysiology", title: "پاتوفیزیولوژی", order: 4 },
  risk_factors: { key: "risk_factors", title: "عوامل خطر", order: 5 },
  clinical_manifestations: { key: "manifestations", title: "تظاهرات بالینی", order: 6 },
  diagnosis: { key: "diagnosis", title: "تشخیص و معیارهای تشخیصی", order: 7 },
  differential_diagnosis: { key: "differential", title: "تشخیص افتراقی", order: 8 },
  investigations: { key: "investigations", title: "بررسی‌های پاراکلینیک", order: 9 },
  mechanism_of_action: { key: "mechanism", title: "مکانیسم اثر و فارماکولوژی", order: 10 },
  pharmacology_mechanism: { key: "mechanism", title: "مکانیسم اثر و فارماکولوژی", order: 10 },
  treatment: { key: "treatment", title: "درمان", order: 11 },
  treatment_strategy: { key: "treatment_strategy", title: "استراتژی درمان", order: 11 },
  first_line_therapy: { key: "first_line", title: "درمان خط اول", order: 12 },
  alternative_therapy: { key: "alternative", title: "درمان‌های جایگزین", order: 13 },
  treatment_algorithm: { key: "algorithm", title: "الگوریتم درمان", order: 14 },
  dosing: { key: "dosing", title: "دوزاژ و نحوه مصرف", order: 15 },
  dosing_rule: { key: "dosing", title: "دوزاژ و نحوه مصرف", order: 15 },
  renal_adjustment: { key: "adjustments", title: "تنظیم دوز کلیوی و کبدی", order: 16 },
  hepatic_adjustment: { key: "adjustments", title: "تنظیم دوز کلیوی و کبدی", order: 16 },
  therapeutic_monitoring: { key: "monitoring", title: "پایش بالینی و آزمایشگاهی", order: 17 },
  treatment_response: { key: "response", title: "پاسخ به درمان", order: 18 },
  emergency: { key: "emergency", title: "پروتکل و اقدامات اورژانس", order: 19 },
  emergency_protocol: { key: "emergency", title: "پروتکل و اقدامات اورژانس", order: 19 },
  emergency_triage: { key: "emergency", title: "تریاژ و ارزیابی اولیه اورژانس", order: 19 },
  emergency_medication: { key: "emergency_meds", title: "داروهای اورژانس", order: 20 },
  warning_signs: { key: "warning_signs", title: "علائم هشدار", order: 21 },
  post_stabilization: { key: "post_stabilization", title: "مراقبت‌های پس از پایدارسازی", order: 22 },
  complications: { key: "complications", title: "عوارض", order: 23 },
  prognosis: { key: "prognosis", title: "پیش‌آگهی", order: 24 },
  follow_up: { key: "follow_up", title: "پیگیری بیمار", order: 25 },
  contraindication: { key: "safety", title: "هشدارها، موارد منع مصرف و ایمنی", order: 26 },
  safety_warning: { key: "safety", title: "هشدارها، موارد منع مصرف و ایمنی", order: 26 },
  black_box_warning: { key: "safety", title: "هشدارها، موارد منع مصرف و ایمنی", order: 26 },
  pregnancy_lactation: { key: "special_populations", title: "جمعیت‌های ویژه (بارداری و شیردهی)", order: 27 },
  special_populations: { key: "special_populations", title: "جمعیت‌های ویژه", order: 27 },
  toxicity_overdose: { key: "safety", title: "هشدارها، موارد منع مصرف و ایمنی", order: 26 },
  interaction: { key: "interaction", title: "تداخلات دارویی", order: 28 },
  drug_interaction: { key: "interaction", title: "تداخلات دارویی", order: 28 },
  high_risk_interaction: { key: "interaction", title: "تداخلات دارویی", order: 28 },
};

const OTHER_ASSERTION_SECTION: AssertionSectionMeta = {
  key: "other",
  title: "سایر شواهد علمی",
  order: 99,
};

function isNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const record = err as { status?: number; statusCode?: number };
  return record.status === 404 || record.statusCode === 404;
}

export function PocketAggregateDetailPage() {
  const { type: rawType, id: rawId } = useParams<{ type: string; id: string }>();
  const [showDetailedAssertions, setShowDetailedAssertions] = useState(false);
  const [activeSection, setActiveSection] = useState<string | null>(null);

  // 1. Upfront Route Parameter Validation
  const isValidType =
    rawType !== undefined &&
    CLINICAL_AGGREGATE_TYPES.includes(rawType as ClinicalAggregateType);
  const type = isValidType ? (rawType as ClinicalAggregateType) : "drug";

  const trimmedId = rawId ? rawId.trim() : "";
  const isValidIdentifier = Boolean(
    trimmedId &&
    trimmedId.length <= 255 &&
    (UUID_REGEX.test(trimmedId) || SLUG_REGEX.test(trimmedId)),
  );
  const isRouteValid = isValidType && isValidIdentifier;
  const aggregateId = isRouteValid ? trimmedId : undefined;

  const isDrugPillar = isRouteValid && type === "drug";
  const nonDrugAggregateId = isRouteValid && type !== "drug" ? aggregateId : undefined;

  // 2. Controlled Query Hooks (never execute on invalid routes)
  // Drug Monograph (Phase 2B): structured clinical profile
  const {
    data: drugProfile,
    isLoading: isDrugProfileLoading,
    error: drugProfileError,
    refetch: refetchDrugProfile,
  } = usePocketClinicalProfile("drug", isDrugPillar ? aggregateId : undefined, {
    enabled: isDrugPillar,
  });

  // Non-drug pillars (Disease, Treatment, Emergency): Phase 1 consumption & metadata
  const {
    data: consumptionData,
    isLoading: isConsumptionLoading,
    error: consumptionError,
    refetch: refetchConsumption,
  } = usePocketConsumption(type, nonDrugAggregateId);

  const {
    data: metadata,
    isLoading: isMetadataLoading,
    error: metadataError,
  } = usePocketAggregateMetadata(type, nonDrugAggregateId);

  // Structured Clinical Profile for Disease, Treatment, and Emergency pillars
  const { data: nonDrugProfile } = usePocketClinicalProfile(type, nonDrugAggregateId, {
    enabled: Boolean(nonDrugAggregateId),
  });

  // Fetch related clinical entities
  const {
    data: relatedData,
    isLoading: isRelatedLoading,
    error: relatedError,
    refetch: refetchRelated,
  } = usePocketRelatedEntities(type, aggregateId, {
    enabled: isRouteValid,
  });

  // Invalid Aggregate Type State
  if (!isValidType) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-8" dir="rtl">
        <Alert
          variant="error"
          title="نوع رکن بالینی نامعتبر است"
        >
          {`مقدار '${rawType}' در ارکان بالینی مجاز نیست. ارکان مجاز عبارتند از: ${CLINICAL_AGGREGATE_TYPES.join(", ")}`}
        </Alert>
        <div className="mt-4">
          <Link to="/pocket" className="text-xs font-semibold text-[#008080] hover:underline">
            بازگشت به خانه پاکت
          </Link>
        </div>
      </div>
    );
  }

  // Invalid Identifier State
  if (!isValidIdentifier) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-8" dir="rtl">
        <Alert
          variant="error"
          title="شناسه موجودیت بالینی نامعتبر است"
        >
          {`شناسه '${rawId}' یک شناسه معتبر بالینی (UUID یا اسلاگ) نیست.`}
        </Alert>
        <div className="mt-4 flex items-center gap-4">
          <Link to="/pocket/explorer" className="text-xs font-semibold text-[#008080] hover:underline">
            بازگشت به کاوشگر بالینی
          </Link>
          <span className="text-slate-300">|</span>
          <Link to="/pocket" className="text-xs text-[var(--color-text-secondary)] hover:underline">
            خانه پاکت
          </Link>
        </div>
      </div>
    );
  }

  const isLoading = isDrugPillar
    ? isDrugProfileLoading
    : isConsumptionLoading || isMetadataLoading;
  const isError = isDrugPillar
    ? Boolean(drugProfileError)
    : Boolean(consumptionError || metadataError);
  const notFound = isDrugPillar
    ? isNotFoundError(drugProfileError) || (!isLoading && !isError && !drugProfile)
    : isNotFoundError(consumptionError) ||
      isNotFoundError(metadataError) ||
      (!isLoading && !isError && !consumptionData);

  const assertionsList = consumptionData?.assertions ?? [];
  const groupedAssertions = useMemo(() => {
    const groupsMap = new Map<
      string,
      { meta: AssertionSectionMeta; items: typeof assertionsList }
    >();
    for (const item of assertionsList) {
      const normalizedType = item.assertionType?.trim().toLowerCase() ?? "";
      const meta = ASSERTION_SECTION_MAP[normalizedType] ?? OTHER_ASSERTION_SECTION;
      const existing = groupsMap.get(meta.key);
      if (existing) {
        existing.items.push(item);
      } else {
        groupsMap.set(meta.key, { meta, items: [item] });
      }
    }
    return Array.from(groupsMap.values()).sort((a, b) => a.meta.order - b.meta.order);
  }, [assertionsList]);

  if (isLoading) {
    return (
      <div className="max-w-5xl mx-auto px-4 py-6" dir="rtl">
        <div className="mb-6">
          <Skeleton height={28} width="40%" className="mb-2" />
          <Skeleton height={16} width="60%" />
        </div>
        <div className="p-6 rounded-[20px] bg-[var(--color-surface)] border border-[var(--color-border)] mb-6">
          <Skeleton height={24} width="30%" className="mb-3" />
          <Skeleton height={60} width="100%" className="mb-4" />
          <div className="flex gap-2">
            <Skeleton height={20} width={80} />
            <Skeleton height={20} width={120} />
          </div>
        </div>
        <div className="space-y-4">
          <Skeleton height={120} width="100%" />
          <Skeleton height={120} width="100%" />
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="max-w-4xl mx-auto px-4 py-8" dir="rtl">
        <EmptyState
          title="موجودیت بالینی مورد نظر یافت نشد"
          description="ممکن است این مدخل هنوز منتشر نشده باشد، در دسترس نباشد یا نشانی آن نادرست باشد."
          action={
            <Link
              to="/pocket/explorer"
              className="inline-flex items-center px-4 py-2 rounded-[10px] bg-[#008080] text-white text-xs font-semibold hover:bg-[#006666] transition-colors"
            >
              بازگشت به کاوشگر بالینی
            </Link>
          }
        />
      </div>
    );
  }

  if (isError || (!isDrugPillar && !consumptionData) || (isDrugPillar && !drugProfile)) {
    const errorMsg = isDrugPillar
      ? (drugProfileError as Error)?.message ||
        "خطا در برقراری ارتباط با سرویس بالینی. لطفاً مجدداً تلاش کنید."
      : (consumptionError as Error)?.message ||
        (metadataError as Error)?.message ||
        "خطا در برقراری ارتباط با سرویس بالینی. لطفاً مجدداً تلاش کنید.";

    return (
      <div className="max-w-4xl mx-auto px-4 py-8" dir="rtl">
        <Alert
          variant="error"
          title="خطا در بازیابی موجودیت بالینی"
        >
          {errorMsg}
        </Alert>
        <div className="mt-6 flex items-center gap-4">
          <button
            type="button"
            onClick={() => void (isDrugPillar ? refetchDrugProfile() : refetchConsumption())}
            className="text-xs font-semibold text-[#008080] hover:underline"
          >
            تلاش مجدد
          </button>
          <span className="text-slate-300">|</span>
          <Link to="/pocket/explorer" className="text-xs text-[var(--color-text-secondary)] hover:underline">
            بازگشت به کاوشگر
          </Link>
        </div>
      </div>
    );
  }

  if (isDrugPillar && drugProfile) {
    return (
      <DrugMonographView
        profile={drugProfile}
        relatedData={relatedData}
        isRelatedLoading={isRelatedLoading}
        isRelatedError={Boolean(relatedError)}
        onRetryRelated={() => void refetchRelated()}
      />
    );
  }

  if (!consumptionData) {
    return null;
  }

  const titlePersian = metadata?.nameFa || `موجودیت ${consumptionData.aggregateType}`;
  const titleEnglish = metadata?.nameEn;
  const classification = metadata?.classification;
  const summary = metadata?.summary;
  const currentVersion = consumptionData.currentVersion;
  const assertions = consumptionData.assertions;
  const pillarConfig = PILLAR_METADATA_CONFIG[consumptionData.aggregateType] ?? PILLAR_METADATA_CONFIG.drug;
  const verifiedAssertionsCount =
    nonDrugProfile?.evidence.totalVerifiedAssertions ??
    assertions.filter((a) => a.isClinicallyVerified).length;
  const hasVerifiedEvidence = verifiedAssertionsCount > 0;
  const latestVerifiedAt = assertions.find((a) => a.verifiedAt)?.verifiedAt ?? null;
  const clinicalSections = nonDrugProfile?.clinicalSections ?? [];
  const emergencySteps = nonDrugProfile?.specializedData.emergencySteps ?? [];
  const emergencyMedications = nonDrugProfile?.specializedData.emergencyMedications ?? [];

  const sidebarItems: Array<{ key: string; title: string; icon: React.ReactNode }> = [];
  for (const sec of clinicalSections) {
    sidebarItems.push({
      key: `sec:${sec.sectionKey}`,
      title: sec.titleFa,
      icon: <BookOpen className="w-4 h-4" />,
    });
  }
  if (summary && clinicalSections.length === 0) {
    sidebarItems.push({
      key: "summary",
      title: pillarConfig.summaryLabel,
      icon: <Activity className="w-4 h-4" />,
    });
  }
  if (emergencySteps.length > 0) {
    sidebarItems.push({
      key: "emergency_steps",
      title: "الگوریتم بالینی و مداخلات فوری",
      icon: <AlertTriangle className="w-4 h-4" />,
    });
  }
  if (emergencyMedications.length > 0) {
    sidebarItems.push({
      key: "emergency_meds",
      title: "داروهای اورژانس و دوزاژ",
      icon: <Pill className="w-4 h-4" />,
    });
  }
  sidebarItems.push({
    key: "assertions",
    title: "شواهد و بیانیه‌های علمی معتبر",
    icon: <FileText className="w-4 h-4" />,
  });
  sidebarItems.push({
    key: "related",
    title: "موجودیت‌های بالینی مرتبط",
    icon: <Layers className="w-4 h-4" />,
  });

  return (
    <div className="max-w-5xl mx-auto px-4 py-6" dir="rtl">
      {/* Breadcrumbs & Back Navigation */}
      <nav
        aria-label="راهنمای مسیر"
        className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-[var(--color-text-muted)]"
      >
        <Link
          to="/pocket/explorer"
          className="inline-flex items-center gap-1 font-medium hover:text-[var(--color-primary)] transition-colors shrink-0 whitespace-nowrap"
        >
          <span>بازگشت به کاوشگر</span>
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
        <span className="font-semibold text-[var(--color-text-primary)]">{titlePersian}</span>
      </nav>

      {/* Unified Aggregate Detail Container */}
      <div className="rounded-[20px] bg-[var(--color-surface)] border border-[var(--color-border)] shadow-xs divide-y divide-[var(--color-border)]">
        {/* Cohesive Identity Header */}
        <header className="p-5 md:p-6 bg-gradient-to-l from-[#008080]/[0.05] via-transparent to-transparent">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-baseline gap-2.5 flex-wrap">
                <h1 className="text-2xl md:text-3xl font-extrabold text-[var(--color-text-primary)] tracking-tight">
                  {titlePersian}
                </h1>
                {titleEnglish && (
                  <bdi
                    className="text-sm md:text-base font-mono text-[var(--color-text-muted)] [unicode-bidi:isolate] break-words"
                    dir="ltr"
                  >
                    {titleEnglish}
                  </bdi>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <AggregateTypeBadge type={consumptionData.aggregateType} size="md" iconOnly />
              <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-[var(--color-text-secondary)] font-mono font-medium border border-slate-200 dark:border-slate-700 whitespace-nowrap">
                <Layers className="w-3 h-3 text-[#008080]" />
                نسخه {toPersianDigits(currentVersion)}
              </span>
              <VerificationBadge
                isVerified={hasVerifiedEvidence}
                verifiedAt={latestVerifiedAt}
                size="md"
                className="whitespace-nowrap"
              />
            </div>
          </div>

          {classification && (
            <div className="mt-3.5 pt-3.5 border-t border-[var(--color-border)]/70 flex items-center gap-2.5 flex-wrap">
              <span className="text-xs font-semibold px-3 py-1 rounded-full bg-slate-100/90 dark:bg-slate-800/80 text-[var(--color-text-secondary)] border border-[var(--color-border)] max-w-full break-words leading-relaxed">
                {pillarConfig.classificationLabel}: <BidiText text={classification} />
              </span>
            </div>
          )}
        </header>

        {/* 2-Side Master-Detail Body */}
        <div className="flex flex-col md:flex-row min-h-[360px]">
          {/* Right Sidebar: Section Subheadings */}
          <aside
            aria-label="بخش‌های اطلاعات بالینی"
            className="w-full md:w-64 lg:w-72 shrink-0 border-b md:border-b-0 md:border-l border-[var(--color-border)] bg-slate-50/60 dark:bg-slate-900/30 p-3 space-y-1"
          >
            {sidebarItems.map((item) => {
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
          <div className="flex-1 min-w-0 p-5 md:p-6">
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

            {/* Summary (fallback when structured clinicalSections are not present) */}
            {activeSection === "summary" && summary && clinicalSections.length === 0 && (
              <div>
                <div className="text-xs font-semibold text-[var(--color-text-secondary)] mb-1.5 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-[#008080]" />
                  <span>{pillarConfig.summaryLabel}</span>
                </div>
                <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                  {sanitizePocketDisplayText(summary)}
                </p>
              </div>
            )}

            {/* Selected Structured Clinical Section */}
            {activeSection?.startsWith("sec:") && (() => {
              const sec = clinicalSections.find((s) => `sec:${s.sectionKey}` === activeSection);
              if (!sec) return null;
              return (
                <div>
                  <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
                    <h2 className="text-base md:text-lg font-bold text-[var(--color-text-primary)]">
                      {sec.titleFa}
                    </h2>
                    {!sec.isClinicallyVerified && (
                      <VerificationBadge isVerified={false} size="sm" iconOnly />
                    )}
                  </div>
                  {sec.content && (
                    <p className="text-sm text-[var(--color-text-primary)] leading-relaxed">
                      {sanitizePocketDisplayText(sec.content)}
                    </p>
                  )}
                  <ClinicalEvidencePanel
                    supportingAssertionIds={sec.supportingAssertionIds}
                    citations={sec.citations}
                    isClinicallyVerified={sec.isClinicallyVerified}
                  />
                </div>
              );
            })()}

      {/* Emergency Clinical Algorithm & Immediate Interventions */}
      {type === "emergency" && emergencySteps.length > 0 && (
        <section aria-label="الگوریتم بالینی و اقدامات فوری اورژانس" className="mb-8">
          <Card className="p-5 md:p-6 rounded-[18px] bg-[var(--color-surface)] border border-rose-200/80 dark:border-rose-900/50 shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-rose-600" />
                <h2 className="text-base md:text-lg font-bold text-[var(--color-text-primary)]">
                  الگوریتم بالینی و مداخلات فوری
                </h2>
              </div>
              <span className="text-xs font-mono px-2.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 whitespace-nowrap">
                {toPersianDigits(emergencySteps.length)} مرحله
              </span>
            </div>
            <div className="space-y-3">
              {emergencySteps.map((step) => (
                <div
                  key={`${step.assertionId}-${step.stepOrder}`}
                  className={`p-4 rounded-[14px] border ${
                    step.isCriticalImmediate
                      ? "bg-rose-50/60 dark:bg-rose-950/20 border-rose-300/70 dark:border-rose-800/60"
                      : "bg-slate-50/70 dark:bg-slate-900/40 border-[var(--color-border)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap mb-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-[#008080] text-white text-xs font-bold">
                        {toPersianDigits(step.stepOrder)}
                      </span>
                      <h3 className="text-sm font-bold text-[var(--color-text-primary)]">
                        {sanitizePocketDisplayText(step.actionTitle)}
                      </h3>
                      {step.isCriticalImmediate && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-rose-600 text-white">
                          اقدام حیاتی فوری
                        </span>
                      )}
                    </div>
                    {step.targetTimeWindowMinutes !== null && (
                      <span className="inline-flex items-center gap-1 text-xs text-[var(--color-text-muted)]">
                        <Clock className="w-3.5 h-3.5 text-[#008080]" />
                        <span>پنجره زمانی: {toPersianDigits(step.targetTimeWindowMinutes)} دقیقه</span>
                      </span>
                    )}
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--color-text-primary)] leading-relaxed">
                    {sanitizePocketDisplayText(step.actionDetails)}
                  </p>
                  <ClinicalEvidencePanel
                    supportingAssertionIds={[step.assertionId]}
                    citations={
                      assertions.find((a) => a.id === step.assertionId)?.citations ?? []
                    }
                    isClinicallyVerified={true}
                  />
                </div>
              ))}
            </div>
          </Card>
        </section>
      )}

      {/* Emergency Medications */}
      {type === "emergency" && emergencyMedications.length > 0 && (
        <section aria-label="داروهای اورژانس و دوزاژ" className="mb-8">
          <Card className="p-5 md:p-6 rounded-[18px] bg-[var(--color-surface)] border border-[var(--color-border)] shadow-xs space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <Pill className="w-5 h-5 text-[#008080]" />
                <h2 className="text-base md:text-lg font-bold text-[var(--color-text-primary)]">
                  داروهای اورژانس و دوزاژ
                </h2>
              </div>
              <span className="text-xs font-mono px-2.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/40 text-[#008080] dark:text-teal-300 border border-teal-200 dark:border-teal-800 whitespace-nowrap">
                {toPersianDigits(emergencyMedications.length)} دارو
              </span>
            </div>
            <div className="space-y-3">
              {emergencyMedications.map((med, idx) => (
                <div
                  key={`${med.assertionId}-${med.drugId}-${idx}`}
                  className="p-4 rounded-[14px] bg-slate-50/70 dark:bg-slate-900/40 border border-[var(--color-border)] space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <Link
                      to={`/pocket/drug/${med.drugId}`}
                      className="text-sm font-bold text-[var(--color-text-primary)] hover:text-[#008080] inline-flex items-center gap-1.5"
                    >
                      <span>{med.drugNameFa}</span>
                      {med.drugNameEn && (
                        <span className="text-xs font-mono text-[var(--color-text-muted)]" dir="ltr">
                          ({med.drugNameEn})
                        </span>
                      )}
                      <ArrowLeft className="w-3.5 h-3.5 text-[#008080]" />
                    </Link>
                    <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/40 text-[#008080] dark:text-teal-300 border border-teal-200 dark:border-teal-800" dir="ltr">
                      {med.doseAmount} {med.doseUnit} · {med.route}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-[var(--color-text-secondary)]">
                    {med.administrationRate && (
                      <div>
                        <span className="text-[var(--color-text-muted)]">سرعت تجویز: </span>
                        <span className="font-semibold text-[var(--color-text-primary)]">{med.administrationRate}</span>
                      </div>
                    )}
                    {med.dilutionInstructions && (
                      <div>
                        <span className="text-[var(--color-text-muted)]">رقیق‌سازی: </span>
                        <span className="font-semibold text-[var(--color-text-primary)]">{med.dilutionInstructions}</span>
                      </div>
                    )}
                    {med.maxEmergencyDose && (
                      <div>
                        <span className="text-[var(--color-text-muted)]">حداکثر دوز اورژانس: </span>
                        <span className="font-semibold text-[var(--color-text-primary)]" dir="ltr">{med.maxEmergencyDose}</span>
                      </div>
                    )}
                  </div>
                  {med.criticalPrecautions && (
                    <p className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50/50 dark:bg-rose-950/20 p-2.5 rounded-lg border border-rose-200/60 dark:border-rose-900/40">
                      احتیاط حیاتی: {med.criticalPrecautions}
                    </p>
                  )}
                  <ClinicalEvidencePanel
                    supportingAssertionIds={[med.assertionId]}
                    citations={
                      assertions.find((a) => a.id === med.assertionId)?.citations ?? []
                    }
                    isClinicallyVerified={true}
                  />
                </div>
              ))}
            </div>
          </Card>
        </section>
      )}

      {/* Published Assertions Section (Grouped by Explicit assertionType) */}
      {activeSection === "assertions" && (
      <section aria-label="بیانیه‌های علمی معتبر">
        <div className="flex items-center justify-between gap-2 mb-5 flex-wrap">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-[#008080]" />
            <h2 className="text-lg font-bold text-[var(--color-text-primary)]">
              شواهد و بیانیه‌های علمی معتبر
            </h2>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/40 text-[#008080] dark:text-teal-300 font-mono whitespace-nowrap">
              {toPersianDigits(assertions.length)} بیانیه مصوب
            </span>
            {clinicalSections.length > 0 && assertions.length > 0 && (
              <button
                type="button"
                onClick={() => setShowDetailedAssertions((prev) => !prev)}
                aria-expanded={showDetailedAssertions}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#008080] hover:underline cursor-pointer"
              >
                <span>{showDetailedAssertions ? "بستن فهرست بیانیه‌ها" : "مشاهده فهرست بیانیه‌ها"}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${showDetailedAssertions ? "rotate-180" : ""}`}
                />
              </button>
            )}
          </div>
        </div>

        {assertions.length === 0 ? (
          <EmptyState
            title="هیچ بیانیه علمی فعالی برای این موجودیت ثبت نشده است"
            description="این موجودیت در پایگاه دانش وجود دارد، اما در حال حاضر بیانیه بالینی معتبری برای نمایش در دسترس نیست."
          />
        ) : (clinicalSections.length === 0 || showDetailedAssertions) && (
          <div className="space-y-6">
            {groupedAssertions.map((group) => (
              <div key={group.meta.key} className="space-y-3">
                <h3 className="text-sm font-bold text-[var(--color-text-primary)] flex items-center gap-2 border-b border-[var(--color-border)] pb-2">
                  <span className="w-2 h-2 rounded-full bg-[#008080]" />
                  <span>{group.meta.title}</span>
                  <span className="text-xs font-mono text-[var(--color-text-muted)] font-normal">
                    ({toPersianDigits(group.items.length)})
                  </span>
                </h3>
                <div className="space-y-4">
                  {group.items.map((assertion) => (
                    <AssertionCard key={assertion.id} assertion={assertion} />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
      )}

      {/* Related Clinical Entities Section (Multi-group, Independent State) */}
      {activeSection === "related" && (
      <PocketRelatedEntitiesSection
        groups={relatedData?.groups}
        isLoading={isRelatedLoading}
        isError={Boolean(relatedError)}
        error={relatedError as Error | null}
        onRetry={() => void refetchRelated()}
      />
      )}
          </div>
        </div>
      </div>
    </div>
  );
}
