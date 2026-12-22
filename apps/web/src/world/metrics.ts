import type { World } from './engine';
import type { Zone } from './venue';

/** Close enough to be talking to someone, in metres. */
export const TALK_RANGE = 3;
/** A pause this long and it's no longer a conversation. */
const QUIET_MS = 10_000;
const FLUSH_MS = 30_000;

export type Tally = 'nudgesShown' | 'nudgesFollowed' | 'reactions' | 'confetti' | 'cards';

export interface Person {
  id: string;
  x: number;
  z: number;
  zone: Zone | null;
  speaking: boolean;
}

/** What the recap shows after you leave. All worked out here; the path you walked never leaves the browser. */
export interface Visit {
  mode: 'solo' | 'live';
  title: string;
  seconds: number;
  metres: number;
  met: number;
  longestChat: { name: string; seconds: number } | null;
  cards: number;
  confetti: number;
  reactions: number;
  talkSeconds: number;
  trail: Array<[number, number]>;
  venue: World['venue'];
  color: string;
  name: string;
  challenge?: { done: number; total: number; seconds: number | null };
}

type Batch = { seconds: number; talkSeconds: number; nudgesShown: number; nudgesFollowed: number; reactions: number; confetti: number; met: Map<string, number>; heat: Map<string, number> };
const empty = (): Batch => ({ seconds: 0, talkSeconds: 0, nudgesShown: 0, nudgesFollowed: 0, reactions: 0, confetti: 0, met: new Map(), heat: new Map() });

/**
 * Adds up what you did. In a live event it sends a short summary every 30
 * seconds: seconds spent, who you talked to, which squares you stood on.
 */
export class Tracker {
  private batch = empty();
  private total = empty();
  private cards = 0;
  private metres = 0;
  private trail: Array<[number, number]> = [];
  private heard = new Map<string, number>();
  private last: { t: number; x: number; z: number };
  private flushed: number;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** Solo demo: bots who have said hello. */
  readonly greeted = new Set<string>();
  challenge: Visit['challenge'];
  private readonly onHide = () => {
    if (document.visibilityState === 'hidden') this.flush();
  };

  constructor(
    private opts: {
      mode: 'solo' | 'live';
      title: string;
      name: string;
      color: string;
      world: World;
      people: () => Person[];
      /** Whether we're talking right now. */
      speaking: () => boolean;
      nameOf: (id: string) => string | undefined;
      send?: (body: unknown) => void;
    },
  ) {
    const { pos } = opts.world;
    this.last = { t: Date.now(), x: pos.x, z: pos.z };
    this.flushed = Date.now();
  }

  start() {
    this.timer = setInterval(() => this.tick(), 1000);
    document.addEventListener('visibilitychange', this.onHide);
    window.addEventListener('pagehide', this.onHide);
    current = this;
  }

  stop() {
    clearInterval(this.timer);
    document.removeEventListener('visibilitychange', this.onHide);
    window.removeEventListener('pagehide', this.onHide);
    this.flush();
  }

  count(what: Tally, n = 1) {
    if (what === 'cards') {
      this.cards += n;
      return;
    }
    this.batch[what] += n;
    this.total[what] += n;
  }

  tick(now = Date.now()) {
    const { world } = this.opts;
    // Background tabs tick slowly, and laptops sleep: count real time, but never a whole nap.
    const dt = Math.min(65, (now - this.last.t) / 1000);
    if (dt <= 0) return;
    const { x, z } = world.pos;
    const moved = Math.hypot(x - this.last.x, z - this.last.z);
    if (moved < 25) this.metres += moved; // longer than that is a teleport
    this.last = { t: now, x, z };
    const lastPoint = this.trail.at(-1);
    if (!lastPoint || Math.hypot(x - lastPoint[0], z - lastPoint[1]) > 0.8) {
      this.trail.push([Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
      // A very long visit: keep every other point rather than forget where it began.
      if (this.trail.length > 4000) this.trail = this.trail.filter((_, i) => i % 2 === 0);
    }
    const add = (f: (b: Batch) => void) => {
      f(this.batch);
      f(this.total);
    };
    const zone = world.localZone;
    const kind = zone === 'stage' ? 'hall' : world.venue.kindOf(zone);
    const cell = `${Math.floor(x)},${Math.floor(z)}`;
    add((b) => {
      b.seconds += dt;
      b.heat.set(cell, (b.heat.get(cell) ?? 0) + dt);
      if (kind === 'hall' && world.screenSource()) b.talkSeconds += dt;
    });
    const me = this.opts.speaking();
    for (const p of this.opts.people()) {
      if (p.zone !== zone || Math.hypot(p.x - x, p.z - z) > TALK_RANGE) continue;
      if (me || p.speaking) this.heard.set(p.id, now);
      if (now - (this.heard.get(p.id) ?? -Infinity) > QUIET_MS) continue;
      add((b) => b.met.set(p.id, (b.met.get(p.id) ?? 0) + dt));
    }
    if (now - this.flushed >= FLUSH_MS) this.flush(now);
  }

  private flush(now = Date.now()) {
    const b = this.batch;
    this.flushed = now;
    if (!this.opts.send || b.seconds < 1) return;
    this.batch = empty();
    const r = (n: number) => Math.min(180, Math.round(n));
    this.opts.send({
      seconds: r(b.seconds),
      talkSeconds: r(b.talkSeconds),
      nudgesShown: b.nudgesShown,
      nudgesFollowed: b.nudgesFollowed,
      reactions: Math.min(500, b.reactions),
      confetti: Math.min(1000, b.confetti),
      met: [...b.met].map(([id, s]) => ({ id, seconds: r(s) })).filter((m) => m.seconds > 0).sort((p, q) => q.seconds - p.seconds).slice(0, 100),
      heat: [...b.heat].map(([k, s]) => [...k.split(',').map(Number), r(s)]).filter((h) => h[2]! > 0).slice(0, 250),
    });
  }

  visit(): Visit {
    const { opts, total } = this;
    const chats = [...total.met].sort((a, b) => b[1] - a[1]);
    const top = chats[0];
    return {
      mode: opts.mode,
      title: opts.title,
      name: opts.name,
      color: opts.color,
      seconds: Math.round(total.seconds),
      metres: Math.round(this.metres),
      met: opts.mode === 'solo' ? this.greeted.size : chats.filter(([, s]) => s >= 60).length,
      longestChat: top && top[1] >= 20 ? { name: opts.nameOf(top[0]) ?? this.names.get(top[0]) ?? 'someone', seconds: Math.round(top[1]) } : null,
      cards: this.cards,
      confetti: total.confetti,
      reactions: total.reactions,
      talkSeconds: Math.round(total.talkSeconds),
      trail: this.trail,
      venue: opts.world.venue,
      challenge: this.challenge,
    };
  }

  /** Names of people we talked to, kept because they may leave before we do. */
  private names = new Map<string, string>();
  remember(id: string, name: string) {
    this.names.set(id, name);
  }
}

let current: Tracker | null = null;

/** The visit just finished (or under way), for the recap. */
export function lastVisit(): Visit | null {
  return current?.visit() ?? null;
}

/** An affectionate job title for how you spent your time. */
export function partyTitle(v: Pick<Visit, 'seconds' | 'metres' | 'met' | 'cards' | 'confetti' | 'talkSeconds' | 'challenge'>): string {
  if (v.challenge && v.challenge.done === v.challenge.total) return 'Life and Soul';
  if (v.confetti >= 15) return 'Confetti Cannoneer';
  if (v.met >= 6) return 'Social Butterfly';
  if (v.cards >= 4) return 'Card Shark';
  if (v.talkSeconds >= 120) return 'Front Row Regular';
  if (v.metres >= 500) return 'Hallway Athlete';
  if (v.met >= 2) return 'Small Talk Specialist';
  if (v.seconds >= 60) return 'Mysterious Stranger';
  return 'Just Passing Through';
}

export function clock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
