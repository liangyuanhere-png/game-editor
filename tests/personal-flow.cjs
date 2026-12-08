// Run against a personal editor started with a temporary --db. Optionally keep the verified ZIP.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {mkdtemp, rm, writeFile} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join} = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');

async function saved(page, name) {
  return page.evaluate(name => Object.keys(localStorage)
    .filter(k => k.startsWith('qigou.v1.project.'))
    .map(k => JSON.parse(localStorage.getItem(k))).find(p => p.name === name), name);
}

// Move the real basket in the browser. Read only the visible fruit's on-screen position.
async function play(page, limit, game = page.frameLocator('iframe')) {
  const field = game.locator('#field');
  await game.getByRole('button', {name:'开始游戏'}).click();
  const bounds = await field.boundingBox();
  async function steer(catchIt) {
    const fruit = await game.locator('#drop').boundingBox();
    const center = fruit.x + fruit.width / 2;
    const farSide = center < bounds.x + bounds.width / 2 ? 0.93 : 0.07;
    await page.mouse.move(catchIt ? center : bounds.x + bounds.width * farSide, bounds.y + bounds.height / 2);
  }
  await steer(true);
  await game.getByText('得分 1', {exact:true}).waitFor();
  for (let i=1; i<=limit; i++) {
    await steer(false);
    await game.getByText('漏接 '+i+' / '+limit, {exact:true}).waitFor();
    assert.equal(await game.locator('#overlay').isVisible(), i===limit);
  }
  assert.equal(await game.locator('#hint').textContent(),'得分 1 · 漏接 '+limit+' 次');
}

async function main() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
  const temp = await mkdtemp(join(tmpdir(),'apple-export-'));
  try {
    const url=process.argv[2] || 'http://127.0.0.1:8776/';
    const ctx=await browser.newContext();
    const page=await ctx.newPage(), errors=[];
    page.setDefaultTimeout(12000);
    ctx.on('page', p=>p.on('pageerror',e=>errors.push(e.message)));
    page.on('pageerror',e=>errors.push(e.message));
    const click=s=>page.locator(s).first().click();
    const button=name=>page.getByRole('button',{name,exact:true});
    await page.goto(url);
    await click('[data-nav=projects]');
    await button('自选平台创建').click();
    await click('[data-quick-target=itch]'); await click('[data-quick-target=roblox]');
    await click('[data-click=next]');
    const name='果园接苹果';
    await page.locator('[data-name]').fill(name);
    await click('.su-extras > summary');
    await click('[data-research] summary');
    await page.locator('[name=prTerm]').waitFor();
    await page.locator('[data-key=gameplay]').fill('用篮子接苹果，漏接三次结束');
    assert.equal(await page.locator('[name=prTerm]').inputValue(),'apple catch');
    await click('[data-pr-sample]');
    assert.equal(await page.locator('.pr-table-wrap tbody tr').count(),2);
    assert.match(await page.locator('.su-production').textContent(),/itch.io可构建 HTML5 ZIP/);
    assert.match(await page.locator('.su-production').textContent(),/Roblox保留在计划/);
    const requestPromise=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/personal/generate');
    await click('[data-click=next]');
    const payload=(await requestPromise).postDataJSON();
    assert.equal(payload.context.research[0].records.length,2);
    assert.equal(payload.context.platforms.find(p=>p.id==='roblox').exporter,null);
    await page.locator('.pw-play').waitFor();
    const original=(await saved(page,name)).personal.version;
    assert.equal(original.kind,'catch');
    assert.equal(original.config.missLimit,3);
    await button('制作记录').click();
    await page.locator('.pw-task').filter({hasText:'操作后的变化'}).getByRole('button').click();
    assert.equal((await saved(page,name)).personal.taskChecks[original.revision].feedback,true);
    await button('试玩').click();
    const embedded=page.frameLocator('.pw-play iframe').frameLocator('iframe');
    await play(page,3,embedded);
    await button('调整玩法').click();
    console.log('试玩 r'+original.revision+' · 接住加 1 分，漏接第 3 次结算');

    await click('.pw-tree [data-node=miss]');
    await page.locator('.pw-form [name=missLimit]').fill('5');
    await button('保存为新版本').click();
    await page.waitForFunction(old => Object.keys(localStorage)
      .filter(k=>k.startsWith('qigou.v1.project.'))
      .some(k=>JSON.parse(localStorage[k]).personal?.version?.revision>old),original.revision);
    await page.getByText('自动检查与保存模板',{exact:true}).click();
    await button('自动检查规则').click();
    const project=await saved(page,name);
    const run=project.personal.runs.at(-1);
    assert.equal(run.revision,project.personal.version.revision);
    assert.deepEqual(run.cases.map(c=>c.actual),['可继续','结束','得分 1']);
    assert(run.cases.every(c=>c.passed));
    assert.equal(project.personal.history[0].config.missLimit,3);
    console.log('编辑器重放 r'+run.revision+' · 漏接 4 次继续、第 5 次结束、接住加分');
    await button('保存接物玩法模板').click();
    await click('.pw-tree [data-node=result]');
    await button('保存结算 UI模板').click();
    await click('[data-nav=delivery]');
    const itch=page.locator('.ship-card').filter({has:page.getByRole('heading',{name:'itch.io'})});
    const roblox=page.locator('.ship-card').filter({has:page.getByRole('heading',{name:'Roblox'})});
    assert.equal(await roblox.getByRole('button',{name:'下载网页游戏（ZIP）'}).count(),0);
    const event=page.waitForEvent('download');
    await itch.getByRole('button',{name:'下载网页游戏（ZIP）'}).click();
    const download=await event;
    const chunks=[];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    const bytes=Buffer.concat(chunks);
    const index=join(temp,'index.html');
    await writeFile(index,execFileSync('python3',['-c',
      'import io,zipfile,sys; sys.stdout.buffer.write(zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())).read("index.html"))'],{input:bytes}));
    const offline=await browser.newContext({offline:true});
    const exported=await offline.newPage();
    await exported.goto(pathToFileURL(index).href);
    await play(exported,5); await offline.close();
    await itch.locator('summary').filter({hasText:'已本地构建'}).first().click();
    await itch.getByRole('button',{name:'记录验证'}).click();
    await page.locator('dialog [name=evidence]').fill('解压 HTML5 ZIP，断网打开 index.html。接住得 1 分，漏接四次继续，第五次结算。');
    await button('确认').click();
    assert.equal((await saved(page,name)).builds.at(-1).tests[0].result,'通过');
    if(process.argv[3])await writeFile(process.argv[3],bytes);
    console.log('导出包离线试玩 · 接住得 1 分，前 4 次漏接继续，第 5 次结算');

    // Changing the target list must preserve the edited rule and make the new target buildable.
    await click('[data-nav=setup]');
    await click('[data-click=first]');
    await click('[data-click=catalog]');
    await click('[data-target=web]');
    await click('[data-click=next]');
    await click('[data-click=next]');
    await page.locator('.pw-heading').waitFor();
    const revised=(await saved(page,name)).personal.version;
    assert(revised.revision>run.revision);
    assert.equal(revised.config.missLimit,5);
    await click('[data-nav=delivery]');
    const web=page.locator('.ship-card').filter({has:page.getByRole('heading',{name:'自托管网页'})});
    const newBuild=page.waitForEvent('download');
    await web.getByRole('button',{name:'下载网页游戏（ZIP）'}).click();
    await newBuild;
    console.log('简报同步 · 新增发布目标后仍以漏接 5 次的版本构建');
    await click('[data-nav=projects]');
    const templateCard=page.locator('.library-card').filter({has:page.getByRole('heading',{name:name+' · 接物玩法',exact:true})});
    await templateCard.getByRole('button',{name:'使用模板'}).click();
    await click('[data-quick-target=itch]'); await click('[data-click=next]');
    if (!await page.locator('.su-extras').evaluate(el=>el.open)) await click('.su-extras>summary');
    await click('[data-click=apply-template]');
    const uiOption=page.locator('[data-action=template] option').filter({hasText:name+' · 结算 UI'});
    await page.locator('[data-action=template]').selectOption(await uiOption.getAttribute('value'));
    await click('[data-click=apply-template]');
    const secondName='星空打捞';
    await page.locator('[data-name]').fill(secondName);
    await page.locator('[data-key=gameplay]').fill('用篮子接星星');
    await click('[data-click=next]');
    await page.locator('.pw-play').waitFor();
    const child=await saved(page,secondName);
    assert.equal(child.lineage.length,2);
    assert.equal(child.personal.version.config.missLimit,5);
    assert.equal(child.personal.version.config.itemName,'星星');
    assert.equal(child.personal.runs.length,0);
    await button('调整玩法').click();
    async function editNode(id, revise) {
      await click('.pw-tree [data-node='+id+']');
      await revise();
      await Promise.all([page.waitForResponse(r=>r.request().method()==='PATCH'),button('保存为新版本').click()]);
      await page.waitForFunction(() => !document.querySelector('.pw-form input:disabled,.pw-form select:disabled'));
    }
    await editNode('asset',async()=>{
      await page.locator('[name=itemName]').fill('流星');
      await page.locator('[name=itemIcon]').fill('🌠');
    });
    await editNode('input',()=>page.locator('.pw-form [name=input]').selectOption('keyboard'));
    await page.getByText('自动检查与保存模板',{exact:true}).click();
    await button('自动检查规则').click();
    const changed=await saved(page,secondName);
    assert.equal(changed.personal.version.config.input,'keyboard');
    assert.equal(changed.personal.version.config.itemIcon,'🌠');
    assert.equal(changed.personal.runs.length,1);
    assert.equal((await saved(page,name)).personal.version.config.itemName,'苹果');
    console.log('跨项目复用 · 两个分支模板带入新项目，可换素材、重绑键盘输入并独立重放');
    assert.deepEqual(errors,[]);
  } finally {await browser.close(); await rm(temp,{force:true,recursive:true});}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
