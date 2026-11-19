import { describe, expect, it } from "vitest";
import { practiceQuizCorrect } from "./studySession";
import type { Quiz, StudyReveal } from "./types";

function quiz(format: Quiz["answer"]["format"], labels: string[] = []): Quiz {
  return {
    answer: {
      format,
      choices: [],
      blanks: labels.map((label) => ({ label })),
      min_length: null,
      max_length: null,
      scoring_criteria: [],
      max_score: null,
    },
  } as unknown as Quiz;
}

const reveal = (answer_key: StudyReveal["answer_key"]): StudyReveal => ({ answer_key, explanations: [] });

describe("practiceQuizCorrect — a closed activity answered again", () => {
  it("checks a choice against the revealed key", () => {
    const r = reveal({ correct_answer: "3" });
    expect(practiceQuizCorrect(quiz("single_choice"), { choiceKey: "3" }, r)).toBe(true);
    expect(practiceQuizCorrect(quiz("single_choice"), { choiceKey: "2" }, r)).toBe(false);
  });

  it("checks typed blanks by label, the way the server compares them", () => {
    const r = reveal({
      blanks: [
        { label: "ㄱ", answer: "가요" },
        { label: "ㄴ", answer: "와요" },
      ],
    });
    expect(practiceQuizCorrect(quiz("short_answer", ["ㄱ", "ㄴ"]), { blanks: [" 가요.", "와요"] }, r)).toBe(true);
    expect(practiceQuizCorrect(quiz("short_answer", ["ㄱ", "ㄴ"]), { blanks: ["와요", "가요"] }, r)).toBe(false);
  });

  it("checks a single unlabelled blank", () => {
    const r = reveal({ blanks: [{ label: "", answer: "학교" }] });
    expect(practiceQuizCorrect(quiz("short_answer", [""]), { blanks: ["학교"] }, r)).toBe(true);
    expect(practiceQuizCorrect(quiz("short_answer", [""]), { blanks: ["회사"] }, r)).toBe(false);
  });
});
