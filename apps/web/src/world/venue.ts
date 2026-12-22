/**
 * The venue the world is set in. Venues are data (see ./venues); this module
 * re-exports the builder and the types the rest of the world code uses.
 */
export { BOARD_H, BOARD_W, type Board, type Box, blocked, type Branding, buildVenue, type BuiltBooth, clearBoard, groundAt, type LeadSpot, type Seat, toon, type Venue, type Zone, type ZoneKind } from './venues/build';
export { getVenueDef, resolveVenue, VENUES, DEFAULT_VENUE } from './venues';
export type { VenueDef } from './venues/types';

/** A whiteboard is named by the id of the breakout room it hangs in. */
export type BoardId = string;
