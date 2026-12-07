// Forced war scenarios: natural runs rarely produce sieges, so this sets up two clans at war with a chosen field
// force ratio and wall tier and runs only the armies (stepArmiesDaily) until the fight is settled. Usage:
//   npx tsx tools/balance/siegeScenarios.ts [repeats=50] [map=frontier_pioneers]
// Field ratio = attacker power / defender power before walls (getBattleForces), so open and walled towns are
// compared at the same strength. Tier 0 means no wall ring.
import { WALL_TIERS } from '../../src/sim/constants';
import { wallRingTiles } from '../../src/sim/cityPlan';
import { declareWar, getRelation } from '../../src/sim/diplomacy';
import { createPerson, getClanPeople, nextId } from '../../src/sim/people';
import { SeededRNG } from '../../src/sim/rng';
import { garrisonOf } from '../../src/sim/siege';
import type { Clan, Settlement, StorySeedId, WorldState } from '../../src/sim/types';
import { getBattleForces, launchArmy, stepArmiesDaily } from '../../src/sim/war';
import { createInitialWorld } from '../../src/sim/worldGen';

export interface ScenarioResult {
  tier: number; ratio: number; n: number; attackerWins: number; sieges: number; routes: Record<string, number>;
  meanDays: number; attLost: number; defLost: number; undecided: number;
}

/** A fresh base world: the first clan attacks the second, the rest stay out of it. */
function baseWorld(map: StorySeedId): { world: WorldState; att: Clan; def: Clan; town: Settlement } {
  const world = createInitialWorld('siege-base', map);
  const [att, def] = Object.values(world.clans);
  const town = Object.values(world.settlements).find((s) => s.clanId === def.id && s.isCapital)!;
  world.year = 6; // past the Year 5 conquest floor, as a realm at war would be
  declareWar(world, att.id, def.id, 'Forced scenario');
  world.armies = [];
  return { world, att, def, town };
}

function fill(world: WorldState, clan: Clan, s: Settlement, adults: number, rng: SeededRNG) {
  const have = getClanPeople(world, clan.id).filter((p) => p.age >= 16 && p.age <= 55 && p.settlementId === s.id).length;
  for (let i = have; i < adults; i++) createPerson(world, { clan, settlement: s, age: 20 + (i % 20), gender: i % 2 ? 'M' : 'F' }, rng);
}

function ringWalls(world: WorldState, def: Clan, town: Settlement, tier: number) {
  if (!tier) return;
  const spec = WALL_TIERS[tier as 1 | 2 | 3 | 4];
  const ring = new Set(wallRingTiles(world, town));
  // Where an avenue crosses the ring (ring pieces on both sides of the street) a gatehouse closes it
  const gates = world.grid.flat().filter((t) => !ring.has(t) && (t.building?.type === 'road' || !t.building) &&
    Math.max(Math.abs(t.r - town.centerR), Math.abs(t.c - town.centerC)) <= 7 &&
    ([[[-1, 0], [1, 0]], [[0, -1], [0, 1]]] as const).some((pair) => pair.every(([dr, dc]) => ring.has(world.grid[t.r + dr]?.[t.c + dc]))));
  for (const t of [...ring, ...gates]) {
    if (t.building && t.building.type !== 'road') continue;
    const type = gates.includes(t) || t.building?.type === 'road' ? 'gatehouse' : 'wall';
    t.building = {
      id: nextId(world, 'b'), type, clanId: def.id, settlementId: town.id, r: t.r, c: t.c, progress: 100, stage: 'complete',
      hp: spec.maxHp, maxHp: spec.maxHp, wallTier: tier as 1 | 2 | 3 | 4, builtYear: world.year, builtSeason: world.season,
    };
    t.ownerClanId = def.id;
  }
}

export function runScenario(map: StorySeedId, tier: number, ratio: number, repeats: number): ScenarioResult {
  const res: ScenarioResult = { tier, ratio, n: 0, attackerWins: 0, sieges: 0, routes: {}, meanDays: 0, attLost: 0, defLost: 0, undecided: 0 };
  const base = baseWorld(map);
  const setupRng = new SeededRNG('siege-setup');
  const origin = Object.values(base.world.settlements).find((s) => s.clanId === base.att.id)!;
  fill(base.world, base.def, base.town, 20, setupRng); // a garrison of ten
  fill(base.world, base.att, origin, 40, setupRng);
  ringWalls(base.world, base.def, base.town, tier);
  const snapshot = JSON.stringify(base.world);
  let days = 0;
  for (let i = 0; i < repeats; i++) {
    const world: WorldState = JSON.parse(snapshot);
    const att = world.clans[base.att.id], def = world.clans[base.def.id], town = world.settlements[base.town.id];
    const rng = new SeededRNG(`siege-${map}-${tier}-${ratio}-${i}`);
    const army = launchArmy(world, att, def, 'battle', rng);
    if (!army) throw new Error('no army');
    // Size the army to the field ratio: attacker power / defender power without the walls
    const probe = getBattleForces(world, army)!;
    const defField = probe.defPower - probe.wallDefense;
    const perAtt = probe.attPower / army.warriorIds.length;
    const want = Math.max(2, Math.round((ratio * defField) / perAtt));
    const pool = getClanPeople(world, att.id).filter((p) => p.age >= 16 && p.age <= 55 && p.id !== att.leaderId);
    army.warriorIds = pool.slice(0, want).map((p) => p.id);
    for (const id of army.warriorIds) world.people[id].job = 'warrior';
    // Start the march eight tiles out from the town, on the attacker's side
    const d = Math.hypot(origin.centerR - town.centerR, origin.centerC - town.centerC) || 1;
    army.r = Math.round(town.centerR + ((origin.centerR - town.centerR) / d) * 8);
    army.c = Math.round(town.centerC + ((origin.centerC - town.centerC) / d) * 8);
    const before = world.battleReports.length ? world.battleReports[0].id : '';
    let day = 0;
    while (day < 240 && world.armies.some((a) => a.id === army.id && a.state !== 'returning')) {
      stepArmiesDaily(world, rng);
      world.totalDays++;
      day++;
    }
    const rep = world.battleReports.find((r) => r.armyId === army.id) ?? (world.battleReports[0]?.id !== before ? world.battleReports[0] : undefined);
    res.n++;
    if (!rep) { res.undecided++; continue; }
    if (rep.winnerClanId === att.id) res.attackerWins++;
    if (rep.siegeRoute) { res.sieges++; res.routes[rep.siegeRoute] = (res.routes[rep.siegeRoute] ?? 0) + 1; }
    days += day;
    res.attLost += rep.attackerCasualties.length;
    res.defLost += rep.defenderCasualties.length;
    void garrisonOf; void getRelation;
  }
  const decided = res.n - res.undecided;
  res.meanDays = decided ? days / decided : 0;
  res.attLost = decided ? res.attLost / decided : 0;
  res.defLost = decided ? res.defLost / decided : 0;
  return res;
}

export const TIERS = [0, 1, 2, 4];
export const RATIOS = [0.5, 1, 2];

if (process.argv[1]?.endsWith('siegeScenarios.ts')) {
  const repeats = Number(process.argv[2] ?? 50);
  const map = (process.argv[3] ?? 'frontier_pioneers') as StorySeedId;
  console.log(`Forced scenarios on ${map}, ${repeats} repeats each (field ratio = attacker/defender power before walls)`);
  console.log('tier  wall              ratio  attWin   sieges  routes                      days  attLost defLost  undecided');
  for (const tier of TIERS) {
    for (const ratio of RATIOS) {
      const r = runScenario(map, tier, ratio, repeats);
      const name = tier ? WALL_TIERS[tier as 1].name : 'none';
      console.log(`${String(tier).padEnd(5)} ${name.padEnd(17)} ${String(ratio).padEnd(6)} ${`${Math.round((r.attackerWins / Math.max(1, r.n - r.undecided)) * 100)}%`.padStart(5)}` +
        `   ${String(r.sieges).padStart(4)}    ${JSON.stringify(r.routes).padEnd(27)} ${r.meanDays.toFixed(0).padStart(4)}  ${r.attLost.toFixed(1).padStart(6)}  ${r.defLost.toFixed(1).padStart(6)}  ${r.undecided}`);
    }
  }
}
