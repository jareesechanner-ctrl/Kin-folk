import { SEASON_EFFECTS, TERRAIN_INFO, WALL_TIERS, WEAPON_TIERS } from './constants';
import { updateSettlementStages, updateTerritory } from './buildings';
import { adjustRelationReason, getDiplomaticLabel, getRelation, makePeace } from './diplomacy';
import { stepAlongGridPath } from './pathfinding';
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
  if (way === 'Herders') return 'Mounted Riders';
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

  const adults = getClanPeople(world, attacker.id).filter(
    (p) => p.age >= 16 && p.age <= 55 && p.id !== attacker.leaderId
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

  let targetHasWall = false;
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const b = world.grid[r][c].building;
      if (b && b.settlementId === target.id && b.stage === 'complete' && b.type === 'wall' && !b.breached) {
        targetHasWall = true;
      }
    }
  }
  const finalMission = mission !== 'raid' && targetHasWall ? 'siege' : mission;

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
      if (b.clanId !== army.targetClanId) continue;
      if (Math.hypot(r - army.r, c - army.c) <= 4.4) {
        hits.push({ towerR: r, towerC: c, targetR: army.r, targetC: army.c });
      }
    }
  }
  return hits;
}

function findAdjacentEnemyWall(
  world: WorldState,
  r: number,
  c: number,
  targetClanId: string,
  radius = 1.45
) {
  for (let rr = 0; rr < world.gridSize; rr++) {
    for (let cc = 0; cc < world.gridSize; cc++) {
      const b = world.grid[rr][cc].building;
      if (!b || b.type !== 'wall' || b.stage !== 'complete' || b.breached) continue;
      if (b.clanId !== targetClanId) continue;
      if (Math.hypot(rr - r, cc - c) <= radius) return b;
    }
  }
  return null;
}

export function stepArmiesDaily(world: WorldState, rng: SeededRNG) {
  const sfx = SEASON_EFFECTS[world.season];
  const remaining: ArmyGroup[] = [];

  for (const army of world.armies) {
    army.warriorIds = army.warriorIds.filter((id) => world.people[id]?.alive);
    if (army.warriorIds.length === 0) continue;

    if (army.state === 'fighting') {
      army.clashTimer -= 1;
      const maxDays = army.maxClashDays || 7;
      const done = maxDays - army.clashTimer;
      const frac = done / maxDays;

      if (frac <= 0.25) {
        army.battlePhase = 'rally';
        army.watchtowerHits = [];
      } else if (frac <= 0.54) {
        army.battlePhase = 'volley';
        army.watchtowerHits = collectWatchtowerVolleys(world, army);
        if (army.watchtowerHits.length > 0) {
          army.morale = Math.max(25, army.morale - army.watchtowerHits.length * 2.5);
        }
      } else if (frac <= 0.85) {
        army.battlePhase = 'clash';
        army.watchtowerHits = collectWatchtowerVolleys(world, army);
        // Breach intact enemy wall during siege clash
        if (!army.breachedWall && frac >= 0.62) {
          const wall = findAdjacentEnemyWall(world, army.r, army.c, army.targetClanId, 3.6);
          if (wall) {
            wall.hp = Math.max(10, wall.hp - 110);
            wall.breached = true;
            army.breachedWall = true;
            const defClan = world.clans[army.targetClanId];
            addEvent(world, {
              category: 'war',
              title: `${defClan?.name || 'Border'} wall breached!`,
              description: `${world.clans[army.clanId]?.name || 'Attackers'} smashed through ${defClan?.name || 'the'} fortifications at (${wall.r}, ${wall.c}).`,
              clanId: army.clanId,
              r: wall.r,
              c: wall.c,
            });
          }
        }
      } else {
        army.battlePhase = 'rout';
        army.watchtowerHits = [];
      }

      if (army.clashTimer <= 0) {
        resolveSettlementBattle(world, army, rng);
        army.state = 'returning';
        army.path = [];
        const origin = world.settlements[army.originSettlementId];
        if (origin) {
          army.targetR = origin.centerR;
          army.targetC = origin.centerC;
        }
      }
      remaining.push(army);
      continue;
    }

    const dr = army.targetR - army.r;
    const dc = army.targetC - army.c;
    const dist = Math.hypot(dr, dc);

    if (army.state === 'marching') {
      // Watchtowers fire at approaching raiders!
      const towerVolleys = collectWatchtowerVolleys(world, army);
      army.watchtowerHits = towerVolleys;
      if (towerVolleys.length > 0) {
        army.morale = Math.max(30, army.morale - towerVolleys.length * 2);
      }

      const adjWall = findAdjacentEnemyWall(world, army.r, army.c, army.targetClanId, 1.35);
      if (dist <= 0.55 || adjWall) {
        army.state = 'fighting';
        if (adjWall) army.mission = 'siege';
        army.clashTimer = army.mission === 'siege' ? 8 : army.mission === 'battle' ? 7 : 5;
        army.maxClashDays = army.clashTimer;
        army.battlePhase = 'rally';
        const sTarget = world.settlements[army.targetSettlementId];
        if (sTarget) sTarget.lastUnderAttackDays = 10;
        remaining.push(army);
        continue;
      }

      const riderBoost = army.unitType === 'Mounted Riders' ? 1.3 : 1.0;
      const speed = 0.55 * sfx.travelSpeedMult * riderBoost;
      const stepRes = stepAlongGridPath(world, army, army.targetR, army.targetC, speed, army, {
        moverClanId: army.clanId,
      });

      if (stepRes.blocked) {
        const wallNear = findAdjacentEnemyWall(world, army.r, army.c, army.targetClanId, 2.2);
        if (wallNear) {
          army.state = 'fighting';
          army.mission = 'siege';
          army.clashTimer = 8;
          army.maxClashDays = 8;
          army.battlePhase = 'rally';
        } else {
          // Blocked by impassable river/mountain without bridge
          army.state = 'returning';
          army.routing = true;
          army.path = [];
          const origin = world.settlements[army.originSettlementId];
          if (origin) {
            army.targetR = origin.centerR;
            army.targetC = origin.centerC;
          }
        }
      }

      for (const wid of army.warriorIds) {
        const w = world.people[wid];
        if (w) {
          w.pos.r = army.r + (rng.next() - 0.5) * 0.25;
          w.pos.c = army.c + (rng.next() - 0.5) * 0.25;
        }
      }
      remaining.push(army);
    } else {
      // Returning home
      army.watchtowerHits = [];
      if (dist <= 0.45) {
        continue;
      }
      const riderBoost = army.unitType === 'Mounted Riders' ? 1.3 : 1.0;
      const speed = 0.62 * sfx.travelSpeedMult * riderBoost;
      stepAlongGridPath(world, army, army.targetR, army.targetC, speed, army, {
        moverClanId: army.clanId,
        ignoreEnemyWalls: true,
      });
      for (const wid of army.warriorIds) {
        const w = world.people[wid];
        if (w) {
          w.pos.r = army.r + (rng.next() - 0.5) * 0.25;
          w.pos.c = army.c + (rng.next() - 0.5) * 0.25;
        }
      }
      remaining.push(army);
    }
  }

  world.armies = remaining;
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

function resolveSettlementBattle(world: WorldState, army: ArmyGroup, rng: SeededRNG) {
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
        if (b.type === 'wall') {
          const tier = (b.wallTier || 1) as 1 | 2 | 3;
          const baseDef = WALL_TIERS[tier].defenseBonus;
          wallDefense += b.breached ? Math.round(baseDef * 0.35) : baseDef;
        }
        if (b.type === 'watchtower') wallDefense += 14;
        if (b.type === 'barracks') wallDefense += 10;
      }
    }
  }

  const targetTile = world.grid[target.centerR]?.[target.centerC];
  const terrainDef = targetTile ? TERRAIN_INFO[targetTile.terrain].defenseBonus : 0;

  const attLeader = attacker.leaderId ? world.people[attacker.leaderId] : null;
  const defLeader = defender.leaderId ? world.people[defender.leaderId] : null;

  const attPower =
    army.warriorIds.length *
    12 *
    getUnitStrengthMult(army.unitType, attSmithy, attacker.weaponTier || 0) *
    (0.8 + army.morale / 250) *
    (attLeader?.traits.includes('Brave') ? 1.15 : 1.0) *
    rng.float(0.85, 1.18);

  const defUnit = getClanUnitType(world, defender);
  const defPower =
    (defWarriors.length * 11 * getUnitStrengthMult(defUnit, defSmithy, defender.weaponTier || 0) +
      wallDefense +
      terrainDef) *
    (defLeader?.traits.includes('Clever') ? 1.15 : 1.0) *
    rng.float(0.85, 1.18);

  const attackerWon = attPower >= defPower;
  army.routing = !attackerWon;
  const battleType = army.mission === 'raid' ? 'raid' : army.mission === 'siege' ? 'siege' : 'battle';
  const battleName = `${battleType === 'siege' ? 'Siege' : battleType === 'raid' ? 'Raid' : 'Battle'} of ${target.name}`;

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
    } else if (battleType !== 'raid' && rng.chance(0.5)) {
      for (let r = 0; r < world.gridSize; r++) {
        for (let c = 0; c < world.gridSize; c++) {
          const b = world.grid[r][c].building;
          if (b && b.settlementId === target.id && b.type !== 'longhouse') {
            world.grid[r][c].building = null;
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
    if (defender.alive && remPop <= 2) {
      collapseClan(world, defender, attacker);
      territoryConsequence = `${defender.name} collapsed; survivors absorbed`;
      diplomacyConsequence = `${defender.name} fell in defeat`;
    } else if (defender.alive && remPop <= 5 && rng.chance(0.5)) {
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

  const report: BattleReport = {
    id: nextId(world, 'bat'),
    name: battleName,
    year: world.year,
    season: world.season,
    day: world.day,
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
  target.clanId = victor.id;
  target.isCapital = false;
  target.lastUnderAttackDays = 14;

  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const tile = world.grid[r][c];
      if (tile.building && tile.building.settlementId === target.id) {
        tile.building.clanId = victor.id;
        tile.building.breached = false;
      }
      if (tile.clearingTask && tile.clearingTask.clanId === formerOwner.id && tile.settlementId === target.id) {
        tile.clearingTask.clanId = victor.id;
      }
    }
  }

  for (const p of Object.values(world.people)) {
    if (p.alive && p.settlementId === target.id && p.clanId === formerOwner.id) {
      p.clanId = victor.id;
      p.happiness = Math.max(25, p.happiness - 12);
      p.moodReason = `Subjugated under ${victor.name}'s rule`;
      p.history.push(`Absorbed into ${victor.name} when ${target.name} fell in Y${world.year}.`);
    }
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
  const refugeTargets = conqueror && conqueror.alive
    ? [conqueror]
    : Object.values(world.clans).filter((c) => c.alive && c.id !== fallen.id);
  const destination = refugeTargets[0];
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
