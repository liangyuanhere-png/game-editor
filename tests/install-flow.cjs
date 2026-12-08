// Start the editor, then run node tests/install-flow.cjs http://127.0.0.1:8776/.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

async function check(browser, address) {
  const context = await browser.newContext({serviceWorkers:'block'});
  try {
    const editor = await context.newPage();
    editor.setDefaultTimeout(8000);
    const origin = new URL(address).origin;
    const platform = 'android-apk';
    const probes = ['android-sdk','android-build-tools','adb'];
    const installed = Object.fromEntries(probes.map(id => [id,false]));
    let probeRequestCount = 0, fail = false;
    const external = [];
    await context.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        external.push(url.href);
        // Fulfill the redirected document locally, including the first request of a popup.
        return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Intercepted resource</title>'});
      }
      if (url.pathname.endsWith('/api/toolchain-status')) {
        probeRequestCount++;
        return route.fulfill({
          status:fail ? 503 : 200, contentType:'application/json',
          body:JSON.stringify(fail ? {error:'offline'} : installed),
        });
      }
      return route.continue();
    });
    await editor.goto(address);
    await editor.locator('[data-nav=projects]').click();
    await editor.getByRole('button',{name:'自选平台创建'}).click();
    await editor.locator('[data-click=catalog]').click();
    await editor.locator('[data-action=search]').fill(platform);
    await editor.locator('[data-info="android-apk"]').click();
    const select = editor.locator('[data-target="android-apk"]');
    assert.equal(await select.getAttribute('aria-pressed'),'false');
    const link = editor.locator('[data-install="android-apk"]').first();
    const resources = await editor.evaluate(async platform => {
      const {resourcesFor} = await import('./install-resources.js');
      return resourcesFor(platform);
    },platform);
    assert.deepEqual(resources.map(r=>r.probe),probes);
    const href = await link.getAttribute('href');
    const installPage = new URL(href, editor.url());
    assert.equal(installPage.searchParams.get('platform'), platform);
    assert.equal(installPage.origin, origin);

    async function popupFromLink(locator) {
      const [popup] = await Promise.all([context.waitForEvent('page'),locator.click()]);
      return popup;
    }
    async function next(index) {
      const calls = probeRequestCount;
      const popup = await popupFromLink(link);
      await popup.waitForURL(resources[index].url);
      assert.equal(probeRequestCount,calls+1,'Each visit must recheck local tools');
      assert.equal(external.at(-1),resources[index].url);
      assert.equal(await select.getAttribute('aria-pressed'),'false','Installing must leave the platform selection alone');
      await popup.close();
    }

    await next(0);
    await next(1);
    await next(2);
    await next(0); // The last resource wraps back to the first.
    installed['android-build-tools'] = true;
    await next(2); // Newly installed Build-Tools no longer occupies a turn.
    installed['android-sdk'] = true;
    await next(2); // ADB is the only missing tool.
    assert.deepEqual(external, [0,1,2,0,2,2].map(i => resources[i].url));

    const listUrl = new URL(installPage);
    listUrl.searchParams.set('view','list');
    const list = await context.newPage();
    await list.goto(listUrl.href);
    await list.getByRole('status').filter({hasText:'还有 1 项'}).waitFor();
    const custom = list.getByRole('checkbox',{name:'已安装在其他位置'});
    assert.equal(await custom.count(),1);
    await custom.check();
    await list.getByRole('status').filter({hasText:'已就绪'}).waitFor();
    await custom.uncheck();
    assert.equal(external.length,6);
    installed.adb = true;
    const calls = probeRequestCount;
    await list.getByRole('button',{name:'打开下一项'}).click();
    await list.getByRole('status').filter({hasText:'已就绪'}).waitFor();
    assert.equal(list.url(),listUrl.href);
    assert.equal(probeRequestCount,calls+1);
    assert.equal(external.length,6,'When the last tool is installed, clicking next must stay local');
    const ready = await popupFromLink(link);
    await ready.getByRole('status').filter({hasText:'已就绪'}).waitFor();
    assert.equal(ready.url(),installPage.href);
    assert.equal(external.length,6);
    await ready.close();

    // Verify a project-scoped, manually confirmed resource on a platform that needs no local executable.
    async function guide(project) {
      const u = new URL(listUrl);
      u.searchParams.set('platform','telegram');
      u.searchParams.set('project',project);
      await list.goto(u.href);
      const control = list.getByRole('checkbox');
      await control.waitFor();
      return control;
    }
    const check = await guide('first');
    assert.equal(await check.isChecked(),false);
    await check.check();
    await list.getByRole('status').filter({hasText:'已就绪'}).waitFor();
    await list.reload();
    assert(await list.getByRole('checkbox').isChecked());
    assert.equal(await (await guide('second')).isChecked(),false);

    fail = true;
    const errorPage = await popupFromLink(link);
    await errorPage.getByRole('status').filter({hasText:'未能读取'}).waitFor();
    assert.equal(errorPage.url(),installPage.href);
    assert.equal(external.length,6);
    fail = false;
    await errorPage.getByRole('button',{name:'重新检测'}).click();
    await errorPage.getByRole('status').filter({hasText:'已就绪'}).waitFor();
    assert.equal(external.length,6);

    // Use the normal project creation flow to verify the delivery route links to the same resources.
    await select.click();
    await editor.locator('[data-click=next]').click();
    await editor.locator('[data-name]').fill('Android 交付入口测试');
    await editor.locator('[data-key=gameplay]').fill('升级一台设备');
    await editor.locator('.su-extras > summary').click();
    await editor.locator('[data-click=upgrade]').click();
    await editor.locator('[data-nav=delivery]').click();
    const deliveryLink = editor.locator('[data-install="android-apk"]').first();
    const delivery = await popupFromLink(deliveryLink);
    await delivery.getByRole('status').filter({hasText:'已就绪'}).waitFor();
    const destination = new URL(delivery.url());
    assert.equal(destination.pathname,installPage.pathname);
    assert.equal(destination.searchParams.get('platform'), platform);
    assert.equal(external.length,6);
    console.log('Installation flow passed: isolated navigation, ordered rotation, live detection, manual confirmation, errors and delivery.');
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    headless:true, executablePath:process.env.CHROME_PATH || undefined,
  });
  try { await check(browser,process.argv[2] || 'http://127.0.0.1:8776/'); }
  finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
