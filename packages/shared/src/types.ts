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

/**
 * Public player view broadcast during active match phases.
 * MUST NEVER contain `role`, `siphoningHolders`, or live hold status.
 */
export interface PublicPlayer extends LobbyPlayer {
  isAlive: boolean;
  lockedUntil: number | null;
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

export interface PlayerEndSummary {
  totalHoldSec: number;
  surgeTaps: number;
  overheats: number;
}

/**
 * Public game state discriminated union broadcast to Host TV and all clients.
 * Exact contract from .agents/rules/ui-stealth.md.
 */
export type GamePhase =
  | { phase: "LOBBY"; roomCode: string; players: LobbyPlayer[] }
  | {
      phase: "ROLE_BRIEFING";
      endsAt: number;
      confirmedIds: string[];
      players: PublicPlayer[];
    }
  | {
      phase: "CRISIS_COUNTDOWN";
      round: number;
      endsAt: number;
      scores: MatchScores;
      players: PublicPlayer[];
    }
  | {
      phase: "CRISIS_ACTIVE";
      round: number;
      endsAt: number;
      stability: number; // 0..100
      activeChannelCount: number; // Aggregate count only — never player IDs
      stabilityTrend: StabilityTrend;
      activeSurge: ActiveSurge | null;
      scores: MatchScores;
      players: PublicPlayer[];
    }
  | {
      phase: "BLACKBOX_REPORT";
      round: number;
      roundOutcome: RoundOutcome;
      endedAtSec: number;
      clues: string[];
      endsAt: number;
      scores: MatchScores;
      players: PublicPlayer[];
    }
  | {
      phase: "LOCKOUT_VOTE";
      round: number;
      spotlightOrder: string[];
      currentIndex: number;
      votesLockedCount: number;
      totalEligibleVoters: number;
      isTallying: boolean;
      endsAt: number;
      scores: MatchScores;
      players: PublicPlayer[];
    }
  | {
      phase: "EJECTION_RESULT";
      round: number;
      ejectedPlayerId: string | null;
      ejectedRole: PlayerRole | null;
      scores: MatchScores;
      endsAt: number;
      players: PublicPlayer[];
    }
  | {
      phase: "GAME_OVER";
      winner: WinnerFaction;
      roles: Record<string, PlayerRole>;
      awards: MatchAward[];
      scores: MatchScores;
      players: PublicPlayer[];
      playerStats: Record<string, PlayerEndSummary>;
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
  isHolding: boolean;
  isSiphoning: boolean;
  lockedUntil: number | null; // Epoch ms when overheat lockout clears, or null
  rogueTapReadyAt: number | null; // Epoch ms when Saboteur Rogue Tap cooldown clears, or null
  isAlive: boolean;
  relayChargeAvailable: boolean;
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
