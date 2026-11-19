import { ApiError } from "./http";
import type { AnswerValue } from "./quizAnswer";
import type {
  Quiz,
  QuizAttemptResult,
  Sentence,
  SpeechAttempt,
  StudyActivity,
  StudyAttemptResult,
  StudyReveal,
  StudySession,
} from "./types";

/**
 * Adapters between adaptive study sessions (/study-sessions) and the shapes the
 * existing session screens already render. The screens keep their UI; only the
 * item source and the grading call change. An adapted item carries its
 * `activity_id` and `session_id` (and the session's reveal once allowed) so the
 * screen can tell a session activity from a legacy recommendation item.
 *
 * The session never names the catalogue question or sentence behind an
 * activity — its id would open the answer (`/quizzes/{id}/attempts`,
 * `/sentences/{id}`) — so an adapted item's `quiz_id` / `sentence_id` is the
 * activity id: it keys the screens' per-item maps, and bookmarks and audio go
 * through the session (`studyApi.bookmark`, `studyApi.audio`).
 */
type StudyItem = { activity_id: string; session_id: string; reveal: StudyReveal | null };
export type StudySentence = Sentence & StudyItem;
export type StudyQuiz = Quiz & StudyItem;

const OPEN = new Set(["pending", "presented", "attempted"]);

export function isStudyItem<T extends object>(item: T | null | undefined): item is T & StudyItem {
  return !!item && "activity_id" in item;
}

/** Still answerable on the server (graded attempts are accepted). */
export function isOpenActivity(a: StudyActivity): boolean {
  return OPEN.has(a.status);
}

/** An attempt's `activity_status` that takes no more graded answers. */
export function isClosedStatus(status: string): boolean {
  return !OPEN.has(status);
}

/** The language session explanations are written in: Korean, else English. */
export function explanationLanguage(language: string): "ko" | "en" {
  return language === "ko" ? "ko" : "en";
}

/** A server message sent in both languages, in the app's. */
export function localizedMessage(message: { ko: string; en: string }, language: string): string {
  return language === "ko" ? message.ko : message.en;
}

/** Activities shown to the learner: the current plan minus withdrawn and replaced items. */
export function visibleActivities(s: StudySession): StudyActivity[] {
  return [...s.activities]
    .filter((a) => a.status !== "withdrawn" && a.status !== "replaced")
    .sort((x, y) => x.position - y.position);
}

export function answeredCorrectly(a: StudyActivity): boolean {
  return a.attempts.some((t) => t.correct === true);
}

/** The screens' bookmark map, from the server's flag on each activity. */
export function bookmarkedActivities(acts: StudyActivity[]): Record<string, boolean> {
  return Object.fromEntries(acts.map((a) => [a.activity_id, a.bookmarked]));
}

export function activityToSentence(a: StudyActivity, s: StudySession): StudySentence {
  const c = a.content as {
    display_text?: string;
    translation?: string;
    translation_language?: string;
    romanization?: string | null;
    blanks?: { index: number }[];
  };
  return {
    activity_id: a.activity_id,
    session_id: s.session_id,
    reveal: a.reveal,
    sentence_id: a.activity_id,
    bookmarked: a.bookmarked,
    // The full sentence is part of the answer: known only after the reveal.
    korean: revealedKorean(a.reveal) ?? c.display_text ?? "",
    display_text: c.display_text ?? null,
    blanks: (c.blanks ?? []).map((b) => ({
      index: b.index,
      blank_id: `${a.activity_id}:${b.index}`,
      revealed_text: "",
    })),
    translation: c.translation ?? "",
    romanization: c.romanization ?? null,
  };
}

export function activityToQuiz(a: StudyActivity, s: StudySession): StudyQuiz {
  const c = a.content as {
    answer_format?: Quiz["answer"]["format"];
    material_kind?: string;
    topik_section?: string | null;
    topik_question_type?: string | null;
    prompt?: string;
    prompt_translation?: string | null;
    content_html?: string | null;
    image_url?: string | null;
    choices?: string[];
    choice_keys?: string[];
    blanks?: { label: string }[];
    answer_max_length?: number | null;
    answer_min_length?: number | null;
    scoring_criteria?: string[];
    max_score?: number | null;
  };
  const keys = c.choice_keys ?? [];
  return {
    activity_id: a.activity_id,
    session_id: s.session_id,
    reveal: a.reveal,
    quiz_id: a.activity_id,
    bookmarked: a.bookmarked,
    prompt: c.prompt ?? "",
    prompt_translation: c.prompt_translation ?? null,
    level: s.learner_band,
    material: {
      kind: c.material_kind ?? "text",
      html: c.content_html ?? null,
      image_url: c.image_url ?? null,
      audio: null,
    },
    answer: {
      format: c.answer_format ?? "single_choice",
      choices: (c.choices ?? []).map((text, i) => ({ key: keys[i] ?? String(i + 1), text })),
      blanks: c.blanks ?? [],
      min_length: c.answer_min_length ?? null,
      max_length: c.answer_max_length ?? null,
      scoring_criteria: c.scoring_criteria ?? [],
      max_score: c.max_score ?? null,
    },
    topik_section: c.topik_section ?? null,
    topik_question_type: c.topik_question_type ?? null,
  };
}

export function revealedKorean(reveal: StudyReveal | null | undefined): string | null {
  const k = reveal?.answer_key?.korean;
  return typeof k === "string" && k ? k : null;
}

/** The blank's answer text (joined when a sentence has several blanks). */
export function revealedBlankAnswer(reveal: StudyReveal | null | undefined): string {
  return (reveal?.answer_key?.blanks ?? [])
    .map((b) => (b.answer ?? "").trim())
    .filter(Boolean)
    .join(" ");
}

export function revealedChoiceKey(reveal: StudyReveal | null | undefined): string | null {
  const k = reveal?.answer_key?.correct_answer;
  return k == null ? null : String(k);
}

function norm(text: string): string {
  return text
    .normalize("NFC")
    .replace(/[\s.,!?·'"“”‘’~…-]/g, "")
    .toLowerCase();
}

/**
 * Practice re-answer of an activity the server has already closed (다시 시작,
 * or after the attempts ran out and the answer was shown). Nothing is recorded
 * or credited, so it is checked here against the revealed key: the blank's
 * phrase or an accepted variant — alone, or completing the whole sentence —
 * ignoring spacing and punctuation. Returns the learner's own words in the
 * blank (what the solved card shows), or null when it is not an answer.
 */
export function practiceSaid(reveal: StudyReveal | null, typed: string): string | null {
  if (!reveal) return null;
  const answer = revealedBlankAnswer(reveal);
  const blanks = reveal.answer_key?.blanks ?? [];
  const variants = blanks.length === 1 ? (blanks[0].variants ?? []).map((v) => v.trim()).filter(Boolean) : [];
  const full = revealedKorean(reveal) ?? "";
  const t = norm(typed);
  if (!t || !answer) return null;
  for (const phrase of [answer, ...variants]) {
    if (t === norm(phrase)) return typed.trim().replace(/^[\s.,!?…"'“”‘’]+|[\s.,!?…"'“”‘’]+$/g, "");
    if (full && full.includes(answer) && t === norm(full.replace(answer, phrase))) return phrase;
  }
  return null;
}

/** The server's typed-answer comparison form (`normalize_typed_answer`): NFC,
 *  edge punctuation and spaces stripped, whitespace runs collapsed, case-folded. */
function typedForm(text: string): string {
  return text
    .normalize("NFC")
    .replace(/^[\s.?!…"'“”‘’()[\]{},、。！？·:;~\\]+|[\s.?!…"'“”‘’()[\]{},、。！？·:;~\\]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Practice re-answer of a closed TOPIK activity, checked against the revealed
 * key (nothing is recorded): the chosen option, or every typed blank —
 * matched by its label, as the server grades it.
 */
export function practiceQuizCorrect(quiz: Quiz, v: AnswerValue, reveal: StudyReveal | null | undefined): boolean {
  if (quiz.answer.format === "single_choice") return !!v.choiceKey && v.choiceKey === revealedChoiceKey(reveal);
  if (quiz.answer.format !== "short_answer") return false;
  const keyBlanks = reveal?.answer_key?.blanks ?? [];
  if (keyBlanks.length === 0) return false;
  const labels = quiz.answer.blanks.length ? quiz.answer.blanks.map((b) => b.label) : [""];
  const typed = new Map(labels.map((label, i) => [label, v.blanks?.[i] ?? ""]));
  return keyBlanks.every((b, i) => {
    const mine = typed.get(b.label ?? "") ?? (keyBlanks.length === 1 ? (v.blanks?.[0] ?? "") : (v.blanks?.[i] ?? ""));
    return b.answer != null && typedForm(mine) === typedForm(b.answer);
  });
}

/** Map a session attempt onto the conversation screen's feedback shape. */
export function studyToSpeech(res: StudyAttemptResult, activityId: string, typed: string): SpeechAttempt {
  return {
    attempt_id: `${activityId}:${res.attempt_no}`,
    correct: !!res.correct,
    transcription: res.transcription ?? typed,
    pronunciation_score: res.correct ? 100 : 0,
    feedback_code: res.correct ? "correct" : "missed_words",
    points_earned: res.points_earned,
    // The learner's words fill the solved blank; the key's phrase is listed apart.
    said_answer: res.correct ? (res.said_answer ?? null) : null,
    expected_answer: revealedBlankAnswer(res.reveal) || null,
    daily_progress: res.daily_progress
      ? {
          track_id: res.daily_progress.track_id,
          target: res.daily_progress.target,
          current: res.daily_progress.current,
          achieved: res.daily_progress.achieved,
        }
      : null,
  };
}

/** Map a session attempt onto the TOPIK screen's result shape. */
export function studyToQuizResult(res: StudyAttemptResult, activityId: string): QuizAttemptResult {
  return {
    attempt_id: `${activityId}:${res.attempt_no}`,
    correct: res.correct,
    points_earned: res.points_earned,
    completed_now: res.completed_now,
    daily_progress: res.daily_progress,
  };
}

/** True when the error is the API's `code` (e.g. `session.no_eligible_content`). */
export function isApiCode(e: unknown, code: string): boolean {
  return e instanceof ApiError && e.code === code;
}
