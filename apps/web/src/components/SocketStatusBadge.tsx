"use client";

import { useEffect, useState } from "react";
import { getSocket } from "@/lib/socket";

type ConnectionStatus = "DISCONNECTED" | "CONNECTED";

export function SocketStatusBadge() {
  const [status, setStatus] = useState<ConnectionStatus>("DISCONNECTED");
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  useEffect(() => {
    const socket = getSocket();

    const handleConnect = () => {
      socket.emit("PING_TEST", { sentAt: Date.now() });
    };

    const handlePong = ({ sentAt }: { sentAt: number; serverTime: number }) => {
      setLatencyMs(Math.max(0, Date.now() - sentAt));
      setStatus("CONNECTED");
    };

    const handleDisconnect = () => {
      setStatus("DISCONNECTED");
      setLatencyMs(null);
    };

    socket.on("connect", handleConnect);
    socket.on("PONG_TEST", handlePong);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleDisconnect);

    if (socket.connected) {
      handleConnect();
    }

    return () => {
      socket.off("connect", handleConnect);
      socket.off("PONG_TEST", handlePong);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect_error", handleDisconnect);
    };
  }, []);

  const isConnected = status === "CONNECTED";

  return (
    <div
      className="inline-flex items-center gap-2.5 rounded-full border border-[#2A2F3A] bg-[#111319] px-4 py-1.5 font-mono text-xs tracking-wider"
      role="status"
      aria-live="polite"
    >
      <span
        className={`h-2 w-2 rounded-full ${
          isConnected ? "bg-emerald-400" : "bg-zinc-500"
        }`}
      />
      <span className={isConnected ? "text-emerald-300" : "text-zinc-400"}>
        SOCKET: {status}
      </span>
      {isConnected && latencyMs !== null && (
        <span className="text-zinc-500">({latencyMs}ms)</span>
      )}
    </div>
  );
}
