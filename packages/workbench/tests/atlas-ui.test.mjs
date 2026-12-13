import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { drawKnowledge } from '../ui/atlas-reading.js'
import { driftKnowledge, tensionNeighborhood, grabLine, tugLine, pulledControl,
  springStep, rebound } from '../ui/atlas-motion.js'
import { knowledgeData, findKnowledge, placeOverview, traceRelation, exampleWalks, framePoints } from '../ui/atlas-data.js'

const node = (id, title = id) => ({
  id, title, kind:'mechanism', aliases:[], entityRefs:[], sourceRefs:[],
  summary:'机制摘要', content:'读取的正文', revision:1,
})
const edge = (id, source, target, relation = 'REFERENCES') =>
  ({id, source, target, relation, condition:'真实条件', sourceRefs:['source.test'],revision:1})
function fixture(nodes,edges=[],version='1.20.1') {
  return {
    releaseId:'test-active', scope:{edition:'java',version,mod_environment:'vanilla'},
    versions:['1.20.1','1.16.5'], status:nodes.length?'ok':'empty', partial:false,
    nodes, edges, totalNodes:nodes.length, totalEdges:edges.length,
  }
}

test('version scope is strict even when a node ID is reused; empty never substitutes a sample', () => {
  const a=fixture([node('same','新标题')])
  const b=fixture([node('same','旧标题')],[],'1.16.5')
  assert.equal(knowledgeData(a,'1.20.1').nodes.get('same').label,'新标题')
  assert.equal(knowledgeData(b,'1.16.5').nodes.get('same').label,'旧标题')
  assert.throws(()=>knowledgeData(b,'1.20.1'))
  assert.throws(()=>knowledgeData(null,'1.20.1'))
  assert.throws(()=>knowledgeData({...a, releaseId:''},'1.20.1'))
  assert.equal(knowledgeData(fixture([]),'1.20.1').nodes.size,0)
})

test('preserves isolated nodes, direction, conditions and multiple explicit links', () => {
  const edges=[edge('forward','a','b'), edge('back','b','a'), edge('other','a','b','AFFECTS')]
  const data=knowledgeData(fixture([node('a'),node('b'),node('island')],edges),'1.20.1')
  assert.equal(data.nodes.size,3)
  assert.equal(data.partial,false)
  assert.deepEqual(data.edges,edges.map(e=>[e.source,e.target,e.relation,e.condition,e]))
  assert.equal(findKnowledge(data,'node:island')[0].id,'island')
})

test('partial data is explicit, dangling edges are never drawn and duplicate nodes fail closed', () => {
  const graph=fixture([node('a')],[edge('dangling','a','missing')])
  const data=knowledgeData(graph,'1.20.1')
  assert.equal(data.edges.length,0)
  assert.equal(data.partial,true)
  assert.equal(data.omitted,1)
  assert.throws(()=>knowledgeData(fixture([node('a'),node('a')]),'1.20.1'))
  assert.equal(knowledgeData({...fixture([node('b')]),status:'partial'},'1.20.1').partial,true)
})

test('lookup and overview include the last record with no adjacency, sample or result limit', () => {
  const rows=Array.from({length:802},(_,i)=>node('mechanism.'+(i%2?'world':'item')+'.'+i))
  const last=rows.at(-1)
  Object.assign(last,{aliases:['末项别名'],entityRefs:['java:item:minecraft:coal'],sourceRefs:['source.terminal'],content:'特有正文'})
  const data=knowledgeData(fixture(rows),'1.20.1')
  for (const text of ['node:'+last.id, '末项别名', '特有正文','minecraft:coal','source.terminal']) {
    assert.equal(findKnowledge(data,text)[0].id,last.id)
  }
  assert.equal(findKnowledge(data,'').length,802)
  assert.equal(findKnowledge(data,'','world').length,401)
  const degree=new Map(rows.map(n=>[n.id,0]))
  for(const [w,h] of [[360,286],[910,600]]) {
    const points=placeOverview(data,w,h,degree)
    assert.equal(new Set(points.map(p=>p.id)).size,802)
    assert.ok(points.every(p=>Math.abs(p.x)<=w/2 && Math.abs(p.y)<=h/2))
  }
  assert.deepEqual(data.edges,[])
})

test('generated workbench invokes the live atlas API without the design knowledge snapshot',async()=>{
  const client=await readFile(new URL('../client.js',import.meta.url),'utf8')
  assert.match(client,/get_knowledge_atlas/)
  assert.doesNotMatch(client,/graph-sources\/knowledge-snapshot|Java 原版 1\.20\.1 离线样本|Vanilla Java 1\.20\.1 sample/)
})

test('global position is continuous and independent of domain, labels and incoming row order', () => {
  const ids=Array.from({length:240},(_,i)=>'mechanism.'+(i%2?'world':'item')+'.'+i)
  const edges=ids.slice(1,181).map((id,i)=>edge('r'+i,id,ids[i]))
  const data=knowledgeData(fixture(ids.map(id=>node(id)),edges),'1.20.1')
  const degree=new Map(ids.map(id=>[id,0]))
  for(const [a,b] of data.edges){degree.set(a,degree.get(a)+1);degree.set(b,degree.get(b)+1)}
  const points=placeOverview(data,1240,650,degree)
  const changed={...data,nodes:new Map([...data.nodes].reverse().map(([id,row])=>[id,{...row,topic:'mob',label:'not used'}]))}
  assert.deepEqual(placeOverview(changed,1240,650,degree),points)
  for(const sign of [-1,1]){
    const half=points.filter(p=>p.x*sign>0)
    assert.ok(half.some(p=>p.id.includes('.world.')) && half.some(p=>p.id.includes('.item.')))
  }
  const middle=points.filter(p=>Math.abs(p.x)<80 && Math.abs(p.y)<80)
  assert.ok(middle.length>4,'the middle must be occupied rather than a void between domain islands')
  const byId=new Map(points.map(p=>[p.id,p]))
  const length=([a,b])=>Math.hypot(byId.get(a).x-byId.get(b).x,byId.get(a).y-byId.get(b).y)
  const mean=rows=>rows.reduce((s,e)=>s+length(e),0)/rows.length
  assert.ok(mean(data.edges)<mean(ids.slice(0,180).map((id,i)=>[id,ids[(i+111)%ids.length]])))
  assert.deepEqual(data.edges.map(e=>[e[0],e[1]]),edges.map(e=>[e.source,e.target]))
})

test('full knowledge view opens by default and clicking does not force a smaller neighborhood',async()=>{
  const atlas=await readFile(new URL('../ui/atlas.jsx',import.meta.url),'utf8')
  assert.match(atlas,/depth = !isMod \|\| !data\.edges\.length \? 'all' : '1'/)
  assert.match(atlas,/update\(!isMod && depth==='all'\)/)
  assert.doesNotMatch(atlas,/data\.nodes\.get\(a\)\.topic!==data\.nodes\.get\(b\)\.topic/)
})

test('routing uses only explicit links and preserves reverse arrows, conditions and evidence', () => {
  const ids=['mechanism.world.time','mechanism.redstone.tick','mechanism.redstone.signal','isolated']
  const [a,b,c,d]=ids
  const db=[edge('incoming',b,a,'REQUIRES'),edge('outgoing',b,c,'AFFECTS')]
  const data=knowledgeData(fixture(ids.map(id=>node(id)),db),'1.20.1')
  const route=traceRelation(data.edges,a,c)
  assert.deepEqual(route.ids,[a,b,c])
  assert.strictEqual(route.edges[0],data.edges[0])
  assert.strictEqual(route.edges[1][4],db[1])
  assert.deepEqual(route.edges[0].slice(0,4),[b,a,'REQUIRES','真实条件'])
  assert.equal(traceRelation(data.edges,a,d),null)
  assert.equal(traceRelation(data.edges.filter(e=>e[2]==='AFFECTS'),a,c),null)
  assert.deepEqual(traceRelation(data.edges,c,c),{ids:[c],edges:[]})
  assert.deepEqual(traceRelation([...data.edges,[a,c,'REFERENCES']],a,c).ids,[a,c])
  assert.ok(exampleWalks(data,data.edges).some(walk=>walk.ids[0]===a && walk.ids[2]===c))
  assert.deepEqual(exampleWalks(data,[]),[])
})

test('fitting paths changes the camera, not the shared coordinates, on wide and narrow canvases', () => {
  const points=[{id:'a',x:-130,y:-55},{id:'b',x:41,y:69},{id:'c',x:75,y:32},{id:'d',x:650,y:900}]
  const saved=structuredClone(points)
  for(const [width,height] of [[390,340],[890,590]]){
    const pose=framePoints(points,['a','b','c'],width,height)
    assert.ok(pose.scale>1)
    for(const p of points.slice(0,3)){
      assert.ok(Math.abs(p.x*pose.scale+pose.x)<=width*.37)
      assert.ok(Math.abs(p.y*pose.scale+pose.y)<=height*.35)
    }
    assert.deepEqual(pose,framePoints(points,['c','b','a'],width,height))
    assert.deepEqual(framePoints(points,[],width,height),{scale:1,x:0,y:0})
  }
  assert.deepEqual(points,saved)
})

test('the reading layer highlights only the route, not nearby unrelated records or links', () => {
  const ids=['a','b','c','d','e']
  const db=[edge('one','b','a'),edge('two','b','c'),edge('other','d','e')]
  const data=knowledgeData(fixture(ids.map(id=>node(id)),db),'1.20.1')
  const points=ids.map((id,i)=>({id,x:(i%3-1)*120,y:i===1?60:-60+i*14}))
  const path=traceRelation(data.edges,'a','c')
  const hits=[],handles=[],labels=[]
  const noop=()=>{}
  const ctx=new Proxy({
    measureText:value=>({width:6*value.length}),
    createRadialGradient:()=>({addColorStop:noop}),fillText:value=>labels.push(value),
  },{get:(obj,key)=>obj[key]??noop})
  drawKnowledge(ctx,{data,view:{ids,edges:data.edges},points,focus:'a',pinned:true,
    depth:'all',trace:{start:'a',end:'c',path},width:620,height:400,scale:1,
    panX:0,panY:0,hits,handles,linkName:()=> '关联'})
  assert.deepEqual(handles.map(x=>x.edge[4].id),['one','two'])
  assert.deepEqual(hits.filter(p=>p.box).map(p=>p.id).sort(),path.ids)
  assert.ok(labels.includes('1 · a') && labels.includes('2 · b') && labels.includes('3 · c'))
  assert.ok(labels.includes('关联'))
})

test('idle motion is per-point, bounded in pixels, decoupled from the saved layout and quieter while reading', () => {
  const points=Array.from({length:802},(_,i)=>({x:i,y:-i,wave:i%61/10,tempo:i%37/6}))
  driftKnowledge(points,0,900,1,false)
  assert.ok(points.every(p=>Math.hypot(p.windX,p.windY)===0))
  for (const reading of [true,false])for(const time of [.5,1,2.36,572]){
    driftKnowledge(points,time,900,12,reading)
    assert.ok(points.every((p,i)=>p.x===i && p.y===-i && Math.hypot(p.windX,p.windY)<=(reading?1.45:3.65)+1e-7))
    assert.equal(new Set(points.map(p=>p.windX)).size,802)
  }
})

test('idle labels stay fixed but links, hit positions and handles follow the actual stars', () => {
  const ids=['a','b']
  const data=knowledgeData(fixture(ids.map(id=>node(id)),[edge('one','a','b')]),'1.20.1')
  const points=ids.map((id,i)=>({id,x:i?95:-95,y:0,wave:i,tempo:i+.35}))
  const annotations={}
  function frame() {
    const hits=[],handles=[],labels=[],lines=[]
    const ctx=new Proxy({measureText:s=>({width:s.length*7}),
      createRadialGradient:()=>({addColorStop(){}}),fillText:(...args)=>labels.push(args),
      quadraticCurveTo:(...args)=>lines.push(args)},{get:(o,k)=>o[k]??(()=>{})})
    drawKnowledge(ctx,{data,view:{ids,edges:data.edges},points,pinned:false,depth:'all',
      width:640,height:300,scale:2,panX:10,panY:5,hits,handles,annotations,linkName:()=>''})
    return {hits,handles,labels,lines}
  }
  const initial=frame()
  driftKnowledge(points,2,640,2,false)
  const moved=frame()
  assert.ok(initial.labels.length===2)
  assert.deepEqual(initial.labels,moved.labels)
  assert.notDeepEqual(initial.lines,moved.lines)
  assert.equal(moved.handles.length,1)
  for(const [i,id] of ids.entries()){
    const hit=moved.hits.find(h=>h.id===id && !h.box)
    const endpoint=moved.handles[0][i?'end':'start']
    assert.equal(hit.x,330+2*points[i].x+points[i].windX)
    assert.equal(hit.y,155+points[i].windY)
    assert.deepEqual([hit.x,hit.y],[endpoint.x,endpoint.y])
  }
})

test('physical feedback follows only the visible topology within a bounded local budget',()=>{
  const edges=[['a','b'],['b','a'],['b','c'],['d','c'],['d','e'],['e','f'],['p','q']]
  const snapshot=structuredClone(edges)
  const node=tensionNeighborhood(edges,['a'])
  assert.deepEqual(node.queue,['a','b','c','d','e'])
  assert.equal(node.adjacency.get('a').size,1)
  const pull=tensionNeighborhood(edges,['b','c'])
  assert.equal(pull.dist.get('d'),1)
  assert.equal(pull.dist.get('f'),3)
  assert.ok(!pull.dist.has('p'))
  assert.deepEqual(tensionNeighborhood(edges,['isolate']).queue,['isolate'])
  assert.deepEqual(tensionNeighborhood(edges.slice(0,2),['a']).queue,['a','b'])
  assert.equal(tensionNeighborhood(Array.from({length:300},(_,i)=>['hub',String(i)]),['hub']).queue.length,96)
  assert.deepEqual(edges,snapshot)
})

test('real middle spans can be grabbed without a selection, but ambiguous crossings and endpoints cannot',()=>{
  const h={edge:['a','b'],start:{x:12,y:40},len:100,ux:1,uy:0,bend:14}
  assert.equal(grabLine([h],62,47,false).t,.5)
  assert.equal(grabLine([h],14,40,false),null)
  assert.equal(grabLine([h],62,51,false),null)
  assert.equal(grabLine([h],62,51,true).edge,h.edge)
  const cross={edge:['c','d'],start:{x:62,y:-3},len:100,ux:0,uy:1,bend:0}
  assert.equal(grabLine([h,cross],62,47,false),null)
})

test('line tugs move both ends, decay over links and pass through the exact grip before settling',()=>{
  const body=()=>({minX:-200,maxX:200,minY:-200,maxY:200,dx:0,dy:0,vx:0,vy:0,limit:160})
  const roots=[body(),body()], [a,b]=roots
  const handle={start:{x:0,y:0},end:{x:200,y:0},ux:1,uy:0,t:.35,len:200,bend:12}
  const web={roots,handle}
  tugLine(web,25,58)
  assert.ok(a.dy>b.dy && b.dy>0 && a.dx>b.dx && b.dx>0)
  const follower=peer=>({...body(),links:[{peer,ux:1,uy:0,weight:1}]})
  const c=follower(b),d=follower(c)
  web.followers=[c,d]
  springStep(web,true)
  assert.ok(b.dy>c.dy && c.dy>d.dy && d.dy>0)
  const end={x:200+b.dx,y:b.dy}
  const [mx,my]=pulledControl(web,{x:a.dx,y:a.dy},end,1)
  const t=handle.t,s=1-t
  assert.ok(Math.abs(s*s*a.dx+2*s*t*mx+t*t*end.x-(t*200+25))<1e-8)
  assert.ok(Math.abs(s*s*a.dy+2*s*t*my+t*t*end.y-(2*s*t*12+58))<1e-8)
  assert.equal(rebound(0),1)
  assert.ok(rebound(170)<0 && Math.abs(rebound(460))<.03)
  for(let hop=0;hop<=4;hop++)assert.equal(Math.abs(rebound(570,hop)),0)
})
