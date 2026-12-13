import {island} from './island.js'
import {lighthouse, sakura} from './coast.js'
import {windmill, railway} from './valley.js'
import {cavern, airship, grove} from './fantasy.js'
import {shuffledPicker} from './shuffle.js'

// Each panorama owns its weather, firework silhouette and four spark colours.
export const gallery = [
  {id:'island', ...island, weather:'fireflies', burst:'star', colors:['#ffef96','#ffcd59','#96ffdc','#edfff2']},
  {id:'lighthouse', ...lighthouse, weather:'glints', burst:'ring', colors:['#afffff','#55e5ff','#fff9ce','#ffca61']},
  {id:'sakura', ...sakura, weather:'petals', burst:'flower', colors:['#ff87ba','#ffdbef','#ffb8ed','#fff7c7']},
  {id:'windmill', ...windmill, weather:'leaves', burst:'wheel', colors:['#ffd459','#fff9ba','#c0ff75','#fffffa']},
  {id:'railway', ...railway, weather:'snow', burst:'snowflake', colors:['#aef3ff','#a7d3ff','#a5ffdf','#ffffff']},
  {id:'cavern', ...cavern, weather:'embers', burst:'diamond', colors:['#e996ff','#b490ff','#85f6ff','#fff0ff']},
  {id:'airship', ...airship, weather:'glints', burst:'heart', colors:['#ff777c','#ffbd68','#fff4ac','#fffaff']},
  {id:'grove', ...grove, weather:'fireflies', burst:'clover', colors:['#94ffd6','#87effc','#ffc57a','#fff7bd']},
]

// The map belongs to one conversation so filtering and remounting don't reroll it.
export function createSceneDeck(random = Math.random) {
  const assigned = new Map()
  const pick = shuffledPicker(gallery,random)
  return instances => {
    for (const {id} of instances) {
      if (!assigned.has(id)) assigned.set(id,pick())
    }
    return new Map(instances.map(({id})=>[id,assigned.get(id)]))
  }
}

export function paintSky(canvas, scene, small=false) {
  const g=canvas.getContext('2d'), w=canvas.width, h=canvas.height
  const p=scene.palette
  let seed=(gallery.indexOf(scene)+1)*1037
  const rnd=n=>{seed=(seed*16807)%2147483647;return Math.floor(n*seed/2147483647)}
  const rect=(x,y,ww,hh,col)=>{
    g.fillStyle=col
    g.fillRect(Math.floor(x),Math.floor(y),ww,hh)
  }
  const gradient=g.createLinearGradient(0,0,0,h)
  gradient.addColorStop(0,p[0])
  gradient.addColorStop(.6,p[1])
  gradient.addColorStop(1,p[2])
  rect(0,0,w,h,gradient)
  if (!small) {
    scene.paint({rect,rnd,w,h,p})
    return
  }
  // Match the roster block to the panorama without redrawing a whole scene.
  for(let i=0;i<8;i++){
    const rise=Math.floor(i/2)
    rect(9-i,10-rise,1,8,p[5])
    rect(10+i,10-rise,1,8,p[6])
    rect(9-i,3+rise,1,7-2*rise,p[7])
    rect(10+i,3+rise,1,7-2*rise,p[7])
    rect(9-i,10-rise,1,2+rnd(2),p[8])
    rect(10+i,10-rise,1,1+rnd(2),p[8])
  }
}
