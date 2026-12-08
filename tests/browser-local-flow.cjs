// SITE_DIR serves a built website under the GitHub Pages project path. A URL tests a live deployment.
const assert = require('node:assert/strict');
const {once} = require('node:events');
const {createServer} = require('node:http');
const fs = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright-core');
const {checkBrowserStore} = require('./browser-store.cjs');

async function serve(directory) {
  const base = '/game-editor/';
  const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.xml':'text/xml'};
  const server = createServer(async (request,response) => {
    const pathname = new URL(request.url,'http://localhost').pathname;
    const file = pathname.slice(base.length) || 'index.html';
    if (request.method !== 'GET' || !pathname.startsWith(base) || !/^(adapters\/)?[\w-]+\.(html|css|js|xml)$/.test(file)) {
      response.writeHead(404).end();
      return;
    }
    try {
      const bytes = await fs.readFile(path.join(directory,file));
      response.writeHead(200,{'Content-Type':types[path.extname(file)]+'; charset=utf-8'}).end(bytes);
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {url:'http://127.0.0.1:'+server.address().port+base,server};
}

const button = (root,name) => root.getByRole('button',{name,exact:true});
const currentGame = page => page.frameLocator('iframe[title="试玩当前游戏"]').frameLocator('iframe');

async function exercise(page, context, url, temp) {
  const errors = [], unexpected = [];
  const address = new URL(url);
  context.on('page',p => p.on('pageerror',error => errors.push(error.message)));
  page.on('pageerror',error => errors.push(error.message));
  context.on('request',request => {
    const resource = new URL(request.url());
    if (!['https:','http:'].includes(resource.protocol)) return;
    if (resource.origin !== address.origin || /\/(api|personal)\//.test(resource.pathname)
        || request.method() !== 'GET') unexpected.push(request.method()+' '+resource.pathname);
  });
  await page.goto(url);
  await page.getByText('已可离线使用',{exact:false}).waitFor();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  assert.equal(await page.locator('.cg-direct').count(),0);
  // A bookmarked guide URL includes a fragment even when the network is unavailable.
  assert.equal(new URL(page.url()).hash,'#guide');
  await context.setOffline(true);
  await page.reload();

  await page.locator('[data-guide-action=start]').click();
  await page.locator('[data-name]').fill('苹果小屋');
  await page.locator('[data-click=next]').click();
  const workbenchGuide = page.locator('summary').filter({hasText:'接入本地 Codex'});
  await workbenchGuide.click();
  const guide = workbenchGuide.locator('..');
  const downloadLink = guide.getByRole('link',{name:'下载个人版'});
  await downloadLink.waitFor();
  const windowsTrial = guide.getByRole('link',{name:'下载 Windows x64 Codex 试用版'});
  assert.equal(await windowsTrial.getAttribute('href'), 'https://github.com/liangyuanhere-png/game-editor/releases/download/v0.2.0-windows.1/Game-Editor-Windows-x64.zip');
  assert.equal(await downloadLink.getAttribute('href'), 'https://github.com/liangyuanhere-png/game-editor/releases/latest');
  assert.match(await guide.innerText(), /两个版本的项目分别保存/);
  assert.equal(await guide.locator('[data-guide-command]').count(),0);
  await workbenchGuide.click();
  await button(currentGame(page),'开始游戏').click();
  await page.locator('.pw-playtools').getByRole('button',{name:/漏接上限/}).click();
  assert.equal(await button(page,'调整玩法').getAttribute('aria-pressed'),'true');
  assert.equal(await page.locator('.pw-tree [data-node=miss]').getAttribute('aria-pressed'),'true');
  const graph = await page.locator('.pw-tree').boundingBox();
  const inspector = await page.locator('.pw-inspector').boundingBox();
  assert(graph && inspector && inspector.x >= graph.x + graph.width - 1,
    'The node canvas and its inspector should share a horizontal workspace');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const missNode = page.locator('.pw-tree [data-node=miss]');
  const resultNode = page.locator('.pw-tree [data-node=result]');
  await missNode.press('ArrowRight');
  assert.equal(await resultNode.getAttribute('aria-pressed'),'true');
  assert(await resultNode.evaluate(node => node === document.activeElement));
  await resultNode.press('ArrowLeft');
  assert.equal(await missNode.getAttribute('aria-pressed'),'true');
  await page.locator('[name=missLimit]').fill('5');
  await button(page,'保存为新版本').click();
  await page.getByText('版本 2 · 可以试玩',{exact:true}).waitFor();
  assert.match(await missNode.textContent(),/5 次/);
  await button(page,'制作记录').click();
  await page.getByText('版本历史',{exact:true}).click();
  await button(page,'试玩 v1').click();
  const old = page.frameLocator('iframe[title="试玩 v1"]').frameLocator('iframe');
  assert.match(await old.locator('#hint').innerText(),/漏接 3 次/);
  await button(page,'关闭试玩').click();

  await page.reload();
  const card = page.locator('.library-card').filter({has:page.getByRole('heading',{name:'苹果小屋'})});
  await button(card,'打开项目').click();
  assert.match(await currentGame(page).locator('#hint').innerText(),/漏接 5 次/);
  await page.locator('[data-nav=delivery]').click();
  const [download] = await Promise.all([page.waitForEvent('download'),button(page,'下载网页游戏（ZIP）').click()]);
  const zipPath = path.join(temp,'game.zip');
  await download.saveAs(zipPath);
  const extract = 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.namelist()==["index.html"] and z.testzip() is None; z.extract("index.html",sys.argv[2])';
  execFileSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),['-B','-c',extract,zipPath,temp]);
  const exported = await context.newPage();
  await exported.goto(pathToFileURL(path.join(temp,'index.html')).href);
  const game = exported.frameLocator('iframe');
  assert.match(await game.locator('#hint').innerText(),/漏接 5 次/);
  await button(game,'开始游戏').click();
  await exported.close();

  await page.locator('[data-nav=projects]').click();
  await button(page,'新建游戏').click();
  await page.locator('[data-guide-action=idea]').click();
  await page.locator('[data-name]').fill('灯塔');
  await page.locator('[data-key=gameplay]').fill('旋转镜片，引导光束照亮灯塔后结束。');
  await page.locator('[data-click=next]').click();
  await workbenchGuide.click();
  await downloadLink.waitFor();
  await workbenchGuide.click();
  assert.match(await page.getByLabel('完整游戏需求').inputValue(),/旋转镜片/);
  await page.locator('[name=gameHtml]').fill('<!doctype html><html><body><button onclick="this.textContent=2">旋转</button></body></html>');
  await button(page,'保存并试玩').click();
  await button(currentGame(page),'旋转').click();
  await button(currentGame(page),'2').waitFor();
  await checkBrowserStore(page);
  assert.deepEqual(errors,[]);
  assert.deepEqual(unexpected,[]);
}

(async () => {
  const temp = await fs.mkdtemp(path.join(tmpdir(),'game-editor-browser-'));
  let server, browser;
  try {
    let url = process.argv[2];
    if (!url) {
      assert(process.env.SITE_DIR,'Set SITE_DIR to the static build or pass its public URL.');
      ({server,url} = await serve(process.env.SITE_DIR));
    }
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH,channel:process.env.EDITOR_BROWSER_CHANNEL});
    const context = await browser.newContext({acceptDownloads:true,viewport:{width:960,height:600}});
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    await exercise(page,context,url,temp);
    console.log('Passed browser creation, offline reload and editing, version history, concurrent saves, imports and playable ZIP.');
  } finally {
    if (browser) await browser.close();
    if (server) {server.closeAllConnections(); server.close();}
    await fs.rm(temp,{recursive:true,force:true});
  }
})().catch(error => {console.error(error);process.exitCode=1;});
