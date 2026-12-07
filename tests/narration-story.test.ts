import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyEvent, deterministicReflection, parseEventLine, parseReflection } from '../src/sim/narration';
import { ensureRelicSites, scoreExpeditionChoices } from '../src/sim/expeditions';
import { stepStoryBeats } from '../src/sim/storyEvents';
import { SeededRNG } from '../src/sim/rng';
import { addEvent } from '../src/sim/people';
import { createInitialWorld } from '../src/sim/worldGen';

test('notable events are voiced offline by someone involved', () => {
  const w = createInitialWorld('voice', 'iron_valley');
  const clan = Object.values(w.clans)[0];
  const ev = addEvent(w, { category: 'war', title: `${clan.name} marches on Foo`, description: 'x', clanId: clan.id });
  assert.equal(ev.voiced?.kind, 'battle');
  assert.ok(ev.voiced!.line.length > 0);
  assert.equal(w.people[ev.voiced!.personId].speechBubble?.text, ev.voiced!.line);
  assert.equal(classifyEvent({ title: 'Ann slays timber wolf', category: 'life' }), null);
  assert.equal(classifyEvent({ title: 'Famine grips X', category: 'clan' }), 'famine');
});

test('reflections and LLM lines are validated against the strict schema', () => {
  const w = createInitialWorld('refl');
  const r = deterministicReflection(w, Object.values(w.clans)[0]);
  assert.equal(r.source, 'offline');
  assert.ok(r.reflection.length > 10);
  assert.equal(parseReflection({ reflection: 'Good year.', priority: 'food', mood: 'grim' }, 3)?.source, 'claude');
  assert.equal(parseReflection({ reflection: 'Good year.', priority: 'dancing', mood: 'grim' }, 3), null);
  assert.equal(parseEventLine({ line: '"Hold the line!"' }), 'Hold the line!');
  assert.equal(parseEventLine({ line: 'word '.repeat(30) }), null);
});

test('each story plays out in four chapters, each once, and every chapter is told', () => {
  const w = createInitialWorld('beats', 'long_winter');
  const rng = new SeededRNG(1);
  w.season = 'Summer';
  w.year = 3;
  stepStoryBeats(w, rng);
  stepStoryBeats(w, rng);
  assert.deepEqual(w.storyBeats, ['long_winter:early']);
  w.year = 12;
  stepStoryBeats(w, rng);
  assert.deepEqual(w.storyBeats, ['long_winter:early', 'long_winter:turn', 'long_winter:mid']);
  w.year = 20;
  stepStoryBeats(w, rng);
  stepStoryBeats(w, rng);
  assert.deepEqual(w.storyBeats, ['long_winter:early', 'long_winter:turn', 'long_winter:mid', 'long_winter:finale']);
  // The story banner reads one told chapter for each, in order
  assert.deepEqual(w.storyLog?.map((ch) => ch.phase), ['early', 'turn', 'mid', 'finale']);
  assert.ok(w.storyLog?.every((ch) => ch.title && ch.text));
});

test('expedition choice follows temperament: pious clans claim relics, aggressive ones raid', () => {
  const w = createInitialWorld('exp');
  const site = ensureRelicSites(w, new SeededRNG(2))[0];
  const clan = Object.values(w.clans)[0];
  Object.assign(clan.temperament, { piety: 95, ambition: 90, aggression: 5, openness: 5, cunning: 5 });
  let s = scoreExpeditionChoices(w, clan, site);
  assert.ok(s.relic > s.trade && s.relic > s.raid);
  site.claimedBy = 'someone';
  Object.assign(clan.temperament, { piety: 5, aggression: 95 });
  s = scoreExpeditionChoices(w, clan, site);
  assert.ok(s.raid > s.trade && s.raid > s.relic);
});
