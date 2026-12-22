import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, signUp, type TestCtx } from './helpers.js';

let ctx: TestCtx;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mingle-web-'));
beforeAll(async () => {
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><head><meta name="description" content="old" /><title>old</title></head><body>app</body></html>');
  fs.writeFileSync(path.join(dir, 'assets/app-abc123.js'), 'plain');
  fs.writeFileSync(path.join(dir, 'assets/app-abc123.js.br'), 'squashed');
  fs.writeFileSync(path.join(dir, 'share.jpg'), 'jpg');
  ctx = await createTestApp({ WEB_DIST_DIR: dir });
});
afterAll(async () => {
  await ctx.close();
  fs.rmSync(dir, { recursive: true });
});
const get = (url: string, headers: Record<string, string> = {}) => ctx.app.inject({ method: 'GET', url, headers });

describe('serving the web app', () => {
  it('keeps hashed files for good, compressed when the browser can', async () => {
    const plain = await get('/assets/app-abc123.js');
    expect(plain.body).toBe('plain');
    expect(plain.headers['cache-control']).toContain('immutable');
    const br = await get('/assets/app-abc123.js', { 'accept-encoding': 'gzip, br' });
    expect(br.headers['content-encoding']).toBe('br');
    expect(br.headers['content-type']).toContain('javascript');
    expect(br.body).toBe('squashed');
    expect(br.headers['cache-control']).toContain('immutable');
    expect((await get('/share.jpg')).headers['cache-control']).not.toContain('immutable');
  });

  it('says 404 for a script that is gone, and the page for everything else', async () => {
    expect((await get('/assets/app-old999.js')).statusCode).toBe(404);
    for (const url of ['/', '/play?ref=x', '/e/nope-nope-nope', '/app/anything']) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['content-type']).toContain('text/html');
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.body.match(/<title>/g)).toHaveLength(1);
      expect(res.body).not.toContain('content="old"');
    }
    expect((await get('/play')).body).toContain('no sign-up');
    expect((await get('/app/x')).body).toContain('noindex');
    expect((await get('/robots.txt')).body).toContain('Disallow: /api/');
  });

  it("names the event in its link preview, safely, unless it's members only", async () => {
    const host = await signUp(ctx.app);
    const { data } = await host.client.post(`/api/orgs/${host.orgId}/meetings`, { title: 'Drinks & "$& nibbles" <script>' });
    const page = (await get(`/e/${data.meeting.code}`)).body;
    expect(page).toContain('<title>Drinks &amp; &quot;$&amp; nibbles&quot; &lt;script&gt;</title>');
    expect(page).not.toContain('<script>');
    await host.client.patch(`/api/orgs/${host.orgId}`, { membersOnlyMeetings: true });
    expect((await get(`/e/${data.meeting.code}`)).body).not.toContain('nibbles');
  });
});
