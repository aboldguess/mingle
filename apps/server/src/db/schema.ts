import { sql } from 'drizzle-orm';
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { Blueprint } from '../blueprint.js';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const orgRole = pgEnum('org_role', ['owner', 'admin', 'member']);
export const meetingStatus = pgEnum('meeting_status', ['scheduled', 'live', 'ended', 'cancelled']);

/** One in-world screen: a stored event file and the page (slide) on show. */
export interface ScreenState {
  fileId: string;
  page: number;
  /** Who put it up, for "Ana's slides". */
  by: string;
  at: string;
}

export const users = pgTable(
  'users',
  {
    id: id(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_email_unique').on(sql`lower(${t.email})`)],
);

export const sessions = pgTable(
  'sessions',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('sessions_token_hash_unique').on(t.tokenHash), index('sessions_user_idx').on(t.userId)],
);

export const organizations = pgTable(
  'organizations',
  {
    id: id(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    plan: text('plan').notNull().default('free'),
    stripeCustomerId: text('stripe_customer_id'),
    stripeSubscriptionId: text('stripe_subscription_id'),
    subscriptionStatus: text('subscription_status'),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    /** Require every participant to be a signed-in org member (no guests). */
    membersOnlyMeetings: boolean('members_only_meetings').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('organizations_slug_unique').on(t.slug), uniqueIndex('organizations_stripe_customer_unique').on(t.stripeCustomerId)],
);

export const memberships = pgTable(
  'memberships',
  {
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: orgRole('role').notNull().default('member'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] }), index('memberships_user_idx').on(t.userId)],
);

export const invitations = pgTable(
  'invitations',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: orgRole('role').notNull().default('member'),
    tokenHash: text('token_hash').notNull(),
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('invitations_token_hash_unique').on(t.tokenHash), index('invitations_org_idx').on(t.orgId)],
);

export const meetings = pgTable(
  'meetings',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    hostId: uuid('host_id').references(() => users.id, { onDelete: 'set null' }),
    /** Public, hard-to-guess join code, e.g. "kdu-xmpq-wza". Also the LiveKit room name suffix. */
    code: text('code').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    scheduledStart: timestamp('scheduled_start', { withTimezone: true }),
    durationMinutes: integer('duration_minutes').notNull().default(60),
    status: meetingStatus('status').notNull().default('scheduled'),
    allowGuests: boolean('allow_guests').notNull().default(true),
    waitingRoom: boolean('waiting_room').notNull().default(false),
    muteOnEntry: boolean('mute_on_entry').notNull().default(false),
    /**
     * Pre-agreed presenters, by email. When any are listed the stage starts
     * roped off: only these people (and hosts) can walk up to the podium.
     */
    presenterEmails: text('presenter_emails').array().notNull().default(sql`'{}'::text[]`),
    /** Co-hosts get the host's controls; sponsor staff get a sponsor badge. By email, like presenters (speakers). */
    cohostEmails: text('cohost_emails').array().notNull().default(sql`'{}'::text[]`),
    sponsorEmails: text('sponsor_emails').array().notNull().default(sql`'{}'::text[]`),
    /** IANA time zone the organiser plans in, e.g. "Europe/London". Times are stored in UTC. */
    timeZone: text('time_zone').notNull().default('Europe/London'),
    /** Most registrations accepted (null = no limit). */
    capacity: integer('capacity'),
    registrationOpen: boolean('registration_open').notNull().default(true),
    /** Up to three questions asked when people register. */
    questions: text('questions').array().notNull().default(sql`'{}'::text[]`),
    /** Which venue the event is in: a venue id from apps/server/src/venues.ts (and apps/web/src/world/venues). */
    venueId: text('venue_id').notNull().default('atrium'),
    /** Up to 20 interest tags the organiser offers; delegates pick up to five for matchmaking. */
    interestTags: text('interest_tags').array().notNull().default(sql`'{}'::text[]`),
    /** Bumped on each cover upload, for cache busting. 0 = no cover. */
    coverVersion: integer('cover_version').notNull().default(0),
    /**
     * What each in-world screen shows, so it stays put when the presenter
     * walks away and late arrivals see it straight away. Keyed by screen
     * ('main' = the big screen, 'podA'/'podB' = the screens beside the pod
     * whiteboards).
     */
    screens: jsonb('screens').$type<Record<string, ScreenState>>().notNull().default({}),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** When the organiser was emailed the event's report. */
    reportSentAt: timestamp('report_sent_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('meetings_code_unique').on(t.code),
    index('meetings_org_start_idx').on(t.orgId, t.scheduledStart),
    index('meetings_status_idx').on(t.status),
  ],
);

/** Guests waiting for a host to admit them, when the meeting has a waiting room. */
export const admissionRequests = pgTable(
  'admission_requests',
  {
    id: id(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    createdAt: createdAt(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
  },
  (t) => [index('admission_requests_meeting_idx').on(t.meetingId, t.status)],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    orgId: uuid('org_id').references(() => organizations.id, { onDelete: 'cascade' }),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    target: text('target'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_logs_org_created_idx').on(t.orgId, t.createdAt)],
);

/** Single-use email links: address verification and password reset. Only the hash is stored. */
export const emailTokens = pgTable(
  'email_tokens',
  {
    id: id(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose').notNull(),
    tokenHash: text('token_hash').notNull(),
    /** For verification: the address being verified, so a later email change can't reuse it. */
    email: text('email').notNull(),
    /** Magic links that save a guest's Passport: the guest identity whose cards move to the account. */
    guestIdentity: text('guest_identity'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('email_tokens_hash_unique').on(t.tokenHash), index('email_tokens_user_idx').on(t.userId, t.purpose)],
);

/** Someone reported another person at an event. Reviewed by the organiser and the server operator. */
export const reports = pgTable(
  'reports',
  {
    id: id(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    reporterIdentity: text('reporter_identity').notNull(),
    reporterUserId: uuid('reporter_user_id').references(() => users.id, { onDelete: 'set null' }),
    reportedIdentity: text('reported_identity').notNull(),
    reportedName: text('reported_name').notNull(),
    reason: text('reason').notNull(),
    details: text('details'),
    status: text('status').notNull().default('open'),
    createdAt: createdAt(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [index('reports_meeting_idx').on(t.meetingId, t.status)],
);

/** People a host banned from an event: they are removed and cannot join it again. */
export const meetingBans = pgTable(
  'meeting_bans',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    identity: text('identity').notNull(),
    name: text('name'),
    bannedBy: uuid('banned_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.identity] })],
);

/** Mingle Passport: how you look and what your name tag and card say, at every event. */
export const passports = pgTable('passports', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  color: text('color'),
  look: jsonb('look').$type<Record<string, unknown>>(),
  tag: text('tag').notNull().default(''),
  goal: text('goal').notNull().default(''),
  contact: text('contact').notNull().default(''),
  pronouns: text('pronouns').notNull().default(''),
  /** Optional LinkedIn profile, canonical https://www.linkedin.com/in/<handle>. Only ever shared on a card you hand over. */
  linkedin: text('linkedin').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** An event's cover image, kept in Postgres so a self-hosted server needs no file store. */
export const eventCovers = pgTable('event_covers', {
  meetingId: uuid('meeting_id')
    .primaryKey()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  mime: text('mime').notNull(),
  data: bytea('data').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** People who registered on an event's public page. */
export const registrations = pgTable(
  'registrations',
  {
    id: id(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    email: text('email').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    answers: text('answers').array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('registrations_meeting_email_unique').on(t.meetingId, sql`lower(${t.email})`), index('registrations_user_idx').on(t.userId)],
);

/**
 * A business card someone chose to hand to someone else at an event. Handing
 * it over is the giver's consent; the recipient keeps it in their connections
 * book. Identities are LiveKit identities (u_<user id> or g_<guest id>).
 */
export const cardExchanges = pgTable(
  'card_exchanges',
  {
    id: id(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    fromIdentity: text('from_identity').notNull(),
    fromUserId: uuid('from_user_id').references(() => users.id, { onDelete: 'cascade' }),
    toIdentity: text('to_identity').notNull(),
    toUserId: uuid('to_user_id').references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tag: text('tag').notNull().default(''),
    goal: text('goal').notNull().default(''),
    contact: text('contact').notNull().default(''),
    pronouns: text('pronouns').notNull().default(''),
    linkedin: text('linkedin').notNull().default(''),
    color: text('color'),
    look: jsonb('look').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('card_exchanges_unique').on(t.meetingId, t.fromIdentity, t.toIdentity),
    index('card_exchanges_to_user_idx').on(t.toUserId),
    index('card_exchanges_to_identity_idx').on(t.toIdentity),
  ],
);

/** Private notes you keep about someone in your connections book. Keyed by their identity. */
export const connectionNotes = pgTable(
  'connection_notes',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    identity: text('identity').notNull(),
    note: text('note').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.identity] })],
);

/**
 * One-off unlocks bought for a single event (see entitlements.ts). A row is
 * written as "pending" when checkout starts and turns "paid" when Stripe says so.
 */
export const eventAddons = pgTable(
  'event_addons',
  {
    id: id(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    addon: text('addon').notNull(),
    quantity: integer('quantity').notNull().default(1),
    /** Total charged, in pence. */
    amountPence: integer('amount_pence').notNull(),
    currency: text('currency').notNull().default('gbp'),
    status: text('status').notNull().default('pending'),
    stripeSessionId: text('stripe_session_id'),
    purchasedBy: uuid('purchased_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    paidAt: timestamp('paid_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('event_addons_session_unique').on(t.stripeSessionId), index('event_addons_meeting_idx').on(t.meetingId, t.status), index('event_addons_org_idx').on(t.orgId)],
);

/** Processed Stripe webhook event ids, for idempotency. */
export const stripeEvents = pgTable('stripe_events', {
  id: text('id').primaryKey(),
  type: text('type').notNull(),
  createdAt: createdAt(),
});

export type User = typeof users.$inferSelect;
export type Organization = typeof organizations.$inferSelect;
export type Meeting = typeof meetings.$inferSelect;
export type OrgRole = (typeof orgRole.enumValues)[number];

/** What a booth TV shows. See docs/VENUES.md, "The booth TV". */
export interface BoothTv {
  mode: 'loop' | 'manual';
  /** Hash of the deck (a PDF in booth_assets), or null for the idle card. */
  deck: string | null;
  deckName: string;
  /** Loop: seconds per slide, 4 to 60. */
  seconds: number;
  /** Loop: when slide 0 was shown (ms since epoch); everyone derives the current slide from this. */
  loopStart: number;
  /** Manual: the slide on show. */
  index: number;
  /** Manual: when staff last changed slide (ms); after 10 minutes it falls back to Loop. */
  changedAt: number;
}

export interface BoothModel {
  hash: string;
  name: string;
  caption: string;
  onShow: boolean;
  triangles: number;
}

/**
 * An exhibitor at an event: the company in one booth slot of the event's
 * venue, the staff (by email) who may change it, and what the booth shows.
 */
export const exhibitors = pgTable(
  'exhibitors',
  {
    id: id(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    /** A booth slot id from the venue (VenueDef.booths). */
    slot: text('slot').notNull(),
    name: text('name').notNull(),
    color: text('color').notNull().default('#5b6170'),
    tagline: text('tagline').notNull().default(''),
    link: text('link').notNull().default(''),
    staffEmails: text('staff_emails').array().notNull().default(sql`'{}'::text[]`),
    tv: jsonb('tv').$type<BoothTv>().notNull(),
    models: jsonb('models').$type<BoothModel[]>().notNull().default(sql`'[]'::jsonb`),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('exhibitors_meeting_slot_unique').on(t.meetingId, t.slot)],
);

/**
 * Booth files (checked 3D models and slide decks), content addressed by
 * SHA-256 and kept in Postgres like event covers, so backups include them
 * and a self-hosted server needs no file store.
 */
export const boothAssets = pgTable('booth_assets', {
  hash: text('hash').primaryKey(),
  kind: text('kind').notNull(),
  mime: text('mime').notNull(),
  size: integer('size').notNull(),
  data: bytea('data').notNull(),
  createdAt: createdAt(),
});

/**
 * Slides and files uploaded to an event. They stay on the platform after the
 * event and make up its debrief pack. Kept in Postgres, like covers, so a
 * self-hosted server needs no separate file store and `mingle backup` covers
 * them. Select the metadata columns explicitly: `data` and `pdf` are big.
 */
export const eventFiles = pgTable(
  'event_files',
  {
    id: id(),
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** slides (PDF or PowerPoint), image, whiteboard (a saved board) or file (anything else). */
    kind: text('kind').notNull(),
    mime: text('mime').notNull(),
    bytes: integer('bytes').notNull(),
    data: bytea('data').notNull(),
    /** A PDF copy for the in-world screens (PowerPoint and Word decks, converted once at upload). */
    pdf: bytea('pdf'),
    /** Shown in the debrief pack. Hosts can hide a file without deleting it. */
    inDebrief: boolean('in_debrief').notNull().default(true),
    uploaderId: uuid('uploader_id').references(() => users.id, { onDelete: 'set null' }),
    /** LiveKit identity of whoever uploaded it (u_<id> or g_<guest id>). */
    uploaderIdentity: text('uploader_identity').notNull(),
    uploaderName: text('uploader_name').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('event_files_meeting_idx').on(t.meetingId, t.createdAt)],
);

/** Everyone who walked into an event: unlocks its debrief pack for them afterwards. */
export const eventAttendees = pgTable(
  'event_attendees',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    identity: text('identity').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    firstJoinedAt: timestamp('first_joined_at', { withTimezone: true }).notNull().defaultNow(),
    lastJoinedAt: timestamp('last_joined_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.identity] }), index('event_attendees_user_idx').on(t.userId)],
);

/** Venues an organisation designed in the venue builder. Events use one with venue_id 'v_<id>'. */
export const venues = pgTable(
  'venues',
  {
    id: id(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Always the output of parseBlueprint. */
    blueprint: jsonb('blueprint').$type<Blueprint>().notNull(),
    /** Goes up with every save, so two people editing can't overwrite each other unseen. */
    version: integer('version').notNull().default(1),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Deleted from the list. The row stays, so events already set in it still open. */
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [index('venues_org_idx').on(t.orgId, t.updatedAt)],
);

/** The layout a live event opened with. Everyone in the room must be standing in the same building, whatever is saved meanwhile. */
export const eventVenues = pgTable('event_venues', {
  meetingId: uuid('meeting_id')
    .primaryKey()
    .references(() => meetings.id, { onDelete: 'cascade' }),
  venueId: text('venue_id').notNull(),
  blueprint: jsonb('blueprint').$type<Blueprint>().notNull(),
});

export type VenueRow = typeof venues.$inferSelect;
export type EventFile = typeof eventFiles.$inferSelect;

// ----- Measurement (docs/MEASUREMENT.md). Rolled-up numbers only: position trails never reach the server. -----

/** What one person did at an event, added up. */
export const eventActivity = pgTable(
  'event_activity',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    identity: text('identity').notNull(),
    seconds: integer('seconds').notNull().default(0),
    /** Time in the main hall or on stage while something was on the big screen. */
    talkSeconds: integer('talk_seconds').notNull().default(0),
    nudgesShown: integer('nudges_shown').notNull().default(0),
    nudgesFollowed: integer('nudges_followed').notNull().default(0),
    reactions: integer('reactions').notNull().default(0),
    confetti: integer('confetti').notNull().default(0),
    /** Seconds connected to the media server, from its webhooks: what the event costs to run. */
    mediaSeconds: integer('media_seconds').notNull().default(0),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.identity] })],
);

/** Who was there in each five-minute slot, for the attendance curve. `slot` is unix time / 300. */
export const eventPresence = pgTable(
  'event_presence',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    slot: integer('slot').notNull(),
    identity: text('identity').notNull(),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.slot, t.identity] })],
);

/** Seconds one person spent in conversation with another, as their own browser saw it. Each side reports; reports take the longer. */
export const eventEncounters = pgTable(
  'event_encounters',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    fromIdentity: text('from_identity').notNull(),
    toIdentity: text('to_identity').notNull(),
    seconds: integer('seconds').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.fromIdentity, t.toIdentity] })],
);

/** Person-seconds spent on each square metre of the floor. Not tied to anyone. */
export const eventHeat = pgTable(
  'event_heat',
  {
    meetingId: uuid('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    x: integer('x').notNull(),
    z: integer('z').notNull(),
    seconds: integer('seconds').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.meetingId, t.x, t.z] })],
);

/** "Was this worth your time?", after an event or the solo demo (no meeting). */
export const feedback = pgTable(
  'feedback',
  {
    id: id(),
    meetingId: uuid('meeting_id').references(() => meetings.id, { onDelete: 'cascade' }),
    /** Set for events, so changing your mind replaces your answer. */
    identity: text('identity'),
    /** 1 = no, 2 = sort of, 3 = yes. */
    rating: integer('rating').notNull(),
    comment: text('comment').notNull().default(''),
    /** Demo feedback: where the visitor came from (see funnelDaily). */
    source: text('source'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('feedback_meeting_identity_unique').on(t.meetingId, t.identity), index('feedback_created_idx').on(t.createdAt)],
);

/** How many visits reached each step, per day and source. Counts only: no ids, no cookies. */
export const funnelDaily = pgTable(
  'funnel_daily',
  {
    day: text('day').notNull(),
    step: text('step').notNull(),
    source: text('source').notNull(),
    count: integer('count').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.step, t.source] })],
);
