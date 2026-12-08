// Optional --live uses this machine's configured Codex for one short game.
// The default replaces only model execution and uses a temporary project database.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {chromium} = require('playwright');

const cwd = path.resolve(__dirname, '..');
const live = process.argv.includes('--live');
const fixture = `
import sys, time
from pathlib import Path
import codex_tasks, server
def game(exe, spec, current, instruction, progress):
    assert '灯塔' in spec['brief']['gameplay']
    progress('Codex 正在生成游戏。')
    if not current:
        for tick in range(400):
            if Path(sys.argv[sys.argv.index('--db') + 1]).with_suffix('.ready').exists(): break
            time.sleep(0.1)
        else: raise RuntimeError('test timed out')
    label = '再点亮一次' if current else '点亮灯塔'
    return '<!doctype html><html lang="zh"><body style="margin:0;min-height:100vh;display:grid;place-items:center"><button onclick="this.textContent=' + chr(39) + '灯塔已点亮' + chr(39) + '">' + label + '</button></body></html>'
codex_tasks.detect_codex = lambda: 'test-codex'
codex_tasks.generate_game = game
server.main()`;

async function main() {
  const temp = await fs.mkdtemp(path.join(tmpdir(),'game-editor-codex-flow-'));
  const db = path.join(temp, 'project.db');
  const child = spawn(process.env.PYTHON || 'python3', ['-B', ...(live ? ['server.py'] : ['-c',fixture]), '--port','0','--db',db],
    {cwd, stdio:['ignore','pipe','pipe']});
  let browser;
  try {
    const origin = await new Promise((resolve,reject) => {
      let output = '';
      child.stdout.on('data', chunk => {
        output += chunk;
        const address = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (address) resolve(address[0]);
      });
      child.once('error',reject);
      child.once('exit',code=>reject(Error('Server exited with status '+code)));
    });
    browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    const requests = [];
    page.on('request', req => {
      if (req.url().endsWith('/codex-task') && req.method()==='POST') requests.push(req);
    });
    await page.goto(origin);
    await page.locator('[data-guide-action=idea]').click();
    await page.locator('[data-name]').fill('灯塔试作');
    await page.locator('[data-key=gameplay]').fill('极简网页小游戏。中央一个原生 HTML button 写「点亮灯塔」，点击后按钮文字变成「灯塔已点亮」表示通关。界面使用中文，只需这一个按钮。');
    const [started] = await Promise.all([
      page.waitForResponse(r=>r.url().endsWith('/codex-task') && r.request().method()==='POST'),
      page.locator('[data-click=next]').click(),
    ]);
    assert.equal(started.status(),202);
    const endpoint = started.url();
    const originHeaders = {Origin:origin};
    const options = {data:{revision:1,instruction:''},headers:originHeaders};
    assert.equal((await page.request.post(endpoint,{...options,headers:{Origin:'https://other.invalid'}})).status(),403);
    assert.equal((await page.request.post(endpoint,{data:options.data})).status(),403);

    if (!live) {
      await page.getByText('Codex 正在生成游戏。',{exact:true}).waitFor();
      await page.reload();
      await page.getByRole('button',{name:'打开项目'}).click();
      await page.getByText('Codex 正在生成游戏。',{exact:true}).waitFor();
      await fs.writeFile(path.join(temp,'project.ready'),'ok');
    }
    const deadline = Date.now() + (live ? 395000 : 20000);
    let snapshot;
    let lastMessage = '';
    while (Date.now()<deadline) {
      snapshot = await (await page.request.get(endpoint)).json();
      assert(snapshot.task);
      const {state,message} = snapshot.task;
      if (message !== lastMessage) {
        lastMessage = message;
        console.log(state, message);
      }
      assert.notEqual(state,'failed',message);
      if (state==='succeeded') break;
      await new Promise(resolve=>setTimeout(resolve,500));
    }
    assert.equal(snapshot.task.state,'succeeded');
    assert.equal(snapshot.task.resultRevision,2);
    assert.equal(requests.length,1);
    const game = page.frameLocator('iframe[title="试玩当前游戏"]').frameLocator('iframe');
    const light = game.getByRole('button',{name:'点亮灯塔',exact:true});
    await light.waitFor();
    await page.locator('iframe[title="试玩当前游戏"]').evaluate(el => el.scrollIntoView({block:'center'}));
    await light.click();
    await game.getByText('灯塔已点亮',{exact:true}).waitFor();
    if (!live) {
      await page.locator('[data-codex-instruction]').fill('把初始按钮改为「再点亮一次」');
      await page.locator('[data-codex-submit]').click();
      await game.getByRole('button',{name:'再点亮一次',exact:true}).waitFor();
      assert.equal(requests.length,2);
      const saved = await (await page.request.get(endpoint.replace(/\/codex-task$/,''))).json();
      assert.equal(saved.revision,3);
      assert.equal(saved.versions.length,3);
    }
    console.log(live ? 'Real Codex generated a saved, playable game from the web page.' :
      'Verified creation, live status, reopening, playable versions and iterative editing.');
  } finally {
    if (browser) await browser.close();
    if (child.pid && child.exitCode===null && child.signalCode===null) {
      const exited=once(child,'exit');
      child.kill();
      await exited;
    }
    await fs.rm(temp,{recursive:true,force:true});
  }
}
main().catch(err=>{console.error(err);process.exitCode=1;});
