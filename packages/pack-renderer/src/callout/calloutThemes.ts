import type { CalloutType } from "@avana/domain";

export interface CalloutThemeMeta {
  defaultTitle: string;
  accentColor: string;
  borderColorClass: string;
  iconClass: string;
  pipClass: string;
}

export const SHARED_CALLOUT_THEMES: Record<CalloutType, CalloutThemeMeta> = {
  warning: {
    defaultTitle: "هشدار",
    accentColor: "#f59e0b",
    borderColorClass: "border-r-amber-500 dark:border-r-amber-400",
    iconClass: "text-amber-500 dark:text-amber-400",
    pipClass: "bg-amber-500 dark:bg-amber-400",
  },
  "common-mistake": {
    defaultTitle: "اشتباه رایج",
    accentColor: "#f43f5e",
    borderColorClass: "border-r-rose-500 dark:border-r-rose-400",
    iconClass: "text-rose-500 dark:text-rose-400",
    pipClass: "bg-rose-500 dark:bg-rose-400",
  },
  important: {
    defaultTitle: "نکته مهم",
    accentColor: "#8b5cf6",
    borderColorClass: "border-r-violet-500 dark:border-r-violet-400",
    iconClass: "text-violet-500 dark:text-violet-400",
    pipClass: "bg-violet-500 dark:bg-violet-400",
  },
  tip: {
    defaultTitle: "نکته",
    accentColor: "#f59e0b",
    borderColorClass: "border-r-amber-500 dark:border-r-amber-400",
    iconClass: "text-amber-500 dark:text-amber-400",
    pipClass: "bg-amber-500 dark:bg-amber-400",
  },
  "educational-tip": {
    defaultTitle: "نکته آموزشی",
    accentColor: "#f59e0b",
    borderColorClass: "border-r-amber-500 dark:border-r-amber-400",
    iconClass: "text-amber-500 dark:text-amber-400",
    pipClass: "bg-amber-500 dark:bg-amber-400",
  },
  "clinical-point": {
    defaultTitle: "نکته بالینی",
    accentColor: "#10b981",
    borderColorClass: "border-r-emerald-500 dark:border-r-emerald-400",
    iconClass: "text-emerald-500 dark:text-emerald-400",
    pipClass: "bg-emerald-500 dark:bg-emerald-400",
  },
  "drug-application": {
    defaultTitle: "کاربرد دارویی نوین",
    accentColor: "#0ea5e9",
    borderColorClass: "border-r-sky-500 dark:border-r-sky-400",
    iconClass: "text-sky-500 dark:text-sky-400",
    pipClass: "bg-sky-500 dark:bg-sky-400",
  },
  contraindication: {
    defaultTitle: "منع مصرف",
    accentColor: "#ef4444",
    borderColorClass: "border-r-red-500 dark:border-r-red-400",
    iconClass: "text-red-500 dark:text-red-400",
    pipClass: "bg-red-500 dark:bg-red-400",
  },
  "key-point": {
    defaultTitle: "نکته کلیدی",
    accentColor: "#14b8a6",
    borderColorClass: "border-r-teal-500 dark:border-r-teal-400",
    iconClass: "text-teal-500 dark:text-teal-400",
    pipClass: "bg-teal-500 dark:bg-teal-400",
  },
  understanding: {
    defaultTitle: "برای فهم بهتر",
    accentColor: "#0ea5e9",
    borderColorClass: "border-r-sky-500 dark:border-r-sky-400",
    iconClass: "text-sky-500 dark:text-sky-400",
    pipClass: "bg-sky-500 dark:bg-sky-400",
  },
  supplementary: {
    defaultTitle: "توضیح تکمیلی",
    accentColor: "#6366f1",
    borderColorClass: "border-r-indigo-500 dark:border-r-indigo-400",
    iconClass: "text-indigo-500 dark:text-indigo-400",
    pipClass: "bg-indigo-500 dark:bg-indigo-400",
  },
};
