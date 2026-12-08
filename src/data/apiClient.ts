/**
 * The one door to the backend.
 *
 * Everything the app knows now comes through here. Three things matter:
 *
 *  1. `credentials: 'include'` — the session is an httpOnly cookie. Phones
 *     (Safari, every iPhone browser) may refuse that cookie, so the token from
 *     login is also kept here and sent as `Authorization: Bearer` — see
 *     `setSessionToken`.
 *
 *  2. The CSRF token is kept in memory (set from the login/session response)
 *     and echoed in a header on every mutation. The server rejects a mismatch.
 *
 *  3. Errors arrive as `{ error: { code, message } }` and become `ApiError`.
 *     `message` is written server-side to be shown to a user as-is, which is
 *     how the old signIn() strings survive unchanged.
 */

const BASE = process.env.REACT_APP_API_URL ?? 'http://localhost:4000';
const CSRF_HEADER = 'x-csrf-token';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** The caller's session is gone — the app should bounce to /login. */
  get isAuth(): boolean { return this.status === 401; }
  get isForbidden(): boolean { return this.status === 403; }
  get isViewCap(): boolean { return this.code === 'view_cap_reached'; }
  /** The row changed underneath us (e.g. a request already decided). */
  get isConflict(): boolean { return this.status === 409; }
}

/**
 * The CSRF token, held in memory rather than read from the readable cookie.
 *
 * The double-submit cookie only works when the frontend and API are the same
 * site — a page can read a cookie set by its own origin, never one set by a
 * different origin, regardless of SameSite. This deployment has the frontend
 * and API on unrelated domains, so `document.cookie` can never see
 * `prospector_csrf` here even though the browser dutifully sends it back to
 * the API. The server already echoes the same token in the JSON body of
 * login/session/change-password; AuthContext feeds it in via `setCsrfToken`
 * and every mutation reads it from here instead.
 */
let csrfToken: string | null = null;
export function setCsrfToken(token: string | null): void { csrfToken = token; }

/**
 * The session token, sent as `Authorization: Bearer` on every request.
 *
 * Without it, a phone that refuses the session cookie signs in, shows the app
 * for a moment, and is bounced back to login by the first data request (401).
 * Kept in localStorage so it survives a reload, like the cookie would.
 */
const TOKEN_KEY = 'prospector.session.v1';
let sessionToken: string | null = (() => {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
})();
export function setSessionToken(token: string | null | undefined): void {
  sessionToken = token || null;
  try {
    if (sessionToken) localStorage.setItem(TOKEN_KEY, sessionToken);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* storage blocked: the cookie still works where allowed */ }
}
const authHeader = (h: Record<string, string>) => {
  if (sessionToken) h['authorization'] = `Bearer ${sessionToken}`;
  return h;
};

/** Listeners for "you've been signed out" — AuthContext subscribes. */
type AuthLostHandler = (reason?: string) => void;
const authLostHandlers = new Set<AuthLostHandler>();
export function onAuthLost(handler: AuthLostHandler): () => void {
  authLostHandlers.add(handler);
  return () => authLostHandlers.delete(handler);
}

const SAFE_METHODS = new Set(['GET', 'HEAD']);

export interface RequestOptions {
  method?: string;
  body?: unknown;
  query?: Record<string, unknown>;
  signal?: AbortSignal;
  /** Skip the sign-out broadcast on 401 (used by the session probe on boot). */
  quiet?: boolean;
}

function buildUrl(path: string, query?: Record<string, unknown>): string {
  // An empty REACT_APP_API_URL means "same origin": the page's own server
  // proxies /api to the backend (serve-frontend.js), so the session cookie is
  // first-party — Safari and every iPhone browser block it cross-site.
  const url = new URL(path.startsWith('http') ? path : `${BASE}${path}`, window.location.origin);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      // Skip empties so `?community=` doesn't become a filter for "".
      if (v == null || v === '' || (typeof v === 'boolean' && !v)) continue;
      url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

/**
 * Retry only what is safe to retry.
 *
 * GETs are idempotent, so a dropped connection or a 502 can be retried without
 * risk. Mutations are NEVER retried automatically: replaying "log this call" or
 * "approve this request" would double-write, and there are no idempotency keys.
 * A failed mutation surfaces to the user instead.
 */
const RETRYABLE_STATUS = new Set([502, 503, 504]);
const MAX_ATTEMPTS = 3;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const url = buildUrl(path, options.query);
  const isSafe = SAFE_METHODS.has(method);

  const headers: Record<string, string> = authHeader({});
  if (options.body !== undefined) headers['content-type'] = 'application/json';
  if (!isSafe) {
    if (csrfToken) headers[CSRF_HEADER] = csrfToken;
  }

  let lastError: unknown;

  for (let attempt = 1; attempt <= (isSafe ? MAX_ATTEMPTS : 1); attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers,
        credentials: 'include',
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: options.signal,
      });
    } catch (err) {
      // Network-level failure (offline, DNS, connection reset).
      if ((err as Error).name === 'AbortError') throw err;
      lastError = new ApiError(0, 'network', 'Cannot reach the server. Check your connection.');
      if (isSafe && attempt < MAX_ATTEMPTS) {
        await sleep(attempt * 300);
        continue;
      }
      throw lastError;
    }

    if (res.status === 204) return undefined as T;

    if (res.ok) {
      // A web page instead of JSON: this address isn't the API (the frontend was
      // built pointing at itself and its host has no /api route). Say so plainly.
      if ((res.headers.get('content-type') || '').includes('text/html')) {
        throw new ApiError(0, 'not_the_api',
          'Cannot reach the server: this site is not connected to its API. Tell your admin (the app was built without the API address).');
      }
      const text = await res.text();
      if (!text) return undefined as T;
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new ApiError(res.status, 'bad_response', 'The server sent something unreadable.');
      }
    }

    if (RETRYABLE_STATUS.has(res.status) && isSafe && attempt < MAX_ATTEMPTS) {
      await sleep(attempt * 300);
      continue;
    }

    const error = await toApiError(res);
    // A 401 anywhere means the session died (expired, or the account was
    // deactivated mid-session — which the server can now actually enforce).
    if (error.status === 401 && !options.quiet) {
      authLostHandlers.forEach(h => h(error.message));
    }
    throw error;
  }

  throw lastError ?? new ApiError(0, 'unknown', 'Something went wrong. Please try again.');
}

async function toApiError(res: Response): Promise<ApiError> {
  let code = 'error';
  let message = 'Something went wrong. Please try again.';
  let details: unknown;
  try {
    const body = await res.json();
    if (body?.error) {
      code = body.error.code ?? code;
      message = body.error.message ?? message;
      details = body.error.details;
    }
  } catch {
    // Non-JSON error body (a proxy's HTML 502 page, say) — keep the defaults.
  }
  return new ApiError(res.status, code, message, details);
}

export const get = <T>(path: string, query?: Record<string, unknown>, signal?: AbortSignal) =>
  api<T>(path, { method: 'GET', query, signal });

export const post = <T>(path: string, body?: unknown) =>
  api<T>(path, { method: 'POST', body });

export const patch = <T>(path: string, body?: unknown) =>
  api<T>(path, { method: 'PATCH', body });

export const del = <T>(path: string) =>
  api<T>(path, { method: 'DELETE' });

/** Fetch a binary response (e.g. an .xlsx export) as a Blob, cookies included. */
export async function download(path: string, query?: Record<string, unknown>): Promise<Blob> {
  const res = await fetch(buildUrl(path, query), { method: 'GET', credentials: 'include', headers: authHeader({}) });
  if (res.status === 401) {
    authLostHandlers.forEach(h => h('Your session has expired.'));
    throw new ApiError(401, 'unauthorized', 'Your session has expired.');
  }
  if (!res.ok) throw await toApiError(res);
  return res.blob();
}

/**
 * Multipart upload — the import wizard. Deliberately not routed through `api()`:
 * the browser must set its own multipart boundary, so we mustn't send a
 * content-type header.
 */
export async function upload<T>(path: string, file: File, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  form.append('file', file);

  const headers: Record<string, string> = authHeader({});
  if (csrfToken) headers[CSRF_HEADER] = csrfToken;

  const res = await fetch(buildUrl(path), {
    method: 'POST',
    headers,
    credentials: 'include',
    body: form,
  });

  if (!res.ok) {
    const error = await toApiError(res);
    if (error.status === 401) authLostHandlers.forEach(h => h(error.message));
    throw error;
  }
  return res.json() as Promise<T>;
}

/** The caller's UTC offset in minutes, so the server's "today" matches theirs. */
export function tzOffsetMinutes(): number {
  // getTimezoneOffset() is minutes to ADD to local to reach UTC; the server
  // wants minutes to SUBTRACT from UTC to reach local, hence the negation.
  return -new Date().getTimezoneOffset();
}
