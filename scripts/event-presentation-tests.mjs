import assert from 'node:assert/strict';
import {displayConcertTitle} from '../src/core/application/eventTitle.ts';
import {eventRelativeTime} from '../src/ui/real/eventPresentation.ts';
import {symmetricWhiteBars,posterPreviewBounds,posterCoverGeometry,posterDisplayMode} from '../src/ui/real/posterFraming.ts';
assert.equal(displayConcertTitle('巡演-乌鲁木齐站','乌鲁木齐市'),'巡演');
assert.equal(displayConcertTitle('巡演-乌鲁木齐站Day2','乌鲁木齐'),'巡演-乌鲁木齐站Day2');
assert.equal(displayConcertTitle('巡演-武汉站','乌鲁木齐'),'巡演-武汉站');
assert.equal(displayConcertTitle('巡演—北京站','北京'),'巡演');
const t=new Date('2026-12-31T04:30:00Z');
const r=(time,status='planned',date='2026-12-31')=>eventRelativeTime({date,time,status,recordState:'normal'},t);
assert.equal(r('14:00'),'还有 2 小时');
assert.equal(r('13:00'),'1 小时内');
assert.equal(r('10:00','watched'),'2 小时前');
assert.equal(r('12:00','watched'),'刚刚');
assert.equal(r('14:00','watched'),'');
assert.equal(r('','watched'),'今天');
assert.equal(r('23:00','planned','2026-12-30'),'1 天前');
assert.equal(r('23:00','planned','2027-01-01'),'还有 1 天');
assert.equal(r('23:00','planned','2026-02-31'),'');
assert.equal(eventRelativeTime({date:'2027-01-01',time:'02:00',status:'planned'},new Date('2026-12-31T16:30:00Z')),'还有 2 小时');
const size=64,p=new Uint8Array(size*size*4);
for(let y=0;y<size;y++)for(let x=0;x<size;x++){const i=(y*size+x)*4;p.fill(y<8||y>=56?255:50,i,i+3);p[i+3]=255;}
assert(symmetricWhiteBars(p,size)>0);
p.fill(255);assert.equal(symmetricWhiteBars(p,size),0);
const framed=(axis,white,first=8,last=8)=>{const out=new Uint8Array(size*size*4);for(let y=0;y<size;y++)for(let x=0;x<size;x++){const k=axis==="x"?x:y;const bar=k<first||k>=size-last;const i=(y*size+x)*4;const v=bar?(white?255:0):((x+y)%2?110:190);out.fill(v,i,i+3);out[i+3]=255;}return out;};
const black=framed("x",false),before=black.slice();
const found=posterPreviewBounds(black,size);
assert.equal(found.left,.125);assert.equal(found.right,.875);
assert.deepEqual(before,black,"sample remains unchanged");
assert.equal(posterPreviewBounds(framed("y",true),size).top,.125);
assert.equal(posterPreviewBounds(framed("x",false,8,0),size).left,0);
assert.equal(posterPreviewBounds(framed("x",false,10,2),size).left,0);
const dark=new Uint8Array(size*size*4);for(let i=0;i<dark.length;i+=4){dark.fill((i/4)%2?7:18,i,i+3);dark[i+3]=255;}
assert.deepEqual(posterPreviewBounds(dark,size),{left:0,top:0,right:1,bottom:1});
for(const ratio of [.1,4,.67]){assert.equal(posterDisplayMode(ratio,.67),"cover");const g=posterCoverGeometry(ratio,.67,found);assert.ok(Math.abs(g.width*.67/g.height-ratio)<1e-8);assert.ok(g.left+found.left*g.width<=1e-8);assert.ok(g.left+found.right*g.width>=1-1e-8);assert.ok(g.top+found.top*g.height<=1e-8);assert.ok(g.top+found.bottom*g.height>=1-1e-8);}
console.log('event title/time, white/black strips, asymmetric/dark rejection, extreme cover and sample invariance passed');
