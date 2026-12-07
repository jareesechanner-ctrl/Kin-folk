import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canPlaceBuilding } from '../src/sim/buildings';
import { BASE_MAP_FALLBACK_SPACING, MIN_TOWN_SPACING, ringOf, wallRingTiles } from '../src/sim/cityPlan';
import { extractionSiteProblem } from '../src/sim/terrainRules';
import { createInitialWorld } from '../src/sim/worldGen';

test('towns start with a paved plaza and two avenues, and stay far apart', () => {
  const world = createInitialWorld();
  const towns = Object.values(world.settlements);
  for (const a of towns) {
    for (const b of towns) {
      if (a !== b) assert.ok(Math.hypot(a.centerR - b.centerR, a.centerC - b.centerC) >= (world.baseMap ? BASE_MAP_FALLBACK_SPACING : MIN_TOWN_SPACING));
    }
    const roads = world.grid.flat().filter((t) => t.building?.type === 'road' && t.building.clanId === a.clanId);
    assert.ok(roads.length >= 6, `${a.name} has a plaza and avenues`);
    // Every road touches another road or the clan seat: no isolated stubs
    for (const t of roads) {
      const joined = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dr, dc]) =>
        ['road', 'longhouse'].includes(world.grid[t.r + dr]?.[t.c + dc]?.building?.type ?? ''));
      assert.ok(joined);
    }
  }
});

test('zoning: houses front a street in the inner ring, farms stay outside, walls grow from gatehouses', () => {
  const world = createInitialWorld();
  const town = Object.values(world.settlements)[0];
  town.blueprint = undefined; // a town without a blueprint keeps the plain ring plan
  const clan = town.clanId;
  const free = (ring: number) => world.grid.flat().filter((t) => ringOf(town, t.r, t.c) === ring);
  for (const t of free(2)) t.terrain = 'grassland';
  const street = free(2).find((t) => !t.building && [[-1, 0], [1, 0], [0, -1], [0, 1]]
    .some(([dr, dc]) => world.grid[t.r + dr]?.[t.c + dc]?.building?.type === 'road'))!;
  assert.equal(canPlaceBuilding(world, street.r, street.c, 'house', clan, true).ok, true);
  assert.equal(canPlaceBuilding(world, street.r, street.c, 'farm', clan, true).ok, false);

  const ring = wallRingTiles(world, town);
  const lone = ring.find((t) => !t.building && t.r !== town.centerR && t.c !== town.centerC);
  if (lone) assert.equal(canPlaceBuilding(world, lone.r, lone.c, 'wall', clan, true).ok, false, 'no lone wall pieces');
});

test('quarries and mines need mountains or rocky hills and a reachable face', () => {
  const world = createInitialWorld();
  const town = Object.values(world.settlements)[0];
  const t = world.grid[town.centerR][town.centerC];
  assert.ok(extractionSiteProblem(world, t.r, t.c));
  const flat = world.grid.flat().find((x) => x.terrain === 'grassland')!;
  assert.match(extractionSiteProblem(world, flat.r, flat.c)!, /carved into mountains/);
});
