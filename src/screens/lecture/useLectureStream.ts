import { useEffect, useRef, useState } from "react";
import { learnApi } from "../../api/endpoints";
import { ApiError, errorMessage } from "../../lib/http";
import { useEffectEvent } from "../../hooks/useEffectEvent";

/** At most this many fresh playback URLs per window before giving up on the stream. */
const STREAM_REFRESH_LIMIT = 3;
const STREAM_REFRESH_WINDOW_MS = 5 * 60 * 1000;

/** Where to pick up after the signed URL was swapped for a fresh one. */
type StreamReload = { at: number; play: boolean };

/**
 * The lecture's playback URL: requested once per visit after the fresh read
 * (`ready`) — a later refetch (window focus) must not swap the URL and restart
 * the video mid-play — with the premium gate on a 402 and a retryable failure
 * otherwise, instead of a black stage forever. A stream that stops mid-watch
 * (its signed URL ran out) gets a fresh URL and carries on from the same
 * second; one that keeps failing is not retried forever (`onTrouble` brings
 * the controls up instead).
 */
export function useLectureStream({
  lectureId,
  ready,
  position,
  onTrouble,
}: {
  lectureId: string;
  ready: boolean;
  /** The second and playing state to resume after a swap. */
  position: () => StreamReload;
  onTrouble: () => void;
}) {
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [premiumLocked, setPremiumLocked] = useState(false);
  const [playFailed, setPlayFailed] = useState(false);
  // The lesson has no video yet: the message, with nothing to retry.
  const [videoMissing, setVideoMissing] = useState<string | null>(null);
  const reloadRef = useRef<StreamReload | null>(null);
  const refreshTimesRef = useRef<number[]>([]);
  const playRequestedRef = useRef(false);

  function requestPlay() {
    playRequestedRef.current = true;
    setPlayFailed(false);
    setVideoMissing(null);
    learnApi
      .lecturePlay(lectureId)
      .then((r) => setVideoUrl(r.video.url))
      .catch((e) => {
        if (e instanceof ApiError && e.status === 402) setPremiumLocked(true);
        else if (e instanceof ApiError && e.code === "video_not_ready") setVideoMissing(errorMessage(e));
        else setPlayFailed(true);
      });
  }
  const playWhenReady = useEffectEvent(() => requestPlay());
  useEffect(() => {
    if (!ready || playRequestedRef.current) return;
    playWhenReady();
  }, [ready]);

  function refreshStream() {
    const now = Date.now();
    const recent = refreshTimesRef.current.filter((t) => now - t < STREAM_REFRESH_WINDOW_MS);
    if (recent.length >= STREAM_REFRESH_LIMIT) {
      refreshTimesRef.current = recent;
      onTrouble();
      return;
    }
    refreshTimesRef.current = [...recent, now];
    reloadRef.current = position();
    learnApi
      .lectureVideo(lectureId)
      .then((r) => setVideoUrl(r.video_url))
      .catch((e) => {
        reloadRef.current = null;
        if (e instanceof ApiError && e.status === 402) {
          setPremiumLocked(true);
          setVideoUrl(null);
        }
        onTrouble();
      });
  }

  /** The pending resume point after a swap, consumed by the new stream. */
  function takeReload(): StreamReload | null {
    const reload = reloadRef.current;
    reloadRef.current = null;
    return reload;
  }

  return { videoUrl, premiumLocked, playFailed, videoMissing, requestPlay, refreshStream, takeReload };
}
