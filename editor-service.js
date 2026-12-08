// The static-site build marks its HTML explicitly. The desktop editor uses its HTTP service.
export const browserMode = globalThis.document?.documentElement?.dataset?.editorMode === 'browser';

// Keep browser-edition projects separate when multiple editors share a static host.
export const storagePrefix = browserMode ? 'game-editor:' + new URL('.', import.meta.url).pathname + ':' : '';

export async function editorFetch(path, options = {}) {
  if (!browserMode) return fetch(path, options);
  const method = options.method || 'GET';
  const json = (value, status = 200) => new Response(JSON.stringify(value), {
    status, headers: {'Content-Type':'application/json; charset=utf-8'},
  });
  try {
    const store = await import('./browser-store.js');
    const data = options.body ? JSON.parse(options.body) : {};
    if (method === 'POST' && path === '/api/personal/generate') return json(await store.generateProject(data));
    const project = /^\/api\/personal\/projects\/([a-zA-Z0-9_-]+)$/.exec(path);
    if (project && method === 'PATCH') return json(await store.updateProject(project[1], data));
    if (project && method === 'GET') return json(await store.getVersions(project[1]));
    const source = /^\/api\/personal\/projects\/([a-zA-Z0-9_-]+)\/versions\/(\d+)\/source$/.exec(path);
    if (source && method === 'GET') return new Response(await store.getSource(source[1], Number(source[2])));
    const preview = /^\/personal\/preview\/([a-zA-Z0-9_-]+)\/(\d+)$/.exec(path);
    if (preview && method === 'GET') {
      const {isolatedPage} = await import('./browser-artifacts.js');
      return new Response(isolatedPage(await store.getSource(preview[1], Number(preview[2])), '游戏试玩'),
        {headers:{'Content-Type':'text/html; charset=utf-8'}});
    }
    if (method === 'POST' && path === '/api/build') {
      const {zipGame,upgradeArtifact} = await import('./browser-artifacts.js');
      if (!data.personalId) return new Response(await upgradeArtifact(data));
      const game = await store.getBuildSource(data.personalId, data.revision, data.target);
      return new Response(await zipGame(game.html, game.name));
    }
    return json({error:'此功能需要电脑上的编辑器服务。'}, 404);
  } catch (error) {
    const message = error.name === 'QuotaExceededError'
      ? '浏览器存储空间不足，请先导出重要项目并检查可用空间。'
      : error.message || '无法访问本浏览器中的项目。';
    return json({error:message}, error.status || 400);
  }
}
