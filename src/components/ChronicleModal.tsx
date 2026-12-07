import React, { useState } from 'react';
import { BookOpen, Sparkles, X } from 'lucide-react';
import { getClanPeople } from '../sim/people';
import { ChronicleEntry, WorldState } from '../sim/types';
import { ClanEmblem } from './ClanEmblem';
import { StoryBanner } from './StoryBanner';

interface ChronicleModalProps {
  world: WorldState;
  useGeminiChronicle: boolean;
  onToggleGemini: (val: boolean) => void;
  onUpdateChronicleGeminiText: (entryId: string, text: string) => void;
  onSelectPerson: (personId: string) => void;
  onClose: () => void;
}

export const ChronicleModal: React.FC<ChronicleModalProps> = ({
  world,
  useGeminiChronicle,
  onToggleGemini,
  onUpdateChronicleGeminiText,
  onSelectPerson,
  onClose,
}) => {
  const [tab, setTab] = useState<'timeline' | 'clans' | 'legends'>('timeline');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [clanFilter, setClanFilter] = useState<string>('all');
  const clans = Object.values(world.clans);
  const [selectedClanId, setSelectedClanId] = useState<string>(clans[0]?.id || '');
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [geminiError, setGeminiError] = useState<string | null>(null);

  const legends = Object.values(world.people)
    .filter((p) => p.isNotable)
    .sort((a, b) => Number(b.alive) - Number(a.alive) || b.kills - a.kills || b.age - a.age);

  const selectedClan = world.clans[selectedClanId] || clans[0];
  const filteredEntries = world.chronicle.filter((entry) => {
    if (categoryFilter !== 'all' && entry.type !== categoryFilter) return false;
    if (clanFilter !== 'all' && !entry.clanIds.includes(clanFilter)) return false;
    return true;
  });

  async function enrichEntryWithGemini(entry: ChronicleEntry) {
    setLoadingId(entry.id);
    setGeminiError(null);
    try {
      const clanSnapshots = clans
        .filter((c) => c.alive)
        .map((c) => `${c.name} (${getClanPeople(world, c.id).length} folk, ${c.culture.wayOfLife})`);
      const res = await fetch('/api/chronicle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seasonLabel: `${entry.season}, Year ${entry.year}`,
          summaryFacts: entry.facts,
          clanSnapshots,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGeminiError(data.error || 'Could not rewrite chronicle entry.');
      } else if (data.text) {
        onUpdateChronicleGeminiText(entry.id, data.text);
      }
    } catch {
      setGeminiError('Network error reaching chronicle service.');
    } finally {
      setLoadingId(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-stone-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-[#faf8f5] border border-stone-300 rounded-md shadow-2xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden">
        <div className="px-6 py-4 bg-white border-b border-stone-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <BookOpen className="w-5 h-5 text-amber-700" />
            <div>
              <h2 className="text-lg font-serif font-semibold text-stone-900">
                The Chronicle of {world.seed}
              </h2>
              <p className="text-xs text-stone-500 font-mono tabular-nums">
                Year {world.year} · {world.season} · {world.chronicle.length} recorded annals
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-xs text-stone-700 cursor-pointer">
              <input
                type="checkbox"
                checked={useGeminiChronicle}
                onChange={(e) => onToggleGemini(e.target.checked)}
                className="accent-amber-700"
              />
              <span title="Gemini rewrites chronicle entries and spoken lines; Claude writes the yearly leader reflections. Off: everything stays offline.">AI voices (Gemini lines, Claude reflections)</span>
            </label>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-stone-500 hover:text-stone-900 rounded"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-6 pt-3 bg-[#faf8f5]">
          <StoryBanner world={world} />
        </div>

        {/* Sub-navigation */}
        <div className="px-6 py-2 bg-stone-100 border-b border-stone-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            {(
              [
                ['timeline', 'World Timeline'],
                ['clans', 'Clan Pages & Dynasties'],
                ['legends', `Legends (${legends.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors ${
                  tab === id
                    ? 'bg-stone-900 text-white'
                    : 'text-stone-600 hover:bg-white hover:text-stone-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {tab === 'timeline' && (
            <div className="flex items-center gap-2">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="text-xs bg-white border border-stone-300 rounded px-2 py-1 text-stone-700"
              >
                <option value="all">All Annals</option>
                <option value="season_summary">Seasons</option>
                <option value="war">Wars & Sieges</option>
                <option value="dynasty">Dynastic Unions</option>
                <option value="unification">Unification</option>
              </select>
              <select
                value={clanFilter}
                onChange={(e) => setClanFilter(e.target.value)}
                className="text-xs bg-white border border-stone-300 rounded px-2 py-1 text-stone-700"
              >
                <option value="all">All Clans</option>
                {clans.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {geminiError && (
          <div className="mx-6 mt-3 px-3 py-2 bg-red-50 border border-red-200 rounded text-xs text-red-800">
            {geminiError}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-6">
          {tab === 'timeline' && (
            <div className="space-y-4">
              {world.realmUnified && (
                <div className="p-4 bg-amber-50 border border-amber-400 rounded space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-serif font-bold text-amber-950">
                      Realm Unified: {world.realmUnified.winnerClanName}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-amber-800">
                      {world.realmUnified.season} Y{world.realmUnified.year}
                    </span>
                  </div>
                  <p className="text-sm font-serif text-stone-800">{world.realmUnified.summary}</p>
                </div>
              )}

              {filteredEntries.length === 0 ? (
                <div className="text-sm text-stone-500">
                  No chronicle entries match this filter yet.
                </div>
              ) : (
                filteredEntries.map((entry) => (
                  <article
                    key={entry.id}
                    className={`p-4 bg-white border rounded space-y-2 ${
                      entry.type === 'unification'
                        ? 'border-amber-400 bg-amber-50/40'
                        : entry.type === 'dynasty'
                          ? 'border-emerald-300'
                          : 'border-stone-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-stone-100 text-stone-600">
                          {entry.type.replace('_', ' ')}
                        </span>
                        <h3 className="text-sm font-serif font-semibold text-stone-900">
                          {entry.title}
                        </h3>
                      </div>
                      <div className="flex items-center gap-2">
                        {useGeminiChronicle && !entry.geminiText && (
                          <button
                            type="button"
                            disabled={loadingId === entry.id}
                            onClick={() => enrichEntryWithGemini(entry)}
                            className="px-2.5 py-1 text-[11px] font-medium bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded inline-flex items-center gap-1"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>
                              {loadingId === entry.id ? 'Writing...' : 'Enrich with Gemini'}
                            </span>
                          </button>
                        )}
                        <span className="text-[11px] font-mono tabular-nums text-stone-400">
                          {entry.season} Y{entry.year}
                        </span>
                      </div>
                    </div>

                    <p className="text-sm font-serif text-stone-800 leading-relaxed">
                      {entry.geminiText || entry.text}
                    </p>
                  </article>
                ))
              )}
            </div>
          )}

          {tab === 'clans' && selectedClan && (() => {
            const cPop = getClanPeople(world, selectedClan.id);
            const founder = selectedClan.dynasty[0];
            const currentRuler = selectedClan.leaderId ? world.people[selectedClan.leaderId] : null;
            const heir = cPop.find((p) => p.age >= 14 && p.parents?.some((id) => id === selectedClan.leaderId));
            return (
            <div className="space-y-5">
              <div className="flex flex-wrap gap-2">
                {clans.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedClanId(c.id)}
                    className={`px-3 py-1.5 rounded border text-xs font-semibold inline-flex items-center gap-2 ${
                      selectedClan.id === c.id
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-white text-stone-800 border-stone-200 hover:border-stone-400'
                    }`}
                  >
                    <ClanEmblem emblems={c.unionEmblems} emblem={c.emblem} color={c.color} size={12} />
                    <span>{c.name}</span>
                    {!c.alive && <span className="text-[10px] opacity-70">(Merged/Fallen)</span>}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 bg-white border border-stone-200 rounded">
                  <div className="text-[11px] text-stone-500">Founder</div>
                  <div className="text-sm font-serif font-semibold text-stone-900">
                    {founder?.name || 'Unknown'}
                  </div>
                </div>
                <div className="p-3 bg-white border border-stone-200 rounded">
                  <div className="text-[11px] text-stone-500">Current Ruler</div>
                  <div className="text-sm font-serif font-semibold text-stone-900">
                    {currentRuler?.name || (selectedClan.absorbedByClanId ? `Joined ${world.clans[selectedClan.absorbedByClanId]?.name}` : 'None')}
                  </div>
                </div>
                <div className="p-3 bg-white border border-stone-200 rounded">
                  <div className="text-[11px] text-stone-500">Heir Apparent</div>
                  <div className="text-sm font-serif font-semibold text-stone-900">
                    {heir ? `${heir.name} (${heir.age}y)` : 'Council Succession'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Population Over Time SVG Chart */}
                <div className="p-4 bg-white border border-stone-200 rounded space-y-2">
                  <div className="text-xs font-semibold text-stone-800">
                    Population Over Time
                  </div>
                  <PopulationChart
                    history={selectedClan.popHistory}
                    color={selectedClan.color}
                  />
                </div>

                {/* Dynasty & Wars */}
                <div className="p-4 bg-white border border-stone-200 rounded space-y-3">
                  <div className="flex justify-between text-xs">
                    <span className="font-semibold text-stone-800">Ruling Dynasty</span>
                    <span className="font-mono tabular-nums text-stone-500">
                      Battles won: {selectedClan.warsWon} · Wars: {selectedClan.warsFought}
                    </span>
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {selectedClan.dynasty.map((d, i) => (
                      <div
                        key={i}
                        className="flex justify-between text-xs border-b border-stone-100 pb-1"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectPerson(d.personId);
                            onClose();
                          }}
                          className="font-medium text-amber-800 hover:underline"
                        >
                          {d.name} ({d.title})
                        </button>
                        <span className="font-mono tabular-nums text-stone-500">
                          Y{d.startYear}–{d.endYear ? `Y${d.endYear}` : 'Present'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
            );
          })()}

          {tab === 'legends' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {legends.map((p) => {
                const clan = world.clans[p.clanId];
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectPerson(p.id);
                      onClose();
                    }}
                    className="p-3 bg-white border border-stone-200 hover:border-amber-600 rounded text-left space-y-1"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-serif font-semibold text-stone-900">
                        {p.name}
                      </span>
                      <span className="text-[11px] font-mono text-stone-500">
                        {p.alive ? `Age ${p.age}` : `Died Y${p.deathInfo?.year}`}
                      </span>
                    </div>
                    <div className="text-xs text-amber-800 font-medium">
                      {p.notableTitle || p.job} · {clan?.name}
                    </div>
                    <div className="text-[11px] text-stone-600 line-clamp-2">
                      {p.history[p.history.length - 1]}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

function PopulationChart({
  history,
  color,
}: {
  history: { year: number; pop: number }[];
  color: string;
}) {
  if (history.length === 0) {
    return <div className="text-xs text-stone-400">No yearly census recorded yet.</div>;
  }
  const w = 340;
  const h = 120;
  const pad = 16;
  const maxPop = Math.max(20, ...history.map((d) => d.pop));

  const pts = history.map((d, i) => {
    const x =
      history.length === 1
        ? w / 2
        : pad + (i / (history.length - 1)) * (w - pad * 2);
    const y = h - pad - (d.pop / maxPop) * (h - pad * 2);
    return { x, y, ...d };
  });

  const polyline = pts.map((p) => `${p.x},${p.y}`).join(' ');

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-32">
      <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#e7e5e4" strokeWidth="1" />
      <line x1={pad} y1={pad} x2={pad} y2={h - pad} stroke="#e7e5e4" strokeWidth="1" />
      {pts.length > 1 && (
        <polyline fill="none" stroke={color} strokeWidth="2.5" points={polyline} />
      )}
      {pts.map((p, idx) => (
        <circle key={idx} cx={p.x} cy={p.y} r="3.5" fill={color}>
          <title>
            Year {p.year}: {p.pop} folk
          </title>
        </circle>
      ))}
      <text x={pad + 4} y={pad + 8} fontSize="10" fill="#78716c">
        Peak {maxPop}
      </text>
      <text x={w - pad - 44} y={h - 4} fontSize="10" fill="#78716c">
        Y{history[history.length - 1].year}
      </text>
    </svg>
  );
}
