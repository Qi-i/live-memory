import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { build } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup as render } from 'react-dom/server'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import Module from 'node:module'
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require=createRequire(path.join(root,'package.json'))
// Build the actual React components in memory. Stub only boundary transports/auth.
// Never launch a browser, read an account, fetch assets or send requests.
globalThis.fetch=()=>{throw Error('unexpected network activity')}
globalThis.window={location:{search:'',origin:'http://localhost'},addEventListener(){},removeEventListener(){}}
async function compile(entry,rules=[]) {
 const out=await build({absWorkingDir:root,entryPoints:[entry],write:false,bundle:true,format:'cjs',
   platform:'node',packages:'external',loader:{'.css':'empty'},jsx:'automatic',
   define:{'import.meta.env':'{}'},logLevel:'silent',plugins:[{name:'boundary-fixtures',setup(b){
    for(const [filter,contents] of rules){b.onResolve({filter},args=>({path:args.path,namespace:'fixture'}));b.onLoad({filter,namespace:'fixture'},()=>({contents,loader:'js'}))}
   }}]})
 const filename=path.join(root,'__secondary_ssr_fixture__.cjs')
 const mod=new Module(filename); mod.filename=filename; mod.paths=require.resolve.paths('react'); mod._compile(out.outputFiles[0].text,filename)
 return mod.exports
}
const h=React.createElement
const fail=()=>{throw Error('side effect in rendering')}
const networkFixtures=[
 [/^\.\/supabase$/, 'export const resolveAllConflicts=()=>{throw Error("network")};export const resolveSyncConflict=resolveAllConflicts'],
 [/^\.\/ocr$/, 'export const recognizeTicketScreenshot=()=>{throw Error("OCR invoked")}'],
 [/^\.\/importers$/, 'export const createDraftsFromText=()=>{throw Error("parse invoked")}'],
 [/^\.\/media$/, 'export const fileToMedia=()=>{throw Error("IO invoked")};export const makeMedia=fileToMedia;export const nowIso=fileToMedia'],
]
const components=()=>compile('src/overlays.tsx',networkFixtures)
test('detail names its actual dialog, displays zero ticket price, hides false empty notes and disables absent original',async()=>{
 const {DetailDrawer}=await components()
 const record={title:'合成演出',media:[],artists:[],companions:[],tags:[],setlist:[],date:'2026-01-03',category:'concert',status:'watched',price:0,sourceChannel:''}
 const html=render(h(DetailDrawer,{record,onClose:fail,onSave:fail,onEdit:fail,onDelete:fail,onShare:fail,onZoom:fail}))
 assert.match(html,/aria-labelledby="[^"]+"/);assert.match(html,/<h2 id="[^"]+">合成演出/);assert.match(html,/¥0/);assert.doesNotMatch(html,/MEMORY NOTES|还没有写下/);assert.match(html,/disabled="" aria-label="暂无海报"/)
})
test('import gives each entry path a name, does not fill initial viewport with an empty review or launch recognition',async()=>{
 const {ImportDrawer}=await components()
 const html=render(h(ImportDrawer,{onClose:fail,onSave:fail,flash:fail}))
 assert.match(html,/aria-label="票务链接或文字"/);assert.match(html,/aria-labelledby="/);assert.match(html,/仅海报导入/);assert.doesNotMatch(html,/待核对草稿/)
})
test('1200 thumbnail placeholders share one observer; only near matches resolve, unmounted work is discarded',async()=>{
 const {observeOverlayMedia}=await compile('src/ui/observeOverlayMedia.ts');let instances=0,disconnected=0,seen=0
 let notify;globalThis.IntersectionObserver=class {constructor(fn,opt){instances++;notify=fn;assert.equal(opt.rootMargin,'160px')} observe(){} unobserve(){} disconnect(){disconnected++} }
 const nodes=Array.from({length:1200},()=>({}));const off=nodes.map(el=>observeOverlayMedia(el,()=>seen++))
 assert.equal(seen,0);assert.equal(instances,1);off[1]();notify([{target:nodes[0],isIntersecting:false},{target:nodes[1],isIntersecting:true},{target:nodes[2],isIntersecting:true}])
 assert.equal(seen,1);off.forEach(f=>f());assert.equal(disconnected,1)
 delete globalThis.IntersectionObserver;observeOverlayMedia({},()=>seen++);assert.equal(seen,2)
})

test('account rotation explicitly drops old thumbnail callbacks even if a queued notification arrives after re-registration',async()=>{
 const {observeOverlayMedia}=await compile('src/ui/observeOverlayMedia.ts')
 const listeners=new Map(),events=[];globalThis.window.addEventListener=(n,fn)=>listeners.set(n,fn);globalThis.window.removeEventListener=(n,fn)=>{if(listeners.get(n)===fn)listeners.delete(n)}
 let active=0,old=0,fresh=0
 globalThis.IntersectionObserver=class{constructor(cb){events.push(cb);active++}observe(){}unobserve(){}disconnect(){active--}}
 const node={};observeOverlayMedia(node,()=>old++);listeners.get('live-memory:media-cache-scope')();assert.equal(active,0);assert.equal(listeners.size,0)
 observeOverlayMedia(node,()=>fresh++);events[0]([{target:node,isIntersecting:true}]);assert.equal(old+fresh,0)
 events[1]([{target:node,isIntersecting:true}]);assert.equal(fresh,1);assert.equal(active,0);assert.equal(listeners.size,0);delete globalThis.IntersectionObserver
})

test('hero renders on initial SSR without waiting for scroll; zoom original stays contained',async()=>{
 const {DetailDrawer}=await components()
 const record={title:'SSR',media:[{id:'hero',kind:'poster',src:'data:image/png;base64,AA=='}],artists:[],companions:[],tags:[],setlist:[],date:'2026-01-03',category:'concert',status:'watched',sourceChannel:''}
 const html=render(h(DetailDrawer,{record,onClose:fail,onSave:fail,onEdit:fail,onDelete:fail,onShare:fail,onZoom:fail}))
 assert.match(html,/<img[^>]+loading="eager"/);assert.match(html,/src="data:image\/png;base64,AA=="/)
 const css=fs.readFileSync(path.join(root,'src/overlays.css'),'utf8');assert.match(css,/\.image-zoom-v2\s*>\s*img\s*\{[^}]*object-fit:\s*contain/)
})
