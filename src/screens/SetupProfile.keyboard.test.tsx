import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("../api/endpoints", () => ({
  userApi: { checkNickname: vi.fn(), uploadImage: vi.fn(), registerProfile: vi.fn() },
}));
vi.mock("../hooks/auth", () => ({ useAuth: () => ({ setMe: vi.fn() }) }));
vi.mock("../hooks/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn(), show: vi.fn() }) }));

import { SetupProfile } from "./SetupProfile";
import { InLanguage } from "../test/InLanguage";

class FakeViewport extends EventTarget {
  height = 667;
  pageTop = 0;
  offsetTop = 0;
}
const rect = (top: number, bottom: number) =>
  ({ top, bottom, left: 0, right: 375, width: 375, height: bottom - top, x: 0, y: top, toJSON() {} }) as DOMRect;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SetupProfile with the iOS keyboard up", () => {
  it("scrolls 시작하기 up over the keyboard while the nickname is typed", () => {
    const vv = new FakeViewport();
    vi.stubGlobal("visualViewport", vv);
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => (cb(0), 0));
    vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(667);
    render(
      <InLanguage language="ko">
        <MemoryRouter>
          <SetupProfile />
        </MemoryRouter>
      </InLanguage>,
    );
    const scroller = document.querySelector<HTMLElement>(".setupp__scroll")!;
    const submit = document.querySelector<HTMLButtonElement>(".setupp__submit")!;
    const field = screen.getByLabelText("닉네임");
    let top = 0;
    Object.defineProperty(scroller, "scrollTop", { get: () => top, set: (v: number) => (top = v), configurable: true });
    // An SE with the keyboard up (as the simulator measures the profile screens):
    // 339 visible, the button's foot 35 under the keyboard's top edge.
    scroller.getBoundingClientRect = () => rect(-328, 339);
    field.getBoundingClientRect = () => rect(189 - top, 240 - top);
    submit.getBoundingClientRect = () => rect(325 - top, 374 - top);
    Object.defineProperty(window, "scrollY", { value: 328, configurable: true });

    act(() => field.focus());
    act(() => {
      vv.height = 339;
      vv.pageTop = 328;
      vv.dispatchEvent(new Event("resize"));
    });
    expect(submit.getBoundingClientRect().bottom).toBe(327);
    expect(scroller.style.getPropertyValue("--kb-overlap")).toBe("12px");
  });
});
