import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitIntoSquads, squadOffset } from '../src/engine/formations';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

test('armies split into bannered squads by era', () => {
  const early = splitIntoSquads(ids(10), 2, 'Spear Levy').map((s) => s.role);
  assert.deepEqual(early.sort(), ['archers', 'commander', 'vanguard']);
  const late = splitIntoSquads(ids(13), 4, 'Spear Levy');
  assert.deepEqual(late.map((s) => s.role).sort(), ['archers', 'cavalry', 'commander', 'vanguard', 'wizards']);
  // Every warrior is in exactly one squad, and the vanguard is never empty
  assert.equal(late.flatMap((s) => s.ids).length, 13);
  assert.equal(new Set(late.flatMap((s) => s.ids)).size, 13);
  assert.ok(splitIntoSquads(ids(2), 4, 'Archers').some((s) => s.role === 'vanguard'));
});

test('squads stand loose on the march and close up on contact; archers stand behind the vanguard', () => {
  const march = squadOffset('archers', 1, false), contact = squadOffset('archers', 1, true);
  assert.ok(Math.hypot(march.dx, march.dy) > Math.hypot(contact.dx, contact.dy));
  assert.ok(contact.dx < 0, 'facing right, the archers are behind (to the left)');
});
