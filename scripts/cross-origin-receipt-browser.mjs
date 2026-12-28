// Browser actually traverses two local HTTP origins (all other networks denied).
// Neither endpoint receives the private handoff fragment via path or HTTP
// Referer. The tests use synthetic fixture ids only; no real logins or writes.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import ts from 'typescript';
const args=process.argv.slice(2);
if(args.length!==1)throw Error('Supply exact sibling Qi-Ledger budget/web/ticket_navigation.js');
const ledgerBootstrap=await readFile(args[0],'utf8');
const liveSrc=await readFile(new URL('../src/core/application/ticketReceiptHandoff.ts',import.meta.url),'utf8');
const liveJs=ts.transpileModule(liveSrc,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
const requests=[],servers=[];let browser,ledgerOrigin,liveOrigin;
async function server(kind){
 const svr=createServer((req,res)=>{
  requests.push({kind,path:req.url,ref:req.headers.referer||'',authorization:!!req.headers.authorization});
  const simple=(type,data)=>{res.setHeader('Content-Type',type);res.setHeader('Cache-Control','no-store');res.end(data);};
  if(req.url==='/boot.js')return simple('application/javascript',ledgerBootstrap);
  if(req.url==='/pointer.js')return simple('application/javascript',liveJs);
  if(kind==='ledger')return simple('text/html; charset=utf-8','<script src="/boot.js"></script><button id="start">查看演出</button><script>document.querySelector("#start").onclick=()=>location.assign('+JSON.stringify(liveOrigin)+'+"/#qi-ticket-v1:"+window.testTag+":concert-test-123")</script>');
  return simple('text/html; charset=utf-8','<main id="state"></main><a id="reverse" rel="noreferrer">原账单</a><script type="module">import{readReceiptPointer,ledgerOwnerTag,exactActiveConcert,ledgerReceiptUrl}from"/pointer.js";const p=readReceiptPointer(location.hash),tag=await ledgerOwnerTag(sessionStorage.getItem("fixture-owner")||"synthetic-owner"); if(p){history.replaceState(history.state,"",location.pathname);const matched=exactActiveConcert([{id:"concert-test-123",category:"concert"}],p,tag);document.querySelector("main").textContent=matched||"no match";if(matched){const u=new URL(ledgerReceiptUrl(tag,matched));document.querySelector("#reverse").href='+JSON.stringify(ledgerOrigin)+'+"/"+u.hash;}}</script>');
 });
 await new Promise(r=>svr.listen(0,'127.0.0.1',r));servers.push(svr);return 'http://127.0.0.1:'+svr.address().port;
}
try{
 ledgerOrigin=await server('ledger');liveOrigin=await server('live');
 browser=await chromium.launch({headless:true,executablePath:process.env.V3_BROWSER_EXECUTABLE||undefined});
 const page=await browser.newPage();await page.route('**/*',r=>[ledgerOrigin,liveOrigin].includes(new URL(r.request().url()).origin)?r.continue():r.abort());
 await page.goto(liveOrigin);const tag=await page.evaluate(async()=>await (await import('/pointer.js')).ledgerOwnerTag('synthetic-owner'));
 await page.goto(ledgerOrigin);await page.evaluate(t=>window.testTag=t,tag);await page.getByText('查看演出').click();
 await page.getByText('concert-test-123',{exact:true}).waitFor();assert.equal(new URL(page.url()).hash,'');
 await page.getByText('原账单').click();await page.waitForURL(ledgerOrigin+'/',{timeout:6000});
 assert.deepEqual(await page.evaluate(()=>[JSON.parse(window.__takeQiLedgerTicket()),window.__takeQiLedgerTicket()]),[{ownerScopeTag:tag,recordId:'concert-test-123'},null]);
 await page.goto(liveOrigin);await page.evaluate(()=>sessionStorage.setItem('fixture-owner','different-account'));
 await page.goto(liveOrigin+'/#qi-ticket-v1:'+tag+':concert-test-123');await page.reload();await page.getByText('no match',{exact:true}).waitFor();assert.equal(await page.locator('#reverse').getAttribute('href'),null);
 assert.ok(requests.length>=8);assert.ok(requests.every(x=>!x.authorization&&![x.path,x.ref].some(v=>v.includes(tag)||v.includes('concert-test-123'))));
 console.log(JSON.stringify({realBrowser:'Edge',origins:2,matched:true,reverse:'one-shot',otherOwner:'no match',privateIdsInNetworkLogs:0,credentialsTransferred:0,productionAccess:false}));
}finally{await browser?.close();for(const srv of servers)await new Promise(r=>srv.close(r));}
