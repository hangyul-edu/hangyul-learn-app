import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import type { VideoHTMLAttributes } from "react";
import { useTranslation } from "../i18n";
import { useProtectedContent } from "../native/contentProtection";
import { isNativeApp } from "../native/shell";

/** True for an HLS playlist URL (the hosting provider's signed stream). */
function isHlsUrl(url: string): boolean {
  return /\.m3u8(\?|#|$)/i.test(url);
}

type StreamVideoProps = VideoHTMLAttributes<HTMLVideoElement> & {
  src: string;
  /**
   * The stream stopped and could not be recovered here — typically its signed
   * URL ran out (manifest/segment 401/403). The owner fetches a fresh URL and
   * passes it as `src`; the position is the owner's to restore.
   */
  onStreamError?: () => void;
};

/**
 * A `<video>` that plays the hosting provider's HLS streams everywhere.
 *
 * Where Media Source Extensions exist (Chrome, Firefox, Edge, desktop Safari)
 * the stream goes through hls.js — loaded only when needed — which is the
 * library's own recommendation even where native HLS answers "maybe" (Android
 * Chrome plays it poorly). Without MSE (iOS Safari) the browser plays HLS
 * natively. Anything else — the MP4 the offline provider serves — goes
 * straight into `src`.
 *
 * hls.js reports stream failures through its own events, not the `<video>`
 * `error` event, so they are handled here: a recoverable network or media
 * error is retried once, anything else is handed to `onStreamError`.
 *
 * In the native apps the video is protected content (native/
 * contentProtection.ts): the window is kept out of screenshots, recordings
 * and the app switcher where the system allows it, and while an iPhone's
 * screen is being recorded or mirrored the picture is hidden and paused.
 * Picture-in-picture and AirPlay are switched off there too, since either
 * would show the video outside the protected window.
 */
export const StreamVideo = forwardRef<HTMLVideoElement, StreamVideoProps>(function StreamVideo(
  { src, onStreamError, ...props },
  ref,
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  useImperativeHandle(ref, () => videoRef.current as HTMLVideoElement);
  const captured = useProtectedContent(true);
  // Paused when capture starts, and kept paused while it lasts: the picture
  // is hidden, but a play button or autoplay would still record the sound.
  useEffect(() => {
    const video = videoRef.current;
    if (!captured || !video) return;
    video.pause();
    const stay = () => video.pause();
    video.addEventListener("play", stay);
    return () => video.removeEventListener("play", stay);
  }, [captured]);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isNativeApp()) return;
    // Attributes, not props: React does not know all three.
    video.setAttribute("disablepictureinpicture", "");
    video.setAttribute("disableremoteplayback", "");
    video.setAttribute("x-webkit-airplay", "deny");
  }, []);
  const onStreamErrorRef = useRef(onStreamError);
  useLayoutEffect(() => {
    onStreamErrorRef.current = onStreamError;
  });
  // While hls.js drives the element it reports failures itself; the element's
  // own `error` event would then announce the same failure a second time.
  const hlsActiveRef = useRef(false);

  // Native playback (plain files, or HLS without MSE) reports through `error`.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onError = () => {
      if (!hlsActiveRef.current) onStreamErrorRef.current?.();
    };
    video.addEventListener("error", onError);
    return () => video.removeEventListener("error", onError);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!isHlsUrl(src)) {
      video.src = src;
      return;
    }
    let destroyed = false;
    let detach: (() => void) | undefined;
    import("hls.js")
      .then(({ default: Hls }) => {
        if (destroyed) return;
        if (!Hls.isSupported()) {
          // No MSE (iOS Safari): the browser's own HLS player.
          video.src = src;
          return;
        }
        const hls = new Hls();
        hlsActiveRef.current = true;
        let networkRetried = false;
        let mediaRetried = false;
        // A segment arriving again means the last blip is over: the next one
        // gets its own retry instead of going straight to a new URL.
        hls.on(Hls.Events.FRAG_LOADED, () => {
          networkRetried = false;
        });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          const status = data.response?.code;
          const expired = status === 401 || status === 403;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !expired && !networkRetried) {
            networkRetried = true;
            hls.startLoad();
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRetried) {
            mediaRetried = true;
            hls.recoverMediaError();
            return;
          }
          hls.destroy();
          hlsActiveRef.current = false;
          detach = undefined;
          onStreamErrorRef.current?.();
        });
        hls.loadSource(src);
        hls.attachMedia(video);
        detach = () => {
          hls.destroy();
          hlsActiveRef.current = false;
        };
      })
      .catch(() => {
        // The player chunk failed to load (offline, or a deploy replaced it):
        // let the owner retry rather than leave a blank player.
        if (!destroyed) onStreamErrorRef.current?.();
      });
    return () => {
      destroyed = true;
      detach?.();
    };
  }, [src]);

  return (
    <>
      <video ref={videoRef} {...props} style={captured ? { ...props.style, visibility: "hidden" } : props.style} />
      {captured && <CaptureShield />}
    </>
  );
});

/** Where the video was while the screen is being recorded or mirrored (iOS). */
function CaptureShield() {
  const { t } = useTranslation();
  return (
    <p className="stream-video__shield" role="status">
      {t("courses.captureHidden")}
    </p>
  );
}
