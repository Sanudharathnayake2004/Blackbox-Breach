import {
  TELEMETRY_ANOMALY_MIN_HOLDERS,
  TELEMETRY_ANOMALY_MIN_WINDOW_SEC,
  TELEMETRY_CLEAN_PEAK_MIN_HOLDERS,
  TELEMETRY_CLUE_COUNT_SHORT,
  TELEMETRY_CLUE_COUNT_STANDARD,
  TELEMETRY_CLUE_SPACING_SEC,
  TELEMETRY_GHOST_HOLD_THRESHOLD_SEC,
  TELEMETRY_GHOST_MIN_ROUND_SEC,
  TELEMETRY_MAX_TIER1_CLUES,
  TELEMETRY_SHORT_ROUND_THRESHOLD_SEC,
  TELEMETRY_SIGNAL_LOSS_EFFICIENCY_THRESHOLD,
  TELEMETRY_THERMAL_CLUSTER_MIN_COUNT,
  TELEMETRY_THERMAL_CLUSTER_SPAN_SEC,
  TICK_DT_SEC,
} from "@blackbox/shared";

/**
 * Pure TypeScript 4-stage Blackbox Report telemetry pipeline.
 *
 * Architecture rule (GEMINI.md):
 * ZERO Socket.IO imports. Never include player names or IDs in any generated clue.
 */

export interface TickSample {
  t: number;
  activeHolders: number;
  siphoningHolders: number;
  expectedGrossRate: number;
  actualGrossRate: number;
}

export type SurgeOutcome = "MISSED" | "CLEAN" | "OVERLOAD";

export type DiscreteEvent =
  | { type: "ROGUE_TAP"; t: number; playerId: string }
  | { type: "OVERHEAT"; t: number; playerId: string }
  | {
      type: "SURGE_RESULT";
      t: number;
      surgeIndex: number;
      tapCount: number;
      outcome: SurgeOutcome;
    };

export interface PlayerRoundSummary {
  playerId: string;
  totalHoldSec: number;
  overheats: number;
}

export interface ClueCandidate {
  id: string;
  tier: 1 | 2 | 3;
  score: number;
  tStart?: number;
  tEnd?: number;
  text: string;
}

const NOMINAL_FALLBACK_CLUE =
  "[SUMMARY] Core telemetry nominal — insufficient anomaly variance logged.";

function formatTimestamp(sec: number): string {
  const whole = Math.max(0, Math.round(sec));
  return `0:${String(whole).padStart(2, "0")}`;
}

function compareByScoreDesc(a: ClueCandidate, b: ClueCandidate): number {
  if (b.score !== a.score) {
    return b.score - a.score;
  }
  const aTime = a.tStart ?? Number.POSITIVE_INFINITY;
  const bTime = b.tStart ?? Number.POSITIVE_INFINITY;
  if (aTime !== bTime) {
    return aTime - bTime;
  }
  return a.id.localeCompare(b.id);
}

function respectsTimestampSpacing(
  candidate: ClueCandidate,
  selected: ClueCandidate[]
): boolean {
  if (candidate.tStart === undefined) {
    return true;
  }
  for (const existing of selected) {
    if (existing.tStart === undefined) {
      continue;
    }
    if (Math.abs(candidate.tStart - existing.tStart) < TELEMETRY_CLUE_SPACING_SEC) {
      return false;
    }
  }
  return true;
}

/**
 * Generates 3–4 anonymous Blackbox Report telemetry clues from Stage 1 buffers.
 * - 3 clues if `roundDurationSec < 20`, 4 clues if `>= 20`.
 * - Enforces single-player leak guard, gross efficiency detection, Tier-2 priority,
 *   Tier-1 cap (max 2), 6.0s timestamp spacing, and chronological output with `[SUMMARY]` last.
 */
export function generateBlackboxReport(
  ticks: TickSample[],
  events: DiscreteEvent[],
  playerStats: PlayerRoundSummary[],
  roundDurationSec: number
): string[] {
  const candidates: ClueCandidate[] = [];

  // =========================================================================
  // Stage 2: Extract Clue Candidates
  // =========================================================================

  // --- Tier 1: Reverse Polarity & Signal Loss (contiguous anomaly windows) ---
  let windowStart = -1;
  let anomalyIdx = 0;

  const flushAnomalyWindow = (startIdx: number, endIdx: number): void => {
    const segment = ticks.slice(startIdx, endIdx + 1);
    const duration = Number((segment.length * TICK_DT_SEC).toFixed(1));
    if (duration < TELEMETRY_ANOMALY_MIN_WINDOW_SEC) {
      return;
    }

    let maxHolders = 0;
    let sumHolders = 0;
    let sumActual = 0;
    let sumExpected = 0;

    for (const sample of segment) {
      if (sample.activeHolders > maxHolders) {
        maxHolders = sample.activeHolders;
      }
      sumHolders += sample.activeHolders;
      sumActual += sample.actualGrossRate;
      sumExpected += sample.expectedGrossRate;
    }

    // Guardrail 1: Zero single-player leaks.
    if (maxHolders < TELEMETRY_ANOMALY_MIN_HOLDERS) {
      return;
    }

    const first = segment[0]!;
    const last = segment[segment.length - 1]!;
    const tStart = first.t;
    const tEnd = Math.min(
      Math.max(roundDurationSec, last.t),
      Number((last.t + TICK_DT_SEC).toFixed(1))
    );
    const channels = Math.max(
      TELEMETRY_ANOMALY_MIN_HOLDERS,
      Math.round(sumHolders / segment.length)
    );

    if (sumActual < 0) {
      anomalyIdx += 1;
      candidates.push({
        id: `tier1-reverse-polarity-${anomalyIdx}`,
        tier: 1,
        score: 95 + Math.min(duration, 5),
        tStart,
        tEnd,
        text: `[${formatTimestamp(tStart)}–${formatTimestamp(tEnd)}] ${channels} channels open — core actively drained instead of charging.`,
      });
      return;
    }

    if (sumExpected > 0) {
      const efficiency = Math.round((sumActual / sumExpected) * 100);
      if (efficiency < TELEMETRY_SIGNAL_LOSS_EFFICIENCY_THRESHOLD) {
        anomalyIdx += 1;
        candidates.push({
          id: `tier1-signal-loss-${anomalyIdx}`,
          tier: 1,
          score: 80 + (80 - efficiency) * 0.25,
          tStart,
          tEnd,
          text: `[${formatTimestamp(tStart)}–${formatTimestamp(tEnd)}] ${channels} channels active, but power output dropped to ${efficiency}% efficiency.`,
        });
      }
    }
  };

  for (let i = 0; i < ticks.length; i += 1) {
    const sample = ticks[i]!;
    const qualifies =
      sample.activeHolders >= TELEMETRY_ANOMALY_MIN_HOLDERS &&
      sample.siphoningHolders > 0;

    if (qualifies) {
      if (windowStart === -1) {
        windowStart = i;
      } else {
        const prev = ticks[i - 1]!;
        if (sample.t - prev.t > TICK_DT_SEC * 2.5) {
          flushAnomalyWindow(windowStart, i - 1);
          windowStart = i;
        }
      }
    } else if (windowStart !== -1) {
      flushAnomalyWindow(windowStart, i - 1);
      windowStart = -1;
    }
  }
  if (windowStart !== -1) {
    flushAnomalyWindow(windowStart, ticks.length - 1);
  }

  // --- Tier 1: Rogue Pulse ---
  const rogueTaps = events.filter(
    (e): e is Extract<DiscreteEvent, { type: "ROGUE_TAP" }> =>
      e.type === "ROGUE_TAP"
  );
  rogueTaps.forEach((event, idx) => {
    candidates.push({
      id: `tier1-rogue-pulse-${idx + 1}`,
      tier: 1,
      score: 90,
      tStart: event.t,
      text: `[${formatTimestamp(event.t)}] Unauthorized tap spiked room heat (+25%) during a calm window.`,
    });
  });

  // --- Tier 2: Surge Breakdown ---
  let surgeBreakIdx = 0;
  for (const event of events) {
    if (event.type !== "SURGE_RESULT" || event.outcome === "CLEAN") {
      continue;
    }
    surgeBreakIdx += 1;
    if (event.outcome === "OVERLOAD") {
      candidates.push({
        id: `tier2-surge-overload-${surgeBreakIdx}`,
        tier: 2,
        score: 75,
        tStart: event.t,
        text: `[${formatTimestamp(event.t)}] Surge #${event.surgeIndex} overloaded by ${event.tapCount} taps (-8% Stability).`,
      });
    } else {
      candidates.push({
        id: `tier2-surge-missed-${surgeBreakIdx}`,
        tier: 2,
        score: 70,
        tStart: event.t,
        text: `[${formatTimestamp(event.t)}] Surge #${event.surgeIndex} went unanswered (-12% Stability).`,
      });
    }
  }

  // --- Tier 2: Thermal Cluster (2+ OVERHEAT within 2.0s) ---
  const overheats = events
    .filter(
      (e): e is Extract<DiscreteEvent, { type: "OVERHEAT" }> =>
        e.type === "OVERHEAT"
    )
    .sort((a, b) => a.t - b.t);

  let clusterIdx = 0;
  let i = 0;
  while (i < overheats.length) {
    let j = i;
    while (
      j + 1 < overheats.length &&
      overheats[j + 1]!.t - overheats[i]!.t <= TELEMETRY_THERMAL_CLUSTER_SPAN_SEC
    ) {
      j += 1;
    }
    const count = j - i + 1;
    if (count >= TELEMETRY_THERMAL_CLUSTER_MIN_COUNT) {
      const firstT = overheats[i]!.t;
      const lastT = overheats[j]!.t;
      const spanSec = Math.max(0.1, Number((lastT - firstT).toFixed(1)));
      clusterIdx += 1;
      candidates.push({
        id: `tier2-thermal-cluster-${clusterIdx}`,
        tier: 2,
        score: 68 + count * 3,
        tStart: firstT,
        tEnd: lastT,
        text: `[${formatTimestamp(firstT)}] Thermal cascade: ${count} players overheated within ${spanSec.toFixed(1)}s.`,
      });
      i = j + 1;
    } else {
      i += 1;
    }
  }

  // --- Tier 2: Ghost Operators (summary, roundDurationSec >= 20) ---
  if (roundDurationSec >= TELEMETRY_GHOST_MIN_ROUND_SEC) {
    const activePlayers = playerStats.length;
    const ghostCount = playerStats.filter(
      (p) => p.totalHoldSec < TELEMETRY_GHOST_HOLD_THRESHOLD_SEC
    ).length;

    if (ghostCount > 0 && ghostCount <= Math.floor(activePlayers / 2)) {
      candidates.push({
        id: "tier2-ghost-operators",
        tier: 2,
        score: 65,
        text: `[SUMMARY] ${ghostCount} active ${ghostCount === 1 ? "player" : "players"} held for under 3.0s total.`,
      });
    }
  }

  // --- Tier 3: Zero Rogue Taps (summary) ---
  if (rogueTaps.length === 0) {
    candidates.push({
      id: "tier3-zero-rogue-taps",
      tier: 3,
      score: 40,
      text: "[SUMMARY] Zero rogue taps detected — all instability came from holds or surges.",
    });
  }

  // --- Tier 3: Clean Peak (siphoningHolders === 0 && activeHolders >= 4) ---
  let bestCleanTick: TickSample | null = null;
  for (const sample of ticks) {
    if (
      sample.siphoningHolders === 0 &&
      sample.activeHolders >= TELEMETRY_CLEAN_PEAK_MIN_HOLDERS
    ) {
      if (
        bestCleanTick === null ||
        sample.activeHolders > bestCleanTick.activeHolders
      ) {
        bestCleanTick = sample;
      }
    }
  }
  if (bestCleanTick !== null) {
    candidates.push({
      id: "tier3-clean-peak",
      tier: 3,
      score: 35,
      tStart: bestCleanTick.t,
      text: `[${formatTimestamp(bestCleanTick.t)}] Clean peak: ${bestCleanTick.activeHolders} channels synced at 100% efficiency.`,
    });
  }

  // =========================================================================
  // Stage 3: Filter & Balance Guardrails
  // =========================================================================

  const targetCount =
    roundDurationSec < TELEMETRY_SHORT_ROUND_THRESHOLD_SEC
      ? TELEMETRY_CLUE_COUNT_SHORT
      : TELEMETRY_CLUE_COUNT_STANDARD;

  const selected: ClueCandidate[] = [];
  const selectedIds = new Set<string>();
  let tier1Count = 0;

  // Quota 1: Pick the highest-scoring Tier-2 clue first so human error is always in the mix.
  const bestTier2 = candidates
    .filter((c) => c.tier === 2)
    .sort(compareByScoreDesc)[0];
  if (bestTier2) {
    selected.push(bestTier2);
    selectedIds.add(bestTier2.id);
  }

  // Quota 2: Fill remaining slots by descending score, capping Tier-1 at max 2 and enforcing 6.0s spacing.
  const remainingSorted = [...candidates].sort(compareByScoreDesc);
  for (const candidate of remainingSorted) {
    if (selected.length >= targetCount) {
      break;
    }
    if (selectedIds.has(candidate.id)) {
      continue;
    }
    if (candidate.tier === 1 && tier1Count >= TELEMETRY_MAX_TIER1_CLUES) {
      continue;
    }
    if (!respectsTimestampSpacing(candidate, selected)) {
      continue;
    }

    selected.push(candidate);
    selectedIds.add(candidate.id);
    if (candidate.tier === 1) {
      tier1Count += 1;
    }
  }

  // Graceful fallback only if fewer than 3 clues could be selected so the report is never empty.
  if (selected.length < TELEMETRY_CLUE_COUNT_SHORT) {
    selected.push({
      id: "tier3-nominal-fallback",
      tier: 3,
      score: 1,
      text: NOMINAL_FALLBACK_CLUE,
    });
  }

  // Chronological output: sort ascending by tStart, placing [SUMMARY] lines last.
  selected.sort((a, b) => {
    const aSummary = a.tStart === undefined;
    const bSummary = b.tStart === undefined;
    if (aSummary && !bSummary) return 1;
    if (!aSummary && bSummary) return -1;
    if (!aSummary && !bSummary) {
      if (a.tStart! !== b.tStart!) {
        return a.tStart! - b.tStart!;
      }
      return b.score - a.score;
    }
    return b.score - a.score;
  });

  return selected.map((c) => c.text);
}
