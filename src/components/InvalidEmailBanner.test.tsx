import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { Me } from "../lib/types";

/* An older account whose stored email the server no longer accepts
   (`/users/me` → `email_valid: false`): the More tab and Account management
   ask the member to replace it, and the change flow clears the prompt. */

const { auth, api } = vi.hoisted(() => ({
  auth: { me: null as Me | null, setMe: vi.fn() },
  api: { startEmailChange: vi.fn(), confirmEmailChange: vi.fn(), changeEmail: vi.fn() },
}));
vi.mock("../hooks/auth", () => ({ useAuth: () => auth }));
vi.mock("../api/endpoints", () => ({ authApi: api }));
vi.mock("../hooks/toast", () => ({ useToast: () => ({ error: vi.fn(), success: vi.fn(), show: vi.fn() }) }));

import { InvalidEmailBanner } from "./InvalidEmailBanner";
import { Account } from "../screens/Account";
import { ChangeEmail } from "../screens/AccountChanges";
import { InLanguage } from "../test/InLanguage";
import { ko } from "../i18n/locales/ko";
import { en } from "../i18n/locales/en";

const LEGACY = "legacy.member@localhost";

function member(overrides: Partial<Me> = {}): Me {
  return {
    user_id: "user_1",
    email: LEGACY,
    email_valid: false,
    name: "Member",
    nickname: "member",
    phone: "+821012345678",
    nationality: null,
    profile_image_type: "NONE",
    avatar_key: null,
    profile_image_url: null,
    app_language: "ko",
    onboarding_completed: true,
    membership: {} as Me["membership"],
    ...overrides,
  };
}

function Loc() {
  return <div data-testid="loc">{useLocation().pathname}</div>;
}

function renderAt(node: React.ReactNode, language: "ko" | "en" = "ko") {
  return render(
    <InLanguage language={language}>
      <MemoryRouter initialEntries={["/here"]}>
        <Routes>
          <Route path="*" element={node} />
        </Routes>
        <Loc />
      </MemoryRouter>
    </InLanguage>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.me = null;
});

describe("InvalidEmailBanner", () => {
  it("asks to replace an invalid stored email, in Korean", () => {
    renderAt(<InvalidEmailBanner me={member()} />);
    expect(screen.getByRole("status")).toHaveTextContent(ko.emailFix.title);
    expect(screen.getByRole("status")).toHaveTextContent(LEGACY);
  });

  it("asks in English", () => {
    renderAt(<InvalidEmailBanner me={member()} />, "en");
    expect(screen.getByRole("status")).toHaveTextContent(en.emailFix.title);
    expect(screen.getByRole("button", { name: en.emailFix.action })).toBeInTheDocument();
  });

  it("leads to the email-change flow", () => {
    renderAt(<InvalidEmailBanner me={member()} />);
    fireEvent.click(screen.getByRole("button", { name: ko.emailFix.action }));
    expect(screen.getByTestId("loc")).toHaveTextContent("/account/email");
  });

  it.each([
    ["a valid address", member({ email: "fine@example.com", email_valid: true })],
    ["no address", member({ email: null, email_valid: true })],
    ["an older server without the flag", member({ email: "fine@example.com", email_valid: undefined })],
    ["no member yet", null],
  ])("shows nothing for %s", (_label, me) => {
    renderAt(<InvalidEmailBanner me={me} />);
    expect(screen.queryByText(ko.emailFix.title)).not.toBeInTheDocument();
  });
});

describe("Account management with an invalid stored email", () => {
  it("shows the address as stored, and the banner", () => {
    auth.me = member();
    renderAt(<Account />);
    expect(screen.getByText(ko.emailFix.title)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: ko.account.email })).toHaveTextContent(LEGACY);
  });

  it("does not show the banner for a valid address", () => {
    auth.me = member({ email: "fine@example.com", email_valid: true });
    renderAt(<Account />);
    expect(screen.queryByText(ko.emailFix.title)).not.toBeInTheDocument();
  });
});

describe("Replacing it through the email-change flow", () => {
  it("verifies the NEW address and marks the stored email valid", async () => {
    auth.me = member();
    api.startEmailChange.mockResolvedValue({
      verification_id: "v1",
      expires_at: new Date(Date.now() + 300_000).toISOString(),
      resend_available_at: new Date(Date.now() + 60_000).toISOString(),
    });
    api.confirmEmailChange.mockResolvedValue({ verification_token: "tok" });
    api.changeEmail.mockResolvedValue({ email: "fixed@example.com" });
    renderAt(<ChangeEmail />);

    fireEvent.change(document.querySelector<HTMLInputElement>(".echg__field")!, {
      target: { value: "fixed@example.com" },
    });
    fireEvent.click(document.querySelector<HTMLButtonElement>(".echg__action")!);
    await waitFor(() => expect(api.startEmailChange).toHaveBeenCalledWith("fixed@example.com"));

    const code = await waitFor(() => document.querySelector<HTMLInputElement>(".echg__field--code")!);
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.click(document.querySelectorAll<HTMLButtonElement>(".echg__action")[1]);
    await waitFor(() => expect(api.confirmEmailChange).toHaveBeenCalledWith("v1", "123456"));

    await waitFor(() => expect(document.querySelector<HTMLButtonElement>(".pchg__submit")).toBeEnabled());
    fireEvent.click(document.querySelector<HTMLButtonElement>(".pchg__submit")!);
    await waitFor(() => expect(api.changeEmail).toHaveBeenCalledWith("fixed@example.com", "tok"));
    await waitFor(() =>
      expect(auth.setMe).toHaveBeenCalledWith(
        expect.objectContaining({ email: "fixed@example.com", email_valid: true }),
      ),
    );
  });
});
