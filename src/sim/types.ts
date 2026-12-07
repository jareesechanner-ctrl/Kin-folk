export type TerrainType =
  | 'grassland'
  | 'forest'
  | 'hills'
  | 'mountains'
  | 'river'
  | 'lake'
  | 'coast'
  | 'marsh';

export type ResourceType =
  | 'food'
  | 'wood'
  | 'stone'
  | 'iron'
  | 'clay'
  | 'herbs'
  | 'gold';

export type Season = 'Spring' | 'Summer' | 'Autumn' | 'Winter';

/** 0 is paused; 'watch' is the fixed pace used while following a battle. */
export type TimeSpeed = 0 | 'slow' | 'steady' | 'brisk' | 'rush' | 'watch';

export interface Temperament {
  aggression: number; // 0 peaceful <-> 100 warlike
  ambition: number;   // 0 content <-> 100 expansionist
  loyalty: number;    // 0 fickle <-> 100 steadfast
  openness: number;   // 0 insular <-> 100 welcoming
  piety: number;      // 0 practical <-> 100 devout
  industry: number;   // 0 leisurely <-> 100 hard-working
  cunning: number;    // 0 honest <-> 100 scheming
}

export type WayOfLife =
  | 'Farmers'
  | 'Herders'
  | 'Miners'
  | 'Traders'
  | 'Hunters'
  | 'Seafarers'
  | 'Smiths';

export type GovernmentType =
  | 'Elder council'
  | 'Hereditary chief'
  | 'Warlord'
  | 'Elected head'
  | 'Priest-ruler';

export type ClanValues =
  | 'Honour'
  | 'Wealth'
  | 'Faith'
  | 'Knowledge'
  | 'Family'
  | 'Freedom';

export interface Culture {
  wayOfLife: WayOfLife;
  government: GovernmentType;
  values: ClanValues;
}

export type EmblemId =
  | 'wolf'
  | 'stag'
  | 'oak'
  | 'hammer'
  | 'crown'
  | 'sun'
  | 'wave'
  | 'sword'
  | 'owl'
  | 'wheat'
  | 'flame'
  | 'anchor';

export type BuildingType =
  | 'house'
  | 'longhouse'
  | 'farm'
  | 'granary'
  | 'lumber_camp'
  | 'quarry'
  | 'mine'
  | 'smithy'
  | 'market'
  | 'temple'
  | 'healer_hut'
  | 'barracks'
  | 'watchtower'
  | 'wall'
  | 'gatehouse'
  | 'bridge'
  | 'docks'
  | 'road'
  | 'tavern'
  | 'workshop'
  | 'schoolhouse'
  | 'scriptorium'
  | 'alchemist'
  | 'steel_mill'
  | 'research_lab'
  | 'hospital'
  | 'monument';

export type SettlementStage = 'Hamlet' | 'Village' | 'Town' | 'City';

export type ConstructionStage = 'foundation' | 'framing' | 'finishing' | 'complete';

/** Dirt path (Era 1), cobblestone (Era 2-3), concrete and asphalt (Era 4). */
export type RoadTier = 'dirt' | 'cobble' | 'concrete';

export interface BuildingInstance {
  id: string;
  type: BuildingType;
  clanId: string;
  settlementId: string;
  r: number;
  c: number;
  progress: number; // 0..100
  stage: ConstructionStage;
  hp: number;
  maxHp: number;
  wallTier?: 1 | 2 | 3 | 4; // 1 Timber Palisade, 2 Stone Wall, 3 Fortified Wall, 4 Concrete Blast Wall
  roadTier?: RoadTier;
  /** Homes: 1 thatch hut, 2 timber townhouse, 3 stone manor. */
  houseTier?: 1 | 2 | 3 | 4;
  breached?: boolean;
  builtYear: number;
  builtSeason: Season;
}

export interface TileData {
  r: number;
  c: number;
  terrain: TerrainType;
  elevation: number; // 0 water/coast, 1 lowland, 2 hills, 3 mountain
  visualTileId: string;
  resource: ResourceType | null;
  resourceAmount: number; // 0..100 richness
  ownerClanId: string | null;
  settlementId: string | null;
  claimSettlementId?: string;
  building: BuildingInstance | null;
  /** Forest regrowth after logging: 1 stumps, 2 saplings, 3 young grove, 4 mature grove (see forest.ts). */
  forestStage?: 1 | 2 | 3 | 4;
  regrowthSeasons?: number;
  /** Set once the tile is built on or cleared for a hut; it will not grow back. */
  regrowthHalted?: boolean;
  /** A walkable saddle through a mountain range, opened at world generation. */
  mountainPass?: boolean;
  /** Multi-tile mountain massif metadata so towering peaks span 2x2 or 3x3 tiles coherently. */
  massifGroupId?: string;
  massifSpan?: 2 | 3;
  massifOrigin?: boolean;
  carvedVariant?: 'quarry' | 'mine';
  /** An old road laid on a story base map: walked like a road, built over freely. */
  ancientRoad?: 'dirt' | 'cobble';
  /** Ancient ruin stones from a story base map. */
  ruin?: boolean;
  /** High snowfield (Frostborn Pass): farms yield less. */
  snowbound?: boolean;
  /** Land succession after a clan dies: abandoned (grace), then ruins, then free (see lifecycle.ts). */
  landState?: 'abandoned' | 'ruins';
  formerOwner?: string;
  landSince?: number;
  /** During the grace window only the heir (conqueror or ally) may take the land. */
  heirClanId?: string;
  salvage?: number;
  clearingTask?: {
    clanId: string;
    progress: number; // 0..100
    targetTerrain: 'grassland';
  } | null;
  disasterEffect?: {
    type: 'fire' | 'flood' | 'drought' | 'quake' | 'plague';
    daysLeft: number;
  } | null;
}

export type PersonJob =
  | 'child'
  | 'farmer'
  | 'woodcutter'
  | 'miner'
  | 'builder'
  | 'smith'
  | 'trader'
  | 'fisher'
  | 'warrior'
  | 'healer'
  | 'priest'
  | 'crafter'
  | 'scholar'
  | 'wizard'
  | 'chief'
  | 'elder';

export type PersonalTrait =
  | 'Brave'
  | 'Greedy'
  | 'Kind'
  | 'Hot-headed'
  | 'Lazy'
  | 'Clever'
  | 'Jealous'
  | 'Devout'
  | 'Stoic'
  | 'Ambitious'
  | 'Loyal'
  | 'Honest'
  | 'Cunning'
  | 'Curious'
  | 'Stubborn'
  | 'Generous';

export interface PersonRelationship {
  targetId: string;
  type: 'friend' | 'rival' | 'feud';
}

export interface NeedsState {
  energy: number; // 0..100 (100 rested)
  warmth: number; // 0..100 (100 warm)
  morale: number; // 0..100 (100 inspired)
}

export interface Moodlet {
  id: string;
  label: string;
  delta: number;
  expiresDay: number;
  source: string;
}

export interface MemoryEntry {
  id: string;
  day: number;
  year: number;
  season: Season;
  importance: number; // 1..10
  tags: string[];
  summary: string;
}

export interface DirectionalRelation {
  friendship: number; // -100..100
  romance: number;    // 0..100
  rivalry: number;    // 0..100
  lastMetDay?: number;
}

export interface SpeechBubble {
  text: string;
  expiresDay: number;
  tone?: 'positive' | 'negative' | 'neutral';
}

export interface Person {
  id: string;
  name: string;
  age: number;
  birthYear: number;
  birthSeason: Season;
  gender: 'F' | 'M';
  clanId: string;
  settlementId: string;
  homeTile: { r: number; c: number } | null;
  workTile: { r: number; c: number } | null;
  parents: [string, string] | null;
  partnerId: string | null;
  childrenIds: string[];
  job: PersonJob;
  health: number;    // 0..100
  happiness: number; // 0..100
  hunger: number;    // 0..100 (0 full, 100 starving)
  needs?: NeedsState;
  moodlets?: Moodlet[];
  memories?: MemoryEntry[];
  directionalRelations?: Record<string, DirectionalRelation>;
  speechBubble?: SpeechBubble;
  currentAction?: string;
  actionQueue?: string[];
  actionCooldowns?: Record<string, number>;
  lastLlmChatDay?: number;
  moodReason: string;
  traits: [PersonalTrait, PersonalTrait];
  relationships: PersonRelationship[];
  history: string[];
  isNotable: boolean;
  notableTitle?: string;
  heroOrVillain?: 'hero' | 'villain' | null;
  kills: number;
  /** Victories won leading an army. */
  commandWins?: number;
  buildingsBuilt: number;
  illnessDays: number;
  /** Visual walking position in grid coordinates */
  pos: {
    r: number;
    c: number;
    targetR: number;
    targetC: number;
    stepProgress: number;
    edgeProgress?: number;
    path?: { r: number; c: number }[];
    pathGoal?: string;
  };
  retreatTo?: { r: number; c: number };
  tradeTrip?: { r: number; c: number; partnerClanId: string; originClanId: string };
  /** On the way to the Crossroads Fair with the clan's wares. */
  fairTrip?: { r: number; c: number; season: number };
  /** On an expedition: where the party is heading now (the site, then home). */
  expedition?: { id: string; r: number; c: number };
  displacedFromClanId?: string;
  alive: boolean;
  deathInfo?: {
    year: number;
    season: Season;
    cause: string;
  };
}

export interface Settlement {
  id: string;
  name: string;
  clanId: string;
  centerR: number;
  centerC: number;
  stage: SettlementStage;
  foundedYear: number;
  foundedSeason: Season;
  isCapital: boolean;
  blessedHarvestDays: number;
  plagueDays: number;
  recentWeddingDays: number;
  lastUnderAttackDays: number;
  /** Town layout template stamped round the Keep as reserved zones (see townBlueprints.ts). */
  blueprint?: import('./townBlueprints').TownBlueprint;
  /** Year the clan holding this town vanished, leaving it abandoned. */
  abandonedYear?: number;
  /** Clan that founded a new town on this abandoned site. */
  resettledBy?: string;
}

export interface ResourceStockpile {
  food: number;
  wood: number;
  stone: number;
  iron: number;
  clay: number;
  herbs: number;
  gold: number;
}

export interface ClanThinkingItem {
  goal: string;
  reason: string;
  priority: number;
  category: 'economy' | 'expansion' | 'diplomacy' | 'war' | 'culture';
}

export type ClanGoalId =
  | 'seat' | 'housing' | 'food' | 'era' | 'industry' | 'defence' | 'civic' | 'learning' | 'martial' | 'faith'
  | 'streets' | 'realm_road' | 'realm' | 'war' | 'trade' | 'expansion';

export interface ClanPlan {
  totalDays: number;
  /** Goals ranked by utility, highest first. */
  goals: { id: ClanGoalId; utility: number; method: string }[];
  /** Share of the clan's working adults the war goal may draw as warriors (0..0.45). */
  warBudget: number;
  /** At war or in blood feud with someone. */
  atWar: boolean;
}

export type BoardRole = 'farmer' | 'builder' | 'clearer' | 'warrior' | 'woodcutter';

export interface WorkOrder {
  role: BoardRole;
  r: number;
  c: number;
  /** Hands this site can use. */
  slots: number;
  filled: number;
}

export interface JobBoard {
  totalDays: number;
  adults: number;
  quotas: Record<BoardRole, { min: number; max: number }>;
  orders: WorkOrder[];
  /** One season of eating for the whole clan; below this the farms may not be stripped. */
  seasonReserve: number;
  /** Food the clan eats each day. */
  dailyNeed: number;
  /** Guardrails that bit this time, for the inspector and tests. */
  guards: string[];
}

export interface RulerHistoryEntry {
  personId: string;
  name: string;
  startYear: number;
  endYear?: number;
  title: string;
}

export interface YearlyClanStat {
  year: number;
  pop: number;
  foodProduced: number;
  foodReserves: number;
  woodReserves: number;
  goldReserves: number;
}

export interface Clan {
  id: string;
  /** Last day a beast ambush on this clan's workers made the chronicle (one notice a season). */
  lastBeastNoticeDay?: number;
  name: string;
  color: string;
  emblem: EmblemId;
  founderName?: string;
  unionEmblems?: { emblem: EmblemId; color: string }[];
  realmShare?: number;
  homeTerrain: TerrainType;
  temperament: Temperament;
  culture: Culture;
  selfBuild: boolean;
  leaderId: string | null;
  stockpile: ResourceStockpile;
  reputation: number; // -100..100 global trustworthiness
  moraleBonus: number;
  moraleBonusDays: number;
  thinking: ClanThinkingItem[];
  foundedYear: number;
  alive: boolean;
  absorbedByClanId?: string;
  vassalOfClanId?: string | null;
  popHistory: { year: number; pop: number }[];
  yearlyFoodProduced: number;
  /** Food produced and eaten so far this season. */
  seasonFood?: { produced: number; eaten: number };
  /** Last season's food produced minus eaten. */
  lastSeasonSurplus?: number;
  /** Era of civilisation earned so far (1-4); see eras.ts. */
  era?: 1 | 2 | 3 | 4;
  /** Year the clan entered its current era. */
  eraSinceYear?: number;
  /** Year the clan last bought stone at market (once a year at most). */
  lastStoneBuyYear?: number;
  /** Day the clan last sold surplus timber and grain at market. */
  lastSurplusSaleSeason?: number;
  /** Year the clan last founded a hamlet (one a year at most). */
  lastHamletYear?: number;
  /** Day the clan's last war ended (it rests before starting another). */
  lastWarEndDay?: number;
  /** Day the clan fell to two or fewer people (or no adults); it dissolves if this lasts two years. */
  unviableSince?: number;
  /** The leader's latest yearly reflection. */
  reflection?: ClanReflection;
  /** Relics claimed by the clan's expeditions. */
  relics?: string[];
  /** A famine has been announced and has not lifted yet. */
  inFamine?: boolean;
  /** The planner's latest ranked goals and war budget (see clanPlanner.ts). */
  plan?: ClanPlan;
  /** The latest work orders and role quotas posted for the clan's folk (see jobBoard.ts). */
  jobBoard?: JobBoard;
  yearlyStats: YearlyClanStat[];
  weaponTier: number; // 0..3
  weaponProgress: number; // 0..100
  dynasty: RulerHistoryEntry[];
  warsFought: number;
  warsWon: number;
}

export type DiplomaticState =
  | 'unknown'
  | 'neutral'
  | 'friendly'
  | 'allied'
  | 'tense'
  | 'rival'
  | 'war'
  | 'blood_feud';

export interface OpinionReason {
  label: string;
  delta: number;
}

export interface Treaty {
  id: string;
  type: 'trade' | 'alliance' | 'peace' | 'tribute' | 'vassalage';
  startYear: number;
  startSeason: Season;
  durationSeasons: number;
  tributeFood?: number;
  tributeGold?: number;
  fromClanId?: string;
  toClanId?: string;
}

export interface DiplomaticRelation {
  clanA: string;
  clanB: string;
  opinion: number; // -100..100
  state: DiplomaticState;
  reasons: OpinionReason[];
  treaties: Treaty[];
  lastActionYear: number;
  /** Year the current war began. */
  warSince?: number;
  /** What the side that declared the war is fighting for; the war ends once it is met (or repelled). */
  warGoal?: WarGoal;
  /** A land pact or Blood Pact let each clan's roads cross the other's land. */
  openBorders?: boolean;
  /** Sealed by a dispute marriage. */
  bloodPact?: boolean;
}

export type LandDisputePath = 'negotiate' | 'marriage' | 'war';

/** A clash over land: a town blueprint slot or the realm road blocked by another clan's border. */
export interface LandDispute {
  id: string;
  claimantId: string;
  ownerId: string;
  tiles: { r: number; c: number }[];
  aim: 'road' | 'blueprint';
  year: number;
  season: Season;
  /** World day count when raised. */
  day: number;
  status: 'open' | 'pact' | 'refused' | 'marriage' | 'war' | 'seized' | 'failed' | 'lapsed';
  chosen?: LandDisputePath;
  byPlayer?: boolean;
  /** Earlier refused offers between the pair: each one makes war likelier. */
  strikes?: number;
}

export type ArmyUnitType =
  | 'Spear Levy'
  | 'Archers'
  | 'Mounted Riders'
  | 'Axe Raiders'
  | 'Armoured Warriors';

export type BattlePhase = 'rally' | 'volley' | 'clash' | 'rout';

/** The phases of a multi-day engagement. The map renderer still reads the older BattlePhase. */
export type EngagementPhase = 'approach' | 'skirmish' | 'melee' | 'rout' | 'pursuit';
export type BattleSide = 'attacker' | 'defender';
export type SquadRoleName = 'vanguard' | 'archers' | 'cavalry' | 'wizards' | 'commander';

/** One bannered squad on the field, with its own morale. */
export interface SquadMorale {
  side: BattleSide;
  role: SquadRoleName;
  ids: string[];
  startCount: number;
  morale: number; // 0..100
  routed: boolean;
}

/** How the attackers got at the defenders. */
export type EngagementEntry = 'field' | 'breach' | 'gate' | 'escalade' | 'starve';

export interface Engagement {
  phase: EngagementPhase;
  /** Days fought so far, and days in the current phase. */
  day: number;
  phaseDay: number;
  entry: EngagementEntry;
  squads: SquadMorale[];
  /** Fractional casualties owed to each side (kept so small daily damage still adds up). */
  pending: Record<BattleSide, number>;
  routedSide?: BattleSide;
  done?: boolean;
  phaseLog: { phase: EngagementPhase; day: number }[];
}

/** The routes into a walled town. */
export type SiegeRoute = 'gate' | 'breach' | 'escalade' | 'starve';

export interface SiegePlanOption {
  route: SiegeRoute;
  /** The wall or gate piece the plan works on (the camp for a starve-out). */
  r: number;
  c: number;
  tier: 1 | 2 | 3 | 4;
  score: number;
  estDays: number;
  estLosses: number;
  reason: string;
}

export interface SiegeState {
  plan: SiegePlanOption;
  /** The open tile beside the piece where the attackers work from. */
  stand?: { r: number; c: number };
  startedDay: number;
  day: number;
  ladderTries: number;
  /** Siege day the current plan began (ladders take a day to build). */
  planStartDay: number;
  /** Fractional wall-fire casualties owed to the attackers. */
  pendingLoss: number;
  replanDay: number;
}

export type WarGoalKind = 'plunder' | 'humble' | 'border' | 'subjugate' | 'conquest';

export interface WarGoal {
  kind: WarGoalKind;
  claimantId: string;
  targetId: string;
  label: string;
  /** Victories the claimant needs (subjugation also needs one siege among them). */
  needed: number;
  wins: number;
  siegeWins: number;
  /** Battles the target won against the claimant; two and the claimant gives up. */
  repelled: number;
  sinceDay: number;
  /** What the chronicle calls the war ("the Ore War", "the Ironpeak–Saltwind War"). */
  name?: string;
  /** Battles fought and dead on each side (by clan id). */
  tally?: { battles: number; dead: Record<string, number> };
  lastBattleDay?: number;
  /** An ally's war: the claimant took up arms for this clan, and lays them down when that clan's war ends. */
  inSupportOf?: string;
}

export interface WatchtowerVolley {
  towerR: number;
  towerC: number;
  targetR: number;
  targetC: number;
}

export interface ArmyGroup {
  id: string;
  /** A war band that sailed from its docks by longship (it keeps to the water and lands at the target's docks). */
  byWater?: boolean;
  clanId: string;
  targetClanId: string;
  targetSettlementId: string;
  originSettlementId: string;
  mission: 'raid' | 'battle' | 'siege';
  unitType: ArmyUnitType;
  warriorIds: string[];
  /** The fighter leading the army. */
  commanderId?: string;
  r: number;
  c: number;
  targetR: number;
  targetC: number;
  morale: number; // 0..100
  state: 'marching' | 'fighting' | 'returning';
  battlePhase?: BattlePhase;
  breachedWall?: boolean;
  riverCrossingDays?: number;
  siegeApproach?: { r: number; c: number };
  edgeProgress?: number;
  routing?: boolean;
  watchtowerHits?: WatchtowerVolley[];
  siegeWall?: { r: number; c: number };
  engagementStarted?: number;
  battleLog?: { day: number; text: string }[];
  damagedFolk?: string[];
  towerCasualtyIds?: string[];
  volleyHits?: { side: 'attacker' | 'defender'; personId: string }[];
  brokenDefences?: string[];
  breachTile?: { r: number; c: number; day: number };
  /** The multi-day engagement once the lines meet. */
  engagement?: Engagement;
  engagementPhase?: EngagementPhase;
  /** The siege plan and its progress while the army works on a wall ring. */
  siege?: SiegeState;
  /** How the way into the town was opened, carried from the siege to the engagement. */
  entryRoute?: EngagementEntry;
  /** Everyone who fell, in the siege and the engagement, for the report. */
  fallen?: { id: string; name: string; role: string; side: BattleSide }[];
  battleAid?: number;
  battleStormDays?: number;
  clashTimer: number;
  maxClashDays?: number;
  path?: { r: number; c: number }[];
  pathGoal?: string;
}

export interface BattleModifier {
  label: string;
  effect: string;
  tone: 'positive' | 'negative' | 'neutral';
}

export interface BattleReport {
  armyId?: string;
  /** World day count when the battle ended (for matching against land disputes). */
  totalDays?: number;
  wounded?: { id: string; name: string; role: string }[];
  buildingsLost?: string[];
  brave?: string[];
  landTilesChanged?: number;
  id: string;
  name: string;
  year: number;
  season: Season;
  day: number;
  r: number;
  c: number;
  attackerClanId: string;
  defenderClanId: string;
  type: 'raid' | 'skirmish' | 'battle' | 'siege';
  attackerCount: number;
  defenderCount: number;
  attackerUnitType?: ArmyUnitType;
  defenderUnitType?: ArmyUnitType;
  attackerLeaderName?: string;
  defenderLeaderName?: string;
  attackerMoraleEnd?: number;
  defenderMoraleEnd?: number;
  durationDays?: number;
  /** The engagement's phases, with the day each began. */
  phases?: { phase: EngagementPhase; day: number }[];
  siegeRoute?: SiegeRoute;
  modifiers?: BattleModifier[];
  diplomacyConsequence?: string;
  territoryConsequence?: string;
  attackerCasualties: { id: string; name: string; role: string }[];
  defenderCasualties: { id: string; name: string; role: string }[];
  winnerClanId: string | null;
  lootSummary: string;
  summary: string;
}

export type EventCategory = 'diplomacy' | 'war' | 'life' | 'clan' | 'creator' | 'world';

export interface WorldEvent {
  id: string;
  year: number;
  season: Season;
  day: number;
  category: EventCategory;
  title: string;
  description: string;
  r?: number;
  c?: number;
  clanId?: string;
  personId?: string;
  /** A line spoken about this event by someone involved (offline template, or an LLM line when enabled). */
  voiced?: { personId: string; kind: EventSpeechKind; line: string; enriched?: boolean };
}

export type EventSpeechKind = 'birth' | 'promotion' | 'battle' | 'discovery' | 'famine';

/** A clan leader's yearly reflection: strict shape, whether written offline or by Claude. */
export interface ClanReflection {
  year: number;
  reflection: string;
  priority: 'food' | 'defence' | 'growth' | 'faith' | 'trade' | 'war' | 'knowledge';
  mood: 'hopeful' | 'grim' | 'proud' | 'wary';
  source: 'offline' | 'claude';
}

export type ExpeditionChoice = 'trade' | 'raid' | 'relic';

export interface RelicSite {
  id: string;
  name: string;
  r: number;
  c: number;
  claimedBy?: string;
}

export interface Expedition {
  id: string;
  clanId: string;
  leaderId: string;
  memberIds: string[];
  siteId: string;
  phase: 'outbound' | 'returning';
  startedDay: number;
  choice?: ExpeditionChoice;
  outcome?: string;
}

export interface ChronicleEntry {
  id: string;
  year: number;
  season: Season;
  title: string;
  text: string;
  geminiText?: string;
  facts: string[];
  clanIds: string[];
  type: 'season_summary' | 'major_event' | 'war' | 'founding' | 'dynasty' | 'unification';
}

export type MapOverlayMode =
  | 'none'
  | 'territory'
  | 'relations'
  | 'resources'
  | 'happiness'
  | 'military'
  | 'movement';

export type CreatorToolMode =
  | { kind: 'inspect' }
  | { kind: 'raise_land' }
  | { kind: 'lower_land' }
  | { kind: 'plant_forest' }
  | { kind: 'place_water' }
  | { kind: 'clear_land'; clanId?: string }
  | { kind: 'place_resource'; resource: ResourceType }
  | { kind: 'place_building'; buildingType: BuildingType; clanId: string }
  | { kind: 'disaster'; disasterType: 'fire' | 'flood' | 'drought' | 'quake' }
  | { kind: 'place_clan'; draft: ClanDraft };

export interface ClanDraft {
  name: string;
  color: string;
  emblem: EmblemId;
  startingSize: number;
  homeTerrain: TerrainType;
  temperament: Temperament;
  culture: Culture;
}

export type SelectionTarget =
  | { kind: 'tile'; r: number; c: number }
  | { kind: 'clan'; clanId: string }
  | { kind: 'settlement'; settlementId: string }
  | { kind: 'person'; personId: string }
  | { kind: 'battle'; reportId: string }
  | null;

export type StorySeedId =
  | 'iron_valley'
  | 'red_ford_crowns'
  | 'long_winter'
  | 'wolf_timberlands'
  | 'floodplain_saga'
  | 'scholars_awakening'
  | 'high_crag_gold'
  | 'broken_oath'
  | 'dragons_shadow'
  | 'frontier_pioneers';

export interface StorySeedSpec {
  id: StorySeedId;
  title: string;
  subtitle: string;
  summary: string;
  startingSeason?: Season;
  massifCount: 1 | 2;
  massifSpan: 2 | 3;
  forestDensity: number;
  riverWidthBonus?: boolean;
  predatorDensity: number;
  dragonLair?: boolean;
}

export type CreatureKind = 'sheep' | 'cow' | 'wolf' | 'bear' | 'stag' | 'boar' | 'dragon' | 'gryphon' | 'direwolf';

export interface CreatureEntity {
  id: string;
  kind: CreatureKind;
  role: 'livestock' | 'predator' | 'prey' | 'apex';
  r: number;
  c: number;
  homeR: number;
  homeC: number;
  targetR: number;
  targetC: number;
  state: 'grazing' | 'patrolling' | 'stalking' | 'attacking' | 'fleeing' | 'circling';
  targetPersonId?: string;
  hp: number;
  maxHp: number;
  facing: number;
  lastAttackDay?: number;
  farmTileKey?: string;
  /** Rare visitors (gryphon, direwolf) move on after this day. */
  leaveDay?: number;
  /** A predator that has made a kill rests until this day before it hunts people again. */
  satedUntil?: number;
}

export interface CaravanEntity {
  id: string;
  kind: 'handcart' | 'oxwagon' | 'longship';
  clanId: string;
  targetClanId: string;
  r: number;
  c: number;
  originR: number;
  originC: number;
  targetR: number;
  targetC: number;
  cargoRes: ResourceType;
  cargoAmount: number;
  path?: { r: number; c: number }[];
  returning?: boolean;
  progress?: number;
}

export interface FairState {
  r: number;
  c: number;
  name: string;
  foundedYear: number;
  /** Goods left at the fair by sellers, there for the next buyer. */
  pool: Partial<Record<Exclude<ResourceType, 'gold'>, number>>;
  /** Season number (year * 4 + season) and the clans whose traders came, for this season's fair. */
  season: number;
  visitors: string[];
  /** Fairs held with two clans or more. */
  held: number;
}

export interface WorldState {
  seed: string;
  storySeed?: StorySeedId;
  rngState: number;
  gridSize: number; // 22
  year: number;
  season: Season;
  day: number; // 1..30 per season
  totalDays: number;
  divineFavour: number; // 0..100
  grid: TileData[][];
  clans: Record<string, Clan>;
  settlements: Record<string, Settlement>;
  people: Record<string, Person>;
  relations: Record<string, DiplomaticRelation>; // key sorted "id1|id2"
  armies: ArmyGroup[];
  creatures?: CreatureEntity[];
  caravans?: CaravanEntity[];
  expeditions?: Expedition[];
  relicSites?: RelicSite[];
  /** Story beats that have already fired (each once per world). */
  storyBeats?: string[];
  /** The story's chapters so far, in order: shown in the story banner. */
  storyLog?: { year: number; phase: string; title: string; text: string }[];
  /** The Crossroads Fair: a neutral market where the clans' traders meet each season. */
  fair?: FairState;
  /** Hand-laid starting map, when the story has one. */
  baseMap?: import('./baseMaps').BaseMapId;
  landDisputes?: LandDispute[];
  battleReports: BattleReport[];
  events: WorldEvent[];
  chronicle: ChronicleEntry[];
  realmUnified?: {
    winnerClanId: string;
    winnerClanName: string;
    method: 'conquest' | 'marriage' | 'both' | 'survival';
    yearsTaken?: number;
    milestones?: string[];
    founders?: string[];
    year: number;
    season: Season;
    summary: string;
  } | null;
  realmHistory?: { kind: 'conquest' | 'marriage'; clanId: string; title: string }[];
  lastCompletedBattleId?: string | null;
  lastGlobalLlmDay?: number;
  nextIdCounter: number;
}

