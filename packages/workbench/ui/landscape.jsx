import React, {useLayoutEffect, useRef} from 'react'
import {paintSky} from './scenes/gallery.js'
import {createSkyEffects} from './sky-effects.js'

export function Tile({scene}) {
  const ref=useRef(null)
  useLayoutEffect(()=>paintSky(ref.current,scene,true),[scene])
  return <canvas ref={ref} width="20" height="20" aria-hidden="true" />
}

export function Landscape({scene, motion, status, t, instanceId, children, picker}) {
  const art=useRef(null), fx=useRef(null), effects=useRef(null)
  useLayoutEffect(()=>{
    paintSky(art.current,scene)
    const layer=createSkyEffects(fx.current,scene)
    effects.current=layer
    return ()=>layer.dispose()
  },[scene])
  useLayoutEffect(()=>effects.current.enable(motion==='full'),[scene,motion])
  useLayoutEffect(()=>effects.current.launch(status),[scene,status])
  const label=t(scene.id)+' · '+t('skySurprise')
  return <div className="vista" data-scene={scene.id}>
    <canvas ref={art} width="336" height="100" aria-hidden="true"/>
    <canvas ref={fx} id="sky-fx" width="336" height="100" aria-hidden="true"/>
    <div className="vista-copy">{children}</div>
    {picker?<button type="button" className="mini-choose" aria-haspopup="dialog"
      aria-label={t('changeInstance')} title={instanceId+'\n'+t('changeInstance')} onClick={picker}>
      <svg className="ic" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
    </button>:<button type="button" id="sky-play" aria-label={label} title={instanceId+'\n'+label}
      onClick={e=>effects.current.surprise(e)}/>}
  </div>
}
