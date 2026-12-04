import { randomInt, randomUUID } from "node:crypto";
import {
  BLACKBOX_REPORT_DURATION_MS,
  CRISIS_COUNTDOWN_DURATION_MS,
  CRISIS_DURATION_MS,
  getSaboteurCount,
  HEAT_COOLDOWN_PER_SEC,
  HEAT_GAIN_PER_SEC,
  MAX_HEAT,
  MAX_PLAYERS,
  MAX_PLAYER_NAME_LENGTH,
  MAX_STABILITY,
  MIN_HEAT,
  MIN_PLAYERS,
  MIN_PLAYER_NAME_LENGTH,
  MIN_STABILITY,
  OPERATOR_HOLD_RATE_BASE,
  OVERHEAT_LOCKOUT_MS,
  PASSIVE_DRAIN_PER_SEC,
  ROGUE_TAP_COOLDOWN_MS,
  ROGUE_TAP_HEAT_SPIKE,
  ROGUE_TAP_STABILITY_DELTA,
  ROLE_BRIEFING_DURATION_MS,
  SABOTEUR_SIPHON_RATE_BASE,
  SABOTEUR_SIPHON_THRESHOLD_SEC,
  STARTING_STABILITY,
  SURGE_CLEAN_MAX_TAPS,
  SURGE_CLEAN_MIN_TAPS,
  SURGE_INTERVAL_MAX_MS,
  SURGE_INTERVAL_MIN_MS,
  SURGE_STABILITY_DELTA_CLEAN,
  SURGE_STABILITY_DELTA_MISSED,
  SURGE_STABILITY_DELTA_OVERLOAD,
  SURGE_WINDOW_MS,
  TICK_DT_SEC,
  TICK_INTERVAL_MS,
  type ActiveSurge,
  type GamePhase,
  type LobbyPlayer,
  type MatchScores,
  type PlayerPersonalState,
  type PlayerRole,
  type PrivateRolePayload,
  type PublicPlayer,
  type RoomErrorPayload,
  type RoundOutcome,
  type StabilityTrend,
  type TapTestCountPayload,
} from "@blackbox/shared";

export interface InternalPlayer {
  id: string;
  playerToken: string;
  name: string;
  connected: boolean;
  isBot: boolean;
  role: PlayerRole | null;
  isAlive: boolean;
  isHolding: boolean;
  holdDurationSec: number;
  heat: number;
  lockedUntil: number | null;
  rogueTapReadyAt: number | null;
  relayChargeAvailable: boolean;
}

export interface AddOrReconnectInput {
  name?: string;
  playerToken?: string;
}

export type AddOrReconnectResult =
  | { ok: true; player: InternalPlayer; reconnected: boolean }
  | { ok: false; error: RoomErrorPayload };

export type EngineActionResult =
  | { ok: true }
  | { ok: false; error: RoomErrorPayload };

export interface RoomEngineCallbacks {
  onPublicState(state: GamePhase): void;
  onPrivateRole(playerId: string, payload: PrivateRolePayload): void;
  onPersonalState(playerId: string, payload: PlayerPersonalState): void;
}

// --- Stage 1 Telemetry Capture Shapes (Phase 5 ready) ---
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

export interface CrisisTelemetrySnapshot {
  tickSamples: TickSample[];
  discreteEvents: DiscreteEvent[];
  playerRoundSummaries: PlayerRoundSummary[];
}

type EnginePhaseName =
  | "LOBBY"
  | "ROLE_BRIEFING"
  | "CRISIS_COUNTDOWN"
  | "CRISIS_ACTIVE"
  | "BLACKBOX_REPORT";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundToTenth(value: number): number {
  return Math.round(value * 10) / 10;
}

function formatSeconds(sec: number): string {
  const whole = Math.max(0, Math.round(sec));
  return `0:${String(whole).padStart(2, "0")}`;
}

const NOOP_CALLBACKS: RoomEngineCallbacks = {
  onPublicState: () => {},
  onPrivateRole: () => {},
  onPersonalState: () => {},
};

/**
 * Decoupled RoomEngine.
 *
 * Architecture rule (GEMINI.md):
 * This module MUST remain pure TypeScript with ZERO Socket.IO imports.
 * Owns all match state transitions, role assignment, 10 Hz Crisis physics,
 * Glitch Surges, Rogue Taps, and Phase 5 telemetry capture buffers.
 */
export class RoomEngine {
  public readonly roomCode: string;
  public readonly hostToken: string;

  private readonly callbacks: RoomEngineCallbacks;
  private readonly players = new Map<string, InternalPlayer>();

  private phase: EnginePhaseName = "LOBBY";
  private round = 0;
  private scores: MatchScores = { operators: 0, saboteurs: 0 };

  // Phase 2 Lobby tap test state
  private tapTestCount = 0;
  private lastTapPlayerName = "";
  private lastActivityAt: number = Date.now();

  // ROLE_BRIEFING state
  private phaseEndsAt = 0;
  private readonly confirmedIds = new Set<string>();

  // CRISIS_ACTIVE state
  private crisisStartedAt = 0;
  private crisisEndsAt = 0;
  private stability: number = STARTING_STABILITY;
  private stabilityTrend: StabilityTrend = "FLAT";
  private activeSurge: ActiveSurge | null = null;
  private surgeCounter = 0;
  private nextSurgeAt = 0;
  private readonly activeSurgeTapPlayerIds = new Set<string>();

  // BLACKBOX_REPORT placeholder state
  private lastRoundOutcome: RoundOutcome = "STABILIZED";
  private lastEndedAtSec = 0;
  private lastReportClues: string[] = [];

  // Internal telemetry buffers for Phase 5 generateBlackboxReport
  private tickSamples: TickSample[] = [];
  private discreteEvents: DiscreteEvent[] = [];
  private playerRoundSummaries = new Map<string, PlayerRoundSummary>();

  // Active timer handles (strict timer hygiene)
  private phaseTimeout: ReturnType<typeof setTimeout> | null = null;
  private crisisInterval: ReturnType<typeof setInterval> | null = null;
  private destroyed = false;

  constructor(
    roomCode: string,
    hostToken: string = randomUUID(),
    callbacks: RoomEngineCallbacks = NOOP_CALLBACKS
  ) {
    this.roomCode = roomCode;
    this.hostToken = hostToken;
    this.callbacks = callbacks;
  }

  public verifyHostToken(token?: string): boolean {
    return typeof token === "string" && token.length > 0 && token === this.hostToken;
  }

  public getPhaseName(): EnginePhaseName {
    return this.phase;
  }

  public getPlayerCount(): number {
    return this.players.size;
  }

  public getBotPlayerIds(): string[] {
    const ids: string[] = [];
    for (const player of this.players.values()) {
      if (player.isBot) {
        ids.push(player.id);
      }
    }
    return ids;
  }

  public hasPlayerName(name: string): boolean {
    const normalized = name.trim().toLowerCase();
    for (const existing of this.players.values()) {
      if (existing.name.toLowerCase() === normalized) {
        return true;
      }
    }
    return false;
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

    if (this.phase !== "LOBBY") {
      return {
        ok: false,
        error: {
          code: "GAME_ALREADY_STARTED",
          message: "Match is already in progress. Wait for the next lobby.",
        },
      };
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

    if (this.hasPlayerName(trimmedName)) {
      return {
        ok: false,
        error: {
          code: "DUPLICATE_NAME",
          message: `The name "${trimmedName}" is already taken in this room.`,
        },
      };
    }

    const player = this.createInternalPlayer(trimmedName, false);
    this.players.set(player.id, player);
    this.touch();

    return {
      ok: true,
      player: { ...player },
      reconnected: false,
    };
  }

  public addBotPlayer(name: string): AddOrReconnectResult {
    if (this.phase !== "LOBBY") {
      return {
        ok: false,
        error: {
          code: "INVALID_PHASE",
          message: "Bots can only be spawned while in the lobby.",
        },
      };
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

    const trimmedName = name.trim();
    if (
      trimmedName.length < MIN_PLAYER_NAME_LENGTH ||
      trimmedName.length > MAX_PLAYER_NAME_LENGTH
    ) {
      return {
        ok: false,
        error: {
          code: "INVALID_NAME",
          message: "Invalid bot name.",
        },
      };
    }

    if (this.hasPlayerName(trimmedName)) {
      return {
        ok: false,
        error: {
          code: "DUPLICATE_NAME",
          message: `The name "${trimmedName}" is already taken.`,
        },
      };
    }

    const bot = this.createInternalPlayer(trimmedName, true);
    this.players.set(bot.id, bot);
    this.touch();
    this.emitPublicState();

    return {
      ok: true,
      player: { ...bot },
      reconnected: false,
    };
  }

  public clearBotPlayers(): { ok: true; removedCount: number } | { ok: false; error: RoomErrorPayload } {
    if (this.phase !== "LOBBY") {
      return {
        ok: false,
        error: {
          code: "INVALID_PHASE",
          message: "Bots can only be cleared while in the lobby.",
        },
      };
    }

    let removedCount = 0;
    for (const [id, player] of this.players.entries()) {
      if (player.isBot) {
        this.players.delete(id);
        removedCount += 1;
      }
    }

    if (removedCount > 0) {
      this.touch();
      this.emitPublicState();
    }

    return { ok: true, removedCount };
  }

  public setPlayerConnected(playerId: string, connected: boolean): boolean {
    const player = this.players.get(playerId);
    if (!player) {
      return false;
    }

    player.connected = connected;
    if (!connected && player.isHolding) {
      player.isHolding = false;
      player.holdDurationSec = 0;
    }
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

  // --- Match Lifecycle ---

  public startGame(): EngineActionResult {
    if (this.destroyed) {
      return {
        ok: false,
        error: { code: "UNKNOWN", message: "Room has been destroyed." },
      };
    }

    if (this.phase !== "LOBBY") {
      return {
        ok: false,
        error: {
          code: "INVALID_PHASE",
          message: "Game can only be started from the lobby.",
        },
      };
    }

    const totalPlayers = this.players.size;
    if (totalPlayers < MIN_PLAYERS) {
      return {
        ok: false,
        error: {
          code: "NOT_ENOUGH_PLAYERS",
          message: `Need at least ${MIN_PLAYERS} players to start (currently ${totalPlayers}).`,
        },
      };
    }

    if (totalPlayers > MAX_PLAYERS) {
      return {
        ok: false,
        error: {
          code: "ROOM_FULL",
          message: `Cannot start with more than ${MAX_PLAYERS} players.`,
        },
      };
    }

    this.clearTimers();
    this.touch();

    this.round = 1;
    this.scores = { operators: 0, saboteurs: 0 };
    this.confirmedIds.clear();
    this.activeSurge = null;
    this.surgeCounter = 0;
    this.activeSurgeTapPlayerIds.clear();
    this.tickSamples = [];
    this.discreteEvents = [];
    this.playerRoundSummaries.clear();

    // Fisher-Yates shuffle for unbiased Saboteur assignment
    const playerList = Array.from(this.players.values());
    const shuffled = [...playerList];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = randomInt(0, i + 1);
      const tmp = shuffled[i]!;
      shuffled[i] = shuffled[j]!;
      shuffled[j] = tmp;
    }

    const saboteurCount = getSaboteurCount(totalPlayers);
    const saboteurIds = new Set<string>(
      shuffled.slice(0, saboteurCount).map((p) => p.id)
    );

    for (const player of playerList) {
      player.role = saboteurIds.has(player.id) ? "SABOTEUR" : "OPERATOR";
      player.isAlive = true;
      player.isHolding = false;
      player.holdDurationSec = 0;
      player.heat = 0;
      player.lockedUntil = null;
      player.rogueTapReadyAt = null;
      player.relayChargeAvailable = false;
    }

    // Enter ROLE_BRIEFING (15s max)
    const now = Date.now();
    this.phase = "ROLE_BRIEFING";
    this.phaseEndsAt = now + ROLE_BRIEFING_DURATION_MS;

    // Deliver private roles exclusively per-player (NEVER in PUBLIC_STATE)
    for (const player of playerList) {
      const rolePayload = this.getPrivateRole(player.id);
      if (rolePayload) {
        this.callbacks.onPrivateRole(player.id, rolePayload);
      }
      const personalState = this.getPersonalState(player.id, now);
      if (personalState) {
        this.callbacks.onPersonalState(player.id, personalState);
      }
    }

    this.emitPublicState();

    this.phaseTimeout = setTimeout(() => {
      if (!this.destroyed && this.phase === "ROLE_BRIEFING") {
        this.enterCrisisCountdown();
      }
    }, ROLE_BRIEFING_DURATION_MS);

    return { ok: true };
  }

  public confirmRolePeek(playerId: string): void {
    if (this.destroyed || this.phase !== "ROLE_BRIEFING") {
      return;
    }

    if (!this.players.has(playerId) || this.confirmedIds.has(playerId)) {
      return;
    }

    this.confirmedIds.add(playerId);
    this.touch();

    if (this.confirmedIds.size >= this.players.size) {
      this.enterCrisisCountdown();
      return;
    }

    this.emitPublicState();
  }

  public handleHoldStart(playerId: string): void {
    if (this.destroyed || this.phase !== "CRISIS_ACTIVE") {
      return;
    }

    const player = this.players.get(playerId);
    if (!player || !player.isAlive) {
      return;
    }

    const now = Date.now();
    this.refreshLockout(player, now);

    if (player.lockedUntil !== null && now < player.lockedUntil) {
      return;
    }

    if (player.isHolding) {
      return;
    }

    player.isHolding = true;
    player.holdDurationSec = 0;
    this.touch();

    this.emitPersonalState(player.id, now);
  }

  public handleHoldEnd(playerId: string): void {
    if (this.destroyed) {
      return;
    }

    const player = this.players.get(playerId);
    if (!player || !player.isHolding) {
      return;
    }

    player.isHolding = false;
    player.holdDurationSec = 0;
    this.touch();

    if (this.phase === "CRISIS_ACTIVE") {
      this.emitPersonalState(player.id, Date.now());
    }
  }

  public handlePlayerTap(playerId: string): void {
    if (this.destroyed || this.phase !== "CRISIS_ACTIVE") {
      return;
    }

    const player = this.players.get(playerId);
    if (!player) {
      return;
    }

    const now = Date.now();
    this.refreshLockout(player, now);

    // Ignore taps from locked-out alive players
    if (player.isAlive && player.lockedUntil !== null && now < player.lockedUntil) {
      return;
    }

    // Case 1: Active Glitch Surge
    if (this.activeSurge !== null) {
      if (player.isAlive) {
        if (!this.activeSurgeTapPlayerIds.has(player.id)) {
          this.activeSurgeTapPlayerIds.add(player.id);
          this.touch();
        }
      } else if (player.relayChargeAvailable) {
        // Backup Relay ready for Phase 5
        player.relayChargeAvailable = false;
        this.activeSurgeTapPlayerIds.add(player.id);
        this.touch();
        this.emitPersonalState(player.id, now);
      }
      return;
    }

    // Case 2: No active surge — check Saboteur Rogue Tap
    if (!player.isAlive) {
      return;
    }

    if (player.role !== "SABOTEUR") {
      // Innocent Operator taps outside a surge have no effect.
      return;
    }

    if (player.rogueTapReadyAt !== null && now < player.rogueTapReadyAt) {
      return;
    }

    const t = this.getCurrentCrisisElapsedSec(now);
    player.rogueTapReadyAt = now + ROGUE_TAP_COOLDOWN_MS;
    this.stability = clamp(
      this.stability + ROGUE_TAP_STABILITY_DELTA,
      MIN_STABILITY,
      MAX_STABILITY
    );
    this.touch();

    this.discreteEvents.push({
      type: "ROGUE_TAP",
      t,
      playerId: player.id,
    });

    // Spike +25% heat to every active player currently holding
    const updatedPlayerIds = new Set<string>([player.id]);
    for (const target of this.players.values()) {
      if (!target.isAlive || !target.isHolding) {
        continue;
      }

      target.heat = clamp(target.heat + ROGUE_TAP_HEAT_SPIKE, MIN_HEAT, MAX_HEAT);
      if (target.heat >= MAX_HEAT) {
        this.triggerOverheat(target, now, t);
      }
      updatedPlayerIds.add(target.id);
    }

    for (const id of updatedPlayerIds) {
      this.emitPersonalState(id, now);
    }

    if (this.stability <= MIN_STABILITY) {
      this.finishCrisis("MELTDOWN", t);
      return;
    }

    this.emitPublicState();
  }

  public resetToLobby(): EngineActionResult {
    if (this.destroyed) {
      return {
        ok: false,
        error: { code: "UNKNOWN", message: "Room has been destroyed." },
      };
    }

    this.clearTimers();
    this.phase = "LOBBY";
    this.round = 0;
    this.scores = { operators: 0, saboteurs: 0 };
    this.phaseEndsAt = 0;
    this.confirmedIds.clear();

    this.crisisStartedAt = 0;
    this.crisisEndsAt = 0;
    this.stability = STARTING_STABILITY;
    this.stabilityTrend = "FLAT";
    this.activeSurge = null;
    this.surgeCounter = 0;
    this.nextSurgeAt = 0;
    this.activeSurgeTapPlayerIds.clear();

    this.lastRoundOutcome = "STABILIZED";
    this.lastEndedAtSec = 0;
    this.lastReportClues = [];
    this.tickSamples = [];
    this.discreteEvents = [];
    this.playerRoundSummaries.clear();

    const now = Date.now();
    for (const player of this.players.values()) {
      player.role = null;
      player.isAlive = true;
      player.isHolding = false;
      player.holdDurationSec = 0;
      player.heat = 0;
      player.lockedUntil = null;
      player.rogueTapReadyAt = null;
      player.relayChargeAvailable = false;
      this.emitPersonalState(player.id, now);
    }

    this.touch();
    this.emitPublicState();

    return { ok: true };
  }

  public destroy(): void {
    this.destroyed = true;
    this.clearTimers();
  }

  // --- Reconnect & State Getters ---

  public getPrivateRole(playerId: string): PrivateRolePayload | null {
    const player = this.players.get(playerId);
    if (!player || !player.role) {
      return null;
    }

    if (player.role === "OPERATOR") {
      return { role: "OPERATOR", allyNames: [] };
    }

    const allyNames: string[] = [];
    for (const other of this.players.values()) {
      if (other.id !== player.id && other.role === "SABOTEUR") {
        allyNames.push(other.name);
      }
    }

    return { role: "SABOTEUR", allyNames };
  }

  public getPersonalState(
    playerId: string,
    now: number = Date.now()
  ): PlayerPersonalState | null {
    const player = this.players.get(playerId);
    if (!player) {
      return null;
    }

    const lockedUntil =
      player.lockedUntil !== null && now < player.lockedUntil
        ? player.lockedUntil
        : null;
    const heat =
      player.lockedUntil !== null && now >= player.lockedUntil
        ? 0
        : roundToTenth(player.heat);
    const rogueTapReadyAt =
      player.role === "SABOTEUR" &&
      player.rogueTapReadyAt !== null &&
      now < player.rogueTapReadyAt
        ? player.rogueTapReadyAt
        : null;
    const isSiphoning =
      player.isHolding &&
      player.role === "SABOTEUR" &&
      player.holdDurationSec > SABOTEUR_SIPHON_THRESHOLD_SEC;

    return {
      heat,
      isHolding: player.isHolding,
      isSiphoning,
      lockedUntil,
      rogueTapReadyAt,
      isAlive: player.isAlive,
      relayChargeAvailable: player.relayChargeAvailable,
    };
  }

  public getPublicState(): GamePhase {
    if (this.phase === "LOBBY") {
      const lobbyPlayers: LobbyPlayer[] = Array.from(this.players.values()).map(
        (player) => {
          const entry: LobbyPlayer = {
            id: player.id,
            name: player.name,
            connected: player.connected,
          };
          if (player.isBot) {
            entry.isBot = true;
          }
          return entry;
        }
      );

      return {
        phase: "LOBBY",
        roomCode: this.roomCode,
        players: lobbyPlayers,
      };
    }

    const now = Date.now();
    const publicPlayers: PublicPlayer[] = Array.from(this.players.values()).map(
      (player) => {
        const entry: PublicPlayer = {
          id: player.id,
          name: player.name,
          connected: player.connected,
          isAlive: player.isAlive,
          lockedUntil:
            player.lockedUntil !== null && now < player.lockedUntil
              ? player.lockedUntil
              : null,
        };
        if (player.isBot) {
          entry.isBot = true;
        }
        return entry;
      }
    );

    if (this.phase === "ROLE_BRIEFING") {
      return {
        phase: "ROLE_BRIEFING",
        endsAt: this.phaseEndsAt,
        confirmedIds: Array.from(this.confirmedIds),
        players: publicPlayers,
      };
    }

    if (this.phase === "CRISIS_COUNTDOWN") {
      return {
        phase: "CRISIS_COUNTDOWN",
        round: this.round,
        endsAt: this.phaseEndsAt,
        scores: { ...this.scores },
        players: publicPlayers,
      };
    }

    if (this.phase === "CRISIS_ACTIVE") {
      let activeChannelCount = 0;
      for (const player of this.players.values()) {
        if (player.isAlive && player.isHolding) {
          activeChannelCount += 1;
        }
      }

      return {
        phase: "CRISIS_ACTIVE",
        round: this.round,
        endsAt: this.crisisEndsAt,
        stability: roundToTenth(this.stability),
        activeChannelCount,
        stabilityTrend: this.stabilityTrend,
        activeSurge: this.activeSurge ? { ...this.activeSurge } : null,
        scores: { ...this.scores },
        players: publicPlayers,
      };
    }

    return {
      phase: "BLACKBOX_REPORT",
      round: this.round,
      roundOutcome: this.lastRoundOutcome,
      endedAtSec: this.lastEndedAtSec,
      clues: [...this.lastReportClues],
      endsAt: this.phaseEndsAt,
      scores: { ...this.scores },
      players: publicPlayers,
    };
  }

  public getCrisisTelemetry(): CrisisTelemetrySnapshot {
    return {
      tickSamples: this.tickSamples.map((s) => ({ ...s })),
      discreteEvents: this.discreteEvents.map((e) => ({ ...e })),
      playerRoundSummaries: Array.from(this.playerRoundSummaries.values()).map(
        (summary) => ({ ...summary })
      ),
    };
  }

  public getLastActivityAt(): number {
    return this.lastActivityAt;
  }

  public touch(): void {
    this.lastActivityAt = Date.now();
  }

  // --- Internal Phase Transitions & 10 Hz Tick Loop ---

  private enterCrisisCountdown(): void {
    this.clearTimers();

    const now = Date.now();
    this.phase = "CRISIS_COUNTDOWN";
    this.phaseEndsAt = now + CRISIS_COUNTDOWN_DURATION_MS;

    // Reset all holds, heat, lockouts, and rogue-tap cooldowns before Crisis starts
    for (const player of this.players.values()) {
      player.isHolding = false;
      player.holdDurationSec = 0;
      player.heat = 0;
      player.lockedUntil = null;
      player.rogueTapReadyAt = null;
      player.relayChargeAvailable = !player.isAlive;
      this.emitPersonalState(player.id, now);
    }

    this.touch();
    this.emitPublicState();

    this.phaseTimeout = setTimeout(() => {
      if (!this.destroyed && this.phase === "CRISIS_COUNTDOWN") {
        this.enterCrisisActive();
      }
    }, CRISIS_COUNTDOWN_DURATION_MS);
  }

  private enterCrisisActive(): void {
    this.clearTimers();

    const now = Date.now();
    this.phase = "CRISIS_ACTIVE";
    this.crisisStartedAt = now;
    this.crisisEndsAt = now + CRISIS_DURATION_MS;
    this.phaseEndsAt = this.crisisEndsAt;
    this.stability = STARTING_STABILITY;
    this.stabilityTrend = "FLAT";
    this.activeSurge = null;
    this.surgeCounter = 0;
    this.activeSurgeTapPlayerIds.clear();
    this.nextSurgeAt =
      now + randomInt(SURGE_INTERVAL_MIN_MS, SURGE_INTERVAL_MAX_MS + 1);

    // Initialize internal telemetry capture buffers for this crisis round
    this.tickSamples = [];
    this.discreteEvents = [];
    this.playerRoundSummaries.clear();
    for (const player of this.players.values()) {
      if (player.isAlive) {
        this.playerRoundSummaries.set(player.id, {
          playerId: player.id,
          totalHoldSec: 0,
          overheats: 0,
        });
      }
    }

    this.touch();
    this.emitPublicState();
    this.emitAllPersonalStates(now);

    this.crisisInterval = setInterval(() => {
      this.onCrisisTick();
    }, TICK_INTERVAL_MS);
  }

  private onCrisisTick(): void {
    if (this.destroyed || this.phase !== "CRISIS_ACTIVE") {
      return;
    }

    const now = Date.now();
    const dt = TICK_DT_SEC;
    const t = this.getCurrentCrisisElapsedSec(now);

    const alivePlayers: InternalPlayer[] = [];
    for (const player of this.players.values()) {
      if (player.isAlive) {
        this.refreshLockout(player, now);
        alivePlayers.push(player);
      }
    }

    const n = Math.max(1, alivePlayers.length);

    let activeHolders = 0;
    let siphoningHolders = 0;

    for (const player of alivePlayers) {
      if (player.isHolding) {
        activeHolders += 1;
        player.holdDurationSec = Number((player.holdDurationSec + dt).toFixed(3));

        const summary = this.playerRoundSummaries.get(player.id);
        if (summary) {
          summary.totalHoldSec = Number((summary.totalHoldSec + dt).toFixed(3));
        }

        if (
          player.role === "SABOTEUR" &&
          player.holdDurationSec > SABOTEUR_SIPHON_THRESHOLD_SEC
        ) {
          siphoningHolders += 1;
        }

        player.heat = clamp(
          player.heat + HEAT_GAIN_PER_SEC * dt,
          MIN_HEAT,
          MAX_HEAT
        );

        if (player.heat >= MAX_HEAT) {
          this.triggerOverheat(player, now, t);
        }
      } else if (player.lockedUntil === null) {
        player.heat = clamp(
          player.heat + HEAT_COOLDOWN_PER_SEC * dt,
          MIN_HEAT,
          MAX_HEAT
        );
      }
    }

    const normalHolders = activeHolders - siphoningHolders;
    const expectedGrossRate = (activeHolders * OPERATOR_HOLD_RATE_BASE) / n;
    const actualGrossRate =
      (normalHolders * OPERATOR_HOLD_RATE_BASE +
        siphoningHolders * SABOTEUR_SIPHON_RATE_BASE) /
      n;

    const netRatePerSec = PASSIVE_DRAIN_PER_SEC + actualGrossRate;
    this.stability = clamp(
      this.stability + netRatePerSec * dt,
      MIN_STABILITY,
      MAX_STABILITY
    );

    if (netRatePerSec > 0.05) {
      this.stabilityTrend = "UP";
    } else if (netRatePerSec < -0.05) {
      this.stabilityTrend = "DOWN";
    } else {
      this.stabilityTrend = "FLAT";
    }

    if (this.tickSamples.length < 450) {
      this.tickSamples.push({
        t,
        activeHolders,
        siphoningHolders,
        expectedGrossRate,
        actualGrossRate,
      });
    }

    // Glitch Surge lifecycle
    if (this.activeSurge !== null && now >= this.activeSurge.endsAt) {
      const tapCount = this.activeSurgeTapPlayerIds.size;
      let outcome: SurgeOutcome;
      let stabilityDelta: number;

      if (tapCount === 0) {
        outcome = "MISSED";
        stabilityDelta = SURGE_STABILITY_DELTA_MISSED;
      } else if (
        tapCount >= SURGE_CLEAN_MIN_TAPS &&
        tapCount <= SURGE_CLEAN_MAX_TAPS
      ) {
        outcome = "CLEAN";
        stabilityDelta = SURGE_STABILITY_DELTA_CLEAN;
      } else {
        outcome = "OVERLOAD";
        stabilityDelta = SURGE_STABILITY_DELTA_OVERLOAD;
      }

      this.stability = clamp(
        this.stability + stabilityDelta,
        MIN_STABILITY,
        MAX_STABILITY
      );
      this.discreteEvents.push({
        type: "SURGE_RESULT",
        t,
        surgeIndex: this.activeSurge.index,
        tapCount,
        outcome,
      });

      this.activeSurge = null;
      this.activeSurgeTapPlayerIds.clear();
    } else if (
      this.activeSurge === null &&
      now >= this.nextSurgeAt &&
      this.crisisEndsAt - now >= SURGE_WINDOW_MS
    ) {
      this.surgeCounter += 1;
      this.activeSurge = {
        id: this.surgeCounter,
        index: this.surgeCounter,
        endsAt: now + SURGE_WINDOW_MS,
      };
      this.activeSurgeTapPlayerIds.clear();
      this.nextSurgeAt =
        now + randomInt(SURGE_INTERVAL_MIN_MS, SURGE_INTERVAL_MAX_MS + 1);
    }

    // Check round end triggers
    if (this.stability >= MAX_STABILITY) {
      this.finishCrisis("STABILIZED", t);
      return;
    }

    if (this.stability <= MIN_STABILITY) {
      this.finishCrisis("MELTDOWN", t);
      return;
    }

    if (now >= this.crisisEndsAt) {
      const outcome: RoundOutcome =
        this.stability > MIN_STABILITY ? "STABILIZED" : "MELTDOWN";
      this.finishCrisis(outcome, CRISIS_DURATION_MS / 1000);
      return;
    }

    this.emitPublicState();
    this.emitAllPersonalStates(now);
  }

  private finishCrisis(outcome: RoundOutcome, endedAtSec: number): void {
    this.clearTimers();

    const now = Date.now();
    for (const player of this.players.values()) {
      player.isHolding = false;
      player.holdDurationSec = 0;
    }

    if (outcome === "STABILIZED") {
      this.scores = {
        ...this.scores,
        operators: this.scores.operators + 1,
      };
    } else {
      this.scores = {
        ...this.scores,
        saboteurs: this.scores.saboteurs + 1,
      };
    }

    this.phase = "BLACKBOX_REPORT";
    this.lastRoundOutcome = outcome;
    this.lastEndedAtSec = roundToTenth(endedAtSec);
    this.phaseEndsAt = now + BLACKBOX_REPORT_DURATION_MS;

    const finalStability = Math.round(this.stability);
    this.lastReportClues = [
      `[${formatSeconds(endedAtSec)}] Crisis ended: ${outcome} at ${finalStability}% core stability.`,
      `[CAPTURE] Recorded ${this.tickSamples.length} ticks and ${this.discreteEvents.length} discrete events.`,
      `[NOTICE] Phase 5 telemetry report pending — Host may Reset to Lobby to run another test round.`,
    ];

    this.touch();
    this.emitPublicState();
    this.emitAllPersonalStates(now);
  }

  private triggerOverheat(
    player: InternalPlayer,
    now: number,
    t: number
  ): void {
    player.isHolding = false;
    player.holdDurationSec = 0;
    player.heat = MAX_HEAT;
    player.lockedUntil = now + OVERHEAT_LOCKOUT_MS;

    this.discreteEvents.push({
      type: "OVERHEAT",
      t,
      playerId: player.id,
    });

    const summary = this.playerRoundSummaries.get(player.id);
    if (summary) {
      summary.overheats += 1;
    }
  }

  private refreshLockout(player: InternalPlayer, now: number): void {
    if (player.lockedUntil !== null && now >= player.lockedUntil) {
      player.lockedUntil = null;
      player.heat = 0;
    }
  }

  private getCurrentCrisisElapsedSec(now: number): number {
    const raw = (now - this.crisisStartedAt) / 1000;
    return roundToTenth(clamp(raw, 0, CRISIS_DURATION_MS / 1000));
  }

  private emitPublicState(): void {
    if (this.destroyed) return;
    this.callbacks.onPublicState(this.getPublicState());
  }

  private emitPersonalState(playerId: string, now: number): void {
    if (this.destroyed) return;
    const state = this.getPersonalState(playerId, now);
    if (state) {
      this.callbacks.onPersonalState(playerId, state);
    }
  }

  private emitAllPersonalStates(now: number): void {
    if (this.destroyed) return;
    for (const player of this.players.values()) {
      this.emitPersonalState(player.id, now);
    }
  }

  private clearTimers(): void {
    if (this.phaseTimeout !== null) {
      clearTimeout(this.phaseTimeout);
      this.phaseTimeout = null;
    }
    if (this.crisisInterval !== null) {
      clearInterval(this.crisisInterval);
      this.crisisInterval = null;
    }
  }

  private createInternalPlayer(name: string, isBot: boolean): InternalPlayer {
    return {
      id: randomUUID(),
      playerToken: randomUUID(),
      name,
      connected: true,
      isBot,
      role: null,
      isAlive: true,
      isHolding: false,
      holdDurationSec: 0,
      heat: 0,
      lockedUntil: null,
      rogueTapReadyAt: null,
      relayChargeAvailable: false,
    };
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
