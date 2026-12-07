// War balance harness: headless runs over the six story maps, measuring battle win rates by force ratio, clan
// survival, and how wars end. Usage:
//   npx tsx tools/balance/warBalance.ts [years=30] [seeds=vale-101] [maps=all] [--json out.json]
// Force ratio = attacker power / defender power from getBattleForces when the lines first meet (or the siege
// opens), leaving the walls out (the field ratio), so open and walled towns compare at the same strength; the
// "fortified" columns say whether the town had walls at all.
import { writeFileSync } from 'node:fs';
import { createInitialWorld } from '../../src/sim/worldGen';
import { stepDay } from '../../src/sim/simulation';
import { getBattleForces } from '../../src/sim/war';
import { relationKey } from '../../src/sim/diplomacy';
import { eraOf } from '../../src/sim/eras';
import { realmProgress } from '../../src/sim/realmGoal';
import type { StorySeedId, WorldState } from '../../src/sim/types';

export const STORY_MAPS: StorySeedId[] = ['red_ford_crowns', 'iron_valley', 'floodplain_saga', 'wolf_timberlands', 'long_winter', 'frontier_pioneers'];
export const BUCKETS = [
  { label: '<0.5', lo: 0, hi: 0.5, target: 0.1 },
  { label: '0.5-0.8', lo: 0.5, hi: 0.8, target: 0.25 },
  { label: '0.8-1.25', lo: 0.8, hi: 1.25, target: 0.5 },
  { label: '1.25-2', lo: 1.25, hi: 2, target: 0.75 },
  { label: '>2', lo: 2, hi: Infinity, target: 0.9 },
];

export interface BattleSample {
  map: string; seed: string; year: number; type: string; ratio: number; attackerWon: boolean; fortified: boolean;
  siegeRoute?: string; days: number; attackers: number; defenders: number; attLost: number; defLost: number;
}
export interface WarSample {
  map: string; seed: string; key: string; goal: string; startDay: number; endDay: number | null;
  end: 'treaty' | 'extinction' | 'ongoing' | 'other';
}
export interface MapResult {
  map: string; seed: string; clansEver: number; clansAlive: number; founders: number; foundersAlive: number;
  realm: number; eras: string; aliveByYear: number[];
}

export function bucketStats(samples: BattleSample[]) {
  return BUCKETS.map((b) => {
    const s = samples.filter((x) => x.ratio >= b.lo && x.ratio < b.hi);
    const won = s.filter((x) => x.attackerWon).length;
    const fort = s.filter((x) => x.fortified), open = s.filter((x) => !x.fortified);
    const rate = (xs: BattleSample[]) => (xs.length ? xs.filter((x) => x.attackerWon).length / xs.length : NaN);
    return { bucket: b.label, n: s.length, winRate: s.length ? won / s.length : NaN, target: b.target,
      openRate: rate(open), openN: open.length, fortRate: rate(fort), fortN: fort.length };
  });
}

export function runMap(map: StorySeedId, seed: string, years: number) {
  const world: WorldState = createInitialWorld(seed, map);
  const founders = new Set(Object.keys(world.clans));
  const ratioByArmy = new Map<string, { ratio: number; fortified: boolean }>();
  const seenReports = new Set<string>();
  const battles: BattleSample[] = [];
  const wars = new Map<string, WarSample>();
  const aliveByYear: number[] = [];
  let lastYear = world.year;
  const atWar = (s?: string) => s === 'war' || s === 'blood_feud';

  while (world.year <= years) {
    // The balance as the lines meet: sample each army the first day it fights or lays siege
    for (const army of world.armies) {
      if (ratioByArmy.has(army.id) || army.state === 'returning') continue;
      if (army.state !== 'fighting' && !army.siege && army.engagementStarted === undefined) continue;
      const f = getBattleForces(world, army);
      if (!f) continue;
      ratioByArmy.set(army.id, { ratio: f.attPower / Math.max(1, f.defPower - f.wallDefense), fortified: f.wallDefense > 0 });
    }
    stepDay(world);
    for (const rep of world.battleReports) {
      if (seenReports.has(rep.id)) continue;
      seenReports.add(rep.id);
      const sample = rep.armyId ? ratioByArmy.get(rep.armyId) : undefined;
      battles.push({
        map, seed, year: rep.year, type: rep.type,
        ratio: sample?.ratio ?? rep.attackerCount / Math.max(1, rep.defenderCount),
        attackerWon: rep.winnerClanId === rep.attackerClanId,
        fortified: sample?.fortified ?? !!rep.siegeRoute,
        siegeRoute: rep.siegeRoute, days: rep.durationDays ?? 0,
        attackers: rep.attackerCount, defenders: rep.defenderCount,
        attLost: rep.attackerCasualties.length, defLost: rep.defenderCasualties.length,
      });
    }
    // Wars: open when a pair goes to war, closed when it leaves war (a treaty) or a side dies out
    const clans = Object.values(world.clans);
    for (let i = 0; i < clans.length; i++) {
      for (let j = i + 1; j < clans.length; j++) {
        const key = relationKey(clans[i].id, clans[j].id);
        const rel = world.relations[key];
        const open = [...wars.values()].find((w) => w.key === key && w.endDay === null);
        if (rel && atWar(rel.state) && clans[i].alive && clans[j].alive) {
          if (!open) wars.set(`${key}@${world.totalDays}`, { map, seed, key, goal: rel.warGoal?.kind ?? 'none', startDay: world.totalDays, endDay: null, end: 'ongoing' });
          else if (open.goal === 'none' && rel.warGoal) open.goal = rel.warGoal.kind;
        } else if (open) {
          open.endDay = world.totalDays;
          open.end = !clans[i].alive || !clans[j].alive ? 'extinction' : rel && !atWar(rel.state) ? 'treaty' : 'other';
        }
      }
    }
    if (world.year !== lastYear) {
      aliveByYear.push(Object.values(world.clans).filter((c) => c.alive).length);
      lastYear = world.year;
    }
  }
  const alive = Object.values(world.clans).filter((c) => c.alive);
  const result: MapResult = {
    map, seed, clansEver: Object.keys(world.clans).length, clansAlive: alive.length, founders: founders.size,
    foundersAlive: alive.filter((c) => founders.has(c.id)).length, realm: realmProgress(world).total,
    eras: Object.values(world.clans).map((c) => (c.alive ? eraOf(c) : 'x')).join(','), aliveByYear,
  };
  return { result, battles, wars: [...wars.values()], endDay: world.totalDays };
}

const pct = (x: number) => (Number.isNaN(x) ? '  -  ' : `${Math.round(x * 100)}%`.padStart(5));

export function report(all: ReturnType<typeof runMap>[]) {
  const battles = all.flatMap((r) => r.battles);
  const wars = all.flatMap((r) => r.wars);
  const lines: string[] = [];
  lines.push('Maps');
  for (const { result: m } of all) {
    lines.push(`  ${m.map.padEnd(18)} ${m.seed.padEnd(9)} alive ${m.clansAlive}/${m.clansEver} (founders ${m.foundersAlive}/${m.founders})  realm ${m.realm}%  eras ${m.eras}`);
  }
  const meanAlive = all.reduce((a, r) => a + r.result.clansAlive, 0) / all.length;
  const minAlive = Math.min(...all.map((r) => r.result.clansAlive));
  lines.push(`  clans alive at the end: mean ${meanAlive.toFixed(2)}, min ${minAlive}   (target mean >= 3, none below 2)`);
  lines.push('', `Battles: ${battles.length}  (attacker won ${pct(battles.filter((b) => b.attackerWon).length / Math.max(1, battles.length))})`);
  lines.push('  ratio      n   attWin  target | open (n)     | fortified (n)');
  for (const b of bucketStats(battles)) {
    lines.push(`  ${b.bucket.padEnd(9)} ${String(b.n).padStart(3)}  ${pct(b.winRate)}   ${pct(b.target)} | ${pct(b.openRate)} (${b.openN}) | ${pct(b.fortRate)} (${b.fortN})`);
  }
  const byType: Record<string, number> = {};
  for (const b of battles) byType[b.type] = (byType[b.type] ?? 0) + 1;
  lines.push(`  by type: ${JSON.stringify(byType)}; sieges with a route: ${battles.filter((b) => b.siegeRoute).length}`);
  const ended = wars.filter((w) => w.endDay !== null);
  const goals: Record<string, number> = {};
  for (const w of wars) goals[w.goal] = (goals[w.goal] ?? 0) + 1;
  const len = ended.map((w) => w.endDay! - w.startDay).sort((a, b) => a - b);
  const endOf = (e: string) => wars.filter((w) => w.end === e).length;
  lines.push('', `Wars: ${wars.length}  goals ${JSON.stringify(goals)}`);
  lines.push(`  conquest share ${pct((goals.conquest ?? 0) / Math.max(1, wars.length))} (target < 20%)`);
  lines.push(`  ended by treaty ${endOf('treaty')}, by extinction ${endOf('extinction')}, other ${endOf('other')}, still on ${endOf('ongoing')}` +
    `  -> treaty rate ${pct(endOf('treaty') / Math.max(1, ended.length))} of ended wars (target >= 70%)`);
  if (len.length) lines.push(`  length in days: median ${len[Math.floor(len.length / 2)]}, max ${len[len.length - 1]}`);
  const ongoing = all.flatMap((r) => r.wars.filter((w) => w.endDay === null).map((w) => r.endDay - w.startDay));
  if (ongoing.length) lines.push(`  oldest war still on: ${Math.max(...ongoing)} days`);
  return lines.join('\n');
}

if (process.argv[1]?.endsWith('warBalance.ts')) {
  const args = process.argv.slice(2);
  const jsonAt = args.indexOf('--json');
  const jsonOut = jsonAt >= 0 ? args.splice(jsonAt, 2)[1] : null;
  const years = Number(args[0] ?? 30);
  const seeds = (args[1] ?? 'vale-101').split(',');
  const maps = args[2] ? (args[2].split(',') as StorySeedId[]) : STORY_MAPS;
  const all: ReturnType<typeof runMap>[] = [];
  for (const seed of seeds) {
    for (const map of maps) {
      const t0 = Date.now();
      const r = runMap(map, seed, years);
      all.push(r);
      console.error(`${map} ${seed}: ${r.battles.length} battles, ${r.wars.length} wars, ${r.result.clansAlive}/${r.result.clansEver} alive (${Math.round((Date.now() - t0) / 1000)}s)`);
    }
  }
  console.log(report(all));
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify(all.map((r) => ({ ...r.result, battles: r.battles, wars: r.wars })), null, 1));
}
