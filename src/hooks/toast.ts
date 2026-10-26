import { createContext, useContext } from "react";

/** `notice`: Figma cp_G_03_toast — icon-less and centred, in its one-line
 *  (335x37) or, for a message with a line break, two-line (300x57) variant. */
export type ToastKind = "default" | "success" | "error" | "notice";
export interface ToastOptions {
  /** Show the leading status icon (default true; pass false for a clean message). */
  icon?: boolean;
  /** Visible time in ms before auto-dismiss (default 3000). */
  duration?: number;
}
export interface ToastCtx {
  show: (message: string, kind?: ToastKind, opts?: ToastOptions) => void;
  success: (m: string) => void;
  error: (m: string) => void;
}

export const ToastContext = createContext<ToastCtx | null>(null);

export function useToast(): ToastCtx {
  const c = useContext(ToastContext);
  if (!c) throw new Error("useToast must be used within ToastProvider");
  return c;
}
