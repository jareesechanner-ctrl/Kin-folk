import { REALM_VICTORY_LABELS } from '../sim/simulation';
import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Crown,
  Heart,
  Shield,
  Sparkles,
  Swords,
  Trees,
} from 'lucide-react';
import { canFormDynasticUnion, getDiplomaticLabel, getRelation } from '../sim/diplomacy';
import { getClanPeople } from '../sim/people';
import { WorldState } from '../sim/types';
import { ClanEmblem } from './ClanEmblem';

interface RealmDominionModalProps {
  world: WorldState;
  onClose: () => void;
  onProposeUnion: (clanAId: string, clanBId: string) => void;
  onForceRelation: (clanAId: string, clanBId: string, state: 'war' | 'peace') => void;
  onWatchLocation: (r: number, c: number) => void;
}

export const RealmDominionModal: React.FC<RealmDominionModalProps> = ({
  world,
  onClose,
  onProposeUnion,
  onForceRelation,
  onWatchLocation,
}) => {
  const allClans = Object.values(world.clans);
  const aliveClans = allClans.filter((c) => c.alive);
  const fallenCount = allClans.length - aliveClans.length;

  const [selectedClanId, setSelectedClanId] = useState<string>(aliveClans[0]?.id || '');
  const selectedClan = world.clans[selectedClanId]?.alive ? world.clans[selectedClanId] : aliveClans[0];

  // Count owned tiles per living clan for territory bar
  const territoryStats = useMemo(() => {
    const counts: Record<string, number> = {};

    for (let r = 0; r < world.gridSize; r++) {
      for (let c = 0; c < world.gridSize; c++) {
        const owner = world.grid[r][c].ownerClanId;
        const terrain = world.grid[r][c].terrain;
        if (owner && world.clans[owner]?.alive && terrain !== 'lake' && terrain !== 'river') {
          counts[owner] = (counts[owner] || 0) + 1;

        }
      }
    }
    return aliveClans
      .map((clan) => {
        const tiles = counts[clan.id] || 0;
        const sharePct = Math.round(clan.realmShare ?? 0);
        const pop = getClanPeople(world, clan.id).length;
        return { clan, tiles, sharePct, pop };
      })
      .sort((a, b) => b.tiles - a.tiles || b.pop - a.pop);
  }, [world, aliveClans]);

  // Best dynastic marriage candidate pair
  const defaultUnionPair = useMemo(() => {
    if (aliveClans.length < 2) return null;
    let best: { a: string; b: string; score: number } | null = null;
    for (let i = 0; i < aliveClans.length; i++) {
      for (let j = i + 1; j < aliveClans.length; j++) {
        const check = canFormDynasticUnion(world, aliveClans[i].id, aliveClans[j].id);
        if (!best || check.readinessPct > best.score) {
          best = { a: aliveClans[i].id, b: aliveClans[j].id, score: check.readinessPct };
        }
      }
    }
    return best;
  }, [world, aliveClans]);

  const [unionA, setUnionA] = useState<string>(defaultUnionPair?.a || aliveClans[0]?.id || '');
  const [unionB, setUnionB] = useState<string>(defaultUnionPair?.b || aliveClans[1]?.id || '');

  const effUnionA = world.clans[unionA]?.alive ? unionA : defaultUnionPair?.a || aliveClans[0]?.id || '';
  const effUnionB =
    world.clans[unionB]?.alive && unionB !== effUnionA
      ? unionB
      : aliveClans.find((c) => c.id !== effUnionA)?.id || '';

  const unionInfo =
    effUnionA && effUnionB && effUnionA !== effUnionB
      ? canFormDynasticUnion(world, effUnionA, effUnionB)
      : null;
  const unionRel =
    effUnionA && effUnionB && effUnionA !== effUnionB
      ? getRelation(world, effUnionA, effUnionB)
      : null;

  const shareOf = (cid: string) => territoryStats.find((s) => s.clan.id === cid)?.sharePct || 0;

  // Best active war or bitterest rivalry for Conquest & Siege card
  const warPair = useMemo(() => {
    if (aliveClans.length < 2) return null;
    if (world.armies.length > 0) {
      const a = world.armies[0];
      return { attId: a.clanId, defId: a.targetClanId, army: a };
    }
    let worst: { attId: string; defId: string; opinion: number } | null = null;
    for (let i = 0; i < aliveClans.length; i++) {
      for (let j = i + 1; j < aliveClans.length; j++) {
        const rel = getRelation(world, aliveClans[i].id, aliveClans[j].id);
        if (!worst || rel.opinion < worst.opinion) {
          const aMoreAgg = aliveClans[i].temperament.aggression >= aliveClans[j].temperament.aggression;
          worst = {
            attId: aMoreAgg ? aliveClans[i].id : aliveClans[j].id,
            defId: aMoreAgg ? aliveClans[j].id : aliveClans[i].id,
            opinion: rel.opinion,
          };
        }
      }
    }
    return worst ? { ...worst, army: null } : null;
  }, [world, aliveClans]);

  // Count active land clearing tasks for selected clan
  const selectedClearingCount = useMemo(() => {
    if (!selectedClan) return null;
    let count = 0;
    let avgProg = 0;
    for (let r = 0; r < world.gridSize; r++) {
      for (let c = 0; c < world.gridSize; c++) {
        const ct = world.grid[r][c].clearingTask;
        if (ct && ct.clanId === selectedClan.id) {
          count += 1;
          avgProg += ct.progress;
        }
      }
    }
    return count > 0 ? { count, avgProg: Math.round(avgProg / count) } : null;
  }, [world, selectedClan]);

  return (
    <div className="fixed inset-0 z-50 bg-stone-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="bg-[#FAF9F7] border border-stone-300 rounded-md shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <header className="border-b border-stone-200 bg-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to World Map"
              className="inline-flex items-center justify-center w-9 h-9 rounded bg-stone-100 text-stone-700 border border-stone-200 hover:text-stone-900 hover:bg-stone-200 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h2 className="font-serif text-xl font-bold text-stone-900">
                Realm Dominion & Clan Thinking
              </h2>
              <p className="text-xs text-stone-500">
                {world.season} Year {world.year} · Day {world.day} · One banner must unite the realm by conquest or dynastic marriage
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <span className="font-mono text-xs text-amber-900 tabular-nums px-2.5 py-1 rounded bg-amber-100 border border-amber-200">
              Favour {Math.floor(world.divineFavour)}/100
            </span>
            {effUnionA && effUnionB && effUnionA !== effUnionB && (
              <button
                type="button"
                onClick={() => onProposeUnion(effUnionA, effUnionB)}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded bg-amber-800 hover:bg-amber-900 text-white text-xs font-semibold transition-colors whitespace-nowrap"
              >
                <Heart className="w-3.5 h-3.5" />
                <span>Arrange Dynastic Marriage (25)</span>
              </button>
            )}
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Realm Unified Banner */}
          {world.realmUnified && (
            <div className="p-4 rounded-md bg-amber-50 border border-amber-400 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <Crown className="w-6 h-6 text-amber-700 shrink-0" />
                <div>
                  <div className="font-serif text-base font-bold text-stone-900">
                    Realm United Under {world.realmUnified.winnerClanName} ({REALM_VICTORY_LABELS[world.realmUnified.method]})
                  </div>
                  <p className="text-xs text-stone-700 mt-0.5">{world.realmUnified.summary}</p>
                </div>
              </div>
              <span className="font-mono text-xs text-amber-900 shrink-0 tabular-nums">
                {world.realmUnified.season} Y{world.realmUnified.year}
              </span>
            </div>
          )}

          {/* Settled Territory Share */}
          <article className="rounded-md bg-white border border-stone-200 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-serif text-lg font-semibold text-stone-900">
                  Settled Territory Share
                </h3>
                <p className="text-xs text-stone-500">
                  Clans clear forest and marsh to expand farms, build border walls, and claim the realm.
                </p>
              </div>
              <span className="font-mono text-xs text-stone-600 tabular-nums">
                {aliveClans.length} Active Clans · {fallenCount} Perished
              </span>
            </div>

            <div className="w-full h-4 rounded-full bg-stone-200 overflow-hidden flex">
              {territoryStats.map(({ clan, sharePct }) => (
                <div
                  key={clan.id}
                  className="h-full transition-all"
                  style={{ width: `${Math.max(4, sharePct)}%`, backgroundColor: clan.color }}
                  title={`${clan.name}: ${sharePct}%`}
                />
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {territoryStats.map(({ clan, sharePct, pop }) => (
                <button
                  key={clan.id}
                  type="button"
                  onClick={() => setSelectedClanId(clan.id)}
                  className={`rounded bg-[#FAF9F7] border p-2.5 flex items-center justify-between text-left transition-colors ${
                    selectedClan?.id === clan.id
                      ? 'border-stone-900 ring-1 ring-stone-900'
                      : 'border-stone-200 hover:border-stone-400'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <ClanEmblem emblems={clan.unionEmblems} emblem={clan.emblem} color={clan.color} size={14} />
                    <span className="text-xs font-semibold text-stone-900 truncate">
                      {clan.name}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-semibold text-stone-800 tabular-nums shrink-0">
                    {sharePct}% · {pop} folk
                  </span>
                </button>
              ))}
            </div>
          </article>

          {/* 2-Column Split: Clan Thinking (7 cols) + Unification Paths (5 cols) */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left 7 cols: Clan Thinking */}
            <article className="lg:col-span-7 rounded-md bg-white border border-stone-200 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 pb-3">
                <div>
                  <h3 className="font-serif text-lg font-semibold text-stone-900">
                    Clan Thinking (Top 3 AI Goals)
                  </h3>
                  <p className="text-xs text-stone-500">
                    Driven by temperament sliders, culture, and border pressure
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {aliveClans.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedClanId(c.id)}
                      className={`px-2.5 py-1 rounded text-xs font-semibold border transition-colors ${
                        selectedClan?.id === c.id
                          ? 'bg-stone-900 text-white border-stone-900'
                          : 'bg-[#FAF9F7] text-stone-700 border-stone-200 hover:border-stone-400'
                      }`}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>

              {selectedClan && (
                <div className="space-y-3">
                  {selectedClearingCount && (
                    <div className="p-3 rounded bg-emerald-50 border border-emerald-200 flex items-center justify-between text-xs text-emerald-900">
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <Trees className="w-3.5 h-3.5" />
                        <span>Active Land Clearing ({selectedClearingCount.count} tiles)</span>
                      </span>
                      <span className="font-mono tabular-nums font-semibold">
                        {selectedClearingCount.avgProg}% cleared
                      </span>
                    </div>
                  )}

                  {selectedClan.thinking.length === 0 ? (
                    <div className="text-xs text-stone-500 py-4">
                      Evaluating seasonal priorities...
                    </div>
                  ) : (
                    selectedClan.thinking.map((g, idx) => {
                      const isWar = g.category === 'war';
                      const isExp = g.category === 'expansion';
                      return (
                        <div
                          key={idx}
                          className={`rounded bg-[#FAF9F7] border p-3.5 space-y-1 ${
                            isWar ? 'border-red-300' : 'border-stone-200'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {isWar ? (
                                <Swords className="w-4 h-4 text-red-700 shrink-0" />
                              ) : isExp ? (
                                <Trees className="w-4 h-4 text-emerald-700 shrink-0" />
                              ) : (
                                <Sparkles className="w-4 h-4 text-amber-700 shrink-0" />
                              )}
                              <span
                                className={`text-sm font-semibold ${
                                  isWar ? 'text-red-800' : 'text-stone-900'
                                }`}
                              >
                                {idx + 1}. {g.goal}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] uppercase text-stone-500 tabular-nums">
                              {g.category}
                            </span>
                          </div>
                          <p className="text-xs text-stone-600 leading-relaxed">{g.reason}</p>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </article>

            {/* Right 5 cols: Unification Paths */}
            <aside className="lg:col-span-5 space-y-4">
              {/* Dynastic Union Card */}
              <article className="rounded-md bg-white border border-emerald-300 p-5 space-y-3.5">
                <div className="flex items-center justify-between border-b border-stone-200 pb-2.5">
                  <h3 className="font-serif text-lg font-semibold text-stone-900">Dynastic Union</h3>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold">
                    Peaceful Merger
                  </span>
                </div>

                {aliveClans.length < 2 ? (
                  <p className="text-xs text-stone-500">
                    The realm already stands under a single banner.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={effUnionA}
                        onChange={(e) => setUnionA(e.target.value)}
                        className="text-xs bg-[#FAF9F7] border border-stone-300 rounded px-2 py-1.5 text-stone-800"
                      >
                        {aliveClans.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={effUnionB}
                        onChange={(e) => setUnionB(e.target.value)}
                        className="text-xs bg-[#FAF9F7] border border-stone-300 rounded px-2 py-1.5 text-stone-800"
                      >
                        {aliveClans
                          .filter((c) => c.id !== effUnionA)
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                      </select>
                    </div>

                    {unionInfo && unionRel && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-stone-900">
                            {world.clans[effUnionA]?.name} + {world.clans[effUnionB]?.name}
                          </span>
                          <span className="font-mono tabular-nums text-emerald-700 font-semibold">
                            Opinion {unionRel.opinion >= 0 ? `+${unionRel.opinion}` : unionRel.opinion}
                          </span>
                        </div>
                        <p className="text-xs text-stone-600 leading-relaxed">
                          {unionInfo.heirAName && unionInfo.heirBName
                            ? `Marrying ${unionInfo.heirAName} to ${unionInfo.heirBName} unites ${Math.min(100, shareOf(effUnionA) + shareOf(effUnionB))}% of settled territory under one crown.`
                            : unionInfo.reason}
                        </p>
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2.5 border-t border-stone-200">
                      <span className="font-mono text-xs text-emerald-800 tabular-nums font-semibold">
                        {unionInfo?.readinessPct || 0}% Readiness
                      </span>
                      <button
                        type="button"
                        onClick={() => onProposeUnion(effUnionA, effUnionB)}
                        className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors"
                      >
                        Propose Union (25)
                      </button>
                    </div>
                  </>
                )}
              </article>

              {/* Conquest & Siege Card */}
              <article className="rounded-md bg-white border border-red-300 p-5 space-y-3.5">
                <div className="flex items-center justify-between border-b border-stone-200 pb-2.5">
                  <h3 className="font-serif text-lg font-semibold text-stone-900">
                    Conquest & Siege
                  </h3>
                  <span className="px-2 py-0.5 rounded bg-red-50 text-red-800 border border-red-200 text-[11px] font-semibold">
                    {warPair?.army ? 'Live Campaign' : 'Border Rivalry'}
                  </span>
                </div>

                {!warPair ? (
                  <p className="text-xs text-stone-500">No rival realms remain to contest.</p>
                ) : (() => {
                  const att = world.clans[warPair.attId];
                  const def = world.clans[warPair.defId];
                  if (!att || !def) return null;
                  const rel = getRelation(world, att.id, def.id);
                  const defSets = Object.values(world.settlements).filter((s) => s.clanId === def.id);
                  const attAdults = getClanPeople(world, att.id).filter((p) => p.age >= 16).length;
                  const atWar = rel.state === 'war' || rel.state === 'blood_feud';

                  return (
                    <>
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-stone-900">
                            {att.name} vs. {def.name}
                          </span>
                          <span className="font-mono tabular-nums text-red-700 font-semibold">
                            {getDiplomaticLabel(rel.state)} ({rel.opinion >= 0 ? `+${rel.opinion}` : rel.opinion})
                          </span>
                        </div>
                        <p className="text-xs text-stone-600 leading-relaxed">
                          {def.name} holds {defSets.length} settlement{defSets.length === 1 ? '' : 's'} (
                          {defSets.map((s) => s.name).join(', ')}). Winning a decisive siege annexes their town and absorbs survivors.
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-2.5 border-t border-stone-200 gap-2">
                        <span className="font-mono text-xs text-red-800 tabular-nums font-semibold">
                          {warPair.army
                            ? `${warPair.army.warriorIds.length} ${warPair.army.unitType}`
                            : `${Math.floor(attAdults * 0.45)} Raiders Ready`}
                        </span>
                        <div className="flex items-center gap-2">
                          {warPair.army && (
                            <button
                              type="button"
                              onClick={() => {
                                onWatchLocation(Math.round(warPair.army!.r), Math.round(warPair.army!.c));
                                onClose();
                              }}
                              className="px-2.5 py-1.5 rounded bg-red-700 hover:bg-red-800 text-white text-xs font-semibold transition-colors"
                            >
                              Watch Battle
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onForceRelation(att.id, def.id, atWar ? 'peace' : 'war')}
                            className="px-3 py-1.5 rounded bg-stone-100 hover:bg-stone-200 text-stone-900 border border-stone-300 text-xs font-semibold transition-colors inline-flex items-center gap-1"
                          >
                            <Shield className="w-3.5 h-3.5" />
                            <span>{atWar ? 'Force Peace (20)' : 'Declare War (20)'}</span>
                          </button>
                        </div>
                      </div>
                    </>
                  );
                })()}
              </article>
            </aside>
          </section>
        </div>
      </div>
    </div>
  );
};
