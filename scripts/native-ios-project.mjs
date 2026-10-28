#!/usr/bin/env node
/**
 * Keeps native/ios/App/App.xcodeproj in step with native/app.identity.json
 * and with the native sources this repository adds to the Capacitor template.
 *
 *   node scripts/native-ios-project.mjs          rewrite the project file
 *   node scripts/native-ios-project.mjs --check  fail if it would change
 *
 * Xcode owns the project file and `cap sync` never touches these settings, so
 * without this a version bump in the identity file would reach Android
 * (build.gradle reads the file) and silently not iOS. Idempotent: running it
 * twice changes nothing the second time.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import xcode from "xcode";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const identity = JSON.parse(readFileSync(join(root, "native/app.identity.json"), "utf8"));
const projectPath = join(root, "native/ios/App/App.xcodeproj/project.pbxproj");
const check = process.argv.includes("--check");

const before = readFileSync(projectPath, "utf8");
const project = xcode.project(projectPath);
project.parseSync();

const TARGET = "App";
const appGroup = project.findPBXGroupKey({ path: "App" });
if (!appGroup) throw new Error("The App group is missing from the Xcode project.");

// ---- Build settings: identity, iPhone only, deployment target ----------
const settings = {
  PRODUCT_BUNDLE_IDENTIFIER: identity.appId,
  MARKETING_VERSION: identity.version,
  CURRENT_PROJECT_VERSION: String(identity.buildNumber),
  IPHONEOS_DEPLOYMENT_TARGET: identity.ios.deploymentTarget,
  // iPhone only. The layout is a phone's; on an iPad the system runs the
  // iPhone app as it is, which is better than a phone layout stretched to a
  // tablet — and an iPad build would need its own screenshots and review.
  TARGETED_DEVICE_FAMILY: "1",
  // Push (aps-environment) and Universal Links (associated domains).
  CODE_SIGN_ENTITLEMENTS: "App/App.entitlements",
};
for (const [key, value] of Object.entries(settings)) {
  // Quoted where the pbxproj format needs it (dots, commas).
  project.updateBuildProperty(key, /^[A-Za-z0-9_]+$/.test(value) ? value : `"${value}"`, null, TARGET);
}

// ---- Sources ------------------------------------------------------------
for (const file of ["HangyulShellPlugin.swift", "MainViewController.swift", "AppOriginGuard.swift"]) {
  if (!hasFileNamed(file)) project.addSourceFile(file, { target: project.findTargetKey(TARGET) }, appGroup);
}

// ---- Release guard ------------------------------------------------------
// A Release build never ships a development bundle (the local API over http,
// the WebView inspectable): native-build.json, which `cap sync` copies into
// App/public, must say production or staging. Android's twin is in
// native/android/app/build.gradle.
const GUARD_NAME = "Refuse a development web bundle in Release";
const GUARD_SCRIPT = [
  'if [ "$CONFIGURATION" != "Release" ]; then exit 0; fi',
  'INFO="$SRCROOT/App/public/native-build.json"',
  'ENV=$(/usr/bin/plutil -extract environment raw -o - "$INFO" 2>/dev/null || echo missing)',
  'case "$ENV" in production|staging) exit 0 ;; esac',
  "echo \"error: Release build of a '$ENV' web bundle: run npm run native:build -- --env production first.\"",
  "exit 1",
  // The project file's own escape for a line break inside a string.
].join("\\n");
const phases = project.hash.project.objects.PBXShellScriptBuildPhase ?? {};
const hasGuard = Object.entries(phases).some(([key, phase]) => key.endsWith("_comment") && phase === GUARD_NAME);
if (!hasGuard) {
  project.addBuildPhase([], "PBXShellScriptBuildPhase", GUARD_NAME, project.findTargetKey(TARGET), {
    shellPath: "/bin/sh",
    shellScript: GUARD_SCRIPT,
    // Declared, so the script may read it under user-script sandboxing.
    inputPaths: ['"$(SRCROOT)/App/public/native-build.json"'],
  });
}

// ---- Resources ----------------------------------------------------------
// (addResourceFile assumes a "Resources" group the Capacitor template lacks.)
if (!hasFileNamed("App.entitlements")) {
  // Referenced by CODE_SIGN_ENTITLEMENTS, not copied into the bundle.
  project.addFile("App.entitlements", appGroup, { lastKnownFileType: "text.plist.entitlements" });
}
if (!hasFileNamed("PrivacyInfo.xcprivacy")) {
  const file = project.addFile("PrivacyInfo.xcprivacy", appGroup, { lastKnownFileType: "text.xml" });
  file.uuid = project.generateUuid();
  file.target = project.findTargetKey(TARGET);
  project.addToPbxBuildFileSection(file);
  project.addToPbxResourcesBuildPhase(file);
}

// Localized Info.plist strings (app name and permission purpose strings).
const LANGUAGES = ["en", "ko"];
let variantGroup = project.findPBXVariantGroupKey({ name: "InfoPlist.strings" });
if (!variantGroup) {
  variantGroup = project.pbxCreateVariantGroup("InfoPlist.strings");
  project.addToPbxGroup(variantGroup, appGroup);
  const buildFile = { uuid: project.generateUuid(), fileRef: variantGroup, basename: "InfoPlist.strings" };
  project.addToPbxBuildFileSection(buildFile);
  project.addToPbxResourcesBuildPhase(buildFile);
}
const groupChildren = project.getPBXVariantGroupByKey(variantGroup).children.map((c) => c.comment);
for (const language of LANGUAGES) {
  project.addKnownRegion(language);
  if (!groupChildren.includes(language)) {
    const ref = project.generateUuid();
    project.hash.project.objects.PBXFileReference[ref] = {
      isa: "PBXFileReference",
      lastKnownFileType: "text.plist.strings",
      name: language,
      path: `${language}.lproj/InfoPlist.strings`,
      sourceTree: '"<group>"',
    };
    project.hash.project.objects.PBXFileReference[`${ref}_comment`] = language;
    project.getPBXVariantGroupByKey(variantGroup).children.push({ value: ref, comment: language });
  }
}

// The xcode package writes options it was not given as the literal word
// `undefined` (`explicitFileType = undefined;`), which Xcode would read as a
// file type; and it names a build file's phase in the comment from a field it
// leaves unset for these. Remove the one, name the other.
const objects = project.hash.project.objects;
for (const section of ["PBXFileReference", "PBXBuildFile"]) {
  for (const [key, entry] of Object.entries(objects[section])) {
    if (key.endsWith("_comment")) {
      if (typeof entry === "string" && entry.endsWith(" in undefined")) {
        objects[section][key] = entry.replace(/ in undefined$/, " in Resources");
      }
      continue;
    }
    for (const [prop, value] of Object.entries(entry)) {
      if (value === undefined || value === "undefined") delete entry[prop];
    }
  }
}

for (const [key, phase] of Object.entries(objects.PBXResourcesBuildPhase)) {
  if (key.endsWith("_comment")) continue;
  for (const file of phase.files) file.comment = file.comment?.replace(/ in undefined$/, " in Resources");
}

const after = project.writeSync();
if (check) {
  if (after !== before) {
    console.error("native/ios/App/App.xcodeproj is out of date: run `node scripts/native-ios-project.mjs`.");
    process.exit(1);
  }
  console.log("iOS project matches native/app.identity.json.");
} else if (after !== before) {
  writeFileSync(projectPath, after);
  console.log("Updated native/ios/App/App.xcodeproj.");
} else {
  console.log("iOS project already up to date.");
}

function hasFileNamed(name) {
  const refs = project.pbxFileReferenceSection();
  return Object.keys(refs).some((key) => !key.endsWith("_comment") && unquote(refs[key].path) === name);
}

function unquote(value) {
  return typeof value === "string" ? value.replace(/^"(.*)"$/, "$1") : value;
}
