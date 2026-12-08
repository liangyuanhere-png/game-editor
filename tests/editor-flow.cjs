// Optional browser acceptance test. Start server.py, then pass its URL as argv[2].
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');

async function contents(download) {
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  return Buffer.concat(chunks);
}

async function checkOfflineGame(browser, zip) {
  const unpack = 'import io,sys,zipfile; sys.stdout.buffer.write(zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())).read("index.html"))';
  const html = execFileSync('python3', ['-c', unpack], {input:zip, encoding:'utf8'});
  for (const touch of [false, true]) {
    const ctx = await browser.newContext({hasTouch:touch, offline:true, viewport:{width:touch?390:1024,height:800}});
    try {
      const game = await ctx.newPage();
      await game.setContent(html);
      const activate = selector => touch ? game.locator(selector).tap({force:true}) : game.locator(selector).press('Enter');
      for (const [coins, balance, level] of [[80,80,1],[100,0,2],[120,20,2]]) {
        await activate('[data-seed="' + coins + '"]');
        await activate('#upgrade');
        await activate('#upgrade');
        assert.equal(await game.locator('#balance').textContent(), String(balance));
        assert.equal(await game.locator('#level').textContent(), String(level));
        assert.equal(await game.locator('#rate').textContent(), String(level));
        assert.equal(await game.locator('#feedback').textContent(), level===2?'升级成功':'还差 20 金币');
      }
    } finally { await ctx.close(); }
  }
}

async function choosePlatforms(page,address) {
  await page.goto(address);
  await page.locator('[data-nav=projects]').click();
  await page.getByRole('button',{name:'自选平台创建'}).click();
}

async function check(page, address) {
  const click = selector => page.locator(selector).first().click();
  const action = name => click('[data-act="' + name + '"]');
  const node = name => click('[data-node="' + name + '"]');
  const setup = name => click('[data-click="' + name + '"]');
  const savedProject = () => page.evaluate(() => {
    const key = Object.keys(localStorage).find(k => k.startsWith('qigou.v1.project.'));
    return JSON.parse(localStorage.getItem(key));
  });

  await choosePlatforms(page,address);
  assert(await page.locator('[data-click=next]').isDisabled());
  for (const id of ['itch', 'roblox']) await click('[data-quick-target=' + id + ']');
  await click('.su-advanced-platforms > summary');
  await page.locator('[data-action=language]').selectOption('js');
  assert(await page.locator('[data-click=next]').isDisabled());
  await click('[data-adapt=roblox]');
  await setup('next');
  const briefInputs = page.locator('main input:visible, main textarea:visible, main select:visible');
  assert.equal(await briefInputs.count(), 2);
  assert.equal(await page.locator('[data-name]').inputValue(), '');
  assert.equal(await page.locator('[data-key=gameplay]').inputValue(), '');
  assert.equal(await page.locator('[data-click=example]').count(), 0);
  await page.locator('[data-name]').fill('首次设备升级回归测试');
  assert(await page.locator('[data-click=next]').isDisabled());
  await page.locator('[data-key=gameplay]').fill('用积攒的零件改善温室设备');
  assert.equal((await savedProject()).brief.loop, undefined);
  await setup('draft');
  await page.getByRole('button',{name:'打开项目',exact:true}).click();
  assert.equal(await page.locator('[data-key=gameplay]').inputValue(), '用积攒的零件改善温室设备');
  assert.match(await page.locator('[data-click=next]').textContent(), /开始制作/);
  await click('.su-extras > summary');
  await setup('upgrade');
  await click('[data-view=graph]');

  assert.equal((await savedProject()).brief.loop, 'upgrade');
  for (const key of ['goal','start','action','feedback','acceptance']) assert.equal((await savedProject()).brief[key], undefined);
  await node('goal');
  assert.match(await page.locator('.wb-inspector').textContent(), /用积攒的零件改善温室设备/);

  await action('replay');
  assert.deepEqual((await savedProject()).work.runs.map(run => run.result), ['pass','pass']);
  await node('rule');
  await action('candidate');
  await action('apply');
  await action('replay');
  const failed = (await savedProject()).work.runs.at(-1);
  assert.deepEqual(failed.cases.map(c => c.pass), [true,false,true]);
  await action('restore');
  await action('replay');
  assert.equal((await savedProject()).work.runs.at(-1).result, 'pass');

  await click('[data-nav=delivery]');
  for (const targetCard of await page.locator('.ship-card').all()) {
    const exportEvent = page.waitForEvent('download');
    await targetCard.getByRole('button', {name:/^下载(网页游戏| Roblox 工程)/}).click();
    const download = await exportEvent;
    const original = await contents(download);
    if (download.suggestedFilename().endsWith('.zip')) await checkOfflineGame(page.context().browser(), original);
    assert(original.length > 0);
    await targetCard.locator('details').filter({hasText:'已本地构建'}).locator('summary').click();
    const repeatEvent = page.waitForEvent('download');
    await targetCard.getByRole('button', {name:'重新下载'}).click();
    assert.deepEqual(await contents(await repeatEvent), original);
  }
  await click('[data-nav=work]');
  await click('[data-view=graph]');
  await node('price');
  await page.locator('[name=price]').fill('101');
  await page.getByRole('button', {name:'应用价格'}).click();
  await action('replay');
  assert.equal((await savedProject()).work.runs.at(-1).result, 'fail');
  await click('[data-nav=delivery]');
  assert.match(await page.locator('.ship-card summary').filter({hasText:'已本地构建'}).first().textContent(), /需复测/);
}

async function checkCatalog(browser, address) {
  const page = await browser.newPage({viewport:{width:1280,height:820}});
  try {
    await choosePlatforms(page,address);
    await page.locator('[data-click=catalog]').click();
    const search = page.getByRole('searchbox');
    const catalog = page.locator('.su-catalog');
    assert((await catalog.boundingBox()).height <= 255);
    const registry = await page.evaluate(async () => (await import('./platforms.js')).PLATFORMS);
    assert(Object.keys(registry).length >= 28);
    for (const [id, platform] of Object.entries(registry)) {
      await search.fill(platform.name);
      assert(await page.locator('[data-target="' + id + '"]').isVisible(), id);
    }
    // Older local projects kept planned destinations in a separate array.
    const converted = await page.evaluate(async () => {
      const {normalizeTargets} = await import('./setup.js');
      const p = {targets:['itch'], later:['itch','roblox']};
      normalizeTargets(p);
      normalizeTargets(p);
      return p;
    });
    assert.deepEqual(converted, {targets:['itch','roblox']});
    await search.fill('Steamworks');
    await page.locator('[data-target=steam]').click();
    await search.fill('微信');
    await page.locator('[data-target=wechat]').click();
    await page.locator('[data-click=catalog]').click();
    assert(await catalog.isHidden());
    assert(await page.locator('[data-remove=wechat]').isVisible());
    await page.locator('[data-click=catalog]').click();
    await search.fill('github');
    assert(await catalog.isVisible());
    await page.locator('[data-target=github-pages]').click();
    await page.setViewportSize({width:390,height:844});
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('[data-click=next]').click();
    await page.locator('[data-name]').fill('多平台验证');
    await page.locator('[data-key=gameplay]').fill('玩家升级设备以提高产速');
    await page.locator('.su-extras > summary').click();
    await page.locator('[data-click=upgrade]').click();
    await page.locator('[data-nav=delivery]').click();
    const steam = page.locator('.ship-card').filter({has:page.getByRole('heading',{name:'Steam',exact:true})});
    assert.match(await steam.textContent(), /暂时不能导出/);
    assert.equal(await steam.getByRole('button',{name:/^下载(网页游戏| Roblox 工程)/}).count(),0);
    const github = page.locator('.ship-card').filter({has:page.getByRole('heading',{name:'GitHub Pages',exact:true})});
    const event = page.waitForEvent('download');
    await github.getByRole('button',{name:/^下载(网页游戏| Roblox 工程)/}).click();
    assert.match((await event).suggestedFilename(),/^github-pages.*\.zip$/);
  } finally {await page.close();}
}

async function main() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await check(page, process.argv[2] || 'http://127.0.0.1:8776/');
    await checkCatalog(browser, process.argv[2] || 'http://127.0.0.1:8776/');
    assert.deepEqual(errors, []);
    console.log('通过 · 平台冲突、边界修复、两端导出、历史文件与变更复测');
  } finally {
    await browser.close();
  }
}
main().catch(error => {console.error(error); process.exitCode = 1;});
