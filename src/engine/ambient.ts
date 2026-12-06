// Ambient life on the map: wildlife in forests, herds beside farms, carts on roads and ships on open water.
// Purely visual and deterministic: everything comes from the tile layout, a per-tile hash and the clock,
// so nothing here touches the simulation or the save.
import { forestStageOf } from '../sim/forest';
import type { Season, TileData } from '../sim/types';

export type WildKind = 'stag' | 'boar' | 'wolf' | 'bear';
export type HerdKind = 'sheep' | 'cow';
export type VehicleKind = 'handcart' | 'oxwagon';

export function ambientHash(r: number, c: number, salt: number): number {
  let h = (r * 73856093) ^ (c * 19349663) ^ (salt * 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

type Grid = Pick<TileData, 'r' | 'c' | 'terrain' | 'forestStage' | 'building'>[][];

/** One wild animal on about one forest tile in seven; bears sleep through winter, wolves roam the high ground. */
export function wildAnimalFor(tile: Grid[number][number], season: Season): WildKind | null {
  if (tile.building) return null;
  const { r, c } = tile;
  const forest = (forestStageOf(tile) ?? 0) >= 3;
  if (!forest) {
    if ((tile.terrain === 'hills' || tile.terrain === 'mountains') && ambientHash(r, c, 7) < 0.04) return 'wolf';
    return null;
  }
  if (ambientHash(r, c, 1) >= 0.14) return null;
  const k = ambientHash(r, c, 2);
  if (k < 0.35) return 'stag';
  if (k < 0.65) return 'boar';
  if (k < 0.85 || season === 'Winter') return 'wolf';
  return 'bear';
}

/** Sheep or a cow grazing open grass beside a finished farm. */
export function herdFor(tile: Grid[number][number], grid: Grid): HerdKind | null {
  if (tile.building || (tile.terrain !== 'grassland' && tile.terrain !== 'hills')) return null;
  const nearFarm = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]].some(([dr, dc]) => {
    const b = grid[tile.r + dr]?.[tile.c + dc]?.building;
    return b?.type === 'farm' && b.stage === 'complete';
  });
  if (!nearFarm || ambientHash(tile.r, tile.c, 3) >= 0.55) return null;
  return ambientHash(tile.r, tile.c, 4) < 0.6 ? 'sheep' : 'cow';
}

/** A longship sailing on about one open-water tile in twenty (lakes and rivers; the coast is beach). */
export function shipFor(tile: Grid[number][number]): boolean {
  if (tile.building) return false;
  if (tile.terrain !== 'lake' && tile.terrain !== 'river') return false;
  return ambientHash(tile.r, tile.c, 5) < 0.05;
}

/**
 * Wander inside a tile: walk across, stop to graze, walk back, graze again. Returns grid offsets from the
 * tile centre, the axis of travel and whether the animal is moving.
 */
export function wander(r: number, c: number, t: number, period = 14, reach = 0.28) {
  const p = ((((t / period + ambientHash(r, c, 6)) % 1) + 1) % 1) || 0;
  const alongC = ambientHash(r, c, 8) < 0.5;
  let u: number;
  let moving = true;
  let dir = 1;
  if (p < 0.35) u = -reach + (p / 0.35) * 2 * reach;
  else if (p < 0.5) { u = reach; moving = false; }
  else if (p < 0.85) { u = reach - ((p - 0.5) / 0.35) * 2 * reach; dir = -1; }
  else { u = -reach; moving = false; dir = -1; }
  return { dr: alongC ? 0 : u, dc: alongC ? u : 0, alongC, moving, dir };
}

/**
 * Road network walks: for each connected group of finished roads and bridges, a depth-first tour that steps
 * from tile to neighbouring tile and returns to its start, so a cart can loop it without jumping.
 */
export function roadTours(grid: Grid): { r: number; c: number }[][] {
  const isRoad = (r: number, c: number) => {
    const b = grid[r]?.[c]?.building;
    return !!b && (b.type === 'road' || b.type === 'bridge') && b.stage === 'complete';
  };
  const seen = new Set<string>();
  const tours: { r: number; c: number }[][] = [];
  for (const row of grid) {
    for (const t of row) {
      if (!isRoad(t.r, t.c) || seen.has(`${t.r},${t.c}`)) continue;
      const tour: { r: number; c: number }[] = [];
      const stack: { r: number; c: number; next: number }[] = [{ r: t.r, c: t.c, next: 0 }];
      seen.add(`${t.r},${t.c}`);
      tour.push({ r: t.r, c: t.c });
      const steps = [[-1, 0], [0, 1], [1, 0], [0, -1]];
      while (stack.length) {
        const top = stack[stack.length - 1];
        if (top.next < steps.length) {
          const [dr, dc] = steps[top.next++];
          const nr = top.r + dr, nc = top.c + dc;
          if (isRoad(nr, nc) && !seen.has(`${nr},${nc}`)) {
            seen.add(`${nr},${nc}`);
            stack.push({ r: nr, c: nc, next: 0 });
            tour.push({ r: nr, c: nc });
          }
        } else {
          stack.pop();
          const back = stack[stack.length - 1];
          if (back) tour.push({ r: back.r, c: back.c });
        }
      }
      if (tour.length >= 3) tours.push(tour);
    }
  }
  return tours;
}

export interface Vehicle { kind: VehicleKind; fr: number; fc: number; dr: number; dc: number; tileR: number; tileC: number }

/** Carts spaced along each road tour; hand carts and ox wagons alternate, wagons a little slower. */
export function vehiclesOnRoads(tours: { r: number; c: number }[][], t: number): Vehicle[] {
  const out: Vehicle[] = [];
  tours.forEach((tour, ti) => {
    const len = tour.length - 1;
    if (len < 2) return;
    const count = Math.min(4, Math.ceil(len / 10));
    for (let k = 0; k < count; k++) {
      const kind: VehicleKind = (k + ti) % 2 ? 'oxwagon' : 'handcart';
      const speed = kind === 'oxwagon' ? 0.32 : 0.45;
      // Wrap into [0, len) even for a negative clock (the first animation frame can start just before zero)
      const s = ((((t * speed + (k * len) / count + ti * 1.7) % len) + len) % len) || 0;
      const i = Math.floor(s);
      const f = s - i;
      const a = tour[i], b = tour[i + 1];
      const fr = a.r + (b.r - a.r) * f, fc = a.c + (b.c - a.c) * f;
      out.push({ kind, fr, fc, dr: b.r - a.r, dc: b.c - a.c, tileR: Math.round(fr), tileC: Math.round(fc) });
    }
  });
  return out;
}
