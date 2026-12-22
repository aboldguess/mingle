import { type Blueprint, parseBlueprint, type ParseResult } from '../world/venues/blueprint';

/**
 * Venues in links and in this browser. A share link carries the whole venue
 * after the #, so it needs no account and never reaches our server. The logo
 * stays out: it would make the link far too long to paste.
 */

const MAX_LINK = 60_000;
const MAX_JSON = 1_000_000;

const toUrl = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromUrl = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function pipe(bytes: Uint8Array, through: { readable: ReadableStream; writable: WritableStream }, max: number): Promise<Uint8Array> {
  const writer = through.writable.getWriter();
  // Errors surface on the reading side; a refused write must not go unhandled as well.
  void writer.write(bytes).catch(() => undefined);
  void writer.close().catch(() => undefined);
  const reader = through.readable.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      void reader.cancel().catch(() => undefined);
      throw new Error('too big');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export async function encodeVenue(b: Blueprint): Promise<string> {
  const { logo: _logo, ...brand } = b.brand;
  const json = new TextEncoder().encode(JSON.stringify({ ...b, brand }));
  if (typeof CompressionStream === 'undefined') return `j=${toUrl(json)}`;
  return `v=${toUrl(await pipe(json, new CompressionStream('deflate-raw'), MAX_JSON))}`;
}

/** The venue in a link's hash, or null if the hash isn't one. */
export async function decodeVenue(hash: string): Promise<ParseResult | null> {
  const m = /^#?([vj])=([A-Za-z0-9_-]+)$/.exec(hash);
  if (!m) return null;
  const bad: ParseResult = { ok: false, error: 'This link is damaged. Ask for a fresh one.' };
  if (m[2]!.length > MAX_LINK) return bad;
  try {
    const bytes = fromUrl(m[2]!);
    const json = m[1] === 'j' ? bytes : await pipe(bytes, new DecompressionStream('deflate-raw'), MAX_JSON);
    return parseBlueprint(JSON.parse(new TextDecoder().decode(json)));
  } catch {
    return bad;
  }
}

// ------------------------------------------------------------------- drafts

export interface Draft {
  id: string;
  at: number;
  blueprint: Blueprint;
  /** The saved version this draft started from, for a venue that lives in an account. */
  version?: number;
}

const KEY = 'mingle.builder.drafts';
const KEEP = 8;

/** Venues being worked on in this browser, newest first. Broken entries are skipped. */
export function loadDrafts(): Draft[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((d: Partial<Draft> | null) => {
      const p = parseBlueprint(d?.blueprint);
      return p.ok && typeof d?.id === 'string' && typeof d.at === 'number' ? [{ id: d.id, at: d.at, blueprint: p.blueprint, version: d.version }] : [];
    });
  } catch {
    return [];
  }
}
function store(drafts: Draft[]): boolean {
  for (let n = Math.min(KEEP, drafts.length); n > 0; n--) {
    try {
      localStorage.setItem(KEY, JSON.stringify(drafts.slice(0, n)));
      return true;
    } catch {
      // Full: drop the oldest and try again.
    }
  }
  return false;
}
/** Remember a draft. False when this browser won't keep it (private mode, or full). */
export function saveDraft(d: Draft): boolean {
  return store([d, ...loadDrafts().filter((o) => o.id !== d.id)]);
}
export function dropDraft(id: string) {
  const rest = loadDrafts().filter((d) => d.id !== id);
  try {
    localStorage.setItem(KEY, JSON.stringify(rest));
  } catch {
    // Nothing to do: it will be overwritten by the next draft.
  }
}
