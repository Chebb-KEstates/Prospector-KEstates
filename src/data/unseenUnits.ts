import { useEffect, useState } from 'react';
import * as api from './api';

/**
 * The red dots on My units: units newly assigned to me that I haven't opened.
 *
 * The server works it out from the audit (assigned, and no view by me since),
 * so it survives reloads and other devices. This store mirrors it in the client
 * and clears a dot the moment a unit is opened — wherever it was opened from
 * (a row, "Next property", a notification) — without waiting for a refetch.
 */
let ids = new Set<string>();
const listeners = new Set<(s: Set<string>) => void>();
const emit = () => listeners.forEach(l => l(ids));

export async function refreshUnseen(): Promise<void> {
  try {
    const r = await api.properties.unseen();
    ids = new Set(r.ids);
    emit();
  } catch { /* keep the last known dots */ }
}

/** Opening a unit's record clears its dot (the server records the same view). */
export function markUnitSeen(id: string): void {
  if (!ids.has(id)) return;
  ids = new Set(ids);
  ids.delete(id);
  emit();
}

/** Live set of unopened, newly assigned unit ids; refetched when `revision` changes. */
export function useUnseenUnits(revision: unknown): Set<string> {
  const [set, setSet] = useState(ids);
  useEffect(() => {
    listeners.add(setSet);
    return () => { listeners.delete(setSet); };
  }, []);
  useEffect(() => { void refreshUnseen(); }, [revision]);
  useEffect(() => {
    const t = setInterval(() => void refreshUnseen(), 60_000);
    return () => clearInterval(t);
  }, []);
  return set;
}
