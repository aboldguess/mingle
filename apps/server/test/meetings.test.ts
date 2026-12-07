import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../src/db/client.js';
import { meetings, organizations } from '../src/db/schema.js';
import { Client, createTestApp, signUp, type TestCtx } from './helpers.js';

let ctx: TestCtx;
const { db, pool } = createDb(process.env.DATABASE_URL!);
beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.close();
  await pool.end();
});

async function createMeeting(client: Client, orgId: string, body: Record<string, unknown> = {}) {
  const res = await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Weekly sync', ...body });
  expect(res.statusCode).toBe(201);
  return res.data.meeting as { code: string; joinUrl: string; id: string };
}

describe('meetings', () => {
  it('schedules a meeting with a shareable code and lists it', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const start = new Date(Date.now() + 3600_000).toISOString();
    const meeting = await createMeeting(client, orgId, { scheduledStart: start, durationMinutes: 30 });
    expect(meeting.code).toMatch(/^[a-z]{3}-[a-z]{4}-[a-z]{3}$/);
    expect(meeting.joinUrl).toBe(`http://localhost:5173/m/${meeting.code}`);
    const list = await client.get(`/api/orgs/${orgId}/meetings`);
    expect(list.data.meetings.map((m: { code: string }) => m.code)).toContain(meeting.code);
  });

  it('lets the host join with admin rights and a guest join without', async () => {
    const { client, orgId, userId } = await signUp(ctx.app);
    const { code } = await createMeeting(client, orgId);

    const host = await client.post(`/api/meetings/${code}/join`);
    expect(host.statusCode).toBe(200);
    expect(host.data).toMatchObject({ status: 'admitted', isHost: true, identity: `u_${userId}`, serverUrl: 'wss://livekit.test' });
    expect(host.data.planLimitEndsAt).toBeNull(); // no plan cuts an event off
    expect(host.data.entitlements).toMatchObject({ plan: 'free', features: [] });

    const guest = new Client(ctx.app);
    const info = await guest.get(`/api/meetings/${code}`);
    expect(info.data).toMatchObject({ title: 'Weekly sync', guestsAllowed: true, isHost: false });
    expect(info.data.meeting).toBeUndefined();
    expect((await guest.post(`/api/meetings/${code}/join`)).data.error.code).toBe('name_required');
    const joined = await guest.post(`/api/meetings/${code}/join`, { displayName: 'Visitor' });
    expect(joined.statusCode).toBe(200);
    expect(joined.data.isHost).toBe(false);
    expect(joined.data.identity).toMatch(/^g_/);

    const roomCalls = ctx.media.calls.filter((c) => c.op === 'ensureRoom' && c.args[0] === `mingle-${code}`);
    // Free: 50 delegates + 5 grace at the door + 25 spare for hosts and speakers.
    expect(roomCalls[0]!.args[1]).toEqual({ maxParticipants: 80 });
  });

  it('requires sign-in when guests are not allowed', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const { code } = await createMeeting(client, orgId, { allowGuests: false });
    const res = await new Client(ctx.app).post(`/api/meetings/${code}/join`, { displayName: 'Visitor' });
    expect(res.statusCode).toBe(401);
  });

  it('runs a waiting room: guest waits, host admits, token is issued once', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const { code } = await createMeeting(client, orgId, { waitingRoom: true });
    const guest = new Client(ctx.app);
    const wait = await guest.post(`/api/meetings/${code}/join`, { displayName: 'Waiting Wendy' });
    expect(wait.statusCode).toBe(202);
    const requestId = wait.data.requestId;
    expect((await guest.get(`/api/meetings/${code}/admission/${requestId}`)).data.status).toBe('waiting');

    // Guests cannot admit themselves.
    expect((await guest.post(`/api/meetings/${code}/admissions/${requestId}`, { admit: true })).statusCode).toBe(401);

    const pending = await client.get(`/api/meetings/${code}/admissions`);
    expect(pending.data.pending).toEqual([expect.objectContaining({ id: requestId, displayName: 'Waiting Wendy' })]);
    expect((await client.post(`/api/meetings/${code}/admissions/${requestId}`, { admit: true })).statusCode).toBe(200);

    const admitted = await guest.get(`/api/meetings/${code}/admission/${requestId}`);
    expect(admitted.data.status).toBe('admitted');
    expect(admitted.data.token).toBeTruthy();
    expect((await guest.get(`/api/meetings/${code}/admission/${requestId}`)).statusCode).toBe(400);
  });

  it('restricts host controls to the host and org admins', async () => {
    const owner = await signUp(ctx.app);
    const { code } = await createMeeting(owner.client, owner.orgId);
    const outsider = await signUp(ctx.app);
    expect((await outsider.client.post(`/api/meetings/${code}/participants/g_abc/remove`)).statusCode).toBe(403);
    expect((await outsider.client.post(`/api/meetings/${code}/end`)).statusCode).toBe(403);
    expect((await owner.client.post(`/api/meetings/${code}/participants/g_abc/mute`)).statusCode).toBe(200);
    expect((await owner.client.post(`/api/meetings/${code}/end`)).statusCode).toBe(200);
    expect(ctx.media.calls).toEqual(expect.arrayContaining([{ op: 'endRoom', args: [`mingle-${code}`] }]));
  });

  it('marks pre-agreed presenters and ropes off the stage for everyone else', async () => {
    const owner = await signUp(ctx.app);
    const speaker = await signUp(ctx.app, 'Grace Hopper');
    const { code } = await createMeeting(owner.client, owner.orgId, { presenterEmails: [speaker.email.toUpperCase()] });

    const host = await owner.client.post(`/api/meetings/${code}/join`);
    expect(host.data).toMatchObject({ isHost: true, isPresenter: true, stageRestricted: true });
    const talk = await speaker.client.post(`/api/meetings/${code}/join`);
    expect(talk.data).toMatchObject({ isHost: false, isPresenter: true, stageRestricted: true });
    expect(ctx.media.grants.at(-1)!.metadata).toMatchObject({ isPresenter: true });
    const guest = await new Client(ctx.app).post(`/api/meetings/${code}/join`, { displayName: 'Visitor' });
    expect(guest.data).toMatchObject({ isPresenter: false, stageRestricted: true });

    // Editing other settings keeps the list; clearing it opens the stage.
    await owner.client.patch(`/api/meetings/${code}`, { title: 'Renamed' });
    expect((await owner.client.get(`/api/meetings/${code}`)).data.meeting.presenterEmails).toEqual([speaker.email.toLowerCase()]);
    await owner.client.patch(`/api/meetings/${code}`, { presenterEmails: [] });
    expect((await new Client(ctx.app).post(`/api/meetings/${code}/join`, { displayName: 'Late' })).data.stageRestricted).toBe(false);
    expect((await owner.client.post(`/api/orgs/${owner.orgId}/meetings`, { title: 'Bad', presenterEmails: ['not-an-email'] })).statusCode).toBe(400);
  });

  it('lets only the host mute a batch of people', async () => {
    const owner = await signUp(ctx.app);
    const { code } = await createMeeting(owner.client, owner.orgId);
    const outsider = await signUp(ctx.app);
    expect((await outsider.client.post(`/api/meetings/${code}/mute-many`, { identities: ['g_a'] })).statusCode).toBe(403);
    const res = await owner.client.post(`/api/meetings/${code}/mute-many`, { identities: ['g_a', 'g_b'] });
    expect(res.data).toEqual({ ok: true, muted: 2 });
    expect(ctx.media.calls).toEqual(expect.arrayContaining([{ op: 'muteParticipant', args: [`mingle-${code}`, 'g_b'] }]));
  });

  it('only converts slides for people admitted to the event', async () => {
    const owner = await signUp(ctx.app);
    const { code } = await createMeeting(owner.client, owner.orgId);
    const upload = (body: Buffer, token?: string) =>
      ctx.app.inject({
        method: 'POST',
        url: `/api/meetings/${code}/slides/convert`,
        payload: body,
        headers: { 'content-type': 'application/octet-stream', origin: 'http://localhost:5173', ...(token ? { 'x-mingle-token': token } : {}) },
      });
    // Someone who merely knows the code can't queue conversions.
    expect((await upload(Buffer.from('PK'))).statusCode).toBe(403);
    expect((await upload(Buffer.from('PK'), 'forged')).statusCode).toBe(403);
    const guest = await new Client(ctx.app).post(`/api/meetings/${code}/join`, { displayName: 'Speaker' });
    const notDeck = await upload(Buffer.from('hello'), guest.data.token);
    expect(notDeck.statusCode).toBe(400);
    expect(notDeck.json().error.code).toBe('not_a_deck');
    // A token for a different event doesn't count.
    const other = await createMeeting(owner.client, owner.orgId);
    const otherGuest = await new Client(ctx.app).post(`/api/meetings/${other.code}/join`, { displayName: 'Elsewhere' });
    expect((await upload(Buffer.from('PK'), otherGuest.data.token)).statusCode).toBe(403);
    // Outside an event (the solo demo) conversion needs an account.
    const anon = await ctx.app.inject({ method: 'POST', url: '/api/slides/convert', payload: Buffer.from('PK'), headers: { 'content-type': 'application/octet-stream', origin: 'http://localhost:5173' } });
    expect(anon.statusCode).toBe(401);
  });

  it('says up front whether PowerPoint uploads work here', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/slides/status' });
    expect(res.statusCode).toBe(200);
    // The test server has no office service; its answer says how to fix that.
    if (!res.json().powerpoint) expect(res.json()).toMatchObject({ reason: 'off', message: expect.stringContaining('mingle up --office') });
  });

  it('blocks non-members when the org is members-only', async () => {
    const owner = await signUp(ctx.app);
    await owner.client.patch(`/api/orgs/${owner.orgId}`, { membersOnlyMeetings: true });
    const { code } = await createMeeting(owner.client, owner.orgId);
    const outsider = await signUp(ctx.app);
    expect((await outsider.client.post(`/api/meetings/${code}/join`)).statusCode).toBe(403);
    expect((await new Client(ctx.app).post(`/api/meetings/${code}/join`, { displayName: 'G' })).statusCode).toBe(401);
  });

  it('cancels meetings and refuses joins afterwards', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const { code } = await createMeeting(client, orgId);
    expect((await client.del(`/api/meetings/${code}`)).statusCode).toBe(200);
    expect((await client.post(`/api/meetings/${code}/join`)).data.error.code).toBe('cancelled');
  });

  it('returns 404 for unknown or malformed codes', async () => {
    const c = new Client(ctx.app);
    expect((await c.get('/api/meetings/aaa-aaaa-aaa')).statusCode).toBe(404);
    expect((await c.get('/api/meetings/../../etc')).statusCode).toBe(404);
  });
});

describe('plan limits', () => {
  it('never ends a live event for time', async () => {
    const free = await signUp(ctx.app);
    const m = await createMeeting(free.client, free.orgId);
    await free.client.post(`/api/meetings/${m.code}/join`);
    await db.update(meetings).set({ startedAt: new Date(Date.now() - 5 * 60 * 60_000) }).where(eq(meetings.code, m.code));
    const res = await free.client.post(`/api/meetings/${m.code}/join`);
    expect(res.statusCode).toBe(200);
  });

  it('turns attendees away at the door over the delegate limit plus grace, never the host', async () => {
    const free = await signUp(ctx.app);
    const m = await createMeeting(free.client, free.orgId);
    const count = ctx.media.listParticipantCount;
    try {
      // Free: 50 delegates, 5 extra at the door.
      ctx.media.listParticipantCount = async () => 54;
      expect((await new Client(ctx.app).post(`/api/meetings/${m.code}/join`, { displayName: 'Late one' })).statusCode).toBe(200);
      ctx.media.listParticipantCount = async () => 55;
      const full = await new Client(ctx.app).post(`/api/meetings/${m.code}/join`, { displayName: 'Too late' });
      expect(full.statusCode).toBe(409);
      expect(full.data.error.code).toBe('event_full');
      expect(full.data.error.message).not.toMatch(/plan|upgrade/i);
      expect((await free.client.post(`/api/meetings/${m.code}/join`)).statusCode).toBe(200);
    } finally {
      ctx.media.listParticipantCount = count;
    }
  });

  it('has no door limit on Pro', async () => {
    const paid = await signUp(ctx.app);
    await db.update(organizations).set({ plan: 'pro', subscriptionStatus: 'active' }).where(eq(organizations.id, paid.orgId));
    const m = await createMeeting(paid.client, paid.orgId);
    const count = ctx.media.listParticipantCount;
    try {
      ctx.media.listParticipantCount = async () => 5000;
      expect((await new Client(ctx.app).post(`/api/meetings/${m.code}/join`, { displayName: 'Crowd' })).statusCode).toBe(200);
    } finally {
      ctx.media.listParticipantCount = count;
    }
    const ensure = ctx.media.calls.filter((c) => c.op === 'ensureRoom').at(-1)!;
    expect(ensure.args[1]).toMatchObject({ maxParticipants: 0 });
  });
});
