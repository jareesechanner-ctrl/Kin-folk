import { MAX_DAYS_PER_TICK, tickPlan, TIME_SPEEDS } from './sim/constants';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Crown, PanelLeftOpen, PanelRightOpen, Swords } from 'lucide-react';
import { BattleWatchPanel } from './components/BattleWatchPanel';
import { interveneInBattle } from './sim/war';
import { BattleReportModal } from './components/BattleReportModal';
import { BottomBar } from './components/BottomBar';
import { ChronicleModal } from './components/ChronicleModal';
import { FoundClanModal } from './components/FoundClanModal';
import { HowToPlayModal } from './components/HowToPlayModal';
import { InspectorPanel } from './components/InspectorPanel';
import { LeftPanel } from './components/LeftPanel';
import { PersonProfileModal } from './components/PersonProfileModal';
import { RealmDominionModal } from './components/RealmDominionModal';
import { SaveLoadModal } from './components/SaveLoadModal';
import { TopBar } from './components/TopBar';
import { WorldCanvas } from './components/WorldCanvas';
import {
  canPlaceBuilding,
  issueClearLandTask,
  placeBuilding,
  updateTerritory,
  upgradeWall,
} from './sim/buildings';
import {
  placeResourceOnTile,
  powerArrangeMarriage,
  powerBlessHarvest,
  powerDynasticUnion,
  powerForceRelation,
  powerInspireClan,
  powerSendDisaster,
  powerSendPlague,
  powerSowDiscord,
  powerSpawnHeroOrVillain,
  shapeTileTerrain,
} from './sim/creatorPowers';
import { getClanPeople } from './sim/people';
import { SeededRNG } from './sim/rng';
import { resolveLandDispute } from './sim/landDisputes';
import { requestClaudeReflection, requestEventSpeech } from './sim/llmClient';
import { ACTIVE_SLOT_KEY, checkRealmUnification, loadWorldFromSlot, stepDay } from './sim/simulation';
import {
  ClanDraft,
  CreatorToolMode,
  MapOverlayMode,
  SelectionTarget,
  TimeSpeed,
  WorldEvent,
  WorldState,
} from './sim/types';
import { createInitialWorld, findBestHomeTile, foundClanAt } from './sim/worldGen';

const INTRO_SEEN_KEY = 'kinsfolk_seen_intro_v1';

export default function App() {
  const [world, setWorldState] = useState<WorldState>(() => {
    const activeSlot = Number(localStorage.getItem(ACTIVE_SLOT_KEY) || '0');
    const saved = loadWorldFromSlot(activeSlot);
    return saved || createInitialWorld('eldervale-77');
  });

  const worldRef = useRef(world);
  const setWorld = useCallback((next: WorldState) => {
    worldRef.current = next;
    setWorldState(next);
  }, []);

  const [speed, setSpeed] = useState<TimeSpeed>('steady');
  const [overlay, setOverlay] = useState<MapOverlayMode>('none');
  const [tool, setTool] = useState<CreatorToolMode>({ kind: 'inspect' });
  const [selection, setSelection] = useState<SelectionTarget>(() => {
    const firstClan = Object.values(world.clans)[0];
    return firstClan ? { kind: 'clan', clanId: firstClan.id } : null;
  });
  const [followPersonId, setFollowPersonId] = useState<string | null>(null);
  const [hoverInfo, setHoverInfo] = useState<string | null>(null);
  const [zoomPct, setZoomPct] = useState<number>(72);
  const [jumpRequest, setJumpRequest] = useState<{ r: number; c: number; ts: number; battle?: boolean } | null>(
    null
  );
  const [zoomTrigger, setZoomTrigger] = useState<{
    dir: 'in' | 'out' | 'reset' | 'center';
    ts: number;
  } | null>(null);
  const [snapshotTrigger, setSnapshotTrigger] = useState<number>(0);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);

  const [showFoundClan, setShowFoundClan] = useState(false);
  const [showDominion, setShowDominion] = useState(false);
  const [showChronicle, setShowChronicle] = useState(false);
  const [showSaves, setShowSaves] = useState(false);
  const [activeBattleReportId, setActiveBattleReportId] = useState<string | null>(null);
  const [activePersonProfileId, setActivePersonProfileId] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(() => !localStorage.getItem(INTRO_SEEN_KEY));
  const [useGeminiChronicle, setUseGeminiChronicle] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [dismissedVictory, setDismissedVictory] = useState('');
  const victoryKey = world.realmUnified ? `${world.seed}:${world.realmUnified.winnerClanId}:${world.realmUnified.year}:${world.realmUnified.season}` : '';
  const showingVictory = !!victoryKey && victoryKey !== dismissedVictory;
  useEffect(() => {
    if (!victoryKey) setDismissedVictory('');
  }, [victoryKey]);
  const [watching, setWatching] = useState<{ armyId: string; previousSpeed: TimeSpeed } | null>(null);
  const [dismissedBattles, setDismissedBattles] = useState<string[]>([]);
  const watchedArmy = world.armies.find(army => army.id === watching?.armyId);
  const watchedReport = watching && world.battleReports.find(report => report.armyId === watching.armyId);
  const battleToast = world.armies.find(army => army.state !== 'returning' &&
    (army.engagementStarted !== undefined || army.state === 'fighting') && !dismissedBattles.includes(army.id));
  const leaveBattle = useCallback((reportId?: string) => {
    if (!watching) return;
    const { previousSpeed, armyId } = watching;
    setDismissedBattles(ids => [...ids, armyId]);
    setWatching(null);
    setSpeed(previousSpeed);
    if (reportId) setActiveBattleReportId(reportId);
  }, [watching]);
  const watchedR = watchedArmy?.siegeWall?.r ?? watchedArmy?.r;
  const watchedC = watchedArmy?.siegeWall?.c ?? watchedArmy?.c;
  useEffect(() => {
    if (!watching || watchedR === undefined || watchedC === undefined || watchedReport) return;
    setJumpRequest({ r: watchedR, c: watchedC, ts: Date.now(), battle: true });
  }, [watching, watchedR, watchedC, watchedReport?.id]);
  useEffect(() => {
    if (!watching) return;
    if (watchedReport) {
      const timer = window.setTimeout(() => leaveBattle(watchedReport.id), 1800);
      return () => window.clearTimeout(timer);
    }
    if (!watchedArmy || watchedArmy.state === 'returning') leaveBattle();
  }, [watching, watchedArmy?.id, watchedArmy?.state, watchedReport?.id, leaveBattle]);
  const [leftOpen, setLeftOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : true
  );
  const [rightOpen, setRightOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1280 : false
  );

  const noticeTimerRef = useRef<number | null>(null);
  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 3600);
  }, []);

  // Simulation loop: Slow Burn, Steady, Brisk or Rush (several days per tick at the fastest speeds)
  useEffect(() => {
    if (!watching && (showingVictory || speed === 0 || activeBattleReportId)) return;
    const pace = watching ? 'watch' : (speed as Exclude<TimeSpeed, 0>);
    const { intervalMs } = tickPlan(pace);
    const msPerDay = TIME_SPEEDS[pace].msPerDay;
    // Days owed are measured against real time, so a slow frame is caught up on the next tick
    let last = performance.now();
    let owed = 0;
    const timer = window.setInterval(() => {
      const now = performance.now();
      owed = Math.min(owed + (now - last) / msPerDay, MAX_DAYS_PER_TICK);
      last = now;
      const days = Math.floor(owed);
      if (days < 1) return;
      owed -= days;
      const next = structuredClone(worldRef.current);
      for (let d = 0; d < days; d++) stepDay(next);
      setWorld(next);
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [speed, showingVictory, setWorld, watching, activeBattleReportId]);

  const mutateWorld = useCallback((fn: (w: WorldState) => void) => {
    const next = structuredClone(worldRef.current);
    fn(next);
    checkRealmUnification(next);
    setWorld(next);
  }, [setWorld]);

  // AI voices (when the toggle is on): rewrite the newest voiced event line with the fast model and each
  // clan leader's yearly reflection with Claude. One request at a time; failures keep the offline text.
  const llmBusyRef = useRef(false);
  const llmTriedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!useGeminiChronicle || llmBusyRef.current) return;
    const w = worldRef.current;
    const ev = w.events.find((e) => e.voiced && !e.voiced.enriched && !llmTriedRef.current.has(e.id) &&
      w.totalDays - ((e.year - 1) * 120 + ['Spring', 'Summer', 'Autumn', 'Winter'].indexOf(e.season) * 30 + e.day) < 10);
    const clan = !ev ? Object.values(w.clans).find((c) => c.alive && c.reflection?.source === 'offline' &&
      c.reflection.year === w.year - 1 && !llmTriedRef.current.has(`refl:${c.id}:${c.reflection.year}`)) : undefined;
    if (!ev && !clan) return;
    llmBusyRef.current = true;
    const key = ev ? ev.id : `refl:${clan!.id}:${clan!.reflection!.year}`;
    llmTriedRef.current.add(key);
    const job = ev
      ? requestEventSpeech(w, ev).then((line) => line && mutateWorld((nw) => {
          const e = nw.events.find((x) => x.id === ev.id);
          if (!e?.voiced) return;
          e.voiced = { ...e.voiced, line, enriched: true };
          const p = nw.people[e.voiced.personId];
          if (p?.speechBubble) p.speechBubble = { ...p.speechBubble, text: line };
        }))
      : requestClaudeReflection(w, clan!).then((r) => r && mutateWorld((nw) => {
          const c = nw.clans[clan!.id];
          if (c?.reflection?.year === r.year) c.reflection = r;
        }));
    job.finally(() => window.setTimeout(() => { llmBusyRef.current = false; }, 2500));
  }, [world, useGeminiChronicle, mutateWorld]);

  const handleTileClick = useCallback(
    (r: number, c: number, clickedPersonId?: string) => {
      if (tool.kind === 'inspect') {
        if (clickedPersonId) {
          setSelection({ kind: 'person', personId: clickedPersonId });
          setRightOpen(true);
          return;
        }
        setSelection({ kind: 'tile', r, c });
        setRightOpen(true);
        return;
      }

      if (
        tool.kind === 'raise_land' ||
        tool.kind === 'lower_land' ||
        tool.kind === 'plant_forest' ||
        tool.kind === 'place_water'
      ) {
        let changed = false;
        mutateWorld((w) => {
          const rng = new SeededRNG(w.rngState);
          changed = shapeTileTerrain(w, r, c, tool.kind, rng);
          w.rngState = rng.state;
        });
        if (!changed) showNotice('Terrain cannot be changed here while it is occupied or protected.');
        return;
      }

      if (tool.kind === 'clear_land') {
        let clearMsg: string | null = null;
        mutateWorld((w) => {
          const res = issueClearLandTask(w, r, c, tool.clanId);
          if (!res.ok) clearMsg = res.reason || 'Cannot clear land here.';
          else clearMsg = 'Land clearing task assigned.';
        });
        if (clearMsg) showNotice(clearMsg);
        return;
      }

      if (tool.kind === 'place_resource') {
        mutateWorld((w) => {
          placeResourceOnTile(w, r, c, tool.resource);
        });
        return;
      }

      if (tool.kind === 'place_building') {
        const type = tool.buildingType;
        const defence = ['wall', 'gatehouse', 'watchtower', 'bridge'].includes(type);
        const check = canPlaceBuilding(worldRef.current, r, c, type, tool.clanId, !defence);
        if (!check.ok) {
          showNotice(check.reason || 'Cannot place building here.');
          return;
        }
        let placed = false;
        mutateWorld(w => {
          placed = !!placeBuilding(w, r, c, type, tool.clanId);
        });
        if (!placed) showNotice('The clan lacks the materials for construction.');
        return;
      }

      if (tool.kind === 'disaster') {
        let errMsg: string | null = null;
        mutateWorld((w) => {
          const rng = new SeededRNG(w.rngState);
          errMsg = powerSendDisaster(w, r, c, tool.disasterType, rng);
          w.rngState = rng.state;
        });
        if (errMsg) showNotice(errMsg);
        return;
      }

      if (tool.kind === 'place_clan') {
        let createdClanId: string | null = null;
        mutateWorld((w) => {
          const rng = new SeededRNG(w.rngState);
          const created = foundClanAt(w, tool.draft, r, c, rng);
          w.rngState = rng.state;
          if (created) createdClanId = created.id;
        });
        if (!createdClanId) {
          showNotice('Choose an unoccupied buildable tile to found the clan.');
        } else {
          setTool({ kind: 'inspect' });
          setSelection({ kind: 'clan', clanId: createdClanId });
          showNotice(`${tool.draft.name} founded!`);
        }
      }
    },
    [tool, world, mutateWorld, showNotice]
  );

  const handlePlaceClanAuto = (draft: ClanDraft) => {
    const spot = findBestHomeTile(world, draft.homeTerrain);
    if (!spot) {
      showNotice('No open frontier tiles available for a new clan.');
      return;
    }
    let createdId: string | null = null;
    mutateWorld((w) => {
      const rng = new SeededRNG(w.rngState);
      const created = foundClanAt(w, draft, spot.r, spot.c, rng);
      w.rngState = rng.state;
      if (created) createdId = created.id;
    });
    setShowFoundClan(false);
    if (createdId) {
      setSelection({ kind: 'clan', clanId: createdId });
      setJumpRequest({ r: spot.r, c: spot.c, ts: Date.now() });
    }
  };

  const handlePlaceClanOnMap = (draft: ClanDraft) => {
    setShowFoundClan(false);
    setTool({ kind: 'place_clan', draft });
    showNotice(`Click any open land tile on the map to place ${draft.name}.`);
  };

  const handleCreatorAction = (
    action:
      | { kind: 'inspire'; clanId: string }
      | { kind: 'bless'; clanId: string }
      | { kind: 'plague'; clanId: string }
      | { kind: 'discord'; clanA: string; clanB: string }
      | { kind: 'relation'; clanA: string; clanB: string; state: 'war' | 'peace' | 'alliance' }
      | { kind: 'marriage'; personA: string; personB: string }
      | { kind: 'dynastic_union'; clanA: string; clanB: string }
      | { kind: 'spawn'; clanId: string; role: 'hero' | 'villain' }
  ) => {
    let err: string | null = null;
    mutateWorld((w) => {
      const rng = new SeededRNG(w.rngState);
      if (action.kind === 'inspire') err = powerInspireClan(w, action.clanId);
      else if (action.kind === 'bless') err = powerBlessHarvest(w, action.clanId);
      else if (action.kind === 'plague') err = powerSendPlague(w, action.clanId);
      else if (action.kind === 'discord') err = powerSowDiscord(w, action.clanA, action.clanB);
      else if (action.kind === 'relation')
        err = powerForceRelation(w, action.clanA, action.clanB, action.state);
      else if (action.kind === 'marriage')
        err = powerArrangeMarriage(w, action.personA, action.personB);
      else if (action.kind === 'dynastic_union')
        err = powerDynasticUnion(w, action.clanA, action.clanB);
      else if (action.kind === 'spawn')
        err = powerSpawnHeroOrVillain(w, action.clanId, action.role, rng);
      w.rngState = rng.state;
    });
    if (err) showNotice(err);
  };

  const handleJumpToClan = (clanId: string) => {
    const cap =
      Object.values(world.settlements).find((s) => s.clanId === clanId && s.isCapital) ||
      Object.values(world.settlements).find((s) => s.clanId === clanId);
    if (cap) {
      setFollowPersonId(null);
      setJumpRequest({ r: cap.centerR, c: cap.centerC, ts: Date.now() });
    }
  };

  const handleJumpToEvent = (ev: WorldEvent) => {
    setFollowPersonId(null);
    if (typeof ev.r === 'number' && typeof ev.c === 'number') {
      setJumpRequest({ r: ev.r, c: ev.c, ts: Date.now() });
    } else if (ev.clanId) {
      handleJumpToClan(ev.clanId);
    }
    if (ev.personId) setSelection({ kind: 'person', personId: ev.personId });
    else if (ev.clanId) setSelection({ kind: 'clan', clanId: ev.clanId });
  };

  const aliveClans = Object.values(world.clans).filter((c) => c.alive);
  const totalPop = aliveClans.reduce((sum, c) => sum + getClanPeople(world, c.id).length, 0);
  const followPerson = followPersonId ? world.people[followPersonId] : null;

  return (
    <div className="w-full h-full flex flex-col overflow-hidden select-none">
      <TopBar
        world={world}
        speed={speed}
        totalPop={totalPop}
        clanCount={aliveClans.length}
        followPersonName={followPerson?.alive ? followPerson.name : null}
        onSetSpeed={next => { if (!watching) setSpeed(next); }}
        onOpenFoundClan={() => setShowFoundClan(true)}
        onOpenDominion={() => setShowDominion(true)}
        onOpenChronicle={() => setShowChronicle(true)}
        onOpenSaves={() => setShowSaves(true)}
        onOpenHelp={() => setShowHelp(true)}
        onStopFollow={() => setFollowPersonId(null)}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden relative">
        {leftOpen && (
          <LeftPanel
            world={world}
            tool={tool}
            selection={selection}
            onSetTool={setTool}
            onSelectClan={(clanId) => {
              setSelection({ kind: 'clan', clanId });
              setRightOpen(true);
            }}
            onToggleSelfBuild={(clanId) =>
              mutateWorld((w) => {
                if (w.clans[clanId]) w.clans[clanId].selfBuild = !w.clans[clanId].selfBuild;
              })
            }
            onJumpToClan={handleJumpToClan}
            onWatchLocation={(r, c) => {
              setFollowPersonId(null);
              setJumpRequest({ r, c, ts: Date.now() });
            }}
            onSelectBattle={(reportId) => {
              setActiveBattleReportId(reportId);
              setSelection({ kind: 'battle', reportId });
            }}
            onCreatorAction={handleCreatorAction}
            onOpenFoundClan={() => setShowFoundClan(true)}
            onClose={() => setLeftOpen(false)}
          />
        )}

        <main className="flex-1 relative min-w-0 h-full">
          <WorldCanvas
            world={world}
            speed={watching ? 'watch' : speed}
            overlay={overlay}
            tool={tool}
            selection={selection}
            followPersonId={followPerson?.alive ? followPerson.id : null}
            jumpRequest={jumpRequest}
            zoomTrigger={zoomTrigger}
            snapshotTrigger={snapshotTrigger}
            onTileClick={handleTileClick}
            onManualPan={() => {
              if (followPersonId) setFollowPersonId(null);
            }}
            onHoverChange={setHoverInfo}
            onSnapshotReady={(url) => setSnapshotUrl(url)}
            onZoomChange={setZoomPct}
          />

          {/* Floating drawer toggles when panels are collapsed */}
          {!leftOpen && (
            <button
              type="button"
              onClick={() => setLeftOpen(true)}
              className="absolute top-3 left-3 z-20 px-2.5 py-1.5 bg-[#faf8f5]/95 hover:bg-white text-stone-900 border border-stone-300 rounded shadow-lg text-xs font-semibold inline-flex items-center gap-1.5"
              title="Open Clans & Creator Powers"
            >
              <PanelLeftOpen className="w-3.5 h-3.5 text-amber-700" />
              <span>Clans & Powers</span>
            </button>
          )}

          {!rightOpen && (
            <button
              type="button"
              onClick={() => setRightOpen(true)}
              className="absolute top-3 right-3 z-20 px-2.5 py-1.5 bg-[#faf8f5]/95 hover:bg-white text-stone-900 border border-stone-300 rounded shadow-lg text-xs font-semibold inline-flex items-center gap-1.5"
              title="Open Inspector"
            >
              <PanelRightOpen className="w-3.5 h-3.5 text-stone-700" />
              <span>Inspector</span>
            </button>
          )}

          {tool.kind !== 'inspect' && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 bg-stone-900/90 text-white px-3.5 py-1.5 rounded text-xs font-medium shadow-lg flex items-center gap-3 z-20">
              <span>
                Active tool:{' '}
                <strong className="text-amber-300">
                  {tool.kind === 'place_building'
                    ? `Place ${tool.buildingType.replace('_', ' ')}`
                    : tool.kind === 'place_resource'
                      ? `Place ${tool.resource}`
                      : tool.kind === 'disaster'
                        ? `Unleash ${tool.disasterType}`
                        : tool.kind === 'place_clan'
                          ? `Place ${tool.draft.name}`
                          : tool.kind.replace('_', ' ')}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setTool({ kind: 'inspect' })}
                className="text-xs underline text-stone-300 hover:text-white"
              >
                Done
              </button>
            </div>
          )}

          {battleToast && !watching && (
            <div role="status" className="absolute top-3 left-1/2 -translate-x-1/2 max-w-[calc(100%-1rem)] bg-red-950/95 text-white border border-red-400/60 px-3 py-2 rounded shadow-xl flex items-center gap-2 z-30">
              <button type="button" onClick={() => {
                setFollowPersonId(null);
                setWatching({ armyId: battleToast.id, previousSpeed: speed });
                setSpeed('watch');
              }} className="inline-flex items-center gap-2 text-xs font-semibold text-amber-200">
                <Swords className="w-4 h-4 shrink-0" aria-hidden="true" />
                Battle at {world.settlements[battleToast.targetSettlementId]?.name ?? 'the frontier'}: Watch?
              </button>
              <button type="button" aria-label="Dismiss battle notice"
                onClick={() => setDismissedBattles(ids => [...ids, battleToast.id])}>×</button>
            </div>
          )}
          {watching && (watchedArmy || watchedReport) && (
            <BattleWatchPanel key={watching.armyId} world={world} army={watchedArmy}
              report={watchedReport || undefined} onLeave={() => leaveBattle()}
              onIntervene={(power, side) => {
                let result = '';
                mutateWorld(next => { result = interveneInBattle(next, watching.armyId, power, side); });
                return result;
              }} />
          )}

          {world.realmUnified && showingVictory && !watching && !activeBattleReportId && (
            <div className="absolute inset-0 z-40 bg-stone-950/80 flex items-center justify-center p-4">
              <section role="dialog" aria-modal="true" aria-label="Realm Unified"
                className="w-full max-w-lg max-h-full overflow-auto rounded-md border border-amber-500 bg-[#faf8f5] p-5 space-y-3">
                <Crown className="w-7 h-7 text-amber-700" />
                <h2 className="text-2xl font-serif text-stone-900">Realm Unified</h2>
                <p className="text-sm text-stone-700">{world.realmUnified.summary}</p>
                {!!world.realmUnified.milestones?.length && <ul className="list-disc pl-5 text-xs space-y-1">
                  {world.realmUnified.milestones.map((title, i) => <li key={i}>{title}</li>)}
                </ul>}
                {!!world.realmUnified.founders?.length && <p className="text-xs text-stone-600">
                  Founders remembered · {world.realmUnified.founders.join(', ')}
                </p>}
                <button type="button" onClick={() => setDismissedVictory(victoryKey)}
                  className="rounded bg-amber-800 text-white px-3 py-2 text-sm">Continue watching</button>
              </section>
            </div>
          )}

          {notice && (
            <div className="absolute bottom-14 left-1/2 -translate-x-1/2 bg-stone-900 text-amber-100 border border-amber-500/40 px-4 py-2 rounded text-xs font-medium shadow-lg z-30">
              {notice}
            </div>
          )}
        </main>

        {rightOpen && (
          <InspectorPanel
            world={world}
            selection={selection}
            followPersonId={followPersonId}
            onSelect={setSelection}
            onToggleFollow={(pid) => {
              setFollowPersonId((curr) => (curr === pid ? null : pid));
              setSelection({ kind: 'person', personId: pid });
            }}
            onToggleSelfBuild={(clanId) =>
              mutateWorld((w) => {
                if (w.clans[clanId]) w.clans[clanId].selfBuild = !w.clans[clanId].selfBuild;
              })
            }
            onJumpToCell={(r, c) => {
              setFollowPersonId(null);
              setJumpRequest({ r, c, ts: Date.now() });
            }}
            onUpgradeWall={(r, c) => {
              let msg = '';
              mutateWorld((w) => {
                const res = upgradeWall(w, r, c, false);
                msg = res.ok ? `Upgraded to ${res.label}.` : res.reason || 'Cannot upgrade this defence.';
              });
              if (msg) showNotice(msg);
            }}
            onIssueClearLand={(r, c) => {
              let msg = '';
              mutateWorld((w) => {
                const res = issueClearLandTask(w, r, c);
                msg = res.ok ? 'Land clearing task assigned.' : res.reason || 'Cannot clear land here.';
              });
              if (msg) showNotice(msg);
            }}
            onOpenBattleReport={(reportId) => setActiveBattleReportId(reportId)}
            onOpenPersonProfile={(personId) => setActivePersonProfileId(personId)}
            onResolveDispute={(disputeId, path) => {
              let msg = '';
              mutateWorld((w) => {
                const rng = new SeededRNG(w.rngState);
                msg = resolveLandDispute(w, disputeId, path, rng, true);
                w.rngState = rng.state;
              });
              if (msg) showNotice(msg);
            }}
            onClose={() => setRightOpen(false)}
          />
        )}
      </div>

      <BottomBar
        events={world.events}
        overlay={overlay}
        hoverInfo={hoverInfo}
        zoomPct={zoomPct}
        onSetOverlay={setOverlay}
        onJumpToEvent={handleJumpToEvent}
        onZoom={(dir) => setZoomTrigger({ dir, ts: Date.now() })}
        onSnapshot={() => setSnapshotTrigger((n) => n + 1)}
      />

      {showFoundClan && (
        <FoundClanModal
          onClose={() => setShowFoundClan(false)}
          onPlaceAuto={handlePlaceClanAuto}
          onPlaceOnMap={handlePlaceClanOnMap}
        />
      )}

      {showDominion && (
        <RealmDominionModal
          world={world}
          onClose={() => setShowDominion(false)}
          onProposeUnion={(clanA, clanB) => {
            handleCreatorAction({ kind: 'dynastic_union', clanA, clanB });
          }}
          onForceRelation={(clanA, clanB, state) => {
            handleCreatorAction({ kind: 'relation', clanA, clanB, state });
          }}
          onWatchLocation={(r, c) => {
            setFollowPersonId(null);
            setSpeed('steady');
            setJumpRequest({ r, c, ts: Date.now() });
          }}
        />
      )}

      {showChronicle && (
        <ChronicleModal
          world={world}
          useGeminiChronicle={useGeminiChronicle}
          onToggleGemini={setUseGeminiChronicle}
          onUpdateChronicleGeminiText={(entryId, text) =>
            mutateWorld((w) => {
              const found = w.chronicle.find((e) => e.id === entryId);
              if (found) found.geminiText = text;
            })
          }
          onSelectPerson={(pid) => {
            setSelection({ kind: 'person', personId: pid });
            setRightOpen(true);
          }}
          onClose={() => setShowChronicle(false)}
        />
      )}

      {activeBattleReportId && (() => {
        const rep = world.battleReports.find((b) => b.id === activeBattleReportId);
        if (!rep) return null;
        return (
          <BattleReportModal
            world={world}
            report={rep}
            onJumpToBattle={(r, c) => {
              setFollowPersonId(null);
              setJumpRequest({ r, c, ts: Date.now() });
            }}
            onSelectPerson={(pid) => {
              setSelection({ kind: 'person', personId: pid });
              setActivePersonProfileId(pid);
              setRightOpen(true);
            }}
            onClose={() => setActiveBattleReportId(null)}
          />
        );
      })()}

      {activePersonProfileId && world.people[activePersonProfileId] && (
        <PersonProfileModal
          world={world}
          person={world.people[activePersonProfileId]}
          isFollowing={followPersonId === activePersonProfileId}
          onSelectPerson={(pid) => {
            setSelection({ kind: 'person', personId: pid });
            setActivePersonProfileId(pid);
          }}
          onSelectClan={(cid) => {
            setSelection({ kind: 'clan', clanId: cid });
            setRightOpen(true);
          }}
          onToggleFollow={(pid) => {
            setFollowPersonId((curr) => (curr === pid ? null : pid));
            setSelection({ kind: 'person', personId: pid });
          }}
          onJumpToPerson={(r, c) => {
            setFollowPersonId(null);
            setJumpRequest({ r, c, ts: Date.now() });
          }}
          onClose={() => setActivePersonProfileId(null)}
        />
      )}

      {showSaves && (
        <SaveLoadModal
          world={world}
          onLoadWorld={(w) => {
            leaveBattle();
            setDismissedBattles([]);
            setDismissedVictory('');
            setWorld(w);
            setFollowPersonId(null);
            const first = Object.values(w.clans)[0];
            setSelection(first ? { kind: 'clan', clanId: first.id } : null);
          }}
          onNewWorld={(seed, story) => {
            const fresh = createInitialWorld(seed, story);
            leaveBattle();
            setDismissedBattles([]);
            setDismissedVictory('');
            setWorld(fresh);
            setFollowPersonId(null);
            const first = Object.values(fresh.clans)[0];
            setSelection(first ? { kind: 'clan', clanId: first.id } : null);
            setZoomTrigger({ dir: 'center', ts: Date.now() });
          }}
          onClose={() => setShowSaves(false)}
        />
      )}

      {showHelp && (
        <HowToPlayModal
          onClose={() => {
            localStorage.setItem(INTRO_SEEN_KEY, '1');
            setShowHelp(false);
          }}
        />
      )}

      {snapshotUrl && (
        <div
          className="fixed inset-0 z-50 bg-stone-950/80 backdrop-blur-sm flex items-center justify-center p-6"
          onClick={() => setSnapshotUrl(null)}
        >
          <div
            className="bg-[#faf8f5] border border-stone-300 rounded-md max-w-3xl w-full overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3 bg-white border-b border-stone-200 flex items-center justify-between">
              <h3 className="text-base font-serif font-semibold text-stone-900">
                World Snapshot ({world.season} Year {world.year})
              </h3>
              <button
                type="button"
                onClick={() => setSnapshotUrl(null)}
                className="text-xs font-medium text-stone-600 hover:text-stone-900"
              >
                Close
              </button>
            </div>
            <div className="p-4 bg-[#121620] flex justify-center">
              <img
                src={snapshotUrl}
                alt="Isometric clan world snapshot"
                className="max-h-[60vh] object-contain border border-stone-700"
              />
            </div>
            <div className="px-5 py-3 bg-white border-t border-stone-200 flex justify-end gap-3">
              <a
                href={snapshotUrl}
                download={`kinsfolk-y${world.year}-${world.season.toLowerCase()}.png`}
                className="px-4 py-1.5 text-xs font-semibold bg-stone-900 text-white rounded hover:bg-stone-800"
              >
                Download PNG
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
