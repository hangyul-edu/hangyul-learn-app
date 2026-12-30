import { defineConfig, devices } from "@playwright/test";

// The end-to-end tests drive the PRODUCTION build in a real browser. Every
// request it makes is answered here (e2e/support/app.ts): no test reaches the
// API, Toss, ChannelTalk or a social provider.
const PORT = 4973;
/** Never resolved: all its requests are answered by the tests. */
const API = "https://api.e2e.invalid";

export default defineConfig({
  testDir: "e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  fullyParallel: true,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    locale: "en-US",
    timezoneId: "Asia/Seoul",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "mobile", use: { ...devices["Pixel 7"] }, testIgnore: "desktop.spec.ts" },
    { name: "desktop", use: { ...devices["Desktop Chrome"] }, testMatch: "desktop.spec.ts" },
  ],
  webServer: {
    command: `npx vite build --outDir dist-e2e --emptyOutDir && node e2e/support/serve.mjs dist-e2e ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
    // Set here, not in a .env file, so a developer's .env.local cannot leak in.
    env: {
      VITE_API_BASE_URL: API,
      VITE_CHANNEL_TALK_PLUGIN_KEY: "e2e-plugin-key",
      VITE_WEB_APP_URL: "",
      VITE_NATIVE_URL_SCHEME: "",
      CSP_LIVEKIT_URL: "",
      VERCEL: "",
    },
  },
});
