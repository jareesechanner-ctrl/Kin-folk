import { ERA_NAMES, eraOf, nextEraProblem } from '../sim/eras';
import { StoryBanner } from './StoryBanner';
import { tileMoveCost } from '../sim/pathfinding';
import React, { Suspense, lazy, useState } from 'react';
import { Axe, Eye, EyeOff, Heart, Shield, Sparkles, Swords, X } from 'lucide-react';
import { canUpgradeWall } from '../sim/buildings';
import { BUILDINGS, RESOURCE_INFO, TERRAIN_INFO, WALL_TIERS, WEAPON_TIERS } from '../sim/constants';
import { getDiplomaticLabel, getRelation } from '../sim/diplomacy';
import { countClanHousing, getClanPeople } from '../sim/people';
import { LandDisputePath, SelectionTarget, WorldState } from '../sim/types';
import { scoreDispute } from '../sim/landDisputes';
import { ClanEmblem, PersonPortrait } from './ClanEmblem';
// The charting library loads only when a clan's charts are first opened
const ClanReservesBarChart = lazy(() => import('./ClanTrendsChart').then((m) => ({ default: m.ClanReservesBarChart })));
const ClanTrendsChart = lazy(() => import('./ClanTrendsChart').then((m) => ({ default: m.ClanTrendsChart })));
const chartFallback = <div className="h-40 rounded border border-stone-200 bg-stone-50" aria-hidden />;

interface InspectorPanelProps {
  world: WorldState;
  selection: SelectionTarget;
  followPersonId: string | null;
  onSelect: (sel: SelectionTarget) => void;
  onToggleFollow: (personId: string) => void;
  onToggleSelfBuild: (clanId: string) => void;
  onJumpToCell: (r: number, c: number) => void;
  onUpgradeWall?: (r: number, c: number) => void;
  onIssueClearLand?: (r: number, c: number) => void;
  onOpenBattleReport?: (reportId: string) => void;
  onOpenPersonProfile?: (personId: string) => void;
  onResolveDispute?: (disputeId: string, path: LandDisputePath) => void;
  onClose?: () => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  world,
  selection,
  followPersonId,
  onSelect,
  onToggleFollow,
  onToggleSelfBuild,
  onJumpToCell,
  onUpgradeWall,
  onIssueClearLand,
  onOpenBattleReport,
  onOpenPersonProfile,
  onResolveDispute,
  onClose,
}) => {
  const [clanTab, setClanTab] = useState<'overview' | 'economy' | 'relations' | 'people'>('overview');

  if (!selection) {
    return (
      <aside className="w-[300px] bg-[#faf8f5] border-l border-stone-200 p-5 flex flex-col justify-center items-center text-center shrink-0 z-30 xl:static absolute right-0 top-0 bottom-0 shadow-2xl xl:shadow-none">
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="absolute top-2.5 right-2.5 p-1 text-stone-500 hover:text-stone-900 rounded"
            title="Hide inspector"
          >
            <X className="w-4 h-4" />
          </button>
        )}
        <div className="text-sm font-serif font-semibold text-stone-800">World Inspector</div>
        <p className="mt-1.5 text-xs text-stone-500 leading-relaxed max-w-[230px]">
          Click any tile, building, villager, or clan on the map to inspect its life, temperament,
          relations, and family tree.
        </p>
      </aside>
    );
  }

  return (
    <aside className="w-[304px] bg-[#faf8f5] border-l border-stone-200 flex flex-col shrink-0 z-30 h-full overflow-hidden xl:static absolute right-0 top-0 bottom-0 shadow-2xl xl:shadow-none">
      <div className="px-4 py-2.5 border-b border-stone-200 bg-white flex items-center justify-between shrink-0">
        <span className="text-xs font-semibold text-stone-700 capitalize">
          {selection.kind === 'battle' ? 'Battle Report' : `${selection.kind} Inspector`}
        </span>
        <button
          type="button"
          onClick={() => {
            if (onClose) onClose();
            else onSelect(null);
          }}
          className="p-1 text-stone-500 hover:text-stone-900 rounded"
          title="Close inspector"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {selection.kind === 'tile' && (() => {
          const tile = world.grid[selection.r]?.[selection.c];
          if (!tile) return null;
          const tInfo = TERRAIN_INFO[tile.terrain];
          const owner = tile.ownerClanId ? world.clans[tile.ownerClanId] : null;
          const settlement = tile.settlementId ? world.settlements[tile.settlementId] : null;
          const bld = tile.building;
          const bSpec = bld ? BUILDINGS[bld.type] : null;
          const movement = tileMoveCost(world, tile.r, tile.c, { moverClanId: owner?.id });
          const nearbyPeople = Object.values(world.people).filter(
            (p) => p.alive && Math.hypot(p.pos.r - tile.r, p.pos.c - tile.c) <= 1.2
          );

          return (
            <div className="space-y-4">
              <div>
                <div className="text-base font-serif font-semibold text-stone-900">
                  {tInfo.label} ({tile.r}, {tile.c})
                </div>
                <div className="text-xs text-stone-500 mt-0.5">
                  Elevation {tile.elevation} · Defense +{tInfo.defenseBonus}% · {Number.isFinite(movement) ? `Move cost ${movement}` : 'Blocked on foot'}
                </div>
                <p className="text-xs text-stone-600 mt-2 leading-relaxed">{tInfo.description}</p>
              </div>

              {tile.resource && (
                <div className="p-3 bg-white border border-stone-200 rounded space-y-1">
                  <div className="text-xs font-semibold text-stone-800">Natural Resource</div>
                  <div className="text-xs text-stone-700 flex justify-between font-mono tabular-nums">
                    <span>{RESOURCE_INFO[tile.resource].label}</span>
                    <span>{tile.resourceAmount}% richness</span>
                  </div>
                </div>
              )}

              {owner && (
                <div className="p-3 bg-white border border-stone-200 rounded space-y-2">
                  <div className="text-xs font-semibold text-stone-800">Territory</div>
                  <button
                    type="button"
                    onClick={() => onSelect({ kind: 'clan', clanId: owner.id })}
                    className="w-full flex items-center justify-between text-left hover:bg-stone-50 p-1 rounded"
                  >
                    <span className="flex items-center gap-2 text-xs font-semibold text-stone-900">
                      <ClanEmblem emblems={owner.unionEmblems} emblem={owner.emblem} color={owner.color} size={13} />
                      <span>{owner.name}</span>
                    </span>
                    <span className="text-xs text-amber-700">Inspect Clan →</span>
                  </button>
                  {settlement && (
                    <div className="text-[11px] text-stone-500">
                      Part of {settlement.name} ({settlement.stage})
                    </div>
                  )}
                </div>
              )}

              {bld && bSpec && (
                <div className="p-3 bg-white border border-stone-200 rounded space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-stone-900">
                      {bld.type === 'wall'
                        ? WALL_TIERS[(bld.wallTier || 1) as 1 | 2 | 3 | 4].name
                        : `${bld.wallTier === 2 ? 'Stone ' : ''}${bSpec.label}`}
                    </span>
                    <span className="text-xs font-mono text-stone-500 capitalize">
                      {bld.breached ? 'Breached' : bld.stage}
                    </span>
                  </div>
                  <p className="text-xs text-stone-600">
                    {bld.type === 'wall'
                      ? WALL_TIERS[(bld.wallTier || 1) as 1 | 2 | 3 | 4].description
                      : bSpec.description}
                  </p>
                  {bld.stage !== 'complete' && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-mono tabular-nums text-amber-800">
                        <span>Construction</span>
                        <span>{Math.round(bld.progress)}%</span>
                      </div>
                      <div className="h-1.5 bg-stone-200 rounded overflow-hidden">
                        <div
                          className="h-full bg-amber-600"
                          style={{ width: `${Math.round(bld.progress)}%` }}
                        />
                      </div>
                    </div>
                  )}
                  {['wall', 'gatehouse', 'watchtower'].includes(bld.type) && bld.stage === 'complete' && (() => {
                    const upg = canUpgradeWall(world, tile.r, tile.c, false);
                    const tier = (bld.wallTier || 1) as 1 | 2 | 3 | 4;
                    return (
                      <div className="pt-2 border-t border-stone-100 space-y-2">
                        <div className="flex justify-between text-[11px] font-mono tabular-nums text-stone-600">
                          <span>{bld.type === 'watchtower' ? `Arrow range ${2 + tier + (tile.terrain === 'hills' ? 1 : 0)}` :
                            bld.type === 'gatehouse' ? 'Clan-only gate' : `Defense +${WALL_TIERS[tier].defenseBonus}`}</span>
                          <span>HP {Math.max(0, Math.round(bld.hp))}/{bld.maxHp}</span>
                        </div>
                        {bld.hp < bld.maxHp && <p className="text-xs text-amber-800">{bld.breached ? 'Breached · builders can restore it' : 'Damaged · builders can repair it'}</p>}
                        {onUpgradeWall && upg.nextTier && (
                          <button
                            type="button"
                            onClick={() => onUpgradeWall(tile.r, tile.c)}
                            className="w-full py-1.5 px-2.5 text-xs font-semibold rounded bg-amber-700 hover:bg-amber-800 text-white transition-colors"
                          >
                            Upgrade to {bld.type === 'wall' ? WALL_TIERS[upg.nextTier].name : `Stone ${bSpec.label}`}
                          </button>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}

              {!bld && (tile.terrain === 'forest' || tile.terrain === 'marsh') && (
                <div className="p-3 bg-white border border-stone-200 rounded space-y-2">
                  <div className="text-xs font-semibold text-stone-800 flex items-center gap-1.5">
                    <Axe className="w-3.5 h-3.5 text-amber-700" />
                    <span>{tile.terrain === 'forest' ? 'Clear Woodland' : 'Drain Marshland'}</span>
                  </div>
                  {tile.clearingTask ? (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px] font-mono tabular-nums text-emerald-800">
                        <span>Clearing in progress</span>
                        <span>{Math.round(tile.clearingTask.progress)}%</span>
                      </div>
                      <div className="h-1.5 bg-stone-200 rounded overflow-hidden">
                        <div
                          className="h-full bg-emerald-600"
                          style={{ width: `${Math.round(tile.clearingTask.progress)}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    onIssueClearLand && (
                      <button
                        type="button"
                        onClick={() => onIssueClearLand(tile.r, tile.c)}
                        className="w-full py-1.5 px-2.5 text-xs font-semibold rounded bg-emerald-700 hover:bg-emerald-800 text-white transition-colors"
                      >
                        {tile.terrain === 'forest'
                          ? 'Clear Forest for Timber'
                          : 'Drain Marsh (8 wood)'}
                      </button>
                    )
                  )}
                </div>
              )}

              {nearbyPeople.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-stone-700">
                    Folk Nearby ({nearbyPeople.length})
                  </div>
                  <div className="space-y-1">
                    {nearbyPeople.slice(0, 8).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onSelect({ kind: 'person', personId: p.id })}
                        className="w-full px-2.5 py-1.5 bg-white border border-stone-200 hover:border-stone-400 rounded flex items-center justify-between text-xs"
                      >
                        <span className="font-medium text-stone-900">{p.name}</span>
                        <span className="text-stone-500 capitalize">
                          {p.job} · {p.age}y
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {selection.kind === 'clan' && (() => {
          const clan = world.clans[selection.clanId];
          if (!clan) return null;
          const members = getClanPeople(world, clan.id);
          const leader = clan.leaderId ? world.people[clan.leaderId] : null;
          const settlements = Object.values(world.settlements).filter((s) => s.clanId === clan.id);
          const housing = countClanHousing(world, clan.id);
          const otherClans = Object.values(world.clans).filter(
            (c) => c.alive && c.id !== clan.id
          );

          return (
            <div className="space-y-4">
              {/* Clan Header */}
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ClanEmblem emblems={clan.unionEmblems} emblem={clan.emblem} color={clan.color} size={20} />
                  <div className="min-w-0">
                    <h3 className="text-base font-serif font-semibold text-stone-900 truncate">
                      {clan.name}
                    </h3>
                    <div className="text-xs text-stone-500">
                      {clan.culture.wayOfLife} · {clan.culture.government} · {clan.culture.values}
                    </div>
                  </div>
                </div>
                {clan.alive && (
                  <button
                    type="button"
                    onClick={() => onToggleSelfBuild(clan.id)}
                    className={`px-2 py-1 text-[11px] font-medium rounded border shrink-0 ${
                      clan.selfBuild
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        : 'bg-stone-100 text-stone-700 border-stone-300'
                    }`}
                  >
                    Self-build: {clan.selfBuild ? 'On' : 'Off'}
                  </button>
                )}
              </div>

              {/* Clan Sub-tabs */}
              <div className="flex gap-1 p-0.5 bg-stone-200/70 rounded">
                {(
                  [
                    ['overview', 'Overview'],
                    ['economy', 'Economy'],
                    ['relations', 'Relations'],
                    ['people', `Folk (${members.length})`],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setClanTab(k)}
                    className={`flex-1 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      clanTab === k ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>

              {clanTab === 'overview' && (() => {
                const wTier = WEAPON_TIERS[clan.weaponTier || 0] || WEAPON_TIERS[0];
                return (
                <div className="space-y-4">
                  <StoryBanner world={world} compact />
                  {/* Leader + Housing */}
                  <div className="p-3 bg-white border border-stone-200 rounded space-y-2 text-xs">
                    <div className="flex justify-between">
                      <span className="text-stone-500">Ruler</span>
                      {leader ? (
                        <button
                          type="button"
                          onClick={() => onSelect({ kind: 'person', personId: leader.id })}
                          className="font-semibold text-amber-800 hover:underline"
                        >
                          {leader.name} ({leader.notableTitle || 'Chief'}) →
                        </button>
                      ) : (
                        <span className="text-stone-400">None</span>
                      )}
                    </div>
                    <div className="flex justify-between">
                      <span className="text-stone-500">Era</span>
                      <span className="font-semibold text-stone-800">{eraOf(clan)} · {ERA_NAMES[eraOf(clan)]}</span>
                    </div>
                    {eraOf(clan) < 4 && (
                      <div className="flex justify-between gap-3">
                        <span className="text-stone-500 shrink-0">Next era</span>
                        <span className="text-right text-stone-700">{nextEraProblem(world, clan) ?? 'Ready at the next season'}</span>
                      </div>
                    )}
                    <div className="flex justify-between font-mono tabular-nums">
                      <span className="text-stone-500 font-sans">Population / Beds</span>
                      <span className="text-stone-900">
                        {members.length} / {housing}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-stone-500">Arsenal Tier</span>
                      <span className="font-semibold text-stone-900">{wTier.name}</span>
                    </div>
                    <div className="flex justify-between font-mono tabular-nums">
                      <span className="text-stone-500 font-sans">Reputation</span>
                      <span className="text-stone-900">
                        {clan.reputation >= 0 ? `+${clan.reputation}` : clan.reputation}
                      </span>
                    </div>
                    {!!clan.relics?.length && (
                      <div className="flex justify-between gap-3">
                        <span className="text-stone-500 shrink-0">Relics</span>
                        <span className="text-right text-stone-700">{clan.relics.join(', ')}</span>
                      </div>
                    )}
                  </div>

                  {clan.reflection && (
                    <div className="rounded-lg border border-stone-200 bg-stone-50 p-2.5 text-xs">
                      <div className="mb-1 flex items-center justify-between">
                        <span className="font-semibold text-stone-700">Reflection on Year {clan.reflection.year}</span>
                        <span className="font-mono text-[10px] uppercase text-stone-500">
                          {clan.reflection.mood} · {clan.reflection.priority}{clan.reflection.source === 'claude' ? ' · Claude' : ''}
                        </span>
                      </div>
                      <p className="italic leading-snug text-stone-700">{clan.reflection.reflection}</p>
                    </div>
                  )}

                  {/* Clan Thinking (Top 3 Goals) */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-stone-800">
                      Clan Thinking (Top Priorities)
                    </div>
                    {clan.thinking.length === 0 ? (
                      <div className="text-xs text-stone-500">Evaluating seasonal priorities...</div>
                    ) : (
                      <div className="space-y-1.5">
                        {clan.thinking.map((item, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 bg-white border border-stone-200 rounded space-y-0.5"
                          >
                            <div className="text-xs font-semibold text-stone-900">
                              {idx + 1}. {item.goal}
                            </div>
                            <div className="text-[11px] text-stone-600 leading-snug">
                              {item.reason}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Temperament */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-stone-800">Temperament</div>
                    <div className="space-y-1.5 bg-white border border-stone-200 rounded p-3">
                      {(
                        [
                          ['Aggression', clan.temperament.aggression],
                          ['Ambition', clan.temperament.ambition],
                          ['Loyalty', clan.temperament.loyalty],
                          ['Openness', clan.temperament.openness],
                          ['Piety', clan.temperament.piety],
                          ['Industry', clan.temperament.industry],
                          ['Cunning', clan.temperament.cunning],
                        ] as const
                      ).map(([lbl, val]) => (
                        <div key={lbl} className="space-y-0.5">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-stone-600">{lbl}</span>
                            <span className="font-mono tabular-nums text-stone-800">{val}</span>
                          </div>
                          <div className="h-1.5 bg-stone-100 rounded overflow-hidden">
                            <div
                              className="h-full bg-amber-700"
                              style={{ width: `${val}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Settlements */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-stone-800">
                      Settlements ({settlements.length})
                    </div>
                    {settlements.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onJumpToCell(s.centerR, s.centerC)}
                        className="w-full p-2 bg-white border border-stone-200 hover:border-stone-400 rounded flex justify-between items-center text-xs"
                      >
                        <span className="font-medium text-stone-900">
                          {s.name} {s.isCapital ? '(Capital)' : ''}
                        </span>
                        <span className="text-stone-500">{s.stage}</span>
                      </button>
                    ))}
                  </div>
                </div>
                );
              })()}

              {clanTab === 'economy' && (() => {
                const tierIdx = clan.weaponTier || 0;
                const wTier = WEAPON_TIERS[tierIdx] || WEAPON_TIERS[0];
                const nextTier = WEAPON_TIERS[tierIdx + 1];
                return (
                <div className="space-y-4">
                  {/* Recharts 10-Year Bar Chart for Food, Wood, Gold Reserves */}
                  <Suspense fallback={chartFallback}>
                    <ClanReservesBarChart
                      clan={clan}
                      currentYear={world.year}
                      currentPop={members.length}
                    />
                  </Suspense>

                  {/* Current Treasury & Stores */}
                  <div className="space-y-1.5">
                    <div className="text-xs font-semibold text-stone-800">Current Treasury & Stores</div>
                    <div className="grid grid-cols-4 gap-1.5 text-center">
                      {(Object.keys(clan.stockpile) as (keyof typeof clan.stockpile)[]).map(
                        (res) => (
                          <div
                            key={res}
                            className="p-1.5 bg-white border border-stone-200 rounded"
                          >
                            <div className="text-[10px] text-stone-500 capitalize">{res}</div>
                            <div className="text-xs font-mono tabular-nums font-semibold text-stone-900">
                              {Math.floor(clan.stockpile[res])}
                            </div>
                          </div>
                        )
                      )}
                    </div>
                  </div>

                  {/* Arsenal & Weapon Development */}
                  <div className="p-3 bg-white border border-stone-200 rounded space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-stone-800 inline-flex items-center gap-1.5">
                        <Swords className="w-3.5 h-3.5 text-amber-700" />
                        <span>Weaponry & Armament</span>
                      </span>
                      <span className="font-mono tabular-nums text-[11px] font-semibold text-emerald-700">
                        +{wTier.bonusPct}% Strength
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-stone-900">
                      Tier {tierIdx}: {wTier.name}
                    </div>
                    <p className="text-[11px] text-stone-600 leading-snug">{wTier.summary}</p>
                    {nextTier ? (
                      <div className="space-y-1 pt-1">
                        <div className="flex justify-between text-[11px] text-stone-600 font-mono tabular-nums">
                          <span className="font-sans">Developing {nextTier.name}</span>
                          <span>{Math.min(100, Math.round(clan.weaponProgress || 0))}%</span>
                        </div>
                        <div className="h-1.5 bg-stone-100 rounded overflow-hidden">
                          <div
                            className="h-full bg-amber-600"
                            style={{ width: `${Math.min(100, Math.round(clan.weaponProgress || 0))}%` }}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] font-medium text-amber-800">
                        Masterwork arsenal forged — maximum tier reached.
                      </div>
                    )}
                  </div>

                  {/* 10-Year Population & Output Chart */}
                  <Suspense fallback={chartFallback}>
                    <ClanTrendsChart
                      clan={clan}
                      currentYear={world.year}
                      currentPop={members.length}
                    />
                  </Suspense>
                </div>
                );
              })()}

              {clanTab === 'relations' && (
                <div className="space-y-2.5">
                  {(world.landDisputes ?? []).filter((d) => d.status === 'open' && (d.claimantId === clan.id || d.ownerId === clan.id)).map((d) => {
                    const claimant = world.clans[d.claimantId], owner = world.clans[d.ownerId];
                    if (!claimant || !owner) return null;
                    const s = scoreDispute(world, d);
                    const left = Math.max(0, 30 - (world.totalDays - d.day));
                    const btn = 'flex-1 px-2 py-1.5 rounded text-[11px] font-semibold border disabled:opacity-40 disabled:cursor-not-allowed';
                    return (
                      <div key={d.id} className="p-3 bg-amber-50 border border-amber-300 rounded space-y-2" data-testid="land-dispute">
                        <div className="text-xs font-bold text-amber-900">Land dispute: {claimant.name} and {owner.name}</div>
                        <div className="text-[11px] text-stone-700">
                          {owner.name}&apos;s land stands in the way of {claimant.name}&apos;s {d.aim === 'road' ? 'road toward the Realm Goal' : 'town plan'}.
                          {' '}{claimant.name} decides in {left} day{left === 1 ? '' : 's'} unless you choose for them.
                        </div>
                        <div className="flex gap-1.5">
                          <button type="button" className={`${btn} bg-white border-emerald-400 text-emerald-800 hover:bg-emerald-50`}
                            title={`Offer goods for the land (score ${s.negotiate.toFixed(2)})`}
                            onClick={() => onResolveDispute?.(d.id, 'negotiate')}>Land Pact</button>
                          <button type="button" className={`${btn} bg-white border-rose-400 text-rose-800 hover:bg-rose-50`}
                            disabled={s.marriage === null}
                            title={s.marriage === null ? 'No unmarried adult on both sides' : `Wed the clans and open the border (score ${s.marriage.toFixed(2)})`}
                            onClick={() => onResolveDispute?.(d.id, 'marriage')}>Blood Pact</button>
                          <button type="button" className={`${btn} bg-white border-red-500 text-red-800 hover:bg-red-50`}
                            title={s.war === null ? `The clan would not choose war: ${s.gateReason}. You can still send them.` : `March to take the land (score ${s.war.toFixed(2)})`}
                            onClick={() => onResolveDispute?.(d.id, 'war')}>Border Siege</button>
                        </div>
                      </div>
                    );
                  })}
                  {otherClans.length === 0 ? (
                    <div className="text-xs text-stone-500">No other living clans in the world.</div>
                  ) : (
                    otherClans.map((other) => {
                      const rel = getRelation(world, clan.id, other.id);
                      const stateColor =
                        rel.state === 'allied' || rel.state === 'friendly'
                          ? 'text-emerald-700'
                          : rel.state === 'war' || rel.state === 'blood_feud'
                            ? 'text-red-700'
                            : rel.state === 'tense' || rel.state === 'rival'
                              ? 'text-amber-700'
                              : 'text-stone-600';

                      return (
                        <div
                          key={other.id}
                          className="p-3 bg-white border border-stone-200 rounded space-y-2"
                        >
                          <div className="flex items-center justify-between">
                            <button
                              type="button"
                              onClick={() => onSelect({ kind: 'clan', clanId: other.id })}
                              className="flex items-center gap-2 font-semibold text-xs text-stone-900 hover:underline"
                            >
                              <ClanEmblem emblems={other.unionEmblems} emblem={other.emblem} color={other.color} size={12} />
                              <span>{other.name}</span>
                            </button>
                            <div className="text-right">
                              <span className={`text-xs font-semibold ${stateColor}`}>
                                {getDiplomaticLabel(rel.state)}
                              </span>
                              <span className="ml-1.5 text-xs font-mono tabular-nums text-stone-700">
                                ({rel.opinion >= 0 ? `+${rel.opinion}` : rel.opinion})
                              </span>
                            </div>
                          </div>

                          {rel.treaties.length > 0 && (
                            <div className="text-[11px] text-emerald-800 bg-emerald-50 px-2 py-1 rounded">
                              Treaties:{' '}
                              {rel.treaties
                                .map((t) => `${t.type} (${t.durationSeasons}s left)`)
                                .join(', ')}
                            </div>
                          )}

                          {rel.reasons.length > 0 && (
                            <div className="space-y-0.5 pt-1 border-t border-stone-100">
                              {rel.reasons.map((r, idx) => (
                                <div
                                  key={idx}
                                  className="flex justify-between text-[11px] text-stone-600"
                                >
                                  <span>{r.label}</span>
                                  <span
                                    className={`font-mono tabular-nums ${
                                      r.delta >= 0 ? 'text-emerald-700' : 'text-red-700'
                                    }`}
                                  >
                                    {r.delta >= 0 ? `+${r.delta}` : r.delta}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {clanTab === 'people' && (
                <div className="space-y-1.5">
                  {members
                    .sort((a, b) => Number(b.isNotable) - Number(a.isNotable) || b.age - a.age)
                    .map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onSelect({ kind: 'person', personId: p.id })}
                        className="w-full p-2 bg-white border border-stone-200 hover:border-stone-400 rounded flex items-center justify-between text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-stone-900 truncate">
                            {p.name}
                          </span>
                          {p.isNotable && (
                            <Sparkles className="w-3 h-3 text-amber-600 shrink-0" />
                          )}
                        </div>
                        <span className="text-stone-500 capitalize shrink-0">
                          {p.job} · {p.age}y
                        </span>
                      </button>
                    ))}
                </div>
              )}
            </div>
          );
        })()}

        {selection.kind === 'person' && (() => {
          const person = world.people[selection.personId];
          if (!person) return null;
          const clan = world.clans[person.clanId];
          const partner = person.partnerId ? world.people[person.partnerId] : null;
          const parents = person.parents?.map((id) => world.people[id]).filter(Boolean) || [];
          const children = person.childrenIds.map((id) => world.people[id]).filter(Boolean);
          const isFollowing = followPersonId === person.id;

          return (
            <div className="space-y-4">
              {/* Person Header */}
              <div className="flex items-start gap-3">
                <PersonPortrait person={person} clanColor={clan?.color || '#57534e'} size={56} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h3 className="text-base font-serif font-semibold text-stone-900 truncate">
                      {person.name}
                    </h3>
                    {person.isNotable && (
                      <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    )}
                  </div>
                  <div className="text-xs text-stone-600 capitalize">
                    {person.notableTitle || person.job} · Age {person.age} ({person.gender})
                  </div>
                  {clan && (
                    <button
                      type="button"
                      onClick={() => onSelect({ kind: 'clan', clanId: clan.id })}
                      className="text-xs font-medium text-amber-800 hover:underline mt-0.5"
                    >
                      Clan {clan.name}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {onOpenPersonProfile && (
                  <button
                    type="button"
                    onClick={() => onOpenPersonProfile(person.id)}
                    className="flex-1 py-1.5 px-3 rounded text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white transition-colors"
                  >
                    Open Full Profile
                  </button>
                )}
                {person.alive && (
                  <button
                    type="button"
                    onClick={() => onToggleFollow(person.id)}
                    className={`py-1.5 px-3 rounded text-xs font-semibold border flex items-center justify-center gap-1.5 transition-colors ${
                      onOpenPersonProfile ? 'shrink-0' : 'w-full'
                    } ${
                      isFollowing
                        ? 'bg-stone-900 text-white border-stone-900'
                        : 'bg-white text-stone-800 border-stone-300 hover:border-stone-500'
                    }`}
                    title={isFollowing ? 'Stop following' : 'Follow / Possess'}
                  >
                    {isFollowing ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{onOpenPersonProfile ? (isFollowing ? 'Following' : 'Follow') : isFollowing ? 'Stop Following' : 'Follow / Possess'}</span>
                  </button>
                )}
              </div>
              {!person.alive && (
                <div className="p-2.5 bg-stone-200/70 rounded text-xs text-stone-700">
                  Deceased · {person.deathInfo?.season} Year {person.deathInfo?.year} (
                  {person.deathInfo?.cause})
                </div>
              )}

              {/* Traits & Mood */}
              <div className="p-3 bg-white border border-stone-200 rounded space-y-2.5">
                <div className="text-xs text-stone-700">
                  <span className="text-stone-500">Traits: </span>
                  <span className="font-semibold text-stone-900">
                    {person.traits.join(' · ')}
                  </span>
                </div>
                <div className="text-xs text-stone-700">
                  <span className="text-stone-500">Mood: </span>
                  <span className="text-stone-900">{person.moodReason}</span>
                </div>

                <div className="space-y-1.5 pt-1">
                  {[
                    ['Health', person.health, 'bg-emerald-600'],
                    ['Happiness', person.happiness, 'bg-amber-500'],
                    ['Hunger', person.hunger, 'bg-red-600'],
                  ].map(([lbl, val, col]) => (
                    <div key={String(lbl)} className="space-y-0.5">
                      <div className="flex justify-between text-[11px] font-mono tabular-nums">
                        <span className="font-sans text-stone-600">{lbl}</span>
                        <span>{Math.round(Number(val))}%</span>
                      </div>
                      <div className="h-1.5 bg-stone-100 rounded overflow-hidden">
                        <div
                          className={`h-full ${col}`}
                          style={{ width: `${Math.round(Number(val))}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Family Tree */}
              <div className="p-3 bg-white border border-stone-200 rounded space-y-2">
                <div className="text-xs font-semibold text-stone-800 flex items-center gap-1.5">
                  <Heart className="w-3.5 h-3.5 text-rose-600" />
                  <span>Family Tree</span>
                </div>
                <div className="space-y-1.5 text-xs">
                  <div className="text-stone-500">
                    Parents:{' '}
                    {parents.length > 0 ? (
                      parents.map((pr, idx) => (
                        <React.Fragment key={pr.id}>
                          {idx > 0 && ', '}
                          <button
                            type="button"
                            onClick={() => onSelect({ kind: 'person', personId: pr.id })}
                            className="text-amber-800 hover:underline font-medium"
                          >
                            {pr.name}
                          </button>
                        </React.Fragment>
                      ))
                    ) : (
                      <span className="text-stone-400">Founding generation</span>
                    )}
                  </div>
                  <div className="text-stone-500">
                    Partner:{' '}
                    {partner ? (
                      <button
                        type="button"
                        onClick={() => onSelect({ kind: 'person', personId: partner.id })}
                        className="text-amber-800 hover:underline font-medium"
                      >
                        {partner.name} {partner.alive ? '' : '(late)'}
                      </button>
                    ) : (
                      <span className="text-stone-400">Unmarried</span>
                    )}
                  </div>
                  <div className="text-stone-500">
                    Children:{' '}
                    {children.length > 0 ? (
                      children.map((ch, idx) => (
                        <React.Fragment key={ch.id}>
                          {idx > 0 && ', '}
                          <button
                            type="button"
                            onClick={() => onSelect({ kind: 'person', personId: ch.id })}
                            className="text-amber-800 hover:underline font-medium"
                          >
                            {ch.name} ({ch.age}y)
                          </button>
                        </React.Fragment>
                      ))
                    ) : (
                      <span className="text-stone-400">None</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Relationships */}
              {person.relationships.length > 0 && (
                <div className="p-3 bg-white border border-stone-200 rounded space-y-1.5">
                  <div className="text-xs font-semibold text-stone-800">Bonds & Rivalries</div>
                  {person.relationships.map((r, i) => {
                    const target = world.people[r.targetId];
                    if (!target) return null;
                    return (
                      <button
                        key={i}
                        type="button"
                        onClick={() => onSelect({ kind: 'person', personId: target.id })}
                        className="w-full flex justify-between text-xs py-0.5 hover:underline"
                      >
                        <span className="text-stone-800">{target.name}</span>
                        <span className="text-stone-500 capitalize">{r.type}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Life History */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-stone-800">Life History</div>
                <ul className="space-y-1 bg-white border border-stone-200 rounded p-3 text-xs text-stone-700">
                  {person.history.map((entry, idx) => (
                    <li key={idx} className="leading-snug">
                      {entry}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          );
        })()}

        {selection.kind === 'battle' && (() => {
          const rep = world.battleReports.find((b) => b.id === selection.reportId);
          if (!rep) return null;
          const att = world.clans[rep.attackerClanId];
          const def = world.clans[rep.defenderClanId];
          const winner = rep.winnerClanId ? world.clans[rep.winnerClanId] : null;

          return (
            <div className="space-y-4">
              <div>
                <div className="flex items-center gap-2 text-red-800">
                  <Swords className="w-4 h-4" />
                  <h3 className="text-base font-serif font-semibold text-stone-900">{rep.name}</h3>
                </div>
                <div className="text-xs text-stone-500 mt-0.5 font-mono tabular-nums">
                  {rep.season} · Year {rep.year} · Day {rep.day}
                </div>
              </div>

              <div className="p-3 bg-white border border-stone-200 rounded space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-stone-500">Attackers</span>
                  <span className="font-semibold text-stone-900">
                    {att?.name} ({rep.attackerCount})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-500">Defenders</span>
                  <span className="font-semibold text-stone-900">
                    {def?.name} ({rep.defenderCount})
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-stone-100">
                  <span className="text-stone-500">Victor</span>
                  <span className="font-semibold text-emerald-800 inline-flex items-center gap-1">
                    <Shield className="w-3 h-3" />
                    {winner?.name || 'Draw'}
                  </span>
                </div>
                <div className="text-stone-700 pt-1">{rep.lootSummary}</div>
                {onOpenBattleReport && (
                  <button
                    type="button"
                    onClick={() => onOpenBattleReport(rep.id)}
                    className="w-full mt-2 py-1.5 px-3 text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white rounded transition-colors"
                  >
                    Open Full Battle Report
                  </button>
                )}
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-stone-800">
                  Named Casualties ({rep.attackerCasualties.length + rep.defenderCasualties.length})
                </div>
                {rep.attackerCasualties.length === 0 && rep.defenderCasualties.length === 0 ? (
                  <div className="text-xs text-stone-500">No fatalities recorded.</div>
                ) : (
                  <div className="space-y-2">
                    {rep.attackerCasualties.length > 0 && (
                      <div className="p-2.5 bg-white border border-stone-200 rounded">
                        <div className="text-[11px] font-semibold text-stone-600 mb-1">
                          {att?.name} Fallen
                        </div>
                        {rep.attackerCasualties.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => onSelect({ kind: 'person', personId: c.id })}
                            className="block text-xs text-red-800 hover:underline"
                          >
                            {c.name} ({c.role})
                          </button>
                        ))}
                      </div>
                    )}
                    {rep.defenderCasualties.length > 0 && (
                      <div className="p-2.5 bg-white border border-stone-200 rounded">
                        <div className="text-[11px] font-semibold text-stone-600 mb-1">
                          {def?.name} Fallen
                        </div>
                        {rep.defenderCasualties.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => onSelect({ kind: 'person', personId: c.id })}
                            className="block text-xs text-red-800 hover:underline"
                          >
                            {c.name} ({c.role})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })()}
      </div>
    </aside>
  );
};
