// Stitch "Chronicles of the Clanmaker" sprites, cleaned by tools/stitch/process_stitch.py.
// Everything here is optional art: if an atlas has not loaded, callers fall back to the drawn art.
import { forestStageOf, roadFlankTrees } from '../sim/forest';
import type { ArmyUnitType, BuildingType, ConstructionStage, Person, TerrainType, TileData } from '../sim/types';

interface Frame { x: number; y: number; w: number; h: number; ax: number; ay: number }
interface Sheet { image: string; kind: 'char' | 'mask' | 'iso' | 'prop'; frames: Record<string, Frame> }
type Manifest = Record<string, Sheet>;

const MANIFEST_URL = '/assets/stitch/manifest.json';

let manifest: Manifest | null = null;
const images: Record<string, HTMLImageElement> = {};
const tintCache = new Map<string, HTMLCanvasElement>();
let started = false;

export function loadStitchSprites() {
  if (started || typeof window === 'undefined') return;
  started = true;
  fetch(MANIFEST_URL)
    .then((r) => (r.ok ? r.json() : null))
    .then((m: Manifest | null) => {
      if (!m) return;
      manifest = m;
      for (const [id, sheet] of Object.entries(m)) {
        const img = new Image();
        img.src = sheet.image;
        images[id] = img;
      }
    })
    .catch(() => { /* drawn art stays in use */ });
}

function ready(sheetId: string): boolean {
  const img = images[sheetId];
  return !!manifest?.[sheetId] && !!img && img.complete && img.naturalWidth > 0;
}

function frameOf(sheetId: string, name: string): Frame | null {
  if (!ready(sheetId)) return null;
  return manifest![sheetId].frames[name] ?? null;
}

/** Draw a frame with its anchor at (x, y). Returns false when the art is not available. */
export function drawStitchFrame(
  ctx: CanvasRenderingContext2D, sheetId: string, name: string, x: number, y: number,
  scale = 1, flip = false,
): boolean {
  const f = frameOf(sheetId, name);
  if (!f) return false;
  ctx.save();
  ctx.translate(x, y);
  if (flip) ctx.scale(-1, 1);
  ctx.drawImage(images[sheetId], f.x, f.y, f.w, f.h, -f.ax * scale, -f.ay * scale, f.w * scale, f.h * scale);
  ctx.restore();
  return true;
}

/** Clan-coloured copy of a tint-mask frame: white garment = clan colour, grey = shaded. */
function tintedMask(maskSheet: string, name: string, color: string): HTMLCanvasElement | null {
  const key = `${maskSheet}|${name}|${color}`;
  const hit = tintCache.get(key);
  if (hit) return hit;
  const f = frameOf(maskSheet, name);
  if (!f) return null;
  const c = document.createElement('canvas');
  c.width = f.w;
  c.height = f.h;
  const g = c.getContext('2d');
  if (!g) return null;
  g.drawImage(images[maskSheet], f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
  g.globalCompositeOperation = 'multiply';
  g.fillStyle = color;
  g.fillRect(0, 0, f.w, f.h);
  g.globalCompositeOperation = 'destination-in';
  g.drawImage(images[maskSheet], f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
  tintCache.set(key, c);
  return c;
}

// ---------- People ----------

const MASK_FOR: Record<string, string> = { villager: 'villager_mask', nobles: 'nobles_mask' };

export interface StitchRole { sheet: string; role: string }

export function stitchRoleFor(
  person: Pick<Person, 'job' | 'gender' | 'age'>, unitType?: ArmyUnitType,
): StitchRole {
  const female = person.gender === 'F';
  if (person.job === 'warrior' || unitType) {
    // Army units use the battle sheets: spear levy strip, the archer and mounted lancer, the berserker
    switch (unitType) {
      case 'Archers': return { sheet: 'units', role: 'archer' };
      case 'Mounted Riders': return { sheet: 'units', role: 'rider' };
      case 'Axe Raiders': return { sheet: 'warband', role: 'berserker' };
      default: return { sheet: 'levy', role: 'levy' };
    }
  }
  if (person.age < 16 || person.job === 'child') return { sheet: 'folk', role: 'child' };
  if (person.job === 'chief') return { sheet: 'nobles', role: female ? 'queen' : 'king' };
  if (person.job === 'priest') return { sheet: 'warband', role: 'wizard' };
  if (person.job === 'elder' || person.age >= 60) return { sheet: 'folk', role: 'elder' };
  if (female) return { sheet: 'nobles', role: 'woman' };
  if (person.job === 'healer') return { sheet: 'folk', role: 'elder' };
  if (['smith', 'builder', 'miner', 'crafter'].includes(person.job)) return { sheet: 'villager', role: 'smith' };
  return { sheet: 'villager', role: 'farmer' };
}

export type StitchPose = 'idle' | 'walk1' | 'walk2' | 'work' | 'back';

/** Sheets drawn facing right (the rest face left). */
const FACES_RIGHT = new Set(['levy', 'units']);

/** Frame name for a pose. The spear levy strip has its own walk and thrust frames; the unit sheet one pose each. */
function frameName(sheet: string, role: string, pose: StitchPose): string {
  if (sheet === 'levy') {
    return ({ idle: 'idle', walk1: 'walk1', walk2: 'walk3', work: 'attack2', back: 'walk1' } as const)[pose];
  }
  if (sheet === 'units') return role;
  return `${role}_${pose}`;
}

/**
 * Draw a person with feet at (x, y). The sheets face left, so facing = 1 (moving right) flips them.
 * Sheets without a tint mask get a clan-coloured ring at the feet instead.
 */
export function drawStitchPerson(
  ctx: CanvasRenderingContext2D, x: number, y: number,
  opts: { role: StitchRole; pose: StitchPose; facing: number; clanColor: string; scale: number },
): boolean {
  const { sheet, role } = opts.role;
  const name = frameName(sheet, role, opts.pose);
  const f = frameOf(sheet, name);
  if (!f) return false;
  const flip = FACES_RIGHT.has(sheet) ? opts.facing < 0 : opts.facing > 0;
  const s = opts.scale;
  const mask = MASK_FOR[sheet];

  ctx.fillStyle = 'rgba(28, 32, 24, 0.35)';
  ctx.beginPath();
  ctx.ellipse(x, y, f.w * s * 0.3, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();
  if (!mask || !ready(mask)) {
    ctx.strokeStyle = opts.clanColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(5, f.w * s * 0.28), 2.4, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  drawStitchFrame(ctx, sheet, name, x, y, s, flip);
  if (mask) {
    const tinted = tintedMask(mask, name, opts.clanColor);
    const mf = frameOf(mask, name);
    if (tinted && mf) {
      ctx.save();
      ctx.translate(x, y);
      if (flip) ctx.scale(-1, 1);
      ctx.globalAlpha = 0.82;
      ctx.drawImage(tinted, -mf.ax * s, -mf.ay * s, mf.w * s, mf.h * s);
      ctx.restore();
    }
  }
  return true;
}

/** Mounted riders use the single "Mounted Clan Rider" piece from the livestock sheet. */
export function drawStitchRider(
  ctx: CanvasRenderingContext2D, x: number, y: number, facing: number, clanColor: string, scale: number,
): boolean {
  const ok = drawStitchFrame(ctx, 'livestock', 'rider', x, y + 4, scale, facing > 0);
  if (ok) {
    ctx.strokeStyle = clanColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(x, y + 2, 9, 3, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  return ok;
}

// ---------- Buildings and terrain ----------

const COMPLETE_ART: Partial<Record<BuildingType, [string, string]>> = {
  house: ['buildings', 'cottage'],
  longhouse: ['buildings', 'clan_hall'],
  farm: ['rural', 'wheat_farm'],
  granary: ['buildings', 'granary'],
  lumber_camp: ['buildings', 'lumber_camp'],
  quarry: ['civic', 'quarry'],
  mine: ['civic', 'crystal_mine'],
  smithy: ['buildings', 'forge'],
  market: ['buildings', 'market'],
  temple: ['civic', 'chapel'],
  healer_hut: ['buildings', 'healer'],
  barracks: ['buildings', 'barracks'],
  watchtower: ['civic', 'tower_a'],
  docks: ['rural', 'fishing_dock'],
  tavern: ['buildings', 'tavern'],
  workshop: ['rural', 'watermill'],
  monument: ['civic', 'obelisk_a'],
};

/** Building art for a tile. Walls, gatehouses, roads and bridges keep the game's own drawing. */
export function stitchBuildingArt(type: BuildingType, stage: ConstructionStage): [string, string] | null {
  if (!COMPLETE_ART[type]) return null;
  if (stage === 'foundation') return ['construction', 'foundation'];
  if (stage === 'framing') return ['construction', 'framing'];
  if (stage === 'finishing') return ['construction', 'finishing'];
  return COMPLETE_ART[type]!;
}

/**
 * Props from the seamless sheet's bottom row, stamped on the game's own drawn ground:
 * a tree cluster on forest, felled logs on land being cleared, a rock outcrop on mountains
 * (with its ore flecks only where the tile holds stone, iron or gold).
 * Flat ground (grass, hills, marsh, snow, water) is never tiled with Stitch art.
 */
export function stitchTerrainProp(
  terrain: TerrainType, opts: { resource: string | null | undefined; clearing: boolean },
): string | null {
  if (opts.clearing) return 'logs_stumps';
  if (terrain === 'forest') return 'tree_cluster';
  if (terrain === 'mountains') return 'ore_outcrop';
  return null;
}

export function isStitchReady(sheetId: string): boolean {
  return ready(sheetId);
}

/** Stamp a prop with its base on the centre of the tile whose 128x128 cell starts at (ox, oy). */
export function drawStitchProp(
  ctx: CanvasRenderingContext2D, name: string, ox: number, oy: number, opts: { plainRock?: boolean } = {},
): boolean {
  ctx.save();
  if (opts.plainRock) ctx.filter = 'saturate(0) brightness(0.95)';
  const scale = name === 'ore_outcrop' ? 1.35 : 1;
  const ok = drawStitchFrame(ctx, 'props', name, ox + 64, oy + (name === 'tree_cluster' ? 108 : 106), scale);
  ctx.restore();
  return ok;
}

/**
 * Forest regrowth art from the sparse-forest sheet: stumps, saplings, a young sparse grove, or one of
 * two mature edge groves (picked per tile so a forest is a varied mix, not one repeated block).
 * Returns false when the tile shows no regrowth stage or the art has not loaded.
 */
export function drawForestStage(
  ctx: CanvasRenderingContext2D, tile: Pick<TileData, 'r' | 'c' | 'terrain' | 'forestStage'>, ox: number, oy: number,
): boolean {
  const stage = forestStageOf(tile);
  if (!stage || !ready('regrowth')) return false;
  const name = stage === 4 ? (((tile.r * 7 + tile.c * 13) & 3) === 0 ? 'stage4_b' : 'stage4_a') : `stage${stage}`;
  // Small per-tile nudge so neighbouring groves do not line up in rows
  const jx = (((tile.r * 31 + tile.c * 17) % 9) - 4);
  return drawStitchFrame(ctx, 'regrowth', name, ox + 64 + jx, oy + 106);
}

/** Roads through forest: one or two mature edge trees left standing on the free corners of the tile. */
export function drawRoadFlankTrees(
  ctx: CanvasRenderingContext2D, tile: Pick<TileData, 'r' | 'c' | 'terrain' | 'forestStage'>, ox: number, oy: number,
): boolean {
  const trees = roadFlankTrees(tile);
  if (!trees.length || !ready('regrowth')) return false;
  const spots = (tile.r + tile.c) % 2 ? [[18, 100], [110, 100]] : [[110, 100], [18, 100]];
  trees.forEach((name, i) => drawStitchFrame(ctx, 'regrowth', name, ox + spots[i][0], oy + spots[i][1]));
  return true;
}

/**
 * Walls, palisades and gatehouses from the border-defences sheet.
 * axis 'r' = the wall runs to its row neighbours (lower-left to upper-right on screen, as drawn on the sheet),
 * 'c' = to its column neighbours (mirrored), 'corner' = both.
 */
export function drawStitchDefence(
  ctx: CanvasRenderingContext2D, type: 'wall' | 'gatehouse', tier: number, axis: 'r' | 'c' | 'corner',
  ox: number, oy: number, alpha = 1,
): boolean {
  let name: string;
  let flip = axis === 'c';
  if (type === 'gatehouse') {
    name = axis === 'c' ? 'gate_c' : 'gate_r';
    flip = false;
  } else if (tier <= 1) {
    name = axis === 'corner' ? 'palisade_corner' : 'palisade';
  } else {
    name = axis === 'corner' ? 'stone_corner' : 'stone';
  }
  if (!frameOf('walls', name)) return false;
  ctx.save();
  ctx.globalAlpha = alpha;
  drawStitchFrame(ctx, 'walls', name, ox + 64, oy + 96, tier >= 3 && type === 'wall' ? 1.1 : 1, flip);
  ctx.restore();
  return true;
}

/** Siege engines from the siege sheet, drawn with their base at (x, y). */
export function drawStitchSiege(
  ctx: CanvasRenderingContext2D, name: 'ram' | 'trebuchet' | 'siege_tower' | 'ballista',
  x: number, y: number, scale: number, flip: boolean,
): boolean {
  return drawStitchFrame(ctx, 'siege', name, x, y, scale, flip);
}

/** Draw iso art so its ground diamond sits on the tile whose 128x128 cell starts at (ox, oy). */
export function drawStitchTile(ctx: CanvasRenderingContext2D, art: [string, string], ox: number, oy: number): boolean {
  return drawStitchFrame(ctx, art[0], art[1], ox + 64, oy + 96);
}
