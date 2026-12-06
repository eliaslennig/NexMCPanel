import { useEffect, useState } from 'react';

// Shared 3s refresh tick: a single interval broadcasts to every subscriber.
// Pages add the returned tick to their data-load effect deps so all visible
// data refreshes in the background — no page reload, no state loss.
const listeners = new Set<() => void>();
let timer: number | null = null;

export function startRefreshLoop() {
  if (timer !== null) return;
  timer = window.setInterval(() => {
    listeners.forEach((f) => f());
  }, 3000);
}

export function useRefreshTick() {
  const [, setN] = useState(0);
  useEffect(() => {
    const f = () => setN((n) => n + 1);
    listeners.add(f);
    return () => { listeners.delete(f); };
  }, []);
}
