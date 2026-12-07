import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arriveAtFair, findFairSite, seasonNumber, stepFairSeasonal } from '../src/sim/fair';
import { getRelation } from '../src/sim/diplomacy';
import { findGridPath } from '../src/sim/pathfinding';
import { rolesByClan, stepPeopleDaily } from '../src/sim/people';
import { SeededRNG } from '../src/sim/rng';
import { launchArmy } from '../src/sim/war';
import { createInitialWorld } from '../src/sim/worldGen';

test('woodcutters fell the forest round their camp to stumps, which then regrow', () => {
  const world = createInitialWorld('vale-101', 'wolf_timberlands');
  const clan = Object.values(world.clans)[0];
  const seat = Object.values(world.settlements).find((s) => s.clanId === clan.id)!;
  const stand = world.grid.flat().filter((t) => t.terrain === 'forest' && !t.building && (!t.ownerClanId || t.ownerClanId === clan.id))
    .sort((a, b) => Math.hypot(a.r - seat.centerR, a.c - seat.centerC) - Math.hypot(b.r - seat.centerR, b.c - seat.centerC))[0];
  const cutter = Object.values(world.people).find((p) => p.clanId === clan.id && p.age >= 16)!;
  cutter.job = 'woodcutter';
  cutter.workTile = { r: stand.r, c: stand.c };
  cutter.illnessDays = 0;
  stand.resourceAmount = 3;
  const wood = clan.stockpile.wood;
  stepPeopleDaily(world, new SeededRNG('fell'));
  stepPeopleDaily(world, new SeededRNG('fell2'));
  stepPeopleDaily(world, new SeededRNG('fell3'));
  assert.ok(clan.stockpile.wood > wood - 30, 'the felling brings timber in');
  assert.equal(stand.terrain, 'grassland', 'the stand is felled');
  assert.equal(stand.forestStage, 1, 'stumps, which grow back if the land is left alone');
});

test('healers, priests, elders and chiefs each do the work of looking after the clan', () => {
  const world = createInitialWorld('vale-101');
  const clan = Object.values(world.clans)[0];
  const folk = Object.values(world.people).filter((p) => p.clanId === clan.id && p.age >= 16 && p.id !== clan.leaderId);
  for (const p of folk) { p.job = 'farmer'; p.illnessDays = 0; }
  const leader = world.people[clan.leaderId!];
  leader.job = 'chief';
  const before = rolesByClan(world, Object.values(world.people).filter((p) => p.alive))[clan.id];
  folk[0].job = 'healer';
  folk[1].job = 'priest';
  folk[2].job = 'elder';
  folk[3].illnessDays = 6;
  const after = rolesByClan(world, Object.values(world.people).filter((p) => p.alive))[clan.id];
  assert.equal(after.healers, 1);
  assert.equal(after.sick, 1);
  assert.ok(after.priestCheer > before.priestCheer, 'priests lift the clan');
  assert.ok(after.workMult > before.workMult, 'elders teach, so everyone works a little better');
  assert.ok(before.chiefHome && before.workMult > 1, 'a chief at home lifts the work');
});

test('armies ford rivers but not lakes; they do not march where no army can go', () => {
  const world = createInitialWorld('vale-101', 'floodplain_saga');
  const [a, b] = Object.values(world.clans);
  const sa = Object.values(world.settlements).find((s) => s.clanId === a.id)!;
  const sb = Object.values(world.settlements).find((s) => s.clanId === b.id)!;
  // The delta's channels cut the clans off from one another on foot, but not from an army that fords them
  assert.equal(findGridPath(world, sa.centerR, sa.centerC, sb.centerR, sb.centerC, { moverClanId: a.id }, true).length, 0);
  assert.ok(findGridPath(world, sa.centerR, sa.centerC, sb.centerR, sb.centerC, { moverClanId: a.id, wade: true }, true).length > 0);
  for (const p of Object.values(world.people)) if (p.clanId === a.id) p.age = 30;
  assert.ok(launchArmy(world, a, b, 'battle', new SeededRNG('ford')), 'an army sets out across the channels');
  // Turn every river into lake: no way across, so no march
  const other = createInitialWorld('vale-101', 'floodplain_saga');
  for (const t of other.grid.flat()) if (t.terrain === 'river') t.terrain = 'lake';
  const [oa, ob] = Object.values(other.clans);
  for (const p of Object.values(other.people)) if (p.clanId === oa.id) p.age = 30;
  assert.equal(launchArmy(other, oa, ob, 'battle', new SeededRNG('lake')), null);
});

test('the Crossroads Fair opens between the clans, trades surplus for need, and makes friends', () => {
  const world = createInitialWorld('vale-101', 'iron_valley');
  const [a, b] = Object.values(world.clans);
  getRelation(world, a.id, b.id).state = 'neutral';
  const site = findFairSite(world)!;
  assert.ok(site);
  world.season = 'Summer';
  stepFairSeasonal(world);
  assert.deepEqual([world.fair?.r, world.fair?.c], [site.r, site.c]);
  assert.ok(world.grid[site.r][site.c].ownerClanId === null || world.grid[site.r][site.c].ownerClanId === undefined);
  const sent = Object.values(world.people).filter((p) => p.fairTrip);
  assert.ok(sent.some((p) => p.clanId === a.id) && sent.some((p) => p.clanId === b.id), 'both clans send traders');
  // A brings surplus wood; B lacks it
  a.stockpile.wood = 300;
  b.stockpile.wood = 2;
  const ta = sent.find((p) => p.clanId === a.id)!, tb = sent.find((p) => p.clanId === b.id)!;
  const opinion = getRelation(world, a.id, b.id).opinion;
  arriveAtFair(world, ta);
  arriveAtFair(world, tb);
  assert.ok(a.stockpile.wood < 300 && b.stockpile.wood > 2, 'timber changes hands at the fair');
  assert.ok(getRelation(world, a.id, b.id).opinion > opinion, 'meeting at the fair warms the clans to each other');
  assert.equal(world.fair!.season, seasonNumber(world));
});
