/**
 * Calling people to a meeting: the organiser (or a speaker) picks a room, and
 * after a countdown everyone is moved onto a seat there. The caller works out
 * who sits where, so two people never land on the same chair; everyone else
 * just goes where they're told (or declines).
 */
import type { LeadSpot, Seat } from './venue';

/** Countdown choices, in seconds. */
export const CALL_SECONDS = [5, 10, 20, 30, 60] as const;
export const DEFAULT_CALL_SECONDS = 10;
const KEY = 'mingle.callSeconds';

export function loadCallSeconds(): number {
  try {
    const n = Number(localStorage.getItem(KEY));
    return (CALL_SECONDS as readonly number[]).includes(n) ? n : DEFAULT_CALL_SECONDS;
  } catch {
    return DEFAULT_CALL_SECONDS;
  }
}

export function saveCallSeconds(n: number) {
  try {
    localStorage.setItem(KEY, String(n));
  } catch {
    /* storage can be blocked */
  }
}

/** Clamp a countdown from the network to something sane. */
export function cleanCallSeconds(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(0, Math.min(120, Math.round(n))) : DEFAULT_CALL_SECONDS;
}

export interface Attendee {
  id: string;
  x: number;
  z: number;
  /** The seat they're sitting on, if any. */
  seat: number | null;
}

/** The seats in a room, front first (closest to where the chairperson stands). */
export function roomSeats(seats: readonly Seat[], room: string, lead: LeadSpot | undefined): number[] {
  const idx = seats.map((s, i) => ({ s, i })).filter(({ s }) => s.room === room);
  if (lead) idx.sort((a, b) => Math.hypot(a.s.x - lead.x, a.s.z - lead.z) - Math.hypot(b.s.x - lead.x, b.s.z - lead.z));
  return idx.map(({ i }) => i);
}

/**
 * Who sits where. People already sitting in the room keep their seat; the
 * rest fill the free seats front first, nearest people first. Anyone left
 * over when the chairs run out gets no seat (they're moved to the room and stand).
 */
export function assignSeats(seats: readonly Seat[], room: string, lead: LeadSpot | undefined, people: readonly Attendee[]): Record<string, number | null> {
  const order = roomSeats(seats, room, lead);
  const inRoom = new Set(order);
  const out: Record<string, number | null> = {};
  const used = new Set<number>();
  for (const p of people) {
    if (p.seat !== null && inRoom.has(p.seat) && !used.has(p.seat)) {
      out[p.id] = p.seat;
      used.add(p.seat);
    }
  }
  const target = lead ?? (order.length ? seats[order[0]!]! : { x: 0, z: 0 });
  const rest = people.filter((p) => !(p.id in out)).sort((a, b) => Math.hypot(a.x - target.x, a.z - target.z) - Math.hypot(b.x - target.x, b.z - target.z));
  let k = 0;
  for (const p of rest) {
    while (k < order.length && used.has(order[k]!)) k++;
    const seat = order[k];
    if (seat === undefined) out[p.id] = null;
    else {
      out[p.id] = seat;
      used.add(seat);
    }
  }
  return out;
}

/** Rooms people can be called to, in a sensible order: the main hall first, then the rest by size. */
export function callableRooms(venue: { leads: Record<string, LeadSpot>; seats: readonly Seat[]; labelOf(z: string): string; stage: { hall: string } }) {
  return Object.keys(venue.leads)
    .map((id) => ({ id, label: venue.labelOf(id).replace(' · private', ''), seats: venue.seats.filter((s) => s.room === id).length }))
    .sort((a, b) => Number(b.id === venue.stage.hall) - Number(a.id === venue.stage.hall) || b.seats - a.seats);
}
