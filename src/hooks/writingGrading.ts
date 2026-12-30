import { useState } from "react";
import { ApiError } from "../lib/http";
import type { Quiz } from "../lib/types";
import { useFeatures } from "./features";

/** Scored against criteria by a model, not checked against an answer key. */
function needsGrader(quiz: Quiz): boolean {
  const { format, scoring_criteria } = quiz.answer;
  return format === "free_response" || (format === "short_answer" && !!scoring_criteria?.length);
}

/**
 * Whether a writing answer cannot be scored right now: the server has no
 * grader, or just refused this question for that (nothing was recorded). The
 * screen then keeps the text as typed and offers the way on instead of a
 * submit that can only fail.
 */
export function useWritingGrading(quiz: Quiz | null | undefined) {
  const { writing_grading } = useFeatures();
  const [refused, setRefused] = useState<string | null>(null);
  return {
    ungraded: !!quiz && (refused === quiz.quiz_id || (!writing_grading && needsGrader(quiz))),
    /** Told of every failed submission. */
    onError: (e: unknown) => {
      if (quiz && e instanceof ApiError && e.code === "llm.not_configured") setRefused(quiz.quiz_id);
    },
  };
}
