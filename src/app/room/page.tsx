"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, Copy, LoaderCircle, Play, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { callRoomRpc, randomInviteToken, restoreAnonymousSession, selectRoomRows, sha256Hex, getStoredAuthSession } from "@/lib/supabase-rest";

type Room = {
  id: string; host_user_id: string; name: string; status: string; countdown_ends_at: string | null; starts_at: string | null; manager_count: number;
  purse_millions: number; squad_size: number; bid_timer_seconds: number; bid_increment_millions: number;
};
type Membership = {
  id: string; room_id: string; participant_id: string; team_name: string; slot_number: number;
  remaining_purse_millions: number; squad_count: number;
};
type Participant = { id: string; room_id: string; user_id: string; display_name: string; role: "host" | "manager"; joined_at: string; removed_at?: string | null };
type RoomActionResult = { room_id: string; participant_id: string; membership_id: string; slot_number: number; role: "host" | "member" };
type AuctionLot = { id: string; room_id: string; player_id: string; lot_number: number; status: string; starting_price_millions: number; current_bid_millions: number | null; current_bidder_membership_id: string | null; opened_at: string | null; ends_at: string | null };
type AuctionPlayer = { id: string; full_name: string; age: number | null; current_team_name: string | null; current_league_name: string | null; position: string | null; photo_url: string | null };
type AuctionBid = { id: string; membership_id: string; amount_millions: number; placed_at: string; accepted: boolean };
type ResumePresence = { expected: number; present: number; all_present: boolean; participants: { participant_id: string; display_name: string; role: string; present: boolean }[] };

const money = (n: number) => "£" + Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 }) + "M";

export default function SharedRoomPage() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [teamName, setTeamName] = useState("");
  const [roomName, setRoomName] = useState("DraftLedger Auction");
  const [managerCount, setManagerCount] = useState(2);
  const [purse, setPurse] = useState(500);
  const [squadSize, setSquadSize] = useState(25);
  const [inviteInput, setInviteInput] = useState("");
  const [isInviteLanding, setIsInviteLanding] = useState(false);
  const [inviteToken, setInviteToken] = useState("");
  const [roomId, setRoomId] = useState("");
  const [myMembershipId, setMyMembershipId] = useState("");
  const [myRole, setMyRole] = useState<"host" | "member" | "">("");
  const [room, setRoom] = useState<Room | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [lots, setLots] = useState<AuctionLot[]>([]);
  const [activePlayer, setActivePlayer] = useState<AuctionPlayer | null>(null);
  const [recentBids, setRecentBids] = useState<AuctionBid[]>([]);
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [bidAmount, setBidAmount] = useState("");
  const [bidBusy, setBidBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const autoStartRequested = useRef(false);
  const startRequestInFlight = useRef(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copied, setCopied] = useState(false);
  const [resumePresence, setResumePresence] = useState<ResumePresence | null>(null);
  const lastPresenceHeartbeat = useRef(0);
  const inviteUrl = useMemo(() => inviteToken && typeof window !== "undefined" ? `${window.location.origin}/join?invite=${inviteToken}` : "", [inviteToken, roomId]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("setup") === "host") {
      try {
        const draft = JSON.parse(window.sessionStorage.getItem("draftledger.room.setup.v1") ?? "null") as { displayName?: string; teamName?: string; roomName?: string } | null;
        if (draft) {
          if (typeof draft.displayName === "string") setDisplayName(draft.displayName);
          if (typeof draft.teamName === "string") setTeamName(draft.teamName);
          if (typeof draft.roomName === "string") setRoomName(draft.roomName);
        }
      } catch {
        window.sessionStorage.removeItem("draftledger.room.setup.v1");
      }
    }
    const count = Number(params.get("managerCount"));
    const roomPurse = Number(params.get("purse"));
    const size = Number(params.get("squadSize"));
    if (Number.isInteger(count) && count >= 2 && count <= 8) setManagerCount(count);
    if (Number.isFinite(roomPurse) && roomPurse > 0) setPurse(roomPurse);
    if (Number.isInteger(size) && size >= 2 && size <= 40) setSquadSize(size);
    const savedRoomId = params.get("roomId");
    if (savedRoomId) {
      try {
        const saved = JSON.parse(window.localStorage.getItem("draftledger.room.session.v1") ?? "null") as { roomId?: string; membershipId?: string; role?: "host" | "member"; displayName?: string; inviteToken?: string } | null;
        if (saved?.roomId === savedRoomId && saved.membershipId) {
          setRoomId(savedRoomId);
          setMyMembershipId(saved.membershipId);
          setMyRole(saved.role === "host" ? "host" : "member");
          if (saved.displayName) setDisplayName(saved.displayName);
          if (saved.inviteToken) setInviteToken(saved.inviteToken);
        }
      } catch {
        window.localStorage.removeItem("draftledger.room.session.v1");
      }
    }
    const token = params.get("invite") ?? "";
    if (token) {
      router.replace(`/join?invite=${encodeURIComponent(token)}`);
      return;
    }
  }, []);

  const refreshRoom = useCallback(async () => {
    if (!roomId) return;
    const auth = getStoredAuthSession();
    if (!auth?.user?.id || auth.user.is_anonymous !== false) throw new Error("Sign in with Google to access this auction.");
    await restoreAnonymousSession();
    if (Date.now() - lastPresenceHeartbeat.current >= 8000) { await callRoomRpc("heartbeat_auction_room_presence", { p_room_id: roomId }, displayName || "Manager"); lastPresenceHeartbeat.current = Date.now(); }
    const readiness = await callRoomRpc<ResumePresence>("get_auction_resume_readiness", { p_room_id: roomId }, displayName || "Manager");
    setResumePresence(readiness);
    const roomRows = await selectRoomRows<Room>("auction_rooms", {
      id: `eq.${roomId}`,
      select: "id,host_user_id,name,status,countdown_ends_at,starts_at,manager_count,purse_millions,squad_size,bid_timer_seconds,bid_increment_millions",
    }, displayName || "Manager");
    if (!roomRows[0]) throw new Error("This room is no longer available to your session.");
    const [memberRows, participantRows, lotRows] = await Promise.all([
      selectRoomRows<Membership>("memberships", {
        room_id: `eq.${roomId}`,
        select: "id,room_id,participant_id,team_name,slot_number,remaining_purse_millions,squad_count",
        order: "slot_number.asc",
      }, displayName || "Manager"),
      selectRoomRows<Participant>("participants", {
        room_id: `eq.${roomId}`,
        select: "id,room_id,user_id,display_name,role,joined_at,removed_at",
        order: "joined_at.asc",
      }, displayName || "Manager"),
      selectRoomRows<AuctionLot>("auction_lots", {
        room_id: `eq.${roomId}`,
        select: "id,room_id,player_id,lot_number,status,starting_price_millions,current_bid_millions,current_bidder_membership_id,opened_at,ends_at",
        order: "lot_number.asc",
        limit: "2000",
      }, displayName || "Manager"),
    ]);
    const activeLot = lotRows.find((lot) => lot.status === "active") ?? null;
    const activePlayerRows = activeLot ? await selectRoomRows<AuctionPlayer>("football_players", {
      id: `eq.${activeLot.player_id}`,
      select: "id,full_name,age,current_team_name,current_league_name,position,photo_url",
    }, displayName || "Manager") : [];
    const bidRows = activeLot ? await selectRoomRows<AuctionBid>("auction_bids", {
      lot_id: `eq.${activeLot.id}`,
      select: "id,membership_id,amount_millions,placed_at,accepted",
      order: "placed_at.desc",
      limit: "10",
    }, displayName || "Manager") : [];
    setRoom(roomRows[0]);
    setMemberships(memberRows);
    setParticipants(participantRows);
    setLots(lotRows);
    setActivePlayer(activePlayerRows[0] ?? null);
    setRecentBids(bidRows);
    setRemainingSeconds(roomRows[0].status === "countdown" && roomRows[0].countdown_ends_at ? Math.max(0, Math.ceil((new Date(roomRows[0].countdown_ends_at).getTime() - Date.now()) / 1000)) : activeLot?.ends_at ? Math.max(0, Math.ceil((new Date(activeLot.ends_at).getTime() - Date.now()) / 1000)) : 0);
  }, [roomId, displayName]);

  useEffect(() => {
    if (!roomId) return;
    let active = true;
    let inFlight = false;
    let retryTimer: number | null = null;
    let retryDelay = 1500;
    const refreshIfVisible = async () => {
      if (!active || inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        await refreshRoom();
        if (!active) return;
        setError("");
        retryDelay = 1500;
        if (retryTimer !== null) {
          window.clearTimeout(retryTimer);
          retryTimer = null;
        }
      } catch (cause) {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : "Could not refresh the room.");
        if (retryTimer === null) {
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            retryDelay = Math.min(retryDelay * 2, 15000);
            void refreshIfVisible();
          }, retryDelay);
        }
      } finally {
        inFlight = false;
      }
    };
    const onOnline = () => {
      retryDelay = 1000;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      retryTimer = null;
      void refreshIfVisible();
    };
    const onOffline = () => { if (active) setError("You're offline. DraftLedger will retry when the connection returns."); };
    void refreshIfVisible();
    const interval = window.setInterval(() => void refreshIfVisible(), 2500);
    const onVisibility = () => { if (document.visibilityState === "visible") void refreshIfVisible(); };
    window.addEventListener("focus", onVisibility);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      window.clearInterval(interval);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      window.removeEventListener("focus", onVisibility);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [roomId, refreshRoom]);

  async function createRoom(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      if (!Number.isFinite(purse) || purse <= 0 || !Number.isInteger(squadSize) || squadSize < 2 || squadSize > 40) {
        throw new Error("Check the purse and squad-size values.");
      }
      if (!displayName.trim() || !teamName.trim() || !roomName.trim()) throw new Error("Enter your name, team name and room name.");
      const auth = getStoredAuthSession();
      if (!auth?.user?.id || auth.user.is_anonymous !== false) throw new Error("Sign in with Google before creating an auction.");
      const token = randomInviteToken();
      const tokenHash = await sha256Hex(token);
      const result = await callRoomRpc<RoomActionResult>("create_auction_room", {
        p_name: roomName.trim(),
        p_manager_count: managerCount,
        p_purse_millions: purse,
        p_squad_size: squadSize,
        p_bid_timer_seconds: 15,
        p_bid_increment_millions: 0.5,
        p_display_name: displayName.trim(),
        p_team_name: teamName.trim(),
        p_invite_token_hash: tokenHash,
      }, displayName);
      window.localStorage.setItem("draftledger.room.session.v1", JSON.stringify({ roomId: result.room_id, membershipId: result.membership_id, role: "host", displayName: displayName.trim(), inviteToken: token }));
      window.sessionStorage.removeItem("draftledger.room.setup.v1");
      setInviteToken(token);
      setMyMembershipId(result.membership_id);
      setMyRole("host");
      setRoomId(result.room_id);
      setNotice("Room created. Copy the invite link and send it to your other manager.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create the room.");
    } finally {
      setBusy(false);
    }
  }

  function tokenFromInput(value: string): string {
    const trimmed = value.trim();
    try {
      const parsed = new URL(trimmed);
      return parsed.searchParams.get("invite") ?? trimmed;
    } catch {
      return trimmed;
    }
  }

  async function joinRoom(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      if (!displayName.trim() || !teamName.trim()) throw new Error("Enter your display name and team name.");
      const token = tokenFromInput(inviteInput || inviteToken);
      if (!/^(?:[0-9a-f]{32}|[0-9a-f]{64})$/i.test(token)) throw new Error("Paste a valid DraftLedger invitation link or invitation token.");
      const auth = getStoredAuthSession();
      if (!auth?.user?.id || auth.user.is_anonymous !== false) throw new Error("Sign in with Google before joining this auction.");
      const tokenHash = await sha256Hex(token.toLowerCase());
      const result = await callRoomRpc<RoomActionResult>("join_auction_room", {
        p_invite_token_hash: tokenHash,
        p_display_name: displayName.trim(),
        p_team_name: teamName.trim(),
      }, displayName);
      window.localStorage.setItem("draftledger.room.session.v1", JSON.stringify({ roomId: result.room_id, membershipId: result.membership_id, role: result.role, displayName: displayName.trim(), inviteToken: token.toLowerCase() }));
      setInviteToken(token.toLowerCase());
      setMyMembershipId(result.membership_id);
      setMyRole(result.role);
      setRoomId(result.room_id);
      setNotice("You joined the room. Your Google identity is linked to this membership.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not join the room.");
    } finally {
      setBusy(false);
    }
  }

  async function placeBid(amount: number) {
    if (!room || !currentMembership || !activeLot || !Number.isFinite(amount)) return;
    setBidBusy(true); setError(""); setNotice("");
    try {
      const nextAmount = Number((Number(activeLot.current_bid_millions ?? 0) + (activeLot.current_bid_millions == null ? 0 : Number(room.bid_increment_millions))).toFixed(2));
      const expected = activeLot.current_bid_millions == null ? Number(activeLot.starting_price_millions) : nextAmount;
      if (amount !== expected) throw new Error(`The next valid bid is ${money(expected)}.`);
      await callRoomRpc("place_auction_bid", {
        p_lot_id: activeLot.id,
        p_amount_millions: amount,
        p_request_id: crypto.randomUUID(),
      }, displayName || "Manager");
      setNotice(`Bid accepted: ${money(amount)}`);
      await refreshRoom();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Bid could not be placed.");
      await refreshRoom().catch(() => undefined);
    } finally {
      setBidBusy(false);
    }
  }

  async function removeParticipant(participant: Participant) {
    if (myRole !== "host" || !roomId || participant.role === "host" || participant.removed_at) return;
    const confirmed = window.confirm(`Remove ${participant.display_name} from this auction? Their purchase and bid history will be preserved.`);
    if (!confirmed) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await callRoomRpc("remove_auction_participant", {
        p_room_id: roomId,
        p_participant_id: participant.id,
      }, displayName || "Host");
      await refreshRoom();
      setNotice(`${participant.display_name} was removed. Their auction history remains intact.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove this participant.");
    } finally {
      setBusy(false);
    }
  }

  async function resumeAuction() {
    if (!roomId || myRole !== "host" || room?.status !== "paused" || !resumePresence?.all_present) return;
    setBusy(true); setError(""); setNotice("");
    try { await callRoomRpc("resume_auction_room", { p_room_id: roomId }, displayName || "Host"); await refreshRoom(); setNotice("All managers are present. Auction resumed."); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not resume auction."); }
    finally { setBusy(false); }
  }

  async function startAuction() {
    if (startRequestInFlight.current || !roomId || myRole !== "host" || !room || !["lobby", "countdown"].includes(room.status)) return;
    const activeManagerCount = memberships.filter((membership) => {
      const participant = participants.find((item) => item.id === membership.participant_id);
      return !participant?.removed_at;
    }).length;
    if (activeManagerCount < 2) {
      setError("At least two active managers must be in the room before the auction can start.");
      return;
    }
    if (room.status === "countdown" && remainingSeconds > 0) return;
    startRequestInFlight.current = true;
    setBusy(true); setError(""); setNotice("");
    try {
      await callRoomRpc("start_auction_room", { p_room_id: roomId }, displayName || "Host");
      // Navigate immediately after the start RPC so the first lot is not lost behind lobby polling/rendering.
      router.replace(`/auction-floor?roomId=${encodeURIComponent(roomId)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start the auction.");
      autoStartRequested.current = false;
    } finally {
      startRequestInFlight.current = false;
      setBusy(false);
    }
  }

  async function copyInvite() {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      setNotice("Invite link copied.");
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Clipboard access was blocked. Select and copy the invite link manually.");
    }
  }

  const currentMembership = memberships.find((membership) => membership.id === myMembershipId);
  const activeLot = lots.find((lot) => lot.status === "active") ?? null;
  const activeBidder = memberships.find((membership) => membership.id === activeLot?.current_bidder_membership_id);
  const remainingLots = lots.filter((lot) => lot.status === "queued").length;
  const participantById = useMemo(() => new Map<string, Participant>(participants.map((participant) => [participant.id, participant] as const)), [participants]);

  useEffect(() => {
    if (room?.status === "countdown" && room.countdown_ends_at) { const tick = () => setRemainingSeconds(Math.max(0, Math.ceil((new Date(room.countdown_ends_at as string).getTime() - Date.now()) / 1000))); tick(); const timerId = window.setInterval(tick, 250); return () => window.clearInterval(timerId); }
    if (room?.status !== "live" || !activeLot?.ends_at) return;
    const tick = () => setRemainingSeconds(Math.max(0, Math.ceil((new Date(activeLot.ends_at as string).getTime() - Date.now()) / 1000)));
    tick();
    const timerId = window.setInterval(tick, 250);
    return () => window.clearInterval(timerId);
  }, [room?.status, room?.countdown_ends_at, activeLot?.id, activeLot?.ends_at]);

  useEffect(() => {
    if (room?.status === "live" && roomId) router.replace(`/auction-floor?roomId=${encodeURIComponent(roomId)}`);
  }, [room?.status, roomId, router]);

  useEffect(() => {
    if (room?.status !== "countdown") {
      autoStartRequested.current = false;
      return;
    }
    if (myRole !== "host" || remainingSeconds > 0 || busy || autoStartRequested.current) return;
    autoStartRequested.current = true;
    void startAuction();
  }, [room?.status, myRole, remainingSeconds, busy, roomId]);



  return (
    <main className="app-shell theme-dark min-h-screen px-4 py-8 sm:px-8">
      <div className="mx-auto max-w-5xl">
        <header className="mb-8 flex items-center justify-between border-b border-[var(--line)] pb-4">
          <Link href="/" className="flex items-center gap-2 font-mono text-xs font-bold tracking-widest"><span className="text-xl text-[var(--accent)]">◈</span>DRAFTLEDGER<span className="text-[var(--accent)]">.</span></Link>
          <Link href="/" className="flex items-center gap-2 text-xs text-[var(--muted)] hover:text-[var(--accent)]"><ArrowLeft size={14}/>Home</Link>
        </header>

        {!room ? (
          <div className={isInviteLanding ? "mx-auto max-w-xl" : "grid gap-6 md:grid-cols-2"}>
            <section className={`${isInviteLanding ? "hidden " : ""}rounded border border-[var(--line)] bg-[var(--surface)] p-6 sm:p-8`}>
              <p className="mb-2 font-mono text-[10px] tracking-widest text-[var(--muted)]">01 / HOST A ROOM</p>
              <h1 className="mb-2 font-serif text-3xl">Create a shared <em className="text-[var(--accent)]">auction.</em></h1>
              <p className="mb-6 text-sm text-[var(--muted)]">A guest session is created securely in Supabase. Your room has a private invitation token; only people with the link can join.</p>
              <form className="grid gap-4" onSubmit={createRoom}>
                <label className="grid gap-1 text-xs">Your display name<input className="rounded border border-[var(--line)] bg-[var(--input-bg)] px-3 py-2" maxLength={40} required value={displayName} onChange={e=>setDisplayName(e.target.value)} placeholder="e.g. Alex"/></label>
                <label className="grid gap-1 text-xs">Your team name<input className="rounded border border-[var(--line)] bg-[var(--input-bg)] px-3 py-2" maxLength={40} required value={teamName} onChange={e=>setTeamName(e.target.value)} placeholder="e.g. Northern XI"/></label>
                <label className="grid gap-1 text-xs">Room name<input className="rounded border border-[var(--line)] bg-[var(--input-bg)] px-3 py-2" maxLength={80} required value={roomName} onChange={e=>setRoomName(e.target.value)}/></label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="grid gap-1 text-xs">Managers<select className="rounded border border-[var(--line)] bg-[var(--input-bg)] px-3 py-2" value={managerCount} onChange={e=>setManagerCount(Number(e.target.value))}>{[2,3,4,5,6,7,8].map(n=><option key={n} value={n}>{n}</option>)}</select></label>
                  <label className="grid gap-1 text-xs">Purse (£M)<input className="rounded border border-[var(--line)] bg-[var(--input-bg)] px-3 py-2" type="number" min={1} max={10000} required value={purse} onChange={e=>setPurse(Number(e.target.value))}/></label>
                  <label className="grid gap-1 text-xs">Squad size<input className="rounded border border-[var(--line)] bg-[var(--input-bg)] px-3 py-2" type="number" min={2} max={40} required value={squadSize} onChange={e=>setSquadSize(Number(e.target.value))}/></label>
                  <div className="col-span-2 rounded bg-[var(--surface-alt)] px-3 py-3 text-xs text-[var(--muted)]"><strong className="block text-[var(--text)]">Fixed auction rules</strong><span>Rolling 15-second bid timer · £0.5M minimum bid step · 10-second transition between players.</span></div>
                </div>
                <button disabled={busy} className="flex items-center justify-center gap-2 rounded bg-[#9d321c] px-4 py-3 text-xs font-semibold tracking-wider text-white disabled:opacity-50">{busy?<LoaderCircle size={15} className="animate-spin"/>:"CREATE ROOM & INVITE"}</button>
              </form>
            </section>

            <section className="rounded border border-[var(--line)] bg-[var(--surface)] p-6 sm:p-8">
              <p className="mb-2 font-mono text-[10px] tracking-widest text-[var(--muted)]">{isInviteLanding ? "ROOM INVITATION / JOIN" : "02 / JOIN A ROOM"}</p>
              <h2 className="mb-2 font-serif text-3xl">Join your <em className="text-[var(--accent)]">manager.</em></h2>
              <p className="mb-6 text-sm text-[var(--muted)]">Open the invitation link you received, or paste it below. You do not need an email or password.</p>
              <form className="grid gap-4" onSubmit={joinRoom}>
                <label className="grid gap-1 text-xs">Your display name<input className="rounded border border-[var(--line)] bg-[var(--input-bg)] px-3 py-2" maxLength={40} required value={displayName} onChange={e=>setDisplayName(e.target.value)} placeholder="e.g. Jamie"/></label>
                <label className="grid gap-1 text-xs">Your team name<input className="rounded border border-[var(--line)] bg-[var(--input-bg)] px-3 py-2" maxLength={40} required value={teamName} onChange={e=>setTeamName(e.target.value)} placeholder="e.g. Riverside FC"/></label>
                <label className="grid gap-1 text-xs">Invitation link or token<input className="rounded border border-[var(--line)] bg-[var(--input-bg)] px-3 py-2" required value={inviteInput} onChange={e=>setInviteInput(e.target.value)} placeholder="Paste the full link here"/></label>
                <button disabled={busy} className="flex items-center justify-center gap-2 rounded border border-[#9d321c] px-4 py-3 text-xs font-semibold tracking-wider text-[var(--accent)] disabled:opacity-50">{busy?<LoaderCircle size={15} className="animate-spin"/>:"JOIN ROOM"}</button>
              </form>
              <div className="mt-6 flex items-start gap-2 border-t border-[var(--line)] pt-4 text-xs text-[var(--muted)]"><ShieldCheck size={16} className="shrink-0 text-[#719b37]"/><p>The invite token is stored as a SHA-256 hash in the database. Room membership is created by a validated database function, not by direct client writes.</p></div>
            </section>
          </div>
        ) : room.status === "live" ? (
          <section className="rounded border border-[var(--line)] bg-[var(--surface)] p-10 text-center"><LoaderCircle size={24} className="mx-auto animate-spin text-[var(--accent)]"/><h1 className="mt-4 font-serif text-3xl">Opening the auction floor…</h1><p className="mt-2 text-sm text-[var(--muted)]">All managers are joining the same live auction. The first player will appear when this shared buffer ends.</p></section>
        ) : (
          <section className="rounded border border-[var(--line)] bg-[var(--surface)] p-6 sm:p-8">
            <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
              <div><p className="mb-2 font-mono text-[10px] tracking-widest text-[var(--muted)]">SHARED ROOM / {room.id.slice(0,8).toUpperCase()}</p><h1 className="font-serif text-3xl">{room.name}</h1><p className="mt-2 text-sm text-[var(--muted)]">{memberships.length} / {room.manager_count} managers joined</p></div>
              <div className="flex flex-wrap gap-2">
                {myRole === "host" && <button onClick={copyInvite} className="flex items-center gap-2 rounded border border-[#9d321c] px-4 py-3 text-xs font-semibold text-[var(--accent)]">{copied?<Check size={15}/>:<Copy size={15}/>} {copied?"COPIED":"COPY INVITE LINK"}</button>}
                {myRole === "host" && ["lobby","countdown"].includes(room.status) && <button disabled={busy || memberships.filter((membership) => !participants.find((person) => person.id === membership.participant_id)?.removed_at).length < 2 || (room.status === "countdown" && remainingSeconds > 0)} onClick={startAuction} className="flex items-center gap-2 rounded bg-[#9d321c] px-4 py-3 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"><Play size={15}/>{busy?"STARTING…":room.status === "countdown" && remainingSeconds > 0 ? `AUTO-START IN ${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2,"0")}`:room.status === "lobby" && memberships.filter((membership) => !participants.find((person) => person.id === membership.participant_id)?.removed_at).length < room.manager_count ? "START WITH CURRENT MANAGERS":"START AUCTION"}</button>}
              </div>
            </div>
            {inviteUrl && myRole === "host" && <label className="mb-6 grid gap-2 text-xs text-[var(--muted)]">Invitation link<input readOnly value={inviteUrl} onFocus={e=>e.currentTarget.select()} className="w-full rounded border border-[var(--line)] bg-[var(--input-bg)] px-3 py-3 font-mono text-xs text-[var(--text)]"/></label>}
            <div role="status" className={`mb-5 rounded border px-4 py-3 text-sm ${room.status === "live" ? "border-green-300 bg-green-50 text-green-800" : "border-[var(--line)] bg-[var(--surface-alt)] text-[var(--muted)]"}`}>
              <strong>{room.status === "live" ? "AUCTION LIVE" : room.status === "countdown" ? "AUCTION COUNTDOWN" : room.status === "completed" ? "AUCTION COMPLETED" : room.status === "cancelled" ? "AUCTION CANCELLED" : room.status === "paused" ? "AUCTION PAUSED" : "LOBBY OPEN"}</strong>
              <p className="mt-1">{room.status === "live" ? "The shared auction floor is active. Bids, lot deadlines and settlement are stored in Supabase." : room.status === "countdown" ? `All managers have joined. The auction begins after the shared one-minute countdown${remainingSeconds > 0 ? ` (${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2,"0")} remaining)` : " (ready to start)"}.` : myRole === "host" ? `${memberships.length} of ${room.manager_count} managers joined. A one-minute countdown starts when all slots are filled. You can start early once at least two managers are present.` : "Waiting for all managers to join, or for the host to start with the managers currently present."}</p>
            </div>
            {room.status === "paused" && <section className="mb-6 rounded border border-[var(--line)] bg-[var(--surface-alt)] p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-mono text-[10px] tracking-widest text-[var(--muted)]">RESUME READINESS</p><h2 className="mt-1 text-xl font-semibold">{resumePresence?.present ?? 0} / {resumePresence?.expected ?? room.manager_count} managers present</h2><p className="mt-1 text-sm text-[var(--muted)]">Everyone must open this room. Presence refreshes automatically and expires after 30 seconds offline.</p></div><button disabled={busy || myRole !== "host" || !resumePresence?.all_present} onClick={() => void resumeAuction()} className="rounded bg-[#9d321c] px-4 py-3 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">{busy ? "CHECKING…" : resumePresence?.all_present ? "RESUME AUCTION" : "WAITING FOR MANAGERS"}</button></div><div className="mt-4 h-2 overflow-hidden rounded-full bg-[var(--line)]"><div className="h-full rounded-full bg-[var(--accent)] transition-all" style={{width:`${Math.min(100,((resumePresence?.present ?? 0)/Math.max(1,resumePresence?.expected ?? room.manager_count))*100)}%`}}/></div><div className="mt-3 grid gap-2 sm:grid-cols-2">{(resumePresence?.participants ?? []).map(person => <div key={person.participant_id} className="flex items-center justify-between rounded border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-sm"><span>{person.display_name}{person.role === "host" ? " · Host" : ""}</span><strong className={person.present ? "text-emerald-400" : "text-amber-300"}>{person.present ? "PRESENT" : "WAITING"}</strong></div>)}</div></section>}<div className="mb-6 grid gap-3 sm:grid-cols-3">
              <div className="rounded bg-[var(--surface-alt)] p-4"><p className="text-[10px] text-[var(--muted)]">TEAM PURSE</p><strong className="mt-1 block text-xl">{money(Number(room.purse_millions))}</strong></div>
              <div className="rounded bg-[var(--surface-alt)] p-4"><p className="text-[10px] text-[var(--muted)]">SQUAD SIZE</p><strong className="mt-1 block text-xl">{room.squad_size}</strong></div>
              <div className="rounded bg-[var(--surface-alt)] p-4"><p className="text-[10px] text-[var(--muted)]">BID RULES</p><strong className="mt-1 block text-xl">{room.bid_timer_seconds}s / £{room.bid_increment_millions}M</strong></div>
            </div>
            <div className="mb-6 flex items-center gap-2"><Users size={17}/><h2 className="font-serif text-xl">Managers in this room</h2></div>
            <div className="grid gap-2 sm:grid-cols-2">
              {memberships.map((membership) => {
                const person = participantById.get(membership.participant_id);
                const removed = Boolean(person?.removed_at);
                return <div key={membership.id} className={`flex items-center justify-between gap-3 rounded border border-[var(--line)] px-4 py-3 ${removed ? "opacity-55" : ""}`}><div><strong className="block text-sm">{membership.team_name}</strong><span className="text-xs text-[var(--muted)]">{person?.display_name ?? "Manager"}{person?.role === "host" ? " · Host" : ""}{removed ? " · Removed" : ""}</span></div><div className="flex items-center gap-3"><span className="font-mono text-[10px] text-[var(--muted)]">SLOT {membership.slot_number}</span>{myRole === "host" && room && ["lobby","countdown","live","paused"].includes(room.status) && person && person.role !== "host" && !removed && <button disabled={busy} onClick={() => void removeParticipant(person)} className="rounded border border-[#9d321c]/40 px-2 py-1 text-[10px] font-semibold text-[var(--accent)] disabled:opacity-40" aria-label={`Remove ${person.display_name}`}>REMOVE</button>}</div></div>;
              })}
              {Array.from({ length: Math.max(0, room.manager_count - memberships.length) }, (_, index) => <div key={`waiting-${index}`} className="flex items-center gap-3 rounded border border-dashed border-[var(--line)] px-4 py-3 text-sm text-[var(--muted)]"><Users size={14}/>Waiting for manager {memberships.length + index + 1}</div>)}
            </div>
            {room.status === "live" && activeLot && (
              <section className="mt-6 rounded border border-[var(--line)] bg-[var(--input-bg)] p-5 sm:p-7">
                <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
                  <div><p className="font-mono text-[10px] tracking-widest text-[var(--muted)]">LIVE LOT {activeLot.lot_number}</p><h2 className="mt-2 font-serif text-3xl">{activePlayer?.full_name ?? "Loading player…"}</h2><p className="mt-1 text-sm text-[var(--muted)]">{[activePlayer?.current_team_name, activePlayer?.current_league_name, activePlayer?.position, activePlayer?.age ? `Age ${activePlayer.age}` : null].filter(Boolean).join(" · ")}</p></div>
                  <div className="min-w-28 rounded bg-[var(--surface-alt)] px-4 py-3 text-center"><span className="block text-[10px] tracking-wider text-[var(--muted)]">TIME LEFT</span><strong className="font-mono text-3xl">{String(Math.floor(remainingSeconds / 60)).padStart(2,"0")}:{String(remainingSeconds % 60).padStart(2,"0")}</strong></div>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded bg-[var(--surface-alt)] p-4"><span className="text-[10px] text-[var(--muted)]">CURRENT BID</span><strong className="mt-1 block text-2xl">{activeLot.current_bid_millions == null ? "No bids" : money(Number(activeLot.current_bid_millions))}</strong></div>
                  <div className="rounded bg-[var(--surface-alt)] p-4"><span className="text-[10px] text-[var(--muted)]">LEADING TEAM</span><strong className="mt-1 block text-lg">{activeBidder?.team_name ?? "—"}</strong></div>
                  <div className="rounded bg-[var(--surface-alt)] p-4"><span className="text-[10px] text-[var(--muted)]">LOTS REMAINING</span><strong className="mt-1 block text-2xl">{remainingLots + 1}</strong></div>
                </div>
                <div className="mt-5 flex flex-wrap gap-2">
                  {[0,1,2].map((step) => {
                    const amount = Number(((activeLot.current_bid_millions == null ? Number(activeLot.starting_price_millions) : Number(activeLot.current_bid_millions) + Number(room.bid_increment_millions)) + step * Number(room.bid_increment_millions)).toFixed(2));
                    const isMyLead = activeLot.current_bidder_membership_id === currentMembership?.id;
                    return <button key={step} disabled={!currentMembership || bidBusy || remainingSeconds <= 0 || isMyLead || Number(currentMembership.remaining_purse_millions) < amount || currentMembership.squad_count >= room.squad_size} onClick={() => void placeBid(amount)} className="rounded bg-[#9d321c] px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">{bidBusy ? "PLACING…" : `BID ${money(amount)}`}</button>;
                  })}
                  <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); void placeBid(Number(bidAmount)); }}>
                    <input aria-label="Custom bid in millions" className="w-36 rounded border border-[var(--line)] px-3 py-2 text-sm" type="number" min="0.25" step="0.25" value={bidAmount} onChange={(event) => setBidAmount(event.target.value)} placeholder="Custom £M"/>
                    <button disabled={!bidAmount || bidBusy || remainingSeconds <= 0} className="rounded border border-[#9d321c] px-4 py-2 text-xs font-semibold text-[var(--accent)] disabled:opacity-40">BID</button>
                  </form>
                </div>
                <div className="mt-6"><h3 className="mb-2 font-serif text-lg">Recent bids</h3>{recentBids.length ? <ol className="grid gap-2">{recentBids.map((bid) => <li key={bid.id} className="flex justify-between rounded border border-[var(--line)] px-3 py-2 text-sm"><span>{memberships.find((membership) => membership.id === bid.membership_id)?.team_name ?? "Manager"}{activeLot.current_bidder_membership_id === bid.membership_id && Number(activeLot.current_bid_millions) === Number(bid.amount_millions) ? " · Leading" : ""}</span><strong>{money(Number(bid.amount_millions))}</strong></li>)}</ol> : <p className="text-sm text-[var(--muted)]">No bids yet. Opening price: {money(Number(activeLot.starting_price_millions))}.</p>}</div>
              </section>
            )}
            {room.status === "live" && !activeLot && <div className="mt-6 rounded border border-[var(--line)] bg-[var(--surface-alt)] p-5"><strong>Preparing next lot…</strong><p className="mt-1 text-sm text-[var(--muted)]">The database is advancing the shared auction queue.</p></div>}
            {room.status === "completed" && <div className="mt-6 rounded border border-green-300 bg-green-50 p-5 text-green-800"><strong>Auction complete</strong><p className="mt-1 text-sm">Every lot in this room has been settled.</p></div>}
            <div className="mt-6 rounded border border-[var(--line)] bg-[var(--surface-alt)] p-4 text-sm"><strong className="block">Shared auction state</strong><p className="mt-1 text-[var(--muted)]">This floor reads the active lot and recent bids from Supabase. The server validates each bid and settles expired lots transactionally; all connected managers refresh the same persisted state.</p></div>
            {currentMembership && <p className="mt-4 text-xs text-[var(--muted)]">You are in slot {currentMembership.slot_number} · {currentMembership.team_name}.</p>}
          </section>
        )}

        {(error || notice) && <div role="status" className={`mt-5 rounded border px-4 py-3 text-sm ${error ? "border-red-300 bg-red-50 text-red-800" : "border-green-300 bg-green-50 text-green-800"}`}>{error || notice}</div>}
        <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4 text-[10px] tracking-wider text-[var(--muted)]"><span>◈ DRAFTLEDGER</span><span>GUEST ACCESS · ROOM-MEMBERSHIP CHECKS</span></footer>
      </div>
    </main>
  );
}
