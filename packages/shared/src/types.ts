export type PlayerRole = "OPERATOR" | "SABOTEUR";

export type StabilityTrend = "UP" | "DOWN" | "FLAT";

export type RoundOutcome = "STABILIZED" | "MELTDOWN";

export type WinnerFaction = "OPERATORS" | "SABOTEURS";

/**
 * Public player view broadcast in LOBBY.
 * MUST NEVER contain `role`, `siphoningHolders`, or live hold status.
 */
export interface LobbyPlayer {
  id: string;
  name: string;
  connected: boolean;
  isBot?: boolean;
}

export interface ActiveSurge {
  id: number;
  index: number;
  endsAt: number;
}

export interface MatchScores {
  operators: number;
  saboteurs: number;
}

export interface MatchAward {
  title: string;
  playerName: string;
  stat: string;
}

/**
 * Public game state discriminated union broadcast to Host TV and all clients.
 * Exact contract from .agents/rules/ui-stealth.md.
 */
export type GamePhase =
  | { phase: "LOBBY"; roomCode: string; players: LobbyPlayer[] }
  | { phase: "ROLE_BRIEFING"; endsAt: number; confirmedIds: string[] }
  | { phase: "CRISIS_COUNTDOWN"; round: number; endsAt: number }
  | {
      phase: "CRISIS_ACTIVE";
      round: number;
      endsAt: number;
      stability: number; // 0..100
      activeChannelCount: number; // Aggregate count only — never player IDs
      stabilityTrend: StabilityTrend;
      activeSurge: ActiveSurge | null;
    }
  | {
      phase: "BLACKBOX_REPORT";
      round: number;
      roundOutcome: RoundOutcome;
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
      ejectedRole: PlayerRole | null;
      scores: MatchScores;
      endsAt: number;
    }
  | {
      phase: "GAME_OVER";
      winner: WinnerFaction;
      roles: Record<string, PlayerRole>;
      awards: MatchAward[];
    };

/**
 * Private per-socket role assignment delivered exclusively via `PRIVATE_ROLE`.
 */
export interface PrivateRolePayload {
  role: PlayerRole;
  /** Fellow Saboteur name(s) in 7–10 player lobbies; empty array for Operators. */
  allyNames: string[];
}

/**
 * Private per-player runtime telemetry delivered exclusively via `PERSONAL_STATE`.
 */
export interface PlayerPersonalState {
  heat: number; // 0..100
  lockedUntil: number | null; // Epoch ms when overheat lockout clears, or null
  relayChargeAvailable: boolean;
  isAlive: boolean;
}

export type RoomErrorCode =
  | "ROOM_NOT_FOUND"
  | "ROOM_FULL"
  | "GAME_ALREADY_STARTED"
  | "INVALID_NAME"
  | "DUPLICATE_NAME"
  | "INVALID_TOKEN"
  | "NOT_HOST"
  | "INVALID_PHASE"
  | "NOT_ENOUGH_PLAYERS"
  | "DEV_BOTS_DISABLED"
  | "UNAUTHORIZED"
  | "UNKNOWN";

export interface RoomErrorPayload {
  code: RoomErrorCode;
  message: string;
}
