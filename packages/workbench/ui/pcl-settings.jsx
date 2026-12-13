import React, {useEffect, useRef, useState} from 'react'
import {invoke} from './api.js'
import {Icon} from './common.jsx'

export function PclSettings({prefs, settings, t}) {
  const saved = prefs.pclRoot
  const [path, setPath] = useState(saved)
  const [preview, setPreview] = useState(null)
  const [pending, setPending] = useState(false)
  const [failure, setFailure] = useState('')
  const current = useRef(null)

  function cancel() {
    current.current?.abort()
    current.current = null
  }
  function edit(value) {
    cancel()
    setPath(value)
    setPreview(null)
    setFailure('')
    setPending(false)
  }
  async function read(args) {
    cancel()
    const request = current.current = new AbortController()
    setPending(true)
    setPreview(null)
    setFailure('')
    try {
      const data = await invoke('preview_pcl_settings', args, request.signal)
      if (request.signal.aborted) return
      setPath(data.root)
      setPreview(data)
    } catch (e) {
      if (!request.signal.aborted) setFailure([401,403].includes(e.status) ? 'login' :
        /未知的启动器操作|Unknown launcher action/i.test(e.message) ? 'restartRequired' : 'pclFailure')
    } finally {
      if (!request.signal.aborted) setPending(false)
    }
  }
  useEffect(() => {
    if (saved) read({root:saved})
    return cancel
  }, [])

  const linked = preview && preview.root === saved
  const text = (prefix, id) => id == null ? t('pclMissing') : t(prefix + id)
  return <section className="pref-card pcl-settings" aria-labelledby="pcl-heading">
    <div className="row-between wrapped">
      <h3 id="pcl-heading"><Icon name="folder"/>{t('pclHeading')}</h3>
      {saved&&<button type="button" className="text-link forget-pcl" onClick={()=>{
        edit('')
        settings.save({pclRoot:''})
      }}>{t('pclForget')}</button>}
    </div>
    <form className="stack" onSubmit={e=>{
      e.preventDefault()
      if(path.trim()&&!pending) read({root:path.trim()})
    }}>
      <div className="row-between wrapped">
        <label htmlFor="pcl-root">{t('pclRoot')}</label>
        <button className="text-link" type="button" disabled={pending} onClick={()=>read({workspace:true})}>
          {t('pclWorkspace')}
        </button>
      </div>
      <div className="path-control">
        <input id="pcl-root" autoComplete="off" spellCheck={false} value={path} maxLength={1024}
          placeholder="D:\Games" onChange={e=>edit(e.target.value)} aria-describedby="pcl-help"/>
        <button className={preview&&!linked?'btn':'btn btn-primary'} type="submit" disabled={pending||!path.trim()}>
          {t('pclRead')}
        </button>
      </div>
      <p id="pcl-help" className="small muted">{t('pclHelp')}</p>
    </form>
    {saved&&saved!==path&&<p className="small muted">{t('pclKept')} <bdi>{saved}</bdi></p>}
    <div className="pcl-preview" aria-busy={pending}>
      <div className="row-between wrapped">
        <b>{t('pclPreview')}</b>
        {preview&&<span className={linked&&!prefs.storageError?'pcl-saved':'small muted'} role="status">
          {t(linked&&!prefs.storageError?'pclSaved':'pclUnsaved')}
        </span>}
      </div>
      {pending?<p role="status">{t('pclChecking')}</p>:failure?<p role="alert">{t(failure)}</p>:preview?
        <dl aria-live="polite">
          <dt>{t('pclOffline')}</dt><dd>{preview.offline.join(' · ')||t('pclMissing')}</dd>
          <dt>{t('pclMicrosoft')}</dt><dd>{preview.microsoft.join(' · ')||t('pclMissing')}</dd>
          <dt>{t('pclIsolation')}</dt><dd>{text('pclIsolation',preview.isolation)}</dd>
          {preview.windowMode!=null&&<><dt>{t('pclWindow')}</dt>
            <dd>{text('pclWindow',preview.windowMode)}{preview.gameSize&&' · '+preview.gameSize.join(' × ')}</dd></>}
          {preview.launcherSize&&<><dt>{t('pclSize')}</dt><dd>{preview.launcherSize.join(' × ')}</dd></>}
        </dl>:<p className="muted">{t('pclReadHint')}</p>}
      <div className="row-between wrapped pcl-confirm">
        <p className="small muted">{t('pclPrivacy')}</p>
        <button className="btn btn-primary" type="button" disabled={!preview||(linked&&!prefs.storageError)}
          onClick={()=>settings.save({pclRoot:preview.root})}>{t('pclSave')}</button>
      </div>
    </div>
  </section>
}
