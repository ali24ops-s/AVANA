import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { Outlet, Link, useLocation } from "react-router-dom";
import {
  BookOpen,
  LogOut,
  User,
  Home,
  Layers,
  HelpCircle,
  FolderOpen,
  Menu,
  X,
  Library as LibraryIcon,
  Crown,
  WalletCards,
  Gift,
  LifeBuoy,
  ShieldCheck,
  GraduationCap,
  UserCog,
} from "lucide-react";
import { BrandLogo } from "../brand/BrandLogo.js";
import { useAuth } from "../../providers/AuthProvider.js";
import { HeaderSearch } from "./HeaderSearch.js";
import { useMySubscription } from "../../hooks/useCommerce.js";
import {
  getUserChipSubscriptionInfo,
} from "../commerce/userCommerceUtils.js";
import { isUserAdmin } from "../../utils/adminPermissions.js";
import {
  getHeaderManagementActions,
  getHeaderNavItems,
} from "../../utils/headerNavigation.js";
import { GlobalGenerationIndicator } from "../generation/GlobalGenerationIndicator.js";
import { Button, Badge, LoadingState, Alert, Skeleton } from "../ui/index.js";
import { FILES_ENABLED } from "../../config/features.js";
import { NotificationDropdown } from "../notifications/NotificationDropdown.js";
import { EditProfileModal } from "./EditProfileModal.js";
import { AppErrorBoundary } from "../error/index.js";
import {
  getConsentStatus,
  CONSENT_CHANGE_EVENT,
  type ConsentStatus,
} from "../../lib/tracker/consent.js";

const ACCOUNT_HINT_KEY = "avana_account_menu_hint_seen";

export function AuthenticatedShell() {
  const { user, memberships, isLoading, error, signOut } = useAuth();
  const isAdmin = isUserAdmin(user, memberships);
  const headerManagementActions = getHeaderManagementActions(user, memberships);
  const headerNavItems = getHeaderNavItems(FILES_ENABLED);
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [accountSheetOpen, setAccountSheetOpen] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [isConsentPending, setIsConsentPending] = useState<boolean>(() =>
    typeof window !== "undefined" ? getConsentStatus() === "pending" : false,
  );
  const [showAccountHint, setShowAccountHint] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.localStorage) return false;
    try {
      return !window.localStorage.getItem(ACCOUNT_HINT_KEY);
    } catch {
      return false;
    }
  });
  const userMenuRef = useRef<HTMLDivElement>(null);

  const dismissAccountHint = () => {
    if (showAccountHint) {
      setShowAccountHint(false);
      if (typeof window !== "undefined" && window.localStorage) {
        try {
          window.localStorage.setItem(ACCOUNT_HINT_KEY, "true");
        } catch {
          // Ignore localStorage errors (e.g. private mode)
        }
      }
    }
  };

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        userMenuRef.current &&
        !userMenuRef.current.contains(event.target as Node)
      ) {
        setUserMenuOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setUserMenuOpen(false);
        setMobileMenuOpen(false);
        setAccountSheetOpen(false);
        setConfirmSignOut(false);
      }
    }

    if (userMenuOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    if (userMenuOpen || mobileMenuOpen || accountSheetOpen) {
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [userMenuOpen, mobileMenuOpen, accountSheetOpen]);

  // Lock body scroll when mobile account bottom sheet is open
  useEffect(() => {
    if (!accountSheetOpen || typeof document === "undefined") return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [accountSheetOpen]);

  // Close menus on route change
  useEffect(() => {
    setUserMenuOpen(false);
    setMobileMenuOpen(false);
    setAccountSheetOpen(false);
    setConfirmSignOut(false);
  }, [location.pathname]);

  // Reserve bottom padding when Privacy/Consent banner is visible
  useEffect(() => {
    const syncConsent = (event?: Event) => {
      const detail = (event as CustomEvent<{ status?: ConsentStatus }> | undefined)?.detail;
      if (detail?.status) {
        setIsConsentPending(detail.status === "pending");
      } else {
        setIsConsentPending(getConsentStatus() === "pending");
      }
    };
    window.addEventListener(CONSENT_CHANGE_EVENT, syncConsent);
    return () => window.removeEventListener(CONSENT_CHANGE_EVENT, syncConsent);
  }, []);

  const { data: subData, isLoading: isSubLoading } = useMySubscription();
  const subscription = subData?.subscription;
  const chipInfo = getUserChipSubscriptionInfo(subscription);
  const userName =
    user?.name && user.name.trim().length > 0
      ? user.name.trim()
      : (user?.email ?? "کاربر");

  if (isLoading) {
    return (
      <div
        className="min-h-screen bg-[var(--color-bg-default)] text-[var(--color-text)] flex items-center justify-center font-sans"
        dir="rtl"
      >
        <LoadingState message="در حال بارگذاری حساب کاربری..." />
      </div>
    );
  }

  // Dedicated full-screen experiences (e.g. exam taking attempt, flashcard study session) bypass shell chrome
  if (
    location.pathname.startsWith("/exams/attempt") ||
    location.pathname.startsWith("/flashcards/review") ||
    (location.pathname.includes("/exams/") && location.pathname.endsWith("/take"))
  ) {
    return <Outlet />;
  }

  const isHomeActive =
    location.pathname === "/" || location.pathname === "/home";
  const isCoursesActive = location.pathname.startsWith("/courses");
  const isClassroomsActive = location.pathname.startsWith("/classrooms");
  const isFlashcardsActive = location.pathname.startsWith("/flashcards");
  const isExamsActive = location.pathname.startsWith("/exams");
  const isFilesActive = location.pathname.startsWith("/files");
  const isLibraryActive = location.pathname.startsWith("/library");

  const searchTab = new URLSearchParams(location.search).get("tab");
  const isLessonPage =
    /^\/courses\/[^/]+(?:\/learn)?\/?$/.test(location.pathname) &&
    !location.pathname.endsWith("/manage") &&
    (!searchTab || searchTab === "lessons");

  return (
    <div
      className="min-h-screen bg-[var(--color-bg-default)] text-[var(--color-text)] font-sans transition-colors duration-200"
      dir="rtl"
    >
      {/* Top Header Navigation Bar (relative in normal flow on lesson page to scroll with content; sticky top-0 on other pages) */}
      <header
        className={`w-full border-b border-[var(--color-border)] bg-[var(--color-surface-glass)] backdrop-blur-xl shadow-sm ${
          isLessonPage ? "relative z-30" : "sticky top-0 z-50"
        }`}
      >
        <div className="avana-shell-header-inner max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-2 sm:gap-4">
          {/* Brand & Desktop Horizontal Menu */}
          <div className="flex items-center gap-2 xl:gap-5 min-w-0 flex-1">
            <BrandLogo
              linkTo="/home"
              variant="logo-only"
              size="md"
              logoClassName="avana-shell-logo !h-8 sm:!h-12 !w-auto"
            />

            {/* Desktop Navigation Links */}
            <nav className="hidden lg:flex items-center gap-0.5 xl:gap-1 min-w-0 flex-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="منوی اصلی">
              {headerNavItems.map((item) => {
                const Icon = item.icon;
                return (
                  <HeaderNavLink
                    key={item.id}
                    to={item.to}
                    active={item.isActive(location.pathname)}
                    dataTour={item.dataTour}
                  >
                    <Icon className="w-4 h-4 lg:hidden xl:block shrink-0" />
                    <span>{item.label}</span>
                  </HeaderNavLink>
                );
              })}
            </nav>
          </div>

          {/* Controls & User Profile */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {/* Global Generation Status Indicator (Admin only) */}
            {isAdmin && <GlobalGenerationIndicator className="hidden sm:flex" />}

            {/* Real Search Bar (Desktop) */}
            <HeaderSearch />

            {/* Notifications Dropdown */}
            <NotificationDropdown />

            {/* Management Badges for Admin, Course Editor, Teacher */}
            {headerManagementActions.map((action) => {
              const ActionIcon = action.icon;
              return (
                <Link
                  key={action.id}
                  to={action.to}
                  className="hidden sm:inline-flex shrink-0"
                  title={action.shortLabel}
                  aria-label={action.ariaLabel}
                >
                  <Badge
                    variant={action.badgeVariant}
                    icon={
                      <ActionIcon
                        className={
                          action.id === "teacher"
                            ? "w-3.5 h-3.5 text-[#008080]"
                            : "w-3.5 h-3.5"
                        }
                      />
                    }
                    className="px-2"
                  />
                </Link>
              );
            })}

            {/* User Profile / Account Menu Dropdown (Tablet md+ & Desktop; on mobile < md lives in Bottom Navigation 'حساب') */}
            <div className="relative hidden md:block shrink-0 isolate" ref={userMenuRef}>
              {user && showAccountHint && !userMenuOpen && (
                <span
                  data-testid="account-hint-aura"
                  className="absolute -inset-1 rounded-2xl bg-[#008080]/20 ring-2 ring-[#008080]/35 pointer-events-none motion-safe:animate-account-aura motion-reduce:animate-none motion-reduce:opacity-75 z-0"
                  aria-hidden="true"
                />
              )}

              {!user ? (
                <Link
                  to="/sign-in"
                  title="ورود به حساب کاربری"
                  aria-label="ورود به حساب کاربری"
                  className="flex items-center justify-center gap-1.5 sm:gap-2 text-xs font-semibold min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-9 px-2.5 sm:px-3 py-1.5 rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[#008080] hover:bg-[var(--color-surface-warm)] text-[var(--color-text)] transition-colors shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008080]"
                >
                  <User className="w-4 h-4 text-[#008080] shrink-0" />
                  <span className="hidden sm:inline text-xs font-semibold text-[var(--color-text)]">
                    ورود
                  </span>
                </Link>
              ) : (
                <Link
                  to="/account/subscription"
                  onClick={(e) => {
                    e.preventDefault();
                    dismissAccountHint();
                    setUserMenuOpen((prev) => !prev);
                  }}
                  title={chipInfo.tooltip}
                  aria-label={`منوی حساب کاربری ${userName}${chipInfo.badgeLabel ? ` - وضعیت اشتراک: ${chipInfo.badgeLabel}` : ""}`}
                  aria-expanded={userMenuOpen}
                  aria-haspopup="true"
                  className={`relative z-10 flex items-center justify-center gap-1.5 sm:gap-2 text-xs font-semibold min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 sm:h-9 px-2.5 sm:px-3 py-1.5 rounded-xl transition-all shrink-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#008080] focus-visible:ring-offset-1 active:scale-[0.98] ${
                    userMenuOpen
                      ? "bg-[#008080]/10 border-2 border-[#008080] text-[#008080] shadow-xs ring-2 ring-[#008080]/20"
                      : "bg-[var(--color-surface)] border border-[var(--color-border)] hover:border-[#008080] hover:bg-[var(--color-surface-warm)] text-[var(--color-text)]"
                  }`}
                >
                  <User className="w-4 h-4 text-[#008080] shrink-0" />
                  <span className="hidden sm:inline text-xs font-semibold truncate max-w-[72px] xl:max-w-[120px] text-[var(--color-text)]">
                    {userName}
                  </span>
                  {isSubLoading ? (
                    <Skeleton className="hidden sm:inline-block w-12 h-4 rounded-full" />
                  ) : chipInfo.badgeLabel ? (
                    <span className="hidden sm:inline-flex">
                      <Badge
                        variant={
                          chipInfo.status === "active"
                            ? "success"
                            : chipInfo.status === "expiring_soon"
                            ? "warning"
                            : chipInfo.status === "expired"
                            ? "error"
                            : "neutral"
                        }
                        size="sm"
                      >
                        {chipInfo.badgeLabel}
                      </Badge>
                    </span>
                  ) : null}
                </Link>
              )}

              {/* Floating User Profile Dropdown Panel */}
              {user && userMenuOpen && (
                <div
                  className="absolute left-0 mt-2 w-56 max-w-[calc(100vw-2rem)] rounded-2xl bg-[var(--color-surface)] border border-[var(--color-border)] shadow-xl z-50 overflow-hidden flex flex-col py-1.5 transition-all animate-in fade-in zoom-in-95 duration-150"
                  dir="rtl"
                >
                  {/* User info header */}
                  <div className="px-3.5 py-2.5 border-b border-[var(--color-border)] mb-1 bg-[var(--color-surface-warm)]/50">
                    <div className="text-xs font-bold text-[var(--color-text)] truncate">
                      {userName}
                    </div>
                    {user?.email && user.email !== userName && (
                      <div className="text-[11px] text-[var(--color-text-muted)] truncate mt-0.5" dir="ltr">
                        {user.email}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      setEditProfileOpen(true);
                    }}
                    className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] hover:text-[#008080] transition-colors w-full text-start cursor-pointer"
                  >
                    <UserCog className="w-4 h-4 text-[#008080] shrink-0" />
                    <span>ویرایش مشخصات</span>
                  </button>

                  <Link
                    to="/account/subscription"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] hover:text-primary transition-colors"
                  >
                    <WalletCards className="w-4 h-4 text-primary shrink-0" />
                    <span>اشتراک و امور مالی</span>
                  </Link>

                  <Link
                    to="/account/referral"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] hover:text-primary transition-colors"
                  >
                    <Gift className="w-4 h-4 text-primary shrink-0" />
                    <span>دعوت از دوستان</span>
                  </Link>

                  <Link
                    to="/account/protected-packs"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] hover:text-primary transition-colors"
                  >
                    <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
                    <span>بسته‌های محافظت‌شده من</span>
                  </Link>

                  <Link
                    to="/account/support"
                    onClick={() => setUserMenuOpen(false)}
                    className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] hover:text-primary transition-colors"
                  >
                    <LifeBuoy className="w-4 h-4 text-primary shrink-0" />
                    <span>پشتیبانی و بازخورد</span>
                  </Link>

                  {headerManagementActions.map((action) => {
                    const ActionIcon = action.icon;
                    return (
                      <Link
                        key={action.id}
                        to={action.to}
                        onClick={() => setUserMenuOpen(false)}
                        className={`flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] ${
                          action.id === "teacher"
                            ? "hover:text-[#008080]"
                            : "hover:text-primary"
                        } transition-colors`}
                      >
                        <ActionIcon
                          className={`w-4 h-4 ${
                            action.id === "teacher"
                              ? "text-[#008080]"
                              : "text-primary"
                          } shrink-0`}
                        />
                        <span>{action.label}</span>
                      </Link>
                    );
                  })}


                  <div className="my-1 border-t border-[var(--color-border)]" />

                  <button
                    type="button"
                    onClick={() => {
                      setUserMenuOpen(false);
                      void signOut();
                    }}
                    className="flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-red-500 hover:bg-red-500/10 transition-colors w-full text-start cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 text-red-500 shrink-0" />
                    <span>خروج از حساب</span>
                  </button>
                </div>
              )}
            </div>

            {/* Sign Out Button (Desktop/Tablet md+ only; mobile sign-out lives safely inside Account Bottom Sheet with confirmation) */}
            {user && (
              <div className="hidden md:inline-flex shrink-0">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void signOut()}
                  title="خروج از حساب"
                  aria-label="خروج از حساب"
                  leftIcon={<LogOut className="w-3.5 h-3.5 text-red-500" />}
                  className="shrink-0 px-2 sm:px-3"
                >
                  <span className="hidden sm:inline lg:hidden xl:inline text-xs text-red-500 font-semibold">خروج</span>
                </Button>
              </div>
            )}

            {/* Mobile/Tablet Hamburger Toggle Button */}
            <Button
              size="sm"
              variant="outline"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="lg:hidden shrink-0 !w-10 !h-10 sm:!w-auto sm:!h-8 !p-0 sm:!px-3"
              aria-label="منو"
              data-tour="mobile-nav-toggle"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </Button>
          </div>
        </div>
      </header>

      {/* Mobile/Tablet Drawer Menu */}
      {mobileMenuOpen && (
        <>
          <div
            className="fixed inset-0 top-16 sm:top-20 z-40 bg-black/40 backdrop-blur-xs lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="fixed inset-y-0 start-0 top-16 sm:top-20 z-40 w-[63vw] min-w-[210px] max-w-[320px] sm:w-80 bg-[var(--color-surface-warm)] border-inline-end border-[var(--color-border)] p-4 sm:p-6 lg:hidden flex flex-col gap-4 overflow-y-auto pb-28 animate-in rtl:slide-in-from-right ltr:slide-in-from-left duration-200 shadow-2xl">
          <nav className="flex flex-col gap-2" aria-label="منوی ناوبری موبایل">
            {headerNavItems.map((item) => {
              const Icon = item.icon;
              return (
                <MobileDrawerLink
                  key={item.id}
                  to={item.to}
                  active={item.isActive(location.pathname)}
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <Icon
                    className={`w-5 h-5 ${item.iconDrawerClassName ?? ""}`}
                  />
                  <span>{item.label}</span>
                </MobileDrawerLink>
              );
            })}

            {headerManagementActions.map((action) => {
              const ActionIcon = action.icon;
              return (
                <MobileDrawerLink
                  key={action.id}
                  to={action.to}
                  active={
                    action.id === "teacher"
                      ? location.pathname.startsWith("/teacher")
                      : location.pathname.startsWith("/admin")
                  }
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <ActionIcon
                    className={`w-5 h-5 ${
                      action.id === "teacher" ? "text-[#008080]" : "text-primary"
                    }`}
                  />
                  <span>{action.label}</span>
                </MobileDrawerLink>
              );
            })}
          </nav>
        </div>
        </>
      )}

      {/* Edit Profile Modal */}
      <EditProfileModal
        isOpen={editProfileOpen}
        onClose={() => setEditProfileOpen(false)}
      />

      {/* API Error Banner */}
      {error && (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-4">
          <Alert variant="error" title="خطای سامانه">
            {error}
          </Alert>
        </div>
      )}

      {/* Main Content Area (Full Width max-w-7xl Container) */}
      <main
        className={`max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 ${
          isConsentPending
            ? "pb-[calc(10.5rem+env(safe-area-inset-bottom,0px))] sm:pb-36 md:pb-32"
            : "pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] md:pb-8"
        } min-h-screen w-full relative z-10`}
      >
        <AppErrorBoundary>
          <Outlet />
        </AppErrorBoundary>
      </main>

      {/* Mobile Bottom Navigation (4 thumb-friendly tabs, no destructive Sign Out) */}
      <nav
        data-mobile-bottom-nav="true"
        aria-label="ناوبری پایین موبایل"
        className="md:hidden fixed bottom-0 start-0 end-0 min-h-[64px] pb-[env(safe-area-inset-bottom,0px)] bg-[var(--color-surface-glass)] backdrop-blur-xl shadow-lg z-40 grid grid-cols-4 items-center px-1 border-t border-[var(--color-border)]"
      >
        <Link
          to="/home"
          className={`flex flex-col items-center justify-center min-h-[56px] w-full text-xs font-medium transition-colors ${
            isHomeActive ? "text-[#008080] font-bold" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          }`}
        >
          <Home className="w-5 h-5 mb-1" />
          <span className="text-[11px] leading-none">خانه</span>
        </Link>

        <Link
          to="/courses"
          className={`flex flex-col items-center justify-center min-h-[56px] w-full text-xs font-medium transition-colors ${
            isCoursesActive ? "text-[#008080] font-bold" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          }`}
        >
          <BookOpen className="w-5 h-5 mb-1" />
          <span className="text-[11px] leading-none">دوره‌ها</span>
        </Link>

        <Link
          to="/flashcards"
          className={`flex flex-col items-center justify-center min-h-[56px] w-full text-xs font-medium transition-colors ${
            isFlashcardsActive ? "text-[#008080] font-bold" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
          }`}
        >
          <Layers className="w-5 h-5 mb-1" />
          <span className="text-[11px] leading-none">مرور</span>
        </Link>

        {user ? (
          <button
            type="button"
            onClick={() => {
              dismissAccountHint();
              setConfirmSignOut(false);
              setAccountSheetOpen(true);
            }}
            aria-label="حساب کاربری"
            aria-expanded={accountSheetOpen}
            aria-haspopup="dialog"
            className={`flex flex-col items-center justify-center min-h-[56px] w-full text-xs font-medium transition-colors cursor-pointer ${
              accountSheetOpen ? "text-[#008080] font-bold" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
            }`}
          >
            <User className="w-5 h-5 mb-1" />
            <span className="text-[11px] leading-none">حساب</span>
          </button>
        ) : (
          <Link
            to="/sign-in"
            className="flex flex-col items-center justify-center min-h-[56px] w-full text-xs font-medium text-[var(--color-text-muted)] hover:text-[#008080] transition-colors"
          >
            <User className="w-5 h-5 mb-1" />
            <span className="text-[11px] leading-none">ورود</span>
          </Link>
        )}
      </nav>

      {/* Mobile Account Bottom Sheet (Authenticated users only; rendered via Portal above bottom nav) */}
      {user && accountSheetOpen && typeof document !== "undefined" && createPortal(
        <div
          className="md:hidden fixed inset-0 z-[1200] flex flex-col justify-end overscroll-contain"
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="منوی حساب کاربری"
        >
          <div
            className="fixed inset-0 bg-[#0d1719]/50 backdrop-blur-xs transition-opacity animate-in fade-in duration-150"
            onClick={() => {
              setAccountSheetOpen(false);
              setConfirmSignOut(false);
            }}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-h-[85dvh] bg-[var(--color-surface)] border-t border-[var(--color-border)] rounded-t-3xl shadow-2xl flex flex-col overflow-hidden pb-[calc(1rem+env(safe-area-inset-bottom,0px))] animate-in slide-in-from-bottom-4 duration-200">
            {/* Grabber */}
            <div className="flex justify-center pt-2.5 pb-1 shrink-0">
              <span className="w-10 h-1 rounded-full bg-[var(--color-border)]" aria-hidden="true" />
            </div>

            {/* User Header */}
            <div className="px-5 py-3 border-b border-[var(--color-border)] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-[var(--color-text)] truncate">
                  {userName}
                </div>
                {user.email && user.email !== userName && (
                  <div className="text-xs text-[var(--color-text-muted)] truncate mt-0.5">
                    <bdi dir="ltr">{user.email}</bdi>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setAccountSheetOpen(false);
                  setConfirmSignOut(false);
                }}
                aria-label="بستن منوی حساب"
                className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Actions List or Sign-Out Confirmation */}
            {confirmSignOut ? (
              <div className="p-5 space-y-4">
                <div className="p-4 rounded-2xl bg-red-500/8 border border-red-500/20 text-center space-y-1.5">
                  <div className="text-sm font-bold text-[var(--color-text)]">
                    خروج از حساب کاربری
                  </div>
                  <p className="text-xs text-[var(--color-text-muted)] leading-relaxed">
                    آیا مطمئن هستید که می‌خواهید از حساب کاربری خود خارج شوید؟
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <Button
                    variant="outline"
                    size="md"
                    fullWidth
                    onClick={() => setConfirmSignOut(false)}
                    className="min-h-[46px]"
                  >
                    انصراف
                  </Button>
                  <Button
                    variant="destructive"
                    size="md"
                    fullWidth
                    onClick={() => {
                      setConfirmSignOut(false);
                      setAccountSheetOpen(false);
                      void signOut();
                    }}
                    className="min-h-[46px]"
                  >
                    بله، خروج
                  </Button>
                </div>
              </div>
            ) : (
              <div className="overflow-y-auto px-3 py-2 space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setAccountSheetOpen(false);
                    setEditProfileOpen(true);
                  }}
                  className="flex items-center gap-3 px-3 min-h-[48px] w-full rounded-xl text-sm font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors text-start cursor-pointer"
                >
                  <UserCog className="w-5 h-5 text-[#008080] shrink-0" />
                  <span>ویرایش مشخصات</span>
                </button>

                <Link
                  to="/account/subscription"
                  onClick={() => setAccountSheetOpen(false)}
                  className="flex items-center gap-3 px-3 min-h-[48px] w-full rounded-xl text-sm font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors"
                >
                  <WalletCards className="w-5 h-5 text-primary shrink-0" />
                  <span>اشتراک و امور مالی</span>
                </Link>

                <Link
                  to="/classrooms"
                  onClick={() => setAccountSheetOpen(false)}
                  className="flex items-center gap-3 px-3 min-h-[48px] w-full rounded-xl text-sm font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors"
                >
                  <GraduationCap className="w-5 h-5 text-primary shrink-0" />
                  <span>کلاس‌های من</span>
                </Link>

                <Link
                  to="/account/referral"
                  onClick={() => setAccountSheetOpen(false)}
                  className="flex items-center gap-3 px-3 min-h-[48px] w-full rounded-xl text-sm font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors"
                >
                  <Gift className="w-5 h-5 text-primary shrink-0" />
                  <span>دعوت از دوستان</span>
                </Link>

                <Link
                  to="/account/protected-packs"
                  onClick={() => setAccountSheetOpen(false)}
                  className="flex items-center gap-3 px-3 min-h-[48px] w-full rounded-xl text-sm font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors"
                >
                  <ShieldCheck className="w-5 h-5 text-primary shrink-0" />
                  <span>بسته‌های محافظت‌شده من</span>
                </Link>

                <Link
                  to="/account/support"
                  onClick={() => setAccountSheetOpen(false)}
                  className="flex items-center gap-3 px-3 min-h-[48px] w-full rounded-xl text-sm font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors"
                >
                  <LifeBuoy className="w-5 h-5 text-primary shrink-0" />
                  <span>پشتیبانی و بازخورد</span>
                </Link>

                {headerManagementActions.length > 0 && (
                  <div className="my-1.5 border-t border-[var(--color-border)] pt-1.5 space-y-0.5">
                    {headerManagementActions.map((action) => {
                      const ActionIcon = action.icon;
                      return (
                        <Link
                          key={action.id}
                          to={action.to}
                          onClick={() => setAccountSheetOpen(false)}
                          className="flex items-center gap-3 px-3 min-h-[48px] w-full rounded-xl text-sm font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-warm)] transition-colors"
                        >
                          <ActionIcon className="w-5 h-5 text-[#008080] shrink-0" />
                          <span>{action.label}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}

                <div className="my-1.5 border-t border-[var(--color-border)] pt-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmSignOut(true)}
                    className="flex items-center gap-3 px-3 min-h-[48px] w-full rounded-xl text-sm font-semibold text-red-500 hover:bg-red-500/10 transition-colors text-start cursor-pointer"
                  >
                    <LogOut className="w-5 h-5 text-red-500 shrink-0" />
                    <span>خروج از حساب</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

function HeaderNavLink({
  to,
  active,
  dataTour,
  children,
}: {
  to: string;
  active: boolean;
  dataTour?: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      data-tour={dataTour}
      className={`flex items-center gap-1 xl:gap-1.5 px-1.5 xl:px-2.5 py-1.5 rounded-xl text-[11px] xl:text-[13px] font-semibold transition-all shrink-0 whitespace-nowrap ${
        active
          ? "text-[#008080] bg-[#008080]/15 border border-[#008080]/30 shadow-sm"
          : "text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-warm)]"
      }`}
    >
      {children}
    </Link>
  );
}

function MobileDrawerLink({
  to,
  active,
  onClick,
  children,
}: {
  to: string;
  active: boolean;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      onClick={onClick}
      className={`flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-colors ${
        active
          ? "text-[#008080] bg-[#008080]/15 font-bold border-s-4 border-[#008080]"
          : "text-[var(--color-text-muted)] hover:bg-[var(--color-surface-warm)] hover:text-[var(--color-text)]"
      }`}
    >
      {children}
    </Link>
  );
}
