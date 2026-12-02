import assert from 'node:assert/strict'
import test from 'node:test'
import {createScopedSignedLinkCache,signedLinkMatchesConnection,mergeRefreshedMedia} from '../src/signed-media-lifecycle.mjs'
test('signed links are isolated by client and epoch and bounded by LRU',()=>{
  let epoch=0
  const cache=createScopedSignedLinkCache(()=>{const captured=epoch;return()=>captured===epoch},2)
  const clientA={},clientB={},a=cache(clientA),b=cache(clientB),now=Date.now(),entry=url=>({url,expiresAt:now+60000})
  a.set('same',entry('a'));b.set('same',entry('b'));assert.equal(a.get('same').url,'a');assert.equal(b.get('same').url,'b')
  a.set('second',entry('2'));a.get('same');a.set('third',entry('3'));assert.equal(a.get('second'),undefined);assert.equal(a.get('same').url,'a')
  assert.equal(a.get('same',now+60001),undefined)
  epoch++;const next=cache(clientA);a.set('same',entry('late'));assert.equal(a.get('same'),undefined);assert.equal(next.get('same'),undefined);next.set('same',entry('new'));assert.equal(next.get('same').url,'new')
})
test('existing signed links must match exact project and object',()=>{
  const good='https://a.example.test/storage/v1/object/sign/media/a%20b/p.jpg?token=x'
  assert.equal(signedLinkMatchesConnection(good,'https://a.example.test','media','a b/p.jpg'),true)
  assert.equal(signedLinkMatchesConnection(good,'https://b.example.test','media','a b/p.jpg'),false)
  assert.equal(signedLinkMatchesConnection(good,'https://a.example.test','media','other/p.jpg'),false)
  assert.equal(signedLinkMatchesConnection(good.replace('?token=x',''),'https://a.example.test','media','a b/p.jpg'),false)
})
const asset=(id,extra={})=>({id,recordId:'r',storagePath:'private/'+id,updatedAt:'2026-01-01',src:'https://old.test/'+id,source:'supabase',...extra})
const record=(media,extra={})=>({id:'r',title:'Original',updatedAt:'2026-01-01',media,...extra})
const renew=a=>({...a,src:'https://new.test/'+a.id,source:'supabase'})
test('link refresh keeps concurrent record edits, new records and original revisions',()=>{
  const a=asset('a'),b=asset('b'),before=[record([a,b])],after=[record([renew(a),renew(b)])],newRecord={id:'new',media:[]},current=[record([a,b],{title:'Edited',updatedAt:'2026-02-01'}),newRecord]
  const result=mergeRefreshedMedia(current,before,after)
  assert.equal(result[0].title,'Edited');assert.equal(result[0].updatedAt,'2026-02-01');assert.equal(result[0].media[0].src,'https://new.test/a');assert.equal(result[0].media[0].updatedAt,a.updatedAt);assert.equal(result[1],newRecord)
})
test('no resurrection, overwrite, local-original replacement or gratuitous rerender',()=>{
  const a=asset('a'),b=asset('b'),c=asset('c',{src:'data:image/png;base64,x'}),d=asset('d'),e=asset('e'),before=[record([a,b,c,d,e])],after=[record([a,b,c,d,e].map(renew))]
  const current=[record([a,{...b,storagePath:'private/replaced'},c,{...d,src:'https://already-new.test/d'}],{mediaTombstones:[{id:'a',deletedAt:'2026-02-01'}]})]
  assert.equal(mergeRefreshedMedia(current,before,after),current)
  assert.deepEqual(mergeRefreshedMedia([],before,after),[])
  const deleted=[record([a],{deletedAt:'2026-03-01'})];assert.equal(mergeRefreshedMedia(deleted,before,after),deleted)
})
