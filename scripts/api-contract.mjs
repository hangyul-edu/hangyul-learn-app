#!/usr/bin/env node
/**
 * The contract between this app and the API: contract/api-contract.json holds
 * only the endpoints the app calls, the fields it sends and the response
 * fields its types read. Never the API's whole OpenAPI document — this
 * repository is public and production does not serve that document.
 *
 *   node scripts/api-contract.mjs --update <openapi.json>
 *       Rewrite the contract from the API's OpenAPI and this app's source.
 *       Fails when the source expects something the API does not offer.
 *   node scripts/api-contract.mjs --check
 *       Does every API call in src/ match the contract, and is every contract
 *       entry still used? No OpenAPI needed (CI, the Vercel build).
 *   node scripts/api-contract.mjs --against <openapi.json>
 *       Does that OpenAPI still satisfy the contract? For the API's CI. Needs
 *       only Node: no `npm install`.
 *
 * A node of the contract is a type ("string", "integer|null", "any"), or an
 * object with `type` and what applies of `enum` (values the app sends),
 * `items`, `fields` and `optional` (field names that may be absent).
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const CONTRACT_PATH = join(root, "contract/api-contract.json");

// ---------------------------------------------------------------------------
// Views: one way to read a schema, whether it is OpenAPI's or the contract's.
// { types: Set (empty = anything), enum?, items?: () => view,
//   fields?: Map<name, () => view>, required: Set, open: boolean }
// ---------------------------------------------------------------------------

const ANYTHING = { types: new Set(), required: new Set(), open: true };

/** `sent`: a response. Its declared fields always arrive: FastAPI writes a field
 *  with a default too, and lists only the ones without in `required`. */
function openapiView(schema, spec, sent = false) {
  if (!schema || schema === true) return ANYTHING;
  if (schema.$ref) {
    const target = schema.$ref
      .replace(/^#\//, "")
      .split("/")
      .reduce((node, key) => node?.[key.replace(/~1/g, "/").replace(/~0/g, "~")], spec);
    if (!target) throw new Error(`unknown reference ${schema.$ref}`);
    return openapiView(target, spec, sent);
  }
  const variants = schema.anyOf ?? schema.oneOf;
  if (variants) return unionView(variants.map((v) => openapiView(v, spec, sent)));
  if (schema.allOf) return intersectionView(schema.allOf.map((v) => openapiView(v, spec, sent)));
  const required = new Set(sent ? Object.keys(schema.properties ?? {}) : (schema.required ?? []));
  const view = { types: new Set([schema.type ?? []].flat()), required, open: false };
  const values = schema.enum ?? (schema.const === undefined ? undefined : [schema.const]);
  if (values) {
    view.enum = values.filter((v) => v !== null);
    if (!schema.type) for (const v of values) view.types.add(v === null ? "null" : typeof v);
  }
  if (view.types.has("string") && (schema.format === "binary" || schema.contentMediaType)) {
    view.types.delete("string");
    view.types.add("binary");
  }
  if (schema.items) view.items = () => openapiView(schema.items, spec, sent);
  if (schema.properties) {
    view.types.add("object");
    view.fields = new Map(Object.entries(schema.properties).map(([k, v]) => [k, () => openapiView(v, spec, sent)]));
  }
  view.open = !view.types.size || Boolean(schema.additionalProperties) || (view.types.has("object") && !view.fields);
  return view;
}

function unionView(views) {
  if (views.length === 1) return views[0];
  if (views.some((v) => !v.types.size)) return ANYTHING;
  const union = { types: new Set(views.flatMap((v) => [...v.types])), required: new Set(), open: false };
  const scalars = views.filter((v) => [...v.types].some((t) => !["null", "object", "array"].includes(t)));
  if (scalars.length && scalars.every((v) => v.enum)) union.enum = scalars.flatMap((v) => v.enum);
  const lists = views.filter((v) => v.items);
  if (lists.length) union.items = () => unionView(lists.map((v) => v.items()));
  const objects = views.filter((v) => v.types.has("object"));
  union.open = objects.some((v) => v.open);
  if (objects.some((v) => v.fields)) {
    const names = new Set(objects.flatMap((v) => [...(v.fields?.keys() ?? [])]));
    union.fields = new Map(
      [...names].map((n) => [
        n,
        () => unionView(objects.filter((v) => v.fields?.has(n)).map((v) => v.fields.get(n)())),
      ]),
    );
    union.required = new Set([...names].filter((n) => objects.every((v) => v.fields?.has(n) && v.required.has(n))));
  }
  return union;
}

function intersectionView(views) {
  if (views.length === 1) return views[0];
  const merged = { types: new Set(), required: new Set(), open: views.every((v) => v.open), fields: new Map() };
  for (const view of views) {
    for (const t of view.types) merged.types.add(t);
    for (const r of view.required) merged.required.add(r);
    for (const [k, v] of view.fields ?? []) merged.fields.set(k, v);
    merged.enum ??= view.enum;
    merged.items ??= view.items;
  }
  if (!merged.fields.size) delete merged.fields;
  return merged;
}

function contractView(node) {
  if (node === undefined) return ANYTHING;
  const { type, ...rest } = typeof node === "string" ? { type: node } : node;
  if (type === "any") return ANYTHING;
  const optional = new Set(rest.optional ?? []);
  const view = { types: new Set(type.split("|")), required: new Set(), open: false, enum: rest.enum };
  if (rest.items !== undefined) view.items = () => contractView(rest.items);
  if (rest.fields) {
    view.fields = new Map(Object.entries(rest.fields).map(([k, v]) => [k, () => contractView(v)]));
    view.required = new Set(Object.keys(rest.fields).filter((k) => !optional.has(k)));
  }
  view.open = view.types.has("object") && !view.fields;
  return view;
}

// ---------------------------------------------------------------------------
// Sources: the endpoints of an OpenAPI document or of a contract.
// ---------------------------------------------------------------------------

const shapeOf = (path) => path.replace(/\{[^}]*\}/g, "{}");
const keyOf = (method, path) => `${method} ${shapeOf(path)}`;
const isJson = (media) => /json$/.test(media);

export function openapiSource(spec) {
  const endpoints = new Map();
  for (const [path, operations] of Object.entries(spec.paths ?? {})) {
    for (const [verb, op] of Object.entries(operations)) {
      if (!["get", "post", "put", "patch", "delete"].includes(verb)) continue;
      const deref = (p) =>
        p.$ref
          ? p.$ref
              .replace(/^#\//, "")
              .split("/")
              .reduce((n, k) => n?.[k], spec)
          : p;
      const parameters = [...(operations.parameters ?? []), ...(op.parameters ?? [])].map(deref);
      const query = parameters.filter((p) => p.in === "query");
      const success = Object.entries(op.responses ?? {}).filter(([code]) => /^2/.test(code));
      const contents = success.flatMap(([, r]) => Object.entries(deref(r).content ?? {}));
      const media = contents.map(([m]) => m);
      const json = contents.filter(([m]) => isJson(m));
      const body = op.requestBody && deref(op.requestBody);
      const [bodyMedia, bodyContent] = Object.entries(body?.content ?? {})[0] ?? [];
      const security = op.security ?? spec.security ?? [];
      endpoints.set(keyOf(verb.toUpperCase(), path), {
        path,
        bearer: security.length > 0 && !security.some((s) => Object.keys(s).length === 0),
        query: {
          types: new Set(["object"]),
          fields: new Map(query.map((p) => [p.name, () => openapiView(p.schema, spec)])),
          required: new Set(query.filter((p) => p.required).map((p) => p.name)),
          open: false,
        },
        headers: parameters.filter((p) => p.in === "header" && p.required).map((p) => p.name),
        status: success.map(([code]) => Number(code)).sort(),
        bodyMedia,
        bodyRequired: Boolean(body?.required),
        request: bodyContent && openapiView(bodyContent.schema, spec),
        response: json.length
          ? unionView(json.map(([, c]) => openapiView(c.schema, spec, true)))
          : media.length
            ? { types: new Set(["binary"]), required: new Set(), open: true }
            : undefined,
      });
    }
  }
  return endpoints;
}

export function contractSource(contract) {
  return new Map(
    contract.endpoints.map((e) => [
      keyOf(e.method, e.path),
      {
        path: e.path,
        bearer: e.bearer,
        query: contractView({ type: "object", fields: {}, ...e.query }),
        headers: [],
        status: e.status,
        bodyMedia: e.requestType,
        bodyRequired: false,
        request: e.request === undefined ? undefined : contractView(e.request),
        response: e.response === undefined ? undefined : contractView(e.response),
        contract: e,
      },
    ]),
  );
}

// ---------------------------------------------------------------------------
// Selecting: the part of a source the app uses, and where the two disagree.
// ---------------------------------------------------------------------------

/** Whether a value of type `t` is one of `types` (an integer is a number). */
const accepts = (types, t) => !types.size || types.has(t) || (t === "integer" && types.has("number"));

function node(types, extra) {
  const type = types.size ? [...types].sort().join("|") : "any";
  return Object.keys(extra).length ? { type, ...extra } : type;
}

const sorted = (entries) => Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : 1)));

function selectResponse(view, want, where, problems) {
  if (want.any || !view.types.size) return node(view.types, {});
  for (const t of view.types) {
    if (!accepts(want.types, t)) {
      problems.push(`${where}: the API may answer ${t}, the app expects ${[...want.types].join("|")}`);
    }
  }
  const extra = {};
  if (want.items && view.items) extra.items = selectResponse(view.items(), want.items, `${where}[]`, problems);
  if (want.fields && view.types.has("object")) {
    const fields = new Map();
    const optional = [];
    for (const [name, { want: inner, optional: mayBeAbsent }] of Object.entries(want.fields)) {
      const at = `${where}.${name}`;
      const field = view.fields?.get(name);
      if (!field) {
        if (view.open) fields.set(name, "any");
        else problems.push(`${at}: the app reads a field the API does not send`);
        continue;
      }
      if (!view.required.has(name)) {
        optional.push(name);
        if (!mayBeAbsent) problems.push(`${at}: not in every answer, the app expects it`);
      }
      fields.set(name, selectResponse(field(), inner, at, problems));
    }
    extra.fields = sorted(fields);
    if (optional.length) extra.optional = optional.sort();
  }
  return node(view.types, extra);
}

function selectRequest(view, want, where, problems) {
  if (want.any || !view.types.size) return node(view.types, view.enum ? { enum: [...view.enum].sort() } : {});
  const types = new Set();
  for (const t of want.types) {
    // TypeScript has one number type; the schema says whether it must be whole.
    const sent = t === "number" && !view.types.has("number") && view.types.has("integer") ? "integer" : t;
    if (accepts(view.types, sent)) types.add(sent);
    else problems.push(`${where}: the app sends ${t}, the API accepts ${[...view.types].join("|")}`);
  }
  const extra = {};
  if (view.enum) {
    const refused = (want.enum ?? []).filter((v) => !view.enum.includes(v));
    if (refused.length) problems.push(`${where}: the API does not accept ${refused.join(", ")}`);
    extra.enum = [...new Set(want.enum ?? view.enum)].filter((v) => view.enum.includes(v)).sort();
  }
  if (want.items && view.items) extra.items = selectRequest(view.items(), want.items, `${where}[]`, problems);
  if (view.fields && types.has("object")) Object.assign(extra, selectFields(view, want.fields ?? {}, where, problems));
  return node(types, extra);
}

/** The sent fields, plus any the API requires: `{ fields, optional }`. */
function selectFields(view, sent, where, problems) {
  const fields = new Map();
  for (const [name, { want }] of Object.entries(sent)) {
    const field = view.fields?.get(name);
    if (field) fields.set(name, selectRequest(field(), want, `${where}.${name}`, problems));
    else if (!view.open) problems.push(`${where}.${name}: the app sends a field the API does not take`);
  }
  for (const name of view.required) {
    if (!sent[name]) problems.push(`${where}.${name}: required by the API, not sent by the app`);
    else if (sent[name].optional) problems.push(`${where}.${name}: required by the API, sometimes left out by the app`);
    else continue;
    fields.set(name, fields.get(name) ?? "any");
  }
  const optional = [...fields.keys()].filter((n) => !view.required.has(n)).sort();
  return { fields: sorted(fields), ...(optional.length ? { optional } : {}) };
}

/** The contract for `calls` (scripts/api-contract-extract.mjs) as `source` defines them. */
export function buildContract(calls, source) {
  const problems = [];
  const endpoints = new Map();
  for (const call of calls) {
    const key = keyOf(call.method, call.path);
    const api = source.get(key);
    const title = `${call.where} ${key}`;
    if (!api) {
      const other = [...source.keys()].filter((k) => k.endsWith(` ${shapeOf(call.path)}`)).map((k) => k.split(" ")[0]);
      problems.push(`${title}: no such endpoint${other.length ? ` (it has ${other.join(", ")})` : ""}`);
      continue;
    }
    // A contract knows whether the app sends the token, not whether it must.
    if (!call.auth && api.bearer && !api.contract && !call.publicReason) {
      problems.push(`${title}: needs a signed-in member, called without`);
    }
    for (const header of api.headers) problems.push(`${title}: requires the header ${header}`);
    const entry = { method: call.method, path: api.path, bearer: call.auth, status: api.status };
    if (!call.auth && call.publicReason) entry.bearerOptional = true;
    const query = selectFields(api.query, dropNull(call.query), `${title} query`, problems);
    if (Object.keys(query.fields).length) entry.query = query;
    if (call.request) {
      if (!api.request) problems.push(`${title}: the app sends a body the API does not take`);
      else {
        if (call.form !== (api.bodyMedia === "multipart/form-data")) {
          problems.push(`${title}: the API takes ${api.bodyMedia}, the app sends ${call.form ? "a form" : "JSON"}`);
        }
        entry.requestType = api.bodyMedia;
        entry.request = selectRequest(api.request, call.request, `${title} body`, problems);
      }
    } else if (api.bodyRequired) problems.push(`${title}: the API requires a body`);
    if (call.response) {
      if (!api.response) problems.push(`${title}: the app reads a body the API does not send`);
      else entry.response = selectResponse(api.response, call.response, `${title} response`, problems);
    }
    const before = endpoints.get(key);
    if (before && JSON.stringify(before) !== JSON.stringify(entry)) {
      problems.push(`${title}: also called with other types; call it from one function in src/api/endpoints.ts`);
    }
    endpoints.set(key, entry);
  }
  const contract = {
    _comment:
      "Generated by scripts/api-contract.mjs --update from the API's OpenAPI and src/: only what this app calls, sends and reads. Do not edit.",
    endpoints: [...endpoints.values()].sort((a, b) =>
      a.path === b.path ? (a.method < b.method ? -1 : 1) : a.path < b.path ? -1 : 1,
    ),
  };
  return { contract, problems };
}

/** The http client leaves null query values out. */
function dropNull(query) {
  return Object.fromEntries(
    Object.entries(query).map(([name, q]) => {
      if (q.want.any || !q.want.types.has("null")) return [name, q];
      return [
        name,
        { optional: true, want: { ...q.want, types: new Set([...q.want.types].filter((t) => t !== "null")) } },
      ];
    }),
  );
}

export const serialize = (contract) => JSON.stringify(contract, null, 1) + "\n";

/** The contract with only `calls` in it, and every disagreement with `calls`. */
export function checkCalls(calls, contract) {
  const { contract: used, problems } = buildContract(calls, contractSource(contract));
  if (!problems.length) {
    const has = new Map(used.endpoints.map((e) => [keyOf(e.method, e.path), JSON.stringify(e)]));
    for (const e of contract.endpoints) {
      const now = has.get(keyOf(e.method, e.path));
      if (!now) problems.push(`${e.method} ${e.path}: in the contract, no longer called`);
      else if (now !== JSON.stringify(e)) problems.push(`${e.method} ${e.path}: the app now uses it differently`);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// --against: may this API be deployed under the released app?
// ---------------------------------------------------------------------------

const typesOf = (view) => [...view.types].join("|") || "anything";

function compareResponse(old, now, where, problems) {
  if (!old.types.size) return;
  if (!now.types.size || [...now.types].some((t) => !accepts(old.types, t))) {
    problems.push(`${where}: answers ${typesOf(now)}, was ${typesOf(old)}`);
    return;
  }
  if (old.items && now.items) compareResponse(old.items(), now.items(), `${where}[]`, problems);
  for (const [name, field] of old.fields ?? []) {
    const next = now.fields?.get(name);
    if (!next) {
      if (!now.open || field().types.size) problems.push(`${where}.${name}: no longer sent`);
      continue;
    }
    if (old.required.has(name) && !now.required.has(name)) problems.push(`${where}.${name}: may now be left out`);
    compareResponse(field(), next(), `${where}.${name}`, problems);
  }
}

function compareRequest(old, now, where, problems) {
  if (!now.types.size) return;
  if (old.types.size && [...old.types].some((t) => !accepts(now.types, t))) {
    problems.push(`${where}: accepts ${typesOf(now)}, the app sends ${typesOf(old)}`);
    return;
  }
  if (now.enum && old.types.size) {
    const refused = old.enum?.filter((v) => !now.enum.includes(v));
    if (!refused) problems.push(`${where}: now only accepts ${now.enum.join(", ")}`);
    else if (refused.length) problems.push(`${where}: no longer accepts ${refused.join(", ")}`);
  }
  if (old.items && now.items) compareRequest(old.items(), now.items(), `${where}[]`, problems);
  for (const [name, field] of old.fields ?? []) {
    const next = now.fields?.get(name);
    if (next) compareRequest(field(), next(), `${where}.${name}`, problems);
    else if (!now.open) problems.push(`${where}.${name}: no longer taken`);
  }
  if (!old.fields && !now.fields) return;
  for (const name of now.required) {
    if (!old.required.has(name)) problems.push(`${where}.${name}: newly required`);
  }
}

export function compareWithOpenapi(contract, spec) {
  const problems = [];
  const api = openapiSource(spec);
  for (const [key, old] of contractSource(contract)) {
    const now = api.get(key);
    const title = `${old.contract.method} ${old.path}`;
    if (!now) {
      problems.push(`${title}: removed`);
      continue;
    }
    if (!old.bearer && !old.contract.bearerOptional && now.bearer)
      problems.push(`${title}: now needs a signed-in member`);
    for (const header of now.headers) problems.push(`${title}: now requires the header ${header}`);
    for (const code of old.status) if (!now.status.includes(code)) problems.push(`${title}: no longer answers ${code}`);
    compareRequest(old.query, now.query, `${title} query`, problems);
    if (old.request) {
      if (!now.request) problems.push(`${title}: no longer takes a body`);
      else if (old.bodyMedia !== now.bodyMedia) problems.push(`${title}: takes ${now.bodyMedia}, was ${old.bodyMedia}`);
      else compareRequest(old.request, now.request, `${title} body`, problems);
    } else if (now.bodyRequired) problems.push(`${title}: now requires a body`);
    if (old.response) {
      if (!now.response) problems.push(`${title}: no longer answers a body`);
      else compareResponse(old.response, now.response, `${title} response`, problems);
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Validating values: the end-to-end tests' mocks and the requests they see.
// ---------------------------------------------------------------------------

/** The contract's endpoint a real request goes to, literal paths first. */
export function findEndpoint(contract, method, pathname) {
  const segments = pathname.split("/");
  const matches = contract.endpoints.filter((e) => {
    const own = e.path.split("/");
    return (
      e.method === method &&
      own.length === segments.length &&
      own.every((s, i) => s.startsWith("{") || s === segments[i])
    );
  });
  return matches.sort((a, b) => a.path.split("{").length - b.path.split("{").length)[0];
}

const typeOfValue = (v) =>
  v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;

/** Where `value` does not fit a contract node. Unknown fields count: a mock
 *  must not promise what the contract does not. */
export function validateValue(schema, value, where = "body") {
  const view = contractView(schema);
  if (!view.types.size) return [];
  const type = typeOfValue(value);
  if (!accepts(view.types, type)) return [`${where}: ${type}, the contract says ${typesOf(view)}`];
  if (view.enum && type !== "null" && !view.enum.includes(value)) return [`${where}: ${value} is not in the contract`];
  if (type === "array" && view.items) {
    return value.flatMap((item, i) => validateValue(schema.items, item, `${where}[${i}]`));
  }
  if (type !== "object" || !view.fields) return [];
  return [
    ...[...view.required].filter((n) => value[n] === undefined).map((n) => `${where}.${n}: missing`),
    ...Object.entries(value).flatMap(([n, v]) => {
      if (v === undefined) return [];
      if (!view.fields.has(n)) return [`${where}.${n}: not in the contract`];
      return validateValue(schema.fields[n], v, `${where}.${n}`);
    }),
  ];
}

// ---------------------------------------------------------------------------

async function main([mode, file]) {
  const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
  const finish = (problems, headline, ok) => {
    if (problems.length) {
      console.error(`${headline}\n  - ${problems.join("\n  - ")}`);
      process.exit(1);
    }
    console.log(ok);
  };
  if (mode === "--against" && file) {
    const contract = readJson(CONTRACT_PATH);
    finish(
      compareWithOpenapi(contract, readJson(file)),
      "This API breaks the released app (hangyul-learn-app contract/api-contract.json):",
      `The API satisfies all ${contract.endpoints.length} endpoints hangyul-learn-app uses.`,
    );
    return;
  }
  if (mode !== "--check" && !(mode === "--update" && file)) {
    console.error("usage: node scripts/api-contract.mjs --check | --update <openapi.json> | --against <openapi.json>");
    process.exit(2);
  }
  const { extractCalls } = await import("./api-contract-extract.mjs");
  const { calls, problems, ignored } = extractCalls(root);
  if (mode === "--update") {
    const built = buildContract(calls, openapiSource(readJson(file)));
    finish([...problems, ...built.problems], "The app and the API disagree; the contract was not written:", "");
    if (!existsSync(dirname(CONTRACT_PATH))) mkdirSync(dirname(CONTRACT_PATH));
    writeFileSync(CONTRACT_PATH, serialize(built.contract));
    console.log(`Wrote ${built.contract.endpoints.length} endpoints to contract/api-contract.json.`);
    return;
  }
  const contract = readJson(CONTRACT_PATH);
  finish(
    [...problems, ...checkCalls(calls, contract)],
    "src/ and contract/api-contract.json disagree (after an API change: --update with its OpenAPI):",
    `${calls.length} API calls match the contract's ${contract.endpoints.length} endpoints` +
      `${ignored.length ? `; not API calls, as annotated:\n  - ${ignored.join("\n  - ")}` : "."}`,
  );
}

// realpath: a symlinked checkout must not turn the command into a silent no-op.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1]))
  await main(process.argv.slice(2));
