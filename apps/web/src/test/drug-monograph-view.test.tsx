import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DrugMonographView } from "../components/pocket/DrugMonographView.js";
import type {
  ConsumerClinicalProfile,
  PocketRelatedEntitiesResponse,
} from "../lib/api/pocket.js";

const FULL_DRUG_PROFILE: ConsumerClinicalProfile = {
  identity: {
    id: "05811309-2be6-465e-ba3b-50ad4161064c",
    type: "drug",
    slug: "propranolol-demo",
    nameEn: "Propranolol",
    nameFa: "پروپرانولول",
    classification: "بتابلوکر غیراختصاصی",
    publishedAt: "2026-06-01T00:00:00Z",
    versionNumber: 2,
    brandNames: ["Inderal"],
  },
  clinicalSections: [
    {
      sectionKey: "mechanism_of_action",
      titleFa: "مکانیسم اثر",
      content: "مسدودکننده غیراختصاصی گیرنده‌های بتا-آدرنرژیک.",
      supportingAssertionIds: ["asrt-moa-1"],
      isValid: true,
      isClinicallyVerified: true,
      citations: [
        {
          sourceTitle: "Goodman & Gilman",
          publisher: "McGraw Hill",
          sourceType: "textbook",
          editionOrVersion: "14th",
          publicationDate: "2023-01-01",
          doi: null,
          canonicalUrl: null,
          locationReference: "Ch. 12",
          evidenceGrade: "A",
          accessedAt: "2026-06-01",
        },
      ],
    },
    {
      sectionKey: "standard_adult_dose",
      titleFa: "دوز استاندارد بزرگسالان",
      content: "۴۰ میلی‌گرم خوراکی دو بار در روز.",
      supportingAssertionIds: ["asrt-dose-1"],
      isValid: true,
      isClinicallyVerified: true,
      citations: [],
    },
    {
      sectionKey: "therapeutic_monitoring",
      titleFa: "پایش درمان",
      content: "پایش ضربان قلب و فشار خون.",
      supportingAssertionIds: ["asrt-mon-1"],
      isValid: true,
      isClinicallyVerified: true,
      citations: [],
    },
  ],
  specializedData: {
    dosingRules: [
      {
        assertionId: "asrt-dose-1",
        regimenStage: "initial",
        administrationModality: "oral",
        dosingBasis: "fixed",
        doseAmountMin: "40",
        doseAmountMax: "80",
        doseUnit: "mg",
        perWeightUnit: null,
        perBsaUnit: null,
        infusionRateValueMin: null,
        infusionRateValueMax: null,
        infusionRateUnit: null,
        compatibleDiluents: null,
        route: "PO",
        frequency: "BID",
        scheduleType: "standard",
        maxSingleDoseAmount: "160",
        maxDailyDoseAmount: "320",
        populationTier: "بزرگسالان",
        pregnancyTrimester: "all",
        lactationCompatibility: "compatible",
        instructionsPersian: "همراه غذا مصرف شود.",
      },
    ],
    renalAdjustments: [
      {
        assertionId: "asrt-renal-1",
        metricType: "crcl",
        tierMinMlMin: "10",
        tierMaxMlMin: "30",
        dialysisSetting: "none",
        adjustmentType: "dose_reduction",
        adjustedDoseAmount: "20",
        adjustedDoseUnit: "mg",
        adjustedFrequency: "BID",
        percentageOfNormalDose: "50",
        dialysisSupplementNotes: null,
        clinicalGuidancePersian: "کاهش ۵۰٪ دوز در نارسایی کلیوی.",
      },
    ],
    hepaticAdjustments: [
      {
        assertionId: "asrt-hep-1",
        childPughClass: "Class C",
        adjustmentAction: "reduce",
        percentageDoseReduction: "50",
        clinicalGuidancePersian: "شروع با کمترین دوز مؤثر.",
      },
    ],
    safetyProfiles: [
      {
        assertionId: "asrt-safe-1",
        profileType: "contraindication",
        clinicalTerm: "آسم برونشیال شدید",
        severity: "critical",
        incidencePercentageMin: null,
        incidencePercentageMax: null,
        clinicalManagementNotes: "ممنوعیت مصرف قطعی.",
      },
    ],
    emergencySteps: [],
    emergencyMedications: [],
  },
  evidence: {
    totalVerifiedAssertions: 4,
    assertions: [
      {
        id: "asrt-moa-1",
        assertionRootId: "root-1",
        versionNumber: 1,
        previousVersionId: null,
        aggregateType: "drug",
        aggregateId: "05811309-2be6-465e-ba3b-50ad4161064c",
        assertionType: "mechanism_of_action",
        assertionKey: "drug.moa",
        statementText: "مسدودکننده غیراختصاصی گیرنده‌های بتا-آدرنرژیک.",
        jurisdiction: "IR",
        targetPopulation: "adult",
        clinicalSetting: "outpatient",
        validUntilDate: null,
        publishedAt: "2026-06-01T00:00:00Z",
        isClinicallyVerified: true,
        verifiedAt: "2026-06-01T00:00:00Z",
        citations: [],
      },
    ],
  },
};

const RELATED_DATA: PocketRelatedEntitiesResponse = {
  aggregateType: "drug",
  aggregateId: "05811309-2be6-465e-ba3b-50ad4161064c",
  groups: [
    {
      relationshipCategory: "indicated_diseases",
      relationshipLabelFa: "بیماری‌ها و اندیکاسیون‌های مرتبط",
      entities: [
        {
          id: "dis-htn",
          slug: "hypertension",
          type: "disease",
          titleEn: "Hypertension",
          titleFa: "پرفشاری خون",
          classification: "I10",
          relationshipType: "خط اول",
          clinicalNotes: "کنترل فشار خون سیستمیک.",
          verification: {
            isClinicallyVerified: true,
            verifiedAssertionsCount: 1,
            totalAssertionsCount: 1,
            lastVerifiedAt: "2026-06-01T00:00:00Z",
          },
        },
      ],
    },
    {
      relationshipCategory: "interactions",
      relationshipLabelFa: "تداخلات دارویی مهم",
      entities: [
        {
          id: "drug-verapamil",
          slug: "verapamil",
          type: "drug",
          titleEn: "Verapamil",
          titleFa: "وراپامیل",
          classification: "CCB",
          relationshipType: "تداخل: major",
          interactionSeverity: "major",
          interactionConsequence: "خطر برادی‌کاردی شدید و بلوک قلبی",
          interactionManagement: "از مصرف همزمان خودداری شود",
          verification: {
            isClinicallyVerified: true,
            verifiedAssertionsCount: 1,
            totalAssertionsCount: 1,
            lastVerifiedAt: "2026-06-01T00:00:00Z",
          },
        },
      ],
    },
  ],
};

describe("DrugMonographView (Phase 2B)", () => {
  it("renders structured Drug Monograph with identity, mechanism, indications, dosing, adjustments, safety, interactions, and monitoring without UUID/slug", () => {
    render(
      <MemoryRouter>
        <DrugMonographView
          profile={FULL_DRUG_PROFILE}
          relatedData={RELATED_DATA}
          isRelatedLoading={false}
          isRelatedError={false}
        />
      </MemoryRouter>,
    );

    // Header
    expect(screen.getByRole("heading", { name: "پروپرانولول" })).toBeInTheDocument();
    expect(screen.getByText("Propranolol")).toBeInTheDocument();
    expect(screen.getByText("Inderal")).toBeInTheDocument();
    expect(screen.getByText("رده دارویی: بتابلوکر غیراختصاصی")).toBeInTheDocument();
    expect(screen.queryByText(/05811309-2be6/)).not.toBeInTheDocument();
    expect(screen.queryByText(/propranolol-demo/)).not.toBeInTheDocument();

    // Sections
    fireEvent.click(screen.getByRole("button", { name: "مکانیسم اثر" }));
    expect(screen.getByText("مسدودکننده غیراختصاصی گیرنده‌های بتا-آدرنرژیک.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "موارد مصرف (اندیکاسیون‌ها)" }));
    expect(screen.getByText("پرفشاری خون")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "دوزاژ و نحوه مصرف" }));
    expect(screen.getByText("۴۰ میلی‌گرم خوراکی دو بار در روز.")).toBeInTheDocument();
    expect(screen.getByText("40 - 80 mg")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "تعدیل دوز کلیوی و کبدی" }));
    expect(screen.getByText("کاهش ۵۰٪ دوز در نارسایی کلیوی.")).toBeInTheDocument();
    expect(screen.getByText("Class C")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "ایمنی دارو (منع مصرف، هشدارها و عوارض)" }));
    expect(screen.getByText("آسم برونشیال شدید")).toBeInTheDocument();
    expect(screen.getByText("حیاتی / بحرانی")).toBeInTheDocument();

    // Interactions
    fireEvent.click(screen.getByRole("button", { name: "تداخلات دارویی" }));
    expect(screen.getByText("وراپامیل")).toBeInTheDocument();
    expect(screen.getByText("شدید")).toBeInTheDocument();
    expect(screen.getByText(/خطر برادی‌کاردی شدید و بلوک قلبی/)).toBeInTheDocument();

    // Monitoring tab
    fireEvent.click(screen.getByRole("button", { name: "پایش، مشاوره و مسمومیت" }));
    expect(screen.getByText("پایش ضربان قلب و فشار خون.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "نکات مشاوره بیمار" }));
    expect(screen.getByText("نکات مشاوره‌ای بیمار ثبت نشده است")).toBeInTheDocument();
  });

  it("renders explicit empty states across all sections when drug has zero verified assertions", () => {
    const emptyProfile: ConsumerClinicalProfile = {
      identity: {
        id: "drug-empty",
        type: "drug",
        slug: "empty-drug",
        nameEn: "EmptyDrug",
        nameFa: "داروی آزمایشی",
        classification: "کلاس نمونه",
        publishedAt: null,
        versionNumber: 1,
        brandNames: ["BrandDemo"],
      },
      clinicalSections: [],
      specializedData: {
        dosingRules: [],
        renalAdjustments: [],
        hepaticAdjustments: [],
        safetyProfiles: [],
        emergencySteps: [],
        emergencyMedications: [],
      },
      evidence: {
        totalVerifiedAssertions: 0,
        assertions: [],
      },
    };

    render(
      <MemoryRouter>
        <DrugMonographView
          profile={emptyProfile}
          isRelatedLoading={false}
          isRelatedError={false}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText(/نام‌های تجاری ثبت‌شده:/)).toBeInTheDocument();
    expect(screen.getByText("BrandDemo")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "مکانیسم اثر" }));
    expect(screen.getByText("اطلاعات مکانیسم اثر تأییدشده ثبت نشده است")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "موارد مصرف (اندیکاسیون‌ها)" }));
    expect(screen.getByText("مورد مصرف مرتبطی ثبت نشده است")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "دوزاژ و نحوه مصرف" }));
    expect(screen.getByText("اطلاعات دوزاژ تأییدشده ثبت نشده است")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "تعدیل دوز کلیوی و کبدی" }));
    expect(screen.getByText("تنظیم دوز کلیوی ساختاریافته‌ای برای این دارو ثبت نشده است.")).toBeInTheDocument();
    expect(screen.getByText("تنظیم دوز کبدی ساختاریافته‌ای برای این دارو ثبت نشده است.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "ایمنی دارو (منع مصرف، هشدارها و عوارض)" }));
    expect(screen.getByText("پروفایل ایمنی یا هشدار تأییدشده‌ای ثبت نشده است")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "تداخلات دارویی" }));
    expect(screen.getByText("تداخل دارویی تأییدشده‌ای ثبت نشده است")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "پایش، مشاوره و مسمومیت" }));
    expect(screen.getByText("اطلاعات پایش درمان ثبت نشده است")).toBeInTheDocument();
  });
});
