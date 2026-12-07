// Story beats: each of the ten world stories has its own early-game beat (Summer of Year 3) and mid-game beat
// (Summer of Year 12). Each fires once per world, acts on the actual clans and map, and is recorded in
// world.storyBeats so saves never repeat it.
import { addEvent, createPerson, getClanPeople } from './people';
import { adjustRelationReason, declareWar, getRelation } from './diplomacy';
import type { SeededRNG } from './rng';
import type { Clan, Settlement, StorySeedId, WorldState } from './types';

export const EARLY_BEAT_YEAR = 3;
export const MID_BEAT_YEAR = 12;

type Beat = (world: WorldState, rng: SeededRNG) => void;

const alive = (w: WorldState) => Object.values(w.clans).filter((c) => c.alive);
const seat = (w: WorldState, clan: Clan): Settlement | undefined =>
  Object.values(w.settlements).find((s) => s.clanId === clan.id && s.isCapital) ??
  Object.values(w.settlements).find((s) => s.clanId === clan.id);
const pop = (w: WorldState, clan: Clan) => getClanPeople(w, clan.id).length;
const bySize = (w: WorldState) => alive(w).sort((a, b) => pop(w, b) - pop(w, a));

/** The clan whose seat lies nearest a mountain massif. */
function nearestToMassif(w: WorldState): Clan | null {
  const peaks = w.grid.flat().filter((t) => t.terrain === 'mountains');
  let best: Clan | null = null, bestD = Infinity;
  for (const clan of alive(w)) {
    const s = seat(w, clan);
    if (!s) continue;
    const d = Math.min(...peaks.map((t) => Math.hypot(t.r - s.centerR, t.c - s.centerC)));
    if (d < bestD) { bestD = d; best = clan; }
  }
  return best;
}

function at(w: WorldState, clan: Clan) {
  const s = seat(w, clan);
  return { clanId: clan.id, r: s?.centerR, c: s?.centerC };
}

function newcomers(w: WorldState, clan: Clan, n: number, rng: SeededRNG, why: string, job?: 'scholar') {
  const s = seat(w, clan);
  if (!s) return;
  for (let i = 0; i < n; i++) {
    createPerson(w, { clan, settlement: s, age: 18 + rng.int(0, 12), job, history: [why] }, rng);
  }
}

const BEATS: Record<StorySeedId, { early: Beat; mid: Beat }> = {
  iron_valley: {
    early: (w) => {
      const c = nearestToMassif(w);
      if (!c) return;
      c.stockpile.iron += 20;
      for (const o of alive(w)) if (o.id !== c.id) adjustRelationReason(getRelation(w, c.id, o.id), 'Envy of the ore seam', -8);
      addEvent(w, { category: 'world', title: `${c.name} finds an ore seam`, description: `Miners of ${c.name} broke into a rich iron seam in the valley's only massif. Every other clan noticed.`, ...at(w, c) });
    },
    mid: (w) => {
      const holder = alive(w).find((c) => w.grid.some((row) => row.some((t) => t.building?.clanId === c.id && t.building.type === 'mine' && t.building.stage === 'complete')));
      if (!holder) return;
      for (const o of alive(w)) {
        if (o.id === holder.id) continue;
        if (o.stockpile.gold >= 10) { o.stockpile.gold -= 10; holder.stockpile.gold += 10; }
        else adjustRelationReason(getRelation(w, holder.id, o.id), 'Unpaid iron toll', -15);
      }
      addEvent(w, { category: 'diplomacy', title: `${holder.name} levies the Iron Toll`, description: `${holder.name} now charges every clan for passage to the valley's mines. Those who cannot pay remember it.`, ...at(w, holder) });
    },
  },
  red_ford_crowns: {
    early: (w) => {
      const [a, b] = bySize(w);
      if (!a || !b) return;
      adjustRelationReason(getRelation(w, a.id, b.id), 'Ford toll dispute', -15);
      addEvent(w, { category: 'diplomacy', title: 'The ford toll dispute', description: `${a.name} and ${b.name} both claim the tolls of the great stone ford.`, ...at(w, a) });
    },
    mid: (w) => {
      const [a, b] = bySize(w);
      if (!a || !b) return;
      const rel = getRelation(w, a.id, b.id);
      if (rel.opinion > 0) {
        adjustRelationReason(rel, 'The bridge wedding', 25);
        addEvent(w, { category: 'diplomacy', title: 'The bridge wedding', description: `${a.name} and ${b.name} sealed the ford with a wedding held on the bridge itself.`, ...at(w, a) });
      } else {
        declareWar(w, a.id, b.id, 'The Two Crowns of Red Ford');
      }
    },
  },
  long_winter: {
    early: (w) => {
      for (const c of alive(w)) c.stockpile.food = Math.round(c.stockpile.food * 0.85);
      addEvent(w, { category: 'world', title: 'An early frost', description: 'Frost came in high summer and blackened part of every harvest in the valley.' });
    },
    mid: (w) => {
      for (const c of alive(w)) { c.stockpile.food += 40; c.moraleBonusDays = Math.max(c.moraleBonusDays, 60); }
      addEvent(w, { category: 'world', title: 'The Great Thaw', description: 'The long winters break at last. Granaries fill and every clan holds a thaw feast.' });
    },
  },
  wolf_timberlands: {
    early: (w) => {
      const den = w.grid.flat().find((t) => t.terrain === 'forest' && !t.building);
      if (!den) return;
      (w.creatures ??= []).push({ id: `crt-story-${w.totalDays}`, kind: 'direwolf', role: 'predator', r: den.r, c: den.c, homeR: den.r, homeC: den.c, targetR: den.r, targetC: den.c, state: 'patrolling', hp: 90, maxHp: 90, facing: 1, leaveDay: w.totalDays + 60 });
      addEvent(w, { category: 'world', title: 'The pack leader howls', description: `Woodcutters found tracks the size of a shield near (${den.r}, ${den.c}). A direwolf leads the packs now.`, r: den.r, c: den.c });
    },
    mid: (w) => {
      const hunter = alive(w).sort((a, b) => getClanPeople(w, b.id).filter((p) => p.job === 'warrior').length - getClanPeople(w, a.id).filter((p) => p.job === 'warrior').length)[0];
      if (!hunter) return;
      w.creatures = (w.creatures ?? []).filter((c) => c.role !== 'predator');
      hunter.stockpile.food += 20;
      hunter.moraleBonusDays = Math.max(hunter.moraleBonusDays, 45);
      addEvent(w, { category: 'world', title: `${hunter.name}'s wolfsbane hunt`, description: `${hunter.name}'s hunters swept the timberlands with torches and wolfsbane. The woods are quiet for now.`, ...at(w, hunter) });
    },
  },
  floodplain_saga: {
    early: (w) => {
      let n = 0;
      for (const t of w.grid.flat()) {
        if (t.building?.type !== 'farm') continue;
        const wet = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dr, dc]) => w.grid[t.r + dr]?.[t.c + dc]?.terrain === 'river');
        if (wet) { t.disasterEffect = { type: 'flood', daysLeft: 6 }; n++; }
      }
      addEvent(w, { category: 'world', title: 'The spring flood', description: `The braided rivers burst their banks; ${n} riverside fields lie under water.` });
    },
    mid: (w) => {
      const docked = alive(w).filter((c) => w.grid.some((row) => row.some((t) => t.building?.clanId === c.id && t.building.type === 'docks')));
      for (const c of docked) c.stockpile.clay += 30;
      if (docked.length) addEvent(w, { category: 'clan', title: 'The clay barons', description: `Barges heavy with river clay make ${docked.map((c) => c.name).join(' and ')} rich.`, ...at(w, docked[0]) });
    },
  },
  scholars_awakening: {
    early: (w, rng) => {
      const c = alive(w).sort((a, b) => (b.culture.values === 'Knowledge' ? 1 : 0) - (a.culture.values === 'Knowledge' ? 1 : 0))[0];
      if (!c) return;
      newcomers(w, c, 1, rng, `Arrived as a wandering scholar in Y${w.year}.`, 'scholar');
      addEvent(w, { category: 'clan', title: `A wandering scholar joins ${c.name}`, description: `A scholar with a satchel of old scrolls asked to stay in ${seat(w, c)?.name ?? c.name}.`, ...at(w, c) });
    },
    mid: (w) => {
      const c = alive(w).find((x) => w.grid.some((row) => row.some((t) => t.building?.clanId === x.id && (t.building.type === 'scriptorium' || t.building.type === 'schoolhouse') && t.building.stage === 'complete')));
      if (!c) return;
      c.reputation = Math.min(100, c.reputation + 15);
      c.stockpile.gold += 40;
      addEvent(w, { category: 'clan', title: `${c.name} wins the Great Debate`, description: `Scholars from every clan gathered at ${seat(w, c)?.name}; ${c.name}'s masters carried the day.`, ...at(w, c) });
    },
  },
  high_crag_gold: {
    early: (w) => {
      const c = nearestToMassif(w);
      if (!c) return;
      c.stockpile.gold += 25;
      addEvent(w, { category: 'world', title: `${c.name} sees a gold glint`, description: `A shepherd of ${c.name} came down from High Crag with a nugget the size of a thumb.`, ...at(w, c) });
    },
    mid: (w, rng) => {
      const c = alive(w).find((x) => w.grid.some((row) => row.some((t) => t.building?.clanId === x.id && t.building.type === 'mine'))) ?? nearestToMassif(w);
      if (!c) return;
      newcomers(w, c, 2, rng, `Came for the High Crag gold rush in Y${w.year}.`);
      addEvent(w, { category: 'world', title: 'The High Crag gold rush', description: `Prospectors pour into ${c.name}'s lands, picks over their shoulders.`, ...at(w, c) });
    },
  },
  broken_oath: {
    early: (w) => {
      const [a, b] = bySize(w);
      if (!a || !b) return;
      adjustRelationReason(getRelation(w, a.id, b.id), 'The old oath recalled', -20);
      addEvent(w, { category: 'diplomacy', title: 'The broken oath remembered', description: `A bard sang of the old betrayal between ${a.name} and ${b.name}. Neither hall laughed.`, ...at(w, a) });
    },
    mid: (w) => {
      const [a, b] = bySize(w);
      if (!a || !b) return;
      const rel = getRelation(w, a.id, b.id);
      if (rel.opinion > -10) {
        adjustRelationReason(rel, 'Oath-mending feast', 30);
        addEvent(w, { category: 'diplomacy', title: 'The oath is mended', description: `${a.name} and ${b.name} shared salt and bread and swore the old oath anew.`, ...at(w, a) });
      } else {
        declareWar(w, a.id, b.id, 'The Broken Oath');
      }
    },
  },
  dragons_shadow: {
    early: (w) => {
      for (const c of alive(w)) c.moraleBonusDays = 0;
      addEvent(w, { category: 'world', title: 'The wyrm wakes', description: 'The dragon of the high crags woke from its summer sleep. Every clan banks its fires.' });
    },
    mid: (w) => {
      const dragon = w.creatures?.find((c) => c.kind === 'dragon');
      const hero = bySize(w)[0];
      if (!dragon || !hero) return;
      dragon.hp -= 120;
      const slain = dragon.hp <= 0;
      hero.reputation = Math.min(100, hero.reputation + (slain ? 30 : 10));
      addEvent(w, { category: 'world', title: slain ? `${hero.name} slays the dragon` : `${hero.name} wounds the dragon`,
        description: slain ? `${hero.name}'s champions climbed the crag and brought the wyrm down.` : `${hero.name}'s champions drove spears into the wyrm; it fled to its peak, bleeding.`, ...at(w, hero) });
    },
  },
  frontier_pioneers: {
    early: (w) => {
      for (const c of alive(w)) { c.stockpile.wood += 20; c.stockpile.stone += 10; }
      addEvent(w, { category: 'world', title: 'The frontier grant', description: 'Supply wagons from the old country bring every pioneer clan timber and cut stone.' });
    },
    mid: (w, rng) => {
      const small = bySize(w).at(-1);
      if (!small) return;
      newcomers(w, small, 3, rng, `Came west on the pioneer wagons in Y${w.year}.`);
      addEvent(w, { category: 'world', title: `Pioneer wagons reach ${small.name}`, description: `Three families of pioneers settled with ${small.name}, the smallest clan on the frontier.`, ...at(w, small) });
    },
  },
};

/** Fire the story's early or mid beat when its year comes round (called each season). */
export function stepStoryBeats(world: WorldState, rng: SeededRNG) {
  const story = world.storySeed;
  if (!story || world.season !== 'Summer' || !BEATS[story]) return;
  world.storyBeats ??= [];
  for (const [phase, year] of [['early', EARLY_BEAT_YEAR], ['mid', MID_BEAT_YEAR]] as const) {
    const key = `${story}:${phase}`;
    if (world.year >= year && !world.storyBeats.includes(key)) {
      world.storyBeats.push(key);
      BEATS[story][phase](world, rng);
    }
  }
}
