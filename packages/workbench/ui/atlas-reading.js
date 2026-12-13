// Screen-space reading layer. The overview, focused neighborhood and path
// share the same points; only the camera and visible annotations change.
import { pulledControl } from './atlas-motion.js'

const mono = '"Segoe UI","Microsoft YaHei UI",sans-serif'
const clamp=(x,low,high)=>Math.max(low,Math.min(high,x))

export function drawKnowledge(ctx, {
  data, view, points, focus, pinned, depth, hover, preview, trace, width, height,
  scale, panX, panY, pull, ease, hotEdge, hits, handles, linkName, annotations,
}) {
  const local=depth!=='all', field=new Set(view.ids)
  const reading=!!trace||local||pinned
  const highlight=hover||preview||pull?.id
  const held=pull?.edge??hotEdge
  const replay=annotations?.badges
  const center=trace?null:reading?focus:highlight
  const path=new Set(trace?.path?.edges??[])
  const pathIds=trace ? trace.path?.ids??[trace.start,trace.end] : []
  const order=new Map(pathIds.map((id,i)=>[id,i+1]))
  const primary=new Set(pathIds)
  if(center)primary.add(center)
  const secondary=new Set()
  const degrees=new Map(), emphasized=new Set()
  const count=id=>degrees.set(id,(degrees.get(id)??0)+1)
  for(const edge of view.edges){
    const [a,b]=edge
    count(a);count(b)
    if(edge===held||(trace ? path.has(edge) : a===center||b===center)){
      emphasized.add(edge)
      primary.add(a);primary.add(b)
    }
  }
  if(local&&!trace) for(const id of view.ids) if(!primary.has(id)) secondary.add(id)
  const narrow=width<500, small=data.nodes.size<=36
  const overview=!reading&&!highlight&&!held
  const lens=reading||highlight||held
  const stars=new Map(), visible=[], ink=[], captions=[]
  const focused=id=>id===center||order.has(id)||id===highlight
  const addDot=(x,y,r)=>{
    ctx.beginPath()
    ctx.arc(x,y,r,0,2*Math.PI)
    ctx.fill()
  }
  for(const p of points) {
    const body=pull?.bodies?.get(p.id)
    const x=width*.5+panX+p.x*scale+(p.windX??0)+(body?.dx??0)
    const y=height*.5+panY+p.y*scale+(p.windY??0)+(body?.dy??0)
    const degree=degrees.get(p.id)??0
    const active=primary.has(p.id), chosen=focused(p.id)
    const r=chosen?(p.id===center?7:5.4):active?4.3:secondary.has(p.id)?3.3:
      small?4:clamp((narrow?1.12:1.4)+Math.min(5,degree)*.21+Math.log2(Math.max(1,scale))*.55,1,4.2)
    const star={id:p.id,x,y,r,degree,chosen,active}
    stars.set(p.id,star)
    if(x<-8||x>width+8||y<-8||y>height+8) continue
    visible.push(star)
    if(field.has(p.id))hits.push({id:p.id,x,y,r:Math.max(r+3,narrow?7:5)})
  }

  // Pick spatially separated real hubs. In a closer view label additional
  // nearby records, including isolated ones. No grouping by topic or text.
  const priority=s=>s.id===highlight?5:s.id===center?4:s.active?3:secondary.has(s.id)?2:1
  visible.sort((a,b)=>priority(b)-priority(a)||b.degree-a.degree)
  const anchors=[]
  if(replay) {
    for(const id of annotations.anchors)stars.get(id).anchor=true
  }else if(overview){
    const budget=small?36:Math.min(28,Math.round((narrow?3:7)*Math.max(1,scale)))
    for(const star of visible) {
      if(anchors.length>=budget)break
      if(!small && scale<1.6 && star.degree<2)continue
      if(!small && anchors.some(p=>Math.hypot((p.x-star.x)/(narrow?144:215),(p.y-star.y)/(narrow?95:135))<1/Math.sqrt(Math.max(1,scale))))continue
      anchors.push(star)
      star.anchor=true
    }
  }
  ctx.save()
  ctx.lineCap='round'
  // Real edges remain individually navigable. At overview scale thin the
  // background instead of adding decorative links or inferred shortcuts.
  const relations=[], segments=[]
  for(const pass of [false,true]) for(const edge of view.edges) {
    const [a,b,kind]=edge, active=emphasized.has(edge)
    if(active!==pass)continue
    const start=stars.get(a),end=stars.get(b)
    if(!start||!end)continue
    if(Math.max(start.x,end.x)<-25||Math.min(start.x,end.x)>width+25||
       Math.max(start.y,end.y)<-25||Math.min(start.y,end.y)>height+25)continue
    const dx=end.x-start.x,dy=end.y-start.y,len=Math.hypot(dx,dy)
    if(len<1)continue
    const ux=dx/len,uy=dy/len, tugged=pull?.edge===edge
    const bend=Math.min(22,len*.075)
    let mx=(start.x+end.x)/2-uy*bend,my=(start.y+end.y)/2+ux*bend
    if(tugged)[mx,my]=pulledControl(pull,start,end,ease)
    const pointed=active&&(a===highlight||b===highlight||edge===hotEdge||tugged)
    const color=pointed?'#ffedb7':trace&&active?'#ffd783':active?'#82e5f8':'#8bcaf7'
    // Grabbable middle spans in the full view; after focus, restrict the
    // gesture to readable links instead of accidentally moving the backdrop.
    if(!tugged && (active||!reading||local)&&len>=(active?32:44)) {
      handles.push({edge,start,end,ux,uy,len,bend,active})
    }
    ctx.globalAlpha=active ? .98 : local ? .52 : lens ? .075 : small ? .65 : Math.min(.45,.255*Math.sqrt(scale))
    ctx.strokeStyle=ctx.fillStyle=color
    ctx.lineWidth=active?(pointed?2.8:trace?2.35:1.8):local?1.25:small?1.35:.77
    ctx.beginPath();ctx.moveTo(start.x,start.y);ctx.quadraticCurveTo(mx,my,end.x,end.y);ctx.stroke()
    if(edge===held) {
      // A twin tick marks the grip, distinct from both stars and arrows.
      const t=tugged?pull.handle.t:.5, s=1-t
      const x=s*s*start.x+2*t*s*mx+t*t*end.x, y=s*s*start.y+2*t*s*my+t*t*end.y
      ctx.save()
      ctx.translate(x,y)
      ctx.rotate(Math.atan2(s*(my-start.y)+t*(end.y-my),s*(mx-start.x)+t*(end.x-mx)))
      ctx.lineWidth=1.65
      ctx.beginPath();ctx.moveTo(-2,-4);ctx.lineTo(-2,4);ctx.moveTo(2,-4);ctx.lineTo(2,4);ctx.stroke()
      ctx.restore()
      ink.push([x-7,y-7,x+7,y+7])
    }
    if((active||local||small||overview&&scale>=2.1)&&len>17) {
      const t=.62,s=1-t
      const x=s*s*start.x+2*t*s*mx+t*t*end.x,y=s*s*start.y+2*t*s*my+t*t*end.y
      const angle=Math.atan2(s*(my-start.y)+t*(end.y-my),s*(mx-start.x)+t*(end.x-mx))
      ctx.save();ctx.translate(x,y);ctx.rotate(angle)
      const size=active&&len>40?5:3
      ctx.beginPath();ctx.moveTo(size,0);ctx.lineTo(-size,-size*.78);ctx.lineTo(-size,size*.78);ctx.fill();ctx.restore()
      if(active && !replay) {
        // Keep real arrowheads visible. Prefer leader labels that cross
        // the fewest visible segments, even when a hub has many neighbors.
        ink.push([x-size,y-size,x+size,y+size])
        const steps=Math.min(90,Math.ceil(len/10))
        for(let k=1;k<steps;k++){
          const t=k/steps, s=1-t
          segments.push([s*s*start.x+2*t*s*mx+t*t*end.x,s*s*start.y+2*t*s*my+t*t*end.y])
        }
      }
      if(active && !replay && len>62)relations.push({x:start.x*.36+mx*.48+end.x*.16,y:start.y*.36+my*.48+end.y*.16,kind,color,ux,uy})
    }
  }

  for(let i=visible.length-1;i>=0;i--){
    const p=visible[i], {id,x,y,chosen,active,anchor}=p
    const main=chosen||active||anchor
    const entity=data.nodes.get(id).type==='entity'
    const color=trace&&active?'#ffce78':chosen?'#fce4ae':entity?'#ffca79':main?'#87ebff':'#83d5ed'
    const r=anchor&&!small?p.r+1.55:p.r
    ctx.globalAlpha=main ? 1 : secondary.has(id) ? .83 : lens ? .16 : p.degree ? .85 : .56
    if(main) {
      const radius=r*(chosen?4.8:3.9)
      const glow=ctx.createRadialGradient(x,y,0,x,y,radius)
      glow.addColorStop(0,color+'a4');glow.addColorStop(1,color+'00')
      ctx.fillStyle=glow;addDot(x,y,radius)
    }
    ctx.fillStyle=color;addDot(x,y,r)
    if(main||r>2.7){ctx.fillStyle='#efffff';addDot(x,y,r*.48)}
    if(chosen) {
      ctx.strokeStyle=trace&&id===focus?'#fff':color;ctx.lineWidth=trace&&id===focus?2.6:1.25;ctx.beginPath();ctx.arc(x,y,r+4,0,2*Math.PI);ctx.stroke()
    }
    if(main||secondary.has(id)) {
      const pad=r+(chosen?6:2)
      ink.push([x-pad,y-pad,x+pad,y+pad])
    }
  }

  // Background points may sit behind a caption; active points never do.
  // Reserve arrows and labels on the same screen grid, not in graph space.
  ctx.globalAlpha=1
  const free=([l,t,r,b])=>l>=2&&t>=2&&r<=width-2&&b<=height-2&&
    !ink.some(([x,y,u,v])=>x<r+2&&y<b+2&&u>l-2&&v>t-2)
  const badges=[]
  const badge=(box,bg,fg,txt,font,stroke)=>{
    if(annotations&&!replay)badges.push([box,bg,fg,txt,font,stroke])
    const [l,t,r,b]=box
    ctx.fillStyle=bg;ctx.beginPath();ctx.roundRect(l,t,r-l,b-t,6);ctx.fill()
    if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=1;ctx.stroke()}
    ctx.font=font;ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=fg
    ctx.fillText(txt,(l+r)/2,(t+b)/2+.5)
    ink.push(box)
  }
  // Cache screen-space text only while the camera is stationary. Rendering
  // and pointer picking still use the moving geometry on each idle tick.
  if(replay) {
    for(const args of replay)badge(...args)
    captions.push(...annotations.captions)
  }
  let placed=0
  if(!replay)for(const p of visible) {
    if(!p.chosen&&!p.active&&!p.anchor&&!secondary.has(p.id))continue
    if(secondary.has(p.id)&&placed>(narrow?9:22))continue
    const {id,x,y}=p, chosen=p.chosen
    const font=(chosen?'600 ':p.anchor?'500 ':'')+(chosen&&!narrow?14:12)+'px '+mono
    const title=data.nodes.get(id).label
    const prefix=order.has(id)?order.get(id)+' · ':''
    ctx.font=font
    const max=Math.min(width-24,narrow?(chosen?216:146):chosen?288:192)
    const h=chosen?25:22, gap=p.r+(chosen?9:6)
    for(const room of [max, Math.min(max,105),54]){
      let name=prefix+title
      if(ctx.measureText(name).width>room){
        while(name.length>2&&ctx.measureText(name+'…').width>room)name=name.slice(0,-1)
        name+='…'
      }
      const w=Math.ceil(ctx.measureText(name).width)+14
      const dirs=[[0,1],[0,-1],[1,0],[-1,0],[1,-1],[-1,-1],[1,1],[-1,1]]
      const hub=stars.get(center)
      if(hub&&!chosen) dirs.sort((a,b)=>(b[0]-a[0])*(x-hub.x)+(b[1]-a[1])*(y-hub.y))
      let best=null, crossings=Infinity
      for(const [u,v] of dirs){
        const l=clamp(x+u*(gap+w/2)-w/2,3,width-w-3)
        const t=y+v*(gap+h/2)-h/2
        const box=[l,t,l+w,t+h]
        if(!free(box))continue
        let count=0
        for(const [sx,sy] of segments)if(sx>l && sx<l+w && sy>t && sy<t+h)count++
        if(count<crossings){best=box;crossings=count}
        if(!count)break
      }
      if(best){
        const current=trace && id===focus
        badge(best,current?'#ffe3a5':chosen?'#203045f7':'#091831f2',
          current?'#142740':chosen?'#ffe8b7':p.active?'#f1fbff':'#cdebf9',
          name,font,chosen?'#efc78190':p.anchor?'#74d9ed55':null)
        captions.push({id,box:best})
        placed++;break
      }
    }
  }
  // A title over a background star selects that title, not the obscured star.
  if(captions.length) {
    for(let i=hits.length-1;i>=0;i--){
      const {x,y}=hits[i]
      if(captions.some(({box:[l,t,r,b]})=>x>=l-2&&x<=r+2&&y>=t-2&&y<=b+2))hits.splice(i,1)
    }
    hits.push(...captions)
  }
  for(const {x,y,kind,color,ux,uy} of relations) {
    const name=linkName(kind), font='12px '+mono
    ctx.font=font
    const w=Math.ceil(ctx.measureText(name).width)+10
    for(const shift of [-13,13,-22,22,0]) {
      const cx=x+uy*shift,cy=y-ux*shift
      const box=[cx-w/2,cy-9,cx+w/2,cy+9]
      if(free(box)){badge(box,'#102341f2',color,name,font);break}
    }
  }
  if(annotations&&!replay) {
    annotations.anchors=anchors.map(p=>p.id)
    annotations.badges=badges
    annotations.captions=captions
  }
  ctx.restore()
}
