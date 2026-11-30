import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createAccountHandler } from "../supabase/functions/kutsudoki-account/handler.mjs";
const accounts=new Map(),users=new Map(),tokens=new Map(),refreshTokens=new Map(),records=new Map(),calls=[];
let rateAllowed=true,resetFails=false,insertCollision=false;
const sha=value=>createHash("sha256").update(value).digest("hex");
const makeSession=user=>{
  const token=`e30.${Buffer.from(JSON.stringify({sub:user.id,app_metadata:user.app_metadata})).toString("base64url")}.${randomUUID()}`;
  const refresh=randomUUID();tokens.set(token,{id:user.id,version:user.app_metadata.kutsudoki_version});refreshTokens.set(refresh,user.id);
  return {access_token:token,refresh_token:refresh,expires_at:Math.floor(Date.now()/1000)+3600};
};
const auth={
  signInWithPassword:async({email,password})=>{
    calls.push({type:"signIn",email});const user=[...users.values()].find(u=>u.email===email&&u.password===password);
    return user?{data:{user,session:makeSession(user)},error:null}:{data:{user:null,session:null},error:{code:"invalid_credentials"}};
  },
  refreshSession:async({refresh_token})=>{
    const user=users.get(refreshTokens.get(refresh_token));refreshTokens.delete(refresh_token);
    return user?{data:{user,session:makeSession(user)}}:{data:{},error:{code:"invalid_refresh_token"}};
  },
  getUser:async(token)=>({data:{user:users.get(tokens.get(token)?.id)||null},error:tokens.has(token)?null:{code:"invalid"}}),
  admin:{
    createUser:async(input)=>{calls.push({type:"createUser",input});const user={id:randomUUID(),...input};users.set(user.id,user);return {data:{user}};},
    deleteUser:async(id)=>{calls.push({type:"deleteUser",id});users.delete(id);return {};},
    updateUserById:async(id,values)=>{if(resetFails)return {error:{code:"temporary"}};Object.assign(users.get(id),values);return {data:{user:users.get(id)}};},
    signOut:async(token,scope)=>{calls.push({type:"signOut",scope});if(scope==="global")for(const [refresh,id]of refreshTokens)if(id===tokens.get(token)?.id)refreshTokens.delete(refresh);return {};},
  },
};
function createClient(url,key,options={}) {
  const token=options.global?.headers.Authorization?.slice(7),owner=tokens.get(token)?.id;
  return {auth,
    from(table){
      if(table==="kutsudoki_accounts")return {
        select:()=>({eq:(column,value)=>({maybeSingle:async()=>({data:[...accounts.values()].find(row=>row[column]===value)||null})})}),
        insert:async(row)=>{if(insertCollision)return {error:{code:"23505"}};accounts.set(row.user_id,{...row});return {};},
      };
      assert.equal(table,"kutsudoki_records");assert.notEqual(key,"secret");
      return {select:()=>({eq:(column,value)=>{assert.equal(column,"user_id");assert.equal(value,owner);const query={order:()=>query,
        range:async(start,end)=>({data:[...records.values()].filter(row=>row.owner===owner).slice(start,end+1).map(row=>({record:row.record,version:row.version}))})};return query;}})};
    },
    async rpc(name,args) {
      calls.push({type:"rpc",name,args,key,owner});
      if(name==="take_kutsudoki_rate_limit")return {data:rateAllowed};
      if(name==="begin_kutsudoki_recovery"){
        const a=[...accounts.values()].find(a=>a.login_id===args.p_login_id&&a.recovery_hash===args.p_hash&&!a.lease);
        if(a)a.lease=args.p_lease;return {data:a?[{user_id:a.user_id,auth_alias:a.auth_alias,auth_version:a.auth_version}]:[]};
      }
      if(name==="cancel_kutsudoki_recovery"){const a=accounts.get(args.p_user_id);if(a.lease===args.p_lease)delete a.lease;return {};}
      if(name==="finish_kutsudoki_recovery"){const a=accounts.get(args.p_user_id);if(a.lease!==args.p_lease)return {data:false};
        Object.assign(a,{recovery_hash:args.p_hash,auth_version:args.p_version});delete a.lease;return {data:true};}
      assert.ok(owner);assert.notEqual(key,"secret");
      if(name==="save_kutsudoki_record"){
        const id=`${owner}|${args.p_record.id}`,old=records.get(id);
        if((old?.version||0)!==args.p_expected_version)return {data:{conflict:true}};
        const row={owner,record:args.p_record,version:(old?.version||0)+1};records.set(id,row);
        return {data:{record:{...row.record,cloudVersion:row.version}}};
      }
      if(name==="delete_kutsudoki_record"){
        const id=`${owner}|${args.p_id}`,old=records.get(id);
        if(old?.version!==args.p_expected_version)return {data:false};records.delete(id);return {data:true};
      }
      throw new Error(name);
    },
  };
}
const config={url:"https://test.supabase.co",publishableKey:"public",secretKey:"secret",rateSecret:"a".repeat(40),blogOrigin:"https://blog.example",
  origins:["http://127.0.0.1:4001","https://blog.example","https://app.example"]};
const logs=[];
const handler=createAccountHandler({createClient,config,logger:{error:(...args)=>logs.push(args)}});
async function request(body,token,extra={}){
  const response=await handler(new Request(config.url+"/functions/v1/kutsudoki-account",{method:extra.method||"POST",
    headers:{origin:extra.origin||"http://127.0.0.1:4001",apikey:extra.key||"public","content-type":"application/json",...(token?{Authorization:`Bearer ${token}`}:{})},
    ...(extra.method==="OPTIONS"?{}:{body:extra.raw??JSON.stringify(body)})}));
  return {status:response.status,data:response.status===204?null:await response.json(),response};
}
assert.equal((await request({},null,{origin:"https://blog.example"})).status,403);
assert.equal((await request({},null,{key:"wrong"})).status,401);
assert.equal((await request({},null,{method:"OPTIONS"})).status,204);
for(const raw of ["null","[]","{"])assert.equal((await request({},null,{raw})).status,400);
assert.equal((await request({},null,{raw:JSON.stringify({x:"x".repeat(17000)})})).status,413);
assert.equal((await request({action:"register",loginId:"ab",password:"short"})).status,400);
const password="long-unique-password";
let response=await request({action:"register",loginId:"ＲＵＮＮＥＲ",password});
assert.equal(response.status,201);const registered=response.data;
assert.equal(registered.account.loginId,"runner");assert.match(registered.recoveryCode,/^KDR1-[A-Za-z0-9_-]{43}$/);
const stored=accounts.get(registered.account.id);assert.equal(stored.recovery_hash,sha(registered.recoveryCode));
assert.ok(!JSON.stringify([...accounts.values()]).includes(password));assert.ok(!JSON.stringify(response.data.account).includes("auth_alias"));
assert.equal(calls.find(c=>c.type==="createUser").input.email_confirm,true);
assert.match(users.get(stored.user_id).email,/@accounts.kutsudoki.invalid$/);
assert.equal((await request({action:"register",loginId:"runner",password})).status,409);
const count=users.size;insertCollision=true;
assert.equal((await request({action:"register",loginId:"racer",password})).status,409);assert.equal(users.size,count);insertCollision=false;
assert.equal((await request({action:"login",loginId:"runner",password:"wrong-password"})).status,401);
assert.equal((await request({action:"login",loginId:"unknown",password})).data.error,"invalid_login");
const signed=(await request({action:"login",loginId:"RUNNER",password})).data;
const token=signed.session.accessToken;
assert.equal((await request({action:"list"})).status,401);
assert.equal((await request({action:"list"},"invalid.fake.signature.long")).status,401);
const shoe={id:randomUUID(),shoeName:"NIKE Pegasus 41",manufacturer:"NIKE",modelName:"Pegasus 41",pairLabel:"青",lifecycle:"active",distance:120,
  shareStatus:"shared",structuredNames:true,pendingUpdate:true,createdAt:new Date().toISOString(),user_id:randomUUID(),extra:"drop this"};
response=await request({action:"save",record:shoe,expectedVersion:0},token);
assert.equal(response.status,200);assert.equal(response.data.record.cloudVersion,1);assert.equal(response.data.record.shareStatus,"private");
assert.equal(response.data.record.pendingUpdate,false);assert.ok(!("user_id"in response.data.record));assert.ok(!("extra"in response.data.record));
assert.equal((await request({action:"list"},token)).data.records.length,1);
assert.equal((await request({action:"save",record:shoe,expectedVersion:0},token)).status,409);
assert.equal((await request({action:"save",record:{...shoe,pairLabel:"<script>"},expectedVersion:1},token)).status,400);
const second=(await request({action:"register",loginId:"other-runner",password})).data;
assert.equal((await request({action:"list"},second.session.accessToken)).data.records.length,0);
assert.equal((await request({action:"delete",id:shoe.id,expectedVersion:1},second.session.accessToken)).status,409);
rateAllowed=false;assert.equal((await request({action:"login",loginId:"runner",password})).status,429);rateAllowed=true;
assert.ok(calls.filter(c=>c.name==="take_kutsudoki_rate_limit").every(c=>!c.args.p_key.includes("runner")));
assert.equal((await request({action:"recover",loginId:"runner",newPassword:password,recoveryCode:"KDR1-"+"x".repeat(43)})).status,401);
resetFails=true;
assert.equal((await request({action:"recover",loginId:"runner",newPassword:"replacement-password",recoveryCode:registered.recoveryCode})).status,503);
assert.equal(stored.lease,undefined);assert.equal(stored.recovery_hash,sha(registered.recoveryCode));resetFails=false;
response=await request({action:"recover",loginId:"runner",newPassword:"replacement-password",recoveryCode:registered.recoveryCode});
assert.equal(response.status,200);assert.notEqual(response.data.recoveryCode,registered.recoveryCode);
assert.equal(stored.recovery_hash,sha(response.data.recoveryCode));assert.ok(calls.some(c=>c.type==="signOut"&&c.scope==="global"));
assert.equal((await request({action:"list"},token)).status,401);
assert.equal((await request({action:"refresh",refreshToken:signed.session.refreshToken})).status,401);
assert.equal((await request({action:"recover",loginId:"runner",newPassword:password,recoveryCode:registered.recoveryCode})).status,401);
const recovered=response.data.session.accessToken;
assert.equal((await request({action:"list"},recovered)).data.records.length,1);
assert.equal((await request({action:"delete",id:shoe.id,expectedVersion:1},recovered)).status,200);
assert.equal((await request({action:"logout"},recovered)).status,200);
assert.equal(logs.length,0);
console.log("PASS: account registration/login, ID normalization/collision cleanup, provider-managed passwords, recovery rotation/retry/global revocation, JWT/version checks, owner record APIs, input limits, origin gating and rate budgets (mock provider)");
