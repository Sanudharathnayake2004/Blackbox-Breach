"use client";

import { useEffect, useMemo, useState } from "react";
import {
  CLUE_REVEAL_INTERVAL_MS,
  EJECTION_RESULT_DURATION_MS,
  EJECTION_SUSPENSE_MS,
  TARGET_ROUND_WINS,
  type GamePhase,
  type MatchScores,
  type PublicPlayer,
} from "@blackbox/shared";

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

export function ScorePips({ scores }: { scores: MatchScores }) {
  return (
    <div className="flex items-center gap-4 font-mono text-xs uppercase tracking-[0.2em]">
      <div className="flex items-center gap-2">
        <span className="text-emerald-300">OPS {scores.operators}</span>
        <div className="flex gap-1.5">
          {Array.from({ length: TARGET_ROUND_WINS }, (_, idx) => (
            <span
              key={`op-${idx}`}
              className={`h-3 w-3 rounded-full border ${
                idx < scores.operators
                  ? "border-emerald-300 bg-emerald-400"
                  : "border-[#2A2F3A] bg-[#0A0B0E]"
              }`}
            />
          ))}
        </div>
      </div>
      <span className="text-zinc-600">—</span>
      <div className="flex items-center gap-2">
        <span className="text-red-300">SAB {scores.saboteurs}</span>
        <div className="flex gap-1.5">
          {Array.from({ length: TARGET_ROUND_WINS }, (_, idx) => (
            <span
              key={`sab-${idx}`}
              className={`h-3 w-3 rounded-full border ${
                idx < scores.saboteurs
                  ? "border-red-300 bg-red-500"
                  : "border-[#2A2F3A] bg-[#0A0B0E]"
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// BLACKBOX_REPORT VIEW
// ============================================================================

interface BlackboxReportViewProps {
  roomCode: string;
  state: Extract<GamePhase, { phase: "BLACKBOX_REPORT" }>;
  nowMs: number;
  onStartVoteEarly: () => void;
  onResetToLobby: () => void;
}

export function BlackboxReportView({
  roomCode,
  state,
  nowMs,
  onStartVoteEarly,
  onResetToLobby,
}: BlackboxReportViewProps) {
  const [revealedCount, setRevealedCount] = useState(0);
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
    <main className="flex min-h-screen flex-col bg-[#0A0B0E] px-6 py-6 text-zinc-100 lg:px-10 lg:py-8">
      <header className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 border-b border-[#2A2F3A] pb-4">
        <div className="flex items-center gap-4">
          <span className="font-mono text-sm font-semibold uppercase tracking-[0.3em] text-zinc-400">
            BLACKBOX REPORT · ROUND {state.round} · {roomCode}
          </span>
          <ScorePips scores={state.scores} />
        </div>
        <div className="flex items-center gap-4">
          <div className="rounded-xl border border-[#2A2F3A] bg-[#111319] px-4 py-1.5 text-center">
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-zinc-500">
              DEBATE TIMER
            </p>
            <p
              data-testid="blackbox-debate-timer"
              className="font-mono text-2xl font-black tabular-nums text-amber-300"
            >
              {formatTimerClock(remainingMs)}
            </p>
          </div>
          <button
            type="button"
            onClick={onResetToLobby}
            className="cursor-pointer rounded-lg border border-[#2A2F3A] bg-[#111319] px-3 py-2 font-mono text-xs uppercase tracking-[0.18em] text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-200"
          >
            ABORT
          </button>
        </div>
      </header>

      <section className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center py-8">
        {/* Outcome Banner */}
        <div
          className={`rounded-2xl border p-7 text-center ${
            isStabilized
              ? "border-emerald-400/50 bg-emerald-950/30"
              : "border-red-500/50 bg-red-950/30"
          }`}
        >
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-zinc-300">
            ROUND {state.round} TELEMETRY SNAPSHOT · ENDED AT{" "}
            {formatSecondsFixed(state.endedAtSec)}
          </p>
          <h1
            data-testid="round-outcome-banner"
            className={`mt-2 font-mono text-5xl font-black tracking-[0.12em] sm:text-7xl ${
              isStabilized ? "text-emerald-300" : "text-red-400"
            }`}
          >
            {isStabilized
              ? "STABILIZED"
              : `MELTDOWN AT ${formatSecondsFixed(state.endedAtSec)}`}
          </h1>
        </div>

        {/* Staggered 800ms Blackbox Terminal Feed */}
        <div className="mt-7 rounded-2xl border border-[#2A2F3A] bg-[#111319] p-6 lg:p-8">
          <div className="mb-5 flex items-center justify-between border-b border-[#2A2F3A] pb-3 font-mono text-xs uppercase tracking-[0.28em]">
            <span className="text-cyan-300">
              BLACKBOX FLIGHT RECORDER // ANONYMOUS TELEMETRY
            </span>
            <span className="text-zinc-500">
              {revealedCount} / {state.clues.length} LOGGED
            </span>
          </div>

          <ul
            data-testid="blackbox-clue-list"
            className="min-h-[220px] space-y-3.5 font-mono text-lg text-zinc-100 sm:text-xl"
          >
            {state.clues.slice(0, revealedCount).map((clue, index) => {
              const isSummary = clue.startsWith("[SUMMARY]");
              return (
                <li
                  key={`${state.round}-${index}`}
                  data-testid="blackbox-clue-line"
                  className={`rounded-xl border px-5 py-4 transition-all ${
                    isSummary
                      ? "border-cyan-500/35 bg-cyan-950/20 text-cyan-100"
                      : "border-[#2A2F3A] bg-[#0A0B0E] text-zinc-100"
                  }`}
                >
                  <span className="mr-3 text-cyan-400">&gt;</span>
                  {clue}
                </li>
              );
            })}

            {revealedCount < state.clues.length && (
              <li className="flex items-center gap-3 px-5 py-3 text-sm uppercase tracking-[0.25em] text-zinc-500">
                <span className="inline-block h-3 w-2 animate-pulse bg-cyan-400" />
                DECRYPTING TELEMETRY STREAM...
              </li>
            )}
          </ul>
        </div>

        {/* Host Action CTA */}
        <div className="mt-8 flex flex-col items-center gap-3">
          <button
            type="button"
            data-testid="start-vote-early-btn"
            onClick={onStartVoteEarly}
            className={`cursor-pointer rounded-2xl border-2 px-12 py-5 font-mono text-xl font-black uppercase tracking-[0.22em] transition ${
              matchPointReached
                ? "border-amber-300 bg-amber-500/20 text-amber-100 shadow-[0_0_28px_rgba(251,191,36,0.25)] hover:bg-amber-500/30"
                : "border-cyan-400 bg-cyan-500/15 text-cyan-100 shadow-[0_0_24px_rgba(34,211,238,0.2)] hover:bg-cyan-500/25"
            }`}
          >
            {matchPointReached ? "VIEW FINAL RESULTS" : "START VOTE NOW"}
          </button>
          <p className="font-mono text-xs uppercase tracking-[0.24em] text-zinc-500">
            {matchPointReached
              ? "MATCH POINT REACHED — PROCEED TO FINAL DEBRIEF"
              : "AUTO-ADVANCES TO LOCKOUT VOTE WHEN DEBATE TIMER EXPIRES"}
          </p>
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
  onResetToLobby: () => void;
}

export function LockoutVoteView({
  roomCode,
  state,
  nowMs,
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
    <main className="flex min-h-screen flex-col bg-[#0A0B0E] px-6 py-6 text-zinc-100 lg:px-10 lg:py-8">
      <header className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-4 border-b border-[#2A2F3A] pb-4">
        <div className="flex items-center gap-4">
          <span className="rounded-md border border-white/40 bg-white/10 px-3 py-1 font-mono text-xs font-bold uppercase tracking-[0.24em] text-white">
            LOCKOUT VOTE · ROUND {state.round} · {roomCode}
          </span>
          <ScorePips scores={state.scores} />
        </div>

        <div className="flex items-center gap-4">
          <div
            data-testid="votes-locked-badge"
            className="rounded-xl border border-cyan-400/50 bg-cyan-950/30 px-5 py-2 font-mono text-sm font-black uppercase tracking-[0.2em] text-cyan-200"
          >
            VOTES LOCKED: {state.votesLockedCount} / {state.totalEligibleVoters}
          </div>
          <span className="font-mono text-2xl font-black tabular-nums text-zinc-300">
            {formatTimerClock(remainingMs)}
          </span>
          <button
            type="button"
            onClick={onResetToLobby}
            className="cursor-pointer rounded-lg border border-[#2A2F3A] bg-[#111319] px-3 py-2 font-mono text-xs uppercase tracking-[0.18em] text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-200"
          >
            ABORT
          </button>
        </div>
      </header>

      <section className="mx-auto flex w-full max-w-7xl flex-1 flex-col justify-center py-8">
        <div className="mb-8 text-center">
          <p className="font-mono text-xs uppercase tracking-[0.35em] text-zinc-400">
            {state.isTallying
              ? "SWEEP COMPLETE"
              : "EYES ON TV · SPOTLIGHT SWEEPING EVERY 2 SECONDS"}
          </p>
          <h1 className="mt-3 text-4xl font-black tracking-tight text-white sm:text-5xl">
            {state.isTallying
              ? "TALLYING LOCKOUT VOTES..."
              : "TAP PHONE TO LOCK OUT · HOLD 1.5s TO SKIP"}
          </h1>
        </div>

        {/* 2x5 Grid of Alive Players with High-Contrast White Spotlight */}
        <div
          data-testid="vote-spotlight-grid"
          className="grid grid-cols-2 gap-4 sm:grid-cols-5"
        >
          {orderedAlivePlayers.map((player, index) => {
            const isSpotlighted = activeSpotlightId === player.id;
            const hasPassed =
              state.isTallying || index < state.currentIndex;

            return (
              <div
                key={player.id}
                data-testid="vote-player-card"
                data-spotlight={isSpotlighted ? "true" : "false"}
                className={`flex min-h-[156px] flex-col justify-between rounded-2xl p-5 transition-all duration-150 ${
                  isSpotlighted
                    ? "scale-[1.03] border-4 border-white bg-zinc-100/15 shadow-[0_0_40px_rgba(255,255,255,0.45)]"
                    : hasPassed
                      ? "border border-[#1E232D] bg-[#0E1016] opacity-55"
                      : "border border-[#2A2F3A] bg-[#111319]"
                }`}
              >
                <div className="flex items-center justify-between font-mono text-xs uppercase tracking-[0.22em]">
                  <span className={isSpotlighted ? "font-bold text-white" : "text-zinc-500"}>
                    #{String(index + 1).padStart(2, "0")}
                  </span>
                  {isSpotlighted && (
                    <span className="rounded bg-white px-2 py-0.5 text-[10px] font-black text-black">
                      SPOTLIGHT
                    </span>
                  )}
                </div>

                <p
                  className={`truncate text-2xl font-black tracking-tight ${
                    isSpotlighted ? "text-white" : "text-zinc-200"
                  }`}
                >
                  {player.name}
                </p>

                <p
                  className={`font-mono text-[11px] uppercase tracking-[0.2em] ${
                    isSpotlighted ? "text-zinc-200" : "text-zinc-600"
                  }`}
                >
                  {isSpotlighted
                    ? "TAP NOW TO VOTE"
                    : hasPassed
                      ? "PASSED"
                      : "STANDBY"}
                </p>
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
}

export function EjectionResultView({
  roomCode,
  state,
  nowMs,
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
    <main className="flex min-h-screen flex-col bg-[#0A0B0E] px-6 py-6 text-zinc-100 lg:px-10 lg:py-8">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between border-b border-[#2A2F3A] pb-4">
        <span className="font-mono text-sm font-semibold uppercase tracking-[0.3em] text-zinc-400">
          LOCKOUT VERDICT · ROUND {state.round} · {roomCode}
        </span>
        <ScorePips scores={state.scores} />
      </header>

      <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center py-10 text-center">
        {inSuspense ? (
          <div
            data-testid="ejection-suspense"
            className="w-full rounded-3xl border border-[#2A2F3A] bg-[#111319] px-8 py-20"
          >
            <p className="font-mono text-sm uppercase tracking-[0.4em] text-amber-400">
              VERIFYING CONSENSUS
            </p>
            <h1 className="mt-5 animate-pulse font-mono text-5xl font-black tracking-[0.15em] text-zinc-100 sm:text-6xl">
              PROCESSING LOCKOUT...
            </h1>
          </div>
        ) : ejectedPlayer && state.ejectedRole ? (
          <div
            data-testid="ejection-revealed"
            className={`w-full rounded-3xl border-2 px-8 py-16 ${
              state.ejectedRole === "SABOTEUR"
                ? "border-red-500/70 bg-red-950/30"
                : "border-emerald-400/60 bg-emerald-950/25"
            }`}
          >
            <p className="font-mono text-sm uppercase tracking-[0.35em] text-zinc-300">
              OPERATIVE LOCKED OUT OF MAIN GRID
            </p>
            <h1 className="mt-4 text-6xl font-black tracking-tight text-white sm:text-7xl">
              {ejectedPlayer.name}
            </h1>
            <div className="mt-6 inline-flex items-center gap-3 rounded-xl border border-white/20 bg-black/40 px-8 py-4">
              <span className="font-mono text-sm uppercase tracking-[0.25em] text-zinc-400">
                CONFIRMED ROLE:
              </span>
              <span
                data-testid="ejected-role-label"
                className={`font-mono text-3xl font-black tracking-[0.18em] ${
                  state.ejectedRole === "SABOTEUR"
                    ? "text-red-400"
                    : "text-emerald-300"
                }`}
              >
                {state.ejectedRole}
              </span>
            </div>
            <p className="mt-8 font-mono text-xs uppercase tracking-[0.28em] text-zinc-400">
              REASSIGNED TO BACKUP RELAY · 1 CHARGE PER FUTURE CRISIS ROUND
            </p>
          </div>
        ) : (
          <div
            data-testid="ejection-no-consensus"
            className="w-full rounded-3xl border border-[#2A2F3A] bg-[#111319] px-8 py-20"
          >
            <p className="font-mono text-sm uppercase tracking-[0.35em] text-zinc-400">
              VOTE RESULT
            </p>
            <h1 className="mt-4 font-mono text-4xl font-black tracking-[0.12em] text-zinc-100 sm:text-6xl">
              NO CONSENSUS — NO ONE LOCKED OUT
            </h1>
            <p className="mt-6 font-mono text-xs uppercase tracking-[0.26em] text-zinc-500">
              ALL ACTIVE OPERATIVES REMAIN ON THE MAIN GRID
            </p>
          </div>
        )}

        <div className="mt-10 rounded-2xl border border-[#2A2F3A] bg-[#111319] px-8 py-4">
          <ScorePips scores={state.scores} />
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
  onPlayAgain: () => void;
}

export function GameOverView({
  roomCode,
  state,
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
    <main className="flex min-h-screen flex-col bg-[#0A0B0E] px-6 py-6 text-zinc-100 lg:px-10 lg:py-8">
      <header className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-4 border-b border-[#2A2F3A] pb-4">
        <span className="font-mono text-sm font-semibold uppercase tracking-[0.3em] text-zinc-400">
          MATCH DEBRIEF · {roomCode}
        </span>
        <ScorePips scores={state.scores} />
      </header>

      <section className="mx-auto flex w-full max-w-7xl flex-1 flex-col justify-center gap-8 py-8">
        {/* Winning Faction Banner */}
        <div
          data-testid="game-over-banner"
          className={`rounded-3xl border-2 px-8 py-10 text-center ${
            operatorsWon
              ? "border-emerald-400/70 bg-emerald-950/30"
              : "border-red-500/70 bg-red-950/30"
          }`}
        >
          <p className="font-mono text-xs uppercase tracking-[0.4em] text-zinc-300">
            BLACKBOX BREACH CONCLUDED
          </p>
          <h1
            className={`mt-3 font-mono text-5xl font-black tracking-[0.14em] sm:text-7xl ${
              operatorsWon ? "text-emerald-300" : "text-red-400"
            }`}
          >
            {operatorsWon ? "OPERATORS WIN" : "SABOTEURS WIN"}
          </h1>
          <p className="mt-3 font-mono text-sm uppercase tracking-[0.26em] text-zinc-300">
            FINAL SCORE · OPS {state.scores.operators} — SAB{" "}
            {state.scores.saboteurs}
          </p>
        </div>

        {/* 3 Telemetry Superlative Award Cards */}
        <div>
          <p className="mb-3 font-mono text-xs uppercase tracking-[0.28em] text-zinc-500">
            TELEMETRY SUPERLATIVES
          </p>
          <div
            data-testid="match-awards-grid"
            className="grid grid-cols-1 gap-4 sm:grid-cols-3"
          >
            {state.awards.map((award) => (
              <div
                key={award.title}
                className="rounded-2xl border border-[#2A2F3A] bg-[#111319] p-6"
              >
                <p className="font-mono text-xs font-bold uppercase tracking-[0.28em] text-amber-300">
                  {award.title}
                </p>
                <p className="mt-2 truncate text-3xl font-black text-white">
                  {award.playerName}
                </p>
                <p className="mt-1 font-mono text-sm uppercase tracking-[0.2em] text-zinc-400">
                  {award.stat}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Full Role Reveal Roster */}
        <div>
          <p className="mb-3 font-mono text-xs uppercase tracking-[0.28em] text-zinc-500">
            FULL OPERATIVE DOSSIER
          </p>
          <div
            data-testid="game-over-roster"
            className="grid grid-cols-2 gap-3 sm:grid-cols-5"
          >
            {sortedRoster.map((player) => {
              const role = state.roles[player.id] ?? "OPERATOR";
              const isSaboteur = role === "SABOTEUR";
              const stats = state.playerStats[player.id];

              return (
                <div
                  key={player.id}
                  className={`rounded-xl border p-4 ${
                    isSaboteur
                      ? "border-red-500/70 bg-red-950/30"
                      : "border-[#2A2F3A] bg-[#111319]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-lg font-bold text-zinc-100">
                      {player.name}
                    </p>
                    {!player.isAlive && (
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[9px] uppercase text-zinc-400">
                        LOCKED
                      </span>
                    )}
                  </div>
                  <p
                    className={`mt-1 font-mono text-xs font-bold uppercase tracking-[0.2em] ${
                      isSaboteur ? "text-red-400" : "text-emerald-300"
                    }`}
                  >
                    {role}
                  </p>
                  {stats && (
                    <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-500">
                      {stats.totalHoldSec.toFixed(1)}s · {stats.surgeTaps}T ·{" "}
                      {stats.overheats} OH
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Play Again CTA */}
        <div className="flex justify-center pt-2">
          <button
            type="button"
            data-testid="play-again-btn"
            onClick={onPlayAgain}
            className="cursor-pointer rounded-2xl border-2 border-emerald-400 bg-emerald-500/20 px-14 py-5 font-mono text-xl font-black uppercase tracking-[0.24em] text-emerald-100 shadow-[0_0_28px_rgba(52,211,153,0.25)] transition hover:bg-emerald-500/30"
          >
            PLAY AGAIN
          </button>
        </div>
      </section>
    </main>
  );
}
