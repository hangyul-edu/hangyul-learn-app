import { API_BASE_URL } from "./config";
import { resolveMessage } from "../i18n/current";
import { apiErrorText } from "../i18n/apiErrors";
import { installId } from "./installId";
import type { TokenResponse } from "./types";

/** One entry of a `validation_error` problem's `errors[]`: which field, never its value. */
export interface ApiFieldError {
  loc: (string | number)[];
  type?: string;
  msg?: string;
}

/**
 * Normalized API error. Carries the backend `code` (the real contract) + a friendly message.
 *
 * Built from the RESPONSE only. The request body is never attached to an error
 * (or logged anywhere in this module) — some bodies carry card numbers
 * (PCI DSS, docs/payments/09-security.md §9.1).
 */
export class ApiError extends Error {
  status: number;
  code: string;
  detail: string;
  /** Optional machine-readable context from the problem body (e.g. per-field messages). */
  details?: Record<string, unknown>;
  /** `errors[]` of a `validation_error`, reduced to `loc` / `type` / `msg`. */
  fieldErrors?: ApiFieldError[];
  constructor(
    status: number,
    code: string,
    detail: string,
    details?: Record<string, unknown>,
    fieldErrors?: ApiFieldError[],
  ) {
    super(detail || code || `HTTP ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.details = details;
    this.fieldErrors = fieldErrors;
  }
}

/** Keep only where + why from a problem's `errors[]` (the server already drops `input`). */
function pickFieldErrors(raw: unknown): ApiFieldError[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter((e): e is { loc: unknown[]; type?: unknown; msg?: unknown } => !!e && Array.isArray(e.loc))
    .map((e) => ({
      loc: e.loc.filter((p): p is string | number => typeof p === "string" || typeof p === "number"),
      type: typeof e.type === "string" ? e.type : undefined,
      msg: typeof e.msg === "string" ? e.msg : undefined,
    }));
}

export class NetworkError extends Error {
  constructor() {
    super("httpError.network");
    this.name = "NetworkError";
  }
}

/* ---- Auth bridge: the AuthProvider wires these so http can read/refresh tokens ---- */
interface AuthHandlers {
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  /** `sentRefreshToken` is the token this pair replaces, so the provider can
   *  tell whether it still holds that sign-in when the answer lands. */
  onRefreshed: (sentRefreshToken: string, accessToken: string, refreshToken: string, expiresIn: number) => void;
  onExpired: () => void;
}
let handlers: AuthHandlers | null = null;
export function setAuthHandlers(h: AuthHandlers): void {
  handlers = h;
}

/**
 * How a refresh attempt ended:
 * - `refreshed` — a new pair is stored; retry the request.
 * - `rejected` — the server refused the refresh token (unknown, rotated,
 *   revoked, session ended). Only this means the session is over.
 * - `unavailable` — the refresh never got an answer about the token (network
 *   failure, 5xx, rate limit). The session may be perfectly valid, so it is
 *   kept and `error` is surfaced instead.
 */
type RefreshOutcome = { kind: "refreshed" } | { kind: "rejected" } | { kind: "unavailable"; error: Error };

// One refresh at a time: refresh tokens are single-use, so concurrent 401s
// must share a single rotation rather than race each other with the same token.
let refreshInFlight: Promise<RefreshOutcome> | null = null;

/** The Web Lock every tab of the app takes around a refresh (see refreshTokens). */
export const REFRESH_LOCK = "hangyul.token-refresh";

/**
 * Run `fn` holding REFRESH_LOCK, so no two tabs refresh at once. Without the
 * Web Locks API (older browsers) it just runs.
 */
async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks?.request) return fn();
  let ran = false;
  try {
    return await locks.request(REFRESH_LOCK, () => {
      ran = true;
      return fn();
    });
  } catch (e) {
    // The lock itself was refused (a sandboxed or opaque origin): refresh
    // unlocked, as without the API. An error from `fn` is its own.
    if (ran) throw e;
    return fn();
  }
}

function refreshTokens(refreshToken: string): Promise<RefreshOutcome> {
  if (!refreshInFlight) {
    // The tabs share one stored session. Without the lock, two tabs whose
    // access token expired together both send the same refresh token; the
    // loser is refused and, if its refusal lands before the winner has stored
    // the new pair, signs the member out.
    refreshInFlight = withRefreshLock(async (): Promise<RefreshOutcome> => {
      // Another tab rotated this pair while this one waited for the lock:
      // the provider has adopted the new pair, so there is nothing to spend.
      const current = handlers?.getRefreshToken();
      if (current && current !== refreshToken) return { kind: "refreshed" };
      let res: Response;
      try {
        res = await fetch(`${API_BASE_URL}/auth/token/refresh`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ refresh_token: refreshToken }),
        });
      } catch {
        return { kind: "unavailable", error: new NetworkError() };
      }
      if (res.status >= 500 || res.status === 429) {
        return { kind: "unavailable", error: new ApiError(res.status, `http_${res.status}`, "httpError.server") };
      }
      if (!res.ok) return { kind: "rejected" };
      const data = (await res.json()) as Pick<TokenResponse, "access_token" | "refresh_token" | "expires_in">;
      // Stored before the lock is released, so the next tab finds it.
      handlers?.onRefreshed(refreshToken, data.access_token, data.refresh_token, data.expires_in ?? 1800);
      return { kind: "refreshed" };
    }).finally(() => {
      // Callers already hold this promise; later 401s start a new rotation
      // with whatever refresh token is current by then.
      refreshInFlight = null;
    });
  }
  return refreshInFlight;
}

/** The current access token, for callers that open their own connection
 *  (the realtime event stream) rather than going through `apiFetch`. */
export function getAccessToken(): string | null {
  return handlers?.getAccessToken() ?? null;
}

/**
 * A 401 outside `apiFetch`: refresh the session once, the same way a request
 * would, and return the token to retry with — or null when the session is over
 * (the app is signed out, as after any rejected refresh) or the refresh could
 * not be answered (retry later).
 */
export async function refreshAccessToken(): Promise<string | null> {
  if (!handlers) return null;
  const sentToken = handlers.getAccessToken();
  const refreshToken = handlers.getRefreshToken();
  if (!refreshToken) return null;
  const outcome = await refreshTokens(refreshToken);
  if (outcome.kind === "refreshed") return handlers.getAccessToken();
  if (outcome.kind === "unavailable") return null;
  // Rejected — unless another tab rotated the pair first (then it is current).
  if (handlers.getRefreshToken() !== refreshToken || handlers.getAccessToken() !== sentToken) {
    return handlers.getAccessToken();
  }
  handlers.onExpired();
  return null;
}

/** Codes of a feature the server has no provider for, or whose provider is down. */
const FEATURE_UNAVAILABLE = new Set(["llm.not_configured", "speech_recognition_unavailable", "audio_unavailable"]);
const featureListeners = new Set<() => void>();
/** Told whenever an endpoint refuses because its feature is unavailable. Returns the unsubscribe. */
export function onFeatureUnavailable(listener: () => void): () => void {
  featureListeners.add(listener);
  return () => void featureListeners.delete(listener);
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** multipart FormData body (skips JSON encoding). */
  form?: FormData;
  query?: Record<string, string | number | boolean | undefined | null>;
  auth?: boolean; // default true
  /** internal: prevents infinite refresh loops. */
  _retry?: boolean;
  signal?: AbortSignal;
  /** "text" returns the raw body (e.g. a CSV download) instead of parsed JSON;
   *  "blob" the bytes (audio the API streams itself). */
  responseType?: "json" | "text" | "blob";
  /** Let the request outlive the page (a save sent as the tab closes): the
   *  browser cancels ordinary fetches at unload. Small bodies only (64 KB). */
  keepalive?: boolean;
}

/**
 * Whether an API path could leave the endpoint it names once the URL parser
 * reads it. Paths are built from ids, and some ids come from the address bar
 * (`/lectures/:lectureId`, `/friend/invite/:token`), which the router decodes:
 * a crafted link can put `..`, `%2e%2e`, a backslash (read as `/`) or a `?` /
 * `#` (which cut off the rest of the path) into one. Sent as is, that request
 * would go — with the member's token, and for a POST with its body — to
 * another endpoint (`/lectures/..\..\subscriptions\cancel?/practice` is
 * `POST /subscriptions/cancel`). No real id contains these, and query
 * parameters travel in `query`, never in the path.
 */
function escapesEndpoint(path: string): boolean {
  return /[?#\\]/.test(path) || path.split("/").some((seg) => /^(?:\.|%2e){1,2}$/i.test(seg));
}

function buildUrl(path: string, query?: RequestOptions["query"]): string {
  if (!path.startsWith("http") && escapesEndpoint(path)) {
    // Nothing on the server answers to it: the same as a missing item.
    throw new ApiError(404, "not_found", "httpError.notFound");
  }
  // api-contract-ignore: the http client itself; its callers' paths are checked
  const url = new URL(path.startsWith("http") ? path : API_BASE_URL + path, window.location.origin);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

/**
 * 401s that refuse a credential the request itself carried, not the session:
 * a wrong current password on POST /auth/password/change or DELETE
 * /auth/account (`invalid_credentials`), an account no longer active, a social
 * token that did not verify (`auth.social_*`). A missing, expired or ended
 * access token is `unauthorized` (src/common/security/auth.py). Refreshing for
 * a credential refusal spent a refresh rotation for nothing and sent the
 * request a second time, which also counted twice against the per-member
 * password-change limit. Any other 401 is still taken as the token's.
 */
const CREDENTIAL_REFUSALS = new Set(["invalid_credentials", "account_inactive"]);

async function refusesCredential(res: Response): Promise<boolean> {
  try {
    const body: unknown = await res.clone().json();
    const code = body && typeof body === "object" ? (body as ProblemBody).code : undefined;
    return typeof code === "string" && (CREDENTIAL_REFUSALS.has(code) || code.startsWith("auth.social_"));
  } catch {
    return false; // no problem body (a proxy, an empty answer): treat as the token's
  }
}

export async function apiFetch<T = unknown>(path: string, opts: RequestOptions = {}): Promise<T> {
  const {
    method = "GET",
    body,
    form,
    query,
    auth = true,
    _retry = false,
    signal,
    responseType = "json",
    keepalive,
  } = opts;
  const headers: Record<string, string> = { accept: "application/json" };
  // Our API only (never a third-party URL): the per-install id the
  // phone-number friend lookups are budgeted by (lib/installId).
  if (!path.startsWith("http") || path.startsWith(API_BASE_URL)) headers["x-install-id"] = installId();
  const sentToken = auth ? (handlers?.getAccessToken() ?? null) : null;
  if (sentToken) headers.authorization = `Bearer ${sentToken}`;
  let payload: BodyInit | undefined;
  if (form) {
    payload = form; // browser sets multipart boundary
  } else if (body !== undefined) {
    headers["content-type"] = "application/json";
    payload = JSON.stringify(body);
  }

  // Built before the request: a refused path is an ApiError, not a network failure.
  const url = buildUrl(path, query);
  let res: Response;
  try {
    // api-contract-ignore: the http client itself; its callers' paths are checked
    res = await fetch(url, { method, headers, body: payload, signal, keepalive });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new NetworkError();
  }

  // Auto-refresh on 401 for authenticated calls (once) — when the 401 is about
  // the access token, not a credential the request itself carried.
  const refreshToken =
    res.status === 401 && auth && !_retry && !(await refusesCredential(res)) ? handlers?.getRefreshToken() : null;
  if (handlers && refreshToken) {
    const retry = () => apiFetch<T>(path, { ...opts, _retry: true });
    // Another call already refreshed while this one was in flight: the 401 was
    // for the old access token, so retry rather than spend the new refresh token.
    if (handlers.getAccessToken() !== sentToken) return retry();
    const outcome = await refreshTokens(refreshToken);
    if (outcome.kind === "refreshed") return retry();
    if (outcome.kind === "unavailable") throw outcome.error;
    // Rejected — unless the stored pair changed meanwhile (another tab rotated
    // the same token first), in which case the current pair is still good.
    if (handlers.getRefreshToken() !== refreshToken) return retry();
    handlers.onExpired();
  }

  if (res.status === 204) return undefined as T;

  if (res.ok && responseType === "blob") return (await res.blob()) as T;
  let data: unknown = null;
  const text = await res.text();
  if (res.ok && responseType === "text") return text as T;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { detail: text };
    }
  }

  if (!res.ok) {
    // The problem body (RFC 7807 plus our `code` / `details` / `errors`), when there is one.
    const problem: ProblemBody = data && typeof data === "object" ? data : {};
    const code = problem.code || problem.title || "error";
    if (FEATURE_UNAVAILABLE.has(code)) featureListeners.forEach((listener) => listener());
    const detail = problem.detail || friendlyFallback(res.status);
    throw new ApiError(res.status, code, detail, problem.details, pickFieldErrors(problem.errors));
  }
  return data as T;
}

interface ProblemBody {
  code?: string;
  title?: string;
  detail?: string;
  details?: Record<string, unknown>;
  errors?: unknown;
}

function friendlyFallback(status: number): string {
  if (status >= 500) return "httpError.server";
  if (status === 404) return "httpError.notFound";
  if (status === 403) return "httpError.forbidden";
  return "httpError.badRequest";
}

export const http = {
  get: <T>(p: string, query?: RequestOptions["query"], o?: RequestOptions) =>
    apiFetch<T>(p, { ...o, method: "GET", query }),
  post: <T>(p: string, body?: unknown, o?: RequestOptions) => apiFetch<T>(p, { ...o, method: "POST", body }),
  put: <T>(p: string, body?: unknown, o?: RequestOptions) => apiFetch<T>(p, { ...o, method: "PUT", body }),
  patch: <T>(p: string, body?: unknown, o?: RequestOptions) => apiFetch<T>(p, { ...o, method: "PATCH", body }),
  del: <T>(p: string, o?: RequestOptions) => apiFetch<T>(p, { ...o, method: "DELETE" }),
  /** multipart upload; POST unless `o.method` says otherwise (e.g. "PUT"). */
  upload: <T>(p: string, form: FormData, o?: RequestOptions) => apiFetch<T>(p, { method: "POST", ...o, form }),
};

/**
 * Turn any thrown value into a user-friendly message in the active language.
 *
 * An API error shows the app's sentence for its `code` / `details.reason`
 * (i18n/apiErrors), never the server's English `detail`; a code the catalogs
 * don't know gets the generic message for its HTTP status. Anything else is
 * either one of our catalog keys (translated) or display text (passed through).
 */
export function errorMessage(e: unknown): string {
  if (e instanceof ApiError) {
    return apiErrorText(e) ?? resolveMessage(friendlyFallback(e.status));
  }
  if (e instanceof NetworkError) return resolveMessage(e.message);
  if (e instanceof Error && e.message) return resolveMessage(e.message);
  return resolveMessage("httpError.unknown");
}

/** A password the request carried was wrong (`401 invalid_credentials`). */
export function isWrongPassword(e: unknown): boolean {
  return e instanceof ApiError && e.status === 401 && e.code === "invalid_credentials";
}

/** The API answered 404: the thing asked for does not exist (or not for you). */
export function isNotFound(e: unknown): boolean {
  return e instanceof ApiError && e.status === 404;
}

/** react-query `retry`: up to two retries, none for a 404 (retrying cannot
 * make a missing item appear). */
export function retryUnlessNotFound(failureCount: number, error: unknown): boolean {
  return !isNotFound(error) && failureCount < 2;
}
