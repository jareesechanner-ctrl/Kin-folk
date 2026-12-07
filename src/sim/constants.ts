import {
  BuildingType,
  ClanValues,
  EmblemId,
  GovernmentType,
  PersonalTrait,
  PersonJob,
  ResourceStockpile,
  RoadTier,
  ResourceType,
  Season,
  SettlementStage,
  TerrainType,
  TimeSpeed,
  WayOfLife,
} from './types';

export const GRID_SIZE = 22;
export const DAYS_PER_SEASON = 30;
export const DAYS_PER_YEAR = DAYS_PER_SEASON * 4;

/** Game speeds, from a slow burn to a rush, as real time per in-game year. */
export const TIME_SPEEDS: Record<Exclude<TimeSpeed, 0>, { label: string; hint: string; msPerDay: number }> = {
  slow: { label: 'Slow Burn', hint: '1 year every 15 minutes', msPerDay: (15 * 60 * 1000) / DAYS_PER_YEAR },
  steady: { label: 'Steady', hint: '1 year every 2 minutes', msPerDay: (2 * 60 * 1000) / DAYS_PER_YEAR },
  brisk: { label: 'Brisk', hint: '1 year every 15 seconds', msPerDay: (15 * 1000) / DAYS_PER_YEAR },
  rush: { label: 'Rush', hint: '1 year every 1.5 seconds', msPerDay: 1500 / DAYS_PER_YEAR },
  watch: { label: 'Battle', hint: 'Following a battle', msPerDay: 650 },
};
export const PLAYER_SPEEDS = ['slow', 'steady', 'brisk', 'rush'] as const;

/** The browser can't redraw faster than this, so faster speeds step several days per tick. */
export const MIN_TICK_MS = 60;
/** Cap on catch-up after a slow frame or a backgrounded tab (a season at most). */
export const MAX_DAYS_PER_TICK = 30;
export function tickPlan(speed: Exclude<TimeSpeed, 0>): { intervalMs: number; daysPerTick: number } {
  const msPerDay = TIME_SPEEDS[speed].msPerDay;
  const intervalMs = Math.max(msPerDay, MIN_TICK_MS);
  return { intervalMs, daysPerTick: Math.max(1, Math.round(intervalMs / msPerDay)) };
}
export const MAX_CLANS = 6;
export const MAX_DIVINE_FAVOUR = 100;

export const WEAPON_TIERS = [
  { tier: 0, name: 'Stone & Ash Clubs', bonusPct: 0, summary: 'Basic wooden staves and flint-tipped spears.' },
  { tier: 1, name: 'Bronze & Iron Spears', bonusPct: 18, summary: 'Socketed iron spearheads and timber round shields.' },
  { tier: 2, name: 'Forged Steel Blades', bonusPct: 36, summary: 'Tempered steel longswords, kite shields, and war-axes.' },
  { tier: 3, name: 'Masterwork Mail & Longbows', bonusPct: 55, summary: 'Riveted chainmail, crested helms, and yew warbows.' },
];

export const WALL_TIERS: Record<
  1 | 2 | 3 | 4,
  {
    tier: 1 | 2 | 3 | 4;
    name: string;
    defenseBonus: number;
    maxHp: number;
    /** Divides ram and pick damage: how stubbornly a section holds under assault. */
    siegeHardness: number;
    /** How much harder ladders are against it; null means it cannot be scaled (razor wire, sheer concrete). */
    ladderDifficulty: number | null;
    /** Arrows and shot from the wall walk, per defender, per day of siege. */
    wallFire: number;
    upgradeCost: Partial<ResourceStockpile>;
    description: string;
  }
> = {
  1: {
    tier: 1,
    name: 'Timber Palisade',
    defenseBonus: 22,
    maxHp: 160,
    siegeHardness: 1,
    ladderDifficulty: 1,
    wallFire: 0.035,
    upgradeCost: {},
    description: 'Sharpened oak stakes that block all traffic until breached.',
  },
  2: {
    tier: 2,
    name: 'Stone Wall',
    defenseBonus: 38,
    maxHp: 280,
    siegeHardness: 1.5,
    ladderDifficulty: 1.6,
    wallFire: 0.045,
    upgradeCost: { stone: 18, wood: 6 },
    description: 'Mortared granite battlements resistant to raids and fire.',
  },
  3: {
    tier: 3,
    name: 'Fortified Wall',
    defenseBonus: 56,
    maxHp: 420,
    siegeHardness: 2.2,
    ladderDifficulty: 2.6,
    wallFire: 0.055,
    upgradeCost: { stone: 28, iron: 6, gold: 8 },
    description: 'Reinforced stone ramparts with towers and iron bracing.',
  },
  4: {
    tier: 4,
    name: 'Concrete Blast Wall',
    defenseBonus: 72,
    maxHp: 560,
    siegeHardness: 3.4,
    ladderDifficulty: null,
    wallFire: 0.07,
    upgradeCost: { stone: 30, iron: 10, gold: 10 },
    description: 'Poured concrete barriers behind sandbags and razor wire, with pillbox bunkers at the corners.',
  },
};

export const SEASONS: Season[] = ['Spring', 'Summer', 'Autumn', 'Winter'];

export const SEASON_EFFECTS: Record<
  Season,
  {
    foodYieldMult: number;
    buildSpeedMult: number;
    travelSpeedMult: number;
    moraleDelta: number;
    birthMult: number;
    illnessRisk: number;
    woodBurnPerPerson: number;
    summaryHint: string;
  }
> = {
  Spring: {
    foodYieldMult: 1.0,
    buildSpeedMult: 1.0,
    travelSpeedMult: 1.0,
    moraleDelta: 2,
    birthMult: 1.35,
    illnessRisk: 0.004,
    woodBurnPerPerson: 0.03,
    summaryHint: 'Fields thaw and new life stirs across the valleys.',
  },
  Summer: {
    foodYieldMult: 1.25,
    buildSpeedMult: 1.25,
    travelSpeedMult: 1.2,
    moraleDelta: 3,
    birthMult: 1.1,
    illnessRisk: 0.003,
    woodBurnPerPerson: 0.01,
    summaryHint: 'Long sun-drenched days speed harvests, trade, and marching.',
  },
  Autumn: {
    foodYieldMult: 1.5,
    buildSpeedMult: 1.0,
    travelSpeedMult: 1.0,
    moraleDelta: 1,
    birthMult: 0.9,
    illnessRisk: 0.006,
    woodBurnPerPerson: 0.05,
    summaryHint: 'Granaries fill in the golden harvest before the cold arrives.',
  },
  Winter: {
    foodYieldMult: 0.25,
    buildSpeedMult: 0.65,
    travelSpeedMult: 0.65,
    moraleDelta: -4,
    birthMult: 0.65,
    illnessRisk: 0.015,
    woodBurnPerPerson: 0.11,
    summaryHint: 'Biting frost slows travel, halts crops, and tests every hearth.',
  },
};

export const TERRAIN_INFO: Record<
  TerrainType,
  {
    label: string;
    elevation: number;
    passable: boolean;
    buildable: boolean;
    defenseBonus: number;
    tileVariants: string[];
    defaultResources: ResourceType[];
    description: string;
  }
> = {
  grassland: {
    label: 'Grassland',
    elevation: 1,
    passable: true,
    buildable: true,
    defenseBonus: 0,
    tileVariants: [
      'd12_meadow_wildflowers',
      's10_meadow_wildflowers_v1',
      's12_meadow_stepping_stones_v3',
      'd10_flower_orchard_hedge',
    ],
    defaultResources: ['food', 'herbs'],
    description: 'Fertile meadows suited for farms, pastures, and thriving settlements.',
  },
  forest: {
    label: 'Forest',
    elevation: 1,
    passable: true,
    buildable: true,
    defenseBonus: 12,
    tileVariants: [
      'd04_oak_tree_park',
      'd05_pine_grove',
      's21_forest_var1_hollow_oak',
      's22_forest_var2_silver_birch',
      's23_forest_var3_pine_cedar',
    ],
    defaultResources: ['wood', 'food', 'herbs'],
    description: 'Costs 2 movement, slows cavalry, conceals units at a distance, and yields timber.',
  },
  hills: {
    label: 'Hills',
    elevation: 2,
    passable: true,
    buildable: true,
    defenseBonus: 25,
    tileVariants: [
      's09_plateau_level1',
      's11_meadow_rock_outcrop_v2',
      's29_slope_var1_rockery',
      'm35_highland_var1_heather_cairn',
      's32_slope_var4_shepherd_pasture',
    ],
    defaultResources: ['stone', 'iron', 'clay', 'food'],
    description: 'Costs 3 movement. Defenders gain 25% strength and watchtowers gain +1 range.',
  },
  mountains: {
    label: 'Mountains',
    elevation: 3,
    passable: false,
    buildable: true,
    defenseBonus: 35,
    tileVariants: [
      'm37_highland_var3_edelweiss_crag',
      's33_slope_var5_snow_moraine',
      'm40_highland_var6_geologist_camp',
    ],
    defaultResources: ['iron', 'stone', 'gold'],
    description: 'Impassable. Adjacent workers can extract iron, stone, and gold.',
  },
  river: {
    label: 'River',
    elevation: 0,
    passable: false,
    buildable: true,
    defenseBonus: 12,
    tileVariants: ['d11_canal_straight', 'c07_river_ford_stone'],
    defaultResources: ['food', 'clay'],
    description: 'Deep water requires a bridge or a boat from docks. Fords cost 3. Attacking from a crossing costs 30% strength.',
  },
  lake: {
    label: 'Lake',
    elevation: 0,
    passable: false,
    buildable: false,
    defenseBonus: 0,
    tileVariants: ['m36_highland_var2_larch_pool', 'm14_frozen_tarn_lake'],
    defaultResources: ['food'],
    description: 'Impassable on foot. Traders can cross by boat between docks.',
  },
  coast: {
    label: 'Coast',
    elevation: 0,
    passable: true,
    buildable: true,
    defenseBonus: 5,
    tileVariants: [
      'm01_sandy_beach_s',
      'm02_sandy_beach_e',
      'm03_sandy_beach_w',
      'm23_beach_var1_driftwood',
      'm49_coast_var3_white_chalk_cliff',
    ],
    defaultResources: ['food', 'clay'],
    description: 'Tidal shores ideal for docks, fisheries, and maritime trade.',
  },
  marsh: {
    label: 'Marsh',
    elevation: 1,
    passable: true,
    buildable: true,
    defenseBonus: 10,
    tileVariants: [
      'm41_wetland_var1_cattail_fen',
      'm43_wetland_var3_cranberry_bog',
      'm44_wetland_var4_stepping_stones',
      'm45_wetland_var5_mangrove_arch',
    ],
    defaultResources: ['herbs', 'clay', 'wood'],
    description: 'Costs 4 movement, reduces army morale and raises illness risk. Builders can drain it using wood.',
  },
};

export const RESOURCE_INFO: Record<
  ResourceType,
  { label: string; color: string; short: string }
> = {
  food: { label: 'Food & Game', color: '#16a34a', short: 'FD' },
  wood: { label: 'Timber', color: '#854d0e', short: 'WD' },
  stone: { label: 'Stone', color: '#64748b', short: 'ST' },
  iron: { label: 'Iron Ore', color: '#475569', short: 'IR' },
  clay: { label: 'Clay', color: '#c2410c', short: 'CL' },
  herbs: { label: 'Herbs', color: '#0d9488', short: 'HB' },
  gold: { label: 'Gold', color: '#ca8a04', short: 'GD' },
};

export interface BuildingSpec {
  type: BuildingType;
  label: string;
  tileId: string;
  cost: Partial<ResourceStockpile>;
  buildWork: number;
  unlockStage: SettlementStage;
  allowedTerrains?: TerrainType[];
  housing: number;
  job?: PersonJob;
  defense: number;
  description: string;
}

export const STAGE_ORDER: Record<SettlementStage, number> = {
  Hamlet: 0,
  Village: 1,
  Town: 2,
  City: 3,
};

export const BUILDINGS: Record<BuildingType, BuildingSpec> = {
  house: {
    type: 'house',
    label: 'Home',
    tileId: 'b01_cottage_red',
    // Wattle and thatch: a hut needs only timber, so no clan is ever stuck unable to house its people
    cost: { wood: 12 },
    buildWork: 14,
    unlockStage: 'Hamlet',
    housing: 3,
    defense: 1,
    description: 'Starts as a thatch hut (3 beds); timber townhouses (6) and stone manors (10) follow the eras.',
  },
  longhouse: {
    type: 'longhouse',
    label: 'Clan Hall',
    tileId: 'm15_nordic_timber_hall',
    cost: { wood: 30, stone: 15 },
    buildWork: 30,
    unlockStage: 'Hamlet',
    housing: 6,
    job: 'chief',
    defense: 6,
    description: 'Seat of clan governance, feasts, and diplomacy.',
  },
  farm: {
    type: 'farm',
    label: 'Farmstead',
    tileId: 's35_farm_var1_wheat_scarecrow',
    cost: { wood: 10 },
    buildWork: 14,
    unlockStage: 'Hamlet',
    allowedTerrains: ['grassland', 'hills'],
    housing: 0,
    job: 'farmer',
    defense: 0,
    description: 'Cultivated wheat fields producing seasonal food.',
  },
  granary: {
    type: 'granary',
    label: 'Granary',
    tileId: 'b13_barn_silo',
    cost: { wood: 18, clay: 6 },
    buildWork: 18,
    unlockStage: 'Hamlet',
    housing: 0,
    job: 'farmer',
    defense: 2,
    description: 'Stores grain safely through harsh winter months.',
  },
  lumber_camp: {
    type: 'lumber_camp',
    label: 'Lumber Camp',
    tileId: 'b11_carpenter_sawmill',
    cost: { wood: 10 },
    buildWork: 14,
    unlockStage: 'Hamlet',
    allowedTerrains: ['forest', 'grassland', 'marsh'],
    housing: 0,
    job: 'woodcutter',
    defense: 1,
    description: 'Fells timber for construction and winter hearths.',
  },
  quarry: {
    type: 'quarry',
    label: 'Stone Quarry',
    tileId: 'm38_highland_var4_crofter_wall',
    cost: { wood: 16 },
    buildWork: 18,
    unlockStage: 'Hamlet',
    allowedTerrains: ['mountains'],
    housing: 0,
    job: 'miner',
    defense: 2,
    description: 'Carves cut stone and clay directly from a mountain massif.',
  },
  mine: {
    type: 'mine',
    label: 'Deep Mine',
    tileId: 'm40_highland_var6_geologist_camp',
    cost: { wood: 22, stone: 10 },
    buildWork: 26,
    unlockStage: 'Hamlet',
    allowedTerrains: ['mountains'],
    housing: 0,
    job: 'miner',
    defense: 3,
    description: 'Drives deep shafts into a mountain massif for iron, stone, and gold.',
  },
  smithy: {
    type: 'smithy',
    label: 'Blacksmith Forge',
    tileId: 'b03_blacksmith_forge',
    cost: { wood: 18, stone: 16, iron: 6 },
    buildWork: 24,
    unlockStage: 'Village',
    housing: 0,
    job: 'smith',
    defense: 3,
    description: 'Forges steel tools and armour for warriors.',
  },
  market: {
    type: 'market',
    label: 'Market Square',
    tileId: 'b12_general_store',
    cost: { wood: 20, stone: 10 },
    buildWork: 22,
    unlockStage: 'Village',
    housing: 0,
    job: 'trader',
    defense: 1,
    description: 'Attracts merchants, boosts trade deals, and generates gold.',
  },
  healer_hut: {
    type: 'healer_hut',
    label: "Healer's Hut",
    tileId: 'b07_apothecary',
    cost: { wood: 15, clay: 6 },
    buildWork: 18,
    unlockStage: 'Village',
    housing: 0,
    job: 'healer',
    defense: 0,
    description: 'Brews herbal remedies to cure sickness and lower mortality.',
  },
  barracks: {
    type: 'barracks',
    label: 'Barracks',
    tileId: 'b17_twin_gatehouse',
    cost: { wood: 24, stone: 18 },
    buildWork: 26,
    unlockStage: 'Village',
    housing: 2,
    job: 'warrior',
    defense: 10,
    description: 'Drills clan levies into disciplined warbands.',
  },
  tavern: {
    type: 'tavern',
    label: 'Tavern & Inn',
    tileId: 'b02_tudor_inn',
    cost: { wood: 22, stone: 8 },
    buildWork: 20,
    unlockStage: 'Village',
    housing: 2,
    job: 'crafter',
    defense: 1,
    description: 'Warm hearth lifting morale and forging friendships.',
  },
  temple: {
    type: 'temple',
    label: 'Temple Shrine',
    tileId: 'b09_chapel',
    cost: { stone: 24, wood: 14 },
    buildWork: 28,
    unlockStage: 'Town',
    housing: 0,
    job: 'priest',
    defense: 3,
    description: 'Sacred sanctuary deepening piety, unity, and festivals.',
  },
  watchtower: {
    type: 'watchtower',
    label: 'Watchtower',
    tileId: 'b08_watchtower',
    cost: { wood: 22 },
    buildWork: 18,
    unlockStage: 'Town',
    housing: 0,
    job: 'warrior',
    defense: 14,
    description: 'Border lookout warning against raiders and bolstering archers.',
  },
  wall: {
    type: 'wall',
    label: 'Palisade',
    tileId: 'b31_highland_keep_sw',
    cost: { wood: 26 },
    buildWork: 24,
    unlockStage: 'Village',
    housing: 0,
    defense: 24,
    description: 'Fortified ramparts forcing enemies into costly sieges.',
  },
  gatehouse: {
    type: 'gatehouse', label: 'Gatehouse', tileId: 'b31_highland_keep_sw',
    cost: { wood: 24 }, buildWork: 20, unlockStage: 'Village', housing: 0,
    defense: 18, description: 'A border gate admitting only its own clan until breached.',
  },
  bridge: {
    type: 'bridge', label: 'Bridge', tileId: 'r03_road_cross',
    cost: { wood: 20, stone: 6 }, buildWork: 16, unlockStage: 'Hamlet',
    allowedTerrains: ['river'], housing: 0, defense: 0,
    description: 'A land crossing over deep river tiles.',
  },
  docks: {
    type: 'docks',
    label: 'Harbor Docks',
    tileId: 'b19_lighthouse_dock',
    cost: { wood: 18, stone: 8 },
    buildWork: 18,
    unlockStage: 'Hamlet',
    allowedTerrains: ['coast', 'grassland', 'forest', 'hills', 'marsh'],
    housing: 0,
    job: 'fisher',
    defense: 4,
    description: 'Fishing piers and sea-lanes for seafarers and coastal trade.',
  },
  workshop: {
    type: 'workshop',
    label: 'Artisan Workshop',
    tileId: 'b16_alchemist_workshop',
    cost: { wood: 20, stone: 12, clay: 10 },
    buildWork: 24,
    unlockStage: 'Town',
    housing: 0,
    job: 'crafter',
    defense: 1,
    description: 'Turns clay, herbs, and ore into valuable trade wares.',
  },
  schoolhouse: {
    type: 'schoolhouse',
    label: 'Schoolhouse',
    tileId: 'b09_chapel',
    cost: { wood: 18, stone: 10, clay: 6 },
    buildWork: 22,
    unlockStage: 'Village',
    housing: 0,
    job: 'scholar',
    defense: 1,
    description: 'Trains youth and scholars, speeding craft and era progression.',
  },
  scriptorium: {
    type: 'scriptorium',
    label: 'Scriptorium',
    tileId: 'b16_alchemist_workshop',
    cost: { wood: 20, stone: 22, gold: 10 },
    buildWork: 30,
    unlockStage: 'Town',
    housing: 0,
    job: 'scholar',
    defense: 2,
    description: 'Preserves clan chronicles, laws, and high learning.',
  },
  alchemist: {
    type: 'alchemist',
    label: 'Alchemist Workshop',
    tileId: 'b16_alchemist_workshop',
    cost: { wood: 16, stone: 30, gold: 25, clay: 10 },
    buildWork: 34,
    unlockStage: 'Town',
    housing: 0,
    job: 'wizard',
    defense: 2,
    description: 'Arcane workshop of the High era: trains the clan\'s wizards, who guard it and fight with spells.',
  },
  steel_mill: {
    type: 'steel_mill',
    label: 'Steel Mill',
    tileId: 'b17_steel_mill',
    cost: { wood: 20, stone: 40, iron: 30, gold: 20 },
    buildWork: 40,
    unlockStage: 'Town',
    housing: 0,
    job: 'smith',
    defense: 0,
    description: 'Blast furnaces of the High era: its smiths work iron nearly twice as fast as a village forge.',
  },
  research_lab: {
    type: 'research_lab',
    label: 'Research Lab',
    tileId: 'b18_research_lab',
    cost: { wood: 16, stone: 34, gold: 40, clay: 10 },
    buildWork: 36,
    unlockStage: 'Town',
    housing: 0,
    job: 'scholar',
    defense: 0,
    description: 'An observatory and study hall: its scholars learn and earn nearly twice as fast as a schoolhouse.',
  },
  hospital: {
    type: 'hospital',
    label: 'Hospital',
    tileId: 'b19_hospital',
    cost: { wood: 18, stone: 30, clay: 12, gold: 24 },
    buildWork: 36,
    unlockStage: 'Town',
    housing: 0,
    job: 'healer',
    defense: 0,
    description: 'Wards and physicians of the High era: worth three healer huts against sickness and death.',
  },
  road: {
    type: 'road',
    label: 'Road',
    tileId: 'r03_road_cross',
    cost: { wood: 1 },
    buildWork: 4,
    unlockStage: 'Hamlet',
    housing: 0,
    defense: 0,
    description: 'Starts as a packed dirt path (1 wood) and upgrades to cobble (4 stone) when stone is stocked.',
  },
  monument: {
    type: 'monument',
    label: 'Grand Monument',
    tileId: 'd08_stone_statue_plaza',
    cost: { stone: 45, gold: 25, iron: 10 },
    buildWork: 45,
    unlockStage: 'City',
    housing: 0,
    defense: 5,
    description: 'Enduring stone wonder proclaiming the clan’s legend.',
  },
};

/** Homes by tier: what each holds, what raising one to that tier costs on top of the hut, and its era. */
export const HOUSE_TIERS: Record<1 | 2 | 3 | 4, { label: string; beds: number; era: 1 | 2 | 3 | 4; upgrade: Partial<ResourceStockpile> }> = {
  1: { label: 'Thatch Hut', beds: 3, era: 1, upgrade: {} },
  2: { label: 'Timber Townhouse', beds: 6, era: 2, upgrade: { wood: 18, stone: 6 } },
  3: { label: 'Stone Manor', beds: 10, era: 3, upgrade: { stone: 26, wood: 8 } },
  4: { label: 'Brick Apartment', beds: 10, era: 4, upgrade: { stone: 20, clay: 14, iron: 6 } },
};

/** What a tile of each road tier costs, and the era it needs. */
export const ROAD_COSTS: Record<RoadTier, Partial<ResourceStockpile>> = {
  dirt: { wood: 1 },
  cobble: { stone: 1 },
  concrete: { stone: 1, iron: 1 },
};
export const ROAD_ERA: Record<RoadTier, 1 | 2 | 4> = { dirt: 1, cobble: 2, concrete: 4 };
/** Movement cost on each tier (open ground is 1): +25%, +50% and +75% speed. Dirt turns to mud in winter. */
export const ROAD_MOVE_COST: Record<RoadTier, { normal: number; winter: number }> = {
  dirt: { normal: 0.8, winter: 1.1 },
  cobble: { normal: 1 / 1.5, winter: 0.72 },
  concrete: { normal: 1 / 1.75, winter: 0.6 },
};

export const BUILDING_LIST = Object.values(BUILDINGS);

export const WAYS_OF_LIFE: WayOfLife[] = [
  'Farmers',
  'Herders',
  'Miners',
  'Traders',
  'Hunters',
  'Seafarers',
  'Smiths',
];

export const GOVERNMENTS: GovernmentType[] = [
  'Elder council',
  'Hereditary chief',
  'Warlord',
  'Elected head',
  'Priest-ruler',
];

export const CLAN_VALUES: ClanValues[] = [
  'Honour',
  'Wealth',
  'Faith',
  'Knowledge',
  'Family',
  'Freedom',
];

export const EMBLEMS: { id: EmblemId; label: string }[] = [
  { id: 'wolf', label: 'Wolf' },
  { id: 'stag', label: 'Stag' },
  { id: 'oak', label: 'Oak' },
  { id: 'hammer', label: 'Hammer' },
  { id: 'crown', label: 'Crown' },
  { id: 'sun', label: 'Sun' },
  { id: 'wave', label: 'Wave' },
  { id: 'sword', label: 'Sword' },
  { id: 'owl', label: 'Owl' },
  { id: 'wheat', label: 'Wheat' },
  { id: 'flame', label: 'Flame' },
  { id: 'anchor', label: 'Anchor' },
];

export const CLAN_COLORS = [
  '#dc2626', // Crimson
  '#2563eb', // Cobalt
  '#059669', // Emerald
  '#d97706', // Amber
  '#7c3aed', // Violet
  '#0891b2', // Teal
  '#db2777', // Rose
  '#4f46e5', // Indigo
];

export const ALL_TRAITS: PersonalTrait[] = [
  'Brave',
  'Greedy',
  'Kind',
  'Hot-headed',
  'Lazy',
  'Clever',
  'Jealous',
  'Devout',
  'Stoic',
  'Ambitious',
  'Loyal',
  'Honest',
  'Cunning',
  'Curious',
  'Stubborn',
  'Generous',
];

export const CLAN_NAME_PREFIXES = [
  'Iron',
  'Moss',
  'Oak',
  'Storm',
  'Sun',
  'Frost',
  'Amber',
  'Silver',
  'Red',
  'High',
  'Sea',
  'Ash',
  'Crow',
  'Dawn',
  'Briar',
  'Stone',
];

export const CLAN_NAME_SUFFIXES = [
  'peak',
  'vale',
  'guard',
  'haven',
  'ford',
  'crest',
  'moor',
  'brook',
  'hearth',
  'kin',
  'ward',
  'reach',
  'helm',
  'watch',
];

export const FEMALE_NAMES = [
  'Astrid', 'Bryn', 'Clara', 'Dahlia', 'Eira', 'Freya', 'Greta', 'Hilda',
  'Ingrid', 'Jora', 'Kaelin', 'Linnea', 'Maeve', 'Nora', 'Orla', 'Petra',
  'Runa', 'Signe', 'Tove', 'Una', 'Vera', 'Wren', 'Yrsa', 'Zelda',
  'Alva', 'Beatrix', 'Cora', 'Edith', 'Faye', 'Gwen', 'Helena', 'Iris',
];

export const MALE_NAMES = [
  'Alden', 'Bjorn', 'Caleb', 'Dorian', 'Eirik', 'Fenris', 'Garrick', 'Halvor',
  'Ivar', 'Joren', 'Kael', 'Leif', 'Magnus', 'Nils', 'Odin', 'Perrin',
  'Ronan', 'Soren', 'Torin', 'Ulf', 'Vance', 'Willem', 'Yorick', 'Zane',
  'Bram', 'Cedric', 'Duncan', 'Emrys', 'Gideon', 'Harlan', 'Jasper', 'Rowan',
];

export const SETTLEMENT_NAMES = [
  'Oakhaven', 'Red Ford', 'Stonebridge', 'Briarwatch', 'Goldcrest', 'Saltwind',
  'Mosshollow', 'Ironhold', 'Amberfeld', 'Frostgate', 'Silverbrook', 'Highbarrow',
  'Clearwater', 'Ashenford', 'Sunmeadow', 'Thornwall', 'Deepwell', 'Harborreach',
  'Pinecrest', 'Crownsfall', 'Greenbough', 'Windmill Vale', 'Hearthstead', 'Eastmarch',
];

export function emptyStockpile(): ResourceStockpile {
  return { food: 0, wood: 0, stone: 0, iron: 0, clay: 0, herbs: 0, gold: 0 };
}
