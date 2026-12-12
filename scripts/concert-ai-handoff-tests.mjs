import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8')
const load=(p,deps)=>{const module={exports:{}};new Function('module','exports','require',ts.transpileModule(read(p),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2021}}).outputText)(module,module.exports,k=>{if(!Object.prototype.hasOwnProperty.call(deps,k))throw Error('unexpected import '+k);return deps[k]});return module.exports}
const editor=load('src/ui/editorModel.ts',{})
let next=0
const {parseConcertAiDraft,reviewedConcertRecord}=load('src/core/application/concertAiHandoff.ts',{'../../domain':{createId:()=> 'record-test-'+(++next)},'../../ui/editorModel':editor})
const request='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
const message=JSON.stringify({type:'submission-hub:memory-draft:v1',request,committed:false,records:[{id:'untrusted',user_id:'untrusted',title:'Example',category:'concert',status:'planned',sourceChannel:'',date:'2026-12-20',price:'399',artists:'A\nB',seat:'A1',media:[{src:'untrusted'}]}]})
assert.equal(parseConcertAiDraft(message,'wrong'),null)
assert.equal(parseConcertAiDraft(message.replace('"committed":false','"committed":true'),request),null)
const draft=parseConcertAiDraft(message,request)[0]
assert.notEqual(draft.id,'untrusted');assert.equal(draft.values.user_id,undefined)
const record=reviewedConcertRecord(draft)
assert.equal(record.price,399);assert.equal(record.seat,'A1');assert.deepEqual(record.artists,['A','B']);assert.deepEqual(record.media,[]);assert.equal(record.sourceChannel,'')
assert.throws(()=>reviewedConcertRecord({...draft,values:{...draft.values,date:'2026-02-31'}}))
assert.throws(()=>reviewedConcertRecord({...draft,values:{...draft.values,price:'-1'}}))
assert.throws(()=>reviewedConcertRecord({...draft,values:{...draft.values,sourceUrl:'javascript:alert(1)'}}))
for(const sourceUrl of ['https://','https://user:password@example.com','https://exa mple.com','https://example.com/a b'])assert.throws(()=>reviewedConcertRecord({...draft,values:{...draft.values,sourceUrl}}))
assert.equal(reviewedConcertRecord({...draft,values:{...draft.values,sourceUrl:'https://example.com/ticket?id=1'}}).sourceUrl,'https://example.com/ticket?id=1')
assert.equal(reviewedConcertRecord(draft).id,record.id,'retries must preserve the draft identity')
assert.throws(()=>reviewedConcertRecord({...draft,values:{...draft.values,status:null}}))
const drawer=read('src/overlays.tsx')
assert.ok(drawer.includes('(aiDrafts.length || drafts.length) && !window.confirm'), 'closing the drawer must confirm unsaved drafts')
assert.ok(drawer.includes('if(!mounted.current||currentStorageScope()!==aiScope)return;'), 'stale account must not receive a save notification')
console.log('Shared concert draft: nonce, allowlist, review and real field validation passed')
