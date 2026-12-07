import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, createTestApp, signUp, uniqueEmail, type TestCtx } from './helpers.js';

let ctx: TestCtx;
beforeAll(async () => {
  ctx = await createTestApp({ BLOCKED_WORDS: 'frobnicate' });
});
afterAll(async () => {
  await ctx.close();
});

const tokenFrom = (url: string) => new URL(url).searchParams.get('token')!;

/** A guest's cookie is set on /api, so the same browser can read its connections book. */
function cookieFrom(res: { headers: Record<string, unknown> }) {
  const set = res.headers['set-cookie'];
  const all = (Array.isArray(set) ? set : [set]).filter(Boolean) as string[];
  return all.map((c) => c.split(';')[0]).join('; ');
}

async function newEvent(host: Awaited<ReturnType<typeof signUp>>, body: Record<string, unknown> = {}) {
  const res = await host.client.post(`/api/orgs/${host.orgId}/meetings`, { title: 'Founders drinks', scheduledStart: new Date(Date.now() + 86400000).toISOString(), ...body });
  expect(res.statusCode).toBe(201);
  return res.data.meeting as { code: string; eventUrl: string };
}

describe('Mingle Passport', () => {
  it('stores your look and card on your account, cleaned and filtered', async () => {
    const { client } = await signUp(ctx.app);
    expect((await client.get('/api/passport')).data.passport).toBeNull();
    const saved = await client.req('PUT', '/api/passport', {
      color: '#3d7ea6',
      look: { height: 5, tv: 'flat', casing: 'nope', prop: 'mug', cam: { zoom: 2, x: 0.4, y: 0.3 }, extra: 'dropped' },
      tag: 'frobnicate and sourdough',
      goal: 'find a designer',
      contact: 'https://linkedin.com/in/ada',
      pronouns: 'she/her',
    });
    expect(saved.statusCode).toBe(200);
    const p = (await client.get('/api/passport')).data.passport;
    expect(p.look).toEqual({ height: 1.1, tv: 'flat', casing: 'cream', prop: 'mug', cam: { zoom: 2, x: 0.4, y: 0.3 } });
    expect(p.tag).not.toContain('frobnicate');
    expect(p).toMatchObject({ color: '#3d7ea6', goal: 'find a designer', pronouns: 'she/her' });
    // Partial updates keep the rest.
    await client.req('PUT', '/api/passport', { goal: 'hire' });
    expect((await client.get('/api/passport')).data.passport).toMatchObject({ goal: 'hire', pronouns: 'she/her' });
    expect((await new Client(ctx.app).get('/api/passport')).statusCode).toBe(401);
  });

  it('keeps an optional LinkedIn profile, tidied to one form, and refuses other links', async () => {
    const { client } = await signUp(ctx.app);
    expect((await client.req('PUT', '/api/passport', { linkedin: 'uk.linkedin.com/in/ada-lovelace/?trk=public_profile' })).data.passport.linkedin).toBe('https://www.linkedin.com/in/ada-lovelace');
    const bad = await client.req('PUT', '/api/passport', { linkedin: 'https://evil.example/in/ada' });
    expect(bad.statusCode).toBe(400);
    expect((await client.get('/api/passport')).data.passport.linkedin).toBe('https://www.linkedin.com/in/ada-lovelace');
    expect((await client.req('PUT', '/api/passport', { linkedin: '' })).data.passport.linkedin).toBe('');
  });
});

describe('connections book', () => {
  it('keeps cards handed over in an event, marks two-way swaps, and takes notes', async () => {
    const host = await signUp(ctx.app, 'Hannah Host');
    const ada = await signUp(ctx.app, 'Ada Lovelace');
    const { code } = await newEvent(host);
    const hj = await host.client.post(`/api/meetings/${code}/join`);
    const aj = await ada.client.post(`/api/meetings/${code}/join`);
    const card = { name: 'Ada Lovelace', tag: 'engines', contact: 'ada@example.com', pronouns: 'she/her', color: '#c8505f', look: { tv: 'flat' } };

    // Must be in the event.
    expect((await ada.client.post(`/api/meetings/${code}/cards`, { to: hj.data.identity, card })).statusCode).toBe(403);
    const give = (c: Client, token: string, to: string, body = card) => c.req('POST', `/api/meetings/${code}/cards`, { to, card: body }, { 'x-mingle-token': token });
    expect((await give(ada.client, aj.data.token, aj.data.identity)).statusCode).toBe(400); // own card
    expect((await give(ada.client, aj.data.token, hj.data.identity)).statusCode).toBe(200);
    expect((await give(ada.client, aj.data.token, hj.data.identity)).statusCode).toBe(200); // again: no duplicate

    let book = (await host.client.get('/api/connections')).data.connections;
    expect(book).toHaveLength(1);
    expect(book[0]).toMatchObject({ id: `u_${ada.userId}`, name: 'Ada Lovelace', tag: 'engines', swapped: false, events: [{ code, title: 'Founders drinks' }] });

    await give(host.client, hj.data.token, aj.data.identity, { ...card, name: 'Hannah Host', tag: 'events' });
    book = (await host.client.get('/api/connections')).data.connections;
    expect(book[0].swapped).toBe(true);
    expect((await ada.client.get('/api/connections')).data.connections[0]).toMatchObject({ name: 'Hannah Host', swapped: true });

    expect((await host.client.req('PUT', `/api/connections/u_${ada.userId}/note`, { note: 'Follow up about the analytical engine' })).statusCode).toBe(200);
    expect((await host.client.get('/api/connections')).data.connections[0].note).toBe('Follow up about the analytical engine');

    // LinkedIn travels on the card, tidied; a bad link is dropped but the card still lands.
    await give(ada.client, aj.data.token, hj.data.identity, { ...card, linkedin: 'linkedin.com/in/ada-lovelace/' } as typeof card);
    expect((await host.client.get('/api/connections')).data.connections[0].linkedin).toBe('https://www.linkedin.com/in/ada-lovelace');
    expect((await give(ada.client, aj.data.token, hj.data.identity, { ...card, linkedin: 'javascript:alert(1)' } as typeof card)).statusCode).toBe(200);
    expect((await host.client.get('/api/connections')).data.connections[0].linkedin).toBe('');
    // A LinkedIn link typed into the contact line still gets a Connect button.
    await give(ada.client, aj.data.token, hj.data.identity, { ...card, contact: 'https://www.linkedin.com/in/ada-l' });
    expect((await host.client.get('/api/connections')).data.connections[0].linkedin).toBe('https://www.linkedin.com/in/ada-l');

    // Forget them.
    expect((await host.client.del(`/api/connections/u_${ada.userId}`)).statusCode).toBe(200);
    expect((await host.client.get('/api/connections')).data.connections).toHaveLength(0);
  });

  it('lets a guest save their Passport by email, moving their cards to the account only when the link is used', async () => {
    const host = await signUp(ctx.app, 'Hannah Host');
    const { code } = await newEvent(host);
    const hj = await host.client.post(`/api/meetings/${code}/join`);

    const guest = new Client(ctx.app);
    const gj = await guest.post(`/api/meetings/${code}/join`, { displayName: 'Gus' });
    guest.cookie = cookieFrom(gj);
    await host.client.req('POST', `/api/meetings/${code}/cards`, { to: gj.data.identity, card: { name: 'Hannah Host', tag: 'events' } }, { 'x-mingle-token': hj.data.token });

    // The guest's own browser sees the card before saving.
    const before = await guest.get('/api/connections');
    expect(before.data).toMatchObject({ guest: true, connections: [{ name: 'Hannah Host' }] });
    expect((await new Client(ctx.app).get('/api/connections')).data.connections).toHaveLength(0);

    const email = uniqueEmail('gus');
    expect((await guest.post('/api/passport/save', { email, name: 'Gus Guest' })).statusCode).toBe(200);
    const mail = ctx.mailer.last(email)!;
    expect(mail.subject).toBe('Save your Mingle Passport');

    const browser = new Client(ctx.app);
    const used = await browser.post('/api/auth/magic', { token: tokenFrom(mail.action!.url) });
    expect(used.statusCode).toBe(200);
    expect(used.data).toMatchObject({ saved: 1, hasPassword: false, user: { email, emailVerified: true } });
    expect((await browser.get('/api/connections')).data).toMatchObject({ guest: false, connections: [{ name: 'Hannah Host' }] });
    expect((await browser.post('/api/auth/magic', { token: tokenFrom(mail.action!.url) })).statusCode).toBe(400);
  });

  it('lets the real owner of an address sign up over an unconfirmed Passport account', async () => {
    const host = await signUp(ctx.app);
    const { code } = await newEvent(host);
    const squatter = new Client(ctx.app);
    const j = await squatter.post(`/api/meetings/${code}/join`, { displayName: 'Mallory' });
    squatter.cookie = cookieFrom(j);
    const email = uniqueEmail('victim');
    await squatter.post('/api/passport/save', { email, name: 'Mallory' });
    const owner = new Client(ctx.app);
    const res = await owner.post('/api/auth/signup', { email, password: 'correct horse battery', name: 'Victoria' });
    expect(res.statusCode).toBe(201);
    expect(res.data.user.name).toBe('Victoria');
    expect((await new Client(ctx.app).post('/api/auth/login', { email, password: 'correct horse battery' })).statusCode).toBe(200);
  });

  it('emails sign-in links without revealing who has an account', async () => {
    const { email } = await signUp(ctx.app);
    const anon = new Client(ctx.app);
    expect((await anon.post('/api/auth/magic-link', { email })).statusCode).toBe(200);
    expect((await anon.post('/api/auth/magic-link', { email: uniqueEmail('nobody') })).statusCode).toBe(200);
    const mail = ctx.mailer.last(email)!;
    expect(mail.subject).toBe('Your Mingle sign-in link');
    const signedIn = await anon.post('/api/auth/magic', { token: tokenFrom(mail.action!.url) });
    expect(signedIn.data.hasPassword).toBe(true);
    expect((await anon.get('/api/auth/me')).data.user.email).toBe(email);
  });
});

describe('events', () => {
  it('publishes an event page people register on, with capacity, questions and a calendar invite', async () => {
    const host = await signUp(ctx.app, 'Hannah Host');
    const ev = await newEvent(host, { capacity: 2, timeZone: 'America/New_York', questions: ['What do you do?'], description: 'Drinks and demos' });
    expect(ev.eventUrl).toMatch(new RegExp(`/e/${ev.code}$`));
    expect((await host.client.post(`/api/orgs/${host.orgId}/meetings`, { title: 'x', timeZone: 'Mars/Olympus' })).statusCode).toBe(400);

    const anon = new Client(ctx.app);
    const page = (await anon.get(`/api/events/${ev.code}`)).data.event;
    expect(page).toMatchObject({ title: 'Founders drinks', description: 'Drinks and demos', timeZone: 'America/New_York', capacity: 2, registered: 0, spotsLeft: 2, registrationOpen: true, questions: ['What do you do?'], isHost: false });

    const a = uniqueEmail('a');
    const first = await anon.post(`/api/events/${ev.code}/register`, { name: 'Ada', email: a, answers: ['Engines'] });
    expect(first.statusCode).toBe(201);
    const mail = ctx.mailer.last(a)!;
    expect(mail.subject).toBe("You're in: Founders drinks");
    expect(mail.attachments?.[0]?.content).toContain('BEGIN:VEVENT');
    expect(mail.text).toMatch(/EST|EDT|GMT-/);
    // Registering again updates, doesn't take a second seat.
    expect((await anon.post(`/api/events/${ev.code}/register`, { name: 'Ada L', email: a.toUpperCase() })).statusCode).toBe(200);
    expect((await anon.post(`/api/events/${ev.code}/register`, { name: 'Bob', email: uniqueEmail('b') })).statusCode).toBe(201);
    const full = await anon.post(`/api/events/${ev.code}/register`, { name: 'Cy', email: uniqueEmail('c') });
    expect(full.statusCode).toBe(409);
    expect(full.data.error.code).toBe('full');
    expect((await anon.post(`/api/events/${ev.code}/register`, { name: 'frobnicate', email: uniqueEmail('d') })).statusCode).toBe(400);

    const list = await host.client.get(`/api/meetings/${ev.code}/registrations`);
    expect(list.data.registrations.map((r: { name: string }) => r.name)).toEqual(['Ada L', 'Bob']);
    expect(list.data.registrations[0].answers).toEqual(['']);
    expect((await anon.get(`/api/meetings/${ev.code}/registrations`)).statusCode).toBe(401);
    await host.client.del(`/api/meetings/${ev.code}/registrations/${list.data.registrations[1].id}`);
    expect((await anon.get(`/api/events/${ev.code}`)).data.event.spotsLeft).toBe(1);

    const ics = await anon.get(`/api/events/${ev.code}/calendar.ics`);
    expect(ics.headers['content-type']).toMatch(/text\/calendar/);
    expect(ics.body).toContain('SUMMARY:Founders drinks');

    await host.client.patch(`/api/meetings/${ev.code}`, { registrationOpen: false });
    expect((await anon.post(`/api/events/${ev.code}/register`, { name: 'Late', email: uniqueEmail('late') })).data.error.code).toBe('closed');
  });

  it('takes a cover image from the organiser only, and only real images', async () => {
    const host = await signUp(ctx.app);
    const { code } = await newEvent(host);
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ffbf1e000502027f3d2a8e0000000049454e44ae426082', 'hex');
    const put = (who: Client, body: Buffer, type = 'image/png') =>
      ctx.app.inject({ method: 'PUT', url: `/api/meetings/${code}/cover`, payload: body, headers: { cookie: who.cookie, origin: 'http://localhost:5173', 'content-type': type } });
    expect((await put(new Client(ctx.app), png)).statusCode).toBe(401);
    expect((await put(host.client, Buffer.from('<svg onload=alert(1)>'), 'image/png')).statusCode).toBe(400);
    const ok = await put(host.client, png);
    expect(ok.statusCode).toBe(200);
    const url = ok.json().coverUrl as string;
    expect(url).toMatch(/\/cover\?v=1$/);
    const img = await ctx.app.inject({ method: 'GET', url });
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.rawPayload.equals(png)).toBe(true);
    expect((await new Client(ctx.app).get(`/api/events/${code}`)).data.event.coverUrl).toBe(url);
  });

  it('gives co-hosts host controls, and tells speakers and sponsors their role when they join', async () => {
    const host = await signUp(ctx.app, 'Hannah Host');
    const co = await signUp(ctx.app, 'Cora Cohost');
    const sp = await signUp(ctx.app, 'Sam Speaker');
    const spon = await signUp(ctx.app, 'Sid Sponsor');
    const { code } = await newEvent(host, { cohostEmails: [co.email], presenterEmails: [sp.email], sponsorEmails: [spon.email], waitingRoom: true });

    const cj = await co.client.post(`/api/meetings/${code}/join`);
    expect(cj.data).toMatchObject({ isHost: true, role: 'cohost', isPresenter: true });
    expect((await co.client.post(`/api/meetings/${code}/participants/g_abcdefabcdef1234/mute`)).statusCode).toBe(200);
    expect((await co.client.get(`/api/meetings/${code}/registrations`)).statusCode).toBe(200);

    const sj = await sp.client.post(`/api/meetings/${code}/join`);
    expect(sj.data).toMatchObject({ isHost: false, role: 'speaker', isPresenter: true });
    const pj = await spon.client.post(`/api/meetings/${code}/join`);
    expect(pj.data).toMatchObject({ isHost: false, role: 'sponsor', isPresenter: false });
    expect(ctx.media.grants.at(-1)!.metadata).toMatchObject({ role: 'sponsor' });
    expect((await spon.client.post(`/api/meetings/${code}/participants/g_abcdefabcdef1234/mute`)).statusCode).toBe(403);

    // Everyone else still waits at the door.
    const other = await signUp(ctx.app);
    expect((await other.client.post(`/api/meetings/${code}/join`)).statusCode).toBe(202);
  });
});
