import test from "node:test";
import assert from "node:assert/strict";
import {selectCuratedCatalogue} from "./catalogue-selection.mjs";
const leagues=new Map([[1,{name:"A",strength:90}],[2,{name:"B",strength:80}],[3,{name:"C",strength:70}],[4,{name:"D",strength:60}],[5,{name:"E",strength:50}],[6,{name:"F",strength:40}],[7,{name:"G",strength:30}],[8,{name:"H",strength:20}],[9,{name:"I",strength:10}],[10,{name:"J",strength:5}]]);
test("applies 140/60 quotas and ranks high ratings first",()=>{
 const ps=[],rs=[];
 for(const [lid] of leagues)for(let i=1;i<=(lid<=5?150:70);i++){const id=lid*1000+i;ps.push({providerPlayerId:id});rs.push({providerPlayerId:id,seasonYear:2024,providerLeagueId:lid,rating:i/10,providerTeamId:1});}
 const out=selectCuratedCatalogue(ps,rs,leagues);
 assert.equal(out.players.length,1000);assert.deepEqual(out.quotas.map(q=>q.selected),[140,140,140,140,140,60,60,60,60,60]);
 assert.ok(out.players.some(p=>p.providerPlayerId===1150));assert.ok(!out.players.some(p=>p.providerPlayerId===1001));
 assert.ok(out.players.some(p=>p.providerPlayerId===6070));assert.ok(!out.players.some(p=>p.providerPlayerId===6001));
});
test("assigns a player once to their most recent league",()=>{
 const out=selectCuratedCatalogue([{providerPlayerId:1}],[{providerPlayerId:1,seasonYear:2022,providerLeagueId:1,rating:9},{providerPlayerId:1,seasonYear:2024,providerLeagueId:6,rating:7}],leagues);
 assert.equal(out.players.length,1);assert.equal(out.quotas.find(q=>q.leagueId===6).selected,1);assert.equal(out.quotas.find(q=>q.leagueId===1).selected,0);
});
test("missing ratings rank last and annual means are equally weighted",()=>{
 const out=selectCuratedCatalogue([{providerPlayerId:1},{providerPlayerId:2}],[{providerPlayerId:1,seasonYear:2022,providerLeagueId:1,rating:8},{providerPlayerId:1,seasonYear:2024,providerLeagueId:1,rating:6},{providerPlayerId:2,seasonYear:2024,providerLeagueId:1,rating:null}],leagues);
 assert.equal(out.players.length,2);assert.equal(out.quotas.find(q=>q.leagueId===1).unratedSelected,1);
});
