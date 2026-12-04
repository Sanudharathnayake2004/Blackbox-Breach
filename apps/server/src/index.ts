import { randomInt, randomUUID } from "node:crypto";
import http from "node:http";
import os from "node:os";
import { Server } from "socket.io";
import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  TICK_RATE_HZ,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from "@blackbox/shared";
import { RoomEngine } from "./engine/RoomEngine.js";

const PORT = Number(process.env.PORT ?? 4000);
const HOST = "0.0.0.0";
const IDLE_ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const IDLE_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

interface SocketSession {
  roomCode: string;
  playerId?: string;
  isHost?: boolean;
}

const rooms = new Map<string, RoomEngine>();
const socketSessions = new Map<string, SocketSession>();
/** Tracks the latest active socket ID per `${roomCode}:${playerId}` to avoid refresh disconnect races. */
const activePlayerSockets = new Map<string, string>();

function normalizeRoomCode(code: string): string {
  return code.trim().toUpperCase();
}

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    let code = "";
    for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
      const idx = randomInt(0, ROOM_CODE_ALPHABET.length);
      code += ROOM_CODE_ALPHABET[idx] ?? "A";
    }
    if (!rooms.has(code)) {
      return code;
    }
  }
  throw new Error("Unable to allocate a unique room code");
}

function isPrivateLanIpv4(address: string): boolean {
  if (address.startsWith("192.168.") || address.startsWith("10.")) {
    return true;
  }
  if (address.startsWith("172.")) {
    const secondOctet = Number(address.split(".")[1]);
    return secondOctet >= 16 && secondOctet <= 31;
  }
  return false;
}

function isVirtualInterfaceName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.startsWith("utun") ||
    lower.startsWith("awdl") ||
    lower.startsWith("llw") ||
    lower.startsWith("bridge") ||
    lower.startsWith("docker") ||
    lower.startsWith("veth") ||
    lower.startsWith("vmnet") ||
    lower.startsWith("vboxnet")
  );
}

function detectLanIp(): string | null {
  const interfaces = os.networkInterfaces();
  const candidates: Array<{ name: string; address: string; score: number }> = [];

  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries) continue;

    for (const entry of entries) {
      if (entry.family !== "IPv4" || entry.internal) {
        continue;
      }

      let score = 0;
      if (isPrivateLanIpv4(entry.address)) score += 10;
      if (!isVirtualInterfaceName(name)) score += 5;
      if (name === "en0" || name === "wlan0" || name === "eth0") score += 3;

      candidates.push({ name, address: entry.address, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.address ?? null;
}

function playerSocketKey(roomCode: string, playerId: string): string {
  return `${roomCode}:${playerId}`;
}

const httpServer = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(
      JSON.stringify({
        ok: true,
        lanIp: detectLanIp(),
      })
    );
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
});

const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

function detachSocketFromPreviousRoom(socketId: string): void {
  const previous = socketSessions.get(socketId);
  if (!previous) return;

  socketSessions.delete(socketId);

  if (previous.playerId) {
    const key = playerSocketKey(previous.roomCode, previous.playerId);
    if (activePlayerSockets.get(key) === socketId) {
      activePlayerSockets.delete(key);
      const engine = rooms.get(previous.roomCode);
      if (engine && engine.setPlayerConnected(previous.playerId, false)) {
        io.to(previous.roomCode).emit("PUBLIC_STATE", engine.getPublicState());
      }
    }
  }
}

io.on("connection", (socket) => {
  console.log(`[socket] connected: ${socket.id}`);

  socket.on("PING_TEST", ({ sentAt }) => {
    socket.emit("PONG_TEST", {
      sentAt,
      serverTime: Date.now(),
    });
  });

  socket.on("CREATE_ROOM", () => {
    const previous = socketSessions.get(socket.id);
    if (previous) {
      socket.leave(previous.roomCode);
      detachSocketFromPreviousRoom(socket.id);
    }

    const roomCode = generateRoomCode();
    const hostToken = randomUUID();
    const engine = new RoomEngine(roomCode, hostToken);
    rooms.set(roomCode, engine);

    socket.join(roomCode);
    socketSessions.set(socket.id, { roomCode, isHost: true });

    const lanIp = detectLanIp();
    console.log(`[room] created ${roomCode} (lanIp: ${lanIp ?? "none"})`);

    socket.emit("ROOM_CREATED", {
      roomCode,
      hostToken,
      lanIp,
    });
    socket.emit("PUBLIC_STATE", engine.getPublicState());
  });

  socket.on("HOST_JOIN", ({ roomCode: rawCode, hostToken }) => {
    const roomCode = normalizeRoomCode(rawCode);
    const engine = rooms.get(roomCode);

    if (!engine) {
      socket.emit("ROOM_ERROR", {
        code: "ROOM_NOT_FOUND",
        message: `Room "${roomCode}" was not found.`,
      });
      return;
    }

    if (hostToken && !engine.verifyHostToken(hostToken)) {
      socket.emit("ROOM_ERROR", {
        code: "NOT_HOST",
        message: "Host credentials did not match this room.",
      });
      return;
    }

    const previous = socketSessions.get(socket.id);
    if (previous && previous.roomCode !== roomCode) {
      socket.leave(previous.roomCode);
      detachSocketFromPreviousRoom(socket.id);
    }

    engine.touch();
    socket.join(roomCode);
    socketSessions.set(socket.id, {
      roomCode,
      isHost: engine.verifyHostToken(hostToken),
    });

    socket.emit("PUBLIC_STATE", engine.getPublicState());
    socket.emit("TAP_TEST_COUNT", engine.getTapTestState());
  });

  socket.on("JOIN_ROOM", ({ roomCode: rawCode, name, playerToken }) => {
    const roomCode = normalizeRoomCode(rawCode);
    const engine = rooms.get(roomCode);

    if (!engine) {
      socket.emit("ROOM_ERROR", {
        code: "ROOM_NOT_FOUND",
        message: `Room "${roomCode}" was not found. Check the 4-letter code.`,
      });
      return;
    }

    const result = engine.addOrReconnectPlayer({ name, playerToken });
    if (!result.ok) {
      socket.emit("ROOM_ERROR", result.error);
      return;
    }

    const previous = socketSessions.get(socket.id);
    if (
      previous &&
      (previous.roomCode !== roomCode || previous.playerId !== result.player.id)
    ) {
      socket.leave(previous.roomCode);
      detachSocketFromPreviousRoom(socket.id);
    }

    socket.join(roomCode);
    socketSessions.set(socket.id, {
      roomCode,
      playerId: result.player.id,
    });
    activePlayerSockets.set(
      playerSocketKey(roomCode, result.player.id),
      socket.id
    );

    console.log(
      `[room:${roomCode}] player ${result.reconnected ? "reconnected" : "joined"}: ${result.player.name} (${result.player.id})`
    );

    socket.emit("PLAYER_JOINED", {
      roomCode,
      playerId: result.player.id,
      playerToken: result.player.playerToken,
      name: result.player.name,
    });
    socket.emit("TAP_TEST_COUNT", engine.getTapTestState());

    io.to(roomCode).emit("PUBLIC_STATE", engine.getPublicState());
  });

  socket.on("LOBBY_TAP_TEST", ({ roomCode: rawCode }) => {
    const roomCode = normalizeRoomCode(rawCode);
    const session = socketSessions.get(socket.id);

    if (!session || !session.playerId || session.roomCode !== roomCode) {
      return;
    }

    const engine = rooms.get(roomCode);
    if (!engine) {
      return;
    }

    const tapResult = engine.incrementTapTest(session.playerId);
    if (!tapResult) {
      return;
    }

    io.to(roomCode).emit("TAP_TEST_COUNT", tapResult);
  });

  socket.on("disconnect", (reason) => {
    console.log(`[socket] disconnected: ${socket.id} (${reason})`);
    detachSocketFromPreviousRoom(socket.id);
  });
});

// Clean up empty rooms only after extended inactivity.
const cleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [roomCode, engine] of rooms.entries()) {
    const activeSocketsInRoom = io.sockets.adapter.rooms.get(roomCode)?.size ?? 0;
    if (
      activeSocketsInRoom === 0 &&
      now - engine.getLastActivityAt() > IDLE_ROOM_TTL_MS
    ) {
      rooms.delete(roomCode);
      console.log(`[room] cleaned up idle room ${roomCode}`);
    }
  }
}, IDLE_CLEANUP_INTERVAL_MS);
cleanupInterval.unref();

httpServer.listen(PORT, HOST, () => {
  const lanIp = detectLanIp();
  console.log(
    `[server] Blackbox Breach server listening on http://${HOST}:${PORT} (LAN IP: ${lanIp ?? "none"}, tick target: ${TICK_RATE_HZ}Hz)`
  );
});
