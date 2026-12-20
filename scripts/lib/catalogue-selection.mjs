export function selectCuratedCatalogue(profiles, records, targetLeagues) {
  const leagues=[...targetLeagues.entries()];
  const quota=i=>i<5?140:60;
  const profileIds=new Set(profiles.map(p=>p.providerPlayerId));
  const byPlayer=new Map();
  for(const r of records) if(profileIds.has(r.providerPlayerId)&&targetLeagues.has(r.providerLeagueId)){
    if(!byPlayer.has(r.providerPlayerId))byPlayer.set(r.providerPlayerId,[]);
    byPlayer.get(r.providerPlayerId).push(r);
  }
  const byLeague=new Map(leagues.map(([id])=>[id,[]]));
  for(const profile of profiles){
    const rs=byPlayer.get(profile.providerPlayerId)||[];
    if(!rs.length)continue;
    const latest=Math.max(...rs.map(r=>Number(r.seasonYear)||0));
    const latestRows=rs.filter(r=>Number(r.seasonYear)===latest).sort((a,b)=>
      (targetLeagues.get(b.providerLeagueId)?.strength??0)-(targetLeagues.get(a.providerLeagueId)?.strength??0)||a.providerLeagueId-b.providerLeagueId);
    const leagueId=latestRows[0]?.providerLeagueId;
    if(!byLeague.has(leagueId))continue;
    const years=new Map();
    for(const r of rs){
      if(r.providerLeagueId!==leagueId||r.rating===null||r.rating===undefined)continue;
      const rating=Number(r.rating);
      if(!Number.isFinite(rating)||rating<0||rating>10)continue;
      if(!years.has(r.seasonYear))years.set(r.seasonYear,[]);
      years.get(r.seasonYear).push(rating);
    }
    const annual=[...years.values()].map(values=>values.reduce((s,v)=>s+v,0)/values.length);
    const average=annual.length?annual.reduce((s,v)=>s+v,0)/annual.length:null;
    byLeague.get(leagueId).push({profile,average});
  }
  const selected=[],quotas=[];
  for(const [i,[id,league]] of leagues.entries()){
    const target=quota(i), candidates=byLeague.get(id)||[];
    candidates.sort((a,b)=>(b.average??-1)-(a.average??-1)||a.profile.providerPlayerId-b.profile.providerPlayerId);
    const chosen=candidates.slice(0,target);
    selected.push(...chosen.map(x=>x.profile));
    quotas.push({leagueId:id,league:league.name,target,candidates:candidates.length,selected:chosen.length,unratedSelected:chosen.filter(x=>x.average===null).length});
  }
  const unique=new Map(selected.map(p=>[p.providerPlayerId,p]));
  return {players:[...unique.values()].sort((a,b)=>a.providerPlayerId-b.providerPlayerId),quotas};
}
