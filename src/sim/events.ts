import { foundingStreets, MAX_TOWN_SPACING, MIN_TOWN_SPACING, spacedFromTowns } from './cityPlan';
import { placeBuilding, updateTerritory } from './buildings';
import { SEASON_EFFECTS, TERRAIN_INFO } from './constants';
import { arrangeClanMarriage, getRelation } from './diplomacy';
import { addEvent, createPerson, getClanPeople, nextId } from './people';
import { SeededRNG } from './rng';
import { Clan, Settlement, WorldState } from './types';

export function triggerEmergentEvents(world: WorldState, rng: SeededRNG): string[] {
  const seasonFacts: string[] = [];
  const aliveClans = Object.values(world.clans).filter((c) => c.alive);
  if (aliveClans.length === 0) return seasonFacts;

  // 1. Bumper Harvest (Summer / Autumn with farms)
  if ((world.season === 'Summer' || world.season === 'Autumn') && rng.chance(0.28)) {
    const clan = rng.pick(aliveClans);
    const s = Object.values(world.settlements).find((x) => x.clanId === clan.id);
    if (s) {
      s.blessedHarvestDays = 25;
      clan.stockpile.food += 45;
      const fact = `A bumper harvest swelled ${clan.name}'s granaries at ${s.name}.`;
      seasonFacts.push(fact);
      addEvent(world, {
        category: 'world',
        title: `Bumper harvest in ${s.name}`,
        description: fact,
        clanId: clan.id,
        r: s.centerR,
        c: s.centerC,
      });
    }
  }

  // 2. State-driven Plague (winter or crowded)
  if (rng.chance(world.season === 'Winter' ? 0.22 : 0.08)) {
    const targetClan = rng.pick(aliveClans);
    const s = Object.values(world.settlements).find((x) => x.clanId === targetClan.id);
    if (s) {
      s.plagueDays = 22;
      const fact = `A coughing sickness swept through ${s.name} of ${targetClan.name}.`;
      seasonFacts.push(fact);
      addEvent(world, {
        category: 'world',
        title: `Sickness strikes ${s.name}`,
        description: fact,
        clanId: targetClan.id,
        r: s.centerR,
        c: s.centerC,
      });
    }
  }

  // 3. Comet Sign (omen affecting pious clans)
  if (rng.chance(0.12)) {
    const pious = [...aliveClans].sort((a, b) => b.temperament.piety - a.temperament.piety)[0];
    if (pious) {
      pious.moraleBonus = pious.temperament.piety >= 55 ? 10 : -5;
      pious.moraleBonusDays = 30;
      const fact = `A pale comet crossed the ${world.season} sky; ${pious.name}'s priests proclaimed an omen.`;
      seasonFacts.push(fact);
      addEvent(world, {
        category: 'world',
        title: 'Comet omen in the night sky',
        description: fact,
        clanId: pious.id,
      });
    }
  }

  // 4. Wandering Strangers asking to join (openness)
  const openClan = rng.pick(aliveClans);
  if (openClan.temperament.openness >= 50 && rng.chance(0.32)) {
    const s = Object.values(world.settlements).find((x) => x.clanId === openClan.id);
    if (s) {
      const count = rng.int(1, 3);
      for (let i = 0; i < count; i++) {
        createPerson(
          world,
          {
            clan: openClan,
            settlement: s,
            age: rng.int(18, 34),
            history: [`Arrived as wandering traveler welcomed by ${openClan.name} (Y${world.year}).`],
          },
          rng
        );
      }
      const fact = `${count} wandering travelers sought hearth and swore kin to ${openClan.name}.`;
      seasonFacts.push(fact);
      addEvent(world, {
        category: 'life',
        title: `Strangers join ${openClan.name}`,
        description: fact,
        clanId: openClan.id,
        r: s.centerR,
        c: s.centerC,
      });
    }
  }

  // 5. Lost Treasure in a Mine
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const b = world.grid[r][c].building;
      if (b && b.type === 'mine' && b.stage === 'complete' && rng.chance(0.15)) {
        const clan = world.clans[b.clanId];
        if (clan && clan.alive) {
          clan.stockpile.gold += 35;
          const fact = `Miners of ${clan.name} broke into a lost vein of gold.`;
          seasonFacts.push(fact);
          addEvent(world, {
            category: 'world',
            title: `Gold vein uncovered by ${clan.name}`,
            description: fact,
            clanId: clan.id,
            r,
            c,
          });
          r = world.gridSize;
          break;
        }
      }
    }
  }

  // 6. Lovers' Elopement between enemy clans
  if (aliveClans.length >= 2 && rng.chance(0.14)) {
    const c1 = aliveClans[0];
    const c2 = aliveClans[1];
    const rel = getRelation(world, c1.id, c2.id);
    if (rel.opinion < 0) {
      const p1 = getClanPeople(world, c1.id).find((p) => p.age >= 18 && p.age <= 34 && !p.partnerId);
      const p2 = getClanPeople(world, c2.id).find((p) => p.age >= 18 && p.age <= 34 && !p.partnerId);
      if (p1 && p2) {
        arrangeClanMarriage(world, p1.id, p2.id, false);
        seasonFacts.push(`Star-crossed lovers ${p1.name} (${c1.name}) and ${p2.name} (${c2.name}) eloped across bitter borders.`);
      }
    }
  }

  // 7. Famous Duel between rivals
  for (const clan of aliveClans) {
    const members = getClanPeople(world, clan.id);
    const hot = members.find((p) => p.age >= 18 && p.relationships.some((r) => r.type === 'rival'));
    if (hot && rng.chance(0.1)) {
      const rivalRel = hot.relationships.find((r) => r.type === 'rival');
      const rival = rivalRel ? world.people[rivalRel.targetId] : null;
      if (rival && rival.alive) {
        rival.health = Math.max(15, rival.health - 30);
        hot.isNotable = true;
        hot.notableTitle = 'Duelist';
        hot.history.push(`Fought a famed duel against ${rival.name} (Y${world.year}).`);
        const fact = `${hot.name} and ${rival.name} fought a celebrated duel in ${clan.name}.`;
        seasonFacts.push(fact);
        addEvent(world, {
          category: 'life',
          title: `Famous duel in ${clan.name}`,
          description: fact,
          clanId: clan.id,
          personId: hot.id,
          r: hot.pos.r | 0,
          c: hot.pos.c | 0,
        });
        break;
      }
    }
  }

  // 8. Rebellion or Clan Split (low loyalty + crowded or starving)
  if (aliveClans.length < 6 && rng.chance(0.12)) {
    const unstable = aliveClans.find((c) => {
      const pop = getClanPeople(world, c.id).length;
      const avgHappy =
        getClanPeople(world, c.id).reduce((s, p) => s + p.happiness, 0) / Math.max(1, pop);
      return pop >= 20 && (c.temperament.loyalty < 45 || avgHappy < 42);
    });
    if (unstable) {
      splitClan(world, unstable, rng, seasonFacts);
    }
  }

  return seasonFacts;
}

function splitClan(
  world: WorldState,
  parentClan: Clan,
  rng: SeededRNG,
  seasonFacts: string[]
) {
  const cap = Object.values(world.settlements).find((s) => s.clanId === parentClan.id);
  if (!cap) return;

  // Find a free tile 5-8 tiles away
  let site: { r: number; c: number } | null = null;
  for (let r = 2; r < world.gridSize - 2; r++) {
    for (let c = 2; c < world.gridSize - 2; c++) {
      const tile = world.grid[r][c];
      if (!tile.ownerClanId && !tile.building && TERRAIN_INFO[tile.terrain].passable && TERRAIN_INFO[tile.terrain].buildable) {
        const d = Math.hypot(r - cap.centerR, c - cap.centerC);
        if (d >= MIN_TOWN_SPACING && d <= MAX_TOWN_SPACING && spacedFromTowns(world, r, c)) {
          site = { r, c };
          break;
        }
      }
    }
    if (site) break;
  }
  if (!site) return;

  const newId = nextId(world, 'clan');
  const rebelMembers = getClanPeople(world, parentClan.id)
    .filter((p) => p.id !== parentClan.leaderId)
    .slice(0, 7);
  if (rebelMembers.length < 5) return;

  const newLeader = rebelMembers[0];
  const newName = `${newLeader.name}'s Kin`;
  const newClan: Clan = {
    id: newId,
    name: newName,
    color: '#db2777',
    emblem: 'sword',
    homeTerrain: world.grid[site.r][site.c].terrain,
    temperament: {
      ...parentClan.temperament,
      loyalty: Math.min(100, parentClan.temperament.loyalty + 15),
      ambition: Math.min(100, parentClan.temperament.ambition + 15),
    },
    culture: { ...parentClan.culture },
    selfBuild: true,
    leaderId: newLeader.id,
    stockpile: {
      food: Math.floor(parentClan.stockpile.food * 0.25),
      wood: 30,
      stone: 15,
      iron: 5,
      clay: 8,
      herbs: 5,
      gold: 15,
    },
    reputation: 0,
    moraleBonus: 10,
    moraleBonusDays: 20,
    thinking: [],
    foundedYear: world.year,
    alive: true,
    popHistory: [{ year: world.year, pop: rebelMembers.length }],
    yearlyFoodProduced: 0,
    yearlyStats: [],
    weaponTier: parentClan.weaponTier || 0,
    weaponProgress: 0,
    dynasty: [{ personId: newLeader.id, name: newLeader.name, startYear: world.year, title: 'Rebel Chief' }],
    warsFought: 0,
    warsWon: 0,
  };

  const sid = nextId(world, 'set');
  const settlement: Settlement = {
    id: sid,
    name: `${newLeader.name}hold`,
    clanId: newId,
    centerR: site.r,
    centerC: site.c,
    stage: 'Hamlet',
    foundedYear: world.year,
    foundedSeason: world.season,
    isCapital: true,
    blessedHarvestDays: 0,
    plagueDays: 0,
    recentWeddingDays: 0,
    lastUnderAttackDays: 0,
  };

  world.clans[newId] = newClan;
  world.settlements[sid] = settlement;

  for (const m of rebelMembers) {
    m.clanId = newId;
    m.settlementId = sid;
    m.homeTile = { r: site.r, c: site.c };
    m.workTile = { r: site.r, c: site.c };
    m.history.push(`Broke away from ${parentClan.name} to form ${newName} (Y${world.year}).`);
  }
  newLeader.job = 'chief';
  newLeader.isNotable = true;
  newLeader.notableTitle = 'Rebel Founder';

  // The breakaway town is laid out like any other: a seat, a plaza and short avenues
  placeBuilding(world, site.r, site.c, 'longhouse', newId, { instant: true, free: true });
  for (const t of foundingStreets(world, settlement, 4)) placeBuilding(world, t.r, t.c, 'road', newId, { instant: true, free: true });
  updateTerritory(world);

  const fact = `Discontent tore ${parentClan.name} in two as ${newLeader.name} led a faction to found ${newName}.`;
  seasonFacts.push(fact);
  addEvent(world, {
    category: 'clan',
    title: `Clan Schism: ${newName} breaks away`,
    description: fact,
    clanId: newId,
    r: site.r,
    c: site.c,
  });
}

export function writeSeasonalChronicle(world: WorldState, seasonFacts: string[]) {
  const sfx = SEASON_EFFECTS[world.season];
  const aliveClans = Object.values(world.clans).filter((c) => c.alive);
  const totalPop = Object.values(world.people).filter((p) => p.alive).length;
  const warsCount = Object.values(world.relations).filter(
    (r) => r.state === 'war' || r.state === 'blood_feud'
  ).length;

  const facts: string[] = [
    ...seasonFacts,
    `Total living population stands at ${totalPop} across ${aliveClans.length} active clans.`,
  ];
  if (warsCount > 0) {
    facts.push(`${warsCount} bitter conflict${warsCount > 1 ? 's' : ''} raged across the realm.`);
  }

  // Pick top 2 recent world events from this season
  const recent = world.events
    .filter((e) => e.year === world.year && e.season === world.season)
    .slice(0, 3);
  for (const ev of recent) {
    if (!facts.includes(ev.description)) facts.push(ev.description);
  }

  const prose =
    seasonFacts.length > 0
      ? `In the ${world.season} of Year ${world.year}, ${sfx.summaryHint.toLowerCase()} ${seasonFacts.join(' ')}`
      : `In the ${world.season} of Year ${world.year}, ${sfx.summaryHint.toLowerCase()} ${aliveClans.length} clans tended their hearths, numbering ${totalPop} souls in all.`;

  world.chronicle.unshift({
    id: nextId(world, 'chr'),
    year: world.year,
    season: world.season,
    title: `${world.season}, Year ${world.year}`,
    text: prose,
    facts,
    clanIds: aliveClans.map((c) => c.id),
    type: 'season_summary',
  });

  if (world.chronicle.length > 100) world.chronicle.length = 100;
}
