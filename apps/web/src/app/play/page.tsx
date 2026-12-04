import Link from "next/link";
import { ROOM_CODE_LENGTH, TAP_HOLD_CUTOFF_MS } from "@blackbox/shared";

export default function PlayIndexPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 py-16 text-center">
      <p className="mb-2 font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
        Mobile Controller
      </p>
      <h1 className="mb-4 text-2xl font-semibold tracking-tight text-zinc-100">
        Join on Phone Placeholder
      </h1>
      <p className="mb-8 text-sm text-zinc-400">
        {ROOM_CODE_LENGTH}-letter room join and reconnection persistence arrive
        in Phase 2; 1-button stealth touch handling ({TAP_HOLD_CUTOFF_MS}ms
        tap/hold cutoff) arrives in Phase 4.
      </p>
      <div className="flex items-center gap-4">
        <Link
          href="/play/DEMO"
          className="rounded-lg border border-[#2A2F3A] bg-[#111319] px-4 py-2 font-mono text-xs text-zinc-200 transition hover:border-zinc-500"
        >
          Preview /play/DEMO
        </Link>
        <Link
          href="/"
          className="font-mono text-xs text-zinc-500 underline-offset-4 hover:text-zinc-300 hover:underline"
        >
          Back to Home
        </Link>
      </div>
    </main>
  );
}
