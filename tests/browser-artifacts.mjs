// Run with node tests/browser-artifacts.mjs from the repository root.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {catchHtml, isolatedPage, zipGame, upgradeArtifact} from '../browser-artifacts.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const temp = await mkdtemp(join(tmpdir(), 'browser-artifacts-'));
function python(script, args = [], input) {
  return execFileSync(process.env.PYTHON || 'python3', ['-B','-c',script,...args], {cwd:root,input,maxBuffer:8 * 1024 * 1024});
}
async function unzip(blob) {
  assert.equal(blob.type,'application/zip');
  return python('import io,sys,zipfile; z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.namelist()==["index.html"]; sys.stdout.buffer.write(z.read("index.html"))', [], Buffer.from(await blob.arrayBuffer())).toString();
}
try {
  python('from scripts.browser_templates import write_templates; from pathlib import Path; import sys; write_templates(Path(sys.argv[1]))',[temp]);
  globalThis.fetch = async url => new Response(await readFile(url.pathname.endsWith('/upgrade-place.xml') ? join(temp,'upgrade-place.xml') : url));

  const name = '苹果 $& </script> "🍏"';
  const config = {missLimit:5,itemName:'苹果',itemIcon:'🍎',input:'both',resultTitle:"$' 结束"};
  const catchPage = await catchHtml(name,config);
  assert.equal((catchPage.match(/<\/script>/g) || []).length,1);
  assert.deepEqual(JSON.parse(catchPage.match(/^const config = (.*);$/m)[1]),{...config,name});
  assert(!catchPage.includes('export function'));

  const wrapped = isolatedPage(catchPage,name);
  assert(wrapped.includes('sandbox="allow-scripts"'));
  assert(!wrapped.includes('<script>'));
  const inner = Buffer.from(wrapped.match(/data:text\/html;charset=utf-8;base64,([^"]+)/)[1],'base64').toString();
  assert(inner.startsWith('<!doctype html>') && inner.endsWith(catchPage));
  assert(inner.includes("connect-src 'none'"));
  assert.equal(await unzip(zipGame(catchPage,name)), wrapped);

  const upgrade = {target:'web',name,theme:'__GAME_EDITOR_price__🌱',version:'v0.1',price:90,rule:'gt',accent:'#ffaa22'};
  const web = await unzip(await upgradeArtifact(upgrade));
  assert.deepEqual(JSON.parse(web.match(/^const config = (.*);$/m)[1]),upgrade);
  assert(!web.includes('export function'));
  const place = await upgradeArtifact({...upgrade,target:'roblox'});
  assert.equal(place.type,'application/xml');
  // Compare parsed XML, including every instance, property, and both Luau sources.
  python('import sys,json,xml.etree.ElementTree as ET; from server import render_roblox; expected=ET.fromstring(render_roblox(json.loads(sys.argv[1]))); actual=ET.fromstring(sys.stdin.buffer.read()); assert ET.tostring(expected)==ET.tostring(actual)',[JSON.stringify(upgrade)],Buffer.from(await place.arrayBuffer()));
  await assert.rejects(upgradeArtifact({...upgrade,price:0}));
  await assert.rejects(upgradeArtifact({...upgrade,target:'steam'}));
  console.log('Passed: catch template, isolated Unicode HTML, ZIP integrity, web and Roblox upgrade export.');
} finally {
  await rm(temp,{force:true,recursive:true});
}
