"use client";

import {
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type {
  PlayerPersonalState,
  PrivateRolePayload,
} from "@blackbox/shared";
import { useHaptics } from "@/hooks/useHaptics";
import { type TapRipple, useOneButtonTouch } from "@/hooks/useOneButtonTouch";
import { PerimeterHeatRing } from "./PerimeterHeatRing";
import { StealthViewport } from "./StealthViewport";

export interface CrisisControllerProps {
  privateRole: PrivateRolePayload | null;
  personalState: PlayerPersonalState | null;
  socketConnected: boolean;
  nowMs: number;
  onTap: () => void;
  onHoldStart: () => void;
  onHoldEnd: () => void;
}

const RELAY_RIPPLE_DURATION_MS = 120;

/**
 * Production full-viewport (100dvh) stealth 1-button controller for `CRISIS_ACTIVE`.
 *
 * Enforces the Anti-Peeking Identical Luminance Rule:
 * - Matte `#0A0B0E` background, `#2A2F3A` borders/glyphs, `#4A5264` max text
 * - Zero red/green/neon flashes on phones for both Operators and Saboteurs
 * - Subtle monochrome 120ms tap ripple identical for innocent taps & Rogue Taps
 * - Saboteur siphon feedback: tiny thumb-covered `▼` glyph + `[25, 40, 25]` double buzz
 * - Eyes-up heat feedback: Android threshold haptics (50%, 85%, 100% lockout)
 *   + thin `#2A2F3A`–`#525B70` SVG perimeter heat ring (iOS Safari fallback)
 */
export function CrisisController({
  privateRole,
  personalState,
  socketConnected,
  nowMs,
  onTap,
  onHoldStart,
  onHoldEnd,
}: CrisisControllerProps) {
  const { vibrate } = useHaptics();

  const isAlive = personalState?.isAlive ?? true;
  const heat = personalState?.heat ?? 0;
  const lockRemainingMs =
    personalState?.lockedUntil !== null &&
    personalState?.lockedUntil !== undefined
      ? Math.max(0, personalState.lockedUntil - nowMs)
      : 0;
  const isLockedOut = isAlive && lockRemainingMs > 0;
  const isSiphoning =
    isAlive &&
    !isLockedOut &&
    privateRole?.role === "SABOTEUR" &&
    (personalState?.isSiphoning ?? false);

  const touchDisabled = !isAlive || isLockedOut || !socketConnected;

  const { touchState, ripples, bind } = useOneButtonTouch({
    disabled: touchDisabled,
    onTap,
    onHoldStart,
    onHoldEnd,
  });

  // Backup Relay single-tap ripples (used when `isAlive === false`)
  const [relayRipples, setRelayRipples] = useState<TapRipple[]>([]);
  const relayRippleIdRef = useRef(0);
  const relayTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  useEffect(() => {
    const timers = relayTimersRef.current;
    return () => {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  // Single-shot threshold & transition haptics
  const prevHeatRef = useRef<number>(heat);
  const prevLockedOutRef = useRef<boolean>(isLockedOut);
  const prevSiphoningRef = useRef<boolean>(isSiphoning);

  useEffect(() => {
    const prevLocked = prevLockedOutRef.current;
    const prevHeat = prevHeatRef.current;

    prevLockedOutRef.current = isLockedOut;
    prevHeatRef.current = heat;

    if (!isAlive) {
      return;
    }

    // Overheat lockout entry takes haptic precedence (150ms rumble once).
    if (!prevLocked && isLockedOut) {
      vibrate(150);
      return;
    }

    if (isLockedOut) {
      return;
    }

    // Upward threshold crossings only
    if (prevHeat < 85 && heat >= 85) {
      vibrate([20, 30, 20]);
    } else if (prevHeat < 50 && heat >= 50) {
      vibrate(15);
    }
  }, [heat, isAlive, isLockedOut, vibrate]);

  useEffect(() => {
    const prevSiphoning = prevSiphoningRef.current;
    prevSiphoningRef.current = isSiphoning;

    if (!prevSiphoning && isSiphoning) {
      vibrate([25, 40, 25]);
    }
  }, [isSiphoning, vibrate]);

  const handleRelayPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      if (!socketConnected || !personalState?.relayChargeAvailable) {
        return;
      }

      vibrate(15);
      onTap();

      const nextId = relayRippleIdRef.current + 1;
      relayRippleIdRef.current = nextId;
      setRelayRipples((prev) => [
        ...prev.slice(-3),
        { id: nextId, x: event.clientX, y: event.clientY },
      ]);

      const timer = setTimeout(() => {
        relayTimersRef.current.delete(timer);
        setRelayRipples((prev) => prev.filter((r) => r.id !== nextId));
      }, RELAY_RIPPLE_DURATION_MS);
      relayTimersRef.current.add(timer);
    },
    [onTap, personalState?.relayChargeAvailable, socketConnected, vibrate]
  );

  // --- Backup Relay View (Ejected Player, UI Ready for Phase 5) ---
  if (!isAlive) {
    const hasCharge = personalState?.relayChargeAvailable ?? false;

    return (
      <StealthViewport
        role="button"
        tabIndex={0}
        aria-label={
          hasCharge
            ? "Backup Relay: Tap to clear surge or cool room"
            : "Backup Relay spent"
        }
        data-testid="backup-relay-pad"
        onPointerDown={handleRelayPointerDown}
        className="flex cursor-pointer flex-col items-center justify-center px-8 text-center"
      >
        {relayRipples.map((ripple) => (
          <span
            key={ripple.id}
            aria-hidden="true"
            style={{ left: ripple.x, top: ripple.y }}
            className="animate-stealth-ripple pointer-events-none fixed h-24 w-24 rounded-full border border-[#2A2F3A] bg-[#2A2F3A]/25"
          />
        ))}

        <div className="pointer-events-none flex h-32 w-32 items-center justify-center rounded-full border border-[#2A2F3A]">
          <span className="font-mono text-xs uppercase tracking-[0.24em] text-[#4A5264]">
            {hasCharge ? "RELAY" : "OFFLINE"}
          </span>
        </div>

        <p className="pointer-events-none mt-8 max-w-xs font-mono text-xs uppercase leading-relaxed tracking-[0.2em] text-[#4A5264]">
          {hasCharge
            ? "1 RELAY CHARGE LEFT — TAP TO CLEAR SURGE OR COOL ROOM"
            : "RELAY SPENT"}
        </p>
      </StealthViewport>
    );
  }

  // --- Active Alive Player 1-Button Stealth Controller ---
  const isHoldingActive =
    !isLockedOut && (touchState === "HOLDING" || (personalState?.isHolding ?? false));

  return (
    <StealthViewport
      role="button"
      tabIndex={0}
      aria-label="Crisis One-Button Stealth Controller"
      data-testid="crisis-stealth-pad"
      data-touch-state={isLockedOut ? "OVERHEATED" : touchState}
      data-holding={isHoldingActive ? "true" : "false"}
      data-siphoning={isSiphoning ? "true" : "false"}
      data-locked={isLockedOut ? "true" : "false"}
      {...bind}
      className={`flex cursor-pointer flex-col items-center justify-center px-6 text-center ${
        isLockedOut ? "stealth-hazard-stripes" : "bg-[#0A0B0E]"
      }`}
    >
      {/* Eyes-Up Thin Perimeter Heat Ring (iOS Safari fallback + peripheral cue) */}
      <PerimeterHeatRing heat={heat} isLockedOut={isLockedOut} />

      {/* 120ms Monochrome Tap Ripples (identical for Operators and Saboteurs) */}
      {ripples.map((ripple) => (
        <span
          key={ripple.id}
          aria-hidden="true"
          data-testid="stealth-tap-ripple"
          style={{ left: ripple.x, top: ripple.y }}
          className="animate-stealth-ripple pointer-events-none fixed z-10 h-24 w-24 rounded-full border border-[#2A2F3A] bg-[#2A2F3A]/30"
        />
      ))}

      {/* Minimal Matte Center Reticle — Identical Luminance for All Roles */}
      <div className="pointer-events-none z-10 flex flex-col items-center justify-center">
        <div className="flex h-36 w-36 items-center justify-center rounded-full border border-[#2A2F3A]">
          {isLockedOut ? (
            <span
              data-testid="lockout-countdown"
              className="font-mono text-sm font-semibold tabular-nums tracking-[0.18em] text-[#4A5264]"
            >
              LOCKED {(lockRemainingMs / 1000).toFixed(1)}s
            </span>
          ) : isSiphoning ? (
            /* Tiny thumb-sized glyph covered by player's thumb — zero color/luminance shift */
            <span
              data-testid="siphon-glyph"
              aria-label="Siphon active"
              className="font-mono text-base leading-none text-[#4A5264]"
            >
              ▼
            </span>
          ) : (
            <span
              aria-hidden="true"
              className={`h-2.5 w-2.5 rounded-full ${
                isHoldingActive ? "bg-[#4A5264]" : "bg-[#2A2F3A]"
              }`}
            />
          )}
        </div>

        <p
          data-testid="crisis-status-label"
          className="mt-8 font-mono text-xs uppercase tracking-[0.22em] text-[#4A5264]"
        >
          {!socketConnected
            ? "RECONNECTING..."
            : isLockedOut
              ? "THERMAL LOCKOUT"
              : isHoldingActive
                ? "CHANNEL OPEN"
                : "HOLD: CHANNEL / TAP: SURGE"}
        </p>
      </div>
    </StealthViewport>
  );
}
