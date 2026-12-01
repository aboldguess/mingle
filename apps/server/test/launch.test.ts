import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { alertRequest, createAlerter } from '../src/services/alerts.js';
import { buildWordList, hasBlockedWord, maskText } from '../src/lib/filter.js';
import { renderHtml } from '../src/services/mailer.js';
import { Client, createTestApp, signUp, uniqueEmail, type TestCtx } from './helpers.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await createTestApp({ CONTACT_EMAIL: 'safety@example.com', BLOCKED_WORDS: 'frobnicate' });
});
afterAll(async () => {
  await ctx.close();
});

const tokenFrom = (url: string) => new URL(url).searchParams.get('token')!;

describe('email verification and password reset', () => {
  it('emails a verification link on sign-up that verifies the address once', async () => {
    const { client, email } = await signUp(ctx.app);
    const mail = ctx.mailer.last(email)!;
    expect(mail.subject).toMatch(/Confirm your email/);
    expect((await client.get('/api/auth/me')).data.user.emailVerified).toBe(false);

    const token = tokenFrom(mail.action!.url);
    const anon = new Client(ctx.app);
    expect((await anon.post('/api/auth/verify-email', { token })).statusCode).toBe(200);
    expect((await anon.post('/api/auth/verify-email', { token })).data.error.code).toBe('bad_token');
    expect((await client.get('/api/auth/me')).data.user.emailVerified).toBe(true);
  });

  it('resends verification and only the newest link works', async () => {
    const { client, email } = await signUp(ctx.app);
    const first = tokenFrom(ctx.mailer.last(email)!.action!.url);
    await client.post('/api/auth/verify-email/send');
    const second = tokenFrom(ctx.mailer.last(email)!.action!.url);
    expect(second).not.toBe(first);
    expect((await client.post('/api/auth/verify-email', { token: first })).statusCode).toBe(400);
    expect((await client.post('/api/auth/verify-email', { token: second })).statusCode).toBe(200);
  });

  it('resets a password by email, signs out other sessions and never reveals whether an account exists', async () => {
    const { client, email } = await signUp(ctx.app);
    const before = ctx.mailer.sent.length;
    const unknown = await new Client(ctx.app).post('/api/auth/password/forgot', { email: uniqueEmail('nobody') });
    expect(unknown.data).toEqual({ ok: true });
    expect(ctx.mailer.sent.length).toBe(before);

    const anon = new Client(ctx.app);
    expect((await anon.post('/api/auth/password/forgot', { email })).data).toEqual({ ok: true });
    const mail = ctx.mailer.last(email)!;
    expect(mail.subject).toMatch(/Reset your Mingle password/);
    const reset = await anon.post('/api/auth/password/reset', { token: tokenFrom(mail.action!.url), password: 'a brand new password' });
    expect(reset.statusCode).toBe(200);
    expect(reset.data.user.emailVerified).toBe(true);

    // The old session is gone, the new one works, the old password doesn't.
    expect((await client.get('/api/auth/me')).statusCode).toBe(401);
    expect((await anon.get('/api/auth/me')).statusCode).toBe(200);
    expect((await new Client(ctx.app).post('/api/auth/login', { email, password: 'correct horse battery' })).statusCode).toBe(401);
    expect((await new Client(ctx.app).post('/api/auth/login', { email, password: 'a brand new password' })).statusCode).toBe(200);
    // Single use.
    expect((await anon.post('/api/auth/password/reset', { token: tokenFrom(mail.action!.url), password: 'another one entirely' })).statusCode).toBe(400);
  });

  it('emails invitations', async () => {
    const { client, orgId } = await signUp(ctx.app);
    const invitee = uniqueEmail('friend');
    const res = await client.post(`/api/orgs/${orgId}/invitations`, { email: invitee });
    expect(res.statusCode).toBe(201);
    expect(res.data.emailed).toBe(true);
    expect(ctx.mailer.last(invitee)!.action!.url).toBe(res.data.inviteUrl);
  });
});

describe('word filter', () => {
  it('masks whole words, including look-alikes, and leaves innocent words alone', () => {
    const words = buildWordList('frobnicate');
    expect(maskText('what the fuck', words)).toBe('what the f***');
    expect(maskText('Sh1t happens', words)).toBe('S*** happens');
    expect(maskText('Scunthorpe assessment cocktail', words)).toBe('Scunthorpe assessment cocktail');
    expect(hasBlockedWord('please frobnicate', words)).toBe(true);
  });

  it('refuses offensive names and masks event titles', async () => {
    const bad = await new Client(ctx.app).post('/api/auth/signup', { email: uniqueEmail('x'), password: 'correct horse battery', name: 'Total Wanker' });
    expect(bad.data.error.code).toBe('name_not_allowed');
    const { client, orgId } = await signUp(ctx.app);
    const meeting = await client.post(`/api/orgs/${orgId}/meetings`, { title: 'Shit social' });
    expect(meeting.data.meeting.title).toBe('S*** social');
    const guest = await new Client(ctx.app).post(`/api/meetings/${meeting.data.meeting.code}/join`, { displayName: 'frobnicate' });
    expect(guest.data.error.code).toBe('name_not_allowed');
  });
});

describe('safety: reports and bans', () => {
  it('lets an attendee report someone, emails the host and operator, and shows it to the host', async () => {
    const host = await signUp(ctx.app, 'Hannah Host');
    const { code } = (await host.client.post(`/api/orgs/${host.orgId}/meetings`, { title: 'Founders drinks' })).data.meeting;
    await host.client.post(`/api/meetings/${code}/join`);
    const guest = new Client(ctx.app);
    const joined = await guest.post(`/api/meetings/${code}/join`, { displayName: 'Gus' });

    // Without a join token: refused.
    expect((await guest.post(`/api/meetings/${code}/reports`, { identity: `u_${host.userId}`, name: 'Hannah', reason: 'spam' })).statusCode).toBe(403);
    const filed = await ctx.app.inject({
      method: 'POST',
      url: `/api/meetings/${code}/reports`,
      headers: { 'x-mingle-token': joined.data.token, origin: 'http://localhost:5173' },
      payload: { identity: `u_${host.userId}`, name: 'Hannah', reason: 'harassment', details: 'Kept following me' },
    });
    expect(filed.statusCode).toBe(201);
    expect(ctx.alerts.alerts.at(-1)!.title).toBe('Safety report');
    await new Promise((r) => setTimeout(r, 10));
    expect(ctx.mailer.last('safety@example.com')!.text).toContain('Kept following me');
    expect(ctx.mailer.last(host.email)!.subject).toBe('Safety report at Founders drinks');

    const list = await host.client.get(`/api/meetings/${code}/reports`);
    expect(list.data.reports).toHaveLength(1);
    expect((await guest.get(`/api/meetings/${code}/reports`)).statusCode).toBe(401);
    expect((await host.client.post(`/api/meetings/${code}/reports/${list.data.reports[0].id}/resolve`)).statusCode).toBe(200);
    expect((await host.client.get(`/api/meetings/${code}/reports`)).data.reports[0].status).toBe('resolved');
  });

  it('bans a guest and a member from rejoining until the host lifts it', async () => {
    const host = await signUp(ctx.app, 'Hannah Host');
    const { code } = (await host.client.post(`/api/orgs/${host.orgId}/meetings`, { title: 'Open evening' })).data.meeting;
    await host.client.post(`/api/meetings/${code}/join`);

    const guest = new Client(ctx.app);
    const first = await guest.post(`/api/meetings/${code}/join`, { displayName: 'Troll' });
    const again = await guest.post(`/api/meetings/${code}/join`, { displayName: 'Troll' });
    expect(again.data.identity).toBe(first.data.identity); // same browser, same guest id

    // Everyone in the room can see that identity; sending it back as the cookie must not let you become them.
    const forger = new Client(ctx.app);
    forger.cookie = `mingle_guest=${first.data.identity.slice(2).padEnd(32, '0')}`;
    expect((await forger.post(`/api/meetings/${code}/join`, { displayName: 'Imposter' })).data.identity).not.toBe(first.data.identity);
    forger.cookie = `mingle_guest=${first.data.identity.slice(2)}`;
    expect((await forger.post(`/api/meetings/${code}/join`, { displayName: 'Imposter' })).data.identity).not.toBe(first.data.identity);

    expect((await host.client.post(`/api/meetings/${code}/participants/${first.data.identity}/ban`, { name: 'Troll' })).statusCode).toBe(200);
    expect(ctx.media.calls.at(-1)).toEqual({ op: 'removeParticipant', args: [`mingle-${code}`, first.data.identity] });
    const blocked = await guest.post(`/api/meetings/${code}/join`, { displayName: 'Not a troll' });
    expect(blocked.statusCode).toBe(403);

    const other = await signUp(ctx.app, 'Mo Member');
    await other.client.post(`/api/meetings/${code}/join`);
    await host.client.post(`/api/meetings/${code}/participants/u_${other.userId}/ban`, {});
    expect((await other.client.post(`/api/meetings/${code}/join`)).statusCode).toBe(403);

    const bans = await host.client.get(`/api/meetings/${code}/bans`);
    expect(bans.data.bans.map((b: { identity: string }) => b.identity).sort()).toEqual([first.data.identity, `u_${other.userId}`].sort());
    await host.client.del(`/api/meetings/${code}/bans/u_${other.userId}`);
    expect((await other.client.post(`/api/meetings/${code}/join`)).statusCode).toBe(200);
    // Only hosts can ban.
    expect((await other.client.post(`/api/meetings/${code}/participants/u_${host.userId}/ban`, {})).statusCode).toBe(403);
  });
});

describe('site info and error alerts', () => {
  it('publishes operator details and the word list, and alerts once per browser error', async () => {
    const site = await new Client(ctx.app).get('/api/site');
    expect(site.data).toMatchObject({ contactEmail: 'safety@example.com', emailEnabled: true });
    expect(site.data.blockedWords).toContain('frobnicate');

    const before = ctx.alerts.alerts.length;
    const res = await new Client(ctx.app).post('/api/client-errors', { message: 'WebGL context lost', kind: 'webgl' });
    expect(res.statusCode).toBe(204);
    expect(ctx.alerts.alerts.length).toBe(before + 1);
  });

  it('formats alerts for ntfy, Slack and Discord, and throttles repeats', async () => {
    expect(alertRequest('https://ntfy.sh/mingle-abc', 'Server error', 'boom').body).toBe('boom');
    expect(JSON.parse(alertRequest('https://hooks.slack.com/services/x', 'T', 'boom').body)).toEqual({ text: '*Mingle*: boom' });
    expect(JSON.parse(alertRequest('https://discord.com/api/webhooks/x', 'T', 'boom').body).content).toContain('boom');

    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      return new Response('ok');
    }) as unknown as typeof fetch;
    const alerter = createAlerter('https://ntfy.sh/topic', { warn: () => {} }, fake);
    alerter.notify('same', 'A');
    alerter.notify('same', 'A');
    alerter.notify('other', 'B');
    expect(calls).toHaveLength(2);
  });

  it('renders emails with escaped text and a button', () => {
    const html = renderHtml({ to: 'a@b.c', subject: 's', text: 'Hi <b>you</b>', action: { label: 'Go', url: 'https://x.test/?a=1&b=2' } }, 'Op');
    expect(html).toContain('Hi &lt;b&gt;you&lt;/b&gt;');
    expect(html).toContain('href="https://x.test/?a=1&amp;b=2"');
  });
});

describe('data retention', () => {
  it('purges old audit entries, reports, sessions and used tokens', async () => {
    const { createDb } = await import('../src/db/client.js');
    const { auditLogs, sessions } = await import('../src/db/schema.js');
    const { purgeExpiredData } = await import('../src/services/retention.js');
    const { eq } = await import('drizzle-orm');
    const { db, pool } = createDb(process.env.DATABASE_URL!);
    const { userId } = await signUp(ctx.app);
    const old = new Date(Date.now() - 400 * 24 * 3600 * 1000);
    await db.insert(auditLogs).values({ actorId: userId, action: 'test.old', createdAt: old });
    await db.insert(sessions).values({ userId, tokenHash: `old-${userId}`, expiresAt: old });
    await purgeExpiredData(db);
    expect(await db.select().from(auditLogs).where(eq(auditLogs.action, 'test.old'))).toHaveLength(0);
    expect(await db.select().from(sessions).where(eq(sessions.tokenHash, `old-${userId}`))).toHaveLength(0);
    // Current data survives.
    expect((await db.select().from(sessions).where(eq(sessions.userId, userId))).length).toBe(1);
    await pool.end();
  });
});
