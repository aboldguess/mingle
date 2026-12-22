import { beforeEach, describe, expect, it } from 'vitest';
import * as E from '../src/builder/edits';
import { push, redo, startHistory, undo } from '../src/builder/history';
import { CATALOGUE, ITEM_NAMES, SIGNS } from '../src/builder/parts';
import { decodeVenue, dropDraft, encodeVenue, loadDrafts, saveDraft } from '../src/builder/share';
import { type Blueprint, ITEMS, parseBlueprint } from '../src/world/venues/blueprint';
import { itemProblem } from '../src/world/venues/layout';
import { ROOM_KITS, STARTERS } from '../src/world/venues/starters';

const start = (id: string) => STARTERS.find((s) => s.id === id)!.build();
const must = (e: E.Edit) => {
  if (!e.ok) throw new Error(e.why);
  return e;
};
const legal = (b: Blueprint) => {
  expect(parseBlueprint(JSON.parse(JSON.stringify(b)))).toEqual({ ok: true, blueprint: b });
  for (const i of b.items) expect([i.type, itemProblem(b, i)]).toEqual([i.type, null]);
};

describe('palette', () => {
  it('offers every piece once', () => {
    const shown = [...CATALOGUE, ...SIGNS].flatMap((g) => g.items);
    expect([...shown].sort()).toEqual(Object.keys(ITEMS).sort());
    expect(Object.keys(ITEM_NAMES).sort()).toEqual(Object.keys(ITEMS).sort());
  });
});

describe('editing', () => {
  it('survives a long random session with every step a legal venue', () => {
    // A fixed-seed random walk over every edit, checked as the server would.
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const types = Object.keys(ITEMS) as Array<keyof typeof ITEMS>;
    for (const s of STARTERS) {
      let b = s.build();
      let applied = 0;
      for (let n = 0; n < 120; n++) {
        const room = b.rooms[rnd(b.rooms.length)]!;
        const item = b.items[rnd(Math.max(1, b.items.length))];
        const id = item?.id ?? '';
        const edits: Array<() => E.Edit> = [
          () => E.addRoom(b, ROOM_KITS[rnd(ROOM_KITS.length)]!, { x: rnd(80), z: rnd(80) }),
          () => {
            const at = E.dragRoom(b, room, room.x + rnd(21) - 10, room.z + rnd(21) - 10);
            return at ? E.moveRoom(b, room.id, at.x, at.z) : { ok: false, why: '' };
          },
          () => E.resizeRoom(b, room.id, E.pullWall(b, room, (['minX', 'maxX', 'minZ', 'maxZ'] as const)[rnd(4)]!, rnd(81))),
          () => E.copyRoom(b, room.id),
          () => E.removeRoom(b, room.id),
          () => E.addItem(b, types[rnd(types.length)]!, { x: rnd(80), z: rnd(80) }, 8),
          () => E.moveItem(b, id, rnd(80), rnd(80)),
          () => E.turnItem(b, id),
          () => E.copyItem(b, id),
          () => E.removeItem(b, id),
          () => E.moveSpawn(b, rnd(80), rnd(80)),
          () => {
            const d = E.doorsOf(b, room.id)[0];
            return d ? E.setLink(b, room.id, d.other.id, d.choices[rnd(d.choices.length)]!) : { ok: false, why: '' };
          },
          () => E.changeRoom(b, room.id, room.kind === 'hall' ? { seating: room.seating === 'rows' ? 'open' : 'rows' } : { label: 'Renamed' }),
        ];
        const r = edits[rnd(edits.length)]!();
        if (!r.ok) continue;
        applied++;
        b = r.blueprint;
        legal(b);
      }
      expect(applied).toBeGreaterThan(40);
    }
  }, 60_000);

  it('moves a room with everything in it, and clicks it onto its neighbour', () => {
    const b = start('meetup');
    const pod = b.rooms.find((r) => r.label === 'Pod two')!;
    const inside = E.itemsIn(b, pod);
    expect(inside.length).toBeGreaterThan(0);
    // Dropped a metre short of the bar's far wall: it closes the gap.
    expect(E.dragRoom(b, pod, 22, 45)).toEqual({ x: 23, z: 45 });
    const moved = must(E.moveRoom(b, pod.id, 23, 45)).blueprint;
    expect(E.itemsIn(moved, E.roomOf(moved, pod.id)!)).toHaveLength(inside.length);
    expect(E.moveRoom(b, pod.id, 30, 42)).toEqual({ ok: false, why: 'Rooms can’t overlap.' });
  });

  it('stops a wall at the smallest size and at the room next door', () => {
    const b = start('blank');
    const [hall, lobby] = b.rooms as [E2, E2];
    type E2 = Blueprint['rooms'][number];
    expect(E.pullWall(b, lobby, 'maxZ', 0)).toMatchObject({ d: 5 });
    expect(E.pullWall(b, lobby, 'minZ', 20)).toMatchObject({ z: 40 });
    expect(E.pullWall(b, hall, 'minX', -50)).toMatchObject({ x: 8, w: 40 });
    expect(E.removeRoom(b, hall.id).ok).toBe(false);
  });

  it('says why when something can’t go in', () => {
    let b = must(E.addItem(start('expo'), 'mascot', { x: 41, z: 48 })).blueprint;
    expect(E.addItem(b, 'mascot', { x: 41, z: 48 })).toEqual({ ok: false, why: 'There’s only one of those per venue.' });
    b = start('blank');
    expect(E.addItem(b, 'boothL', { x: 40, z: 26 }, 1).ok).toBe(false);
  });
});

describe('undo', () => {
  it('goes back and forward, and treats a burst of typing as one step', () => {
    const b = start('blank');
    const name = (n: string) => ({ ...b, name: n });
    let h = startHistory(b);
    h = push(h, name('L'), 'name', 1000);
    h = push(h, name('Lo'), 'name', 1100);
    h = push(h, name('Loft'), 'name', 9000);
    expect(undo(h).now.name).toBe('Lo');
    expect(undo(undo(h)).now.name).toBe('My venue');
    expect(redo(undo(h)).now.name).toBe('Loft');
    expect(push(undo(h), name('X')).future).toEqual([]);
  });
});

describe('links and drafts', () => {
  beforeEach(() => localStorage.clear());
  it('round-trips a venue through a link, without the logo', async () => {
    const b = start('expo');
    b.brand.logo = 'data:image/png;base64,iVBORw0KGgoAAAAN';
    const link = await encodeVenue(b);
    expect(link.length).toBeLessThan(4000);
    const back = await decodeVenue(`#${link}`);
    const { logo: _l, ...brand } = b.brand;
    expect(back).toEqual({ ok: true, blueprint: { ...b, brand } });
  });
  it('shrugs off links that are not venues', async () => {
    expect(await decodeVenue('')).toBeNull();
    expect(await decodeVenue('#pricing')).toBeNull();
    for (const h of ['#v=AAAA', '#j=e30', '#v=' + 'A'.repeat(70_000)]) expect((await decodeVenue(h))?.ok).toBe(false);
  });
  it('keeps several drafts, newest first, and ignores rubbish', () => {
    const b = start('blank');
    for (let i = 0; i < 10; i++) saveDraft({ id: `d${i}`, at: i, blueprint: b });
    saveDraft({ id: 'd5', at: 99, blueprint: { ...b, name: 'Again' } });
    expect(loadDrafts().map((d) => d.id)).toEqual(['d5', 'd9', 'd8', 'd7', 'd6', 'd4', 'd3', 'd2']);
    dropDraft('d5');
    expect(loadDrafts()[0]!.id).toBe('d9');
    localStorage.setItem('mingle.builder.drafts', '[{"id":"x"},null,3]');
    expect(loadDrafts()).toEqual([]);
  });
});
