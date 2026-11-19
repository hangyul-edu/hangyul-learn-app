import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { InLanguage } from "../test/InLanguage";
import { ApiError } from "../lib/http";

const { login } = vi.hoisted(() => ({ login: vi.fn() }));
vi.mock("../api/endpoints", () => ({ authApi: { login } }));
vi.mock("../hooks/loginFlow", () => ({ useLoginFlow: () => vi.fn() }));

import { Login } from "./Login";

async function signIn() {
  render(
    <InLanguage language="ko">
      <MemoryRouter>
        <Login />
      </MemoryRouter>
    </InLanguage>,
  );
  await userEvent.type(screen.getByLabelText("이메일"), "a@b.co");
  await userEvent.type(screen.getByLabelText("비밀번호"), "secret-1!");
  await userEvent.click(screen.getByRole("button", { name: "로그인" }));
}

beforeEach(() => {
  login.mockReset();
});

describe("Login errors", () => {
  it("says the email or password is wrong for invalid_credentials", async () => {
    login.mockImplementation(async () => {
      throw new ApiError(401, "invalid_credentials", "Invalid email or password.");
    });
    await signIn();
    expect(await screen.findByText(/이메일 또는 비밀번호가 올바르지 않아요/)).toBeInTheDocument();
  });

  it("says the account can't be used, not 'wrong password', for a deleted or suspended account", async () => {
    // The password was right (API: 401 account_inactive); "incorrect" would
    // send the member to a password reset that cannot help.
    login.mockImplementation(async () => {
      throw new ApiError(401, "account_inactive", "This account is not active.");
    });
    await signIn();
    expect(await screen.findByText(/이용할 수 없는 계정이에요/)).toBeInTheDocument();
    expect(screen.queryByText(/비밀번호가 올바르지 않아요/)).not.toBeInTheDocument();
  });
});
