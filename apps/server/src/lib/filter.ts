/**
 * A small, deliberately conservative word filter for names, name tags, event
 * titles and chat. It masks strong profanity and slurs; it does not try to
 * catch everything, and hosts still have report, mute and remove for the rest.
 * Operators can add words with the BLOCKED_WORDS setting (comma separated).
 *
 * Matching is on whole words after folding common look-alike characters, so
 * "Scunthorpe" and "assessment" are left alone.
 */
export const BASE_BLOCKED_WORDS = [
  'fuck', 'fucker', 'fucking', 'motherfucker', 'shit', 'bullshit', 'cunt', 'twat', 'wanker', 'bollocks',
  'dick', 'dickhead', 'cock', 'prick', 'pussy', 'bitch', 'bastard', 'slut', 'whore', 'asshole', 'arsehole',
  'nigger', 'nigga', 'faggot', 'fag', 'retard', 'spastic', 'paki', 'chink', 'kike', 'spic', 'tranny', 'dyke',
  'rape', 'rapist', 'nazi',
];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

export function fold(word: string): string {
  return word
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[013457@$!]/g, (c) => LEET[c]!)
    .replace(/(.)\1{2,}/g, '$1$1');
}

export function buildWordList(extra: string | undefined): string[] {
  const words = new Set(BASE_BLOCKED_WORDS);
  for (const w of (extra ?? '').split(',')) {
    const f = fold(w.trim());
    if (f.length >= 2) words.add(f);
  }
  return [...words];
}

/** Replace blocked words with asterisks, keeping the first letter. */
export function maskText(text: string, words: readonly string[]): string {
  const set = new Set(words);
  return text.replace(/[\p{L}\p{N}@$!]+/gu, (token) => {
    const f = fold(token);
    const plural = f.endsWith('s') ? f.slice(0, -1) : f;
    return set.has(f) || set.has(plural) ? token[0] + '*'.repeat(Math.max(token.length - 1, 2)) : token;
  });
}

export function hasBlockedWord(text: string, words: readonly string[]): boolean {
  return maskText(text, words) !== text;
}
