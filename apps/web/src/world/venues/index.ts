import { ARCADE } from './arcade';
import { ATRIUM } from './atrium';
import { BUNKER } from './bunker';
import { CUBEFARM } from './cubefarm';
import { ROOFTOP } from './rooftop';
import type { VenueDef } from './types';

/** Every venue, in the order the venue picker shows them (smallest first). */
export const VENUES: VenueDef[] = [ATRIUM, BUNKER, ROOFTOP, ARCADE, CUBEFARM];

export const DEFAULT_VENUE = 'atrium';

/** The venue to build: a catalogue id, or a whole definition (one made in the venue builder). */
export function resolveVenue(v: string | VenueDef | null | undefined): VenueDef {
  return typeof v === 'object' && v !== null ? v : getVenueDef(v);
}

export function getVenueDef(id: string | null | undefined): VenueDef {
  return VENUES.find((v) => v.id === id) ?? ATRIUM;
}
