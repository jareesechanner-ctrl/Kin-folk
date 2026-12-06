import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errandFor, ROUND_DAYS } from '../src/sim/errands';
import { findGridPath } from '../src/sim/pathfinding';
import type { TileData, WorldState } from '../src/sim/types';

test('a working round: five days at work, a day in town, two at home', () => {
  const p = { id: 'person_7', job: 'farmer' as const, age: 30 };
  const days = Array.from({ length: ROUND_DAYS }, (_, d) => errandFor(p, d));
  assert.equal(days.filter((e) => e === 'work').length, 5);
  assert.equal(days.filter((e) => e === 'town').length, 1);
  assert.equal(days.filter((e) => e === 'home').length, 2);
  const child = Array.from({ length: ROUND_DAYS }, (_, d) => errandFor({ id: 'c', job: 'child', age: 6 }, d));
  assert.ok(!child.includes('work') && child.includes('town'));
});

test('street-keeping walkers follow the road instead of cutting across fields', () => {
  const n = 7;
  const grid = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c): TileData => ({
    r, c, terrain: 'grassland', visualTileId: '', elevation: 1, resource: null, resourceAmount: 0,
    ownerClanId: null, settlementId: null, building: null,
  })));
  // An L-shaped road: down column 0, then along row 6
  const road = (r: number, c: number) => { grid[r][c].building = { type: 'road', stage: 'complete' } as TileData['building']; };
  for (let r = 0; r < n; r++) road(r, 0);
  for (let c = 0; c < n; c++) road(6, c);
  const world = { grid, gridSize: n, armies: [], people: {} } as unknown as WorldState;
  const direct = findGridPath(world, 0, 0, 6, 6);
  const onStreets = findGridPath(world, 0, 0, 6, 6, { streets: true });
  const roadShare = (path: { r: number; c: number }[]) =>
    path.filter((p) => grid[p.r][p.c].building?.type === 'road').length / path.length;
  assert.ok(roadShare(onStreets) === 1, 'the whole walk is on the road');
  assert.ok(roadShare(onStreets) >= roadShare(direct));
});
