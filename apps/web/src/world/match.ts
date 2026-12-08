/**
 * Matchmaking: pair what you're "here to" find with what others say
 * "ask me about", and the other way round. Plain keyword overlap with light
 * stemming: good enough to nudge people towards a useful conversation.
 */

const STOP = new Set(
  'a an the and or of to for in on at with about my me i we our your you is are be meet find looking look learn talk chat get some any more new people someone here into from by how what who'.split(' '),
);

export function keywords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9+#]+/)
      .filter((w) => w.length > 2 && !STOP.has(w))
      .map(stem),
  );
}

function stem(w: string) {
  return w.replace(/(ing|ers|er|es|s)$/, '') || w;
}

export interface MatchInput {
  id: string;
  name: string;
  tag?: string;
  goal?: string;
  /** Up to five of the event's interest tags. */
  interests?: string[];
}

export interface Match {
  id: string;
  name: string;
  /** Why we matched, in words. */
  reason: string;
  score: number;
}

/**
 * Goals that pair up: someone hiring and someone looking for work want to
 * meet each other, not someone else who is hiring.
 */
export const GOAL_PAIRS: Array<{ a: RegExp; b: RegExp; aSays: string; bSays: string }> = [
  { a: /\b(hir(e|ing)|recruit\w*)\b/i, b: /\b(job|jobs|work|role|career|get hired|new gig)\b/i, aSays: 'is hiring', bSays: 'is looking for work' },
  { a: /\b(invest\w*|angel|vc)\b/i, b: /\b(rais\w*|fund\w*|investors?|seed|series [ab])\b/i, aSays: 'invests', bSays: 'is raising' },
  { a: /\b(sell\w*|vendors?|suppl\w*)\b/i, b: /\b(buy\w*|customers? for|procure\w*)\b/i, aSays: 'is selling', bSays: 'is buying' },
  { a: /\b(mentor\b|mentoring|give advice)/i, b: /\b(a mentor|mentee|advice)\b/i, aSays: 'mentors', bSays: 'wants a mentor' },
  { a: /\b(co-?founders? wanted|need a co-?founder|find a co-?founder)\b/i, b: /\b(join a startup|be a co-?founder|co-?found)\b/i, aSays: 'needs a co-founder', bSays: 'wants to co-found' },
];

/** Why two goals pair up, from the other person's side, or null. */
function pairedGoal(mine: string, theirs: string): string | null {
  for (const p of GOAL_PAIRS) {
    if (p.a.test(mine) && p.b.test(theirs) && !p.a.test(theirs)) return p.bSays;
    if (p.b.test(mine) && p.a.test(theirs) && !p.b.test(theirs)) return p.aSays;
  }
  return null;
}

/** People worth meeting, best first. */
export function findMatches(me: { tag?: string; goal?: string; interests?: string[] }, others: MatchInput[]): Match[] {
  const myGoal = keywords(me.goal ?? '');
  const myTag = keywords(me.tag ?? '');
  const myInterests = new Set((me.interests ?? []).map((i) => i.toLowerCase()));
  const out: Match[] = [];
  for (const o of others) {
    const theyOffer = overlap(myGoal, keywords(o.tag ?? ''));
    const theyWant = overlap(myTag, keywords(o.goal ?? ''));
    const paired = me.goal && o.goal ? pairedGoal(me.goal, o.goal) : null;
    const shared = (o.interests ?? []).filter((i) => myInterests.has(i.toLowerCase()));
    const score = theyOffer * 2 + theyWant + (paired ? 3 : 0) + shared.length * 1.5;
    if (!score) continue;
    const reasons: string[] = [];
    if (paired) reasons.push(paired);
    if (theyOffer) reasons.push(`can help with “${o.tag}”`);
    else if (theyWant) reasons.push(`is here to ${o.goal!.replace(/^here to\s+/i, '')}, and you know about ${me.tag}`);
    if (shared.length) reasons.push(`you both picked ${shared.slice(0, 2).join(' and ')}`);
    out.push({ id: o.id, name: o.name, reason: reasons.slice(0, 2).join(', and '), score });
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Interest tags: trimmed, short, no duplicates, at most `max`. */
export function cleanInterests(value: unknown, max = 5): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of value) {
    if (typeof v !== 'string') continue;
    const t = v.trim().replace(/\s+/g, ' ').slice(0, 30);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

function overlap(a: Set<string>, b: Set<string>) {
  let n = 0;
  for (const w of a) if (b.has(w)) n++;
  return n;
}
