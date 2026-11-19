import type { Quiz } from "./types";

/** A learner's answer to one quiz, in whichever shape its format takes. */
export interface AnswerValue {
  choiceKey?: string;
  blanks?: string[];
  text?: string;
}

export function isAnswered(quiz: Quiz, v: AnswerValue): boolean {
  const f = quiz.answer.format;
  if (f === "single_choice") return !!v.choiceKey;
  if (f === "short_answer") return (v.blanks ?? []).some((b) => b.trim().length > 0);
  return (v.text ?? "").trim().length > 0;
}

/** Body for POST /quizzes/{id}/attempts. */
export function quizAttemptBody(quiz: Quiz, v: AnswerValue): Record<string, unknown> {
  const f = quiz.answer.format;
  if (f === "single_choice") return { answer: v.choiceKey };
  if (f === "short_answer") {
    // The server grades each blank by its marker (ㄱ/ㄴ, or "" for a single
    // unlabelled blank) and rejects an entry without one (422).
    const labels = quiz.answer.blanks.length ? quiz.answer.blanks.map((b) => b.label) : [""];
    return { blank_answers: labels.map((label, i) => ({ label, text: (v.blanks?.[i] ?? "").trim() })) };
  }
  return { answer: (v.text ?? "").trim() };
}
