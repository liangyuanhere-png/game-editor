// Run with Playwright installed. Starts its own editor on a free port with an empty database.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { chromium } = require('playwright');

const cwd = resolve(__dirname, '..');
const connectionPath = '/api/ai/connection';
const action = (page, name) => page.locator('[data-guide-action="' + name + '"]');

function serverOrigin(child) {
  return new Promise((resolve, reject) => {
    let output = '', errors = '';
    child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-1800); });
    child.stdout.on('data', chunk => {
      output += chunk;
      const address = output.match(/http:\/\/127\.0\.0\.1:\d+/);
      if (address) resolve(address[0]);
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error('Editor exited (' + code + ') ' + errors)));
  });
}

const nextResponse = (page, path, method) => page.waitForResponse(response =>
  new URL(response.url()).pathname === path && response.request().method() === method);

async function fit(page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'The guide must fit the viewport without horizontal page scrolling');
}

async function openConnections(page) {
  await page.locator('.cg-ai > summary').click();
  await page.locator('.cg-direct > summary').click();
}

async function realProject(browser, origin, touch) {
  const ctx = await browser.newContext(touch ? {
    viewport:{width:960, height:600}, deviceScaleFactor:2, hasTouch:true, isMobile:true,
  } : {viewport:{width:1280, height:900}});
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(10000);
    const errors = [], aiRequests = [];
    // Exercise the manual fallback without starting a billable local model.
    await page.route('**/codex-task', route => route.fulfill({json:{available:false, task:null}}));
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const {pathname, search} = new URL(request.url());
      if (pathname.startsWith('/api/ai/') || pathname === '/api/suggest') aiRequests.push(pathname + search);
    });
    await page.goto(origin);
    await action(page, 'start').waitFor();
    assert(!await action(page, 'codex').isVisible());
    assert(!await action(page, 'ollama').isVisible());
    await fit(page);
    await action(page, touch ? 'idea' : 'start').click();
    const ideaInput = page.locator('[data-key=gameplay]');
    const name = touch ? '灯塔光束' : '接苹果测试';
    if (touch) {
      assert.equal(await ideaInput.inputValue(), '');
      await ideaInput.fill('旋转镜片，引导光束照亮灯塔后结束');
    } else {
      assert.match(await ideaInput.inputValue(), /接苹果.*漏接三次/);
    }
    await page.locator('[data-name]').fill(name);
    await fit(page);
    const idea = await ideaInput.inputValue();
    const [creation] = await Promise.all([
      nextResponse(page, '/api/personal/generate', 'POST'), page.locator('[data-click=next]').click(),
    ]);
    assert(creation.ok());
    const first = await creation.json();
    assert.equal(first.kind, touch ? 'pending' : 'catch');
    await page.getByRole('heading', {name, exact:true}).waitFor();
    const projectPath = '/api/personal/projects/' + first.id;
    const workbenchGuide = page.locator('summary').filter({hasText:'接入本地 Codex'});
    assert.deepEqual(aiRequests, []);
    const [setup] = await Promise.all([nextResponse(page, connectionPath, 'GET'), workbenchGuide.click()]);
    assert(setup.ok());
    const {codexCommand} = await setup.json();
    assert(codexCommand.includes('GAME_SANDBOX_PERSONAL_URL=' + origin));
    await page.locator('[data-guide-command]').filter({hasText:codexCommand}).waitFor();
    const projectPrompt = await page.locator('[data-guide-prompt]').innerText();
    assert(projectPrompt.includes(first.id));
    assert(projectPrompt.includes('game-editor-personal'));
    await fit(page);
    await workbenchGuide.click();
    let version = first;
    if (touch) {
      await page.getByText('手动导入游戏代码', {exact:true}).click();
      const request = await page.getByLabel('完整游戏需求').inputValue();
      assert(request.includes(idea));
      assert(!request.includes('game-editor-personal'));
      const submit = page.getByRole('button', {name:'保存并试玩'});
      assert(await submit.isDisabled());
      const html = '<!doctype html><html><body><button onclick="this.textContent=2">旋转</button></body></html>';
      await page.locator('[name=gameHtml]').fill(html);
      const [imported] = await Promise.all([nextResponse(page, projectPath, 'PATCH'), submit.click()]);
      assert(imported.ok());
      version = await imported.json();
      assert.equal(version.revision, 2);
      assert.equal(version.kind, 'html');
      const game = page.frameLocator('iframe[title="试玩当前游戏"]').frameLocator('iframe');
      await game.getByRole('button', {name:'旋转'}).click();
      await game.getByRole('button', {name:'2', exact:true}).waitFor();
    }
    await page.locator('iframe[title="试玩当前游戏"]').waitFor();
    await fit(page);
    const saved = await page.request.get(origin + projectPath);
    assert(saved.ok());
    assert.equal((await saved.json()).revision, version.revision);
    assert.deepEqual(aiRequests, [connectionPath]);

    await page.locator('[data-nav=guide]').click();
    await page.reload();
    await openConnections(page);
    assert.deepEqual(aiRequests, [connectionPath]);
    const [connection] = await Promise.all([nextResponse(page, connectionPath, 'GET'), action(page, 'codex').click()]);
    assert.equal(connection.status(), 200);
    const settings = await connection.json();
    assert.equal(settings.ollamaAvailable, null);
    assert.equal(settings.lastCodexAccess, null);
    assert.match(settings.codexCommand, /codex.*mcp.*add.*game-editor-personal/);
    assert(settings.codexCommand.includes('GAME_SANDBOX_PERSONAL_URL=' + origin));
    assert(settings.codexCommand.includes('team_mcp.py'));
    await page.waitForFunction(cmd => document.querySelector('[data-guide-command]')?.textContent === cmd,
      settings.codexCommand);
    assert((await page.locator('[data-guide-prompt]').innerText()).includes(version.id));
    assert.deepEqual(aiRequests, [connectionPath, connectionPath]);
    await fit(page);

    await action(page, 'tasks').click();
    const row = page.locator('.pw-task').filter({hasText:idea});
    await row.getByRole('button', {name:'标记为已确认'}).click();
    await row.getByRole('button', {name:'已确认', exact:true}).waitFor();
    await page.getByText('版本历史', {exact:true}).click();
    const current = page.locator('.pw-history').first();
    assert.match(await current.innerText(), new RegExp('v' + version.revision + '.*当前'));
    const path = projectPath + '/versions/' + version.revision + '/source';
    const [source] = await Promise.all([
      nextResponse(page, path, 'GET'), current.getByRole('button', {name:'查看源码'}).click(),
    ]);
    assert(source.ok());
    const html = await source.text();
    assert.match(html, /<!doctype html>/i);
    await page.waitForFunction(source => document.querySelector('dialog pre')?.textContent === source, html);
    assert.deepEqual(errors, []);
    return settings;
  } finally {
    await ctx.close();
  }
}

// Only the local-model branch is mocked, so CI can exercise model selection without an Ollama daemon.
async function modelSelection(browser, origin, realSettings) {
  const page = await browser.newPage();
  try {
    const name = 'guide-test:local';
    const posts = [];
    let model = '';
    const reads = [];
    await page.route('**' + connectionPath + '*', async route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        posts.push(body);
        model = body.model;
      } else {
        reads.push(new URL(route.request().url()).search);
      }
      await route.fulfill({json:{...realSettings, ollamaAvailable:true, models:[name], model}});
    });
    await page.goto(origin + '/#guide');
    await openConnections(page);
    await action(page, 'ollama').click();
    await page.locator('[data-guide-model]').selectOption(name);
    const [response] = await Promise.all([nextResponse(page, connectionPath, 'POST'), action(page, 'save-model').click()]);
    assert(response.ok());
    assert.deepEqual(posts, [{model:name}]);
    await page.reload();
    await openConnections(page);
    await action(page, 'ollama').click();
    await page.waitForFunction(expected => document.querySelector('[data-guide-model]')?.value === expected, name);
    assert.deepEqual(reads, ['?discover=ollama','?discover=ollama']);
  } finally {
    await page.close();
  }
}

(async () => {
  const temp = await mkdtemp(join(tmpdir(), 'editor-guide-flow-'));
  const child = spawn(process.env.PYTHON || 'python3', ['-B', 'server.py', '--port', '0', '--db', join(temp, 'guide.db')],
    {cwd, stdio:['ignore', 'pipe', 'pipe']});
  let browser;
  try {
    const origin = await serverOrigin(child);
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
    const settings = await realProject(browser, origin, false);
    await realProject(browser, origin, true);
    await modelSelection(browser, origin, settings);
    console.log('通过 · 桌面示例、缺少 Codex 时手动导入与试玩、MCP 连接与 Ollama 模型设置');
  } finally {
    if (browser) await browser.close();
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit');
      child.kill();
      await stopped;
    }
    await rm(temp, {recursive:true, force:true});
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
