import assert from 'node:assert/strict';
import { test } from 'node:test';
import { herdFor, roadTours, shipFor, vehiclesOnRoads, wildAnimalFor } from '../src/engine/ambient';
import type { TileData } from '../src/sim/types';

function grid(n: number, terrain: TileData['terrain'] = 'grassland') {
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => ({
    r, c, terrain, building: null as TileData['building'], forestStage: undefined as TileData['forestStage'],
  })));
}
const road = () => ({ type: 'road', stage: 'complete' }) as TileData['building'];

test('wildlife lives in some forest tiles only, and never on built tiles', () => {
  const g = grid(30, 'forest');
  const animals = g.flat().map((t) => wildAnimalFor(t, 'Summer')).filter(Boolean);
  assert.ok(animals.length > 30 && animals.length < 250);
  assert.equal(wildAnimalFor(grid(1, 'grassland')[0][0], 'Summer'), null);
  const built = g[0][0];
  built.building = road();
  assert.equal(wildAnimalFor(built, 'Summer'), null);
  assert.ok(g.flat().every((t) => wildAnimalFor(t, 'Winter') !== 'bear'), 'bears hibernate');
});

test('herds only graze beside a finished farm', () => {
  const g = grid(8);
  assert.ok(g.flat().every((t) => herdFor(t, g) === null));
  g[4][4].building = { type: 'farm', stage: 'complete' } as TileData['building'];
  const herds = g.flat().map((t) => herdFor(t, g)).filter(Boolean);
  assert.ok(herds.length >= 1 && herds.length <= 8);
});

test('ships sail on water only', () => {
  assert.ok(grid(30).flat().every((t) => !shipFor(t)));
  assert.ok(grid(30, 'lake').flat().some((t) => shipFor(t)));
});

test('carts loop a road network one neighbouring tile at a time', () => {
  const g = grid(10);
  for (let c = 1; c < 9; c++) g[5][c].building = road();
  for (let r = 1; r < 5; r++) g[r][4].building = road();
  const tours = roadTours(g);
  assert.equal(tours.length, 1);
  const tour = tours[0];
  assert.deepEqual(tour[0], tour[tour.length - 1]);
  for (let i = 1; i < tour.length; i++) {
    assert.equal(Math.abs(tour[i].r - tour[i - 1].r) + Math.abs(tour[i].c - tour[i - 1].c), 1);
  }
  for (const t of [-0.016, 0, 3.3, 17.9, NaN]) {
    for (const v of vehiclesOnRoads(tours, t)) assert.equal(g[v.tileR][v.tileC].building?.type, 'road');
  }
});
