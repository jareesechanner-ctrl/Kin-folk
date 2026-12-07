import { findGridPath, isDeepWater } from './pathfinding';
import { addEvent, killPerson, nextId } from './people';
import { SeededRNG } from './rng';
import { storySeedById } from './storySeeds';
import {
  CaravanEntity,
  Clan,
  CreatureEntity,
  Person,
  ResourceType,
  TileData,
  WorldState,
} from './types';

/** Days between beast-ambush notices for one clan. */
const BEAST_NOTICE_DAYS = 90;
/** Days a predator rests after a kill before it hunts people again. */
export const PREDATOR_SATED_DAYS = 30;

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

function addEcologyMemory(person: Person, world: WorldState, importance: number, tags: string[], summary: string) {
  if (!person.memories) person.memories = [];
  person.memories.unshift({
    id: nextId(world, 'mem'),
    day: world.totalDays,
    year: world.year,
    season: world.season,
    importance,
    tags,
    summary,
  });
  if (person.memories.length > 30) person.memories.length = 30;
}

function applyMoodlet(person: Person, world: WorldState, label: string, delta: number, durationDays: number, source: string) {
  if (!person.moodlets) person.moodlets = [];
  person.moodlets = person.moodlets.filter((m) => m.expiresDay > world.totalDays && m.label !== label);
  person.moodlets.push({
    id: nextId(world, 'mdl'),
    label,
    delta,
    expiresDay: world.totalDays + durationDays,
    source,
  });
}

function findNearestFarmKey(world: WorldState, r: number, c: number): TileData | null {
  const rr = Math.round(r);
  const cc = Math.round(c);
  const t = world.grid[rr]?.[cc];
  if (t?.building?.type === 'farm' && t.building.stage === 'complete') return t;
  return null;
}

/** Half the farms are fenced livestock pastures (the rest grow grain); sheep and cows only ever live in these. */
export function isPastureFarm(r: number, c: number): boolean {
  return (r * 7 + c * 3) % 2 === 0;
}

export function syncEcologyEntities(world: WorldState, rng: SeededRNG) {
  if (!world.creatures) world.creatures = [];
  if (!world.caravans) world.caravans = [];

  const story = storySeedById(world.storySeed);
  const nextCreatures: CreatureEntity[] = [];

  // 1. Preserve valid living creatures and remove livestock on destroyed farms
  const existingFarmCounts = new Map<string, number>();
  for (const cr of world.creatures) {
    if (cr.hp <= 0) continue;
    if (cr.leaveDay !== undefined && world.totalDays >= cr.leaveDay) continue; // a rare visitor moves on
    if (cr.role === 'livestock') {
      const farmTile = findNearestFarmKey(world, cr.homeR, cr.homeC);
      if (!farmTile) continue;
      const key = cr.farmTileKey || `${farmTile.r},${farmTile.c}`;
      cr.farmTileKey = key;
      existingFarmCounts.set(key, (existingFarmCounts.get(key) || 0) + 1);
      nextCreatures.push(cr);
    } else if (cr.role === 'predator' || cr.role === 'prey') {
      const denTile = world.grid[Math.round(cr.homeR)]?.[Math.round(cr.homeC)];
      if (!denTile || denTile.terrain !== 'forest' || denTile.building) continue;
      nextCreatures.push(cr);
    } else if (cr.role === 'apex') {
      nextCreatures.push(cr);
    }
  }

  // 2. Spawn bounded sheep & cows inside fenced farms (never outside farms)
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const tile = world.grid[r][c];
      if (tile.building?.type !== 'farm' || tile.building.stage !== 'complete' || !isPastureFarm(r, c)) continue;
      const key = `${r},${c}`;
      const existing = existingFarmCounts.get(key) || 0;
      const targetCount = 2;
      for (let i = existing; i < targetCount; i++) {
        const kind = (r + c + i) % 2 === 0 ? 'sheep' : 'cow';
        const offR = (rng.next() - 0.5) * 0.42;
        const offC = (rng.next() - 0.5) * 0.42;
        nextCreatures.push({
          id: nextId(world, 'crt'),
          kind,
          role: 'livestock',
          r: r + offR,
          c: c + offC,
          homeR: r,
          homeC: c,
          targetR: r + offR,
          targetC: c + offC,
          state: 'grazing',
          hp: 25,
          maxHp: 25,
          facing: rng.chance(0.5) ? 1 : -1,
          farmTileKey: key,
        });
      }
    }
  }

  // 3. Spawn territorial forest predators (wolves & bears) near interior forest dens away from town centers
  const settlements = Object.values(world.settlements);
  const predators = nextCreatures.filter((cr) => cr.role === 'predator');
  const desiredPredators = Math.max(2, Math.round(3 * story.predatorDensity));
  if (predators.length < desiredPredators) {
    const forestDens: TileData[] = [];
    for (let r = 1; r < world.gridSize - 1; r++) {
      for (let c = 1; c < world.gridSize - 1; c++) {
        const t = world.grid[r][c];
        if (t.terrain !== 'forest' || t.building || t.clearingTask) continue;
        const nearTown = settlements.some((s) => Math.hypot(s.centerR - r, s.centerC - c) < 4.2);
        if (nearTown) continue;
        const tooCloseToDen = predators.some((p) => Math.hypot(p.homeR - r, p.homeC - c) < 4);
        if (tooCloseToDen) continue;
        forestDens.push(t);
      }
    }
    const shuffled = rng.shuffle(forestDens);
    let spawned = predators.length;
    for (const den of shuffled) {
      if (spawned >= desiredPredators) break;
      const isBear = spawned % 3 === 1;
      nextCreatures.push({
        id: nextId(world, 'crt'),
        kind: isBear ? 'bear' : 'wolf',
        role: 'predator',
        r: den.r,
        c: den.c,
        homeR: den.r,
        homeC: den.c,
        targetR: den.r,
        targetC: den.c,
        state: 'patrolling',
        hp: isBear ? 65 : 38,
        maxHp: isBear ? 65 : 38,
        facing: rng.chance(0.5) ? 1 : -1,
      });
      spawned++;
    }
  }

  // 4. Spawn peaceful forest prey (stag / boar) strictly inside wild forests
  const prey = nextCreatures.filter((cr) => cr.role === 'prey');
  if (prey.length < 3) {
    const groves = rng.shuffle(
      world.grid.flat().filter((t) =>
        t.terrain === 'forest' && !t.building && settlements.every((s) => Math.hypot(s.centerR - t.r, s.centerC - t.c) >= 4)
      )
    );
    for (let i = prey.length; i < 3 && i < groves.length; i++) {
      const g = groves[i];
      nextCreatures.push({
        id: nextId(world, 'crt'),
        kind: i % 2 === 0 ? 'stag' : 'boar',
        role: 'prey',
        r: g.r,
        c: g.c,
        homeR: g.r,
        homeC: g.c,
        targetR: g.r,
        targetC: g.c,
        state: 'grazing',
        hp: 30,
        maxHp: 30,
        facing: 1,
      });
    }
  }

  // 5. Apex Dragon for "The Dragon's Shadow" story seed
  if (story.dragonLair && !nextCreatures.some((c) => c.kind === 'dragon')) {
    const massif = world.grid.flat().find((t) => t.terrain === 'mountains' && t.massifOrigin)
      ?? world.grid.flat().find((t) => t.terrain === 'mountains');
    if (massif) {
      nextCreatures.push({
        id: nextId(world, 'crt'),
        kind: 'dragon',
        role: 'apex',
        r: massif.r,
        c: massif.c,
        homeR: massif.r,
        homeC: massif.c,
        targetR: massif.r,
        targetC: massif.c,
        state: 'circling',
        hp: 220,
        maxHp: 220,
        facing: 1,
      });
    }
  }

  // 6. Rare mythic encounters, in any story: a gryphon roosting on a massif for a couple of years, and a
  //    direwolf that hunts the woods for one winter
  const settlementsNow = Object.values(world.settlements);
  if (world.year >= 4 && !nextCreatures.some((c) => c.kind === 'gryphon') && rng.chance(0.06)) {
    const peaks = world.grid.flat().filter((t) => t.terrain === 'mountains' && t.massifGroupId);
    const eyrie = peaks.length ? rng.pick(peaks) : null;
    if (eyrie) {
      nextCreatures.push({
        id: nextId(world, 'crt'), kind: 'gryphon', role: 'apex', r: eyrie.r, c: eyrie.c, homeR: eyrie.r, homeC: eyrie.c,
        targetR: eyrie.r, targetC: eyrie.c, state: 'circling', hp: 140, maxHp: 140, facing: 1,
        leaveDay: world.totalDays + 240,
      });
      addEvent(world, {
        category: 'world', title: 'A gryphon roosts on the crags',
        description: `Herders swear a gryphon has made its eyrie on the massif at (${eyrie.r}, ${eyrie.c}). Pastures nearby keep watch.`,
        r: eyrie.r, c: eyrie.c,
      });
    }
  }
  if (world.season === 'Winter' && world.year >= 3 && !nextCreatures.some((c) => c.kind === 'direwolf') && rng.chance(0.3)) {
    const dens = world.grid.flat().filter((t) => t.terrain === 'forest' && !t.building && !t.clearingTask &&
      settlementsNow.every((s) => Math.hypot(s.centerR - t.r, s.centerC - t.c) >= 4));
    const den = dens.length ? rng.pick(dens) : null;
    if (den) {
      nextCreatures.push({
        id: nextId(world, 'crt'), kind: 'direwolf', role: 'predator', r: den.r, c: den.c, homeR: den.r, homeC: den.c,
        targetR: den.r, targetC: den.c, state: 'patrolling', hp: 90, maxHp: 90, facing: 1,
        leaveDay: world.totalDays + 30,
      });
      addEvent(world, {
        category: 'world', title: 'A direwolf hunts the winter woods',
        description: `Woodcutters found tracks the size of a shield near (${den.r}, ${den.c}). A direwolf has come down with the snow.`,
        r: den.r, c: den.c,
      });
    }
  }

  world.creatures = nextCreatures;
}

export function stepEcologyDaily(world: WorldState, rng: SeededRNG) {
  if (!world.creatures) syncEcologyEntities(world, rng);
  const creatures = world.creatures || [];
  const livingPeople = Object.values(world.people).filter((p) => p.alive);

  for (const cr of creatures) {
    if (cr.hp <= 0) continue;

    // A. Livestock: strictly confined inside their fenced Farmstead tile (no snow/street/desert roaming)
    if (cr.role === 'livestock') {
      const farmTile = findNearestFarmKey(world, cr.homeR, cr.homeC);
      if (!farmTile) {
        cr.hp = 0;
        continue;
      }
      if (Math.hypot(cr.targetR - cr.r, cr.targetC - cr.c) < 0.06 || rng.chance(0.25)) {
        cr.targetR = clamp(cr.homeR + (rng.next() - 0.5) * 0.44, cr.homeR - 0.25, cr.homeR + 0.25);
        cr.targetC = clamp(cr.homeC + (rng.next() - 0.5) * 0.44, cr.homeC - 0.25, cr.homeC + 0.25);
      }
      const dc = cr.targetC - cr.c;
      const dr = cr.targetR - cr.r;
      const dist = Math.hypot(dr, dc);
      if (dist > 0.01) {
        const step = Math.min(dist, 0.08);
        cr.r = clamp(cr.r + (dr / dist) * step, cr.homeR - 0.26, cr.homeR + 0.26);
        cr.c = clamp(cr.c + (dc / dist) * step, cr.homeC - 0.26, cr.homeC + 0.26);
        if (Math.abs(dc) > 0.01) cr.facing = dc >= 0 ? 1 : -1;
        cr.state = 'grazing';
      }
      continue;
    }

    // B. Wild prey (stag / boar): stays strictly inside forest around its home grove, flees people
    if (cr.role === 'prey') {
      const threat = livingPeople.find((p) => Math.hypot(p.pos.r - cr.r, p.pos.c - cr.c) <= 2.1);
      if (threat) {
        cr.state = 'fleeing';
        const awayR = cr.r + Math.sign(cr.r - threat.pos.r || 1);
        const awayC = cr.c + Math.sign(cr.c - threat.pos.c || 1);
        const candidate = world.grid[Math.round(awayR)]?.[Math.round(awayC)];
        if (candidate?.terrain === 'forest') {
          cr.targetR = candidate.r;
          cr.targetC = candidate.c;
        } else {
          cr.targetR = cr.homeR;
          cr.targetC = cr.homeC;
        }
      } else {
        cr.state = 'grazing';
        if (Math.hypot(cr.targetR - cr.r, cr.targetC - cr.c) < 0.15 && rng.chance(0.28)) {
          const forestAdj: TileData[] = [];
          for (let dr = -1; dr <= 1; dr++) {
            for (let dc = -1; dc <= 1; dc++) {
              const t = world.grid[Math.round(cr.homeR) + dr]?.[Math.round(cr.homeC) + dc];
              if (t && t.terrain === 'forest' && !t.building) forestAdj.push(t);
            }
          }
          if (forestAdj.length) {
            const pick = rng.pick(forestAdj);
            cr.targetR = pick.r + (rng.next() - 0.5) * 0.25;
            cr.targetC = pick.c + (rng.next() - 0.5) * 0.25;
          }
        }
      }
      const dr = cr.targetR - cr.r;
      const dc = cr.targetC - cr.c;
      const dist = Math.hypot(dr, dc);
      if (dist > 0.05) {
        const speed = cr.state === 'fleeing' ? 0.55 : 0.18;
        const step = Math.min(dist, speed);
        const nr = cr.r + (dr / dist) * step;
        const nc = cr.c + (dc / dist) * step;
        if (world.grid[Math.round(nr)]?.[Math.round(nc)]?.terrain === 'forest') {
          cr.r = nr;
          cr.c = nc;
          if (Math.abs(dc) > 0.02) cr.facing = dc >= 0 ? 1 : -1;
        }
      }
      continue;
    }

    // C. Forest Predators (wolf / bear): patrol forest territory, stalk & attack encroaching woodcutters/workers
    if (cr.role === 'predator') {
      const hungry = (cr.satedUntil ?? -1) <= world.totalDays;
      const targetPerson = !hungry ? undefined : livingPeople
        .filter((p) => {
          const pTile = world.grid[Math.round(p.pos.r)]?.[Math.round(p.pos.c)];
          const inForestZone = pTile?.terrain === 'forest' || Math.hypot(p.pos.r - cr.homeR, p.pos.c - cr.homeC) <= 2.4;
          return inForestZone && Math.hypot(p.pos.r - cr.r, p.pos.c - cr.c) <= 2.8;
        })
        .sort((a, b) => Math.hypot(a.pos.r - cr.r, a.pos.c - cr.c) - Math.hypot(b.pos.r - cr.r, b.pos.c - cr.c))[0];

      if (targetPerson) {
        cr.targetPersonId = targetPerson.id;
        cr.targetR = targetPerson.pos.r;
        cr.targetC = targetPerson.pos.c;
        const distToPrey = Math.hypot(targetPerson.pos.r - cr.r, targetPerson.pos.c - cr.c);
        cr.state = distToPrey <= 0.8 ? 'attacking' : 'stalking';

        if (distToPrey <= 0.8 && (cr.lastAttackDay ?? -99) < world.totalDays) {
          cr.lastAttackDay = world.totalDays;
          const beastName = cr.kind === 'bear' ? 'forest bear' : cr.kind === 'direwolf' ? 'direwolf' : 'timber wolf';
          const isFighter = targetPerson.job === 'warrior' || targetPerson.traits.includes('Brave');
          const defensePower = isFighter ? 18 : 6;
          cr.hp -= defensePower;

          if (cr.hp <= 0) {
            const clan = world.clans[targetPerson.clanId];
            if (clan) clan.stockpile.food += cr.kind === 'direwolf' ? 18 : cr.kind === 'bear' ? 14 : 7;
            targetPerson.kills += 1;
            applyMoodlet(targetPerson, world, 'Beast Slayer', 12, 16, `Slew a ${beastName}`);
            addEcologyMemory(targetPerson, world, 8, ['predator', 'combat', cr.kind], `Fought off and slew a ${beastName} in the woods.`);
            targetPerson.history.push(`Slew an encroaching ${beastName} (Y${world.year}).`);
            // Wolves are culled every week in the timberlands: only bears, direwolves and a hunter's milestones make the chronicle
            if (cr.kind === 'wolf' && ![1, 5, 10, 20].includes(targetPerson.kills)) continue;
            addEvent(world, {
              category: 'life',
              title: `${targetPerson.name} slays ${beastName}`,
              description: `${targetPerson.name} drove back and slew a territorial ${beastName} near the woods.`,
              clanId: targetPerson.clanId,
              personId: targetPerson.id,
              r: Math.round(cr.r),
              c: Math.round(cr.c),
            });
            continue;
          }

          const dmg = cr.kind === 'direwolf' ? 26 : cr.kind === 'bear' ? 20 : 12;
          const clan0 = world.clans[targetPerson.clanId];
          targetPerson.health = Math.max(0, targetPerson.health - dmg);
          targetPerson.currentAction = `Fleeing ${beastName}`;
          applyMoodlet(targetPerson, world, 'Predator Wound', -15, 14, `Mauled by a ${beastName}`);
          addEcologyMemory(targetPerson, world, 9, ['predator', 'wound', cr.kind], `Attacked by a ${beastName} while working near the forest.`);
          targetPerson.speechBubble = { text: `A ${cr.kind}! Fall back!`, expiresDay: world.totalDays + 3, tone: 'negative' };
          const homeSettlement = world.settlements[targetPerson.settlementId];
          if (homeSettlement) {
            targetPerson.retreatTo = { r: homeSettlement.centerR, c: homeSettlement.centerC };
          } else if (targetPerson.homeTile) {
            targetPerson.retreatTo = { ...targetPerson.homeTile };
          }
          if (targetPerson.health <= 0) {
            killPerson(world, targetPerson, `a ${beastName} attack`);
            // A beast that has fed goes back to its den for a month
            cr.satedUntil = world.totalDays + PREDATOR_SATED_DAYS;
            addEvent(world, {
              category: 'life',
              title: `${targetPerson.name} slain by ${beastName}`,
              description: `${targetPerson.name} was ambushed by a territorial ${beastName} deep in the forest.`,
              clanId: targetPerson.clanId,
              personId: targetPerson.id,
              r: Math.round(cr.r),
              c: Math.round(cr.c),
            });
          } else if (rng.chance(0.45) && clan0 && (clan0.lastBeastNoticeDay ?? -999) <= world.totalDays - BEAST_NOTICE_DAYS) {
            // One warning a season per clan: the danger is news, the tenth ambush is not
            clan0.lastBeastNoticeDay = world.totalDays;
            addEvent(world, {
              category: 'life',
              title: `${beastName[0].toUpperCase() + beastName.slice(1)} stalks workers`,
              description: `${targetPerson.name} escaped a ${beastName} ambush near the timberline.`,
              clanId: targetPerson.clanId,
              personId: targetPerson.id,
              r: Math.round(cr.r),
              c: Math.round(cr.c),
            });
          }
        }
      } else {
        cr.state = 'patrolling';
        cr.targetPersonId = undefined;
        if (Math.hypot(cr.targetR - cr.r, cr.targetC - cr.c) < 0.2 || rng.chance(0.2)) {
          const forestPatrol: TileData[] = [];
          for (let dr = -2; dr <= 2; dr++) {
            for (let dc = -2; dc <= 2; dc++) {
              const t = world.grid[Math.round(cr.homeR) + dr]?.[Math.round(cr.homeC) + dc];
              if (t && t.terrain === 'forest' && !t.building) forestPatrol.push(t);
            }
          }
          if (forestPatrol.length) {
            const p = rng.pick(forestPatrol);
            cr.targetR = p.r + (rng.next() - 0.5) * 0.3;
            cr.targetC = p.c + (rng.next() - 0.5) * 0.3;
          } else {
            cr.targetR = cr.homeR;
            cr.targetC = cr.homeC;
          }
        }
      }

      const dr = cr.targetR - cr.r;
      const dc = cr.targetC - cr.c;
      const dist = Math.hypot(dr, dc);
      if (dist > 0.05) {
        const speed = cr.state === 'stalking' ? 0.55 : 0.24;
        const step = Math.min(dist, speed);
        const nr = cr.r + (dr / dist) * step;
        const nc = cr.c + (dc / dist) * step;
        const nextTile = world.grid[Math.round(nr)]?.[Math.round(nc)];
        if (nextTile && (nextTile.terrain === 'forest' || Math.hypot(nr - cr.homeR, nc - cr.homeC) <= 2.8)) {
          cr.r = nr;
          cr.c = nc;
          if (Math.abs(dc) > 0.02) cr.facing = dc >= 0 ? 1 : -1;
        }
      }
      continue;
    }

    // D. Apex Dragon (Story Seed #9)
    if (cr.role === 'apex') {
      const orbitAngle = world.totalDays * 0.16;
      cr.targetR = cr.homeR + Math.sin(orbitAngle) * 1.4;
      cr.targetC = cr.homeC + Math.cos(orbitAngle) * 1.4;
      cr.r += (cr.targetR - cr.r) * 0.35;
      cr.c += (cr.targetC - cr.c) * 0.35;
      cr.facing = Math.cos(orbitAngle) >= 0 ? 1 : -1;
      if (cr.kind === 'gryphon') {
        // The gryphon swoops on the nearest pasture now and then and carries off a sheep or a cow
        if (world.totalDays % 30 === 0 && rng.chance(0.5)) {
          const prey = creatures.filter((x) => x.role === 'livestock' && x.hp > 0 &&
            Math.hypot(x.r - cr.homeR, x.c - cr.homeC) <= 9)
            .sort((a, b) => Math.hypot(a.r - cr.homeR, a.c - cr.homeC) - Math.hypot(b.r - cr.homeR, b.c - cr.homeC))[0];
          if (prey) {
            prey.hp = 0;
            const farm = world.grid[Math.round(prey.homeR)]?.[Math.round(prey.homeC)]?.building;
            const owner = farm?.clanId ? world.clans[farm.clanId] : null;
            if (owner) owner.stockpile.food = Math.max(0, owner.stockpile.food - 6);
            addEvent(world, {
              category: 'world',
              title: `Gryphon takes a ${prey.kind}`,
              description: `The gryphon of the crags stooped on ${owner ? `${owner.name}'s` : 'a'} pasture and carried off a ${prey.kind}.`,
              clanId: owner?.id, r: Math.round(prey.r), c: Math.round(prey.c),
            });
          }
        }
        continue;
      }
      if (world.totalDays % 28 === 0 && rng.chance(0.55)) {
        const farms = world.grid.flat().filter((t) => t.building?.type === 'farm' && t.building.stage === 'complete');
        if (farms.length > 0) {
          const target = rng.pick(farms);
          target.disasterEffect = { type: 'fire', daysLeft: 4 };
          const owner = target.building?.clanId ? world.clans[target.building.clanId] : null;
          if (owner) {
            owner.stockpile.food = Math.max(0, owner.stockpile.food - 12);
            addEvent(world, {
              category: 'world',
              title: 'Wyrm shadow over the fields',
              description: `The high-crag dragon swept over ${owner.name}'s pastures, scorching crops at (${target.r}, ${target.c}).`,
              clanId: owner.id,
              r: target.r,
              c: target.c,
            });
          }
        }
      }
    }
  }

  world.creatures = creatures.filter((c) => c.hp > 0);
  stepCaravansDaily(world);
}

export function dispatchTradeCaravan(
  world: WorldState,
  fromClan: Clan,
  toClan: Clan,
  cargoRes: ResourceType,
  cargoAmount: number,
  rng: SeededRNG
): CaravanEntity | null {
  if (!world.caravans) world.caravans = [];
  if (world.caravans.filter((c) => c.clanId === fromClan.id).length >= 2) return null;

  const fromCap = Object.values(world.settlements).find((s) => s.clanId === fromClan.id && s.isCapital)
    ?? Object.values(world.settlements).find((s) => s.clanId === fromClan.id);
  const toCap = Object.values(world.settlements).find((s) => s.clanId === toClan.id && s.isCapital)
    ?? Object.values(world.settlements).find((s) => s.clanId === toClan.id);
  if (!fromCap || !toCap) return null;

  if ((fromClan.stockpile[cargoRes] || 0) < cargoAmount) return null;

  const docksFrom = world.grid.flat().find((t) => t.building?.clanId === fromClan.id && t.building.type === 'docks' && t.building.stage === 'complete');
  const docksTo = world.grid.flat().find((t) => t.building?.clanId === toClan.id && t.building.type === 'docks' && t.building.stage === 'complete');

  const boatPath = docksFrom && docksTo
    ? findGridPath(world, docksFrom.r, docksFrom.c, docksTo.r, docksTo.c, { moverClanId: fromClan.id, boat: true })
    : [];
  const landPath = findGridPath(world, fromCap.centerR, fromCap.centerC, toCap.centerR, toCap.centerC, {
    moverClanId: fromClan.id,
    streets: true,
    wade: true,
  });

  const useWater = boatPath.length > 0 && (landPath.length === 0 || fromClan.culture.wayOfLife === 'Seafarers');
  const chosenPath = useWater ? boatPath : landPath;
  if (chosenPath.length === 0) return null;

  fromClan.stockpile[cargoRes] -= cargoAmount;
  const origin = useWater && docksFrom ? { r: docksFrom.r, c: docksFrom.c } : { r: fromCap.centerR, c: fromCap.centerC };
  const target = useWater && docksTo ? { r: docksTo.r, c: docksTo.c } : { r: toCap.centerR, c: toCap.centerC };

  const caravan: CaravanEntity = {
    id: nextId(world, 'crv'),
    kind: useWater ? 'longship' : cargoAmount >= 12 || rng.chance(0.4) ? 'oxwagon' : 'handcart',
    clanId: fromClan.id,
    targetClanId: toClan.id,
    r: origin.r,
    c: origin.c,
    originR: origin.r,
    originC: origin.c,
    targetR: target.r,
    targetC: target.c,
    cargoRes,
    cargoAmount,
    path: chosenPath,
    returning: false,
    progress: 0,
  };
  world.caravans.push(caravan);
  return caravan;
}

function stepCaravansDaily(world: WorldState) {
  if (!world.caravans?.length) return;
  const remaining: CaravanEntity[] = [];

  for (const c of world.caravans) {
    const originClan = world.clans[c.clanId];
    const targetClan = world.clans[c.targetClanId];
    if (!originClan?.alive) continue;

    if (!c.path || c.path.length === 0) {
      if (!c.returning && targetClan?.alive) {
        targetClan.stockpile[c.cargoRes] = (targetClan.stockpile[c.cargoRes] || 0) + c.cargoAmount;
        const goldGain = Math.max(4, Math.round(c.cargoAmount * 0.7));
        originClan.stockpile.gold += goldGain;
        targetClan.stockpile.gold += Math.round(goldGain * 0.35);
        addEvent(world, {
          category: 'diplomacy',
          title: `${originClan.name} caravan delivers ${c.cargoRes}`,
          description: `${originClan.name}'s ${c.kind === 'longship' ? 'trade longship' : 'merchant wagon'} brought ${c.cargoAmount} ${c.cargoRes} to ${targetClan.name} for ${goldGain} gold.`,
          clanId: originClan.id,
          r: Math.round(c.r),
          c: Math.round(c.c),
        });
        c.returning = true;
        c.path = findGridPath(world, c.r, c.c, c.originR, c.originC, {
          moverClanId: c.clanId,
          boat: c.kind === 'longship',
          streets: c.kind !== 'longship',
          wade: c.kind !== 'longship',
        });
        if (c.path.length > 0) remaining.push(c);
      }
      continue;
    }

    const nextWp = c.path[0];
    const tile = world.grid[nextWp.r]?.[nextWp.c];
    const onRoad = tile?.building?.type === 'road' && tile.building.stage === 'complete';
    const onWater = tile && isDeepWater(tile);
    const speed = c.kind === 'longship' && onWater ? 1.15 : onRoad ? ({ dirt: 0.85, cobble: 1.05, concrete: 1.25 } as const)[tile.building?.roadTier ?? 'cobble'] : 0.65;
    c.progress = (c.progress ?? 0) + speed;
    if (c.progress >= 1) {
      c.progress -= 1;
      c.r = nextWp.r;
      c.c = nextWp.c;
      c.path.shift();
    }
    remaining.push(c);
  }

  world.caravans = remaining;
}
