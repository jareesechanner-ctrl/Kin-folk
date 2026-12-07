// Life on the water: fishing docks on rivers and lakes, fishers rowing out in skiffs, fishing villages founded on
// the bank, and raiders who take to the longships when both clans keep docks.
//   Docks      stand on land beside a river, a lake or the coast; a town with water at hand wants one
//   Fishers    up to FISHERS_PER_DOCK row out from each dock to the water beside it and bring in fish; the catch
//              thins in winter, when they fish through holes in the ice
//   Villages   settlers favour a site on the water, and a hamlet founded there gets its landing straight away
//   Longships  a war band sails when both clans have docks joined by water and the voyage is shorter than the march
import { NEIGHBOURS, findGridPath, isDeepWater, tileMoveCost, type PathOptions } from './pathfinding';
import type { BuildingInstance, Settlement, TileData as Tile, WorldState } from './types';

/** Fishers that can work from one dock. */
export const FISHERS_PER_DOCK = 3;
/** Food a fisher brings in on a working day (a farmer brings 1.28). */
export const FISH_PER_DAY = 1.2;
/** Share of the catch in winter. */
export const WINTER_CATCH = 0.5;
/** How far from a town's centre its fishing water (and its dock) can lie. */
export const HARBOUR_REACH = 5;

const FISHING_WATER = new Set(['river', 'lake', 'coast']);

/** Open water a boat can fish: river or lake (or the sea beyond the coast) with nothing built on it. */
export function isFishingWater(tile: Tile | undefined): boolean {
  return !!tile && !tile.building && (tile.terrain === 'river' || tile.terrain === 'lake');
}

/** The water beside a land tile where a dock's boats go out, or null. */
export function fishingWaterBeside(world: WorldState, r: number, c: number): Tile | null {
  for (const [dr, dc] of NEIGHBOURS) {
    const t = world.grid[r + dr]?.[c + dc];
    if (isFishingWater(t)) return t!;
  }
  return null;
}

/** Can docks stand here: on the coast, or on land with a river or lake beside it? */
export function dockSiteOk(world: WorldState, r: number, c: number): boolean {
  const tile = world.grid[r]?.[c];
  if (!tile || tile.terrain === 'river' || tile.terrain === 'lake') return false;
  return tile.terrain === 'coast' ||
    NEIGHBOURS.some(([dr, dc]) => ['river', 'lake'].includes(world.grid[r + dr]?.[c + dc]?.terrain ?? ''));
}

/** Water within reach of a town (by default its fishing grounds; a smaller reach asks for the riverbank itself). */
export function townHasWater(world: WorldState, s: Pick<Settlement, 'centerR' | 'centerC'>, reach = HARBOUR_REACH): boolean {
  for (let dr = -reach; dr <= reach; dr++) {
    for (let dc = -reach; dc <= reach; dc++) {
      if (Math.hypot(dr, dc) > reach + 0.5) continue;
      const t = world.grid[s.centerR + dr]?.[s.centerC + dc];
      if (t && FISHING_WATER.has(t.terrain)) return true;
    }
  }
  return false;
}

/** A clan's towns with water at hand but no dock of their own yet. */
export function harbourSites(world: WorldState, clanId: string): Settlement[] {
  const docks = clanDocks(world, clanId, true);
  return Object.values(world.settlements).filter((s) => s.clanId === clanId && townHasWater(world, s) &&
    !docks.some((d) => Math.hypot(d.r - s.centerR, d.c - s.centerC) <= HARBOUR_REACH + 1));
}

/** A clan's docks (finished only, unless `any`). */
export function clanDocks(world: WorldState, clanId: string, any = false): BuildingInstance[] {
  const out: BuildingInstance[] = [];
  for (const row of world.grid) {
    for (const t of row) {
      const b = t.building;
      if (b?.type === 'docks' && b.clanId === clanId && (any || b.stage === 'complete')) out.push(b);
    }
  }
  return out;
}

/** A day's catch for one fisher at work. */
export function fishCatch(world: WorldState, eff: number, seafarers: boolean): number {
  return FISH_PER_DAY * eff * (seafarers ? 1.3 : 1) * (world.season === 'Winter' ? WINTER_CATCH : 1);
}

/** Is there water a boat can sail on this tile (where a skiff or longship is drawn under its crew)? */
export function onTheWater(tile: Tile | undefined): boolean {
  return !!tile && (isDeepWater(tile) || tile.terrain === 'lake');
}

/**
 * A raid by water: both clans keep finished docks, a boat can carry the raiders from ours to the target town, and
 * the voyage is cheaper than the march. Returns the dock the raiders embark from, or null.
 */
export function seaRaidRoute(world: WorldState, attackerId: string, from: Settlement, target: Settlement): BuildingInstance | null {
  const ours = clanDocks(world, attackerId);
  const theirs = clanDocks(world, target.clanId);
  if (!ours.length || !theirs.length) return null;
  const embark = ours.sort((a, b) => Math.hypot(a.r - from.centerR, a.c - from.centerC) - Math.hypot(b.r - from.centerR, b.c - from.centerC))[0];
  const byBoat = { moverClanId: attackerId, boat: true };
  const onFoot = { moverClanId: attackerId, wade: true };
  const sail = findGridPath(world, embark.r, embark.c, target.centerR, target.centerC, byBoat, true);
  if (!sail.length || !sail.some((p) => isDeepWater(world.grid[p.r][p.c]))) return null;
  const march = findGridPath(world, from.centerR, from.centerC, target.centerR, target.centerC, onFoot, true);
  const toDock = Math.hypot(embark.r - from.centerR, embark.c - from.centerC);
  return !march.length || toDock + pathCost(world, sail, byBoat) < pathCost(world, march, onFoot) ? embark : null;
}

/** Days of travel along a path (walls on the way count as a long hold-up). */
function pathCost(world: WorldState, path: { r: number; c: number }[], opts: PathOptions): number {
  return path.reduce((sum, p) => { const c = tileMoveCost(world, p.r, p.c, opts); return sum + (Number.isFinite(c) ? c : 20); }, 0);
}
