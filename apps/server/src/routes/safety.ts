import { and, desc, eq } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { meetingBans, reports, users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { requireUser } from '../lib/auth.js';
import { forbidden, notFound } from '../lib/errors.js';
import { roomNameFor } from '../services/livekit.js';
import { loadMeeting, requireHost } from './meetings.js';

export const REPORT_REASONS = ['harassment', 'hate', 'sexual', 'spam', 'impersonation', 'other'] as const;
const REASON_LABEL: Record<(typeof REPORT_REASONS)[number], string> = {
  harassment: 'Harassment or bullying',
  hate: 'Hateful words or symbols',
  sexual: 'Sexual or explicit content',
  spam: 'Spam or selling',
  impersonation: 'Pretending to be someone else',
  other: 'Something else',
};

const identity = z.string().regex(/^[ug]_[0-9a-f-]{8,40}$/, 'not a participant id');

/**
 * Trust and safety: anyone in an event can report someone; hosts see the
 * reports, ban people from the event, and lift bans. Reports are emailed to the
 * event's host and the server's CONTACT_EMAIL, and sent to the alert webhook.
 */
export const safetyRoutes: FastifyPluginAsync = async (app) => {
  const { db, media, config, mailer, alerts } = app.deps;

  app.post<{ Params: { code: string } }>(
    '/meetings/:code/reports',
    { config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (req, reply) => {
      const access = await loadMeeting(db, req.params.code, req.user);
      // Reporters prove they are in the event with their join token.
      const token = req.headers['x-mingle-token'];
      const grant = typeof token === 'string' ? await media.verifyJoinToken(token) : null;
      if (!grant || grant.room !== roomNameFor(access.meeting.code)) throw forbidden('Join the event to report someone');
      const body = z
        .object({
          identity,
          name: z.string().trim().min(1).max(80),
          reason: z.enum(REPORT_REASONS),
          details: z.string().trim().max(2000).optional(),
        })
        .parse(req.body ?? {});
      if (body.identity === grant.identity) throw forbidden("You can't report yourself");

      const [report] = await db
        .insert(reports)
        .values({
          meetingId: access.meeting.id,
          reporterIdentity: grant.identity,
          reporterUserId: req.user?.id,
          reportedIdentity: body.identity,
          reportedName: body.name,
          reason: body.reason,
          details: body.details || null,
        })
        .returning();
      await audit(db, req, { orgId: access.org.id, actorId: req.user?.id, action: 'meeting.report_filed', target: access.meeting.code, metadata: { reported: body.identity, reason: body.reason } });

      const summary = `${body.name} was reported in "${access.meeting.title}" for: ${REASON_LABEL[body.reason]}.${body.details ? `\n\nWhat they said happened:\n${body.details}` : ''}`;
      alerts.notify(`report:${report!.id}`, 'Safety report', summary);
      const [host] = access.meeting.hostId ? await db.select({ email: users.email }).from(users).where(eq(users.id, access.meeting.hostId)) : [];
      const recipients = new Set([host?.email, config.CONTACT_EMAIL].filter((e): e is string => Boolean(e)));
      for (const to of recipients) {
        mailer
          .send({
            to,
            subject: `Safety report at ${access.meeting.title}`,
            text: `${summary}\n\nHosts can see reports, remove and ban people from the People panel during the event.`,
            action: { label: 'Open the event', url: `${config.APP_URL}/m/${access.meeting.code}` },
          })
          .catch((err) => req.log.error({ err }, 'report email failed'));
      }
      return reply.code(201).send({ ok: true });
    },
  );

  app.get<{ Params: { code: string } }>('/meetings/:code/reports', async (req) => {
    const access = await loadMeeting(db, req.params.code, requireUser(req));
    requireHost(access);
    const rows = await db
      .select({
        id: reports.id,
        reportedIdentity: reports.reportedIdentity,
        reportedName: reports.reportedName,
        reason: reports.reason,
        details: reports.details,
        status: reports.status,
        createdAt: reports.createdAt,
      })
      .from(reports)
      .where(eq(reports.meetingId, access.meeting.id))
      .orderBy(desc(reports.createdAt))
      .limit(200);
    return { reports: rows };
  });

  app.post<{ Params: { code: string; id: string } }>('/meetings/:code/reports/:id/resolve', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    requireHost(access);
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) throw notFound();
    const updated = await db
      .update(reports)
      .set({ status: 'resolved', resolvedAt: new Date(), resolvedBy: user.id })
      .where(and(eq(reports.id, req.params.id), eq(reports.meetingId, access.meeting.id)))
      .returning({ id: reports.id });
    if (!updated.length) throw notFound('Report not found');
    return { ok: true };
  });

  // Ban: remove now and refuse future joins to this event.
  app.post<{ Params: { code: string; identity: string } }>('/meetings/:code/participants/:identity/ban', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    requireHost(access);
    const who = identity.parse(req.params.identity);
    if (who === `u_${user.id}`) throw forbidden("You can't ban yourself");
    const { name } = z.object({ name: z.string().trim().max(80).optional() }).parse(req.body ?? {});
    await db
      .insert(meetingBans)
      .values({ meetingId: access.meeting.id, identity: who, name: name || null, bannedBy: user.id })
      .onConflictDoNothing();
    await media.removeParticipant(roomNameFor(access.meeting.code), who).catch(() => {});
    await audit(db, req, { orgId: access.org.id, actorId: user.id, action: 'meeting.participant_banned', target: who, metadata: { name } });
    return { ok: true };
  });

  app.get<{ Params: { code: string } }>('/meetings/:code/bans', async (req) => {
    const access = await loadMeeting(db, req.params.code, requireUser(req));
    requireHost(access);
    const rows = await db
      .select({ identity: meetingBans.identity, name: meetingBans.name, createdAt: meetingBans.createdAt })
      .from(meetingBans)
      .where(eq(meetingBans.meetingId, access.meeting.id))
      .orderBy(desc(meetingBans.createdAt));
    return { bans: rows };
  });

  app.delete<{ Params: { code: string; identity: string } }>('/meetings/:code/bans/:identity', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    requireHost(access);
    const who = identity.parse(req.params.identity);
    await db.delete(meetingBans).where(and(eq(meetingBans.meetingId, access.meeting.id), eq(meetingBans.identity, who)));
    await audit(db, req, { orgId: access.org.id, actorId: user.id, action: 'meeting.ban_lifted', target: who });
    return { ok: true };
  });
};
