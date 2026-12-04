# Blackbox Breach — Development Roadmap

Rule: Complete one phase per focused chat, pass its verification gate, and `git commit` before starting the next phase.

## Phase 0: Workspace Setup & Context
- [x] Initialize Git repository and workspace folders
- [x] Add `GEMINI.md`, `.agents/rules/{game-math,telemetry,ui-stealth}.md`, and `docs/ROADMAP.md`
- **Verify:** Ask Antigravity to summarize the non-negotiable constraints from `GEMINI.md` and confirm it cites zero role leaks and the decoupled `RoomEngine`.

## Phase 1: Monorepo Skeleton & Shared Types
- [x] Scaffold npm workspaces: `packages/shared`, `apps/web` (Next.js + Tailwind), `apps/server` (Node.js + TS + Socket.IO)
- [x] Define `GamePhase` union, Socket.IO client/server event maps, and balance constants in `packages/shared`
- **Verify:** Both servers start via root `npm run dev`, `/host` and `/play` render placeholders, and `npm run typecheck` passes with zero errors.

## Phase 2: Lobby, QR Join & Reconnection Pipe
- [ ] Host TV generates 4-letter room code + QR code (`qrcode.react`) and live player list
- [ ] Mobile `/play/[code]` joins with name and persists `playerToken` in `localStorage`
- [ ] Temporary "Tap Test" button increments a live counter on Host TV
- **Verify:** Join from a real phone over local Wi-Fi via QR code, test live tap sync, refresh phone browser, and confirm automatic slot reconnection.

## Phase 3: Decoupled `RoomEngine` & Dev Bot Simulator
- [ ] Implement pure TS `RoomEngine` (no Socket.IO imports) for `ROLE_BRIEFING`, `CRISIS_COUNTDOWN`, and 10 Hz `CRISIS_ACTIVE` loop
- [ ] Wire private `PRIVATE_ROLE` delivery, auto-scaling stability, 2s siphon flip, heat/6s lockout, Glitch Surges, and Rogue Taps
- [ ] Add env-gated dev-only "Spawn 8 Bots" button in Lobby
- **Verify:** Run a crisis round with 8 bots and inspect Host TV WebSocket frames in DevTools to confirm `role` never appears in public broadcasts.

## Phase 4: Mobile 1-Button Stealth Controller
- [ ] Build `100dvh` `#0A0B0E` controller with Pointer Events (`pointerdown`/`pointerup`/`pointercancel`), single-finger lock, and 300ms tap/hold split
- [ ] Implement 2s hold-to-peek role reveal, Saboteur `▼` siphon feedback, Android haptics + iOS edge heat ring, and Screen Wake Lock
- **Verify:** Test on a real phone over a local HTTPS tunnel; confirm long-press never selects text/opens menus and interrupted touches never leave holds stuck.

## Phase 5: Blackbox Report, Spotlight Vote & Full Match Loop
- [ ] Implement 4-stage `generateBlackboxReport` pipeline and staggered 0.8s TV clue reveal
- [ ] Build `LOCKOUT_VOTE` (2s sweeping spotlight, Tap = vote, Hold = skip), `EJECTION_RESULT`, Backup Relays (1 tap/round), and `GAME_OVER` + "Play Again" reset
- **Verify:** Complete a full Best-of-5 match against bots from `LOBBY` through `GAME_OVER` and verify clean state reset on "Play Again".

## Phase 6: Host TV Audio, Visuals & Living-Room Playtest
- [ ] Add Host TV procedural Web Audio synth (stability hum, surge alert, report blips, vote ticks)
- [ ] Polish 10-foot TV legibility and run a live 4–10 player room playtest to tune constants in `packages/shared`
- **Verify:** Confirm TV readability from 10 feet away and verify phones do not reveal roles via screen glow in a dim room.

## Phase 7: Production Deployment
- [ ] Deploy `apps/server` to Railway or Render with CORS locked to frontend origin
- [ ] Deploy `apps/web` to Vercel with `NEXT_PUBLIC_SOCKET_URL` and dev bots disabled
- **Verify:** Run a full round with Host TV on laptop and 2+ phones on cellular data, including a mid-round refresh reconnect test.
