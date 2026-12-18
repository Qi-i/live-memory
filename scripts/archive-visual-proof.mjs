// Reproducible visual proof: offline origin, fresh browser profiles, fictional artwork only.
import {chromium} from 'playwright';
import {readFile, mkdir} from 'node:fs/promises';
import {resolve, extname, sep} from 'node:path';
import assert from 'node:assert/strict';
const origin='http://localhost', root=resolve('dist'), output=resolve(process.env.V3_PROOF_DIR||'test-results/archive-visual');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const browser=await chromium.launch({headless:true,...(process.env.V3_BROWSER_EXECUTABLE?{executablePath:process.env.V3_BROWSER_EXECUTABLE}:{})});
await mkdir(output,{recursive:true});
try {
  for(const [width,theme] of [[390,'light'],[1440,'light'],[1440,'dark'],[2048,'light']]){
    const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,serviceWorkers:'block'});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      const local=resolve(root,url.pathname.replace(/^\/live-memory\/?/,'').replace(/^\//,'')||'index.html');
      if(!local.startsWith(root+sep))return route.abort();
      try{await route.fulfill({body:await readFile(local),contentType:types[extname(local)]||'application/octet-stream'});}catch{await route.fulfill({status:404,body:''});}
    });
    await context.addInitScript(()=>localStorage.setItem('live-memory-device-only-v1','1'));
    const page=await context.newPage(), errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin+'/live-memory/?v3-real-workspace=1');
    await page.locator('[data-ui-system="v3"]').waitFor();
    await page.evaluate(async()=>{
      const names=['潮汐之后','玻璃海','夜行列车','热带回声','日落电台','留声'];
      const namesEn=['Tide','Glass','Night','Echo','Radio','Tape'];
      const inks=['#f3b841','#bde1c8','#fa683b','#383537','#e0ebe6','#f57a76'];
      const stock=['#244a52','#192850','#382945','#f3a246','#285c75','#172c33'];
      const db=await new Promise((r,j)=>{const q=indexedDB.open('echo-archive-v2:device-local',1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});
      const tx=db.transaction('records','readwrite');
      for(let i=0;i<6;i++){
        const c=document.createElement('canvas');c.width=384;c.height=560;const g=c.getContext('2d');
        g.fillStyle=stock[i];g.fillRect(0,0,c.width,c.height);g.fillStyle=inks[i];g.strokeStyle=inks[i];
        g.fillRect(20,26,344,2);g.font='bold 12px sans-serif';g.fillText('LIVE     /     '+(i+1),20,46);
        g.save();g.beginPath();g.rect(0,60,384,350);g.clip();
        if(i%3===0){for(let k=0;k<27;k++){g.beginPath();g.ellipse(150+k*4,220,186-k*3,50+k*3,-.38,0,2*Math.PI);g.lineWidth=2;g.stroke()}}
        else if(i%3===1){for(let k=0;k<10;k++){g.globalAlpha=.2+k*.065;g.fillRect(25+k*31,128+75*Math.sin(k*.8),50,220);}}
        else {g.translate(200,240);g.rotate(-.32);for(let k=0;k<13;k++){g.lineWidth=4;g.strokeRect(-180+k*11,-150+k*9,360-k*22,300-k*18)}}
        g.restore();g.fillStyle=inks[i];g.font='bold 70px Georgia';g.fillText(namesEn[i],18,459);g.font='bold 19px sans-serif';g.fillText(names[i]+' 现场',21,501);g.fillRect(20,528,344,2);
        const id='art-'+i, instant='2026-05-13T00:00:00.000Z', title=names[i]+' · '+['春季巡演','现场音乐会','乐队专场'][i%3];
        tx.objectStore('records').put({schemaVersion:2,id,title,city:['南京','北京','上海'][i%3],venue:['剧场 A','音乐空间 B','展演厅 C'][i%3],date:'2026-05-'+(20-i),time:'19:30',status:'watched',recordState:'normal',category:'concert',artists:[names[i]],lineup:[],companions:[],tags:[],setlist:[],seat:'A区',price:380,media:[{id:'pic-'+i,recordId:id,kind:'poster',src:c.toDataURL(),width:c.width,height:c.height,source:'local',createdAt:instant,updatedAt:instant}],sourceChannel:'',favorite:false,colors:[stock[i],inks[i]],createdAt:instant,updatedAt:instant});
      }
      await new Promise((r,j)=>{tx.oncomplete=r;tx.onerror=()=>j(tx.error)});db.close();
    });
    await page.reload();const posters=page.locator('.v3-real-poster-card');
    await posters.first().waitFor();await page.waitForFunction(()=>[...document.querySelectorAll('.v3-real-poster-image img')].every(i=>i.complete&&i.naturalWidth>0));
    await page.evaluate(()=>document.fonts.ready);assert.equal(await posters.count(),6);
    assert.deepEqual(errors,[]);
    const layout=await page.evaluate(()=>{
      const box=q=>{const e=document.querySelector(q),r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)}};
      return {appearance:document.documentElement.dataset.appearance,overflow:document.documentElement.scrollWidth>innerWidth,header:box('.v3-global-toolbar'),toolbar:box('#v3-real-archive-controls'),poster:box('.v3-real-poster-card')};
    });assert.equal(layout.overflow,false);assert.equal(layout.appearance,theme);
    await page.screenshot({path:resolve(output,'archive-'+width+'-'+theme+'.png'),animations:'disabled'});
    if(width===390){
      const picker=page.getByLabel('窄屏每行海报数量');
      assert.equal(await picker.inputValue(),'2');
      await page.getByLabel('更多工具').click();
      const more=page.locator('.v3-real-more-menu');assert.equal(await more.getByRole('button',{name:'制作分享图'}).isVisible(),true);assert.equal(await more.getByRole('button',{name:'批量导入'}).isVisible(),true);
      await page.getByLabel('更多工具').click();
      assert.ok(layout.poster.w>=150,'Phone default should allow readable two-column captions');
      await picker.selectOption('3');
      await page.waitForFunction(()=>getComputedStyle(document.querySelector('.v3-real-poster-grid')).gridTemplateColumns.split(' ').length===3);
      await page.reload();await posters.first().waitFor();assert.equal(await picker.inputValue(),'3');await picker.selectOption('2');
    }
    const lib=page.locator('.v3-view-library'); if(await lib.isVisible())await lib.getByRole('button',{name:'票夹',exact:true}).click();else await page.getByLabel('更多档案视图').selectOption('票夹');
    const view=page.getByRole('group',{name:'票夹样式'});await view.waitFor();
    assert.equal(await view.getByRole('button',{name:'海报票夹'}).getAttribute('aria-pressed'),'true');
    await page.locator('.v3-wallet-layout-controls').waitFor();await page.screenshot({path:resolve(output,'wallet-'+width+'-'+theme+'.png'),animations:'disabled'});
    await page.getByRole('button',{name:'紧凑票夹',exact:true}).click();await page.locator('.v3-wallet-compact-row').first().waitFor();
    assert.equal(await view.getByRole('button',{name:'紧凑票夹'}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.getByLabel('票夹封面比例').count(),0,'Compact tickets have no cover settings');
    const compact=page.locator('.v3-wallet-compact-row').first(), rowBox=await compact.boundingBox(), priceBox=await compact.locator('.v3-wallet-row-price').boundingBox();
    assert.ok(priceBox.x+priceBox.width<=rowBox.x+rowBox.width+1,'Price stays inside its ticket row');
    await page.screenshot({path:resolve(output,'compact-'+width+'-'+theme+'.png'),animations:'disabled'});
    console.log(width,theme,JSON.stringify(layout));await context.close();
  }
}finally{await browser.close()}
