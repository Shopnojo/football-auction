"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, LoaderCircle, Gavel } from "lucide-react";
import { callRoomRpc, ensureAnonymousSession, selectRoomRows } from "@/lib/supabase-rest";

type SavedSession = { roomId: string; membershipId: string; role: "host" | "member"; displayName: string; inviteToken?: string };
type Room = { id: string; name: string; status: string; manager_count: number; purse_millions: number; squad_size: number; bid_timer_seconds: number; bid_increment_millions: number };
type Membership = { id: string; room_id: string; participant_id: string; team_name: string; slot_number: number; remaining_purse_millions: number; squad_count: number };
type Lot = { id: string; room_id: string; player_id: string; lot_number: number; status: string; starting_price_millions: number; current_bid_millions: number | null; current_bidder_membership_id: string | null; ends_at: string | null };
type Player = { id: string; full_name: string; age: number | null; current_team_name: string | null; current_league_name: string | null; position: string | null; photo_url: string | null };
type Bid = { id: string; membership_id: string; amount_millions: number; placed_at: string; accepted: boolean };
const SESSION_KEY = "draftledger.room.session.v1";
const money = (n: number) => "£" + Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 }) + "M";

export default function AuctionFloorPage() {
  const [saved, setSaved] = useState<SavedSession | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [lots, setLots] = useState<Lot[]>([]);
  const [player, setPlayer] = useState<Player | null>(null);
  const [bids, setBids] = useState<Bid[]>([]);
  const [remaining, setRemaining] = useState(0);
  const [customBid, setCustomBid] = useState("");
  const [pendingCount, setPendingCount] = useState(0);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [loading, setLoading] = useState(true);
  const seenBidIds = useRef<Set<string> | null>(null);
  const toastTimer = useRef<number | null>(null);
  const roomId = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("roomId") ?? "" : "";

  useEffect(() => {
    try {
      const value = window.localStorage.getItem(SESSION_KEY);
      if (value) {
        const parsed = JSON.parse(value) as SavedSession;
        if (parsed.roomId && parsed.membershipId && (!roomId || parsed.roomId === roomId)) setSaved(parsed);
        else setError("This browser has no saved membership for that room. Return to the invitation link in the browser where you joined.");
      } else setError("Your room session was not found in this browser. Return to the original invitation link.");
    } catch { setError("Could not restore your room session. Return to the original invitation link."); }
    setLoading(false);
  }, [roomId]);

  const refresh = useCallback(async () => {
    if (!saved) return;
    await ensureAnonymousSession(saved.displayName || "Manager");
    const rooms = await selectRoomRows<Room>("auction_rooms", { id: `eq.${saved.roomId}`, select: "id,name,status,manager_count,purse_millions,squad_size,bid_timer_seconds,bid_increment_millions" }, saved.displayName);
    if (!rooms[0]) throw new Error("This room is unavailable to your session.");
    const [members, lotRows] = await Promise.all([
      selectRoomRows<Membership>("memberships", { room_id: `eq.${saved.roomId}`, select: "id,room_id,participant_id,team_name,slot_number,remaining_purse_millions,squad_count", order: "slot_number.asc" }, saved.displayName),
      selectRoomRows<Lot>("auction_lots", { room_id: `eq.${saved.roomId}`, select: "id,room_id,player_id,lot_number,status,starting_price_millions,current_bid_millions,current_bidder_membership_id,ends_at", order: "lot_number.asc", limit: "2000" }, saved.displayName),
    ]);
    const active = lotRows.find(lot => lot.status === "active") ?? null;
    const [players, bidRows] = active ? await Promise.all([
      selectRoomRows<Player>("football_players", { id: `eq.${active.player_id}`, select: "id,full_name,age,current_team_name,current_league_name,position,photo_url" }, saved.displayName),
      selectRoomRows<Bid>("auction_bids", { lot_id: `eq.${active.id}`, select: "id,membership_id,amount_millions,placed_at,accepted", order: "placed_at.desc", limit: "30" }, saved.displayName),
    ]) : [[], []] as [Player[], Bid[]];

    if (seenBidIds.current === null) seenBidIds.current = new Set(bidRows.map(b => b.id));
    else {
      const fresh = bidRows.filter(b => !seenBidIds.current?.has(b.id)).reverse();
      for (const bid of fresh) {
        const team = members.find(m => m.id === bid.membership_id)?.team_name ?? "A team";
        if (bid.membership_id !== saved.membershipId) {
          setToast(`${team} has bid`);
          if (toastTimer.current) window.clearTimeout(toastTimer.current);
          toastTimer.current = window.setTimeout(() => setToast(""), 3200);
        }
      }
      bidRows.forEach(b => seenBidIds.current?.add(b.id));
    }
    setRoom(rooms[0]); setMemberships(members); setLots(lotRows); setPlayer(players[0] ?? null); setBids(bidRows);
    setRemaining(active?.ends_at ? Math.max(0, Math.ceil((new Date(active.ends_at).getTime() - Date.now()) / 1000)) : 0);
  }, [saved]);

  useEffect(() => {
    if (!saved) return;
    let active = true;
    let inFlight = false;
    const run = async () => {
      if (inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try { await refresh(); if (active) setError(""); }
      catch (cause) { if (active) setError(cause instanceof Error ? cause.message : "Could not refresh auction state."); }
      finally { inFlight = false; }
    };
    void run();
    const id = window.setInterval(() => void run(), 1200);
    const visible = () => { if (document.visibilityState === "visible") void run(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    return () => { active = false; window.clearInterval(id); document.removeEventListener("visibilitychange", visible); window.removeEventListener("focus", visible); if (toastTimer.current) window.clearTimeout(toastTimer.current); };
  }, [saved, refresh]);

  const activeLot = useMemo(() => lots.find(lot => lot.status === "active") ?? null, [lots]);
  const currentMembership = memberships.find(m => m.id === saved?.membershipId);
  const leadingTeam = memberships.find(m => m.id === activeLot?.current_bidder_membership_id);
  const queuedCount = lots.filter(l => l.status === "queued").length;
  const expectedBid = activeLot ? Number((activeLot.current_bid_millions == null ? activeLot.starting_price_millions : Number(activeLot.current_bid_millions) + Number(room?.bid_increment_millions ?? 0)).toFixed(2)) : 0;
  const isMyLead = !!activeLot && activeLot.current_bidder_membership_id === saved?.membershipId;

  useEffect(() => {
    if (!activeLot?.ends_at) { setRemaining(0); return; }
    const tick = () => setRemaining(Math.max(0, Math.ceil((new Date(activeLot.ends_at as string).getTime() - Date.now()) / 1000)));
    tick(); const id = window.setInterval(tick, 250); return () => window.clearInterval(id);
  }, [activeLot?.id, activeLot?.ends_at]);

  useEffect(() => {
    if (!saved || room?.status !== "live" || !activeLot || remaining > 0) return;
    let cancelled = false;
    const settle = async () => {
      try { await callRoomRpc("settle_auction_lot", { p_lot_id: activeLot.id }, saved.displayName); if (!cancelled) await refresh(); }
      catch (cause) { if (!cancelled) setError(cause instanceof Error ? cause.message : "Lot settlement failed. It will retry."); }
    };
    void settle();
    return () => { cancelled = true; };
  }, [saved, room?.status, activeLot?.id, remaining, refresh]);

  async function placeBid(amount: number) {
    if (!saved || !room || !currentMembership || !activeLot || !Number.isFinite(amount)) return;
    setError("");
    if (isMyLead) { setError("Your team already holds the leading bid. Wait for another team to bid."); return; }
    if (amount < expectedBid) { setError(`The minimum next bid is ${money(expectedBid)}.`); return; }
    if (amount > Number(currentMembership.remaining_purse_millions)) { setError("This bid exceeds your remaining purse."); return; }
    if (currentMembership.squad_count >= room.squad_size) { setError("Your squad is already full."); return; }
    if (remaining <= 0) { setError("The bidding deadline has passed."); return; }
    setPendingCount(n => n + 1);
    try {
      await callRoomRpc("place_auction_bid", { p_lot_id: activeLot.id, p_amount_millions: amount, p_request_id: crypto.randomUUID() }, saved.displayName);
      setCustomBid("");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Bid was rejected. The auction state will refresh.");
      await refresh().catch(() => undefined);
    } finally { setPendingCount(n => Math.max(0, n - 1)); }
  }

  return <main className="min-h-screen bg-[#e9e8e2] px-4 py-6 text-[#20221e] sm:px-8">
    <div className="mx-auto max-w-6xl">
      <header className="mb-6 flex items-center justify-between border-b border-[#d8d5ca] pb-4">
        <Link href="/room" className="flex items-center gap-2 font-mono text-xs font-bold tracking-widest"><span className="text-xl text-[#9d321c]">◈</span>DRAFTLEDGER<span className="text-[#9d321c]">.</span></Link>
        <span className="font-mono text-[10px] tracking-widest text-[#77766e]">LIVE AUCTION FLOOR</span>
      </header>
      {toast && <div role="status" aria-live="polite" className="fixed right-5 top-5 z-50 rounded border border-[#9d321c] bg-[#fbfaf6] px-5 py-3 text-sm font-semibold shadow-lg">{toast}</div>}
      {error && <div role="alert" className="mb-4 rounded border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {loading ? <div className="flex items-center gap-2 py-12 text-sm"><LoaderCircle className="animate-spin" size={16}/>Restoring your auction session…</div> : !saved ? <div className="rounded border border-[#d8d5ca] bg-[#fbfaf6] p-6">Your session could not be restored. <Link className="underline" href="/room">Return to the room</Link>.</div> : !room ? <div className="py-10 text-sm text-[#77766e]">Loading shared auction state…</div> : room.status === "completed" ? <section className="rounded border border-green-300 bg-green-50 p-8 text-green-900"><h1 className="font-serif text-3xl">Auction complete</h1><p className="mt-2">Every lot has been settled.</p></section> : room.status !== "live" ? <section className="rounded border border-[#d8d5ca] bg-[#fbfaf6] p-8"><h1 className="font-serif text-2xl">Waiting for the auction</h1><p className="mt-2 text-sm text-[#77766e]">The room is currently {room.status}. The floor will update automatically.</p><Link href="/room" className="mt-4 inline-block underline">Back to lobby</Link></section> : !activeLot ? <section className="rounded border border-[#d8d5ca] bg-[#fbfaf6] p-8"><strong>Preparing next lot…</strong><p className="mt-2 text-sm text-[#77766e]">{queuedCount} lots remain.</p></section> : <section className="rounded border border-[#d8d5ca] bg-[#fbfaf6] p-5 sm:p-8">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4"><div><p className="font-mono text-[10px] tracking-widest text-[#77766e]">LOT {activeLot.lot_number} · {queuedCount} QUEUED</p><h1 className="mt-2 font-serif text-4xl">{player?.full_name ?? "Loading player…"}</h1><p className="mt-2 text-sm text-[#77766e]">{[player?.current_team_name, player?.current_league_name, player?.position, player?.age ? `Age ${player.age}` : null].filter(Boolean).join(" · ")}</p></div><div className="min-w-32 rounded bg-[#f2f0e9] px-5 py-4 text-center"><span className="block text-[10px] tracking-wider text-[#77766e]">TIME LEFT</span><strong className="font-mono text-3xl">{String(Math.floor(remaining / 60)).padStart(2,"0")}:{String(remaining % 60).padStart(2,"0")}</strong></div></div>
        <div className="grid gap-3 sm:grid-cols-3"><div className="rounded bg-[#f2f0e9] p-4"><span className="text-[10px] text-[#77766e]">CURRENT BID</span><strong className="mt-1 block text-2xl">{activeLot.current_bid_millions == null ? "No bids" : money(Number(activeLot.current_bid_millions))}</strong></div><div className="rounded bg-[#f2f0e9] p-4"><span className="text-[10px] text-[#77766e]">LEADING TEAM</span><strong className="mt-1 block text-lg">{leadingTeam?.team_name ?? "—"}</strong></div><div className="rounded bg-[#f2f0e9] p-4"><span className="text-[10px] text-[#77766e]">YOUR PURSE</span><strong className="mt-1 block text-2xl">{money(Number(currentMembership?.remaining_purse_millions ?? 0))}</strong><span className="text-xs text-[#77766e]">{currentMembership?.squad_count ?? 0}/{room.squad_size} players</span></div></div>
        <div className="mt-6 flex flex-wrap gap-2">{[0,1,2].map(step => { const amount = Number((expectedBid + step * Number(room.bid_increment_millions)).toFixed(2)); return <button key={step} disabled={!currentMembership || isMyLead || remaining <= 0 || Number(currentMembership.remaining_purse_millions) < amount || currentMembership.squad_count >= room.squad_size} onClick={() => void placeBid(amount)} className="rounded bg-[#9d321c] px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">BID {money(amount)}</button>; })}
          <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); const value = Number(customBid); if (customBid.trim()) void placeBid(value); }}><input aria-label="Custom bid in millions" className="w-36 rounded border border-[#d8d5ca] bg-white px-3 py-2 text-sm" type="number" min={expectedBid} step="0.01" value={customBid} onChange={e => setCustomBid(e.target.value)} placeholder="Custom £M" /><button disabled={!customBid.trim() || isMyLead || remaining <= 0 || !currentMembership} className="rounded border border-[#9d321c] px-4 py-2 text-xs font-semibold text-[#9d321c] disabled:opacity-40">CUSTOM BID</button></form>
          {pendingCount > 0 && <span className="flex items-center gap-2 text-xs text-[#77766e]"><LoaderCircle size={14} className="animate-spin"/>{pendingCount} bid request(s) pending</span>}
        </div>
        <div className="mt-7 grid gap-6 lg:grid-cols-[1fr_280px]"><div><h2 className="mb-3 font-serif text-xl">Recent bids</h2>{bids.length ? <ol className="grid gap-2">{bids.map(b => <li key={b.id} className="flex justify-between rounded border border-[#e4e1d8] bg-white px-3 py-2 text-sm"><span>{memberships.find(m => m.id === b.membership_id)?.team_name ?? "Manager"}{activeLot.current_bidder_membership_id === b.membership_id && Number(activeLot.current_bid_millions) === Number(b.amount_millions) ? " · Leading" : ""}</span><strong>{money(Number(b.amount_millions))}</strong></li>)}</ol> : <p className="text-sm text-[#77766e]">No bids yet. Opening price: {money(Number(activeLot.starting_price_millions))}.</p>}</div><aside><h2 className="mb-3 font-serif text-xl">Teams</h2><div className="grid gap-2">{memberships.map(m => <div key={m.id} className={m.id === activeLot.current_bidder_membership_id ? "rounded border border-[#9d321c] bg-[#f8e9e3] p-3" : "rounded border border-[#d8d5ca] bg-white p-3"}><strong className="block text-sm">{m.team_name}</strong><span className="text-xs text-[#77766e]">{money(Number(m.remaining_purse_millions))} · {m.squad_count}/{room.squad_size}</span></div>)}</div></aside></div>
      </section>}
    </div>
  </main>;
}
