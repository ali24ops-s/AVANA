import React from "react";
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ClinicalEvidencePanel } from "../components/pocket/ClinicalEvidencePanel.js";

describe("ClinicalEvidencePanel (Phase 2A)", () => {
  it("renders honest empty state when no supporting assertions exist", () => {
    render(
      <MemoryRouter>
        <ClinicalEvidencePanel supportingAssertionIds={[]} citations={[]} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("clinical-evidence-empty")).toBeInTheDocument();
    expect(
      screen.getByText("شواهد تأییدشده‌ای برای این بخش ثبت نشده است."),
    ).toBeInTheDocument();
  });

  it("hides panel when section is clinically verified without leaking internal IDs", () => {
    const assertionId = "3147aa97-cf8b-4e90-95af-534e2f8b65ac";
    render(
      <MemoryRouter>
        <ClinicalEvidencePanel
          supportingAssertionIds={[assertionId]}
          isClinicallyVerified={true}
          citations={[
            {
              sourceTitle: "Lexicomp Drug Information",
              publisher: "Wolters Kluwer",
              sourceType: "monograph",
              editionOrVersion: "2026.1",
              publicationDate: "2026-01-01",
              doi: "10.1000/test",
              canonicalUrl: "https://example.com/lexicomp",
              locationReference: "Dosing Section",
              evidenceGrade: "A",
              accessedAt: "2026-06-01",
            },
          ]}
        />
      </MemoryRouter>,
    );

    expect(screen.queryByTestId("verification-badge-verified")).not.toBeInTheDocument();
    expect(screen.queryByTestId("clinical-evidence-panel")).not.toBeInTheDocument();
    expect(screen.queryByTestId("clinical-evidence-empty")).not.toBeInTheDocument();
    expect(screen.queryByText(assertionId)).not.toBeInTheDocument();
  });

  it("renders unverified badge without fabricating citations when section is not clinically verified", () => {
    render(
      <MemoryRouter>
        <ClinicalEvidencePanel
          supportingAssertionIds={["3147aa97-cf8b-4e90-95af-534e2f8b65ac"]}
          isClinicallyVerified={false}
          citations={[]}
        />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("clinical-evidence-panel")).toBeInTheDocument();
    expect(screen.getByTestId("verification-badge-unverified")).toBeInTheDocument();
    expect(screen.queryByText("Lexicomp Drug Information")).not.toBeInTheDocument();
  });
});
