// Siege and wall defence.
//
// A walled town is not taken in one roll. The attackers ring it, pick a plan and work at one point of the wall:
//   gate      a ram against the gatehouse (gates give way faster than wall, but towers flank them)
//   breach    rams and picks against the weakest wall section; only that section falls
//   escalade  ladders against a low wall with a thin garrison; a Concrete Blast Wall cannot be scaled
//   starve    a blockade that eats the town's stores until hunger opens the gates
// Each wall tier holds longer, fires harder from the wall walk and is harder to scale (WALL_TIERS).
// Everything here is deterministic: the only randomness comes from the SeededRNG passed in.
import { canFieldSiegeEngines } from './eras';
import { WALL_TIERS } from './constants';
import { NEIGHBOURS, tileMoveCost } from './pathfinding';
import { addEvent, getClanPeople, killPerson } from './people';
import { SeededRNG } from './rng';
import { BUILDINGS } from './constants';
import type { ArmyGroup, Person, Settlement, SiegePlanOption, SiegeRoute, WorldState } from './types';

type Tier = 1 | 2 | 3 | 4;

/** Longest a siege is pressed before the attackers strike camp. */
export const SIEGE_MAX_DAYS = 45;
/** Attackers below this morale give up the siege. */
export const SIEGE_BREAK_MORALE = 25;
/** Morale lost for each attacker who falls beneath the walls. */
export const MORALE_PER_FALLEN = 4;
const LADDER_PREP_DAYS = 1;

/** Morale the besiegers lose each day just from sitting under a wall of this tier. */
export function siegeMoraleDrain(tier: Tier, route: SiegeRoute): number {
  return route === 'starve' ? 0.5 : 0.4 + 0.35 * tier;
}

/** Ram and pick damage per day against one section. */
export function ramDamage(attackers: number, engines: boolean, tier: Tier, gate: boolean): number {
  return (6 + 2.2 * attackers) * (engines ? 1.8 : 1) * (gate ? 1.5 : 1) / WALL_TIERS[tier].siegeHardness;
}

/** Attackers expected to fall per day to fire from the wall walk and the towers covering the point. */
export function wallFirePerDay(defenders: number, tier: Tier, cover: number, route: SiegeRoute, gate = false): number {
  if (route === 'starve') return 0.02 * cover;
  return Math.min(defenders, 10) * WALL_TIERS[tier].wallFire + cover * 0.1 + (gate ? 0.05 : 0);
}

/** Chance one ladder assault takes the wall walk, or 0 when the wall cannot be scaled. */
export function escaladeChance(attackers: number, morale: number, defenders: number, tier: Tier, cover: number): number {
  const difficulty = WALL_TIERS[tier].ladderDifficulty;
  if (difficulty === null) return 0;
  const ratio = (attackers * (0.5 + morale / 200)) / (defenders * difficulty * 1.4 + cover * 1.5 + 1);
  return Math.max(0.05, Math.min(0.9, ratio * 0.6));
}

/** Daily stores the blockaded town loses: its fields outside the walls can't be worked. */
export function blockadeDrain(townPop: number): number {
  return Math.max(2, townPop * 0.6);
}

export interface SiegePiece {
  r: number;
  c: number;
  kind: 'wall' | 'gate';
  tier: Tier;
  hp: number;
  /** Defender watchtowers in range of this point. */
  cover: number;
}

export interface SiegeInput {
  attackers: number;
  morale: number;
  engines: boolean;
  /** Days of food the attacking clan can send the camp. */
  attackerFood: number;
  defenders: number;
  defenderFood: number;
  townPop: number;
  pieces: SiegePiece[];
  ladderTries?: number;
}

const tierName = (tier: Tier) => WALL_TIERS[tier].name;

/**
 * The attacker's siege plan scorer. Every route is costed in days and expected losses against the defences
 * actually standing; a route the army can't finish before its morale or the season gives out is marked down
 * hard. Options come back best first. A best score below zero means no plan is worth trying.
 */
export function scoreSiegeOptions(input: SiegeInput): SiegePlanOption[] {
  const { attackers, morale, engines, defenders, pieces } = input;
  const out: SiegePlanOption[] = [];
  if (!pieces.length || attackers <= 0) return out;
  const moraleDays = (drain: number, lossPerDay: number) =>
    Math.max(0, morale - SIEGE_BREAK_MORALE) / Math.max(0.1, drain + lossPerDay * MORALE_PER_FALLEN);
  const finish = (option: Omit<SiegePlanOption, 'score'>, perDay: number, feasibleDays: number) => {
    let score = 100 - perDay * option.estDays - 110 * (option.estLosses / attackers);
    if (option.estDays > Math.min(SIEGE_MAX_DAYS, feasibleDays)) {
      score -= 80;
      option.reason += ' (the walls would outlast the army)';
    }
    out.push({ ...option, score: Math.round(score * 10) / 10 });
  };

  // Rams on the gate, or rams and picks on a wall section
  for (const p of pieces) {
    const gate = p.kind === 'gate';
    const route: SiegeRoute = gate ? 'gate' : 'breach';
    const days = Math.ceil(p.hp / ramDamage(attackers, engines, p.tier, gate));
    const loss = wallFirePerDay(defenders, p.tier, p.cover, route, gate);
    finish({
      route, r: p.r, c: p.c, tier: p.tier, estDays: days, estLosses: Math.round(days * loss * 10) / 10,
      reason: gate ? `Ram the ${tierName(p.tier).toLowerCase()} gate` : `Breach the ${tierName(p.tier).toLowerCase()} at its weakest point`,
    }, 2, moraleDays(siegeMoraleDrain(p.tier, route), loss));
  }

  // Ladders over a wall section
  for (const p of pieces) {
    if (p.kind !== 'wall') continue;
    const chance = escaladeChance(attackers, morale, defenders, p.tier, p.cover);
    if (chance <= 0) continue;
    const tries = 1 / chance;
    const losses = (tries - 1) * 0.22 * attackers + 0.08 * attackers;
    const option = {
      route: 'escalade' as const, r: p.r, c: p.c, tier: p.tier,
      estDays: Math.ceil(LADDER_PREP_DAYS + tries), estLosses: Math.round(losses * 10) / 10,
      reason: `Scale the ${tierName(p.tier).toLowerCase()} by ladder (${Math.round(chance * 100)}% a try)`,
    };
    finish(option, 2, chance < 0.25 ? 0 : Infinity);
    out[out.length - 1].score -= 12 * (input.ladderTries ?? 0);
  }

  // Starve the town out: slow, but costs few lives
  const camp = [...pieces].sort((a, b) => a.cover - b.cover)[0];
  const spare = input.defenderFood - input.townPop * 2;
  const starveDays = Math.ceil(Math.max(4, spare / blockadeDrain(input.townPop))) + 2;
  const sustain = input.attackerFood / Math.max(1, attackers * 0.3);
  const starveLoss = wallFirePerDay(defenders, camp.tier, camp.cover, 'starve');
  // A blockade needs enough men to ring the walls and beat off sallies
  const thin = attackers < defenders * 1.2;
  if (thin) out.push({ route: 'starve', r: camp.r, c: camp.c, tier: camp.tier, estDays: starveDays, estLosses: 0,
    score: -50, reason: 'Too few to ring the walls for a blockade' });
  else finish({
    route: 'starve', r: camp.r, c: camp.c, tier: camp.tier, estDays: starveDays,
    estLosses: Math.round(starveDays * starveLoss * 10) / 10,
    reason: `Blockade the town and starve it out (stores last about ${starveDays} days)`,
  }, 2.2, Math.min(sustain, moraleDays(siegeMoraleDrain(camp.tier, 'starve'), starveLoss)));

  return out.sort((a, b) => b.score - a.score);
}

// ---------- The world side ----------

/** The fighting-age folk who hold a settlement: half its adults, at least two. */
export function garrisonOf(world: WorldState, settlement: Settlement): Person[] {
  const adults = getClanPeople(world, settlement.clanId).filter(
    (p) => p.age >= 16 && p.age <= 58 && p.settlementId === settlement.id
  );
  return adults.slice(0, Math.max(2, Math.floor(adults.length * 0.5)));
}

function towerCover(world: WorldState, r: number, c: number, clanId: string): number {
  let cover = 0;
  for (let dr = -5; dr <= 5; dr++) {
    for (let dc = -5; dc <= 5; dc++) {
      const b = world.grid[r + dr]?.[c + dc]?.building;
      if (!b || b.type !== 'watchtower' || b.stage !== 'complete' || b.clanId !== clanId) continue;
      if (Math.hypot(dr, dc) <= 3 + ((b.wallTier || 1) - 1)) cover++;
    }
  }
  return cover;
}

/** Tiles the army can walk to from where it stands, honouring intact walls. */
function reachableFrom(world: WorldState, army: ArmyGroup): Uint8Array {
  const n = world.gridSize;
  const seen = new Uint8Array(n * n);
  const sr = Math.round(army.r), sc = Math.round(army.c);
  const opts = { moverClanId: army.clanId, mounted: army.unitType === 'Mounted Riders', wade: true, army: true };
  const queue = [sr * n + sc];
  seen[sr * n + sc] = 1;
  while (queue.length) {
    const idx = queue.pop()!;
    const r = Math.floor(idx / n), c = idx % n;
    for (const [dr, dc] of NEIGHBOURS) {
      const nr = r + dr, nc = c + dc;
      if (nr < 0 || nc < 0 || nr >= n || nc >= n || seen[nr * n + nc]) continue;
      if (!Number.isFinite(tileMoveCost(world, nr, nc, opts))) continue;
      seen[nr * n + nc] = 1;
      queue.push(nr * n + nc);
    }
  }
  return seen;
}

export interface WorldSiegePlan {
  options: SiegePlanOption[];
  stands: Map<string, { r: number; c: number }>;
}

const key = (r: number, c: number) => `${r},${c}`;

/** Read the target's wall ring, score every route in and say where the army would stand for each. */
export function planSiege(world: WorldState, army: ArmyGroup): WorldSiegePlan {
  const target = world.settlements[army.targetSettlementId];
  const attacker = world.clans[army.clanId];
  const defender = world.clans[army.targetClanId];
  const stands = new Map<string, { r: number; c: number }>();
  if (!target || !attacker || !defender) return { options: [], stands };
  const n = world.gridSize;
  const reach = reachableFrom(world, army);
  const pieces: SiegePiece[] = [];
  for (let r = Math.max(0, target.centerR - 9); r <= Math.min(n - 1, target.centerR + 9); r++) {
    for (let c = Math.max(0, target.centerC - 9); c <= Math.min(n - 1, target.centerC + 9); c++) {
      const b = world.grid[r][c].building;
      if (!b || (b.type !== 'wall' && b.type !== 'gatehouse') || b.stage !== 'complete' || b.breached) continue;
      if (b.clanId !== defender.id) continue;
      // The army works from an open tile beside the piece that it can reach from outside the ring
      let stand: { r: number; c: number } | undefined;
      let best = Infinity;
      for (const [dr, dc] of NEIGHBOURS) {
        const sr = r + dr, sc = c + dc;
        if (sr < 0 || sc < 0 || sr >= n || sc >= n || !reach[sr * n + sc]) continue;
        const d = Math.hypot(sr - army.r, sc - army.c);
        if (d < best) { best = d; stand = { r: sr, c: sc }; }
      }
      if (!stand) continue;
      stands.set(key(r, c), stand);
      pieces.push({ r, c, kind: b.type === 'gatehouse' ? 'gate' : 'wall', tier: (b.wallTier || 1) as Tier, hp: b.hp,
        cover: towerCover(world, r, c, defender.id) });
    }
  }
  const townPop = getClanPeople(world, defender.id).filter((p) => p.settlementId === target.id).length;
  const options = scoreSiegeOptions({
    attackers: army.warriorIds.length, morale: army.morale, engines: canFieldSiegeEngines(attacker),
    attackerFood: attacker.stockpile.food, defenders: garrisonOf(world, target).length,
    defenderFood: defender.stockpile.food, townPop, pieces, ladderTries: army.siege?.ladderTries,
  });
  return { options, stands };
}

export type SiegeDayResult = 'working' | 'opened' | 'scaled' | 'starved' | 'failed' | 'replan';

function siegeLog(world: WorldState, army: ArmyGroup, text: string) {
  (army.battleLog ??= []).push({ day: world.totalDays, text });
  if (army.battleLog.length > 24) army.battleLog.shift();
}

/** One attacker falls to the wall: recorded for the report. */
function fallBeneathWalls(world: WorldState, army: ArmyGroup, rng: SeededRNG, cause: string) {
  const id = rng.pick(army.warriorIds);
  const person = world.people[id];
  if (!person?.alive) return;
  (army.fallen ??= []).push({ id, name: person.name, role: army.unitType, side: 'attacker' });
  killPerson(world, person, cause);
  army.warriorIds = army.warriorIds.filter((w) => w !== id);
  army.morale = Math.max(0, army.morale - MORALE_PER_FALLEN);
}

/**
 * A day of siege work at the planned point: fire from the wall walk, morale and supply, then the route's own
 * work (ram, ladders or blockade). Says whether the way in opened, the siege failed or the plan needs another look.
 */
export function siegeDay(world: WorldState, army: ArmyGroup, rng: SeededRNG): SiegeDayResult {
  const siege = army.siege!;
  const target = world.settlements[army.targetSettlementId];
  const attacker = world.clans[army.clanId];
  const defender = world.clans[army.targetClanId];
  if (!target || !attacker || !defender) return 'failed';
  const plan = siege.plan;
  const b = world.grid[plan.r]?.[plan.c]?.building;
  if (plan.route !== 'starve') {
    if (!b || b.stage !== 'complete') return 'replan';
    if (b.breached) return 'opened';
  }
  siege.day++;
  target.lastUnderAttackDays = Math.max(target.lastUnderAttackDays, 10);
  const tier = ((b?.wallTier || plan.tier) as Tier);
  const storm = (army.battleStormDays ?? 0) > 0;
  const garrison = garrisonOf(world, target).length;
  const cover = towerCover(world, plan.r, plan.c, defender.id);
  const where = `${target.name}`;

  // Fire from the wall walk and the towers
  siege.pendingLoss += wallFirePerDay(garrison, tier, cover, plan.route, plan.route === 'gate') * (storm ? 0.5 : 1);
  while (siege.pendingLoss >= 1 && army.warriorIds.length) {
    siege.pendingLoss -= 1;
    fallBeneathWalls(world, army, rng, `cut down beneath the walls of ${where}`);
  }
  // Sitting under the walls wears on the besiegers, and a hungry camp wears faster
  army.morale = Math.max(0, army.morale - siegeMoraleDrain(tier, plan.route));
  const ration = army.warriorIds.length * 0.3;
  if (attacker.stockpile.food >= ration) attacker.stockpile.food -= ration;
  else army.morale = Math.max(0, army.morale - 3);

  if (army.morale < SIEGE_BREAK_MORALE || army.warriorIds.length < 2 || siege.day > SIEGE_MAX_DAYS) return 'failed';

  const label = b ? `${WALL_TIERS[tier].name.toLowerCase()}${b.type === 'gatehouse' ? ' gate' : ''}` : 'walls';
  if (plan.route === 'gate' || plan.route === 'breach') {
    const engines = canFieldSiegeEngines(attacker);
    const dmg = ramDamage(army.warriorIds.length, engines, tier, plan.route === 'gate') * rng.float(0.85, 1.15) * (storm ? 0.6 : 1);
    b!.hp = Math.max(0, b!.hp - dmg);
    if (siege.day === 1 || siege.day % 4 === 0) {
      siegeLog(world, army, `${plan.route === 'gate' ? 'The ram' : 'Rams and picks'} batter the ${label} (${Math.round(b!.hp * 100 / b!.maxHp)}% standing).`);
    }
    if (b!.hp <= 0) {
      b!.breached = true;
      army.breachedWall = true;
      (army.brokenDefences ??= []).push(`${BUILDINGS[b!.type].label} at (${b!.r}, ${b!.c})`);
      army.breachTile = { r: b!.r, c: b!.c, day: world.totalDays };
      siegeLog(world, army, plan.route === 'gate' ? 'The gate gave way.' : `The ${label} collapsed into rubble at one point.`);
      addEvent(world, {
        category: 'war', title: plan.route === 'gate' ? 'Gate broken' : 'Wall breached',
        description: `${attacker.name} ${plan.route === 'gate' ? 'broke the gate' : 'breached the wall'} of ${target.name} at (${b!.r}, ${b!.c}).`,
        clanId: attacker.id, r: b!.r, c: b!.c,
      });
      return 'opened';
    }
  } else if (plan.route === 'escalade') {
    if (siege.day - siege.planStartDay <= LADDER_PREP_DAYS) {
      siegeLog(world, army, `Ladders are lashed together for the ${label}.`);
    } else {
      const chance = escaladeChance(army.warriorIds.length, army.morale, garrison, tier, cover) * (storm ? 0.6 : 1);
      if (rng.chance(chance)) {
        siegeLog(world, army, `The ladders held: the attackers are on the ${label}.`);
        return 'scaled';
      }
      const lost = Math.max(1, Math.round(army.warriorIds.length * 0.12 * rng.float(0.7, 1.2)));
      for (let i = 0; i < lost && army.warriorIds.length > 1; i++) {
        fallBeneathWalls(world, army, rng, `thrown from a ladder at ${where}`);
      }
      for (const id of army.warriorIds.slice(0, lost)) {
        const p = world.people[id];
        if (p?.alive) {
          p.health = Math.max(1, p.health - rng.int(8, 18));
          if (!army.damagedFolk?.includes(id)) (army.damagedFolk ??= []).push(id);
        }
      }
      army.morale = Math.max(0, army.morale - 14);
      siege.ladderTries++;
      siegeLog(world, army, `The ladders were thrown down from the ${label}.`);
      return army.morale < SIEGE_BREAK_MORALE ? 'failed' : 'replan';
    }
  } else {
    const townPop = getClanPeople(world, defender.id).filter((p) => p.settlementId === target.id).length;
    defender.stockpile.food = Math.max(0, defender.stockpile.food - blockadeDrain(townPop));
    if (siege.day === 1 || siege.day % 6 === 0) siegeLog(world, army, `The blockade of ${target.name} tightens; its stores run low.`);
    if (defender.stockpile.food <= townPop * 2) {
      siegeLog(world, army, `Hunger opens the gates of ${target.name}; the starving garrison sallies out.`);
      return 'starved';
    }
  }
  if (world.totalDays >= siege.replanDay) return 'replan';
  return 'working';
}
