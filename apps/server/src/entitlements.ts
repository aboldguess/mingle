/**
 * Entitlements: the single source of truth for what each plan includes, the
 * one-off unlocks an organiser can buy for a single event, and their prices.
 * docs/PRICING.md describes the same thing in words; keep the two in step.
 *
 * Ground rules this file encodes:
 * - Limits are checked when people register and at the door, never by ending or
 *   degrading a live event.
 * - The door lets a few extra people in over a delegate cap (DOOR_GRACE).
 * - Safety tools and the core experience are on every plan.
 */

export const PLAN_IDS = ['free', 'host', 'pro'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

/** Paid-for extras. Anything not listed here is on every plan. */
export const FEATURES = [
  /** Event name, colours and sponsor on the venue's signs (the in-venue Branding tool). */
  'branding',
  /** No "Made with Mingle" sign in the lobby. */
  'noSignage',
  /** Every deck and whiteboard kept and offered to delegates as a download afterwards. */
  'debriefPack',
  /** Every standard venue, not just the Atrium. */
  'allVenues',
  /** Premium venues. */
  'premiumVenues',
  /** Save venues made in the venue builder, and hold events in them. */
  'venueBuilder',
  /** Event analytics and CRM export. */
  'analytics',
  'prioritySupport',
] as const;
export type Feature = (typeof FEATURES)[number];

/**
 * Features this server can actually deliver today. An unlock that needs a
 * feature missing from this list is shown as "coming soon" and cannot be
 * bought, so nobody pays for something that isn't there.
 */
export const BUILT_FEATURES: ReadonlySet<Feature> = new Set<Feature>(['branding', 'allVenues', 'premiumVenues', 'venueBuilder', 'prioritySupport', 'debriefPack', 'analytics']);
/** Whether more breakout rooms than the venue's standard two can be used yet. */
export const EXTRA_BREAKOUT_ROOMS_BUILT = false;

/** null means no limit. */
export interface Limits {
  delegatesPerEvent: number | null;
  breakoutRooms: number | null;
  teamMembers: number | null;
  sponsorsPerEvent: number | null;
  /** How long uploaded slides and files are kept after an event. */
  fileRetentionDays: number | null;
}

export interface Plan {
  id: PlanId;
  name: string;
  tagline: string;
  /** Prices in pence (GBP). */
  monthlyPence: number;
  annualPence: number;
  limits: Limits;
  features: Feature[];
  /** Short lines for the pricing page. A line tied to a feature shows "coming soon" until it is built. */
  highlights: Array<{ text: string; feature?: Feature; built?: boolean }>;
}

export const PLANS: Record<PlanId, Plan> = {
  free: {
    id: 'free',
    name: 'Free',
    tagline: 'The whole Mingle experience for small events',
    monthlyPence: 0,
    annualPence: 0,
    limits: { delegatesPerEvent: 50, breakoutRooms: 2, teamMembers: 3, sponsorsPerEvent: 0, fileRetentionDays: 30 },
    features: [],
    highlights: [
      { text: 'Up to 50 delegates per event' },
      { text: 'No time limit' },
      { text: '2 breakout rooms with whiteboards' },
      { text: 'Slides on the big screen (PDF and PowerPoint)' },
      { text: 'Business cards, connections book and LinkedIn' },
      { text: 'Event page, registration and attendee CSV' },
      { text: 'Headline numbers after every event' },
    ],
  },
  host: {
    id: 'host',
    name: 'Host',
    tagline: 'For regular organisers',
    monthlyPence: 1900,
    annualPence: 19000,
    limits: { delegatesPerEvent: 200, breakoutRooms: 6, teamMembers: 10, sponsorsPerEvent: 2, fileRetentionDays: 365 },
    features: ['branding', 'noSignage', 'debriefPack', 'allVenues'],
    highlights: [
      { text: 'Up to 200 delegates per event' },
      { text: '6 breakout rooms', built: EXTRA_BREAKOUT_ROOMS_BUILT },
      { text: 'Your branding, no Mingle sign', feature: 'branding' },
      { text: 'Debrief pack for delegates', feature: 'debriefPack' },
      { text: 'All standard venues', feature: 'allVenues' },
      { text: 'Event report with attendance and talk numbers' },
      { text: '10 organisers' },
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'No limits',
    monthlyPence: 5900,
    annualPence: 59000,
    limits: { delegatesPerEvent: null, breakoutRooms: null, teamMembers: null, sponsorsPerEvent: null, fileRetentionDays: null },
    features: [...FEATURES],
    highlights: [
      { text: 'No delegate limit' },
      { text: 'Unlimited breakout rooms', built: EXTRA_BREAKOUT_ROOMS_BUILT },
      { text: 'Venue builder: design your own venue', feature: 'venueBuilder' },
      { text: 'Premium venues', feature: 'premiumVenues' },
      { text: 'Full event report: heat map, who-met-whom and spreadsheet', feature: 'analytics' },
      { text: 'Unlimited organisers' },
      { text: 'Priority support', feature: 'prioritySupport' },
    ],
  },
};

export function isPlanId(value: unknown): value is PlanId {
  return typeof value === 'string' && (PLAN_IDS as readonly string[]).includes(value);
}

/** Subscription statuses that keep paid features switched on. */
const ACTIVE_STATUSES = new Set(['active', 'trialing', 'past_due']);

/** The plan an organisation gets right now. "business" is a retired plan id, now Pro. */
export function effectivePlan(org: { plan: string; subscriptionStatus: string | null }): PlanId {
  const plan = org.plan === 'business' ? 'pro' : org.plan;
  if (!isPlanId(plan) || plan === 'free') return 'free';
  return org.subscriptionStatus && ACTIVE_STATUSES.has(org.subscriptionStatus) ? plan : 'free';
}

// ----- One-off unlocks for a single event -----

export const ADDON_IDS = ['pass_200', 'pass_500', 'pass_1000', 'delegates_50', 'rooms_4', 'debrief', 'branding', 'premium_venue'] as const;
export type AddonId = (typeof ADDON_IDS)[number];

export interface Addon {
  id: AddonId;
  name: string;
  description: string;
  pricePence: number;
  /** Can be bought more than once for the same event (it stacks). */
  stackable: boolean;
  /** What it grants. */
  grants: { features?: Feature[]; delegates?: number; breakoutRooms?: number; pass?: boolean };
}

export const ADDONS: Record<AddonId, Addon> = {
  pass_200: {
    id: 'pass_200',
    name: 'Event Pass, up to 200',
    description: 'Everything in Pro for this event, up to 200 delegates.',
    pricePence: 2900,
    stackable: false,
    grants: { pass: true, delegates: 200 },
  },
  pass_500: {
    id: 'pass_500',
    name: 'Event Pass, up to 500',
    description: 'Everything in Pro for this event, up to 500 delegates.',
    pricePence: 6900,
    stackable: false,
    grants: { pass: true, delegates: 500 },
  },
  pass_1000: {
    id: 'pass_1000',
    name: 'Event Pass, up to 1,000',
    description: 'Everything in Pro for this event, up to 1,000 delegates.',
    pricePence: 12900,
    stackable: false,
    grants: { pass: true, delegates: 1000 },
  },
  delegates_50: {
    id: 'delegates_50',
    name: '+50 delegates',
    description: "Raises this event's delegate limit by 50.",
    pricePence: 900,
    stackable: true,
    grants: { delegates: 50 },
  },
  rooms_4: {
    id: 'rooms_4',
    name: '+4 breakout rooms',
    description: 'Four more breakout rooms with whiteboards and screens.',
    pricePence: 500,
    stackable: true,
    grants: { breakoutRooms: 4 },
  },
  debrief: {
    id: 'debrief',
    name: 'Debrief pack',
    description: 'Keeps every deck and whiteboard and gives delegates a download link afterwards.',
    pricePence: 900,
    stackable: false,
    grants: { features: ['debriefPack'] },
  },
  branding: {
    id: 'branding',
    name: 'Branding',
    description: 'Your name, colours and sponsor on the venue, and no "Made with Mingle" sign.',
    pricePence: 900,
    stackable: false,
    grants: { features: ['branding', 'noSignage'] },
  },
  premium_venue: {
    id: 'premium_venue',
    name: 'Premium venue',
    description: 'Use any venue, including premium ones, for this event.',
    pricePence: 900,
    stackable: false,
    grants: { features: ['allVenues', 'premiumVenues'] },
  },
};

export function isAddonId(value: unknown): value is AddonId {
  return typeof value === 'string' && (ADDON_IDS as readonly string[]).includes(value);
}

/** Whether this server can deliver what the unlock promises. */
export function addonAvailable(addon: Addon): boolean {
  if (addon.grants.pass) return true;
  if (addon.grants.breakoutRooms) return EXTRA_BREAKOUT_ROOMS_BUILT;
  // An unlock is worth buying if at least its headline feature works here.
  if (addon.grants.features) return BUILT_FEATURES.has(addon.grants.features[0]!);
  return true;
}

/** An unlock bought for an event. */
export interface BoughtAddon {
  addon: string;
  quantity: number;
}

export interface EventEntitlements {
  plan: PlanId;
  /** True when an Event Pass makes this event Pro. */
  pass: boolean;
  limits: Limits;
  features: Feature[];
}

/** What one event gets: the organisation's plan plus any unlocks bought for that event. */
export function eventEntitlements(plan: PlanId, bought: BoughtAddon[] = []): EventEntitlements {
  const base = PLANS[plan];
  const limits: Limits = { ...base.limits };
  const features = new Set<Feature>(base.features);
  let pass = false;
  let extraDelegates = 0;
  let extraRooms = 0;
  let passDelegates = 0;
  for (const b of bought) {
    if (!isAddonId(b.addon)) continue;
    const a = ADDONS[b.addon];
    const qty = a.stackable ? Math.max(1, b.quantity) : 1;
    if (a.grants.pass) {
      pass = true;
      passDelegates = Math.max(passDelegates, a.grants.delegates ?? 0);
      continue;
    }
    if (a.grants.delegates) extraDelegates += a.grants.delegates * qty;
    if (a.grants.breakoutRooms) extraRooms += a.grants.breakoutRooms * qty;
    for (const f of a.grants.features ?? []) features.add(f);
  }
  if (pass && plan !== 'pro') {
    // Everything in Pro, with the delegate limit the pass was bought for.
    for (const f of PLANS.pro.features) features.add(f);
    Object.assign(limits, PLANS.pro.limits, { delegatesPerEvent: Math.max(passDelegates, base.limits.delegatesPerEvent ?? 0) });
  }
  if (limits.delegatesPerEvent !== null) limits.delegatesPerEvent += extraDelegates;
  if (limits.breakoutRooms !== null) limits.breakoutRooms += extraRooms;
  return { plan, pass, limits, features: FEATURES.filter((f) => features.has(f)) };
}

/** Extra people the door lets in over a delegate limit before saying the event is full. */
export function doorGrace(limit: number): number {
  return Math.max(5, Math.ceil(limit * 0.1));
}

/** Most people allowed in at once, grace included (null = no limit). */
export function doorLimit(limits: Limits): number | null {
  return limits.delegatesPerEvent === null ? null : limits.delegatesPerEvent + doorGrace(limits.delegatesPerEvent);
}

/** A plan as the pricing page sees it: highlights say which parts are still coming. */
export function publicPlan(plan: Plan) {
  return {
    ...plan,
    highlights: plan.highlights.map((h) => ({ text: h.text, soon: h.built === false || (h.feature !== undefined && !BUILT_FEATURES.has(h.feature)) })),
  };
}

/** An unlock as the pricing page and organisers see it. */
export function publicAddon(addon: Addon) {
  return { id: addon.id, name: addon.name, description: addon.description, pricePence: addon.pricePence, stackable: addon.stackable, available: addonAvailable(addon), pass: Boolean(addon.grants.pass) };
}

/** Price in pounds for display, e.g. 1900 -> "£19", 950 -> "£9.50". */
export function formatPounds(pence: number): string {
  return pence % 100 === 0 ? `£${pence / 100}` : `£${(pence / 100).toFixed(2)}`;
}
