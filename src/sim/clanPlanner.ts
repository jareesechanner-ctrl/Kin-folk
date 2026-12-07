// Clan planner: the upper layer of the clan AI. Each season (and between seasons, for the build queue) it scores
// the clan's goals by utility (need weighted by temperament and culture), and decomposes each goal HTN-style:
// the goal is a compound task, a method is picked by its preconditions, and the method yields primitive tasks
// (buildings to raise). The Job Board (jobBoard.ts) staffs the result.
//
// Goals: seat, housing, food, era milestones, industry, defence, civic, learning, martial, faith, streets, the
// Realm road, uniting the realm, war, trade and expansion. Everything is deterministic: phrasing varies by a hash
// of the clan and the season, never by a random draw.
import { harbourSites } from './water';
import { STAGE_ORDER } from './constants';
import { openGateSites, wallGaps, wallRingTiles } from './cityPlan';
import { eraOf, nextEraProblem } from './eras';
import { capitalsJoined, capitals, wayComponents } from './realmGoal';
import { getRelation, distanceBetweenClans } from './diplomacy';
import { hasTouchingBorder } from './buildings';
import { countClanHousing, getClanPeople } from './people';
import { seasonReserveFor } from './jobBoard';
import type {
  BuildingType, Clan, ClanGoalId, ClanPlan, ClanThinkingItem, Culture, Season, Settlement, Temperament, WorldState,
} from './types';

export interface PlanContext {
  clanId: string;
  t: Temperament;
  culture: Pick<Culture, 'wayOfLife' | 'values'>;
  era: 1 | 2 | 3 | 4;
  /** Capital's growth stage as an index (Hamlet 0 ... City 3). */
  stageOrd: number;
  season: Season;
  /** Changes each season; picks the wording of each thought. */
  variant: number;
  pop: number;
  housing: number;
  stock: { food: number; wood: number; stone: number; gold: number; iron: number };
  counts: Partial<Record<BuildingType, number>>;
  /** Why the clan has not yet reached its next era ('' when it has, or is at the top). */
  milestone: string;
  capitalName: string;
  hasBlueprint: boolean;
  wallRing: number;
  /** Open tiles left in the capital's wall line (a ringed town plan). */
  wallGaps?: number;
  /** Street crossings of the wall ring still without a gatehouse (blueprint towns), or 4 - gatehouses otherwise. */
  openGates: number;
  openGrass: number;
  activeClearings: number;
  settlements: number;
  aliveClans: number;
  /** A rival close by and on bad terms (or at war): walls and towers matter. */
  hasTenseNeighbor: boolean;
  /** Any rival touching borders or on bad terms. */
  tenseOrBorder: boolean;
  foe: { name: string; state: string; opinion: number } | null;
  atWar: boolean;
  leader: { name: string; traits: string[] } | null;
  /** Nearest founding seat not yet joined to ours by road (and not at war with us), if any. */
  roadTarget: string | null;
  /** Towns of ours with a river, lake or shore at hand but no dock yet. */
  harbourSites?: number;
}

export interface PlannedGoal {
  id: ClanGoalId;
  utility: number;
  /** The HTN method chosen for this goal. */
  method: string;
  /** Primitive tasks: buildings to raise, best first. */
  tasks: BuildingType[];
  thought: ClanThinkingItem;
}

function vary<T>(ctx: PlanContext, salt: number, options: T[]): T {
  let h = 2166136261 ^ (ctx.variant + salt * 7919);
  for (let i = 0; i < ctx.clanId.length; i++) h = Math.imul(h ^ ctx.clanId.charCodeAt(i), 16777619);
  return options[Math.abs(h) % options.length];
}

/** Beds short of what the clan needs: room for everyone, a little to grow, and the head-count the next era asks. */
export function bedsShortFor(ctx: Pick<PlanContext, 'pop' | 'housing' | 'era'>): number {
  const eraPopNeed = ({ 1: 15, 2: 30, 3: 50, 4: 0 } as const)[ctx.era];
  return Math.max(0, ctx.pop + 3 + Math.ceil(ctx.pop * 0.1) - ctx.housing, Math.min(eraPopNeed, ctx.pop + 8) - ctx.housing);
}

/** Fields the clan wants for its head-count. */
export function farmsWanted(pop: number): number {
  return Math.ceil(pop / 5) + 1;
}

/** Share of working adults the war goal may draw as warriors. */
export function warBudgetFor(ctx: PlanContext): number {
  const a = ctx.t.aggression;
  const hot = !!ctx.leader && (ctx.leader.traits.includes('Hot-headed') || ctx.leader.traits.includes('Brave'));
  if (ctx.atWar) return Math.min(0.45, 0.2 + a / 400 + (hot ? 0.05 : 0));
  if (ctx.foe) return 0.08 + a / 600;
  if (ctx.leader?.traits.includes('Hot-headed') && a > 50) return 0.1;
  return (ctx.counts.barracks || ctx.counts.watchtower) ? 0.03 + a / 700 : 0;
}

/** Score and decompose every goal the clan has right now, highest utility first. */
export function planClanGoals(ctx: PlanContext): PlannedGoal[] {
  const { t, counts, pop, housing, stock } = ctx;
  const goals: PlannedGoal[] = [];
  const add = (id: ClanGoalId, utility: number, method: string, tasks: BuildingType[], goal: string, reason: string,
    category: ClanThinkingItem['category']) => {
    goals.push({ id, utility: Math.round(utility), method, tasks, thought: { goal, reason, priority: Math.round(utility), category } });
  };
  const n = (b: BuildingType) => counts[b] || 0;
  const way = ctx.culture.wayOfLife;
  const values = ctx.culture.values;
  const foodPerHead = stock.food / Math.max(1, pop);
  const reserve = seasonReserveFor(pop);
  const foodLow = stock.food < reserve;

  // Seat: a town without its hall builds that before anything
  if (!n('longhouse')) add('seat', 100, 'hall', ['longhouse'], `Raise a longhouse for ${ctx.capitalName}`, 'Every clan needs a hall to gather in', 'economy');

  // Housing: beds first (the demand layer), then room to grow
  const bedsShort = bedsShortFor(ctx);
  if (bedsShort > 0) {
    add('housing', 92 + Math.min(8, bedsShort), 'beds', ['house'],
      vary(ctx, 1, ['Build new cottages', 'House every family', 'Roof the crowded households']),
      `${pop} folk, ${housing} beds; ${bedsShort} short`, 'economy');
  } else if (pop >= Math.min(housing - 2, housing * 0.85)) {
    add('housing', 68 + t.ambition * 0.08, 'room to grow', ['house'],
      vary(ctx, 2, ['Build cottages ahead of growth', 'Lay out new homesteads']),
      `Town filling up (${pop}/${housing} beds), Ambition ${t.ambition}`, 'economy');
  }

  // Food: fields for the head-count, a granary for the lean season, and a way to fill the gap when stores are low
  const short = Math.max(0, farmsWanted(pop) - n('farm'));
  const foodTasks: BuildingType[] = [];
  if (short > 0) foodTasks.push('farm');
  // A town on the water fishes: a dock feeds as well as a field
  if ((ctx.harbourSites ?? 0) > 0 && (foodLow || short > 0)) foodTasks.push('docks');
  if (!n('granary') && (ctx.season === 'Summer' || ctx.season === 'Autumn' || foodLow)) foodTasks.push('granary');
  const foodU = (foodTasks.length || foodLow ? 50 : 30) + short * 7 + (foodLow ? 35 : 0) + (ctx.season === 'Autumn' ? 5 : 0) + t.industry * 0.05;
  if (foodLow && foodPerHead < 4 && t.aggression >= 65 && t.openness < 45) {
    add('food', foodU, 'raid', foodTasks, 'Raid neighbours for grain',
      `Food tight (${Math.round(stock.food)}), Aggression ${t.aggression}, insular (${t.openness})`, 'war');
  } else if (foodLow && t.openness >= 60) {
    add('food', foodU, 'trade', foodTasks, vary(ctx, 3, ['Secure food via trade & farms', 'Barter for grain, sow more fields']),
      `Low reserves (${Math.round(stock.food)} of ${Math.round(reserve)} for a season), Openness ${t.openness}`, 'economy');
  } else if (ctx.openGrass < 4 && pop >= 9) {
    add('food', foodU, 'clear land', foodTasks,
      ctx.activeClearings ? 'Clear forest & marsh for farmland' : 'Plan land clearing for new fields',
      `${ctx.openGrass} open plots near ${ctx.capitalName}; clearing yields timber and room for farms`, 'expansion');
  } else {
    add('food', foodU, 'fields', foodTasks,
      vary(ctx, 4, ['Expand farms & granaries', 'Sow new fields', 'Fill the granaries']),
      foodLow ? `Stores ${Math.round(stock.food)} below a season (${Math.round(reserve)})` :
        `${n('farm')} fields for ${pop} mouths, Industry ${t.industry}`, 'economy');
  }

  // Era milestones: whatever the next era is missing goes up the queue; ambitious clans chase it harder
  const m = ctx.milestone;
  if (m) {
    const tasks: BuildingType[] = [];
    if (/stone walls|schoolhouse|scriptorium/.test(m) && stock.stone < 18 && !n('quarry') && !n('market')) tasks.push('quarry', 'market');
    if (/stone walls/.test(m) && !n('wall') && !n('gatehouse')) tasks.push('gatehouse', 'wall');
    if (/schoolhouse/.test(m)) tasks.push('schoolhouse');
    if (/scriptorium/.test(m)) tasks.push('scriptorium');
    if (/iron/.test(m)) tasks.push('mine');
    if (/lumber camp or quarry/.test(m)) tasks.push('lumber_camp', 'quarry');
    if (/people/.test(m)) tasks.push('house');
    if (/food to spare/.test(m)) tasks.push('farm', 'granary');
    if (/gold/.test(m) && !n('market')) tasks.push('market');
    const waiting = /more years/.test(m);
    add('era', waiting ? 40 : 78 + t.ambition * 0.12, waiting ? 'hold' : 'milestone', tasks,
      waiting ? 'Hold the kingdom together' : vary(ctx, 5, [`Reach Era ${ctx.era + 1}`, 'Grow into the next age', `Meet the Era ${ctx.era + 1} test`]),
      m, 'culture');
  } else if (ctx.era >= 4) {
    const tasks: BuildingType[] = [];
    if (!n('alchemist')) tasks.push('alchemist');
    if (!n('hospital')) tasks.push('hospital');
    if (!n('steel_mill') && (n('mine') || stock.iron >= 40)) tasks.push('steel_mill');
    if (!n('research_lab') && (values === 'Knowledge' || n('scriptorium'))) tasks.push('research_lab');
    if (tasks.length) add('era', 62 + t.ambition * 0.1, 'high works', tasks, 'Raise the works of the High Age', `Era 4, Ambition ${t.ambition}`, 'culture');
  }

  // Industry: timber, stone, ore, a harbour for seafarers, and a market once surplus piles up
  {
    const tasks: BuildingType[] = [];
    if (n('lumber_camp') < (pop >= 14 && stock.wood < pop * 6 ? 2 : 1)) tasks.push('lumber_camp');
    if (!n('quarry')) tasks.push('quarry');
    if (!n('mine') && (way === 'Miners' || way === 'Smiths' || pop >= 12)) tasks.push('mine');
    if ((ctx.harbourSites ?? 0) > 0 || (!n('docks') && way === 'Seafarers')) tasks.push('docks');
    if (!n('market') && (stock.wood > (40 + pop * 3) * 3 || stock.food > pop * 40)) tasks.push('market');
    add('industry', 52 + t.industry * 0.2 + (stock.wood < pop * 3 ? 10 : 0) - (tasks.length ? 0 : 20), way === 'Miners' ? 'ore' : 'timber', tasks,
      way === 'Miners' ? 'Gather ore & stone' : vary(ctx, 6, ['Gather timber & winter stores', 'Fell timber, cut stone', 'Stock the woodpiles']),
      `${way} tradition, Industry ${t.industry}`, 'economy');
  }

  // Defence: gatehouses on the avenues, then the wall ring (from spare timber only), then towers
  const wantsDefences = ctx.hasTenseNeighbor || t.aggression >= 60 || t.openness <= 38;
  // A ring that is under way gets finished, gates and all, even once the danger has passed
  const ringBegun = n('wall') >= 4;
  if ((ctx.tenseOrBorder || t.openness < 45 || wantsDefences || ringBegun) && ctx.stageOrd >= 1) {
    const tasks: BuildingType[] = [];
    if (wantsDefences || ringBegun) {
      if (ctx.openGates > 0) tasks.push('gatehouse');
      // Close the ring: walls go up while the wall line has gaps (a ring with a hole in it keeps nobody out)
      if ((ctx.wallGaps ?? (ctx.wallRing - n('wall'))) > 0 && stock.wood >= 60) tasks.push('wall');
      if (ctx.stageOrd >= 2 && n('watchtower') < (ctx.hasTenseNeighbor ? 2 : 1)) tasks.push('watchtower');
    }
    const walls = n('wall') + n('gatehouse');
    add('defence', 38 + t.aggression * 0.25 + (ctx.hasTenseNeighbor ? 22 : 0) + (t.openness < 40 ? 8 : 0),
      walls ? 'upgrade' : 'palisade', tasks,
      walls ? 'Upgrade walls & border watchtowers' : vary(ctx, 7, ['Fortify borders with palisades & towers', 'Ring the town in timber']),
      ctx.tenseOrBorder ? `Rival borders press near ${ctx.capitalName}` : `Insular spirit (Openness ${t.openness}), guarding homeland`, 'war');
  }

  if (ctx.stageOrd >= 1) {
    const civic: BuildingType[] = [];
    if (!n('healer_hut')) civic.push('healer_hut');
    if (!n('market') && (t.openness >= 45 || way === 'Traders')) civic.push('market');
    if (!n('tavern')) civic.push('tavern');
    if (ctx.stageOrd >= 2 && !n('workshop')) civic.push('workshop');
    if (ctx.stageOrd >= 2 && (ctx.harbourSites ?? 0) > 0) civic.push('docks');
    if (civic.length) add('civic', 44 + t.openness * 0.12 + t.industry * 0.05, 'town life', civic,
      vary(ctx, 8, ['Build market & workshop', 'Give the town a healer and a tavern', 'Make the town a place to live']),
      `Openness ${t.openness}, Values: ${values}`, 'economy');

    const learning: BuildingType[] = [];
    if (!n('schoolhouse') && (values === 'Knowledge' || pop >= 16)) learning.push('schoolhouse');
    if (ctx.stageOrd >= 2 && !n('scriptorium') && (values === 'Knowledge' || n('schoolhouse'))) learning.push('scriptorium');
    if (learning.length) add('learning', 42 + (values === 'Knowledge' ? 18 : 0) + t.ambition * 0.05, 'letters', learning,
      vary(ctx, 9, ['Teach the young their letters', 'Found a school']), `Values: ${values}`, 'culture');

    const martial: BuildingType[] = [];
    if (!n('smithy')) martial.push('smithy');
    if (!n('barracks') && (t.aggression >= 45 || pop >= 15)) martial.push('barracks');
    if (martial.length) add('martial', 34 + t.aggression * 0.3, 'arms', martial,
      stock.gold >= 45 && t.aggression >= 65 ? 'Arm warriors at the forge' : vary(ctx, 10, ['Raise a forge and a drill yard', 'Train the levy']),
      `Aggression ${t.aggression}`, 'war');
  }

  {
    const faith: BuildingType[] = [];
    if (ctx.stageOrd >= 2 && !n('temple') && t.piety >= 45) faith.push('temple');
    if (ctx.stageOrd >= 3 && !n('monument') && (t.piety >= 60 || t.ambition >= 65)) faith.push('monument');
    if (faith.length) add('faith', 28 + t.piety * 0.4 + (values === 'Faith' ? 10 : 0), 'sacred works', faith,
      'Raise sacred temple or monument', `Piety ${t.piety}${stock.gold >= 45 ? `, treasury ${Math.round(stock.gold)}g` : ''}`, 'culture');
  }

  // Streets: a blueprint town paves its reserved streets as its land reaches them
  const roads = n('road');
  if (roads < 4 || (ctx.hasBlueprint && roads < 60)) {
    add('streets', 30 + (bedsShort > 0 ? 20 : 0) + (roads < 4 ? 30 : 0), 'pave', ['road'], 'Pave the town streets', `${roads} street tiles laid`, 'expansion');
  }

  if (ctx.roadTarget) {
    add('realm_road', 40 + t.openness * 0.2 + t.ambition * 0.15, 'trunk road', [],
      vary(ctx, 11, [`Lay the realm road to ${ctx.roadTarget}`, `Join ${ctx.roadTarget} by road`]),
      `Openness ${t.openness}; roads bind the realm`, 'diplomacy');
  }
  if (t.ambition > 60 && ctx.aliveClans > 1) {
    const conquest = t.aggression >= 55;
    add('realm', 55 + t.ambition * 0.35, conquest ? 'conquest' : 'union', [],
      conquest ? 'Unite the Realm by conquest' : 'Unite the Realm by dynastic union',
      `High Ambition (${t.ambition}) drives the clan toward realm hegemony`, conquest ? 'war' : 'diplomacy');
  }

  const hot = !!ctx.leader && (ctx.leader.traits.includes('Hot-headed') || ctx.leader.traits.includes('Brave'));
  if (ctx.foe) {
    const war = ctx.foe.state === 'war' || ctx.foe.state === 'blood_feud';
    add('war', (war ? 85 : 62) + t.aggression * 0.2 + (hot ? 12 : 0), war ? 'press' : 'avenge', [],
      war ? `Press war against ${ctx.foe.name}` : `Avenge slight from ${ctx.foe.name}`,
      `Opinion ${ctx.foe.opinion}, Loyalty ${t.loyalty}, ${hot ? `${ctx.leader!.name} is ${ctx.leader!.traits[0]}` : `Aggression ${t.aggression}`}`, 'war');
  } else if (ctx.leader?.traits.includes('Hot-headed') && t.aggression > 50) {
    add('war', 64, 'drill', [], 'Drill levies & test borders', `Chief ${ctx.leader.name} is Hot-headed, Aggression ${t.aggression}`, 'war');
  }

  if (!ctx.tenseOrBorder && t.openness >= 60) {
    add('trade', 50 + t.openness * 0.15, 'pacts', [], vary(ctx, 12, ['Seek trade pacts & dynastic union', 'Send caravans to friendly halls']),
      `Welcoming culture (Openness ${t.openness})`, 'diplomacy');
  }

  if (pop >= housing - 1 && t.ambition >= 60 && ctx.settlements < 2 && pop >= 18) {
    const dir = vary(ctx, 13, ['east', 'north', 'west', 'south']);
    add('expansion', 70 + t.ambition * 0.2, 'outpost', [], `Found new outpost (${dir})`,
      `Crowded (${pop}/${housing} beds), Ambition ${t.ambition}`, 'expansion');
  }

  return goals.sort((a, b) => b.utility - a.utility || a.id.localeCompare(b.id));
}

/** The build queue: every goal's tasks in utility order, each building once. */
export function buildQueue(goals: PlannedGoal[]): BuildingType[] {
  const seen = new Set<BuildingType>();
  const out: BuildingType[] = [];
  for (const g of goals) for (const b of g.tasks) if (!seen.has(b)) { seen.add(b); out.push(b); }
  return out;
}

/** Read the world into a planning context for one clan. */
export function gatherPlanContext(world: WorldState, clan: Clan, capital: Settlement): PlanContext {
  const counts: Partial<Record<BuildingType, number>> = {};
  for (const row of world.grid) for (const tile of row) {
    const b = tile.building;
    if (b && b.clanId === clan.id) counts[b.type] = (counts[b.type] || 0) + 1;
  }
  let openGrass = 0, activeClearings = 0;
  for (let dr = -3; dr <= 3; dr++) for (let dc = -3; dc <= 3; dc++) {
    const tile = world.grid[capital.centerR + dr]?.[capital.centerC + dc];
    if (!tile) continue;
    if (tile.clearingTask?.clanId === clan.id) activeClearings++;
    if (tile.terrain === 'grassland' && !tile.building) openGrass++;
  }
  const rivals = Object.values(world.clans).filter((o) => o.alive && o.id !== clan.id);
  const bad = (s: string) => s === 'war' || s === 'blood_feud';
  const hasTenseNeighbor = rivals.some((o) => {
    const rel = getRelation(world, clan.id, o.id);
    return ((hasTouchingBorder(world, clan.id, o.id) || distanceBetweenClans(world, clan.id, o.id) <= 10) &&
      (rel.state === 'tense' || rel.state === 'rival' || rel.opinion < -10)) || bad(rel.state);
  });
  const tenseOrBorder = rivals.some((o) => {
    const rel = getRelation(world, clan.id, o.id);
    return hasTouchingBorder(world, clan.id, o.id) || rel.state === 'tense' || rel.state === 'rival' || bad(rel.state);
  });
  const enemies = rivals.filter((o) => {
    const rel = getRelation(world, clan.id, o.id);
    return bad(rel.state) || rel.opinion <= -35;
  });
  const foeClan = enemies.find((o) => bad(getRelation(world, clan.id, o.id).state)) ?? enemies[0];
  const foeRel = foeClan ? getRelation(world, clan.id, foeClan.id) : null;
  const leader = clan.leaderId ? world.people[clan.leaderId] : null;

  // The Realm road: the nearest founding seat not yet joined to ours by way, and not one we are at war with
  let roadTarget: string | null = null;
  const caps = capitals(world);
  const seat = caps.find((s) => s.clanId === clan.id);
  if (seat && seat.stage !== 'Hamlet') {
    const comp = wayComponents(world);
    roadTarget = caps.filter((s) => s.clanId !== clan.id && !capitalsJoined(world, seat, s, comp) &&
        !bad(getRelation(world, clan.id, s.clanId).state))
      .sort((a, b) => Math.hypot(a.centerR - seat.centerR, a.centerC - seat.centerC) - Math.hypot(b.centerR - seat.centerR, b.centerC - seat.centerC))[0]
      ?.name ?? null;
  }

  return {
    clanId: clan.id,
    t: clan.temperament,
    culture: clan.culture,
    era: eraOf(clan),
    stageOrd: STAGE_ORDER[capital.stage],
    season: world.season,
    variant: world.year * 4 + ['Spring', 'Summer', 'Autumn', 'Winter'].indexOf(world.season),
    pop: getClanPeople(world, clan.id).length,
    housing: countClanHousing(world, clan.id),
    stock: { food: clan.stockpile.food, wood: clan.stockpile.wood, stone: clan.stockpile.stone, gold: clan.stockpile.gold, iron: clan.stockpile.iron },
    counts,
    milestone: nextEraProblem(world, clan) ?? '',
    capitalName: capital.name,
    hasBlueprint: !!capital.blueprint,
    wallRing: wallRingTiles(world, capital).length,
    wallGaps: wallGaps(world, capital).length,
    openGates: capital.blueprint ? openGateSites(world, capital, clan.id).length : Math.max(0, 4 - (counts.gatehouse ?? 0)),
    openGrass,
    activeClearings,
    settlements: Object.values(world.settlements).filter((s) => s.clanId === clan.id).length,
    aliveClans: Object.values(world.clans).filter((c) => c.alive).length,
    hasTenseNeighbor,
    tenseOrBorder,
    foe: foeClan && foeRel ? { name: foeClan.name, state: foeRel.state, opinion: foeRel.opinion } : null,
    atWar: rivals.some((o) => bad(getRelation(world, clan.id, o.id).state)),
    leader: leader ? { name: leader.name, traits: [...leader.traits] } : null,
    roadTarget,
    harbourSites: harbourSites(world, clan.id).length,
  };
}

/** Plan for a clan, store the plan on it, and return the ranked goals. */
export function planClan(world: WorldState, clan: Clan, capital: Settlement): { ctx: PlanContext; goals: PlannedGoal[] } {
  const ctx = gatherPlanContext(world, clan, capital);
  const goals = planClanGoals(ctx);
  const plan: ClanPlan = {
    totalDays: world.totalDays,
    goals: goals.map((g) => ({ id: g.id, utility: g.utility, method: g.method })),
    warBudget: warBudgetFor(ctx),
    atWar: ctx.atWar,
  };
  clan.plan = plan;
  return { ctx, goals };
}
