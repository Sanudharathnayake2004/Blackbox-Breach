"use client";

import Link from "next/link";
import { TARGET_ROUND_WINS, type GamePhase, type MatchScores } from "@blackbox/shared";

export interface HostAudioControlProps {
  isUnlocked: boolean;
  isMuted: boolean;
  onUnlock: () => void;
  onToggleMute: () => void;
}

export function ScorePips({
  scores,
  size = "md",
}: {
  scores: MatchScores;
  size?: "md" | "lg";
}) {
  const pipClass = size === "lg" ? "h-4 w-4 2xl:h-5 2xl:w-5" : "h-3 w-3 2xl:h-3.5 2xl:w-3.5";
  const textClass =
    size === "lg"
      ? "text-base 2xl:text-lg tracking-[0.2em]"
      : "text-xs 2xl:text-sm tracking-[0.2em]";

  return (
    <div
      className={`flex items-center gap-3.5 font-mono font-bold uppercase ${textClass}`}
    >
      <div className="flex items-center gap-2">
        <span className="text-emerald-300">OPS {scores.operators}</span>
        <div className="flex gap-1.5">
          {Array.from({ length: TARGET_ROUND_WINS }, (_, idx) => (
            <span
              key={`op-${idx}`}
              className={`${pipClass} rounded-full border-2 transition-colors ${
                idx < scores.operators
                  ? "border-emerald-300 bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.7)]"
                  : "border-[#2F3646] bg-[#0A0B0E]"
              }`}
            />
          ))}
        </div>
      </div>
      <span className="text-zinc-600">/</span>
      <div className="flex items-center gap-2">
        <div className="flex gap-1.5">
          {Array.from({ length: TARGET_ROUND_WINS }, (_, idx) => (
            <span
              key={`sab-${idx}`}
              className={`${pipClass} rounded-full border-2 transition-colors ${
                idx < scores.saboteurs
                  ? "border-red-300 bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.75)]"
                  : "border-[#2F3646] bg-[#0A0B0E]"
              }`}
            />
          ))}
        </div>
        <span className="text-red-300">SAB {scores.saboteurs}</span>
      </div>
    </div>
  );
}

interface PhaseMeta {
  label: string;
  pillClass: string;
  dotClass: string;
}

function getPhaseMeta(phase: GamePhase["phase"], round?: number): PhaseMeta {
  switch (phase) {
    case "LOBBY":
      return {
        label: "LOBBY",
        pillClass: "border-cyan-400/40 bg-cyan-950/40 text-cyan-200",
        dotClass: "bg-cyan-400",
      };
    case "ROLE_BRIEFING":
      return {
        label: "ROLE BRIEFING",
        pillClass: "border-amber-400/50 bg-amber-950/40 text-amber-200",
        dotClass: "bg-amber-400",
      };
    case "CRISIS_COUNTDOWN":
      return {
        label: round ? `ROUND ${round} · COUNTDOWN` : "COUNTDOWN",
        pillClass: "border-amber-400/50 bg-amber-950/40 text-amber-200",
        dotClass: "bg-amber-400 animate-pulse",
      };
    case "CRISIS_ACTIVE":
      return {
        label: round ? `ROUND ${round} · CRISIS LIVE` : "CRISIS LIVE",
        pillClass: "border-red-500/60 bg-red-950/50 text-red-200",
        dotClass: "bg-red-500 animate-pulse",
      };
    case "BLACKBOX_REPORT":
      return {
        label: round ? `ROUND ${round} · BLACKBOX REPORT` : "BLACKBOX REPORT",
        pillClass: "border-cyan-400/50 bg-cyan-950/40 text-cyan-200",
        dotClass: "bg-cyan-400",
      };
    case "LOCKOUT_VOTE":
      return {
        label: round ? `ROUND ${round} · LOCKOUT VOTE` : "LOCKOUT VOTE",
        pillClass: "border-white/50 bg-white/10 text-white",
        dotClass: "bg-white animate-pulse",
      };
    case "EJECTION_RESULT":
      return {
        label: round ? `ROUND ${round} · VERDICT` : "VERDICT",
        pillClass: "border-amber-400/50 bg-amber-950/40 text-amber-200",
        dotClass: "bg-amber-400",
      };
    case "GAME_OVER":
      return {
        label: "MATCH DEBRIEF",
        pillClass: "border-emerald-400/50 bg-emerald-950/40 text-emerald-200",
        dotClass: "bg-emerald-400",
      };
  }
}

interface HostHeaderProps {
  roomCode: string;
  phase: GamePhase["phase"];
  round?: number;
  scores?: MatchScores;
  connected?: boolean;
  roomReady?: boolean;
  audio: HostAudioControlProps;
  onResetToLobby?: () => void;
  showNewRoomLink?: boolean;
}

export function HostHeader({
  roomCode,
  phase,
  round,
  scores,
  connected = true,
  roomReady = true,
  audio,
  onResetToLobby,
  showNewRoomLink = false,
}: HostHeaderProps) {
  const phaseMeta = getPhaseMeta(phase, round);

  const handleAudioClick = () => {
    if (!audio.isUnlocked) {
      audio.onUnlock();
      return;
    }
    audio.onToggleMute();
  };

  return (
    <header className="z-20 flex h-13 shrink-0 items-center justify-between gap-4 border-b border-[#252B36] bg-[#0D0F14]/95 px-5 2xl:h-16 2xl:px-8">
      {/* Left: Room Code + Current Phase Pill */}
      <div className="flex items-center gap-3 2xl:gap-4">
        <div className="flex items-center gap-2 rounded-lg border border-[#2F3646] bg-[#141821] px-3 py-1">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-zinc-500 2xl:text-xs">
            ROOM
          </span>
          <span className="font-mono text-sm font-black tracking-[0.22em] text-white 2xl:text-base">
            {roomCode}
          </span>
        </div>

        <div
          className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1 font-mono text-xs font-bold uppercase tracking-[0.2em] 2xl:py-1.5 2xl:text-sm ${phaseMeta.pillClass}`}
        >
          <span className={`h-2 w-2 rounded-full ${phaseMeta.dotClass}`} />
          <span>{phaseMeta.label}</span>
        </div>
      </div>

      {/* Center: Best-of-5 Score Pips (or Live Link Status in Lobby) */}
      <div className="hidden items-center md:flex">
        {scores ? (
          <ScorePips scores={scores} />
        ) : (
          <div className="inline-flex items-center gap-2.5 rounded-full border border-[#252B36] bg-[#11141C] px-4 py-1.5 font-mono text-xs uppercase tracking-[0.22em]">
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                connected && roomReady
                  ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]"
                  : "bg-amber-400 animate-pulse"
              }`}
            />
            <span className="text-zinc-300">
              {connected
                ? roomReady
                  ? "HOST TV · TELEMETRY LIVE"
                  : "SYNCING ROOM..."
                : "RECONNECTING..."}
            </span>
          </div>
        )}
      </div>

      {/* Right: Audio Status / Mute Toggle + Secondary Action */}
      <div className="flex items-center gap-2.5 2xl:gap-3">
        <button
          type="button"
          data-testid="host-audio-toggle"
          onClick={handleAudioClick}
          className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1 font-mono text-xs font-bold uppercase tracking-[0.18em] transition 2xl:px-3.5 2xl:py-1.5 2xl:text-sm ${
            !audio.isUnlocked
              ? "animate-pulse border-amber-400/80 bg-amber-500/20 text-amber-100 shadow-[0_0_18px_rgba(251,191,36,0.28)] hover:bg-amber-500/30"
              : audio.isMuted
                ? "border-red-500/50 bg-red-950/40 text-red-200 hover:bg-red-950/60"
                : "border-emerald-400/50 bg-emerald-950/40 text-emerald-200 hover:bg-emerald-950/60"
          }`}
          title={
            !audio.isUnlocked
              ? "Click to unlock Host TV Web Audio"
              : audio.isMuted
                ? "Unmute Host TV audio"
                : "Mute Host TV audio"
          }
        >
          {!audio.isUnlocked ? (
            <svg
              aria-hidden="true"
              className="h-4 w-4 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              <line x1="19" y1="5" x2="19" y2="11" />
              <circle cx="19" cy="15" r="1" fill="currentColor" />
            </svg>
          ) : audio.isMuted ? (
            <svg
              aria-hidden="true"
              className="h-4 w-4 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <line x1="23" y1="9" x2="17" y2="15" />
              <line x1="17" y1="9" x2="23" y2="15" />
            </svg>
          ) : (
            <svg
              aria-hidden="true"
              className="h-4 w-4 shrink-0"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
            </svg>
          )}
          <span>
            {!audio.isUnlocked
              ? "CLICK TO ENABLE AUDIO"
              : audio.isMuted
                ? "AUDIO: MUTED"
                : "AUDIO: LIVE"}
          </span>
        </button>

        {onResetToLobby && (
          <button
            type="button"
            onClick={onResetToLobby}
            className="cursor-pointer rounded-lg border border-[#2A2F3A] bg-[#141821] px-3 py-1.5 font-mono text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-100"
          >
            ABORT
          </button>
        )}

        {showNewRoomLink && (
          <Link
            href="/host"
            className="rounded-lg border border-[#2A2F3A] bg-[#141821] px-3 py-1.5 font-mono text-xs font-semibold uppercase tracking-[0.18em] text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-100"
          >
            NEW ROOM
          </Link>
        )}
      </div>
    </header>
  );
}
