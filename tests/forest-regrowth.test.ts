import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearForBuilding, forestStageOf, GROVE_TIMBER_BONUS, markLogged, roadFlankTrees,
  SEASONS_PER_STAGE, STUMP_TIMBER_BONUS, stepForestRegrowth,
} from '../src/sim/forest';
import type { TileData, WorldState } from '../src/sim/types';

function grid(n = 6): WorldState {
  const g = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c): TileData => ({
    r, c, terrain: 'forest', visualTileId: '', elevation: 1, resource: 'wood',
    resourceAmount: 60, ownerClanId: null, settlementId: null, building: null,
  })));
  return { grid: g } as unknown as WorldState;
}

test('logged forest regrows stumps -> saplings -> young grove -> mature grove', () => {
  const world = grid();
  const t = world.grid[2][2];
  t.terrain = 'grassland';
  markLogged(t);
  assert.equal(forestStageOf(t), 1);
  for (let s = 0; s < SEASONS_PER_STAGE; s++) stepForestRegrowth(world);
  assert.equal(t.forestStage, 2);
  assert.equal(t.terrain, 'grassland');
  for (let s = 0; s < SEASONS_PER_STAGE; s++) stepForestRegrowth(world);
  assert.equal(t.forestStage, 3);
  assert.equal(t.terrain, 'forest', 'a young grove is forest again and can be logged');
  for (let s = 0; s < SEASONS_PER_STAGE * 3; s++) stepForestRegrowth(world);
  assert.equal(t.forestStage, 4);
});

test('natural forest is a seeded mix of young and mature groves', () => {
  const world = grid(10);
  const stages = new Set(world.grid.flat().map(t => forestStageOf(t)));
  assert.deepEqual([...stages].sort(), [3, 4]);
  assert.equal(forestStageOf(world.grid[4][7]), forestStageOf(world.grid[4][7]));
});

test('used tiles do not regrow; cottages and huts clear stumps into timber', () => {
  const world = grid();
  const farmed = world.grid[1][1];
  farmed.terrain = 'grassland';
  markLogged(farmed);
  farmed.building = { type: 'farm' } as TileData['building'];
  for (let s = 0; s < SEASONS_PER_STAGE * 2; s++) stepForestRegrowth(world);
  assert.equal(farmed.forestStage, 1);

  const stumps = world.grid[3][3];
  stumps.terrain = 'grassland';
  markLogged(stumps);
  assert.equal(clearForBuilding(stumps, 'house'), STUMP_TIMBER_BONUS);
  assert.equal(stumps.forestStage, undefined);
  assert.equal(stumps.regrowthHalted, true);
  stumps.building = null;
  for (let s = 0; s < SEASONS_PER_STAGE * 4; s++) stepForestRegrowth(world);
  assert.equal(forestStageOf(stumps), null, 'a cleared hut plot stays clear even if the hut goes');

  const grove = world.grid[4][4];
  assert.equal(clearForBuilding(grove, 'healer_hut'), GROVE_TIMBER_BONUS);
  assert.equal(grove.terrain, 'grassland');
  assert.equal(clearForBuilding(world.grid[5][5], 'lumber_camp'), 0);
  assert.equal(world.grid[5][5].terrain, 'forest');
});

test('roads through forest keep one or two flanking edge trees', () => {
  const world = grid(8);
  for (const t of world.grid.flat()) {
    const trees = roadFlankTrees(t);
    assert.ok(trees.length >= 1 && trees.length <= 2);
    assert.ok(trees.every(n => n === 'edge_pine' || n === 'edge_oak'));
  }
  const open = world.grid[0][0];
  open.terrain = 'grassland';
  assert.deepEqual(roadFlankTrees(open), []);
});
