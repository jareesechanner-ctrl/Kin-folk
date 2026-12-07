import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildQueue, planClanGoals, warBudgetFor, type PlanContext } from '../src/sim/clanPlanner';
import { builderCap, farmerQuota, farmerYield, postJobBoard, seasonReserveFor, siteSlots, warriorQuota } from '../src/sim/jobBoard';
import { placeBuilding } from '../src/sim/buildings';
import { assignJobsAndWorkplaces, getClanPeople } from '../src/sim/people';
import { SeededRNG } from '../src/sim/rng';
import type { Clan } from '../src/sim/types';
import { createInitialWorld } from '../src/sim/worldGen';

function firstClan() {
  const world = createInitialWorld('vale-101', 'red_ford_crowns');
  const clan = Object.values(world.clans)[0];
  return { world, clan };
}

test('farmer quota covers what the clan eats, plans on this season when stores are thin', () => {
  const { clan } = firstClan();
  const mean = farmerYield(clan, 1, 0);
  const winter = farmerYield(clan, 0.25, 0);
  const base = { pop: 30, adults: 18, yieldMean: mean };
  const thin = farmerQuota({ ...base, food: 10, yieldNow: winter });
  const thinSummer = farmerQuota({ ...base, food: 10, yieldNow: farmerYield(clan, 1.25, 0) });
  const ample = farmerQuota({ ...base, food: seasonReserveFor(30) * 2, yieldNow: winter });
  const hoard = farmerQuota({ ...base, food: seasonReserveFor(30) * 8, yieldNow: winter });
  assert.ok(thin > thinSummer, 'a thin granary in winter needs more hands than in summer');
  assert.ok(thinSummer * mean * 1.25 >= 30 * 0.28, 'summer farmers feed everyone');
  assert.ok(ample * mean >= 30 * 0.28, 'with a season laid by, the year-round harvest still feeds everyone');
  assert.ok(hoard <= ample, 'a full granary lets the stores carry some of the eating');
  assert.ok(thin <= Math.floor(18 * 0.85), 'the fields never take every adult');
});

test('guardrail: below a season of food, no farmer leaves the fields and every finished farm is worked', () => {
  const { clan } = firstClan();
  clan.stockpile.food = 5;
  const farms = [{ r: 1, c: 1 }, { r: 1, c: 2 }, { r: 1, c: 3 }, { r: 1, c: 4 }, { r: 1, c: 5 }];
  const board = postJobBoard({
    clan, season: 'Summer', totalDays: 1, pop: 12, adults: 8, farmersNow: 6, farms, granaries: 0,
    sites: [{ r: 5, c: 5, slots: 3, priority: 1 }], clearings: [], lumber: [], warPosts: [], home: { r: 3, c: 3 },
    atWar: false, warBudget: 0,
  });
  assert.ok(board.quotas.farmer.min >= 6, 'the six farmers stay');
  assert.ok(board.quotas.farmer.min >= farms.length, 'one per finished farm');
  assert.ok(board.guards.some((g) => g.startsWith('fields held')));
  assert.ok(board.quotas.builder.max <= 8 - board.quotas.farmer.min, 'builders only from hands the fields leave');
});

test('guardrail: never more builders than the open sites can use; a wall that cannot close takes nobody', () => {
  assert.equal(siteSlots({ type: 'wall', stage: 'finishing', progress: 99, hp: 100, maxHp: 160 }, false), 0);
  assert.ok(siteSlots({ type: 'wall', stage: 'finishing', progress: 99, hp: 100, maxHp: 160 }, true) > 0);
  assert.equal(siteSlots({ type: 'house', stage: 'complete', progress: 100, hp: 50, maxHp: 50 }, true), 0);
  assert.equal(builderCap(0, 30, 5, 100), 0, 'no sites, no builders');
  assert.equal(builderCap(3, 30, 5, 100), 3, 'three hands of work, three builders');
  assert.ok(builderCap(20, 30, 5, 0) <= Math.ceil(30 * 0.22), 'Industry sets the share of labour');
  assert.ok(builderCap(20, 30, 5, 100) > builderCap(20, 30, 5, 0), 'industrious clans build with more hands');
  assert.ok(builderCap(20, 10, 9, 100) <= 1, 'never the hands the fields need');
});

test('warriors come from the war budget', () => {
  assert.deepEqual(warriorQuota(20, 0.3, true, false), { min: 6, max: 6 });
  assert.deepEqual(warriorQuota(20, 0.1, false, false), { min: 0, max: 0 }, 'no post in peace, no standing guard');
  assert.equal(warriorQuota(20, 0.1, false, true).min, 0);
  assert.equal(warriorQuota(20, 0.1, false, true).max, 2);
});

test('the allocator: everyone stuck on one site is put back on the fields when the granary runs low', () => {
  const { world, clan } = firstClan();
  const rng = new SeededRNG('jobs');
  const town = Object.values(world.settlements).find((s) => s.clanId === clan.id)!;
  // One building site, and every adult on it
  const spot = world.grid.flat().find((t) => !t.building && t.terrain === 'grassland' && Math.hypot(t.r - town.centerR, t.c - town.centerC) <= 4 &&
    !!placeBuilding(world, t.r, t.c, 'house', clan.id, { free: true }))!;
  const site = spot.building!;
  site.progress = 40;
  const adults = getClanPeople(world, clan.id).filter((p) => p.age >= 16 && p.id !== clan.leaderId);
  for (const p of adults) { p.job = 'builder'; p.workTile = { r: site.r, c: site.c }; }
  clan.stockpile.food = 2;
  assignJobsAndWorkplaces(world, clan, rng);
  const board = clan.jobBoard!;
  const now = getClanPeople(world, clan.id);
  const builders = now.filter((p) => p.job === 'builder').length;
  const farmers = now.filter((p) => p.job === 'farmer').length;
  const slots = board.orders.filter((o) => o.role === 'builder').reduce((a, o) => a + o.slots, 0);
  assert.ok(builders <= slots, `builders ${builders} fit the ${slots} hands the open sites can use`);
  const onSite = now.filter((p) => p.job === 'builder' && p.workTile?.r === site.r && p.workTile?.c === site.c).length;
  assert.ok(onSite <= siteSlots(site, true), `${onSite} on the one house site`);
  assert.ok(farmers >= board.quotas.farmer.min && farmers >= 1, 'the fields are staffed first');
  const farms = world.grid.flat().filter((t) => t.building?.clanId === clan.id && t.building.type === 'farm' && t.building.stage === 'complete');
  for (const f of farms) {
    assert.ok(now.some((p) => p.job === 'farmer' && p.workTile?.r === f.r && p.workTile?.c === f.c), 'no finished farm stands idle');
  }
});

function ctx(over: Partial<PlanContext> = {}, t: Partial<Clan['temperament']> = {}): PlanContext {
  return {
    clanId: 'clan_a', t: { aggression: 50, openness: 50, industry: 50, piety: 50, ambition: 50, loyalty: 50, cunning: 50, ...t },
    culture: { wayOfLife: 'Farmers', values: 'Honour' }, era: 2, stageOrd: 2, season: 'Spring', variant: 9,
    pop: 20, housing: 30, stock: { food: 400, wood: 80, stone: 30, gold: 20, iron: 5 },
    counts: { longhouse: 1, farm: 5, road: 70, house: 6 }, milestone: '', capitalName: 'Testhold', hasBlueprint: true,
    wallRing: 12, openGrass: 10, activeClearings: 0, settlements: 1, aliveClans: 3, hasTenseNeighbor: false,
    tenseOrBorder: false, foe: null, atWar: false, leader: null, roadTarget: null, ...over,
  } as PlanContext;
}

test('planner: beds first, and a thin granary lifts food above era work', () => {
  const crowded = planClanGoals(ctx({ pop: 28, housing: 24, milestone: 'Needs a schoolhouse' }));
  assert.equal(crowded[0].id, 'housing');
  assert.equal(buildQueue(crowded)[0], 'house');
  const hungry = planClanGoals(ctx({ stock: { food: 10, wood: 80, stone: 30, gold: 20, iron: 5 }, counts: { longhouse: 1, farm: 2, road: 70 }, milestone: 'Needs a schoolhouse' }));
  const rank = (id: string) => hungry.findIndex((g) => g.id === id);
  assert.ok(rank('food') < rank('era'), 'food before the next era when the granary is thin');
  assert.ok(buildQueue(hungry).indexOf('farm') < buildQueue(hungry).indexOf('schoolhouse'));
});

test('planner: temperament reorders the town, and the war budget follows aggression', () => {
  const hawk = planClanGoals(ctx({}, { aggression: 90, openness: 20 }));
  const dove = planClanGoals(ctx({}, { aggression: 10, openness: 90 }));
  const at = (goals: ReturnType<typeof planClanGoals>, id: string) => goals.findIndex((g) => g.id === id);
  assert.ok(at(hawk, 'martial') < at(hawk, 'civic'), 'an aggressive clan forges before it builds taverns');
  assert.ok(at(dove, 'civic') < at(dove, 'martial'), 'an open clan does the reverse');
  assert.ok(at(hawk, 'defence') >= 0 && at(dove, 'defence') === -1, 'only the wary clan walls itself in');
  const foe = { name: 'Rivals', state: 'war', opinion: -80 };
  assert.ok(warBudgetFor(ctx({ foe, atWar: true }, { aggression: 90 })) > warBudgetFor(ctx({ foe, atWar: true }, { aggression: 20 })));
  assert.equal(warBudgetFor(ctx({}, { aggression: 90 })), 0, 'no barracks and no foe: no standing army');
  // Wording varies from season to season but the plan does not
  const a = planClanGoals(ctx({ variant: 1 })), b = planClanGoals(ctx({ variant: 2 }));
  assert.deepEqual(a.map((g) => g.id), b.map((g) => g.id));
  const words = new Set(Array.from({ length: 8 }, (_, v) => planClanGoals(ctx({ variant: v })).find((g) => g.id === 'food')!.thought.goal));
  assert.ok(words.size > 1, 'the clan does not say the same thing every season');
});
