import { isBridge, isDeepWater, tileMoveCost } from '../sim/pathfinding';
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
  ENTITY_SPRITES,
  TILE_ANIM_URIS,
  TILE_DATA_URIS,
} from '../engine/tileAssets.js';
import { getChromaSpriteFrame, preloadChromaSprites } from '../engine/chromaSprites';
import { BUILDINGS, RESOURCE_INFO, WALL_TIERS, TERRAIN_INFO } from '../sim/constants';
import { getRelation } from '../sim/diplomacy';
import { getClanPeople } from '../sim/people';
import { getBattleForces, getClanUnitType } from '../sim/war';
import {
  ArmyUnitType,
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

interface WorldCanvasProps {
  world: WorldState;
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
    overlay,
    tool,
    selection,
    followPersonId,
  });
  stateRef.current = { world, overlay, tool, selection, followPersonId };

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
  const visualPeopleRef = useRef<Map<string, { r: number; c: number; facing: number }>>(new Map());
  const visualArmiesRef = useRef<Map<string, { r: number; c: number; facing: number }>>(new Map());
  const cameraFlight = useRef<{ x: number; y: number; zoom: number } | null>(null);
  const cameraShakeRef = useRef<{ mag: number; triggeredArmies: Set<string> }>({
    mag: 0,
    triggeredArmies: new Set(),
  });
  const imageCacheRef = useRef<Record<string, HTMLImageElement>>({});
  const animCacheRef = useRef<Record<string, HTMLImageElement[]>>({});
  const entityCacheRef = useRef<
    Record<string, { img: HTMLImageElement; w: number; h: number }>
  >({});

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

  // Preload all 256 pixel-art tiles & animations once
  useEffect(() => {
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
    for (const [ename, sdata] of Object.entries(ENTITY_SPRITES)) {
      if (!entityCacheRef.current[ename]) {
        const im = new Image();
        im.src = sdata[0] as string;
        entityCacheRef.current[ename] = {
          img: im,
          w: sdata[1] as number,
          h: sdata[2] as number,
        };
      }
    }
    preloadChromaSprites();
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
            const px = ORIGIN_X + (vp.c - vp.r) * HALF_W + 64;
            const py = ORIGIN_Y + (vp.r + vp.c) * QUARTER_W + 78;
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
            const px = ORIGIN_X + (vp.c - vp.r) * HALF_W + 64;
            const py = ORIGIN_Y + (vp.r + vp.c) * QUARTER_W + 78;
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
        const tx = ORIGIN_X + (fp.pos.c - fp.pos.r) * HALF_W + 64;
        const ty = ORIGIN_Y + (fp.pos.r + fp.pos.c) * QUARTER_W + 84;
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

      const drawPalisadeEdge = (
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        isGate: boolean,
        clanColor?: string,
        tier: 1 | 2 | 3 = 1,
        breached = false
      ) => {
        const steps = 7;
        const logH = tier === 3 ? 18 : tier === 2 ? 15 : 13;

        if (breached && !isGate) {
          // Splintered breached section in middle
          for (const t of [0.14, 0.86]) {
            const sx = x1 + (x2 - x1) * t;
            const sy = y1 + (y2 - y1) * t;
            ctx.fillStyle = '#141312';
            ctx.fillRect(sx - 2.5, sy - 9, 5, 10);
            ctx.fillStyle = tier >= 2 ? '#64748b' : '#78350f';
            ctx.fillRect(sx - 1.5, sy - 8, 3, 8);
          }
          ctx.fillStyle = 'rgba(239, 68, 68, 0.55)';
          ctx.fillRect((x1 + x2) / 2 - 5, (y1 + y2) / 2 - 4, 10, 4);
          return;
        }

        if (isGate) {
          for (const t of [0.1, 0.24, 0.76, 0.9]) {
            const sx = x1 + (x2 - x1) * t;
            const sy = y1 + (y2 - y1) * t;
            const isTower = t === 0.24 || t === 0.76;
            const h = isTower ? (tier === 3 ? 22 : 17) : 12;
            const wPost = tier >= 2 && isTower ? 7 : 5;
            ctx.fillStyle = '#141312';
            ctx.fillRect(sx - wPost / 2, sy - h, wPost, h + 1);
            ctx.fillStyle = tier >= 2 ? '#94a3b8' : '#92400e';
            ctx.fillRect(sx - wPost / 2 + 1, sy - h + 1, wPost - 2.5, h - 1);
            ctx.fillStyle = tier >= 2 ? '#475569' : '#57280a';
            ctx.fillRect(sx + 0.5, sy - h + 1, 1.5, h - 1);
          }
          if (tier === 3) {
            // Stone gatehouse lintel arch connecting twin towers
            const gx1 = x1 + (x2 - x1) * 0.24;
            const gy1 = y1 + (y2 - y1) * 0.24 - 16;
            const gx2 = x1 + (x2 - x1) * 0.76;
            const gy2 = y1 + (y2 - y1) * 0.76 - 16;
            ctx.strokeStyle = '#141312';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(gx1, gy1);
            ctx.lineTo(gx2, gy2);
            ctx.stroke();
            ctx.strokeStyle = '#cbd5e1';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
          if (clanColor) {
            const gx = x1 + (x2 - x1) * 0.24;
            const gy = y1 + (y2 - y1) * 0.24 - (tier === 3 ? 22 : 17);
            ctx.fillStyle = clanColor;
            ctx.fillRect(gx + 1, gy, 7, 5);
            ctx.strokeStyle = '#141312';
            ctx.lineWidth = 0.8;
            ctx.strokeRect(gx + 1, gy, 7, 5);
          }
          return;
        }

        if (tier >= 2) {
          // Tier 2 / Tier 3 Stone Battlement Wall
          ctx.strokeStyle = '#141312';
          ctx.lineWidth = tier === 3 ? 8 : 6.5;
          ctx.beginPath();
          ctx.moveTo(x1, y1 - 5);
          ctx.lineTo(x2, y2 - 5);
          ctx.stroke();
          ctx.strokeStyle = tier === 3 ? '#94a3b8' : '#64748b';
          ctx.lineWidth = tier === 3 ? 5.5 : 4.2;
          ctx.stroke();
          // Crenellation merlons along wall
          for (let i = 0; i < steps; i++) {
            const t = (i + 0.5) / steps;
            const sx = x1 + (x2 - x1) * t;
            const sy = y1 + (y2 - y1) * t;
            ctx.fillStyle = '#141312';
            ctx.fillRect(sx - 3, sy - logH, 6, 6);
            ctx.fillStyle = '#cbd5e1';
            ctx.fillRect(sx - 2, sy - logH + 1, 2.5, 4);
            ctx.fillStyle = '#64748b';
            ctx.fillRect(sx + 0.5, sy - logH + 1, 1.8, 4);
          }
          return;
        }

        // Tier 1: Continuous sharpened timber stakes
        for (let i = 0; i < steps; i++) {
          const t = (i + 0.5) / steps;
          const sx = x1 + (x2 - x1) * t;
          const sy = y1 + (y2 - y1) * t;
          ctx.fillStyle = '#141312';
          ctx.fillRect(sx - 2.5, sy - logH, 5, logH + 1);
          ctx.fillRect(sx - 1.5, sy - logH - 2, 3, 2);
          ctx.fillStyle = '#b45309';
          ctx.fillRect(sx - 1.6, sy - logH + 1, 1.8, logH - 1);
          ctx.fillStyle = '#78350f';
          ctx.fillRect(sx + 0.2, sy - logH + 1, 1.5, logH - 1);
        }
        ctx.strokeStyle = '#141312';
        ctx.lineWidth = 3.0;
        ctx.beginPath();
        ctx.moveTo(x1, y1 - 6);
        ctx.lineTo(x2, y2 - 6);
        ctx.stroke();
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      };

      // Helper: Draw 16-bit isometric wooden river bridge spanning a river crossing
      const drawRiverBridge = (ox: number, oy: number, r: number, c: number) => {
        const riverVert =
          w.grid[r - 1]?.[c]?.terrain === 'river' || w.grid[r + 1]?.[c]?.terrain === 'river';
        const riverHoriz =
          w.grid[r]?.[c - 1]?.terrain === 'river' || w.grid[r]?.[c + 1]?.terrain === 'river';
        // Cross perpendicular to river flow (default SW-NE span across NW-SE stream)
        const spanC = riverVert && !riverHoriz ? true : !riverHoriz ? true : false;

        ctx.save();
        // Water foam ripples around pilings
        const ripple = Math.sin(elapsed * 3.5 + r + c) * 2;
        ctx.fillStyle = 'rgba(224, 242, 254, 0.72)';
        ctx.fillRect(ox + 48 + ripple, oy + 102, 10, 2);
        ctx.fillRect(ox + 68 - ripple, oy + 90, 10, 2);

        // Bridge endpoints across the 2:1 isometric diamond
        const pStart = spanC ? { x: ox + 32, y: oy + 80 } : { x: ox + 96, y: oy + 80 };
        const pEnd = spanC ? { x: ox + 96, y: oy + 112 } : { x: ox + 32, y: oy + 112 };
        const perpX = spanC ? 13 : -13;
        const perpY = -6.5;

        // Oak pilings into water
        for (const t of [0.2, 0.5, 0.8]) {
          const bx = pStart.x + (pEnd.x - pStart.x) * t;
          const by = pStart.y + (pEnd.y - pStart.y) * t;
          ctx.fillStyle = '#141312';
          ctx.fillRect(bx - perpX * 0.5 - 2, by - perpY * 0.5 - 2, 4, 10);
          ctx.fillRect(bx + perpX * 0.5 - 2, by + perpY * 0.5 - 2, 4, 10);
          ctx.fillStyle = '#78350f';
          ctx.fillRect(bx - perpX * 0.5 - 1, by - perpY * 0.5 - 1, 2, 8);
          ctx.fillRect(bx + perpX * 0.5 - 1, by + perpY * 0.5 - 1, 2, 8);
        }

        // Elevated timber plank deck
        ctx.fillStyle = '#b45309';
        ctx.strokeStyle = '#141312';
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
        ctx.strokeStyle = '#78350f';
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
          ctx.strokeStyle = '#141312';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.moveTo(pStart.x + perpX * side, pStart.y + perpY * side - 12);
          ctx.lineTo(pEnd.x + perpX * side, pEnd.y + perpY * side - 12);
          ctx.stroke();
          ctx.strokeStyle = '#d97706';
          ctx.lineWidth = 1.3;
          ctx.stroke();

          for (const t of [0, 0.5, 1]) {
            const px = pStart.x + (pEnd.x - pStart.x) * t + perpX * side;
            const py = pStart.y + (pEnd.y - pStart.y) * t + perpY * side - 6;
            ctx.fillStyle = '#141312';
            ctx.fillRect(px - 1.5, py - 8, 3, 8);
            ctx.fillStyle = '#92400e';
            ctx.fillRect(px - 0.8, py - 7, 1.6, 6);
          }
        }
        ctx.restore();
      };

      // 1. Painter-sorted isometric tiles (terrain + buildings + palisades + bridges)
      for (let depth = 0; depth <= ROWS + COLS - 2; depth++) {
        for (let r = 0; r < ROWS; r++) {
          const c = depth - r;
          if (c < 0 || c >= COLS) continue;
          const tile = w.grid[r][c];
          const { ox, oy } = cellToScreenWorld(r, c);

          // Draw base terrain tile
          let terrainTid = tile.visualTileId;
          if (w.season === 'Winter' && tile.terrain === 'lake') {
            terrainTid = 'm14_frozen_tarn_lake';
          }
          if (tile.clearingTask && tile.clearingTask.progress >= 65) {
            terrainTid = TERRAIN_INFO.grassland.tileVariants[0];
          }
          let baseImg = imageCacheRef.current[terrainTid];
          const tAnim = animCacheRef.current[terrainTid];
          if (tAnim && tAnim.length > 0) {
            const aIm = tAnim[animFrame % tAnim.length];
            if (aIm && aIm.complete) baseImg = aIm;
          }
          if (baseImg && baseImg.complete) {
            ctx.drawImage(baseImg, ox, oy);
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

          // Seasonal terrain & crop accents (16-bit isometric crispness)
          if (w.season === 'Winter') {
            if (tile.terrain === 'river' || tile.terrain === 'lake') {
              // Frozen river/lake ice shoreline trim & ice floe sheen
              drawDiamond(ox, oy);
              ctx.strokeStyle = 'rgba(224, 242, 254, 0.85)';
              ctx.lineWidth = 2.2;
              ctx.stroke();
              ctx.fillStyle = 'rgba(186, 230, 253, 0.25)';
              ctx.fillRect(ox + 44, oy + 92, 10, 3);
              ctx.fillRect(ox + 68, oy + 98, 12, 3);
            } else {
              drawDiamond(ox, oy);
              ctx.fillStyle = 'rgba(226, 240, 255, 0.26)';
              ctx.fill();
              if (tile.terrain === 'forest' || tile.terrain === 'mountains' || tile.terrain === 'hills') {
                // Crisp snow caps on peaks and pines
                ctx.fillStyle = '#f8fafc';
                ctx.fillRect(ox + 56, oy + 68, 16, 4);
                ctx.fillRect(ox + 42, oy + 82, 10, 3);
                ctx.fillRect(ox + 76, oy + 80, 10, 3);
              }
            }
          } else if (w.season === 'Autumn') {
            if (tile.terrain === 'forest') {
              drawDiamond(ox, oy);
              ctx.fillStyle = 'rgba(217, 119, 6, 0.2)';
              ctx.fill();
              ctx.fillStyle = '#ea580c';
              ctx.fillRect(ox + 48, oy + 76, 6, 4);
              ctx.fillStyle = '#f59e0b';
              ctx.fillRect(ox + 72, oy + 82, 6, 4);
            }
            // Small isometric harvest cart beside completed farms
            if (tile.building?.type === 'farm' && tile.building.stage === 'complete') {
              const cx = ox + 86;
              const cy = oy + 94;
              ctx.fillStyle = '#141312';
              ctx.fillRect(cx - 8, cy - 5, 16, 8);
              ctx.fillStyle = '#92400e';
              ctx.fillRect(cx - 7, cy - 4, 14, 5);
              ctx.fillStyle = '#f59e0b';
              ctx.fillRect(cx - 6, cy - 7, 12, 4);
              ctx.fillStyle = '#facc15';
              ctx.fillRect(cx - 5, cy - 7, 7, 2);
              ctx.fillStyle = '#451a03';
              ctx.fillRect(cx - 6, cy + 1, 3, 3);
              ctx.fillRect(cx + 3, cy + 1, 3, 3);
            }
          } else if (w.season === 'Spring') {
            if (tile.terrain === 'grassland' || tile.terrain === 'forest') {
              drawDiamond(ox, oy);
              ctx.fillStyle = 'rgba(134, 239, 172, 0.1)';
              ctx.fill();
              if (tile.terrain === 'forest') {
                // Spring blossom pixel clusters
                ctx.fillStyle = '#fbcfe8';
                ctx.fillRect(ox + 46, oy + 78, 4, 3);
                ctx.fillRect(ox + 74, oy + 74, 4, 3);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(ox + 60, oy + 84, 3, 3);
              }
            }
            if (tile.building?.type === 'farm' && tile.building.stage === 'complete') {
              // Fresh bright-green crop shoots
              ctx.fillStyle = '#4ade80';
              for (let g = 0; g < 4; g++) {
                ctx.fillRect(ox + 46 + g * 9, oy + 92 + (g % 2) * 4, 3, 3);
              }
            }
          }

          // Territory overlay or subtle border
          if (tile.ownerClanId && (ov === 'territory' || ov === 'none')) {
            const owner = w.clans[tile.ownerClanId];
            if (owner) {
              drawDiamond(ox, oy);
              ctx.fillStyle = owner.color + (ov === 'territory' ? '44' : '1a');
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
              ctx.lineWidth = ov === 'territory' ? 2.6 : 1.6;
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

            if (b.stage === 'foundation') {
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
              if (bImg && bImg.complete && !isRiverBridge && b.type !== 'wall' && !b.breached) {
                ctx.drawImage(bImg, ox, oy);
              }
              // Wall tier upgrades & breach marker on wall tiles
              if (b.type === 'wall' && !b.breached) {
                const wTier = b.wallTier || 1;
                if (wTier === 2) {
                  // Stone Wall crenellations
                  ctx.fillStyle = '#141312';
                  ctx.fillRect(ox + 44, oy + 62, 40, 14);
                  ctx.fillStyle = '#94a3b8';
                  ctx.fillRect(ox + 45, oy + 63, 38, 12);
                  ctx.fillStyle = '#cbd5e1';
                  for (let m = 0; m < 4; m++) {
                    ctx.fillRect(ox + 46 + m * 10, oy + 58, 6, 5);
                  }
                } else if (wTier === 3) {
                  // Reinforced wall towers and solid center
                  ctx.fillStyle = '#141312';
                  ctx.fillRect(ox + 40, oy + 48, 14, 30);
                  ctx.fillRect(ox + 74, oy + 48, 14, 30);
                  ctx.fillRect(ox + 52, oy + 56, 24, 18);
                  ctx.fillStyle = '#94a3b8';
                  ctx.fillRect(ox + 41, oy + 49, 12, 28);
                  ctx.fillRect(ox + 75, oy + 49, 12, 28);
                  ctx.fillStyle = '#64748b';
                  ctx.fillRect(ox + 54, oy + 57, 20, 16);
                  ctx.fillStyle = '#475569';
                  ctx.fillRect(ox + 59, oy + 63, 10, 11);
                }
                if (b.breached) {
                  ctx.fillStyle = 'rgba(220, 38, 38, 0.72)';
                  ctx.fillRect(ox + 56, oy + 68, 16, 12);
                  ctx.strokeStyle = '#fef2f2';
                  ctx.lineWidth = 1.8;
                  ctx.beginPath();
                  ctx.moveTo(ox + 58, oy + 70);
                  ctx.lineTo(ox + 70, oy + 78);
                  ctx.moveTo(ox + 70, oy + 70);
                  ctx.lineTo(ox + 58, oy + 78);
                  ctx.stroke();
                }
              }
              if (
                bClan &&
                (b.type === 'longhouse' ||
                  b.type === 'watchtower' ||
                  b.type === 'barracks' ||
                  b.type === 'market' ||
                  b.type === 'temple' ||
                  b.type === 'smithy' ||
                  b.type === 'wall')
              ) {
                const bx = ox + 78;
                const by = oy + (b.type === 'wall' && (b.wallTier || 1) === 3 ? 44 : 52);
                const flutter = Math.sin(elapsed * 4 + r + c) * 1.5;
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

          if (tile.building?.stage === 'complete' && ['wall', 'gatehouse'].includes(tile.building.type)) {
            const b = tile.building;
            drawPalisadeEdge(ox + 128, oy + 96, ox, oy + 96, b.type === 'gatehouse',
              w.clans[b.clanId]?.color, b.wallTier ?? 1, !!b.breached);
          }

          if (tile.building?.breached) {
            const stone = (tile.building.wallTier ?? 1) > 1;
            ctx.fillStyle = stone ? '#94a3b8' : '#92400e';
            for (let k = 0; k < 7; k++) {
              ctx.fillRect(ox + 40 + k * 7, oy + 95 + (k % 3) * 5, 6, 4);
            }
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
      }

      // Helper: shade hex color for 2-tone top-left cel shading
      const shadeHex = (hex: string, amt: number) => {
        const clean = hex.replace('#', '');
        const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
        if (Number.isNaN(num)) return hex;
        const r = Math.max(0, Math.min(255, ((num >> 16) & 255) + amt));
        const g = Math.max(0, Math.min(255, ((num >> 8) & 255) + amt));
        const b = Math.max(0, Math.min(255, (num & 255) + amt));
        return `rgb(${r},${g},${b})`;
      };

      // Helper: Draw 16-bit isometric pixel-art villager or military unit
      // Clean #141312 dark ink outlines, 2-tone cel shading lit from top-left, soft ground shadow ellipse
      const drawStylizedPerson = (
        px: number,
        py: number,
        opts: {
          clanColor: string;
          job: string;
          gender: 'F' | 'M';
          weaponTier: number;
          unitType?: ArmyUnitType;
          isChild?: boolean;
          isNotable?: boolean;
          inspired?: boolean;
          moving?: boolean;
          attacking?: boolean;
          phase: number;
          facing?: number;
        }
      ) => {
        const sc = opts.isChild ? 0.74 : 1.0;
        const dir = opts.facing ?? 1;
        const stride = opts.moving ? Math.sin(opts.phase * 10) * 2.4 : 0;
        const bob = opts.moving ? Math.abs(Math.sin(opts.phase * 10)) * 1.4 : Math.sin(opts.phase * 2.2) * 0.35;
        const workSwing = Math.sin(opts.phase * 8);
        const unitType: ArmyUnitType | undefined =
          opts.unitType || (opts.job === 'warrior' ? 'Spear Levy' : undefined);
        const isMounted = unitType === 'Mounted Riders';

        // Try crisp chroma-keyed sprite sheet first for matching villagers/units
        const chromaFrame = getChromaSpriteFrame({
          job: opts.job,
          unitType,
          moving: opts.moving,
          attacking: opts.attacking,
          animTime: opts.phase,
          isChild: opts.isChild,
        });
        if (chromaFrame) {
          const aspect = chromaFrame.sw / chromaFrame.sh;
          const drawH = chromaFrame.drawH;
          const drawW = Math.max(12, Math.round(drawH * aspect));
          ctx.save();
          ctx.translate(px, py);
          // Ground shadow ellipse + clan color ring
          ctx.fillStyle = 'rgba(20, 19, 18, 0.38)';
          ctx.beginPath();
          ctx.ellipse(0, 4, isMounted ? 9 : 6, isMounted ? 3.2 : 2.4, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = opts.clanColor;
          ctx.lineWidth = 1.5;
          ctx.stroke();

          ctx.scale(dir, 1);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(
            chromaFrame.source,
            chromaFrame.sx,
            chromaFrame.sy,
            chromaFrame.sw,
            chromaFrame.sh,
            -drawW / 2,
            -drawH + 3 + (opts.moving ? -bob * 0.5 : 0),
            drawW,
            drawH
          );
          if (opts.inspired) {
            for (let m = 0; m < 2; m++) {
              const mp = (elapsed * 0.9 + opts.phase + m * 0.5) % 1;
              ctx.fillStyle = `rgba(251, 191, 36, ${(1 - mp) * 0.9})`;
              ctx.fillRect(Math.sin(mp * 6 + m) * 4, -drawH - mp * 8, 2.2, 2.2);
            }
          }
          ctx.restore();
          return;
        }

        const tunicLit = shadeHex(opts.clanColor, 22);
        const tunicShd = shadeHex(opts.clanColor, -34);

        ctx.save();
        ctx.translate(px, py);
        ctx.scale(sc, sc);

        // Soft dark ground shadow ellipse under every person and rider
        ctx.fillStyle = 'rgba(20, 19, 18, 0.36)';
        ctx.beginPath();
        ctx.ellipse(0, 4, isMounted ? 8.5 : 5.5, isMounted ? 3.0 : 2.3, 0, 0, Math.PI * 2);
        ctx.fill();

        // Flip sprite horizontally according to horizontal screen velocity
        ctx.scale(dir, 1);

        // Mounted Rider's cel-shaded warhorse
        if (isMounted) {
          // Horse outline
          ctx.fillStyle = '#141312';
          ctx.fillRect(-8, -8 - bob * 0.4, 15, 8);
          ctx.fillRect(3, -14 - bob * 0.4, 6, 7);
          // Horse 2-tone body (top-left lit)
          ctx.fillStyle = '#9a3412';
          ctx.fillRect(-7, -7 - bob * 0.4, 13, 4);
          ctx.fillStyle = '#6b230c';
          ctx.fillRect(-7, -3 - bob * 0.4, 13, 2);
          // Horse head & dark mane
          ctx.fillStyle = '#9a3412';
          ctx.fillRect(4, -13 - bob * 0.4, 4, 5);
          ctx.fillStyle = '#292524';
          ctx.fillRect(2, -13 - bob * 0.4, 2, 6);
          // Animated legs
          ctx.fillStyle = '#141312';
          ctx.fillRect(-6, -1, 2.4, 5 + stride * 0.45);
          ctx.fillRect(3, -1, 2.4, 5 - stride * 0.45);
          ctx.translate(0, -6.5);
        }

        // Legs & boots with dark outline
        ctx.fillStyle = '#141312';
        ctx.fillRect(-3.6 - stride * 0.45, -2.5 - bob * 0.3, 3.0, 6.2);
        ctx.fillRect(0.6 + stride * 0.45, -2.5 - bob * 0.3, 3.0, 6.2);
        ctx.fillStyle = '#475569';
        ctx.fillRect(-3.1 - stride * 0.45, -2 - bob * 0.3, 2.0, 3.5);
        ctx.fillRect(1.1 + stride * 0.45, -2 - bob * 0.3, 2.0, 3.5);
        ctx.fillStyle = '#78350f';
        ctx.fillRect(-3.1 - stride * 0.45, 1.4, 2.2, 2.0);
        ctx.fillRect(1.1 + stride * 0.45, 1.4, 2.2, 2.0);

        // Role backpacks / quiver / timber bundles (behind torso)
        if (opts.job === 'trader') {
          ctx.fillStyle = '#141312';
          ctx.fillRect(-6.8, -11.5 - bob, 4.4, 6.8);
          ctx.fillStyle = '#92400e';
          ctx.fillRect(-6.0, -10.8 - bob, 3.0, 5.4);
          ctx.fillStyle = '#facc15';
          ctx.fillRect(-5.6, -7.2 - bob, 2.2, 2.0);
        } else if (opts.job === 'woodcutter') {
          // Timber log bundle on back
          ctx.fillStyle = '#141312';
          ctx.fillRect(-6.5, -10.5 - bob, 3.8, 5.5);
          ctx.fillStyle = '#b45309';
          ctx.fillRect(-5.8, -9.8 - bob, 2.4, 4.2);
        } else if (unitType === 'Archers') {
          // Feathered quiver
          ctx.fillStyle = '#141312';
          ctx.fillRect(-5.8, -12 - bob, 3.2, 6);
          ctx.fillStyle = '#78350f';
          ctx.fillRect(-5.2, -11.2 - bob, 2, 4.6);
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(-5.5, -13.2 - bob, 2.2, 1.6);
        }

        // Torso silhouette with #141312 ink outline & 2-tone top-left cel shading
        const isPlate = unitType === 'Armoured Warriors' || (opts.job === 'warrior' && opts.weaponTier >= 2);
        const bodyLit = isPlate ? '#e2e8f0' : opts.job === 'priest' ? '#f8fafc' : tunicLit;
        const bodyShd = isPlate ? '#64748b' : opts.job === 'priest' ? '#cbd5e1' : tunicShd;
        const halfTorso = opts.gender === 'F' && !unitType ? 4.3 : 3.9;

        ctx.fillStyle = '#141312';
        ctx.fillRect(-halfTorso - 0.9, -11.4 - bob, halfTorso * 2 + 1.8, 10.2);
        // Left-lit face
        ctx.fillStyle = bodyLit;
        ctx.fillRect(-halfTorso, -10.6 - bob, halfTorso + 0.6, 8.6);
        // Right-shaded face
        ctx.fillStyle = bodyShd;
        ctx.fillRect(0.6, -10.6 - bob, halfTorso - 0.6, 8.6);

        // Role torso accents (aprons, fur mantles, sashes, satchel)
        if (opts.job === 'builder') {
          ctx.fillStyle = '#b45309';
          ctx.fillRect(-2.4, -9.2 - bob, 4.8, 6.8);
          ctx.fillStyle = '#d97706';
          ctx.fillRect(-2.4, -9.2 - bob, 2.4, 6.8);
        } else if (opts.job === 'smith') {
          ctx.fillStyle = '#451a03';
          ctx.fillRect(-2.8, -9.6 - bob, 5.6, 7.6);
          ctx.fillStyle = '#78350f';
          ctx.fillRect(-2.8, -9.6 - bob, 2.6, 7.6);
        } else if (opts.job === 'healer') {
          // Herb satchel & green cross emblem
          ctx.fillStyle = '#ecfdf5';
          ctx.fillRect(-2.6, -9.8 - bob, 5.2, 7.2);
          ctx.fillStyle = '#16a34a';
          ctx.fillRect(-0.8, -8.2 - bob, 1.6, 3.6);
          ctx.fillRect(-1.8, -7.2 - bob, 3.6, 1.6);
        } else if (opts.job === 'chief') {
          // Fur mantle across shoulders
          ctx.fillStyle = '#f5f5f4';
          ctx.fillRect(-4.6, -11.4 - bob, 9.2, 2.6);
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(-3.4, -5.6 - bob, 6.8, 1.5);
        } else if (unitType === 'Axe Raiders') {
          // Fur shoulder trim
          ctx.fillStyle = '#d6d3d1';
          ctx.fillRect(-4.4, -11.2 - bob, 8.8, 2.3);
        } else if (opts.job === 'crafter') {
          ctx.fillStyle = '#fef3c7';
          ctx.fillRect(-2.6, -8.4 - bob, 5.2, 5.6);
        }

        // Off-hand Shield (Spear Levy round shield, Armoured Warrior kite shield)
        if (unitType === 'Spear Levy' || unitType === 'Armoured Warriors' || (opts.job === 'warrior' && opts.weaponTier >= 1)) {
          const isKite = unitType === 'Armoured Warriors';
          ctx.fillStyle = '#141312';
          ctx.fillRect(-6.8, -10.5 - bob, 4.4, isKite ? 7.8 : 6.0);
          ctx.fillStyle = isKite ? '#e2e8f0' : '#d97706';
          ctx.fillRect(-6.2, -9.8 - bob, 3.2, isKite ? 6.4 : 4.6);
          ctx.fillStyle = opts.clanColor;
          ctx.fillRect(-5.6, -8.2 - bob, 2.0, 2.6);
        }

        // Head with crisp #141312 outline & 2-tone top-left skin lighting
        ctx.fillStyle = '#141312';
        ctx.fillRect(-3.6, -17.4 - bob, 7.2, 6.4);
        ctx.fillStyle = '#fde0c2';
        ctx.fillRect(-2.8, -16.6 - bob, 3.0, 4.8);
        ctx.fillStyle = '#e8ba93';
        ctx.fillRect(0.2, -16.6 - bob, 2.6, 4.8);

        // Role headwear / hair / helmets
        if (opts.job === 'farmer') {
          // Straw hat with #141312 outline & top-left cel highlight
          ctx.fillStyle = '#141312';
          ctx.fillRect(-6.0, -17.6 - bob, 12.0, 2.8);
          ctx.fillRect(-3.4, -20.2 - bob, 6.8, 3.0);
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(-5.2, -17.0 - bob, 6.0, 1.5);
          ctx.fillRect(-2.6, -19.4 - bob, 3.2, 2.4);
          ctx.fillStyle = '#ca8a04';
          ctx.fillRect(0.6, -17.0 - bob, 4.6, 1.5);
          ctx.fillRect(0.6, -19.4 - bob, 2.0, 2.4);
        } else if (opts.job === 'miner') {
          ctx.fillStyle = '#141312';
          ctx.fillRect(-4.0, -18.8 - bob, 8.0, 3.0);
          ctx.fillStyle = '#64748b';
          ctx.fillRect(-3.2, -18.0 - bob, 6.4, 2.0);
          ctx.fillStyle = '#fde047';
          ctx.fillRect(1.8, -18.2 - bob, 2.0, 2.0);
        } else if (opts.job === 'chief') {
          ctx.fillStyle = '#141312';
          ctx.fillRect(-3.6, -19.6 - bob, 7.2, 2.8);
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(-2.8, -18.8 - bob, 5.6, 1.8);
          ctx.fillRect(-2.8, -20.2 - bob, 1.4, 1.6);
          ctx.fillRect(-0.5, -20.5 - bob, 1.4, 1.9);
          ctx.fillRect(1.6, -20.2 - bob, 1.4, 1.6);
        } else if (opts.job === 'priest' || opts.job === 'healer' || unitType === 'Archers') {
          // Hooded cowl
          const hoodLit = unitType === 'Archers' ? tunicLit : opts.job === 'healer' ? '#a7f3d0' : '#f8fafc';
          const hoodShd = unitType === 'Archers' ? tunicShd : opts.job === 'healer' ? '#34d399' : '#cbd5e1';
          ctx.fillStyle = '#141312';
          ctx.fillRect(-4.2, -18.8 - bob, 8.4, 3.8);
          ctx.fillStyle = hoodLit;
          ctx.fillRect(-3.4, -18.0 - bob, 3.8, 2.6);
          ctx.fillStyle = hoodShd;
          ctx.fillRect(0.4, -18.0 - bob, 3.0, 2.6);
        } else if (unitType) {
          // Military helmet
          const helmLit = isPlate ? '#f8fafc' : '#94a3b8';
          const helmShd = isPlate ? '#64748b' : '#475569';
          ctx.fillStyle = '#141312';
          ctx.fillRect(-4.0, -18.8 - bob, 8.0, 3.4);
          ctx.fillStyle = helmLit;
          ctx.fillRect(-3.2, -18.0 - bob, 3.6, 2.2);
          ctx.fillStyle = helmShd;
          ctx.fillRect(0.4, -18.0 - bob, 2.8, 2.2);
          if (unitType === 'Armoured Warriors' || unitType === 'Mounted Riders') {
            ctx.fillStyle = opts.clanColor;
            ctx.fillRect(-1.2, -21.2 - bob, 2.6, 2.8);
          } else if (unitType === 'Axe Raiders') {
            // Horned accents
            ctx.fillStyle = '#fef3c7';
            ctx.fillRect(-5.0, -19.6 - bob, 1.4, 2.4);
            ctx.fillRect(3.6, -19.6 - bob, 1.4, 2.4);
          }
        } else {
          ctx.fillStyle = '#141312';
          ctx.fillRect(-3.6, -18.0 - bob, 7.2, 2.2);
          ctx.fillStyle = opts.job === 'elder' ? '#e2e8f0' : '#57280a';
          ctx.fillRect(-2.8, -17.4 - bob, 5.6, 1.6);
        }

        // Front arm + animated role tool / military weapon
        const armSwing = opts.inspired
          ? -1.2 + workSwing * 0.25
          : opts.moving
            ? 0.3 + stride * 0.15
            : -0.25 + workSwing * 0.55;
        const hx = 4.2 + Math.cos(armSwing) * 2.8;
        const hy = -8.6 - bob + Math.sin(armSwing) * 3.0;

        ctx.fillStyle = '#141312';
        ctx.fillRect(2.6, -10.2 - bob, hx - 1.4, 2.8);
        ctx.fillStyle = '#fde0c2';
        ctx.fillRect(3.0, -9.6 - bob, hx - 2.0, 1.8);

        if (unitType === 'Archers') {
          // Curved wooden longbow
          ctx.strokeStyle = '#141312';
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.arc(hx + 1, hy - 1, 6.2, -Math.PI * 0.42, Math.PI * 0.42);
          ctx.stroke();
          ctx.strokeStyle = '#b45309';
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.strokeStyle = '#e2e8f0';
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(hx + 2.5, hy - 7);
          ctx.lineTo(hx + 2.5, hy + 5);
          ctx.stroke();
        } else if (unitType === 'Mounted Riders') {
          // Tall lance with clan pennant
          ctx.fillStyle = '#141312';
          ctx.fillRect(hx - 0.5, hy - 16, 2.4, 19);
          ctx.fillStyle = '#92400e';
          ctx.fillRect(hx, hy - 14, 1.4, 16);
          ctx.fillStyle = '#e2e8f0';
          ctx.fillRect(hx - 0.4, hy - 18, 2.2, 3.5);
          ctx.fillStyle = opts.clanColor;
          ctx.fillRect(hx + 1.5, hy - 15, 4.5, 2.6);
        } else if (unitType === 'Axe Raiders') {
          // Twin bearded battle-axes
          ctx.fillStyle = '#141312';
          ctx.fillRect(hx, hy - 8, 2.2, 10);
          ctx.fillStyle = '#cbd5e1';
          ctx.fillRect(hx + 1, hy - 9, 4.0, 4.2);
          ctx.fillRect(-7.2, -11 - bob, 3.2, 3.6);
        } else if (unitType === 'Armoured Warriors') {
          // Gleaming broadsword raised
          ctx.fillStyle = '#141312';
          ctx.fillRect(hx - 0.5, hy - 12, 2.8, 12);
          ctx.fillStyle = '#f8fafc';
          ctx.fillRect(hx + 0.2, hy - 11, 1.4, 9.5);
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(hx - 1.5, hy - 2.2, 4.6, 1.6);
        } else if (unitType === 'Spear Levy') {
          // Tall spear
          ctx.fillStyle = '#141312';
          ctx.fillRect(hx - 0.4, hy - 14, 2.2, 18);
          ctx.fillStyle = '#92400e';
          ctx.fillRect(hx + 0.1, hy - 12, 1.2, 15);
          ctx.fillStyle = '#e2e8f0';
          ctx.fillRect(hx - 0.3, hy - 16, 2.0, 3.4);
        } else if (opts.job === 'farmer') {
          // Pitchfork / wheat sheaf
          ctx.fillStyle = '#92400e';
          ctx.fillRect(hx, hy - 8, 1.6, 11);
          ctx.fillStyle = '#cbd5e1';
          ctx.fillRect(hx - 1.4, hy - 11, 4.4, 1.6);
          ctx.fillRect(hx - 1.4, hy - 13, 1.2, 2.4);
          ctx.fillRect(hx + 1.8, hy - 13, 1.2, 2.4);
        } else if (opts.job === 'woodcutter' || opts.job === 'miner') {
          ctx.fillStyle = '#78350f';
          ctx.fillRect(hx, hy - 7, 1.8, 9);
          ctx.fillStyle = '#e2e8f0';
          ctx.fillRect(hx + 1, hy - 8.5, 3.8, 3.0);
        } else if (opts.job === 'builder' || opts.job === 'smith') {
          ctx.fillStyle = '#78350f';
          ctx.fillRect(hx, hy - 6, 1.8, 8);
          ctx.fillStyle = opts.job === 'smith' ? '#fb923c' : '#94a3b8';
          ctx.fillRect(hx - 1, hy - 8, 4.4, 2.6);
        } else if (opts.job === 'priest') {
          // Sun-staff
          ctx.fillStyle = '#d97706';
          ctx.fillRect(hx, hy - 12, 1.8, 16);
          ctx.fillStyle = '#fde047';
          ctx.fillRect(hx - 1.4, hy - 15, 4.6, 3.6);
        } else if (opts.job === 'healer') {
          // Green herb sprig
          ctx.fillStyle = '#16a34a';
          ctx.fillRect(hx, hy - 5, 3.2, 4.2);
          ctx.fillStyle = '#86efac';
          ctx.fillRect(hx + 0.6, hy - 6.2, 2.0, 2.0);
        } else if (opts.job === 'crafter') {
          // Clay amphora vessel
          ctx.fillStyle = '#141312';
          ctx.fillRect(hx - 0.6, hy - 4, 4.2, 5.0);
          ctx.fillStyle = '#d97706';
          ctx.fillRect(hx, hy - 3.2, 3.0, 3.6);
        } else if (opts.job === 'chief') {
          // Gilded scepter
          ctx.fillStyle = '#fbbf24';
          ctx.fillRect(hx, hy - 11, 2.0, 14);
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(hx - 1, hy - 13, 4.0, 2.8);
        } else if (opts.job === 'elder') {
          // Oak walking cane
          ctx.fillStyle = '#78350f';
          ctx.fillRect(hx + 0.5, hy - 6, 1.8, 12);
          ctx.fillRect(hx - 0.8, hy - 7, 3.0, 1.8);
        } else if (opts.job === 'trader') {
          // Walking staff
          ctx.fillStyle = '#92400e';
          ctx.fillRect(hx, hy - 10, 1.6, 14);
        }

        // Inspired floating golden motes
        if (opts.inspired) {
          for (let m = 0; m < 2; m++) {
            const mp = (elapsed * 0.9 + opts.phase + m * 0.5) % 1;
            ctx.fillStyle = `rgba(251, 191, 36, ${(1 - mp) * 0.9})`;
            ctx.fillRect(Math.sin(mp * 6 + m) * 4, -20 - mp * 12, 2.2, 2.2);
          }
        }

        ctx.restore();
      };

      // 2. Chimney smoke, forge ember sparks, builder hammer sparks, and raided town smoke
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const tile = w.grid[r][c];
          const b = tile.building;
          if (!b) continue;
          const { ox, oy } = cellToScreenWorld(r, c);
          const settle = tile.settlementId ? w.settlements[tile.settlementId] : null;

          if (settle && settle.lastUnderAttackDays > 0) {
            // Raided settlement dark smoke & crimson ember sparks
            for (let k = 0; k < 3; k++) {
              const sp = (elapsed * 0.9 + k * 0.33 + r * 0.2) % 1;
              ctx.fillStyle = `rgba(41, 37, 36, ${(1 - sp) * 0.65})`;
              ctx.beginPath();
              ctx.arc(ox + 62 + Math.sin(sp * 5 + k) * 6, oy + 52 - sp * 28, 3 + sp * 4, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = `rgba(239, 68, 68, ${(1 - sp) * 0.9})`;
              ctx.fillRect(ox + 58 + k * 5, oy + 62 - sp * 20, 2, 2);
            }
          }

          if (b.stage !== 'complete') {
            for (let s = 0; s < 3; s++) {
              const sp = (elapsed * 2.1 + r * 0.4 + s * 0.33) % 1;
              const sx = ox + 64 + Math.cos(sp * 6.28 + s * 2) * (6 + sp * 10);
              const sy = oy + 82 - Math.sin(sp * Math.PI) * 14;
              ctx.fillStyle = `rgba(251, 191, 36, ${(1 - sp) * 0.85})`;
              ctx.fillRect(sx, sy, 2, 2);
            }
            continue;
          }

          if (b.type === 'smithy') {
            const glowAlpha = 0.24 + Math.sin(elapsed * 8 + r) * 0.08;
            ctx.fillStyle = `rgba(249, 115, 22, ${glowAlpha})`;
            ctx.beginPath();
            ctx.arc(ox + 62, oy + 76, 12, 0, Math.PI * 2);
            ctx.fill();
            for (let sp = 0; sp < 3; sp++) {
              const p = (elapsed * 1.4 + sp * 0.33 + c * 0.2) % 1;
              ctx.fillStyle = `rgba(253, 186, 116, ${1 - p})`;
              ctx.fillRect(ox + 60 + Math.sin(p * 8 + sp) * 5, oy + 74 - p * 18, 1.8, 1.8);
            }
          }

          if (b.type === 'house' || b.type === 'smithy' || b.type === 'tavern' || b.type === 'longhouse') {
            const cx = ox + 68;
            const cy = oy + 20;
            for (let p = 0; p < 2; p++) {
              const prog = (elapsed * 0.55 + (r * 3 + c * 5) * 0.2 + p * 0.5) % 1;
              const px = cx + Math.sin(prog * 6.28) * 3 - prog * 3;
              const py = cy - prog * 18;
              ctx.fillStyle = `rgba(240, 235, 230, ${(1 - prog) * 0.35})`;
              ctx.beginPath();
              ctx.arc(px, py, 1.4 + prog * 2.5, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        }
      }

      // 3. 16-bit pixel-art villagers walking smoothly across 2D isometric grid
      const livingPeople = Object.values(w.people).filter((p) => p.alive);
      livingPeople.sort((a, b) => (a.pos.r + a.pos.c) - (b.pos.r + b.pos.c));

      for (const person of livingPeople) {
        const inArmy = w.armies.some((a) => a.warriorIds.includes(person.id));
        if (inArmy) continue;

        const clan = w.clans[person.clanId];
        if (!clan) continue;

        let vp = visualPeopleRef.current.get(person.id);
        if (!vp) {
          vp = { r: person.pos.r, c: person.pos.c, facing: 1 };
          visualPeopleRef.current.set(person.id, vp);
        } else {
          const screenDx = (person.pos.c - person.pos.r) - (vp.c - vp.r);
          if (Math.abs(screenDx) > 0.004) {
            vp.facing = screenDx >= 0 ? 1 : -1;
          }
          const r = person.pos.r - vp.r, c = person.pos.c - vp.c;
          if (Math.abs(r) + Math.abs(c) > 1.02 || (Math.abs(r) > 0.01 && Math.abs(c) > 0.01)) {
            vp.r = person.pos.r;
            vp.c = person.pos.c;
          } else {
            vp.r += r * 0.18;
            vp.c += c * 0.18;
          }
        }

        if (!isVisible(vp.r, vp.c)) continue;
        const distMoving = Math.hypot(person.pos.r - vp.r, person.pos.c - vp.c) > 0.035;
        const px = ORIGIN_X + (vp.c - vp.r) * HALF_W + 64;
        const py = ORIGIN_Y + (vp.r + vp.c) * QUARTER_W + 86;

        const travelTile = w.grid[Math.round(vp.r)]?.[Math.round(vp.c)];
        if (travelTile && isDeepWater(travelTile)) {
          ctx.fillStyle = '#78350f';
          ctx.beginPath();
          ctx.ellipse(px, py + 3, 8, 3, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        drawStylizedPerson(px, py, {
          clanColor: clan.color,
          job: person.job,
          gender: person.gender,
          weaponTier: clan.weaponTier || 0,
          unitType: person.job === 'warrior' ? getClanUnitType(w, clan) : undefined,
          isChild: person.age < 16,
          isNotable: person.isNotable,
          inspired: clan.moraleBonusDays > 0,
          moving: distMoving,
          phase: elapsed + (person.birthYear + px * 0.01),
          facing: vp.facing,
        });

        if (person.id === followId || (sel?.kind === 'person' && sel.personId === person.id)) {
          ctx.strokeStyle = '#fbbf24';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(px, py - 8, 12, 0, Math.PI * 2);
          ctx.stroke();
        } else if (person.isNotable) {
          ctx.fillStyle = '#fbbf24';
          ctx.beginPath();
          ctx.arc(px, py - 21, 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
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
      for (const army of w.armies) {
        const clan = w.clans[army.clanId];
        if (!clan) continue;
        const defClan = w.clans[army.targetClanId];

        let va = visualArmiesRef.current.get(army.id);
        if (!va) {
          va = { r: army.r, c: army.c, facing: army.targetC - army.targetR >= army.c - army.r ? 1 : -1 };
          visualArmiesRef.current.set(army.id, va);
        } else {
          const screenDx = (army.c - army.r) - (va.c - va.r);
          if (Math.abs(screenDx) > 0.004) {
            va.facing = screenDx >= 0 ? 1 : -1;
          }
          const r = army.r - va.r, c = army.c - va.c;
          if (Math.abs(r) + Math.abs(c) > 1.02 || (Math.abs(r) > 0.01 && Math.abs(c) > 0.01)) {
            va.r = army.r;
            va.c = army.c;
          } else {
            va.r += r * 0.22;
            va.c += c * 0.22;
          }
        }

        if (!isVisible(va.r, va.c)) continue;
        const ax = ORIGIN_X + (va.c - va.r) * HALF_W + 64;
        const ay = ORIGIN_Y + (va.r + va.c) * QUARTER_W + 76;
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

              // Crisp white pixel arrow trail
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
              ctx.lineWidth = 1.8;
              ctx.beginPath();
              ctx.moveTo(prevX, prevY);
              ctx.lineTo(curX, curY);
              ctx.stroke();

              ctx.fillStyle = '#141312';
              ctx.fillRect(curX - 1.5, curY - 1.5, 3, 3);
              if (prog > 0.92) {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(ax - 3, ay - 5, 5, 5);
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
          color: string, gear: number, side: number) => {
          ids.forEach((id, k) => {
            const person = w.people[id];
            if (!person?.alive) return;
            const row = k % 5 - Math.min(4, ids.length - 1) / 2;
            const rank = Math.floor(k / 5);
            const flank = unit === 'Mounted Riders' && Math.abs(row) >= 1;
            const sx = x + side * rank * 7;
            const sy = y + row * (flank ? 9 : 6);
            drawStylizedPerson(sx, sy, {
              clanColor: color, job: 'warrior', gender: person.gender, weaponTier: gear, unitType: unit,
              moving: !isFighting || phase === 'clash', attacking: isFighting && phase === 'clash',
              inspired: isFighting && phase === 'rally', phase: elapsed * 1.4 + k * 0.47,
              facing: isFighting ? -side : va.facing,
            });
          });
        };
        drawFormation(army.warriorIds, ax + attOffsetX, ay + 10, army.unitType, clan.color, clan.weaponTier || 0, -1);

        if (army.breachTile && w.totalDays - army.breachTile.day <= 1) {
          const point = cellToScreenWorld(army.breachTile.r, army.breachTile.c);
          for (let chip = 0; chip < 5; chip++) {
            const t = (elapsed * 1.2 + chip * 0.15) % 1;
            ctx.fillStyle = chip % 2 ? '#94a3b8' : '#92400e';
            ctx.fillRect(point.ox + 64 + (chip - 2) * 12 * t,
              point.oy + 90 - Math.sin(t * Math.PI) * 20, 4, 3);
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

        // Banner pole & count badge
        ctx.strokeStyle = '#141312';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(ax + attOffsetX, ay + 2);
        ctx.lineTo(ax + attOffsetX, ay - 30);
        ctx.stroke();
        ctx.strokeStyle = '#f8fafc';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.fillStyle = clan.color;
        ctx.fillRect(ax + attOffsetX, ay - 31, 24, 13);
        ctx.strokeStyle = '#141312';
        ctx.lineWidth = 1;
        ctx.strokeRect(ax + attOffsetX, ay - 31, 24, 13);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.fillText(String(army.warriorIds.length), ax + attOffsetX + 12, ay - 22);

        if (isFighting && defClan) {
          const defUnitType = forces?.defUnit ?? getClanUnitType(w, defClan);
          if (!wallPoint) drawFormation(forces?.defWarriors.map(person => person.id) ?? [],
            dxCenter + defOffsetX, dyCenter + 10, defUnitType, defClan.color, defClan.weaponTier || 0, 1);
          ctx.fillStyle = '#292524';
          ctx.fillRect(dxCenter + defOffsetX, dyCenter - 24, 2, 27);
          ctx.fillStyle = defClan.color;
          ctx.fillRect(dxCenter + defOffsetX, dyCenter - 25, 15, 8);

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

              // White pixel trail
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
              ctx.lineWidth = 1.6;
              ctx.beginPath();
              ctx.moveTo(prevX, prevY);
              ctx.lineTo(arcX, arcY);
              ctx.stroke();

              ctx.fillStyle = '#141312';
              ctx.fillRect(arcX + dirArrow - 1, arcY - 1, 2.5, 2.5);
              if (sp > 0.93 && army.volleyHits?.some(hit => hit.side === (fromLeft ? 'attacker' : 'defender'))) {
                ctx.fillStyle = 'rgba(255,255,255,0.85)';
                ctx.fillRect(endX - 3, ay - 8, 6, 6);
              }
            }
          }

          // Phase 3 (Clash & Breach): Crossed swords, sparks, dust puffs, and wall breach rubble
          if (phase === 'clash') {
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

        // Collect active status icons (war, starving, wedding, plague, building)
        const icons: string[] = [];
        const atWar = Object.values(w.clans).some(
          (o) => o.alive && o.id !== clan.id && ['war', 'blood_feud'].includes(getRelation(w, clan.id, o.id).state)
        );
        if (atWar || s.lastUnderAttackDays > 0) icons.push('⚔');
        if (clan.stockpile.food < getClanPeople(w, clan.id).length * 2) icons.push('🍞');
        if (s.recentWeddingDays > 0) icons.push('❤');
        if (s.plagueDays > 0) icons.push('☠');

        let isBuilding = false;
        for (let r = 0; r < ROWS; r++) {
          for (let c = 0; c < COLS; c++) {
            const b = w.grid[r][c].building;
            if (b && b.settlementId === s.id && b.stage !== 'complete') {
              isBuilding = true;
              break;
            }
          }
          if (isBuilding) break;
        }
        if (isBuilding) icons.push('🔨');

        const labelText = `${s.name} · ${s.stage}`;
        ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
        const tw = ctx.measureText(labelText).width;
        const boxW = tw + 18;

        ctx.fillStyle = 'rgba(18, 22, 32, 0.9)';
        ctx.fillRect(sx - boxW / 2, sy - 10, boxW, 18);
        ctx.strokeStyle = clan.color;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(sx - boxW / 2, sy - 10, boxW, 18);

        ctx.fillStyle = clan.color;
        ctx.fillRect(sx - boxW / 2 + 4, sy - 5, 6, 8);

        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'left';
        ctx.fillText(labelText, sx - boxW / 2 + 13, sy + 3);

        if (icons.length > 0) {
          const iconText = icons.join(' ');
          ctx.font = '12px sans-serif';
          const iw = ctx.measureText(iconText).width + 12;
          ctx.fillStyle = 'rgba(20, 19, 18, 0.86)';
          ctx.fillRect(sx - iw / 2, sy - 30, iw, 16);
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.2)';
          ctx.lineWidth = 1;
          ctx.strokeRect(sx - iw / 2, sy - 30, iw, 16);
          ctx.textAlign = 'center';
          ctx.fillStyle = '#fef3c7';
          ctx.fillText(iconText, sx, sy - 18);
        }
      }

      // 7. Soaring Golden Eagle
      const eUp = entityCacheRef.current.eagle_up;
      const eDown = entityCacheRef.current.eagle_down;
      if (eUp && eDown) {
        const ep = elapsed * 0.14;
        const ex = WORLD_CENTER_X + Math.cos(ep) * 320;
        const ey = WORLD_CENTER_Y - 170 + Math.sin(ep) * 140;
        const spr = Math.sin(elapsed * 4.0) > 0 ? eDown : eUp;
        if (spr.img.complete) {
          ctx.drawImage(spr.img, ex - spr.w / 2, ey - spr.h / 2);
        }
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
      <canvas ref={canvasRef} className="block w-full h-full" />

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
