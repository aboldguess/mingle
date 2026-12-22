import { and, eq, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { auditLogs, emailTokens, eventFiles, meetings, organizations, reports, sessions } from '../db/schema.js';
import { entitlementsFor } from './entitlements.js';
import { purgeInsights } from './insights.js';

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
  await purgeEventFiles(db, now);
  await purgeInsights(db, now);
}

/**
 * Deletes an event's slides and files once its plan's keep period has passed
 * since the event ended (or was due to end, if it never ran).
 */
export async function purgeEventFiles(db: Db, now = new Date()) {
  const ended = sql<Date>`coalesce(${meetings.endedAt}, ${meetings.scheduledStart} + make_interval(mins => ${meetings.durationMinutes}), ${meetings.createdAt})`;
  const candidates = await db
    .selectDistinct({ id: meetings.id, ended, plan: organizations.plan, subscriptionStatus: organizations.subscriptionStatus })
    .from(eventFiles)
    .innerJoin(meetings, eq(meetings.id, eventFiles.meetingId))
    .innerJoin(organizations, eq(organizations.id, meetings.orgId))
    .where(and(sql`${meetings.status} <> 'live'`, lt(ended, new Date(now.getTime() - 30 * DAY))));
  // 30 days is the shortest any plan keeps files; past that, ask each event what it gets (its plan and unlocks).
  const expired: string[] = [];
  for (const m of candidates) {
    const days = (await entitlementsFor(db, m, m)).limits.fileRetentionDays;
    if (days !== null && new Date(m.ended).getTime() + days * DAY < now.getTime()) expired.push(m.id);
  }
  if (expired.length) await db.delete(eventFiles).where(inArray(eventFiles.meetingId, expired));
  return expired.length;
}
