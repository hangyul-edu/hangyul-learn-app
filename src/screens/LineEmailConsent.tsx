import { useEffect, useState } from "react";
import { useBack } from "../lib/goBack";
import { useTranslation } from "../i18n";
import { LineIcon } from "../components/brand/AuthBrand";
import { PolicySheet } from "./Policy";
import { useSocialLogin } from "../hooks/socialLogin";
import { isNativeApp } from "../native/shell";
import type { PolicyId } from "../lib/policies";
import { Spinner } from "../components/ui/Spinner";
import { CloseIcon } from "../components/brand/Glyphs";

export { LINE_EMAIL_CONSENT_PATH } from "../hooks/loginFlow";
const PRIVACY_POLICY: PolicyId = "purchase-privacy";

/**
 * LINE's email notice (/login/line), shown each time the LINE button is
 * tapped and before LINE's own authorization screen. LINE releases the email
 * only to channels that explain its use this way; it is not the sign-up terms,
 * which a new member still accepts after the account is created. Only the
 * consent button leaves for LINE; X goes back without starting a sign-in.
 */
export function LineEmailConsent() {
  const { t } = useTranslation();
  const back = useBack();
  const social = useSocialLogin();
  const [policyOpen, setPolicyOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);

  function close() {
    // Opened from the welcome screen normally; a direct visit has no history.
    back("/welcome");
  }

  // Back from LINE's page restores this one from the back/forward cache
  // as it was left — mid-"leaving" — so take the button out of it.
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) setLeaving(false);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  async function agree() {
    if (leaving) return;
    setLeaving(true);
    try {
      await social.start("line");
      // The web leaves the page; the apps' sign-in sheet resolves here when
      // the member closes it, and the button must work again.
      if (isNativeApp()) setLeaving(false);
    } catch {
      setLeaving(false);
    }
  }

  return (
    <div className="screen sterms lcons">
      <div className="sterms__top">
        <button type="button" className="sterms__close" onClick={close} aria-label={t("lineConsent.closeA11y")}>
          <CloseIcon />
        </button>
      </div>

      <div className="sterms__scroll">
        <span className="lcons__badge" aria-hidden="true">
          <LineIcon size={40} />
        </span>
        <h1 className="sterms__title lcons__title">{t("lineConsent.title")}</h1>
        <div className="lcons__card">
          <p className="lcons__desc">{t("lineConsent.description")}</p>
          <button type="button" className="lcons__policy" onClick={() => setPolicyOpen(true)}>
            {t("lineConsent.privacyPolicy")}
          </button>
        </div>
      </div>

      <div className="sterms__foot">
        <button type="button" className="sterms__next" onClick={agree} disabled={leaving}>
          {leaving ? <Spinner size={20} stroke={2.5} /> : t("lineConsent.agree")}
        </button>
      </div>

      <PolicySheet id={policyOpen ? PRIVACY_POLICY : null} onClose={() => setPolicyOpen(false)} />
    </div>
  );
}
