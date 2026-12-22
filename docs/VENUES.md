# Mingle venues

Status: design proposal for Phil (2026-12-07). Nothing here is built yet except The Atrium, the
venue we have today. This page proposes ten new venues, the shared building blocks they are all made
from, how a venue is described as data, and the order to build them in.

Plan tiers follow [PRICING.md](PRICING.md) (PR #126): **Free** gets The Atrium, **Host** gets every
*standard* venue, **Pro** (or an Event Pass, or the £9 *Premium venue* unlock) gets the *premium*
ones too. A venue never raises a plan's limits: delegates, breakout rooms and sponsor booths are
still capped by the plan, and anything over the cap is shown closed (see
[Plan limits inside a venue](#plan-limits-inside-a-venue)).

## Contents

1. [The ten venues at a glance](#1-the-ten-venues-at-a-glance)
2. [The building blocks](#2-the-building-blocks)
3. [Venues as data](#3-venues-as-data)
4. [The ten venues](#4-the-ten-venues)
5. [Performance and scale](#5-performance-and-scale)
6. [Recommended build order](#6-recommended-build-order)

## 1. The ten venues at a glance

Sorted from tiny to huge. "Main" is a room with a stage, podium and big screen. "Booths" are
exhibitor booths (a table for 3D models and a booth TV). "Networking" areas carry matchmaking tools.

| # | Venue | Theme | Delegates | Main rooms | Expo areas (booths) | Breakouts | Networking areas | Tier |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | **The Atrium** (today) | Hotel lobby and auditorium | up to 200 | 1 | 0 | 2 | 1 | Free |
| 1 | **The Bunker** | Secret-base HQ | 8 to 30 | 1 | 0 | 2 | 1 | Standard |
| 2 | **The Rooftop** | Sunset rooftop bar | 20 to 80 | 1 (soapbox) | 1 (4 pop-up stalls) | 2 | 2 | Standard |
| 3 | **The Arcade** | Retro arcade and LAN party | 30 to 120 | 1 | 1 (8 cabinet booths) | 3 | 1 | Standard |
| 4 | **The Greenhouse** | Victorian glasshouse and hedge maze | 40 to 150 | 1 | 1 (10 potting-bench booths) | 4 | 2 | Standard |
| 5 | **The Quad** | University campus | 60 to 250 | 2 | 1 (16 poster booths) | 6 | 2 | Standard |
| 6 | **The Hangar** | Rocket hangar demo day | 100 to 400 | 1 | 1 (24 booths) | 6 | 2 | Premium |
| 7 | **The Orbital** | Ring-shaped space station | 150 to 600 | 1 | 2 (20 booths) | 8 | 2 | Premium |
| 8 | **The Arena** | Gladiator colosseum, in the round | 200 to 800 | 1 (huge) | 2 (40 booths) | 8 | 3 | Premium |
| 9 | **The Grand Expo** | Convention centre trade show | 300 to 1,500 | 2 | 3 (90 booths) | 12 | 4 | Premium |
| 10 | **Mingle City** | A whole town for a festival | 500 to 5,000 | 4 | 4 districts (160 shopfronts) | 20 | 6 | Premium, multi-instance |

"Delegates" is what the venue is comfortable with, not a hard cap: the plan's delegate cap is the
hard cap. A 25-person meetup in The Grand Expo would feel empty, so the venue picker sorts venues
by how well they fit the event's expected size.

## 2. The building blocks

Every venue is assembled from the same eight blocks. Today's `apps/web/src/world/venue.ts` already
contains early versions of four of them, hard-coded for one floor plan: the room shell, the main
hall (stage, podium, big screen, velvet rope), the breakout room (the glass pods with whiteboards)
and the networking area (discussion-group tables and `match.ts`). The job is to lift each one out
into a function that takes a position and some options, and then add the exhibitor booth.

### 2.1 Room shell

A rectangle (or, for The Orbital and The Arena, a ring segment) with a floor, walls, a height, a
theme, and doorways. Generalises the hand-placed lobby and auditorium walls in `buildVenue()`.

- **Collision** stays as today's axis-aligned `Box` list. Ring segments are approximated by short
  straight wall boxes, which the existing `blocked()` and `groundAt()` already handle.
- **Zones** stop being the fixed `Zone` union (`'lobby' | 'auditorium' | 'stage' | 'podA' | 'podB'`).
  Each room has a string id and a `kind`, and `zoneAt()` becomes "which room's rectangle contains
  this point", built from the definition. A `ZoneKind` (`'hall' | 'stage' | 'expo' | 'breakout' |
  'networking' | 'corridor'`) replaces the `isPod()` style checks in `session.ts`.
- **Audio rule** per room, which is what `session.ts` already does by hand:
  - `open`: proximity voice with panning, quieter across a doorway (the lobby today).
  - `hall`: presenters on the stage and the mic holder fill the room; the host can hush the
    audience (the auditorium today).
  - `sealed`: only people inside hear each other (the pods today).
  - `bubble`: sealed groups of two to four inside an open room (speed-networking tables, booth
    meetings). New.
- **Themes** are a palette plus procedural textures, made the way `textures.ts` makes them today
  (canvas textures, toon shading). No downloaded art, so every venue stays original and small.

### 2.2 Main hall

A room with a stage, a podium with the presenter ring, a big screen, optional velvet rope and seats
or standing room. This is today's auditorium, parameterised: stage width, screen size, seating
layout (rows, in the round, amphitheatre steps, standing).

New for venues with more than one main hall:

- **Each hall has its own screen and presenter.** `session.ts` keeps one `screenOwner` and one
  `micHolder`; they become maps keyed by hall id. Screen-share tracks are named
  `screen:<hallId>` so each hall's screen shows its own presenter's slides.
- **Hush, rope and presenter lists per hall**, so two tracks can run at once with different
  speakers. Presenters are still `presenter_emails` on the event; chunk 5's agenda adds "who
  presents where and when".
- **Overflow screens**: a hall can mirror another hall's screen (The Grand Expo's food court, Mingle
  City's plaza), so people can half-watch a keynote while networking. Mirrors are muted by default.
- **In the round** (The Arena): four screens facing outwards above a central stage, all showing
  the same track.

### 2.3 Exhibitor booth

The new block that expo areas are made of. Each booth belongs to one exhibitor.

> **Built so far** (The Rooftop and The Arcade): exhibitors per event (company, colour, staff emails)
> in the event editor; the booth API with server-side staff checks and server-only broadcasts; GLB
> models checked in a child process and stored by hash; STL, OBJ and self-contained glTF converted to
> GLB in the browser; models on the plinths (loaded within 30 m) and a close-up inspector; the booth
> TV in Loop and Manual; the card bowl. Differences from the plan below: booth files live in
> Postgres (`booth_assets`), like event covers, so `mingle backup` already includes them and Docker
> needs no extra volume; Draco and meshopt files are refused rather than decoded, and textures are
> not yet resized; the TV's Live mode, the staff gizmo, host moderation of models and the lead report
> are still to come.

```
          back wall: exhibitor logo and colours
   +------------------------------------------------+
   |   [=========== BOOTH TV (16:9) ===========]    |
   |                                                |
   |      staff spot (o)            (o) staff spot  |
   |   +---------------------------------------+    |
   |   |  plinth A    plinth B     plinth C    |    |   <- display table: up to three
   |   +---------------------------------------+    |      3D models on turntables
   |                  [card bowl]                   |   <- "drop your card" lead capture
   +------------------------------------------------+
                        open front
```

**Sizes.** Small 3 m x 3 m (one plinth, 50-inch TV), Medium 4 m x 4 m (two plinths), Large 6 m x 6 m
island (three plinths, TV on two sides, a sealed meeting nook at the back). A venue's expo area
defines slots; the organiser assigns exhibitors to slots in the event editor.

**Who owns a booth.** A new `exhibitors` table: event, booth slot id, company name, logo, colour, and
`staff_emails` (the same email-list pattern as `presenter_emails`, `cohost_emails` and
`sponsor_emails` on `meetings`). Staff get a booth badge on their avatar and the booth controls
when they stand in their own booth. Hosts and co-hosts can edit any booth.

**Owner-only controls are enforced by the server, not the clients.** Today, pod whiteboard strokes
travel as LiveKit data messages that every client trusts. Booth state must not work that way,
because a visitor could forge a message and swap a booth's slides. Booth changes go through the
API (`PUT /api/meetings/:code/booths/:slot`), which checks the caller is staff for that booth, saves
the state, and broadcasts it to the room with the LiveKit server SDK's `sendData`. Clients only
apply booth state that arrives from the server's identity. Late arrivals read the current state
from `GET /api/meetings/:code/booths`.

#### 3D objects on the display table

**Formats.** GLB (binary glTF 2.0) is the one format the server stores. In the upload dialog the
browser also accepts `.gltf` with its files dropped together, `.obj` and `.stl` (common for
engineering and 3D-printing exhibitors), and converts them to GLB with three.js's loaders and
`GLTFExporter` before upload. FBX, USDZ and others are refused with a "please export as GLB" hint.

**Limits** (per model, after optimisation):

| Limit | Value | Why |
| --- | --- | --- |
| Upload size | 25 MB raw | Enough for a detailed product model |
| Stored size | 8 MB | 90 booths x 3 models must not stall the expo hall |
| Triangles | 150,000 | Keeps a full expo hall under budget on a laptop |
| Textures | 2048 x 2048 max, 8 per model | Resized down automatically, not refused |
| Models per booth | 6 uploaded, 1 to 3 on show (by booth size) | Exhibitors can swap what's on the table live |
| Animations | Allowed, played on a loop, 30 s max | A spinning engine part is fun; a 10-minute film is not |

**Safe validation**, all on the server, because a model file is untrusted input:

1. Check the magic bytes (`glTF`, version 2) and the size before parsing anything.
2. Run the Khronos `gltf-validator` (npm package) and refuse files with errors.
3. Refuse external references: every buffer and image must be embedded. No `uri` that is a URL
   or a path, so a model can never make a viewer's browser fetch something.
4. Allow only known extensions (`KHR_materials_*`, `KHR_texture_transform`, `KHR_mesh_quantization`,
   `EXT_meshopt_compression`, `KHR_draco_mesh_compression`). Refuse the rest.
5. Optimise with `@gltf-transform` (dedupe, prune, weld, resize textures to WebP, meshopt
   compression) and count triangles on the result. Strip cameras, lights and extras.
6. Run steps 2 to 5 in a child process with a time limit (20 s) and a memory limit, so a hostile
   file can only crash its own worker. Rate-limit uploads per exhibitor, as slide conversion is
   rate-limited today.
7. Store the result content-addressed by SHA-256 on disk under the server's data folder
   (`.mingle/uploads/models/<hash>.glb`) and include that folder in `mingle backup`. Serve it with
   `Content-Type: model/gltf-binary`, `X-Content-Type-Options: nosniff` and an immutable cache
   header. (Event covers live in Postgres today; models are too big for that.)
8. The uploader's browser renders a thumbnail, which goes to the host's moderation list next to the
   booth's "report" button. Hosts can hide a model instantly.

**In the venue.** Models are loaded with three.js `GLTFLoader` and the meshopt decoder, scaled to
fit their plinth (or "real size", up to the booth's height, if the exhibitor ticks it) and turn
slowly on a turntable. They are only fetched when someone comes within about 30 m of the booth; until
then a grey placeholder stands on the plinth. Visitors click a model to inspect it: a modal orbit
view with zoom, and the exhibitor's caption and link. Staff move, rotate and scale models with a
simple gizmo while standing at their booth, and choose which ones are on show.

#### The booth TV

Each booth has its own 16:9 screen with three modes, chosen by the staff:

- **Loop** (the default, works with no staff online). The exhibitor uploads a PDF or PowerPoint
  deck (converted to PDF by the existing `/slides/convert` endpoint and stored with the booth).
  Every client renders the pages itself with pdf.js at 1280 x 720 and shows slide
  `floor((now - loopStart) / secondsPerSlide) mod pageCount`, using the server's clock offset, so
  everyone sees the same slide without anyone broadcasting. Seconds per slide: 4 to 60, default 8.
  Optional per-slide durations later.
- **Manual.** Staff step through slides with arrow keys while standing in the booth. Each change
  goes through the booth API above and is broadcast; it falls back to Loop after 10 minutes without
  a change, so an abandoned booth keeps looping.
- **Live.** Staff share their screen or camera onto the booth TV, as a LiveKit track named
  `booth:<slot>`. Only people within about 15 m subscribe to it, so 90 booths do not mean 90 video
  streams for everyone.

The booth TV is silent in Loop and Manual. In Live, its audio is heard only inside the booth's
footprint, like a quiet `bubble`.

#### Leads

The card bowl is a card exchange (`card_exchanges`) addressed to the booth instead of a person: the
visitor chooses to drop their card, and every staff member gets it in their connections book. The
exhibitor's lead report (roadmap chunk 7) lists dropped cards, booth visits and dwell time.

### 2.4 Breakout room

Today's glass pods, generalised: a `sealed` room with a whiteboard, a room screen and a door sign.

- **Sizes**: pod (up to 6), room (up to 12), seminar room (up to 30, with a small stage and its own
  presenter, which is just a little main hall with a `sealed` audio rule).
- **Whiteboard**: `whiteboard.ts` keys strokes by `PodId`; key them by room id instead. Same data
  messages, same 600-stroke cap, saved for the debrief pack.
- **Room screen**: slides or a screen share scoped to the room (`screen:<roomId>`), started by
  anyone inside, with the same podium and screen controls the pods have today.
- **Door sign**: live headcount ("4 / 6"), the room's topic, and the host's lock. Hosts can open,
  close and rename breakouts from the host tools; closed ones show a "closed" sign.

### 2.5 Networking area and matchmaking

An `open` room with furniture people gather round (tables, bars, fire pits, benches) and four
matchmaking tools. All of them use only what people already show on their name tag and card in
the Passport (`tag`, "ask me about", and `goal`, "here to"), plus a new optional list of interest
tags, and all of them respect a "don't suggest me" switch in the Passport.

1. **Interest tags and goals.** The organiser sets up to 20 interest tags for the event (for
   example "climate tech", "hiring", "Rust"). People pick up to five when they join, alongside
   their free-text tag and goal. Goals gain a few structured options that pair up: *hiring* with
   *looking for work*, *raising* with *investing*, *buying* with *selling*, *mentoring* with *looking
   for a mentor*. `match.ts` already scores "you want what they offer" twice as high as the
   reverse; tags and paired goals add to the same score, and the reason stays in words.
2. **Suggested people ("Wingmate").** A kiosk in every networking area, and a button in the HUD:
   it shows your top three matches who are in the venue right now, with the reason. Pick one to
   send a **wave**. If they wave back, each of you sees a soft beacon over the other's head and an
   arrow on the minimap until you meet. You can have three waves waiting at once, and nobody sees
   a wave they did not get.
3. **Speed-networking rounds ("Versus mode").** The host starts rounds from the host tools: round
   length (2 to 8 minutes) and number of rounds. The server pairs everyone in the networking area
   who opted in, preferring good matches and never repeating a pair or someone you already have
   a card from. Each pair is walked (a quick fade) to a numbered two-seat table inside a `bubble`,
   a timer floats above it, a bell rings at the end, and a "swap cards?" prompt appears for both.
   An odd one out joins a trio. Pairing runs on the server so it is fair and cannot be gamed.
4. **Topic tables.** Today's discussion-group tables, labelled with the event's most popular tags.
   The host can seat people by tag ("everyone into climate tech, table 3").

**Ties into the Passport and connections book.** Every card swapped at a kiosk, round or table is
an ordinary card exchange, tagged with how you met ("speed round 2", "Wingmate"). After the event
the connections book shows "people you were matched with but didn't meet", each with a one-click
"send my card" that respects the other person's choice.

### 2.6 Getting around

Big venues need fast travel, and this is where Mingle can lean into the FPS feel.

- **Teleport pads** between areas, with a whoosh and a short fade. Each pad names where it goes.
- **Jump pads** to galleries and mezzanines (The Hangar, The Arena), purely for fun.
- **Minimap and map** with room names, the agenda's "now on" per hall, and search: type a room,
  booth or person and get an arrow. The minimap already draws `plan` and boxes; it gains labels.
- **Spawn points** per entrance, and "join at the keynote" when a session is live.
- **Lifts** between floors (The Grand Expo, Mingle City) are teleport pads in a lift-shaped box.

### 2.7 Signs and branding

Room names, booth fascias, sponsor banner slots and the "Made with Mingle" sign (Free only), all
from `setBranding()` generalised to a list of named sign slots the venue definition places.

### 2.8 Props and fun

Each venue gets a few cheap, playful props that fit its theme (the confetti cannon and mascot
exist today): a self-destruct button in The Bunker that only sets off confetti, high-score boards
in The Arcade, a zero-gravity room in The Orbital, a gong in The Arena. Props are code-defined, one
small function each, and placed by the venue's data.

### Plan limits inside a venue

The venue defines how many breakouts and booth slots exist; the event's entitlements (from
`eventEntitlements()` in `entitlements.ts`) decide how many are open.

- Breakouts over the plan's limit (Free 2, Host 6, Pro no limit, plus unlocks) are closed rooms with
  a door sign. The organiser alone sees "Open 4 more rooms for £5" in the host tools; attendees just
  see a closed door.
- Booth slots with no exhibitor assigned, or over the plan's sponsor-booth limit, show as dressed
  but empty stands, so the hall never looks broken.
- Delegate caps work exactly as PRICING.md says, whatever the venue.

## 3. Venues as data

Adding a venue should mean writing one data file, not touching the engine.

### The definition

```ts
// apps/web/src/world/venues/types.ts
export interface VenueDef {
  id: string;                 // 'bunker', stable forever: stored on events
  name: string;               // 'The Bunker'
  tier: 'free' | 'standard' | 'premium';
  delegates: { min: number; comfy: number; max: number };
  theme: ThemeId;             // palette and procedural textures
  rooms: RoomDef[];
  links?: LinkDef[];          // teleport pads, lifts, jump pads
  spawns: SpawnDef[];
  props?: PropDef[];          // confetti cannon, gong, high-score board...
  signs?: SignSlot[];         // branding and sponsor banner slots
}

export interface RoomDef {
  id: string;                 // 'hall', 'expoA', 'pod3'
  label: string;              // 'Main Stage', shown on signs and the map
  kind: 'hall' | 'expo' | 'breakout' | 'networking' | 'corridor';
  shape: { rect: Rect } | { ring: RingSegment };
  height: number;
  audio: 'open' | 'hall' | 'sealed';
  doors: DoorDef[];           // gaps in this room's walls
  theme?: ThemeId;            // override the venue's theme
  // One of these, by kind:
  stage?: StageDef;           // hall: stage size, podium side, screen size, seating, rope
  booths?: BoothSlot[];       // expo: { id, size: 'S' | 'M' | 'L', x, z, facing }
  breakout?: { capacity: number; whiteboard: boolean; screen: boolean };
  networking?: { tables: TableDef[]; kiosks: Vec2[]; speedTables?: Vec2[] };
}
```

A small JSON-compatible subset (no functions) means definitions could later come from the server,
which is what custom branded venues and real-venue licensing (roadmap section 6, rows 8 and 9)
need. For now they are TypeScript files, so the compiler checks them.

Organisers can also make their own: the [venue builder](VENUE_BUILDER.md) saves a small *blueprint*
that is compiled into one of these descriptions.

### The builder

`buildVenue(def: VenueDef): Venue` replaces today's `buildVenue()`. It walks the rooms and calls
one builder per block (`buildShell`, `buildHall`, `buildExpo`, `buildBreakout`, `buildNetworking`,
`buildLinks`, `buildProps`). The `Venue` interface it returns changes from fixed fields
(`screen`, `boards: Record<PodId, ...>`, `groupTables`) to maps keyed by room or slot id
(`screens`, `boards`, `booths`, `tables`), plus `rooms` for the minimap and `zoneAt()`.

**Proof the format works:** the first step rewrites The Atrium as `venues/atrium.ts` and checks the
two-browser smoke test (`e2e/venue.smoke.cjs`) still passes unchanged.

A **layout validator** runs in a unit test for every definition: rooms don't overlap, every room is
reachable from a spawn through doors or links, booths and tables fit inside their room and do not
block a door, and the number of booths, breakouts and seats matches the venue card. Plus a headless
render of each venue from above, saved as a picture, so a reviewer can see the floor plan.

### On the server

- `meetings.venue_id` (text, default `'atrium'`) and `meetings.venue_config` (jsonb: room names,
  which breakouts are open, booth slot to exhibitor assignments).
- A small venue catalogue in `apps/server/src/venues.ts` with `id`, `tier` and `delegates`, mirrored
  from the web definitions by a test so they cannot drift. `entitlements.ts` uses `tier` to decide
  whether an event may pick a venue.
- `exhibitors` and `booth_assets` tables (models and decks, by content hash), and the booth API.
- The event editor gets a **venue picker**: cards with a top-down picture, delegate range, counts,
  and a "Premium" chip with the unlock link for organisers who don't have it.

## 4. The ten venues

Each sketch is a top-down floor plan, not to scale. `[==]` is a big screen, `S` a stage, `B` a booth
slot, `P` a breakout room, `T` a networking table, `K` a Wingmate kiosk, `*` a teleport pad,
`^` a jump pad, `o` the spawn.

### 1. The Bunker

*Secret-base HQ for small teams who want to plot something.* 8 to 30 delegates. Standard.

Suits team offsites, board meetings, founder dinners, a small workshop. Concrete walls, a big
rotating world map on the briefing-room wall, filing cabinets marked TOP SECRET, a red phone.

| Main rooms | Expo | Breakouts | Networking |
| --- | --- | --- | --- |
| 1 briefing room (12 seats, big screen) | none | 2 (Map Room, Radio Room, 6 each) | 1 (the Mess: long table, kettle, 1 kiosk) |

```
   +-------------------+---------+
   |  [=== MAP ===]    | Map     |
   |   S   briefing    | Room P  |
   |   seats x12       +---------+
   |                   | Radio   |
   +-------  ----------+ Room P  |
   |  Mess   T  T   K  +---------+
   |    o  (blast door)          |
   +-----------------------------+
```

Fun: the blast door opens with a hiss when the host starts the meeting; a big red button fires
confetti. Matchmaking is light here (everyone fits round one table), so Wingmate just shows
"ask me about" cards on the Mess wall.

### 2. The Rooftop

*A rooftop bar at golden hour.* 20 to 80 delegates. Standard.

Suits meetups, socials, after-parties, alumni drinks. String lights, a city skyline backdrop,
a sunset that slowly turns to night over two hours.

| Main rooms | Expo | Breakouts | Networking |
| --- | --- | --- | --- |
| 1 soapbox stage (lightning talks, standing) | 1 row of 4 small pop-up stalls (S booths) | 2 cabanas (6 each) | 2 (the bar with 6 high tables, the fire-pit lounge with 4 pits and speed seats) |

```
   +-----------------------------------------------+
   |  skyline                     [==] S soapbox   |
   |   cabana P      T  T  T            (standing) |
   |   cabana P        BAR          B  B  B  B     |
   |               T  T  T   K          pop-ups    |
   |   fire pits ( ) ( ) ( ) ( )   speed seats     |
   |                     o (lift)                  |
   +-----------------------------------------------+
```

Fun: the bar pours a drink prop into your hand when you stand at it; the soapbox is a literal
crate. Speed rounds pair people at the fire pits.

### 3. The Arcade

*A neon retro arcade crossed with a LAN party.* 30 to 120 delegates. Standard.

Suits game jams, hackathon showcases, developer meetups, student societies. Carpet with
space-invader patterns, a glowing high-score board, a prize counter.

| Main rooms | Expo | Breakouts | Networking |
| --- | --- | --- | --- |
| 1 "High Score Hall" (stage, 80 seats in tiered gaming chairs) | 1 floor of 8 cabinet booths (S booths whose TV is the cabinet screen and the "table" is the control deck) | 3 LAN booths (6 each, whiteboard and screen) | 1 prize-counter lounge with 8 tables, 2 kiosks and a speed-networking "Versus" row |

```
   +----------------------+---------------------------+
   | [==== HIGH SCORE ===]|  B  B  B  B    cabinets   |
   |        S             |                           |
   |  chairs  chairs      |  B  B  B  B               |
   +------  ------  -----+-------  -------------------+
   |  LAN P | LAN P | LAN P |  Versus row: 1v1 1v1 1v1 |
   +--------+-------+-------+   T  T  T  T   K        |
   |              prize counter  T  T  T  T  K    o   |
   +--------------------------------------------------+
```

Fun: a high-score board that counts cards swapped (opt-in), a "PLAYER 2 HAS JOINED" banner when
a speed round pairs you, and booth models (the hackathon projects) spin on the control decks.

### Built: The Cube Farm (premium, asked for by Phil on 2026-12-12)

An ordinary office floor (`venues/cubefarm.ts`), for team days, workshops and hackathons, 6 to 100
people. Premium, so it takes Pro, an Event Pass or the £9 premium venue unlock: it is the venue with
the most rooms, and the first premium one.

- **Twelve cubicles**: sealed breakout rooms (only people inside hear each other) with 1.5 m
  partitions, a desk, an office chair, a whiteboard and a 1.2 m screen each. They share one idle
  screen texture to save memory. Cubicles are private desks, not the plan's "breakout rooms".
- **Breakout area**: a coffee bar with espresso machines along the window, three sofa groups round
  coffee tables, and high tables (the discussion-group tables).
- **Four meeting rooms**, each with a big screen and a chairperson's spot (a gold ring like the
  podium's presenter ring, `BreakoutDef.lead`): the Meeting room (12, 3.2 m screen), the Boardroom
  (16, 3.6 m), the Seminar room (20, U-shaped table, 3.6 m) and the Workshop room, which is the
  main hall: six cabaret-style round tables of six, a low dais with the podium, an 8 m screen.
- **Windows** in every room (`WallStyle` `window`) onto a science park drawn procedurally
  (`sciencePark` prop): lawns, paths, a lake, avenues of trees and low lab buildings.

Chairs (`chair` props), couches and hall seat rows all become `Venue.seats`, in every venue:
right-click a chair (or tap it on a phone) to sit. Sitting ducks your avatar onto the seat and
locks you there; any walking input, or another right-click, stands you up. Others see you seated
(`sit` in the position message).

**Calling a meeting** (`world/meetings.ts`): organisers, co-hosts, speakers and presenters can call
everyone to the main hall or any room with a chairperson's spot, from the host tools or the
"📣 Call everyone here" chip shown while they stand in such a room. They pick a countdown (5 to
60 s, remembered). The caller's browser assigns seats (people already seated in the room keep
theirs, the rest fill the front first; nobody shares a chair) and sends one `go` message. Everyone
sees a countdown banner with "Go now" and "Not me"; at zero they are sat on their seat, or stand at
the front if the chairs ran out. The caller takes the chairperson's spot (the podium in the hall).

### 4. The Greenhouse

*A Victorian glasshouse with a hedge maze outside.* 40 to 150 delegates. Standard.

Suits sustainability and wellbeing events, academic workshops, garden-party networking. Iron and
glass, palms, a bandstand, a gravel path.

| Main rooms | Expo | Breakouts | Networking |
| --- | --- | --- | --- |
| 1 bandstand (stage in the round, 100 on benches) | 1 potting-shed walk with 10 potting-bench booths (S and M) | 4 glass pods among the palms (6 each) | 2 (the tea garden with 10 tables; the hedge maze, where Wingmate leads matched pairs to meet in the middle) |

```
   +========== glasshouse ===========+   hedge maze
   | P        palms           P      |   +-+-+-+-+-+
   |      ( bandstand S )            |   | |   |   |
   |     benches  [==]  benches      |   |   +-+ | |
   | P                        P      |   | | (*) | |
   +=====  door  ====================+   +-+-+-+-+-+
   |  B B B B B   potting walk       |      ^ entrance
   |  B B B B B                      |   tea garden
   +---------------------------------+   T T T T K  o
```

Fun: the maze is a matchmaking game: accept a Wingmate match and both of you get a path to the
fountain in the middle. Rain sounds on the glass, gentle.

### 5. The Quad

*A university campus quad.* 60 to 250 delegates. Standard. The best fit for Phil's Cambridge
pilots: universities, research symposia, careers fairs.

| Main rooms | Expo | Breakouts | Networking |
| --- | --- | --- | --- |
| 2 (Lecture Theatre, 150 tiered seats; Debating Chamber, 60 seats facing each other) | 1 poster hall with 16 poster booths (M booths: the TV is the poster, the table holds models or demos) | 6 seminar rooms (12 each, whiteboard and screen) | 2 (the lawn with benches and a fountain; the common room with sofas, 2 kiosks and a speed-networking corner) |

```
   +-------------+---------------------+-------------+
   | Lecture     |      cloister       | Debating    |
   | Theatre     |                     | Chamber     |
   | [==] S      |   the lawn  ( o )   |  [==] S     |
   | tiered x150 |  benches  fountain  |  rows face  |
   +----  -------+                     +-------  ----+
   | Poster hall |   K     T    T      | Seminar P P |
   | B B B B B B |                     |         P P |
   | B B B B B   +------  -------------+         P P |
   | B B B B B   | Common room T T K   |             |
   +-------------+---------------------+-------------+
```

Two main rooms means two tracks: this is the first venue that needs per-hall screens and
presenters (section 2.2). Fun: a chapel bell rings the end of speed rounds; mortarboards in the
cosmetics shop later.

### 6. The Hangar

*A rocket hangar on demo day.* 100 to 400 delegates. Premium.

Suits startup demo days, product launches, accelerator showcases, small trade shows. A rocket on
the launch pad behind the stage, steel trusses, shipping containers, food trucks.

| Main rooms | Expo | Breakouts | Networking |
| --- | --- | --- | --- |
| 1 Launch Pad (stage, 300 standing or seated, giant screen under the rocket) | 1 runway with 24 booths in two rows (S, M and 2 L islands) | 6 shipping-container meeting rooms (8 each) | 2 (the investor lounge, a mezzanine reached by jump pad, with paired goals "raising / investing" boosted; the food-truck yard with 12 tables and speed seats) |

```
   +-----------------------------------------------------------+
   |        ROCKET                                             |
   |   [======== LAUNCH SCREEN ========]                       |
   |              S  launch pad                                |
   |        seats / standing                                   |
   +-------------- the runway ----------------------------------+
   |  B  B  B  B  B  B  [ L ]  B  B  B  B  B  B                |
   |  B  B  B  B  B  B  [ L ]  B  B  B  B  B  B                |
   +-----------------------------------------------------------+
   | containers  P P P P P P   |  food trucks  T T T T  K   o  |
   | ^ jump pad to investor lounge (mezzanine) K  T T T        |
   +-----------------------------------------------------------+
```

Fun: the rocket launches at the end of the event (with smoke and a countdown the host starts),
and confetti rains on the stage.

### 7. The Orbital

*A ring-shaped space station.* 150 to 600 delegates. Premium.

Suits tech conferences, space and science events, anything that wants to feel special. Modules
round a ring, Earth turning slowly below the windows, a central observation dome.

| Main rooms | Expo | Breakouts | Networking |
| --- | --- | --- | --- |
| 1 Observation Dome (stage at the hub, 300 seats round it, screen hanging overhead) | 2 cargo modules with 10 booths each | 8 airlock pods (6 each) | 2 (the galley with 12 tables; the zero-g lounge where you float, with a speed-networking "docking" ring) |

```
                 airlock pods P P P P
            .----------------------------.
         .-'   cargo A: B B B B B          '-.
       /   galley T T T K      zero-g lounge   \
      |        *  spokes to the hub  *          |
      |         (  OBSERVATION DOME  )          |
      |         (    S   [==]        )          |
       \   cargo B: B B B B B     docking ring /
         '-.                    o          .-'
            '----------------------------'
                 airlock pods P P P P
```

The ring is made from straight wall segments, so collision stays simple. Four teleport pads on
the spokes link the ring to the dome. Fun: low gravity in the zero-g lounge (a smaller gravity
constant in that room only) and an airlock "whoosh" when you enter a pod.

### 8. The Arena

*A gladiator colosseum, but friendly.* 200 to 800 delegates. Premium.

Suits big keynotes, company all-hands, award ceremonies, esports-style debates. A sand floor, a
central stage in the round, tiers of stone seats, banners, braziers.

| Main rooms | Expo | Breakouts | Networking |
| --- | --- | --- | --- |
| 1 arena floor (stage in the round, 600 tiered seats, four screens facing outwards) | 2 concourses (north and south) with 20 booths each | 8 locker rooms (8 each) | 3 (east and west concourse bars; the Pit, a sunken ring for speed-networking rounds that the whole arena can watch) |

```
          north concourse:  B B B B B B B B B B
        +-------------------------------------------+
        |  seats    seats    seats    seats         |
   bar  |      +----------------------------+       |  bar
   T T  |  s   |   [==]    S    [==]         |  s   |  T T
   K  * |  e   |        in the round        |  e   | *  K
        |  a   |   [==]         [==]         |  a   |
        |  t   +----------------------------+  t   |
        |  s      ( the Pit: speed rounds )    s   |
        +-------------------------------------------+
          south concourse:  B B B B B B B B B B
          locker rooms P P P P P P P P        o
```

Fun: a gong the host strikes to start sessions and speed rounds, jump pads up to the top tier,
and the crowd roar sound when a speaker finishes (opt-in, quiet by default).

### 9. The Grand Expo

*A convention centre on trade-show day.* 300 to 1,500 delegates. Premium.

Suits trade shows, B2B expos, industry conferences with sponsors. Three halls with a carpeted
aisle grid, hanging banners, a concourse joining them, a food court and a VIP lounge.

| Main rooms | Expo | Breakouts | Networking |
| --- | --- | --- | --- |
| 2 (Main Stage, 800 seats; Demo Theatre, 150 seats for exhibitor product demos) | 3 halls (A, B, C) with 90 booth slots: 60 S, 24 M, 6 L islands | 12 meeting rooms on a mezzanine (4 to 12 each, bookable by exhibitors) | 4 (business-matchmaking zone with 20 bookable two-seat tables; food court with an overflow screen; VIP lounge for ticket holders, chunk 8; the concourse with 4 kiosks) |

```
   +-----------+-----------+-----------+-----------------+
   |  Hall A   |  Hall B   |  Hall C   |  Main Stage     |
   | B B B B B | B B[L]B B | B B B B B |  [=======]  S   |
   | B B B B B | B B B B B | B B[L]B B |   800 seats     |
   | B B[L]B B | B B B B B | B B B B B +-----------------+
   | B B B B B | B B[L]B B | B B B B B |  Demo Theatre S |
   +---  ------+---  ------+---  ------+---  ------------+
   | concourse    K   *    K    *    K    *    K       o |
   +---------+--------------+------------+---------------+
   | food    | matchmaking  | VIP lounge | lifts * to    |
   | court   | T T T T T T  |            | mezzanine:    |
   | [==]    | T T T T T T  |            | P x 12        |
   +---------+--------------+------------+---------------+
```

Business matchmaking here is "book a table": Wingmate suggests matches, and accepted waves can be
turned into a 15-minute slot at a numbered table, shown in both people's agenda (chunk 5). This
venue needs everything in section 5.

### 10. Mingle City

*A whole town for a festival.* 500 to 5,000 delegates. Premium, runs as several instances.

Suits multi-track festivals, big community gatherings, a university open day, a city's tech week.
Streets, a plaza, shopfronts, a park, a cinema, a pub. Districts are themed by the organiser
("AI Street", "Climate Quarter").

| Main rooms | Expo | Breakouts | Networking |
| --- | --- | --- | --- |
| 4 (Town Hall, Cinema, Amphitheatre in the park, Bandstand on the plaza) | 4 districts of 40 shopfronts each (the shop window is the booth TV, the counter is the display table) | 20 rooms above the shops (6 to 12 each) | 6 (plaza, park, pub, night market, café, station concourse with Wingmate kiosks) |

```
   +----------------+-------------------+-----------------+
   |  Town Hall     |   AI Street       |  Cinema         |
   |  [==] S        |  B B B B B B B B  |  [====] S       |
   |                |  B B B B B B B B  |                 |
   +----  ----------+----  -------------+----  -----------+
   |  Climate Qtr   |   THE PLAZA       |  Night market   |
   |  B B B B B B   |   bandstand S     |  T T T T  K     |
   |  B B B B B B   |   fountain ( o )  |  B B B B B B    |
   +----  ----------+----  -------------+----  -----------+
   |  The park      |   Station *  *  * |  Pub   Café     |
   |  amphitheatre S|   (district tram) |  T T   T T  K   |
   +----------------+-------------------+-----------------+
         rooms above every shop: P x 20
```

At this size one shared space for everyone does not work. Mingle City runs as **instances**:
each district is its own LiveKit room and its own server-side world, and the station's tram is a
teleport between them (roadmap chunk 12's overflow instances and "find my friends" hop). Keynotes
in the Town Hall are broadcast into the other districts' overflow screens.

## 5. Performance and scale

The venues get big, so these budgets apply to all of them and the layout validator checks them.

**Graphics.**
- Static geometry per room is merged into a few meshes; chairs, booth frames, tables and plants
  use `InstancedMesh`. Target: under 300 draw calls and 500,000 triangles on screen at once on a
  2020 laptop, plus booth models (which load by distance).
- **Room culling**: rooms you cannot see through a doorway are hidden (a simple portal check on
  the room graph), so The Grand Expo costs about one hall at a time.
- Booth TVs and models load and render only within about 30 m; further away the TV shows the
  exhibitor's logo, and the model a placeholder.
- Procedural textures (as today) keep download size near zero; a venue's code and data should
  stay under 100 KB.

**Voice, video and positions.** Today's venue is one LiveKit room where everyone subscribes to
everyone, which is fine up to roughly 150 to 200 people. Bigger venues need:

- **Subscribe by distance.** Set `autoSubscribe: false` and subscribe to a person's tracks only
  when they are within about 20 m, or in the same `sealed` room, or presenting in your hall. This
  is the change that makes The Arena and The Grand Expo possible in one room.
- **Position updates by area.** Today every client sends its position to everyone. Above ~300
  people, each client sends its position only to the people near it, by setting
  `destinationIdentities` on the data message to the participants in its own and neighbouring
  rooms (a LiveKit data *topic* only labels a packet, it does not limit who receives it). Distant
  people's positions, for the minimap dots, come from a slower server-side relay that sends each
  client a compact summary a few times a second. Above ~1,000, separate LiveKit rooms (instances,
  below) take over.
- **Instances** above ~1,000 (Mingle City, very big Grand Expo events): one LiveKit room per
  district or per copy of the venue, with a hop between them. This is roadmap chunk 12; it also
  needs a capacity check on a self-hosted Mac mini, as PRICING.md says for Pro.

## 6. Recommended build order

Build the blocks first, prove them on The Atrium, then add venues in the order that each one
needs only one new block.

| Step | What | New blocks it brings | Why now | Size |
| --- | --- | --- | --- | --- |
| 1 | **Venue-as-data refactor**: `VenueDef`, `buildVenue(def)`, room-keyed zones, boards and screens; The Atrium rewritten as data; layout validator; `meetings.venue_id`; venue picker in the event editor | Room shell, main hall, breakout (generalised) | Everything else depends on it; smoke test proves nothing broke | M |
| 2 | **The Bunker and The Rooftop** | Networking area as a block, Wingmate kiosk and waves, interest tags and paired goals | Two cheap venues give Host a reason to upgrade; matchmaking v2 helps every event, including The Atrium | M |
| 3 | **Exhibitor booth** (3D model upload with validation, booth TV with Loop / Manual / Live, staff, card bowl) and **The Arcade** | Booth, booth API, asset storage | The feature Phil asked for; The Arcade is a small expo to prove it before scaling to 90 booths | L |
| 4 | **Speed-networking rounds** and **The Quad** | Bubble audio, server pairing, per-hall screens for two main rooms | The Quad is the Cambridge pilot venue; two tracks and speed rounds sell university events | M |
| 5 | **The Greenhouse and The Hangar** | Jump pads, mezzanines, teleport pads | First premium venue (The Hangar) makes the £9 unlock real | M |
| 6 | **Subscribe-by-distance and area positions**, then **The Arena and The Orbital** | Scale work, ring rooms, in-the-round stage, low gravity | Needed before any 300+ event | L |
| 7 | **The Grand Expo** | Bookable matchmaking tables, exhibitor meeting rooms, VIP areas (with chunk 8 ticketing) | Sponsor revenue at scale (roadmap chunk 7) | L |
| 8 | **Mingle City** | Instances and the hop between them (roadmap chunk 12) | Only once there is a festival-sized customer | XL |

Where this sits in the roadmap: steps 1 and 2 fit after chunk 4 (start charging), because premium
venues are one of the unlocks PRICING.md already lists as "coming soon". Step 3 is the core of
chunk 7 (sponsors and the expo hall). Steps 5 to 8 are chunk 10 (more venues) and chunk 12 (scale).

### Open questions for Phil

1. **What to build first** (see the decision in the project thread). Recommended: steps 1 to 3,
   which give a venue picker, two new standard venues, matchmaking v2 and working exhibitor booths.
2. **Free plan venues.** PRICING.md gives Free only The Atrium. Should The Bunker also be free,
   since it is smaller than the Free delegate cap and costs us nothing extra? Recommended: yes.
3. **Booths on Host.** PRICING.md allows 2 sponsor booths per event on Host. The Arcade has 8 and
   The Quad 16. Keep 2 (and sell more as an unlock, for example £9 for +6 booths), or raise Host
   to 8? Recommended: keep 2 and add the unlock.
4. **Model formats.** GLB, glTF, OBJ and STL as proposed, or GLB only to start? Recommended: GLB
   and STL first (STL covers engineering and 3D-printing exhibitors), OBJ and glTF next.
