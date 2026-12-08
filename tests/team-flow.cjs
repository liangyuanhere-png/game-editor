// Run with Playwright installed. CHROME_PATH optionally selects a local Chromium binary.
// This test always starts its own loopback server, throwaway database and browser profiles.
const assert = require('node:assert/strict');
const {spawn,execFileSync} = require('node:child_process');
const {mkdtemp,rm,writeFile} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {join,resolve} = require('node:path');
const {once} = require('node:events');
const {pathToFileURL} = require('node:url');
const {chromium, request} = require('playwright');

const cwd=resolve(__dirname,'..');
const python=process.env.PYTHON || 'python3';
const idea='点亮一座灯塔，每次点亮增加一束光。';
const source='<!doctype html><meta charset="utf-8"><title>灯塔</title><button id="light">点亮</button><output id="count">0</output><script>let count=0;document.querySelector("#light").onclick=()=>{document.querySelector("#count").textContent=String(++count)};</script>';

function listen(child) {
  return new Promise((ok,fail)=>{
    let out='',err='';
    child.stdout.on('data',chunk=>{
      out+=chunk; const matched=out.match(/http:\/\/127\.0\.0\.1:\d+\/team\//);
      if(matched) ok(new URL(matched[0]).origin);
    });
    child.stderr.on('data',chunk=>{err=(err+chunk).slice(-2000)});
    child.once('error',fail);
    child.once('exit',code=>fail(new Error('Team server exited ('+code+'). '+err)));
  });
}

async function form(page,key,data) {
  const box=page.locator('[data-form="'+key+'"]');
  for(const [name,value] of Object.entries(data)) await box.locator('[name="'+name+'"]').fill(value);
  await box.locator('button[type=submit],button:not([type])').last().click();
}

function responseDuring(page, method, path, operation) {
  const reply=page.waitForResponse(r=>r.request().method()===method && new URL(r.url()).pathname===path);
  return Promise.all([reply,operation()]).then(([r])=>r);
}

async function verifyGame(page) {
  const game=page.frameLocator('iframe').first();
  assert.equal(await page.locator('iframe').first().getAttribute('sandbox'),'allow-scripts');
  assert.equal(await game.locator('#count').innerText(),'0');
  await game.getByRole('button',{name:'点亮'}).click();
  assert.equal(await game.locator('#count').innerText(),'1');
  assert.equal(await game.locator('#light').evaluate(()=>self.origin),'null');
}

async function flow(browser, origin, db, tmp) {
  const owner=await browser.newContext(), peer=await browser.newContext();
  const a=await owner.newPage(), b=await peer.newPage();
  const pageErrors=[];
  for(const page of [a,b]) {
    page.setDefaultTimeout(10000);
    page.on('pageerror',e=>pageErrors.push(e.message));
  }
  await a.goto(origin+'/team/');
  await form(a,'bootstrap',{username:'creator',password:'test-creator-password'});
  await a.getByText('我的共享项目',{exact:true}).waitFor();
  // Subsequent employees are provisioned by administrators.
  execFileSync(python,['-B','-c','from team_store import Store; import sys; Store(sys.argv[1]).add_user("colleague","test-colleague-password")',db],{cwd});
  await b.goto(origin+'/team/');
  await form(b,'login',{username:'colleague',password:'test-colleague-password'});
  await b.getByText('我的共享项目',{exact:true}).waitFor();
  await a.getByRole('link',{name:'新建项目'}).click();
  const create=a.locator('[data-form=create]');
  await create.locator('[name=name]').fill('灯塔');
  assert.equal(await create.locator('.platform-picker').getAttribute('open'),null);
  assert.equal(await create.locator('[name=gameplay]').inputValue(),'');
  const created=await responseDuring(a,'POST','/api/team/projects',()=>create.locator('[type=submit]').click());
  assert.equal(created.status(),201);
  const blank=await created.json();
  assert.deepEqual(blank.targets,[]);assert.equal(blank.gameplay,'');
  const id=blank.id, projectPath='/api/team/projects/'+id;
  const projectUrl=origin+'/team/#project='+id;
  await a.locator('[data-html]').waitFor();
  await a.locator('#detail [name=gameplay]').fill(idea);
  await a.locator('#detail .platform-picker>summary').click();
  await a.locator('#detail [data-platform=web]').check();
  await a.locator('[data-html]').setInputFiles({name:'lighthouse.html',mimeType:'text/html',buffer:Buffer.from(source)});
  const save=page=>responseDuring(page,'PATCH',projectPath,()=>page.locator('[data-action=save]').click());
  assert.equal((await save(a)).status(),200);
  const popup=a.waitForEvent('popup');
  await a.getByRole('link',{name:/打开试玩/}).click();
  const preview=await popup;await preview.waitForLoadState();
  await verifyGame(preview);await preview.close();
  await a.locator('[data-tab=builds]').click();
  assert.equal((await responseDuring(a,'POST',projectPath+'/builds',()=>a.getByRole('button',{name:'构建已保存版本'}).click())).status(),201);
  const download=a.waitForEvent('download');
  await a.getByRole('link',{name:'下载',exact:true}).click();
  const zip=join(tmp,'game.zip');
  await (await download).saveAs(zip);
  const html=execFileSync(python,['-B','-c','import sys,zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read("index.html"))',zip]);
  const exported=join(tmp,'index.html');await writeFile(exported,html);
  const offline=await browser.newContext({offline:true});
  const file=await offline.newPage();await file.goto(pathToFileURL(exported).href);await verifyGame(file);await offline.close();

  assert([403,404].includes((await peer.request.get(origin+projectPath)).status()));
  await a.locator('[data-tab=members]').click();
  await form(a,'member',{username:'colleague'});
  await a.locator('[data-member=colleague]').waitFor();
  await b.goto(projectUrl);
  await b.getByRole('heading',{name:'灯塔',exact:true}).waitFor();
  assert.equal(await b.locator('[data-action=save]').count(),0);
  const p=await (await peer.request.get(origin+projectPath)).json();
  assert.equal(p.role,'viewer');
  assert.equal((await peer.request.patch(origin+projectPath,{data:{revision:p.revision,changes:{name:'permission check'}}})).status(),403);
  const membership=await responseDuring(a,'POST',projectPath+'/members',()=>a.locator('[data-member=colleague]').selectOption('editor'));
  assert.equal(membership.status(),200);
  await b.reload();
  const mine=b.locator('[name=name]');
  await mine.fill('协作者的灯塔');
  await a.locator('[data-tab=settings]').click();await a.locator('[name=name]').fill('所有者的灯塔');
  assert.equal((await save(a)).status(),200);
  assert.equal((await save(b)).status(),409);
  await b.locator('[data-action=reload]').waitFor();
  assert.equal(await mine.inputValue(),'协作者的灯塔');
  await b.locator('[data-action=reload]').click();
  await b.locator('[data-resolve=name][data-pick=mine]').click();
  assert.equal((await save(b)).status(),200);
  assert.equal((await (await owner.request.get(origin+projectPath)).json()).name,'协作者的灯塔');

  await a.getByRole('link',{name:'连接工具'}).click();
  await form(a,'token',{label:'浏览器测试令牌'});
  const token=await a.locator('[data-secret]').inputValue();
  const client=await request.newContext({baseURL:origin,extraHTTPHeaders:{Authorization:'Bearer '+token}});
  assert.equal((await client.get(projectPath)).status(),200);
  a.once('dialog',dialog=>dialog.accept());
  await a.locator('[data-revoke]').click();
  await a.locator('[data-revoke]').waitFor({state:'detached'});
  assert.equal((await client.get(projectPath)).status(),401);
  await client.dispose();

  await a.locator('#account a[href="#projects"]').click();
  await a.getByRole('link',{name:'新建项目'}).click();
  await a.getByText('导入个人项目',{exact:true}).click();
  const imported={id:'local-independent',name:'灯塔个人版',brief:{gameplay:idea,loop:'upgrade'},targets:['web'],later:['roblox'],work:{price:150},codexGame:{html:source,gameplay:idea,version:2}};
  await a.locator('[data-import-json]').setInputFiles({name:'personal.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(imported))});
  await a.waitForFunction(()=>document.querySelector('[name=name]')?.value==='灯塔个人版');
  assert(!(await (await owner.request.get(origin+'/api/team/projects')).json()).projects.some(p=>p.name===imported.name));
  const importedReply=await responseDuring(a,'POST','/api/team/projects',()=>a.locator('[data-form=create] [type=submit]').click());
  assert.equal(importedReply.status(),201);
  const copy=await importedReply.json();
  assert.notEqual(copy.id,imported.id);
  assert.equal(copy.gameplay,idea);assert.equal(copy.html,source);assert.deepEqual(copy.targets,['web','roblox']);
  assert.equal(copy.editor.work.price,150);
  assert.deepEqual(pageErrors,[]);
  console.log('Chromium passed bootstrap, isolated HTML gameplay, offline ZIP play, viewer/editor permissions, two-account conflict recovery, token issuance/revocation and personal JSON import.');
}

(async()=>{
  const tmp=await mkdtemp(join(tmpdir(),'game-sandbox-team-flow-'));
  const db=join(tmp,'test.sqlite3');
  const server=spawn(python,['-B','team_server.py','serve','--port','0','--db',db],{cwd,stdio:['ignore','pipe','pipe']});
  let browser;
  try {
    const origin=await listen(server);
    const executablePath=process.env.CHROME_PATH || process.env.CHROMIUM_PATH;
    browser=await chromium.launch({headless:true,executablePath});
    await flow(browser,origin,db,tmp);
  } finally {
    if(browser) await browser.close();
    if(server.exitCode===null && server.signalCode===null) {const stopped=once(server,'exit');server.kill();await stopped;}
    await rm(tmp,{recursive:true,force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1});
