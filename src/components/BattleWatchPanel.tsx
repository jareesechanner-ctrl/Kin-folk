import { useState } from 'react';
import { ArmyGroup, BattleReport, WorldState } from '../sim/types';
import { getBattleForces, SIEGE_ROUTE_LABEL } from '../sim/war';

export function BattleWatchPanel({ world, army, report, onLeave, onIntervene }: {
  world: WorldState;
  army?: ArmyGroup;
  report?: BattleReport;
  onLeave: () => void;
  onIntervene: (power: 'aid' | 'storm', side: 'attacker' | 'defender') => string;
}) {
  const [narration, setNarration] = useState(true);
  const [notice, setNotice] = useState('');
  const forces = army && getBattleForces(world, army);
  const attacker = world.clans[army?.clanId ?? report?.attackerClanId ?? ''];
  const defender = world.clans[army?.targetClanId ?? report?.defenderClanId ?? ''];
  const place = forces?.target.name;
  const attackerPower = forces?.attPower ?? 0;
  const defenderPower = forces?.defPower ?? 0;
  const edge = report ? (report.winnerClanId === attacker?.id ? 100 : 0) :
    (attackerPower + defenderPower ? Math.round(attackerPower * 100 / (attackerPower + defenderPower)) : 50);
  const winner = report?.winnerClanId ? world.clans[report.winnerClanId] : null;
  return (
    <section aria-label="Watching battle" className="absolute top-3 left-1/2 -translate-x-1/2 z-30 w-[min(27rem,calc(100%-1rem))] rounded border border-stone-600 bg-stone-950/95 p-3 text-stone-100 shadow-xl space-y-2">
      <div className="flex justify-between items-start gap-2">
        <div>
          <h2 className="text-sm font-semibold">{report?.name ?? (place ? `Battle at ${place}` : 'Battle')}</h2>
          <p className="text-xs text-amber-300 capitalize">{report ? 'Rout and aftermath'
            : army?.engagementPhase ?? (army?.siege ? `Siege: ${SIEGE_ROUTE_LABEL[army.siege.plan.route]} (day ${army.siege.day})` : army?.battlePhase ?? 'Rally')}</p>
        </div>
        <button type="button" onClick={onLeave} className="rounded border border-stone-500 px-2 py-1 text-xs">Leave battle</button>
      </div>
      <div className="flex justify-between gap-2 text-xs">
        <span>{attacker?.name ?? 'Attackers'}</span>
        <span>{defender?.name ?? 'Defenders'}</span>
      </div>
      <div role="meter" aria-label="Balance of power toward the attackers" aria-valuenow={edge} aria-valuemin={0} aria-valuemax={100}
        className="h-2 overflow-hidden rounded bg-stone-700" style={{ backgroundColor: defender?.color }}>
        <div className="h-full transition-[width]" style={{ width: `${edge}%`, backgroundColor: attacker?.color }} />
      </div>
      <p className="text-[11px] text-stone-300">
        {winner ? `${winner.name} prevailed` : edge === 50 ? 'Forces evenly matched' : `Current edge: ${edge > 50 ? attacker?.name : defender?.name}`}
      </p>
      {!report && army?.engagement && <ul aria-label="Squad morale" className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-stone-300">
        {army.engagement.squads.map((squad, i) => <li key={i} className="flex justify-between gap-1">
          <span className="capitalize">{squad.side === 'attacker' ? attacker?.name : defender?.name} {squad.role}</span>
          <span className={squad.routed ? 'text-red-400' : ''}>{squad.routed ? 'routed' : `${Math.round(squad.morale)}%`}</span>
        </li>)}
      </ul>}
      {!report && army?.siege && <p className="text-[11px] text-stone-300">{army.siege.plan.reason}.</p>}
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" checked={narration} onChange={e => setNarration(e.target.checked)} /> Battle narration
      </label>
      {narration && <ol aria-label="Battle log" aria-live="polite" className="max-h-24 overflow-auto space-y-1 text-xs text-stone-200">
        {army?.battleLog?.slice(-4).map((entry, i) => <li key={i}>{entry.text}</li>)}
        {report && <li>{report.summary}</li>}
      </ol>}
      {!report && <div className="flex flex-wrap gap-1.5 text-xs">
        {(['attacker', 'defender'] as const).map(side => <button key={side} type="button" disabled={world.divineFavour < 12}
          onClick={() => setNotice(onIntervene('aid', side))}
          className="rounded bg-stone-700 px-2 py-1 disabled:opacity-50">
          Aid {side === 'attacker' ? 'attackers' : 'defenders'} · 12
        </button>)}
        <button type="button" disabled={world.divineFavour < 18 || !!army?.battleStormDays}
          onClick={() => setNotice(onIntervene('storm', 'attacker'))}
          className="rounded bg-indigo-800 px-2 py-1 disabled:opacity-50">Send storm · 18</button>
      </div>}
      {notice && <p role="status" className="text-xs text-amber-300">{notice}</p>}
    </section>
  );
}
