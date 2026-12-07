import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { useAuth } from '../../state/AuthContext';
import { useVault } from '../../state/VaultContext';
import { PropertyState, CallOutcome } from '../../types/models';
import { PropertyTable } from '../manager/PropertyTable';
import { StateChip, OutcomeChip } from '../common/StateChip';
import { Icon } from '../common/Icon';
import { fmtDate } from '../../utils/format';
import { leadStopFor, stopDeps } from './callStops';
import { CallDialog } from './CallDialog';
import { CallStop } from '../../state/callTypes';
import { PropertyPopup } from '../manager/PropertyPopup';
import { ApiError } from '../../data/apiClient';
import { useMyLeads } from '../../data/hooks';
import { useUnseenUnits } from '../../data/unseenUnits';
import { LEADS_ENABLED, OPEN_VIEW } from '../../config';
import { useStickyHeader, stickyHeaderStyle } from '../common/useStickyHeader';

/**
 * Database — the broker's working list.
 *
 * Owners are worked straight from the paginated table: click a unit to open the
 * record popup (reveal · call · outcome · notes · history) and page through units
 * with ← / → from there. Buyer leads use a simple table + single-call dialog.
 */

type Quick = 'toCall' | 'all' | 'everyone' | 'due' | 'fresh' | 'noAnswer' | 'callback' | 'text' | 'interested' | 'expiring';
const QUICKS: { key: Quick; label: string }[] = [
  // "To call" is the actionable working list (assigned + portfolio). "My units" also
  // shows the units the broker still holds but that dropped off — cooled-off and
  // do-not-call — so nothing silently disappears after it's dispositioned.
  { key: 'toCall', label: 'To call' },
  { key: 'all', label: 'My units' },
  // Open view: every unit in the vault, whoever holds it — read-only unless it's
  // yours, with "Take over ownership" on the record.
  ...(OPEN_VIEW ? [{ key: 'everyone' as Quick, label: 'All units' }] : []),
  { key: 'expiring', label: '⏰ Expiring soon' },
  { key: 'due', label: 'Follow-up due' },
  { key: 'fresh', label: 'Never called' },
  // These filter on the unit's CURRENT status (its last outcome), not activity in
  // a date range — the labels say so.
  { key: 'noAnswer', label: 'No answer (last call)' },
  { key: 'callback', label: 'Awaiting callback' },
  { key: 'text', label: 'Awaiting text' },
  { key: 'interested', label: 'Interested (now)' },
];

/**
 * Maps a quick chip onto server filters. `dueOnly` and `interestedOnly` are
 * dedicated API filters (a date comparison / a two-value set) the plain `outcome`
 * filter can't express. `includeInactive` widens the broker's own set to every
 * state they hold (the "All" chip); every other chip stays on the actionable set.
 */
function quickToQuery(quick: Quick): {
  forcedOutcome?: string; dueOnly?: boolean; interestedOnly?: boolean;
  expiringSoon?: boolean; includeInactive?: boolean;
} {
  switch (quick) {
    case 'all': return { includeInactive: true };
    case 'everyone': return { includeInactive: true };
    case 'fresh': return { forcedOutcome: 'none' };
    case 'noAnswer': return { forcedOutcome: CallOutcome.noAnswer };
    case 'callback': return { forcedOutcome: CallOutcome.callbackLater };
    case 'text': return { forcedOutcome: CallOutcome.textRequested };
    case 'due': return { dueOnly: true };
    case 'interested': return { interestedOnly: true };
    case 'expiring': return { expiringSoon: true };
    default: return {};
  }
}

/** Open view: the broker's own list — who to call, and where each unit stands. */
const OWN_COLUMNS = ['owner', 'mobile', 'beds', 'size', 'stage', 'outcome', 'calledAt', 'followUp', 'state'];
/** Open view, "All units": the same plus who holds each one. */
const ALL_UNITS_COLUMNS = ['owner', 'mobile', 'beds', 'size', 'stage', 'outcome', 'calledAt', 'state', 'assignee'];

export function TodayTab() {
  const { user } = useAuth();
  const vault = useVault();
  const [buyers, setBuyers] = useState(false);
  const [quick, setQuick] = useState<Quick>('toCall');
  const everyone = quick === 'everyone';
  // Row click opens the record popup (an audited owner view).
  const [detailId, setDetailId] = useState<string | null>(null);
  const [pageIds, setPageIds] = useState<string[]>([]);
  const [capError, setCapError] = useState<string | null>(null);
  const { ref: headerRef, height: headerH } = useStickyHeader();
  // My own lists: tick units and "Send to pool" to hand them back.
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [relBusy, setRelBusy] = useState(false);
  const [relMsg, setRelMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const clearChecked = useCallback(() => setChecked(new Set()), []);
  useEffect(() => { setChecked(new Set()); }, [quick]);
  // Newly assigned units I haven't opened yet: a red dot until each is opened.
  const unseen = useUnseenUnits(vault.revision);

  if (!user) return null;

  const sendToPool = async () => {
    const ids = Array.from(checked);
    if (ids.length === 0 || relBusy) return;
    if (!window.confirm(`Send ${ids.length} unit${ids.length === 1 ? '' : 's'} back to the pool? ` +
      'They will no longer be assigned to you. Only the units you ticked go back.')) return;
    setRelBusy(true); setRelMsg(null);
    try {
      const n = await vault.release(ids);
      setChecked(new Set());
      setRelMsg({ ok: true, text: n > 0
        ? `Sent ${n} unit${n === 1 ? '' : 's'} back to the pool.`
        : 'Nothing was sent back — do-not-call units stay where they are.' });
    } catch (e) {
      setRelMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Could not send those to the pool. Try again.' });
    } finally { setRelBusy(false); }
  };

  // Opening a unit is an audited owner view — same as the manager Vault. The
  // record popup (with its own reveal) opens once the view is recorded.
  const openDetail = async (id: string, orderedIds: string[]) => {
    setCapError(null);
    try {
      await vault.recordView(id, `Viewed owner detail ${id}`);
      setPageIds(orderedIds);
      setDetailId(id);
    } catch (e) {
      setCapError(e instanceof ApiError ? e.message : 'Could not open that record.');
    }
  };

  return (
    <div>
      {detailId && (
        <PropertyPopup propertyId={detailId} ids={pageIds}
          onNavigate={(id) => void openDetail(id, pageIds)}
          onClose={() => setDetailId(null)} />
      )}
      {/* Sticky page header: title + (when leads are enabled) Owners | Buyer leads switch. */}
      <div ref={headerRef} style={stickyHeaderStyle}>
        <h2 style={{ fontSize: '1.15rem', fontWeight: 700, margin: 0 }}>Database</h2>
        {LEADS_ENABLED && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button className={`btn btn-sm ${!buyers ? 'btn-primary' : ''}`} onClick={() => setBuyers(false)}>Property owners</button>
            <button className={`btn btn-sm ${buyers ? 'btn-primary' : ''}`} onClick={() => setBuyers(true)}>Buyer leads</button>
          </div>
        )}
      </div>

      {capError && (
        <div style={{ margin: '10px 0 0', display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.8125rem', color: 'var(--error)' }}>
          <Icon name="ban" size={15} />
          <span>{capError}</span>
        </div>
      )}

      {!buyers && !everyone && (checked.size > 0 || relMsg) && (
        <div style={{ margin: '10px 0 0', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: '0.8125rem' }}>
          {checked.size > 0 && (
            <>
              <span><b>{checked.size}</b> selected</span>
              <button className="btn btn-sm btn-primary" disabled={relBusy} onClick={() => void sendToPool()}
                title="Unassign the selected units from you and put them back in the pool">
                <Icon name="refresh" size={13} /> {relBusy ? 'Sending…' : 'Send to pool'}
              </button>
              <button className="btn btn-sm btn-ghost" disabled={relBusy} onClick={clearChecked}>Clear selection</button>
            </>
          )}
          {relMsg && <span style={{ color: relMsg.ok ? 'var(--success)' : 'var(--error)' }}>{relMsg.text}</span>}
        </div>
      )}

      {!buyers ? (
        // "All units" (open view) is the whole vault with who holds each unit;
        // every other chip is the broker's own list. Owner details show in both
        // under open view. A separate instance (key) per view so each keeps its
        // own column layout.
        <PropertyTable
          key={everyone ? 'everyone' : 'mine'}
          prefsKey={everyone ? 'broker_all_units' : 'broker_today'}
          hideOwner={!OPEN_VIEW}
          showAssignee={everyone}
          defaultColumns={OPEN_VIEW ? (everyone ? ALL_UNITS_COLUMNS : OWN_COLUMNS) : undefined}
          scope={everyone ? 'all' : 'mine'}
          stickyTop={headerH}
          // Only my own lists are selectable — "Send to pool" acts on units I hold.
          checkedIds={everyone ? undefined : checked}
          onCheckedChanged={everyone ? undefined : setChecked}
          onFiltersChange={clearChecked}
          onSelect={openDetail}
          markedIds={unseen}
          {...quickToQuery(quick)}
          headerExtra={
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {QUICKS.map(q => (
                <button key={q.key} className={`btn btn-sm ${quick === q.key ? 'btn-primary' : ''}`} onClick={() => setQuick(q.key)}>
                  {q.label}
                </button>
              ))}
              {unseen.size > 0 && (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', fontWeight: 600, color: 'var(--error)' }}
                  title="Newly assigned to you and not opened yet. Each dot clears when you open that unit.">
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--error)' }} />
                  {unseen.size} new — not opened yet
                </span>
              )}
            </div>
          }
        />
      ) : (
        <BuyerTable />
      )}
    </div>
  );
}

function BuyerTable() {
  const { user } = useAuth();
  const vault = useVault();
  const { rows: myLeads, loading } = useMyLeads();
  const [callStop, setCallStop] = useState<CallStop | null>(null);

  const deps = useMemo(
    () => stopDeps(vault.users, vault.logCall, vault.logLeadCall),
    [vault.users, vault.logCall, vault.logLeadCall],
  );

  const leads = useMemo(
    () => myLeads.filter(l => l.state === PropertyState.assigned || l.state === PropertyState.portfolio),
    [myLeads],
  );

  if (!user) return null;

  const open = async (leadId: string) => {
    const l = leads.find(x => x.id === leadId);
    if (!l || !l.callable) return;
    setCallStop(await leadStopFor(l, deps));
  };

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      {callStop && <CallDialog stop={callStop} onClose={() => setCallStop(null)} />}
      <div style={{ overflowX: 'auto' }}>
        <table className="data-table">
          <thead>
            <tr><th>Name</th><th>Phone</th><th>Project</th><th>Source</th><th>State</th><th>Last outcome</th><th>Enquired</th></tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 24 }}>Loading…</td></tr>
            ) : leads.length === 0 ? (
              <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-secondary)', padding: 24 }}>No buyer leads assigned to you.</td></tr>
            ) : leads.map(l => (
              <tr key={l.id} style={{ cursor: l.callable ? 'pointer' : 'default' }} onClick={() => open(l.id)}>
                <td style={{ fontWeight: 500 }}>{l.name || '—'}</td>
                {/* Already masked server-side. */}
                <td className="tabular-nums" style={{ color: 'var(--text-secondary)' }}>{l.phone ?? '—'}</td>
                <td>{l.project ?? '—'}</td>
                <td style={{ color: 'var(--text-secondary)' }}>{l.source ?? '—'}</td>
                <td><StateChip state={l.state} /></td>
                <td>{l.lastOutcome ? <OutcomeChip outcome={l.lastOutcome} buyer /> : '—'}</td>
                <td style={{ fontSize: '0.75rem' }}>{fmtDate(l.enquiryDate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
