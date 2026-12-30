import { SaveBookmarkButton } from "../SaveBookmarkButton";
import { useTranslation } from "../../i18n";
import { FillSentence } from "./FillSentence";
import { hasBlank } from "../../lib/fillBlank";
import { PronunciationPanel } from "./PronunciationPanel";
import icMic from "../../assets/brand/ic-session-mic.svg";
import icQuestion from "../../assets/brand/ic-question.svg";
import icAlert from "../../assets/brand/ic-24-alert.svg";
import type { SessionConversationCopy } from "../../lib/sessionConversationCopy";
import type { Sentence } from "../../lib/types";
import { ThinkingDots } from "../ui/Spinner";
import type { VoiceStatus } from "../../hooks/useSpeechInput";

/** Whether the current item is bookmarked, and how to flip it. */
type Bookmark = { saved: boolean; onToggle: () => void };

/** The two-step reveal: hint → full answer → gone. `stage` undefined means
 * untouched, so the chip offers a hint. */
type HintControl = {
  stage: "hint" | "answer" | undefined;
  busy: boolean;
  disabled: boolean;
  onReveal: () => void;
};

/** Typing the answer into the blank, and switching between typing and speaking. */
type AnswerInput = {
  keyboard: boolean;
  onToggleKeyboard: () => void;
  typed: string;
  onTyped: (value: string) => void;
  onSubmit: () => void;
  submitting: boolean;
  composingRef: React.MutableRefObject<boolean>;
};

/**
 * Speaking the answer. `status` leaves `recording` on the stop tap itself,
 * and `checking` covers everything after it — the take finishing, then its
 * grading — so the stop button becomes the busy, disabled mic at once.
 */
type VoiceControl = {
  status: VoiceStatus;
  onStart: () => void;
  onStop: () => void;
};

/** The answer as the learner gave it, in the sentence: their words in the
 * blank — never the key's phrase in their place. Without the server's
 * `said` (or a blank), the full sentence — known once the item is graded. */
function solvedSentenceText(sentence: Sentence, said: string | null | undefined): string {
  if (!said || !hasBlank(sentence)) return sentence.korean ?? sentence.display_text ?? "";
  return (sentence.display_text ?? "").split("___").join(said);
}

const compact = (text: string) => text.normalize("NFC").replace(/[\s.,!?…"'“”‘’]/g, "");

/** The item after a correct answer: the blue completed card and a locked mic.
 *
 * The blank holds what the learner said or typed ("해도 될까요?" → 될까요).
 * When that was an accepted variant, the key's phrase is listed under the
 * translation as another way to say it — apart, never in their words' place.
 *
 * The mic stays visible (sharp behind the intermediate sheet, blurred behind
 * the final one) but disabled — an answered item is never evaluated twice. */
export function SolvedSentenceCard({
  sentence,
  bookmark,
  said,
  expected,
}: {
  sentence: Sentence;
  bookmark: Bookmark;
  /** The learner's own words in the blank (the attempt's `said_answer`). */
  said?: string | null;
  /** The key's phrase for the blank. */
  expected?: string | null;
}) {
  const { t } = useTranslation();
  const filled = !!said && hasBlank(sentence);
  const parts = filled ? (sentence.display_text ?? "").split("___") : [];
  const other = filled && !!expected && compact(expected) !== compact(said) ? expected : null;
  return (
    <>
      <div className="sess__card sess__card--conv sess__card--correct">
        <div className="sess__card-top">
          <div className="sess__correct-head">
            <span className="sess__check">
              <span className="badge-check" aria-hidden="true" />
            </span>
            <span>{t("session.correctExclaim")}</span>
          </div>
          <SaveBookmarkButton
            saved={bookmark.saved}
            onToggle={bookmark.onToggle}
            label={t(bookmark.saved ? "sessionConversation.bookmarkUnsave" : "sessionConversation.bookmarkSave")}
          />
        </div>
        <div
          className="sess__sentence sess__sentence--correct"
          role="status"
          aria-label={t("session.correctA11y", {
            korean: solvedSentenceText(sentence, said),
            translation: sentence.translation,
          })}
        >
          {filled
            ? parts.map((part, index) => (
                <span key={index}>
                  {part}
                  {index < parts.length - 1 && <span className="sess__said">{said}</span>}
                </span>
              ))
            : (sentence.korean ?? sentence.display_text)}
        </div>
        <div className="sess__trans">{sentence.translation}</div>
        {other && <p className="sess__other-expr">{t("session.otherExpression", { answer: other })}</p>}
      </div>

      <div className="sess__mic-wrap">
        <button className="sess__mic" disabled aria-label={t("session.alreadyDone")}>
          <img className="sess__mic-ic" src={icMic} alt="" aria-hidden="true" />
        </button>
      </div>
    </>
  );
}

/**
 * The item while it is still being answered — including after a wrong attempt.
 *
 * A wrong answer never advances the session, so no next/complete control
 * appears here: the incorrect header and (in voice mode) the pronunciation
 * panel report the result, and the same input stays available for an immediate
 * retry on the same sentence.
 */
export function AnswerSentenceCard({
  sentence,
  copy,
  incorrect,
  bookmark,
  hint,
  answer,
  voice,
  revealedText,
  pronunciation,
  speechOff = null,
}: {
  sentence: Sentence;
  copy: SessionConversationCopy;
  incorrect: boolean;
  bookmark: Bookmark;
  hint: HintControl;
  answer: AnswerInput;
  voice: VoiceControl;
  /** The server-revealed prefix to show inside the blank, if any. */
  revealedText: string;
  /** Voice-only feedback; null in keyboard mode or after a correct answer. */
  pronunciation: { score: number; message: string } | null;
  /** Set where the server recognizes no speech: a blank is typed, and a
   * sentence that can only be spoken is read aloud and passed. */
  speechOff?: { onSkip: () => void } | null;
}) {
  const { t } = useTranslation();
  const typingIntoBlank = answer.keyboard && hasBlank(sentence);
  return (
    <>
      <div className={`sess__card sess__card--conv ${incorrect ? "sess__card--incorrect" : ""}`}>
        <div className="sess__card-top">
          {incorrect ? (
            <div className="sess__incorrect-head" role="status">
              <span className="sess__warn" aria-hidden="true">
                <img className="badge-warn" src={icAlert} alt="" aria-hidden="true" />
              </span>
              <span>{copy.incorrectStatus}</span>
            </div>
          ) : (
            <p className="sess__instr">{t("session.fillBlank")}</p>
          )}
          <SaveBookmarkButton
            saved={bookmark.saved}
            onToggle={bookmark.onToggle}
            label={bookmark.saved ? copy.bookmarkUnsave : copy.bookmarkSave}
          />
        </div>

        <FillSentence
          sentence={sentence}
          keyboard={typingIntoBlank}
          typed={answer.typed}
          onTyped={answer.onTyped}
          revealed={revealedText}
          onSubmit={answer.onSubmit}
          submitting={answer.submitting}
          composingRef={answer.composingRef}
        />
        {sentence.translation && <div className="sess__trans">{sentence.translation}</div>}

        {/* Non-blank sentences keep the romanization hint line; blanks reveal
            the hint inside the blank itself. */}
        {hint.stage != null && !hasBlank(sentence) && sentence.romanization && (
          <p className="sess__hint">💡 {sentence.romanization}</p>
        )}

        {/* Incorrect state: subtle divider below the sentence, then (voice
            only) the pronunciation feedback panel. */}
        {incorrect && <hr className="sess__divider" />}
        {pronunciation && (
          <PronunciationPanel score={pronunciation.score} message={pronunciation.message} copy={copy} />
        )}

        <div className="sess__card-actions">
          {hint.stage !== "answer" && (
            <button
              className={"sess__chip" + (hint.stage === "hint" ? " sess__chip--answer" : "")}
              onClick={hint.onReveal}
              disabled={hint.busy || hint.disabled}
              aria-busy={hint.busy}
            >
              <span className="sess__chip-q" aria-hidden="true">
                <img src={icQuestion} alt="" />
              </span>
              {hint.stage === "hint" ? copy.answer : copy.hint}
            </button>
          )}
          {!speechOff && (
            <button
              className="sess__chip"
              onClick={answer.onToggleKeyboard}
              aria-pressed={answer.keyboard}
              disabled={!hasBlank(sentence)}
            >
              {/* 2689:26087 — the mode chip is label-only in Figma. */}
              {answer.keyboard ? copy.voiceMode : copy.keyboardMode}
            </button>
          )}
        </div>
      </div>

      {/* Keyboard mode has no separate confirm button: the answer is submitted
          by the keyboard's action key (Enter on a physical keyboard, Go/이동 on
          a mobile keyboard) — see FillSentence's onKeyDown + enterKeyHint. */}
      {speechOff && (
        <div className="sess__speech-off">
          <p role="note">{t(typingIntoBlank ? "features.speechType" : "features.speechRead")}</p>
          {!typingIntoBlank && (
            <button className="sess__next" onClick={speechOff.onSkip}>
              {t("study.cardNext")}
            </button>
          )}
        </div>
      )}
      {!typingIntoBlank && !speechOff && <VoiceMic voice={voice} copy={copy} incorrect={incorrect} />}
    </>
  );
}

/**
 * The mic under the card, through one take: the mic glyph, the stop square
 * while recording, and three pulsing dots while the microphone gets ready and
 * while the take is checked. One button throughout — the disc never moves or
 * resizes, its fill and contents cross-fade — and a status line under it says
 * what is happening, announced politely to screen readers. Busy, it is
 * disabled: a second tap starts nothing.
 */
function VoiceMic({
  voice,
  copy,
  incorrect,
}: {
  voice: VoiceControl;
  copy: SessionConversationCopy;
  incorrect: boolean;
}) {
  const recording = voice.status === "recording";
  const busy = voice.status === "connecting" || voice.status === "checking";
  const status =
    voice.status === "connecting"
      ? copy.micConnecting
      : recording
        ? copy.micListening
        : voice.status === "checking"
          ? copy.micChecking
          : "";
  return (
    <div className="sess__mic-wrap">
      <button
        className={"sess__mic" + (recording ? " is-rec" : busy ? " is-busy" : "")}
        onClick={recording ? voice.onStop : voice.onStart}
        disabled={busy}
        aria-busy={busy || undefined}
        aria-label={recording ? copy.stopRecordA11y : incorrect ? copy.micRetryA11y : copy.recordA11y}
        aria-describedby="sess-mic-status"
      >
        {/* Group 33276 (673:10472) — only the glyph is an asset; the disc and
            its shadows are CSS (see .sess__mic). */}
        <img className="sess__mic-ic" src={icMic} alt="" aria-hidden="true" />
        <span className="sess__mic-stop" aria-hidden="true" />
        <ThinkingDots className="sess__mic-dots" />
      </button>
      <p className="sess__mic-status" id="sess-mic-status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
