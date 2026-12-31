import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const migration=readFileSync(new URL('../supabase/migrations/029_disable_unverified_account_recovery.sql',import.meta.url),'utf8');
const supabase=readFileSync(new URL('../src/supabase.ts',import.meta.url),'utf8');
const access=readFileSync(new URL('../src/access.tsx',import.meta.url),'utf8');
test('legacy signature, grants and account/session data: actual PostgreSQL-compatible candidate migration',async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
 create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create table auth.users(id text primary key, password_marker text);
 create table auth.sessions(id text primary key, user_id text);
 insert into auth.users values('fixture-a','marker-a'),('fixture-b','marker-b');
 insert into auth.sessions values('session-a','fixture-a'),('session-b','fixture-b');
 create schema live_memory_private;
 grant usage on schema live_memory_private to anon,authenticated,service_role;
 create function live_memory_private.recover_account_password(input_username text,input_recovery_email text,input_new_password text) returns boolean language sql security definer as $$ select true $$;
 create function public.echo_recover_account_password(input_username text,input_recovery_email text,input_new_password text) returns boolean language sql as $$ select live_memory_private.recover_account_password(input_username,input_recovery_email,input_new_password) $$;
 grant execute on function live_memory_private.recover_account_password(text,text,text),public.echo_recover_account_password(text,text,text) to anon,authenticated,service_role;
 `);
 const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
 const beforeUsers=await rows('select * from auth.users order by id'), beforeSessions=await rows('select * from auth.sessions order by id');
 await db.exec(migration);
 // Idempotent run for staged retries.
 await db.exec(migration);
 const functions=await rows(`select n.nspname,p.prosecdef,
  has_function_privilege('anon',p.oid,'execute') as anon,
  has_function_privilege('authenticated',p.oid,'execute') as authenticated,
  has_function_privilege('service_role',p.oid,'execute') as service
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where (n.nspname='public' and proname='echo_recover_account_password') or
 (n.nspname='live_memory_private' and proname='recover_account_password')`);
 assert.equal(functions.length,2);
 for(const f of functions)assert.deepEqual({...f,nspname:undefined},{nspname:undefined,prosecdef:false,anon:false,authenticated:false,service:false});
 for(const func of ['public.echo_recover_account_password','live_memory_private.recover_account_password']){
  for(const args of [['fixture-a','contact-a','new-marker'],['unknown-user','contact-x','new-marker'],[null,null,null]])
   assert.equal((await rows('select '+func+'($1,$2,$3) as result',args))[0].result,false);
  for(const role of ['anon','authenticated','service_role']){
   await db.exec('set role '+role);
   try{await assert.rejects(db.query('select '+func+'($1,$2,$3)',['fixture-a','contact-a','new-marker']),e=>e.code==='42501');}
   finally{await db.exec('reset role')}
  }
 }
 assert.deepEqual(await rows('select * from auth.users order by id'),beforeUsers);
 assert.deepEqual(await rows('select * from auth.sessions order by id'),beforeSessions);
 }finally{await db.close()}
});
test('recovery client fails closed without RPC; valid password/GitHub sign-in retained',()=>{
 const start=supabase.indexOf('export async function recoverAccountPasswordWithEmail(');
 const end=supabase.indexOf('export async function signInStorageWithPassword',start);
 assert.ok(start>=0&&end>start);
 const disabled=supabase.slice(start,end);
 assert.match(disabled,/throw new Error\("暂不支持自助找回密码，请联系维护者。"/);
 assert.doesNotMatch(disabled,/\.rpc\(|makeAccountClient\(|\.signOut\(|updateUser\(/);
 assert.doesNotMatch(supabase,/\.rpc\(["']echo_recover_account_password/);
 assert.match(supabase,/client\.auth\.signInWithPassword/);
 assert.match(access,/onLogin\(username, password\)/);
 assert.match(access,/run\(onGithub\)/);
 assert.match(access,/!registering && <p className="access-footnote">暂不支持自助找回密码，请联系维护者。<\/p>/);
});
