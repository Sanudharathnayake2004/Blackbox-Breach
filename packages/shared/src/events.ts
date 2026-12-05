import type {
  GamePhase,
  LobbyPlayer,
  PlayerPersonalState,
  PrivateRolePayload,
  PublicPlayer,
  RoomErrorPayload,
} from "./types.js";

/**
 * Compile-time guarantee that PUBLIC_STATE (GamePhase), LobbyPlayer, and PublicPlayer
 * NEVER expose private role or per-player live hold/siphon fields.
 */
type ForbiddenPublicKeys =
  | "role"
  | "siphoningHolders"
  | "holdingPlayerIds"
  | "isHolding"
  | "isSiphoning"
  | "activeHoldersByPlayer";

type HasForbiddenKey<T> = T extends readonly (infer U)[]
  ? HasForbiddenKey<U>
  : T extends object
    ? Extract<keyof T, ForbiddenPublicKeys> extends never
      ? true extends { [K in keyof T]: HasForbiddenKey<T[K]> }[keyof T]
        ? true
        : false
      : true
    : false;

type AssertEqual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

type AssertTrue<T extends true> = T;

export type PublicStatePayload = HasForbiddenKey<GamePhase> extends false
  ? GamePhase
  : never;

type HiddenRolePhases = Exclude<
  GamePhase,
  { phase: "EJECTION_RESULT" } | { phase: "GAME_OVER" }
>;

type ForbiddenHiddenPhaseKeys = ForbiddenPublicKeys | "roles" | "ejectedRole";

type HasForbiddenHiddenPhaseKey<T> = T extends readonly (infer U)[]
  ? HasForbiddenHiddenPhaseKey<U>
  : T extends object
    ? Extract<keyof T, ForbiddenHiddenPhaseKeys> extends never
      ? true extends { [K in keyof T]: HasForbiddenHiddenPhaseKey<T[K]> }[keyof T]
        ? true
        : false
      : true
    : false;

// Compile-time invariants: if forbidden keys are ever added anywhere inside
// GamePhase, LobbyPlayer, or PublicPlayer, TypeScript compilation will fail immediately.
type _GamePhaseHasNoForbiddenKeys = AssertTrue<
  AssertEqual<HasForbiddenKey<GamePhase>, false>
>;
type _HiddenRolePhasesLeakNoRoles = AssertTrue<
  AssertEqual<HasForbiddenHiddenPhaseKey<HiddenRolePhases>, false>
>;
type _LobbyPlayerHasNoForbiddenKeys = AssertTrue<
  AssertEqual<HasForbiddenKey<LobbyPlayer>, false>
>;
type _PublicPlayerHasNoForbiddenKeys = AssertTrue<
  AssertEqual<HasForbiddenKey<PublicPlayer>, false>
>;

export interface HostJoinPayload {
  roomCode: string;
  hostToken?: string;
}

export interface JoinRoomPayload {
  roomCode: string;
  name?: string;
  playerToken?: string;
}

export interface LobbyTapTestPayload {
  roomCode: string;
}

export interface HostRoomActionPayload {
  roomCode?: string;
}

export interface SpawnDevBotsPayload {
  roomCode?: string;
  count?: number;
}

export interface RoomCreatedPayload {
  roomCode: string;
  hostToken: string;
  lanIp: string | null;
}

export interface PlayerJoinedPayload {
  roomCode: string;
  playerId: string;
  playerToken: string;
  name: string;
}

export interface TapTestCountPayload {
  count: number;
  lastPlayerName: string;
}

export interface PingTestPayload {
  sentAt: number;
}

export interface PongTestPayload {
  sentAt: number;
  serverTime: number;
}

export interface ClientToServerEvents {
  // Phase 2 Lobby & Reconnection events
  CREATE_ROOM: () => void;
  HOST_JOIN: (payload: HostJoinPayload) => void;
  JOIN_ROOM: (payload: JoinRoomPayload) => void;
  LOBBY_TAP_TEST: (payload: LobbyTapTestPayload) => void;

  // Phase 3 Host match & Dev Bot controls
  START_GAME: (payload?: HostRoomActionPayload) => void;
  SPAWN_DEV_BOTS: (payload?: SpawnDevBotsPayload) => void;
  CLEAR_DEV_BOTS: (payload?: HostRoomActionPayload) => void;
  RESET_TO_LOBBY: (payload?: HostRoomActionPayload) => void;

  // Phase 5 Host controls
  START_VOTE_EARLY: (payload: { roomCode: string }) => void;
  PLAY_AGAIN: (payload: { roomCode: string }) => void;

  // Player game intents (Phase 3+)
  ROLE_PEEK_CONFIRMED: () => void;
  PLAYER_TAP: () => void;
  HOLD_START: () => void;
  HOLD_END: () => void;
  CAST_VOTE: (payload: { roomCode: string; targetPlayerId: string }) => void;
  SKIP_VOTE: (payload: { roomCode: string }) => void;

  // Connectivity verification event
  PING_TEST: (payload: PingTestPayload) => void;
}

export interface ServerToClientEvents {
  // Phase 2 Lobby & Reconnection events
  ROOM_CREATED: (payload: RoomCreatedPayload) => void;
  PLAYER_JOINED: (payload: PlayerJoinedPayload) => void;
  PUBLIC_STATE: (state: PublicStatePayload) => void;
  TAP_TEST_COUNT: (payload: TapTestCountPayload) => void;
  ROOM_ERROR: (payload: RoomErrorPayload) => void;

  // Future Private events (Phase 3+)
  PRIVATE_ROLE: (payload: PrivateRolePayload) => void;
  PERSONAL_STATE: (payload: PlayerPersonalState) => void;

  // Connectivity verification event
  PONG_TEST: (payload: PongTestPayload) => void;
}
