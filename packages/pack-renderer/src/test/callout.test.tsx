import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CALLOUT_DEFINITIONS, type CalloutType } from "@avana/domain";
import { CalloutRenderer } from "../callout/CalloutRenderer.js";

afterEach(cleanup);

const ALL_CALLOUT_TYPES: CalloutType[] = [
  "warning",
  "common-mistake",
  "important",
  "tip",
  "educational-tip",
  "clinical-point",
  "drug-application",
  "contraindication",
  "key-point",
  "understanding",
  "supplementary",
];

describe("@avana/pack-renderer CalloutRenderer", () => {
  it("renders all 11 canonical CalloutType values with RTL and default Persian titles", () => {
    for (const type of ALL_CALLOUT_TYPES) {
      const { unmount } = render(
        <CalloutRenderer type={type}>
          <p>متن آزمایشی برای {type}</p>
        </CalloutRenderer>,
      );

      const el = screen.getByTestId(`callout-${type}`);
      expect(el).toBeTruthy();
      expect(el.getAttribute("dir")).toBe("rtl");
      expect(el.getAttribute("data-callout-type")).toBe(type);
      expect(el.className).toContain("lesson-callout");
      expect(el.className).toContain("callout-ultra");
      expect(el.textContent).toContain(CALLOUT_DEFINITIONS[type].defaultTitle);
      expect(el.textContent).toContain(`متن آزمایشی برای ${type}`);
      unmount();
    }
  });

  it("supports custom title, optional icon slot, and mixed Persian/English content", () => {
    render(
      <CalloutRenderer
        type="clinical-point"
        title="کاربرد بالینی ACE Inhibitors"
        icon={<span data-testid="custom-icon">IC</span>}
      >
        <p>مصرف هم‌زمان با NSAID خطر AKI را افزایش می‌دهد.</p>
      </CalloutRenderer>,
    );

    const el = screen.getByTestId("callout-clinical-point");
    expect(screen.getByTestId("custom-icon").textContent).toBe("IC");
    expect(el.textContent).toContain("کاربرد بالینی ACE Inhibitors");
    expect(el.textContent).toContain("NSAID");
    expect(el.textContent).toContain("AKI");
  });

  it("enhances common-mistake callout into mistake vs correction comparison rows", () => {
    render(
      <CalloutRenderer type="common-mistake">
        <p>
          <span>برداشت اشتباه: </span>ARBها باعث سرفه خشک می‌شوند.{" "}
          <strong>توضیح صحیح: </strong>این عارضه مربوط به مهارکننده‌های ACE است.
        </p>
      </CalloutRenderer>,
    );

    const el = screen.getByTestId("callout-common-mistake");
    expect(el.textContent).toContain("✕ برداشت اشتباه:");
    expect(el.textContent).toContain("✓ توضیح صحیح:");
    expect(el.textContent).toContain("ARBها باعث سرفه خشک می‌شوند.");
    expect(el.textContent).toContain("این عارضه مربوط به مهارکننده‌های ACE است.");
  });
});
