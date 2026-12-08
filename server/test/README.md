# Backend tests

These run against a **real MySQL**, not a mock. That's deliberate: nearly every
bug worth catching here is dialect-level — generated columns, the `unit_key`
upsert, `FOR UPDATE` locking, JSON round-tripping, `NOT NULL` catching a wipe.
A mock would have agreed with the bugs.

```bash
docker start prospector-mysql     # once per boot
npm run migrate
npm test
```

## Run them serially

`npm test` passes `--test-concurrency=1` and you must keep it.

The test files share one database, and several of them wipe tables to get a
known baseline. Run in parallel (the runner's default) and one file's
`DELETE FROM properties` lands in the middle of another file's test — which
shows up as `'That unit no longer exists.'` on tests that pass fine on their own.
The failure looks like a code bug and isn't one.

If you want real parallelism later, give each file its own database rather than
its own `org_id` — `kOrgId` is a shared constant in the domain layer.

## What's covered

| File | Guards |
|---|---|
| `propertyRepo.test.ts` | dedupe by `unit_key`, `owner_key` parity with the shared `ownerKeyOf()`, generated `callable`, filter/sort/paginate semantics, facets over the whole scope |
| `importService.test.ts` | staging, server-side dry run, the dataset-id regression, re-import updating in place, staged rows dropped at commit, cross-user access |
| `revealService.test.ts` | the single door a real phone leaves by: cap enforcement, manager exemption, per-local-day reset, and that a *blocked* reveal is still audited |
| `requestDecisions.test.ts` | per-unit approve/deny on a hand-picked request: partial decisions keep it pending, closing rules, owner-linked grants, never taking a unit from another broker, stale/duplicate/invalid selections, whole-request Approve/Deny after partial decisions, two managers racing, audit lines |
| `openView.test.ts` | OPEN_VIEW through the HTTP layer: every broker can SEE every unit (owner + full number, "Assigned to") and log calls, notes and updates on it, only its broker or a manager can change its stage or listing info (403 otherwise), a broker's journal hides stage changes, record opens and reveals, request-ownership (take-over vs pool, duplicates, DNC, managers), approving a take-over moves the owner's same-area group, deny / DNC / reclaimed-meanwhile cases — then the revert path (hidden + masked again) |
| `timersOff.test.ts` | a setting of 0 switches that rule OFF: the Settings API accepts 0 everywhere, migration 018 zeroes exactly those eight numbers, the sweep releases nothing (even with old passed deadlines) and resumes when turned back on, each switch is independent, and a due cooldown never drags back an owner's held units whose timer is off |
| `stageFollowUp.test.ts` | the stage follow-up sweep: an assigned unit in Prospecting / Market appraisal / Listed offline goes back to the pool after 30 / 14 / 7 days with no call by its broker (any call result, with or without text); calls by others don't count; the clock runs from the latest of last call, stage entry and assignment; None / Listed online / pooled / DNC untouched; 0 = off per stage; owner groups kept together; system journal line; idempotent; read-only preview; the lock re-check; settings API; the 24-hour reminder (sent 24h before, never reclaimed without one at least 24h old, once per idle period, per broker) and the notifications API (own only, mark read) |
| `masterSearch.test.ts` | Master Search: parsing (every sheet, header = first non-empty row, blank/duplicate headers, true Excel row numbers, empties skipped, UTF-8 CSV, refused file types), permissions (everyone searches; only manageData uploads / downloads / deletes), search semantics (all words, any column, case-insensitive, values only, literal % and _, 500 cap with exact total), byte-exact original download, same-name refusal, per-row source file name and batch delete, audit entries |
| `sendToPoolAndNotices.test.ts` | "Send to pool" (own units only, only the chosen units go — the owner's other units stay, all-or-nothing on a foreign unit, do-not-call stays, audited), the "units assigned to you" notice (one per assignment, opens the first picked unit, also on request approval), dismissing notices (own only, gone for good, soft so the stage sweep keeps its timing, dedupe key cannot resurrect it) |
| `searchUnseenAndPool.test.ts` | word-by-word search (every word must match some field, any order; a typed phone number in any common format finds the unit by any of the owner's numbers; short numbers like a unit number don't match phones; owner and phone not searchable when owner data is hidden), a call on a pool unit nobody holds keeps it in the pool, the repair that returns units left "held" by nobody (audited, idempotent) after which a request for them can be approved, and the "new, not opened yet" red dots (cleared by the broker opening the unit, not by a manager; a 14-day window) |
| `phoneSignIn.test.ts` | phones that refuse the session cookie: login returns a token, a request carrying only `Authorization: Bearer` stays signed in (session restore + data), a wrong/revoked token is refused, CSRF still enforced on writes; an office-locked user is refused at login outside the office (with the reason) and let in from the office IP forwarded by the local proxy |

Three of these are regression tests for bugs that existed in the reference
implementation; one (`a blocked reveal is still audited`) is for a bug
introduced during the port and caught by end-to-end testing. Don't delete them
to make a refactor pass.
