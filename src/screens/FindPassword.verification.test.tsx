/**
 * Recovery by phone (Forgot password, Find email): a code request the server
 * refuses says why, and a phone proof it no longer accepts (verification
 * tokens expire) unlocks the phone field to verify again instead of failing
 * every submit.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "../hooks/ToastProvider";
import { InLanguage } from "../test/InLanguage";
import { ko } from "../i18n/locales/ko";
import { ApiError } from "../lib/http";

vi.mock("../api/endpoints", () => ({
  authApi: {
    startPhone: vi.fn(),
    confirmPhone: vi.fn(),
    resetVerify: vi.fn(),
    recoverEmail: vi.fn(),
  },
}));

import { authApi } from "../api/endpoints";
import { FindPassword } from "./FindPassword";
import { FindEmail } from "./FindEmail";

const api = authApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  vi.clearAllMocks();
  const later = new Date(Date.now() + 180_000).toISOString();
  api.startPhone.mockResolvedValue({ verification_id: "v", expires_at: later, resend_available_at: later });
  api.confirmPhone.mockResolvedValue({ verification_token: "pt" });
});

function renderScreen(screenEl: React.ReactNode) {
  return render(
    <InLanguage language="ko">
      <ToastProvider>
        <MemoryRouter>{screenEl}</MemoryRouter>
      </ToastProvider>
    </InLanguage>,
  );
}

async function verifyPhone(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(ko.findEmail.phoneA11y), "1012345678");
  await user.click(screen.getByRole("button", { name: ko.findEmail.requestCodeA11y }));
  await user.type(await screen.findByLabelText(ko.findEmail.codeA11y), "123456");
  await user.click(screen.getByRole("button", { name: ko.findEmail.checkCodeA11y }));
  await waitFor(() => expect(screen.getByLabelText(ko.findEmail.phoneA11y)).toBeDisabled());
}

describe("phone recovery verification", () => {
  it("a refused code request says why", async () => {
    api.startPhone.mockRejectedValue(new ApiError(422, "phone_number_undeliverable", "x"));
    const user = userEvent.setup();
    renderScreen(<FindPassword />);
    await user.type(screen.getByLabelText(ko.login.emailLabel, { selector: "#fp-email" }), "a@b.co");
    await user.type(screen.getByLabelText(ko.findEmail.phoneA11y), "1012345678");
    await user.click(screen.getByRole("button", { name: ko.findEmail.requestCodeA11y }));
    expect(await screen.findByRole("alert")).toHaveTextContent(ko.httpError.phoneUndeliverable);
  });

  it("Forgot password: an expired phone proof unlocks the phone field", async () => {
    api.resetVerify.mockRejectedValue(new ApiError(422, "phone_verification_failed", "x"));
    const user = userEvent.setup();
    renderScreen(<FindPassword />);
    await user.type(screen.getByLabelText(ko.login.emailLabel, { selector: "#fp-email" }), "a@b.co");
    await verifyPhone(user);
    await user.click(screen.getByRole("button", { name: ko.findPassword.submit }));
    await waitFor(() => expect(api.resetVerify).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByLabelText(ko.findEmail.phoneA11y)).toBeEnabled());
    expect(screen.getByRole("button", { name: ko.findEmail.requestCodeA11y })).toBeEnabled();
  });

  it("Find email: an expired phone proof unlocks the phone field", async () => {
    api.recoverEmail.mockRejectedValue(new ApiError(422, "phone_verification_failed", "x"));
    const user = userEvent.setup();
    renderScreen(<FindEmail />);
    await user.type(screen.getByLabelText(ko.findEmail.nameLabel), "홍길동");
    await verifyPhone(user);
    await user.click(screen.getByRole("button", { name: ko.findEmail.submit }));
    await waitFor(() => expect(api.recoverEmail).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByLabelText(ko.findEmail.phoneA11y)).toBeEnabled());
  });

  it("Find email: the name is capped at the API's 50 characters", () => {
    renderScreen(<FindEmail />);
    expect(screen.getByLabelText(ko.findEmail.nameLabel)).toHaveAttribute("maxLength", "50");
  });

  it("Forgot password: an account whose stored address the strict check rejects can still reset", async () => {
    // An older account may hold `user@localhost`; the server looks it up as typed.
    api.resetVerify.mockResolvedValue({ reset_token: "r", expires_at: new Date(Date.now() + 60_000).toISOString() });
    const user = userEvent.setup();
    renderScreen(<FindPassword />);
    await user.type(screen.getByLabelText(ko.login.emailLabel, { selector: "#fp-email" }), "member@localhost");
    await verifyPhone(user);
    await user.click(screen.getByRole("button", { name: ko.findPassword.submit }));
    await waitFor(() => expect(api.resetVerify).toHaveBeenCalledTimes(1));
    expect(api.resetVerify.mock.calls[0]).toContain("member@localhost");
  });
});
