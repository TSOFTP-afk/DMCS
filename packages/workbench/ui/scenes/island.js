// Original floating cabin, waterfall and torchlight from the V2 workbench.
export const island = {
  palette: ['#445aa9','#91aeed','#ffceac','#887da9','#536095','#314679','#182951','#78ca95','#328979'],
  paint({rect, rnd, w, p}) {
    for(let i=0;i<45;i++)rect(rnd(w),rnd(42),1,1,'#ffffff99');
    rect(245,14,21,21,'#fff0b9');rect(247,16,17,17,'#fff9d7');
    for(let i=0;i<17;i++){const x=rnd(w),y=rnd(49)+6;rect(x,y,12+rnd(28),2,'#ffe8cf88');rect(x+7,y-2,5+rnd(14),2,'#fff1d799')}
    for(let k=0;k<3;k++){
      for(let x=0;x<w;x+=3){let y=63+11*k+Math.floor(7*Math.sin(x/16+k*4)+8*Math.cos(x/32-k*2)+rnd(4));y-=y%3;rect(x,y,3,100,p[3+k]);if(k===0&&x%4===0)rect(x,y,3,2,'#f4c8bd88')}
    }
    function fir(x,y,n){rect(x-1,y-n*3,2,n*3,p[6]);for(let j=1;j<=n;j++){let r=1+Math.floor(j*.62);rect(x-r,y-n*4+j*3,2*r+1,4,p[6]);rect(x-r,y-n*4+j*3,r+1,2,p[8]);rect(x-r,y-n*4+j*3,r-1,1,p[7])}}
    function isle(x,y,n){for(let j=-n;j<n;j++){const dh=Math.max(1,Math.round(Math.sqrt(n*n-j*j)*.8)+rnd(3));let c=j<0?p[5]:p[6];rect(x+j*3,y,3,dh*3,c);rect(x+j*3,y,3,2+rnd(5),p[8]);rect(x+j*3,y,3,2,p[7]);if(j%3===0)rect(x+j*3,y+8,2,rnd(6),p[4]);}}
    isle(205,54,6);fir(201,54,4);fir(211,54,3);isle(321,39,5);fir(320,39,4);
    isle(274,63,14);fir(293,63,8);fir(302,63,5);fir(253,63,6);
    rect(248,63,5,37,'#67bddd');rect(248,63,2,32,'#adf3f8');rect(251,77,1,23,'#ecffff');
    rect(261,48,25,15,'#734758');rect(261,48,17,15,'#b37363');rect(261,48,2,15,'#543856');rect(276,48,2,15,'#543856');
    for(let i=0;i<6;i++){rect(257+2*i,48-2*i,32-4*i,2,'#4b3658');rect(258+2*i,47-2*i,22-4*i,1,'#ec9d63')}
    rect(280,36,4,9,'#5a405c');rect(279,35,6,2,'#382e4d');
    rect(265,53,6,6,'#ffce74');rect(267,53,1,6,'#ad664b');rect(265,55,6,1,'#ad664b');rect(273,55,3,8,'#513950');rect(280,54,3,4,'#ffa966');
    for(let x of [237,242,311]){rect(x,57,1,6,p[6]);rect(x-1,56,3,2,'#ffd478')}
    for(let x=0;x<165;x+=7)fir(x,101+rnd(10),5+rnd(9));
    for(let x=315;x<350;x+=6)fir(x,105+rnd(10),6+rnd(10));
  },
  interact({block:r}, u, target) {
    // Balloon, wicker basket and a waving traveller. Float clear of the cabin.
    const x=Math.round(210+(target-218)*.28+10*Math.sin(u*5))
    const y=Math.round(119-160*u+3*Math.sin(u*6))
    const ink='#462442',gold='#ffc158'
    for(let i=0;i<14;i++){
      const w=[6,10,12,14,14,14,14,14,13,12,10,8,6,5][i]
      r(x-w-1,y-14+i*2,2*w+2,2,ink)
      if(i===0 || i===13) continue
      r(x-w,y-14+i*2,2*w,2,i<8?'#ee5048':'#b3374b')
      r(x-Math.round(w*.72),y-14+i*2,Math.ceil(w*.4),2,i<8?'#fff6c1':gold)
      r(x+1,y-14+i*2,Math.ceil(w*.35),2,i<8?gold:'#e78544')
    }
    r(x-14,y-1,28,2,ink);r(x-13,y-1,26,1,gold)
    for(const side of [-5,5]) r(x+side,y+13,1,10,ink)
    r(x-3,y+16,6,7,ink);r(x-2,y+17,4,4,'#ffe1aa')
    r(x-1,y+18,1,1,ink);r(x+1,y+18,1,1,ink)
    r(x+3,y+20,3,1,ink);r(x+6,y+17+Math.sin(u*40),2,3,'#ffe1aa')
    r(x-5,y+22,10,6,ink);r(x-6,y+22,12,2,gold);r(x-4,y+24,8,3,'#b46241')
  },
  animate({block}, t) {
    // Expanding clusters of smoke drift with the wind, anchored to the chimney.
    for (let i=0; i<6; i++) {
      const u = (t*.27+i/6)%1, s = 2+Math.floor(u*6);
      const x = 282+u*(11+3*Math.sin(t+u*4)), y = 34-u*33;
      block(x-s/2,y-s,s,s,'#ffe9d9',.67*(1-u));
      block(x-s*.8,y-s-1,Math.ceil(s*.6),s-1,'#fff9ee',.36*(1-u));
    }
    for (let i=0; i<10; i++) {
      const y = 63+((t*45+i*8.5)%40);
      block(248+i%5,y,1,2+i%4,'#eaffff',.46+i%3*.2);
      if (i%2) block(246+i%9,y+3,1,1,'#bffbff',.8);
    }
    for (const x of [237,242,311]) {
      const flicker = .5+.5*Math.sin(t*9+x);
      block(x-3,54,7,6,'#ffc54e',.09+flicker*.12);
      block(x-1,55,3,2,'#ffb13e');
      block(x,54+Math.round(flicker),1,2,'#fffabb');
      const u = (t*.84+x*.23)%1;
      block(x+2*Math.sin(x+u*4),54-9*u,1,1,'#ffe877',1-u);
    }
    block(263,51,10,10,'#ffcd69',.08+.05*Math.sin(t*3));
  },
}
