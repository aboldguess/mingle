import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eventActivity, meetings, organizations, users } from '../src/db/schema.js';
import { purgeInsights, sendReports } from '../src/services/insights.js';
import { Client, createTestApp, signUp, type TestCtx } from './helpers.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await createTestApp({ CONTACT_EMAIL: `operator.${Date.now()}@example.com` });
});
afterAll(async () => {
  await ctx.close();
});

const db = () => ctx.app.deps.db;

/** A live event with some guests in it, each holding the token that let them in. */
async function liveEvent(guests: number) {
  const host = await signUp(ctx.app, 'Grace Hopper');
  const made = await host.client.post(`/api/orgs/${host.orgId}/meetings`, { title: 'Founders drinks' });
  const code = made.data.meeting.code as string;
  const tokens: string[] = [];
  const hostJoin = await host.client.post(`/api/meetings/${code}/join`, {});
  expect(hostJoin.statusCode).toBe(200);
  tokens.push(hostJoin.data.token);
  for (let i = 0; i < guests; i++) {
    const res = await new Client(ctx.app).post(`/api/meetings/${code}/join`, { displayName: `Guest ${i}` });
    expect(res.statusCode).toBe(200);
    tokens.push(res.data.token);
  }
  const ids = tokens.map((t) => t.replace('token-for-', ''));
  return { host, code, tokens, ids };
}
const send = (code: string, token: string, body: unknown, what = 'activity') => new Client(ctx.app).req('POST', `/api/meetings/${code}/${what}`, body, { 'x-mingle-token': token });

describe('event measurement', () => {
  it('counts each conversation once, takes the longer side, and ignores strangers and short chats', async () => {
    const { host, code, tokens, ids } = await liveEvent(2);
    expect((await send(code, tokens[0]!, { seconds: 90, met: [{ id: ids[1], seconds: 80 }, { id: ids[2], seconds: 20 }, { id: ids[0], seconds: 90 }, { id: 'g_00000000000000ff', seconds: 90 }], heat: [[1, 2, 60], [1, 2, 60]] })).statusCode).toBe(204);
    expect((await send(code, tokens[1]!, { seconds: 90, met: [{ id: ids[0], seconds: 65 }], nudgesShown: 2, nudgesFollowed: 1 })).statusCode).toBe(204);
    const { data } = await host.client.get(`/api/meetings/${code}/report`);
    expect(data.level).toBe('headline');
    expect(data.report).toMatchObject({ attendees: 3, conversations: 1, metEach: 0.7, heat: null, curve: null });
    await db().update(organizations).set({ plan: 'pro', subscriptionStatus: 'active' }).where(eq(organizations.id, host.orgId));
    const full = (await host.client.get(`/api/meetings/${code}/report`)).data;
    expect(full.level).toBe('full');
    // The same square twice adds up, and never to more than the time reported.
    expect(full.report.heat).toEqual([[1, 2, 90]]);
    expect(full.report.matches).toEqual({ shown: 2, followed: 1 });
    expect(full.report.peak).toBe(2);
    expect(full.report.network.links).toHaveLength(1);
    expect(full.report.network.links[0][2]).toBe(80);
    expect(JSON.stringify(full.report)).not.toMatch(/Guest|g_|u_/);
  });

  it("can't be sped up past the clock, or used without being let in", async () => {
    const { host, code, tokens } = await liveEvent(1);
    await send(code, tokens[1]!, { seconds: 100 });
    await send(code, tokens[1]!, { seconds: 180, talkSeconds: 180 });
    const [m] = await db().select({ id: meetings.id }).from(meetings).where(eq(meetings.code, code));
    const [row] = await db().select().from(eventActivity).where(eq(eventActivity.meetingId, m!.id));
    expect(row!.seconds).toBeLessThanOrEqual(110);
    expect(row!.talkSeconds).toBeLessThanOrEqual(10);
    expect((await send(code, 'made-up', { seconds: 10 })).statusCode).toBe(403);
    const other = await liveEvent(0);
    expect((await send(code, other.tokens[0]!, { seconds: 10 })).statusCode).toBe(403);
    expect((await other.host.client.get(`/api/meetings/${code}/report`)).statusCode).toBe(403);
    expect((await new Client(ctx.app).get(`/api/meetings/${code}/report`)).statusCode).toBe(401);
    expect((await host.client.get(`/api/meetings/${code}/report`)).statusCode).toBe(200);
  });

  it('keeps one rating each, and Host sees the comments', async () => {
    const { host, code, tokens } = await liveEvent(1);
    await send(code, tokens[1]!, { rating: 1 }, 'rating');
    await send(code, tokens[1]!, { rating: 3, comment: 'Met my co-founder' }, 'rating');
    await db().update(organizations).set({ plan: 'host', subscriptionStatus: 'active' }).where(eq(organizations.id, host.orgId));
    const { data } = await host.client.get(`/api/meetings/${code}/report`);
    expect(data.level).toBe('basic');
    expect(data.report).toMatchObject({ ratings: { yes: 1, ok: 0, no: 0 }, comments: ['Met my co-founder'], heat: null, network: null });
  });

  it('adds up media time from the video server', async () => {
    const { code, ids } = await liveEvent(1);
    const now = Math.floor(Date.now() / 1000);
    await ctx.app.inject({ method: 'POST', url: '/api/webhooks/livekit', headers: { 'content-type': 'application/webhook+json' }, payload: JSON.stringify({ event: 'participant_left', room: { name: `mingle-${code}` }, participant: { identity: ids[1], joinedAt: now - 600 }, createdAt: now }) });
    const rows = await db().select().from(eventActivity).where(eq(eventActivity.identity, ids[1]!));
    expect(rows[0]!.mediaSeconds).toBe(600);
  });

  it('emails the organiser one report, only once the event is over and people came', async () => {
    const busy = await liveEvent(3);
    const quiet = await liveEvent(0);
    const run = (at = new Date()) => sendReports({ db: db(), mailer: ctx.mailer, appUrl: 'https://mingle.test' }, at);
    const mine = () => ctx.mailer.sent.filter((m) => m.action?.url.endsWith(`/report/${busy.code}`));
    await run();
    expect(mine()).toHaveLength(0);
    await busy.host.client.post(`/api/meetings/${busy.code}/end`);
    await quiet.host.client.post(`/api/meetings/${quiet.code}/end`);
    const later = new Date(Date.now() + 6 * 60_000);
    await Promise.all([run(later), run(later)]);
    await run(later);
    expect(mine()).toHaveLength(1);
    expect(mine()[0]!.text).toContain('4 people came');
    expect(ctx.mailer.sent.some((m) => m.action?.url.endsWith(`/report/${quiet.code}`))).toBe(false);
  });

  it('forgets who did what after a year', async () => {
    const { code, tokens, ids } = await liveEvent(1);
    await send(code, tokens[1]!, { seconds: 30 });
    await db().update(meetings).set({ createdAt: new Date(Date.now() - 400 * 86_400_000) }).where(eq(meetings.code, code));
    await purgeInsights(db());
    expect(await db().select().from(eventActivity).where(eq(eventActivity.identity, ids[1]!))).toHaveLength(0);
  });
});

describe('launch numbers', () => {
  let operator: Client;
  beforeEach(async () => {
    const { client, email } = await signUp(ctx.app, 'Op Erator');
    ctx.app.deps.config.CONTACT_EMAIL = email;
    operator = client;
  });

  it('counts visits by source and passes comments on, for the confirmed operator only', async () => {
    const guest = new Client(ctx.app);
    const source = `t${Date.now()}`;
    await guest.post('/api/pulse', { step: 'visit', source: `${source}<script>` });
    await guest.post('/api/pulse', { step: 'visit', source: `${source}script` });
    expect((await guest.post('/api/pulse', { step: 'nonsense' })).statusCode).toBe(400);
    expect((await guest.post('/api/feedback', { rating: 3, comment: 'More confetti', source: 'reddit' })).statusCode).toBe(204);
    expect(ctx.alerts.alerts.at(-1)!.detail).toContain('More confetti');
    expect((await operator.get('/api/launch')).statusCode).toBe(403);
    await db().update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.email, ctx.app.deps.config.CONTACT_EMAIL!));
    const { data } = await operator.get('/api/launch');
    expect(data.bySource).toContainEqual({ source: `${source}script`, step: 'visit', count: 2 });
    expect(data.feedback[0]).toMatchObject({ rating: 3, comment: 'More confetti', source: 'reddit' });
    expect((await guest.get('/api/launch')).statusCode).toBe(401);
  });
});
