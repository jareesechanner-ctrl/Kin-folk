// Town blueprints: on founding, each town takes one of six architectural templates from the Town Layout Pool and
// stamps it round its Keep as reserved zones, not as buildings.
//
//   K keep / civic   H housing   M market, forge, docks   F farm / pasture   W wall / tower   R road   V water
//   .  open green (gardens, lumber, quarries)
//
// Builders only raise a building on a slot reserved for it, and only on a slot inside the clan's own land, so a
// young clan fills its inner core first; outer farms and the wall ring open up as the town's borders grow.
// Each template is ported from the pool's 12x12 gen functions, with the Keep at (5, 5). It is turned to whichever
// of four facings fits the ground best (a Riverfront Quay faces its water), and every road is joined to the Keep
// by a short lane so the streets form one network.
import { SeededRNG } from './rng';
import type { BuildingType, Clan, Settlement, TileData, WorldState } from './types';

export type TemplateId = 'ringed_citadel' | 'crossroads_market' | 'riverfront_quay' | 'twin_keep' | 'arcane_enclave' | 'pastoral_steadings';
export type ZoneCode = 'K' | 'H' | 'M' | 'F' | 'W' | 'R' | 'V' | '.';

export interface TownBlueprint { template: TemplateId; rot: 0 | 1 | 2 | 3 }

const SIZE = 12;
const KEEP = 5;

export const TEMPLATES: Record<TemplateId, { name: string; tag: string; gen: (x: number, y: number) => ZoneCode }> = {
  ringed_citadel: {
    name: 'Ringed Citadel', tag: 'Defensive',
    gen: (x, y) => {
      const dx = Math.abs(x - 5.5), dy = Math.abs(y - 5.5);
      if (dx < 1 && dy < 1) return 'K';
      if (x === 5 || y === 5) return dx > 4 || dy > 4 ? 'F' : 'R';
      if ((dx === 3.5 && dy <= 3.5) || (dy === 3.5 && dx <= 3.5)) return 'W';
      if (dx <= 2.5 && dy <= 2.5) return (x + y) % 2 === 0 ? 'H' : 'M';
      if (dx >= 4.5 || dy >= 4.5) return 'F';
      return '.';
    },
  },
  crossroads_market: {
    name: 'Crossroads Market', tag: 'Mercantile',
    gen: (x, y) => {
      if (Math.abs(x - 5.5) < 1.2 && Math.abs(y - 5.5) < 1.2) return x === 5 && y === 5 ? 'K' : 'M';
      if (x === 5 || x === 6 || y === 5 || y === 6) return 'R';
      if ((x === 1 || x === 10) && (y === 1 || y === 10)) return 'W';
      if (x >= 2 && x <= 9 && y >= 2 && y <= 9 && (x + y) % 2 === 0) return 'H';
      if (x === 0 || x === 11) return 'F';
      return '.';
    },
  },
  riverfront_quay: {
    name: 'Riverfront Quay', tag: 'Seafaring',
    gen: (x, y) => {
      if (y >= 9) return 'V';
      if (y === 8) return x % 3 === 0 ? 'M' : 'R';
      if (y === 7) return 'R';
      if (y === 5 && x === 5) return 'K';
      if (y >= 4 && y <= 6 && x >= 2 && x <= 9 && x % 2 === 0) return 'H';
      if (y <= 2 && x >= 1 && x <= 10 && x % 2 === 1) return 'F';
      if (y === 3 && (x === 1 || x === 10)) return 'W';
      return '.';
    },
  },
  twin_keep: {
    name: 'Twin-Keep Garrison', tag: 'Militarist',
    gen: (x, y) => {
      if (x === 5 && y === 5) return 'K';
      if (x === 5 && y >= 2 && y <= 9) return 'R';
      if (y === 5 && x >= 2 && x <= 9) return 'R';
      if ((x === 2 || x === 9 || y === 2 || y === 9) && x >= 2 && x <= 9 && y >= 2 && y <= 9) return 'W';
      if (x >= 3 && x <= 8 && y >= 3 && y <= 8) return y <= 4 ? 'M' : y >= 7 ? 'F' : 'H';
      return '.';
    },
  },
  arcane_enclave: {
    name: 'Arcane Enclave', tag: 'Scholarly',
    gen: (x, y) => {
      const dx = Math.abs(x - 5.5), dy = Math.abs(y - 5.5);
      if (dx < 1 && dy < 1) return 'K';
      if (dx === dy && dx <= 4.5) return 'R';
      if ((dx === 4.5 && dy === 0.5) || (dy === 4.5 && dx === 0.5)) return 'W';
      if (dx <= 2.5 && dy <= 2.5 && (x + y) % 2 === 1) return 'M';
      if (dx <= 4 && dy <= 4 && (x % 3 === 0 || y % 3 === 0)) return 'H';
      if (x === 0 || y === 11) return 'F';
      return '.';
    },
  },
  pastoral_steadings: {
    name: 'Pastoral Steadings', tag: 'Agrarian',
    gen: (x, y) => {
      if (x === 5 && y === 5) return 'K';
      if (x === y || (y === 5 && x >= 2 && x <= 9)) return 'R';
      if ((x <= 3 && y <= 3) || (x >= 8 && y >= 8) || (x <= 3 && y >= 8)) return (x + y) % 2 === 0 ? 'F' : 'H';
      if (x >= 8 && y <= 3) return x === 9 && y === 2 ? 'M' : 'F';
      return '.';
    },
  },
};

/** What each reserved zone may carry. */
export const ZONE_TYPES: Record<ZoneCode, BuildingType[]> = {
  K: ['longhouse', 'temple', 'monument', 'road'],
  H: ['house', 'tavern', 'healer_hut', 'schoolhouse', 'scriptorium', 'temple', 'hospital', 'research_lab'],
  M: ['market', 'smithy', 'workshop', 'granary', 'barracks', 'docks', 'steel_mill', 'alchemist', 'tavern',
    'schoolhouse', 'scriptorium', 'hospital', 'research_lab'],
  F: ['farm', 'lumber_camp', 'quarry', 'mine', 'granary', 'watchtower', 'monument'],
  '.': ['farm', 'lumber_camp', 'quarry', 'mine', 'monument', 'temple', 'watchtower', 'granary', 'docks', 'bridge'],
  W: ['wall', 'gatehouse', 'watchtower'],
  R: ['road', 'bridge', 'gatehouse'],
  V: ['docks', 'bridge'],
};

/** Zones that only open once the clan's own border covers the slot. */
export const BORDER_GATED: ZoneCode[] = ['K', 'H', 'M', 'W'];

/** The zone a building type mainly belongs to, for picking its best slot. */
export function homeZone(type: BuildingType): ZoneCode | null {
  if (type === 'house') return 'H';
  if (['market', 'smithy', 'workshop', 'barracks', 'steel_mill', 'alchemist', 'docks'].includes(type)) return 'M';
  if (type === 'farm' || type === 'lumber_camp') return 'F';
  if (type === 'wall' || type === 'gatehouse' || type === 'watchtower') return 'W';
  if (type === 'road') return 'R';
  if (type === 'longhouse') return 'K';
  return null;
}

// Rotate an offset from the Keep by quarter turns
function rotate(dx: number, dy: number, rot: number): [number, number] {
  let x = dx, y = dy;
  for (let i = 0; i < rot; i++) [x, y] = [-y, x];
  return [x, y];
}

const cache = new Map<string, ZoneCode[][]>();

/** The template's 12x12 zones with every road joined to the Keep (in template space, before rotation). */
export function templateZones(id: TemplateId): ZoneCode[][] {
  const hit = cache.get(id);
  if (hit) return hit;
  const z: ZoneCode[][] = Array.from({ length: SIZE }, (_, y) => Array.from({ length: SIZE }, (_, x) => TEMPLATES[id].gen(x, y)));
  // Join each road fragment to the Keep's network along the cheapest lane through open ground
  const street = (x: number, y: number) => z[y][x] === 'R' || z[y][x] === 'K';
  for (let guard = 0; guard < 40; guard++) {
    const seen = new Int8Array(SIZE * SIZE);
    const flood = [[KEEP, KEEP]];
    seen[KEEP * SIZE + KEEP] = 1;
    while (flood.length) {
      const [x, y] = flood.pop()!;
      for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + ax, ny = y + ay;
        if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE || seen[ny * SIZE + nx] || !street(nx, ny)) continue;
        seen[ny * SIZE + nx] = 1;
        flood.push([nx, ny]);
      }
    }
    const loose: [number, number][] = [];
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (z[y][x] === 'R' && !seen[y * SIZE + x]) loose.push([x, y]);
    if (!loose.length) break;
    // Dijkstra from the joined network to the nearest loose road tile
    const cost = (x: number, y: number) => ({ '.': 1, F: 1.2, H: 2.5, M: 2.5, R: 0, K: 0, W: 9, V: Infinity }[z[y][x]]);
    const dist = new Float64Array(SIZE * SIZE).fill(Infinity);
    const prev = new Int32Array(SIZE * SIZE).fill(-1);
    const open: number[] = [];
    for (let i = 0; i < SIZE * SIZE; i++) if (seen[i]) { dist[i] = 0; open.push(i); }
    const done = new Uint8Array(SIZE * SIZE);
    let hitIdx = -1;
    while (open.length) {
      open.sort((a, b) => dist[a] - dist[b]);
      const u = open.shift()!;
      if (done[u]) continue;
      done[u] = 1;
      const ux = u % SIZE, uy = Math.floor(u / SIZE);
      if (z[uy][ux] === 'R' && !seen[u]) { hitIdx = u; break; }
      for (const [ax, ay] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = ux + ax, ny = uy + ay;
        if (nx < 0 || ny < 0 || nx >= SIZE || ny >= SIZE) continue;
        const v = ny * SIZE + nx;
        const d = dist[u] + cost(nx, ny);
        if (d < dist[v]) { dist[v] = d; prev[v] = u; open.push(v); }
      }
    }
    if (hitIdx < 0) break;
    for (let v = prev[hitIdx]; v >= 0 && !seen[v]; v = prev[v]) {
      const vx = v % SIZE, vy = Math.floor(v / SIZE);
      if (z[vy][vx] !== 'K') z[vy][vx] = 'R';
    }
  }
  cache.set(id, z);
  return z;
}

/** The reserved zone under a world tile for this town, or null outside its blueprint. */
export function zoneAt(s: Pick<Settlement, 'centerR' | 'centerC' | 'blueprint'>, r: number, c: number): ZoneCode | null {
  if (!s.blueprint) return null;
  // World offset back into template space: undo the rotation
  const [dx, dy] = rotate(c - s.centerC, r - s.centerR, (4 - s.blueprint.rot) % 4);
  const x = dx + KEEP, y = dy + KEEP;
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE) return null;
  return templateZones(s.blueprint.template)[y][x];
}

/** Every reserved slot of a town on the world grid. */
export function blueprintSlots(world: WorldState, s: Settlement): { tile: TileData; zone: ZoneCode }[] {
  const out: { tile: TileData; zone: ZoneCode }[] = [];
  if (!s.blueprint) return out;
  for (let r = s.centerR - 6; r <= s.centerR + 6; r++) {
    for (let c = s.centerC - 6; c <= s.centerC + 6; c++) {
      const tile = world.grid[r]?.[c];
      const zone = tile ? zoneAt(s, r, c) : null;
      if (tile && zone) out.push({ tile, zone });
    }
  }
  return out;
}

const WET = new Set(['river', 'lake', 'coast']);

/** How well a template, turned to `rot`, fits the ground round a town site. */
export function blueprintFit(world: WorldState, r0: number, c0: number, template: TemplateId, rot: 0 | 1 | 2 | 3): number {
  let fit = 0;
  const z = templateZones(template);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const [dx, dy] = rotate(x - KEEP, y - KEEP, rot);
      const t = world.grid[r0 + dy]?.[c0 + dx];
      const code = z[y][x];
      if (!t) { if (code !== '.') fit -= 0.5; continue; }
      const wet = WET.has(t.terrain);
      if (code === 'V') fit += wet ? 3 : -1.5;
      else if (code === '.') continue;
      else if (wet || t.terrain === 'mountains') fit -= 1;
      else if (code === 'F' && t.terrain === 'grassland') fit += 1;
      else fit += 0.6;
    }
  }
  return fit;
}

/** Archetype weight of each template for a clan. */
export function templateWeights(clan: Pick<Clan, 'temperament' | 'culture'>): Record<TemplateId, number> {
  const t = clan.temperament, way = clan.culture.wayOfLife, val = clan.culture.values;
  return {
    ringed_citadel: 1 + (val === 'Honour' ? 1 : 0) + Math.max(0, 50 - t.openness) / 40,
    crossroads_market: 1 + (way === 'Traders' ? 2 : 0) + (val === 'Wealth' ? 1 : 0) + Math.max(0, t.openness - 50) / 30,
    riverfront_quay: 0.6 + (way === 'Seafarers' ? 2.5 : 0) + (way === 'Traders' ? 0.6 : 0),
    twin_keep: 0.8 + (clan.culture.government === 'Warlord' ? 1.5 : 0) + Math.max(0, t.aggression - 50) / 25,
    arcane_enclave: 0.6 + (val === 'Knowledge' ? 2 : 0) + (val === 'Faith' ? 0.6 : 0),
    pastoral_steadings: 1 + (way === 'Farmers' || way === 'Herders' ? 2 : 0) + (val === 'Family' ? 0.8 : 0),
  };
}

/** Pick a town's template, weighted by the clan's archetype and by how the ground fits (best facing each). */
export function chooseBlueprint(world: WorldState, clan: Clan, r0: number, c0: number, rng: SeededRNG): TownBlueprint {
  const weights = templateWeights(clan);
  const options: { bp: TownBlueprint; w: number }[] = [];
  for (const template of Object.keys(TEMPLATES) as TemplateId[]) {
    let best: { rot: 0 | 1 | 2 | 3; fit: number } = { rot: 0, fit: -Infinity };
    for (const rot of [0, 1, 2, 3] as const) {
      const fit = blueprintFit(world, r0, c0, template, rot);
      if (fit > best.fit) best = { rot, fit };
    }
    // Fit 0..~60 maps to a 0.2..2.2 multiplier; a quay with no water nearby is never chosen
    const fitMult = Math.max(0.05, 0.2 + best.fit / 30);
    options.push({ bp: { template, rot: best.rot }, w: weights[template] * fitMult });
  }
  const total = options.reduce((a, o) => a + o.w, 0);
  let roll = rng.next() * total;
  for (const o of options) {
    roll -= o.w;
    if (roll <= 0) return o.bp;
  }
  return options[0].bp;
}
