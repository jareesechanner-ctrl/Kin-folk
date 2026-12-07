// The Crossroads Fair: one neutral market where the clans meet. Once two clans know each other, a fair ground opens
// on open land the capitals can all reach about equally. Each season (but winter) every clan not at war with all
// the others sends its traders (or a peddler, if it has none) with its surplus. At the fair they leave what they
// have too much of and take what they lack, and clans whose traders meet there think better of each other.
import { TERRAIN_INFO } from './constants';
import { adjustRelationReason, getRelation } from './diplomacy';
import { NEIGHBOURS, tileMoveCost } from './pathfinding';
import { addEvent, getClanPeople } from './people';
import type { Clan, FairState, Person, ResourceType, WorldState } from './types';

type Ware = Exclude<ResourceType, 'gold'>;

/** Units a trader carries to the fair and back. */
export const FAIR_LOAD = 8;
/** Traders (or peddlers) a clan sends each season. */
const FAIR_TRADERS = 2;
/** Opinion each meeting at the fair adds, up to FAIR_GOODWILL_MAX. */
const FAIR_GOODWILL = 2;
const FAIR_GOODWILL_MAX = 12;
const FAIR_NAMES = ['the Crossroads Fair', 'the Meeting Stones', 'the Riverside Fair', 'the Common Green'];

export const seasonNumber = (world: WorldState) => world.year * 4 + ['Spring', 'Summer', 'Autumn', 'Winter'].indexOf(world.season);

/** Above this a clan has goods to sell; below `low` it needs to buy. */
function stockLevels(clan: Clan, pop: number): Record<Ware, { high: number; low: number }> {
  return {
    food: { high: pop * 15, low: pop * 6 },
    wood: { high: 70, low: 25 },
    stone: { high: 45, low: 18 },
    iron: { high: 16, low: 6 },
    clay: { high: 35, low: 10 },
    herbs: { high: 20, low: 4 },
  };
}

/** Travel cost from one point to every tile, fording rivers (no walls or rival gates). */
function costsFrom(world: WorldState, r0: number, c0: number): Float64Array {
  const n = world.gridSize;
  const dist = new Float64Array(n * n).fill(Infinity);
  dist[r0 * n + c0] = 0;
  const open = [r0 * n + c0];
  while (open.length) {
    // The grid is small: a plain scan for the nearest open tile is quick enough
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (dist[open[i]] < dist[open[bi]]) bi = i;
    const idx = open.splice(bi, 1)[0];
    const r = Math.floor(idx / n), c = idx % n;
    for (const [dr, dc] of NEIGHBOURS) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nc < 0 || nr >= n || nc >= n) continue;
      const step = tileMoveCost(world, nr, nc, { wade: true });
      if (!Number.isFinite(step)) continue;
      const d = dist[idx] + step;
      if (d < dist[nr * n + nc]) {
        if (dist[nr * n + nc] === Infinity) open.push(nr * n + nc);
        dist[nr * n + nc] = d;
      }
    }
  }
  return dist;
}

/** The open tile the clans' seats can all reach most evenly, or null if no tile is reachable from two of them. */
export function findFairSite(world: WorldState): { r: number; c: number } | null {
  const clans = Object.values(world.clans).filter((c) => c.alive);
  const seats = clans.map((c) => Object.values(world.settlements).find((s) => s.clanId === c.id && s.isCapital) ??
    Object.values(world.settlements).find((s) => s.clanId === c.id)).filter((s) => !!s);
  if (seats.length < 2) return null;
  const n = world.gridSize;
  const maps = seats.map((s) => costsFrom(world, s!.centerR, s!.centerC));
  let best: { r: number; c: number; score: number } | null = null;
  for (let r = 2; r < n - 2; r++) {
    for (let c = 2; c < n - 2; c++) {
      const t = world.grid[r][c];
      if (t.building || t.ownerClanId || !TERRAIN_INFO[t.terrain].buildable || !TERRAIN_INFO[t.terrain].passable) continue;
      const ds = maps.map((m) => m[r * n + c]).filter(Number.isFinite);
      if (ds.length < Math.min(2, seats.length)) continue;
      // Reached by more clans first, then the fairest worst trip, then the shortest trips overall
      const score = ds.length * 1000 - Math.max(...ds) - 0.3 * ds.reduce((a, b) => a + b, 0) / ds.length;
      if (!best || score > best.score) best = { r, c, score };
    }
  }
  return best && { r: best.r, c: best.c };
}

function atWarWithAll(world: WorldState, clan: Clan): boolean {
  const others = Object.values(world.clans).filter((o) => o.alive && o.id !== clan.id);
  return others.length > 0 && others.every((o) => {
    const rel = getRelation(world, clan.id, o.id);
    return rel.state === 'war' || rel.state === 'blood_feud' || rel.state === 'unknown';
  });
}

/** Once a season: open the fair ground, close last season's fair, and send this season's traders. */
export function stepFairSeasonal(world: WorldState) {
  const alive = Object.values(world.clans).filter((c) => c.alive);
  if (!world.fair) {
    const known = alive.some((a) => alive.some((b) => a.id < b.id && getRelation(world, a.id, b.id).state !== 'unknown'));
    if (!known) return;
    const site = findFairSite(world);
    if (!site) return;
    world.fair = { ...site, name: FAIR_NAMES[(site.r + site.c) % FAIR_NAMES.length], foundedYear: world.year,
      pool: {}, season: seasonNumber(world), visitors: [], held: 0 };
    addEvent(world, { category: 'world', title: `${capitalise(world.fair.name)} opens`,
      description: `Stalls and pens went up on open ground at (${site.r}, ${site.c}), where every clan's traders can meet.`,
      r: site.r, c: site.c });
  }
  const fair = world.fair;
  // The fair ground is taken if a clan builds or claims it: move it
  const ground = world.grid[fair.r]?.[fair.c];
  if (!ground || ground.building || !TERRAIN_INFO[ground.terrain].passable) {
    const site = findFairSite(world);
    if (site) { fair.r = site.r; fair.c = site.c; }
  }
  // Close the season that just ended
  if (fair.visitors.length >= 2) {
    fair.held++;
    const names = fair.visitors.map((id) => world.clans[id]?.name).filter(Boolean);
    addEvent(world, { category: 'diplomacy', title: `Fair day at ${fair.name}`,
      description: `Traders of ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} haggled, swapped news and drank together.`,
      r: fair.r, c: fair.c });
  }
  fair.season = seasonNumber(world);
  fair.visitors = [];
  if (world.season === 'Winter') return;
  const marching = new Set(world.armies.flatMap((a) => a.warriorIds));
  for (const clan of alive) {
    if (atWarWithAll(world, clan)) continue;
    const folk = getClanPeople(world, clan.id).filter((p) => p.age >= 16 && p.illnessDays <= 0 && !marching.has(p.id) &&
      !p.expedition && !p.tradeTrip && !p.fairTrip && p.id !== clan.leaderId);
    const traders = folk.filter((p) => p.job === 'trader');
    const sent = (traders.length ? traders : folk.filter((p) => p.job === 'farmer' || p.job === 'crafter')).slice(0, FAIR_TRADERS);
    for (const p of sent) p.fairTrip = { r: fair.r, c: fair.c, season: fair.season };
  }
}

/** A trader reached the fair: leave the clan's surplus, take what it lacks, and meet the other clans there. */
export function arriveAtFair(world: WorldState, p: Person) {
  const fair = world.fair;
  const clan = world.clans[p.clanId];
  const trip = p.fairTrip;
  p.fairTrip = undefined;
  if (!fair || !clan?.alive || !trip || trip.season !== fair.season) return;
  const pop = getClanPeople(world, clan.id).length;
  const levels = stockLevels(clan, pop);
  const wares = Object.keys(levels) as Ware[];
  const sell = wares.filter((w) => clan.stockpile[w] > levels[w].high)
    .sort((a, b) => clan.stockpile[b] / levels[b].high - clan.stockpile[a] / levels[a].high)[0];
  if (sell) {
    clan.stockpile[sell] -= FAIR_LOAD;
    fair.pool[sell] = (fair.pool[sell] ?? 0) + FAIR_LOAD;
    clan.stockpile.gold += 3;
  }
  const buy = wares.filter((w) => w !== sell && clan.stockpile[w] < levels[w].low && (fair.pool[w] ?? 0) > 0)
    .sort((a, b) => clan.stockpile[a] / levels[a].low - clan.stockpile[b] / levels[b].low)[0];
  if (buy) {
    const load = Math.min(FAIR_LOAD, fair.pool[buy] ?? 0);
    fair.pool[buy] = (fair.pool[buy] ?? 0) - load;
    clan.stockpile[buy] += load;
    clan.stockpile.gold = Math.max(0, clan.stockpile.gold - 2);
  }
  p.currentAction = 'Trading at the fair';
  p.speechBubble = { text: buy ? `Good ${buy} for our ${sell ?? 'coin'}!` : 'Fine haggling today.', expiresDay: world.totalDays + 2, tone: 'positive' };
  if (!fair.visitors.includes(clan.id)) {
    for (const other of fair.visitors) {
      const rel = getRelation(world, clan.id, other);
      const had = rel.reasons.find((x) => x.label === 'Met at the fair')?.delta ?? 0;
      adjustRelationReason(rel, 'Met at the fair', Math.min(FAIR_GOODWILL_MAX, had + FAIR_GOODWILL), true);
    }
    fair.visitors.push(clan.id);
  }
}

const capitalise = (s: string) => s[0].toUpperCase() + s.slice(1);
