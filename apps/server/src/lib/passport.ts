import { z } from 'zod';
import { normaliseLinkedIn } from './linkedin.js';

/**
 * The server's view of an avatar look. The web app owns the full shape (and
 * clamps it again on load); here we only make sure what we store is small,
 * well-formed and within range.
 */
const num = (min: number, max: number, dflt: number) => z.number().finite().catch(dflt).transform((v) => Math.min(max, Math.max(min, v)));
const pick = <T extends string>(values: readonly [T, ...T[]], dflt: T) => z.enum(values).catch(dflt);

export const lookSchema = z
  .object({
    height: num(0.9, 1.1, 1),
    build: num(0.8, 1.2, 1),
    tv: pick(['crt', 'flat'], 'crt'),
    casing: pick(['cream', 'charcoal', 'mint', 'tomato', 'sky'], 'cream'),
    prop: pick(['none', 'mug', 'jumper', 'headphones', 'lanyard'], 'none'),
    cam: z
      .object({ zoom: num(1, 3, 1), x: num(0, 1, 0.5), y: num(0, 1, 0.5) })
      .catch({ zoom: 1, x: 0.5, y: 0.5 }),
  })
  .partial()
  .strip();

/** A LinkedIn profile link in any common shape, stored canonical. Rejected if it isn't a linkedin.com/in/ profile. */
export const linkedinField = z
  .string()
  .max(300)
  .transform((v, ctx) => {
    const url = normaliseLinkedIn(v);
    if (url === null) {
      ctx.addIssue({ code: 'custom', message: 'That isn’t a LinkedIn profile link. It should look like linkedin.com/in/your-name' });
      return z.NEVER;
    }
    return url;
  });

export const AVATAR_COLORS = ['#c8505f', '#3d7ea6', '#d9a050', '#4f9d69', '#7d5ba6', '#cf7a35', '#3a9ead', '#b56a85'];

export const passportInput = z.object({
  color: z.string().refine((c) => AVATAR_COLORS.includes(c)).nullable().optional(),
  look: lookSchema.nullable().optional(),
  tag: z.string().trim().max(60).optional(),
  goal: z.string().trim().max(60).optional(),
  contact: z.string().trim().max(120).optional(),
  pronouns: z.string().trim().max(30).optional(),
  linkedin: linkedinField.optional(),
});

/** What a business card says. Whoever hands it over chooses this. */
export const cardInput = z.object({
  name: z.string().trim().min(1).max(80),
  tag: z.string().trim().max(60).default(''),
  goal: z.string().trim().max(60).default(''),
  contact: z.string().trim().max(120).default(''),
  pronouns: z.string().trim().max(30).default(''),
  // A bad link on a card is dropped rather than losing the whole card.
  linkedin: linkedinField.catch('').default(''),
  color: z.string().refine((c) => AVATAR_COLORS.includes(c)).nullable().optional(),
  look: lookSchema.nullable().optional(),
});

export const IDENTITY_RE = /^[ug]_[0-9a-f-]{8,40}$/;
