import { and, eq, gt, gte, inArray, isNull, lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { cardExchanges, eventActivity, eventAttendees, eventEncounters, eventHeat, eventPresence, feedback, meetings, registrations, users, type Meeting } from '../db/schema.js';
import type { EventEntitlements } from '../entitlements.js';
import type { Mailer } from './mailer.js';

/** A conversation counts as meaningful after this long together (docs/ROADMAP.md, section 4). */
export const MEANINGFUL_SECONDS = 60;
export const SLOT_SECONDS = 300;

/** How much of the report an event gets: headline numbers for everyone, the talk and attendance numbers on Host, all of it with Pro or an Event Pass. */
export type ReportLevel = 'headline' | 'basic' | 'full';

export function reportLevel(ent: Pick<EventEntitlements, 'plan' | 'features'>): ReportLevel {
  if (ent.features.includes('analytics')) return 'full';
  return ent.plan === 'free' ? 'headline' : 'basic';
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface EventReport {
  attendees: number;
  registered: number;
  minutes: number;
  /** Conversations of a minute or more, each pair counted once. */
  conversations: number;
  /** On average, how many people each attendee had one with. */
  metEach: number;
  conversationsPerHour: number;
  ratings: { yes: number; ok: number; no: number };
  cards: number;
  peak: number | null;
  curve: Array<{ at: string; people: number }> | null;
  talk: { people: number; averageMinutes: number } | null;
  matches: { shown: number; followed: number } | null;
  reactions: number | null;
  confetti: number | null;
  comments: string[] | null;
  heat: Array<[number, number, number]> | null;
  /** Dots and lines without names: the report shows how the room mixed, not who talked to whom. */
  network: { minutes: number[]; links: Array<[number, number, number]> } | null;
}

export async function eventReport(db: Db, meeting: Pick<Meeting, 'id'>, level: ReportLevel): Promise<EventReport> {
  const id = meeting.id;
  const a = sql<string>`least(${eventEncounters.fromIdentity}, ${eventEncounters.toIdentity})`;
  const b = sql<string>`greatest(${eventEncounters.fromIdentity}, ${eventEncounters.toIdentity})`;
  const [people, activity, pairs, slots, rated, [cards], [reg]] = await Promise.all([
    db.select({ identity: eventAttendees.identity }).from(eventAttendees).where(eq(eventAttendees.meetingId, id)),
    db.select().from(eventActivity).where(eq(eventActivity.meetingId, id)),
    db
      .select({ a, b, seconds: sql<number>`max(${eventEncounters.seconds})`.mapWith(Number) })
      .from(eventEncounters)
      .where(eq(eventEncounters.meetingId, id))
      .groupBy(a, b)
      .having(gte(sql`max(${eventEncounters.seconds})`, MEANINGFUL_SECONDS)),
    db
      .select({ slot: eventPresence.slot, people: sql<number>`count(*)`.mapWith(Number) })
      .from(eventPresence)
      .where(eq(eventPresence.meetingId, id))
      .groupBy(eventPresence.slot)
      .orderBy(eventPresence.slot),
    db.select({ rating: feedback.rating, comment: feedback.comment }).from(feedback).where(eq(feedback.meetingId, id)).orderBy(feedback.createdAt),
    db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(cardExchanges).where(eq(cardExchanges.meetingId, id)),
    db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(registrations).where(eq(registrations.meetingId, id)),
  ]);
  const sum = (f: (r: (typeof activity)[number]) => number) => activity.reduce((n, r) => n + f(r), 0);
  const seconds = sum((r) => r.seconds);
  const n = people.length;
  const metEach = n ? (pairs.length * 2) / n : 0;
  const basic = level !== 'headline';
  const watched = activity.filter((r) => r.talkSeconds >= 60);
  const report: EventReport = {
    attendees: n,
    registered: reg?.n ?? 0,
    minutes: n ? Math.round(seconds / 60 / n) : 0,
    conversations: pairs.length,
    metEach: round1(metEach),
    conversationsPerHour: seconds >= 600 ? round1((pairs.length * 2) / (seconds / 3600)) : 0,
    ratings: { yes: rated.filter((r) => r.rating === 3).length, ok: rated.filter((r) => r.rating === 2).length, no: rated.filter((r) => r.rating === 1).length },
    cards: cards?.n ?? 0,
    peak: null,
    curve: null,
    talk: null,
    matches: null,
    reactions: null,
    confetti: null,
    comments: null,
    heat: null,
    network: null,
  };
  if (basic) {
    report.peak = slots.reduce((m, s) => Math.max(m, s.people), 0);
    report.curve = fillSlots(slots);
    report.talk = { people: watched.length, averageMinutes: watched.length ? Math.round(watched.reduce((t, r) => t + r.talkSeconds, 0) / 60 / watched.length) : 0 };
    report.matches = { shown: sum((r) => r.nudgesShown), followed: sum((r) => r.nudgesFollowed) };
    report.reactions = sum((r) => r.reactions);
    report.confetti = sum((r) => r.confetti);
    report.comments = rated.map((r) => r.comment).filter(Boolean);
  }
  if (level === 'full') {
    const heat = await db.select({ x: eventHeat.x, z: eventHeat.z, seconds: eventHeat.seconds }).from(eventHeat).where(eq(eventHeat.meetingId, id));
    report.heat = heat.map((h) => [h.x, h.z, h.seconds]);
    const bySeconds = new Map(activity.map((r) => [r.identity, r.seconds]));
    const index = new Map(people.map((p, i) => [p.identity, i]));
    report.network = {
      minutes: people.map((p) => Math.round((bySeconds.get(p.identity) ?? 0) / 60)),
      links: pairs.flatMap((p) => {
        const i = index.get(p.a);
        const j = index.get(p.b);
        return i === undefined || j === undefined ? [] : [[i, j, p.seconds] as [number, number, number]];
      }),
    };
  }
  return report;
}

/** The curve with its quiet slots put back as zeros (up to a day apart; a venue reopened next week starts a new stretch). */
function fillSlots(slots: Array<{ slot: number; people: number }>) {
  const out: Array<{ at: string; people: number }> = [];
  let prev: number | null = null;
  for (const s of slots) {
    if (prev !== null && s.slot - prev <= 86400 / SLOT_SECONDS) for (let k = prev + 1; k < s.slot; k++) out.push({ at: new Date(k * SLOT_SECONDS * 1000).toISOString(), people: 0 });
    out.push({ at: new Date(s.slot * SLOT_SECONDS * 1000).toISOString(), people: s.people });
    prev = s.slot;
  }
  return out;
}

/**
 * Emails each organiser a link to their report once their event has been over
 * for a few minutes. Runs on a timer rather than when the event ends, so a
 * restart in between loses nothing, and people's last numbers are in.
 */
export async function sendReports(deps: { db: Db; mailer: Mailer; appUrl: string }, now = new Date()): Promise<number> {
  const { db, mailer, appUrl } = deps;
  const due = await db
    .select({ id: meetings.id, code: meetings.code, title: meetings.title, email: users.email })
    .from(meetings)
    .innerJoin(users, eq(users.id, meetings.hostId))
    .where(and(eq(meetings.status, 'ended'), isNull(meetings.reportSentAt), lt(meetings.endedAt, new Date(now.getTime() - 5 * 60_000)), gt(meetings.endedAt, new Date(now.getTime() - 86_400_000))))
    .limit(50);
  let sent = 0;
  for (const m of due) {
    // Claim it first, so two servers (or two ticks) never send it twice.
    const claimed = await db
      .update(meetings)
      .set({ reportSentAt: now })
      .where(and(eq(meetings.id, m.id), isNull(meetings.reportSentAt)))
      .returning({ id: meetings.id });
    if (!claimed.length) continue;
    const r = await eventReport(db, m, 'headline');
    // Someone trying a venue on their own doesn't need a report about it.
    if (r.attendees < 3) continue;
    const met = r.conversations === 1 ? '1 conversation of a minute or more' : `${r.conversations} conversations of a minute or more`;
    try {
      await mailer.send({
        to: m.email,
        subject: `How ${m.title} went`,
        text: `${r.attendees} people came to ${m.title}, and stayed ${r.minutes} minutes on average.\n\nThey had ${met}. That is ${r.metEach} new people each. ${r.cards} business ${r.cards === 1 ? 'card' : 'cards'} changed hands.\n\nThe full report is ready.`,
        action: { label: 'See the report', url: `${appUrl}/report/${m.code}` },
      });
      sent++;
    } catch {
      // Try again on the next tick.
      await db.update(meetings).set({ reportSentAt: null }).where(inArray(meetings.id, [m.id]));
    }
  }
  return sent;
}

/** Old per-person numbers, deleted on the schedule the privacy notice gives. The event keeps nothing about who met whom. */
export async function purgeInsights(db: Db, now = new Date()) {
  const old = db.select({ id: meetings.id }).from(meetings).where(lt(sql`coalesce(${meetings.endedAt}, ${meetings.createdAt})`, new Date(now.getTime() - 365 * 86_400_000)));
  await db.delete(eventEncounters).where(inArray(eventEncounters.meetingId, old));
  await db.delete(eventPresence).where(inArray(eventPresence.meetingId, old));
  await db.delete(eventActivity).where(inArray(eventActivity.meetingId, old));
  await db.delete(feedback).where(lt(feedback.createdAt, new Date(now.getTime() - 365 * 86_400_000)));
}

