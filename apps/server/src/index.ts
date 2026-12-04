import http from "node:http";
import { Server } from "socket.io";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from "@blackbox/shared";
import { TICK_RATE_HZ } from "@blackbox/shared";

const PORT = Number(process.env.PORT ?? 4000);
const HOST = "0.0.0.0";

const httpServer = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(JSON.stringify({ ok: true }));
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

io.on("connection", (socket) => {
  console.log(`[socket] connected: ${socket.id}`);

  socket.on("PING_TEST", ({ sentAt }) => {
    socket.emit("PONG_TEST", {
      sentAt,
      serverTime: Date.now(),
    });
  });

  socket.on("disconnect", (reason) => {
    console.log(`[socket] disconnected: ${socket.id} (${reason})`);
  });
});

httpServer.listen(PORT, HOST, () => {
  console.log(
    `[server] Blackbox Breach server listening on http://${HOST}:${PORT} (tick target: ${TICK_RATE_HZ}Hz)`
  );
});
