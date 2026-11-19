import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "./lib/http";
import { installChunkReload } from "./lib/chunkReload";
import { installFocusModality } from "./lib/focusModality";
import { bootChannelTalk } from "./lib/channelTalk";
import { startNativeShell } from "./native/lifecycle";
import { startPush } from "./native/push";
import { QUERY_KEYS } from "./api/queries";
import { ToastProvider } from "./hooks/ToastProvider";
import { AuthProvider } from "./hooks/AuthProvider";
import { I18nProvider, loadLanguagePack } from "./i18n";
import { detectLanguage, loadStoredLanguage } from "./lib/language";
import { App } from "./App";
import "./styles/theme.css";
import "./styles/global.css";

// A screen chunk left behind by a deploy reloads the tab into the new build.
installChunkReload();
// The focus ring is for keyboard users only, never a touch launch (lib/focusModality).
installFocusModality();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => {
        // Never retry auth/validation errors; retry transient ones twice.
        if (err instanceof ApiError && err.status < 500 && err.status !== 429) return false;
        return count < 2;
      },
      refetchOnWindowFocus: false,
      staleTime: 15_000,
    },
  },
});

// The Android and iOS apps' back button, app links and lifecycle; nothing on the web.
startNativeShell();
// Their push listeners, before the first render so a tap that launched the
// app is not missed; a push arriving in the foreground refreshes the bell.
startPush(() => void queryClient.invalidateQueries({ queryKey: QUERY_KEYS.notifUnread }));

// Boot the ChannelTalk web SDK when configured (VITE_CHANNEL_TALK_PLUGIN_KEY);
// no-op otherwise. The FAQ support button opens the messenger via this SDK.
bootChannelTalk();

function render() {
  ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
      <QueryClientProvider client={queryClient}>
        {/* Outermost: everything below renders in the active language, which
            the signed-in account then sets (hooks/useAccountLanguage). */}
        <I18nProvider>
          <ToastProvider>
            <AuthProvider>
              <App />
            </AuthProvider>
          </ToastProvider>
        </I18nProvider>
      </QueryClientProvider>
    </React.StrictMode>,
  );
}

// The messages are one file per language (i18n/catalogs), so the launch
// language's — the same choice I18nProvider starts from — is fetched before
// the first render. It is small and comes from the app's own origin; should
// it still fail twice, the app opens anyway rather than staying blank.
const language = loadStoredLanguage() ?? detectLanguage();
void loadLanguagePack(language)
  .catch(() => loadLanguagePack(language))
  .catch(() => undefined)
  .then(render);
