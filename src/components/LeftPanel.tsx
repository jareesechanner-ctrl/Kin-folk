import React, { useState } from 'react';
import {
  Axe,
  Building2,
  Droplets,
  Flame,
  Hammer,
  Heart,
  Mountain,
  MousePointer,
  PanelLeftClose,
  Pickaxe,
  ShieldAlert,
  Sparkles,
  Swords,
  Trees,
} from 'lucide-react';
import { BUILDING_LIST, MAX_CLANS, RESOURCE_INFO } from '../sim/constants';
import { getRelation } from '../sim/diplomacy';
import { getClanPeople } from '../sim/people';
import {
  BuildingType,
  CreatorToolMode,
  ResourceType,
  SelectionTarget,
  WorldState,
} from '../sim/types';
import { ClanEmblem } from './ClanEmblem';

interface LeftPanelProps {
  world: WorldState;
  tool: CreatorToolMode;
  selection: SelectionTarget;
  onSetTool: (tool: CreatorToolMode) => void;
  onSelectClan: (clanId: string) => void;
  onToggleSelfBuild: (clanId: string) => void;
  onJumpToClan: (clanId: string) => void;
  onWatchLocation: (r: number, c: number) => void;
  onSelectBattle: (reportId: string) => void;
  onCreatorAction: (
    action:
      | { kind: 'inspire'; clanId: string }
      | { kind: 'bless'; clanId: string }
      | { kind: 'plague'; clanId: string }
      | { kind: 'discord'; clanA: string; clanB: string }
      | { kind: 'relation'; clanA: string; clanB: string; state: 'war' | 'peace' | 'alliance' }
      | { kind: 'marriage'; personA: string; personB: string }
      | { kind: 'dynastic_union'; clanA: string; clanB: string }
      | { kind: 'spawn'; clanId: string; role: 'hero' | 'villain' }
  ) => void;
  onOpenFoundClan: () => void;
  onClose?: () => void;
}

export const LeftPanel: React.FC<LeftPanelProps> = ({
  world,
  tool,
  selection,
  onSetTool,
  onSelectClan,
  onToggleSelfBuild,
  onJumpToClan,
  onWatchLocation,
  onSelectBattle,
  onCreatorAction,
  onOpenFoundClan,
  onClose,
}) => {
  const [tab, setTab] = useState<'clans' | 'creator'>('clans');
  const clans = Object.values(world.clans);
  const aliveClans = clans.filter((c) => c.alive);

  const [buildClanId, setBuildClanId] = useState<string>(() => aliveClans[0]?.id || '');
  const [powerClanA, setPowerClanA] = useState<string>(() => aliveClans[0]?.id || '');
  const [powerClanB, setPowerClanB] = useState<string>(() => aliveClans[1]?.id || aliveClans[0]?.id || '');
  const [brideId, setBrideId] = useState<string>('');
  const [groomId, setGroomId] = useState<string>('');

  const effectiveBuildClan = world.clans[buildClanId]?.alive ? buildClanId : aliveClans[0]?.id || '';
  const effectiveClanA = world.clans[powerClanA]?.alive ? powerClanA : aliveClans[0]?.id || '';
  const effectiveClanB = world.clans[powerClanB]?.alive
    ? powerClanB
    : aliveClans[1]?.id || aliveClans[0]?.id || '';

  const adultsA = getClanPeople(world, effectiveClanA).filter((p) => p.age >= 16);
  const adultsB = getClanPeople(world, effectiveClanB).filter((p) => p.age >= 16);

  return (
    <aside className="w-[280px] bg-[#faf8f5] border-r border-stone-200 flex flex-col shrink-0 z-30 h-full overflow-hidden xl:static absolute left-0 top-0 bottom-0 shadow-2xl xl:shadow-none">
      {/* Segmented Panel Tabs + Collapse Button */}
      <div className="p-2 border-b border-stone-200 bg-white flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => {
            setTab('clans');
            onSetTool({ kind: 'inspect' });
          }}
          className={`flex-1 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
            tab === 'clans'
              ? 'bg-stone-900 text-white'
              : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
          }`}
        >
          Clans ({aliveClans.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('creator')}
          className={`flex-1 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap ${
            tab === 'creator'
              ? 'bg-amber-700 text-white'
              : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
          }`}
        >
          Creator Powers
        </button>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-stone-500 hover:text-stone-900 hover:bg-stone-100 rounded shrink-0"
            title="Hide Clans & Powers panel"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {tab === 'clans' ? (
        <div className="flex-1 overflow-y-auto divide-y divide-stone-200">
          <div className="p-3 space-y-2.5">
            {clans.map((clan) => {
              const members = getClanPeople(world, clan.id);
              const avgHappy =
                members.length > 0
                  ? Math.round(members.reduce((s, p) => s + p.happiness, 0) / members.length)
                  : 0;
              const moodText =
                !clan.alive
                  ? 'Fallen'
                  : avgHappy >= 70
                    ? 'Jubilant'
                    : avgHappy >= 52
                      ? 'Content'
                      : avgHappy >= 36
                        ? 'Restless'
                        : 'Desperate';

              const warTargets = aliveClans
                .filter(
                  (o) =>
                    o.id !== clan.id &&
                    ['war', 'blood_feud'].includes(getRelation(world, clan.id, o.id).state)
                )
                .map((o) => o.name);

              const isSelected = selection?.kind === 'clan' && selection.clanId === clan.id;

              return (
                <div
                  key={clan.id}
                  className={`p-2.5 rounded border transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-white border-stone-900 shadow-sm'
                      : 'bg-white/75 border-stone-200 hover:border-stone-400'
                  } ${!clan.alive ? 'opacity-55' : ''}`}
                  onClick={() => {
                    onSelectClan(clan.id);
                    onJumpToClan(clan.id);
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {clan.alive && <ClanEmblem emblems={clan.unionEmblems} emblem={clan.emblem} color={clan.color} size={14} />}
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-stone-900 truncate">
                          {clan.name}
                        </div>
                        <div className="text-[11px] text-stone-500 truncate">
                          {clan.culture.wayOfLife} · {clan.culture.government}
                        </div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-mono tabular-nums font-semibold text-stone-800">
                        {members.length} folk
                      </div>
                      <div className="text-[11px] text-stone-500">
                        {moodText} ({avgHappy})
                      </div>
                    </div>
                  </div>

                  <div className="mt-2 space-y-1">
                    <div className="flex justify-between text-[11px] text-stone-600">
                      <span>Realm Share</span><span>{(clan.realmShare ?? 0).toFixed(1)}%</span>
                    </div>
                    <div role="progressbar" aria-label={`${clan.name} realm share`} aria-valuenow={clan.realmShare ?? 0}
                      className="h-1.5 rounded bg-stone-200 overflow-hidden">
                      <div className="h-full" style={{ width: `${clan.realmShare ?? 0}%`, backgroundColor: clan.color }} />
                    </div>
                  </div>

                  <div className="mt-2 pt-2 border-t border-stone-100 flex items-center justify-between gap-2 text-[11px]">
                    <span
                      className={`truncate font-medium ${
                        warTargets.length > 0 ? 'text-red-700' : 'text-stone-600'
                      }`}
                    >
                      {!clan.alive
                        ? 'Perished'
                        : warTargets.length > 0
                          ? `At war with ${warTargets.join(', ')}`
                          : clan.vassalOfClanId
                            ? `Vassal of ${world.clans[clan.vassalOfClanId]?.name}`
                            : 'At peace'}
                    </span>

                    {clan.alive && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleSelfBuild(clan.id);
                        }}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors shrink-0 ${
                          clan.selfBuild
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : 'bg-stone-100 text-stone-600 border-stone-300'
                        }`}
                        title="Toggle whether this clan constructs buildings automatically"
                      >
                        Self-build: {clan.selfBuild ? 'On' : 'Off'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}

            {aliveClans.length < MAX_CLANS && (
              <button
                type="button"
                onClick={onOpenFoundClan}
                className="w-full py-2 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-dashed border-amber-300 rounded transition-colors"
              >
                + Found a New Clan ({aliveClans.length}/{MAX_CLANS})
              </button>
            )}
          </div>

          {/* Active Campaigns / Live Battles */}
          {world.armies.length > 0 && (
            <div className="p-3 space-y-2 bg-red-50/40">
              <div className="text-xs font-semibold text-red-900 flex items-center gap-1.5">
                <Swords className="w-3.5 h-3.5 text-red-700" />
                <span>Active Wars & Campaigns ({world.armies.length})</span>
              </div>
              <div className="space-y-1.5">
                {world.armies.map((army) => {
                  const att = world.clans[army.clanId];
                  const tgt = world.settlements[army.targetSettlementId];
                  return (
                    <button
                      key={army.id}
                      type="button"
                      onClick={() => onWatchLocation(Math.round(army.r), Math.round(army.c))}
                      className="w-full text-left p-2 rounded bg-white border border-red-200 hover:border-red-500 transition-colors flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-stone-900 truncate">
                          {att?.name} → {tgt?.name || 'Target'}
                        </div>
                        <div className="text-[11px] text-stone-600 capitalize">
                          {army.state} · {army.warriorIds.length} {army.unitType}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 text-[11px] font-semibold bg-red-700 text-white rounded shrink-0">
                        Watch
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Recent Battle Reports */}
          {world.battleReports.length > 0 && (
            <div className="p-3 space-y-2">
              <div className="text-xs font-semibold text-stone-700 flex items-center gap-1.5">
                <Swords className="w-3.5 h-3.5 text-red-700" />
                <span>Recent Battles</span>
              </div>
              <div className="space-y-1.5">
                {world.battleReports.slice(0, 5).map((rep) => (
                  <button
                    key={rep.id}
                    type="button"
                    onClick={() => onSelectBattle(rep.id)}
                    className="w-full text-left p-2 rounded bg-white border border-stone-200 hover:border-red-300 hover:bg-red-50/30 transition-colors flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-stone-900 truncate">
                        {rep.name}
                      </div>
                      <div className="text-[11px] text-stone-500 font-mono tabular-nums">
                        {rep.season} Y{rep.year} · {rep.attackerCasualties.length + rep.defenderCasualties.length} casualties
                      </div>
                    </div>
                    <span className="text-[10px] font-semibold text-red-800 shrink-0">
                      Report →
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {/* Active Tool Reset */}
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-stone-800">Active Brush</span>
            <button
              type="button"
              onClick={() => onSetTool({ kind: 'inspect' })}
              className={`px-2.5 py-1 text-xs rounded border inline-flex items-center gap-1 ${
                tool.kind === 'inspect'
                  ? 'bg-stone-900 text-white border-stone-900'
                  : 'bg-white text-stone-700 border-stone-300 hover:border-stone-500'
              }`}
            >
              <MousePointer className="w-3 h-3" />
              <span>Inspect Map</span>
            </button>
          </div>

          {/* 1. Shape the Land */}
          <section className="space-y-2">
            <div className="text-xs font-semibold text-stone-700">Shape Terrain (Free)</div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { kind: 'raise_land', label: 'Raise Land', icon: Mountain },
                  { kind: 'lower_land', label: 'Lower Land', icon: Pickaxe },
                  { kind: 'plant_forest', label: 'Plant Forest', icon: Trees },
                  { kind: 'place_water', label: 'Place River', icon: Droplets },
                  { kind: 'clear_land', label: 'Clear Land', icon: Axe },
                ] as const
              ).map(({ kind, label, icon: Icon }) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => onSetTool({ kind })}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded border flex items-center gap-1.5 transition-colors ${
                    kind === 'clear_land' ? 'col-span-2' : ''
                  } ${
                    tool.kind === kind
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          </section>

          {/* 2. Place Resource Deposits */}
          <section className="space-y-2">
            <div className="text-xs font-semibold text-stone-700">Place Resource Deposit</div>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(RESOURCE_INFO) as ResourceType[]).map((res) => (
                <button
                  key={res}
                  type="button"
                  onClick={() => onSetTool({ kind: 'place_resource', resource: res })}
                  className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors ${
                    tool.kind === 'place_resource' && tool.resource === res
                      ? 'bg-amber-700 text-white border-amber-700'
                      : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                  }`}
                >
                  {RESOURCE_INFO[res].label}
                </button>
              ))}
            </div>
          </section>

          {/* 3. Place Building for Clan */}
          {aliveClans.length > 0 && (
            <section className="space-y-2 pt-2 border-t border-stone-200">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-stone-700 inline-flex items-center gap-1">
                  <Building2 className="w-3.5 h-3.5" />
                  <span>Place Building</span>
                </span>
                <select
                  value={effectiveBuildClan}
                  onChange={(e) => setBuildClanId(e.target.value)}
                  className="text-xs bg-white border border-stone-300 rounded px-1.5 py-1 text-stone-800 max-w-[140px]"
                >
                  {aliveClans.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-1 max-h-44 overflow-y-auto pr-1">
                {BUILDING_LIST.map((b) => (
                  <button
                    key={b.type}
                    type="button"
                    onClick={() =>
                      onSetTool({
                        kind: 'place_building',
                        buildingType: b.type as BuildingType,
                        clanId: effectiveBuildClan,
                      })
                    }
                    title={b.description}
                    className={`px-2 py-1 text-[11px] text-left rounded border truncate transition-colors ${
                      tool.kind === 'place_building' && tool.buildingType === b.type
                        ? 'bg-amber-700 text-white border-amber-700'
                        : 'bg-white text-stone-700 border-stone-200 hover:border-stone-400'
                    }`}
                  >
                    {b.label}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* 4. Divine Nudges & Disasters */}
          {aliveClans.length > 0 && (
            <section className="space-y-2 pt-2 border-t border-stone-200">
              <div className="text-xs font-semibold text-stone-700 inline-flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                <span>Divine Nudges & Wonders</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-stone-500 shrink-0">Target:</span>
                <select
                  value={effectiveClanA}
                  onChange={(e) => setPowerClanA(e.target.value)}
                  className="flex-1 text-xs bg-white border border-stone-300 rounded px-1.5 py-1 text-stone-800"
                >
                  {aliveClans.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => onCreatorAction({ kind: 'inspire', clanId: effectiveClanA })}
                  className="px-2 py-1.5 text-[11px] font-medium bg-white border border-stone-200 hover:border-amber-600 rounded text-stone-800"
                >
                  Inspire (15)
                </button>
                <button
                  type="button"
                  onClick={() => onCreatorAction({ kind: 'bless', clanId: effectiveClanA })}
                  className="px-2 py-1.5 text-[11px] font-medium bg-white border border-stone-200 hover:border-emerald-600 rounded text-stone-800"
                >
                  Bless Harvest (20)
                </button>
                <button
                  type="button"
                  onClick={() => onCreatorAction({ kind: 'plague', clanId: effectiveClanA })}
                  className="px-2 py-1.5 text-[11px] font-medium bg-white border border-stone-200 hover:border-red-600 rounded text-stone-800"
                >
                  Send Plague (25)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCreatorAction({ kind: 'spawn', clanId: effectiveClanA, role: 'hero' })
                  }
                  className="px-2 py-1.5 text-[11px] font-medium bg-white border border-stone-200 hover:border-amber-600 rounded text-stone-800"
                >
                  Spawn Hero (25)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCreatorAction({ kind: 'spawn', clanId: effectiveClanA, role: 'villain' })
                  }
                  className="px-2 py-1.5 text-[11px] font-medium bg-white border border-stone-200 hover:border-red-600 rounded text-stone-800 col-span-2"
                >
                  Spawn Villain / Schemer (25)
                </button>
              </div>

              <div className="text-[11px] font-medium text-stone-600 pt-1">
                Paint Disaster on Map (25 Favour each)
              </div>
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    { d: 'fire', label: 'Fire', icon: Flame },
                    { d: 'flood', label: 'Flood', icon: Droplets },
                    { d: 'drought', label: 'Drought', icon: Axe },
                    { d: 'quake', label: 'Quake', icon: ShieldAlert },
                  ] as const
                ).map(({ d, label }) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => onSetTool({ kind: 'disaster', disasterType: d })}
                    className={`px-1.5 py-1 text-[11px] rounded border text-center ${
                      tool.kind === 'disaster' && tool.disasterType === d
                        ? 'bg-red-700 text-white border-red-700'
                        : 'bg-white text-stone-700 border-stone-200 hover:border-red-400'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* 5. Direct Relations & Inter-Clan Marriage */}
          {aliveClans.length >= 2 && (
            <section className="space-y-2 pt-2 border-t border-stone-200">
              <div className="text-xs font-semibold text-stone-700 inline-flex items-center gap-1">
                <Hammer className="w-3.5 h-3.5" />
                <span>Direct Diplomacy & Marriage</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={effectiveClanA}
                  onChange={(e) => {
                    setPowerClanA(e.target.value);
                    setBrideId('');
                  }}
                  className="text-xs bg-white border border-stone-300 rounded px-1.5 py-1 text-stone-800"
                >
                  {aliveClans.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={effectiveClanB}
                  onChange={(e) => {
                    setPowerClanB(e.target.value);
                    setGroomId('');
                  }}
                  className="text-xs bg-white border border-stone-300 rounded px-1.5 py-1 text-stone-800"
                >
                  {aliveClans.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onCreatorAction({
                      kind: 'discord',
                      clanA: effectiveClanA,
                      clanB: effectiveClanB,
                    })
                  }
                  className="px-2 py-1 text-[11px] bg-white border border-stone-200 hover:border-amber-500 rounded text-stone-800"
                >
                  Sow Discord (20)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCreatorAction({
                      kind: 'relation',
                      clanA: effectiveClanA,
                      clanB: effectiveClanB,
                      state: 'war',
                    })
                  }
                  className="px-2 py-1 text-[11px] bg-white border border-stone-200 hover:border-red-600 rounded text-red-800 font-medium"
                >
                  Force War (20)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCreatorAction({
                      kind: 'relation',
                      clanA: effectiveClanA,
                      clanB: effectiveClanB,
                      state: 'peace',
                    })
                  }
                  className="px-2 py-1 text-[11px] bg-white border border-stone-200 hover:border-emerald-600 rounded text-stone-800"
                >
                  Force Peace (20)
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCreatorAction({
                      kind: 'relation',
                      clanA: effectiveClanA,
                      clanB: effectiveClanB,
                      state: 'alliance',
                    })
                  }
                  className="px-2 py-1 text-[11px] bg-white border border-stone-200 hover:border-emerald-600 rounded text-emerald-800 font-medium"
                >
                  Force Alliance (20)
                </button>
              </div>

              {/* Arrange Marriage between two named people */}
              <div className="pt-2 space-y-1.5">
                <div className="text-[11px] font-medium text-stone-600 inline-flex items-center gap-1">
                  <Heart className="w-3 h-3 text-rose-600" />
                  <span>Arrange Marriage (15 Favour)</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={brideId || adultsA[0]?.id || ''}
                    onChange={(e) => setBrideId(e.target.value)}
                    className="text-[11px] bg-white border border-stone-300 rounded px-1.5 py-1 text-stone-800"
                  >
                    {adultsA.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.age})
                      </option>
                    ))}
                  </select>
                  <select
                    value={groomId || adultsB[0]?.id || ''}
                    onChange={(e) => setGroomId(e.target.value)}
                    className="text-[11px] bg-white border border-stone-300 rounded px-1.5 py-1 text-stone-800"
                  >
                    {adultsB.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.age})
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={!adultsA.length || !adultsB.length || effectiveClanA === effectiveClanB}
                  onClick={() =>
                    onCreatorAction({
                      kind: 'marriage',
                      personA: brideId || adultsA[0]?.id,
                      personB: groomId || adultsB[0]?.id,
                    })
                  }
                  className="w-full py-1.5 text-[11px] font-medium bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-200 rounded disabled:opacity-45"
                >
                  Join Named Pair in Marriage
                </button>
                <button
                  type="button"
                  disabled={effectiveClanA === effectiveClanB}
                  onClick={() =>
                    onCreatorAction({
                      kind: 'dynastic_union',
                      clanA: effectiveClanA,
                      clanB: effectiveClanB,
                    })
                  }
                  className="w-full py-1.5 text-[11px] font-semibold bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-300 rounded disabled:opacity-45"
                >
                  Forge Dynastic Union (25)
                </button>
              </div>
            </section>
          )}
        </div>
      )}
    </aside>
  );
};
