import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { Me } from "./lib/types";
import { InLanguage } from "./test/InLanguage";

const auth = vi.hoisted(() => ({ status: "signed-in", me: null as Partial<Me> | null }));
vi.mock("./hooks/auth", () => ({ useAuth: () => auth }));

import { RequireAuth, RequireGuest } from "./App";
import { takeReturnPath } from "./lib/returnPath";

function Where() {
  return <div data-testid="where">{useLocation().pathname}</div>;
}

/** Open `path` behind the guard and report where the member ends up. */
function landOn(path: string, me: Partial<Me>): string {
  auth.me = { nickname: null, onboarding_completed: false, ...me };
  const page = (
    <RequireAuth>
      <Where />
    </RequireAuth>
  );
  const { unmount } = render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        {["/home", "/setup/phone", "/signup/terms", "/setup/profile", "/setup/onboarding"].map((p) => (
          <Route key={p} path={p} element={page} />
        ))}
      </Routes>
    </MemoryRouter>,
  );
  const where = screen.getByTestId("where").textContent ?? "";
  unmount();
  return where;
}

describe("RequireAuth — social signup order", () => {
  const newMember = { terms_agreement_pending: true, phone_verification_pending: true };

  it.each(["/home", "/signup/terms", "/setup/profile", "/setup/phone"])(
    "keeps a new social member without a phone on the phone step (from %s)",
    (path) => {
      // Regression: the phone page used to send them to the terms, which sent
      // them back — an endless redirect.
      expect(landOn(path, newMember)).toBe("/setup/phone");
    },
  );

  it("moves on to the terms once the phone is verified", () => {
    expect(landOn("/setup/phone", { terms_agreement_pending: true, phone_verification_pending: false })).toBe(
      "/signup/terms",
    );
    expect(landOn("/home", { terms_agreement_pending: true, phone_verification_pending: false })).toBe("/signup/terms");
  });

  it("sends an existing account that agreed long ago but has no phone straight to the phone step", () => {
    expect(landOn("/home", { terms_agreement_pending: false, phone_verification_pending: true, nickname: "me" })).toBe(
      "/setup/phone",
    );
  });
});

describe("RequireAuth — onboarding", () => {
  it("sends a member with a profile but no onboarding to onboarding, even on a cold start", () => {
    // Regression: a stored session opened /home directly, skipping onboarding
    // (and with it the attendance check-in, which waits for it).
    expect(landOn("/home", { nickname: "me", onboarding_completed: false })).toBe("/setup/onboarding");
    expect(landOn("/setup/onboarding", { nickname: "me", onboarding_completed: false })).toBe("/setup/onboarding");
  });

  it("lets an onboarded member through", () => {
    expect(landOn("/home", { nickname: "me", onboarding_completed: true })).toBe("/home");
  });

  it("keeps a member with a profile off the first-time profile registration", () => {
    // POST /users/me/profile would overwrite the saved profile and restart
    // onboarding; Back or an old address lands on the next step instead.
    expect(landOn("/setup/profile", { nickname: "me", onboarding_completed: true })).toBe("/home");
    expect(landOn("/setup/profile", { nickname: "me", onboarding_completed: false })).toBe("/setup/onboarding");
    expect(landOn("/setup/profile", { nickname: null })).toBe("/setup/profile");
  });
});

describe("RequireAuth — signed out", () => {
  // Regression: the address was only put in history state, which no sign-in
  // screen read, so a shared friend invitation opened while signed out ended
  // on Home after sign-in.
  it("sends the visitor to welcome and keeps the address to resume after sign-in", () => {
    sessionStorage.clear();
    Object.assign(auth, { status: "signed-out", me: null });
    try {
      render(
        <MemoryRouter initialEntries={["/friend/invite/t1?ref=share"]}>
          <Routes>
            <Route
              path="/friend/invite/:token"
              element={
                <RequireAuth>
                  <Where />
                </RequireAuth>
              }
            />
            <Route path="/welcome" element={<Where />} />
          </Routes>
        </MemoryRouter>,
      );
      expect(screen.getByTestId("where")).toHaveTextContent("/welcome");
      expect(takeReturnPath()).toBe("/friend/invite/t1?ref=share");
      expect(takeReturnPath()).toBeNull();
    } finally {
      auth.status = "signed-in";
    }
  });
});

describe("signing in and out on a screen", () => {
  const at = (path: string) => (
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/login"
          element={
            <RequireGuest>
              <Where />
            </RequireGuest>
          }
        />
        <Route
          path="/profile"
          element={
            <RequireAuth>
              <Where />
            </RequireAuth>
          }
        />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>
  );
  const member = { nickname: "me", onboarding_completed: true };

  it("leaves the way on to the login flow, which knows the link to resume", () => {
    // Regression: this guard's own redirect to /home overtook the flow's
    // navigation, so a link opened while signed out was lost at sign-in.
    localStorage.setItem("hangyul.language.v1", "en");
    Object.assign(auth, { status: "signed-out", me: null });
    const { rerender } = render(at("/login"));
    Object.assign(auth, { status: "signed-in", me: member });
    rerender(at("/login"));
    expect(screen.getByTestId("where")).toHaveTextContent("/login");
  });

  it("sends an already signed-in member Home", () => {
    Object.assign(auth, { status: "signed-in", me: member });
    render(at("/login"));
    expect(screen.getByTestId("where")).toHaveTextContent("/home");
  });

  it("does not remember the screen a member signed out from", () => {
    Object.assign(auth, { status: "signed-in", me: member });
    const { rerender } = render(at("/profile"));
    Object.assign(auth, { status: "signed-out", me: null });
    rerender(at("/profile"));
    expect(screen.getByTestId("where")).toHaveTextContent("/welcome");
    expect(takeReturnPath()).toBeNull();
    auth.status = "signed-in";
  });
});

describe("RequireAuth — launch check without an answer", () => {
  it("shows the connection error with a retry instead of the page or the splash", () => {
    const retryStartup = vi.fn();
    Object.assign(auth, { status: "unreachable", me: null, retryStartup });
    try {
      render(
        <InLanguage language="ko">
          <MemoryRouter initialEntries={["/home"]}>
            <Routes>
              <Route
                path="/home"
                element={
                  <RequireAuth>
                    <Where />
                  </RequireAuth>
                }
              />
            </Routes>
          </MemoryRouter>
        </InLanguage>,
      );
      expect(screen.getByRole("alert")).toHaveTextContent("인터넷 연결을 확인해주세요");
      expect(screen.queryByTestId("where")).not.toBeInTheDocument();
      screen.getByRole("button", { name: "다시 시도" }).click();
      expect(retryStartup).toHaveBeenCalledTimes(1);
    } finally {
      auth.status = "signed-in";
    }
  });
});
