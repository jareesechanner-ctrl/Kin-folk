import { ArmyUnitType } from '../sim/types';
import { assetUrl } from './assetUrl';

export interface ChromaSpriteFrame {
  source: HTMLCanvasElement;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  drawH: number;
}

interface SheetCell {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

interface LoadedSheet {
  canvas: HTMLCanvasElement;
  cells: SheetCell[];
  cols: number;
  rows: number;
  ready: boolean;
}

const SHEET_MAIN_URL = assetUrl('/assets/aistudio/chroma_key_sprite_sheet_label_free_4f8ae2cd.jpeg');
const SHEET_SPEAR_URL = assetUrl('/assets/aistudio/spear_levy_walk_attack_sprite_strip_c0067eae.jpeg');

let mainSheet: LoadedSheet | null = null;
let spearSheet: LoadedSheet | null = null;
let initStarted = false;

function isChromaGreen(r: number, g: number, b: number): boolean {
  // Neon chroma-key #00ff00 has high G and very low R & B; preserve darker forest greens on Archer cloak
  const maxRB = Math.max(r, b);
  return g > 148 && g - maxRB > 62 && r < 145 && b < 145;
}

function isNearChromaGreen(r: number, g: number, b: number): boolean {
  const maxRB = Math.max(r, b);
  return g > 118 && g - maxRB > 38 && r < 150 && b < 150;
}

function processChromaSheet(img: HTMLImageElement, cols: number, rows: number): LoadedSheet {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx || w === 0 || h === 0) {
    return { canvas, cells: [], cols, rows, ready: false };
  }

  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Pass 1: Key out pure neon green background
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    if (isChromaGreen(r, g, b)) {
      d[i + 3] = 0;
    } else if (isNearChromaGreen(r, g, b)) {
      // Soft edge feather + green despill
      const excess = g - Math.max(r, b);
      if (excess > 50) {
        d[i + 3] = 0;
      } else {
        d[i + 1] = Math.min(g, Math.round((Math.max(r, b) + g) * 0.5));
        d[i + 3] = Math.round(d[i + 3] * 0.55);
      }
    }
  }

  // Pass 2: Edge green halo despill on remaining pixels adjacent to transparent background
  const alphaCopy = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) alphaCopy[p] = d[p * 4 + 3];

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (alphaCopy[idx] === 0) continue;
      const touchesTransparent =
        alphaCopy[idx - 1] === 0 ||
        alphaCopy[idx + 1] === 0 ||
        alphaCopy[idx - w] === 0 ||
        alphaCopy[idx + w] === 0;
      if (touchesTransparent) {
        const pi = idx * 4;
        const r = d[pi];
        const g = d[pi + 1];
        const b = d[pi + 2];
        const maxRB = Math.max(r, b);
        if (g > maxRB + 14) {
          d[pi + 1] = Math.min(g, maxRB + 8);
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  // Extract tight bounding boxes per cell
  const cellW = Math.floor(w / cols);
  const cellH = Math.floor(h / rows);
  const cells: SheetCell[] = [];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x0 = col * cellW;
      const y0 = row * cellH;
      const x1 = col === cols - 1 ? w : (col + 1) * cellW;
      const y1 = row === rows - 1 ? h : (row + 1) * cellH;

      let minX = x1;
      let minY = y1;
      let maxX = x0;
      let maxY = y0;
      let found = false;

      for (let py = y0 + 2; py < y1 - 2; py++) {
        for (let px = x0 + 2; px < x1 - 2; px++) {
          if (d[(py * w + px) * 4 + 3] > 28) {
            if (px < minX) minX = px;
            if (py < minY) minY = py;
            if (px > maxX) maxX = px;
            if (py > maxY) maxY = py;
            found = true;
          }
        }
      }

      if (found) {
        cells.push({
          sx: minX,
          sy: minY,
          sw: Math.max(8, maxX - minX + 1),
          sh: Math.max(8, maxY - minY + 1),
        });
      } else {
        cells.push({ sx: x0, sy: y0, sw: cellW, sh: cellH });
      }
    }
  }

  return { canvas, cells, cols, rows, ready: true };
}

export function preloadChromaSprites(): void {
  if (initStarted || typeof window === 'undefined' || typeof Image === 'undefined') return;
  initStarted = true;

  const imgMain = new Image();
  imgMain.onload = () => {
    mainSheet = processChromaSheet(imgMain, 3, 2);
  };
  imgMain.src = SHEET_MAIN_URL;

  const imgSpear = new Image();
  imgSpear.onload = () => {
    spearSheet = processChromaSheet(imgSpear, 4, 2);
  };
  imgSpear.src = SHEET_SPEAR_URL;
}

export function getChromaSpriteFrame(opts: {
  job: string;
  unitType?: ArmyUnitType;
  moving?: boolean;
  attacking?: boolean;
  animTime: number;
  isChild?: boolean;
}): ChromaSpriteFrame | null {
  if (opts.isChild) return null;

  const unit: ArmyUnitType | undefined =
    opts.unitType || (opts.job === 'warrior' ? 'Spear Levy' : undefined);

  // Spear Levy uses the dedicated 4x2 animated walk/attack strip when ready
  if (unit === 'Spear Levy' && spearSheet?.ready && spearSheet.cells.length >= 8) {
    let idx = 7; // standing guard pose (row 1 col 3)
    if (opts.attacking) {
      const f = Math.floor(opts.animTime * 5) % 3; // attack windup -> lunge -> strike (cols 0..2 row 1)
      idx = 4 + f;
    } else if (opts.moving) {
      idx = Math.floor(opts.animTime * 6) % 4; // 4-frame walk cycle (row 0)
    } else if (mainSheet?.ready && mainSheet.cells[3]) {
      const cell = mainSheet.cells[3];
      return {
        source: mainSheet.canvas,
        ...cell,
        drawH: 25,
      };
    }
    const cell = spearSheet.cells[idx];
    if (cell) {
      return {
        source: spearSheet.canvas,
        ...cell,
        drawH: 25,
      };
    }
  }

  if (!mainSheet?.ready || mainSheet.cells.length < 6) return null;

  // Main 3x2 sheet mapping:
  // 0: Farmer | 1: Blacksmith | 2: Healer
  // 3: Spear Levy | 4: Hooded Archer | 5: Mounted Rider
  let cellIdx = -1;
  let drawH = 24;

  if (unit === 'Archers') {
    cellIdx = 4;
    drawH = 24;
  } else if (unit === 'Mounted Riders') {
    cellIdx = 5;
    drawH = 31;
  } else if (unit === 'Spear Levy') {
    cellIdx = 3;
    drawH = 25;
  } else if (opts.job === 'farmer') {
    cellIdx = 0;
    drawH = 24;
  } else if (opts.job === 'smith') {
    cellIdx = 1;
    drawH = 24;
  } else if (opts.job === 'healer') {
    cellIdx = 2;
    drawH = 24;
  }

  if (cellIdx < 0 || !mainSheet.cells[cellIdx]) return null;
  const cell = mainSheet.cells[cellIdx];
  return {
    source: mainSheet.canvas,
    ...cell,
    drawH,
  };
}
