/**
 * Comprehensive 42-emergency synthetic local demo dataset for AVANA Pocket.
 * Each emergency includes immediate triage, escalation criteria, ordered
 * emergency steps, and emergency medications linked to real demo drugs.
 *
 * NOTE: Marked as synthetic local demo data; not intended for live clinical use.
 */

export interface EmergencyStepSeed {
  stepOrder: number;
  actionTitle: string;
  actionDetails: string;
  targetTimeWindowMinutes: number | null;
  isCriticalImmediate: boolean;
}

export interface EmergencyMedSeed {
  drugSlug: string;
  stepOrder: number;
  doseAmount: string;
  doseUnit: string;
  route: string;
  administrationRate: string;
  dilutionInstructions: string;
  maxEmergencyDose: string;
  criticalPrecautions: string;
}

export interface EmergencySeed {
  slug: string;
  titleEn: string;
  titleFa: string;
  conditionType: string;
  immediateTriageGuidance: string;
  referralAndEscalationCriteria: string;
  status: "published" | "draft";
  steps: EmergencyStepSeed[];
  meds: EmergencyMedSeed[];
}

interface CompactEmergencyInput {
  slug: string;
  en: string;
  fa: string;
  cond: string;
  triage: string;
  esc: string;
  steps: Array<[string, string, number | null, boolean]>;
  meds: Array<{
    drug: string;
    dose: string;
    unit: string;
    route: string;
    rate: string;
    dil: string;
    max: string;
    prec: string;
  }>;
  status?: "published" | "draft";
}

function buildEmergency(c: CompactEmergencyInput): EmergencySeed {
  return {
    slug: `pocket-demo-emergency-${c.slug}`,
    titleEn: c.en,
    titleFa: c.fa,
    conditionType: c.cond,
    immediateTriageGuidance: c.triage,
    referralAndEscalationCriteria: c.esc,
    status: c.status ?? "published",
    steps: c.steps.map(([title, details, mins, crit], idx) => ({
      stepOrder: idx + 1,
      actionTitle: title,
      actionDetails: details,
      targetTimeWindowMinutes: mins,
      isCriticalImmediate: crit,
    })),
    meds: c.meds.map((m, idx) => ({
      drugSlug: `pocket-demo-drug-${m.drug}`,
      stepOrder: idx + 1,
      doseAmount: m.dose,
      doseUnit: m.unit,
      route: m.route,
      administrationRate: m.rate,
      dilutionInstructions: m.dil,
      maxEmergencyDose: m.max,
      criticalPrecautions: m.prec,
    })),
  };
}

const COMPACT_EMERGENCIES: CompactEmergencyInput[] = [
  // 1-3: Original 3 preserved
  {
    slug: "anaphylaxis",
    en: "Anaphylaxis",
    fa: "آنافیلاکسی حاد",
    cond: "Allergic / Immunological",
    triage: "تزریق فوری اپی‌نفرین عضلانی (۰.۳ تا ۰.۵ میلی‌گرم از محلول ۱:۱۰۰۰) در قسمت قدامی-خارجی ران؛ بررسی راه هوایی و اکسیژن با جریان بالا.",
    esc: "در صورت انسداد راه هوایی (استریدور)، هیپوتانسیون مقاوم به دو دوز اپی‌نفرین IM یا نیاز به انفوزیون وریدی، کد احیا و انتقال فوری به ICU.",
    steps: [
      ["تزریق فوری اپی‌نفرین عضلانی", "تزریق ۰.۳ تا ۰.۵ میلی‌گرم اپی‌نفرین ۱:۱۰۰۰ در عضله قدامی-خارجی ران و حذف عامل محرک.", 1, true],
      ["حفظ راه هوایی، اکسیژن و وضعیت خوابیده", "قرار دادن بیمار به پشت با بالا بردن پاها (در نبود دیسترس تنفسی)، اکسیژن ۱۰۰٪ و رگ‌گیری مطمئن.", 3, true],
      ["احیای مایع و تکرار اپی‌نفرین در صورت نیاز", "تکرار اپی‌نفرین IM هر ۵ تا ۱۵ دقیقه و انفوزیون ۱ تا ۲ لیتر نرمال سالین در هیپوتانسیون.", 10, true],
      ["درمان‌های کمکی (آنتی‌هیستامین، استروئید، برونکودیلاتور)", "تجویز فاموتیدین/آنتی‌هیستامین H1 و هیدروکورتیزون یا سالبوتامول در برونکواسپاسم.", 20, false],
    ],
    meds: [
      { drug: "epinephrine", dose: "0.50", unit: "mg", route: "IM", rate: "Stat bolus", dil: "Undiluted 1:1000 (1 mg/mL)", max: "0.5 mg/dose q5-15min", prec: "هرگز در آنافیلاکسی تزریق عضلانی را به تاخیر نیندازید." },
      { drug: "hydrocortisone", dose: "100.00", unit: "mg", route: "IV", rate: "Slow IV push", dil: "NS or D5W", max: "200 mg", prec: "جایگزین اپی‌نفرین نیست؛ فقط داروی کمکی است." },
    ],
  },
  {
    slug: "hypoglycemia",
    en: "Severe Hypoglycemia",
    fa: "هیپوگلیسمی شدید",
    cond: "Metabolic / Endocrine",
    triage: "بررسی فوری قند خون مویرگی (< 70 mg/dL با افت هوشیاری یا < 54)؛ در بیمار هوشیار کربوهیدرات خوراکی ۱۵-۲۰ گرم، در بیمار غیرهوشیار دکستروز ۵۰٪ وریدی.",
    esc: "در صورت عدم بازگشت هوشیاری طی ۱۵ دقیقه یا هیپوگلیسمی ناشی از سولفونیل‌اوره/انسولین طولانی‌اثر، بستری و پایش ۲۴ ساعته.",
    steps: [
      ["تأیید قند خون و ارزیابی سطح هوشیاری", "اندازه‌گیری فوری گلوکومتر و بررسی راه هوایی در بیمار لتارژیک.", 1, true],
      ["تجویز دکستروز وریدی یا گلوکاگون", "در نبود هوشیاری: ۲۵ گرم دکستروز (۵۰ میلی‌لیتر DW50% یا ۲۵۰ میلی‌لیتر DW10%) وریدی؛ در نبود رگ: گلوکاگون ۱ میلی‌گرم IM.", 3, true],
      ["پایش مجدد قند خون پس از ۱۵ دقیقه", "تکرار گلوکومتر هر ۱۵ دقیقه و تکرار دوز در صورت قند زیر ۷۰.", 15, false],
      ["تغذیه تکمیلی و بررسی علت", "تغذیه کربوهیدرات پیچیده پس از بیداری و بررسی مسمومیت سولفونیل‌اوره (نیاز به اکتروتید).", 30, false],
    ],
    meds: [
      { drug: "octreotide", dose: "50.00", unit: "mcg", route: "SC/IV", rate: "q6h-q8h", dil: "NS", max: "100 mcg/dose", prec: "در هیپوگلیسمی مقاوم ناشی از سولفونیل‌اوره تجویز شود." },
    ],
  },
  {
    slug: "status-epilepticus",
    en: "Status Epilepticus",
    fa: "استاتوس اپیلپتیکوس (صرع پایدار)",
    cond: "Neurological",
    triage: "تثبیت ABC، اکسیژن، اندازه‌گیری قند خون، و تجویز فوری بنزودیازپین (لورازپام ۴ میلی‌گرم وریدی یا میدازولام ۱۰ میلی‌گرم عضلانی) طی ۵ دقیقه اول.",
    esc: "اگر تشنج پس از دو دوز بنزودیازپین و بارگیری داروی خط دوم ادامه یافت، انتوباسیون و انتقال فوری به ICU برای انفوزیون بیهوشی.",
    steps: [
      ["تثبیت ABC و چک قند خون", "حفظ راه هوایی، اکسیژن‌تراپی، پالس‌اکسیمتری و گلوکومتر فوری.", 2, true],
      ["خط اول: بنزودیازپین فوری (دقیقه ۵ تا ۲۰)", "لورازپام ۴ میلی‌گرم وریدی آهسته (تکرار یک‌بار پس از ۵ دقیقه) یا میدازولام ۱۰ میلی‌گرم IM در نبود رگ.", 5, true],
      ["خط دوم: بارگیری ضدصرع غیربنزودیازپینی (دقیقه ۲۰ تا ۴۰)", "لوتیراستام ۶۰ میلی‌گرم/کیلوگرم (تا ۴۵۰۰ میلی‌گرم) یا والپروات ۴۰ میلی‌گرم/کیلوگرم یا فنی‌توئین ۲۰ میلی‌گرم/کیلوگرم وریدی.", 20, true],
      ["خط سوم: استاتوس مقاوم و ICU", "آماده‌سازی برای RSI، انتوباسیون و انفوزیون میدازولام یا پروپوفول با مانیتورینگ EEG.", 40, false],
    ],
    meds: [
      { drug: "lorazepam", dose: "4.00", unit: "mg", route: "IV", rate: "2 mg/min", dil: "1:1 with NS/D5W", max: "8 mg total", prec: "پایش دپرسیون تنفسی و افت فشار خون." },
      { drug: "levetiracetam", dose: "4500.00", unit: "mg", route: "IV", rate: "Over 10-15 min", dil: "100 mL NS", max: "4500 mg", prec: "۶۰ میلی‌گرم بر کیلوگرم تا سقف ۴۵۰۰ میلی‌گرم." },
    ],
  },

  // 4-42: 39 more comprehensive emergency scenarios
  {
    slug: "dka-hyperglycemic",
    en: "Diabetic Ketoacidosis (DKA)",
    fa: "کتوأسیدوز دیابتی (DKA)",
    cond: "Metabolic / Endocrine",
    triage: "احیای فوری مایعات وریدی (نرمال سالین ۱ لیتر در ساعت اول)، بررسی پتاسیم سرم پیش از شروع انسولین رگولار وریدی.",
    esc: "افت سطح هوشیاری، pH < 7.0، شوک یا نیاز به پایش ساعتی الکترولیت مستلزم بستری ICU است.",
    steps: [
      ["احیای مایع اولیه", "انفوزیون ۱۵ تا ۲۰ میلی‌لیتر/کیلوگرم نرمال سالین در ساعت اول.", 15, true],
      ["بررسی و اصلاح پتاسیم پیش از انسولین", "در K < 3.3 mEq/L، انسولین به تاخیر بیفتد و ابتدا پتاسیم جایگزین شود.", 20, true],
      ["شروع انفوزیون انسولین رگولار وریدی", "۰.۱ واحد/کیلوگرم/ساعت وریدی (با هدف افت قند ۵۰-۷۵ mg/dL/hr).", 30, true],
      ["افزودن دکستروز و بستن آنیون گپ", "وقتی قند به ۲۰۰ رسید، مایع حاوی DW5% اضافه شود تا کتوز برطرف گردد.", 120, false],
    ],
    meds: [
      { drug: "insulin-regular", dose: "0.10", unit: "units/kg/hr", route: "IV", rate: "Continuous infusion", dil: "100 units in 100 mL NS", max: "Titrated", prec: "تا زمان K ≥ 3.3 انسولین شروع نشود." },
    ],
  },
  {
    slug: "hhs-hyperosmolar",
    en: "Hyperosmolar Hyperglycemic State (HHS)",
    fa: "وضعیت هیپراسمولار هیپرگلیسمیک (HHS)",
    cond: "Metabolic / Endocrine",
    triage: "جبران تهاجمی‌تر حجم مایعات (نقص مایع اغلب ۸ تا ۱۰ لیتر است)، بررسی اسمولالیته و پتاسیم سرم.",
    esc: "بستری در بخش مراقبت‌های ویژه به دلیل ریسک بالای ادم مغزی، ترومبوز و اختلال هوشیاری.",
    steps: [
      ["احیای مایع وریدی فوری", "نرمال سالین ۱ تا ۱.۵ لیتر در ساعت اول و محاسبه سدیم تصحیح‌شده.", 15, true],
      ["کنترل پتاسیم و شروع انسولین با دوز پایین", "پس از شروع مایع و K ≥ 3.3، انفوزیون انسولین ۰.۰۵ تا ۰.۱ واحد/کیلوگرم/ساعت.", 45, true],
      ["جلوگیری از افت سریع اسمولالیته", "کاهش تدریجی قند و جایگزینی دکستروز در قند ۲۵۰-۳۰۰ mg/dL.", 120, false],
    ],
    meds: [
      { drug: "insulin-regular", dose: "0.05", unit: "units/kg/hr", route: "IV", rate: "Continuous", dil: "NS", max: "Titrated", prec: "افت سریع‌تر از ۳ mOsm/kg/hr خطر ادم مغزی دارد." },
      { drug: "enoxaparin", dose: "40.00", unit: "mg", route: "SC", rate: "Once daily", dil: "Prefilled", max: "40 mg", prec: "پروفیلاکسی VTE در نبود منع خونریزی." },
    ],
  },
  {
    slug: "acute-asthma-exacerbation",
    en: "Acute Severe Asthma Exacerbation",
    fa: "حمله حاد و شدید آسم",
    cond: "Respiratory",
    triage: "اکسیژن با هدف SpO2 ≥ 93-95%، سالبوتامول + ایپراتروپیوم استنشاقی مکرر، و کورتیکواستروئید سیستمیک طی ساعت اول.",
    esc: "عدم پاسخ به برونکودیلاتورها، قفسه سینه خاموش، خستگی تنفسی یا بالا رفتن PaCO2 نیازمند منیزیم سولفات IV و ICU.",
    steps: [
      ["اکسیژن‌تراپی و ارزیابی شدت", "پالس‌اکسیمتری و اکسیژن تا SpO2 93-95%؛ بررسی علائم تهدیدکننده حیات.", 3, true],
      ["سالبوتامول و ایپراتروپیوم نبولایز/اسپری", "سالبوتامول ۲.۵-۵ میلی‌گرم + ایپراتروپیوم ۰.۵ میلی‌گرم هر ۲۰ دقیقه تا ۳ دوز.", 10, true],
      ["کورتیکواستروئید سیستمیک زودرس", "پردنیزولون ۴۰-۵۰ میلی‌گرم خوراکی یا متیل‌پردنیزولون ۴۰-۸۰ میلی‌گرم وریدی.", 30, true],
      ["منیزیم سولفات وریدی در حمله شدید مقاوم", "۲ گرم منیزیم سولفات وریدی طی ۲۰ دقیقه در صورت عدم پاسخ اولیه.", 45, false],
    ],
    meds: [
      { drug: "salbutamol", dose: "5.00", unit: "mg", route: "Inhalation", rate: "q20min x3", dil: "Nebulizer NS", max: "Continuous in ICU", prec: "پایش تاکی‌کاردی و هیپوکالمی." },
      { drug: "ipratropium-bromide", dose: "0.50", unit: "mg", route: "Inhalation", rate: "q20min x3", dil: "Mixed with salbutamol", max: "1.5 mg/hr", prec: "محافظت از چشم حین نبولایز." },
    ],
  },
  {
    slug: "acs-stemi",
    en: "Acute Coronary Syndrome (STEMI)",
    fa: "انفارکتوس حاد میوکارد (STEMI)",
    cond: "Cardiovascular",
    triage: "نوار قلب ۱۲ اشتقاقی طی ۱۰ دقیقه از ورود، آسپرین جویدنی ۳۰۰ میلی‌گرم و فعال‌سازی کد PCI اولیه (هدف Door-to-Balloon < 90 دقیقه).",
    esc: "ارسال فوری به کت‌لب برای PCI اولیه؛ در صورت عدم دسترسی به PCI طی ۱۲۰ دقیقه، فیبرینولیتیک طی ۳۰ دقیقه.",
    steps: [
      ["ECG طی ۱۰ دقیقه و مانیتورینگ مداوم", "انجام نوار قلب ۱۲ اشتقاقی، اتصال دفیبریلاتور و رگ‌گیری.", 10, true],
      ["دارودرمانی ضدايسکمی و ضدپلاکت فوری", "آسپرین ۳۰۰ میلی‌گرم جویدنی + مهارکننده P2Y12 (کلوپیدوگرل ۳۰۰-۶۰۰ میلی‌گرم) + هپارین.", 15, true],
      ["خون‌رسانی مجدد (Reperfusion)", "انتقال فوری به کت‌لب برای PCI اولیه یا ترومبولیز در نبود کت‌لب.", 30, true],
    ],
    meds: [
      { drug: "aspirin", dose: "300.00", unit: "mg", route: "PO", rate: "Chewed stat", dil: "None", max: "325 mg", prec: "عدم خونریزی فعال." },
      { drug: "clopidogrel", dose: "600.00", unit: "mg", route: "PO", rate: "Loading stat", dil: "None", max: "600 mg", prec: "در صورت برنامه‌ریزی CABG فوری با جراح هماهنگ شود." },
    ],
  },
  {
    slug: "acs-nstemi",
    en: "Acute Coronary Syndrome (NSTEMI / Unstable Angina)",
    fa: "سندرم کرونری حاد (NSTEMI / آنژین ناپایدار)",
    cond: "Cardiovascular",
    triage: "ECG سریالی و تروپونین حساس، آسپرین + آنتی‌کوآگولانت (هپارین یا انوکسپارین) و کنترل درد با نیتروگلیسیرین.",
    esc: "ناپایداری همودینامیک، آریتمی بدخیم یا درد مقاوم نیازمند آنژیوگرافی فوری (<۲ ساعت).",
    steps: [
      ["ارزیابی خطر و تروپونین", "ECG طی ۱۰ دقیقه و محاسبه امتیاز GRACE/TIMI.", 10, true],
      ["آسپرین و ضدانعقاد", "آسپرین ۳۰۰ میلی‌گرم + انوکسپارین ۱ میلی‌گرم/کیلوگرم هر ۱۲ ساعت یا هپارین وریدی.", 20, true],
      ["نیتروگلیسیرین و استاتین با شدت بالا", "نیتروگلیسیرین در نبود هیپوتانسیون و انفارکتوس بطن راست + آتورواستاتین ۸۰ میلی‌گرم.", 30, false],
    ],
    meds: [
      { drug: "nitroglycerin", dose: "0.40", unit: "mg", route: "SL", rate: "q5min x3", dil: "None", max: "1.2 mg", prec: "منع مصرف در SBP < 90 یا مصرف اخیر سیلدنافیل." },
      { drug: "enoxaparin", dose: "1.00", unit: "mg/kg", route: "SC", rate: "q12h", dil: "Prefilled", max: "Weight-based", prec: "تنظیم در CrCl < 30." },
    ],
  },
  {
    slug: "acute-ischemic-stroke",
    en: "Acute Ischemic Stroke Code",
    fa: "کد سکته مغزی حاد ایسکمیک (Code Stroke)",
    cond: "Neurological",
    triage: "تعیین زمان دقیق آخرین وضعیت عادی (LKW)، گلوکومتر فوری و CT مغز بدون کنتراست طی ۲۰ دقیقه از ورود.",
    esc: "در بیمار واجد شرایط طی ۴.۵ ساعت اول ترومبولیز وریدی؛ در انسداد عروق بزرگ بررسی ترومبکتومی مکانیکی.",
    steps: [
      ["تثبیت ABC و گلوکومتر فوری", "رد هیپوگلیسمی مقلد سکته و تعیین امتیاز NIHSS.", 5, true],
      ["CT اسکن مغز بدون کنتراست", "رد خونریزی داخل جمجمه‌ای طی ۲۰ دقیقه از ورود.", 20, true],
      ["کنترل فشار خون و ترومبولیز", "پیش از ترومبولیز فشار < 185/110 باشد؛ اگر نامزد ترومبولیز نیست، فشار تا ۲۲۰/۱۲۰ پایین آورده نشود.", 45, true],
    ],
    meds: [
      { drug: "aspirin", dose: "300.00", unit: "mg", route: "PO/PR", rate: "Stat after CT", dil: "None", max: "325 mg", prec: "فقط پس از رد خونریزی در CT؛ در صورت دریافت ترومبولیز ۲۴ ساعت صبر شود." },
    ],
  },
  {
    slug: "hemorrhagic-stroke",
    en: "Intracerebral Hemorrhage (Hemorrhagic Stroke)",
    fa: "سکته مغزی هموراژیک (خونریزی داخل مغزی)",
    cond: "Neurological",
    triage: "حفظ راه هوایی، رد/معکوس‌سازی فوری ضدانعقادها، و کاهش کنترل‌شده فشار خون سیستولیک به حدود ۱۴۰ mmHg.",
    esc: "مشاوره فوری جراحی اعصاب و بستری در ICU اعصاب.",
    steps: [
      ["راه هوایی و تصویربرداری فوری", "CT مغز و بررسی سطح هوشیاری (GCS).", 15, true],
      ["معکوس‌سازی فوری ضدانعقاد", "در مصرف وارفارین: ویتامین K + 4F-PCC؛ در دابیگاتران: ایدروسزوماب.", 20, true],
      ["کاهش کنترل‌شده فشار خون", "کاهش تدریجی SBP به هدف ۱۴۰-۱۵۰ mmHg با داروهای وریدی قابل تیتره.", 30, false],
    ],
    meds: [
      { drug: "hydralazine", dose: "10.00", unit: "mg", route: "IV", rate: "Slow IV", dil: "NS", max: "20 mg", prec: "در نبود نیکاردیپین/لابتالول با احتیاط از افت ناگهانی فشار استفاده شود." },
    ],
  },
  {
    slug: "opioid-overdose",
    en: "Acute Opioid Overdose",
    fa: "مسمومیت حاد با اپیوئیدها",
    cond: "Toxicology",
    triage: "پشتیبانی فوری تهویه با بگ-ماسک و اکسیژن، و تجویز نالوکسان با هدف بازگشت تنفس خودبه‌خودی (نه لزوماً بیداری کامل).",
    esc: "در مسمومیت با اپیوئیدهای طولانی‌اثر (متادون)، انفوزیون مداوم نالوکسان و پایش حداقل ۶ تا ۱۲ ساعته در بخش.",
    steps: [
      ["تهویه فوری با بگ-ماسک و اکسیژن", "اولویت اول باز کردن راه هوایی و اکسیژن‌رسانی است.", 1, true],
      ["تجویز نالوکسان", "۰.۴ تا ۲ میلی‌گرم وریدی/عضلانی یا ۴ میلی‌گرم اسپری بینی؛ تکرار هر ۲-۳ دقیقه تا تنفس مؤثر.", 3, true],
      ["پایش عود دپرسیون تنفسی", "پایش حداقل ۲-۴ ساعت پس از آخرین دوز نالوکسان به دلیل نیمه‌عمر کوتاه آن.", 60, false],
    ],
    meds: [
      { drug: "naloxone", dose: "0.40", unit: "mg", route: "IV/IM", rate: "q2-3min PRN", dil: "NS", max: "10 mg", prec: "در بیماران وابسته با دوز کم (۰.۰۴-۰.۴) شروع شود تا محرومیت شدید رخ ندهد." },
    ],
  },
  {
    slug: "acetaminophen-overdose",
    en: "Acute Acetaminophen Poisoning",
    fa: "مسمومیت حاد با استامینوفن",
    cond: "Toxicology",
    triage: "تعیین زمان بلع و دوز، سطح سرمی استامینوفن در ساعت ۴ پس از بلع (نوموگرام Rumack-Matthew) و شروع NAC.",
    esc: "در صورت افزایش شدید ALT/AST، بالا رفتن INR (> 2.0)، اسیدوز یا آنسفالوپاتی کبدی، انتقال به مرکز پیوند کبد.",
    steps: [
      ["زغال فعال در بلع اخیر", "اگر < ۴ ساعت از بلع گذشته و بیمار هوشیار است، زغال فعال ۱ گرم/کیلوگرم.", 30, false],
      ["سنجش سطح استامینوفن و LFT/INR", "نمونه ساعت ۴ پس از بلع روی نوموگرام بررسی شود.", 60, true],
      ["شروع N-استیل‌سیستئین (NAC)", "در صورت عبور از خط درمان یا بلع >۸ ساعت با سمیت مشکوک، شروع فوری پروتکل ۲۱ ساعته IV NAC.", 60, true],
    ],
    meds: [
      { drug: "acetylcysteine", dose: "150.00", unit: "mg/kg", route: "IV", rate: "Loading over 60 min", dil: "200 mL D5W", max: "300 mg/kg total 21h", prec: "پایش واکنش آنافیلاکتوئید در ساعت اول انفوزیون." },
    ],
  },
  {
    slug: "severe-allergic-angioedema",
    en: "Severe Allergic Reaction / Airway Angioedema",
    fa: "واکنش آلرژیک شدید و آنژیوادم راه هوایی",
    cond: "Allergic / Immunological",
    triage: "ارزیابی فوری گرفتگی صدا، استریدور و تورم زبان؛ آماده‌سازی برای انتوباسیون زودرس پیش از انسداد کامل راه هوایی.",
    esc: "درگیری حنجره یا زبان نیازمند حضور فوری متخصص بیهوشی/اورژانس برای راه هوایی دشوار.",
    steps: [
      ["ارزیابی راه هوایی و قطع عامل مسبب", "بررسی زبان، اوولا و صدا؛ قطع ACEi یا آلرژن.", 2, true],
      ["اپی‌نفرین در صورت ماهیت آنافیلاکتیک", "۰.۳-۰.۵ میلی‌گرم IM در ران در صورت وجود کهیر/برونکواسپاسم/افت فشار.", 5, true],
      ["آنتی‌هیستامین و استروئید کمکی", "فاموتیدین ۲۰ میلی‌گرم IV + هیدروکورتیزون ۱۰۰ میلی‌گرم IV.", 15, false],
    ],
    meds: [
      { drug: "epinephrine", dose: "0.30", unit: "mg", route: "IM", rate: "Stat", dil: "1:1000", max: "0.5 mg", prec: "در آنژیوادم ناشی از ACEi پاسخ به اپی‌نفرین محدود است و حفظ راه هوایی اولویت دارد." },
      { drug: "famotidine", dose: "20.00", unit: "mg", route: "IV", rate: "Slow IV", dil: "20 mL NS", max: "40 mg", prec: "داروی کمکی." },
    ],
  },
  {
    slug: "septic-shock",
    en: "Septic Shock Resuscitation",
    fa: "احیای شوک سپتیک",
    cond: "Infectious / Critical Care",
    triage: "کشت خون پیش از آنتی‌بیوتیک (بدون تاخیر)، آنتی‌بیوتیک وسیع‌الطیف وریدی طی ۱ ساعت، بولوس کریستالوئید ۳۰ mL/kg و شروع نوراپی‌نفرین در افت فشار مقاوم.",
    esc: "نیاز به وازوپرسور، لاکتات بالا یا نارسایی تنفسی نیازمند بستری فوری ICU.",
    steps: [
      ["گرفتن کشت خون و لاکتات سرم", "۲ ست کشت خون و اندازه‌گیری لاکتات اولیه.", 15, true],
      ["آنتی‌بیوتیک وسیع‌الطیف طی ۱ ساعت اول", "تجویز فوری مروپنم یا پیپراسیلین-تازوباکتام + ونکومایسین بر اساس کانون مشکوک.", 45, true],
      ["احیای مایع ۳۰ mL/kg کریستالوئید", "انفوزیون کریستالوئید متعادل و ارزیابی پاسخ‌پذیری به مایع.", 60, true],
      ["شروع نوراپی‌نفرین برای MAP ≥ 65", "در صورت تداوم هیپوتانسیون شروع نوراپی‌نفرین وریدی.", 60, true],
    ],
    meds: [
      { drug: "norepinephrine", dose: "0.05", unit: "mcg/kg/min", route: "IV", rate: "Titrate to MAP >= 65", dil: "4 mg in 250 mL D5W", max: "3 mcg/kg/min", prec: "جبران حجم هم‌زمان و پایش محل رگ." },
      { drug: "meropenem", dose: "1000.00", unit: "mg", route: "IV", rate: "Over 30 min", dil: "100 mL NS", max: "2000 mg", prec: "تنظیم در نارسایی کلیه پس از دوز اول." },
    ],
  },
  {
    slug: "hypertensive-emergency",
    en: "Hypertensive Emergency (End-Organ Damage)",
    fa: "اورژانس فشار خون (با آسیب ارگان هدف)",
    cond: "Cardiovascular",
    triage: "فشار خون معمولاً > 180/120 همراه با آسیب حاد ارگان (ادم ریه، آنسفالوپاتی، دیسکسیون آئورت، AKI)؛ کاهش تدریجی MAP حداکثر ۲۵٪ در ساعت اول.",
    esc: "بستری ICU و پایش شریانی مداوم با داروهای وریدی قابل تیتره.",
    steps: [
      ["تمایز اورژانس واقعی از فوریت فشار خون", "بررسی علائم آسیب ارگان هدف (درد سینه، تنگی نفس، اختلال دید/عصبی، کراتینین).", 10, true],
      ["انتخاب داروی وریدی مناسب", "در ادم ریه: نیتروگلیسیرین + فوروزماید؛ در دیسکسیون آئورت: کاهش سریع SBP به ۱۰۰-۱۲۰ با بتابلوکر قبل از وازودیلاتور.", 20, true],
      ["جلوگیری از افت ناگهانی فشار", "کاهش MAP نه بیش از ۲۰-۲۵٪ در ساعت اول (بجز دیسکسیون آئورت).", 60, false],
    ],
    meds: [
      { drug: "nitroglycerin", dose: "10.00", unit: "mcg/min", route: "IV", rate: "Continuous", dil: "D5W/NS glass bottle", max: "200 mcg/min", prec: "مؤثر در ادم حاد ریه و ایسکمی قلبی." },
    ],
  },
  {
    slug: "acute-pulmonary-edema",
    en: "Acute Cardiogenic Pulmonary Edema",
    fa: "ادم حاد کاردیوژنیک ریه",
    cond: "Cardiovascular",
    triage: "وضعیت نشسته، اکسیژن و شروع سریع تهویه غیرتهاجمی (CPAP/BiPAP)، نیتروگلیسیرین وریدی و فوروزماید وریدی.",
    esc: "عدم پاسخ به NIV و دیورتیک، افت فشار (شوک کاردیوژنیک) نیازمند انتوباسیون و اینوتروپ.",
    steps: [
      ["وضعیت نشسته و شروع CPAP/BiPAP", "بهبود سریع اکسیژناسیون و کاهش پیش‌بار.", 5, true],
      ["وازودیلاتور (نیتروگلیسیرین) در فشار خون کافی", "اگر SBP > 100-110، نیتروگلیسیرین زیرزبانی و سپس انفوزیون وریدی.", 10, true],
      ["فوروزماید وریدی", "۴۰ تا ۸۰ میلی‌گرم فوروزماید وریدی برای دیورز.", 15, true],
    ],
    meds: [
      { drug: "furosemide", dose: "40.00", unit: "mg", route: "IV", rate: "Slow IV push", dil: "Undiluted", max: "200 mg", prec: "پایش برون‌ده ادراری و فشار خون." },
      { drug: "nitroglycerin", dose: "0.40", unit: "mg", route: "SL", rate: "q5min", dil: "None", max: "Infusion 200 mcg/min", prec: "کنترل فشار خون پیش از هر دوز." },
    ],
  },
  {
    slug: "cardiogenic-shock",
    en: "Cardiogenic Shock",
    fa: "شوک کاردیوژنیک",
    cond: "Cardiovascular",
    triage: "اکوکاردیوگرافی بالینی فوری، رگ‌گیری، پرهیز از مایع‌درمانی زیاد در صورت احتقان ریوی، شروع نوراپی‌نفرین و دوبوتامین.",
    esc: "انتقال فوری به ICU قلبی و ارزیابی کت‌لب/حمایت مکانیکی گردش خون (IABP/Impella).",
    steps: [
      ["تشخیص سریع و اکو بالینی", "ارزیابی عملکرد بطن چپ و رد تامپوناد یا پارگی سپتوم.", 10, true],
      ["نوراپی‌نفرین برای حفظ پرفیوژن", "تیتراسیون تا MAP ≥ 65 mmHg.", 15, true],
      ["افزودن دوبوتامین برای برون‌ده قلبی", "شروع ۲.۵-۵ mcg/kg/min پس از ثبات نسبی فشار.", 30, false],
    ],
    meds: [
      { drug: "norepinephrine", dose: "0.05", unit: "mcg/kg/min", route: "IV", rate: "Continuous", dil: "D5W", max: "2 mcg/kg/min", prec: "در افت فشار شدید خط اول است." },
      { drug: "dobutamine", dose: "5.00", unit: "mcg/kg/min", route: "IV", rate: "Continuous", dil: "D5W", max: "20 mcg/kg/min", prec: "پایش آریتمی و ایسکمی." },
    ],
  },
  {
    slug: "cardiac-arrest-vf-vt",
    en: "Cardiac Arrest (Shockable Rhythm: VF/pVT)",
    fa: "ایست قلبی با ریتم شوک‌پذیر (VF/pVT)",
    cond: "Cardiovascular / Resuscitation",
    triage: "شروع فوری CPR با کیفیت بالا، دفیبریلاسیون سریع، اپی‌نفرین ۱ میلی‌گرم IV هر ۳-۵ دقیقه و آمیودارون ۳۰۰ میلی‌گرم پس از شوک سوم.",
    esc: "در صورت ROSC، انتقال فوری به ICU، ECG ۱۲ اشتقاقی و ارزیابی کاتتریزاسیون کرونری.",
    steps: [
      ["شروع CPR و دفیبریلاسیون فوری", "ماساژ قفسه سینه با حداقل وقفه و شوک الکتریکی بلافاصله.", 1, true],
      ["تجویز اپی‌نفرین بعد از شوک دوم", "۱ میلی‌گرم اپی‌نفرین ۱:۱۰,۰۰۰ وریدی هر ۳ تا ۵ دقیقه.", 4, true],
      ["تجویز آمیودارون بعد از شوک سوم", "۳۰۰ میلی‌گرم آمیودارون وریدی بولوس (دوز دوم ۱۵۰ میلی‌گرم).", 6, true],
    ],
    meds: [
      { drug: "epinephrine", dose: "1.00", unit: "mg", route: "IV", rate: "Bolus q3-5min", dil: "1:10,000", max: "Per ACLS", prec: "شستشوی رگ با ۲۰ میلی‌لیتر سالین و بالا بردن دست." },
      { drug: "amiodarone", dose: "300.00", unit: "mg", route: "IV", rate: "Bolus", dil: "D5W", max: "450 mg", prec: "پس از شوک سوم در VF/pVT مقاوم." },
    ],
  },
  {
    slug: "hyperkalemia-emergency",
    en: "Severe Hyperkalemia with ECG Changes",
    fa: "هیپرکالمی شدید با تغییرات ECG",
    cond: "Metabolic / Renal",
    triage: "حفاظت فوری میوکارد با کلسیم گلوکونات وریدی، شیفت داخل سلولی پتاسیم با انسولین رگولار + دکستروز و سالبوتامول نبولایز.",
    esc: "عدم پاسخ به درمان طبی یا الیگوری/آنوری نیازمند همودیالیز اورژانسی است.",
    steps: [
      ["تثبیت فوری غشای قلب (دقیقه ۱-۳)", "۱۰ میلی‌لیتر کلسیم گلوکونات ۱۰٪ وریدی طی ۲-۳ دقیقه با مانیتورینگ ECG.", 3, true],
      ["شیفت داخل سلولی پتاسیم", "۱۰ واحد انسولین رگولار وریدی + ۲۵ گرم دکستروز (۵۰ میلی‌لیتر DW50%) + سالبوتامول نبولایز ۱۰-۲۰ میلی‌گرم.", 10, true],
      ["دفع پتاسیم از بدن", "فوروزماید وریدی (در نبود آنوری)، بایندر پتاسیم یا همودیالیز اورژانسی.", 30, false],
    ],
    meds: [
      { drug: "insulin-regular", dose: "10.00", unit: "units", route: "IV", rate: "IV push with D50W", dil: "Undiluted", max: "10 units/dose", prec: "حتماً همراه دکستروز ۵۰٪ تجویز و قند خون تا ۴ ساعت پایش شود." },
      { drug: "salbutamol", dose: "10.00", unit: "mg", route: "Inhalation", rate: "Over 10 min", dil: "NS", max: "20 mg", prec: "دوز بسیار بالاتر از دوز آسم است؛ پایش تاکی‌کاردی." },
    ],
  },
  {
    slug: "thyroid-storm",
    en: "Thyroid Storm",
    fa: "طوفان تیروئیدی (بحران تیروتوکسیکوز)",
    cond: "Metabolic / Endocrine",
    triage: "کنترل فوری تاکی‌کاردی با بتابلوکر، مهار سنتز هورمون با PTU دوز بالا، تجویز ید ۱ ساعت پس از PTU و هیدروکورتیزون وریدی.",
    esc: "بستری فوری ICU و درمان عامل برانگیزاننده (عفونت، تروما، قطع دارو).",
    steps: [
      ["بتابلوکر برای کنترل طوفان سمپاتیک", "پروپرانولول یا متوپرولول/اسمولول برای کنترل ضربان قلب.", 10, true],
      ["پروپیل‌تیواوراسیل (PTU) دوز بارگیری", "۵۰۰ تا ۱۰۰۰ میلی‌گرم خوراکی/لوله معده سپس ۲۵۰ میلی‌گرم هر ۴ ساعت.", 20, true],
      ["هیدروکورتیزون و محلول ید", "هیدروکورتیزون ۱۰۰ میلی‌گرم وریدی هر ۸ ساعت؛ محلول لوگول ۱ ساعت پس از PTU.", 60, false],
    ],
    meds: [
      { drug: "propylthiouracil", dose: "500.00", unit: "mg", route: "PO/NG", rate: "Loading stat", dil: "Crushed if NG", max: "1500 mg/day", prec: "ید حتماً حداقل ۱ ساعت بعد از PTU داده شود." },
      { drug: "hydrocortisone", dose: "100.00", unit: "mg", route: "IV", rate: "q8h", dil: "NS", max: "300 mg/day", prec: "کاهش تبدیل محیطی T4 به T3 و پوشش نارسایی نسبی آدرنال." },
    ],
  },
  {
    slug: "adrenal-crisis",
    en: "Acute Adrenal Crisis",
    fa: "بحران حاد آدرنال",
    cond: "Metabolic / Endocrine",
    triage: "شوک مقاوم به مایع و وازوپرسور همراه هیپوناترمی/هیپرکالمی؛ تزریق فوری ۱۰۰ میلی‌گرم هیدروکورتیزون وریدی و ۲-۳ لیتر نرمال سالین.",
    esc: "درمان بدون انتظار برای نتیجه آزمایش کورتیزول انجام شود؛ بستری ICU در ناپایداری همودینامیک.",
    steps: [
      ["تزریق فوری هیدروکورتیزون ۱۰۰ میلی‌گرم IV", "بدون انتظار برای تایید آزمایشگاهی تزریق شود.", 5, true],
      ["احیای سریع مایعات وریدی و دکستروز", "۱ تا ۳ لیتر نرمال سالین (و دکستروز در صورت هیپوگلیسمی).", 15, true],
      ["ادامه هیدروکورتیزون و یافتن عامل محرک", "۵۰ میلی‌گرم IV هر ۶ ساعت و درمان عفونت زمینه‌ای.", 60, false],
    ],
    meds: [
      { drug: "hydrocortisone", dose: "100.00", unit: "mg", route: "IV", rate: "Stat bolus", dil: "NS", max: "200-300 mg/day", prec: "حیات‌بخش؛ در شک بالینی به تعویق نیفتد." },
    ],
  },
  {
    slug: "upper-gi-bleeding",
    en: "Acute Upper Gastrointestinal Bleeding",
    fa: "خونریزی حاد دستگاه گوارش فوقانی",
    cond: "Gastrointestinal",
    triage: "دو رگ محیطی قطور، احیای مایع کریستالوئید، ترانسفوزیون محدود (هدف Hb 7-8)، پنتوپرازول وریدی و اکتروتید در شک به واریس.",
    esc: "اندوسکوپی اورژانسی طی ۱۲-۲۴ ساعت؛ در خونریزی حجیم هم‌زمان با ناپایداری، اندوسکوپی فوری و ICU.",
    steps: [
      ["احیای اولیه و دو رگ قطور", "تامین راه هوایی در هماتمز حجیم، نرمال سالین و ارسال کراس‌مچ.", 10, true],
      ["شروع PPI وریدی و اکتروتید (در سیروز)", "پنتوپرازول ۸۰ میلی‌گرم IV بولوس؛ در شک به واریس اکتروتید + سفتریاکسون.", 20, true],
      ["اندوسکوپی درمانی", "هماهنگی اندوسکوپی فوقانی طی ۲۴ ساعت (یا ۱۲ ساعت در واریس).", 60, false],
    ],
    meds: [
      { drug: "pantoprazole", dose: "80.00", unit: "mg", route: "IV", rate: "Bolus then 8 mg/hr", dil: "NS", max: "240 mg/day", prec: "ادامه به مدت ۷۲ ساعت در زخم‌های پرخطر." },
      { drug: "octreotide", dose: "50.00", unit: "mcg", route: "IV", rate: "Bolus then 50 mcg/hr", dil: "NS", max: "5 days", prec: "در بیماران سیروتیک یا مشکوک به واریس." },
    ],
  },
  {
    slug: "massive-pe",
    en: "High-Risk (Massive) Pulmonary Embolism",
    fa: "آمبولی ریه پرخطر (همراه با شوک)",
    cond: "Cardiovascular / Respiratory",
    triage: "اکسیژن، حمایت همودینامیک محتاطانه (پرهیز از مایع بیش‌ازحد)، هپارین وریدی فوری و ترومبولیز سیستمیک.",
    esc: "مشاوره فوری تیم پاسخ به آمبولی ریه (PERT) و ICU.",
    steps: [
      ["حمایت اکسیژن و همودینامیک", "اکسیژن برای SpO2 > 90% و نوراپی‌نفرین در هیپوتانسیون (تزریق مایع محدود ≤۵۰۰ mL).", 10, true],
      ["شروع فوری هپارین وریدی", "بولوس ۸۰ واحد/کیلوگرم و انفوزیون وریدی در نبود خونریزی فعال.", 15, true],
      ["ترومبولیز سیستمیک یا امبولکتومی", "تجویز آلتپلاز در نبود منع مصرف مطلق.", 30, true],
    ],
    meds: [
      { drug: "heparin", dose: "80.00", unit: "units/kg", route: "IV", rate: "Bolus then 18 U/kg/hr", dil: "NS", max: "Titrated by aPTT", prec: "بررسی سریع موانع ترومبولیز." },
    ],
  },
  {
    slug: "acute-copd-resp-failure",
    en: "COPD Exacerbation with Acute Hypercapnic Failure",
    fa: "تشدید COPD همراه با نارسایی هیپرکاپنیک تنفسی",
    cond: "Respiratory",
    triage: "اکسیژن کنترل‌شده (هدف SpO2 88-92%)، برونکودیلاتور نبولایز، استروئید سیستمیک و شروع سریع NIV (BiPAP).",
    esc: "کاهش هوشیاری، pH < 7.25 مقاوم به NIV یا ایست تنفسی نیازمند انتوباسیون.",
    steps: [
      ["اکسیژن کنترل‌شده و ABG", "تنظیم اکسیژن فقط تا SpO2 88-92%؛ انجام ABG.", 10, true],
      ["برونکودیلاتور و استروئید", "سالبوتامول + ایپراتروپیوم نبولایز و متیل‌پردنیزولون/پردنیزولون.", 15, true],
      ["شروع تهویه غیرتهاجمی (BiPAP)", "در صورت pH < 7.35 و PaCO2 > 45 یا دیسترس شدید.", 30, true],
    ],
    meds: [
      { drug: "salbutamol", dose: "2.50", unit: "mg", route: "Inhalation", rate: "q20min", dil: "NS", max: "Continuous", prec: "استفاده از هوای فشرده به جای اکسیژن ۱۰۰٪ برای نبولایزر در صورت امکان." },
      { drug: "methylprednisolone", dose: "40.00", unit: "mg", route: "IV", rate: "Once daily", dil: "NS", max: "125 mg", prec: "پایش قند خون." },
    ],
  },
  {
    slug: "acute-bacterial-meningitis-em",
    en: "Suspected Acute Bacterial Meningitis",
    fa: "مننژیت باکتریایی حاد مشکوک",
    cond: "Infectious / Neurological",
    triage: "گرفتن کشت خون، تزریق فوری دگزامتازون و آنتی‌بیوتیک وریدی (سفتریاکسون + ونکومایسین) پیش از تاخیر ناشی از CT یا LP.",
    esc: "بستری فوری، ایزولاسیون تنفسی و پایش مکرر GCS.",
    steps: [
      ["کشت خون و ارزیابی نیاز به CT قبل از LP", "در نبود نقص عصبی کانونی/پاپیل‌ادم/کما، LP فوری؛ در غیر این صورت ابتدا CT.", 15, true],
      ["دگزامتازون و آنتی‌بیوتیک فوری", "دگزامتازون ۱۰ میلی‌گرم IV هم‌زمان یا پیش از دوز اول سفتریاکسون ۲ گرم + ونکومایسین.", 30, true],
    ],
    meds: [
      { drug: "dexamethasone", dose: "10.00", unit: "mg", route: "IV", rate: "q6h", dil: "NS", max: "40 mg/day", prec: "اولین دوز هم‌زمان یا ۱۵ دقیقه قبل از آنتی‌بیوتیک." },
      { drug: "ceftriaxone", dose: "2000.00", unit: "mg", route: "IV", rate: "q12h", dil: "NS/D5W", max: "4000 mg/day", prec: "دوز مننژیتی دو برابر دوز معمول است." },
    ],
  },
  {
    slug: "warfarin-major-bleed",
    en: "Life-Threatening Warfarin-Associated Bleeding",
    fa: "خونریزی تهدیدکننده حیات ناشی از وارفارین",
    cond: "Hematological / Toxicology",
    triage: "قطع وارفارین، تزریق فوری ۱۰ میلی‌گرم ویتامین K1 وریدی آهسته و 4-Factor PCC بر اساس وزن و INR.",
    esc: "در خونریزی مغزی یا همودینامیک ناپایدار، بستری ICU و مشاوره جراحی/اندوسکوپی.",
    steps: [
      ["قطع وارفارین و کنترل خونریزی موضعی", "فشار مستقیم، دو رگ قطور و ارسال INR/گروه خونی.", 5, true],
      ["ویتامین K1 وریدی + 4F-PCC", "۱۰ میلی‌گرم ویتامین K وریدی طی ۱۰-۲۰ دقیقه به همراه 4F-PCC.", 20, true],
    ],
    meds: [
      { drug: "pantoprazole", dose: "80.00", unit: "mg", route: "IV", rate: "Stat if GI bleed", dil: "NS", max: "240 mg", prec: "در صورت خونریزی گوارشی هم‌زمان." },
    ],
  },
  {
    slug: "doac-major-bleed",
    en: "Life-Threatening DOAC-Associated Bleeding",
    fa: "خونریزی تهدیدکننده حیات ناشی از DOAC",
    cond: "Hematological / Toxicology",
    triage: "قطع آپیکسابان/ریواروکسابان/دابیگاتران، احیای مایع و خون، و تجویز آنتی‌دوت اختصاصی (ایدروسزوماب برای دابیگاتران؛ آندکسانت یا 4F-PCC برای مهارکننده‌های Xa).",
    esc: "مداخله اندوسکوپیک یا جراحی فوری و بستری ICU.",
    steps: [
      ["تعیین زمان آخرین دوز DOAC و عملکرد کلیه", "بررسی نوع DOAC، ساعت مصرف و کراتینین.", 10, true],
      ["تجویز عامل معکوس‌کننده", "ایدروسزوماب در دابیگاتران؛ 4F-PCC (۲۰۰۰ واحد) یا آندکسانت در آپیکسابان/ریواروکسابان.", 25, true],
    ],
    meds: [
      { drug: "omeprazole", dose: "40.00", unit: "mg", route: "PO/IV", rate: "Supportive", dil: "NS", max: "80 mg", prec: "در خونریزی گوارشی فوقانی پنتوپرازول IV ارجح است." },
    ],
  },
  {
    slug: "beta-blocker-overdose",
    en: "Severe Beta-Blocker Overdose",
    fa: "مسمومیت شدید با بتابلوکرها",
    cond: "Toxicology",
    triage: "برادی‌کاردی مقاوم و هیپوتانسیون؛ مایع وریدی، آتروپین، گلوکاگون وریدی دوز بالا و درمان انسولین-دوز-بالا (HIE).",
    esc: "در شوک مقاوم، بستری ICU، وازوپرسور و در نظر گرفتن ECMO.",
    steps: [
      ["ABC، مایع وریدی و آتروپین", "نرمال سالین و آتروپین ۰.۵-۱ میلی‌گرم وریدی (اغلب ناکافی است).", 5, true],
      ["گلوکاگون و انسولین دوز بالا (HIE)", "گلوکاگون ۳-۵ میلی‌گرم IV بولوس؛ سپس انفوزیون انسولین رگولار ۱ واحد/کیلوگرم/ساعت همراه گلوکز.", 20, true],
    ],
    meds: [
      { drug: "insulin-regular", dose: "1.00", unit: "units/kg/hr", route: "IV", rate: "High-dose insulin euglycemia", dil: "NS", max: "10 U/kg/hr", prec: "نیازمند انفوزیون هم‌زمان دکستروز و پایش ساعتی گلوکز و پتاسیم." },
    ],
  },
  {
    slug: "tca-overdose",
    en: "Tricyclic Antidepressant (TCA) Overdose",
    fa: "مسمومیت با ضدافسردگی‌های سه‌حلقه‌ای (TCA)",
    cond: "Toxicology",
    triage: "ECG فوری (QRS > 100 ms پیش‌بینی‌کننده تشنج و آریتمی)؛ سدیم بی‌کربنات وریدی بولوس و بنزودیازپین برای تشنج.",
    esc: "پهن شدن QRS، تشنج یا افت فشار نیازمند بستری ICU و مانیتورینگ تله‌متری.",
    steps: [
      ["ECG فوری و پایش ریتم", "بررسی QRS > 100 ms و موج R در aVR > 3 mm.", 5, true],
      ["تجویز سدیم بی‌کربنات وریدی", "۱-۲ mEq/kg سدیم بی‌کربنات بولوس تا باریک شدن QRS.", 10, true],
      ["کنترل تشنج با بنزودیازپین", "لورازپام یا دیازپام وریدی (از فنی‌توئین پرهیز شود).", 15, false],
    ],
    meds: [
      { drug: "lorazepam", dose: "2.00", unit: "mg", route: "IV", rate: "Slow IV", dil: "NS", max: "8 mg", prec: "خط اول کنترل تشنج و آژیتاسیون در مسمومیت TCA." },
    ],
  },
  {
    slug: "salicylate-poisoning",
    en: "Acute Salicylate (Aspirin) Poisoning",
    fa: "مسمومیت حاد با سالیسیلات (آسپرین)",
    cond: "Toxicology",
    triage: "اسیدوز متابولیک + آلکالوز تنفسی؛ قلیایی کردن ادرار با انفوزیون سدیم بی‌کربنات و همودیالیز در موارد شدید.",
    esc: "تغییر سطح هوشیاری، ادم ریه، نارسایی کلیه یا سطح سالیسیلات > 100 mg/dL نیازمند همودیالیز فوری است.",
    steps: [
      ["زغال فعال و پایش ABG/الکترولیت", "تجویز زغال فعال در بلع اخیر و اندازه‌گیری سریالی سالیسیلات.", 20, true],
      ["قلیایی کردن ادرار و سرم", "انفوزیون سدیم بی‌کربنات در D5W برای رسیدن به pH ادرار ۷.۵ تا ۸ (با اصلاح هیپوکالمی).", 30, true],
      ["اجتناب از انتوباسیون غیرضروری", "در صورت نیاز به انتوباسیون، حفظ تهویه دقیقه‌ای بالا برای جلوگیری از اسیدمی مغزی.", 45, false],
    ],
    meds: [
      { drug: "aspirin", dose: "0.00", unit: "mg", route: "PO", rate: "Discontinue immediately", dil: "N/A", max: "0", prec: "مسمومیت دارویی؛ قطع و دفع تسریع‌شده." },
    ],
  },
  {
    slug: "organophosphate-poisoning",
    en: "Organophosphate Cholinergic Crisis",
    fa: "بحران کولینرژیک (مسمومیت ارگانوفسفره)",
    cond: "Toxicology",
    triage: "آلودگی‌زدایی پوستی با حفاظت کادر درمان، ساکشن ترشحات، آتروپین دوز بالا تا خشک شدن ترشحات ریه و پرالیدوکسیم.",
    esc: "دپرسیون تنفسی یا نارسایی تنفسی نیازمند انتوباسیون و بستری ICU.",
    steps: [
      ["حفاظت فردی و آلودگی‌زدایی", "درآوردن لباس‌ها و شستشوی پوست با آب و صابون.", 5, true],
      ["آتروپینیزاسیون سریع", "۱ تا ۲ میلی‌گرم آتروپین وریدی با دو برابر کردن دوز هر ۵ دقیقه تا خشک شدن رال‌های ریوی.", 10, true],
      ["پرالیدوکسیم و بنزودیازپین", "پرالیدوکسیم وریدی و دیازپام/میدازولام برای تشنج.", 20, false],
    ],
    meds: [
      { drug: "diazepam", dose: "5.00", unit: "mg", route: "IV", rate: "Slow IV", dil: "Undiluted", max: "20 mg", prec: "کنترل فاسیکولاسیون شدید و تشنج." },
    ],
  },
  {
    slug: "carbon-monoxide-poisoning",
    en: "Carbon Monoxide (CO) Poisoning",
    fa: "مسمومیت با مونوکسید کربن",
    cond: "Toxicology",
    triage: "خروج فوری از محیط، اکسیژن ۱۰۰٪ با ماسک غیرتنفسی (Non-rebreather) و سنجش کربوکسی‌هموگلوبین در گاز خون.",
    esc: "کاهش هوشیاری، ایسکمی قلبی، بارداری یا COHb > 25% نیازمند بررسی اکسیژن هایپرباریک (HBO).",
    steps: [
      ["خروج از محیط و اکسیژن ۱۰۰٪ فوری", "پالس‌اکسیمتر معمولی در مسمومیت CO کاذب نرمال نشان می‌دهد.", 2, true],
      ["سنجش COHb، ECG و تروپونین", "ارزیابی آسیب قلبی و عصبی.", 15, true],
    ],
    meds: [
      { drug: "acetaminophen", dose: "500.00", unit: "mg", route: "PO", rate: "PRN headache", dil: "None", max: "3000 mg", prec: "درمان علامتی سردرد پس از تثبیت." },
    ],
  },
  {
    slug: "acute-croup-stridor",
    en: "Severe Croup (Laryngotracheobronchitis)",
    fa: "کروپ شدید (خروسک حاد با استریدور در استراحت)",
    cond: "Respiratory / Pediatric",
    triage: "آرام نگه داشتن کودک (گريه تنگی راه هوایی را تشدید می‌کند)، دگزامتازون تک‌دوز ۰.۶ میلی‌گرم/کیلوگرم و اپی‌نفرین نبولایز.",
    esc: "پاسخ ناکافی به اپی‌نفرین نبولایز یا نیاز به دوز مکرر نیازمند بستری و پایش ۴ ساعته.",
    steps: [
      ["آرام‌سازی کودک و اکسیژن", "پرهیز از معاینه تهاجمی گلو.", 3, true],
      ["دگزامتازون ۰.۶ mg/kg", "تک‌دوز خوراکی، عضلانی یا وریدی (حداکثر ۱۶ میلی‌گرم).", 10, true],
      ["اپی‌نفرین نبولایز در استریدور استراحت", "۰.۵ میلی‌لیتر از اپی‌نفرین ۱:۱۰۰۰ در سالین و پایش ۳-۴ ساعته پس از آن.", 15, true],
    ],
    meds: [
      { drug: "dexamethasone", dose: "0.60", unit: "mg/kg", route: "PO/IM", rate: "Single dose", dil: "None", max: "16 mg", prec: "در همه شدت‌های کروپ اندیکاسیون دارد." },
      { drug: "epinephrine", dose: "5.00", unit: "mg", route: "Inhalation", rate: "Nebulized", dil: "NS", max: "5 mg", prec: "پایش عود علائم پس از ۳ ساعت." },
    ],
  },
  {
    slug: "tension-pneumothorax",
    en: "Tension Pneumothorax",
    fa: "پنوموتوراکس فشارنده (Tension)",
    cond: "Respiratory / Trauma",
    triage: "تشخیص بالینی (غیاب صدای تنفسی، هیپرتانسیون/هیپوتانسیون، انحراف نای، اتساع وریدهای گردن)؛ رفع فشار فوری با سوزن بدون انتظار برای عکس قفسه سینه.",
    esc: "تثبیت قطعی با تعبیه چست‌تیوب (لوله سینه).",
    steps: [
      ["تشخیص بالینی فوری بدون تاخیر برای CXR", "اکسیژن ۱۰۰٪ و آماده‌سازی رفع فشار.", 1, true],
      ["رفع فشار فوری با سوزن (Needle Decompression)", "در فضای بین‌دنده‌ای چهارم/پنجم خط زیربغلی قدامی (یا دوم میدکلاویکولار).", 3, true],
      ["تعبیه چست‌تیوب قطعی", "تخلیه مداوم هوا و تایید باز شدن ریه.", 15, false],
    ],
    meds: [
      { drug: "fentanyl", dose: "50.00", unit: "mcg", route: "IV", rate: "Slow IV", dil: "NS", max: "100 mcg", prec: "پس از تثبیت فشار خون برای کنترل درد چست‌تیوب." },
    ],
  },
  {
    slug: "acute-dystonic-reaction",
    en: "Acute Drug-Induced Dystonic Reaction",
    fa: "واکنش دیستونیک حاد دارویی",
    cond: "Neurological / Toxicology",
    triage: "اسپاسم حاد گردن (تورتیکولی)، بحران اکولوژیریک یا اسپاسم حنجره پس از متوکلوپرامید یا آنتی‌سایکوتیک‌ها؛ درمان سریع با آنتی‌هیستامین/آنتی‌کولینرژیک وریدی.",
    esc: "در صورت درگیری حنجره و استریدور، آماده‌سازی راه هوایی و تزریق فوری وریدی.",
    steps: [
      ["قطع داروی مسبب و ارزیابی راه هوایی", "بررسی تنفس و استریدور.", 3, true],
      ["تجویز دیفن‌هیدرامین یا بی‌پی‌ریدن IV/IM", "پاسخ بالینی معمولاً طی ۵ تا ۱۵ دقیقه ظاهر می‌شود.", 10, true],
    ],
    meds: [
      { drug: "metoclopramide", dose: "0.00", unit: "mg", route: "PO", rate: "Discontinue", dil: "N/A", max: "0", prec: "عامل شایع دیستونی حاد؛ ثبت حساسیت در پرونده بیمار." },
    ],
  },
  {
    slug: "serotonin-syndrome",
    en: "Severe Serotonin Syndrome",
    fa: "سندرم سروتونین شدید",
    cond: "Toxicology / Neurological",
    triage: "تریاد تحریک عصبی-عضلانی (کلونوس، هیپررفلکسی)، اختلال اتونوم (تب بالا، تاکی‌کاردی) و تغییر هوشیاری؛ قطع عوامل سروتونرژیک و بنزودیازپین وریدی.",
    esc: "تب بالای ۴۱ درجه یا سفتی شدید عضلانی نیازمند انتوباسیون، فلج‌کننده غیردپولاریزان و ICU.",
    steps: [
      ["قطع فوری تمام داروهای سروتونرژیک", "بررسی SSRI/SNRI، ترامادول، لینزولید و MAOi.", 5, true],
      ["آرام‌سازی با بنزودیازپین و خنک‌سازی", "لورازپام یا دیازپام وریدی برای کنترل آژیتاسیون و میوکلونوس؛ خنک‌سازی فعال.", 15, true],
    ],
    meds: [
      { drug: "lorazepam", dose: "2.00", unit: "mg", route: "IV", rate: "q10min PRN", dil: "NS", max: "Titrated", prec: "از سوکسینیل‌کولین در انتوباسیون پرهیز شود (خطر هیپرکالمی)." },
    ],
  },
  {
    slug: "delirium-tremens",
    en: "Severe Alcohol Withdrawal / Delirium Tremens",
    fa: "ترک شدید الکل و دلیریوم ترمنس",
    cond: "Neurological / Toxicology",
    triage: "تجویز تیامین وریدی قبل از گلوکز (پیشگیری از آنسفالوپاتی ورنیکه) و بنزودیازپین با راهنمای علائم (CIWA-Ar).",
    esc: "هذیان، تب، تاکی‌کاردی شدید یا نیاز به دوزهای بسیار بالای بنزودیازپین نیازمند بستری ICU.",
    steps: [
      ["تجویز تیامین و چک قند خون", "تیامین ۱۰۰-۵۰۰ میلی‌گرم وریدی قبل از گلوکز.", 10, true],
      ["بنزودیازپین وریدی تیتره", "دیازپام یا لورازپام وریدی تا آرام شدن علائم اتونوم.", 15, true],
    ],
    meds: [
      { drug: "diazepam", dose: "10.00", unit: "mg", route: "IV", rate: "q10-15min PRN", dil: "Undiluted", max: "Titrated", prec: "در بیماری شدید کبدی لورازپام ارجح است." },
    ],
  },
  {
    slug: "eclampsia-seizure",
    en: "Eclampsia (Pregnancy Seizure)",
    fa: "اکلامپسی (تشنج در بارداری)",
    cond: "Obstetric / Neurological",
    triage: "قرار دادن به پهلوی چپ، اکسیژن، منیزیم سولفات وریدی خط اول برای کنترل و پیشگیری از تشنج، و کنترل فشار خون شدید.",
    esc: "مدیریت مشترک فوری زنان و زایمان و ICU جهت ختم بارداری پس از پایدارسازی مادر.",
    steps: [
      ["حفاظت راه هوایی و پهلوی چپ", "جلوگیری از آسپیراسیون و کاهش فشار بر ورید اجوف تحتانی.", 2, true],
      ["منیزیم سولفات بارگیری و نگهدارنده", "۴ تا ۶ گرم وریدی طی ۱۵-۲۰ دقیقه و سپس ۱-۲ گرم در ساعت.", 10, true],
      ["کنترل فشار خون ≥ 160/110", "هیدرالازین یا لابتالول وریدی.", 20, true],
    ],
    meds: [
      { drug: "hydralazine", dose: "5.00", unit: "mg", route: "IV", rate: "Slow IV q20min", dil: "NS", max: "20 mg", prec: "پایش ضربان قلب جنین و فشار خون مادر." },
    ],
  },
  {
    slug: "supraventricular-tachycardia",
    en: "Unstable / Refractory Supraventricular Tachycardia (SVT)",
    fa: "تاکی‌کاردی فوق‌بطنی (SVT)",
    cond: "Cardiovascular",
    triage: "در ناپایداری همودینامیک: کاردیوورژن سنکرون فوری؛ در بیمار پایدار: مانور واگ و سپس آدنوزین ۶ میلی‌گرم وریدی سریع.",
    esc: "عدم پاسخ به آدنوزین یا ناپایداری همودینامیک نیازمند مانیتورینگ قلبی و مشاوره الکتروفیزیولوژی.",
    steps: [
      ["ارزیابی پایداری همودینامیک", "افت فشار، درد سینه یا کاهش هوشیاری = کاردیوورژن سنکرون فوری.", 2, true],
      ["مانور واگ و آدنوزین در بیمار پایدار", "مانور والسالوای اصلاح‌شده؛ سپس آدنوزین ۶ میلی‌گرم وریدی سریع و شستشوی فوری.", 10, true],
      ["بتابلوکر یا CCB در صورت تداوم", "متوپرولول وریدی یا دیلتیازم در ریتم منظم.", 20, false],
    ],
    meds: [
      { drug: "metoprolol", dose: "5.00", unit: "mg", route: "IV", rate: "Over 2 min q5min x3", dil: "Undiluted", max: "15 mg", prec: "منع مصرف در افت فشار یا نارسایی قلبی حاد جبران‌نشده." },
    ],
  },
  {
    slug: "atrial-fib-rvr",
    en: "Atrial Fibrillation with Rapid Ventricular Response (RVR)",
    fa: "فیبریلاسیون دهلیزی با پاسخ بطنی سریع",
    cond: "Cardiovascular",
    triage: "جستجوی علت زمینه‌ای (سپسیس، PE، تیروتوکسیکوز، کم‌آبی)؛ کنترل ضربان با بتابلوکر یا دیلتیازم در بیمار پایدار؛ کاردیوورژن در ناپایدار.",
    esc: "ناپایداری همودینامیک نیازمند کاردیوورژن سنکرون فوری و بستری CCU.",
    steps: [
      ["رد ناپایداری و یافتن علت محرک", "ارزیابی فشار خون، اکسیژن، تب و نارسایی قلبی.", 5, true],
      ["کنترل ضربان (Rate Control)", "متوپرولول ۵ میلی‌گرم وریدی یا دیلتیازم (در HFrEF از CCB غیر دی‌هیدروپیریدینی پرهیز شود؛ آمیودارون/دیگوکسین).", 15, true],
    ],
    meds: [
      { drug: "metoprolol", dose: "5.00", unit: "mg", route: "IV", rate: "q5min up to 15 mg", dil: "Undiluted", max: "15 mg", prec: "پایش فشار خون پیش از هر دوز." },
      { drug: "amiodarone", dose: "150.00", unit: "mg", route: "IV", rate: "Over 10 min", dil: "100 mL D5W", max: "1000 mg/day", prec: "مناسب در نارسایی قلبی حاد." },
    ],
  },
  {
    slug: "acute-renal-colic",
    en: "Severe Acute Renal Colic / Obstructive Pyelonephritis",
    fa: "کولیک کلیوی شدید / پیلونفریت انسدادی",
    cond: "Renal / Urological",
    triage: "کنترل سریع درد با NSAID وریدی (کتورولاک در نبود AKI) یا فنتانیل/مورفین؛ بررسی تب و انسداد عفونی.",
    esc: "همزمانی سنگ انسدادی با تب، لکوسیتوز یا تک‌کلیه نیازمند تخلیه اورژانسی (دابل‌جی/نفروستومی) توسط اورولوژیست است.",
    steps: [
      ["ارزیابی تب و عملکرد کلیه", "آزمایش ادرار، کراتینین و سونوگرافی/CT کم‌دوز.", 15, true],
      ["تسکین سریع درد", "کتورولاک ۱۵-۳۰ میلی‌گرم IV (در کراتینین نرمال) یا فنتانیل وریدی.", 20, true],
      ["آنتی‌بیوتیک و اورولوژی در صورت تب", "سفتریاکسون وریدی و تخلیه فوری انسداد.", 30, true],
    ],
    meds: [
      { drug: "ketorolac", dose: "15.00", unit: "mg", route: "IV", rate: "Slow IV push", dil: "Undiluted", max: "30 mg", prec: "در AKI یا CrCl < 30 منع مصرف دارد." },
      { drug: "ceftriaxone", dose: "1000.00", unit: "mg", route: "IV", rate: "Over 30 min", dil: "NS", max: "2000 mg", prec: "در صورت همزمانی تب و عفونت." },
    ],
  },
  {
    slug: "sickle-cell-pain-crisis",
    en: "Acute Sickle Cell Vaso-Occlusive Pain Crisis",
    fa: "بحران درد حاد انسداد عروقی در سلول داسی‌شکل",
    cond: "Hematological",
    triage: "تسکین سریع درد با اپیوئید وریدی طی ۳۰ تا ۶۰ دقیقه از ورود، هیدراتاسیون متعادل و بررسی تب یا سندرم حاد قفسه سینه.",
    esc: "درد قفسه سینه، افت SpO2، تب بالا یا علائم عصبی نیازمند بستری و ارزیابی فوری سندرم حاد قفسه سینه/سکته.",
    steps: [
      ["ارزیابی سریع و تسکین درد طی ۳۰ دقیقه", "مورفین یا فنتانیل وریدی و ارزیابی مجدد هر ۱۵-۲۰ دقیقه.", 30, true],
      ["هیدراتاسیون و رد عوارض خطرناک", "مایع‌درمانی متعادل، CXR در صورت سرفه/درد سینه و آنتی‌بیوتیک در تب.", 45, false],
    ],
    meds: [
      { drug: "morphine", dose: "4.00", unit: "mg", route: "IV", rate: "Slow IV", dil: "NS", max: "Titrated", prec: "پایش تنفس و اکسیژن." },
      { drug: "acetaminophen", dose: "1000.00", unit: "mg", route: "PO/IV", rate: "q6h", dil: "NS", max: "4000 mg", prec: "مسکن کمکی." },
    ],
  },
  {
    slug: "giant-cell-arteritis-vision",
    en: "Giant Cell Arteritis with Acute Vision Threat",
    fa: "آرتریت تمپورال با تهدید حاد بینایی",
    cond: "Autoimmune / Ophthalmic",
    triage: "شروع فوری پالس متیل‌پردنیزولون وریدی برای جلوگیری از کوری دائمی در بیمار بالای ۵۰ سال با کاهش دید جدید یا آموروزیس فوگاکس.",
    esc: "مشاوره فوری چشم‌پزشکی و روماتولوژی؛ بیوپسی شریان تمپورال درمان را به تاخیر نیندازد.",
    steps: [
      ["چک ESR/CRP و رد علل دیگر", "گرفتن خون فوری ولی عدم انتظار برای جواب در شک قوی با علائم چشمی.", 15, true],
      ["شروع فوری پالس متیل‌پردنیزولون", "۵۰۰ تا ۱۰۰۰ میلی‌گرم وریدی طی ۱ ساعت به مدت ۳ روز.", 30, true],
    ],
    meds: [
      { drug: "methylprednisolone", dose: "1000.00", unit: "mg", route: "IV", rate: "Over 60 min", dil: "250 mL D5W/NS", max: "1000 mg/day", prec: "پایش فشار خون و قند خون؛ تزریق سریع خطر آریتمی دارد." },
    ],
  },
  {
    slug: "hepatic-encephalopathy-acute",
    en: "Acute Severe Hepatic Encephalopathy (Grade III-IV)",
    fa: "آنسفالوپاتی کبدی حاد شدید",
    cond: "Gastrointestinal",
    triage: "حفاظت راه هوایی در GCS ≤ 8، جستجوی عامل محرک (SBP، خونریزی گوارشی، الکترولیت‌ها) و شروع لاکتولوز.",
    esc: "آنسفالوپاتی درجه ۳ و ۴ نیازمند بستری ICU و پاراسنتز تشخیصی فوری در صورت وجود آسیت.",
    steps: [
      ["حفاظت راه هوایی و پرهیز از آرام‌بخش", "عدم تجویز بنزودیازپین؛ انتوباسیون در کما.", 10, true],
      ["یافتن و درمان عامل محرک", "پاراسنتز برای SBP، بررسی خونریزی و اصلاح هیپوکالمی.", 30, true],
      ["تجویز لاکتولوز (خوراکی/انما)", "۳۰-۴۵ میلی‌لیتر لاکتولوز هر ۱-۲ ساعت تا اجابت مزاج (یا انمای لاکتولوز در ایلئوس).", 45, false],
    ],
    meds: [
      { drug: "lactulose", dose: "30.00", unit: "mL", route: "PO/NG", rate: "q2h until BM", dil: "Water", max: "Titrated to 2-3 soft stools/day", prec: "اجتناب از اسهال بیش‌ازحد و کم‌آبی." },
    ],
  },
  {
    slug: "neutropenic-fever",
    en: "Febrile Neutropenia",
    fa: "تب نوتروپنیک (اورژانس انکولوژی)",
    cond: "Infectious / Hematological",
    triage: "در بیمار شیمی‌درمانی با تب ≥ 38.3 و ANC < 500: کشت خون و شروع فوری آنتی‌بیوتیک ضدسودوموناس وریدی طی ۶۰ دقیقه.",
    esc: "بستری فوری، ایزولاسیون محافظتی و افزودن ونکومایسین در ناپایداری همودینامیک یا عفونت کاتتر.",
    steps: [
      ["گرفتن کشت خون از رگ محیطی و پورت/کاتتر", "انجام سریع بدون تاخیر در آنتی‌بیوتیک.", 15, true],
      ["آنتی‌بیوتیک ضدسودوموناس طی ۱ ساعت", "سفپیم، پیپراسیلین-تازوباکتام یا مروپنم وریدی فوری.", 45, true],
    ],
    meds: [
      { drug: "piperacillin-tazobactam", dose: "4.50", unit: "g", route: "IV", rate: "Over 30 min", dil: "50-100 mL NS", max: "18 g/day", prec: "یا مروپنم در حساسیت پنی‌سیلین." },
      { drug: "vancomycin", dose: "15.00", unit: "mg/kg", route: "IV", rate: "Over 90 min", dil: "250 mL NS", max: "2000 mg/dose", prec: "در صورت شوک، موکوزیت شدید یا شک به MRSA/کاتتر." },
    ],
  },
  {
    slug: "acute-pancreatitis-severe",
    en: "Severe Acute Pancreatitis Resuscitation",
    fa: "پانکراتیت حاد شدید (احیای اولیه)",
    cond: "Gastrointestinal",
    triage: "احیای هدفمند مایعات با رینگر لاکتات، کنترل درد با اپیوئید وریدی و ناشتایی اولیه همراه با ارزیابی زودهنگام تغذیه روده‌ای.",
    esc: "اختلال عملکرد ارگان > ۴۸ ساعت، هموکنسنتراسیون پیشرونده یا کلانژیت نیازمند ICU و ERCP.",
    steps: [
      ["احیای مایع متعادل (رینگر لاکتات)", "۱.۵ mL/kg/hr (پس از بولوس ۱۰ mL/kg فقط در هیپوولمی).", 30, true],
      ["کنترل درد و تهوع", "فنتانیل یا مورفین وریدی و اندانسترون.", 30, false],
    ],
    meds: [
      { drug: "fentanyl", dose: "50.00", unit: "mcg", route: "IV", rate: "q1-2h PRN", dil: "NS", max: "Titrated", prec: "پایش تنفس." },
      { drug: "ondansetron", dose: "4.00", unit: "mg", route: "IV", rate: "q8h PRN", dil: "NS", max: "16 mg/dose", prec: "پایش QT." },
    ],
  },
  {
    slug: "severe-hyponatremia",
    en: "Acute Symptomatic Hyponatremia (Seizure / Coma)",
    fa: "هیپوناترمی حاد علامت‌دار (تشنج / کاهش هوشیاری)",
    cond: "Metabolic / Renal",
    triage: "تجویز فوری ۱۰۰ میلی‌لیتر سالین هیپرتونیک ۳٪ وریدی طی ۱۰ دقیقه (قابل تکرار تا ۲-۳ بار) برای بالا بردن سریع سدیم به میزان ۴ تا ۶ mEq/L.",
    esc: "بستری ICU برای پایش سدیم هر ۲-۴ ساعت؛ سقف افزایش سدیم ≤ ۸ mEq/L در ۲۴ ساعت برای پیشگیری از ODS.",
    steps: [
      ["تایید علائم شدید و ایمنی راه هوایی", "تشنج، استفراغ شدید یا کما با سدیم پایین.", 5, true],
      ["بولوس سالین هیپرتونیک ۳٪", "۱۰۰ میلی‌لیتر NaCl 3% وریدی طی ۱۰ دقیقه؛ تکرار در صورت تداوم علائم.", 15, true],
      ["کنترل سقف اصلاح سدیم", "محدودیت افزایش سدیم به حداکثر ۶ تا ۸ mEq/L در ۲۴ ساعت اول.", 120, false],
    ],
    meds: [
      { drug: "desmopressin", dose: "2.00", unit: "mcg", route: "IV", rate: "If overcorrection occurs", dil: "NS", max: "2 mcg q6-8h", prec: "برای جلوگیری از اصلاح بیش‌ازحد سریع سدیم (ODS) در ICU استفاده می‌شود." },
    ],
  },
];

export const DEMO_EMERGENCIES: readonly EmergencySeed[] = COMPACT_EMERGENCIES.map(buildEmergency);
