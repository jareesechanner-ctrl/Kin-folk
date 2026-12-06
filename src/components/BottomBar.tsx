import React, { useState } from 'react';
import { Camera, ChevronDown, ChevronUp, Compass, Layers, Minus, Plus } from 'lucide-react';
import { EventCategory, MapOverlayMode, WorldEvent } from '../sim/types';

interface BottomBarProps {
  events: WorldEvent[];
  overlay: MapOverlayMode;
  hoverInfo: string | null;
  zoomPct: number;
  onSetOverlay: (m: MapOverlayMode) => void;
  onJumpToEvent: (ev: WorldEvent) => void;
  onZoom: (dir: 'in' | 'out' | 'reset' | 'center') => void;
  onSnapshot: () => void;
}

const OVERLAYS: { id: MapOverlayMode; label: string }[] = [
  { id: 'none', label: 'Standard' },
  { id: 'territory', label: 'Territory' },
  { id: 'movement', label: 'Movement cost' },
  { id: 'relations', label: 'Relations' },
  { id: 'resources', label: 'Resources' },
  { id: 'happiness', label: 'Mood' },
  { id: 'military', label: 'Military' },
];

export const BottomBar: React.FC<BottomBarProps> = ({
  events,
  overlay,
  hoverInfo,
  zoomPct,
  onSetOverlay,
  onJumpToEvent,
  onZoom,
  onSnapshot,
}) => {
  const [filter, setFilter] = useState<'all' | EventCategory>('all');
  const [showEvents, setShowEvents] = useState(true);
  const filtered =
    filter === 'all' ? events : events.filter((e) => e.category === filter);

  return (
    <footer
      className={`${
        showEvents ? 'h-24' : 'h-9'
      } bg-[#faf8f5] border-t border-stone-200 flex flex-col shrink-0 z-20 transition-all`}
    >
      {/* Top strip: Overlays + Hover Readout + Camera Controls */}
      <div className="px-3 py-1 border-b border-stone-200 bg-white flex items-center justify-between gap-3 text-xs h-9 shrink-0">
        <div className="flex items-center gap-1 overflow-x-auto">
          <span className="text-stone-500 inline-flex items-center gap-1 mr-1 shrink-0">
            <Layers className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Overlay:</span>
          </span>
          {OVERLAYS.map((ov) => (
            <button
              key={ov.id}
              type="button"
              onClick={() => onSetOverlay(ov.id)}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                overlay === ov.id
                  ? 'bg-stone-900 text-white'
                  : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
              }`}
            >
              {ov.label}
            </button>
          ))}
        </div>

        <div className="hidden lg:block text-[11px] font-mono text-stone-500 truncate max-w-[300px]">
          {hoverInfo || (overlay === 'movement'
            ? 'Road 0.5 · Grass 1 · Forest 2 · Hill / Ford 3 · Marsh 4 · Red blocked'
            : 'Drag map or WASD to move · Click minimap')}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="flex items-center border border-stone-200 rounded bg-stone-50">
            <button
              type="button"
              onClick={() => onZoom('out')}
              className="p-1 text-stone-600 hover:text-stone-900"
              title="Zoom out"
            >
              <Minus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onZoom('reset')}
              className="px-1.5 text-[11px] font-mono tabular-nums text-stone-700"
              title="Reset zoom to 100%"
            >
              {zoomPct}%
            </button>
            <button
              type="button"
              onClick={() => onZoom('in')}
              className="p-1 text-stone-600 hover:text-stone-900"
              title="Zoom in"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => onZoom('center')}
            className="px-2 py-1 text-[11px] font-medium text-stone-700 bg-white border border-stone-200 hover:border-stone-400 rounded inline-flex items-center gap-1 whitespace-nowrap"
            title="Fit entire map in view"
          >
            <Compass className="w-3 h-3" />
            <span>Fit Map</span>
          </button>
          <button
            type="button"
            onClick={onSnapshot}
            className="px-2 py-1 text-[11px] font-medium text-stone-700 bg-white border border-stone-200 hover:border-stone-400 rounded inline-flex items-center gap-1 whitespace-nowrap"
            title="Export Snapshot PNG"
          >
            <Camera className="w-3 h-3" />
            <span className="hidden sm:inline">Snapshot</span>
          </button>
          <button
            type="button"
            onClick={() => setShowEvents((v) => !v)}
            className="px-2 py-1 text-[11px] font-medium text-stone-600 hover:text-stone-900 bg-stone-100 hover:bg-stone-200 rounded inline-flex items-center gap-1 whitespace-nowrap"
            title={showEvents ? 'Collapse event strip for taller map' : 'Show event strip'}
          >
            <span>Events</span>
            {showEvents ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {/* Event Feed */}
      {showEvents && (
        <div className="flex-1 px-3 py-1 flex items-center gap-2.5 overflow-hidden">
          <div className="flex items-center gap-1.5 shrink-0 border-r border-stone-200 pr-2.5">
            <select
              value={filter}
              onChange={(e) => setFilter(e.target.value as 'all' | EventCategory)}
              className="text-[11px] bg-white border border-stone-200 rounded px-1.5 py-0.5 text-stone-700"
            >
              <option value="all">All Events</option>
              <option value="war">War</option>
              <option value="diplomacy">Diplomacy</option>
              <option value="clan">Clan</option>
              <option value="life">Life</option>
              <option value="world">World</option>
              <option value="creator">Creator</option>
            </select>
          </div>

          <div className="flex-1 flex items-center gap-2 overflow-x-auto py-0.5">
            {filtered.length === 0 ? (
              <span className="text-xs text-stone-500">No events recorded yet.</span>
            ) : (
              filtered.slice(0, 18).map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => onJumpToEvent(ev)}
                  className="min-w-[215px] max-w-[250px] text-left p-1 px-2 bg-white border border-stone-200 hover:border-amber-600 rounded transition-colors shrink-0"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono tabular-nums text-stone-500">
                    <span className="capitalize font-sans font-semibold text-amber-800">
                      {ev.category}
                    </span>
                    <span>
                      {ev.season} Y{ev.year} D{ev.day}
                    </span>
                  </div>
                  <div className="text-[11px] font-semibold text-stone-900 truncate">
                    {ev.title}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </footer>
  );
};
