// Story beats: each of the ten world stories plays out in four chapters, in the Summer of Years 3, 7, 12 and 20.
// Each chapter fires once per world, reads the actual clans and map (who is at war, who holds the mines, who is
// starving) and branches on them, so something always happens and it changes the world. Chapters are recorded
// in world.storyBeats (so saves never repeat them) and world.storyLog (for the story banner).
import { addEvent, createPerson, getClanPeople } from './people';
import { adjustRelationReason, declareWar, getRelation, makePeace, WAR_REST_DAYS } from './diplomacy';
import { SPENT_FIGHTERS } from './warGoals';
import { findGridPath } from './pathfinding';
import type { SeededRNG } from './rng';
import type { Clan, Settlement, StorySeedId, WorldState } from './types';

export const EARLY_BEAT_YEAR = 3;
export const TURN_BEAT_YEAR = 7;
export const MID_BEAT_YEAR = 12;
export const FINALE_BEAT_YEAR = 20;
const CHAPTERS = [['early', EARLY_BEAT_YEAR], ['turn', TURN_BEAT_YEAR], ['mid', MID_BEAT_YEAR], ['finale', FINALE_BEAT_YEAR]] as const;
type Phase = typeof CHAPTERS[number][0];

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

const rel = (w: WorldState, a: Clan, b: Clan) => getRelation(w, a.id, b.id);
const atWar = (w: WorldState, a: Clan, b: Clan) => ['war', 'blood_feud'].includes(rel(w, a, b).state);
const fighters = (w: WorldState, c: Clan) => getClanPeople(w, c.id).filter((p) => p.age >= 16 && p.age <= 55).length;
const owns = (w: WorldState, c: Clan, types: string[]) =>
  w.grid.flat().filter((t) => t.building?.clanId === c.id && t.building.stage === 'complete' && types.includes(t.building.type)).length;
const landOf = (w: WorldState, c: Clan) => w.grid.flat().filter((t) => t.ownerClanId === c.id).length;
const cheer = (c: Clan, days: number, bonus = 6) => { c.moraleBonus = Math.max(c.moraleBonus, bonus); c.moraleBonusDays = Math.max(c.moraleBonusDays, days); };
const gloom = (c: Clan, days: number) => { c.moraleBonus = -6; c.moraleBonusDays = Math.max(c.moraleBonusDays, days); };
/** A story war, if the claimant can fight one: not under a peace treaty, not bled dry, not resting from the last. */
function storyWar(w: WorldState, a: Clan, b: Clan, reason: string) {
  const r = rel(w, a, b);
  if (atWar(w, a, b) || r.treaties.some((t) => t.type === 'peace') || fighters(w, a) < SPENT_FIGHTERS ||
      w.totalDays - (a.lastWarEndDay ?? -Infinity) < WAR_REST_DAYS) {
    adjustRelationReason(r, reason, -10);
    return;
  }
  declareWar(w, a.id, b.id, reason);
  // A story's war is fought to settle a quarrel, not to wipe a clan out
  if (r.warGoal?.kind === 'conquest') Object.assign(r.warGoal, { kind: 'humble', needed: 2, label: 'Humble them in battle' });
}
const ev = (w: WorldState, clan: Clan | null, category: 'world' | 'diplomacy' | 'clan', title: string, description: string) =>
  addEvent(w, { category, title, description, ...(clan ? at(w, clan) : {}) });

/** Chapter two (Year 7) and the finale (Year 20) of every story; and what the mid chapter does if its first plan fails. */
const MORE: Record<StorySeedId, { turn: Beat; finale: Beat; midElse?: Beat }> = {
  iron_valley: {
    turn: (w) => {
      const byIron = alive(w).sort((a, b) => b.stockpile.iron - a.stockpile.iron);
      const rich = byIron[0], poor = byIron.at(-1);
      if (!rich || !poor || rich === poor) return;
      if (rel(w, rich, poor).opinion >= 0) {
        const share = Math.min(15, Math.floor(rich.stockpile.iron / 3));
        rich.stockpile.iron -= share; poor.stockpile.iron += share; rich.stockpile.gold += share * 2;
        adjustRelationReason(rel(w, rich, poor), 'The ore pact', 20);
        ev(w, rich, 'diplomacy', 'The ore pact', `${rich.name} agreed to sell ${poor.name} ${share} iron a year from the massif. The valley breathes easier.`);
      } else {
        ev(w, poor, 'diplomacy', 'The Ore War begins', `${poor.name}'s smiths have no iron and ${rich.name} will not sell. ${poor.name} takes up spears to win the mountain.`);
        storyWar(w, poor, rich, 'The Ore War');
      }
    },
    midElse: (w) => {
      const c = nearestToMassif(w);
      if (!c) return;
      c.stockpile.stone += 30;
      ev(w, c, 'world', `${c.name} stakes the massif`, `No clan has opened a mine yet; ${c.name} drives its boundary stones up the mountain's flank.`);
    },
    finale: (w) => {
      const lord = alive(w).sort((a, b) => owns(w, b, ['mine', 'quarry']) - owns(w, a, ['mine', 'quarry']) || b.stockpile.iron - a.stockpile.iron)[0];
      if (!lord) return;
      const peace = alive(w).every((a) => alive(w).every((b) => a === b || !atWar(w, a, b)));
      if (peace) {
        for (const a of alive(w)) for (const b of alive(w)) if (a.id < b.id) adjustRelationReason(rel(w, a, b), 'The Valley Compact', 15);
        ev(w, lord, 'diplomacy', 'The Valley Compact', `The clans swore to share the massif's ore in peace. ${lord.name} keeps the mines, the others the roads to them.`);
      } else {
        lord.reputation = Math.min(100, lord.reputation + 20);
        lord.weaponProgress = (lord.weaponProgress || 0) + 40;
        for (const o of alive(w)) if (o !== lord) adjustRelationReason(rel(w, lord, o), 'Lord of the Massif', -10);
        ev(w, lord, 'world', `${lord.name}, Lord of the Massif`, `${lord.name} holds the mountain and its forges ring day and night. The other clans must buy their iron or take it.`);
      }
    },
  },
  red_ford_crowns: {
    turn: (w) => {
      const [a, b] = bySize(w);
      if (!a || !b) return;
      const bridger = [a, b].sort((x, y) => owns(w, y, ['bridge']) - owns(w, x, ['bridge']))[0];
      const other = bridger === a ? b : a;
      if (owns(w, bridger, ['bridge']) > 0) {
        bridger.stockpile.gold += 25;
        adjustRelationReason(rel(w, a, b), 'Tolls on the ford', -10);
        ev(w, bridger, 'diplomacy', `${bridger.name} tolls the ford`, `Every cart from ${other.name} that crosses ${bridger.name}'s bridge now pays a toll. ${other.name} pays, and counts.`);
      } else {
        adjustRelationReason(rel(w, a, b), 'Banners on the ford', -10);
        cheer(a, 40); cheer(b, 40);
        ev(w, a, 'diplomacy', 'Banners on the ford', `${a.name} and ${b.name} raised their banners on opposite banks of the ford and drilled in sight of each other.`);
      }
    },
    finale: (w) => {
      const [a, b] = bySize(w);
      if (!a) return;
      if (!b) {
        a.reputation = Math.min(100, a.reputation + 30); cheer(a, 90, 8);
        ev(w, a, 'world', 'One crown at Red Ford', `Only ${a.name} remains of the two crowns. Its chief is hailed lord of both banks.`);
      } else if (['allied', 'friendly'].includes(rel(w, a, b).state)) {
        cheer(a, 90, 8); cheer(b, 90, 8);
        adjustRelationReason(rel(w, a, b), 'The twin crowns', 15);
        ev(w, a, 'diplomacy', 'The twin crowns', `${a.name} and ${b.name} crowned their heirs together on the bridge: two crowns, one ford.`);
      } else if (atWar(w, a, b) && Math.min(fighters(w, a), fighters(w, b)) < 12) {
        makePeace(w, a.id, b.id);
        ev(w, a, 'diplomacy', 'The exhausted crowns', `Neither ${a.name} nor ${b.name} has the spears to finish it. They make peace at the ford, bitterly.`);
      } else if (!atWar(w, a, b)) {
        ev(w, a, 'diplomacy', 'The last war of the crowns', `${a.name} means to wear both crowns. War comes to the ford.`);
        storyWar(w, a, b, 'The Two Crowns of Red Ford');
      } else {
        ev(w, a, 'diplomacy', 'The crowns fight on', `The war of ${a.name} and ${b.name} has lasted a generation. Children born to it carry spears now.`);
      }
    },
  },
  long_winter: {
    turn: (w) => {
      const fed = alive(w).map((c) => ({ c, per: c.stockpile.food / Math.max(1, getClanPeople(w, c.id).length) })).sort((x, y) => y.per - x.per);
      const rich = fed[0]?.c, poor = fed.at(-1)?.c;
      if (!rich || !poor || rich === poor) return;
      if (rel(w, rich, poor).opinion >= -10) {
        const gift = Math.min(60, Math.floor(rich.stockpile.food * 0.15));
        rich.stockpile.food -= gift; poor.stockpile.food += gift;
        adjustRelationReason(rel(w, rich, poor), 'The grain gift', 20);
        ev(w, rich, 'diplomacy', 'The grain gift', `In the hungriest winter yet, ${rich.name} sent ${gift} sacks of grain over the snow to ${poor.name}.`);
      } else {
        adjustRelationReason(rel(w, rich, poor), 'Hoarded grain', -15);
        gloom(poor, 60);
        ev(w, poor, 'diplomacy', 'Hoarded grain', `${poor.name} begged grain of ${rich.name} and was turned away at the gate. ${poor.name} will not forget it.`);
        if (poor.temperament.aggression >= 50) storyWar(w, poor, rich, 'Hungry border raid');
      }
    },
    finale: (w) => {
      const keeper = bySize(w)[0];
      if (!keeper) return;
      for (const c of alive(w)) { c.stockpile.food += 30; cheer(c, 60); }
      keeper.reputation = Math.min(100, keeper.reputation + 20);
      ev(w, keeper, 'world', 'Keepers of the Hearth', `The winters are mild now. The valley names ${keeper.name}, whose hearths never went cold, the Keepers of the Hearth.`);
    },
  },
  wolf_timberlands: {
    turn: (w) => {
      const c = alive(w).sort((a, b) => getClanPeople(w, b.id).filter((p) => p.job === 'woodcutter').length - getClanPeople(w, a.id).filter((p) => p.job === 'woodcutter').length)[0];
      const s = c && seat(w, c);
      if (!c || !s) return;
      const den = w.grid.flat().filter((t) => t.terrain === 'forest' && !t.building)
        .sort((x, y) => Math.hypot(x.r - s.centerR, x.c - s.centerC) - Math.hypot(y.r - s.centerR, y.c - s.centerC))[0];
      if (!den) return;
      for (let i = 0; i < 3; i++) {
        (w.creatures ??= []).push({ id: `crt-story-${w.totalDays}-${i}`, kind: i === 0 ? 'direwolf' : 'wolf', role: 'predator', r: den.r, c: den.c, homeR: den.r, homeC: den.c,
          targetR: den.r, targetC: den.c, state: 'patrolling', hp: i === 0 ? 90 : 40, maxHp: i === 0 ? 90 : 40, facing: 1, leaveDay: w.totalDays + 90 });
      }
      gloom(c, 45);
      ev(w, c, 'world', 'The woods strike back', `${c.name} felled the old groves too fast. A new pack, led by a direwolf, has come for its woodcutters.`);
    },
    finale: (w) => {
      const hunter = Object.values(w.people).filter((p) => p.alive && w.clans[p.clanId]?.alive).sort((a, b) => b.kills - a.kills)[0];
      if (!hunter) return;
      const clan = w.clans[hunter.clanId];
      if (hunter.kills >= 5) {
        hunter.isNotable = true; hunter.notableTitle = 'Wolfslayer';
        hunter.history.push(`Named the Wolfslayer of the timberlands (Y${w.year}).`);
        clan.reputation = Math.min(100, clan.reputation + 15); cheer(clan, 60);
        ev(w, clan, 'world', `${hunter.name} the Wolfslayer`, `${hunter.name} of ${clan.name} has slain ${hunter.kills} beasts. The packs keep to the deep woods now.`);
      } else {
        for (const c of alive(w)) c.stockpile.wood = Math.max(0, c.stockpile.wood - 15);
        ev(w, null, 'world', 'The woods keep their own', 'No hunter has tamed the timberlands. The clans cut only the edges of the forest and leave the deep woods to the wolves.');
      }
    },
  },
  floodplain_saga: {
    turn: (w) => {
      const [a, b] = bySize(w);
      if (!a || !b) return;
      const sa = seat(w, a), sb = seat(w, b);
      const joined = sa && sb && findGridPath(w, sa.centerR, sa.centerC, sb.centerR, sb.centerC, { moverClanId: a.id }).length > 0;
      if (!joined) {
        for (const c of [a, b]) { c.stockpile.wood += 30; c.stockpile.stone += 15; }
        adjustRelationReason(rel(w, a, b), "Bridge-builders' pact", 10);
        ev(w, a, 'diplomacy', "The bridge-builders' pact", `${a.name} and ${b.name} live on islands between the channels. They pool timber and stone to bridge the water between them.`);
      } else {
        let n = 0;
        for (const t of w.grid.flat()) if (t.building?.type === 'farm' && [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dr, dc]) => w.grid[t.r + dr]?.[t.c + dc]?.terrain === 'river')) {
          t.disasterEffect = { type: 'flood', daysLeft: 6 }; n++;
        }
        ev(w, null, 'world', 'The second flood', `The channels rose again; ${n} riverside fields drowned. The clans that built away from the water are glad of it.`);
      }
    },
    midElse: (w) => {
      const c = bySize(w)[0];
      if (!c) return;
      c.stockpile.clay += 20;
      ev(w, c, 'clan', 'Clay on the banks', `With no barges on the water yet, ${c.name}'s potters dig the riverbanks by hand.`);
    },
    finale: (w) => {
      const lord = alive(w).sort((a, b) => owns(w, b, ['docks', 'bridge']) - owns(w, a, ['docks', 'bridge']))[0];
      if (!lord) return;
      lord.stockpile.gold += 50; lord.reputation = Math.min(100, lord.reputation + 20);
      ev(w, lord, 'world', `${lord.name}, Lords of the Delta`, `${lord.name}'s bridges and wharves carry the delta's trade. Every barge pays its due at their quays.`);
    },
  },
  scholars_awakening: {
    turn: (w) => {
      const sage = alive(w).sort((a, b) => getClanPeople(w, b.id).filter((p) => p.job === 'scholar').length - getClanPeople(w, a.id).filter((p) => p.job === 'scholar').length)[0];
      if (!sage) return;
      sage.weaponProgress = (sage.weaponProgress || 0) + 30;
      const zealot = alive(w).filter((c) => c !== sage).sort((a, b) => a.temperament.openness - b.temperament.openness)[0];
      if (zealot) adjustRelationReason(rel(w, sage, zealot), 'Heresy of the scholars', -15);
      ev(w, sage, 'clan', 'The forbidden texts', `${sage.name}'s scholars translated the old texts on metal and fire.${zealot ? ` ${zealot.name}'s elders call it heresy.` : ''}`);
    },
    midElse: (w, rng) => {
      const c = bySize(w)[0];
      if (!c) return;
      newcomers(w, c, 1, rng, `Came to teach in Y${w.year}.`, 'scholar');
      ev(w, c, 'clan', 'A debate without a hall', `No clan has a school to host the Great Debate. A master scholar settles with ${c.name} to build one.`);
    },
    finale: (w) => {
      const c = alive(w).sort((a, b) => (b.era ?? 1) - (a.era ?? 1) || b.reputation - a.reputation)[0];
      if (!c) return;
      c.reputation = Math.min(100, c.reputation + 25); c.stockpile.gold += 40;
      ev(w, c, 'world', 'The Age of Letters', `${c.name} leads the valley into a new age. Its scribes write the chronicle the other clans now read.`);
    },
  },
  high_crag_gold: {
    turn: (w) => {
      const holder = alive(w).sort((a, b) => b.stockpile.gold - a.stockpile.gold)[0];
      const jumper = holder && alive(w).filter((c) => c !== holder).sort((a, b) => b.temperament.aggression - a.temperament.aggression)[0];
      if (!holder || !jumper) return;
      adjustRelationReason(rel(w, holder, jumper), 'Claim jumpers', -20);
      ev(w, jumper, 'diplomacy', 'Claim jumpers', `Prospectors of ${jumper.name} were caught digging on ${holder.name}'s claims on High Crag.`);
      if (jumper.temperament.aggression >= 60) storyWar(w, jumper, holder, 'The High Crag claims');
    },
    finale: (w) => {
      const rich = alive(w).sort((a, b) => b.stockpile.gold - a.stockpile.gold)[0];
      if (!rich) return;
      if (rich.stockpile.gold >= 150) {
        rich.reputation = Math.min(100, rich.reputation + 25); cheer(rich, 90, 8);
        ev(w, rich, 'world', 'The Golden Hall', `${rich.name} roofed its hall in High Crag gold. Envoys come from every clan just to see it.`);
      } else {
        for (const c of alive(w)) gloom(c, 30);
        ev(w, null, 'world', 'The vein runs dry', 'The High Crag vein is worked out. The prospectors drift away and the clans go back to their fields.');
      }
    },
  },
  broken_oath: {
    turn: (w) => {
      const [a, b] = bySize(w);
      if (!a || !b) return;
      if (rel(w, a, b).opinion < 0) {
        adjustRelationReason(rel(w, a, b), 'The slain envoy', -20);
        gloom(b, 45);
        ev(w, a, 'diplomacy', 'The slain envoy', `An envoy of ${b.name} was found dead on ${a.name}'s road. Each clan blames the other.`);
      } else {
        adjustRelationReason(rel(w, a, b), 'Hostages exchanged', 15);
        ev(w, a, 'diplomacy', 'Hostages exchanged', `${a.name} and ${b.name} fostered each other's children, as the old oath once required.`);
      }
    },
    finale: (w) => {
      const [a, b] = bySize(w);
      if (!a || !b) return;
      if (['allied', 'friendly'].includes(rel(w, a, b).state) || rel(w, a, b).opinion >= 30) {
        adjustRelationReason(rel(w, a, b), 'Oath-brothers again', 25);
        cheer(a, 90, 8); cheer(b, 90, 8);
        ev(w, a, 'diplomacy', 'Oath-brothers again', `${a.name} and ${b.name} are oath-brothers once more. The bards have stopped singing of the betrayal.`);
      } else {
        adjustRelationReason(rel(w, a, b), 'The feud passes on', -10);
        ev(w, a, 'diplomacy', 'The feud passes to the children', `The ones who broke the oath are dead, but ${a.name} and ${b.name} teach their children to hate anyway.`);
      }
    },
  },
  dragons_shadow: {
    turn: (w) => {
      const rich = alive(w).sort((a, b) => b.stockpile.food - a.stockpile.food)[0];
      if (!rich) return;
      const taken = Math.floor(rich.stockpile.food * 0.15);
      rich.stockpile.food -= taken; gloom(rich, 60);
      ev(w, rich, 'world', "The dragon's tithe", `The wyrm came down on ${rich.name}'s pastures and took ${taken} food's worth of herds. It will be back.`);
    },
    midElse: (w) => {
      const hero = bySize(w)[0];
      if (!hero) return;
      hero.reputation = Math.min(100, hero.reputation + 10);
      ev(w, hero, 'world', 'The empty lair', `${hero.name}'s champions climbed to the lair and found it cold. The wyrm has flown, for now.`);
    },
    finale: (w) => {
      const dragon = w.creatures?.find((c) => c.kind === 'dragon');
      const hero = alive(w).sort((a, b) => b.reputation - a.reputation)[0];
      if (!hero) return;
      if (!dragon || dragon.hp <= 0) {
        hero.weaponProgress = (hero.weaponProgress || 0) + 50;
        ev(w, hero, 'world', 'Dragonbone blades', `${hero.name}'s smiths forged blades from the dragon's bones. No clan has better steel.`);
      } else {
        for (const c of alive(w)) { c.stockpile.food = Math.floor(c.stockpile.food * 0.9); }
        ev(w, null, 'world', "The dragon's peace", 'The clans leave a tithe of grain at the crag each autumn and the wyrm leaves them alone. It is a kind of peace.');
      }
    },
  },
  frontier_pioneers: {
    turn: (w) => {
      for (const c of alive(w)) { c.stockpile.wood += 30; c.lastHamletYear = -99; }
      ev(w, null, 'world', 'The land rush', 'Word comes from the old country: the frontier is free to whoever settles it. Every clan sends pioneers out to stake new hamlets.');
    },
    finale: (w) => {
      const founder = alive(w).sort((a, b) => landOf(w, b) - landOf(w, a))[0];
      if (!founder) return;
      founder.reputation = Math.min(100, founder.reputation + 20);
      for (const c of alive(w)) cheer(c, 60);
      ev(w, founder, 'world', 'The frontier closes', `There is no free land left. ${founder.name}, who claimed the most of it, is remembered as the founders of the frontier.`);
    },
  },
};

/** Fire each chapter of the story when its year comes round (called each season). */
export function stepStoryBeats(world: WorldState, rng: SeededRNG) {
  const story = world.storySeed;
  if (!story || world.season !== 'Summer' || !BEATS[story]) return;
  world.storyBeats ??= [];
  for (const [phase, year] of CHAPTERS) {
    const key = `${story}:${phase}`;
    if (world.year < year || world.storyBeats.includes(key)) continue;
    world.storyBeats.push(key);
    const before = world.events[0]?.id;
    runChapter(world, rng, story, phase);
    // A chapter whose plan did not fit the world (no mine, no school, no dragon) takes its other path
    if (world.events[0]?.id === before && phase === 'mid') MORE[story].midElse?.(world, rng);
    // The chapter's own telling is the first event it raised (a war it starts follows it)
    const seen = world.events.findIndex((e) => e.id === before);
    const told = (seen === -1 ? world.events : world.events.slice(0, seen)).at(-1);
    if (told) (world.storyLog ??= []).push({ year: world.year, phase, title: told.title, text: told.description });
  }
}

function runChapter(world: WorldState, rng: SeededRNG, story: StorySeedId, phase: Phase) {
  if (phase === 'early' || phase === 'mid') BEATS[story][phase](world, rng);
  else MORE[story][phase](world, rng);
}
