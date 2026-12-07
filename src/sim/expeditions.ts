// Expeditions: a small band leaves a grown clan for one of the valley's relic sites (barrows, cairns, shrines).
// What it does when it gets there is a real choice, made by the clan's temperament and situation:
//   trade  - bargain with the nearest clan's people: gold for both, warmer relations
//   raid   - fall on the nearest clan's outlying stores: food and gold taken, a grievance, and risk to the band
//   relic  - claim the site's relic: the clan's name and morale rise (only while the relic is unclaimed)
// The band walks there and back on the map; the outcome is told in the event log and the chronicle.
import { adjustRelationReason, getRelation } from './diplomacy';
import { addEvent, getClanPeople, killPerson, nextId } from './people';
import type { SeededRNG } from './rng';
import type { Clan, Expedition, ExpeditionChoice, RelicSite, WorldState } from './types';

const SITE_NAMES = ["the Old King's Barrow", 'the Sunken Cairn', 'the Moonwell Shrine', 'the Giants’ Stair', 'the Ash Circle'];
export const EXPEDITION_DAYS_LIMIT = 50;

/** Place the valley's relic sites once: open land well away from every town. */
export function ensureRelicSites(world: WorldState, rng: SeededRNG): RelicSite[] {
  if (world.relicSites?.length) return world.relicSites;
  const towns = Object.values(world.settlements);
  const open = world.grid.flat().filter((t) => !t.building && !t.ownerClanId &&
    (t.terrain === 'grassland' || t.terrain === 'hills' || t.terrain === 'forest') &&
    t.r > 2 && t.c > 2 && t.r < world.gridSize - 3 && t.c < world.gridSize - 3 &&
    towns.every((s) => Math.hypot(s.centerR - t.r, s.centerC - t.c) >= 6));
  const sites: RelicSite[] = [];
  for (const t of rng.shuffle(open)) {
    if (sites.length >= 3) break;
    if (sites.some((s) => Math.hypot(s.r - t.r, s.c - t.c) < 7)) continue;
    sites.push({ id: `relic-${sites.length}`, name: SITE_NAMES[sites.length], r: t.r, c: t.c });
  }
  world.relicSites = sites;
  return sites;
}

function seatOf(world: WorldState, clanId: string) {
  return Object.values(world.settlements).find((s) => s.clanId === clanId && s.isCapital) ??
    Object.values(world.settlements).find((s) => s.clanId === clanId);
}

/** The other clan whose seat is nearest the site, if any. */
function neighbourOf(world: WorldState, clan: Clan, site: RelicSite): Clan | null {
  let best: Clan | null = null, bestD = Infinity;
  for (const o of Object.values(world.clans)) {
    if (!o.alive || o.id === clan.id) continue;
    const s = seatOf(world, o.id);
    if (!s) continue;
    const d = Math.hypot(s.centerR - site.r, s.centerC - site.c);
    if (d < bestD) { bestD = d; best = o; }
  }
  return best;
}

/** Score the three choices for this clan at this site; the highest wins (a small roll breaks near-ties). */
export function scoreExpeditionChoices(world: WorldState, clan: Clan, site: RelicSite, rng?: SeededRNG):
  Record<ExpeditionChoice, number> {
  const t = clan.temperament;
  const other = neighbourOf(world, clan, site);
  const rel = other ? getRelation(world, clan.id, other.id) : null;
  const hungry = clan.stockpile.food / Math.max(1, getClanPeople(world, clan.id).length) < 4;
  const jitter = () => (rng ? rng.next() * 6 : 0);
  return {
    trade: other ? t.openness + t.cunning / 2 + (rel && rel.opinion > 0 ? 20 : 0) - (rel?.state === 'war' ? 100 : 0) + jitter() : -999,
    raid: other ? t.aggression + (hungry ? 25 : 0) + (rel && rel.opinion < -20 ? 15 : 0) - (rel?.state === 'allied' ? 200 : 0) + jitter() : -999,
    relic: site.claimedBy ? -999 : t.piety + t.ambition / 2 + 25 + jitter(),
  };
}

function launch(world: WorldState, clan: Clan, rng: SeededRNG) {
  const sites = ensureRelicSites(world, rng);
  const seat = seatOf(world, clan.id);
  if (!seat || !sites.length) return;
  const site = [...sites].sort((a, b) => (a.claimedBy ? 1 : 0) - (b.claimedBy ? 1 : 0) ||
    Math.hypot(a.r - seat.centerR, a.c - seat.centerC) - Math.hypot(b.r - seat.centerR, b.c - seat.centerC))[0];
  const deployed = new Set(world.armies.flatMap((a) => a.warriorIds));
  const band = getClanPeople(world, clan.id)
    .filter((p) => p.age >= 18 && p.age <= 50 && p.id !== clan.leaderId && !deployed.has(p.id) && !p.tradeTrip && !p.expedition)
    .sort((a, b) => (b.traits.includes('Brave') || b.traits.includes('Curious') ? 1 : 0) - (a.traits.includes('Brave') || a.traits.includes('Curious') ? 1 : 0))
    .slice(0, 3);
  if (band.length < 2) return;
  const exp: Expedition = {
    id: nextId(world, 'exp'), clanId: clan.id, leaderId: band[0].id, memberIds: band.map((p) => p.id),
    siteId: site.id, phase: 'outbound', startedDay: world.totalDays,
  };
  (world.expeditions ??= []).push(exp);
  for (const p of band) p.expedition = { id: exp.id, r: site.r, c: site.c };
  addEvent(world, {
    category: 'clan', title: `${clan.name} sends an expedition`,
    description: `${band[0].name} leads ${band.length - 1} others from ${seat.name} toward ${site.name}.`,
    clanId: clan.id, personId: band[0].id, r: seat.centerR, c: seat.centerC,
  });
}

function resolve(world: WorldState, exp: Expedition, clan: Clan, site: RelicSite, rng: SeededRNG) {
  const scores = scoreExpeditionChoices(world, clan, site, rng);
  const choice = (Object.keys(scores) as ExpeditionChoice[]).sort((a, b) => scores[b] - scores[a])[0];
  exp.choice = choice;
  const leader = world.people[exp.leaderId];
  const other = neighbourOf(world, clan, site);
  const where = { clanId: clan.id, personId: leader?.id, r: site.r, c: site.c };
  if (choice === 'relic') {
    site.claimedBy = clan.id;
    (clan.relics ??= []).push(site.name);
    clan.reputation = Math.min(100, clan.reputation + 12);
    clan.moraleBonusDays = Math.max(clan.moraleBonusDays, 90);
    exp.outcome = `claimed the relic of ${site.name}`;
    addEvent(world, { category: 'clan', title: `${clan.name} claims the relic of ${site.name}`,
      description: `${leader?.name ?? 'The band'} lifted the relic from ${site.name} and turned for home in triumph.`, ...where });
  } else if (choice === 'trade' && other) {
    clan.stockpile.gold += 18;
    other.stockpile.gold += 8;
    adjustRelationReason(getRelation(world, clan.id, other.id), 'Expedition trade', 10);
    exp.outcome = `traded with ${other.name}`;
    addEvent(world, { category: 'diplomacy', title: `${clan.name}'s expedition trades with ${other.name}`,
      description: `At ${site.name} the band met ${other.name}'s herders and bartered furs and tools for silver.`, ...where });
  } else if (other) {
    const food = Math.min(other.stockpile.food, 20), gold = Math.min(other.stockpile.gold, 15);
    other.stockpile.food -= food; other.stockpile.gold -= gold;
    clan.stockpile.food += food; clan.stockpile.gold += gold;
    adjustRelationReason(getRelation(world, clan.id, other.id), 'Expedition raid', -25);
    const fallen = rng.chance(0.3) ? world.people[rng.pick(exp.memberIds)] : undefined;
    if (fallen?.alive) killPerson(world, fallen, `slain raiding ${other.name}'s stores near ${site.name}`);
    exp.outcome = `raided ${other.name}`;
    addEvent(world, { category: 'war', title: `${clan.name}'s expedition raids ${other.name}`,
      description: `The band fell on ${other.name}'s outlying stores near ${site.name}, taking ${food} food and ${gold} gold${fallen ? `; ${fallen.name} did not come back` : ''}.`, ...where });
  }
  exp.phase = 'returning';
  const seat = seatOf(world, clan.id);
  for (const id of exp.memberIds) {
    const p = world.people[id];
    if (p?.alive && seat) p.expedition = { id: exp.id, r: seat.centerR, c: seat.centerC };
  }
}

function finish(world: WorldState, exp: Expedition) {
  for (const id of exp.memberIds) {
    const p = world.people[id];
    if (p) p.expedition = undefined;
  }
  world.expeditions = (world.expeditions ?? []).filter((e) => e.id !== exp.id);
}

/** Daily: move expeditions along (people walk via their `expedition` destination), resolve and end them. */
export function stepExpeditionsDaily(world: WorldState, rng: SeededRNG) {
  for (const exp of [...(world.expeditions ?? [])]) {
    const clan = world.clans[exp.clanId];
    const site = world.relicSites?.find((s) => s.id === exp.siteId);
    const band = exp.memberIds.map((id) => world.people[id]).filter((p) => p?.alive);
    if (!clan?.alive || !site || !band.length) { finish(world, exp); continue; }
    const lead = world.people[exp.leaderId]?.alive ? world.people[exp.leaderId] : band[0];
    const overdue = world.totalDays - exp.startedDay > EXPEDITION_DAYS_LIMIT;
    if (exp.phase === 'outbound') {
      if (Math.hypot(lead.pos.r - site.r, lead.pos.c - site.c) <= 1.2 || overdue) resolve(world, exp, clan, site, rng);
    } else {
      const seat = seatOf(world, clan.id);
      if (!seat || Math.hypot(lead.pos.r - seat.centerR, lead.pos.c - seat.centerC) <= 1.5 || overdue) {
        if (exp.outcome) addEvent(world, { category: 'clan', title: `${clan.name}'s expedition returns`,
          description: `${lead.name} is home: the band ${exp.outcome}.`, clanId: clan.id, personId: lead.id, r: seat?.centerR, c: seat?.centerC });
        finish(world, exp);
      }
    }
  }
}

/** Seasonal: a grown, settled clan with no band out may send one (ambitious, curious clans more often). */
export function considerExpeditions(world: WorldState, clan: Clan, rng: SeededRNG) {
  if ((world.expeditions ?? []).some((e) => e.clanId === clan.id)) return;
  if ((clan.era ?? 1) < 2 || getClanPeople(world, clan.id).length < 14) return;
  // Roughly one band every two or three years, sooner for ambitious clans
  if (rng.chance(0.06 + clan.temperament.ambition / 1000)) launch(world, clan, rng);
}
