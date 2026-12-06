/**
 * Shared Persian formatters for AVANA Pocket clinical metadata and scope fields.
 */

const JURISDICTION_LABELS: Readonly<Record<string, string>> = {
  ir: "ایران (IR)",
  iran: "ایران",
  us: "ایالات متحده (US)",
  usa: "ایالات متحده (US)",
  eu: "اروپا (EU)",
  uk: "بریتانیا (UK)",
  global: "بین‌المللی",
  international: "بین‌المللی",
};

const TARGET_POPULATION_LABELS: Readonly<Record<string, string>> = {
  adult: "بزرگسالان",
  adults: "بزرگسالان",
  pediatric: "کودکان",
  pediatrics: "کودکان",
  children: "کودکان",
  neonate: "نوزادان",
  neonates: "نوزادان",
  infant: "شیرخواران",
  infants: "شیرخواران",
  geriatric: "سالمندان",
  elderly: "سالمندان",
  pregnant: "بارداری",
  pregnancy: "بارداری",
  lactation: "شیردهی",
  breastfeeding: "شیردهی",
  all: "همه گروه‌های سنی",
  general: "عمومی",
};

const CLINICAL_SETTING_LABELS: Readonly<Record<string, string>> = {
  outpatient: "سرپایی",
  ambulatory: "سرپایی",
  inpatient: "بستری",
  hospital: "بیمارستانی",
  icu: "مراقبت‌های ویژه (ICU)",
  emergency: "اورژانس",
  ed: "اورژانس",
  er: "اورژانس",
  primary_care: "مراقبت‌های اولیه",
  all: "همه محیط‌های بالینی",
  general: "عمومی",
};

function lookupLocalizedLabel(
  value: string | null | undefined,
  map: Readonly<Record<string, string>>,
): string {
  if (!value) return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  const normalized = trimmed.toLowerCase().replace(/[\s-]+/g, "_");
  return map[normalized] ?? map[trimmed.toLowerCase()] ?? trimmed;
}

export function formatJurisdiction(value: string | null | undefined): string {
  return lookupLocalizedLabel(value, JURISDICTION_LABELS);
}

export function formatTargetPopulation(value: string | null | undefined): string {
  return lookupLocalizedLabel(value, TARGET_POPULATION_LABELS);
}

export function formatClinicalSetting(value: string | null | undefined): string {
  return lookupLocalizedLabel(value, CLINICAL_SETTING_LABELS);
}

const ASSERTION_TYPE_LABELS: Readonly<Record<string, string>> = {
  general_info: "اطلاعات پایه و کلیات",
  general_information: "اطلاعات پایه و کلیات",
  definition: "تعریف و کلیات",
  epidemiology: "اپیدمیولوژی",
  etiology: "اتیولوژی و علل",
  pathophysiology: "پاتوفیزیولوژی",
  risk_factors: "عوامل خطر",
  clinical_manifestations: "تظاهرات بالینی",
  diagnosis: "تشخیص و معیارهای تشخیصی",
  differential_diagnosis: "تشخیص افتراقی",
  investigations: "بررسی‌های پاراکلینیک",
  mechanism_of_action: "مکانیسم اثر",
  pharmacology_mechanism: "مکانیسم اثر و فارماکولوژی",
  treatment: "درمان",
  treatment_strategy: "استراتژی درمان",
  first_line_therapy: "درمان خط اول",
  alternative_therapy: "درمان‌های جایگزین",
  treatment_algorithm: "الگوریتم درمان",
  dosing: "دوزاژ و نحوه مصرف",
  dosing_rule: "دوزاژ و نحوه مصرف",
  renal_adjustment: "تنظیم دوز کلیوی",
  hepatic_adjustment: "تنظیم دوز کبدی",
  therapeutic_monitoring: "پایش بالینی و آزمایشگاهی",
  counseling: "نکات مشاوره‌ای بیمار",
  counseling_points: "نکات مشاوره‌ای بیمار",
  treatment_response: "پاسخ به درمان",
  emergency: "پروتکل اورژانس",
  emergency_protocol: "پروتکل اورژانس",
  emergency_triage: "تریاژ و ارزیابی اولیه",
  emergency_medication: "داروی اورژانس",
  warning_signs: "علائم هشدار",
  post_stabilization: "مراقبت‌های پس از پایدارسازی",
  complications: "عوارض",
  prognosis: "پیش‌آگهی",
  follow_up: "پیگیری بیمار",
  contraindication: "مورد منع مصرف",
  safety_warning: "هشدار ایمنی بالینی",
  black_box_warning: "هشدار حیاتی",
  pregnancy_lactation: "بارداری و شیردهی",
  special_populations: "جمعیت‌های ویژه",
  toxicity_overdose: "مسمومیت و مصرف بیش‌ازحد",
  interaction: "تداخل دارویی",
  drug_interaction: "تداخل دارویی",
  high_risk_interaction: "تداخل دارویی پرخطر",
};

export function formatAssertionType(value: string | null | undefined): string {
  return lookupLocalizedLabel(value, ASSERTION_TYPE_LABELS);
}

const DIALYSIS_SETTING_LABELS: Readonly<Record<string, string>> = {
  none: "بدون دیالیز",
  hemodialysis: "همودیالیز",
  hd: "همودیالیز",
  peritoneal_dialysis: "دیالیز صفاقی",
  crrt: "دیالیز مداوم (CRRT)",
};

export function formatDialysisSetting(value: string | null | undefined): string {
  return lookupLocalizedLabel(value, DIALYSIS_SETTING_LABELS);
}

const ADJUSTMENT_ACTION_LABELS: Readonly<Record<string, string>> = {
  dose_reduction: "کاهش دوز",
  reduce: "کاهش دوز",
  interval_extension: "افزایش فاصله مصرف",
  contraindicated: "منع مصرف",
  avoid: "پرهیز از مصرف",
  no_adjustment: "بدون نیاز به تغییر",
  caution: "مصرف با احتیاط",
};

export function formatAdjustmentAction(value: string | null | undefined): string {
  return lookupLocalizedLabel(value, ADJUSTMENT_ACTION_LABELS);
}

const HAS_SYNTHETIC_TAG_RE =
  /(?:\[(?:DEMO\s*-\s*)?synthetic_dataset\]|\bsynthetic_dataset[-_]?)/i;

/**
 * Strips internal dataset-marker tags (e.g. `[synthetic_dataset]`,
 * `[DEMO - synthetic_dataset]`, `synthetic_dataset-`) from user-visible UI
 * text while leaving underlying database metadata and normal strings untouched.
 */
export function sanitizePocketDisplayText(value: string | null | undefined): string {
  if (!value) return "";
  if (!HAS_SYNTHETIC_TAG_RE.test(value)) return value;
  return value
    .replace(/\[(?:DEMO\s*-\s*)?synthetic_dataset\]\s*/gi, "")
    .replace(/\bsynthetic_dataset[-_]?/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const POCKET_DISPLAY_TEXT_KEYS = new Set<string>([
  "title",
  "titleFa",
  "titleEn",
  "name",
  "nameFa",
  "nameEn",
  "displayName",
  "description",
  "summary",
  "content",
  "statementText",
  "sourceTitle",
  "publisher",
  "editionOrVersion",
  "locationReference",
  "clinicalNotes",
  "clinicalReviewNotes",
  "discrepancyDescription",
  "resolutionNotes",
  "reason",
  "actionTitle",
  "actionDetails",
  "instructionsPersian",
  "clinicalGuidancePersian",
  "clinicalManagementNotes",
  "clinicalConsequencePersian",
  "managementActionPersian",
  "dosingSummary",
  "matchedTerm",
  "matchedText",
  "conflictSubject",
  "reviewNotes",
]);

/**
 * Recursively sanitizes user-visible display fields in Pocket API payloads
 * while preserving internal identifiers and metadata (`id`, `slug`, `code`,
 * `assertionKey`, `licenseType`, `status`, etc.).
 */
export function sanitizePocketApiPayload<T>(payload: T): T {
  if (payload === null || payload === undefined || typeof payload !== "object") {
    return payload;
  }
  if (Array.isArray(payload)) {
    return payload.map((item) => sanitizePocketApiPayload(item)) as unknown as T;
  }
  if (payload instanceof Date) {
    return payload;
  }

  const record = payload as Record<string, unknown>;
  let changed = false;
  const next: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(record)) {
    if (typeof val === "string" && POCKET_DISPLAY_TEXT_KEYS.has(key)) {
      const cleaned = sanitizePocketDisplayText(val);
      if (cleaned !== val) changed = true;
      next[key] = cleaned;
    } else if (val !== null && typeof val === "object") {
      const sanitizedChild = sanitizePocketApiPayload(val);
      if (sanitizedChild !== val) changed = true;
      next[key] = sanitizedChild;
    } else {
      next[key] = val;
    }
  }

  return (changed ? next : payload) as T;
}

