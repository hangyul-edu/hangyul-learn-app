import profilePlaceholderArt from "../../assets/brand/profile-placeholder.svg";
import { avatarBg, characterArtSrc, characterArtStyle, type AvatarKey } from "./characterArt";
/**
 * Profile-registration visuals. The default placeholder and the three mascot
 * characters are the artworks exported from Figma AME-006 "프로필 변경"
 * (290:13195) — do not redraw them; re-export from that frame if the design
 * changes.
 */

/* -------------------- Large preview placeholder -------------------- */

/**
 * Default circular profile image — exported whole from Figma AME-006
 * (Group 1410118219, node 290:13284). The grey ring, inner disc and the
 * smiling tangerine mark are one artwork there, so it is one image here.
 */
export function ProfilePlaceholder() {
  return <img className="setupp__placeholder" src={profilePlaceholderArt} alt="" aria-hidden="true" />;
}

/* ----------------------------- Characters ----------------------------- */

/** One selectable character avatar (circle bg + art + optional orange ring). */
export function CharacterAvatar({ variant, selected }: { variant: AvatarKey; selected: boolean }) {
  return (
    <span
      className={`setupp__char ${selected ? "is-selected" : ""}`}
      style={{ background: avatarBg(variant) }}
      aria-hidden="true"
    >
      {/* Natural-size art, centred by the button's own `place-items: center`
          (AME-006 centres all three; only the 2nd is nudged 4.5 low there,
          which reads as a slip). */}
      <img src={characterArtSrc(variant)} alt="" aria-hidden="true" style={characterArtStyle(variant, 80)} />
    </span>
  );
}

/* ------------------------------ Camera icon ------------------------------ */

export function CameraIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M4 8.5A1.5 1.5 0 0 1 5.5 7h1.7l.9-1.5A1 1 0 0 1 8.9 5h6.2a1 1 0 0 1 .86.5L16.8 7h1.7A1.5 1.5 0 0 1 20 8.5v8A1.5 1.5 0 0 1 18.5 18h-13A1.5 1.5 0 0 1 4 16.5v-8z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="12.3" r="3.1" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}
