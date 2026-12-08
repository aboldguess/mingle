import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../src/db/client.js';
import { organizations } from '../src/db/schema.js';
import { VENUES } from '../src/venues.js';
import { createTestApp, signUp, type TestCtx } from './helpers.js';

let ctx: TestCtx;
const { db, pool } = createDb(process.env.DATABASE_URL!);
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
  await pool.end();
});

describe('venue catalogue', () => {
  it('matches the venues the web app can build', async () => {
    // The web app's venue data, loaded at run time so the server's type check stays inside its own package.
    const webPath = new URL('../../web/src/world/venues/index.ts', import.meta.url).href;
    const { VENUES: WEB_VENUES } = (await import(webPath)) as { VENUES: Array<{ id: string; name: string; tier: string; delegates: unknown; booths?: Array<{ id: string; size: string }> }> };
    expect(VENUES.map((v) => ({ id: v.id, name: v.name, tier: v.tier, delegates: v.delegates, booths: v.booths }))).toEqual(
      WEB_VENUES.map((v) => ({ id: v.id, name: v.name, tier: v.tier, delegates: v.delegates, booths: (v.booths ?? []).map((b) => ({ id: b.id, size: b.size })) })),
    );
  });
});

describe('picking a venue', () => {
  it('gives every event The Atrium and keeps standard venues for Host and up', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const plain = await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Default venue' });
    expect(plain.data.meeting.venueId).toBe('atrium');

    const locked = await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Bunker on Free', venueId: 'bunker' });
    expect(locked.statusCode).toBe(403);
    expect(locked.data.error.code).toBe('venue_locked');
    expect((await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Nowhere', venueId: 'moon' })).data.error.code).toBe('unknown_venue');

    await db.update(organizations).set({ plan: 'host', subscriptionStatus: 'active' }).where(eq(organizations.id, orgId));
    const bunker = await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Bunker on Host', venueId: 'bunker' });
    expect(bunker.statusCode).toBe(201);
    const code = bunker.data.meeting.code;
    const joined = await client.post(`/api/meetings/${code}/join`);
    expect(joined.data.venueId).toBe('bunker');
    expect((await client.patch(`/api/meetings/${code}`, { venueId: 'rooftop' })).data.meeting.venueId).toBe('rooftop');

    // A lapsed plan never takes a venue away from an event that already has it.
    await db.update(organizations).set({ plan: 'free', subscriptionStatus: null }).where(eq(organizations.id, orgId));
    expect((await client.patch(`/api/meetings/${code}`, { title: 'Renamed', venueId: 'rooftop' })).statusCode).toBe(200);
    expect((await client.patch(`/api/meetings/${code}`, { venueId: 'bunker' })).statusCode).toBe(403);
    expect((await client.post(`/api/meetings/${code}/join`)).data.venueId).toBe('rooftop');
  });

  it('keeps the organiser’s interest tags for matchmaking', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const res = await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Tags', interestTags: ['Climate tech', ' climate  TECH', 'Rust'] });
    expect(res.data.meeting.interestTags).toEqual(['Climate tech', 'Rust']);
    expect((await client.post(`/api/meetings/${res.data.meeting.code}/join`)).data.interestTags).toEqual(['Climate tech', 'Rust']);
    expect((await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Too many', interestTags: Array.from({ length: 21 }, (_, i) => `t${i}`) })).statusCode).toBe(400);
  });
});
