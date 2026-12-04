import Link from "next/link";
import { STARTING_STABILITY, type GamePhase } from "@blackbox/shared";

export default async function HostRoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const roomCode = code.toUpperCase();
  const initialState: Extract<GamePhase, { phase: "LOBBY" }> = {
    phase: "LOBBY",
    roomCode,
    players: [],
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col items-center justify-center px-6 py-16 text-center">
      <p className="mb-2 font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
        Host TV · Phase: {initialState.phase}
      </p>
      <h1 className="mb-3 font-mono text-5xl font-bold tracking-[0.25em] text-zinc-100">
        {initialState.roomCode}
      </h1>
      <p className="mb-8 max-w-md text-sm text-zinc-400">
        Placeholder Host TV room view. Default core stability target starts at{" "}
        {STARTING_STABILITY}%.
      </p>
      <Link
        href="/host"
        className="font-mono text-xs text-zinc-500 underline-offset-4 hover:text-zinc-300 hover:underline"
      >
        Back to Host
      </Link>
    </main>
  );
}
