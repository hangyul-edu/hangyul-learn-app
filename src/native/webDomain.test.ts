/// <reference types="node" />
/**
 * The learner app is served at app.talkhangyul.com only: talkhangyul.com is
 * the marketing website, which has neither /friend/invite/… nor
 * /auth/complete. Regression: the store apps built invitation links, claimed
 * links and returned from Toss on the bare domain.
 */
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import identity from "../../native/app.identity.json";
import { publicWebOrigin } from "../lib/config";
import { websiteInvitePath } from "./appLinks";

const read = (path: string) => readFileSync(`${process.cwd()}/${path}`, "utf8");
const DOMAIN = "app.talkhangyul.com";

afterEach(() => vi.unstubAllEnvs());

describe("the website the store apps belong to", () => {
  it("is the learner app's own domain", () => {
    expect(identity.webDomain).toBe(DOMAIN);
  });

  it("is where the store build's invitation links point, and the apps take them back", () => {
    const env = parseEnv(read("native/env/.env.native-production"));
    vi.stubEnv("VITE_WEB_APP_URL", env.VITE_WEB_APP_URL ?? "");
    expect(publicWebOrigin()).toBe(`https://${DOMAIN}`);
    const link = `${publicWebOrigin()}/friend/invite/t1`;
    expect(websiteInvitePath(link, publicWebOrigin())).toBe("/friend/invite/t1");
  });

  it("is the one host both platforms claim links for", () => {
    const manifest = read("native/android/app/src/main/AndroidManifest.xml");
    expect([...manifest.matchAll(/android:host="([^"]+)"/g)].map((m) => m[1])).toEqual([DOMAIN]);
    const entitlements = read("native/ios/App/App/App.entitlements");
    expect([...entitlements.matchAll(/applinks:([^<]+)/g)].map((m) => m[1])).toEqual([DOMAIN]);
  });
});
