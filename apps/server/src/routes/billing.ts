import { and, count, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import type Stripe from 'stripe';
import { z } from 'zod';
import { billingEnabled, type Config } from '../config.js';
import type { Db } from '../db/client.js';
import { eventAddons, meetings, organizations, registrations, type Organization, type User } from '../db/schema.js';
import {
  ADDON_IDS,
  ADDONS,
  addonAvailable,
  doorLimit,
  effectivePlan,
  eventEntitlements,
  PLAN_IDS,
  PLANS,
  publicAddon,
  publicPlan,
  type AddonId,
  type PlanId,
} from '../entitlements.js';
import { audit } from '../lib/audit.js';
import { requireOrgRole, requireUser } from '../lib/auth.js';
import { badRequest, forbidden, unavailable } from '../lib/errors.js';
import { effectiveCapacity, entitlementsFor, paidAddons } from '../services/entitlements.js';
import { venueAllowed, venueById } from '../venues.js';
import { loadMeeting } from './meetings.js';

export type Interval = 'month' | 'year';

/** A Stripe price id from settings, if the operator manages plan prices in Stripe. */
export function priceIdFor(config: Config, plan: PlanId, interval: Interval): string | undefined {
  if (plan === 'host') return interval === 'year' ? config.STRIPE_PRICE_HOST_ANNUAL : config.STRIPE_PRICE_HOST;
  if (plan === 'pro') return interval === 'year' ? config.STRIPE_PRICE_PRO_ANNUAL : config.STRIPE_PRICE_PRO;
  return undefined;
}

/**
 * Which plan a subscription is for: the plan we wrote into its metadata at
 * checkout, or a configured price id.
 */
export function planForSubscription(config: Config, sub: { metadata?: Record<string, string> | null; priceId?: string }): PlanId | null {
  const meta = sub.metadata?.plan;
  if (meta === 'host' || meta === 'pro') return meta;
  const p = sub.priceId;
  if (!p) return null;
  if (p === config.STRIPE_PRICE_HOST || p === config.STRIPE_PRICE_HOST_ANNUAL) return 'host';
  if (p === config.STRIPE_PRICE_PRO || p === config.STRIPE_PRICE_PRO_ANNUAL) return 'pro';
  return null;
}

/** The organisation's Stripe customer, created on first purchase. */
async function ensureCustomer(db: Db, stripe: Stripe, org: Organization, user: User): Promise<string> {
  if (org.stripeCustomerId) return org.stripeCustomerId;
  const customer = await stripe.customers.create({ email: user.email, name: org.name, metadata: { orgId: org.id } });
  await db.update(organizations).set({ stripeCustomerId: customer.id }).where(eq(organizations.id, org.id));
  return customer.id;
}

export const billingRoutes: FastifyPluginAsync = async (app) => {
  const { db, config, stripe } = app.deps;

  app.get('/plans', async () => ({
    billingEnabled: billingEnabled(config),
    currency: 'gbp',
    plans: PLAN_IDS.map((id) => publicPlan(PLANS[id])),
    addons: ADDON_IDS.map((id) => publicAddon(ADDONS[id])),
  }));

  function requireStripe() {
    if (!stripe || !billingEnabled(config)) throw unavailable('Payments are not set up on this server yet', 'billing_disabled');
    return stripe;
  }

  app.post<{ Params: { orgId: string } }>('/orgs/:orgId/billing/checkout', async (req) => {
    const user = requireUser(req);
    const { org } = await requireOrgRole(db, user, req.params.orgId, 'admin');
    const body = z.object({ plan: z.enum(['host', 'pro']), interval: z.enum(['month', 'year']).default('month') }).parse(req.body);
    const s = requireStripe();
    if (org.stripeSubscriptionId && org.subscriptionStatus && org.subscriptionStatus !== 'canceled') {
      throw badRequest('This organisation already has a subscription. Use Manage billing to change plans.', 'already_subscribed');
    }
    const customer = await ensureCustomer(db, s, org, user);
    const plan = PLANS[body.plan];
    const priceId = priceIdFor(config, body.plan, body.interval);
    const lineItem: Stripe.Checkout.SessionCreateParams.LineItem = priceId
      ? { price: priceId, quantity: 1 }
      : {
          quantity: 1,
          price_data: {
            currency: 'gbp',
            unit_amount: body.interval === 'year' ? plan.annualPence : plan.monthlyPence,
            recurring: { interval: body.interval },
            product_data: { name: `Mingle ${plan.name}` },
          },
        };
    const session = await s.checkout.sessions.create({
      mode: 'subscription',
      customer,
      client_reference_id: org.id,
      line_items: [lineItem],
      subscription_data: { metadata: { orgId: org.id, plan: body.plan } },
      metadata: { kind: 'plan', orgId: org.id, plan: body.plan },
      allow_promotion_codes: true,
      billing_address_collection: 'auto',
      success_url: `${config.APP_URL}/app/${org.id}/billing?checkout=success`,
      cancel_url: `${config.APP_URL}/app/${org.id}/billing?checkout=cancelled`,
    });
    await audit(db, req, { orgId: org.id, actorId: user.id, action: 'billing.checkout_started', metadata: { plan: body.plan, interval: body.interval } });
    return { url: session.url };
  });

  app.post<{ Params: { orgId: string } }>('/orgs/:orgId/billing/portal', async (req) => {
    const user = requireUser(req);
    const { org } = await requireOrgRole(db, user, req.params.orgId, 'admin');
    const s = requireStripe();
    if (!org.stripeCustomerId) throw badRequest('No billing account yet. Choose a plan first.', 'no_customer');
    const session = await s.billingPortal.sessions.create({
      customer: org.stripeCustomerId,
      return_url: `${config.APP_URL}/app/${org.id}/billing`,
    });
    return { url: session.url };
  });

  // Every unlock this organisation bought, newest first, for the billing page.
  app.get<{ Params: { orgId: string } }>('/orgs/:orgId/billing/purchases', async (req) => {
    const user = requireUser(req);
    const { org } = await requireOrgRole(db, user, req.params.orgId, 'admin');
    const rows = await db
      .select({
        id: eventAddons.id,
        addon: eventAddons.addon,
        quantity: eventAddons.quantity,
        amountPence: eventAddons.amountPence,
        paidAt: eventAddons.paidAt,
        eventTitle: meetings.title,
        eventCode: meetings.code,
      })
      .from(eventAddons)
      .innerJoin(meetings, eq(meetings.id, eventAddons.meetingId))
      .where(and(eq(eventAddons.orgId, org.id), eq(eventAddons.status, 'paid')))
      .orderBy(desc(eventAddons.paidAt))
      .limit(200);
    return {
      purchases: rows.map((r) => ({ ...r, name: (ADDONS as Record<string, { name: string } | undefined>)[r.addon]?.name ?? r.addon })),
    };
  });

  // ----- Per event: what it has, and what can be unlocked -----

  async function organiserAccess(code: string, user: User) {
    const access = await loadMeeting(db, code, user);
    // Unlocks are bought by the organisation, so only its own organisers see them.
    if (access.eventRole !== 'organiser' || !access.role) throw forbidden('Only the organiser can see this');
    return access;
  }

  app.get<{ Params: { code: string } }>('/meetings/:code/entitlements', async (req) => {
    const user = requireUser(req);
    const { meeting, org } = await organiserAccess(req.params.code, user);
    const ent = await entitlementsFor(db, meeting, org);
    const bought = await paidAddons(db, meeting.id);
    const [reg] = await db.select({ n: count() }).from(registrations).where(eq(registrations.meetingId, meeting.id));
    const plan = effectivePlan(org);
    return {
      billingEnabled: billingEnabled(config),
      plan: { id: plan, name: PLANS[plan].name },
      entitlements: ent,
      capacity: effectiveCapacity(meeting, ent),
      doorLimit: doorLimit(ent.limits),
      registrations: reg?.n ?? 0,
      bought: bought.map((b) => ({ ...b, name: (ADDONS as Record<string, { name: string } | undefined>)[b.addon]?.name ?? b.addon })),
      // Pro has everything; a pass makes the event Pro, so only add more delegates on top.
      offers: plan === 'pro' ? [] : ADDON_IDS.map((id) => ADDONS[id]).filter((a) => !(ent.pass && a.grants.pass)).map(publicAddon),
    };
  });

  app.post<{ Params: { code: string } }>('/meetings/:code/addons/checkout', async (req) => {
    const user = requireUser(req);
    const { meeting, org } = await organiserAccess(req.params.code, user);
    const body = z
      .object({
        addon: z.enum(ADDON_IDS),
        quantity: z.coerce.number().int().min(1).max(20).default(1),
        /** Move the event into this venue once the unlock is paid (the "Open a venue now" picker). */
        venueId: z.string().trim().max(40).optional(),
      })
      .parse(req.body ?? {});
    const s = requireStripe();
    const addon = ADDONS[body.addon as AddonId];
    if (!addonAvailable(addon)) throw badRequest(`${addon.name} is coming soon`, 'not_available');
    if (effectivePlan(org) === 'pro') throw badRequest('Your Pro plan already includes everything', 'included');
    if (meeting.status === 'cancelled' || meeting.status === 'ended') throw badRequest('This event has finished', 'event_over');
    const quantity = addon.stackable ? body.quantity : 1;
    const bought = await paidAddons(db, meeting.id);
    if (!addon.stackable && bought.some((b) => b.addon === addon.id)) throw badRequest(`This event already has ${addon.name}`, 'already_bought');
    if (body.venueId !== undefined) {
      const venue = venueById(body.venueId);
      if (!venue) throw badRequest('That venue does not exist', 'unknown_venue');
      const after = eventEntitlements(effectivePlan(org), [...bought, { addon: addon.id, quantity }]);
      if (!venueAllowed(venue, after.features)) throw badRequest(`${addon.name} does not include ${venue.name}`, 'venue_locked');
    }
    const customer = await ensureCustomer(db, s, org, user);
    const metadata: Record<string, string> = { kind: 'event_addon', orgId: org.id, meetingId: meeting.id, addon: addon.id, quantity: String(quantity) };
    if (body.venueId !== undefined) metadata.venueId = body.venueId;
    const session = await s.checkout.sessions.create({
      mode: 'payment',
      customer,
      client_reference_id: org.id,
      line_items: [
        {
          quantity,
          price_data: {
            currency: 'gbp',
            unit_amount: addon.pricePence,
            product_data: { name: `${addon.name}: ${meeting.title}`.slice(0, 250), description: addon.description },
          },
        },
      ],
      metadata,
      payment_intent_data: { metadata },
      allow_promotion_codes: true,
      success_url: `${config.APP_URL}/e/${meeting.code}?unlock=success`,
      cancel_url: `${config.APP_URL}/e/${meeting.code}?unlock=cancelled`,
    });
    await db.insert(eventAddons).values({
      meetingId: meeting.id,
      orgId: org.id,
      addon: addon.id,
      quantity,
      amountPence: addon.pricePence * quantity,
      stripeSessionId: session.id,
      purchasedBy: user.id,
    });
    await audit(db, req, { orgId: org.id, actorId: user.id, action: 'billing.addon_checkout_started', target: meeting.code, metadata: { addon: addon.id, quantity } });
    return { url: session.url };
  });
};

/** Mark an unlock paid when Stripe confirms the checkout. Safe to call twice. */
export async function markAddonPaid(db: Db, session: Pick<Stripe.Checkout.Session, 'id' | 'payment_status' | 'metadata'>) {
  if (session.metadata?.kind !== 'event_addon' || session.payment_status !== 'paid') return null;
  const [row] = await db
    .update(eventAddons)
    .set({ status: 'paid', paidAt: new Date() })
    .where(and(eq(eventAddons.stripeSessionId, session.id), eq(eventAddons.status, 'pending')))
    .returning();
  // The organiser picked a locked venue: now it's paid for, move the event there.
  const venue = venueById(session.metadata.venueId);
  if (row && venue) await db.update(meetings).set({ venueId: venue.id }).where(eq(meetings.id, row.meetingId));
  return row ?? null;
}
