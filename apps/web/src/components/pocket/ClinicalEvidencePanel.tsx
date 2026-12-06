import React from "react";
import { AlertCircle } from "lucide-react";
import type { ConsumerCitationItem } from "../../lib/api/pocket.js";
import { VerificationBadge } from "./VerificationBadge.js";

export interface ClinicalEvidencePanelProps {
  /** Verified assertion IDs backing this clinical section */
  supportingAssertionIds: readonly string[];
  /** Consumer-safe published citations linked to the supporting assertions */
  citations?: readonly ConsumerCitationItem[];
  /** Whether the section has verified clinical backing */
  isClinicallyVerified?: boolean;
  /** Optional custom label for the evidence trigger */
  label?: string;
  className?: string;
}

/**
 * Lightweight, reusable Evidence & Citation panel for AVANA Pocket Phase 2.
 * - Displays clinical verification status and links to assertion detail pages.
 * - Renders real published citations without exposing internal IDs or audit metadata.
 * - Never fabricates sources when citations are empty.
 */
export const ClinicalEvidencePanel: React.FC<ClinicalEvidencePanelProps> = ({
  supportingAssertionIds,
  citations = [],
  isClinicallyVerified = supportingAssertionIds.length > 0,
  className = "",
}) => {

  if (supportingAssertionIds.length === 0 && citations.length === 0) {
    return (
      <div
        className={`mt-3 pt-2.5 border-t border-[var(--color-border)] flex items-center gap-1.5 text-xs text-[var(--color-text-muted)] ${className}`}
        dir="rtl"
        data-testid="clinical-evidence-empty"
      >
        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
        <span>شواهد تأییدشده‌ای برای این بخش ثبت نشده است.</span>
      </div>
    );
  }

  if (isClinicallyVerified) {
    return null;
  }

  return (
    <div
      className={`mt-2 flex items-center justify-end gap-2 ${className}`}
      dir="rtl"
      data-testid="clinical-evidence-panel"
    >
      <VerificationBadge isVerified={false} size="sm" iconOnly />
    </div>
  );
};

