import test from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { pool, closePool } from '../src/db/pool';
import { insertUser } from '../src/repositories/userRepo';
import { hashPassword } from '../src/auth/password';
import { clearIpLockCache } from '../src/auth/ipLock';
import { CSRF_HEADER } from '../src/auth/sessions';
import { kOrgId } from '../../src/types/models';
import { AppUser, UserRole } from '../../src/types/user';
import { newUserId } from '../src/domain/ids';

/**
 * Phones: "the dashboard shows for a second, then it's back to the login screen".
 *
 * 1. The phone refused the session cookie (Safari / every iPhone browser treat
 *    it as cross-site), so the first request after login was a 401. The session
 *    now also travels as `Authorization: Bearer <token>`, which no cookie policy
 *    can block.
 * 2. An office-locked user outside the office got in, then the first request
 *    threw them out. Login itself now refuses, with the reason.
 */

let app: FastifyInstance;
let broker: string, locked: string;
let savedOfficeIp = '';
const PASSWORD = 'Phone-Test-2026!';

test.before(async () => {
  broker = newUserId(); locked = newUserId();
  const hash = await hashPassword(PASSWORD);
  const now = new Date().toISOString();
  await insertUser({
    user: new AppUser(broker, 'Phone Broker', `${broker}@test.local`, UserRole.broker, true, 'QA', undefined, now),
    passwordHash: hash, mustChangePassword: false,
  });
  await insertUser({
    user: new AppUser(locked, 'Office Only', `${locked}@test.local`, UserRole.broker, true, 'QA', undefined, now, true),
    passwordHash: hash, mustChangePassword: false,
  });
  const [rows] = await pool.query<any[]>('SELECT office_ip FROM settings WHERE org_id = ?', [kOrgId]);
  savedOfficeIp = rows.length ? String(rows[0].office_ip ?? '') : '';
  app = await buildApp();
  await app.ready();
});

test.after(async () => {
  await pool.query('UPDATE settings SET office_ip = ? WHERE org_id = ?', [savedOfficeIp, kOrgId]);
  clearIpLockCache();
  await pool.query('DELETE FROM sessions WHERE user_id IN (?, ?)', [broker, locked]);
  await app.close();
  await closePool();
});

const login = (id: string, headers: Record<string, string> = {}) => app.inject({
  method: 'POST', url: '/api/auth/login', headers,
  payload: { email: `${id}@test.local`, password: PASSWORD },
});

test('login hands back a session token; with ONLY that header (no cookie) the user stays signed in', async () => {
  const res = await login(broker);
  assert.equal(res.statusCode, 200, res.body);
  const body = res.json();
  assert.ok(typeof body.sessionToken === 'string' && body.sessionToken.length > 20);

  // A phone that dropped the cookie: no cookie header at all.
  const bearer = { authorization: `Bearer ${body.sessionToken}` };
  const who = await app.inject({ method: 'GET', url: '/api/auth/session', headers: bearer });
  assert.equal(who.json().user?.id, broker, 'session restored from the header — survives a reload');

  const data = await app.inject({ method: 'GET', url: '/api/properties/unseen', headers: bearer });
  assert.equal(data.statusCode, 200, 'the first data request no longer 401s');

  const noAuth = await app.inject({ method: 'GET', url: '/api/properties/unseen' });
  assert.equal(noAuth.statusCode, 401, 'and without it, still refused');
});

test('a wrong or revoked token is refused; CSRF is still checked on writes', async () => {
  const bogus = await app.inject({
    method: 'GET', url: '/api/properties/unseen', headers: { authorization: 'Bearer not-a-real-token' },
  });
  assert.equal(bogus.statusCode, 401);

  const { sessionToken, csrfToken } = (await login(broker)).json();
  const bearer = { authorization: `Bearer ${sessionToken}` };
  const noCsrf = await app.inject({ method: 'POST', url: '/api/notifications/read', headers: bearer, payload: { ids: [] } });
  assert.equal(noCsrf.statusCode, 403, 'a write without the CSRF token is rejected');

  const out = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { ...bearer, [CSRF_HEADER]: csrfToken } });
  assert.equal(out.statusCode, 200);
  const after = await app.inject({ method: 'GET', url: '/api/properties/unseen', headers: bearer });
  assert.equal(after.statusCode, 401, 'signing out kills the token');
});

test('office lock: refused AT LOGIN outside the office (with the reason), allowed from the office IP behind the proxy', async () => {
  await pool.query('UPDATE settings SET office_ip = ? WHERE org_id = ?', ['10.9.9.9', kOrgId]);
  clearIpLockCache();

  const outside = await login(locked, { 'x-forwarded-for': '94.200.1.2' });
  assert.equal(outside.statusCode, 403, outside.body);
  assert.match(outside.json().error.message, /office network/);

  // serve-frontend.js / nginx on this machine forward the real client address.
  const inside = await login(locked, { 'x-forwarded-for': '10.9.9.9' });
  assert.equal(inside.statusCode, 200, inside.body);
  const bearer = { authorization: `Bearer ${inside.json().sessionToken}`, 'x-forwarded-for': '10.9.9.9' };
  assert.equal((await app.inject({ method: 'GET', url: '/api/properties/unseen', headers: bearer })).statusCode, 200);

  // An unlocked user is unaffected anywhere.
  assert.equal((await login(broker, { 'x-forwarded-for': '94.200.1.2' })).statusCode, 200);
});
