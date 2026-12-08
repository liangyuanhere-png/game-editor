// Run against a static copy of the site, e.g. node tests/browser-store.cjs http://localhost:8000/.
const assert = require('node:assert/strict');

async function checkBrowserStore(page) {
  const id = 'store-' + require('node:crypto').randomUUID();
  const result = await page.evaluate(async id => {
    const store = await import('./browser-store.js');
    const spec = {id, name:'接星星', targets:['itch','roblox'], brief:{gameplay:'用篮子接星星，漏接十二次结束', action:'按方向键移动'}};
    const status = async promise => {
      try { await promise; return 200; } catch (error) { return error.status; }
    };
    const [first, second] = await Promise.all([store.generateProject(spec),store.generateProject(spec)]);
    const race = await Promise.all([4,5].map(missLimit => status(store.updateProject(id,{revision:1,config:{missLimit}}))));
    const retry = await store.generateProject({...spec,brief:{action:spec.brief.action,gameplay:spec.brief.gameplay}});
    const duplicate = await status(store.generateProject({...spec,name:'不同项目'}));
    const original = await store.getBuildSource(id,1,'itch');
    const updated = await store.updateProject(id,{revision:2,spec:{...spec,name:'新名字',context:{platforms:[{id:'itch',exporter:null}]}}});
    const unsupported = await status(store.getBuildSource(id,1,'roblox'));
    const planned = await status(store.getBuildSource(id,updated.revision,'itch'));
    const stale = await status(store.updateProject(id,{revision:1,html:'<p>旧请求</p>'}));
    const extra = await store.generateProject({...spec,id:id+'-extra',brief:{...spec.brief,goal:'还要躲避炸弹'}});
    const noSource = await status(store.getSource(extra.id,1));
    const html = '<button>试玩</button>';
    await store.updateProject(extra.id,{revision:1,html});
    return {first, second, retry, duplicate, race:race.sort(), originalHasStars:original.html.includes('星星'),
      originalName:original.name, updated, unsupported, planned, stale, extra, noSource, html:await store.getSource(extra.id,2)};
  }, id);
  assert.deepEqual(result.first,result.second);
  assert.deepEqual(result.first,result.retry);
  assert.equal(result.first.config.input,'keyboard');
  assert.equal(result.first.config.missLimit,12);
  assert.equal(result.first.config.itemName,'星星');
  assert.deepEqual(result.race,[200,409]);
  assert.equal(result.duplicate,409);
  assert(result.originalHasStars && result.originalName==='接星星');
  assert.equal(result.updated.revision,3);
  assert.equal(result.unsupported,422);
  assert.equal(result.planned,422);
  assert.equal(result.stale,409);
  assert.equal(result.extra.kind,'pending');
  assert.equal(result.extra.previewUrl,null);
  assert.equal(result.noSource,422);
  assert.equal(result.html,'<button>试玩</button>');
  await page.reload();
  const history = await page.evaluate(async id => (await import('./browser-store.js')).getVersions(id), id);
  assert.deepEqual(history.versions.map(v=>v.revision),[1,2,3]);
  assert([4,5].includes(history.config.missLimit));
}

module.exports = {checkBrowserStore};
if (require.main === module) {
  (async()=>{
    const {chromium} = require('playwright');
    const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
    try {
      const page = await browser.newPage();
      await page.goto(process.argv[2]);
      await checkBrowserStore(page);
      console.log('Browser version history, concurrent saves, project reload and export eligibility passed.');
    } finally {await browser.close();}
  })().catch(error=>{ console.error(error);process.exitCode=1; });
}
