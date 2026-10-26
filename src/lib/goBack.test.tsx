/**
 * Back buttons on a screen opened straight from its URL.
 *
 * These run on the browser router, as the app does, so `history.state.idx` is
 * the real one. Each test starts the way a typed URL, a bookmark or a push
 * does: on an entry with no router state, so the router numbers it 0.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createBrowserRouter,
  createMemoryRouter,
  useLocation,
  useNavigate,
  type RouteObject,
} from "react-router-dom";
import { DetailHeader } from "../components/DetailHeader";
import { Screen } from "../components/layout/Screen";
import { useExitSession } from "../hooks/studySessionFlow";
import { useBack } from "./goBack";
import { InLanguage } from "../test/InLanguage";
import { useSavedReturn, type SavedOrigin } from "./savedReturn";
import { settingsOrigin, useSettingsBack } from "./settingsNav";

function Where() {
  const { pathname } = useLocation();
  return <div data-testid="where">{pathname}</div>;
}

function Opener({ to }: { to: string }) {
  const nav = useNavigate();
  return <button onClick={() => nav(to)}>open {to}</button>;
}

function ExitSession() {
  const exit = useExitSession("conversation", () => undefined);
  return <button onClick={() => void exit({ study: null, attempted: false, startedAt: Date.now() })}>exit</button>;
}

function Review() {
  const back = useSavedReturn("sentence");
  return <button onClick={back}>leave review</button>;
}

function TrackSettings() {
  const back = useSettingsBack("/recommend/settings");
  return <button onClick={back}>leave settings</button>;
}

function Custom() {
  const back = useBack();
  return <button onClick={() => back("/league")}>custom back</button>;
}

const routes: RouteObject[] = [
  { path: "/home", element: <Where /> },
  { path: "/league", element: <Where /> },
  { path: "/saved", element: <Where /> },
  { path: "/recommend/settings", element: <Where /> },
  { path: "/recommend/settings/:category", element: <TrackSettings /> },
  { path: "/review/sentence/:id", element: <Review /> },
  {
    path: "/session/conversation",
    element: (
      <>
        <ExitSession />
        <Opener to="/notifications" />
      </>
    ),
  },
  { path: "/notifications", element: <DetailHeader title="알림" /> },
  { path: "/streak", element: <Screen back>streak</Screen> },
  { path: "/custom", element: <Custom /> },
];

let unmount: () => void = () => undefined;

/** Open `url` cold — a fresh entry with no router state — and mount the app's router on it. */
function openDirectly(url: string, state: unknown = null) {
  window.history.replaceState(state, "", url);
  const router = createBrowserRouter(routes);
  const qc = new QueryClient();
  const view = render(
    <QueryClientProvider client={qc}>
      <InLanguage language="ko">
        <RouterProvider router={router} />
      </InLanguage>
    </QueryClientProvider>,
  );
  unmount = () => {
    view.unmount();
    router.dispose();
  };
}

beforeEach(() => window.history.replaceState(null, "", "/"));
afterEach(() => unmount());

describe("back on a screen opened directly", () => {
  it("leaves a study session for home", async () => {
    openDirectly("/session/conversation");
    await userEvent.click(screen.getByRole("button", { name: "exit" }));
    expect((await screen.findByTestId("where")).textContent).toBe("/home");
  });

  it("leaves a detail page's header back for home", async () => {
    openDirectly("/notifications");
    await userEvent.click(screen.getByRole("button", { name: /뒤로|back/i }));
    expect((await screen.findByTestId("where")).textContent).toBe("/home");
  });

  it("leaves a generic top bar's back for home", async () => {
    openDirectly("/streak");
    await userEvent.click(screen.getByRole("button", { name: /뒤로|back/i }));
    expect((await screen.findByTestId("where")).textContent).toBe("/home");
  });

  it("uses the screen's own fallback when it names one", async () => {
    openDirectly("/custom");
    await userEvent.click(screen.getByRole("button", { name: "custom back" }));
    expect((await screen.findByTestId("where")).textContent).toBe("/league");
  });

  it("replaces the screen it leaves, so back from home does not return to it", async () => {
    openDirectly("/session/conversation");
    await userEvent.click(screen.getByRole("button", { name: "exit" }));
    await screen.findByTestId("where");
    expect(window.history.state?.idx).toBe(0);
  });

  it("still falls back after a redirect replaced the first entry", async () => {
    // `/` → `/home` replaces entry 0: the location gets a fresh key, but there
    // is still nothing of the app's behind it.
    openDirectly("/notifications", { usr: null, key: "redirected", idx: 0 });
    await userEvent.click(screen.getByRole("button", { name: /뒤로|back/i }));
    expect((await screen.findByTestId("where")).textContent).toBe("/home");
  });

  it("leaves a review whose origin outlived its history for the saved list", async () => {
    const origin: SavedOrigin = { savedKey: "k", tab: "sentence", source: "wrong" };
    openDirectly("/review/sentence/s1", { usr: origin, key: "restored", idx: 0 });
    await userEvent.click(screen.getByRole("button", { name: "leave review" }));
    expect((await screen.findByTestId("where")).textContent).toBe("/saved");
  });

  it("leaves a settings page whose origin outlived its history for its parent", async () => {
    openDirectly("/recommend/settings/conversation", {
      usr: settingsOrigin("/recommend/settings"),
      key: "restored",
      idx: 0,
    });
    await userEvent.click(screen.getByRole("button", { name: "leave settings" }));
    expect((await screen.findByTestId("where")).textContent).toBe("/recommend/settings");
  });
});

describe("back with an in-app screen behind", () => {
  it("returns to that screen", async () => {
    openDirectly("/session/conversation");
    await userEvent.click(screen.getByRole("button", { name: "open /notifications" }));
    await userEvent.click(await screen.findByRole("button", { name: /뒤로|back/i }));
    expect(await screen.findByRole("button", { name: "exit" })).toBeInTheDocument();
    expect(window.history.state?.idx).toBe(0);
  });
});

describe("on the memory router", () => {
  function mount(entries: string[]) {
    const router = createMemoryRouter(routes, { initialEntries: entries, initialIndex: entries.length - 1 });
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <InLanguage language="ko">
          <RouterProvider router={router} />
        </InLanguage>
      </QueryClientProvider>,
    );
    unmount = () => view.unmount();
  }

  it("falls back on the first entry", async () => {
    mount(["/notifications"]);
    await userEvent.click(screen.getByRole("button", { name: /뒤로|back/i }));
    expect((await screen.findByTestId("where")).textContent).toBe("/home");
  });

  it("pops to the entry behind", async () => {
    mount(["/league", "/notifications"]);
    await userEvent.click(screen.getByRole("button", { name: /뒤로|back/i }));
    expect((await screen.findByTestId("where")).textContent).toBe("/league");
  });
});
