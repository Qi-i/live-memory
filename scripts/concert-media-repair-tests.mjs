import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
const dir=await mkdtemp(path.join(tmpdir(),'concert-media-fixture-'));
try{
  const out=path.join(dir,'test.mjs');
  await build({entryPoints:['src/core/application/concertMediaRepair.ts'],outfile:out,platform:'node',format:'esm',bundle:true,define:{'import.meta.env':'{}'}});
  const {repairMediaDraft,previewConcertMediaRepair,applyConcertMediaRepair}=await import(pathToFileURL(out));
  const poster={id:'old',recordId:'r',kind:'poster',src:'',storagePath:'owner/v3/r/old/abc.jpg',createdAt:'2024-01-01',updatedAt:'2024-01-01'};
  const seat={id:'seat',recordId:'r',kind:'ticket',src:'',storagePath:'owner/v3/r/seat/def.jpg',createdAt:'2024-01-01',updatedAt:'2024-01-01'};
  const row={id:'r',schemaVersion:2,title:'演出-深圳站',date:'2026-11-01',time:'19:00',city:'深圳市',venue:'体育场',category:'concert',status:'watched',recordState:'normal',artists:[],lineup:[],companions:[],tags:[],setlist:[],sourceChannel:'damai',recordState:'normal',favorite:false,colors:['#000','#fff'],price:300,media:[poster,seat],createdAt:'2024-01-01',updatedAt:'2024-01-01'};
  const asset={kind:'poster',dataUrl:'data:image/jpeg;base64,/9j/',mime:'image/jpeg',sha256:'a'.repeat(64),sourceUrl:'https://example.com/img.jpg',sourcePage:'https://example.com/event',replaceExisting:true};
  const patch={recordId:row.id,expected:{title:row.title,date:row.date,city:row.city,venue:row.venue},title:'演出',assets:[asset]};
  const next=repairMediaDraft(row,patch);assert.equal(next.title,'演出');assert.equal(next.price,row.price);assert.equal(next.media[0],seat);assert.equal(next.mediaTombstones[0].id,'old');assert.equal(next.media[1].kind,'poster');assert.equal(row.media.length,2);
  assert.throws(()=>repairMediaDraft(row,{...patch,expected:{...patch.expected,city:'广州'}}));
  const cloud=[{record:row,serverRevision:'1'}];const localSynced={...row,media:row.media.map(m=>({...m,src:'data:image/jpeg;base64,/9j/',source:'local'}))};let received=await previewConcertMediaRepair({list:async()=>[localSynced]},async()=>cloud,[patch],()=>{});
  assert.equal(received.approvals.length,1);
  const unbased={...localSynced,media:localSynced.media.map(m=>({...m,storagePath:undefined}))};
  assert.equal((await previewConcertMediaRepair({list:async()=>[unbased]},async()=>cloud,[patch],()=>{})).approvals.length,0);
  let calls=0;const res=await applyConcertMediaRepair({list:async()=>[localSynced],applyRemoteIfUnchanged:async()=>({acceptedIds:[]})},async()=>[{record:row,serverRevision:'2'}],async()=>{calls++;throw Error('must not call');},async()=>true,received,()=>{});
  assert.equal(calls,0);assert.equal(res.skipped,1);
  const done={...row,title:'演出',media:[{...poster,storagePath:'owner/v3/r/old/'+asset.sha256+'.jpg'},seat]};
  received=await previewConcertMediaRepair({list:async()=>[done]},async()=>[{record:done,serverRevision:'2'}],[patch],()=>{});
  assert.equal(received.approvals.length,0);
  console.log('media repair fixture: identity, fields, retained ticket, poster tombstone, revision reject and retry passed');
}finally{await rm(dir,{recursive:true,force:true});}
