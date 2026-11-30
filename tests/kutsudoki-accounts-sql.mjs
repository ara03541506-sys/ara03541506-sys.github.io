import assert from "node:assert/strict";
import fs from "node:fs";
// Test-only embedded PostgreSQL. See supabase/ACCOUNTS.md for installation.
const { PGlite } = await import(globalThis.process?.env?.KUTSUDOKI_PGLITE_MODULE || "file:///tmp/kutsudoki-pglite/package/dist/index.js");
const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create table auth.users(id uuid primary key);
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb;
  $$;
  create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid; $$;
  grant usage on schema auth to anon, authenticated, service_role;
  grant execute on all functions in schema auth to anon, authenticated, service_role;
`);
const migration = fs.readFileSync(new URL("../supabase/sql/add-kutsudoki-accounts.sql", import.meta.url), "utf8");
await db.exec(migration);
await db.exec(migration); // Safe to apply again.
const alice = "11111111-1111-4111-8111-111111111111", bob = "22222222-2222-4222-8222-222222222222";
const version = "33333333-3333-4333-8333-333333333333", nextVersion = "44444444-4444-4444-8444-444444444444";
await db.query("insert into auth.users values ($1),($2)", [alice,bob]);
for (const [user,id] of [[alice,"alice"],[bob,"bobby"]]) await db.query(`insert into public.kutsudoki_accounts
  (user_id,login_id,auth_alias,auth_version,recovery_hash) values($1,$2,$3,$4,$5)`,[user,id,`${id}@accounts.kutsudoki.invalid`,version,"a".repeat(64)]);
async function as(role, user=alice, tokenVersion=version) {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claims', $1, false)",[JSON.stringify({sub:user,app_metadata:{kutsudoki_version:tokenVersion}})]);
  await db.exec(`set role ${role}`);
}
const shoe = { id:"55555555-5555-4555-8555-555555555555",shoeName:"NIKE Pegasus 41",manufacturer:"NIKE",modelName:"Pegasus 41",
  pairLabel:"青",lifecycle:"active",distance:123,shareStatus:"private",structuredNames:true,pendingUpdate:false,
  createdAt:"2026-12-01T00:00:00.000Z",contributionClientId:alice };
const save = async (record, expected) => (await db.query("select public.save_kutsudoki_record($1::jsonb,$2) as result",[JSON.stringify(record),expected])).rows[0].result;
await as("anon");
for (const table of ["kutsudoki_accounts","kutsudoki_records","kutsudoki_rate_limits"]) await assert.rejects(db.exec(`select * from public.${table}`), /permission denied/);
await assert.rejects(save(shoe,0),/permission denied/);
await as("authenticated");
await assert.rejects(db.exec("select * from public.kutsudoki_accounts"),/permission denied/);
await assert.rejects(db.query("insert into public.kutsudoki_records(user_id,id,record) values($1,$2,$3)",[alice,shoe.id,shoe]),/permission denied/);
let result=await save(shoe,0); assert.equal(result.record.cloudVersion,1);
result=await save(shoe,0); assert.equal(result.record.cloudVersion,1); // Lost-response retry.
result=await save({...shoe,distance:200},1); assert.equal(result.record.cloudVersion,2);
assert.equal((await save({...shoe,distance:300},1)).conflict,true);
await as("authenticated",bob);
assert.equal((await db.exec("select * from public.kutsudoki_records"))[0].rows.length,0);
assert.equal((await db.query("select public.delete_kutsudoki_record($1,2) as ok",[shoe.id])).rows[0].ok,false);
assert.equal((await save({...shoe,distance:400},2)).conflict,true);
await save({...shoe,distance:40},0); // Same UUID belongs to a separate owner.
assert.equal((await db.exec("select * from public.kutsudoki_records"))[0].rows[0].record.distance,40);
await as("authenticated",alice);
assert.equal((await db.exec("select * from public.kutsudoki_records"))[0].rows[0].record.distance,200);
await save({...shoe,lifecycle:"retired",distance:900,shareStatus:"failed"},2);
await assert.rejects(save({...shoe,distance:500},3),/Completed records/);
await assert.rejects(save({...shoe,id:"66666666-6666-4666-8666-666666666666",distance:9999},0),/check constraint/);
await assert.rejects(save({...shoe,id:"66666666-6666-4666-8666-666666666666",shoeName:null},0),/check constraint/);
await as("authenticated",alice,nextVersion);
assert.equal((await db.exec("select * from public.kutsudoki_records"))[0].rows.length,0);
await assert.rejects(save(shoe,0),/Authentication required/);
await as("service_role");
assert.equal((await db.query("select public.take_kutsudoki_rate_limit('test',2,60) as ok")).rows[0].ok,true);
assert.equal((await db.query("select public.take_kutsudoki_rate_limit('test',2,60) as ok")).rows[0].ok,true);
assert.equal((await db.query("select public.take_kutsudoki_rate_limit('test',2,60) as ok")).rows[0].ok,false);
const lease="77777777-7777-4777-8777-777777777777";
assert.equal((await db.query("select * from public.begin_kutsudoki_recovery('alice',$1,$2)",["b".repeat(64),lease])).rows.length,0);
assert.equal((await db.query("select * from public.begin_kutsudoki_recovery('alice',$1,$2)",["a".repeat(64),lease])).rows.length,1);
assert.equal((await db.query("select * from public.begin_kutsudoki_recovery('alice',$1,$2)",["a".repeat(64),bob])).rows.length,0);
assert.equal((await db.query("select public.finish_kutsudoki_recovery($1,$2,$3,$4) as ok",[alice,bob,"b".repeat(64),nextVersion])).rows[0].ok,false);
await db.query("select public.cancel_kutsudoki_recovery($1,$2)",[alice,lease]);
assert.equal((await db.query("select * from public.begin_kutsudoki_recovery('alice',$1,$2)",["a".repeat(64),lease])).rows.length,1);
assert.equal((await db.query("select public.finish_kutsudoki_recovery($1,$2,$3,$4) as ok",[alice,lease,"b".repeat(64),nextVersion])).rows[0].ok,true);
assert.equal((await db.query("select * from public.begin_kutsudoki_recovery('alice',$1,$2)",["a".repeat(64),lease])).rows.length,0);
await as("authenticated",alice);
assert.equal((await db.exec("select * from public.kutsudoki_records"))[0].rows.length,0); // Old JWT revoked by version.
await as("authenticated",alice,nextVersion);
assert.equal((await db.exec("select * from public.kutsudoki_records"))[0].rows.length,1);
assert.equal((await db.query("select public.delete_kutsudoki_record($1,2) as ok",[shoe.id])).rows[0].ok,false);
assert.equal((await db.query("select public.delete_kutsudoki_record($1,3) as ok",[shoe.id])).rows[0].ok,true);
for (const signature of ["take_kutsudoki_rate_limit(text,integer,integer)","begin_kutsudoki_recovery(text,text,uuid)","finish_kutsudoki_recovery(uuid,uuid,text,uuid)"]) {
  assert.equal((await db.query("select has_function_privilege('authenticated',$1,'execute') as ok",[`public.${signature}`])).rows[0].ok,false);
}
await db.close();
console.log("PASS: PostgreSQL migration, owner RLS, anonymous denial, RPC permissions, conflict/idempotent saves, lifecycle validation, recovery leases/rotation, old-token revocation and rate limits");
