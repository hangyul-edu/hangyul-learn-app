import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../api/endpoints", () => ({
  quizApi: { audio: vi.fn(async () => ({ url: "https://cdn.example/clip.mp3", duration_ms: 3000 })) },
}));

import { quizApi } from "../api/endpoints";
import { InLanguage } from "../test/InLanguage";
import { QuestionView } from "./QuestionView";
import type { Quiz } from "../lib/types";

const listening = {
  quiz_id: "q_listen",
  prompt: "무엇을 들었어요?",
  material: { kind: "audio", html: null, image_url: null, audio: { duration_ms: 3000 } },
  answer: { format: "single_choice", choices: [{ key: "a", text: "사과" }], blanks: [] },
} as unknown as Quiz;

describe("QuestionView listening material", () => {
  it("fetches the signed clip URL on demand, since the payload carries none", async () => {
    // The question payload's audio is { duration_ms } only (QuizAudioMeta).
    render(
      <InLanguage language="ko">
        <QuestionView quiz={listening} value={{}} onChange={() => {}} />
      </InLanguage>,
    );

    await userEvent.click(screen.getByRole("button", { name: "듣기 재생" }));

    expect(quizApi.audio).toHaveBeenCalledWith("q_listen");
    const audio = document.querySelector("audio");
    expect(audio).toHaveAttribute("src", "https://cdn.example/clip.mp3");
  });
});

describe("QuestionView reading material", () => {
  it("renders the passage without script-capable markup", () => {
    const reading = {
      ...listening,
      material: { kind: "text", html: '<p>지문<img src=x onerror="alert(1)"></p>', image_url: null, audio: null },
    } as unknown as Quiz;
    const { container } = render(
      <InLanguage language="ko">
        <QuestionView quiz={reading} value={{}} onChange={() => {}} />
      </InLanguage>,
    );

    expect(screen.getByText("지문")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
    expect(container.innerHTML).not.toContain("onerror");
  });
});
