// Story base maps: six hand-laid starting maps from the "Story Base Maps Atlas", each tied to a Story Seed.
// Each map is a 16x16 blueprint (ported from the atlas's gen functions) sampled onto the 22x22 world grid.
//
//   .  meadow        F  forest         M  mountain peak     W  water
//   R  road or ford  O  ore massif     X  ancient ruin      S  snowfield
//
// The blueprint is x = column, y = row. Clans start at the atlas's marked positions.
import type { StorySeedId, TileData } from './types';

export type BaseMapId = 'twin_fords' | 'iron_basin' | 'sunken_reach' | 'elderwood_pact' | 'frostborn_pass' | 'crossroads_ashes';
export type MapCode = '.' | 'F' | 'M' | 'W' | 'R' | 'O' | 'X' | 'S';

export interface BaseMapSpec {
  id: BaseMapId;
  name: string;
  story: StorySeedId;
  /** Clan starting positions on the 16x16 blueprint, as [x, y]. */
  clans: [number, number][];
  /** The ancient road surface left on the map. */
  roadTier: 'dirt' | 'cobble';
  /** Open water that is not a river: lake (boats only) unless listed as a channel. */
  waterAs: 'river' | 'lake';
  goal: string;
  /** The named landmark the realm must raise or reclaim. */
  landmark: string;
  gen: (x: number, y: number) => MapCode;
}

const BP = 16;

export const BASE_MAPS: Record<BaseMapId, BaseMapSpec> = {
  twin_fords: {
    id: 'twin_fords', name: 'The Twin Fords', story: 'red_ford_crowns', roadTier: 'dirt', waterAs: 'river',
    clans: [[3, 8], [12, 7]],
    goal: 'Bridge the Red River and join both crowns by road, then raise a capital to City.',
    landmark: 'the Red Ford bridges',
    gen: (x, y) => {
      if ((x === 5 && y === 10) || (x === 10 && y === 5)) return 'R';
      if (x + y >= 14 && x + y <= 16) return 'W';
      if ((x === 13 && y === 3) || (x === 11 && y === 4) || (x === 12 && y === 5)) return 'O';
      if (x >= 12 && y <= 4) return 'M';
      if ((x <= 2 && y <= 4) || (x >= 11 && y >= 11)) return 'F';
      if (Math.abs(x - 4) <= 1 && y === 9) return 'R';
      return '.';
    },
  },
  iron_basin: {
    id: 'iron_basin', name: 'The Iron Basin', story: 'iron_valley', roadTier: 'dirt', waterAs: 'lake',
    clans: [[2, 12], [13, 12], [8, 2]],
    goal: 'Open the central Motherlode, link all three valleys by road and reach the Industrial era.',
    landmark: 'the Motherlode mine',
    gen: (x, y) => {
      const d = Math.hypot(x - 7.5, y - 7.5);
      if (d < 1.8) return 'O';
      if ((x === 8 && y <= 3) || (y === 12 && (x <= 3 || x >= 12))) return 'R';
      if (d > 6.7) return 'M';
      if (d > 4.2 && d < 5.3 && (x + y) % 3 === 0) return 'F';
      return '.';
    },
  },
  sunken_reach: {
    id: 'sunken_reach', name: 'The Sunken Reach', story: 'floodplain_saga', roadTier: 'dirt', waterAs: 'lake',
    clans: [[3, 3], [12, 12], [3, 12]],
    goal: 'Bridge the drowned channels to the central isle and reclaim its sunken ruin.',
    landmark: 'the Sunken Ruin',
    gen: (x, y) => {
      if (Math.abs(x - 7.5) < 2 && Math.abs(y - 7.5) < 2) return x === 7 && y === 7 ? 'X' : '.';
      const corner = (x <= 4 || x >= 11) && (y <= 4 || y >= 11);
      if (corner) {
        if (x === 13 && y === 2) return 'O';
        if (x === 1 && y === 1) return 'F';
        return '.';
      }
      return 'W';
    },
  },
  elderwood_pact: {
    id: 'elderwood_pact', name: 'The Elderwood Pact', story: 'wolf_timberlands', roadTier: 'dirt', waterAs: 'lake',
    clans: [[2, 8], [13, 8]],
    goal: 'Keep the forest road through the Elderwood open and restore the heart-shrine ruin.',
    landmark: 'the Elderwood shrine',
    gen: (x, y) => {
      if (x === 7 && y === 7) return 'X';
      if (x === 7 && y === 2) return 'O';
      if (y <= 1) return 'M';
      if (y === 7 && x >= 4 && x <= 11) return 'R';
      if (x >= 5 && x <= 10 && y !== 7) return 'F';
      return '.';
    },
  },
  frostborn_pass: {
    id: 'frostborn_pass', name: 'The Frostborn Pass', story: 'long_winter', roadTier: 'dirt', waterAs: 'lake',
    clans: [[7, 2], [7, 12]],
    goal: 'Hold the mountain pass open with a road between the snowfields and the southern vale.',
    landmark: 'the pass road',
    gen: (x, y) => {
      if (y === 6) return x >= 7 && x <= 8 ? 'R' : 'M';
      if (y < 6) {
        if (x <= 1 || x >= 14) return 'M';
        if (x === 3 && y === 3) return 'O';
        return 'S';
      }
      if (y >= 10 && x >= 11) return 'W';
      if (x <= 2 && y >= 9) return 'F';
      return '.';
    },
  },
  crossroads_ashes: {
    id: 'crossroads_ashes', name: 'Crossroads of Ashes', story: 'frontier_pioneers', roadTier: 'cobble', waterAs: 'lake',
    clans: [[2, 2], [13, 2], [8, 13]],
    goal: 'Rebuild the burned crossroads: every clan joined to the ashen centre by road.',
    landmark: 'the Ashen Crossroads',
    gen: (x, y) => {
      if (Math.abs(x - 7.5) < 1.8 && Math.abs(y - 7.5) < 1.8) return 'X';
      if ((x === 1 && y === 13) || (x === 14 && y === 13)) return 'O';
      if (x === 7 || y === 7) return 'R';
      if ((x <= 2 && y >= 12) || (x >= 13 && y >= 12)) return 'M';
      if ((x + y) % 5 === 0 && Math.abs(x - 7) > 3) return 'F';
      return '.';
    },
  },
};

export function baseMapForStory(story: StorySeedId): BaseMapSpec | null {
  return Object.values(BASE_MAPS).find((m) => m.story === story) ?? null;
}

/** The blueprint cell a grid tile samples. */
export function blueprintCell(r: number, c: number, gridSize: number): [number, number] {
  return [Math.min(BP - 1, Math.floor((c * BP) / gridSize)), Math.min(BP - 1, Math.floor((r * BP) / gridSize))];
}

/** A blueprint position on the world grid (cell centre). */
export function toGrid(x: number, y: number, gridSize: number): { r: number; c: number } {
  const k = gridSize / BP;
  return { r: Math.round((y + 0.5) * k - 0.5), c: Math.round((x + 0.5) * k - 0.5) };
}

/** Connected groups of ore cells (8-way), so each lode becomes one massif. */
export function oreLodes(spec: BaseMapSpec): [number, number][][] {
  const seen = new Set<string>();
  const lodes: [number, number][][] = [];
  for (let y = 0; y < BP; y++) {
    for (let x = 0; x < BP; x++) {
      if (spec.gen(x, y) !== 'O' || seen.has(`${x},${y}`)) continue;
      const lode: [number, number][] = [];
      const stack: [number, number][] = [[x, y]];
      seen.add(`${x},${y}`);
      while (stack.length) {
        const [cx, cy] = stack.pop()!;
        lode.push([cx, cy]);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx, ny = cy + dy;
            if (nx < 0 || ny < 0 || nx >= BP || ny >= BP || seen.has(`${nx},${ny}`) || spec.gen(nx, ny) !== 'O') continue;
            seen.add(`${nx},${ny}`);
            stack.push([nx, ny]);
          }
        }
      }
      lodes.push(lode);
    }
  }
  return lodes;
}

/** The drowned channels of the Sunken Reach: the diagonals linking each corner isle to the centre. */
export function isChannel(spec: BaseMapSpec, x: number, y: number): boolean {
  return spec.id === 'sunken_reach' && (Math.abs(x - y) <= 1 || Math.abs(x + y - (BP - 1)) <= 1);
}

/** Tiles carrying the ancient road in a finished world. */
export function ancientRoadTiles(grid: TileData[][]): TileData[] {
  return grid.flat().filter((t) => t.ancientRoad);
}
