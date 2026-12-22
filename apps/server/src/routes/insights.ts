import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { eventActivity, eventAttendees, eventAddons, eventEncounters, eventHeat, eventPresence, eventVenues, feedback, funnelDaily, meetings, organizations, users } from '../db/schema.js';
import { requireUser } from '../lib/auth.js';
import { forbidden } from '../lib/errors.js';
import { entitlementsFor } from '../services/entitlements.js';
import { eventReport, reportLevel, SLOT_SECONDS } from '../services/insights.js';
import { roomNameFor } from '../services/livekit.js';
import { loadMeeting, requireHost } from './meetings.js';
import type { Config } from '../config.js';
import type { User } from '../db/schema.js';

/** The longest stretch one report from a browser may cover. They send every 30 seconds. */
const MAX_BATCH_SECONDS = 180;

/** Steps we count between someone's first visit and them running an event. */
export const FUNNEL_STEPS = ['visit', 'demo_open', 'demo_enter', 'demo_quest', 'demo_done', 'recap', 'share', 'build', 'signup', 'event_created', 'event_joined'] as const;

/** Runs the server: sees launch numbers. The address must be confirmed, since CONTACT_EMAIL is public and anyone could sign up with it. */
export function isOperator(config: Config, user: Pick<User, 'email' | 'emailVerifiedAt'>): boolean {
  const email = user.email.toLowerCase();
  return Boolean(user.emailVerifiedAt) && (config.PLATFORM_ADMIN_EMAILS.includes(email) || config.CONTACT_EMAIL?.toLowerCase() === email);
}

const cleanSource = (s: string | undefined) => {
  const v = (s ?? '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 30);
  return v || 'direct';
};
const today = () => new Date().toISOString().slice(0, 10);
const SOURCES_PER_DAY = 60;

const count = z.number().int().min(0);
const activityBody = z.object({
  seconds: count.max(MAX_BATCH_SECONDS),
  talkSeconds: count.max(MAX_BATCH_SECONDS).default(0),
  nudgesShown: count.max(50).default(0),
  nudgesFollowed: count.max(50).default(0),
  reactions: count.max(500).default(0),
  confetti: count.max(1000).default(0),
  /** Seconds in conversation with each person. */
  met: z.array(z.object({ id: z.string().regex(/^[ug]_[0-9a-f-]{8,40}$/), seconds: count.max(MAX_BATCH_SECONDS) })).max(100).default([]),
  /** [x, z, seconds] for each square metre stood on. */
  heat: z.array(z.tuple([z.number().int().min(-500).max(500), z.number().int().min(-500).max(500), count.max(MAX_BATCH_SECONDS)])).max(250).default([]),
});

/**
 * Measurement (docs/MEASUREMENT.md): what browsers report about an event, the
 * organiser's report, one-tap ratings, and the operator's launch numbers.
 */
export const insightRoutes: FastifyPluginAsync = async (app) => {
  const { db, media, config, alerts } = app.deps;

  /** Who is asking, from the join token that admitted them. */
  const admitted = async (req: FastifyRequest<{ Params: { code: string } }>) => {
    const access = await loadMeeting(db, req.params.code, req.user);
    const token = req.headers['x-mingle-token'];
    const grant = typeof token === 'string' ? await media.verifyJoinToken(token) : null;
    if (!grant || grant.room !== roomNameFor(access.meeting.code)) throw forbidden('Join the event first');
    return { meeting: access.meeting, identity: grant.identity };
  };
  // A whole company can sit behind one address, so limit each person rather than each network.
  const perPerson = (max: number) => ({
    config: { rateLimit: { max, timeWindow: '1 minute', keyGenerator: (req: FastifyRequest) => String(req.headers['x-mingle-token'] ?? req.ip) } },
  });

  app.post<{ Params: { code: string } }>('/meetings/:code/activity', perPerson(12), async (req, reply) => {
    const { meeting, identity } = await admitted(req);
    const body = activityBody.parse(req.body ?? {});
    const now = new Date();
    const [before] = await db
      .select({ at: eventActivity.lastSeenAt })
      .from(eventActivity)
      .where(and(eq(eventActivity.meetingId, meeting.id), eq(eventActivity.identity, identity)));
    // Nobody can have been here longer than the clock says since they last reported.
    const most = before?.at ? Math.min(MAX_BATCH_SECONDS, Math.ceil((now.getTime() - before.at.getTime()) / 1000) + 5) : MAX_BATCH_SECONDS;
    const cap = (n: number) => Math.min(n, most);
    const seconds = cap(body.seconds);
    const wanted = body.met.filter((m) => m.id !== identity && m.seconds > 0);
    const known = wanted.length
      ? new Set(
          (
            await db
              .select({ identity: eventAttendees.identity })
              .from(eventAttendees)
              .where(and(eq(eventAttendees.meetingId, meeting.id), inArray(eventAttendees.identity, wanted.map((m) => m.id))))
          ).map((r) => r.identity),
        )
      : new Set<string>();
    // One row per person and per square: a repeated key would make Postgres refuse the whole insert.
    const met = new Map(wanted.filter((m) => known.has(m.id)).map((m) => [m.id, cap(m.seconds)]));
    const heat = new Map<string, { x: number; z: number; seconds: number }>();
    let left = seconds;
    for (const [x, z, s] of body.heat) {
      const add = Math.min(s, left);
      if (add <= 0) continue;
      left -= add;
      const cell = heat.get(`${x},${z}`);
      if (cell) cell.seconds += add;
      else heat.set(`${x},${z}`, { x, z, seconds: add });
    }
    const totals = {
      seconds,
      talkSeconds: cap(body.talkSeconds),
      nudgesShown: body.nudgesShown,
      nudgesFollowed: body.nudgesFollowed,
      reactions: body.reactions,
      confetti: body.confetti,
    };
    await db.transaction(async (tx) => {
      await tx
        .insert(eventActivity)
        .values({ meetingId: meeting.id, identity, ...totals, lastSeenAt: now })
        .onConflictDoUpdate({
          target: [eventActivity.meetingId, eventActivity.identity],
          set: {
            seconds: sql`${eventActivity.seconds} + ${totals.seconds}`,
            talkSeconds: sql`${eventActivity.talkSeconds} + ${totals.talkSeconds}`,
            nudgesShown: sql`${eventActivity.nudgesShown} + ${totals.nudgesShown}`,
            nudgesFollowed: sql`${eventActivity.nudgesFollowed} + ${totals.nudgesFollowed}`,
            reactions: sql`${eventActivity.reactions} + ${totals.reactions}`,
            confetti: sql`${eventActivity.confetti} + ${totals.confetti}`,
            lastSeenAt: now,
          },
        });
      await tx
        .insert(eventPresence)
        .values({ meetingId: meeting.id, identity, slot: Math.floor(now.getTime() / 1000 / SLOT_SECONDS) })
        .onConflictDoNothing();
      if (met.size) {
        await tx
          .insert(eventEncounters)
          .values([...met].map(([toIdentity, s]) => ({ meetingId: meeting.id, fromIdentity: identity, toIdentity, seconds: s })))
          .onConflictDoUpdate({
            target: [eventEncounters.meetingId, eventEncounters.fromIdentity, eventEncounters.toIdentity],
            set: { seconds: sql`${eventEncounters.seconds} + excluded.seconds` },
          });
      }
      if (heat.size) {
        await tx
          .insert(eventHeat)
          // Always in the same order, so two people's reports can't deadlock over the same squares.
          .values([...heat.values()].sort((a, b) => a.x - b.x || a.z - b.z).map((h) => ({ meetingId: meeting.id, ...h })))
          .onConflictDoUpdate({ target: [eventHeat.meetingId, eventHeat.x, eventHeat.z], set: { seconds: sql`${eventHeat.seconds} + excluded.seconds` } });
      }
    });
    return reply.code(204).send();
  });

  const rating = z.object({ rating: z.number().int().min(1).max(3), comment: z.string().trim().max(1000).default('') });

  app.post<{ Params: { code: string } }>('/meetings/:code/rating', perPerson(10), async (req, reply) => {
    const { meeting, identity } = await admitted(req);
    const body = rating.parse(req.body ?? {});
    await db
      .insert(feedback)
      .values({ meetingId: meeting.id, identity, ...body })
      .onConflictDoUpdate({ target: [feedback.meetingId, feedback.identity], set: body });
    return reply.code(204).send();
  });

  app.get<{ Params: { code: string } }>('/meetings/:code/report', async (req) => {
    const access = await loadMeeting(db, req.params.code, requireUser(req));
    requireHost(access);
    const { meeting, org } = access;
    const level = reportLevel(await entitlementsFor(db, meeting, org));
    const [layout] = await db.select().from(eventVenues).where(eq(eventVenues.meetingId, meeting.id));
    return {
      event: { code: meeting.code, title: meeting.title, orgId: org.id, orgName: org.name, status: meeting.status, scheduledStart: meeting.scheduledStart, timeZone: meeting.timeZone, venueId: meeting.venueId },
      venue: layout && layout.venueId === meeting.venueId ? layout.blueprint : null,
      level,
      report: await eventReport(db, meeting, level),
    };
  });

  // ----- The launch: visits, demo feedback and the operator's page -----

  /** A new source name is kept only while there's room for it today, so nobody can fill the table with made-up ones. */
  const admitSource = async (source: string) => {
    if (source === 'direct') return source;
    const seen = await db.selectDistinct({ source: funnelDaily.source }).from(funnelDaily).where(eq(funnelDaily.day, today()));
    return seen.length < SOURCES_PER_DAY || seen.some((s) => s.source === source) ? source : 'other';
  };

  app.post('/pulse', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = z.object({ step: z.enum(FUNNEL_STEPS), source: z.string().max(100).optional() }).parse(req.body ?? {});
    const source = await admitSource(cleanSource(body.source));
    await db
      .insert(funnelDaily)
      .values({ day: today(), step: body.step, source, count: 1 })
      .onConflictDoUpdate({ target: [funnelDaily.day, funnelDaily.step, funnelDaily.source], set: { count: sql`${funnelDaily.count} + 1` } });
    return reply.code(204).send();
  });

  app.post('/feedback', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const body = rating.extend({ source: z.string().max(100).optional() }).parse(req.body ?? {});
    const source = cleanSource(body.source);
    const [row] = await db.insert(feedback).values({ rating: body.rating, comment: body.comment, source }).returning({ id: feedback.id });
    if (body.comment) alerts.notify(`feedback:${row!.id}`, 'Demo feedback', `${['', 'Not for me', 'It was OK', 'Loved it'][body.rating]} (from ${source})\n${body.comment}`);
    return reply.code(204).send();
  });

  app.get<{ Querystring: { days?: string } }>('/launch', async (req) => {
    const user = requireUser(req);
    if (!isOperator(config, user)) throw forbidden('Only the people who run this server can see this. Set CONTACT_EMAIL or PLATFORM_ADMIN_EMAILS to your address, and confirm it.');
    const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
    const since = new Date(Date.now() - (days - 1) * 86_400_000);
    const from = since.toISOString().slice(0, 10);
    const total = sql<number>`coalesce(sum(${funnelDaily.count}), 0)`.mapWith(Number);
    const n = sql<number>`count(*)`.mapWith(Number);
    const [bySource, byDay, notes, ratings, [signups], [held], [paid], [media24]] = await Promise.all([
      db.select({ source: funnelDaily.source, step: funnelDaily.step, count: total }).from(funnelDaily).where(gte(funnelDaily.day, from)).groupBy(funnelDaily.source, funnelDaily.step),
      db.select({ day: funnelDaily.day, step: funnelDaily.step, count: total }).from(funnelDaily).where(gte(funnelDaily.day, from)).groupBy(funnelDaily.day, funnelDaily.step).orderBy(funnelDaily.day),
      db
        .select({ id: feedback.id, rating: feedback.rating, comment: feedback.comment, source: feedback.source, createdAt: feedback.createdAt })
        .from(feedback)
        .where(and(isNull(feedback.meetingId), gte(feedback.createdAt, since), sql`${feedback.comment} <> ''`))
        .orderBy(desc(feedback.createdAt))
        .limit(200),
      db.select({ rating: feedback.rating, count: n }).from(feedback).where(and(isNull(feedback.meetingId), gte(feedback.createdAt, since))).groupBy(feedback.rating),
      db.select({ n }).from(users).where(gte(users.createdAt, since)),
      db
        .select({ n: sql<number>`count(distinct ${eventAttendees.meetingId})`.mapWith(Number), people: n })
        .from(eventAttendees)
        .where(gte(eventAttendees.firstJoinedAt, since)),
      db.select({ pence: sql<number>`coalesce(sum(${eventAddons.amountPence}), 0)`.mapWith(Number) }).from(eventAddons).where(and(eq(eventAddons.status, 'paid'), gte(eventAddons.paidAt, since))),
      db
        .select({
          media: sql<number>`coalesce(sum(${eventActivity.mediaSeconds}), 0)`.mapWith(Number),
          here: sql<number>`coalesce(sum(${eventActivity.seconds}), 0)`.mapWith(Number),
        })
        .from(eventActivity)
        .innerJoin(meetings, eq(meetings.id, eventActivity.meetingId))
        .where(gte(meetings.createdAt, since)),
    ]);
    const [subscribers] = await db.select({ n }).from(organizations).where(and(sql`${organizations.plan} <> 'free'`, inArray(organizations.subscriptionStatus, ['active', 'trialing', 'past_due'])));
    return {
      days,
      steps: FUNNEL_STEPS,
      bySource,
      byDay,
      feedback: notes,
      ratings,
      totals: {
        signups: signups?.n ?? 0,
        eventsHeld: held?.n ?? 0,
        attendees: held?.people ?? 0,
        unlockPence: paid?.pence ?? 0,
        subscribers: subscribers?.n ?? 0,
        mediaHours: Math.round((media24?.media ?? 0) / 360) / 10,
      },
    };
  });
};
