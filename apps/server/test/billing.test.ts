import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDb } from '../src/db/client.js';
import { organizations } from '../src/db/schema.js';
import { type Client, createTestApp, signUp, type TestCtx } from './helpers.js';

let ctx: TestCtx;
const { db, pool } = createDb(process.env.DATABASE_URL!);
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
  await pool.end();
});

function signedWebhook(event: object) {
  const payload = JSON.stringify(event);
  const header = ctx.stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test' });
  return ctx.app.inject({
    method: 'POST',
    url: '/api/webhooks/stripe',
    headers: { 'content-type': 'application/json', 'stripe-signature': header },
    payload,
  });
}

function subscriptionEvent(id: string, type: string, orgId: string, status: string, plan: string) {
  return {
    id,
    object: 'event',
    type,
    data: {
      object: {
        id: 'sub_123',
        object: 'subscription',
        customer: `cus_${orgId.slice(0, 8)}`,
        status,
        metadata: { orgId, plan },
        items: { data: [{ price: { id: `price_${plan}` }, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] },
      },
    },
  };
}

describe('billing', () => {
  it('lists plans publicly', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/plans' });
    const body = res.json();
    expect(body.plans.map((p: { id: string }) => p.id)).toEqual(['free', 'host', 'pro']);
    expect(body.plans.map((p: { monthlyPence: number }) => p.monthlyPence)).toEqual([0, 1900, 5900]);
    expect(body.addons.find((a: { id: string }) => a.id === 'pass_200')).toMatchObject({ pricePence: 2900, available: true });
    // The debrief pack is built, so it can be bought.
    expect(body.addons.find((a: { id: string }) => a.id === 'debrief')).toMatchObject({ available: true });
  });

  it('creates a Stripe checkout session for admins', async () => {
    const { client, orgId } = await signUp(ctx.app);
    vi.spyOn(ctx.stripe.customers, 'create').mockResolvedValue({ id: 'cus_new' } as never);
    const createSession = vi.spyOn(ctx.stripe.checkout.sessions, 'create').mockResolvedValue({ url: 'https://checkout.stripe.test/x' } as never);
    const res = await client.post(`/api/orgs/${orgId}/billing/checkout`, { plan: 'host' });
    expect(res.statusCode).toBe(200);
    expect(res.data.url).toBe('https://checkout.stripe.test/x');
    const args = createSession.mock.calls[0]![0]!;
    // No Stripe price ids configured: the price comes from entitlements.ts.
    expect(args).toMatchObject({
      mode: 'subscription',
      customer: 'cus_new',
      client_reference_id: orgId,
      line_items: [{ quantity: 1, price_data: { currency: 'gbp', unit_amount: 1900, recurring: { interval: 'month' } } }],
      subscription_data: { metadata: { orgId, plan: 'host' } },
    });
    const [org] = await db.select().from(organizations).where(eq(organizations.id, orgId));
    expect(org!.stripeCustomerId).toBe('cus_new');
  });

  it('rejects webhooks with a bad signature', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/webhooks/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=bad' },
      payload: '{}',
    });
    expect(res.statusCode).toBe(400);
  });

  it('upgrades and downgrades the org from subscription webhooks, idempotently', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const upgrade = subscriptionEvent(`evt_${orgId}_1`, 'customer.subscription.created', orgId, 'active', 'pro');
    expect((await signedWebhook(upgrade)).statusCode).toBe(200);
    const dup = await signedWebhook(upgrade);
    expect(dup.json().duplicate).toBe(true);

    let info = await client.get(`/api/orgs/${orgId}`);
    expect(info.data.org.effectivePlan).toBe('pro');
    expect(info.data.limits.delegatesPerEvent).toBeNull();

    // A failed payment that ends in cancellation drops the org back to free.
    await signedWebhook(subscriptionEvent(`evt_${orgId}_2`, 'customer.subscription.deleted', orgId, 'canceled', 'pro'));
    info = await client.get(`/api/orgs/${orgId}`);
    expect(info.data.org.effectivePlan).toBe('free');
  });

  it('treats unpaid subscriptions as free', async () => {
    const { client, orgId } = await signUp(ctx.app);
    await signedWebhook(subscriptionEvent(`evt_${orgId}_3`, 'customer.subscription.updated', orgId, 'unpaid', 'pro'));
    const info = await client.get(`/api/orgs/${orgId}`);
    expect(info.data.org.plan).toBe('pro');
    expect(info.data.org.effectivePlan).toBe('free');
  });
});

describe('event unlocks', () => {
  async function eventFor(client: Client, orgId: string) {
    const res = await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Big night' });
    return res.data.meeting as { code: string; id: string };
  }

  it('shows the organiser what the event has and what can be unlocked', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const m = await eventFor(client, orgId);
    const res = await client.get(`/api/meetings/${m.code}/entitlements`);
    expect(res.statusCode).toBe(200);
    expect(res.data).toMatchObject({ plan: { id: 'free' }, capacity: 50, doorLimit: 55, registrations: 0, bought: [] });
    expect(res.data.offers.map((o: { id: string }) => o.id)).toContain('delegates_50');
    // Attendees and guests never see this.
    const other = await signUp(ctx.app);
    expect((await other.client.get(`/api/meetings/${m.code}/entitlements`)).statusCode).toBe(403);
  });

  it('sells an unlock through Stripe Checkout and applies it once paid', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const m = await eventFor(client, orgId);
    vi.spyOn(ctx.stripe.customers, 'create').mockResolvedValue({ id: `cus_${orgId.slice(0, 6)}` } as never);
    const createSession = vi
      .spyOn(ctx.stripe.checkout.sessions, 'create')
      .mockResolvedValue({ id: `cs_${orgId}`, url: 'https://checkout.stripe.test/addon' } as never);
    const res = await client.post(`/api/meetings/${m.code}/addons/checkout`, { addon: 'delegates_50', quantity: 2 });
    expect(res.statusCode).toBe(200);
    expect(res.data.url).toBe('https://checkout.stripe.test/addon');
    const args = createSession.mock.calls.at(-1)![0]!;
    expect(args).toMatchObject({
      mode: 'payment',
      line_items: [{ quantity: 2, price_data: { currency: 'gbp', unit_amount: 900 } }],
      metadata: { kind: 'event_addon', meetingId: m.id, addon: 'delegates_50', quantity: '2' },
    });

    // Not applied until Stripe says it was paid.
    expect((await client.get(`/api/meetings/${m.code}/entitlements`)).data.capacity).toBe(50);
    const paid = {
      id: `evt_addon_${orgId}`,
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: { id: `cs_${orgId}`, object: 'checkout.session', mode: 'payment', payment_status: 'paid', metadata: args.metadata } },
    };
    expect((await signedWebhook(paid)).statusCode).toBe(200);
    const after = await client.get(`/api/meetings/${m.code}/entitlements`);
    expect(after.data.capacity).toBe(150);
    expect(after.data.bought).toMatchObject([{ addon: 'delegates_50', quantity: 2 }]);
    const purchases = await client.get(`/api/orgs/${orgId}/billing/purchases`);
    expect(purchases.data.purchases).toMatchObject([{ addon: 'delegates_50', amountPence: 1800, eventCode: m.code }]);
  });

  it('opens a locked venue once its unlock is paid (the "Open a venue now" picker)', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const m = await eventFor(client, orgId);
    vi.spyOn(ctx.stripe.customers, 'create').mockResolvedValue({ id: `cus_${orgId.slice(0, 6)}` } as never);
    const createSession = vi
      .spyOn(ctx.stripe.checkout.sessions, 'create')
      .mockResolvedValue({ id: `cs_venue_${orgId}`, url: 'https://checkout.stripe.test/venue' } as never);
    // Only an unlock that includes the venue can carry it, and only a real venue.
    expect((await client.post(`/api/meetings/${m.code}/addons/checkout`, { addon: 'debrief', venueId: 'arcade' })).data.error.code).toBe('venue_locked');
    expect((await client.post(`/api/meetings/${m.code}/addons/checkout`, { addon: 'premium_venue', venueId: 'moon' })).data.error.code).toBe('unknown_venue');

    const res = await client.post(`/api/meetings/${m.code}/addons/checkout`, { addon: 'premium_venue', venueId: 'arcade' });
    expect(res.statusCode).toBe(200);
    const args = createSession.mock.calls.at(-1)![0]!;
    expect(args.metadata).toMatchObject({ kind: 'event_addon', addon: 'premium_venue', venueId: 'arcade' });

    // Still in The Atrium until Stripe says it was paid.
    expect((await client.get(`/api/meetings/${m.code}`)).data.meeting.venueId).toBe('atrium');
    const paid = {
      id: `evt_venue_${orgId}`,
      object: 'event',
      type: 'checkout.session.completed',
      data: { object: { id: `cs_venue_${orgId}`, object: 'checkout.session', mode: 'payment', payment_status: 'paid', metadata: args.metadata } },
    };
    expect((await signedWebhook(paid)).statusCode).toBe(200);
    expect((await client.get(`/api/meetings/${m.code}`)).data.meeting.venueId).toBe('arcade');
  });

  it("caps public registration at the plan's delegate limit", async () => {
    const { client, orgId } = await signUp(ctx.app);
    const res = await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Huge', capacity: 500 });
    const page = await client.get(`/api/events/${res.data.meeting.code}`);
    expect(page.data.event).toMatchObject({ capacity: 50, spotsLeft: 50 });
  });

  it('refuses unlocks already included in the plan', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const m = await eventFor(client, orgId);
    await db.update(organizations).set({ plan: 'pro', subscriptionStatus: 'active' }).where(eq(organizations.id, orgId));
    const pro = await client.post(`/api/meetings/${m.code}/addons/checkout`, { addon: 'pass_200' });
    expect(pro.data.error.code).toBe('included');
  });
});
