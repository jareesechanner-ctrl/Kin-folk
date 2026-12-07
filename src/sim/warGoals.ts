// War goals: every war is fought for something, and ends once that is won (or the claimant is beaten off).
//   plunder    a hungry raid: one won fight with loot
//   border     a Border Siege over disputed land: one won fight (the land disputes then take the land)
//   humble     the default: two won fights teach the rival a lesson
//   subjugate  a much stronger, aggressive clan: two wins, one of them a siege, and the rival becomes a vassal
//   conquest   a blood feud in an established realm: only this goal lets a clan's last town be annexed
// The defender ends the war by beating the claimant off twice.
import type { BattleReport, DiplomaticRelation, WarGoal, WarGoalKind, WorldState } from './types';
import { warName } from './warCampaign';

/** Conquest of a clan's last settlement waits until the realm is established. */
export const CONQUEST_FROM_YEAR = 5;
const REPELS_TO_END = 2;
/** A clan with fewer fighting-age folk than this sues for peace after another defeat. */
export const SPENT_FIGHTERS = 8;
/** A clan smaller than this is fought for vassalage, never conquest. */
export const SPARED_BELOW = 18;

const GOAL_LABEL: Record<WarGoalKind, string> = {
  plunder: 'Plunder their stores',
  border: 'Take the disputed border land',
  humble: 'Humble them in battle',
  subjugate: 'Make them a vassal',
  conquest: 'Conquer them outright',
};

const clanPop = (world: WorldState, clanId: string) =>
  Object.values(world.people).filter((p) => p.alive && p.clanId === clanId).length;

/** What the declaring clan fights for, from the reason for war and the balance of strength. */
export function chooseWarGoal(world: WorldState, claimantId: string, targetId: string, reason: string, opinion: number): WarGoal {
  const claimant = world.clans[claimantId];
  const popA = clanPop(world, claimantId), popB = clanPop(world, targetId);
  let kind: WarGoalKind = 'humble';
  if (/raid|hungry|plunder/i.test(reason)) kind = 'plunder';
  else if (/border|land|dispute/i.test(reason)) kind = 'border';
  // A clan worn down to a few households is made a vassal, not wiped out; conquest is for rivals still standing
  else if (opinion <= -70 && world.year >= CONQUEST_FROM_YEAR && popA >= popB * 1.6 && popB >= SPARED_BELOW) kind = 'conquest';
  else if (popA >= popB * 1.3 && ((claimant?.temperament.aggression ?? 0) >= 60 || popB < SPARED_BELOW)) kind = 'subjugate';
  return {
    kind, claimantId, targetId, label: GOAL_LABEL[kind],
    needed: kind === 'humble' || kind === 'subjugate' ? 2 : kind === 'conquest' ? 99 : 1,
    wins: 0, siegeWins: 0, repelled: 0, sinceDay: world.totalDays,
    name: warName(claimant, world.clans[targetId], reason),
  };
}

/** The relation's war goal, created on the spot for wars that began before goals existed. */
export function warGoalOf(world: WorldState, rel: DiplomaticRelation, attackerId: string, defenderId: string): WarGoal {
  if (!rel.warGoal) rel.warGoal = chooseWarGoal(world, attackerId, defenderId, '', rel.opinion);
  return rel.warGoal;
}

/** Wins a conquest war needs before the defender's last town can fall: the rival gets a fighting chance. */
export const CONQUEST_WINS_FIRST = 2;

/** May this war take the defender's last town? */
export function goalAllowsConquest(goal: WarGoal | undefined, world: WorldState): boolean {
  return goal?.kind === 'conquest' && world.year >= CONQUEST_FROM_YEAR && goal.wins >= CONQUEST_WINS_FIRST;
}

export type WarGoalOutcome = { ended: false } | {
  ended: true;
  winnerId: string;
  loserId: string;
  vassal: boolean;
  text: string;
};

/** Count a finished battle toward the war goal and say whether the war is over. */
export function advanceWarGoal(world: WorldState, goal: WarGoal, report: BattleReport): WarGoalOutcome {
  const pair = [report.attackerClanId, report.defenderClanId];
  if (!pair.includes(goal.claimantId) || !pair.includes(goal.targetId)) return { ended: false };
  const claimant = world.clans[goal.claimantId], target = world.clans[goal.targetId];
  if (report.winnerClanId === goal.claimantId) {
    goal.wins++;
    if (report.type === 'siege') goal.siegeWins++;
  } else if (report.winnerClanId === goal.targetId) {
    goal.repelled++;
  }
  // A rival bled down to a handful of fighting folk can't go on: the claimant has what it came for
  const fighters = (id: string) => Object.values(world.people).filter((p) => p.alive && p.clanId === id && p.age >= 16 && p.age <= 55).length;
  const loserId = report.winnerClanId === goal.claimantId ? goal.targetId : report.winnerClanId === goal.targetId ? goal.claimantId : null;
  if (loserId && fighters(loserId) < SPENT_FIGHTERS && !(goal.kind === 'conquest' && loserId === goal.targetId)) {
    const winnerId = loserId === goal.claimantId ? goal.targetId : goal.claimantId;
    return { ended: true, winnerId, loserId, vassal: goal.kind === 'subjugate' && loserId === goal.targetId,
      text: `${world.clans[loserId]?.name} has too few fighters left and sues for peace with ${world.clans[winnerId]?.name}.` };
  }
  if (goal.repelled >= REPELS_TO_END) {
    return { ended: true, winnerId: goal.targetId, loserId: goal.claimantId, vassal: false,
      text: `${target?.name} beat off ${claimant?.name} twice; the war to ${goal.label.toLowerCase()} is abandoned.` };
  }
  const met = goal.kind === 'subjugate' ? goal.wins >= goal.needed && goal.siegeWins >= 1 : goal.wins >= goal.needed;
  if (!met) return { ended: false };
  return { ended: true, winnerId: goal.claimantId, loserId: goal.targetId, vassal: goal.kind === 'subjugate',
    text: `${claimant?.name} achieved its war goal (${goal.label.toLowerCase()}) against ${target?.name}.` };
}
