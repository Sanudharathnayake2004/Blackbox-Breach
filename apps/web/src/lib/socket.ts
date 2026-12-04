"use client";

import { io, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from "@blackbox/shared";

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const DEFAULT_SOCKET_PORT = 4000;

let socketInstance: AppSocket | null = null;

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    const lower = rawUrl.toLowerCase();
    return lower.includes("localhost") || lower.includes("127.0.0.1");
  }
}

/**
 * Resolves the Socket.IO server URL dynamically for production and local Wi-Fi.
 * - Production: uses NEXT_PUBLIC_SOCKET_URL when set and not pointing to localhost/127.0.0.1.
 * - Local Wi-Fi / dev: derives http://<window.location.hostname>:4000 at runtime so phones
 *   visiting http://<LAPTOP_LAN_IP>:3000 connect to http://<LAPTOP_LAN_IP>:4000.
 */
export function resolveSocketUrl(): string {
  const configured = process.env.NEXT_PUBLIC_SOCKET_URL?.trim();
  if (configured && !isLoopbackUrl(configured)) {
    return configured.replace(/\/+$/, "");
  }

  if (typeof window !== "undefined" && window.location.hostname) {
    return `http://${window.location.hostname}:${DEFAULT_SOCKET_PORT}`;
  }

  return `http://localhost:${DEFAULT_SOCKET_PORT}`;
}

/**
 * Returns the shared browser Socket.IO client singleton with automatic reconnection enabled.
 */
export function getSocket(): AppSocket {
  if (!socketInstance) {
    socketInstance = io(resolveSocketUrl(), {
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 3000,
      transports: ["websocket", "polling"],
    });
  } else if (!socketInstance.connected && !socketInstance.active) {
    socketInstance.connect();
  }

  return socketInstance;
}
