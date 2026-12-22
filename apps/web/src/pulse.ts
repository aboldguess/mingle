/**
 * Counts how far visitors get (docs/MEASUREMENT.md): a step name and where the
 * visit came from, nothing about who. No cookie and no id; "already counted"
 * lives in this tab only.
 */
export type Step = 'visit' | 'demo_open' | 'demo_enter' | 'demo_quest' | 'demo_done' | 'recap' | 'share' | 'build' | 'signup' | 'event_created' | 'event_joined';

const KNOWN: Array<[RegExp, string]> = [
  [/(^|\.)reddit\.com$|^redd\.it$/, 'reddit'],
  [/(^|\.)ycombinator\.com$/, 'hackernews'],
  [/(^|\.)(twitter|x)\.com$|^t\.co$/, 'x'],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/, 'linkedin'],
  [/(^|\.)itch\.(io|zone)$/, 'itch'],
  [/(^|\.)producthunt\.com$/, 'producthunt'],
  [/(^|\.)google\./, 'google'],
  [/(^|\.)(bing|duckduckgo)\.com$/, 'search'],
];

/** `?ref=` (or utm_source) wins; otherwise the site that linked here, by name only. */
export function sourceFrom(search: string, referrer: string, ownHost: string): string {
  const q = new URLSearchParams(search);
  const ref = (q.get('ref') ?? q.get('utm_source') ?? '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30);
  if (ref) return ref;
  try {
    const host = new URL(referrer).hostname.toLowerCase();
    if (!host || host === ownHost) return 'direct';
    return KNOWN.find(([re]) => re.test(host))?.[1] ?? host.replace(/^www\./, '').slice(0, 30);
  } catch {
    return 'direct';
  }
}

const memory = new Map<string, string>();
const read = (k: string) => {
  try {
    return sessionStorage.getItem(k) ?? memory.get(k) ?? null;
  } catch {
    return memory.get(k) ?? null;
  }
};
const write = (k: string, v: string) => {
  memory.set(k, v);
  try {
    sessionStorage.setItem(k, v);
  } catch {
    /* storage blocked: this page load still remembers */
  }
};

export function visitSource(): string {
  const saved = read('mingle.source');
  if (saved) return saved;
  const s = sourceFrom(location.search, document.referrer, location.hostname);
  write('mingle.source', s);
  return s;
}

/** Count a step, once per tab. */
export function pulse(step: Step) {
  const key = `mingle.step.${step}`;
  if (read(key)) return;
  write(key, '1');
  void fetch('/api/pulse', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ step, source: visitSource() }), keepalive: true }).catch(() => {});
}
