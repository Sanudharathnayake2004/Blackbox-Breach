import Link from "next/link";
import {
  BEST_OF_ROUNDS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  TICK_RATE_HZ,
} from "@blackbox/shared";
import { SocketStatusBadge } from "@/components/SocketStatusBadge";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col items-center justify-center px-6 py-16 text-center">
      <div className="mb-8">
        <SocketStatusBadge />
      </div>

      <p className="mb-3 font-mono text-xs uppercase tracking-[0.25em] text-zinc-500">
        Phase 1 Skeleton · {MIN_PLAYERS}–{MAX_PLAYERS} Players · Best of{" "}
        {BEST_OF_ROUNDS} · {TICK_RATE_HZ}Hz Core
      </p>

      <h1 className="mb-4 text-4xl font-semibold tracking-tight text-zinc-100 sm:text-5xl">
        BLACKBOX BREACH
      </h1>

      <p className="mb-12 max-w-lg text-sm leading-relaxed text-zinc-400">
        Same-room social deduction and cooperative crisis party game. Open the
        shared display on a Host TV and join on mobile phones.
      </p>

      <div className="grid w-full max-w-md grid-cols-1 gap-4 sm:grid-cols-2">
        <Link
          href="/host"
          className="flex flex-col items-center justify-center rounded-xl border border-[#2A2F3A] bg-[#111319] px-6 py-5 transition hover:border-zinc-500 hover:bg-[#171A23]"
        >
          <span className="text-base font-medium text-zinc-100">Host TV</span>
          <span className="mt-1 font-mono text-xs text-zinc-500">/host</span>
        </Link>

        <Link
          href="/play"
          className="flex flex-col items-center justify-center rounded-xl border border-[#2A2F3A] bg-[#111319] px-6 py-5 transition hover:border-zinc-500 hover:bg-[#171A23]"
        >
          <span className="text-base font-medium text-zinc-100">
            Join on Phone
          </span>
          <span className="mt-1 font-mono text-xs text-zinc-500">/play</span>
        </Link>
      </div>
    </main>
  );
}
