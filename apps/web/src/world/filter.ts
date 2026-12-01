/**
 * Masks words from the server's list (GET /api/site) in chat, captions and
 * name tags. Mirrors apps/server/src/lib/filter.ts, which is the source of the
 * list; keep the two `fold` functions the same.
 */
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

export function fold(word: string): string {
  return word
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[013457@$!]/g, (c) => LEET[c]!)
    .replace(/(.)\1{2,}/g, '$1$1');
}

export function maskText(text: string, words: ReadonlySet<string>): string {
  if (!words.size) return text;
  return text.replace(/[\p{L}\p{N}@$!]+/gu, (token) => {
    const f = fold(token);
    const plural = f.endsWith('s') ? f.slice(0, -1) : f;
    return words.has(f) || words.has(plural) ? token[0] + '*'.repeat(Math.max(token.length - 1, 2)) : token;
  });
}
