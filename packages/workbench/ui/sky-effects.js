import {shuffledPicker} from './scenes/shuffle.js'

export function createSurprisePicker(random = Math.random) {
  return shuffledPicker(['scene','meteors','fireworks'],random)
}

// Sample the silhouette once per scene. The expanding sparks keep their relative
// positions until drag, gravity and individual lifetimes take over.
const tau = Math.PI*2

export function burstPoints(kind) {
  const points = []
  const add = (angle,radius)=>points.push([Math.cos(angle)*radius,Math.sin(angle)*radius])
  if (kind==='star'||kind==='diamond') {
    const vertices=kind==='star'?10:4
    const r=j=>kind==='star' && j%2 ? .48 : 1
    for(let i=0;i<vertices;i++){
      const a=tau*i/vertices-Math.PI/2, b=a+tau/vertices
      const steps=kind==='star'?6:14
      for(let k=0;k<steps;k++) {
        const j=k/steps
        points.push([Math.cos(a)*r(i)*(1-j)+Math.cos(b)*r(i+1)*j,
          Math.sin(a)*r(i)*(1-j)+Math.sin(b)*r(i+1)*j])
      }
    }
  } else if (kind==='snowflake'||kind==='wheel') {
    for(let i=0;i<6;i++){
      const a=tau*i/6
      for(let j=1;j<=8;j++) add(a+(kind==='wheel'?j*.14:0),j/8)
      if (kind==='snowflake') for(const sign of [-1,1]) {
        add(a+sign*.15,.74)
        add(a+sign*.25,.85)
      }
    }
  } else {
    for(let i=0;i<64;i++){
      const a=tau*i/64
      if (kind==='heart') points.push([Math.sin(a)**3,
        (5*Math.cos(2*a)-13*Math.cos(a)+2*Math.cos(3*a)+Math.cos(4*a)-2)/16])
      else if (kind==='flower') add(a,.69+.29*Math.sin(a*5))
      else if (kind==='clover') add(a,.32+.68*Math.abs(Math.sin(a*2)))
      else add(a,i%4 ? 1 : .57)
    }
  }
  return points
}

function meteors({block,glint},u,x,y,colors) {
  for(let i=0;i<9;i++) {
    const progress=(u-i*.072)/.42
    if(progress<0 || progress>1) continue
    const cx=256+(x-215)*.28+(i*73%150)-75-progress*116
    const cy=-8+(76+y*.3)*progress
    const a=Math.sin(Math.PI*progress)
    for(let j=0;j<14;j++) {
      block(cx+2*j,cy-j*1.6,3,2,colors[i%4],a*(1-j/14))
      if(j%3===1)block(cx+2*j,cy-j*1.6+4,1,1,'#fffdad',a)
    }
    glint(cx,cy,3,'#fff8cc',a)
  }
}

export function createSkyEffects(canvas,scene) {
  const ctx=canvas.getContext('2d'), W=canvas.width, H=canvas.height
  const {colors, weather}=scene
  const points=burstPoints(scene.burst)
  const random=n=>Math.random()*n
  const motes=Array.from({length:weather==='glints'?20:38},()=>({
    x:random(W), y:random(H), speed:3+random(7), phase:random(tau), size:random(1)<.25?2:1,
  }))
  const shots=[]
  const pick=createSurprisePicker()
  let visible=false, enabled=false, frame=0, last=0, time=0, stillTimer
  let active=null

  function block(x,y,w,h,color,a=1) {
    ctx.fillStyle=color
    ctx.globalAlpha=a
    ctx.fillRect(Math.round(x),Math.round(y),w,h)
  }
  function glint(x,y,r,color,a) {
    block(x-r,y,2*r+1,1,color,a)
    block(x,y-r,1,2*r+1,color,a)
    block(x,y,1,1,'#fff',a)
  }
  const pen={block,glint}

  function drift(t) {
    const petals=weather==='petals', leafy=petals || weather==='leaves'
    const fall=leafy || weather==='snow'
    for(let i=0;i<motes.length;i++){
      const {x,y,speed,phase,size}=motes[i]
      const twinkle=.5+.5*Math.sin(t*2.3+phase)
      const color=colors[i%colors.length]
      const dx=fall?t*speed*(leafy?1.8:.38):0
      const px=(x+4*Math.sin(t*.9+phase)+dx+W)%W
      const py=(y+H+(t*speed*(fall?1.4:-1))%H)%H
      const alpha=(px<183 && py>35 ? .12 : .9)*(.24+.76*twinkle)
      if(weather==='fireflies' && i%7===0 && px>185){
        block(px-2,py-2,7,7,color,alpha*.15)
        glint(px,py,2,color,alpha)
      } else if(leafy) {
        const flip=Math.sin(phase+t*2)>0?1:-1
        block(px,py,2,size,color,alpha)
        block(px+flip,py-1,2,1,colors[1],alpha*.8)
      } else if(twinkle>.91 && (size===2||weather==='embers')) {
        glint(px,py,twinkle>.98?2:1,color,alpha)
      } else {
        if (weather==='fireflies'&&size===2) block(px-1,py-1,4,4,color,alpha*.18)
        block(px,py,size,size,color,alpha)
        if (weather==='embers') block(px+1,py+2,1,2,color,alpha*.45)
      }
    }
  }

  function burst(x,y,age,offset) {
    const radius=25*(1-Math.exp(-4.6*age))
    const drop=24*age*age-11*age
    if(age<.18) glint(x,y,4,'#fffac4',1-age/.18)
    for (let i=0;i<points.length;i++) {
      const [dx,dy]=points[i]
      const alpha=Math.min(1,(1.22-age-.27*(i%5)/4)*2.6)
      if(alpha<=0) continue
      const px=x+radius*dx, py=y+radius*dy+drop
      const tint=colors[(i+offset)%colors.length]
      const size=i%3===1?1:2
      // Keep highlights clear when the sparks are still tightly clustered.
      if (age>.24) block(px,py+1,size,size,'#462452',.62*alpha)
      block(px-2*dx,py-2*dy-age*2,1,1,tint,.66*alpha)
      if(i%8===0 && age<.65) glint(px,py,1,tint,alpha)
      else block(px,py,size,size,tint,alpha)
    }
  }
  function shoot(x,y,delay=0) {
    if(!enabled || document.hidden || shots.length>=6) return
    shots.push({x,y,start:time+delay,offset:shots.length,x0:Math.min(W-8,Math.max(8,x+random(40)-20))})
  }
  function fireworks(t) {
    for(let i=shots.length-1;i>=0;i--){
      const r=shots[i], elapsed=t-r.start
      if(elapsed<0) continue
      if(elapsed>1.62) { shots.splice(i,1); continue }
      if(elapsed>=.4) {
        burst(r.x,r.y,elapsed-.4,r.offset)
        continue
      }
      const u=elapsed/.4
      const x=r.x0+(r.x-r.x0)*u, y=r.y+(H-r.y)*(1-u)**1.8
      for(let j=1;j<7;j++) block(x+Math.sin(t*23+j),y+2*j,1,2,colors[j%4],1-j/7)
      glint(x,y,2,'#fffac4',1)
    }
  }
  function render(t, action, u) {
    ctx.clearRect(0,0,W,H)
    scene.animate(pen,t,action?.kind==='scene'?u:undefined)
    if(enabled) drift(t)
    if(action) {
      const {kind,x,y}=action
      if(kind==='scene') scene.interact?.(pen,u,x,y)
      if(kind==='meteors') meteors(pen,u,x,y,colors)
      if(kind==='fireworks') burst(x,y,.52,0)
    }
    if(enabled) fireworks(t)
    ctx.globalAlpha=1
  }
  function draw(now) {
    frame=requestAnimationFrame(draw)
    if(now-last<1000/30-1) return
    time+=Math.min(80,now-last)/1000
    last=now
    const u=active?(time-active.start)/3:0
    if(u>=1) active=null
    render(time,active,u)
  }
  function sync() {
    clearTimeout(stillTimer)
    if(visible && enabled && !document.hidden) {
      if(!frame) {
        last=performance.now()-34
        frame=requestAnimationFrame(draw)
      }
    } else {
      cancelAnimationFrame(frame)
      frame=0
      shots.length=0
      active=null
      render(0)
    }
  }
  const observer=new IntersectionObserver(entries=>{
    visible=entries.at(-1).isIntersecting
    sync()
  })
  observer.observe(canvas)
  document.addEventListener('visibilitychange',sync)
  function play(kind,e) {
    let x=226, y=32
    if(e?.detail>0) {
      const rect=canvas.getBoundingClientRect()
      const area=e.currentTarget.getBoundingClientRect()
      // The narrow layout crops the left edge of both canvases.
      const left=W*(area.left-rect.left)/rect.width
      x=Math.max(left+24,Math.min(W-25,W*(e.clientX-rect.left)/rect.width))
      y=Math.max(26,Math.min(H-25,H*(e.clientY-rect.top)/rect.height))
    }
    const action={kind,x,y,start:time}
    if(!enabled) {
      // Show the recognisable middle frame without starting an animation loop.
      clearTimeout(stillTimer)
      render(0,action,.5)
      stillTimer=setTimeout(()=>render(0),1600)
      return
    }
    active=kind==='fireworks'?null:action
    shots.length=0
    if(kind==='fireworks') shoot(x,y)
  }
  return {
    play,
    surprise(e) { play(pick(),e) },
    dispose() {
      cancelAnimationFrame(frame)
      clearTimeout(stillTimer)
      observer.disconnect()
      document.removeEventListener('visibilitychange',sync)
    },
    enable(on) {
      enabled=on
      sync()
    },
    launch(status) {
      if(status==='starting') {
        shoot(205,30)
        shoot(290,35,.43)
        shoot(246,26,.9)
      } else if(status==='running') {
        shoot(224,28)
        shoot(286,26,.12)
      }
    },
  }
}
