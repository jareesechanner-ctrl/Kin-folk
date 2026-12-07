import { isBridge, isDeepWater, NEIGHBOURS, tileMoveCost } from '../sim/pathfinding';
import { onTheWater } from '../sim/water';
import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Map as MapIcon,
  Maximize2,
} from 'lucide-react';
import {
  drawStitchPerson,
  drawStitchRider,
  drawForestStage,
  drawStitchDefence,
  drawStitchSiege,
  drawStitchAnim,
  drawRoadFlankTrees,
  drawStitchProp,
  drawStitchTile,
  drawMountainMassif,
  drawStitchFrame,
  drawMountainPeak,
  massifArtFor,
  isStitchReady,
  loadStitchSprites,
  stitchBuildingArt,
  stitchRuinArt,
  drawMountainRocks,
  drawDockBoat,
  drawAmbient,
  drawMarker,
  stitchRoleFor,
  StitchPose,
  StitchRole,
  stitchTerrainProp,
  drawClanStandard,
  drawSiegeLadder,
} from '../engine/stitchSprites';
import { formationSlots, splitIntoSquads, squadOffset, SQUAD_UNIT } from '../engine/formations';
import { drawProceduralRoad, roadMask } from '../engine/roads';
import { isPastureFarm } from '../sim/ecology';
import { canFieldSiegeEngines } from '../sim/eras';
import { BUILDINGS, MIN_TICK_MS, RESOURCE_INFO, TIME_SPEEDS, WALL_TIERS, TERRAIN_INFO } from '../sim/constants';
import { getRelation } from '../sim/diplomacy';
import { getClanPeople } from '../sim/people';
import { getBattleForces, getClanUnitType } from '../sim/war';
import {
  ArmyUnitType,
  BuildingInstance,
  Clan,
  TimeSpeed,
  CreatorToolMode,
  MapOverlayMode,
  Person,
  SelectionTarget,
  WorldState,
} from '../sim/types';

const HALF_W = 64;
const QUARTER_W = 32;
const PAD = 64;

const MINIMAP_TERRAIN_COLORS: Record<string, string> = {
  grassland: '#65a30d',
  forest: '#166534',
  hills: '#a16207',
  mountains: '#64748b',
  river: '#0284c7',
  lake: '#0369a1',
  coast: '#38bdf8',
  marsh: '#4d7c0f',
};

type Point = { r: number; c: number };
const OPEN_BUILDINGS = new Set(['farm', 'quarry', 'docks', 'road', 'bridge', 'wall', 'monument']);

function isIndoors(world: WorldState, { r, c }: Point) {
  const building = world.grid[Math.round(r)]?.[Math.round(c)]?.building;
  return !!building && building.stage === 'complete' && !building.breached &&
    !OPEN_BUILDINGS.has(building.type);
}

type WalkerMotion = Point & {
  from: Point; to: Point; since: number; distance: number; facing: number; moving: boolean;
  away?: boolean;
};

function animateWalker(motions: Map<string, WalkerMotion>, id: string, point: Point, now: number, duration: number) {
  let motion = motions.get(id);
  if (!motion || Math.abs(motion.to.r - point.r) + Math.abs(motion.to.c - point.c) > 1.01) {
    motion = { r: point.r, c: point.c, from: { ...point }, to: { ...point },
      since: now, distance: 0, facing: 1, moving: false };
    motions.set(id, motion);
  }
  if (motion.to.r !== point.r || motion.to.c !== point.c) {
    motion.distance += Math.abs(motion.to.r - motion.from.r) + Math.abs(motion.to.c - motion.from.c);
    motion.from = motion.to;
    motion.to = { r: point.r, c: point.c };
    motion.since = now;
    motion.facing = point.c - motion.from.c - point.r + motion.from.r >= 0 ? 1 : -1;
    motion.away = point.r + point.c < motion.from.r + motion.from.c - 0.01;
  }
  const t = duration > 0 ? Math.min(1, (now - motion.since) / duration) : 1;
  motion.r = motion.from.r + (motion.to.r - motion.from.r) * t;
  motion.c = motion.from.c + (motion.to.c - motion.from.c) * t;
  const length = Math.abs(motion.to.r - motion.from.r) + Math.abs(motion.to.c - motion.from.c);
  motion.moving = length > 0 && t < 1;
  return { motion, gait: (motion.distance + t * length) * Math.PI * 6 };
}

interface WorldCanvasProps {
  world: WorldState;
  speed: TimeSpeed;
  overlay: MapOverlayMode;
  tool: CreatorToolMode;
  selection: SelectionTarget;
  followPersonId: string | null;
  jumpRequest: { r: number; c: number; ts: number; battle?: boolean } | null;
  zoomTrigger: { dir: 'in' | 'out' | 'reset' | 'center'; ts: number } | null;
  snapshotTrigger: number;
  onTileClick: (r: number, c: number, clickedPersonId?: string) => void;
  onManualPan?: () => void;
  onHoverChange?: (info: string | null) => void;
  onSnapshotReady?: (dataUrl: string) => void;
  onZoomChange?: (zoomPct: number) => void;
}

export const WorldCanvas: React.FC<WorldCanvasProps> = ({
  world,
  speed,
  overlay,
  tool,
  selection,
  followPersonId,
  jumpRequest,
  zoomTrigger,
  snapshotTrigger,
  onTileClick,
  onManualPan,
  onHoverChange,
  onSnapshotReady,
  onZoomChange,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const [showMinimap, setShowMinimap] = useState(true);
  const showMinimapRef = useRef(true);
  showMinimapRef.current = showMinimap;

  // Keep latest props in refs for the 60fps animation loop
  const stateRef = useRef({
    world,
    speed,
    overlay,
    tool,
    selection,
    followPersonId,
  });
  stateRef.current = { world, speed, overlay, tool, selection, followPersonId };

  const callbacksRef = useRef({
    onTileClick,
    onManualPan,
    onHoverChange,
    onSnapshotReady,
    onZoomChange,
  });
  callbacksRef.current = {
    onTileClick,
    onManualPan,
    onHoverChange,
    onSnapshotReady,
    onZoomChange,
  };

  const cameraRef = useRef({ x: 0, y: 0, zoom: 0.55, initialized: false });
  const hoverCellRef = useRef<{ r: number; c: number } | null>(null);
  const pendingSnapshotRef = useRef(false);
  const keysHeldRef = useRef<Set<string>>(new Set());
  const minimapDragRef = useRef(false);
  const visualPeopleRef = useRef(new Map<string, WalkerMotion>());
  const visualArmiesRef = useRef(new Map<string, WalkerMotion>());
  const cameraFlight = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const cameraShakeRef = useRef<{ mag: number; triggeredArmies: Set<string> }>({
    mag: 0,
    triggeredArmies: new Set(),
  });
  const imageCacheRef = useRef<Record<string, HTMLImageElement>>({});
  useEffect(() => { loadStitchSprites(); }, []);
  const animCacheRef = useRef<Record<string, HTMLImageElement[]>>({});
  const ROWS = world.gridSize;
  const COLS = world.gridSize;
  const ORIGIN_X = PAD + (ROWS - 1) * HALF_W;
  const ORIGIN_Y = PAD;
  const WORLD_CENTER_X = ORIGIN_X + HALF_W;
  const WORLD_CENTER_Y = ORIGIN_Y + ((ROWS + COLS) * QUARTER_W) / 2;

  function cellToScreenWorld(r: number, c: number) {
    return {
      ox: ORIGIN_X + (c - r) * HALF_W,
      oy: ORIGIN_Y + (r + c) * QUARTER_W,
    };
  }

  function worldToCell(wx: number, wy: number): { r: number; c: number } | null {
    const dx = wx - (ORIGIN_X + HALF_W);
    const dy = wy - (ORIGIN_Y + 3 * QUARTER_W);
    const c = Math.round(dy / 64.0 + dx / 128.0);
    const r = Math.round(dy / 64.0 - dx / 128.0);
    if (r >= 0 && r < ROWS && c >= 0 && c < COLS) return { r, c };
    return null;
  }

  function centerCamera() {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const worldW = (ROWS + COLS) * HALF_W + 2 * PAD;
    const worldH = HALF_W + (ROWS + COLS) * QUARTER_W + 2 * PAD;
    const fitZoom = Math.min(rect.width / worldW, rect.height / worldH) * 0.94;
    const z = Math.min(Math.max(fitZoom, 0.18), 1.05);
    cameraRef.current.zoom = z;
    cameraRef.current.x = rect.width / 2 - WORLD_CENTER_X * z;
    cameraRef.current.y = rect.height / 2 - WORLD_CENTER_Y * z;
    cameraRef.current.initialized = true;
    callbacksRef.current.onZoomChange?.(Math.round(z * 100));
  }

  function panByScreenDelta(dx: number, dy: number) {
    cameraRef.current.x += dx;
    cameraRef.current.y += dy;
    callbacksRef.current.onManualPan?.();
  }

  function jumpCameraToWorldFrac(u: number, v: number) {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const minX = PAD;
    const maxX = PAD + (ROWS + COLS) * HALF_W;
    const minY = PAD;
    const maxY = PAD + (ROWS + COLS) * QUARTER_W + HALF_W;
    const wx = minX + Math.max(0, Math.min(1, u)) * (maxX - minX);
    const wy = minY + Math.max(0, Math.min(1, v)) * (maxY - minY);
    const z = cameraRef.current.zoom;
    cameraRef.current.x = rect.width / 2 - wx * z;
    cameraRef.current.y = rect.height / 2 - wy * z;
    callbacksRef.current.onManualPan?.();
  }

  // Handle jump-to-cell requests (from Event Feed or Clan list)
  useEffect(() => {
    if (!jumpRequest || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const { ox, oy } = cellToScreenWorld(jumpRequest.r, jumpRequest.c);
    if (jumpRequest.battle) {
      const zoom = 1.38;
      cameraFlight.current = { zoom, x: rect.width / 2 - (ox + 64) * zoom,
        y: rect.height * 0.63 - (oy + 84) * zoom };
      return;
    }
    cameraFlight.current = null;
    const z = Math.max(cameraRef.current.zoom, 0.72);
    cameraRef.current.zoom = z;
    cameraRef.current.x = rect.width / 2 - (ox + 64) * z;
    cameraRef.current.y = rect.height / 2 - (oy + 84) * z;
    callbacksRef.current.onZoomChange?.(Math.round(z * 100));
  }, [jumpRequest]);

  // Handle zoom controls from BottomBar
  useEffect(() => {
    if (!zoomTrigger || !containerRef.current) return;
    cameraFlight.current = null;
    if (zoomTrigger.dir === 'center') {
      centerCamera();
      return;
    }
    const rect = containerRef.current.getBoundingClientRect();
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const oldZ = cameraRef.current.zoom;
    const newZ =
      zoomTrigger.dir === 'reset'
        ? 1.0
        : zoomTrigger.dir === 'in'
          ? Math.min(oldZ * 1.22, 2.5)
          : Math.max(oldZ / 1.22, 0.18);
    cameraRef.current.x = cx - (cx - cameraRef.current.x) * (newZ / oldZ);
    cameraRef.current.y = cy - (cy - cameraRef.current.y) * (newZ / oldZ);
    cameraRef.current.zoom = newZ;
    callbacksRef.current.onZoomChange?.(Math.round(newZ * 100));
  }, [zoomTrigger]);

  // Preload all 256 pixel-art tiles & animations once. The 2 MB of tile art is its own chunk, fetched after the
  // page has opened; the map draws its fallback art for the moment until it arrives.
  useEffect(() => {
    let cancelled = false;
    import('../engine/tileAssets.js').then(({ TILE_DATA_URIS, TILE_ANIM_URIS }) => {
    if (cancelled) return;
    for (const [tid, uri] of Object.entries(TILE_DATA_URIS)) {
      if (!imageCacheRef.current[tid]) {
        const img = new Image();
        img.src = uri as string;
        imageCacheRef.current[tid] = img;
      }
    }
    for (const [tid, frames] of Object.entries(TILE_ANIM_URIS)) {
      if (!animCacheRef.current[tid]) {
        animCacheRef.current[tid] = (frames as string[]).map((src) => {
          const im = new Image();
          im.src = src;
          return im;
        });
      }
    }
    });
    return () => { cancelled = true; };
  }, []);

  // Snapshot PNG export (captured cleanly on next painted frame)
  useEffect(() => {
    if (snapshotTrigger === 0) return;
    pendingSnapshotRef.current = true;
  }, [snapshotTrigger]);

  // Main render loop & input handlers
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let prevW = container.getBoundingClientRect().width;
    let prevH = container.getBoundingClientRect().height;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4) return;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      if (!cameraRef.current.initialized) {
        centerCamera();
      } else if (prevW > 4 && prevH > 4) {
        // Keep the world point at screen center stable when panels open/close
        cameraRef.current.x += (rect.width - prevW) / 2;
        cameraRef.current.y += (rect.height - prevH) / 2;
      }
      prevW = rect.width;
      prevH = rect.height;
    };
    resize();
    window.addEventListener('resize', resize);
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    resizeObserver?.observe(container);

    let isPanning = false;
    let maybeLeftPan = false;
    let panStartX = 0;
    let panStartY = 0;
    let downX = 0;
    let downY = 0;
    let spaceHeld = false;

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') {
        spaceHeld = true;
        container.classList.add('panning');
      }
      if (
        e.code === 'KeyW' ||
        e.code === 'KeyA' ||
        e.code === 'KeyS' ||
        e.code === 'KeyD' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
        keysHeldRef.current.add(e.code);
        callbacksRef.current.onManualPan?.();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        spaceHeld = false;
        if (!isPanning) container.classList.remove('panning');
      }
      keysHeldRef.current.delete(e.code);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // Shift+wheel or trackpad diagonal/horizontal swipe pans the map
      if (e.shiftKey || (!e.ctrlKey && Math.abs(e.deltaX) > 2)) {
        cameraRef.current.x -= e.deltaX;
        cameraRef.current.y -= e.deltaY;
        callbacksRef.current.onManualPan?.();
        return;
      }
      const rect = container.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const oldZ = cameraRef.current.zoom;
      const newZ = Math.min(Math.max(oldZ * factor, 0.18), 2.5);
      cameraRef.current.x = mx - (mx - cameraRef.current.x) * (newZ / oldZ);
      cameraRef.current.y = my - (my - cameraRef.current.y) * (newZ / oldZ);
      cameraRef.current.zoom = newZ;
      callbacksRef.current.onZoomChange?.(Math.round(newZ * 100));
    };

    function isVisible(r: number, c: number) {
      const tile = stateRef.current.world.grid[Math.round(r)]?.[Math.round(c)];
      if (tile?.terrain !== 'forest') return true;
      const camera = cameraRef.current;
      const rect = container!.getBoundingClientRect();
      const p = cellToScreenWorld(r, c);
      return camera.zoom >= 0.65 && Math.hypot(
        (p.ox + 64) * camera.zoom + camera.x - rect.width / 2,
        (p.oy + 78) * camera.zoom + camera.y - rect.height / 2,
      ) < 260;
    }

    const onMouseDown = (e: MouseEvent) => {
      cameraFlight.current = null;
      const rect = container.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      downX = mx;
      downY = my;

      if (e.button === 1 || e.button === 2 || spaceHeld) {
        isPanning = true;
        panStartX = mx - cameraRef.current.x;
        panStartY = my - cameraRef.current.y;
        container.classList.add('panning');
        callbacksRef.current.onManualPan?.();
        return;
      }

      // Allow left-click-and-drag ANYWHERE on the canvas to pan once moved > 5px
      if (e.button === 0) {
        maybeLeftPan = true;
        panStartX = mx - cameraRef.current.x;
        panStartY = my - cameraRef.current.y;
      }
    };

    const onMouseMove = (e: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (maybeLeftPan && !isPanning && Math.hypot(mx - downX, my - downY) >= 5) {
        isPanning = true;
        container.classList.add('panning');
        callbacksRef.current.onManualPan?.();
      }
      if (isPanning) {
        cameraRef.current.x = mx - panStartX;
        cameraRef.current.y = my - panStartY;
        return;
      }
      const wx = (mx - cameraRef.current.x) / cameraRef.current.zoom;
      const wy = (my - cameraRef.current.y) / cameraRef.current.zoom;
      const cell = worldToCell(wx, wy);
      hoverCellRef.current = cell;

      if (cell) {
        const t = stateRef.current.world.grid[cell.r]?.[cell.c];
        if (t) {
          const clan = t.ownerClanId ? stateRef.current.world.clans[t.ownerClanId] : null;
          const b = t.building;
          const bName = !b ? '' : b.type === 'wall' ? WALL_TIERS[b.wallTier ?? 1].name :
            `${b.wallTier === 2 ? 'Stone ' : ''}${BUILDINGS[b.type].label}`;
          const hp = b && ['wall', 'gatehouse', 'watchtower'].includes(b.type) ? `${Math.round(b.hp)}/${b.maxHp} HP${b.breached ? ' · Breached' : ''}` : '';
          const res = t.resource ? RESOURCE_INFO[t.resource].label : '';
          const parts = [
            `(${cell.r},${cell.c})`,
            t.terrain,
            bName,
            hp,
            res,
            clan?.name,
          ].filter(Boolean);
          callbacksRef.current.onHoverChange?.(parts.join(' · '));
        }
      } else {
        callbacksRef.current.onHoverChange?.(null);
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      const rect = container.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const moved = Math.hypot(mx - downX, my - downY);

      maybeLeftPan = false;
      if (isPanning) {
        isPanning = false;
        if (!spaceHeld) container.classList.remove('panning');
      }

      if (e.button === 0 && moved < 6) {
        const wx = (mx - cameraRef.current.x) / cameraRef.current.zoom;
        const wy = (my - cameraRef.current.y) / cameraRef.current.zoom;

        // First check if click hits near a living person (only in inspect mode)
        let hitPerson: Person | undefined;
        if (stateRef.current.tool.kind === 'inspect') {
          let bestD = 18;
          for (const p of Object.values(stateRef.current.world.people)) {
            if (!p.alive || !isVisible(p.pos.r, p.pos.c)) continue;
            const vp = visualPeopleRef.current.get(p.id) || p.pos;
            if (isIndoors(stateRef.current.world, vp)) continue;
            const px = ORIGIN_X + (vp.c - vp.r) * HALF_W + 64;
            const py = ORIGIN_Y + (vp.r + vp.c) * QUARTER_W + 86;
            const d = Math.hypot(wx - px, wy - py);
            if (d < bestD) {
              bestD = d;
              hitPerson = p;
            }
          }
        }

        const cell = worldToCell(wx, wy);
        if (cell) {
          callbacksRef.current.onTileClick(cell.r, cell.c, hitPerson?.id);
        }
      }
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();

    let touchPanning = false;
    let touchDownX = 0;
    let touchDownY = 0;
    let touchStartCamX = 0;
    let touchStartCamY = 0;
    let pinchStartDist = 0;
    let pinchStartZoom = 1;

    const onTouchStart = (e: TouchEvent) => {
      cameraFlight.current = null;
      if (e.touches.length === 2) {
        touchPanning = false;
        pinchStartDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        pinchStartZoom = cameraRef.current.zoom;
        return;
      }
      if (e.touches.length !== 1) return;
      const rect = container.getBoundingClientRect();
      const tx = e.touches[0].clientX - rect.left;
      const ty = e.touches[0].clientY - rect.top;
      touchPanning = true;
      touchDownX = tx;
      touchDownY = ty;
      touchStartCamX = cameraRef.current.x;
      touchStartCamY = cameraRef.current.y;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchStartDist > 0) {
        e.preventDefault();
        const rect = container.getBoundingClientRect();
        const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const oldZ = cameraRef.current.zoom;
        const newZ = Math.min(Math.max(pinchStartZoom * (dist / pinchStartDist), 0.18), 2.5);
        cameraRef.current.x = midX - (midX - cameraRef.current.x) * (newZ / oldZ);
        cameraRef.current.y = midY - (midY - cameraRef.current.y) * (newZ / oldZ);
        cameraRef.current.zoom = newZ;
        callbacksRef.current.onZoomChange?.(Math.round(newZ * 100));
        return;
      }
      if (!touchPanning || e.touches.length !== 1) return;
      const rect = container.getBoundingClientRect();
      const tx = e.touches[0].clientX - rect.left;
      const ty = e.touches[0].clientY - rect.top;
      if (Math.hypot(tx - touchDownX, ty - touchDownY) > 6) {
        e.preventDefault();
        cameraRef.current.x = touchStartCamX + (tx - touchDownX);
        cameraRef.current.y = touchStartCamY + (ty - touchDownY);
        callbacksRef.current.onManualPan?.();
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchStartDist = 0;
      if (!touchPanning) return;
      touchPanning = false;
      const changed = e.changedTouches[0];
      if (!changed) return;
      const rect = container.getBoundingClientRect();
      const tx = changed.clientX - rect.left;
      const ty = changed.clientY - rect.top;
      if (Math.hypot(tx - touchDownX, ty - touchDownY) < 10) {
        const wx = (tx - cameraRef.current.x) / cameraRef.current.zoom;
        const wy = (ty - cameraRef.current.y) / cameraRef.current.zoom;
        let hitPerson: Person | undefined;
        if (stateRef.current.tool.kind === 'inspect') {
          let bestD = 20;
          for (const p of Object.values(stateRef.current.world.people)) {
            if (!p.alive || !isVisible(p.pos.r, p.pos.c)) continue;
            const vp = visualPeopleRef.current.get(p.id) || p.pos;
            if (isIndoors(stateRef.current.world, vp)) continue;
            const px = ORIGIN_X + (vp.c - vp.r) * HALF_W + 64;
            const py = ORIGIN_Y + (vp.r + vp.c) * QUARTER_W + 86;
            const d = Math.hypot(wx - px, wy - py);
            if (d < bestD) {
              bestD = d;
              hitPerson = p;
            }
          }
        }
        const cell = worldToCell(wx, wy);
        if (cell) callbacksRef.current.onTileClick(cell.r, cell.c, hitPerson?.id);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    container.addEventListener('wheel', onWheel, { passive: false });
    container.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    container.addEventListener('contextmenu', onContextMenu);
    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd, { passive: true });

    let rafId = 0;
    const startTime = performance.now();

    const drawDiamond = (ox: number, oy: number) => {
      ctx.beginPath();
      ctx.moveTo(ox + 64, oy + 64);
      ctx.lineTo(ox + 128, oy + 96);
      ctx.lineTo(ox + 64, oy + 128);
      ctx.lineTo(ox, oy + 96);
      ctx.closePath();
    };

    // Seeded 0..1 noise per tile, so speckles never repeat in stripes and never flicker
    const tileNoise = (r: number, c: number, i: number) => {
      let h = Math.imul(r + 1, 73856093) ^ Math.imul(c + 1, 19349663) ^ Math.imul(i + 1, 83492791);
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
    };

    /** Flat ground: one continuous fill per terrain with seeded speckles, tufts, flowers and reeds. */
    const drawGround = (ox: number, oy: number, r: number, c: number, ground: string, season: string) => {
      const winter = season === 'Winter';
      const palette: Record<string, [string, string, string]> = winter
        ? { grassland: ['#dfe5e4', '#c3ccd0', '#f6f8f8'], hills: ['#d4dad6', '#b9c1c0', '#f1f3f2'],
          marsh: ['#bccac6', '#97aaa8', '#e5ecea'], forest: ['#cdd5cf', '#aab7b1', '#eef2ef'],
          mountains: ['#c4c6c4', '#a2a6a6', '#e9ebea'] }
        : { grassland: season === 'Autumn' ? ['#8b8a56', '#76723f', '#a39f66'] : ['#7c9454', '#69814a', '#93aa66'],
          hills: ['#88905f', '#737a4d', '#a2a772'], marsh: ['#617b5b', '#4f6a52', '#7b9168'],
          forest: ['#5f7445', '#4e6239', '#71864f'], mountains: ['#8b8779', '#706c60', '#a6a293'] };
      const [base, dark, light] = palette[ground] ?? palette.grassland;
      // Fill a hair past the diamond so neighbouring tiles overlap and no grid seam shows
      ctx.beginPath();
      ctx.moveTo(ox + 64, oy + 63.2);
      ctx.lineTo(ox + 129.6, oy + 96);
      ctx.lineTo(ox + 64, oy + 128.8);
      ctx.lineTo(ox - 1.6, oy + 96);
      ctx.closePath();
      ctx.fillStyle = base;
      ctx.fill();
      const spot = (i: number) => {
        const u = tileNoise(r, c, i) * 2 - 1;
        const v = (tileNoise(r, c, i + 97) * 2 - 1) * (1 - Math.abs(u));
        return [ox + 64 + u * 58, oy + 96 + v * 28];
      };
      for (let i = 0; i < 16; i++) {
        const [x, y] = spot(i);
        ctx.fillStyle = i % 3 === 0 ? light : dark;
        ctx.fillRect(Math.round(x), Math.round(y), 1 + (i % 2), 1);
      }
      if (ground === 'grassland' && !winter) {
        for (let i = 20; i < 24; i++) {
          const [x, y] = spot(i);
          ctx.fillStyle = dark;
          ctx.fillRect(Math.round(x), Math.round(y) - 2, 1, 3);
          ctx.fillRect(Math.round(x) + 2, Math.round(y) - 3, 1, 4);
          ctx.fillRect(Math.round(x) - 2, Math.round(y) - 1, 1, 2);
        }
        if (season !== 'Autumn') {
          const flowers = ['#f2d36b', '#e8899a', '#a9c8f0', '#f6f1e4'];
          for (let i = 30; i < 33; i++) {
            if (tileNoise(r, c, i + 500) < 0.45) continue;
            const [x, y] = spot(i);
            ctx.fillStyle = flowers[Math.floor(tileNoise(r, c, i + 900) * flowers.length)];
            ctx.fillRect(Math.round(x), Math.round(y), 2, 2);
          }
        }
      }
      if (ground === 'hills') {
        for (let i = 40; i < 42; i++) {
          const [x, y] = spot(i);
          ctx.fillStyle = 'rgba(60, 52, 30, 0.22)';
          ctx.beginPath();
          ctx.ellipse(x, y + 2, 13, 4.5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = 'rgba(230, 220, 170, 0.28)';
          ctx.beginPath();
          ctx.ellipse(x - 2, y - 1, 9, 2.5, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      if (ground === 'marsh') {
        for (let i = 50; i < 53; i++) {
          const [x, y] = spot(i);
          ctx.fillStyle = winter ? 'rgba(160, 190, 205, 0.7)' : 'rgba(64, 104, 112, 0.62)';
          ctx.beginPath();
          ctx.ellipse(x, y, 6 + tileNoise(r, c, i) * 6, 2.5 + tileNoise(r, c, i + 3) * 1.5, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        for (let i = 60; i < 66; i++) {
          const [x, y] = spot(i);
          const h = 4 + Math.round(tileNoise(r, c, i + 7) * 4);
          ctx.fillStyle = winter ? '#8f9a86' : '#3f5a35';
          ctx.fillRect(Math.round(x), Math.round(y) - h, 1, h);
          ctx.fillStyle = '#7a5a36';
          ctx.fillRect(Math.round(x), Math.round(y) - h, 1, 2);
        }
      }
    };

    const landColors = new Map<number, { color: string; prior: string; changedAt: number }>();
    const animationPhase = new Map<string, { phase: string; since: number }>();
    const render = (now: number) => {
      const flight = cameraFlight.current;
      if (flight) {
        const camera = cameraRef.current;
        camera.x += (flight.x - camera.x) * 0.095;
        camera.y += (flight.y - camera.y) * 0.095;
        camera.zoom += (flight.zoom - camera.zoom) * 0.095;
        if (Math.abs(flight.x - camera.x) + Math.abs(flight.y - camera.y) < 1) {
          Object.assign(camera, flight);
          cameraFlight.current = null;
          callbacksRef.current.onZoomChange?.(Math.round(camera.zoom * 100));
        }
      }
      const elapsed = (now - startTime) / 1000;
      const rate = stateRef.current.speed;
      // Walkers glide across a tile over most of a day, so they move smoothly at every speed
      const movementMs = rate === 0 ? 0 : Math.max(MIN_TICK_MS, TIME_SPEEDS[rate].msPerDay * 0.94);
      const animFrame = Math.floor(elapsed * 2.8) % 4;
      const { world: w, overlay: ov, tool: tl, selection: sel, followPersonId: followId } =
        stateRef.current;

      // Smooth 60fps keyboard WASD / Arrow panning
      const keys = keysHeldRef.current;
      if (keys.size > 0) {
        const panSpeed = 9;
        if (keys.has('KeyW') || keys.has('ArrowUp')) cameraRef.current.y += panSpeed;
        if (keys.has('KeyS') || keys.has('ArrowDown')) cameraRef.current.y -= panSpeed;
        if (keys.has('KeyA') || keys.has('ArrowLeft')) cameraRef.current.x += panSpeed;
        if (keys.has('KeyD') || keys.has('ArrowRight')) cameraRef.current.x -= panSpeed;
      }

      // Camera smooth follow if possessing a person
      if (followId && w.people[followId]?.alive) {
        const fp = w.people[followId];
        const rect = container.getBoundingClientRect();
        const position = visualPeopleRef.current.get(followId) ?? fp.pos;
        const tx = ORIGIN_X + (position.c - position.r) * HALF_W + 64;
        const ty = ORIGIN_Y + (position.r + position.c) * QUARTER_W + 84;
        const targetCamX = rect.width / 2 - tx * cameraRef.current.zoom;
        const targetCamY = rect.height / 2 - ty * cameraRef.current.zoom;
        cameraRef.current.x += (targetCamX - cameraRef.current.x) * 0.14;
        cameraRef.current.y += (targetCamY - cameraRef.current.y) * 0.14;
      }

      // Detect newly breached walls to trigger a subtle cinematic camera shake
      for (const army of w.armies) {
        const breachKey = `${army.id}:${army.brokenDefences?.length ?? 0}`;
        if (army.breachedWall && !cameraShakeRef.current.triggeredArmies.has(breachKey)) {
          cameraShakeRef.current.triggeredArmies.add(breachKey);
          cameraShakeRef.current.mag = 9;
        }
      }
      if (cameraShakeRef.current.mag > 0.25) {
        cameraShakeRef.current.mag *= 0.88;
      } else {
        cameraShakeRef.current.mag = 0;
      }
      const shakeX =
        cameraShakeRef.current.mag > 0
          ? Math.sin(elapsed * 55) * cameraShakeRef.current.mag
          : 0;
      const shakeY =
        cameraShakeRef.current.mag > 0
          ? Math.cos(elapsed * 47) * cameraShakeRef.current.mag * 0.7
          : 0;

      const rect = container.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      ctx.save();
      ctx.scale(dpr, dpr);

      // Stage backdrop
      ctx.fillStyle = '#121620';
      ctx.fillRect(0, 0, rect.width, rect.height);

      ctx.save();
      ctx.translate(cameraRef.current.x + shakeX, cameraRef.current.y + shakeY);
      ctx.scale(cameraRef.current.zoom, cameraRef.current.zoom);
      ctx.imageSmoothingEnabled = false;

      const drawDefence = (b: BuildingInstance, ox: number, oy: number) => {
        const tier = b.wallTier ?? 1;
        const wood = ['#a89066', '#856844', '#695239'];
        const stone = ['#b7b1a0', '#8e8a7c', '#6e6c61'];
        const material = tier === 1 ? wood : stone;
        // Stone tiers are nudged down so their base sits flush on the tile diamond's centre
        const centerY = oy + 96 + (tier >= 2 ? 4 : 0);
        const polygon = (points: number[][], fill: string) => {
          ctx.beginPath();
          points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
          ctx.closePath();
          ctx.fillStyle = fill;
          ctx.fill();
          ctx.strokeStyle = '#453d32';
          ctx.lineWidth = 1;
          ctx.stroke();
        };
        // Project each solid along the same 2:1 axes as the tile grid.
        const block = (r: number, c: number, width: number, depth: number, height: number, z = 0,
          colors = material) => {
          const point = (dr: number, dc: number, dz: number) =>
            [ox + 64 + (c + dc - r - dr) * HALF_W, centerY + (c + dc + r + dr) * QUARTER_W - z - dz];
          const a = point(0, 0, height), left = point(depth, 0, height);
          const right = point(0, width, height), front = point(depth, width, height);
          polygon([left, front, point(depth, width, 0), point(depth, 0, 0)], colors[1]);
          polygon([right, front, point(depth, width, 0), point(0, width, 0)], colors[2]);
          polygon([a, left, front, right], colors[0]);
          if (height >= 14) {
            ctx.strokeStyle = colors[2] + '85';
            ctx.lineWidth = 0.8;
            for (let row = 6; row < height - 3; row += 6) {
              const [x1, y1] = point(depth, 0, row);
              const [x2, y2] = point(depth, width, row);
              ctx.beginPath();
              ctx.moveTo(x1, y1);
              ctx.lineTo(x2, y2);
              ctx.stroke();
            }
          }
        };

        {
          const linked = (dr: number, dc: number) => {
            const t = w.grid[b.r + dr]?.[b.c + dc]?.building;
            return !!t && (t.type === 'wall' || t.type === 'gatehouse' || t.type === 'watchtower');
          };
          const alongR = linked(-1, 0) || linked(1, 0);
          const alongC = linked(0, -1) || linked(0, 1);
          const axis = alongR && alongC ? 'corner' : alongC ? 'c' : 'r';
          // Destroyed stone fortifications become the breached tower and fallen masonry from the ruins sheet;
          // a broken timber palisade keeps its two standing ends
          if (b.breached && (b.type !== 'wall' || tier >= 2) &&
              drawStitchTile(ctx, stitchRuinArt('gatehouse', b.r, b.c), ox, oy)) return;
          // Trench and scaffolding stages come from the construction sheet
          if (!b.breached && (b.stage === 'foundation' || b.stage === 'framing') &&
              drawStitchTile(ctx, ['construction', b.stage], ox, oy)) return;
          if (b.type === 'wall' || b.type === 'gatehouse' || b.type === 'watchtower') {
            const alpha = b.stage === 'finishing' && !b.breached ? 0.85 : 1;
            // Wizard clans of the High & Arcane era raise the warded arcane keep as their tower
            const arcane = (w.clans[b.clanId]?.era ?? 1) >= 4 && w.grid.some((row) => row.some((t) =>
              t.building?.clanId === b.clanId && t.building.type === 'alchemist' && t.building.stage === 'complete'));
            if (drawStitchDefence(ctx, b.type, tier, axis, ox, oy, alpha, b.breached, arcane)) return;
          }
        }
        if (b.breached) {
          for (const [r, c, h] of [[-.17, -.29, 6], [0, -.09, 3], [.08, .10, 4], [.02, .28, 6]]) {
            block(r, c, .12, .12, h);
          }
          return;
        }
        if (b.stage === 'foundation') {
          block(-.18, -.36, .72, .31, 3, 0, stone);
          return;
        }
        const scale = b.stage === 'framing' ? .48 : b.stage === 'finishing' ? .78 : 1;
        if (b.type === 'watchtower') {
          block(-.17, -.17, .34, .34, 32 * scale);
          block(-.23, -.23, .46, .46, 5, 32 * scale, wood);
          if (b.stage === 'complete') block(-.25, -.25, .5, .5, 5, 45, ['#986443', '#795038', '#674433']);
        } else if (b.type === 'gatehouse') {
          const h = 23 * scale;
          block(-.18, -.41, .21, .31, h);
          block(-.18, .20, .21, .31, h);
          block(-.15, -.20, .40, .25, 6, 13 * scale);
          if (b.stage === 'complete') {
            block(-.21, -.43, .25, .36, 5, h, wood);
            block(-.21, .18, .25, .36, 5, h, wood);
          }
        } else if (tier === 1) {
          for (let post = 0; post < 7; post++) {
            block(-.13, -.38 + post * .11, .10, .14, (15 + post % 2) * scale);
          }
        } else {
          const h = (tier === 3 ? 23 : 17) * scale;
          block(-.13, -.40, .8, tier === 3 ? .26 : .20, h);
          for (let post = 0; post < 5; post++) {
            block(-.13, -.40 + post * .17, .10, .12, tier === 3 ? 6 : 4, h);
          }
        }
      };

      function waterTile(r: number, c: number) {
        const terrain = w.grid[r]?.[c]?.terrain;
        return terrain === 'river' || terrain === 'lake';
      }

      const drawWater = (ox: number, oy: number, r: number, c: number) => {
        const tile = w.grid[r][c];
        const coast = tile.terrain === 'coast';
        const ford = tile.terrain === 'river' && tile.visualTileId === 'c07_river_ford_stone' && !isBridge(tile);
        const center = { x: ox + 64, y: oy + 96 };
        const edges = [
          { dr: -1, dc: 0, x1: ox + 64, y1: oy + 64, x2: ox + 128, y2: oy + 96 },
          { dr: 1, dc: 0, x1: ox, y1: oy + 96, x2: ox + 64, y2: oy + 128 },
          { dr: 0, dc: -1, x1: ox, y1: oy + 96, x2: ox + 64, y2: oy + 64 },
          { dr: 0, dc: 1, x1: ox + 64, y1: oy + 128, x2: ox + 128, y2: oy + 96 },
        ];

        drawDiamond(ox, oy);
        ctx.fillStyle = coast ? '#aaa17a' : ford ? '#577d73' : tile.terrain === 'lake' ? '#365766' : '#416676';
        ctx.fill();

        for (const edge of edges) {
          const nr = r + edge.dr, nc = c + edge.dc;
          const neighbor = w.grid[nr]?.[nc];
          const isBank = coast ? waterTile(nr, nc) || !neighbor : !!neighbor && !waterTile(nr, nc);
          if (!isBank) continue;
          const towardCenter = coast ? 0.23 : 0.26;
          ctx.fillStyle = coast ? '#c3b68a' : '#62847c';
          ctx.beginPath();
          ctx.moveTo(edge.x1, edge.y1);
          ctx.lineTo(edge.x2, edge.y2);
          ctx.lineTo(edge.x2 + (center.x - edge.x2) * towardCenter, edge.y2 + (center.y - edge.y2) * towardCenter);
          ctx.lineTo(edge.x1 + (center.x - edge.x1) * towardCenter, edge.y1 + (center.y - edge.y1) * towardCenter);
          ctx.closePath();
          ctx.fill();
        }

        if (coast) return;
        for (let line = 0; line < 4; line++) {
          const ripple = Math.floor((elapsed * 4 + r * 2 + c + line * 3) % 7) - 3;
          const x = ox + 38 + (r * 13 + c * 7 + line * 17) % 45;
          const y = oy + 83 + (r * 9 + c * 11 + line * 13) % 25;
          ctx.fillStyle = line % 2 ? '#809e9a' : '#577c86';
          ctx.globalAlpha = 0.43;
          ctx.fillRect(x + ripple, y, 7 + line * 2, 1.5);
          ctx.globalAlpha = 1;
        }

        if (ford) {
          const options = { moverClanId: tile.ownerClanId ?? undefined };
          for (const { dr, dc } of edges) {
            if (waterTile(r + dr, c + dc) ||
                !Number.isFinite(tileMoveCost(w, r + dr, c + dc, options))) continue;
            for (const t of [0.19, 0.34]) {
              const x = center.x + (dc - dr) * HALF_W * t;
              const y = center.y + (dc + dr) * QUARTER_W * t;
              ctx.fillStyle = '#495d58';
              ctx.fillRect(x - 5, y - 2, 11, 6);
              ctx.fillStyle = '#b2b39b';
              ctx.fillRect(x - 4, y - 3, 9, 4);
            }
          }
          ctx.fillStyle = '#b2b39b';
          ctx.fillRect(center.x - 5, center.y - 2, 10, 5);
        }
      };

      // Keep the deck on the axis that connects the usable banks.
      const drawRiverBridge = (ox: number, oy: number, r: number, c: number) => {
        const bank = (rr: number, cc: number) =>
          Number.isFinite(tileMoveCost(w, rr, cc)) && !waterTile(rr, cc) ? 1 : 0;
        const alongC = bank(r, c - 1) + bank(r, c + 1);
        const alongR = bank(r - 1, c) + bank(r + 1, c);
        const spanC = alongC >= alongR;
        // Stitch timber deck over the drawn water ('deck_b' runs upper-left to lower-right on screen)
        if (drawStitchTile(ctx, ['bridges', spanC ? 'deck_b' : 'deck_a'], ox, oy)) return;

        ctx.save();
        // Bridge endpoints across the 2:1 isometric diamond
        const pStart = spanC ? { x: ox + 32, y: oy + 80 } : { x: ox + 96, y: oy + 80 };
        const pEnd = spanC ? { x: ox + 96, y: oy + 112 } : { x: ox + 32, y: oy + 112 };
        const perpX = spanC ? 13 : -13;
        const perpY = -6.5;

        // Oak pilings into water
        for (const t of [0.2, 0.5, 0.8]) {
          const bx = pStart.x + (pEnd.x - pStart.x) * t;
          const by = pStart.y + (pEnd.y - pStart.y) * t;
          ctx.fillStyle = '#4c4235';
          ctx.fillRect(bx - perpX * 0.5 - 2, by - perpY * 0.5 - 2, 4, 10);
          ctx.fillRect(bx + perpX * 0.5 - 2, by + perpY * 0.5 - 2, 4, 10);
          ctx.fillStyle = '#68533a';
          ctx.fillRect(bx - perpX * 0.5 - 1, by - perpY * 0.5 - 1, 2, 8);
          ctx.fillRect(bx + perpX * 0.5 - 1, by + perpY * 0.5 - 1, 2, 8);
        }

        // Elevated timber plank deck
        ctx.fillStyle = '#a18a63';
        ctx.strokeStyle = '#4c4235';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(pStart.x - perpX * 0.65, pStart.y - perpY * 0.65 - 6);
        ctx.lineTo(pEnd.x - perpX * 0.65, pEnd.y - perpY * 0.65 - 6);
        ctx.lineTo(pEnd.x + perpX * 0.65, pEnd.y + perpY * 0.65 - 6);
        ctx.lineTo(pStart.x + perpX * 0.65, pStart.y + perpY * 0.65 - 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Plank seam lines
        ctx.strokeStyle = '#68533a';
        ctx.lineWidth = 1;
        for (let i = 1; i < 6; i++) {
          const t = i / 6;
          const mx = pStart.x + (pEnd.x - pStart.x) * t;
          const my = pStart.y + (pEnd.y - pStart.y) * t - 6;
          ctx.beginPath();
          ctx.moveTo(mx - perpX * 0.6, my - perpY * 0.6);
          ctx.lineTo(mx + perpX * 0.6, my + perpY * 0.6);
          ctx.stroke();
        }

        // Twin wooden handrails with corner posts
        for (const side of [-0.65, 0.65]) {
          ctx.strokeStyle = '#4c4235';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(pStart.x + perpX * side, pStart.y + perpY * side - 12);
          ctx.lineTo(pEnd.x + perpX * side, pEnd.y + perpY * side - 12);
          ctx.stroke();
          ctx.strokeStyle = '#b29b72';
          ctx.lineWidth = 1.3;
          ctx.stroke();

          for (const t of [0, 0.5, 1]) {
            const px = pStart.x + (pEnd.x - pStart.x) * t + perpX * side;
            const py = pStart.y + (pEnd.y - pStart.y) * t + perpY * side - 6;
            ctx.fillStyle = '#4c4235';
            ctx.fillRect(px - 1.5, py - 8, 3, 8);
            ctx.fillStyle = '#826a4b';
            ctx.fillRect(px - 0.8, py - 7, 1.6, 6);
          }
        }
        ctx.restore();
      };

      const drawStylizedPerson = (px: number, py: number, options: {
        clanColor: string; job: string; gender: 'F' | 'M'; weaponTier: number;
        unitType?: ArmyUnitType; isChild?: boolean; moving?: boolean; attacking?: boolean;
        phase: number; facing?: number; stitchRole?: StitchRole; pose?: StitchPose;
      }) => {
        if (options.stitchRole) {
          const scale = 0.34;
          const drawn = drawStitchPerson(ctx, px, py, {
              role: options.stitchRole, pose: options.pose ?? 'idle', facing: options.facing ?? 1,
              clanColor: options.clanColor, scale,
            }) || (options.unitType === 'Mounted Riders' &&
              drawStitchRider(ctx, px, py, options.facing ?? 1, options.clanColor, 0.3));
          if (drawn) return;
        }
        const step = options.moving ? Math.sin(options.phase) : 0;
        const leftLeg = Math.round(step * 2);
        const rightLeg = -leftLeg;
        const mounted = options.unitType === 'Mounted Riders';
        ctx.save();
        ctx.translate(px, py);
        ctx.scale((options.facing ?? 1) * (options.isChild ? 0.76 : 1), options.isChild ? 0.76 : 1);
        ctx.fillStyle = '#30382955';
        ctx.beginPath();
        ctx.ellipse(0, 1, mounted ? 9 : 5, 2, 0, 0, Math.PI * 2);
        ctx.fill();

        if (mounted) {
          ctx.fillStyle = '#524437';
          ctx.fillRect(-9, -9, 15, 6);
          ctx.fillRect(4, -13, 6, 7);
          ctx.fillRect(-7 + leftLeg, -5, 2, 5);
          ctx.fillRect(4 + rightLeg, -5, 2, 5);
          ctx.translate(0, -6);
        } else {
          ctx.fillStyle = '#393632';
          ctx.fillRect(-4 + leftLeg, -5, 3, 5);
          ctx.fillRect(1 + rightLeg, -5, 3, 5);
        }
        const soldier = options.job === 'warrior';
        const coat = soldier ? '#7d827c' : '#8b795e';
        ctx.fillStyle = '#3f392f';
        ctx.fillRect(-5, -13, 10, 9);
        ctx.fillStyle = coat;
        ctx.fillRect(-4, -12, 8, 7);
        ctx.fillStyle = options.clanColor;
        ctx.fillRect(-3, -11, 2, 6);
        ctx.fillStyle = '#b78d69';
        ctx.fillRect(-3, -19, 7, 6);
        ctx.fillStyle = soldier ? '#696f6a' : options.gender === 'F' ? '#574238' : '#654f3a';
        ctx.fillRect(-4, -20, 7, 3);
        ctx.fillRect(-4, -17, 2, 3);
        if (soldier) {
          ctx.fillStyle = '#544631';
          const swing = options.attacking ? Math.round(Math.sin(options.phase) * 3) : 0;
          ctx.fillRect(5 + swing, -16, 1, 13);
          ctx.fillStyle = options.weaponTier > 1 ? '#d0c7aa' : '#a6aaa0';
          ctx.fillRect(5 + swing, -17, 2, 3);
        }
        ctx.restore();
      };

      // 3. 16-bit pixel-art villagers walking smoothly across 2D isometric grid
      const livingPeople = Object.values(w.people).filter((p) => p.alive);
      const peopleAtDepth = new Map<number, { feet: number; paint: () => void }[]>();
      const enlisted = new Set(w.armies.flatMap(army => army.warriorIds));

      for (const person of livingPeople) {
        if (enlisted.has(person.id)) continue;

        const clan = w.clans[person.clanId];
        if (!clan) continue;

        const { motion: vp, gait } = animateWalker(visualPeopleRef.current, person.id, person.pos, now, movementMs);

        if (!isVisible(vp.r, vp.c) || isIndoors(w, vp)) continue;
        const distMoving = vp.moving;
        const px = ORIGIN_X + (vp.c - vp.r) * HALF_W + 64;
        const py = ORIGIN_Y + (vp.r + vp.c) * QUARTER_W + 96;

        const depth = Math.max(0, Math.min(ROWS + COLS - 2, Math.floor(vp.r + vp.c + 0.5)));
        const layer = peopleAtDepth.get(depth) ?? [];
        peopleAtDepth.set(depth, layer);
        layer.push({ feet: py, paint: () => {
          const travelTile = w.grid[Math.round(vp.r)]?.[Math.round(vp.c)];
          // Afloat: a skiff under anyone crossing deep water, and under fishers out on the river or lake
          if (travelTile && (isDeepWater(travelTile) ||
              (person.job === 'fisher' && (travelTile.terrain === 'river' || travelTile.terrain === 'lake')))) {
            const bob = Math.sin(elapsed * 1.6 + person.id.length) * 1.2;
            if (!drawStitchFrame(ctx, 'boats', person.id.length % 2 ? 'skiff_a' : 'skiff_b', px, py + 8 + bob, 0.5, vp.facing < 0)) {
              ctx.fillStyle = '#78350f';
              ctx.beginPath();
              ctx.ellipse(px, py + 3, 8, 3, 0, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          const unit = person.job === 'warrior' ? getClanUnitType(w, clan) : undefined;
          const atWork = !distMoving && !!person.workTile &&
            Math.abs(person.workTile.r - person.pos.r) + Math.abs(person.workTile.c - person.pos.c) < 1.2;
          const pose: StitchPose = distMoving
            ? (vp.away ? 'back' : Math.sin(gait) > 0 ? 'walk1' : 'walk2')
            : atWork && Math.sin(elapsed * 5 + person.id.length) > 0 ? 'work' : 'idle';
          drawStylizedPerson(px, py, {
            stitchRole: stitchRoleFor(person, unit),
            pose,
            clanColor: clan.color,
            job: person.job,
            gender: person.gender,
            weaponTier: clan.weaponTier || 0,
            unitType: unit,
            isChild: person.age < 16,
            moving: distMoving,
            phase: gait,
            facing: vp.facing,
          });

          if (person.id === followId || (sel?.kind === 'person' && sel.personId === person.id)) {
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(px, py - 8, 12, 0, Math.PI * 2);
            ctx.stroke();
          }

          if (person.speechBubble && person.speechBubble.expiresDay > w.totalDays) {
            const bubbleText = person.speechBubble.text;
            ctx.save();
            ctx.font = '600 9.5px "Plus Jakarta Sans", sans-serif';
            const bw = Math.min(180, ctx.measureText(bubbleText).width + 12);
            const bx = px - bw / 2;
            const by = py - 38;
            ctx.fillStyle = '#faf8f5';
            ctx.fillRect(bx, by, bw, 16);
            ctx.strokeStyle =
              person.speechBubble.tone === 'negative'
                ? '#b91c1c'
                : person.speechBubble.tone === 'positive'
                  ? '#15803d'
                  : '#57534e';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(bx, by, bw, 16);
            ctx.fillStyle = '#1c1917';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(
              bubbleText.length > 34 ? `${bubbleText.slice(0, 32)}…` : bubbleText,
              px,
              by + 8,
              bw - 8
            );
            ctx.restore();
          }
        } });
      }

      // Simulation-backed creatures & caravans keyed by tile for painter depth sorting
      const creaturesByTile = new Map<string, NonNullable<WorldState['creatures']>>();
      for (const cr of w.creatures ?? []) {
        if (cr.hp <= 0) continue;
        const key = `${Math.round(cr.r)},${Math.round(cr.c)}`;
        const arr = creaturesByTile.get(key) ?? [];
        arr.push(cr);
        creaturesByTile.set(key, arr);
      }
      const caravansByTile = new Map<string, NonNullable<WorldState['caravans']>>();
      for (const cv of w.caravans ?? []) {
        const key = `${Math.round(cv.r)},${Math.round(cv.c)}`;
        const arr = caravansByTile.get(key) ?? [];
        arr.push(cv);
        caravansByTile.set(key, arr);
      }

      // Mountain massifs: size, main vein and whether a finished quarry or mine has carved them
      const massifs = new Map<string, { span: 2 | 3; carved: 'quarry' | 'mine' | null; iron: number; tiles: number }>();
      for (const row of w.grid) for (const t of row) {
        if (!t.massifGroupId || t.terrain !== 'mountains') continue;
        const g = massifs.get(t.massifGroupId) ?? { span: t.massifSpan ?? 2, carved: null, iron: 0, tiles: 0 };
        g.tiles++;
        if (t.resource === 'iron') g.iron++;
        const b = t.building;
        if (b && b.stage === 'complete' && !b.breached && (b.type === 'mine' || b.type === 'quarry')) {
          g.carved = g.carved === 'mine' ? 'mine' : b.type;
        }
        massifs.set(t.massifGroupId, g);
      }

      // 1. Painter-sorted isometric tiles (terrain + buildings + palisades + bridges + massifs + ecology)
      for (let depth = 0; depth <= ROWS + COLS - 2; depth++) {
        for (let r = 0; r < ROWS; r++) {
          const c = depth - r;
          if (c < 0 || c >= COLS) continue;
          const tile = w.grid[r][c];
          const { ox, oy } = cellToScreenWorld(r, c);

          // Draw base terrain tile
          const clearing = (tile.clearingTask?.progress ?? 0) >= 65;
          const terrain = clearing ? 'grassland' : tile.terrain;
          // Flat ground stays drawn; Stitch trees and rock outcrops are stamped on top of it
          const prop = stitchTerrainProp(tile.terrain, { resource: tile.resource, clearing });
          // Forest and regrowing stumps use the regrowth stages; roads through forest keep only flank trees
          const roadInForest = (tile.building?.type === 'road') && (tile.terrain === 'forest' || !!tile.forestStage);
          const regrowth = !clearing && (tile.terrain === 'forest' || !!tile.forestStage) && isStitchReady('regrowth');
          const stamped = (!!prop && isStitchReady('props')) || regrowth;
          if (terrain === 'river' || terrain === 'lake' || terrain === 'coast') {
            drawWater(ox, oy, r, c);
            // Fishing boat moored beside a finished dock (one per dock, on its first open water neighbour)
            if (!tile.building) {
              const order = [[1, 0], [0, 1], [-1, 0], [0, -1]];
              const moored = order.some(([dr, dc]) => {
                const dock = w.grid[r - dr]?.[c - dc];
                if (dock?.building?.type !== 'docks' || dock.building.stage !== 'complete') return false;
                const first = order.find(([er, ec]) => {
                  const t = w.grid[dock.r + er]?.[dock.c + ec];
                  return !!t && !t.building && ['river', 'lake', 'coast'].includes(t.terrain);
                });
                return !!first && first[0] === dr && first[1] === dc;
              });
              if (moored) drawDockBoat(ctx, r, c, ox, oy, elapsed);
            }
          } else if (terrain === 'mountains') {
            drawGround(ox, oy, r, c, 'mountains', w.season);
            const ore = ['stone', 'iron', 'gold'].includes(tile.resource ?? '');
            // A 2x2 or 3x3 massif is drawn once, at its bottom-front tile, over the whole block
            const group = tile.massifGroupId ? massifs.get(tile.massifGroupId) : undefined;
            if (group) {
              if (tile.massifOrigin) {
                drawMountainMassif(ctx, group.span, massifArtFor(group.carved, group.iron, group.tiles), ox, oy,
                  (r + c) % 2 === 1 && !group.carved);
              }
            } else if (!tile.building && !drawMountainPeak(ctx, tile, ox, oy, w.season === 'Winter') && ore) {
              // Older worlds without massifs keep their single peaks
              drawMountainRocks(ctx, r, c, ox, oy, true);
            }
          } else if (!stamped && terrain === 'forest') {
            const id = r % 4 === 0 ? 's22_forest_var2_silver_birch' : 's23_forest_var3_pine_cedar';
            const art = imageCacheRef.current[id];
            if (art?.complete && art.naturalWidth) ctx.drawImage(art, ox, oy);
          } else {
            drawGround(ox, oy, r, c, terrain === 'forest' && regrowth ? 'forest' : terrain, w.season);
            if (regrowth) {
              // Stumps and saplings vanish under anything built on them; groves stay round a lumber camp
              const builtOver = !!tile.building && (tile.forestStage ?? 3) <= 2;
              if (!roadInForest && !builtOver) drawForestStage(ctx, tile, ox, oy);
            } else if (stamped) {
              drawStitchProp(ctx, prop!, ox, oy, { plainRock: false });
            }
          }

          if (ov === 'movement') {
            const selectedClan = sel?.kind === 'clan' ? sel.clanId : undefined;
            const cost = tileMoveCost(w, r, c, { moverClanId: selectedClan });
            const color = ({ 0.5: '#0891b2', 1: '#15803d', 2: '#b59a15', 3: '#c56e11', 4: '#92400e' })[cost] ?? '#b91c1c';
            ctx.save();
            drawDiamond(ox, oy);
            ctx.globalAlpha = 0.68;
            ctx.fillStyle = color;
            ctx.fill();
            ctx.globalAlpha = 1;
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 18px monospace';
            ctx.textAlign = 'center';
            if (cameraRef.current.zoom >= 0.4) ctx.fillText(Number.isFinite(cost) ? String(cost) : '×', ox + 64, oy + 101);
            ctx.restore();
          }

          // Territory overlay or subtle border
          if (tile.ownerClanId && ov === 'territory') {
            const owner = w.clans[tile.ownerClanId];
            if (owner) {
              drawDiamond(ox, oy);
              ctx.fillStyle = owner.color + '19';
              ctx.fill();

              // Crisp outer border lines where neighbor differs
              const nTop = w.grid[r - 1]?.[c]?.ownerClanId !== tile.ownerClanId;
              const nRight = w.grid[r]?.[c + 1]?.ownerClanId !== tile.ownerClanId;
              const nBottom = w.grid[r + 1]?.[c]?.ownerClanId !== tile.ownerClanId;
              const nLeft = w.grid[r]?.[c - 1]?.ownerClanId !== tile.ownerClanId;
              const tileKey = r * COLS + c;
              const previous = landColors.get(tileKey);
              if (!previous || previous.color !== owner.color) {
                landColors.set(tileKey, { color: owner.color, prior: previous?.color ?? owner.color, changedAt: now });
              }
              const transition = landColors.get(tileKey)!;
              const progress = Math.min(1, (now - transition.changedAt) / 1150);
              const channel = (offset: number) => Math.round(
                parseInt(transition.prior.slice(offset, offset + 2), 16) * (1 - progress) +
                parseInt(owner.color.slice(offset, offset + 2), 16) * progress);
              ctx.strokeStyle = `rgb(${channel(1)},${channel(3)},${channel(5)})`;
              ctx.lineWidth = 1.5;
              if (nTop) {
                ctx.beginPath();
                ctx.moveTo(ox + 64, oy + 64);
                ctx.lineTo(ox + 128, oy + 96);
                ctx.stroke();
              }
              if (nRight) {
                ctx.beginPath();
                ctx.moveTo(ox + 128, oy + 96);
                ctx.lineTo(ox + 64, oy + 128);
                ctx.stroke();
              }
              if (nBottom) {
                ctx.beginPath();
                ctx.moveTo(ox + 64, oy + 128);
                ctx.lineTo(ox, oy + 96);
                ctx.stroke();
              }
              if (nLeft) {
                ctx.beginPath();
                ctx.moveTo(ox, oy + 96);
                ctx.lineTo(ox + 64, oy + 64);
                ctx.stroke();
              }
            }
          }

          // Happiness heatmap overlay
          if (ov === 'happiness' && tile.ownerClanId) {
            const members = getClanPeople(w, tile.ownerClanId);
            const avg =
              members.length > 0
                ? members.reduce((s, p) => s + p.happiness, 0) / members.length
                : 50;
            drawDiamond(ox, oy);
            ctx.fillStyle =
              avg >= 68
                ? 'rgba(16, 185, 129, 0.35)'
                : avg >= 45
                  ? 'rgba(245, 158, 11, 0.35)'
                  : 'rgba(239, 68, 68, 0.42)';
            ctx.fill();
          }

          // Settlement-wide creator blessing or plague visual field
          const tileSettlement = tile.settlementId ? w.settlements[tile.settlementId] : null;
          if (tileSettlement && tileSettlement.blessedHarvestDays > 0) {
            drawDiamond(ox, oy);
            ctx.fillStyle = 'rgba(250, 204, 21, 0.18)';
            ctx.fill();
            const gp = (elapsed * 1.1 + r * 0.2 + c * 0.3) % 1;
            ctx.fillStyle = `rgba(253, 224, 71, ${(1 - gp) * 0.85})`;
            ctx.fillRect(ox + 56 + Math.sin(gp * 6) * 8, oy + 90 - gp * 20, 2.5, 2.5);
          }
          if (tileSettlement && tileSettlement.plagueDays > 0) {
            drawDiamond(ox, oy);
            ctx.fillStyle = 'rgba(107, 33, 168, 0.22)';
            ctx.fill();
            const mp = (elapsed * 0.7 + r * 0.3 + c * 0.2) % 1;
            ctx.fillStyle = `rgba(74, 222, 128, ${(1 - mp) * 0.45})`;
            ctx.beginPath();
            ctx.arc(ox + 64 + Math.cos(mp * 6) * 10, oy + 88 - mp * 14, 5, 0, Math.PI * 2);
            ctx.fill();
          }

          const isRiverBridge = isBridge(tile);
          if (isRiverBridge) drawRiverBridge(ox, oy, r, c);

          // Story base map features: snowfields, the old roads and the ancient ruins
          if (tile.snowbound && terrain === 'grassland') {
            ctx.save();
            drawDiamond(ox, oy);
            ctx.fillStyle = w.season === 'Summer' ? 'rgba(236, 242, 248, 0.45)' : 'rgba(244, 248, 252, 0.78)';
            ctx.fill();
            ctx.fillStyle = 'rgba(170, 190, 210, 0.5)';
            for (let i = 0; i < 6; i++) ctx.fillRect(ox + 20 + tileNoise(r, c, i) * 88, oy + 72 + tileNoise(r, c, i + 9) * 44, 3, 1.5);
            ctx.restore();
          }
          if (tile.ancientRoad && !tile.building) {
            const old = (dr: number, dc: number) => {
              const n = w.grid[r + dr]?.[c + dc];
              return !!n && (!!n.ancientRoad || ['road', 'bridge', 'gatehouse'].includes(n.building?.type ?? '') ||
                (n.terrain === 'river' && n.visualTileId === 'c07_river_ford_stone'));
            };
            drawProceduralRoad(ctx, roadMask(old), tile.ancientRoad, ox, oy, r, c, 0.85);
          }
          if (tile.ruin && !tile.building && (r + c) % 2 === 0) {
            drawStitchTile(ctx, stitchRuinArt((r * 7 + c) % 3 === 0 ? 'monument' : (r + c) % 4 === 0 ? 'watchtower' : 'house', r, c), ox, oy);
          } else if (tile.ruin && !tile.building) {
            ctx.save();
            drawDiamond(ox, oy);
            ctx.fillStyle = 'rgba(70, 60, 52, 0.35)';
            ctx.fill();
            ctx.fillStyle = 'rgba(150, 140, 128, 0.9)';
            for (let i = 0; i < 7; i++) ctx.fillRect(ox + 30 + tileNoise(r, c, i) * 68, oy + 80 + tileNoise(r, c, i + 4) * 30, 5, 3);
            ctx.restore();
          }

          // The Crossroads Fair: common ground with the market stalls from the Stitch buildings sheet
          if (!tile.building && w.fair && w.fair.r === r && w.fair.c === c) drawStitchTile(ctx, ['buildings', 'market'], ox, oy);

          // Draw Building on top of terrain with 4 distinct isometric construction stages
          if (tile.building) {
            const b = tile.building;
            const spec = BUILDINGS[b.type];
            const bClan = w.clans[b.clanId];
            let bImg = imageCacheRef.current[spec.tileId];
            const bAnim = animCacheRef.current[spec.tileId];
            if (bAnim && bAnim.length > 0) {
              const phase = b.type === 'farm' ? (r + c) % 4 : 0;
              const aIm = bAnim[(animFrame + phase) % bAnim.length];
              if (aIm && aIm.complete) bImg = aIm;
            }

            const pasture = b.type === 'farm' && b.stage === 'complete' && !b.breached && isPastureFarm(r, c);
            const stitchArt: [string, string] | null = pasture ? ['livestock', 'pasture']
              : b.breached ? stitchRuinArt(b.type, r, c) : stitchBuildingArt(b.type, b.stage, w.settlements[b.settlementId]?.stage, b.houseTier);
            const carvedIntoMassif = !!tile.massifGroupId && (b.type === 'quarry' || b.type === 'mine') &&
              b.stage === 'complete' && !b.breached;
            if (carvedIntoMassif) {
              // The massif itself shows the carved quarry or mine face
            } else if (b.type === 'wall' || b.type === 'gatehouse') {
              drawDefence(b, ox, oy);
            } else if (b.type === 'road' && !b.breached) {
              // Flush procedural ribbon (dirt, cobble or concrete) joined to neighbouring roads, bridges and gates
              const mask = roadMask((dr, dc) => ['road', 'bridge', 'gatehouse'].includes(w.grid[r + dr]?.[c + dc]?.building?.type ?? ''));
              drawProceduralRoad(ctx, mask, b.roadTier ?? 'cobble', ox, oy, r, c, b.stage === 'complete' ? 1 : 0.45);
            } else if (stitchArt && !isRiverBridge && drawStitchTile(ctx, stitchArt, ox, oy)) {
              // Stitch building or construction-stage art drawn
              if (bClan && b.type === 'longhouse' && b.stage === 'complete') {
                const flutter = Math.sin(elapsed * 2 + r + c) * 0.6;
                ctx.fillStyle = '#141312';
                ctx.fillRect(ox + 89, oy + 14, 2.5, 18);
                ctx.fillStyle = bClan.color;
                ctx.beginPath();
                ctx.moveTo(ox + 91, oy + 14);
                ctx.lineTo(ox + 104, oy + 17 + flutter);
                ctx.lineTo(ox + 91, oy + 22);
                ctx.closePath();
                ctx.fill();
              }
            } else if (b.type === 'watchtower') {
              drawDefence(b, ox, oy);
            } else if (b.stage === 'foundation') {
              // Stage 1: Compacted dirt pad, 4 wooden corner stakes, taut white guide strings, stone footings
              ctx.save();
              drawDiamond(ox, oy);
              ctx.fillStyle = 'rgba(120, 72, 32, 0.56)';
              ctx.fill();
              ctx.strokeStyle = '#141312';
              ctx.lineWidth = 1.5;
              ctx.stroke();

              // Taut guide strings inside perimeter
              ctx.strokeStyle = '#f8fafc';
              ctx.lineWidth = 1;
              ctx.setLineDash([3, 3]);
              ctx.beginPath();
              ctx.moveTo(ox + 64, oy + 70);
              ctx.lineTo(ox + 108, oy + 92);
              ctx.lineTo(ox + 64, oy + 114);
              ctx.lineTo(ox + 20, oy + 92);
              ctx.closePath();
              ctx.stroke();
              ctx.setLineDash([]);

              // 4 Wooden stakes + stone footings
              const stakes = [
                [ox + 64, oy + 70],
                [ox + 108, oy + 92],
                [ox + 64, oy + 114],
                [ox + 20, oy + 92],
              ];
              for (const [sx, sy] of stakes) {
                ctx.fillStyle = '#94a3b8';
                ctx.fillRect(sx - 3, sy - 1, 6, 3);
                ctx.fillStyle = '#141312';
                ctx.fillRect(sx - 2, sy - 10, 4, 10);
                ctx.fillStyle = '#b45309';
                ctx.fillRect(sx - 1, sy - 9, 2, 8);
              }
              ctx.restore();
            } else if (b.stage === 'framing') {
              // Stage 2: Lower base walls + timber frame posts + horizontal scaffolding planks
              ctx.save();
              drawDiamond(ox, oy);
              ctx.fillStyle = 'rgba(120, 72, 32, 0.35)';
              ctx.fill();

              if (bImg && bImg.complete && !isRiverBridge) {
                ctx.save();
                ctx.beginPath();
                ctx.rect(ox, oy + 72, 128, 60);
                ctx.clip();
                ctx.globalAlpha = 0.85;
                ctx.drawImage(bImg, ox, oy);
                ctx.restore();
              }

              // Timber frame posts & crossbeams with dark ink outlines
              const framePosts = [
                [ox + 42, oy + 94],
                [ox + 86, oy + 94],
                [ox + 64, oy + 78],
                [ox + 64, oy + 108],
              ];
              for (const [fx, fy] of framePosts) {
                ctx.fillStyle = '#141312';
                ctx.fillRect(fx - 2, fy - 24, 4, 24);
                ctx.fillStyle = '#b45309';
                ctx.fillRect(fx - 1, fy - 23, 2, 22);
              }
              ctx.fillStyle = '#141312';
              ctx.fillRect(ox + 40, oy + 72, 48, 4);
              ctx.fillStyle = '#d97706';
              ctx.fillRect(ox + 41, oy + 73, 46, 2);
              ctx.restore();
            } else if (b.stage === 'finishing') {
              // Stage 3: Roof rafters & brick chimney under construction + upper scaffolding
              if (bImg && bImg.complete && !isRiverBridge) {
                ctx.save();
                ctx.beginPath();
                ctx.rect(ox, oy + 44, 128, 90);
                ctx.clip();
                ctx.drawImage(bImg, ox, oy);
                ctx.restore();
              }
              // Unfinished brick chimney & scaffolding beam
              ctx.fillStyle = '#141312';
              ctx.fillRect(ox + 68, oy + 46, 10, 14);
              ctx.fillStyle = '#b91c1c';
              ctx.fillRect(ox + 69, oy + 47, 5, 12);
              ctx.fillStyle = '#7f1d1d';
              ctx.fillRect(ox + 74, oy + 47, 3, 12);

              ctx.fillStyle = '#141312';
              ctx.fillRect(ox + 42, oy + 64, 44, 4);
              ctx.fillStyle = '#d97706';
              ctx.fillRect(ox + 43, oy + 65, 42, 2);
            } else {
              // Stage 4: Complete building + wall tier stone upgrades + clan banner pennant
              if (bImg && bImg.complete && !isRiverBridge && !b.breached) {
                ctx.drawImage(bImg, ox, oy);
              }
              if (bClan && b.type === 'longhouse') {
                const bx = ox + 78;
                const by = oy + 52;
                const flutter = Math.sin(elapsed * 2 + r + c) * 0.6;
                ctx.fillStyle = '#141312';
                ctx.fillRect(bx - 1, by - 16, 2.5, 16);
                ctx.fillStyle = bClan.color;
                ctx.beginPath();
                ctx.moveTo(bx + 1, by - 16);
                ctx.lineTo(bx + 12, by - 13 + flutter);
                ctx.lineTo(bx + 1, by - 9);
                ctx.closePath();
                ctx.fill();
                ctx.strokeStyle = '#141312';
                ctx.lineWidth = 0.9;
                ctx.stroke();
              }
            }

            if (b.stage !== 'complete') {
              // Crisp 16-bit construction progress bar
              ctx.fillStyle = '#141312';
              ctx.fillRect(ox + 39, oy + 39, 50, 8);
              ctx.fillStyle = '#292524';
              ctx.fillRect(ox + 40, oy + 40, 48, 6);
              ctx.fillStyle = '#f59e0b';
              ctx.fillRect(ox + 40, oy + 40, Math.round((48 * b.progress) / 100), 6);
            }
          }
          // Roads cut through forest keep one or two edge trees standing beside them
          if (roadInForest) drawRoadFlankTrees(ctx, tile, ox, oy);

          // Territory markers: carved posts along borders with rival clans, the clan banner over each outpost
          if (!tile.building && tile.ownerClanId && TERRAIN_INFO[tile.terrain].passable && !['river', 'lake'].includes(tile.terrain)) {
            const rivalEdge = [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dr, dc]) => {
              const o = w.grid[r + dr]?.[c + dc]?.ownerClanId;
              return !!o && o !== tile.ownerClanId;
            });
            if (rivalEdge && ((r * 7 + c * 13) % 3 === 0)) drawMarker(ctx, 'border_post', ox + 64, oy + 100, 0.3);
          }
          const outpost = Object.values(w.settlements).find((s) => !s.isCapital && s.centerR === r && s.centerC === c);
          const outpostClan = outpost && w.clans[outpost.clanId];
          if (outpostClan) drawMarker(ctx, 'banner', ox + 26, oy + 104, 0.42, outpostClan.color);

          // Simulation-driven creatures (pasture livestock, territorial forest predators, prey, peak dragon) & caravans
          for (const cr of creaturesByTile.get(`${r},${c}`) ?? []) {
            const sx = ORIGIN_X + (cr.c - cr.r) * HALF_W + 64;
            const sy = ORIGIN_Y + (cr.r + cr.c) * QUARTER_W + 96;
            if (cr.kind === 'dragon' || cr.kind === 'gryphon') {
              // Wyrm or gryphon from the Mythic Beasts sheet, gliding high above its shadow
              const lift = (cr.kind === 'dragon' ? 46 : 38) + Math.sin(elapsed * 1.6 + cr.homeR) * 5;
              ctx.save();
              ctx.fillStyle = 'rgba(0,0,0,0.22)';
              ctx.beginPath();
              ctx.ellipse(sx, sy + 14, 22, 7, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
              drawStitchFrame(ctx, 'mythic', cr.kind, sx, sy - lift, cr.kind === 'dragon' ? 0.55 : 0.42, cr.facing < 0);
            } else if (cr.kind === 'direwolf') {
              // Direwolf from the Mythic Beasts sheet (a still frame), with a contact shadow
              ctx.save();
              ctx.fillStyle = 'rgba(0,0,0,0.28)';
              ctx.beginPath();
              ctx.ellipse(sx, sy + 4, 14, 4.5, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
              drawStitchFrame(ctx, 'mythic', 'direwolf', sx, sy + 5, 0.3, cr.facing < 0);
            } else {
              const moving = Math.hypot(cr.targetR - cr.r, cr.targetC - cr.c) > 0.05;
              drawAmbient(ctx, cr.kind, sx, sy + 4, elapsed, moving, cr.facing < 0);
            }
          }
          for (const cv of caravansByTile.get(`${r},${c}`) ?? []) {
            const sx = ORIGIN_X + (cv.c - cv.r) * HALF_W + 64;
            const sy = ORIGIN_Y + (cv.r + cv.c) * QUARTER_W + 96;
            const nextWp = cv.path?.[0];
            const flip = nextWp ? nextWp.c - cv.c - (nextWp.r - cv.r) < 0 : false;
            drawAmbient(ctx, cv.kind, sx, sy + (cv.kind === 'longship' ? 8 : 2), elapsed, true, flip);
          }

          // Active Land Clearing Task visual stakes & % progress bar
          if (tile.clearingTask) {
            ctx.save();
            drawDiamond(ox, oy);
            ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
            ctx.fill();
            ctx.strokeStyle = '#facc15';
            ctx.lineWidth = 1.8;
            ctx.setLineDash([4, 3]);
            ctx.stroke();
            ctx.setLineDash([]);

            // Corner yellow timber stakes
            for (const [sx, sy] of [
              [ox + 64, oy + 72],
              [ox + 102, oy + 94],
              [ox + 64, oy + 116],
              [ox + 26, oy + 94],
            ]) {
              ctx.fillStyle = '#141312';
              ctx.fillRect(sx - 2, sy - 9, 4, 9);
              ctx.fillStyle = '#facc15';
              ctx.fillRect(sx - 1, sy - 8, 2, 7);
            }
            // Progress bar
            ctx.fillStyle = '#141312';
            ctx.fillRect(ox + 41, oy + 46, 46, 7);
            ctx.fillStyle = '#1c1917';
            ctx.fillRect(ox + 42, oy + 47, 44, 5);
            ctx.fillStyle = '#84cc16';
            ctx.fillRect(ox + 42, oy + 47, Math.round((44 * tile.clearingTask.progress) / 100), 5);
            ctx.restore();
          }

          // Creator Disaster visual effects (flames, flood foam, drought cracks, quake fissures)
          if (tile.disasterEffect) {
            const dType = tile.disasterEffect.type;
            if (dType === 'fire') {
              for (let puff = 0; puff < 4; puff++) {
                const rise = (elapsed * 0.7 + puff * 0.25) % 1;
                ctx.fillStyle = `rgba(87,83,78,${(1 - rise) * 0.75})`;
                ctx.fillRect(ox + 56 + rise * 12, oy + 72 - rise * 35, 5 + rise * 12, 4 + rise * 8);
              }
              drawDiamond(ox, oy);
              ctx.fillStyle = 'rgba(220, 38, 38, 0.36)';
              ctx.fill();
              for (let f = 0; f < 4; f++) {
                const fp = (elapsed * 3.5 + f * 0.25 + r) % 1;
                const fx = ox + 46 + f * 12;
                const fy = oy + 96 - (f % 2) * 8 - fp * 6;
                ctx.fillStyle = '#dc2626';
                ctx.fillRect(fx - 3, fy - 8, 6, 9);
                ctx.fillStyle = '#f97316';
                ctx.fillRect(fx - 2, fy - 6, 4, 6);
                ctx.fillStyle = '#fde047';
                ctx.fillRect(fx - 1, fy - 4, 2, 3);
              }
            } else if (dType === 'flood') {
              drawDiamond(ox, oy);
              ctx.fillStyle = 'rgba(14, 165, 233, 0.48)';
              ctx.fill();
              const wave = Math.sin(elapsed * 4 + r + c) * 4;
              ctx.fillStyle = '#e0f2fe';
              ctx.fillRect(ox + 46 + wave, oy + 88, 12, 2);
              ctx.fillRect(ox + 64 - wave, oy + 98, 14, 2);
            } else if (dType === 'drought') {
              drawDiamond(ox, oy);
              ctx.fillStyle = 'rgba(180, 83, 9, 0.38)';
              ctx.fill();
              ctx.strokeStyle = '#451a03';
              ctx.lineWidth = 1.4;
              ctx.beginPath();
              ctx.moveTo(ox + 42, oy + 92);
              ctx.lineTo(ox + 58, oy + 96);
              ctx.lineTo(ox + 70, oy + 88);
              ctx.moveTo(ox + 58, oy + 96);
              ctx.lineTo(ox + 68, oy + 106);
              ctx.stroke();
            } else {
              // Quake seismic fissures
              drawDiamond(ox, oy);
              ctx.fillStyle = 'rgba(87, 83, 78, 0.42)';
              ctx.fill();
              ctx.strokeStyle = '#141312';
              ctx.lineWidth = 2.2;
              ctx.beginPath();
              ctx.moveTo(ox + 32, oy + 94);
              ctx.lineTo(ox + 54, oy + 90);
              ctx.lineTo(ox + 64, oy + 102);
              ctx.lineTo(ox + 92, oy + 94);
              ctx.stroke();
            }
          }

          // Resources overlay badges
          if (ov === 'resources' && tile.resource) {
            const rInfo = RESOURCE_INFO[tile.resource];
            ctx.save();
            ctx.fillStyle = rInfo.color;
            ctx.beginPath();
            ctx.arc(ox + 64, oy + 92, 11, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 9px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(rInfo.short, ox + 64, oy + 92);
            ctx.restore();
          }
        }
        const walkers = peopleAtDepth.get(depth);
        if (walkers) for (const walker of walkers.sort((a, b) => a.feet - b.feet)) walker.paint();
      }

      if (visualPeopleRef.current.size > livingPeople.length + 40) {
        for (const id of visualPeopleRef.current.keys()) {
          if (!w.people[id]?.alive) visualPeopleRef.current.delete(id);
        }
      }
      if (visualArmiesRef.current.size > w.armies.length + 10) {
        const activeArmyIds = new Set(w.armies.map((a) => a.id));
        for (const id of visualArmiesRef.current.keys()) {
          if (!activeArmyIds.has(id)) visualArmiesRef.current.delete(id);
        }
      }

      // 4. Marching armies & Watchable Live Battles!
      // Ground-projected rings (iso ellipses) and torch flames for the battle scenes
      const groundRing = (x: number, y: number, rx: number, color: string, width = 1.6, dash?: number[]) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        if (dash) ctx.setLineDash(dash);
        ctx.beginPath();
        ctx.ellipse(x, y, rx, rx / 2, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      };
      const torch = (x: number, y: number) => {
        const f = Math.sin(elapsed * 17 + x) * 0.5 + 0.5;
        ctx.save();
        const glow = ctx.createRadialGradient(x, y, 0, x, y, 14);
        glow.addColorStop(0, `rgba(255, 170, 60, ${0.45 + f * 0.2})`);
        glow.addColorStop(1, 'rgba(255, 120, 30, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(x - 14, y - 14, 28, 28);
        ctx.fillStyle = '#ffd27a';
        ctx.beginPath();
        ctx.ellipse(x, y - 1, 1.6, 3 + f, 0, 0, Math.PI * 2);
        ctx.fill();
        for (let k = 0; k < 3; k++) {
          const t = (elapsed * 1.3 + k * 0.33 + x * 0.01) % 1;
          ctx.fillStyle = `rgba(255, 200, 90, ${1 - t})`;
          ctx.fillRect(x + Math.sin(t * 9 + k) * 3, y - 4 - t * 16, 1.4, 1.4);
        }
        ctx.restore();
      };
      for (const army of w.armies) {
        const clan = w.clans[army.clanId];
        if (!clan) continue;
        const defClan = w.clans[army.targetClanId];

        const { motion: va, gait } = animateWalker(visualArmiesRef.current, army.id, army, now, movementMs);

        if (!isVisible(va.r, va.c)) continue;
        let scene = { r: va.r, c: va.c };
        if (isIndoors(w, scene)) {
          if (army.state !== 'fighting') continue;
          const outside = [...NEIGHBOURS].reverse().map(([dr, dc]) => ({
            r: army.r + dr, c: army.c + dc,
          })).find(tile => !isIndoors(w, tile) &&
            Number.isFinite(tileMoveCost(w, tile.r, tile.c, { moverClanId: army.clanId })));
          if (!outside) continue;
          scene = outside;
        }
        const ax = ORIGIN_X + (scene.c - scene.r) * HALF_W + 64;
        const ay = ORIGIN_Y + (scene.r + scene.c) * QUARTER_W + 76;
        const isFighting = army.state === 'fighting' || !!army.siegeWall;
        const forces = isFighting ? getBattleForces(w, army) : undefined;
        const phase = army.battlePhase || 'clash';

        // Watchtower volleys firing arcing arrows with white pixel trails at approaching/fighting raiders
        if (army.watchtowerHits && army.watchtowerHits.length > 0) {
          for (const hit of army.watchtowerHits) {
            const tp = cellToScreenWorld(hit.towerR, hit.towerC);
            const tx0 = tp.ox + 64;
            const ty0 = tp.oy + 48;
            for (let a = 0; a < 2; a++) {
              const prog = (elapsed * 1.9 + a * 0.5 + hit.towerR * 0.1) % 1;
              const curX = tx0 + (ax - tx0) * prog;
              const curY = ty0 + (ay - ty0) * prog - Math.sin(prog * Math.PI) * 34;
              const prevProg = Math.max(0, prog - 0.12);
              const prevX = tx0 + (ax - tx0) * prevProg;
              const prevY = ty0 + (ay - ty0) * prevProg - Math.sin(prevProg * Math.PI) * 34;

              // Arrow volley in flight, then the impact burst (battle effects sheet)
              const flipArrow = curX < prevX;
              if (prog < 0.85) {
                if (!drawStitchAnim(ctx, 'vfx', 'arrows', 0.2 + prog * 0.2, curX, curY, 0.45, flipArrow)) {
                  ctx.fillStyle = '#141312';
                  ctx.fillRect(curX - 1.5, curY - 1.5, 3, 3);
                }
              } else {
                drawStitchAnim(ctx, 'vfx', 'arrows', 0.5 + (prog - 0.85) * 3.3, ax, ay - 6, 0.5, flipArrow);
              }
            }
          }
        }

        const phaseState = animationPhase.get(army.id);
        if (phaseState?.phase !== phase) animationPhase.set(army.id, { phase, since: now });
        const stagger = Math.min(1, (now - animationPhase.get(army.id)!.since) / 400);
        // Sprite offsets stay on the army's current tile. Grid movement is owned by the simulation.
        const attOffsetX = isFighting ? (phase === 'clash' ? -18 + 12 * stagger : -18) : 0;
        const defOffsetX = phase === 'clash' ? 18 - 12 * stagger : 18;
        const wallPoint = army.siegeWall && cellToScreenWorld(army.siegeWall.r, army.siegeWall.c);
        const dxCenter = wallPoint ? wallPoint.ox + 64 : ax;
        const dyCenter = wallPoint ? wallPoint.oy + 76 : ay;
        const drawFormation = (ids: string[], x: number, y: number, unit: ArmyUnitType,
          color: string, gear: number, side: number, ownerClan?: Clan) => {
          // Bannered squads (vanguard, archers, cavalry, wizards, commander), each in its own formation:
          // loose on the march, closing into a shield wall and firing line on contact
          const alive = ids.filter((id) => w.people[id]?.alive);
          const faceSign = isFighting ? -side : (va.facing < 0 ? -1 : 1);
          const contact = isFighting && phase !== 'rout';
          const melee = isFighting && phase === 'clash' ? stagger : 0;
          const squads = splitIntoSquads(alive, ownerClan?.era ?? 1, unit);
          for (const squad of squads) {
            const off = squadOffset(squad.role, faceSign, contact);
            const sqUnit = squad.role === 'vanguard' ? (unit === 'Archers' || unit === 'Mounted Riders' ? 'Spear Levy' : unit) : SQUAD_UNIT[squad.role];
            const spread = squad.role === 'vanguard' ? (contact ? 0.78 : 1.3) : contact ? 0.95 : 1.3;
            const slots = formationSlots(squad.ids.length, sqUnit, faceSign, squad.role === 'vanguard' ? melee : 0, spread);
            let lead: { x: number; y: number } | null = null;
            slots.forEach(({ dx, dy, index: k }) => {
              const id = squad.ids[k];
              const person = w.people[id];
              if (!person) return;
              const fighting = isFighting && phase === 'clash';
              // Exaggerated lunge for the front rank in melee
              const pulse = fighting && squad.role === 'vanguard' ? Math.max(0, Math.sin(elapsed * 6 + k * 1.3)) : 0;
              const sx = x + off.dx + dx + faceSign * pulse * 5;
              const sy = y + off.dy + dy + pulse * 2.5;
              // Dark oval contact shadow
              ctx.fillStyle = 'rgba(15, 12, 10, 0.32)';
              ctx.beginPath();
              ctx.ellipse(sx, sy + 1, squad.role === 'cavalry' ? 10 : 6, squad.role === 'cavalry' ? 3.4 : 2.4, 0, 0, Math.PI * 2);
              ctx.fill();
              const marching = va.moving || phase === 'clash';
              const swing = Math.sin(elapsed * 9 + k * 0.8) > 0;
              const role: StitchRole | undefined = squad.role === 'wizards' ? { sheet: 'warband', role: 'wizard' }
                : squad.role === 'commander' ? { sheet: 'nobles', role: person.gender === 'F' ? 'queen' : 'king' }
                  : stitchRoleFor(person, sqUnit);
              drawStylizedPerson(sx, sy, {
                stitchRole: role,
                pose: fighting ? (swing ? 'work' : 'idle') : marching ? (swing ? 'walk1' : 'walk2') : 'idle',
                clanColor: color, job: 'warrior', gender: person.gender, weaponTier: gear, unitType: sqUnit,
                moving: va.moving || phase === 'clash', attacking: fighting,
                phase: isFighting ? elapsed * 12 + k * 0.47 : gait,
                facing: isFighting ? -side : va.facing,
              });
              if (squad.role === 'vanguard') {
                // Clan-coloured shield on the leading arm
                ctx.fillStyle = color;
                ctx.strokeStyle = '#141312';
                ctx.lineWidth = 0.8;
                ctx.beginPath();
                ctx.ellipse(sx + faceSign * 4, sy - 7, 2.6, 3.6, 0, 0, Math.PI * 2);
                ctx.fill();
                ctx.stroke();
              }
              if (pulse > 0.75) {
                // Swing arc of the strike
                ctx.strokeStyle = 'rgba(255, 248, 230, 0.75)';
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.arc(sx + faceSign * 6, sy - 10, 8, faceSign > 0 ? -1.2 : Math.PI - 0.3, faceSign > 0 ? 0.3 : Math.PI + 1.2);
                ctx.stroke();
              }
              if (!lead || sy < lead.y) lead = { x: sx, y: sy };
            });
            // War standard on the squad lead; the commander carries the larger royal banner
            const l = lead as { x: number; y: number } | null;
            if (l) drawClanStandard(ctx, squad.role === 'commander' ? 'royal' : 'standard', l.x - faceSign * 5, l.y,
              color, squad.role === 'commander' ? 0.17 : 0.13, Math.sin(elapsed * 2.2 + l.x * 0.05));
            // Morale / rally pulse from the commander while the army rallies (gold when morale runs high)
            if (l && squad.role === 'commander' && isFighting && phase === 'rally') {
              const t = (elapsed * 0.9) % 1;
              groundRing(l.x, l.y, 14 + t * 46, (army.morale ?? 50) >= 70 ? `rgba(234, 179, 8, ${0.7 * (1 - t)})` : `rgba(34, 211, 238, ${0.7 * (1 - t)})`, 2);
            }
            // Torchlight among the ranks in winter
            if (l && w.season === 'Winter' && (squad.role === 'commander' || squad.role === 'vanguard')) torch(l.x + faceSign * 8, l.y - 14);
          }
        };
        // Gold marker frame on the ground under an active battle
        if (isFighting) drawMarker(ctx, 'marker_frame', ax, ay + 20, 0.9, undefined, 0.55 + Math.sin(elapsed * 3) * 0.25);
        // Siege: the attackers' war camp pitched a tile back from the walls
        if (isFighting && (army.mission === 'siege' || army.siegeWall)) {
          const back = wallPoint ? Math.hypot(dxCenter - ax, dyCenter - ay) || 1 : 1;
          const cx = wallPoint ? ax - ((dxCenter - ax) / back) * 70 : ax - 56;
          const cy = wallPoint ? ay + 20 - ((dyCenter - ay) / back) * 35 : ay + 34;
          drawMarker(ctx, 'war_camp', cx, cy, 0.75, undefined, 1, cx > ax);
          drawMarker(ctx, 'banner', cx + 22, cy + 4, 0.32, clan.color);
        }
        const sieging = !!army.siegeWall && isFighting;
        // Siege engines only for clans in the Kingdom & Siege era; earlier armies storm the walls on foot
        const engines = sieging && canFieldSiegeEngines(clan);
        const towardWall = dxCenter > ax;
        // Catapult cycle: wind, release, recover (about 2.4 s); the boulder lands on the wall at release
        const throwT = (elapsed / 2.4 + army.r * 0.13) % 1;
        if (engines) {
          const back = towardWall ? -1 : 1;
          if (!drawStitchAnim(ctx, 'siege6', 'catapult', throwT, ax + attOffsetX + back * 32, ay + 2, 0.75, towardWall)) {
            drawStitchSiege(ctx, 'trebuchet', ax + attOffsetX + back * 30, ay + 2, 0.5, towardWall);
          }
          if (army.warriorIds.length >= 6) {
            drawStitchAnim(ctx, 'siege6', 'ballista', (elapsed / 1.8 + 0.4) % 1,
              ax + attOffsetX + back * 24, ay + 18, 0.6, towardWall);
          }
        }
        // Engagement ring: amber while closing on the enemy, red once the lines meet
        if (isFighting) groundRing(ax + attOffsetX, ay + 12, 64, `rgba(220, 38, 38, ${0.45 + Math.sin(elapsed * 4) * 0.2})`, 2);
        else if (army.state === 'marching' && Math.hypot(army.targetR - army.r, army.targetC - army.c) <= 3) groundRing(ax, ay + 12, 58, 'rgba(245, 158, 11, 0.55)', 1.6);
        // Raiders under sail: their longships carry the war band across the water
        if (!isFighting && onTheWater(w.grid[Math.round(va.r)]?.[Math.round(va.c)])) {
          const flipShip = army.targetC - army.c - (army.targetR - army.r) < 0;
          drawAmbient(ctx, 'longship', ax - 14, ay + 20, elapsed, true, flipShip);
          if (army.warriorIds.length > 5) drawAmbient(ctx, 'longship', ax + 18, ay + 30, elapsed + 0.4, true, flipShip);
        }
        drawFormation(army.warriorIds, ax + attOffsetX, ay + 10, army.unitType, clan.color, clan.weaponTier || 0, -1, clan);
        if (engines) {
          // Battering ram rolled up to the wall, and a siege tower pushed against it beside the ram
          const ramX = ax + attOffsetX + (dxCenter - ax) * 0.45;
          const ramY = ay + 14 + (dyCenter - ay) * 0.45;
          drawStitchSiege(ctx, 'siege_tower', ax + (dxCenter - ax) * 0.62 - 14, ay + 4 + (dyCenter - ay) * 0.62, 0.55, towardWall);
          if (!drawStitchAnim(ctx, 'siege6', 'ram', elapsed / 1.2, ramX, ramY, 0.6, towardWall)) {
            drawStitchSiege(ctx, 'ram', ramX, ramY, 0.42, towardWall);
          }
          // Boulder strikes on the wall while the catapult recovers
          if (throwT > 0.5) drawStitchAnim(ctx, 'vfx', 'blast', (throwT - 0.5) * 2, dxCenter, dyCenter - 4, 0.7);
        }

        if (army.breachTile && w.totalDays - army.breachTile.day <= 1) {
          const point = cellToScreenWorld(army.breachTile.r, army.breachTile.c);
          if (!drawStitchAnim(ctx, 'vfx', 'blast', elapsed * 0.8, point.ox + 64, point.oy + 82, 0.9)) {
            for (let chip = 0; chip < 5; chip++) {
              const t = (elapsed * 1.2 + chip * 0.15) % 1;
              ctx.fillStyle = chip % 2 ? '#94a3b8' : '#92400e';
              ctx.fillRect(point.ox + 64 + (chip - 2) * 12 * t,
                point.oy + 90 - Math.sin(t * Math.PI) * 20, 4, 3);
            }
          }
        }
        if (army.battleStormDays) {
          ctx.fillStyle = 'rgba(30,41,59,.72)';
          ctx.fillRect(ax - 32, ay - 63, 64, 11);
          ctx.strokeStyle = '#bfdbfe';
          for (let drop = 0; drop < 12; drop++) {
            const offset = (elapsed * 65 + drop * 11) % 62;
            const x = ax - 34 + drop * 6;
            ctx.beginPath();
            ctx.moveTo(x, ay - 54 + offset);
            ctx.lineTo(x - 3, ay - 47 + offset);
            ctx.stroke();
          }
        }

        // Returning defeated rout pennant
        if (army.state === 'returning' && army.routing) {
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(ax + 4, ay - 28, 9, 6);
          ctx.strokeStyle = '#141312';
          ctx.lineWidth = 1;
          ctx.strokeRect(ax + 4, ay - 28, 9, 6);
        }

        // Head-count badge beside the army (the squads carry their own standards)
        ctx.fillStyle = clan.color;
        ctx.fillRect(ax + attOffsetX - 12, ay + 26, 24, 12);
        ctx.strokeStyle = '#141312';
        ctx.lineWidth = 1;
        ctx.strokeRect(ax + attOffsetX - 12, ay + 26, 24, 12);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(String(army.warriorIds.length), ax + attOffsetX, ay + 35);

        if (isFighting && defClan) {
          const defUnitType = forces?.defUnit ?? getClanUnitType(w, defClan);
          if (!wallPoint) drawFormation(forces?.defWarriors.map(person => person.id) ?? [],
            dxCenter + defOffsetX, dyCenter + 10, defUnitType, defClan.color, defClan.weaponTier || 0, 1, defClan);
          if (wallPoint) {
            // Wall-top defence: archers (and wizards in the High era) stand on the wall walk, raised above the
            // ground; infantry put ladders to an intact stone wall; smoke rises from a breach
            const wallB = w.grid[army.siegeWall!.r]?.[army.siegeWall!.c]?.building;
            const onWall = (forces?.defWarriors ?? []).slice(0, 4);
            const wallTop = dyCenter - 24;
            onWall.forEach((person, k) => {
              const ox2 = dxCenter + (k - (onWall.length - 1) / 2) * 11;
              const oy2 = wallTop + (k - (onWall.length - 1) / 2) * -5.5;
              const wizard = (defClan.era ?? 1) >= 4 && k === onWall.length - 1;
              drawStylizedPerson(ox2, oy2, {
                stitchRole: wizard ? { sheet: 'warband', role: 'wizard' } : { sheet: 'folk', role: 'archer' },
                pose: Math.sin(elapsed * 5 + k) > 0 ? 'work' : 'idle', clanColor: defClan.color, job: 'warrior',
                gender: person.gender, weaponTier: defClan.weaponTier || 0, unitType: 'Archers', attacking: true,
                phase: elapsed * 10 + k, facing: towardWall ? -1 : 1,
              });
              if (wizard) {
                // Spell bolt arcing from the wall walk into the attackers
                const t = (elapsed * 1.4 + k * 0.3) % 1;
                ctx.fillStyle = `rgba(167, 139, 250, ${1 - t * 0.6})`;
                ctx.beginPath();
                ctx.arc(ox2 + (ax - ox2) * t, oy2 - 8 + (ay - oy2) * t - Math.sin(t * Math.PI) * 18, 2.6, 0, Math.PI * 2);
                ctx.fill();
              }
              if (w.season === 'Winter' && k === 0) torch(ox2 + 6, oy2 - 12);
            });
            if (onWall.length) drawClanStandard(ctx, 'standard', dxCenter + 18, wallTop + 2, defClan.color, 0.12, Math.sin(elapsed * 2));
            const intactStone = wallB && !wallB.breached && (wallB.wallTier ?? 1) >= 2;
            if (intactStone && !engines) {
              for (const [k, lean] of [[-1, true], [1, false]] as const) {
                const lx = dxCenter + k * 15 + (towardWall ? -8 : 8);
                const ly = dyCenter + 8;
                drawSiegeLadder(ctx, lx, ly, towardWall ? lean : !lean);
                // A climber working up the ladder
                const t = (elapsed * 0.45 + (k + 1) * 0.4) % 1;
                drawStylizedPerson(lx + (towardWall ? 1 : -1) * t * 6, ly - t * 26, {
                  stitchRole: { sheet: 'villager', role: 'spearman' }, pose: Math.sin(elapsed * 8) > 0 ? 'walk1' : 'walk2',
                  clanColor: clan.color, job: 'warrior', gender: 'M', weaponTier: clan.weaponTier || 0, phase: elapsed * 8,
                  moving: true, facing: towardWall ? 1 : -1,
                });
              }
            }
            if (wallB?.breached || army.breachedWall) {
              for (let k = 0; k < 6; k++) {
                const t = (elapsed * 0.35 + k / 6) % 1;
                ctx.fillStyle = `rgba(70, 66, 62, ${0.38 * (1 - t)})`;
                ctx.beginPath();
                ctx.arc(dxCenter + Math.sin(k * 2.1 + t * 3) * 8, dyCenter - 4 - t * 46, 5 + t * 9, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          } else {
            drawClanStandard(ctx, 'standard', dxCenter + defOffsetX, dyCenter + 4, defClan.color, 0.13, Math.sin(elapsed * 2.1));
          }
          // Heavy-impact shockwave where the catapult's boulder lands: a dark ink sweep and a spark
          if (engines && throwT > 0.5) {
            const t = (throwT - 0.5) * 2;
            groundRing(dxCenter, dyCenter + 6, 10 + t * 40, `rgba(20, 16, 12, ${0.75 * (1 - t)})`, 3 * (1 - t) + 0.5);
            if (t < 0.3) { ctx.fillStyle = '#fff4c2'; ctx.fillRect(dxCenter - 1.5, dyCenter - 10, 3, 3); }
          }
          // Volley reticle: dashed target ring where the archers' arrows will fall
          if (phase === 'volley' && (army.unitType === 'Archers' || splitIntoSquads(army.warriorIds, clan.era ?? 1, army.unitType).some((q) => q.role === 'archers'))) {
            groundRing(dxCenter + defOffsetX, dyCenter + 12, 26 + Math.sin(elapsed * 5) * 2, 'rgba(250, 250, 249, 0.8)', 1.4, [4, 3]);
          }

          // Phase 2 (Volley): Parabolic arrow volleys with crisp white pixel trails
          if (phase === 'volley' || phase === 'clash') {
            const arrowCount = phase === 'volley' ? 6 : 3;
            for (let s = 0; s < arrowCount; s++) {
              const sp = (elapsed * 2.1 + s * (1 / arrowCount)) % 1;
              const fromLeft = s % 2 === 0;
              if ((fromLeft ? army.unitType : defUnitType) !== 'Archers') continue;
              const startX = fromLeft ? ax + attOffsetX : dxCenter + defOffsetX;
              const endX = fromLeft ? dxCenter + defOffsetX : ax + attOffsetX;
              const arcX = startX + (endX - startX) * sp;
              const arcY = ay - 12 - Math.sin(sp * Math.PI) * 22 + (s % 2) * 3;
              const pPrev = Math.max(0, sp - 0.14);
              const prevX = startX + (endX - startX) * pPrev;
              const prevY = ay - 12 - Math.sin(pPrev * Math.PI) * 22 + (s % 2) * 3;
              const dirArrow = fromLeft ? 1 : -1;

              // Arrow volley sprite in flight; impact burst where it lands on a hit
              const hitLands = sp > 0.85 && army.volleyHits?.some(hit => hit.side === (fromLeft ? 'attacker' : 'defender'));
              if (hitLands) {
                drawStitchAnim(ctx, 'vfx', 'arrows', 0.5 + (sp - 0.85) * 3.3, endX, ay - 8, 0.45, dirArrow < 0);
              } else if (!drawStitchAnim(ctx, 'vfx', 'arrows', 0.2 + sp * 0.2, arcX, arcY, 0.4, dirArrow < 0)) {
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
                ctx.lineWidth = 1.6;
                ctx.beginPath();
                ctx.moveTo(prevX, prevY);
                ctx.lineTo(arcX, arcY);
                ctx.stroke();
              }
            }
          }

          // Phase 3 (Clash & Breach): Crossed swords, sparks, dust puffs, and wall breach rubble
          const clashX = wallPoint ? dxCenter : ax;
          const clashY = (wallPoint ? dyCenter : ay) - 6;
          if (phase === 'clash' && drawStitchAnim(ctx, 'vfx', 'clash', elapsed * 1.6, clashX, clashY, 0.75)) {
            // Sword-clash sparks and dust ring (a second burst offset in time along the line)
            drawStitchAnim(ctx, 'vfx', 'clash', elapsed * 1.6 + 0.5, clashX + 10, clashY + 6, 0.55);
            if (army.breachedWall) drawStitchAnim(ctx, 'vfx', 'blast', elapsed * 1.1, dxCenter, dyCenter - 4, 0.6);
          } else if (phase === 'clash') {
            for (let dp = 0; dp < 4; dp++) {
              const dustP = (elapsed * 1.8 + dp * 0.25) % 1;
              ctx.fillStyle = `rgba(214, 211, 209, ${(1 - dustP) * 0.55})`;
              ctx.beginPath();
              ctx.arc(ax + (dp % 2 === 0 ? -8 : 8) + Math.sin(dustP * 5) * 4, ay + 2 - dustP * 10, 2.5 + dustP * 3.5, 0, Math.PI * 2);
              ctx.fill();
            }

            ctx.save();
            ctx.translate(wallPoint ? dxCenter : ax, (wallPoint ? dyCenter : ay) - 10);
            const clashRot = Math.sin(elapsed * 16) * 0.16;
            ctx.rotate(clashRot);
            ctx.strokeStyle = '#141312';
            ctx.lineWidth = 3.2;
            ctx.beginPath();
            ctx.moveTo(-7, 6);
            ctx.lineTo(7, -6);
            ctx.moveTo(7, 6);
            ctx.lineTo(-7, -6);
            ctx.stroke();
            ctx.strokeStyle = '#f8fafc';
            ctx.lineWidth = 1.6;
            ctx.stroke();
            ctx.restore();

            const sparkAlpha = 0.55 + Math.abs(Math.sin(elapsed * 14)) * 0.45;
            ctx.fillStyle = `rgba(250, 204, 21, ${sparkAlpha})`;
            for (let sp = 0; sp < 5; sp++) {
              const ang = elapsed * 7 + (sp * Math.PI * 2) / 5;
              ctx.fillRect((wallPoint ? dxCenter : ax) + Math.cos(ang) * 8, (wallPoint ? dyCenter : ay) - 10 + Math.sin(ang) * 6, 2.5, 2.5);
            }

            if (army.breachedWall) {
              // Flying timber/stone breach debris
              for (let rb = 0; rb < 4; rb++) {
                const rp = (elapsed * 2.2 + rb * 0.25) % 1;
                ctx.fillStyle = rb % 2 === 0 ? '#78350f' : '#94a3b8';
                ctx.fillRect(dxCenter + (rb - 1.5) * 7, dyCenter - 6 - Math.sin(rp * Math.PI) * 16, 3, 3);
              }
            }
          }

          // Live battle progress banner with choreographed phase label
          const maxDays = army.maxClashDays || 7;
          const done = Math.max(1, maxDays - army.clashTimer + 1);
          const phaseLabel =
            phase === 'rally'
              ? 'Rally'
              : phase === 'volley'
                ? 'Volley'
                : phase === 'clash'
                  ? army.breachedWall
                    ? 'Breach!'
                    : 'Clash'
                  : 'Rout';
          const lbl = `${army.mission === 'siege' ? 'Siege' : army.mission === 'raid' ? 'Raid' : 'Battle'} · ${phaseLabel} (${done}/${maxDays})`;
          ctx.font = 'bold 10px "Plus Jakarta Sans", sans-serif';
          const tw = ctx.measureText(lbl).width + 14;
          ctx.fillStyle = 'rgba(127, 29, 29, 0.92)';
          ctx.fillRect(ax - tw / 2, ay - 48, tw, 16);
          ctx.strokeStyle = '#fca5a5';
          ctx.lineWidth = 1;
          ctx.strokeRect(ax - tw / 2, ay - 48, tw, 16);
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.fillText(lbl, ax, ay - 37);
        }

        if (ov === 'military') {
          ctx.strokeStyle = clan.color;
          ctx.setLineDash([4, 4]);
          ctx.lineWidth = 1.5;
          const tx = ORIGIN_X + (army.targetC - army.targetR) * HALF_W + 64;
          const ty = ORIGIN_Y + (army.targetR + army.targetC) * QUARTER_W + 84;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(tx, ty);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // 5. Relations overlay arcs between clan capitals
      if (ov === 'relations') {
        const clans = Object.values(w.clans).filter((c) => c.alive);
        for (let i = 0; i < clans.length; i++) {
          for (let j = i + 1; j < clans.length; j++) {
            const cA = clans[i];
            const cB = clans[j];
            const sA = Object.values(w.settlements).find((s) => s.clanId === cA.id);
            const sB = Object.values(w.settlements).find((s) => s.clanId === cB.id);
            if (!sA || !sB) continue;
            const rel = getRelation(w, cA.id, cB.id);
            if (rel.state === 'unknown') continue;

            const pA = cellToScreenWorld(sA.centerR, sA.centerC);
            const pB = cellToScreenWorld(sB.centerR, sB.centerC);
            const x1 = pA.ox + 64;
            const y1 = pA.oy + 76;
            const x2 = pB.ox + 64;
            const y2 = pB.oy + 76;
            const mx = (x1 + x2) / 2;
            const my = (y1 + y2) / 2 - 42;

            ctx.strokeStyle =
              rel.state === 'allied' || rel.state === 'friendly'
                ? '#10b981'
                : rel.state === 'war' || rel.state === 'blood_feud'
                  ? '#ef4444'
                  : rel.state === 'tense' || rel.state === 'rival'
                    ? '#f59e0b'
                    : '#94a3b8';
            ctx.lineWidth = rel.state === 'war' || rel.state === 'allied' ? 3 : 2;
            ctx.beginPath();
            ctx.moveTo(x1, y1);
            ctx.quadraticCurveTo(mx, my, x2, y2);
            ctx.stroke();

            ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
            ctx.fillRect(mx - 24, my - 9, 48, 16);
            ctx.fillStyle = '#ffffff';
            ctx.font = 'bold 10px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`${rel.opinion >= 0 ? '+' : ''}${rel.opinion}`, mx, my + 2);
          }
        }
      }

      // 6. Floating settlement nameplates & status icons
      for (const s of Object.values(w.settlements)) {
        const clan = w.clans[s.clanId];
        if (!clan || !clan.alive) continue;
        const { ox, oy } = cellToScreenWorld(s.centerR, s.centerC);
        const sx = ox + 64;
        const sy = oy + 14;

        const labelText = s.name;
        ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
        const tw = ctx.measureText(labelText).width;
        const boxW = tw + 18;

        ctx.fillStyle = 'rgba(18, 22, 32, 0.9)';
        ctx.fillRect(sx - boxW / 2, sy - 10, boxW, 18);


        ctx.fillStyle = clan.color;
        ctx.fillRect(sx - boxW / 2 + 4, sy - 5, 6, 8);

        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'left';
        ctx.fillText(labelText, sx - boxW / 2 + 13, sy + 3);

      }

      // 8. Hover & Selected Tile Indicator
      const hCell = hoverCellRef.current;
      if (hCell) {
        const { ox, oy } = cellToScreenWorld(hCell.r, hCell.c);
        const hTile = w.grid[hCell.r]?.[hCell.c];
        const clearOk =
          tl.kind === 'clear_land' &&
          hTile &&
          (hTile.terrain === 'forest' || hTile.terrain === 'marsh') &&
          !hTile.building;
        drawDiamond(ox, oy);
        ctx.strokeStyle =
          tl.kind === 'inspect'
            ? '#e2b474'
            : tl.kind === 'clear_land'
              ? clearOk
                ? '#84cc16'
                : '#ef4444'
              : '#38bdf8';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.fillStyle =
          tl.kind === 'inspect'
            ? 'rgba(226, 180, 116, 0.16)'
            : tl.kind === 'clear_land'
              ? clearOk
                ? 'rgba(132, 204, 22, 0.24)'
                : 'rgba(239, 68, 68, 0.18)'
              : 'rgba(56, 189, 248, 0.22)';
        ctx.fill();

        if (tl.kind === 'place_building') {
          const bImg = imageCacheRef.current[BUILDINGS[tl.buildingType].tileId];
          if (bImg && bImg.complete) {
            ctx.save();
            ctx.globalAlpha = 0.6;
            ctx.drawImage(bImg, ox, oy);
            ctx.restore();
          }
        }
      }

      if (sel && sel.kind === 'tile') {
        const { ox, oy } = cellToScreenWorld(sel.r, sel.c);
        drawDiamond(ox, oy);
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }

      ctx.restore();

      // Gentle falling snow overlay in Winter
      if (w.season === 'Winter') {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
        for (let i = 0; i < 40; i++) {
          const fx = ((i * 97 + elapsed * (22 + (i % 5) * 6)) % rect.width);
          const fy = ((i * 53 + elapsed * (38 + (i % 7) * 5)) % rect.height);
          ctx.beginPath();
          ctx.arc(fx, fy, (i % 2) + 1.2, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();

      if (pendingSnapshotRef.current) {
        pendingSnapshotRef.current = false;
        try {
          const dataUrl = canvas.toDataURL('image/png');
          callbacksRef.current.onSnapshotReady?.(dataUrl);
        } catch {
          // Ignore export error
        }
      }

      // Render interactive tactical minimap
      const mm = minimapRef.current;
      if (mm && showMinimapRef.current) {
        const mCtx = mm.getContext('2d');
        if (mCtx) {
          const mw = mm.width;
          const mh = mm.height;
          mCtx.fillStyle = '#0f172a';
          mCtx.fillRect(0, 0, mw, mh);

          const minX = PAD;
          const maxX = PAD + (ROWS + COLS) * HALF_W;
          const minY = PAD;
          const maxY = PAD + (ROWS + COLS) * QUARTER_W + HALF_W;
          const spanX = maxX - minX;
          const spanY = maxY - minY;
          const scaleX = mw / spanX;
          const scaleY = mh / spanY;

          for (let r = 0; r < ROWS; r++) {
            for (let c = 0; c < COLS; c++) {
              const t = w.grid[r][c];
              const { ox, oy } = cellToScreenWorld(r, c);
              const mx0 = (ox + 64 - minX) * scaleX;
              const my0 = (oy + 96 - minY) * scaleY;
              mCtx.fillStyle = MINIMAP_TERRAIN_COLORS[t.terrain] || '#65a30d';
              mCtx.fillRect(mx0 - 2.4, my0 - 1.6, 5, 3.2);
              if (t.ownerClanId && w.clans[t.ownerClanId]) {
                mCtx.fillStyle = w.clans[t.ownerClanId].color + '77';
                mCtx.fillRect(mx0 - 2.4, my0 - 1.6, 5, 3.2);
              }
            }
          }

          // Settlements
          for (const s of Object.values(w.settlements)) {
            const clan = w.clans[s.clanId];
            if (!clan || !clan.alive) continue;
            const { ox, oy } = cellToScreenWorld(s.centerR, s.centerC);
            const sx = (ox + 64 - minX) * scaleX;
            const sy = (oy + 96 - minY) * scaleY;
            mCtx.fillStyle = clan.color;
            mCtx.fillRect(sx - 3, sy - 3, 6, 6);
            mCtx.strokeStyle = '#ffffff';
            mCtx.lineWidth = 1;
            mCtx.strokeRect(sx - 3, sy - 3, 6, 6);
          }

          // Armies
          for (const army of w.armies) {
            const { ox, oy } = cellToScreenWorld(army.r, army.c);
            const ax = (ox + 64 - minX) * scaleX;
            const ay = (oy + 96 - minY) * scaleY;
            mCtx.fillStyle = army.state === 'fighting' ? '#ef4444' : '#fbbf24';
            mCtx.beginPath();
            mCtx.arc(ax, ay, army.state === 'fighting' ? 3.5 : 2.5, 0, Math.PI * 2);
            mCtx.fill();
          }

          // Camera Viewport Frame
          const vx1 = ((-cameraRef.current.x) / cameraRef.current.zoom - minX) * scaleX;
          const vy1 = ((-cameraRef.current.y) / cameraRef.current.zoom - minY) * scaleY;
          const vw = (rect.width / cameraRef.current.zoom) * scaleX;
          const vh = (rect.height / cameraRef.current.zoom) * scaleY;
          mCtx.strokeStyle = '#f8fafc';
          mCtx.lineWidth = 1.4;
          mCtx.strokeRect(vx1, vy1, vw, vh);
        }
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      container.removeEventListener('wheel', onWheel);
      container.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      container.removeEventListener('contextmenu', onContextMenu);
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
    };
  }, [ROWS, COLS, ORIGIN_X, ORIGIN_Y, WORLD_CENTER_X, WORLD_CENTER_Y]);

  const handleMinimapPointer = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const mm = minimapRef.current;
    if (!mm) return;
    const rect = mm.getBoundingClientRect();
    const u = (e.clientX - rect.left) / rect.width;
    const v = (e.clientY - rect.top) / rect.height;
    jumpCameraToWorldFrac(u, v);
  };

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full overflow-hidden bg-[#121620] ${
        tool.kind === 'inspect' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
      }`}
    >
      <canvas ref={canvasRef} className="block w-full h-full saturate-[.78]" />

      {/* On-map directional pan + Fit World cluster (bottom-left) */}
      <div
        className="absolute bottom-3 left-3 z-20 flex items-end gap-1.5"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="grid grid-cols-3 gap-0.5 p-1 bg-stone-900/85 backdrop-blur-sm border border-stone-700/80 rounded shadow-lg">
          <div />
          <button
            type="button"
            onClick={() => panByScreenDelta(0, 140)}
            className="w-6 h-6 flex items-center justify-center text-stone-200 hover:bg-stone-700 rounded"
            title="Move North (W / Up)"
          >
            <ChevronUp className="w-3.5 h-3.5" />
          </button>
          <div />
          <button
            type="button"
            onClick={() => panByScreenDelta(140, 0)}
            className="w-6 h-6 flex items-center justify-center text-stone-200 hover:bg-stone-700 rounded"
            title="Move West (A / Left)"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={centerCamera}
            className="w-6 h-6 flex items-center justify-center text-amber-300 hover:bg-stone-700 rounded"
            title="Fit Whole Map"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => panByScreenDelta(-140, 0)}
            className="w-6 h-6 flex items-center justify-center text-stone-200 hover:bg-stone-700 rounded"
            title="Move East (D / Right)"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <div />
          <button
            type="button"
            onClick={() => panByScreenDelta(0, -140)}
            className="w-6 h-6 flex items-center justify-center text-stone-200 hover:bg-stone-700 rounded"
            title="Move South (S / Down)"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </button>
          <div />
        </div>
        <div className="hidden sm:block px-2 py-1 bg-stone-900/80 text-[10px] text-stone-300 rounded border border-stone-700/70 backdrop-blur-sm pointer-events-none">
          Drag map or WASD to move · Scroll to zoom
        </div>
      </div>

      {/* Interactive Tactical Minimap (bottom-right) */}
      <div
        className="absolute bottom-3 right-3 z-20"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {showMinimap ? (
          <div className="bg-stone-950/90 border border-stone-700 rounded shadow-xl overflow-hidden">
            <div className="px-2 py-0.5 bg-stone-900/95 border-b border-stone-800 flex items-center justify-between text-[10px] text-stone-300">
              <span className="font-medium">World Map · Click to move</span>
              <button
                type="button"
                onClick={() => setShowMinimap(false)}
                className="text-stone-400 hover:text-white pl-2"
                title="Hide minimap"
              >
                ×
              </button>
            </div>
            <canvas
              ref={minimapRef}
              width={168}
              height={112}
              className="block cursor-crosshair"
              onMouseDown={(e) => {
                minimapDragRef.current = true;
                handleMinimapPointer(e);
              }}
              onMouseMove={(e) => {
                if (minimapDragRef.current) handleMinimapPointer(e);
              }}
              onMouseUp={() => {
                minimapDragRef.current = false;
              }}
              onMouseLeave={() => {
                minimapDragRef.current = false;
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowMinimap(true)}
            className="px-2.5 py-1.5 bg-stone-900/90 text-stone-100 border border-stone-700 rounded shadow-lg text-xs font-medium inline-flex items-center gap-1.5 hover:bg-stone-800"
          >
            <MapIcon className="w-3.5 h-3.5 text-amber-400" />
            <span>Map</span>
          </button>
        )}
      </div>
    </div>
  );
};
