import Link from "next/link";
import { MAX_PLAYERS, MIN_PLAYERS, type GamePhase } from "@blackbox/shared";

const PLACEHOLDER_PHASE: GamePhase["phase"] = "LOBBY";

export default function HostIndexPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center px-6 py-16 text-center">
      <p className="mb-2 font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
        Host TV · {PLACEHOLDER_PHASE}
      </p>
      <h1 className="mb-4 text-3xl font-semibold tracking-tight text-zinc-100">
        Host Display Placeholder
      </h1>
      <p className="mb-8 max-w-md text-sm text-zinc-400">
        Room creation, QR code join, and {MIN_PLAYERS}–{MAX_PLAYERS} player
        lobby synchronization will be implemented in Phase 2.
      </p>
      <div className="flex items-center gap-4">
        <Link
          href="/host/DEMO"
          className="rounded-lg border border-[#2A2F3A] bg-[#111319] px-4 py-2 font-mono text-xs text-zinc-200 transition hover:border-zinc-500"
        >
          Preview /host/DEMO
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
