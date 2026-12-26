/**
 * Dedicated Card-to-Card Payment Page.
 *
 * Route: `/checkout/card-to-card` (or `/payment/card-to-card`)
 *
 * Implements:
 * - Authoritative product & pricing summary from Commerce catalog
 * - Destination card details (1-click copy, exact amount)
 * - Single-step SMS/Receipt text paste (sent directly for admin review)
 * - User confirmation & instant subscription activation
 */

import React, { useState, useEffect } from "react";
import { useSearchParams, useNavigate, Link } from "react-router-dom";
import {
  CreditCard,
  Copy,
  CheckCheck,
  Zap,
  ShieldCheck,
  AlertCircle,
  Loader2,
  ArrowRight,
  Crown,
  Check,
  HelpCircle,
  Sparkles,
  CheckCircle2,
  Wallet,
  Gift,
  Ticket,
  Percent,
} from "lucide-react";
import { AvaniAvatar } from "../components/brand/AvaniAvatar.js";
import {
  resolveSubscriptionPlanType,
  resolveGiftCreditAmount,
  toPersianDigits,
  parseNormalizedAmount,
} from "@avana/domain";
import {
  useCommerceProducts,
  useCardToCardInfo,
  useSubmitCardToCardPayment,
  useValidateCoupon,
  useCompleteFreeOrder,
} from "../hooks/useCommerce.js";
import { useAuth } from "../providers/AuthProvider.js";
import { getUserFriendlyErrorMessage } from "../lib/api/error-mapper.js";
import {
  convertTomanToIrr,
  getClientAnalyticsPayload,
  trackAddPaymentInfo,
  trackBeginCheckout,
  trackCardToCardSubmitted,
} from "../lib/tracker/index.js";

export function CardToCardPaymentPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { isAuthenticated } = useAuth();

  const rawProductId = searchParams.get("productId") || searchParams.get("product_id");
  const rawType = searchParams.get("type");
  const customAmountParam = parseNormalizedAmount(searchParams.get("amount") || "") ?? 0;

  const isWalletTopupProduct =
    rawProductId === "wallet_topup" ||
    rawType === "wallet_topup";

  const { data: productsData, isLoading: isProdLoading } = useCommerceProducts();
  const { data: c2cInfo, isLoading: isC2cLoading } = useCardToCardInfo();
  const c2cMutation = useSubmitCardToCardPayment();
  const completeFreeOrderMutation = useCompleteFreeOrder();

  // Find product from backend catalog (subscriptions, courses, packs, wallet topup)
  const allProducts = productsData?.items ?? [];

  // For wallet topup: NEVER fallback to subscription! Use wallet_topup product or fallback descriptor.
  const selectedProduct = isWalletTopupProduct
    ? allProducts.find((p) => p.type === "wallet_topup" || p.code === "wallet_topup") || {
        id: "wallet_topup",
        code: "wallet_topup",
        type: "wallet_topup" as const,
        title: "شارژ کیف پول",
        description: "افزایش موجودی و اعتبار کیف پول",
        price: customAmountParam > 0 ? customAmountParam : 100_000,
        currency: "toman",
        target_type: "wallet",
        target_id: null,
        duration_days: null,
        metadata: { isDynamicPrice: true },
      }
    : allProducts.find((p) => p.id === rawProductId || p.code === rawProductId) ||
      allProducts.find((p) => p.type === "subscription") ||
      allProducts[0];

  const effectivePrice = isWalletTopupProduct
    ? (customAmountParam > 0 ? customAmountParam : (selectedProduct?.price || 100_000))
    : (selectedProduct?.price ?? 0);

  // Promotion / Coupon state
  const [couponCodeInput, setCouponCodeInput] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    promotionId: string;
    benefitType: string;
    benefitValue: number;
    discountAmount: number;
    cashbackAmount: number;
    finalPayableAmount: number;
    message?: string;
  } | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const validateCouponMutation = useValidateCoupon();

  // Reset applied coupon whenever the selected product changes so stale discounts never linger
  const selectedProductId = selectedProduct?.id ?? null;
  useEffect(() => {
    setAppliedCoupon(null);
    setCouponError(null);
  }, [selectedProductId]);

  const handleApplyCoupon = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!couponCodeInput.trim() || !selectedProduct) return;
    setCouponError(null);

    try {
      const res = await validateCouponMutation.mutateAsync({
        code: couponCodeInput.trim(),
        product_id: selectedProduct.id,
      });

      if (res.valid && res.benefit && res.promotion) {
        setAppliedCoupon({
          code: res.code?.code || couponCodeInput.trim().toUpperCase(),
          promotionId: res.promotion.id,
          benefitType: res.promotion.benefitType,
          benefitValue: res.promotion.benefitValue,
          discountAmount: res.benefit.discountAmount || 0,
          cashbackAmount: res.benefit.cashbackAmount || 0,
          finalPayableAmount: res.benefit.payableAmount,
          message: res.reason,
        });
        setCouponError(null);
      } else {
        setCouponError(res.reason || "کد تخفیف وارد شده معتبر نیست یا منقضی شده است.");
        setAppliedCoupon(null);
      }
    } catch (err: unknown) {
      const msg = getUserFriendlyErrorMessage(err, {
        scope: "payment",
        fallback: "خطا در اعتبارسنجی کد تخفیف",
      });
      setCouponError(msg);
      setAppliedCoupon(null);
    }
  };

  const handleRemoveCoupon = () => {
    setAppliedCoupon(null);
    setCouponCodeInput("");
    setCouponError(null);
  };

  const discountAmount = appliedCoupon ? appliedCoupon.discountAmount : 0;
  const cashbackAmount = appliedCoupon ? appliedCoupon.cashbackAmount : 0;
  const payableAmount = appliedCoupon ? appliedCoupon.finalPayableAmount : effectivePrice;
  const isFreeOrder = Boolean(appliedCoupon && payableAmount === 0 && !isWalletTopupProduct);

  const handleCompleteFreeOrder = () => {
    setFormError(null);
    if (!isAuthenticated) {
      const currentPath = encodeURIComponent(window.location.pathname + window.location.search);
      navigate(`/login?redirect=${currentPath}`);
      return;
    }
    if (!selectedProduct || !appliedCoupon) return;

    const analyticsPayload = getClientAnalyticsPayload();
    completeFreeOrderMutation.mutate(
      {
        product_id: selectedProduct.id,
        coupon_code: appliedCoupon.code,
        analytics: analyticsPayload || undefined,
      },
      {
        onSuccess: (res: { message?: string; attemptId?: string; attempt_id?: string }) => {
          setIsSuccess(true);
          setSuccessMessage(res.message || "");
          if (res.attemptId || res.attempt_id) {
            setCreatedAttemptId(res.attemptId || res.attempt_id || null);
          }
        },
        onError: (err: unknown) => {
          const msg = getUserFriendlyErrorMessage(err, {
            scope: "payment",
            fallback: "خطا در تکمیل سفارش رایگان. لطفاً مجدداً تلاش کنید.",
          });
          setFormError(msg);
        },
      },
    );
  };

  // Track begin_checkout once per product selection upon arrival on checkout screen
  const checkoutTrackedRef = React.useRef<string | null>(null);
  useEffect(() => {
    if (selectedProduct && selectedProduct.id && payableAmount > 0) {
      if (checkoutTrackedRef.current !== selectedProduct.id) {
        checkoutTrackedRef.current = selectedProduct.id;
        const money = convertTomanToIrr(payableAmount);
        if (money) {
          trackBeginCheckout({
            currency: "IRR",
            value: money.value,
            items: [
              {
                item_id: selectedProduct.id,
                item_name: selectedProduct.title,
                item_category: selectedProduct.type,
                price: money.value,
                quantity: 1,
              },
            ],
            coupon: appliedCoupon?.code,
          });
        }
      }
    }
  }, [selectedProduct, payableAmount, appliedCoupon?.code]);


  // Payment Evidence state (pasted SMS/receipt text)
  const [paymentText, setPaymentText] = useState("");

  const [copiedCard, setCopiedCard] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [createdAttemptId, setCreatedAttemptId] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const destinationNumber =
    c2cInfo?.destinationCardNumber || "5894631131738239";

  const handleCopyCard = (cardNum: string) => {
    const cleanNum = cardNum.replace(/-/g, "").replace(/\s/g, "");
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        navigator.clipboard.writeText(cleanNum);
      } else if (typeof document !== "undefined") {
        const textArea = document.createElement("textarea");
        textArea.value = cleanNum;
        textArea.style.position = "fixed";
        textArea.style.opacity = "0";
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        document.execCommand("copy");
        document.body.removeChild(textArea);
      }
      setCopiedCard(true);
      setTimeout(() => setCopiedCard(false), 2500);
    } catch {
      // Fallback in environments without clipboard access
      setCopiedCard(true);
      setTimeout(() => setCopiedCard(false), 2500);
    }
  };

  const formatCardNumberWithSpaces = (cardNum: string) => {
    const clean = cardNum.replace(/\D/g, "");
    if (clean.length === 16) {
      return `${clean.slice(0, 4)} ${clean.slice(4, 8)} ${clean.slice(8, 12)} ${clean.slice(12, 16)}`;
    }
    return cardNum;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!isAuthenticated) {
      const currentPath = encodeURIComponent(window.location.pathname + window.location.search);
      navigate(`/login?redirect=${currentPath}`);
      return;
    }

    if (!selectedProduct) {
      setFormError("پلن یا خدمت مورد نظر مشخص نیست.");
      return;
    }

    const trimmedText = paymentText.trim();
    if (!trimmedText) {
      setFormError("لطفاً متن پیامک یا رسید بانکی را در کادر وارد کنید.");
      return;
    }

    const money = convertTomanToIrr(payableAmount);
    if (money && selectedProduct) {
      trackAddPaymentInfo({
        currency: "IRR",
        value: money.value,
        payment_type: "card_to_card",
        items: [
          {
            item_id: selectedProduct.id,
            item_name: selectedProduct.title,
            item_category: selectedProduct.type,
            price: money.value,
            quantity: 1,
          },
        ],
        coupon: appliedCoupon?.code,
      });
    }

    const analyticsPayload = getClientAnalyticsPayload();

    c2cMutation.mutate(
      {
        product_id: selectedProduct.id,
        amount: payableAmount,
        coupon_code: appliedCoupon ? appliedCoupon.code : undefined,
        raw_payment_text: trimmedText,
        analytics: analyticsPayload || undefined,
      },
      {
        onSuccess: (res: { message?: string; attemptId?: string; attempt_id?: string }) => {
          setIsSuccess(true);
          setSuccessMessage(res.message || "");
          if (res.attemptId || res.attempt_id) {
            setCreatedAttemptId(res.attemptId || res.attempt_id || null);
          }

          if (money && selectedProduct) {
            trackCardToCardSubmitted({
              currency: "IRR",
              value: money.value,
              items: [
                {
                  item_id: selectedProduct.id,
                  item_name: selectedProduct.title,
                  item_category: selectedProduct.type,
                  price: money.value,
                  quantity: 1,
                },
              ],
            });
          }
        },
        onError: (err: unknown) => {
          const msg = getUserFriendlyErrorMessage(err, {
            scope: "payment",
            fallback: "خطا در ثبت پرداخت کارت‌به‌کارت. لطفاً اطلاعات واریز را مجدداً بررسی کنید.",
          });
          setFormError(msg);
        },
      },
    );
  };

  const isSpecialExamProduct = selectedProduct?.type === "special_exam" || Boolean(createdAttemptId);
  const isSubscriptionProduct = selectedProduct?.type === "subscription";
  const selectedPlanType =
    isSubscriptionProduct && selectedProduct
      ? resolveSubscriptionPlanType(selectedProduct)
      : null;
  const selectedGiftAmount =
    typeof selectedProduct?.gift_credit === "number"
      ? selectedProduct.gift_credit
      : selectedPlanType
      ? resolveGiftCreditAmount(selectedPlanType)
      : 0;

  if (isProdLoading || isC2cLoading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center text-slate-400 gap-3" dir="rtl">
        <Loader2 className="w-10 h-10 animate-spin text-teal-400" />
        <span className="text-sm font-medium">در حال دریافت اطلاعات پرداخت...</span>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 font-body text-[var(--color-text)]" dir="rtl">
      {/* 1. Page Header & Back Navigation */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-8 border-b border-[var(--color-border)] mb-8">
        <div className="space-y-1">
          <Link
            to={isWalletTopupProduct ? "/account/wallet" : "/pricing"}
            className="inline-flex items-center gap-1.5 text-xs text-primary hover:text-primary-hover font-medium transition-colors mb-2"
          >
            <ArrowRight className="w-4 h-4" />
            <span>{isWalletTopupProduct ? "بازگشت به کیف پول" : "بازگشت به انتخاب پلن"}</span>
          </Link>

          <h1 className="text-2xl sm:text-3xl font-black text-[var(--color-text)] tracking-tight text-center md:text-right">
            {isWalletTopupProduct
              ? "شارژ حساب کاربری با کارت‌به‌کارت"
              : isSpecialExamProduct
              ? "خرید و فعال‌سازی آزمون ویژه"
              : "پرداخت کارت‌به‌کارت و فعال‌سازی فوری"}
          </h1>
          <p className="text-xs sm:text-sm text-[var(--color-text-secondary)]">
            {isWalletTopupProduct
              ? "مبلغ مورد نظر را به شماره کارت مقصد واریز کنید و متن پیامک یا رسید بانکی را ثبت نمایید."
              : isSpecialExamProduct
              ? "مبلغ آزمون را واریز نمایید و با ثبت پیامک یا رسید بانکی، آزمون را آغاز کنید."
              : "مبلغ پلن را به شماره کارت اعلام شده واریز کنید و متن پیامک یا رسید بانکی را جهت بررسی و تأیید ارسال نمایید."}
          </p>
        </div>

        {selectedProduct && (
          <div className="px-4 py-2.5 rounded-2xl bg-[var(--color-surface)] border border-primary/30 text-left shadow-xs shrink-0 self-start md:self-auto">
            <div className="text-[11px] text-[var(--color-text-muted)]">
              {isWalletTopupProduct ? "عنوان درخواست:" : isSpecialExamProduct ? "آزمون انتخابی:" : "پلن انتخابی شما:"}
            </div>
            <div className="text-xs sm:text-sm font-bold text-primary whitespace-nowrap">
              {isWalletTopupProduct ? `شارژ کیف پول (${toPersianDigits(effectivePrice.toLocaleString("fa-IR"))} تومان)` : selectedProduct.title}
            </div>
          </div>
        )}
      </div>

      {isSuccess ? (
        /* 2. Success View with Celebratory Message */
        <div className="py-12 px-6 sm:px-10 rounded-3xl bg-[var(--color-surface)] border border-emerald-200 dark:border-emerald-800 text-center space-y-6 animate-in fade-in zoom-in-95 duration-300 shadow-xs">
          <div className="w-24 h-24 rounded-full bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center mx-auto shadow-sm">
            <AvaniAvatar
              variant={isWalletTopupProduct ? "processing" : "celebrating"}
              size={76}
              alt={isWalletTopupProduct ? "درخواست با موفقیت ثبت شد" : "فعال‌سازی با موفقیت انجام شد"}
              asInlineSvg={true}
            />
          </div>

          <div className="space-y-2 max-w-lg mx-auto">
            <h2
              className={`text-[var(--color-text)] ${
                isWalletTopupProduct
                  ? "text-lg sm:text-xl font-bold leading-relaxed"
                  : "text-2xl sm:text-3xl font-black"
              }`}
            >
              {isWalletTopupProduct
                ? "درخواست شارژ کیف پول با موفقیت ثبت شد و پس از بررسی و تأیید ادمین، کیف پول شما شارژ خواهد شد."
                : isSpecialExamProduct
                ? "آزمون ویژه شما با موفقیت ساخته شد!"
                : "اشتراک شما با موفقیت فعال شد!"}
            </h2>
            {!isWalletTopupProduct && (
              <p className="text-xs sm:text-sm text-[var(--color-text-secondary)] leading-relaxed">
                {successMessage ||
                  (isSpecialExamProduct
                    ? "اطلاعات پرداخت تأیید شد و یک Attempt اختصاصی با سؤالات تصادفی و فریز شده از بانک سؤال برای شما تولید گردید. می‌توانید بلافاصله آزمون را آغاز کنید."
                    : selectedGiftAmount > 0
                    ? `اطلاعات پرداخت شما با موفقیت ثبت شد و اشتراک بلافاصله فعال گردید. در صورت واجد شرایط بودن (اولین خرید اشتراک)، مبلغ ${toPersianDigits(selectedGiftAmount.toLocaleString("fa-IR"))} تومان اعتبار هدیه پس از بررسی پرداخت به کیف پول شما منظور خواهد شد. اکنون دسترسی کامل به تمام امکانات برای شما برقرار است.`
                    : "اطلاعات پرداخت شما با موفقیت ثبت شد و اشتراک بلافاصله فعال گردید. اکنون دسترسی کامل به تمام درسنامه‌ها، آزمون‌ها و هوش مصنوعی برای شما برقرار است.")}
              </p>
            )}
          </div>

          <div className="p-4 rounded-2xl bg-[var(--color-surface-warm)] border border-[var(--color-border)] max-w-md mx-auto text-xs text-[var(--color-text-secondary)] space-y-1.5 text-right">
            <div className="flex justify-between">
              <span className="text-[var(--color-text-muted)]">
                {isWalletTopupProduct ? "نوع درخواست:" : isSpecialExamProduct ? "آزمون ایجادشده:" : "پلن فعال‌شده:"}
              </span>
              <span className="font-bold text-[var(--color-text)]">
                {isWalletTopupProduct ? "افزایش اعتبار کیف پول" : selectedProduct?.title}
              </span>
            </div>
            {isSubscriptionProduct && selectedGiftAmount > 0 && (
              <div className="flex justify-between">
                <span className="text-[var(--color-text-muted)]">هدیه فعال‌سازی — ویژه اولین خرید اشتراک:</span>
                <span className="font-bold text-amber-600 dark:text-amber-400">
                  {toPersianDigits(selectedGiftAmount.toLocaleString("fa-IR"))} تومان اعتبار کیف پول
                </span>
              </div>
            )}
            {appliedCoupon && discountAmount > 0 && (
              <>
                <div className="flex justify-between">
                  <span className="text-[var(--color-text-muted)]">مبلغ اولیه:</span>
                  <span className="line-through text-[var(--color-text-muted)]">
                    {toPersianDigits(effectivePrice.toLocaleString("fa-IR"))} تومان
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--color-text-muted)]">
                    تخفیف ({appliedCoupon.code}):
                  </span>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400">
                    - {toPersianDigits(discountAmount.toLocaleString("fa-IR"))} تومان
                  </span>
                </div>
              </>
            )}
            <div className="flex justify-between">
              <span className="text-[var(--color-text-muted)]">مبلغ پرداختی:</span>
              <span className="font-bold text-primary">{toPersianDigits(payableAmount.toLocaleString("fa-IR"))} تومان</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[var(--color-text-muted)]">وضعیت درخواست:</span>
              <span className={isWalletTopupProduct ? "text-amber-600 dark:text-amber-400 font-bold" : "text-emerald-600 dark:text-emerald-400 font-bold"}>
                {isWalletTopupProduct ? "در انتظار بررسی و تأیید ادمین" : isSpecialExamProduct ? "آماده برگزاری آزمون" : "فعال و آماده استفاده"}
              </span>
            </div>
          </div>

          <div className="pt-4 flex flex-col sm:flex-row items-center justify-center gap-4">
            {isWalletTopupProduct ? (
              <>
                <Link
                  to="/account/wallet"
                  className="w-full sm:w-auto px-8 py-3.5 rounded-2xl bg-primary hover:bg-primary-hover text-white font-bold text-sm shadow-md shadow-primary/20 transition-all text-center"
                >
                  بازگشت به کیف پول من
                </Link>
                <Link
                  to="/account/purchases"
                  className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-[var(--color-surface-warm)] hover:bg-slate-200/60 dark:hover:bg-slate-800 text-[var(--color-text)] font-bold text-sm border border-[var(--color-border)] transition-colors text-center"
                >
                  مشاهده تاریخچه سفارش‌ها
                </Link>
              </>
            ) : isSpecialExamProduct ? (
              <>
                <button
                  data-testid="start-special-exam-button"
                  onClick={() =>
                    navigate(
                      createdAttemptId
                        ? `/exams/attempt/${createdAttemptId}`
                        : "/exams",
                    )
                  }
                  className="w-full sm:w-auto px-8 py-3.5 rounded-2xl bg-primary hover:bg-primary-hover text-white font-bold text-sm shadow-md shadow-primary/20 transition-all cursor-pointer"
                >
                  شروع آزمون
                </button>
                <Link
                  to="/exams"
                  className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-[var(--color-surface-warm)] hover:bg-slate-200/60 dark:hover:bg-slate-800 text-[var(--color-text)] font-bold text-sm border border-[var(--color-border)] transition-colors text-center"
                >
                  مشاهده همه آزمون‌های من
                </Link>
              </>
            ) : (
              <>
                <button
                  onClick={() => navigate("/courses")}
                  className="w-full sm:w-auto px-8 py-3.5 rounded-2xl bg-primary hover:bg-primary-hover text-white font-bold text-sm shadow-md shadow-primary/20 transition-all cursor-pointer"
                >
                  ورود به دوره‌ها و شروع یادگیری
                </button>
                <Link
                  to="/account/subscription"
                  className="w-full sm:w-auto px-6 py-3.5 rounded-2xl bg-[var(--color-surface-warm)] hover:bg-slate-200/60 dark:hover:bg-slate-800 text-[var(--color-text)] font-bold text-sm border border-[var(--color-border)] transition-colors text-center"
                >
                  مشاهده وضعیت اشتراک من
                </Link>
              </>
            )}
          </div>
        </div>
      ) : (
        /* 3. Main Payment Flow: Instructions + Destination Card + New Paste & Preview Form */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Column (Free Order Card OR Destination Card + Paste & Preview Form) */}
          <div className="lg:col-span-7 space-y-6">
            {isFreeOrder ? (
              <div className="rounded-3xl bg-[var(--color-surface)] border border-emerald-200 dark:border-emerald-800 p-6 sm:p-8 space-y-5 shadow-xs">
                <div className="flex items-center gap-3 pb-4 border-b border-[var(--color-border)]">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
                      سفارش رایگان با کد تخفیف ۱۰۰ درصدی
                    </h3>
                    <p className="text-xs text-[var(--color-text-muted)]">
                      نیازی به انتقال بانکی، ثبت شماره پیگیری یا بارگذاری رسید نیست.
                    </p>
                  </div>
                </div>

                {formError && (
                  <div className="flex items-center gap-2.5 p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-xs">
                    <AlertCircle className="w-5 h-5 text-rose-500 shrink-0" />
                    <span>{formError}</span>
                  </div>
                )}

                <div className="p-4 rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs space-y-2">
                  <div className="flex justify-between">
                    <span className="text-[var(--color-text-muted)]">مبلغ اولیه:</span>
                    <span className="line-through text-[var(--color-text-muted)]">
                      {toPersianDigits(effectivePrice.toLocaleString("fa-IR"))} تومان
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-emerald-700 dark:text-emerald-300">
                      تخفیف ({appliedCoupon?.code}):
                    </span>
                    <span className="font-bold text-emerald-700 dark:text-emerald-300">
                      - {toPersianDigits(discountAmount.toLocaleString("fa-IR"))} تومان
                    </span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-emerald-200/70 dark:border-emerald-800/70">
                    <span className="font-bold text-[var(--color-text)]">مبلغ قابل پرداخت:</span>
                    <span className="font-black text-emerald-600 dark:text-emerald-400">۰ تومان</span>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={completeFreeOrderMutation.isPending}
                  onClick={handleCompleteFreeOrder}
                  data-testid="complete-free-order-button"
                  className="w-full py-4 px-6 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm sm:text-base shadow-md shadow-emerald-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {completeFreeOrderMutation.isPending ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>در حال تکمیل سفارش رایگان...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-5 h-5" />
                      <span>تکمیل رایگان و فعال‌سازی فوری</span>
                    </>
                  )}
                </button>
              </div>
            ) : (
              <>
            {/* Step 1: Destination Card Info Card */}
            <div className="rounded-3xl bg-[var(--color-surface)] border border-[var(--color-border)] p-4 sm:p-8 space-y-5 sm:space-y-6 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[var(--color-border)]">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center font-bold text-sm shrink-0">
                    ۱
                  </div>
                  <h3 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
                    اطلاعات کارت مقصد جهت واریز
                  </h3>
                </div>
                <span className="text-[11px] text-amber-700 dark:text-amber-300 font-medium px-2.5 py-1 rounded-full bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 whitespace-nowrap shrink-0">
                  کارت بانکی شتاب
                </span>
              </div>

              {/* Bank Card Graphic */}
              <div className="relative rounded-2xl bg-gradient-to-br from-teal-700 via-teal-800 to-emerald-900 text-white p-4 sm:p-6 shadow-md space-y-4 sm:space-y-5 border border-white/15 overflow-hidden">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-teal-100 font-medium tracking-wide">
                    شماره کارت مقصد:
                  </span>
                  <CreditCard className="w-5 h-5 text-amber-300 shrink-0" />
                </div>

                {/* 16-Digit Card Number with Spaces */}
                <div className="flex flex-col items-stretch sm:flex-row sm:items-center sm:justify-between gap-3">
                  <span
                    dir="ltr"
                    className="block w-full sm:w-auto text-center sm:text-left text-sm sm:text-xl lg:text-2xl font-mono font-black tracking-normal sm:tracking-wider text-amber-300 select-all whitespace-nowrap tabular-nums min-w-0"
                  >
                    {formatCardNumberWithSpaces(destinationNumber)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyCard(destinationNumber)}
                    className="px-3.5 py-2 sm:px-3 sm:py-1.5 min-h-[40px] sm:min-h-0 rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 transition-all text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer shrink-0 shadow-sm whitespace-nowrap"
                    title="کپی شماره کارت"
                  >
                    {copiedCard ? (
                      <>
                        <CheckCheck className="w-4 h-4 text-emerald-300" />
                        <span className="text-emerald-300">کپی شد</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>کپی</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-end justify-between pt-2 border-t border-white/10 text-xs">
                  <div>
                    {appliedCoupon && discountAmount > 0 && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-400/20 text-emerald-300 text-[10px] font-bold">
                        <Percent className="w-3 h-3" />
                        تخفیف اعمال شد
                      </span>
                    )}
                  </div>
                  <div className="text-left">
                    <span className="text-teal-100 block text-[11px]">
                      {isWalletTopupProduct ? "مبلغ شارژ کیف پول:" : "مبلغ قابل پرداخت:"}
                    </span>
                    {appliedCoupon && discountAmount > 0 ? (
                      <div className="flex flex-col items-end">
                        <span className="text-xs line-through text-teal-200/70">
                          {toPersianDigits(effectivePrice.toLocaleString("fa-IR"))} تومان
                        </span>
                        <span className="text-base sm:text-lg font-black text-amber-300 whitespace-nowrap">
                          {toPersianDigits(payableAmount.toLocaleString("fa-IR"))} تومان
                        </span>
                      </div>
                    ) : (
                      <span className="text-base sm:text-lg font-black text-amber-300 whitespace-nowrap">
                        {toPersianDigits(effectivePrice.toLocaleString("fa-IR"))} تومان
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Instructions Callout */}
              <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 leading-relaxed flex items-start gap-2.5">
                <HelpCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <span>
                  {isWalletTopupProduct
                    ? "لطفاً مبلغ شارژ فوق را به شماره کارت بالا واریز کنید، سپس متن پیامک بانکی یا رسید تراکنش را در کادر زیر Paste نمایید."
                    : "لطفاً مبلغ فوق را واریز کنید، سپس متن پیامک بانکی یا رسید تراکنش را در کادر زیر Paste نمایید."}
                </span>
              </div>
            </div>

            {/* Step 2: Unified Payment Proof Section (Paste Text) */}
            <div className="rounded-3xl bg-[var(--color-surface)] border border-[var(--color-border)] p-6 sm:p-8 space-y-6 shadow-xs">
              <div className="flex items-center justify-between pb-4 border-b border-[var(--color-border)]">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-teal-500/10 text-primary flex items-center justify-center font-bold text-sm">
                    ۲
                  </div>
                  <h3 className="text-base sm:text-lg font-bold text-[var(--color-text)]">
                    اطلاعات پرداخت
                  </h3>
                </div>
              </div>

              {formError && (
                <div className="flex items-center gap-2.5 p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300 text-xs animate-in fade-in duration-200">
                  <AlertCircle className="w-5 h-5 text-rose-500 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5 animate-in fade-in duration-200">
                {/* Paste Text Area */}
                <div>
                  <label
                    htmlFor="payment-text-input"
                    className="block text-xs font-bold text-[var(--color-text)] mb-1.5"
                  >
                    متن پیامک بانک یا رسید تراکنش:
                  </label>
                  <p className="text-[11px] text-[var(--color-text-muted)] mb-2 leading-relaxed">
                    متن پیامک یا رسید بانکی خود را به صورت یکجا در کادر زیر Paste کنید؛ همان متن برای بررسی و تأیید ادمین ارسال می‌شود.
                  </p>
                  <textarea
                    id="payment-text-input"
                    rows={5}
                    value={paymentText}
                    onChange={(e) => setPaymentText(e.target.value)}
                    className="w-full px-4 py-3 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface-warm)] text-[var(--color-text)] text-base md:text-sm focus:outline-none focus:border-primary focus:bg-[var(--color-surface)] font-mono transition-colors resize-none"
                  />
                </div>

                {/* Info Alert */}
                <div
                  className={`flex items-center gap-2.5 p-3.5 rounded-2xl border text-xs leading-relaxed ${
                    isWalletTopupProduct
                      ? "bg-teal-50 dark:bg-teal-950/40 border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300"
                      : "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300"
                  }`}
                >
                  <Zap
                    className={`w-4 h-4 shrink-0 fill-current ${
                      isWalletTopupProduct
                        ? "text-primary"
                        : "text-emerald-600 dark:text-emerald-400"
                    }`}
                  />
                  <span>
                    {isWalletTopupProduct
                      ? "با ثبت پرداخت، اطلاعات واریز جهت بررسی و تأیید ادمین ارسال می‌شود و اعتبار کیف پول پس از تأیید شارژ خواهد شد."
                      : isSpecialExamProduct
                      ? "با ثبت پرداخت، آزمون اختصاصی شما جهت بررسی و تأیید نهایی ثبت خواهد شد."
                      : "با ثبت پرداخت، اشتراک شما فعال می‌شود و متن ارسال‌شده برای بررسی نهایی ادمین ثبت خواهد شد."}
                  </span>
                </div>

                {/* Submit Button */}
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={c2cMutation.isPending}
                    className="w-full py-4 px-6 rounded-2xl bg-primary hover:bg-primary-hover text-white font-bold text-sm sm:text-base shadow-md shadow-primary/20 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {c2cMutation.isPending ? (
                      <>
                        <Loader2 className="w-5 h-5 animate-spin" />
                        <span>
                          {isWalletTopupProduct
                            ? "در حال ثبت درخواست شارژ کیف پول..."
                            : "در حال ثبت اطلاعات پرداخت..."}
                        </span>
                      </>
                    ) : (
                      <>
                        <Zap className="w-5 h-5 fill-current" />
                        <span>
                          {isWalletTopupProduct
                            ? "تأیید و ثبت درخواست شارژ"
                            : isSpecialExamProduct
                            ? "تأیید پرداخت و ساخت آزمون"
                            : "تأیید و ثبت اطلاعات پرداخت"}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
              </>
            )}
          </div>

          {/* Right Column (Plan Summary & Security Highlights) */}
          <div className="lg:col-span-5 space-y-6">
            {/* Coupon / Promotion Code Card */}
            {!isWalletTopupProduct && (
              <div className="rounded-3xl bg-[var(--color-surface)] border border-[var(--color-border)] p-5 space-y-3 shadow-xs">
                <div className="flex items-center justify-between pb-2 border-b border-[var(--color-border)]">
                  <div className="flex items-center gap-2">
                    <Ticket className="w-4 h-4 text-primary" />
                    <span className="text-xs font-bold text-[var(--color-text)]">
                      کد تخفیف یا کارت هدیه
                    </span>
                  </div>
                  {appliedCoupon && (
                    <span className="text-[10px] font-bold text-emerald-500 bg-emerald-500/10 px-2 py-0.5 rounded-md">
                      اعمال شد
                    </span>
                  )}
                </div>

                {!appliedCoupon ? (
                  <form onSubmit={handleApplyCoupon} className="space-y-2">
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={couponCodeInput}
                        onChange={(e) => setCouponCodeInput(e.target.value.toUpperCase())}
                        placeholder="کد تخفیف خود را وارد کنید..."
                        disabled={validateCouponMutation.isPending}
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-[var(--color-surface-warm)] border border-[var(--color-border)] text-base md:text-xs font-mono font-bold text-[var(--color-text)] focus:outline-none focus:border-primary text-left uppercase placeholder:normal-case placeholder:font-sans placeholder:font-normal placeholder:text-right"
                        dir="ltr"
                      />
                      <button
                        type="submit"
                        disabled={validateCouponMutation.isPending || !couponCodeInput.trim()}
                        className="px-4 py-2 bg-primary hover:bg-primary-hover text-white rounded-xl text-xs font-bold transition-all disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shrink-0 flex items-center gap-1.5"
                      >
                        {validateCouponMutation.isPending ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <span>اعمال</span>
                        )}
                      </button>
                    </div>
                    {couponError && (
                      <p className="text-[11px] text-rose-500 font-medium">{couponError}</p>
                    )}
                  </form>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs">
                      <div className="flex items-center gap-2 font-mono font-bold text-emerald-600 dark:text-emerald-400" dir="ltr">
                        <Check className="w-4 h-4" />
                        <span>{appliedCoupon.code}</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleRemoveCoupon}
                        className="text-[11px] text-rose-500 hover:text-rose-600 font-medium hover:underline cursor-pointer"
                      >
                        حذف کد
                      </button>
                    </div>
                    {appliedCoupon.discountAmount > 0 && (
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                        مبلغ {toPersianDigits(appliedCoupon.discountAmount.toLocaleString("fa-IR"))} تومان تخفیف روی این سفارش اعمال شد.
                      </p>
                    )}
                    {appliedCoupon.cashbackAmount > 0 && (
                      <p className="text-[11px] text-amber-600 dark:text-amber-400">
                        مبلغ {toPersianDigits(appliedCoupon.cashbackAmount.toLocaleString("fa-IR"))} تومان کش‌بک پس از تأیید پرداخت به کیف پول شما واریز خواهد شد.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Plan Summary Card */}
            <div className="rounded-3xl bg-[var(--color-surface)] border border-[var(--color-border)] p-6 space-y-4 shadow-xs">
              <div className="flex items-center gap-2 pb-3 border-b border-[var(--color-border)]">
                {isWalletTopupProduct ? (
                  <Wallet className="w-5 h-5 text-primary" />
                ) : (
                  <Crown className="w-5 h-5 text-amber-500" />
                )}
                <h4 className="text-sm font-bold text-[var(--color-text)]">
                  {isWalletTopupProduct ? "خلاصه درخواست شارژ" : "خلاصه سفارش"}
                </h4>
              </div>

              <div className="space-y-3 text-xs">
                <div className="flex justify-between items-center text-[var(--color-text-secondary)] gap-2">
                  <span className="shrink-0">
                    {isWalletTopupProduct ? "عنوان درخواست:" : "محصول:"}
                  </span>
                  <span className="font-bold text-[var(--color-text)] whitespace-nowrap truncate">
                    {isWalletTopupProduct
                      ? "شارژ کیف پول"
                      : selectedProduct?.title}
                  </span>
                </div>
                <div className="flex justify-between items-center text-[var(--color-text-secondary)]">
                  <span>{isWalletTopupProduct ? "نوع اعتبار:" : "مدت اعتبار:"}</span>
                  <span className="font-bold text-[var(--color-text)] whitespace-nowrap">
                    {isWalletTopupProduct
                      ? "بدون انقضا (دائمی)"
                      : selectedProduct?.duration_days
                      ? `${toPersianDigits(selectedProduct.duration_days)} روز`
                      : "دسترسی همیشگی"}
                  </span>
                </div>
                {isSubscriptionProduct && selectedGiftAmount > 0 && (
                  <div className="flex justify-between items-center text-[var(--color-text-secondary)]">
                    <span className="flex items-center gap-1.5">
                      <Gift className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                      <span>هدیه فعال‌سازی — ویژه اولین خرید اشتراک:</span>
                    </span>
                    <span className="font-bold text-amber-600 dark:text-amber-400 whitespace-nowrap">
                      {toPersianDigits(selectedGiftAmount.toLocaleString("fa-IR"))} تومان اعتبار کیف پول
                    </span>
                  </div>
                )}
                {appliedCoupon && discountAmount > 0 && (
                  <div className="flex justify-between items-center text-[var(--color-text-secondary)]">
                    <span className="text-emerald-600 dark:text-emerald-400">تخفیف پروموشن:</span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      - {toPersianDigits(discountAmount.toLocaleString("fa-IR"))} تومان
                    </span>
                  </div>
                )}
                {appliedCoupon && cashbackAmount > 0 && (
                  <div className="flex justify-between items-center text-[var(--color-text-secondary)]">
                    <span className="text-amber-600 dark:text-amber-400">کش‌بک واریزی به کیف پول:</span>
                    <span className="font-bold text-amber-600 dark:text-amber-400">
                      + {toPersianDigits(cashbackAmount.toLocaleString("fa-IR"))} تومان
                    </span>
                  </div>
                )}
                <div className="flex justify-between items-center text-[var(--color-text-secondary)] pt-2 border-t border-[var(--color-border)]">
                  <span className="font-bold text-[var(--color-text)]">
                    {isWalletTopupProduct ? "مبلغ شارژ:" : "مبلغ نهایی قابل واریز:"}
                  </span>
                  <span className="text-lg font-black text-primary whitespace-nowrap">
                    {toPersianDigits(payableAmount.toLocaleString("fa-IR"))} تومان
                  </span>
                </div>
              </div>
            </div>

            {/* Security Guarantee */}
            <div className="rounded-3xl bg-[var(--color-surface)] border border-[var(--color-border)] p-5 space-y-3 shadow-xs">
              <div className="flex items-center gap-2.5 text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="w-5 h-5" />
                <span className="text-xs font-bold text-[var(--color-text)]">ضمانت امنیت و شفافیت</span>
              </div>
              <p className="text-[11px] text-[var(--color-text-muted)] leading-relaxed">
                کلیه تراکنش‌ها به صورت اتمیک ثبت شده و سوابق مالی کاربر در پرونده کاربری با شفافیت کامل حفظ می‌شود.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
