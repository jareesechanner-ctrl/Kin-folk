import { abandonClanLand, refugeHaven } from './lifecycle';
import { canFieldCavalry } from './eras';
import { BUILDINGS, SEASON_EFFECTS, TERRAIN_INFO, WALL_TIERS, WEAPON_TIERS } from './constants';
import { updateSettlementStages, updateTerritory } from './buildings';
import { adjustRelationReason, getDiplomaticLabel, getRelation, makePeace } from './diplomacy';
import { findGridPath, isEnemyIntactWall, stepAlongGridPath } from './pathfinding';
import { addEvent, getClanPeople, killPerson, nextId } from './people';
import { SeededRNG } from './rng';
import {
  ArmyGroup,
  ArmyUnitType,
  BattleModifier,
  BattleReport,
  Clan,
  Settlement,
  WatchtowerVolley,
  WorldState,
} from './types';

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

  const origin = Object.values(world.settlements).find((s) => s.clanId === attacker.id);
  const target = Object.values(world.settlements).find((s) => s.clanId === targetClan.id);
  if (!origin || !target) return null;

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
    r: origin.centerR,
    c: origin.centerC,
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
    title: `${attacker.name} marches on ${target.name}`,
    description: `${chosen.length} ${unitType} of ${attacker.name} departed ${origin.name} on a ${finalMission} against ${target.name}.`,
    clanId: attacker.id,
    r: origin.centerR,
    c: origin.centerC,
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
  const origin = world.settlements[army.originSettlementId];
  if (!origin) return;
  army.targetR = origin.centerR;
  army.targetC = origin.centerC;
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
    const opts = { moverClanId: army.clanId, mounted };
    const here = world.grid[Math.round(army.r)]?.[Math.round(army.c)];
    if (here?.terrain === 'marsh') army.morale = Math.max(0, army.morale - 2);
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
      army.clashTimer--;
      const progress = 1 - army.clashTimer / (army.maxClashDays || 7);
      const phase = progress < 0.25 ? 'rally' : progress < 0.55 ? 'volley' : 'clash';
      if (phase !== army.battlePhase) {
        army.battlePhase = phase;
        battleLog(world, army, phase === 'volley' ? 'The lines exchange volleys.' : 'The lines charge.');
      }
      if (phase === 'volley') {
        const forces = getBattleForces(world, army);
        if (forces) {
          const squads = [
            { side: 'attacker' as const, unit: army.unitType, targets: forces.defWarriors },
            { side: 'defender' as const, unit: forces.defUnit, targets: army.warriorIds.map(id => world.people[id]) },
          ];
          for (const squad of squads) {
            if (squad.unit !== 'Archers' || !squad.targets.length || !rng.chance(storm ? 0.3 : 0.72)) continue;
            const hit = rng.pick(squad.targets);
            hit.health = Math.max(1, hit.health - (storm ? 3 : 8));
            if (!army.damagedFolk?.includes(hit.id)) (army.damagedFolk ??= []).push(hit.id);
            army.volleyHits.push({ side: squad.side, personId: hit.id });
            if (squad.side === 'defender') army.morale = Math.max(0, army.morale - 3);
            battleLog(world, army, `${hit.name} was wounded by an archer volley.`);
          }
        }
      }
      if (army.clashTimer <= 0 || army.morale <= 0) {
        resolveSettlementBattle(world, army, rng);
        recallArmy(world, army);
      }
    } else {
      const speed = (army.state === 'returning' ? 0.62 : 0.55) * sfx.travelSpeedMult * (mounted ? 1.3 : 1);
      const goal = { r: army.targetR, c: army.targetC };
      if (army.state === 'marching' && army.siegeApproach) {
        const direct = findGridPath(world, army.r, army.c, goal.r, goal.c, opts);
        if (direct.length || (army.r === goal.r && army.c === goal.c)) army.siegeApproach = undefined;
        else Object.assign(goal, army.siegeApproach);
      }
      const result = stepAlongGridPath(world, army, goal.r, goal.c, speed, army, opts);
      if (army.siegeApproach && (result.arrived || result.blocked)) {
        army.siegeApproach = undefined;
        result.arrived = false;
        result.blocked = true;
      }
      if (army.state === 'returning' && result.arrived) continue;
      if (army.state === 'marching') {
        if (result.entered?.terrain === 'river') {
          army.riverCrossingDays = 2;
          if (army.engagementStarted !== undefined) battleLog(world, army, 'The attackers crossed the river under reduced combat strength.');
        }
        else if (result.entered) army.riverCrossingDays = Math.max(0, (army.riverCrossingDays ?? 0) - 1);
        if (result.arrived) {
          army.state = 'fighting';
          army.engagementStarted ??= world.totalDays;
          army.siegeWall = undefined;
          battleLog(world, army, 'Both sides rally beneath their banners.');
          army.clashTimer = army.mission === 'raid' ? 5 : 8;
          army.maxClashDays = army.clashTimer;
          army.battlePhase = 'rally';
          if (target) target.lastUnderAttackDays = 10;
        } else if (result.blocked) {
          // This route is for siege planning only. Movement still validates every edge.
          const planned = findGridPath(world, army.r, army.c, army.targetR, army.targetC, opts, true);
          const nextWall = planned.find(point => isEnemyIntactWall(world.grid[point.r][point.c], army.clanId));
          const index = nextWall ? planned.indexOf(nextWall) : -1;
          if (nextWall && index === 0) {
            const wall = world.grid[nextWall.r][nextWall.c].building!;
            if (!army.siegeWall) battleLog(world, army, `The attackers close on the ${BUILDINGS[wall.type].label.toLowerCase()}.`);
            army.engagementStarted ??= world.totalDays;
            army.siegeWall = nextWall;
            army.mission = 'siege';
            army.battlePhase = 'clash';
            wall.hp = Math.max(0, wall.hp - (8 + army.warriorIds.length * 3) *
              (here?.terrain === 'river' ? 0.7 : 1));
            if (wall.hp === 0) {
              wall.breached = true;
              army.breachedWall = true;
              (army.brokenDefences ??= []).push(`${BUILDINGS[wall.type].label} at (${wall.r}, ${wall.c})`);
              army.breachTile = { r: wall.r, c: wall.c, day: world.totalDays };
              battleLog(world, army, 'The defence collapsed into rubble.');
              addEvent(world, {
                category: 'war', title: 'Border fortification breached',
                description: `${world.clans[army.clanId].name} breached the defenses at (${wall.r}, ${wall.c}).`,
                clanId: army.clanId, r: wall.r, c: wall.c,
              });
            }
          } else if (index > 0) {
            army.siegeApproach = planned[index - 1];
          } else {
            army.routing = true;
            recallArmy(world, army);
          }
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
    remaining.push(army);
  }
  world.armies = remaining.filter(a => world.clans[a.clanId]?.alive);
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

export function getBattleForces(world: WorldState, army: ArmyGroup) {
  const attacker = world.clans[army.clanId];
  const defender = world.clans[army.targetClanId];
  const target = world.settlements[army.targetSettlementId];
  if (!attacker || !defender || !target || !defender.alive) return;

  const defenders = getClanPeople(world, defender.id).filter(
    (p) => p.age >= 16 && p.age <= 58 && p.settlementId === target.id
  );
  const defWarriors = defenders.slice(0, Math.max(2, Math.floor(defenders.length * 0.5)));

  let wallDefense = 0;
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
        if (b.type === 'watchtower') wallDefense += 14;
        if (b.type === 'barracks') wallDefense += 10;
      }
    }
  }
  // Wizards of the High & Arcane era hold the town with spells
  for (const p of defenders) {
    if (p.job === 'wizard') wallDefense += 16;
  }

  const targetTile = world.grid[target.centerR]?.[target.centerC];
  const terrainDef = targetTile ? TERRAIN_INFO[targetTile.terrain].defenseBonus : 0;

  const attLeader = attacker.leaderId ? world.people[attacker.leaderId] : null;
  const defLeader = defender.leaderId ? world.people[defender.leaderId] : null;

  const attPower =
    army.warriorIds.filter(id => world.people[id]?.alive).length *
    12 *
    getUnitStrengthMult(army.unitType, attSmithy, attacker.weaponTier || 0) *
    (0.8 + army.morale / 250) *
    (attLeader?.traits.includes('Brave') ? 1.15 : 1.0) *
    ((army.riverCrossingDays ?? 0) > 0 ? 0.7 : 1);

  const defUnit = getClanUnitType(world, defender);
  const defPower =
    (defWarriors.length * 11 * getUnitStrengthMult(defUnit, defSmithy, defender.weaponTier || 0) +
      wallDefense) * (1 + terrainDef / 100) *
    (defLeader?.traits.includes('Clever') ? 1.15 : 1.0) * (1 + (army.battleAid ?? 0) / 100);

  return { attacker, defender, target, defWarriors, wallDefense, targetTile, terrainDef,
    attLeader, defLeader, defUnit, attPower, defPower };
}

function resolveSettlementBattle(world: WorldState, army: ArmyGroup, rng: SeededRNG) {
  const forces = getBattleForces(world, army);
  if (!forces) return;
  const { attacker, defender, target, defWarriors, wallDefense, targetTile, terrainDef,
    attLeader, defLeader, defUnit } = forces;
  const originalOwners = world.grid.flat().map(tile => tile.ownerClanId);
  const buildingsLost = [...(army.brokenDefences ?? [])];
  const attPower = army.morale > 0 ? forces.attPower * rng.float(0.85, 1.18) : 0;
  const defPower = forces.defPower * rng.float(0.85, 1.18);
  const attackerWon = attPower > 0 && attPower >= defPower;
  army.routing = !attackerWon;
  army.battlePhase = 'rout';
  battleLog(world, army, `${attackerWon ? defender.name : attacker.name}'s line broke and retreated.`);
  const battleType = army.mission === 'raid' ? 'raid' : army.mission === 'siege' ? 'siege' : army.warriorIds.length + defWarriors.length <= 8 ? 'skirmish' : 'battle';
  const battleName = `${battleType === 'siege' ? 'Siege' : battleType === 'raid' ? 'Raid' : battleType === 'skirmish' ? 'Skirmish' : 'Battle'} of ${target.name}`;

  const attCasCount = attackerWon
    ? rng.int(0, Math.max(0, Math.floor(army.warriorIds.length * 0.25)))
    : rng.int(1, Math.max(1, Math.floor(army.warriorIds.length * 0.45)));

  const defCasCount = attackerWon
    ? rng.int(1, Math.max(1, Math.floor(defWarriors.length * 0.42)))
    : rng.int(0, Math.max(0, Math.floor(defWarriors.length * 0.22)));

  const attCasualties: { id: string; name: string; role: string }[] = [];
  const defCasualties: { id: string; name: string; role: string }[] = [];

  const shuffledAtt = rng.shuffle([...army.warriorIds]);
  for (let i = 0; i < Math.min(attCasCount, shuffledAtt.length); i++) {
    const p = world.people[shuffledAtt[i]];
    if (p && p.alive) {
      attCasualties.push({ id: p.id, name: p.name, role: army.unitType });
      killPerson(world, p, `slain at the ${battleName}`);
    }
  }

  for (const id of army.towerCasualtyIds ?? []) {
    const person = world.people[id];
    if (person && !person.alive && !attCasualties.some(c => c.id === id)) {
      attCasualties.push({ id, name: person.name, role: army.unitType });
    }
  }
  const shuffledDef = rng.shuffle(defWarriors);
  for (let i = 0; i < Math.min(defCasCount, shuffledDef.length); i++) {
    const p = shuffledDef[i];
    if (p && p.alive) {
      defCasualties.push({ id: p.id, name: p.name, role: p.job });
      if (p.id === defender.leaderId) {
        const rel = getRelation(world, attacker.id, defender.id);
        adjustRelationReason(rel, `Killed chief ${p.name}`, -60);
      }
      killPerson(world, p, `defending ${target.name} in the ${battleName}`);
    }
  }

  if (attackerWon && army.warriorIds.length > 0) {
    const champ = world.people[army.warriorIds[0]];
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

  const modifiers: BattleModifier[] = [];
  if ((army.riverCrossingDays ?? 0) > 0) modifiers.push({ label: 'River crossing (−30%)', effect: attacker.name, tone: 'negative' });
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
  if (army.breachedWall) {
    modifiers.push({
      label: `Wall Breached`,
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

  let defenderMoraleEnd = 78;
  if (attackerWon) {
    attacker.warsWon += 1;
    defenderMoraleEnd = 22;
    modifiers.push({
      label: `${defender.name} Garrison Routed`,
      effect: 'Defender Morale Broken',
      tone: 'negative',
    });
    const stealFood = Math.min(defender.stockpile.food, Math.floor(defender.stockpile.food * 0.35 + 12));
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

    // Annexation by Conquest: capture settlement on decisive siege or decisive victory
    const defSetPop = getClanPeople(world, defender.id).filter((p) => p.settlementId === target.id).length;
    const shouldAnnex =
      battleType === 'siege' ||
      (battleType === 'battle' && (defSetPop <= 5 || attPower >= defPower * 1.38));

    if (shouldAnnex) {
      annexSettlement(world, target, attacker, defender);
      territoryConsequence = `${attacker.name} annexed ${target.name} and absorbed its folk`;

      const remainingSets = Object.values(world.settlements).filter((s) => s.clanId === defender.id);
      if (remainingSets.length === 0) {
        collapseClan(world, defender, attacker);
        territoryConsequence = `${target.name} annexed; ${defender.name} banner eliminated`;
        diplomacyConsequence = `${defender.name} conquered by ${attacker.name}`;
      }
    } else if (battleType === 'raid' || rng.chance(0.5)) {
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
    defenderMoraleEnd = 84;
    modifiers.push({
      label: `Warband Rout (-35% Morale)`,
      effect: attacker.name,
      tone: 'negative',
    });
    lootSummary = `${defender.name} held the line and routed the attackers`;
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
    rng.chance(attackerWon === (p.clanId === attacker.id) ? 0.18 : 0.4)));
  for (const person of wounded) person.health = Math.max(1, person.health - rng.int(6, 18));
  const brave = participants.filter(p => p.traits.includes('Brave') || (p.alive && p.kills >= 3)).map(p => p.name);
  const landTilesChanged = world.grid.flat().filter((tile, index) =>
    tile.terrain !== 'river' && tile.terrain !== 'lake' && originalOwners[index] !== tile.ownerClanId).length;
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
    defenderCount: defWarriors.length + defCasualties.length,
    attackerUnitType: army.unitType,
    defenderUnitType: defUnit,
    attackerLeaderName: attLeader ? `${attLeader.name} (${attLeader.traits[0]})` : undefined,
    defenderLeaderName: defLeader ? `${defLeader.name} (${defLeader.traits[0]})` : undefined,
    attackerMoraleEnd: Math.round(army.morale),
    defenderMoraleEnd,
    durationDays: army.maxClashDays || 6,
    modifiers,
    diplomacyConsequence,
    territoryConsequence,
    attackerCasualties: attCasualties,
    defenderCasualties: defCasualties,
    winnerClanId: attackerWon ? attacker.id : defender.id,
    lootSummary,
    summary: `${attackerWon ? attacker.name : defender.name} prevailed at the ${battleName}. ${attCasualties.length + defCasualties.length} fell.`,
  };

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
