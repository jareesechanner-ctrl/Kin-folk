// Stitch "Chronicles of the Clanmaker" sprites, cleaned by tools/stitch/process_stitch.py.
// Everything here is optional art: if an atlas has not loaded, callers fall back to the drawn art.
import type { ArmyUnitType, BuildingType, ConstructionStage, Person, TerrainType } from '../sim/types';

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
    switch (unitType) {
      case 'Archers': return { sheet: 'folk', role: 'archer' };
      case 'Axe Raiders': return { sheet: 'warband', role: 'berserker' };
      default: return { sheet: 'villager', role: 'spearman' };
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

/**
 * Draw a person with feet at (x, y). The sheets face left, so facing = 1 (moving right) flips them.
 * Sheets without a tint mask get a clan-coloured ring at the feet instead.
 */
export function drawStitchPerson(
  ctx: CanvasRenderingContext2D, x: number, y: number,
  opts: { role: StitchRole; pose: StitchPose; facing: number; clanColor: string; scale: number },
): boolean {
  const { sheet, role } = opts.role;
  const name = `${role}_${opts.pose}`;
  const f = frameOf(sheet, name);
  if (!f) return false;
  const flip = opts.facing > 0;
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

export function stitchTerrainArt(
  terrain: TerrainType, opts: { winter: boolean; cleared: boolean },
): [string, string] | null {
  if (opts.cleared) return ['terrain', 'cleared'];
  switch (terrain) {
    case 'grassland':
    case 'hills': return ['terrain', opts.winter ? 'snow' : 'grass'];
    case 'forest': return ['terrain', 'forest'];
    case 'mountains': return ['terrain', 'rocks'];
    case 'marsh': return ['terrain', 'marsh'];
    default: return null;
  }
}

/** Draw iso art so its ground diamond sits on the tile whose 128x128 cell starts at (ox, oy). */
export function drawStitchTile(ctx: CanvasRenderingContext2D, art: [string, string], ox: number, oy: number): boolean {
  return drawStitchFrame(ctx, art[0], art[1], ox + 64, oy + 96);
}
