import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import ts from 'typescript'

const source=readFileSync(new URL('../src/storage.ts',import.meta.url),'utf8')
const start=source.indexOf('async function recordTransaction<T>(')
const end=source.indexOf('\nexport async function loadRecordsWithMigration',start)
assert.ok(start>=0&&end>start)
const code=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText

function fixture(){
  let pendingOpen,tx,epoch=0,fallbacks=0,mode='normal'
  const db={transaction(){
    tx={objectStore(){return {}},abort(){tx.error=Error('abort');tx.onabort?.()}}
    return tx
  }}
  const openDb=()=>mode==='delay'?new Promise((resolve,reject)=>{pendingOpen={resolve,reject}}):mode==='openfail'?Promise.reject(Error('unavailable')):Promise.resolve(db)
  const transaction=new Function('assertStorageScope','storageScope','openDb','RECORD_STORE',code+'\nreturn recordTransaction;')(current=>{if(!current())throw Error('scope changed')},'owner',openDb,'records')
  return {
    run(work=()=>123){
      const old=epoch
      return transaction('readwrite',()=>old===epoch,work,()=>{fallbacks++;return 'fallback'})
    },
    get tx(){return tx},get pendingOpen(){return pendingOpen},
    get fallbacks(){return fallbacks},
    switchAccount(){epoch++},mode(value){mode=value}
  }
}
const flush=async()=>{await Promise.resolve();await Promise.resolve()}

test('request result is not a transaction receipt',async()=>{
  const f=fixture()
  let settled=false
  const promise=f.run().then(value=>{settled=true;return value})
  await flush()
  assert.equal(settled,false)
  f.tx.oncomplete()
  assert.equal(await promise,123)
})
test('transaction abort does not write a divergent fallback',async()=>{
  const f=fixture(),promise=f.run()
  await flush()
  f.tx.error=Error('late abort');f.tx.onabort()
  await assert.rejects(promise,/late abort/)
  assert.equal(f.fallbacks,0)
})
test('obsolete database-open failure cannot write the new account fallback',async()=>{
  const f=fixture();f.mode('delay')
  const promise=f.run(()=>{throw Error('should not run')})
  f.switchAccount();f.pendingOpen.reject(Error('old database failed'))
  await assert.rejects(promise,/scope changed/)
  assert.equal(f.fallbacks,0)
})
test('late durable receipt cannot publish into another account',async()=>{
  const f=fixture(),promise=f.run()
  await flush();f.switchAccount();f.tx.oncomplete()
  await assert.rejects(promise,/scope changed/)
  assert.equal(f.fallbacks,0)
})
test('current-account database-open failure retains the explicit legacy fallback',async()=>{
  const f=fixture();f.mode('openfail')
  assert.equal(await f.run(),'fallback')
  assert.equal(f.fallbacks,1)
})
