import { createHash } from 'node:crypto';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { boothAssets, cardExchanges, exhibitors, users, type BoothModel, type BoothTv } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { requireUser } from '../lib/auth.js';
import { badRequest, forbidden, HttpError, notFound } from '../lib/errors.js';
import { maskText } from '../lib/filter.js';
import { cardInput } from '../lib/passport.js';
import { entitlementsFor } from '../services/entitlements.js';
import { roomNameFor } from '../services/livekit.js';
import { checkModelIsolated, MAX_MODEL_UPLOAD, ModelError } from '../services/models.js';
import { PLINTHS } from '../venues.js';
import { eventBooths, eventVenueInfo } from '../services/venues.js';
import { loadMeeting } from './meetings.js';

/** Data-message topic for booth state. Clients apply it only when it comes from the server. */
export const BOOTH_TOPIC = 'mingle-booth';
export const MAX_MODELS_PER_BOOTH = 6;
const MAX_DECK_BYTES = 40 * 1024 * 1024;
const HASH_RE = /^[0-9a-f]{64}$/;
const COLOR_RE = /^#[0-9a-f]{6}$/i;

const newTv = (): BoothTv => ({ mode: 'loop', deck: null, deckName: '', seconds: 8, loopStart: Date.now(), index: 0, changedAt: 0 });

const exhibitorInput = z.object({
  slot: z.string().min(1).max(40),
  name: z.string().trim().min(1).max(60),
  color: z.string().regex(COLOR_RE).default('#5b6170'),
  tagline: z.string().trim().max(120).default(''),
  link: z.string().trim().max(300).default(''),
  staffEmails: z.array(z.string().trim().toLowerCase().email()).max(20).default([]),
});

const boothUpdate = z.object({
  tagline: z.string().trim().max(120).optional(),
  link: z.string().trim().max(300).optional(),
  tv: z
    .object({
      mode: z.enum(['loop', 'manual']).optional(),
      seconds: z.number().int().min(4).max(60).optional(),
      index: z.number().int().min(0).max(999).optional(),
    })
    .optional(),
  /** The booth's models in display order. Leaving one out deletes it from the booth. */
  models: z
    .array(z.object({ hash: z.string().regex(HASH_RE), caption: z.string().trim().max(200).default(''), onShow: z.boolean() }))
    .max(MAX_MODELS_PER_BOOTH)
    .optional(),
});

/** Only http(s) links, so a booth link can't run script. */
function cleanLink(link: string): string {
  if (!link) return '';
  try {
    const url = new URL(/^https?:\/\//i.test(link) ? link : `https://${link}`);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : '';
  } catch {
    return '';
  }
}

type ExhibitorRow = typeof exhibitors.$inferSelect;

/** What everyone at the event may see about a booth. Staff emails stay private. */
function serializeBooth(e: ExhibitorRow, staff: boolean) {
  return {
    slot: e.slot,
    name: e.name,
    color: e.color,
    tagline: e.tagline,
    link: e.link,
    tv: e.tv,
    models: e.models,
    /** Whether the person asking may change this booth. */
    staff,
    ...(staff ? { staffEmails: e.staffEmails } : {}),
  };
}

/**
 * Exhibitor booths: who has which booth (set by the host), and what each
 * booth shows (set by its staff). Every change goes through here, is checked,
 * saved, and broadcast to the room from the server, so a visitor can't forge
 * a booth's slides or models. See docs/VENUES.md, "Exhibitor booth".
 */
export const boothRoutes: FastifyPluginAsync = async (app) => {
  const { db, media, blockedWords } = app.deps;
  const mask = (s: string) => maskText(s, blockedWords);

  const isStaff = (e: ExhibitorRow, isHost: boolean, email: string | undefined) => isHost || Boolean(email && e.staffEmails.includes(email.toLowerCase()));

  /** The booth and the access check every staff action shares. */
  const staffBooth = async (req: FastifyRequest<{ Params: { code: string; slot: string } }>) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    const [e] = await db.select().from(exhibitors).where(and(eq(exhibitors.meetingId, access.meeting.id), eq(exhibitors.slot, req.params.slot)));
    if (!e) throw notFound('No exhibitor has that booth');
    if (!isStaff(e, access.isHost, user.email)) throw forbidden('Only this booth’s staff can change it');
    return { access, user, booth: e };
  };

  const broadcast = (code: string, e: ExhibitorRow) => media.sendData(roomNameFor(code), BOOTH_TOPIC, { t: 'booth', booth: serializeBooth(e, false) });

  const save = async (code: string, id: string, set: Partial<ExhibitorRow>) => {
    const [row] = await db.update(exhibitors).set({ ...set, updatedAt: new Date() }).where(eq(exhibitors.id, id)).returning();
    await broadcast(code, row!);
    return row!;
  };

  const storeAsset = async (kind: 'model' | 'deck', mime: string, data: Buffer) => {
    const hash = createHash('sha256').update(data).digest('hex');
    await db.insert(boothAssets).values({ hash, kind, mime, size: data.length, data }).onConflictDoNothing();
    return hash;
  };

  // ----- Reading -----

  /** Every booth at the event. People inside prove it with their join token; hosts and staff with their account. */
  app.get<{ Params: { code: string } }>('/meetings/:code/booths', async (req) => {
    const access = await loadMeeting(db, req.params.code, req.user);
    const rows = await db.select().from(exhibitors).where(eq(exhibitors.meetingId, access.meeting.id));
    const email = req.user?.email;
    const anyStaff = rows.some((e) => isStaff(e, access.isHost, email));
    if (!anyStaff) {
      const token = req.headers['x-mingle-token'];
      const grant = typeof token === 'string' ? await media.verifyJoinToken(token) : null;
      if (!grant || grant.room !== roomNameFor(access.meeting.code)) throw forbidden('Join the event to see its booths');
    }
    return { serverTime: Date.now(), booths: rows.map((e) => serializeBooth(e, isStaff(e, access.isHost, email))) };
  });

  /** A booth file by hash. Hashes are unguessable and the content can't change, so it is cached forever. */
  app.get<{ Params: { hash: string } }>('/booth-assets/:hash', async (req, reply) => {
    if (!HASH_RE.test(req.params.hash)) throw notFound();
    const [a] = await db.select().from(boothAssets).where(eq(boothAssets.hash, req.params.hash));
    if (!a) throw notFound();
    return reply
      .header('Content-Type', a.mime)
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Disposition', 'attachment')
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .send(a.data);
  });

  // ----- The host assigns booths -----

  app.get<{ Params: { code: string } }>('/meetings/:code/exhibitors', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    if (!access.isHost) throw forbidden('Only the host can see exhibitors');
    const rows = await db.select().from(exhibitors).where(eq(exhibitors.meetingId, access.meeting.id));
    return { exhibitors: rows.map((e) => serializeBooth(e, true)) };
  });

  /** Replace the event's exhibitor list. Booths that stay keep their slides and models. */
  app.put<{ Params: { code: string } }>('/meetings/:code/exhibitors', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    if (!access.isHost) throw forbidden('Only the host can assign booths');
    const { exhibitors: list } = z.object({ exhibitors: z.array(exhibitorInput).max(200) }).parse(req.body ?? {});
    const venue = await eventVenueInfo(db, access.meeting);
    const slots = new Set((venue?.booths ?? []).map((b) => b.id));
    for (const x of list) if (!slots.has(x.slot)) throw badRequest(`${venue?.name ?? 'This venue'} has no booth "${x.slot}"`, 'unknown_booth');
    if (new Set(list.map((x) => x.slot)).size !== list.length) throw badRequest('Each booth can only have one exhibitor', 'duplicate_booth');
    const ent = await entitlementsFor(db, access.meeting, access.org);
    const limit = ent.limits.sponsorsPerEvent;
    if (limit !== null && list.length > limit) {
      throw new HttpError(403, 'booth_limit', limit === 0 ? 'Exhibitor booths come with the Host and Pro plans.' : `This event's plan includes ${limit} exhibitor booth${limit === 1 ? '' : 's'}.`);
    }
    await db.transaction(async (tx) => {
      const keep = list.map((x) => x.slot);
      await tx.delete(exhibitors).where(keep.length ? and(eq(exhibitors.meetingId, access.meeting.id), notInArray(exhibitors.slot, keep)) : eq(exhibitors.meetingId, access.meeting.id));
      for (const x of list) {
        const values = { name: mask(x.name), color: x.color.toLowerCase(), tagline: mask(x.tagline), link: cleanLink(x.link), staffEmails: [...new Set(x.staffEmails)], updatedAt: new Date() };
        await tx
          .insert(exhibitors)
          .values({ meetingId: access.meeting.id, slot: x.slot, tv: newTv(), ...values })
          .onConflictDoUpdate({ target: [exhibitors.meetingId, exhibitors.slot], set: values });
      }
    });
    const rows = await db.select().from(exhibitors).where(eq(exhibitors.meetingId, access.meeting.id));
    for (const e of rows) await broadcast(access.meeting.code, e);
    await audit(db, req, { orgId: access.org.id, actorId: user.id, action: 'meeting.exhibitors_updated', target: access.meeting.code, metadata: { count: rows.length } });
    return { exhibitors: rows.map((e) => serializeBooth(e, true)) };
  });

  // ----- Staff run their booth -----

  app.put<{ Params: { code: string; slot: string } }>('/meetings/:code/booths/:slot', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, async (req) => {
    const { access, booth } = await staffBooth(req);
    const body = boothUpdate.parse(req.body ?? {});
    const set: Partial<ExhibitorRow> = {};
    if (body.tagline !== undefined) set.tagline = mask(body.tagline);
    if (body.link !== undefined) set.link = cleanLink(body.link);
    if (body.tv) {
      const tv = { ...booth.tv };
      if (body.tv.seconds !== undefined) tv.seconds = body.tv.seconds;
      if (body.tv.mode !== undefined && body.tv.mode !== tv.mode) {
        tv.mode = body.tv.mode;
        if (tv.mode === 'loop') tv.loopStart = Date.now();
      }
      if (body.tv.index !== undefined) tv.index = body.tv.index;
      if (tv.mode === 'manual') tv.changedAt = Date.now();
      set.tv = tv;
    }
    if (body.models) {
      const have = new Map(booth.models.map((m) => [m.hash, m]));
      const plinths = PLINTHS[(await eventBooths(db, access.meeting)).find((b) => b.id === booth.slot)?.size ?? 'S'];
      let shown = 0;
      const models: BoothModel[] = [];
      for (const m of body.models) {
        const old = have.get(m.hash);
        if (!old || models.some((x) => x.hash === m.hash)) throw badRequest('Upload a model before showing it', 'unknown_model');
        const onShow = m.onShow && shown < plinths;
        if (onShow) shown++;
        models.push({ ...old, caption: mask(m.caption), onShow });
      }
      set.models = models;
    }
    const row = await save(access.meeting.code, booth.id, set);
    return { booth: serializeBooth(row, true) };
  });

  await app.register(async (scoped) => {
    scoped.addContentTypeParser(['model/gltf-binary', 'application/octet-stream', 'application/pdf'], { parseAs: 'buffer', bodyLimit: MAX_DECK_BYTES }, (_req, body, done) =>
      done(null, body),
    );
    const uploadOpts = { config: { rateLimit: { max: 12, timeWindow: '10 minutes' } }, bodyLimit: MAX_DECK_BYTES };

    /** Upload a 3D model (GLB). It is checked in a child process, tidied, and stored by hash. */
    scoped.post<{ Params: { code: string; slot: string }; Querystring: { name?: string } }>('/meetings/:code/booths/:slot/models', uploadOpts, async (req) => {
      const { access, user, booth } = await staffBooth(req);
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Upload a GLB model', 'no_file');
      if (req.body.length > MAX_MODEL_UPLOAD) throw badRequest('That model is over 25 MB.', 'too_big');
      if (booth.models.length >= MAX_MODELS_PER_BOOTH) throw badRequest(`A booth holds ${MAX_MODELS_PER_BOOTH} models. Remove one first.`, 'too_many_models');
      let checked;
      try {
        checked = await checkModelIsolated(req.body);
      } catch (err) {
        if (err instanceof ModelError) throw badRequest(err.message, 'bad_model');
        throw err;
      }
      const hash = await storeAsset('model', 'model/gltf-binary', checked.glb);
      if (booth.models.some((m) => m.hash === hash)) return { booth: serializeBooth(booth, true) };
      const plinths = PLINTHS[(await eventBooths(db, access.meeting)).find((b) => b.id === booth.slot)?.size ?? 'S'];
      const name = mask((req.query.name ?? 'Model').replace(/\.(glb|gltf|stl|obj)$/i, '').slice(0, 60)) || 'Model';
      const models = [...booth.models, { hash, name, caption: '', onShow: booth.models.filter((m) => m.onShow).length < plinths, triangles: checked.triangles }];
      const row = await save(access.meeting.code, booth.id, { models });
      await audit(db, req, { orgId: access.org.id, actorId: user.id, action: 'booth.model_uploaded', target: access.meeting.code, metadata: { slot: booth.slot, hash, triangles: checked.triangles } });
      return { booth: serializeBooth(row, true) };
    });

    /** Upload the booth TV's deck (a PDF; PowerPoint is converted by /slides/convert first). It starts looping. */
    scoped.post<{ Params: { code: string; slot: string }; Querystring: { name?: string } }>('/meetings/:code/booths/:slot/deck', uploadOpts, async (req) => {
      const { access, user, booth } = await staffBooth(req);
      if (!Buffer.isBuffer(req.body) || req.body.length < 5 || req.body.toString('latin1', 0, 5) !== '%PDF-') throw badRequest('Upload a PDF deck', 'bad_deck');
      const hash = await storeAsset('deck', 'application/pdf', req.body);
      const deckName = mask((req.query.name ?? 'Slides').replace(/\.(pdf|pptx?)$/i, '').slice(0, 80));
      const row = await save(access.meeting.code, booth.id, { tv: { ...booth.tv, deck: hash, deckName, mode: 'loop', loopStart: Date.now(), index: 0 } });
      await audit(db, req, { orgId: access.org.id, actorId: user.id, action: 'booth.deck_uploaded', target: access.meeting.code, metadata: { slot: booth.slot, hash } });
      return { booth: serializeBooth(row, true) };
    });
  });

  app.delete<{ Params: { code: string; slot: string } }>('/meetings/:code/booths/:slot/deck', async (req) => {
    const { access, booth } = await staffBooth(req);
    const row = await save(access.meeting.code, booth.id, { tv: { ...booth.tv, deck: null, deckName: '' } });
    return { booth: serializeBooth(row, true) };
  });

  // ----- The card bowl -----

  /** Drop your card in a booth's bowl: every staff member with an account gets it in their connections book. */
  app.post<{ Params: { code: string; slot: string } }>('/meetings/:code/booths/:slot/card', { config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async (req) => {
    const access = await loadMeeting(db, req.params.code, req.user);
    const token = req.headers['x-mingle-token'];
    const grant = typeof token === 'string' ? await media.verifyJoinToken(token) : null;
    if (!grant || grant.room !== roomNameFor(access.meeting.code)) throw forbidden('Join the event to drop your card');
    const [booth] = await db.select().from(exhibitors).where(and(eq(exhibitors.meetingId, access.meeting.id), eq(exhibitors.slot, req.params.slot)));
    if (!booth) throw notFound('No exhibitor has that booth');
    const { card: c } = z.object({ card: cardInput }).parse(req.body ?? {});
    const staff = booth.staffEmails.length
      ? await db.select({ id: users.id }).from(users).where(inArray(sql`lower(${users.email})`, booth.staffEmails))
      : [];
    const fromUserId = grant.identity.startsWith('u_') ? grant.identity.slice(2) : null;
    const fromUser = fromUserId && /^[0-9a-f-]{36}$/.test(fromUserId) ? ((await db.select({ id: users.id }).from(users).where(eq(users.id, fromUserId)))[0]?.id ?? null) : null;
    const card = {
      name: mask(c.name),
      tag: mask(c.tag),
      goal: mask(c.goal),
      contact: c.contact,
      pronouns: mask(c.pronouns),
      linkedin: c.linkedin,
      color: c.color ?? null,
      look: c.look ?? null,
    };
    const to = staff.map((s) => `u_${s.id}`).filter((id) => id !== grant.identity);
    for (const s of staff) {
      const toIdentity = `u_${s.id}`;
      if (toIdentity === grant.identity) continue;
      await db
        .insert(cardExchanges)
        .values({ meetingId: access.meeting.id, fromIdentity: grant.identity, fromUserId: fromUser, toIdentity, toUserId: s.id, ...card })
        .onConflictDoUpdate({ target: [cardExchanges.meetingId, cardExchanges.fromIdentity, cardExchanges.toIdentity], set: { ...card, createdAt: new Date() } });
    }
    if (to.length) await media.sendData(roomNameFor(access.meeting.code), BOOTH_TOPIC, { t: 'lead', slot: booth.slot, card: { ...card, id: grant.identity, at: Date.now() } }, to);
    return { ok: true, staff: to.length };
  });
};
