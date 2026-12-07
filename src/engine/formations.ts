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
export function formationSlots(count: number, unit: ArmyUnitType | undefined, facing: number, melee = 0, spread = 1): Slot[] {
  const kind = formationKind(unit);
  // Forward and lateral unit vectors in screen space (2:1 isometric)
  const fx = facing * ISO, fy = facing * 0.5 * ISO;
  const lx = -ISO, ly = 0.5 * ISO;
  const out: Slot[] = [];
  const place = (index: number, lateral: number, forward: number) => {
    out.push({ index, dx: (lx * lateral + fx * forward) * spread, dy: (ly * lateral + fy * forward) * spread });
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

// ---------- Bannered squads ----------
// An army takes the field as up to five squads, each under its own standard:
//   vanguard  spear and shield line at the front (tightens into a shield wall on contact)
//   archers   a firing line behind the vanguard
//   cavalry   a wedge out on the flank (Kingdom & Siege era onward)
//   wizards   support behind the archers (High & Arcane era only)
//   commander the captain, or the king when the clan leader rides out, under the larger royal banner

export type SquadRole = 'vanguard' | 'archers' | 'cavalry' | 'wizards' | 'commander';
export interface Squad { role: SquadRole; ids: string[] }

/** Split the army's warriors into squads, deterministically, by size, era and the army's main arm. */
export function splitIntoSquads(ids: string[], era: number, unit: ArmyUnitType | undefined): Squad[] {
  const rest = [...ids];
  const squads: Squad[] = [];
  if (rest.length >= 4) squads.push({ role: 'commander', ids: rest.splice(0, 1) });
  const n = rest.length;
  const wizards = era >= 4 ? Math.min(2, Math.floor(n / 6)) : 0;
  const cavalry = era >= 3 && n >= 6 ? Math.round(n * (unit === 'Mounted Riders' ? 0.5 : 0.25)) : 0;
  const archers = n >= 4 ? Math.round(n * (unit === 'Archers' ? 0.6 : 0.3)) : 0;
  // Take k from the back of the column, always leaving at least one for the vanguard
  const take = (k: number) => {
    const m = Math.min(k, rest.length - 1);
    return m > 0 ? rest.splice(rest.length - m, m) : [];
  };
  if (wizards) squads.push({ role: 'wizards', ids: take(wizards) });
  if (cavalry) squads.push({ role: 'cavalry', ids: take(cavalry) });
  if (archers) squads.push({ role: 'archers', ids: take(archers) });
  squads.push({ role: 'vanguard', ids: rest });
  return squads.filter((s) => s.ids.length);
}

/** The unit drawn and the formation used for each squad. */
export const SQUAD_UNIT: Record<SquadRole, ArmyUnitType> = {
  vanguard: 'Spear Levy', archers: 'Archers', cavalry: 'Mounted Riders', wizards: 'Archers', commander: 'Spear Levy',
};

/**
 * Where a squad stands relative to the army's anchor, in screen pixels: forward along the facing, lateral along
 * the front. Marching columns stand loose (x1.3), squads close up on contact (x0.85).
 */
export function squadOffset(role: SquadRole, facing: number, contact: boolean): { dx: number; dy: number } {
  const [lateral, forward] = {
    vanguard: [0, 0], archers: [0, -30], cavalry: [40, -8], wizards: [-14, -46], commander: [-30, -20],
  }[role];
  const k = contact ? 0.85 : 1.3;
  const fx = facing * ISO, fy = facing * 0.5 * ISO, lx = -ISO, ly = 0.5 * ISO;
  return { dx: (lx * lateral + fx * forward) * k, dy: (ly * lateral + fy * forward) * k };
}
