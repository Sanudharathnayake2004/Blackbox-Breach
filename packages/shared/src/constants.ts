/**
 * Centralized balance, timing, and physics constants for Blackbox Breach.
 * Source of truth: .agents/rules/game-math.md & .agents/rules/ui-stealth.md
 */

// --- Lobby & Match Structure ---
export const ROOM_CODE_LENGTH = 4;
/** Unambiguous uppercase alphabet (excludes I and O). */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export const MIN_PLAYER_NAME_LENGTH = 1;
export const MAX_PLAYER_NAME_LENGTH = 16;
export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 10;

/** 1 Saboteur for 4–6 players; 2 Saboteurs for 7–10 players. */
export const SABOTEUR_COUNT_SMALL_LOBBY = 1;
export const SABOTEUR_COUNT_LARGE_LOBBY = 2;
export const TWO_SABOTEURS_MIN_PLAYERS = 7;

export function getSaboteurCount(playerCount: number): number {
  return playerCount >= TWO_SABOTEURS_MIN_PLAYERS
    ? SABOTEUR_COUNT_LARGE_LOBBY
    : SABOTEUR_COUNT_SMALL_LOBBY;
}

/** Best-of-5 Crisis rounds (First to 3 Round Wins). */
export const BEST_OF_ROUNDS = 5;
export const TARGET_ROUND_WINS = 3;

// --- Phase Durations ---
export const ROLE_BRIEFING_DURATION_MS = 15_000;
export const ROLE_PEEK_HOLD_MS = 2_000;
export const CRISIS_COUNTDOWN_DURATION_MS = 3_000;
export const CRISIS_DURATION_MS = 45_000;
export const BLACKBOX_REPORT_DURATION_MS = 60_000;
export const LOCKOUT_VOTE_PER_PLAYER_MS = 2_000;
export const LOCKOUT_VOTE_TALLY_PAUSE_MS = 3_000;
export const VOTE_GRACE_WINDOW_MS = 300;
export const SKIP_VOTE_HOLD_MS = 1_500;
export const EJECTION_RESULT_DURATION_MS = 8_000;
export const EJECTION_SUSPENSE_MS = 3_000;
export const CLUE_REVEAL_INTERVAL_MS = 800;

// --- 10 Hz Crisis Tick Loop ---
export const TICK_RATE_HZ = 10;
export const TICK_INTERVAL_MS = 100;
export const TICK_DT_SEC = 0.1;

// --- Stability Math ---
export const STARTING_STABILITY = 60;
export const MIN_STABILITY = 0;
export const MAX_STABILITY = 100;

/** Passive stability drain per second (-4.0% / sec, i.e., -0.4% per 100ms tick). */
export const PASSIVE_DRAIN_PER_SEC = -4.0;

/** Operator hold base rate: +(10 / N)% / sec. */
export const OPERATOR_HOLD_RATE_BASE = 10;

/** Saboteur deep hold (siphon) base rate: -(15 / N)% / sec. */
export const SABOTEUR_SIPHON_RATE_BASE = -15;

/** Continuous hold duration after which a Saboteur flips into Siphon Mode. */
export const SABOTEUR_SIPHON_THRESHOLD_SEC = 2.0;
export const SABOTEUR_SIPHON_THRESHOLD_MS = 2_000;

// --- Heat & Overheat Lockout ---
export const MIN_HEAT = 0;
export const MAX_HEAT = 100;

/** Personal heat gain while holding (+20% / sec -> 100% in 5.0s). */
export const HEAT_GAIN_PER_SEC = 20;

/** Personal heat cooldown when released and not locked out (-25% / sec -> 0% in 4.0s). */
export const HEAT_COOLDOWN_PER_SEC = -25;

/** Overheat lockout duration when heat reaches 100%. */
export const OVERHEAT_LOCKOUT_SEC = 6.0;
export const OVERHEAT_LOCKOUT_MS = 6_000;

// --- Input Classification ---
/** Presses shorter than 300ms are TAP; 300ms or longer are HOLD. */
export const TAP_HOLD_CUTOFF_MS = 300;

// --- Glitch Surges ---
export const SURGE_INTERVAL_MIN_MS = 11_000;
export const SURGE_INTERVAL_MAX_MS = 14_000;
export const SURGE_WINDOW_MS = 3_500;

export const SURGE_CLEAN_MIN_TAPS = 1;
export const SURGE_CLEAN_MAX_TAPS = 2;

export const SURGE_STABILITY_DELTA_MISSED = -12;   // 0 taps
export const SURGE_STABILITY_DELTA_CLEAN = 5;      // 1–2 taps
export const SURGE_STABILITY_DELTA_OVERLOAD = -8;  // 3+ taps

// --- Saboteur Rogue Tap ---
export const ROGUE_TAP_COOLDOWN_SEC = 12.0;
export const ROGUE_TAP_COOLDOWN_MS = 12_000;
export const ROGUE_TAP_STABILITY_DELTA = -4;       // -4% stability
export const ROGUE_TAP_HEAT_SPIKE = 25;            // +25% heat to all active holders

// --- Eliminated Players (Backup Relays) ---
export const BACKUP_RELAY_CHARGES_PER_ROUND = 1;
export const BACKUP_RELAY_HEAT_COOL = -20;         // -20% heat to all active players

// --- Blackbox Telemetry Pipeline ---
export const TELEMETRY_MAX_TICK_SAMPLES = 450;
export const TELEMETRY_ANOMALY_MIN_WINDOW_SEC = 2.0;
export const TELEMETRY_ANOMALY_MIN_HOLDERS = 2;
export const TELEMETRY_SIGNAL_LOSS_EFFICIENCY_THRESHOLD = 80;
export const TELEMETRY_THERMAL_CLUSTER_SPAN_SEC = 2.0;
export const TELEMETRY_THERMAL_CLUSTER_MIN_COUNT = 2;
export const TELEMETRY_GHOST_MIN_ROUND_SEC = 20;
export const TELEMETRY_GHOST_HOLD_THRESHOLD_SEC = 3.0;
export const TELEMETRY_CLEAN_PEAK_MIN_HOLDERS = 4;
export const TELEMETRY_SHORT_ROUND_THRESHOLD_SEC = 20;
export const TELEMETRY_CLUE_COUNT_SHORT = 3;
export const TELEMETRY_CLUE_COUNT_STANDARD = 4;
export const TELEMETRY_MAX_TIER1_CLUES = 2;
export const TELEMETRY_CLUE_SPACING_SEC = 6.0;
