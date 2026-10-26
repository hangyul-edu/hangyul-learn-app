import type { CSSProperties } from "react";
import type { TranslationKey } from "../../i18n";
import avatar01Art from "../../assets/brand/avatar-01.svg";
import avatar02Art from "../../assets/brand/avatar-02.svg";
import avatar03Art from "../../assets/brand/avatar-03.svg";

/* The mascot characters a profile can pick instead of a photo, and how to
   place their art (components in ./ProfileAssets). */

/* Tints and artwork sizes read off AME-006 (290:13195). Each character's art
   is exported at its natural size and Figma draws it 1:1 inside the 80px
   button — 69 x 64.262 / 62.844 x 54.245 (tilted 3.77deg) / 57.542 x 40.242 —
   so the picker renders them at those exact dimensions rather than scaling one
   shared percentage, which over-sized the 2nd and 3rd characters. */
const CHAR_META = {
  AVATAR_01: { bg: "#FCEFE3", w: 69, h: 64.2618, rotate: 0, dx: -0.06, dy: -1.75 },
  AVATAR_02: { bg: "#EAEFD2", w: 62.8439, h: 54.5923, rotate: 3.77, dx: -1.31, dy: 2.63 },
  AVATAR_03: { bg: "#E7EAF2", w: 57.5421, h: 40.2419, rotate: 0, dx: -0.19, dy: 0 },
} as const;

/* Where Figma LEG-010 (KO 1:4259 / EN 798:77164) puts each character's box:
   its centre's offset from the circle's centre, as a fraction of the circle —
   measured on the 50px rows and the 60 / 80px podium, which agree. */
const LEG010_OFFSET: Record<keyof typeof CHAR_META, readonly [number, number]> = {
  AVATAR_01: [-0.0063, 0.0016],
  AVATAR_02: [-0.0014, 0.059],
  AVATAR_03: [0.002, 0.0135],
};

/** The artwork URL for a character (for callers that place it themselves). */
export function characterArtSrc(variant: AvatarKey) {
  return CHAR_ART[variant];
}

/**
 * Centres a character on its INK rather than on its bounding box.
 *
 * The three exports are not drawn centred inside their own viewBoxes — measured
 * at 8x supersample, and after AVATAR_02's 3.77deg tilt, the visible artwork
 * sits (0.06, 1.75) / (1.31, -2.63) / (0.19, 0) away from each box's centre. So
 * `place-items: center` alone lands the box centre on the circle's centre and
 * leaves the character itself visibly low / high-and-right. `dx`/`dy` above are
 * the measured offsets negated; they are quoted at the 80px picker size and
 * scale with the frame.
 *
 * `placement: "leg010"` uses where the Friend League frame puts each box
 * instead, which is up to ~2px from the ink centre (the champion's character
 * sits 4.7px below the circle's centre there).
 */
export function characterArtStyle(variant: AvatarKey, frame = 80, placement: "ink" | "leg010" = "ink"): CSSProperties {
  const m = CHAR_META[variant];
  const k = frame / 80;
  const [dx, dy] =
    placement === "leg010"
      ? [LEG010_OFFSET[variant][0] * frame, LEG010_OFFSET[variant][1] * frame]
      : [m.dx * k, m.dy * k];
  const t = [`translate(${dx.toFixed(3)}px, ${dy.toFixed(3)}px)`];
  if (m.rotate) t.push(`rotate(${m.rotate}deg)`);
  return {
    width: m.w * k,
    height: m.h * k,
    display: "block",
    transform: t.join(" "),
  };
}

export type AvatarKey = keyof typeof CHAR_META;
export const AVATAR_KEYS = Object.keys(CHAR_META) as AvatarKey[];
/** The accessible name lives in the catalogs; callers pass this to `t()`. */
export const avatarLabelKey = (k: AvatarKey): TranslationKey => `avatars.${k}`;
export const avatarBg = (k: AvatarKey) => CHAR_META[k].bg;

/* The three Hangyul mascot characters, exported from Figma AME-006
   "\uD504\uB85C\uD544 \uBCC0\uACBD" (290:13195): groups 1410118298 / 1410118292 / 1410118290. */
const CHAR_ART: Record<AvatarKey, string> = {
  AVATAR_01: avatar01Art,
  AVATAR_02: avatar02Art,
  AVATAR_03: avatar03Art,
};
