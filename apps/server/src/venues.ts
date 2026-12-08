/**
 * The venue catalogue, as the server needs it: which venues exist and which
 * plan tier each needs. The venues themselves (rooms, props, booths) are data
 * in apps/web/src/world/venues; a test keeps this list in step with them.
 * See docs/VENUES.md.
 */
import type { Feature } from './entitlements.js';

export type VenueTier = 'free' | 'standard' | 'premium';

export interface VenueInfo {
  id: string;
  name: string;
  tier: VenueTier;
  delegates: { min: number; max: number };
  /** Exhibitor booth slots in the venue. */
  booths: number;
}

export const VENUES: VenueInfo[] = [
  { id: 'atrium', name: 'The Atrium', tier: 'free', delegates: { min: 10, max: 200 }, booths: 0 },
  { id: 'bunker', name: 'The Bunker', tier: 'standard', delegates: { min: 8, max: 30 }, booths: 0 },
  { id: 'rooftop', name: 'The Rooftop', tier: 'standard', delegates: { min: 20, max: 80 }, booths: 4 },
];

export const DEFAULT_VENUE = 'atrium';

export function venueById(id: string | null | undefined): VenueInfo | undefined {
  return VENUES.find((v) => v.id === id);
}

/** The feature an event needs to use a venue of this tier, or null if every plan has it. */
export function featureForTier(tier: VenueTier): Feature | null {
  return tier === 'free' ? null : tier === 'standard' ? 'allVenues' : 'premiumVenues';
}

/** Whether an event with these features may pick this venue. */
export function venueAllowed(venue: VenueInfo, features: readonly string[]): boolean {
  const need = featureForTier(venue.tier);
  return need === null || features.includes(need);
}
