"use client";

interface ReactorCoreVisualProps {
  stability: number;
  activeChannels: number;
  surgeActive: boolean;
}

/**
 * Animated central Reactor Core visual for CRISIS_ACTIVE on Host TV.
 * Uses GPU-only CSS animations (transform & opacity) so 10 Hz updates stay 60fps.
 * Color shifts smoothly: cyan/teal (> 65%), amber (30–65%), pulsing crimson (< 30%).
 */
export function ReactorCoreVisual({
  stability,
  activeChannels,
  surgeActive,
}: ReactorCoreVisualProps) {
  const isHealthy = stability > 65;
  const isWarning = stability >= 30 && stability <= 65;

  const ringStroke = isHealthy
    ? "#22D3EE"
    : isWarning
      ? "#FBBF24"
      : "#F87171";

  const coreFillClass = isHealthy
    ? "from-cyan-300 via-teal-400 to-cyan-700 shadow-[0_0_55px_rgba(34,211,238,0.55)]"
    : isWarning
      ? "from-amber-200 via-amber-400 to-orange-600 shadow-[0_0_60px_rgba(251,191,36,0.55)]"
      : "from-red-300 via-red-500 to-rose-900 shadow-[0_0_72px_rgba(239,68,68,0.8)]";

  const haloClass = isHealthy
    ? "bg-cyan-400/20"
    : isWarning
      ? "bg-amber-400/25"
      : "bg-red-500/35";

  const pulseClass = isHealthy
    ? "animate-tv-reactor-pulse-calm"
    : isWarning
      ? "animate-tv-reactor-pulse-warn"
      : "animate-tv-reactor-pulse-critical";

  const outerSpinClass =
    !isHealthy || surgeActive
      ? "animate-tv-reactor-spin-fast"
      : "animate-tv-reactor-spin";

  const statusTag = isHealthy
    ? "NOMINAL"
    : isWarning
      ? "UNSTABLE"
      : "CRITICAL";

  const statusTagColor = isHealthy
    ? "text-cyan-200 border-cyan-400/40 bg-cyan-950/60"
    : isWarning
      ? "text-amber-200 border-amber-400/50 bg-amber-950/60"
      : "text-red-200 border-red-400/70 bg-red-950/75";

  return (
    <div
      className="relative flex h-36 w-36 shrink-0 items-center justify-center 2xl:h-56 2xl:w-56"
      aria-hidden="true"
    >
      {/* Ambient Radial Halo */}
      <div
        className={`absolute inset-2 rounded-full blur-2xl transition-colors duration-300 ${haloClass} ${pulseClass}`}
      />

      {/* Outer Dashed Telemetry Ring */}
      <svg
        viewBox="0 0 200 200"
        className={`absolute inset-0 h-full w-full ${outerSpinClass}`}
      >
        <circle
          cx="100"
          cy="100"
          r="92"
          fill="none"
          stroke={ringStroke}
          strokeOpacity="0.35"
          strokeWidth="2.5"
          strokeDasharray="18 10 6 10"
        />
        <circle
          cx="100"
          cy="100"
          r="78"
          fill="none"
          stroke={ringStroke}
          strokeOpacity="0.65"
          strokeWidth="3.5"
          strokeDasharray="44 18"
          strokeLinecap="round"
        />
      </svg>

      {/* Inner Counter-Rotating Precision Ring */}
      <svg
        viewBox="0 0 200 200"
        className="animate-tv-reactor-spin-reverse absolute inset-0 h-full w-full"
      >
        <circle
          cx="100"
          cy="100"
          r="62"
          fill="none"
          stroke={ringStroke}
          strokeOpacity="0.45"
          strokeWidth="2"
          strokeDasharray="8 8"
        />
      </svg>

      {/* Pulsing Core Orb */}
      <div
        className={`relative flex h-20 w-20 flex-col items-center justify-center rounded-full bg-gradient-to-br transition-colors duration-300 2xl:h-32 2xl:w-32 ${coreFillClass} ${pulseClass}`}
      >
        <div className="flex h-[74%] w-[74%] flex-col items-center justify-center rounded-full bg-[#0A0B0E]/85 backdrop-blur-sm">
          <span className="font-mono text-[9px] font-bold uppercase tracking-[0.22em] text-zinc-400 2xl:text-[10px]">
            CORE
          </span>
          <span className="font-mono text-lg font-black tabular-nums text-white 2xl:text-2xl">
            {activeChannels}
            <span className="text-[10px] font-semibold text-zinc-400 2xl:text-xs">CH</span>
          </span>
        </div>
      </div>

      {/* Bottom Core Status Pill */}
      <span
        className={`absolute -bottom-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-black uppercase tracking-[0.24em] transition-colors duration-300 2xl:px-3 2xl:text-xs ${statusTagColor}`}
      >
        {statusTag}
      </span>
    </div>
  );
}
