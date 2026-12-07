import { errandFor, townSpotFor } from './errands';
import { closeFoodSeason, FOOD_PER_PERSON_PER_DAY, hasFoodSurplus, recordFoodEaten, recordFoodProduced } from './growth';
import { canCloseFortification } from './buildings';
import { postJobBoard, siteSlots, staffJobBoard } from './jobBoard';
import { markLogged } from './forest';
import { arriveAtFair } from './fair';
import { fishCatch, fishingWaterBeside, FISHERS_PER_DOCK } from './water';
import {
  ALL_TRAITS,
  BUILDINGS,
  HOUSE_TIERS,
  FEMALE_NAMES,
  MALE_NAMES,
  SEASON_EFFECTS,
  TERRAIN_INFO,
  WEAPON_TIERS,
} from './constants';
import { findGridPath, isDeepWater, NEIGHBOURS, stepAlongGridPath, tileMoveCost } from './pathfinding';
import { SeededRNG } from './rng';
import { voiceEvent } from './narration';
import { applySocialOutcome, deterministicSocialOutcome, pickNotableMeetingPair } from './socialLlm';
import { collectSmartBroadcasts, ensureUtilityFields, stepUtilityAiPerson } from './utilityAi';
import {
  Clan,
  BuildingInstance,
  Person,
  TileData,
  PersonalTrait,
  PersonJob,
  Season,
  Settlement,
  WorldEvent,
  WorldState,
} from './types';

export function nextId(world: WorldState, prefix: string): string {
  world.nextIdCounter += 1;
  return `${prefix}_${world.nextIdCounter}`;
}

export function addEvent(
  world: WorldState,
  event: Omit<WorldEvent, 'id' | 'year' | 'season' | 'day'>
) {
  world.events.unshift({
    id: nextId(world, 'evt'),
    year: world.year,
    season: world.season,
    day: world.day,
    ...event,
  });
  if (world.events.length > 140) {
    world.events.length = 140;
  }
  voiceEvent(world, world.events[0]);
  return world.events[0];
}

export function pickTraitsFromClan(clan: Clan, rng: SeededRNG): [PersonalTrait, PersonalTrait] {
  const t = clan.temperament;
  const weights: { item: PersonalTrait; weight: number }[] = [
    { item: 'Brave', weight: 15 + t.aggression * 0.6 + (clan.culture.values === 'Honour' ? 25 : 0) },
    { item: 'Hot-headed', weight: 10 + t.aggression * 0.5 + (100 - t.loyalty) * 0.2 },
    { item: 'Ambitious', weight: 12 + t.ambition * 0.7 },
    { item: 'Loyal', weight: 12 + t.loyalty * 0.7 },
    { item: 'Kind', weight: 12 + t.openness * 0.5 + (100 - t.aggression) * 0.3 },
    { item: 'Generous', weight: 10 + t.openness * 0.4 + (clan.culture.values === 'Family' ? 20 : 0) },
    { item: 'Devout', weight: 8 + t.piety * 0.8 + (clan.culture.values === 'Faith' ? 25 : 0) },
    { item: 'Clever', weight: 14 + t.cunning * 0.35 + t.industry * 0.25 + (clan.culture.values === 'Knowledge' ? 25 : 0) },
    { item: 'Cunning', weight: 8 + t.cunning * 0.7 },
    { item: 'Honest', weight: 10 + (100 - t.cunning) * 0.6 + (clan.culture.values === 'Honour' ? 18 : 0) },
    { item: 'Greedy', weight: 8 + (100 - t.openness) * 0.2 + (clan.culture.values === 'Wealth' ? 20 : 0) },
    { item: 'Lazy', weight: 6 + (100 - t.industry) * 0.5 },
    { item: 'Stoic', weight: 12 + t.industry * 0.4 + t.loyalty * 0.2 },
    { item: 'Jealous', weight: 6 + (100 - t.loyalty) * 0.4 + t.ambition * 0.2 },
    { item: 'Curious', weight: 10 + t.openness * 0.4 + (clan.culture.values === 'Knowledge' ? 15 : 0) },
    { item: 'Stubborn', weight: 10 + (100 - t.openness) * 0.4 },
  ];

  const first = rng.weightedPick(weights);
  let second = rng.weightedPick(weights);
  let guard = 0;
  while (second === first && guard < 10) {
    second = rng.weightedPick(weights);
    guard++;
  }
  if (second === first) {
    second = ALL_TRAITS.find((tr) => tr !== first) || 'Stoic';
  }
  return [first, second];
}

export function inheritTraits(
  p1: Person,
  p2: Person,
  clan: Clan,
  rng: SeededRNG
): [PersonalTrait, PersonalTrait] {
  const pool = [...p1.traits, ...p2.traits];
  const t1 = rng.chance(0.75) ? rng.pick(pool) : pickTraitsFromClan(clan, rng)[0];
  let t2 = rng.chance(0.65) ? rng.pick(pool) : pickTraitsFromClan(clan, rng)[1];
  if (t2 === t1) {
    t2 = pickTraitsFromClan(clan, rng).find((t) => t !== t1) || 'Stoic';
  }
  return [t1, t2];
}

export function generateName(gender: 'F' | 'M', rng: SeededRNG): string {
  const raw = gender === 'F' ? rng.pick(FEMALE_NAMES) : rng.pick(MALE_NAMES);
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function createPerson(
  world: WorldState,
  opts: {
    clan: Clan;
    settlement: Settlement;
    age: number;
    gender?: 'F' | 'M';
    job?: PersonJob;
    parents?: [string, string] | null;
    traits?: [PersonalTrait, PersonalTrait];
    isNotable?: boolean;
    notableTitle?: string;
    heroOrVillain?: 'hero' | 'villain' | null;
    history?: string[];
  },
  rng: SeededRNG
): Person {
  const gender = opts.gender ?? (rng.chance(0.5) ? 'F' : 'M');
  const name = generateName(gender, rng);
  const birthYear = Math.max(1, world.year - opts.age);
  const traits = opts.traits ?? pickTraitsFromClan(opts.clan, rng);
  const job: PersonJob =
    opts.job ?? (opts.age < 16 ? 'child' : opts.age >= 58 ? 'elder' : 'farmer');

  const person: Person = {
    id: nextId(world, 'per'),
    name,
    age: opts.age,
    birthYear,
    birthSeason: world.season,
    gender,
    clanId: opts.clan.id,
    settlementId: opts.settlement.id,
    homeTile: { r: opts.settlement.centerR, c: opts.settlement.centerC },
    workTile: { r: opts.settlement.centerR, c: opts.settlement.centerC },
    parents: opts.parents ?? null,
    partnerId: null,
    childrenIds: [],
    job,
    health: rng.int(80, 100),
    happiness: rng.int(62, 84),
    hunger: rng.int(0, 15),
    needs: {
      energy: rng.int(75, 95),
      warmth: rng.int(75, 95),
      morale: rng.int(65, 85),
    },
    moodlets: [],
    memories: [
      {
        id: nextId(world, 'mem'),
        day: world.totalDays,
        year: world.year,
        season: world.season,
        importance: 5,
        tags: ['origin', opts.settlement.name.toLowerCase()],
        summary: `Began life in ${opts.settlement.name}.`,
      },
    ],
    directionalRelations: {},
    actionQueue: [],
    actionCooldowns: {},
    currentAction: `Settled in ${opts.settlement.name}`,
    moodReason: 'Settled in the hearthlands',
    traits,
    relationships: [],
    history: opts.history ?? [`Born in ${opts.settlement.name} (Y${birthYear}).`],
    isNotable: opts.isNotable ?? false,
    notableTitle: opts.notableTitle,
    heroOrVillain: opts.heroOrVillain ?? null,
    kills: 0,
    buildingsBuilt: 0,
    illnessDays: 0,
    pos: {
      r: opts.settlement.centerR,
      c: opts.settlement.centerC,
      targetR: opts.settlement.centerR,
      targetC: opts.settlement.centerC,
      stepProgress: rng.next(),
    },
    alive: true,
  };

  world.people[person.id] = person;
  return person;
}

export function getClanPeople(world: WorldState, clanId: string): Person[] {
  return Object.values(world.people).filter((p) => p.alive && p.clanId === clanId);
}

export function getSettlementPeople(world: WorldState, settlementId: string): Person[] {
  return Object.values(world.people).filter((p) => p.alive && p.settlementId === settlementId);
}

export function assignJobsAndWorkplaces(world: WorldState, clan: Clan, rng: SeededRNG) {
  const members = getClanPeople(world, clan.id);
  if (members.length === 0) return;

  const clanBuildings = [];
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const b = world.grid[r][c].building;
      if (b && b.clanId === clan.id) {
        clanBuildings.push(b);
      }
    }
  }

  const houses = clanBuildings.filter((b) => b.stage === 'complete' && (b.type === 'house' || b.type === 'longhouse'));
  const unfinished = clanBuildings.filter(b => b.stage !== 'complete' ||
    (['wall', 'gatehouse', 'watchtower'].includes(b.type) && b.hp < b.maxHp));
  const farms = clanBuildings.filter((b) => b.stage === 'complete' && (b.type === 'farm' || b.type === 'granary'));
  const lumber = clanBuildings.filter((b) => b.stage === 'complete' && b.type === 'lumber_camp');
  const mines = clanBuildings.filter((b) => b.stage === 'complete' && (b.type === 'mine' || b.type === 'quarry'));
  const smithies = clanBuildings.filter((b) => b.stage === 'complete' && (b.type === 'smithy' || b.type === 'steel_mill'));
  const markets = clanBuildings.filter((b) => b.stage === 'complete' && (b.type === 'market' || b.type === 'docks'));
  // Fishers row out from each finished dock to the water beside it, a few to a dock
  const fishingSpots = clanBuildings.filter((b) => b.stage === 'complete' && b.type === 'docks')
    .flatMap((b) => { const w = fishingWaterBeside(world, b.r, b.c); return w ? [{ r: w.r, c: w.c }] : []; });
  const fishersAt = new Map<string, number>();
  const healers = clanBuildings.filter((b) => b.stage === 'complete' && (b.type === 'healer_hut' || b.type === 'hospital'));
  const temples = clanBuildings.filter((b) => b.stage === 'complete' && b.type === 'temple');
  const barracks = clanBuildings.filter((b) => b.stage === 'complete' && (b.type === 'barracks' || b.type === 'watchtower'));
  const workshops = clanBuildings.filter((b) => b.stage === 'complete' && (b.type === 'workshop' || b.type === 'tavern'));
  const schools = clanBuildings.filter((b) => b.stage === 'complete' && (b.type === 'schoolhouse' || b.type === 'scriptorium' || b.type === 'research_lab'));
  // Wizards only exist in the High & Arcane era, two to each alchemist workshop, and never take other work
  const arcane = (clan.era ?? 1) >= 4 ? clanBuildings.filter((b) => b.stage === 'complete' && b.type === 'alchemist') : [];
  const wizardCap = arcane.length * 2;
  let wizards = 0;

  const way = clan.culture.wayOfLife;
  const inArmy = new Set<string>();
  for (const army of world.armies) {
    if (army.clanId === clan.id) {
      army.warriorIds.forEach((id) => inArmy.add(id));
    }
  }

  const clearingSites: { r: number; c: number }[] = [];
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const ct = world.grid[r][c].clearingTask;
      if (ct && ct.clanId === clan.id) clearingSites.push({ r, c });
    }
  }

  // Free adults go to the Job Board (jobBoard.ts); whoever is left after its quotas takes an ordinary trade
  const pool: Person[] = [];
  let houseIdx = 0;
  for (const p of members) {
    const s = world.settlements[p.settlementId];
    if (houses.length > 0) {
      const h = houses[houseIdx % houses.length];
      p.homeTile = { r: h.r, c: h.c };
      houseIdx++;
    } else if (s) {
      p.homeTile = { r: s.centerR, c: s.centerC };
    }

    if (p.age < 16) {
      p.job = 'child';
      p.workTile = p.homeTile;
      continue;
    }

    if (p.id === clan.leaderId) {
      p.job = 'chief';
      const hall = clanBuildings.find((b) => b.type === 'longhouse');
      p.workTile = hall ? { r: hall.r, c: hall.c } : p.homeTile;
      continue;
    }

    if (inArmy.has(p.id)) {
      p.job = 'warrior';
      continue;
    }

    if (p.tradeTrip || p.expedition) continue;

    if (p.age >= 58 && p.job !== 'chief' && rng.chance(0.5)) {
      p.job = 'elder';
      p.workTile = p.homeTile;
      continue;
    }

    if (arcane.length && p.age >= 18 && wizards < wizardCap &&
        (p.job === 'wizard' || (p.job !== 'chief' && (p.traits.includes('Curious') || rng.chance(0.08))))) {
      const at = arcane[wizards % arcane.length];
      p.job = 'wizard';
      p.workTile = { r: at.r, c: at.c };
      wizards++;
      continue;
    }
    if (p.job === 'wizard') p.job = 'farmer'; // the workshop is gone: back to ordinary work below
    pool.push(p);
  }

  const capital = Object.values(world.settlements).find((st) => st.clanId === clan.id && st.isCapital) ||
    Object.values(world.settlements).find((st) => st.clanId === clan.id);
  const home = capital ? { r: capital.centerR, c: capital.centerC } : (members[0].homeTile ?? members[0].pos);
  const fields = clanBuildings.filter((b) => b.stage === 'complete' && b.type === 'farm');
  const board = postJobBoard({
    clan,
    season: world.season,
    totalDays: world.totalDays,
    pop: members.length,
    adults: pool.length,
    farmersNow: pool.filter((p) => p.job === 'farmer').length,
    farms: fields.map((b) => ({ r: b.r, c: b.c })),
    granaries: clanBuildings.filter((b) => b.stage === 'complete' && b.type === 'granary').length,
    sites: unfinished.map((b) => ({
      r: b.r, c: b.c,
      slots: siteSlots(b, canCloseFortification(world, b)),
      // Homes and breached walls first, then whatever is nearest done
      priority: (BUILDINGS[b.type].housing > 0 ? 30 : 0) + (b.breached ? 40 : 0) + b.progress / 5,
    })),
    clearings: clearingSites,
    lumber: lumber.map((b) => ({ r: b.r, c: b.c })),
    warPosts: barracks.map((b) => ({ r: b.r, c: b.c })),
    home,
    atWar: !!clan.plan?.atWar,
    warBudget: clan.plan?.warBudget ?? 0,
  });
  clan.jobBoard = board;
  const { rest } = staffJobBoard(world, board, pool);

  for (const p of rest) {
    const s = world.settlements[p.settlementId];
    // Pick weighted role based on available buildings & clan way of life
    const roleOptions: { item: { job: PersonJob; tile: { r: number; c: number } }; weight: number }[] = [];
    if (farms.length > 0) {
      const f = rng.pick(farms);
      roleOptions.push({ item: { job: 'farmer', tile: { r: f.r, c: f.c } }, weight: way === 'Farmers' || way === 'Herders' ? 50 : 34 });
    }
    if (lumber.length > 0) {
      const l = rng.pick(lumber);
      roleOptions.push({ item: { job: 'woodcutter', tile: { r: l.r, c: l.c } }, weight: way === 'Hunters' ? 28 : 20 });
    }
    if (mines.length > 0) {
      const m = rng.pick(mines);
      roleOptions.push({ item: { job: 'miner', tile: { r: m.r, c: m.c } }, weight: way === 'Miners' ? 36 : 16 });
    }
    if (smithies.length > 0) {
      const sm = rng.pick(smithies);
      roleOptions.push({ item: { job: 'smith', tile: { r: sm.r, c: sm.c } }, weight: way === 'Smiths' ? 32 : 12 });
    }
    const openWater = fishingSpots.filter((w) => (fishersAt.get(`${w.r},${w.c}`) ?? 0) < FISHERS_PER_DOCK);
    if (openWater.length > 0) {
      const w = rng.pick(openWater);
      roleOptions.push({ item: { job: 'fisher', tile: w }, weight: way === 'Seafarers' ? 44 : way === 'Hunters' ? 26 : 22 });
    }
    if (markets.length > 0) {
      const mk = rng.pick(markets);
      roleOptions.push({ item: { job: 'trader', tile: { r: mk.r, c: mk.c } }, weight: way === 'Traders' || way === 'Seafarers' ? 40 : 16 });
    }
    if (healers.length > 0) {
      const hl = rng.pick(healers);
      roleOptions.push({ item: { job: 'healer', tile: { r: hl.r, c: hl.c } }, weight: 10 });
    }
    if (temples.length > 0) {
      const tp = rng.pick(temples);
      roleOptions.push({ item: { job: 'priest', tile: { r: tp.r, c: tp.c } }, weight: 8 + clan.temperament.piety * 0.25 });
    }
    if (workshops.length > 0) {
      const ws = rng.pick(workshops);
      roleOptions.push({ item: { job: 'crafter', tile: { r: ws.r, c: ws.c } }, weight: 12 });
    }
    if (schools.length > 0) {
      const sc = rng.pick(schools);
      roleOptions.push({
        item: { job: 'scholar', tile: { r: sc.r, c: sc.c } },
        weight: clan.culture.values === 'Knowledge' ? 24 : 14,
      });
    }

    if (roleOptions.length > 0) {
      const chosen = rng.weightedPick(roleOptions);
      p.job = chosen.job;
      p.workTile = chosen.tile;
      if (chosen.job === 'fisher') fishersAt.set(`${chosen.tile.r},${chosen.tile.c}`, (fishersAt.get(`${chosen.tile.r},${chosen.tile.c}`) ?? 0) + 1);
    } else if (s) {
      // Gather from natural nearby land
      p.job = way === 'Miners' ? 'miner' : way === 'Hunters' ? 'woodcutter' : 'farmer';
      p.workTile = { r: s.centerR, c: s.centerC };
    }
  }
}

/** Timber taken from a stand of trees each woodcutter-day; a stand holds 45-100. */
export const FELL_PER_DAY = 1.1;
/** How far from the lumber camp woodcutters walk to fell. */
const FELL_RADIUS = 4;
/** Sick folk one healer can tend. */
export const HEALER_PATIENTS = 4;

export interface ClanRoles {
  healers: number;
  sick: number;
  elders: number;
  priestCheer: number;
  chiefHome: boolean;
  /** Elders teaching the young their trades and a chief at home: a small lift to everyone's work. */
  workMult: number;
}

/** Who in each clan looks after the others today. */
export function rolesByClan(world: WorldState, living: Person[]): Record<string, ClanRoles> {
  const marching = new Set(world.armies.flatMap((a) => a.warriorIds));
  const out: Record<string, ClanRoles> = {};
  const pop: Record<string, number> = {};
  const priests: Record<string, number> = {};
  for (const p of living) {
    const r = (out[p.clanId] ??= { healers: 0, sick: 0, elders: 0, priestCheer: 0, chiefHome: false, workMult: 1 });
    pop[p.clanId] = (pop[p.clanId] ?? 0) + 1;
    if (p.illnessDays > 0) { r.sick++; continue; }
    if (marching.has(p.id) || p.expedition) continue;
    if (p.job === 'healer') r.healers++;
    else if (p.job === 'elder') r.elders++;
    else if (p.job === 'priest') priests[p.clanId] = (priests[p.clanId] ?? 0) + 1;
    else if (p.job === 'chief') r.chiefHome = true;
  }
  for (const [id, r] of Object.entries(out)) {
    // One priest for every fifteen folk gives the full lift
    r.priestCheer = Math.min(8, ((priests[id] ?? 0) * 15 / Math.max(1, pop[id])) * 8);
    r.workMult = 1 + Math.min(0.08, r.elders * 0.02) + (r.chiefHome ? 0.04 : 0);
  }
  return out;
}

/** The nearest standing forest a clan's woodcutters may fell: its own land or no one's, with nothing on it. */
function nearestStand(world: WorldState, r0: number, c0: number, clanId: string): TileData | null {
  let best: TileData | null = null, bestD = Infinity;
  for (let dr = -FELL_RADIUS; dr <= FELL_RADIUS; dr++) {
    for (let dc = -FELL_RADIUS; dc <= FELL_RADIUS; dc++) {
      const t = world.grid[r0 + dr]?.[c0 + dc];
      if (!t || t.terrain !== 'forest' || t.building || t.clearingTask || t.disasterEffect) continue;
      if (t.ownerClanId && t.ownerClanId !== clanId) continue;
      const d = Math.abs(dr) + Math.abs(dc);
      if (d < bestD) { bestD = d; best = t; }
    }
  }
  return best;
}

/** A stand logged out: stumps on open ground, which grow back into forest if the land is left alone. */
function fellStand(t: TileData) {
  t.terrain = 'grassland';
  t.elevation = TERRAIN_INFO.grassland.elevation;
  t.visualTileId = TERRAIN_INFO.grassland.tileVariants[0];
  t.resource = null;
  t.resourceAmount = 0;
  markLogged(t);
}

export function stepPeopleDaily(world: WorldState, rng: SeededRNG) {
  const sfx = SEASON_EFFECTS[world.season];

  // Track healer/granary/tavern/temple capacity per clan
  const healerCountByClan: Record<string, number> = {};
  const granaryCountByClan: Record<string, number> = {};
  const tavernByClan: Record<string, boolean> = {};
  const templeByClan: Record<string, boolean> = {};
  // Building sites still going up, so a builder who finishes one walks to the next without a map search
  const unfinishedByClan: Record<string, BuildingInstance[]> = {};

  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const b = world.grid[r][c].building;
      if (b && b.stage !== 'complete') (unfinishedByClan[b.clanId] ??= []).push(b);
      if (!b || b.stage !== 'complete') continue;
      if (b.type === 'healer_hut' || b.type === 'hospital') {
        healerCountByClan[b.clanId] = (healerCountByClan[b.clanId] || 0) + (b.type === 'hospital' ? 3 : 1);
      }
      if (b.type === 'granary') granaryCountByClan[b.clanId] = (granaryCountByClan[b.clanId] || 0) + 1;
      if (b.type === 'tavern') tavernByClan[b.clanId] = true;
      if (b.type === 'temple') templeByClan[b.clanId] = true;
    }
  }

  const broadcastsByClan: Record<string, ReturnType<typeof collectSmartBroadcasts>> = {};
  for (const c of Object.values(world.clans)) {
    if (c.alive) broadcastsByClan[c.id] = collectSmartBroadcasts(world, c.id);
  }

  const allLiving = Object.values(world.people).filter((p) => p.alive);
  // The folk whose work is other people: who is fit to do it today, clan by clan
  const roles = rolesByClan(world, allLiving);
  for (const p of allLiving) {
    ensureUtilityFields(p);
    const clan = world.clans[p.clanId];
    if (!clan || !clan.alive) continue;
    const settlement = world.settlements[p.settlementId];

    // 1. Eating & Hunger
    if (clan.stockpile.food >= FOOD_PER_PERSON_PER_DAY) {
      clan.stockpile.food -= FOOD_PER_PERSON_PER_DAY;
      recordFoodEaten(clan, FOOD_PER_PERSON_PER_DAY);
      p.hunger = Math.max(0, p.hunger - 14);
    } else {
      clan.stockpile.food = 0;
      p.hunger = Math.min(100, p.hunger + 5);
    }

    // 2. Work production (if adult & not marching in army)
    const isMarching = world.armies.some((a) => a.warriorIds.includes(p.id));
    const workTile = p.workTile ? world.grid[p.workTile.r]?.[p.workTile.c] : null;
    const localWork = workTile && (workTile.clearingTask || p.job === 'builder' || p.job === 'miner');
    const atWork = !workTile || Math.abs(workTile.r - p.pos.r) + Math.abs(workTile.c - p.pos.c) <= (localWork ? 1 : 0);
    const requiresPresence = localWork || p.job === 'trader' || p.job === 'fisher';
    if (p.age >= 16 && !isMarching && !p.expedition && p.illnessDays <= 0 && (!requiresPresence || atWork)) {
      const industryMult = 0.8 + (clan.temperament.industry / 100) * 0.5;
      const traitMult = p.traits.includes('Lazy') ? 0.8 : p.traits.includes('Clever') || p.traits.includes('Stoic') ? 1.2 : 1.0;
      const happyMult = 0.8 + (p.happiness / 100) * 0.35;
      const blessMult = settlement && settlement.blessedHarvestDays > 0 ? 1.8 : 1.0;
      const granaryBonus = 1 + Math.min(0.45, (granaryCountByClan[p.clanId] || 0) * 0.18);
      const wt = p.workTile ? world.grid[p.workTile.r]?.[p.workTile.c] : null;
      const tileRich = wt?.resourceAmount ? 0.85 + wt.resourceAmount / 180 : 1.0;
      // High-era works (steel mill, research lab, hospital) nearly double the output of the people inside
      const modernWork = wt?.building?.stage === 'complete' &&
        ['steel_mill', 'research_lab', 'hospital'].includes(wt.building.type) ? 1.8 : 1;
      const crew = roles[p.clanId];
      const eff = industryMult * traitMult * happyMult * tileRich * modernWork * (crew?.workMult ?? 1);

      let foodProducedToday = 0;

      if (wt?.clearingTask && wt.clearingTask.clanId === clan.id && ((wt.terrain === 'forest' && p.job === 'woodcutter') ||
          (wt.terrain === 'marsh' && p.job === 'builder'))) {
        const dailyWork = wt.terrain === 'forest' ? 14 : 7;
        wt.clearingTask.progress = Math.min(100, wt.clearingTask.progress + dailyWork * eff * sfx.buildSpeedMult);
        if (wt.clearingTask.progress >= 100) {
          const oldTerrain = wt.terrain;
          wt.terrain = 'grassland';
          wt.elevation = TERRAIN_INFO.grassland.elevation;
          wt.visualTileId = rng.pick(TERRAIN_INFO.grassland.tileVariants);
          wt.resource = 'food';
          wt.resourceAmount = 75;
          wt.clearingTask = null;
          if (oldTerrain === 'forest') {
            clan.stockpile.wood += 14;
            // Felled forest leaves stumps that regrow unless the land is put to use
            markLogged(wt);
          } else {
            clan.stockpile.clay += 8;
            clan.stockpile.herbs += 5;
          }
          addEvent(world, {
            category: 'clan',
            title: `${clan.name} clears ${oldTerrain}`,
            description: `${p.name} and ${clan.name}'s workers cleared ${oldTerrain} at (${wt.r}, ${wt.c}) into open farmland${oldTerrain === 'forest' ? ', leaving stumps that will regrow if left alone' : ''}.`,
            clanId: clan.id,
            personId: p.id,
            r: wt.r,
            c: wt.c,
          });
          p.workTile = settlement ? { r: settlement.centerR, c: settlement.centerC } : p.homeTile;
        }
      } else if (p.job === 'farmer') {
        const wayBonus = clan.culture.wayOfLife === 'Farmers' || clan.culture.wayOfLife === 'Herders' ? 1.25 : 1.0;
        const dockBonus = wt?.terrain === 'coast' || wt?.terrain === 'river' ? 1.15 : 1.0;
        const snowMult = wt?.snowbound ? 0.6 : 1.0; // high snowfields grow little
        foodProducedToday += 1.28 * sfx.foodYieldMult * eff * wayBonus * dockBonus * blessMult * granaryBonus * snowMult;
        if (wt?.resource === 'herbs') clan.stockpile.herbs += 0.08 * eff;
        // Clay pits dug at the field edge on clay ground (floodplains and riverbanks)
        if (wt?.resource === 'clay') clan.stockpile.clay += 0.06 * eff;
      } else if (p.job === 'woodcutter') {
        // Timber comes out of the standing forest round the camp: each stand thins and is felled to stumps
        const stand = wt ? nearestStand(world, wt.r, wt.c, clan.id) : null;
        if (stand) {
          stand.resourceAmount = Math.max(0, (stand.resourceAmount || 60) - FELL_PER_DAY * eff);
          if (stand.resourceAmount <= 0) fellStand(stand);
        }
        clan.stockpile.wood += 1.15 * eff * (stand ? 1 : 0.5);
        if (wt?.terrain === 'forest' || clan.culture.wayOfLife === 'Hunters') {
          foodProducedToday += 0.42 * eff; // wild game
        }
        if (wt?.resource === 'herbs') clan.stockpile.herbs += 0.06 * eff;
      } else if (p.job === 'miner') {
        const wayBonus = clan.culture.wayOfLife === 'Miners' ? 1.3 : 1.0;
        clan.stockpile.stone += 0.48 * eff * wayBonus;
        if (wt?.terrain === 'mountains' || wt?.resource === 'iron') {
          clan.stockpile.iron += 0.28 * eff * wayBonus;
        }
        // Quarries cut clay as well as stone from the massif (as their description promises)
        if (wt?.resource === 'clay' || wt?.terrain === 'hills' || wt?.building?.type === 'quarry') {
          clan.stockpile.clay += 0.22 * eff;
        }
        if (wt?.resource === 'gold') {
          clan.stockpile.gold += 0.18 * eff;
        }
        if (clan.stockpile.food < 12) foodProducedToday += 0.22 * eff; // highland foraging
      } else if (p.job === 'smith') {
        if (clan.stockpile.iron >= 0.15) {
          clan.stockpile.iron -= 0.12;
          clan.stockpile.gold += 0.34 * eff;
          // Develop better weapons & armor at the forge
          if ((clan.weaponTier || 0) < 3) {
            const smithMult = clan.culture.wayOfLife === 'Smiths' ? 1.45 : 1.0;
            clan.weaponProgress = (clan.weaponProgress || 0) + 1.8 * eff * smithMult;
          }
        } else {
          clan.stockpile.stone += 0.18 * eff;
          if ((clan.weaponTier || 0) < 1) {
            clan.weaponProgress = (clan.weaponProgress || 0) + 0.8 * eff;
          }
        }
      } else if (p.job === 'fisher') {
        // Out in the skiff on the water beside the dock; the catch thins in winter, fished through the ice
        foodProducedToday += fishCatch(world, eff, clan.culture.wayOfLife === 'Seafarers') * sfx.foodYieldMult;
        if (rng.chance(0.004)) p.speechBubble = { text: world.season === 'Winter' ? 'Cold work through the ice.' : 'The nets are full today!', expiresDay: world.totalDays + 2, tone: 'positive' };
      } else if (p.job === 'trader') {
        const wayBonus = clan.culture.wayOfLife === 'Traders' || clan.culture.wayOfLife === 'Seafarers' ? 1.35 : 1.0;
        clan.stockpile.gold += 0.45 * eff * wayBonus;
        if (wt?.terrain === 'coast' || wt?.terrain === 'river' || clan.culture.wayOfLife === 'Seafarers') {
          foodProducedToday += 0.92 * eff * blessMult; // coastal fishing & grain cargo
        } else {
          foodProducedToday += 0.35 * eff;
        }
      } else if (p.job === 'crafter') {
        // Crafters work only clay beyond what the builders need for schoolhouses and homes
        if (clan.stockpile.clay >= 24) {
          clan.stockpile.clay -= 0.08;
          clan.stockpile.gold += 0.3 * eff;
        } else {
          clan.stockpile.wood += 0.2 * eff;
        }
        if ((clan.weaponTier || 0) < 2 && clan.stockpile.iron >= 5) {
          clan.weaponProgress = (clan.weaponProgress || 0) + 0.65 * eff;
        }
      } else if (p.job === 'healer') {
        // Herb gathering in the quiet days; the sick they tend are counted in the illness step below
        clan.stockpile.herbs += (crew && crew.sick > 0 ? 0.06 : 0.14) * eff;
      } else if (p.job === 'wizard') {
        // Alchemy: experiments that push the forges on, and a little gold from tinctures
        clan.stockpile.gold += 0.3 * eff;
        if ((clan.weaponTier || 0) < 3) clan.weaponProgress = (clan.weaponProgress || 0) + 1.4 * eff;
      } else if (p.job === 'scholar') {
        clan.stockpile.gold += 0.28 * eff;
        if ((clan.weaponTier || 0) < 3) {
          clan.weaponProgress = (clan.weaponProgress || 0) + 0.55 * eff;
        }
      } else if (p.job === 'builder' && p.workTile) {
        const b = world.grid[p.workTile.r]?.[p.workTile.c]?.building;
        if (b?.clanId === clan.id && b.stage === 'complete' &&
            ['wall', 'gatehouse', 'watchtower'].includes(b.type) && b.hp < b.maxHp &&
            !world.armies.some(a => a.state !== 'returning' && a.targetClanId === clan.id &&
              Math.abs(a.r - b.r) + Math.abs(a.c - b.c) <= 1)) {
          const repair = Math.min(b.maxHp, b.hp + 8 * eff * sfx.buildSpeedMult);
          if (repair < b.maxHp || canCloseFortification(world, b)) b.hp = repair;
          if (b.hp >= b.maxHp) b.breached = false;
        } else if (b?.clanId === clan.id && b.stage !== 'complete') {
          const buildGain = 5.4 * eff * sfx.buildSpeedMult;
          b.progress = Math.min(100, b.progress + buildGain);
          if (b.progress >= 100 && !canCloseFortification(world, b)) {
            b.progress = 99;
          }
          if (b.progress >= 100) {
            b.stage = 'complete';
            p.buildingsBuilt += 1;
            const bSpec = BUILDINGS[b.type];
            addEvent(world, {
              category: 'clan',
              title: `${bSpec.label} built in ${settlement?.name || clan.name}`,
              description: `${p.name} and ${clan.name}'s builders finished constructing a ${bSpec.label.toLowerCase()}.`,
              clanId: clan.id,
              personId: p.id,
              r: b.r,
              c: b.c,
            });
            if (p.buildingsBuilt >= 3 && !p.isNotable) {
              p.isNotable = true;
              p.notableTitle = 'Master Builder';
              p.history.push(`Honoured as Master Builder after raising ${bSpec.label} (Y${world.year}).`);
            }
            // Walk on to the nearest building site still going up
            const nextSite = (unfinishedByClan[clan.id] ?? [])
              .filter((nb) => nb.stage !== 'complete' && world.grid[nb.r]?.[nb.c]?.building === nb)
              .sort((x, y) => (Math.abs(x.r - b.r) + Math.abs(x.c - b.c)) - (Math.abs(y.r - b.r) + Math.abs(y.c - b.c)) || x.r - y.r || x.c - y.c)[0];
            if (nextSite) {
              p.workTile = { r: nextSite.r, c: nextSite.c };
            } else {
              p.job = 'farmer';
              p.workTile = settlement ? { r: settlement.centerR, c: settlement.centerC } : p.homeTile;
            }
          } else if (b.progress >= 65) {
            b.stage = 'finishing';
          } else if (b.progress >= 25) {
            b.stage = 'framing';
          }
        }
      } else if (p.job === 'warrior') {
        // Warriors drilling with iron slowly advance early weapon readiness
        if ((clan.weaponTier || 0) < 1 && clan.stockpile.iron >= 4) {
          clan.weaponProgress = (clan.weaponProgress || 0) + 0.45 * eff;
        }
      } else if (clan.stockpile.food < 15) {
        // Emergency subsistence foraging by chiefs/guards/elders when granary is empty
        foodProducedToday += 0.25 * eff * sfx.foodYieldMult;
      }

      if ((clan.weaponProgress || 0) >= 100 && (clan.weaponTier || 0) < 3) {
        clan.weaponTier = (clan.weaponTier || 0) + 1;
        clan.weaponProgress = 0;
        const tierSpec = WEAPON_TIERS[clan.weaponTier];
        if (tierSpec) {
          addEvent(world, {
            category: 'clan',
            title: `${clan.name} develops ${tierSpec.name}`,
            description: `${clan.name}'s forges mastered ${tierSpec.name} (+${tierSpec.bonusPct}% battle strength).`,
            clanId: clan.id,
            personId: p.id,
            r: settlement?.centerR,
            c: settlement?.centerC,
          });
          p.history.push(`Forged ${tierSpec.name} for ${clan.name} (Y${world.year}).`);
        }
      }

      if (foodProducedToday > 0) {
        clan.stockpile.food += foodProducedToday;
        clan.yearlyFoodProduced = (clan.yearlyFoodProduced || 0) + foodProducedToday;
        recordFoodProduced(clan, foodProducedToday);
      }
    }

    // 3. Winter wood burning
    if (world.season === 'Winter') {
      if (clan.stockpile.wood >= sfx.woodBurnPerPerson) {
        clan.stockpile.wood -= sfx.woodBurnPerPerson;
      } else {
        p.health -= 0.35;
      }
    }

    // 4. Illness & Healing
    const plagueMult = settlement && settlement.plagueDays > 0 ? 4.5 : 1.0;
    const healerBonus = (healerCountByClan[p.clanId] || 0) * 0.015;
    // Each healer at work tends up to HEALER_PATIENTS of the clan's sick
    const tended = Math.min(1, ((roles[p.clanId]?.healers ?? 0) * HEALER_PATIENTS) / Math.max(1, roles[p.clanId]?.sick ?? 0));
    if (p.illnessDays <= 0) {
      const marshRisk = world.grid[Math.round(p.pos.r)]?.[Math.round(p.pos.c)]?.terrain === 'marsh' ? 2.5 : 1;
      if (rng.chance(sfx.illnessRisk * plagueMult * marshRisk * (p.hunger > 60 ? 1.5 : 0.6))) {
        p.illnessDays = rng.int(5, 12);
      }
    } else {
      p.illnessDays -= 1;
      const herbHeal = clan.stockpile.herbs >= 0.2 ? 0.07 : 0;
      if (herbHeal > 0) clan.stockpile.herbs -= 0.08;
      if (rng.chance(0.1 + healerBonus + herbHeal + 0.22 * tended)) {
        p.illnessDays = 0;
        p.health = Math.min(100, p.health + 8);
      } else {
        p.health -= (p.age > 55 ? 1.6 : 0.9) * (1 - 0.5 * tended);
      }
    }

    if (p.hunger > 85) {
      p.health -= 0.9;
    } else if (p.hunger < 25 && p.illnessDays <= 0) {
      // Wounds and weakness mend faster under a healer's care
      p.health = Math.min(100, p.health + 0.8 + (p.health < 70 ? 0.8 * tended : 0));
    }

    // 5. Happiness & Mood Reason
    let targetHappy = 62 + sfx.moraleDelta + (clan.moraleBonusDays > 0 ? clan.moraleBonus : 0);
    let reason = 'Content with daily rhythms';

    if (p.hunger > 60) {
      targetHappy -= 30;
      reason = 'Hungry from dwindling granaries';
    } else if (p.illnessDays > 0) {
      targetHappy -= 22;
      reason = 'Suffering from seasonal sickness';
    } else if (isMarching) {
      targetHappy -= 12;
      reason = 'Marching on campaign far from home';
    } else {
      if (tavernByClan[p.clanId]) targetHappy += 8;
      if (templeByClan[p.clanId] && clan.temperament.piety > 45) targetHappy += 7;
      // Priests lift the clan's spirits; elders' tales by the hearth and a chief at home steady them
      const crew = roles[p.clanId];
      if (crew) targetHappy += crew.priestCheer + (crew.elders > 0 ? 3 : 0) + (crew.chiefHome ? 2 : 0);
      if (p.partnerId) {
        targetHappy += 8;
        reason = 'Warmth of hearth and family';
      }
      if (world.season === 'Summer' || world.season === 'Autumn') {
        reason = 'Prospering in the bright season';
      } else if (world.season === 'Winter') {
        reason = 'Enduring the winter frost';
      }
    }

    if (p.displacedFromClanId) {
      targetHappy -= 22;
      if (p.happiness < 50) reason = 'Discontent under the new banner';
    }
    const moodletBonus = (p.moodlets || []).reduce((acc, m) => acc + m.delta, 0);
    targetHappy += moodletBonus * 0.6;
    if (p.traits.includes('Kind') || p.traits.includes('Stoic')) targetHappy += 5;
    if (p.traits.includes('Jealous') || p.traits.includes('Hot-headed')) targetHappy -= 5;

    p.happiness = Math.max(5, Math.min(100, p.happiness + (targetHappy - p.happiness) * 0.15));
    p.moodReason = reason;

    // On shift (builders and miners on site, everyone else in the work part of their round) only a crisis
    // pulls a villager away from work; needs are met in their own time
    const onShift = p.age >= 16 && (!!localWork || errandFor(p, world.totalDays) === 'work');
    const utilityResult = stepUtilityAiPerson(
      world,
      p,
      settlement,
      broadcastsByClan[p.clanId] || [],
      isMarching,
      onShift,
    );

    if (!isMarching) {
      const positionTile = world.grid[Math.round(p.pos.r)]?.[Math.round(p.pos.c)];
      const opts = { moverClanId: p.clanId, boat: p.job === 'trader' || p.job === 'fisher' || (!!positionTile && isDeepWater(positionTile)),
        // Traders ford rivers; anyone left standing in one (a trip ended mid-crossing) wades out
        wade: !!p.tradeTrip || !!p.fairTrip || positionTile?.terrain === 'river',
        // Commuters keep to the streets; builders, miners and clearers head straight for their site
        streets: !p.retreatTo && !localWork };
      const trip = p.tradeTrip;
      const partner = trip ? world.clans[trip.partnerClanId] : null;
      if (trip && (!partner?.alive || trip.originClanId !== p.clanId ||
          world.grid[trip.r]?.[trip.c]?.ownerClanId !== trip.partnerClanId)) p.tradeTrip = undefined;
      // The day's errand: work, a trip into town, or home (builders, miners and clearers stay on site)
      const errand = localWork ? 'work' : errandFor(p, world.totalDays);
      const working = p.workTile && errand === 'work';
      let dest = working ? p.workTile
        : errand === 'town' && settlement ? townSpotFor(world, p, settlement)
          : (p.homeTile ?? p.workTile);
      if (working && localWork && workTile) {
        if (atWork) {
          dest = null;
        } else {
          const here = { r: Math.round(p.pos.r), c: Math.round(p.pos.c) };
          const candidates = NEIGHBOURS.flatMap(([dr, dc]) => {
            const r = workTile.r + dr, c = workTile.c + dc;
            if (!Number.isFinite(tileMoveCost(world, r, c, opts))) return [];
            const path = findGridPath(world, here.r, here.c, r, c, opts);
            return path.length ? [{ r, c, distance: path.length }] : [];
          });
          candidates.sort((a, b) => a.distance - b.distance);
          dest = candidates[0] ?? null;
        }
      }
      if (p.fairTrip && (!world.fair || p.fairTrip.season !== world.fair.season)) p.fairTrip = undefined;
      dest = p.retreatTo ?? p.tradeTrip ?? p.fairTrip ?? p.expedition ?? utilityResult.overrideDest ?? dest;
      if (dest) {
        p.pos.targetR = dest.r;
        p.pos.targetC = dest.c;
        const result = stepAlongGridPath(world, p.pos, dest.r, dest.c, 0.55 * sfx.travelSpeedMult, p.pos, opts);
        if (p.retreatTo) {
          if (result.arrived) p.retreatTo = undefined;
        } else if (!p.tradeTrip && p.fairTrip && (result.arrived || result.blocked)) {
          if (result.arrived) arriveAtFair(world, p);
          else p.fairTrip = undefined;
        } else if (p.tradeTrip && (result.arrived || result.blocked)) {
          p.tradeTrip = undefined;
          if (result.arrived && partner?.alive) {
            clan.stockpile.gold += 5;
            clan.stockpile.food += 3;
            partner.stockpile.gold += 2;
            addEvent(world, { category: 'diplomacy', title: 'Trader arrives',
              description: `${p.name} delivered cargo from ${clan.name} to ${partner.name}.`,
              clanId: clan.id, personId: p.id, r: dest.r, c: dest.c });
          }
        }
      }
    }

    // 7. Death check (old age, starvation, sickness, rare accident)
    let deathCause: string | null = null;
    if (p.health <= 0) {
      deathCause = p.hunger > 65 ? 'starvation' : p.illnessDays > 0 ? 'illness' : 'failing health';
    } else if (p.age >= 68 && rng.chance((p.age - 65) * 0.0045)) {
      deathCause = 'old age';
    } else if ((p.job === 'miner' || p.job === 'woodcutter') && rng.chance(0.0005)) {
      deathCause = p.job === 'miner' ? 'a mine cave-in' : 'a felling accident';
    }

    if (deathCause) {
      killPerson(world, p, deathCause);
    }
  }

  // Event-driven notable meeting speech & memory update (deterministic offline path; async Gemini enrichment fires in App when enabled)
  const pair = pickNotableMeetingPair(world);
  if (pair) {
    world.lastGlobalLlmDay = world.totalDays;
    const outcome = deterministicSocialOutcome(world, pair.speaker, pair.listener, pair.contextTag);
    applySocialOutcome(world, pair.speaker, pair.listener, outcome);
  }
}

export function killPerson(world: WorldState, person: Person, cause: string) {
  if (!person.alive) return;
  person.alive = false;
  person.deathInfo = { year: world.year, season: world.season, cause };
  person.history.push(`Died of ${cause} in ${world.season} Y${world.year} at age ${person.age}.`);

  // Ripple grief through partner and children
  if (person.partnerId) {
    const partner = world.people[person.partnerId];
    if (partner && partner.alive) {
      partner.partnerId = null;
      partner.happiness = Math.max(5, partner.happiness - 25);
      partner.moodReason = `Grieving the loss of ${person.name}`;
      partner.history.push(`Lost partner ${person.name} to ${cause} (Y${world.year}).`);
    }
  }
  for (const cid of person.childrenIds) {
    const child = world.people[cid];
    if (child && child.alive) {
      child.happiness = Math.max(10, child.happiness - 15);
      child.history.push(`Lost parent ${person.name} (${cause}, Y${world.year}).`);
    }
  }

  const clan = world.clans[person.clanId];
  if (person.isNotable || person.id === clan?.leaderId) {
    addEvent(world, {
      category: 'life',
      title: `${person.name} passes away`,
      description: `${person.notableTitle || 'Clan leader'} ${person.name} of ${clan?.name || 'the clan'} died of ${cause} at age ${person.age}.`,
      clanId: person.clanId,
      personId: person.id,
      r: person.pos.r | 0,
      c: person.pos.c | 0,
    });
  }
}

export function stepPeopleSeasonal(world: WorldState, rng: SeededRNG) {
  const sfx = SEASON_EFFECTS[world.season];
  const living = Object.values(world.people).filter((p) => p.alive);

  // 1. Aging on matching birth season
  for (const p of living) {
    if (p.birthSeason === world.season) {
      p.age += 1;
      if (p.age === 16) {
        p.job = 'farmer';
        p.history.push(`Came of age in ${world.season} Y${world.year}.`);
      } else if (p.age === 58) {
        p.history.push(`Entered elderhood in Y${world.year}.`);
      }
    }
  }

  // 2. Intra-clan marriages & friendships & births
  for (const clan of Object.values(world.clans)) {
    if (!clan.alive) continue;
    const members = getClanPeople(world, clan.id);
    const adults = members.filter((p) => p.age >= 18 && p.age <= 48);

    // Pair singles
    const singles = adults.filter((p) => !p.partnerId);
    const shuffled = rng.shuffle(singles);
    for (let i = 0; i + 1 < shuffled.length; i += 2) {
      const a = shuffled[i];
      const b = shuffled[i + 1];
      if (a.parents && b.parents && a.parents[0] === b.parents[0]) continue; // avoid siblings
      if (rng.chance(0.45)) {
        a.partnerId = b.id;
        b.partnerId = a.id;
        a.history.push(`Wed ${b.name} in ${world.season} Y${world.year}.`);
        b.history.push(`Wed ${a.name} in ${world.season} Y${world.year}.`);
        const s = world.settlements[a.settlementId];
        if (s) s.recentWeddingDays = 20;
      }
    }

    // Births from married couples
    const housingCap = countClanHousing(world, clan.id);
    // Children are only born while the clan's fields feed more than its people eat
    const surplus = hasFoodSurplus(clan, members.length);
    closeFoodSeason(clan);
    // Famine: the stores run dry after a season that ate more than it grew (announced once until it lifts)
    const perHead = clan.stockpile.food / Math.max(1, members.length);
    if (!clan.inFamine && perHead < 1 && (clan.lastSeasonSurplus ?? 0) < 0) {
      clan.inFamine = true;
      const s = Object.values(world.settlements).find((x) => x.clanId === clan.id);
      addEvent(world, {
        category: 'clan', title: `Famine grips ${clan.name}`,
        description: `${clan.name}'s granaries are empty and the last harvest fell short. People go hungry in ${s?.name ?? 'the town'}.`,
        clanId: clan.id, r: s?.centerR, c: s?.centerC,
      });
    } else if (clan.inFamine && perHead >= 6) {
      clan.inFamine = false;
    }
    if (surplus && members.length < housingCap + 8 && members.length < 130) {
      const pairedWomen = members.filter(
        (p) => p.gender === 'F' && p.age >= 18 && p.age <= 42 && p.partnerId && world.people[p.partnerId]?.alive
      );
      for (const mom of pairedWomen) {
        if (mom.childrenIds.length >= 4) continue;
        if (rng.chance(0.17 * sfx.birthMult)) {
          const dad = world.people[mom.partnerId!]!;
          const s = world.settlements[mom.settlementId] || Object.values(world.settlements).find((x) => x.clanId === clan.id);
          if (!s) continue;
          const child = createPerson(
            world,
            {
              clan,
              settlement: s,
              age: 0,
              job: 'child',
              parents: [mom.id, dad.id],
              traits: inheritTraits(mom, dad, clan, rng),
              history: [`Born to ${mom.name} & ${dad.name} in ${s.name} (${world.season} Y${world.year}).`],
            },
            rng
          );
          mom.childrenIds.push(child.id);
          dad.childrenIds.push(child.id);
          if (clan.leaderId === mom.id || clan.leaderId === dad.id) {
            addEvent(world, {
              category: 'life',
              title: `Heir born to ${clan.name}`,
              description: `${child.name} was born to ${mom.name} and ${dad.name} in ${s.name}.`,
              clanId: clan.id,
              personId: child.id,
              r: s.centerR,
              c: s.centerC,
            });
          }
        }
      }
    }

    // Newcomers: a well-fed clan with empty beds and nobody left to marry draws young settlers from the
    // wilds (open clans far more often), so a small founding stock is not doomed to die out as siblings
    const living = getClanPeople(world, clan.id);
    if (surplus && living.length < housingCap && living.length < 130) {
      const free = (g: 'F' | 'M') => living.some((p) => p.gender === g && p.age >= 18 && p.age <= 40 && !p.partnerId);
      const missing = !free('F') ? 'F' : !free('M') ? 'M' : null;
      if (missing && rng.chance(0.12 + clan.temperament.openness / 400)) {
        const s = Object.values(world.settlements).find((x) => x.clanId === clan.id);
        if (s) {
          const comer = createPerson(world, {
            clan, settlement: s, age: 18 + rng.int(0, 10), gender: missing,
            history: [`Came to ${s.name} as a settler in ${world.season} Y${world.year}, drawn by full granaries.`],
          }, rng);
          addEvent(world, {
            category: 'life',
            title: `A settler joins ${clan.name}`,
            description: `${comer.name} arrived at ${s.name} from the wilds, drawn by its full granaries and empty beds.`,
            clanId: clan.id, personId: comer.id, r: s.centerR, c: s.centerC,
          });
        }
      }
    }

    // Social bonds (friend / rival)
    if (members.length >= 3 && rng.chance(0.45)) {
      const a = rng.pick(members);
      const b = rng.pick(members);
      if (a.id !== b.id && a.partnerId !== b.id && !a.relationships.some((r) => r.targetId === b.id)) {
        const compatible =
          (a.traits.includes('Kind') || b.traits.includes('Kind') || a.traits[0] === b.traits[0]);
        const rType = compatible && rng.chance(0.7) ? 'friend' : 'rival';
        a.relationships.push({ targetId: b.id, type: rType });
        b.relationships.push({ targetId: a.id, type: rType });
      }
    }
  }
}

export function countClanHousing(world: WorldState, clanId: string): number {
  let cap = 6; // base camp shelter
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const b = world.grid[r][c].building;
      if (b && b.clanId === clanId && b.stage === 'complete') {
        if (b.type === 'house') cap += HOUSE_TIERS[b.houseTier ?? 2].beds;
        else if (b.type === 'longhouse') cap += 6;
        else if (b.type === 'barracks' || b.type === 'tavern') cap += 2;
      }
    }
  }
  return cap;
}
