import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Permission } from '../../../src/types/user';
import { PropertyState, PropertyStage, PropertyStageLabel, PROPERTY_STAGES, BatchRequest, RequestKind, kOrgId } from '../../../src/types/models';
import {
  queryProperties, propertyFacets, findPropertyById, findAssignedTo, findUnseenAssigned,
  updatePropertyNotes, updateListingInfo, findByOwnerKey, updatePropertyStage, timedHoldStates,
} from '../repositories/propertyRepo';
import { transaction } from '../db/pool';
import { canViewUnit, canWorkUnit, canLogOnUnit, isOpenView } from '../domain/access';
import { ownerKeyOf } from '../../../src/logic/ownerGrouping';
import { callsForProperties } from '../repositories/callRepo';
import { listAuditForProperty, writeAudit } from '../repositories/auditRepo';
import { findDatasetById } from '../repositories/datasetRepo';
import { loadSettings } from '../repositories/settingsRepo';
import {
  assignProperties, reclaimProperties, previewAssignConflicts, releaseProperties,
} from '../services/assignmentService';
import { undoDnc } from '../services/callService';
import { revealOwnerPhone, recordView, ownerUnitsFor } from '../services/revealService';
import { serializeProperty, serializeCall, serializeRequest } from '../http/serializers';
import { forbidden, notFound, badRequest, conflict } from '../http/errors';
import { insertRequest, findOpenRequestForUnit } from '../repositories/requestRepo';
import { findUserById } from '../repositories/userRepo';
import { newRequestId } from '../domain/ids';

/**
 * Properties.
 *
 * Two rules run through every route here:
 *
 *  - Nothing returns a real phone number. `serializeProperty` can't emit one;
 *    /reveal is the only door, and it's single-record and audited.
 *
 *  - A broker's scope is enforced server-side, not by hiding UI. Where the
 *    client simply didn't render other brokers' units, `scopeFor()` narrows the
 *    query, so asking for them directly returns nothing rather than everything.
 *
 * With OPEN VIEW on (src/config.ts) both are relaxed for READING only: every user
 * may open any unit (`canViewUnit`) and list responses carry full numbers (see
 * serializers). WRITING — calls, notes, updates, listing, stage — still needs
 * `canWorkUnit`: the unit's broker or a manager. Anyone else asks for ownership
 * (POST /api/properties/:id/request-ownership).
 */

// Matches the largest option in the table's page-size selector
// (src/components/manager/PropertyTable.tsx PAGE_SIZES). Keep them equal — a
// smaller cap here rejects the request outright ("That request was not valid")
// the moment a manager picks the bigger option.
const MAX_PAGE = 250;

const listQuerySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    search: { type: 'string', maxLength: 200 },
    community: { type: 'string', maxLength: 255 },
    cluster: { type: 'string', maxLength: 255 },
    state: { type: 'string', enum: [...Object.values(PropertyState), ''] },
    beds: { type: 'integer', minimum: 0, maximum: 99 },
    nationality: { type: 'string', maxLength: 128 },
    outcome: { type: 'string', maxLength: 32 },
    txFrom: { type: 'string', maxLength: 40 },
    txTo: { type: 'string', maxLength: 40 },
    calledFrom: { type: 'string', maxLength: 40 },
    calledTo: { type: 'string', maxLength: 40 },
    callableOnly: { type: 'boolean' },
    noContactOnly: { type: 'boolean' },
    propertyType: { type: 'string', maxLength: 128 },
    valueFrom: { type: 'number', minimum: 0 },
    valueTo: { type: 'number', minimum: 0 },
    sizeFrom: { type: 'number', minimum: 0 },
    sizeTo: { type: 'number', minimum: 0 },
    plotFrom: { type: 'number', minimum: 0 },
    plotTo: { type: 'number', minimum: 0 },
    followUp: { type: 'string', enum: ['scheduled', 'due'] },
    hasNotes: { type: 'boolean' },
    stage: { type: 'string', enum: [...PROPERTY_STAGES, ''] },
    dueOnly: { type: 'boolean' },
    interestedOnly: { type: 'boolean' },
    expiringSoon: { type: 'boolean' },
    // Broker's own view: include the cooled-off (cooling) and do-not-call units
    // they still hold — the "All" chip. Default omits them (the "To call" set).
    includeInactive: { type: 'boolean' },
    tenancy: { type: 'string', enum: ['vacant', 'rented', 'leaseSoon'] },
    assignedTo: { type: 'string', maxLength: 64 },
    datasetId: { type: 'string', maxLength: 64 },
    scope: { type: 'string', enum: ['all', 'mine', 'pool'] },
    sortKey: { type: 'string', maxLength: 300 },
    asc: { type: 'boolean' },
    page: { type: 'integer', minimum: 0 },
    pageSize: { type: 'integer', minimum: 1, maximum: MAX_PAGE },
    tz: { type: 'string', maxLength: 8 },
  },
} as const;

interface ListQuery {
  search?: string; community?: string; cluster?: string;
  state?: PropertyState | ''; beds?: number; nationality?: string;
  outcome?: string; txFrom?: string; txTo?: string; callableOnly?: boolean; noContactOnly?: boolean;
  calledFrom?: string; calledTo?: string;
  propertyType?: string;
  valueFrom?: number; valueTo?: number;
  sizeFrom?: number; sizeTo?: number;
  plotFrom?: number; plotTo?: number;
  followUp?: 'scheduled' | 'due'; hasNotes?: boolean;
  stage?: PropertyStage | '';
  dueOnly?: boolean; interestedOnly?: boolean; expiringSoon?: boolean;
  includeInactive?: boolean;
  tenancy?: 'vacant' | 'rented' | 'leaseSoon';
  assignedTo?: string; datasetId?: string;
  scope?: 'all' | 'mine' | 'pool';
  sortKey?: string; asc?: boolean; page?: number; pageSize?: number;
}

/** A broker's own units span these states; "To call" drops the last two. */
const MINE_TO_CALL = [PropertyState.assigned, PropertyState.portfolio];
const MINE_ALL = [PropertyState.assigned, PropertyState.portfolio, PropertyState.cooling, PropertyState.dnc];

/**
 * Journal entries that are for managers' eyes only: stage changes, record opens
 * and number reveals (both 'view'). They are oversight, not work — a broker's
 * journal shows calls, updates and the record's own events.
 */
const MANAGER_ONLY_ACTIONS = new Set(['stage', 'view']);

export default async function propertyRoutes(app: FastifyInstance) {
  /**
   * Resolve the caller's data scope.
   *
   * `scope=mine` is a broker's assigned/portfolio set. `scope=pool` is the
   * teaser pool — the reference implementation showed brokers pool units with
   * owner data stripped, so `ownerHidden` is forced on and owner-derived
   * filters are refused rather than silently ignored.
   *
   * Open view (src/config.ts): everyone may SEE every unit, so a broker's
   * `scope=all` is the whole vault (filterable by broker) and the pool shows
   * owner details. `scope=mine` is still their own units. Seeing is not working:
   * the write routes below still require `canWorkUnit`.
   */
  function scopeFor(req: FastifyRequest, q: ListQuery): {
    assignedTo?: string; states?: PropertyState[]; ownerHidden: boolean;
  } {
    const me = req.currentUser!;
    const scope = q.scope ?? (me.isManager ? 'all' : 'mine');

    if (isOpenView() && !me.isManager) {
      if (scope === 'pool') return { states: [PropertyState.pool], ownerHidden: false };
      if (scope === 'all') return { assignedTo: q.assignedTo, ownerHidden: false };
    }

    if (scope === 'mine') {
      // "All" widens to the units the broker still holds but that dropped out of
      // the working list — cooled-off and do-not-call. Owner scope (assignedTo)
      // is unchanged, so this only ever shows the broker their OWN units.
      return {
        assignedTo: me.id,
        states: q.includeInactive ? MINE_ALL : MINE_TO_CALL,
        ownerHidden: false,
      };
    }

    if (scope === 'pool') {
      return {
        states: [PropertyState.pool],
        // Brokers browse the pool as a teaser: no owner names, no numbers.
        ownerHidden: !me.isManager,
      };
    }

    // scope=all is manager-only; a broker asking for it gets their own data.
    if (!me.isManager) {
      return {
        assignedTo: me.id,
        states: q.includeInactive ? MINE_ALL : MINE_TO_CALL,
        ownerHidden: false,
      };
    }
    return { assignedTo: q.assignedTo, ownerHidden: false };
  }

  app.get('/api/properties', {
    preHandler: [app.authenticate],
    schema: { querystring: listQuerySchema },
  }, async (req) => {
    const q = req.query as ListQuery;
    const scope = scopeFor(req, q);

    // A broker in the teaser pool must not filter by owner nationality — that
    // would let them probe hidden owner data one query at a time.
    if (scope.ownerHidden && q.nationality) {
      throw forbidden('Owner details are not available in the pool view.');
    }

    const pageSize = Math.min(q.pageSize ?? 50, MAX_PAGE);
    const page = q.page ?? 0;

    // Only the "expiring soon" chip needs the timer window, so the settings
    // read is paid for only when that filter is on.
    const timerSettings = q.expiringSoon ? await loadSettings() : undefined;
    const expiringWithinHours = timerSettings?.expiringSoonHours;
    // …and only units whose hold timer is switched on can be running out of time.
    const expiringStates = timerSettings ? timedHoldStates(timerSettings) : undefined;

    const result = await queryProperties({
      search: q.search,
      community: q.community,
      cluster: q.cluster,
      state: q.state,
      beds: q.beds,
      nationality: scope.ownerHidden ? undefined : q.nationality,
      outcome: q.outcome,
      txFrom: q.txFrom,
      txTo: q.txTo,
      calledFrom: q.calledFrom,
      calledTo: q.calledTo,
      callableOnly: q.callableOnly,
      noContactOnly: q.noContactOnly,
      propertyType: q.propertyType,
      valueFrom: q.valueFrom,
      valueTo: q.valueTo,
      sizeFrom: q.sizeFrom,
      sizeTo: q.sizeTo,
      plotFrom: q.plotFrom,
      plotTo: q.plotTo,
      followUp: q.followUp,
      hasNotes: q.hasNotes,
      stage: q.stage || undefined,
      dueOnly: q.dueOnly,
      interestedOnly: q.interestedOnly,
      expiringSoon: q.expiringSoon,
      expiringWithinHours,
      expiringStates,
      tenancy: q.tenancy,
      datasetId: q.datasetId,
      assignedTo: scope.assignedTo,
      states: scope.states,
      ownerHidden: scope.ownerHidden,
      sortKey: q.sortKey,
      asc: q.asc,
      limit: pageSize,
      offset: page * pageSize,
    });

    return {
      rows: result.rows.map(p => {
        const s = serializeProperty(p);
        // Belt and braces: strip owner identity entirely in teaser mode rather
        // than relying on the client to not render the column.
        if (scope.ownerHidden) {
          return { ...s, owner: { name: '', phone: undefined, nationality: undefined } };
        }
        return s;
      }),
      total: result.total,
      page,
      pageSize,
    };
  });

  /** Dropdown options — over the whole scope, not the current page. */
  app.get('/api/properties/facets', {
    preHandler: [app.authenticate],
    schema: { querystring: listQuerySchema },
  }, async (req) => {
    const q = req.query as ListQuery;
    const scope = scopeFor(req, q);
    const facets = await propertyFacets({
      assignedTo: scope.assignedTo,
      states: scope.states,
      datasetId: q.datasetId,
      community: q.community,
    });
    if (scope.ownerHidden) {
      return { ...facets, nationalities: [] };
    }
    return facets;
  });

  app.get('/api/properties/:id', {
    preHandler: [app.authenticate],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');

    const me = req.currentUser!;
    if (!canViewUnit(me, p.assignedTo)) {
      throw forbidden('That unit is not assigned to you.');
    }
    return serializeProperty(p);
  });

  /** Every unit of this unit's owner — the dialer's grouped card. */
  app.get('/api/properties/:id/owner-units', {
    preHandler: [app.authenticate],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const me = req.currentUser!;
    const units = await ownerUnitsFor(id);

    if (!me.isManager && !isOpenView()) {
      const mine = units.filter(u => u.assignedTo === me.id);
      if (mine.length === 0) throw forbidden('That owner is not assigned to you.');
      return mine.map(serializeProperty);
    }
    return units.map(serializeProperty);
  });

  app.get('/api/properties/:id/calls', {
    preHandler: [app.authenticate],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');
    const me = req.currentUser!;
    if (!canViewUnit(me, p.assignedTo)) {
      throw forbidden('That unit is not assigned to you.');
    }
    const calls = await callsForProperties([id]);
    return calls.map(serializeCall);
  });

  /**
   * The record's full history journal — everything that happened to the OWNER,
   * merged and time-sorted, so a broker calling the owner about one unit still
   * sees the note left yesterday about another of their units:
   *  - every call across ALL of the owner's units (outcome + feedback + who +
   *    owner + which unit it was about);
   *  - this unit's own record events (assigned / returned to pool / revealed);
   *  - a synthesized "imported" event.
   * Powers the right-hand column of the unit popup.
   */
  app.get('/api/properties/:id/events', {
    preHandler: [app.authenticate],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');
    const me = req.currentUser!;
    if (!canViewUnit(me, p.assignedTo)) {
      throw forbidden('That unit is not assigned to you.');
    }

    // Every unit this owner holds — so the call history is per-OWNER, not per-unit.
    const ownerUnits = await findByOwnerKey(ownerKeyOf(p));
    const units = ownerUnits.length > 0 ? ownerUnits : [p];
    const unitIds = units.map(u => u.id);
    const labelById = new Map(units.map(u => [u.id, u.unitLabel]));

    const [calls, auditRows, dataset] = await Promise.all([
      callsForProperties(unitIds),
      listAuditForProperty(id),
      p.datasetId ? findDatasetById(p.datasetId) : Promise.resolve(null),
    ]);

    const events = [
      ...calls.map(c => {
        // Which of the owner's units this call was about (label for the journal).
        const labels = c.propertyIds.map(pid => labelById.get(pid)).filter((l): l is string => !!l);
        return {
          kind: 'call' as const,
          at: c.at, outcome: c.outcome, note: c.note, actorId: c.brokerId, ownerName: c.ownerName,
          unitLabel: labels.length > 0 ? labels.join(', ') : undefined,
          thisUnit: c.propertyIds.includes(id),
        };
      }),
      // A logged call also writes an audit 'call' row; the calls table already
      // gives the richer event, so drop the audit twin to avoid duplication.
      ...auditRows
        .filter(a => a.action !== 'call')
        .filter(a => me.isManager || !MANAGER_ONLY_ACTIONS.has(a.action))
        .map(a => ({
          kind: 'audit' as const,
          at: a.at, action: a.action, detail: a.detail, actorId: a.actorId ?? undefined,
        })),
      {
        kind: 'import' as const,
        at: p.createdAt,
        detail: dataset ? `Imported into “${dataset.name}”` : 'Imported into the vault',
      },
    ].sort((a, b) => b.at.localeCompare(a.at));

    return events;
  });

  /**
   * Every unit this owner holds — for cross-area coordination on the popup.
   *
   * An owner can own units in several areas; assignment deliberately keeps only
   * the SAME-area units together, so the rest sit with other brokers or in the
   * pool. This lists them all (area, state, and who holds them — id only, the
   * client resolves the name) so a broker sees the whole owner and can request a
   * loose unit. No owner numbers here — this is coordination, not a reveal.
   */
  app.get('/api/properties/:id/owner-holdings', {
    preHandler: [app.authenticate],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const me = req.currentUser!;
    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');
    if (!canViewUnit(me, p.assignedTo)) {
      throw forbidden('That unit is not assigned to you.');
    }

    // EVERY unit this owner holds — across areas, other brokers, and the pool.
    // (Distinct from /owner-units, which returns only the caller's own units for
    // the grouped call card.)
    const units = await findByOwnerKey(ownerKeyOf(p));
    return units.map(u => ({
      id: u.id,
      label: u.unitLabel,
      community: u.community,
      cluster: u.cluster,
      state: u.state,
      assigneeId: u.assignedTo,
    }));
  });

  /**
   * The sanctioned reveal. Single record, audited in the same transaction —
   * see services/revealService.
   */
  app.post('/api/properties/:id/reveal', {
    preHandler: [app.authenticate, app.requirePermission(Permission.callOwners)],
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
      body: { type: 'object', additionalProperties: false, properties: {} },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const me = req.currentUser!;

    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');
    if (!canViewUnit(me, p.assignedTo)) {
      throw forbidden('That unit is not assigned to you.');
    }

    return revealOwnerPhone(id, { user: me });
  });

  /** A non-phone view (opening an owner's detail): audited, returns no number. */
  app.post('/api/properties/:id/view', {
    preHandler: [app.authenticate],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
      body: {
        type: 'object', additionalProperties: false,
        properties: {
          what: { type: 'string', maxLength: 200 },
        },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { what?: string };
    const me = req.currentUser!;

    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');

    // Linked to the unit, so the record popup can tell the next person who
    // opened it last ("someone may already be working on it"). The journal list
    // itself leaves plain opens out — only the hint reads them.
    return recordView({
      user: me,
      what: body.what ?? `Viewed owner detail ${id}`,
      propertyIds: [id],
    });
  });

  /**
   * Edit the free-text notes on a property record. A broker may annotate a unit
   * that's assigned to them; a manager, any unit. Not gated by the reveal cap —
   * this is writing text, not seeing a number.
   */
  app.patch('/api/properties/:id/notes', {
    preHandler: [app.authenticate],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
      body: {
        type: 'object', required: ['notes'], additionalProperties: false,
        properties: { notes: { type: 'string', maxLength: 4000 } },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const { notes } = req.body as { notes: string };
    const me = req.currentUser!;

    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');
    if (!canLogOnUnit(me, p.assignedTo)) {
      throw forbidden('You can only add notes to a unit assigned to you.');
    }

    // Saving notes is "working" a unit, so it renews the assignment timer —
    // updatePropertyNotes needs the windows to know how far to push the deadline.
    await updatePropertyNotes(id, notes.trim(), await loadSettings());
    const updated = await findPropertyById(id);
    return serializeProperty(updated!);
  });

  /**
   * Save the listing "Information" for a unit — asking price (sale), asking rent
   * (lease) and listing notes, captured when the unit is interested. Only the
   * fields sent are changed; send null to clear one. Broker (own unit) or manager.
   */
  app.patch('/api/properties/:id/listing', {
    preHandler: [app.authenticate],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
      body: {
        type: 'object', additionalProperties: false,
        properties: {
          askingPrice: { type: ['number', 'null'], minimum: 0, maximum: 1e12 },
          askingRent: { type: ['number', 'null'], minimum: 0, maximum: 1e12 },
          listingNote: { type: ['string', 'null'], maxLength: 4000 },
        },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const body = req.body as { askingPrice?: number | null; askingRent?: number | null; listingNote?: string | null };
    const me = req.currentUser!;

    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');
    if (!canWorkUnit(me, p.assignedTo)) {
      throw forbidden('You can only edit a unit assigned to you.');
    }

    await updateListingInfo(id, body);

    // Record the change on the record's journal — but only the fields that
    // ACTUALLY changed, compared against the values before this write. A re-save
    // with no edits (e.g. the flush when the popup closes) writes nothing.
    const chgs: string[] = [];
    if ('askingPrice' in body) {
      const after = body.askingPrice ?? null;
      if (after !== (p.askingPrice ?? null)) {
        chgs.push(after != null ? `Asking price: AED ${after.toLocaleString('en-US')}` : 'Asking price cleared');
      }
    }
    if ('askingRent' in body) {
      const after = body.askingRent ?? null;
      if (after !== (p.askingRent ?? null)) {
        chgs.push(after != null ? `Asking rent: AED ${after.toLocaleString('en-US')}/yr` : 'Asking rent cleared');
      }
    }
    if ('listingNote' in body) {
      const after = (body.listingNote ?? '').trim();
      const before = (p.listingNote ?? '').trim();
      if (after !== before) chgs.push(after ? `Listing note: ${after}` : 'Listing note cleared');
    }
    if (chgs.length > 0) {
      await writeAudit({ actorId: me.id, action: 'listing', detail: chgs.join(' · '), propertyIds: [id] });
    }

    const updated = await findPropertyById(id);
    return serializeProperty(updated!);
  });

  /**
   * Add a dated note to the record's history journal WITHOUT logging a call — an
   * "Add update" from the record popup. It's a timeline entry (progress, an email
   * sent, a viewing booked), not a call, so it never touches the call count or the
   * last-outcome. Like saving notes, it counts as working the unit and renews the
   * assignment hold. Written as an audit 'note' row so the journal picks it up.
   */
  app.post('/api/properties/:id/note', {
    preHandler: [app.authenticate],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
      body: {
        type: 'object', required: ['note'], additionalProperties: false,
        properties: { note: { type: 'string', maxLength: 2000 } },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const text = (req.body as { note: string }).note.trim();
    if (!text) throw badRequest('An update needs some text.');
    const me = req.currentUser!;

    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');
    if (!canLogOnUnit(me, p.assignedTo)) {
      throw forbidden('You can only add updates to a unit assigned to you.');
    }

    await writeAudit({ actorId: me.id, action: 'note', detail: text, propertyIds: [id] });
    // Adding an update is "working" the unit, so renew the hold like notes do —
    // pass the current notes through unchanged so only the timer moves.
    await updatePropertyNotes(id, p.notes ?? '', await loadSettings());
    return { ok: true };
  });

  /**
   * Set a unit's listing stage (None → Listed online) — the record popup's stage
   * switch. Anyone who may work the unit may set it. Written to the record's
   * journal as "Stage: A → B", so the next person sees who moved it and when.
   */
  app.patch('/api/properties/:id/stage', {
    preHandler: [app.authenticate],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
      body: {
        type: 'object', required: ['stage'], additionalProperties: false,
        properties: { stage: { type: 'string', enum: PROPERTY_STAGES } },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const { stage } = req.body as { stage: PropertyStage };
    const me = req.currentUser!;

    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');
    if (!canWorkUnit(me, p.assignedTo)) {
      throw forbidden('You can only change the stage of a unit assigned to you.');
    }

    await transaction(async (cx) => {
      const before = await updatePropertyStage(id, stage, cx);
      if (before == null) throw notFound('That unit no longer exists.');
      if (before !== stage) {
        await writeAudit({
          actorId: me.id, action: 'stage',
          detail: `Stage: ${PropertyStageLabel[before]} → ${PropertyStageLabel[stage]}`,
          propertyIds: [id],
        }, cx);
      }
    });

    const updated = await findPropertyById(id);
    return serializeProperty(updated!);
  });

  /**
   * Ask for this unit — the record popup's "Take over ownership" / "Request this
   * unit". One unit, one request, decided by a manager like any other:
   *  - held by ANOTHER broker → a take-over request (open view only: a broker
   *    can't otherwise see someone else's unit). Approving moves the unit, with
   *    that owner's other units in the same area, to the requester;
   *  - in the pool → an ordinary request for it.
   * Refused for a unit that is already yours, a do-not-call unit, a manager (they
   * reassign directly), or when you already have a pending request for it.
   */
  app.post('/api/properties/:id/request-ownership', {
    preHandler: [app.authenticate, app.requirePermission(Permission.requestData)],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
      body: {
        type: 'object', additionalProperties: false,
        properties: { note: { type: 'string', maxLength: 500 } },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const body = (req.body ?? {}) as { note?: string };
    const me = req.currentUser!;

    const p = await findPropertyById(id);
    if (!p) throw notFound('That unit no longer exists.');
    if (me.isManager) throw badRequest('Managers assign units directly — use Reassign on the record.');
    if (p.state === PropertyState.dnc) {
      throw badRequest('This owner asked not to be contacted, so the unit can’t be requested.');
    }
    const held = p.state !== PropertyState.pool && !!p.assignedTo;
    if (held && p.assignedTo === me.id) throw badRequest('This unit is already yours.');
    const takeover = held;
    if (takeover && !isOpenView()) throw forbidden('That unit is not assigned to you.');
    if (await findOpenRequestForUnit(me.id, id)) {
      throw conflict('You have already asked for this unit — it is waiting for a manager.');
    }

    const holder = takeover ? await findUserById(p.assignedTo!) : null;
    const holderName = holder?.name ?? 'another broker';
    const note = body.note?.trim()
      || (takeover ? `Take over from ${holderName}` : 'Requested from the record popup');
    const request = new BatchRequest(
      newRequestId(), kOrgId, me.id, p.community, p.cluster,
      1, [id], note, new Date().toISOString(),
    );
    request.kind = takeover ? RequestKind.takeover : RequestKind.units;
    await insertRequest(request);
    await writeAudit({
      actorId: me.id, action: 'request',
      detail: takeover ? `Asked to take over ${p.unitLabel} from ${holderName}` : `Asked for ${p.unitLabel}`,
      propertyIds: [id],
    });
    return serializeRequest(request);
  });

  app.post('/api/properties/assign', {
    preHandler: [app.authenticate, app.requirePermission(Permission.assignData)],
    schema: {
      body: {
        type: 'object', required: ['propertyIds', 'brokerId'],
        additionalProperties: false,
        properties: {
          propertyIds: {
            type: 'array', minItems: 1, maxItems: 5000,
            items: { type: 'string', maxLength: 64 },
          },
          brokerId: { type: 'string', maxLength: 64 },
          note: { type: 'string', maxLength: 500 },
          // When true, owners already worked in another broker's portfolio are left
          // untouched (the manager chose "skip those owners" in the conflict prompt).
          skipConflictOwners: { type: 'boolean' },
        },
      },
    },
  }, async (req) => {
    const body = req.body as { propertyIds: string[]; brokerId: string; note?: string; skipConflictOwners?: boolean };
    return assignProperties(body.propertyIds, body.brokerId, req.currentUser!.id, body.note, body.skipConflictOwners);
  });

  /**
   * Conflict pre-check for a reassignment — the units belonging to owners already
   * being worked in another broker's portfolio. The manager sees these before
   * choosing to reassign everyone or skip those owners. Numbers are masked.
   */
  app.post('/api/properties/assign/preview', {
    preHandler: [app.authenticate, app.requirePermission(Permission.assignData)],
    schema: {
      body: {
        type: 'object', required: ['propertyIds', 'brokerId'], additionalProperties: false,
        properties: {
          propertyIds: {
            type: 'array', minItems: 1, maxItems: 5000,
            items: { type: 'string', maxLength: 64 },
          },
          brokerId: { type: 'string', maxLength: 64 },
        },
      },
    },
  }, async (req) => {
    const body = req.body as { propertyIds: string[]; brokerId: string };
    const { conflictUnits, conflictOwners } = await previewAssignConflicts(body.propertyIds, body.brokerId);
    return { conflictOwners, units: conflictUnits.map(serializeProperty) };
  });

  app.post('/api/properties/reclaim', {
    preHandler: [app.authenticate, app.requirePermission(Permission.assignData)],
    schema: {
      body: {
        type: 'object', required: ['propertyIds'], additionalProperties: false,
        properties: {
          propertyIds: {
            type: 'array', minItems: 1, maxItems: 5000,
            items: { type: 'string', maxLength: 64 },
          },
        },
      },
    },
  }, async (req) => {
    const body = req.body as { propertyIds: string[] };
    const reclaimed = await reclaimProperties(body.propertyIds, req.currentUser!.id);
    return { reclaimed };
  });

  /**
   * "Send to pool" — the caller hands back units assigned to THEM (anyone may,
   * for their own units; a manager uses Reclaim for anyone's). Only the chosen
   * units go; the owner's other units stay with the caller.
   */
  app.post('/api/properties/release', {
    preHandler: [app.authenticate],
    schema: {
      body: {
        type: 'object', required: ['propertyIds'], additionalProperties: false,
        properties: {
          propertyIds: {
            type: 'array', minItems: 1, maxItems: 5000,
            items: { type: 'string', maxLength: 64 },
          },
        },
      },
    },
  }, async (req) => {
    const body = req.body as { propertyIds: string[] };
    const released = await releaseProperties(body.propertyIds, req.currentUser!);
    return { released };
  });

  /** DNC is permanent; only a manager may lift it. */
  app.post('/api/properties/:id/undo-dnc', {
    preHandler: [app.authenticate, app.requireManager],
    schema: {
      params: {
        type: 'object', required: ['id'],
        properties: { id: { type: 'string', maxLength: 64 } },
      },
    },
  }, async (req) => {
    const { id } = req.params as { id: string };
    const p = await undoDnc(id, req.currentUser!.id);
    return serializeProperty(p);
  });

  /**
   * Units newly assigned to the caller that they haven't opened yet — the red
   * dots in My units. Opening a unit's record (an audited view) clears its dot.
   */
  app.get('/api/properties/unseen', {
    preHandler: [app.authenticate],
  }, async (req) => ({ ids: await findUnseenAssigned(req.currentUser!.id) }));

  /** A broker's own assigned set, unpaginated — the dialer builds its stops from this. */
  app.get('/api/properties/mine', {
    preHandler: [app.authenticate],
  }, async (req) => {
    const me = req.currentUser!;
    const units = await findAssignedTo(me.id);
    return units.map(serializeProperty);
  });
}
