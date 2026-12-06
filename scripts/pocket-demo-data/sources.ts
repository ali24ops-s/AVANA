/**
 * Synthetic-tagged reference sources for AVANA Pocket Local Demo.
 *
 * IMPORTANT: All sources in this file are marked with `synthetic_dataset` in
 * metadata (`licenseType`, `editionOrVersion`, and `code` prefix `pocket-demo-src-`).
 * No fabricated DOIs, PMIDs, or article URLs are included.
 */

export interface DemoSourceSeed {
  code: string;
  title: string;
  publisher: string;
  sourceType: "clinical_guideline" | "regulatory_label" | "pharmacopoeia" | "textbook" | "consensus_statement";
  editionOrVersion: string;
  publicationDate: string;
  licenseType: string;
  auditStatus: "approved";
  locationPrefix: string;
}

export const DEMO_SOURCES: readonly DemoSourceSeed[] = [
  {
    code: "pocket-demo-src-clinical-ref",
    title: "مرجع آزمایشی فارماکوتراپی و راهنمای بالینی AVANA",
    publisher: "AVANA Clinical Editorial Sandbox (Synthetic Demo)",
    sourceType: "clinical_guideline",
    editionOrVersion: "synthetic_dataset-v2.0",
    publicationDate: "2026-01-01",
    licenseType: "synthetic_dataset",
    auditStatus: "approved",
    locationPrefix: "Synthetic Clinical Ref Sec",
  },
  {
    code: "pocket-demo-src-fda-label",
    title: "FDA Drug Labeling Reference Model (Local Test)",
    publisher: "FDA / DailyMed Reference Pattern (Synthetic Demo)",
    sourceType: "regulatory_label",
    editionOrVersion: "synthetic_dataset-2026",
    publicationDate: "2026-01-15",
    licenseType: "synthetic_dataset",
    auditStatus: "approved",
    locationPrefix: "Label Sec",
  },
  {
    code: "pocket-demo-src-dailymed",
    title: "DailyMed Structured Product Labeling Sandbox",
    publisher: "NIH / NLM DailyMed Pattern (Synthetic Demo)",
    sourceType: "regulatory_label",
    editionOrVersion: "synthetic_dataset-2026",
    publicationDate: "2026-02-01",
    licenseType: "synthetic_dataset",
    auditStatus: "approved",
    locationPrefix: "SPL Sec",
  },
  {
    code: "pocket-demo-src-who-eml",
    title: "WHO Model List & Essential Medicines Sandbox",
    publisher: "WHO Essential Medicines Pattern (Synthetic Demo)",
    sourceType: "pharmacopoeia",
    editionOrVersion: "synthetic_dataset-23rd",
    publicationDate: "2025-10-01",
    licenseType: "synthetic_dataset",
    auditStatus: "approved",
    locationPrefix: "WHO EML Sec",
  },
  {
    code: "pocket-demo-src-nice-ng",
    title: "NICE Clinical Guidelines Reference Sandbox",
    publisher: "NICE Guidelines Pattern (Synthetic Demo)",
    sourceType: "clinical_guideline",
    editionOrVersion: "synthetic_dataset-2026",
    publicationDate: "2026-01-20",
    licenseType: "synthetic_dataset",
    auditStatus: "approved",
    locationPrefix: "NICE Guidance Sec",
  },
  {
    code: "pocket-demo-src-cdc-id",
    title: "CDC Infectious Disease & Immunization Sandbox",
    publisher: "CDC Clinical Guidance Pattern (Synthetic Demo)",
    sourceType: "clinical_guideline",
    editionOrVersion: "synthetic_dataset-2026",
    publicationDate: "2026-02-10",
    licenseType: "synthetic_dataset",
    auditStatus: "approved",
    locationPrefix: "CDC Sec",
  },
  {
    code: "pocket-demo-src-nih-pubmed",
    title: "NIH / MedlinePlus & Pharmacotherapy Synthesis",
    publisher: "NIH Clinical Information Pattern (Synthetic Demo)",
    sourceType: "textbook",
    editionOrVersion: "synthetic_dataset-2026",
    publicationDate: "2026-01-10",
    licenseType: "synthetic_dataset",
    auditStatus: "approved",
    locationPrefix: "NIH Monograph Sec",
  },
  {
    code: "pocket-demo-src-cardio-gl",
    title: "Cardiovascular & Acute Coronary Consensus Sandbox",
    publisher: "Cardiology Consensus Pattern (Synthetic Demo)",
    sourceType: "consensus_statement",
    editionOrVersion: "synthetic_dataset-2026",
    publicationDate: "2026-02-15",
    licenseType: "synthetic_dataset",
    auditStatus: "approved",
    locationPrefix: "Cardio Guideline Sec",
  },
  {
    code: "pocket-demo-src-endo-ada",
    title: "Endocrine & Diabetes Standards of Care Sandbox",
    publisher: "Endocrine Consensus Pattern (Synthetic Demo)",
    sourceType: "clinical_guideline",
    editionOrVersion: "synthetic_dataset-2026",
    publicationDate: "2026-01-25",
    licenseType: "synthetic_dataset",
    auditStatus: "approved",
    locationPrefix: "Endocrine Sec",
  },
  {
    code: "pocket-demo-src-em-resus",
    title: "Emergency & Toxicology Resuscitation Protocol Sandbox",
    publisher: "Emergency Medicine Consensus Pattern (Synthetic Demo)",
    sourceType: "consensus_statement",
    editionOrVersion: "synthetic_dataset-2026",
    publicationDate: "2026-02-20",
    licenseType: "synthetic_dataset",
    auditStatus: "approved",
    locationPrefix: "EM Protocol Sec",
  },
];
