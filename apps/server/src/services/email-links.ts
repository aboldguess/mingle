import { and, eq, gt, isNull } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { emailTokens, type User } from '../db/schema.js';
import { newToken, sha256 } from '../lib/crypto.js';
import type { Mailer } from './mailer.js';

export type EmailPurpose = 'verify' | 'reset' | 'login';

const TTL_MS: Record<EmailPurpose, number> = {
  verify: 3 * 24 * 60 * 60 * 1000,
  reset: 60 * 60 * 1000,
  login: 60 * 60 * 1000,
};

/** Create a single-use link token. Older unused tokens for the same purpose stop working. */
export async function issueEmailToken(db: Db, user: User, purpose: EmailPurpose, guestIdentity?: string): Promise<string> {
  const token = newToken();
  await db
    .update(emailTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(emailTokens.userId, user.id), eq(emailTokens.purpose, purpose), isNull(emailTokens.usedAt)));
  await db.insert(emailTokens).values({
    userId: user.id,
    purpose,
    tokenHash: sha256(token),
    email: user.email.toLowerCase(),
    guestIdentity: guestIdentity ?? null,
    expiresAt: new Date(Date.now() + TTL_MS[purpose]),
  });
  return token;
}

/** Use up a token: returns the user id and email it was issued for, or null if it is invalid, used or expired. */
export async function consumeEmailToken(db: Db, token: string, purpose: EmailPurpose): Promise<{ userId: string; email: string; guestIdentity: string | null } | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const [row] = await db
    .update(emailTokens)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(emailTokens.tokenHash, sha256(token)),
        eq(emailTokens.purpose, purpose),
        isNull(emailTokens.usedAt),
        gt(emailTokens.expiresAt, new Date()),
      ),
    )
    .returning({ userId: emailTokens.userId, email: emailTokens.email, guestIdentity: emailTokens.guestIdentity });
  return row ?? null;
}

export async function sendVerificationEmail(db: Db, mailer: Mailer, appUrl: string, user: User) {
  const token = await issueEmailToken(db, user, 'verify');
  await mailer.send({
    to: user.email,
    subject: 'Confirm your email for Mingle',
    text: `Hi ${user.name},\n\nPlease confirm this is your email address so we can send you event invitations and let you reset your password if you ever need to.\n\nThe link works for 3 days. If you didn't sign up for Mingle, you can ignore this email.`,
    action: { label: 'Confirm my email', url: `${appUrl}/verify-email?token=${token}` },
  });
}

export async function sendPasswordResetEmail(db: Db, mailer: Mailer, appUrl: string, user: User) {
  const token = await issueEmailToken(db, user, 'reset');
  await mailer.send({
    to: user.email,
    subject: 'Reset your Mingle password',
    text: `Hi ${user.name},\n\nSomeone (hopefully you) asked to reset your Mingle password. The link below works once, for the next hour.\n\nIf you didn't ask for this, you can ignore this email: your password stays the same.`,
    action: { label: 'Choose a new password', url: `${appUrl}/reset-password?token=${token}` },
  });
}

/**
 * A one-click sign-in link. With a guest identity it also saves that guest's
 * Passport: the cards they collected move to the account when the link is used.
 */
export async function sendSignInEmail(db: Db, mailer: Mailer, appUrl: string, user: User, guestIdentity?: string) {
  const token = await issueEmailToken(db, user, 'login', guestIdentity);
  const text = guestIdentity
    ? `Hi ${user.name},\n\nHere's the link to save your Mingle Passport. It keeps your avatar and the business cards people gave you, so they're there at your next event, on any computer.\n\nThe link works once, for the next hour. If you didn't ask for this, you can ignore this email.`
    : `Hi ${user.name},\n\nHere's your link to sign in to Mingle. It works once, for the next hour.\n\nIf you didn't ask for this, you can ignore this email.`;
  await mailer.send({
    to: user.email,
    subject: guestIdentity ? 'Save your Mingle Passport' : 'Your Mingle sign-in link',
    text,
    action: { label: guestIdentity ? 'Save my Passport' : 'Sign in to Mingle', url: `${appUrl}/welcome?token=${token}` },
  });
}
