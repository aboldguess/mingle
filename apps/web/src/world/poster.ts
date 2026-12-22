import { clock, partyTitle, type Visit } from './metrics';
import { paintFloorPlan } from './floorplan';

export const POSTER_W = 1200;
export const POSTER_H = 630;
const FONT = '"Trebuchet MS", Inter, system-ui, sans-serif';

/** The scorecard lines, in the order they count up. */
export function tally(v: Visit): Array<[string, string]> {
  const rows: Array<[string, string]> = [['Time', clock(v.challenge?.seconds ?? v.seconds)]];
  if (v.challenge) rows.push(['Challenges', `${v.challenge.done} of ${v.challenge.total}`]);
  rows.push([v.mode === 'solo' ? 'People met' : 'Good conversations', String(v.met)]);
  rows.push(['Cards swapped', String(v.cards)]);
  rows.push(['Confetti landed', String(v.confetti)]);
  rows.push(['Distance walked', `${v.metres} m`]);
  return rows.slice(0, 6);
}

/** Draws the shareable scorecard: your title, your numbers, and the path you took. */
export function drawPoster(canvas: HTMLCanvasElement, v: Visit) {
  canvas.width = POSTER_W;
  canvas.height = POSTER_H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#20242d';
  ctx.fillRect(0, 0, POSTER_W, POSTER_H);

  // The floor plan and your trail, on the right.
  const { X, Y, s } = paintFloorPlan(ctx, v.venue, { x: 730, y: 46, w: 420, h: 538 }, { room: '#323947', hall: '#2a303c', line: '#4b5466', wall: '#485163' });
  if (v.trail.length > 1) {
    ctx.lineJoin = ctx.lineCap = 'round';
    for (const [width, alpha] of [[9, 0.22], [3.5, 1]] as const) {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ffc857';
      ctx.lineWidth = width;
      ctx.beginPath();
      v.trail.forEach(([x, z], i) => {
        const prev = v.trail[i - 1];
        // Teleports leave a gap rather than a line through the walls.
        if (!prev || Math.hypot(x - prev[0], z - prev[1]) > 12) ctx.moveTo(X(x), Y(z));
        else ctx.lineTo(X(x), Y(z));
      });
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    const end = v.trail.at(-1)!;
    ctx.fillStyle = v.color;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(X(end[0]), Y(end[1]), Math.max(8, s * 0.4), 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  const fit = (text: string, max: number, size: number, weight = 800) => {
    let px = size;
    do ctx.font = `${weight} ${px}px ${FONT}`;
    while (ctx.measureText(text).width > max && --px > 18);
    ctx.fillText(text, 60, y);
  };
  let y = 92;
  ctx.fillStyle = '#ffc857';
  fit(`MINGLE · ${v.mode === 'solo' ? 'SOLO DEMO' : v.title.toUpperCase()}`, 620, 24);
  y = 160;
  ctx.fillStyle = '#ffffff';
  fit(v.name, 620, 58);
  y = 210;
  ctx.fillStyle = '#c9cfdb';
  fit(partyTitle(v), 620, 34, 600);

  const rows = tally(v);
  rows.forEach(([label, value], i) => {
    const ry = 282 + i * 46;
    ctx.font = `500 28px ${FONT}`;
    ctx.fillStyle = '#c9cfdb';
    ctx.textAlign = 'left';
    ctx.fillText(label, 60, ry);
    ctx.font = `800 30px ${FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'right';
    ctx.fillText(value, 640, ry);
  });
  ctx.textAlign = 'left';
  ctx.font = `600 22px ${FONT}`;
  ctx.fillStyle = '#8f98aa';
  ctx.fillText('Where Zoom Meets Doom', 60, 588);
}
