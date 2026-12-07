import assert from 'node:assert/strict';
import { test } from 'node:test';
import { declareWar, getRelation, makePeace, endSupportingWars, stepDiplomacySeasonal } from '../src/sim/diplomacy';
import { SeededRNG } from '../src/sim/rng';
import type { ArmyGroup, WorldState } from '../src/sim/types';
import { launchArmy } from '../src/sim/war';
import { BURN_OUT_DAYS, chooseCommander, commanderStyle, creditCommander, tallyLine, WARLORD_WINS } from '../src/sim/warCampaign';
import { createInitialWorld } from '../src/sim/worldGen';

const ally = (world: WorldState, a: string, b: string) => {
  const rel = getRelation(world, a, b);
  rel.state = 'allied';
  rel.treaties.push({ id: `t-${a}-${b}`, type: 'alliance', startYear: 1, startSeason: 'Spring', durationSeasons: 40 });
};

test('each army is led by its most seasoned fighter, whose temper shapes the fight and who can become a Warlord', () => {
  const world = createInitialWorld('vale-101', 'iron_valley');
  const [a, b] = Object.values(world.clans);
  for (const p of Object.values(world.people)) if (p.clanId === a.id) { p.age = 30; p.traits = ['Kind', 'Loyal'] as never; }
  const veteran = Object.values(world.people).find((p) => p.clanId === a.id && p.id !== a.leaderId)!;
  veteran.kills = 6;
  veteran.traits = ['Brave', 'Loyal'] as never;
  assert.equal(chooseCommander(Object.values(world.people).filter((p) => p.clanId === a.id))?.id, veteran.id);
  const army = launchArmy(world, a, b, 'battle', new SeededRNG('cmd')) as ArmyGroup;
  assert.equal(army.commanderId, veteran.id);
  assert.equal(commanderStyle(world, army)?.mult, 1.12, 'a Brave commander leads from the front');
  for (let i = 0; i < WARLORD_WINS; i++) creditCommander(world, army, 'Oakhaven');
  assert.equal(veteran.notableTitle, 'Warlord');
  veteran.alive = false;
  assert.equal(commanderStyle(world, army), null, 'a fallen commander leads no more');
});

test('allies answer the call to arms, or break the pact, and lay down arms when the war ends', () => {
  const world = createInitialWorld('vale-101', 'iron_valley');
  const [a, b, c] = Object.values(world.clans);
  ally(world, b.id, c.id);
  declareWar(world, a.id, b.id, 'Rivalry & territorial ambition');
  const support = getRelation(world, c.id, a.id);
  assert.equal(support.state === 'war' || support.state === 'blood_feud', true, `${c.name} marches beside ${b.name}`);
  assert.equal(support.warGoal?.inSupportOf, b.id);
  assert.equal(support.warGoal?.claimantId, c.id);
  makePeace(world, a.id, b.id);
  endSupportingWars(world, a.id, b.id);
  assert.equal(['war', 'blood_feud'].includes(getRelation(world, c.id, a.id).state), false, 'the ally lays down arms');

  // An ally bled too thin to fight stands aside, and the alliance is broken
  const other = createInitialWorld('vale-101', 'iron_valley');
  const [oa, ob, oc] = Object.values(other.clans);
  ally(other, ob.id, oc.id);
  for (const p of Object.values(other.people)) if (p.clanId === oc.id && p.age >= 16) p.alive = false;
  declareWar(other, oa.id, ob.id, 'Rivalry & territorial ambition');
  assert.equal(['war', 'blood_feud'].includes(getRelation(other, oc.id, oa.id).state), false);
  assert.equal(getRelation(other, ob.id, oc.id).treaties.some((t) => t.type === 'alliance'), false);
});

test('a war with no battle for two years burns out, and its tally is told', () => {
  const world = createInitialWorld('vale-101', 'iron_valley');
  const [a, b] = Object.values(world.clans);
  declareWar(world, a.id, b.id, 'The Ore War');
  const rel = getRelation(world, a.id, b.id);
  assert.equal(rel.warGoal?.name, 'the Ore War');
  rel.warGoal!.tally = { battles: 3, dead: { [a.id]: 4, [b.id]: 6 } };
  assert.match(tallyLine(world, rel.warGoal!), /^The Ore War lasted 1 year and 3 battles; .+ lost 4, .+ lost 6\.$/);
  world.totalDays += BURN_OUT_DAYS;
  stepDiplomacySeasonal(world, new SeededRNG('burn'));
  assert.equal(['war', 'blood_feud'].includes(getRelation(world, a.id, b.id).state), false);
  assert.ok(world.events.some((e) => /burns out/.test(e.title) && /Ore War lasted/.test(e.description)));
});

test('few armies march in winter', async () => {
  const { evaluateClanAi } = await import('../src/sim/clanAi');
  const world = createInitialWorld('vale-101', 'iron_valley');
  const [a, b] = Object.values(world.clans);
  a.temperament.aggression = 60;
  declareWar(world, a.id, b.id, 'Rivalry & territorial ambition');
  world.season = 'Winter';
  const rng = new SeededRNG('snow');
  for (let i = 0; i < 20; i++) evaluateClanAi(world, a, rng);
  assert.equal(world.armies.filter((x) => x.clanId === a.id).length, 0);
});
