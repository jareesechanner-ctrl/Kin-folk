// The Realm Grand Goal: one shared aim for every story map, and the Realm Completion % in the top bar.
//
//   Roads     share of capital pairs joined by a continuous way (roads, bridges, gates, the old roads, fords)
//   Eras      mean era of the living clans, out of 4
//   Landmark  half the map's own landmark, half the share of capitals raised to City
//
// Clans work toward it themselves: from the Village stage on, each lays a trunk road toward its nearest
// unjoined neighbour, a tile or two a season, bridging rivers on the way. When the cheapest line runs
// through another clan's land, the road stops and a land dispute is raised instead (see landDisputes.ts).
import { BASE_MAPS } from './baseMaps';
import { canAffordBuilding, placeBuilding } from './buildings';
import { TERRAIN_INFO } from './constants';
import { relationKey } from './diplomacy';
import { zoneAt } from './townBlueprints';
import { eraOf } from './eras';
import { SeededRNG } from './rng';
import type { Clan, Settlement, TileData, WorldState } from './types';

export interface RealmGoal { title: string; goal: string; landmark: string }

export interface RealmProgress {
  roads: number;
  eras: number;
  landmark: number;
  cities: number;
  /** 0..100 */
  total: number;
  joinedPairs: number;
  pairs: number;
}

export function realmGoalFor(world: WorldState): RealmGoal {
  const spec = world.baseMap ? BASE_MAPS[world.baseMap] : null;
  if (spec) return { title: spec.name, goal: spec.goal, landmark: spec.landmark };
  return {
    title: 'The Realm',
    goal: 'Join every capital by road, carry the clans to the High & Arcane era and raise a great monument.',
    landmark: 'a great monument',
  };
}

export function capitals(world: WorldState): Settlement[] {
  const out: Settlement[] = [];
  for (const clan of Object.values(world.clans)) {
    if (!clan.alive) continue;
    const towns = Object.values(world.settlements).filter((s) => s.clanId === clan.id);
    const seat = towns.find((s) => s.isCapital) ?? towns[0];
    if (seat) out.push(seat);
  }
  return out;
}

/** A tile a cart can follow: finished roads, bridges, gates and clan seats, the old roads and stone fords. */
export function isWay(t: TileData | undefined): boolean {
  if (!t) return false;
  const b = t.building;
  if (b && b.stage === 'complete' && !b.breached && ['road', 'bridge', 'gatehouse', 'longhouse'].includes(b.type)) return true;
  if (!b && t.ancientRoad) return true;
  return t.terrain === 'river' && t.visualTileId === 'c07_river_ford_stone' && !b;
}

/** Component id of every way tile (4-connected), -1 elsewhere. */
export function wayComponents(world: WorldState): Int32Array {
  const n = world.gridSize;
  const comp = new Int32Array(n * n).fill(-1);
  let id = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (comp[r * n + c] >= 0 || !isWay(world.grid[r][c])) continue;
      const stack = [[r, c]];
      comp[r * n + c] = id;
      while (stack.length) {
        const [cr, cc] = stack.pop()!;
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
          const nr = cr + dr, nc = cc + dc;
          if (nr < 0 || nc < 0 || nr >= n || nc >= n || comp[nr * n + nc] >= 0 || !isWay(world.grid[nr][nc])) continue;
          comp[nr * n + nc] = id;
          stack.push([nr, nc]);
        }
      }
      id++;
    }
  }
  return comp;
}

/** Way components touching a town's centre (the centre or a tile beside it, so a fallen seat still counts). */
function seatComps(world: WorldState, s: Settlement, comp: Int32Array): Set<number> {
  const n = world.gridSize, out = new Set<number>();
  for (const [dr, dc] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const r = s.centerR + dr, c = s.centerC + dc;
    if (r < 0 || c < 0 || r >= n || c >= n) continue;
    if (comp[r * n + c] >= 0) out.add(comp[r * n + c]);
  }
  return out;
}

export function capitalsJoined(world: WorldState, a: Settlement, b: Settlement, comp = wayComponents(world)): boolean {
  const sa = seatComps(world, a, comp);
  for (const x of seatComps(world, b, comp)) if (sa.has(x)) return true;
  return false;
}

/**
 * Every founding seat, living or fallen: the realm's roads are judged against all the clans that ever held a
 * capital, so a clan dying out never brings the goal closer.
 */
export function realmSeats(world: WorldState): Settlement[] {
  const out: Settlement[] = [];
  for (const clan of Object.values(world.clans)) {
    const towns = Object.values(world.settlements).filter((s) => s.clanId === clan.id);
    const seat = towns.find((s) => s.isCapital) ?? towns[0];
    if (seat) out.push(seat);
  }
  return out;
}

function landmarkDone(world: WorldState): number {
  const grid = world.grid.flat();
  switch (world.baseMap) {
    case 'twin_fords': {
      const bridges = grid.filter((t) => t.building?.type === 'bridge' && t.building.stage === 'complete').length;
      return Math.min(1, bridges / 2);
    }
    case 'iron_basin': {
      // The Motherlode is the 3x3 massif
      const lode = grid.filter((t) => t.massifSpan === 3);
      return lode.some((t) => t.building?.type === 'mine' && t.building.stage === 'complete') ? 1
        : lode.some((t) => t.building?.type === 'quarry' && t.building.stage === 'complete') ? 0.5 : 0;
    }
    case 'sunken_reach':
    case 'elderwood_pact':
    case 'crossroads_ashes': {
      // Reclaimed when the ruin lies inside a clan's land and a road reaches it
      const ruins = grid.filter((t) => t.ruin);
      if (!ruins.length) return 0;
      const held = ruins.filter((t) => t.ownerClanId).length / ruins.length;
      const reached = ruins.some((t) => isWay(t) || [[-1, 0], [1, 0], [0, -1], [0, 1]]
        .some(([dr, dc]) => isWay(world.grid[t.r + dr]?.[t.c + dc]))) ? 1 : 0;
      return held * 0.5 + reached * 0.5;
    }
    case 'frostborn_pass': {
      const pass = grid.filter((t) => t.ancientRoad || (t.mountainPass && t.terrain === 'mountains'));
      const kept = pass.filter((t) => t.ownerClanId || t.building?.type === 'road').length;
      return pass.length ? Math.min(1, kept / pass.length * 1.5) : 0;
    }
    default:
      return grid.some((t) => t.building?.type === 'monument' && t.building.stage === 'complete') ? 1 : 0;
  }
}

export function realmProgress(world: WorldState): RealmProgress {
  const caps = capitals(world);
  const seats = realmSeats(world);
  const comp = wayComponents(world);
  let pairs = 0, joined = 0;
  for (let i = 0; i < seats.length; i++) {
    for (let j = i + 1; j < seats.length; j++) {
      pairs++;
      if (capitalsJoined(world, seats[i], seats[j], comp)) joined++;
    }
  }
  const roads = pairs ? joined / pairs : 1;
  const alive = Object.values(world.clans).filter((c) => c.alive);
  const eras = alive.length ? alive.reduce((a, c) => a + eraOf(c), 0) / (alive.length * 4) : 0;
  const cities = caps.length ? caps.filter((s) => s.stage === 'City').length / caps.length : 0;
  const landmark = landmarkDone(world);
  const total = Math.round(((roads + eras + (landmark * 0.5 + cities * 0.5)) / 3) * 100);
  return { roads, eras, landmark, cities, total, joinedPairs: joined, pairs };
}

// ---------- Trunk roads ----------

const N4 = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const;

/** Cost of laying the trunk road across a tile, or Infinity where no road can go. */
function layCost(world: WorldState, t: TileData, clanId: string): number {
  if (isWay(t)) return 0.2;
  if (t.terrain === 'lake' || t.terrain === 'coast') return Infinity;
  if (t.terrain === 'mountains') return t.mountainPass ? 6 : Infinity;
  // A farm field can be cut by the road (at a price); any other building stands in the way
  if (t.building && t.building.type !== 'farm') return Infinity;
  let cost = (t.building ? 8 : 0) + (t.terrain === 'river' ? 5 : t.terrain === 'forest' ? 2 : t.terrain === 'hills' ? 2.5 : t.terrain === 'marsh' ? 3 : 1);
  if (t.ownerClanId && t.ownerClanId !== clanId && !world.relations[relationKey(clanId, t.ownerClanId)]?.openBorders) cost += 4;
  // Keep the trunk road off a town's reserved housing, market and wall plots
  for (const s of Object.values(world.settlements)) {
    const z = zoneAt(s, t.r, t.c);
    if (z === 'R') cost *= 0.5;
    else if (z === 'H' || z === 'M' || z === 'W' || z === 'K') cost += 3;
  }
  return cost;
}

/**
 * Cheapest line for a road between two towns, ignoring whose land it crosses (that is costed, not forbidden). It
 * starts anywhere on our own town's street network and ends on the target's, since houses ring a town's centre.
 */
export function trunkRoute(world: WorldState, from: Settlement, to: Settlement, clanId: string): TileData[] {
  const n = world.gridSize;
  const comp = wayComponents(world);
  const fromComps = seatComps(world, from, comp), toComps = seatComps(world, to, comp);
  const dist = new Float64Array(n * n).fill(Infinity);
  const prev = new Int32Array(n * n).fill(-1);
  const done = new Uint8Array(n * n);
  const isGoal = (i: number) => i === to.centerR * n + to.centerC || toComps.has(comp[i]);
  dist[from.centerR * n + from.centerC] = 0;
  for (let i = 0; i < n * n; i++) if (fromComps.has(comp[i])) dist[i] = 0;
  let goal = -1;
  for (;;) {
    let u = -1, best = Infinity;
    for (let i = 0; i < n * n; i++) if (!done[i] && dist[i] < best) { best = dist[i]; u = i; }
    if (u < 0) break;
    if (isGoal(u)) { goal = u; break; }
    done[u] = 1;
    const ur = Math.floor(u / n), uc = u % n;
    for (const [dr, dc] of N4) {
      const vr = ur + dr, vc = uc + dc;
      if (vr < 0 || vc < 0 || vr >= n || vc >= n) continue;
      const v = vr * n + vc;
      const step = isGoal(v) ? 0 : layCost(world, world.grid[vr][vc], clanId);
      if (!Number.isFinite(step) || done[v]) continue;
      if (dist[u] + step < dist[v]) { dist[v] = dist[u] + step; prev[v] = u; }
    }
  }
  if (goal < 0) return [];
  const path: TileData[] = [];
  for (let v = goal; v >= 0 && dist[v] > 0; v = prev[v]) path.push(world.grid[Math.floor(v / n)][v % n]);
  return path.reverse();
}

export type TrunkResult =
  | { kind: 'built'; tiles: number }
  | { kind: 'blocked'; ownerId: string; r: number; c: number }
  | { kind: 'idle' };

/**
 * One season's work on the clan's trunk road toward its nearest unjoined neighbour. Returns what happened, so
 * a blocked road can raise a land dispute with the clan whose land is in the way.
 */
export function stepTrunkRoad(world: WorldState, clan: Clan, rng: SeededRNG): TrunkResult {
  const caps = capitals(world);
  const seat = caps.find((s) => s.clanId === clan.id);
  if (!seat || seat.stage === 'Hamlet') return { kind: 'idle' };
  const comp = wayComponents(world);
  const targets = caps.filter((s) => s.clanId !== clan.id && !capitalsJoined(world, seat, s, comp))
    .filter((s) => !['war', 'blood_feud'].includes(world.relations[relationKey(clan.id, s.clanId)]?.state ?? ''))
    .sort((a, b) => Math.hypot(a.centerR - seat.centerR, a.centerC - seat.centerC) -
      Math.hypot(b.centerR - seat.centerR, b.centerC - seat.centerC));
  const target = targets[0];
  if (!target || !rng.chance(0.35 + clan.temperament.openness / 250)) return { kind: 'idle' };
  const route = trunkRoute(world, seat, target, clan.id);
  let built = 0;
  for (const t of route) {
    if (built >= 2) break;
    if (isWay(t)) continue;
    if (t.r === target.centerR && t.c === target.centerC) break;
    const open = t.ownerClanId ? !!world.relations[relationKey(clan.id, t.ownerClanId)]?.openBorders : false;
    if (t.ownerClanId && t.ownerClanId !== clan.id && !open) {
      // Our half is done: the rest runs through their land, so it is theirs to cede (or open) before we go on
      return built ? { kind: 'built', tiles: built } : { kind: 'blocked', ownerId: t.ownerClanId, r: t.r, c: t.c };
    }
    // Our own field on the line is cut for the road; someone else's is theirs to give up
    if (t.building?.type === 'farm') {
      if (t.building.clanId !== clan.id) {
        return built ? { kind: 'built', tiles: built } : { kind: 'blocked', ownerId: t.building.clanId, r: t.r, c: t.c };
      }
      if (!canAffordBuilding(clan, 'road')) break;
      t.building = null;
    }
    const type = t.terrain === 'river' ? 'bridge' : 'road';
    // A clan with timber to spare and no stone of its own barters for the bridge's stone footings
    if (type === 'bridge' && !canAffordBuilding(clan, type) && clan.stockpile.stone < 6 && clan.stockpile.wood >= 80) {
      clan.stockpile.wood -= 40;
      clan.stockpile.stone += 6;
    }
    if (!TERRAIN_INFO[t.terrain].buildable || !canAffordBuilding(clan, type)) break;
    if (!placeBuilding(world, t.r, t.c, type, clan.id, { trunk: true })) break;
    built++;
  }
  return built ? { kind: 'built', tiles: built } : { kind: 'idle' };
}
