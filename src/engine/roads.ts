// Procedural roads: a flat ribbon painted straight onto the ground diamond, so the terrain (grass, snow, sand,
// autumn earth) shows cleanly on both sides and neighbouring tiles join without a seam.
//
// Drawing happens in ground space: one unit is one tile, u runs along the column (dc) and v along the row (dr),
// and the iso projection maps (u, v) to screen (64u - 64v, 32u + 32v) from the tile centre. Each connected side
// gets a half-arm from the centre to the exact midpoint of that diamond edge, all arms share one width, so the
// arm of the tile next door continues from precisely the same edge segment.
//
//   Era 1  dirt path       packed warm earth, wheel ruts and pebbles
//   Era 2-3 cobblestone    weathered grey pavers with a pale stone edge
//   Era 4  concrete        pale concrete curbs framing dark asphalt with a dashed centre line

export type RoadTier = 'dirt' | 'cobble' | 'concrete';

/** Connection bitmask bits, by grid direction. */
export const ROAD_N = 1; // dr - 1 (upper right on screen)
export const ROAD_E = 2; // dc + 1 (lower right)
export const ROAD_S = 4; // dr + 1 (lower left)
export const ROAD_W = 8; // dc - 1 (upper left)

/** Unit vectors in ground space (u = dc, v = dr) for each bit. */
const ARMS: [number, number, number][] = [
  [ROAD_N, 0, -1],
  [ROAD_E, 1, 0],
  [ROAD_S, 0, 1],
  [ROAD_W, -1, 0],
];

/** The bitmask for a tile, given a test for whether a neighbour (dr, dc) joins the road network. */
export function roadMask(joins: (dr: number, dc: number) => boolean): number {
  return (joins(-1, 0) ? ROAD_N : 0) | (joins(0, 1) ? ROAD_E : 0) | (joins(1, 0) ? ROAD_S : 0) | (joins(0, -1) ? ROAD_W : 0);
}

export function armCount(mask: number): number {
  return ((mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1) + ((mask >> 3) & 1));
}

/** A straight run (two opposite arms) needs no hub; corners, T-junctions, crosses and dead ends do. */
export function needsHub(mask: number): boolean {
  return mask !== (ROAD_N | ROAD_S) && mask !== (ROAD_E | ROAD_W);
}

const WIDTH = 0.4; // of the tile

interface Style { edge: string; edgeW: number; fill: string }
const STYLES: Record<RoadTier, Style> = {
  dirt: { edge: 'rgba(92, 64, 38, 0.55)', edgeW: 0.025, fill: '#9c7a52' },
  cobble: { edge: '#cfc8bb', edgeW: 0.035, fill: '#8a8780' },
  concrete: { edge: '#d9d5cc', edgeW: 0.06, fill: '#3b3d42' },
};

function hash(r: number, c: number, i: number): number {
  let h = (r * 73856093) ^ (c * 19349663) ^ (i * 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Fill the road's footprint (all arms plus the hub or a rounded cap), widened by `grow` on every side. */
function footprint(ctx: CanvasRenderingContext2D, mask: number, grow: number) {
  const half = WIDTH / 2 + grow;
  ctx.beginPath();
  for (const [bit, du, dv] of ARMS) {
    if (!(mask & bit)) continue;
    // Arm from the centre to the edge midpoint at 0.5; it ends flush on the tile boundary (no grow lengthways)
    if (du !== 0) {
      const x0 = du > 0 ? 0 : -0.5, x1 = du > 0 ? 0.5 : 0;
      ctx.rect(Math.min(x0, x1), -half, Math.abs(x1 - x0), half * 2);
    } else {
      const y0 = dv > 0 ? 0 : -0.5, y1 = dv > 0 ? 0.5 : 0;
      ctx.rect(-half, Math.min(y0, y1), half * 2, Math.abs(y1 - y0));
    }
  }
  const n = armCount(mask);
  if (n <= 1) {
    // Rounded dead-end cap (or a lone paved spot)
    ctx.moveTo(half, 0);
    ctx.arc(0, 0, half, 0, Math.PI * 2);
  } else if (needsHub(mask)) {
    ctx.rect(-half, -half, half * 2, half * 2);
  }
  ctx.fill();
}

/**
 * Paint a road on the tile whose diamond's top-left bounding corner is (ox, oy). `alpha` < 1 shows a road still
 * being laid. Returns nothing: it always draws.
 */
export function drawProceduralRoad(
  ctx: CanvasRenderingContext2D, mask: number, tier: RoadTier, ox: number, oy: number,
  r: number, c: number, alpha = 1,
) {
  const style = STYLES[tier];
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.transform(64, 32, -64, 32, ox + 64, oy + 96);

  // Edge (verge, stone kerb or concrete curb), then the running surface inside it
  ctx.fillStyle = style.edge;
  footprint(ctx, mask, style.edgeW);
  ctx.fillStyle = style.fill;
  footprint(ctx, mask, 0);

  // Surface detail along each arm
  const half = WIDTH / 2;
  for (const [bit, du, dv] of ARMS) {
    if (!(mask & bit)) continue;
    const along = (t: number, off: number): [number, number] => [du * t + -dv * off, dv * t + du * off];
    if (tier === 'dirt') {
      // Two wheel ruts
      ctx.strokeStyle = 'rgba(70, 48, 28, 0.35)';
      ctx.lineWidth = 0.018;
      for (const off of [-half * 0.45, half * 0.45]) {
        ctx.beginPath();
        ctx.moveTo(...along(0, off));
        ctx.lineTo(...along(0.5, off));
        ctx.stroke();
      }
    } else if (tier === 'cobble') {
      // Paver joints: courses across the road, staggered seams along it
      ctx.strokeStyle = 'rgba(55, 52, 48, 0.32)';
      ctx.lineWidth = 0.012;
      ctx.beginPath();
      for (let k = 1; k <= 5; k++) {
        const t = k * 0.1;
        ctx.moveTo(...along(t, -half));
        ctx.lineTo(...along(t, half));
        const seam = (k % 2 ? -0.33 : 0.33) * half;
        ctx.moveTo(...along(t - 0.1, seam));
        ctx.lineTo(...along(t, seam));
      }
      ctx.stroke();
    } else {
      // Dashed lane marking down the middle
      ctx.strokeStyle = 'rgba(238, 214, 110, 0.85)';
      ctx.lineWidth = 0.025;
      ctx.beginPath();
      for (const [a, b] of [[0.06, 0.16], [0.28, 0.4]]) {
        ctx.moveTo(...along(a, 0));
        ctx.lineTo(...along(b, 0));
      }
      ctx.stroke();
    }
  }
  if (tier === 'dirt') {
    // Fine pebble stipple, fixed per tile
    ctx.fillStyle = 'rgba(60, 44, 30, 0.45)';
    for (let i = 0; i < 9; i++) {
      const u = (hash(r, c, i) - 0.5) * 0.9, v = (hash(r, c, i + 40) - 0.5) * 0.9;
      const onArm = (Math.abs(v) <= half && ((u > 0 && mask & ROAD_E) || (u < 0 && mask & ROAD_W))) ||
        (Math.abs(u) <= half && ((v > 0 && mask & ROAD_S) || (v < 0 && mask & ROAD_N))) ||
        (Math.abs(u) <= half && Math.abs(v) <= half);
      if (onArm) ctx.fillRect(u, v, 0.018, 0.018);
    }
  }
  ctx.restore();
}
