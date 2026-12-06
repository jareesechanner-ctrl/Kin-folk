import React from 'react';
import { X } from 'lucide-react';

export const HowToPlayModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  return (
    <div className="fixed inset-0 z-50 bg-stone-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#faf8f5] border border-stone-300 rounded-md shadow-2xl w-full max-w-lg overflow-hidden">
        <div className="px-5 py-3.5 bg-white border-b border-stone-200 flex items-center justify-between">
          <h2 className="text-base font-serif font-semibold text-stone-900">
            Welcome to Kinsfolk
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-stone-500 hover:text-stone-900 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs text-stone-700 leading-relaxed">
          <p>
            You are the creator of an isometric realm of living clans. Three starter clans already
            tend their hearths. Inspect a starter clan, pause time from the top bar, or found a new clan.
          </p>
          <ul className="space-y-1.5 list-disc pl-4">
            <li>
              <strong>Watch & Inspect:</strong> Click any tile, settlement, walking villager, or
              clan to inspect family trees, life histories, diplomacy reasons, and each clan’s
              top 3 <em>Clan Thinking</em> goals.
            </li>
            <li>
              <strong>Shape & Build:</strong> Use <em>Creator Powers</em> on the left to raise
              mountains, carve rivers, place deposits, construct bridges and border defences, or toggle{' '}
              <em>Self-build</em> per clan.
            </li>
            <li>
              <strong>Nudge Fate:</strong> Spend regenerating <em>Divine Favour</em> to inspire
              clans, bless harvests, unleash disasters, arrange inter-clan marriages, or follow one
              person’s life up close.
            </li>
            <li>
              <strong>Camera:</strong> Drag empty water/edges or hold <kbd className="px-1 py-0.5 bg-stone-200 rounded">Space</kbd> + drag to pan, scroll to zoom.
            </li>
          </ul>
        </div>

        <div className="px-5 py-3 bg-white border-t border-stone-200 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white rounded"
          >
            Enter the Realm
          </button>
        </div>
      </div>
    </div>
  );
};
