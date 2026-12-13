// Interaction geometry only. None of these values are graph attributes.
const clamp=(x,lo,hi)=>Math.min(hi,Math.max(lo,x))

// Smooth, independently paced currents. Camera scale never multiplies drift;
// the map, captions and saved layout keep their original world coordinates.
export function driftKnowledge(points, time, width, scale, reading) {
  const gain=Math.min(1,time/.85)
  const radius=(reading?1.45:points.length>100?3.65:5.8)*
    Math.min(1,width/575,scale)*gain*gain*(3-2*gain)
  for(const p of points) {
    const a=p.wave+time*(.65+.105*p.tempo)
    const b=p.tempo-time*(.49+.06*p.wave)
    p.windX=radius*(.72*Math.cos(a)+.28*Math.cos(b))
    p.windY=radius*(.72*Math.sin(a)+.28*Math.sin(b))
  }
}

// One physical joint per pair; incoming, outgoing and parallel records
// remain intact for display. No proximity edges, and no idle graph solves.
export function tensionNeighborhood(edges, seeds) {
  const adjacency=new Map()
  const connect=(a,b)=>{
    if(!adjacency.has(a))adjacency.set(a,new Set())
    adjacency.get(a).add(b)
  }
  for(const [a,b] of edges) {
    connect(a,b)
    connect(b,a)
  }
  const queue=[...new Set(seeds)], dist=new Map(queue.map(id=>[id,0]))
  for(const id of queue){
    const hop=dist.get(id)+1
    if(hop>4)break
    for(const other of adjacency.get(id)??[]) {
      if(dist.has(other))continue
      dist.set(other,hop)
      queue.push(other)
      if(queue.length>=96)return {queue,dist,adjacency}
    }
  }
  return {queue,dist,adjacency}
}

// For an unpulled quadratic the control point lies over the chord's
// midpoint, so the projection gives its exact parameter. Leave ambiguous
// intersections for panning. A focused path wins over the dim background.
export function grabLine(handles,x,y,touch) {
  let best=null, distance=Infinity, next=Infinity
  for(const h of handles) {
    const dx=x-h.start.x,dy=y-h.start.y, t=(dx*h.ux+dy*h.uy)/h.len
    if(t<.23||t>.77)continue
    const d=Math.abs(-dx*h.uy+dy*h.ux-2*t*(1-t)*h.bend)
    if(d>(touch?(h.active?9:5):(h.active?5:2.75)))continue
    if(d<distance){
      next=distance
      distance=d
      best={...h,t}
    }else next=Math.min(next,d)
  }
  return next-distance<.9?null:best
}

// A pull on the span transfers part of the hand's travel to each end,
// with more displacement on the nearer end. Both ends drive their shells.
export function tugLine(web,dx,dy) {
  const {handle:{t,len},roots}=web
  const limit=Math.min(112,Math.max(40,.57*len))
  const k=Math.min(1,limit/Math.max(.01,Math.hypot(dx,dy)))
  web.dx=k*dx
  web.dy=k*dy
  roots.forEach((b,i)=>{
    const transfer=.21+.34*(i?t:1-t)
    b.dx=clamp(transfer*web.dx,b.minX,b.maxX)
    b.dy=clamp(transfer*web.dy,b.minY,b.maxY)
  })
}

// Solve the quadratic for the control point that passes through the
// captured point plus the pointer's displacement, including axial pulls.
export function pulledControl(web,start,end,ease) {
  const h=web.handle, t=h.t, s=1-t
  const x=s*h.start.x+t*h.end.x-2*s*t*h.uy*h.bend
  const y=s*h.start.y+t*h.end.y+2*s*t*h.ux*h.bend
  return [(x+web.dx*ease-s*s*start.x-t*t*end.x)/(2*s*t),
          (y+web.dy*ease-s*s*start.y-t*t*end.y)/(2*s*t)]
}

// Damped return with a small, finite overshoot. Each subsequent shell
// settles a little later. The final frame is exactly the saved position.
export function rebound(elapsed,hop=0) {
  const delay=Math.min(90,hop*22)
  const t=clamp((elapsed-delay)/(570-delay),0,1)
  return Math.cos(t*10.7)*Math.exp(-5.8*t)*(1-t*t)
}

export function springStep(web,instant){
  for(const b of web.followers){
    let tx=0,ty=0;
    for(const {peer,ux,uy,weight} of b.links){
      const axis=.25*(ux*peer.dx+uy*peer.dy);
      tx+=weight*(.43*peer.dx+ux*axis);
      ty+=weight*(.43*peer.dy+uy*axis);
    }
    // Attenuate only the movement transmitted while the pointer is down.
    // On release the group solver replaces this transient preview.
    if(instant){
      b.dx=tx;b.dy=ty;b.vx=b.vy=0;
    }else{
      b.vx+=(1156*(tx-b.dx)-54*b.vx)/120;
      b.vy+=(1156*(ty-b.dy)-54*b.vy)/120;
      b.dx+=b.vx/120;b.dy+=b.vy/120;
    }
    const d=Math.hypot(b.dx,b.dy);
    if(d>b.limit){b.dx*=b.limit/d;b.dy*=b.limit/d;b.vx=b.vy=0;}
    b.dx=Math.max(b.minX,Math.min(b.maxX,b.dx));
    b.dy=Math.max(b.minY,Math.min(b.maxY,b.dy));
  }
}
