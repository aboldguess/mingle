import { ARCADE } from './arcade';
import { ATRIUM } from './atrium';
import { BUNKER } from './bunker';
import { ROOFTOP } from './rooftop';
import type { VenueDef } from './types';

/** Every venue, in the order the venue picker shows them (smallest first). */
export const VENUES: VenueDef[] = [ATRIUM, BUNKER, ROOFTOP, ARCADE];

export const DEFAULT_VENUE = 'atrium';

export function getVenueDef(id: string | null | undefined): VenueDef {
  return VENUES.find((v) => v.id === id) ?? ATRIUM;
}
