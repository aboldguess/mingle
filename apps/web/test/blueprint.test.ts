import { beforeAll, describe, expect, it } from 'vitest';
import { blocked, buildVenue, groundAt } from '../src/world/venue';
import { type Blueprint, blueprintBooths, compileBlueprint, ITEMS, itemPiece, type ItemType, parseBlueprint, THEME_IDS } from '../src/world/venues/blueprint';
import { cutOff, itemProblem, joinRooms, keepClear, nearestSpot, overlaps, placeRoom, roomRect, settle, spawnOk } from '../src/world/venues/layout';
import { furnish, newId, ROOM_KITS, STARTERS } from '../src/world/venues/starters';

// jsdom has no canvas: a stand-in that accepts every drawing call.
beforeAll(() => {
  const ctx: unknown = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 100 }) : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop() {} }) : () => undefined), set: () => true });
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
});

/** Every spot you can walk to from the entrance, on a quarter-metre grid, using the engine's own collision. */
function walk(b: Blueprint) {
  const v = buildVenue(compileBlueprint(b));
  const step = 0.25;
  const key = (x: number, z: number) => `${Math.round(x / step)},${Math.round(z / step)}`;
  const start: [number, number, number] = [b.spawn.x - 40, b.spawn.z - 40, 0];
  const seen = new Set([key(start[0], start[1])]);
  const zones = new Set<string>();
  const todo = [start];
  let escaped = false;
  while (todo.length) {
    const [x, z, y] = todo.pop()!;
    zones.add(v.zoneAt(x, z, y));
    if (x < v.plan.minX || x > v.plan.maxX || z < v.plan.minZ || z > v.plan.maxZ) {
      escaped = true;
      break;
    }
    for (const [dx, dz] of [[step, 0], [-step, 0], [0, step], [0, -step]] as const) {
      const [nx, nz] = [x + dx, z + dz];
      if (seen.has(key(nx, nz)) || blocked(v.boxes, nx, nz, y, 0.35, 0.62)) continue;
      seen.add(key(nx, nz));
      todo.push([nx, nz, groundAt(v.boxes, nx, nz, y, 0.35, 0.62)]);
    }
  }
  return { v, zones, escaped, seen: (x: number, z: number) => seen.has(key(x, z)) };
}

describe.each(STARTERS.map((s) => [s.id, s] as const))('starter venue: %s', (_id, s) => {
  const b = s.build();
  it('is a valid blueprint and keeps everything where it was drawn', () => {
    const parsed = parseBlueprint(JSON.parse(JSON.stringify(b)));
    expect(parsed).toEqual({ ok: true, blueprint: b });
    expect(settle(b)).toMatchObject({ moved: 0, removed: [] });
  });
  it('lets you walk from the entrance to every room and onto the stage, and never outside', () => {
    expect(cutOff(b)).toEqual([]);
    const w = walk(b);
    expect(w.escaped).toBe(false);
    for (const r of b.rooms) expect([r.label, w.zones.has(r.id)]).toEqual([r.label, true]);
    expect(w.zones.has('stage')).toBe(true);
    // The presenter's and chairpersons' rings can be stood on.
    for (const l of Object.values(w.v.leads)) expect(w.seen(Math.round(l.x * 4) / 4, Math.round(l.z * 4) / 4)).toBe(true);
  });
  it('gives bots somewhere to stand', () => {
    const w = walk(b);
    for (const p of w.v.waypoints) expect([p.x, p.y, blocked(w.v.boxes, p.x, p.y, 0, 0.3, 0.62)]).toEqual([p.x, p.y, false]);
  });
});

describe('every look and every kind of furniture', () => {
  it.each(THEME_IDS)('builds in %s', (theme) => {
    const b = { ...STARTERS[0]!.build(), theme };
    const w = walk(b);
    expect(w.escaped).toBe(false);
    expect(w.zones.size).toBe(b.rooms.length + 1);
    expect(() => buildVenue(compileBlueprint(b, { cutaway: true }))).not.toThrow();
  });

  it('keeps each item inside its own footprint, whichever way it faces', () => {
    const b = STARTERS[4]!.build();
    for (const type of Object.keys(ITEMS) as ItemType[]) {
      for (const rot of [0, 1, 2, 3] as const) {
        const item = { id: 'i9', type, x: 40, z: 40, rot };
        const { props, booth } = itemPiece(item, b);
        expect(props.length + (booth ? 1 : 0)).toBeGreaterThan(0);
        const s = ITEMS[type];
        const [hw, hd] = rot % 2 ? [s.d / 2, s.w / 2] : [s.w / 2, s.d / 2];
        for (const p of props) {
          const r = 'rect' in p ? p.rect : 'x' in p ? { minX: p.x, maxX: p.x, minZ: p.z, maxZ: p.z } : null;
          if (!r) continue;
          expect([type, rot, r.minX >= -hw - 0.05 && r.maxX <= hw + 0.05 && r.minZ >= -hd - 0.05 && r.maxZ <= hd + 0.05]).toEqual([type, rot, true]);
        }
      }
    }
  });
});

describe('rooms', () => {
  const base = STARTERS[4]!.build();
  it('drops every room kit against the building, furnished and with a way in', () => {
    let b = base;
    for (const kit of [...ROOM_KITS, ...ROOM_KITS]) {
      const at = placeRoom(b, kit.w, kit.d, { x: 40, z: 45 });
      expect(at).toBeTruthy();
      const room = { id: newId('r', b), kind: kit.kind, label: kit.label, ...at!, w: kit.w, d: kit.d };
      b = { ...b, rooms: [...b.rooms, room] };
      const items = furnish(b, room, kit.style);
      if (kit.style !== 'none') expect([kit.id, items.length > 0]).toEqual([kit.id, true]);
      b = settle({ ...b, items: [...b.items, ...items] }).blueprint;
    }
    expect(parseBlueprint(b).ok).toBe(true);
    b.rooms.forEach((r, i) => b.rooms.slice(i + 1).forEach((o) => expect(overlaps(roomRect(r), roomRect(o))).toBe(false)));
    expect(walk(b).escaped).toBe(false);
  });

  it('gives a private room one door, and always a wall for its whiteboard', () => {
    const b = STARTERS[0]!.build();
    const { joins, boards } = joinRooms(b);
    for (const r of b.rooms.filter((x) => x.kind === 'private')) {
      const mine = joins.filter((j) => j.gap && (j.a.id === r.id || j.b.id === r.id));
      expect(mine).toHaveLength(1);
      expect(boards[r.id]).toBeTruthy();
    }
    // Boxed in on all four sides with every door asked for: one side still stays solid.
    const box = { ...base, rooms: [base.rooms[0]!, { id: 'rp', kind: 'private' as const, label: 'P', x: 36, z: 50, w: 6, d: 6 }, ...([[32, 44, 16, 6], [28, 50, 8, 6], [42, 50, 8, 6], [32, 56, 16, 6]] as const).map(([x, z, w, d], i) => ({ id: `rn${i}`, kind: 'social' as const, label: 'N', x, z, w, d }))], items: [] };
    const links = Object.fromEntries([0, 1, 2, 3].map((i) => [`rn${i}|rp`, 'door' as const]));
    const res = joinRooms({ ...box, links });
    expect(res.joins.filter((j) => j.gap && (j.a.id === 'rp' || j.b.id === 'rp'))).toHaveLength(3);
  });

  it('never puts a doorway behind the stage, and says when a room is cut off', () => {
    const behind = { ...base, rooms: [...base.rooms, { id: 'rb', kind: 'social' as const, label: 'Backstage', x: 32, z: 16, w: 16, d: 8 }] };
    expect(joinRooms(behind).joins.find((j) => j.key.includes('rb'))!.gap).toBeNull();
    expect(cutOff(behind).map((r) => r.id)).toEqual(['rb']);
  });

  it('shuffles furniture out of the way, and reports what cannot fit', () => {
    const lobby = base.rooms[1]!;
    const items = [{ id: 'i1', type: 'highTable' as const, x: 40, z: 40.75, rot: 0 as const }, { id: 'i2', type: 'boothL' as const, x: 60, z: 60, rot: 0 as const }];
    const s = settle({ ...base, items });
    expect(s.moved).toBe(1);
    expect(s.removed.map((i) => i.id)).toEqual(['i2']);
    const [kept] = s.blueprint.items;
    expect(itemProblem(s.blueprint, kept!)).toBeNull();
    expect(kept!.z).toBeGreaterThan(lobby.z);
    // The entrance finds a new home when its room goes.
    const gone = settle({ ...base, rooms: [base.rooms[0]!], items: [] }).blueprint;
    expect(spawnOk(gone, gone.spawn)).toBe(true);
  });

  it('finds the nearest free spot for a new item', () => {
    const spot = nearestSpot(base, { id: 'i1', type: 'couch', x: 40, z: 40, rot: 0 }, 6);
    expect(spot && itemProblem(base, spot, keepClear(base))).toBeNull();
  });
});

describe('checking blueprints', () => {
  const good = () => JSON.parse(JSON.stringify(STARTERS[1]!.build()));
  const bad = (change: (b: any) => void) => {
    const b = good();
    change(b);
    const r = parseBlueprint(b);
    return r.ok ? null : r.error;
  };
  it('refuses what could not be built', () => {
    expect(bad((b) => (b.v = 2))).toMatch(/newer/);
    expect(bad((b) => (b.rooms = b.rooms.slice(1)))).toMatch(/stage hall/);
    expect(bad((b) => b.rooms.push({ ...b.rooms[1], id: 'r99' }))).toMatch(/overlap/);
    expect(bad((b) => (b.rooms[1].id = b.rooms[0].id))).toMatch(/share an id/);
    expect(bad((b) => (b.rooms[0].x = NaN))).toMatch(/number/);
    expect(bad((b) => (b.rooms[0].w = 1e9))).toMatch(/outside/);
    expect(bad((b) => (b.items[0].type = 'constructor'))).toMatch(/know/);
    expect(bad((b) => (b.items = Array.from({ length: 241 }, () => b.items[0])))).toMatch(/up to 240/);
    expect(bad((b) => (b.brand.logo = 'data:image/svg+xml;base64,PHN2Zz4='))).toMatch(/PNG/);
    expect(bad((b) => (b.brand.logo = 'https://example.com/x.png'))).toMatch(/PNG/);
    expect(bad((b) => (b.theme = '__proto__'))).toMatch(/look/);
    for (const x of [null, 1, 'x', [], {}]) expect(parseBlueprint(x).ok).toBe(false);
  });
  it('cleans what it keeps: unknown fields, hidden characters, stray doorways', () => {
    const b = good();
    b.evil = true;
    b.rooms[0].evil = true;
    b.name = '  Big\u202e  day\n ';
    b.links = { 'r1|r77': 'door', 'r1|r2': 'open' };
    const r = parseBlueprint(b);
    if (!r.ok) throw new Error(r.error);
    expect(JSON.stringify(r.blueprint)).not.toContain('evil');
    expect(r.blueprint.name).toBe('Big day');
    expect(r.blueprint.links).toEqual({ 'r1|r2': 'open' });
    expect(blueprintBooths(r.blueprint).length).toBe(12);
  });
});
