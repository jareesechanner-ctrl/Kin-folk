import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canPlaceBuilding } from '../src/sim/buildings';
import { ringedTownAt, wallGaps, wallRingTiles } from '../src/sim/cityPlan';
import { planClanGoals, type PlanContext } from '../src/sim/clanPlanner';
import { tileMoveCost } from '../src/sim/pathfinding';
import type { Clan, WorldState } from '../src/sim/types';
import { createInitialWorld } from '../src/sim/worldGen';

/** A capital laid out as a ringed citadel, with its wall line clear of buildings. */
function ringedTown(world: WorldState) {
  const town = Object.values(world.settlements).find((s) => s.isCapital)!;
  town.blueprint = { template: 'ringed_citadel', rot: 0 } as never;
  const ring = wallRingTiles(world, town);
  for (const t of ring) { t.building = null; t.ownerClanId = town.clanId; }
  return { town, ring };
}

test('fields, camps, towers and (with beds to spare) cottages on the wall line are gaps a wall may take over', () => {
  const world = createInitialWorld('vale-101', 'frontier_pioneers');
  const { town, ring } = ringedTown(world);
  const [a, b, c] = ring;
  assert.equal(wallGaps(world, town).length, ring.length, 'an unbuilt ring is all gap');
  a.building = { id: 'x', type: 'lumber_camp', clanId: town.clanId, r: a.r, c: a.c, stage: 'complete', progress: 100, hp: 10, maxHp: 10 } as never;
  assert.equal(canPlaceBuilding(world, a.r, a.c, 'wall', town.clanId, true).ok, true, 'a wall replaces a camp on the line');
  // A cottage comes down only when the clan has beds to spare
  b.building = { id: 'h', type: 'house', houseTier: 2, clanId: town.clanId, r: b.r, c: b.c, stage: 'complete', progress: 100, hp: 10, maxHp: 10 } as never;
  const crowd = Object.values(world.people).find((p) => p.clanId === town.clanId)!;
  for (let i = 0; i < 80; i++) world.people[`crowd${i}`] = { ...crowd, id: `crowd${i}` };
  assert.equal(canPlaceBuilding(world, b.r, b.c, 'wall', town.clanId, true).ok, false, 'no beds to spare: the family stays');
  for (let i = 0; i < 80; i++) delete world.people[`crowd${i}`];
  for (let i = 0; i < 6; i++) {
    const spare = world.grid.flat().find((t) => !t.building && t.terrain === 'grassland' && !ring.includes(t))!;
    spare.building = { id: `s${i}`, type: 'house', houseTier: 3, clanId: town.clanId, r: spare.r, c: spare.c, stage: 'complete', progress: 100, hp: 10, maxHp: 10 } as never;
  }
  assert.equal(canPlaceBuilding(world, b.r, b.c, 'wall', town.clanId, true).ok, true, 'with beds to spare the cottage makes way');
  // A wall or gatehouse closes a gap
  c.building = { id: 'w', type: 'wall', clanId: town.clanId, r: c.r, c: c.c, stage: 'complete', progress: 100, hp: 10, maxHp: 10 } as never;
  assert.equal(wallGaps(world, town).some((t) => t === c), false);
});

test('the wall line answers to its own town even where a hamlet sits nearer', () => {
  const world = createInitialWorld('vale-101', 'frontier_pioneers');
  const { town, ring } = ringedTown(world);
  const t = ring[0];
  assert.equal(ringedTownAt(world, town.clanId, t.r, t.c)?.id, town.id);
  // A hamlet founded right beside the line does not take it over
  world.settlements.hamlet = { ...town, id: 'hamlet', name: 'Nearby', isCapital: false, stage: 'Hamlet',
    centerR: t.r, centerC: t.c - 1, blueprint: undefined };
  town.stage = 'Village';
  assert.equal(canPlaceBuilding(world, t.r, t.c, 'wall', town.clanId).reason ?? 'ok', 'ok');
});

test('a clan that has begun its ring finishes it, gates and all, even in peacetime', () => {
  const ctx = {
    clanId: 'clan_a', t: { aggression: 10, openness: 90, industry: 50, piety: 50, ambition: 50, loyalty: 50, cunning: 50 } as Clan['temperament'],
    culture: { wayOfLife: 'Farmers', values: 'Honour' }, era: 2, stageOrd: 2, season: 'Spring', variant: 9,
    pop: 20, housing: 30, stock: { food: 400, wood: 80, stone: 30, gold: 20, iron: 5 },
    counts: { longhouse: 1, farm: 5, road: 70, house: 6, wall: 10 }, milestone: '', capitalName: 'Testhold', hasBlueprint: true,
    wallRing: 24, wallGaps: 5, openGates: 1, openGrass: 10, activeClearings: 0, settlements: 1, aliveClans: 3, hasTenseNeighbor: false,
    tenseOrBorder: false, foe: null, atWar: false, leader: null, roadTarget: null,
  } as unknown as PlanContext;
  const defence = planClanGoals(ctx).find((g) => g.id === 'defence');
  assert.ok(defence?.tasks.includes('wall') && defence.tasks.includes('gatehouse'));
  const done = planClanGoals({ ...ctx, wallGaps: 0, openGates: 0 }).find((g) => g.id === 'defence');
  assert.ok(!done?.tasks.includes('wall'), 'a closed ring needs no more wall');
});

test('no army fords a river where it runs past a rival wall', () => {
  const world = createInitialWorld('vale-101', 'red_ford_crowns');
  const [a, b] = Object.values(world.clans);
  const river = world.grid.flat().find((t) => t.terrain === 'river' && !t.building)!;
  river.ownerClanId = b.id;
  const opts = { moverClanId: a.id, wade: true, army: true };
  assert.ok(Number.isFinite(tileMoveCost(world, river.r, river.c, opts)), 'an open river can be forded');
  const bank = world.grid[river.r + 1]?.[river.c] ?? world.grid[river.r - 1][river.c];
  bank.building = { id: 'w', type: 'wall', clanId: b.id, r: bank.r, c: bank.c, stage: 'complete', progress: 100, hp: 10, maxHp: 10 } as never;
  assert.equal(tileMoveCost(world, river.r, river.c, opts), Infinity, 'the wall walk guards the water');
  assert.ok(Number.isFinite(tileMoveCost(world, river.r, river.c, { moverClanId: a.id, wade: true })), 'a trader may still wade it');
});
