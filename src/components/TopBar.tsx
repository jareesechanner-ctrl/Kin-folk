import React from 'react';
import {
  BookOpen,
  Crown,
  Flag,
  HelpCircle,
  Pause,
  Play,
  Plus,
  Save,
  Sparkles,
  Users,
} from 'lucide-react';
import { PLAYER_SPEEDS, TIME_SPEEDS } from '../sim/constants';
import { TimeSpeed, WorldState } from '../sim/types';
import { realmGoalFor, realmProgress } from '../sim/realmGoal';

interface TopBarProps {
  world: WorldState;
  speed: TimeSpeed;
  totalPop: number;
  clanCount: number;
  followPersonName: string | null;
  onSetSpeed: (s: TimeSpeed) => void;
  onOpenFoundClan: () => void;
  onOpenDominion: () => void;
  onOpenChronicle: () => void;
  onOpenSaves: () => void;
  onOpenHelp: () => void;
  onStopFollow: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  world,
  speed,
  totalPop,
  clanCount,
  followPersonName,
  onSetSpeed,
  onOpenFoundClan,
  onOpenDominion,
  onOpenChronicle,
  onOpenSaves,
  onOpenHelp,
  onStopFollow,
}) => {
  const realm = { goal: realmGoalFor(world), p: realmProgress(world) };
  return (
    <header className="h-11 bg-[#faf8f5] border-b border-stone-200 px-3 lg:px-4 flex items-center justify-between gap-2 lg:gap-4 shrink-0 z-30 overflow-hidden">
      {/* Zone 1: Brand wordmark */}
      <div className="flex items-center gap-2 lg:gap-3 shrink-0">
        <span className="font-serif text-base lg:text-lg font-semibold tracking-tight text-stone-900 whitespace-nowrap shrink-0">
          Kinsfolk
        </span>
        <span className="hidden sm:inline text-[11px] lg:text-xs text-stone-500 font-mono tabular-nums whitespace-nowrap">
          {world.season} · Y{world.year} · D{world.day}/30
        </span>
      </div>

      {/* Zone 2: Time Controls + Vital Stats */}
      <div className="flex items-center gap-2 lg:gap-4 shrink-0">
        <div className="flex items-center gap-0.5 p-0.5 bg-stone-200/70 rounded-md">
          <button
            type="button"
            onClick={() => onSetSpeed(0)}
            className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
              speed === 0
                ? 'bg-stone-900 text-white'
                : 'text-stone-700 hover:bg-white/70'
            }`}
            title="Pause simulation"
          >
            <Pause className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Pause</span>
          </button>
          {PLAYER_SPEEDS.map((spd) => (
            <button
              key={spd}
              type="button"
              onClick={() => onSetSpeed(spd)}
              title={`${TIME_SPEEDS[spd].label}: ${TIME_SPEEDS[spd].hint}`}
              aria-label={`${TIME_SPEEDS[spd].label} speed (${TIME_SPEEDS[spd].hint})`}
              className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                speed === spd
                  ? 'bg-stone-900 text-white'
                  : 'text-stone-700 hover:bg-white/70'
              }`}
            >
              {spd === 'steady' && <Play className="w-3 h-3" />}
              <span>{TIME_SPEEDS[spd].label}</span>
            </button>
          ))}
        </div>

        <div className="hidden md:flex items-center gap-2.5 lg:gap-4 text-[11px] lg:text-xs text-stone-700 font-mono tabular-nums whitespace-nowrap shrink-0">
          <span className="inline-flex items-center gap-1" title="Living population across all clans">
            <Users className="w-3.5 h-3.5 text-stone-500" />
            <span>{totalPop}</span>
            <span className="hidden xl:inline">folk</span>
            <span className="text-stone-400">·</span>
            <span>{clanCount}/6</span>
            <span className="hidden xl:inline">clans</span>
          </span>
          <span className="inline-flex items-center gap-1 text-emerald-800"
            title={`${realm.goal.title}: ${realm.goal.goal}\nRoads ${Math.round(realm.p.roads * 100)}% (${realm.p.joinedPairs}/${realm.p.pairs} capitals joined) · Eras ${Math.round(realm.p.eras * 100)}% · Landmark ${Math.round(realm.p.landmark * 100)}% (${realm.goal.landmark}) · Cities ${Math.round(realm.p.cities * 100)}%`}>
            <Flag className="w-3.5 h-3.5 text-emerald-600" />
            <span className="hidden xl:inline">Realm</span>
            <span>{realm.p.total}%</span>
          </span>
          <span className="inline-flex items-center gap-1 text-amber-800" title="Divine Favour regenerates each day and season">
            <Sparkles className="w-3.5 h-3.5 text-amber-600" />
            <span className="hidden xl:inline">Favour</span>
            <span>{Math.floor(world.divineFavour)}/100</span>
          </span>
        </div>

        {followPersonName && (
          <button
            type="button"
            onClick={onStopFollow}
            className="px-2 py-1 text-xs font-medium bg-amber-100 text-amber-900 border border-amber-300 rounded hover:bg-amber-200 whitespace-nowrap shrink-0"
          >
            Following {followPersonName} ×
          </button>
        )}
      </div>

      {/* Zone 3: Primary World Actions */}
      <div className="flex items-center gap-1 lg:gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenDominion}
          className={`px-2 lg:px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
            world.realmUnified
              ? 'bg-amber-100 text-amber-900 border border-amber-300 hover:bg-amber-200'
              : 'text-stone-700 hover:text-stone-900 hover:bg-stone-200/60'
          }`}
          title="Realm Dominion & Clan Thinking"
        >
          <Crown className="w-3.5 h-3.5 text-amber-700" />
          <span className="hidden sm:inline">{world.realmUnified ? 'United' : 'Dominion'}</span>
        </button>
        <button
          type="button"
          onClick={onOpenChronicle}
          className="px-2 lg:px-3 py-1.5 text-xs font-medium text-stone-700 hover:text-stone-900 hover:bg-stone-200/60 rounded transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1"
          title="World Chronicle"
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Chronicle</span>
        </button>
        <button
          type="button"
          onClick={onOpenSaves}
          className="px-2 lg:px-3 py-1.5 text-xs font-medium text-stone-700 hover:text-stone-900 hover:bg-stone-200/60 rounded transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1"
          title="Save & Load"
        >
          <Save className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Saves</span>
        </button>
        <button
          type="button"
          onClick={onOpenHelp}
          className="p-1.5 text-stone-600 hover:text-stone-900 hover:bg-stone-200/60 rounded transition-colors shrink-0"
          title="How to play"
        >
          <HelpCircle className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={onOpenFoundClan}
          disabled={clanCount >= 6}
          className="px-2.5 lg:px-3.5 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-45 rounded transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Found Clan</span>
        </button>
      </div>
    </header>
  );
};
