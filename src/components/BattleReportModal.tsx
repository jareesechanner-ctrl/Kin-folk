import React from 'react';
import { Crosshair, Flag, HeartCrack, Package, Shield, Swords, X } from 'lucide-react';
import { BattleReport, WorldState } from '../sim/types';
import { ClanEmblem } from './ClanEmblem';

interface BattleReportModalProps {
  world: WorldState;
  report: BattleReport;
  onJumpToBattle: (r: number, c: number) => void;
  onSelectPerson: (personId: string) => void;
  onClose: () => void;
}

export const BattleReportModal: React.FC<BattleReportModalProps> = ({
  world,
  report,
  onJumpToBattle,
  onSelectPerson,
  onClose,
}) => {
  const att = world.clans[report.attackerClanId];
  const def = world.clans[report.defenderClanId];
  const winner = report.winnerClanId ? world.clans[report.winnerClanId] : null;
  const attWon = report.winnerClanId === report.attackerClanId;

  const attSurvivors = Math.max(0, report.attackerCount - report.attackerCasualties.length);
  const defSurvivors = Math.max(0, report.defenderCount - report.defenderCasualties.length);

  return (
    <div
      className="fixed inset-0 z-50 bg-stone-950/75 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
      onClick={onClose}
    >
      <div
        className="bg-[#faf8f5] border border-stone-300 rounded-md max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="border-b border-stone-200 bg-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded bg-red-50 border border-red-200 text-red-700 flex items-center justify-center shrink-0">
              <Swords className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-serif text-xl sm:text-2xl font-semibold text-stone-900 leading-tight">
                  {report.name}
                </h2>
                {winner && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-semibold">
                    <Shield className="w-3 h-3" />
                    <span>{winner.name} Victory</span>
                  </span>
                )}
              </div>
              <p className="text-xs text-stone-500 font-mono tabular-nums mt-0.5">
                {report.season} Year {report.year} · Day {report.day} · {report.type.toUpperCase()} ({report.r}, {report.c})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onJumpToBattle(report.r, report.c);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-stone-100 hover:bg-stone-200 text-stone-900 border border-stone-300 text-xs font-semibold transition-colors"
            >
              <Crosshair className="w-3.5 h-3.5 text-amber-700" />
              <span>Jump to Battle</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded text-stone-500 hover:text-stone-900 hover:bg-stone-100"
              title="Close Battle Report"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Illustrated Clash Banner & Modifiers */}
          <section className="relative rounded border border-stone-200 bg-[#18202c] overflow-hidden">
            <div className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-gradient-to-r from-stone-900/95 via-slate-900/85 to-stone-900/95">
              <div className="flex items-center gap-4">
                {att && (
                  <div className="flex items-center gap-2 px-2.5 py-1.5 rounded bg-stone-950/70 border border-stone-700">
                    <ClanEmblem emblems={att.unionEmblems} emblem={att.emblem} color={att.color} size={16} />
                    <span className="text-xs font-semibold text-stone-100">{att.name}</span>
                  </div>
                )}
                <span className="text-amber-400 font-serif font-bold text-sm">VS</span>
                {def && (
                  <div className="flex items-center gap-2 px-2.5 py-1.5 rounded bg-stone-950/70 border border-stone-700">
                    <ClanEmblem emblems={def.unionEmblems} emblem={def.emblem} color={def.color} size={16} />
                    <span className="text-xs font-semibold text-stone-100">{def.name}</span>
                  </div>
                )}
              </div>

              <div className="text-xs font-mono tabular-nums text-amber-200 px-2.5 py-1 rounded bg-stone-950/75 border border-stone-700 self-start sm:self-auto">
                Duration: {report.durationDays || 6} Days
              </div>
            </div>

            <div className="px-5 py-3 bg-white/95 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {report.modifiers && report.modifiers.length > 0 ? (
                  report.modifiers.map((mod, idx) => (
                    <span
                      key={idx}
                      className={`px-2 py-0.5 rounded text-[11px] font-medium border ${
                        mod.tone === 'positive'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : mod.tone === 'negative'
                            ? 'bg-red-50 text-red-800 border-red-200'
                            : 'bg-amber-50 text-amber-900 border-amber-200'
                      }`}
                    >
                      {mod.label}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-stone-500">Standard pitched skirmish on open ground.</span>
                )}
              </div>
            </div>
          </section>

          {report.armyId && <section className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-stone-800">
            <div className="rounded border border-stone-200 bg-white p-3">
              <h3 className="font-semibold mb-1">Wounded</h3>
              {report.wounded?.length ? <ul className="list-disc pl-4">
                {report.wounded.map(person => <li key={person.id}>{person.name} · {person.role}</li>)}
              </ul> : <p>None recorded</p>}
            </div>
            <div className="rounded border border-stone-200 bg-white p-3">
              <h3 className="font-semibold mb-1">Aftermath</h3>
              <p>{report.landTilesChanged ?? 0} land tiles changed hands</p>
              <p>Defences and buildings lost · {report.buildingsLost?.join(', ') || 'None'}</p>
              <p>Fought bravely · {report.brave?.join(', ') || 'None singled out'}</p>
            </div>
          </section>}

          {/* Side-by-Side Force Breakdown */}
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Defenders Card */}
            <article
              className={`rounded bg-white border p-4 space-y-3 ${
                !attWon ? 'border-emerald-400' : 'border-red-300'
              }`}
            >
              <header className="flex items-start justify-between gap-2 border-b border-stone-200 pb-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    {def && <ClanEmblem emblems={def.unionEmblems} emblem={def.emblem} color={def.color} size={14} />}
                    <h3 className="font-serif text-lg font-semibold text-stone-900">
                      {def?.name || 'Defenders'} (Defenders)
                    </h3>
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">
                    {report.defenderLeaderName
                      ? `Led by ${report.defenderLeaderName}`
                      : 'Settlement Garrison'}
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums font-semibold text-stone-800">
                  {report.defenderCount} Warriors
                </span>
              </header>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded bg-[#faf8f5] border border-stone-200 p-2">
                  <div className="text-[11px] text-stone-500">Unit Class</div>
                  <div className="text-xs font-semibold text-stone-900 truncate mt-0.5">
                    {report.defenderUnitType || 'Garrison Levy'}
                  </div>
                </div>
                <div className="rounded bg-[#faf8f5] border border-stone-200 p-2">
                  <div className="text-[11px] text-stone-500">Stood Ground</div>
                  <div className="text-xs font-mono tabular-nums font-semibold text-emerald-800 mt-0.5">
                    {defSurvivors}
                  </div>
                </div>
                <div className="rounded bg-[#faf8f5] border border-stone-200 p-2">
                  <div className="text-[11px] text-stone-500">Fallen</div>
                  <div className="text-xs font-mono tabular-nums font-semibold text-red-700 mt-0.5">
                    {report.defenderCasualties.length}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-stone-600">
                  Ending Morale:{' '}
                  <strong className={!attWon ? 'text-emerald-800' : 'text-red-700'}>
                    {report.defenderMoraleEnd ?? (!attWon ? 84 : 22)}%
                    {attWon ? ' (Broken)' : ''}
                  </strong>
                </span>
                <span className="font-mono tabular-nums text-[11px] text-red-700">
                  {report.defenderCasualties.length} Fallen
                </span>
              </div>
            </article>

            {/* Attackers Card */}
            <article
              className={`rounded bg-white border p-4 space-y-3 ${
                attWon ? 'border-emerald-400' : 'border-red-300'
              }`}
            >
              <header className="flex items-start justify-between gap-2 border-b border-stone-200 pb-2.5">
                <div>
                  <div className="flex items-center gap-2">
                    {att && <ClanEmblem emblems={att.unionEmblems} emblem={att.emblem} color={att.color} size={14} />}
                    <h3 className="font-serif text-lg font-semibold text-stone-900">
                      {att?.name || 'Attackers'} (Attackers)
                    </h3>
                  </div>
                  <p className="text-xs text-stone-500 mt-0.5">
                    {report.attackerLeaderName
                      ? `Led by ${report.attackerLeaderName}`
                      : 'Marching Warband'}
                  </p>
                </div>
                <span className="text-xs font-mono tabular-nums font-semibold text-stone-800">
                  {report.attackerCount} Warriors
                </span>
              </header>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded bg-[#faf8f5] border border-stone-200 p-2">
                  <div className="text-[11px] text-stone-500">Unit Class</div>
                  <div className="text-xs font-semibold text-stone-900 truncate mt-0.5">
                    {report.attackerUnitType || 'Spear Levy'}
                  </div>
                </div>
                <div className="rounded bg-[#faf8f5] border border-stone-200 p-2">
                  <div className="text-[11px] text-stone-500">Returned</div>
                  <div className="text-xs font-mono tabular-nums font-semibold text-stone-900 mt-0.5">
                    {attSurvivors}
                  </div>
                </div>
                <div className="rounded bg-[#faf8f5] border border-stone-200 p-2">
                  <div className="text-[11px] text-stone-500">Fallen</div>
                  <div className="text-xs font-mono tabular-nums font-semibold text-red-700 mt-0.5">
                    {report.attackerCasualties.length}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-stone-600">
                  Ending Morale:{' '}
                  <strong className={attWon ? 'text-emerald-800' : 'text-red-700'}>
                    {report.attackerMoraleEnd ?? (attWon ? 78 : 24)}%
                    {!attWon ? ' (Routed)' : ''}
                  </strong>
                </span>
                <span className="font-mono tabular-nums text-[11px] text-red-700">
                  {report.attackerCasualties.length} Fallen
                </span>
              </div>
            </article>
          </section>

          {/* Casualties by Name & Consequences */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Notable Casualties */}
            <article className="lg:col-span-7 rounded bg-white border border-stone-200 p-4 space-y-3">
              <header className="border-b border-stone-200 pb-2">
                <h3 className="font-serif text-lg font-semibold text-stone-900">
                  Notable Casualties by Name
                </h3>
              </header>

              {report.attackerCasualties.length === 0 && report.defenderCasualties.length === 0 ? (
                <p className="text-xs text-stone-500">No fatalities recorded in this skirmish.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-stone-600">
                      {def?.name || 'Defenders'} Fallen
                    </div>
                    {report.defenderCasualties.length === 0 ? (
                      <div className="text-xs text-stone-400">None fallen</div>
                    ) : (
                      <ul className="space-y-1">
                        {report.defenderCasualties.map((c) => (
                          <li key={c.id}>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectPerson(c.id);
                                onClose();
                              }}
                              className="text-xs text-left text-red-800 hover:underline"
                            >
                              <strong>{c.name}</strong> — <span className="capitalize">{c.role}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-stone-600">
                      {att?.name || 'Attackers'} Fallen
                    </div>
                    {report.attackerCasualties.length === 0 ? (
                      <div className="text-xs text-stone-400">None fallen</div>
                    ) : (
                      <ul className="space-y-1">
                        {report.attackerCasualties.map((c) => (
                          <li key={c.id}>
                            <button
                              type="button"
                              onClick={() => {
                                onSelectPerson(c.id);
                                onClose();
                              }}
                              className="text-xs text-left text-red-800 hover:underline"
                            >
                              <strong>{c.name}</strong> — <span className="capitalize">{c.role}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </article>

            {/* Consequences */}
            <article className="lg:col-span-5 rounded bg-white border border-stone-200 p-4 space-y-3">
              <header className="border-b border-stone-200 pb-2">
                <h3 className="font-serif text-lg font-semibold text-stone-900">Consequences</h3>
              </header>
              <ul className="space-y-2.5 text-xs text-stone-700">
                <li className="flex items-start gap-2">
                  <Flag className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-stone-900">Territory:</strong>{' '}
                    {report.territoryConsequence || report.summary}
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <HeartCrack className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-stone-900">Diplomacy:</strong>{' '}
                    {report.diplomacyConsequence || 'Opinion worsened between the clans.'}
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Package className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                  <span>
                    <strong className="text-stone-900">Spoils:</strong> {report.lootSummary}
                  </span>
                </li>
              </ul>
            </article>
          </section>
        </div>

        {/* Footer */}
        <footer className="border-t border-stone-200 bg-white px-5 py-3 flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold transition-colors"
          >
            Close Report
          </button>
        </footer>
      </div>
    </div>
  );
};
