// Four eras of civilisation, earned by each clan rather than unlocked all at once.
//   1 Settlement       thatch huts, clan hall, farms and pens, fishing docks, lumber camps, granary, quarries,
//                      dirt paths, timber palisades and lookouts
//   2 Town & Craft     timber townhouses, schoolhouse, market, tavern, smithy, healer, chapel and obelisk, deep
//                      mines, watermill, cobble roads, stone walls and gatehouses
//   3 Kingdom & Siege  stone manors, scriptorium, the great walls, cavalry and siege engines
//   4 High & Arcane    alchemist workshop and wizards, steel mill, research lab, hospital, brick apartments,
//                      concrete roads
// A clan's era only ever rises, one step at a time. Milestones (clan-wide population):
//   Era 2: 15+ people, food to spare, and a finished lumber camp or quarry
//   Era 3: 30+ people, a schoolhouse, stone walls and iron in store (or a working mine)
//   Era 4: 50+ people, a scriptorium, a stone castle (a seat grown into a City) and gold in store, after at least
//          ERA_3_MIN_YEARS of Kingdom & Siege rule, so every clan lives through its age of castles and sieges
import { hasFoodSurplus } from './growth';
import { addEvent, getClanPeople } from './people';
import type { BuildingInstance, BuildingType, Clan, WorldState } from './types';

export type Era = 1 | 2 | 3 | 4;

export const ERA_NAMES: Record<Era, string> = {
  1: 'Settlement',
  2: 'Town & Craft',
  3: 'Kingdom & Siege',
  4: 'High & Arcane',
};

const BUILDING_ERA: Partial<Record<BuildingType, Era>> = {
  mine: 2, smithy: 2, market: 2, workshop: 2, tavern: 2, temple: 2, monument: 2, healer_hut: 2, gatehouse: 2,
  schoolhouse: 2,
  scriptorium: 3,
  alchemist: 4, steel_mill: 4, research_lab: 4, hospital: 4,
};

/** The Kingdom & Siege era lasts at least this many years before the High & Arcane era can begin. */
export const ERA_3_MIN_YEARS = 10;

export function eraOf(clan: Pick<Clan, 'era'>): Era {
  return clan.era ?? 1;
}

export function buildingEra(type: BuildingType): Era {
  return BUILDING_ERA[type] ?? 1;
}

/** Why the clan's era forbids this building, or null. */
export function eraProblem(clan: Pick<Clan, 'era'>, type: BuildingType): string | null {
  const need = buildingEra(type);
  return eraOf(clan) >= need ? null : `Needs the ${ERA_NAMES[need]} era`;
}

/** Highest wall tier the clan can raise: palisades, then stone, then the great walls. */
export function maxWallTier(clan: Pick<Clan, 'era'>): 1 | 2 | 3 | 4 {
  const era = eraOf(clan);
  return era >= 4 ? 4 : era >= 3 ? 3 : era >= 2 ? 2 : 1;
}

/** Cavalry and siege engines belong to the Kingdom & Siege era. */
export function canFieldCavalry(clan: Pick<Clan, 'era'>): boolean {
  return eraOf(clan) >= 3;
}
export const canFieldSiegeEngines = canFieldCavalry;

/** Why the clan has not yet reached its next era, or null when it has earned it. */
export function nextEraProblem(world: WorldState, clan: Clan): string | null {
  const era = eraOf(clan);
  if (era >= 4) return null;
  const pop = getClanPeople(world, clan.id).length;
  const has = (pred: (b: BuildingInstance) => boolean) => world.grid.some((row) => row.some((t) =>
    !!t.building && t.building.clanId === clan.id && t.building.stage === 'complete' && pred(t.building)));
  const type = (...types: BuildingType[]) => (b: BuildingInstance) => types.includes(b.type);
  if (era === 1) {
    if (pop < 15) return `Needs 15 people (has ${pop})`;
    if (!hasFoodSurplus(clan, pop)) return 'Needs food to spare';
    if (!has(type('lumber_camp', 'quarry'))) return 'Needs a lumber camp or quarry';
    return null;
  }
  if (era === 2) {
    if (pop < 30) return `Needs 30 people (has ${pop})`;
    if (!has(type('schoolhouse'))) return 'Needs a schoolhouse';
    if (!has((b) => b.type === 'wall' && (b.wallTier ?? 1) >= 2)) return 'Needs stone walls';
    if (clan.stockpile.iron < 10 && !has(type('mine'))) return 'Needs iron';
    return null;
  }
  const held = world.year - (clan.eraSinceYear ?? world.year);
  if (held < ERA_3_MIN_YEARS) return `Needs ${ERA_3_MIN_YEARS - held} more years as a kingdom`;
  if (pop < 50) return `Needs 50 people (has ${pop})`;
  if (!has(type('scriptorium'))) return 'Needs a scriptorium';
  const castle = Object.values(world.settlements).some((s) => s.clanId === clan.id && s.stage === 'City');
  if (!castle) return 'Needs a stone castle (a seat grown into a City)';
  if (clan.stockpile.gold < 60) return 'Needs 60 gold';
  return null;
}

/** The era this clan has earned right now: its current era, or the next one once every milestone is met. */
export function earnedEra(world: WorldState, clan: Clan): Era {
  const era = eraOf(clan);
  return era < 4 && !nextEraProblem(world, clan) ? ((era + 1) as Era) : era;
}

/** Raise each clan to the era it has earned (never lower), announcing each new era. */
export function updateClanEras(world: WorldState) {
  for (const clan of Object.values(world.clans)) {
    if (!clan.alive) continue;
    const earned = earnedEra(world, clan);
    if (earned <= eraOf(clan)) continue;
    clan.era = earned;
    clan.eraSinceYear = world.year;
    const seat = Object.values(world.settlements).find((s) => s.clanId === clan.id);
    addEvent(world, {
      category: 'clan',
      title: `${clan.name} enters the ${ERA_NAMES[earned]} era`,
      description: `${clan.name} has grown enough to raise the works of the ${ERA_NAMES[earned]} era.`,
      clanId: clan.id,
      r: seat?.centerR,
      c: seat?.centerC,
    });
  }
}
