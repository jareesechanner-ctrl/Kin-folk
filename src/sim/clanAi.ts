import { hasFoodSurplus } from './growth';
import { foundingStreets, MAX_TOWN_SPACING, MIN_TOWN_SPACING, ringOf, spacedFromTowns, TOWN_REACH, wallRingTiles } from './cityPlan';
import {
  canAffordBuilding,
  canPlaceBuilding,
  canUpgradeWall,
  hasTouchingBorder,
  issueClearLandTask,
  placeBuilding,
  updateTerritory,
  upgradeCrowdedHomes,
  upgradeDirtRoadsToCobble,
  upgradeWall,
} from './buildings';
import { nextEraProblem, eraOf, maxWallTier } from './eras';
import { chooseBlueprint, homeZone, zoneAt } from './townBlueprints';
import { raiseLandDispute } from './landDisputes';
import { landClaimableBy, vacantTownSites } from './lifecycle';
import { BUILDINGS, SETTLEMENT_NAMES, STAGE_ORDER, TERRAIN_INFO } from './constants';
import { declareWar, distanceBetweenClans, getRelation } from './diplomacy';
import { dispatchTradeCaravan } from './ecology';
import { addEvent, countClanHousing, getClanPeople, nextId } from './people';
import { SeededRNG } from './rng';
import {
  BuildingType,
  Clan,
  ClanThinkingItem,
  Person,
  Settlement,
  WorldState,
} from './types';
import { launchArmy } from './war';

export function ensureClanLeader(world: WorldState, clan: Clan, rng: SeededRNG) {
  if (clan.leaderId && world.people[clan.leaderId]?.alive && world.people[clan.leaderId].clanId === clan.id) {
    return;
  }

  const members = getClanPeople(world, clan.id).filter((p) => p.age >= 16);
  if (members.length === 0) return;

  // Close previous dynasty entry
  const prevDyn = clan.dynasty[clan.dynasty.length - 1];
  if (prevDyn && !prevDyn.endYear) {
    prevDyn.endYear = world.year;
  }

  const prevLeader = clan.leaderId ? world.people[clan.leaderId] : null;
  let chosen: Person = members[0];
  let title = 'Chief';

  switch (clan.culture.government) {
    case 'Hereditary chief': {
      title = 'Hereditary Chief';
      if (prevLeader) {
        const livingChildren = prevLeader.childrenIds
          .map((id) => world.people[id])
          .filter((p) => p && p.alive && p.clanId === clan.id && p.age >= 14);
        if (livingChildren.length > 0) {
          chosen = livingChildren.sort((a, b) => b.age - a.age)[0];
          break;
        }
      }
      chosen = [...members].sort((a, b) => b.age - a.age)[0];
      break;
    }
    case 'Elder council': {
      title = 'First Elder';
      chosen = [...members].sort(
        (a, b) =>
          b.age + (b.traits.includes('Clever') ? 15 : 0) - (a.age + (a.traits.includes('Clever') ? 15 : 0))
      )[0];
      break;
    }
    case 'Warlord': {
      title = 'Warlord';
      chosen = [...members].sort((a, b) => {
        const sA = (a.job === 'warrior' ? 20 : 0) + a.kills * 12 + (a.traits.includes('Brave') ? 15 : 0);
        const sB = (b.job === 'warrior' ? 20 : 0) + b.kills * 12 + (b.traits.includes('Brave') ? 15 : 0);
        return sB - sA;
      })[0];
      break;
    }
    case 'Elected head': {
      title = 'Elected Speaker';
      chosen = [...members].sort((a, b) => {
        const sA = (a.isNotable ? 20 : 0) + (a.traits.includes('Honest') || a.traits.includes('Kind') ? 15 : 0) + a.happiness * 0.2;
        const sB = (b.isNotable ? 20 : 0) + (b.traits.includes('Honest') || b.traits.includes('Kind') ? 15 : 0) + b.happiness * 0.2;
        return sB - sA;
      })[0];
      break;
    }
    case 'Priest-ruler': {
      title = 'High Priest';
      chosen = [...members].sort((a, b) => {
        const sA = (a.job === 'priest' ? 25 : 0) + (a.traits.includes('Devout') ? 20 : 0);
        const sB = (b.job === 'priest' ? 25 : 0) + (b.traits.includes('Devout') ? 20 : 0);
        return sB - sA;
      })[0];
      break;
    }
  }

  clan.leaderId = chosen.id;
  chosen.job = 'chief';
  chosen.isNotable = true;
  chosen.notableTitle = title;
  chosen.history.push(`Rose as ${title} of ${clan.name} (${world.season} Y${world.year}).`);
  clan.dynasty.push({
    personId: chosen.id,
    name: chosen.name,
    startYear: world.year,
    title,
  });

  if (prevLeader) {
    addEvent(world, {
      category: 'clan',
      title: `${chosen.name} succeeds as ${title}`,
      description: `Following ${prevLeader.name}'s passing, ${chosen.name} took leadership under ${clan.culture.government} law.`,
      clanId: clan.id,
      personId: chosen.id,
    });
  }
}

export function evaluateClanAi(world: WorldState, clan: Clan, rng: SeededRNG) {
  if (!clan.alive) return;
  ensureClanLeader(world, clan, rng);

  const members = getClanPeople(world, clan.id);
  const pop = members.length;
  if (pop === 0) return;

  const t = clan.temperament;
  const leader = clan.leaderId ? world.people[clan.leaderId] : null;
  const housing = countClanHousing(world, clan.id);
  const settlements = Object.values(world.settlements).filter((s) => s.clanId === clan.id);
  const capital = settlements.find((s) => s.isCapital) || settlements[0];
  if (!capital) return;

  const foodPerCap = clan.stockpile.food / Math.max(1, pop);
  const crowded = pop >= housing - 1;
  const rich = clan.stockpile.gold >= 45 && clan.stockpile.stone >= 25;

  // Build candidate goals weighted by temperament + culture + needs
  const goals: ClanThinkingItem[] = [];

  // 1. Food need
  if (foodPerCap < 5 || world.season === 'Autumn') {
    if (t.aggression >= 60 && t.openness < 45) {
      goals.push({
        goal: 'Raid neighbours for grain',
        reason: `Food tight (${Math.round(clan.stockpile.food)}), Aggression ${t.aggression}, insular (${t.openness})`,
        priority: 82 + (5 - Math.min(5, foodPerCap)) * 4,
        category: 'war',
      });
    } else if (t.openness >= 60) {
      goals.push({
        goal: 'Secure food via trade & farms',
        reason: `Low reserves (${Math.round(clan.stockpile.food)}), Openness ${t.openness}, ${clan.culture.wayOfLife}`,
        priority: 80 + (5 - Math.min(5, foodPerCap)) * 4,
        category: 'economy',
      });
    } else {
      goals.push({
        goal: 'Expand farms & granaries',
        reason: `${world.season === 'Autumn' ? 'Winter approaching' : 'Food running low'}, Industry ${t.industry}`,
        priority: 78 + (5 - Math.min(5, foodPerCap)) * 4,
        category: 'economy',
      });
    }
  }

  // 2. Crowded / Expansion
  if (crowded) {
    const dir = rng.pick(['east', 'north', 'west', 'south']);
    if (t.ambition >= 60 && settlements.length < 2 && pop >= 18) {
      goals.push({
        goal: `Found new outpost (${dir})`,
        reason: `Crowded (${pop}/${housing} beds), Ambition ${t.ambition}, fertile frontier`,
        priority: 75 + Math.round(t.ambition * 0.2),
        category: 'expansion',
      });
    } else {
      goals.push({
        goal: 'Build new cottages',
        reason: `Town crowded (${pop}/${housing} beds), ${clan.culture.values} focus`,
        priority: 76,
        category: 'economy',
      });
    }
  }

  // 3. War / Grudge / Hot-headed leader
  const enemies = Object.values(world.clans).filter((other) => {
    if (!other.alive || other.id === clan.id) return false;
    const rel = getRelation(world, clan.id, other.id);
    return rel.state === 'war' || rel.state === 'blood_feud' || rel.opinion <= -35;
  });

  if (enemies.length > 0) {
    const foe = enemies[0];
    const rel = getRelation(world, clan.id, foe.id);
    const hotLeader = leader?.traits.includes('Hot-headed') || leader?.traits.includes('Brave');
    goals.push({
      goal: rel.state === 'war' || rel.state === 'blood_feud' ? `Press war against ${foe.name}` : `Avenge slight from ${foe.name}`,
      reason: `Opinion ${rel.opinion}, Loyalty ${t.loyalty}, ${hotLeader ? `${leader?.name} is ${leader?.traits[0]}` : `Aggression ${t.aggression}`}`,
      priority: (rel.state === 'war' ? 88 : 66) + Math.round(t.aggression * 0.2) + (hotLeader ? 12 : 0),
      category: 'war',
    });
  } else if (leader?.traits.includes('Hot-headed') && t.aggression > 50) {
    goals.push({
      goal: 'Drill levies & test borders',
      reason: `Chief ${leader.name} is Hot-headed, Aggression ${t.aggression}`,
      priority: 64,
      category: 'war',
    });
  }

  // 4. Wealth / Piety / Culture
  if (rich) {
    if (t.piety >= 60 || clan.culture.values === 'Faith') {
      goals.push({
        goal: 'Raise sacred temple or monument',
        reason: `Treasury rich (${Math.round(clan.stockpile.gold)}g), Piety ${t.piety}`,
        priority: 70,
        category: 'culture',
      });
    } else if (t.aggression >= 65) {
      goals.push({
        goal: 'Arm warriors at the forge',
        reason: `Surplus wealth (${Math.round(clan.stockpile.gold)}g), Aggression ${t.aggression}`,
        priority: 72,
        category: 'war',
      });
    } else {
      goals.push({
        goal: 'Build market & workshop',
        reason: `Prosperous coffers, Industry ${t.industry}, Values: ${clan.culture.values}`,
        priority: 68,
        category: 'economy',
      });
    }
  }

  // 5. Border tension, Clear Land, or Unite the Realm ambition
  let activeClearings = 0;
  let openGrassNearby = 0;
  let borderWallsCount = 0;
  for (let dr = -3; dr <= 3; dr++) {
    for (let dc = -3; dc <= 3; dc++) {
      const tile = world.grid[capital.centerR + dr]?.[capital.centerC + dc];
      if (!tile) continue;
      if (tile.clearingTask?.clanId === clan.id) activeClearings++;
      if (tile.terrain === 'grassland' && !tile.building) openGrassNearby++;
      if (tile.building?.clanId === clan.id && tile.building.type === 'wall') borderWallsCount++;
    }
  }

  if (activeClearings > 0 || (openGrassNearby < 4 && pop >= 12)) {
    goals.push({
      goal: activeClearings > 0 ? 'Clear forest & marsh for farmland' : 'Plan land clearing for new districts',
      reason: `${openGrassNearby} open plots near ${capital.name}; yields timber & space for farms`,
      priority: 74,
      category: 'expansion',
    });
  }

  const tenseOrBorder = Object.values(world.clans).some((other) => {
    if (!other.alive || other.id === clan.id) return false;
    const rel = getRelation(world, clan.id, other.id);
    return (
      hasTouchingBorder(world, clan.id, other.id) ||
      rel.state === 'tense' ||
      rel.state === 'rival' ||
      rel.state === 'war' ||
      rel.state === 'blood_feud'
    );
  });

  if (tenseOrBorder || t.openness < 45) {
    goals.push({
      goal: borderWallsCount > 0 ? 'Upgrade walls & border watchtowers' : 'Fortify borders with palisades & towers',
      reason: tenseOrBorder
        ? `Rival borders press near ${capital.name}; walls block raiders until breached`
        : `Insular spirit (Openness ${t.openness}), guarding homeland`,
      priority: tenseOrBorder ? 77 : 62,
      category: 'war',
    });
  } else if (t.openness >= 60) {
    goals.push({
      goal: 'Seek trade pacts & dynastic union',
      reason: `Welcoming culture (Openness ${t.openness}), ${clan.culture.wayOfLife}`,
      priority: 63,
      category: 'diplomacy',
    });
  }

  if (t.ambition > 60 && Object.values(world.clans).filter((c) => c.alive).length > 1) {
    goals.push({
      goal: t.aggression >= 55 ? 'Unite the Realm by conquest' : 'Unite the Realm by dynastic union',
      reason: `High Ambition (${t.ambition}) drives ${clan.name} toward realm hegemony`,
      priority: 100,
      category: t.aggression >= 55 ? 'war' : 'diplomacy',
    });
  }

  // 6. Industry baseline
  goals.push({
    goal: `Gather ${clan.culture.wayOfLife === 'Miners' ? 'ore & stone' : 'timber & winter stores'}`,
    reason: `${clan.culture.wayOfLife} tradition, Industry ${t.industry}`,
    priority: 48 + Math.round(t.industry * 0.15),
    category: 'economy',
  });

  goals.sort((a, b) => b.priority - a.priority);
  clan.thinking = goals.slice(0, 3);

  // Execute actions!
  if (clan.selfBuild) {
    executeSelfBuild(world, clan, capital, rng);
    upgradeDirtRoadsToCobble(world, clan, 2);
  }

  // Dispatch real trade caravans when a friendly/neutral partner exists and clan has surplus goods
  if (rng.chance(0.45)) {
    const partners = Object.values(world.clans).filter((other) => {
      if (!other.alive || other.id === clan.id) return false;
      const rel = getRelation(world, clan.id, other.id);
      return rel.state === 'friendly' || rel.state === 'allied' || (rel.state === 'neutral' && rel.opinion >= 0);
    });
    if (partners.length > 0) {
      const partner = rng.pick(partners);
      const exportRes =
        clan.stockpile.wood > 65 ? 'wood'
          : clan.stockpile.stone > 40 ? 'stone'
            : clan.stockpile.iron > 18 ? 'iron'
              : clan.stockpile.food > pop * 12 ? 'food'
                : null;
      if (exportRes) {
        dispatchTradeCaravan(world, clan, partner, exportRes, 10, rng);
      }
    }
  }

  // Expansion: Found second settlement if crowded or resource-starved + ambitious
  // ...and only while its farms feed everyone with food to spare
  const needsIronOutpost = clan.stockpile.iron < 6 && t.ambition >= 55;
  if ((crowded || needsIronOutpost) && t.ambition >= 55 && settlements.length < 2 && pop >= 17 && clan.stockpile.wood >= 28 &&
      hasFoodSurplus(clan, pop)) {
    tryFoundOutpost(world, clan, capital, rng);
  }

  // Military launches (wars or raids)
  const atWarWith = Object.values(world.clans).filter((other) => {
    if (!other.alive || other.id === clan.id) return false;
    const rel = getRelation(world, clan.id, other.id);
    return rel.state === 'war' || rel.state === 'blood_feud';
  });

  // Clans do not march out once war has thinned their fighting-age adults below ten; they hold the walls instead
  const fighters = getClanPeople(world, clan.id).filter((p) => p.age >= 16 && p.age <= 55).length;
  if (atWarWith.length > 0 && fighters >= 10 && rng.chance(0.55)) {
    const target = rng.pick(atWarWith);
    launchArmy(world, clan, target, 'battle', rng);
  } else if (t.aggression >= 68 && foodPerCap < 4 && fighters >= 10 && rng.chance(0.28)) {
    // Hungry aggressive raid
    const targets = Object.values(world.clans).filter((other) => other.alive && other.id !== clan.id);
    if (targets.length > 0) {
      const target = rng.pick(targets);
      const rel = getRelation(world, clan.id, target.id);
      if (rel.state !== 'allied') {
        if (rel.opinion < -15) declareWar(world, clan.id, target.id, 'Hungry border raid');
        launchArmy(world, clan, target, 'raid', rng);
      }
    }
  }
}

export function executeSelfBuild(
  world: WorldState,
  clan: Clan,
  capital: Settlement,
  rng: SeededRNG
) {
  // Check if there is already an unfinished building for this clan
  let activeConstruction = 0;
  const counts: Partial<Record<BuildingType, number>> = {};
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const b = world.grid[r][c].building;
      if (b && b.clanId === clan.id) {
        counts[b.type] = (counts[b.type] || 0) + 1;
        if (b.stage !== 'complete') activeConstruction++;
      }
    }
  }
  if (activeConstruction >= 2) return;

  const pop = getClanPeople(world, clan.id).length;
  const housing = countClanHousing(world, clan.id);
  const t = clan.temperament;
  const stageOrd = STAGE_ORDER[capital.stage];

  // Auto-issue Clear Land task on adjacent forest/marsh when open farmland is scarce or timber low
  let clearingCount = 0;
  let openGrass = 0;
  for (let dr = -3; dr <= 3; dr++) {
    for (let dc = -3; dc <= 3; dc++) {
      const tile = world.grid[capital.centerR + dr]?.[capital.centerC + dc];
      if (!tile) continue;
      if (tile.clearingTask?.clanId === clan.id) clearingCount++;
      if (tile.terrain === 'grassland' && !tile.building) openGrass++;
    }
  }
  if (clearingCount === 0 && (openGrass < 4 || clan.stockpile.wood < 18) && pop >= 9) {
    let bestClear: { r: number; c: number; score: number } | null = null;
    for (let dr = -3; dr <= 3; dr++) {
      for (let dc = -3; dc <= 3; dc++) {
        const rr = capital.centerR + dr;
        const cc = capital.centerC + dc;
        const tile = world.grid[rr]?.[cc];
        if (!tile || tile.building || tile.clearingTask) continue;
        if (tile.terrain !== 'forest' && tile.terrain !== 'marsh') continue;
        if (tile.ownerClanId && tile.ownerClanId !== clan.id) continue;
        const d = Math.hypot(dr, dc);
        const sc = (tile.terrain === 'forest' ? 6 : 4) - d + rng.next();
        if (!bestClear || sc > bestClear.score) bestClear = { r: rr, c: cc, score: sc };
      }
    }
    if (bestClear) {
      issueClearLandTask(world, bestClear.r, bestClear.c, clan.id);
    }
  }

  // Upgrade or repair border walls when stone/iron allow and rivals exist
  const hasTenseNeighbor = Object.values(world.clans).some((other) => {
    if (!other.alive || other.id === clan.id) return false;
    const rel = getRelation(world, clan.id, other.id);
    return (
      ((hasTouchingBorder(world, clan.id, other.id) || distanceBetweenClans(world, clan.id, other.id) <= 10) &&
        (rel.state === 'tense' || rel.state === 'rival' || rel.opinion < -10)) ||
      rel.state === 'war' ||
      rel.state === 'blood_feud'
    );
  });

  if (hasTenseNeighbor || t.aggression >= 55 || t.openness < 45) {
    for (let r = 0; r < world.gridSize; r++) {
      for (let c = 0; c < world.gridSize; c++) {
        const b = world.grid[r][c].building;
        if (b && b.clanId === clan.id && ['wall', 'watchtower', 'gatehouse'].includes(b.type) && b.stage === 'complete') {
          const check = canUpgradeWall(world, r, c, false);
          if (check.ok && (b.breached || rng.chance(0.45))) {
            upgradeWall(world, r, c, false);
            return;
          }
        }
      }
    }
  }

  // Overcrowding (85% of beds taken) rebuilds huts as townhouses and townhouses as manors, which is what
  // drives the clan's demand for timber and stone
  if (pop >= housing * 0.85) upgradeCrowdedHomes(world, clan, 1);
  // Era upgrade backlog: once a clan is in a new era its old huts and palisades are rebuilt to the era's tier, a
  // piece or two a season, homes first (beds only ever go up), defences after, so a town does not stay a jumble
  // of periods. Spare timber keeps a reserve so the backlog never starves new building.
  else if (eraOf(clan) >= 2 && clan.stockpile.wood >= 60) upgradeCrowdedHomes(world, clan, 1);
  if (eraOf(clan) >= 2 && clan.stockpile.stone >= 40) {
    const old = world.grid.flat().find((tl) => tl.building?.clanId === clan.id && tl.building.stage === 'complete' &&
      ['wall', 'gatehouse', 'watchtower'].includes(tl.building.type) && (tl.building.wallTier ?? 1) < maxWallTier(clan) &&
      canUpgradeWall(world, tl.r, tl.c, false).ok);
    if (old) upgradeWall(world, old.r, old.c, false);
  }

  // Work toward the next era: whatever milestone is missing goes to the front of the build queue
  const milestone = nextEraProblem(world, clan) ?? '';
  const desiredQueue: BuildingType[] = [];
  // Demand layer: housing pressure. Beds for the people the clan has, room to grow, and the head-count the next
  // era asks for, so a clan short of beds builds homes before anything else
  const eraPopNeed = ({ 1: 15, 2: 30, 3: 50, 4: 0 } as const)[eraOf(clan)];
  const bedsShort = Math.max(0, pop + 3 + Math.ceil(pop * 0.1) - housing, Math.min(eraPopNeed, pop + 8) - housing);
  if (bedsShort > 0) desiredQueue.push('house');
  // Idle surplus: timber and grain piled far past what the clan needs are sold at its market for gold (which
  // buys stone), or the clan raises a market to sell them
  const woodTarget = 40 + pop * 3;
  if (clan.stockpile.wood > woodTarget * 3 || clan.stockpile.food > pop * 40) {
    if (counts.market && (clan.lastSurplusSaleSeason ?? -1) !== world.totalDays) {
      clan.lastSurplusSaleSeason = world.totalDays;
      const wood = Math.max(0, Math.floor(Math.min(120, clan.stockpile.wood - woodTarget * 2)));
      const food = Math.max(0, Math.floor(Math.min(200, clan.stockpile.food - pop * 25)));
      const gold = Math.floor(wood / 4 + food / 8);
      if (gold >= 5) {
        clan.stockpile.wood -= wood;
        clan.stockpile.food -= food;
        clan.stockpile.gold += gold;
        addEvent(world, {
          category: 'clan',
          title: `${clan.name} sells its surplus`,
          description: `Merchants carry ${wood ? `${wood} timber` : ''}${wood && food ? ' and ' : ''}${food ? `${food} grain` : ''} out of ${capital.name}'s market for ${gold} gold.`,
          clanId: clan.id, r: capital.centerR, c: capital.centerC,
        });
      }
    } else if (!counts.market) {
      desiredQueue.push('market');
    }
  }
  // A clan with no rock of its own buys cut stone through its market, carted in from distant quarries
  if ((/stone walls|schoolhouse|scriptorium/.test(milestone) || bedsShort > 0) && clan.stockpile.stone < 24 && counts.market &&
      clan.stockpile.gold >= 40 && (clan.lastStoneBuyYear ?? -1) < world.year) {
    clan.lastStoneBuyYear = world.year;
    const load = Math.min(30, Math.floor((clan.stockpile.gold - 20) / 2));
    clan.stockpile.gold -= load * 2;
    clan.stockpile.stone += load;
    const seat = capital;
    addEvent(world, {
      category: 'clan',
      title: `${clan.name} buys stone`,
      description: `Ox wagons bring ${load} cut stone to ${seat.name}'s market, paid for with ${load * 2} gold.`,
      clanId: clan.id, r: seat.centerR, c: seat.centerC,
    });
  }
  // No quarry and no stone: a market is the way to get it
  if (/stone walls|schoolhouse|scriptorium/.test(milestone) && clan.stockpile.stone < 18 && !counts.quarry &&
      !counts.market) desiredQueue.push('quarry', 'market');
  if (/stone walls/.test(milestone)) {
    const wallTiles = world.grid.flat().filter((tl) => tl.building?.clanId === clan.id &&
      (tl.building.type === 'wall' || tl.building.type === 'gatehouse') && tl.building.stage === 'complete');
    const target = wallTiles.find((tl) => canUpgradeWall(world, tl.r, tl.c, false).ok);
    if (target) {
      upgradeWall(world, target.r, target.c, false);
      return;
    }
    if (!wallTiles.length) desiredQueue.push('gatehouse', 'wall');
  }
  if (/schoolhouse/.test(milestone)) desiredQueue.push('schoolhouse');
  if (/scriptorium/.test(milestone)) desiredQueue.push('scriptorium');
  if (/iron/.test(milestone)) desiredQueue.push('mine');
  if (/lumber camp or quarry/.test(milestone)) desiredQueue.push('lumber_camp', 'quarry');

  if (!counts.longhouse) desiredQueue.push('longhouse');
  if (pop >= Math.min(housing - 2, housing * 0.85)) desiredQueue.push('house');
  if (eraOf(clan) >= 4) {
    if (!counts.alchemist) desiredQueue.push('alchemist');
    if (!counts.hospital) desiredQueue.push('hospital');
    if (!counts.steel_mill && (counts.mine || clan.stockpile.iron >= 40)) desiredQueue.push('steel_mill');
    if (!counts.research_lab && (clan.culture.values === 'Knowledge' || counts.scriptorium)) desiredQueue.push('research_lab');
  }
  if ((counts.farm || 0) < Math.ceil(pop / 5) + 1) desiredQueue.push('farm');
  if (!counts.docks && clan.culture.wayOfLife === 'Seafarers') desiredQueue.push('docks');
  if ((counts.lumber_camp || 0) < (pop >= 14 && clan.stockpile.wood < pop * 6 ? 2 : 1)) {
    desiredQueue.push('lumber_camp');
  }
  if (!counts.granary && (world.season === 'Summer' || world.season === 'Autumn')) desiredQueue.push('granary');
  if (!counts.quarry) desiredQueue.push('quarry');
  if (!counts.mine && (clan.culture.wayOfLife === 'Miners' || clan.culture.wayOfLife === 'Smiths' || pop >= 12)) {
    desiredQueue.push('mine');
  }
  const wantsDefences = hasTenseNeighbor || t.aggression >= 60 || t.openness <= 38;
  if (wantsDefences && stageOrd >= 1) {
    // Gatehouses first where the avenues meet the wall ring, then the ring grows out from them
    if ((counts.gatehouse || 0) < 4) desiredQueue.push('gatehouse');
    // Wall stretches only from spare timber, so the ring never starves the houses and granaries
    if ((counts.wall || 0) < wallRingTiles(world, capital).length && clan.stockpile.wood >= 140) desiredQueue.push('wall');
  }
  if (stageOrd >= 1) {
    if (!counts.smithy) desiredQueue.push('smithy');
    if (!counts.schoolhouse && (clan.culture.values === 'Knowledge' || pop >= 16)) desiredQueue.push('schoolhouse');
    if (!counts.healer_hut) desiredQueue.push('healer_hut');
    if (!counts.market && (t.openness >= 45 || clan.culture.wayOfLife === 'Traders')) desiredQueue.push('market');
    if (!counts.barracks && (t.aggression >= 45 || pop >= 15)) desiredQueue.push('barracks');
    if (!counts.tavern) desiredQueue.push('tavern');
  }
  if (stageOrd >= 2) {
    if (!counts.temple && t.piety >= 45) desiredQueue.push('temple');
    if (!counts.scriptorium && (clan.culture.values === 'Knowledge' || counts.schoolhouse)) desiredQueue.push('scriptorium');
    if (wantsDefences && (counts.watchtower || 0) < (hasTenseNeighbor ? 2 : 1)) desiredQueue.push('watchtower');
    if (!counts.docks) desiredQueue.push('docks');
    if (!counts.workshop) desiredQueue.push('workshop');
  }
  if (stageOrd >= 3 && !counts.monument && (t.piety >= 60 || t.ambition >= 65)) {
    desiredQueue.push('monument');
  }
  // A blueprint town paves its reserved streets as its land reaches them, so new plots get a street to front
  if ((counts.road || 0) < 4 || (capital.blueprint && (counts.road || 0) < 60 && (bedsShort > 0 || rng.chance(0.4)))) desiredQueue.push('road');

  for (const bType of desiredQueue) {
    if (!canAffordBuilding(clan, bType)) continue;
    const spot = findBuildSpot(world, capital, bType, clan.id, rng, hasTenseNeighbor);
    if (spot) {
      placeBuilding(world, spot.r, spot.c, bType, clan.id);
      return;
    }
    // A reserved plot of the town plan sits under a rival's border: that is a land dispute
    if ((bType === 'house' || bType === 'farm') && capital.blueprint) {
      const want = bType === 'house' ? 'H' : 'F';
      const blocked = world.grid.flat().find((tl) => tl.ownerClanId && tl.ownerClanId !== clan.id && !tl.building &&
        zoneAt(capital, tl.r, tl.c) === want);
      if (blocked) raiseLandDispute(world, clan.id, blocked.ownerClanId!, { r: blocked.r, c: blocked.c }, 'blueprint', rng);
    }
  }
  // Expansion scanner: idle timber and grain plus a vacant town site of a vanished clan nearby, with the clan at
  // peace and not spread too thin (one town per twenty folk), sends settlers to take the old site
  const towns = Object.values(world.settlements).filter((s) => s.clanId === clan.id).length;
  if (pop >= 14 && towns < 1 + Math.floor(pop / 20) && clan.stockpile.wood >= 60 && hasFoodSurplus(clan, pop) &&
      !hasTenseNeighbor) {
    const site = vacantTownSites(world)
      .map((s) => ({ s, d: Math.hypot(s.centerR - capital.centerR, s.centerC - capital.centerC) }))
      .filter(({ d }) => d <= 20)
      .sort((x, y) => x.d - y.d || x.s.id.localeCompare(y.s.id))[0]?.s;
    if (site) {
      const spot = world.grid.flat()
        .filter((tl) => Math.hypot(tl.r - site.centerR, tl.c - site.centerC) <= 2.5 && !tl.building && !tl.ownerClanId &&
          landClaimableBy(tl, clan.id) && TERRAIN_INFO[tl.terrain].passable && TERRAIN_INFO[tl.terrain].buildable &&
          tl.r >= 2 && tl.c >= 2 && tl.r < world.gridSize - 2 && tl.c < world.gridSize - 2 && spacedFromTowns(world, tl.r, tl.c))
        .sort((x, y) => Math.hypot(x.r - site.centerR, x.c - site.centerC) - Math.hypot(y.r - site.centerR, y.c - site.centerC))[0];
      if (spot && tryFoundOutpost(world, clan, capital, rng, { r: spot.r, c: spot.c })) {
        site.resettledBy = clan.id;
      }
    }
  }
}

function findBuildSpot(
  world: WorldState,
  settlement: Settlement,
  type: BuildingType,
  clanId: string,
  rng: SeededRNG,
  preferBorder = false
): { r: number; c: number } | null {
  const rivalCenters = Object.values(world.settlements)
    .filter((s) => s.clanId !== clanId && world.clans[s.clanId]?.alive)
    .map((s) => ({ r: s.centerR, c: s.centerC }));

  const candidates: { r: number; c: number; score: number }[] = [];
  for (let dr = -TOWN_REACH; dr <= TOWN_REACH; dr++) {
    for (let dc = -TOWN_REACH; dc <= TOWN_REACH; dc++) {
      const r = settlement.centerR + dr;
      const c = settlement.centerC + dc;
      const res = canPlaceBuilding(world, r, c, type, clanId);
      if (!res.ok) continue;
      const tile = world.grid[r][c];
      let score = 10 - Math.hypot(dr, dc);
      // On a blueprint, each building goes to the slot reserved for its kind; streets open up plots first
      const zone = zoneAt(settlement, r, c);
      if (zone && zone === homeZone(type)) score += 6;
      if (type === 'road' && zone === 'R') {
        score += 10 + [[-1, 0], [1, 0], [0, -1], [0, 1]].filter(([a, b]) => {
          const z = zoneAt(settlement, r + a, c + b);
          return (z === 'H' || z === 'M') && !world.grid[r + a]?.[c + b]?.building;
        }).length * 2;
      }
      if (type === 'farm' && tile.terrain === 'grassland') score += 6;
      if (type === 'lumber_camp' && tile.terrain === 'forest') score += 6;
      if (type === 'mine' && (tile.terrain === 'mountains' || tile.resource === 'iron' || tile.resource === 'gold')) score += 8;
      if (type === 'docks' && tile.terrain === 'coast') score += 8;
      if (type === 'road' && tile.terrain === 'river') score += 9;
      if ((type === 'wall' || type === 'watchtower' || type === 'gatehouse') && rivalCenters.length > 0) {
        const minRivalD = Math.min(...rivalCenters.map((rc) => Math.hypot(rc.r - r, rc.c - c)));
        // Place walls/watchtowers along outer perimeter facing nearest rival
        const distFromHome = Math.hypot(dr, dc);
        if (distFromHome >= 1.8 && distFromHome <= 3.6) score += 8;
        score += Math.max(0, 12 - minRivalD);
      }
      if (BUILDINGS[type].housing > 0 && tile.terrain === 'grassland') score += 3;
      candidates.push({ r, c, score: score + rng.next() * 2 });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return { r: candidates[0].r, c: candidates[0].c };
}

function tryFoundOutpost(
  world: WorldState,
  clan: Clan,
  capital: Settlement,
  rng: SeededRNG,
  forced?: { r: number; c: number },
): boolean {
  let bestTile: { r: number; c: number } | null = forced ?? null;
  let bestScore = forced ? Infinity : -999;

  const seeksMountain = clan.stockpile.iron < 8 || clan.stockpile.stone < 16;
  for (let r = 2; r < world.gridSize - 2 && !forced; r++) {
    for (let c = 2; c < world.gridSize - 2; c++) {
      const tile = world.grid[r][c];
      if (tile.ownerClanId || tile.building || !TERRAIN_INFO[tile.terrain].passable) continue;
      const dist = Math.hypot(r - capital.centerR, c - capital.centerC);
      if (dist < MIN_TOWN_SPACING || dist > MAX_TOWN_SPACING || !spacedFromTowns(world, r, c)) continue;
      let nearMountainBonus = 0;
      if (seeksMountain) {
        for (let dr = -4; dr <= 4; dr++) {
          for (let dc = -4; dc <= 4; dc++) {
            if (world.grid[r + dr]?.[c + dc]?.terrain === 'mountains') {
              nearMountainBonus = 10;
            }
          }
        }
      }
      const score =
        (tile.terrain === clan.homeTerrain ? 8 : 0) +
        (tile.terrain === 'grassland' ? 5 : 0) +
        nearMountainBonus +
        (tile.resource ? 4 : 0) -
        dist * 0.4;
      if (score > bestScore) {
        bestScore = score;
        bestTile = { r, c };
      }
    }
  }

  if (!bestTile) return false;
  const usedNames = new Set(Object.values(world.settlements).map((s) => s.name));
  const sName = SETTLEMENT_NAMES.find((n) => !usedNames.has(n)) || `${clan.name}stead`;
  const sid = nextId(world, 'set');
  const outpost: Settlement = {
    id: sid,
    name: sName,
    clanId: clan.id,
    centerR: bestTile.r,
    centerC: bestTile.c,
    stage: 'Hamlet',
    foundedYear: world.year,
    foundedSeason: world.season,
    isCapital: false,
    blessedHarvestDays: 0,
    plagueDays: 0,
    recentWeddingDays: 0,
    lastUnderAttackDays: 0,
  };
  world.settlements[sid] = outpost;
  outpost.blueprint = chooseBlueprint(world, clan, bestTile.r, bestTile.c, rng);
  clan.stockpile.wood = Math.max(0, clan.stockpile.wood - 20);

  // Move 5 adults to outpost
  const movers = getClanPeople(world, clan.id)
    .filter((p) => p.age >= 16 && p.id !== clan.leaderId)
    .slice(0, 5);
  for (const m of movers) {
    m.settlementId = sid;
    m.homeTile = { r: bestTile.r, c: bestTile.c };
    m.workTile = { r: bestTile.r, c: bestTile.c };
    m.history.push(`Pioneered the new settlement of ${sName} (Y${world.year}).`);
  }

  // A new town is laid out like the capital: a seat on the centre, plaza and short avenues, a first cottage
  placeBuilding(world, bestTile.r, bestTile.c, 'longhouse', clan.id, { instant: true, free: true });
  for (const t of foundingStreets(world, outpost, 4)) placeBuilding(world, t.r, t.c, 'road', clan.id, { instant: true, free: true });
  updateTerritory(world);
  const plot = world.grid.flat()
    .filter((t) => ringOf(outpost, t.r, t.c) >= 1 && ringOf(outpost, t.r, t.c) <= 3)
    .sort((a, b) => ringOf(outpost, a.r, a.c) - ringOf(outpost, b.r, b.c))
    .find((t) => !!placeBuilding(world, t.r, t.c, 'house', clan.id, { instant: true, free: true }));
  if (plot) for (const m of movers) m.homeTile = { r: plot.r, c: plot.c };
  updateTerritory(world);

  addEvent(world, {
    category: 'clan',
    title: `${clan.name} founds ${sName}`,
    description: `Seeking room to grow, pioneers from ${capital.name} raised the hamlet of ${sName}.`,
    clanId: clan.id,
    r: bestTile.r,
    c: bestTile.c,
  });
  return true;
}
