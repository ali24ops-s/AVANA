import React from "react";
import { CALLOUT_DEFINITIONS, type CalloutType } from "@avana/domain";
import { SHARED_CALLOUT_THEMES } from "./calloutThemes.js";

export interface CalloutRendererProps {
  type: CalloutType;
  title?: string;
  children: React.ReactNode;
  /** Optional custom icon node (e.g. lucide-react icon from Online Viewer). */
  icon?: React.ReactNode;
  className?: string;
}

/**
 * Extracts plain text from nested React children to inspect semantic phrases safely.
 */
function extractChildText(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractChildText).join("");
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractChildText(node.props.children);
  }
  return "";
}

/**
 * Strips duplicate prefix (e.g. "برداشت اشتباه:" or "توضیح صحیح:") when rendered inside badge tags.
 */
function stripMistakePrefix(node: React.ReactNode): React.ReactNode {
  if (Array.isArray(node)) {
    if (node.length === 0) return node;
    const first = node[0];
    if (typeof first === "string") {
      const stripped = first.replace(
        /^(?:✕|✓)?\s*(?:برداشت\s*اشتباه|اشتباه\s*رایج|اشتباه|باور\s*غلط|توضیح\s*صحیح|پاسخ\s*صحیح|توضیح|اصلاحیه|صحیح|درست)\s*[:：]?\s*/i,
        "",
      );
      return [stripped, ...node.slice(1)];
    }
    if (React.isValidElement<{ children?: React.ReactNode }>(first)) {
      const innerText = extractChildText(first);
      if (
        /^(?:✕|✓)?\s*(?:برداشت\s*اشتباه|اشتباه\s*رایج|اشتباه|باور\s*غلط|توضیح\s*صحیح|پاسخ\s*صحیح|توضیح|اصلاحیه|صحیح|درست)\s*[:：]?\s*$/i.test(
          innerText.trim(),
        )
      ) {
        return node.slice(1);
      }
    }
    return node;
  }
  if (typeof node === "string") {
    return node.replace(
      /^(?:✕|✓)?\s*(?:برداشت\s*اشتباه|اشتباه\s*رایج|اشتباه|باور\s*غلط|توضیح\s*صحیح|پاسخ\s*صحیح|توضیح|اصلاحیه|صحیح|درست)\s*[:：]?\s*/i,
      "",
    );
  }
  return node;
}

/**
 * Enhances Common Mistake callout children into compact linear comparisons
 * with "✕ برداشت اشتباه:" in rose and "✓ توضیح صحیح:" in emerald, while fully
 * preserving rich formatting, LaTeX math, and code blocks.
 */
function enhanceCalloutChildren(
  type: CalloutType,
  children: React.ReactNode,
): React.ReactNode {
  if (type !== "common-mistake") {
    return children;
  }

  return React.Children.map(children, (child) => {
    if (!React.isValidElement<{ children?: React.ReactNode }>(child)) {
      return child;
    }

    const childNodes = React.Children.toArray(child.props.children);
    let splitIndex = -1;
    for (let i = 0; i < childNodes.length; i++) {
      const text = extractChildText(childNodes[i]).trim();
      if (
        i > 0 &&
        /^(?:✓\s*)?(?:توضیح\s*صحیح|پاسخ\s*صحیح|اصلاحیه|صحیح|درست)\s*[:：]?$/i.test(
          text,
        )
      ) {
        splitIndex = i;
        break;
      }
    }

    if (splitIndex > 0) {
      const mistakePart = childNodes.slice(0, splitIndex);
      const correctionPart = childNodes.slice(splitIndex);

      return (
        <div className="callout-mistake-pair flex flex-col gap-1.5 my-0.5">
          <div className="callout-mistake-row flex items-baseline gap-1.5 leading-[1.95]">
            <span className="callout-mistake-label is-wrong text-xs font-bold text-rose-600 dark:text-rose-400 shrink-0 select-none">
              ✕ برداشت اشتباه:
            </span>
            <span className="callout-mistake-body flex-1">
              {stripMistakePrefix(mistakePart)}
            </span>
          </div>
          <div className="callout-mistake-row flex items-baseline gap-1.5 leading-[1.95]">
            <span className="callout-mistake-label is-right text-xs font-bold text-emerald-600 dark:text-emerald-400 shrink-0 select-none">
              ✓ توضیح صحیح:
            </span>
            <span className="callout-mistake-body flex-1">
              {stripMistakePrefix(correctionPart)}
            </span>
          </div>
        </div>
      );
    }

    const text = extractChildText(child.props.children).trim();
    const isMistake =
      /^(?:✕\s*)?(?:برداشت\s*اشتباه|اشتباه\s*رایج|اشتباه|باور\s*غلط)\s*[:：]/i.test(
        text,
      );
    const isCorrection =
      /^(?:✓\s*)?(?:توضیح\s*صحیح|پاسخ\s*صحیح|توضیح|اصلاحیه|صحیح|درست)\s*[:：]/i.test(
        text,
      );

    if (isMistake || isCorrection) {
      return (
        <div className="callout-mistake-row flex items-baseline gap-1.5 leading-[1.95]">
          <span
            className={`callout-mistake-label ${
              isMistake ? "is-wrong" : "is-right"
            } text-xs font-bold shrink-0 select-none ${
              isMistake
                ? "text-rose-600 dark:text-rose-400"
                : "text-emerald-600 dark:text-emerald-400"
            }`}
          >
            {isMistake ? "✕ برداشت اشتباه:" : "✓ توضیح صحیح:"}
          </span>
          <span className="callout-mistake-body flex-1">
            {stripMistakePrefix(child.props.children)}
          </span>
        </div>
      );
    }

    return child;
  });
}

/**
 * Shared Ultra Minimal Callout Renderer for AVANA Online & Offline viewers.
 * Supports all 11 canonical CalloutType values from @avana/domain.
 * Zero dependency on Backend, Auth, Crypto, IndexedDB, or icon libraries.
 */
export function CalloutRenderer({
  type,
  title,
  children,
  icon,
  className = "",
}: CalloutRendererProps) {
  const config =
    SHARED_CALLOUT_THEMES[type] ||
    SHARED_CALLOUT_THEMES["educational-tip"] ||
    SHARED_CALLOUT_THEMES["tip"];
  const fallbackTitle =
    CALLOUT_DEFINITIONS[type]?.defaultTitle || config.defaultTitle;
  const displayTitle = title?.trim() || fallbackTitle;
  const enhancedContent = enhanceCalloutChildren(type, children);

  return (
    <div
      className={`lesson-callout callout-ultra w-full my-3 sm:my-3.5 pr-3.5 sm:pr-4 pl-1 py-1 sm:py-1.5 border-r-[2.5px] bg-transparent ${config.borderColorClass} ${className}`.trim()}
      dir="rtl"
      data-testid={`callout-${type}`}
      data-callout-type={type}
      style={{ borderRightColor: config.accentColor }}
    >
      <div className="callout-ultra-header flex items-center gap-1.5 sm:gap-2 mb-1.5 select-none">
        {icon && (
          <span className="callout-ultra-icon-wrap inline-flex items-center justify-center shrink-0">
            {icon}
          </span>
        )}
        <span className="callout-ultra-title font-bold text-[13.5px] sm:text-sm text-slate-900 dark:text-slate-100 tracking-tight">
          {displayTitle}
        </span>
        <span
          className={`callout-ultra-pip w-1.5 h-1.5 rounded-full inline-block shrink-0 ${config.pipClass}`}
          style={{ backgroundColor: config.accentColor }}
          aria-hidden="true"
        />
      </div>
      <div className="callout-ultra-content text-[14px] sm:text-[14.5px] text-[var(--color-text-secondary)] dark:text-slate-300 leading-[1.95] space-y-1.5 break-words [&>p]:!mb-0 [&>ul]:!mb-0 [&>ol]:!mb-0 [&>blockquote]:!my-1.5 [&>pre]:!my-1.5 [&>*:first-child]:!mt-0 [&>*:last-child]:!mb-0 [&_p:last-child]:!mb-0 [&>ul]:pr-4 [&>ol]:pr-4 [&>ul]:my-1.5 [&>ol]:my-1.5 [&>li]:leading-[1.95]">
        {enhancedContent}
      </div>
    </div>
  );
}
