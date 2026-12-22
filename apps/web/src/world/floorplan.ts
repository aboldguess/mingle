import type { Venue } from './venue';

export type PlanVenue = Pick<Venue, 'plan' | 'rooms' | 'boxes'> & { stage: Pick<Venue['stage'], 'rect'>; booths: Array<{ rect: Venue['plan'] }> };

/** Draws a venue's floor plan into a box on a canvas, and returns how to place metres on it. */
export function paintFloorPlan(ctx: CanvasRenderingContext2D, venue: PlanVenue, box: { x: number; y: number; w: number; h: number }, ink: { room: string; hall: string; line: string; wall: string }) {
  const { plan } = venue;
  const s = Math.min(box.w / (plan.maxX - plan.minX), box.h / (plan.maxZ - plan.minZ));
  const ox = box.x + (box.w - (plan.maxX - plan.minX) * s) / 2;
  const oy = box.y + (box.h - (plan.maxZ - plan.minZ) * s) / 2;
  const X = (x: number) => ox + (x - plan.minX) * s;
  const Y = (z: number) => oy + (z - plan.minZ) * s;
  const size = (r: Venue['plan']) => (r.maxX - r.minX) * (r.maxZ - r.minZ);
  for (const r of [...venue.rooms].sort((a, b) => size(b.rect) - size(a.rect))) {
    ctx.fillStyle = r.kind === 'hall' ? ink.hall : ink.room;
    ctx.fillRect(X(r.rect.minX), Y(r.rect.minZ), (r.rect.maxX - r.rect.minX) * s, (r.rect.maxZ - r.rect.minZ) * s);
    ctx.strokeStyle = ink.line;
    ctx.lineWidth = Math.max(1, s * 0.18);
    ctx.strokeRect(X(r.rect.minX), Y(r.rect.minZ), (r.rect.maxX - r.rect.minX) * s, (r.rect.maxZ - r.rect.minZ) * s);
  }
  ctx.fillStyle = ink.wall;
  for (const b of venue.boxes) {
    if (b.top < 0.9 || b.top > 50) continue;
    ctx.fillRect(X(b.minX), Y(b.minZ), Math.max(1, (b.maxX - b.minX) * s), Math.max(1, (b.maxZ - b.minZ) * s));
  }
  const st = venue.stage.rect;
  ctx.fillRect(X(st.minX), Y(st.minZ), (st.maxX - st.minX) * s, (st.maxZ - st.minZ) * s);
  return { X, Y, s };
}
