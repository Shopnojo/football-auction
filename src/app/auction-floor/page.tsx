"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { LoaderCircle, Gavel, Users, Trophy, X, ShieldCheck, Download } from "lucide-react";
import { callRoomRpc, restoreAnonymousSession, selectRoomRows, getStoredAuthSession } from "@/lib/supabase-rest";

type SavedSession = { roomId: string; membershipId: string; role: "host" | "member"; displayName: string; inviteToken?: string };
type Room = { id: string; name: string; status: string; starts_at: string | null; manager_count: number; purse_millions: number; squad_size: number; bid_timer_seconds: number; bid_increment_millions: number; next_lot_at: string | null; pause_requested?: boolean };
type Membership = { id: string; room_id: string; participant_id: string; team_name: string; slot_number: number; remaining_purse_millions: number; squad_count: number };
type Participant = { id: string; room_id: string; user_id: string; removed_at: string | null };
type Lot = { id: string; room_id: string; player_id: string; lot_number: number; status: string; starting_price_millions: number; current_bid_millions: number | null; current_bidder_membership_id: string | null; ends_at: string | null; closed_at: string | null };
type Player = { id: string; full_name: string; age: number | null; nationality?: string | null; current_team_name: string | null; current_league_name: string | null; position: string | null; photo_url: string | null; five_season_average_rating?: number | null; rating_seasons_available?: number | null };
type Bid = { id: string; membership_id: string; amount_millions: number; placed_at: string; accepted: boolean };
type Sale = { id: string; player_id: string; player_name: string; team_name: string; sale_price_millions: number; sold_at: string };
type SquadPlayer = { id: string; full_name: string; age: number | null; position: string | null; photo_url: string | null; five_season_average_rating?: number | null; rating_seasons_available?: number | null; sale_price_millions: number };
type ResumePresence = { expected: number; present: number; all_present: boolean; freshness_seconds: number; participants: { participant_id: string; display_name: string; role: string; present: boolean; last_seen_at?: string | null }[] };

const positionGroup = (position: string | null) => {
  const p = (position ?? "").toUpperCase();
  if (p === "GK" || p.includes("GOALKEEPER")) return "GK";
  if (["DEF","DF","CB","LB","RB","LWB","RWB"].includes(p) || p.includes("DEF")) return "DEF";
  if (["MID","MF","CM","CDM","CAM","LM","RM"].includes(p) || p.includes("MID")) return "MID";
  return "FWD";
};
const positionOrder = (position: string | null) => ["GK","DEF","MID","FWD"].indexOf(positionGroup(position));
const SESSION_KEY = "draftledger.room.session.v1";
const money = (n: number) => "£" + Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 }) + "M";

function triggerHaptic(pattern: number | number[]) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(pattern);
    }
  } catch {
    // Haptics are optional and must never interrupt auction actions.
  }
}
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? "").join("") || "FC";

const NATIONALITY_CODES: Record<string, string> = {
  argentina:"AR", australia:"AU", austria:"AT", belgium:"BE", brazil:"BR", cameroon:"CM", canada:"CA", chile:"CL", china:"CN", colombia:"CO", croatia:"HR", "côte d'ivoire":"CI", "ivory coast":"CI", denmark:"DK", egypt:"EG", england:"GB", finland:"FI", france:"FR", germany:"DE", ghana:"GH", greece:"GR", hungary:"HU", iceland:"IS", india:"IN", iran:"IR", iraq:"IQ", ireland:"IE", israel:"IL", italy:"IT", jamaica:"JM", japan:"JP", mexico:"MX", morocco:"MA", netherlands:"NL", "new zealand":"NZ", nigeria:"NG", norway:"NO", paraguay:"PY", peru:"PE", poland:"PL", portugal:"PT", romania:"RO", "saudi arabia":"SA", senegal:"SN", serbia:"RS", slovakia:"SK", slovenia:"SI", "south africa":"ZA", "south korea":"KR", "korea republic":"KR", spain:"ES", sweden:"SE", switzerland:"CH", tunisia:"TN", turkey:"TR", ukraine:"UA", "united states":"US", usa:"US", uruguay:"UY", venezuela:"VE", wales:"GB", scotland:"GB", "democratic republic of the congo":"CD", "dr congo":"CD", "congo dr":"CD", "bosnia and herzegovina":"BA", "czech republic":"CZ", czechia:"CZ", "north macedonia":"MK", "cape verde":"CV", mali:"ML", algeria:"DZ", angola:"AO", "burkina faso":"BF", "equatorial guinea":"GQ", gabon:"GA", guinea:"GN", "guinea-bissau":"GW", kenya:"KE", kosovo:"XK", montenegro:"ME", "republic of ireland":"IE", "trinidad and tobago":"TT", "united arab emirates":"AE", uzbekistan:"UZ", zambia:"ZM", zimbabwe:"ZW"
};
const nationalityFlag = (nationality?: string | null) => {
  const key = nationality?.trim().toLocaleLowerCase();
  const code = key ? NATIONALITY_CODES[key] : undefined;
  if (!code) return null;
  return code === "XK" ? "🇽🇰" : String.fromCodePoint(...code.split("").map(letter => 127397 + letter.charCodeAt(0)));
};
const nationalityFlagUrl = (nationality?: string | null) => {
  const key = nationality?.trim().toLocaleLowerCase();
  const code = key ? NATIONALITY_CODES[key] : undefined;
  return code && code !== "XK" ? `https://flagcdn.com/w320/${code.toLowerCase()}.png` : null;
};


const TEAM_LOGO_IDS: Record<string, number> = {
  "arsenal":42,"aston villa":66,"bournemouth":35,"brentford":55,"brighton":51,"chelsea":49,
  "crystal palace":52,"everton":45,"fulham":36,"ipswich town":57,"leicester city":46,
  "liverpool":40,"manchester city":50,"manchester united":33,"newcastle united":34,
  "nottingham forest":65,"southampton":41,"tottenham hotspur":47,"west ham united":48,"wolverhampton wanderers":39,
  "real madrid":541,"barcelona":529,"atletico madrid":530,"atlético madrid":530,"sevilla":536,
  "bayern munich":157,"borussia dortmund":165,"bayer leverkusen":168,"rb leipzig":173,
  "juventus":496,"inter":505,"inter milan":505,"ac milan":489,"napoli":492,"roma":497,
  "paris saint germain":85,"paris saint-germain":85,"psg":85,"marseille":81,"ajax":194,
  "benfica":211,"porto":212,"sporting cp":228,"celtic":247,"rangers":257
};
const LEAGUE_LOGO_IDS: Record<string, number> = {
  "premier league":39,"la liga":140,"laliga":140,"bundesliga":78,"serie a":135,"ligue 1":61,
  "uefa champions league":2,"champions league":2,"uefa europa league":3,"europa league":3,
  "eredivisie":88,"primeira liga":94,"portuguese league":94,"saudi pro league":307,
  "mls":253,"major league soccer":253,"indian super league":323
};
const logoKey = (value?: string | null) => (value ?? "").trim().toLocaleLowerCase().replace(/\\s+/g, " ");
const teamLogoUrl = (team?: string | null) => {
  const id = TEAM_LOGO_IDS[logoKey(team)];
  return id ? `https://media.api-sports.io/football/teams/${id}.png` : null;
};
const leagueLogoUrl = (league?: string | null) => {
  const id = LEAGUE_LOGO_IDS[logoKey(league)];
  return id ? `https://media.api-sports.io/football/leagues/${id}.png` : null;
};

export default function AuctionFloorPage() {
  const [saved, setSaved] = useState<SavedSession | null>(null);
  const [room, setRoom] = useState<Room | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [removedFromRoom, setRemovedFromRoom] = useState(false);
  const [lots, setLots] = useState<Lot[]>([]);
  const [player, setPlayer] = useState<Player | null>(null);
  const [nextPlayer, setNextPlayer] = useState<Player | null>(null);
  const [bids, setBids] = useState<Bid[]>([]);
  const [squad, setSquad] = useState<SquadPlayer[]>([]);
  const [remaining, setRemaining] = useState(0);
  const [customBid, setCustomBid] = useState("");
  const [pendingCount, setPendingCount] = useState(0);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [saleMessage, setSaleMessage] = useState("");
  const [saleCelebration, setSaleCelebration] = useState<Sale | null>(null);
  const [unsoldCelebration, setUnsoldCelebration] = useState<string | null>(null);
  const [showSquad, setShowSquad] = useState(false);
  const [loading, setLoading] = useState(true);
  const [endingAuction, setEndingAuction] = useState(false);
  const [transitionRemaining, setTransitionRemaining] = useState(0);
  const [openingRemaining, setOpeningRemaining] = useState(0);
  const [resumePresence, setResumePresence] = useState<ResumePresence | null>(null);
  const [presenceNow, setPresenceNow] = useState(Date.now());
  const lastPresenceHeartbeat = useRef(0);
  const seenBidIds = useRef<Set<string> | null>(null);
  const lastSaleId = useRef<string | null>(null);
  const settlementInFlight = useRef(false);
  const advanceInFlight = useRef(false);
  const toastTimer = useRef<number | null>(null);
  const saleTimer = useRef<number | null>(null);
  const celebrationTimer = useRef<number | null>(null);
  const unsoldTimer = useRef<number | null>(null);
  const lastUnsoldLotId = useRef<string | null>(null);
  const bidHapticIds = useRef<Set<string>>(new Set());
  const lastHapticCountdown = useRef<{ lotId: string; second: number } | null>(null);
  const roomId = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("roomId") ?? "" : "";

  useEffect(() => {
    const clock = window.setInterval(() => setPresenceNow(Date.now()), 1000);
    return () => window.clearInterval(clock);
  }, []);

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
    await restoreAnonymousSession();
    if (Date.now() - lastPresenceHeartbeat.current >= 8000) {
      await callRoomRpc("heartbeat_auction_room_presence", { p_room_id: saved.roomId }, saved.displayName);
      lastPresenceHeartbeat.current = Date.now();
    }
    const readiness = await callRoomRpc<ResumePresence>("get_auction_resume_readiness", { p_room_id: saved.roomId }, saved.displayName);
    setResumePresence(readiness);
    const rooms = await selectRoomRows<Room>("auction_rooms", { id: `eq.${saved.roomId}`, select: "id,name,status,starts_at,manager_count,purse_millions,squad_size,bid_timer_seconds,bid_increment_millions,next_lot_at,pause_requested" }, saved.displayName);
    if (!rooms[0]) throw new Error("This room is unavailable to your session.");
    const [members, participantRows, lotRows] = await Promise.all([
      selectRoomRows<Membership>("memberships", { room_id: `eq.${saved.roomId}`, select: "id,room_id,participant_id,team_name,slot_number,remaining_purse_millions,squad_count", order: "slot_number.asc" }, saved.displayName),
      selectRoomRows<Participant>("participants", { room_id: `eq.${saved.roomId}`, select: "id,room_id,user_id,removed_at" }, saved.displayName),
      selectRoomRows<Lot>("auction_lots", { room_id: `eq.${saved.roomId}`, select: "id,room_id,player_id,lot_number,status,starting_price_millions,current_bid_millions,current_bidder_membership_id,ends_at,closed_at", order: "lot_number.asc", limit: "2000" }, saved.displayName),
    ]);
    const activeMembers = members.filter(m => participantRows.some(p => p.id === m.participant_id && !p.removed_at));
    const ownMembership = members.find(m => m.id === saved.membershipId);
    if (ownMembership && participantRows.some(p => p.id === ownMembership.participant_id && p.removed_at)) {
      setRemovedFromRoom(true);
      return;
    }
    const active = lotRows.find(lot => lot.status === "active") ?? null;
    const nextQueued = lotRows.find(lot => lot.status === "queued") ?? null;
    const [players, bidRows, saleRows, latestSale, nextPlayers] = await Promise.all([
      active ? selectRoomRows<Player>("player_catalogue_with_rating", { id: `eq.${active.player_id}`, select: "id,full_name,age,nationality,current_team_name,current_league_name,position,photo_url,five_season_average_rating,rating_seasons_available" }, saved.displayName) : Promise.resolve([] as Player[]),
      active ? selectRoomRows<Bid>("auction_bids", { lot_id: `eq.${active.id}`, select: "id,membership_id,amount_millions,placed_at,accepted", order: "placed_at.desc", limit: "30" }, saved.displayName) : Promise.resolve([] as Bid[]),
      selectRoomRows<Sale>("auction_sales", { buyer_membership_id: `eq.${saved.membershipId}`, select: "id,player_id,sale_price_millions,sold_at,buyer_membership_id", order: "sold_at.desc", limit: "100" }, saved.displayName),
      callRoomRpc<Sale | null>("get_latest_auction_sale", { p_room_id: saved.roomId }, saved.displayName),
      !active && nextQueued ? selectRoomRows<Player>("player_catalogue_with_rating", { id: `eq.${nextQueued.player_id}`, select: "id,full_name,age,nationality,current_team_name,current_league_name,position,photo_url,five_season_average_rating,rating_seasons_available" }, saved.displayName) : Promise.resolve([] as Player[]),
    ]);

    if (seenBidIds.current === null) seenBidIds.current = new Set(bidRows.map(b => b.id));
    else {
      const fresh = bidRows.filter(b => !seenBidIds.current?.has(b.id)).reverse();
      for (const bid of fresh) {
        const team = activeMembers.find(m => m.id === bid.membership_id)?.team_name ?? "A team";
        if (!bidHapticIds.current.has(bid.id)) {
          bidHapticIds.current.add(bid.id);
          triggerHaptic(bid.membership_id === saved.membershipId ? 35 : [18, 25, 18]);
        }
        if (bid.membership_id !== saved.membershipId) {
          setToast(`${team} has bid`);
          if (toastTimer.current) window.clearTimeout(toastTimer.current);
          toastTimer.current = window.setTimeout(() => setToast(""), 3200);
        }
      }
      bidRows.forEach(b => seenBidIds.current?.add(b.id));
    }
    if (latestSale?.id) {
      if (lastSaleId.current !== latestSale.id) {
        setSaleMessage(latestSale.player_name + " is sold to " + latestSale.team_name + " for " + money(Number(latestSale.sale_price_millions)) + ".");
        setSaleCelebration(latestSale);
        setUnsoldCelebration(null);
        // Vibration is best-effort: unsupported browsers or denied device APIs must not interrupt sale feedback.
        triggerHaptic([70, 35, 140]);
        if (saleTimer.current) window.clearTimeout(saleTimer.current);
        if (celebrationTimer.current) window.clearTimeout(celebrationTimer.current);
        saleTimer.current = window.setTimeout(() => setSaleMessage(""), 10000);
        celebrationTimer.current = window.setTimeout(() => setSaleCelebration(null), 4600);
      }
      lastSaleId.current = latestSale.id;
    }
    const salePlayerIds = saleRows.map(s => s.player_id);
    const squadPlayers = salePlayerIds.length ? await selectRoomRows<Player>("player_catalogue_with_rating", { id: `in.(${salePlayerIds.join(",")})`, select: "id,full_name,age,position,photo_url,five_season_average_rating,rating_seasons_available" }, saved.displayName) : [];
    const priceByPlayer = new Map(saleRows.map(s => [s.player_id, Number(s.sale_price_millions)]));
    setSquad(squadPlayers.map(p => ({ ...p, sale_price_millions: priceByPlayer.get(p.id) ?? 0 })).sort((a,b) => positionOrder(a.position)-positionOrder(b.position) || a.full_name.localeCompare(b.full_name)));
    setRoom(rooms[0]); setMemberships(activeMembers); setLots(lotRows); setPlayer(players[0] ?? null); setNextPlayer(nextPlayers[0] ?? null); setBids(bidRows);
    setRemaining(active?.ends_at ? Math.max(0, Math.ceil((new Date(active.ends_at).getTime() - Date.now()) / 1000)) : 0);
    setTransitionRemaining(rooms[0].next_lot_at ? Math.max(0, Math.ceil((new Date(rooms[0].next_lot_at).getTime() - Date.now()) / 1000)) : 0);
    setOpeningRemaining(rooms[0].status === "live" && rooms[0].starts_at ? Math.max(0, Math.ceil((new Date(rooms[0].starts_at).getTime() - Date.now()) / 1000)) : 0);
  }, [saved]);

  useEffect(() => {
    if (!saved) return;
    let active = true;
    let inFlight = false;
    let retryTimer: number | null = null;
    let retryDelay = 1500;
    const run = async () => {
      if (!active || inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        await refresh();
        if (!active) return;
        setError("");
        retryDelay = 1500;
        if (retryTimer !== null) {
          window.clearTimeout(retryTimer);
          retryTimer = null;
        }
      } catch (cause) {
        if (!active) return;
        const message = cause instanceof Error ? cause.message : "Could not refresh auction state.";
        setError(message);
        // Recover quickly after a transient network failure; do not create a new guest identity.
        if (retryTimer === null) {
          retryTimer = window.setTimeout(() => {
            retryTimer = null;
            retryDelay = Math.min(retryDelay * 2, 15000);
            void run();
          }, retryDelay);
        }
      } finally {
        inFlight = false;
      }
    };
    const onOnline = () => { retryDelay = 1000; if (retryTimer !== null) window.clearTimeout(retryTimer); retryTimer = null; void run(); };
    const onOffline = () => { if (active) setError("You're offline. DraftLedger will retry when the connection returns."); };
    void run();
    const id = window.setInterval(() => void run(), 1200);
    const visible = () => { if (document.visibilityState === "visible") void run(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      active = false;
      window.clearInterval(id);
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", visible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      if (saleTimer.current) window.clearTimeout(saleTimer.current);
      if (celebrationTimer.current) window.clearTimeout(celebrationTimer.current);
    };
  }, [saved, refresh]);

  const activeLot = useMemo(() => lots.find(lot => lot.status === "active") ?? null, [lots]);
  const currentMembership = memberships.find(m => m.id === saved?.membershipId);
  const leadingTeam = memberships.find(m => m.id === activeLot?.current_bidder_membership_id);
  const queuedCount = lots.filter(l => l.status === "queued").length;
  const expectedBid = activeLot ? Number((activeLot.current_bid_millions == null ? activeLot.starting_price_millions : Number(activeLot.current_bid_millions) + Number(room?.bid_increment_millions ?? 0)).toFixed(2)) : 0;
  const displayedPrice = activeLot ? Number(activeLot.current_bid_millions ?? activeLot.starting_price_millions) : 0;
  const priceTier = displayedPrice >= 200 ? "200" : displayedPrice >= 150 ? "150" : displayedPrice >= 100 ? "100" : displayedPrice >= 50 ? "50" : "base";
  const isMyLead = !!activeLot && activeLot.current_bidder_membership_id === saved?.membershipId;

  useEffect(() => {
    if (!activeLot?.ends_at) { setRemaining(0); return; }
    const tick = () => setRemaining(Math.max(0, Math.ceil((new Date(activeLot.ends_at as string).getTime() - Date.now()) / 1000)));
    tick(); const id = window.setInterval(tick, 250); return () => window.clearInterval(id);
  }, [activeLot?.id, activeLot?.ends_at]);

  useEffect(() => {
    if (room?.status !== "live" || !activeLot || remaining <= 0 || remaining > 10) return;
    const previous = lastHapticCountdown.current;
    if (previous?.lotId === activeLot.id && previous.second === remaining) return;
    if (previous?.lotId !== activeLot.id) {
      lastHapticCountdown.current = { lotId: activeLot.id, second: remaining };
      return;
    }
    lastHapticCountdown.current = { lotId: activeLot.id, second: remaining };
    // Physical vibration is best-effort on supported mobile browsers. The CSS heartbeat
    // below remains the universal visual countdown cue on desktop and unsupported devices.
    triggerHaptic(remaining <= 2 ? [28, 34, 28] : remaining <= 5 ? 22 : 10);
  }, [room?.status, activeLot?.id, remaining]);

  useEffect(() => {
    if (room?.status !== "live" || !room.starts_at) { setOpeningRemaining(0); return; }
    const tick = () => setOpeningRemaining(Math.max(0, Math.ceil((new Date(room.starts_at as string).getTime() - Date.now()) / 1000)));
    tick(); const id = window.setInterval(tick, 100); return () => window.clearInterval(id);
  }, [room?.status, room?.starts_at]);

  useEffect(() => {
    if (!room?.next_lot_at) { setTransitionRemaining(0); return; }
    const tick = () => setTransitionRemaining(Math.max(0, Math.ceil((new Date(room.next_lot_at as string).getTime() - Date.now()) / 1000)));
    tick(); const id = window.setInterval(tick, 250); return () => window.clearInterval(id);
  }, [room?.next_lot_at]);

  useEffect(() => {
    if (!saved || room?.status !== "live" || !activeLot || remaining > 0 || saleCelebration || unsoldCelebration || settlementInFlight.current) return;
    settlementInFlight.current = true;
    void callRoomRpc("settle_auction_lot", { p_lot_id: activeLot.id }, saved.displayName)
      .then(async result => {
        const settled = result as { status?: string };
        if (settled?.status === "unsold") {
          if (lastUnsoldLotId.current !== activeLot.id) {
            lastUnsoldLotId.current = activeLot.id;
            triggerHaptic([55, 35, 85]);
          }
          setUnsoldCelebration(player?.full_name ?? "Player");
          if (unsoldTimer.current) window.clearTimeout(unsoldTimer.current);
          unsoldTimer.current = window.setTimeout(() => setUnsoldCelebration(null), 1800);
        }
        await refresh();
      })
      .catch(cause => setError(cause instanceof Error ? cause.message : "Lot settlement failed. It will retry."))
      .finally(() => { settlementInFlight.current = false; });
  }, [saved, room?.status, activeLot?.id, remaining, refresh, saleCelebration, unsoldCelebration]);

  useEffect(() => {
    if (!saved || room?.status !== "live" || activeLot || saleCelebration || unsoldCelebration || transitionRemaining > 0 || !room.next_lot_at || advanceInFlight.current) return;
    advanceInFlight.current = true;
    void callRoomRpc("advance_auction_lot", { p_room_id: saved.roomId }, saved.displayName)
      .then(() => refresh())
      .catch(cause => setError(cause instanceof Error ? cause.message : "Could not advance to the next player."))
      .finally(() => { advanceInFlight.current = false; });
  }, [saved, room?.status, room?.next_lot_at, activeLot?.id, transitionRemaining, refresh, saleCelebration, unsoldCelebration]);

  function downloadSquadPng() {
    if (!saved || !room) return;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) { setError("Your browser could not create the squad image."); return; }
    const groups = ["GK", "DEF", "MID", "FWD"];
    const rows = groups.map(group => ({ group, players: squad.filter(p => positionGroup(p.position) === group) }));
    const width = 1200;
    const rowHeight = 76;
    const headerHeight = 220;
    const groupHeights = rows.map(row => 56 + Math.max(1, row.players.length) * rowHeight);
    const height = headerHeight + groupHeights.reduce((a,b)=>a+b,0) + 60;
    canvas.width = width; canvas.height = height;
    ctx.fillStyle = "#e9e8e2"; ctx.fillRect(0,0,width,height);
    ctx.fillStyle = "#fbfaf6"; ctx.fillRect(36,36,width-72,height-72);
    ctx.fillStyle = "#9d321c"; ctx.fillRect(36,36,10,height-72);
    ctx.fillStyle = "#20221e"; ctx.font = "bold 20px Arial"; ctx.fillText("DRAFTLEDGER",76,82);
    const teamName = memberships.find(m => m.id === saved.membershipId)?.team_name ?? "My Squad";
    ctx.font = "bold 42px Georgia"; ctx.fillText(teamName,76,145);
    ctx.fillStyle = "#77766e"; ctx.font = "22px Arial"; ctx.fillText("AUCTION SQUAD  ·  " + squad.length + "/" + room.squad_size + " PLAYERS",76,185);
    let y = headerHeight;
    for (const row of rows) {
      ctx.fillStyle = "#9d321c"; ctx.font = "bold 22px Arial"; ctx.fillText(row.group,76,y+25);
      ctx.fillStyle = "#dedbd2"; ctx.fillRect(76,y+38,width-152,2);
      y += 48;
      if (!row.players.length) {
        ctx.fillStyle = "#89867c"; ctx.font = "20px Arial"; ctx.fillText("No players yet",88,y+28); y += rowHeight;
      } else {
        for (const p of row.players) {
          ctx.fillStyle = "#f0eee7"; ctx.fillRect(76,y,width-152,62);
          ctx.fillStyle = "#20221e"; ctx.font = "bold 22px Arial"; ctx.fillText(p.full_name,94,y+27);
          ctx.fillStyle = "#77766e"; ctx.font = "17px Arial";
          const meta = [p.position ?? "Position unavailable", p.age ? "Age " + p.age : "", p.five_season_average_rating != null ? "Rating " + Number(p.five_season_average_rating).toFixed(2)+"/10" : "Rating unavailable"].filter(Boolean).join("  ·  ");
          ctx.fillText(meta,94,y+50);
          ctx.textAlign = "right"; ctx.fillStyle = "#20221e"; ctx.font = "bold 20px Arial"; ctx.fillText(money(p.sale_price_millions),width-94,y+38); ctx.textAlign = "left";
          y += rowHeight;
        }
      }
      y += 8;
    }
    const link = document.createElement("a");
    link.download = teamName.toLowerCase().replace(/[^a-z0-9]+/g,"-") + "-squad.png";
    link.href = canvas.toDataURL("image/png");
    link.click();
  }
  async function pauseAuction() {
    if (!saved || saved.role !== "host" || !room || !resumePresence?.all_present) return;
    setError("");
    try {
      await callRoomRpc("request_auction_pause", { p_room_id: saved.roomId }, saved.displayName);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not pause the auction.");
    }
  }

  async function resumeAuction() {
    if (!saved || saved.role !== "host" || !room) return;
    setError("");
    try {
      await callRoomRpc("resume_auction_room", { p_room_id: saved.roomId }, saved.displayName);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not resume the auction.");
    }
  }

  async function endAuction() {
    if (!saved || saved.role !== "host" || endingAuction) return;
    if (!window.confirm("End the auction for everyone now? Unsold and queued players will not be auctioned.")) return;
    setEndingAuction(true);
    setError("");
    try {
      await callRoomRpc("end_auction_room", { p_room_id: saved.roomId }, saved.displayName);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not end the auction.");
    } finally {
      setEndingAuction(false);
    }
  }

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
      triggerHaptic([35, 25, 45]);
      setCustomBid("");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Bid was rejected. The auction state will refresh.");
      await refresh().catch(() => undefined);
    } finally { setPendingCount(n => Math.max(0, n - 1)); }
  }

  const renderTeamCard = (membership: Membership, index: number) => {
    const mine = membership.id === saved?.membershipId;
    const leading = membership.id === activeLot?.current_bidder_membership_id;
    const disabled = !mine || !activeLot || isMyLead || remaining <= 0 || Number(membership.remaining_purse_millions) < expectedBid || membership.squad_count >= (room?.squad_size ?? 0);
    return <aside className={`auction-team-card flex min-w-0 flex-col rounded-2xl border p-4 shadow-sm ${mine ? "auction-team-card-mine" : ""} ${leading ? "auction-team-card-leading border-[#b44b2b] bg-[#fff0e9]" : "border-[#dedbd2] bg-[var(--surface)]"}`}>
      <div className="flex items-center gap-3">
        <div className={`grid h-11 w-11 shrink-0 place-items-center rounded-full font-semibold ${mine ? "bg-[#9d321c] text-white" : "bg-[#e8e5dc] text-[#5e5c54]"}`}>{initials(membership.team_name)}</div>
        <div className="min-w-0"><p className="text-[10px] uppercase tracking-[.18em] text-[#89867c]">Team {index + 1}{mine ? " · You" : ""}</p><h2 className="truncate font-serif text-lg">{membership.team_name}</h2></div>
      </div>
      {leading && <div className="mt-3 rounded-lg bg-[#9d321c] px-3 py-2 text-xs font-semibold text-white">Leading bid · {money(Number(activeLot?.current_bid_millions ?? 0))}</div>}
      <p className="mt-3 text-[10px] leading-relaxed text-[var(--muted)]">Squad reminder: make sure you secure at least 2 goalkeepers.</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-[#f0eee7] p-2"><span className="block text-[9px] uppercase tracking-wider text-[var(--muted)]">Purse</span><strong className="text-sm">{money(Number(membership.remaining_purse_millions))}</strong></div>
        <div className="rounded-lg bg-[#f0eee7] p-2"><span className="block text-[9px] uppercase tracking-wider text-[var(--muted)]">Players</span><strong className="text-sm">{membership.squad_count}/{room?.squad_size}</strong></div>
      </div>
      {mine && <div className="mt-3 grid grid-cols-3 gap-1.5">{[0,1,2].map(step => {
        const amount = Number((expectedBid + step * Number(room?.bid_increment_millions ?? 0)).toFixed(2));
        return <button key={step} disabled={disabled || Number(membership.remaining_purse_millions) < amount} onClick={() => void placeBid(amount)} className="rounded-lg bg-[#9d321c] px-2 py-2.5 text-[10px] font-bold text-white disabled:cursor-not-allowed disabled:opacity-35">{money(amount)}</button>;
      })}</div>}
      {mine && <form className="mt-2 flex gap-1.5" onSubmit={e => { e.preventDefault(); if (customBid.trim()) void placeBid(Number(customBid)); }}>
        <input aria-label="Custom bid in millions" className="min-w-0 w-full rounded-lg border border-[#dedbd2] bg-[var(--input-bg)] px-2 py-2 text-xs" type="number" min={expectedBid} step="0.01" value={customBid} onChange={e => setCustomBid(e.target.value)} placeholder="Custom £M"/>
        <button disabled={!customBid.trim() || disabled} className="rounded-lg border border-[#9d321c] px-3 py-2 text-[10px] font-bold text-[var(--accent)] disabled:opacity-35">BID</button>
      </form>}
      {mine && <button onClick={() => setShowSquad(true)} className="mt-3 flex items-center justify-center gap-2 rounded-lg border border-[#dedbd2] px-3 py-2 text-xs font-semibold text-[#5e5c54] hover:border-[#9d321c]"><Users size={14}/> View my squad</button>}
    </aside>;
  };

  return <main className="auction-floor-root app-shell theme-dark min-h-screen bg-[var(--page)] px-3 py-4 text-[var(--text)] sm:px-6 sm:py-7">
    <div className="mx-auto max-w-[1440px]">
      <header className="mb-6 flex items-center justify-between border-b border-[var(--line)] pb-4">
        <Link href="/room" className="flex items-center gap-2 font-mono text-xs font-bold tracking-widest"><span className="text-xl text-[var(--accent)]">◈</span>DRAFTLEDGER<span className="text-[var(--accent)]">.</span></Link>
        <span className="font-mono text-[10px] tracking-widest text-[var(--muted)]">LIVE AUCTION FLOOR</span>
      </header>
      {toast && <div role="status" aria-live="polite" className="fixed right-4 top-4 z-40 rounded-xl border border-[var(--line)] bg-[var(--surface)] px-5 py-3 text-sm font-semibold shadow-lg">{toast}</div>}
      {saleMessage && <div role="status" aria-live="polite" className="fixed inset-x-3 top-16 z-50 mx-auto flex max-w-xl items-center gap-3 rounded-2xl border border-[#719b37] bg-[#f2f8e9] px-5 py-4 text-sm font-semibold text-[#314d19] shadow-xl sm:inset-x-auto"><Trophy size={20} className="shrink-0"/><span>{saleMessage}</span><button aria-label="Dismiss sale notification" onClick={() => setSaleMessage("")} className="ml-auto"><X size={16}/></button></div>}
      {unsoldCelebration && !saleCelebration && <div className="unsold-celebration" role="status" aria-live="polite"><span>LOT CLOSED</span><strong>UNSOLD</strong><p>{unsoldCelebration}</p></div>}
      {saleCelebration && <div className="sale-celebration" role="status" aria-live="assertive" aria-label={`${saleCelebration.player_name} sold to ${saleCelebration.team_name} for ${money(Number(saleCelebration.sale_price_millions))}`}>
        <div className="sale-confetti" aria-hidden="true">{Array.from({ length: 42 }, (_, i) => {
          const angle = (i * 137.5) % 360;
          const radians = angle * Math.PI / 180;
          const distance = 100 + (i % 7) * 18;
          return <i key={i} style={{ left: `${(i * 37) % 100}%`, "--confetti-x": `${Math.cos(radians) * distance}px`, "--confetti-y": `${Math.max(100, distance * 1.8)}px`, "--confetti-angle": `${angle}deg`, "--confetti-delay": `${(i % 9) * 45}ms` } as React.CSSProperties} />
        })}</div>
        <div className="sale-celebration-card"><span className="sale-celebration-kicker"><Trophy size={15}/> AUCTION MOMENT</span><div className="sale-celebration-icon"><Trophy size={34}/></div><p className="sale-celebration-label">PLAYER SOLD</p><h2>{saleCelebration.player_name}</h2><p className="sale-celebration-team">Signed by <strong>{saleCelebration.team_name}</strong></p><strong className="sale-celebration-price">{money(Number(saleCelebration.sale_price_millions))}</strong><span className="sale-celebration-footer">DRAFTLEDGER · DEAL CONFIRMED</span></div>
      </div>}
      {error && <div role="alert" className="mb-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {loading ? <div className="flex items-center gap-2 py-12 text-sm"><LoaderCircle className="animate-spin" size={16}/>Restoring your auction session…</div> : removedFromRoom ? <section className="rounded-2xl border border-red-300 bg-red-50 p-8 text-red-900"><h1 className="font-serif text-2xl">Access removed</h1><p className="mt-2 text-sm">The host removed this participant from the auction. This session can no longer access the auction floor.</p><Link href="/" className="mt-4 inline-block underline">Back to DraftLedger home</Link></section> : !saved ? <div className="rounded-xl border border-[var(--line)] bg-[var(--surface)] p-6">Your session could not be restored. <Link className="underline" href="/">Return to DraftLedger home</Link>.</div> : !room ? <div className="py-10 text-sm text-[var(--muted)]">Loading shared auction state…</div> : room.status === "completed" ? <section className="rounded-2xl border border-green-300 bg-green-50 p-8 text-green-800"><h1 className="font-serif text-3xl">Auction complete</h1><p className="mt-2">This auction has ended. Review your squad and final purchases.</p><button onClick={() => setShowSquad(true)} className="mt-5 rounded-lg bg-green-800 px-4 py-3 text-sm font-semibold text-white">Review my squad ({squad.length})</button></section> : room.status === "paused" ? <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-8"><p className="font-mono text-[10px] tracking-[.18em] text-[var(--accent)]">ROOM / {room.name.toUpperCase()}</p><h1 className="mt-2 font-serif text-3xl">Auction paused</h1><p className="mt-2 text-sm text-[var(--muted)]">The auction is frozen at its saved state. No bids or timers will advance until the host resumes it. You can safely leave and return later.</p><div className="mt-6 grid gap-3 sm:grid-cols-3"><div className="rounded-xl border border-[var(--line)] bg-[var(--input-bg)]/50 p-4"><span className="block text-[10px] uppercase tracking-wider text-[var(--muted)]">Player on the block</span><strong className="mt-2 block font-serif text-xl">{player?.full_name ?? "No active player"}</strong>{player?.current_team_name && <span className="mt-1 block text-xs text-[var(--muted)]">{player.current_team_name}</span>}</div><div className="rounded-xl border border-[var(--line)] bg-[var(--input-bg)]/50 p-4"><span className="block text-[10px] uppercase tracking-wider text-[var(--muted)]">Current bid</span><strong className="mt-2 block text-2xl">{activeLot?.current_bid_millions == null ? "No bids" : money(Number(activeLot.current_bid_millions))}</strong><span className="mt-1 block text-xs text-[var(--muted)]">Timer preserved</span></div><div className="rounded-xl border border-[var(--line)] bg-[var(--input-bg)]/50 p-4"><span className="block text-[10px] uppercase tracking-wider text-[var(--muted)]">Leading manager</span><strong className="mt-2 block text-lg">{memberships.find(m => m.id === activeLot?.current_bidder_membership_id)?.team_name ?? "No bids yet"}</strong><span className="mt-1 block text-xs text-[var(--muted)]">{memberships.length} managers · squads and purses saved</span></div></div><section className="mt-6 rounded-xl border border-[var(--line)] bg-[var(--surface-alt)] p-5"><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="font-mono text-[10px] tracking-[.18em] text-[var(--muted)]">RESUME CHECK</p><h2 className="mt-1 text-xl font-semibold">{resumePresence?.present ?? 0} / {resumePresence?.expected ?? room.manager_count} managers present</h2><p className="mt-1 text-sm text-[var(--muted)]">Every active manager must open the paused room. Presence refreshes automatically and expires after 30 seconds offline.</p></div><div className="font-mono text-2xl">{resumePresence?.all_present ? "READY" : "WAITING"}</div></div><div className="mt-4 h-2 overflow-hidden rounded-full bg-[var(--line)]"><div className="h-full rounded-full bg-[var(--accent)] transition-all" style={{width:`${Math.min(100,((resumePresence?.present ?? 0)/Math.max(1,resumePresence?.expected ?? room.manager_count))*100)}%`}}/></div><div className="mt-4 grid gap-2 sm:grid-cols-2">{(resumePresence?.participants ?? []).map(person => <div key={person.participant_id} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] px-3 py-2"><span className="text-sm">{person.display_name}{person.role === "host" ? " · Host" : ""}</span><span className={`text-xs font-semibold ${person.present ? "text-emerald-400" : "text-amber-300"}`}>{person.present ? "PRESENT" : "WAITING"}</span></div>)}</div><p className="mt-3 font-mono text-xs text-[var(--muted)]">NEXT CHECK-IN EXPIRY · {(() => { const expiries = (resumePresence?.participants ?? []).filter(person => person.present && person.last_seen_at).map(person => Math.max(0, Math.ceil((new Date(person.last_seen_at as string).getTime() + 30000 - presenceNow) / 1000))); return expiries.length ? `${Math.min(...expiries)}s` : "—"; })()}</p></section><div className="mt-5 flex flex-wrap gap-3"><button onClick={() => setShowSquad(true)} className="rounded-lg border border-[var(--line)] px-4 py-3 text-sm font-semibold">View my squad ({squad.length})</button>{saved.role === "host" && <button disabled={!resumePresence?.all_present} onClick={() => void resumeAuction()} className="rounded-lg bg-[var(--accent)] px-4 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40">{resumePresence?.all_present ? "Resume auction" : "Waiting for all managers"}</button>}<Link href="/" className="rounded-lg border border-[var(--line)] px-4 py-3 text-sm font-semibold">Home</Link></div><p className="mt-5 text-xs text-[var(--muted)]">Returning to the landing page does not resume the auction. The host controls when bidding restarts.</p></section> : room.status !== "live" ? <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-8"><h1 className="font-serif text-2xl">Waiting for the auction</h1><p className="mt-2 text-sm text-[var(--muted)]">{room.status === "paused" ? "The host has paused this auction. All squads, purses and auction history are preserved." : room.pause_requested ? "The host has requested a pause. The current player round will finish before the auction pauses." : "The room is currently " + room.status + ". The floor will update automatically."}</p><Link href="/" className="mt-4 ml-4 inline-block underline">Back to lobby</Link></section> : openingRemaining > 0 ? <section className="flex min-h-[65vh] flex-col items-center justify-center rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-8 text-center"><div className="grid h-16 w-16 place-items-center rounded-full bg-[#f0eee7]"><LoaderCircle size={28} className="animate-spin text-[var(--accent)]"/></div><p className="mt-6 font-mono text-[10px] tracking-[.2em] text-[var(--accent)]">DRAFTLEDGER / AUCTION START</p><h1 className="mt-2 font-serif text-3xl sm:text-4xl">Opening the auction floor…</h1><p className="mt-3 max-w-md text-sm leading-6 text-[var(--muted)]">All managers are connected. The first player will appear together when the shared countdown reaches zero.</p><div className="mt-6 font-mono text-3xl text-[var(--accent)]">{openingRemaining}</div></section> : <section>
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><p className="font-mono text-[10px] tracking-[.2em] text-[var(--muted)]">ROOM / {room.name.toUpperCase()}</p><h1 className="mt-1 font-serif text-3xl sm:text-4xl">Auction Floor</h1></div><div className="flex flex-wrap items-center gap-2">{saved.role === "host" && room.status === "live" && <button onClick={() => void pauseAuction()} className="rounded-full border border-[#77766e] px-4 py-2 text-xs font-semibold text-[#5e5c54]">{room.pause_requested ? "Pause pending…" : "Pause auction"}</button>}{saved.role === "host" && <button onClick={() => void endAuction()} disabled={endingAuction} className="rounded-full border border-[#9d321c] bg-[#9d321c] px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">{endingAuction ? "Ending auction…" : "End auction"}</button>}<div className="rounded-full border border-[var(--line)] bg-[var(--surface)] px-4 py-2 text-xs text-[var(--muted)]"><ShieldCheck size={14} className="mr-2 inline text-[#719b37]"/>Private squad access</div></div></div>
        {activeLot ? <div className="grid min-w-0 gap-4">
          <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(280px,.78fr)_minmax(0,2fr)]">
            <aside className="min-w-0">{(() => { const own = memberships.find(m => m.id === saved.membershipId); return own ? renderTeamCard(own, Math.max(0, memberships.findIndex(m => m.id === own.id))) : <div className="rounded-2xl border border-dashed border-[var(--line)] p-4 text-sm text-[#89867c]">Loading your team card…</div>; })()}</aside>
          <section key={activeLot.id} style={{ "--player-flag-image": nationalityFlagUrl(player?.nationality) ? `url("${nationalityFlagUrl(player?.nationality)}")` : "none" } as React.CSSProperties} className="player-card-enter player-flag-stage min-w-0 overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-sm">
            <div className="flex items-center justify-between border-b border-[#e6e3da] px-5 py-4"><div><p className="font-mono text-[10px] tracking-[.2em] text-[#89867c]">LOT {activeLot.lot_number} · {queuedCount} PLAYERS IN QUEUE</p><h2 className="mt-1 font-serif text-2xl sm:text-3xl">{player?.full_name ?? "Loading player…"}</h2></div><div className={`auction-countdown min-w-[82px] rounded-xl px-3 py-2 text-center ${remaining <= 5 ? "bg-[#9d321c] text-white" : "bg-[#f0eee7]"} ${remaining <= 3 ? "is-final" : remaining <= 5 ? "is-critical" : remaining <= 10 ? "is-urgent" : ""}`}><span className="block text-[9px] tracking-widest">TIME LEFT</span><strong className="font-mono text-2xl">{String(Math.floor(remaining / 60)).padStart(2,"0")}:{String(remaining % 60).padStart(2,"0")}</strong></div></div>
            <div className="grid gap-5 p-5 md:grid-cols-[minmax(130px,.8fr)_minmax(0,1.2fr)] md:items-center">
              <div className="mx-auto flex w-full max-w-[240px] flex-col items-center">
                <div className="player-portrait relative flex aspect-[4/5] w-full items-center justify-center overflow-hidden rounded-2xl bg-[#e8e5dc]">{player?.photo_url ? <img src={player.photo_url} alt={player.full_name} className="relative z-[1] h-full w-full object-contain object-bottom" /> : <div className="relative z-[1] grid h-24 w-24 place-items-center rounded-full bg-[#d8d5ca] text-4xl text-[var(--muted)]"><Gavel size={42}/></div>}</div>
                <p className="mt-2 text-[10px] uppercase tracking-[.2em] text-[#89867c]">Player on the block</p>
              </div>
              <div className="player-profile-panel min-w-0">
                <p className="mb-3 font-mono text-[10px] tracking-[.18em] text-[#89867c]">PLAYER PROFILE</p>
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-[#f0eee7] p-3"><span className="block text-[9px] uppercase tracking-wider text-[#89867c]">Age</span><strong>{player?.age ?? "—"}</strong></div>
                  <div className="rounded-xl bg-[#f0eee7] p-3"><span className="block text-[9px] uppercase tracking-wider text-[#89867c]">Position</span><strong>{player?.position ?? "—"}</strong></div>
                  <div className="player-rating-card"><span className="player-rating-label">Average rating</span><strong className="player-rating-value">{player?.five_season_average_rating != null ? Number(player.five_season_average_rating).toFixed(2) : "N/A"}</strong><span className="player-rating-scale">OUT OF 10</span><span className="player-rating-seasons">{player?.rating_seasons_available ? "Based on " + player.rating_seasons_available + " season(s)" : "No rating data"}</span></div>
                  <div className="col-span-2 rounded-xl bg-[#f0eee7] p-3"><span className="block text-[9px] uppercase tracking-wider text-[#89867c]">Current team</span><div className="mt-2 flex min-h-9 items-center gap-3">{teamLogoUrl(player?.current_team_name) && <img src={teamLogoUrl(player?.current_team_name)!} alt="" aria-hidden="true" className="h-9 w-9 shrink-0 object-contain" onError={event => { event.currentTarget.style.display = "none"; }} />}<strong>{player?.current_team_name ?? "—"}</strong></div></div>
                  <div className="col-span-2 rounded-xl bg-[#f0eee7] p-3"><span className="block text-[9px] uppercase tracking-wider text-[#89867c]">League</span><div className="mt-2 flex min-h-9 items-center gap-3">{leagueLogoUrl(player?.current_league_name) && <img src={leagueLogoUrl(player?.current_league_name)!} alt="" aria-hidden="true" className="h-9 w-9 shrink-0 object-contain" onError={event => { event.currentTarget.style.display = "none"; }} />}<strong>{player?.current_league_name ?? "—"}</strong></div></div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <div key={activeLot.id + "-" + (activeLot.current_bid_millions ?? "opening")} className={`current-price-panel price-tier-${priceTier} rounded-xl border p-3`}><span className="block text-[9px] uppercase tracking-wider text-[#89867c]">Current bid</span><strong className="current-price-value mt-1 block text-xl">{activeLot.current_bid_millions == null ? "No bids" : money(Number(activeLot.current_bid_millions))}</strong></div>
                  <div className="rounded-xl border border-[#e1ded5] p-3"><span className="block text-[9px] uppercase tracking-wider text-[#89867c]">Leading team</span><strong className="mt-1 block truncate text-sm">{leadingTeam?.team_name ?? "No bids yet"}</strong></div>
                </div>
                {pendingCount > 0 && <p className="mt-3 flex items-center gap-2 text-xs text-[var(--muted)]"><LoaderCircle size={14} className="animate-spin"/>{pendingCount} bid request(s) pending</p>}
              </div>
            </div>
          </section>
          </div>
          <div className="grid min-w-0 grid-cols-1 items-start gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {memberships.filter(membership => membership.id !== saved.membershipId).map((membership, index) => <div key={membership.id} className="min-w-0">{renderTeamCard(membership, index)}</div>)}
            {memberships.length < (room.manager_count ?? 0) && <div className="rounded-2xl border border-dashed border-[var(--line)] p-4 text-sm text-[#89867c]">Waiting for other teams…</div>}
          </div>
        </div> : <section className="rounded-2xl border border-[var(--line)] bg-[var(--surface)] p-8 text-center"><p className="font-mono text-[10px] tracking-[.2em] text-[#89867c]">NEXT PLAYER</p><h2 className="mt-2 font-serif text-2xl">{queuedCount ? "Next player: " + (nextPlayer?.full_name ?? "Loading…") : "Auction complete"}</h2>{room.next_lot_at && <p className="mt-2 text-sm">Coming in <strong className="font-mono text-[var(--accent)]">{transitionRemaining}s</strong></p>}{room.next_lot_at && <p className="mt-1 text-xs text-[var(--muted)]">The next player will appear automatically when the shared countdown ends.</p>}</section>}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface-alt)] px-4 py-3 text-xs text-[var(--muted)]"><span>{memberships.length} managers · {queuedCount} players queued</span><button onClick={() => setShowSquad(true)} className="font-semibold text-[var(--accent)]">My Squad ({squad.length})</button></div>
        {bids.length > 0 && <details className="mt-4 rounded-xl border border-[var(--line)] bg-[var(--surface)] p-4"><summary className="cursor-pointer font-serif text-lg">Recent bids</summary><ol className="mt-3 grid gap-2 sm:grid-cols-2">{bids.map(b => <li key={b.id} className="flex justify-between rounded-lg border border-[var(--line)] bg-[var(--input-bg)] px-3 py-2 text-sm"><span>{memberships.find(m => m.id === b.membership_id)?.team_name ?? "Manager"}</span><strong>{money(Number(b.amount_millions))}</strong></li>)}</ol></details>}
      </section>}
    </div>
    {showSquad && <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center"><section role="dialog" aria-modal="true" aria-labelledby="squad-title" className="max-h-[85vh] w-full max-w-xl overflow-hidden rounded-2xl bg-[var(--surface)] shadow-2xl"><header className="flex items-center justify-between border-b border-[var(--line)] p-5"><div><p className="font-mono text-[10px] tracking-[.2em] text-[#89867c]">PRIVATE TO YOUR TEAM</p><h2 id="squad-title" className="font-serif text-2xl">My Squad <span className="text-base text-[#89867c]">({squad.length})</span></h2></div><div className="flex items-center gap-2"><button onClick={downloadSquadPng} className="flex items-center gap-2 rounded-lg bg-[#9d321c] px-3 py-2 text-xs font-semibold text-white"><Download size={14}/> Download PNG</button><button aria-label="Close squad" onClick={() => setShowSquad(false)} className="rounded-lg p-2 hover:bg-[#f0eee7]"><X size={18}/></button></div></header><div className="max-h-[65vh] overflow-y-auto p-4">{squad.length ? <div className="grid gap-4">{["GK","DEF","MID","FWD"].map(group => { const players = squad.filter(p => positionGroup(p.position) === group); if (!players.length) return null; return <section key={group}><h3 className="mb-2 font-mono text-[10px] tracking-[.2em] text-[var(--accent)]">{group} · {players.length}</h3><ul className="grid gap-2">{players.map(p => <li key={p.id} className="flex min-w-0 items-center gap-3 rounded-xl border border-[var(--line)] bg-[var(--input-bg)] p-3"><div className="grid h-12 w-12 shrink-0 place-items-center overflow-hidden rounded-full bg-[#e8e5dc]">{p.photo_url ? <img src={p.photo_url} alt="" className="h-full w-full object-cover"/> : <span className="text-sm font-semibold">{initials(p.full_name)}</span>}</div><div className="min-w-0 flex-1"><strong className="block truncate text-sm">{p.full_name}</strong><span className="text-xs text-[var(--muted)]">{p.position ?? "Position unavailable"}{p.age ? " · Age " + p.age : ""} · Rating {p.five_season_average_rating != null ? Number(p.five_season_average_rating).toFixed(2)+"/10" : "N/A"}</span></div><strong className="shrink-0 text-sm">{money(p.sale_price_millions)}</strong></li>)}</ul></section>; })}</div> : <p className="py-10 text-center text-sm text-[var(--muted)]">No players purchased yet.</p>}</div></section></div>}
  </main>;
}
