import type { ItemType } from '../world/venues/blueprint';

export * from '../world/venues/blueprint';
export { countOf } from '../world/venues/layout';

/** What the palette calls each piece, and where it keeps it. */
export const CATALOGUE: Array<{ name: string; items: ItemType[] }> = [
  { name: 'Seats and tables', items: ['couch', 'armchair', 'chair', 'chairRow', 'highTable', 'roundTable', 'coffeeTable', 'meetingTable', 'boardTable', 'desk'] },
  { name: 'Food and fun', items: ['bar', 'coffeeCart', 'firePit', 'arcade', 'redButton', 'mascot', 'crate'] },
  { name: 'Greenery and light', items: ['plant', 'tree', 'lamp', 'festoon', 'divider'] },
];
export const SIGNS: Array<{ name: string; items: ItemType[] }> = [
  { name: 'Screens and signs', items: ['relay', 'neon', 'sign', 'logo', 'sponsor', 'kiosk'] },
  { name: 'Exhibitor booths', items: ['boothS', 'boothM', 'boothL'] },
];

export const ITEM_NAMES: Record<ItemType, string> = {
  chair: 'Chair',
  chairRow: 'Row of chairs',
  armchair: 'Armchair',
  couch: 'Sofa',
  coffeeTable: 'Coffee table',
  highTable: 'High table',
  roundTable: 'Round table',
  meetingTable: 'Table for 8',
  boardTable: 'Table for 14',
  desk: 'Desk',
  bar: 'Bar',
  coffeeCart: 'Coffee cart',
  plant: 'Plant',
  tree: 'Tree',
  divider: 'Low divider',
  lamp: 'Lamp',
  festoon: 'Festoon lights',
  firePit: 'Fire pit',
  crate: 'Crate',
  arcade: 'Arcade cabinet',
  redButton: 'Big red button',
  mascot: 'Mascot statue',
  kiosk: 'Wingmate kiosk',
  relay: 'Second screen',
  neon: 'Neon sign',
  sign: 'Sign',
  logo: 'Your logo',
  sponsor: 'Sponsor board',
  boothS: 'Small booth',
  boothM: 'Medium booth',
  boothL: 'Large booth',
};

/** One line on what a piece does, where that isn't obvious from looking at it. */
export const ITEM_NOTES: Partial<Record<ItemType, string>> = {
  relay: 'Shows whatever is on the big screen, so nobody misses the talk.',
  kiosk: 'People step up to it to be matched with someone to meet.',
  redButton: 'Somebody will press it.',
  boothS: 'One exhibitor: a TV and room for one 3D model.',
  boothM: 'One exhibitor: a TV and two 3D models.',
  boothL: 'One exhibitor: a TV and three 3D models.',
  logo: 'Uses the logo and name from the Style tab.',
  sponsor: 'Shows your line from the Style tab, or the sponsor set in the event.',
  firePit: 'People gather round it.',
  neon: 'Reads from both sides.',
  sign: 'Reads from both sides.',
};

/** Pieces whose colour can be picked. */
export const TINTABLE = new Set<ItemType>(['chair', 'chairRow', 'armchair', 'couch', 'coffeeTable', 'meetingTable', 'boardTable', 'bar', 'coffeeCart', 'divider', 'lamp', 'festoon', 'crate', 'arcade', 'neon', 'sign']);
export const TINTS = ['#d6006a', '#e4572e', '#f2b134', '#3f8f5f', '#2f6fed', '#6a4bc4', '#2b3140', '#f3efe2'];
