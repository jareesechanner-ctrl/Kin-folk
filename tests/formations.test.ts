import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formationKind, formationSlots } from '../src/engine/formations';

const spread = (slots: { dx: number; dy: number }[]) => {
  const xs = slots.map((s) => s.dx), ys = slots.map((s) => s.dy);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};

test('each unit type gets its own formation', () => {
  assert.equal(formationKind('Spear Levy'), 'phalanx');
  assert.equal(formationKind('Armoured Warriors'), 'phalanx');
  assert.equal(formationKind('Archers'), 'arc');
  assert.equal(formationKind('Mounted Riders'), 'wedge');
});

test('formations are wider than tall, never a vertical stack, and painted back to front', () => {
  for (const unit of ['Spear Levy', 'Archers', 'Mounted Riders'] as const) {
    const slots = formationSlots(10, unit, 1);
    assert.equal(slots.length, 10);
    assert.deepEqual(new Set(slots.map((s) => s.index)).size, 10);
    const { w, h } = spread(slots);
    assert.ok(w > h, `${unit} spreads sideways`);
    for (let i = 1; i < slots.length; i++) assert.ok(slots[i].dy >= slots[i - 1].dy);
    // No two soldiers on the same spot
    const keys = new Set(slots.map((s) => `${Math.round(s.dx)},${Math.round(s.dy)}`));
    assert.equal(keys.size, 10);
  }
});

test('archers stand behind the line; the wedge leads with its point; melee steps forward', () => {
  const forward = (s: { dx: number; dy: number }) => s.dx + s.dy * 0.5; // facing right
  const line = formationSlots(8, 'Spear Levy', 1);
  const arc = formationSlots(8, 'Archers', 1);
  assert.ok(Math.max(...arc.map(forward)) < Math.max(...line.map(forward)));
  const wedge = formationSlots(7, 'Mounted Riders', 1);
  const point = wedge.find((s) => s.index === 0)!;
  assert.ok(wedge.every((s) => forward(s) <= forward(point) + 1e-9));
  const closed = formationSlots(8, 'Spear Levy', 1, 1);
  assert.ok(Math.max(...closed.map(forward)) > Math.max(...line.map(forward)));
});
