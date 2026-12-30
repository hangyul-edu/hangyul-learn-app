// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  CONTRACT_PATH,
  buildContract,
  checkCalls,
  compareWithOpenapi,
  findEndpoint,
  openapiSource,
  serialize,
  validateValue,
} from "./api-contract.mjs";
import { extractCalls } from "./api-contract-extract.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const temp = mkdtempSync(join(tmpdir(), "contract-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

/** A project whose src/ is the real http client's shape plus `api`. */
let made = 0;
function project(api, files = {}) {
  const dir = join(temp, String(made++));
  mkdirSync(join(dir, "src/lib"), { recursive: true });
  mkdirSync(join(dir, "src/api"), { recursive: true });
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { target: "ES2021", lib: ["ES2021", "DOM"], module: "ESNext", strict: true, types: [] },
      include: ["src"],
    }),
  );
  writeFileSync(join(dir, "src/lib/config.ts"), `export const API_BASE_URL: string = "/api";\n`);
  writeFileSync(
    join(dir, "src/lib/http.ts"),
    `type Q = Record<string, unknown>; type O = { auth?: boolean; body?: unknown; method?: string; responseType?: string };
     export declare function apiFetch<T>(p: string, o?: O): Promise<T>;
     export const http = {
       get: <T>(p: string, q?: Q, o?: O) => apiFetch<T>(p, o),
       post: <T>(p: string, b?: unknown, o?: O) => apiFetch<T>(p, o),
       put: <T>(p: string, b?: unknown, o?: O) => apiFetch<T>(p, o),
       del: <T>(p: string, o?: O) => apiFetch<T>(p, o),
       upload: <T>(p: string, f: FormData, o?: O) => apiFetch<T>(p, o),
     };\n`,
  );
  const header = `import { http, apiFetch } from "../lib/http";\nimport { API_BASE_URL } from "../lib/config";\nvoid apiFetch; void 0;\n`;
  writeFileSync(join(dir, "src/api/endpoints.ts"), header.replace("void apiFetch; ", "") + api);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return extractCalls(dir);
}

const spec = () => ({
  openapi: "3.1.0",
  paths: {
    "/items/{item_id}": {
      get: {
        description: "internal wording",
        security: [{ bearer: [] }],
        parameters: [
          { name: "item_id", in: "path", required: true, schema: { type: "string" } },
          { name: "lang", in: "query", required: false, schema: { type: "string" } },
        ],
        responses: { 200: json({ $ref: "#/components/schemas/Item" }), 422: json({ type: "object" }) },
      },
      delete: { security: [{ bearer: [] }], responses: { 204: { description: "gone" } } },
    },
    "/items": {
      post: {
        security: [{ bearer: [] }],
        requestBody: { required: true, ...json({ $ref: "#/components/schemas/NewItem" }) },
        responses: { 201: json({ $ref: "#/components/schemas/Item" }) },
      },
    },
    "/admin/secret": { get: { responses: { 200: json({ type: "object" }) } } },
  },
  components: {
    schemas: {
      Item: {
        type: "object",
        required: ["id", "count"],
        properties: {
          id: { type: "string", description: "secret note" },
          count: { type: "integer" },
          label: { anyOf: [{ type: "string" }, { type: "null" }] },
          unread_by_the_app: { type: "string" },
        },
      },
      NewItem: {
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string" },
          kind: { type: "string", enum: ["a", "b"] },
          note: { type: "string" },
        },
      },
    },
  },
});
function json(schema) {
  return { content: { "application/json": { schema } } };
}

const API = `
type Item = { id: string; count: number; label?: string | null };
export const get = (id: string, lang?: string) => http.get<Item>(\`/items/\${id}\`, { lang });
export const create = (body: { name: string; kind?: "a" }) => http.post<Item>("/items", body);
export const remove = (id: string) => http.del<void>(\`/items/\${id}\`);
`;
const contractOf = (extracted, api = spec()) => buildContract(extracted.calls, openapiSource(api));

describe("the contract the app's calls make", () => {
  it("holds only what the app calls, sends and reads", () => {
    const extracted = project(API);
    expect(extracted.problems).toEqual([]);
    const { contract, problems } = contractOf(extracted);
    expect(problems).toEqual([]);
    expect(contract.endpoints).toEqual([
      {
        method: "POST",
        path: "/items",
        bearer: true,
        status: [201],
        requestType: "application/json",
        request: {
          type: "object",
          fields: { kind: { type: "string", enum: ["a"] }, name: "string" },
          optional: ["kind"],
        },
        response: { type: "object", fields: { count: "integer", id: "string", label: "null|string" } },
      },
      { method: "DELETE", path: "/items/{item_id}", bearer: true, status: [204] },
      {
        method: "GET",
        path: "/items/{item_id}",
        bearer: true,
        status: [200],
        query: { fields: { lang: "string" }, optional: ["lang"] },
        response: { type: "object", fields: { count: "integer", id: "string", label: "null|string" } },
      },
    ]);
    expect(serialize(contract)).not.toMatch(/secret|internal wording|unread_by_the_app/);
    // Deterministic, and accepted by its own check.
    expect(serialize(contractOf(extracted).contract)).toBe(serialize(contract));
    expect(checkCalls(extracted.calls, contract)).toEqual([]);
  });

  it.each([
    ["an endpoint the API lacks", `http.get<void>("/nowhere")`, /no such endpoint/],
    ["the wrong method", `http.put<void>("/items", {})`, /no such endpoint \(it has POST\)/],
    ["a literal where the API has an id", `http.get<void>("/items/latest")`, /no such endpoint/],
    ["a response field the API does not send", `http.get<{ size: number }>(\`/items/\${x}\`)`, /size: the app reads/],
    ["a response type it does not have", `http.get<{ count: string }>(\`/items/\${x}\`)`, /count: the API may answer/],
    ["null it does not expect", `http.get<{ label: string }>(\`/items/\${x}\`)`, /label: the API may answer null/],
    ["a body field the API does not take", `http.post("/items", { name: x, colour: x })`, /colour: the app sends/],
    ["a required field it does not send", `http.post("/items", { note: x })`, /name: required by the API/],
    ["a value the API refuses", `http.post("/items", { name: x, kind: "c" as "c" })`, /does not accept c/],
    ["a query the API does not take", `http.get(\`/items/\${x}\`, { colour: x })`, /query\.colour/],
    ["a call without the token", `http.del("/items/" + x, { auth: false })`, /needs a signed-in member/],
  ])("refuses %s", (_what, call, message) => {
    const extracted = project(`export const f = (x: string) => ${call};`);
    expect(extracted.problems).toEqual([]);
    expect(contractOf(extracted).problems.join("\n")).toMatch(message);
  });
});

describe("--check", () => {
  const { contract } = contractOf(project(API));

  it("reports a call the contract does not have, a field it does not have and an unused entry", () => {
    const wrong = project(API.replace("count: number", "count: number; unread_by_the_app: string"));
    expect(checkCalls(wrong.calls, contract).join("\n")).toMatch(/unread_by_the_app: the app reads/);
    const more = project(API + `export const g = () => http.get<void>("/admin/secret");`);
    expect(checkCalls(more.calls, contract).join("\n")).toMatch(/GET \/admin\/secret: no such endpoint/);
    const fewer = project(API.replace(/export const remove.*\n/, ""));
    expect(checkCalls(fewer.calls, contract)).toEqual(["DELETE /items/{item_id}: in the contract, no longer called"]);
  });

  it.each([
    ["a path only known at run time", `export const f = (p: string) => http.get<void>(p);`, /cannot be read/],
    ["part of a segment", `export const f = (p: string) => http.get<void>(\`/items/a-\${p}\`);`, /cannot be read/],
    ["the client passed around", `export const c = http;`, /used other than/],
    ["a computed method", `export const f = (m: "get") => http[m]<void>("/items");`, /used other than/],
    ["apiFetch", `export const f = () => apiFetch<void>("/items");`, /apiFetch is used directly/],
    ["a raw fetch", `export const f = (u: string) => fetch(u);`, /fetch of an address/],
    ["a WebSocket", `export const f = (u: string) => new WebSocket(u);`, /bypasses/],
    ["an unreadable API address", `export const f = (u: string) => fetch(API_BASE_URL + u);`, /cannot read/],
  ])("does not skip %s", (_what, code, message) => {
    expect(project(code).problems.join("\n")).toMatch(message);
  });

  it("accepts an unreadable call only with a reason, and lists it", () => {
    const code = (comment) => `${comment}\nexport const f = (u: string) => fetch(u);`;
    expect(project(code("// api-contract-ignore: the file host")).ignored).toEqual([
      expect.stringMatching(/endpoints\.ts:\d+: the file host/),
    ]);
    expect(project(code("// api-contract-ignore:")).problems).toHaveLength(1);
  });

  it("reads addresses built from API_BASE_URL and form uploads", () => {
    const { calls, problems } = project(`
      export const url = (p: string, n: boolean) => \`\${API_BASE_URL}/login/\${p}?to=x\` + (n ? "&native=1" : "");
      function add(fd: FormData, v: string) { fd.append("shared", v); }
      export const up = (v: string) => { const fd = new FormData(); add(fd, v); fd.append("own", v);
        return http.upload<void>("/files", fd); };
      export async function refresh() {
        const res = await fetch(\`\${API_BASE_URL}/refresh\`, { method: "POST", body: JSON.stringify({ token: "x" }) });
        return (await res.json()) as { token: string };
      }`);
    expect(problems).toEqual([]);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /login/{}", "POST /files", "POST /refresh"]);
    expect(calls[0].query).toMatchObject({ to: { optional: false }, native: { optional: true } });
    expect(Object.keys(calls[1].request.fields)).toEqual(["shared", "own"]);
    expect(Object.keys(calls[2].response.fields)).toEqual(["token"]);
  });
});

describe("--against", () => {
  const { contract } = contractOf(project(API));
  const changed = (change) => {
    const api = spec();
    change(api, api.components.schemas);
    return compareWithOpenapi(contract, api);
  };

  it("accepts the same API, additions and looser requests", () => {
    expect(changed(() => {})).toEqual([]);
    expect(
      changed((api, s) => {
        s.Item.properties.added = { type: "string" };
        s.NewItem.properties.added = { type: "string" };
        s.NewItem.properties.kind.enum.push("c");
        s.NewItem.required = [];
        delete s.Item.properties.unread_by_the_app;
        api.paths["/more"] = { get: { responses: { 200: json({}) } } };
      }),
    ).toEqual([]);
  });

  it.each([
    ["a removed endpoint", (api) => delete api.paths["/items"], /POST \/items: removed/],
    ["a removed method", (api) => delete api.paths["/items/{item_id}"].delete, /DELETE .*: removed/],
    ["a removed response field", (_, s) => delete s.Item.properties.count, /response\.count: no longer sent/],
    ["a changed type", (_, s) => (s.Item.properties.count = { type: "string" }), /count: answers string, was integer/],
    ["a field that may be null", (_, s) => (s.Item.properties.id = { type: ["string", "null"] }), /id: answers/],
    ["a new required field", (_, s) => s.NewItem.required.push("note"), /note: newly required/],
    ["a request field made required", (_, s) => s.NewItem.required.push("kind"), /kind: newly required/],
    ["a value no longer accepted", (_, s) => (s.NewItem.properties.kind.enum = ["b"]), /no longer accepts a/],
    ["a removed query parameter", (api) => api.paths["/items/{item_id}"].get.parameters.pop(), /lang: no longer/],
    ["another success status", (api) => renameStatus(api.paths["/items"].post, 201, 200), /no longer answers 201/],
    [
      "a new required query parameter",
      (api) =>
        api.paths["/items/{item_id}"].get.parameters.push({ name: "v", in: "query", required: true, schema: {} }),
      /v: newly required/,
    ],
    [
      "a new required header",
      (api) =>
        api.paths["/items/{item_id}"].get.parameters.push({ name: "X-V", in: "header", required: true, schema: {} }),
      /requires the header X-V/,
    ],
  ])("refuses %s", (_what, change, message) => {
    expect(changed(change).join("\n")).toMatch(message);
  });
});

function renameStatus(op, from, to) {
  op.responses[to] = op.responses[from];
  delete op.responses[from];
}

describe("validating mocks", () => {
  const { contract } = contractOf(project(API));

  it("finds the endpoint and says where a value does not fit", () => {
    const get = findEndpoint(contract, "GET", "/items/7");
    expect(get.path).toBe("/items/{item_id}");
    expect(findEndpoint(contract, "PUT", "/items/7")).toBeUndefined();
    expect(validateValue(get.response, { id: "7", count: 1, label: null })).toEqual([]);
    expect(validateValue(get.response, { id: 7, count: 1.5, extra: 1 })).toEqual([
      "body.label: missing",
      "body.id: integer, the contract says string",
      "body.count: number, the contract says integer",
      "body.extra: not in the contract",
    ]);
  });
});

describe("this repository", () => {
  it("matches its contract", () => {
    const { calls, problems } = extractCalls(root.replace(/\/$/, ""));
    expect(problems).toEqual([]);
    expect(checkCalls(calls, JSON.parse(readFileSync(CONTRACT_PATH, "utf8")))).toEqual([]);
  }, 60_000);
});
