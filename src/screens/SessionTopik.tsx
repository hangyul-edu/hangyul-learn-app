import { useState } from "react";
import { useTranslation } from "../i18n";
import { SessionChrome } from "../components/SessionChrome";
import { SessionCompleteModal } from "../components/SessionCompleteModal";
import { ReviewCompleteSheet } from "../components/ReviewCompleteSheet";
import { useReviewSessionCopy } from "../lib/reviewSessionCopy";
import { TopikQuestion } from "../components/topik/TopikQuestion";
import { TopikResult } from "../components/topik/TopikResult";
import { ResultHeader, type ResultStatus } from "../components/topik/ResultHeader";
import { SaveBookmarkButton } from "../components/SaveBookmarkButton";
import { EmptyState, LoadingState, ErrorState, Spinner } from "../components/ui/states";
import { Button } from "../components/ui/kit";
import { isStudyItem, revealedChoiceKey } from "../lib/studySession";
import { useTopikSessionCopy } from "../lib/topikSessionCopy";
import { PremiumLockedField } from "../components/session/PremiumLockedField";
import { TopikTypeDropdown } from "./sessionTopik/TopikTypeDropdown";
import { useTopikSession } from "./sessionTopik/useTopikSession";
import { ConfirmDialog } from "../components/ui/Modal";
import { GradingModal } from "../components/GradingModal";
import type { Quiz } from "../lib/types";

/** A writing answer is graded by the server, which takes a moment (2677:26028). */
function isWritingQuiz(q: Quiz): boolean {
  return q.question_type?.startsWith("writing") || q.answer.format === "free_response";
}

/** The daily TOPIK session for one part: see useTopikSession for the flow. */
export function SessionTopik() {
  const { t } = useTranslation();
  const copy = useTopikSessionCopy();
  // Completion sheet reuses the Review-Learning bottom sheet verbatim (다시 시작 / 완료).
  const reviewCopy = useReviewSessionCopy();
  const s = useTopikSession();
  const { cur, phase, result } = s;
  // Back with questions still open asks first (cp_G_01_modals 1:5529); once
  // the goal is met, or with no question on screen (still loading, or the load
  // failed), the back chevron runs the completion flow directly.
  const [quitOpen, setQuitOpen] = useState(false);

  // Writing is scored (not right/wrong): a graded-writing or still-deferred
  // result renders the score card, never the correct/retry verdict header.
  const isWriting = !!result?.writing;
  // Verdict shown in the result header. Only a graded SELECTION answer gets the
  // blue/coral header; writing stays neutral (score shown below instead).
  const headerStatus: ResultStatus =
    phase === "incorrect" || phase === "revealed"
      ? "incorrect"
      : phase === "correct" && !!result?.correct && !isWriting
        ? "correct"
        : "none";
  // The listening player picks up the warm cream tint while retrying.
  const audioTone: "neutral" | "incorrect" = phase === "incorrect" ? "incorrect" : "neutral";
  // Options are interactive while answering AND after an incorrect result (the
  // learner must be able to pick another option immediately). They lock only on
  // a correct/terminal result or while a request is in flight.
  const optionsLocked = phase === "correct" || phase === "submitting" || phase === "revealed";
  // Per-option result markers: blue on the chosen key once correct (or on the
  // revealed key once an adaptive item ran out of tries), coral on any
  // wrong-submitted key. Absent while answering.
  const optionResult =
    phase === "correct" && result?.correct
      ? { correctKey: s.value.choiceKey ?? null, wrongKeys: s.wrongKeys }
      : phase === "revealed" && isStudyItem(cur)
        ? { correctKey: revealedChoiceKey(cur.reveal), wrongKeys: s.wrongKeys }
        : { correctKey: null, wrongKeys: s.wrongKeys };
  // The question is finished (Next / completion sheet): answered correctly,
  // or closed with the answer shown.
  const resolved = phase === "correct" || phase === "revealed";
  const explain = phase === "incorrect" || phase === "revealed";

  return (
    <>
      <SessionChrome
        title={t("session.topikGrade", { n: s.grade })}
        heading={t("session.dailyQuestionGoal")}
        correct={s.progress.current}
        total={s.progress.total}
        progress={s.progress.ratio}
        panel={
          s.premium ? (
            <TopikTypeDropdown
              options={s.typeOptions}
              value={s.typeCode}
              open={s.typesOpen}
              onOpenChange={s.setTypesOpen}
              onSelect={s.selectType}
            />
          ) : (
            <PremiumLockedField placeholder={t("session.topikTypePrompt")} />
          )
        }
        onBack={() => (s.targetReached || s.completed || !cur ? s.finishOrExit() : setQuitOpen(true))}
        askContext={
          !cur
            ? null
            : isStudyItem(cur) && s.study
              ? // The grounded tutor: hints while the item is open, explanations after.
                {
                  contextKind: "study_activity",
                  sessionId: s.study.sessionId,
                  contextId: cur.activity_id,
                  autoExplain: explain,
                  bubble: explain,
                }
              : phase === "incorrect" && result
                ? { contextKind: "quiz_attempt", contextId: result.attempt_id, autoExplain: true, bubble: true }
                : { contextKind: "quiz", contextId: cur.quiz_id, autoExplain: false, bubble: false }
        }
      >
        {s.unavailable ? (
          // Listening with no recorded audio to serve: the server's reason and
          // the way back to pick another part (retrying is refused the same).
          <EmptyState
            emoji="🎧"
            title={s.unavailable}
            action={
              <Button variant="secondary" size="sm" onClick={() => void s.exitSession()}>
                {t("common.back")}
              </Button>
            }
          />
        ) : s.error ? (
          <ErrorState message={t("session.questionLoadError")} onRetry={s.retryLoad} />
        ) : !cur ? (
          <LoadingState />
        ) : (
          <div className="sess__card sess__card--topik">
            <ResultHeader
              status={headerStatus}
              title={copy.title}
              copy={copy}
              bookmark={
                <SaveBookmarkButton
                  saved={!!s.saved[cur.quiz_id]}
                  onToggle={() => s.toggleSave(cur)}
                  label={s.saved[cur.quiz_id] ? copy.removeSaved : copy.saveQuestion}
                />
              }
              incorrectTitle={phase === "revealed" ? t("session.topikAnswerRevealedTitle") : undefined}
            />

            <TopikQuestion
              quiz={cur}
              value={s.value}
              onChange={s.setValue}
              disabled={optionsLocked}
              pending={phase === "submitting"}
              copy={copy}
              optionResult={optionResult}
              tone={audioTone}
            />

            {/* Writing answers show a score card; selection verdicts live in the
                header. A wrong try never shows the correct option, until an
                adaptive item runs out of tries (`revealed`). */}
            {phase === "correct" && result && isWriting && <TopikResult result={result} copy={copy} />}

            {s.ungraded && !resolved && (
              <p className="sess__note" role="note">
                {t("features.writing")}
              </p>
            )}
            <div className="sess__cta">
              {s.ungraded && !resolved ? (
                <button className="sess__next" onClick={s.next}>
                  {s.isLastStep ? t("courses.finish") : copy.next}
                </button>
              ) : resolved ? (
                // The final step's 완료 lives in the bottom-up completion sheet
                // (rendered below); intermediate answers keep the inline 다음.
                s.isLastStep ? null : (
                  <button className="sess__next" onClick={s.next}>
                    {copy.next}
                  </button>
                )
              ) : (
                <button className="sess__submit" onClick={s.submit} disabled={!s.canSubmit}>
                  {phase === "submitting" ? <Spinner size={20} stroke={2.5} /> : copy.submit}
                </button>
              )}
            </div>
          </div>
        )}
      </SessionChrome>
      {/* Bottom-up completion sheet on the final correct answer — identical to the
          one TOPIK Review Learning shows: 다시 시작 (redo the set) + 완료 (finalize,
          opening the summary modal). */}
      {resolved && s.isLastStep && !s.completed && cur != null && (
        <ReviewCompleteSheet
          /* TAL-018 (673:13337) labels this 다시 풀기, not the review flow's 다시 시작. */
          leftLabel={t("session.solveAgain")}
          onLeft={s.restartSession}
          onComplete={s.next}
          copy={reviewCopy}
        />
      )}
      {s.completed && (
        <SessionCompleteModal mode="topik" correctCount={s.correctCount} points={s.points} onConfirm={s.exitSession} />
      )}
      {/* 1:5529 (KO) / 784:52243 (EN) — leaving with questions still open. */}
      <ConfirmDialog
        open={quitOpen}
        title={<span className="dialog__title-lines">{t("session.quitTitle")}</span>}
        text={t("session.quitText")}
        cancelLabel={t("courses.keepGoing")}
        confirmLabel={t("courses.quitNow")}
        onCancel={() => setQuitOpen(false)}
        onConfirm={() => {
          setQuitOpen(false);
          s.finishOrExit();
        }}
      />
      {/* 2677:26028 — the wait while the server grades a writing answer. */}
      {phase === "submitting" && cur != null && isWritingQuiz(cur) && <GradingModal />}
    </>
  );
}
