import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WALL_TIERS } from '../src/sim/constants';
import { combatTick, sideMorale, startEngagement } from '../src/sim/engagement';
import { SeededRNG } from '../src/sim/rng';
import { scoreSiegeOptions, SiegePiece } from '../src/sim/siege';
import type { BattleReport, BuildingType, WorldState } from '../src/sim/types';
import { plunderFood, stepArmiesDaily } from '../src/sim/war';
import { FOOD_PER_PERSON_PER_DAY } from '../src/sim/growth';
import { advanceWarGoal, chooseWarGoal } from '../src/sim/warGoals';
import { createInitialWorld } from '../src/sim/worldGen';

function arena(): WorldState {
  const world = createInitialWorld();
  world.gridSize = 7;
  world.clans = {};
  world.settlements = {};
  world.people = {};
  world.armies = [];
  world.grid = Array.from({ length: 7 }, (_, r) => Array.from({ length: 7 }, (_, c) => ({
    r, c, terrain: 'grassland', visualTileId: '', elevation: 1, resource: null,
    resourceAmount: 0, ownerClanId: null, settlementId: null, building: null,
  }))) as WorldState['grid'];
  return world;
}

/** A town behind a one-tile wall in a mountain choke, and a six-strong army marching on it. */
function chokeSiege(tier: 1 | 2 | 3 | 4) {
  const seed = createInitialWorld();
  const world = arena();
  const [attacker, defender] = Object.values(seed.clans);
  world.clans = { [attacker.id]: attacker, [defender.id]: defender };
  const towns = Object.values(seed.settlements);
  const origin = { ...towns[0], centerR: 3, centerC: 0 };
  const target = { ...towns[1], centerR: 3, centerC: 6 };
  world.settlements = { [origin.id]: origin, [target.id]: target };
  world.people = seed.people;
  for (let r = 0; r < 7; r++) world.grid[r][3].terrain = 'mountains';
  world.grid[3][3].terrain = 'grassland';
  const spec = WALL_TIERS[tier];
  world.grid[3][3].building = {
    id: 'wall', type: 'wall' as BuildingType, clanId: defender.id, settlementId: target.id, r: 3, c: 3,
    stage: 'complete', progress: 100, hp: spec.maxHp, maxHp: spec.maxHp, wallTier: tier, builtYear: 1, builtSeason: 'Spring',
  };
  const soldiers = Object.values(seed.people).filter(p => p.clanId === attacker.id).slice(0, 6);
  world.armies = [{
    id: 'army', clanId: attacker.id, targetClanId: defender.id, targetSettlementId: target.id,
    originSettlementId: origin.id, mission: 'siege', unitType: 'Spear Levy', warriorIds: soldiers.map(p => p.id),
    r: 3, c: 0, targetR: 3, targetC: 6, morale: 90, state: 'marching', clashTimer: 0,
  }];
  return { world, wall: world.grid[3][3].building!, army: world.armies[0], defender };
}

/** Days until the attackers are inside (through a breach, over the wall or by starving the town), or Infinity. */
function daysToEntry(tier: 1 | 2 | 3 | 4, defenderFood?: number) {
  const { world, wall, army, defender } = chokeSiege(tier);
  if (defenderFood !== undefined) defender.stockpile.food = defenderFood;
  const rng = new SeededRNG('walls');
  for (let day = 1; day <= 80; day++) {
    stepArmiesDaily(world, rng);
    if (army.engagement) return { days: day, world, wall };
    if (!world.armies.some(a => a.state !== 'returning')) break;
  }
  return { days: Infinity, world, wall };
}

test('a tier-4 Concrete Blast Wall holds far longer than a tier-1 palisade', () => {
  const palisade = daysToEntry(1);
  const concrete = daysToEntry(4);
  assert.ok(Number.isFinite(palisade.days), 'six men take a timber palisade');
  assert.equal(palisade.wall.breached, true);
  assert.ok(concrete.days > palisade.days, `tier 4 (${concrete.days}) outlasts tier 1 (${palisade.days})`);
  assert.equal(concrete.wall.breached, undefined, 'rams cannot bring concrete down; only hunger can open it');
  assert.ok(concrete.wall.hp > 0);
  // Behind concrete with full stores, the besiegers give up and the defenders are credited with holding
  const stocked = daysToEntry(4, 5000);
  assert.equal(stocked.days, Infinity);
  const report = stocked.world.battleReports[0] as BattleReport;
  assert.equal(report.type, 'siege');
  assert.equal(report.winnerClanId, report.defenderClanId);
  assert.ok(report.modifiers?.some(m => m.label.startsWith('Concrete Blast Wall held')));
  assert.ok((report.totalDays ?? -1) >= 0, 'reports keep totalDays for the land disputes');
  // Hardness and the wall walk climb with the tier; concrete cannot be laddered
  for (const t of [1, 2, 3] as const) {
    assert.ok(WALL_TIERS[t + 1 as 2 | 3 | 4].siegeHardness > WALL_TIERS[t].siegeHardness);
    assert.ok(WALL_TIERS[t + 1 as 2 | 3 | 4].wallFire > WALL_TIERS[t].wallFire);
  }
  assert.equal(WALL_TIERS[4].ladderDifficulty, null);
});

test('a breach opens one section of the ring, not the whole wall', () => {
  const { world, wall } = chokeSiege(1);
  world.grid[0][3].terrain = 'grassland';
  world.grid[0][3].building = { ...wall, id: 'wall-2', r: 0, c: 3 };
  const rng = new SeededRNG('walls');
  for (let day = 0; day < 40 && !wall.breached && !world.grid[0][3].building!.breached; day++) stepArmiesDaily(world, rng);
  const broken = [wall, world.grid[0][3].building!].filter(b => b.breached);
  assert.equal(broken.length, 1);
});

const ring = (tier: 1 | 2 | 3 | 4, gateTier?: 1 | 2 | 3 | 4): SiegePiece[] => {
  const pieces: SiegePiece[] = Array.from({ length: 8 }, (_, i) =>
    ({ r: 0, c: i, kind: 'wall', tier, hp: WALL_TIERS[tier].maxHp, cover: 0 }));
  if (gateTier) pieces.push({ r: 0, c: 8, kind: 'gate', tier: gateTier, hp: WALL_TIERS[gateTier].maxHp, cover: 1 });
  return pieces;
};
const base = { attackers: 12, morale: 80, engines: false, attackerFood: 400, defenders: 6, defenderFood: 600, townPop: 16 };

test('the siege plan follows the defences', () => {
  // A concrete ring with an old timber gate: ram the gate
  const gate = scoreSiegeOptions({ ...base, pieces: ring(4, 1) })[0];
  assert.equal(gate.route, 'gate');
  assert.deepEqual([gate.r, gate.c], [0, 8]);
  // Concrete all round, gate too, but the town's stores are low: starve it out
  assert.equal(scoreSiegeOptions({ ...base, defenderFood: 60, pieces: ring(4, 4) })[0].route, 'starve');
  // A stone wall held by a thin garrison: over it by ladder
  assert.equal(scoreSiegeOptions({ ...base, defenders: 2, pieces: ring(2) })[0].route, 'escalade');
  // A fortified ring with one battered stone section: breach that section
  const pieces = ring(3);
  pieces[5] = { ...pieces[5], tier: 2, hp: 60 };
  const breach = scoreSiegeOptions({ ...base, defenderFood: 900, pieces })[0];
  assert.equal(breach.route, 'breach');
  assert.equal(breach.c, 5);
  // Concrete can't be scaled, and a well-stocked concrete town is not worth besieging with twelve men
  const concrete = scoreSiegeOptions({ ...base, defenderFood: 2000, pieces: ring(4) });
  assert.ok(!concrete.some(o => o.route === 'escalade'));
  assert.ok(concrete[0].score < 0);
});

test('morale routs the weaker side, then the victors pursue', () => {
  const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
  const run = () => {
    const eng = startEngagement({
      attackerIds: ids('a', 14), defenderIds: ids('d', 5), attackerEra: 2, defenderEra: 2,
      attackerUnit: 'Spear Levy', defenderUnit: 'Spear Levy', attackerMorale: 75, defenderMorale: 70, entry: 'field',
    });
    const rng = new SeededRNG('rout');
    let days = 0;
    while (!eng.done && days++ < 30) combatTick(eng, { attacker: { perMan: 12 }, defender: { perMan: 11 } }, rng);
    return eng;
  };
  const eng = run();
  assert.equal(eng.done, true);
  assert.equal(eng.routedSide, 'defender');
  assert.ok(eng.day >= 3 && eng.day <= 12, `a multi-day engagement (${eng.day} days)`);
  assert.deepEqual(eng.phaseLog.map(p => p.phase), ['approach', 'skirmish', 'melee', 'rout', 'pursuit']);
  assert.ok(eng.squads.filter(s => s.side === 'defender').every(s => s.routed));
  assert.ok(sideMorale(eng, 'attacker') > 20);
  // Bannered squads carried into the fight, each with its own morale
  assert.ok(eng.squads.filter(s => s.side === 'attacker').length >= 3);
  // Deterministic for a seed
  assert.deepEqual(run().squads.map(s => [s.ids.length, s.morale]), eng.squads.map(s => [s.ids.length, s.morale]));
});

test('a war ends once its goal is met, or once the claimant is beaten off twice', () => {
  const world = createInitialWorld('vale-101');
  const [a, b] = Object.values(world.clans);
  const goal = chooseWarGoal(world, a.id, b.id, 'Old grudge', -30);
  assert.ok(goal.kind === 'humble' || goal.kind === 'subjugate');
  const fight = (winner: string, type: BattleReport['type'] = 'battle') => ({
    attackerClanId: a.id, defenderClanId: b.id, winnerClanId: winner, type,
  }) as BattleReport;
  assert.equal(advanceWarGoal(world, goal, fight(a.id, 'siege')).ended, false);
  const won = advanceWarGoal(world, goal, fight(a.id));
  assert.equal(won.ended && won.winnerId, a.id);
  // A raid's goal is plunder, met in one win; a defender who wins twice ends it the other way
  const raid = chooseWarGoal(world, a.id, b.id, 'Hungry border raid', 0);
  assert.equal(raid.kind, 'plunder');
  advanceWarGoal(world, raid, fight(b.id));
  const repelled = advanceWarGoal(world, raid, fight(b.id));
  assert.equal(repelled.ended && repelled.winnerId, b.id);
  // Conquest needs an established realm
  world.year = 1;
  assert.notEqual(chooseWarGoal(world, a.id, b.id, '', -95).kind, 'conquest');
});

test('plunder leaves the defeated two seasons of food', () => {
  const reserve = 20 * FOOD_PER_PERSON_PER_DAY * 60;
  assert.equal(plunderFood(reserve, 20), 0);
  assert.equal(plunderFood(reserve - 50, 20), 0);
  const taken = plunderFood(reserve + 1000, 20);
  assert.ok(taken > 0 && reserve + 1000 - taken >= reserve);
});

test('a side bled below its fighting folk sues for peace after another defeat', () => {
  const world = createInitialWorld('vale-101');
  const [a, b] = Object.values(world.clans);
  const goal = chooseWarGoal(world, a.id, b.id, 'Old grudge', -30);
  // The claimant is down to a handful of fighters and loses again at home
  for (const p of Object.values(world.people)) if (p.clanId === a.id && p.age >= 16) p.alive = false;
  const outcome = advanceWarGoal(world, goal, {
    attackerClanId: b.id, defenderClanId: a.id, winnerClanId: b.id, type: 'battle',
  } as BattleReport);
  assert.equal(outcome.ended, true);
  assert.equal(outcome.ended && outcome.loserId, a.id);
});

test('a clan is not wiped out in one stroke: conquest needs two wins first, and the weak are made vassals', async () => {
  const { goalAllowsConquest, CONQUEST_WINS_FIRST, SPARED_BELOW } = await import('../src/sim/warGoals');
  const world = createInitialWorld('vale-101');
  world.year = 8;
  const [a, b] = Object.values(world.clans);
  const goal = { ...chooseWarGoal(world, a.id, b.id, '', -95), kind: 'conquest' as const };
  assert.equal(goalAllowsConquest(goal, world), false, 'the first battles of a conquest cannot take the last town');
  goal.wins = CONQUEST_WINS_FIRST;
  assert.equal(goalAllowsConquest(goal, world), true);
  // A rival worn down to a few households is fought for vassalage, not conquest
  let kept = 0;
  for (const p of Object.values(world.people)) if (p.clanId === b.id && p.alive && kept++ >= 8) p.alive = false;
  assert.ok(8 < SPARED_BELOW);
  assert.equal(chooseWarGoal(world, a.id, b.id, '', -95).kind, 'subjugate');
});
