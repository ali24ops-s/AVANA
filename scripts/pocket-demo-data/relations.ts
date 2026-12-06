/**
 * Clinically realistic relationships for AVANA Pocket Local Demo:
 * - Drug <-> Disease links
 * - Disease <-> Treatment links
 * - Treatment <-> Drug links
 * - Drug <-> Drug interactions
 */

export interface DrugDiseaseLinkSeed {
  drugSlug: string;
  diseaseSlug: string;
  relationshipType: "first_line" | "second_line" | "adjunct_therapy" | "contraindicated" | "symptomatic_relief";
  clinicalNotes: string;
}

export interface DiseaseTreatmentLinkSeed {
  diseaseSlug: string;
  treatmentSlug: string;
  lineOfTherapy: "first_line" | "second_line" | "adjunctive" | "rescue";
  isStandardOfCare: boolean;
  clinicalNotes: string;
}

export interface TreatmentDrugSeed {
  treatmentSlug: string;
  drugSlug: string;
  lineOfTherapy: "first_line" | "second_line" | "alternative";
  priorityOrder: number;
  dosingSummary: string;
  clinicalNotes: string;
}

export interface DrugInteractionSeed {
  drug1Slug: string;
  drug2Slug: string;
  precipitantSlug: string;
  objectSlug: string;
  severity: "contraindicated" | "major" | "moderate" | "minor";
  mechanismType: "pharmacokinetic" | "pharmacodynamic" | "mixed";
  clinicalConsequencePersian: string;
  managementActionPersian: string;
}

const d = (s: string) => `pocket-demo-drug-${s}`;
const dis = (s: string) => `pocket-demo-disease-${s}`;
const tr = (s: string) => `pocket-demo-treatment-${s}`;

export const DEMO_DRUG_DISEASE_LINKS: readonly DrugDiseaseLinkSeed[] = [
  // Cardiovascular
  { drugSlug: d("losartan"), diseaseSlug: dis("hypertension"), relationshipType: "first_line", clinicalNotes: "خط اول پرفشاری خون؛ ارجح در دیابت و آلبومینوری." },
  { drugSlug: d("amlodipine"), diseaseSlug: dis("hypertension"), relationshipType: "first_line", clinicalNotes: "خط اول پرفشاری خون؛ بسیار مؤثر در سالمندان و ترکیب با ARB/ACEi." },
  { drugSlug: d("lisinopril"), diseaseSlug: dis("hypertension"), relationshipType: "first_line", clinicalNotes: "خط اول پرفشاری خون." },
  { drugSlug: d("hydrochlorothiazide"), diseaseSlug: dis("hypertension"), relationshipType: "first_line", clinicalNotes: "دیورتیک خط اول در پرفشاری خون." },
  { drugSlug: d("valsartan"), diseaseSlug: dis("hypertension"), relationshipType: "first_line", clinicalNotes: "گزینه خط اول ARB." },
  { drugSlug: d("enalapril"), diseaseSlug: dis("heart-failure-hfref"), relationshipType: "first_line", clinicalNotes: "کاهش مرگ‌ومیر و بستری در HFrEF." },
  { drugSlug: d("metoprolol"), diseaseSlug: dis("heart-failure-hfref"), relationshipType: "first_line", clinicalNotes: "فرم سوکسینات با شواهد کاهش مرگ‌ومیر در HFrEF." },
  { drugSlug: d("spironolactone"), diseaseSlug: dis("heart-failure-hfref"), relationshipType: "first_line", clinicalNotes: "ستون سوم درمان HFrEF در نبود هیپرکالمی." },
  { drugSlug: d("empagliflozin"), diseaseSlug: dis("heart-failure-hfref"), relationshipType: "first_line", clinicalNotes: "ستون چهارم GDMT مستقل از وضعیت دیابت." },
  { drugSlug: d("furosemide"), diseaseSlug: dis("heart-failure-hfref"), relationshipType: "symptomatic_relief", clinicalNotes: "کنترل احتقان و ادم." },
  { drugSlug: d("apixaban"), diseaseSlug: dis("atrial-fibrillation"), relationshipType: "first_line", clinicalNotes: "پیشگیری از سکته مغزی در AF غیر دریچه‌ای." },
  { drugSlug: d("rivaroxaban"), diseaseSlug: dis("atrial-fibrillation"), relationshipType: "first_line", clinicalNotes: "DOAC یک‌بار در روز همراه شام." },
  { drugSlug: d("dabigatran"), diseaseSlug: dis("atrial-fibrillation"), relationshipType: "first_line", clinicalNotes: "مهارکننده مستقیم ترومبین." },
  { drugSlug: d("warfarin"), diseaseSlug: dis("atrial-fibrillation"), relationshipType: "second_line", clinicalNotes: "خط اول در دریچه مکانیکی و تنگی میترال متوسط/شدید." },
  { drugSlug: d("metoprolol"), diseaseSlug: dis("atrial-fibrillation"), relationshipType: "first_line", clinicalNotes: "کنترل ضربان بطنی در AF." },
  { drugSlug: d("aspirin"), diseaseSlug: dis("coronary-artery-disease"), relationshipType: "first_line", clinicalNotes: "پیشگیری ثانویه حوادث کرونری." },
  { drugSlug: d("atorvastatin"), diseaseSlug: dis("coronary-artery-disease"), relationshipType: "first_line", clinicalNotes: "استاتین با شدت بالا در ASCVD." },
  { drugSlug: d("nitroglycerin"), diseaseSlug: dis("coronary-artery-disease"), relationshipType: "symptomatic_relief", clinicalNotes: "رفع سریع حمله آنژین." },
  { drugSlug: d("clopidogrel"), diseaseSlug: dis("coronary-artery-disease"), relationshipType: "adjunct_therapy", clinicalNotes: "درمان ضدپلاکت دوگانه پس از استنت/ACS." },
  { drugSlug: d("vancomycin"), diseaseSlug: dis("infective-endocarditis"), relationshipType: "first_line", clinicalNotes: "پوشش تجربی MRSA/انتروکوک." },
  { drugSlug: d("ceftriaxone"), diseaseSlug: dis("infective-endocarditis"), relationshipType: "first_line", clinicalNotes: "پوشش استرپتوکوک و HACEK." },
  { drugSlug: d("ibuprofen"), diseaseSlug: dis("acute-pericarditis"), relationshipType: "first_line", clinicalNotes: "ضدالتهاب خط اول همراه کلشی‌سین." },
  { drugSlug: d("enoxaparin"), diseaseSlug: dis("deep-vein-thrombosis"), relationshipType: "first_line", clinicalNotes: "شروع سریع ضدانعقاد یا پل به وارفارین." },
  { drugSlug: d("apixaban"), diseaseSlug: dis("deep-vein-thrombosis"), relationshipType: "first_line", clinicalNotes: "درمان خوراکی مستقیم DVT." },
  { drugSlug: d("rivaroxaban"), diseaseSlug: dis("pulmonary-embolism"), relationshipType: "first_line", clinicalNotes: "درمان خوراکی PE پایدار." },
  { drugSlug: d("heparin"), diseaseSlug: dis("pulmonary-embolism"), relationshipType: "first_line", clinicalNotes: "ارجح در PE پرخطر یا نارسایی شدید کلیه." },

  // Endocrine
  { drugSlug: d("metformin"), diseaseSlug: dis("diabetes-type2"), relationshipType: "first_line", clinicalNotes: "داروی پایه دیابت نوع ۲." },
  { drugSlug: d("empagliflozin"), diseaseSlug: dis("diabetes-type2"), relationshipType: "first_line", clinicalNotes: "حفاظت قلبی-کلیوی در دیابت نوع ۲." },
  { drugSlug: d("liraglutide"), diseaseSlug: dis("diabetes-type2"), relationshipType: "second_line", clinicalNotes: "کاهش وزن و منفعت قلبی-عروقی." },
  { drugSlug: d("sitagliptin"), diseaseSlug: dis("diabetes-type2"), relationshipType: "second_line", clinicalNotes: "گزینه خوراکی بدون هیپوگلیسمی." },
  { drugSlug: d("glimepiride"), diseaseSlug: dis("diabetes-type2"), relationshipType: "second_line", clinicalNotes: "با احتیاط به دلیل ریسک هیپوگلیسمی." },
  { drugSlug: d("insulin-glargine"), diseaseSlug: dis("diabetes-type1"), relationshipType: "first_line", clinicalNotes: "انسولین پایه ضروری در دیابت نوع ۱." },
  { drugSlug: d("insulin-regular"), diseaseSlug: dis("diabetes-type1"), relationshipType: "first_line", clinicalNotes: "کنترل قند پس از غذا و موارد حاد." },
  { drugSlug: d("levothyroxine"), diseaseSlug: dis("hypothyroidism"), relationshipType: "first_line", clinicalNotes: "درمان استاندارد جایگزینی T4." },
  { drugSlug: d("levothyroxine"), diseaseSlug: dis("hashimoto-thyroiditis"), relationshipType: "first_line", clinicalNotes: "درمان کم‌کاری ناشی از هاشیموتو." },
  { drugSlug: d("methimazole"), diseaseSlug: dis("hyperthyroidism-graves"), relationshipType: "first_line", clinicalNotes: "خط اول ضدتیروئید در غیرباردار." },
  { drugSlug: d("propylthiouracil"), diseaseSlug: dis("hyperthyroidism-graves"), relationshipType: "second_line", clinicalNotes: "ارجح در سه‌ماهه اول بارداری و طوفان تیروئیدی." },
  { drugSlug: d("hydrocortisone"), diseaseSlug: dis("adrenal-insufficiency"), relationshipType: "first_line", clinicalNotes: "جایگزینی گلوکوکورتیکوئید." },
  { drugSlug: d("fludrocortisone"), diseaseSlug: dis("adrenal-insufficiency"), relationshipType: "first_line", clinicalNotes: "جایگزینی مینرالوکورتیکوئید در نوع اولیه." },
  { drugSlug: d("alendronate"), diseaseSlug: dis("osteoporosis"), relationshipType: "first_line", clinicalNotes: "کاهش شکستگی مهره و هیپ." },
  { drugSlug: d("losartan"), diseaseSlug: dis("diabetic-nephropathy"), relationshipType: "first_line", clinicalNotes: "کاهش پروتئینوری و حفاظت کلیوی." },
  { drugSlug: d("empagliflozin"), diseaseSlug: dis("diabetic-nephropathy"), relationshipType: "first_line", clinicalNotes: "کند کردن پیشرفت نفروپاتی دیابتی." },

  // Infectious
  { drugSlug: d("amoxicillin"), diseaseSlug: dis("community-acquired-pneumonia"), relationshipType: "first_line", clinicalNotes: "خط اول سرپایی در بیمار سالم." },
  { drugSlug: d("azithromycin"), diseaseSlug: dis("community-acquired-pneumonia"), relationshipType: "adjunct_therapy", clinicalNotes: "پوشش پاتوژن‌های آتیپیک همراه بتالاکتام." },
  { drugSlug: d("ceftriaxone"), diseaseSlug: dis("community-acquired-pneumonia"), relationshipType: "first_line", clinicalNotes: "خط اول بیماران بستری غیر ICU." },
  { drugSlug: d("doxycycline"), diseaseSlug: dis("community-acquired-pneumonia"), relationshipType: "first_line", clinicalNotes: "جایگزین مناسب در حساسیت به پنی‌سیلین." },
  { drugSlug: d("ciprofloxacin"), diseaseSlug: dis("acute-pyelonephritis"), relationshipType: "first_line", clinicalNotes: "درمان سرپایی در صورت حساسیت محلی." },
  { drugSlug: d("ceftriaxone"), diseaseSlug: dis("acute-pyelonephritis"), relationshipType: "first_line", clinicalNotes: "درمان وریدی بیماران بستری." },
  { drugSlug: d("ceftriaxone"), diseaseSlug: dis("bacterial-meningitis"), relationshipType: "first_line", clinicalNotes: "دوز بالای مننژیتی همراه ونکومایسین." },
  { drugSlug: d("vancomycin"), diseaseSlug: dis("bacterial-meningitis"), relationshipType: "first_line", clinicalNotes: "پوشش پنوموکوک مقاوم." },
  { drugSlug: d("dexamethasone"), diseaseSlug: dis("bacterial-meningitis"), relationshipType: "adjunct_therapy", clinicalNotes: "کاهش عوارض عصبی در مننژیت پنوموکوکی." },
  { drugSlug: d("meropenem"), diseaseSlug: dis("sepsis-septic-shock"), relationshipType: "first_line", clinicalNotes: "پوشش وسیع‌الطیف در شوک سپتیک." },
  { drugSlug: d("piperacillin-tazobactam"), diseaseSlug: dis("sepsis-septic-shock"), relationshipType: "first_line", clinicalNotes: "پوشش وسیع‌الطیف ضدسودوموناس و بی‌هوازی." },
  { drugSlug: d("norepinephrine"), diseaseSlug: dis("sepsis-septic-shock"), relationshipType: "first_line", clinicalNotes: "وازوپرسور خط اول شوک سپتیک." },
  { drugSlug: d("clindamycin"), diseaseSlug: dis("cellulitis"), relationshipType: "second_line", clinicalNotes: "در حساسیت شدید به بتالاکتام‌ها." },
  { drugSlug: d("vancomycin"), diseaseSlug: dis("cdiff-infection"), relationshipType: "first_line", clinicalNotes: "فرم خوراکی برای درمان C. difficile." },
  { drugSlug: d("metronidazole"), diseaseSlug: dis("cdiff-infection"), relationshipType: "adjunct_therapy", clinicalNotes: "افزودن وریدی در فرم فولمینانت همراه ونکومایسین خوراکی." },

  // Respiratory
  { drugSlug: d("salbutamol"), diseaseSlug: dis("asthma"), relationshipType: "symptomatic_relief", clinicalNotes: "داروی نجات حمله حاد." },
  { drugSlug: d("budesonide"), diseaseSlug: dis("asthma"), relationshipType: "first_line", clinicalNotes: "کورتیکواستروئید استنشاقی پایه." },
  { drugSlug: d("fluticasone"), diseaseSlug: dis("asthma"), relationshipType: "first_line", clinicalNotes: "کنترل التهاب مزمن راه هوایی." },
  { drugSlug: d("montelukast"), diseaseSlug: dis("asthma"), relationshipType: "second_line", clinicalNotes: "درمان کمکی با پایش عوارض خلقی." },
  { drugSlug: d("tiotropium"), diseaseSlug: dis("copd"), relationshipType: "first_line", clinicalNotes: "LAMA خط اول درمان نگهدارنده COPD." },
  { drugSlug: d("ipratropium-bromide"), diseaseSlug: dis("copd"), relationshipType: "symptomatic_relief", clinicalNotes: "همراه سالبوتامول در تشدید حاد." },
  { drugSlug: d("prednisolone"), diseaseSlug: dis("copd"), relationshipType: "first_line", clinicalNotes: "دوره ۵ روزه در تشدید حاد COPD." },

  // Neurological
  { drugSlug: d("levetiracetam"), diseaseSlug: dis("epilepsy"), relationshipType: "first_line", clinicalNotes: "خط اول با کمترین تداخل دارویی." },
  { drugSlug: d("lamotrigine"), diseaseSlug: dis("epilepsy"), relationshipType: "first_line", clinicalNotes: "تک‌درمانی خط اول با تیتراسیون آهسته." },
  { drugSlug: d("carbamazepine"), diseaseSlug: dis("epilepsy"), relationshipType: "first_line", clinicalNotes: "مؤثر در صرع کانونی." },
  { drugSlug: d("valproate-sodium"), diseaseSlug: dis("generalized-epilepsy"), relationshipType: "first_line", clinicalNotes: "بسیار مؤثر در مردان؛ منع مصرف در بارداری." },
  { drugSlug: d("amitriptyline"), diseaseSlug: dis("migraine"), relationshipType: "first_line", clinicalNotes: "پیشگیری میگرن با دوز پایین شبانه." },
  { drugSlug: d("duloxetine"), diseaseSlug: dis("diabetic-neuropathy"), relationshipType: "first_line", clinicalNotes: "خط اول درد نوروپاتیک دیابتی." },
  { drugSlug: d("gabapentin"), diseaseSlug: dis("diabetic-neuropathy"), relationshipType: "first_line", clinicalNotes: "کاهش درد نوروپاتیک." },
  { drugSlug: d("metoclopramide"), diseaseSlug: dis("parkinson-disease"), relationshipType: "contraindicated", clinicalNotes: "آنتاگونیست دوپامین؛ علائم پارکینسون را به‌شدت تشدید می‌کند." },

  // GI, Renal, Hematological, Autoimmune
  { drugSlug: d("omeprazole"), diseaseSlug: dis("gerd"), relationshipType: "first_line", clinicalNotes: "درمان استاندارد PPI." },
  { drugSlug: d("pantoprazole"), diseaseSlug: dis("peptic-ulcer-disease"), relationshipType: "first_line", clinicalNotes: "ترمیم زخم و پروفیلاکسی خونریزی." },
  { drugSlug: d("lactulose"), diseaseSlug: dis("hepatic-encephalopathy"), relationshipType: "first_line", clinicalNotes: "کاهش جذب آمونیاک." },
  { drugSlug: d("ibuprofen"), diseaseSlug: dis("chronic-kidney-disease"), relationshipType: "contraindicated", clinicalNotes: "خطر تشدید AKI و پیشرفت CKD." },
  { drugSlug: d("indomethacin"), diseaseSlug: dis("gout"), relationshipType: "first_line", clinicalNotes: "کنترل حمله حاد نقرس." },
  { drugSlug: d("prednisolone"), diseaseSlug: dis("rheumatoid-arthritis"), relationshipType: "adjunct_therapy", clinicalNotes: "درمان پل کوتاه‌مدت." },
  { drugSlug: d("methylprednisolone"), diseaseSlug: dis("giant-cell-arteritis"), relationshipType: "first_line", clinicalNotes: "پالس وریدی فوری در تهدید بینایی." },
  { drugSlug: d("calcitriol"), diseaseSlug: dis("chronic-kidney-disease"), relationshipType: "adjunct_therapy", clinicalNotes: "مدیریت هیپرپاراتیروئیدیسم ثانویه." },
];

export const DEMO_DISEASE_TREATMENT_LINKS: readonly DiseaseTreatmentLinkSeed[] = [
  { diseaseSlug: dis("hypertension"), treatmentSlug: tr("htn-firstline"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "استاندارد شروع درمان پرفشاری خون." },
  { diseaseSlug: dis("diabetes-type2"), treatmentSlug: tr("dm2-firstline"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "پروتکل جامع دیابت نوع ۲." },
  { diseaseSlug: dis("asthma"), treatmentSlug: tr("asthma-stepwise"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "درمان پلکانی مبتنی بر GINA." },
  { diseaseSlug: dis("gerd"), treatmentSlug: tr("gerd-management"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "کنترل رفلاکس و کاهش تدریجی PPI." },
  { diseaseSlug: dis("heart-failure-hfref"), treatmentSlug: tr("hfref-gdmt"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "چهار ستون درمان HFrEF." },
  { diseaseSlug: dis("atrial-fibrillation"), treatmentSlug: tr("afib-stroke-prevention"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "ضدانعقاد و کنترل ضربان." },
  { diseaseSlug: dis("coronary-artery-disease"), treatmentSlug: tr("acs-secondary-prevention"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "پیشگیری ثانویه." },
  { diseaseSlug: dis("coronary-artery-disease"), treatmentSlug: tr("cad-antianginal"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "درمان ضدایسکمی آنژین." },
  { diseaseSlug: dis("deep-vein-thrombosis"), treatmentSlug: tr("dvt-pe-anticoagulation"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "ضدانعقاد درمانی VTE." },
  { diseaseSlug: dis("pulmonary-embolism"), treatmentSlug: tr("dvt-pe-anticoagulation"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "ضدانعقاد درمانی PE پایدار." },
  { diseaseSlug: dis("community-acquired-pneumonia"), treatmentSlug: tr("cap-outpatient"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "درمان سرپایی CAP." },
  { diseaseSlug: dis("community-acquired-pneumonia"), treatmentSlug: tr("cap-inpatient"), lineOfTherapy: "second_line", isStandardOfCare: true, clinicalNotes: "درمان بیماران بستری غیر ICU." },
  { diseaseSlug: dis("urinary-tract-infection"), treatmentSlug: tr("uti-uncomplicated"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "سیستیت ساده." },
  { diseaseSlug: dis("acute-pyelonephritis"), treatmentSlug: tr("pyelonephritis-management"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "آنتی‌بیوتیک پیلونفریت." },
  { diseaseSlug: dis("bacterial-meningitis"), treatmentSlug: tr("bacterial-meningitis-empiric"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "رژیم تجربی مننژیت." },
  { diseaseSlug: dis("cdiff-infection"), treatmentSlug: tr("cdiff-treatment"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "ونکومایسین خوراکی." },
  { diseaseSlug: dis("copd"), treatmentSlug: tr("copd-maintenance"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "نگهدارنده پایدار." },
  { diseaseSlug: dis("copd"), treatmentSlug: tr("copd-exacerbation"), lineOfTherapy: "rescue", isStandardOfCare: true, clinicalNotes: "مدیریت تشدید حاد." },
  { diseaseSlug: dis("epilepsy"), treatmentSlug: tr("focal-epilepsy-monotherapy"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "تک‌درمانی خط اول." },
  { diseaseSlug: dis("migraine"), treatmentSlug: tr("migraine-acute"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "درمان حمله حاد." },
  { diseaseSlug: dis("migraine"), treatmentSlug: tr("migraine-prophylaxis"), lineOfTherapy: "second_line", isStandardOfCare: true, clinicalNotes: "پیشگیری در میگرن مکرر." },
  { diseaseSlug: dis("diabetic-neuropathy"), treatmentSlug: tr("diabetic-neuropathy-pain"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "کنترل درد نوروپاتیک." },
  { diseaseSlug: dis("peptic-ulcer-disease"), treatmentSlug: tr("peptic-ulcer-nsaid"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "زخم ناشی از NSAID." },
  { diseaseSlug: dis("hepatic-encephalopathy"), treatmentSlug: tr("hepatic-encephalopathy-tx"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "لاکتولوز و اصلاح محرک." },
  { diseaseSlug: dis("hypothyroidism"), treatmentSlug: tr("hypothyroidism-replacement"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "جایگزینی لووتیروکسین." },
  { diseaseSlug: dis("hyperthyroidism-graves"), treatmentSlug: tr("hyperthyroidism-antithyroid"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "تیونامید و بتابلوکر." },
  { diseaseSlug: dis("adrenal-insufficiency"), treatmentSlug: tr("adrenal-insufficiency-chronic"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "جایگزینی مزمن آدرنال." },
  { diseaseSlug: dis("osteoporosis"), treatmentSlug: tr("osteoporosis-bisphosphonate"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "بیس‌فسفونات خط اول." },
  { diseaseSlug: dis("chronic-kidney-disease"), treatmentSlug: tr("ckd-renoprotection"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "حفاظت کلیوی CKD." },
  { diseaseSlug: dis("gout"), treatmentSlug: tr("gout-acute-flare"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "مدیریت حمله حاد نقرس." },
  { diseaseSlug: dis("iron-deficiency-anemia"), treatmentSlug: tr("anemia-iron-replacement"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "جایگزینی آهن." },
  { diseaseSlug: dis("vte-prophylaxis"), treatmentSlug: tr("vte-prophylaxis-inpatient"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "پروفیلاکسی بستری." },
  { diseaseSlug: dis("cellulitis"), treatmentSlug: tr("cellulitis-empiric"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "آنتی‌بیوتیک سلولیت." },
  { diseaseSlug: dis("infective-endocarditis"), treatmentSlug: tr("endocarditis-empiric"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "درمان تجربی وریدی." },
  { diseaseSlug: dis("acute-pericarditis"), treatmentSlug: tr("pericarditis-acute-tx"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "NSAID و کلشی‌سین." },
  { diseaseSlug: dis("ischemic-stroke"), treatmentSlug: tr("ischemic-stroke-secondary"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "پیشگیری ثانویه سکته." },
  { diseaseSlug: dis("sle-lupus"), treatmentSlug: tr("sle-baseline-hydroxychloroquine"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "درمان پایه لوپوس." },
  { diseaseSlug: dis("rheumatoid-arthritis"), treatmentSlug: tr("ra-dmard-bridging"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "درمان پل استروئیدی." },
  { diseaseSlug: dis("giant-cell-arteritis"), treatmentSlug: tr("gca-high-dose-steroid"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "استروئید فوری." },
  { diseaseSlug: dis("acute-gastroenteritis"), treatmentSlug: tr("diarrhea-rehydration"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "آبرسانی خوراکی." },
  { diseaseSlug: dis("acute-rhinosinusitis"), treatmentSlug: tr("rhinosinusitis-symptomatic"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "درمان علامتی و انتخاب آنتی‌بیوتیک." },
  { diseaseSlug: dis("megaloblastic-anemia"), treatmentSlug: tr("b12-deficiency-replacement"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "جایگزینی ویتامین B12." },
  { diseaseSlug: dis("sleep-apnea"), treatmentSlug: tr("osa-cpap-lifestyle"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "CPAP و اصلاح سبک زندگی." },
  { diseaseSlug: dis("bronchiectasis"), treatmentSlug: tr("bronchiectasis-airway-clearance"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "پاکسازی راه‌های هوایی." },
  { diseaseSlug: dis("nephrolithiasis"), treatmentSlug: tr("renal-calculi-met"), lineOfTherapy: "first_line", isStandardOfCare: true, clinicalNotes: "درمان تسهیل‌کننده دفع." },
];

export const DEMO_TREATMENT_DRUGS: readonly TreatmentDrugSeed[] = [
  { treatmentSlug: tr("htn-firstline"), drugSlug: d("losartan"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۵۰ تا ۱۰۰ میلی‌گرم روزانه", clinicalNotes: "ارجح در دیابت و پروتئینوری." },
  { treatmentSlug: tr("htn-firstline"), drugSlug: d("amlodipine"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۵ تا ۱۰ میلی‌گرم روزانه", clinicalNotes: "مؤثر در سالمندان." },
  { treatmentSlug: tr("htn-firstline"), drugSlug: d("lisinopril"), lineOfTherapy: "first_line", priorityOrder: 3, dosingSummary: "۱۰ تا ۴۰ میلی‌گرم روزانه", clinicalNotes: "مهارکننده ACE." },
  { treatmentSlug: tr("htn-firstline"), drugSlug: d("hydrochlorothiazide"), lineOfTherapy: "first_line", priorityOrder: 4, dosingSummary: "۱۲.۵ تا ۲۵ میلی‌گرم صبح", clinicalNotes: "دیورتیک تیازیدی." },
  { treatmentSlug: tr("dm2-firstline"), drugSlug: d("metformin"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۵۰۰ تا ۲۰۰۰ میلی‌گرم روزانه", clinicalNotes: "پایه درمان در eGFR ≥ 30." },
  { treatmentSlug: tr("dm2-firstline"), drugSlug: d("empagliflozin"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۱۰ تا ۲۵ میلی‌گرم روزانه", clinicalNotes: "ارجح در ریسک قلبی/کلیوی." },
  { treatmentSlug: tr("dm2-firstline"), drugSlug: d("liraglutide"), lineOfTherapy: "second_line", priorityOrder: 3, dosingSummary: "۱.۲ تا ۱.۸ میلی‌گرم زیرجلدی", clinicalNotes: "مفید برای کاهش وزن." },
  { treatmentSlug: tr("dm2-firstline"), drugSlug: d("sitagliptin"), lineOfTherapy: "alternative", priorityOrder: 4, dosingSummary: "۱۰۰ میلی‌گرم روزانه", clinicalNotes: "بدون ریسک هیپوگلیسمی." },
  { treatmentSlug: tr("asthma-stepwise"), drugSlug: d("budesonide"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۲۰۰-۴۰۰ میکروگرم هر ۱۲ ساعت", clinicalNotes: "ICS پایه." },
  { treatmentSlug: tr("asthma-stepwise"), drugSlug: d("salbutamol"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۲ پاف PRN", clinicalNotes: "داروی نجات علائم حاد." },
  { treatmentSlug: tr("asthma-stepwise"), drugSlug: d("fluticasone"), lineOfTherapy: "alternative", priorityOrder: 3, dosingSummary: "۱۰۰-۲۵۰ میکروگرم هر ۱۲ ساعت", clinicalNotes: "جایگزین ICS." },
  { treatmentSlug: tr("gerd-management"), drugSlug: d("omeprazole"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۲۰-۴۰ میلی‌گرم قبل از صبحانه", clinicalNotes: "دوره ۴ تا ۸ هفته." },
  { treatmentSlug: tr("gerd-management"), drugSlug: d("pantoprazole"), lineOfTherapy: "alternative", priorityOrder: 2, dosingSummary: "۴۰ میلی‌گرم قبل از صبحانه", clinicalNotes: "ارجح همراه کلوپیدوگرل." },
  { treatmentSlug: tr("gerd-management"), drugSlug: d("famotidine"), lineOfTherapy: "second_line", priorityOrder: 3, dosingSummary: "۲۰ میلی‌گرم هر ۱۲ ساعت", clinicalNotes: "برای علائم خفیف یا مرحله کاهش دوز." },
  { treatmentSlug: tr("hfref-gdmt"), drugSlug: d("enalapril"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۲.۵ تا ۱۰ میلی‌گرم هر ۱۲ ساعت", clinicalNotes: "ستون ۱: ACEi/ARB." },
  { treatmentSlug: tr("hfref-gdmt"), drugSlug: d("metoprolol"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "سوکسینات ۱۲.۵ تا ۲۰۰ میلی‌گرم", clinicalNotes: "ستون ۲: بتابلوکر." },
  { treatmentSlug: tr("hfref-gdmt"), drugSlug: d("spironolactone"), lineOfTherapy: "first_line", priorityOrder: 3, dosingSummary: "۲۵ میلی‌گرم روزانه", clinicalNotes: "ستون ۳: MRA." },
  { treatmentSlug: tr("hfref-gdmt"), drugSlug: d("empagliflozin"), lineOfTherapy: "first_line", priorityOrder: 4, dosingSummary: "۱۰ میلی‌گرم روزانه", clinicalNotes: "ستون ۴: SGLT2i." },
  { treatmentSlug: tr("hfref-gdmt"), drugSlug: d("furosemide"), lineOfTherapy: "second_line", priorityOrder: 5, dosingSummary: "۲۰ تا ۸۰ میلی‌گرم بر اساس احتقان", clinicalNotes: "کنترل حجم." },
  { treatmentSlug: tr("afib-stroke-prevention"), drugSlug: d("apixaban"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۵ میلی‌گرم هر ۱۲ ساعت", clinicalNotes: "کمترین ریسک خونریزی." },
  { treatmentSlug: tr("afib-stroke-prevention"), drugSlug: d("rivaroxaban"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۲۰ میلی‌گرم همراه شام", clinicalNotes: "تک‌دوز روزانه." },
  { treatmentSlug: tr("afib-stroke-prevention"), drugSlug: d("metoprolol"), lineOfTherapy: "first_line", priorityOrder: 3, dosingSummary: "۲۵ تا ۱۰۰ میلی‌گرم هر ۱۲ ساعت", clinicalNotes: "کنترل ضربان قلب." },
  { treatmentSlug: tr("acs-secondary-prevention"), drugSlug: d("aspirin"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۸۰-۱۰۰ میلی‌گرم روزانه", clinicalNotes: "ادامه مادام‌العمر." },
  { treatmentSlug: tr("acs-secondary-prevention"), drugSlug: d("clopidogrel"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۷۵ میلی‌گرم روزانه", clinicalNotes: "همراه آسپرین به مدت ۱۲ ماه." },
  { treatmentSlug: tr("acs-secondary-prevention"), drugSlug: d("atorvastatin"), lineOfTherapy: "first_line", priorityOrder: 3, dosingSummary: "۴۰ تا ۸۰ میلی‌گرم شبانه", clinicalNotes: "استاتین با شدت بالا." },
  { treatmentSlug: tr("dvt-pe-anticoagulation"), drugSlug: d("apixaban"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۱۰mg هر ۱۲ ساعت ۷ روز سپس ۵mg", clinicalNotes: "بدون نیاز به پل هپارین." },
  { treatmentSlug: tr("dvt-pe-anticoagulation"), drugSlug: d("enoxaparin"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۱mg/kg هر ۱۲ ساعت زیرجلدی", clinicalNotes: "در سرطان یا پل به وارفارین." },
  { treatmentSlug: tr("cap-outpatient"), drugSlug: d("amoxicillin"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۱ گرم هر ۸ ساعت برای ۵ روز", clinicalNotes: "بیمار سالم." },
  { treatmentSlug: tr("cap-outpatient"), drugSlug: d("doxycycline"), lineOfTherapy: "alternative", priorityOrder: 2, dosingSummary: "۱۰۰ میلی‌گرم هر ۱۲ ساعت برای ۵ روز", clinicalNotes: "حساسیت پنی‌سیلین." },
  { treatmentSlug: tr("cap-inpatient"), drugSlug: d("ceftriaxone"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۱-۲ گرم وریدی روزانه", clinicalNotes: "همراه آزیترومایسین." },
  { treatmentSlug: tr("cap-inpatient"), drugSlug: d("azithromycin"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۵۰۰ میلی‌گرم روزانه", clinicalNotes: "پوشش آتیپیک." },
  { treatmentSlug: tr("bacterial-meningitis-empiric"), drugSlug: d("ceftriaxone"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۲ گرم وریدی هر ۱۲ ساعت", clinicalNotes: "دوز مننژیتی." },
  { treatmentSlug: tr("bacterial-meningitis-empiric"), drugSlug: d("vancomycin"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۱۵-۲۰ mg/kg هر ۸-۱۲ ساعت", clinicalNotes: "پوشش پنوموکوک مقاوم." },
  { treatmentSlug: tr("bacterial-meningitis-empiric"), drugSlug: d("dexamethasone"), lineOfTherapy: "first_line", priorityOrder: 3, dosingSummary: "۱۰ میلی‌گرم هر ۶ ساعت ۴ روز", clinicalNotes: "پیش یا هم‌زمان با آنتی‌بیوتیک." },
  { treatmentSlug: tr("copd-maintenance"), drugSlug: d("tiotropium"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۱۸ میکروگرم روزانه استنشاقی", clinicalNotes: "کاهش تشدیدهای COPD." },
  { treatmentSlug: tr("focal-epilepsy-monotherapy"), drugSlug: d("levetiracetam"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۵۰۰-۱۵۰۰ میلی‌گرم هر ۱۲ ساعت", clinicalNotes: "فاقد تداخل کبدی." },
  { treatmentSlug: tr("focal-epilepsy-monotherapy"), drugSlug: d("lamotrigine"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۱۰۰-۲۰۰ میلی‌گرم هر ۱۲ ساعت", clinicalNotes: "تیتراسیون بسیار آهسته." },
  { treatmentSlug: tr("diabetic-neuropathy-pain"), drugSlug: d("duloxetine"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۶۰ میلی‌گرم روزانه", clinicalNotes: "منع در CrCl < 30." },
  { treatmentSlug: tr("diabetic-neuropathy-pain"), drugSlug: d("gabapentin"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۳۰۰-۶۰۰ میلی‌گرم هر ۸ ساعت", clinicalNotes: "تنظیم کلیوی لازم." },
  { treatmentSlug: tr("hepatic-encephalopathy-tx"), drugSlug: d("lactulose"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۳۰-۴۵ میلی‌لیتر هر ۶-۸ ساعت", clinicalNotes: "هدف ۲-۳ مدفوع نرم روزانه." },
  { treatmentSlug: tr("hypothyroidism-replacement"), drugSlug: d("levothyroxine"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۱.۶ mcg/kg روزانه ناشتا", clinicalNotes: "پایش TSH پس از ۶-۸ هفته." },
  { treatmentSlug: tr("hyperthyroidism-antithyroid"), drugSlug: d("methimazole"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۵-۲۰ میلی‌گرم روزانه", clinicalNotes: "در سه‌ماهه اول بارداری PTU ارجح است." },
  { treatmentSlug: tr("osteoporosis-bisphosphonate"), drugSlug: d("alendronate"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۷۰ میلی‌گرم هفتگی ناشتا", clinicalNotes: "حفظ وضعیت عمودی ۳۰ دقیقه." },
  { treatmentSlug: tr("gout-acute-flare"), drugSlug: d("indomethacin"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۵۰ میلی‌گرم هر ۸ ساعت", clinicalNotes: "پرهیز در AKI و زخم معده." },
  { treatmentSlug: tr("gout-acute-flare"), drugSlug: d("prednisolone"), lineOfTherapy: "alternative", priorityOrder: 2, dosingSummary: "۳۰-۴۰ میلی‌گرم روزانه ۵ روز", clinicalNotes: "ایمن‌تر در CKD." },
  { treatmentSlug: tr("mdd-firstline-ssri"), drugSlug: d("sertraline"), lineOfTherapy: "first_line", priorityOrder: 1, dosingSummary: "۵۰-۲۰۰ میلی‌گرم روزانه", clinicalNotes: "ایمن در بیماران قلبی." },
  { treatmentSlug: tr("mdd-firstline-ssri"), drugSlug: d("escitalopram"), lineOfTherapy: "first_line", priorityOrder: 2, dosingSummary: "۱۰-۲۰ میلی‌گرم روزانه", clinicalNotes: "تحمل‌پذیری عالی." },
];

export const DEMO_DRUG_INTERACTIONS: readonly DrugInteractionSeed[] = [
  {
    drug1Slug: d("atorvastatin"), drug2Slug: d("warfarin"),
    precipitantSlug: d("atorvastatin"), objectSlug: d("warfarin"),
    severity: "moderate", mechanismType: "pharmacokinetic",
    clinicalConsequencePersian: "آتورواستاتین ممکن است به طور خفیف سطح وارفارین را افزایش و INR را بالا ببرد.",
    managementActionPersian: "پایش INR پس از شروع یا تغییر دوز آتورواستاتین.",
  },
  {
    drug1Slug: d("clopidogrel"), drug2Slug: d("omeprazole"),
    precipitantSlug: d("omeprazole"), objectSlug: d("clopidogrel"),
    severity: "major", mechanismType: "pharmacokinetic",
    clinicalConsequencePersian: "امپرازول با مهار CYP2C19 تبدیل کلوپیدوگرل به متابولیت فعال را کاهش داده و اثر ضدپلاکتی را کم می‌کند.",
    managementActionPersian: "به جای امپرازول از پنتوپرازول یا فاموتیدین استفاده شود.",
  },
  {
    drug1Slug: d("meropenem"), drug2Slug: d("valproate-sodium"),
    precipitantSlug: d("meropenem"), objectSlug: d("valproate-sodium"),
    severity: "contraindicated", mechanismType: "pharmacokinetic",
    clinicalConsequencePersian: "کارباپنم‌ها (مروپنم) سطح سرمی والپروات را طی ۲۴ تا ۴۸ ساعت به شدت (۶۰-۹۰٪) کاهش داده و خطر تشنج راجعه ایجاد می‌کنند.",
    managementActionPersian: "از مصرف هم‌زمان اجتناب شود؛ در صورت اجبار به مروپنم، داروی ضدصرع جایگزین (مانند لوتیراستام) اضافه گردد.",
  },
  {
    drug1Slug: d("lisinopril"), drug2Slug: d("spironolactone"),
    precipitantSlug: d("spironolactone"), objectSlug: d("lisinopril"),
    severity: "major", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "افزایش قابل توجه خطر هیپرکالمی تهدیدکننده حیات به ویژه در CKD و سالمندان.",
    managementActionPersian: "پایش دقیق پتاسیم سرم و کراتینین طی ۱ هفته پس از شروع یا تغییر دوز و محدودیت مکمل پتاسیم.",
  },
  {
    drug1Slug: d("losartan"), drug2Slug: d("spironolactone"),
    precipitantSlug: d("spironolactone"), objectSlug: d("losartan"),
    severity: "major", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "مهار هم‌زمان RAAS خطر هیپرکالمی را افزایش می‌دهد.",
    managementActionPersian: "پایش منظم پتاسیم و کراتینین سرم.",
  },
  {
    drug1Slug: d("ibuprofen"), drug2Slug: d("warfarin"),
    precipitantSlug: d("ibuprofen"), objectSlug: d("warfarin"),
    severity: "major", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "افزایش شدید خطر خونریزی گوارشی و سیستمیک ناشی از اثر ضدپلاکتی و آسیب مخاطی NSAID همراه ضدانعقاد.",
    managementActionPersian: "تا حد امکان اجتناب شود و استامینوفن جایگزین گردد؛ در صورت ضرورت PPI اضافه شود.",
  },
  {
    drug1Slug: d("aspirin"), drug2Slug: d("warfarin"),
    precipitantSlug: d("aspirin"), objectSlug: d("warfarin"),
    severity: "major", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "خطر خونریزی ماژور و گوارشی در ترکیب ضدانعقاد و ضدپلاکت افزایش می‌یابد.",
    managementActionPersian: "فقط در اندیکاسیون‌های قطعی (دریچه مکانیکی یا ACS اخیر) همراه با PPI تجویز شود.",
  },
  {
    drug1Slug: d("furosemide"), drug2Slug: d("digoxin"),
    precipitantSlug: d("furosemide"), objectSlug: d("digoxin"),
    severity: "major", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "هیپوکالمی و هیپومنیزمی ناشی از فوروزماید خطر سمیت دیگوکسین و آریتمی‌های کشنده را به‌شدت افزایش می‌دهد.",
    managementActionPersian: "پایش منظم پتاسیم و منیزیم سرم و اصلاح سریع کمبودها.",
  },
  {
    drug1Slug: d("amiodarone"), drug2Slug: d("warfarin"),
    precipitantSlug: d("amiodarone"), objectSlug: d("warfarin"),
    severity: "major", mechanismType: "pharmacokinetic",
    clinicalConsequencePersian: "آمیودارون متابولیسم وارفارین (CYP2C9) را مهار کرده و INR را به‌شدت افزایش می‌دهد.",
    managementActionPersian: "کاهش دوز وارفارین به میزان ۳۰ تا ۵۰ درصد هنگام شروع آمیودارون و پایش مکرر INR.",
  },
  {
    drug1Slug: d("amiodarone"), drug2Slug: d("digoxin"),
    precipitantSlug: d("amiodarone"), objectSlug: d("digoxin"),
    severity: "major", mechanismType: "pharmacokinetic",
    clinicalConsequencePersian: "آمیودارون با مهار P-gp کلیرانس دیگوکسین را کاهش و سطح سرمی آن را تقریباً دو برابر می‌کند.",
    managementActionPersian: "کاهش دوز دیگوکسین به نصف هنگام شروع آمیودارون و پایش سطح سرمی دیگوکسین.",
  },
  {
    drug1Slug: d("ciprofloxacin"), drug2Slug: d("theophylline"),
    precipitantSlug: d("ciprofloxacin"), objectSlug: d("theophylline"),
    severity: "major", mechanismType: "pharmacokinetic",
    clinicalConsequencePersian: "سیپروفلوکساسین با مهار CYP1A2 سطح تئوفیلین را بالا برده و خطر تشنج و آریتمی ایجاد می‌کند.",
    managementActionPersian: "انتخاب آنتی‌بیوتیک جایگزین یا کاهش دوز تئوفیلین و پایش سطح سرمی.",
  },
  {
    drug1Slug: d("sertraline"), drug2Slug: d("tramadol"),
    precipitantSlug: d("tramadol"), objectSlug: d("sertraline"),
    severity: "major", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "افزایش خطر سندرم سروتونین و کاهش آستانه تشنج.",
    managementActionPersian: "استفاده از مسکن غیرسروتونرژیک یا پایش دقیق علائم سندرم سروتونین.",
  },
  {
    drug1Slug: d("fluoxetine"), drug2Slug: d("tramadol"),
    precipitantSlug: d("fluoxetine"), objectSlug: d("tramadol"),
    severity: "major", mechanismType: "mixed",
    clinicalConsequencePersian: "فلوکستین با مهار CYP2D6 تبدیل ترامادول به متابولیت فعال M1 را کم کرده و هم‌زمان خطر سندرم سروتونین و تشنج را بالا می‌برد.",
    managementActionPersian: "اجتناب از ترکیب و انتخاب مسکن جایگزین.",
  },
  {
    drug1Slug: d("gabapentin"), drug2Slug: d("morphine"),
    precipitantSlug: d("gabapentin"), objectSlug: d("morphine"),
    severity: "major", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "ترکیب گاباپنتینوئیدها با اپیوئیدها خطر دپرسیون شدید تنفسی و مرگ‌ومیر را افزایش می‌دهد.",
    managementActionPersian: "پرهیز از تجویز هم‌زمان در حد امکان یا شروع با کمترین دوز و پایش خواب‌آلودگی.",
  },
  {
    drug1Slug: d("diazepam"), drug2Slug: d("oxycodone"),
    precipitantSlug: d("diazepam"), objectSlug: d("oxycodone"),
    severity: "major", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "هشدار جعبه سیاه: ترکیب بنزودیازپین و اپیوئید باعث دپرسیون شدید تنفسی، کما و مرگ می‌شود.",
    managementActionPersian: "پرهیز از تجویز هم‌زمان مگر در نبود هیچ گزینه درمانی دیگر، با حداقل دوز و مدت.",
  },
  {
    drug1Slug: d("piperacillin-tazobactam"), drug2Slug: d("vancomycin"),
    precipitantSlug: d("piperacillin-tazobactam"), objectSlug: d("vancomycin"),
    severity: "major", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "افزایش قابل توجه خطر آسیب حاد کلیوی (AKI) در مقایسه با ونکومایسین همراه سفپیم یا مروپنم.",
    managementActionPersian: "پایش روزانه کراتینین یا استفاده از سفپیم/مروپنم در نبود اندیکاسیون اختصاصی.",
  },
  {
    drug1Slug: d("metronidazole"), drug2Slug: d("warfarin"),
    precipitantSlug: d("metronidazole"), objectSlug: d("warfarin"),
    severity: "major", mechanismType: "pharmacokinetic",
    clinicalConsequencePersian: "مترونیدازول متابولیسم S-وارفارین (CYP2C9) را مهار و INR را به‌شدت افزایش می‌دهد.",
    managementActionPersian: "کاهش پیشگیرانه ۲۵-۳۰٪ دوز وارفارین و کنترل مکرر INR.",
  },
  {
    drug1Slug: d("azithromycin"), drug2Slug: d("ondansetron"),
    precipitantSlug: d("azithromycin"), objectSlug: d("ondansetron"),
    severity: "moderate", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "اثر تجمعی بر طولانی شدن فاصله QT و خطر آریتمی Torsades de Pointes.",
    managementActionPersian: "بررسی ECG پایه و اصلاح هیپوکالمی/هیپومنیزمی در بیماران پرخطر.",
  },
  {
    drug1Slug: d("ibuprofen"), drug2Slug: d("lisinopril"),
    precipitantSlug: d("ibuprofen"), objectSlug: d("lisinopril"),
    severity: "moderate", mechanismType: "pharmacodynamic",
    clinicalConsequencePersian: "NSAIDها اثر کاهنده فشار خون ACEi را کاهش داده و در همراهی با دیورتیک خطر AKI (Triple Whammy) ایجاد می‌کنند.",
    managementActionPersian: "پرهیز از مصرف مزمن NSAID؛ استفاده از استامینوفن و پایش کراتینین.",
  },
  {
    drug1Slug: d("valproate-sodium"), drug2Slug: d("lamotrigine"),
    precipitantSlug: d("valproate-sodium"), objectSlug: d("lamotrigine"),
    severity: "major", mechanismType: "pharmacokinetic",
    clinicalConsequencePersian: "والپروات گلوکورونیداسیون لاموتریژین را مهار و نیمه‌عمر آن را دو برابر می‌کند که خطر راش شدید SJS/TEN را بالا می‌برد.",
    managementActionPersian: "کاهش دوز شروع و نگهدارنده لاموتریژین به نصف و تیتراسیون بسیار آهسته.",
  },
];
