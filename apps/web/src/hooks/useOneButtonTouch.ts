"use client";

import {
  type PointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { TAP_HOLD_CUTOFF_MS } from "@blackbox/shared";
import { useHaptics } from "./useHaptics";

export type OneButtonTouchState = "IDLE" | "PENDING_PRESS" | "HOLDING";

export interface TapRipple {
  id: number;
  x: number;
  y: number;
}

export interface UseOneButtonTouchOptions {
  disabled: boolean;
  onTap: () => void;
  onHoldStart: () => void;
  onHoldEnd: () => void;
}

export interface UseOneButtonTouchResult {
  touchState: OneButtonTouchState;
  ripples: TapRipple[];
  bind: {
    onPointerDown: (event: PointerEvent<HTMLElement>) => void;
    onPointerUp: (event: PointerEvent<HTMLElement>) => void;
    onPointerCancel: (event: PointerEvent<HTMLElement>) => void;
    onLostPointerCapture: (event: PointerEvent<HTMLElement>) => void;
  };
}

const TAP_RIPPLE_DURATION_MS = 120;

/**
 * Dedicated Pointer Events sub-state machine for CRISIS_ACTIVE:
 * - Single-finger lock via `activePointerId` (ignores palm / secondary fingers)
 * - 300ms tap vs. hold split (`TAP_HOLD_CUTOFF_MS` from `@blackbox/shared`)
 * - Safe `setPointerCapture` + identical release handling across `pointerup`,
 *   `pointercancel`, `lostpointercapture`, window `blur`, and `visibilitychange`
 *   so a hold can never get stuck on the server.
 */
export function useOneButtonTouch({
  disabled,
  onTap,
  onHoldStart,
  onHoldEnd,
}: UseOneButtonTouchOptions): UseOneButtonTouchResult {
  const { vibrate } = useHaptics();

  const [touchState, setTouchState] = useState<OneButtonTouchState>("IDLE");
  const [ripples, setRipples] = useState<TapRipple[]>([]);

  const stateRef = useRef<OneButtonTouchState>("IDLE");
  const activePointerIdRef = useRef<number | null>(null);
  const captureElementRef = useRef<HTMLElement | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressOriginRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const rippleIdRef = useRef<number>(0);
  const rippleTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

  // Always keep latest callbacks in refs so timers/listeners never see stale closures.
  const callbacksRef = useRef({ onTap, onHoldStart, onHoldEnd, vibrate });
  callbacksRef.current = { onTap, onHoldStart, onHoldEnd, vibrate };

  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  const releaseCaptureIfNeeded = useCallback(() => {
    const el = captureElementRef.current;
    const pointerId = activePointerIdRef.current;
    captureElementRef.current = null;

    if (el && pointerId !== null) {
      try {
        if (el.hasPointerCapture(pointerId)) {
          el.releasePointerCapture(pointerId);
        }
      } catch {
        // Ignore capture release errors on detached or unsupported elements.
      }
    }
  }, []);

  const spawnTapRipple = useCallback((x: number, y: number) => {
    const nextId = rippleIdRef.current + 1;
    rippleIdRef.current = nextId;

    setRipples((prev) => [...prev.slice(-3), { id: nextId, x, y }]);

    const timer = setTimeout(() => {
      rippleTimersRef.current.delete(timer);
      setRipples((prev) => prev.filter((r) => r.id !== nextId));
    }, TAP_RIPPLE_DURATION_MS);

    rippleTimersRef.current.add(timer);
  }, []);

  const setMachineState = useCallback((next: OneButtonTouchState) => {
    stateRef.current = next;
    setTouchState(next);
  }, []);

  /**
   * Ends an active press or hold.
   * When `allowTap` is true (normal release before 300ms), invokes `onTap` and plays
   * the 120ms muted ripple. When `allowTap` is false (disabled flip / abort), resets
   * cleanly to IDLE without firing a stray tap.
   * If currently HOLDING, ALWAYS invokes `onHoldEnd` so server never gets stuck.
   */
  const finishActivePointer = useCallback(
    (allowTap: boolean, coords?: { x: number; y: number }) => {
      const current = stateRef.current;
      if (current === "IDLE" && activePointerIdRef.current === null) {
        return;
      }

      clearHoldTimer();
      releaseCaptureIfNeeded();
      activePointerIdRef.current = null;
      setMachineState("IDLE");

      if (current === "HOLDING") {
        callbacksRef.current.onHoldEnd();
      } else if (current === "PENDING_PRESS" && allowTap) {
        const origin = coords ?? pressOriginRef.current;
        spawnTapRipple(origin.x, origin.y);
        callbacksRef.current.onTap();
      }
    },
    [clearHoldTimer, releaseCaptureIfNeeded, setMachineState, spawnTapRipple]
  );

  // Immediately abort press/hold when `disabled` flips to true (e.g., overheat lockout).
  useEffect(() => {
    if (!disabled) return;
    if (stateRef.current !== "IDLE" || activePointerIdRef.current !== null) {
      finishActivePointer(false);
    }
  }, [disabled, finishActivePointer]);

  // Global safety net: window blur, visibilitychange (hidden), and unmount must release holds.
  useEffect(() => {
    const handleBlur = () => {
      finishActivePointer(false);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        finishActivePointer(false);
      }
    };

    window.addEventListener("blur", handleBlur);
    window.addEventListener("pagehide", handleBlur);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    const rippleTimers = rippleTimersRef.current;

    return () => {
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("pagehide", handleBlur);
      document.removeEventListener("visibilitychange", handleVisibilityChange);

      clearHoldTimer();
      releaseCaptureIfNeeded();
      activePointerIdRef.current = null;

      if (stateRef.current === "HOLDING") {
        stateRef.current = "IDLE";
        callbacksRef.current.onHoldEnd();
      } else {
        stateRef.current = "IDLE";
      }

      for (const timer of rippleTimers) {
        clearTimeout(timer);
      }
      rippleTimers.clear();
    };
  }, [clearHoldTimer, finishActivePointer, releaseCaptureIfNeeded]);

  const onPointerDown = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      event.preventDefault();

      // Ignore secondary mouse buttons (right/middle click).
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }

      if (disabledRef.current) {
        return;
      }

      // Single-finger lock: ignore any additional fingers or palm touches.
      if (activePointerIdRef.current !== null || stateRef.current !== "IDLE") {
        return;
      }

      const pointerId = event.pointerId;
      activePointerIdRef.current = pointerId;
      captureElementRef.current = event.currentTarget;
      pressOriginRef.current = { x: event.clientX, y: event.clientY };

      try {
        event.currentTarget.setPointerCapture(pointerId);
      } catch {
        // Ignore capture errors on browsers/inputs that do not support it.
      }

      setMachineState("PENDING_PRESS");

      clearHoldTimer();
      holdTimerRef.current = setTimeout(() => {
        holdTimerRef.current = null;
        if (
          disabledRef.current ||
          stateRef.current !== "PENDING_PRESS" ||
          activePointerIdRef.current !== pointerId
        ) {
          return;
        }

        setMachineState("HOLDING");
        callbacksRef.current.vibrate(15);
        callbacksRef.current.onHoldStart();
      }, TAP_HOLD_CUTOFF_MS);
    },
    [clearHoldTimer, setMachineState]
  );

  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      event.preventDefault();
      if (event.pointerId !== activePointerIdRef.current) {
        return;
      }
      finishActivePointer(true, { x: event.clientX, y: event.clientY });
    },
    [finishActivePointer]
  );

  const onPointerCancel = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (event.pointerId !== activePointerIdRef.current) {
        return;
      }
      finishActivePointer(false);
    },
    [finishActivePointer]
  );

  const onLostPointerCapture = useCallback(
    (event: PointerEvent<HTMLElement>) => {
      if (event.pointerId !== activePointerIdRef.current) {
        return;
      }
      finishActivePointer(false);
    },
    [finishActivePointer]
  );

  return {
    touchState,
    ripples,
    bind: {
      onPointerDown,
      onPointerUp,
      onPointerCancel,
      onLostPointerCapture,
    },
  };
}
