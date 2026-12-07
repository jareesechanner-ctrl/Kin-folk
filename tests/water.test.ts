import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canPlaceBuilding, placeBuilding } from '../src/sim/buildings';
import { assignJobsAndWorkplaces } from '../src/sim/people';
import { SeededRNG } from '../src/sim/rng';
import { stepDay } from '../src/sim/simulation';
import type { WorldState } from '../src/sim/types';
import { launchArmy } from '../src/sim/war';
import { clanDocks, dockSiteOk, fishCatch, FISHERS_PER_DOCK, fishingWaterBeside, harbourSites, WINTER_CATCH } from '../src/sim/water';
import { createInitialWorld } from '../src/sim/worldGen';

/** A dock for the clan on the bank nearest its capital. */
function dockFor(world: WorldState, clanId: string) {
  const seat = Object.values(world.settlements).find((s) => s.clanId === clanId && s.isCapital)!;
  const banks = world.grid.flat()
    .filter((t) => !t.building && dockSiteOk(world, t.r, t.c) && fishingWaterBeside(world, t.r, t.c))
    .sort((a, b) => Math.hypot(a.r - seat.centerR, a.c - seat.centerC) - Math.hypot(b.r - seat.centerR, b.c - seat.centerC));
  for (const t of banks) {
    const dock = placeBuilding(world, t.r, t.c, 'docks', clanId, { instant: true, free: true });
    if (dock) return dock;
  }
  throw new Error(`no bank for a dock near ${seat.name}`);
}

test('docks stand on a riverbank or lakeshore, never inland', () => {
  const world = createInitialWorld('vale-101', 'red_ford_crowns');
  const clan = Object.values(world.clans)[0];
  const bank = world.grid.flat().find((t) => t.terrain === 'grassland' && fishingWaterBeside(world, t.r, t.c))!;
  const inland = world.grid.flat().find((t) => t.terrain === 'grassland' && !dockSiteOk(world, t.r, t.c))!;
  assert.equal(dockSiteOk(world, bank.r, bank.c), true, 'a riverbank takes a dock');
  assert.equal(dockSiteOk(world, inland.r, inland.c), false);
  assert.match(canPlaceBuilding(world, inland.r, inland.c, 'docks', clan.id, true).reason ?? '', /river or lake/);
  // A town with the river at hand and no dock wants one
  assert.ok(harbourSites(world, Object.values(world.clans).find((c) => harbourSites(world, c.id).length)!.id).length > 0);
});

test('fishers row out from the dock, a few to each, and bring in fish (less in winter)', () => {
  const world = createInitialWorld('vale-101', 'floodplain_saga');
  const clan = Object.values(world.clans)[0];
  const dock = dockFor(world, clan.id);
  const water = fishingWaterBeside(world, dock.r, dock.c)!;
  clan.culture.wayOfLife = 'Seafarers';
  clan.stockpile.food = 5000; // no hunger: the job board leaves workers free to choose
  let fishers = 0;
  for (let i = 0; i < 6; i++) {
    assignJobsAndWorkplaces(world, clan, new SeededRNG(`fish${i}`));
    fishers = Object.values(world.people).filter((p) => p.alive && p.clanId === clan.id && p.job === 'fisher').length;
    if (fishers) break;
  }
  assert.ok(fishers > 0 && fishers <= FISHERS_PER_DOCK * clanDocks(world, clan.id).length, `${fishers} fishers for one dock`);
  const fisher = Object.values(world.people).find((p) => p.clanId === clan.id && p.job === 'fisher')!;
  assert.deepEqual(fisher.workTile, { r: water.r, c: water.c }, 'the fisher works the water beside the dock');
  world.season = 'Summer';
  const summer = fishCatch(world, 1, false);
  world.season = 'Winter';
  assert.equal(fishCatch(world, 1, false), summer * WINTER_CATCH);
});

test('settlers found a fishing village on the riverbank, with its landing built', () => {
  const world = createInitialWorld('vale-101', 'red_ford_crowns');
  for (let d = 0; d < 120 * 3 && !world.events.some((e) => /fishing village/.test(e.title)); d++) stepDay(world);
  const ev = world.events.find((e) => /fishing village/.test(e.title));
  assert.ok(ev, 'a fishing village is founded within three years');
  const village = Object.values(world.settlements).find((s) => ev!.title.endsWith(s.name))!;
  assert.ok(clanDocks(world, village.clanId).some((d) => Math.hypot(d.r - village.centerR, d.c - village.centerC) <= 3));
});

test('with docks at both ends a war band sails by longship', () => {
  const world = createInitialWorld('vale-101', 'floodplain_saga');
  const [a, b] = Object.values(world.clans);
  dockFor(world, a.id);
  dockFor(world, b.id);
  for (const p of Object.values(world.people)) if (p.clanId === a.id) p.age = 30;
  const army = launchArmy(world, a, b, 'raid', new SeededRNG('sail'))!;
  assert.ok(army);
  assert.equal(army.byWater, true);
  assert.equal(world.grid[army.r][army.c].building?.type, 'docks', 'the raiders put out from their own docks');
  assert.ok(world.events.some((e) => /longships sail/.test(e.title)));
  // A siege host with its engines goes by land
  const siege = launchArmy(world, a, b, 'siege', new SeededRNG('land'));
  assert.ok(!siege?.byWater);
});
