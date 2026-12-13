// The renderer positions stars. Only the active release supplies links.
const topics = {
  world: ['世界与维度', 'Worlds'], block: ['方块与环境', 'Blocks'], item: ['物品与库存', 'Items'],
  mob: ['生物与生态', 'Mobs'], player: ['玩家与生存', 'Survival'], entities: ['非生物实体', 'Entities'],
  progression: ['探索与进度', 'Progression'], transport: ['交通与导航', 'Transport'],
  encounter: ['事件与遭遇', 'Encounters'], technical: ['技术系统', 'Technical'],
  client: ['客户端', 'Client'], agriculture: ['种植与养殖', 'Farming'],
  processing: ['合成与加工', 'Processing'], redstone: ['红石与自动化', 'Redstone'],
  ores: ['矿石与采掘', 'Mining'], other: ['其他', 'Other'],
}

export const relations = {
  REFERENCES: ['关联','References'], AFFECTS: ['影响','Affects'], UTILIZES: ['使用','Uses'],
  TRIGGERS: ['触发','Triggers'], REQUIRES: ['需要','Requires'], PRODUCES: ['产生','Produces'],
  PART_OF: ['属于','Part of'], IS_A: ['是一种','Is a'], HAS_MECHANISM: ['具有机制','Has mechanic'],
  CONFLICTS_WITH: ['冲突','Conflicts with'],
}
export const topicName = (key, en) => (topics[key] ?? topics.other)[en ? 1 : 0]
export const normalize = value => value.toLowerCase().replace(/[\s_·-]+/g, '')

function topicOf(id) {
  const key = id.split('.')[1] ?? ''
  if (key.endsWith('_ore')) return 'ores'
  if (key === 'furnace_fuel') return 'processing'
  if (key === 'hopper') return 'redstone'
  return Object.hasOwn(topics, key) ? key : 'other'
}

const text = v => typeof v === 'string' && v.trim().length > 0
const stringList = values => Array.isArray(values) && values.every(text)
const count = n => Number.isSafeInteger(n) && n >= 0

export function knowledgeData(graph, version) {
  if (!graph || graph.scope?.edition !== 'java' || graph.scope.version !== version ||
    graph.scope.mod_environment !== 'vanilla' || !text(graph.releaseId) ||
    !stringList(graph.versions) || !['ok','partial','empty'].includes(graph.status) ||
    !Array.isArray(graph.nodes) || !Array.isArray(graph.edges) ||
    !count(graph.totalNodes) || !count(graph.totalEdges) ||
    (graph.status === 'empty' && (graph.nodes.length || graph.edges.length))) {
    throw new Error('Invalid knowledge graph scope or format')
  }
  const nodes = new Map(), edges = [], ids = new Set(), counts = new Map()
  for (const row of graph.nodes) {
    if (!text(row?.id) || !text(row.title) || !text(row.kind) || nodes.has(row.id) ||
      !stringList(row.aliases) || !stringList(row.sourceRefs) || !stringList(row.entityRefs) ||
      typeof row.content !== 'string' || typeof row.summary !== 'string') {
      throw new Error('Invalid knowledge node')
    }
    const topic = topicOf(row.id)
    counts.set(topic, (counts.get(topic) ?? 0) + 1)
    const names = [row.title, row.id, ...row.aliases].map(normalize)
    const body = normalize([row.summary, row.content, ...row.entityRefs, ...row.sourceRefs].join('\n'))
    nodes.set(row.id, { ...row, label: row.title, type: row.kind, topic, names, body })
  }
  let omitted = 0
  for (const row of graph.edges) {
    if (!text(row?.id) || ids.has(row.id) || !text(row.relation) ||
      !nodes.has(row.source) || !nodes.has(row.target) ||
      typeof row.condition !== 'string' || !stringList(row.sourceRefs)) {
      omitted++
      continue
    }
    ids.add(row.id)
    // Preserve direction and parallel relations. The last slot holds the evidence metadata.
    edges.push([row.source, row.target, row.relation, row.condition, row])
  }
  const partial = !!graph.partial || graph.status === 'partial' || omitted > 0 ||
    graph.totalNodes !== nodes.size || graph.totalEdges !== edges.length
  return { nodes, edges, counts, version, partial, omitted, releaseId:graph.releaseId,
    totalNodes:graph.totalNodes, totalEdges:graph.totalEdges, versions:graph.versions,
    reason:typeof graph.reason === 'string' ? graph.reason : '' }
}

export function findKnowledge(data, raw, topic = '') {
  const q = normalize(raw.trim().replace(/^node:/i, ''))
  const groups = [[], [], [], []]
  for (const node of data.nodes.values()) {
    if (topic && topic !== node.topic) continue
    if (!q || node.names.includes(q)) groups[0].push(node)
    else if (node.names.some(s => s.startsWith(q))) groups[1].push(node)
    else if (node.names.some(s => s.includes(q))) groups[2].push(node)
    else if (node.body.includes(q)) groups[3].push(node)
  }
  return groups.flat()
}

// One spatial field for the entire active graph. Categories are search
// metadata only. Every distinct linked pair uses the same layout spring;
// directed/multiple links remain intact in the graph shown by the renderer.
export function placeOverview(data, width, height, degree) {
  const hash=id=>{
    let value=2166136261
    for(const c of id) value=Math.imul(value^c.codePointAt(0),16777619)
    return value>>>0
  }
  const ids=[...data.nodes.keys()].map(id=>({id,hash:hash(id)}))
    .sort((a,b)=>a.hash-b.hash || (a.id<b.id?-1:a.id>b.id?1:0))
  const n=ids.length
  if(!n) return []
  if(n===1) return [{id:ids[0].id,deg:degree.get(ids[0].id)??0,x:0,y:0,dx:0,dy:0}]
  const aspect=Math.max(.65,Math.min(1.8,width/Math.max(1,height)))
  const stretch=Math.sqrt(aspect), radius=Math.sqrt(n)*.69
  const rx=radius*stretch, ry=radius/stretch
  const points=ids.map(({id},i)=>{
    const angle=i*2.399963229728653+.31, r=Math.sqrt((i+.5)/n)
    return {id,deg:degree.get(id)??0,x:Math.cos(angle)*r*rx,y:Math.sin(angle)*r*ry,dx:0,dy:0}
  })
  const index=new Map(points.map(({id},i)=>[id,i]))
  const pairs=new Set(), links=[]
  for(const [from,to] of data.edges){
    const a=index.get(from), b=index.get(to)
    if(a==null||b==null||a===b)continue
    const key=Math.min(a,b)*n+Math.max(a,b)
    if(!pairs.has(key)){pairs.add(key);links.push([points[a],points[b]])}
  }
  const rounds=n>1600?36:105
  const limit=(x,lo,hi)=>Math.max(lo,Math.min(hi,x))
  for(let step=0;step<rounds;step++){
    // Near-field collision forces alone suffice for readability. All
    // components share this same field and are never assigned their own cells.
    const cells=new Map(), delta=1.65
    for(let i=0;i<n;i++){
      const a=points[i], gx=Math.floor(a.x/delta), gy=Math.floor(a.y/delta)
      for(let x=gx-1;x<=gx+1;x++)for(let y=gy-1;y<=gy+1;y++){
        for(const b of cells.get(x*65536+y)??[]){
          const vx=a.x-b.x, vy=a.y-b.y, d2=vx*vx+vy*vy
          if(d2>=delta*delta) continue
          const d=Math.sqrt(d2)
          const f=.42*(delta-d)
          const ux=d>1e-6?vx/d:1, uy=d>1e-6?vy/d:0
          a.dx+=ux*f;a.dy+=uy*f;b.dx-=ux*f;b.dy-=uy*f
        }
      }
      const key=gx*65536+gy, cell=cells.get(key)
      if(cell)cell.push(a);else cells.set(key,[a])
    }
    for(const [a,b] of links){
      const vx=b.x-a.x,vy=b.y-a.y,d=Math.hypot(vx,vy)
      if(d<1e-6)continue
      const f=.25*limit(d-1.5,-1.5,3.7)/d
      a.dx+=vx*f;a.dy+=vy*f;b.dx-=vx*f;b.dy-=vy*f
    }
    const speed=.84*(1-step/rounds)+.10
    for(const p of points){
      const radial=Math.hypot(p.x/rx,p.y/ry)
      // One permissive boundary encloses even nodes with no recorded edge.
      const pull=.0017+.13*Math.max(0,radial-1)
      p.dx-=p.x*pull;p.dy-=p.y*pull
      const k=Math.min(1,speed/Math.max(.001,Math.hypot(p.dx,p.dy)))
      p.x+=p.dx*k;p.y+=p.dy*k;p.dx=p.dy=0
    }
  }
  // Equalize radial crowding in one shared field. This is a monotone camera
  // projection, not a change to connectivity or to relative relationship strength.
  const radial=p=>Math.hypot(p.x/rx,p.y/ry)
  const ordered=points.slice().sort((a,b)=>radial(a)-radial(b))
  ordered.forEach((p,i)=>{
    const factor=.27+.73*Math.sqrt((i+.5)/n)/Math.max(.0001,radial(p))
    p.x*=factor; p.y*=factor
  })
  const gap=1.04
  for(let pass=0;pass<12;pass++){
    const buffers=new Map()
    for(const a of points){
      const gx=Math.floor(a.x/gap),gy=Math.floor(a.y/gap)
      for(let x=gx-1;x<=gx+1;x++)for(let y=gy-1;y<=gy+1;y++){
        const near=buffers.get(x*65536+y)
        if(!near) continue
        for(const b of near) {
          const dx=a.x-b.x,dy=a.y-b.y,d=dx*dx+dy*dy
          if (d>=gap*gap) continue
          const move=.49*(gap/Math.sqrt(d||1e-6)-1)
          a.x+=dx*move;a.y+=dy*move;b.x-=dx*move;b.y-=dy*move
        }
      }
      const k=gx*65536+gy
      if(buffers.has(k))buffers.get(k).push(a)
      else buffers.set(k,[a])
    }
  }
  let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity
  for(const p of points){left=Math.min(left,p.x);right=Math.max(right,p.x);top=Math.min(top,p.y);bottom=Math.max(bottom,p.y)}
  const scale=Math.min(width*.91/Math.max(1,right-left),height*.86/Math.max(1,bottom-top))
  const scaleX=Math.min(scale*1.32,width*.91/Math.max(1,right-left))
  for(const p of points){
    p.x=(p.x-(left+right)*.5)*scaleX
    p.y=(p.y-(top+bottom)*.5)*scale
  }
  return points
}

// Traversal may follow an incoming link. Its arrow and condition always come
// from that original record. A route never joins two disconnected components.
function neighbors(edges) {
  const index=new Map()
  function add(id,to,edge) {
    if(!index.has(id))index.set(id,[])
    index.get(id).push({to,edge})
  }
  for(const edge of edges) {
    add(edge[0],edge[1],edge)
    add(edge[1],edge[0],edge)
  }
  return index
}

export function traceRelation(edges, start, end) {
  if(start===end) return {ids:[start],edges:[]}
  const index=neighbors(edges), previous=new Map([[start,null]]), queue=[start]
  for(const id of queue) {
    for(const step of index.get(id)??[]) {
      if(previous.has(step.to))continue
      previous.set(step.to,{id,edge:step.edge})
      if(step.to===end) {
        const ids=[end], chain=[]
        for(let p=previous.get(end);p;p=previous.get(p.id)) {
          ids.push(p.id)
          chain.push(p.edge)
        }
        return {ids:ids.reverse(),edges:chain.reverse()}
      }
      queue.push(step.to)
    }
  }
  return null
}

// Example walks are actual two-link paths. Topics guide which examples are
// shown, never how coordinates, reachability, or shortest paths are computed.
export function exampleWalks(data, edges) {
  const index=neighbors(edges), used=new Set(), examples=[]
  const hubs=[...index.keys()].sort((a,b)=>index.get(b).length-index.get(a).length)
  const topic=id=>data.nodes.get(id).topic
  for(const crossOnly of [true,false]) for(const start of hubs) {
    if(used.has(topic(start))) continue
    const direct=new Set(index.get(start).map(s=>s.to))
    outer:for(const {to:mid} of index.get(start)) {
      for(const {to:end} of index.get(mid)??[]) {
        if(start===end||direct.has(end)||(crossOnly && topic(start)===topic(end)))continue
        const path=traceRelation(edges,start,end)
        examples.push(path)
        used.add(topic(start))
        break outer
      }
    }
    if(examples.length===3) return examples
  }
  return examples
}

export function framePoints(points, ids, w, h) {
  const wanted=new Set(ids)
  let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity
  for(const p of points) if(wanted.has(p.id)) {
    left=Math.min(left,p.x);right=Math.max(right,p.x)
    top=Math.min(top,p.y);bottom=Math.max(bottom,p.y)
  }
  if(!Number.isFinite(left))return {scale:1,x:0,y:0}
  const scale=Math.max(.65, Math.min(w<500?8:6,
    w*.72/Math.max(1,right-left), h*.68/Math.max(1,bottom-top)))
  return {scale,x:-(left+right)*scale/2,y:-(top+bottom)*scale/2}
}
