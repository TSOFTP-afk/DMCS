// Reflections, steam and glows are added on the transparent animation layer.
export const cavern = {
  palette:['#1e154c','#955acc','#61e0e0','#6342a2','#43287c','#291854','#140f32','#f4adff','#9755e7'],
  paint({rect:r,rnd,w,p}) {
    // Light shafts between distant columns and the roof of the cave.
    for(let x=0;x<w;x+=4) {
      const n=14+rnd(48)
      r(x,76-n,4,n,p[3])
      r(x,76-n,1,n,'#bf75ed55')
      r(x,56+rnd(16),4,18,p[4])
    }
    for(const x of [85,194,218,229,295]) for(let i=0;i<18;i++)
      r(x-i*2,i*4,x===218?16:6,4,'#a2eaff21')
    r(0,70,w,30,'#5784c2');r(0,74,w,26,'#275089');r(0,85,w,15,'#212759')
    for(let i=0;i<180;i++) r(rnd(w),70+rnd(30),2+rnd(11),1,'#72eaff66')
    for(let x=0;x<w;x+=4) {
      const y=Math.round(7+9*Math.cos(x/23)+rnd(7))
      r(x,0,4,Math.max(1,y+10+rnd(14)),p[4])
      r(x,0,4,Math.max(1,y+8),p[5])
      r(x,0,4,Math.max(1,y),p[6])
      if (x%16===0) {
        const h=8+rnd(18)
        r(x,0,1,h,p[5]);r(x,h-2,2,3,'#50e1f7')
        r(x-1,h-1,3,1,'#cbffff')
      }
      if(x<156 || x>306) r(x,43+rnd(11),4,50,p[5])
    }
    // Faceted prisms with a stepped tip, shaded independently on three faces.
    function shard(cx,base,height,s,lean,ice=false) {
      const [a,b,c,d]=ice?['#e2ffff','#64f6ff','#229cdc','#4452bb']:['#ffdefe','#ed8dff','#8541de','#5225a4']
      for(let j=0;j<height;j++) {
        const y=base-height+j, x=cx+Math.floor(lean*(1-j/height))
        const width=Math.min(s,1+Math.floor(j*.6))
        r(x-width,y,2*width+1,1,d)
        r(x-width,y,width+1,1,j<2*s-width?a:j>height-width?c:b)
        r(x,y,Math.max(1,width-2),1,j<2*s-width?b:c)
        if(j<2*s+width)r(x,y,Math.min(width,2*s+width-j),1,b)
        if(j>2*s-width)r(x-1,y,1,1,a)
        r(x-width,y,1,1,a)
        if(j===Math.floor(height*.7))r(x-width,y,width,1,a)
      }
    }
    for(const x of [42,67,120,136,167,251,276,320]){
      for(let j=-3;j<4;j++) {
        r(x+j*4,67+Math.abs(j),4,8,p[6])
        r(x+j*4,67+Math.abs(j),4,1,p[3])
        r(x+j*4,76+Math.abs(j),5,1,'#5eb9ff88')
      }
      shard(x,70,18+rnd(17),4,-7,true)
    }
    for(let y=77;y<100;y+=2) r(241+rnd(25),y,12+rnd(28),1,y<88?'#fd99ff':'#a08eff')
    shard(258,74,39,7,-15)
    shard(266,74,60,10,5)
    shard(273,74,42,7,18,true)
    shard(279,76,25,5,21)
    shard(250,77,26,5,-14,true)
    shard(261,78,16,4,-2)
    for(let x=232;x<303;x+=4) {
      const y=74+rnd(5)
      r(x,y,4,4,p[5]);r(x,y,4,1,'#ce86ff')
    }
    // Tiny lantern boat to give the crystals a sense of scale.
    r(190,78,30,2,'#cf825f');r(192,80,26,3,p[6]);r(196,83,18,1,'#66c8ff')
    r(197,65,2,14,p[6]);r(197,65,10,2,p[6]);r(204,67,1,4,p[6])
    r(201,70,7,7,'#ae5158');r(202,71,5,5,'#ffe492')
    for(const x of [139,162,314,329]) shard(x,105,30+rnd(15),7,x<180?10:-11,true)
  },
  animate({block,glint},t) {
    for(const [x,y] of [[271,14],[243,35],[291,32],[236,51],[165,47]]) {
      const s=.5+.5*Math.cos(2*t+x)
      glint(x,y,1+Math.round(2*s),'#fffaff',s)
      block(x-3,y-3,7,7,'#efcaff',.14*s)
    }
    block(198,67,13,13,'#ffb068',.16+.09*Math.sin(4*t))
    for(let i=0;i<11;i++) {
      const x=i%2?204:267
      block(x+Math.sin(t*2+i)*(i%2?4:16)-3,82+i*1.7,3+i%7,1,i%2?'#ffdba2':'#debeff',.6+.35*Math.sin(t*2+i))
    }
  },
  interact({block,glint},u,x,y) {
    // The stones lift out of the cluster, orbit on a tilted plane, then settle.
    const lift=1-Math.abs(2*u-1)**3, a=Math.min(1,lift*2)
    const cx=265+(Math.max(226,Math.min(252,x))-265)*lift
    const cy=66-(43-y*.19)*lift
    for(let i=0;i<8;i++) {
      const angle=i*Math.PI/4+(x<245?1:-1)*u*8
      const depth=Math.sin(angle), dx=Math.cos(angle)*46*lift
      const px=Math.round(cx+dx), py=Math.round(cy+depth*14*lift-dx*.18)
      const h=6+Math.round(depth*2), turn=Math.sin(3*angle)
      const [lit,shade]=i%2?['#8cfff8','#2779c6']:['#ffb6ff','#933ada']
      block(px-h,py-h,2*h+1,2*h+1,lit,.15*a)
      for(let j=-h;j<=h;j++) {
        const w=1+Math.floor((h-Math.abs(j))*.6), cut=Math.round(turn*(w-1)*.75)
        block(px-w,py+j,2*w+1,1,'#29135d',a)
        if(w===1) continue
        block(px-w+1,py+j,2*w-1,1,j<0?lit:shade,a)
        block(px-w+1,py+j,w+cut,1,j<0?'#fffde5':lit,a)
        block(px+cut,py+j,1,1,'#fff',a)
      }
      if(turn>.7) glint(px-2,py-3,3,'#ffffef',a)
    }
  },
}

export const airship = {
  palette:['#4064b8','#fa9f80','#ffda99','#c27685','#8e547d','#613568','#39204e','#ffd586','#dd6148'],
  paint({rect:r,rnd,w,p}) {
    const ink='#482344', gold='#fbb95d', cream='#fff6cb'
    r(171,23,36,36,'#ffe8af38');r(175,27,28,28,cream)
    function cloud(x,y,n,dark) {
      const hi=dark?'#ffa285':'#fff0ba',lo=dark?'#a3567a':'#f99982'
      for(let i=0;i<n;i++) {
        const k=3+rnd(7)
        r(x+i*9,y-k,14,k,hi);r(x-4+i*9,y-k+3,20,k+2,lo)
        r(x+i*9,y+6,10+rnd(14),1,hi)
      }
    }
    for(let i=0;i<13;i++) cloud(rnd(w),16+rnd(50),1+rnd(3),false)
    for(let x=0;x<w;x+=4){
      const y=61+Math.round(Math.sin(x/12)*8)+rnd(4)
      r(x,y,4,40,p[3]);r(x,79+8*Math.sin(x/17)+rnd(5),4,35,p[4])
    }
    for(let x=0;x<w;x+=45) cloud(x,90+rnd(12),6,true)
    // Distant balloon and pennants tapering from the rudder.
    r(163,37,12,13,p[4]);r(161,40,16,7,p[4]);r(165,37,3,13,gold)
    r(165,50,8,2,p[5]);r(166,54,6,4,p[5])
    for(let i=0;i<8;i++) {
      r(289+i*2,32-i*2,2,11+i*2,ink)
      r(289+i*2,33-i*2,2,8+i*2,i===6?gold:'#ac4344')
    }
    // A striped silk envelope with bronze ribs, warm top light and cool shade.
    const top=['#ffd07b','#fff8cd','#ff9765','#fff8cd','#ff9765','#fff8cd','#ff9765','#fff8cd','#ffd07b']
    for(let i=-22;i<=22;i++) {
      const x=256+2*i, height=1+Math.round(18*Math.sqrt(1-(i/22)**2))
      const band=Math.min(8,Math.floor((i+22)/5)), red=band%2===0
      r(x,32-height,2,2*height+1,ink)
      r(x,33-height,2,2*height-1,red?'#da4540':'#ffd989')
      r(x,33-height,2,Math.max(1,Math.floor(height*.5)),top[band])
      r(x,33+Math.floor(height*.35),2,Math.ceil(height*.62),red?'#963044':'#cc7250')
      if((i+22)%5===0) r(x,33-height,1,2*height-1,'#76304980')
    }
    r(211,31,92,3,ink);r(212,31,90,1,gold)
    for(let x=222;x<=290;x+=17) {
      r(x-1,29,5,6,ink);r(x,30,3,4,gold);r(x+1,31,1,2,cream)
    }
    for(const x of [229,240,273,283]) {
      r(x,44,2,19,ink);r(x,44,1,15,gold)
    }
    // Gondola, cabin lights, propeller axle and bow.
    r(224,58,65,7,ink);r(230,65,54,5,ink);r(237,70,40,3,ink)
    r(224,59,64,2,gold);r(231,62,51,3,'#924138');r(237,68,42,2,'#bc5d35')
    r(242,52,28,7,ink);r(240,52,32,1,gold)
    for(let x=245;x<=266;x+=5) r(x,54,3,4,cream)
    for(let x=233;x<283;x+=8) {r(x,62,5,5,ink);r(x+1,63,3,3,'#8ee5ee')}
    r(287,61,11,3,ink);r(220,52,2,9,ink);r(218,50,6,4,gold)
    for(const [x,n] of [[106,47],[137,30],[311,32],[325,42]]) {
      r(x,100-n,19,n,p[5]);r(x,100-n,7,n,p[4]);r(x-2,100-n,23,3,p[6]);r(x-1,99-n,19,1,gold)
      for(let i=0;i<5;i++) {
        r(x+i*4,103-n,2,4+rnd(n-10),i<2?p[3]:p[4])
        r(x+i*4,98-n,3,1+rnd(6),p[8])
      }
      r(x+5,91-n,9,8,p[5]);r(x+6,93-n,3,4,gold)
      for(let i=0;i<4;i++)r(x+3+i,91-n-i*2,13-2*i,2,p[6])
    }
  },
  animate({block,glint},t) {
    const blade=10*Math.sin(t*8)
    block(295,62-Math.abs(blade),3,Math.round(Math.abs(blade)*2)+1,'#3a244d')
    block(295,62+blade,3,2,'#ffcd75');block(295,62-blade,3,2,'#ffcd75')
    block(294,61,5,3,'#c4653f')
    for(let i=0;i<8;i++) {
      const u=(t*.45+i/8)%1
      block(299+u*35,62+u*4*Math.sin(4*u+t),4,2,'#ffe3ba',.82*(1-u))
    }
    glint(221,51,2,'#fff7ca',.65+.33*Math.sin(t*3))
    for(let i=0;i<6;i++) block((i*63+420-t*(3+i%3)%420)%420-40,70+i%3*6,19,1,'#fff3d1',.65)
  },
  interact({block,glint},u,x,y) {
    // A parcel slips off the gondola. The silk fills and the load swings below.
    const a=Math.min(1,u*12,(1-u)*8), open=Math.min(1,Math.max(0,(u-.09)*5))
    const wind=x<260?-1:1, sway=Math.sin(16*u+y*.03)
    const px=Math.round(256+wind*(15+39*(1-(1-u)**3))+5*sway*open)
    const py=Math.round(73+11*Math.min(1,u*4)+13*u+16*u**9)
    const ink='#452147', gold='#ffcb52', ivory='#fff9ce'
    const draw=(dx,dy,w,h,c)=>block(px+dx,py+dy,w,h,c,a)
    if(open>0) {
      const span=Math.round(open*12), top=-5-Math.round(10*open), lean=Math.round(-4*sway*open)
      for(const side of [-1,1]) for(let j=top;j<-3;j++)
        draw(Math.round((lean+side*(span-4))*(j+3)/(top+3))+side*3,j,1,1,ink)
      for(let i=-span;i<=span;i++) {
        const h=2+Math.round(7*open*Math.sqrt(1-(i/(span||1))**2))
        draw(i+lean,top-h,1,h+1,ink)
        draw(i+lean,top-h+1,1,h-1,Math.abs(i)<3||Math.abs(i)>8?'#e74549':ivory)
        if(h>5)draw(i+lean,top-h+1,1,1,ivory)
      }
    }
    draw(-6,-4,13,10,ink);draw(-5,-3,11,8,'#138b91')
    draw(-5,-3,11,3,'#75ffe2');draw(-5,0,11,1,ink)
    draw(-1,-4,3,9,gold);draw(-3,-6,2,2,gold);draw(2,-6,2,2,gold)
    glint(px,py-4,2,ivory,a*(.6+.4*sway))
  },
}

export const grove = {
  palette:['#101635','#29648c','#73e8be','#226579','#1d3d58','#182847','#100f29','#8ffbbd','#2f9985'],
  paint({rect:r,rnd,w,p}) {
    const ink=p[6],light='#fff1a2'
    for(let i=0;i<65;i++)r(rnd(w),rnd(65),1,1,'#9efafe')
    for(let x=1;x<w;x+=12+rnd(25)){
      const n=3+rnd(8),y=6+rnd(30)
      r(x,0,n,90,p[4]);r(x,0,2,80,p[3])
      for(let j=0;j<7;j++) r(x+j*2,y-j*2,5,5,p[4])
    }
    r(188,15,21,21,'#8affef39');r(191,18,15,15,'#d7fff4')
    for(let x=0;x<w;x+=4) {
      const y=67+Math.floor(8*Math.sin(x/11))+rnd(7)
      r(x,y,4,43,p[5]);r(x,y,4,2,p[3])
      r(x,83+rnd(4),4,18,ink);r(x,82+rnd(4),4,2,p[8])
    }
    // A ring of turquoise toadstools around the lantern cottage.
    function cap(x,y,s,red=false) {
      const stem=red?'#f7bc85':'#7cf5d7',bright=red?'#ff6848':'#3aeac9'
      const shade=red?'#b72c52':'#2472a5'
      r(x-2*s,y-6*s,4*s,6*s,red?'#b66468':'#4194af')
      r(x-2*s,y-5*s,3*s,5*s,stem)
      r(x-5*s,y-6*s,10*s,s,ink);r(x-4*s,y-6*s,8*s,s,light)
      for(let i=0;i<5;i++){
        const a=[7,6,5,4,2][i],h=y-(7+i)*s
        r(x-a*s,h,2*a*s,s,shade);r(x-a*s,h,(2*a-2)*s,s,bright)
        r(x-a*s,h,2*s,Math.ceil(s/2),red?'#ffb563':'#a5ffff')
      }
      for(const [dx,dy] of [[-4,8],[0,9],[3,8],[-2,10]])r(x+dx*s,y-dy*s,s+1,s,red?'#ffefbf':'#e2fff7')
      if(s>2) {
        for(let j=-5;j<6;j++) {
          const u=x+j*s
          r(u,y-7*s,s,2,shade);r(u,y-6*s,2,s,red?'#ed9248':'#72e6bf')
          if(j%2===0)r(u+1,y-7*s+2,Math.ceil(s/2),2,red?'#ffb56a':'#96fffb')
        }
        r(x-2*s,y-5*s,4*s,3,red?'#c67969':'#3d91ac')
      }
    }
    cap(215,84,3);cap(303,80,3);cap(113,83,4)
    cap(264,83,6,true)
    r(257,66,12,17,ink);r(259,67,8,16,'#813e53');r(264,75,2,2,light)
    r(252,83,23,2,'#c07469')
    for(const x of [246,271]) {
      r(x,61,10,12,ink);r(x+1,62,8,9,light);r(x+4,62,2,9,'#e5875d');r(x,66,9,1,'#e5875d')
      r(x-1,72,12,2,'#703452')
    }
    for(let i=0;i<6;i++) r(253-i*3,85+i*3,20+i*2,2,'#6d4860')
    for(const x of [162,312,326]){
      r(x,0,14,95,ink);r(x+1,0,3,84,p[5])
      for(let i=0;i<16;i++){
        const u=x-26+rnd(55),y=rnd(14)
        r(u,y-9,16,13,ink);r(u+3,y+3,10,2,p[4])
        if(i%4===0)r(u+4,y,1,15+rnd(16),p[4])
      }
    }
    for(const x of [141,169,188,212,288,317,329])cap(x,91+rnd(10),1+rnd(2),x===188 || x===317)
    for(const x of [185,302]) {
      r(x,4,1,40,ink);r(x-3,42,7,10,ink);r(x-2,43,5,7,'#ffa95a');r(x-1,44,3,5,light)
    }
    for(let i=0;i<120;i++){
      const x=rnd(w),y=85+rnd(15)
      if(x<232||x>282)r(x,y,2,2,i%3?p[8]:p[7])
    }
  },
  animate({block,glint},t) {
    for(const x of [185,302,251,276]){
      const y=x===185||x===302?46:66
      const a=.5+.48*Math.sin(2.7*t+x)
      block(x-8,y-8,17,17,'#ffd279',.06+.1*a)
      block(x-5,y-5,11,11,'#ffb34e',.19*a)
      if(y===46)glint(x,y,2,'#fffbba',a)
    }
  },
  interact({block,glint},u,x,y) {
    // Three sprout spirits take turns hopping up from the glowing caps.
    const ink='#222045'
    for(let i=0;i<3;i++) {
      const v=(u-.065*(x<245?i:2-i))/.87
      if(v<=0||v>=1) continue
      const a=Math.min(1,v*9,(1-v)*9), hop=4*v*(1-v)
      const px=Math.round([207,236,301][i]+6*Math.sin(v*7+i)*hop)
      const py=Math.round([76,59,72][i]-(44-y*.11)*hop+3*Math.sin(16*v+i))
      const tint=['#7dfff0','#fff891','#ffb5de'][i], flap=Math.round(2*Math.cos(v*39))
      const draw=(dx,dy,w,h,c,alpha=1)=>block(px+dx,py+dy,w,h,c,a*alpha)
      draw(-12,-10,25,21,tint,.12);draw(-8,-8,17,17,tint,.2)
      for(const side of [-1,1]) {
        draw(side*8-2,-2+flap,5,3,'#e7ffff',.8)
        draw(side*6-1,0,3,3,tint)
        draw(side*3-1,5,3,2,tint)
      }
      draw(-6,-3,13,7,ink);draw(-4,-5,9,11,ink)
      draw(-5,-2,11,5,tint);draw(-3,-4,7,9,tint)
      draw(0,-7,1,4,'#81ee94');draw(-4,-9,4,3,'#b2ff86');draw(1,-8,3,2,'#73edab')
      for(const side of [-1,1]) {
        draw(side*2,-1,1,Math.abs(v-.32-i*.13)<.03?1:2,ink)
        draw(side*4,1,1,1,'#ff7489')
      }
      if(i===1) draw(-1,1,3,2,ink)
      else { draw(-1,2,3,1,ink);draw(i===0?-1:1,1,1,1,ink) }
      glint(px-9,py-7,2,tint,a*(.5+.5*Math.sin(17*v+i)))
    }
  },
}
