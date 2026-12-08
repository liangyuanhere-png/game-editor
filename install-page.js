import {browserMode, editorFetch, storagePrefix} from './editor-service.js';
import {PLATFORMS} from './platforms.js';
import {resourcesFor, nextResource} from './install-resources.js';

const query = new URLSearchParams(location.search);
const id = query.get('platform');
const items = resourcesFor(id);
const listOnly = query.get('view') === 'list';
const canProbe = !browserMode && items.some(item => item.probe);
const cursorKey = storagePrefix + 'game-sandbox.install.last.' + id;
// Project SDK integrations and partner access are confirmed explicitly by the creator.
const manualKey = storagePrefix + 'game-sandbox.install.confirmed.' + JSON.stringify([query.get('project'),id]);
const state = document.querySelector('#state');
const list = document.querySelector('#resources');
const actions = document.querySelector('#actions');
let status = {};
let confirmed = {};
const customKey = storagePrefix + 'game-sandbox.install.custom-locations';
let custom = {};
let cursor;
let storageAvailable = true;

function remember(key,value) {
  try { localStorage.setItem(key,value); }
  catch { storageAvailable = false; }
}

function satisfied(item) {
  return item.probe ? status[item.probe] === true || custom[item.probe] === true : confirmed[item.id] === true;
}

function action(label, fn) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'btn'; b.textContent = label; b.onclick = fn;
  actions.append(b);
}

function readMarks(key) {
  const data = JSON.parse(localStorage.getItem(key) || '{}');
  return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
}

function render() {
  list.replaceChildren();
  for (const item of items) {
    const row = document.createElement('li');
    const a = document.createElement('a');
    a.textContent = item.label + ' ↗'; a.href = item.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    row.append(a);
    if (item.probe && canProbe) {
      const badge = document.createElement('small');
      badge.textContent = status[item.probe] === true ? '本机已检测到' : status[item.probe] === false ? '本机未检测到' : '检测状态未知';
      row.append(badge);
    }
    if (!canProbe || !item.probe || status[item.probe] === false) {
      const label = document.createElement('label'), check = document.createElement('input');
      check.type = 'checkbox'; check.checked = satisfied(item);
      label.append(check,item.probe && canProbe ? ' 已安装在其他位置' : ' 我已完成这项准备');
      check.onchange = () => {
        const key = item.probe ? customKey : manualKey;
        let marks = item.probe ? custom : confirmed;
        try { marks = readMarks(key); } catch { storageAvailable = false; }
        if (check.checked) marks[item.probe || item.id] = true;
        else delete marks[item.probe || item.id];
        if (item.probe) custom = marks;
        else confirmed = marks;
        remember(key, JSON.stringify(marks));
        render();
      };
      row.append(label);
    }
    list.append(row);
  }
  actions.replaceChildren();
  const left = items.filter(item=>!satisfied(item));
  const next = nextResource(items,cursor,satisfied);
  if (next) action('打开下一项 · ' + next.label + ' ↗',()=>check(true));
  if (canProbe) action('重新检测',()=>check(false));
  state.textContent = left.length
    ? '还有 ' + left.length + ' 项待准备。打开官方资料并按说明完成，再返回这张清单。' +
      (canProbe ? '安装工具后点「重新检测」。' : '逐项勾选你已经完成的准备。')
    : '准备清单已就绪。请回到编辑器标签页继续做游戏。可以导出的文件会显示在游戏的下载页面。';
  if (!storageAvailable) state.textContent += ' 浏览器存储不可用，跨页面的点击进度无法保存。';
}

async function check(openNext) {
  actions.replaceChildren();
  state.textContent = canProbe ? '正在检查本机开发工具…' : '正在读取准备清单…';
  try {
    if (canProbe) {
      const response = await editorFetch('./api/toolchain-status',{cache:'no-store'});
      if (!response.ok) throw Error();
      status = await response.json();
      if (!items.every(item=>!item.probe || typeof status?.[item.probe] === 'boolean')) throw Error();
    }
    try {
      cursor = localStorage.getItem(cursorKey);
      confirmed = readMarks(manualKey);
      custom = readMarks(customKey);
    } catch { storageAvailable = false; }
    const next = nextResource(items,cursor,satisfied);
    if (openNext && next) {
      remember(cursorKey,next.id);
      if (listOnly) location.assign(next.url);
      else location.replace(next.url);
      return;
    }
    render();
  } catch {
    status = {};
    render();
    state.textContent = '未能读取本机工具状态。请重新检测，也可从下方直接打开官方资源。';
  }
}

if (items.length) {
  document.querySelector('h1').textContent = PLATFORMS[id].name + ' 的发布准备';
  check(!listOnly);
} else {
  state.textContent = '无法识别这个发布平台。请返回平台目录重新选择。';
}
