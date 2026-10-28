#!/usr/bin/env node
/**
 * Fails when a native file disagrees with native/app.identity.json.
 *
 *   node scripts/native-identity-check.mjs
 *
 * build.gradle, capacitor.config.ts and the Xcode project's build settings
 * (scripts/native-ios-project.mjs) read the identity file directly. These
 * cannot — Android resources and the manifest, Info.plist, the entitlements,
 * Gradle's shared SDK levels — so they repeat its values, and this keeps the
 * copies honest: a renamed scheme or domain that reached one platform and not
 * the other would break sign-in returns or invitation links on that one only.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");
const identity = JSON.parse(read("native/app.identity.json"));
const problems = [];

function expect(where, ok, what) {
  if (!ok) problems.push(`${where}: ${what}`);
}

// ---- Android ---------------------------------------------------------------
const strings = read("native/android/app/src/main/res/values/strings.xml");
for (const [name, value] of [
  ["package_name", identity.appId],
  ["custom_url_scheme", identity.urlScheme],
  ["app_name", identity.appName],
]) {
  const entry = new RegExp(`name="${name}"[^>]*>([^<]*)</string>`).exec(strings);
  expect("values/strings.xml", entry?.[1] === value, `${name} should be ${value}`);
}
expect(
  "values-ko/strings.xml",
  read("native/android/app/src/main/res/values-ko/strings.xml").includes(`>${identity.appNameKo}</string>`),
  `app_name should be ${identity.appNameKo}`,
);
const manifest = read("native/android/app/src/main/AndroidManifest.xml");
for (const host of [identity.webDomain, `www.${identity.webDomain}`]) {
  expect("AndroidManifest.xml", manifest.includes(`android:host="${host}"`), `App Links should claim ${host}`);
}
expect(
  "app/build.gradle",
  read("native/android/app/build.gradle").includes(`namespace = "${identity.appId}"`),
  `namespace should be ${identity.appId}`,
);
const variables = read("native/android/variables.gradle");
for (const [name, value] of [
  ["minSdkVersion", identity.android.minSdk],
  ["compileSdkVersion", identity.android.compileSdk],
  ["targetSdkVersion", identity.android.targetSdk],
]) {
  // Capacitor's own modules and plugins build against these.
  expect("variables.gradle", new RegExp(`${name} = ${value}\\b`).test(variables), `${name} should be ${value}`);
}

// ---- iOS -------------------------------------------------------------------
const plist = (path) =>
  JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", join(root, path)], { encoding: "utf8" }));
const info = plist("native/ios/App/App/Info.plist");
const schemes = (info.CFBundleURLTypes ?? []).flatMap((t) => t.CFBundleURLSchemes ?? []);
expect("Info.plist", schemes.includes(identity.urlScheme), `CFBundleURLSchemes should include ${identity.urlScheme}`);
expect(
  "Info.plist",
  info.CFBundleDisplayName === identity.appName,
  `CFBundleDisplayName should be ${identity.appName}`,
);
for (const [lang, name] of [
  ["en", identity.appName],
  ["ko", identity.appNameKo],
]) {
  const strings = read(`native/ios/App/App/${lang}.lproj/InfoPlist.strings`);
  expect(
    `${lang}.lproj/InfoPlist.strings`,
    strings.includes(`"CFBundleDisplayName" = "${name}";`),
    `display name ${name}`,
  );
}
const entitlements = plist("native/ios/App/App/App.entitlements");
const domains = entitlements["com.apple.developer.associated-domains"] ?? [];
for (const host of [identity.webDomain, `www.${identity.webDomain}`]) {
  expect(
    "App.entitlements",
    domains.includes(`applinks:${host}`),
    `associated domains should include applinks:${host}`,
  );
}

if (problems.length) {
  console.error(`Native files disagree with native/app.identity.json:\n  - ${problems.join("\n  - ")}`);
  process.exit(1);
}
console.log("Native files match native/app.identity.json.");
