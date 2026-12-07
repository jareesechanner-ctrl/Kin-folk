// Speech and reflection that work entirely offline. Every notable event (a birth, a promotion, a battle, a
// discovery, a famine) is voiced by someone involved with a line chosen from templates by their traits and a
// hash of the event, and every Spring each clan leader writes a reflection on the year just gone. When the
// AI toggle is on, the App asks the server to rewrite these (Gemini for event lines, Claude for reflections)
// and swaps them in; when it is off, or a call fails, these deterministic versions stand.
import type { Clan, ClanReflection, EventSpeechKind, Person, WorldEvent, WorldState } from './types';

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Which kind of moment an event is, if it is one people talk about. */
export function classifyEvent(ev: Pick<WorldEvent, 'title' | 'category'>): EventSpeechKind | null {
  const t = ev.title;
  if (/\bborn\b|Heir born/i.test(t)) return 'birth';
  if (/starv|famine|hunger|stores run dry/i.test(t)) return 'famine';
  if (/enters the .* era|becomes|named|crowned|chosen|promoted|rises to/i.test(t)) return 'promotion';
  if (/discover|finds|found a|roosts|relic|seam|glint|tracks/i.test(t)) return 'discovery';
  // Battles are war events (marches, declarations, sieges, breaches, raids); beast hunts are not battles
  if (ev.category === 'war') return 'battle';
  return null;
}

const LINES: Record<EventSpeechKind, Record<'bold' | 'kind' | 'wary' | 'plain', string[]>> = {
  birth: {
    bold: ['Another sword-arm for the clan!', 'Born loud. Good. The world needs loud.'],
    kind: ['Welcome, little one. You are loved here.', 'A new hearth-light in the hall tonight.'],
    wary: ['One more mouth. Let the granary hold.', 'Born in hard days. May they be kinder.'],
    plain: ['A child! Ring the hall bell.', 'The clan grows by one tonight.'],
  },
  promotion: {
    bold: ['Now the real work begins.', 'Let the neighbours hear of this.'],
    kind: ['I will not forget who carried me here.', 'This honour belongs to all of us.'],
    wary: ['A higher seat is a longer fall.', 'More eyes on us now. Keep watch.'],
    plain: ['A new age for our people.', 'We have earned this.'],
  },
  battle: {
    bold: ['Shields up! Hold the line!', 'Let them come. We are ready.'],
    kind: ['Bring the wounded home first.', 'No more of ours in the ground.'],
    wary: ['Watch the flanks. They are cunning.', 'Fall back to the wall if it breaks.'],
    plain: ['Steel decides it now.', 'For the clan!'],
  },
  discovery: {
    bold: ['Ours, if we are quick about it.', 'Fortune favours the first to dig.'],
    kind: ['Something to share around the fire.', 'The land gives, if you look.'],
    wary: ['Strange. Tread carefully near it.', 'Others will have seen it too.'],
    plain: ['Come and see this!', 'Mark it on the map.'],
  },
  famine: {
    bold: ['We take what we need, then.', 'Tighten belts. We endure.'],
    kind: ['Feed the children first.', 'Share the last loaf. All of us.'],
    wary: ['The stores are failing. Ration now.', 'Hunger makes enemies of friends.'],
    plain: ['Empty bowls again tonight.', 'We need the harvest in.'],
  },
};

function voiceOf(p: Person): 'bold' | 'kind' | 'wary' | 'plain' {
  const t = p.traits;
  if (t.some((x) => ['Brave', 'Hot-headed', 'Ambitious', 'Greedy'].includes(x))) return 'bold';
  if (t.some((x) => ['Kind', 'Devout', 'Loyal', 'Generous', 'Honest'].includes(x))) return 'kind';
  if (t.some((x) => ['Cunning', 'Jealous', 'Stubborn', 'Stoic'].includes(x))) return 'wary';
  return 'plain';
}

/** The deterministic line for this person and event. */
export function deterministicEventLine(person: Person, kind: EventSpeechKind, eventId: string): string {
  const pool = LINES[kind][voiceOf(person)];
  return pool[hash(`${eventId}:${person.id}`) % pool.length];
}

/** Who speaks for an event: the person it names, else the clan's leader. */
export function speakerFor(world: WorldState, ev: Pick<WorldEvent, 'personId' | 'clanId'>): Person | null {
  const named = ev.personId ? world.people[ev.personId] : undefined;
  if (named?.alive && named.age >= 6) return named;
  const clan = ev.clanId ? world.clans[ev.clanId] : undefined;
  const leader = clan?.leaderId ? world.people[clan.leaderId] : undefined;
  return leader?.alive ? leader : null;
}

/** Give a notable event its spoken line and show it as the speaker's speech bubble. */
export function voiceEvent(world: WorldState, ev: WorldEvent) {
  const kind = classifyEvent(ev);
  if (!kind) return;
  const speaker = speakerFor(world, ev);
  if (!speaker) return;
  const line = deterministicEventLine(speaker, kind, ev.id);
  ev.voiced = { personId: speaker.id, kind, line };
  speaker.speechBubble = {
    text: line, expiresDay: world.totalDays + 3,
    tone: kind === 'birth' || kind === 'promotion' || kind === 'discovery' ? 'positive' : kind === 'famine' ? 'negative' : 'neutral',
  };
}

/** The offline yearly reflection: priority and mood follow from the clan's actual state. */
export function deterministicReflection(world: WorldState, clan: Clan): ClanReflection {
  const people = Object.values(world.people).filter((p) => p.alive && p.clanId === clan.id);
  const pop = people.length;
  const foodPerHead = clan.stockpile.food / Math.max(1, pop);
  const atWar = Object.values(world.relations).some((r) =>
    (r.state === 'war' || r.state === 'blood_feud') && (r.clanA === clan.id || r.clanB === clan.id));
  const leader = clan.leaderId ? world.people[clan.leaderId] : null;
  const who = leader ? `${leader.name} of ${clan.name}` : clan.name;
  const year = world.year - 1;
  let priority: ClanReflection['priority'];
  let mood: ClanReflection['mood'];
  let text: string;
  if (foodPerHead < 3) {
    priority = 'food'; mood = 'grim';
    text = `${who} remembers Year ${year} as a hungry one: ${Math.round(clan.stockpile.food)} food for ${pop} mouths. The fields come before anything else.`;
  } else if (atWar) {
    priority = clan.temperament.aggression >= 55 ? 'war' : 'defence'; mood = 'wary';
    text = `${who} closed Year ${year} with the warhorns still sounding. ${priority === 'war' ? 'The clan means to finish what was started.' : 'The walls must hold until the enemy tires.'}`;
  } else if ((clan.era ?? 1) >= 3) {
    priority = clan.culture.values === 'Knowledge' ? 'knowledge' : 'growth'; mood = 'proud';
    text = `${who} looks back on Year ${year} from a kingdom's height: ${pop} people, stone walls and ${clan.relics?.length ? `the relic of ${clan.relics[0]}` : 'a name the valley knows'}.`;
  } else if (clan.temperament.piety >= 60) {
    priority = 'faith'; mood = 'hopeful';
    text = `${who} gives thanks for Year ${year}: ${pop} souls fed and sheltered. The clan will raise its shrines higher.`;
  } else if (clan.temperament.openness >= 60) {
    priority = 'trade'; mood = 'hopeful';
    text = `${who} counts Year ${year} in friendships made and wares sold, and looks to the roads for more.`;
  } else {
    priority = 'growth'; mood = 'hopeful';
    text = `${who} saw the clan reach ${pop} people in Year ${year}. More homes, more fields, more hands.`;
  }
  return { year, reflection: text, priority, mood, source: 'offline' };
}

/** Each Spring every living clan's leader writes the offline reflection on the year just gone. */
export function writeYearlyReflections(world: WorldState) {
  for (const clan of Object.values(world.clans)) {
    if (clan.alive) clan.reflection = deterministicReflection(world, clan);
  }
}

const PRIORITIES: ClanReflection['priority'][] = ['food', 'defence', 'growth', 'faith', 'trade', 'war', 'knowledge'];
const MOODS: ClanReflection['mood'][] = ['hopeful', 'grim', 'proud', 'wary'];

/** Validate an LLM reflection against the strict schema; null when it does not match. */
export function parseReflection(data: unknown, year: number): ClanReflection | null {
  const d = data as Partial<ClanReflection> | null;
  if (!d || typeof d.reflection !== 'string' || !d.reflection.trim() || d.reflection.length > 400) return null;
  if (!PRIORITIES.includes(d.priority as ClanReflection['priority']) || !MOODS.includes(d.mood as ClanReflection['mood'])) return null;
  return { year, reflection: d.reflection.trim(), priority: d.priority!, mood: d.mood!, source: 'claude' };
}

/** Validate an LLM event line; null when it does not match. */
export function parseEventLine(data: unknown): string | null {
  const d = data as { line?: unknown } | null;
  if (!d || typeof d.line !== 'string') return null;
  const line = d.line.trim().replace(/^["']|["']$/g, '');
  return line && line.split(/\s+/).length <= 16 ? line : null;
}

export { PRIORITIES as REFLECTION_PRIORITIES, MOODS as REFLECTION_MOODS };
