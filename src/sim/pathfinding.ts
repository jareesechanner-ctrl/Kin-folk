import { ROAD_MOVE_COST } from './constants';
import { isMountainPass, MOUNTAIN_PASS_COST } from './terrainRules';
import { TileData, WorldState } from './types';

export interface GridPoint {
  r: number;
  c: number;
}

export interface PathOptions {
  moverClanId?: string;
  boat?: boolean;
  mounted?: boolean;
  /** Villagers on errands keep to the streets: open ground costs extra, so routes follow roads where they can. */
  streets?: boolean;
  /** Armies and caravans ford rivers where there is no bridge: slow going, easy over winter ice. Lakes still need boats. */
  wade?: boolean;
  /** An army: it cannot ford a river where it runs past a rival's wall (the wall walk guards that gap). */
  army?: boolean;
}

/** Days per tile to wade a river (summer) and to cross it on the winter ice. */
export const WADE_COST = 5;
export const ICE_COST = 2;

/** How much more a street-keeping walker pays to cross open ground instead of a road. */
export const OFF_STREET_FACTOR = 2.5;

interface PathCache {
  path?: GridPoint[];
  pathGoal?: string;
  edgeProgress?: number;
}

export const NEIGHBOURS = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

export function isBridge(tile: TileData): boolean {
  const b = tile.building;
  return tile.terrain === 'river' && b?.stage === 'complete' &&
    (b.type === 'bridge' || b.type === 'road');
}

export function isDeepWater(tile: TileData): boolean {
  return tile.terrain === 'lake' ||
    (tile.terrain === 'river' && !isBridge(tile) && tile.visualTileId !== 'c07_river_ford_stone');
}

export function blocksTileEditing(world: WorldState, r: number, c: number): boolean {
  const here = (pos: GridPoint) => Math.round(pos.r) === r && Math.round(pos.c) === c;
  return world.armies.some(here) || Object.values(world.people).some(p => p.alive && here(p.pos));
}

export function isEnemyIntactWall(tile: TileData, clanId?: string): boolean {
  const b = tile.building;
  return !!b && (b.type === 'wall' || b.type === 'gatehouse') &&
    b.stage === 'complete' && !b.breached && b.clanId !== clanId;
}

export function tileMoveCost(world: WorldState, r: number, c: number, opts: PathOptions = {}): number {
  const base = baseMoveCost(world, r, c, opts);
  if (!opts.streets || !Number.isFinite(base)) return base;
  const b = world.grid[r][c].building;
  const street = (!!b && (b.type === 'road' || b.type === 'bridge' || b.type === 'gatehouse')) || (!b && !!world.grid[r][c].ancientRoad);
  return street ? base : base * OFF_STREET_FACTOR;
}

function baseMoveCost(world: WorldState, r: number, c: number, opts: PathOptions = {}): number {
  const tile = world.grid[r]?.[c];
  if (!tile) return Infinity;
  if (tile.terrain === 'mountains') return isMountainPass(tile) ? MOUNTAIN_PASS_COST : Infinity;
  const b = tile.building?.stage === 'complete' ? tile.building : null;
  if (b && !b.breached && (b.type === 'wall' || (b.type === 'gatehouse' && b.clanId !== opts.moverClanId))) {
    return Infinity;
  }
  if (isBridge(tile)) return 1;
  if (isDeepWater(tile)) {
    if (opts.boat) return 2;
    // Where a river runs past a rival's wall, the wall walk watches the water: no army fords it there
    if (opts.wade && tile.terrain === 'river' && !(opts.army && riverUnderWalls(world, r, c, opts.moverClanId))) {
      return world.season === 'Winter' ? ICE_COST : WADE_COST;
    }
    return Infinity;
  }
  if (tile.terrain === 'river') return 3;
  if (b?.type === 'road') {
    const cost = ROAD_MOVE_COST[b.roadTier ?? 'cobble'];
    return world.season === 'Winter' ? cost.winter : cost.normal;
  }
  if (b?.type === 'farm') return 1;
  if (tile.ancientRoad && !b) {
    const cost = ROAD_MOVE_COST[tile.ancientRoad];
    return world.season === 'Winter' ? cost.winter : cost.normal;
  }
  if (tile.terrain === 'forest') return opts.mounted ? 3 : 2;
  if (tile.terrain === 'hills') return 3;
  if (tile.terrain === 'marsh') return 4;
  return 1;
}

/** Is this river tile beside a rival's standing wall or gatehouse (a gap in the ring that the wall walk guards)? */
function riverUnderWalls(world: WorldState, r: number, c: number, moverClanId?: string): boolean {
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const b = world.grid[r + dr]?.[c + dc]?.building;
      if (b && b.stage === 'complete' && !b.breached && (b.type === 'wall' || b.type === 'gatehouse') && b.clanId !== moverClanId) return true;
    }
  }
  return false;
}

function edgeCost(world: WorldState, from: GridPoint, to: GridPoint, opts: PathOptions): number {
  const origin = world.grid[from.r][from.c];
  const target = world.grid[to.r][to.c];
  const fordable = opts.wade && origin.terrain !== 'lake' && target.terrain !== 'lake' &&
    Number.isFinite(baseMoveCost(world, to.r, to.c, opts));
  if (isDeepWater(origin) !== isDeepWater(target) && !fordable) {
    const shore = isDeepWater(origin) ? target : origin;
    const dock = shore.building;
    if (!opts.boat || dock?.type !== 'docks' || dock.stage !== 'complete') return Infinity;
  }
  return tileMoveCost(world, to.r, to.c, opts);
}

export function findGridPath(
  world: WorldState,
  startR: number,
  startC: number,
  goalR: number,
  goalC: number,
  opts: PathOptions = {},
  siegePlanning = false
): GridPoint[] {
  const n = world.gridSize;
  const sr = Math.max(0, Math.min(n - 1, Math.round(startR)));
  const sc = Math.max(0, Math.min(n - 1, Math.round(startC)));
  const gr = Math.max(0, Math.min(n - 1, Math.round(goalR)));
  const gc = Math.max(0, Math.min(n - 1, Math.round(goalC)));

  if (sr === gr && sc === gc) return [];

  const total = n * n;
  const gScore = new Float64Array(total).fill(Infinity);
  const fScore = new Float64Array(total).fill(Infinity);
  const cameFrom = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const inOpen = new Uint8Array(total);

  const startIdx = sr * n + sc;
  const goalIdx = gr * n + gc;

  gScore[startIdx] = 0;
  fScore[startIdx] = Math.hypot(gr - sr, gc - sc) * 0.5;

  const open: number[] = [startIdx];
  inOpen[startIdx] = 1;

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

    for (const [dr, dc] of NEIGHBOURS) {
      const nr = cr + dr;
      const nc = cc + dc;
      const tile = world.grid[nr]?.[nc];
      if (!tile) continue;
      const nIdx = nr * n + nc;
      if (closed[nIdx]) continue;
      let stepCost = edgeCost(world, { r: cr, c: cc }, tile, opts);
      if (siegePlanning && isEnemyIntactWall(tile, opts.moverClanId)) stepCost = 20;
      if (!Number.isFinite(stepCost)) continue;

      const tentativeG = gScore[curr] + stepCost;
      if (tentativeG < gScore[nIdx]) {
        cameFrom[nIdx] = curr;
        gScore[nIdx] = tentativeG;
        fScore[nIdx] = tentativeG + Math.hypot(gr - nr, gc - nc) * 0.5;
        if (!inOpen[nIdx]) {
          open.push(nIdx);
          inOpen[nIdx] = 1;
        }
      }
    }
  }

  return [];
}

export function stepAlongGridPath(
  world: WorldState,
  pos: GridPoint,
  goalR: number,
  goalC: number,
  speed: number,
  cache: PathCache,
  opts: PathOptions = {}
): { arrived: boolean; blocked: boolean; entered?: TileData } {
  pos.r = Math.round(pos.r);
  pos.c = Math.round(pos.c);
  const goalKey = [goalR, goalC, opts.moverClanId, opts.boat, opts.mounted, opts.streets, opts.wade, opts.army].join(':');
  const next = cache.path?.[0];
  const valid = (point: GridPoint) =>
    Math.abs(pos.r - point.r) + Math.abs(pos.c - point.c) === 1 &&
    !!world.grid[point.r]?.[point.c] && Number.isFinite(edgeCost(world, pos, point, opts));

  if (cache.pathGoal !== goalKey || !next || !valid(next)) {
    cache.path = findGridPath(world, pos.r, pos.c, goalR, goalC, opts);
    cache.pathGoal = goalKey;
    cache.edgeProgress = 0;
  }

  const arrived = () => pos.r === goalR && pos.c === goalC;
  const waypoint = cache.path?.[0];
  if (!waypoint) return { arrived: arrived(), blocked: !arrived() };

  const cost = edgeCost(world, pos, waypoint, opts);
  cache.edgeProgress = (cache.edgeProgress ?? 0) + speed;
  if (cache.edgeProgress < cost) return { arrived: false, blocked: false };

  cache.edgeProgress -= cost;
  pos.r = waypoint.r;
  pos.c = waypoint.c;
  cache.path?.shift();
  return { arrived: arrived(), blocked: false, entered: world.grid[pos.r][pos.c] };
}
