import { and, asc, count, eq, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { eventCovers, meetings, registrations, users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { requireUser } from '../lib/auth.js';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import { hasBlockedWord } from '../lib/filter.js';
import { buildIcs } from '../lib/ics.js';
import { effectiveCapacity, entitlementsFor } from '../services/entitlements.js';
import { coverUrl, loadMeeting, requireHost } from './meetings.js';

const COVER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_COVER_BYTES = 2 * 1024 * 1024;

/** Sniff the real image type from its first bytes rather than trusting the header. */
function imageType(buf: Buffer): string | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Events as people see them before the doors open: a public event page,
 * registration with the organiser's questions, a calendar invite, a cover
 * image, and the organiser's list of who registered.
 */
export const eventRoutes: FastifyPluginAsync = async (app) => {
  const { db, config, mailer, blockedWords } = app.deps;

  const registeredCount = async (meetingId: string) => {
    const [row] = await db.select({ n: count() }).from(registrations).where(eq(registrations.meetingId, meetingId));
    return row?.n ?? 0;
  };

  app.get<{ Params: { code: string } }>('/events/:code', async (req) => {
    const access = await loadMeeting(db, req.params.code, req.user);
    const { meeting: m, org } = access;
    const [host] = m.hostId ? await db.select({ name: users.name }).from(users).where(eq(users.id, m.hostId)) : [];
    const registered = await registeredCount(m.id);
    // The organiser's own limit, or the plan's delegate limit if that is lower.
    const capacity = effectiveCapacity(m, await entitlementsFor(db, m, org));
    const [mine] = req.user
      ? await db
          .select({ id: registrations.id })
          .from(registrations)
          .where(and(eq(registrations.meetingId, m.id), sql`lower(${registrations.email}) = ${req.user.email.toLowerCase()}`))
      : [];
    return {
      event: {
        code: m.code,
        title: m.title,
        description: m.description,
        orgName: org.name,
        hostName: host?.name ?? null,
        scheduledStart: m.scheduledStart,
        durationMinutes: m.durationMinutes,
        timeZone: m.timeZone,
        status: m.status,
        coverUrl: coverUrl(m),
        capacity,
        registered,
        spotsLeft: capacity === null ? null : Math.max(0, capacity - registered),
        registrationOpen: m.registrationOpen && m.status !== 'cancelled' && m.status !== 'ended',
        questions: m.questions,
        guestsAllowed: m.allowGuests && !org.membersOnlyMeetings,
        speakers: m.presenterEmails.length,
        youAreRegistered: Boolean(mine),
        isHost: access.isHost,
        eventRole: access.eventRole,
      },
    };
  });

  app.get<{ Params: { code: string } }>('/events/:code/calendar.ics', async (req, reply) => {
    const { meeting: m } = await loadMeeting(db, req.params.code, null);
    const ics = buildIcs({ code: m.code, title: m.title, description: m.description, start: m.scheduledStart ?? new Date(), durationMinutes: m.durationMinutes, url: `${config.APP_URL}/e/${m.code}` });
    return reply
      .type('text/calendar; charset=utf-8')
      .header('content-disposition', `attachment; filename="${m.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'event'}.ics"`)
      .send(ics);
  });

  app.post<{ Params: { code: string } }>(
    '/events/:code/register',
    { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const { meeting: m, org } = await loadMeeting(db, req.params.code, req.user);
      if (!m.registrationOpen || m.status === 'cancelled' || m.status === 'ended') throw badRequest('Registration for this event is closed', 'closed');
      const body = z
        .object({
          name: z.string().trim().min(1).max(100),
          email: z.string().trim().toLowerCase().email().max(254),
          answers: z.array(z.string().trim().max(500)).max(3).default([]),
        })
        .parse(req.body ?? {});
      if (hasBlockedWord(body.name, blockedWords)) throw badRequest('Please choose a different name', 'name_not_allowed');
      const answers = m.questions.map((_, i) => body.answers[i] ?? '');
      const userId = req.user && req.user.email.toLowerCase() === body.email ? req.user.id : null;

      const capacity = effectiveCapacity(m, await entitlementsFor(db, m, org));
      const outcome = await db.transaction(async (tx) => {
        // Serialise registrations per event so the last seat can't be sold twice.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${m.id}::text))`);
        const [existing] = await tx
          .select({ id: registrations.id })
          .from(registrations)
          .where(and(eq(registrations.meetingId, m.id), sql`lower(${registrations.email}) = ${body.email}`));
        if (existing) {
          await tx.update(registrations).set({ name: body.name, answers, ...(userId ? { userId } : {}) }).where(eq(registrations.id, existing.id));
          return 'updated' as const;
        }
        if (capacity !== null) {
          const [row] = await tx.select({ n: count() }).from(registrations).where(eq(registrations.meetingId, m.id));
          if ((row?.n ?? 0) >= capacity) return 'full' as const;
        }
        await tx.insert(registrations).values({ meetingId: m.id, name: body.name, email: body.email, userId, answers });
        return 'created' as const;
      });
      if (outcome === 'full') throw conflict('Sorry, this event is full', 'full');

      if (outcome === 'created') await audit(db, req, { orgId: org.id, actorId: req.user?.id, action: 'event.registered', target: m.code });
      const eventUrl = `${config.APP_URL}/e/${m.code}`;
      const when = m.scheduledStart
        ? new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: m.timeZone, timeZoneName: 'short' }).format(m.scheduledStart)
        : null;
      mailer
        .send({
          to: body.email,
          subject: `You're in: ${m.title}`,
          text: `Hi ${body.name},\n\nYou're registered for ${m.title}${when ? ` on ${when}` : ''}, hosted by ${org.name}.\n\nOn the day, open the link below a few minutes early to set up your avatar and camera, then walk in. The calendar invite is attached.\n\nEvent page: ${eventUrl}`,
          action: { label: 'Open the event', url: `${config.APP_URL}/m/${m.code}` },
          attachments: m.scheduledStart
            ? [{ filename: 'invite.ics', contentType: 'text/calendar; charset=utf-8', content: buildIcs({ code: m.code, title: m.title, description: m.description, start: m.scheduledStart, durationMinutes: m.durationMinutes, url: eventUrl }) }]
            : undefined,
        })
        .catch((err) => app.log.error({ err }, 'registration email failed'));
      return reply.code(outcome === 'created' ? 201 : 200).send({ ok: true, registered: await registeredCount(m.id) });
    },
  );

  // ----- Organiser -----

  app.get<{ Params: { code: string } }>('/meetings/:code/registrations', async (req) => {
    const access = await loadMeeting(db, req.params.code, requireUser(req));
    requireHost(access);
    const rows = await db
      .select({ id: registrations.id, name: registrations.name, email: registrations.email, answers: registrations.answers, createdAt: registrations.createdAt })
      .from(registrations)
      .where(eq(registrations.meetingId, access.meeting.id))
      .orderBy(asc(registrations.createdAt));
    return { registrations: rows, questions: access.meeting.questions, capacity: access.meeting.capacity };
  });

  app.delete<{ Params: { code: string; id: string } }>('/meetings/:code/registrations/:id', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    requireHost(access);
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw notFound();
    const gone = await db
      .delete(registrations)
      .where(and(eq(registrations.id, req.params.id), eq(registrations.meetingId, access.meeting.id)))
      .returning({ email: registrations.email });
    if (!gone.length) throw notFound('Registration not found');
    await audit(db, req, { orgId: access.org.id, actorId: user.id, action: 'event.registration_removed', target: access.meeting.code });
    return { ok: true };
  });

  app.get<{ Params: { code: string } }>('/events/:code/cover', async (req, reply) => {
    const { meeting } = await loadMeeting(db, req.params.code, null);
    const [cover] = await db.select().from(eventCovers).where(eq(eventCovers.meetingId, meeting.id));
    if (!cover) throw notFound('No cover image');
    return reply.type(cover.mime).header('cache-control', 'public, max-age=86400').header('x-content-type-options', 'nosniff').send(cover.data);
  });

  await app.register(async (scoped) => {
    scoped.addContentTypeParser(COVER_TYPES, { parseAs: 'buffer', bodyLimit: MAX_COVER_BYTES }, (_req, body, done) => done(null, body));
    scoped.put<{ Params: { code: string } }>('/meetings/:code/cover', { bodyLimit: MAX_COVER_BYTES, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req) => {
      const user = requireUser(req);
      const access = await loadMeeting(db, req.params.code, user);
      requireHost(access);
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Upload a JPEG, PNG or WebP image', 'no_file');
      const mime = imageType(req.body);
      if (!mime) throw badRequest('Upload a JPEG, PNG or WebP image', 'bad_image');
      await db
        .insert(eventCovers)
        .values({ meetingId: access.meeting.id, mime, data: req.body })
        .onConflictDoUpdate({ target: eventCovers.meetingId, set: { mime, data: req.body, updatedAt: new Date() } });
      const [updated] = await db
        .update(meetings)
        .set({ coverVersion: sql`${meetings.coverVersion} + 1` })
        .where(eq(meetings.id, access.meeting.id))
        .returning();
      return { coverUrl: coverUrl(updated!) };
    });
  });

  app.delete<{ Params: { code: string } }>('/meetings/:code/cover', async (req) => {
    const access = await loadMeeting(db, req.params.code, requireUser(req));
    requireHost(access);
    await db.delete(eventCovers).where(eq(eventCovers.meetingId, access.meeting.id));
    await db.update(meetings).set({ coverVersion: 0 }).where(eq(meetings.id, access.meeting.id));
    return { ok: true };
  });
};
