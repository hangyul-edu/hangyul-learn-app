import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { cspMetaPlugin } from "./src/csp";
import identity from "./native/app.identity.json";

// The dev server proxies /api → the backend so the browser never makes a
// cross-origin request in development (no CORS setup on the backend).
// The base URL used by the app is read from VITE_API_BASE_URL at build/runtime;
// when it is left empty the app talks to "/api" and relies on this proxy.
//
// The admin portal is not served here: it runs on its own server
// (hangyul-admin).
export default defineConfig(({ mode }) => {
  // Native builds (scripts/native-build.mjs) read their environment from
  // native/env only, so a developer's web .env.local never reaches an app.
  const envDir = process.env.HANGYUL_NATIVE_ENV ? "native/env" : process.cwd();
  const env = loadEnv(mode, envDir, "");
  const backend = env.VITE_DEV_BACKEND || "http://127.0.0.1:8000";
  requireApiUrlOnVercel(env);
  warnWithoutLivekitOnVercel(env);
  return {
    envDir,
    plugins: [
      react(),
      preloadLanguagePack(),
      appLinkFiles(env),
      // Last, so its check sees the page every other plugin has finished.
      cspMetaPlugin({
        apiBaseUrl: env.VITE_API_BASE_URL,
        livekitUrl: env.CSP_LIVEKIT_URL,
        channelTalk: Boolean((env.VITE_CHANNEL_TALK_PLUGIN_KEY ?? "").trim()),
      }),
    ],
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
      // No source maps in a release: "production" for the web, and
      // "native-production" for the store apps (scripts/native-build.mjs),
      // whose bundle anyone can unzip from the binary.
      sourcemap: !/(^|-)production$/.test(mode),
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

/** The Content-Security-Policy written into the page (src/csp.ts) lets
 * livekit-client reach only the LiveKit server named here. Without it the
 * speaking sessions cannot stream the microphone, so say so in the build log;
 * a deployment without LiveKit leaves it empty on purpose. */
function warnWithoutLivekitOnVercel(env: Record<string, string>): void {
  if (!env.VERCEL || (env.CSP_LIVEKIT_URL ?? "").trim()) return;
  console.warn(
    "CSP_LIVEKIT_URL is not set: the page's Content-Security-Policy will block LiveKit, so speaking practice " +
      "falls back to uploading recordings. Set it to the API's LIVEKIT_URL (e.g. wss://livekit.example.com).",
  );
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
    apply: "build",
    // After vite:build-html has emitted index.html, which this then edits.
    enforce: "post",
    configResolved(config) {
      base = config.base;
    },
    generateBundle(_options, bundle) {
      const html = bundle["index.html"];
      if (html?.type !== "asset" || typeof html.source !== "string") return;
      const packs: Record<string, string> = {};
      for (const [file, output] of Object.entries(bundle)) {
        const match = output.type === "chunk" && output.facadeModuleId?.match(/\/i18n\/locales\/pack\.([a-z]+)\.ts$/);
        if (match) packs[match[1]] = base + file;
      }
      if (Object.keys(packs).length === 0) return;
      const script =
        `(function(){var p=${JSON.stringify(packs)};var l=null;try{l=localStorage.getItem(${JSON.stringify(LANGUAGE_STORAGE_KEY)})}catch(e){}` +
        `if(!p[l]){l=null;var n=navigator.languages||[navigator.language];for(var i=0;i<n.length;i++){var b=String(n[i]||"").toLowerCase().split("-")[0];if(p[b]){l=b;break}}}` +
        `var h=p[l||"en"];if(h){var s=document.createElement("link");s.rel="modulepreload";s.href=h;document.head.appendChild(s)}})();`;
      // A file, not an inline script: the Content-Security-Policy allows no
      // inline script (src/csp.ts). Named by content like every other asset,
      // so it is cached as immutable with them.
      const fileName = `assets/preload-language-${createHash("sha256").update(script).digest("hex").slice(0, 8)}.js`;
      this.emitFile({ type: "asset", fileName, source: script });
      // async: it only adds a hint, so it must never hold up parsing.
      html.source = html.source.replace("</head>", `  <script async src="${base}${fileName}"></script>\n  </head>`);
    },
  };
}

/**
 * The website's half of the apps' link claims (Android App Links, iOS
 * Universal Links; native/app.identity.json `webDomain`): friend invitations
 * shared as https://<site>/friend/invite/… open in the app when it is
 * installed, but only if the site vouches for the app. Both files name the
 * app's signing identity, which only the store consoles know, so they are
 * written only when the build is given it — APPLE_TEAM_ID (Apple Developer
 * → Membership) and ANDROID_CERT_SHA256 (Play Console → App integrity → App
 * signing key certificate, SHA-256; comma-separated for several). Without
 * them nothing is emitted and invitation links open the website, as before.
 * Build only.
 */
function appLinkFiles(env: Record<string, string>): Plugin {
  const team = (env.APPLE_TEAM_ID ?? "").trim();
  const fingerprints = (env.ANDROID_CERT_SHA256 ?? "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter(Boolean);
  return {
    name: "hangyul:app-link-files",
    apply: "build",
    generateBundle() {
      if (team) {
        const association = {
          applinks: {
            details: [
              {
                appIDs: [`${team}.${identity.appId}`],
                components: [{ "/": "/friend/invite/*", comment: "Friend invitations open in the app." }],
              },
            ],
          },
        };
        this.emitFile({
          type: "asset",
          fileName: ".well-known/apple-app-site-association",
          source: JSON.stringify(association, null, 2) + "\n",
        });
      }
      if (fingerprints.length) {
        const statements = [
          {
            relation: ["delegate_permission/common.handle_all_urls"],
            target: { namespace: "android_app", package_name: identity.appId, sha256_cert_fingerprints: fingerprints },
          },
        ];
        this.emitFile({
          type: "asset",
          fileName: ".well-known/assetlinks.json",
          source: JSON.stringify(statements, null, 2) + "\n",
        });
      }
    },
  };
}
