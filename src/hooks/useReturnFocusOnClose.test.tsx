import { describe, expect, it } from "vitest";
import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { InLanguage } from "../test/InLanguage";
import { TopikTypeDropdown } from "../screens/sessionTopik/TopikTypeDropdown";
import { PeriodDropdown } from "../screens/learningManagement/PeriodDropdown";
import type { ManagementPeriod, TopikQuestionType } from "../lib/types";

const TYPES = [
  { code: "reading_01", number_label: "1", title_ko: "빈칸", title_en: "Blank" },
  { code: "reading_02", number_label: "2", title_ko: "빈칸 2", title_en: "Blank 2" },
] as unknown as TopikQuestionType[];

function TypePicker() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<string | null>(null);
  return <TopikTypeDropdown options={TYPES} value={value} open={open} onOpenChange={setOpen} onSelect={setValue} />;
}

function Periods() {
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<ManagementPeriod>("7d");
  return (
    <PeriodDropdown
      period={period}
      open={open}
      setOpen={setOpen}
      onSelect={(p) => {
        setPeriod(p);
        setOpen(false);
      }}
    />
  );
}

describe("popup lists give focus back to their trigger on close", () => {
  it("TOPIK type picker: Escape from an option", () => {
    render(
      <InLanguage language="ko">
        <TypePicker />
      </InLanguage>,
    );
    const trigger = screen.getByRole("button", { expanded: false });
    fireEvent.click(trigger);
    const option = screen.getAllByRole("option")[0].querySelector("button")!;
    act(() => option.focus());
    fireEvent.keyDown(option, { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });

  it("TOPIK type picker: a choice made from the keyboard", () => {
    render(
      <InLanguage language="ko">
        <TypePicker />
      </InLanguage>,
    );
    const trigger = screen.getByRole("button", { expanded: false });
    fireEvent.click(trigger);
    const option = screen.getAllByRole("option")[1].querySelector("button")!;
    act(() => option.focus());
    fireEvent.click(option);
    expect(document.activeElement).toBe(trigger);
  });

  it("period menu: a choice made from the keyboard", () => {
    render(
      <InLanguage language="ko">
        <Periods />
      </InLanguage>,
    );
    const trigger = screen.getByRole("button", { expanded: false });
    fireEvent.click(trigger);
    const item = screen.getAllByRole("menuitem")[1];
    act(() => item.focus());
    fireEvent.click(item);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(document.activeElement).toBe(trigger);
  });
});
