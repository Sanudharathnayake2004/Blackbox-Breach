"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  EJECTION_RESULT_DURATION_MS,
  EJECTION_SUSPENSE_MS,
  type GamePhase,
} from "@blackbox/shared";
import {
  getHostAudioEngine,
  type HostAudioStateSnapshot,
} from "@/lib/hostAudio";

export interface UseHostAudioResult {
  isUnlocked: boolean;
  isMuted: boolean;
  unlock: () => Promise<boolean>;
  toggleMute: () => void;
  playTelemetryBlip: () => void;
}

/**
 * Host TV-only procedural audio driver.
 * Maps GamePhase transitions and 10 Hz stability updates into HostAudioEngine cues
 * without spamming sound effects on high-frequency re-renders.
 */
export function useHostAudio(
  gameState: GamePhase | null,
  nowMs: number
): UseHostAudioResult {
  const [audioState, setAudioState] = useState<HostAudioStateSnapshot>(() =>
    getHostAudioEngine().getSnapshot()
  );

  const prevPhaseRef = useRef<GamePhase["phase"] | null>(null);
  const prevCountdownKeyRef = useRef<string | null>(null);
  const prevSurgeIdRef = useRef<number | null>(null);
  const prevSpotlightKeyRef = useRef<string | null>(null);
  const prevVotesLockedRef = useRef<number>(0);
  const ejectionRevealedRef = useRef<boolean>(false);

  // Subscribe to unlock / mute state changes and clean up continuous audio on unmount
  useEffect(() => {
    const engine = getHostAudioEngine();
    setAudioState(engine.getSnapshot());
    const unsubscribe = engine.subscribe(setAudioState);

    return () => {
      unsubscribe();
      engine.stopAllContinuous(false);
    };
  }, []);

  const unlock = useCallback(async () => {
    return getHostAudioEngine().unlock();
  }, []);

  const toggleMute = useCallback(() => {
    const engine = getHostAudioEngine();
    if (!engine.isUnlocked) {
      void engine.unlock();
      return;
    }
    engine.toggleMute();
  }, []);

  const playTelemetryBlip = useCallback(() => {
    getHostAudioEngine().playTelemetryBlip();
  }, []);

  // Main transition & continuous-synth driver
  useEffect(() => {
    const engine = getHostAudioEngine();
    const phase = gameState?.phase ?? null;
    const prevPhase = prevPhaseRef.current;

    // 1. Stop continuous nodes the instant their owning phase exits
    if (phase !== "CRISIS_ACTIVE") {
      engine.stopReactorHum(false);
      prevSurgeIdRef.current = null;
    }
    if (phase !== "EJECTION_RESULT") {
      engine.stopEjectionSuspense(false);
      ejectionRevealedRef.current = false;
    }
    if (phase !== "CRISIS_COUNTDOWN") {
      prevCountdownKeyRef.current = null;
    }
    if (phase !== "LOCKOUT_VOTE") {
      prevSpotlightKeyRef.current = null;
      prevVotesLockedRef.current = 0;
    }

    if (!gameState) {
      prevPhaseRef.current = null;
      return;
    }

    // 2. Phase-specific transition and live cues
    switch (gameState.phase) {
      case "CRISIS_COUNTDOWN": {
        const remainingMs = Math.max(0, gameState.endsAt - nowMs);
        const countNum = Math.max(1, Math.min(3, Math.ceil(remainingMs / 1000)));
        const countdownKey = `${gameState.round}:${countNum}`;
        if (countdownKey !== prevCountdownKeyRef.current) {
          prevCountdownKeyRef.current = countdownKey;
          engine.playCountdownBeep(countNum);
        }
        break;
      }

      case "CRISIS_ACTIVE": {
        if (prevPhase !== "CRISIS_ACTIVE") {
          if (prevPhase !== null) {
            engine.playCrisisStartChord();
          }
          engine.startReactorHum(gameState.stability);
        } else if (audioState.isUnlocked) {
          // Continuously modulate hum pitch, filter cutoff, and LFO pulse at 10 Hz
          // (Also auto-starts the hum if Host clicked "CLICK TO ENABLE AUDIO" mid-crisis)
          engine.updateReactorHum(gameState.stability);
        }

        // Glitch Surge alert fires exactly once per unique surge id
        if (gameState.activeSurge) {
          if (gameState.activeSurge.id !== prevSurgeIdRef.current) {
            prevSurgeIdRef.current = gameState.activeSurge.id;
            engine.playGlitchSurgeAlert();
          }
        } else {
          prevSurgeIdRef.current = null;
        }
        break;
      }

      case "BLACKBOX_REPORT": {
        if (prevPhase !== "BLACKBOX_REPORT" && prevPhase !== null) {
          engine.playRoundEndStinger(gameState.roundOutcome);
        }
        break;
      }

      case "LOCKOUT_VOTE": {
        if (prevPhase !== "LOCKOUT_VOTE") {
          prevVotesLockedRef.current = gameState.votesLockedCount;
          prevSpotlightKeyRef.current = null;
        }

        if (!gameState.isTallying) {
          const spotlightKey = `${gameState.round}:${gameState.currentIndex}`;
          if (spotlightKey !== prevSpotlightKeyRef.current) {
            prevSpotlightKeyRef.current = spotlightKey;
            engine.playSpotlightTick();
          }
        }

        if (gameState.votesLockedCount > prevVotesLockedRef.current) {
          prevVotesLockedRef.current = gameState.votesLockedCount;
          engine.playVoteLockClick();
        }
        break;
      }

      case "EJECTION_RESULT": {
        const remainingMs = Math.max(0, gameState.endsAt - nowMs);
        const suspenseCutoffMs =
          EJECTION_RESULT_DURATION_MS - EJECTION_SUSPENSE_MS;
        const inSuspense = remainingMs > suspenseCutoffMs;

        if (prevPhase !== "EJECTION_RESULT") {
          ejectionRevealedRef.current = !inSuspense;
          if (inSuspense) {
            const suspenseRemainingSec = Math.max(
              0.4,
              (remainingMs - suspenseCutoffMs) / 1000
            );
            engine.startEjectionSuspense(suspenseRemainingSec);
          }
        } else if (!inSuspense && !ejectionRevealedRef.current) {
          ejectionRevealedRef.current = true;
          engine.playEjectionReveal(gameState.ejectedRole);
        }
        break;
      }

      case "GAME_OVER": {
        if (prevPhase !== "GAME_OVER" && prevPhase !== null) {
          engine.playMatchEnd(gameState.winner);
        }
        break;
      }

      default:
        break;
    }

    prevPhaseRef.current = phase;
  }, [gameState, nowMs, audioState.isUnlocked]);

  return {
    isUnlocked: audioState.isUnlocked,
    isMuted: audioState.isMuted,
    unlock,
    toggleMute,
    playTelemetryBlip,
  };
}
