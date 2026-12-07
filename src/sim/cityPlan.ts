// City planning: towns are laid out on purpose, not scattered.
//
// Rings are counted in tiles from the town centre along either axis (Chebyshev distance), so each ring is a
// square of tiles: on the isometric map its sides run straight along the two screen diagonals.
//   Civic core (0-1)  the clan seat on the centre, a paved plaza round it, temple and monument
//   Inner ring (2-3)  houses, workshops, markets, smithy, tavern, healer, granary, barracks; each must front a road
//   Wall ring (4)     walls, gatehouses and towers only: one continuous ring grown out from the gatehouses
//   Outer ring (5-8)  farms on fertile ground, lumber camps by forest, mines and quarries on rock, docks on water
// Two main avenues cross at the centre (along the row and the column), so they run NE-SW and NW-SE on screen.
// Gatehouses only stand where an avenue meets the wall ring.
import { BUILDINGS, TERRAIN_INFO } from './constants';
import type { BuildingType, Settlement, TileData, WorldState } from './types';

export const CORE_RADIUS = 1;
export const INNER_RADIUS = 3;
export const WALL_RADIUS = 4;
export const TOWN_REACH = 8;
/** Town centres stay at least this far apart, so rival towns have countryside between them. */
export const MIN_TOWN_SPACING = 12;
export const MAX_TOWN_SPACING = 16;

export type District = 'core' | 'inner' | 'wall' | 'outer';

export function ringOf(s: Pick<Settlement, 'centerR' | 'centerC'>, r: number, c: number): number {
  return Math.max(Math.abs(r - s.centerR), Math.abs(c - s.centerC));
}

export function districtOf(ring: number): District {
  if (ring <= CORE_RADIUS) return 'core';
  if (ring <= INNER_RADIUS) return 'inner';
  if (ring === WALL_RADIUS) return 'wall';
  return 'outer';
}

/** On one of the two main avenues through the town centre. */
export function onAvenue(s: Pick<Settlement, 'centerR' | 'centerC'>, r: number, c: number): boolean {
  return r === s.centerR || c === s.centerC;
}

const CORE_TYPES: BuildingType[] = ['longhouse', 'road', 'temple', 'monument'];
const INNER_TYPES: BuildingType[] = [
  'house', 'workshop', 'market', 'smithy', 'tavern', 'healer_hut', 'granary', 'barracks',
  'schoolhouse', 'scriptorium', 'alchemist', 'road', 'temple', 'hospital', 'research_lab',
];
const WALL_TYPES: BuildingType[] = ['wall', 'gatehouse', 'watchtower', 'road', 'bridge'];
const OUTER_TYPES: BuildingType[] = [
  'farm', 'lumber_camp', 'quarry', 'mine', 'docks', 'road', 'bridge', 'watchtower', 'monument', 'steel_mill',
];

const N4 = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;
const WATER = new Set(['river', 'lake', 'coast']);
const STREET = new Set<BuildingType>(['road', 'bridge', 'gatehouse', 'longhouse']);

function neighbours(world: WorldState, r: number, c: number): TileData[] {
  return N4.map(([dr, dc]) => world.grid[r + dr]?.[c + dc]).filter((t): t is TileData => !!t);
}

/** The settlement whose plan governs this tile: the clan's nearest town. */
export function governingTown(world: WorldState, clanId: string, r: number, c: number): Settlement | null {
  let best: Settlement | null = null;
  let bestRing = Infinity;
  for (const s of Object.values(world.settlements)) {
    if (s.clanId !== clanId) continue;
    const ring = ringOf(s, r, c);
    if (ring < bestRing) { bestRing = ring; best = s; }
  }
  return best;
}

/** Why the town plan forbids this building here, or null when it fits the plan. */
export function zoningProblem(world: WorldState, r: number, c: number, type: BuildingType, clanId: string): string | null {
  const town = governingTown(world, clanId, r, c);
  if (!town) return null;
  const ring = ringOf(town, r, c);
  if (ring > TOWN_REACH) return 'Too far from the town';
  const district = districtOf(ring);
  const tile = world.grid[r][c];
  const near = neighbours(world, r, c);
  const own = (t: TileData) => t.building?.clanId === clanId;

  // Docks go wherever the water is (outside the centre); bridges wherever the river is
  if (type === 'docks') return ring === 0 ? 'Docks go on the water’s edge, not the town centre' : null;
  if (type === 'bridge') return null;
  if (type === 'longhouse') return ring === 0 ? null : 'The clan seat stands on the town centre';
  // Quarries and mines are cut wherever the rock is: a massif close to town is worked where it stands
  if ((type === 'quarry' || type === 'mine') && ring > 0) return null;

  const allowed = district === 'core' ? CORE_TYPES : district === 'inner' ? INNER_TYPES
    : district === 'wall' ? WALL_TYPES : OUTER_TYPES;
  if (!allowed.includes(type)) {
    const where = { core: 'the civic core', inner: 'the inner ring', wall: 'the wall ring', outer: 'the outer fields' }[district];
    return `${BUILDINGS[type].label} does not belong in ${where}`;
  }

  if (type === 'road') {
    // Roads grow from the street network: never a lone stub
    const joins = near.some((t) => own(t) && STREET.has(t.building!.type)) || ring === 0;
    return joins ? null : 'Roads must join the street network';
  }
  if (district === 'inner') {
    const fronts = near.some((t) => own(t) && STREET.has(t.building!.type));
    return fronts ? null : 'Town buildings must front a street';
  }
  if (type === 'gatehouse') {
    if (ring !== WALL_RADIUS || !onAvenue(town, r, c)) return 'Gatehouses stand where a main avenue meets the wall';
    return null;
  }
  if (type === 'wall') {
    // The ring grows out from a gatehouse or an existing stretch of wall: no lone pieces
    const joins = near.some((t) => own(t) && ringOf(town, t.r, t.c) === WALL_RADIUS &&
      (t.building!.type === 'wall' || t.building!.type === 'gatehouse' || t.building!.type === 'watchtower'));
    return joins ? null : 'Walls must continue the town’s wall ring';
  }
  if (type === 'farm') {
    const fertile = tile.terrain === 'grassland' || near.some((t) => t.terrain === 'river');
    return fertile ? null : 'Farms need flat grassland or a riverbank';
  }
  if (type === 'lumber_camp') {
    const woods = tile.terrain === 'forest' || near.some((t) => t.terrain === 'forest');
    return woods ? null : 'Lumber camps go beside forest';
  }
  return null;
}

/** Tiles of the wall ring, in order round the square, that can carry wall. */
export function wallRingTiles(world: WorldState, s: Pick<Settlement, 'centerR' | 'centerC'>): TileData[] {
  const out: TileData[] = [];
  const R = WALL_RADIUS;
  for (let i = -R; i <= R; i++) out.push(world.grid[s.centerR - R]?.[s.centerC + i]);
  for (let i = -R + 1; i <= R; i++) out.push(world.grid[s.centerR + i]?.[s.centerC + R]);
  for (let i = R - 1; i >= -R; i--) out.push(world.grid[s.centerR + R]?.[s.centerC + i]);
  for (let i = R - 1; i > -R; i--) out.push(world.grid[s.centerR + i]?.[s.centerC - R]);
  return out.filter((t) => !!t && TERRAIN_INFO[t.terrain].buildable && t.terrain !== 'mountains' && !WATER.has(t.terrain));
}

/**
 * The town's founding street plan: a paved plaza round the clan seat and the two main avenues running out
 * to the edge of the town reach (stopping at water, rock or another clan's land).
 */
export function foundingStreets(
  world: WorldState, s: Pick<Settlement, 'centerR' | 'centerC' | 'clanId'>, reach = 6,
): TileData[] {
  const out: TileData[] = [];
  const added = new Set<string>();
  const push = (t: TileData) => {
    const k = `${t.r},${t.c}`;
    if (!added.has(k)) {
      added.add(k);
      out.push(t);
    }
  };
  const usable = (t: TileData | undefined) => !!t && !t.building && (!t.ownerClanId || t.ownerClanId === s.clanId) &&
    TERRAIN_INFO[t.terrain].buildable && TERRAIN_INFO[t.terrain].passable && !WATER.has(t.terrain);
  // Plaza: the four sides first, then the corners, so each paving stone joins the last
  for (const [dr, dc] of [...N4, [-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    const t = world.grid[s.centerR + dr]?.[s.centerC + dc];
    if (usable(t)) push(t!);
  }
  for (const [dr, dc] of N4) {
    for (let k = 2; k <= reach; k++) {
      const t = world.grid[s.centerR + dr * k]?.[s.centerC + dc * k];
      if (!usable(t)) break;
      push(t!);
    }
  }
  return out;
}

/** Whether a new town at (r, c) keeps its distance from every existing town centre. */
export function spacedFromTowns(world: WorldState, r: number, c: number, min = MIN_TOWN_SPACING): boolean {
  return Object.values(world.settlements).every((s) => Math.hypot(s.centerR - r, s.centerC - c) >= min);
}
