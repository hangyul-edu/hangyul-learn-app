import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// The dev server proxies /api → the backend so the browser never makes a
// cross-origin request in development (no CORS setup on the backend).
// The base URL used by the app is read from VITE_API_BASE_URL at build/runtime;
// when it is left empty the app talks to "/api" and relies on this proxy.
//
// The admin portal is not served here: it runs on its own server
// (hangyul-admin).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backend = env.VITE_DEV_BACKEND || "http://127.0.0.1:8000";
  requireApiUrlOnVercel(env);
  return {
    plugins: [react(), preloadLanguagePack()],
    server: {
      port: 5173,
      proxy: {
        "/api": {
          target: backend,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api/, ""),
        },
      },
    },
    build: {
      outDir: "dist",
      sourcemap: mode !== "production",
      // The app's own chunks are all under 150 kB (screens load on demand,
      // App.tsx). Only two third-party libraries exceed Vite's 500 kB
      // default, each already fetched only when first needed and not
      // splittable further: hls.js (~593 kB, lecture video on browsers
      // without native HLS) and livekit-client (~577 kB, the speaking
      // sessions). The limit sits just above them so a new oversized app
      // chunk still warns.
      chunkSizeWarningLimit: 600,
    },
  };
});

/** On Vercel the API is another domain. Without its address the build would
 * fall back to "/api" on the app's own domain, where the SPA rewrite answers
 * every API call with index.html — so fail the build instead. */
function requireApiUrlOnVercel(env: Record<string, string>): void {
  if (!env.VERCEL) return;
  const url = (env.VITE_API_BASE_URL ?? "").trim();
  if (!/^https:\/\/[^/]/.test(url)) {
    throw new Error(
      `VITE_API_BASE_URL must be the API's https URL (e.g. https://api.example.com) in the Vercel project's ` +
        `environment variables; got ${url ? JSON.stringify(url) : "nothing"}.`,
    );
  }
}

/**
 * Starts fetching the launch language's message pack alongside the entry
 * chunk. The packs are separate chunks (src/i18n/catalogs) that main.tsx
 * loads before the first render; without this hint the fetch only starts
 * once the entry has run, one round trip later. The inline script repeats
 * lib/language's choice (the stored language, else the browser's, else
 * English); a mismatch would only waste a preload, never change what the
 * app shows. Build only: the dev server has no bundle.
 */
function preloadLanguagePack(): Plugin {
  const LANGUAGE_STORAGE_KEY = "hangyul.language.v1";
  let base = "/";
  return {
    name: "hangyul:preload-language-pack",
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        if (!ctx.bundle) return html;
        const packs: Record<string, string> = {};
        for (const [file, output] of Object.entries(ctx.bundle)) {
          const match = output.type === "chunk" && output.facadeModuleId?.match(/\/i18n\/locales\/pack\.([a-z]+)\.ts$/);
          if (match) packs[match[1]] = base + file;
        }
        if (Object.keys(packs).length === 0) return html;
        const script =
          `(function(){var p=${JSON.stringify(packs)};var l=null;try{l=localStorage.getItem(${JSON.stringify(LANGUAGE_STORAGE_KEY)})}catch(e){}` +
          `if(!p[l]){l=null;var n=navigator.languages||[navigator.language];for(var i=0;i<n.length;i++){var b=String(n[i]||"").toLowerCase().split("-")[0];if(p[b]){l=b;break}}}` +
          `var h=p[l||"en"];if(h){var s=document.createElement("link");s.rel="modulepreload";s.href=h;document.head.appendChild(s)}})();`;
        return {
          html,
          tags: [{ tag: "script", injectTo: "head-prepend", children: script }],
        };
      },
    },
  };
}
