import { describe, expect, it } from 'vitest';
import { sourceFrom } from '../src/pulse';
import { CHALLENGES, complete, freshChallenge, hidingPlace } from '../src/world/challenge';
import { clock, partyTitle, type Person, Tracker } from '../src/world/metrics';
import { VENUES } from '../src/world/venue';
import { venueZones } from '../src/world/venues/zones';

function setup() {
  const sent: any[] = [];
  const people: Person[] = [];
  const world = { pos: { x: 0, z: 0 }, localZone: 'lobby', venue: { kindOf: (z: string) => (z === 'hall' ? 'hall' : 'networking') }, screenSource: () => ({}) };
  let talking = false;
  const t = new Tracker({ mode: 'live', title: 'T', name: 'N', color: '#fff', world: world as never, people: () => people, speaking: () => talking, nameOf: () => 'Ada', send: (b) => sent.push(b) });
  const t0 = Date.now();
  let s = 0;
  const run = (seconds: number) => {
    for (let i = 0; i < seconds; i++) t.tick(t0 + ++s * 1000);
  };
  return { t, sent, people, world, run, talk: (on: boolean) => (talking = on) };
}

describe('visit tracker', () => {
  it('counts a conversation only while someone nearby is talking, allowing for pauses', () => {
    const { t, people, run, talk } = setup();
    people.push({ id: 'g_1', x: 1, z: 1, zone: 'lobby', speaking: false }, { id: 'g_far', x: 9, z: 0, zone: 'lobby', speaking: true }, { id: 'g_pod', x: 1, z: 0, zone: 'pod', speaking: true });
    run(30);
    expect(t.visit().longestChat).toBeNull();
    talk(true);
    run(60);
    talk(false);
    run(60); // ten quiet seconds still count, the rest don't
    const v = t.visit();
    expect(v.met).toBe(1);
    expect(v.longestChat!.name).toBe('Ada');
    expect(v.longestChat!.seconds).toBeGreaterThanOrEqual(69);
    expect(v.longestChat!.seconds).toBeLessThanOrEqual(71);
  });

  it('sends what is new every half minute, and nothing about the route', () => {
    const { sent, run, world, t } = setup();
    run(35);
    world.localZone = 'hall';
    world.pos.x = 5.5;
    t.count('confetti', 2);
    run(35);
    expect(sent.length).toBe(2);
    expect(sent.reduce((n, b) => n + b.seconds, 0)).toBeGreaterThanOrEqual(58);
    expect(sent[1].talkSeconds).toBeGreaterThan(20);
    expect(sent[1].confetti).toBe(2);
    expect(sent[1]).not.toHaveProperty('trail');
    expect(Object.keys(sent[0]).sort()).toEqual(['confetti', 'heat', 'met', 'nudgesFollowed', 'nudgesShown', 'reactions', 'seconds', 'talkSeconds']);
  });

  it('gives everyone a title', () => {
    const base = { seconds: 90, metres: 10, met: 0, cards: 0, confetti: 0, talkSeconds: 0 };
    expect(partyTitle({ ...base, challenge: { done: 6, total: 6, seconds: 100 } })).toBe('Life and Soul');
    expect(partyTitle({ ...base, confetti: 20 })).toBe('Confetti Cannoneer');
    expect(partyTitle({ ...base, seconds: 5 })).toBe('Just Passing Through');
    expect(clock(161)).toBe('2:41');
    expect(clock(3725)).toBe('1:02:05');
  });
});

describe('challenges', () => {
  it('stops the clock on the last one, once', () => {
    let s = freshChallenge();
    CHALLENGES.forEach((c, i) => (s = complete(s, c.id, 1000 + i)));
    expect(s.finishedAt).toBe(1005);
    expect(complete(s, 'hello', 9999)).toBe(s);
  });

  it('hides the golden telly indoors, away from the door, in every venue', () => {
    for (const def of VENUES) {
      const r = def.spawn.rect;
      const from = { x: (r.minX + r.maxX) / 2, z: (r.minZ + r.maxZ) / 2 };
      const at = hidingPlace((def.waypoints ?? []).map(([x, y]) => ({ x, y })), from, venueZones(def).plan)!;
      expect(Math.hypot(at.x - from.x, at.y - from.z), def.id).toBeGreaterThan(8);
    }
  });
});

describe('where visitors come from', () => {
  it('prefers ?ref=, then the site that linked here, and never keeps the page', () => {
    expect(sourceFrom('?ref=Reddit-PMG', 'https://x.com/a', 'mingle.test')).toBe('reddit-pmg');
    expect(sourceFrom('', 'https://old.reddit.com/r/playmygame/comments/1', 'mingle.test')).toBe('reddit');
    expect(sourceFrom('', 'https://news.ycombinator.com/item?id=1', 'mingle.test')).toBe('hackernews');
    expect(sourceFrom('', 'https://www.some-blog.example/post?user=me', 'mingle.test')).toBe('some-blog.example');
    expect(sourceFrom('', 'https://mingle.test/', 'mingle.test')).toBe('direct');
    expect(sourceFrom('', '', 'mingle.test')).toBe('direct');
  });
});
