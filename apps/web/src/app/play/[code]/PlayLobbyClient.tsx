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
  MAX_PLAYER_NAME_LENGTH,
  MIN_PLAYER_NAME_LENGTH,
  type GamePhase,
  type PlayerJoinedPayload,
  type PlayerPersonalState,
  type PrivateRolePayload,
  type RoomErrorPayload,
  type TapTestCountPayload,
} from "@blackbox/shared";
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

  // Phase 3 live match state
  const [gameState, setGameState] = useState<GamePhase | null>(null);
  const [privateRole, setPrivateRole] = useState<PrivateRolePayload | null>(null);
  const [personalState, setPersonalState] = useState<PlayerPersonalState | null>(
    null
  );
  const [roleRevealed, setRoleRevealed] = useState(false);
  const [localHolding, setLocalHolding] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const rippleIdRef = useRef(0);
  const sessionRef = useRef<StoredPlayerSession | null>(null);
  const localHoldingRef = useRef(false);

  const currentPhase = gameState?.phase ?? "LOBBY";

  // Smooth local clock for Phase 3 test readouts (lockout / countdown / cooldown)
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

  // Release any active hold if phase leaves CRISIS_ACTIVE or window blurs
  useEffect(() => {
    const releaseHold = () => {
      if (localHoldingRef.current) {
        localHoldingRef.current = false;
        setLocalHolding(false);
        getSocket().emit("HOLD_END");
      }
    };

    if (currentPhase !== "CRISIS_ACTIVE") {
      releaseHold();
    }

    window.addEventListener("blur", releaseHold);
    return () => {
      window.removeEventListener("blur", releaseHold);
    };
  }, [currentPhase]);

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
      localHoldingRef.current = false;
      setLocalHolding(false);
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
        setRoleRevealed(false);
        localHoldingRef.current = false;
        setLocalHolding(false);
      }
    };

    const handlePrivateRole = (payload: PrivateRolePayload) => {
      setPrivateRole(payload);
    };

    const handlePersonalState = (payload: PlayerPersonalState) => {
      setPersonalState(payload);
      if (!payload.isHolding && localHoldingRef.current) {
        // Server forced release (e.g., overheat lockout)
        localHoldingRef.current = false;
        setLocalHolding(false);
      }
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

      const socket = getSocket();
      socket.emit("LOBBY_TAP_TEST", { roomCode });
      setLocalTapCount((count) => count + 1);

      if (
        typeof navigator !== "undefined" &&
        typeof navigator.vibrate === "function"
      ) {
        try {
          navigator.vibrate(15);
        } catch {
          // Ignore haptics errors on unsupported browsers.
        }
      }

      const nextId = rippleIdRef.current + 1;
      rippleIdRef.current = nextId;
      const newRipple: Ripple = {
        id: nextId,
        x: event.clientX,
        y: event.clientY,
      };
      setRipples((prev) => [...prev.slice(-4), newRipple]);

      window.setTimeout(() => {
        setRipples((prev) => prev.filter((r) => r.id !== nextId));
      }, 220);
    },
    [roomCode]
  );

  // Minimal Phase 3 test handlers (Phase 4 replaces this with 300ms stealth FSM)
  const handleRevealAndConfirmRole = () => {
    setRoleRevealed(true);
    getSocket().emit("ROLE_PEEK_CONFIRMED");
  };

  const handleTestHoldDown = (event: PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    if (localHoldingRef.current) return;
    localHoldingRef.current = true;
    setLocalHolding(true);
    getSocket().emit("HOLD_START");
  };

  const handleTestHoldUp = () => {
    if (!localHoldingRef.current) return;
    localHoldingRef.current = false;
    setLocalHolding(false);
    getSocket().emit("HOLD_END");
  };

  const handleTestTap = () => {
    getSocket().emit("PLAYER_TAP");
  };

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

  // --- JOINED: PHASE 3 MINIMAL TEST VIEWS ---

  if (gameState?.phase === "ROLE_BRIEFING") {
    const isConfirmed =
      playerId.length > 0 && gameState.confirmedIds.includes(playerId);
    const remainingSec = Math.max(
      0,
      Math.ceil((gameState.endsAt - nowMs) / 1000)
    );

    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#0A0B0E] px-6 py-8 text-center text-zinc-100">
        <div className="w-full max-w-sm rounded-2xl border border-[#2A2F3A] bg-[#111319] p-7">
          <div className="mb-4 flex items-center justify-between font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
            <span>{playerName}</span>
            <span>{remainingSec}s</span>
          </div>

          <p className="font-mono text-xs uppercase tracking-[0.28em] text-amber-300">
            ROLE BRIEFING (PHASE 3 TEST)
          </p>

          {roleRevealed || isConfirmed ? (
            <div className="mt-6 rounded-xl border border-[#2A2F3A] bg-[#0A0B0E] p-6">
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
                YOUR ASSIGNED ROLE
              </p>
              <p
                className={`mt-2 font-mono text-3xl font-black tracking-[0.15em] ${
                  privateRole?.role === "SABOTEUR"
                    ? "text-red-400"
                    : "text-emerald-300"
                }`}
              >
                {privateRole?.role ?? "LOADING..."}
              </p>
              {privateRole?.role === "SABOTEUR" &&
                privateRole.allyNames.length > 0 && (
                  <p className="mt-3 font-mono text-xs uppercase tracking-[0.18em] text-red-200">
                    ALLY: {privateRole.allyNames.join(", ")}
                  </p>
                )}
              <p className="mt-4 font-mono text-xs text-zinc-400">
                {isConfirmed
                  ? `CONFIRMED (${gameState.confirmedIds.length}/${gameState.players.length} READY)`
                  : "CONFIRMING..."}
              </p>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleRevealAndConfirmRole}
              className="mt-6 w-full cursor-pointer rounded-xl border border-amber-400/60 bg-amber-500/15 px-5 py-5 font-mono text-base font-bold uppercase tracking-[0.2em] text-amber-100 transition hover:bg-amber-500/25"
            >
              REVEAL ROLE &amp; CONFIRM
            </button>
          )}
        </div>
      </main>
    );
  }

  if (gameState?.phase === "CRISIS_COUNTDOWN") {
    const countdownSec = Math.max(
      1,
      Math.ceil((gameState.endsAt - nowMs) / 1000)
    );

    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#0A0B0E] px-6 text-center text-zinc-100">
        <div className="w-full max-w-sm rounded-2xl border border-[#2A2F3A] bg-[#111319] p-8">
          <p className="font-mono text-xs uppercase tracking-[0.25em] text-zinc-500">
            ROUND {gameState.round} · {playerName}
          </p>
          <p className="my-6 font-mono text-7xl font-black tabular-nums text-amber-300">
            {countdownSec}
          </p>
          <p className="font-mono text-sm font-bold uppercase tracking-[0.24em] text-zinc-200">
            STAND BY — HANDS OFF
          </p>
        </div>
      </main>
    );
  }

  if (gameState?.phase === "CRISIS_ACTIVE") {
    const heat = personalState?.heat ?? 0;
    const isHolding = personalState?.isHolding ?? localHolding;
    const isSiphoning = personalState?.isSiphoning ?? false;
    const lockRemainingMs =
      personalState?.lockedUntil !== null &&
      personalState?.lockedUntil !== undefined
        ? Math.max(0, personalState.lockedUntil - nowMs)
        : 0;
    const isLockedOut = lockRemainingMs > 0;
    const rogueCooldownMs =
      personalState?.rogueTapReadyAt !== null &&
      personalState?.rogueTapReadyAt !== undefined
        ? Math.max(0, personalState.rogueTapReadyAt - nowMs)
        : 0;

    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-between bg-[#0A0B0E] px-5 py-6 text-zinc-100 select-none">
        {/* Top Diagnostic Strip */}
        <header className="flex w-full max-w-md items-center justify-between border-b border-[#2A2F3A] pb-3 font-mono text-xs uppercase tracking-[0.18em] text-zinc-400">
          <span>
            {playerName} · {privateRole?.role ?? "—"}
          </span>
          <span>ROUND {gameState.round}</span>
        </header>

        {/* Minimal Functional Phase 3 Test Controls */}
        <section className="my-4 flex w-full max-w-md flex-1 flex-col justify-center gap-4">
          {gameState.activeSurge && (
            <div className="rounded-xl border border-amber-400/60 bg-amber-500/15 px-4 py-3 text-center font-mono text-xs font-bold uppercase tracking-[0.2em] text-amber-200">
              GLITCH SURGE #{gameState.activeSurge.index} ACTIVE — TAP TO CLEAR
            </div>
          )}

          {/* Server-Authoritative Personal Readout */}
          <div className="rounded-2xl border border-[#2A2F3A] bg-[#111319] p-4 font-mono text-xs">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-zinc-400">HEAT</span>
              <span
                className={`font-bold tabular-nums ${
                  heat >= 85 ? "text-red-400" : "text-zinc-100"
                }`}
              >
                {Math.round(heat)}%
              </span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#0A0B0E]">
              <div
                className={`h-full transition-[width] duration-100 ${
                  isLockedOut
                    ? "bg-red-500"
                    : heat >= 80
                      ? "bg-amber-400"
                      : "bg-cyan-400"
                }`}
                style={{ width: `${Math.min(100, Math.max(0, heat))}%` }}
              />
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] uppercase tracking-[0.14em]">
              <div className="rounded-lg border border-[#2A2F3A] bg-[#0A0B0E] px-3 py-2">
                <span className="text-zinc-500">HOLD: </span>
                <span className={isHolding ? "text-cyan-300" : "text-zinc-400"}>
                  {isHolding ? "ACTIVE" : "IDLE"}
                </span>
              </div>
              <div className="rounded-lg border border-[#2A2F3A] bg-[#0A0B0E] px-3 py-2">
                <span className="text-zinc-500">SIPHON: </span>
                <span
                  className={
                    isSiphoning ? "font-bold text-red-400" : "text-zinc-400"
                  }
                >
                  {isSiphoning ? "DRAINING ▼" : "OFF"}
                </span>
              </div>
              <div className="rounded-lg border border-[#2A2F3A] bg-[#0A0B0E] px-3 py-2">
                <span className="text-zinc-500">LOCKOUT: </span>
                <span
                  className={
                    isLockedOut ? "font-bold text-red-400" : "text-emerald-300"
                  }
                >
                  {isLockedOut
                    ? `${(lockRemainingMs / 1000).toFixed(1)}s`
                    : "CLEAR"}
                </span>
              </div>
              {privateRole?.role === "SABOTEUR" ? (
                <div className="rounded-lg border border-[#2A2F3A] bg-[#0A0B0E] px-3 py-2">
                  <span className="text-zinc-500">ROGUE TAP: </span>
                  <span
                    className={
                      rogueCooldownMs > 0
                        ? "text-amber-300"
                        : "text-emerald-300"
                    }
                  >
                    {rogueCooldownMs > 0
                      ? `${(rogueCooldownMs / 1000).toFixed(1)}s`
                      : "READY"}
                  </span>
                </div>
              ) : (
                <div className="rounded-lg border border-[#2A2F3A] bg-[#0A0B0E] px-3 py-2">
                  <span className="text-zinc-500">STATUS: </span>
                  <span className="text-zinc-300">
                    {personalState?.isAlive === false ? "EJECTED" : "ALIVE"}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Functional HOLD Test Button */}
          <button
            type="button"
            disabled={isLockedOut || !socketConnected}
            onPointerDown={handleTestHoldDown}
            onPointerUp={handleTestHoldUp}
            onPointerCancel={handleTestHoldUp}
            onPointerLeave={handleTestHoldUp}
            onContextMenu={(e) => e.preventDefault()}
            className={`w-full cursor-pointer rounded-2xl border px-6 py-10 font-mono text-xl font-black uppercase tracking-[0.22em] transition disabled:cursor-not-allowed disabled:opacity-40 ${
              isHolding
                ? isSiphoning
                  ? "border-red-400 bg-red-500/25 text-red-100"
                  : "border-cyan-400 bg-cyan-500/25 text-cyan-100"
                : "border-[#2A2F3A] bg-[#161922] text-zinc-100 hover:border-zinc-500"
            }`}
          >
            {isLockedOut
              ? `OVERHEATED (${(lockRemainingMs / 1000).toFixed(1)}s)`
              : isHolding
                ? isSiphoning
                  ? "HOLDING · SIPHONING ▼"
                  : "HOLDING..."
                : "HOLD TO CHARGE"}
          </button>

          {/* Functional TAP Test Button */}
          <button
            type="button"
            disabled={isLockedOut || !socketConnected}
            onClick={handleTestTap}
            className="w-full cursor-pointer rounded-2xl border border-amber-400/50 bg-amber-500/15 px-6 py-5 font-mono text-base font-bold uppercase tracking-[0.22em] text-amber-100 transition hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {gameState.activeSurge
              ? "TAP (CLEAR SURGE)"
              : privateRole?.role === "SABOTEUR"
                ? "TAP (ROGUE TAP)"
                : "TAP"}
          </button>
        </section>

        <footer className="w-full max-w-md border-t border-[#2A2F3A] pt-3 text-center font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-600">
          PHASE 3 FUNCTIONAL TEST CONTROLS · STEALTH PAD IN PHASE 4
        </footer>
      </main>
    );
  }

  if (gameState?.phase === "BLACKBOX_REPORT") {
    return (
      <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#0A0B0E] px-6 text-center text-zinc-100">
        <div className="w-full max-w-sm rounded-2xl border border-[#2A2F3A] bg-[#111319] p-8">
          <p className="font-mono text-xs uppercase tracking-[0.25em] text-zinc-500">
            ROUND {gameState.round} · {gameState.roundOutcome}
          </p>
          <h1 className="mt-4 font-mono text-xl font-bold uppercase tracking-[0.2em] text-zinc-100">
            ROUND COMPLETE — EYES ON TV
          </h1>
          <p className="mt-4 font-mono text-xs text-zinc-500">
            Waiting for Host to reset to lobby.
          </p>
        </div>
      </main>
    );
  }

  // --- LOBBY TAP TEST PAD (Phase 2) ---
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Lobby Signal Tap Test Pad"
      onPointerDown={handlePadPointerDown}
      onContextMenu={(e) => e.preventDefault()}
      style={{
        touchAction: "none",
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
      }}
      className="relative flex h-[100dvh] w-screen cursor-pointer flex-col items-center justify-between overflow-hidden bg-[#0A0B0E] px-6 py-8 text-center select-none"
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
      <header className="pointer-events-none z-10 flex w-full max-w-md items-center justify-between border-b border-[#2A2F3A]/70 pb-4 font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
        <span>ROOM {roomCode}</span>
        <span className="inline-flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              socketConnected ? "bg-zinc-400" : "bg-zinc-700"
            }`}
          />
          {socketConnected ? "ONLINE" : "RECONNECTING"}
        </span>
      </header>

      {/* Center Stealth Tap Surface */}
      <div className="pointer-events-none z-10 flex flex-col items-center justify-center px-4">
        <div className="mb-6 flex h-36 w-36 items-center justify-center rounded-full border border-[#2A2F3A] bg-[#0F1117]">
          <span className="font-mono text-xs uppercase tracking-[0.28em] text-[#6B7280]">
            TAP PAD
          </span>
        </div>

        <h1 className="max-w-xs truncate font-mono text-base font-semibold uppercase tracking-[0.2em] text-zinc-400">
          CONNECTED AS <span className="text-zinc-200">{playerName}</span>
        </h1>
        <p className="mt-4 max-w-xs font-mono text-xs leading-relaxed text-zinc-600">
          TAP ANYWHERE ON THIS PAD TO SEND A TEST SIGNAL TO THE HOST TV
        </p>
      </div>

      {/* Bottom Subtle Telemetry Counter */}
      <footer className="pointer-events-none z-10 flex w-full max-w-md items-center justify-between border-t border-[#2A2F3A]/70 pt-4 font-mono text-[11px] uppercase tracking-[0.2em] text-zinc-600">
        <span>YOUR TAPS: {localTapCount}</span>
        <span>ROOM SIGNALS: {roomTapCount ?? 0}</span>
      </footer>
    </div>
  );
}
