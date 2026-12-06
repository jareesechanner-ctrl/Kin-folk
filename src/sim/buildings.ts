import { BUILDINGS, STAGE_ORDER, TERRAIN_INFO, WALL_TIERS } from './constants';
import { addEvent, getSettlementPeople, nextId } from './people';
import {
  BuildingInstance,
  BuildingType,
  Clan,
  Settlement,
  SettlementStage,
  WorldState,
} from './types';

export function canAffordBuilding(clan: Clan, type: BuildingType): boolean {
  const spec = BUILDINGS[type];
  for (const [res, amt] of Object.entries(spec.cost)) {
    const key = res as keyof typeof clan.stockpile;
    if ((clan.stockpile[key] || 0) < (amt || 0)) {
      return false;
    }
  }
  return true;
}

export function spendBuildingCost(clan: Clan, type: BuildingType) {
  const spec = BUILDINGS[type];
  for (const [res, amt] of Object.entries(spec.cost)) {
    const key = res as keyof typeof clan.stockpile;
    clan.stockpile[key] = Math.max(0, (clan.stockpile[key] || 0) - (amt || 0));
  }
}

export function canPlaceBuilding(
  world: WorldState,
  r: number,
  c: number,
  type: BuildingType,
  clanId: string,
  ignoreStageLock = false
): { ok: boolean; reason?: string } {
  const tile = world.grid[r]?.[c];
  if (!tile) return { ok: false, reason: 'Out of bounds' };
  const tInfo = TERRAIN_INFO[tile.terrain];
  if (!tInfo.buildable) return { ok: false, reason: `Cannot build on ${tInfo.label}` };
  if (tile.building) return { ok: false, reason: 'Tile already occupied by a building' };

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

  if (!ignoreStageLock && STAGE_ORDER[nearest.stage] < STAGE_ORDER[spec.unlockStage]) {
    return {
      ok: false,
      reason: `Requires ${spec.unlockStage} stage (currently ${nearest.stage})`,
    };
  }

  if (bestDist > 5.5) {
    return { ok: false, reason: 'Too far from settlement center' };
  }

  return { ok: true };
}

export function placeBuilding(
  world: WorldState,
  r: number,
  c: number,
  type: BuildingType,
  clanId: string,
  opts?: { instant?: boolean; free?: boolean }
): BuildingInstance | null {
  const tile = world.grid[r]?.[c];
  const clan = world.clans[clanId];
  if (!tile || !clan || tile.building) return null;

  if (!opts?.free) {
    if (!canAffordBuilding(clan, type)) return null;
    spendBuildingCost(clan, type);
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
  const wallSpec = type === 'wall' ? WALL_TIERS[1] : null;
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
    wallTier: type === 'wall' ? 1 : undefined,
    breached: false,
    builtYear: world.year,
    builtSeason: world.season,
  };

  tile.building = building;
  tile.clearingTask = null;
  tile.ownerClanId = clanId;
  tile.settlementId = nearest.id;
  updateTerritory(world);
  return building;
}

export function canUpgradeWall(
  world: WorldState,
  r: number,
  c: number,
  free = false
): { ok: boolean; nextTier?: 2 | 3; reason?: string } {
  const tile = world.grid[r]?.[c];
  const b = tile?.building;
  if (!b || b.type !== 'wall') return { ok: false, reason: 'No wall on this tile' };
  if (b.stage !== 'complete') return { ok: false, reason: 'Finish building palisade first' };
  const currTier = b.wallTier || 1;
  if (b.breached) {
    return { ok: true, nextTier: currTier === 1 ? 2 : currTier === 2 ? 3 : undefined };
  }
  if (currTier >= 3) return { ok: false, reason: 'Gatehouse Keep is maximum fortification tier' };
  const nextTier = (currTier + 1) as 2 | 3;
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
  if (!b || b.type !== 'wall') return { ok: false, reason: 'No wall here' };
  const clan = world.clans[b.clanId];
  if (!clan) return { ok: false, reason: 'Clan not found' };

  if (b.breached && !free) {
    if (clan.stockpile.wood < 6) {
      return { ok: false, reason: 'Need 6 wood to repair breach' };
    }
    clan.stockpile.wood -= 6;
    b.breached = false;
    b.hp = b.maxHp;
    return { ok: true, label: 'Repaired breached wall' };
  }

  const check = canUpgradeWall(world, r, c, free);
  if (!check.ok || !check.nextTier) {
    if (b.breached) {
      b.breached = false;
      b.hp = b.maxHp;
      return { ok: true, label: 'Repaired breached wall' };
    }
    return { ok: false, reason: check.reason };
  }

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
  addEvent(world, {
    category: 'clan',
    title: `${clan.name} upgrades border ${nextSpec.name}`,
    description: `${clan.name} reinforced its border fortification into a ${nextSpec.name} at (${r}, ${c}).`,
    clanId: clan.id,
    r,
    c,
  });
  return { ok: true, label: nextSpec.name };
}

export function issueClearLandTask(
  world: WorldState,
  r: number,
  c: number,
  clanId?: string
): { ok: boolean; instant?: boolean; reason?: string } {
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

  if (!assignedClanId) {
    // Unclaimed wilderness: clear immediately for the Creator
    const oldTerrain = tile.terrain;
    tile.terrain = 'grassland';
    tile.elevation = TERRAIN_INFO.grassland.elevation;
    tile.visualTileId = TERRAIN_INFO.grassland.tileVariants[0];
    tile.resource = 'food';
    tile.resourceAmount = 70;
    addEvent(world, {
      category: 'creator',
      title: `Cleared ${oldTerrain} at (${r}, ${c})`,
      description: `Wild ${oldTerrain} was cleared into fertile grassland.`,
      r,
      c,
    });
    return { ok: true, instant: true };
  }

  tile.clearingTask = {
    clanId: assignedClanId,
    progress: 8,
    targetTerrain: 'grassland',
  };
  return { ok: true, instant: false };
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
