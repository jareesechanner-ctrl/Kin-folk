import { BASE_MAP_FALLBACK_SPACING, foundingStreets, MAX_TOWN_SPACING, MIN_TOWN_SPACING, ringOf } from './cityPlan';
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
import { adjustRelationReason, getRelation } from './diplomacy';
import { syncEcologyEntities } from './ecology';
import { addEvent, assignJobsAndWorkplaces, createPerson, nextId } from './people';
import { SeededRNG } from './rng';
import { pickStorySeedForRng, storySeedById, storyStarterDrafts } from './storySeeds';
import { openMountainPasses } from './terrainRules';
import { chooseBlueprint, TEMPLATES, type TemplateId } from './townBlueprints';
import { BaseMapSpec, baseMapForStory, blueprintCell, isChannel, oreLodes, toGrid } from './baseMaps';
import {
  Clan,
  ClanDraft,
  ResourceType,
  Settlement,
  StorySeedId,
  StorySeedSpec,
  TerrainType,
  TileData,
  WorldState,
} from './types';

function pickTerrainVisual(terrain: TerrainType, rng: SeededRNG): string {
  const variants = TERRAIN_INFO[terrain].tileVariants;
  return rng.pick(variants);
}

function stampMountainMassif(
  grid: TileData[][],
  topR: number,
  leftC: number,
  span: 2 | 3,
  groupId: string,
  story: StorySeedSpec,
  rng: SeededRNG
) {
  const anchorR = topR + span - 1;
  const anchorC = leftC + span - 1;

  // Ring of rocky hills around the massif skirt
  for (let r = Math.max(0, topR - 1); r <= Math.min(GRID_SIZE - 1, topR + span); r++) {
    for (let c = Math.max(0, leftC - 1); c <= Math.min(GRID_SIZE - 1, leftC + span); c++) {
      const tile = grid[r][c];
      if (!tile || tile.terrain === 'coast' || tile.terrain === 'lake' || tile.terrain === 'river') continue;
      const inside = r >= topR && r < topR + span && c >= leftC && c < leftC + span;
      if (inside) {
        tile.terrain = 'mountains';
        tile.elevation = TERRAIN_INFO.mountains.elevation;
        tile.visualTileId = pickTerrainVisual('mountains', rng);
        tile.massifGroupId = groupId;
        tile.massifSpan = span;
        tile.massifOrigin = r === anchorR && c === anchorC;
        const veinRoll = rng.next();
        if (story.id === 'high_crag_gold' && veinRoll < 0.45) {
          tile.resource = 'gold';
          tile.resourceAmount = rng.int(75, 100);
        } else if (veinRoll < 0.48) {
          tile.resource = 'iron';
          tile.resourceAmount = rng.int(70, 98);
        } else if (veinRoll < 0.85) {
          tile.resource = 'stone';
          tile.resourceAmount = rng.int(75, 100);
        } else {
          tile.resource = 'gold';
          tile.resourceAmount = rng.int(65, 95);
        }
      } else if (tile.terrain !== 'mountains') {
        tile.terrain = 'hills';
        tile.elevation = TERRAIN_INFO.hills.elevation;
        tile.visualTileId = pickTerrainVisual('hills', rng);
        if (rng.chance(0.5)) {
          tile.resource = story.id === 'iron_valley' ? 'stone' : rng.chance(0.6) ? 'stone' : 'clay';
          tile.resourceAmount = rng.int(50, 85);
        }
      }
    }
  }
}

export function generateWorldGrid(
  seed: string,
  story?: StorySeedSpec
): { grid: TileData[][]; rng: SeededRNG; story: StorySeedSpec } {
  const rng = new SeededRNG(seed);
  const chosenStory = story ?? pickStorySeedForRng(rng);
  const baseMap = baseMapForStory(chosenStory.id);
  if (baseMap) return { grid: generateBaseMapGrid(baseMap, chosenStory, rng, seed), rng, story: chosenStory };
  const grid: TileData[][] = [];

  // Smooth value noise grid for organic terrain (zero scattered 1-tile mountains)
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

      if (c >= GRID_SIZE - 3 || (r >= GRID_SIZE - 2 && c >= 6)) {
        terrain = 'coast';
      } else if (noise[r][c] > 0.34) {
        terrain = 'hills';
      } else if (noise[r][c] < -0.25 && r >= 8 && c >= 8) {
        terrain = 'marsh';
      } else if (
        noise[r][c] > 0.12 ||
        (r >= 5 && r <= 15 && c >= 3 && c <= 11 && rng.chance(chosenStory.forestDensity))
      ) {
        terrain = 'forest';
      } else if (coastDist < 2.2) {
        terrain = 'coast';
      } else {
        terrain = 'grassland';
      }

      const info = TERRAIN_INFO[terrain];
      let resource: ResourceType | null = null;
      let resourceAmount = 0;

      if (rng.chance(0.4)) {
        const pool =
          chosenStory.id === 'iron_valley'
            ? info.defaultResources.filter((res) => res !== 'iron' && res !== 'gold')
            : info.defaultResources;
        if (pool.length > 0) {
          resource = rng.pick(pool);
          resourceAmount = rng.int(45, 92);
        }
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

  // Stamp 1-2 grand towering multi-tile mountain massifs (2x2 or 3x3)
  const primarySpan = chosenStory.massifSpan;
  const primaryTopR = rng.int(1, 3);
  const primaryLeftC = rng.int(1, 4);
  stampMountainMassif(grid, primaryTopR, primaryLeftC, primarySpan, 'massif_1', chosenStory, rng);

  if (chosenStory.massifCount === 2) {
    const secTopR = rng.int(11, 13);
    const secLeftC = rng.int(3, 6);
    stampMountainMassif(grid, secTopR, secLeftC, 2, 'massif_2', chosenStory, rng);
  }

  // Carve a highland lake
  const lakeR = rng.int(4, 7);
  const lakeC = rng.int(10, 14);
  for (let dr = 0; dr <= 1; dr++) {
    for (let dc = 0; dc <= 1; dc++) {
      const t = grid[lakeR + dr]?.[lakeC + dc];
      if (t && t.terrain !== 'mountains') {
        t.terrain = 'lake';
        t.elevation = 0;
        t.visualTileId = 'm36_highland_var2_larch_pool';
        t.resource = 'food';
        t.resourceAmount = 75;
      }
    }
  }

  // Carve a winding river from lake down toward the coast with strategic stone fords
  let rr = lakeR + 1;
  let rc = lakeC;
  const riverCells: TileData[] = [];
  while (rr < GRID_SIZE - 1 && rc < GRID_SIZE - 1) {
    const t = grid[rr]?.[rc];
    if (t && t.terrain !== 'lake' && t.terrain !== 'mountains') {
      t.terrain = 'river';
      t.elevation = 0;
      t.visualTileId = 'd11_canal_straight';
      t.resource = rng.chance(0.55) ? 'food' : 'clay';
      t.resourceAmount = 75;
      riverCells.push(t);
    }
    if (chosenStory.riverWidthBonus && rr + 1 < GRID_SIZE - 2 && rng.chance(0.35)) {
      const side = grid[rr + 1]?.[rc];
      if (side && side.terrain !== 'lake' && side.terrain !== 'mountains' && side.terrain !== 'coast') {
        side.terrain = 'river';
        side.elevation = 0;
        side.visualTileId = 'd11_canal_straight';
        side.resource = 'clay';
        side.resourceAmount = 72;
        riverCells.push(side);
      }
    }
    if (rng.chance(0.55)) rr++;
    else rc++;
  }
  if (riverCells.length >= 3) {
    const f1 = riverCells[Math.floor(riverCells.length * 0.33)];
    const f2 = riverCells[Math.floor(riverCells.length * 0.72)];
    if (f1) f1.visualTileId = 'c07_river_ford_stone';
    if (f2) f2.visualTileId = 'c07_river_ford_stone';
  }

  // Guarantee accessible mountain edge faces with iron/gold veins
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      const t = grid[r][c];
      if (t.terrain === 'mountains' && !t.resource) {
        t.resource = (r + c) % 2 === 0 ? 'stone' : 'iron';
        t.resourceAmount = 85;
      }
    }
  }

  // Open mountain passes where eligible
  let draw = 0;
  openMountainPasses(grid, (n) => {
    let h = 2166136261;
    for (const ch of `${seed}:pass:${draw++}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return (h >>> 0) % n;
  });

  return { grid, rng, story: chosenStory };
}

/** Lay a story base map from its 16x16 atlas blueprint onto the world grid. */
export function generateBaseMapGrid(spec: BaseMapSpec, story: StorySeedSpec, rng: SeededRNG, seed: string): TileData[][] {
  const grid: TileData[][] = [];
  for (let r = 0; r < GRID_SIZE; r++) {
    const row: TileData[] = [];
    for (let c = 0; c < GRID_SIZE; c++) {
      const [x, y] = blueprintCell(r, c, GRID_SIZE);
      const code = spec.gen(x, y);
      let terrain: TerrainType = 'grassland';
      if (code === 'F') terrain = 'forest';
      else if (code === 'M') terrain = 'mountains';
      else if (code === 'W') terrain = spec.waterAs === 'river' || isChannel(spec, x, y) ? 'river' : 'lake';
      else if (code === 'R') {
        // A road across water is a stone ford
        const wet = [[-1, 0], [1, 0], [0, -1], [0, 1]].filter(([dx, dy]) => spec.gen(x + dx, y + dy) === 'W').length >= 2;
        terrain = wet ? 'river' : 'grassland';
      }
      const info = TERRAIN_INFO[terrain];
      let resource: ResourceType | null = null;
      let resourceAmount = 0;
      if (terrain === 'river' || terrain === 'lake') {
        resource = rng.chance(0.55) ? 'food' : 'clay';
        resourceAmount = 75;
      } else if (rng.chance(0.4) && info.defaultResources.length) {
        const pool = story.id === 'iron_valley'
          ? info.defaultResources.filter((res) => res !== 'iron' && res !== 'gold')
          : info.defaultResources;
        if (pool.length) {
          resource = rng.pick(pool);
          resourceAmount = rng.int(45, 92);
        }
      }
      const tile: TileData = {
        r, c, terrain, elevation: info.elevation, visualTileId: pickTerrainVisual(terrain, rng),
        resource, resourceAmount, ownerClanId: null, settlementId: null, building: null, disasterEffect: null,
      };
      if (terrain === 'lake') tile.visualTileId = 'm36_highland_var2_larch_pool';
      if (terrain === 'river') tile.visualTileId = code === 'R' ? 'c07_river_ford_stone' : 'd11_canal_straight';
      if (code === 'R' && terrain === 'grassland') tile.ancientRoad = spec.roadTier;
      if (code === 'X') tile.ruin = true;
      if (code === 'S') tile.snowbound = true;
      row.push(tile);
    }
    grid.push(row);
  }

  // Each ore lode becomes a towering massif, 3x3 for a great lode like the Iron Basin's Motherlode
  oreLodes(spec).forEach((lode, i) => {
    const span: 2 | 3 = lode.length >= 6 ? 3 : 2;
    const cx = lode.reduce((a, [x]) => a + x, 0) / lode.length;
    const cy = lode.reduce((a, [, y]) => a + y, 0) / lode.length;
    const mid = toGrid(cx, cy, GRID_SIZE);
    const topR = Math.max(1, Math.min(GRID_SIZE - 1 - span, Math.round(mid.r - (span - 1) / 2)));
    const leftC = Math.max(1, Math.min(GRID_SIZE - 1 - span, Math.round(mid.c - (span - 1) / 2)));
    stampMountainMassif(grid, topR, leftC, span, `massif_${i + 1}`, story, rng);
    if (spec.id === 'iron_basin' && span === 3) {
      // The Motherlode: iron and gold through the whole block
      for (let r = topR; r < topR + span; r++) {
        for (let c = leftC; c < leftC + span; c++) {
          grid[r][c].resource = (r + c) % 3 === 0 ? 'gold' : 'iron';
          grid[r][c].resourceAmount = 95;
        }
      }
    }
  });

  for (const t of grid.flat()) {
    if (t.terrain === 'mountains' && !t.resource) {
      t.resource = (t.r + t.c) % 2 === 0 ? 'stone' : 'iron';
      t.resourceAmount = 85;
    }
  }
  let draw = 0;
  openMountainPasses(grid, (n) => {
    let h = 2166136261;
    for (const ch of `${seed}:pass:${draw++}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return (h >>> 0) % n;
  });
  return grid;
}

/** The nearest open, buildable tile to a preset start, so a clan never lands on water or rock. */
function nearestBuildable(world: WorldState, r: number, c: number): { r: number; c: number } | null {
  let best: { r: number; c: number } | null = null, bestD = Infinity;
  for (const t of world.grid.flat()) {
    const info = TERRAIN_INFO[t.terrain];
    if (!info.buildable || !info.passable || t.ownerClanId || t.building || t.ruin || t.ancientRoad) continue;
    if (t.r < 2 || t.c < 2 || t.r > world.gridSize - 3 || t.c > world.gridSize - 3) continue;
    const d = Math.hypot(t.r - r, t.c - c) + (t.terrain === 'grassland' ? 0 : 0.6);
    if (d < bestD) { bestD = d; best = { r: t.r, c: t.c }; }
  }
  return best;
}

export function randomClanDraft(seedOrRng?: string | SeededRNG): ClanDraft {
  const rng =
    seedOrRng instanceof SeededRNG
      ? seedOrRng
      : new SeededRNG(seedOrRng || String(Date.now()));
  const name = `${rng.pick(CLAN_NAME_PREFIXES)}${rng.pick(CLAN_NAME_SUFFIXES)}`;
  const wayOfLife = rng.pick(WAYS_OF_LIFE);
  const terrains: TerrainType[] = ['grassland', 'forest', 'hills', 'coast', 'marsh'];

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
  preferred: TerrainType,
  minSpacing = MIN_TOWN_SPACING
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
      if (passableNeighbors < 4) continue;

      let minDist = 99;
      for (const s of existing) {
        const d = Math.hypot(s.centerR - r, s.centerC - c);
        if (d < minDist) minDist = d;
      }
      if (minDist < minSpacing) continue;

      let score = tile.terrain === preferred ? 20 : 0;
      if (tile.terrain === 'grassland') score += 8;
      if (tile.resource) score += 4;
      // Slight pull toward outer quadrants when existing towns exist so 3 clans fit comfortably at >=12 spacing
      if (existing.length > 0 && minDist >= MIN_TOWN_SPACING && minDist <= MAX_TOWN_SPACING) score += 8;
      if (score > bestScore) {
        bestScore = score;
        best = { r, c };
      }
    }
  }
  return best;
}

/** Ensures every newly founded town starts with a fair nearby woodland grove if none exists within 4 tiles. */
function ensureStarterGroveNear(world: WorldState, r: number, c: number, rng: SeededRNG) {
  let forestCount = 0;
  for (let dr = -4; dr <= 4; dr++) {
    for (let dc = -4; dc <= 4; dc++) {
      if (world.grid[r + dr]?.[c + dc]?.terrain === 'forest') forestCount++;
    }
  }
  if (forestCount >= 2) return;
  for (const [dr, dc] of [[2, -3], [-3, 2], [3, 2], [-2, -3]]) {
    const t = world.grid[r + dr]?.[c + dc];
    if (t && t.terrain === 'grassland' && !t.building) {
      t.terrain = 'forest';
      t.elevation = TERRAIN_INFO.forest.elevation;
      t.visualTileId = pickTerrainVisual('forest', rng);
      t.resource = 'wood';
      t.resourceAmount = 75;
      forestCount++;
      if (forestCount >= 2) break;
    }
  }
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

  const story = storySeedById(world.storySeed);
  const lowStoneStart = story.id === 'frontier_pioneers' || story.id === 'iron_valley';
  const richWinterStores = story.id === 'long_winter';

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
      food: draft.startingSize * (richWinterStores ? 16 : 12) + 45,
      wood: richWinterStores ? 90 : 68,
      stone: lowStoneStart ? 10 : 28,
      iron: story.id === 'iron_valley' ? 2 : 10,
      clay: story.id === 'floodplain_saga' ? 28 : 16,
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
  // The town's layout template, stamped round the Keep as reserved zones
  settlement.blueprint = chooseBlueprint(world, clan, r, c, rng);
  // A plan whose streets the ground cuts short (water, rock, a neighbour's land) is swapped for the plan and turn
  // that lays the most, so every town opens with its plaza and avenues
  if (foundingStreets(world, settlement).length < 6) {
    let best = { bp: settlement.blueprint, n: foundingStreets(world, settlement).length };
    for (const template of Object.keys(TEMPLATES) as TemplateId[]) {
      for (const rot of [0, 1, 2, 3] as const) {
        settlement.blueprint = { template, rot };
        const n = foundingStreets(world, settlement).length;
        if (n > best.n) best = { bp: { template, rot }, n };
      }
    }
    settlement.blueprint = best.bp;
  }

  ensureStarterGroveNear(world, r, c, rng);

  // Every clan starts in the Settlement era, so its first streets are packed dirt paths
  const startRoadTier = 'dirt' as const;

  placeBuilding(world, r, c, 'longhouse', clanId, { instant: true, free: true });
  const streets = foundingStreets(world, settlement);
  for (const t of streets) {
    placeBuilding(world, t.r, t.c, 'road', clanId, { instant: true, free: true, roadTier: startRoadTier });
  }
  updateTerritory(world);

  const byDistance = (a: { r: number; c: number }, b: { r: number; c: number }) =>
    Math.hypot(a.r - r, a.c - c) - Math.hypot(b.r - r, b.c - c);
  const land = world.grid.flat().filter((t) => !t.building && ringOf(settlement, t.r, t.c) <= 7).sort(byDistance);
  land.find((t) => ringOf(settlement, t.r, t.c) >= 2 && !!placeBuilding(world, t.r, t.c, 'house', clanId, { instant: true, free: true }));

  for (const type of ['farm', 'docks', 'lumber_camp'] as const) {
    if (
      land.some(
        (t) =>
          ringOf(settlement, t.r, t.c) >= 5 &&
          !!placeBuilding(world, t.r, t.c, type, clanId, { instant: true, free: true })
      )
    ) {
      break;
    }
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
  syncEcologyEntities(world, rng);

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

export function createInitialWorld(
  seed = 'eldervale-77',
  storySeedId?: StorySeedId
): WorldState {
  const storyOverride = storySeedId ? storySeedById(storySeedId) : undefined;
  const { grid, rng, story } = generateWorldGrid(seed, storyOverride);

  const world: WorldState = {
    seed,
    storySeed: story.id,
    rngState: rng.state,
    gridSize: GRID_SIZE,
    year: 1,
    season: story.startingSeason ?? 'Spring',
    day: 1,
    totalDays: 1,
    divineFavour: 100,
    grid,
    clans: {},
    settlements: {},
    people: {},
    relations: {},
    armies: [],
    creatures: [],
    caravans: [],
    battleReports: [],
    events: [],
    chronicle: [],
    realmUnified: null,
    lastCompletedBattleId: null,
    nextIdCounter: 1,
  };

  const starterDrafts = storyStarterDrafts(story.id);
  const createdClans: Clan[] = [];
  const baseMap = baseMapForStory(story.id);
  if (baseMap) world.baseMap = baseMap.id;
  for (const [i, draft] of starterDrafts.entries()) {
    const preset = baseMap?.clans[i];
    const spot = preset
      ? nearestBuildable(world, toGrid(preset[0], preset[1], GRID_SIZE).r, toGrid(preset[0], preset[1], GRID_SIZE).c)
      // A story clan the atlas map has no start for settles on the best open site left
      : findBestHomeTile(world, draft.homeTerrain) ?? (baseMap ? findBestHomeTile(world, draft.homeTerrain, BASE_MAP_FALLBACK_SPACING) : null);
    if (spot) {
      const created = foundClanAt(world, draft, spot.r, spot.c, rng);
      if (created) createdClans.push(created);
    }
  }

  // Apply story-seed diplomatic openings
  if (createdClans.length >= 2) {
    if (story.id === 'broken_oath') {
      const rel = getRelation(world, createdClans[0].id, createdClans[1].id);
      rel.state = 'rival';
      adjustRelationReason(rel, 'Old betrayal over the border oath', -55, true);
    } else if (story.id === 'red_ford_crowns') {
      const rel = getRelation(world, createdClans[0].id, createdClans[1].id);
      rel.state = 'tense';
      adjustRelationReason(rel, 'Rival claims on the Red Ford crossing', -30, true);
    } else if (story.id === 'scholars_awakening') {
      const rel = getRelation(world, createdClans[0].id, createdClans[1].id);
      rel.state = 'friendly';
      adjustRelationReason(rel, 'Shared exchange of scrolls and craft', 35, true);
    }
  }

  world.chronicle.unshift({
    id: nextId(world, 'chr'),
    year: world.year,
    season: world.season,
    title: `Chronicle Seed: ${story.title}`,
    text: story.summary,
    facts: [`Story Seed: ${story.title} (${story.subtitle}).`],
    clanIds: createdClans.map((c) => c.id),
    type: 'founding',
  });

  syncEcologyEntities(world, rng);
  world.rngState = rng.state;
  return world;
}
