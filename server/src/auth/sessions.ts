import { randomBytes, createHash } from 'crypto';
import type { PoolConnection } from 'mysql2/promise';
import { pool, Row } from '../db/pool';
import { env } from '../config/env';

/**
 * Server-side sessions in MySQL.
 *
 * The reference implementation kept the signed-in user's *id* in sessionStorage
 * and trusted it on reload — i.e. the client asserted who it was. Here the
 * client holds an opaque random token in an httpOnly cookie it cannot read, and
 * the server holds the mapping. Two consequences that matter:
 *
 *  - Only a SHA-256 of the token is stored, so a database dump doesn't hand an
 *    attacker live sessions.
 *  - Deactivating a user can actually terminate their sessions (`revokeAllFor`),
 *    which the client-side version could never do — AuthContext.refreshFrom was
 *    written for this and then never called.
 */

export const SESSION_COOKIE = 'prospector_session';
export const CSRF_COOKIE = 'prospector_csrf';
export const CSRF_HEADER = 'x-csrf-token';

/**
 * The session token, from the cookie or an `Authorization: Bearer` header.
 *
 * The header exists because phones drop the cookie: Safari (and every iPhone
 * browser, which are all Safari underneath) refuses cookies it considers
 * cross-site, and some Android setups do too. Login then "works" for a second
 * and the very next request comes back 401. The app keeps the token it got at
 * login and sends it as a header, which no cookie policy can block.
 */
export function sessionTokenOf(req: { cookies?: Record<string, string | undefined>; headers: Record<string, unknown> }): string | undefined {
  const fromCookie = req.cookies?.[SESSION_COOKIE];
  if (fromCookie) return fromCookie;
  const h = req.headers['authorization'];
  if (typeof h === 'string' && h.startsWith('Bearer ')) {
    const t = h.slice(7).trim();
    if (t && t.length <= 200) return t;
  }
  return undefined;
}

export interface SessionRecord {
  userId: string;
  csrfToken: string;
  expiresAt: Date;
}

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

export interface NewSession {
  token: string;
  csrfToken: string;
  expiresAt: Date;
}

export async function createSession(
  userId: string,
  meta: { userAgent?: string; ip?: string },
  cx?: PoolConnection,
): Promise<NewSession> {
  const db = cx ?? pool;
  const token = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('hex');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + env.sessionTtlHours * 3600_000);

  await db.query(
    `INSERT INTO sessions (token_hash, user_id, csrf_token, created_at, last_seen_at, expires_at, user_agent, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      hashToken(token), userId, csrfToken, now, now, expiresAt,
      meta.userAgent?.slice(0, 255) ?? null,
      meta.ip?.slice(0, 64) ?? null,
    ],
  );

  return { token, csrfToken, expiresAt };
}

/**
 * Look up a live session. Expired rows are treated as absent and swept lazily.
 * Also slides `last_seen_at` so an active user isn't logged out mid-session.
 *
 * UTC_TIMESTAMP, not NOW(): `createSession` binds JS Dates and the pool is
 * opened with timezone 'Z', so both columns hold UTC. NOW() answers in the
 * server's local zone, which on a UTC+4 box retired every session four hours
 * before its TTL was up.
 */
export async function readSession(token: string): Promise<SessionRecord | null> {
  const [rows] = await pool.query<Row[]>(
    `SELECT user_id, csrf_token, expires_at FROM sessions
     WHERE token_hash = ? AND expires_at > UTC_TIMESTAMP(3) LIMIT 1`,
    [hashToken(token)],
  );
  if (rows.length === 0) return null;

  const r = rows[0];
  // Fire-and-forget touch: never block a request on session bookkeeping.
  pool
    .query('UPDATE sessions SET last_seen_at = UTC_TIMESTAMP(3) WHERE token_hash = ?', [hashToken(token)])
    .catch(() => { /* touch is best-effort */ });

  return {
    userId: r.user_id as string,
    csrfToken: r.csrf_token as string,
    expiresAt: r.expires_at as Date,
  };
}

export async function revokeSession(token: string): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE token_hash = ?', [hashToken(token)]);
}

/** Used when a user is deactivated, or changes their password. */
export async function revokeAllFor(userId: string, cx?: PoolConnection): Promise<void> {
  const db = cx ?? pool;
  await db.query('DELETE FROM sessions WHERE user_id = ?', [userId]);
}

/** Housekeeping — called on a timer by the server. */
export async function sweepExpiredSessions(): Promise<number> {
  const [res] = await pool.query('DELETE FROM sessions WHERE expires_at <= UTC_TIMESTAMP(3)');
  return (res as { affectedRows?: number }).affectedRows ?? 0;
}

/**
 * `SameSite=Strict` cookies are never sent on a cross-site fetch — not even a
 * same-tab XHR the page itself makes. That's fine when the frontend and API
 * share a site (plain `localhost` dev), but it silently drops the cookie on
 * every request when they're exposed on different hostnames (a reverse proxy,
 * or a cloud dev environment that forwards each port to its own subdomain) —
 * login succeeds, the very next request 401s, and the app bounces to /login.
 * `SameSite=None` is required for that case, and browsers only honour `None`
 * alongside `Secure`, so the two toggle together with `COOKIE_SECURE`.
 */
const sameSite = env.cookieSecure ? ('none' as const) : ('strict' as const);

export function sessionCookieOptions(expiresAt: Date) {
  return {
    httpOnly: true,
    secure: env.cookieSecure,
    sameSite,
    path: '/',
    expires: expiresAt,
  };
}

/**
 * The CSRF cookie is deliberately readable by JS: it's the "double submit"
 * half. The session cookie stays httpOnly; a cross-site attacker can cause the
 * browser to send it, but cannot read this value to echo it back in the header.
 */
export function csrfCookieOptions(expiresAt: Date) {
  return {
    httpOnly: false,
    secure: env.cookieSecure,
    sameSite,
    path: '/',
    expires: expiresAt,
  };
}
