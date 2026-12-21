import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {resolve,extname,sep} from 'node:path';
import {chromium} from 'playwright';

// Exercise the compiled application against a disposable, offline origin.
// No development server, real accounts, or external network are needed.
const origin='http://localhost';
const root=resolve('dist');
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2'};
const browser=await chromium.launch({headless:true,...(process.env.V3_BROWSER_EXECUTABLE?{executablePath:process.env.V3_BROWSER_EXECUTABLE}:{})});
try{
  for(const width of [360,390,768,1280,1440,1920,2048]){
    const context=await browser.newContext({viewport:{width,height:900},serviceWorkers:'block'});
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      const path=url.pathname.replace(/^\/live-memory\/?/,'').replace(/^\//,'');
      const file=resolve(root,path||'index.html');
      if(file!==root&&!file.startsWith(root+sep))return route.abort();
      try{await route.fulfill({body:await readFile(file),contentType:mime[extname(file)]||'application/octet-stream'});}catch{await route.fulfill({status:404,body:''});}
    });
    await context.addInitScript(()=>{
      localStorage.setItem('live-memory-device-only-v1','1');
      if(!localStorage.getItem('live-memory-v3-archive-view'))localStorage.setItem('live-memory-v3-archive-view','回忆');
    });
    const page=await context.newPage();
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+'/live-memory/?v3-real-workspace=1');
    try{await page.locator('[data-ui-system="v3"]').waitFor({timeout:12000});}catch(error){console.error('Application boot',errors,await page.locator('body').innerText());throw error;}
    await page.evaluate(async()=>{
      const canvas=document.createElement('canvas');canvas.width=240;canvas.height=360;const ctx=canvas.getContext('2d');ctx.fillStyle='#5548b3';ctx.fillRect(0,0,240,360);
      const src=canvas.toDataURL(),date='2026-09-27T00:00:00.000Z';
      const legacy='https://img.alicdn.com/offline-poster-proof.png';
      const cachedPath='device-test/immutable-full-poster.png';
      function hash(value){
        let n=2166136261;
        for(let i=0;i<value.length;i++){n^=value.charCodeAt(i);n=Math.imul(n,16777619);}
        return (n>>>0).toString(36);
      }
      const bytes=await (await fetch(src)).blob();
      const imageCache=await caches.open('live-memory-media-v3-'+hash('device-local'));
      for(const key of ['url:'+legacy,'storage:'+cachedPath]){
        await imageCache.put('/live-memory/__media-cache__/'+hash(key),new Response(bytes,{headers:{'Content-Type':'image/png'}}));
      }
      const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('echo-archive-v2:device-local',1);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
      await new Promise((resolve,reject)=>{const tx=db.transaction('records','readwrite');for(let i=0;i<6;i++){const id=`display-${i}`;tx.objectStore('records').put({schemaVersion:2,id,title:i===0?'一个相对较长的演唱会测试标题':'演出 '+i,city:'北京',venue:'测试场馆',date:'2026-09-27',time:'19:30',status:'watched',recordState:'normal',category:'concert',artists:['测试艺人'],lineup:[],companions:[],tags:[],setlist:[],seat:'A区',price:380,media:[{id:'poster-'+i,recordId:id,kind:'poster',src:i===0?legacy:i===1?'':src,...(i===1?{storagePath:cachedPath}:{}),width:240,height:360,source:i===0?'damai':i===1?'supabase':'local',createdAt:date,updatedAt:date}],sourceChannel:'',favorite:false,colors:['#6554AE','#94A3B8'],createdAt:date,updatedAt:date});}tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error)});db.close();
    });
    if(width===390||width===2048)await page.evaluate(async()=>{
      const db=await new Promise((resolve,reject)=>{const req=indexedDB.open('echo-archive-v2:device-local',1);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)});
      await new Promise((resolve,reject)=>{
        const tx=db.transaction('records','readwrite'),store=tx.objectStore('records');
        const tweaks=[{date:'2026-09-20',city:' 上海 ',title:'【上海】多艺人演唱会—上海站',artists:['Alpha','Zeta'],category:'festival'},
          {date:'2026-09-25',city:'北京',artists:['ＢＥＴＡ'],category:'concert'},
          {date:'2026-09-17',city:'广州',artists:['测试艺人'],lineup:[{name:' beta ',role:'artist'}]},
          {date:'2026-02-30',city:'成都',artists:[]}, {date:'2026-09-21'}, {date:'2026-09-27'}];
        tweaks.forEach((patch,i)=>{const req=store.get('display-'+i);req.onsuccess=()=>store.put({...req.result,...patch})});
        tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
      });db.close();
    });
    await page.reload();await page.locator('.v3-real-poster-card').first().waitFor();
    assert.equal(await page.evaluate(()=>localStorage.getItem('live-memory-v3-archive-view')),'海报');
    assert.equal(await page.locator('.v3-view-library button, select option').filter({hasText:/^回忆$/}).count(),0);
    if(width===2048){
      await page.getByRole('button',{name:'票价',exact:true}).click();
      const row=page.getByRole('region',{name:'票价视图'}).locator('[data-v3-record-id="display-0"]');
      assert.equal(await row.locator('strong').innerText(),'多艺人演唱会 · 上海');
      await page.getByRole('button',{name:'海报',exact:true}).click();
      assert.match(await page.locator('.v3-real-poster-card[data-record-id="display-0"]').innerText(),/【上海】多艺人演唱会—上海站/);
    }
    if(width===390||width===1440){
      for(const id of ['display-0','display-1']){
        const card=page.locator('.v3-real-poster-card[data-record-id="'+id+'"]');
        await card.locator('button.v3-real-poster-open').click();
        await page.getByRole('button',{name:'放大主海报',exact:true}).click();
        const zoom=page.getByRole('dialog',{name:'放大查看图片'});
        await page.waitForFunction(()=>document.querySelector('.image-zoom-v2 img')?.naturalWidth===240);
        assert.match(await zoom.locator('img').getAttribute('src'),/^blob:/);
        assert.match(await zoom.getByRole('link',{name:'下载',exact:true}).getAttribute('href'),/^blob:/);
        await zoom.getByRole('button',{name:'关闭',exact:true}).click();
        await page.getByRole('button',{name:'关闭档案详情',exact:true}).click();
      }
      console.log(width+'px: cached complete external and private posters open and download without network.');
    }
    const controls=page.locator("#v3-real-archive-controls");
    if(width===390||width===2048){
      const filter=controls.getByRole('button',{name:'筛选演出'});
      const order=()=>page.locator('.v3-real-poster-card[data-record-id]').evaluateAll(cards=>cards.map(card=>card.dataset.recordId));
      await filter.click();
      const panel=controls.getByRole('region',{name:'档案筛选和排序'});
      const panelBox=await panel.boundingBox();
      assert.ok(panelBox.x>=0&&panelBox.x+panelBox.width<=width+1,JSON.stringify({width,panelBox}));
      assert.ok(panelBox.width<=860&&panelBox.height<=(width===390?300:175),JSON.stringify({width,panelBox}));
      assert.equal(await panel.getByLabel('按年份筛选').isVisible(),false);
      if(process.env.V3_TOOLBAR_PROOF_DIR)await page.screenshot({path:resolve(process.env.V3_TOOLBAR_PROOF_DIR,'filter-open-'+width+'.png')});
      const more=panel.locator('.v3-archive-extra-filters summary');
      await more.press('Enter');
      await panel.getByLabel('按年份筛选').selectOption('2026');
      assert.equal(await more.innerText(),'更多条件 · 1');
      await more.press('Enter');
      assert.equal(await panel.getByLabel('按年份筛选').isVisible(),false);
      assert.ok(await controls.getByRole('button',{name:'清除 2026年',exact:true}).isVisible());
      await controls.getByRole('button',{name:'清除 2026年',exact:true}).click();
      await controls.getByRole('button',{name:'清除 2026年',exact:true}).waitFor({state:'detached'});
      if(!await panel.isVisible())await controls.getByRole('button',{name:'筛选演出'}).click();
      await panel.getByLabel('排序方向').selectOption('asc');
      assert.deepEqual((await order()).slice(0,2),['display-2','display-0']);
      assert.equal((await order()).at(-1),'display-3','Undated records remain last in ascending sort');
      await panel.getByLabel('排序方向').selectOption('desc');
      assert.equal((await order())[0],'display-5');
      assert.equal((await order()).at(-1),'display-3','Undated records remain last in descending sort');
      await panel.getByLabel('档案排序').selectOption('city');
      const cityOrder=await order();
      await panel.getByLabel('排序方向').selectOption('desc');
      assert.notDeepEqual(await order(),cityOrder);
      await panel.getByLabel('档案排序').selectOption('artist');
      const artistOrder=await order();
      assert.ok(artistOrder.indexOf('display-0')<artistOrder.indexOf('display-1'),'Multi-artist cards use the first normalized alphabetical credit');
      assert.equal(artistOrder.at(-1),'display-3','Missing artist sorts after known credits');
      await panel.getByLabel('档案排序').selectOption('category');
      const categoryOrder=await order();
      await panel.getByLabel('排序方向').selectOption('desc');
      assert.notDeepEqual(await order(),categoryOrder);
      const artist=panel.getByLabel('按艺人筛选');
      assert.equal(await artist.locator('option[value=beta]').count(),1);
      await artist.selectOption('beta');
      assert.deepEqual(new Set(await order()),new Set(['display-1','display-2']));
      await panel.getByLabel('按城市筛选').selectOption('北京');
      assert.deepEqual(await order(),['display-1']);
      await panel.getByLabel('按城市筛选').press('Escape');
      assert.equal(await panel.count(),0);
      assert.ok(await filter.evaluate(el=>document.activeElement===el));
      await controls.getByRole('button',{name:'清除 北京',exact:true}).click();
      await filter.click();
      await panel.getByRole('button',{name:'重置'}).click();
      await panel.getByRole('button',{name:'完成'}).click();
      assert.equal((await order()).length,6);
      console.log(width+'px: shared city/artist/type/date order, two-person aliases, undated fallback, active chips and keyboard close verified.');
    }
    const searchEntry=controls.getByRole("button",{name:"搜索演出",exact:true});
    const count=controls.locator(".v3-real-results");
    assert.equal(await count.innerText(),"全部演出 6 场");
    const [entryBox,countBox]=await Promise.all([searchEntry.boundingBox(),count.boundingBox()]);
    assert.ok(entryBox.width<=90,JSON.stringify(entryBox));
    assert.ok(Math.abs(entryBox.y+entryBox.height/2-countBox.y-countBox.height/2)<3,
      'Search and count must share one toolbar row at '+width+'px: '+JSON.stringify({entryBox,countBox}));
    assert.ok(countBox.x+countBox.width<=width,'Toolbar count must fit '+width+'px');
    await searchEntry.click();
    const query=controls.getByRole('searchbox',{name:'搜索真实档案'});
    assert.equal(await query.evaluate(el=>el===document.activeElement),true);
    await query.fill('演出 5');
    await page.waitForFunction(()=>document.querySelector('.v3-real-results')?.textContent?.includes('1 / 6'));
    await query.press('Escape');
    assert.equal(await query.count(),0);
    assert.equal(await controls.getByRole('button',{name:/当前关键词/}).evaluate(el=>el===document.activeElement),true);
    await controls.getByRole('button',{name:/当前关键词/}).click();
    await controls.getByRole('button',{name:'清除搜索'}).click();
    await query.press('Enter');
    assert.equal(await count.innerText(),"全部演出 6 场");
    await controls.getByRole('button',{name:'筛选演出'}).click();
    await controls.getByLabel('按观演状态筛选').selectOption('planned');
    assert.match(await count.innerText(),/0.*6/);
    await controls.getByRole('button',{name:'重置',exact:true}).click();
    await controls.getByRole('button',{name:'完成',exact:true}).click();
    if(process.env.V3_TOOLBAR_PROOF_DIR)await page.screenshot({path:resolve(process.env.V3_TOOLBAR_PROOF_DIR,'archive-'+width+'.png')});
    await page.locator('.v3-display-options summary').click();
    await page.getByLabel('内嵌海报',{exact:true}).check();
    await page.getByLabel('海报配色',{exact:true}).uncheck();
    await page.getByLabel('票价',{exact:true}).uncheck();
    await page.getByLabel('座位号',{exact:true}).uncheck();
    await page.getByLabel('演出名称',{exact:true}).uncheck();
    assert.equal(await page.locator('.v3-real-poster-meta strong').count(),0);
    assert.equal(await page.locator('.v3-real-poster-grid').getAttribute('data-display-inset'),'true');
    assert.equal(await page.locator('.v3-poster-ticket-line').count(),0);
    const boxes=await page.locator('.v3-real-poster-card').evaluateAll(cards=>cards.map(c=>({top:c.offsetTop,height:c.offsetHeight})));
    for(const box of boxes)assert.ok(boxes.filter(b=>Math.abs(b.top-box.top)<2).every(b=>Math.abs(b.height-box.height)<2));
    await page.reload();await page.locator('.v3-real-poster-card').first().waitFor();
    assert.equal(await page.locator('.v3-real-poster-grid').getAttribute('data-display-inset'),'true');
    await page.getByRole('button',{name:'列表',exact:true}).filter({visible:true}).first().click();
    const options=page.locator('.v3-display-options');
    if(!await options.evaluate(el=>el.open))await options.locator('summary').click();
    await options.getByLabel('列数').selectOption('2');
    await options.getByLabel('海报配色',{exact:true}).check();
    await options.getByLabel('票价',{exact:true}).check();
    await options.getByLabel('座位号',{exact:true}).check();
    assert.ok(await page.locator('.v3-real-index-heading strong').count());
    const list=page.locator('.v3-real-index-list');
    assert.equal(await list.getAttribute('data-list-columns'),'2');
    const geometry=await list.locator('.v3-real-index-row').evaluateAll(rows=>rows.map(row=>{const r=row.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,overflow:row.scrollWidth-row.clientWidth,children:[...row.children].filter(c=>getComputedStyle(c).display!=='none').map(c=>{const b=c.getBoundingClientRect();return b.left>=r.left-1&&b.right<=r.right+1})}}));
    assert.equal(geometry.length,6);
    assert.ok(Math.abs(geometry[0].y-geometry[1].y)<2&&geometry[1].x>geometry[0].x);
    assert.ok(geometry.every(r=>r.overflow<=1&&r.children.every(Boolean)),JSON.stringify(geometry));
    await page.getByRole('button',{name:'海报',exact:true}).filter({visible:true}).first().click();
    assert.equal(await page.locator('.v3-real-poster-grid').getAttribute('data-display-tint'),'false');
    assert.equal(await page.locator('.v3-poster-ticket-line').count(),0);
    if(await page.locator('.v3-view-library').isVisible())await page.locator('.v3-view-library').getByRole('button',{name:'画报',exact:true}).click();else await page.getByLabel('更多档案视图').selectOption('画报');
    await page.locator('.v3-collection-showcase-image').first().waitFor();
    assert.equal(await page.locator('.v3-collection-showcase-caption').count(),0);
    assert.equal(await page.locator('.v3-collection-showcase-image[aria-label]').count(),6);
    if(await page.locator('.v3-view-library').isVisible())await page.locator('.v3-view-library').getByRole('button',{name:'票夹',exact:true}).click();else await page.getByLabel('更多档案视图').selectOption('票夹');
    const walletBar=controls.locator('.v3-archive-display-bar');
    assert.equal(await walletBar.isVisible(),false,'Wallet must not create a row for count alone');
    assert.equal(await count.innerText(),"全部演出 6 场");
    const tools=controls.locator('.v3-wallet-layout-controls');
    const searchBox=await controls.locator('.archive-search-toggle').boundingBox(), toolsBox=await tools.boundingBox();
    assert.ok(Math.abs((searchBox.y+searchBox.height/2)-(toolsBox.y+toolsBox.height/2))<5,'Wallet controls share the search row');
    assert.equal(await page.getByLabel('票夹封面比例').isVisible(),false);
    const menu=page.getByLabel('显示选项');
    await menu.click();
    const panel=await controls.locator('.v3-collection-display-panel').boundingBox();
    assert.ok(panel.x>=0&&panel.x+panel.width<=width+1,'Display options fit the viewport: '+JSON.stringify({width,panel,searchBox,toolsBox}));
    await page.getByLabel('票夹封面比例').selectOption('3/4');
    await page.keyboard.press('Escape');
    const captureCards=()=>page.locator('.v3-collection-wallet-grid').evaluate(grid=>{
      const image=grid.querySelector('.v3-wallet-pass-art'),card=grid.firstElementChild,style=getComputedStyle(card);
      return [getComputedStyle(grid).gridTemplateColumns,card.clientWidth,image.clientHeight,style.backgroundColor,style.backgroundImage];
    });
    const beforePosterCapture=await captureCards();
    await menu.click();await page.getByLabel('纯净截图展示').click();
    assert.deepEqual(await captureCards(),beforePosterCapture,'Poster capture keeps identical columns, colour and image proportions');
    await page.keyboard.press('Escape');
    if(process.env.V3_TOOLBAR_PROOF_DIR)await page.screenshot({path:resolve(process.env.V3_TOOLBAR_PROOF_DIR,'wallet-'+width+'.png')});
    await page.getByRole('button',{name:'紧凑票夹',exact:true}).click();
    assert.equal(await page.locator('.v3-wallet-compact-row').count(),6);
    const row=page.locator('.v3-wallet-compact-row').first();
    const captureGeometry=()=>row.evaluate(el=>{const s=getComputedStyle(el);return [el.offsetWidth,el.offsetHeight,s.color,s.backgroundColor]});
    const beforeCapture=await captureGeometry();
    await menu.click();
    await page.getByLabel('纯净截图展示').click();
    assert.equal(await controls.isVisible(),false);
    assert.deepEqual(await captureGeometry(),beforeCapture,'Capture preserves the card dimensions and colours');
    assert.equal(await page.locator('.v3-wallet-compact-row').count(),6);
    await page.getByLabel('退出纯净展示').click();
    await page.getByRole('button',{name:'海报票夹',exact:true}).click();
    assert.equal(await page.locator('.v3-collection-wallet').count(),6);
    if(await page.locator('.v3-view-library').isVisible())await page.locator('.v3-view-library').getByRole('button',{name:'票根',exact:true}).click();else await page.getByLabel('更多档案视图').selectOption('票根');
    assert.equal(await page.locator('.v3-collection-stub').count(),6);
    assert.deepEqual(errors,[]);
    console.log(`${width}px: optional styles, row alignment, persisted display preferences and unchanged ticket stubs verified.`);
    await context.close();
  }
}finally{await browser.close()}
