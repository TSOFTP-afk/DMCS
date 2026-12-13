import React from 'react'
import css from './catalog.css'

const { useState, useEffect, useRef } = React
const categories = {
  mods: 'catMods', modpacks: 'catModpacks', datapacks: 'catDatapacks',
  resourcepacks: 'catResourcepacks', shaders: 'catShaders', vanilla: 'catVanilla',
}
const versionKinds = {
  release: 'catRelease', snapshot: 'catSnapshot', old_beta: 'catBeta', old_alpha: 'catAlpha', all: 'catAny',
}

// The community catalog is an offline demonstration, not a live package index.
// It deliberately has no host actions. Only the separate vanilla catalog can install files.
function file(game, loader, version, source, size, requires = []) {
  return { game, loader, version, source, size, requires }
}
const projects = [
  { id: 'jade', name: 'Jade', zh: '玉', icon: 'JA', category: 'catUtility', description: 'catJade', files: [
    file('1.20.1', 'Forge', '11.13.1', 'Modrinth', 0.53),
    file('1.20.1', 'Forge', '11.12.3', 'CurseForge', 0.51),
    file('1.21.1', 'NeoForge', '15.10.0', 'Modrinth', 0.62),
    file('1.21', 'Fabric', '15.2.0', 'CurseForge', 0.58),
  ] },
  { id: 'jei', name: 'Just Enough Items', zh: '物品管理器', icon: 'JE', category: 'catUtility', description: 'catJei', files: [
    file('1.20.1', 'Forge', '15.20.0', 'CurseForge', 1.54),
    file('1.20.1', 'Forge', '15.19.5', 'Modrinth', 1.52),
    file('1.21.1', 'NeoForge', '19.21.0', 'CurseForge', 1.71),
  ] },
  { id: 'ferrite', name: 'FerriteCore', zh: '铁氧体磁芯', icon: 'FC', category: 'catPerformance', description: 'catFerrite', files: [
    file('1.20.1', 'Forge', '6.0.1', 'Modrinth', 0.12),
    file('1.21.1', 'NeoForge', '7.1.0', 'CurseForge', 0.13),
    file('1.21', 'Fabric', '7.0.0', 'Modrinth', 0.12),
  ] },
  { id: 'embeddium', name: 'Embeddium', icon: 'EM', category: 'catPerformance', description: 'catEmbeddium', files: [
    file('1.20.1', 'Forge', '0.3.31', 'CurseForge', 1.22),
    file('1.20.1', 'Forge', '0.3.30', 'Modrinth', 1.20),
  ] },
  { id: 'cloth', name: 'Cloth Config API', zh: '布艺配置', icon: 'CL', category: 'catLibrary', description: 'catCloth', files: [
    file('1.20.1', 'Forge', '11.1.118', 'CurseForge', 1.15),
    file('1.21.1', 'NeoForge', '15.0.140', 'Modrinth', 1.21),
    file('1.21', 'Fabric', '15.0.127', 'Modrinth', 1.26),
  ] },
  { id: 'iris', name: 'Iris Shaders', icon: 'IR', category: 'catShaderSupport', description: 'catIris', files: [
    file('1.21.1', 'NeoForge', '1.8.8', 'Modrinth', 2.65, ['sodium']),
    file('1.21.1', 'NeoForge', '1.8.7', 'CurseForge', 2.61, ['sodium']),
    file('1.21', 'Fabric', '1.7.5', 'Modrinth', 2.44, ['sodium']),
  ] },
  { id: 'sodium', name: 'Sodium', zh: '钠', icon: 'SO', category: 'catPerformance', description: 'catSodium', files: [
    file('1.21.1', 'NeoForge', '0.6.13', 'Modrinth', 1.19),
    file('1.21', 'Fabric', '0.5.11', 'Modrinth', 0.96),
  ] },
  { id: 'fabric-api', name: 'Fabric API', icon: 'FA', category: 'catLibrary', description: 'catFabric', files: [
    file('1.21', 'Fabric', '0.102.0', 'Modrinth', 2.18),
    file('1.21.1', 'Fabric', '0.116.2', 'CurseForge', 2.26),
  ] },
  { id: 'oculus', name: 'Oculus', icon: 'OC', category: 'catShaderSupport', description: 'catOculus', files: [
    file('1.20.1', 'Forge', '1.8.0', 'CurseForge', 2.24, ['embeddium']),
  ] },
  { id: 'simply-optimized', kind: 'modpacks', name: 'Simply Optimized', icon: 'SO', category: 'catPerformance', description: 'catOptimized', files: [
    file('1.21', 'Fabric', '6.0', 'Modrinth', 18.4), file('1.21.1', 'Fabric', '6.2', 'Modrinth', 19.2),
  ] },
  { id: 'better-mc', kind: 'modpacks', name: 'Better MC', zh: '更好的 MC', icon: 'BM', category: 'catAdventure', description: 'catBetter', files: [
    file('1.20.1', 'Forge', 'v29', 'CurseForge', 84.6),
  ] },
  { id: 'vanilla-tweaks', kind: 'datapacks', name: 'Vanilla Tweaks', icon: 'VT', category: 'catSurvival', description: 'catTweaks', files: [
    file('1.20.1', '', '1.2.1', 'Modrinth', 0.22), file('1.21', '', '1.2.2', 'Modrinth', 0.23),
  ] },
  { id: 'terralith', kind: 'datapacks', name: 'Terralith', icon: 'TL', category: 'catWorldgen', description: 'catTerralith', files: [
    file('1.20.1', '', '2.4.11', 'CurseForge', 2.01), file('1.21.1', '', '2.5.8', 'Modrinth', 2.35),
  ] },
  { id: 'faithful', kind: 'resourcepacks', name: 'Faithful 32x', icon: '32', category: 'catClassic', description: 'catFaithful', files: [
    file('1.20.1', '', '6.0', 'CurseForge', 6.85), file('1.21.1', '', '6.1', 'Modrinth', 7.14),
  ] },
  { id: 'stay-true', kind: 'resourcepacks', name: 'Stay True', icon: 'ST', category: 'catNatural', description: 'catStayTrue', files: [
    file('1.20.1', '', '1.13', 'CurseForge', 5.25), file('1.21', '', '1.14', 'Modrinth', 5.41),
  ] },
  { id: 'complementary', kind: 'shaders', name: 'Complementary Reimagined', zh: '互补光影', icon: 'CR', category: 'catClassic', description: 'catComplementary', files: [
    file('1.20.1', 'Forge', 'r5.3.3', 'Modrinth', 0.64, ['oculus']),
    file('1.21', 'Fabric', 'r5.3.3', 'Modrinth', 0.64, ['iris']),
    file('1.21.1', 'NeoForge', 'r5.3.3', 'Modrinth', 0.64, ['iris']),
  ] },
  { id: 'bsl', kind: 'shaders', name: 'BSL Shaders', icon: 'BS', category: 'catCinema', description: 'catBsl', files: [
    file('1.20.1', 'Forge', '8.2', 'CurseForge', 1.08, ['oculus']),
  ] },
]
const byId = new Map(projects.map(p => [p.id, p]))
const unique = list => [...new Set(list)]
const scope = f => [f.game, f.loader].filter(Boolean).join(' · ')
const matches = (f, target) => f.game === target?.gameVersion && (!f.loader || f.loader === target.loader)
const metadata = f => f.source + ' · ' + f.size.toFixed(2) + ' MiB'
const label = (p, t) => !p.zh || t('overview') === 'Overview' ? p.name : p.zh + ' · ' + p.name

function planFiles(project, release, plan = new Map()) {
  if (plan.has(project.id)) return plan
  plan.set(project.id, { project, release })
  for (const id of release?.requires ?? []) {
    const dependency = byId.get(id)
    const match = dependency.files.find(f => f.game === release.game && f.loader === release.loader)
    planFiles(dependency, match, plan)
  }
  return plan
}

function Back({ onClick, children }) {
  return <button type="button" className="text-link cat-back" onClick={onClick}>← {children}</button>
}

function Target({ instances, target, onTarget, t }) {
  return <label className="cat-box row-between wrapped small muted">
    <span>{t('catTarget')}</span>
    {instances.length ? <select value={target?.id || ''} onChange={e => onTarget(e.target.value)}>
      {instances.map(i => <option key={i.id} value={i.id}>{[i.name, i.gameVersion, i.loader].filter(Boolean).join(' · ')}</option>)}
    </select> : t('catNone')}
  </label>
}

function SamplePlan({ project, release, target, picker, t, back }) {
  const destination = { mods: 'mods', resourcepacks: 'resourcepacks', shaders: 'shaderpacks', datapacks: 'saves/〈' + t('catWorld') + '〉/datapacks' }
  return <div className="stack">
    <Back onClick={back}>{t('catBackFiles')}</Back>
    <h2>{t('catPreview')}</h2>
    <p>{label(project, t)} · {scope(release)}</p>
    {project.kind === 'modpacks'
      ? <p className="cat-box">{t('catNewPack')} · {project.name}</p>
      : <>{picker}
        <div className="small muted" role="status">
          {target && !matches(release, target)
            ? <span className="cat-error">{t('catMismatch')}</span>
            : target && <code>{target.gameDirectory}/{destination[project.kind || 'mods']}</code>}
        </div></>}
    <div className="cat-box">
      <h3>{t('catDependencies')}</h3>
      {Array.from(planFiles(project, release).values(), item =>
        <div key={item.project.id} className="cat-row">
          <strong>{item.project.name} {item.release?.version}</strong>
          <span className="small muted">{item.release ? metadata(item.release) : t('catUnresolved')}</span>
        </div>)}
    </div>
  </div>
}

function Files({ project, game, source, target, t, onFilter, onDependency, choose, back, nested }) {
  const available = project.files.filter(f => !source || source === f.source)
  const versions = unique(available.map(f => f.game))
  const files = available.filter(f => !game || f.game === game)
  const groups = unique(files.map(scope)).map(key => files.filter(f => scope(f) === key))
  groups.sort(([a], [b]) => Number(matches(b, target)) - Number(matches(a, target)))
  return <div className="stack">
    <Back onClick={back}>{t(nested ? 'catBackProject' : 'catBack')}</Back>
    <div className="row"><span className="cat-icon">{project.icon}</span><h2>{label(project, t)}</h2></div>
    <p className="muted">{t(project.description)}</p>
    <span className="small muted">{t(project.category)} · {unique(available.map(f => f.source)).join(' / ')}</span>
    <div className="cat-switch" role="group" aria-label={t('catFilterVersion')}>
      {['', ...versions].map(key => <button key={key} type="button" aria-pressed={game === key}
        onClick={() => onFilter(key)}>{key || t('catAny')}</button>)}
    </div>
    {groups.map((group, index) => {
      const key = scope(group[0])
      return <details key={key} open={index === 0}>
        <summary><strong>{key}</strong> · {t('catFiles')} {group.length}
          {project.kind !== 'modpacks' && matches(group[0], target) && <span className="cat-badge">{t('catMatched')}</span>}
        </summary>
        {unique(group.flatMap(f => f.requires)).map(id => <button className="cat-dep" type="button" key={id}
          onClick={() => onDependency(byId.get(id), group[0].game)}>
          {t('catRequires')} · {label(byId.get(id), t)} ›</button>)}
        {group.map(f => <div key={f.source + f.version} className="cat-row">
          <div className="cat-copy"><strong>{project.name} {f.version}</strong><span className="small muted">{metadata(f)}</span></div>
          <button className="btn" type="button" onClick={() => choose(f)}
            aria-label={[t('catChooseFile'), project.name, f.version, f.source].join(' ')}>{t('catChooseFile')}</button>
        </div>)}
      </details>
    })}
  </div>
}

function Samples({ kind, t, instances, instance, onVanilla }) {
  const [targetId, setTargetId] = useState('')
  const [filters, setFilters] = useState({})
  const [trail, setTrail] = useState([])
  const [release, setRelease] = useState(null)
  const section = useRef(null)
  const current = trail.at(-1)
  const target = instances.find(i => i.id === targetId) || instance || instances[0]
  const picker = <Target instances={instances} target={target} onTarget={setTargetId} t={t} />
  const entries = projects.filter(p => (p.kind || 'mods') === kind)
  const available = entries.flatMap(p => p.files)
  const term = filters.query?.trim().toLowerCase()
  const filter = (key, value) => setFilters(prev => ({ ...prev, [key]: value }))
  const results = entries.flatMap(p => {
    if (filters.category && p.category !== filters.category) return []
    if (term && ![p.name, p.zh, p.id, t(p.category), t(p.description)].join(' ').toLowerCase().includes(term)) return []
    const files = p.files.filter(f =>
      (!filters.game || filters.game === f.game) && (!filters.loader || filters.loader === f.loader) &&
      (!filters.source || filters.source === f.source) && (!filters.compatible || !target || matches(f, target)))
    return files.length ? [{ p, files }] : []
  })

  function selector(key, title, options) {
    return <label className="label-stack small muted">{t(title)}
      <select value={filters[key] || ''} onChange={e => filter(key, e.target.value)}>
        <option value="">{t('catAny')}</option>
        {unique(options).map(value => <option key={value} value={value}>{key === 'category' ? t(value) : value}</option>)}
      </select>
    </label>
  }

  const open = (project, game, source) => setTrail(prev => [...prev, { project, game, source }])
  const back = () => release ? setRelease(null) : setTrail(prev => prev.slice(0, -1))
  useEffect(() => {
    if (current) section.current?.focus()
  }, [current?.project, release])

  return <div className="stack" ref={section} tabIndex={-1}>
    <div className="row-between wrapped small muted cat-note">
      <span><strong>{t('catExample')}</strong> · {t('catPreviewOnly')}</span>
      <button type="button" className="text-link" onClick={onVanilla}>{t('catLive')} →</button>
    </div>
    {release ? <SamplePlan {...{ t, target, picker, release, back }} project={current.project} />
      : current ? <Files {...{ ...current, target, t, back }} nested={trail.length > 1} onDependency={open}
        onFilter={game => setTrail([...trail.slice(0, -1), { ...current, game }])} choose={setRelease} />
      : <>
        <h2>{t(categories[kind])}</h2>
        {kind !== 'modpacks' && picker}
        <input type="search" className="input" placeholder={t('catSearch')} aria-label={t('catSearch')}
          value={filters.query || ''} onChange={e => filter('query', e.target.value)} />
        <div className="cat-filters">
          {selector('game', 'catGame', available.map(f => f.game))}
          {available.some(f => f.loader) && selector('loader', 'catLoader', available.map(f => f.loader))}
          {selector('source', 'catSource', available.map(f => f.source))}
          {selector('category', 'catCategory', entries.map(p => p.category))}
        </div>
        <div className="row-between wrapped">
          {kind !== 'modpacks' && target && <label className="row small muted">
            <input type="checkbox" checked={!!filters.compatible} onChange={e => filter('compatible', e.target.checked)} />
            {t('catCompatible')}
          </label>}
          <button type="button" className="btn btn-quiet" onClick={() => setFilters({})}>{t('catReset')}</button>
        </div>
        <div>
          <h3 className="cat-results" aria-live="polite">{t('catProjects')} · {results.length}</h3>
          {results.length === 0 && <p className="cat-row muted">{t('catNoMatch')}</p>}
          {results.map(({ p, files }) =>
            <button key={p.id} type="button" className="cat-card"
              onClick={() => open(p, filters.game || (filters.compatible && target?.gameVersion) || '', filters.source)}>
              <span className="cat-icon" aria-hidden="true">{p.icon}</span>
              <span className="cat-copy">
                <strong>{label(p, t)}</strong>
                <span className="small muted">{t(p.description)}</span>
                <span className="small muted">{unique(files.map(scope)).join(' / ')}</span>
                <span className="row wrapped cat-meta">
                  <span className="cat-badge">{t(p.category)}</span>
                  {unique(files.map(f => f.source)).map(source => <span className="cat-badge" key={source}>{source}</span>)}
                </span>
              </span>
              <span aria-hidden="true" className="muted">›</span>
            </button>)}
        </div>
      </>}
  </div>
}

function Vanilla({ t, instances, select, install, tasks, invoke, describeError }) {
  const [kind, setKind] = useState('release')
  const [query, setQuery] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [catalog, setCatalog] = useState({ loading: true })
  const [preview, setPreview] = useState(null)
  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const heading = useRef(null)
  const lock = useRef(false)
  const installs = tasks.filter(task => task.kind === 'install')
  const busy = submitting || installs.some(item => item.status === 'pending')
  const task = installs.find(item => item.id === preview?.id)
  const pending = submitting || task?.status === 'pending'
  const installed = new Set(instances.map(item => item.id))
  for (const item of installs) if (item.status === 'done') installed.add(item.id)

  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    setCatalog({ loading: true })
    const timer = setTimeout(async () => {
      try {
        const { versions } = await invoke('list_download_versions', { kind, query: query.trim(), limit: 100 }, signal)
        if (!signal.aborted) setCatalog({ versions })
      } catch (error) {
        if (!signal.aborted) setCatalog({ error })
      }
    }, 220)
    return () => { clearTimeout(timer); request.abort() }
  }, [kind, query, refresh, invoke])
  useEffect(() => { if (preview) heading.current?.focus() }, [preview])

  async function confirm() {
    if (lock.current || busy || !preview || installed.has(preview.id)) return
    lock.current = true
    setSubmitting(true)
    setSubmitError('')
    try { await install(preview.id) }
    catch (error) { setSubmitError(describeError(error)) }
    finally { lock.current = false; setSubmitting(false) }
  }

  function openButton(id) {
    return <button className="btn" type="button" onClick={() => select(id)}>{t('catOpen')}</button>
  }

  return <div className="stack">
    <ol className="cat-steps" aria-label={t('catSteps')}>
      <li aria-current={!preview ? 'step' : undefined}>1 · {t('catChoose')}</li>
      <li aria-current={preview ? 'step' : undefined}>2 · {t('catPreview')}</li>
    </ol>
    {preview ? <>
      <Back onClick={() => { setPreview(null); setSubmitError('') }}>{t('catReturn')}</Back>
      <h2 ref={heading} tabIndex={-1}>Minecraft {preview.id}</h2>
      <p className="small muted">{t('catOfficial')} · {t(versionKinds[preview.type])} · {preview.releaseTime?.slice(0, 10)}</p>
      <div className="cat-box">
        <h3>{t('catContents')}</h3>
        <div className="cat-row"><span>{t('catClient')}</span><code>versions/{preview.id}</code></div>
        <div className="cat-row"><span>{t('catLibraries')}</span><code>libraries</code></div>
        <div className="cat-row"><span>{t('catAssets')}</span><code>assets</code></div>
      </div>
      {installed.has(preview.id) ? <div className="row wrapped" role="status">{t('catInstalled')} {openButton(preview.id)}</div> : <>
        <p>{t('catNotice')}</p>
        {pending ? <div className="stack" role="status">
          {t('catInstalling')}<progress aria-label={t('catInstalling')} />
        </div> : <>
          {(submitError || task?.error) && <p className="cat-error" role="alert">{submitError || task.error}</p>}
          <div className="row wrapped">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={confirm}>{t('catConfirm')} · {preview.id}</button>
            {busy && <span role="status" className="small muted">{t('catBusy')}</span>}
          </div>
        </>}
      </>}
    </> : <>
      <div className="row-between wrapped"><h2>{t('catVanilla')}</h2><span className="small muted">{t('catOfficial')}</span></div>
      <div className="cat-query row wrapped">
        <input className="input" type="search" value={query} maxLength={100} onChange={e => setQuery(e.target.value)}
          placeholder={t('catQuery')} aria-label={t('catQuery')} />
        <select value={kind} aria-label={t('catKind')} onChange={e => setKind(e.target.value)}>
          {Object.entries(versionKinds).map(([key, name]) => <option key={key} value={key}>{t(name)}</option>)}
        </select>
        <button className="btn" type="button" onClick={() => setRefresh(i => i + 1)}>{t('catRefresh')}</button>
      </div>
      {catalog.loading && <p role="status" className="muted">{t('catLoading')}</p>}
      {catalog.error && <p role="alert" className="cat-error">{describeError(catalog.error)}</p>}
      {catalog.versions?.length === 0 && <p className="muted" role="status">{t('catEmpty')}</p>}
      {catalog.versions?.length === 100 && <p className="small muted">{t('catLimit')}</p>}
      <div>
        {catalog.versions?.map(version => <div className="cat-row" key={version.id}>
          <div className="cat-copy"><strong>{version.id}</strong>
            <span className="small muted">{t(versionKinds[version.type])} · {version.releaseTime?.slice(0, 10)}</span>
          </div>
          {installed.has(version.id)
            ? <div className="row"><span className="small muted">{t('catInstalled')}</span>{openButton(version.id)}</div>
            : <button className="btn vanilla-version" type="button" onClick={() => setPreview(version)}>
              {t('catPreview')} ›</button>}
        </div>)}
      </div>
    </>}
  </div>
}

export function Catalog({ t, instances, instance, select, install, tasks = [], invoke, describeError, initialTab = 'mods', onTabChange }) {
  const [kind, setKind] = useState(initialTab)
  useEffect(() => setKind(initialTab), [initialTab])
  function switchTab(next) {
    setKind(next)
    onTabChange?.(next)
  }
  const names = Object.keys(categories)
  const id = React.useId()
  function onKeyDown(event) {
    const i = names.indexOf(kind)
    const keys = { ArrowLeft: (i + names.length - 1) % names.length, ArrowRight: (i + 1) % names.length, Home: 0, End: names.length - 1 }
    if (!Object.hasOwn(keys, event.key)) return
    event.preventDefault()
    event.stopPropagation()
    const next = keys[event.key]
    switchTab(names[next])
    event.currentTarget.children[next].focus()
  }
  return <div className="mcl-catalog stack">
    <style>{css}</style>
    <div className="cat-switch download-tabs" role="tablist" aria-label={t('catTypes')} onKeyDown={onKeyDown}>
      {names.map(k => <button key={k} id={id + k} type="button" role="tab" aria-selected={kind === k}
        tabIndex={kind === k ? 0 : -1} aria-controls={id} onClick={() => switchTab(k)}>{t(categories[k])}</button>)}
    </div>
    <section role="tabpanel" id={id} aria-labelledby={id + kind}>
      {kind === 'vanilla'
        ? <Vanilla {...{ t, instances, select, install, tasks, invoke, describeError }} />
        : <Samples key={kind} {...{ kind, t, instances, instance }} onVanilla={() => switchTab('vanilla')} />}
    </section>
  </div>
}
