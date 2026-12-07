import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canPlaceBuilding, issueClearLandTask, updateTerritory } from '../src/sim/buildings';
import { arrangeDynasticUnion, canFormDynasticUnion, getRelation } from '../src/sim/diplomacy';
import { findGridPath, stepAlongGridPath, tileMoveCost } from '../src/sim/pathfinding';
import { stepPeopleDaily } from '../src/sim/people';
import { checkBreakaways } from '../src/sim/realm';

import { chooseWarGoal, CONQUEST_FROM_YEAR, CONQUEST_WINS_FIRST } from '../src/sim/warGoals';
import { SeededRNG } from '../src/sim/rng';
import { checkRealmUnification, stepDay } from '../src/sim/simulation';
import type { BuildingType, TerrainType, WorldState } from '../src/sim/types';
import { stepArmiesDaily } from '../src/sim/war';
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
  })));
  return world;
}

function build(world: WorldState, r: number, c: number, type: BuildingType, clanId = 'a') {
  world.grid[r][c].building = {
    id: type, type, clanId, settlementId: 'town', r, c, stage: 'complete',
    progress: 100, hp: 120, maxHp: 120, builtYear: 1, builtSeason: 'Spring',
  };
  return world.grid[r][c].building!;
}

test('A* uses cheaper roads and never shortcuts through mountains', () => {
  const world = arena();
  for (let c = 0; c < 7; c++) build(world, 1, c, 'road');
  world.grid[2][3].terrain = 'mountains';
  build(world, 2, 3, 'road');
  const path = findGridPath(world, 2, 0, 2, 6);
  assert.ok(path.some(point => point.r === 1));
  assert.ok(path.every(point => point.r !== 2 || point.c !== 3));
  assert.equal(tileMoveCost(world, 2, 3), Infinity);

  const pos = { r: 1, c: 0 };
  const cache = {};
  stepAlongGridPath(world, pos, 1, 6, 0.7, cache);
  assert.deepEqual(pos, { r: 1, c: 1 });
  for (let c = 0; c < 7; c++) world.grid[2][c].terrain = 'mountains';
  const wall = build(world, 1, 2, 'wall', 'a');
  for (let c = 0; c < 7; c++) world.grid[0][c].terrain = 'mountains';
  assert.equal(stepAlongGridPath(world, pos, 1, 6, 10, cache, { moverClanId: 'a' }).blocked, true);
  assert.equal(pos.c, 1);
  wall.type = 'gatehouse';
  assert.deepEqual(findGridPath(world, 1, 1, 1, 6, { moverClanId: 'b' }), []);
  assert.ok(findGridPath(world, 1, 1, 1, 6, { moverClanId: 'a' }).length);
});

test('deep water requires a completed bridge or boat access through docks', () => {
  const world = arena();
  for (let r = 0; r < 7; r++) world.grid[r][3].terrain = 'river';
  const span = world.grid[3][3];
  assert.deepEqual(findGridPath(world, 3, 1, 3, 5, { boat: true }), []);
  const bridge = build(world, 3, 3, 'bridge');
  bridge.stage = 'framing';
  assert.deepEqual(findGridPath(world, 3, 1, 3, 5), []);
  bridge.stage = 'complete';
  assert.ok(findGridPath(world, 3, 1, 3, 5).some(step => step.r === 3 && step.c === 3));
  span.building = null;
  span.visualTileId = 'c07_river_ford_stone';
  assert.equal(tileMoveCost(world, 3, 3), 3);
  span.visualTileId = '';
  span.terrain = 'lake';
  build(world, 3, 2, 'docks');
  build(world, 3, 4, 'docks', 'b');
  assert.deepEqual(findGridPath(world, 3, 1, 3, 5), []);
  assert.ok(findGridPath(world, 3, 1, 3, 5, { boat: true }).length);
});

test('marsh costs four and takes four units of travel work to enter', () => {
  const world = arena();
  const terrains = ['grassland', 'forest', 'hills', 'marsh'] as TerrainType[];
  terrains.forEach((terrain, c) => { world.grid[2][c].terrain = terrain; });
  assert.deepEqual(terrains.map((_, c) => tileMoveCost(world, 2, c)), [1, 2, 3, 4]);
  assert.equal(tileMoveCost(world, 2, 1, { mounted: true }), 3);
  const pos = { r: 2, c: 2 };
  const cache = {};
  for (let i = 0; i < 3; i++) {
    assert.equal(stepAlongGridPath(world, pos, 2, 3, 1, cache).arrived, false);
  }
  assert.equal(stepAlongGridPath(world, pos, 2, 3, 1, cache).arrived, true);
});

test('an army halts at a defended choke, breaches at zero HP, and then reaches town', () => {
  const seed = createInitialWorld();
  const world = arena();
  const [attacker, defender] = Object.values(seed.clans);
  world.clans = { [attacker.id]: attacker, [defender.id]: defender };
  const towns = Object.values(seed.settlements);
  const origin = { ...towns[0], centerR: 3, centerC: 0 };
  const target = { ...towns[1], centerR: 3, centerC: 6 };
  world.settlements = { [origin.id]: origin, [target.id]: target };
  world.people = seed.people;
  const soldiers = Object.values(seed.people).filter(p => p.clanId === attacker.id).slice(0, 6);
  for (let r = 0; r < 7; r++) world.grid[r][3].terrain = 'mountains';
  world.grid[3][3].terrain = 'grassland';
  const wall = build(world, 3, 3, 'wall', defender.id);
  world.armies = [{
    id: 'test-army', clanId: attacker.id, targetClanId: defender.id,
    targetSettlementId: target.id, originSettlementId: origin.id, mission: 'siege',
    unitType: 'Spear Levy', warriorIds: soldiers.map(p => p.id), r: 3, c: 0,
    targetR: 3, targetC: 6, morale: 90, state: 'marching', clashTimer: 0,
  }];
  const army = world.armies[0];
  const rng = new SeededRNG('siege');
  let damaged = false;
  for (let i = 0; i < 45 && army.state !== 'fighting'; i++) {
    stepArmiesDaily(world, rng);
    if (wall.hp > 0) assert.ok(army.c < 3);
    if (wall.hp < wall.maxHp && wall.hp > 0) damaged = true;
  }
  assert.ok(damaged);
  assert.equal(wall.hp, 0);
  assert.equal(wall.breached, true);
  assert.equal(army.c, 6);
  assert.equal(army.state, 'fighting');
  // A last-town siege in a war fought for conquest (Year 5 on, after the war's first two wins) must transfer
  // residents and all claims, even beyond the town's normal radius.
  world.year = CONQUEST_FROM_YEAR;
  const rel = getRelation(world, attacker.id, defender.id);
  rel.state = 'war';
  rel.warGoal = { ...chooseWarGoal(world, attacker.id, defender.id, '', -90), kind: 'conquest', wins: CONQUEST_WINS_FIRST };
  world.grid[0][6].ownerClanId = defender.id;
  for (const person of Object.values(world.people)) {
    if (person.clanId === defender.id) person.age = 10;
  }
  for (let i = 0; i < 8; i++) stepArmiesDaily(world, rng);
  assert.equal(target.clanId, attacker.id);
  assert.equal(defender.alive, false);
  assert.equal(world.grid[0][6].ownerClanId, attacker.id);
  assert.ok(Object.values(world.people).some(person => person.alive &&
    person.displacedFromClanId === defender.id && person.happiness <= 35));
  checkRealmUnification(world);
  assert.equal(world.realmUnified?.method, 'conquest');
  assert.ok(world.realmUnified?.milestones?.some(title => title.includes('annexed')));

});

test('drainage uses wood and advances only with adjacent builder labour', () => {
  const world = createInitialWorld();
  const clan = Object.values(world.clans)[0];
  const town = Object.values(world.settlements).find(s => s.clanId === clan.id)!;
  const worker = Object.values(world.people).find(p => p.clanId === clan.id && p.age >= 16)!;
  // Tiles beside the centre are the paved plaza now; lift one paving stone for the marsh
  const site = world.grid.flat().find(tile => tile.ownerClanId === clan.id &&
    Math.abs(tile.r - town.centerR) + Math.abs(tile.c - town.centerC) === 1)!;
  site.building = null;
  site.terrain = 'marsh';
  const initialWood = clan.stockpile.wood;
  assert.equal(issueClearLandTask(world, site.r, site.c, clan.id).ok, true);
  assert.equal(clan.stockpile.wood, initialWood - 8);
  worker.pos.r = town.centerR;
  worker.pos.c = town.centerC;
  worker.job = 'builder';
  worker.workTile = { r: site.r, c: site.c };
  stepPeopleDaily(world, new SeededRNG('drain'));
  assert.ok(site.clearingTask!.progress > 0 && site.clearingTask!.progress < 100);
  assert.equal(site.terrain, 'marsh');
});

test('hill watchtowers hit at range four while plain towers do not', () => {
  const seed = createInitialWorld();
  const world = arena();
  const [attacker, defender] = Object.values(seed.clans);
  world.clans = { [attacker.id]: attacker, [defender.id]: defender };
  const [origin, town] = Object.values(seed.settlements);
  world.settlements = { [origin.id]: origin, [town.id]: town };
  const soldier = Object.values(seed.people).find(person => person.clanId === attacker.id)!;
  world.people[soldier.id] = soldier;
  const startingHealth = soldier.health;
  const tower = build(world, 3, 4, 'watchtower', defender.id);
  tower.wallTier = 1;
  const army = {
    id: 'tower-target', clanId: attacker.id, targetClanId: defender.id,
    targetSettlementId: town.id, originSettlementId: origin.id, mission: 'siege',
    unitType: 'Spear Levy', warriorIds: [soldier.id], r: 3, c: 0,
    targetR: 3, targetC: 0, morale: 90, state: 'fighting', clashTimer: 9, maxClashDays: 9,
  } as const;
  world.armies = [{ ...army, warriorIds: [...army.warriorIds] }];
  const rng = new SeededRNG('towers');
  stepArmiesDaily(world, rng);
  assert.equal(soldier.health, startingHealth);
  world.grid[3][4].terrain = 'hills';
  stepArmiesDaily(world, rng);
  assert.ok(soldier.health < startingHealth);
  assert.equal(world.armies[0].watchtowerHits?.length, 1);
});

test('dynastic union follows the elder eligible heir and can be followed by a rebellion', () => {
  const world = createInitialWorld();
  const [a, b, c] = Object.values(world.clans);
  c.alive = false;
  const townB = Object.values(world.settlements).find(s => s.clanId === b.id)!;
  function heir(clan: typeof a, age: number) {
    const person = Object.values(world.people).find(p => p.clanId === clan.id && p.id !== clan.leaderId && !p.partnerId)!;
    person.age = age;
    person.parents = [clan.leaderId!, clan.leaderId!];
    return person;
  }
  const young = heir(a, 18);
  const elder = heir(b, 27);
  a.temperament.openness = 75;
  b.temperament.openness = 65;
  a.temperament.loyalty = 70;
  a.temperament.aggression = 50;
  assert.equal(canFormDynasticUnion(world, a.id, b.id).ready, false);
  getRelation(world, a.id, b.id).opinion = 61;
  assert.equal(canFormDynasticUnion(world, a.id, b.id).ready, true);
  assert.ok(arrangeDynasticUnion(world, a.id, b.id).ok);
  assert.equal(b.leaderId, elder.id);
  assert.equal(elder.partnerId, young.id);
  assert.equal(a.alive, false);
  assert.equal(b.temperament.openness, 70);
  assert.equal(b.unionEmblems?.length, 2);
  assert.equal(townB.clanId, b.id);
  updateTerritory(world);
  assert.equal(b.realmShare, 100);
  checkRealmUnification(world);
  assert.equal(world.realmUnified?.method, 'marriage');
  for (const person of Object.values(world.people)) if (person.displacedFromClanId) person.happiness = 15;
  const rng = new SeededRNG('rebellion');
  for (let i = 0; i < 100 && Object.values(world.clans).filter(clan => clan.alive).length === 1; i++) {
    checkBreakaways(world, rng);
  }
  checkRealmUnification(world);
  assert.equal(world.realmUnified, null);
  assert.equal(Object.values(world.clans).filter(clan => clan.alive).length, 2);
  assert.ok(world.chronicle.some(entry => entry.type === 'unification'));
});

test('three seeds run through a year without illegal walking positions', () => {
  for (const seed of ['eldervale-77', 'vale-101', 'vale-991']) {
    const world = createInitialWorld(seed);
    assert.equal(Object.keys(world.clans).length, 3);
    const armyIds = () => new Set(world.armies.flatMap(army => army.warriorIds));
    for (let i = 0; i < 120; i++) {
      stepDay(world);
      const deployed = armyIds();
      for (const p of Object.values(world.people)) {
        if (!p.alive || !world.clans[p.clanId]?.alive || deployed.has(p.id)) continue;
        assert.ok(Number.isFinite(tileMoveCost(world, Math.round(p.pos.r), Math.round(p.pos.c),
          // Rivers are fordable on foot (traders and fair-goers wade); lakes and mountains never are
          { moverClanId: p.clanId, boat: p.job === 'trader', wade: true })), `${seed}: ${p.name} at ${p.pos.r},${p.pos.c}`);
      }
    }
    assert.ok(world.chronicle.length >= 4);
  }
});

test('settlement placement rules reject mountain farms and inland docks', () => {
  const world = createInitialWorld();
  const clan = Object.values(world.clans)[0];
  const town = Object.values(world.settlements).find(s => s.clanId === clan.id)!;
  town.blueprint = undefined; // the plain ring plan; blueprint slots are covered in city-plan.test.ts
  const site = world.grid[town.centerR][town.centerC + 1];
  site.building = null;
  site.terrain = 'mountains';
  assert.equal(canPlaceBuilding(world, site.r, site.c, 'farm', clan.id, true).ok, false);
  site.terrain = 'grassland';
  const east = world.grid[site.r][site.c + 1];
  east.terrain = 'lake';
  assert.equal(canPlaceBuilding(world, site.r, site.c, 'docks', clan.id, true).ok, true);
});

test('battle forecasts and narration do not mutate the simulated battle', async () => {
  const { getBattleForces, interveneInBattle } = await import('../src/sim/war');
  const world = createInitialWorld('vale-101');
  for (let day = 0; day < 500 && !world.armies.some(a => a.state === 'fighting'); day++) stepDay(world);
  const army = world.armies.find(a => a.state === 'fighting')!;
  assert.ok(army?.engagementStarted !== undefined);
  const duplicate = structuredClone(world);
  const initial = JSON.stringify(world);
  assert.ok(getBattleForces(world, army));
  assert.equal(JSON.stringify(world), initial);
  for (let day = 0; day < 15; day++) {
    getBattleForces(world, army);
    stepDay(world);
    stepDay(duplicate);
  }
  assert.deepEqual(world, duplicate);
  const report = world.battleReports.find(report => report.armyId === army.id);
  assert.ok(report);
  assert.ok(Array.isArray(report.wounded));
  assert.ok(Array.isArray(report.buildingsLost));
  assert.equal(typeof report.landTilesChanged, 'number');

  const active = army;
  const interventionWorld = { ...duplicate, armies: [structuredClone(active)], divineFavour: 100 };
  const interventionArmy = interventionWorld.armies[0];
  interventionArmy.state = 'fighting';
  interventionArmy.battleStormDays = 0;
  interventionArmy.morale = 50;
  assert.equal(interveneInBattle(interventionWorld, 'missing-army', 'aid', 'attacker'), 'The fight has ended.');
  assert.equal(interveneInBattle(interventionWorld, active.id, 'aid', 'attacker'), '');
  assert.equal(interventionArmy.morale, 70);
  assert.equal(interveneInBattle(interventionWorld, active.id, 'storm', 'attacker'), '');
  assert.equal(interventionArmy.battleStormDays, 4);
  assert.equal(interventionWorld.divineFavour, 70);
  assert.match(interventionArmy.battleLog!.at(-1)!.text, /storm/i);
});
