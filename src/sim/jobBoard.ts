// Job Board: the lower layer of the clan AI. The planner (clanPlanner.ts) decides what the clan wants; the board
// turns that into work orders with a quota per role, and staffs them from the clan's free adults.
//
//  - farmers    >= the clan's food need (what it eats, less what its stores can carry, more when they run thin)
//  - builders   <= the hands its open building sites can use, and a share of the labour set by Industry
//  - warriors   from the war budget the planner sets
//  - clearers   for Clear Land tasks; woodcutters when timber runs short
//
// Guardrails (never broken, whatever the planner wants):
//  - while the granary holds less than one season of food, no farmer is taken off the fields and every finished
//    farm keeps at least one worker
//  - no more builders are posted than the open sites can use (a wall that cannot close takes nobody)
//
// Everything here is deterministic: the order folk are picked in depends only on their jobs, traits and ids.
import { BUILDINGS, SEASON_EFFECTS } from './constants';
import { FOOD_PER_PERSON_PER_DAY } from './growth';
import type { BoardRole, BuildingInstance, Clan, JobBoard, Person, PersonJob, Season, WorkOrder, WorldState } from './types';

export const SEASON_DAYS = 30;
/** Average of the four seasons' food yield multipliers (1.0, 1.25, 1.5, 0.25). */
export const MEAN_FOOD_YIELD = 1.0;
/** Base daily grain one farmer brings in before season, skill and clan bonuses (see stepPeopleDaily). */
export const FARMER_BASE_YIELD = 1.28;
/** Most of a clan's adults the fields may claim, so a famine never stops every other kind of work. */
export const MAX_FARM_SHARE = 0.85;

/** One season of eating for this many mouths. */
export function seasonReserveFor(pop: number): number {
  return pop * FOOD_PER_PERSON_PER_DAY * SEASON_DAYS;
}

/** Grain one of this clan's farmers can be expected to bring in each day at the given season yield. */
export function farmerYield(clan: Clan, seasonYield: number, granaries: number): number {
  const industry = 0.8 + (clan.temperament.industry / 100) * 0.5;
  const way = clan.culture.wayOfLife === 'Farmers' || clan.culture.wayOfLife === 'Herders' ? 1.25 : 1.0;
  const granary = 1 + Math.min(0.45, granaries * 0.18);
  // 0.95 stands for an ordinary mood and an ordinary hand
  return FARMER_BASE_YIELD * seasonYield * industry * way * granary * 0.95;
}

export interface FoodQuotaInput {
  pop: number;
  adults: number;
  food: number;
  /** Grain per farmer per day at this season's yield. */
  yieldNow: number;
  /** Grain per farmer per day over a whole year. */
  yieldMean: number;
}

/**
 * Farmers the clan needs. Below one season of stores it plans on this season's harvest and a little more to
 * refill the granary; with a season or more laid by it plans on the year's average; with a full year laid by it
 * lets the stores carry a share of the eating.
 */
export function farmerQuota({ pop, adults, food, yieldNow, yieldMean }: FoodQuotaInput): number {
  if (adults <= 0 || pop <= 0) return 0;
  const eat = pop * FOOD_PER_PERSON_PER_DAY;
  const reserve = seasonReserveFor(pop);
  let need: number;
  if (food < reserve) {
    // Refill toward a season of stores over the coming season, on this season's harvest
    const refill = (reserve - food) / SEASON_DAYS;
    need = (eat + refill) / Math.max(0.05, yieldNow);
  } else if (food < reserve * 4) {
    need = (eat * 1.12) / Math.max(0.05, yieldMean); // a little to spare, which is what lets a clan grow
  } else {
    need = (eat * 0.8) / Math.max(0.05, yieldMean);
  }
  return Math.min(Math.floor(adults * MAX_FARM_SHARE) || adults, Math.max(1, Math.ceil(need)));
}

/** Hands an unfinished site (or a damaged wall) can use; a fortification that cannot close takes nobody. */
export function siteSlots(b: Pick<BuildingInstance, 'type' | 'stage' | 'progress' | 'hp' | 'maxHp'>, canClose: boolean): number {
  // A damaged wall can be patched until the last few points, which only go on once the tile is clear
  if (b.stage === 'complete') return b.hp < b.maxHp && (canClose || b.hp < b.maxHp - 8) ? 2 : 0;
  if (b.progress >= 99 && !canClose) return 0;
  const work = BUILDINGS[b.type]?.buildWork ?? 14;
  if (b.type === 'road' || b.type === 'bridge' || b.type === 'wall') return work >= 20 ? 2 : 1;
  return work >= 24 ? 3 : 2;
}

/**
 * Most builders the clan may post: never more than its sites can use, and no more of its labour than its
 * Industry allows once the fields are staffed.
 */
export function builderCap(slots: number, adults: number, farmers: number, industry: number): number {
  if (slots <= 0) return 0;
  const share = Math.ceil(adults * (0.22 + industry / 400));
  return Math.max(0, Math.min(slots, share, adults - farmers));
}

/** Warriors the war budget allows: a floor while at war, a ceiling while drilling in peace. */
export function warriorQuota(adults: number, warBudget: number, atWar: boolean, hasPost: boolean): { min: number; max: number } {
  const min = atWar ? Math.floor(adults * warBudget) : 0;
  const max = hasPost || atWar ? Math.max(min, Math.ceil(adults * warBudget)) : 0;
  return { min, max };
}

/** Which of a clan's adults suit a role best: their own job first, then traits, then a steady order by id. */
export function affinity(p: Person, role: BoardRole): number {
  const job: PersonJob = role === 'clearer' ? (p.job === 'woodcutter' ? 'woodcutter' : 'builder') : role;
  let s = p.job === job ? 10 : 0;
  const has = (t: string) => p.traits.includes(t as never);
  if (role === 'warrior') s += (has('Brave') ? 4 : 0) + (has('Hot-headed') ? 3 : 0) - (has('Kind') ? 2 : 0);
  if (role === 'builder') s += (has('Clever') ? 3 : 0) + (has('Stoic') ? 2 : 0) - (has('Lazy') ? 3 : 0);
  if (role === 'farmer') s += (has('Kind') ? 1 : 0) + (has('Stoic') ? 1 : 0);
  if (role === 'woodcutter' || role === 'clearer') s += has('Brave') ? 1 : 0;
  return s;
}

export interface BoardInput {
  clan: Clan;
  season: Season;
  totalDays: number;
  pop: number;
  /** Adults free for the board (not the chief, an army, a trip, an elder or a wizard). */
  adults: number;
  /** How many of those adults are farmers right now. */
  farmersNow: number;
  farms: { r: number; c: number }[];
  granaries: number;
  sites: { r: number; c: number; slots: number; priority: number }[];
  clearings: { r: number; c: number }[];
  lumber: { r: number; c: number }[];
  warPosts: { r: number; c: number }[];
  /** Fallback work spot (the town centre). */
  home: { r: number; c: number };
  atWar: boolean;
  warBudget: number;
}

/** Post the season's work orders and quotas. */
export function postJobBoard(input: BoardInput): JobBoard {
  const { clan, adults, pop } = input;
  const yieldNow = farmerYield(clan, SEASON_EFFECTS[input.season].foodYieldMult, input.granaries);
  const yieldMean = farmerYield(clan, MEAN_FOOD_YIELD, input.granaries);
  const food = clan.stockpile.food;
  const reserve = seasonReserveFor(pop);
  const guards: string[] = [];

  let farmMin = farmerQuota({ pop, adults, food, yieldNow, yieldMean });
  if (food < reserve) {
    // Guardrail: the granary is below a season, so the fields keep everyone on them and every finished farm
    // keeps a worker
    const keep = Math.min(adults, Math.max(input.farmersNow, input.farms.length));
    if (keep > farmMin) guards.push(`fields held: ${keep} farmers stay (granary ${Math.round(food)} < ${Math.round(reserve)})`);
    farmMin = Math.max(farmMin, keep);
  }

  const clearMax = Math.min(3, input.clearings.length * 2, Math.max(0, adults - farmMin));
  const slots = input.sites.reduce((a, s) => a + s.slots, 0);
  const buildMax = builderCap(slots, adults, farmMin + clearMax, clan.temperament.industry);
  if (slots > 0 && buildMax < slots) guards.push(`builders capped at ${buildMax} of ${slots} site hands`);
  const buildMin = Math.min(buildMax, input.sites.length ? 1 + Math.floor(adults / 12) : 0);
  const war = warriorQuota(adults, input.warBudget, input.atWar, input.warPosts.length > 0);
  const warMin = Math.min(war.min, Math.max(0, adults - farmMin - clearMax - buildMin));
  const lowWood = clan.stockpile.wood < pop * 3;
  const woodMin = lowWood && input.lumber.length ? Math.ceil(adults * (input.season === 'Winter' ? 0.2 : 0.12)) : 0;

  const orders: WorkOrder[] = [];
  const spread = (role: BoardRole, spots: { r: number; c: number }[], total: number) => {
    if (!spots.length || total <= 0) return;
    const per = Math.ceil(total / spots.length);
    for (const s of spots) orders.push({ role, r: s.r, c: s.c, slots: per, filled: 0 });
  };
  spread('farmer', input.farms.length ? input.farms : [input.home], Math.max(farmMin, input.farms.length));
  spread('clearer', input.clearings, clearMax);
  for (const s of [...input.sites].sort((a, b) => b.priority - a.priority || a.r - b.r || a.c - b.c)) {
    if (s.slots > 0) orders.push({ role: 'builder', r: s.r, c: s.c, slots: s.slots, filled: 0 });
  }
  spread('warrior', input.warPosts.length ? input.warPosts : [input.home], war.max);
  spread('woodcutter', input.lumber, Math.max(woodMin, input.lumber.length));

  return {
    totalDays: input.totalDays,
    adults,
    quotas: {
      farmer: { min: farmMin, max: adults },
      clearer: { min: 0, max: clearMax },
      builder: { min: buildMin, max: buildMax },
      warrior: { min: warMin, max: war.max },
      woodcutter: { min: woodMin, max: adults },
    },
    orders,
    seasonReserve: reserve,
    dailyNeed: pop * FOOD_PER_PERSON_PER_DAY,
    guards,
  };
}

/** Give a person the next open order for a role, spreading folk across the sites. */
function takeOrder(board: JobBoard, role: BoardRole): WorkOrder | null {
  const open = board.orders.filter((o) => o.role === role && o.filled < o.slots);
  if (!open.length) {
    // Every spot is at its share: farms and timber camps take any extra hands, building sites never do
    if (role === 'builder' || role === 'clearer') return null;
    const any = board.orders.filter((o) => o.role === role);
    if (!any.length) return null;
    return any.reduce((a, b) => (b.filled < a.filled ? b : a));
  }
  return open.reduce((a, b) => (b.filled < a.filled ? b : a));
}

/** Count of folk the board has placed in each role. */
export type Staffed = Record<BoardRole, number>;

/**
 * Staff the board from the free adults: first every role up to its floor (fields first), then builders and
 * warriors up to their ceilings. Returns the folk left for ordinary trades.
 */
export function staffJobBoard(world: WorldState, board: JobBoard, pool: Person[]): { rest: Person[]; staffed: Staffed } {
  const free = new Set(pool.map((p) => p.id));
  const staffed: Staffed = { farmer: 0, builder: 0, clearer: 0, warrior: 0, woodcutter: 0 };
  const assign = (role: BoardRole, upTo: number) => {
    while (staffed[role] < upTo) {
      const cands = pool.filter((p) => free.has(p.id));
      if (!cands.length) return;
      const order = takeOrder(board, role);
      if (!order) return;
      const p = cands.reduce((best, q) => {
        const d = affinity(q, role) - affinity(best, role);
        return d > 0 || (d === 0 && q.id < best.id) ? q : best;
      });
      free.delete(p.id);
      order.filled++;
      staffed[role]++;
      p.workTile = { r: order.r, c: order.c };
      p.job = role === 'clearer'
        ? (world.grid[order.r]?.[order.c]?.terrain === 'forest' ? 'woodcutter' : 'builder')
        : role;
    }
  };
  const q = board.quotas;
  assign('farmer', q.farmer.min);
  assign('clearer', q.clearer.max);
  assign('builder', q.builder.min);
  assign('warrior', q.warrior.min);
  assign('woodcutter', q.woodcutter.min);
  assign('builder', q.builder.max);
  assign('warrior', q.warrior.max);
  return { rest: pool.filter((p) => free.has(p.id)), staffed };
}
