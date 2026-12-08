import { Document, NodeIO } from '@gltf-transform/core';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb } from '../src/db/client.js';
import { organizations } from '../src/db/schema.js';
import { checkModel, ModelError } from '../src/services/models.js';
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

/** A one-triangle GLB, made the way an exporter would. */
async function triangleGlb(opts: { extras?: boolean } = {}): Promise<Buffer> {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const pos = doc.createAccessor().setType('VEC3').setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0])).setBuffer(buffer);
  const prim = doc.createPrimitive().setAttribute('POSITION', pos);
  const mesh = doc.createMesh('tri').addPrimitive(prim);
  const node = doc.createNode('tri').setMesh(mesh);
  if (opts.extras) node.setExtras({ secret: 'stripped' });
  doc.createScene().addChild(node);
  return Buffer.from(await new NodeIO().writeBinary(doc));
}

describe('model checks', () => {
  it('accepts a clean GLB and counts its triangles', async () => {
    const r = await checkModel(await triangleGlb({ extras: true }));
    expect(r.triangles).toBe(1);
    expect(r.glb.toString('latin1', 0, 4)).toBe('glTF');
    expect(r.glb.includes(Buffer.from('stripped'))).toBe(false);
  });

  it('refuses things that are not GLB, and GLBs that reach outside themselves', async () => {
    await expect(checkModel(Buffer.from('solid cube\nendsolid'))).rejects.toBeInstanceOf(ModelError);
    // Rewrite the JSON chunk so the buffer points at a URL.
    const glb = await triangleGlb();
    const len = glb.readUInt32LE(12);
    const json = JSON.parse(glb.subarray(20, 20 + len).toString('utf8'));
    json.images = [{ uri: 'https://example.com/tracker.png' }];
    let text = JSON.stringify(json);
    while ((text.length % 4) !== 0) text += ' ';
    const jsonBuf = Buffer.from(text);
    const rest = glb.subarray(20 + len);
    const out = Buffer.alloc(20 + jsonBuf.length + rest.length);
    glb.copy(out, 0, 0, 12);
    out.writeUInt32LE(out.length, 8);
    out.writeUInt32LE(jsonBuf.length, 12);
    out.writeUInt32LE(0x4e4f534a, 16);
    jsonBuf.copy(out, 20);
    rest.copy(out, 20 + jsonBuf.length);
    await expect(checkModel(out)).rejects.toThrow(/outside itself/);
  });
});

describe('exhibitor booths', () => {
  it('lets the host assign booths, staff dress them, and nobody else change them', async () => {
    const host = await signUp(ctx.app, 'Hana Host');
    await db.update(organizations).set({ plan: 'host', subscriptionStatus: 'active' }).where(eq(organizations.id, host.orgId));
    const { data } = await host.client.post(`/api/orgs/${host.orgId}/meetings`, { title: 'Rooftop expo', venueId: 'rooftop' });
    const code = data.meeting.code as string;
    const staff = await signUp(ctx.app, 'Sam Staff');
    const visitor = await signUp(ctx.app, 'Vic Visitor');

    // The Host plan includes two booths, and only the venue's booth slots exist.
    const three = ['p1', 'p2', 'p3'].map((slot) => ({ slot, name: `Co ${slot}` }));
    expect((await host.client.req('PUT', `/api/meetings/${code}/exhibitors`, { exhibitors: three })).data.error.code).toBe('booth_limit');
    expect((await host.client.req('PUT', `/api/meetings/${code}/exhibitors`, { exhibitors: [{ slot: 'x9', name: 'Nope' }] })).data.error.code).toBe('unknown_booth');
    const assigned = await host.client.req('PUT', `/api/meetings/${code}/exhibitors`, {
      exhibitors: [{ slot: 'p1', name: 'Widget Co', color: '#ff6600', link: 'widget.example', staffEmails: [staff.email] }],
    });
    expect(assigned.statusCode).toBe(200);
    expect(assigned.data.exhibitors[0].link).toBe('https://widget.example/');

    // Staff see their booth without joining; a visitor must be in the event.
    const seen = await staff.client.get(`/api/meetings/${code}/booths`);
    expect(seen.data.booths[0]).toMatchObject({ slot: 'p1', name: 'Widget Co', staff: true });
    expect((await visitor.client.get(`/api/meetings/${code}/booths`)).statusCode).toBe(403);

    // Staff upload a model: it's checked, stored by hash, put on show, and broadcast.
    const glb = await triangleGlb();
    const up = await staff.client.req('POST', `/api/meetings/${code}/booths/p1/models?name=Widget.glb`, glb, { 'content-type': 'model/gltf-binary' });
    expect(up.statusCode).toBe(200);
    const model = up.data.booth.models[0];
    expect(model).toMatchObject({ name: 'Widget', onShow: true, triangles: 1 });
    expect(ctx.media.calls.some((c) => c.op === 'sendData' && (c.args[2] as { t: string }).t === 'booth')).toBe(true);
    const asset = await visitor.client.get(`/api/booth-assets/${model.hash}`);
    expect(asset.headers['content-type']).toBe('model/gltf-binary');
    expect(asset.headers['x-content-type-options']).toBe('nosniff');

    const junk = await staff.client.req('POST', `/api/meetings/${code}/booths/p1/models`, Buffer.from('not a model'), { 'content-type': 'model/gltf-binary' });
    expect(junk.data.error.code).toBe('bad_model');

    // Staff run the TV; a visitor can't, even with a forged request.
    const tv = await staff.client.req('PUT', `/api/meetings/${code}/booths/p1`, { tv: { mode: 'manual', index: 2 } });
    expect(tv.data.booth.tv).toMatchObject({ mode: 'manual', index: 2 });
    expect((await visitor.client.req('PUT', `/api/meetings/${code}/booths/p1`, { tv: { index: 0 } })).statusCode).toBe(403);
    expect((await visitor.client.req('POST', `/api/meetings/${code}/booths/p1/deck`, Buffer.from('%PDF-1.4'), { 'content-type': 'application/pdf' })).statusCode).toBe(403);

    // Reassigning keeps the booth's models; removing the exhibitor clears it.
    const again = await host.client.req('PUT', `/api/meetings/${code}/exhibitors`, { exhibitors: [{ slot: 'p1', name: 'Widget Co Ltd', staffEmails: [staff.email] }] });
    expect(again.data.exhibitors[0].models).toHaveLength(1);
    expect((await host.client.req('PUT', `/api/meetings/${code}/exhibitors`, { exhibitors: [] })).data.exhibitors).toHaveLength(0);
  });
});
