import { and, count, desc, eq, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { type Blueprint, BLUEPRINT_LIMITS, parseBlueprint } from '../blueprint.js';
import { venues, type VenueRow } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { requireOrgRole, requireUser } from '../lib/auth.js';
import { badRequest, conflict, HttpError, notFound } from '../lib/errors.js';
import { maskText } from '../lib/filter.js';
import { canSaveVenues, findVenue } from '../services/venues.js';

/**
 * The venue builder's saved venues. Anyone in the organisation can see and
 * edit them; saving needs the venueBuilder feature. Looking, trying the
 * builder and deleting never do.
 */
export const venueRoutes: FastifyPluginAsync = async (app) => {
  const { db, blockedWords } = app.deps;

  const venueId = (v: VenueRow | { id: string }) => `v_${v.id}`;
  const full = (v: VenueRow) => ({ id: venueId(v), name: v.name, version: v.version, updatedAt: v.updatedAt, blueprint: v.blueprint });

  /** Check a blueprint from the browser, and mask the words people will read on its walls. */
  const clean = (input: unknown): Blueprint => {
    const parsed = parseBlueprint(input);
    if (!parsed.ok) throw badRequest(parsed.error, 'bad_blueprint');
    const b = parsed.blueprint;
    const mask = (s: string) => maskText(s, blockedWords);
    return {
      ...b,
      name: mask(b.name),
      brand: { ...b.brand, name: mask(b.brand.name), line: mask(b.brand.line) },
      rooms: b.rooms.map((r) => ({ ...r, label: mask(r.label) })),
      items: b.items.map((i) => (i.text ? { ...i, text: mask(i.text) } : i)),
    };
  };
  const LOCKED = () => new HttpError(403, 'plan_feature', 'Saving your own venues comes with Pro, or an Event Pass for one of your events.');
  const saveLimit = { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } };

  app.get<{ Params: { orgId: string } }>('/orgs/:orgId/venues', async (req) => {
    const { org } = await requireOrgRole(db, requireUser(req), req.params.orgId);
    const rows = await db
      .select({
        id: venues.id,
        name: venues.name,
        version: venues.version,
        updatedAt: venues.updatedAt,
        // Without the logo: a list of fifty of them would be megabytes.
        blueprint: sql<Blueprint>`${venues.blueprint} #- '{brand,logo}'`,
      })
      .from(venues)
      .where(and(eq(venues.orgId, org.id), isNull(venues.archivedAt)))
      .orderBy(desc(venues.updatedAt));
    return { venues: rows.map((v) => ({ ...v, id: venueId(v) })), canSave: await canSaveVenues(db, org), limit: BLUEPRINT_LIMITS.venuesPerOrg };
  });

  app.post<{ Params: { orgId: string } }>('/orgs/:orgId/venues', saveLimit, async (req, reply) => {
    const user = requireUser(req);
    const { org } = await requireOrgRole(db, user, req.params.orgId);
    const blueprint = clean(z.object({ blueprint: z.unknown() }).parse(req.body ?? {}).blueprint);
    if (!(await canSaveVenues(db, org))) throw LOCKED();
    const [n] = await db.select({ n: count() }).from(venues).where(and(eq(venues.orgId, org.id), isNull(venues.archivedAt)));
    if (n!.n >= BLUEPRINT_LIMITS.venuesPerOrg) throw conflict(`You can keep up to ${BLUEPRINT_LIMITS.venuesPerOrg} venues. Delete one you no longer use first.`, 'venue_limit');
    const [row] = await db.insert(venues).values({ orgId: org.id, name: blueprint.name, blueprint, createdBy: user.id }).returning();
    await audit(db, req, { orgId: org.id, actorId: user.id, action: 'venue.created', target: venueId(row!) });
    return reply.code(201).send({ venue: full(row!) });
  });

  app.get<{ Params: { orgId: string; venueId: string } }>('/orgs/:orgId/venues/:venueId', async (req) => {
    const { org } = await requireOrgRole(db, requireUser(req), req.params.orgId);
    const row = await findVenue(db, org.id, req.params.venueId);
    if (!row) throw notFound('Venue not found');
    return { venue: full(row), canSave: await canSaveVenues(db, org) };
  });

  app.put<{ Params: { orgId: string; venueId: string } }>('/orgs/:orgId/venues/:venueId', saveLimit, async (req) => {
    const user = requireUser(req);
    const { org } = await requireOrgRole(db, user, req.params.orgId);
    const body = z.object({ blueprint: z.unknown(), version: z.number().int().min(1) }).parse(req.body ?? {});
    const blueprint = clean(body.blueprint);
    const old = await findVenue(db, org.id, req.params.venueId);
    if (!old) throw notFound('Venue not found');
    if (!(await canSaveVenues(db, org))) throw LOCKED();
    // The version check is part of the update, so two saves at once can't both win.
    const [row] = await db
      .update(venues)
      .set({ name: blueprint.name, blueprint, version: sql`${venues.version} + 1`, updatedAt: new Date() })
      .where(and(eq(venues.id, old.id), eq(venues.version, body.version), isNull(venues.archivedAt)))
      .returning();
    if (!row) throw conflict('Someone else saved this venue while you were editing it.', 'venue_changed');
    await audit(db, req, { orgId: org.id, actorId: user.id, action: 'venue.updated', target: venueId(row), metadata: { version: row.version } });
    return { venue: full(row) };
  });

  app.delete<{ Params: { orgId: string; venueId: string } }>('/orgs/:orgId/venues/:venueId', async (req) => {
    const user = requireUser(req);
    const { org } = await requireOrgRole(db, user, req.params.orgId);
    const row = await findVenue(db, org.id, req.params.venueId);
    if (!row) throw notFound('Venue not found');
    await db.update(venues).set({ archivedAt: new Date() }).where(eq(venues.id, row.id));
    await audit(db, req, { orgId: org.id, actorId: user.id, action: 'venue.deleted', target: venueId(row) });
    return { ok: true };
  });
};
