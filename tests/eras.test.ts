import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canPlaceBuilding } from '../src/sim/buildings';
import { eraProblem, maxWallTier, nextEraProblem, updateClanEras } from '../src/sim/eras';
import { getClanPeople } from '../src/sim/people';
import type { BuildingType, WorldState } from '../src/sim/types';
import { getClanUnitType } from '../src/sim/war';
import { createInitialWorld } from '../src/sim/worldGen';

test('buildings, walls and cavalry wait for their era', () => {
  assert.equal(eraProblem({ era: 1 }, 'farm'), null);
  assert.equal(eraProblem({ era: 1 }, 'quarry'), null);
  assert.match(eraProblem({ era: 1 }, 'mine')!, /Town & Craft/);
  assert.equal(eraProblem({ era: 2 }, 'gatehouse'), null);
  assert.equal(eraProblem({ era: 2 }, 'schoolhouse'), null);
  assert.match(eraProblem({ era: 2 }, 'scriptorium')!, /Kingdom & Siege/);
  assert.match(eraProblem({ era: 3 }, 'alchemist')!, /High & Arcane/);
  assert.equal(eraProblem({ era: 4 }, 'alchemist'), null);
  assert.deepEqual([1, 2, 3, 4].map((era) => maxWallTier({ era: era as 1 | 2 | 3 | 4 })), [1, 2, 3, 3]);

  const world = createInitialWorld();
  const clan = Object.values(world.clans)[0];
  clan.culture.wayOfLife = 'Herders';
  clan.era = 2;
  assert.equal(getClanUnitType(world, clan), 'Spear Levy');
  clan.era = 3;
  assert.equal(getClanUnitType(world, clan), 'Mounted Riders');
});

/** Copy the clan's first person until it has `n` living members. */
function growTo(world: WorldState, clanId: string, n: number) {
  const base = getClanPeople(world, clanId)[0];
  for (let i = getClanPeople(world, clanId).length; i < n; i++) {
    world.people[`clone-${i}`] = { ...base, id: `clone-${i}` };
  }
}

function finish(world: WorldState, clanId: string, type: BuildingType, extra: Record<string, unknown> = {}) {
  const t = world.grid.flat().find((x) => !x.building && x.terrain === 'grassland')!;
  t.building = {
    id: `${type}-${t.r}-${t.c}`, type, clanId, settlementId: 'x', r: t.r, c: t.c, stage: 'complete',
    progress: 100, hp: 100, maxHp: 100, builtYear: 1, builtSeason: 'Spring', ...extra,
  } as never;
}

test('eras are earned one milestone set at a time and never lost', () => {
  const world = createInitialWorld();
  const clan = Object.values(world.clans)[0];
  clan.era = undefined;
  for (const p of getClanPeople(world, clan.id).slice(5)) p.alive = false;
  updateClanEras(world);
  assert.equal(clan.era, undefined);
  assert.match(nextEraProblem(world, clan)!, /Needs 15 people/);

  // Era 2: 15 people, food to spare, a lumber camp or quarry
  growTo(world, clan.id, 15);
  clan.stockpile.food = 15 * 40;
  clan.lastSeasonSurplus = 10;
  assert.match(nextEraProblem(world, clan)!, /lumber camp or quarry/);
  finish(world, clan.id, 'lumber_camp');
  updateClanEras(world);
  assert.equal(clan.era, 2);

  // Only one era per update, even with everything for era 3 at hand
  growTo(world, clan.id, 30);
  finish(world, clan.id, 'schoolhouse');
  finish(world, clan.id, 'wall', { wallTier: 2 });
  clan.stockpile.iron = 20;
  assert.equal(nextEraProblem(world, clan), null);
  updateClanEras(world);
  assert.equal(clan.era, 3);
  updateClanEras(world);
  assert.equal(clan.era, 3, 'era 4 still needs a scriptorium, a castle and gold');
  // A kingdom must hold its era for a decade before the High & Arcane era can begin
  assert.match(nextEraProblem(world, clan)!, /10 more years as a kingdom/);
  world.year += 10;
  assert.match(nextEraProblem(world, clan)!, /50 people/);
  world.year -= 10;

  // Losing people does not lose the era
  for (const p of getClanPeople(world, clan.id).slice(3)) p.alive = false;
  updateClanEras(world);
  assert.equal(clan.era, 3);

  // An era-1 clan cannot sink a deep mine even on good rock
  clan.era = 1;
  const rock = world.grid.flat().find((t) => t.terrain === 'mountains' && !t.building)!;
  assert.equal(canPlaceBuilding(world, rock.r, rock.c, 'mine', clan.id).ok, false);
});
