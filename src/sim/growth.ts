// Food-gated growth. Nobody appears from nowhere: people are born to households, and a clan only grows
// (births, new towns) while its fields feed more than its people eat.
import type { Clan } from './types';

/** Food one person eats each day. */
export const FOOD_PER_PERSON_PER_DAY = 0.28;
/** Stores a clan keeps per head before it feels safe enough to grow. */
export const SAFE_STORES_PER_HEAD = 3;

export function recordFoodProduced(clan: Clan, amount: number) {
  clan.seasonFood = clan.seasonFood ?? { produced: 0, eaten: 0 };
  clan.seasonFood.produced += amount;
}

export function recordFoodEaten(clan: Clan, amount: number) {
  clan.seasonFood = clan.seasonFood ?? { produced: 0, eaten: 0 };
  clan.seasonFood.eaten += amount;
}

/** Close the season's food ledger: last season's surplus (produced minus eaten) is kept for decisions. */
export function closeFoodSeason(clan: Clan) {
  if (clan.seasonFood) clan.lastSeasonSurplus = clan.seasonFood.produced - clan.seasonFood.eaten;
  clan.seasonFood = { produced: 0, eaten: 0 };
}

/** A full year of eating, per head: granaries this full carry a clan through a lean season. */
export const YEAR_OF_FOOD_PER_HEAD = FOOD_PER_PERSON_PER_DAY * 120;

/**
 * The clan can afford to grow: it has safe stores, and either fed itself with food to spare last season
 * or has a full year of food laid by.
 */
export function hasFoodSurplus(clan: Clan, population: number): boolean {
  const perHead = clan.stockpile.food / Math.max(1, population);
  if (perHead < SAFE_STORES_PER_HEAD) return false;
  return clan.lastSeasonSurplus === undefined || clan.lastSeasonSurplus > 0 || perHead >= YEAR_OF_FOOD_PER_HEAD;
}
