import test from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { pool, closePool } from '../src/db/pool';
import { saveProperties, findPropertyById, queryProperties } from '../src/repositories/propertyRepo';
import { insertUser } from '../src/repositories/userRepo';
import { createSession, SESSION_COOKIE, CSRF_HEADER } from '../src/auth/sessions';
import { logCall, repairUnheldHolds } from '../src/services/callService';
import { phoneDigits, searchWords } from '../src/repositories/searchTerms';
import { CallOutcome, OwnerInfo, Property, PropertyState, kOrgId } from '../../src/types/models';
import { AppUser, UserRole } from '../../src/types/user';
import { ImportPipeline } from '../../src/logic/importPipeline';
import { newPropertyId, newUserId } from '../src/domain/ids';

/**
 * v4.8: word-by-word search with phone numbers, a call never pulling a pool unit
 * out of the pool (+ the repair for units it already did), and the "new, not
 * opened yet" red dots.
 */

let app: FastifyInstance;
let manager: string, brokerX: string;
const auth: Record<string, { cookie: string; csrf: string }> = {};

test.before(async () => {
  manager = newUserId(); brokerX = newUserId();
  const mk = (id: string, name: string, role: UserRole) => insertUser({
    user: new AppUser(id, name, `${id}@test.local`, role, true, 'QA', undefined, new Date().toISOString()),
    passwordHash: 'scrypt$131072$8$1$AAAA$AAAA', mustChangePassword: false,
  });
  await mk(manager, 'Manager M', UserRole.manager);
  await mk(brokerX, 'Broker X', UserRole.broker);
  for (const id of [manager, brokerX]) {
    const s = await createSession(id, {});
    auth[id] = { cookie: `${SESSION_COOKIE}=${s.token}`, csrf: s.csrfToken };
  }
  app = await buildApp();
  await app.ready();
});

test.after(async () => {
  await pool.query('DELETE FROM notifications WHERE user_id IN (?, ?)', [manager, brokerX]);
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

function unit(o: { community: string; cluster?: string; n: string; owner: string; phone: string; more?: string }): Property {
  const unitKey = ImportPipeline.unitKeyFor({ community: o.community, cluster: o.cluster, building: 'V', unitNumber: o.n })!;
  const now = new Date().toISOString();
  const owner = new OwnerInfo(o.owner, o.phone);
  if (o.more) owner.phones = [{ label: 'Mobile 1', number: o.phone }, { label: 'Mobile 2', number: o.more }];
  return new Property(
    newPropertyId(), kOrgId, '', PropertyState.pool, unitKey, o.community,
    o.cluster, 'V', o.n, undefined, 'Villa', 4, 2500, undefined, undefined, undefined, 0,
    undefined, undefined, undefined, owner, now, now,
  );
}

async function seed() {
  for (const t of ['requests', 'calls']) await pool.query(`DELETE FROM ${t} WHERE org_id = ?`, [kOrgId]);
  await pool.query('DELETE FROM notifications WHERE user_id IN (?, ?)', [manager, brokerX]);
  await pool.query('DELETE FROM properties WHERE org_id = ?', [kOrgId]);
  const sidra = unit({ community: 'Dubai Hills Estate', cluster: 'Sidra 2', n: '130', owner: 'Mohamed Khalil', phone: '971504465708' });
  const maple = unit({ community: 'Dubai Hills Estate', cluster: 'Maple 3', n: '7', owner: 'Lea Owner', phone: '971551301234' });
  const down = unit({ community: 'Downtown', n: '130', owner: 'Someone Else', phone: '971500000001', more: '971527779999' });
  await saveProperties([sidra, maple, down]);
  return { sidra, maple, down };
}

const ids = async (search: string, ownerHidden = false) =>
  (await queryProperties({ search, ownerHidden, limit: 50, offset: 0 })).rows.map(p => p.id).sort();

// ── Search ───────────────────────────────────────────────────────────────────

test('search words: split on spaces; a typed phone number stays one word', () => {
  assert.deepEqual(searchWords('  sidra   130 '), ['sidra', '130']);
  assert.deepEqual(searchWords('+971 50 446 5708'), ['+971 50 446 5708']);
  assert.equal(phoneDigits('+971 50 446 5708'), '504465708', 'compared on the local 9 digits');
  assert.equal(phoneDigits('0504465708'), '504465708');
  assert.equal(phoneDigits('130'), null, 'too short to be a phone — a unit number');
  assert.equal(phoneDigits('sidra'), null);
});

test('search: every word must match some field, in any order', async () => {
  const { sidra, down } = await seed();
  assert.deepEqual(await ids('sidra 130'), [sidra.id]);
  assert.deepEqual(await ids('130 SIDRA'), [sidra.id], 'order and case do not matter');
  assert.deepEqual(await ids('khalil hills'), [sidra.id], 'owner + community');
  assert.deepEqual(await ids('130'), [sidra.id, down.id].sort(), 'unit number — not the phone that contains 130');
  assert.deepEqual(await ids('sidra 999'), [], 'one word missing = no match');
});

test('search: a phone number finds its unit however it is typed — any of the owner\'s numbers', async () => {
  const { sidra, down } = await seed();
  for (const typed of ['+971 50 446 5708', '0504465708', '504465708', '971504465708', '0504465708 sidra']) {
    const got = await ids(typed);
    assert.ok(got.includes(sidra.id), `"${typed}" finds Sidra 130`);
  }
  assert.deepEqual(await ids('0527779999'), [down.id], 'a second number (Mobile 2) is searched too');
});

test('search: with owner data hidden, neither the owner nor a phone number matches', async () => {
  await seed();
  assert.deepEqual(await ids('0504465708', true), []);
  assert.deepEqual(await ids('+971 50 446 5708', true), []);
  assert.deepEqual(await ids('khalil', true), []);
  assert.equal((await ids('sidra', true)).length, 1, 'location still searchable');
});

// ── A call never pulls a pool unit out of the pool ───────────────────────────

test('"interested" on a pool unit nobody holds keeps it in the pool, outcome recorded', async () => {
  const { sidra } = await seed();
  await logCall({ propertyIds: [sidra.id], brokerId: brokerX, isManager: true, outcome: CallOutcome.interestedSell });
  const p = (await findPropertyById(sidra.id))!;
  assert.equal(p.state, PropertyState.pool);
  assert.equal(p.assignedTo, undefined);
  assert.equal(p.lastOutcome, CallOutcome.interestedSell);
});

test('repair: a unit left "held" by nobody goes back to the pool, and its request can then be approved', async () => {
  const { sidra } = await seed();
  // The broken state the old code left behind: portfolio, nobody holding it.
  await pool.query(
    "UPDATE properties SET state = 'portfolio', assigned_to = NULL, portfolio_since = UTC_TIMESTAMP(3), assignment_expires_at = UTC_TIMESTAMP(3) + INTERVAL 7 DAY WHERE id = ?",
    [sidra.id]);
  assert.equal(await repairUnheldHolds(), 1);
  const p = (await findPropertyById(sidra.id))!;
  assert.equal(p.state, PropertyState.pool);
  assert.equal(p.assignmentExpiresAt, undefined);
  const [audit] = await pool.query<any[]>(
    `SELECT a.detail FROM audit a JOIN audit_properties ap ON ap.audit_id = a.id
      WHERE ap.property_id = ? AND a.action = 'reclaim' ORDER BY a.at DESC LIMIT 1`, [sidra.id]);
  assert.match(audit[0].detail, /nobody holding it/);
  assert.equal(await repairUnheldHolds(), 0, 'idempotent');

  const req = await call(brokerX, 'POST', `/api/properties/${sidra.id}/request-ownership`, {});
  assert.equal(req.status, 200, JSON.stringify(req.json));
  const ok = await call(manager, 'POST', `/api/requests/${req.json.id}/approve`, {});
  assert.equal(ok.status, 200, JSON.stringify(ok.json));
  assert.equal(ok.json.granted, 1);
  assert.equal((await findPropertyById(sidra.id))!.assignedTo, brokerX);
});

// ── Red dots: newly assigned, not opened yet ─────────────────────────────────

test('unseen: a newly assigned unit is flagged until the broker opens it', async () => {
  const { sidra, maple } = await seed();
  assert.equal((await call(manager, 'POST', '/api/properties/assign', { propertyIds: [sidra.id, maple.id], brokerId: brokerX })).status, 200);
  let r = await call(brokerX, 'GET', '/api/properties/unseen');
  assert.deepEqual(r.json.ids.sort(), [sidra.id, maple.id].sort());

  assert.equal((await call(brokerX, 'POST', `/api/properties/${sidra.id}/view`, {})).status, 200);
  r = await call(brokerX, 'GET', '/api/properties/unseen');
  assert.deepEqual(r.json.ids, [maple.id], 'opened → its dot clears');

  // A manager opening it doesn't clear the broker's dot.
  await call(manager, 'POST', `/api/properties/${maple.id}/view`, {});
  assert.deepEqual((await call(brokerX, 'GET', '/api/properties/unseen')).json.ids, [maple.id]);

  // Long-held units (assigned before the window) never light up.
  await pool.query('UPDATE properties SET assigned_at = UTC_TIMESTAMP(3) - INTERVAL 30 DAY WHERE id = ?', [maple.id]);
  assert.deepEqual((await call(brokerX, 'GET', '/api/properties/unseen')).json.ids, []);
});
