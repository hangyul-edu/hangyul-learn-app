import { useTranslation } from "../../i18n";

/** The teal MM:SS inside the code field, announced as minutes and seconds. */
export function CodeTimer({ remaining, label }: { remaining: number; label: string }) {
  const { t } = useTranslation();
  return (
    <span
      className="pchg__timer"
      role="timer"
      aria-label={t("accountChanges.remainingA11y", { m: Math.floor(remaining / 60), s: remaining % 60 })}
    >
      {label}
    </span>
  );
}
