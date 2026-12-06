// Forest regrowth: logged forest leaves stumps that grow back, one stage a year, unless the tile is used.
//   1 Stumps -> 2 Saplings -> 3 Young sparse grove -> 4 Mature edge grove
// Stages 1-2 are open ground (grassland, farmable, buildable); from stage 3 the tile is forest again.
import { TERRAIN_INFO } from './constants';
import type { BuildingType, TileData, WorldState } from './types';

export type ForestStage = 1 | 2 | 3 | 4;

/** Seasons an untouched tile spends in each stage before it grows into the next. */
export const SEASONS_PER_STAGE = 4;

/** Timber recovered when a cottage or hut is built on stumps or standing trees. */
export const STUMP_TIMBER_BONUS = 4;
export const GROVE_TIMBER_BONUS = 8;

/** Buildings that clear the tile they stand on: the stumps go into timber and regrowth stops. */
const CLEARING_BUILDINGS: BuildingType[] = ['house', 'healer_hut'];

function hash(r: number, c: number): number {
  let h = (r * 73856093) ^ (c * 19349663);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * The stage a tile shows. Logged tiles carry their own stage; natural forest is a seeded
 * mix of young sparse groves (3) and mature edge groves (4) so forests are not one repeated block.
 */
export function forestStageOf(tile: Pick<TileData, 'r' | 'c' | 'terrain' | 'forestStage'>): ForestStage | null {
  if (tile.forestStage) return tile.forestStage;
  if (tile.terrain === 'forest') return hash(tile.r, tile.c) < 0.4 ? 3 : 4;
  return null;
}

/** A woodcutter finished felling this forest tile: it becomes open ground with stumps. */
export function markLogged(tile: TileData) {
  tile.forestStage = 1;
  tile.regrowthSeasons = 0;
  tile.regrowthHalted = false;
}

function untouched(tile: TileData): boolean {
  return !tile.building && !tile.clearingTask && !tile.regrowthHalted && !tile.disasterEffect;
}

/** Called once a season: untouched stump tiles grow on a stage every SEASONS_PER_STAGE seasons. */
export function stepForestRegrowth(world: WorldState): number {
  let grown = 0;
  for (const row of world.grid) {
    for (const tile of row) {
      const stage = tile.forestStage;
      if (!stage || stage >= 4 || !untouched(tile)) continue;
      tile.regrowthSeasons = (tile.regrowthSeasons ?? 0) + 1;
      if (tile.regrowthSeasons < SEASONS_PER_STAGE) continue;
      tile.regrowthSeasons = 0;
      const next = (stage + 1) as ForestStage;
      tile.forestStage = next;
      grown++;
      if (next === 3 && tile.terrain !== 'forest') {
        tile.terrain = 'forest';
        tile.elevation = TERRAIN_INFO.forest.elevation;
        tile.visualTileId = TERRAIN_INFO.forest.tileVariants[0];
        tile.resource = 'wood';
        tile.resourceAmount = 50;
      }
    }
  }
  return grown;
}

/**
 * A building goes up on this tile. Cottages and huts clear stumps or trees into a little timber and
 * turn the tile into plain ground for good; anything else just stops regrowth while it stands.
 * Returns the timber recovered.
 */
export function clearForBuilding(tile: TileData, type: BuildingType): number {
  const stage = forestStageOf(tile);
  if (!stage) return 0;
  if (!CLEARING_BUILDINGS.includes(type)) {
    if (tile.forestStage) tile.regrowthHalted = true;
    return 0;
  }
  tile.forestStage = undefined;
  tile.regrowthSeasons = undefined;
  tile.regrowthHalted = true;
  if (tile.terrain === 'forest') {
    tile.terrain = 'grassland';
    tile.elevation = TERRAIN_INFO.grassland.elevation;
    tile.visualTileId = TERRAIN_INFO.grassland.tileVariants[0];
  }
  return stage <= 2 ? STUMP_TIMBER_BONUS : GROVE_TIMBER_BONUS;
}

/** Roads cut through forest keep one or two mature edge trees standing beside them. */
export function roadFlankTrees(tile: Pick<TileData, 'r' | 'c' | 'terrain' | 'forestStage'>): ('edge_pine' | 'edge_oak')[] {
  const stage = forestStageOf(tile);
  if (!stage || stage < 3) return [];
  const h = hash(tile.r + 101, tile.c + 7);
  const first = h < 0.5 ? 'edge_pine' : 'edge_oak';
  if (stage === 3 || h > 0.7) return [first];
  return [first, first === 'edge_pine' ? 'edge_oak' : 'edge_pine'];
}
