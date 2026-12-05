"use client";

import Link from "next/link";
import {
  type FormEvent,
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  EJECTION_RESULT_DURATION_MS,
  EJECTION_SUSPENSE_MS,
  MAX_PLAYER_NAME_LENGTH,
  MIN_PLAYER_NAME_LENGTH,
  type GamePhase,
  type PlayerJoinedPayload,
  type PlayerPersonalState,
  type PrivateRolePayload,
  type RoomErrorPayload,
  type TapTestCountPayload,
} from "@blackbox/shared";
import { CrisisController } from "@/components/controller/CrisisController";
import { HoldToPeekRole } from "@/components/controller/HoldToPeekRole";
import { StealthViewport } from "@/components/controller/StealthViewport";
import { VoteController } from "@/components/controller/VoteController";
import { useHaptics } from "@/hooks/useHaptics";
import { useWakeLock } from "@/hooks/useWakeLock";
import { getSocket } from "@/lib/socket";

interface PlayLobbyClientProps {
  roomCode: string;
}

interface StoredPlayerSession {
  playerToken: string;
  name: string;
}

interface Ripple {
  id: number;
  x: number;
  y: number;
}

function getStorageKey(roomCode: string): string {
  return `blackbox_player_${roomCode}`;
}

function readStoredSession(roomCode: string): StoredPlayerSession | null {
  try {
    const raw = window.localStorage.getItem(getStorageKey(roomCode));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "playerToken" in parsed &&
      "name" in parsed &&
      typeof (parsed as StoredPlayerSession).playerToken === "string" &&
      typeof (parsed as StoredPlayerSession).name === "string"
    ) {
      return parsed as StoredPlayerSession;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredSession(
  roomCode: string,
  session: StoredPlayerSession
): void {
  try {
    window.localStorage.setItem(getStorageKey(roomCode), JSON.stringify(session));
  } catch {
    // Ignore storage failures in restricted browsing modes.
  }
}

function clearStoredSession(roomCode: string): void {
  try {
    window.localStorage.removeItem(getStorageKey(roomCode));
  } catch {
    // Ignore storage failures.
  }
}

type ViewState = "CHECKING" | "JOIN_FORM" | "JOINED";

export function PlayLobbyClient({ roomCode }: PlayLobbyClientProps) {
  const { vibrate } = useHaptics();

  const [viewState, setViewState] = useState<ViewState>("CHECKING");
  const [socketConnected, setSocketConnected] = useState(false);

  const [nameInput, setNameInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<RoomErrorPayload | null>(null);

  const [playerId, setPlayerId] = useState<string>("");
  const [playerName, setPlayerName] = useState<string>("");
  const [localTapCount, setLocalTapCount] = useState<number>(0);
  const [roomTapCount, setRoomTapCount] = useState<number | null>(null);
  const [ripples, setRipples] = useState<Ripple[]>([]);

  // Live match state
  const [gameState, setGameState] = useState<GamePhase | null>(null);
  const [privateRole, setPrivateRole] = useState<PrivateRolePayload | null>(null);
  const [personalState, setPersonalState] = useState<PlayerPersonalState | null>(
    null
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const rippleIdRef = useRef(0);
  const rippleTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  const sessionRef = useRef<StoredPlayerSession | null>(null);

  const currentPhase = gameState?.phase ?? "LOBBY";

  // Screen Wake Lock active on mobile whenever the match is outside LOBBY
  useWakeLock(viewState === "JOINED" && currentPhase !== "LOBBY");

  // Smooth local 100ms clock for countdowns and server-authoritative lockout timers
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

  useEffect(() => {
    const timers = rippleTimersRef.current;
    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const socket = getSocket();

    const stored = readStoredSession(roomCode);
    if (stored) {
      sessionRef.current = stored;
      setNameInput(stored.name);
      setPlayerName(stored.name);
      setViewState("CHECKING");
    } else {
      setViewState("JOIN_FORM");
    }

    const attemptSilentReconnect = () => {
      const current = sessionRef.current ?? readStoredSession(roomCode);
      if (current?.playerToken) {
        socket.emit("JOIN_ROOM", {
          roomCode,
          playerToken: current.playerToken,
        });
      }
    };

    const handleConnect = () => {
      setSocketConnected(true);
      attemptSilentReconnect();
    };

    const handleDisconnect = () => {
      setSocketConnected(false);
    };

    const handlePlayerJoined = (payload: PlayerJoinedPayload) => {
      if (payload.roomCode !== roomCode) return;

      const nextSession: StoredPlayerSession = {
        playerToken: payload.playerToken,
        name: payload.name,
      };
      sessionRef.current = nextSession;
      writeStoredSession(roomCode, nextSession);

      setPlayerId(payload.playerId);
      setPlayerName(payload.name);
      setSubmitting(false);
      setError(null);
      setViewState("JOINED");
    };

    const handlePublicState = (state: GamePhase) => {
      if (state.phase === "LOBBY" && state.roomCode !== roomCode) {
        return;
      }
      setGameState(state);
      setNowMs(Date.now());

      if (state.phase === "LOBBY") {
        setPrivateRole(null);
        setPersonalState(null);
      }
    };

    const handlePrivateRole = (payload: PrivateRolePayload) => {
      setPrivateRole(payload);
    };

    const handlePersonalState = (payload: PlayerPersonalState) => {
      setPersonalState(payload);
    };

    const handleRoomError = (payload: RoomErrorPayload) => {
      setSubmitting(false);
      setError(payload);

      if (payload.code === "INVALID_TOKEN" || payload.code === "ROOM_NOT_FOUND") {
        sessionRef.current = null;
        clearStoredSession(roomCode);
        setViewState("JOIN_FORM");
      } else {
        setViewState((prev) => (prev === "CHECKING" ? "JOIN_FORM" : prev));
      }
    };

    const handleTapTestCount = (payload: TapTestCountPayload) => {
      setRoomTapCount(payload.count);
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleDisconnect);
    socket.on("PLAYER_JOINED", handlePlayerJoined);
    socket.on("PUBLIC_STATE", handlePublicState);
    socket.on("PRIVATE_ROLE", handlePrivateRole);
    socket.on("PERSONAL_STATE", handlePersonalState);
    socket.on("ROOM_ERROR", handleRoomError);
    socket.on("TAP_TEST_COUNT", handleTapTestCount);

    if (socket.connected) {
      handleConnect();
    }

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect_error", handleDisconnect);
      socket.off("PLAYER_JOINED", handlePlayerJoined);
      socket.off("PUBLIC_STATE", handlePublicState);
      socket.off("PRIVATE_ROLE", handlePrivateRole);
      socket.off("PERSONAL_STATE", handlePersonalState);
      socket.off("ROOM_ERROR", handleRoomError);
      socket.off("TAP_TEST_COUNT", handleTapTestCount);
    };
  }, [roomCode]);

  const handleJoinSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = nameInput.trim();
    if (
      trimmed.length < MIN_PLAYER_NAME_LENGTH ||
      trimmed.length > MAX_PLAYER_NAME_LENGTH
    ) {
      setError({
        code: "INVALID_NAME",
        message: `Display name must be ${MIN_PLAYER_NAME_LENGTH}–${MAX_PLAYER_NAME_LENGTH} characters.`,
      });
      return;
    }

    setError(null);
    setSubmitting(true);

    const socket = getSocket();
    if (!socket.connected) {
      socket.connect();
    }
    socket.emit("JOIN_ROOM", {
      roomCode,
      name: trimmed,
    });
  };

  const handlePadPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }

      const socket = getSocket();
      socket.emit("LOBBY_TAP_TEST", { roomCode });
      setLocalTapCount((count) => count + 1);
      vibrate(15);

      const nextId = rippleIdRef.current + 1;
      rippleIdRef.current = nextId;
      const newRipple: Ripple = {
        id: nextId,
        x: event.clientX,
        y: event.clientY,
      };
      setRipples((prev) => [...prev.slice(-4), newRipple]);

      const timer = setTimeout(() => {
        rippleTimersRef.current.delete(timer);
        setRipples((prev) => prev.filter((r) => r.id !== nextId));
      }, 220);
      rippleTimersRef.current.add(timer);
    },
    [roomCode, vibrate]
  );

  const handleConfirmRolePeek = useCallback(() => {
    getSocket().emit("ROLE_PEEK_CONFIRMED");
  }, []);

  const handleCrisisTap = useCallback(() => {
    getSocket().emit("PLAYER_TAP");
  }, []);

  const handleCrisisHoldStart = useCallback(() => {
    getSocket().emit("HOLD_START");
  }, []);

  const handleCrisisHoldEnd = useCallback(() => {
    getSocket().emit("HOLD_END");
  }, []);

  const handleCastVote = useCallback(
    (targetPlayerId: string) => {
      getSocket().emit("CAST_VOTE", { roomCode, targetPlayerId });
    },
    [roomCode]
  );

  const handleSkipVote = useCallback(() => {
    getSocket().emit("SKIP_VOTE", { roomCode });
  }, [roomCode]);

  if (viewState === "CHECKING") {
    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#0A0B0E] px-6 text-center text-zinc-200">
        <div className="w-full max-w-sm rounded-2xl border border-[#2A2F3A] bg-[#111319] p-8">
          <p className="font-mono text-xs uppercase tracking-[0.28em] text-zinc-500">
            ROOM {roomCode}
          </p>
          <p className="mt-3 font-mono text-sm uppercase tracking-[0.2em] text-zinc-300">
            {socketConnected ? "RECONNECTING SLOT..." : "CONNECTING TO HOST..."}
          </p>
        </div>
      </main>
    );
  }

  if (viewState === "JOIN_FORM") {
    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#0A0B0E] px-6 py-10 text-zinc-100">
        <div className="w-full max-w-sm rounded-2xl border border-[#2A2F3A] bg-[#111319] p-7">
          <div className="mb-5 flex items-center justify-between">
            <span className="font-mono text-xs uppercase tracking-[0.25em] text-zinc-500">
              ROOM {roomCode}
            </span>
            <span className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.18em] text-zinc-400">
              <span
                className={`h-2 w-2 rounded-full ${
                  socketConnected ? "bg-emerald-400" : "bg-zinc-600"
                }`}
              />
              {socketConnected ? "ONLINE" : "LINKING"}
            </span>
          </div>

          <h1 className="mb-2 text-2xl font-bold tracking-tight text-zinc-100">
            ENTER CALLSIGN
          </h1>
          <p className="mb-6 text-sm text-zinc-400">
            Choose your display name for the Host TV lobby.
          </p>

          <form onSubmit={handleJoinSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="player-name"
                className="mb-2 block font-mono text-xs uppercase tracking-[0.2em] text-zinc-400"
              >
                DISPLAY NAME ({MIN_PLAYER_NAME_LENGTH}–{MAX_PLAYER_NAME_LENGTH})
              </label>
              <input
                id="player-name"
                type="text"
                autoComplete="nickname"
                autoCorrect="off"
                maxLength={MAX_PLAYER_NAME_LENGTH}
                value={nameInput}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Agent Nova"
                className="w-full rounded-xl border border-[#2A2F3A] bg-[#0A0B0E] px-4 py-3.5 text-base font-medium text-zinc-100 placeholder:text-zinc-600 focus:border-zinc-400 focus:outline-none"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/40 bg-red-950/40 px-3.5 py-2.5 font-mono text-xs text-red-200"
              >
                {error.message}
              </div>
            )}

            <button
              type="submit"
              disabled={!socketConnected || submitting || !nameInput.trim()}
              className="w-full cursor-pointer rounded-xl border border-zinc-400/50 bg-zinc-100/10 px-5 py-4 font-mono text-base font-bold uppercase tracking-[0.2em] text-zinc-100 transition hover:bg-zinc-100/15 disabled:cursor-not-allowed disabled:border-[#2A2F3A] disabled:bg-[#161922] disabled:text-zinc-600"
            >
              {submitting ? "JOINING..." : "JOIN ROOM"}
            </button>
          </form>

          <div className="mt-6 text-center">
            <Link
              href="/play"
              className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-500 underline-offset-4 hover:text-zinc-300 hover:underline"
            >
              CHANGE ROOM CODE
            </Link>
          </div>
        </div>
      </main>
    );
  }

  // --- JOINED: PRODUCTION PHASE 4 STEALTH SCREENS ---

  if (gameState?.phase === "ROLE_BRIEFING") {
    const isConfirmed =
      playerId.length > 0 && gameState.confirmedIds.includes(playerId);
    const remainingSec = Math.max(
      0,
      Math.ceil((gameState.endsAt - nowMs) / 1000)
    );

    return (
      <HoldToPeekRole
        variant="fullscreen"
        privateRole={privateRole}
        confirmed={isConfirmed}
        onConfirmed={handleConfirmRolePeek}
        disabled={!socketConnected}
        footerLabel={`${playerName} · ${remainingSec}s`}
      />
    );
  }

  if (gameState?.phase === "CRISIS_COUNTDOWN") {
    const countdownSec = Math.max(
      1,
      Math.ceil((gameState.endsAt - nowMs) / 1000)
    );

    return (
      <StealthViewport
        data-testid="crisis-countdown-screen"
        onPointerDown={(e) => e.preventDefault()}
        className="flex flex-col items-center justify-center px-6 text-center"
      >
        <p className="pointer-events-none font-mono text-[11px] uppercase tracking-[0.26em] text-[#2A2F3A]">
          ROUND {gameState.round}
        </p>
        <p
          data-testid="countdown-number"
          className="pointer-events-none my-6 font-mono text-7xl font-black tabular-nums text-[#4A5264]"
        >
          {countdownSec}
        </p>
        <p className="pointer-events-none font-mono text-xs uppercase tracking-[0.24em] text-[#4A5264]">
          RELEASE THUMB — STAND BY
        </p>
      </StealthViewport>
    );
  }

  if (gameState?.phase === "CRISIS_ACTIVE") {
    return (
      <CrisisController
        privateRole={privateRole}
        personalState={personalState}
        socketConnected={socketConnected}
        nowMs={nowMs}
        onTap={handleCrisisTap}
        onHoldStart={handleCrisisHoldStart}
        onHoldEnd={handleCrisisHoldEnd}
      />
    );
  }

  if (gameState?.phase === "BLACKBOX_REPORT") {
    return (
      <StealthViewport
        data-testid="blackbox-report-screen"
        className="flex flex-col items-center justify-between text-center"
      >
        <div
          onPointerDown={(e) => e.preventDefault()}
          className="flex w-full flex-1 flex-col items-center justify-center px-8"
        >
          <p className="pointer-events-none font-mono text-[11px] uppercase tracking-[0.26em] text-[#2A2F3A]">
            ROUND {gameState.round} COMPLETE
          </p>
          <p className="pointer-events-none mt-4 font-mono text-sm uppercase tracking-[0.24em] text-[#4A5264]">
            EYES UP — DEBATE IN PROGRESS
          </p>
        </div>

        <HoldToPeekRole
          variant="strip"
          privateRole={privateRole}
          confirmed
        />
      </StealthViewport>
    );
  }

  if (gameState?.phase === "LOCKOUT_VOTE") {
    const selfPlayer = gameState.players.find((p) => p.id === playerId);
    const isAlive = personalState?.isAlive ?? selfPlayer?.isAlive ?? true;

    return (
      <VoteController
        roomCode={roomCode}
        playerId={playerId}
        isAlive={isAlive}
        socketConnected={socketConnected}
        state={gameState}
        onCastVote={handleCastVote}
        onSkipVote={handleSkipVote}
      />
    );
  }

  if (gameState?.phase === "EJECTION_RESULT") {
    const remainingMs = Math.max(0, gameState.endsAt - nowMs);
    const inSuspense =
      remainingMs > EJECTION_RESULT_DURATION_MS - EJECTION_SUSPENSE_MS;
    const wasEjected =
      playerId.length > 0 && gameState.ejectedPlayerId === playerId;

    return (
      <StealthViewport
        data-testid="ejection-result-screen"
        onPointerDown={(e) => e.preventDefault()}
        className="flex flex-col items-center justify-center px-8 text-center"
      >
        <div className="pointer-events-none w-full max-w-sm rounded-2xl border border-[#2A2F3A] bg-[#0D0F14] px-6 py-10">
          <p className="font-mono text-[11px] uppercase tracking-[0.26em] text-[#3A4150]">
            LOCKOUT VERDICT · ROUND {gameState.round}
          </p>
          <p
            data-testid="ejection-status-text"
            className="mt-5 font-mono text-sm font-semibold uppercase leading-relaxed tracking-[0.2em] text-[#6B7280]"
          >
            {inSuspense
              ? "PROCESSING LOCKOUT..."
              : wasEjected
                ? "YOU WERE LOCKED OUT — BACKUP RELAY ACTIVE NEXT ROUND"
                : "PREPARING NEXT SHIFT..."}
          </p>
        </div>
      </StealthViewport>
    );
  }

  if (gameState?.phase === "GAME_OVER") {
    const myRole =
      (playerId ? gameState.roles[playerId] : undefined) ??
      privateRole?.role ??
      "OPERATOR";
    const myStats = (playerId ? gameState.playerStats[playerId] : undefined) ?? {
      totalHoldSec: 0,
      surgeTaps: 0,
      overheats: 0,
    };
    const winningFactionLabel =
      gameState.winner === "OPERATORS" ? "OPERATORS WIN" : "SABOTEURS WIN";

    return (
      <StealthViewport
        data-testid="game-over-screen"
        onPointerDown={(e) => e.preventDefault()}
        className="flex flex-col items-center justify-center px-6 text-center"
      >
        <div className="pointer-events-none w-full max-w-sm rounded-2xl border border-[#2A2F3A] bg-[#0D0F14] p-7">
          <p className="font-mono text-[11px] uppercase tracking-[0.26em] text-[#3A4150]">
            MATCH COMPLETE · {roomCode}
          </p>
          <h1
            data-testid="mobile-game-over-winner"
            className="mt-3 font-mono text-xl font-bold uppercase tracking-[0.2em] text-[#6B7280]"
          >
            {winningFactionLabel}
          </h1>

          <div className="mt-6 rounded-xl border border-[#1E232D] bg-[#0A0B0E] px-4 py-3.5">
            <p className="font-mono text-[10px] uppercase tracking-[0.24em] text-[#3A4150]">
              YOUR ROLE
            </p>
            <p
              data-testid="mobile-game-over-role"
              className="mt-1 font-mono text-base font-bold uppercase tracking-[0.24em] text-[#6B7280]"
            >
              {myRole}
            </p>
          </div>

          <div
            data-testid="mobile-game-over-stats"
            className="mt-4 grid grid-cols-3 gap-2.5"
          >
            <div className="rounded-xl border border-[#1E232D] bg-[#0A0B0E] px-2 py-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#3A4150]">
                HOLD TIME
              </p>
              <p className="mt-1 font-mono text-sm font-bold tabular-nums text-[#6B7280]">
                {myStats.totalHoldSec.toFixed(1)}s
              </p>
            </div>
            <div className="rounded-xl border border-[#1E232D] bg-[#0A0B0E] px-2 py-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#3A4150]">
                SURGE TAPS
              </p>
              <p className="mt-1 font-mono text-sm font-bold tabular-nums text-[#6B7280]">
                {myStats.surgeTaps}
              </p>
            </div>
            <div className="rounded-xl border border-[#1E232D] bg-[#0A0B0E] px-2 py-3">
              <p className="font-mono text-[9px] uppercase tracking-[0.18em] text-[#3A4150]">
                OVERHEATS
              </p>
              <p className="mt-1 font-mono text-sm font-bold tabular-nums text-[#6B7280]">
                {myStats.overheats}
              </p>
            </div>
          </div>

          <p className="mt-6 font-mono text-[10px] uppercase tracking-[0.22em] text-[#3A4150]">
            WAITING FOR HOST TO START NEXT MATCH
          </p>
        </div>
      </StealthViewport>
    );
  }

  if (gameState && gameState.phase !== "LOBBY") {
    return (
      <StealthViewport
        onPointerDown={(e) => e.preventDefault()}
        className="flex flex-col items-center justify-center px-8 text-center"
      >
        <p className="pointer-events-none font-mono text-xs uppercase tracking-[0.24em] text-[#4A5264]">
          EYES UP — STAND BY
        </p>
      </StealthViewport>
    );
  }

  // --- LOBBY STEALTH TAP PAD ---
  return (
    <StealthViewport
      role="button"
      tabIndex={0}
      aria-label="Lobby Signal Tap Test Pad"
      data-testid="lobby-stealth-pad"
      onPointerDown={handlePadPointerDown}
      className="flex cursor-pointer flex-col items-center justify-between px-6 py-8 text-center"
    >
      {/* Muted Tap Ripples */}
      {ripples.map((ripple) => (
        <span
          key={ripple.id}
          aria-hidden="true"
          style={{ left: ripple.x, top: ripple.y }}
          className="animate-muted-ripple pointer-events-none fixed h-28 w-28 rounded-full border border-[#2A2F3A] bg-[#2A2F3A]/35"
        />
      ))}

      {/* Top Status Strip */}
      <header className="pointer-events-none z-10 flex w-full max-w-md items-center justify-between border-b border-[#2A2F3A]/70 pb-4 font-mono text-xs uppercase tracking-[0.2em] text-[#4A5264]">
        <span>ROOM {roomCode}</span>
        <span className="inline-flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              socketConnected ? "bg-[#4A5264]" : "bg-[#2A2F3A]"
            }`}
          />
          {socketConnected ? "ONLINE" : "RECONNECTING"}
        </span>
      </header>

      {/* Center Stealth Tap Surface */}
      <div className="pointer-events-none z-10 flex flex-col items-center justify-center px-4">
        <div className="mb-6 flex h-36 w-36 items-center justify-center rounded-full border border-[#2A2F3A] bg-[#0D0F14]">
          <span className="font-mono text-xs uppercase tracking-[0.28em] text-[#4A5264]">
            TAP PAD
          </span>
        </div>

        <h1 className="max-w-xs truncate font-mono text-sm font-semibold uppercase tracking-[0.2em] text-[#4A5264]">
          CONNECTED AS <span className="text-zinc-400">{playerName}</span>
        </h1>
        <p className="mt-4 max-w-xs font-mono text-[11px] uppercase leading-relaxed tracking-[0.18em] text-[#3A4150]">
          TAP TO TEST HAPTICS &amp; TV LINK
        </p>
      </div>

      {/* Bottom Subtle Telemetry Counter */}
      <footer className="pointer-events-none z-10 flex w-full max-w-md items-center justify-between border-t border-[#2A2F3A]/70 pt-4 font-mono text-[11px] uppercase tracking-[0.2em] text-[#3A4150]">
        <span>YOUR TAPS: {localTapCount}</span>
        <span>ROOM SIGNALS: {roomTapCount ?? 0}</span>
      </footer>
    </StealthViewport>
  );
}
