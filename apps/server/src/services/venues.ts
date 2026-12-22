import { and, eq, isNull } from 'drizzle-orm';
import { type Blueprint, blueprintBooths, isCustomVenueId } from '../blueprint.js';
import type { Db } from '../db/client.js';
import { eventAddons, eventVenues, meetings, venues, type Meeting, type Organization, type VenueRow } from '../db/schema.js';
import { effectivePlan, eventEntitlements } from '../entitlements.js';
import { venueById } from '../venues.js';

/**
 * Venues made in the venue builder, as events see them. An event points at one
 * with venue_id 'v_<uuid>'. When it goes live its layout is copied, so saving
 * a change mid-event never leaves people in two different buildings.
 */

type Read = Pick<Db, 'select'>;
type EventVenue = Pick<Meeting, 'id' | 'venueId' | 'status'>;

/** One of an organisation's own venues, by the id events store ('v_<uuid>'). */
export async function findVenue(db: Read, orgId: string, venueId: string): Promise<VenueRow | null> {
  if (!isCustomVenueId(venueId)) return null;
  const [row] = await db
    .select()
    .from(venues)
    .where(and(eq(venues.id, venueId.slice(2)), eq(venues.orgId, orgId), isNull(venues.archivedAt)));
  return row ?? null;
}

/** The layout an event is held in, or null for a venue from the catalogue. */
export async function eventBlueprint(db: Read, m: EventVenue): Promise<Blueprint | null> {
  if (!isCustomVenueId(m.venueId)) return null;
  if (m.status === 'live') {
    const [kept] = await db.select().from(eventVenues).where(and(eq(eventVenues.meetingId, m.id), eq(eventVenues.venueId, m.venueId)));
    if (kept) return kept.blueprint;
  }
  // Deleted venues still count: the event was promised one.
  const [row] = await db.select({ blueprint: venues.blueprint }).from(venues).where(eq(venues.id, m.venueId.slice(2)));
  return row?.blueprint ?? null;
}

/** Fix the layout of an event that is going live, or that changed venue while live. */
export async function keepLayout(db: Pick<Db, 'select' | 'insert'>, m: Pick<Meeting, 'id' | 'venueId'>): Promise<void> {
  const blueprint = await eventBlueprint(db, { ...m, status: 'scheduled' });
  if (!blueprint) return;
  await db.insert(eventVenues).values({ meetingId: m.id, venueId: m.venueId, blueprint }).onConflictDoUpdate({ target: eventVenues.meetingId, set: { venueId: m.venueId, blueprint } });
}

export async function eventVenueInfo(db: Read, m: EventVenue): Promise<{ name: string; booths: Array<{ id: string; size: 'S' | 'M' | 'L' }> } | undefined> {
  const blueprint = await eventBlueprint(db, m);
  return blueprint ? { name: blueprint.name, booths: blueprintBooths(blueprint) } : venueById(m.venueId);
}

export async function eventBooths(db: Read, m: EventVenue) {
  return (await eventVenueInfo(db, m))?.booths ?? [];
}

/** Whether an organisation can save venues: it is on Pro, or it bought an Event Pass for an event still to finish. */
export async function canSaveVenues(db: Read, org: Pick<Organization, 'id' | 'plan' | 'subscriptionStatus'>): Promise<boolean> {
  const plan = effectivePlan(org);
  if (eventEntitlements(plan).features.includes('venueBuilder')) return true;
  const bought = await db
    .select({ addon: eventAddons.addon, quantity: eventAddons.quantity, status: meetings.status })
    .from(eventAddons)
    .innerJoin(meetings, eq(meetings.id, eventAddons.meetingId))
    .where(and(eq(eventAddons.orgId, org.id), eq(eventAddons.status, 'paid')));
  return bought.some((b) => (b.status === 'scheduled' || b.status === 'live') && eventEntitlements(plan, [b]).features.includes('venueBuilder'));
}
