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
import { BORDER_GATED, ZONE_TYPES, ZoneCode, zoneAt } from './townBlueprints';

export const ZONE_LABEL: Record<ZoneCode, string> = {
  K: 'the Keep and civic square', H: 'housing', M: 'markets and forges', F: 'farms and pasture', W: 'the wall ring',
  R: 'a street', V: 'the waterfront', '.': 'open green',
};

export const CORE_RADIUS = 1;
export const INNER_RADIUS = 3;
export const WALL_RADIUS = 4;
export const TOWN_REACH = 8;
/** Town centres stay at least this far apart, so rival towns have countryside between them. */
export const MIN_TOWN_SPACING = 12;
/** A story map's third clan, when the atlas gives only two starts, may sit a little closer. */
export const BASE_MAP_FALLBACK_SPACING = 10;
export const MAX_TOWN_SPACING = 16;
/** A clan's own hamlets spread out over the countryside closer than rival towns may sit. */
export const HAMLET_SPACING = 7;
/** How far a new hamlet may sit from the clan's nearest town. */
export const HAMLET_REACH = 11;
/** One town for every this many folk, up to MAX_TOWNS. */
export const FOLK_PER_TOWN = 22;
export const MAX_TOWNS = 4;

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
  // A wall or gate on a ringed town's wall line follows that town's plan, wherever a hamlet's plan overlaps it
  const ringTown = type === 'wall' || type === 'gatehouse' ? ringedTownAt(world, clanId, r, c, type === 'gatehouse') : null;
  const town = ringTown ?? governingTown(world, clanId, r, c);
  if (!town) return null;
  const ring = ringOf(town, r, c);
  if (ring > TOWN_REACH) return 'Too far from the town';
  const district = districtOf(ring);
  const tile = world.grid[r][c];
  const near = neighbours(world, r, c);
  const own = (t: TileData) => t.building?.clanId === clanId;
  const zone = zoneAt(town, r, c);
  if (zone) return blueprintProblem(world, town, zone, tile, type, clanId, near);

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
    const joins = near.some((t) => (own(t) && STREET.has(t.building!.type)) || (!t.building && !!t.ancientRoad)) || ring === 0;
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

/** Why a town's blueprint forbids this building on this reserved slot, or null when it fits. */
function blueprintProblem(
  world: WorldState, town: Settlement, zone: ZoneCode, tile: TileData, type: BuildingType, clanId: string, near: TileData[],
): string | null {
  const own = (t: TileData) => t.building?.clanId === clanId;
  if (type === 'bridge') return null;
  // Rock is worked where it stands, whatever the plan says round it
  if ((type === 'quarry' || type === 'mine') && tile.terrain === 'mountains') return null;
  if (type === 'longhouse') return tile.r === town.centerR && tile.c === town.centerC ? null : 'The clan seat stands on the Keep';
  // Overflow quarter: once every reserved housing plot is taken, homes may go up on open green inside the border
  const overflowHome = type === 'house' && zone === '.' && tile.ownerClanId === clanId &&
    !blueprintHousingLeft(world, town, clanId);
  if (!overflowHome && !ZONE_TYPES[zone].includes(type)) return `${BUILDINGS[type].label} has no slot here: this plot is reserved for ${ZONE_LABEL[zone]}`;
  if (overflowHome) {
    const fronts = near.some((t) => own(t) && STREET.has(t.building!.type));
    return fronts ? null : 'Town buildings must front a street';
  }
  // A reserved slot opens once the clan's land reaches it: inside the border or right on its edge
  if (BORDER_GATED.includes(zone) && tile.ownerClanId !== clanId && !near.some((t) => t.ownerClanId === clanId)) return `Reserved for ${ZONE_LABEL[zone]}: opens when the town's land reaches it`;
  if (type === 'road') {
    const joins = near.some((t) => (own(t) && STREET.has(t.building!.type)) || (!t.building && !!t.ancientRoad));
    return joins ? null : 'Roads must join the street network';
  }
  if (type === 'gatehouse') {
    // The gate closes the street where it crosses the wall line (or a road already laid over the ring)
    return isGateSite(world, town, tile, clanId) ? null : 'Gatehouses stand where a street crosses the wall ring';
  }
  if (type === 'watchtower' && zone === 'W' && RINGED_TEMPLATES.has(town.blueprint!.template)) {
    return 'The wall line is for walls and gates: towers stand off it';
  }
  if (zone === 'H' || zone === 'M') {
    const fronts = near.some((t) => own(t) && STREET.has(t.building!.type));
    return fronts ? null : 'Town buildings must front a street';
  }
  if (type === 'farm') {
    const fertile = tile.terrain === 'grassland' || tile.terrain === 'hills' || near.some((t) => t.terrain === 'river');
    return fertile ? null : 'Farms need open grassland or a riverbank';
  }
  if (type === 'lumber_camp') {
    const woods = tile.terrain === 'forest' || near.some((t) => t.terrain === 'forest');
    return woods ? null : 'Lumber camps go beside forest';
  }
  void world;
  return null;
}

/** Templates whose wall zone is one continuous ring round the town. */
export const RINGED_TEMPLATES = new Set(['ringed_citadel', 'twin_keep']);

/**
 * Where a blueprint town's gates belong: a street tile in the wall line (wall zone on two opposite sides), or a
 * wall-zone tile that already carries the clan's road. Until each holds a gatehouse the ring stays open.
 */
export function isGateSite(world: WorldState, town: Pick<Settlement, 'centerR' | 'centerC' | 'blueprint'>, tile: TileData, clanId: string): boolean {
  const zone = zoneAt(town, tile.r, tile.c);
  const w = (dr: number, dc: number) => zoneAt(town, tile.r + dr, tile.c + dc) === 'W';
  if (zone === 'R') return (w(-1, 0) && w(1, 0)) || (w(0, -1) && w(0, 1));
  if (zone === 'W') return tile.building?.type === 'road' && tile.building.clanId === clanId;
  void world;
  return false;
}

/** The clan's town whose blueprint rings it with walls and whose wall line (or, with `gates`, a gate in it) runs through this tile. */
export function ringedTownAt(world: WorldState, clanId: string, r: number, c: number, gates = false): Settlement | null {
  return Object.values(world.settlements).find((s) => s.clanId === clanId && !!s.blueprint &&
    RINGED_TEMPLATES.has(s.blueprint.template) && (zoneAt(s, r, c) === 'W' ||
      (gates && zoneAt(s, r, c) === 'R' && isGateSite(world, s, world.grid[r][c], clanId)))) ?? null;
}

/** Whether a tile lies in the wall line of a town (of the building's clan) whose blueprint rings it with walls. */
export function inRingedWallLine(world: WorldState, tile: TileData): boolean {
  const clanId = tile.building?.clanId ?? world.settlements[tile.settlementId ?? '']?.clanId;
  return !!clanId && !!ringedTownAt(world, clanId, tile.r, tile.c);
}

/** Gate sites of the town that don't have a gatehouse yet. */
export function openGateSites(world: WorldState, town: Settlement, clanId: string): TileData[] {
  const out: TileData[] = [];
  if (!town.blueprint) return out;
  for (let r = town.centerR - 6; r <= town.centerR + 6; r++) {
    for (let c = town.centerC - 6; c <= town.centerC + 6; c++) {
      const t = world.grid[r]?.[c];
      if (!t || t.building?.type === 'gatehouse' || !isGateSite(world, town, t, clanId)) continue;
      if (!TERRAIN_INFO[t.terrain].buildable || WATER.has(t.terrain) || t.terrain === 'mountains') continue;
      if (t.ownerClanId && t.ownerClanId !== clanId) continue;
      out.push(t);
    }
  }
  return out;
}

/** Whether the town still has an empty housing plot, on a street, inside or on the edge of the clan's land. */
export function blueprintHousingLeft(world: WorldState, town: Settlement, clanId: string): boolean {
  for (let r = town.centerR - 6; r <= town.centerR + 6; r++) {
    for (let c = town.centerC - 6; c <= town.centerC + 6; c++) {
      const t = world.grid[r]?.[c];
      if (!t || t.building || zoneAt(town, r, c) !== 'H' || !TERRAIN_INFO[t.terrain].buildable || WATER.has(t.terrain) || t.terrain === 'mountains') continue;
      const near = neighbours(world, r, c);
      const reachable = t.ownerClanId === clanId || (!t.ownerClanId && near.some((n) => n.ownerClanId === clanId));
      const fronts = near.some((n) => n.building?.clanId === clanId && STREET.has(n.building.type));
      if (reachable && fronts) return true;
    }
  }
  return false;
}

/** Tiles of the wall ring, in order round the square, that can carry wall. */
export function wallRingTiles(world: WorldState, s: Pick<Settlement, 'centerR' | 'centerC' | 'blueprint'>): TileData[] {
  const out: TileData[] = [];
  if (s.blueprint) {
    for (let r = s.centerR - 6; r <= s.centerR + 6; r++) {
      for (let c = s.centerC - 6; c <= s.centerC + 6; c++) {
        const t = world.grid[r]?.[c];
        if (t && zoneAt(s, r, c) === 'W' && TERRAIN_INFO[t.terrain].buildable && t.terrain !== 'mountains' && !WATER.has(t.terrain)) out.push(t);
      }
    }
    return out;
  }
  const R = WALL_RADIUS;
  for (let i = -R; i <= R; i++) out.push(world.grid[s.centerR - R]?.[s.centerC + i]);
  for (let i = -R + 1; i <= R; i++) out.push(world.grid[s.centerR + i]?.[s.centerC + R]);
  for (let i = R - 1; i >= -R; i--) out.push(world.grid[s.centerR + R]?.[s.centerC + i]);
  for (let i = R - 1; i > -R; i--) out.push(world.grid[s.centerR + i]?.[s.centerC - R]);
  return out.filter((t) => !!t && TERRAIN_INFO[t.terrain].buildable && t.terrain !== 'mountains' && !WATER.has(t.terrain));
}

/** Stand-ins a wall may replace on the ring line: fields, camps and towers left there from before the ring. */
export const RING_CLEARABLE = new Set<BuildingType>(['farm', 'watchtower', 'lumber_camp']);

/**
 * Tiles of a ringed town's wall line still open: no wall, gatehouse, or road waiting for its gatehouse, and not
 * on a rival's land. An empty tile, or a field, camp, tower or cottage in the line, is a gap the builders can close.
 */
export function wallGaps(world: WorldState, town: Settlement): TileData[] {
  if (town.blueprint && !RINGED_TEMPLATES.has(town.blueprint.template)) return [];
  return wallRingTiles(world, town).filter((t) => {
    if (t.ownerClanId && t.ownerClanId !== town.clanId) return false;
    const b = t.building;
    if (!b) return true;
    if (b.clanId !== town.clanId) return false;
    // A cottage on the line comes down once the clan has beds to spare (see canPlaceBuilding)
    return RING_CLEARABLE.has(b.type) || b.type === 'house';
  });
}

/**
 * The town's founding street plan: a paved plaza round the clan seat and the two main avenues running out
 * to the edge of the town reach (stopping at water, rock or another clan's land).
 */
export function foundingStreets(
  world: WorldState, s: Pick<Settlement, 'centerR' | 'centerC' | 'clanId' | 'blueprint'>, reach = 6,
): TileData[] {
  const out: TileData[] = [];
  if (s.blueprint) {
    // A blueprint town lays the street slots nearest its Keep, walking out along the reserved roads
    const seen = new Set<string>([`${s.centerR},${s.centerC}`]);
    let frontier = [world.grid[s.centerR][s.centerC]];
    const limit = Math.min(reach, 3);
    while (frontier.length) {
      const next: TileData[] = [];
      for (const f of frontier) {
        for (const [dr, dc] of N4) {
          const t = world.grid[f.r + dr]?.[f.c + dc];
          if (!t || seen.has(`${t.r},${t.c}`) || ringOf(s, t.r, t.c) > limit) continue;
          seen.add(`${t.r},${t.c}`);
          const z = zoneAt(s, t.r, t.c);
          if ((z !== 'R' && z !== 'K') || t.building || (t.ownerClanId && t.ownerClanId !== s.clanId) ||
            !TERRAIN_INFO[t.terrain].passable || WATER.has(t.terrain)) continue;
          // Only a street joins the network: a keep cell beside the hall is never paved, so it leads nowhere
          if (z !== 'R') continue;
          out.push(t);
          next.push(t);
        }
      }
      frontier = next;
    }
    return out;
  }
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
  // Sites of vanished clans do not count: their land is open to resettle
  return Object.values(world.settlements).every((s) => !world.clans[s.clanId]?.alive || Math.hypot(s.centerR - r, s.centerC - c) >= min);
}
