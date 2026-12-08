import { ATRIUM } from './atrium';
import type { VenueDef } from './types';

/** Every venue, in the order the venue picker shows them (smallest first). */
export const VENUES: VenueDef[] = [ATRIUM];

export const DEFAULT_VENUE = 'atrium';

export function getVenueDef(id: string | null | undefined): VenueDef {
  return VENUES.find((v) => v.id === id) ?? ATRIUM;
}
