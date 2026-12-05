"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CLUE_REVEAL_INTERVAL_MS,
  EJECTION_RESULT_DURATION_MS,
  EJECTION_SUSPENSE_MS,
  TARGET_ROUND_WINS,
  type GamePhase,
  type PublicPlayer,
} from "@blackbox/shared";
import {
  HostHeader,
  ScorePips,
  type HostAudioControlProps,
} from "@/components/host/HostHeader";

export { ScorePips };

function formatTimerClock(remainingMs: number): string {
  const clampedSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const mins = Math.floor(clampedSec / 60);
  const secs = clampedSec % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function formatSecondsFixed(sec: number): string {
  const whole = Math.max(0, Math.round(sec));
  return `0:${String(whole).padStart(2, "0")}`;
}

// ============================================================================
// BLACKBOX_REPORT VIEW
// ============================================================================

interface BlackboxReportViewProps {
  roomCode: string;
  state: Extract<GamePhase, { phase: "BLACKBOX_REPORT" }>;
  nowMs: number;
  audio: HostAudioControlProps;
  onClueRevealed: () => void;
  onStartVoteEarly: () => void;
  onResetToLobby: () => void;
}

export function BlackboxReportView({
  roomCode,
  state,
  nowMs,
  audio,
  onClueRevealed,
  onStartVoteEarly,
  onResetToLobby,
}: BlackboxReportViewProps) {
  const [revealedCount, setRevealedCount] = useState(0);
  const onClueRevealedRef = useRef(onClueRevealed);
  onClueRevealedRef.current = onClueRevealed;

  const cluesKey = `${state.round}:${state.clues.join("\n")}`;

  useEffect(() => {
    setRevealedCount(0);
    if (state.clues.length === 0) {
      return;
    }

    const timers: ReturnType<typeof setTimeout>[] = [];
    for (let idx = 0; idx < state.clues.length; idx += 1) {
      const timer = setTimeout(() => {
        setRevealedCount((prev) => Math.max(prev, idx + 1));
        onClueRevealedRef.current();
      }, (idx + 1) * CLUE_REVEAL_INTERVAL_MS);
      timers.push(timer);
    }

    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
    };
  }, [cluesKey, state.clues.length]);

  const isStabilized = state.roundOutcome === "STABILIZED";
  const remainingMs = Math.max(0, state.endsAt - nowMs);
  const matchPointReached =
    state.scores.operators >= TARGET_ROUND_WINS ||
    state.scores.saboteurs >= TARGET_ROUND_WINS;

  return (
    <main className="flex h-screen w-screen flex-col overflow-hidden bg-[#0A0B0E] text-zinc-100 select-none">
      <HostHeader
        roomCode={roomCode}
        phase="BLACKBOX_REPORT"
        round={state.round}
        scores={state.scores}
        audio={audio}
        onResetToLobby={onResetToLobby}
      />

      <section className="mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col justify-between gap-3.5 px-6 py-3.5 2xl:gap-6 2xl:px-10 2xl:py-6">
        {/* Outcome Banner + 60s Debate Timer */}
        <div className="grid shrink-0 grid-cols-12 gap-4 2xl:gap-6">
          <div
            className={`col-span-9 flex flex-col justify-center rounded-2xl border-2 px-6 py-3.5 2xl:px-8 2xl:py-6 ${
              isStabilized
                ? "border-emerald-400/60 bg-emerald-950/35 shadow-[0_0_40px_rgba(52,211,153,0.12)]"
                : "border-red-500/65 bg-red-950/35 shadow-[0_0_40px_rgba(239,68,68,0.16)]"
            }`}
          >
            <p className="font-mono text-xs font-bold uppercase tracking-[0.34em] text-zinc-300 2xl:text-sm">
              ROUND {state.round} TELEMETRY SNAPSHOT · ENDED AT{" "}
              {formatSecondsFixed(state.endedAtSec)}
            </p>
            <h1
              data-testid="round-outcome-banner"
              className={`mt-1 font-mono text-4xl font-black tracking-[0.1em] 2xl:text-7xl ${
                isStabilized ? "text-emerald-300" : "text-red-400"
              }`}
            >
              {isStabilized
                ? "STABILIZED"
                : `MELTDOWN AT ${formatSecondsFixed(state.endedAtSec)}`}
            </h1>
          </div>

          <div className="col-span-3 flex flex-col items-center justify-center rounded-2xl border border-[#2A2F3A] bg-[#11141C] px-4 py-2.5 text-center 2xl:py-4">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.28em] text-zinc-400">
              DEBATE TIMER
            </p>
            <p
              data-testid="blackbox-debate-timer"
              className="mt-1 font-mono text-4xl font-black tabular-nums text-amber-300 2xl:text-6xl"
            >
              {formatTimerClock(remainingMs)}
            </p>
          </div>
        </div>

        {/* Staggered 800ms Blackbox Terminal Feed */}
        <div className="tv-terminal-scanlines relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-cyan-500/30 bg-[#0D1017] p-4 shadow-[inset_0_0_50px_rgba(0,0,0,0.65)] 2xl:p-8">
          <div className="mb-3 flex shrink-0 items-center justify-between border-b border-[#242B38] pb-2.5 font-mono text-xs font-bold uppercase tracking-[0.28em] 2xl:mb-5 2xl:pb-3 2xl:text-sm">
            <span className="flex items-center gap-2.5 text-cyan-300">
              <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)]" />
              BLACKBOX FLIGHT RECORDER // ANONYMOUS TELEMETRY
            </span>
            <span className="text-zinc-400">
              {revealedCount} / {state.clues.length} LOGGED
            </span>
          </div>

          <ul
            data-testid="blackbox-clue-list"
            className="flex min-h-0 flex-1 flex-col justify-start gap-2 overflow-hidden font-mono text-base text-zinc-100 2xl:justify-center 2xl:gap-4 2xl:text-2xl"
          >
            {state.clues.slice(0, revealedCount).map((clue, index) => {
              const isSummary = clue.startsWith("[SUMMARY]");
              return (
                <li
                  key={`${state.round}-${index}`}
                  data-testid="blackbox-clue-line"
                  className={`animate-tv-clue-enter rounded-xl border px-4 py-2.5 leading-snug 2xl:px-6 2xl:py-4 ${
                    isSummary
                      ? "border-cyan-400/45 bg-cyan-950/30 text-cyan-100"
                      : "border-[#283040] bg-[#0A0C12]/90 text-zinc-50"
                  }`}
                >
                  <span className="mr-3 font-black text-cyan-400">&gt;</span>
                  {clue}
                </li>
              );
            })}

            {revealedCount < state.clues.length && (
              <li className="flex items-center gap-3 px-4 py-1.5 font-mono text-xs uppercase tracking-[0.26em] text-cyan-400/80 2xl:px-5 2xl:py-2 2xl:text-base">
                <span className="inline-block h-3.5 w-2 animate-pulse bg-cyan-400 2xl:h-4 2xl:w-2.5" />
                DECRYPTING TELEMETRY STREAM...
              </li>
            )}
          </ul>
        </div>

        {/* Host Action CTA */}
        <div className="flex shrink-0 items-center justify-between gap-6">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-zinc-400 2xl:text-sm">
            {matchPointReached
              ? "MATCH POINT REACHED — PROCEED TO FINAL DEBRIEF"
              : "DISCUSS TELEMETRY · AUTO-ADVANCES TO LOCKOUT VOTE WHEN TIMER EXPIRES"}
          </p>
          <button
            type="button"
            data-testid="start-vote-early-btn"
            onClick={onStartVoteEarly}
            className={`shrink-0 cursor-pointer rounded-2xl border-2 px-10 py-3 font-mono text-lg font-black uppercase tracking-[0.22em] transition 2xl:px-14 2xl:py-5 2xl:text-2xl ${
              matchPointReached
                ? "border-amber-300 bg-amber-500/20 text-amber-100 shadow-[0_0_32px_rgba(251,191,36,0.28)] hover:bg-amber-500/30"
                : "border-cyan-400 bg-cyan-500/15 text-cyan-100 shadow-[0_0_28px_rgba(34,211,238,0.24)] hover:bg-cyan-500/25"
            }`}
          >
            {matchPointReached ? "VIEW FINAL RESULTS" : "START VOTE NOW"}
          </button>
        </div>
      </section>
    </main>
  );
}

// ============================================================================
// LOCKOUT_VOTE VIEW
// ============================================================================

interface LockoutVoteViewProps {
  roomCode: string;
  state: Extract<GamePhase, { phase: "LOCKOUT_VOTE" }>;
  nowMs: number;
  audio: HostAudioControlProps;
  onResetToLobby: () => void;
}

export function LockoutVoteView({
  roomCode,
  state,
  nowMs,
  audio,
  onResetToLobby,
}: LockoutVoteViewProps) {
  const playerMap = useMemo(() => {
    const map = new Map<string, PublicPlayer>();
    for (const player of state.players) {
      map.set(player.id, player);
    }
    return map;
  }, [state.players]);

  const orderedAlivePlayers = useMemo(() => {
    const list: PublicPlayer[] = [];
    for (const id of state.spotlightOrder) {
      const player = playerMap.get(id);
      if (player) {
        list.push(player);
      }
    }
    return list;
  }, [playerMap, state.spotlightOrder]);

  const activeSpotlightId = !state.isTallying
    ? state.spotlightOrder[state.currentIndex] ?? null
    : null;
  const remainingMs = Math.max(0, state.endsAt - nowMs);

  return (
    <main className="flex h-screen w-screen flex-col overflow-hidden bg-[#0A0B0E] text-zinc-100 select-none">
      <HostHeader
        roomCode={roomCode}
        phase="LOCKOUT_VOTE"
        round={state.round}
        scores={state.scores}
        audio={audio}
        onResetToLobby={onResetToLobby}
      />

      <section className="mx-auto flex min-h-0 w-full max-w-[1680px] flex-1 flex-col gap-5 px-6 py-5 xl:gap-7 xl:px-10 xl:py-7">
        {/* Top Instruction + Oversized Votes Locked Badge */}
        <div className="flex shrink-0 items-center justify-between gap-6">
          <div>
            <p className="font-mono text-xs font-bold uppercase tracking-[0.34em] text-zinc-400 xl:text-sm">
              {state.isTallying
                ? "SPOTLIGHT SWEEP COMPLETE"
                : "EYES ON TV · SPOTLIGHT ADVANCES EVERY 2.0 SECONDS"}
            </p>
            <h1 className="mt-1.5 text-3xl font-black tracking-tight text-white lg:text-4xl xl:text-5xl">
              {state.isTallying
                ? "TALLYING LOCKOUT VOTES..."
                : "TAP TO LOCK OUT · HOLD 1.5s TO SKIP"}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-4">
            <div
              data-testid="votes-locked-badge"
              className="rounded-2xl border-2 border-cyan-400/70 bg-cyan-950/40 px-6 py-3 font-mono text-xl font-black uppercase tracking-[0.18em] text-cyan-100 shadow-[0_0_28px_rgba(34,211,238,0.2)] xl:px-8 xl:py-4 xl:text-3xl"
            >
              VOTES LOCKED: {state.votesLockedCount} /{" "}
              {state.totalEligibleVoters}
            </div>
            <div className="rounded-2xl border border-[#2A2F3A] bg-[#11141C] px-5 py-3 text-center xl:px-6 xl:py-4">
              <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-zinc-500">
                TIMER
              </p>
              <p className="font-mono text-2xl font-black tabular-nums text-zinc-100 xl:text-3xl">
                {formatTimerClock(remainingMs)}
              </p>
            </div>
          </div>
        </div>

        {/* Bold 2x5 Grid of Alive Operative Cards with Blazing White Spotlight */}
        <div
          data-testid="vote-spotlight-grid"
          className="grid min-h-0 flex-1 grid-cols-5 grid-rows-2 gap-4 xl:gap-6"
        >
          {orderedAlivePlayers.map((player, index) => {
            const isSpotlighted = activeSpotlightId === player.id;
            const hasPassed = state.isTallying || index < state.currentIndex;

            return (
              <div
                key={player.id}
                data-testid="vote-player-card"
                data-spotlight={isSpotlighted ? "true" : "false"}
                className={`relative flex flex-col justify-between overflow-hidden rounded-2xl p-5 transition-transform duration-150 will-change-transform xl:p-6 ${
                  isSpotlighted
                    ? "z-10 scale-[1.04] border-4 border-white bg-white/15 shadow-[0_0_48px_rgba(255,255,255,0.5)]"
                    : hasPassed
                      ? "border border-[#1E232D] bg-[#0D1016] opacity-45"
                      : "border border-[#2A303E] bg-[#12151E]"
                }`}
              >
                <div className="flex items-center justify-between font-mono text-xs uppercase tracking-[0.22em] xl:text-sm">
                  <span
                    className={
                      isSpotlighted
                        ? "font-black text-white"
                        : "text-zinc-500"
                    }
                  >
                    #{String(index + 1).padStart(2, "0")}
                  </span>
                  {isSpotlighted && (
                    <span className="rounded-md bg-white px-2.5 py-0.5 text-[11px] font-black tracking-[0.2em] text-black xl:text-xs">
                      SPOTLIGHT
                    </span>
                  )}
                </div>

                <p
                  className={`truncate text-2xl font-black tracking-tight lg:text-3xl xl:text-4xl ${
                    isSpotlighted ? "text-white" : "text-zinc-200"
                  }`}
                >
                  {player.name}
                </p>

                <p
                  className={`font-mono text-xs font-bold uppercase tracking-[0.2em] xl:text-sm ${
                    isSpotlighted ? "text-white" : "text-zinc-600"
                  }`}
                >
                  {isSpotlighted
                    ? "TAP PHONE NOW"
                    : hasPassed
                      ? "PASSED"
                      : "STANDBY"}
                </p>

                {/* Smooth 2-second GPU countdown bar along bottom of active spotlight card */}
                {isSpotlighted && (
                  <div className="absolute right-0 bottom-0 left-0 h-2 bg-white/25">
                    <div
                      key={`${state.round}-${state.currentIndex}`}
                      className="animate-tv-spotlight-bar h-full w-full bg-white"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </main>
  );
}

// ============================================================================
// EJECTION_RESULT VIEW
// ============================================================================

interface EjectionResultViewProps {
  roomCode: string;
  state: Extract<GamePhase, { phase: "EJECTION_RESULT" }>;
  nowMs: number;
  audio: HostAudioControlProps;
}

export function EjectionResultView({
  roomCode,
  state,
  nowMs,
  audio,
}: EjectionResultViewProps) {
  const remainingMs = Math.max(0, state.endsAt - nowMs);
  const inSuspense =
    remainingMs > EJECTION_RESULT_DURATION_MS - EJECTION_SUSPENSE_MS;

  const ejectedPlayer = useMemo(
    () =>
      state.ejectedPlayerId
        ? state.players.find((p) => p.id === state.ejectedPlayerId) ?? null
        : null,
    [state.ejectedPlayerId, state.players]
  );

  return (
    <main className="flex h-screen w-screen flex-col overflow-hidden bg-[#0A0B0E] text-zinc-100 select-none">
      <HostHeader
        roomCode={roomCode}
        phase="EJECTION_RESULT"
        round={state.round}
        scores={state.scores}
        audio={audio}
      />

      <section className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col items-center justify-center gap-6 px-6 py-6 text-center xl:gap-10">
        {inSuspense ? (
          <div
            data-testid="ejection-suspense"
            className="w-full rounded-3xl border-2 border-amber-400/40 bg-[#11141C] px-10 py-16 shadow-[0_0_60px_rgba(251,191,36,0.08)] xl:py-24"
          >
            <p className="font-mono text-sm font-bold uppercase tracking-[0.42em] text-amber-400 xl:text-base">
              VERIFYING CONSENSUS · LOCKOUT PROTOCOL
            </p>
            <h1 className="mt-5 animate-pulse font-mono text-5xl font-black tracking-[0.14em] text-white xl:text-7xl">
              PROCESSING LOCKOUT...
            </h1>

            {/* Animated GPU Scan Bar */}
            <div className="mx-auto mt-10 h-3 w-full max-w-2xl overflow-hidden rounded-full border border-amber-400/30 bg-[#0A0B0E]">
              <div className="animate-tv-scan-sweep h-full w-1/3 rounded-full bg-gradient-to-r from-transparent via-amber-400 to-transparent" />
            </div>
          </div>
        ) : ejectedPlayer && state.ejectedRole ? (
          <div
            data-testid="ejection-revealed"
            className={`animate-tv-reveal-pop w-full rounded-3xl border-2 px-10 py-12 xl:py-16 ${
              state.ejectedRole === "SABOTEUR"
                ? "border-red-500/80 bg-red-950/35 shadow-[0_0_70px_rgba(239,68,68,0.22)]"
                : "border-emerald-400/70 bg-emerald-950/25 shadow-[0_0_70px_rgba(52,211,153,0.16)]"
            }`}
          >
            <p className="font-mono text-sm font-bold uppercase tracking-[0.38em] text-zinc-300 xl:text-base">
              OPERATIVE LOCKED OUT OF MAIN GRID
            </p>
            <h1 className="mt-4 text-6xl font-black tracking-tight text-white lg:text-7xl xl:text-8xl">
              {ejectedPlayer.name}
            </h1>
            <div className="mt-7 inline-flex items-center gap-4 rounded-2xl border border-white/25 bg-black/50 px-9 py-4 xl:px-12 xl:py-5">
              <span className="font-mono text-sm font-bold uppercase tracking-[0.26em] text-zinc-400 xl:text-base">
                CONFIRMED ROLE:
              </span>
              <span
                data-testid="ejected-role-label"
                className={`font-mono text-3xl font-black tracking-[0.2em] xl:text-5xl ${
                  state.ejectedRole === "SABOTEUR"
                    ? "text-red-400"
                    : "text-emerald-300"
                }`}
              >
                {state.ejectedRole}
              </span>
            </div>
            <p className="mt-7 font-mono text-xs font-semibold uppercase tracking-[0.28em] text-zinc-300 xl:text-sm">
              REASSIGNED TO BACKUP RELAY · 1 CHARGE PER FUTURE CRISIS ROUND
            </p>
          </div>
        ) : (
          <div
            data-testid="ejection-no-consensus"
            className="animate-tv-reveal-pop w-full rounded-3xl border-2 border-[#323A4A] bg-[#11141C] px-10 py-16 xl:py-20"
          >
            <p className="font-mono text-sm font-bold uppercase tracking-[0.38em] text-zinc-400 xl:text-base">
              LOCKOUT VERDICT
            </p>
            <h1 className="mt-4 font-mono text-4xl font-black tracking-[0.1em] text-white lg:text-5xl xl:text-7xl">
              NO CONSENSUS
            </h1>
            <p className="mt-4 font-mono text-lg font-bold uppercase tracking-[0.24em] text-zinc-300 xl:text-2xl">
              NO ONE LOCKED OUT
            </p>
            <p className="mt-6 font-mono text-xs uppercase tracking-[0.28em] text-zinc-500 xl:text-sm">
              ALL ACTIVE OPERATIVES REMAIN ON THE MAIN GRID
            </p>
          </div>
        )}

        <div className="rounded-2xl border border-[#2A2F3A] bg-[#11141C] px-9 py-4 xl:px-12 xl:py-5">
          <ScorePips scores={state.scores} size="lg" />
        </div>
      </section>
    </main>
  );
}

// ============================================================================
// GAME_OVER VIEW
// ============================================================================

interface GameOverViewProps {
  roomCode: string;
  state: Extract<GamePhase, { phase: "GAME_OVER" }>;
  audio: HostAudioControlProps;
  onPlayAgain: () => void;
}

const AWARD_ACCENTS: ReadonlyArray<{ card: string; title: string }> = [
  { card: "border-cyan-400/50 bg-cyan-950/20", title: "text-cyan-300" },
  { card: "border-amber-400/50 bg-amber-950/20", title: "text-amber-300" },
  { card: "border-purple-400/50 bg-purple-950/20", title: "text-purple-300" },
];

const DEFAULT_AWARD_ACCENT = {
  card: "border-cyan-400/50 bg-cyan-950/20",
  title: "text-cyan-300",
};

export function GameOverView({
  roomCode,
  state,
  audio,
  onPlayAgain,
}: GameOverViewProps) {
  const operatorsWon = state.winner === "OPERATORS";

  const sortedRoster = useMemo(() => {
    return [...state.players].sort((a, b) => {
      const aSab = state.roles[a.id] === "SABOTEUR" ? 0 : 1;
      const bSab = state.roles[b.id] === "SABOTEUR" ? 0 : 1;
      if (aSab !== bSab) return aSab - bSab;
      return a.name.localeCompare(b.name);
    });
  }, [state.players, state.roles]);

  return (
    <main className="flex h-screen w-screen flex-col overflow-hidden bg-[#0A0B0E] text-zinc-100 select-none">
      <HostHeader
        roomCode={roomCode}
        phase="GAME_OVER"
        scores={state.scores}
        audio={audio}
      />

      <section className="mx-auto flex min-h-0 w-full max-w-[1680px] flex-1 flex-col justify-between gap-3 px-6 py-3.5 2xl:gap-6 2xl:px-10 2xl:py-6">
        {/* Winning Faction Banner */}
        <div
          data-testid="game-over-banner"
          className={`shrink-0 rounded-2xl border-2 px-8 py-3 text-center 2xl:rounded-3xl 2xl:py-7 ${
            operatorsWon
              ? "border-emerald-400/75 bg-emerald-950/35 shadow-[0_0_60px_rgba(52,211,153,0.18)]"
              : "border-red-500/80 bg-red-950/35 shadow-[0_0_60px_rgba(239,68,68,0.22)]"
          }`}
        >
          <p className="font-mono text-xs font-bold uppercase tracking-[0.38em] text-zinc-300 2xl:text-sm">
            BLACKBOX BREACH CONCLUDED · FINAL SCORE OPS {state.scores.operators}{" "}
            — SAB {state.scores.saboteurs}
          </p>
          <h1
            className={`mt-1 font-mono text-4xl font-black tracking-[0.14em] 2xl:mt-1.5 2xl:text-7xl ${
              operatorsWon ? "text-emerald-300" : "text-red-400"
            }`}
          >
            {operatorsWon ? "OPERATORS WIN" : "SABOTEURS WIN"}
          </h1>
        </div>

        {/* 3 Telemetry Superlative Award Cards */}
        <div className="shrink-0">
          <p className="mb-1.5 font-mono text-[11px] font-bold uppercase tracking-[0.3em] text-zinc-400 2xl:mb-2 2xl:text-xs">
            TELEMETRY SUPERLATIVES
          </p>
          <div
            data-testid="match-awards-grid"
            className="grid grid-cols-3 gap-3.5 2xl:gap-5"
          >
            {state.awards.map((award, idx) => {
              const accent =
                AWARD_ACCENTS[idx % AWARD_ACCENTS.length] ?? DEFAULT_AWARD_ACCENT;
              return (
                <div
                  key={award.title}
                  className={`rounded-2xl border px-4 py-3 2xl:p-6 ${accent.card}`}
                >
                  <p
                    className={`font-mono text-[11px] font-black uppercase tracking-[0.26em] 2xl:text-sm ${accent.title}`}
                  >
                    {award.title}
                  </p>
                  <p className="mt-1 truncate text-2xl font-black text-white 2xl:mt-1.5 2xl:text-4xl">
                    {award.playerName}
                  </p>
                  <p className="mt-0.5 font-mono text-xs font-semibold uppercase tracking-[0.16em] text-zinc-300 2xl:mt-1 2xl:text-sm">
                    {award.stat}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Full Saboteur Reveal Roster (2x5 Grid) */}
        <div className="flex min-h-0 flex-1 flex-col">
          <p className="mb-1.5 shrink-0 font-mono text-[11px] font-bold uppercase tracking-[0.3em] text-zinc-400 2xl:mb-2 2xl:text-xs">
            FULL OPERATIVE DOSSIER
          </p>
          <div
            data-testid="game-over-roster"
            className="grid min-h-0 flex-1 grid-cols-5 grid-rows-2 gap-2.5 2xl:gap-4"
          >
            {sortedRoster.map((player) => {
              const role = state.roles[player.id] ?? "OPERATOR";
              const isSaboteur = role === "SABOTEUR";
              const stats = state.playerStats[player.id];

              return (
                <div
                  key={player.id}
                  className={`flex min-h-0 flex-col justify-between overflow-hidden rounded-xl border-2 px-3.5 py-2.5 2xl:p-4 ${
                    isSaboteur
                      ? "border-red-500/80 bg-red-950/35 shadow-[0_0_24px_rgba(239,68,68,0.16)]"
                      : "border-[#2A303E] bg-[#12151E]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-base font-black leading-tight text-white 2xl:text-2xl">
                      {player.name}
                    </p>
                    {!player.isAlive && (
                      <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-zinc-400 2xl:text-[10px]">
                        LOCKED
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p
                      className={`font-mono text-[11px] font-black uppercase tracking-[0.2em] 2xl:text-sm ${
                        isSaboteur ? "text-red-400" : "text-emerald-300"
                      }`}
                    >
                      {role}
                    </p>
                    {stats && (
                      <p className="mt-0.5 truncate font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-400 2xl:mt-1 2xl:text-xs">
                        {stats.totalHoldSec.toFixed(1)}s · {stats.surgeTaps}T ·{" "}
                        {stats.overheats} OH
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Play Again CTA */}
        <div className="flex shrink-0 justify-center">
          <button
            type="button"
            data-testid="play-again-btn"
            onClick={onPlayAgain}
            className="cursor-pointer rounded-2xl border-2 border-emerald-400 bg-emerald-500/20 px-12 py-3 font-mono text-lg font-black uppercase tracking-[0.24em] text-emerald-100 shadow-[0_0_32px_rgba(52,211,153,0.28)] transition hover:bg-emerald-500/30 2xl:px-20 2xl:py-5 2xl:text-2xl"
          >
            PLAY AGAIN
          </button>
        </div>
      </section>
    </main>
  );
}
