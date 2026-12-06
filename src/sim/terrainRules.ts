// Highland rules. Mountains stay impassable except at passes: a mountain tile with open, dry land on two
// opposite sides (a saddle between ranges). Rocky hills are hills carrying stone, iron or gold.
// Quarries and mines may only go on mountains or rocky hills, and never in a town centre.
import type { TileData, WorldState } from './types';

type Grid = Pick<TileData, 'terrain'>[][];

const OPEN = (t: Pick<TileData, 'terrain'> | undefined) =>
  !!t && t.terrain !== 'mountains' && t.terrain !== 'lake' && t.terrain !== 'coast' && t.terrain !== 'river';

/** A mountain saddle: open land on both sides along a row or a column. World generation picks a few as passes. */
export function isPassCandidate(grid: Grid, r: number, c: number): boolean {
  if (grid[r]?.[c]?.terrain !== 'mountains') return false;
  return (OPEN(grid[r - 1]?.[c]) && OPEN(grid[r + 1]?.[c])) || (OPEN(grid[r]?.[c - 1]) && OPEN(grid[r]?.[c + 1]));
}

/** Walkers can cross a mountain tile only where world generation opened a pass. */
export function isMountainPass(tile: Pick<TileData, 'terrain' | 'mountainPass'> | undefined): boolean {
  return tile?.terrain === 'mountains' && !!tile.mountainPass;
}

/** Open up to `count` passes, spread at least six tiles apart. Returns the tiles chosen. */
export function openMountainPasses(grid: TileData[][], pick: (n: number) => number, count = 2): TileData[] {
  const candidates = grid.flat().filter((t) => isPassCandidate(grid, t.r, t.c));
  const chosen: TileData[] = [];
  while (candidates.length && chosen.length < count) {
    const t = candidates.splice(pick(candidates.length), 1)[0];
    if (chosen.every((o) => Math.abs(o.r - t.r) + Math.abs(o.c - t.c) >= 6)) {
      t.mountainPass = true;
      chosen.push(t);
    }
  }
  return chosen;
}

export const MOUNTAIN_PASS_COST = 5;

export function isRockyHills(tile: Pick<TileData, 'terrain' | 'resource'>): boolean {
  return tile.terrain === 'hills' && (tile.resource === 'stone' || tile.resource === 'iron' || tile.resource === 'gold');
}

/** Tiles this close to a settlement's centre are its town centre. */
export const TOWN_CENTRE_RADIUS = 1.5;

/** Why a quarry or mine cannot go here, or null when it can. Quarries & mines are carved into mountain massifs only. */
export function extractionSiteProblem(world: WorldState, r: number, c: number): string | null {
  const tile = world.grid[r]?.[c];
  if (!tile) return 'Out of bounds';
  if (tile.terrain !== 'mountains') return 'Quarries and mines can only be carved into mountains';
  if (!tile.mountainPass) {
    // Workers must be able to stand beside the mountain face: edge of the massif, not buried inside
    const face = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dr, dc]) => {
      const t = world.grid[r + dr]?.[c + dc];
      return OPEN(t) || isMountainPass(t);
    });
    if (!face) return 'Mines need an accessible mountain face beside open land';
  }
  const inTown = Object.values(world.settlements)
    .some((s) => Math.hypot(s.centerR - r, s.centerC - c) <= TOWN_CENTRE_RADIUS);
  return inTown ? 'Quarries and mines cannot go inside a town centre' : null;
}

export function carveMountainVariant(tile: TileData, type: 'quarry' | 'mine') {
  if (tile.terrain === 'mountains') {
    tile.carvedVariant = type;
  }
}
