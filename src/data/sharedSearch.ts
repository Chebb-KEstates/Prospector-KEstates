import { useCallback, useEffect, useState } from 'react';

/**
 * One search box text shared by every table of a kind ("units", "leads"), so
 * moving between All units ↔ My units ↔ Pool keeps what was typed. Lives for
 * the browser tab's session (sessionStorage), not forever — a fresh tab starts
 * with an empty search. Storage can be unavailable (private mode, blocked site
 * data); the in-memory copy still carries it between screens.
 */
const memory = new Map<string, string>();
const storageKey = (key: string) => `prospector.search.${key}`;

function read(key: string): string {
  if (memory.has(key)) return memory.get(key)!;
  try { return sessionStorage.getItem(storageKey(key)) ?? ''; } catch { return ''; }
}

export function useSharedSearch(key: string): [string, (v: string) => void] {
  const [value, setValue] = useState(() => read(key));
  useEffect(() => { setValue(read(key)); }, [key]);
  const set = useCallback((v: string) => {
    memory.set(key, v);
    try {
      if (v) sessionStorage.setItem(storageKey(key), v);
      else sessionStorage.removeItem(storageKey(key));
    } catch { /* memory copy is enough */ }
    setValue(v);
  }, [key]);
  return [value, set];
}
