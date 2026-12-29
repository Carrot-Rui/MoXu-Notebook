import {test} from 'node:test';
import assert from 'node:assert/strict';
import {menuPosition} from '../dist/editor-menu.js';

const viewport={left:0,top:0,width:900,height:600};

test('More aligns to the actual ellipsis and flips above a bottom dock',()=>{
 assert.deepEqual(menuPosition({right:848,top:18,bottom:54},272,242,viewport),{left:576,top:61,up:false});
 assert.deepEqual(menuPosition({right:642,top:532,bottom:568},272,242,viewport),{left:370,top:283,up:true});
});

test('zoomed viewport offsets keep a narrow menu between visible margins',()=>{
 const zoomed={left:112,top:67,width:248,height:320};
 assert.deepEqual(menuPosition({right:159,top:91,bottom:127},232,240,zoomed),{left:120,top:134,up:false});
 assert.deepEqual(menuPosition({right:401,top:325,bottom:361},232,242,zoomed),{left:120,top:76,up:true});
});
