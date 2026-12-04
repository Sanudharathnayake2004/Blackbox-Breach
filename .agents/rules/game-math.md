---
trigger: model_decision
description: "Load when implementing or modifying Crisis stability math, heat lockout, Saboteur siphon timing, Glitch Surges, Backup Relays, match phases, or win conditions."
---

# Game Math, Timing & Match Rules

## Match Structure & Win Conditions
- **Player Count:** 4–10 players (`1` Saboteur for 4–6 players; `2` Saboteurs for 7–10 players).
- **Match Format:** Best-of-5 Crisis rounds (First to **3 Round Wins**).
- **Operators Win Match:** Win **3 Crisis Rounds** OR eject all Saboteurs.
- **Saboteurs Win Match:** Force **3 Meltdowns** OR reach parity with alive Operators (`aliveSaboteurs >= aliveOperators`).
- **Round Outcomes:**
  - `STABILIZED`: Stability reaches `100%` (instant win) OR remains above `0%` when the 45s timer expires.
  - `MELTDOWN`: Stability drops to `0%` (instant round end).

## Phase Durations
| Phase | Duration | Exit Trigger |
|---|---|---|
| `LOBBY` | Unlimited | Host starts match (4–10 players) |
| `ROLE_BRIEFING` | `15s` max | All players complete 2s hold-to-peek OR timer expires |
| `CRISIS_COUNTDOWN` | `3s` | Timer expires (ignores all touches so nobody pre-holds) |
| `CRISIS_ACTIVE` | `45s` max | Stability hits `100%` or `0%`, OR timer expires |
| `BLACKBOX_REPORT` | `60s` max | Timer expires OR Host skips to vote |
| `LOCKOUT_VOTE` | `2s × alivePlayers + 3s` | Spotlight sweeps every alive player (`2000ms` each) + tally pause |
| `EJECTION_RESULT` | `8s` | Timer expires (transitions to `CRISIS_COUNTDOWN` or `GAME_OVER`) |
| `GAME_OVER` | Unlimited | Host clicks "Play Again" (returns to `LOBBY` preserving players) |

## Stability & Heat Math (10 Hz Tick Loop — `dt = 0.1s`)
Let `N` = number of **active (non-ejected) players** at the start of the round. Clamp Stability to `[0, 100]` and Heat to `[0, 100]`.

- **Starting Stability:** `60%`
- **Passive Drain:** `-4.0% / sec` (`-0.4%` per tick)
- **Operator Hold:** `+(10 / N)% / sec`
- **Saboteur Short Hold (`holdDuration <= 2.0s`):** `+(10 / N)% / sec` (blends in identically to an Operator)
- **Saboteur Deep Hold (`holdDuration > 2.0s`):** `-(15 / N)% / sec` (Siphon Mode; 1.5x inverted output)
- **Personal Heat Gain (while holding):** `+20% / sec` (reaches `100%` after `5.0s` continuous hold)
- **Personal Heat Cooldown (when released & not locked out):** `-25% / sec` (`100%` to `0%` in `4.0s`)
- **Overheat Lockout:** Reaching `100%` Heat immediately forces hold release, resets `holdDuration = 0`, logs an `OVERHEAT` event, and locks the player's button for `6.0s` (Heat resets to `0%` when lockout expires).

## Tap vs. Hold & Glitch Surges
- **Input Classification:** `< 300ms` = `TAP`; `>= 300ms` = `HOLD`.
- **Surge Schedule:** Spawn a Glitch Surge every `11–14s` (randomized interval; yields ~3 Surges per 45s round).
- **Surge Reaction Window:** `3.5s` per surge. Each player can tap at most once per surge.
- **Surge Resolution (when 3.5s window closes):**
  - `0` taps (Missed): `-12% Stability`
  - `1–2` taps (Clean Clear): `+5% Stability`
  - `3+` taps (Overload): `-8% Stability`
- **Saboteur Rogue Tap (tapping while NO Glitch Surge is active):**
  - Cooldown: `12.0s` per Saboteur.
  - Effect: Immediately applies `-4% Stability` AND adds `+25% Heat` to every active player currently holding (can trigger instant overheats).
  - Logs a `ROGUE_TAP` event for telemetry. Innocent Operator taps outside a surge have no effect.

## Eliminated Players (Backup Relays)
- Ejected players cannot vote and do not count toward `N`.
- Each ejected player receives **1 Relay Charge per Crisis Round**:
  - Tapping during an active Glitch Surge counts as a valid tap toward that surge's `1–2` tap window.
  - Tapping when no surge is active cools all active players by `-20% Heat`.
