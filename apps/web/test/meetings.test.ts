import { describe, expect, it } from 'vitest';
import { assignSeats, cleanCallSeconds, roomSeats } from '../src/world/meetings';
import type { Seat } from '../src/world/venue';

const seat = (x: number, z: number, room = 'board'): Seat => ({ x, z, yaw: 0, top: 0.47, room });
// Four chairs in the boardroom (front to back from the chairperson at z 0) and one outside.
const SEATS = [seat(0, 4), seat(0, 1), seat(0, 3), seat(0, 2), seat(9, 9, 'lobby')];
const LEAD = { x: 0, z: 0, yaw: 0 };

describe('calling a meeting', () => {
  it('orders a room’s seats front first', () => {
    expect(roomSeats(SEATS, 'board', LEAD)).toEqual([1, 3, 2, 0]);
  });

  it('gives everyone a different seat, nearest people to the front', () => {
    const out = assignSeats(SEATS, 'board', LEAD, [
      { id: 'far', x: 0, z: 30, seat: null },
      { id: 'near', x: 0, z: 6, seat: null },
    ]);
    expect(out).toEqual({ near: 1, far: 3 });
  });

  it('lets people already sitting in the room keep their seat', () => {
    const out = assignSeats(SEATS, 'board', LEAD, [
      { id: 'a', x: 0, z: 6, seat: null },
      { id: 'sat', x: 0, z: 1, seat: 1 },
      { id: 'lobby', x: 9, z: 9, seat: 4 },
    ]);
    expect(out.sat).toBe(1);
    expect(out.a).toBe(3);
    expect(out.lobby).toBe(2); // sitting outside the room doesn't count
  });

  it('leaves people standing when the chairs run out', () => {
    const people = Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, x: 0, z: 10 + i, seat: null }));
    const out = assignSeats(SEATS, 'board', LEAD, people);
    expect(Object.values(out).filter((s) => s !== null).sort()).toEqual([0, 1, 2, 3]);
    expect(out.p4).toBeNull();
    expect(out.p5).toBeNull();
  });

  it('keeps countdowns from the network sane', () => {
    expect(cleanCallSeconds(10)).toBe(10);
    expect(cleanCallSeconds(-5)).toBe(0);
    expect(cleanCallSeconds(1e9)).toBe(120);
    expect(cleanCallSeconds('soon')).toBe(10);
  });
});
