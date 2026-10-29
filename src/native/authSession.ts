/**
 * Social sign-in in the native apps.
 *
 * The web app sends the whole page to the provider and back. An app cannot:
 * Google refuses OAuth inside an embedded WebView, and the provider's return
 * would land on the website rather than in the app. So the apps run the same
 * server-side flow in the system's sign-in session (ASWebAuthenticationSession
 * on iOS, a Custom Tab on Android), started with `client=native`; the API
 * then ends it at `<scheme>://auth/complete?…` with exactly the query the
 * website's /auth/complete would get, and this opens the app's own
 * /auth/complete with it. Everything after that — redeeming the code with
 * the verifier kept in this WebView's storage — is the web app's unchanged
 * AuthComplete screen. The verifier is what makes the scheme safe: another
 * app that registered the same scheme would receive a code it cannot redeem.
 */
import { NATIVE_URL_SCHEME } from "../lib/config";
import { openAppLink } from "./appLinks";
import { HangyulShell, pluginErrorCode } from "./shell";

/**
 * Run the sign-in at `url` and open the app's completion page with its
 * result (native/appLinks.ts, which opens each return once even when Android
 * also delivers it as an app link). Resolves without doing anything when the
 * member closes the sheet.
 */
export async function runNativeSignIn(url: string): Promise<void> {
  let returned: string;
  try {
    ({ url: returned } = await HangyulShell.authenticate({ url, callbackScheme: NATIVE_URL_SCHEME }));
  } catch (error) {
    if (pluginErrorCode(error) === "CANCELLED") return;
    throw error;
  }
  openAppLink(returned, "live");
}
