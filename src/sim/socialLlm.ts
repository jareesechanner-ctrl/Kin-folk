import { nextId } from './people';
import { addMoodletToPerson, ensureUtilityFields, VALID_SOCIAL_ACTIONS } from './utilityAi';
import {
  Clan,
  MemoryEntry,
  Person,
  WorldState,
} from './types';

export interface SocialInteractionOutcome {
  dialogue: string;
  relationshipDelta: number;
  moodlet: string;
  nextAction: string;
}

export function addPersonMemory(
  world: WorldState,
  p: Person,
  importance: number,
  tags: string[],
  summary: string
) {
  ensureUtilityFields(p);
  const entry: MemoryEntry = {
    id: nextId(world, 'mem'),
    day: world.totalDays,
    year: world.year,
    season: world.season,
    importance: Math.max(1, Math.min(10, Math.round(importance))),
    tags,
    summary,
  };
  p.memories!.unshift(entry);
  if (p.memories!.length > 32) p.memories!.length = 32;
}

export function topRelevantMemories(p: Person, currentDay: number, queryTags: string[], limit = 5): MemoryEntry[] {
  ensureUtilityFields(p);
  const scored = (p.memories || []).map((m) => {
    const age = Math.max(1, currentDay - m.day);
    const recency = 1 / (1 + age / 45);
    const overlap = m.tags.filter((t) => queryTags.includes(t)).length * 2.5;
    const score = m.importance * 0.9 + recency * 5 + overlap;
    return { m, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.m);
}

export function updateDirectionalRelation(
  world: WorldState,
  speaker: Person,
  listener: Person,
  delta: number
) {
  ensureUtilityFields(speaker);
  ensureUtilityFields(listener);

  const relS = speaker.directionalRelations![listener.id] ?? { friendship: 0, romance: 0, rivalry: 0 };
  relS.friendship = Math.max(-100, Math.min(100, relS.friendship + delta));
  if (delta >= 4 && speaker.age >= 18 && listener.age >= 18 && !speaker.partnerId && speaker.gender !== listener.gender) {
    relS.romance = Math.min(100, relS.romance + delta * 1.6);
  }
  if (delta <= -3) {
    relS.rivalry = Math.min(100, relS.rivalry + Math.abs(delta) * 2);
  }
  relS.lastMetDay = world.totalDays;
  speaker.directionalRelations![listener.id] = relS;

  // Listener reacts slightly asymmetrically based on traits
  const empathy = listener.traits.includes('Kind') || listener.traits.includes('Generous') ? 1 : 0.7;
  const listenerDelta = Math.round(delta * empathy);
  const relL = listener.directionalRelations![speaker.id] ?? { friendship: 0, romance: 0, rivalry: 0 };
  relL.friendship = Math.max(-100, Math.min(100, relL.friendship + listenerDelta));
  if (listenerDelta <= -3) {
    relL.rivalry = Math.min(100, relL.rivalry + Math.abs(listenerDelta) * 1.5);
  }
  relL.lastMetDay = world.totalDays;
  listener.directionalRelations![speaker.id] = relL;

  // Sync legacy binary bond list for compatibility
  if (relS.friendship >= 25 && !speaker.relationships.some((r) => r.targetId === listener.id)) {
    speaker.relationships.push({ targetId: listener.id, type: 'friend' });
  } else if (relS.friendship <= -35 && !speaker.relationships.some((r) => r.targetId === listener.id)) {
    speaker.relationships.push({ targetId: listener.id, type: 'rival' });
  }
}

export function deterministicSocialOutcome(
  world: WorldState,
  speaker: Person,
  listener: Person,
  contextTag: string
): SocialInteractionOutcome {
  const friendlyTrait = speaker.traits.includes('Kind') || speaker.traits.includes('Generous') || speaker.traits.includes('Honest');
  const pricklyTrait = speaker.traits.includes('Hot-headed') || speaker.traits.includes('Jealous') || speaker.traits.includes('Greedy');
  const sameClan = speaker.clanId === listener.clanId;

  let delta = friendlyTrait ? 5 : pricklyTrait ? -4 : 2;
  if (!sameClan) delta -= 1;
  if (speaker.hunger > 70) delta -= 3;

  const dialogue =
    speaker.hunger > 70
      ? 'Granaries look lean—we must bring in more grain.'
      : contextTag === 'crisis'
        ? 'Stay alert; shadows stir beyond the timberline!'
        : delta >= 3
          ? `Well met, ${listener.name}! May our hearths stay bright.`
          : delta <= -2
            ? `Mind your step around here, ${listener.name}.`
            : `Busy ${world.season.toLowerCase()} days keep the clan strong.`;

  const moodlet = delta >= 3 ? 'Inspired' : delta <= -2 ? 'Annoyed' : 'Reflective';
  const nextAction =
    speaker.hunger > 70
      ? 'Visit Market'
      : delta >= 3
        ? 'Share Drink at Tavern'
        : 'Work';

  return {
    dialogue,
    relationshipDelta: Math.max(-10, Math.min(10, delta)),
    moodlet,
    nextAction,
  };
}

export function applySocialOutcome(
  world: WorldState,
  speaker: Person,
  listener: Person,
  outcome: SocialInteractionOutcome
) {
  ensureUtilityFields(speaker);
  const delta = Math.max(-10, Math.min(10, Math.round(outcome.relationshipDelta)));
  const cleanLine = outcome.dialogue.trim().split(/\s+/).slice(0, 15).join(' ');
  const tone = delta >= 2 ? 'positive' : delta <= -2 ? 'negative' : 'neutral';

  speaker.speechBubble = {
    text: cleanLine,
    expiresDay: world.totalDays + 4,
    tone,
  };
  speaker.lastLlmChatDay = world.totalDays;

  const validAction = (VALID_SOCIAL_ACTIONS as readonly string[]).includes(outcome.nextAction)
    ? outcome.nextAction
    : 'Work';
  if (validAction !== 'Work') {
    speaker.actionQueue = [validAction];
  }

  updateDirectionalRelation(world, speaker, listener, delta);
  addMoodletToPerson(
    world,
    speaker,
    outcome.moodlet.slice(0, 24) || 'Stirred',
    delta >= 2 ? 6 : delta <= -2 ? -6 : 2,
    8,
    `Spoke with ${listener.name}`
  );
  addPersonMemory(
    world,
    speaker,
    delta <= -4 || delta >= 6 ? 7 : 4,
    ['social', listener.name.toLowerCase(), tone],
    `Said to ${listener.name}: "${cleanLine}"`
  );
}

/** Finds an eligible notable/proximate pair for an event-driven social meeting (< 2 tiles). */
export function pickNotableMeetingPair(world: WorldState): { speaker: Person; listener: Person; contextTag: string } | null {
  if ((world.lastGlobalLlmDay ?? -99) + 6 > world.totalDays) return null;

  const living = Object.values(world.people).filter((p) => p.alive && p.age >= 14);
  const notables = living.filter((p) => p.isNotable || p.job === 'chief' || p.job === 'scholar');
  const candidates = notables.length > 0 ? notables : living.slice(0, 8);

  for (const s of candidates) {
    if ((s.lastLlmChatDay ?? -99) + 18 > world.totalDays) continue;
    const nearby = living.find(
      (other) =>
        other.id !== s.id &&
        Math.hypot(other.pos.r - s.pos.r, other.pos.c - s.pos.c) < 2.0
    );
    if (nearby) {
      const crisis = s.hunger > 70 || (world.clans[s.clanId]?.stockpile.food ?? 50) < 15;
      return { speaker: s, listener: nearby, contextTag: crisis ? 'crisis' : 'meeting' };
    }
  }
  return null;
}

export async function requestSocialInteraction(
  world: WorldState,
  speaker: Person,
  listener: Person,
  contextTag: string,
  useRemoteLlm: boolean
): Promise<SocialInteractionOutcome> {
  const fallback = deterministicSocialOutcome(world, speaker, listener, contextTag);
  if (!useRemoteLlm || typeof fetch === 'undefined') return fallback;

  const memories = topRelevantMemories(speaker, world.totalDays, ['social', contextTag, listener.name.toLowerCase()], 5);
  const rel = speaker.directionalRelations?.[listener.id];
  try {
    const res = await fetch('/api/social-interact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        speaker: {
          name: speaker.name,
          job: speaker.job,
          traits: speaker.traits,
          hunger: Math.round(speaker.hunger),
          needs: speaker.needs,
          moodlets: (speaker.moodlets || []).slice(0, 3).map((m) => m.label),
          clanName: world.clans[speaker.clanId]?.name ?? 'Clan',
        },
        listener: {
          name: listener.name,
          job: listener.job,
          clanName: world.clans[listener.clanId]?.name ?? 'Clan',
          friendship: rel?.friendship ?? 0,
        },
        contextTag,
        season: world.season,
        memories: memories.map((m) => m.summary),
        actionGuardrails: VALID_SOCIAL_ACTIONS,
      }),
    });
    if (!res.ok) return fallback;
    const data = await res.json();
    if (
      typeof data?.dialogue === 'string' &&
      typeof data?.relationshipDelta === 'number' &&
      typeof data?.moodlet === 'string' &&
      typeof data?.nextAction === 'string'
    ) {
      return data as SocialInteractionOutcome;
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export async function requestClanReflection(
  world: WorldState,
  clan: Clan,
  useRemoteLlm: boolean
): Promise<string | null> {
  const leader = clan.leaderId ? world.people[clan.leaderId] : null;
  const fallback = `${clan.name} closed Year ${world.year - 1} in ${world.season}, weighing ${clan.culture.values.toLowerCase()} against winter stores (${Math.round(clan.stockpile.food)} food, ${Math.round(clan.stockpile.stone)} stone).`;
  if (!useRemoteLlm || typeof fetch === 'undefined') return fallback;

  try {
    const res = await fetch('/api/clan-reflection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clanName: clan.name,
        leaderName: leader?.name ?? clan.name,
        year: world.year - 1,
        values: clan.culture.values,
        thinking: clan.thinking.map((g) => g.goal),
        stockpile: {
          food: Math.round(clan.stockpile.food),
          wood: Math.round(clan.stockpile.wood),
          stone: Math.round(clan.stockpile.stone),
          iron: Math.round(clan.stockpile.iron),
        },
      }),
    });
    if (!res.ok) return fallback;
    const data = await res.json();
    return typeof data?.reflection === 'string' && data.reflection.trim() ? data.reflection.trim() : fallback;
  } catch {
    return fallback;
  }
}
