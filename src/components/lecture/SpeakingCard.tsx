import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "../../i18n";
import { sentenceApi } from "../../api/endpoints";
import { useFeatures } from "../../hooks/features";
import { useToast } from "../../hooks/toast";
import type { SpeechInput, SpeechTakeHandlers } from "../../hooks/useSpeechInput";
import { ApiError, errorMessage } from "../../lib/http";
import { isSpeechUnavailable, needsRetake, speechErrorMessage } from "../../lib/recording";
import { isUnrelatedSpeech } from "../../lib/speech";
import { resolveMessage } from "../../i18n/current";
import { SaveBookmarkButton } from "../SaveBookmarkButton";
import type { Sentence } from "../../lib/types";
import { Button } from "../ui/kit";
import { ThinkingDots } from "../ui/Spinner";
import icSpeaker from "../../assets/brand/ic-speaker-pill.svg";
import icAlert from "../../assets/brand/ic-24-alert.svg";
import icRetry from "../../assets/brand/ic-24-retry.svg";
import icChevron from "../../assets/brand/ic-card-chevron.svg";
import { playOn, unlockedAudio } from "../../lib/unlockedAudio";

/**
 * `error` — the take could not be graded (the server or the network failed):
 * not a wrong reading, so it never counts against the learner; the card asks
 * to try again. `skipped` — nothing can be recognized right now, so there is
 * no other take to make: the learner reads aloud and moves on.
 */
export type SpeakingOutcome = "prompt" | "correct" | "wrong" | "error" | "skipped";

/**
 * How long a take listens before it is graded: long enough to read the
 * sentence aloud at a learner's pace, never so long the card feels stuck.
 */
function listenWindowMs(korean: string): number {
  const syllables = korean.replace(/\s/g, "").length;
  return Math.min(8000, Math.max(2500, 1500 + syllables * 350));
}

/**
 * The sentence's type size. Figma draws a short phrase at Bold 36, which fits
 * about seven syllables a line in the card; longer sentences step down so
 * they stay within three or four lines rather than filling the card.
 */
function koreanSize(korean: string): "lg" | "md" | "sm" | "xs" {
  const syllables = korean.replace(/\s/g, "").length;
  if (syllables <= 12) return "lg";
  if (syllables <= 24) return "md";
  if (syllables <= 40) return "sm";
  return "xs";
}

/**
 * The repeat-after-me card — in a lecture (COU-006 1:2570, perfect COU-007
 * 1:2620, try again COU-008 1:2676) and in the standalone speaking practice
 * (COU-014/015/016).
 *
 * The design draws no mic button: the card listens on its own as soon as it
 * shows, grades the take, and turns blue (완벽해요!) or red (다시 한 번
 * 말해보세요!). 다시하기 listens again. The speaker pill plays the model
 * audio; a take in progress is dropped (cancelled) while it plays and starts
 * afresh after. When the microphone cannot be used the card asks for it with
 * the permission modal drawn beside COU-007 (1565:25050).
 *
 * Once a take stops — its listening window is up — the pill stops breathing
 * at once and holds three pulsing dots, and the title says the reading is
 * being checked, until the verdict: the take's tail and transcript (the
 * speech session's `processing`), then its grading. It is not tappable
 * meanwhile, so the model audio cannot start the next take under a grade
 * still on its way.
 *
 * Every take names this card's sentence as its subject, so the server grades
 * it only as that sentence. The screen passes its `speech` session in — the
 * standalone practice's, or the lecture's (through CheckpointOverlay): one
 * LiveKit room for every card — and the card only runs takes on it.
 *
 * Where the server recognizes no speech the card never listens: it says so,
 * and `onContinue` (or the practice's arrows) moves on. Without generated
 * audio the pill is only the listening light.
 */
export function SpeakingCard({
  sentence,
  onOutcome,
  onMicDeclined,
  onContinue,
  prev,
  next,
  speech,
}: {
  sentence: Sentence;
  onOutcome?: (outcome: SpeakingOutcome) => void;
  /** 닫기 on the permission modal — the learner chose not to speak. */
  onMicDeclined: () => void;
  /** Moves on from a sentence that cannot be checked (over a lecture). */
  onContinue?: () => void;
  /** COU-015's ‹ › arrows, standalone practice only. */
  prev?: () => void;
  next?: () => void;
  /** The speech session shared across cards (the practice screen's or the lecture's). */
  speech: SpeechInput;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const features = useFeatures();
  const [outcome, setOutcome] = useState<SpeakingOutcome>("prompt");
  const silent = !features.speech || outcome === "skipped";
  const [unrelated, setUnrelated] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [micBlocked, setMicBlocked] = useState(false);
  const [saved, setSaved] = useState(!!sentence.bookmarked);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped by whatever ends a listening window: a `start` still in flight then
  // arms no timer, which would stop the take that came after it.
  const listenRunRef = useRef(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  // The latest props, for takes, timers and audio that outlive a render.
  const sentenceRef = useRef(sentence);
  const outcomeRef = useRef(onOutcome);
  const recorderRef = useRef(speech);
  useLayoutEffect(() => {
    sentenceRef.current = sentence;
    outcomeRef.current = onOutcome;
    recorderRef.current = speech;
  });

  const settle = useCallback((next: SpeakingOutcome) => {
    setOutcome(next);
    outcomeRef.current?.(next);
  }, []);

  // What a take of this card reports. Bound to the take when it starts, so a
  // take always lands on the card (and sentence) that started it.
  const handlers: SpeechTakeHandlers = {
    onSpoken: async (spoken) => {
      setScoring(true);
      try {
        const take = sentenceRef.current;
        // The server grades what was said — the live transcript by id, or
        // the recording it transcribes — never the fact that audio arrived.
        const attempt = await sentenceApi.speechAttempt(
          take.sentence_id,
          spoken.transcript ?? spoken.audio,
          spoken.take,
          "lecture",
        );
        if (take.sentence_id !== sentenceRef.current.sentence_id) return;
        setUnrelated(!attempt.correct && isUnrelatedSpeech(attempt.feedback_code));
        settle(attempt.correct ? "correct" : "wrong");
      } catch (e) {
        toast.error(speechErrorMessage(e));
        // Silence or an unreadable take was not graded: let them record again.
        // A failed grading (server / network) is not a wrong reading either.
        if (isSpeechUnavailable(e)) settle("skipped");
        else if (!needsRetake(e)) settle("error");
      } finally {
        setScoring(false);
      }
    },
    onNothingHeard: () => toast.error(resolveMessage("speechError.noSpeech")),
    onFailed: () => {
      toast.error(t("sessionConversation.evaluationError"));
      settle("error");
    },
    onUnavailable: () => setMicBlocked(true),
  };
  const takeHandlers = useRef(handlers);
  useLayoutEffect(() => {
    takeHandlers.current = handlers;
  });

  // From the end of the take to its verdict.
  const grading = scoring || speech.processing;

  const clearTimer = () => {
    listenRunRef.current += 1;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const listen = useCallback(async () => {
    clearTimer();
    const run = listenRunRef.current;
    await recorderRef.current.start({
      subject: sentenceRef.current.sentence_id,
      // Read when the take reports, so they see the card's current state.
      handlers: {
        onSpoken: (spoken) => takeHandlers.current.onSpoken(spoken),
        onNothingHeard: () => takeHandlers.current.onNothingHeard?.(),
        onFailed: () => takeHandlers.current.onFailed?.(),
        onUnavailable: () => takeHandlers.current.onUnavailable(),
      },
    });
    if (run !== listenRunRef.current) return;
    timerRef.current = setTimeout(() => recorderRef.current.stop(), listenWindowMs(sentenceRef.current.korean ?? ""));
  }, []);

  // Each new sentence starts fresh and listens straight away.
  const [shownSentence, setShownSentence] = useState(sentence);
  if (shownSentence !== sentence) {
    setShownSentence(sentence);
    setOutcome("prompt");
    setUnrelated(false);
    setSaved(!!sentence.bookmarked);
    setMicBlocked(false);
  }
  const canListen = features.speech;
  useEffect(() => {
    if (canListen) void listen();
    return () => {
      clearTimer();
      // Moving on (or away) drops this sentence's take: nothing it heard is
      // graded, here or as the next sentence.
      recorderRef.current.cancel();
      audioRef.current?.pause();
      audioRef.current = null;
    };
  }, [sentence, listen, canListen]);

  /** Another take on the same sentence (the microphone asked for again). */
  function listenAgain() {
    setMicBlocked(false);
    void listen();
  }

  async function playModel() {
    if (recorderRef.current.recording || recorderRef.current.phase === "connecting") {
      // Listening to the model is not an answer: drop the take.
      clearTimer();
      recorderRef.current.cancel();
    }
    // Unlocked inside the tap, before the URL fetch (iOS). Claimed now, so
    // moving on or closing the card during the fetch supersedes it and it
    // never plays.
    const audio = unlockedAudio();
    audioRef.current?.pause();
    audioRef.current = audio;
    // After the model clip — played out, or failed — the card listens again.
    // A clip that cannot play (no TTS provider configured, the provider or
    // the network down) used to leave the card on its prompt with no take
    // running and nothing to tap but the same failing speaker: the learner
    // could never answer. Once per tap, and only while this clip is the
    // card's current one.
    let resumed = false;
    const resume = () => {
      if (resumed || audioRef.current !== audio) return;
      resumed = true;
      if (outcome === "prompt" && !silent) listenAgain();
    };
    try {
      const { url } = await sentenceApi.audio(sentence.sentence_id);
      if (audioRef.current !== audio) return;
      audio.onended = resume;
      await playOn(audio, url);
      // Failed after it started (the stream cut off): no `ended` will come.
      audio.onerror = () => {
        toast.error(t("saved.audioError"));
        resume();
      };
    } catch (e) {
      // A newer clip (or leaving the card) interrupted this one: not an error.
      if (audioRef.current !== audio) return;
      // The API's own message for a failed fetch; a media failure would show
      // the browser's raw English text ("Failed to load because no supported
      // source was found.") in either language.
      toast.error(e instanceof ApiError ? errorMessage(e) : t("saved.audioError"));
      resume();
    }
  }

  function retry() {
    setUnrelated(false);
    setOutcome("prompt");
    outcomeRef.current?.("prompt");
    listenAgain();
  }

  async function toggleSave() {
    const nextSaved = !saved;
    setSaved(nextSaved);
    try {
      await (nextSaved ? sentenceApi.bookmark(sentence.sentence_id) : sentenceApi.unbookmark(sentence.sentence_id));
    } catch (e) {
      setSaved(!nextSaved);
      toast.error(errorMessage(e));
    }
  }

  const title = t(
    outcome === "correct"
      ? "courses.speakPerfect"
      : outcome === "wrong"
        ? "courses.speakAgain"
        : outcome === "error"
          ? "courses.speakError"
          : grading
            ? "courses.speakChecking"
            : "courses.speakPrompt",
  );

  return (
    <div
      className={`lspk lspk--${outcome === "error" ? "wrong" : outcome === "skipped" ? "prompt" : outcome}`}
      role="group"
      aria-label={title}
    >
      <div className="lspk__head">
        <h2 className="lspk__title">{title}</h2>
        <SaveBookmarkButton
          saved={saved}
          onToggle={() => void toggleSave()}
          label={t(saved ? "courses.unsaveSentence" : "courses.saveSentence")}
        />
      </div>

      {/* Held to the screen over a lecture, this middle part scrolls when a
          long sentence and its romanization outgrow the card. */}
      <div className="lspk__scroll">
        <div className="lspk__glyph">
          {silent && !features.tts ? null : outcome === "prompt" || outcome === "skipped" ? (
            <button
              className={`lspk__speaker ${speech.recording ? "is-listening" : ""}`}
              onClick={() => void playModel()}
              disabled={grading || !features.tts}
              aria-busy={grading || undefined}
              aria-label={t(features.tts ? "courses.listenA11y" : "features.audio")}
            >
              {grading ? (
                <ThinkingDots className="lspk__dots" />
              ) : (
                <img src={icSpeaker} alt="" aria-hidden="true" width={25} height={17.76} />
              )}
            </button>
          ) : outcome === "correct" ? (
            <span className="badge-check lspk__badge" aria-hidden="true" />
          ) : (
            <img className="lspk__badge" src={icAlert} alt="" aria-hidden="true" width={36} height={36} />
          )}
        </div>

        <div className="lspk__sentence-row">
          {prev ? (
            <button className="lspk__arrow lspk__arrow--prev" onClick={prev} aria-label={t("courses.prevSentence")}>
              <img src={icChevron} alt="" aria-hidden="true" />
            </button>
          ) : (
            <span className="lspk__arrow" aria-hidden="true" />
          )}
          <p className={`lspk__korean lspk__korean--${koreanSize(sentence.korean ?? "")}`} lang="ko">
            {sentence.korean}
          </p>
          {next ? (
            <button className="lspk__arrow" onClick={next} aria-label={t("courses.nextSentence")}>
              <img src={icChevron} alt="" aria-hidden="true" />
            </button>
          ) : (
            <span className="lspk__arrow" aria-hidden="true" />
          )}
        </div>
        {/* Trimmed: a sentence stored with edge spaces comes back with a padded
            romanization, which read "[ nuni … ]" with the "]" wrapped alone. */}
        {sentence.romanization?.trim() && <p className="lspk__roman">[{sentence.romanization.trim()}]</p>}
        <p className="lspk__trans">{sentence.translation}</p>
        {!features.tts && <p className="lspk__note">{t("features.audio")}</p>}
        {silent && <p className="lspk__note">{t("features.speechRead")}</p>}
        {outcome === "wrong" && unrelated && <p className="lspk__note">{t("courses.speakUnrelated")}</p>}
      </div>

      {silent && onContinue && (
        <button className="pqz__cta" onClick={onContinue}>
          {t("study.cardNext")}
        </button>
      )}
      {outcome !== "prompt" && !silent && (
        <button className="lspk__retry" onClick={retry}>
          <img src={icRetry} alt="" aria-hidden="true" width={19} height={20} />
          {t("courses.speakRetry")}
        </button>
      )}

      <p className="sr-only" aria-live="polite">
        {grading ? t("courses.scoringA11y") : speech.recording ? t("courses.listeningA11y") : ""}
      </p>

      {micBlocked && (
        <div className="overlay overlay--center lspk__mic" role="presentation">
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="lspk-mic-title">
            <div className="dialog__title" id="lspk-mic-title">
              {t("courses.micTitle")}
            </div>
            <div className="dialog__text">{t("courses.micText")}</div>
            <div className="dialog__actions">
              <Button variant="ghost" block onClick={onMicDeclined}>
                {t("courses.micClose")}
              </Button>
              <Button variant="primary" block onClick={listenAgain}>
                {t("courses.micAllow")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
