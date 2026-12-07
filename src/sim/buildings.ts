import { relationKey } from './diplomacy';
import { landClaimableBy } from './lifecycle';
import { eraOf, eraProblem, maxWallTier, updateClanEras } from './eras';
import { inRingedWallLine, ringedTownAt, RING_CLEARABLE, zoningProblem } from './cityPlan';
import { extractionSiteProblem } from './terrainRules';
import { blocksTileEditing, findGridPath, NEIGHBOURS, tileMoveCost } from './pathfinding';
import { BUILDINGS, HOUSE_TIERS, ROAD_COSTS, ROAD_ERA, STAGE_ORDER, TERRAIN_INFO, WALL_TIERS } from './constants';
import { addEvent, countClanHousing, getClanPeople, getSettlementPeople, nextId } from './people';
import { clearForBuilding } from './forest';
import { dockSiteOk } from './water';
import {
  BuildingInstance,
  RoadTier,
  BuildingType,
  Clan,
  Settlement,
  SettlementStage,
  WorldState,
} from './types';

function canPay(clan: Clan, cost: Partial<Record<keyof Clan['stockpile'], number>>, spare = 0): boolean {
  return Object.entries(cost).every(([res, amt]) => (clan.stockpile[res as keyof Clan['stockpile']] || 0) >= (amt || 0) + spare);
}

/** The best road tier the clan's era and stores allow right now, or null when it cannot afford even a dirt path. */
export function resolveRoadTierForClan(clan: Clan): RoadTier | null {
  for (const tier of ['concrete', 'cobble', 'dirt'] as const) {
    if (eraOf(clan) >= ROAD_ERA[tier] && canPay(clan, ROAD_COSTS[tier])) return tier;
  }
  return null;
}

export function canAffordBuilding(clan: Clan, type: BuildingType): boolean {
  if (type === 'road') {
    return resolveRoadTierForClan(clan) !== null;
  }
  const spec = BUILDINGS[type];
  for (const [res, amt] of Object.entries(spec.cost)) {
    const key = res as keyof typeof clan.stockpile;
    if ((clan.stockpile[key] || 0) < (amt || 0)) {
      return false;
    }
  }
  return true;
}

export function spendBuildingCost(clan: Clan, type: BuildingType): RoadTier | undefined {
  if (type === 'road') {
    const tier = resolveRoadTierForClan(clan) ?? 'dirt';
    const cost = ROAD_COSTS[tier];
    for (const [res, amt] of Object.entries(cost)) {
      const key = res as keyof typeof clan.stockpile;
      clan.stockpile[key] = Math.max(0, (clan.stockpile[key] || 0) - (amt || 0));
    }
    return tier;
  }
  const spec = BUILDINGS[type];
  for (const [res, amt] of Object.entries(spec.cost)) {
    const key = res as keyof typeof clan.stockpile;
    clan.stockpile[key] = Math.max(0, (clan.stockpile[key] || 0) - (amt || 0));
  }
  return undefined;
}

export function canPlaceBuilding(
  world: WorldState,
  r: number,
  c: number,
  type: BuildingType,
  clanId: string,
  ignoreStageLock = false,
  trunk = false
): { ok: boolean; reason?: string } {
  const tile = world.grid[r]?.[c];
  if (!tile) return { ok: false, reason: 'Out of bounds' };
  const tInfo = TERRAIN_INFO[tile.terrain];
  if (!tInfo.buildable) return { ok: false, reason: `Cannot build on ${tInfo.label}` };
  if (world.fair && world.fair.r === r && world.fair.c === c) return { ok: false, reason: 'The fair ground belongs to every clan' };
  // A gatehouse may replace the town's own avenue road where it meets the wall ring
  const gateOnRoad = type === 'gatehouse' && tile.building?.type === 'road' && tile.building.clanId === clanId;
  // ...and a wall may take over the clan's own field, camp or tower left standing in a ringed town's wall line
  // (a cottage there too, when the clan has beds to spare for the family: they move to another home)
  const wallOverPlot = type === 'wall' && tile.building?.clanId === clanId && inRingedWallLine(world, tile) &&
    (RING_CLEARABLE.has(tile.building.type) || (tile.building.type === 'house' && tile.building.stage === 'complete' &&
      countClanHousing(world, clanId) - HOUSE_TIERS[tile.building.houseTier ?? 2].beds >= getClanPeople(world, clanId).length + 2));
  if (tile.building && !gateOnRoad && !wallOverPlot) return { ok: false, reason: 'Tile already occupied by a building' };

  // Open borders (a land pact or Blood Pact) let a clan carry its road across the other's land
  const passage = (type === 'road' || type === 'bridge') && !!tile.ownerClanId &&
    !!world.relations[relationKey(clanId, tile.ownerClanId)]?.openBorders;
  if (tile.ownerClanId && tile.ownerClanId !== clanId && !passage) return { ok: false, reason: 'Another clan owns this tile' };
  if (!landClaimableBy(tile, clanId)) return { ok: false, reason: 'This land was abandoned this season; only the heir may claim it yet' };
  if (tile.clearingTask) return { ok: false, reason: 'Land clearing is still underway' };
  if ((tile.terrain === 'river' && type !== 'bridge') ||
      (tile.terrain === 'mountains' && type !== 'mine' && type !== 'quarry')) {
    return { ok: false, reason: 'This building needs accessible land' };
  }
  if (type === 'quarry' || type === 'mine') {
    const problem = extractionSiteProblem(world, r, c);
    if (problem) return { ok: false, reason: problem };
  }
  if (type === 'docks' && !dockSiteOk(world, r, c)) {
    return { ok: false, reason: 'Docks need the coast, or land beside a river or lake' };
  }

  const spec = BUILDINGS[type];
  if (spec.allowedTerrains && !spec.allowedTerrains.includes(tile.terrain)) {
    return {
      ok: false,
      reason: `${spec.label} requires ${spec.allowedTerrains.join(' or ')}`,
    };
  }

  // Find nearest settlement of this clan
  const clanSettlements = Object.values(world.settlements).filter((s) => s.clanId === clanId);
  if (clanSettlements.length === 0) {
    return { ok: false, reason: 'Clan has no settlement' };
  }

  let nearest = clanSettlements[0];
  let bestDist = Infinity;
  for (const s of clanSettlements) {
    const d = Math.hypot(s.centerR - r, s.centerC - c);
    if (d < bestDist) {
      bestDist = d;
      nearest = s;
    }
  }
  // A wall or gate on a town's own wall line answers to that town, even where a hamlet sits nearer
  if (type === 'wall' || type === 'gatehouse') {
    const ringed = ringedTownAt(world, clanId, r, c, type === 'gatehouse');
    if (ringed) nearest = ringed;
  }

  if (!ignoreStageLock && STAGE_ORDER[nearest.stage] < STAGE_ORDER[spec.unlockStage]) {
    return {
      ok: false,
      reason: `Requires ${spec.unlockStage} stage (currently ${nearest.stage})`,
    };
  }

  const era = ignoreStageLock ? null : eraProblem(world.clans[clanId] ?? {}, type);
  if (era) return { ok: false, reason: era };

  // A trunk road between towns runs out past the town plan; it only has to join the way it came from
  const zoning = trunk && (type === 'road' || type === 'bridge') ? null : zoningProblem(world, r, c, type, clanId);
  if (zoning) return { ok: false, reason: zoning };

  return { ok: true };
}

export function placeBuilding(
  world: WorldState,
  r: number,
  c: number,
  type: BuildingType,
  clanId: string,
  opts?: { instant?: boolean; free?: boolean; roadTier?: RoadTier; trunk?: boolean }
): BuildingInstance | null {
  const tile = world.grid[r]?.[c];
  const clan = world.clans[clanId];
  if (!tile || !clan || !canPlaceBuilding(world, r, c, type, clanId, !!opts?.free, !!opts?.trunk).ok) return null;

  let roadTier: RoadTier | undefined = opts?.roadTier;
  if (!opts?.free) {
    if (!canAffordBuilding(clan, type)) return null;
    roadTier = spendBuildingCost(clan, type) ?? roadTier;
  } else if (type === 'road' && !roadTier) {
    roadTier = 'dirt';
  }
  // A new home goes up at the best tier the clan's era and stores allow
  let houseTier: 1 | 2 | 3 | 4 | undefined;
  if (type === 'house') {
    houseTier = 1;
    if (!opts?.free) {
      for (const tier of [4, 3, 2] as const) {
        if (canRaiseHouseTier(clan, tier)) { spendStock(clan, HOUSE_TIERS[tier].upgrade); houseTier = tier; break; }
      }
    }
  }

  const clanSettlements = Object.values(world.settlements).filter((s) => s.clanId === clanId);
  let nearest = clanSettlements[0];
  let bestDist = Infinity;
  for (const s of clanSettlements) {
    const d = Math.hypot(s.centerR - r, s.centerC - c);
    if (d < bestDist) {
      bestDist = d;
      nearest = s;
    }
  }
  if (!nearest) return null;

  const isInstant = !!opts?.instant;
  const spec = BUILDINGS[type];
  const defensive = type === 'wall' || type === 'gatehouse' || type === 'watchtower';
  const wallSpec = defensive ? WALL_TIERS[1] : null;
  const maxHp = wallSpec ? wallSpec.maxHp : 100 + spec.defense * 4;
  const building: BuildingInstance = {
    id: nextId(world, 'bld'),
    type,
    clanId,
    settlementId: nearest.id,
    r,
    c,
    progress: isInstant ? 100 : 5,
    stage: isInstant ? 'complete' : 'foundation',
    hp: maxHp,
    maxHp,
    wallTier: defensive ? 1 : undefined,
    roadTier: type === 'road' ? (roadTier ?? 'dirt') : undefined,
    houseTier,
    breached: false,
    builtYear: world.year,
    builtSeason: world.season,
  };

  tile.building = building;
  tile.clearingTask = null;
  if (type === 'quarry' || type === 'mine') {
    tile.carvedVariant = type;
  }
  // Cottages and huts clear stumps or trees into timber; other buildings just stop regrowth
  const timber = clearForBuilding(tile, type);
  if (timber) clan.stockpile.wood += timber;
  tile.ownerClanId = clanId;
  tile.settlementId = nearest.id;
  updateTerritory(world);
  return building;
}

function spendStock(clan: Clan, cost: Partial<Record<keyof Clan['stockpile'], number>>) {
  for (const [res, amt] of Object.entries(cost)) {
    const key = res as keyof Clan['stockpile'];
    clan.stockpile[key] = Math.max(0, (clan.stockpile[key] || 0) - (amt || 0));
  }
}

/** Whether the clan's era and stores allow a home of this tier. */
export function canRaiseHouseTier(clan: Clan, tier: 2 | 3 | 4): boolean {
  if (eraOf(clan) < HOUSE_TIERS[tier].era) return false;
  return Object.entries(HOUSE_TIERS[tier].upgrade).every(([res, amt]) =>
    (clan.stockpile[res as keyof Clan['stockpile']] || 0) >= (amt || 0) + 4);
}

/** Beds in a finished home (homes from before tiers count as townhouses). */
export function houseBeds(b: Pick<BuildingInstance, 'houseTier'>): number {
  return HOUSE_TIERS[b.houseTier ?? 2].beds;
}

/**
 * Overcrowded clans rebuild their homes: thatch huts become timber townhouses, townhouses become stone manors,
 * as far as the era and the timber and stone in store allow. Returns how many homes were rebuilt.
 */
export function upgradeCrowdedHomes(world: WorldState, clan: Clan, max = 1): number {
  let done = 0;
  for (const row of world.grid) for (const t of row) {
    if (done >= max) return done;
    const b = t.building;
    if (!b || b.clanId !== clan.id || b.type !== 'house' || b.stage !== 'complete' || b.breached) continue;
    // Huts and townhouses go straight to brick apartments in the High era; manors stay manors (same beds)
    const cur = b.houseTier ?? 2;
    const next = (cur < 3 && canRaiseHouseTier(clan, 4) ? 4 : cur + 1) as 2 | 3 | 4;
    if (cur >= 3 || !canRaiseHouseTier(clan, next)) continue;
    spendStock(clan, HOUSE_TIERS[next].upgrade);
    b.houseTier = next;
    done++;
    addEvent(world, {
      category: 'clan',
      title: `${clan.name} raises a ${HOUSE_TIERS[next].label.toLowerCase()}`,
      description: `Crowded homes in ${world.settlements[b.settlementId]?.name ?? 'the town'} were rebuilt as a ${HOUSE_TIERS[next].label.toLowerCase()} (${HOUSE_TIERS[next].beds} beds).`,
      clanId: clan.id,
      r: b.r,
      c: b.c,
    });
  }
  return done;
}

/**
 * Clans pave their own roads as their era and stores allow: dirt to cobblestone from the Town & Craft era,
 * cobblestone (or dirt) to concrete in the High era. The town cores go first. Returns how many tiles were paved.
 */
export function upgradeDirtRoadsToCobble(world: WorldState, clan: Clan, maxUpgrades = 2): number {
  const best = resolveRoadTierForClan(clan);
  if (!best || best === 'dirt') return 0;
  const rank: Record<RoadTier, number> = { dirt: 0, cobble: 1, concrete: 2 };
  const towns = Object.values(world.settlements).filter((s) => s.clanId === clan.id);
  const ringFrom = (r: number, c: number) => Math.min(...towns.map((s) => Math.max(Math.abs(s.centerR - r), Math.abs(s.centerC - c))));
  const roads = world.grid.flat()
    .filter((t) => t.building?.clanId === clan.id && t.building.type === 'road' && t.building.stage === 'complete' &&
      rank[t.building.roadTier ?? 'cobble'] < rank[best])
    .sort((a, b) => ringFrom(a.r, a.c) - ringFrom(b.r, b.c));
  let upgraded = 0;
  for (const t of roads) {
    if (upgraded >= maxUpgrades) break;
    const tier = resolveRoadTierForClan(clan);
    if (!tier || rank[tier] <= rank[t.building!.roadTier ?? 'cobble']) break;
    spendStock(clan, ROAD_COSTS[tier]);
    t.building!.roadTier = tier;
    upgraded++;
  }
  return upgraded;
}

export function canUpgradeWall(
  world: WorldState,
  r: number,
  c: number,
  free = false
): { ok: boolean; nextTier?: 2 | 3 | 4; reason?: string } {
  const tile = world.grid[r]?.[c];
  const b = tile?.building;
  if (!b || !['wall', 'gatehouse', 'watchtower'].includes(b.type)) return { ok: false, reason: 'No wall on this tile' };
  if (b.stage !== 'complete') return { ok: false, reason: 'Finish construction first' };
  const currTier = b.wallTier || 1;
  if (b.hp < b.maxHp || b.breached) return { ok: false, reason: 'Builders must finish repairs before upgrading' };
  if (currTier >= 4) return { ok: false, reason: 'Maximum fortification tier' };
  const owner = world.clans[b.clanId];
  if (owner && currTier >= maxWallTier(owner)) return { ok: false, reason: currTier >= 3 ? 'Concrete defences need the High & Arcane era' : 'Stone walls need a later era' };
  const nextTier = (currTier + 1) as 2 | 3 | 4;
  if (!free) {
    const clan = world.clans[b.clanId];
    if (!clan) return { ok: false, reason: 'Missing clan' };
    const cost = WALL_TIERS[nextTier].upgradeCost;
    for (const [res, amt] of Object.entries(cost)) {
      const k = res as keyof typeof clan.stockpile;
      if ((clan.stockpile[k] || 0) < (amt || 0)) {
        return { ok: false, reason: `Needs ${amt} ${res} to upgrade to ${WALL_TIERS[nextTier].name}` };
      }
    }
  }
  return { ok: true, nextTier };
}

export function upgradeWall(
  world: WorldState,
  r: number,
  c: number,
  free = false
): { ok: boolean; label?: string; reason?: string } {
  const tile = world.grid[r]?.[c];
  const b = tile?.building;
  if (!b || !['wall', 'gatehouse', 'watchtower'].includes(b.type)) return { ok: false, reason: 'No wall here' };
  const clan = world.clans[b.clanId];
  if (!clan) return { ok: false, reason: 'Clan not found' };

  const check = canUpgradeWall(world, r, c, free);
  if (!check.ok || !check.nextTier) return { ok: false, reason: check.reason };

  const nextSpec = WALL_TIERS[check.nextTier];
  if (!free) {
    for (const [res, amt] of Object.entries(nextSpec.upgradeCost)) {
      const k = res as keyof typeof clan.stockpile;
      clan.stockpile[k] = Math.max(0, (clan.stockpile[k] || 0) - (amt || 0));
    }
  }
  b.wallTier = check.nextTier;
  b.maxHp = nextSpec.maxHp;
  b.hp = nextSpec.maxHp;
  b.breached = false;
  const label = b.type === 'wall' ? nextSpec.name : `${['', 'Timber', 'Stone', 'Fortified', 'Concrete'][check.nextTier]} ${BUILDINGS[b.type].label}`;
  addEvent(world, {
    category: 'clan',
    title: `${clan.name} upgrades border ${label}`,
    description: `${clan.name} reinforced its border fortification into a ${label} at (${r}, ${c}).`,
    clanId: clan.id,
    r,
    c,
  });
  return { ok: true, label };
}

export function issueClearLandTask(
  world: WorldState,
  r: number,
  c: number,
  clanId?: string
): { ok: boolean; reason?: string } {
  const tile = world.grid[r]?.[c];
  if (!tile) return { ok: false, reason: 'Out of bounds' };
  if (tile.terrain !== 'forest' && tile.terrain !== 'marsh') {
    return { ok: false, reason: 'Only forest or marsh tiles can be cleared into farmland' };
  }
  if (tile.building) return { ok: false, reason: 'Remove or avoid existing building first' };
  if (tile.clearingTask) return { ok: false, reason: 'Land clearing already underway here' };

  let assignedClanId = clanId || tile.ownerClanId || undefined;
  if (!assignedClanId) {
    // Find nearest living settlement within 6 tiles
    let bestDist = 6.5;
    for (const s of Object.values(world.settlements)) {
      if (!world.clans[s.clanId]?.alive) continue;
      const d = Math.hypot(s.centerR - r, s.centerC - c);
      if (d < bestDist) {
        bestDist = d;
        assignedClanId = s.clanId;
      }
    }
  }

  const clan = assignedClanId ? world.clans[assignedClanId] : undefined;
  if (!clan?.alive || (tile.ownerClanId && tile.ownerClanId !== clan.id)) {
    return { ok: false, reason: 'Choose land near a living clan that can work it' };
  }
  const settlements = Object.values(world.settlements).filter(s => s.clanId === clan.id);
  const reachable = NEIGHBOURS.some(([dr, dc]) => {
    const site = world.grid[r + dr]?.[c + dc];
    return site && (!site.ownerClanId || site.ownerClanId === clan.id) &&
      Number.isFinite(tileMoveCost(world, site.r, site.c, { moverClanId: clan.id })) &&
      settlements.some(s => Math.hypot(s.centerR - r, s.centerC - c) <= 6.5 &&
        ((s.centerR === site.r && s.centerC === site.c) ||
          findGridPath(world, s.centerR, s.centerC, site.r, site.c, { moverClanId: clan.id }).length > 0));
  });
  if (!reachable) return { ok: false, reason: 'Workers need a reachable adjacent land tile' };
  if (tile.terrain === 'marsh') {
    if (clan.stockpile.wood < 8) return { ok: false, reason: 'Drainage requires 8 wood' };
    clan.stockpile.wood -= 8;
  }

  tile.clearingTask = {
    clanId: clan.id,
    progress: 0,
    targetTerrain: 'grassland',
  };
  return { ok: true };
}

export function updateSettlementStages(world: WorldState) {
  for (const s of Object.values(world.settlements)) {
    const clan = world.clans[s.clanId];
    if (!clan || !clan.alive) continue;

    const pop = getSettlementPeople(world, s.id).length;
    let bldCount = 0;
    for (let r = 0; r < world.gridSize; r++) {
      for (let c = 0; c < world.gridSize; c++) {
        const b = world.grid[r][c].building;
        if (b && b.settlementId === s.id && b.stage === 'complete') bldCount++;
      }
    }

    const prevStage = s.stage;
    let nextStage: SettlementStage = 'Hamlet';
    if (pop >= 40 && bldCount >= 12) nextStage = 'City';
    else if (pop >= 24 && bldCount >= 8) nextStage = 'Town';
    else if (pop >= 13 && bldCount >= 4) nextStage = 'Village';

    if (STAGE_ORDER[nextStage] > STAGE_ORDER[prevStage]) {
      s.stage = nextStage;
      addEvent(world, {
        category: 'clan',
        title: `${s.name} grows into a ${nextStage}`,
        description: `${clan.name}'s settlement of ${s.name} reached ${pop} citizens and unlocked ${nextStage} buildings.`,
        clanId: clan.id,
        r: s.centerR,
        c: s.centerC,
      });
    } else {
      s.stage = nextStage;
    }
  }
  updateClanEras(world);
}

export function updateTerritory(world: WorldState) {
  const settlements = Object.values(world.settlements).filter(
    (s) => world.clans[s.clanId]?.alive
  );

  // Reset non-building ownership
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const tile = world.grid[r][c];
      if (tile.building && world.clans[tile.building.clanId]?.alive) {
        tile.ownerClanId = tile.building.clanId;
        tile.settlementId = tile.building.settlementId;
      } else if (tile.claimSettlementId && world.clans[world.settlements[tile.claimSettlementId]?.clanId]?.alive) {
        tile.ownerClanId = world.settlements[tile.claimSettlementId].clanId;
        tile.settlementId = tile.claimSettlementId;
      } else {
        tile.ownerClanId = null;
        tile.settlementId = null;
      }
    }
  }

  const stageRadius: Record<SettlementStage, number> = {
    Hamlet: 2.3,
    Village: 3.1,
    Town: 3.9,
    City: 4.8,
  };

  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const tile = world.grid[r][c];
      if (tile.ownerClanId || tile.terrain === 'lake') continue;
      // The fair ground is common land
      if (world.fair && world.fair.r === r && world.fair.c === c) continue;
      // Land in its grace season after a clan died goes to no one but the heir
      if (tile.landState === 'abandoned') {
        const heir = tile.heirClanId ? world.clans[tile.heirClanId] : null;
        const seat = heir?.alive ? settlements.find((s) => s.clanId === heir.id) : undefined;
        if (seat) { tile.ownerClanId = heir!.id; tile.settlementId = seat.id; }
        continue;
      }

      let best: Settlement | null = null;
      let bestScore = Infinity;
      for (const s of settlements) {
        const d = Math.hypot(s.centerR - r, s.centerC - c);
        const rad = stageRadius[s.stage];
        if (d <= rad) {
          const score = d - STAGE_ORDER[s.stage] * 0.25;
          if (score < bestScore) {
            bestScore = score;
            best = s;
          }
        }
      }

      if (best) {
        tile.ownerClanId = best.clanId;
        tile.settlementId = best.id;
      }
    }
  }
  updateRealmShares(world);
}

export function hasTouchingBorder(world: WorldState, clanA: string, clanB: string): boolean {
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const owner = world.grid[r][c].ownerClanId;
      if (owner !== clanA) continue;
      for (const [dr, dc] of dirs) {
        const nr = r + dr;
        const nc = c + dc;
        if (world.grid[nr]?.[nc]?.ownerClanId === clanB) {
          return true;
        }
      }
    }
  }
  return false;
}

export function updateRealmShares(world: WorldState) {
  let total = 0;
  const counts: Record<string, number> = {};
  for (const row of world.grid) for (const tile of row) {
    const owner = tile.ownerClanId;
    if (!owner || !world.clans[owner]?.alive || tile.terrain === 'lake' || tile.terrain === 'river') continue;
    counts[owner] = (counts[owner] ?? 0) + 1;
    total++;
  }
  for (const clan of Object.values(world.clans)) {
    clan.realmShare = total ? (counts[clan.id] ?? 0) * 100 / total : 0;
  }
}

export function canCloseFortification(world: WorldState, building: BuildingInstance) {
  if (building.type !== 'wall' && building.type !== 'gatehouse') return true;
  // The clan's own folk (its builders above all) step aside to let the wall close; armies and strangers do not
  const here = (pos: { r: number; c: number }) => Math.round(pos.r) === building.r && Math.round(pos.c) === building.c;
  if (world.armies.some(here)) return false;
  return !Object.values(world.people).some((p) => p.alive && p.clanId !== building.clanId && here(p.pos));
}
