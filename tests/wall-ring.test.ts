import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canPlaceBuilding } from '../src/sim/buildings';
import { isGateSite, openGateSites, wallRingTiles } from '../src/sim/cityPlan';
import { zoneAt } from '../src/sim/townBlueprints';
import type { BuildingType, Settlement, TileData, WorldState } from '../src/sim/types';
import { createInitialWorld } from '../src/sim/worldGen';

/** frontier_pioneers on vale-101: the second town is a Ringed Citadel. Its land is widened to cover the ring. */
function citadel(): { world: WorldState; town: Settlement } {
  const world = createInitialWorld('vale-101', 'frontier_pioneers');
  const town = Object.values(world.settlements).find((s) => s.blueprint?.template === 'ringed_citadel')!;
  world.clans[town.clanId].era = 2; // gatehouses belong to the Town & Craft era
  for (let r = town.centerR - 6; r <= town.centerR + 6; r++) {
    for (let c = town.centerC - 6; c <= town.centerC + 6; c++) {
      const t = world.grid[r]?.[c];
      if (t && (!t.ownerClanId || t.ownerClanId === town.clanId)) { t.ownerClanId = town.clanId; t.settlementId = town.id; }
    }
  }
  return { world, town };
}

const put = (world: WorldState, t: TileData, type: BuildingType, clanId: string, settlementId: string) => {
  t.building = { id: `b-${t.r}-${t.c}`, type, clanId, settlementId, r: t.r, c: t.c, stage: 'complete', progress: 100,
    hp: 100, maxHp: 100, builtYear: 1, builtSeason: 'Spring' };
};

test('gatehouses close the streets where they cross the wall ring, not the wall beside them', () => {
  const { world, town } = citadel();
  const gates = openGateSites(world, town, town.clanId);
  assert.ok(gates.length >= 2, `the avenues cross the ring (${gates.length} crossings)`);
  for (const g of gates) {
    assert.equal(zoneAt(town, g.r, g.c), 'R');
    if (g.building) continue;
    assert.ok(canPlaceBuilding(world, g.r, g.c, 'gatehouse', town.clanId).ok, `gate at (${g.r}, ${g.c})`);
  }
  // A wall tile beside a crossing takes a wall, not a gate
  const beside = wallRingTiles(world, town).find((t) => !t.building && gates.some((g) => Math.abs(g.r - t.r) + Math.abs(g.c - t.c) === 1))!;
  assert.ok(beside);
  assert.equal(isGateSite(world, town, beside, town.clanId), false);
  assert.equal(canPlaceBuilding(world, beside.r, beside.c, 'gatehouse', town.clanId).ok, false);
  // Once a gate stands on a crossing it is no longer open
  const g = gates.find((t) => !t.building)!;
  put(world, g, 'gatehouse', town.clanId, town.id);
  assert.equal(openGateSites(world, town, town.clanId).length, gates.length - 1);
});

test('a ringed town keeps its wall line for walls: no towers in it, and a wall replaces a farm left there', () => {
  const { world, town } = citadel();
  const spot = wallRingTiles(world, town).find((t) => !t.building)!;
  assert.equal(canPlaceBuilding(world, spot.r, spot.c, 'watchtower', town.clanId).ok, false);
  put(world, spot, 'farm', town.clanId, town.id);
  assert.ok(canPlaceBuilding(world, spot.r, spot.c, 'wall', town.clanId).ok, 'a wall takes over its own farm in the ring');
  // ...but never another clan's
  const other = Object.values(world.clans).find((c) => c.id !== town.clanId)!;
  put(world, spot, 'farm', other.id, town.id);
  assert.equal(canPlaceBuilding(world, spot.r, spot.c, 'wall', town.clanId).ok, false);
});
