import { randomInt, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Server } from "socket.io";
import {
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  TICK_RATE_HZ,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from "@blackbox/shared";
import { BotSimulator } from "./engine/BotSimulator.js";
import { RoomEngine } from "./engine/RoomEngine.js";

function loadLocalEnvFiles(): void {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const serverRoot = path.resolve(currentDir, "..");
  const repoRoot = path.resolve(currentDir, "../../..");
  const candidates = [
    path.join(serverRoot, ".env.local"),
    path.join(repoRoot, ".env.local"),
    path.join(serverRoot, ".env"),
    path.join(repoRoot, ".env"),
  ];

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIndex = trimmed.indexOf("=");
      if (eqIndex <= 0) continue;
      const key = trimmed.slice(0, eqIndex).trim();
      let value = trimmed.slice(eqIndex + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = value;
      }
    }
  }
}

loadLocalEnvFiles();

const PORT = Number(process.env.PORT ?? 4000);
const HOST = "0.0.0.0";
const IDLE_ROOM_TTL_MS = 2 * 60 * 60 * 1000;
const IDLE_CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

function isDevBotsEnabled(): boolean {
  return process.env.ENABLE_DEV_BOTS === "true";
}

interface RoomInstance {
  engine: RoomEngine;
  botSimulator: BotSimulator;
}

interface SocketSession {
  roomCode: string;
  playerId?: string;
  isHost?: boolean;
}

const rooms = new Map<string, RoomInstance>();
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
        devBotsEnabled: isDevBotsEnabled(),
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
      const room = rooms.get(previous.roomCode);
      if (room && room.engine.setPlayerConnected(previous.playerId, false)) {
        io.to(previous.roomCode).emit(
          "PUBLIC_STATE",
          room.engine.getPublicState()
        );
      }
    }
  }
}

function getHostRoomForSocket(
  socketId: string,
  requestedRoomCode?: string
): { room: RoomInstance; roomCode: string } | { error: { code: "NOT_HOST" | "ROOM_NOT_FOUND"; message: string } } {
  const session = socketSessions.get(socketId);
  const roomCode = requestedRoomCode
    ? normalizeRoomCode(requestedRoomCode)
    : session?.roomCode;

  if (!roomCode) {
    return {
      error: {
        code: "NOT_HOST",
        message: "Only the room host can perform this action.",
      },
    };
  }

  const room = rooms.get(roomCode);
  if (!room) {
    return {
      error: {
        code: "ROOM_NOT_FOUND",
        message: `Room "${roomCode}" was not found.`,
      },
    };
  }

  if (!session || !session.isHost || session.roomCode !== roomCode) {
    return {
      error: {
        code: "NOT_HOST",
        message: "Only the room host can perform this action.",
      },
    };
  }

  return { room, roomCode };
}

function getPlayerSessionForSocket(
  socketId: string
): { room: RoomInstance; playerId: string } | null {
  const session = socketSessions.get(socketId);
  if (!session || !session.playerId) {
    return null;
  }

  const room = rooms.get(session.roomCode);
  if (!room) {
    return null;
  }

  return { room, playerId: session.playerId };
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
    let botSimulatorRef: BotSimulator | null = null;

    const engine = new RoomEngine(roomCode, hostToken, {
      onPublicState: (state) => {
        io.to(roomCode).emit("PUBLIC_STATE", state);
        botSimulatorRef?.onPublicState(state);
      },
      onPrivateRole: (playerId, payload) => {
        // Strictly private per-socket delivery — NEVER broadcast to room or Host TV.
        const targetSocketId = activePlayerSockets.get(
          playerSocketKey(roomCode, playerId)
        );
        if (targetSocketId) {
          io.to(targetSocketId).emit("PRIVATE_ROLE", payload);
        }
      },
      onPersonalState: (playerId, payload) => {
        // Strictly private per-socket delivery — NEVER broadcast to room or Host TV.
        const targetSocketId = activePlayerSockets.get(
          playerSocketKey(roomCode, playerId)
        );
        if (targetSocketId) {
          io.to(targetSocketId).emit("PERSONAL_STATE", payload);
        }
      },
    });

    const botSimulator = new BotSimulator(engine);
    botSimulatorRef = botSimulator;
    rooms.set(roomCode, { engine, botSimulator });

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
    const room = rooms.get(roomCode);

    if (!room) {
      socket.emit("ROOM_ERROR", {
        code: "ROOM_NOT_FOUND",
        message: `Room "${roomCode}" was not found.`,
      });
      return;
    }

    const { engine } = room;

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

    // Host TV receives PUBLIC_STATE only — NEVER PRIVATE_ROLE or PERSONAL_STATE.
    socket.emit("PUBLIC_STATE", engine.getPublicState());
    socket.emit("TAP_TEST_COUNT", engine.getTapTestState());
  });

  socket.on("JOIN_ROOM", ({ roomCode: rawCode, name, playerToken }) => {
    const roomCode = normalizeRoomCode(rawCode);
    const room = rooms.get(roomCode);

    if (!room) {
      socket.emit("ROOM_ERROR", {
        code: "ROOM_NOT_FOUND",
        message: `Room "${roomCode}" was not found. Check the 4-letter code.`,
      });
      return;
    }

    const { engine } = room;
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

    // Re-send private role & personal state exclusively to the reconnecting socket
    const privateRole = engine.getPrivateRole(result.player.id);
    if (privateRole) {
      socket.emit("PRIVATE_ROLE", privateRole);
    }
    const personalState = engine.getPersonalState(result.player.id);
    if (personalState) {
      socket.emit("PERSONAL_STATE", personalState);
    }

    io.to(roomCode).emit("PUBLIC_STATE", engine.getPublicState());
  });

  socket.on("LOBBY_TAP_TEST", ({ roomCode: rawCode }) => {
    const roomCode = normalizeRoomCode(rawCode);
    const session = socketSessions.get(socket.id);

    if (!session || !session.playerId || session.roomCode !== roomCode) {
      return;
    }

    const room = rooms.get(roomCode);
    if (!room) {
      return;
    }

    const tapResult = room.engine.incrementTapTest(session.playerId);
    if (!tapResult) {
      return;
    }

    io.to(roomCode).emit("TAP_TEST_COUNT", tapResult);
  });

  // --- Phase 3 Host Controls ---

  socket.on("START_GAME", (payload) => {
    const lookup = getHostRoomForSocket(socket.id, payload?.roomCode);
    if ("error" in lookup) {
      socket.emit("ROOM_ERROR", lookup.error);
      return;
    }

    const result = lookup.room.engine.startGame();
    if (!result.ok) {
      socket.emit("ROOM_ERROR", result.error);
      return;
    }

    console.log(`[room:${lookup.roomCode}] match started`);
  });

  socket.on("SPAWN_DEV_BOTS", (payload) => {
    if (!isDevBotsEnabled()) {
      socket.emit("ROOM_ERROR", {
        code: "DEV_BOTS_DISABLED",
        message: "Dev bot simulator is disabled on this server.",
      });
      return;
    }

    const lookup = getHostRoomForSocket(socket.id, payload?.roomCode);
    if ("error" in lookup) {
      socket.emit("ROOM_ERROR", lookup.error);
      return;
    }

    const result = lookup.room.botSimulator.spawnBots(payload?.count);
    if (!result.ok) {
      socket.emit("ROOM_ERROR", result.error);
      return;
    }

    console.log(
      `[room:${lookup.roomCode}] spawned ${result.addedCount} dev bot(s) (total: ${result.totalPlayers})`
    );
  });

  socket.on("CLEAR_DEV_BOTS", (payload) => {
    if (!isDevBotsEnabled()) {
      socket.emit("ROOM_ERROR", {
        code: "DEV_BOTS_DISABLED",
        message: "Dev bot simulator is disabled on this server.",
      });
      return;
    }

    const lookup = getHostRoomForSocket(socket.id, payload?.roomCode);
    if ("error" in lookup) {
      socket.emit("ROOM_ERROR", lookup.error);
      return;
    }

    const result = lookup.room.botSimulator.clearBots();
    if (!result.ok) {
      socket.emit("ROOM_ERROR", result.error);
      return;
    }

    console.log(
      `[room:${lookup.roomCode}] cleared ${result.removedCount} dev bot(s)`
    );
  });

  socket.on("RESET_TO_LOBBY", (payload) => {
    const lookup = getHostRoomForSocket(socket.id, payload?.roomCode);
    if ("error" in lookup) {
      socket.emit("ROOM_ERROR", lookup.error);
      return;
    }

    const result = lookup.room.engine.resetToLobby();
    if (!result.ok) {
      socket.emit("ROOM_ERROR", result.error);
      return;
    }

    console.log(`[room:${lookup.roomCode}] reset to LOBBY`);
  });

  // --- Phase 5 Host Controls ---

  socket.on("START_VOTE_EARLY", (payload) => {
    const lookup = getHostRoomForSocket(socket.id, payload?.roomCode);
    if ("error" in lookup) {
      socket.emit("ROOM_ERROR", lookup.error);
      return;
    }

    const result = lookup.room.engine.startVoteEarly();
    if (!result.ok) {
      socket.emit("ROOM_ERROR", result.error);
      return;
    }

    console.log(`[room:${lookup.roomCode}] host advanced from BLACKBOX_REPORT`);
  });

  socket.on("PLAY_AGAIN", (payload) => {
    const lookup = getHostRoomForSocket(socket.id, payload?.roomCode);
    if ("error" in lookup) {
      socket.emit("ROOM_ERROR", lookup.error);
      return;
    }

    const result = lookup.room.engine.playAgain();
    if (!result.ok) {
      socket.emit("ROOM_ERROR", result.error);
      return;
    }

    console.log(`[room:${lookup.roomCode}] play again -> LOBBY`);
  });

  // --- Phase 3 & Phase 5 Player Intents ---

  socket.on("ROLE_PEEK_CONFIRMED", () => {
    const playerSession = getPlayerSessionForSocket(socket.id);
    if (!playerSession) return;
    playerSession.room.engine.confirmRolePeek(playerSession.playerId);
  });

  socket.on("HOLD_START", () => {
    const playerSession = getPlayerSessionForSocket(socket.id);
    if (!playerSession) return;
    playerSession.room.engine.handleHoldStart(playerSession.playerId);
  });

  socket.on("HOLD_END", () => {
    const playerSession = getPlayerSessionForSocket(socket.id);
    if (!playerSession) return;
    playerSession.room.engine.handleHoldEnd(playerSession.playerId);
  });

  socket.on("PLAYER_TAP", () => {
    const playerSession = getPlayerSessionForSocket(socket.id);
    if (!playerSession) return;
    playerSession.room.engine.handlePlayerTap(playerSession.playerId);
  });

  socket.on("CAST_VOTE", (payload) => {
    const playerSession = getPlayerSessionForSocket(socket.id);
    if (!playerSession) return;
    if (
      payload?.roomCode &&
      normalizeRoomCode(payload.roomCode) !== playerSession.room.engine.roomCode
    ) {
      return;
    }
    if (!payload?.targetPlayerId) return;
    playerSession.room.engine.handleCastVote(
      playerSession.playerId,
      payload.targetPlayerId
    );
  });

  socket.on("SKIP_VOTE", (payload) => {
    const playerSession = getPlayerSessionForSocket(socket.id);
    if (!playerSession) return;
    if (
      payload?.roomCode &&
      normalizeRoomCode(payload.roomCode) !== playerSession.room.engine.roomCode
    ) {
      return;
    }
    playerSession.room.engine.handleSkipVote(playerSession.playerId);
  });

  socket.on("disconnect", (reason) => {
    console.log(`[socket] disconnected: ${socket.id} (${reason})`);
    detachSocketFromPreviousRoom(socket.id);
  });
});

// Clean up empty rooms only after extended inactivity.
const cleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [roomCode, room] of rooms.entries()) {
    const activeSocketsInRoom =
      io.sockets.adapter.rooms.get(roomCode)?.size ?? 0;
    if (
      activeSocketsInRoom === 0 &&
      now - room.engine.getLastActivityAt() > IDLE_ROOM_TTL_MS
    ) {
      room.botSimulator.destroy();
      room.engine.destroy();
      rooms.delete(roomCode);
      console.log(`[room] cleaned up idle room ${roomCode}`);
    }
  }
}, IDLE_CLEANUP_INTERVAL_MS);
cleanupInterval.unref();

httpServer.listen(PORT, HOST, () => {
  const lanIp = detectLanIp();
  console.log(
    `[server] Blackbox Breach server listening on http://${HOST}:${PORT} (LAN IP: ${lanIp ?? "none"}, tick target: ${TICK_RATE_HZ}Hz, devBots: ${isDevBotsEnabled()})`
  );
});
