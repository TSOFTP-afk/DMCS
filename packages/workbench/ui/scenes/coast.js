// Two shores, one stretch of rippling water. Keep the sky clear above the horizon.
function sunset(rect,rnd,w,x,y,s) {
  for(let i=0;i<34;i++) rect(rnd(w),rnd(31),1,1,'#fff6d999')
  rect(x-4,y-4,s+8,s+8,'#fff3bd20')
  rect(x-2,y-2,s+4,s+4,'#ffe8ab59')
  rect(x,y,s,s,'#fffad6')
  for(let i=0;i<17;i++){
    const u=rnd(w),v=12+rnd(43),n=12+rnd(28)
    rect(u+6,v-2,n-7,3,'#ffc9ca88')
    rect(u,v,n,2,'#fff3cf99')
  }
}

function ripples(block,t,x,y) {
  for(let i=0;i<17;i++){
    const a=i*7.3+t*2
    block(x+14*Math.sin(i*5)+4*Math.cos(a),y+i*2,3+i%6,1,'#fff7cf',.4+.4*Math.sin(a))
  }
}

export const lighthouse={
  palette:['#554987','#ff9875','#ffe6a6','#ae637c','#60507a','#393964','#202642','#ffd788','#c46051'],
  paint({rect:r,rnd,w,h,p}) {
    const ink=p[6],cream='#fff0c1',red='#f05e44'
    sunset(r,rnd,w,209,33,25)
    for(let x=0;x<w;x+=3){
      const y=49+Math.sin(x/15)*5+Math.cos(x/28)*6+rnd(3)+Math.max(0,25-Math.abs(x-221))
      if(y<66) r(x,y,3,67-Math.floor(y),p[3])
      if(x<161||x>285) r(x,55+Math.sin(x/10)*5+rnd(3),3,12,p[4])
    }
    r(0,65,w,35,'#9d7898'); r(0,71,w,29,'#646192'); r(0,82,w,18,'#3d4879')
    r(0,65,w,1,'#ffc28a')
    for(let i=0;i<200;i++) r(rnd(w),66+rnd(34),2+rnd(13),1,i%3?'#ffb1ac60':'#32417777')
    for(let y=66;y<h;y+=2) r(210+rnd(14),y,9+rnd(13),1,y<78?'#ffe895':'#f79f85')
    // Small sloop in front of the far headland.
    r(190,56,1,21,ink); r(189,56,5,2,red)
    for(let i=0;i<7;i++){
      r(188-i,60+i*2,i+1,2,cream)
      r(192,62+i*2,i+1,2,'#ffba87')
    }
    r(180,76,21,2,ink); r(183,78,15,2,ink); r(181,76,15,1,'#ffa779')
    for(let x=227;x<w;x+=4){
      const y=63+Math.floor(Math.abs(x-271)*.42)+rnd(3)
      const depth=Math.max(4,89-Math.floor(y)+rnd(4))
      r(x,y,4,depth,x<272?p[5]:ink); r(x,y+2,2,Math.min(depth-2,5+rnd(12)),x<272?p[4]:p[5])
      r(x,y,4,3,p[8]); r(x,y,4,1,p[7])
      r(x-2,y+depth,9,1,'#ffe8e6aa')
    }
    // The warm side of each band faces the sun.
    r(259,63,25,4,ink)
    for(let i=0;i<4;i++){
      const x=265-i,y=31+i*8
      r(x-1,y,15+i*2,8,ink); r(x,y,13+i*2,8,i%2?cream:red)
      r(272,y,6+i,8,i%2?'#cc9c9d':'#b93346'); r(276+i,y,2,8,i%2?'#866c8b':'#742b4b')
      r(x+1,y,1,8,'#fff7be88'); r(268,y+2,3,5,ink); r(269,y+3,1,3,'#ffbd62')
    }
    r(267,56,6,8,ink); r(268,57,4,6,'#844052')
    r(262,28,19,3,ink); r(265,18,13,10,ink); r(267,20,9,7,'#ffbf43'); r(269,20,5,7,cream)
    r(271,10,1,8,ink)
    for(let i=0;i<4;i++) { r(263+i*2,18-i*2,17-i*4,2,ink); r(264+i*2,17-i*2,9-i*2,1,red) }
    r(284,58,17,12,p[5]); r(284,58,11,11,cream); r(287,62,4,7,ink); r(296,62,3,4,'#ffbd62')
    for(let i=0;i<4;i++) { r(282+i,58-i*2,21-i*2,2,'#9f3244'); r(282+i,58-i*2,12-i*2,2,red) }
    for(let x=300;x<w;x+=4){
      const y=94-(x-300)*.6+rnd(5)
      r(x,y,4,30,ink); r(x,y,4,3,p[4]); r(x,y,2,1,p[7])
    }
  },
  animate({block,glint},t) {
    const sweep=Math.sin(t*1.22)
    for(let i=0;i<32;i++){
      const dy=Math.floor(i/5)
      block(270+i*3*sweep,22-dy,3,dy*2+3,'#fff9ac',.41*(1-i/32)*Math.abs(sweep))
    }
    glint(271,23,3,'#fff6a5',1-.7*Math.abs(sweep))
    ripples(block,t,220,66)
    for(let i=0;i<3;i++){
      const x=193+i*13+Math.sin(t*.5)*12,y=17+i%2*6+Math.cos(i+t)*2
      const wing=Math.round(Math.sin(t*4+i))
      block(x,y,3,1,'#603b60'); block(x-2,y+wing,2,1,'#603b60'); block(x+3,y+wing,2,1,'#603b60')
    }
  },
  interact({block,glint},u,x,y) {
    const v=(u-.06)/.76, cx=204+18*v+(x-168)*.02, cy=99-(42-y*.05)*4*v*(1-v)
    const deep='#142e55', blue='#387fbc', foam='#c1faff'
    // Pitch the silhouette along its arc and clip the diving body at the waterline.
    function ink(dx,dy,w,h,color){
      for(let i=dx;i<dx+w;i++){
        const top=Math.round(cy+dy+(v-.5)*i)
        if(top<89) block(cx+i,top,1,Math.min(h,89-top),color)
      }
    }
    const tail=Math.round(3*Math.cos(15*u))
    ink(-15,tail-2,8,5,deep); ink(-17,tail-5,4,5,deep)
    ink(-21,tail-7,6,3,blue); ink(-14,tail-8,4,4,blue); ink(-14,tail-5,2,2,deep)
    ink(-11,-4,24,9,deep); ink(-8,-7,22,14,deep); ink(-5,-9,16,18,deep)
    ink(-10,-3,23,6,blue); ink(-7,-6,20,10,blue); ink(-4,-8,14,6,blue)
    ink(-3,-8,11,2,'#74d3df'); ink(8,-6,4,1,'#74d3df')
    ink(-6,4,18,2,foam); ink(-4,6,14,2,'#fcf7df')
    ink(-5,2,6,5,deep); ink(-7,6,5,3,deep); ink(-6,5,4,2,'#21517f')
    ink(6,-2,3,3,deep); ink(7,-2,1,1,'#fff'); ink(9,3,4,1,deep)
    for(const side of [-1,1]){
      for(let i=0;i<15;i++){
        const a=(u-.27)*4-i*.065
        if(a>0&&a<1) block(cx+3+side*10*a*a,cy-9-68*a*(1-a),2,2,i%3?foam:'#fff',1-a*a)
      }
      for(const start of [.09,.71]){
        const a=(u-start)/.29
        if(a<0||a>1) continue
        const at=start<.5?204:222
        block(at-5+side*25*a,89+3*a,12,1,foam,1-a)
        for(let j=0;j<5;j++) glint(at+side*(5+a*(12+j*3)),89-(26+j*9)*a*(1-a),1,foam,1-a)
      }
    }
  },
}

export const sakura={
  palette:['#926cb8','#ffbdb8','#fff7dc','#cc8fa9','#9b709a','#644778','#35294e','#ffbcce','#c45583'],
  paint({rect:r,rnd,w,p}) {
    const ink=p[6],vermillion='#dc4555',gold='#ffd081'
    sunset(r,rnd,w,181,15,19)
    for(let x=0;x<w;x+=3){
      const d=Math.abs(x-215),y=28+Math.floor(d*.55)+rnd(3)
      r(x,y,3,50,x<215?'#d888a5':p[4])
      if(d<24) r(x,y,3,3+Math.floor((24-d)*.34)+rnd(4),x<215?'#ffe7d5':'#ecbecb')
      r(x,58+Math.sin(x/22)*6+rnd(5),3,26,p[4])
      r(x,68+Math.sin(x/11)*4+rnd(7),3,21,p[5])
    }
    r(0,51,w,3,'#ffd1c546'); r(0,54,w,4,'#ffd1c536'); r(0,66,w,5,'#ffd1c530')
    r(0,76,w,24,'#cd98ba'); r(0,84,w,16,'#9281ad')
    for(let i=0;i<115;i++) r(rnd(w),76+rnd(24),3+rnd(13),1,'#ffd5d975')
    for(let x=230;x<321;x+=4){
      const y=67+Math.floor(Math.abs(x-269)*.37)+rnd(3)
      r(x,y,4,89-y,ink); r(x,y,4,3,p[5]); r(x,y,4,1,p[8])
      r(x-1,89,6,1,'#58396266')
    }
    // Three stepped roofs, upturned corners and a gilt finial.
    r(266,9,2,17,ink)
    for(let y=10;y<21;y+=4) r(265,y,4,2,gold)
    for(let i=0;i<3;i++){
      const y=28+i*14,n=10+i*3
      r(267-n,y,2*n,14,ink); r(268-n,y+3,2*n-2,9,'#ad3851')
      for(let x=270-n;x<265+n;x+=6){
        r(x,y+4,3,7,gold); r(x,y+7,3,1,'#e57c68')
      }
      for(let j=0;j<5;j++){
        const l=n+6-j*3
        if(i>0&&j>=3) continue
        r(267-l,y-j*2,l*2,3,ink); r(267-l,y-j*2,l*2,1,'#78628b')
      }
      for(const side of [-1,1]){
        const x=266+side*(n+6)
        r(x-1,y-2,4,4,ink); r(x,y-3,2,1,gold)
        r(x,y+2,2,4,vermillion); r(x,y+3,2,2,gold)
      }
      r(265-n,y+11,n*2+4,2,vermillion); r(265-n,y+11,n*2+4,1,'#ff976f')
    }
    for(let x=166;x<=244;x+=3){
      const y=74+Math.floor(((x-205)/12)**2)
      r(x,y,3,5,ink); r(x,y,3,2,vermillion); r(x,y-6,3,2,vermillion)
      if((x-166)%9===0){r(x,y-7,2,8,vermillion); r(x,y-8,2,2,gold)}
    }
    function tree(x,y,s){
      r(x-3,y-32,7,34,ink); r(x-2,y-28,2,30,'#784665')
      for(let i=0;i<7;i++) r(x-2+s*i*3,y-17-i*3,6,6,ink)
      for(let i=0;i<35;i++){
        const u=x-10+s*(rnd(45)-12),v=y-47+rnd(14)+Math.floor(Math.abs(u-x)*.27)
        r(u,v,13,9,p[8]); r(u-2,v+2,17,4,'#ed78a3')
        r(u+1,v-1,9,5,p[7]); r(u+2,v-1,5,2,'#ffe5df')
      }
      for(let i=-32;i<34;i+=4){
        const top=y-6+Math.floor(Math.abs(i)*.25)+rnd(3)
        r(x+i,top,4,16,ink);r(x+i,top,4,2,p[5]);r(x+i,top,2,1,p[8])
      }
    }
    tree(153,87,1); tree(320,90,-1)
    for(let x=0;x<126;x+=3)r(x,88+6*Math.sin(x/16)+rnd(4),3,20,ink)
    r(296,58,8,2,ink); r(298,58,1,9,ink); r(296,65,5,9,ink); r(295,66,7,6,vermillion); r(296,67,5,4,gold)
  },
  animate({block,glint},t) {
    ripples(block,t,201,83)
    block(293,64,11,11,'#ffbc4b',.18+.08*Math.sin(t*3))
    glint(298,69,2,'#fff6b4',.65+.28*Math.sin(t*3))
    const x=207+24*Math.sin(t*.55),y=91+3*Math.cos(t*1.1),tail=Math.cos(t*.55)>0?-3:3
    block(x+tail,y+Math.sin(t*8),2,3,'#ffad89',.9)
    block(x-1,y,5,2,'#fff0ce'); block(x,y,2,2,'#ff704c')
  },
  interact({block},u,x,y) {
    const path=v=>34+(y-50)*.12+10*Math.cos(4*v)
    for(let i=0;i<14;i++){
      const birth=.06+i*.05, a=(u-birth)/.29
      if(a<0||a>1) continue
      const px=350-224*birth+10*Math.sin(a*5+i+x*.04),py=path(birth)+29*a+i%2*12
      block(px,py,3,2,'#e8558d',1-a); block(px+1,py-1,2,2,'#ffe2f1',1-a)
    }
    for(const j of [1,0]){
      const v=u-j*.14, cx=348-224*v, cy=path(v)+12*j+2*Math.cos(v*24)
      const fade=Math.min(1,(1-u)*7), dark='#372947', snow='#fffcf0'
      const r=(dx,dy,w,h,c)=>block(cx+dx,cy+dy,w,h,c,fade)
      // The far wing trails the near wing a little on each downstroke.
      for(const side of [-1,1]){
        const beat=Math.cos(v*26+side*.35)
        for(let k=0;k<6;k++){
          const dy=-beat*(2*k+1)+Math.max(0,k-3)
          r(side*k-3,dy-1,8-k,3,k>3?dark:side<0?'#d4c5e2':snow)
        }
      }
      r(3,0,12,1,dark); r(5,2,7,1,dark); r(-12,-2,10,2,dark)
      r(-14,-4,5,3,snow); r(-13,-5,3,1,'#ef3445'); r(-13,-3,1,1,dark)
      r(-18,-2,5,1,'#ffac43'); r(-5,-1,11,4,snow); r(-3,2,8,1,'#d0bdda'); r(5,0,3,2,dark)
    }
  },
}
