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

export type HostCreateRoomResponse =
  | { ok: true; roomCode: string }
  | { ok: false; error: RoomErrorPayload };

export type PlayerJoinResponse =
  | { ok: true; playerId: string; playerToken: string }
  | { ok: false; error: RoomErrorPayload };

export type PlayerReconnectResponse =
  | { ok: true; playerId: string }
  | { ok: false; error: RoomErrorPayload };

export interface PingTestPayload {
  sentAt: number;
}

export interface PongTestPayload {
  sentAt: number;
  serverTime: number;
}

export interface ClientToServerEvents {
  // Host controls
  HOST_CREATE_ROOM: (callback?: (res: HostCreateRoomResponse) => void) => void;
  HOST_START_GAME: (payload: { roomCode: string }) => void;
  HOST_SKIP_TO_VOTE: (payload: { roomCode: string }) => void;
  HOST_PLAY_AGAIN: (payload: { roomCode: string }) => void;
  HOST_SPAWN_BOTS: (payload: { roomCode: string; count?: number }) => void;

  // Player lifecycle
  PLAYER_JOIN: (
    payload: { roomCode: string; name: string; playerToken?: string },
    callback?: (res: PlayerJoinResponse) => void
  ) => void;
  PLAYER_RECONNECT: (
    payload: { roomCode: string; playerToken: string },
    callback?: (res: PlayerReconnectResponse) => void
  ) => void;

  // Player game intents
  ROLE_PEEK_CONFIRMED: () => void;
  PLAYER_TAP: () => void;
  HOLD_START: () => void;
  HOLD_END: () => void;
  CAST_VOTE: (payload: { targetPlayerId: string }) => void;
  SKIP_VOTE: () => void;

  // Phase 1 temporary connectivity verification event
  PING_TEST: (payload: PingTestPayload) => void;
}

export interface ServerToClientEvents {
  PUBLIC_STATE: (state: PublicStatePayload) => void;
  PRIVATE_ROLE: (payload: PrivateRolePayload) => void;
  PERSONAL_STATE: (payload: PlayerPersonalState) => void;
  ROOM_ERROR: (payload: RoomErrorPayload) => void;

  // Phase 1 temporary connectivity verification event
  PONG_TEST: (payload: PongTestPayload) => void;
}
