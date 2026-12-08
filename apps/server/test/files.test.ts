import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { purgeEventFiles } from '../src/services/retention.js';
import { createDb } from '../src/db/client.js';
import { eventFiles, meetings } from '../src/db/schema.js';
import { cleanFileName } from '../src/routes/files.js';
import { uniqueName, zipStream } from '../src/lib/zip.js';
import { Client, createTestApp, signUp, uniqueEmail, type TestCtx } from './helpers.js';

let ctx: TestCtx;
beforeAll(async () => {
  // No LibreOffice here: PowerPoint uploads are still kept, they just can't go on a screen.
  ctx = await createTestApp({ SOFFICE_PATH: '/nonexistent/soffice' });
});
afterAll(async () => {
  await ctx.close();
});

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b40000000049454e44ae426082', 'hex');
const PPTX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]);

async function setPlan(orgId: string, plan: string) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query("update organizations set plan = $1, subscription_status = 'active' where id = $2", [plan, orgId]);
  await client.end();
}

async function newEvent(host: Awaited<ReturnType<typeof signUp>>, body: Record<string, unknown> = {}) {
  const res = await host.client.post(`/api/orgs/${host.orgId}/meetings`, { title: 'Design sprint', scheduledStart: new Date(Date.now() + 3600000).toISOString(), ...body });
  expect(res.statusCode).toBe(201);
  return res.data.meeting.code as string;
}

function upload(code: string, name: string, data: Buffer, headers: Record<string, string> = {}, kind?: string) {
  return ctx.app.inject({
    method: 'POST',
    url: `/api/meetings/${code}/files?name=${encodeURIComponent(name)}${kind ? `&kind=${kind}` : ''}`,
    payload: data,
    headers: { 'content-type': 'application/octet-stream', origin: 'http://localhost:5173', ...headers },
  });
}

describe('event files', () => {
  it('lets the host and speakers pre-load decks before the doors open, but not the public', async () => {
    const host = await signUp(ctx.app);
    const speaker = await signUp(ctx.app, 'Grace Hopper');
    const code = await newEvent(host, { presenterEmails: [speaker.email] });

    const up = await upload(code, 'Keynote.pdf', PDF, { cookie: host.client.cookie });
    expect(up.statusCode).toBe(201);
    expect(up.json().file).toMatchObject({ name: 'Keynote.pdf', kind: 'slides', showable: true, screenType: 'pdf', canDelete: true });

    const mine = await upload(code, 'Talk.pdf', PDF, { cookie: speaker.client.cookie });
    expect(mine.statusCode).toBe(201);

    // A stranger can't upload or list.
    const stranger = await signUp(ctx.app, 'Mallory');
    expect((await upload(code, 'x.pdf', PDF, { cookie: stranger.client.cookie })).statusCode).toBe(403);
    expect((await stranger.client.get(`/api/meetings/${code}/files`)).statusCode).toBe(403);
    expect((await new Client(ctx.app).get(`/api/meetings/${code}/files/${up.json().file.id}`)).statusCode).toBe(404);

    const list = await speaker.client.get(`/api/meetings/${code}/files`);
    expect(list.data.files.map((f: { name: string }) => f.name)).toEqual(['Keynote.pdf', 'Talk.pdf']);
    expect(list.data.canUpload).toBe(true);
    expect(list.data.canManage).toBe(false);
    // Speakers can delete their own deck but not the host's.
    expect(list.data.files[0].canDelete).toBe(false);
    expect(list.data.files[1].canDelete).toBe(true);
    expect((await speaker.client.del(`/api/meetings/${code}/files/${up.json().file.id}`)).statusCode).toBe(403);
  });

  it('checks file types by their bytes and cleans names', async () => {
    const host = await signUp(ctx.app);
    const code = await newEvent(host);
    const c = { cookie: host.client.cookie };
    expect((await upload(code, 'evil.exe', Buffer.from('MZ'), c)).json().error.code).toBe('file_type');
    expect((await upload(code, 'fake.pdf', Buffer.from('<html>'), c)).json().error.code).toBe('file_type');
    expect((await upload(code, 'photo.png', PDF, c)).json().error.code).toBe('file_type');
    const ok = await upload(code, '../../etc/Board photo.png', PNG, c);
    expect(ok.statusCode).toBe(201);
    expect(ok.json().file).toMatchObject({ name: 'Board photo.png', kind: 'image', screenType: 'image' });
    expect(cleanFileName('a/b\\c:"d"<e>.pdf')).toBe('cde.pdf');
    expect(cleanFileName('')).toBe('file');
  });

  it('keeps a PowerPoint deck even when this server cannot convert it', async () => {
    const host = await signUp(ctx.app);
    const code = await newEvent(host);
    const res = await upload(code, 'Deck.pptx', PPTX, { cookie: host.client.cookie });
    expect(res.statusCode).toBe(201);
    expect(res.json().file).toMatchObject({ kind: 'slides', showable: false, screenType: null });
    expect(res.json().warning).toMatch(/can't go on a screen/);
    const view = await host.client.get(`/api/meetings/${code}/files/${res.json().file.id}/view`);
    expect(view.statusCode).toBe(400);
  });

  it('lets people in the live room share files and drive the screens, and late arrivals see them', async () => {
    const host = await signUp(ctx.app);
    const code = await newEvent(host);
    const guestA = new Client(ctx.app);
    const a = await guestA.post(`/api/meetings/${code}/join`, { displayName: 'Ana' });
    expect(a.statusCode).toBe(200);
    const tokenA = { 'x-mingle-token': a.data.token };

    const deck = await upload(code, 'Ideas.pdf', PDF, tokenA);
    expect(deck.statusCode).toBe(201);
    const fileId = deck.json().file.id;

    // The stage isn't roped off, so anyone in the room may use the big screen; pods are open to all.
    const put = (screen: string, body: unknown, headers: Record<string, string>) =>
      ctx.app.inject({ method: 'PUT', url: `/api/meetings/${code}/screens/${screen}`, payload: body as object, headers: { origin: 'http://localhost:5173', ...headers } });
    expect((await put('podA', { fileId, page: 3 }, tokenA)).statusCode).toBe(200);
    expect((await put('main', { fileId, page: 0 }, tokenA)).statusCode).toBe(200);
    // Breakout room ids come from the venue; anything not shaped like one is refused.
    expect((await put('not%20a%20room', { fileId, page: 0 }, tokenA)).statusCode).toBe(404);
    expect((await put('podA', { fileId, page: 1 }, {})).statusCode).toBe(403);

    const b = await new Client(ctx.app).post(`/api/meetings/${code}/join`, { displayName: 'Ben' });
    const screens = await ctx.app.inject({ method: 'GET', url: `/api/meetings/${code}/screens`, headers: { 'x-mingle-token': b.data.token } });
    expect(screens.json().screens.podA).toMatchObject({ fileId, page: 3, by: 'Ana' });
    expect(screens.json().screens.main).toMatchObject({ fileId, page: 0 });

    // Clearing a screen.
    expect((await put('main', { fileId: null }, tokenA)).json().state).toBeNull();
    // Deleting the file takes it off every screen.
    const del = await ctx.app.inject({ method: 'DELETE', url: `/api/meetings/${code}/files/${fileId}`, headers: { origin: 'http://localhost:5173', ...tokenA } });
    expect(del.statusCode).toBe(200);
    const after = await ctx.app.inject({ method: 'GET', url: `/api/meetings/${code}/screens`, headers: { 'x-mingle-token': b.data.token } });
    expect(after.json().screens).toEqual({});
  });

  it('keeps the big screen for presenters when the stage is roped off', async () => {
    const host = await signUp(ctx.app);
    const speaker = await signUp(ctx.app, 'Grace Hopper');
    const code = await newEvent(host, { presenterEmails: [speaker.email] });
    const deck = await upload(code, 'Talk.pdf', PDF, { cookie: speaker.client.cookie });
    const fileId = deck.json().file.id;
    const guest = await new Client(ctx.app).post(`/api/meetings/${code}/join`, { displayName: 'Heckler' });
    const sp = await speaker.client.post(`/api/meetings/${code}/join`);
    const put = (token: string) =>
      ctx.app.inject({ method: 'PUT', url: `/api/meetings/${code}/screens/main`, payload: { fileId, page: 1 }, headers: { origin: 'http://localhost:5173', 'x-mingle-token': token } });
    expect((await put(guest.data.token)).statusCode).toBe(403);
    expect((await put(sp.data.token)).statusCode).toBe(200);
  });

  it('gives the debrief pack to attendees and verified registrants, as a zip', async () => {
    const host = await signUp(ctx.app);
    await setPlan(host.orgId, 'host');
    const code = await newEvent(host, { title: 'Founders: day 1' });
    const c = { cookie: host.client.cookie };
    await upload(code, 'Deck.pdf', PDF, c);
    await upload(code, 'Deck.pdf', PDF, c);
    await upload(code, 'Pod A whiteboard.png', PNG, c, 'whiteboard');
    const hidden = await upload(code, 'Speaker notes.txt', Buffer.from('private'), c);
    expect((await host.client.patch(`/api/meetings/${code}/files/${hidden.json().file.id}`, { inDebrief: false })).statusCode).toBe(200);

    // A guest who attended keeps access after the event through their guest cookie.
    const guest = new Client(ctx.app);
    const joined = await guest.post(`/api/meetings/${code}/join`, { displayName: 'Guest Gail' });
    expect(joined.statusCode).toBe(200);
    await host.client.post(`/api/meetings/${code}/end`);
    const list = await guest.get(`/api/meetings/${code}/files`);
    expect(list.statusCode).toBe(200);
    expect(list.data.files.map((f: { name: string }) => f.name)).toEqual(['Deck.pdf', 'Deck.pdf', 'Pod A whiteboard.png']);
    expect(list.data.canUpload).toBe(false);
    expect(list.data.debrief).toMatchObject({ enabled: true, canDownload: true, count: 3 });
    // Hidden files are not downloadable by delegates.
    expect((await guest.get(`/api/meetings/${code}/files/${hidden.json().file.id}`)).statusCode).toBe(404);

    const zip = await guest.get(`/api/meetings/${code}/debrief.zip`);
    expect(zip.statusCode).toBe(200);
    expect(zip.headers['content-type']).toBe('application/zip');
    const dir = mkdtempSync(path.join(tmpdir(), 'mingle-zip-'));
    const file = path.join(dir, 'pack.zip');
    writeFileSync(file, zip.rawPayload);
    execFileSync('unzip', ['-tq', file]);
    const names = execFileSync('unzip', ['-Z1', file]).toString().trim().split('\n');
    expect(names).toEqual([
      'Founders day 1 debrief/About this pack.txt',
      'Founders day 1 debrief/Slides/Deck.pdf',
      'Founders day 1 debrief/Slides/Deck (2).pdf',
      'Founders day 1 debrief/Whiteboards/Pod A whiteboard.png',
    ]);

    // Someone who registered, signed in with a verified email.
    const reg = await signUp(ctx.app, 'Rita Registrant');
    // Registration closes when the event ends, so register directly.
    const { db, pool } = createDb(process.env.DATABASE_URL!);
    const [m] = await db.select({ id: meetings.id }).from(meetings).where(eq(meetings.code, code));
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    await client.query('insert into registrations (meeting_id, name, email) values ($1, $2, $3)', [m!.id, 'Rita', reg.email]);
    expect((await reg.client.get(`/api/meetings/${code}/files`)).statusCode).toBe(403);
    await client.query('update users set email_verified_at = now() where id = $1', [reg.userId]);
    expect((await reg.client.get(`/api/meetings/${code}/files`)).statusCode).toBe(200);
    await client.end();

    // Nobody else.
    expect((await new Client(ctx.app).get(`/api/meetings/${code}/debrief.zip`)).statusCode).toBe(403);
    const other = await signUp(ctx.app, 'Otto');
    expect((await other.client.get(`/api/meetings/${code}/debrief.zip`)).statusCode).toBe(403);
    await pool.end();
  });

  it('keeps the debrief pack for paid plans, but slides still work on Free', async () => {
    const host = await signUp(ctx.app);
    const code = await newEvent(host);
    expect((await upload(code, 'Deck.pdf', PDF, { cookie: host.client.cookie })).statusCode).toBe(201);
    const guest = new Client(ctx.app);
    const joined = await guest.post(`/api/meetings/${code}/join`, { displayName: 'Gail' });
    // In the room: the deck is there for the screens.
    const inRoom = await ctx.app.inject({ method: 'GET', url: `/api/meetings/${code}/files`, headers: { 'x-mingle-token': joined.data.token } });
    expect(inRoom.json().files).toHaveLength(1);
    expect(inRoom.json().debrief.enabled).toBe(false);
    // Afterwards: no pack on Free.
    await host.client.post(`/api/meetings/${code}/end`);
    const after = await guest.get(`/api/meetings/${code}/files`);
    expect(after.statusCode).toBe(403);
    expect(after.data.error.message).toMatch(/no debrief pack/);
    expect((await guest.get(`/api/meetings/${code}/debrief.zip`)).statusCode).toBe(403);
    // The organiser still sees their files.
    expect((await host.client.get(`/api/meetings/${code}/files`)).data.files).toHaveLength(1);
  });

  it('enforces the event storage allowance', async () => {
    const host = await signUp(ctx.app);
    const code = await newEvent(host);
    const { db, pool } = createDb(process.env.DATABASE_URL!);
    const [m] = await db.select({ id: meetings.id }).from(meetings).where(eq(meetings.code, code));
    // Pretend the event is nearly full.
    await db.insert(eventFiles).values({ meetingId: m!.id, name: 'big.pdf', kind: 'slides', mime: 'application/pdf', bytes: 500 * 1024 * 1024 - 10, data: PDF, uploaderIdentity: 'x', uploaderName: 'x' });
    const res = await upload(code, 'one-more.pdf', PDF, { cookie: host.client.cookie });
    expect(res.statusCode).toBe(402);
    expect(res.json().error.code).toBe('storage_limit');
    await pool.end();
  });

  it('deletes files once the plan’s keep period after the event has passed', async () => {
    const host = await signUp(ctx.app);
    const code = await newEvent(host);
    await upload(code, 'Old.pdf', PDF, { cookie: host.client.cookie });
    const { db, pool } = createDb(process.env.DATABASE_URL!);
    const [m] = await db.select({ id: meetings.id }).from(meetings).where(eq(meetings.code, code));
    await db.update(meetings).set({ status: 'ended', endedAt: new Date(Date.now() - 29 * 86400000) }).where(eq(meetings.id, m!.id));
    await purgeEventFiles(db);
    expect(await db.select({ id: eventFiles.id }).from(eventFiles).where(eq(eventFiles.meetingId, m!.id))).toHaveLength(1);
    await db.update(meetings).set({ endedAt: new Date(Date.now() - 31 * 86400000) }).where(eq(meetings.id, m!.id));
    await purgeEventFiles(db);
    expect(await db.select({ id: eventFiles.id }).from(eventFiles).where(eq(eventFiles.meetingId, m!.id))).toHaveLength(0);
    await pool.end();
  });
});

describe('zip writer', () => {
  it('writes a valid archive and de-duplicates names', async () => {
    const chunks: Buffer[] = [];
    const taken = new Set<string>();
    const entries = ['a.txt', 'a.txt', 'A.txt', 'ü.txt'].map((n, i) => ({ name: uniqueName(n, taken), data: Buffer.from(`file ${i}`) }));
    for await (const c of zipStream(entries)) chunks.push(c);
    const dir = mkdtempSync(path.join(tmpdir(), 'mingle-zip-'));
    const file = path.join(dir, 'x.zip');
    writeFileSync(file, Buffer.concat(chunks));
    execFileSync('unzip', ['-tq', file]);
    expect(execFileSync('unzip', ['-p', file, 'a (2).txt']).toString()).toBe('file 1');
    expect(entries.map((e) => e.name)).toEqual(['a.txt', 'a (2).txt', 'A (3).txt', 'ü.txt']);
  });
});

void uniqueEmail;
