"use client";

import {
  type PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  SKIP_VOTE_HOLD_MS,
  TAP_HOLD_CUTOFF_MS,
  type GamePhase,
} from "@blackbox/shared";
import { useHaptics } from "@/hooks/useHaptics";
import { StealthViewport } from "./StealthViewport";

export interface VoteControllerProps {
  roomCode: string;
  playerId: string;
  isAlive: boolean;
  socketConnected: boolean;
  state: Extract<GamePhase, { phase: "LOCKOUT_VOTE" }>;
  onCastVote: (targetPlayerId: string) => void;
  onSkipVote: () => void;
}

type VoteLockStatus = "OPEN" | "VOTED" | "SKIPPED";

/**
 * Full-viewport (100dvh) stealth 1-button voting controller for `LOCKOUT_VOTE`.
 * - Matte `#0A0B0E` background, `#6B7280` max muted text, zero bright flashes
 * - Quick Tap (< 300ms): votes for the currently spotlighted player (ignored if self)
 * - Hold (1500ms): fills dim ring, emits SKIP_VOTE, locks screen
 * - Single-finger locked with full cleanup on pointerup/pointercancel/blur/unmount
 */
export function VoteController({
  playerId,
  isAlive,
  socketConnected,
  state,
  onCastVote,
  onSkipVote,
}: VoteControllerProps) {
  const { vibrate } = useHaptics();

  const [voteStatus, setVoteStatus] = useState<VoteLockStatus>("OPEN");
  const [isHolding, setIsHolding] = useState(false);
  const [skipProgress, setSkipProgress] = useState(0);

  const activePointerIdRef = useRef<number | null>(null);
  const captureElementRef = useRef<HTMLElement | null>(null);
  const pressStartMsRef = useRef<number>(0);
  const downSpotlightIdRef = useRef<string | null>(null);
  const skipTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lockedRef = useRef<boolean>(false);

  const currentSpotlightId = !state.isTallying
    ? state.spotlightOrder[state.currentIndex] ?? null
    : null;

  const currentSpotlightPlayer = useMemo(() => {
    if (!currentSpotlightId) return null;
    return state.players.find((p) => p.id === currentSpotlightId) ?? null;
  }, [currentSpotlightId, state.players]);

  const isOwnSpotlight =
    currentSpotlightId !== null && currentSpotlightId === playerId;

  const latestRef = useRef({
    onCastVote,
    onSkipVote,
    vibrate,
    playerId,
    currentSpotlightId,
  });
  latestRef.current = {
    onCastVote,
    onSkipVote,
    vibrate,
    playerId,
    currentSpotlightId,
  };

  const stopTimers = useCallback(() => {
    if (skipTimeoutRef.current !== null) {
      clearTimeout(skipTimeoutRef.current);
      skipTimeoutRef.current = null;
    }
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  const cancelActivePress = useCallback(() => {
    stopTimers();

    const el = captureElementRef.current;
    const pointerId = activePointerIdRef.current;
    captureElementRef.current = null;
    activePointerIdRef.current = null;
    downSpotlightIdRef.current = null;

    if (el && pointerId !== null) {
      try {
        if (el.hasPointerCapture(pointerId)) {
          el.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore capture release errors.
      }
    }

    setIsHolding(false);
    setSkipProgress(0);
  }, [stopTimers]);

  // Reset local vote lock when entering a new voting round.
  useEffect(() => {
    cancelActivePress();
    lockedRef.current = false;
    setVoteStatus("OPEN");
  }, [state.round, cancelActivePress]);

  // Abort active gesture if tallying starts or socket disconnects.
  useEffect(() => {
    if (state.isTallying || !socketConnected || !isAlive) {
      cancelActivePress();
    }
  }, [state.isTallying, socketConnected, isAlive, cancelActivePress]);

  // Global safety cleanup on blur / visibilitychange / unmount.
  useEffect(() => {
    const handleAbort = () => {
      cancelActivePress();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        cancelActivePress();
      }
    };

    window.addEventListener("blur", handleAbort);
    window.addEventListener("pagehide", handleAbort);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("blur", handleAbort);
      window.removeEventListener("pagehide", handleAbort);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stopTimers();
    };
  }, [cancelActivePress, stopTimers]);

  const triggerSkipVote = useCallback(() => {
    if (lockedRef.current || activePointerIdRef.current === null) {
      return;
    }
    lockedRef.current = true;
    cancelActivePress();
    setVoteStatus("SKIPPED");
    latestRef.current.vibrate(25);
    latestRef.current.onSkipVote();
  }, [cancelActivePress]);

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      if (
        !isAlive ||
        !socketConnected ||
        state.isTallying ||
        lockedRef.current ||
        activePointerIdRef.current !== null
      ) {
        return;
      }

      const pointerId = event.pointerId;
      activePointerIdRef.current = pointerId;
      captureElementRef.current = event.currentTarget;
      pressStartMsRef.current = performance.now();
      downSpotlightIdRef.current = latestRef.current.currentSpotlightId;

      try {
        event.currentTarget.setPointerCapture(pointerId);
      } catch {
        // Ignore capture errors.
      }

      setIsHolding(true);
      setSkipProgress(0);

      skipTimeoutRef.current = setTimeout(() => {
        triggerSkipVote();
      }, SKIP_VOTE_HOLD_MS);

      const step = (now: number) => {
        if (activePointerIdRef.current !== pointerId || lockedRef.current) {
          return;
        }
        const elapsed = now - pressStartMsRef.current;
        const ratio = Math.min(1, Math.max(0, elapsed / SKIP_VOTE_HOLD_MS));
        setSkipProgress(ratio);

        if (ratio >= 1) {
          triggerSkipVote();
          return;
        }
        rafIdRef.current = requestAnimationFrame(step);
      };

      rafIdRef.current = requestAnimationFrame(step);
    },
    [isAlive, socketConnected, state.isTallying, triggerSkipVote]
  );

  const handlePointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerId !== activePointerIdRef.current) {
        return;
      }
      event.preventDefault();

      const elapsed = performance.now() - pressStartMsRef.current;
      const targetId =
        downSpotlightIdRef.current ?? latestRef.current.currentSpotlightId;

      cancelActivePress();

      if (
        !lockedRef.current &&
        elapsed < TAP_HOLD_CUTOFF_MS &&
        targetId !== null &&
        targetId !== latestRef.current.playerId
      ) {
        lockedRef.current = true;
        setVoteStatus("VOTED");
        latestRef.current.vibrate(20);
        latestRef.current.onCastVote(targetId);
      }
    },
    [cancelActivePress]
  );

  const handlePointerCancel = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerId !== activePointerIdRef.current) {
        return;
      }
      cancelActivePress();
    },
    [cancelActivePress]
  );

  // --- Ejected Player: Non-interactive Backup Relay Pad ---
  if (!isAlive) {
    return (
      <StealthViewport
        data-testid="vote-backup-relay-screen"
        onPointerDown={(e) => e.preventDefault()}
        className="flex flex-col items-center justify-center px-8 text-center"
      >
        <p className="pointer-events-none font-mono text-[11px] uppercase tracking-[0.26em] text-[#2A2F3A]">
          LOCKOUT VOTE · ROUND {state.round}
        </p>
        <p className="pointer-events-none mt-6 font-mono text-sm uppercase tracking-[0.24em] text-[#4A5264]">
          BACKUP RELAY — NO VOTE
        </p>
      </StealthViewport>
    );
  }

  // --- Locked-in or Tallying State ---
  if (voteStatus !== "OPEN" || state.isTallying) {
    const label =
      voteStatus === "VOTED"
        ? "VOTE LOCKED"
        : voteStatus === "SKIPPED"
          ? "SKIP VOTE LOCKED"
          : "TALLYING VOTES...";

    return (
      <StealthViewport
        data-testid="vote-locked-screen"
        data-vote-status={voteStatus}
        onPointerDown={(e) => e.preventDefault()}
        className="flex flex-col items-center justify-center px-8 text-center"
      >
        <div className="pointer-events-none flex h-36 w-36 items-center justify-center rounded-full border border-[#2A2F3A]">
          <span className="h-2.5 w-2.5 rounded-full bg-[#4A5264]" />
        </div>
        <p
          data-testid="vote-locked-label"
          className="pointer-events-none mt-8 font-mono text-sm font-semibold uppercase tracking-[0.24em] text-[#6B7280]"
        >
          {label}
        </p>
        <p className="pointer-events-none mt-3 font-mono text-[11px] uppercase tracking-[0.22em] text-[#3A4150]">
          EYES ON HOST TV
        </p>
      </StealthViewport>
    );
  }

  // --- Active Sweeping Vote Pad ---
  const ringSize = 212;
  const strokeWidth = 3;
  const radius = (ringSize - strokeWidth * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - skipProgress);

  return (
    <StealthViewport
      role="button"
      tabIndex={0}
      aria-label="Lockout Vote Pad: Tap to vote spotlighted player, hold 1.5 seconds to skip"
      data-testid="vote-stealth-pad"
      data-own-spotlight={isOwnSpotlight ? "true" : "false"}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handlePointerCancel}
      className="flex cursor-pointer flex-col items-center justify-center px-6 text-center"
    >
      <p className="pointer-events-none mb-8 font-mono text-[11px] uppercase tracking-[0.26em] text-[#3A4150]">
        CURRENT SPOTLIGHT
      </p>

      {/* Dim Ring for 1.5s Skip Hold + Muted Spotlight Name */}
      <div className="pointer-events-none relative flex h-[212px] w-[212px] items-center justify-center">
        <svg
          width={ringSize}
          height={ringSize}
          viewBox={`0 0 ${ringSize} ${ringSize}`}
          className="absolute inset-0 -rotate-90"
          aria-hidden="true"
        >
          <circle
            cx={ringSize / 2}
            cy={ringSize / 2}
            r={radius}
            fill="none"
            stroke="#1A1E27"
            strokeWidth={strokeWidth}
          />
          {isHolding && (
            <circle
              cx={ringSize / 2}
              cy={ringSize / 2}
              r={radius}
              fill="none"
              stroke="#3E4656"
              strokeWidth={strokeWidth}
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="butt"
            />
          )}
        </svg>

        <div className="z-10 flex max-w-[176px] flex-col items-center px-2">
          <span
            data-testid="vote-spotlight-name"
            className="w-full truncate font-mono text-xl font-bold tracking-[0.08em] text-[#6B7280]"
          >
            {currentSpotlightPlayer?.name ?? "..."}
          </span>
          {isHolding && (
            <span className="mt-2 font-mono text-[10px] uppercase tracking-[0.22em] text-[#4A5264]">
              HOLDING TO SKIP...
            </span>
          )}
        </div>
      </div>

      <p
        data-testid="vote-instruction-label"
        className="pointer-events-none mt-8 max-w-xs font-mono text-xs uppercase leading-relaxed tracking-[0.2em] text-[#4A5264]"
      >
        {!socketConnected
          ? "RECONNECTING..."
          : isOwnSpotlight
            ? "YOUR SPOTLIGHT — HOLD 1.5s TO SKIP"
            : "TAP TO VOTE · HOLD 1.5s TO SKIP"}
      </p>
    </StealthViewport>
  );
}
