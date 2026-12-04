---
trigger: model_decision
description: "Load when implementing or modifying the Blackbox Report telemetry capture, clue detectors, filtering/quotas, or TV clue rendering."
---

# Blackbox Report Telemetry Pipeline

Runs server-side immediately when `CRISIS_ACTIVE` ends to produce **3–4 anonymous clues** (3 if round lasted under `20s`, 4 if `20s` or longer). Never include player names or IDs in any clue.

## Stage 1: Capture (During `CRISIS_ACTIVE`)
1. **10 Hz `TickSample` (max 450 samples):**
   - `t` (elapsed seconds, `0.0` to `45.0`)
   - `activeHolders` (total active players holding)
   - `siphoningHolders` (Saboteurs past the `2.0s` hold flip)
   - `expectedGrossRate` (`activeHolders * (10 / N)`)
   - `actualGrossRate` (`((activeHolders - siphoningHolders) * 10 - siphoningHolders * 15) / N`)
2. **`DiscreteEvent` log:** `ROGUE_TAP`, `OVERHEAT`, and `SURGE_RESULT` (`surgeIndex`, `tapCount`, `outcome: "MISSED" | "CLEAN" | "OVERLOAD"`).
3. **`PlayerRoundSummary` (active players only):** `totalHoldSec`, `overheats`.

## Stage 2: Extract (`ClueCandidate` Detectors)
Every candidate receives `{ id, tier: 1 | 2 | 3, score, tStart?, tEnd?, text }`. Format timestamps as `[0:SS]` or `[0:SS–0:SS]`.

### Tier 1 — Anomaly Clues (Sabotage Evidence)
- **Reverse Polarity (score `95 + min(duration, 5)`):** Contiguous window `>= 2.0s` where `activeHolders >= 2`, `siphoningHolders > 0`, and `sumActual < 0`.
  - Text: `[0:29–0:32] 3 channels open — core actively drained instead of charging.`
- **Signal Loss (score `80 + (80 - efficiency) * 0.25`):** Contiguous window `>= 2.0s` where `activeHolders >= 2`, `siphoningHolders > 0`, `sumActual >= 0`, and `efficiency = round((sumActual / sumExpected) * 100) < 80`.
  - Text: `[0:16–0:20] 5 channels active, but power output dropped to 50% efficiency.`
- **Rogue Pulse (score `90`):** Emitted for each `ROGUE_TAP` event.
  - Text: `[0:24] Unauthorized tap spiked room heat (+25%) during a calm window.`

### Tier 2 — Behavior Clues (Human Error & Room Noise)
- **Surge Breakdown (score `75` Overload / `70` Missed):** Any `SURGE_RESULT` with `outcome !== "CLEAN"`.
  - Text: `[0:34] Surge #3 overloaded by 4 taps (-8% Stability).` / `[0:14] Surge #1 went unanswered (-12% Stability).`
- **Thermal Cluster (score `68 + count * 3`):** `2+` `OVERHEAT` events occurring within a `2.0s` span.
  - Text: `[0:25] Thermal cascade: 3 players overheated within 1.4s.`
- **Ghost Operators (score `65`, summary):** Only if `roundDurationSec >= 20`. Count active players with `totalHoldSec < 3.0`. Emit only if `count > 0 && count <= Math.floor(activePlayers / 2)`.
  - Text: `[SUMMARY] 2 active players held for under 3.0s total.`

### Tier 3 — Baseline Fallbacks (Clean Saboteur Play)
- **Zero Rogue Taps (score `40`, summary):** Emit if `rogueTaps.length === 0`.
  - Text: `[SUMMARY] Zero rogue taps detected — all instability came from holds or surges.`
- **Clean Peak (score `35`):** Highest `activeHolders` tick where `siphoningHolders === 0 && activeHolders >= 4`.
  - Text: `[0:08] Clean peak: 6 channels synced at 100% efficiency.`

## Stage 3: Filter & Balance Guardrails
1. **Zero Single-Player Leaks:** Never fire `Reverse Polarity` or `Signal Loss` if `maxHolders < 2`.
2. **Gross Efficiency Only:** Always detect sabotage via `actualGrossRate / expectedGrossRate`, never raw Stability delta.
3. **Strict Quotas:**
   - First pick the highest-scoring **Tier 2** clue so human error is always in the mix.
   - Fill remaining slots (to 3 or 4 total) by descending score while allowing **at most 2 Tier-1 Anomaly clues**.
4. **6-Second Timestamp Spread:** Reject any timestamped candidate whose `tStart` is within `6.0s` of an already-selected timestamped clue.
5. **Chronological Output:** Sort final clues ascending by `tStart`, placing `[SUMMARY]` lines last.

## Stage 4: Host TV Render
Print the final clues sequentially on the Host TV terminal at `800ms` intervals paired with a short Web Audio terminal blip.
