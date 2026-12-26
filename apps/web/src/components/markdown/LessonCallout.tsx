import React from "react";
import {
  AlertTriangle,
  AlertCircle,
  Brain,
  Lightbulb,
  Pill,
  Sparkles,
  Key,
  Ban,
  Stethoscope,
} from "lucide-react";
import type { CalloutType } from "@avana/domain";
import {
  CalloutRenderer,
  SHARED_CALLOUT_THEMES,
} from "@avana/pack-renderer";

export type { CalloutType };

export interface LessonCalloutProps {
  type: CalloutType;
  title?: string;
  children: React.ReactNode;
  className?: string;
}

const CALLOUT_ICONS: Record<
  CalloutType,
  React.ComponentType<{
    className?: string;
    "aria-hidden"?: boolean | "true" | "false";
  }>
> = {
  warning: AlertTriangle,
  "common-mistake": AlertTriangle,
  important: AlertCircle,
  tip: Lightbulb,
  "educational-tip": Lightbulb,
  "clinical-point": Stethoscope,
  "drug-application": Pill,
  contraindication: Ban,
  "key-point": Key,
  understanding: Brain,
  supplementary: Sparkles,
};

/**
 * Online LessonCallout wrapper delegating layout & semantic behavior
 * to the shared @avana/pack-renderer CalloutRenderer while supplying Lucide icons.
 */
export function LessonCallout({
  type,
  title,
  children,
  className = "",
}: LessonCalloutProps) {
  const Icon = CALLOUT_ICONS[type] || CALLOUT_ICONS["educational-tip"] || Lightbulb;
  const theme =
    SHARED_CALLOUT_THEMES[type] ||
    SHARED_CALLOUT_THEMES["educational-tip"] ||
    SHARED_CALLOUT_THEMES["tip"];

  return (
    <CalloutRenderer
      type={type}
      title={title}
      className={className}
      icon={
        <Icon
          className={`callout-ultra-icon w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 ${theme.iconClass}`}
          aria-hidden="true"
        />
      }
    >
      {children}
    </CalloutRenderer>
  );
}
