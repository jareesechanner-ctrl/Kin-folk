// Villagers' days have a purpose. Each person keeps an eight-day round, offset per person so a town is never
// all on the move at once:
//   working adults   five days at their work site, a day's errand in town, two days at home
//   children         at home, with a day playing on the plaza
//   elders           at home, with days at the temple, tavern or plaza
// "In town" is the market, temple or tavern when the town has one, else a paving stone of the plaza.
// Walks keep to the streets (see PathOptions.streets), so traffic runs home <-> work <-> town along the avenues.
import type { GridPoint } from './pathfinding';
import type { BuildingType, Person, Settlement, WorldState } from './types';

export type Errand = 'work' | 'town' | 'home';

export const ROUND_DAYS = 8;

function personHash(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Where this person's round puts them today. */
export function errandFor(p: Pick<Person, 'id' | 'job' | 'age'>, day: number): Errand {
  const slot = (day + personHash(p.id)) % ROUND_DAYS;
  if (p.job === 'child' || p.age < 16) return slot === 3 ? 'town' : 'home';
  if (p.job === 'elder') return slot === 2 || slot === 6 ? 'town' : 'home';
  if (slot < 5) return 'work';
  return slot === 5 ? 'town' : 'home';
}

const TOWN_SPOTS: BuildingType[] = ['market', 'temple', 'tavern'];

/** The spot in town this person heads for: a market, temple or tavern, else a tile of the plaza. */
export function townSpotFor(world: WorldState, p: Pick<Person, 'id' | 'clanId'>, town: Settlement): GridPoint {
  const h = personHash(p.id);
  const spots: GridPoint[] = [];
  for (let dr = -3; dr <= 3; dr++) {
    for (let dc = -3; dc <= 3; dc++) {
      const b = world.grid[town.centerR + dr]?.[town.centerC + dc]?.building;
      if (b && b.clanId === p.clanId && b.stage === 'complete' && TOWN_SPOTS.includes(b.type)) spots.push({ r: b.r, c: b.c });
    }
  }
  if (spots.length && h % 3 !== 0) return spots[h % spots.length];
  const plaza: GridPoint[] = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const t = world.grid[town.centerR + dr]?.[town.centerC + dc];
      if ((dr || dc) && t?.building?.type === 'road') plaza.push({ r: t.r, c: t.c });
    }
  }
  return plaza.length ? plaza[(h >>> 3) % plaza.length] : { r: town.centerR, c: town.centerC };
}
