---
trigger: model_decision
description: "Load when building or styling the Host TV views (/host/[code]), the mobile 1-button stealth controller (/play/[code]), Pointer Event touch handling, haptics, Wake Lock, or Web Audio cues."
---

# UI State Machine, Stealth Controller & Audio Spec

## Shared `GamePhase` Union (`packages/shared`)
```ts
export type GamePhase =
  | { phase: "LOBBY"; roomCode: string; players: LobbyPlayer[] }
  | { phase: "ROLE_BRIEFING"; endsAt: number; confirmedIds: string[] }
  | { phase: "CRISIS_COUNTDOWN"; round: number; endsAt: number }
  | {
      phase: "CRISIS_ACTIVE";
      round: number;
      endsAt: number;
      stability: number;           // 0..100
      activeChannelCount: number;  // Aggregate count only — never player IDs
      stabilityTrend: "UP" | "DOWN" | "FLAT";
      activeSurge: { id: number; index: number; endsAt: number } | null;
    }
  | {
      phase: "BLACKBOX_REPORT";
      round: number;
      roundOutcome: "STABILIZED" | "MELTDOWN";
      endedAtSec: number;
      clues: string[];
      endsAt: number;
    }
  | {
      phase: "LOCKOUT_VOTE";
      spotlightOrder: string[];
      currentIndex: number;
      votesLockedCount: number;
      totalEligibleVoters: number;
      endsAt: number;
    }
  | {
      phase: "EJECTION_RESULT";
      ejectedPlayerId: string | null;
      ejectedRole: "OPERATOR" | "SABOTEUR" | null;
      scores: { operators: number; saboteurs: number };
      endsAt: number;
    }
  | {
      phase: "GAME_OVER";
      winner: "OPERATORS" | "SABOTEURS";
      roles: Record<string, "OPERATOR" | "SABOTEUR">;
      awards: { title: string; playerName: string; stat: string }[];
    };
```

## Host TV Screens (`/host/[code]`) — 10-Foot Legibility
All high-contrast colors, strobes, and audio belong exclusively on the Host TV:
- **`LOBBY`:** Giant 4-letter Room Code + scannable QR code (`qrcode.react`) pointing to `/play/[code]`; 10-slot player grid; Saboteur count indicator; "Start Game" button (and env-gated dev "Spawn 8 Bots" button).
- **`ROLE_BRIEFING`:** `"SHIELD YOUR SCREEN. HOLD 2s TO AUTHENTICATE."` + `X / N READY` progress bar.
- **`CRISIS_COUNTDOWN`:** Round & score header, giant `3 — 2 — 1` countdown, `"HANDS OFF BUTTONS"`.
- **`CRISIS_ACTIVE`:** Top bar (45s timer + Best-of-5 score pips); giant horizontal Stability Gauge (`0–100%`) + reactor pulse; `"X CHANNELS ACTIVE"` badge with `▲`/`▼` trend; full-width amber strobe Glitch Surge banner with 3.5s shrinking bar; bottom Alive vs. Locked-Out strip (no live per-player hold indicators).
- **`BLACKBOX_REPORT`:** Outcome banner (`STABILIZED` / `MELTDOWN AT 0:XX`), staggered 0.8s terminal clue printout, 60s debate timer, Host "Start Vote Now" button.
- **`LOCKOUT_VOTE`:** Alive player cards in 2×5 grid with bright white spotlight jumping every `2000ms` + `"VOTES LOCKED: X / Y"` counter.
- **`EJECTION_RESULT`:** 3s suspense pause, then reveal ejected player + role (or `"NO CONSENSUS"` on tie/skip).
- **`GAME_OVER`:** Winning faction banner, full Saboteur reveal, 3 telemetry superlatives (*Iron Thumb*, *Meltdown Magnet*, *Ghost*), and "Play Again" button.

## Mobile 1-Button Stealth Controller (`/play/[code]`)
- **Full-Viewport Lock:** Root container MUST be `h-[100dvh] w-screen overflow-hidden` with `touch-action: none`, `user-select: none`, `-webkit-user-select: none`, `-webkit-touch-callout: none`, and `onContextMenu={(e) => e.preventDefault()}`.
- **Anti-Peeking Identical Luminance:** Background `#0A0B0E`, border/glyphs muted `#2A2F3A` for BOTH Operators and Saboteurs during `CRISIS_ACTIVE`. NEVER flash red or green on phones.
- **Role Reveal (`ROLE_BRIEFING` + debate re-check strip):** Pitch-black until held for `2000ms`; displays muted text directly under thumb (`OPERATOR` or `SABOTEUR` + ally name) and snaps back to pitch-black the millisecond the thumb lifts.
- **Saboteur Siphon Feedback (`> 2.0s` hold):** No color change — only a tiny thumb-covered `▼` glyph + double haptic buzz (`[25, 40, 25]`).
- **Decoy Tap Feedback:** Rogue Tap plays the exact same muted `120ms` ripple as an innocent tap.
- **Eyes-Up Heat Feedback:** Android haptics at hold start (`15ms`), `50%` heat (soft `15ms` tick), `85%` heat (`[20, 30, 20]`), and `100%` overheat (`150ms` rumble), paired with a thin low-luminance perimeter border ring for iOS Safari.
- **Backup Relay (Ejected):** Dark pad reading `"1 RELAY CHARGE LEFT — TAP TO CLEAR SURGE OR COOL ROOM"` (dims to `"RELAY SPENT"` after 1 tap).
- **Voting (`LOCKOUT_VOTE`):** Displays currently spotlighted player name in muted type; **Tap (`< 300ms`)** votes for that player; **Hold (`1.5s`)** locks `"SKIP VOTE"`.

## Mobile Touch Sub-State Machine (`CRISIS_ACTIVE`)
Track `activePointerId` to ignore multi-touch palm/second-finger inputs. Treat `pointercancel` identically to `pointerup` so holds never stick.
1. `IDLE` → on `pointerdown`: save `activePointerId`, start `300ms` timer → `PENDING_PRESS`.
2. `PENDING_PRESS` → on `pointerup`/`pointercancel` before `300ms`: cancel timer, emit `PLAYER_TAP`, play `120ms` ripple → `IDLE`. If `300ms` fires while still down: emit `HOLD_START` → `HOLDING_NORMAL`.
3. `HOLDING_NORMAL` → if `role === "SABOTEUR"` and elapsed hold hits `2000ms`: buzz `[25, 40, 25]`, show `▼` → `HOLDING_SIPHON`. On `pointerup`/`pointercancel`: emit `HOLD_END` → `IDLE`.
4. `OVERHEATED` → server-authoritative push (`lockedUntil`); immediately releases hold, vibrates `150ms`, displays dim diagonal stripes + countdown until lockout clears → `IDLE`.

## Browser APIs
- **Screen Wake Lock:** Request `navigator.wakeLock.request("screen")` on Host TV and phones upon entering `ROLE_BRIEFING` (and re-acquire on `visibilitychange`), wrapped in feature detection so unsupported browsers degrade gracefully.
- **Web Audio API (Host TV only):** Initialize `AudioContext` on Host's first click ("Create Room" or "Start Game"). Synthesize procedural reactor hum (pitch/filter mapped to `stability`), Glitch Surge screech, vote spotlight ticks, and 0.8s Blackbox report blips — zero external MP3 assets required.
