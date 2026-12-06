import React from "react";
import { ShieldCheck, ShieldAlert } from "lucide-react";

export interface VerificationBadgeProps {
  isVerified?: boolean;
  verifiedAt?: string | Date | null;
  size?: "sm" | "md";
  iconOnly?: boolean;
  className?: string;
}

export const VerificationBadge: React.FC<VerificationBadgeProps> = ({
  isVerified,
  verifiedAt,
  size = "md",
  iconOnly = false,
  className = "",
}) => {
  const isClinicallyVerified = isVerified !== undefined ? isVerified : Boolean(verifiedAt);
  const formattedDate = verifiedAt
    ? new Date(verifiedAt).toLocaleDateString("fa-IR")
    : null;

  const sizeClasses = iconOnly || isClinicallyVerified
    ? {
        sm: "p-1.5 justify-center",
        md: "p-2 justify-center",
      }
    : {
        sm: "px-2 py-0.5 text-[11px] gap-1",
        md: "px-2.5 py-1 text-xs gap-1.5",
      };

  const verifiedTitle = formattedDate
    ? `تأییدشده بالینی (${formattedDate})`
    : "تأییدشده بالینی";

  const tooltipClass =
    "pointer-events-none absolute top-full left-1/2 -translate-x-1/2 mt-2 z-[100] opacity-0 -translate-y-1 scale-95 group-hover/badge:opacity-100 group-hover/badge:translate-y-0 group-hover/badge:scale-100 group-focus-within/badge:opacity-100 group-focus-within/badge:translate-y-0 group-focus-within/badge:scale-100 transition-all duration-150 whitespace-nowrap rounded-[10px] bg-[var(--color-surface)] text-[var(--color-text-primary)] border border-[var(--color-border)] shadow-lg px-2.5 py-1.5 text-[11px] font-medium flex items-center gap-1.5";

  if (!isClinicallyVerified) {
    return (
      <span
        className={`group/badge relative inline-flex items-center rounded-full bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-400 border border-slate-200 dark:border-slate-700 font-medium ${sizeClasses[size]} ${className}`}
        dir="rtl"
        data-testid="verification-badge-unverified"
        aria-label="تأیید بالینی احراز نشده است"
      >
        <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
        {!iconOnly && <span>تأیید بالینی احراز نشده است</span>}
        {iconOnly && (
          <span role="tooltip" className={tooltipClass}>
            <ShieldAlert className="w-3 h-3 shrink-0 text-slate-500 dark:text-slate-400" />
            <span>تأیید بالینی احراز نشده است</span>
          </span>
        )}
      </span>
    );
  }

  return (
    <span
      className={`group/badge relative inline-flex items-center rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 font-medium ${sizeClasses[size]} ${className}`}
      dir="rtl"
      data-testid="verification-badge-verified"
      aria-label={verifiedTitle}
    >
      <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
      <span role="tooltip" className={tooltipClass}>
        <ShieldCheck className="w-3 h-3 shrink-0 text-[#008080] dark:text-teal-400" />
        <span>تأییدشده بالینی</span>
        {formattedDate && (
          <span className="text-[#008080] dark:text-teal-300 font-semibold">
            ({formattedDate})
          </span>
        )}
      </span>
    </span>
  );
};
