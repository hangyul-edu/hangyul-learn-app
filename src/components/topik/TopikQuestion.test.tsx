import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { quizAudio, studyAudio } = vi.hoisted(() => ({
  quizAudio: vi.fn(),
  studyAudio: vi.fn(),
}));
vi.mock("../../api/endpoints", () => ({
  quizApi: { audio: quizAudio },
  studyApi: { audio: studyAudio },
}));

import { TopikQuestion } from "./TopikQuestion";
import { questionKind, canSubmitTopik } from "./question/kind";
import type { AnswerValue } from "../../lib/quizAnswer";
import { countTopikChars } from "../../lib/topikChars";
import { buildTopikSessionCopy } from "../../lib/topikSessionCopy";
import { translate } from "../../i18n";
import { InLanguage } from "../../test/InLanguage";
import type { AnswerFormat, Quiz } from "../../lib/types";

/** Assertions below are written against the Korean design copy. */
const copy = buildTopikSessionCopy((k, v) => translate("ko", k, v));

function makeQuiz(over: Partial<Quiz> & { answer?: Partial<Quiz["answer"]> }): Quiz {
  return {
    quiz_id: "q",
    prompt: "문제",
    level: 3,
    material: { kind: "text", html: null, image_url: null, audio: null },
    ...over,
    answer: {
      format: "single_choice",
      choices: [],
      blanks: [],
      ...(over.answer ?? {}),
    },
  } as Quiz;
}

const READING = makeQuiz({
  question_type: "reading_multiple_choice",
  prompt: "(   )에 들어갈 말로 가장 알맞은 것을 고르십시오.",
  answer: {
    format: "single_choice",
    choices: [
      { key: "1", text: "덕분에" },
      { key: "2", text: "동안" },
      { key: "3", text: "처럼" },
      { key: "4", text: "만큼" },
    ],
    blanks: [],
  },
});

const LISTENING = makeQuiz({
  question_type: "listening_multiple_choice",
  material: { kind: "audio", html: null, image_url: null, audio: null },
  answer: {
    format: "single_choice",
    choices: [
      { key: "1", text: "가" },
      { key: "2", text: "나" },
      { key: "3", text: "다" },
      { key: "4", text: "라" },
    ],
    blanks: [],
  },
});

const FILL = makeQuiz({
  question_type: "writing_fill_blanks",
  material: {
    kind: "text",
    html: "<p>바다가 보이는 방으로 ( ㄱ ). 연락처로 ( ㄴ ).</p>",
    image_url: null,
    audio: null,
  },
  answer: { format: "short_answer", choices: [], blanks: [{ label: "ㄱ" }, { label: "ㄴ" }] },
});

const ESSAY = makeQuiz({
  question_type: "writing_opinion_essay",
  answer: { format: "free_response", choices: [], blanks: [], min_length: 600, max_length: 700 },
});

/** Controlled wrapper so interactions update the rendered value. */
function Harness({ quiz, initial = {} }: { quiz: Quiz; initial?: AnswerValue }) {
  const [value, setValue] = useState<AnswerValue>(initial);
  return (
    <InLanguage language="ko">
      <TopikQuestion quiz={quiz} value={value} onChange={setValue} copy={copy} />
    </InLanguage>
  );
}

describe("questionKind", () => {
  it("uses the server question_type", () => {
    expect(questionKind(READING)).toBe("reading_multiple_choice");
    expect(questionKind(LISTENING)).toBe("listening_multiple_choice");
    expect(questionKind(FILL)).toBe("writing_fill_blanks");
  });

  it("falls back to deriving from the answer/material dimensions", () => {
    const noType = makeQuiz({
      material: { kind: "audio", html: null, image_url: null, audio: null },
      answer: { format: "single_choice", choices: [{ key: "1", text: "a" }], blanks: [] },
    });
    expect(questionKind(noType)).toBe("listening_multiple_choice");
  });

  it("returns unsupported for an unknown shape", () => {
    const weird = makeQuiz({
      question_type: "future_type" as Quiz["question_type"],
      answer: { format: "mystery" as AnswerFormat, choices: [], blanks: [] },
    });
    expect(questionKind(weird)).toBe("unsupported");
  });
});

describe("canSubmitTopik", () => {
  it("multiple choice needs exactly one selection", () => {
    expect(canSubmitTopik(READING, {})).toBe(false);
    expect(canSubmitTopik(READING, { choiceKey: "1" })).toBe(true);
  });

  it("fill-blanks needs every blank filled", () => {
    expect(canSubmitTopik(FILL, { blanks: ["답", ""] })).toBe(false);
    expect(canSubmitTopik(FILL, { blanks: ["답", "답"] })).toBe(true);
    expect(canSubmitTopik(FILL, { blanks: ["답", "   "] })).toBe(false);
  });

  it("writing must be within [min, max]", () => {
    expect(canSubmitTopik(ESSAY, { text: "가".repeat(599) })).toBe(false);
    expect(canSubmitTopik(ESSAY, { text: "가".repeat(600) })).toBe(true);
    expect(canSubmitTopik(ESSAY, { text: "가".repeat(700) })).toBe(true);
    expect(canSubmitTopik(ESSAY, { text: "가".repeat(701) })).toBe(false);
  });
});

describe("TopikQuestion rendering", () => {
  it("renders reading options as a radio group with the instruction", () => {
    render(<Harness quiz={READING} />);
    expect(screen.getByText(/가장 알맞은 것을 고르십시오/)).toBeInTheDocument();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(4);
    expect(screen.getByText("덕분에")).toBeInTheDocument();
  });

  it("selects exactly one option and reflects it in aria-checked", async () => {
    render(<Harness quiz={READING} />);
    const radios = screen.getAllByRole("radio");
    await userEvent.click(radios[0]);
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    await userEvent.click(radios[2]);
    expect(radios[0]).toHaveAttribute("aria-checked", "false");
    expect(radios[2]).toHaveAttribute("aria-checked", "true");
  });

  it("renders one editable input per blank, both independently editable", async () => {
    render(<Harness quiz={FILL} />);
    const inputs = screen.getAllByRole("textbox");
    expect(inputs).toHaveLength(2);
    await userEvent.type(inputs[0], "바꿔");
    await userEvent.type(inputs[1], "알려");
    expect(inputs[0]).toHaveValue("바꿔");
    expect(inputs[1]).toHaveValue("알려");
  });

  it("shows no result look while the answer is being judged", () => {
    const question = (quiz: Quiz, value: AnswerValue, pending: boolean) => (
      <InLanguage language="ko">
        <TopikQuestion quiz={quiz} value={value} onChange={() => {}} copy={copy} disabled pending={pending} />
      </InLanguage>
    );
    const blanks: AnswerValue = { blanks: ["바꿔", "알려"] };

    const { container, rerender } = render(question(FILL, blanks, true));
    expect(container.querySelector(".is-correct")).toBeNull();
    rerender(question(FILL, blanks, false));
    expect(container.querySelector(".is-correct")).not.toBeNull();

    rerender(question(ESSAY, {}, true));
    expect(container.querySelector(".is-done")).toBeNull();
    rerender(question(ESSAY, {}, false));
    expect(container.querySelector(".is-done")).not.toBeNull();
  });

  it("points the field at the counter only when the question has one", () => {
    render(<Harness quiz={{ ...ESSAY, answer: { ...ESSAY.answer, max_length: null } }} />);
    expect(screen.getByRole("textbox")).not.toHaveAttribute("aria-describedby");
  });

  it("renders a writing textarea with a live character counter", async () => {
    render(<Harness quiz={ESSAY} />);
    expect(screen.getByText("0/700")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox"), "안녕하세요");
    expect(screen.getByText("5/700")).toBeInTheDocument();
  });

  it("renders the listening audio player with a play control", () => {
    render(<Harness quiz={LISTENING} />);
    expect(screen.getByRole("button", { name: copy.audioPlay })).toBeInTheDocument();
    expect(screen.getByText("Track 1")).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(4);
  });

  it("shows the clip's length before it is first played", () => {
    render(<Harness quiz={{ ...LISTENING, material: { ...LISTENING.material, audio: { duration_ms: 83_000 } } }} />);
    expect(screen.getByText("0:00 / 1:23")).toBeInTheDocument();
    expect(quizAudio).not.toHaveBeenCalled();
  });

  describe("listening audio", () => {
    afterEach(() => {
      vi.restoreAllMocks();
      quizAudio.mockReset();
      studyAudio.mockReset();
    });

    function stubPlayback() {
      vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
      vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
    }

    it("a catalogue question fetches its signed URL by question id", async () => {
      stubPlayback();
      quizAudio.mockResolvedValue({ url: "http://x/a.mp3", duration_ms: 20000 });
      render(<Harness quiz={{ ...LISTENING, quiz_id: "quz_1" }} />);
      await userEvent.click(screen.getByRole("button", { name: copy.audioPlay }));
      await waitFor(() => expect(quizAudio).toHaveBeenCalledWith("quz_1"));
      expect(studyAudio).not.toHaveBeenCalled();
    });

    it("a session activity plays through the session, never by a question id", async () => {
      stubPlayback();
      const blob = new Blob(["ID3"], { type: "audio/mpeg" });
      studyAudio.mockResolvedValue(blob);
      const createObjectURL = vi.fn(() => "blob:passage");
      const revokeObjectURL = vi.fn();
      Object.assign(URL, { createObjectURL, revokeObjectURL });
      // An adapted session item: its quiz_id is the activity id (see studySession.ts).
      const activity = { ...LISTENING, quiz_id: "act_1", activity_id: "act_1", session_id: "ss_1", reveal: null };
      const { unmount } = render(<Harness quiz={activity} />);
      await userEvent.click(screen.getByRole("button", { name: copy.audioPlay }));
      await waitFor(() => expect(studyAudio).toHaveBeenCalledWith("ss_1", "act_1"));
      expect(quizAudio).not.toHaveBeenCalled();
      expect(createObjectURL).toHaveBeenCalledWith(blob);
      unmount();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:passage");
    });

    it("the next question plays its own clip, and the last one stops", async () => {
      stubPlayback();
      quizAudio.mockResolvedValue({ url: "http://x/a.mp3" });
      const first = { ...LISTENING, quiz_id: "quz_1" };
      const { rerender } = render(<Harness quiz={first} />);
      await userEvent.click(screen.getByRole("button", { name: copy.audioPlay }));
      await screen.findByRole("button", { name: copy.audioPause });

      rerender(<Harness quiz={{ ...LISTENING, quiz_id: "quz_2" }} />);
      expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
      await userEvent.click(screen.getByRole("button", { name: copy.audioPlay }));
      await waitFor(() => expect(quizAudio).toHaveBeenCalledWith("quz_2"));
    });

    it("leaving while the clip loads plays nothing", async () => {
      stubPlayback();
      let loaded: (value: { url: string }) => void = () => {};
      quizAudio.mockReturnValue(new Promise((resolve) => (loaded = resolve)));
      const { unmount } = render(<Harness quiz={{ ...LISTENING, quiz_id: "quz_1" }} />);
      await userEvent.click(screen.getByRole("button", { name: copy.audioPlay }));
      unmount();
      await act(async () => loaded({ url: "http://x/a.mp3" }));
      expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    });

    it("retrying after a failed clip fetches it again", async () => {
      const elements: HTMLMediaElement[] = [];
      vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (this: HTMLMediaElement) {
        elements.push(this);
      });
      vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
      quizAudio.mockResolvedValue({ url: "http://x/a.mp3" });
      render(<Harness quiz={{ ...LISTENING, quiz_id: "quz_1" }} />);
      await userEvent.click(screen.getByRole("button", { name: copy.audioPlay }));
      await screen.findByRole("button", { name: copy.audioPause });

      act(() => elements[0].dispatchEvent(new Event("error")));
      expect(screen.getByText(copy.audioError)).toBeInTheDocument();

      await userEvent.click(screen.getByRole("button", { name: copy.audioPlay }));
      await screen.findByRole("button", { name: copy.audioPause });
      expect(quizAudio).toHaveBeenCalledTimes(2);
      expect(elements[1]).not.toBe(elements[0]);
    });
  });

  it("shows a safe unsupported state for an unknown type", () => {
    const weird = makeQuiz({
      question_type: "future_type" as Quiz["question_type"],
      answer: { format: "mystery" as AnswerFormat, choices: [], blanks: [] },
    });
    render(<Harness quiz={weird} />);
    expect(screen.getByRole("alert")).toHaveTextContent(copy.unsupported);
  });
});

describe("countTopikChars", () => {
  it("counts Korean, spaces, punctuation and newlines as one each", () => {
    expect(countTopikChars("안녕 하세요!")).toBe(7);
    expect(countTopikChars("a\r\nb")).toBe(3); // CRLF normalized to one \n
  });
});
