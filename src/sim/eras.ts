// Four eras of civilisation, earned by each clan rather than unlocked all at once.
//   1 Settlement       thatch huts, farms, lumber camps, militia, timber palisades
//   2 Town & Craft     quarries and mines, smithy, market, workshop, tavern, temple, stone walls, gatehouses
//   3 Kingdom & Siege  great halls and castles, monuments, the highest walls, cavalry and siege engines
//   4 High / Arcane    the realm's wonders (spells, mythic beasts and modern works: art and systems to come)
// A clan's era only ever rises. Milestones:
//   Era 2: one of its settlements has grown into a Village
//   Era 3: a Town with a finished smithy
//   Era 4: a City with a finished temple or monument
import { STAGE_ORDER } from './constants';
import { addEvent } from './people';
import type { BuildingType, Clan, WorldState } from './types';

export type Era = 1 | 2 | 3 | 4;

export const ERA_NAMES: Record<Era, string> = {
  1: 'Settlement',
  2: 'Town & Craft',
  3: 'Kingdom & Siege',
  4: 'High & Arcane',
};

const BUILDING_ERA: Partial<Record<BuildingType, Era>> = {
  quarry: 2, mine: 2, smithy: 2, market: 2, workshop: 2, tavern: 2, temple: 2, gatehouse: 2, schoolhouse: 2,
  scriptorium: 3, monument: 3,
};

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
export function maxWallTier(clan: Pick<Clan, 'era'>): 1 | 2 | 3 {
  const era = eraOf(clan);
  return era >= 3 ? 3 : era >= 2 ? 2 : 1;
}

/** Cavalry and siege engines belong to the Kingdom & Siege era. */
export function canFieldCavalry(clan: Pick<Clan, 'era'>): boolean {
  return eraOf(clan) >= 3;
}
export const canFieldSiegeEngines = canFieldCavalry;

/** The era this clan has earned from its settlements and buildings right now. */
export function earnedEra(world: WorldState, clan: Clan): Era {
  const towns = Object.values(world.settlements).filter((s) => s.clanId === clan.id);
  const best = Math.max(-1, ...towns.map((s) => STAGE_ORDER[s.stage]));
  const has = (types: BuildingType[]) => world.grid.some((row) => row.some((t) =>
    t.building?.clanId === clan.id && t.building.stage === 'complete' && types.includes(t.building.type)));
  if (best >= STAGE_ORDER.City && has(['temple', 'monument', 'scriptorium'])) return 4;
  if (best >= STAGE_ORDER.Town && (has(['smithy']) || (has(['schoolhouse']) && has(['market', 'workshop'])))) return 3;
  if (best >= STAGE_ORDER.Village || has(['schoolhouse'])) return 2;
  return 1;
}

/** Raise each clan to the era it has earned (never lower), announcing each new era. */
export function updateClanEras(world: WorldState) {
  for (const clan of Object.values(world.clans)) {
    if (!clan.alive) continue;
    const earned = earnedEra(world, clan);
    if (earned <= eraOf(clan)) continue;
    clan.era = earned;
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
