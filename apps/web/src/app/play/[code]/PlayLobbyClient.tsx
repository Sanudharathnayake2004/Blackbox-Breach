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
  type PlayerJoinedPayload,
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

  const [playerName, setPlayerName] = useState<string>("");
  const [localTapCount, setLocalTapCount] = useState<number>(0);
  const [roomTapCount, setRoomTapCount] = useState<number | null>(null);
  const [ripples, setRipples] = useState<Ripple[]>([]);

  const rippleIdRef = useRef(0);
  const sessionRef = useRef<StoredPlayerSession | null>(null);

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

      setPlayerName(payload.name);
      setSubmitting(false);
      setError(null);
      setViewState("JOINED");
    };

    const handleRoomError = (payload: RoomErrorPayload) => {
      setSubmitting(false);
      setError(payload);

      if (payload.code === "INVALID_TOKEN") {
        sessionRef.current = null;
        clearStoredSession(roomCode);
        setViewState("JOIN_FORM");
      } else if (payload.code === "ROOM_NOT_FOUND") {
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
