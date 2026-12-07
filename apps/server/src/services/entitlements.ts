import { and, eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { eventAddons, type Meeting, type Organization } from '../db/schema.js';
import { effectivePlan, eventEntitlements, type EventEntitlements } from '../entitlements.js';

/** Unlocks paid for an event. */
export async function paidAddons(db: Db, meetingId: string) {
  return db
    .select({ addon: eventAddons.addon, quantity: eventAddons.quantity, paidAt: eventAddons.paidAt, amountPence: eventAddons.amountPence })
    .from(eventAddons)
    .where(and(eq(eventAddons.meetingId, meetingId), eq(eventAddons.status, 'paid')));
}

/** What this event gets: the organisation's plan plus unlocks bought for it. */
export async function entitlementsFor(db: Db, meeting: Pick<Meeting, 'id'>, org: Pick<Organization, 'plan' | 'subscriptionStatus'>): Promise<EventEntitlements> {
  return eventEntitlements(effectivePlan(org), await paidAddons(db, meeting.id));
}

/**
 * The delegate limit people see for an event: the smaller of the organiser's
 * own "places" setting and what the plan allows. null = no limit.
 */
export function effectiveCapacity(meeting: Pick<Meeting, 'capacity'>, ent: EventEntitlements): number | null {
  const plan = ent.limits.delegatesPerEvent;
  if (meeting.capacity === null) return plan;
  return plan === null ? meeting.capacity : Math.min(meeting.capacity, plan);
}
