// Local graph viewer derived from the workbench V2 design. All coordinates,
// gestures and search state belong to one mounted dialog.
import React, { useLayoutEffect, useRef } from 'react'
import css from './atlas.css'
import { invoke } from './api.js'
import { drawKnowledge } from './atlas-reading.js'
import { driftKnowledge, tensionNeighborhood, grabLine, tugLine, rebound,
  springStep } from './atlas-motion.js'
import { findKnowledge, knowledgeData, normalize as foldName, placeOverview, relations,
  topicName, traceRelation, exampleWalks, framePoints } from './atlas-data.js'
import snapshot from './atlas-snapshot.json'

const modAliases = { ae2:'应用能源2', jei:'物品管理器', jade:'玉', create:'机械动力',
  mekanism:'通用机械', botania:'植物魔法', sophisticatedbackpacks:'精妙背包', sophisticatedcore:'精妙核心' }
const searchable = n => foldName([n.label, n.id, modAliases[n.id], ...(n.files ?? [])].join(' '))

// See atlas-snapshot.py. This is a lookup key only. Names and lengths are
// available from the existing list_mods call, including for disabled files.
function lookupKey({ file, bytes }) {
  let hash = 2166136261
  for (const char of file.replace(/\.disabled$/i, '')) {
    hash = Math.imul(hash ^ char.codePointAt(0), 16777619)
  }
  return (hash >>> 0).toString(16) + '.' + bytes
}

function modData(list, example) {
  const nodes = new Map()
  const links = new Map()
  const rows = example ? snapshot.example.map(key => ({ key, enabled: true })) : list ?? []
  let matched = 0
  for (const row of rows) {
    const mods = snapshot.files[example ? row.key : lookupKey(row)]
    if (!mods) {
      // Do not infer declarations from a similar title or from the pack name.
      const id = 'jar:' + row.file
      nodes.set(id, { id, label: row.name || row.file, enabled: row.enabled, files: [row.file], unmatched: true })
      continue
    }
    matched++
    for (const [id, label, version, targets] of mods) {
      const item = nodes.get(id) ?? { id, label, enabled: false, files: [], versions: new Set() }
      if (version) item.versions.add(version)
      item.enabled ||= row.enabled
      if (!example) item.files.push(row.file)
      nodes.set(id, item)
      for (const [target, relation] of targets) {
        const edge = [id, target, relation]
        links.set(JSON.stringify(edge), edge)
      }
    }
  }
  const edges = [...links.values()].filter(([, target]) => nodes.has(target))
  return { nodes, edges, matched, total: rows.length, example }
}

function resolveModQuery(nodes, query) {
  if (!query?.trim()) return
  const all = [...nodes.values()]
  const q = foldName(query.trim())
  const exact = all.find(n => n.files?.includes(query) || foldName(n.id) === q || foldName(n.label) === q)
  if (exact) return exact.id
  if (/\.jar(?:\.disabled)?$/i.test(query)) return
  return all.find(n => searchable(n).includes(q))?.id
}

function makeNode(tag, className, content) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (content != null) node.textContent = content
  if (tag === 'button') node.type = 'button'
  return node
}

// Breadth-first traversal also gives the shortest chain back to the selected node.
function starWalk(edges,seed,impact=false,hops=Infinity) {
  const next=new Map(), parent=new Map(), dist=new Map([[seed,0]]), queue=[seed];
  function link(a,b) {
    if(!next.has(a)) next.set(a,[]);
    next.get(a).push(b);
  }
  for (const [from,to,type] of edges) {
    if (impact) { if (type==='required') link(to,from); }
    else { link(from,to); link(to,from); }
  }
  for(const id of queue) {
    if(dist.get(id)>=hops) continue;
    for(const other of next.get(id)||[]) if(!dist.has(other)) {
      dist.set(other,dist.get(id)+1);
      parent.set(other,id);
      queue.push(other);
    }
  }
  return {dist,parent,queue};
}

function starView(data,seed,depth,filter) {
  const impact=depth==='impact';
  const available=data.edges.filter(e=>impact?e[2]==='required':filter==='all'||e[2]===filter);
  const {dist}=starWalk(available,seed,impact,depth==='all'||impact?Infinity:Number(depth));
  const ids=depth==='all'?[...data.nodes.keys()]:[...dist.keys()];
  const included=new Set(ids);
  const edges=available.filter(([from,to])=>included.has(from)&&included.has(to)&&
    (depth!=='1'||from===seed||to===seed));
  return {ids,edges,dist};
}

// A spaced local layout for reading individual names. Larger graphs settle once
// in memory, with no perpetual solver loop or network dependency.
function placeStars(view,seed,depth,w,h,knowledge) {
  const {ids,edges}=view;
  const count=ids.length;
  const degree=new Map(ids.map(id=>[id,0]));
  for(const [a,b] of edges) {degree.set(a,degree.get(a)+1);degree.set(b,degree.get(b)+1);}
  if (knowledge && depth==='all') return placeOverview(knowledge,w,h,degree)
  const ordered=ids.slice().sort((a,b)=>(b===seed)-(a===seed)||degree.get(b)-degree.get(a));
  const local=depth==='1' && count<=36;
  const points=ordered.map((id,i)=>{
    const angle=local ? (i-1)*Math.PI*2/Math.max(1,count-1)-Math.PI*.5+.19 : i*2.39996;
    const r=local ? (i===0?0:count>12?(i%2 ? .69:1):.91+Math.sin(i*7)*.08) : Math.sqrt(i)*28;
    return {id,deg:degree.get(id),x:r*Math.cos(angle),y:r*Math.sin(angle),dx:0,dy:0};
  });
  const lookup=new Map(points.map(p=>[p.id,p]));
  if (!local && count>1) {
    const links=edges.map(([a,b])=>[lookup.get(a),lookup.get(b)]);
    const rounds=count<100?120:75;
    for (let step=0;step<rounds;step++) {
      const max=20*(1-step/rounds)+.4;
      for (let i=0;i<count;i++) {
        const a=points[i];
        for (let j=i+1;j<count;j++) {
          const b=points[j], dx=a.x-b.x, dy=a.y-b.y;
          const r2=dx*dx+dy*dy+1;
          if(r2>210000) continue;
          const f=(a.deg && b.deg?440:230)/r2;
          a.dx+=dx*f; a.dy+=dy*f; b.dx-=dx*f; b.dy-=dy*f;
        }
      }
      for (const [a,b] of links) {
        const dx=b.x-a.x,dy=b.y-a.y;
        const f=.21*(1-70/Math.max(1,Math.hypot(dx,dy)));
        a.dx+=dx*f; a.dy+=dy*f; b.dx-=dx*f; b.dy-=dy*f;
      }
      for (const p of points) {
        const pull=p.deg ? .036:.014;
        p.dx-=p.x*pull; p.dy-=p.y*pull;
        const k=Math.min(.86,max/Math.max(.1,Math.hypot(p.dx,p.dy)));
        p.x+=p.dx*k; p.y+=p.dy*k;
        p.dx=p.dy=0;
      }
    }
  }
  for (const axis of ['x','y']) {
    const values=points.map(p=>p[axis]);
    const lo=local?-1:Math.min(...values), hi=local?1:Math.max(...values);
    const space=axis==='x'?Math.max(100,w-Math.min(w*.33,local?176:105)):Math.max(80,h-76);
    for (const p of points) p[axis]=(p[axis]-(hi+lo)/2)*space/(hi-lo||1);
  }
  return points;
}

// The underlying canvas uses device coordinates, pointer capture, a bounded
// spring solver and an on-demand draw loop. Only touch nodes in this dialog.
function setupAtlas(dialog, { kind, layouts, name, version, atlasVersion, mods, query, en, callbacks }) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  const tr = (zh, english) => en ? english : zh
  const byId = id => dialog.querySelector('#mcl-' + id)
  const each = (selector, fn) => dialog.querySelectorAll(selector).forEach(fn)
  const isMod = kind === 'mods'
  const canvas = byId('atlas-canvas'), ctx = canvas.getContext('2d')
  const filter = byId('atlas-filter'), search = byId('atlas-query'), results = byId('atlas-results')
  const side = byId('atlas-inspect'), tip = byId('atlas-tip'), el = makeNode
  const palette = { entity:'#ffca79', mechanism:'#83d7ee',
    required:'#7de3cc', optional:'#baabff', incompatible:'#ff956e', other:'#96baff', disabled:'#8491aa' }
  const relName = en
    ? { required:'Required', optional:'Optional', incompatible:'Incompatible',
        entity:'Entity', mechanism:'Mechanic' }
    : { entity:'实体', mechanism:'机制', required:'必需前置', optional:'可选前置', incompatible:'不兼容声明' }
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  const canAnimate = () => callbacks.current.motion === 'full' && !reduce?.matches
  let data, focus, depth, view, trail, hover, drag, points=[], hits=[], scale=1, panX=0, panY=0, width=0, height=0
  let drawId=0, captionLock=null;
  // Coordinates live in the owning session and instance, never in a snapshot.
  // A full map keeps one coordinate system across searches and filters.
  // Only mod maps still use separate layouts for neighborhoods and impacts.
  const reset=byId('atlas-reset');
  let pose, preview=null, impactParents;
  function loadPose(){
    const full=!isMod || depth==='all';
    const key=JSON.stringify([kind,data.example,data.releaseId,data.version,full?'all':depth,full?null:focus,full?null:filter.value]);
    pose=layouts.get(key);
    if(!pose||!data.nodes.has(pose.seed)||pose.saved &&
      (pose.saved.size!==(isMod?view.ids.length:data.nodes.size)||(isMod?view.ids:[...data.nodes.keys()]).some(id=>!pose.saved.has(id)))){
      pose={seed:focus,saved:null};layouts.set(key,pose);
    }
    const geometry=full?{ids:isMod?view.ids:[...data.nodes.keys()],edges:data.edges}:view;
    if(full && !isMod){
      // Reuse the whole map when search, selection or relation visibility changes.
      if(pose.baseW!==width||pose.baseH!==height||!pose.base||
         pose.base.length!==data.nodes.size||pose.base.some(p=>!data.nodes.has(p.id))||pose.edgeCount!==data.edges.length){
        pose.base=placeStars(geometry,pose.seed,'all',width,height,data);
        pose.edgeCount=data.edges.length
        pose.baseW=width;pose.baseH=height;
      }
      points=pose.base.map(p=>({...p}));
    }else points=placeStars(geometry,pose.seed,depth,width,height,null);
    for(const p of points){
      p.homeX=p.x;p.homeY=p.y;p.wave=phaseOf(p.id);
      if(!isMod)p.tempo=phaseOf('tempo:'+p.id);
      const saved=pose.saved?.get(p.id);
      if(saved){
        p.x=saved.x*(Math.max(1,width-32)/Math.max(1,pose.w-32));
        p.y=saved.y*(Math.max(1,height-32)/Math.max(1,pose.h-32));
      }
    }
    reset.disabled=!pose.saved;
    reset.title=en?'Reset the current layout':(isMod?'模组依赖星图':'知识星图')+' · '+
      (full?'全图（所有筛选共用）':depth==='impact'?'当前影响链':depth==='2'?'当前两步关联':'当前直接关联');
    reset.setAttribute('aria-label',tr('重置布局：','')+reset.title);
  }
  reset.onclick=()=>{
    if(!pose)return;
    pose.saved=null;
    for(const p of points){p.x=p.homeX;p.y=p.homeY;}
    reset.disabled=true;
    fit();
  };
  let handles=[], hotEdge=null, pull=null, settling=0, pulseStart=null;
  const restingSlots=new Map();
  // A reference node still supplies the inspector while nothing is selected.
  // Ambient coordinates are screen pixels only: never include them in a pose.
  let pinned=false, idleTimer=0, idleAt=0, phase=0, annotations=null, visible=true;
  const pin=el('button','atlas-pin');
  pin.id='mcl-atlas-pin';pin.type='button';
  function setPinned(value){
    pinned=value;
    pin.textContent=pinned?tr('取消选中','Deselect'):tr('选中此点','Select');
    pin.title=pinned?tr('取消选中，保留条目供参考','Deselect and keep details'):tr('选中当前条目并暂停漂浮','Select node and pause drift');
    pin.setAttribute('aria-pressed',String(pinned));
    if(!pinned)pulseStart=null;
    resetIdle();queueDraw();
  }
  pin.onclick=()=>isMod ? setPinned(!pinned) : overview();
  function pauseIdle(){
    if(idleTimer)clearTimeout(idleTimer);
    idleTimer=idleAt=0;
    annotations=null;
  }
  function resetIdle(){
    pauseIdle();phase=0;
    for(const p of points){p.windX=p.windY=0;}
  }
  function phaseOf(id){
    let h=2166136261;
    for(const c of id)h=Math.imul(h^c.codePointAt(0),16777619);
    return (h>>>0)/4294967296*2*Math.PI;
  }
  function canFloat(){
    return !!(visible&&dialog.open&&view&&points.length&&!document.hidden&&canAnimate()&&
      (!isMod||!pinned)&&!flight&&!hover&&!hotEdge&&!drag&&!pull&&results.hidden&&
      (!isMod||!byId('atlas-find').contains(document.activeElement)));
  }
  function atmosphere(now){
    if(!canFloat()){pauseIdle();return false;}
    if(!idleTimer){
      idleTimer=setTimeout(()=>{
        idleTimer=0;
        if(canFloat())queueDraw();else pauseIdle();
      },isMod?(points.length>100?86:53):(points.length>1600?105:points.length>100?49:37));
    }
    if(idleAt){
      // Two slow, incommensurate waves: a shared local current and a
      // seeded eddy per node. Freeze this exact frame during inspection.
      phase+=Math.min(150,now-idleAt)*.001;
      if(!isMod) {
        driftKnowledge(points,phase,width,scale,!!trace||pinned||depth!=='all')
        idleAt=now
        return true
      }
      const gain=Math.min(1,phase/.85);
      const radius=(points.length>55?3.45:7.45)*Math.min(1,width/460,scale)*gain*gain*(3-2*gain);
      for(const p of points){
        const a=.91*phase+p.wave, b=.51*phase+p.x*.012+p.y*.007;
        p.windX=radius*(.62*Math.cos(a)+.38*Math.cos(b));
        p.windY=radius*(.62*Math.sin(a)+.38*Math.sin(b));
      }
    }
    idleAt=now;
    return phase>0;
  }
  function syncVisibility(){
    pauseIdle()
    if(document.hidden || !visible || !dialog.open){
      if(drawId)cancelAnimationFrame(drawId)
      drawId=0
    }else queueDraw()
  }
  document.addEventListener('visibilitychange',syncVisibility,{signal})
  const visibilityObserver=window.IntersectionObserver && new IntersectionObserver(([entry])=>{
    if(visible===entry.isIntersecting)return
    visible=entry.isIntersecting
    syncVisibility()
  })
  visibilityObserver?.observe(canvas)
  function clearGesture(){
    pauseIdle();
    const active=drag;
    drag=null;pull=null;settling=0;pulseStart=null;hotEdge=null;
    hover=captionLock=null;tip.hidden=true;canvas.style.cursor='grab';
    if(active && canvas.hasPointerCapture(active.pointer))canvas.releasePointerCapture(active.pointer);
  }
  function motionChanged(){
    if(!canAnimate()){
      resetIdle();pulseStart=null;
      if(settling){settling=0;pull=null;}
    }
    queueDraw();
  }
  // Build once per gesture, in screen space. Only edges visible in this
  // depth/filter transmit forces; arrow direction remains a display concern.
  function springWeb(seed,handle=null){
    const seeds=handle ? handle.edge.slice(0,2) : [seed]
    const {dist,queue,adjacency}=isMod ? starWalk(view.edges,seed) : tensionNeighborhood(view.edges,seeds)
    const bodies=new Map(), all=[], cells=new Map(), span=96;
    function bounds(pos,size,pan){
      const h=Math.max(1,size/2-16);
      return [Math.min(0,Math.max(-h*scale-pos,-h-pan-pos)),Math.max(0,Math.min(h*scale-pos,h-pan-pos))];
    }
    for(const p of points){
      const x=p.x*scale,y=p.y*scale, col=Math.floor(x/span),row=Math.floor(y/span);
      const key=col+':'+row;
      if(!cells.has(key))cells.set(key,[]);
      const [minX,maxX]=bounds(x,width,panX), [minY,maxY]=bounds(y,height,panY);
      const body={id:p.id,point:p,x,y,col,row,homeX:p.homeX*scale,homeY:p.homeY*scale,minX,maxX,minY,maxY,
        hop:dist.get(p.id),links:[],dx:0,dy:0,vx:0,vy:0};
      all.push(body);
      cells.get(key).push(body);
      if(dist.has(p.id))bodies.set(p.id,body);
    }
    // Axial tension + softer transverse shear. Springs carry feedback both
    // ways; outward waves are stronger than echoes from the next shell.
    function link(a,b){
      const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1;
      a.links.push({peer:b,ux:dx/len,uy:dy/len});
    }
    if(adjacency) {
      for(const [id,a] of bodies)for(const other of adjacency.get(id)??[]) {
        const b=bodies.get(other)
        if(b&&a!==b)link(a,b)
      }
    }else for(const [from,to] of view.edges){
      const a=bodies.get(from),b=bodies.get(to);
      if(a&&b&&a!==b){link(a,b);link(b,a);}
    }
    const roots=seeds.map(id=>bodies.get(id)),root=roots[0]
    const followers=queue.slice(seeds.length).map(id=>bodies.get(id));
    // Compact nodes get proportionately smaller travel envelopes, even
    // near an unrelated component. No pairwise collision pass per frame.
    for(const b of [...roots,...followers]){
      const radius=b===root?2:1;
      let nearest=span*radius;
      for(let x=b.col-radius;x<=b.col+radius;x++)for(let y=b.row-radius;y<=b.row+radius;y++)
        for(const n of cells.get(x+':'+y)||[])if(n!==b)
          nearest=Math.min(nearest,Math.hypot(n.x-b.x,n.y-b.y));
      if(isMod)b.limit=b===root?Math.min(144,Math.min(width,height)*.30,.90*nearest)
        :Math.min(.38*nearest,root.limit*.66**b.hop);
      else b.limit=b.hop===0 ? Math.min(144,Math.min(width,height)*.32)
        :Math.min(Math.max(10,nearest*.62),root.limit*.62**b.hop);
      const echoes=b.links.filter(l=>l.peer.hop>=b.hop).length;
      let mass=0;
      for(const l of b.links){
        l.weight=l.peer.hop<b.hop?1:(l.peer.hop===b.hop ? .16 : .08)/echoes;
        mass+=l.weight;
      }
      for(const l of b.links)l.weight/=mass;
    }
    return {id:seed,handle,edge:handle?.edge,bodies,all,root,roots,followers,last:performance.now(),dx:0,dy:0};
  }
  // The hand leaves a new shape, not a collection of pins. Relax edge
  // lengths, short-range contacts and the component centroid together.
  // No force pulls an individual node towards its original coordinates.
  function relax(web){
    const members=[...web.bodies.values()], n=members.length;
    web.root.dx=web.dx;web.root.dy=web.dy;
    for(const b of members){b.fromX=b.dx;b.fromY=b.dy;}
    // Fast flicks and reduced motion get the same transmitted impulse.
    for(let i=0;i<6;i++)springStep(web,true);
    for(const b of members){
      b.vx=b.vy=0;
      for(const link of b.links){
        const a=link.peer;
        const base=Math.hypot(b.homeX-a.homeX,b.homeY-a.homeY);
        const before=Math.hypot(b.x-a.x,b.y-a.y);
        const hand=Math.hypot(b.x+b.dx-a.x-a.dx,b.y+b.dy-a.y-a.dy);
        link.rest=Math.max(.63*base,Math.min(1.45*base,.32*before+.68*hand));
      }
    }
    // A spatial hash avoids a quadratic contact pass. When another
    // component is close it is an obstacle, never a participant.
    const gap=points.length>55?11:19;
    const buckets=new Map();
    const cell=(i,j)=>i*65536+j;
    const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
    for(let step=0;step<24;step++){
      let sx=0,sy=0;
      buckets.clear();
      for(const b of web.all){
        b.px=b.x+b.dx;b.py=b.y+b.dy;
        b.i=Math.floor(b.px/gap);b.j=Math.floor(b.py/gap);
        const key=cell(b.i,b.j);
        if(!buckets.has(key))buckets.set(key,[]);
        buckets.get(key).push(b);
        if(b.hop!==undefined){sx+=b.px-b.homeX;sy+=b.py-b.homeY;}
      }
      for(const b of members){
        let fx=0,fy=0;
        for(const {peer:a,rest} of b.links){
          const x=a.px-b.px,y=a.py-b.py, len=Math.hypot(x,y)||1;
          const k=(len-rest)/len;
          fx+=k*x;fy+=k*y;
        }
        const mass=Math.max(1,b.links.length);
        fx/=mass;fy/=mass;
        // The centroid is a soft regional anchor. A singleton has no group.
        if(n>1){fx-=.24*sx/n;fy-=.24*sy/n;}
        for(let i=b.i-1;i<=b.i+1;i++)for(let j=b.j-1;j<=b.j+1;j++){
          const bucket=buckets.get(cell(i,j));
          if(!bucket)continue;
          for(const a of bucket){
            if(a===b)continue;
            const x=b.px-a.px,y=b.py-a.py,d=Math.hypot(x,y);
            if(d>=gap||!d)continue;
            const safe=Math.min(gap,.94*Math.hypot(b.x-a.x,b.y-a.y));
            if(d<safe){const k=1.8*(safe-d)/d;fx+=x*k;fy+=y*k;}
          }
        }
        const friction=.68-.38*step/24;
        b.vx=b.vx*friction+.26*fx;b.vy=b.vy*friction+.26*fy;
        b.dx=clamp(b.dx+b.vx,b.minX,b.maxX);
        b.dy=clamp(b.dy+b.vy,b.minY,b.maxY);
      }
    }
    // Commit before rendering the cooldown. Switching views mid-flight
    // therefore cannot discard a completed drag. Cancel never reaches here.
    for(const b of members){
      b.point.x+=b.dx/scale;b.point.y+=b.dy/scale;
      b.fromX-=b.dx;b.fromY-=b.dy;
    }
    pose.saved=new Map(points.map(p=>[p.id,{x:p.x,y:p.y}]));
    pose.w=width;pose.h=height;
    reset.disabled=false;
  }
  function displacement(now){
    if(!pull)return 0;
    const web=pull.root?pull:null, motion=canAnimate();
    if(settling){
      const elapsed=now-settling;
      if(!motion||elapsed>=(web?570:340)){pull=null;settling=0;return 0;}
      queueDraw();
      const decay=t=>(1-t)**3*(1+3*t);
      if(!web)return decay(Math.max(0,elapsed/340));
      for(const b of web.bodies.values()){
        const delay=Math.min(90,b.hop*23);
        const k=isMod ? decay(Math.max(0,(elapsed-delay)/(570-delay))) : rebound(elapsed,b.hop);
        b.dx=b.fromX*k;b.dy=b.fromY*k;
      }
      return web.handle?rebound(elapsed):1;
    }
    if(!web)return 1;
    if(!web.handle){web.root.dx=web.dx;web.root.dy=web.dy;}
    if(!motion || now-web.changed>=620){
      for(let i=0;i<6;i++)springStep(web,true);
      web.last=now;
    }else{
      const step=1000/120;
      web.last=Math.max(web.last,now-12*step);
      while(web.last+step<=now){
        web.last+=step;
        springStep(web,false);
      }
      queueDraw();
    }
    return 1;
  }
  const labels=new Map();
  const sky=byId('atlas-sky');
  let painted='';
  // Seeded, static dust and a soft diagonal nebula on their own layer.
  // Repaint on size/kind changes only; neither represents a graph hit target.
  function paintSky(){
    const w=sky.clientWidth,h=sky.clientHeight,dpr=Math.min(2,devicePixelRatio||1);
    const key=[w,h,dpr,isMod].join('/');
    if(!w||!h||painted===key)return;
    painted=key;
    sky.width=Math.round(w*dpr);sky.height=Math.round(h*dpr);
    const g=sky.getContext('2d');
    g.scale(dpr,dpr);
    let seed=isMod?29107:94741;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
    const field=Float32Array.from({length:65536},()=>random());
    function noise(x,y){
      const i=Math.floor(x),j=Math.floor(y),s=x-i,t=y-j;
      const u=s*s*(3-2*s),v=t*t*(3-2*t);
      const row=k=>field[(k*256+i)&65535]*(1-u)+field[(k*256+i+1)&65535]*u;
      return row(j)*(1-v)+row(j+1)*v;
    }
    const layer=document.createElement('canvas');
    const W=layer.width=Math.ceil(w/2.6), H=layer.height=Math.ceil(h/2.6);
    const fog=layer.getContext('2d'), image=fog.createImageData(W,H);
    const lane=x=>.82-.68*x+.055*Math.sin(7*x+.8);
    const tintA=isMod?[51,112,185]:[38,147,168], tintB=isMod?[149,78,181]:[104,92,191];
    for(let j=0;j<H;j++)for(let i=0;i<W;i++){
      const x=i/W,y=j/H,k=(j*W+i)*4;
      const a=x*5,b=y*4,warp=noise(a,b)-.5;
      const mist=.44*noise(a*2+warp,b*2)+.30*noise(a*4,b*4+warp)+
        .17*noise(a*9,b*9)+.09*noise(a*20,b*20);
      const d=y-lane(x)+.24*warp+.19*(mist-.5);
      const veil=Math.exp(-d*d*18)*.25+Math.exp(-d*d*134)*.75;
      const strength=(.1+veil)*Math.max(0,mist-.19)**1.6*(.27+Math.abs(x-.48)*1.7);
      for(let c=0;c<3;c++)image.data[k+c]=tintA[c]*(1-x)+tintB[c]*x;
      image.data[k+3]=Math.min(110,390*strength);
    }
    fog.putImageData(image,0,0);
    g.drawImage(layer,0,0,w,h);
    const count=Math.max(175,Math.round(w*h/1230));
    for(let i=0;i<count;i++){
      const u=random(),x=u*w,y=h*(i%3?random():lane(u)+(random()+random()-1)*.29);
      const size=.38+random()**2*1.14;
      g.globalAlpha=.15+random()**2*.52;
      g.fillStyle=i%9===0?'#ffc99f':i%4===0?'#d3c2ff':'#b2dbff';
      g.fillRect(x,y,size,size);
      if(i%53===0&&(u<.28||u>.72)){
        g.globalAlpha=.35;g.fillRect(x-2.5,y,5.5,.65);g.fillRect(x,y-2.6,.65,6);
      }
    }
    g.globalAlpha=1;
  }
  function tint(id) {
    const n=data.nodes.get(id);
    if (!isMod) return palette[n.type]||palette.other;
    if (!n.enabled) return palette.disabled;
    return labels.get(id) || palette.other;
  }
  function linkName(t) {return relations[t]?.[en?1:0] || relName[t] || t;}
  function shortLabel(n) {return n.label+(n.enabled===false?tr(' · 已停用',' · Disabled'):'');}
  function nodeRow(id,detail) {
    const n=data.nodes.get(id);
    const row=el('button','star-item'), dot=el('i'),copy=el('span');
    row.type='button'; row.dataset.node=id;
    dot.style.background=tint(id);
    copy.append(el('b','',shortLabel(n)),el('small','',detail));
    row.append(dot,copy);
    row.onclick=()=>select(id);
    // A freshly mounted inspector may appear underneath the pointer. Do not
    // fade the rest of the map until the user actually explores a row.
    row.onpointermove=()=>{if(hover!==id && view?.ids.includes(id)){hover=id;queueDraw();}};
    row.onpointerleave=()=>{if(hover===id){hover=null;queueDraw();}};
    return row;
  }
  function renderSourceToggle() {
    if (!isMod || (!data.example && data.edges.length)) return
    const button = el('button','btn','')
    button.id = 'mcl-atlas-example'
    button.textContent = data.example
      ? tr('返回当前实例', 'Back to this instance')
      : tr('浏览示例星图', 'Browse mod graph example')
    button.onclick = () => open(!data.example)
    side.append(button)
  }

  let trace=null, targetFor=null
  const activeEdges=()=>data.edges.filter(e=>filter.value==='all'||filter.value===e[2])
  const routeAction=(title,action,style='atlas-route-btn')=>{
    const button=el('button',style,title)
    button.type='button'
    button.onclick=action
    return button
  }
  function chooseDestination(start) {
    targetFor=start
    search.value='';topic.value=''
    search.focus()
    browseKnowledge()
  }
  function followPath(start,end) {
    if(start===end) return
    trail.push({focus,depth,type:filter.value,pinned,trace})
    targetFor=null
    trace={start,end,path:traceRelation(activeEdges(),start,end)}
    focus=start
    depth='all';setPinned(true)
    update(true)
  }
  function overview() {
    trace=targetFor=null
    depth='all';setPinned(false)
    update(true)
  }
  function readStep(id) {
    pauseIdle()
    focus=id
    const pos=side.parentElement.scrollTop
    renderSide()
    side.parentElement.scrollTop=pos
    const p=points.find(p=>p.id===id)
    if(p && (Math.abs(p.x*scale+panX)>width/2-12||Math.abs(p.y*scale+panY)>height/2-12))centerKnowledge()
    queueDraw()
  }
  // Topic names explain cross-domain steps in the reader. They never
  // affect the coordinates, link visibility or traversal.
  const isBridge=([source,target])=>data.nodes.get(source).topic!==data.nodes.get(target).topic
  function routePanel() {
    const {start,end,path}=trace
    const top=el('div','atlas-route-top')
    top.append(el('strong','',path
      ? tr('关联路径 · '+path.edges.length+' 步','Connection · '+path.edges.length+' steps')
      : tr('暂无可用路径','No route found')),
      routeAction(tr('退出路径','Exit path'),()=>{trace=null;select(focus)},'text-link'))
    side.append(top)
    const legend=path
      ? tr('按最少步数连接，箭头保留原方向。点选任一步可读正文。',
           'One shortest path. Arrows keep their original direction. Select a step to read it.')
      : tr('当前范围内两点没有连通，不推断额外关系。','These points are disconnected in this view. No extra link was inferred.')
    side.append(el('p','source',legend))
    const box=el('div','atlas-steps')
    const ids=path?.ids??[start,end]
    ids.forEach((id,i)=>{
      const row=nodeRow(id,topicName(data.nodes.get(id).topic,en))
      row.querySelector('i').textContent=i+1
      row.setAttribute('aria-current',String(focus===id))
      row.onclick=()=>readStep(id)
      box.append(row)
      const edge=path?.edges[i]
      if(edge){
        const line=el('div','atlas-step')
        line.dataset.edge=edge[4].id
        line.dataset.from=edge[0];line.dataset.to=edge[1]
        const forwards=edge[0]===id
        const arrow=(forwards?'↓ ':'↑ ')+linkName(edge[2])
        const caption=isBridge(edge) ? tr(' · 跨领域',' · Cross-topic') : ''
        line.append(el('b','',arrow+caption),el('div','',edge[3]))
        line.title=[edge[4].id,...edge[4].sourceRefs].join('\n')
        box.append(line)
      }
    })
    side.append(box)
    if(!path && filter.value!=='all')side.append(routeAction(tr('改用全部关系','Try all links'),()=>{
      filter.value='all'
      trace.path=traceRelation(data.edges,start,end)
      update(true)
    }))
    side.append(routeAction(tr('更换终点','Change end'),()=>chooseDestination(start)))
    side.append(el('div','atlas-current',tr('条目详情','Entry details')))
  }
  function overviewPanel() {
    const edges=activeEdges(), bridges=edges.filter(isBridge)
    const size=path=>path.ids.reduce((sum,id)=>sum+data.nodes.get(id).title.length,0)
    const suggested=exampleWalks(data,edges).sort((a,b)=>size(a)-size(b))
    side.append(el('span','atlas-tag',tr('全图概览','Overview')),
      el('h3','',tr('沿着关系读知识','Explore connections')),
      el('p','source',tr('选择星点查看相邻知识，或搜索两个条目之间的路径。','Select a star to read its neighbors or find a path between two entries.')))
    if(bridges.length) side.append(el('div','atlas-bridges',tr(
      bridges.length+' 条关系连接了不同领域',bridges.length+' links cross topics')))
    if(suggested.length){
      side.append(el('div','atlas-list-heading',tr('试读一条路径','Explore a path')))
      for(const {ids} of suggested) {
        const a=data.nodes.get(ids[0]),b=data.nodes.get(ids.at(-1))
        const row=routeAction('',()=>followPath(a.id,b.id),'atlas-example-path')
        row.dataset.start=a.id;row.dataset.end=b.id
        row.append(el('small','',topicName(a.topic,en)+'  ·  '+topicName(b.topic,en)),
          el('b','',a.title),el('span','',b.title))
        side.append(row)
      }
    }
    side.append(el('div','atlas-list-heading',tr('从条目出发','Choose an entry')))
    const counts=new Map()
    for(const [a,b] of edges) for(const id of [a,b]) counts.set(id,(counts.get(id)??0)+1)
    const choices=[...counts.keys()].sort((a,b)=>counts.get(b)-counts.get(a))
    for(const id of (choices.length?choices:[...data.nodes.keys()]).slice(0,6)) {
      side.append(nodeRow(id,topicName(data.nodes.get(id).topic,en)+' · '+(counts.get(id)??0)+tr(' 条关系',' links')))
    }
  }
  function partialNotice() {
    if(!data.partial)return
    const warning=el('div','atlas-partial',tr('当前只显示部分数据。','Only part of the graph is available.'))
    if(data.reason)warning.append(el('span','',' '+data.reason))
    if(data.omitted)warning.append(el('span','',tr(' 已跳过 '+data.omitted+' 条无效关系。',' Skipped '+data.omitted+' invalid links.')))
    warning.setAttribute('role','status')
    side.append(warning)
  }

  function renderSide() {
    const n = data.nodes.get(focus)
    side.replaceChildren()
    side.parentElement.scrollTop = 0
    const section = (title, num) => {
      const heading = el('div','atlas-list-heading',title)
      heading.append(el('b','',String(num)))
      side.append(heading)
    }
    if (!isMod) {
      partialNotice()
      if (trace) routePanel()
      else if (!pinned && depth==='all') {overviewPanel();return}
    }
    const tag = isMod
      ? data.example ? tr('示例','Example') : n.enabled ? tr('已启用','Enabled') : tr('已停用','Disabled')
      : linkName(n.type)
    const tagNode=el('span','atlas-tag',tag)
    if (!trace) side.append(pin)
    side.append(tagNode,el('h3','',n.label))
    if (isMod) {
      if (n.unmatched) {
        side.append(el('p','muted',tr('没有匹配的依赖声明快照。','No matching declaration snapshot.')))
      } else {
        side.append(el('p','muted',[n.id, ...n.versions].join(' · ')))
      }
      for (const file of n.files) side.append(el('p','source',file))
      if (n.files.length > 1) side.append(el('p','source',tr(
        '多个文件声明同一 ID。已合并其关系，有任一文件启用即标为启用。',
        'Several files declare this ID. Relations are merged. Enabled when any file is active.')))
      renderSourceToggle()
      const risk = starWalk(data.edges, focus, true)
      const affected = risk.queue.slice(1)
      const direct = affected.filter(id => risk.dist.get(id) === 1).length
      const indirect = affected.length - direct
      if (affected.length || depth === 'impact') {
        side.append(el('p','',tr(direct+' 个模组直接依赖它，另有 '+indirect+' 个间接依赖。',
          direct+' direct and '+indirect+' indirect dependents.')))
        const button = el('button','btn atlas-impact',depth === 'impact'
          ? tr('← 返回直接关联','← Direct connections')
          : tr('查看必需依赖影响链','Trace required dependencies')+'  ·  '+affected.length+'  →')
        button.onclick = () => { depth = depth === 'impact' ? '1' : 'impact'; filter.value = 'all'; update() }
        side.append(button)
      }
      const missing = data.edges.filter(([a,b,t]) => a === focus && t === 'required' && data.nodes.get(b).enabled === false)
      if (missing.length) side.append(el('p','',tr('已停用的必需前置：','Disabled requirements: ') +
        missing.map(e => data.nodes.get(e[1]).label).join(tr('、',', '))))
      if (depth === 'impact') {
        side.append(el('p','source',tr('仅沿必需关系反向追踪，包含已停用的模组。每项显示一条最短路径。',
          'Shortest reverse paths through required links, including disabled mods.')))
        section(tr('可能受影响','Potential impact'),affected.length)
        for (const id of affected) {
          const path = [id]
          while (risk.parent.has(path.at(-1))) path.push(risk.parent.get(path.at(-1)))
          side.append(nodeRow(id,(path.length === 2 ? tr('直接','Direct') : tr('间接','Indirect')) +
            ' · ' + path.join(' → ')))
        }
      }
    } else {
      tagNode.textContent = topicName(n.topic,en)+' · '+tag
      if(!trace)side.append(routeAction(tr('从此点查找关联路径','Find a path from here'),()=>chooseDestination(focus)))
      if (n.summary) side.append(el('p','atlas-lede',n.summary))
      if (n.content && n.content !== n.summary) side.append(el('p','atlas-copy',n.content))
      const details = el('details','atlas-meta')
      details.append(el('summary','',tr('条目信息与来源','Record & sources')+' · '+n.sourceRefs.length))
      for (const line of [n.id, 'Java '+data.version+' · '+data.releaseId,
        ...(n.aliases.length ? [tr('别名：','Aliases: ')+n.aliases.join(tr('、',', '))] : []),
        ...n.entityRefs, ...n.sourceRefs]) details.append(el('p','source',line))
      side.append(details)
      if (callbacks.current.onKnowledge) {
        const button = el('button','text-link',tr('在知识页查看 ↗','Open in knowledge ↗'))
        button.onclick = () => { dialog.close(); callbacks.current.onKnowledge?.('node:'+n.id, data.version, data.versions) }
        side.append(button)
      }
    }
    if (depth !== 'impact') {
      const active = data.edges.filter(e => filter.value === 'all' || filter.value === e[2])
      const outgoing = active.filter(e => e[0] === focus)
      const incoming = active.filter(e => e[1] === focus)
      const groups = isMod ? [
        [tr('它依赖的前置','Dependencies'), outgoing.filter(e => e[2] !== 'incompatible'), 1],
        [tr('依赖它的模组','Dependents'), incoming.filter(e => e[2] !== 'incompatible'), 0],
        [tr('不兼容声明','Declared incompatibilities'), [...outgoing,...incoming].filter(e => e[2] === 'incompatible'), -1],
      ] : [[tr('从此条目出发 →','Outgoing →'),outgoing,1],[tr('指向此条目 ←','Incoming ←'),incoming,0]]
      for (const [title,items,at] of groups) {
        if (!items.length) continue
        section(title,items.length)
        for (const edge of items.sort((a,b) => Number(b[2] === 'required') - Number(a[2] === 'required'))) {
          const [from,to,t,note] = edge
          const other = at === -1 ? (from === focus ? to : from) : edge[at]
          const explanation = at  === -1 ? tr('由 '+from+' 声明，版本条件未核验',
            'Declared by '+from+' (version unverified)') : linkName(t) + (note ? ' · '+note : '')
          const cross=!isMod && isBridge(edge)
          const row = nodeRow(other, cross ? topicName(data.nodes.get(other).topic,en)+' · '+explanation : explanation)
          if (!isMod) {
            row.dataset.edge = edge[4].id
            row.title = [edge[4].id, ...edge[4].sourceRefs].join('\n')
          }
          side.append(row)
        }
      }
      if (!outgoing.length && !incoming.length) {
        side.append(el('p','muted',filter.value === 'all'
          ? isMod ? tr('快照中未收录此节点的匹配连线。','No matching links in this snapshot.')
            : tr('此条目没有已载入的直接关系。','No direct links loaded for this entry.')
          : tr('当前筛选下没有直接连线。','No direct links for this filter.')))
        const reset = el('button','btn',tr('浏览全部关系','Show all connections'))
        reset.onclick = () => { depth = 'all'; filter.value = 'all'; if(!isMod)overview();else update() }
        side.append(reset)
      }
    }
    if (isMod) side.append(el('p','source',
      (data.example ? tr('模组依赖示例，独立于当前实例。','mod graph example, separate from this instance. ')
        : tr('按文件名和大小匹配本地快照。','Matched to a snapshot by file name and size. ')) +
      tr('未校验版本条件、运行端或内嵌依赖。未连线不代表无依赖。',
        'Versions, sides and nested dependencies are unverified. Links may be missing.')))
  }

  function queueDraw(){
    if(!drawId&&visible&&dialog.open&&!document.hidden)drawId=requestAnimationFrame(()=>{drawId=0;if(visible&&dialog.open&&view&&!document.hidden)draw();});
  }
  function draw(){
    const now=performance.now(), ease=displacement(now);
    const pulse=pulseStart===null?1:(now-pulseStart)/480;
    if(pulse>=1 || !canAnimate())pulseStart=null;
    else queueDraw();
    let pulses=0;
    handles=[];
    ctx.clearRect(0,0,width,height);
    const match=results.hidden?null:preview;
    if(!isMod) {
      moveCamera(now)
      atmosphere(now)
      // Freeze the idle label layout, not star positions or hit testing.
      if(idleTimer && !annotations)annotations={}
      hits=[]
      drawKnowledge(ctx,{data,view,points,focus,pinned,depth,hover,preview:match,trace,annotations,
        width,height,scale,panX,panY,pull,ease,hotEdge,hits,handles,linkName})
      return
    }
    const floating=atmosphere(now);
    const neutral=!pinned&&depth==='all';
    const focusId=pull?.id||hover||match||(neutral?null:focus);
    const exploring=!!(hover||match||pull?.id);
    const path=new Set();
    if(depth==='impact'&&exploring){
      for(let id=focusId;id;id=impactParents.get(id))path.add(id);
    }
    const lit=new Set([focusId,...path]);
    const adjacent=new Set();
    for(const [a,b] of view.edges){
      if(a===focusId || b===focusId){lit.add(a);lit.add(b);}
      if(a===focus || b===focus){adjacent.add(a);adjacent.add(b);}
    }
    const many=points.length>55;
    const positions=new Map();
    // Local collision bins keep label checks cheap while a dense map
    // moves. Never place a title on top of a node's new position.
    const occupied=new Map();
    function visit(rect,add){
      const [l,t,r,b]=rect;
      for(let i=Math.floor(l/54);i<=Math.floor(r/54);i++){
        for(let j=Math.floor(t/54);j<=Math.floor(b/54);j++){
          const key=i+':'+j, bucket=occupied.get(key);
          if(add){
            if(bucket)bucket.push(rect);else occupied.set(key,[rect]);
          }else if(bucket?.some(([x,y,u,v])=>l<u&&r>x&&t<v&&b>y))return true;
        }
      }
      return false;
    }
    const reserve=rect=>visit(rect,true);
    const crowded=(l,t,r,b)=>visit([l-2,t-2,r+2,b+2],false);
    hits=[];
    const onScreen=[];
    for(const p of points) {
      const {id,deg}=p;
      const moved=pull?.id===id;
      const body=pull?.bodies?.get(id);
      const x=width/2+panX+p.x*scale+(body?.dx||0)+p.windX;
      const y=height/2+panY+p.y*scale+(body?.dy||0)+p.windY;
      const strain=body?Math.min(1,Math.hypot(body.dx,body.dy)/Math.max(1,pull.root.limit)):0;
      const r=!neutral&&id===focus?9:id===hover||moved?7:many?Math.min(6,2+Math.sqrt(deg)*.8):5.2;
      const node={x,y,r,id,strain};
      positions.set(id,node);
      if(x<-12||y<-12||x>width+12||y>height+12)continue;
      onScreen.push(node);
      hits.push({id,x,y,r:Math.max(many?6:12,r+3)});
      reserve([x-r-2,y-r-2,x+r+2,y+r+2]);
    }
    // Mod dependencies: render quiet links first, selected links last.
    for (const pass of [false,true]) for(const edge of view.edges){
      const [a,b,type]=edge;
      const route=path.has(a)&&impactParents.get(a)===b;
      const hot=a===focusId||b===focusId||route;
      const tugged=pull?.edge===edge, grabbed=tugged||hotEdge===edge;
      if (hot!==pass) continue;
      const start=positions.get(a), end=positions.get(b);
      const dx=end.x-start.x,dy=end.y-start.y,len=Math.hypot(dx,dy);
      if(len<2) continue;
      const color=palette[type];
      const ux=dx/len,uy=dy/len;
      // The midpoint of a quadratic travels half as far as its control point.
      const bend=Math.min(18,len*.055)+(tugged?2*pull.bend*ease:0);
      const mx=(start.x+end.x)/2-uy*bend, my=(start.y+end.y)/2+ux*bend;
      if(!neutral&&(a===focus||b===focus)&&len>=64) {
        handles.push({edge,start,end,ux,uy,len,bend});
      }
      ctx.beginPath(); ctx.moveTo(start.x,start.y); ctx.quadraticCurveTo(mx,my,end.x,end.y);
      const source=isMod&&a===focusId&&type==='required';
      ctx.lineWidth=grabbed?2.6:route||source?2.05:hot?(exploring?1.85:1.45):.82;
      ctx.strokeStyle=color; ctx.fillStyle=color;
      ctx.globalAlpha=grabbed||source||route?1:hot?(exploring ? .97:.83):
        exploring ? .055:depth==='impact' ? .54:many ? (neutral ? .19:.105):.29;
      if(!hot)ctx.globalAlpha=Math.min(.84,ctx.globalAlpha+.57*Math.max(start.strain,end.strain));
      if(type==='optional') ctx.setLineDash([4,5]);
      ctx.stroke();ctx.setLineDash([]);
      // A single directional glint on a few visible links, not a running force simulation.
      if(pulseStart!==null && (a===focus||b===focus) && len>55 && pulses++<6){
        const u=.09+.82*pulse, v=1-u;
        ctx.save();ctx.globalAlpha=.82*Math.sin(Math.PI*pulse);ctx.fillStyle='#e9fbff';
        ctx.beginPath();ctx.arc(v*v*start.x+2*v*u*mx+u*u*end.x,
          v*v*start.y+2*v*u*my+u*u*end.y,2.1,0,Math.PI*2);ctx.fill();ctx.restore();
      }
      if((hot || depth==='impact'|| len>80 && !many) && len>35){
        const t=.63, s=1-t;
        const x=s*s*start.x+2*s*t*mx+t*t*end.x,y=s*s*start.y+2*s*t*my+t*t*end.y;
        const angle=Math.atan2(s*(my-start.y)+t*(end.y-my),s*(mx-start.x)+t*(end.x-mx));
        ctx.save();ctx.translate(x,y);ctx.rotate(angle);
        ctx.beginPath();ctx.moveTo(4,0);ctx.lineTo(-3,-3.5);ctx.lineTo(-3,3.5);ctx.fill();ctx.restore();
      }
    }
    ctx.globalAlpha=1;
    onScreen.sort((a,b)=>priority(b.id)-priority(a.id));
    function priority(id){return id===focus?4:id===hover?3:lit.has(id)?2:adjacent.has(id)?1:0;}
    function circle(x,y,r){ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);}
    for (let index=onScreen.length-1;index>=0;index--){
      const {x,y,r,id,strain}=onScreen[index];
      const color=tint(id), chosen=(pinned&&id===focus)||(exploring&&id===focusId);
      const dim=!!focusId&&!lit.has(id)&&!chosen;
      ctx.globalAlpha=dim?(exploring ? .26:many&&depth!=='impact' ? .51:.77):1;
      if(many&&!chosen&&strain>.03){
        ctx.fillStyle=color;ctx.globalAlpha=.34*strain;
        circle(x,y,r+2+strain*5);ctx.fill();ctx.globalAlpha=1;
      }
      if(chosen||lit.has(id)&&(!many||r>3.1)){
        const glow=ctx.createRadialGradient(x,y,1,x,y,r*(chosen?4.7:2.85));
        glow.addColorStop(0,color+(chosen?'97':many?'38':'57'));glow.addColorStop(1,color+'00');
        ctx.fillStyle=glow;circle(x,y,r*4.5);ctx.fill();
      }
      if(chosen) {
        ctx.strokeStyle=color;ctx.lineWidth=1;circle(x,y,r+6);ctx.stroke();
        ctx.strokeStyle=color+'50';circle(x,y,r+11);ctx.stroke();
      }
      ctx.fillStyle=color;circle(x,y,r);ctx.fill();
      if(r>3) {
        ctx.fillStyle='#e9fbff';circle(x,y,r*.44);ctx.fill();
      }
    }
    // Labels stay upright and at reading size on zoom. Hide overlaps but keep
    // every node searchable, hoverable and available through the side panel.
    const maxLabels=many?Math.ceil(14*scale):Infinity;
    // Keep each resting label on the same side while the network flexes.
    // If it no longer fits, omit it instead of shuffling adjacent titles.
    const locked=!!pull?.root||floating&&restingSlots.size>0;
    const record=!locked&&!pull&&!hover&&!match;
    if(record)restingSlots.clear();
    let shown=0;
    for(const {x,y,r,id} of onScreen) {
      if(locked&&!restingSlots.has(id))continue;
      const selected=!neutral&&id===focus, hot=id===hover||id===match;
      if(!selected&&!hot && (shown>=maxLabels || exploring&&!lit.has(id)&&many)) continue;
      ctx.font=(selected?'bold 14px':'12px')+' "Segoe UI","Microsoft YaHei UI",sans-serif';
      ctx.textAlign='center';ctx.textBaseline='middle';
      let name=data.nodes.get(id).label;
      const maxW=selected||hot?Math.min(235,width-20):Math.min(149,width*.32);
      if(ctx.measureText(name).width>maxW) {
        while(name.length>2 && ctx.measureText(name+'…').width>maxW) name=name.slice(0,-1);
        name+='…';
      }
      const tw=Math.ceil(ctx.measureText(name).width)+10, th=selected?24:20;
      const gap=r+(selected?18:6);
      const options=[[x,y+gap+th/2],[x,y-gap-th/2],[x+gap+tw/2,y],[x-gap-tw/2,y]];
      // A selected label is never allowed to cover another node. In the
      // densest views the inspector remains the authoritative nameplate.
      if(selected||hot){
        for(const h of [-1,1])for(const v of [-1,1])
          options.push([x+h*(tw/2+gap*.65),y+v*(th/2+gap*.65)]);
      }
      for(const [slot,[cx,cy]] of options.entries()){
        if(locked && restingSlots.get(id)!==slot)continue;
        const left=Math.max(2,Math.min(width-tw-2,cx-tw/2)),top=cy-th/2;
        if(top<0||top+th>height||crowded(left,top,left+tw,top+th)) continue;
        ctx.globalAlpha=!lit.has(id)&&!selected?(exploring ? .45:many ? .67:.88):1;
        ctx.fillStyle=selected?'#1b3052f5':'#0b152ad9';
        ctx.beginPath();ctx.roundRect(left,top,tw,th,5);ctx.fill();
        ctx.fillStyle=selected?'#ffffff':lit.has(id)?'#e8f1ff':'#b9cbea';
        ctx.fillText(name,left+tw/2,cy+.5);
        const box=[left,top,left+tw,top+th];
        reserve(box);hits.push({id,box});
        if(record)restingSlots.set(id,slot);
        shown++;break;
      }
    }
    ctx.globalAlpha=1;
    if (!points.length) {
      ctx.fillStyle='#d6e3f6';ctx.font='14px "Microsoft YaHei UI",sans-serif';ctx.textAlign='center';
      ctx.fillText(tr('暂无可显示的模组','No mods available'),width/2,height/2);
    }
  }

  let flight=null
  function moveCamera(now){
    if(!flight)return
    const {origin,target,start}=flight
    const t=canAnimate()?Math.min(1,(now-start)/350):1
    const p=t*t*(3-2*t)
    scale=origin.scale+(target.scale-origin.scale)*p
    panX=origin.x+(target.x-origin.x)*p
    panY=origin.y+(target.y-origin.y)*p
    if(t<1)queueDraw();else flight=null
  }
  function centerKnowledge(animate=true) {
    if(isMod||!view||!points.length)return
    pauseIdle()
    const origin={scale,x:panX,y:panY}
    let ids
    if(trace)ids=trace.path?.ids??[trace.start,trace.end]
    else if(depth!=='all')ids=view.ids
    else if(pinned)ids=[...starWalk(view.edges,focus,false,1).dist.keys()]
    const target=ids?framePoints(points,ids,width,height):{scale:1,x:0,y:0}
    flight={origin,target,start:performance.now()-(animate?0:360)}
    moveCamera(performance.now())
    queueDraw()
  }
  function fit(){
    flight=null
    clearGesture();resetIdle();handles=[];hits=[];
    scale=1; panX=0; panY=0;
    if(!isMod)centerKnowledge(false)
    queueDraw();
  }
  function resize(force=false){
    if(!dialog.open||!view)return;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h||(!force && width===w && height===h))return;
    width=w; height=h;
    const ratio=Math.min(2,window.devicePixelRatio || 1);
    canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
    ctx.setTransform(ratio,0,0,ratio,0,0);
    paintSky();loadPose();
    hits=[];
    fit();
  }
  function zoom(factor,x=width/2,y=height/2){
    clearGesture();resetIdle();handles=[];hits=[];
    flight=null
    const next=Math.min(isMod?8:12,Math.max(.4,scale*factor)), k=next/scale;
    panX=(x-width/2)*(1-k)+panX*k;
    panY=(y-height/2)*(1-k)+panY*k;
    scale=next;queueDraw();
  }
  function pointAt(e){
    const box=canvas.getBoundingClientRect();
    return [(e.clientX-box.left)*width/box.width,(e.clientY-box.top)*height/box.height];
  }
  function pick(x,y){
    // Hover can reveal a neighbor label over the pointer. Preserve the
    // original caption target until the pointer leaves its previous bounds.
    if(captionLock) {
      const [l,t,r,b]=captionLock.box
      if(x>=l&&y>=t&&x<=r&&y<=b)return captionLock.id
      captionLock=null
    }
    let match=null,best=Infinity,label=null;
    for(const p of hits) {
      if(p.box){
        const [l,t,r,b]=p.box;
        if(x>=l&&y>=t&&x<=r&&y<=b){label=p.id;if(!isMod)captionLock=p;}
      } else {
        const d=(x-p.x)**2+(y-p.y)**2;
        if(d<=p.r*p.r && d<best){match=p.id;best=d;}
      }
    }
    return !isMod&&label ? label : match??label;
  }
  function pickEdge(x,y,touch){
    if(!isMod)return grabLine(handles,x,y,touch)
    // Project onto the chord, then compare to the exact quadratic at that t.
    // Only the middle of an unambiguous, focused link is a handle.
    const pad=touch?8:4;
    let found=null;
    for (const h of handles) {
      const dx=x-h.start.x,dy=y-h.start.y, u=(dx*h.ux+dy*h.uy)/h.len;
      if(u<.24||u>.76)continue;
      if(Math.abs(-dx*h.uy+dy*h.ux-2*u*(1-u)*h.bend)>pad)continue;
      if(found)return null;
      found=h;
    }
    return found;
  }
  const clampTip=(v,hi)=>Math.max(4,Math.min(hi,v))
  function highlight(id,x,y) {
    if(captionLock?.id!==id)captionLock=null
    hover=id;
    hotEdge=null;
    canvas.style.cursor=id?'pointer':'grab';
    tip.hidden=!id;
    if(id) {
      const relation=view.edges.find(([a,b])=>a===id&&b===focus||a===focus&&b===id);
      let detail='';
      if(relation){
        const [a,b,type,note]=relation;
        detail=isMod ? a+' → '+b+' · '+linkName(type) : linkName(type)+' · '+note;
      }
      tip.textContent=shortLabel(data.nodes.get(id))+(detail?' · '+detail:'');
      tip.style.left=Math.max(4,Math.min(width-tip.offsetWidth-6,x+12))+'px';
      tip.style.top=canvas.offsetTop+(y>tip.offsetHeight+18?y-tip.offsetHeight-13:y+18)+'px';
    }
    queueDraw();
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary || e.button!==0 || drag || !view)return;
    const [x,y]=pointAt(e), touch=e.pointerType==='touch';
    const id=pick(x,y), edge=id?null:pickEdge(x,y,touch);
    clearGesture();flight=null
    if(!isMod && edge)hotEdge=edge.edge
    drag={pointer:e.pointerId,x,y,startX:panX,startY:panY,id,edge,
      threshold:touch?7:4,moved:false};
    canvas.setPointerCapture(e.pointerId);
    canvas.style.cursor='grabbing';queueDraw();
  };
  function moveDrag(x,y){
    const dx=x-drag.x,dy=y-drag.y,distance=Math.hypot(dx,dy);
    if(!drag.moved && distance<=drag.threshold)return;
    drag.moved=true;
    if(drag.id){
      if(!pull)pull=springWeb(drag.id);
      const k=Math.min(1,pull.root.limit/Math.max(1,distance));
      const now=performance.now();
      if(now-pull.changed>=620)pull.last=now;
      const {minX,maxX,minY,maxY}=pull.root;
      pull.dx=Math.max(minX,Math.min(maxX,dx*k));
      pull.dy=Math.max(minY,Math.min(maxY,dy*k));
      pull.changed=now;
    }else if(drag.edge&&!isMod){
      if(!pull)pull=springWeb(null,drag.edge)
      const now=performance.now()
      if(now-pull.changed>=620)pull.last=now
      tugLine(pull,dx,dy)
      pull.changed=now
    }else if(drag.edge){
      const {edge,ux,uy,len}=drag.edge;
      const limit=Math.min(32,len*.16);
      pull={edge,bend:Math.max(-limit,Math.min(limit,dy*ux-dx*uy))};
    }else{
      panX=drag.startX+dx;panY=drag.startY+dy;
    }
    queueDraw();
  }
  canvas.onpointermove=e=>{
    if(!e.isPrimary || !view)return;
    const [x,y]=pointAt(e);
    if(drag){
      if(e.pointerId===drag.pointer)moveDrag(x,y);
      return;
    }
    const id=pick(x,y);
    const edge=id?null:pickEdge(x,y,false)?.edge||null;
    if(!id&&!hover&&edge===hotEdge)return;
    highlight(id,x,y);
    if(!id){
      hotEdge=edge;
      if(hotEdge){
        canvas.style.cursor='move'
        if(!isMod){
          const [a,b,type,note]=hotEdge
          tip.textContent=tr('拖动牵引 · ','Pull link · ')+data.nodes.get(a).label+' → '+data.nodes.get(b).label+' · '+linkName(type)+(note?' · '+note:'')
          tip.hidden=false
          tip.style.left=clampTip(x+12,width-tip.offsetWidth-6)+'px'
          tip.style.top=canvas.offsetTop+clampTip(y+16,height-tip.offsetHeight-6)+'px'
        }
      }
    }
  };
  function finishGesture(e,cancelled){
    if(!drag||drag.pointer!==e.pointerId)return;
    if(!cancelled)moveDrag(...pointAt(e));
    const {moved,id,edge}=drag;
    drag=null;
    if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
    if(pull?.handle&&!cancelled) {
      // Link pulls are transient; do not commit wind or stretch to a pose.
      for(const b of pull.bodies.values()){b.fromX=b.dx;b.fromY=b.dy}
    }else if(pull?.root&&!cancelled)relax(pull);
    if(pull && canAnimate() && !cancelled)settling=performance.now();
    else{pull=null;settling=0;}
    highlight(null);
    if(!cancelled&&!moved&&id) {
      if(trace && (trace.path?.ids??[trace.start,trace.end]).includes(id))readStep(id)
      else select(id)
    }
    else if(!cancelled&&!moved&&!edge&&pinned){if(isMod)setPinned(false);else overview()}
  }
  canvas.onpointerup=e=>finishGesture(e,false);
  canvas.onpointercancel=canvas.onlostpointercapture=e=>finishGesture(e,true);
  canvas.onpointerleave=()=>{if(!drag)highlight(null);};
  canvas.addEventListener('wheel',e=>{
    e.preventDefault();if(!drag)zoom(Math.exp(-Math.max(-260,Math.min(260,e.deltaY))*.0017),...pointAt(e));
  },{passive:false,signal});
  canvas.onkeydown=e=>{
    if(!view?.ids.length||drag||!points.length)return;
    if(e.key.startsWith('Arrow')){
      const dir=['ArrowRight','ArrowDown'].includes(e.key)?1:-1;
      const i=view.ids.indexOf(hover||focus);
      const id=view.ids[(i+dir+view.ids.length)%view.ids.length];
      const p=points.find(p=>p.id===id);
      if(Math.abs(p.x*scale+panX)>width/2-8||Math.abs(p.y*scale+panY)>height/2-8){
        if(isMod)fit()
        else {flight=null;panX=-p.x*scale;panY=-p.y*scale;queueDraw()}
      }
      highlight(id,width/2+p.x*scale+panX+p.windX,height/2+p.y*scale+panY+p.windY);
    }else if(e.key==='Enter'&&hover)select(hover);
    else if(e.key===' '){if(isMod)setPinned(!pinned);else if(pinned)overview();else select(focus)}
    else if(e.key==='+'||e.key==='=')zoom(1.3);
    else if(e.key==='-')zoom(1/1.3);
    else if(e.key==='0')fit();
    else return;
    e.preventDefault();
  };
  canvas.onblur=()=>{if(drag)clearGesture();highlight(null);};
  byId('atlas-minus').onclick=()=>zoom(1/1.35);
  byId('atlas-plus').onclick=()=>zoom(1.35);
  byId('atlas-fit').onclick=fit;
  const observer = window.ResizeObserver && new ResizeObserver(() => resize())
  if (observer) observer.observe(canvas)
  else window.addEventListener('resize', () => resize(), { signal })

  function update(keepCamera=false){
    clearGesture();
    results.hidden=true;search.value='';preview=null;restingSlots.clear();
    if (!isMod) topic.value=''
    byId('atlas-back').disabled=!trail.length;
    each('[data-depth]',button=>button.setAttribute('aria-pressed',String(button.dataset.depth===depth)));
    filter.disabled=depth==='impact';
    if(focus==null) {
      view={ids:[],edges:[]};
      side.replaceChildren(el('p','muted',tr('暂无可显示的模组。','No mods available.')));
      renderSourceToggle();
      byId('atlas-caption').textContent=tr('0 个模组','0 mods');
      resize(true);return;
    }
    view=starView(data,focus,depth,filter.value);
    impactParents=depth==='impact'?starWalk(view.edges,focus,true).parent:null;
    labels.clear();
    for(const [from,to,type] of view.edges){
      if(from===focus || to===focus)labels.set(from===focus?to:from,palette[type]);
    }
    if(isMod)labels.set(focus,'#ffd380');
    const noun = isMod ? tr(' 个模组',' mods') : tr(' 个条目',' entries')
    const caption = view.ids.length+' / '+data.nodes.size+noun+' · '+view.edges.length+
      (isMod ? '' : ' / '+data.edges.length)+tr(' 条关系',' links')
    byId('atlas-caption').textContent = (depth==='impact'?tr('影响链 · ','Impact · '):'') + caption +
      (isMod ? tr(' · 箭头指向声明的目标',' · Arrows point to declared targets') : tr(' · 箭头表示关系方向',' · Arrows show relation direction'))
    renderSide();
    if(!isMod && (keepCamera===true || depth!=='all') && width && height)centerKnowledge()
    else resize(true);
    if(isMod&&pinned&&canAnimate()&&view.edges.length)pulseStart=performance.now();
  }
  function select(id) {
    if(!view || !data?.nodes.has(id))return;
    if(targetFor && id!==targetFor){followPath(targetFor,id);return}
    targetFor=null
    if(id!==focus||trace||!pinned)trail.push({focus,depth,type:filter.value,pinned,trace})
    trace=null
    setPinned(true);
    focus=id;
    if(depth==='impact')depth='1';
    if(filter.value!=='all' && !data.edges.some(([a,b,t])=>t===filter.value&&(a===id||b===id)))filter.value='all';
    update(!isMod && depth==='all');
  }
  byId('atlas-back').onclick=()=>{
    const prev=trail?.pop();
    if(!prev)return;
    focus=prev.focus;depth=prev.depth;filter.value=prev.type;setPinned(prev.pinned);
    targetFor=null;trace=prev.trace??null
    update(!isMod);
  };
  each('[data-depth]',button=>button.onclick=()=>{
    depth=button.dataset.depth
    if(!isMod){
      if(depth==='all'){overview();return}
      trace=targetFor=null
      setPinned(true)
    }
    update(!isMod)
  })
  filter.onchange=()=>{
    if(trace)trace={...trace,path:traceRelation(activeEdges(),trace.start,trace.end)}
    update(!isMod)
  }
  function searchResults(){
    if (!isMod) return browseKnowledge()
    const q=foldName(search.value.trim());
    results.hidden=!q;preview=null;queueDraw();
    if(!q)return;
    const score=n=>foldName(n.id)===q||foldName(n.label)===q?0:
      foldName(n.id).startsWith(q)||foldName(n.label).startsWith(q)?1:2;
    const matches=[...data.nodes.values()].filter(n=>searchable(n).includes(q)).sort((a,b)=>score(a)-score(b));
    if(matches.length&&view.ids.includes(matches[0].id))preview=matches[0].id;
    results.replaceChildren(...matches.slice(0,30).map(n=>nodeRow(n.id,isMod?(n.unmatched?n.files[0]:n.id):linkName(n.type)+' · '+n.id)));
    if(!matches.length)results.append(el('p','muted',tr('未找到匹配项','No matches')));
    if(matches.length>30)results.append(el('p','muted',tr('共 '+matches.length+' 项，继续输入以缩小范围',matches.length+' results, keep typing to narrow the list')));
    results.scrollTop=0;
  }
  search.addEventListener('blur',queueDraw,{signal});
  search.oninput=searchResults;
  search.onfocus=searchResults;
  if (!isMod) search.onclick=()=>{ if (results.hidden) browseKnowledge() }
  byId('atlas-find').onsubmit=e=>{
    e.preventDefault();
    if (!results.hidden) results.querySelector('button[data-node]')?.click();
  };
  byId('atlas-find').onkeydown=e=>{
    if(e.key==='Escape'&&!results.hidden){ targetFor=null; e.preventDefault();e.stopPropagation();results.hidden=true;search.focus();results.hidden=true;queueDraw();return; }
    if(!['ArrowDown','ArrowUp'].includes(e.key)||results.hidden||e.target.tagName==='SELECT')return;
    e.preventDefault();
    const buttons=[...results.querySelectorAll('button')];
    const i=buttons.indexOf(document.activeElement)+(e.key==='ArrowDown'?1:-1);
    (buttons[i]||search).focus();
  };
  function dismissResults(e){
    if(!results.hidden&&!byId('atlas-find').contains(e.target)){results.hidden=true;targetFor=null;queueDraw();}
  }
  dialog.addEventListener('pointerdown', dismissResults, { signal })
  dialog.addEventListener('focusin', dismissResults, { signal })
  // Keep Escape local to the native dialog. Its default action still closes it.
  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') event.stopPropagation()
  }, { signal })
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close()
  }, { signal })
  byId('atlas-close').onclick = () => dialog.close()
  dialog.addEventListener('close', () => {
    if (!dialog.open) callbacks.current.onClose()
  }, { signal })

  // A version switch is a new graph, even if every returned ID also exists
  // in the previous version. Forget old selection, search results and pixels.
  const picker = byId('atlas-version'), refresh = byId('atlas-refresh')
  const status = byId('atlas-state'), caption = byId('atlas-caption')
  const topic = !isMod && el('select','atlas-topic')
  let pending
  function browseKnowledge() {
    if (!data || !view) return
    const matches = findKnowledge(data,search.value,topic.value).filter(n=>n.id!==targetFor)
    const tools = el('div','atlas-browse')
    const total = el('span','muted',tr(matches.length+' 项',matches.length+' results'))
    tools.append(topic, total)
    results.hidden=false
    results.replaceChildren(tools)
    if(targetFor){
      const prompt=el('div','atlas-prompt',tr('选择终点 · 起点：','Choose end · Start: ')+data.nodes.get(targetFor).label)
      prompt.append(routeAction(tr('取消','Cancel'),()=>{targetFor=null;results.hidden=true},'text-link'))
      results.insertBefore(prompt,tools)
    }
    preview=view.ids.includes(matches[0]?.id) ? matches[0].id : null
    queueDraw()
    let offset=0
    const more=el('button','atlas-more',tr('显示更多','Show more'))
    function page() {
      const rows=matches.slice(offset,offset+40).map(n=>nodeRow(n.id,topicName(n.topic,en)+' · '+n.id))
      offset+=rows.length
      more.remove()
      results.append(...rows)
      if (offset<matches.length) results.append(more)
      return rows[0]
    }
    more.onclick=()=>page()?.focus()
    if (matches.length) page()
    else results.append(el('p','muted',tr('此范围内没有匹配项。','No matches in this selection.')))
    results.scrollTop=0
  }
  function configureVersions(selected, versions) {
    const choices = new Set([...(versions || ['1.20.1','1.16.5']),selected])
    picker.replaceChildren(...[...choices].map(v=>new Option('Java '+v,v)))
    picker.value=selected
  }
  function feedback(state, title, detail) {
    const busy = state === 'loading'
    dialog.dataset.graphState=state
    refresh.disabled=busy
    search.disabled=true
    byId('atlas-back').disabled=true
    status.hidden=false
    status.replaceChildren(el('strong','',title))
    status.setAttribute('role',state==='error'?'alert':'status')
    if (detail) status.append(el('p','',detail))
    if (!busy) {
      const retry=el('button','atlas-retry',tr('重新读取','Retry'))
      retry.onclick=()=>loadKnowledge(picker.value)
      status.append(retry)
    }
    const help = el('p','muted',busy
      ? tr('正在读取当前知识发布。','Reading the active release.')
      : state==='error' ? tr('请确认 DSH 与知识库可用，再重新读取。','Check DSH and the knowledge base, then retry.')
      : tr('可在顶部切换到其他 Java 版本。','Choose another Java version above.'))
    side.replaceChildren(help)
    side.parentElement.scrollTop=0
    caption.textContent=title
  }
  async function loadKnowledge(selected, initialQuery) {
    pending?.abort()
    const task = pending = new AbortController()
    clearGesture()
    view=data=focus=pose=preview=impactParents=null
    trace=targetFor=flight=null
    trail=[];points=[];hits=[];handles=[];restingSlots.clear();labels.clear()
    setPinned(false)
    search.value='';results.hidden=true;results.replaceChildren()
    tip.textContent='';filter.replaceChildren();byId('atlas-legend').replaceChildren()
    ctx.clearRect(0,0,canvas.width,canvas.height)
    byId('atlas-scope').title=byId('atlas-scope').textContent=tr('Java 原版','Vanilla Java')+' · '+selected
    feedback('loading',tr('正在读取星图…','Loading map…'))
    const timeout=setTimeout(()=>task.abort('timeout'),20000)
    try {
      const value=await invoke('get_knowledge_atlas',{version:selected}, task.signal)
      if (signal.aborted || pending!==task || !dialog.open) return
      const graph=knowledgeData(value?.graph, selected)
      configureVersions(selected,graph.versions)
      if (!graph.nodes.size) {
        byId('atlas-scope').textContent=byId('atlas-scope').title=graph.releaseId
        feedback('empty',graph.partial ? tr('暂无可显示的完整条目','No usable records')
          : tr('此版本没有知识条目','No records for this version'), graph.reason)
        return
      }
      data=graph
      topic.replaceChildren(new Option(tr('全部领域','All topics'),''),
        ...[...graph.counts].map(([key, count])=>new Option(topicName(key,en)+' · '+count,key)))
      search.disabled=false;refresh.disabled=false;status.hidden=true;status.replaceChildren()
      dialog.dataset.graphState=graph.partial?'partial':'ready'
      open(false,initialQuery)
    } catch (error) {
      if (signal.aborted || pending!==task || !dialog.open) return
      data=view=null
      feedback('error',tr('知识星图读取失败','Could not load the map'), task.signal.reason==='timeout'
        ? tr('连接超时，请重试。','Connection timed out.')
        : error.message==='未知的启动器操作'
        ? tr('当前 DSH 尚未载入新版插件，重启 DSH Web 后再试。','Restart DSH Web to load the updated plugin.')
        : error.message.startsWith('Invalid knowledge') ? tr('返回的知识版本或格式不匹配。','The graph version or format does not match.')
        : error.message)
    } finally {
      clearTimeout(timeout)
      if (pending===task) pending=null
    }
  }

  function open(example = false, text) {
    if (isMod) data = modData(mods?.mods, example)
    const id = isMod ? !example && resolveModQuery(data.nodes, query)
      : text?.trim() ? findKnowledge(data, text)[0]?.id : null
    setPinned(!!id)
    const degree = new Map()
    for (const [from, to] of data.edges) {
      degree.set(from, (degree.get(from) ?? 0) + 1)
      degree.set(to, (degree.get(to) ?? 0) + 1)
    }
    // Prefer a connected starting point even if the pack is only partially covered.
    const hub = [...degree].sort((a, b) => b[1] - a[1])[0]?.[0]
    // Choose an initial detail independently of the global graph.
    const entry = hub
    const start = isMod ? [id, ...['ae2','sophisticatedcore','create'].filter(key=>degree.has(key)),hub] : [id,entry,hub]
    focus = start.find(key => data.nodes.has(key)) || data.nodes.keys().next().value
    depth = !isMod || !data.edges.length ? 'all' : '1'
    trail = []
    let scope
    if (example) scope = tr('示例 · 模组依赖 · 与当前实例无关','mod graph example · Separate from this instance')
    else if (isMod) {
      const matched = data.matched + ' / ' + data.total
      scope = tr('快照匹配 ' + matched + ' 个 JAR', 'Snapshot matched ' + matched + ' JARs') +
        (mods?.truncated ? tr(' · 列表已截断',' · Truncated') : '') + ' · ' + name
    } else {
      const counts = data.partial
        ? data.nodes.size+'/'+data.totalNodes+tr(' 条目 · ',' records · ')+data.edges.length+'/'+data.totalEdges+tr(' 关系',' links')
        : data.nodes.size+tr(' 条目 · ',' records · ')+data.edges.length+tr(' 关系',' links')
      scope = tr('原版 · ','Vanilla · ')+(data.partial?tr('部分数据 · ','Partial · '):'')+counts+' · '+data.releaseId
    }
    byId('atlas-scope').title = byId('atlas-scope').textContent = scope
    const kinds = isMod ? ['required','optional','incompatible'].filter(type => data.edges.some(e => e[2] === type))
      : [...new Set(data.edges.map(e => e[2]))]
    filter.replaceChildren(new Option(tr('全部关系','All relations'),'all'), ...kinds.map(t => new Option(linkName(t), t)))
    const legend = byId('atlas-legend')
    legend.replaceChildren()
    for (const type of isMod ? kinds : new Set([...data.nodes.values()].map(n=>n.type))) {
      const field = el('span','',linkName(type))
      const mark = el('i',type === 'optional' ? 'dash' : '')
      mark.style.setProperty('--c',palette[type] || palette.other)
      field.prepend(mark)
      legend.append(field)
    }
    if (!dialog.open) dialog.showModal()
    byId('atlas-close').focus({ preventScroll: true })
    update()
    const initial=isMod?query:text
    if (!example && initial?.trim() && !id) {
      search.value = initial
      search.focus()
      searchResults()
    }
  }

  reduce?.addEventListener?.('change',motionChanged,{ signal })
  if (isMod) open()
  else {
    topic.setAttribute('aria-label',tr('按领域查找条目','Filter results by topic'))
    topic.onchange=()=>{browseKnowledge();topic.focus({preventScroll:true})}
    const selected=atlasVersion || version || '1.20.1'
    configureVersions(selected)
    picker.onchange=()=>loadKnowledge(picker.value)
    refresh.onclick=()=>loadKnowledge(picker.value)
    if (!dialog.open) dialog.showModal()
    byId('atlas-close').focus({preventScroll:true})
    void loadKnowledge(selected,query)
  }
  return {
    motionChanged,
    dispose() {
      lifetime.abort()
      pending?.abort()
      observer?.disconnect()
      visibilityObserver?.disconnect()
      clearGesture()
      if (drawId) cancelAnimationFrame(drawId)
      drawId = 0
      view = null
      if (dialog.open) dialog.close()
    },
  }
}

export function Atlas({ kind, layouts, instance, mods, query, atlasVersion, motion, onClose, onKnowledge, t }) {
  const root = useRef(null)
  const controller = useRef(null)
  const callbacks = useRef({})
  const name = instance.name || instance.id
  const version = instance.gameVersion
  const en = t?.('overview') === 'Overview'
  const tr = (zh, english) => en ? english : zh
  const isMod = kind === 'mods'

  useLayoutEffect(() => {
    callbacks.current = { motion, onClose, onKnowledge }
  })
  useLayoutEffect(() => {
    const viewer = setupAtlas(root.current, { kind, layouts, name, version, atlasVersion, mods, query, en, callbacks })
    controller.current = viewer
    return () => { viewer.dispose(); controller.current = null }
  }, [kind, layouts, instance.id, name, version, atlasVersion, mods, query, en])
  useLayoutEffect(() => { controller.current?.motionChanged() }, [motion])

  return (
    <dialog className="mcl-atlas" ref={root} id="mcl-atlas" aria-labelledby="mcl-atlas-title">
      <style>{css}</style>
      <header className="atlas-bar">
        <div className="atlas-heading">
          <svg className="ic" aria-hidden="true" viewBox="0 0 24 24">
            <path d="m5 7 7 9 7-11M6 6l11-1m-4 12 6 2" />
            <circle cx="4" cy="6" r="2.4" /><circle cx="19" cy="5" r="2.4" />
            <circle cx="12" cy="17" r="2.6" /><circle cx="20" cy="19" r="1.7" />
          </svg>
          <div>
            <h2 id="mcl-atlas-title">{isMod ? tr('模组依赖星图','Mod dependencies') : tr('知识星图','Knowledge map')}</h2>
            <div className="small muted" id="mcl-atlas-scope" />
          </div>
        </div>
        <div className="atlas-tools">
          {!isMod && <>
            <select id="mcl-atlas-version" aria-label={tr('原版知识版本','Vanilla Java version')} />
            <button id="mcl-atlas-refresh" type="button" className="btn"
              aria-label={tr('重新读取知识发布','Reload active release')} title={tr('重新读取知识发布','Reload active release')}>↻</button>
          </>}
          <button type="button" className="btn" id="mcl-atlas-back" aria-label={tr('返回上一个节点','Previous node')} title={tr('返回上一个节点','Previous node')}>←</button>
          <form id="mcl-atlas-find" role="search">
            <svg className="ic" aria-hidden="true" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg>
            <input id="mcl-atlas-query" type="search" aria-label={tr('搜索星图节点','Search map')}
              placeholder={isMod ? tr('搜索模组名或 ID','Find a mod or ID') : tr('搜索或按领域浏览','Search or browse topics')} autoComplete="off" />
            <div id="mcl-atlas-results" hidden />
          </form>
          <button type="button" id="mcl-atlas-close" className="btn btn-quiet btn-icon" aria-label={tr('关闭星图','Close map')} title={tr('关闭星图 (Esc)','Close map (Esc)')}>×</button>
        </div>
      </header>
      <div className="atlas-content">
        <div className="sky-map">
          <canvas id="mcl-atlas-sky" aria-hidden="true" />
          <div className="map-tools">
            <div id="mcl-atlas-depth" role="group" aria-label={tr('星图范围','Map range')}>
              <button type="button" data-depth="1">{tr('直接关联','Direct')}</button>
              <button type="button" data-depth="2">{tr('两步关联','Two hops')}</button>
              <button type="button" data-depth="all">{tr('全图','All')}</button>
            </div>
            <div className="atlas-relation"><select id="mcl-atlas-filter" aria-label={tr('关系类型','Relation type')} /></div>
          </div>
          <canvas id="mcl-atlas-canvas" tabIndex={0} aria-describedby="mcl-atlas-caption" aria-label={tr(
            '关系图。点节点选中，点空白取消选中。拖动节点调整布局，拉动高亮连线后松手回弹。拖空白平移，滚轮缩放。方向键选点，回车聚焦。',
            'Drag nodes to rearrange, pull highlighted links to bend them. Pan by dragging the background. Scroll to zoom. Arrow keys highlight nodes. Enter focuses a node.')} />
          <div id="mcl-atlas-tip" hidden />
          {!isMod && <div id="mcl-atlas-state" hidden />}
          <div className="map-foot">
            <div id="mcl-atlas-legend" />
            <div className="map-zoom">
              <button type="button" id="mcl-atlas-minus" aria-label={tr('缩小星图','Zoom out')}>−</button>
              <button type="button" id="mcl-atlas-fit" title={tr('自动适配并居中','Fit and center')} aria-label={tr('适配视角，保留布局','Fit without changing layout')}>{tr('适配','Fit')}</button>
              <button type="button" id="mcl-atlas-plus" aria-label={tr('放大星图','Zoom in')}>＋</button>
              <button type="button" id="mcl-atlas-reset">{tr('重置布局','Reset layout')}</button>
            </div>
          </div>
        </div>
        <aside className="atlas-rail" aria-label={tr('星图详情','Map details')}>
          <div id="mcl-atlas-inspect" />
        </aside>
      </div>
      <footer className="atlas-info small muted">
        <span id="mcl-atlas-caption" role="status" />
        <span>{isMod ? tr('点空白取消选中 · 拖节点重排 · 拖空白平移 · 滚轮缩放','Click background to deselect · Drag to move · Scroll to zoom') :
          tr('拖星点重排 · 拉连线回弹 · 距离不表示关联强弱','Drag stars · Pull links · Distance is not a weight')}</span>
      </footer>
    </dialog>
  )
}
