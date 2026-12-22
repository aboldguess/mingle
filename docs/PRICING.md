# Mingle pricing and entitlements

Status: prices agreed by Phil on 2026-12-07. Supersedes the price table in
[ROADMAP.md](ROADMAP.md) section 6, rows 1 and 2. The code's single source of truth is
`apps/server/src/entitlements.ts`; this page and that file must agree.

## The idea in one paragraph

Three plans: **Free** gives the whole Mingle experience for small events, **Host** adds the things
that save an organiser time and make the event look like theirs, and **Pro** takes the limits away.
Anyone on Free or Host can also buy a **one-off unlock for a single event** (a bigger room, more
breakout rooms, the debrief pack, a nicer venue) without subscribing. Prices are low because our
cost is low, but they are pitched against what the organiser saves: no venue hire, no catering, no
travel, and no £500-a-month webinar licence.

## Ground rules (unchanged from the roadmap, now enforced in code)

1. **Attendees never pay to take part.** Joining, walking, talking, cards and LinkedIn are free.
2. **Never end or degrade a live event for a limit.** Limits are checked when an event is created,
   when people register and at the door. Once someone is inside, they stay.
3. **A little grace at the door.** A delegate cap lets 10% more people in (at least 5) before the
   door politely says the event is full. The organiser gets a quiet note afterwards, not a bill.
4. **Safety is never paywalled.** Report, block, ban, mute, waiting room and the word filter are on
   every plan.
5. **Upsells are quiet and at the point of need.** A small "Unlock" link next to the thing that is
   limited (the delegate box, the breakout-room count, the branding panel), shown only to the
   organiser, never to attendees, never as a pop-up, never during a talk.
6. **Cosmetics only** for anything ever sold to attendees later (roadmap chunk 9).

## What it costs us

LiveKit Cloud charges about $0.0005 per participant-minute plus about $0.12 per GB of video sent,
which its own calculator rounds to roughly $0.001 a minute: **about 5p per attendee-hour**. A
50-person, two-hour free event costs us about £5 on LiveKit Cloud and close to nothing on a
self-hosted Mac mini with local LiveKit. Slides, whiteboards and the debrief pack are a few MB of
storage per event. So the Free plan can be generous, and paid prices only need to cover support
and the occasional big event, not the marginal cost of a delegate.

For comparison, Zoom Webinars is listed at about $500 per host per month on Capterra, and
third-party estimates put a 500-seat webinar add-on at about £650 a year on top of a Zoom Pro
licence, for a grid of faces. An in-person 100-person networking event typically costs thousands in
venue and catering.

## The three plans

| | **Free** | **Host** | **Pro** |
| --- | --- | --- | --- |
| Price | £0 | **£19 / month** or £190 / year | **£59 / month** or £590 / year |
| Who it is for | Trying Mingle, meetups, small socials | Regular organisers, community groups, small agencies | Conferences, companies, venues |
| Delegates per event | 50 | 200 | No limit (fair use; very large events need a capacity check on a self-hosted server) |
| Event length | No limit | No limit | No limit |
| Breakout rooms with whiteboard | 2 | 6 | No limit |
| Venues | The Atrium (standard) | All standard venues | All venues, including premium |
| Venue builder: design your own venue ([VENUE_BUILDER.md](VENUE_BUILDER.md)) | Build, walk round and share | Build, walk round and share | Also save venues and hold events in them |
| Slides on the big screen (PDF and PowerPoint) | Yes | Yes | Yes |
| Podium and breakout-room screen controls | Yes | Yes | Yes |
| Whiteboards | Yes | Yes | Yes |
| Passport, business cards, connections book | Yes | Yes | Yes |
| LinkedIn on your card and connection requests | Yes | Yes | Yes |
| Public event page and registration | Yes | Yes | Yes |
| Co-hosts, speakers, sponsor badges | Yes | Yes | Yes |
| Team members (organisers in the organisation) | 3 | 10 | No limit |
| Event branding (name, colours, logo on the venue) | Mingle look | Yes | Yes |
| "Made with Mingle" sign in the lobby | Shown | Removed | Removed |
| Debrief pack (every slide deck and whiteboard, downloadable by delegates afterwards) | Add-on | Yes | Yes |
| Files kept after the event | 30 days | 1 year | While subscribed |
| Attendee list and CSV export | Yes | Yes | Yes |
| Sponsors with booths and lead reports (chunk 7) | No | 2 per event | No limit |
| Event report (attendance, conversations, ratings; see MEASUREMENT.md) | Headline numbers | Adds the curve, talks and comments | Adds the heat map, who-met-whom and spreadsheet |
| CRM export (chunk 4) | No | No | Yes |
| Support | Community | Email | Priority email |

Annual billing gives two months free. Pilot organisers get a coupon.

## One-off event unlocks (Free and Host)

Bought for one named event, paid once by card through Stripe Checkout, no subscription, no account
changes. They stack, and they never expire for that event. Pro needs none of them.

| Unlock | Price | What it does |
| --- | --- | --- |
| **Event Pass** | £29 up to 200 delegates, £69 up to 500, £129 up to 1,000 | Everything in Pro for this one event. The simple choice for a one-off conference. |
| +50 delegates | £9 each | Raises this event's delegate cap by 50. |
| +4 breakout rooms | £5 each | Four more breakout rooms with whiteboards and screens. |
| Debrief pack | £9 | Keeps every deck and whiteboard from the event and gives delegates a download link afterwards. |
| Branding | £9 | Your name, colours and logo on the venue, no "Made with Mingle" sign. |
| Premium venue | £9 | Use any premium venue for this event. |

The server offers only unlocks that are built on this server: an unlock for a feature that does not
exist yet is shown as "coming soon" and cannot be bought.

Why these numbers: every unlock is under £10 so it feels like a coffee-round decision, the Event
Pass for 200 costs about one and a half months of Host so subscribing is the better deal for
regulars, and the biggest pass is still a fraction of a single room hire.

## How upgrades appear

- **Creating or editing an event:** if the delegate box or room count is above the plan, the field
  shows the limit and a small "Unlock for this event" link. The event still saves at the plan limit.
- **Event page for the organiser:** an "Unlocks for this event" card lists what this event has, what
  it could have, and the price, with one button each. Nothing is pre-ticked.
- **Inside the venue, organiser only:** a locked host tool (for example Branding on Free) shows one
  line, "Included in Host, or £9 for this event", with a link that opens in a new tab. No pop-ups.
- **Plan & billing page:** the three plans, the unlocks, and a list of what you have bought.
- **Attendees never see any of this.** A full event says "This event is full" without mentioning
  plans.

## Mapping to code

| Concept | Where |
| --- | --- |
| Plan limits and features, add-on catalogue, prices | `apps/server/src/entitlements.ts` |
| Effective entitlements for an event (plan plus bought unlocks) | `eventEntitlements()` in the same file |
| Bought unlocks | `event_addons` table |
| Checkout for an unlock | `POST /api/meetings/:code/addons/checkout` |
| Organiser view of an event's entitlements | `GET /api/meetings/:code/entitlements` |
| Plans and unlocks for the pricing page | `GET /api/plans` |
| Stripe settings | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` in `.mingle/settings.env` (see SELF_HOSTING.md). Price ids are optional: without them the server sends the prices from `entitlements.ts` to Stripe directly. |

## Decided

- 2026-12-07: Phil chose Host £19, Pro £59, unlocks £5 to £9 and Event Pass from £29, with Free up
  to 50 delegates. The 40-minute free cut-off and per-seat billing are gone.

## What is enforced today, and what is waiting for its feature

| Limit or feature | Today |
| --- | --- |
| Delegates per event | Enforced at registration (public page) and at the door with grace. |
| Team members | Enforced when inviting. |
| Branding | The in-venue signage tool is locked with a one-line hint on Free. |
| Debrief pack | Built: delegates who attended or registered download every deck, file and saved whiteboard (one zip or file by file). Uploads and screens work on every plan; files are kept for the plan's `fileRetentionDays` after the event. |
| Event report | Built: Free gets the headline numbers, so every organiser sees whether people met; Host and Pro add detail. An Event Pass unlocks the full report, including for an event that has finished. |
| Breakout rooms, venues, signage, sponsors | Limits are defined; enforced when each feature lands. Their unlocks show "coming soon" until then. |
