"use client";

import { useCallback } from "react";

export type HapticPattern = number | number[];

export interface UseHapticsResult {
  vibrate: (pattern: HapticPattern) => void;
}

/**
 * Safe feature-detected wrapper around `navigator.vibrate`.
 * Silently no-ops on unsupported browsers (such as iOS Safari) or blocked contexts.
 */
export function useHaptics(): UseHapticsResult {
  const vibrate = useCallback((pattern: HapticPattern) => {
    if (
      typeof navigator === "undefined" ||
      typeof navigator.vibrate !== "function"
    ) {
      return;
    }

    try {
      navigator.vibrate(pattern);
    } catch {
      // Silently ignore haptics failures on restricted or unsupported browsers.
    }
  }, []);

  return { vibrate };
}
