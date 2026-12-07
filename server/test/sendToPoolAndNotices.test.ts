import test from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { pool, closePool } from '../src/db/pool';
import { saveProperties, findPropertyById } from '../src/repositories/propertyRepo';
import { insertUser } from '../src/repositories/userRepo';
import { insertNotification, NotificationKind } from '../src/repositories/notificationRepo';
import { createSession, SESSION_COOKIE, CSRF_HEADER } from '../src/auth/sessions';
import { OwnerInfo, Property, PropertyState, kOrgId } from '../../src/types/models';
import { AppUser, UserRole } from '../../src/types/user';
import { ImportPipeline } from '../../src/logic/importPipeline';
import { newPropertyId, newUserId } from '../src/domain/ids';

/**
 * "Send to pool" (a broker hands back their own units), the "new units assigned
 * to you" notice, and dismissing notices — through the real HTTP layer.
 */

let app: FastifyInstance;
let manager: string, brokerX: string, brokerY: string;
const auth: Record<string, { cookie: string; csrf: string }> = {};

test.before(async () => {
  manager = newUserId(); brokerX = newUserId(); brokerY = newUserId();
  const mk = (id: string, name: string, role: UserRole) => insertUser({
    user: new AppUser(id, name, `${id}@test.local`, role, true, 'QA', undefined, new Date().toISOString()),
    passwordHash: 'scrypt$131072$8$1$AAAA$AAAA', mustChangePassword: false,
  });
  await mk(manager, 'Manager M', UserRole.manager);
  await mk(brokerX, 'Broker X', UserRole.broker);
  await mk(brokerY, 'Broker Y', UserRole.broker);
  for (const id of [manager, brokerX, brokerY]) {
    const s = await createSession(id, {});
    auth[id] = { cookie: `${SESSION_COOKIE}=${s.token}`, csrf: s.csrfToken };
  }
  app = await buildApp();
  await app.ready();
});

test.after(async () => {
  await pool.query('DELETE FROM notifications WHERE user_id IN (?, ?, ?)', [manager, brokerX, brokerY]);
  await pool.query('DELETE FROM properties WHERE org_id = ?', [kOrgId]);
  await app.close();
  await closePool();
});

async function call(who: string, method: 'GET' | 'POST', url: string, body?: unknown) {
  const res = await app.inject({
    method, url,
    headers: { cookie: auth[who].cookie, [CSRF_HEADER]: auth[who].csrf },
    ...(body !== undefined ? { payload: body as object } : {}),
  });
  return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
}

function unit(n: string, owner: string, phone: string, community = 'Pool Hills'): Property {
  const unitKey = ImportPipeline.unitKeyFor({ community, building: 'Tower', unitNumber: n })!;
  const now = new Date().toISOString();
  return new Property(
    newPropertyId(), kOrgId, '', PropertyState.pool, unitKey, community,
    undefined, 'Tower', n, undefined, 'Villa', 4, 2500, undefined, undefined, undefined, 0,
    undefined, undefined, undefined, new OwnerInfo(owner, phone), now, now,
  );
}
const hold = (p: Property, broker: string, state = PropertyState.assigned) => {
  p.state = state; p.assignedTo = broker; p.assignedAt = new Date().toISOString();
  p.assignmentExpiresAt = new Date(Date.now() + 86400_000).toISOString();
};

async function seed() {
  await pool.query('DELETE FROM requests WHERE org_id = ?', [kOrgId]);
  await pool.query('DELETE FROM calls WHERE org_id = ?', [kOrgId]);
  await pool.query('DELETE FROM notifications WHERE user_id IN (?, ?, ?)', [manager, brokerX, brokerY]);
  await pool.query('DELETE FROM properties WHERE org_id = ?', [kOrgId]);
  // x1 + x2: one owner, same area, both with X. x3: X, another owner. xd: X, do-not-call. y1: Y.
  const x1 = unit('1', 'Xena Owner', '971501110001'); hold(x1, brokerX);
  const x2 = unit('2', 'Xena Owner', '971501110001'); hold(x2, brokerX, PropertyState.portfolio);
  const x3 = unit('3', 'Other Owner', '971501110003'); hold(x3, brokerX);
  const xd = unit('4', 'Dnc Owner', '971501110004'); hold(xd, brokerX, PropertyState.dnc);
  const y1 = unit('5', 'Yusuf Owner', '971501110005'); hold(y1, brokerY);
  const p1 = unit('6', 'Pool Owner', '971501110006');
  const p2 = unit('7', 'Pool Owner 2', '971501110007');
  await saveProperties([x1, x2, x3, xd, y1, p1, p2]);
  return { x1, x2, x3, xd, y1, p1, p2 };
}

// ── Send to pool ─────────────────────────────────────────────────────────────

test('send to pool: only the chosen unit goes back — the owner\'s other units stay mine', async () => {
  const { x1, x2, x3 } = await seed();
  const r = await call(brokerX, 'POST', '/api/properties/release', { propertyIds: [x1.id] });
  assert.equal(r.status, 200);
  assert.equal(r.json.released, 1, 'only x1');
  const p = (await findPropertyById(x1.id))!;
  assert.equal(p.state, PropertyState.pool);
  assert.equal(p.assignedTo, undefined);
  assert.equal(p.assignmentExpiresAt, undefined);
  assert.equal((await findPropertyById(x2.id))!.assignedTo, brokerX, 'same owner, same area — stays with me');
  assert.equal((await findPropertyById(x3.id))!.assignedTo, brokerX, 'an unrelated unit of mine is untouched');

  const [audit] = await pool.query<any[]>(
    "SELECT actor_id, detail FROM audit WHERE action = 'reclaim' AND detail LIKE 'Sent back to the pool%' ORDER BY at DESC LIMIT 1");
  assert.equal(audit[0].actor_id, brokerX);
  assert.equal(audit[0].detail, 'Sent back to the pool by Broker X');
});

test('send to pool: refused for a unit that is not mine — and nothing moves', async () => {
  const { x3, y1, p1 } = await seed();
  const other = await call(brokerX, 'POST', '/api/properties/release', { propertyIds: [y1.id] });
  assert.equal(other.status, 403);
  assert.equal((await findPropertyById(y1.id))!.assignedTo, brokerY);

  const mixed = await call(brokerX, 'POST', '/api/properties/release', { propertyIds: [x3.id, y1.id] });
  assert.equal(mixed.status, 403, 'one foreign unit refuses the batch');
  assert.equal((await findPropertyById(x3.id))!.assignedTo, brokerX, 'all-or-nothing');

  assert.equal((await call(brokerX, 'POST', '/api/properties/release', { propertyIds: [p1.id] })).status, 403,
    'a pool unit is nobody\'s to send back');
});

test('send to pool: a do-not-call unit stays put; bulk returns the rest', async () => {
  const { x1, x3, xd } = await seed();
  const r = await call(brokerX, 'POST', '/api/properties/release', { propertyIds: [x1.id, x3.id, xd.id] });
  assert.equal(r.status, 200);
  assert.equal(r.json.released, 2, 'x1 + x3, nothing else');
  const d = (await findPropertyById(xd.id))!;
  assert.equal(d.state, PropertyState.dnc);
  assert.equal(d.assignedTo, brokerX);
});

test('send to pool: a manager can send back units assigned to themselves, not others\' (they reclaim those)', async () => {
  const { y1 } = await seed();
  assert.equal((await call(manager, 'POST', '/api/properties/release', { propertyIds: [y1.id] })).status, 403);
  assert.equal((await call(brokerX, 'POST', '/api/properties/release', { propertyIds: [] })).status, 400);
});

// ── "Assigned to you" notice ─────────────────────────────────────────────────

test('assigning units notifies the broker once, opening the first unit', async () => {
  const { p1, p2 } = await seed();
  const r = await call(manager, 'POST', '/api/properties/assign', { propertyIds: [p1.id, p2.id], brokerId: brokerY });
  assert.equal(r.status, 200);
  const notes = (await call(brokerY, 'GET', '/api/notifications')).json;
  const assigned = notes.rows.filter((n: { kind: string }) => n.kind === 'assigned');
  assert.equal(assigned.length, 1, 'one notice per assignment');
  assert.equal(assigned[0].title, '2 new units were assigned to you');
  assert.match(assigned[0].body, /Tower · 6/);
  assert.equal(assigned[0].propertyId, p1.id);
  assert.equal(notes.unread, 1);
  // Nobody else hears about it.
  const x = (await call(brokerX, 'GET', '/api/notifications')).json;
  assert.equal(x.rows.filter((n: { kind: string }) => n.kind === 'assigned').length, 0);
});

test('a single unit says so; approving a request notifies the requester too', async () => {
  const { p1, p2 } = await seed();
  await call(manager, 'POST', '/api/properties/assign', { propertyIds: [p1.id], brokerId: brokerX });
  let n = (await call(brokerX, 'GET', '/api/notifications')).json.rows.filter((r: { kind: string }) => r.kind === 'assigned');
  assert.equal(n[0].title, 'A new unit was assigned to you');

  const req = await call(brokerY, 'POST', `/api/properties/${p2.id}/request-ownership`, {});
  assert.equal(req.status, 200);
  assert.equal((await call(manager, 'POST', `/api/requests/${req.json.id}/approve`, {})).status, 200);
  n = (await call(brokerY, 'GET', '/api/notifications')).json.rows.filter((r: { kind: string }) => r.kind === 'assigned');
  assert.equal(n.length, 1);
  assert.equal(n[0].propertyId, p2.id);
});

// ── Dismissing notices ───────────────────────────────────────────────────────

test('a dismissed notice is gone for good and no longer counts as unread; others are untouched', async () => {
  await seed();
  for (const k of ['a', 'b']) {
    await insertNotification({ userId: brokerX, kind: NotificationKind.assigned, title: `Notice ${k}`, body: '', dedupeKey: `t-${k}` });
  }
  const before = (await call(brokerX, 'GET', '/api/notifications')).json;
  assert.equal(before.unread, 2);
  const a = before.rows.find((r: { title: string }) => r.title === 'Notice a');

  // Someone else can't dismiss my notice.
  assert.equal((await call(brokerY, 'POST', '/api/notifications/dismiss', { ids: [a.id] })).json.dismissed, 0);

  const d = await call(brokerX, 'POST', '/api/notifications/dismiss', { ids: [a.id] });
  assert.equal(d.json.dismissed, 1);
  const after = (await call(brokerX, 'GET', '/api/notifications')).json;
  assert.deepEqual(after.rows.map((r: { title: string }) => r.title), ['Notice b']);
  assert.equal(after.unread, 1);
  // Mark-all-read and a repeat dismiss don't bring it back.
  await call(brokerX, 'POST', '/api/notifications/read', {});
  assert.equal((await call(brokerX, 'POST', '/api/notifications/dismiss', { ids: [a.id] })).json.dismissed, 0);
  assert.equal((await call(brokerX, 'GET', '/api/notifications')).json.rows.length, 1);
  // The row is kept (soft) — the stage follow-up sweep reads its reminder timing.
  const [row] = await pool.query<any[]>('SELECT dismissed_at FROM notifications WHERE id = ?', [a.id]);
  assert.ok(row[0].dismissed_at, 'kept, marked dismissed');
  // And the same dedupe key can't resurrect it.
  assert.equal(await insertNotification({ userId: brokerX, kind: NotificationKind.assigned, title: 'again', body: '', dedupeKey: 't-a' }), false);
});
