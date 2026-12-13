export async function invoke(action, args = {}, signal) {
  const response = await fetch(new URL('api/minecraft-launcher', document.baseURI), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, args }), signal,
  })
  const result = await response.json().catch(() => null)
  if (result?.ok === true && response.ok) return result.value
  const error = new Error(result?.error || `HTTP ${response.status}`)
  error.status = response.status
  throw error
}

export function loaderLabel(item, t) {
  if (!item.loader) return t('unknown')
  return [item.loader, item.loaderVersion].filter(Boolean).join(' ')
}

export function instanceSubtitle(item, t) {
  return [item.gameVersion, loaderLabel(item, t)].filter(Boolean).join(' · ')
}
