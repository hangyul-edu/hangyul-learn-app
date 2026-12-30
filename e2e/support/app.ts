import { readFileSync } from "node:fs";
import { test as base, expect, type Page, type Request, type Route } from "@playwright/test";
import { findEndpoint, validateValue } from "../../scripts/api-contract.mjs";
import { memberDefaults } from "./data";

export const API = "https://api.e2e.invalid";

type Json = Record<string, unknown> | unknown[] | string | number | boolean | null;
export type Call = {
  method: string;
  path: string;
  query: Record<string, string>;
  body: Record<string, unknown> | null;
  token: string | null;
};
/** A mocked answer: the success body, or a status with one. `undefined` = no body. */
export type Reply = { status: number; body?: unknown; code?: string; details?: Record<string, unknown> };
export type Handler = (call: Call) => Reply | Promise<Reply>;

const contract = JSON.parse(readFileSync(new URL("../../contract/api-contract.json", import.meta.url), "utf8"));

export const ok = (body?: unknown, status = body === undefined ? 204 : 200): Reply => ({ status, body });
/** A refusal, as the API words one (RFC 7807 plus `code`). */
export const refuse = (status: number, code: string, details?: Record<string, unknown>): Reply => ({
  status,
  code,
  details,
});

/**
 * The API, ChannelTalk, Toss and the font CDN, as one page sees them. Whatever
 * is not mocked, does not fit the contract, or goes wrong in the page is a
 * problem, and any problem fails the test (the `api` fixture).
 */
export class MockApi {
  readonly calls: Call[] = [];
  problems: string[] = [];
  /** The social provider's page or Toss's, when the app left for it. */
  readonly departures: string[] = [];
  private handlers = new Map<string, Handler>();

  constructor(private readonly page: Page) {}

  /** Answer `"METHOD /path/{param}"` (as the contract writes it). */
  on(endpoint: string, reply: Reply | Handler): this {
    const [method, path] = endpoint.split(" ");
    if (!contract.endpoints.some((e: { method: string; path: string }) => e.method === method && e.path === path)) {
      throw new Error(`${endpoint} is not in contract/api-contract.json`);
    }
    this.handlers.set(endpoint, typeof reply === "function" ? reply : () => reply);
    return this;
  }

  /** Everything the shell and the main screens read for a signed-in member. */
  asMember(): this {
    for (const [endpoint, body] of Object.entries(memberDefaults())) {
      // What the test itself mocked wins, whichever came first.
      if (this.handlers.has(endpoint)) continue;
      this.on(endpoint, body === undefined ? ok() : ok(body, successOf(endpoint)));
    }
    return this;
  }

  callsTo(endpoint: string): Call[] {
    const [method, template] = endpoint.split(" ");
    const pattern = new RegExp(`^${template.replace(/\{[^}]+\}/g, "[^/]+")}$`);
    return this.calls.filter((c) => c.method === method && pattern.test(c.path));
  }

  async install(): Promise<void> {
    const { page } = this;
    page.on("pageerror", (error) => this.problems.push(`uncaught error: ${error.message}`));
    page.on("console", (message) => {
      if (message.type() !== "error") return;
      const text = message.text();
      // The browser logs every 4xx answer; those are the tests' own refusals.
      if (/^Failed to load resource/.test(text)) return;
      this.problems.push(`console error: ${text}`);
    });
    await page.route("**/*", (route) => this.route(route));
  }

  private async route(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === new URL(API).origin) return this.answer(route, request, url);
    if (url.hostname === "localhost") return route.continue();
    if (url.hostname === "cdn.jsdelivr.net") return route.fulfill({ contentType: "text/css", body: "" });
    if (url.href === "https://js.tosspayments.com/v2/standard") {
      return route.fulfill({ contentType: "text/javascript", body: TOSS_SDK });
    }
    if (url.href === "https://cdn.channel.io/plugin/ch-plugin-web.js") {
      return route.fulfill({ contentType: "text/javascript", body: CHANNEL_SDK });
    }
    if (url.hostname === "toss.e2e.invalid") {
      this.departures.push(url.href);
      return route.fulfill({ contentType: "text/html", body: "<title>Toss window</title>" });
    }
    this.problems.push(`request to ${url.href}, which no test may reach`);
    return route.abort();
  }

  private async answer(route: Route, request: Request, url: URL): Promise<void> {
    const method = request.method();
    // Social sign-in leaves the app for the API's own page.
    if (request.isNavigationRequest()) {
      this.departures.push(url.href);
      return route.fulfill({ contentType: "text/html", body: "<title>Provider</title>" });
    }
    const title = `${method} ${url.pathname}`;
    const endpoint = findEndpoint(contract, method, url.pathname);
    const cors = { "access-control-allow-origin": "*" };
    if (!endpoint) {
      this.problems.push(`${title}: not in the contract`);
      return route.fulfill({ status: 404, headers: cors, json: {} });
    }
    const isJson = (request.headers()["content-type"] ?? "").includes("json");
    const call: Call = {
      method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body: isJson ? request.postDataJSON() : null,
      token: request.headers().authorization?.replace(/^Bearer /, "") ?? null,
    };
    this.calls.push(call);
    const wrong: string[] = [];
    if (endpoint.bearer && !call.token) wrong.push("sent without the token");
    if (call.body) wrong.push(...validateValue(endpoint.request ?? "null", call.body, "request"));
    for (const name of Object.keys(call.query)) {
      if (!endpoint.query?.fields?.[name]) wrong.push(`query.${name}: not in the contract`);
    }

    if (endpoint.path === "/events/stream" && !this.handlers.has("GET /events/stream")) {
      this.problems.push(...wrong.map((w) => `${title}: ${w}`));
      return; // Stays open, as the stream does; the page closes it.
    }
    const handler = this.handlers.get(`${method} ${endpoint.path}`);
    if (!handler) {
      this.problems.push(`${title}: not mocked`);
      return route.fulfill({ status: 500, headers: cors, json: { code: "not_mocked" } });
    }
    const reply = await handler(call);
    if (reply.code) {
      const json = { type: "about:blank", status: reply.status, code: reply.code, detail: "", details: reply.details };
      this.problems.push(...wrong.map((w) => `${title}: ${w}`));
      return route.fulfill({ status: reply.status, headers: cors, json });
    }
    if (!endpoint.status.includes(reply.status)) wrong.push(`mocked with ${reply.status}, not ${endpoint.status}`);
    if (reply.body !== undefined) wrong.push(...validateValue(endpoint.response ?? "any", reply.body, "mock"));
    else if (endpoint.response) wrong.push("mocked without the body the API sends");
    this.problems.push(...wrong.map((w) => `${title}: ${w}`));
    return reply.body === undefined
      ? route.fulfill({ status: reply.status, headers: cors })
      : route.fulfill({ status: reply.status, headers: cors, json: reply.body as Json });
  }
}

function successOf(endpoint: string): number {
  const [method, path] = endpoint.split(" ");
  return contract.endpoints.find((e: { method: string; path: string }) => e.method === method && e.path === path)
    ?.status[0];
}

/** Toss's v2 SDK: "opens the window" by leaving for a page that records what it was given. */
const TOSS_SDK = `window.TossPayments = (clientKey) => ({ payment: ({ customerKey }) => ({
  requestBillingAuth: async (request) => {
    const query = new URLSearchParams({ clientKey, customerKey, ...request });
    location.assign("https://toss.e2e.invalid/window?" + query);
  } }) });`;

/** ChannelTalk: replays the queue and remembers the commands. */
const CHANNEL_SDK = `(() => { const queued = window.ChannelIO?.q ?? [];
  window.channelCommands = [];
  const run = (args) => { window.channelCommands.push(args[0]);
    const done = args[args.length - 1]; if (typeof done === "function") done(null, {}); };
  window.ChannelIO = (...args) => run(args);
  queued.forEach((args) => run([...args])); })();`;

export const SESSION = { accessToken: "access-1", refreshToken: "refresh-1" };

type Fixtures = {
  api: MockApi;
  /** Open the app at `path`, already signed in, in English. */
  openSignedIn: (path: string) => Promise<void>;
  /** The app's language, already chosen (skips the first-run picker). */
  chooseLanguage: (language: "en" | "ko") => Promise<void>;
};

export const test = base.extend<Fixtures>({
  api: [
    async ({ page }, use) => {
      const api = new MockApi(page);
      await api.install();
      await use(api);
      expect(api.problems, "problems in the page or its requests").toEqual([]);
    },
    { auto: true },
  ],
  chooseLanguage: async ({ page }, use) => {
    await use(async (language) => {
      await page.addInitScript((l) => {
        // Only at the start: a test may change it and reload.
        if (location.hostname === "localhost" && !localStorage.getItem("hangyul.language.v1")) {
          localStorage.setItem("hangyul.language.v1", l);
        }
      }, language);
    });
  },
  openSignedIn: async ({ page, api, chooseLanguage }, use) => {
    await use(async (path) => {
      api.asMember();
      await chooseLanguage("en");
      await page.addInitScript((session) => {
        if (location.hostname !== "localhost" || sessionStorage.getItem("e2e.seeded")) return;
        sessionStorage.setItem("e2e.seeded", "1");
        localStorage.setItem(
          "hangyul.session.v1",
          JSON.stringify({ ...session, accessExpiresAt: Date.now() + 1_800_000, autoLogin: true }),
        );
      }, SESSION);
      await page.goto(path);
    });
  },
});
export { expect };
