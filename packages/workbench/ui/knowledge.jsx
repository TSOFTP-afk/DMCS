import React, { createElement as h, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { invoke } from './api.js'
function Button({styleName, ...props}) {
  return <button className="btn btn-primary" {...props}/>
}
export function KnowledgePanel({ instance, t, describeError, showMap, term, memory }) {
  const saved = term ? null : memory.knowledge
  const [query, setQuery] = useState(term?.label || saved?.query || '')
  const [recipeId, setRecipeId] = useState(saved?.recipeId || '')
  const [phase, setPhase] = useState(saved?.phase || { kind: 'idle' })
  const [reference, setReference] = useState(term?.version ?? saved?.reference ?? (instance.gameVersion ? '' : '1.20.1'))
  const [versions] = useState(() => term?.versions || saved?.versions || ['1.20.1','1.16.5'])
  const request = useRef(null)
  useLayoutEffect(() => {
    // An aborted fetch cannot finish after a remount. Preserve the inputs, not
    // a permanent "busy" indicator; only a new explicit submit may retry it.
    memory.knowledge = {query, recipeId, reference, versions, phase:phase.kind === 'busy' ? {kind:'idle'} : phase}
  }, [memory, query, recipeId, reference, versions, phase])
  useEffect(() => {
    if (term) void run()
    return () => request.current?.abort()
  }, [])
  async function run(event, follow) {
    event?.preventDefault()
    const inputId = follow ? (follow.recipeOutput ?? '') : recipeId.trim()
    if (inputId && !/^(?:java:item:)?[a-z0-9_.-]+:[a-z0-9_./-]+$/.test(inputId)) {
      setPhase({ kind: 'error', message: t('recipeIdInvalid') })
      return
    }
    const recipeOutput = inputId && (inputId.startsWith('java:item:') ? inputId : `java:item:${inputId}`)
    const text = follow?.query ?? (query.trim() || recipeOutput)
    if (!text) return
    if (follow) {
      setQuery(text)
      setRecipeId(inputId)
    }
    request.current?.abort()
    const abort = new AbortController()
    request.current = abort
    setPhase({ kind: 'busy' })
    try {
      const args = reference ? {version:reference, query:text} : {id:instance.id, query:text}
      if (recipeOutput) args.recipeOutput = recipeOutput
      if (follow?.linkOffset) args.linkOffset = follow.linkOffset
      const value = await invoke('query_knowledge', args, abort.signal)
      if (!abort.signal.aborted) setPhase({ kind: 'done', value, args })
    } catch (error) {
      if (!abort.signal.aborted) setPhase({ kind: 'error', message: describeError(error) })
    }
  }
  const response = phase.value
  const result = response?.result
  const items = Object.values(result?.context?.knowledge ?? {}).map(item => item.record ?? item)
  const recipes = Object.values(result?.context?.recipes ?? {}).map(item => item.record ?? item)
  const sources = Object.values(result?.context?.sources ?? {})
  const scopeMissing = result?.outcome === 'scope_not_indexed'
    || result?.reason_codes?.includes('knowledge_scope_not_indexed')
  return h('div', {className:'stack'},
    <div className="row-between wrapped">
      <select aria-label={t('version')} value={reference} onChange={e=>{
        request.current?.abort()
        setPhase({kind:'idle'})
        setReference(e.target.value)
      }}>
        {instance.gameVersion&&<option value="">{t('kbCurrent')} · {instance.gameVersion}</option>}
        {versions.map(version=><option key={version} value={version}>{t('kbReference')} · {version}</option>)}
      </select>
      <button className="btn star-action" onClick={()=>showMap('knowledge',query,reference || instance.gameVersion)}>{t('kbMap')}</button>
    </div>,
    h('form', { className: 'mcl-query', onSubmit: run },
      h('input', { className: 'mcl-input', value: query, type: 'search', maxLength: 300,
        placeholder: t('question'), 'aria-label': t('searchKnowledge'), onChange: event => setQuery(event.target.value) }),
      h(Button, { type: 'submit', styleName: 'primary', disabled: (!query.trim() && !recipeId.trim()) || phase.kind === 'busy' },
        t(phase.kind === 'busy' ? 'querying' : 'searchKnowledge')),
      h('label', { className: 'mcl-recipe-input' }, t('recipeId'),
        h('input', { className: 'mcl-input', value: recipeId, type: 'text', maxLength: 200, placeholder: 'minecraft:hopper',
          autoCapitalize: 'off', spellCheck: false, onChange: event => setRecipeId(event.target.value) }))),
    phase.kind === 'busy' ? <progress aria-label={t('querying')}/> : null,
    phase.kind === 'error' ? h('p', { className: 'mcl-status', role: 'alert', 'data-error': 'true' }, phase.message) : null,
    response ? h('div', { className: 'mcl-result', 'aria-live': 'polite' },
      response.note ? h('p', { className: 'mcl-muted' }, response.note) : null,
      result?.release_id ? h('p', { className: 'mcl-muted' }, `${t('release')} · ${result.release_id}`) : null,
      response.scope?.version ? h('p', { className: 'mcl-muted' }, `${t('version')} · ${response.scope.version}`) : null,
      scopeMissing || result?.status === 'partial'
        ? h('p', { className: 'mcl-status' }, t(scopeMissing ? 'scopeUnavailable' : 'partialKnowledge')) : null,
      items.map((item, index) => h('article', { key: item.variant_id ?? item.id ?? index },
        h('h3', null, item.title ?? item.id), h('p', null, item.summary ?? item.content))),
      recipes.length ? h('div', null, h('h3', null, t('recipes')),
        recipes.map((recipe, index) => h(Recipe, { key: recipe.id ?? index, recipe, t }))) : null,
      h(RecipeLinks, { index: result?.recipe_index, t, open: query => run(null, { query }),
        page: linkOffset => run(null, { ...phase.args, linkOffset }) }),
      !items.length && !recipes.length && !scopeMissing ? h('p', null, t('noKnowledge')) : null,
      sources.length ? h('div', null, h('h3', null, t('sources')),
        h('ul', null, ...sources.map((source, index) => h('li', { key: source.id ?? index },
          source.locator ?? source.receipt ?? source.id)))) : null) : null)
}

function RecipeLinks({ index, t, open, page }) {
  if (!index || index.status === 'scope_not_indexed') return null
  if (index.status === 'no_match') return <p className="mcl-muted">{t('linksEmpty')}</p>
  if (index.status !== 'ok') return <p className="mcl-muted">{t('linksUnavailable')}</p>
  const reverse = index.direction === 'recipe_to_knowledge'
  return <section className="stack">
    <h3>{reverse ? t('relatedNodes') : t('relatedRecipes')} · {index.total}</h3>
    <p className="mcl-muted">{t('linkMeaning')}</p>
    {index.truncated_seeds && <p className="mcl-status">{t('linkPartial')}</p>}
    {index.links.map(({ node_id, recipe_id, item_id, serializer, kind, binding, evidence_id }, row) => {
      const node = index.knowledge[node_id]
      const recipe = index.recipes[recipe_id]
      return <article key={row}>
        <button className="text-link" type="button" onClick={() => open(reverse ? 'node:' + node_id : 'recipe:' + recipe_id)}>
          {reverse ? node.title : recipe_id} ↗
        </button>
        <p>{reverse ? recipe_id : node.title} · {t(kind)} · {item_id ?? serializer ?? evidence_id}</p>
        {reverse && <p>{node.summary}</p>}
        <small className="mcl-muted">{binding ? binding + ' · ' : ''}{recipe.evidence.path}</small>
      </article>
    })}
    <div className="row-between wrapped">
      {index.offset > 0 && <button type="button" className="text-link" onClick={() => page(Math.max(0, index.offset - index.limit))}>{t('linksPrevious')}</button>}
      <span>{index.offset + 1}–{index.offset + index.links.length} / {index.total}</span>
      {index.has_more && <button type="button" className="text-link" onClick={() => page(index.offset + index.limit)}>{t('linksNext')}</button>}
    </div>
  </section>
}

function Recipe({ recipe, t }) {
  const ingredients = recipe.ingredients?.map(ingredient => {
    const alternatives = ingredient.alternatives?.map(alternative =>
      alternative.item ?? (alternative.tag ? `#${alternative.tag}` : alternative.items?.join(' / '))).filter(Boolean)
    if (!alternatives?.length) return null
    return `${alternatives.join(' / ')}${ingredient.count > 1 ? ` ×${ingredient.count}` : ''}`
  }).filter(Boolean) ?? []
  return h('article', null,
    h('h4', null, recipe.id ?? recipe.result?.item),
    ingredients.length ? h('p', null, `${t('ingredients')} · ${ingredients.join('，')}`) : null,
    recipe.evidence?.path ? h('p', null, `${t('sources')} · ${recipe.evidence.path}`) : null)
}
