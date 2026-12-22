"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, LoaderCircle, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { beginGoogleSignIn, callRoomRpc, getStoredAuthSession, sha256Hex } from "@/lib/supabase-rest";

type JoinResult = {
  room_id: string;
  participant_id: string;
  membership_id: string;
  slot_number: number;
  role: "host" | "member";
};

function tokenFromInput(value: string): string {
  const trimmed = value.trim();
  try {
    return new URL(trimmed).searchParams.get("invite") ?? trimmed;
  } catch {
    return trimmed;
  }
}

export default function JoinRoomPage() {
  const [displayName, setDisplayName] = useState("");
  const [teamName, setTeamName] = useState("");
  const [inviteInput, setInviteInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [googleReady, setGoogleReady] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState("");

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("invite") ?? "";
    if (token) setInviteInput(token);
    const session = getStoredAuthSession();
    setGoogleReady(Boolean(session?.user?.id && session.user.is_anonymous === false));
    try {
      const draft = JSON.parse(window.sessionStorage.getItem("draftledger.join.form.v1") ?? "null") as { displayName?: string; teamName?: string; inviteInput?: string } | null;
      if (draft) {
        if (draft.displayName) setDisplayName(draft.displayName);
        if (draft.teamName) setTeamName(draft.teamName);
        if (draft.inviteInput) setInviteInput(draft.inviteInput);
        window.sessionStorage.removeItem("draftledger.join.form.v1");
      }
    } catch { window.sessionStorage.removeItem("draftledger.join.form.v1"); }
  }, []);

  async function joinRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (!displayName.trim() || !teamName.trim()) {
        throw new Error("Enter your display name and team name.");
      }
      const auth = getStoredAuthSession();
      if (!auth?.user?.id || auth.user.is_anonymous !== false) throw new Error("Continue with Google first so your manager identity can be restored across devices.");
      const token = tokenFromInput(inviteInput);
      if (!/^(?:[0-9a-f]{32}|[0-9a-f]{64})$/i.test(token)) {
        throw new Error("Paste a valid DraftLedger invitation link or invitation token.");
      }

      const tokenHash = await sha256Hex(token.toLowerCase());
      const result = await callRoomRpc<JoinResult>("join_auction_room", {
        p_invite_token_hash: tokenHash,
        p_display_name: displayName.trim(),
        p_team_name: teamName.trim(),
      }, displayName.trim());

      window.localStorage.setItem("draftledger.room.session.v1", JSON.stringify({
        roomId: result.room_id,
        membershipId: result.membership_id,
        role: result.role,
        displayName: displayName.trim(),
        inviteToken: token.toLowerCase(),
      }));
      setNotice("Joined successfully. Opening your shared room…");
      window.location.assign(`/room?roomId=${encodeURIComponent(result.room_id)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not join the room.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app-shell theme-dark min-h-screen px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-10 flex items-center justify-between border-b border-[var(--line)] pb-4">
          <Link href="/" className="flex items-center gap-2 font-mono text-xs font-bold tracking-widest">
            <span className="text-xl text-[var(--accent)]">◈</span>DRAFTLEDGER<span className="text-[var(--accent)]">.</span>
          </Link>
          <Link href="/" className="flex items-center gap-2 text-xs text-[var(--muted)] hover:text-[var(--accent)]">
            <ArrowLeft size={14} />Back to home
          </Link>
        </header>

        <div className="grid items-center gap-10 md:grid-cols-[1fr_0.85fr] md:gap-16">
          <section>
            <p className="mb-3 font-mono text-[10px] tracking-[.18em] text-[var(--accent)]">DRAFTLEDGER / ROOM INVITATION</p>
            <h1 className="max-w-xl font-serif text-5xl leading-[.98] tracking-tight sm:text-6xl">
              Your next signing starts <em className="text-[var(--accent)]">here.</em>
            </h1>
            <p className="mt-5 max-w-lg text-sm leading-7 text-[var(--muted)]">
              Join the existing auction with your manager name and team identity. Your host’s room settings are already configured.
            </p>
            <div className="mt-9 flex items-start gap-3 border-t border-[var(--line)] pt-5">
              <div className="grid h-10 w-10 shrink-0 place-items-center border border-[var(--line)] bg-[var(--surface)] text-[var(--accent)]"><Users size={17} /></div>
              <div><strong className="block text-sm">One shared room</strong><p className="mt-1 text-xs leading-5 text-[var(--muted)]">Every manager sees the same lots, bids, countdown and results.</p></div>
            </div>
            <div className="mt-5 flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center border border-[var(--line)] bg-[var(--surface-alt)] text-[#a8d276]"><ShieldCheck size={17} /></div>
              <div><strong className="block text-sm">Persistent Google sign-in</strong><p className="mt-1 text-xs leading-5 text-[var(--muted)]">Your Google identity is linked to your manager membership, so you can return from another device.</p></div>
            </div>
          </section>

          <section className="border border-[var(--line)] bg-[var(--surface)] p-6 shadow-[0_14px_45px_#00000008] sm:p-9">
            <p className="mb-2 font-mono text-[10px] tracking-widest text-[var(--muted)]">JOIN AN AUCTION</p>
            <h2 className="font-serif text-3xl">Pick your <em className="text-[var(--accent)]">side.</em></h2>
            <p className="mb-7 mt-2 text-sm leading-6 text-[var(--muted)]">Enter your details below to take an available manager slot.</p>

            {!googleReady ? <div className="google-auth-block mb-5"><button type="button" className="google-signin-button" disabled={googleBusy} onClick={async()=>{setGoogleBusy(true);setGoogleError("");window.sessionStorage.setItem("draftledger.join.form.v1",JSON.stringify({displayName,teamName,inviteInput}));try{await beginGoogleSignIn("/join")}catch(e){setGoogleError(e instanceof Error?e.message:"Could not start Google sign-in.");setGoogleBusy(false)}}}><span className="google-mark">G</span>{googleBusy?"CONNECTING TO GOOGLE…":"CONTINUE WITH GOOGLE"}</button><p>Sign in once to return to your auction from any device.</p>{googleError&&<small role="status">{googleError}</small>}</div> : <p className="mb-5 text-xs text-[#719b37]">✓ GOOGLE ACCOUNT CONNECTED · YOU WILL STAY SIGNED IN</p>}
            <form className="grid gap-4" onSubmit={joinRoom}>
              <label className="grid gap-2 text-[10px] tracking-wider text-[var(--muted)]">
                DISPLAY NAME
                <input className="h-11 border border-[var(--line)] bg-[var(--input-bg)] px-3 text-sm text-[var(--text)] outline-none focus:border-[#9d321c]" maxLength={40} required value={displayName} onChange={event => setDisplayName(event.target.value)} placeholder="e.g. Jamie" autoComplete="nickname" />
              </label>
              <label className="grid gap-2 text-[10px] tracking-wider text-[var(--muted)]">
                TEAM NAME
                <input className="h-11 border border-[var(--line)] bg-[var(--input-bg)] px-3 text-sm text-[var(--text)] outline-none focus:border-[#9d321c]" maxLength={40} required value={teamName} onChange={event => setTeamName(event.target.value)} placeholder="e.g. Riverside FC" />
              </label>
              <label className="grid gap-2 text-[10px] tracking-wider text-[var(--muted)]">
                INVITATION LINK OR TOKEN
                <input className="h-11 border border-[var(--line)] bg-[var(--input-bg)] px-3 font-mono text-xs text-[var(--text)] outline-none focus:border-[#9d321c]" required value={inviteInput} onChange={event => setInviteInput(event.target.value)} placeholder="Paste the invite link here" />
              </label>
              <button disabled={busy} className="mt-2 flex min-h-12 items-center justify-between bg-[#9d321c] px-4 text-xs font-semibold tracking-widest text-white disabled:cursor-not-allowed disabled:opacity-50">
                <span>{busy ? "JOINING ROOM…" : "JOIN ROOM"}</span>
                {busy ? <LoaderCircle size={16} className="animate-spin" /> : <span aria-hidden="true">↗</span>}
              </button>
            </form>
            {(error || notice) && <div role="status" className={`mt-5 border px-3 py-3 text-sm ${error ? "border-red-300 bg-red-50 text-red-800" : "border-green-300 bg-green-50 text-green-800"}`}>{error || notice}</div>}
            <p className="mt-5 border-t border-[var(--line)] pt-4 text-[10px] leading-5 text-[var(--muted)]">Only the invitation link grants access to the intended room. Room membership and bids are validated server-side.</p>
          </section>
        </div>
        <footer className="mt-12 flex items-center justify-between border-t border-[var(--line)] pt-4 font-mono text-[9px] tracking-widest text-[var(--muted)]"><span>◈ DRAFTLEDGER</span><span>JOIN ROOM / GOOGLE IDENTITY</span></footer>
      </div>
    </main>
  );
}
