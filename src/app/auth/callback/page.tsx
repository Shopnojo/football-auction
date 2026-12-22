"use client";

import { useEffect, useState } from "react";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { completeGoogleSignIn } from "@/lib/supabase-rest";

export default function AuthCallbackPage() {
  const [message, setMessage] = useState("Verifying your Google sign-in…");

  useEffect(() => {
    let active = true;
    (async () => {
      const params = new URLSearchParams(window.location.search);
      const code = params.get("code");
      const oauthError = params.get("error_description") ?? params.get("error");
      try {
        if (oauthError) throw new Error(oauthError);
        if (!code) throw new Error("No authorization code was returned. Start Google sign-in again.");
        const destination = await completeGoogleSignIn(code);
        if (active) window.location.replace(destination);
      } catch (cause) {
        if (active) setMessage(cause instanceof Error ? cause.message : "Google sign-in could not be completed.");
      }
    })();
    return () => { active = false; };
  }, []);

  const failed = !message.includes("Verifying") && !message.includes("Signing");
  return (
    <main className="app-shell theme-dark min-h-screen px-5 py-16">
      <section className="mx-auto mt-16 max-w-lg border border-[var(--line)] bg-[var(--surface)] p-8 text-center shadow-[0_14px_45px_#00000008]">
        <div className="mx-auto mb-5 grid h-12 w-12 place-items-center border border-[var(--line)] text-[var(--accent)]">
          {failed ? <ShieldCheck size={22} /> : <LoaderCircle size={22} className="animate-spin" />}
        </div>
        <p className="font-mono text-[10px] tracking-[.18em] text-[#9d321c]">DRAFTLEDGER / GOOGLE SIGN-IN</p>
        <h1 className="mt-3 font-serif text-3xl">{failed ? "Sign-in needs attention." : "Securing your account."}</h1>
        <p role="status" className="mt-4 break-words text-sm leading-6 text-[var(--muted)]">{message}</p>
        {failed && <Link href="/" className="mt-6 inline-flex min-h-11 items-center bg-[#9d321c] px-5 text-xs font-semibold tracking-widest text-white">BACK TO DRAFTLEDGER ↗</Link>}
      </section>
    </main>
  );
}
