import { blocksTileEditing } from './pathfinding';
import { TERRAIN_INFO } from './constants';
import {
  adjustRelationReason,
  arrangeClanMarriage,
  arrangeDynasticUnion,
  declareWar,
  getRelation,
  makePeace,
} from './diplomacy';
import { addEvent, createPerson, getClanPeople, nextId } from './people';
import { SeededRNG } from './rng';
import { ResourceType, TerrainType, WorldState } from './types';
import { launchArmy } from './war';

export function spendFavour(world: WorldState, cost: number): boolean {
  if (world.divineFavour < cost) return false;
  world.divineFavour = Math.max(0, world.divineFavour - cost);
  return true;
}

export function shapeTileTerrain(
  world: WorldState,
  r: number,
  c: number,
  action: 'raise_land' | 'lower_land' | 'plant_forest' | 'place_water',
  rng: SeededRNG
): boolean {
  const tile = world.grid[r]?.[c];
  if (!tile || tile.building || tile.clearingTask) return false;

  let nextTerrain: TerrainType = tile.terrain;
  if (action === 'raise_land') {
    if (tile.terrain === 'lake' || tile.terrain === 'river' || tile.terrain === 'coast') {
      nextTerrain = 'grassland';
    } else if (tile.terrain === 'marsh' || tile.terrain === 'grassland' || tile.terrain === 'forest') {
      nextTerrain = 'hills';
    } else if (tile.terrain === 'hills') {
      nextTerrain = 'mountains';
    }
  } else if (action === 'lower_land') {
    if (tile.terrain === 'mountains') nextTerrain = 'hills';
    else if (tile.terrain === 'hills') nextTerrain = 'grassland';
    else if (tile.terrain === 'grassland' || tile.terrain === 'forest') nextTerrain = 'marsh';
    else if (tile.terrain === 'marsh') nextTerrain = 'coast';
  } else if (action === 'plant_forest') {
    if (tile.terrain !== 'lake' && tile.terrain !== 'river') {
      nextTerrain = 'forest';
      if (!tile.resource) {
        tile.resource = 'wood';
        tile.resourceAmount = 80;
      }
    }
  } else if (action === 'place_water') {
    if (!tile.building) {
      nextTerrain = 'river';
    }
  }

  if (nextTerrain === tile.terrain) return false;
  if ((nextTerrain === 'mountains' || nextTerrain === 'river') && blocksTileEditing(world, r, c)) return false;
  if (nextTerrain === 'river') {
    tile.resource = 'food';
    tile.resourceAmount = 70;
  }
  tile.terrain = nextTerrain;
  tile.elevation = TERRAIN_INFO[nextTerrain].elevation;
  // Farms never stand in water: flooded fields on the shore become fishing docks, elsewhere they are lost
  const standing = world.grid[r][c].building;
  if (standing?.type === 'farm' && !['grassland', 'hills'].includes(nextTerrain)) {
    if (nextTerrain === 'coast') standing.type = 'docks';
    else world.grid[r][c].building = null;
  }
  tile.visualTileId = nextTerrain === 'river' ? 'd11_canal_straight' : rng.pick(TERRAIN_INFO[nextTerrain].tileVariants);
  return true;
}

export function placeResourceOnTile(
  world: WorldState,
  r: number,
  c: number,
  resource: ResourceType
): boolean {
  const tile = world.grid[r]?.[c];
  if (!tile) return false;
  tile.resource = resource;
  tile.resourceAmount = 95;
  return true;
}

export function powerInspireClan(world: WorldState, clanId: string): string | null {
  const clan = world.clans[clanId];
  if (!clan || !clan.alive) return 'Select an active clan.';
  if (!spendFavour(world, 15)) return 'Not enough Divine Favour (need 15).';

  clan.moraleBonus = 22;
  clan.moraleBonusDays = 30;
  for (const p of getClanPeople(world, clanId)) {
    p.happiness = Math.min(100, p.happiness + 18);
    p.moodReason = 'Touched by divine inspiration';
  }
  addEvent(world, {
    category: 'creator',
    title: `Divine Inspiration over ${clan.name}`,
    description: `A golden warmth lifted every heart in ${clan.name}.`,
    clanId,
  });
  return null;
}

export function powerSowDiscord(
  world: WorldState,
  clanAId: string,
  clanBId: string
): string | null {
  if (clanAId === clanBId) return 'Choose two different clans.';
  if (!spendFavour(world, 20)) return 'Not enough Divine Favour (need 20).';
  const rel = getRelation(world, clanAId, clanBId);
  if (rel.state === 'unknown') rel.state = 'neutral';
  adjustRelationReason(rel, 'Whispered suspicions', -30);
  addEvent(world, {
    category: 'creator',
    title: `Discord sown between ${world.clans[clanAId]?.name} & ${world.clans[clanBId]?.name}`,
    description: `Dark rumors soured trust between the two clans.`,
    clanId: clanAId,
  });
  return null;
}

export function powerBlessHarvest(world: WorldState, clanId: string): string | null {
  const clan = world.clans[clanId];
  if (!clan || !clan.alive) return 'Select an active clan.';
  if (!spendFavour(world, 20)) return 'Not enough Divine Favour (need 20).';
  clan.stockpile.food += 120;
  for (const s of Object.values(world.settlements)) {
    if (s.clanId === clanId) s.blessedHarvestDays = 30;
  }
  addEvent(world, {
    category: 'creator',
    title: `Blessed Harvest for ${clan.name}`,
    description: `Abundant rains and sun filled ${clan.name}'s fields and granaries (+120 food).`,
    clanId,
  });
  return null;
}

export function powerSendPlague(world: WorldState, clanId: string): string | null {
  const clan = world.clans[clanId];
  if (!clan || !clan.alive) return 'Select an active clan.';
  if (!spendFavour(world, 25)) return 'Not enough Divine Favour (need 25).';
  for (const s of Object.values(world.settlements)) {
    if (s.clanId === clanId) s.plagueDays = 25;
  }
  addEvent(world, {
    category: 'creator',
    title: `Plague visits ${clan.name}`,
    description: `A sudden fever settled upon ${clan.name}'s hearths.`,
    clanId,
  });
  return null;
}

export function powerSendDisaster(
  world: WorldState,
  r: number,
  c: number,
  disasterType: 'fire' | 'flood' | 'drought' | 'quake',
  rng: SeededRNG
): string | null {
  const tile = world.grid[r]?.[c];
  if (!tile) return 'Out of bounds.';
  if (!spendFavour(world, 25)) return 'Not enough Divine Favour (need 25).';

  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const t = world.grid[r + dr]?.[c + dc];
      if (!t) continue;
      t.disasterEffect = { type: disasterType, daysLeft: 14 };
      if (t.building && t.building.type !== 'longhouse' && rng.chance(0.45)) {
        t.building.hp -= 60;
        if (t.building.hp <= 0) t.building = null;
      }
      if (disasterType === 'drought' && t.resource === 'food') {
        t.resourceAmount = Math.max(10, t.resourceAmount - 40);
      }
    }
  }

  // Harm nearby people slightly
  for (const p of Object.values(world.people)) {
    if (!p.alive) continue;
    if (Math.hypot(p.pos.r - r, p.pos.c - c) <= 1.8) {
      p.health = Math.max(10, p.health - rng.int(12, 28));
      p.happiness = Math.max(5, p.happiness - 20);
      p.moodReason = `Shaken by sudden ${disasterType}`;
    }
  }

  const label =
    disasterType === 'fire'
      ? 'Wildfire'
      : disasterType === 'flood'
        ? 'Flash Flood'
        : disasterType === 'drought'
          ? 'Withering Drought'
          : 'Earthquake';

  addEvent(world, {
    category: 'creator',
    title: `${label} strikes (${r}, ${c})`,
    description: `The creator unleashed a ${label.toLowerCase()} across the region.`,
    r,
    c,
  });
  return null;
}

export function powerForceRelation(
  world: WorldState,
  clanAId: string,
  clanBId: string,
  action: 'war' | 'peace' | 'alliance'
): string | null {
  if (clanAId === clanBId) return 'Choose two different clans.';
  if (!spendFavour(world, 20)) return 'Not enough Divine Favour (need 20).';

  if (action === 'war') {
    declareWar(world, clanAId, clanBId, 'Decreed by Fate');
    const cA = world.clans[clanAId];
    const cB = world.clans[clanBId];
    if (cA && cB) {
      const rng = new SeededRNG(world.rngState);
      launchArmy(world, cA, cB, 'battle', rng);
      world.rngState = rng.state;
    }
  } else if (action === 'peace') {
    makePeace(world, clanAId, clanBId);
  } else if (action === 'alliance') {
    const rel = getRelation(world, clanAId, clanBId);
    rel.state = 'allied';
    rel.treaties.push({
      id: nextId(world, 'trt'),
      type: 'alliance',
      startYear: world.year,
      startSeason: world.season,
      durationSeasons: 12,
    });
    adjustRelationReason(rel, 'Bound by sacred oath', 40, true);
    addEvent(world, {
      category: 'creator',
      title: `Sacred Alliance: ${world.clans[clanAId]?.name} & ${world.clans[clanBId]?.name}`,
      description: `An unbreakable pact united ${world.clans[clanAId]?.name} and ${world.clans[clanBId]?.name}.`,
      clanId: clanAId,
    });
  }
  return null;
}

export function powerArrangeMarriage(
  world: WorldState,
  personAId: string,
  personBId: string
): string | null {
  if (!spendFavour(world, 15)) return 'Not enough Divine Favour (need 15).';
  const ok = arrangeClanMarriage(world, personAId, personBId, true);
  if (!ok) {
    world.divineFavour += 15;
    return 'Select two living people from different clans.';
  }
  return null;
}

export function powerDynasticUnion(
  world: WorldState,
  clanAId: string,
  clanBId: string
): string | null {
  if (clanAId === clanBId) return 'Choose two different clans.';
  if (!spendFavour(world, 25)) return 'Not enough Divine Favour (need 25).';
  const res = arrangeDynasticUnion(world, clanAId, clanBId, true);
  if (!res.ok) {
    world.divineFavour += 25;
    return res.reason || 'Could not unite these clans.';
  }
  return null;
}

export function powerSpawnHeroOrVillain(
  world: WorldState,
  clanId: string,
  kind: 'hero' | 'villain',
  rng: SeededRNG
): string | null {
  const clan = world.clans[clanId];
  const s = Object.values(world.settlements).find((x) => x.clanId === clanId);
  if (!clan || !clan.alive || !s) return 'Select an active clan.';
  if (!spendFavour(world, 25)) return 'Not enough Divine Favour (need 25).';

  const person = createPerson(
    world,
    {
      clan,
      settlement: s,
      age: rng.int(20, 29),
      job: kind === 'hero' ? 'warrior' : 'crafter',
      traits: kind === 'hero' ? ['Brave', 'Honest'] : ['Cunning', 'Greedy'],
      isNotable: true,
      notableTitle: kind === 'hero' ? 'Fabled Champion' : 'Shadow Schemer',
      heroOrVillain: kind,
      history: [
        kind === 'hero'
          ? `Appeared in ${s.name} as a Fabled Champion blessed with valor (Y${world.year}).`
          : `Emerged in ${s.name} as a Shadow Schemer sowing whispers (Y${world.year}).`,
      ],
    },
    rng
  );

  addEvent(world, {
    category: 'creator',
    title: `${person.name} (${person.notableTitle}) enters ${clan.name}`,
    description: `${person.name} arose in ${s.name}, destined to reshape ${clan.name}'s fate.`,
    clanId,
    personId: person.id,
    r: s.centerR,
    c: s.centerC,
  });
  return null;
}
