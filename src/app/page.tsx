"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Clock3, Crown, Gavel, Radio, Shield, Sparkles, Users, Wallet, TrendingUp, ChevronDown, ChevronRight } from "lucide-react";

type Player = { name: string; first: string; last: string; age: number; nation: string; club: string; position: string; number: string; value: number; image: string; color: string; seasons: {season:string;apps:number;goals:number;assists:number}[] };
type Team = { name: string; manager: string; initials: string; color: string; budget: number; spent: number; squad: number; bid?: boolean };
const players: Player[] = [
 {name:"Jude Bellingham",first:"JUDE",last:"BELLINGHAM",age:23,nation:"England",club:"Real Madrid",position:"MIDFIELDER",number:"05",value:42,color:"#91a563",image:"https://commons.wikimedia.org/wiki/Special:FilePath/Jude_Bellingham_2023.jpg",seasons:[{season:"25/26",apps:34,goals:12,assists:8},{season:"24/25",apps:31,goals:9,assists:7},{season:"23/24",apps:28,goals:19,assists:6},{season:"22/23",apps:42,goals:14,assists:7},{season:"21/22",apps:44,goals:6,assists:14}]},
 {name:"Bukayo Saka",first:"BUKAYO",last:"SAKA",age:25,nation:"England",club:"Arsenal",position:"RIGHT WINGER",number:"07",value:38,color:"#ad654b",image:"https://commons.wikimedia.org/wiki/Special:FilePath/Bukayo_Saka.jpg",seasons:[{season:"25/26",apps:32,goals:15,assists:10},{season:"24/25",apps:37,goals:16,assists:9},{season:"23/24",apps:35,goals:20,assists:14},{season:"22/23",apps:38,goals:14,assists:11},{season:"21/22",apps:36,goals:11,assists:7}]},
 {name:"Victor Osimhen",first:"VICTOR",last:"OSIMHEN",age:27,nation:"Nigeria",club:"Galatasaray",position:"STRIKER",number:"09",value:35,color:"#d4a347",image:"https://commons.wikimedia.org/wiki/Special:FilePath/Victor_Osimhen,_2023.png",seasons:[{season:"25/26",apps:29,goals:22,assists:4},{season:"24/25",apps:26,goals:17,assists:5},{season:"23/24",apps:25,goals:15,assists:3},{season:"22/23",apps:32,goals:26,assists:5},{season:"21/22",apps:27,goals:14,assists:2}]}
];
const initialTeams: Team[] = [
 {name:"North Stand FC",manager:"Alex Morgan",initials:"NS",color:"#d9e5b2",budget:250,spent:71,squad:4},
 {name:"Sunday League",manager:"Jamie Cole",initials:"SL",color:"#d7a35b",budget:250,spent:86,squad:5},
 {name:"Tiki Taka Club",manager:"Ravi Shah",initials:"TT",color:"#8bb9a6",budget:250,spent:104,squad:6,bid:true},
 {name:"The Underdogs",manager:"Sam Wilson",initials:"TU",color:"#c38e85",budget:250,spent:48,squad:3},
 {name:"FC After Hours",manager:"Noah Reed",initials:"AH",color:"#a7b8d4",budget:250,spent:91,squad:5},
 {name:"Counter Press",manager:"Luca Moretti",initials:"CP",color:"#d4c18b",budget:250,spent:63,squad:4},
 {name:"Park The Bus",manager:"Omar Khan",initials:"PB",color:"#a3b4a2",budget:250,spent:57,squad:4},
 {name:"Last Minute FC",manager:"Ethan Park",initials:"LM",color:"#b5a3d4",budget:250,spent:75,squad:4}
];
const money = (v:number) => `£${v}M`;

function TeamCard({team,index,leader,active,onClick}:{team:Team;index:number;leader:number;active:boolean;onClick:()=>void}) {
 const left = team.budget-team.spent;
 return <button className={`team-card ${active?"selected":""} ${leader===index?"is-leading":""}`} onClick={onClick}>
  <span className="team-emblem" style={{background:team.color,color:"#1a2119"}}>{team.initials}</span>
  <span className="team-identity"><strong>{team.name}</strong><small>{team.manager}</small></span>
  <span className="team-budget"><strong>{money(left)}</strong><small>AVAILABLE</small></span>
  <span className="team-bottom"><span><b>{team.squad}</b> players</span><span className="budget-track"><i style={{width:`${Math.min(100,left/250*100)}%`}}/></span></span>
  {leader===index&&<span className="bid-flag"><TrendingUp size={11}/> LEADING</span>}
 </button>;
}

export default function AuctionRoom() {
 const [teams,setTeams]=useState(initialTeams);
 const [playerIndex,setPlayerIndex]=useState(0);
 const [seconds,setSeconds]=useState(30);
 const [currentBid,setCurrentBid]=useState(78);
 const [leader,setLeader]=useState(2);
 const [myTeam,setMyTeam]=useState(0);
 const [customBid,setCustomBid]=useState("79");
 const [activity,setActivity]=useState([
  {time:"19:42:08",text:"Tiki Taka Club raised to £78M",type:"bid"},
  {time:"19:42:04",text:"Sunday League placed £75M",type:"bid"},
  {time:"19:41:58",text:"North Stand FC placed £70M",type:"bid"},
  {time:"19:41:51",text:"Opening bid received",type:"info"}
 ]);
 const [toast,setToast]=useState("");
 const [soldCount,setSoldCount]=useState(0);
 const auctionComplete=playerIndex>=players.length;
 const player=players[Math.min(playerIndex,players.length-1)];
 const remaining=teams[myTeam].budget-teams[myTeam].spent;
 const totalGoals=useMemo(()=>player.seasons.reduce((sum,s)=>sum+s.goals,0),[player]);
 useEffect(()=>{if(auctionComplete)return;const timer=window.setInterval(()=>setSeconds(s=>s>0?s-1:0),1000);return()=>window.clearInterval(timer)},[auctionComplete]);
 useEffect(()=>{if(auctionComplete||seconds!==0)return;const timeout=window.setTimeout(()=>advanceLot(leader>=0),250);return()=>window.clearTimeout(timeout);},[seconds,leader,playerIndex,auctionComplete]);
 function placeBid(amount:number) {
  if(leader===myTeam){setToast("You already hold the highest bid.");return}
  if(amount<=currentBid){setToast(`Bid must exceed ${money(currentBid)}.`);return}
  if(amount>remaining){setToast("That bid exceeds your remaining purse.");return}
  setCurrentBid(amount);setLeader(myTeam);
  setTeams(prev=>prev.map((team,i)=>({...team,bid:i===myTeam})));
  setActivity(prev=>[{time:new Date().toLocaleTimeString("en-GB"),text:`${teams[myTeam].name} raised to ${money(amount)}`,type:"bid"},...prev].slice(0,5));
  setSeconds(30);setCustomBid(String(amount+1));setToast(`You're leading at ${money(amount)}.`);
 }
 function advanceLot(sold:boolean) {
  if(playerIndex>=players.length)return;
  if(sold&&leader<0){setToast("No bids yet — pass the lot instead.");return}
  if(sold) {
   setSoldCount(count=>count+1);
   setTeams(prev=>prev.map((team,i)=>i===leader?{...team,spent:team.spent+currentBid,squad:team.squad+1,bid:false}:{...team,bid:false}));
   setActivity(prev=>[{time:new Date().toLocaleTimeString("en-GB"),text:`${teams[leader].name} secured ${player.name} for ${money(currentBid)}`,type:"sold"},...prev].slice(0,5));
  } else setActivity(prev=>[{time:new Date().toLocaleTimeString("en-GB"),text:`${player.name} passed — no sale`,type:"info"},...prev].slice(0,5));
  setPlayerIndex(i=>i+1);setCurrentBid(0);setLeader(-1);setSeconds(30);setCustomBid("1");setToast(sold?"Timer expired — highest bidder wins. Next player is up.":"Timer expired with no bids — player passed. Next player is up.");
 }
 return <main className="app-shell">
  <header className="topbar">
   <a className="brand" href="#" aria-label="Touchline home"><span className="brand-mark"><i/><i/><i/></span><span>TOUCHLINE<span className="brand-dot">.</span></span></a>
   <div className="room-meta"><span className="live-dot"/><span>PRIVATE ROOM</span><i/><strong>Premier League Legends</strong><span className="room-code">ROOM 8F2K</span></div>
   <div className="top-actions"><span className="avatar-me">SM</span><span className="you-label">Shopnojo<small>OWNER</small></span><button className="icon-button" aria-label="Room options" onClick={()=>setToast("Room options are a demo placeholder.")}><ChevronDown size={16}/></button></div>
  </header>
  <div className="page-wrap">
   <section className="page-heading"><div><p className="eyebrow">MATCHDAY 01 <span/> SQUAD BUILDING</p><h1>The auction room<span>.</span></h1><p className="subhead">Eight managers. One table. Make every million count.</p></div><div className="heading-stats"><div><span>SAMPLE PLAYER POOL</span><strong>{players.length}<small> DEMO PLAYERS</small></strong></div><div><span>ROOM STATUS</span><strong className="status-open"><i className="live-dot"/> LIVE</strong></div></div></section>
   <div className="auction-layout">
    <aside className="team-column"><div className="section-kicker"><span>01</span> THE TABLE <b>04 TEAMS</b></div>{teams.slice(0,4).map((team,i)=><TeamCard key={team.name} team={team} index={i} leader={leader} active={i===myTeam} onClick={()=>setMyTeam(i)}/>)}<div className="side-note"><Users size={15}/><span>4 more managers<br/><b>across the table</b></span><ChevronDown size={14}/></div></aside>
    <section className="lot-column">
     {auctionComplete ? <div className="auction-complete"><span className="eyebrow">AUCTION COMPLETE</span><div className="complete-mark">✓</div><h2>That’s a wrap<span>.</span></h2><p>Every demo player has been through the room. This sample auction has ended.</p><div className="complete-summary"><div><span>PLAYERS PROCESSED</span><strong>{players.length}</strong></div><div><span>PLAYERS SOLD</span><strong>{soldCount}</strong></div><div><span>ROOM PARTICIPANTS</span><strong>{teams.length}</strong></div></div><button className="restart-auction" onClick={()=>{setPlayerIndex(0);setSeconds(30);setCurrentBid(0);setLeader(-1);setCustomBid("1");setActivity([]);setSoldCount(0);setToast("Demo auction restarted.");}}>RESTART DEMO AUCTION <ArrowUpRight size={15}/></button><small className="complete-note">Demo only · Restart resets the lot flow, not the initial sample team balances.</small></div> : <>
     <div className="lot-topline"><div className="lot-label"><span className="lot-number">LOT {String(playerIndex+1).padStart(2,"0")}</span><span className="pill-live"><Radio size={12}/> ON THE BLOCK</span></div><button className="more-button" onClick={()=>setToast("Room rules are a demo placeholder.")}>ROOM RULES <ChevronRight size={13}/></button></div>
     <div className="player-hero" style={{"--player-color":player.color} as React.CSSProperties}><div className="hero-image" style={{backgroundImage:`linear-gradient(90deg,rgba(16,22,18,.08),rgba(16,22,18,.02)),url(${player.image})`}}/><div className="hero-shade"/><div className="hero-top"><span className="position-chip">{player.position}</span><span className="player-number">{player.number}</span></div><div className="player-copy"><span className="player-club">{player.club.toUpperCase()} <i/> {player.nation.toUpperCase()}</span><h2>{player.first}<br/><b>{player.last}</b></h2><div className="player-details"><span>AGE <b>{player.age}</b></span><i/><span>ROLE <b>{player.position==="MIDFIELDER"?"CM / AM":player.position==="STRIKER"?"ST":"RW"}</b></span><i/><span>EST. VALUE <b>{money(player.value)}</b></span></div></div><div className="hero-watermark">TL</div><div className="hero-foot"><span><Sparkles size={13}/> SCOUTING REPORT</span><span>01 / 05 <ChevronRight size={14}/></span></div></div>
     <div className="bid-strip"><div className="timer-box"><div className="timer-ring" style={{"--progress":`${seconds/30*100}%`} as React.CSSProperties}><Clock3 size={18}/></div><div><span>TIME REMAINING</span><strong>00:{String(seconds).padStart(2,"0")}</strong></div></div><div className="highest-bid"><span>{leader===-1?"NO BIDS YET":"CURRENT HIGHEST BID"}</span><strong>{money(currentBid)}</strong><small>{leader===-1?"Be first to open the bidding":`by ${teams[leader].name}`}</small></div><div className="leading-tag">{leader===myTeam&&leader!==-1?<><Crown size={14}/> YOU’RE LEADING</>:<><ArrowUpRight size={14}/> LIVE BIDDING</>}</div></div>
     <div className="bid-console"><div className="console-title"><div><span className="eyebrow">02 / BID CONSOLE</span><strong>Make your move.</strong></div><span className="available"><Wallet size={13}/> AVAILABLE <b>{money(remaining)}</b></span></div><div className="bid-actions"><div className="quick-bids">{[1,5,10].map(n=><button key={n} onClick={()=>placeBid(currentBid+n)} disabled={leader===myTeam}>+£{n}M</button>)}</div><form className="custom-bid" onSubmit={e=>{e.preventDefault();placeBid(Number(customBid));}}><label htmlFor="bid-amount">£</label><input id="bid-amount" type="number" min={currentBid+1} max={remaining} value={customBid} onChange={e=>setCustomBid(e.target.value)} aria-label="Custom bid amount in millions"/><span>M</span><button type="submit" disabled={leader===myTeam||!customBid}>PLACE BID <ArrowUpRight size={14}/></button></form></div><div className="console-foot"><span><Shield size={12}/> BIDS ARE FINAL <b>·</b> PURSE VALIDATED</span><span><i className="live-dot"/> ROOM SYNC <b>LOCAL DEMO</b></span></div>{toast&&<button className="toast" onClick={()=>setToast("")}>{toast}<span>×</span></button>}</div>
     <section className="stats-card"><div className="stats-head"><div><span className="eyebrow">03 / PLAYER INTELLIGENCE</span><h3>Season by season.</h3></div><span className="data-source"><Sparkles size={12}/> FIVE-SEASON SNAPSHOT</span></div><div className="stat-summary"><div><span>APPEARANCES</span><strong>{player.seasons.reduce((a,s)=>a+s.apps,0)}</strong></div><div><span>GOALS</span><strong>{totalGoals}</strong></div><div><span>ASSISTS</span><strong>{player.seasons.reduce((a,s)=>a+s.assists,0)}</strong></div><div className="form-note"><TrendingUp size={16}/><span>Impact across<br/><b>five seasons</b></span></div></div><div className="season-table"><div className="season-row table-header"><span>SEASON</span><span>APPS</span><span>GOALS</span><span>ASSISTS</span><span>GOAL CONTRIBUTION</span></div>{player.seasons.map(s=><div className="season-row" key={s.season}><strong>{s.season}</strong><span>{s.apps}</span><span>{s.goals}</span><span>{s.assists}</span><div className="contribution"><div><i style={{width:`${Math.min(100,(s.goals+s.assists)/35*100)}%`}}/></div><b>{s.goals+s.assists}</b></div></div>)}</div><p className="data-disclaimer">Sample stats for layout testing · Connect a licensed football data provider to show verified season-by-season records.</p></section>
    </section>
    <aside className="team-column right-team-column"><div className="section-kicker"><span>04</span> THE OTHER HALF <b>04 TEAMS</b></div>{teams.slice(4).map((team,k)=>{const i=k+4;return <TeamCard key={team.name} team={team} index={i} leader={leader} active={i===myTeam} onClick={()=>setMyTeam(i)}/>})}<div className="squad-mini"><div className="squad-mini-head"><span>YOUR SQUAD</span><Users size={14}/></div><div className="squad-mini-body"><strong>{teams[myTeam].squad}</strong><small>/ 18</small><span>players signed</span></div><div className="squad-progress"><i style={{width:`${teams[myTeam].squad/18*100}%`}}/></div><div className="squad-mini-foot"><span>SPENT <b>{money(teams[myTeam].spent)}</b></span><span>LEFT <b>{money(teams[myTeam].budget-teams[myTeam].spent)}</b></span></div></div></aside>
   </div>
   <div className="bottom-grid"><section className="activity-card"><div className="bottom-head"><div><span className="eyebrow">05 / THE TIMELINE</span><h3>Room activity.</h3></div><span className="live-label"><i className="live-dot"/> UPDATING LIVE</span></div><div className="activity-list">{activity.map((a,i)=><div className="activity-row" key={a.time+a.text}><span className="activity-dot" data-type={a.type}/><span className="activity-time">{a.time}</span><span className="activity-text">{a.text}</span>{i===0&&<ArrowUpRight size={13}/>}</div>)}</div></section><section className="settle-card"><div className="settle-top"><span className="eyebrow">06 / AUCTION RULE</span><span className="host-chip"><Clock3 size={12}/> AUTOMATIC SETTLEMENT</span></div><h3>Time calls the lot.</h3><p>When the countdown reaches zero, the player is awarded to the highest bidder. If nobody bids, the player is automatically passed.</p><div className="settle-rule"><span className="rule-number">01</span><span><b>Highest bid wins</b><small>The winning purse is deducted automatically in this demo.</small></span></div><div className="settle-rule"><span className="rule-number">02</span><span><b>No bids, no sale</b><small>The auction advances to the next player automatically.</small></span></div><p className="settle-disclaimer">Demo only: settlement currently runs in this browser. Shared rooms need server-side settlement.</p></section></div>
   <footer className="footer"><span className="footer-brand">◈ TOUCHLINE</span><span>BUILT FOR THE BEAUTIFUL GAME</span><span><i className="live-dot"/> PRIVATE AUCTION PROTOTYPE</span></footer>
  </div>
 </main>;
}
