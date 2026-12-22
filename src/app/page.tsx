"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { beginGoogleSignIn, callRoomRpc, getStoredAuthSession, selectRoomRows } from "@/lib/supabase-rest";
import { Clock3, LoaderCircle, Moon, Plus, RotateCcw, Sun, UserRound, Wallet, X } from "lucide-react";

type Player = { id: string; name: string; age: number; club: string; league: string; position: string; rating: number; startPrice: number; image?: string };
type Team = { name: string; manager: string; initials: string; color: string; budget: number; spent: number; squad: Player[]; };
type Activity = { time: string; text: string; type: "bid" | "sold" | "info" };
type Config = { purse: number; squadSize: number; duration: number; increment: number; managerCount: number };
const TEAM_SEEDS = [
 ["Northern XI","You","NX","#dce8cb"],["Redwood FC","M. Hayes","RF","#b5d77e"],["Ironworks","J. Patel","IW","#e5c8b9"],
 ["Canal Athletic","A. Silva","CA","#d7d0b8"],["Valley United","K. Brown","VU","#d9e3cd"],["Brickfield","T. Morgan","BF","#e0c7a6"],
 ["Westgate","R. Das","WG","#cbd8c3"],["Harbor City","L. Chen","HC","#d9c8c0"]
] as const;
const money=(n:number)=>"£"+n.toLocaleString("en-GB",{maximumFractionDigits:2})+"M";
const timeNow=()=>new Date().toLocaleTimeString("en-GB",{hour12:false});
const makeTeams=(purse:number):Team[]=>TEAM_SEEDS.map(([name,manager,initials,color])=>({name,manager,initials,color,budget:purse,spent:0,squad:[]}));

export default function AuctionRoom(){
 const [config,setConfig]=useState<Config>({purse:500,squadSize:25,duration:15,increment:.5,managerCount:8});
 const [savedAuction,setSavedAuction]=useState<{roomId:string;membershipId:string;role:"host"|"member";displayName:string;inviteToken?:string}|null>(null);
 const [savedAuctionInfo,setSavedAuctionInfo]=useState<{name:string;status:string}|null>(null);
 const [savedAuctionLoading,setSavedAuctionLoading]=useState(true);
 const [savedAuctionError,setSavedAuctionError]=useState("");
 const [googleReady,setGoogleReady]=useState(false);
 const [googleBusy,setGoogleBusy]=useState(false);
 const [googleError,setGoogleError]=useState("");
 const [myRooms,setMyRooms]=useState<{room_id:string;room_name:string;room_status:string;membership_id:string;display_name:string;team_name:string;participant_role:string;slot_number:number}[]>([]);
 const [hostName,setHostName]=useState("");
 const [hostTeam,setHostTeam]=useState("");
 const [roomName,setRoomName]=useState("DraftLedger Auction");
 const [teams,setTeams]=useState<Team[]>(()=>makeTeams(500));
 const [players,setPlayers]=useState<Player[]>([]);
 const [catalogueLoading,setCatalogueLoading]=useState(true);
 const [catalogueError,setCatalogueError]=useState("");
 const [queue,setQueue]=useState<string[]>([]);
 const [playerIndex,setPlayerIndex]=useState(0);
 const [seconds,setSeconds]=useState(30);
 const [joinedTeams,setJoinedTeams]=useState<number[]>([0]);
 const [lobbySeconds,setLobbySeconds]=useState(120);
 const [currentBid,setCurrentBid]=useState(0);
 const [leader,setLeader]=useState(-1);
 const myTeam=0;
 const [running,setRunning]=useState(false);
 const [enteredAuction,setEnteredAuction]=useState(false);
 const [dark,setDark]=useState(false);
 const [settingsOpen,setSettingsOpen]=useState(false);
 const [playerFormOpen,setPlayerFormOpen]=useState(false);
 const [toast,setToast]=useState("");
 const [customBid,setCustomBid]=useState("");
 const [activity,setActivity]=useState<Activity[]>([{time:"READY",text:"Auction room created · waiting to start",type:"info"}]);
 const [soldIds,setSoldIds]=useState<string[]>([]);
 const [unsoldIds,setUnsoldIds]=useState<string[]>([]);
 const [draft,setDraft]=useState({name:"",age:"25",club:"",league:"Premier League",position:"Midfielder",rating:"7.0",startPrice:"1"});
 const activeIds=queue;
 const activePlayerId=activeIds[playerIndex];
 const player=players.find(p=>p.id===activePlayerId);
 const complete=playerIndex>=activeIds.length;
 const currentTeam=teams[myTeam];
 const remaining=currentTeam.budget-currentTeam.spent;
 const goalkeepers=currentTeam.squad.filter(p=>p.position==="Goalkeeper").length;
 const squadFull=currentTeam.squad.length>=config.squadSize;
 const goalkeeperSlotsNeeded=Math.max(0,2-goalkeepers);
 const mustBuyGoalkeeper=player?.position!=="Goalkeeper" && currentTeam.squad.length>=config.squadSize-goalkeeperSlotsNeeded;
 const lobbyReady=joinedTeams.length>=config.managerCount;
 const soldCount=soldIds.length;
 const unsoldCount=unsoldIds.length;
 const rosterPlayers=useMemo(()=>currentTeam.squad,[currentTeam.squad]);
 const teamIndexes=Array.from({length:config.managerCount},(_,i)=>i);
 const splitAt=Math.ceil(config.managerCount/2);
 const leftTeamIndexes=teamIndexes.slice(0,splitAt);
 const rightTeamIndexes=teamIndexes.slice(splitAt);

 useEffect(()=>{let active=true;(async()=>{
  const session=getStoredAuthSession();
  if(session?.user?.id && session.user.is_anonymous===false){
   setGoogleReady(true);
   try{
    const rooms=await callRoomRpc<typeof myRooms>("list_my_auction_rooms",{},"Manager");
    if(active)setMyRooms(rooms);
   }catch{/* The room list is optional until the account has room memberships. */}
  }
  try{
   const draft=window.sessionStorage.getItem("draftledger.host.form.v1");
   if(draft){
    const parsed=JSON.parse(draft) as {hostName?:string;hostTeam?:string;roomName?:string;config?:Config};
    if(parsed.hostName)setHostName(parsed.hostName);if(parsed.hostTeam)setHostTeam(parsed.hostTeam);if(parsed.roomName)setRoomName(parsed.roomName);if(parsed.config)setConfig(parsed.config);
    window.sessionStorage.removeItem("draftledger.host.form.v1");
   }
  }catch{window.sessionStorage.removeItem("draftledger.host.form.v1");}
  return ()=>{active=false};
 })();},[]);
 useEffect(()=>{let active=true;(async()=>{
  try{
   const raw=window.localStorage.getItem("draftledger.room.session.v1");
   if(!raw){setSavedAuctionLoading(false);return;}
   const session=JSON.parse(raw) as {roomId?:string;membershipId?:string;role?:"host"|"member";displayName?:string;inviteToken?:string};
   if(!session.roomId||!session.membershipId||!session.role||!session.displayName){window.localStorage.removeItem("draftledger.room.session.v1");setSavedAuctionLoading(false);return;}
   setSavedAuction({roomId:session.roomId,membershipId:session.membershipId,role:session.role,displayName:session.displayName,inviteToken:session.inviteToken});
   const rows=await selectRoomRows<{id:string;name:string;status:string}>("auction_rooms",{id:`eq.${session.roomId}`,select:"id,name,status",limit:"1"},session.displayName);
   if(!active)return;
   const room=rows[0];
   if(room)setSavedAuctionInfo({name:room.name,status:room.status});
   else setSavedAuctionError("This saved room could not be found. It may have been deleted or access may have changed.");
  }catch(e){if(active)setSavedAuctionError(e instanceof Error?e.message:"Could not restore the saved auction.");}
  finally{if(active)setSavedAuctionLoading(false);}
 })();return()=>{active=false}},[]);
 useEffect(()=>{let active=true;(async()=>{try{setCatalogueLoading(true);setCatalogueError("");const rows=await selectRoomRows<{id:string;full_name:string;age:number|null;current_team_name:string|null;current_league_name:string|null;position:string|null;photo_url:string|null;five_season_average_rating:number|null;rating_seasons_available:number|null}>("player_catalogue_with_rating",{select:"id,full_name,age,current_team_name,current_league_name,position,photo_url,five_season_average_rating,rating_seasons_available",order:"full_name.asc",limit:"2000"},"Auction catalogue");if(!active)return;const mapped:Player[]=rows.map((r)=>{const raw=(r.position??"").toLowerCase();const position=raw.includes("goalkeeper")||raw==="gk"?"Goalkeeper":raw.includes("def")?"Defender":raw.includes("mid")?"Midfielder":raw.includes("forward")||raw.includes("attacker")||raw==="fw"?"Forward":"Midfielder";const rating=Number(r.five_season_average_rating??0);return{id:r.id,name:r.full_name,age:r.age??0,club:r.current_team_name??"Club unavailable",league:r.current_league_name??"League unavailable",position,rating:Number.isFinite(rating)?rating:0,startPrice:1,image:r.photo_url??undefined};});setPlayers(mapped);setQueue(mapped.map(p=>p.id));if(!mapped.length)setCatalogueError("No players were returned by the Supabase catalogue view.");}catch(e){if(active)setCatalogueError(e instanceof Error?e.message:"Could not load the Supabase player catalogue.");}finally{if(active)setCatalogueLoading(false);}})();return()=>{active=false}},[]);
 useEffect(()=>{if(!lobbyReady||running||complete)return;const timer=window.setInterval(()=>setLobbySeconds(s=>Math.max(0,s-1)),1000);return()=>window.clearInterval(timer)},[lobbyReady,running,complete]);
 useEffect(()=>{if(!lobbyReady||running||complete||lobbySeconds!==0)return;setRunning(true);setSeconds(config.duration);log("All required managers joined · auction started automatically","info");setToast("Lobby countdown complete. Auction is live.");},[lobbyReady,running,complete,lobbySeconds,config.duration]);
 useEffect(()=>{if(!lobbyReady&&!running)setLobbySeconds(120)},[lobbyReady,running]);
 useEffect(()=>{if(!running||complete||seconds!==0)return;const timeout=window.setTimeout(()=>settleLot(),200);return()=>window.clearTimeout(timeout)},[seconds,running,complete,leader,currentBid,playerIndex]);
 useEffect(()=>{if(!toast)return;const id=window.setTimeout(()=>setToast(""),2800);return()=>window.clearTimeout(id)},[toast]);
 function log(text:string,type:Activity["type"]="info"){setActivity(prev=>[{time:timeNow(),text,type},...prev].slice(0,8))}
 function joinTeam(i:number){if(i===0||joinedTeams.includes(i)||joinedTeams.length>=config.managerCount||running)return;setJoinedTeams(prev=>[...prev,i]);log(`${teams[i].name} joined the room`);setToast(`${teams[i].name} joined the room.`)}
 function createAuction(){
  if(!Number.isFinite(config.purse)||config.purse<=0||!Number.isInteger(config.squadSize)||config.squadSize<2||config.squadSize>40||config.duration!==15||!Number.isInteger(config.managerCount)||config.managerCount<2||config.managerCount>8){setToast("Check the auction settings before continuing.");return}
  if(!hostName.trim()||!hostTeam.trim()||!roomName.trim()){setToast("Add your name, team name and room name before continuing.");return}
  const auth=getStoredAuthSession();
  if(!auth?.user?.id || auth.user.is_anonymous!==false){setToast("Continue with Google first so your manager identity and auction progress can be restored on any device.");return}
  const params=new URLSearchParams({managerCount:String(config.managerCount),purse:String(config.purse),squadSize:String(config.squadSize),timer:String(config.duration),increment:String(config.increment),setup:"host"});
  window.sessionStorage.setItem("draftledger.room.setup.v1",JSON.stringify({displayName:hostName.trim(),teamName:hostTeam.trim(),roomName:roomName.trim()}));
  window.location.assign(`/room?${params.toString()}`);
 }
 function placeBid(amount:number){
  if(!running){setToast("Start the auction before bidding.");return}
  if(complete||!player){setToast("There are no players left in the queue.");return}
  if(leader===myTeam){setToast("Your team already holds the highest bid.");return}
  if(squadFull){setToast("Your squad is full.");return}
  if(mustBuyGoalkeeper){setToast("Your remaining squad slots are reserved for the two required goalkeepers.");return}
  if(amount<=currentBid){setToast(`Bid must exceed ${money(currentBid)}.`);return}
  if(amount>remaining){setToast("That bid exceeds your remaining purse.");return}
  if(currentBid===0&&amount<player.startPrice){setToast(`Opening bid must be at least ${money(player.startPrice)}.`);return}
  setCurrentBid(amount);setLeader(myTeam);setSeconds(config.duration);setCustomBid(String(amount+config.increment));
  log(`${currentTeam.name} bid ${money(amount)} for ${player.name}`,"bid");
  setToast(`You're leading at ${money(amount)}.`);
 }
 function settleLot(){
  if(complete||!player)return;
  if(leader>=0){
   const winningTeam=teams[leader];
   if(winningTeam.squad.length<config.squadSize && winningTeam.spent+currentBid<=winningTeam.budget){
    setTeams(prev=>prev.map((t,i)=>i===leader?{...t,spent:t.spent+currentBid,squad:[...t.squad,player]}:t));
    setSoldIds(prev=>[...prev,player.id]);log(`${winningTeam.name} signed ${player.name} for ${money(currentBid)}`,"sold");
   }else{setUnsoldIds(prev=>[...prev,player.id]);log(`${player.name} unsold — winning team no longer eligible`,"info")}
  }else{setUnsoldIds(prev=>[...prev,player.id]);log(`${player.name} passed — no bids`,"info")}
  setPlayerIndex(i=>i+1);setCurrentBid(0);setLeader(-1);setSeconds(config.duration);setCustomBid("");setToast("Lot settled. Next player is up.");
 }
 function restartAuction(){
  setTeams(makeTeams(config.purse));setPlayerIndex(0);setSeconds(config.duration);setCurrentBid(0);setLeader(-1);setRunning(false);setSoldIds([]);setUnsoldIds([]);setActivity([{time:timeNow(),text:"Auction reset · ready to start",type:"info"}]);setCustomBid("");setToast("Auction reset to its configured starting state.");
 }
 function applyConfig(){
  if(!Number.isFinite(config.purse)||config.purse<=0||!Number.isInteger(config.squadSize)||config.squadSize<2||config.squadSize>40||config.duration!==15||!Number.isInteger(config.managerCount)||config.managerCount<2||config.managerCount>8){setToast("Check purse, squad size and manager count.");return}
  if(soldIds.length||playerIndex>0||running){setToast("Settings can only change before the auction starts. Reset first.");return}
  setTeams(makeTeams(config.purse));setSeconds(config.duration);setLobbySeconds(120);setJoinedTeams([0]);setSettingsOpen(false);setToast("Auction settings saved. Managers can now join.");
 }
 function addPlayer(e:FormEvent<HTMLFormElement>){
  e.preventDefault();const name=draft.name.trim();if(!name){setToast("Enter a player name.");return}
  const p:Player={id:`custom-${Date.now()}`,name,age:Number(draft.age),club:draft.club.trim()||"Club not set",league:draft.league,position:draft.position,rating:Number(draft.rating),startPrice:Number(draft.startPrice)};
  if(!Number.isFinite(p.age)||p.age<16||p.age>50||!Number.isFinite(p.rating)||p.rating<0||p.rating>10||!Number.isFinite(p.startPrice)||p.startPrice<.25){setToast("Check the age, rating and starting price.");return}
  setPlayers(prev=>[...prev,p]);setQueue(prev=>[...prev,p.id]);setPlayerFormOpen(false);setDraft({name:"",age:"25",club:"",league:"Premier League",position:"Midfielder",rating:"7.0",startPrice:"1"});log(`Added ${p.name} to the player queue`);setToast(`${p.name} added to the queue.`);
 }
 const teamCards=(indices:number[])=><>{indices.map(i=>{const t=teams[i];const left=t.budget-t.spent;const isJoined=joinedTeams.includes(i);const isLocal=i===0;const gk=t.squad.filter(p=>p.position==="Goalkeeper").length;const needsGk=t.squad.length>=config.squadSize-Math.max(0,2-gk);return <article key={t.name} className={`team-card ${isLocal?"selected":""} ${i===leader?"is-leading":""}`}><div className="team-card-top"><strong>{t.name}</strong><span className={i===leader?"team-state leading":"team-state"}>{i===leader?"LEADING":isLocal?"YOUR TEAM":isJoined?"JOINED":"WAITING"}</span></div><div className="team-card-spacer"><span className="team-emblem" style={{background:t.color}}>{t.initials}</span><div className="team-mini-data"><span>AVAILABLE PURSE</span><strong>{money(left)}</strong></div></div><div className="team-card-bottom"><span>SQUAD <b>{String(t.squad.length).padStart(2,"0")}/{config.squadSize}</b></span><span>GK <b>{gk}</b></span></div>{isLocal?<div className="local-bid-panel"><div className="local-bid-head"><span>YOUR BID CONTROLS</span><b>{running?"LIVE":lobbyReady?"STARTING SOON":"WAITING"}</b></div><div className="local-bid-actions"><button onClick={()=>placeBid(currentBid?Math.round((currentBid+config.increment)*100)/100:(player?.startPrice??1))} disabled={!running||!player||leader===myTeam||t.squad.length>=config.squadSize||(player?.position!=="Goalkeeper"&&needsGk)}>{currentBid?`+£${config.increment}M`:player?`OPEN ${money(player.startPrice)}`:"NO LOT"}</button><form onSubmit={e=>{e.preventDefault();placeBid(Number(customBid))}}><span>£</span><input type="number" step=".25" min={currentBid?currentBid+.01:(player?.startPrice??.25)} max={left} value={customBid} onChange={e=>setCustomBid(e.target.value)} placeholder={String(Math.max(player?.startPrice??1,currentBid+config.increment))} aria-label="Your custom bid in millions"/><b>M</b><button type="submit" disabled={!running||!customBid||leader===myTeam||t.squad.length>=config.squadSize||needsGk}>BID</button></form></div><div className="local-bid-foot">INCREMENT {money(config.increment)} · PURSE VALIDATED</div></div>:!isJoined&&joinedTeams.length<config.managerCount&&!running?<button className="join-team-button" onClick={()=>joinTeam(i)}>+ JOIN ROOM</button>:null}</article>})}</>;

 return <main className={`app-shell ${dark?"theme-dark":""}`}>
  <header className="topbar"><a className="brand" href="#" aria-label="Draftledger home" onClick={e=>{e.preventDefault();setEnteredAuction(false);setRunning(false)}}><span className="brand-symbol">◈</span><span>DRAFTLEDGER<span className="brand-dot">.</span></span></a>{enteredAuction?<div className="room-meta"><i className="live-dot"/><span>FANTASY AUCTION</span><b>/</b><span>ROOM 04</span><b>/</b><strong>{joinedTeams.length}/{config.managerCount} JOINED</strong></div>:<div className="room-meta"><i className="live-dot"/><span>FANTASY AUCTION</span><b>/</b><span>ROOM SETUP</span></div>}<div className="top-actions"><a href="/join" className="shared-room-link">JOIN A ROOM ↗</a>{enteredAuction&&<span className="room-code">{catalogueLoading?"LOADING PLAYERS":catalogueError?"CATALOGUE ERROR":`${players.length} PLAYERS`}</span>}<button className="icon-button" aria-label={dark?"Switch to light mode":"Switch to dark mode"} onClick={()=>setDark(v=>!v)}>{dark?<Sun size={16}/>:<Moon size={16}/>}</button></div></header>
  {!enteredAuction&&<>{myRooms.length>0&&<section className="saved-auction-wrap"><div className="saved-auction-card"><div><p className="eyebrow">YOUR AUCTIONS</p><h2>Pick up where you left off.</h2><p>Rooms connected to your Google account, available on this device or another.</p></div><div className="saved-auction-actions">{myRooms.slice(0,4).map(room=><button key={room.room_id} type="button" className="primary-button" onClick={()=>{window.localStorage.setItem("draftledger.room.session.v1",JSON.stringify({roomId:room.room_id,membershipId:room.membership_id,role:room.participant_role==="host"?"host":"member",displayName:room.display_name}));window.location.assign(["live","paused","completed"].includes(room.room_status)?`/auction-floor?roomId=${encodeURIComponent(room.room_id)}`:`/room?roomId=${encodeURIComponent(room.room_id)}`)}}>{room.room_name} · {room.room_status.toUpperCase()} <span>↗</span></button>)}</div></div></section>}{savedAuction&&<section className="saved-auction-wrap"><div className="saved-auction-card"><div><p className="eyebrow">YOUR SAVED ROOM</p><h2>{savedAuctionInfo?.name??"Restoring your auction…"}</h2><p>{savedAuctionInfo?.status==="paused"?"Auction paused · your current player, bids, squads and purse are preserved.":savedAuctionInfo?.status==="live"?"Auction live · return to the shared floor.":savedAuctionInfo?.status==="completed"?"Auction complete · view your final state.":savedAuctionInfo?`Room status: ${savedAuctionInfo.status}`:"Checking the saved room status…"}</p>{savedAuctionError&&<small role="status">{savedAuctionError}</small>}</div><div className="saved-auction-actions">{savedAuctionInfo&&<span className="saved-auction-status">{savedAuctionInfo.status.toUpperCase()}</span>}<button type="button" className="primary-button" disabled={savedAuctionLoading||!savedAuctionInfo||!["paused","live","completed"].includes(savedAuctionInfo.status)} onClick={()=>savedAuction&&window.location.assign(`/auction-floor?roomId=${encodeURIComponent(savedAuction.roomId)}`)}>{savedAuctionLoading?<><LoaderCircle size={15} className="animate-spin"/> CHECKING ROOM</>:savedAuctionInfo?.status==="paused"?"REJOIN PAUSED AUCTION":savedAuctionInfo?.status==="completed"?"VIEW COMPLETED AUCTION":"RETURN TO AUCTION"} <span>↗</span></button></div></div></section>}<section className="landing-wrap"><div className="landing-intro"><p className="eyebrow"><i className="live-dot"/> DRAFTLEDGER / AUCTION SETUP</p><h1>Build your <em>auction.</em></h1><p className="landing-subtitle">Set the rules. Choose your room size. Get every manager on the same pitch.</p><div className="landing-preview"><div className="preview-top"><span>LIVE AUCTION FLOOR</span><span>{config.managerCount} MANAGERS</span></div><div className="preview-teams" aria-label={`${config.managerCount} manager profiles`}>{Array.from({length:config.managerCount},(_,i)=><span key={i} className="preview-avatar" style={{"--team-index":i,"--avatar-color":TEAM_SEEDS[i][3]} as React.CSSProperties} aria-label={`Manager ${i+1}`}><UserRound aria-hidden="true" /></span>)}</div><div className="preview-center"><strong>ONE TABLE.<br/>ONE WINNER.</strong><small>AGE · LEAGUE · RATING</small></div><div className="preview-bottom"><span>£{config.purse}M PURSE</span><span>{config.squadSize} PLAYER SQUAD</span><span>15s ROLLING TIMER</span></div></div></div><form className="landing-config" onSubmit={e=>{e.preventDefault();createAuction()}}><span className="eyebrow">01 / ROOM CONFIGURATION</span><h2>Set the rules<span>.</span></h2><p>Choose your auction settings and host identity first. You will review the room and generate its invite link on the next step.</p><div className="landing-divider"><span>HOST DETAILS</span><small>02 / YOUR ROOM</small></div><label>Your display name<input type="text" maxLength={40} value={hostName} onChange={e=>setHostName(e.target.value)} placeholder="e.g. Alex" required/></label><label>Your team name<input type="text" maxLength={40} value={hostTeam} onChange={e=>setHostTeam(e.target.value)} placeholder="e.g. Northern XI" required/></label><label>Room name<input type="text" maxLength={80} value={roomName} onChange={e=>setRoomName(e.target.value)} required/></label><div className="landing-divider"><span>AUCTION SETTINGS</span><small>03 / RULES</small></div><label>Number of managers<select value={config.managerCount} onChange={e=>setConfig(v=>({...v,managerCount:Number(e.target.value)}))}>{[2,3,4,5,6,7,8].map(n=><option key={n} value={n}>{n} managers</option>)}</select></label><div className="landing-field-row"><label>Team purse (£M)<input type="number" min="1" value={config.purse} onChange={e=>setConfig(v=>({...v,purse:Number(e.target.value)}))} required/></label><label>Squad size<input type="number" min="2" max="40" value={config.squadSize} onChange={e=>setConfig(v=>({...v,squadSize:Number(e.target.value)}))} required/></label></div><div className="landing-rule"><span>FIXED AUCTION RULES</span><strong>Rolling 15-second timer · £0.5M minimum increment</strong><small>Every valid bid resets the timer. The next player appears after a 15-second transition.</small></div><div className="landing-rule"><span>ROSTER RULE</span><strong>{config.squadSize} players maximum · minimum 2 goalkeepers</strong><small>Squad size can be changed above. The goalkeeper minimum stays in place.</small></div><button className="primary-button landing-submit" type="submit">CREATE AUCTION ROOM <span>↗</span></button><button className="outline-button landing-submit" type="button" onClick={()=>window.location.assign("/join")}>JOIN ROOM <span>↗</span></button>{!googleReady?<div className="google-auth-block"><button type="button" className="google-signin-button" disabled={googleBusy} onClick={async()=>{setGoogleBusy(true);setGoogleError("");window.sessionStorage.setItem("draftledger.host.form.v1",JSON.stringify({hostName,hostTeam,roomName,config}));try{await beginGoogleSignIn("/")}catch(e){setGoogleError(e instanceof Error?e.message:"Could not start Google sign-in.");setGoogleBusy(false)}}}><span className="google-mark">G</span>{googleBusy?"CONNECTING TO GOOGLE…":"CONTINUE WITH GOOGLE"}</button><p>Sign in once to keep your manager identity across devices.</p>{googleError&&<small role="status">{googleError}</small>}</div>:<p className="google-connected-note">✓ GOOGLE ACCOUNT CONNECTED · YOUR SESSION WILL STAY SIGNED IN</p>}<p className="landing-footnote">Your auction state is saved to the shared room. All managers can return with the same Google account.</p></form></section></>}
  {enteredAuction&&<div className="page-wrap">
   <section className="page-heading"><div><p className="eyebrow"><span className="live-dot"/> AUCTION ROOM <i/> SQUAD BUILDING</p><h1>The auction <em>floor.</em></h1><p className="subhead">{config.managerCount} managers. One table. Make every million count.</p></div><div className="heading-stats"><div><span>PLAYERS IN QUEUE</span><strong>{Math.max(0,activeIds.length-playerIndex)}<small> / {activeIds.length}</small></strong></div><div><span>ROOM STATUS</span><strong className={running&&!complete?"status-open":"status-ready"}><i className="live-dot"/>{complete?"COMPLETE":running?"LIVE":lobbyReady?`STARTS IN ${Math.floor(lobbySeconds/60)}:${String(lobbySeconds%60).padStart(2,"0")}`:`${joinedTeams.length}/${config.managerCount} JOINED`}</strong></div></div></section>
   <section className="auction-board">
    <aside className="team-side team-side-left" style={{"--team-count":Math.max(1,leftTeamIndexes.length)} as React.CSSProperties}>{teamCards(leftTeamIndexes)}</aside>
    <section className="lot-card">
     {!running&&!complete?<div className="lobby-wait"><span className="eyebrow"><i className="live-dot"/> ROOM LOBBY</span><h2>{lobbyReady?"Everyone is here.":"Waiting for managers to join."}</h2><p>{lobbyReady?"The auction begins automatically when the two-minute countdown ends.":"Managers can join from their team cards. The two-minute countdown begins when the required number has joined."}</p><div className="lobby-countdown"><span>{lobbyReady?"AUCTION STARTS IN":"MANAGERS JOINED"}</span><strong>{lobbyReady?`${String(Math.floor(lobbySeconds/60)).padStart(2,"0")}:${String(lobbySeconds%60).padStart(2,"0")}`:`${joinedTeams.length} / ${config.managerCount}`}</strong><div className="timer-track"><i style={{width:`${lobbyReady?(120-lobbySeconds)/120*100:joinedTeams.length/config.managerCount*100}%`}}/></div></div><div className="lobby-team-status">{teams.slice(0,config.managerCount).map((t,i)=><span key={t.name} className={joinedTeams.includes(i)?"joined":""}>{joinedTeams.includes(i)?"●":"○"} {t.name}</span>)}</div></div>:complete?<div className="auction-complete"><span className="eyebrow">AUCTION COMPLETE</span><div className="complete-mark">✓</div><h2>That&apos;s a wrap<span>.</span></h2><p>The current player queue has been processed. Reset to run another demo auction.</p><div className="complete-summary"><div><span>PLAYERS PROCESSED</span><strong>{activeIds.length}</strong></div><div><span>PLAYERS SOLD</span><strong>{soldCount}</strong></div><div><span>UNSOLD</span><strong>{unsoldCount}</strong></div></div><button className="primary-button" onClick={restartAuction}><RotateCcw size={14}/> RESET AUCTION</button></div>:player?<><div className="lot-topline"><span className="lot-label">LOT {String(playerIndex+1).padStart(2,"0")} <i/> {player.position.toUpperCase()}</span><span className="clock-label"><Clock3 size={14}/> {running?"CLOCK":"READY"} <strong>00:{String(seconds).padStart(2,"0")}</strong></span></div>
      <div className="player-stage"><div className="player-photo">{player.image?<img src={player.image} alt={player.name} onError={e=>{const img=e.currentTarget as HTMLImageElement;img.style.display="none";if(img.parentElement)img.parentElement.textContent=player.name.split(" ").map(n=>n[0]).join("").slice(0,2).toUpperCase()}}/>:<span className="player-placeholder">{player.name.split(" ").map(n=>n[0]).join("").slice(0,2).toUpperCase()}</span>}</div><div className="player-main"><span className="player-club">{player.club.toUpperCase()}</span><h2>{player.name}</h2><div className="player-facts"><span>AGE <b>{player.age}</b></span><i/><span>LEAGUE <b>{player.league}</b></span><i/><span>RATING <b>{player.rating.toFixed(1)}</b></span></div><span className="opening-price">STARTING PRICE <b>{money(player.startPrice)}</b></span></div></div>
      <div className="bid-status"><div><span>{leader<0?"OPENING BID":"CURRENT HIGH BID"}</span><strong>{money(currentBid||player.startPrice)}</strong><small>{leader<0?"No bids received yet":`Leading: ${teams[leader].name}`}</small></div><div className="timer-display"><span>{running?"TIME LEFT":"AUCTION READY"}</span><strong>00:{String(seconds).padStart(2,"0")}</strong><div className="timer-track"><i style={{width:`${seconds/config.duration*100}%`}}/></div></div></div>

     </>:null}
    </section>
    <aside className="team-side team-side-right" style={{"--team-count":Math.max(1,rightTeamIndexes.length)} as React.CSSProperties}>{teamCards(rightTeamIndexes)}</aside>
   </section>
   <section className="below-grid"><section className="activity-card"><div className="section-heading"><div><span className="eyebrow">LATEST FEED</span><h3>Room activity.</h3></div><span className="feed-live"><i className="live-dot"/> SUPABASE CATALOGUE</span></div><div className="activity-list">{activity.map((a,i)=><div className="activity-row" key={a.time+a.text+i}><span className="activity-dot" data-type={a.type}/><span className="activity-time">{a.time}</span><span className="activity-text">{a.text}</span></div>)}</div></section><section className="squad-card"><div className="section-heading"><div><span className="eyebrow">YOUR SQUAD</span><h3>{currentTeam.name}</h3></div><span className="squad-count">{currentTeam.squad.length}/{config.squadSize}</span></div><div className="squad-meter"><i style={{width:`${Math.min(100,currentTeam.squad.length/config.squadSize*100)}%`}}/></div><div className="squad-summary"><span>GOALKEEPERS <b>{goalkeepers}/2 minimum</b></span><span>SPENT <b>{money(currentTeam.spent)}</b></span><span>AVAILABLE <b>{money(remaining)}</b></span></div>{rosterPlayers.length?<div className="roster-list">{rosterPlayers.map(p=><div key={p.id}><span>{p.name}<small>{p.position} · {p.club}</small></span><b>{money(p.startPrice)}</b></div>)}</div>:<p className="empty-roster">{catalogueLoading?"Loading players from Supabase…":catalogueError?catalogueError:"Players you win will appear here. At least two goalkeepers are required to complete your squad."}</p>}<button className="outline-button" onClick={()=>setPlayerFormOpen(true)}><Plus size={14}/> MANAGE PLAYER POOL</button><div className="squad-footnote">SQUAD RULE · {Math.max(0,config.squadSize-currentTeam.squad.length)} SPOTS REMAINING</div></section></section>
   <section className="control-bar"><div><span className="eyebrow">AUCTION CONTROL</span><strong>{catalogueLoading?"Loading player catalogue…":catalogueError?"Player catalogue unavailable":running?"Auction in progress":complete?"Auction complete":"Ready when you are"}</strong></div><div className="control-actions">{!running&&!complete?<span className="auto-start-note">{lobbyReady?"AUTOMATIC START ENABLED":"WAITING FOR MANAGERS"} · {joinedTeams.length}/{config.managerCount} JOINED</span>:running?<span className="auto-start-note"><i className="live-dot"/> AUCTION LIVE</span>:null}<button className="outline-button" onClick={restartAuction}><RotateCcw size={14}/> RESET</button></div></section>
   <footer className="footer"><span className="footer-brand">◈ DRAFTLEDGER</span><span>BUILT FOR THE BEAUTIFUL GAME</span><span><i className="live-dot"/> LOCAL AUCTION PROTOTYPE</span></footer>
  </div>}
  {toast&&<button className="toast" onClick={()=>setToast("")}>{toast}<span>×</span></button>}
  {(settingsOpen||playerFormOpen)&&<div className="modal-backdrop" onClick={()=>{setSettingsOpen(false);setPlayerFormOpen(false)}}><section className="settings-modal" onClick={e=>e.stopPropagation()}><div className="modal-heading"><div><span className="eyebrow">{settingsOpen?"ROOM CONFIGURATION":"PLAYER MANAGEMENT"}</span><h2>{settingsOpen?"Auction settings":"Add a player"}</h2></div><button className="icon-button" onClick={()=>{setSettingsOpen(false);setPlayerFormOpen(false)}} aria-label="Close modal"><X size={16}/></button></div>
   {settingsOpen?<><label>Managers required (2–8)<select value={config.managerCount} onChange={e=>setConfig(c=>({...c,managerCount:Number(e.target.value)}))}>{[2,3,4,5,6,7,8].map(n=><option key={n} value={n}>{n} managers</option>)}</select></label><label>Team purse (£M)<input type="number" min="1" value={config.purse} onChange={e=>setConfig(c=>({...c,purse:Number(e.target.value)}))}/></label><label>Squad size<input type="number" min="2" max="40" value={config.squadSize} onChange={e=>setConfig(c=>({...c,squadSize:Number(e.target.value)}))}/></label><p className="modal-note">Fixed auction rules: rolling 15-second bid timer, £0.5M minimum increment, and a 15-second transition between players. Minimum goalkeepers: 2 per completed squad.</p><button className="primary-button full-button" onClick={applyConfig}>SAVE SETTINGS</button></>:<form onSubmit={addPlayer} className="player-form"><label>Player name<input value={draft.name} onChange={e=>setDraft(d=>({...d,name:e.target.value}))} required placeholder="e.g. M. Oyarzabal"/></label><div className="form-row"><label>Age<input type="number" min="16" max="50" value={draft.age} onChange={e=>setDraft(d=>({...d,age:e.target.value}))} required/></label><label>Average rating<input type="number" min="0" max="10" step=".1" value={draft.rating} onChange={e=>setDraft(d=>({...d,rating:e.target.value}))} required/></label></div><label>Club<input value={draft.club} onChange={e=>setDraft(d=>({...d,club:e.target.value}))} placeholder="Current club"/></label><label>League<select value={draft.league} onChange={e=>setDraft(d=>({...d,league:e.target.value}))}>{["Premier League","La Liga","Bundesliga","Serie A","Ligue 1","Süper Lig","Other"].map(l=><option key={l}>{l}</option>)}</select></label><label>Position<select value={draft.position} onChange={e=>setDraft(d=>({...d,position:e.target.value}))}>{["Goalkeeper","Defender","Midfielder","Forward"].map(p=><option key={p}>{p}</option>)}</select></label><label>Starting price (£M)<input type="number" min=".25" step=".25" value={draft.startPrice} onChange={e=>setDraft(d=>({...d,startPrice:e.target.value}))} required/></label><p className="modal-note">Demo pool only. Starting price is entered manually until the agreed age-rating-league formula is calibrated and connected to real player data.</p><button className="primary-button full-button" type="submit">ADD TO QUEUE</button></form>}
  </section></div>}
 </main>
}
