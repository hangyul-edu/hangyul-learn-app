import { describe, expect, it } from "vitest";
import { quizAttemptBody } from "./quizAnswer";
import type { Quiz } from "./types";

const quiz = (format: Quiz["answer"]["format"], labels: string[] = []) =>
  ({
    quiz_id: "quz_1",
    answer: { format, choices: [], blanks: labels.map((label) => ({ label })) },
  }) as unknown as Quiz;

describe("quizAttemptBody", () => {
  // POST /quizzes/{id}/attempts requires `label` on every blank_answers entry
  // (it grades by marker); without it every short answer came back 422.
  it("labels each short-answer blank with its marker", () => {
    expect(quizAttemptBody(quiz("short_answer", ["ㄱ", "ㄴ"]), { blanks: [" 공원에서 ", "아침"] })).toEqual({
      blank_answers: [
        { label: "ㄱ", text: "공원에서" },
        { label: "ㄴ", text: "아침" },
      ],
    });
  });

  it("sends an empty entry for a blank left empty, keeping labels aligned", () => {
    expect(
      quizAttemptBody(quiz("short_answer", ["ㄱ", "ㄴ"]), { blanks: [undefined, "아침"] as unknown as string[] }),
    ).toEqual({
      blank_answers: [
        { label: "ㄱ", text: "" },
        { label: "ㄴ", text: "아침" },
      ],
    });
  });

  it("uses the empty marker when the question lists no blanks", () => {
    expect(quizAttemptBody(quiz("short_answer"), { blanks: ["답"] })).toEqual({
      blank_answers: [{ label: "", text: "답" }],
    });
  });

  it("leaves choice and free-response bodies as they were", () => {
    expect(quizAttemptBody(quiz("single_choice"), { choiceKey: "2" })).toEqual({ answer: "2" });
    expect(quizAttemptBody(quiz("free_response"), { text: " 글 " })).toEqual({ answer: "글" });
  });
});
