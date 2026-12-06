import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AvanaSelect } from "@avana/ui";

describe("AvanaSelect Component Tests", () => {
  const options = [
    { value: "opt1", label: "گزینه ۱", group: "گروه الف" },
    { value: "opt2", label: "گزینه ۲", group: "گروه الف" },
    { value: "opt3", label: "گزینه ۳", group: "گروه ب" },
  ];

  it("renders trigger with default placeholder and size classes", () => {
    render(<AvanaSelect options={options} placeholder="انتخاب کنید..." />);
    const trigger = screen.getByRole("combobox");
    expect(trigger).toBeDefined();
    expect(screen.getByText("انتخاب کنید...")).toBeDefined();
    // Default size is md: min-h-[44px] sm:min-h-[38px]
    expect(trigger.className).toContain("min-h-[44px]");
    expect(trigger.className).toContain("sm:min-h-[38px]");
  });

  it("supports size='sm' with mobile touch target 40px and desktop 34px", () => {
    render(<AvanaSelect options={options} size="sm" placeholder="کوچک" />);
    const trigger = screen.getByRole("combobox");
    expect(trigger.className).toContain("min-h-[40px]");
    expect(trigger.className).toContain("sm:min-h-[34px]");
  });

  it("supports clearable and clears selection", () => {
    const handleChange = vi.fn();
    const handleClear = vi.fn();
    render(
      <AvanaSelect
        options={options}
        value="opt1"
        clearable={true}
        onChange={handleChange}
        onClear={handleClear}
      />
    );
    expect(screen.getByText("گزینه ۱")).toBeDefined();
    const clearBtn = screen.getByLabelText("پاک کردن انتخاب");
    expect(clearBtn).toBeDefined();
    fireEvent.click(clearBtn);
    expect(handleChange).toHaveBeenCalledWith("");
    expect(handleClear).toHaveBeenCalled();
  });

  it("renders group headers when options have groups", () => {
    render(<AvanaSelect options={options} />);
    fireEvent.click(screen.getByRole("combobox"));
    expect(screen.getByText("گروه الف")).toBeDefined();
    expect(screen.getByText("گروه ب")).toBeDefined();
  });

  it("filters options when searchable", () => {
    render(<AvanaSelect options={options} isSearchable={true} />);
    fireEvent.click(screen.getByRole("combobox"));
    const searchInput = screen.getByPlaceholderText("جستجو در گزینه‌ها...");
    fireEvent.change(searchInput, { target: { value: "گزینه ۲" } });
    expect(screen.getByText("گزینه ۲")).toBeDefined();
    expect(screen.queryByText("گزینه ۳")).toBeNull();
  });

  it("renders through portal when usePortal is true", () => {
    render(<AvanaSelect options={options} usePortal={true} />);
    fireEvent.click(screen.getByRole("combobox"));
    const listbox = screen.getByRole("listbox");
    // Listbox is rendered in document.body
    expect(listbox.parentElement).toBe(document.body);
  });

  it("supports isMulti without nested button elements and removes chip on click/Enter", () => {
    const handleChange = vi.fn();
    render(
      <AvanaSelect
        options={options}
        isMulti={true}
        value={["opt1", "opt2"]}
        onChange={handleChange}
      />,
    );
    const trigger = screen.getByRole("combobox");
    // Ensure no nested <button> inside trigger <button>
    expect(trigger.querySelectorAll("button").length).toBe(0);

    const removeOpt1 = screen.getByLabelText("حذف گزینه ۱");
    expect(removeOpt1.tagName.toLowerCase()).toBe("span");
    fireEvent.click(removeOpt1);
    expect(handleChange).toHaveBeenCalledWith(["opt2"]);

    const removeOpt2 = screen.getByLabelText("حذف گزینه ۲");
    fireEvent.keyDown(removeOpt2, { key: "Enter" });
    expect(handleChange).toHaveBeenCalledWith(["opt1"]);
  });

  it("clamps portal list maxHeight accounting for search header when isSearchable and usePortal are enabled", () => {
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, "innerHeight", { value: 300, configurable: true });
    try {
      render(<AvanaSelect options={options} isSearchable={true} usePortal={true} />);
      const trigger = screen.getByRole("combobox");
      trigger.getBoundingClientRect = () =>
        ({
          top: 40,
          bottom: 80,
          left: 20,
          right: 220,
          width: 200,
          height: 40,
          x: 20,
          y: 40,
          toJSON: () => {},
        }) as DOMRect;

      fireEvent.click(trigger);
      const listbox = screen.getByRole("listbox");
      const scrollContainer = listbox.querySelector(".overflow-y-auto") as HTMLElement;
      // spaceBelow = 300 - 80 = 220; minus 16 margin minus 52 search header = 152px
      expect(scrollContainer.style.maxHeight).toBe("152px");
    } finally {
      Object.defineProperty(window, "innerHeight", {
        value: originalInnerHeight,
        configurable: true,
      });
    }
  });
});
