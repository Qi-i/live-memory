import assert from 'node:assert/strict';
import {reconcileOrder,swapOrder,applyPosterPreferences} from '../src/lib/posterPreferences.mjs';
import {solveTiling} from '../src/lib/ratioTiling.mjs';
assert.deepEqual(reconcileOrder(['a','b','c'],['c','gone','c']),['c','a','b']);
assert.deepEqual(swapOrder(['a','b','c'],'a','c'),['c','b','a']);
assert.deepEqual(swapOrder(['a','b'],'x','a'),['a','b']);
const items=[{id:'a',ratio:.4},{id:'b',ratio:1.7},{id:'c',ratio:.66,weight:2}];
assert.deepEqual(applyPosterPreferences(items,['c','b','a'],{a:99,b:NaN,c:.1}),[{id:'c',ratio:.66,weight:.25},{id:'b',ratio:1.7},{id:'a',ratio:.4,weight:8}]);
assert.equal(items[0].weight,undefined);
for(let n=2;n<=30;n++){const source=Array.from({length:n},(_,i)=>({id:String(i),ratio:.3+i%5*.4}));const order=swapOrder(source.map(x=>x.id),'0',String(n-1));const weighted=applyPosterPreferences(source,order,{'0':4});const result=solveTiling(weighted,{width:1200,targetAspect:1.4,gap:0,iterations:100});assert.deepEqual(result.rects.map(x=>x.id),order);assert.ok(Math.abs(result.fill-1)<1e-7);for(const rect of result.rects)assert.ok(Math.abs(rect.width/rect.height-source.find(x=>x.id===rect.id).ratio)<1e-7)}
console.log('poster edit: selection-safe ordering, weights, 29 geometry replays passed');
