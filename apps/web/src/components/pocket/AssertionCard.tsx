import React from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Globe, Users, Building2 } from "lucide-react";
import { toPersianDigits } from "@avana/domain";
import type { PublishedAssertionItem } from "../../lib/api/pocket.js";
import { VerificationBadge } from "./VerificationBadge.js";
import {
  formatAssertionType,
  formatClinicalSetting,
  formatJurisdiction,
  formatTargetPopulation,
  sanitizePocketDisplayText,
} from "./pocketFormatters.js";

export interface AssertionCardProps {
  assertion: PublishedAssertionItem;
  className?: string;
}

export const AssertionCard: React.FC<AssertionCardProps> = ({
  assertion,
  className = "",
}) => {
  const formattedDate = assertion.publishedAt
    ? new Date(assertion.publishedAt).toLocaleDateString("fa-IR")
    : null;

  return (
    <article
      className={`p-5 rounded-[16px] bg-[var(--color-surface)] border border-[var(--color-border)] shadow-xs hover:border-[var(--color-primary)] transition-all flex flex-col justify-between gap-4 ${className}`}
      dir="rtl"
    >
      <div>
        {/* Top Badges & Meta */}
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/40 text-[#008080] dark:text-teal-300 border border-teal-200 dark:border-teal-800 font-medium">
              {formatAssertionType(assertion.assertionType)}
            </span>
          </div>

          <VerificationBadge
            isVerified={assertion.isClinicallyVerified}
            verifiedAt={assertion.verifiedAt}
            size="sm"
          />
        </div>

        {/* Statement Text */}
        <p className="text-sm md:text-base font-normal text-[var(--color-text-primary)] leading-relaxed mb-4">
          {sanitizePocketDisplayText(assertion.statementText)}
        </p>

        {/* Scope Indicators */}
        <div className="flex items-center gap-3 flex-wrap text-xs text-[var(--color-text-muted)]">
          {assertion.targetPopulation && (
            <div className="flex items-center gap-1">
              <Users className="w-3.5 h-3.5 text-slate-400" />
              <span>جامعه هدف: {formatTargetPopulation(assertion.targetPopulation)}</span>
            </div>
          )}
          {assertion.clinicalSetting && (
            <div className="flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-slate-400" />
              <span>محیط بالینی: {formatClinicalSetting(assertion.clinicalSetting)}</span>
            </div>
          )}
          {assertion.jurisdiction && (
            <div className="flex items-center gap-1">
              <Globe className="w-3.5 h-3.5 text-slate-400" />
              <span>حوزه: {formatJurisdiction(assertion.jurisdiction)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Footer Details & Action */}
      <div className="pt-3 border-t border-[var(--color-border)] flex items-center justify-between gap-2 flex-wrap text-xs text-[var(--color-text-muted)]">
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <span>نسخه {toPersianDigits(assertion.versionNumber)}</span>
          {formattedDate && <span>| انتشار: {formattedDate}</span>}
        </div>

        <Link
          to={`/pocket/assertions/${assertion.id}`}
          className="inline-flex items-center gap-1 text-[#008080] dark:text-teal-400 font-semibold hover:underline shrink-0"
        >
          <span>تأییدیه‌ها و جزئیات</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </Link>
      </div>
    </article>
  );
};
