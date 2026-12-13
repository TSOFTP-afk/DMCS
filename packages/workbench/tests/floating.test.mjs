import {test} from 'node:test'
import assert from 'node:assert/strict'
import {visibleArea,fitPanel} from '../ui/floating-position.js'
import {createSession} from '../ui/state.js'

test('floating panel opens at the right, stays inside and restores the desired location',()=>{
  const box=visibleArea({left:0,top:0,right:1200,bottom:800})
  assert.deepEqual(fitPanel(null,box,300,340),{x:876,y:230})
  assert.deepEqual(fitPanel({x:-20,y:-700},box,300,340),{x:10,y:10})
  assert.deepEqual(fitPanel({x:1900,y:1200},box,300,340),{x:890,y:450})
  const preferred={x:586,y:304}
  const small=visibleArea({left:0,top:0,right:306,bottom:183})
  assert.deepEqual(fitPanel(preferred,small,300,340),{x:9,y:9})
  assert.deepEqual(fitPanel(preferred,box,300,340),preferred)
})

test('zoom and software keyboard constrain the panel and keep the header visible',()=>{
  const box=visibleArea({left:0,top:0,right:900,bottom:800},
    {offsetLeft:120,offsetTop:180,width:470,height:260})
  assert.deepEqual(box,{left:130,top:190,width:450,height:240})
  assert.deepEqual(fitPanel({x:900,y:800},box,300,240),{x:280,y:190})
  const moved=visibleArea({left:24,top:80,right:620,bottom:690},
    {offsetLeft:0,offsetTop:0,width:670,height:555})
  assert.deepEqual(moved,{left:10,top:10,width:576,height:455})
})

test('position and presentation belong to one conversation, not the selected instance',t=>{
  const a=createSession(), b=createSession()
  t.after(()=>{a.dispose();b.dispose()})
  a.set({floatPosition:{x:270,y:130},open:false})
  a.set({open:true,floating:false,expanded:true,selection:'second'})
  assert.deepEqual(a.getSnapshot().floatPosition,{x:270,y:130})
  assert.equal(b.getSnapshot().floating,true)
  assert.equal(b.getSnapshot().open,true)
  assert.equal(b.getSnapshot().expanded,false)
  assert.equal(b.getSnapshot().floatPosition,null)
})
