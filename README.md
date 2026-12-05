# Blackbox Breach

**Blackbox Breach** is a same-room, browser-based social deduction and cooperative crisis party game for **4–10 players**. Players gather around a shared **Host TV** (`/host/[code]`) displaying live reactor telemetry, audio cues, and post-round forensic logs while using their mobile phones (`/play/[code]`) as **strictly 1-button stealth controllers**.

---

## Game Concept

A failing reactor core must be stabilized across a **Best-of-5** match while hidden **Saboteurs** attempt to trigger meltdowns from inside the room without giving themselves away.

Because everyone is playing in the same physical room, the game is designed around **eyes-up tension and anti-peeking stealth**:

- **Shared Host TV (`/host/[code]`):** Owns all bright visuals, strobes, timers, reactor stability telemetry, and procedural Web Audio cues. Designed for 10-foot living-room legibility.
- **1-Button Stealth Phone Controller (`/play/[code]`):** A full-viewport (`100dvh`), ultra-dark (`#0A0B0E`) single touch pad with identical screen luminance for both **Operators** and **Saboteurs**. Phones never flash red or green—role and heat feedback stay discreet via thumb-covered glyphs, haptics, and a low-luminance perimeter ring.

### Roles & Win Conditions

| Lobby Size | Operators | Saboteurs |
| --- | --- | --- |
| 4–6 players | 3–5 | 1 |
| 7–10 players | 5–8 | 2 (know each other's names) |

- **Operators win** by winning **3 Crisis Rounds** OR ejecting **all Saboteurs**.
- **Saboteurs win** by forcing **3 Meltdowns** OR reaching parity with alive Operators (`aliveSaboteurs >= aliveOperators`).

---

## How a Match Plays

A match flows through eight server-authoritative phases:

1. **`LOBBY`** — Host TV generates a 4-letter room code and scannable QR code. Players join on their phones (`4–10` players).
2. **`ROLE_BRIEFING` (up to 15s)** — Players shield their phones and hold for `2s` to privately peek at their role (`OPERATOR` or `SABOTEUR`). Releasing snaps the screen back to pitch-black.
3. **`CRISIS_COUNTDOWN` (3s)** — Hands-off countdown before the crisis starts so nobody can pre-hold.
4. **`CRISIS_ACTIVE` (up to 45s)** — The core starts at **60% Stability** and drains passively (`-4.0%/s`).
   - **Hold (`>= 300ms`):** Operators charge the core (`+(10 / N)%/s`). Saboteurs also charge for the first `2.0s` to blend in, then silently flip into **Siphon Mode** (`-(15 / N)%/s`) with a subtle thumb-covered `▼` indicator and double haptic buzz.
   - **Heat & Overheat:** Holding builds personal heat (`+20%/s`, full in `5s`). Releasing cools down (`-25%/s`). Hitting `100%` heat forces release and locks the player out for `6s`.
   - **Glitch Surges:** Every `11–14s`, a `3.5s` surge alarm hits the Host TV. **1–2 taps** across the room cleanly clears it (`+5%`), **0 taps** misses it (`-12%`), and **3+ taps** overloads it (`-8%`).
   - **Rogue Tap (Saboteurs):** Tapping outside a Glitch Surge (`12s` cooldown) drops stability by `-4%` and spikes heat by `+25%` for every active holder—while showing the exact same muted tap ripple as an innocent tap.
   - **Round End:** Stability hitting `100%` (or staying above `0%` at `45s`) wins the round for Operators (`STABILIZED`); hitting `0%` triggers a `MELTDOWN`.
5. **`BLACKBOX_REPORT` (up to 60s)** — The server's 4-stage forensic telemetry pipeline reveals **3–4 anonymous clues** sequentially on the Host TV (`800ms` intervals) mixing sabotage anomalies (*Reverse Polarity*, *Signal Loss*, *Rogue Pulse*) with room noise and human error (*Surge Breakdown*, *Thermal Cluster*, *Ghost Operators*). Players debate in the room.
6. **`LOCKOUT_VOTE`** — A white spotlight sweeps across every alive player on the TV (`2s` per player). On their phone, players **tap** while the spotlight is on their suspect to vote, or **hold `1.5s`** to skip.
7. **`EJECTION_RESULT` (8s)** — After a 3s suspense pause, the TV reveals the ejected player and their role (or `NO CONSENSUS` on a tie/skip). Ejected players become **Backup Relays** with **1 Relay Charge per round** (tap during a surge to help clear it, or outside a surge to cool all active holders by `-20%` heat).
8. **`GAME_OVER`** — Reveals the winning faction, all Saboteurs, match awards (*Iron Thumb*, *Meltdown Magnet*, *Ghost*), and a **Play Again** reset that keeps the lobby intact.

---

## Architecture & Engineering Principles

Blackbox Breach is organized as a strict TypeScript npm workspaces monorepo:

```text
blackbox-breach/
├── packages/
│   └── shared/             # @blackbox/shared — GamePhase union, Socket.IO event contracts, balance constants
├── apps/
│   ├── server/             # @blackbox/server — Pure TS RoomEngine + telemetry + Socket.IO transport wrapper
│   └── web/                # @blackbox/web    — Next.js App Router (Host TV + 1-button mobile controller)
├── .agents/rules/          # Detailed subsystem specs (game-math, telemetry, ui-stealth)
├── docs/ROADMAP.md         # Milestone tracker
└── GEMINI.md               # Core architecture rules & constraints
```

### Core Constraints
- **Server Authority:** The Node.js server owns all timers, the 10 Hz (`100ms`) Crisis tick loop, stability/heat physics, surge scheduling, voting, and win detection. Clients emit intent events (`PLAYER_TAP`, `HOLD_START`, `HOLD_END`, `CAST_VOTE`, `SKIP_VOTE`).
- **Zero Role Leaks:** Public room broadcasts (`PUBLIC_STATE`) never include player roles, `siphoningHolders`, or per-player live hold status. Roles are delivered strictly per socket via `PRIVATE_ROLE`.
- **Decoupled `RoomEngine`:** All match state transitions, 10 Hz physics, and Blackbox telemetry live in pure TypeScript under `apps/server/src/engine/` with **zero Socket.IO imports**, keeping `apps/server/src/index.ts` as a thin transport layer.
- **Reconnection Persistence:** Phones store a `playerToken` in `localStorage`. Refreshing or dropping connection automatically rebinds the player's slot and re-hydrates their `PRIVATE_ROLE` and current phase.
- **Procedural Host Audio & Wake Lock:** Zero external audio assets—Host TV sound effects (reactor hum, surge alarm, report blips, vote ticks) are synthesized via the Web Audio API. Both Host TV and phones request Screen Wake Lock when supported.

---

## Tech Stack

- **Monorepo:** npm workspaces, TypeScript (`strict: true`)
- **Frontend (`apps/web`):** Next.js 15 (App Router), React 19, Tailwind CSS v4, `socket.io-client`, `qrcode.react`
- **Backend (`apps/server`):** Node.js, TypeScript (`tsx`), Socket.IO v4 (in-memory room state; no database required)
- **Browser APIs:** Pointer Events (single-finger lock + `pointercancel` safety), Web Audio API, Vibration API, Screen Wake Lock API

---

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env.local` (at the repository root and/or `apps/web/.env.local`):

```bash
cp .env.example .env.local
```

| Variable | Scope | Description |
| --- | --- | --- |
| `PORT` | `apps/server` | HTTP/Socket.IO server port (default `4000`) |
| `ENABLE_DEV_BOTS` | `apps/server` | Set to `true` to enable the dev-only bot simulator |
| `NEXT_PUBLIC_SOCKET_URL` | `apps/web` | Production Socket.IO server URL (in local dev, phones auto-resolve `http://<host-lan-ip>:4000`) |
| `NEXT_PUBLIC_ENABLE_DEV_BOTS` | `apps/web` | Set to `true` to show the **"Spawn 8 Bots"** button in the Host Lobby (keep unset/`false` in production) |

### 3. Run Locally

```bash
npm run dev
```

This starts both services concurrently:
- **Web app (`apps/web`):** `http://localhost:3000` (binds `0.0.0.0` for LAN access)
- **Game server (`apps/server`):** `http://localhost:4000` (binds `0.0.0.0`)

Open `http://localhost:3000/host` on a laptop or TV to create a room, then either scan the QR code from phones on the same Wi-Fi network or click **Spawn 8 Bots** (when dev bots are enabled) to test a full match solo.

### 4. Typecheck & Build

```bash
npm run typecheck
npm run build
```

---

## Development Status & Docs

Core gameplay, stealth mobile controller, Blackbox telemetry, spotlight voting, Host TV Web Audio, and living-room visuals (**Phases 0–6**) are implemented. **Phase 7** (production deployment) is tracked in the roadmap.
