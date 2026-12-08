import { PLATFORMS } from './platforms.js';

const encoder = new TextEncoder();
const gamePolicy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'";

async function asset(path) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error('无法读取游戏模板，请刷新页面后再试。');
  return response.text();
}

async function gameTemplate(templatePath, enginePath, config) {
  const [template, engine] = await Promise.all([asset(templatePath), asset(enginePath)]);
  const settings = JSON.stringify(config).replace(/</g, '\\u003c');
  return template.replace('/*__ENGINE__*/', () => engine.replace(/^export function /gm, 'function '))
                 .replace('/*__CONFIG__*/', () => settings);
}

export function catchHtml(name, config) {
  return gameTemplate('adapters/catch.html', 'catch-engine.js', {...config, name});
}

function escapeMarkup(text) {
  const entities = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;'};
  return String(text).replace(/[&<>"']/g, char => entities[char]);
}

function pageHead(policy) {
  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '">' +
    '<meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">';
}

function utf8Base64(text) {
  const bytes = encoder.encode(text);
  let binary = '';
  for (let pos = 0; pos < bytes.length; pos += 32768) {
    binary += String.fromCharCode(...bytes.subarray(pos, pos + 32768));
  }
  return btoa(binary);
}

// Keep game code in its own opaque origin, both in a preview and after download.
export function isolatedPage(html, name) {
  const encoded = utf8Base64(pageHead(gamePolicy + "; frame-src 'none'") + html);
  const title = escapeMarkup(name);
  return pageHead(gamePolicy + '; frame-src data:') +
    '<title>' + title + '</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}' +
    'body{background:#131417}</style></head><body><iframe title="' + title +
    '" sandbox="allow-scripts" referrerpolicy="no-referrer" src="data:text/html;charset=utf-8;base64,' + encoded +
    '"></iframe></body></html>';
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// A single stored entry needs only the ZIP local header, central directory and end record.
function htmlZip(html) {
  const bytes = encoder.encode(html);
  const filename = encoder.encode('index.html');
  const checksum = crc32(bytes);
  const local = new DataView(new ArrayBuffer(30));
  local.setUint32(0, 0x04034b50, true);
  local.setUint16(4, 20, true);                 // Version needed
  local.setUint16(12, 33, true);                // 1980-01-01, DOS date
  local.setUint32(14, checksum, true);
  local.setUint32(18, bytes.length, true);       // Stored and original sizes
  local.setUint32(22, bytes.length, true);
  local.setUint16(26, filename.length, true);

  const directory = new DataView(new ArrayBuffer(46));
  directory.setUint32(0, 0x02014b50, true);
  directory.setUint16(4, 20, true);             // Version made by
  // Version needed through filename length share a layout with the local header.
  new Uint8Array(directory.buffer, 6, 24).set(new Uint8Array(local.buffer, 4, 24));

  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, 1, true);                    // Entries on this disk / total entries
  end.setUint16(10, 1, true);
  end.setUint32(12, directory.byteLength + filename.length, true);
  end.setUint32(16, local.byteLength + filename.length + bytes.length, true);
  return new Blob([local, filename, bytes, directory, filename, end], {type:'application/zip'});
}

export function zipGame(html, name) {
  return htmlZip(isolatedPage(html, name));
}

function upgradeConfig(payload) {
  const limits = {target:40, name:160, theme:2000, version:128, rule:3, accent:7};
  const config = {};
  for (const [field, limit] of Object.entries(limits)) {
    const value = payload?.[field];
    if (typeof value !== 'string' || [...value].length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(value)) {
      throw new Error('无效字段 ' + field);
    }
    config[field] = value.trim();
  }
  if (!config.name || !config.version) throw new Error('项目名和构建版本不能为空');
  if (!['web','roblox'].includes(PLATFORMS[config.target]?.adapter) || !['gte','gt'].includes(config.rule)) {
    throw new Error('不支持的目标或升级条件');
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(config.accent)) throw new Error('强调色需要六位十六进制颜色值');
  if (!Number.isSafeInteger(payload.price) || payload.price < 1 || payload.price > 1_000_000) {
    throw new Error('价格必须为 1 到 1,000,000 之间的整数');
  }
  config.price = payload.price;
  return config;
}

export async function upgradeArtifact(payload) {
  const config = upgradeConfig(payload);
  if (config.target === 'roblox') {
    const template = await asset('adapters/upgrade-place.xml');
    const xml = template.replace(/__GAME_EDITOR_(name|version|theme|price|rule|accent)__/g,
      (_, field) => escapeMarkup(config[field]));
    return new Blob([xml], {type:'application/xml'});
  }
  return htmlZip(await gameTemplate('adapters/itch.html', 'engine.js', config));
}
