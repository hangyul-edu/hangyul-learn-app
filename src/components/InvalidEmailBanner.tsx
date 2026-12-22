import { useNavigate } from "react-router-dom";
import { useTranslation } from "../i18n";
import type { Me } from "../lib/types";

/**
 * Asks the member to replace a stored email address the server no longer
 * accepts (`/users/me` → `email_valid: false`, e.g. `user@localhost` from an
 * older account). They still sign in with it, but mail may never reach it, so
 * the banner leads to the verified email-change flow (/account/email), which
 * sends its code to the NEW address. Nothing is shown for a valid address, an
 * account without one, or an older server that does not send the flag.
 */
export function InvalidEmailBanner({ me }: { me: Me | null | undefined }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  if (!me?.email || me.email_valid !== false) return null;

  return (
    <div className="email-fix" role="status">
      <p className="email-fix__text">
        <strong className="email-fix__title">{t("emailFix.title")}</strong>
        <span className="email-fix__body">{t("emailFix.body", { email: me.email })}</span>
      </p>
      <button type="button" className="email-fix__action" onClick={() => nav("/account/email")}>
        {t("emailFix.action")}
      </button>
    </div>
  );
}
