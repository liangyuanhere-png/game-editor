import {catchHtml} from './browser-artifacts.js';
import {PLATFORMS} from './platforms.js';

const DB_NAME = 'game-editor.personal.' + new URL('.', import.meta.url).pathname;
const DEFAULTS = {missLimit:3, itemName:'苹果', itemIcon:'🍎', input:'both', resultTitle:'本轮结束'};
const ITEMS = {苹果:'🍎', 星星:'⭐', 金币:'🪙', 草莓:'🍓', 橙子:'🍊'};
const DIGITS = {一:1, 二:2, 两:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9};
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const byteLength = text => new TextEncoder().encode(text).length;
const fields = 'gameplay start action feedback acceptance goal'.split(' ');
const conflict = () => error(409, '项目版本已更新，请刷新项目版本后再修改');

function error(status, message) {
  return Object.assign(new Error(message), {status});
}

function identifier(id) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(id)) throw error(400, '项目标识无效');
}

// The store keeps version summaries separate so listing history never loads all past games into memory.
function openDatabase() {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB_NAME, 1);
    open.onupgradeneeded = () => {
      for (const name of ['versions', 'content']) open.result.createObjectStore(name, {keyPath:['id', 'revision']});
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function transaction(mode, action) {
  const db = await openDatabase();
  try {
    const tx = db.transaction(['versions', 'content'], mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || error(500, '浏览器存储操作已取消'));
    });
    const operation = action(tx.objectStore('versions'), tx.objectStore('content')).catch(reason => {
      try { tx.abort(); } catch { /* The storage engine may already have aborted a failed request. */ }
      throw reason;
    });
    const [value] = await Promise.all([operation, done]);
    return value;
  } finally {
    db.close();
  }
}

const versionRange = id => IDBKeyRange.bound([id, 1], [id, Number.MAX_SAFE_INTEGER]);

function checkedSpec(payload) {
  if (!isObject(payload)) throw error(400, '简报格式无效');
  const {name, targets, brief, context = {}} = payload;
  if (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 256 ||
      !isObject(brief) || typeof brief.gameplay !== 'string' || !brief.gameplay.trim() ||
      !Array.isArray(targets) || !targets.length || !targets.every(t => typeof t === 'string' && /^[a-z0-9-]{1,64}$/.test(t)) ||
      !isObject(context)) throw error(400, '请提供项目名、目标平台与玩法简报');
  if (context.platforms !== undefined && !Array.isArray(context.platforms)) throw error(400, '平台制作计划格式无效');
  const spec = {name:name.trim(), targets, brief, context};
  if (byteLength(JSON.stringify(spec)) > 512 * 1024) throw error(400, '简报和调研数据超过 512 KiB');
  return spec;
}

function checkedConfig(values) {
  if (!isObject(values) || Object.keys(values).some(key => !Object.hasOwn(DEFAULTS, key))) throw error(400, '接物游戏设置格式无效');
  const config = {...DEFAULTS, ...values};
  if (!Number.isInteger(config.missLimit) || config.missLimit < 1 || config.missLimit > 99) throw error(400, '漏接上限须为 1–99 的整数');
  if (!['both','keyboard','pointer'].includes(config.input)) throw error(400, '请选择有效的输入方式');
  for (const [key, limit] of [['itemName',40], ['itemIcon',16], ['resultTitle',80]]) {
    if (typeof config[key] !== 'string' || !config[key].trim() || [...config[key]].length > limit) throw error(400, key + ' 不能为空或超过 ' + limit + ' 字');
    config[key] = config[key].trim();
  }
  return config;
}

const escapePattern = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Match the same small set of supported actions and scores as personal.py.
// Extra requirements leave the idea pending so a partial game is never labelled complete.
function catchConstraints(brief, overrides) {
  if (!isObject(overrides)) throw error(400, '模板设置无效');
  const items = [...Object.keys(ITEMS), '物品'];
  if (typeof overrides.itemName === 'string' && overrides.itemName) items.push(overrides.itemName);
  const item = new RegExp('(?:接(?:住|取|到|下)?|收集)\\s*(?:掉落的|落下的|下落的)?(' + items.map(escapePattern).join('|') + ')').exec(brief.gameplay);
  if (!item) return null;
  const text = fields.map(key => brief[key] || '').join(' ');
  const missRule = /(?:漏接|漏掉|错过)\s*(?:累计|达到|第)?\s*([0-9]+|[一二两三四五六七八九十]+)\s*(?:次|个)|第\s*([0-9]+|[一二两三四五六七八九十]+)\s*次漏接/g;
  const points = /(?:加|得)\s*([0-9]+|[一二两三四五六七八九十]+)\s*分/g;
  if (Array.from(text.matchAll(points)).some(match => !['1','一'].includes(match[1]))) return null;
  const vocabulary = ('玩家 左右 移动 控制 操控 拖动 用 一个 每个 篮子 小篮子 来 不断 从天而降的 掉落的 下落的 落下的 ' +
    '在屏幕上 横向 接住 接取 接到 接下 接 收集 每 能 会 一次 加 得 分 计分 加分 漏接 漏掉 错过 第 ' +
    '累计 达到 次 就 时 则 后 游戏 本轮 回合 结束 失败 结算 显示 最终得分 结算页 打开 方向键 键盘 ' +
    '指针 触屏 触摸 鼠标 轻点 或 使用 按 拖动 得分 仍然').split(' ');
  const words = [...vocabulary, ...items].sort((a,b) => b.length-a.length).map(escapePattern);
  const known = new RegExp('[\\s，。！？、；,.!;：:（）()]+|' + words.join('|'), 'g');
  if (text.replace(missRule,'').replace(points,'').replace(known,'')) return null;
  const config = {};
  if (Object.hasOwn(ITEMS, item[1])) Object.assign(config,{itemName:item[1], itemIcon:ITEMS[item[1]]});
  const keyboard = /方向键|键盘/.test(text), pointer = /拖动|指针|触屏|触摸|鼠标|轻点/.test(text);
  if (keyboard || pointer) config.input = keyboard && pointer ? 'both' : keyboard ? 'keyboard' : 'pointer';
  const match = missRule.exec(text);
  if (match) {
    const token = match[1] || match[2];
    if (/^\d+$/.test(token)) config.missLimit = Number(token);
    else if (DIGITS[token]) config.missLimit = DIGITS[token];
    else {
      const parts = token.split('十');
      if (parts.length === 2) config.missLimit = (DIGITS[parts[0]] || 1) * 10 + (DIGITS[parts[1]] || 0);
    }
  }
  return {...config, ...overrides};
}

function canonicalJson(value) {
  return JSON.stringify(value, (_key, part) => isObject(part)
    ? Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]])) : part);
}

async function initialVersion(versions, content, id, spec) {
  const first = await request(content.get([id,1]));
  if (!first) return null;
  if (canonicalJson(first.spec) !== canonicalJson(spec)) throw conflict();
  return await request(versions.get([id,1]));
}

async function save(id, expected, spec, kind, producer, config, html) {
  return transaction('readwrite', async (versions, content) => {
    const latest = await request(versions.openKeyCursor(versionRange(id), 'prev'));
    if (expected === 0 && latest) return initialVersion(versions, content, id, spec);
    if ((latest?.key[1] || 0) !== expected) throw conflict();
    const revision = expected + 1;
    const version = {id, revision, kind, producer, config, previewUrl:kind === 'pending' ? null : '/personal/preview/' + id + '/' + revision};
    await request(versions.add(version));
    await request(content.add({id, revision, spec, html}));
    return version;
  });
}

export async function generateProject(payload) {
  const id = payload?.id;
  identifier(id);
  const spec = checkedSpec(payload), expected = payload.revision ?? 0;
  if (!Number.isSafeInteger(expected) || expected < 0) throw error(400, '请提供有效的项目版本号');
  const overrides = payload.config ?? {};
  if (!isObject(overrides)) throw error(400, '模板设置无效');
  if (Object.keys(overrides).length) spec.templateConfig = overrides;
  if (expected === 0) {
    const previous = await transaction('readonly', (versions, content) => initialVersion(versions, content, id, spec));
    if (previous) return previous;
  }
  const constraints = catchConstraints(spec.brief, overrides);
  if (!constraints) return save(id, expected, spec, 'pending', '等待游戏文件', {}, '');
  const config = checkedConfig(constraints);
  return save(id, expected, spec, 'catch', '内置接物玩法', config, await catchHtml(spec.name, config));
}

export async function getVersions(id) {
  identifier(id);
  return transaction('readonly', async versions => {
    const history = await request(versions.getAll(versionRange(id)));
    if (!history.length) throw error(404, '找不到该项目或版本');
    return {...history.at(-1), versions:history};
  });
}

async function getContent(id, revision) {
  identifier(id);
  if (!Number.isSafeInteger(revision) || revision < 1) throw error(400, '请提供有效的项目版本号');
  return transaction('readonly', async (_versions, content) => {
    const row = await request(content.get([id,revision]));
    if (!row) throw error(404, '找不到该项目或版本');
    if (!row.html) throw error(422, '这个版本尚无源码');
    return row;
  });
}

export async function getSource(id, revision) {
  return (await getContent(id,revision)).html;
}

export async function getBuildSource(id, revision, target) {
  const {html, spec} = await getContent(id, revision);
  if (PLATFORMS[target]?.adapter !== 'web' || !spec.targets.includes(target)) throw error(422, '请选择这个版本已启用的 HTML5 发布目标');
  if (spec.context.platforms?.some(plan => plan?.id === target && !plan.exporter)) throw error(422, '这个版本将该平台保留在计划中，请先启用导出器并保存简报');
  return {name:spec.name, html};
}

export async function updateProject(id, payload) {
  identifier(id);
  const revision = payload?.revision;
  const {version, previous} = await transaction('readonly', async (versions, content) => {
    const latest = await request(versions.openCursor(versionRange(id), 'prev'));
    if (!latest) throw error(404, '找不到该项目或版本');
    if (revision !== latest.value.revision) throw conflict();
    return {version:latest.value, previous:await request(content.get(latest.key))};
  });
  // Reading templates is asynchronous. Recheck the revision in the write transaction afterwards.
  if (Object.keys(payload).length !== 2) throw error(400, '请仅提供一项版本修改');
  if (Object.hasOwn(payload, 'spec')) {
    const spec = checkedSpec(payload.spec);
    const html = version.kind === 'catch' ? await catchHtml(spec.name,version.config) : previous.html;
    return save(id, revision, spec, version.kind, '简报更新', version.config, html);
  }
  if (Object.hasOwn(payload, 'html')) {
    const html = payload.html;
    if (typeof html !== 'string' || !html.trim() || byteLength(html) > 1024*1024) throw error(400, '游戏 HTML 不能为空或超过 1 MiB');
    return save(id, revision, previous.spec, 'html', '导入的网页', {}, html);
  }
  if (version.kind !== 'catch' || !isObject(payload.config)) throw error(400, '当前版本不支持修改接物规则');
  const config = checkedConfig({...version.config, ...payload.config});
  return save(id, revision, previous.spec, 'catch', '工作台', config, await catchHtml(previous.spec.name,config));
}
