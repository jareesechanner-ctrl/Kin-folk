import { nextId } from './people';
import {
  BuildingType,
  Person,
  Settlement,
  WorldState,
} from './types';

export const VALID_SOCIAL_ACTIONS = [
  'Work',
  'Rest at Home',
  'Visit Market',
  'Share Drink at Tavern',
  'Study at Schoolhouse',
  'Pray at Shrine',
  'Patrol Borders',
  'Forage Food',
] as const;

export type ValidSocialAction = (typeof VALID_SOCIAL_ACTIONS)[number];

interface BroadcastNeed {
  type: BuildingType;
  r: number;
  c: number;
  satisfies: 'hunger' | 'energy' | 'warmth' | 'morale';
  actionLabel: string;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function ensureUtilityFields(p: Person) {
  if (!p.needs) {
    p.needs = {
      energy: 80,
      warmth: 80,
      morale: clamp(p.happiness || 70, 5, 100),
    };
  }
  if (!p.moodlets) p.moodlets = [];
  if (!p.memories) p.memories = [];
  if (!p.directionalRelations) p.directionalRelations = {};
  if (!p.actionQueue) p.actionQueue = [];
  if (!p.actionCooldowns) p.actionCooldowns = {};
}

function traitMultiplierForNeed(p: Person, need: 'hunger' | 'energy' | 'warmth' | 'morale'): number {
  let mult = 1.0;
  if (need === 'energy') {
    if (p.traits.includes('Lazy')) mult *= 1.35;
    if (p.traits.includes('Stoic')) mult *= 0.8;
  } else if (need === 'morale') {
    if (p.traits.includes('Curious') || p.traits.includes('Kind')) mult *= 1.25;
    if (p.traits.includes('Stoic')) mult *= 0.85;
  } else if (need === 'warmth') {
    if (p.traits.includes('Stubborn')) mult *= 0.85;
  } else if (need === 'hunger') {
    if (p.traits.includes('Greedy')) mult *= 1.2;
  }
  return mult;
}

export function collectSmartBroadcasts(world: WorldState, clanId: string): BroadcastNeed[] {
  const out: BroadcastNeed[] = [];
  for (let r = 0; r < world.gridSize; r++) {
    for (let c = 0; c < world.gridSize; c++) {
      const b = world.grid[r][c].building;
      if (!b || b.clanId !== clanId || b.stage !== 'complete') continue;
      if (b.type === 'house' || b.type === 'longhouse') {
        out.push({ type: b.type, r, c, satisfies: 'energy', actionLabel: 'Rest at Home' });
        out.push({ type: b.type, r, c, satisfies: 'warmth', actionLabel: 'Warm by Hearth' });
      } else if (b.type === 'tavern') {
        out.push({ type: b.type, r, c, satisfies: 'morale', actionLabel: 'Share Drink at Tavern' });
      } else if (b.type === 'temple') {
        out.push({ type: b.type, r, c, satisfies: 'morale', actionLabel: 'Pray at Shrine' });
      } else if (b.type === 'schoolhouse' || b.type === 'scriptorium') {
        out.push({ type: b.type, r, c, satisfies: 'morale', actionLabel: 'Study at Schoolhouse' });
      } else if (b.type === 'farm' || b.type === 'granary' || b.type === 'market') {
        out.push({ type: b.type, r, c, satisfies: 'hunger', actionLabel: 'Visit Market' });
      }
    }
  }
  return out;
}

export function stepUtilityAiPerson(
  world: WorldState,
  p: Person,
  settlement: Settlement | undefined,
  broadcasts: BroadcastNeed[],
  isMarching: boolean,
  onShift = false,
): { overrideDest: { r: number; c: number } | null } {
  ensureUtilityFields(p);
  const needs = p.needs!;

  // Expire moodlets & speech bubbles
  p.moodlets = (p.moodlets || []).filter((m) => m.expiresDay > world.totalDays);
  if (p.speechBubble && p.speechBubble.expiresDay <= world.totalDays) {
    p.speechBubble = undefined;
  }

  // Non-linear decay curves (accelerating at extremes)
  const season = world.season;
  const energyDecay = 6 + (isMarching ? 7 : 3) + Math.pow((100 - needs.energy) / 100, 1.4) * 3;
  const coldFactor = season === 'Winter' ? 8 : season === 'Autumn' ? 4 : 1;
  const tile = world.grid[Math.round(p.pos.r)]?.[Math.round(p.pos.c)];
  const inShelter = tile?.building && ['house', 'longhouse', 'tavern', 'schoolhouse', 'scriptorium'].includes(tile.building.type);
  const inThatchExposure = settlement?.stage === 'Hamlet' && season === 'Winter';
  const warmthDecay = inShelter ? -18 : coldFactor + (inThatchExposure ? 4 : 0);

  needs.energy = clamp(needs.energy - energyDecay * 0.45, 0, 100);
  needs.warmth = clamp(needs.warmth - warmthDecay * 0.55, 0, 100);

  // Restore needs when standing at matching buildings
  if (inShelter) {
    needs.energy = clamp(needs.energy + 18, 0, 100);
    needs.warmth = clamp(needs.warmth + 20, 0, 100);
  }
  // Morale follows happiness and active moodlets; an evening at the tavern, temple or school lifts it for days
  const moodletSum = (p.moodlets || []).reduce((acc, m) => acc + m.delta, 0);
  const lifted = ['tavern', 'temple', 'schoolhouse', 'scriptorium'].includes(tile?.building?.type ?? '');
  if (lifted && !(p.moodlets || []).some((m) => m.label === 'Good Company')) {
    addMoodletToPerson(world, p, 'Good Company', 10, 6, `An evening at the ${tile!.building!.type.replace('_', ' ')}`);
  }
  needs.morale = clamp(p.happiness + moodletSum * 0.5, 0, 100);

  // Critical interrupts preempt normal tasks immediately
  if (p.retreatTo) {
    p.currentAction = p.currentAction || 'Fleeing Threat';
    return { overrideDest: p.retreatTo };
  }
  if (tile?.disasterEffect && (tile.disasterEffect.type === 'fire' || tile.disasterEffect.type === 'flood')) {
    p.currentAction = `Escaping ${tile.disasterEffect.type}`;
    if (settlement) return { overrideDest: { r: settlement.centerR, c: settlement.centerC } };
  }
  if (isMarching) {
    p.currentAction = 'Marching with Warband';
    return { overrideDest: null };
  }
  if (onShift && needs.warmth > 8) {
    p.currentAction = `Working (${p.job})`;
    return { overrideDest: null };
  }
  if (p.hunger >= 80) {
    p.currentAction = 'Seeking Food (Critical)';
    const granary = broadcasts.find((b) => b.type === 'granary' || b.type === 'farm' || b.type === 'market');
    if (granary) return { overrideDest: { r: granary.r, c: granary.c } };
  }
  if (needs.warmth <= 20 && p.homeTile) {
    p.currentAction = 'Seeking Warmth (Critical)';
    return { overrideDest: p.homeTile };
  }

  // Action queue execution if still valid
  if (p.actionQueue && p.actionQueue.length > 0) {
    const queued = p.actionQueue[0];
    if (queued === 'Share Drink at Tavern') {
      const tav = broadcasts.find((b) => b.type === 'tavern');
      if (tav) {
        p.currentAction = queued;
        if (Math.hypot(p.pos.r - tav.r, p.pos.c - tav.c) <= 0.6) p.actionQueue.shift();
        return { overrideDest: { r: tav.r, c: tav.c } };
      }
    } else if (queued === 'Study at Schoolhouse') {
      const sch = broadcasts.find((b) => b.type === 'schoolhouse' || b.type === 'scriptorium');
      if (sch) {
        p.currentAction = queued;
        if (Math.hypot(p.pos.r - sch.r, p.pos.c - sch.c) <= 0.6) p.actionQueue.shift();
        return { overrideDest: { r: sch.r, c: sch.c } };
      }
    } else if (queued === 'Pray at Shrine') {
      const tmp = broadcasts.find((b) => b.type === 'temple');
      if (tmp) {
        p.currentAction = queued;
        if (Math.hypot(p.pos.r - tmp.r, p.pos.c - tmp.c) <= 0.6) p.actionQueue.shift();
        return { overrideDest: { r: tmp.r, c: tmp.c } };
      }
    }
    p.actionQueue.shift();
  }

  // Score available smart-building broadcasts via: (100 - currentNeed) * traitMultiplier - distancePenalty
  let bestScore = 18; // Threshold below which villager performs regular job/errand
  let bestBroadcast: BroadcastNeed | null = null;
  for (const b of broadcasts) {
    const cd = p.actionCooldowns?.[b.actionLabel] ?? -99;
    if (cd > world.totalDays) continue;

    const currentVal = b.satisfies === 'hunger' ? 100 - p.hunger : needs[b.satisfies];
    const deficit = 100 - currentVal;
    const distPenalty = Math.hypot(p.pos.r - b.r, p.pos.c - b.c) * 3.2;
    const score = deficit * traitMultiplierForNeed(p, b.satisfies) - distPenalty;
    if (score > bestScore) {
      bestScore = score;
      bestBroadcast = b;
    }
  }

  if (bestBroadcast && bestScore >= 32) {
    p.currentAction = bestBroadcast.actionLabel;
    if (Math.hypot(p.pos.r - bestBroadcast.r, p.pos.c - bestBroadcast.c) <= 0.6) {
      p.actionCooldowns![bestBroadcast.actionLabel] = world.totalDays + 4;
    }
    return { overrideDest: { r: bestBroadcast.r, c: bestBroadcast.c } };
  }

  p.currentAction = `Working (${p.job})`;
  return { overrideDest: null };
}

export function addMoodletToPerson(
  world: WorldState,
  p: Person,
  label: string,
  delta: number,
  durationDays: number,
  source: string
) {
  ensureUtilityFields(p);
  p.moodlets = (p.moodlets || []).filter((m) => m.expiresDay > world.totalDays && m.label !== label);
  p.moodlets.push({
    id: nextId(world, 'mdl'),
    label,
    delta,
    expiresDay: world.totalDays + durationDays,
    source,
  });
}
