import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useBack } from "../lib/goBack";
import { useTranslation } from "../i18n";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../components/ui/kit";
import { ConfirmDialog, Dialog } from "../components/ui/Modal";
import { Async } from "../components/ui/states";
import { ChatbotBottomSheet } from "../components/ChatbotBottomSheet";
import { StreamVideo } from "../components/StreamVideo";
import { CheckpointOverlay } from "../components/lecture/CheckpointOverlay";
import { learnApi } from "../api/endpoints";
import { useToast } from "../hooks/toast";
import { useMarkStudied } from "../hooks/learningActivity";
import { useAutoHideControls } from "../hooks/useAutoHideControls";
import { useFeatures } from "../hooks/features";
import { useSpeechInput } from "../hooks/useSpeechInput";
import { isSubscriptionRequired, useLeaveLockedLecture } from "../hooks/premiumLecture";
import { ApiError, errorMessage } from "../lib/http";
import { checkpointAtResume, dueCheckpoint, isExcluded } from "../lib/lectureCheckpoints";
import type { LectureCheckpoint, LectureDetail as Lec } from "../lib/types";
import icClose from "../assets/brand/ic-24-close-white.svg";
import { AskMascot } from "../components/lecture/AskMascot";
import { useDashboard, QUERY_KEYS } from "../api/queries";
import { PlayerControls } from "./lecture/PlayerControls";
import { useLectureStream } from "./lecture/useLectureStream";
import { mmss } from "../lib/format";
import { useLightStatusBar } from "../native/systemBars";
import {
  HEARTBEAT_RETRY_MS,
  HEARTBEAT_SECONDS,
  pendingSaves,
  savePosition,
  stashSeriesReward,
  type CourseRewardState,
  type LectureEntryState,
} from "./lecture/progress";

/** Playback speeds the speed chip cycles through, shown as "1x", "1.25x"… */
const SPEEDS = [1, 1.25, 1.5, 2] as const;

/** A saved position this close to the end means the video was watched to the
 * end (finishing saves the full length): the next visit starts over. */
const RESTART_NEAR_END_SECONDS = 3;
/** A card closed this close to the video's end ends the lecture rather than playing on. */
const END_EPSILON_SECONDS = 0.25;

/** A speaking checkpoint this close ahead gets the speech session ready. */
export const SPEAKING_WARM_AHEAD_SECONDS = 15;

/**
 * The lecture player — COU-004 (conversation, 230:7011) and COU-005 (TOPIK,
 * 1135:20041).
 *
 * At each checkpoint the admin set, playback pauses and the conversation
 * (COU-006..008) or TOPIK (COU-011..013) card opens; finishing it resumes the
 * video. The switch in the nav skips one kind: 말하기 제외 the speaking cards
 * of a conversation lecture, 문제 풀이 제외 the questions of a TOPIK lecture.
 * At the end the lecture is completed on the server and COU-009 congratulates;
 * 계속하기 returns to the course, which shows the +100P reward (COU-021).
 */
export function Lecture() {
  // The player is drawn on black: light status-bar glyphs in the apps.
  useLightStatusBar();
  const { t, language } = useTranslation();
  const { lectureId = "" } = useParams();
  const nav = useNavigate();
  const back = useBack();
  const entry = useLocation().state as LectureEntryState | null;
  const toast = useToast();
  const qc = useQueryClient();
  const [pos, setPos] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(SPEEDS[0]);
  const [exclude, setExclude] = useState(false);
  const [active, setActive] = useState<LectureCheckpoint | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [quitOpen, setQuitOpen] = useState(false);
  const [finished, setFinished] = useState<{ points: number } | null>(null);
  // What keeps the overlaid controls up while the video plays.
  const [hovering, setHovering] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [focusInside, setFocusInside] = useState(false);
  const controls = useAutoHideControls({
    playing,
    held: hovering || scrubbing || focusInside || askOpen || quitOpen || !!active || !!finished,
  });
  // A mouse resting on a piece of the controls holds them (touch has no hover).
  const hoverHold = {
    onPointerEnter: (e: ReactPointerEvent) => e.pointerType === "mouse" && setHovering(true),
    onPointerLeave: (e: ReactPointerEvent) => e.pointerType === "mouse" && setHovering(false),
  };
  const videoRef = useRef<HTMLVideoElement>(null);
  const lastTimeRef = useRef(0);
  const lastBeatRef = useRef(0);
  // After a beat that failed, no new one before this (Date.now() ms).
  const retryAtRef = useRef(0);
  // The end-of-video completion is in flight (onEnded can fire twice).
  const finishingRef = useRef(false);
  // The open checkpoint, set as it opens: the video can report its end in the
  // same tick, before the card has rendered.
  const activeRef = useRef<LectureCheckpoint | null>(null);
  // The video ended under an open card (a checkpoint on its last moments):
  // the end of the lecture waits until the card is answered and closed.
  const endedUnderCardRef = useRef(false);
  const markStudied = useMarkStudied();

  // Always read fresh on open — the saved position comes with it — and only
  // after this lecture's exit save (if one is still in flight) has landed.
  // The app-wide 15s staleTime used to hand a reopened lecture its cached
  // position from the previous visit, so it started over from the beginning.
  const q = useQuery({
    queryKey: [...QUERY_KEYS.lecture, lectureId, language],
    queryFn: async () => {
      await pendingSaves.get(lectureId);
      return learnApi.lecture(lectureId, language);
    },
    staleTime: 0,
    refetchOnMount: "always",
    // A refusal (402) is final: no retries, the page leaves at once.
    retry: (n, e) => !isSubscriptionRequired(e) && n < 2,
  });
  // The video waits for that fresh read (cached data shows the title meanwhile).
  const fresh = q.isFetchedAfterMount && !!q.data;
  const { videoUrl, premiumLocked, playFailed, videoMissing, requestPlay, refreshStream, takeReload } =
    useLectureStream({
      lectureId,
      ready: fresh,
      position: () => {
        const v = videoRef.current;
        return { at: v?.currentTime ?? lastTimeRef.current, play: !!v && !v.paused };
      },
      onTrouble: controls.show,
    });
  // A premium lecture without premium access (a direct link, a notification,
  // a membership that lapsed): the server refuses the lecture or its video,
  // and the page leaves with the subscription notice instead of opening.
  const refused = isSubscriptionRequired(q.error) || premiumLocked;
  useLeaveLockedLecture(refused);
  // Only to pick the quit confirm's wording: "goal already met" vs "a bit left".
  const dashboard = useDashboard({ enabled: quitOpen });

  const checkpoints = useMemo(
    () => [...(q.data?.checkpoints ?? [])].sort((a, b) => a.at_second - b.at_second),
    [q.data],
  );
  const topik = q.data?.track_id === "track_topik";

  // The lecture's speaking cards share one speech session, made ready shortly
  // before the next one is due: its card then listens at once instead of
  // first opening a room and waiting for the agent to join (about a second).
  const nextSpeaking = checkpoints.find(
    (c) =>
      c.interaction_type === "speaking_exercise" &&
      c.at_second >= pos &&
      !isExcluded(c.interaction_type, q.data?.track_id ?? "", exclude),
  );
  const features = useFeatures();
  const speech = useSpeechInput({
    purpose: "sentence",
    context: { lecture_id: lectureId, source: "lecture" },
    warm:
      features.speech &&
      (active?.interaction_type === "speaking_exercise" ||
        (!!nextSpeaking && nextSpeaking.at_second - pos <= SPEAKING_WARM_AHEAD_SECONDS)),
  });

  // The saved position, until the video reports its own.
  const [positionFrom, setPositionFrom] = useState(q.data);
  if (q.data && positionFrom !== q.data) {
    setPositionFrom(q.data);
    setPos(q.data.my_playback?.last_position_seconds ?? 0);
  }

  // Hidden controls cannot take focus, so for keyboard users Tab is the
  // "tap": it brings them up to be tabbed through.
  // The "궁금한 건 나한테 물어봐!" prompt is shown once per visit: the first time
  // the controls come up it appears beside the mascot and fades itself out
  // (or goes with the controls if they hide first), and never returns.
  const [prompt, setPrompt] = useState<"pending" | "showing" | "done">("pending");
  if (controls.visible && prompt === "pending") setPrompt("showing");
  if (!controls.visible && prompt === "showing") setPrompt("done");

  const showControls = controls.show;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Tab") showControls();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showControls]);

  // Save the position whenever the learner leaves — the X, the system back,
  // switching lecture or app — not only on pause: closing mid-play used to
  // keep only the last 15s beat, or nothing in the first 15 seconds.
  const finishedRef = useRef(false);
  useLayoutEffect(() => {
    finishedRef.current = !!finished;
  });
  // Coming back — online again, or the app in front again — reports where the
  // video is at once: beats lost meanwhile left the server measuring from the
  // last one it got, and the sooner it hears again, the less of the stretch
  // in between is too long to count as watched.
  const heartbeatRef = useRef<(seconds: number) => Promise<void>>(async () => undefined);
  useEffect(() => {
    const flush = () => {
      const at = lastTimeRef.current;
      if (finishedRef.current || at <= 0 || Math.floor(at) === Math.floor(lastBeatRef.current)) return;
      lastBeatRef.current = at;
      void savePosition(lectureId, at);
    };
    const resume = () => {
      const at = videoRef.current?.currentTime ?? lastTimeRef.current;
      retryAtRef.current = 0;
      if (finishedRef.current || at <= 0 || Math.floor(at) === Math.floor(lastBeatRef.current)) return;
      void heartbeatRef.current(at);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
      else resume();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", resume);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("online", resume);
      flush();
    };
  }, [lectureId]);

  function seek(seconds: number) {
    const next = Math.max(0, seconds);
    setPos(next);
    if (videoRef.current) videoRef.current.currentTime = next;
  }

  function play() {
    void videoRef.current?.play().catch(() => setPlaying(false));
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) play();
    else v.pause();
  }

  function cycleSpeed() {
    const next = SPEEDS[(SPEEDS.indexOf(speed as (typeof SPEEDS)[number]) + 1) % SPEEDS.length];
    setSpeed(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  }

  /** Report the position; quiet, since it runs in the background while watching. */
  async function heartbeat(seconds: number) {
    const previous = lastBeatRef.current;
    lastBeatRef.current = seconds;
    // Tracked like the exit save: the pause that closing triggers sends the
    // last position here, and a quick reopen must wait for it.
    if (await savePosition(lectureId, seconds)) {
      // The series page's started/done markers come from the progress just
      // written. (This screen's own ["lecture", id] is left alone: refetching
      // it would re-request the playback URL and reload the video mid-play.)
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.series });
      return;
    }
    // It did not get through, so the server still measures from the beat
    // before: count the next one from there and try again shortly — with the
    // position then (resending this one would only point it back here).
    if (lastBeatRef.current === seconds) lastBeatRef.current = previous;
    retryAtRef.current = Date.now() + HEARTBEAT_RETRY_MS;
  }
  useLayoutEffect(() => {
    heartbeatRef.current = heartbeat;
  });

  function onTime(v: HTMLVideoElement) {
    const now = v.currentTime;
    const previous = lastTimeRef.current;
    lastTimeRef.current = now;
    setPos(now);
    if (now > 0) markStudied("lecture", lectureId);
    if (now < lastBeatRef.current) {
      // Rewound: count the next 15s from here. Dragging the scrubber back
      // fires a time update per frame, and reporting each one flooded the API;
      // the drag's release (and any pause) reports the position instead.
      lastBeatRef.current = now;
    } else if (now - lastBeatRef.current >= HEARTBEAT_SECONDS && Date.now() >= retryAtRef.current) {
      void heartbeat(now);
    }
    if (active || !q.data) return;
    const due = dueCheckpoint(checkpoints, previous, now, (c) =>
      isExcluded(c.interaction_type, q.data.track_id, exclude),
    );
    if (due) {
      v.pause();
      activeRef.current = due;
      setActive(due);
    }
  }

  function closeCheckpoint() {
    activeRef.current = null;
    setActive(null);
    const v = videoRef.current;
    // A card on the video's last moments: pausing for it in the final time
    // update can keep the video from reporting its end, and playing on would
    // start it over. The lecture ends here instead.
    const atEnd = !!v && (v.ended || (v.duration > 0 && v.currentTime >= v.duration - END_EPSILON_SECONDS));
    if ((endedUnderCardRef.current || atEnd) && q.data) {
      endedUnderCardRef.current = false;
      void finish(q.data);
      return;
    }
    play();
  }

  function onVideoEnded(l: Lec) {
    if (activeRef.current) {
      endedUnderCardRef.current = true; // COU-009 must not cover the card
      return;
    }
    void finish(l);
  }

  async function finish(l: Lec) {
    if (finishingRef.current) return;
    finishingRef.current = true;
    // The video ended: report the lesson's full stored length. The element's
    // own duration, floored to whole seconds, can sit a second short of a
    // length that was rounded up when it was stored.
    const end = Math.max(duration || 0, l.duration_seconds);
    await heartbeat(end);
    try {
      const done = await learnApi.completeLecture(lectureId);
      setFinished({ points: done.points_earned });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.dashboard });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.course });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.courses });
      void qc.invalidateQueries({ queryKey: QUERY_KEYS.series });
    } catch (e) {
      // 409: skipped through rather than watched — nothing to celebrate. When
      // part of it went unrecorded (the connection dropped, the app was in the
      // background), say where, and put the scrubber there.
      if (!(e instanceof ApiError && e.status === 409)) toast.error(errorMessage(e));
      else {
        const from = e.details?.first_unwatched_second;
        if (e.code === "lecture_not_watched" && typeof from === "number") {
          seek(from);
          toast.show(t("courses.notWatchedFrom", { time: mmss(from) }), "notice");
        }
      }
    } finally {
      finishingRef.current = false;
    }
  }

  // Out of a lesson, the learner lands on its series' lesson list (COU-002).
  // Opened from that list, the player steps back to it: replacing the player
  // with a fresh series entry left the original one behind it in history, so
  // every lesson watched added one more back press. Opened any other way (a
  // link, a notification), the player is replaced by the series page.
  function backToSeries(rewardPoints = 0) {
    const l = q.data;
    if (l?.series_id && entry?.fromSeriesId === l.series_id) {
      if (rewardPoints > 0) stashSeriesReward(l.series_id, rewardPoints);
      back(`/series/${l.series_id}`);
    } else if (l?.series_id) {
      const state: CourseRewardState = { rewardPoints };
      nav(`/series/${l.series_id}`, { replace: true, state });
    } else {
      back("/courses");
    }
  }

  function leave() {
    backToSeries();
  }

  function continueAfterEnd() {
    backToSeries(finished?.points ?? 0);
  }

  function requestClose() {
    // Just finished: the end-of-video request is on its way and its result
    // (COU-009, then the reward) appears in a moment — not a "quit?" prompt.
    if (finishingRef.current) return;
    // Finished this time: leave the way 계속하기 does, carrying the reward.
    if (finished) {
      continueAfterEnd();
      return;
    }
    if (q.data?.my_playback?.completed || !q.data) {
      leave();
      return;
    }
    videoRef.current?.pause();
    setQuitOpen(true);
  }

  const goalMet = !!dashboard.data?.tracks.find((tr) => tr.track_id === q.data?.track_id)?.goal.achieved;
  const l = q.data;

  return (
    <div
      className="screen lecp"
      // Until there is a video to watch (loading, an error, the premium gate)
      // the controls stay up, so the close button is always there.
      data-controls={controls.visible || !videoUrl ? "shown" : "hidden"}
    >
      {/* The picture fills the screen, letterboxed and never cropped. The
          video opens playing with the controls hidden; tapping or clicking the
          picture shows them, and tapping it while they are up hides them. */}
      <div className="lecp__stage" onClick={controls.toggle}>
        <Async loading={q.isLoading} error={refused ? null : q.error} data={q.data} onRetry={() => q.refetch()}>
          {(lecture: Lec) =>
            videoUrl ? (
              <StreamVideo
                ref={videoRef}
                className="lecp__video"
                src={videoUrl}
                playsInline
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  const total = v.duration || lecture.duration_seconds;
                  setDuration(total);
                  // A fresh URL replaced one that ran out: same second, same
                  // speed (a new source resets the element's rate to 1x) and
                  // same playing-or-paused state as before the swap.
                  const reload = takeReload();
                  if (reload) {
                    v.playbackRate = speed;
                    v.currentTime = Math.min(reload.at, total);
                    lastTimeRef.current = v.currentTime;
                    if (reload.play) void v.play().catch(() => setPlaying(false));
                    return;
                  }
                  // Resume where the learner left off (the scrubber already
                  // shows that position). Only a video watched to its end
                  // starts over. Being completed is not that: it is permanent,
                  // and re-watching a completed lesson used to restart it on
                  // every visit.
                  const resumeAt = lecture.my_playback?.last_position_seconds ?? 0;
                  const start = resumeAt > 0 && resumeAt < total - RESTART_NEAR_END_SECONDS ? resumeAt : 0;
                  if (start !== resumeAt) setPos(start);
                  // Left on a checkpoint's card: reopen on that card, the
                  // video paused at its second, instead of playing the
                  // fraction of a second up to it and stopping again.
                  const leftOn = checkpointAtResume(checkpoints, start, (c) =>
                    isExcluded(c.interaction_type, lecture.track_id, exclude),
                  );
                  if (leftOn) {
                    v.currentTime = leftOn.at_second;
                    lastTimeRef.current = leftOn.at_second;
                    lastBeatRef.current = leftOn.at_second;
                    setPos(leftOn.at_second);
                    activeRef.current = leftOn;
                    setActive(leftOn);
                    return;
                  }
                  // Seeking to 0 is a no-op that only delays the first frame.
                  if (start > 0) v.currentTime = start;
                  lastTimeRef.current = start;
                  lastBeatRef.current = start;
                  // Opening a lecture starts it. If the browser refuses to
                  // autoplay, bring the controls up so the play button is there.
                  void v.play().catch(() => {
                    setPlaying(false);
                    controls.show();
                  });
                }}
                onTimeUpdate={(e) => onTime(e.currentTarget)}
                onPlay={() => setPlaying(true)}
                onPause={(e) => {
                  setPlaying(false);
                  if (!e.currentTarget.ended) void heartbeat(e.currentTarget.currentTime);
                }}
                onEnded={() => onVideoEnded(lecture)}
                // A stream that stopped (its signed URL ran out, or hls.js gave
                // up) gets a fresh URL; until it plays again the controls stay
                // up so the learner is not left on a blank screen.
                onStreamError={() => {
                  controls.show();
                  refreshStream();
                }}
              />
            ) : videoMissing ? (
              // Nothing to retry: the lesson has no video yet.
              <div className="lecp__gate" role="alert">
                <div className="lecp__gate-title">{videoMissing}</div>
              </div>
            ) : playFailed && !premiumLocked ? (
              <div className="lecp__gate" role="alert">
                <div className="lecp__gate-title">{t("courses.videoLoadError")}</div>
                <Button size="sm" onClick={requestPlay}>
                  {t("common.retry")}
                </Button>
              </div>
            ) : (
              // While the playback URL loads the stage stays black: the video
              // itself is the first picture, never the lesson's thumbnail.
              <div className="lecp__blank" aria-hidden="true" />
            )
          }
        </Async>
      </div>

      {/* The controls float over the picture and fade out while it plays.
          The layer itself lets taps through to the picture; only its pieces
          take them. Hovering, keyboard focus or dragging inside holds them. */}
      <div
        className="lecp__chrome"
        onFocus={(e) => setFocusInside(e.target instanceof HTMLElement && e.target.matches(":focus-visible"))}
        onBlur={() => setFocusInside(false)}
        onPointerDown={controls.show}
      >
        {/* Behind the controls: dims the picture so they read on any frame,
            and tapping an empty spot of it hides them again. */}
        {videoUrl && <div className="lecp__scrim" onClick={controls.hide} />}

        {/* cp_B_01_topNav: the close glyph at 20, and the exclude switch
            pinned to the right (COU-004 230:7046 / COU-005). */}
        <header className="lecp__nav" {...hoverHold}>
          <button className="lecp__close" onClick={requestClose} aria-label={t("common.close")}>
            <img src={icClose} alt="" aria-hidden="true" />
          </button>
          <label className="lecp__mute">
            <span className="lecp__mute-label">{t(topik ? "courses.excludePractice" : "courses.excludeSpeaking")}</span>
            <input type="checkbox" checked={exclude} onChange={(e) => setExclude(e.target.checked)} />
            <span className="lecp__switch" aria-hidden="true" />
          </label>
        </header>

        {l && (
          <>
            {/* 230:7051 / 230:7053 — the tutor prompt and the 45px mascot open
                  the 물어보기 sheet over the paused video (COU-010). */}
            {features.ai_chat && (
              <button
                {...hoverHold}
                className="lecp__ask"
                onClick={() => {
                  videoRef.current?.pause();
                  setAskOpen(true);
                }}
                aria-label={t("courses.chatbotA11y")}
              >
                {prompt === "showing" && (
                  <span className="lecp__ask-bubble" aria-hidden="true" onAnimationEnd={() => setPrompt("done")}>
                    {t("courses.askBubble")}
                  </span>
                )}
                {/* 230:7053 — a white 45px disc with a 3px gradient ring. */}
                <AskMascot />
              </button>
            )}

            <PlayerControls
              hoverHold={hoverHold}
              pos={pos}
              total={duration || l.duration_seconds}
              playing={playing}
              speed={speed}
              onSeek={seek}
              onTogglePlay={togglePlay}
              onCycleSpeed={cycleSpeed}
              onScrubbing={setScrubbing}
              onScrubEnd={() => void heartbeat(pos)}
            />
          </>
        )}
      </div>

      {active && (
        <CheckpointOverlay lectureId={lectureId} checkpoint={active} speech={speech} onClose={closeCheckpoint} />
      )}

      <ChatbotBottomSheet
        open={askOpen && features.ai_chat}
        source="lecture"
        context={{ kind: "lecture", lecture_id: lectureId }}
        onClose={() => setAskOpen(false)}
      />

      {/* 235:8047, or 1616:25224 once today's goal is already met. */}
      <ConfirmDialog
        open={quitOpen}
        title={
          <span className="dialog__title-lines">{t(goalMet ? "courses.quitGoalTitle" : "courses.quitTitle")}</span>
        }
        text={t(goalMet ? "courses.quitGoalText" : "courses.quitText")}
        cancelLabel={t("courses.keepGoing")}
        confirmLabel={t("courses.quitNow")}
        onCancel={() => {
          setQuitOpen(false);
          play();
        }}
        onConfirm={leave}
      />

      {/* COU-009 (750:48385) — the end of the video. */}
      <Dialog
        open={finished !== null}
        title={
          <>
            {t("courses.endTitle")}
            <span className="dialog__title-accent">{t("courses.endWarn")}</span>
          </>
        }
        text={t("courses.endText")}
      >
        <div className="dialog__actions">
          <Button variant="primary" block onClick={continueAfterEnd}>
            {t("courses.endCta")}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
