# Blackbox Breach — Project Rules & Architecture

## Overview
*Blackbox Breach* is a same-room, browser-based social deduction and cooperative crisis party game for 4–10 players. One shared **Host TV** (`/host/[code]`) displays public telemetry and audio; each player uses a mobile phone (`/play/[code]`) as a **strictly 1-button stealth controller** (tap vs. hold).

## Tech Stack
- **Monorepo:** npm workspaces (`packages/shared`, `apps/web`, `apps/server`)
- **Frontend (`apps/web`):** Next.js (App Router), React, TypeScript, Tailwind CSS, `socket.io-client`, `qrcode.react`
- **Backend (`apps/server`):** Node.js, TypeScript, `socket.io` (stateful in-memory rooms; no database for MVP)
- **Shared (`packages/shared`):** Single source of truth for `GamePhase` types, Socket.IO event payloads, and balance constants
- **Browser APIs:** Pointer Events, Web Audio API (Host TV only), Vibration API, Screen Wake Lock API

## Folder Map
```text
blackbox-breach/
├── GEMINI.md                     # Always-on rules (this file)
├── .agents/rules/                # Subsystem specs loaded on demand
│   ├── game-math.md              # Stability, heat, surges, win conditions
│   ├── telemetry.md              # 4-stage Blackbox Report clue pipeline
│   └── ui-stealth.md             # TV/Phone screens, touch FSM, anti-peeking
├── docs/ROADMAP.md               # Milestone tracker
├── packages/shared/              # Shared types, events, constants
└── apps/
    ├── web/                      # Next.js Host TV + Mobile Controller
    └── server/                   # Decoupled RoomEngine + Socket.IO server
```

## Non-Negotiable Architecture Constraints
1. **Server Authority:** The server owns all timers, the 10 Hz Crisis tick loop, heat, stability, surges, voting, and win conditions. Clients are thin views that emit input intents (`PLAYER_TAP`, `HOLD_START`, `HOLD_END`, `CAST_VOTE`, `SKIP_VOTE`).
2. **Zero Role Leaks:** The `PUBLIC_STATE` payload broadcast to the Host TV and room MUST NEVER contain `role`, `siphoningHolders`, or per-player live hold status. Deliver each player's role (and fellow Saboteur name in 7–10 player lobbies) exclusively via a private per-socket event (`PRIVATE_ROLE`).
3. **Decoupled `RoomEngine`:** Implement all match state transitions, 10 Hz physics/math, and Blackbox telemetry inside a pure TypeScript `RoomEngine` class in `apps/server` with **zero Socket.IO imports**. The Socket.IO server must only act as a thin transport wrapper so the transport can be swapped later.
4. **Reconnection Persistence:** Generate and store a `playerToken` in the phone's `localStorage`. On reconnect or page refresh, bind the new socket to the existing player slot and re-send their `PRIVATE_ROLE` and current phase state.
5. **Dev Bot Simulator Guard:** Gate the "Spawn 8 Bots" lobby button behind `NEXT_PUBLIC_ENABLE_DEV_BOTS=true` (and server `ENABLE_DEV_BOTS=true`) so it is automatically disabled in production.

## Coding & Verification Standards
- Use strict TypeScript (`strict: true`); never use `any` for socket events or game state.
- Keep all balance numbers centralized in `packages/shared/src/constants.ts`.
- Before declaring any task complete, run `npm run typecheck` (`tsc --noEmit` across all workspaces) and verify both `apps/web` and `apps/server` compile cleanly.
- Work on one phase or sub-task at a time; never refactor unrelated completed phases unless explicitly requested.
