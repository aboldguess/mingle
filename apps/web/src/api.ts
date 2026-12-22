import type { Blueprint } from './world/venues/blueprint';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    credentials: 'same-origin',
    headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new ApiError(res.status, data?.error?.code ?? 'error', data?.error?.message ?? `Request failed (${res.status})`);
  }
  return data as T;
}

/** A venue made in the venue builder. Lists leave the logo out of the blueprint. */
export interface SavedVenue {
  /** 'v_<uuid>', as events store it. */
  id: string;
  name: string;
  version: number;
  updatedAt: string;
  blueprint: Blueprint;
}

export type Role = 'owner' | 'admin' | 'member';

export interface Me {
  user: { id: string; email: string; name: string; emailVerified?: boolean };
  orgs: Array<{ id: string; name: string; slug: string; plan: string; role: Role }>;
  isPlatformAdmin: boolean;
}

export interface Meeting {
  id: string;
  orgId: string;
  hostId: string | null;
  hostName?: string | null;
  code: string;
  title: string;
  description: string | null;
  scheduledStart: string | null;
  durationMinutes: number;
  status: 'scheduled' | 'live' | 'ended' | 'cancelled';
  allowGuests: boolean;
  waitingRoom: boolean;
  muteOnEntry: boolean;
  presenterEmails?: string[];
  cohostEmails?: string[];
  sponsorEmails?: string[];
  timeZone?: string;
  capacity?: number | null;
  registrationOpen?: boolean;
  questions?: string[];
  coverUrl?: string | null;
  /** Which venue the event is in (apps/web/src/world/venues). */
  venueId?: string;
  interestTags?: string[];
  joinUrl: string;
  eventUrl?: string;
}

export type PlanId = 'free' | 'host' | 'pro';

/** null means no limit. Mirrors apps/server/src/entitlements.ts. */
export interface Limits {
  delegatesPerEvent: number | null;
  breakoutRooms: number | null;
  teamMembers: number | null;
  sponsorsPerEvent: number | null;
  fileRetentionDays: number | null;
}

export interface PlanInfo {
  id: PlanId;
  name: string;
  tagline: string;
  monthlyPence: number;
  annualPence: number;
  limits: Limits;
  features: string[];
  highlights: Array<{ text: string; soon: boolean }>;
}

export interface AddonInfo {
  id: string;
  name: string;
  description: string;
  pricePence: number;
  stackable: boolean;
  /** False while the feature it unlocks is still being built: shown as coming soon. */
  available: boolean;
  pass: boolean;
}

export interface PlansResponse {
  billingEnabled: boolean;
  currency: 'gbp';
  plans: PlanInfo[];
  addons: AddonInfo[];
}

/** What one event includes, for its organiser. */
export interface EventEntitlementsInfo {
  billingEnabled: boolean;
  plan: { id: PlanId; name: string };
  entitlements: { plan: PlanId; pass: boolean; limits: Limits; features: string[] };
  capacity: number | null;
  doorLimit: number | null;
  registrations: number;
  bought: Array<{ addon: string; name: string; quantity: number; paidAt: string | null; amountPence: number }>;
  offers: AddonInfo[];
}

/** £19, £9.50. */
export function pounds(pence: number): string {
  return pence % 100 === 0 ? `£${pence / 100}` : `£${(pence / 100).toFixed(2)}`;
}

/** "50", or "No limit". */
export function limitText(n: number | null, unit = ''): string {
  return n === null ? 'No limit' : `${n.toLocaleString('en-GB')}${unit}`;
}

export interface OrgDetails {
  org: {
    id: string;
    name: string;
    slug: string;
    plan: string;
    effectivePlan: PlanId;
    subscriptionStatus: string | null;
    currentPeriodEnd: string | null;
    membersOnlyMeetings: boolean;
  };
  role: Role;
  plan: PlanInfo;
  limits: Limits;
  usage: { members: number };
  billingEnabled: boolean;
}

export interface JoinResult {
  status: 'admitted';
  token: string;
  serverUrl: string;
  isHost: boolean;
  identity: string;
  muteOnEntry: boolean;
  /** Pre-agreed presenter (or host): allowed past the stage rope. */
  isPresenter?: boolean;
  /** The stage starts roped off for everyone but presenters. */
  stageRestricted?: boolean;
  planLimitEndsAt: string | null;
  /** Which venue to build. */
  venueId?: string;
  /** The layout itself, when it was made in the venue builder. */
  venue?: { id: string; blueprint: unknown } | null;
  interestTags?: string[];
  /** What this event includes, so the venue can quietly lock paid extras for the organiser. */
  entitlements?: { plan: PlanId; pass: boolean; features: string[]; breakoutRooms: number | null };
}

export function formatWhen(iso: string | null): string {
  if (!iso) return 'Anytime';
  return new Date(iso).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Build an .ics calendar file for a meeting so people can add it to Outlook/Google/Apple calendars. */
export function buildIcs(m: Pick<Meeting, 'title' | 'description' | 'scheduledStart' | 'durationMinutes' | 'joinUrl' | 'code'>): string {
  const start = m.scheduledStart ? new Date(m.scheduledStart) : new Date();
  const end = new Date(start.getTime() + m.durationMinutes * 60000);
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
  const description = `${m.description ? `${m.description}\n\n` : ''}Join with Mingle: ${m.joinUrl}`;
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Mingle//Meetings//EN',
    'BEGIN:VEVENT',
    `UID:${m.code}@mingle`,
    `DTSTAMP:${fmt(new Date())}`,
    `DTSTART:${fmt(start)}`,
    `DTEND:${fmt(end)}`,
    `SUMMARY:${esc(m.title)}`,
    `DESCRIPTION:${esc(description)}`,
    `LOCATION:${esc(m.joinUrl)}`,
    `URL:${m.joinUrl}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}
