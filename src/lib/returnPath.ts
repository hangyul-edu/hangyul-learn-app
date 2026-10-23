/* A signed-out visit to a member screen (a friend invitation someone shared,
   a notice, a lecture) goes to the welcome screen first. The address is kept
   for this tab so that, once sign-in (and any setup step) is done, the member
   lands where the link pointed instead of on Home. sessionStorage, because a
   social sign-in leaves the app and comes back with a reload. */
const KEY = "hangyul.return-path.v1";

/** Only an address inside this app: one leading "/", never "//host". Setup
 *  and signup steps are routed by the sign-in itself, not resumed. */
function isResumable(path: string): boolean {
  return (
    path.startsWith("/") &&
    !path.startsWith("//") &&
    !path.startsWith("/\\") &&
    !path.startsWith("/setup") &&
    !path.startsWith("/signup")
  );
}

export function rememberReturnPath(path: string): void {
  if (!isResumable(path)) return;
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    /* storage unavailable: sign-in ends on Home */
  }
}

/** Read and forget where a finished sign-in should lead, or null for Home. */
export function takeReturnPath(): string | null {
  try {
    const path = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return path && isResumable(path) ? path : null;
  } catch {
    return null;
  }
}
