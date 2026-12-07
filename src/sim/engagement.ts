// Battles as multi-day engagements.
//
// Once the lines meet, a battle runs day by day through its phases:
//   approach  the sides close; only archers and wizards loose at range
//   skirmish  firing lines trade volleys, cavalry harasses; the main lines hold back
//   melee     vanguards, cavalry and commanders close; this is where most fall
//   rout      a side's squads have broken and it flees the field
//   pursuit   the victors ride down the fleeing for a day, cavalry above all
// Each bannered squad (vanguard, archers, cavalry, wizards, commander) keeps its own morale. Losses, being
// outmatched and weariness wear it down; a squad below ROUT_MORALE breaks, which shakes its neighbours. A side
// routs when its squads have broken or too few remain in the line.
//
// combatTick is pure: it reads squads and strengths, rolls on the SeededRNG it is given and says who fell and who
// was wounded. The caller (war.ts) applies those to the world.
import { splitIntoSquads } from '../engine/formations';
import { SeededRNG } from './rng';
import type { ArmyUnitType, BattleSide, Engagement, EngagementEntry, EngagementPhase, SquadMorale, SquadRoleName } from './types';

export const ROUT_MORALE = 20;
/** Damage that costs a side one life; smaller amounts carry over to the next day. */
export const DAMAGE_PER_FALLEN = 110;
/** Damage that wounds someone without killing them. */
export const DAMAGE_PER_WOUND = 40;
/** After this many days of melee the side with less fight left gives way. */
export const MELEE_MAX_DAYS = 7;
/** Share of pursuit damage that reaches defenders fleeing back into their own town. */
export const PURSUIT_INTO_TOWN = 0.35;

/** How much each squad role contributes in each phase. */
const ROLE_FACTOR: Record<EngagementPhase, Record<SquadRoleName, number>> = {
  approach: { vanguard: 0, archers: 0.35, cavalry: 0, wizards: 0.35, commander: 0 },
  skirmish: { vanguard: 0.1, archers: 1, cavalry: 0.3, wizards: 1.2, commander: 0 },
  melee: { vanguard: 1, archers: 0.4, cavalry: 1.2, wizards: 0.6, commander: 0.8 },
  rout: { vanguard: 0.3, archers: 0.2, cavalry: 0.6, wizards: 0.2, commander: 0.1 },
  pursuit: { vanguard: 0.6, archers: 0.2, cavalry: 1.6, wizards: 0.2, commander: 0.2 },
};

/** Which enemy squads take the blows in each phase: the front line in melee, anyone at range. */
const EXPOSURE: Record<EngagementPhase, Record<SquadRoleName, number>> = {
  approach: { vanguard: 1, archers: 0.6, cavalry: 0.8, wizards: 0.4, commander: 0.2 },
  skirmish: { vanguard: 1, archers: 0.8, cavalry: 0.8, wizards: 0.5, commander: 0.2 },
  melee: { vanguard: 1, archers: 0.35, cavalry: 0.8, wizards: 0.3, commander: 0.35 },
  rout: { vanguard: 1, archers: 1, cavalry: 0.6, wizards: 1, commander: 0.6 },
  pursuit: { vanguard: 1, archers: 1, cavalry: 0.5, wizards: 1, commander: 0.6 },
};

export interface SideStrength {
  /** Strength of one fighter of this side before role and morale: training, arms, leaders, ground, walls. */
  perMan: number;
}

export interface CombatContext {
  attacker: SideStrength;
  defender: SideStrength;
  /** A Creator storm over the field: attackers lose heart, volleys go astray. */
  storm?: boolean;
}

export interface CombatTickResult {
  killed: { id: string; side: BattleSide; role: SquadRoleName }[];
  wounded: { id: string; side: BattleSide }[];
  log: string[];
  damage: Record<BattleSide, number>;
}

const other = (side: BattleSide): BattleSide => (side === 'attacker' ? 'defender' : 'attacker');
const ROLE_LABEL: Record<SquadRoleName, string> = {
  vanguard: 'vanguard', archers: 'archers', cavalry: 'cavalry', wizards: 'wizards', commander: "commander's guard",
};

/** Set up an engagement from the two sides' warriors, each split into bannered squads. */
export function startEngagement(opts: {
  attackerIds: string[];
  defenderIds: string[];
  attackerEra: number;
  defenderEra: number;
  attackerUnit: ArmyUnitType;
  defenderUnit: ArmyUnitType;
  attackerMorale: number;
  defenderMorale: number;
  entry: EngagementEntry;
}): Engagement {
  const squads: SquadMorale[] = [];
  const add = (side: BattleSide, ids: string[], era: number, unit: ArmyUnitType, morale: number) => {
    for (const s of splitIntoSquads(ids, era, unit)) {
      squads.push({ side, role: s.role, ids: [...s.ids], startCount: s.ids.length, morale, routed: false });
    }
  };
  add('attacker', opts.attackerIds, opts.attackerEra, opts.attackerUnit, opts.attackerMorale);
  add('defender', opts.defenderIds, opts.defenderEra, opts.defenderUnit, opts.defenderMorale);
  // Over the wall by ladder, the fight is on the wall walk at once
  const phase: EngagementPhase = opts.entry === 'escalade' ? 'melee' : 'approach';
  return { phase, day: 0, phaseDay: 0, entry: opts.entry, squads, pending: { attacker: 0, defender: 0 },
    phaseLog: [{ phase, day: 0 }] };
}

export function sideSquads(eng: Engagement, side: BattleSide): SquadMorale[] {
  return eng.squads.filter((s) => s.side === side);
}

/** Average morale of a side, weighted by who is still standing. */
export function sideMorale(eng: Engagement, side: BattleSide): number {
  const squads = sideSquads(eng, side);
  const men = squads.reduce((n, s) => n + s.ids.length, 0);
  if (!men) return 0;
  return squads.reduce((m, s) => m + s.morale * s.ids.length, 0) / men;
}

function inLine(eng: Engagement, side: BattleSide): SquadMorale[] {
  return sideSquads(eng, side).filter((s) => !s.routed && s.ids.length);
}

/** Fighting strength a side brings today. */
export function sideStrength(eng: Engagement, side: BattleSide, ctx: CombatContext, phase = eng.phase): number {
  const perMan = ctx[side].perMan;
  const routing = eng.routedSide === side;
  if (routing) return 0;
  return inLine(eng, side).reduce((sum, s) =>
    sum + s.ids.length * perMan * ROLE_FACTOR[phase][s.role] * (0.55 + s.morale / 220), 0);
}

function sideBroken(eng: Engagement, side: BattleSide): boolean {
  const squads = sideSquads(eng, side);
  const start = squads.reduce((n, s) => n + s.startCount, 0);
  const standing = inLine(eng, side).reduce((n, s) => n + s.ids.length, 0);
  return standing === 0 || standing < start * 0.3;
}

function pickVictim(eng: Engagement, side: BattleSide, phase: EngagementPhase, rng: SeededRNG): { squad: SquadMorale; id: string } | null {
  const pool = sideSquads(eng, side).filter((s) => s.ids.length);
  const weights = pool.map((s) => s.ids.length * EXPOSURE[phase][s.role] * (s.routed && phase !== 'pursuit' ? 0.5 : 1));
  const total = weights.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  let roll = rng.float(0, total);
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll <= 0 || i === pool.length - 1) return { squad: pool[i], id: rng.pick(pool[i].ids) };
  }
  return null;
}

function setPhase(eng: Engagement, phase: EngagementPhase) {
  if (eng.phase === phase) return;
  eng.phase = phase;
  eng.phaseDay = 0;
  eng.phaseLog.push({ phase, day: eng.day });
}

/**
 * One day of combat. Both sides deal damage by their squads' strength in this phase; damage becomes deaths and
 * wounds in the exposed enemy squads; morale moves on losses, on being outmatched and on weariness; squads break
 * and sides rout; then the phase advances.
 */
export function combatTick(eng: Engagement, ctx: CombatContext, rng: SeededRNG): CombatTickResult {
  const result: CombatTickResult = { killed: [], wounded: [], log: [], damage: { attacker: 0, defender: 0 } };
  if (eng.done) return result;
  eng.day++;
  eng.phaseDay++;
  const phase = eng.phase;
  const startOfDay = new Map(eng.squads.map((s) => [s, s.ids.length]));
  const woundsBySquad = new Map<SquadMorale, number>();
  let commanderFell: BattleSide | undefined;

  for (const side of ['attacker', 'defender'] as const) {
    let dmg = sideStrength(eng, side, ctx) * rng.float(0.85, 1.15);
    if (phase === 'pursuit' && eng.routedSide === side) dmg = 0;
    // Routed defenders fall back among their own houses; the pursuit can't ride them down in the open
    if (phase === 'pursuit' && eng.routedSide === 'defender') dmg *= PURSUIT_INTO_TOWN;
    if (ctx.storm) dmg *= side === 'attacker' ? 0.8 : 0.9;
    result.damage[side] = dmg;
  }

  for (const side of ['attacker', 'defender'] as const) {
    const foe = other(side);
    eng.pending[foe] += result.damage[side] / DAMAGE_PER_FALLEN;
    while (eng.pending[foe] >= 1) {
      eng.pending[foe] -= 1;
      const hit = pickVictim(eng, foe, phase, rng);
      if (!hit) break;
      hit.squad.ids = hit.squad.ids.filter((id) => id !== hit.id);
      result.killed.push({ id: hit.id, side: foe, role: hit.squad.role });
      if (hit.squad.role === 'commander') commanderFell = foe;
    }
    const wounds = Math.floor(result.damage[side] / DAMAGE_PER_WOUND);
    for (let i = 0; i < wounds; i++) {
      const hit = pickVictim(eng, foe, phase, rng);
      if (!hit) break;
      result.wounded.push({ id: hit.id, side: foe });
      woundsBySquad.set(hit.squad, (woundsBySquad.get(hit.squad) ?? 0) + 1);
    }
  }

  // Morale
  const ratio = (side: BattleSide) => (result.damage[other(side)] + 1) / (result.damage[side] + 1);
  for (const squad of eng.squads) {
    if (squad.routed) continue;
    const lost = (startOfDay.get(squad) ?? 0) - squad.ids.length;
    let delta = -(lost / Math.max(1, squad.startCount)) * 110 - (woundsBySquad.get(squad) ?? 0) * 3;
    const pressed = ratio(squad.side);
    if (pressed > 1.3) delta -= Math.min(10, (pressed - 1) * 6);
    else if (pressed < 0.77) delta += 2;
    if (phase === 'melee') delta -= 2;
    if (ctx.storm && squad.side === 'attacker') delta -= 3;
    const commander = sideSquads(eng, squad.side).find((s) => s.role === 'commander' && s.ids.length && !s.routed);
    if (commander) delta += 2;
    if (commanderFell === squad.side) delta -= 15;
    squad.morale = Math.max(0, Math.min(100, squad.morale + delta));
  }
  if (commanderFell) result.log.push(`The ${commanderFell === 'attacker' ? 'attacking' : 'defending'} commander fell.`);

  // Squads break, and a break shakes the rest of the line
  for (const squad of eng.squads) {
    if (squad.routed || !squad.ids.length || squad.morale > ROUT_MORALE) continue;
    if (eng.phase === 'approach' && squad.morale > 5) continue;
    squad.routed = true;
    result.log.push(`The ${squad.side === 'attacker' ? 'attacking' : 'defending'} ${ROLE_LABEL[squad.role]} broke and fled.`);
    for (const s of sideSquads(eng, squad.side)) if (!s.routed && s !== squad) s.morale = Math.max(0, s.morale - 10);
  }

  // Phase changes
  if (phase === 'pursuit') {
    eng.done = true;
    return result;
  }
  if (phase === 'rout') {
    setPhase(eng, 'pursuit');
    result.log.push(`The ${eng.routedSide === 'attacker' ? 'defenders' : 'attackers'} ride down the fleeing.`);
    return result;
  }
  for (const side of ['attacker', 'defender'] as const) {
    if (!eng.routedSide && sideBroken(eng, side)) eng.routedSide = side;
  }
  if (!eng.routedSide && phase === 'melee' && eng.phaseDay >= MELEE_MAX_DAYS) {
    const fight = (side: BattleSide) => inLine(eng, side).reduce((n, s) => n + s.ids.length * s.morale, 0) * ctx[side].perMan;
    eng.routedSide = fight('attacker') < fight('defender') ? 'attacker' : 'defender';
    result.log.push('Neither line would give; at last the wearier side fell back.');
  }
  if (eng.routedSide) {
    for (const s of sideSquads(eng, eng.routedSide)) s.routed = true;
    setPhase(eng, 'rout');
    result.log.push(`The ${eng.routedSide === 'attacker' ? 'attackers' : 'defenders'} are routed.`);
    return result;
  }
  const ranged = eng.squads.some((s) => !s.routed && s.ids.length && (s.role === 'archers' || s.role === 'wizards'));
  if (phase === 'approach') {
    setPhase(eng, 'skirmish');
    result.log.push('The firing lines open the skirmish.');
  } else if (phase === 'skirmish' && eng.phaseDay >= (ranged ? 2 : 1)) {
    setPhase(eng, 'melee');
    result.log.push('The lines close to melee.');
  }
  return result;
}
