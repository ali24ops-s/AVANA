import { describe, expect, it } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  sanitizePocketApiPayload,
  sanitizePocketDisplayText,
} from "../components/pocket/pocketFormatters.js";
import { DrugMonographView } from "../components/pocket/DrugMonographView.js";
import { AssertionCard } from "../components/pocket/AssertionCard.js";
import { ClinicalEvidencePanel } from "../components/pocket/ClinicalEvidencePanel.js";
import { PocketDiscoveryCard } from "../components/pocket/PocketDiscoveryCard.js";
import type { ConsumerClinicalProfile, PublishedAssertionItem } from "../lib/api/pocket.js";

describe("Pocket Display Sanitizer", () => {
  it("strips [synthetic_dataset], [DEMO - synthetic_dataset], and synthetic_dataset- from visible text", () => {
    expect(sanitizePocketDisplayText("[synthetic_dataset] مکانیسم اثر وارفارین")).toBe(
      "مکانیسم اثر وارفارین",
    );
    expect(
      sanitizePocketDisplayText("[DEMO - synthetic_dataset] FDA Drug Labeling Reference Model"),
    ).toBe("FDA Drug Labeling Reference Model");
    expect(sanitizePocketDisplayText("synthetic_dataset-2026")).toBe("2026");
    expect(sanitizePocketDisplayText("متن عادی بدون برچسب")).toBe("متن عادی بدون برچسب");
  });

  it("sanitizes Pocket API payloads while preserving internal metadata and identifiers", () => {
    const raw = {
      id: "11111111-1111-4111-8111-111111111111",
      slug: "pocket-demo-drug-warfarin",
      code: "pocket-demo-src-fda-label",
      assertionKey: "pocket-demo-drug-warfarin-moa",
      licenseType: "synthetic_dataset",
      sourceTitle: "[DEMO - synthetic_dataset] FDA Drug Labeling Reference Model",
      editionOrVersion: "synthetic_dataset-2026",
      statementText: "[synthetic_dataset] مهار آنزیم VKOR در کبد.",
      nested: {
        content: "[synthetic_dataset] دوز بزرگسالان تنظیم بر اساس INR.",
        status: "published",
      },
    };

    const cleaned = sanitizePocketApiPayload(raw);

    expect(cleaned.sourceTitle).toBe("FDA Drug Labeling Reference Model");
    expect(cleaned.editionOrVersion).toBe("2026");
    expect(cleaned.statementText).toBe("مهار آنزیم VKOR در کبد.");
    expect(cleaned.nested.content).toBe("دوز بزرگسالان تنظیم بر اساس INR.");
    // Internal metadata must remain intact
    expect(cleaned.licenseType).toBe("synthetic_dataset");
    expect(cleaned.slug).toBe("pocket-demo-drug-warfarin");
    expect(cleaned.code).toBe("pocket-demo-src-fda-label");
    expect(cleaned.assertionKey).toBe("pocket-demo-drug-warfarin-moa");
  });

  it("never renders synthetic_dataset tags in DrugMonographView DOM", () => {
    const profile: ConsumerClinicalProfile = {
      identity: {
        id: "11111111-1111-4111-8111-111111111111",
        type: "drug",
        slug: "pocket-demo-drug-warfarin",
        nameEn: "Warfarin",
        nameFa: "وارفارین",
        classification: "Anticoagulants",
        publishedAt: "2026-11-29T00:00:00.000Z",
        versionNumber: 1,
      },
      clinicalSections: [
        {
          sectionKey: "mechanism_of_action",
          titleFa: "مکانیسم اثر",
          content: "[synthetic_dataset] مهار فاکتورهای انعقادی وابسته به ویتامین K.",
          supportingAssertionIds: ["a-1"],
          isClinicallyVerified: true,
          citations: [
            {
              sourceTitle: "[DEMO - synthetic_dataset] FDA Drug Labeling Reference",
              publisher: "FDA Pattern",
              sourceType: "regulatory_label",
              editionOrVersion: "synthetic_dataset-2026",
              publicationDate: "2026-01-01",
              doi: null,
              canonicalUrl: null,
              locationReference: "Label Sec 12",
              evidenceGrade: "A",
              accessedAt: "2026-11-29",
            },
          ],
        },
        {
          sectionKey: "standard_adult_dose",
          titleFa: "دوز استاندارد بزرگسالان",
          content: "[synthetic_dataset] ۲ تا ۱۰ میلی‌گرم روزانه.",
          supportingAssertionIds: ["a-2"],
          isClinicallyVerified: true,
          citations: [],
        },
      ],
      specializedData: {
        dosingRules: [],
        renalAdjustments: [],
        hepaticAdjustments: [],
        safetyProfiles: [],
        emergencySteps: [],
        emergencyMedications: [],
      },
      evidence: {
        aggregateType: "drug",
        aggregateId: "11111111-1111-4111-8111-111111111111",
        currentVersion: 1,
        assertions: [
          {
            id: "a-1",
            assertionRootId: "r-1",
            versionNumber: 1,
            assertionType: "mechanism_of_action",
            statementText: "[synthetic_dataset] مهار فاکتورهای انعقادی وابسته به ویتامین K.",
            jurisdiction: "global",
            targetPopulation: "adult",
            clinicalSetting: "all",
            publishedAt: "2026-11-29T00:00:00.000Z",
            validUntilDate: null,
            isClinicallyVerified: true,
            verifiedAt: "2026-11-29T00:00:00.000Z",
            citations: [],
          },
        ],
      },
    };

    const { container } = render(
      <MemoryRouter>
        <DrugMonographView
          profile={profile}
          relatedGroups={[]}
          isLoadingRelated={false}
          isRelatedError={false}
          onRetryRelated={() => {}}
          isOffline={false}
        />
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: "مکانیسم اثر" }));
    expect(container.textContent).toContain("مهار فاکتورهای انعقادی وابسته به ویتامین K.");
    expect(container.textContent).not.toMatch(/synthetic_dataset/i);

    fireEvent.click(screen.getByRole("button", { name: "دوزاژ و نحوه مصرف" }));
    expect(container.textContent).toContain("۲ تا ۱۰ میلی‌گرم روزانه.");
    expect(container.textContent).not.toMatch(/synthetic_dataset/i);
  });

  it("never renders synthetic_dataset tags in AssertionCard, ClinicalEvidencePanel, or PocketDiscoveryCard", () => {
    const assertion: PublishedAssertionItem = {
      id: "a-1",
      assertionRootId: "r-1",
      versionNumber: 1,
      assertionType: "dosing_rule",
      statementText: "[synthetic_dataset] دوز روزانه ۵۰۰ میلی‌گرم.",
      jurisdiction: "global",
      targetPopulation: "adult",
      clinicalSetting: "outpatient",
      publishedAt: "2026-11-29T00:00:00.000Z",
      validUntilDate: null,
      isClinicallyVerified: true,
      verifiedAt: "2026-11-29T00:00:00.000Z",
      citations: [
        {
          sourceTitle: "[DEMO - synthetic_dataset] مرجع آزمایشی فارماکوتراپی",
          publisher: "AVANA Sandbox",
          sourceType: "clinical_guideline",
          editionOrVersion: "synthetic_dataset-v2.0",
          publicationDate: "2026-01-01",
          doi: null,
          canonicalUrl: null,
          locationReference: "Sec 1",
          evidenceGrade: "A",
          accessedAt: "2026-11-29",
        },
      ],
    };

    const { container } = render(
      <MemoryRouter>
        <AssertionCard assertion={assertion} />
        <ClinicalEvidencePanel
          supportingAssertionIds={["a-1"]}
          citations={assertion.citations}
          isClinicallyVerified
        />
        <PocketDiscoveryCard
          item={{
            id: "d-1",
            slug: "pocket-demo-drug-metformin",
            type: "drug",
            titleEn: "Metformin",
            titleFa: "متفورمین",
            classification: "Antidiabetics",
            summary: "[synthetic_dataset] داروی خط اول دیابت نوع ۲.",
            category: "Antidiabetics",
            publishedAt: "2026-11-29T00:00:00.000Z",
            versionNumber: 1,
            verification: {
              isClinicallyVerified: true,
              verifiedAssertionsCount: 1,
              totalAssertionsCount: 1,
              lastVerifiedAt: "2026-11-29T00:00:00.000Z",
            },
          }}
        />
      </MemoryRouter>,
    );

    expect(container.textContent).toContain("دوز روزانه ۵۰۰ میلی‌گرم.");
    expect(container.textContent).toContain("داروی خط اول دیابت نوع ۲.");
    expect(container.textContent).not.toMatch(/synthetic_dataset/i);
  });
});
