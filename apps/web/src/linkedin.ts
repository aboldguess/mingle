/**
 * LinkedIn profile links. People paste these in every shape: with or without
 * https, www, a country subdomain (uk.linkedin.com), tracking parameters, a
 * trailing slash, or just their handle. We keep one canonical form,
 * https://www.linkedin.com/in/<handle>, and only ever link to linkedin.com so a
 * card can't smuggle in some other site.
 *
 * Keep in step with apps/server/src/lib/linkedin.ts.
 */
const HANDLE = /^[\p{L}\p{N}_-]{3,100}$/u;
const URL_RE = /^(?:https?:\/\/)?(?:[a-z]{2,3}\.|www\.|m\.)?linkedin\.com\/(?:mwlite\/)?in\/([^/?#\s]+)(?:[/?#]\S*)?$/i;

/** '' for empty input, the canonical profile URL, or null if it isn't a LinkedIn profile. */
export function normaliseLinkedIn(input: string): string | null {
  const s = input.trim();
  if (!s) return '';
  let handle: string;
  const m = URL_RE.exec(s);
  if (m) {
    try {
      handle = decodeURIComponent(m[1]!);
    } catch {
      return null;
    }
  } else if (!/[./:\s]/.test(s)) {
    handle = s.replace(/^@/, '');
  } else {
    return null;
  }
  if (!HANDLE.test(handle)) return null;
  return `https://www.linkedin.com/in/${encodeURIComponent(handle)}`;
}

/** The handle, for showing a link compactly ("in/ada-lovelace"). */
export function linkedInLabel(url: string): string {
  const m = /\/in\/([^/?#]+)/.exec(url);
  if (!m) return 'LinkedIn';
  try {
    return `in/${decodeURIComponent(m[1]!)}`;
  } catch {
    return `in/${m[1]}`;
  }
}

/**
 * A short note to paste into LinkedIn's "Add a note" box. LinkedIn caps notes
 * at 200 characters (and free accounts get a few a month), so keep it brief.
 */
export function linkedInNote(theirName: string, eventTitle?: string): string {
  const first = theirName.trim().split(/\s+/)[0] || 'there';
  const where = eventTitle ? ` at ${eventTitle}` : '';
  const note = `Hi ${first}, great to meet you${where} on Mingle. Let's stay in touch!`;
  return note.length <= 200 ? note : `Hi ${first}, great to meet you on Mingle. Let's stay in touch!`;
}

const SENT_KEY = 'mingle.linkedinSent';

/** People you've already opened on LinkedIn to connect with, kept in this browser. */
export function linkedInSent(): Set<string> {
  try {
    const v = JSON.parse(localStorage.getItem(SENT_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

export function markLinkedInSent(id: string, sent: boolean) {
  const s = linkedInSent();
  if (sent) s.add(id);
  else s.delete(id);
  try {
    localStorage.setItem(SENT_KEY, JSON.stringify([...s].slice(-2000)));
  } catch {
    /* ignore */
  }
}

/**
 * Open their profile on LinkedIn (where they press Connect themselves) and put
 * a short note on the clipboard to paste. Returns whether the note was copied.
 */
export async function connectOnLinkedIn(url: string, note: string): Promise<boolean> {
  window.open(url, '_blank', 'noopener,noreferrer');
  try {
    await navigator.clipboard.writeText(note);
    return true;
  } catch {
    return false;
  }
}
