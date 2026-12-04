"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  getSaboteurCount,
  MAX_PLAYERS,
  MIN_PLAYERS,
  TWO_SABOTEURS_MIN_PLAYERS,
  type GamePhase,
  type LobbyPlayer,
  type RoomErrorPayload,
  type TapTestCountPayload,
} from "@blackbox/shared";
import { getSocket, resolveSocketUrl } from "@/lib/socket";

interface HostLobbyClientProps {
  roomCode: string;
}

function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1";
}

export function HostLobbyClient({ roomCode }: HostLobbyClientProps) {
  const [connected, setConnected] = useState(false);
  const [players, setPlayers] = useState<LobbyPlayer[]>([]);
  const [roomReady, setRoomReady] = useState(false);
  const [roomError, setRoomError] = useState<RoomErrorPayload | null>(null);

  const [lanIp, setLanIp] = useState<string | null>(null);
  const [joinOrigin, setJoinOrigin] = useState<string>("");

  const [tapCount, setTapCount] = useState(0);
  const [lastTapPlayerName, setLastTapPlayerName] = useState<string>("");
  const [tapFlash, setTapFlash] = useState(false);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      setRoomError(null);
      emitHostJoin();
    };

    const handleDisconnect = () => {
      setConnected(false);
    };

    const handlePublicState = (state: GamePhase) => {
      if (state.phase === "LOBBY" && state.roomCode === roomCode) {
        setPlayers(state.players);
        setRoomReady(true);
        setRoomError(null);
      }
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
      setRoomError(payload);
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
    };
  }, [roomCode]);

  const joinUrl = joinOrigin ? `${joinOrigin}/play/${roomCode}` : `/play/${roomCode}`;
  const playerCount = players.length;
  const connectedCount = useMemo(
    () => players.filter((p) => p.connected).length,
    [players]
  );
  const saboteurCount = getSaboteurCount(Math.max(playerCount, MIN_PLAYERS));
  const canStart = playerCount >= MIN_PLAYERS;

  const slots = useMemo(
    () => Array.from({ length: MAX_PLAYERS }, (_, i) => players[i] ?? null),
    [players]
  );

  if (roomError) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-[#0A0B0E] px-6 py-12 text-center text-zinc-100">
        <div className="w-full max-w-lg rounded-2xl border border-red-500/40 bg-[#111319] p-10">
          <p className="mb-2 font-mono text-xs uppercase tracking-[0.25em] text-red-400">
            ROOM ERROR · {roomError.code}
          </p>
          <h1 className="mb-4 font-mono text-4xl font-bold tracking-[0.2em] text-zinc-100">
            {roomCode}
          </h1>
          <p className="mb-8 text-base text-zinc-300">{roomError.message}</p>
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
                        ? "border-emerald-400/40 bg-[#141A1D]"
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
                            ? "bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.7)]"
                            : "bg-zinc-600"
                        }`}
                      />
                    </div>
                    <div className="mt-2">
                      <p className="truncate text-lg font-bold tracking-tight text-zinc-50">
                        {player.name}
                      </p>
                      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-zinc-400">
                        {player.connected ? "LINKED" : "OFFLINE"}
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

              <button
                type="button"
                disabled={!canStart}
                onClick={() => {
                  // No-op in Phase 2; match engine starts in Phase 3.
                }}
                className="mt-5 flex w-full items-center justify-between rounded-xl border border-[#2A2F3A] bg-[#171B24] px-5 py-4 font-mono text-base font-bold uppercase tracking-[0.18em] text-zinc-300 transition enabled:cursor-pointer enabled:border-cyan-400/50 enabled:bg-cyan-500/15 enabled:text-cyan-100 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>START GAME</span>
                <span className="rounded border border-current/40 px-2 py-0.5 text-xs">
                  {canStart ? "PHASE 3" : `NEED ${MIN_PLAYERS - playerCount} MORE`}
                </span>
              </button>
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
