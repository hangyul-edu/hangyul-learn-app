/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Base URL of the Hangyul API, e.g. "https://api.talkhangyul.com". Empty → "/api" (dev proxy). */
  readonly VITE_API_BASE_URL?: string;
  /** ChannelTalk web SDK plugin key. Empty → the web SDK is not booted. */
  readonly VITE_CHANNEL_TALK_PLUGIN_KEY?: string;
  /**
   * The web app's public origin (the API's SOCIAL_WEB_APP_URL), e.g.
   * "https://app.talkhangyul.com". Native builds only, where the page's own origin
   * is the WebView's (capacitor://localhost) and so cannot be shared or used
   * as a payment window's return address. Empty on the web.
   */
  readonly VITE_WEB_APP_URL?: string;
  /** The native app's URL scheme (native/app.identity.json). Native builds only. */
  readonly VITE_NATIVE_URL_SCHEME?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
