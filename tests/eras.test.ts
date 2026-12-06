import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canPlaceBuilding } from '../src/sim/buildings';
import { eraProblem, maxWallTier, updateClanEras } from '../src/sim/eras';
import { getClanUnitType } from '../src/sim/war';
import { createInitialWorld } from '../src/sim/worldGen';

test('buildings, walls and cavalry wait for their era', () => {
  assert.equal(eraProblem({ era: 1 }, 'farm'), null);
  assert.match(eraProblem({ era: 1 }, 'quarry')!, /Town & Craft/);
  assert.equal(eraProblem({ era: 2 }, 'gatehouse'), null);
  assert.match(eraProblem({ era: 2 }, 'monument')!, /Kingdom & Siege/);
  assert.deepEqual([1, 2, 3].map((era) => maxWallTier({ era: era as 1 | 2 | 3 })), [1, 2, 3]);

  const world = createInitialWorld();
  const clan = Object.values(world.clans)[0];
  clan.culture.wayOfLife = 'Herders';
  clan.era = 2;
  assert.equal(getClanUnitType(world, clan), 'Spear Levy');
  clan.era = 3;
  assert.equal(getClanUnitType(world, clan), 'Mounted Riders');
});

test('eras are earned from settlements and never lost', () => {
  const world = createInitialWorld();
  const clan = Object.values(world.clans)[0];
  const town = Object.values(world.settlements).find((s) => s.clanId === clan.id)!;
  clan.era = undefined;
  town.stage = 'Hamlet';
  updateClanEras(world);
  assert.equal(clan.era, undefined);
  town.stage = 'Village';
  updateClanEras(world);
  assert.equal(clan.era, 2);
  town.stage = 'Hamlet';
  updateClanEras(world);
  assert.equal(clan.era, 2);
  // An era-1 clan cannot open a quarry even on good rock
  clan.era = 1;
  const rock = world.grid.flat().find((t) => t.terrain === 'mountains')!;
  assert.equal(canPlaceBuilding(world, rock.r, rock.c, 'quarry', clan.id).ok, false);
});
