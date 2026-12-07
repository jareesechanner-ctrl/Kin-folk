// Browser-side calls to the narration endpoints. Each returns null on any failure, and callers keep the
// offline line or reflection, so the game never depends on the network.
import { parseEventLine, parseReflection } from './narration';
import type { Clan, ClanReflection, WorldEvent, WorldState } from './types';

export async function requestEventSpeech(world: WorldState, ev: WorldEvent): Promise<string | null> {
  const v = ev.voiced;
  const p = v ? world.people[v.personId] : undefined;
  if (!v || !p || typeof fetch === 'undefined') return null;
  try {
    const res = await fetch('/api/event-speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: v.kind, title: ev.title, description: ev.description, fallbackLine: v.line,
        speaker: { name: p.name, job: p.job, age: p.age, traits: p.traits, clanName: world.clans[p.clanId]?.name ?? 'the clan' },
      }),
    });
    return res.ok ? parseEventLine(await res.json()) : null;
  } catch {
    return null;
  }
}

export async function requestClaudeReflection(world: WorldState, clan: Clan): Promise<ClanReflection | null> {
  const offline = clan.reflection;
  if (!offline || typeof fetch === 'undefined') return null;
  const leader = clan.leaderId ? world.people[clan.leaderId] : null;
  const pop = Object.values(world.people).filter((p) => p.alive && p.clanId === clan.id).length;
  const atWar = Object.values(world.relations).some((r) =>
    (r.state === 'war' || r.state === 'blood_feud') && (r.clanA === clan.id || r.clanB === clan.id));
  const recentEvents = world.events.filter((e) => e.clanId === clan.id && e.year === offline.year).slice(0, 10).map((e) => e.title);
  try {
    const res = await fetch('/api/clan-reflection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clanName: clan.name, leaderName: leader?.name, year: offline.year, values: clan.culture.values,
        temperament: clan.temperament, era: clan.era ?? 1, population: pop, atWar, relics: clan.relics ?? [],
        stockpile: Object.fromEntries(Object.entries(clan.stockpile).map(([k, n]) => [k, Math.round(n as number)])),
        recentEvents, offline,
      }),
    });
    return res.ok ? parseReflection(await res.json(), offline.year) : null;
  } catch {
    return null;
  }
}
