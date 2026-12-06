import React, { useState, useRef, useEffect } from "react";
import { ChevronDown, Check } from "lucide-react";

export interface PocketFilterOption {
  value: string;
  label: string;
}

export interface PocketFilterSelectProps {
  id: string;
  value: string;
  options: readonly PocketFilterOption[];
  onChange: (value: string) => void;
  testId?: string;
  className?: string;
}

export const PocketFilterSelect: React.FC<PocketFilterSelectProps> = ({
  id,
  value,
  options,
  onChange,
  testId,
  className = "",
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedOption = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  return (
    <div ref={containerRef} className={`relative ${className}`} dir="rtl">
      <button
        id={id}
        type="button"
        data-testid={testId}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full sm:w-auto min-w-[150px] sm:max-w-[240px] h-9 px-3 rounded-[12px] bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[#008080]/60 focus:outline-none focus:border-[#008080] focus:ring-2 focus:ring-[#008080]/15 text-xs font-medium text-[var(--color-text-primary)] shadow-xs transition-colors flex items-center justify-between gap-2 cursor-pointer"
      >
        <span className="truncate">{selectedOption?.label ?? ""}</span>
        <ChevronDown
          aria-hidden="true"
          className={`w-3.5 h-3.5 text-[var(--color-text-muted)] shrink-0 transition-transform duration-150 ${
            isOpen ? "rotate-180 text-[#008080]" : ""
          }`}
        />
      </button>

      {isOpen && (
        <ul
          role="listbox"
          aria-labelledby={id}
          className="absolute right-0 mt-1.5 min-w-full w-max max-w-[260px] max-h-64 overflow-y-auto rounded-[14px] bg-[var(--color-surface)] border border-[var(--color-border)] shadow-xl py-1.5 z-50"
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <li key={opt.value} role="presentation">
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    onChange(opt.value);
                    setIsOpen(false);
                  }}
                  className={`w-full text-right px-3 py-2 text-xs flex items-center justify-between gap-2.5 transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-teal-50 dark:bg-teal-950/50 text-[#008080] dark:text-teal-300 font-semibold"
                      : "text-[var(--color-text-primary)] hover:bg-slate-50 dark:hover:bg-slate-800/70"
                  }`}
                >
                  <span className="truncate">{opt.label}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0 text-[#008080]" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
