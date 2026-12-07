import { DAYS_PER_YEAR } from './constants';
import { burntOut, tallyLine } from './warCampaign';
import { findGridPath } from './pathfinding';
import { chooseWarGoal, SPENT_FIGHTERS } from './warGoals';
import { checkBreakaways } from './realm';
import { hasTouchingBorder, updateSettlementStages, updateTerritory } from './buildings';
import { addEvent, getClanPeople, nextId } from './people';
import { SeededRNG } from './rng';
import {
  Clan,
  DiplomaticRelation,
  DiplomaticState,
  OpinionReason,
  WorldState,
} from './types';

/** Days a clan rests after a war ends before it starts a new rivalry war (two years). */
export const WAR_REST_DAYS = DAYS_PER_YEAR * 2;

export function relationKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function getRelation(world: WorldState, clanA: string, clanB: string): DiplomaticRelation {
  const key = relationKey(clanA, clanB);
  let rel = world.relations[key];
  if (!rel) {
    const [a, b] = clanA < clanB ? [clanA, clanB] : [clanB, clanA];
    rel = {
      clanA: a,
      clanB: b,
      opinion: 0,
      state: 'unknown',
      reasons: [],
      treaties: [],
      lastActionYear: world.year,
    };
    world.relations[key] = rel;
  }
  return rel;
}

export function adjustRelationReason(
  rel: DiplomaticRelation,
  label: string,
  delta: number,
  replaceSameLabel = false
) {
  if (replaceSameLabel) {
    const existing = rel.reasons.find((r) => r.label === label);
    if (existing) {
      existing.delta = delta;
      recomputeOpinion(rel);
      return;
    }
  }
  const existing = rel.reasons.find((r) => r.label === label);
  if (existing && !replaceSameLabel) {
    existing.delta += delta;
  } else {
    rel.reasons.push({ label, delta });
  }
  if (rel.reasons.length > 10) {
    rel.reasons.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
    rel.reasons.length = 10;
  }
  recomputeOpinion(rel);
}

export function removeReason(rel: DiplomaticRelation, label: string) {
  rel.reasons = rel.reasons.filter((r) => r.label !== label);
  recomputeOpinion(rel);
}

export function recomputeOpinion(rel: DiplomaticRelation) {
  const sum = rel.reasons.reduce((s, r) => s + r.delta, 0);
  rel.opinion = Math.max(-100, Math.min(100, sum));

  if (rel.state === 'war' || rel.state === 'blood_feud') {
    if (rel.opinion <= -75) rel.state = 'blood_feud';
    return;
  }

  const hasAlliance = rel.treaties.some((t) => t.type === 'alliance');
  if (hasAlliance && rel.opinion >= 20) {
    rel.state = 'allied';
    return;
  }

  if (rel.state === 'unknown') return;

  if (rel.opinion >= 35) rel.state = 'friendly';
  else if (rel.opinion >= -10) rel.state = 'neutral';
  else if (rel.opinion >= -40) rel.state = 'tense';
  else rel.state = 'rival';
}

export function distanceBetweenClans(world: WorldState, clanA: string, clanB: string): number {
  const sA = Object.values(world.settlements).filter((s) => s.clanId === clanA);
  const sB = Object.values(world.settlements).filter((s) => s.clanId === clanB);
  let best = Infinity;
  for (const a of sA) {
    for (const b of sB) {
      const d = Math.hypot(a.centerR - b.centerR, a.centerC - b.centerC);
      if (d < best) best = d;
    }
  }
  return best;
}

export function arrangeClanMarriage(
  world: WorldState,
  personAId: string,
  personBId: string,
  byCreator = false
): boolean {
  const a = world.people[personAId];
  const b = world.people[personBId];
  if (!a || !b || !a.alive || !b.alive || a.clanId === b.clanId) return false;
  const clanA = world.clans[a.clanId];
  const clanB = world.clans[b.clanId];
  if (!clanA || !clanB) return false;

  // Clear previous partners if creator forced
  if (a.partnerId && world.people[a.partnerId]) {
    world.people[a.partnerId].partnerId = null;
  }
  if (b.partnerId && world.people[b.partnerId]) {
    world.people[b.partnerId].partnerId = null;
  }

  a.partnerId = b.id;
  b.partnerId = a.id;
  // Move spouse B into clan A settlement or keep bond
  const note = byCreator
    ? `Joined in a sacred union with ${b.name} of ${clanB.name} (Y${world.year}).`
    : `Wed ${b.name} of ${clanB.name} to bind the clans (Y${world.year}).`;
  a.history.push(note);
  b.history.push(`Wed ${a.name} of ${clanA.name} (Y${world.year}).`);

  const sA = world.settlements[a.settlementId];
  const sB = world.settlements[b.settlementId];
  if (sA) sA.recentWeddingDays = 25;
  if (sB) sB.recentWeddingDays = 25;

  const rel = getRelation(world, clanA.id, clanB.id);
  if (rel.state === 'unknown') rel.state = 'neutral';
  adjustRelationReason(rel, 'Married into our family', 20);

  addEvent(world, {
    category: 'diplomacy',
    title: `Inter-clan wedding: ${a.name} & ${b.name}`,
    description: `${a.name} (${clanA.name}) wed ${b.name} (${clanB.name}), strengthening ties between the clans.`,
    clanId: clanA.id,
    personId: a.id,
    r: sA?.centerR,
    c: sA?.centerC,
  });
  return true;
}

function eligibleHeir(world: WorldState, clan: Clan) {
  return getClanPeople(world, clan.id)
    .filter(person => person.age >= 16 && !person.partnerId &&
      person.parents?.includes(clan.leaderId ?? ''))
    .sort((a, b) => b.age - a.age || a.id.localeCompare(b.id))[0];
}

function blendColors(a: string, b: string): string {
  return '#' + [1, 3, 5].map(offset => {
    const channel = (color: string) => Number.parseInt(color.slice(offset, offset + 2), 16);
    return Math.round((channel(a) + channel(b)) / 2).toString(16).padStart(2, '0');
  }).join('');
}

export function canFormDynasticUnion(
  world: WorldState,
  clanAId: string,
  clanBId: string
): { ready: boolean; readinessPct: number; heirAName?: string; heirBName?: string; reason: string } {
  const cA = world.clans[clanAId];
  const cB = world.clans[clanBId];
  if (!cA || !cB || !cA.alive || !cB.alive || cA.id === cB.id) {
    return { ready: false, readinessPct: 0, reason: 'Both clans must be active.' };
  }
  const rel = getRelation(world, cA.id, cB.id);
  const heirA = eligibleHeir(world, cA);
  const heirB = eligibleHeir(world, cB);

  const openAvg = (cA.temperament.openness + cB.temperament.openness) / 2;
  const hasAlliance = rel.treaties.some((t) => t.type === 'alliance') || rel.state === 'allied';
  const hasTrade = rel.treaties.some((t) => t.type === 'trade');
  let score = Math.max(0, rel.opinion) * 0.7 + openAvg * 0.45 + (hasAlliance ? 22 : 0) + (hasTrade ? 10 : 0);
  if (rel.state === 'war' || rel.state === 'blood_feud') score = 8;
  const pct = Math.min(100, Math.max(5, Math.round(score)));
  const ready = !!heirA && !!heirB && rel.state !== 'war' && rel.state !== 'blood_feud' &&
    (hasAlliance || rel.opinion > 60) && Math.min(cA.temperament.openness, cB.temperament.openness) >= 60;
  return {
    ready,
    readinessPct: pct,
    heirAName: heirA ? `${heirA.name} (${heirA.age})` : undefined,
    heirBName: heirB ? `${heirB.name} (${heirB.age})` : undefined,
    reason: !heirA || !heirB ? 'Each clan needs an unmarried adult heir.' : ready
      ? 'Both realms are aligned for a peaceful dynastic merger.'
      : rel.state === 'war'
        ? 'Cannot unite peacefully while at war.'
        : 'Each clan needs Openness 60 and either an alliance or opinion above 60.',
  };
}

export function arrangeDynasticUnion(
  world: WorldState,
  clanAId: string,
  clanBId: string,
  byCreator = false
): { ok: boolean; seniorName?: string; juniorName?: string; reason?: string } {
  const rawA = world.clans[clanAId];
  const rawB = world.clans[clanBId];
  if (!rawA || !rawB || !rawA.alive || !rawB.alive || rawA.id === rawB.id) {
    return { ok: false, reason: 'Select two active clans.' };
  }

  const heirA = eligibleHeir(world, rawA);
  const heirB = eligibleHeir(world, rawB);
  if (!heirA || !heirB) return { ok: false, reason: 'Each clan needs an unmarried adult heir.' };
  if (!byCreator) {
    const check = canFormDynasticUnion(world, clanAId, clanBId);
    if (!check.ready) return { ok: false, reason: check.reason };
  }
  const elderA = heirA.age > heirB.age || (heirA.age === heirB.age && heirA.id < heirB.id);
  const [senior, junior] = elderA ? [rawA, rawB] : [rawB, rawA];
  const [spouseA, spouseB] = elderA ? [heirA, heirB] : [heirB, heirA];
  const jPop = getClanPeople(world, junior.id);
  const seniorName = senior.name;
  const juniorName = junior.name;
  senior.founderName ??= senior.dynasty[0]?.name ?? seniorName;
  senior.unionEmblems = [
    ...(senior.unionEmblems ?? [{ emblem: senior.emblem, color: senior.color }]),
    ...(junior.unionEmblems ?? [{ emblem: junior.emblem, color: junior.color }]),
  ];
  senior.color = blendColors(senior.color, junior.color);
  senior.name = `${seniorName}–${juniorName}`;
  for (const key of Object.keys(senior.temperament) as (keyof Clan['temperament'])[]) {
    senior.temperament[key] = (senior.temperament[key] + junior.temperament[key]) / 2;
  }

  spouseA.partnerId = spouseB.id;
  spouseB.partnerId = spouseA.id;
  spouseA.isNotable = spouseB.isNotable = true;
  const wedding = `Wed to unite ${seniorName} and ${juniorName} (Y${world.year}).`;
  spouseA.history.push(wedding);
  spouseB.history.push(wedding);
  const priorRuler = senior.dynasty.at(-1);
  if (priorRuler) priorRuler.endYear = world.year;
  senior.leaderId = spouseA.id;
  senior.culture.government = 'Hereditary chief';
  senior.dynasty.push({ personId: spouseA.id, name: spouseA.name, startYear: world.year, title: 'Dynastic Ruler' });

  // Merge junior settlements & buildings into senior clan
  for (const s of Object.values(world.settlements)) {
    if (s.clanId === junior.id) {
      s.clanId = senior.id;
      s.isCapital = false;
      s.recentWeddingDays = 30;
    } else if (s.clanId === senior.id) {
      s.recentWeddingDays = 30;
    }
  }

  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const tile = world.grid[r][c];
      if (tile.building && tile.building.clanId === junior.id) {
        tile.building.clanId = senior.id;
      }
      if (tile.clearingTask && tile.clearingTask.clanId === junior.id) {
        tile.clearingTask.clanId = senior.id;
      }
      if (tile.ownerClanId === junior.id) {
        tile.claimSettlementId = tile.settlementId ?? undefined;
        tile.ownerClanId = senior.id;
      }
    }
  }

  // Merge folk & stockpiles
  for (const p of jPop) {
    p.clanId = senior.id;
    if (p.id !== spouseB.id) p.displacedFromClanId = junior.id;
    p.happiness = Math.min(100, p.happiness + 14);
    p.moodReason = `Celebrating the Dynastic Union with ${senior.name}`;
    p.history.push(`Became citizen of united ${senior.name} via dynastic marriage (Y${world.year}).`);
  }

  (Object.keys(senior.stockpile) as (keyof typeof senior.stockpile)[]).forEach((k) => {
    senior.stockpile[k] += junior.stockpile[k] || 0;
  });
  senior.weaponTier = Math.max(senior.weaponTier || 0, junior.weaponTier || 0);
  senior.reputation = Math.min(100, senior.reputation + 12);

  // Recall any wars between them & retire junior banner
  world.armies = world.armies.filter((a) => a.clanId !== junior.id && a.targetClanId !== junior.id);
  junior.alive = false;
  junior.absorbedByClanId = senior.id;

  updateSettlementStages(world);
  updateTerritory(world);

  const pairText = spouseA && spouseB ? `${spouseA.name} & ${spouseB.name}` : 'both royal houses';
  const title = `Dynastic Union: ${seniorName} & ${juniorName}`;
  (world.realmHistory ??= []).push({ kind: 'marriage', clanId: senior.id, title });
  const desc = byCreator
    ? `By Creator blessing, the marriage of ${pairText} peacefully merged ${junior.name} into ${senior.name} under one banner.`
    : `Through the marriage of ${pairText}, ${senior.name} and ${junior.name} united their towns, folk, and crowns in peace.`;

  const cap = Object.values(world.settlements).find((s) => s.clanId === senior.id);
  addEvent(world, {
    category: 'diplomacy',
    title,
    description: desc,
    clanId: senior.id,
    r: cap?.centerR,
    c: cap?.centerC,
  });

  world.chronicle.unshift({
    id: nextId(world, 'chr'),
    year: world.year,
    season: world.season,
    title,
    text: desc,
    facts: [desc, `${junior.name}'s settlements and ${jPop.length} folk joined ${senior.name}.`],
    clanIds: [senior.id, junior.id],
    type: 'dynasty',
  });

  const factionRng = new SeededRNG(`${world.seed}:${world.totalDays}:${senior.id}:${junior.id}`);
  if (junior.temperament.loyalty < 45 || junior.temperament.aggression > 65) {
    checkBreakaways(world, factionRng, junior.id);
  }
  return { ok: true, seniorName: senior.name, juniorName };
}

export function declareWar(
  world: WorldState,
  attackerId: string,
  defenderId: string,
  reasonLabel: string
) {
  const rel = getRelation(world, attackerId, defenderId);
  const attacker = world.clans[attackerId];
  const defender = world.clans[defenderId];
  if (!attacker || !defender || !attacker.alive || !defender.alive) return;

  // Check if breaking an active treaty
  const hadTreaty = rel.treaties.some(
    (t) => t.type === 'alliance' || t.type === 'peace' || t.type === 'trade'
  );
  if (hadTreaty) {
    rel.treaties = [];
    attacker.reputation = Math.max(-100, attacker.reputation - 30);
    for (const other of Object.values(world.clans)) {
      if (!other.alive || other.id === attackerId) continue;
      const rOther = getRelation(world, attackerId, other.id);
      if (rOther.state !== 'unknown') {
        adjustRelationReason(rOther, 'Oathbreaker reputation', -20);
      }
    }
    adjustRelationReason(rel, 'Betrayed active treaty', -40);
  }

  if (rel.state !== 'war' && rel.state !== 'blood_feud') {
    rel.warSince = world.year;
    rel.warGoal = chooseWarGoal(world, attackerId, defenderId, reasonLabel, rel.opinion - 25);
  }
  const newWar = rel.state !== 'war' && rel.state !== 'blood_feud';
  rel.state = rel.opinion <= -70 ? 'blood_feud' : 'war';
  adjustRelationReason(rel, reasonLabel, -25);
  if (newWar) callAllies(world, attacker, defender, rel.warGoal?.name);
  rel.lastActionYear = world.year;
  attacker.warsFought += 1;
  defender.warsFought += 1;

  const s = Object.values(world.settlements).find((x) => x.clanId === defenderId);
  addEvent(world, {
    category: 'war',
    title: `${attacker.name} declares war on ${defender.name}`,
    description: `Warhorns sound between ${attacker.name} and ${defender.name} (${reasonLabel}).`,
    clanId: attackerId,
    r: s?.centerR,
    c: s?.centerC,
  });
}

/**
 * The defender's allies answer the call: each declares on the attacker in its ally's support, unless it is
 * bled too thin to fight or is the attacker's ally too, in which case it stands aside and the pact is broken.
 */
function callAllies(world: WorldState, attacker: Clan, defender: Clan, warName?: string) {
  for (const ally of Object.values(world.clans)) {
    if (!ally.alive || ally.id === attacker.id || ally.id === defender.id) continue;
    const pact = getRelation(world, ally.id, defender.id);
    if (!pact.treaties.some((t) => t.type === 'alliance')) continue;
    const toAttacker = getRelation(world, ally.id, attacker.id);
    if (toAttacker.state === 'war' || toAttacker.state === 'blood_feud') continue;
    const fit = getClanPeople(world, ally.id).filter((p) => p.age >= 16 && p.age <= 55).length;
    const torn = toAttacker.treaties.some((t) => t.type === 'alliance');
    if (fit < SPENT_FIGHTERS || torn) {
      pact.treaties = pact.treaties.filter((t) => t.type !== 'alliance');
      adjustRelationReason(pact, 'Abandoned us in war', -30);
      ally.reputation = Math.max(-100, ally.reputation - 15);
      if (pact.state === 'allied') pact.state = 'neutral';
      addEvent(world, { category: 'diplomacy', title: `${ally.name} breaks faith with ${defender.name}`,
        description: `${ally.name} would not march against ${attacker.name}${torn ? ', its ally too' : ''}. The alliance with ${defender.name} is broken.`, clanId: ally.id });
      continue;
    }
    toAttacker.state = toAttacker.opinion <= -70 ? 'blood_feud' : 'war';
    toAttacker.warSince = world.year;
    toAttacker.warGoal = { ...chooseWarGoal(world, ally.id, attacker.id, '', toAttacker.opinion), kind: 'humble', needed: 2,
      label: `Defend ${defender.name}`, inSupportOf: defender.id, name: warName };
    adjustRelationReason(toAttacker, `Attacked our ally ${defender.name}`, -20);
    adjustRelationReason(pact, 'Stood by us in war', 15);
    ally.warsFought += 1;
    addEvent(world, { category: 'war', title: `${ally.name} honours its alliance`,
      description: `${ally.name} takes up arms beside ${defender.name} against ${attacker.name}.`, clanId: ally.id });
  }
}

/** A war has ended: every clan that took up arms in support of either side lays them down. */
export function endSupportingWars(world: WorldState, aId: string, bId: string) {
  for (const rel of Object.values(world.relations)) {
    const goal = rel.warGoal;
    if (!goal?.inSupportOf || (rel.state !== 'war' && rel.state !== 'blood_feud')) continue;
    const other = goal.inSupportOf === aId ? bId : goal.inSupportOf === bId ? aId : null;
    if (!other || ![rel.clanA, rel.clanB].includes(other)) continue;
    makePeace(world, rel.clanA, rel.clanB);
  }
}

export function makePeace(
  world: WorldState,
  clanAId: string,
  clanBId: string,
  tributeFromId?: string,
  tributeGold = 0,
  tributeFood = 0
) {
  const rel = getRelation(world, clanAId, clanBId);
  const clanA = world.clans[clanAId];
  const clanB = world.clans[clanBId];
  if (!clanA || !clanB) return;
  // Both sides bury their dead and rebuild before either picks a new fight
  clanA.lastWarEndDay = world.totalDays;
  clanB.lastWarEndDay = world.totalDays;

  rel.state = 'tense';
  rel.warGoal = undefined;
  rel.treaties.push({
    id: nextId(world, 'trt'),
    type: 'peace',
    startYear: world.year,
    startSeason: world.season,
    durationSeasons: 6,
    fromClanId: tributeFromId,
    toClanId: tributeFromId ? (tributeFromId === clanAId ? clanBId : clanAId) : undefined,
    tributeGold,
    tributeFood,
  });
  adjustRelationReason(rel, 'Signed peace treaty', 15);
  // Recall returning armies
  for (const army of world.armies) {
    if (
      (army.clanId === clanAId && army.targetClanId === clanBId) ||
      (army.clanId === clanBId && army.targetClanId === clanAId)
    ) {
      army.state = 'returning';
      army.siegeApproach = undefined;
      army.siege = undefined;
      army.path = [];
      const origin = world.settlements[army.originSettlementId];
      if (origin) {
        army.targetR = origin.centerR;
        army.targetC = origin.centerC;
      }
    }
  }

  const s = Object.values(world.settlements).find((x) => x.clanId === clanAId);
  addEvent(world, {
    category: 'diplomacy',
    title: `Peace between ${clanA.name} & ${clanB.name}`,
    description:
      tributeFromId && (tributeGold > 0 || tributeFood > 0)
        ? `A 6-season truce is sealed; ${world.clans[tributeFromId]?.name} pays tribute (${tributeGold}g, ${tributeFood} food).`
        : `Envoys sealed a 6-season peace treaty between ${clanA.name} and ${clanB.name}.`,
    clanId: clanAId,
    r: s?.centerR,
    c: s?.centerC,
  });
}

function dispatchTrader(world: WorldState, from: Clan, to: Clan) {
  const deployed = new Set(world.armies.flatMap(army => army.warriorIds));
  const trader = getClanPeople(world, from.id).find(person =>
    person.job === 'trader' && !person.tradeTrip && !deployed.has(person.id));
  if (!trader) return;

  const destinations = Object.values(world.settlements)
    .filter(town => town.clanId === to.id)
    .map(town => ({ r: town.centerR, c: town.centerC }));
  for (const row of world.grid) for (const tile of row) {
    if (tile.building?.clanId === to.id && tile.building.stage === 'complete' &&
        (tile.building.type === 'market' || tile.building.type === 'docks')) destinations.unshift(tile);
  }
  const opts = { moverClanId: from.id, boat: true, wade: true };
  const destination = destinations.find(point =>
    (trader.pos.r === point.r && trader.pos.c === point.c) ||
    findGridPath(world, trader.pos.r, trader.pos.c, point.r, point.c, opts).length > 0);
  if (destination) {
    trader.tradeTrip = { r: destination.r, c: destination.c, partnerClanId: to.id, originClanId: from.id };
  }
}

export function stepDiplomacySeasonal(world: WorldState, rng: SeededRNG) {
  const aliveClans = Object.values(world.clans).filter((c) => c.alive);

  for (let i = 0; i < aliveClans.length; i++) {
    for (let j = i + 1; j < aliveClans.length; j++) {
      const a = aliveClans[i];
      const b = aliveClans[j];
      const rel = getRelation(world, a.id, b.id);

      // 1. Contact discovery
      const dist = distanceBetweenClans(world, a.id, b.id);
      if (rel.state === 'unknown' && (dist < 14 || world.year >= 2)) {
        rel.state = 'neutral';
        if (a.culture.values === b.culture.values) {
          adjustRelationReason(rel, `Shared value (${a.culture.values})`, 10, true);
        }
        if (Math.min(a.temperament.openness, b.temperament.openness) < 38) {
          adjustRelationReason(rel, 'Distrust of outsiders', -12, true);
        }
        if (Math.abs(a.temperament.aggression - b.temperament.aggression) >= 40) {
          adjustRelationReason(rel, 'Clashing temperaments', -10, true);
        }
        addEvent(world, {
          category: 'diplomacy',
          title: `${a.name} & ${b.name} make contact`,
          description: `Scouts from ${a.name} and ${b.name} met across the frontier.`,
          clanId: a.id,
        });
      }
      if (!a.alive || !b.alive || rel.state === 'unknown') continue;

      // 2. Shared border friction
      if (hasTouchingBorder(world, a.id, b.id)) {
        adjustRelationReason(rel, 'Shared border friction', -10, true);
      } else {
        removeReason(rel, 'Shared border friction');
      }

      // 2a. A war with no battle for two years burns out in a white peace
      if ((rel.state === 'war' || rel.state === 'blood_feud') && rel.warGoal && burntOut(world, rel.warGoal)) {
        const told = tallyLine(world, rel.warGoal);
        makePeace(world, a.id, b.id);
        addEvent(world, { category: 'diplomacy', title: `${a.name} and ${b.name}'s war burns out`,
          description: `Neither side has marched in two years; envoys agree to let it end. ${told}`, clanId: a.id });
        endSupportingWars(world, a.id, b.id);
      }

      // 2b. Priests on both sides preach peace: grudges cool while the two are not at war
      const priests = getClanPeople(world, a.id).concat(getClanPeople(world, b.id)).filter((p) => p.job === 'priest').length;
      if (priests > 0 && rel.state !== 'war' && rel.state !== 'blood_feud') {
        adjustRelationReason(rel, 'Priests preach peace', Math.min(12, priests * 3), true);
      } else {
        removeReason(rel, 'Priests preach peace');
      }

      // 3. Process active treaties & tribute
      const expired: string[] = [];
      for (const tr of rel.treaties) {
        tr.durationSeasons -= 1;
        if (tr.type === 'trade') {
          dispatchTrader(world, a, b);
          dispatchTrader(world, b, a);
        }
        if (tr.type === 'peace' && tr.fromClanId && tr.toClanId) {
          const payer = world.clans[tr.fromClanId];
          const receiver = world.clans[tr.toClanId];
          if (payer && receiver) {
            const gPay = Math.min(payer.stockpile.gold, tr.tributeGold || 0);
            const fPay = Math.min(payer.stockpile.food, tr.tributeFood || 0);
            payer.stockpile.gold -= gPay;
            payer.stockpile.food -= fPay;
            receiver.stockpile.gold += gPay;
            receiver.stockpile.food += fPay;
          }
        }
        if (tr.durationSeasons <= 0) {
          expired.push(tr.id);
        }
      }
      if (expired.length > 0) {
        rel.treaties = rel.treaties.filter((t) => !expired.includes(t.id));
        recomputeOpinion(rel);
      }

      // 4. Autonomous diplomatic actions
      if (rel.state === 'war' || rel.state === 'blood_feud') {
        // Chance for war exhaustion peace
        const popA = getClanPeople(world, a.id).length;
        const popB = getClanPeople(world, b.id).length;
        // War weariness: a long war, or one that has thinned out either side's fighting-age adults, wears down
        const fightersA = getClanPeople(world, a.id).filter((p) => p.age >= 16 && p.age <= 55).length;
        const fightersB = getClanPeople(world, b.id).filter((p) => p.age >= 16 && p.age <= 55).length;
        const longWar = world.year - (rel.warSince ?? rel.lastActionYear) >= 2;
        const exhausted = popA < 7 || popB < 7 || a.stockpile.food < 12 || b.stockpile.food < 12 ||
          fightersA < 10 || fightersB < 10 || longWar;
        if (exhausted && (rel.state !== 'blood_feud' || longWar) && rng.chance(0.45)) {
          const weaker = popA < popB ? a : b;
          makePeace(world, a.id, b.id, weaker.id, Math.min(15, Math.floor(weaker.stockpile.gold * 0.3)), 10);
        }
        continue;
      }

      const openAvg = (a.temperament.openness + b.temperament.openness) / 2;
      const aggMax = Math.max(a.temperament.aggression, b.temperament.aggression);
      const hasTrade = rel.treaties.some((t) => t.type === 'trade');
      const hasPeace = rel.treaties.some((t) => t.type === 'peace');
      const hasAlliance = rel.treaties.some((t) => t.type === 'alliance');

      // Trade deal
      if (!hasTrade && rel.opinion >= -5 && rng.chance(openAvg / 200)) {
        rel.treaties.push({
          id: nextId(world, 'trt'),
          type: 'trade',
          startYear: world.year,
          startSeason: world.season,
          durationSeasons: 8,
        });
        adjustRelationReason(rel, 'Trade partner', 15, true);
        addEvent(world, {
          category: 'diplomacy',
          title: `Trade pact: ${a.name} & ${b.name}`,
          description: `Caravans now travel between ${a.name} and ${b.name} exchanging wares and coin.`,
          clanId: a.id,
        });
      }

      // Friendly gift or inter-clan marriage
      if (rel.opinion >= 15 && rng.chance(openAvg / 280)) {
        const singlesA = getClanPeople(world, a.id).filter((p) => p.age >= 18 && p.age <= 38 && !p.partnerId);
        const singlesB = getClanPeople(world, b.id).filter((p) => p.age >= 18 && p.age <= 38 && !p.partnerId);
        if (singlesA.length > 0 && singlesB.length > 0 && rng.chance(0.5)) {
          arrangeClanMarriage(world, rng.pick(singlesA).id, rng.pick(singlesB).id, false);
        } else if (a.stockpile.gold > 25) {
          a.stockpile.gold -= 10;
          b.stockpile.gold += 10;
          adjustRelationReason(rel, 'Diplomatic gifts', 10);
        }
      }

      // Alliance formation
      if (!hasAlliance && rel.opinion >= 40 && openAvg >= 45 && rng.chance(0.35)) {
        rel.treaties.push({
          id: nextId(world, 'trt'),
          type: 'alliance',
          startYear: world.year,
          startSeason: world.season,
          durationSeasons: 12,
        });
        rel.state = 'allied';
        adjustRelationReason(rel, 'Sworn allies', 20, true);
        addEvent(world, {
          category: 'diplomacy',
          title: `Alliance forged: ${a.name} & ${b.name}`,
          description: `${a.name} and ${b.name} swore mutual defense and friendship.`,
          clanId: a.id,
        });
      }

      // Autonomous Dynastic Union between long-allied welcoming clans (Realm Unification by Marriage)
      const unionCheck = canFormDynasticUnion(world, a.id, b.id);
      if (unionCheck.ready && rng.chance(0.18)) {
        arrangeDynasticUnion(world, a.id, b.id, false);
        continue;
      }

      // Hostile actions: Insults, Tribute Demands, or War!
      const initiator = a.temperament.aggression >= b.temperament.aggression ? a : b;
      const target = initiator.id === a.id ? b : a;
      const leader = initiator.leaderId ? world.people[initiator.leaderId] : null;
      const leaderHot = Boolean(
        leader && (leader.traits.includes('Hot-headed') || leader.traits.includes('Greedy') || leader.traits.includes('Ambitious'))
      );

      if (!hasPeace && (rel.opinion <= 5 && aggMax >= 62 || rel.opinion < -15 && aggMax > 45)) {
        // Cunning treaty break check (honest clans honor trade/alliance treaties)
        const honestLock = initiator.temperament.cunning < 45 && (hasTrade || hasAlliance);
        const canBreak = initiator.temperament.cunning > 60 || (!hasTrade && !hasAlliance);
        // A clan bled thin, or far weaker than its rival, swallows its pride rather than start a war it can't fight
        const fit = (id: string) => getClanPeople(world, id).filter((p) => p.age >= 16 && p.age <= 55).length;
        const canFight = fit(initiator.id) >= SPENT_FIGHTERS && fit(initiator.id) >= fit(target.id) * 0.6;
        // ...and a clan rests after a war, and never makes war on its own vassal or overlord
        const rested = world.totalDays - (initiator.lastWarEndDay ?? -Infinity) >= WAR_REST_DAYS;
        const sworn = target.vassalOfClanId === initiator.id || initiator.vassalOfClanId === target.id;
        if (!honestLock && canBreak && canFight && rested && !sworn && rel.opinion <= -32 && rng.chance(0.28 + (leaderHot ? 0.18 : 0))) {
          declareWar(world, initiator.id, target.id, 'Rivalry & territorial ambition');
        } else if (rng.chance(0.32)) {
          adjustRelationReason(rel, 'Diplomatic insult', -14);
          addEvent(world, {
            category: 'diplomacy',
            title: `${initiator.name} insults ${target.name}`,
            description: `Envoys of ${initiator.name} mocked ${target.name}'s hall and demanded deference.`,
            clanId: initiator.id,
          });
        }
      }
    }
  }
}

export function getDiplomaticLabel(state: DiplomaticState): string {
  switch (state) {
    case 'unknown':
      return 'Unknown';
    case 'neutral':
      return 'Neutral';
    case 'friendly':
      return 'Friendly';
    case 'allied':
      return 'Allied';
    case 'tense':
      return 'Tense';
    case 'rival':
      return 'Rival';
    case 'war':
      return 'At War';
    case 'blood_feud':
      return 'Blood Feud';
  }
}
