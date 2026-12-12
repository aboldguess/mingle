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
  /** Exhibitor booth slots in the venue (ids and sizes, as in the web venue data). */
  booths: Array<{ id: string; size: 'S' | 'M' | 'L' }>;
}

export const VENUES: VenueInfo[] = [
  { id: 'atrium', name: 'The Atrium', tier: 'free', delegates: { min: 10, max: 200 }, booths: [] },
  { id: 'bunker', name: 'The Bunker', tier: 'standard', delegates: { min: 8, max: 30 }, booths: [] },
  { id: 'rooftop', name: 'The Rooftop', tier: 'standard', delegates: { min: 20, max: 80 }, booths: (['p1', 'p2', 'p3', 'p4'] as const).map((id) => ({ id, size: 'S' as const })) },
  { id: 'arcade', name: 'The Arcade', tier: 'standard', delegates: { min: 30, max: 120 }, booths: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'].map((id) => ({ id, size: 'S' as const })) },
  { id: 'cubefarm', name: 'The Cube Farm', tier: 'premium', delegates: { min: 6, max: 100 }, booths: [] },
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

/** How many models a booth of this size shows at once (one per plinth). */
export const PLINTHS = { S: 1, M: 2, L: 3 } as const;
