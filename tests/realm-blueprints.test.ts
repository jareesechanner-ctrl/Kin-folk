import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BASE_MAPS, baseMapForStory } from '../src/sim/baseMaps';
import { canPlaceBuilding, canUpgradeWall } from '../src/sim/buildings';
import { WALL_TIERS } from '../src/sim/constants';
import { bestPath, raiseLandDispute, resolveLandDispute, scoreDispute, stepLandDisputesSeasonal } from '../src/sim/landDisputes';
import { ABANDON_GRACE_DAYS, abandonClanLand, checkUnviable, landClaimableBy, RUINS_DECAY_DAYS, stepLandSuccession, UNVIABLE_DAYS } from '../src/sim/lifecycle';
import { getClanPeople } from '../src/sim/people';
import { realmProgress } from '../src/sim/realmGoal';
import { SeededRNG } from '../src/sim/rng';
import { blueprintSlots, TEMPLATES, templateZones, zoneAt } from '../src/sim/townBlueprints';
import type { StorySeedId, WorldState } from '../src/sim/types';
import { createInitialWorld } from '../src/sim/worldGen';
import { eraDefencePiece } from '../src/engine/stitchSprites';

const STORIES: [StorySeedId, string][] = [
  ['red_ford_crowns', 'twin_fords'], ['iron_valley', 'iron_basin'], ['floodplain_saga', 'sunken_reach'],
  ['wolf_timberlands', 'elderwood_pact'], ['long_winter', 'frostborn_pass'], ['frontier_pioneers', 'crossroads_ashes'],
];

test('six story base maps: each story gets its map, three clans and its own landmark ground', () => {
  assert.equal(Object.keys(BASE_MAPS).length, 6);
  for (const [story, id] of STORIES) {
    assert.equal(baseMapForStory(story)?.id, id, story);
    const world = createInitialWorld('vale-101', story);
    assert.equal(world.baseMap, id);
    assert.equal(Object.values(world.clans).length, 3, `${story} has three clans`);
    const grid = world.grid.flat();
    if (id === 'crossroads_ashes' || id === 'elderwood_pact' || id === 'sunken_reach') assert.ok(grid.some((t) => t.ruin), `${id} has ruins`);
    if (id === 'frostborn_pass') assert.ok(grid.some((t) => t.snowbound), 'the pass is snowbound');
    if (id === 'iron_basin') assert.ok(grid.some((t) => t.massifSpan === 3), 'the Motherlode is a great massif');
    // Every town sits on buildable, dry ground
    for (const s of Object.values(world.settlements)) assert.ok(!['river', 'lake', 'coast', 'mountains'].includes(world.grid[s.centerR][s.centerC].terrain));
  }
});

test('realm progress counts roads, eras and the landmark and stays within 0..100', () => {
  const world = createInitialWorld('vale-101', 'red_ford_crowns');
  const p = realmProgress(world);
  assert.equal(p.pairs, 3);
  assert.ok(p.total >= 0 && p.total <= 100);
  assert.ok(p.eras > 0, 'every clan starts in Era 1 of 4');
  assert.equal(p.landmark, 0, 'no bridges yet at the Twin Fords');
});

test('blueprints: six templates, a keep at the centre, rotation turns the plan, roads join the keep', () => {
  assert.equal(Object.keys(TEMPLATES).length, 6);
  for (const id of Object.keys(TEMPLATES) as (keyof typeof TEMPLATES)[]) {
    const z = templateZones(id);
    const mid = 5; // the keep cell of the 12x12 plan
    assert.equal(z[mid][mid], 'K', `${id} keeps its centre`);
    // Every road cell reaches the keep through road/keep cells
    const seen = new Set<string>([`${mid},${mid}`]);
    const stack = [[mid, mid]];
    while (stack.length) {
      const [y, x] = stack.pop()!;
      for (const [dy, dx] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const ny = y + dy, nx = x + dx, k = `${ny},${nx}`;
        if (seen.has(k) || !['R', 'K'].includes(z[ny]?.[nx] ?? '')) continue;
        seen.add(k); stack.push([ny, nx]);
      }
    }
    z.forEach((row, y) => row.forEach((code, x) => { if (code === 'R') assert.ok(seen.has(`${y},${x}`), `${id} road ${y},${x} joins the keep`); }));
  }
  const town = { centerR: 10, centerC: 10, blueprint: { template: 'riverfront_quay' as const, rot: 0 as const } };
  const turned = { ...town, blueprint: { template: 'riverfront_quay' as const, rot: 1 as const } };
  const a = [...Array(13)].map((_, i) => zoneAt(town, 4 + i, 13)).join('');
  const b = [...Array(13)].map((_, i) => zoneAt(turned, 4 + i, 13)).join('');
  assert.notEqual(a, b, 'a quarter turn changes the plan');
  assert.equal(zoneAt(town, 30, 30), null);
});

test('blueprint zoning: houses go on housing plots, farms do not, and far plots wait for the border', () => {
  const world = createInitialWorld('vale-101', 'red_ford_crowns');
  const town = Object.values(world.settlements)[0];
  assert.ok(town.blueprint, 'founded towns get a blueprint');
  const slots = blueprintSlots(world, town);
  const housing = slots.filter((s) => s.zone === 'H');
  assert.ok(housing.length > 0);
  for (const { tile } of housing) {
    const farm = canPlaceBuilding(world, tile.r, tile.c, 'farm', town.clanId);
    assert.equal(farm.ok, false, 'no farm on a housing plot');
  }
  const unowned = housing.find(({ tile }) => !tile.ownerClanId &&
    ![[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dr, dc]) => world.grid[tile.r + dr]?.[tile.c + dc]?.ownerClanId === town.clanId));
  if (unowned) assert.equal(canPlaceBuilding(world, unowned.tile.r, unowned.tile.c, 'house', town.clanId).ok, false, 'border-gated');
});

function deadClanWorld(): { world: WorldState; fallenId: string; heirId: string; otherId: string } {
  const world = createInitialWorld('vale-101', 'red_ford_crowns');
  const [fallen, heir, other] = Object.values(world.clans);
  abandonClanLand(world, fallen, heir.id);
  fallen.alive = false;
  return { world, fallenId: fallen.id, heirId: heir.id, otherId: other.id };
}

test('land succession: abandoned (heir only) -> ruins with salvage -> free', () => {
  const { world, fallenId, heirId, otherId } = deadClanWorld();
  const tile = world.grid.flat().find((t) => t.formerOwner === fallenId && t.building && t.building.type !== 'road' && t.building.type !== 'bridge')!;
  const road = world.grid.flat().find((t) => t.formerOwner === fallenId && t.building?.type === 'road')!;
  assert.equal(tile.landState, 'abandoned');
  assert.ok(landClaimableBy(tile, heirId));
  assert.ok(!landClaimableBy(tile, otherId));
  world.totalDays += ABANDON_GRACE_DAYS;
  stepLandSuccession(world);
  assert.equal(tile.landState, 'ruins');
  assert.ok(tile.building?.breached && (tile.salvage ?? 0) > 0);
  assert.ok(landClaimableBy(tile, otherId), 'after the grace window anyone may claim');
  world.totalDays += RUINS_DECAY_DAYS;
  tile.ownerClanId = undefined;
  stepLandSuccession(world);
  assert.equal(tile.landState, undefined);
  assert.equal(tile.building, null);
  // The old clan's street outlives it as an old road
  if (road) { assert.equal(road.building, null); assert.equal(road.ancientRoad, 'dirt'); }
});

test('a clan of two or fewer, or with no adult, is unviable after two years', () => {
  const world = createInitialWorld('vale-101', 'red_ford_crowns');
  const clan = Object.values(world.clans)[0];
  assert.equal(checkUnviable(world, clan), false);
  const folk = getClanPeople(world, clan.id);
  for (const p of folk.slice(2)) p.alive = false;
  assert.equal(checkUnviable(world, clan), false, 'the clock starts');
  world.totalDays += UNVIABLE_DAYS;
  assert.equal(checkUnviable(world, clan), true);
});

test('land disputes: war is gated, marriage needs a pair, a land pact cedes open land', () => {
  const world = createInitialWorld('vale-101', 'red_ford_crowns');
  const [a, b] = Object.values(world.clans);
  const theirs = world.grid.flat().find((t) => t.ownerClanId === b.id && !t.building)!;
  const d = raiseLandDispute(world, a.id, b.id, theirs, 'road')!;
  assert.ok(d);
  assert.equal(raiseLandDispute(world, a.id, b.id, theirs, 'road'), null, 'one open dispute per pair');
  const s = scoreDispute(world, d);
  assert.equal(s.war, null, 'young clans are too small for war');
  assert.ok(s.gateReason);
  assert.notEqual(bestPath(s), 'war');
  // A rich, friendly claimant gets its land pact
  a.stockpile.gold = 200; a.stockpile.stone = 100;
  world.relations[Object.keys(world.relations).find((k) => k.includes(a.id) && k.includes(b.id))!].opinion = 60;
  const text = resolveLandDispute(world, d.id, 'negotiate', new SeededRNG('t'), true);
  assert.equal(d.status, 'pact', text);
  assert.equal(world.grid[theirs.r][theirs.c].ownerClanId, a.id, 'the tile is ceded');
  assert.ok(world.chronicle.some((c) => c.title === 'A Land Pact'));
});

test('a Border Siege that is won seizes the disputed land', () => {
  const world = createInitialWorld('vale-101', 'red_ford_crowns');
  const [a, b] = Object.values(world.clans);
  const theirs = world.grid.flat().find((t) => t.ownerClanId === b.id && !t.building)!;
  const d = raiseLandDispute(world, a.id, b.id, theirs, 'road')!;
  resolveLandDispute(world, d.id, 'war', new SeededRNG('w'), true);
  assert.equal(d.status, 'war');
  world.battleReports.push({ attackerClanId: a.id, defenderClanId: b.id, winnerClanId: a.id, totalDays: world.totalDays } as never);
  stepLandDisputesSeasonal(world, new SeededRNG('w2'));
  assert.equal(d.status, 'seized');
  assert.equal(world.grid[theirs.r][theirs.c].ownerClanId, a.id);
});

test('era defences: palisade in Era 1, concrete in Era 4, and walls upgrade to tier 4', () => {
  assert.deepEqual(eraDefencePiece('wall', 1, 'r'), ['pal4', 'wall_r']);
  assert.deepEqual(eraDefencePiece('wall', 4, 'corner'), ['con4', 'bunker']);
  assert.deepEqual(eraDefencePiece('gatehouse', 4, 'r'), ['con4', 'gate']);
  assert.deepEqual(eraDefencePiece('watchtower', 3, 'r', true), ['etowers', 'era3']);
  assert.equal(eraDefencePiece('wall', 2, 'r'), null, 'stone walls keep their own art');
  assert.ok(WALL_TIERS[4].defenseBonus > WALL_TIERS[3].defenseBonus);
  assert.equal(typeof canUpgradeWall, 'function');
});
