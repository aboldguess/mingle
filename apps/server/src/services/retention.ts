import { and, isNotNull, lt, or } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { auditLogs, emailTokens, reports, sessions } from '../db/schema.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Deletes personal data once it is no longer needed, matching the retention
 * periods in the privacy notice (apps/web/src/pages/Legal.tsx). Runs hourly.
 */
export async function purgeExpiredData(db: Db, now = new Date()) {
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  await db.delete(emailTokens).where(or(lt(emailTokens.expiresAt, ago(7)), and(isNotNull(emailTokens.usedAt), lt(emailTokens.usedAt, ago(7)))));
  await db.delete(auditLogs).where(lt(auditLogs.createdAt, ago(365)));
  await db.delete(reports).where(lt(reports.createdAt, ago(365)));
}
