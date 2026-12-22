/**
 * Sign-up creates the account, then signs in. When only the sign-in fails,
 * the account already exists: sending the form again would be refused (the
 * email and phone are taken), so the member is sent to the login screen.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ToastProvider } from "../hooks/ToastProvider";
import { InLanguage } from "../test/InLanguage";
import { ApiError, NetworkError } from "../lib/http";

vi.mock("../hooks/loginFlow", () => ({ useLoginFlow: () => vi.fn() }));
vi.mock("../api/endpoints", () => ({
  authApi: {
    startPhone: vi.fn(),
    confirmPhone: vi.fn(),
    startEmail: vi.fn(),
    confirmEmail: vi.fn(),
    signup: vi.fn(),
    login: vi.fn(),
  },
}));

import { authApi } from "../api/endpoints";
import { Signup } from "./Signup";

const api = authApi as unknown as Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  vi.clearAllMocks();
  const later = new Date(Date.now() + 180_000).toISOString();
  const started = { verification_id: "v", expires_at: later, resend_available_at: later };
  api.startPhone.mockResolvedValue(started);
  api.startEmail.mockResolvedValue(started);
  api.confirmPhone.mockResolvedValue({ verification_token: "pt" });
  api.confirmEmail.mockResolvedValue({ verification_token: "et" });
  api.signup.mockResolvedValue({ user_id: "u", email: "a@b.co", requires_login: true });
});

async function fillAndSubmit() {
  const user = userEvent.setup();
  render(
    <InLanguage language="en">
      <ToastProvider>
        <MemoryRouter initialEntries={["/signup"]}>
          <Routes>
            <Route path="/signup" element={<Signup />} />
            <Route path="/login" element={<div>LOGIN SCREEN</div>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </InLanguage>,
  );
  await user.type(screen.getByLabelText("Name"), "Ana");
  await user.type(screen.getByLabelText("Phone number"), "1012345678");
  await user.click(screen.getByRole("button", { name: "Request phone verification code" }));
  await user.type(await screen.findByLabelText("Phone verification code"), "123456");
  await user.click(screen.getByRole("button", { name: "Check phone verification code" }));
  await user.type(screen.getByLabelText("Email", { selector: "#su-email" }), "a@b.co");
  await user.click(screen.getByRole("button", { name: "Request email verification code" }));
  await user.type(await screen.findByLabelText("Email verification code"), "123456");
  await user.click(screen.getByRole("button", { name: "Check email verification code" }));
  await user.type(screen.getByLabelText("Password", { selector: "#su-pw" }), "abcd1234!");
  await user.type(screen.getByLabelText("Confirm password", { selector: "#su-pw2" }), "abcd1234!");
  await user.click(screen.getByText("Agree to all"));
  await user.click(screen.getByRole("button", { name: "Sign up" }));
}

describe("sign-up, then sign-in", () => {
  it("sends the picker's region as the phone country, and no nationality", async () => {
    api.login.mockRejectedValue(new NetworkError());
    await fillAndSubmit();
    expect(api.signup).toHaveBeenCalledWith(expect.objectContaining({ phone: "+821012345678", phone_country: "KR" }));
    expect(api.signup.mock.calls[0][0]).not.toHaveProperty("nationality");
  });

  it("a sign-in that fails after the account was created leads to the login screen", async () => {
    api.login.mockRejectedValue(new NetworkError());
    await fillAndSubmit();
    expect(api.signup).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("LOGIN SCREEN")).toBeInTheDocument();
    expect(screen.getByText("Your account is ready. Please sign in.")).toBeInTheDocument();
  });

  it("a refused sign-up stays on the form with the reason", async () => {
    api.signup.mockRejectedValue(new NetworkError());
    await fillAndSubmit();
    expect(await screen.findByText(/Can't reach the network/)).toBeInTheDocument();
    expect(screen.queryByText("LOGIN SCREEN")).not.toBeInTheDocument();
    expect(api.login).not.toHaveBeenCalled();
  });

  it("an email proof the server no longer accepts unlocks the email field to verify again", async () => {
    api.signup.mockRejectedValue(
      new ApiError(422, "email_verification_failed", "Email verification token is invalid."),
    );
    await fillAndSubmit();
    await vi.waitFor(() => expect(api.signup).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(screen.getByLabelText("Email", { selector: "#su-email" })).not.toBeDisabled());
    expect(screen.getByRole("button", { name: "Request email verification code" })).not.toBeDisabled();
    // The phone proof is untouched.
    expect(screen.getByLabelText("Phone number")).toBeDisabled();
  });

  it("a taken phone number unlocks the phone field", async () => {
    api.signup.mockRejectedValue(new ApiError(409, "phone_already_registered", "taken"));
    await fillAndSubmit();
    await vi.waitFor(() => expect(screen.getByLabelText("Phone number")).not.toBeDisabled());
  });
});

describe("sign-up code requests", () => {
  it("a refused first code request says why", async () => {
    api.startPhone.mockRejectedValue(new ApiError(422, "phone_number_undeliverable", "x"));
    const user = userEvent.setup();
    render(
      <InLanguage language="en">
        <ToastProvider>
          <MemoryRouter initialEntries={["/signup"]}>
            <Signup />
          </MemoryRouter>
        </ToastProvider>
      </InLanguage>,
    );
    await user.type(screen.getByLabelText("Phone number"), "1012345678");
    await user.click(screen.getByRole("button", { name: "Request phone verification code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("We can't send a verification text to this number.");
    expect(screen.queryByLabelText("Phone verification code")).not.toBeInTheDocument();
  });

  it("the name is capped at the API's 50 characters", () => {
    render(
      <InLanguage language="en">
        <ToastProvider>
          <MemoryRouter initialEntries={["/signup"]}>
            <Signup />
          </MemoryRouter>
        </ToastProvider>
      </InLanguage>,
    );
    expect(screen.getByLabelText("Name")).toHaveAttribute("maxLength", "50");
  });
});
