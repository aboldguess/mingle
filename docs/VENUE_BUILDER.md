# The venue builder

Organisers lay out their own venue on a 3D model, walk into it in first person, save it and hold
events in it. It is at `/build` (no account needed) and under **Venues** in the app.

## Who gets what

Anyone can build, walk round and share a venue by link. Unsaved venues stay in the browser. Saving a
venue to an organisation and holding events in it takes the `venueBuilder` feature: Pro, or an Event
Pass while its event is upcoming or live. Nobody is asked to upgrade until they press Save.

## How it works

| Piece | Where |
| --- | --- |
| Blueprint: rooms, items, theme and branding as a small JSON document, with its limits and checks | `apps/server/src/blueprint.ts` (also used by the web app) |
| Compiler: blueprint to `VenueDef`, working out walls, doorways, lights and seats | `apps/web/src/world/venues/blueprint.ts`, `layout.ts` |
| Starting points and room kits | `apps/web/src/world/venues/starters.ts` |
| Edits, as plain functions, plus undo | `apps/web/src/builder/edits.ts`, `history.ts` |
| The model: camera, dragging, touch, wall handles | `apps/web/src/builder/model.ts` |
| The screen around it | `apps/web/src/builder/Builder.tsx`, `pages/Build.tsx`, `pages/Venues.tsx` |
| Saving and events | `apps/server/src/routes/venues.ts`, `services/venues.ts` |

- **The server trusts nothing.** `parseBlueprint` checks and rebuilds every blueprint, from the API
  or a shared link. Whatever it accepts, the compiler can build.
- **Live events don't change underfoot.** The layout is copied to `event_venues` when an event goes
  live. Editing or deleting the venue afterwards doesn't touch that event.
- **Two people editing.** Saves carry a version. If a colleague saved first, you choose between
  keeping yours as a copy and opening theirs.
- **Share links** hold the whole venue after the `#`, so it never reaches the server. Logos are left
  out to keep links short.

## Adding a piece of furniture

Add its size to the item table in `blueprint.ts`, its shape to `itemPiece` in the compiler, and its
name and shelf to `apps/web/src/builder/parts.ts`. Never remove or rename an item type: saved venues
use it.

## Tests

`apps/server/test/venue-builder.test.ts`, `apps/web/test/blueprint.test.ts`,
`apps/web/test/builder.test.ts` (including random edits that must always leave a valid venue), and
`e2e/builder.smoke.cjs`, which goes from the shelf to a guest joining a live event.
