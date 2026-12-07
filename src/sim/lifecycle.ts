// Clan lifecycle and land succession. A clan is not gone the day its last villager dies: its land passes through
// states so neighbours do not race for it in the same tick.
//
//   owned -> abandoned   on extinction the old border holds for a season (only the heir may claim it)
//   abandoned -> ruins   buildings fall to ruin and hold salvage (timber and stone) for whoever takes the land
//   ruins -> free        after two years the ruins are gone and the land is open to anyone
//   free/ruins -> owned  a neighbour's border grows over it, or a clan founds a new town on the old site
//
// A clan that can no longer carry on (no adult left, or two or fewer people for two years) dissolves: its last folk
// go as refugees to the nearest clan that will have them.
import { updateTerritory } from './buildings';
import { getRelation } from './diplomacy';
import { addEvent, getClanPeople } from './people';
import type { Clan, Settlement, TileData, WorldState } from './types';

export const ABANDON_GRACE_DAYS = 30;
export const RUINS_DECAY_DAYS = 240;
export const UNVIABLE_DAYS = 240;

/** Mark a fallen clan's land abandoned. Call before its border is cleared. */
export function abandonClanLand(world: WorldState, fallen: Clan, heirId?: string) {
  for (const t of world.grid.flat()) {
    const theirs = t.ownerClanId === fallen.id || t.building?.clanId === fallen.id;
    if (!theirs) continue;
    t.landState = 'abandoned';
    t.formerOwner = fallen.id;
    t.landSince = world.totalDays;
    if (heirId) t.heirClanId = heirId;
  }
  for (const s of Object.values(world.settlements)) if (s.clanId === fallen.id) s.abandonedYear = world.year;
}

/** Whether this clan may take this tile now (the grace window keeps everyone but the heir out). */
export function landClaimableBy(t: { landState?: string; heirClanId?: string }, clanId: string): boolean {
  return t.landState !== 'abandoned' || t.heirClanId === clanId;
}

/** Seasonal: abandoned land falls to ruin, ruins decay to open land, and new owners salvage what they inherit. */
export function stepLandSuccession(world: WorldState) {
  let changed = false;
  const salvaged = new Map<string, { wood: number; stone: number; from: string }>();
  for (const t of world.grid.flat()) {
    if (!t.landState) continue;
    const age = world.totalDays - (t.landSince ?? 0);
    const b = t.building;
    const deadBuilding = !!b && !world.clans[b.clanId]?.alive;
    // Roads and bridges outlast their clan: the way stays open for whoever comes after
    const way = !!b && (b.type === 'road' || b.type === 'bridge');
    if (t.landState === 'abandoned' && age >= ABANDON_GRACE_DAYS) {
      t.landState = 'ruins';
      t.landSince = world.totalDays;
      t.heirClanId = undefined;
      if (b && deadBuilding && !way) {
        b.breached = true;
        b.hp = 0;
        t.salvage = b.type === 'road' ? 1 : b.type === 'farm' ? 3 : 10;
      }
      changed = true;
    } else if (t.landState === 'ruins' && age >= RUINS_DECAY_DAYS) {
      if (b && deadBuilding) inheritWay(world, t, null);
      t.landState = undefined;
      t.formerOwner = undefined;
      t.salvage = undefined;
      changed = true;
    }
    // Land a living clan has taken: its builders carry off the old timber and stone and clear the plot
    const owner = t.ownerClanId ? world.clans[t.ownerClanId] : null;
    if (owner?.alive && t.landState === 'ruins' && b && deadBuilding && way) {
      inheritWay(world, t, owner.id);
      t.landState = undefined;
      t.formerOwner = undefined;
      changed = true;
    } else if (owner?.alive && t.landState === 'ruins' && b && deadBuilding) {
      const loot = salvaged.get(owner.id) ?? { wood: 0, stone: 0, from: t.formerOwner ?? '' };
      if (loot.wood + loot.stone < 40) {
        const n = t.salvage ?? 4;
        loot.wood += Math.ceil(n * 0.6);
        loot.stone += Math.floor(n * 0.4);
        salvaged.set(owner.id, loot);
        t.building = null;
        t.landState = undefined;
        t.formerOwner = undefined;
        t.salvage = undefined;
        changed = true;
      }
    } else if (owner?.alive && t.landState === 'ruins' && !b) {
      t.landState = undefined;
      t.formerOwner = undefined;
    }
  }
  for (const [clanId, loot] of salvaged) {
    const clan = world.clans[clanId];
    clan.stockpile.wood += loot.wood;
    clan.stockpile.stone += loot.stone;
    addEvent(world, {
      category: 'clan',
      title: `${clan.name} salvages old ruins`,
      description: `Builders of ${clan.name} cleared the ruins of ${world.clans[loot.from]?.name ?? 'a vanished clan'}, carrying off ${loot.wood} timber and ${loot.stone} stone.`,
      clanId,
    });
  }
  if (changed) updateTerritory(world);
}

/**
 * A vanished clan's road or bridge passes on: to the clan that now holds the land, or, on open land, the road
 * sinks into an old road and the bridge stands on unowned. Anything else is cleared.
 */
function inheritWay(world: WorldState, t: TileData, ownerId: string | null) {
  const b = t.building;
  if (!b) return;
  if (b.type === 'road') {
    t.ancientRoad ??= 'dirt';
    t.building = null;
  } else if (b.type === 'bridge') {
    if (ownerId) {
      const seat = Object.values(world.settlements).find((s) => s.clanId === ownerId && s.isCapital) ??
        Object.values(world.settlements).find((s) => s.clanId === ownerId);
      b.clanId = ownerId;
      if (seat) b.settlementId = seat.id;
    }
  } else {
    t.building = null;
  }
}

/** The nearest living clan that would take in refugees: allies and friends first, never a clan at war with them. */
export function refugeHaven(world: WorldState, fallen: Clan): Clan | null {
  const home = Object.values(world.settlements).find((s) => s.clanId === fallen.id);
  let best: Clan | null = null, bestScore = -Infinity;
  for (const c of Object.values(world.clans)) {
    if (!c.alive || c.id === fallen.id) continue;
    const rel = getRelation(world, fallen.id, c.id);
    if (rel.state === 'war' || rel.state === 'blood_feud') continue;
    const seat = Object.values(world.settlements).find((s) => s.clanId === c.id);
    const d = home && seat ? Math.hypot(home.centerR - seat.centerR, home.centerC - seat.centerC) : 20;
    const score = rel.opinion / 10 - d + (rel.state === 'allied' ? 8 : rel.state === 'friendly' ? 4 : 0);
    if (score > bestScore || (score === bestScore && best && c.id < best.id)) { bestScore = score; best = c; }
  }
  return best;
}

/** A clan with no adult left, or two or fewer people, that stays that way for two years dissolves. */
export function checkUnviable(world: WorldState, clan: Clan): boolean {
  const people = getClanPeople(world, clan.id);
  const adults = people.filter((p) => p.age >= 16).length;
  if (people.length > 2 && adults > 0) {
    clan.unviableSince = undefined;
    return false;
  }
  clan.unviableSince ??= world.totalDays;
  return world.totalDays - clan.unviableSince >= UNVIABLE_DAYS;
}

/** Old town sites of vanished clans that nobody has resettled. */
export function vacantTownSites(world: WorldState): Settlement[] {
  return Object.values(world.settlements).filter((s) => !world.clans[s.clanId]?.alive && s.abandonedYear !== undefined && !s.resettledBy);
}
