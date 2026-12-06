import { updateSettlementStages, updateTerritory } from './buildings';
import { addEvent, getClanPeople, nextId } from './people';
import { SeededRNG } from './rng';
import { Clan, WorldState } from './types';

export function checkBreakaways(world: WorldState, rng: SeededRNG, unionSourceId?: string) {
  for (const town of Object.values(world.settlements)) {
    const parent = world.clans[town.clanId];
    if (!parent?.alive || town.isCapital) continue;
    const residents = getClanPeople(world, parent.id).filter(person => person.settlementId === town.id);
    const formerIds = new Set(residents.map(person => person.displacedFromClanId));
    for (const id of formerIds) {
      if (!id || (unionSourceId && id !== unionSourceId)) continue;
      const former = world.clans[id];
      if (!former) continue;
      const defectors = residents.filter(person => person.displacedFromClanId === id &&
        (unionSourceId ? !person.traits.includes('Loyal') : person.happiness < 50));
      const leader = defectors.find(person => person.age >= 16);
      const risk = (100 - former.temperament.loyalty + former.temperament.aggression) / 200;
      if (!leader || defectors.length < 3 || defectors.length * 2 < residents.length ||
          !rng.chance(risk * (unionSourceId ? 0.55 : 0.19))) continue;

      const rebel: Clan = {
        ...structuredClone(former),
        id: nextId(world, 'clan'), name: `${former.name} Breakaway`, alive: true,
        absorbedByClanId: undefined, vassalOfClanId: null, leaderId: leader.id,
        foundedYear: world.year, thinking: [], popHistory: [], yearlyStats: [],
        yearlyFoodProduced: 0, warsFought: 0, warsWon: 0,
        dynasty: [{ personId: leader.id, name: leader.name, startYear: world.year, title: 'Breakaway Chief' }],
      };
      for (const key of Object.keys(rebel.stockpile) as (keyof Clan['stockpile'])[]) {
        rebel.stockpile[key] = parent.stockpile[key] * 0.18;
        parent.stockpile[key] -= rebel.stockpile[key];
      }
      world.clans[rebel.id] = rebel;
      town.clanId = rebel.id;
      town.isCapital = true;
      for (const row of world.grid) for (const tile of row) {
        if (tile.building?.settlementId === town.id) tile.building.clanId = rebel.id;
        if (tile.settlementId === town.id && tile.clearingTask?.clanId === parent.id) {
          tile.clearingTask.clanId = rebel.id;
        }
      }
      for (const person of residents) {
        const joins = defectors.includes(person);
        if (joins) {
          person.clanId = rebel.id;
          person.displacedFromClanId = undefined;
          person.happiness = Math.max(50, person.happiness);
        } else {
          const refuge = Object.values(world.settlements).find(s => s.clanId === parent.id);
          if (!refuge) continue;
          person.settlementId = refuge.id;
          person.homeTile = { r: refuge.centerR, c: refuge.centerC };
          person.workTile = null;
        }
      }
      const title = `${town.name} breaks away`;
      const text = `${leader.name} led ${defectors.length} people out of ${parent.name} and raised the banner of ${rebel.name}.`;
      addEvent(world, { category: 'clan', title, description: text, clanId: rebel.id, r: town.centerR, c: town.centerC });
      world.chronicle.unshift({
        id: nextId(world, 'chr'), year: world.year, season: world.season,
        title, text, facts: [text], clanIds: [parent.id, rebel.id], type: 'major_event',
      });
      updateSettlementStages(world);
      updateTerritory(world);
      return;
    }
  }
}
