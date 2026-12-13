export const windmill = {
  palette:['#2588d5','#9fe3f4','#fff2b3','#78b4c5','#488f93','#356c66','#22435a','#ffdf79','#d88a36'],
  paint({rect:r,rnd,w,p}) {
    const wood='#633645', plaster='#fff1cb'
    r(194,10,24,24,'#fff5bb55'); r(197,13,18,18,'#fff6ba'); r(199,15,14,14,'#fffed4')
    for (const [x,y] of [[-14,26],[45,37],[77,14],[127,30],[166,38],[212,28],[282,36],[316,18]]) {
      r(x,y,49,3,'#bceaf4'); r(x+7,y-3,39,4,'#e8fbff')
      r(x+13,y-7,18,6,'#fffdf4'); r(x+16,y-10,10,4,'#fffdf4')
      r(x-6,y+4,17,1,'#f5fbff'); r(x+42,y-1,12,2,'#f5fbff')
    }
    for (const [x,y] of [[177,22],[183,19],[223,12]]) {
      r(x,y,2,1,p[5]); r(x+2,y+1,1,1,p[5]); r(x+3,y,2,1,p[5])
    }
    for (let k=0;k<3;k++) for (let x=0;x<w;x+=3) {
      const y=54+8*k+Math.floor(8*Math.sin(x/18+k*2)+5*Math.cos(x/11+k)+rnd(3))
      r(x,y,3,50,p[3+k]); r(x,y,3,2,k===2?'#8cc867':'#b5e2db99')
    }
    for (const [x,y] of [[161,56],[176,59],[206,63],[229,58],[283,56],[301,53],[310,45],[317,52],[330,47]]) {
      r(x-3,y+5,7,22,p[6]); r(x-2,y+2,5,15,p[5]); r(x-2,y+4,2,12,'#78b958'); r(x,y,1,4,'#a4cf68')
    }
    // Terraced corn and a winding cart track.
    for (let x=0;x<w;x+=2) {
      const y=70+Math.floor(4*Math.sin(x/25)+2*Math.cos(x/11))
      r(x,y,2,42,p[8]); r(x,y,2,6,'#ffe690'); r(x,y+4,2,3,'#eeb94a')
      r(x,y+10,2,5,'#faca48'); r(x,y+17,2,8,'#efaa34'); r(x,y+26,2,10,'#ab5630')
    }
    for (let i=0;i<390;i++) r(rnd(w),77+rnd(23),1+rnd(4),1,rnd(2)?'#ffeb8f':'#c16b3b')
    for (let i=0;i<15;i++) {
      const x=253+11*Math.sin(i/2.6)-i*2
      r(x-2,70+i*2,14+i,2,'#c97b42'); r(x,70+i*2,10+i,2,'#ffe7a2')
    }
    // Mill cottage and field fence.
    r(279,59,20,12,plaster); r(294,59,6,12,'#b76b4d')
    for (let i=0;i<4;i++) r(276+i*2,58-i*2,27-i*4,2,i===0?wood:'#cf5743')
    for (const x of [283,290]) r(x,62,3,5,p[6])
    for (const x of [205,280]) {
      r(x,69,41,2,wood); r(x,69,41,1,'#eaba71')
      for (let j=0;j<5;j++) r(x+j*10,66,2,8,'#7c4238')
    }
    for (let i=0;i<5;i++) {
      r(250-i,37+i*7,24+2*i,7,wood); r(252-i,37+i*7,15+i,7,plaster)
      r(267,37+i*7,5+i,7,'#cb825b'); r(252-i,37+i*7,3,2,'#e9b975')
    }
    r(247,41,30,3,wood); r(245,56,34,3,wood); r(246,56,30,1,'#ce7b4d')
    for (const x of [251,260,269]) { r(x,48,4,6,wood); r(x+1,49,2,3,'#77caca') }
    r(255,62,8,10,wood); r(256,61,6,10,wood); r(257,63,4,9,'#a0563a'); r(260,66,1,1,'#ffda70')
    for (let i=0;i<8;i++) {
      r(246+2*i,39-2*i,32-4*i,2,wood); r(247+2*i,38-2*i,23-3*i,2,'#cb4740')
      r(247+2*i,38-2*i,6,1,'#ff9460')
    }
    for (let i=0;i<85;i++) {
      const x=rnd(w), y=(x<202||x>284?85:95)+rnd(12)
      r(x,y,1,14,'#9a4a32'); r(x-1,y-2,3,5,'#ffbe3d'); r(x,y-3,1,4,'#ffea83')
      if (i%6===0) { r(x,y,5,3,'#df4131'); r(x+2,y+1,2,2,wood) }
    }
  },
  animate({block},t) {
    // Rotate in pixel space so the beams stay square and gap-free at every angle.
    const angle=.68+t*.34, c=Math.cos(angle), s=Math.sin(angle)
    for (let y=-32;y<=32;y++) for (let x=-32;x<=32;x++) {
      const u=Math.round(x*c+y*s), v=Math.round(y*c-x*s)
      const d=Math.max(Math.abs(u),Math.abs(v))
      if (d>31) continue
      const side=d===Math.abs(u)?v*Math.sign(u):-u*Math.sign(v)
      if (side < -1 || side > 6 || (side>0 && d<10)) continue
      const beam=side<=0 || side===6 || d===31 || d===10
      block(262+x,37+y,1,1,beam?'#572e3c':d%5===0?'#d18b55':side===1?'#f8be77':'#fff7d9')
    }
    block(259,34,7,7,'#512b38'); block(260,35,5,5,'#cb613b'); block(261,36,2,2,'#ffe494')
  },
  interact({block},u,x,y) {
    const wings=['#ff637b','#62ecff','#ffc337','#bb87ff','#ff9842','#89ffac','#ff91cc']
    wings.forEach((color,i)=>{
      const v=(u-i*.02)/.88
      if (v<=0 || v>=1) return
      const a=Math.min(1,8*v,8*(1-v)), spread=Math.sin(Math.PI*v)
      const px=x+(248-x)*v+spread*(54*Math.cos(2.4*i)+10*Math.sin(14*v+i))
      const py=y+(24-y)*v+spread*(17*Math.sin(2.4*i)+5*Math.cos(18*v+i))
      const wing=3+Math.round(1.5*Math.sin(64*v+i))
      for (const side of [-1,1]) {
        const left=px+(side<0?-wing:1)
        block(left,py-3,wing,5,'#40254c',a)
        block(left+(side<0?1:0),py-2,wing-1,3,color,a)
        block(px+side*(wing-1),py-2,1,1,'#fff7d6',a)
        block(px+(side<0?-2:1),py+1,2,2,color,a)
      }
      block(px,py-2,1,5,'#40254c',a)
    })
  },
}

export const railway = {
  palette:['#10133b','#4553a4','#d996bd','#6979ba','#374882','#223267','#101938','#e0faff','#75bde0'],
  paint({rect:r,rnd,w,p}) {
    // A pair of pleated curtains above the snow line.
    for (let x=0;x<w;x+=2) {
      const y=16+Math.floor(8*Math.sin(x/28)+4*Math.sin(x/10))
      const h=9+rnd(13)
      r(x,y-h,2,h,'#2adecb2e'); r(x,y-6,2,6,'#44ffc54a'); r(x,y-1,2,2,'#8affa989')
      r(x,y+3,2,5,'#73d7ff40'); r(x,4+Math.sin(x/21)*7,2,3,'#af9fff33')
    }
    for (let i=0;i<92;i++) r(rnd(w),rnd(41),1,1,'#d6faffbd')
    r(193,10,26,26,'#c2fff622'); r(197,14,18,18,'#bbebff'); r(199,16,14,14,'#ebffff')
    r(199,25,4,3,'#cceaff'); r(203,26,2,4,'#cceaff'); r(209,18,3,3,'#cceaff')
    for (const [cx,cy] of [[20,33],[81,22],[146,36],[180,29],[225,39],[270,31],[315,28]]) {
      for (let x=-48;x<48;x+=2) {
        const y=cy+Math.floor(Math.abs(x)*.78)+rnd(3)
        r(cx+x,y,2,70,x<0?p[3]:p[4])
        if (y<cy+15+rnd(8)) r(cx+x,y,2,2+rnd(8),x<0?'#b7d7fc':'#859eeb')
      }
    }
    function pine(x,y,n,distant=false) {
      r(x-1,y-3*n,3,3*n,p[6])
      for (let i=0;i<n;i++) {
        const top=y-(n-i)*4
        r(x-i-1,top,2*i+3,6,p[6]); r(x-i-1,top,2*i+2,2,distant?p[5]:p[4])
        r(x-i-1,top,i+1,2,distant?p[4]:p[8]); r(x-i-1,top,Math.max(1,i-1),1,distant?p[3]:p[7])
      }
    }
    for (let x=0;x<w;x+=6) pine(x,88+rnd(12),4+rnd(5),true)
    // Masonry piers with recessed, stepped arches.
    for (let x=0;x<w;x+=36) {
      r(x,65,10,36,p[6]); r(x,67,6,33,p[5])
      for (let i=0;i<5;i++) {
        const span=[14,10,7,5,3][i]
        r(x-span,70+i*3,10+span*2,3,p[6]); r(x-span,70+i*3,6+span*2,2,p[5])
        r(x+3,73+i*5,3,1,p[4])
      }
    }
    r(0,64,w,7,p[6]); r(0,65,w,2,p[7]); r(0,67,w,2,p[4])
    for (let x=0;x<w;x+=6) r(x,68,3,2,p[5])
    for (let x=0;x<193;x+=13) pine(x,104,4+rnd(6))
    for (const [x,n] of [[194,7],[202,5],[305,5],[319,7],[332,10]]) pine(x,103,n)
  },
  animate(pen,t,u=0) {
    // Ease out of the station, then wrap the headlamp and engine before the tail leaves.
    const v=u*u, distance=Math.round(336*(.06*u+.94*v*v*(3-2*v)))
    if (distance<336) train(pen,t,-distance)
    if (distance>200) train(pen,t,336-distance)
  },
}

function train({block,glint},t,dx) {
  const p=railway.palette
  const r=(x,y,w,h,color,a)=>block(x+dx,y,w,h,color,a)
  const red='#ad3653', amber='#ffab51'
  for (const x of [266,301]) {
    r(x-3,59,38,3,p[6]); r(x,48,32,13,red); r(x,57,32,1,amber)
    r(x-1,46,34,3,p[6]); r(x,45,32,2,p[7])
    for (let i=0;i<5;i++) { r(x+2+i*6,50,5,6,p[6]); r(x+3+i*6,51,3,4,amber) }
    for (const d of [3,23]) r(x+d,61,6,3,p[6])
  }
  // Boiler, chimney, cab, couplers and driving wheels.
  r(224,58,42,4,p[6]); r(226,51,25,9,p[6]); r(228,52,20,2,'#457792')
  r(230,44,5,8,p[6]); r(229,42,7,3,p[6]); r(229,43,7,1,'#de8062')
  r(239,48,5,4,p[6]); r(240,47,3,2,amber); r(230,56,17,1,'#df7951')
  r(248,44,14,16,red); r(246,42,18,3,p[6]); r(247,41,16,2,p[7])
  r(250,46,10,8,p[6]); r(251,47,3,6,amber); r(255,47,4,6,amber)
  r(223,59,41,2,red); r(221,61,5,3,p[6]); r(224,54,3,3,'#fff5a1')
  for (const x of [228,237,246,255]) {
    r(x,58,7,6,p[6]); r(x+1,57,5,8,p[6]); r(x+1,59,5,4,red); r(x+2,60,3,2,p[6])
  }
  const wheel=dx*Math.PI/8
  r(239+Math.sin(wheel),60+Math.cos(wheel),20,1,'#d3d5dd')
  for (let i=0;i<10;i++) {
    const u=(t*.26+i/10)%1, size=3+Math.floor(u*10)
    const x=232+u*u*51+u*3*Math.sin(t*3+u*7), y=42-33*u
    r(x-size/2,y-size,size,size,'#bed6f9',.78*(1-u))
    r(x-size/2,y-size,size-1,2,'#f7ffff',.69*(1-u))
  }
  for (const x of [266,301]) for (let i=0;i<5;i++) {
    r(x+3+i*6,51,3,3,'#fff4ac',.6+.35*Math.sin(t*2+x+i))
  }
  for (let i=0;i<5;i++) r(220-i*5,54-i,5,3+2*i,'#ffdc7f',.46-i*.08)
  glint(225+dx,55,3,'#fff8aa',.83+.16*Math.sin(t*4))
}
