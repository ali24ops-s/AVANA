import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { PricingPage } from "../pages/PricingPage.js";
import { PricingModal } from "../components/commerce/PricingModal.js";
import { CardToCardPaymentPage } from "../pages/CardToCardPaymentPage.js";
import * as useCommerceHooks from "../hooks/useCommerce.js";
import * as authProviderHooks from "../providers/AuthProvider.js";

// Mock commerce hooks
vi.mock("../hooks/useCommerce.js", () => ({
  useCommerceProducts: vi.fn(),
  useCheckout: vi.fn(),
  useMySubscription: vi.fn(),
  useCardToCardInfo: vi.fn(),
  useSubmitCardToCardPayment: vi.fn(),
  useExtractCardToCardPayment: vi.fn(),
  useUploadPaymentReceipt: vi.fn(),
  useValidateCoupon: vi.fn(),
  useCompleteFreeOrder: vi.fn(),
}));

// Mock auth provider
vi.mock("../providers/AuthProvider.js", () => ({
  useAuth: vi.fn(),
}));

const mockProducts = [
  {
    id: "prod-sub-monthly",
    code: "sub_monthly",
    type: "subscription",
    title: "اشتراک ۱ ماهه",
    description: "دسترسی کامل ۱ ماهه",
    price: 99000,
    currency: "toman",
    duration_days: 30,
    active: true,
  },
  {
    id: "prod-sub-quarterly",
    code: "sub_quarterly",
    type: "subscription",
    title: "اشتراک ۳ ماهه",
    description: "محبوب‌ترین پلن آموزشی",
    price: 198000,
    currency: "toman",
    duration_days: 90,
    active: true,
  },
  {
    id: "prod-sub-yearly",
    code: "sub_yearly",
    type: "subscription",
    title: "اشتراک ۱ ساله",
    description: "بیشترین تخفیف و صرفه‌جویی",
    price: 599000,
    currency: "toman",
    duration_days: 365,
    active: true,
  },
];

function renderWithRouter(initialEntries: string[] = ["/"]) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route path="/pricing" element={<PricingPage />} />
          <Route path="/checkout/card-to-card" element={<CardToCardPaymentPage />} />
          <Route
            path="/modal-test"
            element={<PricingModal isOpen={true} onClose={vi.fn()} initialProductId="prod-sub-monthly" />}
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Pricing & Card-to-Card UX Refactor Suite", () => {
  const mockCheckoutMutate = vi.fn();
  const mockC2cMutate = vi.fn();
  const mockExtractMutate = vi.fn();
  const mockUploadReceiptMutateAsync = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.style.overflow = "";
    window.scrollTo = vi.fn();

    global.URL.createObjectURL = vi.fn(() => "blob:http://localhost/receipt-preview.png");
    global.URL.revokeObjectURL = vi.fn();

    vi.mocked(useCommerceHooks.useUploadPaymentReceipt).mockReturnValue({
      mutateAsync: mockUploadReceiptMutateAsync,
      isPending: false,
    } as any);

    vi.mocked(useCommerceHooks.useCompleteFreeOrder).mockReturnValue({
      mutate: vi.fn(),
      mutateAsync: vi.fn(),
      isPending: false,
    } as any);

    vi.mocked(authProviderHooks.useAuth).mockReturnValue({
      isAuthenticated: true,
      user: { id: "user-1", email: "student@test.com" } as any,
    } as any);

    vi.mocked(useCommerceHooks.useCommerceProducts).mockReturnValue({
      data: { items: mockProducts } as any,
      isLoading: false,
    } as any);

    vi.mocked(useCommerceHooks.useCheckout).mockReturnValue({
      mutate: mockCheckoutMutate,
      isPending: false,
    } as any);

    vi.mocked(useCommerceHooks.useSubmitCardToCardPayment).mockReturnValue({
      mutate: mockC2cMutate,
      isPending: false,
    } as any);

    vi.mocked(useCommerceHooks.useExtractCardToCardPayment).mockReturnValue({
      mutate: mockExtractMutate,
      isPending: false,
    } as any);

    vi.mocked(useCommerceHooks.useMySubscription).mockReturnValue({
      data: { subscription: null } as any,
      isLoading: false,
    } as any);

    vi.mocked(useCommerceHooks.useCardToCardInfo).mockReturnValue({
      data: {
        enabled: true,
        destinationCardNumber: "5894631131738239",
        cardholderName: "علی محمدلو",
        instructions: "لطفاً مبلغ دقیق اشتراک را به شماره کارت فوق واریز کرده و سپس اطلاعات پرداخت را ثبت نمایید.",
      } as any,
      isLoading: false,
    } as any);

    vi.mocked(useCommerceHooks.useValidateCoupon).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ valid: false }),
      isPending: false,
    } as any);
  });

  afterEach(() => {
    document.body.style.overflow = "";
  });

  it("1. PricingModal does NOT display destination card or payment inputs", () => {
    renderWithRouter(["/modal-test"]);

    expect(screen.getByText("ارتقا به آوانا پلاس (اشتراک ویژه)")).toBeDefined();
    expect(screen.getByText("پرداخت آنلاین")).toBeDefined();
    expect(screen.getByText("به‌زودی")).toBeDefined();
    expect(screen.getByText("کارت‌به‌کارت (فعال‌سازی فوری)")).toBeDefined();

    // Destination card and payment form MUST NOT be in the modal
    expect(screen.queryByText("5894 6311 3173 8239")).toBeNull();
    expect(screen.queryByText("5894631131738239")).toBeNull();
    expect(screen.queryByText("علی محمدلو")).toBeNull();
    expect(screen.queryByPlaceholderText("مثال: ۱۲۳۴۵۶۷۸۹")).toBeNull();
    expect(screen.queryByPlaceholderText("مثال: ۵۶۷۸")).toBeNull();
  });

  it("2. Selecting Card-to-Card in PricingModal and clicking Continue navigates to CardToCardPaymentPage", () => {
    renderWithRouter(["/modal-test"]);

    // Select Card-to-Card tab
    const c2cTab = screen.getByText("کارت‌به‌کارت (فعال‌سازی فوری)");
    fireEvent.click(c2cTab);

    // Verify continue button
    const continueBtn = screen.getByText("ادامه جهت پرداخت کارت‌به‌کارت");
    expect(continueBtn).toBeDefined();

    fireEvent.click(continueBtn);

    // Now CardToCardPaymentPage is rendered!
    expect(screen.getByText(/پرداخت کارت‌به‌کارت و فعال‌سازی فوری/)).toBeDefined();
  });

  it("3. Dedicated CardToCardPaymentPage displays card number without horizontal scroll, empty paste box, and no manual mode, upload box, or benefits", () => {
    renderWithRouter(["/checkout/card-to-card?productId=prod-sub-monthly"]);

    // Destination details & no overflow-x-auto scrollbar wrapper
    const cardNumberEl = screen.getByText("5894 6311 3173 8239");
    expect(cardNumberEl).toBeDefined();
    expect(cardNumberEl.parentElement?.className).not.toContain("overflow-x-auto");
    expect(screen.queryByText("علی محمدلو")).toBeNull();
    expect(screen.getAllByText(/۹۹٬۰۰۰/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("کپی")).toBeDefined();

    // Unified paste form — NO example placeholder, NO receipt upload box, NO manual entry mode
    expect(screen.getByText("اطلاعات پرداخت")).toBeDefined();
    const textarea = screen.getByRole("textbox", { name: /متن پیامک بانک یا رسید تراکنش/ });
    expect(textarea).toBeDefined();
    expect(textarea.getAttribute("placeholder")).toBeNull();
    expect(screen.queryByText("تصویر فیش واریزی")).toBeNull();
    expect(screen.queryByText(/برای انتخاب عکس فیش یا ثبت با دوربین کلیک کنید/)).toBeNull();
    expect(screen.getByText("تأیید و ثبت اطلاعات پرداخت")).toBeDefined();
    expect(screen.queryByText("استخراج اطلاعات پرداخت")).toBeNull();
    expect(screen.queryByText("ورود دستی اطلاعات")).toBeNull();
    expect(screen.queryByPlaceholderText("مثال: ۱۲۳۴۵۶۷۸۹")).toBeNull();
    expect(screen.queryByPlaceholderText("مثال: ۵۶۷۸")).toBeNull();

    // Benefits list removed
    expect(screen.queryByText("مزایای اشتراک آوانا پلاس:")).toBeNull();
    expect(screen.queryByText("دسترسی نامحدود به تمامی درسنامه‌ها")).toBeNull();
  });

  it("4. Submits payment directly with pasted bank SMS text", () => {
    renderWithRouter(["/checkout/card-to-card?productId=prod-sub-monthly"]);

    const textarea = screen.getByRole("textbox", { name: /متن پیامک بانک یا رسید تراکنش/ });
    fireEvent.change(textarea, {
      target: { value: "برداشت از ۴۳۲۱ مبلغ ۹۹۰۰۰ پیگیری ۱۲۳۴۵۶" },
    });

    fireEvent.click(screen.getByText("تأیید و ثبت اطلاعات پرداخت"));

    expect(mockC2cMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: "prod-sub-monthly",
        amount: 99000,
        raw_payment_text: "برداشت از ۴۳۲۱ مبلغ ۹۹۰۰۰ پیگیری ۱۲۳۴۵۶",
      }),
      expect.any(Object),
    );
  });

  it("5. Blocks submission when pasted text is empty", () => {
    renderWithRouter(["/checkout/card-to-card?productId=prod-sub-monthly"]);

    fireEvent.click(screen.getByText("تأیید و ثبت اطلاعات پرداخت"));

    expect(mockC2cMutate).not.toHaveBeenCalled();
    expect(
      screen.getByText("لطفاً متن پیامک یا رسید بانکی را در کادر وارد کنید."),
    ).toBeDefined();
  });

  it("6. Allows submitting payment with pasted text and coupon_code undefined when no coupon applied", () => {
    renderWithRouter(["/checkout/card-to-card?productId=prod-sub-monthly"]);

    const textarea = screen.getByRole("textbox", { name: /متن پیامک بانک یا رسید تراکنش/ });
    fireEvent.change(textarea, { target: { value: "متن رسید بانکی جهت بررسی" } });

    fireEvent.click(screen.getByText("تأیید و ثبت اطلاعات پرداخت"));

    expect(mockC2cMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: "prod-sub-monthly",
        amount: 99000,
        coupon_code: undefined,
        raw_payment_text: "متن رسید بانکی جهت بررسی",
      }),
      expect.any(Object),
    );
  });

  it("10. PricingPage renders enhanced hero headline, shared features section, and 12-hour refund policy", () => {
    renderWithRouter(["/pricing"]);

    // Hero headline
    expect(screen.getByText(/سرمایه‌گذاری روی/)).toBeDefined();
    expect(screen.getByText(/یادگیری عمیق و بدون محدودیت/)).toBeDefined();

    // Shared features section
    expect(screen.getByText("امکانات مشترک همه پلن‌ها")).toBeDefined();
    expect(
      screen.getByText("با خرید هر یک از پلن‌های اشتراک، به تمامی امکانات زیر بدون محدودیت دسترسی خواهید داشت"),
    ).toBeDefined();
    expect(screen.getByText("شامل تمام پلن‌ها")).toBeDefined();
    expect(screen.getByText("دسترسی نامحدود به متن تمام درسنامه‌ها")).toBeDefined();
    expect(screen.getByText("مرور هوشمند فلش‌کارت‌ها با الگوریتم FSRS")).toBeDefined();
    expect(screen.getByText("گفتگوی نامحدود با دستیار هوشمند (AI Tutor)")).toBeDefined();

    // Single-line plan-specific highlights
    expect(screen.getByText("دسترسی ۳۰ روزه به کلیه امکانات")).toBeDefined();
    expect(screen.getByText("دسترسی ۹۰ روزه به کلیه امکانات")).toBeDefined();
    expect(screen.getByText("دسترسی ۳۶۵ روزه به کلیه امکانات")).toBeDefined();

    // Refund policy FAQ text
    const faqButton = screen.getByText("آیا امکان لغو اشتراک و بازگشت وجه وجود دارد؟");
    expect(faqButton).toBeDefined();
    fireEvent.click(faqButton);

    expect(
      screen.getByText(
        "بله، در صورت عدم رضایت تا ۱۲ ساعت پس از خرید، می‌توانید با پشتیبانی آوانا ارتباط برقرار کرده و درخواست بازگشت وجه دهید.",
      ),
    ).toBeDefined();
    expect(screen.queryByText(/۴۸ ساعت/)).toBeNull();
  });

  it("11. CardToCardPaymentPage renders exact custom top-up amount and wallet labels for wallet_topup", () => {
    renderWithRouter(["/checkout/card-to-card?productId=wallet_topup&amount=500000"]);

    // 1. Destination card displays the exact 500,000 toman amount, NOT subscription price or 0
    expect(screen.getByText("مبلغ شارژ کیف پول:")).toBeDefined();
    expect(screen.getAllByText(/۵۰۰٬۰۰۰/).length).toBeGreaterThanOrEqual(2);

    // 2. Summary displays wallet top-up title and amount
    expect(screen.getByText("خلاصه درخواست شارژ")).toBeDefined();
    expect(screen.getAllByText("شارژ کیف پول").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("بدون انقضا (دائمی)")).toBeDefined();
    expect(screen.getByText("مبلغ شارژ:")).toBeDefined();

    // 3. Benefits list must NOT be rendered
    expect(screen.queryByText("مزایای اشتراک آوانا پلاس:")).toBeNull();
    expect(screen.queryByText("مزایای اعتبار کیف پول آوانا:")).toBeNull();

    // 4. Instructions and submit button are tailored for wallet top-up
    expect(
      screen.getByText(/لطفاً مبلغ شارژ فوق را به شماره کارت بالا واریز کنید/),
    ).toBeDefined();
    expect(
      screen.getByText("تأیید و ثبت درخواست شارژ"),
    ).toBeDefined();
    expect(
      screen.getByText(/با ثبت پرداخت، اطلاعات واریز جهت بررسی و تأیید ادمین ارسال می‌شود/),
    ).toBeDefined();
  });

  it("12. CardToCardPaymentPage does not fallback to subscription when productId=wallet_topup", () => {
    renderWithRouter(["/checkout/card-to-card?productId=wallet_topup&amount=10000"]);

    // Must display 10,000 Tomans
    expect(screen.getAllByText(/۱۰٬۰۰۰/).length).toBeGreaterThanOrEqual(2);
    // Must NOT display any subscription title as the chosen product
    expect(screen.queryByText("اشتراک ۱ ماهه")).toBeNull();
    expect(screen.queryByText("اشتراک ۳ ماهه")).toBeNull();
    expect(screen.queryByText("اشتراک ۱ ساله")).toBeNull();
  });

  it("13. PricingPage automatically scrolls to top (0, 0) on load/navigation", () => {
    const scrollSpy = vi.fn();
    window.scrollTo = scrollSpy;

    renderWithRouter(["/pricing"]);

    expect(scrollSpy).toHaveBeenCalledWith(0, 0);
  });

  it("14. PricingPage displays wallet gift credit callouts and plan highlights for each subscription plan", () => {
    renderWithRouter(["/pricing"]);

    // Monthly gift: 40,000 Tomans
    expect(screen.getAllByText(/۴۰٬۰۰۰ تومان اعتبار کیف پول/).length).toBeGreaterThanOrEqual(1);
    // Quarterly gift: 100,000 Tomans
    expect(screen.getAllByText(/۱۰۰٬۰۰۰ تومان اعتبار کیف پول/).length).toBeGreaterThanOrEqual(1);
    // Yearly gift: 200,000 Tomans
    expect(screen.getAllByText(/۲۰۰٬۰۰۰ تومان اعتبار کیف پول/).length).toBeGreaterThanOrEqual(1);
  });

  it("15. PricingModal displays gift credit bonuses inside plan cards and selected plan summary", () => {
    renderWithRouter(["/modal-test"]);

    // Plan card badges
    expect(screen.getByText("۴۰٬۰۰۰ تومان هدیه کیف پول")).toBeDefined();
    expect(screen.getByText("۱۰۰٬۰۰۰ تومان هدیه کیف پول")).toBeDefined();
    expect(screen.getByText("۲۰۰٬۰۰۰ تومان هدیه کیف پول")).toBeDefined();

    // Selected plan summary includes gift credit
    expect(screen.getByText(/شامل ۴۰٬۰۰۰ تومان اعتبار هدیه کیف پول پس از فعال‌سازی/)).toBeDefined();
  });

  it("16. CardToCardPaymentPage displays gift credit in order summary", () => {
    renderWithRouter(["/checkout/card-to-card?productId=prod-sub-monthly"]);

    // Order summary row
    expect(screen.getByText("هدیه فعال‌سازی — ویژه اولین خرید اشتراک:")).toBeDefined();
    expect(screen.getByText("۴۰٬۰۰۰ تومان اعتبار کیف پول")).toBeDefined();
    // Benefits list removed
    expect(screen.queryByText("۴۰٬۰۰۰ تومان اعتبار هدیه کیف پول (ویژه اولین خرید اشتراک)")).toBeNull();
  });

  it("17. Displays error alert on API error and allows user to update pasted text and re-submit", () => {
    mockC2cMutate.mockImplementationOnce((_data, callbacks) => {
      callbacks.onError({
        response: { data: { message: "خطا در ثبت رسید، لطفاً مجدداً تلاش کنید." } },
      });
    });

    renderWithRouter(["/checkout/card-to-card?productId=prod-sub-monthly"]);

    const textarea = screen.getByRole("textbox", { name: /متن پیامک بانک یا رسید تراکنش/ });
    fireEvent.change(textarea, { target: { value: "متن اولیه پیامک" } });

    const submitBtn = screen.getByText("تأیید و ثبت اطلاعات پرداخت");
    fireEvent.click(submitBtn);

    // Shows API error
    expect(screen.getByText("خطا در ثبت رسید، لطفاً مجدداً تلاش کنید.")).toBeDefined();

    // User updates pasted text and re-submits
    fireEvent.change(textarea, { target: { value: "متن اصلاح‌شده پیامک" } });
    fireEvent.click(submitBtn);

    expect(mockC2cMutate).toHaveBeenCalledTimes(2);
    expect(mockC2cMutate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        raw_payment_text: "متن اصلاح‌شده پیامک",
      }),
      expect.any(Object),
    );
  });

  it("18. Submit button is disabled while submission is pending to prevent duplicate submission", () => {
    vi.mocked(useCommerceHooks.useSubmitCardToCardPayment).mockReturnValue({
      mutate: mockC2cMutate,
      isPending: true,
    } as any);

    renderWithRouter(["/checkout/card-to-card?productId=prod-sub-monthly"]);

    const submitBtn = screen.getByRole("button", { name: /در حال ثبت اطلاعات پرداخت/ });
    expect(submitBtn).toBeDisabled();
  });
});
