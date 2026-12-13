// The knowledge projects belong to this checkout, not to the user's game folder.
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const checkout = fileURLToPath(new URL('../../', import.meta.url))
export function gameWorkspace() {
  return resolve(process.env.DSH_MINECRAFT_ROOT || (process.platform === 'win32' && process.env.APPDATA) || homedir())
}
export function mechanismProject() {
  return resolve(process.env.DMCS_KNOWLEDGE_ROOT || join(checkout, 'knowledge', 'mechanisms'))
}
export function recipeProject() {
  return resolve(process.env.DMCS_RECIPE_ROOT || join(checkout, 'knowledge', 'recipes'))
}
export function rustTool(project, name) {
  return join(project, 'target', 'debug', name + (process.platform === 'win32' ? '.exe' : ''))
}
