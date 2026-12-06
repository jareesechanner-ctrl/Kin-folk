import { WorldState } from './types';

export interface GridPoint {
  r: number;
  c: number;
}

export interface PathOptions {
  moverClanId?: string;
  allowWater?: boolean;
  ignoreEnemyWalls?: boolean;
  /** If true, returns partial path to nearest reachable tile instead of walking through blocked barriers */
  respectBarriers?: boolean;
}

const DIRS: [number, number, number][] = [
  [-1, 0, 1.0],
  [1, 0, 1.0],
  [0, -1, 1.0],
  [0, 1, 1.0],
  [-1, -1, 1.414],
  [-1, 1, 1.414],
  [1, -1, 1.414],
  [1, 1, 1.414],
];

export function isTileRiverCrossable(world: WorldState, r: number, c: number): boolean {
  const tile = world.grid[r]?.[c];
  if (!tile) return false;
  if (tile.terrain !== 'river') return true;
  if (tile.visualTileId === 'c07_river_ford_stone') return true;
  if (tile.building && (tile.building.type === 'road' || tile.building.type === 'docks')) {
    return true;
  }
  return false;
}

export function isEnemyIntactWall(
  world: WorldState,
  r: number,
  c: number,
  moverClanId?: string
): boolean {
  const tile = world.grid[r]?.[c];
  if (!tile?.building) return false;
  const b = tile.building;
  if (b.type !== 'wall' || b.stage !== 'complete' || b.breached) return false;
  if (!moverClanId) return false;
  return b.clanId !== moverClanId;
}

export function tileMoveCost(
  world: WorldState,
  r: number,
  c: number,
  opts: PathOptions = {},
  isGoal = false
): number {
  const tile = world.grid[r]?.[c];
  if (!tile) return Infinity;

  // Intact enemy walls & gatehouses block movement until breached
  if (!opts.ignoreEnemyWalls && isEnemyIntactWall(world, r, c, opts.moverClanId)) {
    return Infinity;
  }

  // Friendly roads, bridges, docks, and gates speed movement
  if (tile.building?.type === 'road') return 0.42;
  if (tile.building?.type === 'docks') return 0.78;
  if (tile.building?.type === 'wall') {
    // Friendly gate/wall passable to own clan
    return tile.building.breached ? 1.4 : 0.9;
  }

  switch (tile.terrain) {
    case 'grassland':
      return 1.0;
    case 'coast':
      return 1.25;
    case 'forest':
      return 1.4;
    case 'hills':
      return 1.5;
    case 'marsh':
      return 2.05;
    case 'mountains':
      // Impassable crags unless a Cobble Road mountain pass exists (or entering own edge mine/quarry)
      if (isGoal && tile.building && (!opts.moverClanId || tile.building.clanId === opts.moverClanId)) {
        return 2.2;
      }
      return Infinity;
    case 'river':
      // Rivers block movement except at stone fords, docks, or road bridges
      if (tile.visualTileId === 'c07_river_ford_stone') return 1.35;
      return opts.allowWater ? 2.6 : Infinity;
    case 'lake':
      return opts.allowWater ? 2.5 : Infinity;
    default:
      return 1.2;
  }
}

/**
 * 2D A* pathfinding across the isometric tile grid (r, c).
 * Enforces rivers (require bridge/ford/docks), mountains (require road pass), and intact enemy walls.
 */
export function findGridPath(
  world: WorldState,
  startR: number,
  startC: number,
  goalR: number,
  goalC: number,
  optsOrAllowWater: boolean | PathOptions = false
): GridPoint[] {
  const opts: PathOptions =
    typeof optsOrAllowWater === 'boolean'
      ? { allowWater: optsOrAllowWater, respectBarriers: true }
      : { respectBarriers: true, ...optsOrAllowWater };

  const n = world.gridSize;
  const sr = Math.max(0, Math.min(n - 1, Math.round(startR)));
  const sc = Math.max(0, Math.min(n - 1, Math.round(startC)));
  const gr = Math.max(0, Math.min(n - 1, Math.round(goalR)));
  const gc = Math.max(0, Math.min(n - 1, Math.round(goalC)));

  if (sr === gr && sc === gc) return [{ r: gr, c: gc }];

  const total = n * n;
  const gScore = new Float64Array(total).fill(Infinity);
  const fScore = new Float64Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const inOpen = new Uint8Array(total);

  const startIdx = sr * n + sc;
  const goalIdx = gr * n + gc;

  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(gr - sr, gc - sc) * 0.42;

  const open: number[] = [startIdx];
  inOpen[startIdx] = 1;

  let closestIdx = startIdx;
  let closestDist = Math.hypot(gr - sr, gc - sc);

  const reconstruct = (endIdx: number): GridPoint[] => {
    const path: GridPoint[] = [];
    let trace = endIdx;
    while (trace !== -1 && trace !== startIdx) {
      path.push({ r: Math.floor(trace / n), c: trace % n });
      trace = cameFrom[trace];
    }
    path.reverse();
    return path;
  };

  while (open.length > 0) {
    let bestPos = 0;
    let bestF = fScore[open[0]];
    for (let i = 1; i < open.length; i++) {
      const f = fScore[open[i]];
      if (f < bestF) {
        bestF = f;
        bestPos = i;
      }
    }
    const curr = open[bestPos];
    open[bestPos] = open[open.length - 1];
    open.pop();
    inOpen[curr] = 0;

    if (curr === goalIdx) {
      return reconstruct(curr);
    }

    closed[curr] = 1;
    const cr = Math.floor(curr / n);
    const cc = curr % n;

    const dGoal = Math.hypot(gr - cr, gc - cc);
    if (dGoal < closestDist) {
      closestDist = dGoal;
      closestIdx = curr;
    }

    for (const [dr, dc, distMult] of DIRS) {
      const nr = cr + dr;
      const nc = cc + dc;
      if (nr < 0 || nr >= n || nc < 0 || nc >= n) continue;
      const nIdx = nr * n + nc;
      if (closed[nIdx]) continue;

      const stepCost = tileMoveCost(world, nr, nc, opts, nIdx === goalIdx);
      if (!Number.isFinite(stepCost)) continue;

      // Prevent diagonal corner-cutting across impassable rivers, mountains, lakes, or enemy walls
      if (dr !== 0 && dc !== 0) {
        const adj1 = tileMoveCost(world, cr + dr, cc, opts, false);
        const adj2 = tileMoveCost(world, cr, cc + dc, opts, false);
        if (!Number.isFinite(adj1) || !Number.isFinite(adj2)) continue;
      }

      const tentativeG = gScore[curr] + stepCost * distMult;
      if (tentativeG < gScore[nIdx]) {
        cameFrom[nIdx] = curr;
        gScore[nIdx] = tentativeG;
        fScore[nIdx] = tentativeG + Math.hypot(gr - nr, gc - nc) * 0.42;
        if (!inOpen[nIdx]) {
          open.push(nIdx);
          inOpen[nIdx] = 1;
        }
      }
    }
  }

  // If goal itself is blocked (e.g. surrounded by enemy walls or across an unbridged river),
  // return partial path up to the closest reachable tile instead of walking through barriers.
  if (opts.respectBarriers !== false) {
    return reconstruct(closestIdx);
  }
  return [{ r: gr, c: gc }];
}

/**
 * Advances a 2D (r, c) position along the A* path toward (goalR, goalC).
 * Returns { arrived, blockedByWall } so armies halt at intact enemy walls to siege them.
 */
export function stepAlongGridPath(
  world: WorldState,
  pos: { r: number; c: number },
  goalR: number,
  goalC: number,
  speed: number,
  cache?: { path?: GridPoint[]; pathGoal?: string },
  opts: PathOptions = {}
): { arrived: boolean; blocked: boolean } {
  const goalKey = `${Math.round(goalR)},${Math.round(goalC)},${opts.moverClanId || ''}`;
  if (
    cache &&
    (!cache.path || cache.path.length === 0 || cache.pathGoal !== goalKey)
  ) {
    cache.path = findGridPath(world, pos.r, pos.c, goalR, goalC, opts);
    cache.pathGoal = goalKey;
  }

  const path =
    cache?.path && cache.path.length > 0
      ? cache.path
      : findGridPath(world, pos.r, pos.c, goalR, goalC, opts);

  if (path.length === 0) {
    const distGoal = Math.hypot(goalR - pos.r, goalC - pos.c);
    return { arrived: distGoal <= 0.35, blocked: distGoal > 0.35 };
  }

  let budget = speed;
  while (budget > 0.001 && path.length > 0) {
    const wp = path[0];
    // Re-check dynamic wall blocking along cached waypoint
    if (!opts.ignoreEnemyWalls && isEnemyIntactWall(world, wp.r, wp.c, opts.moverClanId)) {
      if (cache) cache.path = [];
      return { arrived: false, blocked: true };
    }
    const dr = wp.r - pos.r;
    const dc = wp.c - pos.c;
    const dist = Math.hypot(dr, dc);
    if (dist <= 0.06) {
      pos.r = wp.r;
      pos.c = wp.c;
      path.shift();
      continue;
    }
    const tile = world.grid[Math.round(pos.r)]?.[Math.round(pos.c)];
    const roadMult = tile?.building?.type === 'road' ? 1.35 : 1.0;
    const effBudget = budget * roadMult;
    if (effBudget >= dist) {
      pos.r = wp.r;
      pos.c = wp.c;
      budget -= dist / roadMult;
      path.shift();
    } else {
      const frac = effBudget / dist;
      pos.r += dr * frac;
      pos.c += dc * frac;
      budget = 0;
    }
  }

  const arrived = Math.hypot(goalR - pos.r, goalC - pos.c) <= 0.35;
  const blocked = !arrived && path.length === 0;
  return { arrived, blocked };
}
