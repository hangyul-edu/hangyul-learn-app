import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Dates are shown in the device's timezone; the expected ones are Korea's. CI
// and Vercel run in UTC, so the zone is set before any worker starts.
process.env.TZ = "Asia/Seoul";

// Frontend unit/component test runner. Kept separate from vite.config.ts so the
// production build config stays untouched. jsdom + Testing Library; tests mock
// the network boundary (src/api) and never hit a real backend.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    css: false,
    // For a busy build machine; an ordinary test takes milliseconds.
    testTimeout: 30_000,
    // The tests also run inside the Vercel build, whose production settings
    // (and a developer's .env.local) must not change what they see.
    env: {
      VITE_API_BASE_URL: "",
      VITE_CHANNEL_TALK_PLUGIN_KEY: "",
      VITE_WEB_APP_URL: "",
      VITE_NATIVE_URL_SCHEME: "",
    },
  },
});
