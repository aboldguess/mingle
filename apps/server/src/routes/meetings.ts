import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { admissionRequests, eventAttendees, meetingBans, meetings, memberships, organizations, users, type Meeting, type Organization, type User } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { requireOrgRole, requireUser, roleAtLeast } from '../lib/auth.js';
import { newMeetingCode } from '../lib/crypto.js';
import { badRequest, conflict, forbidden, HttpError, notFound, unauthorized } from '../lib/errors.js';
import { hasBlockedWord, maskText } from '../lib/filter.js';
import { doorLimit, effectivePlan, eventEntitlements, type EventEntitlements } from '../entitlements.js';
import { venueAllowed, venueById } from '../venues.js';
import { isCustomVenueId } from '../blueprint.js';
import { entitlementsFor } from '../services/entitlements.js';
import { eventBlueprint, findVenue, keepLayout } from '../services/venues.js';
import { convertDeckToPdf, MAX_DECK_BYTES, officeStatus, PPTX_TYPE } from '../services/convert.js';
import { roomNameFor, type MediaService } from '../services/livekit.js';

/** Optional so a PATCH that leaves a list out keeps it. */
const emailList = z.array(z.string().trim().toLowerCase().email()).max(50).optional();

function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const meetingInput = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).optional().nullable(),
  scheduledStart: z.coerce.date().optional().nullable(),
  durationMinutes: z.coerce.number().int().min(5).max(24 * 60).default(60),
  allowGuests: z.boolean().default(true),
  waitingRoom: z.boolean().default(false),
  muteOnEntry: z.boolean().default(false),
  /** Speakers' emails: they can go up on stage when it is roped off. */
  presenterEmails: emailList,
  cohostEmails: emailList,
  sponsorEmails: emailList,
  timeZone: z.string().max(64).refine(validTimeZone, 'unknown time zone').optional(),
  capacity: z.coerce.number().int().min(1).max(100000).nullable().optional(),
  registrationOpen: z.boolean().optional(),
  questions: z.array(z.string().trim().min(1).max(200)).max(3).optional(),
  /** Which venue the event is in (see apps/server/src/venues.ts). */
  venueId: z.string().trim().max(40).optional(),
  /** Interest tags for matchmaking: delegates pick up to five of these. */
  interestTags: z.array(z.string().trim().min(1).max(30)).max(20).optional(),
});

/** Interest tags: filtered, without duplicates (ignoring case). */
function cleanTags(tags: string[], blockedWords: Parameters<typeof maskText>[1]): string[] {
  const seen = new Set<string>();
  return tags.map((t) => maskText(t.replace(/\s+/g, ' '), blockedWords)).filter((t) => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
}

/** Refuse a venue that doesn't exist or that this event's plan doesn't include. */
async function checkVenue(db: Db, orgId: string, venueId: string | undefined, ent: EventEntitlements): Promise<void> {
  if (venueId === undefined) return;
  if (isCustomVenueId(venueId)) {
    // Someone else's venue gets the same answer as one that isn't there.
    if (!(await findVenue(db, orgId, venueId))) throw badRequest('That venue does not exist', 'unknown_venue');
    if (!ent.features.includes('venueBuilder')) throw new HttpError(403, 'venue_locked', 'Your own venues come with Pro, or an Event Pass for this event.');
    return;
  }
  const venue = venueById(venueId);
  if (!venue) throw badRequest('That venue does not exist', 'unknown_venue');
  if (!venueAllowed(venue, ent.features)) {
    throw new HttpError(
      403,
      'venue_locked',
      venue.tier === 'premium'
        ? `${venue.name} is a premium venue: it comes with Pro, an Event Pass, or a Premium venue unlock for this event.`
        : `${venue.name} comes with the Host plan, or an Event Pass for this event.`,
    );
  }
}

const joinBody = z.object({ displayName: z.string().trim().min(1).max(80).optional() });

const CODE_RE = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;

/**
 * Guests keep the same identity in this browser across joins (a long-lived,
 * HttpOnly cookie), so a host's ban sticks when they rejoin. The cookie holds a
 * secret; the public identity is a hash of it, so knowing someone's identity
 * (everyone in the room sees it) doesn't let you join as them.
 */
export const GUEST_COOKIE = 'mingle_guest';
export function guestIdFromSecret(secret: string): string {
  return `g_${createHash('sha256').update(secret).digest('hex').slice(0, 16)}`;
}
/** This browser's guest identity, if it has one. Never creates one. */
export function readGuestIdentity(req: FastifyRequest): string | null {
  const secret = req.cookies[GUEST_COOKIE];
  return secret && /^[0-9a-f]{32}$/.test(secret) ? guestIdFromSecret(secret) : null;
}
function guestIdentity(req: FastifyRequest, reply: FastifyReply, secure: boolean): string {
  const existing = readGuestIdentity(req);
  if (existing) return existing;
  const secret = randomBytes(16).toString('hex');
  // Path /api so the connections book can find a guest's cards too.
  reply.setCookie(GUEST_COOKIE, secret, { path: '/api', httpOnly: true, sameSite: 'lax', secure, maxAge: 365 * 24 * 60 * 60 });
  return guestIdFromSecret(secret);
}

async function isBanned(db: Db, meetingId: string, identity: string): Promise<boolean> {
  const rows = await db
    .select({ identity: meetingBans.identity })
    .from(meetingBans)
    .where(and(eq(meetingBans.meetingId, meetingId), eq(meetingBans.identity, identity)))
    .limit(1);
  return rows.length > 0;
}

const BANNED = () => forbidden('The host has removed you from this event');

export function serializeMeeting(m: Meeting, appUrl: string) {
  return {
    id: m.id,
    orgId: m.orgId,
    hostId: m.hostId,
    code: m.code,
    title: m.title,
    description: m.description,
    scheduledStart: m.scheduledStart,
    durationMinutes: m.durationMinutes,
    status: m.status,
    allowGuests: m.allowGuests,
    waitingRoom: m.waitingRoom,
    muteOnEntry: m.muteOnEntry,
    presenterEmails: m.presenterEmails,
    cohostEmails: m.cohostEmails,
    sponsorEmails: m.sponsorEmails,
    timeZone: m.timeZone,
    capacity: m.capacity,
    registrationOpen: m.registrationOpen,
    questions: m.questions,
    venueId: m.venueId,
    interestTags: m.interestTags,
    coverUrl: coverUrl(m),
    startedAt: m.startedAt,
    endedAt: m.endedAt,
    joinUrl: `${appUrl}/m/${m.code}`,
    eventUrl: `${appUrl}/e/${m.code}`,
  };
}

export function coverUrl(m: Meeting): string | null {
  return m.coverVersion > 0 ? `/api/events/${m.code}/cover?v=${m.coverVersion}` : null;
}

export type EventRole = 'organiser' | 'cohost' | 'speaker' | 'sponsor' | 'attendee';

/** Someone's role at an event, from their account and the organiser's lists. */
export function eventRole(m: Meeting, user: Pick<User, 'id' | 'email'> | null, isOrgAdmin: boolean): EventRole {
  if (!user) return 'attendee';
  const email = user.email.toLowerCase();
  if (m.hostId === user.id || isOrgAdmin) return 'organiser';
  if (m.cohostEmails.includes(email)) return 'cohost';
  if (m.presenterEmails.includes(email)) return 'speaker';
  if (m.sponsorEmails.includes(email)) return 'sponsor';
  return 'attendee';
}

interface MeetingAccess {
  meeting: Meeting;
  org: Organization;
  /** Org role of the current user, if they are a member. */
  role: 'owner' | 'admin' | 'member' | null;
  isHost: boolean;
  /** This person's role at the event. Organisers and co-hosts are hosts. */
  eventRole: EventRole;
}

export async function loadMeeting(db: Db, code: string, user: User | null): Promise<MeetingAccess> {
  if (!CODE_RE.test(code)) throw notFound('Meeting not found');
  const [row] = await db
    .select({ meeting: meetings, org: organizations })
    .from(meetings)
    .innerJoin(organizations, eq(organizations.id, meetings.orgId))
    .where(eq(meetings.code, code))
    .limit(1);
  if (!row) throw notFound('Meeting not found');
  let role: MeetingAccess['role'] = null;
  if (user) {
    const [m] = await db
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.orgId, row.org.id), eq(memberships.userId, user.id)));
    role = m?.role ?? null;
  }
  const er = eventRole(row.meeting, user, Boolean(role && roleAtLeast(role, 'admin')));
  const isHost = er === 'organiser' || er === 'cohost';
  return { ...row, role, isHost, eventRole: er };
}

export function requireHost(access: MeetingAccess) {
  if (!access.isHost) throw forbidden('Only the host can do that');
}

async function issueJoin(
  deps: { db: Db; media: MediaService },
  access: MeetingAccess,
  who: { identity: string; name: string; isHost: boolean; email?: string | null; role?: EventRole; userId?: string | null },
) {
  const { meeting, org } = access;
  const ent = await entitlementsFor(deps.db, meeting, org);
  const roomName = roomNameFor(meeting.code);
  const role = who.role ?? 'attendee';
  // The delegate limit is checked at the door only, with a little grace, and
  // never applies to the people running the event. Nobody inside is removed.
  const limit = doorLimit(ent.limits);
  if (limit !== null && !who.isHost && role === 'attendee') {
    const inside = await deps.media.listParticipantCount(roomName);
    if (inside >= limit) throw conflict('This event is full right now. Please try again in a little while.', 'event_full');
  }
  // Leave room in the media server for hosts, speakers and sponsors over the door limit (0 = no limit).
  await deps.media.ensureRoom(roomName, { maxParticipants: limit === null ? 0 : limit + 25 });
  let startedAt = meeting.startedAt;
  if (meeting.status !== 'live' || !startedAt) {
    startedAt = new Date();
    await deps.db.transaction(async (tx) => {
      // The first one in opens the doors and fixes the layout. Anyone arriving at the same moment waits here, then finds it done.
      const opened = await tx
        .update(meetings)
        .set({ status: 'live', startedAt, endedAt: null })
        .where(and(eq(meetings.id, meeting.id), or(ne(meetings.status, 'live'), isNull(meetings.startedAt))))
        .returning({ venueId: meetings.venueId });
      if (opened[0]) await keepLayout(tx, { id: meeting.id, venueId: opened[0].venueId });
    });
  }
  const blueprint = await eventBlueprint(deps.db, { ...meeting, status: 'live' });
  // Remember who came: it unlocks the event's debrief pack for them afterwards.
  await deps.db
    .insert(eventAttendees)
    .values({ meetingId: meeting.id, identity: who.identity, userId: who.userId ?? null, name: who.name })
    .onConflictDoUpdate({ target: [eventAttendees.meetingId, eventAttendees.identity], set: { lastJoinedAt: new Date(), name: who.name } });
  const isPresenter = who.isHost || role === 'speaker' || Boolean(who.email && meeting.presenterEmails.includes(who.email.toLowerCase()));
  const token = await deps.media.createJoinToken({
    roomName,
    identity: who.identity,
    name: who.name,
    isHost: who.isHost,
    metadata: { meetingCode: meeting.code, isPresenter, role },
  });
  return {
    status: 'admitted' as const,
    token,
    serverUrl: deps.media.url,
    isHost: who.isHost,
    identity: who.identity,
    muteOnEntry: meeting.muteOnEntry && !who.isHost,
    isPresenter,
    role,
    /** Which venue to build. An unknown id (an older server's venue) falls back to The Atrium. */
    venueId: blueprint ? meeting.venueId : (venueById(meeting.venueId)?.id ?? 'atrium'),
    /** The layout itself, when it was made in the venue builder. */
    venue: blueprint ? { id: meeting.venueId, blueprint } : null,
    /** The organiser's interest tags, for matchmaking. */
    interestTags: meeting.interestTags,
    /** The stage starts roped off when the host pre-agreed who presents. */
    stageRestricted: meeting.presenterEmails.length > 0,
    /** Events are never cut off by a plan; kept for older clients. */
    planLimitEndsAt: null,
    /** What this event includes, so the venue can show (or quietly lock) paid extras. */
    entitlements: { plan: ent.plan, pass: ent.pass, features: ent.features, breakoutRooms: ent.limits.breakoutRooms },
  };
}

export const meetingRoutes: FastifyPluginAsync = async (app) => {
  const { db, media, config, blockedWords } = app.deps;
  const secureCookies = config.APP_URL.startsWith('https://');

  // ----- Organisation scoped -----

  app.get<{ Params: { orgId: string }; Querystring: { scope?: string } }>('/orgs/:orgId/meetings', async (req) => {
    const user = requireUser(req);
    const { org } = await requireOrgRole(db, user, req.params.orgId);
    const past = req.query.scope === 'past';
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const rows = await db
      .select({ meeting: meetings, hostName: users.name })
      .from(meetings)
      .leftJoin(users, eq(users.id, meetings.hostId))
      .where(
        and(
          eq(meetings.orgId, org.id),
          past
            ? or(inArray(meetings.status, ['ended', 'cancelled']), lt(meetings.scheduledStart, dayAgo))
            : and(
                inArray(meetings.status, ['scheduled', 'live']),
                or(isNull(meetings.scheduledStart), gte(meetings.scheduledStart, dayAgo)),
              ),
        ),
      )
      .orderBy(past ? desc(meetings.createdAt) : asc(meetings.scheduledStart))
      .limit(200);
    return { meetings: rows.map((r) => ({ ...serializeMeeting(r.meeting, config.APP_URL), hostName: r.hostName })) };
  });

  app.post<{ Params: { orgId: string } }>('/orgs/:orgId/meetings', async (req, reply) => {
    const user = requireUser(req);
    const { org } = await requireOrgRole(db, user, req.params.orgId);
    const body = meetingInput.parse(req.body ?? {});
    body.title = maskText(body.title, blockedWords);
    if (body.interestTags) body.interestTags = cleanTags(body.interestTags, blockedWords);
    // A new event has no unlocks yet, so the plan alone decides.
    await checkVenue(db, org.id, body.venueId, eventEntitlements(effectivePlan(org)));
    let meeting: Meeting | undefined;
    for (let attempt = 0; attempt < 5 && !meeting; attempt++) {
      [meeting] = await db
        .insert(meetings)
        .values({ ...body, presenterEmails: body.presenterEmails ?? [], orgId: org.id, hostId: user.id, code: newMeetingCode() })
        .onConflictDoNothing()
        .returning();
    }
    if (!meeting) throw new HttpError(500, 'code_collision', 'Could not allocate a meeting code');
    await audit(db, req, { orgId: org.id, actorId: user.id, action: 'meeting.created', target: meeting.code });
    return reply.code(201).send({ meeting: serializeMeeting(meeting, config.APP_URL) });
  });

  // ----- Meeting scoped (by code) -----

  app.get<{ Params: { code: string } }>('/meetings/:code', async (req) => {
    const access = await loadMeeting(db, req.params.code, req.user);
    const { meeting, org } = access;
    const [host] = meeting.hostId ? await db.select({ name: users.name }).from(users).where(eq(users.id, meeting.hostId)) : [];
    const base = {
      code: meeting.code,
      title: meeting.title,
      orgName: org.name,
      hostName: host?.name ?? null,
      scheduledStart: meeting.scheduledStart,
      status: meeting.status,
      guestsAllowed: meeting.allowGuests && !org.membersOnlyMeetings,
      waitingRoom: meeting.waitingRoom,
      coverUrl: coverUrl(meeting),
      venueId: meeting.venueId,
      eventRole: access.eventRole,
    };
    // Full details (settings, description) only for org members.
    if (access.role) return { ...base, isHost: access.isHost, meeting: serializeMeeting(meeting, config.APP_URL) };
    return { ...base, isHost: false };
  });

  app.patch<{ Params: { code: string } }>('/meetings/:code', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    requireHost(access);
    const body = meetingInput.partial().parse(req.body ?? {});
    if (body.title) body.title = maskText(body.title, blockedWords);
    if (body.interestTags) body.interestTags = cleanTags(body.interestTags, blockedWords);
    // Saving the venue it already has is always fine (the plan may have changed since).
    if (body.venueId !== undefined && body.venueId !== access.meeting.venueId) await checkVenue(db, access.org.id, body.venueId, await entitlementsFor(db, access.meeting, access.org));
    const [updated] = await db.update(meetings).set(body).where(eq(meetings.id, access.meeting.id)).returning();
    if (updated!.status === 'live' && updated!.venueId !== access.meeting.venueId) await keepLayout(db, updated!);
    await audit(db, req, { orgId: access.org.id, actorId: user.id, action: 'meeting.updated', target: access.meeting.code });
    return { meeting: serializeMeeting(updated!, config.APP_URL) };
  });

  app.delete<{ Params: { code: string } }>('/meetings/:code', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    requireHost(access);
    await media.endRoom(roomNameFor(access.meeting.code));
    await db.update(meetings).set({ status: 'cancelled', endedAt: new Date() }).where(eq(meetings.id, access.meeting.id));
    await audit(db, req, { orgId: access.org.id, actorId: user.id, action: 'meeting.cancelled', target: access.meeting.code });
    return { ok: true };
  });

  app.post<{ Params: { code: string } }>(
    '/meetings/:code/join',
    // Generous, because a whole office can arrive from one address in the same minute.
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const access = await loadMeeting(db, req.params.code, req.user);
      const { meeting, org } = access;
      const body = joinBody.parse(req.body ?? {});
      if (meeting.status === 'cancelled') throw badRequest('This meeting was cancelled', 'cancelled');

      const user = req.user;
      if (!user && (!meeting.allowGuests || org.membersOnlyMeetings)) {
        throw unauthorized('Sign in to join this meeting');
      }
      if (user && !access.role && org.membersOnlyMeetings) {
        throw forbidden(`Only members of ${org.name} can join this meeting`);
      }

      const name = user?.name ?? body.displayName;
      if (!name) throw badRequest('Enter your name to join', 'name_required');
      if (!user && hasBlockedWord(name, blockedWords)) throw badRequest('Please choose a different name', 'name_not_allowed');

      const identity = user ? `u_${user.id}` : guestIdentity(req, reply, secureCookies);
      if (!access.isHost && (await isBanned(db, meeting.id, identity))) throw BANNED();

      // Waiting room: anyone outside the organisation waits for the host (speakers, co-hosts and sponsors walk in).
      if (meeting.waitingRoom && !access.role && access.eventRole === 'attendee') {
        const [request] = await db
          .insert(admissionRequests)
          .values({ meetingId: meeting.id, displayName: name, userId: user?.id })
          .returning();
        return reply.code(202).send({ status: 'waiting', requestId: request!.id });
      }

      const result = await issueJoin({ db, media }, access, { identity, name, isHost: access.isHost, email: user?.email, role: access.eventRole, userId: user?.id });
      await audit(db, req, { orgId: org.id, actorId: user?.id, action: 'meeting.joined', target: meeting.code, metadata: { identity, guest: !user } });
      return result;
    },
  );

  // Waiting guests poll this until the host admits or denies them.
  app.get<{ Params: { code: string; requestId: string } }>('/meetings/:code/admission/:requestId', async (req, reply) => {
    const access = await loadMeeting(db, req.params.code, req.user);
    if (!/^[0-9a-f-]{36}$/i.test(req.params.requestId)) throw notFound();
    const [request] = await db
      .select()
      .from(admissionRequests)
      .where(and(eq(admissionRequests.id, req.params.requestId), eq(admissionRequests.meetingId, access.meeting.id)));
    if (!request) throw notFound('Request not found');
    if (request.status === 'pending') return { status: 'waiting' };
    if (request.status === 'denied') return { status: 'denied' };
    if (request.status === 'consumed') throw badRequest('This admission was already used', 'consumed');
    // Admitted: hand out a token exactly once.
    const claimed = await db
      .update(admissionRequests)
      .set({ status: 'consumed' })
      .where(and(eq(admissionRequests.id, request.id), eq(admissionRequests.status, 'admitted')))
      .returning();
    if (!claimed.length) throw badRequest('This admission was already used', 'consumed');
    const identity = request.userId ? `u_${request.userId}` : guestIdentity(req, reply, secureCookies);
    if (await isBanned(db, access.meeting.id, identity)) throw BANNED();
    const [waiting] = request.userId ? await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, request.userId)) : [];
    const role = waiting ? eventRole(access.meeting, waiting, false) : 'attendee';
    return issueJoin({ db, media }, access, { identity, name: request.displayName, isHost: role === 'cohost', email: waiting?.email, role, userId: request.userId });
  });

  app.get<{ Params: { code: string } }>('/meetings/:code/admissions', async (req) => {
    const access = await loadMeeting(db, req.params.code, requireUser(req));
    requireHost(access);
    const pending = await db
      .select({ id: admissionRequests.id, displayName: admissionRequests.displayName, createdAt: admissionRequests.createdAt })
      .from(admissionRequests)
      .where(and(eq(admissionRequests.meetingId, access.meeting.id), eq(admissionRequests.status, 'pending')))
      .orderBy(asc(admissionRequests.createdAt));
    return { pending };
  });

  app.post<{ Params: { code: string; requestId: string } }>('/meetings/:code/admissions/:requestId', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    requireHost(access);
    const body = z.object({ admit: z.boolean() }).parse(req.body);
    const updated = await db
      .update(admissionRequests)
      .set({ status: body.admit ? 'admitted' : 'denied', decidedAt: new Date() })
      .where(
        and(
          eq(admissionRequests.id, req.params.requestId),
          eq(admissionRequests.meetingId, access.meeting.id),
          eq(admissionRequests.status, 'pending'),
        ),
      )
      .returning();
    if (!updated.length) throw notFound('Request not found');
    return { ok: true };
  });

  const hostAction = (action: 'remove' | 'mute') =>
    async (req: FastifyRequest<{ Params: { code: string; identity: string } }>) => {
      const user = requireUser(req);
      const access = await loadMeeting(db, req.params.code, user);
      requireHost(access);
      const room = roomNameFor(access.meeting.code);
      if (action === 'remove') await media.removeParticipant(room, req.params.identity);
      else await media.muteParticipant(room, req.params.identity);
      await audit(db, req, { orgId: access.org.id, actorId: user.id, action: `meeting.participant_${action === 'remove' ? 'removed' : 'muted'}`, target: req.params.identity });
      return { ok: true };
    };

  app.post('/meetings/:code/participants/:identity/remove', hostAction('remove'));
  app.post('/meetings/:code/participants/:identity/mute', hostAction('mute'));

  // Host: mute a batch of people at once, e.g. everyone in the auditorium.
  app.post<{ Params: { code: string } }>('/meetings/:code/mute-many', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    requireHost(access);
    const body = z.object({ identities: z.array(z.string().min(1).max(100)).max(1000) }).parse(req.body ?? {});
    const room = roomNameFor(access.meeting.code);
    const results = await Promise.allSettled(body.identities.map((id) => media.muteParticipant(room, id)));
    const muted = results.filter((r) => r.status === 'fulfilled').length;
    await audit(db, req, { orgId: access.org.id, actorId: user.id, action: 'meeting.audience_muted', target: access.meeting.code, metadata: { count: muted } });
    return { ok: true, muted };
  });

  // Turn a PowerPoint deck into a PDF so it can go on the big screen.
  // Conversion is CPU heavy, so it is rate limited, size capped, and needs
  // either a live event (presenters may be guests) or a signed-in user (the
  // solo demo, rehearsing before an event).
  await app.register(async (scoped) => {
    scoped.addContentTypeParser(
      [PPTX_TYPE, 'application/vnd.ms-powerpoint', 'application/octet-stream'],
      { parseAs: 'buffer', bodyLimit: MAX_DECK_BYTES },
      (_req, body, done) => done(null, body),
    );
    const opts = { config: { rateLimit: { max: 6, timeWindow: '10 minutes' } }, bodyLimit: MAX_DECK_BYTES };
    const converter = { officeUrl: config.OFFICE_URL, soffice: config.SOFFICE_PATH };
    // Can PowerPoint decks be uploaded here? Lets the slide picker and `mingle doctor` say so up front.
    scoped.get('/slides/status', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async () => officeStatus(converter));
    const convert = async (req: FastifyRequest, reply: FastifyReply, orgId: string | null, target: string) => {
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) throw badRequest('Upload a .pptx file', 'no_file');
      const pdf = await convertDeckToPdf(req.body, converter);
      if (orgId) await audit(db, req, { orgId, actorId: req.user?.id, action: 'meeting.slides_converted', target, metadata: { bytes: req.body.length } });
      return reply.type('application/pdf').send(pdf);
    };
    scoped.post<{ Params: { code: string } }>('/meetings/:code/slides/convert', opts, async (req, reply) => {
      const access = await loadMeeting(db, req.params.code, req.user);
      if (!access.isHost) {
        // Only people actually admitted to this event: they prove it with their join token.
        const token = req.headers['x-mingle-token'];
        const grant = typeof token === 'string' ? await media.verifyJoinToken(token) : null;
        if (!grant || grant.room !== roomNameFor(access.meeting.code)) throw forbidden('Join the event to upload slides');
        if (access.meeting.status !== 'live') throw badRequest('Slides can be converted once the event is live', 'not_live');
      }
      return convert(req, reply, access.org.id, access.meeting.code);
    });
    scoped.post('/slides/convert', opts, async (req, reply) => {
      requireUser(req);
      return convert(req, reply, null, '');
    });
  });

  app.post<{ Params: { code: string } }>('/meetings/:code/end', async (req) => {
    const user = requireUser(req);
    const access = await loadMeeting(db, req.params.code, user);
    requireHost(access);
    await endMeeting(db, media, access.meeting);
    await audit(db, req, { orgId: access.org.id, actorId: user.id, action: 'meeting.ended', target: access.meeting.code });
    return { ok: true };
  });
};

export async function endMeeting(db: Db, media: MediaService, meeting: Meeting) {
  await media.endRoom(roomNameFor(meeting.code));
  await db
    .update(meetings)
    .set({ status: 'ended', endedAt: new Date(), startedAt: null })
    .where(eq(meetings.id, meeting.id));
}
