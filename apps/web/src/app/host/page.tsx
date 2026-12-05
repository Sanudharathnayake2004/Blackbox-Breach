"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BEST_OF_ROUNDS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  type RoomCreatedPayload,
  type RoomErrorPayload,
} from "@blackbox/shared";
import { getHostAudioEngine } from "@/lib/hostAudio";
import { getSocket } from "@/lib/socket";

export default function HostIndexPage() {
  const router = useRouter();
  const [connected, setConnected] = useState(false);
  const [creating, setCreating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const socket = getSocket();

    const handleConnect = () => {
      setConnected(true);
      setErrorMessage(null);
    };

    const handleDisconnect = () => {
      setConnected(false);
      setCreating(false);
    };

    const handleRoomCreated = ({
      roomCode,
      hostToken,
      lanIp,
    }: RoomCreatedPayload) => {
      try {
        window.localStorage.setItem(`blackbox_host_${roomCode}`, hostToken);
        if (lanIp) {
          window.sessionStorage.setItem("blackbox_lan_ip", lanIp);
        }
      } catch {
        // Ignore storage errors in restricted browsing modes.
      }
      router.push(`/host/${roomCode}`);
    };

    const handleRoomError = (payload: RoomErrorPayload) => {
      setCreating(false);
      setErrorMessage(payload.message);
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleDisconnect);
    socket.on("ROOM_CREATED", handleRoomCreated);
    socket.on("ROOM_ERROR", handleRoomError);

    if (socket.connected) {
      setConnected(true);
    }

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect_error", handleDisconnect);
      socket.off("ROOM_CREATED", handleRoomCreated);
      socket.off("ROOM_ERROR", handleRoomError);
    };
  }, [router]);

  const handleCreateRoom = () => {
    setErrorMessage(null);
    setCreating(true);
    // Unlock Web Audio API on the Host's first click so /host/[code] starts with live audio
    void getHostAudioEngine().unlock();
    const socket = getSocket();
    if (!socket.connected) {
      socket.connect();
    }
    socket.emit("CREATE_ROOM");
  };

  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center bg-[#0A0B0E] px-6 py-12 text-zinc-100">
      <div className="w-full max-w-xl rounded-2xl border border-[#2A2F3A] bg-[#111319] p-10 text-center shadow-2xl">
        <div className="mb-6 flex items-center justify-center">
          <div className="inline-flex items-center gap-2 rounded-full border border-[#2A2F3A] bg-[#0A0B0E] px-4 py-1.5 font-mono text-xs uppercase tracking-[0.2em]">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                connected ? "bg-emerald-400" : "bg-zinc-600"
              }`}
            />
            <span className={connected ? "text-emerald-300" : "text-zinc-400"}>
              {connected ? "SERVER LINK ONLINE" : "CONNECTING TO SERVER..."}
            </span>
          </div>
        </div>

        <p className="mb-2 font-mono text-xs uppercase tracking-[0.3em] text-zinc-500">
          HOST TV TERMINAL
        </p>
        <h1 className="mb-4 text-4xl font-bold tracking-[0.08em] text-zinc-50 sm:text-5xl">
          BLACKBOX BREACH
        </h1>
        <p className="mx-auto mb-10 max-w-md text-sm leading-relaxed text-zinc-400">
          Open this screen on your shared TV or monitor. Players join from their
          phones via QR code for a {MIN_PLAYERS}–{MAX_PLAYERS} player Best-of-
          {BEST_OF_ROUNDS} crisis match.
        </p>

        {errorMessage && (
          <div
            role="alert"
            className="mb-6 rounded-xl border border-red-500/40 bg-red-950/40 px-4 py-3 font-mono text-xs text-red-200"
          >
            {errorMessage}
          </div>
        )}

        <button
          type="button"
          onClick={handleCreateRoom}
          disabled={!connected || creating}
          className="w-full cursor-pointer rounded-xl border border-emerald-400/60 bg-emerald-500/15 px-8 py-5 font-mono text-xl font-bold uppercase tracking-[0.2em] text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:border-[#2A2F3A] disabled:bg-[#171A23] disabled:text-zinc-500"
        >
          {creating ? "INITIALIZING ROOM..." : "CREATE ROOM"}
        </button>

        <div className="mt-8 flex items-center justify-center gap-6 font-mono text-xs text-zinc-500">
          <Link
            href="/"
            className="underline-offset-4 transition hover:text-zinc-300 hover:underline"
          >
            HOME
          </Link>
          <span>·</span>
          <Link
            href="/play"
            className="underline-offset-4 transition hover:text-zinc-300 hover:underline"
          >
            PLAYER JOIN
          </Link>
        </div>
      </div>
    </main>
  );
}
