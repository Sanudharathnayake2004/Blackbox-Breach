import { randomUUID } from "node:crypto";
import {
  MAX_PLAYERS,
  MAX_PLAYER_NAME_LENGTH,
  MIN_PLAYER_NAME_LENGTH,
  type GamePhase,
  type LobbyPlayer,
  type RoomErrorPayload,
  type TapTestCountPayload,
} from "@blackbox/shared";

export interface InternalPlayer {
  id: string;
  playerToken: string;
  name: string;
  connected: boolean;
  isBot?: boolean;
}

export interface AddOrReconnectInput {
  name?: string;
  playerToken?: string;
}

export type AddOrReconnectResult =
  | { ok: true; player: InternalPlayer; reconnected: boolean }
  | { ok: false; error: RoomErrorPayload };

/**
 * Decoupled RoomEngine.
 *
 * Architecture rule (GEMINI.md):
 * This module MUST remain pure TypeScript with ZERO Socket.IO imports.
 * Phase 2 implements lobby player management, token reconnection, and
 * temporary Tap Test counting.
 */
export class RoomEngine {
  public readonly roomCode: string;
  public readonly hostToken: string;

  private readonly players = new Map<string, InternalPlayer>();
  private tapTestCount = 0;
  private lastTapPlayerName = "";
  private lastActivityAt: number = Date.now();

  constructor(roomCode: string, hostToken: string = randomUUID()) {
    this.roomCode = roomCode;
    this.hostToken = hostToken;
  }

  public verifyHostToken(token?: string): boolean {
    return typeof token === "string" && token.length > 0 && token === this.hostToken;
  }

  public addOrReconnectPlayer(input: AddOrReconnectInput): AddOrReconnectResult {
    const token = input.playerToken?.trim();

    if (token) {
      const existing = this.findPlayerByToken(token);
      if (existing) {
        existing.connected = true;
        this.touch();
        return {
          ok: true,
          player: { ...existing },
          reconnected: true,
        };
      }

      if (input.name === undefined) {
        return {
          ok: false,
          error: {
            code: "INVALID_TOKEN",
            message: "Saved session expired. Enter your name to join.",
          },
        };
      }
    }

    if (this.players.size >= MAX_PLAYERS) {
      return {
        ok: false,
        error: {
          code: "ROOM_FULL",
          message: `Room is full (${MAX_PLAYERS}/${MAX_PLAYERS} players).`,
        },
      };
    }

    const trimmedName = (input.name ?? "").trim();
    if (
      trimmedName.length < MIN_PLAYER_NAME_LENGTH ||
      trimmedName.length > MAX_PLAYER_NAME_LENGTH
    ) {
      return {
        ok: false,
        error: {
          code: "INVALID_NAME",
          message: `Display name must be ${MIN_PLAYER_NAME_LENGTH}–${MAX_PLAYER_NAME_LENGTH} characters.`,
        },
      };
    }

    const normalizedName = trimmedName.toLowerCase();
    for (const existing of this.players.values()) {
      if (existing.name.toLowerCase() === normalizedName) {
        return {
          ok: false,
          error: {
            code: "DUPLICATE_NAME",
            message: `The name "${trimmedName}" is already taken in this room.`,
          },
        };
      }
    }

    const player: InternalPlayer = {
      id: randomUUID(),
      playerToken: randomUUID(),
      name: trimmedName,
      connected: true,
    };

    this.players.set(player.id, player);
    this.touch();

    return {
      ok: true,
      player: { ...player },
      reconnected: false,
    };
  }

  public setPlayerConnected(playerId: string, connected: boolean): boolean {
    const player = this.players.get(playerId);
    if (!player) {
      return false;
    }

    player.connected = connected;
    this.touch();
    return true;
  }

  public incrementTapTest(playerId: string): TapTestCountPayload | null {
    const player = this.players.get(playerId);
    if (!player) {
      return null;
    }

    this.tapTestCount += 1;
    this.lastTapPlayerName = player.name;
    this.touch();

    return {
      count: this.tapTestCount,
      lastPlayerName: this.lastTapPlayerName,
    };
  }

  public getTapTestState(): TapTestCountPayload {
    return {
      count: this.tapTestCount,
      lastPlayerName: this.lastTapPlayerName,
    };
  }

  public getPublicState(): GamePhase {
    const publicPlayers: LobbyPlayer[] = Array.from(this.players.values()).map(
      (player) => {
        const lobbyPlayer: LobbyPlayer = {
          id: player.id,
          name: player.name,
          connected: player.connected,
        };
        if (player.isBot) {
          lobbyPlayer.isBot = true;
        }
        return lobbyPlayer;
      }
    );

    return {
      phase: "LOBBY",
      roomCode: this.roomCode,
      players: publicPlayers,
    };
  }

  public getLastActivityAt(): number {
    return this.lastActivityAt;
  }

  public touch(): void {
    this.lastActivityAt = Date.now();
  }

  private findPlayerByToken(token: string): InternalPlayer | undefined {
    for (const player of this.players.values()) {
      if (player.playerToken === token) {
        return player;
      }
    }
    return undefined;
  }
}
