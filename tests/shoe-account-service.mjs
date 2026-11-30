import assert from "node:assert/strict";
import { createShoeAccount } from "../assets/js/shoe-account.mjs";
const storage = () => { const data=new Map(); return {data,getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}; };
const local=storage(), temporary=storage(), requests=[];
let failSave=false, expired=false, refreshes=0, listGate=null;
const result = (suffix="1") => ({account:{id:"user-1",loginId:"runner",contributorId:"contributor-1"},
  session:{accessToken:`access-${suffix}`,refreshToken:`refresh-token-${suffix}`,expiresAt:Math.floor(Date.now()/1000)+3600}});
const options={url:"https://test.supabase.co",publishableKey:"public",origin:"http://127.0.0.1:4001",appOrigin:"http://127.0.0.1:4001",
  blogOrigin:"https://blog.example",enabled:true,persistentStorage:local,temporaryStorage:temporary,
  fetcher:async(url,options)=>{
    const body=JSON.parse(options.body);requests.push({body,options});
    let data={},status=200;
    if(body.action==="login")data=result();
    if(body.action==="refresh") { refreshes++;data=expired?{error:"session_expired"}:result(String(refreshes+1));status=expired?401:200; }
    if(body.action==="list") { if(listGate)await listGate;data={records:[{id:"shoe-1"}],nextOffset:null}; }
    if(body.action==="save"){data=failSave?{error:"record_conflict"}:{record:{...body.record,cloudVersion:body.expectedVersion+1}};status=failSave?409:200;}
    return new Response(JSON.stringify(data),{status});
  }};
const disabled=createShoeAccount({...options,origin:"https://blog.example",appOrigin:"https://blog.example"});
assert.equal(disabled.available,false);
await assert.rejects(disabled.authenticate("login",{loginId:"runner",password:"no-store-this"}),e=>e.code==="unavailable_origin");
assert.equal(requests.length,0);
let api=createShoeAccount(options);
await api.authenticate("login",{loginId:"runner",password:"no-store-this"});
assert.equal(api.signedIn,true);assert.equal(local.data.size,0);
assert.deepEqual(JSON.parse([...temporary.data.values()][0]),{refreshToken:"refresh-token-1"});
assert.ok(!JSON.stringify([...temporary.data]).includes("no-store-this"));
assert.ok(!JSON.stringify([...temporary.data]).includes("access-1"));
await api.logout();assert.equal(temporary.data.size,0);assert.equal(api.signedIn,false);
await api.authenticate("login",{loginId:"runner",password:"no-store-this"},true);
assert.equal(local.data.size,1);assert.equal(temporary.data.size,0);
api=createShoeAccount(options);assert.equal(api.hasSavedSession,true);assert.equal(api.signedIn,false);
await Promise.all([api.restore(),api.restore()]);assert.equal(refreshes,1);assert.equal(api.signedIn,true);
assert.deepEqual(JSON.parse([...local.data.values()][0]),{refreshToken:"refresh-token-2"});
local.setItem("kutsudokiAccountSessionV1",JSON.stringify({refreshToken:"rotated-in-another-tab"}));
await api.restore();assert.equal(requests.at(-1).body.refreshToken,"rotated-in-another-tab");
assert.deepEqual(await api.listRecords(),[{id:"shoe-1"}]);
assert.equal(requests.at(-1).options.headers.Authorization,"Bearer access-3");
assert.equal(requests.at(-1).options.credentials,"omit");
const shoe={id:"shoe-1",cloudVersion:2,distance:300};
assert.equal((await api.saveRecord(shoe)).cloudVersion,3);
failSave=true;await assert.rejects(api.saveRecord(shoe),e=>e.code==="record_conflict");assert.equal(shoe.cloudVersion,2);
failSave=false;
assert.ok(!JSON.stringify([...local.data]).includes("shoe-1"));
// A late request must not replace the view after logout/account changes.
let release;listGate=new Promise(resolve=>release=resolve);
const late=api.listRecords();await new Promise(resolve=>setImmediate(resolve));await api.logout();release();
await assert.rejects(late,e=>e.code==="session_expired");listGate=null;
assert.equal(local.data.size,0);
await api.authenticate("login",{loginId:"runner",password:"no-store-this"},true);
expired=true;let notified=0;
api=createShoeAccount({...options,now:()=>Date.now()+3600000});api.onExpired(()=>notified++);
await assert.rejects(api.restore(),e=>e.code==="session_expired");
assert.equal(notified,1);assert.equal(local.data.size,0);assert.equal(api.signedIn,false);
console.log("PASS: isolated origin gating, session-only/remember persistence, refresh rotation/deduplication, logout, stale-response rejection, conflict handling, expiry cleanup and no cached passwords/access tokens/private records");
