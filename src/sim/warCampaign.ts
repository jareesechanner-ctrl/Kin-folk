// The campaign around the battles: who leads each army, which allies answer the call, what winter does to an
// army in the field, and how a war that goes nowhere burns out. Every war gets a name and a tally of its
// battles and dead, told when it ends.
//   Commanders  each army is led by its most seasoned fighter; Brave, Hot-headed, Clever and Stoic leaders
//               fight differently, a fallen commander shakes the line, and two victories make a Warlord
//   Allies      a clan with an alliance treaty answers the call when its ally is attacked, or breaks the pact
//   Winter      armies seldom march in winter; those in the field lose heart away from their own land
//   Burn-out    a war with no battle for two years ends in a white peace
import { DAYS_PER_YEAR } from './constants';
import type { ArmyGroup, BattleReport, Clan, Person, WarGoal, WorldState } from './types';

/** A war with no battle for this long (two years) burns out. */
export const BURN_OUT_DAYS = DAYS_PER_YEAR * 2;
/** Morale an army loses when its commander falls. */
export const COMMANDER_FALL_SHOCK = 25;
/** Victories as commander that make a fighter a Warlord. */
export const WARLORD_WINS = 2;
/** Morale lost each winter day an army spends outside its own land. */
export const WINTER_MORALE_LOSS = 1;

export interface CommanderStyle {
  trait: string;
  /** Multiplier on the army's fighting strength. */
  mult: number;
  label: string;
}

const STYLES: Record<string, CommanderStyle> = {
  Brave: { trait: 'Brave', mult: 1.12, label: 'leads from the front' },
  'Hot-headed': { trait: 'Hot-headed', mult: 1.15, label: 'charges headlong' },
  Clever: { trait: 'Clever', mult: 1.08, label: 'picks the ground' },
  Stoic: { trait: 'Stoic', mult: 1.05, label: 'holds the line steady' },
};

/** The army's most seasoned fighter takes command: kills, renown, a fighting temper, and the prime of life. */
export function chooseCommander(folk: Person[]): Person | undefined {
  const score = (p: Person) => p.kills * 3 + (p.isNotable ? 6 : 0) + (p.commandWins ?? 0) * 5 +
    (Object.keys(STYLES).some((t) => p.traits.includes(t as never)) ? 4 : 0) + (p.age >= 25 && p.age <= 45 ? 3 : 0);
  return [...folk].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id))[0];
}

/** How the army's commander fights; null when it has none (or the commander has fallen). */
export function commanderStyle(world: WorldState, army: ArmyGroup): (CommanderStyle & { person: Person }) | null {
  const person = army.commanderId ? world.people[army.commanderId] : undefined;
  if (!person?.alive) return null;
  const style = Object.values(STYLES).find((s) => person.traits.includes(s.trait as never));
  return { person, ...(style ?? { trait: '', mult: 1, label: 'commands' }) };
}

/** A commander's victory: renown, and after WARLORD_WINS of them the title of Warlord. */
export function creditCommander(world: WorldState, army: ArmyGroup, placeName: string) {
  const person = army.commanderId ? world.people[army.commanderId] : undefined;
  if (!person?.alive) return;
  person.commandWins = (person.commandWins ?? 0) + 1;
  person.history.push(`Led ${world.clans[army.clanId]?.name}'s army to victory at ${placeName} (Y${world.year}).`);
  if (person.commandWins >= WARLORD_WINS && person.notableTitle !== 'Warlord') {
    person.isNotable = true;
    person.notableTitle = 'Warlord';
    person.history.push(`Hailed as Warlord after ${person.commandWins} victories (Y${world.year}).`);
  }
}

/** A name for the war: the story's own name, a raid, or the two clans. */
export function warName(claimant: Clan | undefined, target: Clan | undefined, reason: string): string {
  if (/^The /.test(reason) && !/Rivalry/.test(reason)) return reason.replace(/^The /, 'the ');
  if (/raid|hungry|plunder/i.test(reason)) return `the ${claimant?.name ?? 'Hungry'} Raid`;
  return `the ${claimant?.name ?? '?'}–${target?.name ?? '?'} War`;
}

/** Count a battle in the war's tally: battles fought, dead on each side, and the day of the last fight. */
export function tallyBattle(world: WorldState, goal: WarGoal, report: BattleReport) {
  const t = (goal.tally ??= { battles: 0, dead: {} });
  t.battles++;
  t.dead[report.attackerClanId] = (t.dead[report.attackerClanId] ?? 0) + report.attackerCasualties.length;
  t.dead[report.defenderClanId] = (t.dead[report.defenderClanId] ?? 0) + report.defenderCasualties.length;
  goal.lastBattleDay = world.totalDays;
}

/** One line telling the war's whole course: how long, how many battles, how many dead on each side. */
export function tallyLine(world: WorldState, goal: WarGoal): string {
  const t = goal.tally ?? { battles: 0, dead: {} };
  const years = Math.max(1, Math.round((world.totalDays - goal.sinceDay) / DAYS_PER_YEAR));
  const dead = Object.entries(t.dead).filter(([, n]) => n > 0)
    .map(([id, n]) => `${world.clans[id]?.name ?? 'the fallen'} lost ${n}`).join(', ');
  const name = goal.name ? `${goal.name[0].toUpperCase()}${goal.name.slice(1)}` : 'The war';
  return `${name} lasted ${years} year${years === 1 ? '' : 's'} and ${t.battles} battle${t.battles === 1 ? '' : 's'}${dead ? `; ${dead}` : ''}.`;
}

/** Has this war gone two years without a battle? */
export function burntOut(world: WorldState, goal: WarGoal): boolean {
  return world.totalDays - (goal.lastBattleDay ?? goal.sinceDay) >= BURN_OUT_DAYS;
}
