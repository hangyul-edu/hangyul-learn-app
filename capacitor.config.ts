import type { CapacitorConfig } from "@capacitor/cli";

import identity from "./native/app.identity.json";

/**
 * The native Android and iOS shells (Capacitor).
 *
 * The same React app as the web, **bundled** into each binary: `server.url`
 * is deliberately absent, so the WebView loads the app from the package and
 * not from a website. `npm run native:build -- --env <name>` (scripts/
 * native-build.mjs) builds it into `dist-native/` with that environment's
 * API address, checks that no secret (and, for production, no source map)
 * went in, and `cap sync` copies it into native/android and native/ios. A
 * release build of a development bundle is refused by both projects.
 *
 * The WebView's origin is `https://localhost` on Android and
 * `capacitor://localhost` on iOS. The API trusts both for CORS
 * (hangyul-api NATIVE_APP_ORIGINS): the app calls it cross-origin with a
 * Bearer token, as the web app does from its own domain.
 *
 * Native behaviour the web cannot provide lives in one plugin, HangyulShell
 * (native/android/.../HangyulShellPlugin.java, native/ios/App/App/
 * HangyulShellPlugin.swift; the web side is src/native/): screen-capture
 * protection for lecture video, permission state and the Settings shortcut,
 * the contacts read behind friend suggestions, the system sign-in session,
 * and keeping a Toss payment window inside the app.
 */
const config: CapacitorConfig = {
  appId: identity.appId,
  appName: identity.appName,
  webDir: "dist-native",

  android: {
    path: "native/android",
    // Release builds never mix http into the https://localhost page. A
    // development build talks to a backend on this machine over plain http
    // (`adb reverse`), which Chromium treats as a secure origin anyway.
    allowMixedContent: false,
    // The page is the app; nothing in it should be inspectable in a store
    // build. Debug builds stay inspectable through chrome://inspect.
    webContentsDebuggingEnabled: process.env.HANGYUL_NATIVE_ENV === "development",
    backgroundColor: "#FFFFFF",
  },

  ios: {
    path: "native/ios",
    // The layout reads env(safe-area-inset-*) itself (styles/theme.css).
    contentInset: "never",
    backgroundColor: "#FFFFFF",
    // Safari Web Inspector only for development builds.
    webContentsDebuggingEnabled: process.env.HANGYUL_NATIVE_ENV === "development",
    // Link previews would offer "Open in Safari" for in-app routes.
    allowsLinkPreview: false,
  },

  plugins: {
    PushNotifications: {
      // A push arriving while the app is open shows as a banner with sound,
      // as it would in the background (src/native/push.ts).
      presentationOptions: ["badge", "sound", "alert"],
    },
    SystemBars: {
      // Dark status-bar glyphs over the app's light screens.
      style: "LIGHT",
    },
  },
};

export default config;
