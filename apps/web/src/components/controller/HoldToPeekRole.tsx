"use client";

import {
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { ROLE_PEEK_HOLD_MS, type PrivateRolePayload } from "@blackbox/shared";
import { useHaptics } from "@/hooks/useHaptics";
import { STEALTH_GESTURE_LOCK_STYLE } from "./StealthViewport";

export interface HoldToPeekRoleProps {
  privateRole: PrivateRolePayload | null;
  variant: "fullscreen" | "strip";
  confirmed?: boolean;
  onConfirmed?: () => void;
  disabled?: boolean;
  footerLabel?: string;
}

/**
 * Pitch-black 2-second hold-to-peek role reveal component.
 * - Single-finger locked via `activePointerId`
 * - Fills a dim ring/bar over `ROLE_PEEK_HOLD_MS` (2000ms)
 * - At 2000ms: buzzes 25ms, calls `onConfirmed` (once), reveals low-contrast role text
 * - Instant snap-back to pitch-black the millisecond pointer lifts, cancels, or blurs
 *   with ZERO fade-out lag.
 */
export function HoldToPeekRole({
  privateRole,
  variant,
  confirmed = false,
  onConfirmed,
  disabled = false,
  footerLabel,
}: HoldToPeekRoleProps) {
  const { vibrate } = useHaptics();

  const [isHolding, setIsHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const [revealed, setRevealed] = useState(false);

  const activePointerIdRef = useRef<number | null>(null);
  const captureElementRef = useRef<HTMLElement | null>(null);
  const startTimeRef = useRef<number>(0);
  const rafIdRef = useRef<number | null>(null);
  const revealTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealedRef = useRef<boolean>(false);
  const pendingConfirmRef = useRef<boolean>(false);
  const hasEmittedConfirmRef = useRef<boolean>(confirmed);

  const callbacksRef = useRef({ onConfirmed, vibrate });
  callbacksRef.current = { onConfirmed, vibrate };

  useEffect(() => {
    if (confirmed) {
      hasEmittedConfirmRef.current = true;
    }
  }, [confirmed]);

  const stopTimers = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (revealTimeoutRef.current !== null) {
      clearTimeout(revealTimeoutRef.current);
      revealTimeoutRef.current = null;
    }
  }, []);

  const snapBlack = useCallback(() => {
    stopTimers();

    const el = captureElementRef.current;
    const pointerId = activePointerIdRef.current;
    captureElementRef.current = null;
    activePointerIdRef.current = null;

    if (el && pointerId !== null) {
      try {
        if (el.hasPointerCapture(pointerId)) {
          el.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore capture release errors.
      }
    }

    const shouldConfirm =
      pendingConfirmRef.current && !hasEmittedConfirmRef.current;
    pendingConfirmRef.current = false;

    revealedRef.current = false;
    setIsHolding(false);
    setProgress(0);
    setRevealed(false);

    if (shouldConfirm) {
      hasEmittedConfirmRef.current = true;
      callbacksRef.current.onConfirmed?.();
    }
  }, [stopTimers]);

  const triggerReveal = useCallback(() => {
    if (revealedRef.current || activePointerIdRef.current === null) {
      return;
    }

    stopTimers();
    revealedRef.current = true;
    setProgress(1);
    setRevealed(true);
    callbacksRef.current.vibrate(25);

    if (!hasEmittedConfirmRef.current) {
      pendingConfirmRef.current = true;
    }
  }, [stopTimers]);

  useEffect(() => {
    if (disabled) {
      snapBlack();
    }
  }, [disabled, snapBlack]);

  useEffect(() => {
    const handleBlur = () => {
      snapBlack();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        snapBlack();
      }
    };

    window.addEventListener("blur", handleBlur);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("blur", handleBlur);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      stopTimers();
    };
  }, [snapBlack, stopTimers]);

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      event.preventDefault();

      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }

      if (disabled || activePointerIdRef.current !== null) {
        return;
      }

      const pointerId = event.pointerId;
      activePointerIdRef.current = pointerId;
      captureElementRef.current = event.currentTarget;
      revealedRef.current = false;
      startTimeRef.current = performance.now();

      try {
        event.currentTarget.setPointerCapture(pointerId);
      } catch {
        // Ignore capture errors on unsupported targets.
      }

      setIsHolding(true);
      setRevealed(false);
      setProgress(0);

      // Guaranteed timer fallback in case rAF is throttled.
      revealTimeoutRef.current = setTimeout(() => {
        triggerReveal();
      }, ROLE_PEEK_HOLD_MS);

      const step = (now: number) => {
        if (activePointerIdRef.current !== pointerId || revealedRef.current) {
          return;
        }
        const elapsed = now - startTimeRef.current;
        const ratio = Math.min(1, Math.max(0, elapsed / ROLE_PEEK_HOLD_MS));
        setProgress(ratio);

        if (ratio >= 1) {
          triggerReveal();
          return;
        }
        rafIdRef.current = requestAnimationFrame(step);
      };

      rafIdRef.current = requestAnimationFrame(step);
    },
    [disabled, triggerReveal]
  );

  const handlePointerEnd = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerId !== activePointerIdRef.current) {
        return;
      }
      event.preventDefault();
      snapBlack();
    },
    [snapBlack]
  );

  const roleText = privateRole?.role ?? "AUTHENTICATING...";
  const allyText =
    privateRole?.role === "SABOTEUR" && privateRole.allyNames.length > 0
      ? `ALLY: ${privateRole.allyNames.join(", ")}`
      : null;

  // Compact bottom re-check strip for BLACKBOX_REPORT
  if (variant === "strip") {
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label="Hold 2 seconds to re-check role"
        data-testid="role-recheck-strip"
        data-revealed={revealed ? "true" : "false"}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
        onContextMenu={(e) => e.preventDefault()}
        style={STEALTH_GESTURE_LOCK_STYLE}
        className="relative flex w-full cursor-pointer flex-col items-center justify-center border-t border-[#1A1E27] bg-[#0A0B0E] px-6 py-5 text-center select-none"
      >
        {/* Dim horizontal 2s progress hairline along top of strip */}
        {isHolding && !revealed && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 h-[2px] bg-[#3E4656]"
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        )}

        {revealed ? (
          <div className="pointer-events-none flex flex-col items-center">
            <span className="font-mono text-sm font-bold tracking-[0.26em] text-[#4A5264]">
              {roleText}
            </span>
            {allyText && (
              <span className="mt-1 font-mono text-[11px] uppercase tracking-[0.2em] text-[#3A4150]">
                {allyText}
              </span>
            )}
          </div>
        ) : (
          <span className="pointer-events-none font-mono text-[11px] uppercase tracking-[0.24em] text-[#3A4150]">
            {isHolding ? "HOLDING..." : "HOLD 2s TO RE-CHECK ROLE"}
          </span>
        )}
      </div>
    );
  }

  // Full-screen pitch-black hold pad for ROLE_BRIEFING
  const ringSize = 196;
  const strokeWidth = 3;
  const radius = (ringSize - strokeWidth * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const strokeDashoffset = circumference * (1 - progress);

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Shield screen and hold 2 seconds to reveal role"
      data-testid="role-briefing-pad"
      data-revealed={revealed ? "true" : "false"}
      data-confirmed={confirmed ? "true" : "false"}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      onLostPointerCapture={handlePointerEnd}
      onContextMenu={(e) => e.preventDefault()}
      style={STEALTH_GESTURE_LOCK_STYLE}
      className="fixed inset-0 flex h-[100dvh] w-screen cursor-pointer flex-col items-center justify-center overflow-hidden bg-[#0A0B0E] px-6 text-center select-none"
    >
      {/* Dim center 2-second authentication ring + tightly centered thumb-shielded reveal */}
      <div className="pointer-events-none relative flex h-[196px] w-[196px] items-center justify-center">
        <svg
          width={ringSize}
          height={ringSize}
          viewBox={`0 0 ${ringSize} ${ringSize}`}
          className="absolute inset-0 -rotate-90"
          aria-hidden="true"
        >
          {/* Matte base ring */}
          <circle
            cx={ringSize / 2}
            cy={ringSize / 2}
            r={radius}
            fill="none"
            stroke="#1A1E27"
            strokeWidth={strokeWidth}
          />
          {/* Progress arc while holding */}
          {isHolding && (
            <circle
              cx={ringSize / 2}
              cy={ringSize / 2}
              r={radius}
              fill="none"
              stroke={revealed ? "#3E4656" : "#2A2F3A"}
              strokeWidth={strokeWidth}
              strokeDasharray={circumference}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="butt"
            />
          )}
        </svg>

        {revealed ? (
          <div className="z-10 flex max-w-[164px] flex-col items-center justify-center px-2">
            <span
              data-testid="revealed-role-text"
              className="font-mono text-lg font-bold uppercase tracking-[0.22em] text-[#4A5264]"
            >
              {roleText}
            </span>
            {allyText && (
              <span
                data-testid="revealed-ally-text"
                className="mt-2 font-mono text-[11px] uppercase tracking-[0.16em] text-[#3A4150]"
              >
                {allyText}
              </span>
            )}
          </div>
        ) : (
          <span className="z-10 font-mono text-[11px] uppercase tracking-[0.24em] text-[#2A2F3A]">
            {isHolding ? "HOLD" : "PRESS"}
          </span>
        )}
      </div>

      {/* Low-contrast instruction label (hidden immediately while revealed to keep screen minimal) */}
      <p className="pointer-events-none mt-8 max-w-xs font-mono text-xs uppercase tracking-[0.22em] text-[#4A5264]">
        {revealed
          ? "RELEASE TO HIDE"
          : confirmed
            ? "AUTHENTICATED — HOLD 2s TO RE-CHECK"
            : "SHIELD SCREEN — HOLD 2s TO AUTHENTICATE"}
      </p>

      {footerLabel && !revealed && (
        <p className="pointer-events-none absolute bottom-8 font-mono text-[10px] uppercase tracking-[0.24em] text-[#2A2F3A]">
          {footerLabel}
        </p>
      )}
    </div>
  );
}
