/**
 * Finds every API call the app's source makes, with the TypeScript compiler:
 * the method, the path, what is sent and which response fields the declared
 * type reads. scripts/api-contract.mjs compares the result with the contract.
 *
 * A call it cannot read is an error, never a silent gap. The way out is a
 * comment on the line above (or the same line):
 *
 *   // api-contract-ignore: <why this is not an API call to check>
 *   // api-contract-public: <why an endpoint documented as signed-in is called without the token>
 *   // api-contract-bearer: <why this URL is requested with the token>
 *
 * and, on a type's property the server does not send, the JSDoc tag
 * `@apiContractIgnore <why>`.
 */
import { join, relative, sep } from "node:path";
import ts from "typescript";

/** `http.<name>` → HTTP method, and the positions of its arguments. */
const HTTP_METHODS = {
  get: { method: "GET", query: 1, options: 2 },
  post: { method: "POST", body: 1, options: 2 },
  put: { method: "PUT", body: 1, options: 2 },
  patch: { method: "PATCH", body: 1, options: 2 },
  del: { method: "DELETE", options: 1 },
  upload: { method: "POST", form: 1, options: 2 },
};
const RAW_CONSTRUCTORS = new Set(["EventSource", "XMLHttpRequest", "WebSocket"]);
const BASE = "\u0001";

export const ANY = { any: true };

/** @returns {{ calls: object[], problems: string[], ignored: string[] }} */
export function extractCalls(root) {
  const program = createProgram(root);
  const checker = program.getTypeChecker();
  const src = join(root, "src") + sep;
  const httpFile = join(root, "src/lib/http.ts");
  const configFile = join(root, "src/lib/config.ts");
  const calls = [];
  const problems = [];
  const ignored = [];

  for (const file of program.getSourceFiles()) {
    if (!file.fileName.startsWith(src) || file.isDeclarationFile) continue;
    const at = (node) => {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
      return `${relative(root, file.fileName).split(sep).join("/")}:${line + 1}`;
    };
    const note = (node, tag) => annotation(file, node, tag);
    const unreadable = (node, why) => {
      const reason = note(node, "api-contract-ignore");
      if (reason) ignored.push(`${at(node)}: ${reason}`);
      else problems.push(`${at(node)}: ${why}`);
    };

    const visit = (node) => {
      if (ts.isIdentifier(node)) reference(node);
      if (ts.isNewExpression(node) && RAW_CONSTRUCTORS.has(node.expression.getText(file))) {
        unreadable(node, `new ${node.expression.getText(file)}() bypasses the http client`);
      }
      ts.forEachChild(node, visit);
    };

    const reference = (id) => {
      const parent = id.parent;
      if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return;
      if (id.text === "http" && declaredIn(id, httpFile)) {
        const access = parent;
        const call = access.parent;
        const spec = ts.isPropertyAccessExpression(access) && HTTP_METHODS[access.name.text];
        if (!spec || !ts.isCallExpression(call) || call.expression !== access) {
          if (file.fileName !== httpFile) unreadable(id, "the http client is used other than as http.<method>(…)");
          return;
        }
        httpCall(call, spec);
      } else if (id.text === "apiFetch" && file.fileName !== httpFile && declaredIn(id, httpFile)) {
        unreadable(id, "apiFetch is used directly; call http.<method>(…)");
      } else if (id.text === "API_BASE_URL" && file.fileName !== configFile && declaredIn(id, configFile)) {
        // `url.startsWith(API_BASE_URL)` only compares.
        if (ts.isCallExpression(parent) && /\.startsWith$/.test(parent.expression.getText(file))) return;
        rawUrl(id);
      } else if (id.text === "fetch" && isGlobal(id) && !ts.isTypeQueryNode(parent)) {
        // A fetch of an API_BASE_URL address is read where that name appears.
        const url = ts.isCallExpression(parent) && parent.expression === id ? parent.arguments[0] : undefined;
        if (!url || !mentionsBase(url)) unreadable(id, "fetch of an address this check cannot read");
      } else if (id.text === "sendBeacon") {
        unreadable(id, "sendBeacon bypasses the http client");
      }
    };

    const mentionsBase = (node) => /\bAPI_BASE_URL\b/.test(node.getText(file));

    const httpCall = (call, spec) => {
      const args = call.arguments;
      const options = spec.options === undefined ? undefined : args[spec.options];
      const addresses = args[0] ? evaluate(args[0]) : [];
      const responseType = literalText(option(options, "responseType"));
      const auth = option(options, "auth")?.kind !== ts.SyntaxKind.FalseKeyword;
      const method = (spec.form !== undefined && literalText(option(options, "method"))) || spec.method;
      const body = spec.body === undefined ? option(options, "body") : args[spec.body];
      const form = spec.form === undefined ? undefined : args[spec.form];
      const request = form ? formFields(call) : body ? wantOf(checker.getTypeAtLocation(body)) : undefined;
      const response = responseType
        ? { types: new Set([responseType === "blob" ? "binary" : "string"]) }
        : call.typeArguments?.[0]
          ? wantOf(checker.getTypeFromTypeNode(call.typeArguments[0]))
          : undefined;
      add(call, addresses, {
        method,
        auth,
        query: args[spec.query] ? queryOf(args[spec.query]) : {},
        request,
        form: Boolean(form),
        response,
      });
    };

    /** An address built from API_BASE_URL outside the http client. */
    const rawUrl = (id) => {
      let top = id;
      while (
        ts.isTemplateSpan(top.parent) ||
        ts.isTemplateExpression(top.parent) ||
        ts.isParenthesizedExpression(top.parent) ||
        (ts.isBinaryExpression(top.parent) && top.parent.operatorToken.kind === ts.SyntaxKind.PlusToken)
      ) {
        top = top.parent;
      }
      const addresses = evaluate(top)
        .filter((a) => a.startsWith(BASE))
        .map((a) => a.slice(BASE.length));
      if (!addresses.length || addresses.some((a) => !a.startsWith("/"))) {
        unreadable(id, "an API address this check cannot read");
        return;
      }
      const call = top.parent;
      const isFetch = ts.isCallExpression(call) && call.expression.getText(file) === "fetch";
      const init = isFetch ? call.arguments[1] : undefined;
      const body = option(init, "body");
      const json =
        body && ts.isCallExpression(body) && body.expression.getText(file) === "JSON.stringify"
          ? body.arguments[0]
          : undefined;
      if (body && !json) return unreadable(id, "a fetch body other than JSON.stringify(…)");
      add(id, addresses, {
        method: literalText(option(init, "method")) ?? "GET",
        auth: Boolean(note(id, "api-contract-bearer")),
        query: {},
        request: json ? wantOf(checker.getTypeAtLocation(json)) : undefined,
        form: false,
        response: isFetch ? castOfJson(call) : undefined,
      });
    };

    const add = (node, addresses, call) => {
      const query = { ...call.query };
      const paths = new Set();
      for (const address of addresses) {
        const [path, search = ""] = address.split("?");
        for (const [, name] of search.matchAll(/(?:^|&)([\w-]+)=/g)) {
          query[name] = { want: ANY, optional: addresses.some((a) => !a.includes(`${name}=`)) };
        }
        paths.add(path);
      }
      for (const path of paths) {
        const segments = path.split("/").slice(1);
        if (!path.startsWith("/") || segments.some((s) => s.includes("{}") && s !== "{}")) {
          unreadable(node, `the path ${JSON.stringify(path)} cannot be read`);
          return;
        }
      }
      if (!paths.size) return unreadable(node, "the call has no path");
      const publicReason = note(node, "api-contract-public");
      for (const path of paths) calls.push({ ...call, path, query, publicReason, where: at(node) });
    };

    /** The strings an address can be; `{}` stands for a value only known at run time. */
    const evaluate = (node) => {
      if (ts.isStringLiteralLike(node)) return [node.text];
      if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return evaluate(node.expression);
      if (ts.isConditionalExpression(node)) return [...evaluate(node.whenTrue), ...evaluate(node.whenFalse)];
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        return product(evaluate(node.left), evaluate(node.right));
      }
      if (ts.isTemplateExpression(node)) {
        return node.templateSpans.reduce(
          (all, span) =>
            product(
              all,
              evaluate(span.expression).map((s) => s + span.literal.text),
            ),
          [node.head.text],
        );
      }
      if (ts.isIdentifier(node) && node.text === "API_BASE_URL" && declaredIn(node, configFile)) return [BASE];
      const type = checker.getTypeAtLocation(node);
      return type.isStringLiteral() ? [type.value] : ["{}"];
    };

    /** Field names appended to the call's FormData, here and in local helpers it is passed to. */
    const formFields = (call) => {
      const fields = {};
      const seen = new Set();
      const collect = (scope) => {
        if (!scope || seen.has(scope)) return;
        seen.add(scope);
        const walk = (node) => {
          if (ts.isCallExpression(node)) {
            const callee = node.expression;
            if (
              ts.isPropertyAccessExpression(callee) &&
              callee.name.text === "append" &&
              isFormData(callee.expression)
            ) {
              const name = literalText(node.arguments[0]);
              if (name === undefined) unreadable(node, "a form field whose name is not a literal");
              else fields[name] = { want: ANY, optional: false };
            } else if (node.arguments.some(isFormData)) {
              const target = resolve(callee)?.valueDeclaration;
              if (target && target.getSourceFile() === file) collect(target);
            }
          }
          ts.forEachChild(node, walk);
        };
        walk(scope);
      };
      collect(ts.findAncestor(call, ts.isFunctionLike));
      return { types: new Set(["object"]), fields };
    };
    const isFormData = (node) => checker.getTypeAtLocation(node).symbol?.name === "FormData";

    /** `(await res.json()) as T` in the function making a raw fetch: T. */
    const castOfJson = (call) => {
      let found;
      const walk = (node) => {
        if (ts.isAsExpression(node) && /\.json\(\)\)?$/.test(node.expression.getText(file))) {
          found ??= wantOf(checker.getTypeFromTypeNode(node.type));
        }
        ts.forEachChild(node, walk);
      };
      walk(ts.findAncestor(call, ts.isFunctionLike) ?? file);
      if (!found) unreadable(call, "a raw API fetch whose answer has no type: (await res.json()) as T");
      return found;
    };

    const queryOf = (node) => {
      const type = checker.getNonNullableType(checker.getTypeAtLocation(node));
      if (type.flags & ts.TypeFlags.Undefined || !checker.getPropertiesOfType(type).length) return {};
      return wantOf(type).fields ?? {};
    };

    /** An option written in an object literal, by name. */
    const option = (options, name) => {
      if (!options || !ts.isObjectLiteralExpression(options)) return undefined;
      const prop = options.properties.find((p) => p.name?.getText(file) === name);
      if (!prop) return undefined;
      return ts.isPropertyAssignment(prop) ? prop.initializer : prop.name;
    };

    visit(file);
  }

  function resolve(node) {
    let symbol = checker.getSymbolAtLocation(node);
    if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
    return symbol;
  }
  function declaredIn(node, fileName) {
    return Boolean(resolve(node)?.declarations?.some((d) => d.getSourceFile().fileName === fileName));
  }
  function isGlobal(node) {
    if (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) return false;
    const symbol = resolve(node);
    return Boolean(
      symbol?.declarations?.length && symbol.declarations.every((d) => d.getSourceFile().isDeclarationFile),
    );
  }

  /** What the app expects of (or sends as) a value of this type. */
  function wantOf(type, stack = []) {
    const { Any, Unknown, Void, Undefined, Never, Null } = ts.TypeFlags;
    if (type.flags & (Any | Unknown)) return ANY;
    if (type.flags & (Void | Undefined | Never)) return undefined;
    if (stack.includes(type)) return ANY;
    const next = [...stack, type];
    if (type.isUnion()) return mergeWants(type.types.map((t) => wantOf(t, next)));
    if (type.flags & Null) return { types: new Set(["null"]) };
    if (type.isStringLiteral()) return { types: new Set(["string"]), enum: [type.value] };
    if (type.isNumberLiteral()) return { types: new Set(["number"]), enum: [type.value] };
    if (type.flags & ts.TypeFlags.StringLike) return { types: new Set(["string"]) };
    if (type.flags & ts.TypeFlags.NumberLike) return { types: new Set(["number"]) };
    if (type.flags & ts.TypeFlags.BooleanLike) return { types: new Set(["boolean"]) };
    if (["Blob", "File"].includes(type.symbol?.name)) return { types: new Set(["binary"]) };
    if (checker.isArrayType(type) || checker.isTupleType(type)) {
      const items = mergeWants(checker.getTypeArguments(type).map((t) => wantOf(t, next)));
      return { types: new Set(["array"]), items: items ?? ANY };
    }
    const properties = checker.getPropertiesOfType(type);
    const want = { types: new Set(["object"]) };
    // Record<string, …>: an open object, whose keys the type does not name.
    if (!properties.length) return want;
    want.fields = {};
    for (const property of properties) {
      if (property.getJsDocTags(checker).some((t) => t.name === "apiContractIgnore")) continue;
      const value = checker.getTypeOfSymbol(property);
      const undef = value.isUnion() && value.types.some((t) => t.flags & Undefined);
      const inner = wantOf(value, next);
      if (!inner) continue; // only ever `undefined`
      want.fields[property.name] = {
        want: inner,
        optional: undef || Boolean(property.flags & ts.SymbolFlags.Optional),
      };
    }
    return want;
  }

  return { calls, problems, ignored };
}

function createProgram(root) {
  const configPath = join(root, "tsconfig.json");
  const config = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    { ...ts.sys, onUnRecoverableConfigFileDiagnostic: fail },
  );
  // What ships, plus the ambient declarations; tests call no API.
  const files = config.fileNames.filter((f) => !/\.test\.tsx?$/.test(f) && !f.startsWith(join(root, "src/test") + sep));
  return ts.createProgram(files, config.options);
}

function fail(diagnostic) {
  throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
}

/** A `// <tag>: reason` comment on the node's line or in the comment lines right above it. */
function annotation(file, node, tag) {
  const lines = file.text.split("\n");
  const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
  const pattern = new RegExp(`//.*\\b${tag}: *(\\S.*)`);
  for (let i = line; i >= 0; i--) {
    if (i !== line && !/^\s*\/\//.test(lines[i])) return undefined;
    const reason = pattern.exec(lines[i])?.[1];
    if (reason) return reason;
  }
  return undefined;
}

function literalText(node) {
  return node && ts.isStringLiteralLike(node) ? node.text : undefined;
}

function product(left, right) {
  return left.flatMap((a) => right.map((b) => a + b));
}

/** The union of alternatives: a field missing from one of them is optional. */
export function mergeWants(wants) {
  const list = wants.filter(Boolean);
  if (list.length <= 1) return list[0];
  if (list.some((w) => w.any)) return ANY;
  const merged = { types: new Set(list.flatMap((w) => [...w.types])) };
  const scalars = list.filter((w) => !w.types.has("null") && !w.types.has("object") && !w.types.has("array"));
  if (scalars.length && scalars.every((w) => w.enum)) merged.enum = scalars.flatMap((w) => w.enum);
  const items = mergeWants(list.map((w) => w.items));
  if (items) merged.items = items;
  const objects = list.filter((w) => w.types.has("object"));
  if (objects.some((w) => w.fields)) {
    merged.fields = {};
    for (const name of new Set(objects.flatMap((w) => Object.keys(w.fields ?? {})))) {
      const found = objects.map((w) => w.fields?.[name]).filter(Boolean);
      merged.fields[name] = {
        want: mergeWants(found.map((f) => f.want)),
        optional: found.length < objects.length || found.some((f) => f.optional),
      };
    }
  }
  return merged;
}
