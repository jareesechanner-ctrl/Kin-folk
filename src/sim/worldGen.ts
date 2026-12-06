import { foundingStreets, MAX_TOWN_SPACING, MIN_TOWN_SPACING, ringOf } from './cityPlan';
import { openMountainPasses } from './terrainRules';
import { placeBuilding, updateSettlementStages, updateTerritory } from './buildings';
import { evaluateClanAi } from './clanAi';
import {
  CLAN_COLORS,
  CLAN_NAME_PREFIXES,
  CLAN_NAME_SUFFIXES,
  CLAN_VALUES,
  EMBLEMS,
  GOVERNMENTS,
  GRID_SIZE,
  SETTLEMENT_NAMES,
  TERRAIN_INFO,
  WAYS_OF_LIFE,
} from './constants';
import { addEvent, assignJobsAndWorkplaces, createPerson, nextId } from './people';
import { SeededRNG } from './rng';
import {
  Clan,
  ClanDraft,
  ResourceType,
  Settlement,
  TerrainType,
  TileData,
  WorldState,
} from './types';

function pickTerrainVisual(terrain: TerrainType, rng: SeededRNG): string {
  const variants = TERRAIN_INFO[terrain].tileVariants;
  return rng.pick(variants);
}

export function generateWorldGrid(seed: string): { grid: TileData[][]; rng: SeededRNG } {
  const rng = new SeededRNG(seed);
  const grid: TileData[][] = [];

  // Smooth value noise grid for organic terrain
  const noise: number[][] = [];
  for (let r = 0; r < GRID_SIZE; r++) {
    noise[r] = [];
    for (let c = 0; c < GRID_SIZE; c++) {
      const ridge =
        Math.sin(r * 0.32 + rng.next() * 0.25) * 0.4 +
        Math.cos(c * 0.29 + rng.next() * 0.25) * 0.4 +
        (rng.next() - 0.5) * 0.35;
      noise[r][c] = ridge;
    }
  }

  for (let r = 0; r < GRID_SIZE; r++) {
    const row: TileData[] = [];
    for (let c = 0; c < GRID_SIZE; c++) {
      let terrain: TerrainType = 'grassland';
      const coastDist = GRID_SIZE - 1 - Math.max(r * 0.7 + c * 0.35, c * 0.75 + r * 0.25);
      const nwDist = r + c;

      if (c >= GRID_SIZE - 3 || (r >= GRID_SIZE - 2 && c >= 6)) {
        terrain = 'coast';
      } else if (nwDist <= 5 || (r <= 4 && c <= 7 && noise[r][c] > 0.1)) {
        terrain = 'mountains';
      } else if (nwDist <= 9 || noise[r][c] > 0.36) {
        terrain = 'hills';
      } else if (noise[r][c] < -0.25 && r >= 8 && c >= 8) {
        terrain = 'marsh';
      } else if (noise[r][c] > 0.05 || (r >= 5 && r <= 14 && c >= 3 && c <= 9 && rng.chance(0.45))) {
        terrain = 'forest';
      } else if (coastDist < 2.2) {
        terrain = 'coast';
      } else {
        terrain = 'grassland';
      }

      const info = TERRAIN_INFO[terrain];
      let resource: ResourceType | null = null;
      let resourceAmount = 0;

      if (rng.chance(0.42)) {
        resource = rng.pick(info.defaultResources);
        resourceAmount = rng.int(45, 95);
      } else if (terrain === 'mountains' && rng.chance(0.28)) {
        resource = 'gold';
        resourceAmount = rng.int(50, 90);
      }

      row.push({
        r,
        c,
        terrain,
        elevation: info.elevation,
        visualTileId: pickTerrainVisual(terrain, rng),
        resource,
        resourceAmount,
        ownerClanId: null,
        settlementId: null,
        building: null,
        disasterEffect: null,
      });
    }
    grid.push(row);
  }

  // Carve a highland lake
  const lakeR = rng.int(4, 7);
  const lakeC = rng.int(10, 14);
  for (let dr = 0; dr <= 1; dr++) {
    for (let dc = 0; dc <= 1; dc++) {
      const t = grid[lakeR + dr]?.[lakeC + dc];
      if (t) {
        t.terrain = 'lake';
        t.elevation = 0;
        t.visualTileId = 'm36_highland_var2_larch_pool';
        t.resource = 'food';
        t.resourceAmount = 75;
      }
    }
  }

  // Carve a winding river from mountains/lake down toward the coast with 2-3 strategic stone fords
  let rr = lakeR + 1;
  let rc = lakeC;
  const riverCells: TileData[] = [];
  while (rr < GRID_SIZE - 1 && rc < GRID_SIZE - 1) {
    const t = grid[rr]?.[rc];
    if (t && t.terrain !== 'lake') {
      t.terrain = 'river';
      t.elevation = 0;
      t.visualTileId = 'd11_canal_straight';
      t.resource = rng.chance(0.6) ? 'food' : 'clay';
      t.resourceAmount = 70;
      riverCells.push(t);
    }
    if (rng.chance(0.55)) rr++;
    else rc++;
  }
  // Place 2 guaranteed stone fords/crossings so the river creates tactical chokepoints without permanently marooning clans
  if (riverCells.length >= 3) {
    const f1 = riverCells[Math.floor(riverCells.length * 0.33)];
    const f2 = riverCells[Math.floor(riverCells.length * 0.72)];
    if (f1) f1.visualTileId = 'c07_river_ford_stone';
    if (f2) f2.visualTileId = 'c07_river_ford_stone';
  }

  // Guarantee a couple of visible gold and iron veins
  for (let k = 0; k < 4; k++) {
    const mr = rng.int(1, 6);
    const mc = rng.int(1, 8);
    const t = grid[mr]?.[mc];
    if (t && (t.terrain === 'mountains' || t.terrain === 'hills')) {
      t.resource = k < 2 ? 'gold' : 'iron';
      t.resourceAmount = 90;
    }
  }

  // Open a couple of mountain passes. Picked from the seed without drawing on rng, so the rest of the
  // world (and every seeded test) is unchanged.
  let draw = 0;
  openMountainPasses(grid, (n) => {
    let h = 2166136261;
    for (const ch of `${seed}:pass:${draw++}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return (h >>> 0) % n;
  });

  return { grid, rng };
}

export function randomClanDraft(seedOrRng?: string | SeededRNG): ClanDraft {
  const rng =
    seedOrRng instanceof SeededRNG
      ? seedOrRng
      : new SeededRNG(seedOrRng || String(Date.now()));
  const name = `${rng.pick(CLAN_NAME_PREFIXES)}${rng.pick(CLAN_NAME_SUFFIXES)}`;
  const wayOfLife = rng.pick(WAYS_OF_LIFE);
  const terrains: TerrainType[] = ['grassland', 'forest', 'hills', 'mountains', 'coast', 'marsh'];

  return {
    name,
    color: rng.pick(CLAN_COLORS),
    emblem: rng.pick(EMBLEMS).id,
    startingSize: rng.int(10, 18),
    homeTerrain:
      wayOfLife === 'Miners' || wayOfLife === 'Smiths'
        ? 'hills'
        : wayOfLife === 'Seafarers'
          ? 'coast'
          : wayOfLife === 'Hunters'
            ? 'forest'
            : rng.pick(terrains),
    temperament: {
      aggression: rng.int(15, 88),
      ambition: rng.int(20, 88),
      loyalty: rng.int(25, 92),
      openness: rng.int(20, 90),
      piety: rng.int(15, 85),
      industry: rng.int(35, 92),
      cunning: rng.int(15, 85),
    },
    culture: {
      wayOfLife,
      government: rng.pick(GOVERNMENTS),
      values: rng.pick(CLAN_VALUES),
    },
  };
}

export function findBestHomeTile(
  world: WorldState,
  preferred: TerrainType
): { r: number; c: number } | null {
  const existing = Object.values(world.settlements);
  let best: { r: number; c: number } | null = null;
  let bestScore = -999;

  for (let r = 2; r < world.gridSize - 2; r++) {
    for (let c = 2; c < world.gridSize - 2; c++) {
      const tile = world.grid[r][c];
      if (!TERRAIN_INFO[tile.terrain].buildable || !TERRAIN_INFO[tile.terrain].passable || tile.building || tile.ownerClanId) continue;

      let passableNeighbors = 0;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
        const nt = world.grid[r + dr]?.[c + dc];
        if (nt && TERRAIN_INFO[nt.terrain].passable) passableNeighbors++;
      }
      if (passableNeighbors < 3) continue;

      let minDist = 99;
      for (const s of existing) {
        const d = Math.hypot(s.centerR - r, s.centerC - c);
        if (d < minDist) minDist = d;
      }
      if (minDist < MIN_TOWN_SPACING) continue;

      let score = tile.terrain === preferred ? 20 : 0;
      if (tile.terrain === 'grassland') score += 8;
      if (tile.resource) score += 5;
      if (existing.length > 0 && minDist <= MAX_TOWN_SPACING) score += 6;
      if (score > bestScore) {
        bestScore = score;
        best = { r, c };
      }
    }
  }
  return best;
}

export function foundClanAt(
  world: WorldState,
  draft: ClanDraft,
  r: number,
  c: number,
  rng: SeededRNG
): Clan | null {
  const tile = world.grid[r]?.[c];
  if (!tile || !TERRAIN_INFO[tile.terrain].passable || tile.building || tile.ownerClanId) return null;

  const clanId = nextId(world, 'clan');
  const setId = nextId(world, 'set');
  const usedNames = new Set(Object.values(world.settlements).map((s) => s.name));
  const settlementName =
    SETTLEMENT_NAMES.find((n) => !usedNames.has(n)) || `${draft.name} Haven`;

  const clan: Clan = {
    id: clanId,
    name: draft.name.trim() || 'Unnamed Clan',
    color: draft.color,
    emblem: draft.emblem,
    homeTerrain: draft.homeTerrain,
    temperament: { ...draft.temperament },
    culture: { ...draft.culture },
    selfBuild: true,
    leaderId: null,
    stockpile: {
      food: draft.startingSize * 12 + 45,
      wood: 70,
      stone: 35,
      iron: 12,
      clay: 18,
      herbs: 10,
      gold: 30,
    },
    reputation: 10,
    moraleBonus: 0,
    moraleBonusDays: 0,
    thinking: [],
    foundedYear: world.year,
    alive: true,
    popHistory: [{ year: world.year, pop: draft.startingSize }],
    yearlyFoodProduced: 0,
    yearlyStats: [],
    weaponTier: 0,
    weaponProgress: 0,
    dynasty: [],
    warsFought: 0,
    warsWon: 0,
  };

  const settlement: Settlement = {
    id: setId,
    name: settlementName,
    clanId,
    centerR: r,
    centerC: c,
    stage: 'Hamlet',
    foundedYear: world.year,
    foundedSeason: world.season,
    isCapital: true,
    blessedHarvestDays: 0,
    plagueDays: 0,
    recentWeddingDays: 0,
    lastUnderAttackDays: 0,
  };

  world.clans[clanId] = clan;
  world.settlements[setId] = settlement;

  // Lay the town out: clan seat on the centre, a paved plaza round it and the two main avenues
  placeBuilding(world, r, c, 'longhouse', clanId, { instant: true, free: true });
  const streets = foundingStreets(world, settlement);
  for (const t of streets) placeBuilding(world, t.r, t.c, 'road', clanId, { instant: true, free: true });

  // First cottage on the inner ring fronting an avenue; first food or timber site out in the fields
  const byDistance = (a: { r: number; c: number }, b: { r: number; c: number }) =>
    Math.hypot(a.r - r, a.c - c) - Math.hypot(b.r - r, b.c - c);
  const land = world.grid.flat().filter((t) => !t.building && ringOf(settlement, t.r, t.c) <= 7).sort(byDistance);
  land.find((t) => ringOf(settlement, t.r, t.c) >= 2 && !!placeBuilding(world, t.r, t.c, 'house', clanId, { instant: true, free: true }));
  // Food first: a farm if there is fertile ground in reach, else docks, else a lumber camp
  for (const type of ['farm', 'docks', 'lumber_camp'] as const) {
    if (land.some((t) => ringOf(settlement, t.r, t.c) >= 5 &&
      !!placeBuilding(world, t.r, t.c, type, clanId, { instant: true, free: true }))) break;
  }

  // Create starting people with realistic ages & pairs
  const founders = [];
  for (let i = 0; i < draft.startingSize; i++) {
    const age =
      i === 0
        ? rng.int(28, 44)
        : i < Math.floor(draft.startingSize * 0.72)
          ? rng.int(18, 42)
          : i < Math.floor(draft.startingSize * 0.88)
            ? rng.int(4, 15)
            : rng.int(58, 67);
    const p = createPerson(
      world,
      {
        clan,
        settlement,
        age,
        gender: i % 2 === 0 ? 'F' : 'M',
        isNotable: i === 0,
        notableTitle: i === 0 ? 'Founder' : undefined,
        history: [`Co-founded ${clan.name} at ${settlementName} (Y${world.year}).`],
      },
      rng
    );
    founders.push(p);
  }

  // Pair up a couple of founding families
  const adultF = founders.filter((p) => p.age >= 18 && p.age <= 45 && p.gender === 'F');
  const adultM = founders.filter((p) => p.age >= 18 && p.age <= 45 && p.gender === 'M');
  const children = founders.filter((p) => p.age < 16);
  const pairCount = Math.min(adultF.length, adultM.length, 3);
  for (let i = 0; i < pairCount; i++) {
    adultF[i].partnerId = adultM[i].id;
    adultM[i].partnerId = adultF[i].id;
    if (children[i]) {
      children[i].parents = [adultF[i].id, adultM[i].id];
      adultF[i].childrenIds.push(children[i].id);
      adultM[i].childrenIds.push(children[i].id);
    }
  }

  clan.leaderId = founders[0].id;
  founders[0].job = 'chief';
  clan.dynasty.push({
    personId: founders[0].id,
    name: founders[0].name,
    startYear: world.year,
    title: 'Founder',
  });

  assignJobsAndWorkplaces(world, clan, rng);
  updateSettlementStages(world);
  updateTerritory(world);
  evaluateClanAi(world, clan, rng);

  addEvent(world, {
    category: 'clan',
    title: `${clan.name} founded at ${settlementName}`,
    description: `${founders.length} souls under ${founders[0].name} lit the first hearth of ${settlementName}.`,
    clanId,
    r,
    c,
  });

  world.chronicle.unshift({
    id: nextId(world, 'chr'),
    year: world.year,
    season: world.season,
    title: `Founding of ${clan.name}`,
    text: `In ${world.season} of Year ${world.year}, ${founders[0].name} led ${founders.length} kin to ${settlementName}, raising the banner of ${clan.name}.`,
    facts: [
      `${clan.name} settled at ${settlementName}.`,
      `Culture: ${clan.culture.wayOfLife}, ${clan.culture.government}, valuing ${clan.culture.values}.`,
    ],
    clanIds: [clanId],
    type: 'founding',
  });

  return clan;
}

export function createInitialWorld(seed = 'eldervale-77'): WorldState {
  const { grid, rng } = generateWorldGrid(seed);

  const world: WorldState = {
    seed,
    rngState: rng.state,
    gridSize: GRID_SIZE,
    year: 1,
    season: 'Spring',
    day: 1,
    totalDays: 1,
    divineFavour: 100,
    grid,
    clans: {},
    settlements: {},
    people: {},
    relations: {},
    armies: [],
    battleReports: [],
    events: [],
    chronicle: [],
    realmUnified: null,
    lastCompletedBattleId: null,
    nextIdCounter: 1,
  };

  // Seed 3 distinct starter clans so the realm is alive from Day 1
  const starterDrafts: ClanDraft[] = [
    {
      name: 'Sunmeadow',
      color: '#059669',
      emblem: 'wheat',
      startingSize: 15,
      homeTerrain: 'grassland',
      temperament: {
        aggression: 24,
        ambition: 58,
        loyalty: 76,
        openness: 82,
        piety: 55,
        industry: 74,
        cunning: 25,
      },
      culture: {
        wayOfLife: 'Farmers',
        government: 'Elected head',
        values: 'Family',
      },
    },
    {
      name: 'Ironpeak',
      color: '#dc2626',
      emblem: 'hammer',
      startingSize: 14,
      homeTerrain: 'hills',
      temperament: {
        aggression: 72,
        ambition: 78,
        loyalty: 68,
        openness: 32,
        piety: 42,
        industry: 84,
        cunning: 52,
      },
      culture: {
        wayOfLife: 'Miners',
        government: 'Warlord',
        values: 'Honour',
      },
    },
    {
      name: 'Saltwind',
      color: '#2563eb',
      emblem: 'anchor',
      startingSize: 13,
      homeTerrain: 'coast',
      temperament: {
        aggression: 46,
        ambition: 66,
        loyalty: 58,
        openness: 76,
        piety: 38,
        industry: 68,
        cunning: 68,
      },
      culture: {
        wayOfLife: 'Seafarers',
        government: 'Hereditary chief',
        values: 'Wealth',
      },
    },
  ];

  for (const draft of starterDrafts) {
    const spot = findBestHomeTile(world, draft.homeTerrain);
    if (spot) {
      foundClanAt(world, draft, spot.r, spot.c, rng);
    }
  }

  world.rngState = rng.state;
  return world;
}
