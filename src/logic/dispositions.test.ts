import {
  applyOutcome, sweepCooldowns, isPortfolioStale, daysBetween,
  addHours, assignmentDeadlineOnAssign, holdTimerOn, cooldownTimerOn,
} from './dispositions';
import { PropertyState, CallOutcome, VaultSettings, Property, OwnerInfo, kOrgId } from '../types/models';

const NOW = '2026-07-17T10:00:00.000Z';
const daysAgo = (n: number) => {
  const d = new Date(NOW); d.setDate(d.getDate() - n); return d.toISOString();
};
/** Mirrors the implementation's addDays, so expectations match exactly. */
const daysFromNow = (n: number) => {
  const d = new Date(NOW); d.setDate(d.getDate() + n); return d.toISOString();
};

function prop(state = PropertyState.assigned): Property {
  const p = new Property(
    'p1', kOrgId, 'ds', state, 'uk1', 'Dubai Hills', undefined, 'T1', '101',
    undefined, 'Apartment', 2, 1200, undefined, undefined, undefined, 0,
    undefined, undefined, undefined, new OwnerInfo('Test Owner', '+971501234567', 'UAE'), NOW,
  );
  p.state = state;
  p.assignedTo = 'u-sara';
  p.assignedAt = NOW;
  return p;
}

describe('disposition state machine', () => {
  it('a call on a POOL unit nobody holds records the outcome but keeps it in the pool', () => {
    // The DE Sidra 2-V-130 bug: "interested" on an unheld pool unit moved it to the
    // portfolio with no holder, so a request for it could never be approved.
    for (const outcome of [CallOutcome.interestedSell, CallOutcome.interestedRent, CallOutcome.callbackLater,
      CallOutcome.textRequested, CallOutcome.noAnswer]) {
      const p = prop(PropertyState.pool);
      p.assignedTo = undefined; p.assignedAt = undefined;
      applyOutcome(p, outcome, NOW);
      expect(p.state).toBe(PropertyState.pool);
      expect(p.lastOutcome).toBe(outcome);
      expect(p.portfolioSince).toBeUndefined();
      expect(p.assignmentExpiresAt).toBeUndefined();
    }
    // Outcomes that need no holder still apply.
    const nope = prop(PropertyState.pool); nope.assignedTo = undefined;
    applyOutcome(nope, CallOutcome.notInterested, NOW);
    expect(nope.state).toBe(PropertyState.cooling);
    const dnc = prop(PropertyState.pool); dnc.assignedTo = undefined;
    applyOutcome(dnc, CallOutcome.dnc, NOW);
    expect(dnc.state).toBe(PropertyState.dnc);
  });

  it('interested moves the record into the portfolio and starts the renewal window', () => {
    const p = prop();
    applyOutcome(p, CallOutcome.interestedSell, NOW);
    expect(p.state).toBe(PropertyState.portfolio);
    expect(p.portfolioSince).toBe(NOW);
    expect(p.callAttempts).toBe(0);
    // 7-day portfolio window, renewable by working the unit.
    expect(p.assignmentExpiresAt).toBe(daysFromNow(7));
  });

  it('not-interested puts the record into cooling and drops the assignment timer', () => {
    const p = prop();
    const settings = new VaultSettings(30);
    applyOutcome(p, CallOutcome.notInterested, NOW, undefined, settings);
    expect(p.state).toBe(PropertyState.cooling);
    expect(daysBetween(NOW, p.cooldownUntil!)).toBe(30);
    expect(p.assignmentExpiresAt).toBeUndefined();
  });

  it('DNC is terminal, stamped, and carries no timer', () => {
    const p = prop();
    applyOutcome(p, CallOutcome.dnc, NOW);
    expect(p.state).toBe(PropertyState.dnc);
    expect(p.dncAt).toBe(NOW);
    expect(p.assignmentExpiresAt).toBeUndefined();
  });

  it('a no-answer RESETS the timer to a rolling window instead of recycling the unit', () => {
    const p = prop();
    applyOutcome(p, CallOutcome.noAnswer, NOW);
    expect(p.state).toBe(PropertyState.assigned);
    expect(p.callAttempts).toBe(1);
    expect(p.assignmentExpiresAt).toBe(addHours(NOW, 24));
  });

  it('keeps the unit assigned however many times the owner does not answer', () => {
    const p = prop();
    for (let i = 0; i < 5; i++) applyOutcome(p, CallOutcome.noAnswer, NOW);
    // The old rule recycled after `maxNoAnswerAttempts`; now only the deadline
    // decides, so trying repeatedly keeps the unit alive.
    expect(p.state).toBe(PropertyState.assigned);
    expect(p.callAttempts).toBe(5);
    expect(p.assignmentExpiresAt).toBe(addHours(NOW, 24));
  });

  it('never lets no-answer extensions push past the hard hold cap', () => {
    const p = prop();
    p.assignedAt = daysAgo(20); // already beyond the 14-day cap
    applyOutcome(p, CallOutcome.noAnswer, NOW);
    // Clamped to assignedAt + 14 days, which is in the past — so the next sweep
    // takes it back rather than granting another 24 hours.
    expect(new Date(p.assignmentExpiresAt!).getTime())
      .toBeLessThan(new Date(NOW).getTime());
    expect(sweepCooldowns([p], NOW)).toHaveLength(1);
    expect(p.state).toBe(PropertyState.pool);
  });

  it('callback-later keeps the record assigned and records the follow-up', () => {
    const p = prop();
    const fu = '2026-07-24T10:00:00.000Z';
    applyOutcome(p, CallOutcome.callbackLater, NOW, fu);
    expect(p.state).toBe(PropertyState.assigned);
    expect(p.nextFollowUpAt).toBe(fu);
    expect(p.assignmentExpiresAt).toBeDefined();
  });

  it('text-requested keeps the record assigned and in play, like a callback', () => {
    const p = prop();
    p.callAttempts = 2;
    applyOutcome(p, CallOutcome.textRequested, NOW);
    expect(p.state).toBe(PropertyState.assigned);
    expect(p.lastOutcome).toBe(CallOutcome.textRequested);
    expect(p.callAttempts).toBe(0);
    expect(p.assignmentExpiresAt).toBeDefined();
  });

  it('text-requested records an optional check-back follow-up when given', () => {
    const p = prop();
    const fu = '2026-07-24T10:00:00.000Z';
    applyOutcome(p, CallOutcome.textRequested, NOW, fu);
    expect(p.nextFollowUpAt).toBe(fu);
    expect(p.state).toBe(PropertyState.assigned);
  });

  it('renews the portfolio window when a portfolio unit is worked again', () => {
    const p = prop(PropertyState.portfolio);
    p.assignmentExpiresAt = addHours(NOW, 2); // nearly up
    applyOutcome(p, CallOutcome.noAnswer, NOW);
    expect(p.state).toBe(PropertyState.portfolio);
    expect(p.assignmentExpiresAt).toBe(daysFromNow(7));
  });
});

describe('assignment deadline', () => {
  it('gives a freshly assigned unit the contact SLA', () => {
    expect(assignmentDeadlineOnAssign(NOW)).toBe(addHours(NOW, 48));
  });

  it('honours a custom SLA from settings', () => {
    const s = new VaultSettings();
    s.assignmentSlaHours = 12;
    expect(assignmentDeadlineOnAssign(NOW, s)).toBe(addHours(NOW, 12));
  });
});

describe('cooldown / expiry sweep', () => {
  it('releases a cooled record back to the pool once its window lapses', () => {
    const p = prop(PropertyState.cooling);
    p.cooldownUntil = daysAgo(1);
    const changed = sweepCooldowns([p], NOW);
    expect(changed).toHaveLength(1);
    expect(p.state).toBe(PropertyState.pool);
    expect(p.cooldownUntil).toBeUndefined();
  });

  it('leaves a record whose cooldown has not lapsed alone', () => {
    const p = prop(PropertyState.cooling);
    p.cooldownUntil = daysAgo(-5); // 5 days in the future
    expect(sweepCooldowns([p], NOW)).toHaveLength(0);
    expect(p.state).toBe(PropertyState.cooling);
  });

  it('recycles an assigned unit whose timer ran out and FULLY releases it', () => {
    const p = prop();
    p.assignmentExpiresAt = addHours(NOW, -1);
    const changed = sweepCooldowns([p], NOW);
    expect(changed).toHaveLength(1);
    expect(p.state).toBe(PropertyState.pool);
    // The broker must lose access — a pooled unit with an assignee would still
    // look owned in the "Assigned to" column.
    expect(p.assignedTo).toBeUndefined();
    expect(p.assignedAt).toBeUndefined();
    expect(p.assignmentExpiresAt).toBeUndefined();
    expect(p.callAttempts).toBe(0);
  });

  it('recycles a portfolio unit that was never renewed', () => {
    const p = prop(PropertyState.portfolio);
    p.portfolioSince = daysAgo(30);
    p.assignmentExpiresAt = daysAgo(1);
    expect(sweepCooldowns([p], NOW)).toHaveLength(1);
    expect(p.state).toBe(PropertyState.pool);
    expect(p.portfolioSince).toBeUndefined();
  });

  it('leaves a held unit with time still on the clock alone', () => {
    const p = prop();
    p.assignmentExpiresAt = addHours(NOW, 5);
    expect(sweepCooldowns([p], NOW)).toHaveLength(0);
    expect(p.state).toBe(PropertyState.assigned);
    expect(p.assignedTo).toBe('u-sara');
  });

  it('ignores a held unit that has no deadline at all', () => {
    const p = prop();
    p.assignmentExpiresAt = undefined;
    expect(sweepCooldowns([p], NOW)).toHaveLength(0);
    expect(p.state).toBe(PropertyState.assigned);
  });
});

describe('timer removed when a setting is 0', () => {
  it('assignmentDeadlineOnAssign returns undefined when the SLA is 0', () => {
    const s = new VaultSettings(); s.assignmentSlaHours = 0;
    expect(assignmentDeadlineOnAssign(NOW, s)).toBeUndefined();
  });

  it('a no-answer sets no deadline when the SLA is 0', () => {
    const s = new VaultSettings(); s.assignmentSlaHours = 0;
    const p = prop();
    applyOutcome(p, CallOutcome.noAnswer, NOW, undefined, s);
    expect(p.assignmentExpiresAt).toBeUndefined();
  });

  it('interested sets no portfolio deadline when portfolioRenewDays is 0', () => {
    const s = new VaultSettings(); s.portfolioRenewDays = 0;
    const p = prop();
    applyOutcome(p, CallOutcome.interestedSell, NOW, undefined, s);
    expect(p.state).toBe(PropertyState.portfolio);
    expect(p.assignmentExpiresAt).toBeUndefined();
  });

  it('a unit with no deadline is never swept, even far in the future', () => {
    const s = new VaultSettings(); s.assignmentSlaHours = 0;
    const p = prop();
    applyOutcome(p, CallOutcome.noAnswer, NOW, undefined, s);
    expect(sweepCooldowns([p], daysFromNow(999), s)).toHaveLength(0);
    expect(p.state).toBe(PropertyState.assigned);
  });

  it('drops the hard cap when noAnswerMaxHoldDays is 0 (extension applies in full)', () => {
    const s = new VaultSettings(); s.noAnswerMaxHoldDays = 0; s.noAnswerExtensionHours = 24;
    const p = prop();
    p.assignedAt = daysAgo(30); // far past what the default 14-day cap would allow
    applyOutcome(p, CallOutcome.noAnswer, NOW, undefined, s);
    expect(p.assignmentExpiresAt).toBe(addHours(NOW, 24));
  });
});

describe('portfolio staleness', () => {
  it('flags a portfolio record untouched beyond the stale window', () => {
    const p = prop(PropertyState.portfolio);
    p.lastCalledAt = daysAgo(30);
    expect(isPortfolioStale(p, NOW, new VaultSettings(30, 30, 3, 14, 21))).toBe(true);
  });

  it('does not flag a freshly-worked portfolio record', () => {
    const p = prop(PropertyState.portfolio);
    p.lastCalledAt = daysAgo(2);
    expect(isPortfolioStale(p, NOW, new VaultSettings(30, 30, 3, 14, 21))).toBe(false);
  });
});

describe('a setting of 0 switches the rule off', () => {
  const now = '2026-10-16T10:00:00.000Z';
  const past = '2026-10-15T10:00:00.000Z';
  const off = new VaultSettings(0, 0, 3, 14, 0, '', 0, 0, 0, 0, 0);

  it('not interested / already listed with a 0 cooldown get no return date', () => {
    for (const outcome of [CallOutcome.notInterested, CallOutcome.alreadyListed]) {
      const p = new Property('p', 'org', 'd', PropertyState.assigned, 'u|a|b|1', 'A', undefined, undefined, '1', undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, 0, undefined, undefined, undefined, new OwnerInfo('O'), now);
      applyOutcome(p, outcome, now, undefined, off);
      expect(p.state).toBe(PropertyState.cooling);
      expect(p.cooldownUntil).toBeUndefined();
    }
  });

  it('the sweep leaves held and cooled units alone, even with an old passed deadline', () => {
    const mk = (state: PropertyState, outcome?: CallOutcome) => {
      const p = new Property('p', 'org', 'd', state, 'u|a|b|1', 'A', undefined, undefined, '1', undefined, undefined,
        undefined, undefined, undefined, undefined, undefined, 0, undefined, undefined, undefined, new OwnerInfo('O'), now);
      p.assignmentExpiresAt = past; p.cooldownUntil = past; p.lastOutcome = outcome; p.assignedTo = 'b';
      return p;
    };
    const items = [mk(PropertyState.assigned), mk(PropertyState.portfolio), mk(PropertyState.cooling, CallOutcome.notInterested), mk(PropertyState.cooling, CallOutcome.alreadyListed)];
    expect(sweepCooldowns(items, now, off)).toHaveLength(0);
    expect(sweepCooldowns(items, now, new VaultSettings())).toHaveLength(4);
  });

  it('timer switches are per rule', () => {
    const s = new VaultSettings(30, 0, 3, 14, 21, '', 0, 24, 14, 7, 24);
    expect(holdTimerOn(PropertyState.assigned, s)).toBe(false);
    expect(holdTimerOn(PropertyState.portfolio, s)).toBe(true);
    expect(cooldownTimerOn({ lastOutcome: CallOutcome.alreadyListed }, s)).toBe(false);
    expect(cooldownTimerOn({ lastOutcome: CallOutcome.notInterested }, s)).toBe(true);
  });

  it('staleness 0 never flags an interested unit', () => {
    const p = new Property('p', 'org', 'd', PropertyState.portfolio, 'u|a|b|1', 'A', undefined, undefined, '1', undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, 0, undefined, undefined, undefined, new OwnerInfo('O'), now);
    p.lastCalledAt = '2026-01-01T00:00:00.000Z';
    expect(isPortfolioStale(p, now, off)).toBe(false);
    expect(isPortfolioStale(p, now, new VaultSettings())).toBe(true);
  });
});
