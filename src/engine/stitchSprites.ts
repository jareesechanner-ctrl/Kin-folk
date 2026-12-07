// Stitch "Chronicles of the Clanmaker" sprites, cleaned by tools/stitch/process_stitch.py.
// Everything here is optional art: if an atlas has not loaded, callers fall back to the drawn art.
import { forestStageOf, roadFlankTrees } from '../sim/forest';
import { assetUrl } from './assetUrl';
import type { ArmyUnitType, BuildingType, ConstructionStage, Person, SettlementStage, TerrainType, TileData } from '../sim/types';

interface Frame { x: number; y: number; w: number; h: number; ax: number; ay: number; links?: string[] }
interface Sheet { image: string; kind: 'char' | 'mask' | 'iso' | 'prop'; frames: Record<string, Frame> }
type Manifest = Record<string, Sheet>;

const MANIFEST_URL = assetUrl('/assets/stitch/manifest.json');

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
        img.src = assetUrl(sheet.image);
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
  scale = 1, flip = false, flipY = false,
): boolean {
  const f = frameOf(sheetId, name);
  if (!f) return false;
  ctx.save();
  ctx.translate(x, y);
  if (flip || flipY) ctx.scale(flip ? -1 : 1, flipY ? -1 : 1);
  ctx.drawImage(images[sheetId], f.x, f.y, f.w, f.h, -f.ax * scale, -f.ay * scale, f.w * scale, f.h * scale);
  ctx.restore();
  return true;
}

function hexRgb(color: string): [number, number, number] {
  const h = color.replace('#', '');
  const v = h.length === 3 ? h.split('').map((x) => x + x).join('') : h.slice(0, 6);
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

/**
 * Clan-coloured layer for a sprite frame. It keeps the sprite's own light and shade (folds, armour plates)
 * and only recolours the clothing: the pixels marked by the tint-mask sheet where there is one, otherwise the
 * grey "clan-neutral" cloth the sheets are drawn in (low saturation, mid tones).
 */
function clanLayer(sheet: string, name: string, color: string): HTMLCanvasElement | null {
  const mask = MASK_FOR[sheet];
  const useMask = !!mask && ready(mask);
  const key = `${sheet}|${name}|${color}|${useMask}`;
  const hit = tintCache.get(key);
  if (hit) return hit;
  const f = frameOf(sheet, name);
  if (!f || typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = f.w;
  c.height = f.h;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(images[sheet], f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
  const base = g.getImageData(0, 0, f.w, f.h);
  let maskData: Uint8ClampedArray | null = null;
  const mf = useMask ? frameOf(mask, name) : null;
  if (mf) {
    g.clearRect(0, 0, f.w, f.h);
    // Masks share their frame's anchor; line them up on it
    g.drawImage(images[mask], mf.x, mf.y, mf.w, mf.h, f.ax - mf.ax, f.ay - mf.ay, mf.w, mf.h);
    maskData = g.getImageData(0, 0, f.w, f.h).data;
  }
  const [cr, cg, cb] = hexRgb(color);
  const d = base.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gg = d[i + 1], b = d[i + 2], a = d[i + 3];
    const lum = (r * 0.3 + gg * 0.59 + b * 0.11);
    let cloth: boolean;
    if (maskData) cloth = maskData[i + 3] > 60 && maskData[i] > 50;
    else cloth = a > 0 && Math.max(r, gg, b) - Math.min(r, gg, b) < 26 && lum > 62 && lum < 215;
    if (!cloth || !a) { d[i + 3] = 0; continue; }
    const shade = Math.min(1.3, Math.max(0.3, lum / 165));
    d[i] = Math.min(255, cr * shade);
    d[i + 1] = Math.min(255, cg * shade);
    d[i + 2] = Math.min(255, cb * shade);
  }
  g.clearRect(0, 0, f.w, f.h);
  g.putImageData(base, 0, 0);
  tintCache.set(key, c);
  return c;
}

// ---------- People ----------

const MASK_FOR: Record<string, string> = { villager: 'villager_mask', nobles: 'nobles_mask' };
/** Sheets drawn in clan-neutral grey cloth, recoloured per clan. */
const NEUTRAL_SHEETS = new Set(['villager', 'nobles', 'folk', 'warband', 'cavalry']);

export interface StitchRole { sheet: string; role: string }

export function stitchRoleFor(
  person: Pick<Person, 'job' | 'gender' | 'age'>, unitType?: ArmyUnitType,
): StitchRole {
  const female = person.gender === 'F';
  if (person.job === 'warrior' || unitType) {
    // Army units use the clan-neutral sheets so they can wear their clan's colour
    switch (unitType) {
      case 'Archers': return { sheet: 'folk', role: 'archer' };
      case 'Mounted Riders': return { sheet: 'cavalry', role: 'knight' };
      case 'Axe Raiders': return { sheet: 'warband', role: 'berserker' };
      default: return { sheet: 'villager', role: 'spearman' };
    }
  }
  if (person.age < 16 || person.job === 'child') return { sheet: 'folk', role: 'child' };
  if (person.job === 'chief') return { sheet: 'nobles', role: female ? 'queen' : 'king' };
  // Role lock: wizards are only ever the High & Arcane era's wizards; priests, healers and every worker in the
  // fields, woods, mines and building sites wear villager or women's clothes
  if (person.job === 'wizard') return { sheet: 'warband', role: 'wizard' };
  if (person.job === 'priest') return { sheet: 'folk', role: 'elder' };
  if (person.job === 'scholar') return ready('modern') ? { sheet: 'modern', role: 'scholar' } : { sheet: 'folk', role: 'elder' };
  if (person.job === 'elder' || person.age >= 60) return { sheet: 'folk', role: 'elder' };
  if (female) return { sheet: 'nobles', role: 'woman' };
  if (person.job === 'healer') return { sheet: 'folk', role: 'elder' };
  if (['smith', 'builder', 'miner', 'crafter'].includes(person.job)) return { sheet: 'villager', role: 'smith' };
  return { sheet: 'villager', role: 'farmer' };
}

export type StitchPose = 'idle' | 'walk1' | 'walk2' | 'work' | 'back';

/** Sheets drawn facing right (the rest face left). */
const FACES_RIGHT = new Set(['levy', 'units', 'cavalry']);

/** Frame name for a pose. The spear levy strip has its own walk and thrust frames; the unit sheet one pose each. */
function frameName(sheet: string, role: string, pose: StitchPose): string {
  if (sheet === 'levy') {
    return ({ idle: 'idle', walk1: 'walk1', walk2: 'walk3', work: 'attack2', back: 'walk1' } as const)[pose];
  }
  if (sheet === 'units') return role;
  if (sheet === 'cavalry') {
    // knight1 standing, knight2 walking, knight3 lowering the lance, knight4-6 the charge
    return `${role}${({ idle: 1, walk1: 4, walk2: 6, work: 5, back: 2 } as const)[pose]}`;
  }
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

  ctx.fillStyle = 'rgba(28, 32, 24, 0.35)';
  ctx.beginPath();
  ctx.ellipse(x, y, f.w * s * 0.3, 2.2, 0, 0, Math.PI * 2);
  ctx.fill();

  drawStitchFrame(ctx, sheet, name, x, y, s, flip);
  // Clan colour on the clothing (sheets drawn in clan-neutral grey, or marked by a tint mask)
  const layer = NEUTRAL_SHEETS.has(sheet) ? clanLayer(sheet, name, opts.clanColor) : null;
  if (layer) {
    ctx.save();
    ctx.translate(x, y);
    if (flip) ctx.scale(-1, 1);
    ctx.globalAlpha = 0.9;
    ctx.drawImage(layer, -f.ax * s, -f.ay * s, f.w * s, f.h * s);
    ctx.restore();
  } else {
    ctx.strokeStyle = opts.clanColor;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(x, y, Math.max(5, f.w * s * 0.28), 2.4, 0, 0, Math.PI * 2);
    ctx.stroke();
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
  quarry: ['mines', 'quarry'],
  mine: ['pits', 'mine'],
  smithy: ['buildings', 'forge'],
  market: ['buildings', 'market'],
  temple: ['civic', 'chapel'],
  healer_hut: ['buildings', 'healer'],
  barracks: ['buildings', 'barracks'],
  watchtower: ['civic', 'tower_a'],
  docks: ['rural', 'fishing_dock'],
  tavern: ['buildings', 'tavern'],
  workshop: ['rural', 'watermill'],
  schoolhouse: ['castles', 'schoolhouse'],
  scriptorium: ['castles', 'scriptorium'],
  alchemist: ['castles', 'alchemist'],
  steel_mill: ['modernb', 'steel_mill'],
  research_lab: ['modernb', 'observatory'],
  hospital: ['modernb', 'hospital'],
  monument: ['civic', 'obelisk_a'],
};

/** Building art for a tile. Walls, gatehouses, roads and bridges keep the game's own drawing. */
export function stitchBuildingArt(
  type: BuildingType, stage: ConstructionStage, townStage?: SettlementStage, houseTier?: 1 | 2 | 3 | 4,
): [string, string] | null {
  if (type === 'wall' || type === 'gatehouse' || type === 'bridge') return null;
  // Roads have no finished art of their own, but are staked out like any other build while under way
  if (type === 'road') return stage === 'complete' ? null : ['construction', 'foundation'];
  if (!COMPLETE_ART[type]) return null;
  if (stage === 'foundation') return ['construction', 'foundation'];
  if (stage === 'framing') return ['construction', 'framing'];
  if (stage === 'finishing') return ['construction', 'finishing'];
  if (townStage && ready('castles')) {
    // Homes by tier: thatch hut (Settlement), timber townhouse (Town & Craft), stone manor (Kingdom & Siege),
    // brick apartment block (High era)
    if (type === 'house') {
      const tier = houseTier ?? 2;
      if (tier === 4 && ready('dwelling')) return ['dwelling', 'apartment'];
      return tier === 1 ? ['castles', 'thatch_hut'] : tier === 2 ? ['castles', 'townhouse'] : ['castles', 'stone_manor'];
    }
    // The clan seat: longhouse, then a great hall, then a stone castle
    if (type === 'longhouse' && townStage !== 'Hamlet' && townStage !== 'Village') {
      return townStage === 'Town' ? ['castles', 'great_hall'] : ['castles', 'stone_castle'];
    }
  }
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
/** The era defence piece for a wall, gate or tower tier, from the era palisade, concrete and tower sheets. */
export function eraDefencePiece(
  type: 'wall' | 'gatehouse' | 'watchtower', tier: number, axis: 'r' | 'c' | 'corner', arcane = false,
): [string, string] | null {
  if (type === 'watchtower') {
    if (tier >= 4) return ['con4', 'bunker'];
    if (arcane && tier >= 3) return ['etowers', 'era3'];
    if (tier >= 2) return ['etowers', 'era2'];
    return ['pal4', 'tower'];
  }
  if (type === 'gatehouse') return tier >= 4 ? ['con4', 'gate'] : tier <= 1 ? ['pal4', 'gate'] : null;
  if (tier >= 4) return axis === 'corner' ? ['con4', 'bunker'] : ['con4', axis === 'c' ? 'wall_c' : 'wall_r'];
  if (tier <= 1) return axis === 'corner' ? ['pal4', 'tower'] : ['pal4', axis === 'c' ? 'wall_c' : 'wall_r'];
  return null;
}

export function drawStitchDefence(
  ctx: CanvasRenderingContext2D, type: 'wall' | 'gatehouse' | 'watchtower', tier: number, axis: 'r' | 'c' | 'corner',
  ox: number, oy: number, alpha = 1, breached = false, arcane = false,
): boolean {
  // The era sheets first: timber palisade (Era 1), concrete blast walls and bunkers (Era 4), the era towers
  const era = eraDefencePiece(type, tier, axis, arcane);
  if (era && frameOf(era[0], era[1])) {
    ctx.save();
    ctx.globalAlpha = alpha;
    if (breached) {
      ctx.beginPath();
      ctx.rect(ox - 40, oy - 60, 208, 228);
      ctx.rect(ox + 52, oy - 60, 24, 228);
      ctx.clip('evenodd');
    }
    // A gate across a column-running wall faces the other way
    drawStitchFrame(ctx, era[0], era[1], ox + 64, oy + 96, fitScale(era[0], era[1]), type === 'gatehouse' && axis === 'c');
    ctx.restore();
    return true;
  }
  if (type === 'watchtower') return false;
  // Grassless modular sheet first: palisades in both directions, the palisade corner and the gatehouse
  const modular = type === 'gatehouse' ? 'gatehouse'
    : tier <= 1 ? (axis === 'corner' ? 'palisade_corner' : axis === 'c' ? 'palisade_c' : 'palisade_r') : null;
  if (modular && frameOf('walls2', modular)) {
    ctx.save();
    ctx.globalAlpha = alpha;
    if (breached) {
      ctx.beginPath();
      ctx.rect(ox - 40, oy - 40, 208, 208);
      ctx.rect(ox + 52, oy - 40, 24, 208);
      ctx.clip('evenodd');
    }
    drawStitchFrame(ctx, 'walls2', modular, ox + 64, oy + 96, fitScale('walls2', modular), type === 'gatehouse' && axis === 'c');
    ctx.restore();
    return true;
  }
  // Stone walls: straight grassless segments, the modular turret at corners
  if (type === 'wall' && tier >= 2) {
    const [sheet, piece] = axis === 'corner' ? ['walls2', 'stone_v_turret'] : ['swalls', axis === 'c' ? 'stone_c' : 'stone_r'];
    if (frameOf(sheet, piece)) {
      ctx.save();
      ctx.globalAlpha = alpha;
      if (breached) {
        ctx.beginPath();
        ctx.rect(ox - 40, oy - 40, 208, 208);
        ctx.rect(ox + 52, oy - 40, 24, 208);
        ctx.clip('evenodd');
      }
      drawStitchFrame(ctx, sheet, piece, ox + 64, oy + 96, fitScale(sheet, piece));
      ctx.restore();
      return true;
    }
  }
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
  if (breached) {
    // A breach: the middle of the wall is knocked out, leaving the two ends standing
    ctx.beginPath();
    ctx.rect(ox - 40, oy - 40, 208, 208);
    ctx.rect(ox + 52, oy - 40, 24, 208);
    ctx.clip('evenodd');
  }
  drawStitchFrame(ctx, 'walls', name, ox + 64, oy + 96, tier >= 3 && type === 'wall' ? 1.1 : 1, flip);
  ctx.restore();
  return true;
}

/**
 * One frame of a 6-frame animated row (siege6: catapult/ram/ballista, vfx: clash/arrows/blast).
 * t is in cycles: frame = floor(t * 6) mod 6. Returns false if the sheet is not loaded.
 */
export function drawStitchAnim(
  ctx: CanvasRenderingContext2D, sheet: 'siege6' | 'vfx', row: string, t: number,
  x: number, y: number, scale = 1, flip = false, alpha = 1,
): boolean {
  const i = (((Math.floor(t * 6) % 6) + 6) % 6) + 1;
  if (!frameOf(sheet, `${row}${i}`)) return false;
  ctx.save();
  ctx.globalAlpha = alpha;
  const ok = drawStitchFrame(ctx, sheet, `${row}${i}`, x, y, scale, flip);
  ctx.restore();
  return ok;
}

/** Siege engines from the siege sheet, drawn with their base at (x, y). */
export function drawStitchSiege(
  ctx: CanvasRenderingContext2D, name: 'ram' | 'trebuchet' | 'siege_tower' | 'ballista',
  x: number, y: number, scale: number, flip: boolean,
): boolean {
  return drawStitchFrame(ctx, 'siege', name, x, y, scale, flip);
}

/** Ruin art for a breached or burned building, picked per tile so a sacked town is not one repeated ruin. */
export function stitchRuinArt(type: BuildingType, r: number, c: number): [string, string] {
  const pick = (names: string[]) => names[(r * 7 + c * 3) % names.length];
  if (type === 'house' || type === 'healer_hut' || type === 'farm' || type === 'granary') {
    return ['ruins', 'burned_cottage'];
  }
  if (type === 'watchtower' || type === 'barracks' || type === 'gatehouse') {
    return ['ruins', pick(['ruin_tower', 'ruin_tower_banner'])];
  }
  if (type === 'temple' || type === 'monument') return ['ruins', pick(['ruin_arch', 'ruin_arch_b'])];
  if (type === 'quarry' || type === 'mine') return ['pits', 'flooded'];
  return ['ruins', pick(['ruin_house_a', 'ruin_house_b', 'ruin_house_c', 'ruin_house_d'])];
}

function tileHash(r: number, c: number, i: number): number {
  let h = (r * 374761393 + c * 668265263 + i * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Mountain tiles: one to three loose boulders scattered on the drawn ground instead of a solid rock block.
 * Tiles holding stone, iron or gold also get a small ore outcrop.
 */
export function drawMountainRocks(
  ctx: CanvasRenderingContext2D, r: number, c: number, ox: number, oy: number, ore: boolean,
): boolean {
  if (!ready('rocks')) return false;
  const names = ['boulder_a', 'boulder_b', 'boulder_c', 'boulder_d'];
  const count = 1 + Math.floor(tileHash(r, c, 1) * 3);
  // Spots inside the diamond, back to front so nearer boulders overlap farther ones
  const spots = [[-26, -10], [22, -8], [-4, 2], [30, 6], [-30, 8], [4, 14]];
  const start = Math.floor(tileHash(r, c, 2) * spots.length);
  const chosen = Array.from({ length: count }, (_, i) => spots[(start + i * 2) % spots.length])
    .sort((a, b) => a[1] - b[1]);
  chosen.forEach(([dx, dy], i) => {
    const name = names[Math.floor(tileHash(r, c, 3 + i) * names.length)];
    drawStitchFrame(ctx, 'rocks', name, ox + 64 + dx, oy + 96 + dy, 0.85 + tileHash(r, c, 9 + i) * 0.35,
      tileHash(r, c, 20 + i) < 0.5);
  });
  if (ore) drawStitchFrame(ctx, 'props', 'ore_outcrop', ox + 70, oy + 108, 0.7);
  return true;
}

/**
 * Mountain tiles from the peaks sheet: walkable passes, iron-vein ridges where the tile holds iron,
 * snow-capped twin peaks in winter and on some high tiles, granite peaks elsewhere. One tile wide.
 */
export function drawMountainPeak(
  ctx: CanvasRenderingContext2D, tile: Pick<TileData, 'r' | 'c' | 'resource' | 'mountainPass'>,
  ox: number, oy: number, winter: boolean,
): boolean {
  if (!ready('peaks')) return false;
  const { r, c } = tile;
  const name = tile.mountainPass ? 'pass'
    : tile.resource === 'iron' ? 'iron_ridge'
      : winter || tileHash(r, c, 31) < 0.3 ? 'snow_peaks' : 'granite_peak';
  return drawStitchFrame(ctx, 'peaks', name, ox + 64, oy + 96, fitScale('peaks', name), tileHash(r, c, 32) < 0.5);
}

export type MassifArt = 'granite_massif' | 'granite_quarry' | 'iron_massif' | 'iron_mine';

/**
 * A multi-tile mountain massif from the Multi-Tile Mountains sheet, drawn once at the group's bottom-front tile so
 * it spans its whole 2x2 or 3x3 block and towers over houses and keeps. A quarry or deep mine built anywhere on the
 * massif swaps the art for the carved variant. Returns false while the sheet is loading.
 */
export function drawMountainMassif(
  ctx: CanvasRenderingContext2D,
  span: 2 | 3,
  art: MassifArt,
  ox: number,
  oy: number,
  flip = false,
): boolean {
  if (!ready('massifs') || !frameOf('massifs', art)) return false;
  // The block's ground centre sits (span - 1) / 2 tiles up both axes from the anchor tile's centre
  const cx = ox + 64;
  const cy = oy + 96 - (span - 1) * 32;
  return drawStitchFrame(ctx, 'massifs', art, cx, cy, (span * TILE_W) / 384, flip);
}

/** Which massif art a group shows: carved when it holds a finished quarry or mine, iron when iron is the main vein. */
export function massifArtFor(carved: 'quarry' | 'mine' | null, ironTiles: number, tiles: number): MassifArt {
  if (carved === 'mine') return 'iron_mine';
  if (carved === 'quarry') return 'granite_quarry';
  return ironTiles * 2 > tiles ? 'iron_massif' : 'granite_massif';
}

/** A fishing longship moored on a water tile beside a dock, rocking gently. */
export function drawDockBoat(
  ctx: CanvasRenderingContext2D, r: number, c: number, ox: number, oy: number, time: number,
): boolean {
  const name = (r + c) % 2 ? 'skiff_a' : 'skiff_b';
  const bob = Math.sin(time * 1.6 + r + c) * 1.2;
  return drawStitchFrame(ctx, 'boats', name, ox + 64, oy + 104 + bob, 0.8, (r * 3 + c) % 2 === 0);
}

// Road decals: each piece records which tile edges its path reaches. Flat decals can be mirrored either way:
// a horizontal flip swaps upper-right/upper-left and lower-left/lower-right, a vertical flip swaps
// upper-right/lower-right and upper-left/lower-left.
const FLIP_X: Record<string, string> = { 'dr-1': 'dc-1', 'dc-1': 'dr-1', 'dr+1': 'dc+1', 'dc+1': 'dr+1' };
const FLIP_Y: Record<string, string> = { 'dr-1': 'dc+1', 'dc+1': 'dr-1', 'dc-1': 'dr+1', 'dr+1': 'dc-1' };

/** Road edges a tile needs, e.g. ['dr-1', 'dc+1'], drawn with dirt or cobble pieces from the roads sheet. */
export function drawRoadDecal(
  ctx: CanvasRenderingContext2D,
  needed: string[],
  ox: number,
  oy: number,
  roadTier: 'dirt' | 'cobble' = 'cobble'
): boolean {
  if (!ready('roads')) return false;
  const want = new Set(needed.length ? needed : ['dc-1', 'dc+1']);
  if (want.size === 1) {
    const [only] = want;
    want.add(only.startsWith('dr') ? (only === 'dr-1' ? 'dr+1' : 'dr-1') : (only === 'dc-1' ? 'dc+1' : 'dc-1'));
  }
  const pieces =
    roadTier === 'dirt'
      ? want.size >= 3 ? ['dirt_cross'] : ['dirt_straight', 'dirt_corner']
      : want.size >= 3 ? ['cobble_t'] : ['cobble_straight', 'cobble_corner'];
  for (const name of pieces) {
    const f = frameOf('roads', name);
    if (!f?.links) continue;
    for (const fx of [false, true]) {
      for (const fy of [false, true]) {
        const got = f.links.map((l) => (fy ? FLIP_Y[fx ? FLIP_X[l] : l] : fx ? FLIP_X[l] : l));
        const match = want.size >= 3 || (got.length === want.size && got.every((l) => want.has(l)));
        if (match) return drawStitchFrame(ctx, 'roads', name, ox + 64, oy + 96, 1, fx, fy);
      }
    }
  }
  return false;
}

/** Draw iso art so its ground diamond sits on the tile whose 128x128 cell starts at (ox, oy). */
export function drawStitchTile(ctx: CanvasRenderingContext2D, art: [string, string], ox: number, oy: number): boolean {
  return drawStitchFrame(ctx, art[0], art[1], ox + 64, oy + 96, fitScale(art[0], art[1], maxWidthFor(art[1])));
}

/** Tile width in screen pixels. Art is never drawn wider than this (keeps and castles up to 1.2x). */
export const TILE_W = 128;
const WIDE_ART = new Set(['stone_castle', 'motte_keep', 'great_hall', 'clan_hall']);
function maxWidthFor(name: string): number {
  return WIDE_ART.has(name) ? TILE_W * 1.2 : TILE_W;
}

/** Scale that keeps a frame within maxW pixels wide (never enlarges). */
export function fitScale(sheetId: string, name: string, maxW = TILE_W): number {
  const f = frameOf(sheetId, name);
  return f && f.w > maxW ? maxW / f.w : 1;
}

// Ambient life sheets (wild, herd, carts): six-frame rows that all face right, stored at twice map size.
const GRAZE_FRAME: Record<string, number> = { stag: 2, boar: 1, wolf: 1, bear: 1, sheep: 4, cow: 4 };
const WALK_FRAMES: Record<string, number[]> = {
  stag: [3, 4, 5, 6], boar: [1, 2, 3, 4, 5, 6], wolf: [1, 2, 3, 4, 5, 6], bear: [1, 2, 3, 4, 5, 6],
  sheep: [1, 2, 3, 5, 6], cow: [1, 2, 3, 6], handcart: [1, 2, 3, 4, 5, 6], oxwagon: [1, 2, 3, 4, 5],
  longship: [1, 2, 3, 4, 5],
};
const AMBIENT_SHEET: Record<string, string> = {
  stag: 'wild', boar: 'wild', wolf: 'wild', bear: 'herd', sheep: 'herd', cow: 'herd',
  handcart: 'carts', oxwagon: 'carts', longship: 'carts',
};

/**
 * An animal, cart or ship with its feet (or waterline) at (x, y). Moving creatures cycle their walk frames,
 * standing ones hold a grazing pose. flip turns a right-facing sprite to face left.
 */
export function drawAmbient(
  ctx: CanvasRenderingContext2D, kind: string, x: number, y: number, t: number,
  moving: boolean, flip: boolean, scale = 0.5,
): boolean {
  const sheet = AMBIENT_SHEET[kind];
  const walk = WALK_FRAMES[kind];
  if (!sheet || !walk) return false;
  const i = moving || !(kind in GRAZE_FRAME) ? walk[Math.floor(t * 7) % walk.length] : GRAZE_FRAME[kind];
  return drawStitchFrame(ctx, sheet, `${kind}${i}`, x, y, scale, flip);
}

/** White standard cloth recoloured to the clan colour (pole and gilt finials keep their own colours). */
function standardLayer(name: string, color: string): HTMLCanvasElement | null {
  const key = `standards|${name}|${color}`;
  const hit = tintCache.get(key);
  if (hit) return hit;
  const f = frameOf('standards', name);
  if (!f || typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = f.w;
  c.height = f.h;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(images.standards, f.x, f.y, f.w, f.h, 0, 0, f.w, f.h);
  const img = g.getImageData(0, 0, f.w, f.h);
  const d = img.data;
  const [cr, cg, cb] = hexRgb(color);
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    const lum = r * 0.3 + gg * 0.59 + b * 0.11;
    if (!d[i + 3] || Math.max(r, gg, b) - Math.min(r, gg, b) > 30 || lum < 110) { d[i + 3] = 0; continue; }
    const shade = Math.min(1.25, Math.max(0.45, lum / 215));
    d[i] = Math.min(255, cr * shade);
    d[i + 1] = Math.min(255, cg * shade);
    d[i + 2] = Math.min(255, cb * shade);
  }
  g.putImageData(img, 0, 0);
  tintCache.set(key, c);
  return c;
}

/**
 * A tall war standard (squad leads) or the larger royal banner (kings and captains) in the clan's colour,
 * planted with its foot at (x, y). The cloth sways gently.
 */
export function drawClanStandard(
  ctx: CanvasRenderingContext2D, kind: 'standard' | 'royal', x: number, y: number, color: string,
  scale = 0.16, sway = 0,
): boolean {
  const f = frameOf('standards', kind);
  if (!f) return false;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(sway * 0.03);
  ctx.drawImage(images.standards, f.x, f.y, f.w, f.h, -f.ax * scale, -f.ay * scale, f.w * scale, f.h * scale);
  const layer = standardLayer(kind, color);
  if (layer) ctx.drawImage(layer, -f.ax * scale, -f.ay * scale, f.w * scale, f.h * scale);
  ctx.restore();
  return true;
}

/** A siege ladder leaning on a wall, its foot at (x, y). */
export function drawSiegeLadder(ctx: CanvasRenderingContext2D, x: number, y: number, leanRight: boolean, scale = 0.11): boolean {
  return drawStitchFrame(ctx, 'standards', leanRight ? 'ladder_r' : 'ladder_l', x, y, scale);
}

/**
 * Markers from the map-markers sheet, anchored on the ground at (x, y): a clan banner whose grey cloth
 * takes the clan colour, a carved border post, the gold battle-marker frame and a war camp.
 */
export function drawMarker(
  ctx: CanvasRenderingContext2D, name: 'banner' | 'border_post' | 'marker_frame' | 'war_camp',
  x: number, y: number, scale = 1, color?: string, alpha = 1, flip = false,
): boolean {
  const f = frameOf('markers', name);
  if (!f) return false;
  ctx.save();
  ctx.globalAlpha = alpha;
  drawStitchFrame(ctx, 'markers', name, x, y, scale, flip);
  const layer = color ? clanLayer('markers', name, color) : null;
  if (layer) {
    ctx.translate(x, y);
    if (flip) ctx.scale(-1, 1);
    ctx.globalAlpha = alpha * 0.9;
    ctx.drawImage(layer, -f.ax * scale, -f.ay * scale, f.w * scale, f.h * scale);
  }
  ctx.restore();
  return true;
}
