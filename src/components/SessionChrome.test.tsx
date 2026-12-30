import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { ALL_FEATURES, FeaturesContext } from "../hooks/features";
import { SessionChrome } from "./SessionChrome";
import { InLanguage } from "../test/InLanguage";

function renderChrome(minimal: boolean, ai_chat = true) {
  return render(
    <InLanguage language="ko">
      <FeaturesContext.Provider value={{ ...ALL_FEATURES, ai_chat }}>
        <MemoryRouter>
          <SessionChrome
            title="저장한 문제"
            heading="목표 하루 학습 문제"
            panel={<div>AI PANEL</div>}
            progress={0.5}
            total={5}
            correct={2}
            askContext={null}
            minimal={minimal}
          >
            <div>CARD</div>
          </SessionChrome>
        </MemoryRouter>
      </FeaturesContext.Provider>
    </InLanguage>,
  );
}

describe("SessionChrome — review (minimal) mode", () => {
  it("normal mode renders the progress bar, counter, and AI panel", () => {
    renderChrome(false);
    expect(screen.getByRole("progressbar")).toBeInTheDocument();
    expect(screen.getByText("2/5")).toBeInTheDocument();
    expect(screen.getByText("AI PANEL")).toBeInTheDocument();
  });

  it("minimal mode hides the progress bar, counter, and AI panel but keeps title + content", () => {
    renderChrome(true);
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
    expect(screen.queryByText("2/5")).not.toBeInTheDocument();
    expect(screen.queryByText("목표 하루 학습 문제")).not.toBeInTheDocument();
    expect(screen.queryByText("AI PANEL")).not.toBeInTheDocument();
    expect(screen.getByText("저장한 문제")).toBeInTheDocument();
    expect(screen.getByText("CARD")).toBeInTheDocument();
  });
});

describe("SessionChrome — the AI tutor", () => {
  it("offers the mascot only while the server has an AI to answer", () => {
    const view = renderChrome(false);
    expect(view.container.querySelector(".sess__mascot-wrap")).not.toBeNull();
    view.unmount();
    expect(renderChrome(false, false).container.querySelector(".sess__mascot-wrap")).toBeNull();
    expect(screen.getByText("CARD")).toBeInTheDocument();
  });
});
