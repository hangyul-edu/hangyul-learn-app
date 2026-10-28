import { useEffect, useState } from "react";
import { useBack } from "../lib/goBack";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { notifApi } from "../api/endpoints";
import { useToast } from "../hooks/toast";
import { useTranslation } from "../i18n";
import { Async } from "../components/ui/states";
import { BackChevronIcon } from "../components/brand/Glyphs";
import { ensureNativePermission } from "../native/permissions";
import { deviceNotificationState, registerAfterGrant } from "../native/push";
import { HangyulShell } from "../native/shell";
import type { NativePermissionState } from "../native/shell";

/**
 * Notification Settings (알림 설정) — two push-preference toggles.
 *
 * The service switch controls **push delivery only**: the backend still writes
 * the in-app notification record and gates only the external push on it (see
 * NotificationService._fanout_push). The marketing switch is the marketing
 * consent: without it a promotional notice creates neither an inbox row nor a
 * push (NotificationService.deliver_marketing). This screen never touches the
 * in-app notification list, history, or unread state.
 *
 * In the native apps a switch can only deliver while the phone lets the app
 * notify: turning either on asks for that permission (the app's explanation,
 * then the system's prompt), and while the phone has notifications off for
 * the app the screen says so and opens the app's system settings.
 */
type PushKey = "service_notifications" | "marketing";

function Switch({
  on,
  disabled,
  label,
  onToggle,
}: {
  on: boolean;
  disabled: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      className={`nset__switch ${on ? "is-on" : ""}`}
      disabled={disabled}
      onClick={onToggle}
    >
      <span className="nset__thumb" aria-hidden="true" />
    </button>
  );
}

export function Settings() {
  const back = useBack();
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useTranslation();

  const q = useQuery({ queryKey: ["notif-settings"], queryFn: notifApi.settings });
  const settings = q.data as Record<string, boolean> | undefined;
  // One save at a time, across both switches: each save PUTs the whole object,
  // so two in flight could land out of order (reverting the other switch), and
  // one's rollback would undo the other's flip.
  const [saving, setSaving] = useState(false);
  const device = useDeviceNotifications();

  async function toggle(key: PushKey) {
    if (!settings || saving) return;
    const previous = settings;
    const next = { ...settings, [key]: !settings[key] };
    // Turning a switch on in the app: the phone must let it notify too.
    if (next[key]) void device.ensure();
    // Optimistic: flip immediately, keeping the other toggle untouched.
    qc.setQueryData(["notif-settings"], next);
    setSaving(true);
    try {
      const saved = await notifApi.updateSettings(next);
      qc.setQueryData(["notif-settings"], saved);
    } catch {
      qc.setQueryData(["notif-settings"], previous); // roll back to the server value
      toast.error(t("notificationSettings.error"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="screen nset">
      <header className="nset__header">
        <button className="nset__back" onClick={() => back("/profile")} aria-label={t("common.back")}>
          <BackChevronIcon color="#262c31" />
        </button>
        <h1 className="nset__title">{t("notificationSettings.title")}</h1>
      </header>

      <div className="screen__body nset__body">
        {/* Render only once the saved values are loaded — never flash defaults
            — and offer a retry if they could not be loaded at all. */}
        <Async loading={q.isLoading} error={q.error} data={settings} onRetry={() => q.refetch()}>
          {(current) => (
            <>
              <div className="nset__row">
                <span className="nset__label">{t("notificationSettings.service")}</span>
                <Switch
                  on={!!current.service_notifications}
                  disabled={saving}
                  label={t("notificationSettings.service")}
                  onToggle={() => toggle("service_notifications")}
                />
              </div>
              <div className="nset__row">
                <span className="nset__label">{t("notificationSettings.marketing")}</span>
                <Switch
                  on={!!current.marketing}
                  disabled={saving}
                  label={t("notificationSettings.marketing")}
                  onToggle={() => toggle("marketing")}
                />
              </div>
              {device.state === "denied" && (current.service_notifications || current.marketing) && (
                <div className="nset__device" role="status">
                  <p className="nset__device-text">{t("notificationSettings.deviceOff")}</p>
                  <button
                    className="nset__device-action"
                    onClick={() => void HangyulShell.openAppSettings().catch(() => undefined)}
                  >
                    {t("notificationSettings.openSettings")}
                  </button>
                </div>
              )}
            </>
          )}
        </Async>
      </div>
    </div>
  );
}

/**
 * The phone's own notification permission for this app (native apps only;
 * null on the web or without push support). Read again whenever the app
 * comes back to the foreground, since that is where it is changed.
 */
function useDeviceNotifications() {
  const [state, setState] = useState<NativePermissionState | null>(null);
  useEffect(() => {
    let live = true;
    const read = async () => {
      const next = await deviceNotificationState();
      if (live) setState(next);
    };
    void read();
    const onVisible = () => document.visibilityState === "visible" && void read();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return {
    state,
    async ensure() {
      if (state === null || state === "granted") return;
      if (await ensureNativePermission("notifications")) await registerAfterGrant();
      setState(await deviceNotificationState());
    },
  };
}
