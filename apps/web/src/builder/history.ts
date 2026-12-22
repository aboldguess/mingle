import type { Blueprint } from '../world/venues/blueprint';

/** Undo and redo. Changes with the same `merge` key in quick succession (typing, nudging) undo as one. */
export interface History {
  past: Blueprint[];
  now: Blueprint;
  future: Blueprint[];
  merge?: string;
  at: number;
}
const DEPTH = 100;
const MERGE_MS = 1200;

export const startHistory = (now: Blueprint): History => ({ past: [], now, future: [], at: 0 });

export function push(h: History, next: Blueprint, merge?: string, at = Date.now()): History {
  if (next === h.now) return h;
  if (merge && merge === h.merge && at - h.at < MERGE_MS) return { ...h, now: next, future: [], at };
  return { past: [...h.past.slice(-DEPTH + 1), h.now], now: next, future: [], merge, at };
}
export function undo(h: History): History {
  const last = h.past.at(-1);
  return last ? { past: h.past.slice(0, -1), now: last, future: [h.now, ...h.future], at: 0 } : h;
}
export function redo(h: History): History {
  const [next, ...rest] = h.future;
  return next ? { past: [...h.past, h.now], now: next, future: rest, at: 0 } : h;
}
