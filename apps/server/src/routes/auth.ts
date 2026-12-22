import { isOperator } from './insights.js';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { memberships, organizations, sessions, users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { createSession, destroySession, publicUser, requireUser, SESSION_COOKIE } from '../lib/auth.js';
import { hashPassword, verifyPassword } from '../lib/crypto.js';
import { sha256 } from '../lib/crypto.js';
import { badRequest, conflict, unauthorized } from '../lib/errors.js';
import { hasBlockedWord } from '../lib/filter.js';
import { consumeEmailToken, sendPasswordResetEmail, sendVerificationEmail } from '../services/email-links.js';
import { createOrganization } from '../services/orgs.js';

const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(10, 'must be at least 10 characters').max(200);

const signupBody = z.object({
  email,
  password,
  name: z.string().trim().min(1).max(100),
  orgName: z.string().trim().min(1).max(100).optional(),
});

const loginBody = z.object({ email, password: z.string().min(1).max(200) });

// Used to keep login timing the same whether or not the email exists.
const DUMMY_HASH = hashPassword('not-a-real-password-just-timing');

export const authRoutes: FastifyPluginAsync = async (app) => {
  const { db, config, mailer, blockedWords } = app.deps;
  const checkName = (name: string) => {
    if (hasBlockedWord(name, blockedWords)) throw badRequest('Please choose a different name', 'name_not_allowed');
  };
  /** Email problems are logged, never shown to the person (or used to probe for accounts). */
  const sendQuietly = (what: string, send: () => Promise<void>) =>
    send().catch((err) => {
      app.log.error({ err }, `${what} email failed`);
      app.deps.alerts.notify(`mail:${what}`, 'Email could not be sent', `${what}: ${(err as Error).message}`);
    });
  const secureCookies = config.APP_URL.startsWith('https://');
  const authRateLimit = { config: { rateLimit: { max: config.AUTH_RATE_LIMIT_PER_MIN, timeWindow: '1 minute' } } };

  app.post('/signup', authRateLimit, async (req, reply) => {
    const body = signupBody.parse(req.body);
    const [existing] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${body.email}`)
      .limit(1);
    checkName(body.name);
    if (body.orgName) checkName(body.orgName);
    // A guest who saved their Passport but never used the emailed link has a
    // password-free, unconfirmed account. Signing up properly takes it over, so
    // nobody can squat an address by typing it into "save my Passport".
    if (existing && !existing.passwordHash && !existing.emailVerifiedAt && !existing.disabledAt) {
      const [user] = await db.update(users).set({ name: body.name, passwordHash: await hashPassword(body.password) }).where(eq(users.id, existing.id)).returning();
      const [m] = await db.select({ orgId: memberships.orgId }).from(memberships).where(eq(memberships.userId, existing.id)).orderBy(memberships.createdAt).limit(1);
      const orgId = m?.orgId ?? (await createOrganization(db, { name: body.orgName ?? `${body.name}'s team`, ownerId: existing.id })).id;
      await createSession(db, reply, req, existing.id, secureCookies);
      await audit(db, req, { orgId, actorId: existing.id, action: 'user.signup', metadata: { claimed: true } });
      await sendQuietly('verification', () => sendVerificationEmail(db, mailer, config.APP_URL, user!));
      return reply.code(201).send({ user: publicUser(user!), orgId });
    }
    if (existing) throw conflict('An account with that email already exists', 'email_taken');

    const passwordHash = await hashPassword(body.password);
    const { user, org } = await db.transaction(async (tx) => {
      const [user] = await tx.insert(users).values({ email: body.email, name: body.name, passwordHash }).returning();
      const org = await createOrganization(tx, { name: body.orgName ?? `${body.name}'s team`, ownerId: user!.id });
      return { user: user!, org };
    });

    await createSession(db, reply, req, user.id, secureCookies);
    await audit(db, req, { orgId: org.id, actorId: user.id, action: 'user.signup' });
    await sendQuietly('verification', () => sendVerificationEmail(db, mailer, config.APP_URL, user));
    return reply.code(201).send({ user: publicUser(user), orgId: org.id });
  });

  // ----- Email verification -----

  app.post('/verify-email/send', { config: { rateLimit: { max: 3, timeWindow: '10 minutes' } } }, async (req) => {
    const user = requireUser(req);
    if (user.emailVerifiedAt) return { ok: true, alreadyVerified: true };
    await sendQuietly('verification', () => sendVerificationEmail(db, mailer, config.APP_URL, user));
    return { ok: true };
  });

  app.post('/verify-email', authRateLimit, async (req) => {
    const { token } = z.object({ token: z.string().max(200) }).parse(req.body);
    const used = await consumeEmailToken(db, token, 'verify');
    if (!used) throw badRequest('That link has expired or was already used. Sign in and send a new one.', 'bad_token');
    const [user] = await db
      .update(users)
      .set({ emailVerifiedAt: new Date() })
      .where(and(eq(users.id, used.userId), sql`lower(${users.email}) = ${used.email}`))
      .returning();
    if (!user) throw badRequest('That link is for a different email address', 'bad_token');
    await audit(db, req, { actorId: user.id, action: 'user.email_verified' });
    return { ok: true, user: publicUser(user) };
  });

  // ----- Password reset -----

  app.post('/password/forgot', { config: { rateLimit: { max: 5, timeWindow: '10 minutes' } } }, async (req) => {
    const body = z.object({ email }).parse(req.body);
    const [user] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${body.email}`)
      .limit(1);
    // Same answer whether or not the account exists, so this can't be used to find accounts.
    if (user && !user.disabledAt) {
      await sendQuietly('password reset', () => sendPasswordResetEmail(db, mailer, config.APP_URL, user));
      await audit(db, req, { actorId: user.id, action: 'user.password_reset_requested' });
    }
    return { ok: true };
  });

  app.post('/password/reset', authRateLimit, async (req, reply) => {
    const body = z.object({ token: z.string().max(200), password }).parse(req.body);
    const used = await consumeEmailToken(db, body.token, 'reset');
    if (!used) throw badRequest('That reset link has expired or was already used. Ask for a new one.', 'bad_token');
    const passwordHash = await hashPassword(body.password);
    // Following the emailed link proves the address, so it also counts as verification.
    const [user] = await db
      .update(users)
      .set({ passwordHash, emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
      .where(eq(users.id, used.userId))
      .returning();
    if (!user || user.disabledAt) throw badRequest('That account is not available', 'bad_token');
    // Sign out everywhere else: whoever knew the old password loses access.
    await db.delete(sessions).where(eq(sessions.userId, user.id));
    await createSession(db, reply, req, user.id, secureCookies);
    await audit(db, req, { actorId: user.id, action: 'user.password_reset' });
    return { user: publicUser(user) };
  });

  app.post('/login', authRateLimit, async (req, reply) => {
    const body = loginBody.parse(req.body);
    const [user] = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${body.email}`)
      .limit(1);
    const ok = user?.passwordHash ? await verifyPassword(body.password, user.passwordHash) : (await DUMMY_HASH, false);
    if (!user || !ok || user.disabledAt) {
      await audit(db, req, { actorId: user?.id, action: 'user.login_failed', metadata: { email: body.email } });
      throw unauthorized('Incorrect email or password');
    }
    await createSession(db, reply, req, user.id, secureCookies);
    await audit(db, req, { actorId: user.id, action: 'user.login' });
    return { user: publicUser(user) };
  });

  app.post('/logout', async (req, reply) => {
    await destroySession(db, reply, req);
    return { ok: true };
  });

  app.get('/me', async (req) => {
    const user = requireUser(req);
    const orgs = await db
      .select({ id: organizations.id, name: organizations.name, slug: organizations.slug, plan: organizations.plan, role: memberships.role })
      .from(memberships)
      .innerJoin(organizations, eq(organizations.id, memberships.orgId))
      .where(eq(memberships.userId, user.id))
      .orderBy(memberships.createdAt);
    return { user: publicUser(user), orgs, isPlatformAdmin: isOperator(config, user) };
  });

  app.patch('/me', async (req) => {
    const user = requireUser(req);
    const body = z
      .object({ name: z.string().trim().min(1).max(100).optional(), currentPassword: z.string().optional(), newPassword: password.optional() })
      .parse(req.body);
    const update: Partial<typeof users.$inferInsert> = {};
    if (body.name) {
      checkName(body.name);
      update.name = body.name;
    }
    if (body.newPassword) {
      if (!user.passwordHash || !body.currentPassword || !(await verifyPassword(body.currentPassword, user.passwordHash))) {
        throw unauthorized('Current password is incorrect');
      }
      update.passwordHash = await hashPassword(body.newPassword);
    }
    const currentToken = req.cookies[SESSION_COOKIE];
    if (Object.keys(update).length) {
      const [updated] = await db.update(users).set(update).where(eq(users.id, user.id)).returning();
      if (body.newPassword) {
        // Keep this session, end every other one.
        if (currentToken) await db.delete(sessions).where(and(eq(sessions.userId, user.id), ne(sessions.tokenHash, sha256(currentToken))));
        await audit(db, req, { actorId: user.id, action: 'user.password_changed' });
      }
      return { user: publicUser(updated!) };
    }
    return { user: publicUser(user) };
  });
};
