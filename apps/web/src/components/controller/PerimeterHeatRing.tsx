"use client";

import { useEffect, useState } from "react";

export interface PerimeterHeatRingProps {
  /** Personal heat percentage (0..100). */
  heat: number;
  /** Whether the player is currently in overheat lockout. */
  isLockedOut?: boolean;
}

function interpolateSlateHex(ratio: number): string {
  const t = Math.min(1, Math.max(0, ratio));
  // Low-luminance muted slate interpolation: #2A2F3A (42, 47, 58) -> #525B70 (82, 91, 112)
  const r = Math.round(42 + (82 - 42) * t);
  const g = Math.round(47 + (91 - 47) * t);
  const b = Math.round(58 + (112 - 58) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Thin (3.5px), low-luminance SVG perimeter progress bar hugging the viewport border.
 * Provides peripheral eyes-up heat feedback (and iOS Safari fallback without Vibration API)
 * without illuminating the player's face in a dark room.
 */
export function PerimeterHeatRing({
  heat,
  isLockedOut = false,
}: PerimeterHeatRingProps) {
  const [viewport, setViewport] = useState<{ width: number; height: number }>({
    width: 390,
    height: 844,
  });

  useEffect(() => {
    const updateSize = () => {
      setViewport({
        width: Math.max(100, window.innerWidth),
        height: Math.max(100, window.innerHeight),
      });
    };

    updateSize();
    window.addEventListener("resize", updateSize);
    window.addEventListener("orientationchange", updateSize);
    return () => {
      window.removeEventListener("resize", updateSize);
      window.removeEventListener("orientationchange", updateSize);
    };
  }, []);

  const clampedHeat = Math.min(100, Math.max(0, isLockedOut ? 100 : heat));
  const strokeWidth = 3.5;
  const inset = strokeWidth / 2;
  const rectW = Math.max(1, viewport.width - strokeWidth);
  const rectH = Math.max(1, viewport.height - strokeWidth);

  const strokeColor = isLockedOut
    ? "#3B4252"
    : interpolateSlateHex(clampedHeat / 100);
  const dashOffset = 100 - clampedHeat;

  return (
    <svg
      aria-hidden="true"
      data-testid="perimeter-heat-ring"
      data-heat={Math.round(clampedHeat)}
      width={viewport.width}
      height={viewport.height}
      viewBox={`0 0 ${viewport.width} ${viewport.height}`}
      className="pointer-events-none fixed inset-0 z-20 h-full w-full"
    >
      {/* Barely-visible matte frame track */}
      <rect
        x={inset}
        y={inset}
        width={rectW}
        height={rectH}
        fill="none"
        stroke="#161922"
        strokeWidth={strokeWidth}
      />
      {/* Smooth perimeter heat progress bar */}
      <rect
        x={inset}
        y={inset}
        width={rectW}
        height={rectH}
        fill="none"
        stroke={strokeColor}
        strokeWidth={strokeWidth}
        strokeLinecap="butt"
        pathLength={100}
        strokeDasharray="100 100"
        strokeDashoffset={dashOffset}
        strokeOpacity={clampedHeat > 0.2 ? 1 : 0}
        style={{
          transition: "stroke-dashoffset 100ms linear, stroke 150ms linear",
        }}
      />
    </svg>
  );
}
