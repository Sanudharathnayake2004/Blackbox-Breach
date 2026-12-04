import type {
  GamePhase,
  LobbyPlayer,
  PlayerPersonalState,
  PrivateRolePayload,
  RoomErrorPayload,
} from "./types.js";

/**
 * Compile-time guarantee that PUBLIC_STATE (GamePhase) and LobbyPlayer
 * NEVER expose private role or per-player live hold fields.
 */
type ForbiddenPublicKeys =
  | "role"
  | "siphoningHolders"
  | "holdingPlayerIds"
  | "isHolding"
  | "activeHoldersByPlayer";

type RejectForbiddenKeys<T> = T extends object
  ? Extract<keyof T, ForbiddenPublicKeys> extends never
    ? T
    : never
  : T;

type AssertEqual<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;

type AssertTrue<T extends true> = T;

export type PublicStatePayload = RejectForbiddenKeys<GamePhase>;

// Compile-time invariants: if forbidden keys are ever added to GamePhase or LobbyPlayer,
// TypeScript compilation will fail immediately.
type _GamePhaseHasNoForbiddenKeys = AssertTrue<
  AssertEqual<PublicStatePayload, GamePhase>
>;
type _LobbyPlayerHasNoForbiddenKeys = AssertTrue<
  AssertEqual<RejectForbiddenKeys<LobbyPlayer>, LobbyPlayer>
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

  // Future Host controls (Phase 3+)
  HOST_START_GAME: (payload: { roomCode: string }) => void;
  HOST_SKIP_TO_VOTE: (payload: { roomCode: string }) => void;
  HOST_PLAY_AGAIN: (payload: { roomCode: string }) => void;
  HOST_SPAWN_BOTS: (payload: { roomCode: string; count?: number }) => void;

  // Future Player game intents (Phase 3+)
  ROLE_PEEK_CONFIRMED: () => void;
  PLAYER_TAP: () => void;
  HOLD_START: () => void;
  HOLD_END: () => void;
  CAST_VOTE: (payload: { targetPlayerId: string }) => void;
  SKIP_VOTE: () => void;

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
