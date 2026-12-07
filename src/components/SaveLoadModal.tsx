import { WORLD_STORY_SEEDS } from '../sim/storySeeds';
import type { StorySeedId } from '../sim/types';
import React, { useState } from 'react';
import { RefreshCw, Save, Trash2, Upload, X } from 'lucide-react';
import {
  ACTIVE_SLOT_KEY,
  deleteSaveSlot,
  listSaveSlots,
  loadWorldFromSlot,
  saveWorldToSlot,
} from '../sim/simulation';
import { WorldState } from '../sim/types';

interface SaveLoadModalProps {
  world: WorldState;
  onLoadWorld: (w: WorldState) => void;
  onNewWorld: (seed: string, story?: StorySeedId) => void;
  onClose: () => void;
}

export const SaveLoadModal: React.FC<SaveLoadModalProps> = ({
  world,
  onLoadWorld,
  onNewWorld,
  onClose,
}) => {
  const [slots, setSlots] = useState(() => listSaveSlots());
  const [activeSlot, setActiveSlot] = useState<number>(() =>
    Number(localStorage.getItem(ACTIVE_SLOT_KEY) || '0')
  );
  const [seedInput, setSeedInput] = useState<string>(world.seed);
  const [storyPick, setStoryPick] = useState<StorySeedId | ''>('');
  const [confirmNew, setConfirmNew] = useState(false);

  const refresh = () => setSlots(listSaveSlots());

  return (
    <div className="fixed inset-0 z-50 bg-stone-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#faf8f5] border border-stone-300 rounded-md shadow-2xl w-full max-w-xl overflow-hidden">
        <div className="px-5 py-3.5 bg-white border-b border-stone-200 flex items-center justify-between">
          <div>
            <h2 className="text-base font-serif font-semibold text-stone-900">
              World Saves & Seed
            </h2>
            <p className="text-xs text-stone-500">
              Auto-saves every season to the active slot. Worlds can be replayed from their seed.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-stone-500 hover:text-stone-900 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* 3 Save Slots */}
          <div className="space-y-2">
            {slots.map((meta) => (
              <div
                key={meta.slot}
                className={`p-3 bg-white border rounded flex items-center justify-between gap-3 ${
                  activeSlot === meta.slot ? 'border-amber-700' : 'border-stone-200'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-stone-900">
                    Slot {meta.slot + 1}
                    {activeSlot === meta.slot && (
                      <span className="ml-2 text-[11px] font-normal text-amber-700">
                        (Auto-save active)
                      </span>
                    )}
                  </div>
                  {meta.empty ? (
                    <div className="text-xs text-stone-400">Empty slot</div>
                  ) : (
                    <div className="text-xs text-stone-600 font-mono tabular-nums truncate">
                      Seed: {meta.seed} · {meta.season} Y{meta.year} · {meta.totalPop} folk ·{' '}
                      {meta.clanCount} clans
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      localStorage.setItem(ACTIVE_SLOT_KEY, String(meta.slot));
                      setActiveSlot(meta.slot);
                      saveWorldToSlot(world, meta.slot);
                      refresh();
                    }}
                    className="px-2.5 py-1 text-xs font-medium bg-stone-900 text-white rounded hover:bg-stone-800 inline-flex items-center gap-1"
                  >
                    <Save className="w-3 h-3" />
                    <span>Save</span>
                  </button>
                  {!meta.empty && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const loaded = loadWorldFromSlot(meta.slot);
                          if (loaded) {
                            localStorage.setItem(ACTIVE_SLOT_KEY, String(meta.slot));
                            onLoadWorld(loaded);
                            onClose();
                          }
                        }}
                        className="px-2.5 py-1 text-xs font-medium bg-white border border-stone-300 text-stone-800 rounded hover:border-stone-500 inline-flex items-center gap-1"
                      >
                        <Upload className="w-3 h-3" />
                        <span>Load</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          deleteSaveSlot(meta.slot);
                          refresh();
                        }}
                        className="p-1.5 text-stone-400 hover:text-red-700 rounded"
                        title="Delete save"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* New World with Seed + Confirmation */}
          <div className="pt-4 border-t border-stone-200 space-y-3">
            <div className="text-xs font-semibold text-stone-800">
              Start or Replay a World by Seed
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={seedInput}
                onChange={(e) => setSeedInput(e.target.value)}
                placeholder="Enter world seed..."
                className="flex-1 px-3 py-1.5 text-xs font-mono bg-white border border-stone-300 rounded text-stone-900"
              />
              <button
                type="button"
                onClick={() =>
                  setSeedInput(`vale-${Math.floor(100 + Math.random() * 900)}`)
                }
                className="px-2.5 py-1.5 text-xs bg-white border border-stone-300 rounded hover:border-stone-500 text-stone-700"
              >
                Random Seed
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-stone-600">World story</span>
              <select
                value={storyPick}
                onChange={(e) => setStoryPick(e.target.value as StorySeedId | '')}
                aria-label="World story seed"
                className="w-full px-2 py-1.5 text-xs bg-white border border-stone-300 rounded text-stone-900"
              >
                <option value="">Roll one from the seed</option>
                {WORLD_STORY_SEEDS.map((s) => (
                  <option key={s.id} value={s.id}>{s.title}</option>
                ))}
              </select>
              {storyPick && (
                <span className="block text-[11px] text-stone-500 leading-snug">
                  {WORLD_STORY_SEEDS.find((s) => s.id === storyPick)?.summary}
                </span>
              )}
            </label>

            {!confirmNew ? (
              <button
                type="button"
                onClick={() => setConfirmNew(true)}
                className="w-full py-2 text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white rounded inline-flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>New World</span>
              </button>
            ) : (
              <div className="p-3 bg-red-50 border border-red-200 rounded space-y-2">
                <div className="text-xs text-red-900 font-medium">
                  Generate a fresh world with seed "{seedInput || 'eldervale-77'}"? Unsaved
                  progress in the current session will be replaced.
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmNew(false)}
                    className="px-3 py-1 text-xs text-stone-700 bg-white border border-stone-300 rounded"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onNewWorld(seedInput.trim() || 'eldervale-77', storyPick || undefined);
                      onClose();
                    }}
                    className="px-3 py-1 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 rounded"
                  >
                    Confirm New World
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
