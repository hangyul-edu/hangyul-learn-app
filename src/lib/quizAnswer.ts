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
  if (f === "short_answer") return { blank_answers: (v.blanks ?? []).map((t) => ({ text: t.trim() })) };
  return { answer: (v.text ?? "").trim() };
}
