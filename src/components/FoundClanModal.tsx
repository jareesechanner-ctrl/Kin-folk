import React, { useState } from 'react';
import { Dices, MapPin, X } from 'lucide-react';
import {
  CLAN_COLORS,
  CLAN_VALUES,
  EMBLEMS,
  GOVERNMENTS,
  TERRAIN_INFO,
  WAYS_OF_LIFE,
} from '../sim/constants';
import { ClanDraft, ClanValues, EmblemId, GovernmentType, TerrainType, WayOfLife } from '../sim/types';
import { randomClanDraft } from '../sim/worldGen';
import { ClanEmblem } from './ClanEmblem';

interface FoundClanModalProps {
  onClose: () => void;
  onPlaceAuto: (draft: ClanDraft) => void;
  onPlaceOnMap: (draft: ClanDraft) => void;
}

const TEMPERAMENT_SLIDERS: {
  key: keyof ClanDraft['temperament'];
  label: string;
  low: string;
  high: string;
}[] = [
  { key: 'aggression', label: 'Aggression', low: 'Peaceful', high: 'Warlike' },
  { key: 'ambition', label: 'Ambition', low: 'Content', high: 'Expansionist' },
  { key: 'loyalty', label: 'Loyalty', low: 'Fickle', high: 'Steadfast' },
  { key: 'openness', label: 'Openness', low: 'Insular', high: 'Welcoming' },
  { key: 'piety', label: 'Piety', low: 'Practical', high: 'Devout' },
  { key: 'industry', label: 'Industry', low: 'Leisurely', high: 'Hard-working' },
  { key: 'cunning', label: 'Cunning', low: 'Honest', high: 'Scheming' },
];

const HOME_TERRAINS: TerrainType[] = [
  'grassland',
  'forest',
  'hills',
  'mountains',
  'coast',
  'marsh',
];

export const FoundClanModal: React.FC<FoundClanModalProps> = ({
  onClose,
  onPlaceAuto,
  onPlaceOnMap,
}) => {
  const [draft, setDraft] = useState<ClanDraft>(() => randomClanDraft());

  const updateTemp = (key: keyof ClanDraft['temperament'], val: number) => {
    setDraft((prev) => ({
      ...prev,
      temperament: { ...prev.temperament, [key]: val },
    }));
  };

  return (
    <div className="fixed inset-0 z-50 bg-stone-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#faf8f5] border border-stone-300 rounded-md shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 bg-white border-b border-stone-200 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-serif font-semibold text-stone-900">Found a Clan</h2>
            <p className="text-xs text-stone-500">
              Shape their temperament, culture, and banner — these traits drive every decision they make.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDraft(randomClanDraft())}
              className="px-3 py-1.5 text-xs font-medium bg-stone-100 hover:bg-stone-200 text-stone-800 rounded inline-flex items-center gap-1.5"
            >
              <Dices className="w-3.5 h-3.5" />
              <span>Randomise</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-stone-500 hover:text-stone-900 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Left column: Identity & Culture */}
          <div className="space-y-4">
            <div className="flex items-center gap-3">
              <ClanEmblem emblem={draft.emblem} color={draft.color} size={26} />
              <div className="flex-1">
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Clan Name
                </label>
                <input
                  type="text"
                  value={draft.name}
                  maxLength={24}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  className="w-full px-3 py-1.5 text-sm bg-white border border-stone-300 rounded text-stone-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1.5">
                Banner Colour
              </label>
              <div className="flex flex-wrap gap-2">
                {CLAN_COLORS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => setDraft({ ...draft, color: col })}
                    className={`w-7 h-7 rounded border-2 transition-transform ${
                      draft.color === col ? 'border-stone-900 scale-110' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: col }}
                    aria-label={`Color ${col}`}
                  />
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1.5">
                Clan Emblem
              </label>
              <div className="grid grid-cols-6 gap-1.5">
                {EMBLEMS.map((em) => (
                  <button
                    key={em.id}
                    type="button"
                    onClick={() => setDraft({ ...draft, emblem: em.id as EmblemId })}
                    className={`p-1.5 rounded border flex flex-col items-center gap-1 transition-colors ${
                      draft.emblem === em.id
                        ? 'bg-white border-stone-900 shadow-sm'
                        : 'bg-white/60 border-stone-200 hover:border-stone-400'
                    }`}
                    title={em.label}
                  >
                    <ClanEmblem emblem={em.id} color={draft.color} size={14} />
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Starting Size ({draft.startingSize} folk)
                </label>
                <input
                  type="range"
                  min={5}
                  max={30}
                  value={draft.startingSize}
                  onChange={(e) => setDraft({ ...draft, startingSize: Number(e.target.value) })}
                  className="w-full accent-amber-700"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-stone-700 mb-1">
                  Home Terrain
                </label>
                <select
                  value={draft.homeTerrain}
                  onChange={(e) =>
                    setDraft({ ...draft, homeTerrain: e.target.value as TerrainType })
                  }
                  className="w-full px-2 py-1.5 text-xs bg-white border border-stone-300 rounded text-stone-800"
                >
                  {HOME_TERRAINS.map((t) => (
                    <option key={t} value={t}>
                      {TERRAIN_INFO[t].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pt-2 border-t border-stone-200 space-y-2.5">
              <div className="text-xs font-semibold text-stone-800">Culture</div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] text-stone-500 mb-1">Way of life</label>
                  <select
                    value={draft.culture.wayOfLife}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        culture: { ...draft.culture, wayOfLife: e.target.value as WayOfLife },
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs bg-white border border-stone-300 rounded text-stone-800"
                  >
                    {WAYS_OF_LIFE.map((w) => (
                      <option key={w} value={w}>
                        {w}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-stone-500 mb-1">Government</label>
                  <select
                    value={draft.culture.government}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        culture: {
                          ...draft.culture,
                          government: e.target.value as GovernmentType,
                        },
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs bg-white border border-stone-300 rounded text-stone-800"
                  >
                    {GOVERNMENTS.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-stone-500 mb-1">Values</label>
                  <select
                    value={draft.culture.values}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        culture: { ...draft.culture, values: e.target.value as ClanValues },
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs bg-white border border-stone-300 rounded text-stone-800"
                  >
                    {CLAN_VALUES.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* Right column: 7 Temperament Sliders */}
          <div className="space-y-3">
            <div className="text-xs font-semibold text-stone-800">Temperament (0–100)</div>
            <div className="space-y-3 bg-white border border-stone-200 rounded p-4">
              {TEMPERAMENT_SLIDERS.map((s) => {
                const val = draft.temperament[s.key];
                return (
                  <div key={s.key} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-semibold text-stone-800">{s.label}</span>
                      <span className="font-mono tabular-nums text-amber-800 font-semibold">
                        {val}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={val}
                      onChange={(e) => updateTemp(s.key, Number(e.target.value))}
                      className="w-full accent-amber-700"
                    />
                    <div className="flex justify-between text-[10px] text-stone-500">
                      <span>{s.low}</span>
                      <span>{s.high}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="px-5 py-3 bg-white border-t border-stone-200 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium text-stone-600 hover:text-stone-900"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onPlaceAuto(draft)}
            className="px-4 py-1.5 text-xs font-semibold bg-stone-900 hover:bg-stone-800 text-white rounded"
          >
            Place on Best Territory
          </button>
          <button
            type="button"
            onClick={() => onPlaceOnMap(draft)}
            className="px-4 py-1.5 text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white rounded inline-flex items-center gap-1.5"
          >
            <MapPin className="w-3.5 h-3.5" />
            <span>Click Map to Place</span>
          </button>
        </div>
      </div>
    </div>
  );
};
