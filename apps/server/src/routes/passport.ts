import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { cardExchanges, connectionNotes, meetings, organizations, passports, users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { createSession, publicUser, requireUser } from '../lib/auth.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { hasBlockedWord, maskText } from '../lib/filter.js';
import { normaliseLinkedIn } from '../lib/linkedin.js';
import { cardInput, IDENTITY_RE, passportInput } from '../lib/passport.js';
import { consumeEmailToken, sendSignInEmail } from '../services/email-links.js';
import { roomNameFor } from '../services/livekit.js';
import { createOrganization } from '../services/orgs.js';
import { loadMeeting, readGuestIdentity } from './meetings.js';

const email = z.string().trim().toLowerCase().email().max(254);
const identityParam = z.string().regex(IDENTITY_RE, 'not a person id');
const userIdOf = (identity: string) => (identity.startsWith('u_') ? identity.slice(2) : null);

/**
 * Mingle Passport (your look and card, stored on your account), the
 * connections book (business cards people handed you, at every event), and
 * one-click email sign-in, which is also how a guest saves their Passport.
 */
export const passportRoutes: FastifyPluginAsync = async (app) => {
  const { db, media, config, mailer, blockedWords } = app.deps;
  const secureCookies = config.APP_URL.startsWith('https://');
  const mask = (s: string) => maskText(s, blockedWords);
  const sendQuietly = (what: string, send: () => Promise<void>) =>
    send().catch((err) => {
      app.log.error({ err }, `${what} email failed`);
      app.deps.alerts.notify(`mail:${what}`, 'Email could not be sent', `${what}: ${(err as Error).message}`);
    });

  // ----- Passport -----

  app.get('/passport', async (req) => {
    const user = requireUser(req);
    const [p] = await db.select().from(passports).where(eq(passports.userId, user.id));
    return { passport: p ? { color: p.color, look: p.look, tag: p.tag, goal: p.goal, contact: p.contact, pronouns: p.pronouns, linkedin: p.linkedin, updatedAt: p.updatedAt } : null };
  });

  app.put('/passport', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req) => {
    const user = requireUser(req);
    const body = passportInput.parse(req.body ?? {});
    const values = {
      ...body,
      tag: body.tag === undefined ? undefined : mask(body.tag),
      goal: body.goal === undefined ? undefined : mask(body.goal),
      pronouns: body.pronouns === undefined ? undefined : mask(body.pronouns),
      updatedAt: new Date(),
    };
    const [p] = await db
      .insert(passports)
      .values({ userId: user.id, ...values })
      .onConflictDoUpdate({ target: passports.userId, set: values })
      .returning();
    return { passport: { color: p!.color, look: p!.look, tag: p!.tag, goal: p!.goal, contact: p!.contact, pronouns: p!.pronouns, linkedin: p!.linkedin, updatedAt: p!.updatedAt } };
  });

  // ----- Handing over a business card -----

  app.post<{ Params: { code: string } }>(
    '/meetings/:code/cards',
    { config: { rateLimit: { max: 60, timeWindow: '10 minutes' } } },
    async (req) => {
      const access = await loadMeeting(db, req.params.code, req.user);
      // Only people in the event can hand out cards there: they prove it with their join token.
      const token = req.headers['x-mingle-token'];
      const grant = typeof token === 'string' ? await media.verifyJoinToken(token) : null;
      if (!grant || grant.room !== roomNameFor(access.meeting.code)) throw forbidden('Join the event to swap cards');
      const body = z.object({ to: identityParam, card: cardInput }).parse(req.body ?? {});
      if (body.to === grant.identity) throw badRequest('That is your own card', 'self');
      const from = grant.identity;
      const [fromUser, toUser] = await Promise.all(
        [userIdOf(from), userIdOf(body.to)].map(async (id) => {
          if (!id || !/^[0-9a-f-]{36}$/.test(id)) return null;
          const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, id));
          return u?.id ?? null;
        }),
      );
      const card = {
        name: mask(body.card.name),
        tag: mask(body.card.tag),
        goal: mask(body.card.goal),
        contact: body.card.contact,
        pronouns: mask(body.card.pronouns),
        linkedin: body.card.linkedin,
        color: body.card.color ?? null,
        look: body.card.look ?? null,
      };
      await db
        .insert(cardExchanges)
        .values({ meetingId: access.meeting.id, fromIdentity: from, fromUserId: fromUser, toIdentity: body.to, toUserId: toUser, ...card })
        .onConflictDoUpdate({ target: [cardExchanges.meetingId, cardExchanges.fromIdentity, cardExchanges.toIdentity], set: { ...card, createdAt: new Date() } });
      return { ok: true };
    },
  );

  // ----- The connections book -----

  /** Who is asking: an account, or this browser's guest identity. */
  const owner = (req: { user: { id: string } | null } & Parameters<typeof readGuestIdentity>[0]) => {
    if (req.user) return { userId: req.user.id, identities: [`u_${req.user.id}`] };
    const guest = readGuestIdentity(req);
    return guest ? { userId: null, identities: [guest] } : null;
  };

  app.get('/connections', async (req) => {
    const who = owner(req);
    if (!who) return { connections: [], guest: true };
    const received = await db
      .select({ card: cardExchanges, code: meetings.code, title: meetings.title, orgName: organizations.name })
      .from(cardExchanges)
      .innerJoin(meetings, eq(meetings.id, cardExchanges.meetingId))
      .innerJoin(organizations, eq(organizations.id, meetings.orgId))
      .where(who.userId ? or(eq(cardExchanges.toUserId, who.userId), inArray(cardExchanges.toIdentity, who.identities)) : inArray(cardExchanges.toIdentity, who.identities))
      .orderBy(desc(cardExchanges.createdAt))
      .limit(2000);
    // Cards we handed out, to show which connections were a two-way swap.
    const given = await db
      .select({ meetingId: cardExchanges.meetingId, to: cardExchanges.toIdentity, toUserId: cardExchanges.toUserId })
      .from(cardExchanges)
      .where(who.userId ? or(eq(cardExchanges.fromUserId, who.userId), inArray(cardExchanges.fromIdentity, who.identities)) : inArray(cardExchanges.fromIdentity, who.identities));
    const gaveTo = new Set(given.flatMap((g) => [g.to, g.toUserId ? `u_${g.toUserId}` : '']).filter(Boolean));
    const notes = who.userId ? await db.select().from(connectionNotes).where(eq(connectionNotes.userId, who.userId)) : [];
    const noteOf = new Map(notes.map((n) => [n.identity, n.note]));

    type Connection = {
      id: string;
      name: string;
      tag: string;
      goal: string;
      contact: string;
      pronouns: string;
      linkedin: string;
      color: string | null;
      look: unknown;
      swapped: boolean;
      note: string;
      lastMet: Date;
      events: Array<{ code: string; title: string; orgName: string; at: Date }>;
    };
    const people = new Map<string, Connection>();
    for (const r of received) {
      const c = r.card;
      const id = c.fromUserId ? `u_${c.fromUserId}` : c.fromIdentity;
      if (who.identities.includes(id)) continue;
      let p = people.get(id);
      if (!p) {
        // Rows are newest first, so the first card we see is their latest one.
        p = { id, name: c.name, tag: c.tag, goal: c.goal, contact: c.contact, pronouns: c.pronouns, linkedin: c.linkedin || normaliseLinkedIn(c.contact) || '', color: c.color, look: c.look, swapped: false, note: noteOf.get(id) ?? '', lastMet: c.createdAt, events: [] };
        people.set(id, p);
      }
      p.swapped ||= gaveTo.has(c.fromIdentity) || gaveTo.has(id);
      if (!p.events.some((e) => e.code === r.code)) p.events.push({ code: r.code, title: r.title, orgName: r.orgName, at: c.createdAt });
    }
    return { connections: [...people.values()], guest: !who.userId };
  });

  app.put<{ Params: { identity: string } }>('/connections/:identity/note', async (req) => {
    const user = requireUser(req);
    const identity = identityParam.parse(req.params.identity);
    const { note } = z.object({ note: z.string().max(2000) }).parse(req.body ?? {});
    if (!note.trim()) {
      await db.delete(connectionNotes).where(and(eq(connectionNotes.userId, user.id), eq(connectionNotes.identity, identity)));
      return { ok: true };
    }
    await db
      .insert(connectionNotes)
      .values({ userId: user.id, identity, note })
      .onConflictDoUpdate({ target: [connectionNotes.userId, connectionNotes.identity], set: { note, updatedAt: new Date() } });
    return { ok: true };
  });

  /** Forget someone: their cards to you and your note about them are deleted. */
  app.delete<{ Params: { identity: string } }>('/connections/:identity', async (req) => {
    const who = owner(req);
    if (!who) throw notFound();
    const identity = identityParam.parse(req.params.identity);
    const uid = userIdOf(identity);
    const fromThem = uid ? or(eq(cardExchanges.fromIdentity, identity), eq(cardExchanges.fromUserId, uid)) : eq(cardExchanges.fromIdentity, identity);
    const toMe = who.userId ? or(eq(cardExchanges.toUserId, who.userId), inArray(cardExchanges.toIdentity, who.identities)) : inArray(cardExchanges.toIdentity, who.identities);
    await db.delete(cardExchanges).where(and(fromThem, toMe));
    if (who.userId) await db.delete(connectionNotes).where(and(eq(connectionNotes.userId, who.userId), eq(connectionNotes.identity, identity)));
    return { ok: true };
  });

  // ----- Email sign-in, and saving a guest's Passport -----

  const findUser = async (address: string) => {
    const [u] = await db.select().from(users).where(sql`lower(${users.email}) = ${address}`).limit(1);
    return u ?? null;
  };

  app.post('/auth/magic-link', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req) => {
    const body = z.object({ email }).parse(req.body ?? {});
    const user = await findUser(body.email);
    // Same answer whether or not the account exists.
    if (user && !user.disabledAt) await sendQuietly('sign-in', () => sendSignInEmail(db, mailer, config.APP_URL, user));
    return { ok: true };
  });

  /**
   * A guest at the end of an event: "keep the people you met". Creates a
   * password-free account if there isn't one, and emails a link; the cards move
   * to the account only when that link is used, so nobody can claim them by
   * typing someone else's address.
   */
  app.post('/passport/save', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req) => {
    if (req.user) return { ok: true, signedIn: true };
    const guest = readGuestIdentity(req);
    if (!guest) throw badRequest('Join an event first, then save your Passport', 'no_guest');
    const body = z.object({ email, name: z.string().trim().min(1).max(100) }).parse(req.body ?? {});
    if (hasBlockedWord(body.name, blockedWords)) throw badRequest('Please choose a different name', 'name_not_allowed');
    let user = await findUser(body.email);
    if (!user) {
      user = await db.transaction(async (tx) => {
        const [created] = await tx.insert(users).values({ email: body.email, name: body.name, passwordHash: null }).returning();
        await createOrganization(tx, { name: `${body.name}'s team`, ownerId: created!.id });
        return created!;
      });
      await audit(db, req, { actorId: user.id, action: 'user.signup', metadata: { via: 'passport' } });
    }
    if (!user.disabledAt) await sendQuietly('passport', () => sendSignInEmail(db, mailer, config.APP_URL, user, guest));
    return { ok: true };
  });

  app.post('/auth/magic', { config: { rateLimit: { max: config.AUTH_RATE_LIMIT_PER_MIN, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { token } = z.object({ token: z.string().max(200) }).parse(req.body ?? {});
    const used = await consumeEmailToken(db, token, 'login');
    if (!used) throw badRequest('That link has expired or was already used. Ask for a new one.', 'bad_token');
    const [user] = await db
      .update(users)
      .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
      .where(and(eq(users.id, used.userId), sql`lower(${users.email}) = ${used.email}`))
      .returning();
    if (!user || user.disabledAt) throw badRequest('That account is not available', 'bad_token');
    let saved = 0;
    if (used.guestIdentity) {
      const moved = await db
        .update(cardExchanges)
        .set({ toUserId: user.id })
        .where(and(eq(cardExchanges.toIdentity, used.guestIdentity), isNull(cardExchanges.toUserId)))
        .returning({ id: cardExchanges.id });
      await db.update(cardExchanges).set({ fromUserId: user.id }).where(and(eq(cardExchanges.fromIdentity, used.guestIdentity), isNull(cardExchanges.fromUserId)));
      saved = moved.length;
    }
    await createSession(db, reply, req, user.id, secureCookies);
    await audit(db, req, { actorId: user.id, action: 'user.login', metadata: { via: used.guestIdentity ? 'passport' : 'magic_link', saved } });
    return { user: publicUser(user), saved, hasPassword: Boolean(user.passwordHash) };
  });
};
