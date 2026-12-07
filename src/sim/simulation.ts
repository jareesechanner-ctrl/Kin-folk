import { checkBreakaways } from './realm';
import { updateRealmShares, updateSettlementStages, updateTerritory } from './buildings';
import { evaluateClanAi, executeSelfBuild } from './clanAi';
import { DAYS_PER_SEASON, MAX_DIVINE_FAVOUR, SEASONS } from './constants';
import { stepDiplomacySeasonal } from './diplomacy';
import { stepEcologyDaily, syncEcologyEntities } from './ecology';
import { considerExpeditions, stepExpeditionsDaily } from './expeditions';
import { stepTrunkRoad } from './realmGoal';
import { raiseLandDispute, stepLandDisputesSeasonal } from './landDisputes';
import { checkUnviable, stepLandSuccession } from './lifecycle';
import { writeYearlyReflections } from './narration';
import { stepStoryBeats } from './storyEvents';
import { triggerEmergentEvents, writeSeasonalChronicle } from './events';
import { stepForestRegrowth } from './forest';
import {
  addEvent,
  assignJobsAndWorkplaces,
  getClanPeople,
  nextId,
  stepPeopleDaily,
  stepPeopleSeasonal,
} from './people';
import { SeededRNG } from './rng';
import { WorldState } from './types';
import { ensureUtilityFields } from './utilityAi';
import { collapseClan, stepArmiesDaily } from './war';
import { stepFairSeasonal } from './fair';

export function hydrateWorldState(world: WorldState): WorldState {
  if (!world.storySeed) world.storySeed = 'iron_valley';
  if (!world.creatures) world.creatures = [];
  if (!world.caravans) world.caravans = [];
  for (const p of Object.values(world.people)) {
    ensureUtilityFields(p);
  }
  return world;
}

export const SAVE_SLOT_PREFIX = 'kinsfolk_save_slot_';
export const ACTIVE_SLOT_KEY = 'kinsfolk_active_slot';

export interface SaveSlotMeta {
  slot: number;
  empty: boolean;
  seed?: string;
  year?: number;
  season?: string;
  totalPop?: number;
  clanCount?: number;
  savedAt?: string;
}

export function stepDay(world: WorldState): boolean {
  const rng = new SeededRNG(world.rngState);

  // Daily regeneration & countdowns
  world.divineFavour = Math.min(MAX_DIVINE_FAVOUR, world.divineFavour + 0.15);

  for (const s of Object.values(world.settlements)) {
    if (s.blessedHarvestDays > 0) s.blessedHarvestDays -= 1;
    if (s.plagueDays > 0) s.plagueDays -= 1;
    if (s.recentWeddingDays > 0) s.recentWeddingDays -= 1;
    if (s.lastUnderAttackDays > 0) s.lastUnderAttackDays -= 1;
  }

  for (const c of Object.values(world.clans)) {
    if (c.moraleBonusDays > 0) c.moraleBonusDays -= 1;
  }

  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const d = world.grid[r][c].disasterEffect;
      if (d) {
        d.daysLeft -= 1;
        if (d.daysLeft <= 0) world.grid[r][c].disasterEffect = null;
      }
    }
  }

  stepPeopleDaily(world, rng);
  stepArmiesDaily(world, rng);
  stepEcologyDaily(world, rng);
  stepExpeditionsDaily(world, rng);

  // Check if any clan lost all members
  for (const clan of Object.values(world.clans)) {
    if (clan.alive && getClanPeople(world, clan.id).length === 0) {
      collapseClan(world, clan, null);
    } else if (clan.alive && checkUnviable(world, clan)) {
      // Too few to carry on: the last folk leave as refugees and the clan's land is abandoned
      addEvent(world, {
        category: 'clan',
        title: `${clan.name} dissolves`,
        description: `With too few left to work the fields or raise children, the last of ${clan.name} leave their homes as refugees.`,
        clanId: clan.id,
      });
      collapseClan(world, clan, null);
    }
  }

  checkRealmUnification(world);

  // Mid-season self-build & builder dispatch every 8 days so towns visibly expand
  if (world.day % 8 === 0) {
    for (const clan of Object.values(world.clans)) {
      if (!clan.alive) continue;
      const cap =
        Object.values(world.settlements).find((s) => s.clanId === clan.id && s.isCapital) ||
        Object.values(world.settlements).find((s) => s.clanId === clan.id);
      if (cap) {
        if (clan.selfBuild) executeSelfBuild(world, clan, cap, rng);
        assignJobsAndWorkplaces(world, clan, rng);
      }
    }
    updateSettlementStages(world);
    syncEcologyEntities(world, rng);
  }

  world.day += 1;
  world.totalDays += 1;
  let seasonChanged = false;

  if (world.day > DAYS_PER_SEASON) {
    world.day = 1;
    const sIdx = SEASONS.indexOf(world.season);
    const nextIdx = (sIdx + 1) % SEASONS.length;
    if (nextIdx === 0) {
      world.year += 1;
    }
    world.season = SEASONS[nextIdx];
    stepSeason(world, rng);
    seasonChanged = true;
  }

  world.rngState = rng.state;
  if (seasonChanged && typeof localStorage !== 'undefined') {
    saveWorldToSlot(world, Number(localStorage.getItem(ACTIVE_SLOT_KEY) ?? '0'));
  }
  return seasonChanged;
}

export function stepSeason(world: WorldState, rng: SeededRNG) {
  world.divineFavour = Math.min(MAX_DIVINE_FAVOUR, world.divineFavour + 4);

  stepPeopleSeasonal(world, rng);
  stepForestRegrowth(world);
  updateSettlementStages(world);
  updateTerritory(world);
  syncEcologyEntities(world, rng);
  stepStoryBeats(world, rng);
  stepFairSeasonal(world);
  stepLandSuccession(world);
  stepLandDisputesSeasonal(world, rng);
  if (world.season === 'Spring') writeYearlyReflections(world);

  for (const clan of Object.values(world.clans)) {
    if (!clan.alive) continue;
    assignJobsAndWorkplaces(world, clan, rng);
    evaluateClanAi(world, clan, rng);
    considerExpeditions(world, clan, rng);
    // The Realm road is one of the planner's goals: a clan works on it while it has a seat left to join
    const trunk = clan.plan?.goals.some((g) => g.id === 'realm_road') ? stepTrunkRoad(world, clan, rng) : { kind: 'idle' as const };
    if (trunk.kind === 'blocked') raiseLandDispute(world, clan.id, trunk.ownerId, { r: trunk.r, c: trunk.c }, 'road', rng);

    // Record population history & annual economic snapshot at year rollover (Spring)
    if (world.season === 'Spring' || clan.popHistory.length === 0) {
      const pop = getClanPeople(world, clan.id).length;
      if (world.season === 'Spring' && world.year > clan.foundedYear) {
        const completedYear = world.year - 1;
        if (!clan.yearlyStats) clan.yearlyStats = [];
        const existingIdx = clan.yearlyStats.findIndex((s) => s.year === completedYear);
        const snap = {
          year: completedYear,
          pop,
          foodProduced: Math.round(clan.yearlyFoodProduced || 0),
          foodReserves: Math.round(clan.stockpile.food),
          woodReserves: Math.round(clan.stockpile.wood),
          goldReserves: Math.round(clan.stockpile.gold),
        };
        if (existingIdx >= 0) {
          clan.yearlyStats[existingIdx] = snap;
        } else {
          clan.yearlyStats.push(snap);
        }
        if (clan.yearlyStats.length > 25) clan.yearlyStats.shift();
        clan.yearlyFoodProduced = 0;
      }

      const last = clan.popHistory[clan.popHistory.length - 1];
      if (!last || last.year !== world.year) {
        clan.popHistory.push({ year: world.year, pop });
        if (clan.popHistory.length > 50) clan.popHistory.shift();
      }
    }
  }

  checkBreakaways(world, rng);
  stepDiplomacySeasonal(world, rng);
  checkRealmUnification(world);
  const seasonFacts = triggerEmergentEvents(world, rng);
  writeSeasonalChronicle(world, seasonFacts);

}

export const REALM_VICTORY_LABELS = {
  conquest: 'By sword', marriage: 'By marriage', both: 'By sword and marriage', survival: 'Last surviving clan',
};

export function checkRealmUnification(world: WorldState) {
  const allClans = Object.values(world.clans);
  const alive = allClans.filter(clan => clan.alive);
  if (alive.length !== 1 || allClans.length < 2) {
    world.realmUnified = null;
    return;
  }
  const victor = alive[0];
  if (world.realmUnified?.winnerClanId === victor.id) return;

  const belongsToVictor = (id: string) => {
    const seen = new Set<string>();
    while (id && !seen.has(id)) {
      if (id === victor.id) return true;
      seen.add(id);
      id = world.clans[id]?.absorbedByClanId ?? '';
    }
    return false;
  };
  const history = (world.realmHistory ?? []).filter(entry => belongsToVictor(entry.clanId));
  const sword = history.some(entry => entry.kind === 'conquest');
  const marriage = history.some(entry => entry.kind === 'marriage');
  const method = sword && marriage ? 'both' : sword ? 'conquest' : marriage ? 'marriage' : 'survival';
  const towns = Object.values(world.settlements).filter(town => town.clanId === victor.id).length;
  const yearsTaken = Math.round(((world.totalDays - 1) / (DAYS_PER_SEASON * SEASONS.length)) * 100) / 100;
  const founders = allClans.map(clan => clan.founderName ?? clan.dynasty[0]?.name ?? clan.name);
  const milestones = history.map(entry => entry.title);
  const summary = `${victor.name} is the sole ruling banner over ${towns} settlements and ${getClanPeople(world, victor.id).length} people. ${REALM_VICTORY_LABELS[method]} · ${yearsTaken} years.`;
  world.realmUnified = {
    winnerClanId: victor.id, winnerClanName: victor.name, method, year: world.year,
    season: world.season, summary, yearsTaken, milestones, founders,
  };
  const title = `Realm Unified: ${victor.name}`;
  addEvent(world, { category: 'clan', title, description: summary, clanId: victor.id });
  world.chronicle.unshift({
    id: nextId(world, 'chr'), year: world.year, season: world.season, title, text: summary,
    facts: [...milestones, `Founders remembered: ${founders.join(', ')}.`],
    clanIds: allClans.map(clan => clan.id), type: 'unification',
  });
}

export function saveWorldToSlot(world: WorldState, slot: number) {
  if (typeof localStorage === 'undefined') return;
  try {
    const payload = {
      savedAt: new Date().toISOString(),
      world,
    };
    localStorage.setItem(`${SAVE_SLOT_PREFIX}${slot}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function loadWorldFromSlot(slot: number): WorldState | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${SAVE_SLOT_PREFIX}${slot}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const world: WorldState | undefined = parsed?.world;
    if (world) {
      hydrateWorldState(world);
      updateRealmShares(world);
    }
    return world ?? null;
  } catch {
    return null;
  }
}

export function deleteSaveSlot(slot: number) {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(`${SAVE_SLOT_PREFIX}${slot}`);
}

export function listSaveSlots(): SaveSlotMeta[] {
  return [0, 1, 2].map((slot) => {
    if (typeof localStorage === 'undefined') return { slot, empty: true };
    try {
      const raw = localStorage.getItem(`${SAVE_SLOT_PREFIX}${slot}`);
      if (!raw) return { slot, empty: true };
      const parsed = JSON.parse(raw);
      const w: WorldState | undefined = parsed?.world;
      if (!w) return { slot, empty: true };
      const totalPop = Object.values(w.people).filter((p) => p.alive).length;
      const clanCount = Object.values(w.clans).filter((c) => c.alive).length;
      return {
        slot,
        empty: false,
        seed: w.seed,
        year: w.year,
        season: w.season,
        totalPop,
        clanCount,
        savedAt: parsed.savedAt,
      };
    } catch {
      return { slot, empty: true };
    }
  });
}
