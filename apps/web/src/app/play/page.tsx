"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";
import { ROOM_CODE_LENGTH } from "@blackbox/shared";

export default function PlayIndexPage() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleCodeChange = (raw: string) => {
    const cleaned = raw
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, ROOM_CODE_LENGTH);
    setCode(cleaned);
    if (error) setError(null);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (code.length !== ROOM_CODE_LENGTH) {
      setError(`Enter a ${ROOM_CODE_LENGTH}-letter room code.`);
      return;
    }
    router.push(`/play/${code}`);
  };

  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#0A0B0E] px-6 py-10 text-zinc-100">
      <div className="w-full max-w-sm rounded-2xl border border-[#2A2F3A] bg-[#111319] p-7">
        <p className="mb-1.5 font-mono text-xs uppercase tracking-[0.25em] text-zinc-500">
          MOBILE CONTROLLER
        </p>
        <h1 className="mb-2 text-2xl font-bold tracking-tight text-zinc-100">
          JOIN ROOM
        </h1>
        <p className="mb-6 text-sm text-zinc-400">
          Enter the {ROOM_CODE_LENGTH}-letter code displayed on the Host TV.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="room-code"
              className="mb-2 block font-mono text-xs uppercase tracking-[0.2em] text-zinc-400"
            >
              ROOM CODE
            </label>
            <input
              id="room-code"
              type="text"
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={ROOM_CODE_LENGTH}
              value={code}
              onChange={(e) => handleCodeChange(e.target.value)}
              placeholder="ABCD"
              className="w-full rounded-xl border border-[#2A2F3A] bg-[#0A0B0E] px-4 py-4 text-center font-mono text-3xl font-bold uppercase tracking-[0.35em] text-zinc-100 placeholder:text-zinc-700 focus:border-zinc-400 focus:outline-none"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2 font-mono text-xs text-red-200"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={code.length !== ROOM_CODE_LENGTH}
            className="w-full cursor-pointer rounded-xl border border-zinc-400/50 bg-zinc-100/10 px-5 py-4 font-mono text-base font-bold uppercase tracking-[0.2em] text-zinc-100 transition hover:bg-zinc-100/15 disabled:cursor-not-allowed disabled:border-[#2A2F3A] disabled:bg-[#161922] disabled:text-zinc-600"
          >
            CONTINUE
          </button>
        </form>

        <div className="mt-6 text-center">
          <Link
            href="/"
            className="font-mono text-xs uppercase tracking-[0.2em] text-zinc-500 underline-offset-4 hover:text-zinc-300 hover:underline"
          >
            BACK TO HOME
          </Link>
        </div>
      </div>
    </main>
  );
}
