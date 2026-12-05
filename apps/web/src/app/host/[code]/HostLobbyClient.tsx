"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  getSaboteurCount,
  MAX_PLAYERS,
  MIN_PLAYERS,
  SURGE_WINDOW_MS,
  TWO_SABOTEURS_MIN_PLAYERS,
  type GamePhase,
  type LobbyPlayer,
  type PublicPlayer,
  type RoomErrorPayload,
  type TapTestCountPayload,
} from "@blackbox/shared";
import {
  HostHeader,
  type HostAudioControlProps,
} from "@/components/host/HostHeader";
import {
  BlackboxReportView,
  EjectionResultView,
  GameOverView,
  LockoutVoteView,
} from "@/components/host/HostMatchViews";
import { ReactorCoreVisual } from "@/components/host/ReactorCoreVisual";
import { useHostAudio } from "@/hooks/useHostAudio";
import { useWakeLock } from "@/hooks/useWakeLock";
import { getSocket, resolveSocketUrl } from "@/lib/socket";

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

function formatCrisisSeconds(remainingMs: number): string {
  const clamped = Math.max(0, remainingMs / 1000);
  return `${clamped.toFixed(1)}s`;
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

  const currentPhase = gameState?.phase ?? "LOBBY";

  // Screen Wake Lock active on Host TV whenever the match is outside LOBBY
  useWakeLock(gameState !== null && currentPhase !== "LOBBY");

  // Procedural Web Audio API driver (Host TV only)
  const {
    isUnlocked: audioUnlocked,
    isMuted: audioMuted,
    unlock: unlockAudio,
    toggleMute: toggleAudioMute,
    playTelemetryBlip,
  } = useHostAudio(gameState, nowMs);

  const handleUnlockAudio = useCallback(() => {
    void unlockAudio();
  }, [unlockAudio]);

  const audioControls: HostAudioControlProps = useMemo(
    () => ({
      isUnlocked: audioUnlocked,
      isMuted: audioMuted,
      onUnlock: handleUnlockAudio,
      onToggleMute: toggleAudioMute,
    }),
    [audioUnlocked, audioMuted, handleUnlockAudio, toggleAudioMute]
  );

  // Smooth local 100ms clock for countdowns & shrinking surge bar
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
        if (
          !cancelled &&
          data &&
          typeof data.lanIp === "string" &&
          data.lanIp
        ) {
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
    void unlockAudio();
    getSocket().emit("START_GAME", { roomCode });
  };

  const handleSpawnDevBots = () => {
    setActionError(null);
    void unlockAudio();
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

  const handleStartVoteEarly = () => {
    setActionError(null);
    void unlockAudio();
    getSocket().emit("START_VOTE_EARLY", { roomCode });
  };

  const handlePlayAgain = () => {
    setActionError(null);
    void unlockAudio();
    getSocket().emit("PLAY_AGAIN", { roomCode });
  };

  const lobbyPlayers: LobbyPlayer[] =
    gameState?.phase === "LOBBY" ? gameState.players : [];
  const joinUrl = joinOrigin
    ? `${joinOrigin}/play/${roomCode}`
    : `/play/${roomCode}`;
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
    () =>
      Array.from({ length: MAX_PLAYERS }, (_, i) => lobbyPlayers[i] ?? null),
    [lobbyPlayers]
  );

  // --- FATAL ROOM ERROR ---
  if (fatalError) {
    return (
      <main className="flex h-screen w-screen flex-col items-center justify-center overflow-hidden bg-[#0A0B0E] px-6 text-center text-zinc-100 select-none">
        <div className="w-full max-w-lg rounded-2xl border border-red-500/45 bg-[#11141C] p-10 shadow-2xl">
          <p className="mb-2 font-mono text-xs font-bold uppercase tracking-[0.28em] text-red-400">
            ROOM ERROR · {fatalError.code}
          </p>
          <h1 className="mb-4 font-mono text-5xl font-black tracking-[0.22em] text-white">
            {roomCode}
          </h1>
          <p className="mb-8 text-base text-zinc-300">{fatalError.message}</p>
          <Link
            href="/host"
            className="inline-flex items-center justify-center rounded-xl border-2 border-emerald-400/70 bg-emerald-500/20 px-7 py-3.5 font-mono text-sm font-bold uppercase tracking-[0.22em] text-emerald-100 transition hover:bg-emerald-500/30"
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
      <main className="flex h-screen w-screen flex-col overflow-hidden bg-[#0A0B0E] text-zinc-100 select-none">
        <HostHeader
          roomCode={roomCode}
          phase="ROLE_BRIEFING"
          audio={audioControls}
          onResetToLobby={handleResetToLobby}
        />

        <section className="mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col justify-between gap-4 px-6 py-4 text-center 2xl:gap-8 2xl:px-12 2xl:py-8">
          {/* Shield Screen Directive + Timer */}
          <div className="shrink-0">
            <div className="inline-flex items-center gap-3 rounded-full border border-amber-400/45 bg-amber-950/35 px-5 py-1 font-mono text-xs font-bold uppercase tracking-[0.34em] text-amber-300 2xl:py-1.5 2xl:text-sm">
              <span>PRIVATE AUTHENTICATION IN PROGRESS</span>
              <span className="text-zinc-500">·</span>
              <span className="tabular-nums text-amber-100">
                {formatTimerClock(remainingMs)}
              </span>
            </div>
            <h1 className="mx-auto mt-3 max-w-5xl text-4xl font-black tracking-tight text-white 2xl:mt-4 2xl:text-7xl">
              SHIELD YOUR SCREEN. HOLD 2s TO AUTHENTICATE.
            </h1>
          </div>

          {/* Oversized X / N READY Progress Bar */}
          <div className="mx-auto w-full max-w-4xl shrink-0 rounded-2xl border border-[#2A303E] bg-[#11141C] px-5 py-4 2xl:p-7">
            <div className="mb-2.5 flex items-baseline justify-between font-mono 2xl:mb-3">
              <span className="text-xs font-bold uppercase tracking-[0.28em] text-zinc-400 2xl:text-base">
                OPERATIVES AUTHENTICATED
              </span>
              <span className="text-3xl font-black tabular-nums text-emerald-300 2xl:text-5xl">
                {readyCount} / {total} READY
              </span>
            </div>
            <div className="h-5 w-full overflow-hidden rounded-full border border-[#2A303E] bg-[#0A0B0E] 2xl:h-8">
              <div
                className="h-full w-full origin-left bg-gradient-to-r from-emerald-500 to-cyan-400 transition-transform duration-200 will-change-transform"
                style={{ transform: `scaleX(${readyPct / 100})` }}
              />
            </div>
          </div>

          {/* 2x5 Player Confirmation Grid (Zero Role Info) */}
          <div className="grid min-h-0 flex-1 grid-cols-5 grid-rows-2 gap-3 2xl:gap-5">
            {gameState.players.map((player) => {
              const isConfirmed = confirmedSet.has(player.id);
              return (
                <div
                  key={player.id}
                  className={`flex min-h-0 flex-col justify-between overflow-hidden rounded-2xl border-2 px-4 py-3 text-left transition-colors 2xl:p-5 ${
                    isConfirmed
                      ? "border-emerald-400/65 bg-emerald-950/30 shadow-[0_0_24px_rgba(52,211,153,0.12)]"
                      : "border-[#252B38] bg-[#11141C]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`font-mono text-xs font-bold uppercase tracking-[0.22em] ${
                        isConfirmed ? "text-emerald-300" : "text-zinc-500"
                      }`}
                    >
                      {isConfirmed ? "READY" : "WAITING"}
                    </span>
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full border 2xl:h-6 2xl:w-6 ${
                        isConfirmed
                          ? "border-emerald-300 bg-emerald-400/20 text-emerald-300"
                          : "border-[#2A303E] bg-[#0A0B0E] text-zinc-700"
                      }`}
                    >
                      {isConfirmed ? (
                        <svg
                          aria-hidden="true"
                          className="h-3 w-3 2xl:h-3.5 2xl:w-3.5"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <polyline points="20 6 9 17 4 12" />
                        </svg>
                      ) : (
                        <span className="h-1.5 w-1.5 rounded-full bg-zinc-600" />
                      )}
                    </span>
                  </div>
                  <p className="truncate text-lg font-black leading-tight tracking-tight text-white 2xl:text-2xl">
                    {player.name}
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
    const countdownNumber = Math.max(
      1,
      Math.min(3, Math.ceil(remainingMs / 1000))
    );

    return (
      <main className="flex h-screen w-screen flex-col overflow-hidden bg-[#0A0B0E] text-zinc-100 select-none">
        <HostHeader
          roomCode={roomCode}
          phase="CRISIS_COUNTDOWN"
          round={gameState.round}
          scores={gameState.scores}
          audio={audioControls}
        />

        <section className="relative flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(251,191,36,0.12)_0%,transparent_60%)]"
          />
          <p className="font-mono text-lg font-bold uppercase tracking-[0.44em] text-amber-400 xl:text-2xl">
            ROUND {gameState.round} · CRISIS INITIALIZING
          </p>
          <p
            key={countdownNumber}
            className="animate-tv-countdown-pop my-4 font-mono text-[13rem] leading-none font-black tabular-nums text-white drop-shadow-[0_0_48px_rgba(251,191,36,0.28)] lg:text-[15rem] xl:text-[21rem]"
          >
            {countdownNumber}
          </p>
          <p className="rounded-2xl border-2 border-amber-400/60 bg-amber-500/15 px-8 py-3.5 font-mono text-2xl font-black uppercase tracking-[0.3em] text-amber-100 shadow-[0_0_32px_rgba(251,191,36,0.2)] xl:px-12 xl:py-5 xl:text-3xl">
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
    const isHealthy = stability > 65;
    const isWarning = stability >= 30 && stability <= 65;
    const isCritical = stability < 30;

    const stabilityBarClass = isHealthy
      ? "bg-gradient-to-r from-teal-500 via-cyan-400 to-cyan-300 shadow-[0_0_24px_rgba(34,211,238,0.45)]"
      : isWarning
        ? "bg-gradient-to-r from-orange-500 via-amber-400 to-amber-300 shadow-[0_0_24px_rgba(251,191,36,0.45)]"
        : "bg-gradient-to-r from-rose-700 via-red-500 to-red-400 shadow-[0_0_28px_rgba(239,68,68,0.65)]";

    const stabilityTextColor = isHealthy
      ? "text-cyan-300"
      : isWarning
        ? "text-amber-300"
        : "text-red-400";

    const heroBorderColor = isHealthy
      ? "border-cyan-500/35"
      : isWarning
        ? "border-amber-400/45"
        : "border-red-500/70";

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
          : "text-zinc-500";

    const timerUrgencyClass =
      remainingMs <= 8000
        ? "text-red-400"
        : remainingMs <= 15000
          ? "text-amber-300"
          : "text-white";

    const surgeRemainingMs = gameState.activeSurge
      ? Math.max(0, gameState.activeSurge.endsAt - nowMs)
      : 0;
    const surgeRatio = gameState.activeSurge
      ? Math.max(0, Math.min(1, surgeRemainingMs / SURGE_WINDOW_MS))
      : 0;

    return (
      <main className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#0A0B0E] text-zinc-100 select-none">
        {/* Critical Low-Stability Crimson Vignette (< 30%) */}
        {isCritical && (
          <div
            aria-hidden="true"
            className="animate-tv-critical-vignette pointer-events-none absolute inset-0 z-0 shadow-[inset_0_0_160px_rgba(239,68,68,0.55)]"
          />
        )}

        <HostHeader
          roomCode={roomCode}
          phase="CRISIS_ACTIVE"
          round={gameState.round}
          scores={gameState.scores}
          audio={audioControls}
          onResetToLobby={handleResetToLobby}
        />

        <div className="relative z-10 mx-auto flex min-h-0 w-full max-w-[1680px] flex-1 flex-col justify-between gap-3 px-6 py-3 2xl:gap-5 2xl:px-10 2xl:py-5">
          {/* Fixed-Height Glitch Surge Banner Slot (Zero Layout Jumps) */}
          <div className="h-[74px] shrink-0 2xl:h-[100px]">
            {gameState.activeSurge ? (
              <div
                data-testid="glitch-surge-banner"
                className="relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border-2 border-amber-300 bg-amber-500/20 px-5 py-2.5 shadow-[0_0_44px_rgba(251,191,36,0.4)] 2xl:px-8 2xl:py-3.5"
              >
                {/* GPU Strobe Overlay */}
                <div
                  aria-hidden="true"
                  className="animate-tv-surge-strobe pointer-events-none absolute inset-0 bg-amber-400/20"
                />
                <div className="relative z-10 flex items-center justify-between gap-4">
                  <div className="flex min-w-0 items-center gap-3 2xl:gap-4">
                    <span className="shrink-0 rounded-lg bg-amber-300 px-2.5 py-0.5 font-mono text-xs font-black uppercase tracking-[0.22em] text-black 2xl:px-3 2xl:py-1 2xl:text-sm">
                      ALERT
                    </span>
                    <p className="truncate font-mono text-xl font-black uppercase tracking-[0.06em] text-amber-100 2xl:text-4xl">
                      GLITCH SURGE #{gameState.activeSurge.index} — 1–2 TAPS TO
                      CLEAR
                    </p>
                  </div>
                  <div className="flex shrink-0 items-baseline gap-3 2xl:gap-4">
                    <span className="hidden font-mono text-xs font-bold uppercase tracking-[0.2em] text-amber-200/90 lg:inline 2xl:text-sm">
                      3+ OVERLOADS
                    </span>
                    <span className="font-mono text-3xl font-black tabular-nums text-amber-200 2xl:text-5xl">
                      {(surgeRemainingMs / 1000).toFixed(1)}s
                    </span>
                  </div>
                </div>

                {/* Smooth 3.5s Shrinking Countdown Bar (GPU scaleX) */}
                <div className="relative z-10 h-2.5 w-full overflow-hidden rounded-full bg-amber-950/90 2xl:h-3.5">
                  <div
                    className="h-full w-full origin-left bg-amber-300 transition-transform duration-100 ease-linear will-change-transform"
                    style={{ transform: `scaleX(${surgeRatio})` }}
                  />
                </div>
              </div>
            ) : (
              <div className="flex h-full items-center justify-between rounded-2xl border border-[#222836] bg-[#10131B]/90 px-6 font-mono text-xs font-semibold uppercase tracking-[0.24em] text-zinc-500 2xl:px-8 2xl:text-sm">
                <span className="flex items-center gap-2.5 text-zinc-400">
                  <span className="h-2.5 w-2.5 rounded-full bg-cyan-500/60" />
                  SURGE MONITOR: NOMINAL
                </span>
                <span>
                  HOLD TO STABILIZE CORE · WATCH THERMAL LIMITS · TAP ONLY ON
                  SURGE
                </span>
              </div>
            )}
          </div>

          {/* Center Hero Telemetry Card: Stability + Animated Reactor Core + Timer & Channels */}
          <section
            className={`flex min-h-0 flex-1 flex-col justify-between overflow-hidden rounded-3xl border-2 bg-[#10131C]/95 px-6 py-4 shadow-[0_0_60px_rgba(0,0,0,0.55)] transition-colors duration-300 2xl:px-10 2xl:py-7 ${heroBorderColor}`}
          >
            <div className="grid min-h-0 flex-1 grid-cols-12 items-center gap-4">
              {/* Left: Stability Percentage + Oversized Trend Arrow */}
              <div className="col-span-4 flex flex-col justify-center">
                <p className="font-mono text-xs font-bold uppercase tracking-[0.3em] text-zinc-400 2xl:text-sm">
                  REACTOR STABILITY
                </p>
                <div className="mt-1 flex items-baseline gap-3 2xl:gap-4">
                  <span
                    className={`font-mono text-7xl leading-none font-black tabular-nums transition-colors duration-300 2xl:text-[7.5rem] ${stabilityTextColor}`}
                  >
                    {stabilityRounded}%
                  </span>
                  <span
                    className={`font-mono text-5xl font-black 2xl:text-7xl ${trendColor}`}
                    aria-label={`Trend ${gameState.stabilityTrend}`}
                  >
                    {trendGlyph}
                  </span>
                </div>
              </div>

              {/* Center: Animated Reactor Core Visual */}
              <div className="col-span-4 flex items-center justify-center">
                <ReactorCoreVisual
                  stability={stability}
                  activeChannels={gameState.activeChannelCount}
                  surgeActive={Boolean(gameState.activeSurge)}
                />
              </div>

              {/* Right: Oversized 45.0s Timer + Aggregate Channels Active Badge */}
              <div className="col-span-4 flex flex-col items-end justify-center gap-2.5 2xl:gap-4">
                <div className="text-right">
                  <p className="font-mono text-xs font-bold uppercase tracking-[0.3em] text-zinc-400 2xl:text-sm">
                    TIME REMAINING
                  </p>
                  <p
                    className={`mt-1 font-mono text-5xl leading-none font-black tabular-nums 2xl:text-8xl ${timerUrgencyClass}`}
                  >
                    {formatCrisisSeconds(remainingMs)}
                  </p>
                </div>

                {/* Aggregate Channels Active Badge (NEVER individual player IDs) */}
                <div className="rounded-xl border border-cyan-500/35 bg-[#0A0C12] px-4 py-2 text-right 2xl:rounded-2xl 2xl:px-7 2xl:py-4">
                  <p className="font-mono text-2xl font-black tabular-nums text-cyan-300 2xl:text-4xl">
                    {gameState.activeChannelCount}{" "}
                    <span className="text-sm font-bold tracking-[0.14em] text-zinc-300 2xl:text-xl">
                      {gameState.activeChannelCount === 1
                        ? "CHANNEL ACTIVE"
                        : "CHANNELS ACTIVE"}
                    </span>
                  </p>
                </div>
              </div>
            </div>

            {/* Massive 0-100% Horizontal Stability Gauge */}
            <div className="mt-3 shrink-0 2xl:mt-6">
              <div className="relative h-10 w-full overflow-hidden rounded-xl border-2 border-[#262D3C] bg-[#07080B] 2xl:h-16 2xl:rounded-2xl">
                <div
                  className={`h-full w-full origin-left transition-transform duration-100 ease-linear will-change-transform ${stabilityBarClass}`}
                  style={{ transform: `scaleX(${stability / 100})` }}
                />
                {/* 30% & 65% Zone Markers */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-0 left-[30%] w-0.5 bg-red-400/50"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-0 left-[65%] w-0.5 bg-cyan-300/40"
                />
                {/* High-Contrast Gauge Labels */}
                <div className="pointer-events-none absolute inset-0 flex items-center justify-between px-4 font-mono text-xs font-black uppercase tracking-[0.2em] text-white/85 drop-shadow-[0_1px_4px_rgba(0,0,0,0.9)] 2xl:px-6 2xl:text-sm">
                  <span>0% MELTDOWN</span>
                  <span>50%</span>
                  <span>100% STABILIZED</span>
                </div>
              </div>
            </div>
          </section>

          {/* Bottom Alive vs. Locked-Out Strip (ZERO live per-player hold indicators) */}
          <section className="shrink-0">
            <div className="mb-1 flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-[0.26em] text-zinc-500 2xl:mb-2 2xl:text-xs">
              <span>OPERATIVE STATUS STRIP</span>
              <span>ALIVE · OVERHEATED · BACKUP RELAY</span>
            </div>
            <div className="grid grid-cols-5 gap-2 2xl:gap-3.5">
              {gameState.players.map((player: PublicPlayer) => {
                const lockRemainingMs =
                  player.lockedUntil !== null
                    ? Math.max(0, player.lockedUntil - nowMs)
                    : 0;
                const isLockedOut = lockRemainingMs > 0;

                return (
                  <div
                    key={player.id}
                    className={`rounded-xl border px-3 py-1.5 transition-colors 2xl:px-4 2xl:py-3 ${
                      !player.isAlive
                        ? "border-cyan-900/50 bg-[#0C0F16] opacity-65"
                        : isLockedOut
                          ? "border-red-500/75 bg-red-950/45"
                          : "border-[#262D3B] bg-[#11141D]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p
                        className={`truncate text-sm font-bold 2xl:text-lg ${
                          !player.isAlive ? "text-zinc-400" : "text-zinc-50"
                        }`}
                      >
                        {player.name}
                      </p>
                      <span
                        className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                          !player.isAlive
                            ? "bg-cyan-500/70"
                            : isLockedOut
                              ? "animate-pulse bg-red-500"
                              : player.connected
                                ? "bg-emerald-400"
                                : "bg-zinc-600"
                        }`}
                      />
                    </div>
                    <p
                      className={`mt-0.5 font-mono text-[10px] uppercase tracking-[0.16em] 2xl:text-xs ${
                        !player.isAlive
                          ? "text-cyan-400/75"
                          : isLockedOut
                            ? "font-black text-red-300"
                            : "text-zinc-400"
                      }`}
                    >
                      {!player.isAlive
                        ? "BACKUP RELAY"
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
        </div>
      </main>
    );
  }

  // --- BLACKBOX_REPORT VIEW ---
  if (gameState?.phase === "BLACKBOX_REPORT") {
    return (
      <BlackboxReportView
        roomCode={roomCode}
        state={gameState}
        nowMs={nowMs}
        audio={audioControls}
        onClueRevealed={playTelemetryBlip}
        onStartVoteEarly={handleStartVoteEarly}
        onResetToLobby={handleResetToLobby}
      />
    );
  }

  // --- LOCKOUT_VOTE VIEW ---
  if (gameState?.phase === "LOCKOUT_VOTE") {
    return (
      <LockoutVoteView
        roomCode={roomCode}
        state={gameState}
        nowMs={nowMs}
        audio={audioControls}
        onResetToLobby={handleResetToLobby}
      />
    );
  }

  // --- EJECTION_RESULT VIEW ---
  if (gameState?.phase === "EJECTION_RESULT") {
    return (
      <EjectionResultView
        roomCode={roomCode}
        state={gameState}
        nowMs={nowMs}
        audio={audioControls}
      />
    );
  }

  // --- GAME_OVER VIEW ---
  if (gameState?.phase === "GAME_OVER") {
    return (
      <GameOverView
        roomCode={roomCode}
        state={gameState}
        audio={audioControls}
        onPlayAgain={handlePlayAgain}
      />
    );
  }

  // --- LOBBY VIEW ---
  return (
    <main className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#0A0B0E] text-zinc-100 select-none">
      <HostHeader
        roomCode={roomCode}
        phase="LOBBY"
        connected={connected}
        roomReady={roomReady}
        audio={audioControls}
        showNewRoomLink
      />

      {actionError && (
        <div
          role="alert"
          className="absolute top-16 left-1/2 z-30 -translate-x-1/2 rounded-xl border border-amber-400/60 bg-amber-950/95 px-6 py-2.5 font-mono text-xs font-bold uppercase tracking-[0.18em] text-amber-100 shadow-2xl"
        >
          {actionError.code}: {actionError.message}
        </div>
      )}

      {/* Main 10-Foot 16:9 Lobby Grid */}
      <div className="mx-auto grid min-h-0 w-full max-w-[1680px] flex-1 grid-cols-12 gap-4 px-6 py-3.5 2xl:gap-7 2xl:px-10 2xl:py-6">
        {/* Left Column: Giant Room Code + Crisp White-Backed QR Card */}
        <section className="col-span-4 flex min-h-0 flex-col items-center justify-between rounded-2xl border border-[#2A303E] bg-[#11141C] p-5 text-center 2xl:p-7">
          <div className="w-full shrink-0">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.34em] text-zinc-400 2xl:text-sm">
              ROOM ACCESS CODE
            </p>
            <h1 className="mt-1 font-mono text-6xl leading-none font-black tracking-[0.22em] text-white 2xl:text-8xl">
              {roomCode}
            </h1>
          </div>

          <div className="my-2 flex items-center justify-center rounded-2xl bg-white p-3.5 shadow-[0_0_40px_rgba(255,255,255,0.12)] 2xl:p-5">
            {joinOrigin ? (
              <QRCodeSVG
                value={joinUrl}
                size={260}
                level="M"
                bgColor="#FFFFFF"
                fgColor="#0A0B0E"
                className="h-[190px] w-[190px] 2xl:h-[260px] 2xl:w-[260px]"
              />
            ) : (
              <div className="flex h-[190px] w-[190px] items-center justify-center font-mono text-xs text-zinc-700 2xl:h-[260px] 2xl:w-[260px]">
                GENERATING QR...
              </div>
            )}
          </div>

          <div className="w-full shrink-0 rounded-xl border border-[#262D3C] bg-[#0A0B0E] px-4 py-2.5 2xl:py-3.5">
            <p className="font-mono text-[11px] font-bold uppercase tracking-[0.26em] text-zinc-500">
              SCAN OR VISIT ON PHONE
            </p>
            <p className="mt-1 truncate font-mono text-sm font-semibold text-cyan-300 2xl:text-base">
              {joinUrl}
            </p>
          </div>
        </section>

        {/* Right Column: 2x5 Operative Roster + Launch Controls + Tap Test */}
        <div className="col-span-8 flex min-h-0 flex-col gap-3.5 2xl:gap-6">
          {/* 2x5 Operative Roster Grid */}
          <section className="flex min-h-0 flex-1 flex-col rounded-2xl border border-[#2A303E] bg-[#11141C] p-4 2xl:p-6">
            <div className="mb-3 flex shrink-0 items-baseline justify-between 2xl:mb-5">
              <div>
                <p className="font-mono text-[11px] font-bold uppercase tracking-[0.3em] text-zinc-400 2xl:text-xs">
                  CONNECTED OPERATIVES
                </p>
                <h2 className="mt-0.5 text-xl font-black tracking-tight text-white 2xl:text-3xl">
                  {playerCount} / {MAX_PLAYERS} SLOTS FILLED
                </h2>
              </div>
              <p className="font-mono text-xs font-bold uppercase tracking-[0.2em] text-zinc-300 2xl:text-base">
                {connectedCount} ONLINE
                {botCount > 0 ? ` · ${botCount} BOTS` : ""}
              </p>
            </div>

            <div className="grid min-h-0 flex-1 grid-cols-5 grid-rows-2 gap-2.5 2xl:gap-4">
              {slots.map((player, index) => {
                const slotLabel = String(index + 1).padStart(2, "0");

                if (!player) {
                  return (
                    <div
                      key={`empty-${slotLabel}`}
                      className="flex min-h-0 flex-col justify-between overflow-hidden rounded-xl border border-dashed border-[#262D3B] bg-[#0A0C11]/70 p-3 2xl:p-4"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-[11px] font-semibold text-zinc-600 2xl:text-xs">
                          SLOT {slotLabel}
                        </span>
                        <span className="h-2.5 w-2.5 rounded-full bg-zinc-800" />
                      </div>
                      <span className="font-mono text-[11px] font-bold uppercase tracking-[0.22em] text-zinc-700 2xl:text-xs">
                        OPEN
                      </span>
                    </div>
                  );
                }

                return (
                  <div
                    key={player.id}
                    className={`flex min-h-0 flex-col justify-between overflow-hidden rounded-xl border-2 p-3 transition-colors 2xl:p-4 ${
                      player.connected
                        ? player.isBot
                          ? "border-amber-400/45 bg-[#19171E]"
                          : "border-emerald-400/55 bg-[#121C1B]"
                        : "border-[#2A303E] bg-[#0F1118] opacity-60"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[11px] font-semibold text-zinc-400 2xl:text-xs">
                        SLOT {slotLabel}
                      </span>
                      <span
                        title={player.connected ? "Connected" : "Disconnected"}
                        className={`h-2.5 w-2.5 rounded-full 2xl:h-3 2xl:w-3 ${
                          player.connected
                            ? player.isBot
                              ? "bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]"
                              : "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]"
                            : "bg-zinc-600"
                        }`}
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-base font-black leading-tight tracking-tight text-white 2xl:text-2xl">
                        {player.name}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.18em] text-zinc-400 2xl:text-xs">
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

          {/* Bottom Row: Match Rules + Launch Controls + Signal Tap Test */}
          <div className="grid shrink-0 grid-cols-12 gap-3.5 2xl:gap-6">
            {/* Match Rules & Start CTA */}
            <section className="col-span-8 flex flex-col justify-between rounded-2xl border border-[#2A303E] bg-[#11141C] p-4 2xl:p-6">
              <div className="grid grid-cols-2 gap-3 2xl:gap-4">
                <div className="rounded-xl border border-[#252B38] bg-[#0A0B0E] px-4 py-2.5 2xl:p-4">
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.24em] text-zinc-500 2xl:text-[11px]">
                    OPERATIVES READY
                  </p>
                  <p className="mt-0.5 font-mono text-2xl font-black text-white 2xl:mt-1 2xl:text-4xl">
                    {playerCount}{" "}
                    <span className="text-base font-bold text-zinc-500 2xl:text-lg">
                      / {MAX_PLAYERS}
                    </span>
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-zinc-500 2xl:text-[11px]">
                    MIN {MIN_PLAYERS} TO LAUNCH
                  </p>
                </div>

                <div className="rounded-xl border border-[#252B38] bg-[#0A0B0E] px-4 py-2.5 2xl:p-4">
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.24em] text-zinc-500 2xl:text-[11px]">
                    HIDDEN THREAT
                  </p>
                  <p className="mt-0.5 font-mono text-2xl font-black text-amber-300 2xl:mt-1 2xl:text-4xl">
                    {saboteurCount}{" "}
                    <span className="text-base font-bold 2xl:text-xl">
                      {saboteurCount === 1 ? "SABOTEUR" : "SABOTEURS"}
                    </span>
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-zinc-500 2xl:text-[11px]">
                    {MIN_PLAYERS}–{TWO_SABOTEURS_MIN_PLAYERS - 1}: 1 ·{" "}
                    {TWO_SABOTEURS_MIN_PLAYERS}–{MAX_PLAYERS}: 2
                  </p>
                </div>
              </div>

              <div className="mt-3 space-y-2 2xl:mt-5 2xl:space-y-3">
                <button
                  type="button"
                  disabled={!canStart || !connected}
                  onClick={handleStartGame}
                  className="flex w-full items-center justify-between rounded-xl border-2 border-[#2A303E] bg-[#171B24] px-5 py-3 font-mono text-base font-black uppercase tracking-[0.2em] text-zinc-300 transition enabled:cursor-pointer enabled:border-emerald-400 enabled:bg-emerald-500/20 enabled:text-emerald-100 enabled:shadow-[0_0_28px_rgba(52,211,153,0.2)] enabled:hover:bg-emerald-500/30 disabled:cursor-not-allowed disabled:opacity-50 2xl:px-6 2xl:py-4 2xl:text-xl"
                >
                  <span>START GAME</span>
                  <span className="rounded-md border border-current/40 px-2.5 py-0.5 text-xs">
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
                      className="cursor-pointer rounded-xl border border-amber-400/55 bg-amber-500/15 px-4 py-2 font-mono text-xs font-bold uppercase tracking-[0.18em] text-amber-200 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-45 2xl:py-3"
                    >
                      SPAWN BOTS (DEV)
                    </button>
                    <button
                      type="button"
                      disabled={!connected || botCount === 0}
                      onClick={handleClearDevBots}
                      className="cursor-pointer rounded-xl border border-[#2A303E] bg-[#0A0B0E] px-4 py-2 font-mono text-xs font-bold uppercase tracking-[0.18em] text-zinc-300 transition hover:border-zinc-500 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-45 2xl:py-3"
                    >
                      CLEAR BOTS ({botCount})
                    </button>
                  </div>
                )}
              </div>
            </section>

            {/* Signal Tap Test Card */}
            <section
              className={`col-span-4 flex flex-col justify-between rounded-2xl border-2 p-4 transition-colors duration-150 2xl:p-6 ${
                tapFlash
                  ? "border-cyan-400 bg-cyan-950/40 shadow-[0_0_28px_rgba(34,211,238,0.28)]"
                  : "border-[#2A303E] bg-[#11141C]"
              }`}
            >
              <div className="flex items-center justify-between">
                <p className="font-mono text-[11px] font-bold uppercase tracking-[0.26em] text-zinc-400 2xl:text-xs">
                  SIGNAL TAP TEST
                </p>
                <span
                  className={`h-2.5 w-2.5 rounded-full transition-transform ${
                    tapFlash ? "scale-125 bg-cyan-300" : "bg-zinc-600"
                  }`}
                />
              </div>

              <div className="my-1.5 text-center">
                <p className="font-mono text-5xl font-black tabular-nums text-white 2xl:text-6xl">
                  {tapCount}
                </p>
                <p className="mt-0.5 font-mono text-[10px] font-bold uppercase tracking-[0.22em] text-zinc-500 2xl:text-xs">
                  SIGNALS RECEIVED
                </p>
              </div>

              <div className="rounded-xl border border-[#252B38] bg-[#0A0B0E] px-3 py-2 text-center 2xl:px-3.5 2xl:py-2.5">
                <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-zinc-500">
                  LAST PULSE FROM
                </p>
                <p className="mt-0.5 truncate font-mono text-xs font-bold text-cyan-300 2xl:text-sm">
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
