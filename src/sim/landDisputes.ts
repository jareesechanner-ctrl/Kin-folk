// Land disputes: raised when a clan's town blueprint or its trunk road toward the Realm Goal runs into another
// clan's land. Each dispute offers three paths, scored 0..1 for the clan that raised it (highest wins; ties go
// negotiate, then marriage, then war):
//
//   Negotiate (Land Pact)  pay gold and stone for the tiles, or for open-border passage when the tiles are built on
//     = 0.35 need + 0.30 relation + 0.20 trade value - 0.25 pride
//   Dynastic Marriage      a Blood Pact: an unmarried adult from each side wed, borders open, the tiles are shared out
//     = 0.35 relation + 0.25 shared border + 0.25 eligible pair - 0.15 dowry      (dropped with no eligible pair)
//   Go to War              a Border Siege: the first battle won against the owner seizes the tiles
//     = 0.30 need + 0.30 strength + 0.20 grievance - 0.20 losses - 0.20 weariness - 0.20 hunger
//     (hard gates: 1.2x the fighting folk, at least ten fighters, food for the campaign, no famine, not in winter)
//
// A dispute stays open for one season so the player can choose a path from the clan's panel; after that the clan
// takes its best-scoring path itself. Everything is written to the Chronicle.
import { updateTerritory } from './buildings';
import { adjustRelationReason, arrangeClanMarriage, declareWar, getRelation } from './diplomacy';
import { addEvent, getClanPeople, nextId } from './people';
import { SeededRNG } from './rng';
import type { Clan, LandDispute, LandDisputePath, WorldState } from './types';
import { launchArmy } from './war';

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const PATH_ORDER: LandDisputePath[] = ['negotiate', 'marriage', 'war'];

function fighters(world: WorldState, clanId: string) {
  return getClanPeople(world, clanId).filter((p) => p.age >= 16 && p.age <= 55).length;
}

function eligiblePair(world: WorldState, a: Clan, b: Clan) {
  const single = (id: string) => getClanPeople(world, id)
    .filter((p) => p.age >= 18 && p.age <= 40 && !p.partnerId && p.id !== world.clans[id]?.leaderId)
    .sort((x, y) => x.age - y.age || x.id.localeCompare(y.id));
  const others = single(b.id);
  for (const pa of single(a.id)) {
    const pb = others.find((p) => p.gender !== pa.gender);
    if (pb) return [pa, pb] as const;
  }
  return null;
}

/** The tiles in dispute: the blocking tile and up to two open tiles of the owner beside it. */
function disputedTiles(world: WorldState, ownerId: string, at: { r: number; c: number }) {
  const out = [{ r: at.r, c: at.c }];
  for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const t = world.grid[at.r + dr]?.[at.c + dc];
    if (t && t.ownerClanId === ownerId && !t.building && out.length < 3) out.push({ r: t.r, c: t.c });
  }
  return out;
}

export interface DisputeScores { negotiate: number; marriage: number | null; war: number | null; gateReason?: string }

export function scoreDispute(world: WorldState, d: LandDispute): DisputeScores {
  const a = world.clans[d.claimantId], b = world.clans[d.ownerId];
  const rel = getRelation(world, a.id, b.id);
  const relation = (rel.opinion + 100) / 200;
  const need = d.aim === 'blueprint' ? 0.8 : 0.6;
  const pop = getClanPeople(world, a.id).length;
  const purse = a.stockpile.gold + a.stockpile.stone * 2;
  const trade = clamp01(purse / 120);
  const pride = (a.temperament.aggression / 100) * (a.culture.government === 'Warlord' ? 1.2 : 1);
  const negotiate = 0.35 * need + 0.3 * relation + 0.2 * trade - 0.25 * pride + (a.temperament.openness - 50) / 400;

  const pair = eligiblePair(world, a, b);
  const dowry = clamp01(20 / Math.max(20, a.stockpile.gold));
  const marriage = pair && rel.state !== 'war' && rel.state !== 'blood_feud'
    ? 0.35 * relation + 0.25 + 0.25 - 0.15 * dowry + (a.culture.values === 'Family' ? 0.08 : 0)
    : null;

  const fa = fighters(world, a.id), fb = fighters(world, b.id);
  const ratio = fa / Math.max(1, fb);
  const famine = !!a.inFamine || a.stockpile.food < pop * 8;
  let gateReason: string | undefined;
  if (ratio < 1.2) gateReason = `not strong enough (${fa} fighting folk against ${fb})`;
  else if (fa < 10) gateReason = 'fewer than ten fighting folk';
  else if (famine) gateReason = 'no food for a campaign';
  else if (world.season === 'Winter') gateReason = 'no campaigns in winter';
  else if (rel.state === 'allied') gateReason = 'they are allies';
  const weary = rel.warSince !== undefined && world.year - rel.lastActionYear < 3 ? 0.6 : 0;
  const war = gateReason ? null
    : 0.3 * need + 0.3 * clamp01((ratio - 1) / 1.5) + 0.2 * clamp01((d.strikes ?? 0) / 2 + (rel.opinion < -30 ? 0.5 : 0)) -
      0.2 * clamp01(fb / Math.max(1, fa)) - 0.2 * weary + (a.temperament.aggression - 50) / 250;
  return { negotiate, marriage, war, gateReason };
}

export function bestPath(s: DisputeScores): LandDisputePath {
  let best: LandDisputePath = 'negotiate', score = s.negotiate;
  for (const p of PATH_ORDER) {
    const v = s[p];
    if (v !== null && v > score) { best = p; score = v; }
  }
  return best;
}

/** Raise a dispute (at most one open per pair, and one a year per pair). */
export function raiseLandDispute(
  world: WorldState, claimantId: string, ownerId: string, at: { r: number; c: number }, aim: 'road' | 'blueprint', _rng?: SeededRNG,
): LandDispute | null {
  const a = world.clans[claimantId], b = world.clans[ownerId];
  if (!a?.alive || !b?.alive || a.id === b.id) return null;
  world.landDisputes ??= [];
  const pair = (d: LandDispute) => (d.claimantId === a.id && d.ownerId === b.id) || (d.claimantId === b.id && d.ownerId === a.id);
  if (world.landDisputes.some((d) => pair(d) && (d.status === 'open' || d.status === 'war'))) return null;
  const last = world.landDisputes.filter(pair).at(-1);
  if (last && world.year - last.year < 1) return null;
  const rel = getRelation(world, a.id, b.id);
  if (rel.state === 'war' || rel.state === 'blood_feud' || rel.openBorders) return null;
  const d: LandDispute = {
    id: nextId(world, 'dsp'), claimantId: a.id, ownerId: b.id, tiles: disputedTiles(world, b.id, at), aim,
    year: world.year, season: world.season, day: world.totalDays, status: 'open',
    strikes: world.landDisputes.filter(pair).filter((x) => x.status === 'refused').length,
  };
  world.landDisputes.push(d);
  if (world.landDisputes.length > 40) world.landDisputes.splice(0, world.landDisputes.length - 40);
  const why = aim === 'road' ? 'the road toward the Realm Goal' : 'the town plan';
  addEvent(world, {
    category: 'diplomacy',
    title: `Land dispute: ${a.name} and ${b.name}`,
    description: `${b.name}'s land stands in the way of ${why} of ${a.name}. ${a.name} may seek a land pact, a marriage pact, or war.`,
    clanId: a.id, r: at.r, c: at.c,
  });
  return d;
}

function cede(world: WorldState, d: LandDispute, to: Clan) {
  const seat = Object.values(world.settlements).find((s) => s.clanId === to.id && s.isCapital) ??
    Object.values(world.settlements).find((s) => s.clanId === to.id);
  if (!seat) return 0;
  let n = 0;
  for (const { r, c } of d.tiles) {
    const t = world.grid[r]?.[c];
    if (!t || t.building) continue;
    t.claimSettlementId = seat.id;
    n++;
  }
  updateTerritory(world);
  return n;
}

function chronicle(world: WorldState, d: LandDispute, title: string, text: string) {
  world.chronicle.unshift({
    id: nextId(world, 'chr'), year: world.year, season: world.season, title, text,
    facts: [`Land dispute between ${world.clans[d.claimantId]?.name} and ${world.clans[d.ownerId]?.name} over ${d.aim === 'road' ? 'the realm road' : 'the town plan'}.`],
    clanIds: [d.claimantId, d.ownerId], type: title.includes('Blood') ? 'dynasty' : /Siege|Seized/.test(title) ? 'war' : 'major_event',
  });
}

/** Settle a dispute down the chosen path. `byPlayer` marks a path the player chose. */
export function resolveLandDispute(world: WorldState, disputeId: string, path: LandDisputePath, rng: SeededRNG, byPlayer = false): string {
  const d = world.landDisputes?.find((x) => x.id === disputeId);
  if (!d || d.status !== 'open') return 'That dispute is already settled.';
  const a = world.clans[d.claimantId], b = world.clans[d.ownerId];
  if (!a?.alive || !b?.alive) { d.status = 'lapsed'; return 'One of the clans is gone.'; }
  const rel = getRelation(world, a.id, b.id);
  const scores = scoreDispute(world, d);
  const how = byPlayer ? ' (guided by the gods)' : '';

  if (path === 'negotiate') {
    d.chosen = path;
    d.byPlayer = byPlayer;
    // The owner weighs the offer: goods and goodwill against how much the land matters to them
    const built = d.tiles.some(({ r, c }) => !!world.grid[r]?.[c]?.building);
    const offer = Math.min(60, Math.floor(a.stockpile.gold * 0.4)) + Math.min(30, Math.floor(a.stockpile.stone * 0.5));
    const asking = 20 + (built ? 15 : 0) + Math.max(0, -rel.opinion) / 2 + b.temperament.aggression / 5;
    if (offer + rel.opinion / 2 + b.temperament.openness / 4 >= asking) {
      const gold = Math.min(Math.floor(a.stockpile.gold), Math.ceil(asking * 0.7));
      const stone = Math.min(Math.floor(a.stockpile.stone), Math.max(0, Math.ceil(asking - gold)));
      a.stockpile.gold -= gold; b.stockpile.gold += gold;
      a.stockpile.stone -= stone; b.stockpile.stone += stone;
      let what: string;
      if (built) {
        rel.openBorders = true;
        what = 'open-border passage across their land';
      } else {
        const n = cede(world, d, a);
        what = `${n} tile${n === 1 ? '' : 's'} of borderland`;
      }
      adjustRelationReason(rel, 'Land pact', 10);
      d.status = 'pact';
      const text = `${a.name} paid ${gold} gold${stone ? ` and ${stone} stone` : ''} to ${b.name} for ${what}${how}.`;
      addEvent(world, { category: 'diplomacy', title: `${a.name} and ${b.name} seal a land pact`, description: text, clanId: a.id });
      chronicle(world, d, 'A Land Pact', text);
      return text;
    }
    adjustRelationReason(rel, 'Refused a land offer', -10);
    d.status = 'refused';
    const text = `${b.name} refused ${a.name}'s offer for the border land${how}. Feelings sour, and the next dispute will run hotter.`;
    addEvent(world, { category: 'diplomacy', title: `${b.name} refuses a land pact`, description: text, clanId: a.id });
    chronicle(world, d, 'A Land Pact Refused', text);
    return text;
  }

  if (path === 'marriage') {
    const pair = eligiblePair(world, a, b);
    if (!pair || scores.marriage === null) return 'There is no unmarried adult on both sides to wed.';
    d.chosen = path;
    d.byPlayer = byPlayer;
    arrangeClanMarriage(world, pair[0].id, pair[1].id);
    rel.openBorders = true;
    rel.bloodPact = true;
    if (rel.state !== 'allied') rel.state = 'friendly';
    adjustRelationReason(rel, 'Blood Pact marriage', 25);
    const n = cede(world, d, a);
    a.stockpile.gold = Math.max(0, a.stockpile.gold - 20);
    d.status = 'marriage';
    const text = `${pair[0].name} of ${a.name} wed ${pair[1].name} of ${b.name}${how}. The Blood Pact opens their borders, and ${n || 'the'} disputed border tile${n === 1 ? ' is' : 's are'} worked together.`;
    addEvent(world, { category: 'diplomacy', title: `Blood Pact between ${a.name} and ${b.name}`, description: text, clanId: a.id });
    chronicle(world, d, 'A Blood Pact', text);
    return text;
  }

  // War: a Border Siege. The gods may push a clan into it even past its own gates.
  if (scores.war === null && !byPlayer) return `War is not an option: ${scores.gateReason}.`;
  d.chosen = path;
  d.byPlayer = byPlayer;
  declareWar(world, a.id, b.id, 'Border Siege over disputed land');
  launchArmy(world, a, b, 'siege', rng);
  d.status = 'war';
  const text = `${a.name} marches on ${b.name} to seize the disputed border land${how}.`;
  chronicle(world, d, 'A Border Siege', text);
  return text;
}

/** Seasonal: the clan settles disputes the player left open, and Border Sieges that were won take their land. */
export function stepLandDisputesSeasonal(world: WorldState, rng: SeededRNG) {
  for (const d of world.landDisputes ?? []) {
    const a = world.clans[d.claimantId], b = world.clans[d.ownerId];
    if ((d.status === 'open' || d.status === 'war') && (!a?.alive || !b?.alive)) { d.status = 'lapsed'; continue; }
    if (d.status === 'open' && world.totalDays - d.day >= 30) {
      resolveLandDispute(world, d.id, bestPath(scoreDispute(world, d)), rng);
    } else if (d.status === 'war') {
      const won = world.battleReports.some((br) => (br.totalDays ?? -1) >= d.day && br.winnerClanId === a.id &&
        ((br.attackerClanId === a.id && br.defenderClanId === b.id) || (br.attackerClanId === b.id && br.defenderClanId === a.id)));
      const rel = getRelation(world, a.id, b.id);
      if (won) {
        const n = cede(world, d, a);
        d.status = 'seized';
        const text = `${a.name} won the Border Siege and took ${n} tile${n === 1 ? '' : 's'} of ${b.name}'s land.`;
        addEvent(world, { category: 'war', title: `${a.name} seizes border land`, description: text, clanId: a.id });
        chronicle(world, d, 'Border Land Seized', text);
      } else if (rel.state !== 'war' && rel.state !== 'blood_feud') {
        d.status = 'failed';
        chronicle(world, d, 'A Border Siege Ends', `The war between ${a.name} and ${b.name} ended without the disputed land changing hands.`);
      }
    }
  }
}
