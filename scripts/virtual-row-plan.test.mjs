import assert from 'node:assert/strict';
import {partitionVirtualRows} from '../src/ui/virtual-row-plan.mjs';
for(const count of [0,1,12,13,40,500,10000]){const rows=Array.from({length:count},(_,i)=>({id:'row-'+i}));const blocks=partitionVirtualRows(rows,12);assert.deepEqual(blocks.flatMap(b=>b.items),rows);assert.equal(new Set(blocks.map(b=>b.key)).size,blocks.length);assert.ok(blocks.every(b=>b.items.length<=12));assert.ok(blocks.every((b,i)=>b.start===i*12));}
console.log('virtual rows: 0 to 10000 rows, stable IDs and exact order passed');
