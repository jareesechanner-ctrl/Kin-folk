import { updateSettlementStages, updateTerritory } from './buildings';
import { evaluateClanAi, executeSelfBuild } from './clanAi';
import { DAYS_PER_SEASON, MAX_DIVINE_FAVOUR, SEASONS } from './constants';
import { stepDiplomacySeasonal } from './diplomacy';
import { triggerEmergentEvents, writeSeasonalChronicle } from './events';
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
import { collapseClan, stepArmiesDaily } from './war';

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

  // Check if any clan lost all members
  for (const clan of Object.values(world.clans)) {
    if (clan.alive && getClanPeople(world, clan.id).length === 0) {
      collapseClan(world, clan, null);
    }
  }

  checkRealmUnification(world);

  // Mid-season self-build & builder dispatch every 8 days so towns visibly expand
  if (world.day % 8 === 0) {
    for (const clan of Object.values(world.clans)) {
      if (!clan.alive || !clan.selfBuild) continue;
      const cap =
        Object.values(world.settlements).find((s) => s.clanId === clan.id && s.isCapital) ||
        Object.values(world.settlements).find((s) => s.clanId === clan.id);
      if (cap) {
        executeSelfBuild(world, clan, cap, rng);
        assignJobsAndWorkplaces(world, clan, rng);
      }
    }
    updateSettlementStages(world);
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
  return seasonChanged;
}

export function stepSeason(world: WorldState, rng: SeededRNG) {
  world.divineFavour = Math.min(MAX_DIVINE_FAVOUR, world.divineFavour + 4);

  stepPeopleSeasonal(world, rng);
  updateSettlementStages(world);
  updateTerritory(world);

  for (const clan of Object.values(world.clans)) {
    if (!clan.alive) continue;
    assignJobsAndWorkplaces(world, clan, rng);
    evaluateClanAi(world, clan, rng);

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

  stepDiplomacySeasonal(world, rng);
  checkRealmUnification(world);
  const seasonFacts = triggerEmergentEvents(world, rng);
  writeSeasonalChronicle(world, seasonFacts);

  // Auto-save to active slot
  if (typeof localStorage !== 'undefined') {
    const activeSlot = Number(localStorage.getItem(ACTIVE_SLOT_KEY) || '0');
    saveWorldToSlot(world, activeSlot);
  }
}

export function checkRealmUnification(world: WorldState) {
  if (world.realmUnified) return;
  const allClans = Object.values(world.clans);
  if (allClans.length < 2) return;
  const alive = allClans.filter((c) => c.alive);
  if (alive.length !== 1) return;

  const victor = alive[0];
  const hadDynasticEntry = world.chronicle.some((e) => e.type === 'dynasty');
  const method: 'conquest' | 'marriage' =
    victor.warsWon > 0 && !hadDynasticEntry ? 'conquest' : hadDynasticEntry && victor.warsWon === 0 ? 'marriage' : victor.warsWon >= 2 ? 'conquest' : 'marriage';

  const totalPop = getClanPeople(world, victor.id).length;
  const settlements = Object.values(world.settlements).filter((s) => s.clanId === victor.id).length;
  const summary =
    method === 'conquest'
      ? `By sword, siege, and relentless conquest, ${victor.name} absorbed every rival banner and united all ${settlements} settlements (${totalPop} souls) under one crown.`
      : `Through royal vows, shared hearths, and dynastic marriage, ${victor.name} peacefully united ${settlements} settlements (${totalPop} souls) under one enduring banner.`;

  world.realmUnified = {
    winnerClanId: victor.id,
    winnerClanName: victor.name,
    method,
    year: world.year,
    season: world.season,
    summary,
  };

  addEvent(world, {
    category: 'clan',
    title: `Realm Unified under ${victor.name}!`,
    description: summary,
    clanId: victor.id,
  });

  world.chronicle.unshift({
    id: nextId(world, 'chr'),
    year: world.year,
    season: world.season,
    title: `Realm Unified: The Crown of ${victor.name}`,
    text: summary,
    facts: [
      `${victor.name} stands as the sole united dynasty in ${world.season} of Year ${world.year}.`,
      `Victory Path: ${method === 'conquest' ? 'Conquest & Siege' : 'Dynastic Union'}.`,
    ],
    clanIds: allClans.map((c) => c.id),
    type: 'unification',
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
    return parsed?.world || null;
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
