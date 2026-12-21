"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";


export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const router = useRouter();

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;

    setPending(true);
    setError(null);

    try {
      const response = await fetch("/api/auth", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });

      // Only a 401 means the password was wrong — anything else is the server
      // failing, usually a missing env var, and shouldn't be blamed on the typing.
      if (response.status === 401) {
        setError("Incorrect password");
        setPassword("");
        return;
      }

      if (!response.ok) {
        setError("Server error — check the environment variables");
        return;
      }

      router.replace("/");
      router.refresh();
    } catch {
      setError("Something went wrong");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex h-dvh items-center justify-center px-6">
      <form
        onSubmit={handleSubmit}
        className="np-rise w-full max-w-[340px] rounded-3xl bg-canvas p-8 shadow-[var(--sheet-shadow)]"
      >
        <h1 className="font-display text-[36px] leading-tight tracking-tight">
          Owen<span className="text-accent">.</span>
        </h1>
        <p className="mt-1 mb-6 text-[13.5px] text-ink-muted">Your notes, journal and goals.</p>

        <input
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          placeholder="Password"
          autoFocus
          autoComplete="current-password"
          className="w-full rounded-xl border border-line bg-panel px-3.5 py-2.5 text-[14px] outline-none transition-colors placeholder:text-ink-faint focus:border-accent"
        />

        <button
          type="submit"
          disabled={pending || !password}
          className="mt-2 w-full rounded-xl bg-accent px-3 py-2.5 text-[13.5px] font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {pending ? "Unlocking…" : "Unlock"}
        </button>

        <p className="mt-3 h-4 text-[12.5px] text-danger">{error}</p>
      </form>
    </div>
  );
}
