import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatSheetView } from "./ChatSheetView";
import { InLanguage } from "../test/InLanguage";

function renderSheet(onClose = vi.fn()) {
  const view = render(
    <InLanguage language="ko">
      <button>opener</button>
      <ChatSheetView
        messages={[]}
        loading={false}
        draft=""
        sending={false}
        canSend
        onDraft={vi.fn()}
        onSend={vi.fn()}
        onClose={onClose}
      />
    </InLanguage>,
  );
  return { ...view, onClose };
}

describe("ChatSheetView as a modal dialog", () => {
  it("takes focus inside the dialog and closes on Escape", async () => {
    const { onClose } = renderSheet();
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps Tab inside the dialog", async () => {
    renderSheet();
    const dialog = screen.getByRole("dialog");
    for (let i = 0; i < 4; i += 1) {
      await userEvent.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
  });

  it("locks the background scroll until it closes", () => {
    const { unmount } = renderSheet();
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("");
  });
});
