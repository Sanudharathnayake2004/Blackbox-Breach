"use client";

import { useEffect, useRef } from "react";

interface WakeLockSentinelLike {
  readonly released: boolean;
  release: () => Promise<void>;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: "screen") => Promise<WakeLockSentinelLike>;
  };
}

/**
 * Acquires a Screen Wake Lock while `enabled` is true and automatically
 * re-acquires it when the document returns to the `"visible"` state.
 * Feature-detected with silent fallback for non-HTTPS or unsupported browsers.
 */
export function useWakeLock(enabled: boolean): void {
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  useEffect(() => {
    if (typeof navigator === "undefined" || typeof document === "undefined") {
      return;
    }

    const nav = navigator as unknown as NavigatorWithWakeLock;
    const wakeLockApi = nav.wakeLock;

    const releaseCurrent = () => {
      const current = sentinelRef.current;
      sentinelRef.current = null;
      if (current && !current.released) {
        current.release().catch(() => {
          // Ignore release failures.
        });
      }
    };

    if (!enabled || !wakeLockApi || typeof wakeLockApi.request !== "function") {
      releaseCurrent();
      return;
    }

    let cancelled = false;
    let requesting = false;

    const acquire = async () => {
      if (
        cancelled ||
        requesting ||
        document.visibilityState !== "visible" ||
        (sentinelRef.current !== null && !sentinelRef.current.released)
      ) {
        return;
      }

      requesting = true;
      try {
        const sentinel = await wakeLockApi.request("screen");
        if (cancelled) {
          sentinel.release().catch(() => {
            // Ignore release failures after cleanup.
          });
          return;
        }
        sentinelRef.current = sentinel;
      } catch {
        // Silently degrade on non-HTTPS local testing, low-battery, or unsupported browsers.
      } finally {
        requesting = false;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void acquire();
      }
    };

    void acquire();
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      releaseCurrent();
    };
  }, [enabled]);
}
