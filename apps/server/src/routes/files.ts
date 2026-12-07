import { Readable } from 'node:stream';
import { and, asc, count, eq, inArray, or, sql, sum } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { eventAttendees, eventFiles, meetings, registrations, type EventFile, type Meeting, type ScreenState } from '../db/schema.js';
import type { PlanId } from '../entitlements.js';
import { entitlementsFor } from '../services/entitlements.js';
import { audit } from '../lib/audit.js';
import { badRequest, forbidden, HttpError, notFound, paymentRequired } from '../lib/errors.js';
import { maskText } from '../lib/filter.js';
import { uniqueName, zipStream } from '../lib/zip.js';
import { convertToPdf, CONVERTIBLE, type Convertible, MAX_DECK_BYTES } from '../services/convert.js';
import { roomNameFor, type JoinClaims } from '../services/livekit.js';
import { loadMeeting, readGuestIdentity } from './meetings.js';

export const MAX_FILE_BYTES = MAX_DECK_BYTES;
/** 'main' for the big screen, or the id of the breakout room (from the venue) whose screen it is. */
export type ScreenId = string;
const SCREEN_ID = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
/** No venue has anything like this many breakout rooms; it just stops the column growing without bound. */
const MAX_SCREENS = 40;

const MB = 1024 * 1024;
/**
 * How much an event can store. Generous, and never a selling point: storage is
 * cheap, so these only stop runaway uploads. An Event Pass counts as Pro.
 */
const STORAGE: Record<PlanId, { bytes: number; files: number }> = {
  free: { bytes: 500 * MB, files: 100 },
  host: { bytes: 2048 * MB, files: 500 },
  pro: { bytes: 5120 * MB, files: 1000 },
};

/** Files people may share at an event, by extension. Anything else is refused. */
const ALLOWED: Record<string, { mime: string; kind: 'slides' | 'image' | 'file' }> = {
  pdf: { mime: 'application/pdf', kind: 'slides' },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', kind: 'slides' },
  ppt: { mime: 'application/vnd.ms-powerpoint', kind: 'slides' },
  odp: { mime: 'application/vnd.oasis.opendocument.presentation', kind: 'slides' },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind: 'file' },
  doc: { mime: 'application/msword', kind: 'file' },
  odt: { mime: 'application/vnd.oasis.opendocument.text', kind: 'file' },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', kind: 'file' },
  xls: { mime: 'application/vnd.ms-excel', kind: 'file' },
  ods: { mime: 'application/vnd.oasis.opendocument.spreadsheet', kind: 'file' },
  csv: { mime: 'text/csv', kind: 'file' },
  txt: { mime: 'text/plain', kind: 'file' },
  md: { mime: 'text/markdown', kind: 'file' },
  png: { mime: 'image/png', kind: 'image' },
  jpg: { mime: 'image/jpeg', kind: 'image' },
  jpeg: { mime: 'image/jpeg', kind: 'image' },
  webp: { mime: 'image/webp', kind: 'image' },
  gif: { mime: 'image/gif', kind: 'image' },
};
export const ALLOWED_EXTENSIONS = Object.keys(ALLOWED);

const startsWith = (buf: Buffer, bytes: number[]) => bytes.every((b, i) => buf[i] === b);
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const OLE = [0xd0, 0xcf, 0x11, 0xe0];

/** Check the bytes really are what the name says, so a renamed file can't sneak through. */
function sniffOk(ext: string, buf: Buffer): boolean {
  switch (ext) {
    case 'pdf':
      return buf.subarray(0, 1024).includes('%PDF-');
    case 'pptx': case 'docx': case 'xlsx': case 'odp': case 'odt': case 'ods':
      return startsWith(buf, ZIP);
    case 'ppt': case 'doc': case 'xls':
      return startsWith(buf, OLE);
    case 'png':
      return startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'jpg': case 'jpeg':
      return startsWith(buf, [0xff, 0xd8, 0xff]);
    case 'webp':
      return buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
    case 'gif':
      return buf.subarray(0, 4).toString('latin1') === 'GIF8';
    default:
      // Text: no NUL bytes in the first few KB.
      return !buf.subarray(0, 8192).includes(0);
  }
}

/** A safe display and download name: no folders, no control characters, sensible length. */
export function cleanFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  let name = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '').replace(/\s+/g, ' ').trim();
  if (name.length > 120) {
    const dot = name.lastIndexOf('.');
    const ext = dot > 0 ? name.slice(dot, dot + 8) : '';
    name = name.slice(0, 120 - ext.length) + ext;
  }
  return name || 'file';
}

const extOf = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/** Metadata only: never pulls the file bytes out of the database. */
const meta = {
  id: eventFiles.id,
  name: eventFiles.name,
  kind: eventFiles.kind,
  mime: eventFiles.mime,
  bytes: eventFiles.bytes,
  inDebrief: eventFiles.inDebrief,
  uploaderIdentity: eventFiles.uploaderIdentity,
  uploaderName: eventFiles.uploaderName,
  createdAt: eventFiles.createdAt,
  /** Can go on an in-world screen: a PDF, an image, or a converted office document. */
  showable: sql<boolean>`(${eventFiles.pdf} is not null or ${eventFiles.mime} = 'application/pdf' or ${eventFiles.kind} in ('image', 'whiteboard'))`,
};
type FileMeta = Pick<EventFile, 'id' | 'name' | 'kind' | 'mime' | 'bytes' | 'inDebrief' | 'uploaderIdentity' | 'uploaderName' | 'createdAt'> & { showable: boolean };

function serializeFile(code: string, f: FileMeta, viewer: { identity: string | null; canManage: boolean }) {
  return {
    id: f.id,
    name: f.name,
    kind: f.kind,
    mime: f.mime,
    bytes: f.bytes,
    inDebrief: f.inDebrief,
    uploaderName: f.uploaderName,
    createdAt: f.createdAt,
    showable: f.showable,
    /** PDFs show as slides; images as a single picture. */
    screenType: f.kind === 'image' || f.kind === 'whiteboard' ? 'image' : f.showable ? 'pdf' : null,
    downloadUrl: `/api/meetings/${code}/files/${f.id}`,
    viewUrl: `/api/meetings/${code}/files/${f.id}/view`,
    canDelete: viewer.canManage || (viewer.identity !== null && viewer.identity === f.uploaderIdentity),
  };
}

/**
 * Slides and files at an event, the in-world screens that show them, and the
 * debrief pack delegates download afterwards.
 *
 * Who can do what:
 * - upload: hosts, co-hosts, speakers and sponsors any time (so decks can be
 *   pre-loaded before the doors open), and anyone in the room while it's live
 * - put something on a screen: hosts and presenters for the big screen (or
 *   anyone, when the stage isn't roped off); anyone in the room for a pod screen
 * - download the debrief pack: the event team, anyone who attended, and anyone
 *   who registered (signed in with the email they registered with)
 * - hide or delete: hosts; uploaders can delete their own
 */
export const fileRoutes: FastifyPluginAsync = async (app) => {
  const { db, media, config, blockedWords } = app.deps;

  interface Viewer {
    meeting: Meeting;
    orgId: string;
    identity: string | null;
    name: string;
    userId: string | null;
    grant: JoinClaims | null;
    inRoom: boolean;
    isHost: boolean;
    /** Organiser, co-host, speaker or sponsor. */
    isTeam: boolean;
    canUpload: boolean;
    canManage: boolean;
    /** Can open the debrief pack (all files marked for it). */
    canDebrief: boolean;
    entitlements: { debriefPack: boolean; podScreens: boolean; maxEventBytes: number; maxEventFiles: number };
  }

  async function viewer(req: FastifyRequest, code: string): Promise<Viewer> {
    const access = await loadMeeting(db, code, req.user);
    const { meeting, org } = access;
    const token = req.headers['x-mingle-token'];
    const claims = typeof token === 'string' && token.length < 4096 ? await media.verifyJoinToken(token) : null;
    const grant = claims && claims.room === roomNameFor(meeting.code) ? claims : null;
    const identity = grant?.identity ?? (req.user ? `u_${req.user.id}` : readGuestIdentity(req));
    const isHost = access.isHost || Boolean(grant?.isHost);
    const isTeam = isHost || access.eventRole !== 'attendee';
    const inRoom = Boolean(grant) && meeting.status === 'live';
    const ent = await entitlementsFor(db, meeting, org);
    const storage = STORAGE[ent.pass ? 'pro' : ent.plan];
    const entitlements = {
      // A paid extra (Host and Pro plans, or a one-off unlock for this event).
      debriefPack: ent.features.includes('debriefPack'),
      // Every breakout room comes with its screen, on every plan.
      podScreens: true,
      maxEventBytes: storage.bytes,
      maxEventFiles: storage.files,
    };
    let canDebrief = isTeam || inRoom;
    if (!canDebrief && entitlements.debriefPack && identity) {
      const conds = [eq(eventAttendees.identity, identity)];
      if (req.user) conds.push(eq(eventAttendees.userId, req.user.id));
      const [attended] = await db
        .select({ n: count() })
        .from(eventAttendees)
        .where(and(eq(eventAttendees.meetingId, meeting.id), or(...conds)));
      canDebrief = (attended?.n ?? 0) > 0;
    }
    // Registered with a verified email address (so nobody can claim someone else's registration).
    if (!canDebrief && entitlements.debriefPack && req.user?.emailVerifiedAt) {
      const [reg] = await db
        .select({ n: count() })
        .from(registrations)
        .where(and(eq(registrations.meetingId, meeting.id), or(eq(registrations.userId, req.user.id), sql`lower(${registrations.email}) = ${req.user.email.toLowerCase()}`)));
      canDebrief = (reg?.n ?? 0) > 0;
    }
    if (!entitlements.debriefPack && !isTeam && !inRoom) canDebrief = false;
    return {
      meeting,
      orgId: org.id,
      identity,
      name: grant?.name || req.user?.name || 'Guest',
      userId: req.user?.id ?? null,
      grant,
      inRoom,
      isHost,
      isTeam,
      canUpload: isTeam || inRoom,
      canManage: isHost,
      canDebrief,
      entitlements,
    };
  }

  /** In the room or on the team: sees every file, including ones hidden from the pack. */
  const seesAll = (v: Viewer) => v.isTeam || v.inRoom;

  async function loadFile(v: Viewer, id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('File not found');
    const [f] = await db.select(meta).from(eventFiles).where(and(eq(eventFiles.id, id), eq(eventFiles.meetingId, v.meeting.id)));
    if (!f) throw notFound('File not found');
    if (!seesAll(v) && !(v.canDebrief && f.inDebrief)) throw notFound('File not found');
    return f;
  }

  async function usage(meetingId: string) {
    const [row] = await db.select({ files: count(), bytes: sum(eventFiles.bytes) }).from(eventFiles).where(eq(eventFiles.meetingId, meetingId));
    return { files: row?.files ?? 0, bytes: Number(row?.bytes ?? 0) };
  }

  // ----- List -----

  app.get<{ Params: { code: string } }>('/meetings/:code/files', async (req) => {
    const v = await viewer(req, req.params.code);
    if (!seesAll(v) && !v.canDebrief) {
      throw forbidden(
        v.entitlements.debriefPack
          ? 'The debrief pack is for people who registered for or attended this event. Sign in with the email you registered with.'
          : 'This event has no debrief pack.',
      );
    }
    const rows = await db
      .select(meta)
      .from(eventFiles)
      .where(and(eq(eventFiles.meetingId, v.meeting.id), seesAll(v) ? undefined : eq(eventFiles.inDebrief, true)))
      .orderBy(asc(eventFiles.createdAt));
    const used = await usage(v.meeting.id);
    return {
      files: rows.map((f) => serializeFile(v.meeting.code, f, v)),
      canUpload: v.canUpload,
      canManage: v.canManage,
      debrief: {
        enabled: v.entitlements.debriefPack,
        canDownload: v.canDebrief || seesAll(v),
        zipUrl: `/api/meetings/${v.meeting.code}/debrief.zip`,
        count: rows.filter((f) => f.inDebrief).length,
      },
      usage: { ...used, maxBytes: v.entitlements.maxEventBytes, maxFiles: v.entitlements.maxEventFiles },
      accept: ALLOWED_EXTENSIONS.map((e) => `.${e}`).join(','),
      maxFileBytes: MAX_FILE_BYTES,
    };
  });

  // ----- Upload -----

  await app.register(async (scoped) => {
    scoped.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: MAX_FILE_BYTES }, (_req, body, done) => done(null, body));
    scoped.post<{ Params: { code: string }; Querystring: { name?: string; kind?: string } }>(
      '/meetings/:code/files',
      { bodyLimit: MAX_FILE_BYTES, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } },
      async (req, reply) => {
        const v = await viewer(req, req.params.code);
        if (!v.canUpload) {
          throw forbidden(v.grant ? 'Files can be shared once the event is live' : 'Join the event to share files');
        }
        if (v.meeting.status === 'cancelled') throw badRequest('This event was cancelled', 'cancelled');
        const body = req.body;
        if (!Buffer.isBuffer(body) || body.length === 0) throw badRequest('Choose a file to upload', 'no_file');
        const name = maskText(cleanFileName(String(req.query.name ?? '')), blockedWords);
        const ext = extOf(name);
        const type = ALLOWED[ext];
        if (!type) throw badRequest(`Mingle can't share .${ext || '?'} files. Try a PDF, PowerPoint, Word, Excel, image or text file.`, 'file_type');
        if (!sniffOk(ext, body)) throw badRequest(`That file doesn't look like a real .${ext} file`, 'file_type');
        const whiteboard = req.query.kind === 'whiteboard' && ext === 'png';

        const used = await usage(v.meeting.id);
        const ent = v.entitlements;
        if (used.files >= ent.maxEventFiles) throw paymentRequired(`This event already holds ${ent.maxEventFiles} files, the most it can keep. The host can delete some to make room.`, 'file_limit');
        if (used.bytes + body.length > ent.maxEventBytes) {
          throw paymentRequired(`This event's ${Math.round(ent.maxEventBytes / 1024 / 1024)} MB of file space is full. The host can delete some files to make room.`, 'storage_limit');
        }

        // Office documents are turned into a PDF once, now, so every screen can show them.
        let pdf: Buffer | null = null;
        let warning: string | null = null;
        if ((CONVERTIBLE as readonly string[]).includes(ext)) {
          try {
            pdf = await convertToPdf(body, ext as Convertible, { officeUrl: config.OFFICE_URL, soffice: config.SOFFICE_PATH });
          } catch (err) {
            if (!(err instanceof HttpError)) throw err;
            warning = `Saved to the debrief pack, but it can't go on a screen: ${err.message}`;
          }
        }
        const [row] = await db
          .insert(eventFiles)
          .values({
            meetingId: v.meeting.id,
            name,
            kind: whiteboard ? 'whiteboard' : type.kind,
            mime: type.mime,
            bytes: body.length,
            data: body,
            pdf,
            uploaderId: v.userId,
            uploaderIdentity: v.identity ?? 'unknown',
            uploaderName: v.name,
          })
          .returning({ id: eventFiles.id });
        const [f] = await db.select(meta).from(eventFiles).where(eq(eventFiles.id, row!.id));
        await audit(db, req, { orgId: v.orgId, actorId: v.userId ?? undefined, action: 'event.file_uploaded', target: v.meeting.code, metadata: { file: row!.id, bytes: body.length, ext } });
        return reply.code(201).send({ file: serializeFile(v.meeting.code, f!, v), warning });
      },
    );
  });

  // ----- Download, view, manage -----

  const attachment = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}`;

  app.get<{ Params: { code: string; id: string } }>('/meetings/:code/files/:id', async (req, reply) => {
    const v = await viewer(req, req.params.code);
    const f = await loadFile(v, req.params.id);
    const [blob] = await db.select({ data: eventFiles.data }).from(eventFiles).where(eq(eventFiles.id, f.id));
    return reply
      .type(f.mime)
      .header('content-disposition', attachment(f.name))
      .header('cache-control', 'private, max-age=300')
      .header('content-security-policy', "sandbox; default-src 'none'")
      .send(blob!.data);
  });

  /** The file as a screen shows it: a PDF (converted if need be) or an image. */
  app.get<{ Params: { code: string; id: string } }>('/meetings/:code/files/:id/view', async (req, reply) => {
    const v = await viewer(req, req.params.code);
    const f = await loadFile(v, req.params.id);
    if (!f.showable) throw badRequest('That file can’t go on a screen', 'not_showable');
    const [blob] = await db.select({ data: eventFiles.data, pdf: eventFiles.pdf }).from(eventFiles).where(eq(eventFiles.id, f.id));
    return reply
      .type(blob!.pdf ? 'application/pdf' : f.mime)
      .header('cache-control', 'private, max-age=3600, immutable')
      .header('content-security-policy', "sandbox; default-src 'none'")
      .header('content-disposition', 'inline')
      .send(blob!.pdf ?? blob!.data);
  });

  app.patch<{ Params: { code: string; id: string } }>('/meetings/:code/files/:id', async (req) => {
    const v = await viewer(req, req.params.code);
    if (!v.canManage) throw forbidden('Only the host can change files');
    const f = await loadFile(v, req.params.id);
    const body = z.object({ inDebrief: z.boolean().optional(), name: z.string().trim().min(1).max(120).optional() }).parse(req.body ?? {});
    const patch: Partial<Pick<EventFile, 'inDebrief' | 'name'>> = {};
    if (body.inDebrief !== undefined) patch.inDebrief = body.inDebrief;
    if (body.name) {
      const clean = maskText(cleanFileName(body.name), blockedWords);
      // Keep the extension so downloads still open in the right app.
      patch.name = extOf(clean) === extOf(f.name) ? clean : `${clean}.${extOf(f.name)}`;
    }
    if (Object.keys(patch).length) await db.update(eventFiles).set(patch).where(eq(eventFiles.id, f.id));
    const [updated] = await db.select(meta).from(eventFiles).where(eq(eventFiles.id, f.id));
    return { file: serializeFile(v.meeting.code, updated!, v) };
  });

  app.delete<{ Params: { code: string; id: string } }>('/meetings/:code/files/:id', async (req) => {
    const v = await viewer(req, req.params.code);
    const f = await loadFile(v, req.params.id);
    if (!v.canManage && !(v.identity && v.identity === f.uploaderIdentity)) throw forbidden('Only the host or the person who shared it can delete a file');
    await db.delete(eventFiles).where(eq(eventFiles.id, f.id));
    // Take it off any screen showing it.
    await db
      .update(meetings)
      .set({ screens: sql`(select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(${meetings.screens}) where value->>'fileId' <> ${f.id})` })
      .where(eq(meetings.id, v.meeting.id));
    await audit(db, req, { orgId: v.orgId, actorId: v.userId ?? undefined, action: 'event.file_deleted', target: v.meeting.code, metadata: { file: f.id } });
    return { ok: true };
  });

  // ----- The debrief pack -----

  app.get<{ Params: { code: string } }>('/meetings/:code/debrief.zip', { config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const v = await viewer(req, req.params.code);
    if (!v.canDebrief) throw forbidden('The debrief pack is for people who registered for or attended this event');
    const files = await db
      .select(meta)
      .from(eventFiles)
      .where(and(eq(eventFiles.meetingId, v.meeting.id), eq(eventFiles.inDebrief, true)))
      .orderBy(asc(eventFiles.createdAt));
    if (!files.length) throw notFound('Nothing has been shared at this event yet');
    const title = v.meeting.title;
    const folder = cleanFileName(`${title} debrief`).replace(/\./g, '');
    const taken = new Set<string>();
    const index = [
      `${title}`,
      `Debrief pack from Mingle, made ${new Date().toUTCString()}`,
      '',
      ...files.map((f) => `- ${f.name} (${f.kind === 'whiteboard' ? 'whiteboard' : f.kind}), shared by ${f.uploaderName}, ${f.createdAt.toISOString().slice(0, 16).replace('T', ' ')} UTC`),
      '',
    ].join('\r\n');
    async function* entries() {
      yield { name: `${folder}/About this pack.txt`, data: Buffer.from(index, 'utf8') };
      for (const f of files) {
        // One file at a time, so big packs never sit in memory together.
        const [blob] = await db.select({ data: eventFiles.data }).from(eventFiles).where(eq(eventFiles.id, f.id));
        if (!blob) continue;
        const sub = f.kind === 'whiteboard' ? 'Whiteboards/' : f.kind === 'slides' ? 'Slides/' : 'Files/';
        yield { name: `${folder}/${sub}${uniqueName(f.name, taken)}`, data: blob.data, date: f.createdAt };
      }
    }
    await audit(db, req, { orgId: v.orgId, actorId: v.userId ?? undefined, action: 'event.debrief_downloaded', target: v.meeting.code, metadata: { files: files.length } });
    return reply
      .type('application/zip')
      .header('content-disposition', attachment(`${folder}.zip`))
      .header('cache-control', 'private, no-store')
      .send(Readable.from(zipStream(entries())));
  });

  // ----- In-world screens -----

  const visibleScreens = async (m: Meeting) => {
    const states = m.screens ?? {};
    const ids = [...new Set(Object.values(states).map((s) => s.fileId))];
    if (!ids.length) return {};
    const alive = await db.select({ id: eventFiles.id }).from(eventFiles).where(and(eq(eventFiles.meetingId, m.id), inArray(eventFiles.id, ids)));
    const ok = new Set(alive.map((r) => r.id));
    return Object.fromEntries(Object.entries(states).filter(([, s]) => ok.has(s.fileId)));
  };

  app.get<{ Params: { code: string } }>('/meetings/:code/screens', async (req) => {
    const v = await viewer(req, req.params.code);
    if (!seesAll(v)) throw forbidden('Join the event to see its screens');
    return { screens: await visibleScreens(v.meeting) };
  });

  app.put<{ Params: { code: string; screen: string } }>('/meetings/:code/screens/:screen', { config: { rateLimit: { max: 240, timeWindow: '1 minute' } } }, async (req) => {
    const v = await viewer(req, req.params.code);
    const screen: ScreenId = req.params.screen;
    if (!SCREEN_ID.test(screen)) throw notFound('No such screen');
    if (!v.inRoom && !v.isHost) throw forbidden('Join the event to change a screen');
    if (screen === 'main') {
      const stageOpen = v.meeting.presenterEmails.length === 0;
      if (!v.isHost && !v.grant?.isPresenter && !stageOpen) throw forbidden('Only presenters can change the big screen');
    } else if (!v.entitlements.podScreens) {
      throw paymentRequired('Pod screens aren’t included for this event', 'pod_screens');
    }
    const body = z.object({ fileId: z.string().uuid().nullable(), page: z.number().int().min(0).max(5000).default(0) }).parse(req.body ?? {});
    if (body.fileId === null) {
      await db.update(meetings).set({ screens: sql`${meetings.screens} - ${screen}::text` }).where(eq(meetings.id, v.meeting.id));
      return { screen, state: null };
    }
    if (!(screen in (v.meeting.screens ?? {})) && Object.keys(v.meeting.screens ?? {}).length >= MAX_SCREENS) throw badRequest('Too many screens', 'too_many_screens');
    const f = await loadFile(v, body.fileId);
    if (!f.showable) throw badRequest('That file can’t go on a screen', 'not_showable');
    const state: ScreenState = { fileId: f.id, page: body.page, by: v.name, at: new Date().toISOString() };
    await db
      .update(meetings)
      .set({ screens: sql`${meetings.screens} || jsonb_build_object(${screen}::text, ${JSON.stringify(state)}::jsonb)` })
      .where(eq(meetings.id, v.meeting.id));
    return { screen, state };
  });
};
