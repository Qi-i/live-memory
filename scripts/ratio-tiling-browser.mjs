import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
const browser=await chromium.launch({headless:true});
const context=await browser.newContext({viewport:{width:1600,height:1000},acceptDownloads:true,serviceWorkers:'block'});
const page=await context.newPage();
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
try{
 await page.goto(process.env.RATIO_TILING_TEST_URL||'http://127.0.0.1:5173/live-memory/scripts/fixtures/ratio-tiling.html');
 const stage=page.locator('.share-layout-canvas-wall');
 async function ready(){
   await page.waitForFunction(()=>document.querySelectorAll('.share-layout-canvas-wall .share-layout-poster.is-exact-tiling').length===7&&
     [...document.querySelectorAll('.share-layout-canvas-wall .share-poster-foreground')].every(image=>image.complete&&image.naturalWidth>0)&&
     !document.querySelector('.share-export-button')?.disabled,{},{timeout:30000});
 }
 async function geometry(){
   return stage.evaluate(node=>{
     const box=node.getBoundingClientRect();
     const rects=[...node.querySelectorAll('.share-layout-poster')].map(tile=>{
       const r=tile.getBoundingClientRect(),image=tile.querySelector('.share-poster-foreground');
       return {x:r.x-box.x,y:r.y-box.y,w:r.width,h:r.height,ratio:image.naturalWidth/image.naturalHeight,fit:getComputedStyle(image).objectFit,transform:getComputedStyle(image).transform};
     });
     return {width:box.width,height:box.height,rects,fill:rects.reduce((sum,r)=>sum+r.w*r.h,0)/(box.width*box.height)};
   });
 }
 function verify(result){
   assert.equal(result.rects.length,7);
   for(const r of result.rects){
     assert.ok(Math.abs(r.w/r.h/r.ratio-1)<.012,JSON.stringify(r));
     assert.equal(r.fit,'contain');
     assert.equal(r.transform,'none');
     assert.ok(r.x>=-1&&r.y>=-1&&r.x+r.w<=result.width+1&&r.y+r.h<=result.height+1);
   }
   for(let i=0;i<result.rects.length;i++)for(let j=0;j<i;j++){
     const a=result.rects[i],b=result.rects[j];
     assert.ok(Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)<=.5||Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)<=.5,'overlap');
   }
 }
 await ready();verify(await geometry());
 await page.locator('.share-tiling-controls summary').click();
 const gap=page.locator('.share-tiling-controls input[type=range]').nth(1);
 await gap.focus();await gap.press('Home');
 await ready();
 await page.waitForFunction(()=>document.querySelector('.share-tiling-controls summary')?.textContent.includes('100%'));
 const full=await geometry();verify(full);assert.ok(full.fill>.995,'auto zero-gap fill '+full.fill);
 const order=()=>page.locator('.share-layout-canvas-wall .share-layout-poster').evaluateAll(nodes=>nodes.map(n=>n.dataset.posterId));
 const before=await order();
 await page.getByRole('button',{name:'交换位置 / 主图权重',exact:true}).click();
 await page.locator('.share-layout-canvas-wall .share-poster-edit-hit').nth(0).click();
 await page.locator('.share-layout-canvas-wall .share-poster-edit-hit').nth(1).click();
 await page.waitForFunction(expected=>Array.from(document.querySelectorAll('.share-layout-canvas-wall .share-layout-poster')).map(n=>n.dataset.posterId).slice(0,2).join('|')===expected,[before[1],before[0]].join('|'));
 await ready();verify(await geometry());
 const expected=before.slice();[expected[0],expected[1]]=[expected[1],expected[0]];
 assert.deepEqual(await order(),expected);
 await page.getByLabel('选择需要调整权重的海报').selectOption(before[0]);
 const weight=page.getByRole('slider',{name:'主图权重',exact:true});await weight.focus();await weight.press('End');await ready();verify(await geometry());
 assert.equal(await weight.inputValue(),'8');
 await page.getByRole('button',{name:'恢复默认',exact:true}).click();await ready();
 await page.waitForFunction(expected=>Array.from(document.querySelectorAll('.share-layout-canvas-wall .share-layout-poster')).map(n=>n.dataset.posterId).join('|')===expected,before.join('|'));
 await page.getByRole('button',{name:'结束编辑',exact:true}).click();
 await page.locator('.share-custom-frame summary').click();
 await page.getByLabel('自定义画幅宽度').fill('1333');
 await page.getByLabel('自定义画幅高度').fill('901');
 await page.getByRole('button',{name:'应用尺寸',exact:true}).click();
 await ready();verify(await geometry());
 const preview=await page.locator('.share-preview').evaluate(node=>({width:parseInt(node.style.width),height:parseInt(node.style.height)}));
 assert.deepEqual(preview,{width:1333,height:901});
 const [download]=await Promise.all([page.waitForEvent('download',{timeout:30000}),page.locator('.share-export-button').click()]);
 const png=await readFile(await download.path());
 assert.equal(png.readUInt32BE(16),1333);assert.equal(png.readUInt32BE(20),901);
 await page.setViewportSize({width:390,height:844});
 await ready();verify(await geometry());
 assert.deepEqual(errors,[]);
 console.log('Browser: mixed original ratios, automatic zero-gap coverage, custom dimensions, PNG parity and mobile rendering passed');
}finally{await browser.close()}
