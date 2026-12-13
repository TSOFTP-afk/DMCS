import { createLauncher, webActions } from './launcher.mjs';
import { previewPclSettings } from './pcl-settings.mjs';

const routePath = '/api/minecraft-launcher';
const actions = new Set(webActions);

export const inject = ['webServer'];

function reply(response, status, payload) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}

async function readPayload(request) {
  // Keep consuming the body when it exceeds the limit so the error response can complete.
  const limit = 16 * 1024;
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length <= limit) chunks.push(chunk);
  }
  if (length > limit) throw Object.assign(new Error('请求过长'), { status: 413 });
  const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('请求必须是 JSON 对象');
  }
  return payload;
}

export function apply(ctx, config = {}) {
  const runAction = createLauncher(config, { web: true });

  async function invoke(action, args = {}) {
    if (!actions.has(action)) {
      throw new Error('未知的启动器操作');
    }
    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      throw new Error('操作参数必须是 JSON 对象');
    }
    return runAction(action, args);
  }

  ctx.provide('minecraftLauncher', { invoke });

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: routePath,
    auth: 'required',
    async handler(request, response, peer) {
      if (peer?.principal.kind !== 'owner') return reply(response, 403, { ok: false, error: '需要主机所有者权限' });
      if (request.method !== 'POST') {
        response.setHeader('allow', 'POST');
        return reply(response, 405, { ok: false, error: '请使用 POST' });
      }
      const mediaType = String(request.headers['content-type']).split(';', 1)[0].trim().toLowerCase();
      if (mediaType !== 'application/json') return reply(response, 415, { ok: false, error: '需要 JSON 请求' });

      try {
        const { action, args } = await readPayload(request);
        // Local configuration paths are private to the owner UI, not the
        // shared launcher service used by agent tools.
        const value = action === 'preview_pcl_settings'
          ? await previewPclSettings(args, config)
          : await invoke(action, args);
        reply(response, 200, { ok: true, value });
      } catch (error) {
        reply(response, error.status === 413 ? 413 : 400, { ok: false, error: error instanceof Error ? error.message : '操作失败' });
      }
    },
  }));

}
