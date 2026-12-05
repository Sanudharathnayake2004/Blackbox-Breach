import { randomInt } from "node:crypto";
import {
  LOCKOUT_VOTE_PER_PLAYER_MS,
  MAX_PLAYERS,
  type GamePhase,
  type RoomErrorPayload,
} from "@blackbox/shared";
import type { RoomEngine } from "./RoomEngine.js";

const BOT_CALLSIGNS = [
  "Bot_Alpha",
  "Bot_Beta",
  "Bot_Gamma",
  "Bot_Delta",
  "Bot_Echo",
  "Bot_Foxtrot",
  "Bot_Ghost",
  "Bot_Helix",
  "Bot_Ion",
  "Bot_Jolt",
] as const;

const DEFAULT_TARGET_LOBBY_SIZE = 8;

interface BotBrain {
  holdStartedAt: number | null;
  nextHoldAt: number;
  targetReleaseHeat: number;
  targetCoolHeat: number;
  saboteurCycle: "BLEND" | "SIPHON";
  targetHoldMs: number;
  lastSeenSurgeId: number | null;
  plannedSurgeTapAt: number | null;
  nextRogueTapCheckAt: number;
  plannedRelayTapAt: number | null;
  nextRelayCheckAt: number;
}

type BotVotePlan =
  | { action: "VOTE"; targetPlayerId: string; submitted: boolean }
  | { action: "SKIP"; submitted: boolean };

export type SpawnBotsResult =
  | { ok: true; addedCount: number; totalPlayers: number }
  | { ok: false; error: RoomErrorPayload };

export type ClearBotsResult =
  | { ok: true; removedCount: number }
  | { ok: false; error: RoomErrorPayload };

/**
 * Pure TypeScript Dev Bot Simulator (ZERO Socket.IO imports).
 *
 * Drives bot players strictly through the exact same RoomEngine methods
 * used by real mobile clients (confirmRolePeek, handleHoldStart,
 * handleHoldEnd, handlePlayerTap).
 */
export class BotSimulator {
  private readonly engine: RoomEngine;
  private readonly briefingTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly voteTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly votePlans = new Map<string, BotVotePlan>();
  private lastVoteSpotlightIndex = -1;
  private readonly brains = new Map<string, BotBrain>();
  private lastPhase: GamePhase["phase"] = "LOBBY";
  private destroyed = false;

  constructor(engine: RoomEngine) {
    this.engine = engine;
  }

  public spawnBots(requestedCount?: number): SpawnBotsResult {
    if (this.engine.getPhaseName() !== "LOBBY") {
      return {
        ok: false,
        error: {
          code: "INVALID_PHASE",
          message: "Dev bots can only be spawned in the lobby.",
        },
      };
    }

    const currentCount = this.engine.getPlayerCount();
    const remainingCapacity = MAX_PLAYERS - currentCount;

    if (remainingCapacity <= 0) {
      return {
        ok: false,
        error: {
          code: "ROOM_FULL",
          message: `Room is already at max capacity (${MAX_PLAYERS}/${MAX_PLAYERS}).`,
        },
      };
    }

    let toSpawn: number;
    if (typeof requestedCount === "number" && Number.isFinite(requestedCount)) {
      toSpawn = Math.min(Math.max(1, Math.floor(requestedCount)), remainingCapacity);
    } else if (currentCount < DEFAULT_TARGET_LOBBY_SIZE) {
      toSpawn = DEFAULT_TARGET_LOBBY_SIZE - currentCount;
    } else {
      toSpawn = remainingCapacity;
    }

    let addedCount = 0;
    for (let i = 0; i < toSpawn; i += 1) {
      const name = this.pickAvailableBotName();
      const result = this.engine.addBotPlayer(name);
      if (result.ok) {
        addedCount += 1;
      }
    }

    return {
      ok: true,
      addedCount,
      totalPlayers: this.engine.getPlayerCount(),
    };
  }

  public clearBots(): ClearBotsResult {
    this.clearTimersAndBrains();
    return this.engine.clearBotPlayers();
  }

  /**
   * Called whenever RoomEngine emits PUBLIC_STATE (phase transitions + 10 Hz crisis ticks).
   */
  public onPublicState(state: GamePhase): void {
    if (this.destroyed) {
      return;
    }

    const phaseChanged = state.phase !== this.lastPhase;
    this.lastPhase = state.phase;

    if (phaseChanged) {
      if (state.phase === "ROLE_BRIEFING") {
        this.clearTimersAndBrains();
        this.scheduleBriefingConfirmations();
        return;
      }

      if (state.phase === "CRISIS_ACTIVE") {
        this.clearTimersAndBrains();
        this.initCrisisBrains(Date.now());
        this.stepCrisis(state);
        return;
      }

      if (state.phase === "LOCKOUT_VOTE") {
        this.clearTimersAndBrains();
        this.initLockoutVote(state);
        this.stepVoteSpotlight(state);
        return;
      }

      // Leaving active phases (LOBBY, CRISIS_COUNTDOWN, BLACKBOX_REPORT, EJECTION_RESULT, GAME_OVER)
      this.clearTimersAndBrains();
      return;
    }

    if (state.phase === "CRISIS_ACTIVE") {
      this.stepCrisis(state);
    } else if (state.phase === "LOCKOUT_VOTE") {
      this.stepVoteSpotlight(state);
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.clearTimersAndBrains();
  }

  // --- Internal AI Drivers ---

  private scheduleBriefingConfirmations(): void {
    const botIds = this.engine.getBotPlayerIds();
    for (const botId of botIds) {
      const delayMs = randomInt(500, 2501);
      const timer = setTimeout(() => {
        this.briefingTimers.delete(botId);
        if (!this.destroyed && this.engine.getPhaseName() === "ROLE_BRIEFING") {
          this.engine.confirmRolePeek(botId);
        }
      }, delayMs);
      this.briefingTimers.set(botId, timer);
    }
  }

  private initCrisisBrains(now: number): void {
    const botIds = this.engine.getBotPlayerIds();
    for (const botId of botIds) {
      this.brains.set(botId, {
        holdStartedAt: null,
        nextHoldAt: now + randomInt(300, 1800),
        targetReleaseHeat: this.pickOperatorReleaseHeat(),
        targetCoolHeat: randomInt(10, 35),
        saboteurCycle: randomInt(0, 100) < 45 ? "SIPHON" : "BLEND",
        targetHoldMs: randomInt(1200, 1750),
        lastSeenSurgeId: null,
        plannedSurgeTapAt: null,
        nextRogueTapCheckAt: now + randomInt(4000, 9000),
        plannedRelayTapAt: null,
        nextRelayCheckAt: now + randomInt(4000, 9500),
      });
    }
  }

  private stepCrisis(
    state: Extract<GamePhase, { phase: "CRISIS_ACTIVE" }>
  ): void {
    const now = Date.now();
    const aliveCount = Math.max(
      1,
      state.players.filter((p) => p.isAlive).length
    );

    for (const botId of this.engine.getBotPlayerIds()) {
      if (this.engine.getPhaseName() !== "CRISIS_ACTIVE") {
        return;
      }

      const personal = this.engine.getPersonalState(botId, now);
      const roleInfo = this.engine.getPrivateRole(botId);
      if (!personal || !roleInfo) {
        continue;
      }

      let brain = this.brains.get(botId);
      if (!brain) {
        brain = {
          holdStartedAt: null,
          nextHoldAt: now + randomInt(300, 1400),
          targetReleaseHeat: this.pickOperatorReleaseHeat(),
          targetCoolHeat: randomInt(10, 35),
          saboteurCycle: "BLEND",
          targetHoldMs: 1500,
          lastSeenSurgeId: null,
          plannedSurgeTapAt: null,
          nextRogueTapCheckAt: now + randomInt(4000, 9000),
          plannedRelayTapAt: null,
          nextRelayCheckAt: now + randomInt(4000, 9500),
        };
        this.brains.set(botId, brain);
      }

      // Ejected bot Backup Relay behavior (1 tap per Crisis round)
      if (!personal.isAlive) {
        if (!personal.relayChargeAvailable) {
          brain.plannedRelayTapAt = null;
          continue;
        }

        if (state.activeSurge !== null) {
          if (brain.lastSeenSurgeId !== state.activeSurge.id) {
            brain.lastSeenSurgeId = state.activeSurge.id;
            if (randomInt(0, 100) < 45) {
              brain.plannedRelayTapAt = now + randomInt(600, 2300);
            }
          }
        } else if (
          brain.plannedRelayTapAt === null &&
          state.activeChannelCount >= 2 &&
          now >= brain.nextRelayCheckAt
        ) {
          brain.nextRelayCheckAt = now + randomInt(3500, 7000);
          if (randomInt(0, 100) < 30) {
            brain.plannedRelayTapAt = now + randomInt(200, 900);
          }
        }

        if (brain.plannedRelayTapAt !== null && now >= brain.plannedRelayTapAt) {
          brain.plannedRelayTapAt = null;
          this.engine.handlePlayerTap(botId);
        }
        continue;
      }

      // Locked out after overheat -> wait until lockout clears
      if (personal.lockedUntil !== null && now < personal.lockedUntil) {
        brain.holdStartedAt = null;
        brain.plannedSurgeTapAt = null;
        brain.nextHoldAt = Math.max(
          brain.nextHoldAt,
          personal.lockedUntil + randomInt(400, 1100)
        );
        continue;
      }

      // 1. Glitch Surge handling (staggered, non-overloading reaction rates)
      if (state.activeSurge !== null) {
        if (brain.lastSeenSurgeId !== state.activeSurge.id) {
          brain.lastSeenSurgeId = state.activeSurge.id;
          const reactProb =
            roleInfo.role === "OPERATOR"
              ? Math.min(0.4, 1.8 / aliveCount)
              : Math.min(0.25, 1.1 / aliveCount);
          const willReact = randomInt(0, 1000) < Math.round(reactProb * 1000);
          brain.plannedSurgeTapAt = willReact
            ? now + randomInt(550, 2600)
            : null;
        }

        if (brain.plannedSurgeTapAt !== null && now >= brain.plannedSurgeTapAt) {
          brain.plannedSurgeTapAt = null;
          if (personal.isHolding) {
            this.engine.handleHoldEnd(botId);
            brain.holdStartedAt = null;
            brain.nextHoldAt = now + randomInt(400, 900);
          }
          this.engine.handlePlayerTap(botId);
          continue;
        }
      } else {
        brain.plannedSurgeTapAt = null;

        // 2. Saboteur Rogue Tap during calm windows when off cooldown
        if (
          roleInfo.role === "SABOTEUR" &&
          !personal.isHolding &&
          (personal.rogueTapReadyAt === null || now >= personal.rogueTapReadyAt) &&
          state.activeChannelCount >= 2 &&
          now >= brain.nextRogueTapCheckAt
        ) {
          brain.nextRogueTapCheckAt = now + randomInt(2500, 5000);
          if (randomInt(0, 100) < 35) {
            this.engine.handlePlayerTap(botId);
            brain.nextHoldAt = now + randomInt(500, 1200);
            continue;
          }
        }
      }

      // 3. Natural Hold / Release cycles
      if (personal.isHolding) {
        const holdElapsedMs =
          brain.holdStartedAt !== null ? now - brain.holdStartedAt : 0;

        if (roleInfo.role === "OPERATOR") {
          if (personal.heat >= brain.targetReleaseHeat) {
            this.engine.handleHoldEnd(botId);
            brain.holdStartedAt = null;
            brain.targetCoolHeat = randomInt(10, 35);
            brain.nextHoldAt = now + randomInt(800, 2200);
          }
        } else {
          // SABOTEUR: either blend (< 1.8s) or siphon (3.5s–4.5s total hold)
          const shouldRelease =
            brain.saboteurCycle === "BLEND"
              ? holdElapsedMs >= brain.targetHoldMs || personal.heat >= 85
              : holdElapsedMs >= brain.targetHoldMs || personal.heat >= 94;

          if (shouldRelease) {
            this.engine.handleHoldEnd(botId);
            brain.holdStartedAt = null;
            brain.targetCoolHeat = randomInt(10, 30);
            brain.nextHoldAt = now + randomInt(900, 2200);
          }
        }
      } else if (now >= brain.nextHoldAt && personal.heat <= brain.targetCoolHeat) {
        if (roleInfo.role === "OPERATOR") {
          brain.targetReleaseHeat = this.pickOperatorReleaseHeat();
        } else {
          brain.saboteurCycle = randomInt(0, 100) < 45 ? "SIPHON" : "BLEND";
          brain.targetHoldMs =
            brain.saboteurCycle === "SIPHON"
              ? randomInt(3500, 4501)
              : randomInt(1100, 1751);
        }

        this.engine.handleHoldStart(botId);
        brain.holdStartedAt = now;
      }
    }
  }

  private pickOperatorReleaseHeat(): number {
    // ~10% of cycles push to overheat like real human players
    if (randomInt(0, 100) < 10) {
      return 105;
    }
    return randomInt(70, 91);
  }

  private pickAvailableBotName(): string {
    for (const candidate of BOT_CALLSIGNS) {
      if (!this.engine.hasPlayerName(candidate)) {
        return candidate;
      }
    }
    let idx = 1;
    while (this.engine.hasPlayerName(`Bot_${idx}`)) {
      idx += 1;
    }
    return `Bot_${idx}`;
  }

  private initLockoutVote(
    state: Extract<GamePhase, { phase: "LOCKOUT_VOTE" }>
  ): void {
    const alivePlayers = state.players.filter((p) => p.isAlive);
    const sweepDurationMs = Math.max(
      LOCKOUT_VOTE_PER_PLAYER_MS,
      state.spotlightOrder.length * LOCKOUT_VOTE_PER_PLAYER_MS
    );

    for (const botId of this.engine.getBotPlayerIds()) {
      const personal = this.engine.getPersonalState(botId);
      const roleInfo = this.engine.getPrivateRole(botId);
      if (!personal || !personal.isAlive || !roleInfo) {
        continue;
      }

      const otherAlive = alivePlayers.filter((p) => p.id !== botId);
      if (otherAlive.length === 0 || randomInt(0, 100) < 25) {
        this.votePlans.set(botId, { action: "SKIP", submitted: false });
        const maxSkipDelay = Math.max(1600, Math.min(6000, sweepDurationMs - 400));
        const skipDelayMs = randomInt(1500, maxSkipDelay + 1);
        const timer = setTimeout(() => {
          this.voteTimers.delete(botId);
          const plan = this.votePlans.get(botId);
          if (
            this.destroyed ||
            !plan ||
            plan.submitted ||
            this.engine.getPhaseName() !== "LOCKOUT_VOTE"
          ) {
            return;
          }
          plan.submitted = true;
          this.engine.handleSkipVote(botId);
        }, skipDelayMs);
        this.voteTimers.set(botId, timer);
        continue;
      }

      // Saboteurs prefer voting Operators (avoiding fellow Saboteurs listed in allyNames)
      let candidates = otherAlive;
      if (roleInfo.role === "SABOTEUR" && roleInfo.allyNames.length > 0) {
        const allySet = new Set(roleInfo.allyNames);
        const operators = otherAlive.filter((p) => !allySet.has(p.name));
        if (operators.length > 0) {
          candidates = operators;
        }
      }

      const chosen = candidates[randomInt(0, candidates.length)]!;
      this.votePlans.set(botId, {
        action: "VOTE",
        targetPlayerId: chosen.id,
        submitted: false,
      });
    }
  }

  private stepVoteSpotlight(
    state: Extract<GamePhase, { phase: "LOCKOUT_VOTE" }>
  ): void {
    if (state.isTallying) {
      this.clearVoteTimers();
      return;
    }

    if (state.currentIndex === this.lastVoteSpotlightIndex) {
      return;
    }
    this.lastVoteSpotlightIndex = state.currentIndex;

    const currentSpotlightId = state.spotlightOrder[state.currentIndex];
    if (!currentSpotlightId) {
      return;
    }

    for (const [botId, plan] of this.votePlans.entries()) {
      if (
        plan.action !== "VOTE" ||
        plan.submitted ||
        plan.targetPlayerId !== currentSpotlightId
      ) {
        continue;
      }

      const delayMs = randomInt(350, 1450);
      const timer = setTimeout(() => {
        this.voteTimers.delete(botId);
        if (
          this.destroyed ||
          plan.submitted ||
          this.engine.getPhaseName() !== "LOCKOUT_VOTE"
        ) {
          return;
        }
        plan.submitted = true;
        this.engine.handleCastVote(botId, currentSpotlightId);
      }, delayMs);
      this.voteTimers.set(botId, timer);
    }
  }

  private clearVoteTimers(): void {
    for (const timer of this.voteTimers.values()) {
      clearTimeout(timer);
    }
    this.voteTimers.clear();
  }

  private clearTimersAndBrains(): void {
    for (const timer of this.briefingTimers.values()) {
      clearTimeout(timer);
    }
    this.briefingTimers.clear();
    this.clearVoteTimers();
    this.votePlans.clear();
    this.lastVoteSpotlightIndex = -1;
    this.brains.clear();
  }
}
