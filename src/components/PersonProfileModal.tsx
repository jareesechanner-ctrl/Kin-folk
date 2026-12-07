import React from 'react';
import { ArrowLeft, Crosshair, Eye, EyeOff, Sparkles, X } from 'lucide-react';
import { Person, WorldState } from '../sim/types';
import { ClanEmblem, PersonPortrait } from './ClanEmblem';

interface PersonProfileModalProps {
  world: WorldState;
  person: Person;
  isFollowing: boolean;
  onSelectPerson: (personId: string) => void;
  onSelectClan: (clanId: string) => void;
  onToggleFollow: (personId: string) => void;
  onJumpToPerson: (r: number, c: number) => void;
  onClose: () => void;
}

function getLifeStageLabel(age: number, alive: boolean): string {
  if (!alive) return 'Deceased';
  if (age < 16) return 'Child';
  if (age >= 58) return 'Elder';
  return 'Adult';
}

function getMoodTitle(person: Person): string {
  if (!person.alive) return 'At Rest';
  if (person.hunger >= 65) return 'Hungry';
  if (person.health < 45) return 'Ailing';
  if (person.happiness >= 75) return 'Inspired';
  if (person.happiness >= 55) return 'Resolute';
  if (person.happiness >= 35) return 'Wary';
  return 'Troubled';
}

export const PersonProfileModal: React.FC<PersonProfileModalProps> = ({
  world,
  person,
  isFollowing,
  onSelectPerson,
  onSelectClan,
  onToggleFollow,
  onJumpToPerson,
  onClose,
}) => {
  const clan = world.clans[person.clanId];
  const settlement = world.settlements[person.settlementId];
  const partner = person.partnerId ? world.people[person.partnerId] : null;
  const parents = person.parents?.map((id) => world.people[id]).filter(Boolean) || [];
  const children = person.childrenIds.map((id) => world.people[id]).filter(Boolean);

  // Derive siblings from shared parents
  const siblingIds = new Set<string>();
  for (const pr of parents) {
    for (const cid of pr.childrenIds) {
      if (cid !== person.id) siblingIds.add(cid);
    }
  }
  const siblings = Array.from(siblingIds)
    .map((id) => world.people[id])
    .filter(Boolean);

  // Combine partner + recorded relationships for the Key Relationships grid
  const relationCards: {
    target: Person;
    label: string;
    tone: 'positive' | 'negative' | 'neutral';
    score: number;
  }[] = [];

  if (partner) {
    relationCards.push({
      target: partner,
      label: partner.alive ? 'Devoted Partner' : 'Late Partner',
      tone: 'positive',
      score: Math.min(98, Math.max(55, Math.round(person.happiness))),
    });
  }

  for (const rel of person.relationships) {
    const target = world.people[rel.targetId];
    if (!target || target.id === partner?.id) continue;
    const isNeg = rel.type === 'rival' || rel.type === 'feud';
    const isPos = rel.type === 'friend';
    relationCards.push({
      target,
      label:
        rel.type === 'feud'
          ? 'Blood Rival'
          : rel.type === 'rival'
            ? 'Rival'
            : 'Trusted Friend',
      tone: isNeg ? 'negative' : isPos ? 'positive' : 'neutral',
      score: isNeg ? -64 : isPos ? 68 : 20,
    });
  }

  const moodLabel = getMoodTitle(person);
  const stageLabel = getLifeStageLabel(person.age, person.alive);

  return (
    <div
      className="fixed inset-0 z-50 bg-stone-950/75 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="bg-[#faf8f5] border border-stone-300 rounded-md max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Bar */}
        <header className="border-b border-stone-200 bg-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-stone-600 hover:text-stone-900 hover:bg-stone-100 shrink-0"
              title="Back to map"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-serif text-xl sm:text-2xl font-semibold text-stone-900 leading-tight truncate">
                  {person.name}
                </h2>
                {person.isNotable && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                    <span>{person.notableTitle || 'Notable Figure'}</span>
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-stone-500 mt-0.5">
                {clan && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectClan(clan.id);
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 font-medium text-stone-800 hover:text-amber-800 hover:underline"
                  >
                    <ClanEmblem emblems={clan.unionEmblems} emblem={clan.emblem} color={clan.color} size={12} />
                    <span>Clan {clan.name}</span>
                  </button>
                )}
                {settlement && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{settlement.name}</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="capitalize">{person.job}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {person.alive && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    onJumpToPerson(person.pos.r, person.pos.c);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-stone-100 hover:bg-stone-200 text-stone-900 border border-stone-300 text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <Crosshair className="w-3.5 h-3.5 text-amber-700" />
                  <span>Locate</span>
                </button>
                <button
                  type="button"
                  onClick={() => onToggleFollow(person.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded border text-xs font-semibold transition-colors whitespace-nowrap ${
                    isFollowing
                      ? 'bg-amber-700 text-white border-amber-700 hover:bg-amber-800'
                      : 'bg-white text-stone-800 border-stone-300 hover:border-stone-500'
                  }`}
                >
                  {isFollowing ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{isFollowing ? 'Stop Following' : 'Follow Life Up Close'}</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-stone-500 hover:text-stone-900 hover:bg-stone-100"
              title="Close profile"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Main 2-Column Content */}
        <div className="flex-1 overflow-y-auto p-5">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
            {/* Left Column: Portrait, Vitals, Mood & Traits */}
            <div className="md:col-span-4 space-y-4">
              <div className="bg-white border border-stone-200 rounded p-3 space-y-3">
                <div className="relative rounded overflow-hidden border border-stone-200 bg-[#efeae2]">
                  <div className="flex justify-center">
                    <PersonPortrait
                      person={person}
                      clanColor={clan?.color || '#57534e'}
                      size={220}
                    />
                  </div>
                  <div className="px-3 py-2 bg-stone-900/85 text-stone-100 flex items-center justify-between text-xs font-mono tabular-nums">
                    <span>
                      {stageLabel} · Age {person.age} ({person.gender})
                    </span>
                    <span className="text-amber-300">Born Y{person.birthYear}</span>
                  </div>
                </div>

                {!person.alive && person.deathInfo && (
                  <div className="p-2.5 rounded bg-stone-100 border border-stone-200 text-xs text-stone-700">
                    Fallen in {person.deathInfo.season} Year {person.deathInfo.year} ·{' '}
                    <span className="font-semibold text-red-800 capitalize">
                      {person.deathInfo.cause}
                    </span>
                  </div>
                )}

                {/* Vitals */}
                <div className="space-y-2.5 pt-1">
                  {[
                    ['Health', person.health, 'bg-emerald-600'],
                    ['Happiness', person.happiness, 'bg-amber-500'],
                    ['Hunger', person.hunger, 'bg-red-600'],
                    ...(person.needs ? [
                      ['Energy', person.needs.energy, 'bg-sky-600'],
                      ['Warmth', person.needs.warmth, 'bg-orange-500'],
                      ['Morale', person.needs.morale, 'bg-violet-600'],
                    ] : []),
                  ].map(([lbl, val, col]) => (
                    <div key={String(lbl)} className="space-y-1">
                      <div className="flex justify-between text-xs font-mono tabular-nums">
                        <span className="font-sans font-medium text-stone-600">{lbl}</span>
                        <span className="text-stone-900 font-semibold">
                          {Math.round(Number(val))}%
                        </span>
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

              {/* Mood & Personal Traits */}
              <div className="bg-white border border-stone-200 rounded p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-stone-900">
                    Mood: {moodLabel}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-emerald-700 font-semibold">
                    {Math.round(person.happiness)}/100
                  </span>
                </div>
                <p className="text-xs text-stone-600 leading-relaxed">{person.moodReason}</p>
                {person.alive && person.currentAction && (
                  <div className="text-[11px] text-stone-600">
                    <span className="font-medium text-stone-500">Doing now: </span>{person.currentAction}
                  </div>
                )}
                {person.speechBubble && person.speechBubble.expiresDay > world.totalDays && (
                  <div className="text-[11px] italic text-stone-700">“{person.speechBubble.text}”</div>
                )}
                {(person.moodlets ?? []).filter((m) => m.expiresDay > world.totalDays).length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {(person.moodlets ?? []).filter((m) => m.expiresDay > world.totalDays).map((m) => (
                      <span
                        key={m.id}
                        title={`${m.source} · ${m.expiresDay - world.totalDays} days left`}
                        className={`px-1.5 py-0.5 rounded border font-medium ${m.delta >= 0
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : 'bg-red-50 border-red-200 text-red-800'}`}
                      >
                        {m.label} {m.delta >= 0 ? '+' : ''}{m.delta}
                      </span>
                    ))}
                  </div>
                )}
                <div className="pt-2 border-t border-stone-100">
                  <div className="text-[11px] font-medium text-stone-500 mb-1.5">
                    Personal Traits
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-xs">
                    {person.traits.map((trait) => (
                      <span
                        key={trait}
                        className="px-2 py-0.5 rounded bg-[#faf8f5] border border-stone-200 text-stone-800 font-medium"
                      >
                        {trait}
                      </span>
                    ))}
                    {person.isNotable && person.kills > 0 && (
                      <span className="px-2 py-0.5 rounded bg-red-50 border border-red-200 text-red-800 font-medium font-mono tabular-nums">
                        {person.kills} Battle Victories
                      </span>
                    )}
                  </div>
                </div>
              </div>
              {/* Bonds (each way) and memories */}
              {(Object.keys(person.directionalRelations ?? {}).length > 0 || (person.memories ?? []).length > 0) && (
                <div className="bg-white border border-stone-200 rounded p-4 space-y-3">
                  {Object.keys(person.directionalRelations ?? {}).length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-stone-500">Bonds</div>
                      {Object.entries(person.directionalRelations ?? {})
                        .sort(([, a], [, b]) => Math.abs(b.friendship) + b.romance + b.rivalry - (Math.abs(a.friendship) + a.romance + a.rivalry))
                        .slice(0, 6)
                        .map(([id, rel]) => {
                          const other = world.people[id];
                          if (!other) return null;
                          const back = other.directionalRelations?.[person.id];
                          return (
                            <div key={id} className="flex items-center justify-between gap-2 text-[11px]">
                              <button type="button" onClick={() => onSelectPerson?.(id)} className="font-medium text-amber-800 hover:underline truncate">
                                {other.name}
                              </button>
                              <span className="font-mono tabular-nums text-stone-600 shrink-0" title="Friendship this way / back · romance · rivalry">
                                {rel.friendship >= 0 ? '+' : ''}{Math.round(rel.friendship)}
                                {' / '}{back ? `${back.friendship >= 0 ? '+' : ''}${Math.round(back.friendship)}` : '–'}
                                {rel.romance > 0 ? ` · ♥${Math.round(rel.romance)}` : ''}
                                {rel.rivalry > 0 ? ` · ⚔${Math.round(rel.rivalry)}` : ''}
                              </span>
                            </div>
                          );
                        })}
                    </div>
                  )}
                  {(person.memories ?? []).length > 0 && (
                    <div className="space-y-1 pt-2 border-t border-stone-100">
                      <div className="text-[11px] font-medium text-stone-500">Memories</div>
                      {[...(person.memories ?? [])].sort((a, b) => b.importance - a.importance || b.day - a.day).slice(0, 5).map((m) => (
                        <div key={m.id} className="text-[11px] text-stone-700 leading-snug">
                          <span className="font-mono text-stone-400">Y{m.year} {m.season.slice(0, 2)} · {m.importance}</span> {m.summary}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Column: Family Tree, Key Relationships, Life History */}
            <div className="md:col-span-8 space-y-4">
              {/* 3-Column Family Tree */}
              <section className="bg-white border border-stone-200 rounded p-4 space-y-3">
                <header className="border-b border-stone-200 pb-2">
                  <h3 className="font-serif text-lg font-semibold text-stone-900">Family Tree</h3>
                </header>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Parents */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-stone-500">Parents</div>
                    {parents.length > 0 ? (
                      parents.map((pr) => (
                        <button
                          key={pr.id}
                          type="button"
                          onClick={() => onSelectPerson(pr.id)}
                          className="w-full text-left p-2 rounded bg-[#faf8f5] border border-stone-200 hover:border-amber-600 transition-colors"
                        >
                          <div className="text-xs font-semibold text-stone-900 truncate">
                            {pr.name}
                          </div>
                          <div className="text-[11px] text-stone-500 capitalize">
                            {pr.job} · {pr.alive ? `Age ${pr.age}` : `Died Y${pr.deathInfo?.year || '?'}`}
                          </div>
                        </button>
                      ))
                    ) : (
                      <div className="p-2 rounded bg-[#faf8f5] border border-stone-200 text-xs text-stone-400">
                        Founding generation
                      </div>
                    )}
                  </div>

                  {/* Partner & Kin */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-stone-500">Partner & Kin</div>
                    {partner ? (
                      <button
                        type="button"
                        onClick={() => onSelectPerson(partner.id)}
                        className="w-full text-left p-2 rounded bg-amber-50/50 border border-amber-200 hover:border-amber-500 transition-colors"
                      >
                        <div className="text-xs font-semibold text-stone-900 truncate">
                          {partner.name}
                        </div>
                        <div className="text-[11px] text-amber-900 capitalize">
                          Partner · {partner.job} ({partner.alive ? `Age ${partner.age}` : 'Late'})
                        </div>
                      </button>
                    ) : (
                      <div className="p-2 rounded bg-[#faf8f5] border border-stone-200 text-xs text-stone-400">
                        Unmarried
                      </div>
                    )}
                    {siblings.slice(0, 3).map((sib) => (
                      <button
                        key={sib.id}
                        type="button"
                        onClick={() => onSelectPerson(sib.id)}
                        className="w-full text-left p-2 rounded bg-[#faf8f5] border border-stone-200 hover:border-amber-600 transition-colors"
                      >
                        <div className="text-xs font-semibold text-stone-900 truncate">
                          {sib.name}
                        </div>
                        <div className="text-[11px] text-stone-500 capitalize">
                          Sibling · {sib.alive ? `Age ${sib.age}` : `Died Y${sib.deathInfo?.year || '?'}`}
                        </div>
                      </button>
                    ))}
                  </div>

                  {/* Children */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-stone-500">Children</div>
                    {children.length > 0 ? (
                      children.map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => onSelectPerson(ch.id)}
                          className="w-full text-left p-2 rounded bg-[#faf8f5] border border-stone-200 hover:border-amber-600 transition-colors"
                        >
                          <div className="text-xs font-semibold text-stone-900 truncate">
                            {ch.name}
                          </div>
                          <div className="text-[11px] text-stone-500">
                            {ch.age < 16 ? 'Child' : 'Adult'} · Age {ch.age} ({ch.traits[0]})
                          </div>
                        </button>
                      ))
                    ) : (
                      <div className="p-2 rounded bg-[#faf8f5] border border-stone-200 text-xs text-stone-400">
                        No children
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* Key Relationships */}
              <section className="bg-white border border-stone-200 rounded p-4 space-y-3">
                <header className="border-b border-stone-200 pb-2">
                  <h3 className="font-serif text-lg font-semibold text-stone-900">
                    Key Relationships
                  </h3>
                </header>
                {relationCards.length === 0 ? (
                  <p className="text-xs text-stone-500">
                    No notable personal friendships or rivalries recorded yet.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {relationCards.slice(0, 6).map((rc) => {
                      const tClan = world.clans[rc.target.clanId];
                      return (
                        <button
                          key={rc.target.id}
                          type="button"
                          onClick={() => onSelectPerson(rc.target.id)}
                          className={`text-left p-2.5 rounded border transition-colors ${
                            rc.tone === 'negative'
                              ? 'bg-red-50/40 border-red-200 hover:border-red-400'
                              : rc.tone === 'positive'
                                ? 'bg-emerald-50/40 border-emerald-200 hover:border-emerald-400'
                                : 'bg-[#faf8f5] border-stone-200 hover:border-stone-400'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-stone-900 truncate">
                              {rc.target.name}
                            </span>
                            <span
                              className={`text-xs font-mono tabular-nums font-semibold shrink-0 ${
                                rc.tone === 'negative'
                                  ? 'text-red-700'
                                  : rc.tone === 'positive'
                                    ? 'text-emerald-700'
                                    : 'text-stone-600'
                              }`}
                            >
                              {rc.score >= 0 ? `+${rc.score}` : rc.score}
                            </span>
                          </div>
                          <div className="text-[11px] text-stone-600 mt-0.5 truncate">
                            {rc.label} {tClan ? `· ${tClan.name}` : ''}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Life History */}
              <section className="bg-white border border-stone-200 rounded p-4 space-y-3">
                <header className="border-b border-stone-200 pb-2">
                  <h3 className="font-serif text-lg font-semibold text-stone-900">Life History</h3>
                </header>
                <ul className="space-y-2 text-xs text-stone-700">
                  {person.history.map((entry, idx) => (
                    <li
                      key={idx}
                      className="flex items-start gap-2.5 pb-2 border-b border-stone-100 last:border-b-0 last:pb-0"
                    >
                      <span className="font-mono tabular-nums text-[11px] text-amber-800 font-semibold shrink-0 mt-0.5">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <span className="leading-relaxed">{entry}</span>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
