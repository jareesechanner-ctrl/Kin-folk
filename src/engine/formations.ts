// Army formations on the isometric map, in screen pixels relative to the army's anchor.
// The front line runs along an isometric axis (lower-left to upper-right), perpendicular to the facing,
// so troops read as a line on the ground rather than a vertical stack.
//   Infantry (spears, axes, armour): a two-rank phalanx with a little space between shields
//   Archers: a staggered, curved arc that stands behind where the melee line would be
//   Cavalry: a V-wedge with the leader at the point and the wings trailing out to the flanks
// When the lines meet in melee the formation loosens: each soldier steps forward into a duel.
import type { ArmyUnitType } from '../sim/types';

export type FormationKind = 'phalanx' | 'arc' | 'wedge';

export interface Slot { dx: number; dy: number; index: number }

export function formationKind(unit: ArmyUnitType | undefined): FormationKind {
  if (unit === 'Archers') return 'arc';
  if (unit === 'Mounted Riders') return 'wedge';
  return 'phalanx';
}

const ISO = 1 / Math.hypot(1, 0.5);

/**
 * Slots for `count` soldiers. facing is +1 (towards screen right) or -1. melee 0..1 loosens the
 * formation into duels as the lines close. Returned back to front (painter's order).
 */
export function formationSlots(count: number, unit: ArmyUnitType | undefined, facing: number, melee = 0): Slot[] {
  const kind = formationKind(unit);
  // Forward and lateral unit vectors in screen space (2:1 isometric)
  const fx = facing * ISO, fy = facing * 0.5 * ISO;
  const lx = -ISO, ly = 0.5 * ISO;
  const out: Slot[] = [];
  const place = (index: number, lateral: number, forward: number) => {
    out.push({ index, dx: lx * lateral + fx * forward, dy: ly * lateral + fy * forward });
  };
  if (kind === 'phalanx') {
    const perRank = Math.ceil(count / 2);
    for (let i = 0; i < count; i++) {
      const rank = i < perRank ? 0 : 1;
      const file = rank === 0 ? i : i - perRank;
      const inRank = rank === 0 ? perRank : count - perRank;
      // Rear rank sits half a file over so each man looks between the shoulders in front
      const lateral = (file - (inRank - 1) / 2 + rank * 0.5) * 12;
      // In melee the front rank steps out to fight, alternating so pairs of duellists form
      const lunge = rank === 0 ? melee * (8 + (file % 2) * 6) : melee * 4;
      place(i, lateral, -rank * 12 + lunge);
    }
  } else if (kind === 'arc') {
    for (let i = 0; i < count; i++) {
      const t = i - (count - 1) / 2;
      const lateral = t * 12;
      // Behind the line, curving back at the ends, alternate archers a step back
      const back = 22 + t * t * 0.9 + (i % 2) * 6;
      place(i, lateral, -back + melee * 4);
    }
  } else {
    for (let i = 0; i < count; i++) {
      const step = Math.ceil(i / 2);
      const side = i === 0 ? 0 : i % 2 ? -1 : 1;
      // Riders charge in: the wedge closes up and the point drives forward in melee
      place(i, side * step * 11 * (1 - melee * 0.3), -step * 10 + melee * 12);
    }
  }
  return out.sort((a, b) => a.dy - b.dy);
}
