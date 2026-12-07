import { clanDocks, dockSiteOk, fishingWaterBeside, HARBOUR_REACH, townHasWater } from './water';
import { hasFoodSurplus } from './growth';
import { FOLK_PER_TOWN, foundingStreets, HAMLET_REACH, HAMLET_SPACING, MAX_TOWNS, MIN_TOWN_SPACING, RINGED_TEMPLATES, ringOf, spacedFromTowns, TOWN_REACH, wallRingTiles } from './cityPlan';
import { findGridPath, NEIGHBOURS } from './pathfinding';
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
import { bedsShortFor, buildQueue, planClan } from './clanPlanner';
import { landClaimableBy, vacantTownSites } from './lifecycle';
import { BUILDINGS, SEASONS, SETTLEMENT_NAMES, STAGE_ORDER, TERRAIN_INFO } from './constants';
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
  const settlements = Object.values(world.settlements).filter((s) => s.clanId === clan.id);
  const capital = settlements.find((s) => s.isCapital) || settlements[0];
  if (!capital) return;

  const foodPerCap = clan.stockpile.food / Math.max(1, pop);
  const housing = countClanHousing(world, clan.id);
  const crowded = pop >= housing - 1;

  // Upper layer: the planner ranks the clan's goals by utility; the top three are what its folk see it thinking
  const { goals } = planClan(world, clan, capital);
  clan.thinking = goals.slice(0, 3).map((g) => g.thought);
  const goal = (id: string) => goals.find((g) => g.id === id);

  // Execute actions!
  if (clan.selfBuild) {
    executeSelfBuild(world, clan, capital, rng);
    upgradeDirtRoadsToCobble(world, clan, 2);
  }

  // Dispatch real trade caravans when a friendly/neutral partner exists and clan has surplus goods
  if (rng.chance(0.3 + t.openness / 250 + (goal('food')?.method === 'trade' ? 0.2 : 0))) {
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
  // A growing clan spreads out over the countryside: one town for every FOLK_PER_TOWN folk, a hamlet a year at most
  const needsIronOutpost = clan.stockpile.iron < 6 && t.ambition >= 55;
  const maxTowns = Math.min(MAX_TOWNS, 1 + Math.floor(pop / FOLK_PER_TOWN));
  const landHungry = crowded || pop >= FOLK_PER_TOWN * settlements.length || needsIronOutpost;
  if (landHungry && t.ambition >= 30 && settlements.length < maxTowns && pop >= 17 && clan.stockpile.wood >= 28 &&
      hasFoodSurplus(clan, pop) && (clan.lastHamletYear ?? -99) < world.year) {
    if (tryFoundOutpost(world, clan, capital, rng)) clan.lastHamletYear = world.year;
  }

  // Military launches (wars or raids)
  const atWarWith = Object.values(world.clans).filter((other) => {
    if (!other.alive || other.id === clan.id) return false;
    const rel = getRelation(world, clan.id, other.id);
    return rel.state === 'war' || rel.state === 'blood_feud';
  });

  // Clans do not march out once war has thinned their fighting-age adults below ten; they hold the walls instead
  const fighters = getClanPeople(world, clan.id).filter((p) => p.age >= 16 && p.age <= 55).length;
  // Few clans march in winter: only the fiercest take the field in the snow
  const campaignSeason = world.season !== 'Winter' || t.aggression >= 75;
  if (!campaignSeason) return;
  if (atWarWith.length > 0 && goal('war')?.method === 'press' && fighters >= 10 && rng.chance(0.55)) {
    const target = rng.pick(atWarWith);
    launchArmy(world, clan, target, 'battle', rng);
  } else if (goal('food')?.method === 'raid' && foodPerCap < 4 && fighters >= 10 && rng.chance(0.28)) {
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

  // Upper layer: the planner's goals, in utility order, give the build queue (homes, fields, era milestones,
  // industry, defences, civic works, streets); the demand layer below sells surplus and buys stone for it
  const { ctx, goals } = planClan(world, clan, capital);
  const milestone = ctx.milestone;
  const bedsShort = bedsShortFor(ctx);
  const desiredQueue: BuildingType[] = buildQueue(goals);
  // Idle surplus: timber and grain piled far past what the clan needs are sold at its market for gold (which
  // buys stone)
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
    }
  }
  // A clan with no rock of its own buys cut stone through its market, carted in from distant quarries
  if ((/stone walls|schoolhouse|scriptorium/.test(milestone) || bedsShort > 0) && clan.stockpile.stone < 24 && counts.market &&
      clan.stockpile.gold >= 40 && (clan.lastStoneBuyYear ?? -1) < world.year) {
    clan.lastStoneBuyYear = world.year;
    const load = Math.min(30, Math.floor((clan.stockpile.gold - 20) / 2));
    clan.stockpile.gold -= load * 2;
    clan.stockpile.stone += load;
    addEvent(world, {
      category: 'clan',
      title: `${clan.name} buys stone`,
      description: `Ox wagons bring ${load} cut stone to ${capital.name}'s market, paid for with ${load * 2} gold.`,
      clanId: clan.id, r: capital.centerR, c: capital.centerC,
    });
  }
  if (/stone walls/.test(milestone)) {
    const wallTiles = world.grid.flat().filter((tl) => tl.building?.clanId === clan.id &&
      (tl.building.type === 'wall' || tl.building.type === 'gatehouse') && tl.building.stage === 'complete');
    const target = wallTiles.find((tl) => canUpgradeWall(world, tl.r, tl.c, false).ok);
    if (target) {
      upgradeWall(world, target.r, target.c, false);
      return;
    }
  }

  // Homes, fields and work camps go up in each of the clan's towns in turn; halls, walls and works at the capital
  const ownTowns = Object.values(world.settlements).filter((s) => s.clanId === clan.id).sort((a, b) => a.id.localeCompare(b.id));
  const turn = ownTowns[(world.year * 4 + SEASONS.indexOf(world.season)) % Math.max(1, ownTowns.length)] ?? capital;
  for (const bType of desiredQueue) {
    if (!canAffordBuilding(clan, bType)) continue;
    const local = SPREAD_BUILDINGS.includes(bType) && turn.id !== capital.id
      ? findBuildSpot(world, turn, bType, clan.id, rng, hasTenseNeighbor) : null;
    const spot = local ?? findBuildSpot(world, capital, bType, clan.id, rng, hasTenseNeighbor);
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

/** Buildings every town of a clan needs, raised in its hamlets as well as at the capital. */
const SPREAD_BUILDINGS: BuildingType[] = ['house', 'farm', 'lumber_camp', 'mine', 'quarry', 'road', 'healer_hut', 'granary', 'docks'];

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
      // A landing where no dock of ours stands yet
      if (type === 'docks' && !clanDocks(world, clanId, true).some((d) => Math.hypot(d.r - r, d.c - c) <= HARBOUR_REACH + 1)) score += 8;
      if (type === 'road' && tile.terrain === 'river') score += 9;
      if ((type === 'wall' || type === 'watchtower' || type === 'gatehouse') && rivalCenters.length > 0) {
        const minRivalD = Math.min(...rivalCenters.map((rc) => Math.hypot(rc.r - r, rc.c - c)));
        // Place walls/watchtowers along outer perimeter facing nearest rival
        const distFromHome = Math.hypot(dr, dc);
        if (distFromHome >= 1.8 && distFromHome <= 3.6) score += 8;
        score += Math.max(0, 12 - minRivalD);
      }
      // A wall goes into a gap of the ring, next to wall already standing, so the ring closes
      if (type === 'wall' && settlement.blueprint && RINGED_TEMPLATES.has(settlement.blueprint.template) && zone === 'W') {
        score += 10 + NEIGHBOURS.filter(([a, b]) => ['wall', 'gatehouse'].includes(world.grid[r + a]?.[c + b]?.building?.type ?? '')).length * 4;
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
  const own = Object.values(world.settlements).filter((s) => s.clanId === clan.id);
  const rivals = Object.values(world.settlements).filter((s) => s.clanId !== clan.id && world.clans[s.clanId]?.alive);
  const sites: { r: number; c: number; score: number }[] = [];
  for (let r = 2; r < world.gridSize - 2 && !forced; r++) {
    for (let c = 2; c < world.gridSize - 2; c++) {
      const tile = world.grid[r][c];
      if ((tile.ownerClanId && tile.ownerClanId !== clan.id) || tile.building || !TERRAIN_INFO[tile.terrain].passable ||
          !TERRAIN_INFO[tile.terrain].buildable) continue;
      // Near enough to the clan's own towns to be supplied, far enough apart to farm, and well clear of rivals
      const dist = Math.min(...own.map((s) => Math.hypot(r - s.centerR, c - s.centerC)));
      if (dist > HAMLET_REACH || !spacedFromTowns(world, r, c, HAMLET_SPACING)) continue;
      if (rivals.some((s) => Math.hypot(r - s.centerR, c - s.centerC) < MIN_TOWN_SPACING * 0.75)) continue;
      // Open, unclaimed country round the site draws settlers out to the empty parts of the map
      // ...but not into the deep woods, where the wolves and bears den
      let open = 0, woods = 0;
      for (let dr = -3; dr <= 3; dr++) for (let dc = -3; dc <= 3; dc++) {
        const t2 = world.grid[r + dr]?.[c + dc];
        if (t2 && !t2.ownerClanId && TERRAIN_INFO[t2.terrain].passable) open++;
        if (t2?.terrain === 'forest' && Math.abs(dr) <= 2 && Math.abs(dc) <= 2) woods++;
      }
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
      // On the water a hamlet can fish as well as farm: settlers love a riverbank or lakeshore
      const waterside = townHasWater(world, { centerR: r, centerC: c }, 2) ? 10 + (clan.culture.wayOfLife === 'Seafarers' ? 6 : 0) : 0;
      const score =
        waterside +
        (tile.terrain === clan.homeTerrain ? 8 : 0) +
        (tile.terrain === 'grassland' ? 5 : 0) +
        nearMountainBonus +
        (tile.resource ? 4 : 0) +
        open * 0.35 -
        woods * 0.9 -
        dist * 0.4;
      sites.push({ r, c, score });
    }
  }
  // The best site the settlers can walk to from the capital (fording rivers if they must)
  sites.sort((a, b) => b.score - a.score || a.r - b.r || a.c - b.c);
  for (const s of sites.slice(0, 6)) {
    if (findGridPath(world, capital.centerR, capital.centerC, s.r, s.c, { moverClanId: clan.id, wade: true }, true).length > 0) {
      bestTile = { r: s.r, c: s.c };
      bestScore = s.score;
      break;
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
  // A fishing village: settlers on the water build their landing straight away and two of them take to the boats
  const landing = townHasWater(world, outpost, 2) ? world.grid.flat()
    .filter((t) => Math.hypot(t.r - outpost.centerR, t.c - outpost.centerC) <= HARBOUR_REACH && dockSiteOk(world, t.r, t.c))
    .sort((a, b) => Math.hypot(a.r - outpost.centerR, a.c - outpost.centerC) - Math.hypot(b.r - outpost.centerR, b.c - outpost.centerC))
    .find((t) => !!placeBuilding(world, t.r, t.c, 'docks', clan.id, { instant: true, free: true })) : undefined;
  const water = landing ? fishingWaterBeside(world, landing.r, landing.c) : null;
  if (water) for (const m of movers.slice(0, 2)) { m.job = 'fisher'; m.workTile = { r: water.r, c: water.c }; }
  updateTerritory(world);

  addEvent(world, {
    category: 'clan',
    title: water ? `${clan.name} founds the fishing village of ${sName}` : `${clan.name} founds ${sName}`,
    description: water
      ? `Pioneers from ${capital.name} raised ${sName} on the water's edge, with a landing for their boats and nets.`
      : `Seeking room to grow, pioneers from ${capital.name} raised the hamlet of ${sName}.`,
    clanId: clan.id,
    r: bestTile.r,
    c: bestTile.c,
  });
  return true;
}
