"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  getSaboteurCount,
  MAX_PLAYERS,
  MIN_PLAYERS,
  SURGE_WINDOW_MS,
  TARGET_ROUND_WINS,
  TWO_SABOTEURS_MIN_PLAYERS,
  type GamePhase,
  type LobbyPlayer,
  type MatchScores,
  type PublicPlayer,
  type RoomErrorPayload,
  type TapTestCountPayload,
} from "@blackbox/shared";
import { getSocket, resolveSocketUrl } from "@/lib/socket";
import { useWakeLock } from "@/hooks/useWakeLock";

interface HostLobbyClientProps {
  roomCode: string;
}

const DEV_BOTS_UI_ENABLED =
  process.env.NEXT_PUBLIC_ENABLE_DEV_BOTS === "true";

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1";
}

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

function ScorePips({ scores }: { scores: MatchScores }) {
  return (
    <div className="flex items-center gap-4 font-mono text-xs uppercase tracking-[0.2em]">
      <div className="flex items-center gap-2">
        <span className="text-emerald-300">OPS</span>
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
      <span className="text-zinc-600">|</span>
      <div className="flex items-center gap-2">
        <span className="text-red-300">SAB</span>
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

export function HostLobbyClient({ roomCode }: HostLobbyClientProps) {
  const [connected, setConnected] = useState(false);
  const [gameState, setGameState] = useState<GamePhase | null>(null);
  const [fatalError, setFatalError] = useState<RoomErrorPayload | null>(null);
  const [actionError, setActionError] = useState<RoomErrorPayload | null>(null);

  const [lanIp, setLanIp] = useState<string | null>(null);
  const [joinOrigin, setJoinOrigin] = useState<string>("");

  const [tapCount, setTapCount] = useState(0);
  const [lastTapPlayerName, setLastTapPlayerName] = useState<string>("");
  const [tapFlash, setTapFlash] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const actionErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Smooth local 100ms clock for countdowns & shrinking surge bar
  const currentPhase = gameState?.phase ?? "LOBBY";
  // Screen Wake Lock active on Host TV whenever the match is outside LOBBY
  useWakeLock(gameState !== null && currentPhase !== "LOBBY");
  useEffect(() => {
    if (currentPhase === "LOBBY") return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 100);
    return () => {
      window.clearInterval(timer);
    };
  }, [currentPhase]);

  // Resolve LAN IP from sessionStorage or server /health so refreshes keep a valid Wi-Fi QR URL.
  useEffect(() => {
    let cancelled = false;

    try {
      const cached = window.sessionStorage.getItem("blackbox_lan_ip");
      if (cached) {
        setLanIp(cached);
      }
    } catch {
      // Ignore storage failures.
    }

    const healthUrl = `${resolveSocketUrl()}/health`;
    fetch(healthUrl)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; lanIp?: string | null } | null) => {
        if (!cancelled && data && typeof data.lanIp === "string" && data.lanIp) {
          setLanIp(data.lanIp);
          try {
            window.sessionStorage.setItem("blackbox_lan_ip", data.lanIp);
          } catch {
            // Ignore storage failures.
          }
        }
      })
      .catch(() => {
        // Health lookup is best-effort; fallback to window.location.origin.
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Build joinOrigin whenever browser origin or detected LAN IP updates.
  useEffect(() => {
    const { hostname, port, origin } = window.location;
    if (isLoopbackHost(hostname) && lanIp) {
      const portSegment = port || "3000";
      setJoinOrigin(`http://${lanIp}:${portSegment}`);
    } else {
      setJoinOrigin(origin);
    }
  }, [lanIp]);

  // Attach host socket to room on mount and reconnect.
  useEffect(() => {
    const socket = getSocket();

    const emitHostJoin = () => {
      let hostToken: string | undefined;
      try {
        hostToken =
          window.localStorage.getItem(`blackbox_host_${roomCode}`) ?? undefined;
      } catch {
        hostToken = undefined;
      }

      socket.emit("HOST_JOIN", { roomCode, hostToken });
    };

    const handleConnect = () => {
      setConnected(true);
      setFatalError(null);
      emitHostJoin();
    };

    const handleDisconnect = () => {
      setConnected(false);
    };

    const handlePublicState = (state: GamePhase) => {
      if (state.phase === "LOBBY" && state.roomCode !== roomCode) {
        return;
      }
      setGameState(state);
      setFatalError(null);
      setNowMs(Date.now());
    };

    const handleTapTest = ({ count, lastPlayerName }: TapTestCountPayload) => {
      setTapCount(count);
      setLastTapPlayerName(lastPlayerName);

      if (count > 0) {
        setTapFlash(true);
        if (flashTimerRef.current) {
          clearTimeout(flashTimerRef.current);
        }
        flashTimerRef.current = setTimeout(() => {
          setTapFlash(false);
        }, 220);
      }
    };

    const handleRoomError = (payload: RoomErrorPayload) => {
      if (payload.code === "ROOM_NOT_FOUND" || payload.code === "NOT_HOST") {
        setFatalError(payload);
        return;
      }
      setActionError(payload);
      if (actionErrorTimerRef.current) {
        clearTimeout(actionErrorTimerRef.current);
      }
      actionErrorTimerRef.current = setTimeout(() => {
        setActionError(null);
      }, 4000);
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleDisconnect);
    socket.on("PUBLIC_STATE", handlePublicState);
    socket.on("TAP_TEST_COUNT", handleTapTest);
    socket.on("ROOM_ERROR", handleRoomError);

    if (socket.connected) {
      handleConnect();
    }

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect_error", handleDisconnect);
      socket.off("PUBLIC_STATE", handlePublicState);
      socket.off("TAP_TEST_COUNT", handleTapTest);
      socket.off("ROOM_ERROR", handleRoomError);
      if (flashTimerRef.current) {
        clearTimeout(flashTimerRef.current);
      }
      if (actionErrorTimerRef.current) {
        clearTimeout(actionErrorTimerRef.current);
      }
    };
  }, [roomCode]);

  const handleStartGame = () => {
    setActionError(null);
    getSocket().emit("START_GAME", { roomCode });
  };

  const handleSpawnDevBots = () => {
    setActionError(null);
    getSocket().emit("SPAWN_DEV_BOTS", { roomCode });
  };

  const handleClearDevBots = () => {
    setActionError(null);
    getSocket().emit("CLEAR_DEV_BOTS", { roomCode });
  };

  const handleResetToLobby = () => {
    setActionError(null);
    getSocket().emit("RESET_TO_LOBBY", { roomCode });
  };

  const lobbyPlayers: LobbyPlayer[] =
    gameState?.phase === "LOBBY" ? gameState.players : [];
  const joinUrl = joinOrigin ? `${joinOrigin}/play/${roomCode}` : `/play/${roomCode}`;
  const playerCount = lobbyPlayers.length;
  const connectedCount = useMemo(
    () => lobbyPlayers.filter((p) => p.connected).length,
    [lobbyPlayers]
  );
  const botCount = useMemo(
    () => lobbyPlayers.filter((p) => p.isBot).length,
    [lobbyPlayers]
  );
  const saboteurCount = getSaboteurCount(Math.max(playerCount, MIN_PLAYERS));
  const canStart = playerCount >= MIN_PLAYERS && playerCount <= MAX_PLAYERS;
  const roomReady = gameState !== null;

  const slots = useMemo(
    () => Array.from({ length: MAX_PLAYERS }, (_, i) => lobbyPlayers[i] ?? null),
    [lobbyPlayers]
  );

  if (fatalError) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#0A0B0E] px-6 py-12 text-center text-zinc-100">
        <div className="w-full max-w-lg rounded-2xl border border-red-500/40 bg-[#111319] p-10">
          <p className="mb-2 font-mono text-xs uppercase tracking-[0.25em] text-red-400">
            ROOM ERROR · {fatalError.code}
          </p>
          <h1 className="mb-4 font-mono text-4xl font-bold tracking-[0.2em] text-zinc-100">
            {roomCode}
          </h1>
          <p className="mb-8 text-base text-zinc-300">{fatalError.message}</p>
          <Link
            href="/host"
            className="inline-flex items-center justify-center rounded-xl border border-emerald-400/60 bg-emerald-500/15 px-6 py-3 font-mono text-sm font-semibold uppercase tracking-[0.2em] text-emerald-200 transition hover:bg-emerald-500/25"
          >
            CREATE NEW ROOM
          </Link>
        </div>
      </main>
    );
  }

  // --- ROLE_BRIEFING VIEW ---
  if (gameState?.phase === "ROLE_BRIEFING") {
    const total = gameState.players.length;
    const readyCount = gameState.confirmedIds.length;
    const confirmedSet = new Set(gameState.confirmedIds);
    const remainingMs = Math.max(0, gameState.endsAt - nowMs);
    const readyPct = total > 0 ? Math.round((readyCount / total) * 100) : 0;

    return (
      <main className="flex min-h-screen flex-col bg-[#0A0B0E] px-8 py-8 text-zinc-100">
        <header className="mx-auto flex w-full max-w-6xl items-center justify-between border-b border-[#2A2F3A] pb-4">
          <div className="flex items-center gap-4">
            <span className="font-mono text-sm font-semibold uppercase tracking-[0.3em] text-zinc-400">
              BLACKBOX BREACH · {roomCode}
            </span>
            <span className="rounded-md border border-amber-400/40 bg-amber-500/10 px-2.5 py-1 font-mono text-xs uppercase tracking-[0.2em] text-amber-300">
              ROLE BRIEFING
            </span>
          </div>
          <div className="flex items-center gap-4">
            <span className="font-mono text-2xl font-black tabular-nums text-amber-300">
              {formatTimerClock(remainingMs)}
            </span>
            <button
              type="button"
              onClick={handleResetToLobby}
              className="cursor-pointer rounded-lg border border-[#2A2F3A] bg-[#111319] px-3 py-1.5 font-mono text-xs uppercase tracking-[0.18em] text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-200"
            >
              ABORT TO LOBBY
            </button>
          </div>
        </header>

        <section className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center py-10 text-center">
          <p className="font-mono text-sm uppercase tracking-[0.35em] text-amber-400">
            PRIVATE AUTHENTICATION IN PROGRESS
          </p>
          <h1 className="mt-4 max-w-4xl text-4xl font-black tracking-tight text-zinc-50 sm:text-6xl">
            SHIELD YOUR SCREEN. HOLD 2s TO AUTHENTICATE.
          </h1>

          {/* X / N READY Progress Bar */}
          <div className="mt-12 w-full max-w-3xl rounded-2xl border border-[#2A2F3A] bg-[#111319] p-6">
            <div className="mb-3 flex items-baseline justify-between font-mono">
              <span className="text-sm uppercase tracking-[0.25em] text-zinc-400">
                OPERATIVES READY
              </span>
              <span className="text-3xl font-black tabular-nums text-emerald-300">
                {readyCount} / {total} READY
              </span>
            </div>
            <div className="h-5 w-full overflow-hidden rounded-full border border-[#2A2F3A] bg-[#0A0B0E]">
              <div
                className="h-full bg-emerald-400 transition-all duration-200"
                style={{ width: `${readyPct}%` }}
              />
            </div>
          </div>

          {/* Player Confirmation Grid (zero role info) */}
          <div className="mt-8 grid w-full max-w-5xl grid-cols-2 gap-3 sm:grid-cols-5">
            {gameState.players.map((player) => {
              const isConfirmed = confirmedSet.has(player.id);
              return (
                <div
                  key={player.id}
                  className={`rounded-xl border p-4 text-left transition ${
                    isConfirmed
                      ? "border-emerald-400/50 bg-emerald-950/30"
                      : "border-[#2A2F3A] bg-[#111319]"
                  }`}
                >
                  <p className="truncate text-lg font-bold text-zinc-100">
                    {player.name}
                  </p>
                  <p
                    className={`mt-1 font-mono text-xs uppercase tracking-[0.2em] ${
                      isConfirmed ? "text-emerald-300" : "text-zinc-500"
                    }`}
                  >
                    {isConfirmed ? "READY" : "WAITING..."}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      </main>
    );
  }

  // --- CRISIS_COUNTDOWN VIEW ---
  if (gameState?.phase === "CRISIS_COUNTDOWN") {
    const remainingMs = Math.max(0, gameState.endsAt - nowMs);
    const countdownNumber = Math.max(1, Math.ceil(remainingMs / 1000));

    return (
      <main className="flex min-h-screen flex-col bg-[#0A0B0E] px-8 py-8 text-zinc-100">
        <header className="mx-auto flex w-full max-w-6xl items-center justify-between border-b border-[#2A2F3A] pb-4">
          <div className="flex items-center gap-4">
            <span className="font-mono text-sm font-semibold uppercase tracking-[0.3em] text-zinc-400">
              ROUND {gameState.round} · {roomCode}
            </span>
          </div>
          <ScorePips scores={gameState.scores} />
        </header>

        <section className="flex flex-1 flex-col items-center justify-center text-center">
          <p className="font-mono text-lg uppercase tracking-[0.4em] text-amber-400">
            CRISIS INITIALIZING
          </p>
          <p className="my-6 font-mono text-[11rem] leading-none font-black tabular-nums text-zinc-50 sm:text-[14rem]">
            {countdownNumber}
          </p>
          <p className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-6 py-3 font-mono text-xl font-bold uppercase tracking-[0.28em] text-amber-200">
            HANDS OFF BUTTONS
          </p>
        </section>
      </main>
    );
  }

  // --- CRISIS_ACTIVE VIEW ---
  if (gameState?.phase === "CRISIS_ACTIVE") {
    const remainingMs = Math.max(0, gameState.endsAt - nowMs);
    const stability = Math.max(0, Math.min(100, gameState.stability));
    const stabilityRounded = Math.round(stability);

    const stabilityBarColor =
      stability >= 65
        ? "bg-emerald-400"
        : stability >= 30
          ? "bg-amber-400"
          : "bg-red-500";
    const stabilityTextColor =
      stability >= 65
        ? "text-emerald-300"
        : stability >= 30
          ? "text-amber-300"
          : "text-red-400";

    const trendGlyph =
      gameState.stabilityTrend === "UP"
        ? "▲"
        : gameState.stabilityTrend === "DOWN"
          ? "▼"
          : "—";
    const trendColor =
      gameState.stabilityTrend === "UP"
        ? "text-emerald-300"
        : gameState.stabilityTrend === "DOWN"
          ? "text-red-400"
          : "text-zinc-400";

    const surgeRemainingMs = gameState.activeSurge
      ? Math.max(0, gameState.activeSurge.endsAt - nowMs)
      : 0;
    const surgePct = gameState.activeSurge
      ? Math.max(0, Math.min(100, (surgeRemainingMs / SURGE_WINDOW_MS) * 100))
      : 0;

    return (
      <main className="flex min-h-screen flex-col bg-[#0A0B0E] px-6 py-6 text-zinc-100 lg:px-10 lg:py-8">
        {/* Top Bar: 45s Timer + Score Pips */}
        <header className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-4 border-b border-[#2A2F3A] pb-4">
          <div className="flex items-center gap-4">
            <span className="rounded-md border border-red-500/40 bg-red-500/15 px-3 py-1 font-mono text-xs font-bold uppercase tracking-[0.22em] text-red-300">
              CRISIS LIVE · ROUND {gameState.round}
            </span>
            <ScorePips scores={gameState.scores} />
          </div>

          <div className="flex items-center gap-5">
            <div className="rounded-xl border border-[#2A2F3A] bg-[#111319] px-5 py-2 text-center">
              <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-500">
                TIME REMAINING
              </p>
              <p className="font-mono text-3xl font-black tabular-nums text-zinc-50">
                {formatTimerClock(remainingMs)}
              </p>
            </div>
            <button
              type="button"
              onClick={handleResetToLobby}
              className="cursor-pointer rounded-lg border border-[#2A2F3A] bg-[#111319] px-3 py-2 font-mono text-xs uppercase tracking-[0.18em] text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-200"
            >
              RESET
            </button>
          </div>
        </header>

        {/* Glitch Surge Banner (fixed height slot to avoid layout jumps) */}
        <div className="mx-auto mt-6 w-full max-w-7xl">
          {gameState.activeSurge ? (
            <div className="animate-pulse rounded-2xl border-2 border-amber-400 bg-amber-500/20 px-6 py-5 shadow-[0_0_32px_rgba(251,191,36,0.3)]">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <p className="font-mono text-xs font-bold uppercase tracking-[0.3em] text-amber-200">
                    GLITCH SURGE #{gameState.activeSurge.index} DETECTED
                  </p>
                  <p className="mt-1 text-2xl font-black tracking-tight text-amber-100 sm:text-3xl">
                    1–2 TAPS TO CLEAR · 3+ OVERLOADS
                  </p>
                </div>
                <p className="font-mono text-4xl font-black tabular-nums text-amber-200">
                  {(surgeRemainingMs / 1000).toFixed(1)}s
                </p>
              </div>
              <div className="mt-4 h-3.5 w-full overflow-hidden rounded-full bg-amber-950/80">
                <div
                  className="h-full bg-amber-300 transition-[width] duration-100"
                  style={{ width: `${surgePct}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between rounded-2xl border border-[#2A2F3A] bg-[#111319]/60 px-6 py-4 font-mono text-xs uppercase tracking-[0.25em] text-zinc-500">
              <span>SURGE MONITOR: NOMINAL</span>
              <span>HOLD TO STABILIZE CORE · WATCH THERMAL LIMITS</span>
            </div>
          )}
        </div>

        {/* Center Core Stability Gauge + Aggregate Channels Badge */}
        <section className="mx-auto my-auto flex w-full max-w-7xl flex-col justify-center py-8">
          <div className="rounded-3xl border border-[#2A2F3A] bg-[#111319] p-8 lg:p-10">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-6">
              <div>
                <p className="font-mono text-xs uppercase tracking-[0.3em] text-zinc-400">
                  REACTOR CORE STABILITY
                </p>
                <div className="mt-2 flex items-baseline gap-4">
                  <span
                    className={`font-mono text-7xl font-black tabular-nums sm:text-8xl ${stabilityTextColor}`}
                  >
                    {stabilityRounded}%
                  </span>
                  <span
                    className={`font-mono text-5xl font-black ${trendColor}`}
                    aria-label={`Trend ${gameState.stabilityTrend}`}
                  >
                    {trendGlyph}
                  </span>
                </div>
              </div>

              {/* Aggregate Channels Active Badge (NEVER individual player IDs) */}
              <div className="rounded-2xl border border-[#2A2F3A] bg-[#0A0B0E] px-7 py-5 text-right">
                <p className="font-mono text-xs uppercase tracking-[0.28em] text-zinc-500">
                  AGGREGATE POWER DRAW
                </p>
                <p className="mt-1 font-mono text-4xl font-black tabular-nums text-cyan-300">
                  {gameState.activeChannelCount}{" "}
                  <span className="text-xl font-bold text-zinc-300">
                    {gameState.activeChannelCount === 1
                      ? "CHANNEL ACTIVE"
                      : "CHANNELS ACTIVE"}
                  </span>
                </p>
              </div>
            </div>

            {/* Giant Horizontal Stability Gauge */}
            <div className="relative h-14 w-full overflow-hidden rounded-2xl border border-[#2A2F3A] bg-[#0A0B0E]">
              <div
                className={`h-full transition-[width] duration-100 ${stabilityBarColor}`}
                style={{ width: `${stability}%` }}
              />
              {/* 50% / 100% tick marks */}
              <div className="pointer-events-none absolute inset-0 flex justify-between px-4 font-mono text-xs font-bold text-zinc-500/80">
                <span className="self-center">0% MELTDOWN</span>
                <span className="self-center">50%</span>
                <span className="self-center">100% STABILIZED</span>
              </div>
            </div>
          </div>
        </section>

        {/* Bottom Alive vs. Locked-Out Strip (ZERO live per-player hold indicators) */}
        <section className="mx-auto w-full max-w-7xl">
          <p className="mb-3 font-mono text-xs uppercase tracking-[0.28em] text-zinc-500">
            OPERATIVE STATUS STRIP (THERMAL LOCKOUTS ONLY)
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {gameState.players.map((player: PublicPlayer) => {
              const lockRemainingMs =
                player.lockedUntil !== null
                  ? Math.max(0, player.lockedUntil - nowMs)
                  : 0;
              const isLockedOut = lockRemainingMs > 0;

              return (
                <div
                  key={player.id}
                  className={`rounded-xl border px-4 py-3 transition ${
                    !player.isAlive
                      ? "border-zinc-800 bg-[#0D0E12] opacity-50"
                      : isLockedOut
                        ? "border-red-500/60 bg-red-950/40"
                        : "border-[#2A2F3A] bg-[#111319]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate font-semibold text-zinc-100">
                      {player.name}
                    </p>
                    <span
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                        !player.isAlive
                          ? "bg-zinc-700"
                          : isLockedOut
                            ? "bg-red-500"
                            : player.connected
                              ? "bg-emerald-400"
                              : "bg-zinc-600"
                      }`}
                    />
                  </div>
                  <p
                    className={`mt-1 font-mono text-[11px] uppercase tracking-[0.18em] ${
                      !player.isAlive
                        ? "text-zinc-600"
                        : isLockedOut
                          ? "font-bold text-red-300"
                          : "text-zinc-400"
                    }`}
                  >
                    {!player.isAlive
                      ? "EJECTED"
                      : isLockedOut
                        ? `OVERHEATED · ${(lockRemainingMs / 1000).toFixed(1)}s`
                        : player.connected
                          ? "ONLINE"
                          : "OFFLINE"}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      </main>
    );
  }

  // --- BLACKBOX_REPORT PLACEHOLDER VIEW (Phase 3) ---
  if (gameState?.phase === "BLACKBOX_REPORT") {
    const isStabilized = gameState.roundOutcome === "STABILIZED";

    return (
      <main className="flex min-h-screen flex-col bg-[#0A0B0E] px-8 py-8 text-zinc-100">
        <header className="mx-auto flex w-full max-w-5xl items-center justify-between border-b border-[#2A2F3A] pb-4">
          <div className="flex items-center gap-4">
            <span className="font-mono text-sm font-semibold uppercase tracking-[0.3em] text-zinc-400">
              BLACKBOX REPORT · ROUND {gameState.round}
            </span>
          </div>
          <ScorePips scores={gameState.scores} />
        </header>

        <section className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center py-10">
          <div
            className={`rounded-2xl border p-8 text-center ${
              isStabilized
                ? "border-emerald-400/50 bg-emerald-950/30"
                : "border-red-500/50 bg-red-950/30"
            }`}
          >
            <p className="font-mono text-xs uppercase tracking-[0.35em] text-zinc-300">
              CRISIS ROUND {gameState.round} CONCLUDED AT{" "}
              {formatSecondsFixed(gameState.endedAtSec)}
            </p>
            <h1
              className={`mt-3 font-mono text-5xl font-black tracking-[0.12em] sm:text-7xl ${
                isStabilized ? "text-emerald-300" : "text-red-400"
              }`}
            >
              {isStabilized
                ? "CORE STABILIZED"
                : `MELTDOWN AT ${formatSecondsFixed(gameState.endedAtSec)}`}
            </h1>
          </div>

          {/* Placeholder Blackbox Log Terminal */}
          <div className="mt-8 rounded-2xl border border-[#2A2F3A] bg-[#111319] p-6">
            <p className="mb-4 font-mono text-xs uppercase tracking-[0.28em] text-cyan-300">
              BLACKBOX TELEMETRY LOG (PHASE 3 PLACEHOLDER)
            </p>
            <ul className="space-y-3 font-mono text-base text-zinc-200">
              {gameState.clues.map((clue, index) => (
                <li
                  key={index}
                  className="rounded-xl border border-[#2A2F3A] bg-[#0A0B0E] px-4 py-3"
                >
                  {clue}
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-8 flex justify-center">
            <button
              type="button"
              onClick={handleResetToLobby}
              className="cursor-pointer rounded-xl border border-cyan-400/60 bg-cyan-500/15 px-10 py-4 font-mono text-lg font-bold uppercase tracking-[0.22em] text-cyan-100 transition hover:bg-cyan-500/25"
            >
              RESET TO LOBBY
            </button>
          </div>
        </section>
      </main>
    );
  }

  // --- LOBBY VIEW ---
  return (
    <main className="min-h-screen bg-[#0A0B0E] px-6 py-6 text-zinc-100 lg:px-10 lg:py-8">
      {/* Top Status Bar */}
      <header className="mx-auto mb-6 flex max-w-7xl flex-wrap items-center justify-between gap-4 border-b border-[#2A2F3A] pb-4">
        <div className="flex items-center gap-4">
          <span className="font-mono text-sm font-semibold uppercase tracking-[0.3em] text-zinc-400">
            BLACKBOX BREACH
          </span>
          <span className="rounded-md border border-[#2A2F3A] bg-[#111319] px-2.5 py-1 font-mono text-xs uppercase tracking-[0.2em] text-cyan-300">
            HOST TV · LOBBY
          </span>
        </div>

        <div className="flex items-center gap-4 font-mono text-xs uppercase tracking-[0.18em]">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#2A2F3A] bg-[#111319] px-3.5 py-1.5">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                connected && roomReady ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            <span className="text-zinc-300">
              {connected
                ? roomReady
                  ? "TELEMETRY LIVE"
                  : "SYNCING ROOM..."
                : "RECONNECTING..."}
            </span>
          </div>
          <Link
            href="/host"
            className="text-zinc-500 transition hover:text-zinc-300"
          >
            NEW ROOM
          </Link>
        </div>
      </header>

      {actionError && (
        <div
          role="alert"
          className="mx-auto mb-6 max-w-7xl rounded-xl border border-amber-400/50 bg-amber-950/40 px-4 py-3 font-mono text-xs uppercase tracking-[0.16em] text-amber-200"
        >
          {actionError.code}: {actionError.message}
        </div>
      )}

      {/* Main 10-Foot Grid */}
      <div className="mx-auto grid max-w-7xl grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Column: Giant Room Code + QR Join */}
        <section className="flex flex-col items-center justify-between rounded-2xl border border-[#2A2F3A] bg-[#111319] p-6 text-center lg:col-span-4 lg:p-8">
          <div className="w-full">
            <p className="font-mono text-xs uppercase tracking-[0.3em] text-zinc-400">
              ROOM ACCESS CODE
            </p>
            <h1 className="mt-2 font-mono text-7xl font-black tracking-[0.22em] text-zinc-50 xl:text-8xl">
              {roomCode}
            </h1>
          </div>

          <div className="my-6 rounded-2xl bg-white p-4 shadow-lg">
            {joinOrigin ? (
              <QRCodeSVG
                value={joinUrl}
                size={220}
                level="M"
                bgColor="#FFFFFF"
                fgColor="#0A0B0E"
              />
            ) : (
              <div className="flex h-[220px] w-[220px] items-center justify-center font-mono text-xs text-zinc-700">
                GENERATING QR...
              </div>
            )}
          </div>

          <div className="w-full rounded-xl border border-[#2A2F3A] bg-[#0A0B0E] px-4 py-3">
            <p className="font-mono text-[11px] uppercase tracking-[0.25em] text-zinc-500">
              SCAN OR VISIT ON PHONE
            </p>
            <p className="mt-1 break-all font-mono text-sm font-medium text-cyan-300 sm:text-base">
              {joinUrl}
            </p>
          </div>
        </section>

        {/* Right Column: 10-Slot Player Grid + Match Rules + Tap Test */}
        <div className="flex flex-col gap-6 lg:col-span-8">
          {/* 10-Slot Player Roster */}
          <section className="rounded-2xl border border-[#2A2F3A] bg-[#111319] p-6">
            <div className="mb-4 flex items-baseline justify-between">
              <div>
                <p className="font-mono text-xs uppercase tracking-[0.28em] text-zinc-400">
                  CONNECTED OPERATIVES
                </p>
                <h2 className="mt-1 text-2xl font-bold tracking-tight text-zinc-50">
                  {playerCount} / {MAX_PLAYERS} SLOTS FILLED
                </h2>
              </div>
              <p className="font-mono text-sm text-zinc-400">
                {connectedCount} ONLINE
                {botCount > 0 ? ` · ${botCount} BOTS` : ""}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {slots.map((player, index) => {
                const slotLabel = String(index + 1).padStart(2, "0");

                if (!player) {
                  return (
                    <div
                      key={`empty-${slotLabel}`}
                      className="flex min-h-[92px] flex-col justify-between rounded-xl border border-dashed border-[#2A2F3A] bg-[#0A0B0E]/70 p-3.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-xs text-zinc-600">
                          SLOT {slotLabel}
                        </span>
                        <span className="h-2.5 w-2.5 rounded-full bg-zinc-800" />
                      </div>
                      <span className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-600">
                        OPEN
                      </span>
                    </div>
                  );
                }

                return (
                  <div
                    key={player.id}
                    className={`flex min-h-[92px] flex-col justify-between rounded-xl border p-3.5 transition ${
                      player.connected
                        ? player.isBot
                          ? "border-amber-400/35 bg-[#18171D]"
                          : "border-emerald-400/40 bg-[#141A1D]"
                        : "border-[#2A2F3A] bg-[#0F1117] opacity-65"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs text-zinc-500">
                        SLOT {slotLabel}
                      </span>
                      <span
                        title={player.connected ? "Connected" : "Disconnected"}
                        className={`h-3 w-3 rounded-full ${
                          player.connected
                            ? player.isBot
                              ? "bg-amber-400"
                              : "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.7)]"
                            : "bg-zinc-600"
                        }`}
                      />
                    </div>
                    <div className="mt-2">
                      <p className="truncate text-lg font-bold tracking-tight text-zinc-50">
                        {player.name}
                      </p>
                      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-400">
                        {player.isBot
                          ? "DEV BOT"
                          : player.connected
                            ? "LINKED"
                            : "OFFLINE"}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Bottom Row: Match Rules + Signal Tap Test */}
          <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
            {/* Match Rules Panel */}
            <section className="flex flex-col justify-between rounded-2xl border border-[#2A2F3A] bg-[#111319] p-6 md:col-span-7">
              <div>
                <p className="font-mono text-xs uppercase tracking-[0.28em] text-zinc-400">
                  MATCH CONFIGURATION
                </p>

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-[#2A2F3A] bg-[#0A0B0E] p-4">
                    <p className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
                      PLAYERS
                    </p>
                    <p className="mt-1 font-mono text-3xl font-bold text-zinc-100">
                      {playerCount} / {MAX_PLAYERS}
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-zinc-500">
                      MIN {MIN_PLAYERS} TO LAUNCH
                    </p>
                  </div>

                  <div className="rounded-xl border border-[#2A2F3A] bg-[#0A0B0E] p-4">
                    <p className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
                      HIDDEN THREAT
                    </p>
                    <p className="mt-1 font-mono text-3xl font-bold text-amber-300">
                      {saboteurCount}{" "}
                      <span className="text-lg">
                        {saboteurCount === 1 ? "SABOTEUR" : "SABOTEURS"}
                      </span>
                    </p>
                    <p className="mt-1 font-mono text-[11px] text-zinc-500">
                      {MIN_PLAYERS}–{TWO_SABOTEURS_MIN_PLAYERS - 1}: 1 ·{" "}
                      {TWO_SABOTEURS_MIN_PLAYERS}–{MAX_PLAYERS}: 2
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5 space-y-3">
                <button
                  type="button"
                  disabled={!canStart || !connected}
                  onClick={handleStartGame}
                  className="flex w-full items-center justify-between rounded-xl border border-[#2A2F3A] bg-[#171B24] px-5 py-4 font-mono text-base font-bold uppercase tracking-[0.18em] text-zinc-300 transition enabled:cursor-pointer enabled:border-emerald-400/60 enabled:bg-emerald-500/20 enabled:text-emerald-100 enabled:hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>START GAME</span>
                  <span className="rounded border border-current/40 px-2 py-0.5 text-xs">
                    {canStart
                      ? "LAUNCH MATCH"
                      : `NEED ${MIN_PLAYERS - playerCount} MORE`}
                  </span>
                </button>

                {DEV_BOTS_UI_ENABLED && (
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={!connected || playerCount >= MAX_PLAYERS}
                      onClick={handleSpawnDevBots}
                      className="cursor-pointer rounded-xl border border-amber-400/50 bg-amber-500/15 px-4 py-3 font-mono text-xs font-bold uppercase tracking-[0.18em] text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      SPAWN BOTS (DEV)
                    </button>
                    <button
                      type="button"
                      disabled={!connected || botCount === 0}
                      onClick={handleClearDevBots}
                      className="cursor-pointer rounded-xl border border-[#2A2F3A] bg-[#0A0B0E] px-4 py-3 font-mono text-xs font-bold uppercase tracking-[0.18em] text-zinc-300 transition hover:border-zinc-500 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      CLEAR BOTS ({botCount})
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* Signal Tap Test Card */}
            <section
              className={`flex flex-col justify-between rounded-2xl border p-6 transition-colors duration-150 md:col-span-5 ${
                tapFlash
                  ? "border-cyan-400 bg-cyan-950/40 shadow-[0_0_24px_rgba(34,211,238,0.25)]"
                  : "border-[#2A2F3A] bg-[#111319]"
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <p className="font-mono text-xs uppercase tracking-[0.28em] text-zinc-400">
                    SIGNAL TAP TEST
                  </p>
                  <span
                    className={`h-2.5 w-2.5 rounded-full transition ${
                      tapFlash ? "scale-125 bg-cyan-300" : "bg-zinc-600"
                    }`}
                  />
                </div>
                <p className="mt-1 text-xs text-zinc-500">
                  Have players tap their phone pads to verify live Wi-Fi sync.
                </p>
              </div>

              <div className="my-5 text-center">
                <p className="font-mono text-6xl font-black tabular-nums text-zinc-50">
                  {tapCount}
                </p>
                <p className="mt-1 font-mono text-xs uppercase tracking-[0.22em] text-zinc-500">
                  TOTAL SIGNALS RECEIVED
                </p>
              </div>

              <div className="rounded-xl border border-[#2A2F3A] bg-[#0A0B0E] px-4 py-3 text-center">
                <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-500">
                  LAST PULSE FROM
                </p>
                <p className="mt-0.5 truncate font-mono text-sm font-semibold text-cyan-300">
                  {lastTapPlayerName || "WAITING FOR TAP..."}
                </p>
              </div>
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
