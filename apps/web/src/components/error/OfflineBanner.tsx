import React, { useEffect, useState, useRef } from "react";
import { WifiOff, Wifi } from "lucide-react";
import { useOnlineStatus } from "../../hooks/useOnlineStatus.js";

export interface OfflineBannerProps {
  className?: string;
}

export const OfflineBanner: React.FC<OfflineBannerProps> = ({ className = "" }) => {
  const isOnline = useOnlineStatus();
  const [showRestoredNotice, setShowRestoredNotice] = useState(false);
  const wasOfflineRef = useRef(false);

  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true;
      setShowRestoredNotice(false);
    } else if (wasOfflineRef.current) {
      // Transitioned from offline to online
      setShowRestoredNotice(true);
      const timer = setTimeout(() => {
        setShowRestoredNotice(false);
        wasOfflineRef.current = false;
      }, 2500);
      return () => clearTimeout(timer);
    }
  }, [isOnline]);

  if (isOnline && !showRestoredNotice) {
    return null;
  }

  if (showRestoredNotice) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`avana-offline-banner w-full bg-[#e4f4ec] text-[#235843] border-b border-[#9ed4bb] px-3 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs leading-snug sm:leading-normal font-semibold flex items-center justify-center gap-1.5 sm:gap-2 select-none shadow-xs sticky top-0 z-[60] transition-all ${className}`}
        dir="rtl"
      >
        <Wifi className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#3d8f6e] shrink-0" />
        <span>اتصال به اینترنت مجدداً برقرار شد.</span>
      </div>
    );
  }

  return (
    <div
      role="alert"
      aria-live="assertive"
      className={`avana-offline-banner w-full bg-[#fdf2e4] text-[#784d1b] border-b border-[#e8c18a] px-3 py-1.5 sm:px-4 sm:py-2 text-[11px] sm:text-xs leading-snug sm:leading-normal font-semibold flex items-center justify-center gap-1.5 sm:gap-2 select-none shadow-xs sticky top-0 z-[60] transition-all ${className}`}
      dir="rtl"
    >
      <WifiOff className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#c2853f] shrink-0" />
      <span>ارتباط شما با اینترنت قطع شده است. در حال کار در حالت آفلاین هستید.</span>
    </div>
  );
};
