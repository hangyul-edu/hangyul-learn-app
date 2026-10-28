import { afterEach, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("./shell", () => ({
  isNativeApp: () => true,
  HangyulShell: {
    checkPermissions: vi.fn(async () => ({ microphone: "granted", contacts: "prompt" })),
    requestPermissions: vi.fn(async () => ({ microphone: "granted", contacts: "granted" })),
    openAppSettings: vi.fn(async () => undefined),
  },
}));
vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: { checkPermissions: vi.fn(async () => ({ receive: "prompt" })), requestPermissions: vi.fn() },
}));

import { NativePromptHost } from "./NativePromptHost";
import { currentNativePrompt, ensureNativePermission } from "./permissions";
import { InLanguage } from "../test/InLanguage";

afterEach(() => {
  for (let p = currentNativePrompt(); p; p = currentNativePrompt()) p.answer(false);
});

it("asks for contacts with the Figma frame 1681:27829 (Korean)", async () => {
  render(
    <InLanguage language="ko">
      <NativePromptHost />
    </InLanguage>,
  );
  let result!: Promise<boolean>;
  await act(async () => {
    result = ensureNativePermission("contacts");
  });
  const dialog = await screen.findByRole("dialog", { name: "연락처 접근을 허용해주세요." });
  expect(dialog).toHaveClass("dialog", "dialog--elevated");
  expect(dialog.querySelector(".dialog__text")!.textContent).toBe(
    "친구를 초대하고, 랭킹을 비교하려면\n연락처 권한이 필요합니다.",
  );
  const buttons = [...dialog.querySelectorAll("button")].map((b) => b.textContent);
  expect(buttons).toEqual(["닫기", "연락처 접근 허용"]);
  await userEvent.click(screen.getByRole("button", { name: "연락처 접근 허용" }));
  await expect(result).resolves.toBe(true);
});

it("uses the English frame 1681:28051", async () => {
  render(
    <InLanguage language="en">
      <NativePromptHost />
    </InLanguage>,
  );
  await act(async () => {
    void ensureNativePermission("contacts");
  });
  const dialog = await screen.findByRole("dialog", { name: "Allow contacts access." });
  expect(dialog.querySelector(".dialog__text")!.textContent).toBe(
    "Invite friends and compare rankings with contacts access.",
  );
  expect([...dialog.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Close", "Allow access"]);
});

it("asks for notifications with the Figma frame 1681:27862 through the push plugin", async () => {
  render(
    <InLanguage language="ko">
      <NativePromptHost />
    </InLanguage>,
  );
  await act(async () => {
    void ensureNativePermission("notifications");
  });
  const dialog = await screen.findByRole("dialog", { name: "알림을 허용해주세요" });
  expect(dialog.querySelector(".dialog__text")!.textContent).toBe(
    "다양한 소식과 알림을 받으려면\n알림 권한이 필요합니다",
  );
  expect([...dialog.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["닫기", "알림 허용"]);
});
