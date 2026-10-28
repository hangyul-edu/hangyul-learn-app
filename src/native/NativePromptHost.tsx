import { useSyncExternalStore } from "react";
import { ConfirmDialog } from "../components/ui/Modal";
import { useTranslation } from "../i18n";
import type { TranslationKey } from "../i18n";
import { currentNativePrompt, subscribeNativePrompt } from "./permissions";
import type { NativePromptKind } from "./permissions";
import type { NativePermission } from "./shell";

type Copy = { title: TranslationKey; allow: TranslationKey } & Record<NativePromptKind, TranslationKey>;

/** Figma cp_G_01_modals permission frames: contacts 1681:27829 (EN
 *  1681:28051), notifications 1681:27862 (1681:28001), microphone
 *  1565:25050 (1681:28062). */
const COPY: Record<NativePermission, Copy> = {
  microphone: {
    title: "nativePermission.microphoneTitle",
    explain: "nativePermission.microphoneExplain",
    blocked: "nativePermission.microphoneBlocked",
    allow: "nativePermission.microphoneAllow",
  },
  contacts: {
    title: "nativePermission.contactsTitle",
    explain: "nativePermission.contactsExplain",
    blocked: "nativePermission.contactsBlocked",
    allow: "nativePermission.contactsAllow",
  },
  notifications: {
    title: "nativePermission.notificationsTitle",
    explain: "nativePermission.notificationsExplain",
    blocked: "nativePermission.notificationsBlocked",
    allow: "nativePermission.notificationsAllow",
  },
};

/**
 * The app's own permission dialog (native apps only; see permissions.ts):
 * why a permission is needed, before the system asks, or how to turn a
 * refused one back on. The permission frames are the cp_G_01_modals
 * component (ConfirmDialog: Close on bgray.400, the action on Brand 1, both
 * 136 wide) with the box's own drop shadow. Rendered in the app frame so it
 * stacks over any screen, sheet or dialog that asked.
 */
export function NativePromptHost() {
  const prompt = useSyncExternalStore(subscribeNativePrompt, currentNativePrompt, () => null);
  const { t } = useTranslation();
  if (!prompt) return null;
  const copy = COPY[prompt.permission];
  return (
    <ConfirmDialog
      open
      className="dialog--elevated"
      title={t(copy.title)}
      text={t(copy[prompt.kind])}
      cancelLabel={t("nativePermission.close")}
      confirmLabel={t(prompt.kind === "blocked" ? "nativePermission.openSettings" : copy.allow)}
      onCancel={() => prompt.answer(false)}
      onConfirm={() => prompt.answer(true)}
    />
  );
}
