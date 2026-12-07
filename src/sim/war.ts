import { seaRaidRoute } from './water';
import { abandonClanLand, refugeHaven } from './lifecycle';
import { canFieldCavalry } from './eras';
import { BUILDINGS, SEASON_EFFECTS, TERRAIN_INFO, WALL_TIERS, WEAPON_TIERS } from './constants';
import { updateSettlementStages, updateTerritory } from './buildings';
import { adjustRelationReason, endSupportingWars, getDiplomaticLabel, getRelation, makePeace } from './diplomacy';
import { findGridPath, isEnemyIntactWall, stepAlongGridPath } from './pathfinding';
import { addEvent, getClanPeople, killPerson, nextId } from './people';
import { FOOD_PER_PERSON_PER_DAY } from './growth';
import { SeededRNG } from './rng';
import { combatTick, sideMorale, startEngagement } from './engagement';
import { garrisonOf, planSiege, siegeDay } from './siege';
import { advanceWarGoal, goalAllowsConquest, warGoalOf } from './warGoals';
import {
  ArmyGroup,
  ArmyUnitType,
  BattleModifier,
  BattlePhase,
  BattleReport,
  Clan,
  EngagementEntry,
  EngagementPhase,
  Settlement,
  SiegePlanOption,
  SiegeRoute,
  WatchtowerVolley,
  WorldState,
} from './types';
import { chooseCommander, commanderStyle, COMMANDER_FALL_SHOCK, creditCommander, tallyBattle, tallyLine, WINTER_MORALE_LOSS } from './warCampaign';

export function getClanUnitType(world: WorldState, clan: Clan): ArmyUnitType {
  const way = clan.culture.wayOfLife;
  let hasSmithy = false;
  let hasWatchtower = false;
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const b = world.grid[r][c].building;
      if (b && b.clanId === clan.id && b.stage === 'complete') {
        if (b.type === 'smithy') hasSmithy = true;
        if (b.type === 'watchtower') hasWatchtower = true;
      }
    }
  }
  if (way === 'Smiths' || (hasSmithy && clan.stockpile.iron >= 12)) return 'Armoured Warriors';
  // Cavalry belongs to the Kingdom & Siege era; until then herders fight as spear levies
  if (way === 'Herders' && canFieldCavalry(clan)) return 'Mounted Riders';
  if (way === 'Seafarers') return 'Axe Raiders';
  if (way === 'Hunters' || hasWatchtower) return 'Archers';
  return 'Spear Levy';
}

export function launchArmy(
  world: WorldState,
  attacker: Clan,
  targetClan: Clan,
  mission: 'raid' | 'battle' | 'siege',
  rng: SeededRNG
): ArmyGroup | null {
  if (!attacker.alive || !targetClan.alive) return null;
  if (world.armies.filter((a) => a.clanId === attacker.id).length >= 2) return null;

  // March from the nearest of our towns on the nearest of theirs that an army can actually reach
  const ours = Object.values(world.settlements).filter((s) => s.clanId === attacker.id);
  const theirs = Object.values(world.settlements).filter((s) => s.clanId === targetClan.id);
  const pairs = ours.flatMap((o) => theirs.map((t) => ({ o, t, d: Math.abs(o.centerR - t.centerR) + Math.abs(o.centerC - t.centerC) })))
    .sort((x, y) => x.d - y.d || x.o.id.localeCompare(y.o.id) || x.t.id.localeCompare(y.t.id))
    .slice(0, 4);
  const opts = { moverClanId: attacker.id, wade: true, army: true };
  const route = pairs.find(({ o, t }) => findGridPath(world, o.centerR, o.centerC, t.centerR, t.centerC, opts, true).length > 0);
  if (!route) return null;
  const origin = route.o, target = route.t;
  // With docks at both ends a war band may take to the longships, if the voyage beats the march (a siege host
  // with its engines goes by land)
  const embark = mission !== 'siege' ? seaRaidRoute(world, attacker.id, origin, target) : null;

  const deployed = new Set(world.armies.flatMap(a => a.warriorIds));
  const adults = getClanPeople(world, attacker.id).filter(
    (p) => p.age >= 16 && p.age <= 55 && p.id !== attacker.leaderId && !deployed.has(p.id)
  );
  const maxLevy =
    mission === 'raid'
      ? Math.min(6, Math.floor(adults.length * 0.32))
      : Math.min(14, Math.floor(adults.length * 0.48));
  if (maxLevy < 2) return null;

  const sorted = [...adults].sort((a, b) => {
    const scoreA = (a.job === 'warrior' ? 10 : 0) + (a.traits.includes('Brave') ? 5 : 0);
    const scoreB = (b.job === 'warrior' ? 10 : 0) + (b.traits.includes('Brave') ? 5 : 0);
    return scoreB - scoreA;
  });
  const chosen = sorted.slice(0, maxLevy);
  const unitType = getClanUnitType(world, attacker);
  const commander = chooseCommander(chosen);

  const finalMission = mission;

  const army: ArmyGroup = {
    id: nextId(world, 'arm'),
    clanId: attacker.id,
    targetClanId: targetClan.id,
    targetSettlementId: target.id,
    originSettlementId: origin.id,
    mission: finalMission,
    unitType,
    warriorIds: chosen.map((p) => p.id),
    commanderId: commander?.id,
    byWater: !!embark || undefined,
    r: embark ? embark.r : origin.centerR,
    c: embark ? embark.c : origin.centerC,
    targetR: target.centerR,
    targetC: target.centerC,
    morale: Math.min(100, 70 + Math.floor(attacker.temperament.aggression * 0.2)),
    state: 'marching',
    battlePhase: 'rally',
    breachedWall: false,
    routing: false,
    watchtowerHits: [],
    clashTimer: 0,
  };

  chosen.forEach((p) => {
    p.job = 'warrior';
  });

  world.armies.push(army);
  addEvent(world, {
    category: 'war',
    title: embark ? `${attacker.name}'s longships sail on ${target.name}` : `${attacker.name} marches on ${target.name}`,
    description: embark
      ? `${chosen.length} ${unitType} of ${attacker.name} put out from the docks of ${origin.name} by longship to ${finalMission === 'raid' ? 'raid' : 'fall on'} ${target.name}${commander ? `, led by ${commander.name}` : ''}.`
      : `${chosen.length} ${unitType} of ${attacker.name} departed ${origin.name} on a ${finalMission} against ${target.name}${commander ? `, led by ${commander.name}` : ''}.`,
    clanId: attacker.id,
    r: embark ? embark.r : origin.centerR,
    c: embark ? embark.c : origin.centerC,
  });
  return army;
}

function collectWatchtowerVolleys(world: WorldState, army: ArmyGroup): WatchtowerVolley[] {
  const hits: WatchtowerVolley[] = [];
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const b = world.grid[r][c].building;
      if (!b || b.stage !== 'complete' || b.type !== 'watchtower') continue;
      if (b.clanId === army.clanId || !world.clans[b.clanId]?.alive) continue;
      const relation = getRelation(world, b.clanId, army.clanId).state;
      if (b.clanId !== army.targetClanId && relation !== 'war' && relation !== 'blood_feud') continue;
      const range = 3 + ((b.wallTier || 1) - 1) + (world.grid[r][c].terrain === 'hills' ? 1 : 0);
      const concealment = world.grid[Math.round(army.r)]?.[Math.round(army.c)]?.terrain === 'forest';
      if (Math.hypot(r - army.r, c - army.c) <= Math.min(range, concealment ? 2 : Infinity)) {
        hits.push({ towerR: r, towerC: c, targetR: army.r, targetC: army.c });
      }
    }
  }
  return hits;
}

function battleLog(world: WorldState, army: ArmyGroup, text: string) {
  (army.battleLog ??= []).push({ day: world.totalDays, text });
  if (army.battleLog.length > 24) army.battleLog.shift();
}

export function interveneInBattle(world: WorldState, armyId: string, power: 'aid' | 'storm', side: 'attacker' | 'defender'): string {
  const army = world.armies.find(a => a.id === armyId);
  const cost = power === 'aid' ? 12 : 18;
  if (!army || army.state === 'returning' || army.engagementStarted === undefined) return 'The fight has ended.';
  if (world.divineFavour < cost) return `Requires ${cost} Divine Favour.`;
  if (power === 'storm' && army.battleStormDays) return 'A storm is already over the battlefield.';
  if (power === 'aid' && (side === 'attacker' ? army.morale >= 100 : (army.battleAid ?? 0) >= 30)) return 'This side already has full support.';
  world.divineFavour -= cost;
  const clan = world.clans[side === 'attacker' ? army.clanId : army.targetClanId];
  if (power === 'aid') {
    if (side === 'attacker') army.morale = Math.min(100, army.morale + 20);
    else army.battleAid = Math.min(30, (army.battleAid ?? 0) + 15);
    battleLog(world, army, `The Creator sent aid to ${clan.name}.`);
  } else {
    army.battleStormDays = 4;
    battleLog(world, army, 'A Creator-sent storm struck. Attackers lost cohesion, and tower volleys weakened.');
  }
  return '';
}

function recallArmy(world: WorldState, army: ArmyGroup) {
  army.state = 'returning';
  army.path = [];
  army.siegeApproach = undefined;
  army.siegeWall = undefined;
  army.siege = undefined;
  const origin = world.settlements[army.originSettlementId];
  if (!origin) return;
  army.targetR = origin.centerR;
  army.targetC = origin.centerC;
}

/** The older phase names the map renderer animates. */
const RENDER_PHASE: Record<EngagementPhase, BattlePhase> = {
  approach: 'rally', skirmish: 'volley', melee: 'clash', rout: 'rout', pursuit: 'rout',
};
const PHASE_LABEL: Record<EngagementPhase, string> = {
  approach: 'Approach', skirmish: 'Skirmish', melee: 'Melee', rout: 'Rout', pursuit: 'Pursuit',
};
export const SIEGE_ROUTE_LABEL: Record<SiegeRoute, string> = {
  gate: 'Gate assault', breach: 'Breach', escalade: 'Escalade', starve: 'Starve-out',
};

/** The lines meet: split both sides into bannered squads and open the engagement. */
function beginEngagement(world: WorldState, army: ArmyGroup, entry: EngagementEntry) {
  const forces = getBattleForces(world, army);
  const attacker = world.clans[army.clanId];
  const defender = world.clans[army.targetClanId];
  army.state = 'fighting';
  army.engagementStarted ??= world.totalDays;
  if (!forces || !attacker || !defender) return;
  // Folk defending their own hearths hold longer than a marching warband
  let defenderMorale = 72 + (forces.defLeader?.traits.includes('Clever') ? 5 : 0) + (army.battleAid ?? 0) / 2;
  if (entry === 'escalade') defenderMorale += 5; // they hold the wall walk
  if (entry === 'starve') defenderMorale = 30; // weak with hunger
  army.engagement = startEngagement({
    attackerIds: army.warriorIds, defenderIds: forces.defWarriors.map((p) => p.id),
    attackerEra: attacker.era ?? 1, defenderEra: defender.era ?? 1,
    attackerUnit: army.unitType, defenderUnit: forces.defUnit,
    attackerMorale: army.morale, defenderMorale: Math.min(100, defenderMorale), entry,
  });
  army.entryRoute = entry;
  army.engagementPhase = army.engagement.phase;
  army.battlePhase = RENDER_PHASE[army.engagement.phase];
  army.maxClashDays = 6;
  army.clashTimer = 6;
  battleLog(world, army, entry === 'escalade' ? 'The fight is on the wall walk.' : 'Both sides rally beneath their banners.');
}

/** One day of the engagement: run the combat tick and apply its dead and wounded to the world. */
function engagementDay(world: WorldState, army: ArmyGroup, rng: SeededRNG, storm: boolean) {
  const eng = army.engagement!;
  const attacker = world.clans[army.clanId];
  const defender = world.clans[army.targetClanId];
  const target = world.settlements[army.targetSettlementId];
  const forces = getBattleForces(world, army);
  if (!forces || !attacker || !defender || !target) { eng.done = true; return; }
  // Only the living fight on
  for (const squad of eng.squads) {
    squad.ids = squad.ids.filter((id) => {
      const p = world.people[id];
      return p?.alive && (squad.side === 'attacker' ? army.warriorIds.includes(id)
        : p.clanId === defender.id && p.age >= 16 && p.settlementId === target.id);
    });
  }
  const battleName = `${army.mission === 'siege' ? 'siege' : 'battle'} of ${target.name}`;
  const result = combatTick(eng, { attacker: { perMan: forces.attPerMan }, defender: { perMan: forces.defPerMan }, storm }, rng);
  for (const k of result.killed) {
    const p = world.people[k.id];
    if (!p?.alive) continue;
    (army.fallen ??= []).push({ id: p.id, name: p.name, role: k.side === 'attacker' ? army.unitType : p.job, side: k.side });
    if (k.side === 'defender' && p.id === defender.leaderId) {
      adjustRelationReason(getRelation(world, attacker.id, defender.id), `Killed chief ${p.name}`, -60);
    }
    if (k.side === 'attacker' && p.id === army.commanderId) {
      // The commander falls: the line wavers
      army.morale = Math.max(0, army.morale - COMMANDER_FALL_SHOCK);
      for (const sq of eng.squads) if (sq.side === 'attacker') sq.morale = Math.max(0, sq.morale - COMMANDER_FALL_SHOCK);
      battleLog(world, army, `${p.name}, who led ${attacker.name}'s army, has fallen. The line wavers.`);
    }
    killPerson(world, p, k.side === 'attacker' ? `slain at the ${battleName}` : `defending ${target.name} in the ${battleName}`);
  }
  army.warriorIds = army.warriorIds.filter((id) => world.people[id]?.alive);
  army.volleyHits = [];
  for (const w of result.wounded) {
    const p = world.people[w.id];
    if (!p?.alive) continue;
    p.health = Math.max(1, p.health - rng.int(4, 12));
    if (!army.damagedFolk?.includes(p.id)) (army.damagedFolk ??= []).push(p.id);
    if (eng.phase === 'skirmish' || eng.phase === 'approach') army.volleyHits.push({ side: w.side === 'attacker' ? 'defender' : 'attacker', personId: p.id });
  }
  for (const line of result.log) battleLog(world, army, line);
  army.morale = Math.round(sideMorale(eng, 'attacker'));
  army.engagementPhase = eng.phase;
  army.battlePhase = RENDER_PHASE[eng.phase];
  army.maxClashDays = Math.max(6, eng.day + (eng.done ? 0 : 2));
  army.clashTimer = Math.max(0, army.maxClashDays - eng.day);
}

/** The army found a wall ring in its way: read the defences and pick a plan. */
function openSiege(world: WorldState, army: ArmyGroup, rng: SeededRNG, opts: { moverClanId: string; mounted: boolean }) {
  const plan = planSiege(world, army);
  let best = plan.options[0];
  let stand = best && plan.stands.get(`${best.r},${best.c}`);
  if (!best) {
    // Not the target's own ring (another wall in the way): work on the wall the road runs into
    const planned = findGridPath(world, army.r, army.c, army.targetR, army.targetC, opts, true);
    const nextWall = planned.find((point) => isEnemyIntactWall(world.grid[point.r][point.c], army.clanId));
    const index = nextWall ? planned.indexOf(nextWall) : -1;
    if (!nextWall) {
      army.routing = true;
      recallArmy(world, army);
      return;
    }
    const wall = world.grid[nextWall.r][nextWall.c].building!;
    best = { route: wall.type === 'gatehouse' ? 'gate' : 'breach', r: nextWall.r, c: nextWall.c,
      tier: (wall.wallTier || 1) as 1 | 2 | 3 | 4, score: 0, estDays: 0, estLosses: 0, reason: 'Force the wall across the road' };
    stand = index > 0 ? planned[index - 1] : { r: Math.round(army.r), c: Math.round(army.c) };
  }
  army.engagementStarted ??= world.totalDays;
  army.mission = 'siege';
  const target = world.settlements[army.targetSettlementId];
  if (best.score < 0) {
    battleLog(world, army, `The ${WALL_TIERS[best.tier].name} of ${target?.name ?? 'the town'} is too strong to take; the attackers strike camp.`);
    resolveSettlementBattle(world, army, rng, { siegeFailed: best });
    recallArmy(world, army);
    return;
  }
  const previous = army.siege;
  army.siege = {
    plan: best, stand, startedDay: previous?.startedDay ?? world.totalDays, day: previous?.day ?? 0,
    ladderTries: previous?.ladderTries ?? 0, planStartDay: previous?.day ?? 0, pendingLoss: previous?.pendingLoss ?? 0,
    replanDay: world.totalDays + 8,
  };
  if (!previous || previous.plan.route !== best.route || previous.plan.r !== best.r || previous.plan.c !== best.c) {
    battleLog(world, army, `${previous ? 'New siege plan' : 'Siege plan'}: ${SIEGE_ROUTE_LABEL[best.route]}. ${best.reason}.`);
  }
}

/** A day of the siege: walk to the planned point, then work it. */
function siegeStep(world: WorldState, army: ArmyGroup, rng: SeededRNG, speed: number, opts: { moverClanId: string; mounted: boolean }) {
  const siege = army.siege!;
  const stand = siege.stand;
  if (stand && (Math.round(army.r) !== stand.r || Math.round(army.c) !== stand.c)) {
    army.siegeWall = undefined;
    army.battlePhase = 'rally';
    const res = stepAlongGridPath(world, army, stand.r, stand.c, speed, army, opts);
    if (res.blocked) {
      // The way round is shut: work the wall in front of us instead
      siege.stand = { r: Math.round(army.r), c: Math.round(army.c) };
      army.siege = undefined;
      openSiege(world, army, rng, opts);
      const next = army.siege as ArmyGroup['siege'];
      if (next) next.stand = { r: Math.round(army.r), c: Math.round(army.c) };
    }
    return;
  }
  army.siegeWall = { r: siege.plan.r, c: siege.plan.c };
  army.battlePhase = siege.plan.route === 'starve' ? 'rally' : 'clash';
  const outcome = siegeDay(world, army, rng);
  if (outcome === 'opened') {
    army.entryRoute = siege.plan.route === 'gate' ? 'gate' : 'breach';
    army.siege = undefined;
    army.path = [];
  } else if (outcome === 'scaled' || outcome === 'starved') {
    army.siege = undefined;
    beginEngagement(world, army, outcome === 'scaled' ? 'escalade' : 'starve');
  } else if (outcome === 'failed') {
    const target = world.settlements[army.targetSettlementId];
    battleLog(world, army, `The siege of ${target?.name ?? 'the town'} is broken off.`);
    resolveSettlementBattle(world, army, rng, { siegeFailed: siege.plan });
    recallArmy(world, army);
  } else if (outcome === 'replan') {
    openSiege(world, army, rng, opts);
  }
}

export function stepArmiesDaily(world: WorldState, rng: SeededRNG) {
  const sfx = SEASON_EFFECTS[world.season];
  const remaining: ArmyGroup[] = [];

  for (const army of world.armies) {
    if (!world.clans[army.clanId]?.alive) continue;
    army.warriorIds = army.warriorIds.filter(id => world.people[id]?.alive && world.people[id].clanId === army.clanId);
    if (!army.warriorIds.length) {
      if (army.engagementStarted !== undefined && army.state !== 'returning') resolveSettlementBattle(world, army, rng);
      continue;
    }

    const target = world.settlements[army.targetSettlementId];
    if (army.state !== 'returning' && target?.clanId !== army.targetClanId) recallArmy(world, army);
    const mounted = army.unitType === 'Mounted Riders';
    // Longship raiders keep to the water there and back, landing at docks; everyone else marches, fording rivers
    const opts = army.byWater
      ? { moverClanId: army.clanId, mounted, boat: true }
      : { moverClanId: army.clanId, mounted, wade: true, army: true };
    const here = world.grid[Math.round(army.r)]?.[Math.round(army.c)];
    if (here?.terrain === 'marsh') army.morale = Math.max(0, army.morale - 2);
    // Winter in the field, away from their own hearths, wears an army down
    if (world.season === 'Winter' && army.state !== 'returning' && here?.ownerClanId !== army.clanId) {
      army.morale = Math.max(0, army.morale - WINTER_MORALE_LOSS);
    }
    army.watchtowerHits = collectWatchtowerVolleys(world, army);
    const storm = (army.battleStormDays ?? 0) > 0;
    if (storm) {
      army.battleStormDays!--;
      if (army.state !== 'returning') army.morale = Math.max(0, army.morale - 5);
    }
    for (const volley of army.watchtowerHits) {
      army.morale = Math.max(0, army.morale - 2);
      const wounded = world.people[rng.pick(army.warriorIds)];
      if (wounded?.alive) {
        wounded.health -= (world.grid[volley.towerR][volley.towerC].building?.wallTier || 1) * (storm ? 2 : 5);
        if (!army.damagedFolk?.includes(wounded.id)) {
          (army.damagedFolk ??= []).push(wounded.id);
          if (army.engagementStarted !== undefined) battleLog(world, army, `${wounded.name} was hit by tower arrows.`);
        }
        if (wounded.health <= 0) {
          (army.towerCasualtyIds ??= []).push(wounded.id);
          killPerson(world, wounded, 'struck by watchtower arrows');
        }
      }
    }
    army.warriorIds = army.warriorIds.filter(id => world.people[id]?.alive);
    if (!army.warriorIds.length) {
      if (army.engagementStarted !== undefined && army.state !== 'returning') resolveSettlementBattle(world, army, rng);
      continue;
    }

    army.volleyHits = [];
    if (army.state === 'fighting') {
      if (!army.engagement) beginEngagement(world, army, army.entryRoute ?? 'field');
      if (army.engagement) engagementDay(world, army, rng, storm);
      if (!army.engagement || army.engagement.done || !army.warriorIds.length) {
        resolveSettlementBattle(world, army, rng);
        recallArmy(world, army);
      }
    } else if (army.state === 'marching' && army.siege) {
      const speed = 0.55 * sfx.travelSpeedMult * (mounted ? 1.3 : 1);
      siegeStep(world, army, rng, speed, opts);
    } else {
      const speed = (army.state === 'returning' ? 0.62 : 0.55) * sfx.travelSpeedMult * (mounted ? 1.3 : 1);
      const result = stepAlongGridPath(world, army, army.targetR, army.targetC, speed, army, opts);
      if (army.state === 'returning' && result.arrived) continue;
      if (army.state === 'marching') {
        if (result.entered?.terrain === 'river') {
          army.riverCrossingDays = 2;
          if (army.engagementStarted !== undefined) battleLog(world, army, 'The attackers crossed the river under reduced combat strength.');
        }
        else if (result.entered) army.riverCrossingDays = Math.max(0, (army.riverCrossingDays ?? 0) - 1);
        if (result.arrived) {
          army.siegeWall = undefined;
          beginEngagement(world, army, army.entryRoute ?? 'field');
          if (target) target.lastUnderAttackDays = 10;
        } else if (result.blocked) {
          openSiege(world, army, rng, opts);
        }
      }
    }

    for (const id of army.warriorIds) {
      const person = world.people[id];
      if (!person?.alive) continue;
      person.pos.r = army.r;
      person.pos.c = army.c;
      person.pos.path = [];
      person.pos.edgeProgress = 0;
    }
    if (army.state === 'returning' || world.armies.includes(army)) remaining.push(army);
  }
  world.armies = remaining.filter(a => world.clans[a.clanId]?.alive && world.armies.includes(a));
}

function getUnitStrengthMult(unit: ArmyUnitType, hasSmithy: boolean, weaponTier = 0): number {
  let base = 1.0;
  if (unit === 'Armoured Warriors') base = 1.4;
  else if (unit === 'Mounted Riders') base = 1.25;
  else if (unit === 'Axe Raiders') base = 1.22;
  else if (unit === 'Archers') base = 1.15;
  const tierMult = 1 + weaponTier * 0.18;
  return (hasSmithy ? base * 1.12 : base) * tierMult;
}

/** Days of food the defeated keep for their folk after a sack (two seasons). */
export const PLUNDER_RESERVE_DAYS = 60;

/** Food the victors carry off: three tenths of the stores above the reserve the defeated need to eat. */
export function plunderFood(food: number, pop: number): number {
  return Math.floor(Math.max(0, food - pop * FOOD_PER_PERSON_PER_DAY * PLUNDER_RESERVE_DAYS) * 0.3);
}

/** How much the walls help the defenders, by how the attackers got in. */
const ENTRY_FORT: Record<EngagementEntry, number> = { field: 1.1, breach: 1.12, gate: 1.08, escalade: 1.3, starve: 0.85 };

export function getBattleForces(world: WorldState, army: ArmyGroup) {
  const attacker = world.clans[army.clanId];
  const defender = world.clans[army.targetClanId];
  const target = world.settlements[army.targetSettlementId];
  if (!attacker || !defender || !target || !defender.alive) return;

  const eng = army.engagement;
  const garrison = garrisonOf(world, target);
  const defWarriors = eng
    ? eng.squads.filter((s) => s.side === 'defender').flatMap((s) => s.ids)
      .map((id) => world.people[id]).filter((p) => p?.alive && p.clanId === defender.id)
    : garrison;

  let wallDefense = 0;
  let works = 0;
  let attSmithy = false;
  let defSmithy = false;
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const b = world.grid[r][c].building;
      if (!b || b.stage !== 'complete') continue;
      if (b.clanId === attacker.id && b.type === 'smithy') attSmithy = true;
      if (b.clanId === defender.id && b.type === 'smithy') defSmithy = true;
      if (b.settlementId === target.id) {
        if (b.type === 'wall' || b.type === 'gatehouse') {
          const tier = (b.wallTier || 1) as 1 | 2 | 3 | 4;
          const baseDef = WALL_TIERS[tier].defenseBonus;
          wallDefense += b.breached ? Math.round(baseDef * 0.35) : baseDef;
        }
        if (b.type === 'watchtower') { wallDefense += 14; works += 14; }
        if (b.type === 'barracks') { wallDefense += 10; works += 10; }
      }
    }
  }
  // Wizards of the High & Arcane era hold the town with spells
  for (const p of garrison) {
    if (p.job === 'wizard') { wallDefense += 16; works += 16; }
  }

  const targetTile = world.grid[target.centerR]?.[target.centerC];
  const terrainDef = targetTile ? TERRAIN_INFO[targetTile.terrain].defenseBonus : 0;

  const attLeader = attacker.leaderId ? world.people[attacker.leaderId] : null;
  const defLeader = defender.leaderId ? world.people[defender.leaderId] : null;
  const defUnit = getClanUnitType(world, defender);

  // The army's own commander leads it in the field; the chief stays home and leads the defence
  const command = commanderStyle(world, army);
  const attPerMan = 12 * getUnitStrengthMult(army.unitType, attSmithy, attacker.weaponTier || 0) *
    (command?.mult ?? 1) *
    ((army.riverCrossingDays ?? 0) > 0 ? 0.7 : 1);
  const defPerMan = 11 * getUnitStrengthMult(defUnit, defSmithy, defender.weaponTier || 0) *
    (1 + terrainDef / 100) *
    (defLeader?.traits.includes('Clever') ? 1.15 : 1.0) * (1 + (army.battleAid ?? 0) / 100) *
    (1 + Math.min(0.45, works / 150)) * ENTRY_FORT[eng?.entry ?? army.entryRoute ?? 'field'];

  const attMorale = army.morale;
  const defMorale = eng ? sideMorale(eng, 'defender') : 65;
  const attPower = army.warriorIds.filter(id => world.people[id]?.alive).length * attPerMan * (0.8 + attMorale / 250);
  // Before the lines meet the wall still counts in full: the balance a watcher sees at the gate
  const defPower = defWarriors.length * defPerMan * (0.8 + defMorale / 250) + (eng ? 0 : wallDefense);

  return { attacker, defender, target, defWarriors, wallDefense, targetTile, terrainDef,
    attLeader, defLeader, defUnit, attPower, defPower, attPerMan, defPerMan };
}

function resolveSettlementBattle(world: WorldState, army: ArmyGroup, rng: SeededRNG,
  opts: { siegeFailed?: SiegePlanOption } = {}) {
  const forces = getBattleForces(world, army);
  if (!forces) return;
  const { attacker, defender, target, defWarriors, wallDefense, targetTile, terrainDef,
    attLeader, defLeader, defUnit } = forces;
  const eng = army.engagement;
  const originalOwners = world.grid.flat().map(tile => tile.ownerClanId);
  const buildingsLost = [...(army.brokenDefences ?? [])];
  const attackerWon = !opts.siegeFailed && !!eng && eng.routedSide === 'defender' && army.warriorIds.length > 0;
  army.routing = !attackerWon;
  army.battlePhase = 'rout';
  if (eng) army.engagementPhase = eng.phase;
  if (!opts.siegeFailed) battleLog(world, army, `${attackerWon ? defender.name : attacker.name}'s line broke and retreated.`);
  const startCount = (side: 'attacker' | 'defender') =>
    eng ? eng.squads.filter((s) => s.side === side).reduce((n, s) => n + s.startCount, 0) : 0;
  const battleType = army.mission === 'raid' ? 'raid' : army.mission === 'siege' ? 'siege'
    : (eng ? startCount('attacker') + startCount('defender') : army.warriorIds.length + defWarriors.length) <= 8 ? 'skirmish' : 'battle';
  const battleName = `${battleType === 'siege' ? 'Siege' : battleType === 'raid' ? 'Raid' : battleType === 'skirmish' ? 'Skirmish' : 'Battle'} of ${target.name}`;

  const attCasualties: { id: string; name: string; role: string }[] = [];
  const defCasualties: { id: string; name: string; role: string }[] = [];
  for (const f of army.fallen ?? []) {
    (f.side === 'attacker' ? attCasualties : defCasualties).push({ id: f.id, name: f.name, role: f.role });
  }
  for (const id of army.towerCasualtyIds ?? []) {
    const person = world.people[id];
    if (person && !person.alive && !attCasualties.some(c => c.id === id)) {
      attCasualties.push({ id, name: person.name, role: army.unitType });
    }
  }

  if (attackerWon) creditCommander(world, army, target.name);
  if (attackerWon && army.warriorIds.length > 0) {
    const champ = world.people[army.commanderId ?? ''] ?? world.people[army.warriorIds[0]];
    if (champ && champ.alive) {
      champ.kills += Math.max(1, defCasualties.length);
      if (champ.kills >= 3 && !champ.isNotable) {
        champ.isNotable = true;
        champ.notableTitle = `Hero of ${target.name}`;
        champ.history.push(`Celebrated as Hero of ${target.name} in Y${world.year}.`);
      }
    }
  }

  let lootSummary = 'No plunder taken';
  let territoryConsequence = `${defender.name} held ${target.name}'s walls`;
  const rel = getRelation(world, attacker.id, defender.id);
  adjustRelationReason(rel, `Clashed at ${target.name}`, -15);
  let diplomacyConsequence = `Opinion -15 (${getDiplomaticLabel(rel.state)})`;
  const atWar = rel.state === 'war' || rel.state === 'blood_feud';
  const goal = atWar ? warGoalOf(world, rel, attacker.id, defender.id) : undefined;

  const modifiers: BattleModifier[] = [];
  if ((army.riverCrossingDays ?? 0) > 0) modifiers.push({ label: 'River crossing (−30%)', effect: attacker.name, tone: 'negative' });
  const command = commanderStyle(world, army);
  if (command) {
    const pct = Math.round((command.mult - 1) * 100);
    modifiers.push({ label: `Led by ${command.person.name}, who ${command.label}${pct ? ` (+${pct}%)` : ''}`, effect: attacker.name, tone: 'positive' });
  } else if (army.commanderId) {
    modifiers.push({ label: `Commander ${world.people[army.commanderId]?.name ?? ''} fell`, effect: attacker.name, tone: 'negative' });
  }
  if (terrainDef > 0 && targetTile) {
    modifiers.push({
      label: `${TERRAIN_INFO[targetTile.terrain].label} Defense (+${terrainDef}%)`,
      effect: defender.name,
      tone: 'positive',
    });
  }
  if (wallDefense > 0) {
    modifiers.push({
      label: `Fortifications (+${wallDefense})`,
      effect: target.name,
      tone: 'positive',
    });
  }
  const siegeRoute: SiegeRoute | undefined = opts.siegeFailed?.route ??
    (army.entryRoute && army.entryRoute !== 'field' ? army.entryRoute : undefined);
  if (opts.siegeFailed) {
    const days = world.totalDays - (army.engagementStarted ?? world.totalDays) + 1;
    modifiers.push({
      label: `${WALL_TIERS[opts.siegeFailed.tier].name} held (${SIEGE_ROUTE_LABEL[opts.siegeFailed.route]}, ${days} day${days === 1 ? '' : 's'})`,
      effect: target.name,
      tone: 'positive',
    });
  } else if (army.entryRoute === 'gate') {
    modifiers.push({ label: 'Gate rammed', effect: attacker.name, tone: 'neutral' });
  } else if (army.entryRoute === 'escalade') {
    modifiers.push({ label: 'Escalade by ladder (defenders on the wall walk +30%)', effect: attacker.name, tone: 'neutral' });
  } else if (army.entryRoute === 'starve') {
    modifiers.push({ label: 'Garrison starved out (−15%)', effect: defender.name, tone: 'negative' });
  }
  if (army.breachedWall) {
    modifiers.push({
      label: army.breachTile ? `Wall Breached at (${army.breachTile.r}, ${army.breachTile.c})` : 'Wall Breached',
      effect: attacker.name,
      tone: 'negative',
    });
  }
  if ((attacker.weaponTier || 0) > 0) {
    const tSpec = WEAPON_TIERS[attacker.weaponTier];
    modifiers.push({
      label: `${tSpec.name} (+${tSpec.bonusPct}%)`,
      effect: attacker.name,
      tone: 'neutral',
    });
  }
  if ((defender.weaponTier || 0) > 0) {
    const tSpec = WEAPON_TIERS[defender.weaponTier];
    modifiers.push({
      label: `${tSpec.name} (+${tSpec.bonusPct}%)`,
      effect: defender.name,
      tone: 'positive',
    });
  }
  if (attLeader?.traits.includes('Brave')) {
    modifiers.push({
      label: `Brave Chief ${attLeader.name} (+15%)`,
      effect: attacker.name,
      tone: 'neutral',
    });
  }
  if (defLeader?.traits.includes('Clever')) {
    modifiers.push({
      label: `Clever Tactics ${defLeader.name} (+15%)`,
      effect: defender.name,
      tone: 'positive',
    });
  }
  if (goal) modifiers.push({ label: `War goal: ${goal.label}`, effect: world.clans[goal.claimantId]?.name ?? '', tone: 'neutral' });

  let defenderMoraleEnd = eng ? Math.round(sideMorale(eng, 'defender')) : opts.siegeFailed ? 85 : 78;
  if (attackerWon) {
    attacker.warsWon += 1;
    modifiers.push({
      label: `${defender.name} Garrison Routed`,
      effect: 'Defender Morale Broken',
      tone: 'negative',
    });
    const stealFood = plunderFood(defender.stockpile.food, getClanPeople(world, defender.id).length);
    const stealGold = Math.min(defender.stockpile.gold, Math.floor(defender.stockpile.gold * 0.4 + 8));
    const stealWood = Math.min(defender.stockpile.wood, 12);
    defender.stockpile.food -= stealFood;
    defender.stockpile.gold -= stealGold;
    defender.stockpile.wood -= stealWood;
    attacker.stockpile.food += stealFood;
    attacker.stockpile.gold += stealGold;
    attacker.stockpile.wood += stealWood;
    lootSummary = `Seized ${Math.round(stealFood)} food, ${Math.round(stealWood)} wood, ${Math.round(stealGold)} gold`;
    territoryConsequence = `Outskirts of ${target.name} plundered by ${attacker.name}`;

    // Annexation by conquest: a won siege, or a decisive won battle, takes the town, but only in a war fought for
    // land (a border claim, vassalage or conquest); raids and wars to humble a rival sack the town instead. A clan's
    // last town falls only to a war fought for conquest
    const forLand = !!goal && ['border', 'subjugate', 'conquest'].includes(goal.kind);
    const defSetPop = getClanPeople(world, defender.id).filter((p) => p.settlementId === target.id).length;
    const decisive = !!eng && sideMorale(eng, 'attacker') >= 55 &&
      defCasualties.length >= Math.max(2, startCount('defender') * 0.4);
    const lastTown = !Object.values(world.settlements).some((s) => s.clanId === defender.id && s.id !== target.id);
    const shouldAnnex = forLand && (battleType === 'siege' || (battleType === 'battle' && (defSetPop <= 5 || decisive))) &&
      (!lastTown || goalAllowsConquest(goal, world));

    if (shouldAnnex) {
      annexSettlement(world, target, attacker, defender);
      territoryConsequence = `${attacker.name} annexed ${target.name} and absorbed its folk`;

      const remainingSets = Object.values(world.settlements).filter((s) => s.clanId === defender.id);
      if (remainingSets.length === 0) {
        collapseClan(world, defender, attacker);
        territoryConsequence = `${target.name} annexed; ${defender.name} banner eliminated`;
        diplomacyConsequence = `${defender.name} conquered by ${attacker.name}`;
      }
    } else if (battleType === 'raid' || battleType === 'siege' || rng.chance(0.5)) {
      for (let r = 0; r < world.gridSize; r++) {
        for (let c = 0; c < world.gridSize; c++) {
          const b = world.grid[r][c].building;
          if (b && b.settlementId === target.id && b.type !== 'longhouse') {
            world.grid[r][c].building = null;
            world.grid[r][c].disasterEffect = { type: 'fire', daysLeft: 5 };
            buildingsLost.push(`${BUILDINGS[b.type].label} at (${r}, ${c})`);

            const razedLabel = b.type.replace('_', ' ');
            lootSummary += `; razed ${razedLabel}`;
            territoryConsequence = `Razed ${razedLabel} in ${target.name}`;
            r = world.gridSize;
            break;
          }
        }
      }
      if (lastTown && battleType !== 'raid') territoryConsequence = `${target.name} sacked; ${defender.name} still holds its last town`;
    }

    const remPop = getClanPeople(world, defender.id).length;
    if (defender.alive && remPop <= 5 && rng.chance(0.5)) {
      defender.vassalOfClanId = attacker.id;
      makePeace(world, attacker.id, defender.id, defender.id, 8, 8);
      diplomacyConsequence = `${defender.name} swore vassalage & tribute to ${attacker.name}`;
    }
  } else {
    defender.warsWon += 1;
    army.morale = Math.max(15, army.morale - 35);
    if (!eng) defenderMoraleEnd = Math.max(defenderMoraleEnd, 84);
    modifiers.push({
      label: opts.siegeFailed ? 'Siege abandoned' : `Warband Rout (-35% Morale)`,
      effect: attacker.name,
      tone: 'negative',
    });
    lootSummary = opts.siegeFailed
      ? `${defender.name}'s walls held and the besiegers withdrew`
      : `${defender.name} held the line and routed the attackers`;
  }

  if (attackerWon) {
    const refuge = Object.values(world.settlements).find(s => s.clanId === defender.id && s.id !== target.id);
    for (const person of defWarriors) {
      if (!person.alive) continue;
      const home = person.clanId === defender.id ? refuge : world.settlements[person.settlementId];
      if (home) {
        person.homeTile = { r: home.centerR, c: home.centerC };
        person.workTile = null;
      }
      const destination = home ? person.homeTile : world.grid.flat()
        .filter(tile => tile.ownerClanId === defender.id &&
          Math.abs(tile.r - target.centerR) + Math.abs(tile.c - target.centerC) === 2)
        .find(tile => findGridPath(world, person.pos.r, person.pos.c, tile.r, tile.c, { moverClanId: person.clanId }).length);
      if (destination && findGridPath(world, person.pos.r, person.pos.c, destination.r, destination.c,
        { moverClanId: person.clanId }).length) {
        person.retreatTo = { r: destination.r, c: destination.c };
      }
    }
  }
  const participants = [...army.warriorIds.map(id => world.people[id]), ...defWarriors].filter(Boolean);
  const wounded = participants.filter(p => p.alive && (army.damagedFolk?.includes(p.id) ||
    rng.chance(attackerWon === (p.clanId === attacker.id) ? 0.12 : 0.25)));
  for (const person of wounded) if (!army.damagedFolk?.includes(person.id)) person.health = Math.max(1, person.health - rng.int(4, 12));
  const brave = participants.filter(p => p.traits.includes('Brave') || (p.alive && p.kills >= 3)).map(p => p.name);
  const landTilesChanged = world.grid.flat().filter((tile, index) =>
    tile.terrain !== 'river' && tile.terrain !== 'lake' && originalOwners[index] !== tile.ownerClanId).length;
  const durationDays = world.totalDays - (army.engagementStarted ?? world.totalDays) + 1;
  const phases = eng?.phaseLog.map((p) => ({ ...p }));
  const story = opts.siegeFailed
    ? `The ${WALL_TIERS[opts.siegeFailed.tier].name} of ${target.name} held for ${durationDays} day${durationDays === 1 ? '' : 's'}.`
    : `${attackerWon ? attacker.name : defender.name} prevailed at the ${battleName} after ${durationDays} day${durationDays === 1 ? '' : 's'}` +
      (phases ? ` (${phases.map((p) => PHASE_LABEL[p.phase].toLowerCase()).join(', ')})` : '') + '.';
  const report: BattleReport = {
    id: nextId(world, 'bat'),
    armyId: army.id,
    wounded: wounded.map(p => ({ id: p.id, name: p.name, role: p.job })),
    buildingsLost,
    brave,
    landTilesChanged,

    name: battleName,
    year: world.year,
    season: world.season,
    day: world.day,
    totalDays: world.totalDays,
    r: target.centerR,
    c: target.centerC,
    attackerClanId: attacker.id,
    defenderClanId: defender.id,
    type: battleType,
    attackerCount: army.warriorIds.length + attCasualties.length,
    defenderCount: (eng ? defWarriors.length : forces.defWarriors.length) + defCasualties.length,
    attackerUnitType: army.unitType,
    defenderUnitType: defUnit,
    attackerLeaderName: attLeader ? `${attLeader.name} (${attLeader.traits[0]})` : undefined,
    defenderLeaderName: defLeader ? `${defLeader.name} (${defLeader.traits[0]})` : undefined,
    attackerMoraleEnd: Math.round(army.morale),
    defenderMoraleEnd,
    durationDays,
    phases,
    siegeRoute,
    modifiers,
    diplomacyConsequence,
    territoryConsequence,
    attackerCasualties: attCasualties,
    defenderCasualties: defCasualties,
    winnerClanId: attackerWon ? attacker.id : defender.id,
    lootSummary,
    summary: `${story} ${attCasualties.length + defCasualties.length} fell.`,
  };

  // The war ends once its goal is met, or once the claimant has been beaten off
  if (goal) tallyBattle(world, goal, report);
  if (goal && defender.alive && attacker.alive && (rel.state === 'war' || rel.state === 'blood_feud')) {
    const outcome = advanceWarGoal(world, goal, report);
    if (outcome.ended) {
      const winner = world.clans[outcome.winnerId], loser = world.clans[outcome.loserId];
      if (outcome.vassal) loser.vassalOfClanId = winner.id;
      const told = `${outcome.text} ${tallyLine(world, goal)}`;
      makePeace(world, winner.id, loser.id, loser.id, Math.min(15, Math.floor(loser.stockpile.gold * 0.3)), 8);
      report.diplomacyConsequence = outcome.text;
      addEvent(world, { category: 'diplomacy', title: `War's end: ${winner.name} and ${loser.name}`, description: told, clanId: winner.id });
      endSupportingWars(world, winner.id, loser.id);
    }
  }

  world.battleReports.unshift(report);
  if (world.battleReports.length > 40) world.battleReports.length = 40;
  world.lastCompletedBattleId = report.id;

  addEvent(world, {
    category: 'war',
    title: battleName,
    description: report.summary + ' ' + lootSummary + '.',
    clanId: attackerWon ? attacker.id : defender.id,
    r: target.centerR,
    c: target.centerC,
  });
}

function annexSettlement(
  world: WorldState,
  target: Settlement,
  victor: Clan,
  formerOwner: Clan
) {
  const lastSettlement = !Object.values(world.settlements).some(s => s.clanId === formerOwner.id && s.id !== target.id);
  const refuge = lastSettlement ? Object.values(world.settlements)
    .filter(s => world.clans[s.clanId]?.alive && s.clanId !== victor.id && s.clanId !== formerOwner.id)
    .sort((a, b) => Math.hypot(a.centerR - target.centerR, a.centerC - target.centerC) -
      Math.hypot(b.centerR - target.centerR, b.centerC - target.centerC))[0] : undefined;
  target.clanId = victor.id;
  if (target.isCapital) {
    const nextCapital = Object.values(world.settlements).find(s => s.clanId === formerOwner.id);
    if (nextCapital) nextCapital.isCapital = true;
  }
  target.isCapital = false;
  target.lastUnderAttackDays = 14;

  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const tile = world.grid[r][c];
      if ((tile.ownerClanId === formerOwner.id && lastSettlement) || tile.settlementId === target.id) {
        tile.claimSettlementId = target.id;
      }
      if (tile.building && (tile.building.settlementId === target.id ||
          (lastSettlement && tile.building.clanId === formerOwner.id))) {
        tile.building.settlementId = target.id;
        tile.building.clanId = victor.id;
      }
      if (tile.clearingTask?.clanId === formerOwner.id && (lastSettlement || tile.settlementId === target.id)) {
        tile.clearingTask.clanId = victor.id;
      }
    }
  }

  for (const p of Object.values(world.people)) {
    if (p.alive && (p.settlementId === target.id || lastSettlement) && p.clanId === formerOwner.id) {
      if (refuge && p.happiness < 45) {
        p.clanId = refuge.clanId;
        p.settlementId = refuge.id;
        p.homeTile = { r: refuge.centerR, c: refuge.centerC };
        p.workTile = null;
        p.history.push(`Fled ${target.name} as a refugee in Y${world.year}.`);
        continue;
      }
      p.clanId = victor.id;
      p.settlementId = target.id;
      p.displacedFromClanId = formerOwner.id;
      p.happiness = Math.max(10, Math.min(35, p.happiness - 25));
      p.moodReason = `Subjugated under ${victor.name}'s rule`;
      p.history.push(`Absorbed into ${victor.name} when ${target.name} fell in Y${world.year}.`);
    }
  }

  if (lastSettlement) {
    const title = `Siege of ${target.name}: ${formerOwner.name} annexed`;
    (world.realmHistory ??= []).push({ kind: 'conquest', clanId: victor.id, title });
    world.chronicle.unshift({
      id: nextId(world, 'chr'), year: world.year, season: world.season, title,
      text: `${victor.name} captured the last settlement of ${formerOwner.name} and claimed its lands.`,
      facts: [], clanIds: [victor.id, formerOwner.id], type: 'war',
    });
  }
  updateSettlementStages(world);
  updateTerritory(world);

  addEvent(world, {
    category: 'war',
    title: `${victor.name} annexes ${target.name}`,
    description: `${target.name} lowered ${formerOwner.name}'s banner and fell under ${victor.name}'s dominion.`,
    clanId: victor.id,
    r: target.centerR,
    c: target.centerC,
  });
}

export function collapseClan(world: WorldState, fallen: Clan, conqueror: Clan | null) {
  if (!fallen.alive) return;
  fallen.alive = false;
  fallen.absorbedByClanId = conqueror?.id;

  const survivors = getClanPeople(world, fallen.id);
  const destination = conqueror && conqueror.alive ? conqueror : refugeHaven(world, fallen);
  for (const p of survivors) {
    if (destination) {
      const destSet = Object.values(world.settlements).find((s) => s.clanId === destination.id);
      p.clanId = destination.id;
      if (destSet) p.settlementId = destSet.id;
      p.history.push(
        conqueror
          ? `Absorbed as a vassal subject of ${conqueror.name} after ${fallen.name} fell (Y${world.year}).`
          : `Fled as a refugee after ${fallen.name} fell, finding shelter with ${destination.name} (Y${world.year}).`
      );
    } else {
      killPerson(world, p, 'collapse of the clan');
    }
  }

  world.armies = world.armies.filter((a) => a.clanId !== fallen.id && a.targetClanId !== fallen.id);
  abandonClanLand(world, fallen, conqueror?.alive ? conqueror.id : undefined);
  updateTerritory(world);

  addEvent(world, {
    category: 'war',
    title: `${fallen.name} has fallen`,
    description: conqueror
      ? `${fallen.name} was broken by ${conqueror.name}; surviving folk became subjects of ${conqueror.name}.`
      : `${fallen.name} perished and passed into legend.`,
    clanId: fallen.id,
  });
}
