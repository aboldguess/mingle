/**
 * LinkedIn profile links. People paste these in every shape: with or without
 * https, www, a country subdomain (uk.linkedin.com), tracking parameters, a
 * trailing slash, or just their handle. We keep one canonical form,
 * https://www.linkedin.com/in/<handle>, and only ever link to linkedin.com so a
 * card can't smuggle in some other site.
 *
 * Keep in step with apps/web/src/linkedin.ts.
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
