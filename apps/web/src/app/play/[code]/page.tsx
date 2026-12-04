import Link from "next/link";
import {
  OVERHEAT_LOCKOUT_SEC,
  type PlayerPersonalState,
} from "@blackbox/shared";

export default async function PlayRoomPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  const roomCode = code.toUpperCase();

  const initialPersonalState: PlayerPersonalState = {
    heat: 0,
    lockedUntil: null,
    relayChargeAvailable: false,
    isAlive: true,
  };

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 py-16 text-center">
      <p className="mb-2 font-mono text-xs uppercase tracking-[0.2em] text-zinc-500">
        Mobile Controller · Room {roomCode}
      </p>
      <h1 className="mb-4 text-2xl font-semibold tracking-tight text-zinc-100">
        Controller Standby
      </h1>
      <p className="mb-8 text-sm text-zinc-400">
        Placeholder controller route (heat: {initialPersonalState.heat}%,
        overheat lockout: {OVERHEAT_LOCKOUT_SEC}s).
      </p>
      <Link
        href="/play"
        className="font-mono text-xs text-zinc-500 underline-offset-4 hover:text-zinc-300 hover:underline"
      >
        Back to Join
      </Link>
    </main>
  );
}
