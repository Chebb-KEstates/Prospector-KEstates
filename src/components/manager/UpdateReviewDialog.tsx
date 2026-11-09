import React, { useEffect, useMemo, useState } from 'react';
import type { UnitUpdatePreview } from '../../data/api';
import { Icon } from '../common/Icon';
import { fmtInt } from '../../utils/format';

/**
 * The update review: every existing unit an import would change, with each
 * changed field as Previous → New. The manager ticks the units to overwrite;
 * unticked units are left exactly as they are (commit skips them entirely).
 *
 * Selection is kept by the caller as the set of SKIPPED (unticked) unit ids, so
 * "everything ticked" is the default and the commit sends only the exceptions.
 */

const PAGE = 50;

export function UpdateReviewDialog({ updates, skipped, onChange, onClose }: {
  updates: UnitUpdatePreview[];
  skipped: Set<string>;
  onChange: (next: Set<string>) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [onlyField, setOnlyField] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const fields = useMemo(() => {
    const s = new Set<string>();
    for (const u of updates) for (const c of u.changes) s.add(c.field);
    return Array.from(s);
  }, [updates]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return updates.filter(u => {
      if (onlyField && !u.changes.some(c => c.field === onlyField)) return false;
      if (!needle) return true;
      return `${u.unit} ${u.community} ${u.building ?? ''}`.toLowerCase().includes(needle)
        || u.changes.some(c => `${c.field} ${c.before} ${c.after}`.toLowerCase().includes(needle));
    });
  }, [updates, q, onlyField]);

  useEffect(() => { setPage(0); }, [q, onlyField]);
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const pg = Math.min(page, pages - 1);
  const rows = shown.slice(pg * PAGE, pg * PAGE + PAGE);

  const selectedCount = updates.length - updates.filter(u => skipped.has(u.id)).length;
  const set = (ids: string[], tick: boolean) => {
    const next = new Set(skipped);
    for (const id of ids) { if (tick) next.delete(id); else next.add(id); }
    onChange(next);
  };
  const pageAllTicked = rows.length > 0 && rows.every(u => !skipped.has(u.id));
  const filtered = shown.length !== updates.length;

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" role="dialog" aria-label="Review updates" onClick={e => e.stopPropagation()}
        style={{ width: 'min(1100px, 96vw)', maxHeight: '90vh', display: 'flex', flexDirection: 'column', padding: 0 }}>
        <div style={{ padding: '14px 18px', borderBottom: '1px solid var(--border-light)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{ flex: 1 }}>
            <h3 style={{ fontWeight: 700, margin: 0 }}>Review updates — {fmtInt(updates.length)} existing unit{updates.length === 1 ? '' : 's'} would change</h3>
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: 2 }}>
              Ticked units are overwritten with the new values. Unticked units are left exactly as they are.
            </div>
          </div>
          <button className="btn btn-icon btn-sm" onClick={onClose} aria-label="Close"><Icon name="x" size={16} /></button>
        </div>

        <div style={{ padding: '10px 18px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', borderBottom: '1px solid var(--border-light)' }}>
          <div style={{ position: 'relative', flex: '1 1 240px' }}>
            <Icon name="search" size={15} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--text-tertiary)' }} />
            <input className="input" type="search" value={q} onChange={e => setQ(e.target.value)}
              placeholder="Find a unit, owner or value…" aria-label="Filter updates" style={{ width: '100%', paddingLeft: 32 }} />
          </div>
          <select className="input" value={onlyField} onChange={e => setOnlyField(e.target.value)} style={{ width: 'auto', minWidth: 170 }}
            aria-label="Only units changing this field">
            <option value="">All changed fields</option>
            {fields.map(f => <option key={f} value={f}>Changes {f}</option>)}
          </select>
          <button className="btn btn-sm" onClick={() => set(shown.map(u => u.id), true)}>
            Tick {filtered ? `all ${fmtInt(shown.length)} shown` : 'all'}
          </button>
          <button className="btn btn-sm" onClick={() => set(shown.map(u => u.id), false)}>
            Untick {filtered ? `all ${fmtInt(shown.length)} shown` : 'all'}
          </button>
        </div>

        <div style={{ overflow: 'auto', flex: 1 }}>
          <table className="data-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th style={{ width: 36 }}>
                  <input type="checkbox" checked={pageAllTicked} aria-label="Tick every unit on this page"
                    onChange={e => set(rows.map(u => u.id), e.target.checked)} />
                </th>
                <th>Unit</th>
                <th>Field</th>
                <th>Previous</th>
                <th>New</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr><td colSpan={5} style={{ textAlign: 'center', padding: 24, color: 'var(--text-secondary)' }}>No units match.</td></tr>
              )}
              {rows.map(u => {
                const ticked = !skipped.has(u.id);
                const span = u.changes.length;
                return u.changes.map((c, i) => (
                  <tr key={`${u.id}|${i}`} style={{
                    opacity: ticked ? 1 : 0.55,
                    borderTop: i === 0 ? '2px solid var(--border-light)' : undefined,
                  }}>
                    {i === 0 && (
                      <td rowSpan={span} style={{ verticalAlign: 'top' }}>
                        <input type="checkbox" checked={ticked} aria-label={`Overwrite ${u.unit}`}
                          onChange={e => set([u.id], e.target.checked)} />
                      </td>
                    )}
                    {i === 0 && (
                      <td rowSpan={span} style={{ verticalAlign: 'top', minWidth: 160 }}>
                        <div style={{ fontWeight: 600 }}>{u.unit}</div>
                        <div style={{ fontSize: '0.74rem', color: 'var(--text-secondary)' }}>{u.community}</div>
                        {!ticked && <div style={{ fontSize: '0.7rem', color: 'var(--text-tertiary)', marginTop: 2 }}>Stays as it is</div>}
                      </td>
                    )}
                    <td style={{ color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{c.field}</td>
                    <td style={{ wordBreak: 'break-word', color: 'var(--text-secondary)', textDecoration: ticked ? 'line-through' : undefined }}>{c.before}</td>
                    <td style={{ wordBreak: 'break-word', fontWeight: ticked ? 600 : 400, color: ticked ? 'var(--success)' : 'var(--text-secondary)' }}>{c.after}</td>
                  </tr>
                ));
              })}
            </tbody>
          </table>
        </div>

        <div style={{ padding: '12px 18px', borderTop: '1px solid var(--border-light)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span style={{ fontSize: '0.82rem' }}>
            <b>{fmtInt(selectedCount)}</b> of {fmtInt(updates.length)} will be overwritten
            {updates.length - selectedCount > 0 && <> · <b>{fmtInt(updates.length - selectedCount)}</b> left untouched</>}
          </span>
          <span style={{ flex: 1 }} />
          {pages > 1 && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
              <button className="btn btn-sm" disabled={pg === 0} onClick={() => setPage(pg - 1)} aria-label="Previous page"><Icon name="chevronLeft" size={13} /></button>
              Page {pg + 1} of {pages}
              <button className="btn btn-sm" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)} aria-label="Next page"><Icon name="chevronRight" size={13} /></button>
            </span>
          )}
          <button className="btn btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
