#!/usr/bin/env node
/**
 * Builds the web app for the Android and iOS apps and copies it into both.
 *
 *   npm run native:build -- --env development|staging|production
 *
 * 1. Reads the environment from native/env/.env.native-<env> (+ `.local`),
 *    never from the web's .env files, and checks it: the API and website
 *    addresses are present and https outside development, LiveKit is
 *    wss, and no VITE_ variable outside the known public ones exists —
 *    Vite compiles every VITE_ value into the bundle, so an unknown one is
 *    refused rather than shipped.
 * 2. Type-checks and builds into dist-native/ (vite --mode native-<env>).
 * 3. Scans the output for anything secret: private keys, Toss secret keys,
 *    cloud and AI provider keys, and — when ../hangyul-api/.env is present —
 *    the API's own secret values (compared, never printed).
 * 4. `cap sync` copies it into native/android and native/ios, and the iOS
 *    project is brought in line with native/app.identity.json.
 *
 * Only then are the native projects built (npm run native:android / :ios,
 * or Android Studio / Xcode).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENVIRONMENTS = ["development", "staging", "production"];
const PUBLIC_VARIABLES = new Set([
  "VITE_API_BASE_URL",
  "VITE_WEB_APP_URL",
  "VITE_CHANNEL_TALK_PLUGIN_KEY",
  "VITE_NATIVE_URL_SCHEME",
]);
const OUT_DIR = "dist-native";

const args = process.argv.slice(2);
const envName = valueOf("--env");
const skipSync = args.includes("--no-sync");
if (!ENVIRONMENTS.includes(envName))
  fail(`--env must be one of ${ENVIRONMENTS.join(", ")}; got ${envName ?? "nothing"}.`);

const identity = JSON.parse(readFileSync(join(root, "native/app.identity.json"), "utf8"));
const mode = `native-${envName}`;
const envDir = join(root, "native/env");
if (!existsSync(join(envDir, `.env.${mode}`)) && !existsSync(join(envDir, `.env.${mode}.local`))) {
  fail(`native/env/.env.${mode} is missing${envName === "staging" ? " (copy .env.native-staging.example)" : ""}.`);
}
// The files alone, in Vite's order (`.local` wins). Not Vite's loadEnv, which
// also folds in variables exported in the shell: the build below removes
// those, so checking them would check values that are never built.
const fileEnv = {
  ...readEnvFile(join(envDir, `.env.${mode}`)),
  ...readEnvFile(join(envDir, `.env.${mode}.local`)),
};

// ---- 1. the environment ----------------------------------------------------
const problems = [];
for (const name of Object.keys(fileEnv)) {
  if (name.startsWith("VITE_") && !PUBLIC_VARIABLES.has(name)) {
    problems.push(`${name} is not a known public variable; every VITE_ value is compiled into the app.`);
  }
}
const development = envName === "development";
const loopback = (url) => /^(https?|wss?):\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?(\/|$)/.test(url);
checkUrl("VITE_API_BASE_URL", true, ["https:"], ["http:"]);
checkUrl("VITE_WEB_APP_URL", true, ["https:"], ["http:"]);
checkUrl("CSP_LIVEKIT_URL", false, ["wss:"], ["ws:"]);
if (problems.length) fail(`native/env/.env.${mode}:\n  - ${problems.join("\n  - ")}`);
if (!fileEnv.CSP_LIVEKIT_URL) {
  console.warn(`warning: CSP_LIVEKIT_URL is empty for ${envName}: speaking practice will record and upload.`);
}

// ---- 2. build ------------------------------------------------------------
const buildEnv = {
  ...process.env,
  HANGYUL_NATIVE_ENV: envName,
  VITE_NATIVE_URL_SCHEME: identity.urlScheme,
};
// A variable exported in the shell would beat the file: the file decides.
for (const name of [...PUBLIC_VARIABLES, "CSP_LIVEKIT_URL"]) {
  if (name !== "VITE_NATIVE_URL_SCHEME") delete buildEnv[name];
}
run("npx", ["tsc", "--noEmit"], buildEnv);
run("npx", ["vite", "build", "--mode", mode, "--outDir", OUT_DIR, "--emptyOutDir"], buildEnv);

// ---- 2b. a release policy loads nothing over plain http --------------------
// Only a development bundle may name a local http API (its media included,
// src/csp.ts); staging and production pages must be https/wss-only.
if (!development) {
  const page = readFileSync(join(root, OUT_DIR, "index.html"), "utf8");
  const csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(page)?.[1] ?? "";
  const plain = csp.split(/[\s;]+/).filter((source) => /^(http|ws):\/\//.test(source));
  if (!csp) fail(`${OUT_DIR}/index.html has no Content-Security-Policy <meta>.`);
  if (plain.length) fail(`the ${envName} page's Content-Security-Policy allows plain http/ws: ${plain.join(", ")}`);
}

// ---- 3. nothing secret in the bundle --------------------------------------
const SECRET_PATTERNS = [
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["a Toss Payments secret key", /\b(live|test)_g?sk_[A-Za-z0-9]{8,}/],
  ["an AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
  ["an Anthropic API key", /\bsk-ant-[A-Za-z0-9_-]{16,}/],
  ["an OpenAI API key", /\bsk-(proj-)?[A-Za-z0-9_-]{32,}/],
  ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["an ElevenLabs/other bearer secret", /\bBearer [A-Za-z0-9._-]{30,}/],
];
const apiSecrets = readApiSecrets();
const findings = [];
for (const file of walk(join(root, OUT_DIR))) {
  // A release ships no source maps (vite.config.ts): they would put the whole
  // source, comments included, into every installed app.
  if (envName === "production" && file.endsWith(".map")) findings.push(`${file.slice(root.length + 1)}: a source map`);
  if (!/\.(js|html|css|json|map|txt)$/.test(file)) continue;
  const text = readFileSync(file, "utf8");
  const shown = file.slice(root.length + 1);
  for (const [what, pattern] of SECRET_PATTERNS) if (pattern.test(text)) findings.push(`${shown}: ${what}`);
  for (const { name, value } of apiSecrets) if (text.includes(value)) findings.push(`${shown}: the API's ${name}`);
}
if (findings.length) fail(`secret material in ${OUT_DIR}/ — nothing was synced:\n  - ${findings.join("\n  - ")}`);
console.log(
  `No secrets in ${OUT_DIR}/ (${SECRET_PATTERNS.length} patterns` +
    (apiSecrets.length ? `, ${apiSecrets.length} API secret values` : ", API .env not found") +
    ").",
);

writeFileSync(
  join(root, OUT_DIR, "native-build.json"),
  JSON.stringify(
    {
      environment: envName,
      apiBaseUrl: fileEnv.VITE_API_BASE_URL,
      webAppUrl: fileEnv.VITE_WEB_APP_URL,
      livekit: Boolean(fileEnv.CSP_LIVEKIT_URL),
      version: identity.version,
      buildNumber: identity.buildNumber,
      commit: gitCommit(),
    },
    null,
    2,
  ) + "\n",
);

// ---- 4. into the native projects ------------------------------------------
if (!skipSync) {
  run("npx", ["cap", "sync"], buildEnv);
  run("node", ["scripts/native-ios-project.mjs"], buildEnv);
}
console.log(`Native ${envName} build ready${skipSync ? " (not synced)" : " in native/android and native/ios"}.`);

// ---------------------------------------------------------------------------

function checkUrl(name, required, secure, devOnly) {
  const value = (fileEnv[name] ?? "").trim();
  if (!value) {
    if (required) problems.push(`${name} is required.`);
    return;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    problems.push(`${name} must be an absolute URL; got ${JSON.stringify(value)}.`);
    return;
  }
  if (secure.includes(url.protocol)) return;
  if (devOnly.includes(url.protocol) && development && loopback(value)) return;
  problems.push(
    `${name} must use ${secure.join("/")}` +
      `${development ? ` (or ${devOnly.join("/")} to this machine)` : ""}; got ${JSON.stringify(value)}.`,
  );
}

/** Values of the API's secret settings, to prove none reached the bundle. */
function readApiSecrets() {
  const secrets = [];
  for (const [name, value] of Object.entries(readEnvFile(join(root, "../hangyul-api/.env")))) {
    if (!/(SECRET|PASSWORD|PRIVATE|TOKEN|_KEY|DSN|DB_URL|DATABASE_URL)/.test(name)) continue;
    // Short or placeholder values would match by accident, and a public
    // client key is meant to be in the app.
    if (value.length >= 12 && !/CLIENT_KEY|PLUGIN_KEY|PUBLIC/.test(name)) secrets.push({ name, value });
  }
  return secrets;
}

/** A dotenv file's variables (quotes, `export` and comments as dotenv reads them); {} when absent. */
function readEnvFile(path) {
  return existsSync(path) ? { ...parseEnv(readFileSync(path, "utf8")) } : {};
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

function gitCommit() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

function run(command, commandArgs, env) {
  execFileSync(command, commandArgs, { cwd: root, env, stdio: "inherit" });
}

function valueOf(flag) {
  const i = args.indexOf(flag);
  if (i >= 0) return args[i + 1];
  const inline = args.find((a) => a.startsWith(`${flag}=`));
  return inline?.slice(flag.length + 1);
}

function fail(message) {
  console.error(`native-build: ${message}`);
  process.exit(1);
}
