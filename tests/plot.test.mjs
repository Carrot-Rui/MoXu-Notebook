import {test} from 'node:test';
import assert from 'node:assert/strict';
import {plot} from '../dist/draw.js';
import {functionSettings} from '../dist/advanced.js';
test('the graph editor rejects separated numbers and consecutive decimal points',()=>{
 for(const s of ['1.2.3','1.2.3x','2 3','2\t3','1..2','10 .2','1. 3','.2.4','2+5 5','sin(2 3)']){
  assert.throws(()=>functionSettings(s,'-5 5 -5 5',plot),undefined,s);
 }
});
test('implicit multiplication, decimal fractions and functions are preserved',()=>{
 for(const [s,v] of [['2x',4],['2 (x+1)',6],['(x+1)(x-1)',3],['.5x',1],['2.0 x²',8],['-x^2',-4],['2sin(π/2)',2],['1 + 2',3]]){
  assert.ok(Math.abs(plot(s)(2)-v)<1e-9,s);
 }
});
