import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Blueprint } from '../src/blueprint.js';
import { createDb } from '../src/db/client.js';
import { eventAddons, meetings, organizations } from '../src/db/schema.js';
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

const plan = (orgId: string, p: string | null) => db.update(organizations).set({ plan: p ?? 'free', subscriptionStatus: p ? 'active' : null }).where(eq(organizations.id, orgId));
const blueprint = (change: Partial<Blueprint> = {}): Blueprint => ({
  v: 1,
  name: 'The Loft',
  theme: 'daylight',
  brand: { name: 'Acme', line: 'Hello', color: '#112233', logo: 'data:image/png;base64,iVBORw0KGgoAAAAN' },
  rooms: [
    { id: 'r1', kind: 'hall', label: 'Hall', x: 32, z: 20, w: 16, d: 16, seating: 'rows' },
    { id: 'r2', kind: 'expo', label: 'Expo', x: 32, z: 36, w: 16, d: 12 },
  ],
  items: [{ id: 'i1', type: 'boothM', x: 35, z: 44, rot: 0 }],
  links: {},
  spawn: { x: 40, z: 45, rot: 2 },
  ...change,
});

describe('saving venues', () => {
  it('needs Pro, keeps versions, and stays inside the organisation', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const url = `/api/orgs/${orgId}/venues`;
    expect((await client.get(url)).data).toEqual({ venues: [], canSave: false, limit: 50 });
    for (const p of [null, 'host']) {
      await plan(orgId, p);
      const no = await client.post(url, { blueprint: blueprint() });
      expect([no.statusCode, no.data.error.code]).toEqual([403, 'plan_feature']);
    }
    await plan(orgId, 'pro');
    const made = await client.post(url, { blueprint: { ...blueprint(), extra: 'dropped' } });
    expect(made.statusCode).toBe(201);
    expect(made.data.venue).toMatchObject({ name: 'The Loft', version: 1, blueprint: blueprint() });
    const id = made.data.venue.id as string;

    // The list is light: no logos.
    const list = await client.get(url);
    expect(list.data.canSave).toBe(true);
    expect(list.data.venues[0].blueprint.brand).toEqual({ name: 'Acme', line: 'Hello', color: '#112233' });

    // Two tabs: the second save is told, not lost.
    expect((await client.req('PUT', `${url}/${id}`, { version: 1, blueprint: blueprint({ name: 'Tab one' }) })).data.venue).toMatchObject({ name: 'Tab one', version: 2 });
    const late = await client.req('PUT', `${url}/${id}`, { version: 1, blueprint: blueprint({ name: 'Tab two' }) });
    expect([late.statusCode, late.data.error.code]).toEqual([409, 'venue_changed']);
    expect((await client.get(`${url}/${id}`)).data.venue.name).toBe('Tab one');

    // Bad layouts are refused with a reason, and rude words are masked.
    const bad = await client.post(url, { blueprint: blueprint({ rooms: [] }) });
    expect([bad.statusCode, bad.data.error.code]).toEqual([400, 'bad_blueprint']);
    expect((await client.post(url, { blueprint: blueprint({ items: [{ id: 'i1', type: 'neon', x: 40, z: 40, rot: 0, text: 'holy shit' }] }) })).data.venue.blueprint.items[0].text).toBe('holy s***');

    const other = await signUp(ctx.app);
    await plan(other.orgId, 'pro');
    expect((await other.client.get(`${url}/${id}`)).statusCode).toBe(404);
    expect((await other.client.get(`/api/orgs/${other.orgId}/venues/${id}`)).statusCode).toBe(404);
    expect((await other.client.req('PUT', `/api/orgs/${other.orgId}/venues/${id}`, { version: 2, blueprint: blueprint() })).statusCode).toBe(404);
    expect((await other.client.post(`/api/orgs/${other.orgId}/meetings`, { title: 'Squatters', venueId: id })).data.error.code).toBe('unknown_venue');
  });

  it('comes with an Event Pass, for that event', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const mk = async (title: string) => (await client.post(`/api/orgs/${orgId}/meetings`, { title })).data.meeting;
    const [passed, plain] = [await mk('With a pass'), await mk('Without')];
    await db.insert(eventAddons).values({ meetingId: passed.id, orgId, addon: 'pass_200', amountPence: 2900, status: 'paid' });
    const made = await client.post(`/api/orgs/${orgId}/venues`, { blueprint: blueprint() });
    expect(made.statusCode).toBe(201);
    const venueId = made.data.venue.id;
    expect((await client.patch(`/api/meetings/${passed.code}`, { venueId })).data.meeting.venueId).toBe(venueId);
    expect((await client.patch(`/api/meetings/${plain.code}`, { venueId })).data.error.code).toBe('venue_locked');
    // Once that event is over, so is the saving. What's saved can still be opened.
    await db.update(meetings).set({ status: 'ended' }).where(eq(meetings.id, passed.id));
    expect((await client.post(`/api/orgs/${orgId}/venues`, { blueprint: blueprint() })).statusCode).toBe(403);
    expect((await client.get(`/api/orgs/${orgId}/venues/${venueId}`)).data).toMatchObject({ canSave: false, venue: { name: 'The Loft' } });
  });
});

describe('an event in a custom venue', () => {
  it('keeps the layout it opened with, and opens with the latest next time', async () => {
    const { client, orgId } = await signUp(ctx.app);
    await plan(orgId, 'pro');
    const url = `/api/orgs/${orgId}/venues`;
    const { id } = (await client.post(url, { blueprint: blueprint() })).data.venue;
    const { data } = await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Launch', venueId: id });
    const code = data.meeting.code as string;
    const save = (version: number, name: string) => client.req('PUT', `${url}/${id}`, { version, blueprint: blueprint({ name }) });
    await save(1, 'Before doors');

    // Two people through the door at the same moment stand in the same building.
    const guest = await signUp(ctx.app);
    const [a, b] = await Promise.all([client.post(`/api/meetings/${code}/join`), guest.client.post(`/api/meetings/${code}/join`)]);
    expect(a.data).toMatchObject({ venueId: id, venue: { id, blueprint: { name: 'Before doors' } } });
    expect(b.data.venue).toEqual(a.data.venue);
    await save(2, 'Mid-event edit');
    expect((await guest.client.post(`/api/meetings/${code}/join`)).data.venue.blueprint.name).toBe('Before doors');

    // Booths come from the layout.
    const ex = await client.req('PUT', `/api/meetings/${code}/exhibitors`, { exhibitors: [{ slot: 'i1', name: 'Widget Co' }] });
    expect(ex.statusCode).toBe(200);
    expect((await client.req('PUT', `/api/meetings/${code}/exhibitors`, { exhibitors: [{ slot: 'p1', name: 'Widget Co' }] })).data.error.code).toBe('unknown_booth');

    await client.post(`/api/meetings/${code}/end`);
    expect((await client.post(`/api/meetings/${code}/join`)).data.venue.blueprint.name).toBe('Mid-event edit');

    // Deleting the venue, or the plan lapsing, never takes it from an event that has it.
    await client.req('DELETE', `${url}/${id}`);
    await plan(orgId, null);
    expect((await client.get(url)).data.venues).toEqual([]);
    expect((await client.post(`/api/meetings/${code}/join`)).data.venue.blueprint.name).toBe('Mid-event edit');
    expect((await client.patch(`/api/meetings/${code}`, { title: 'Renamed', venueId: id })).statusCode).toBe(200);
    // Moving a live event to a catalogue venue still works.
    expect((await client.patch(`/api/meetings/${code}`, { venueId: 'atrium' })).statusCode).toBe(200);
    expect((await client.post(`/api/meetings/${code}/join`)).data).toMatchObject({ venueId: 'atrium', venue: null });
  });
});
