import {browserMode, editorFetch} from './editor-service.js';

function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function button(id, label, click, cls = 'btn') {
  const node = el('button', label, cls);
  node.type = 'button';
  node.dataset.guideAction = id;
  node.onclick = click;
  return node;
}

function officialLink(label,url) {
  const link = el('a',label);
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

// Two static illustrations are drawn locally so the start page also works offline.
function guideArtwork(kind) {
  const art = el('div', null, 'cg-art cg-art-' + kind);
  art.setAttribute('aria-hidden', 'true');
  const canvas = el('canvas');
  canvas.width = 880;
  canvas.height = 352;
  art.append(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return art;
  ctx.scale(2, 2);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  function shape(path, fill, stroke, width = 2) {
    const outline = new Path2D(path);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill(outline);
    }
    if (stroke) {
      ctx.lineWidth = width;
      ctx.strokeStyle = stroke;
      ctx.stroke(outline);
    }
  }

  if (kind === 'apple') {
    // A shallow orchard silhouette leaves the trajectory and basket readable at card size.
    shape('M0 169 Q48 137 105 153 T233 154 T354 136 T440 148 V176 H0Z', '#252424');
    shape('M0 176 Q81 152 139 169 T291 161 T440 157 V176Z', '#32302d');
    function apple(x, y, scale, angle) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.scale(scale, scale);
      shape('M0 -12 C-11 -22 -29 -13 -25 4 C-22 18 -12 28 -4 25 Q0 23 5 25 C16 29 28 9 27 -2 C26 -15 13 -22 0 -12Z', '#d67b5c');
      shape('M0 -12 Q2 -19 5 -24', null, '#be9674', 3);
      shape('M3 -19 Q-12 -18 -13 -31 Q1 -32 3 -19Z', '#8f9d76');
      shape('M-16 -5 Q-18 0 -17 4', null, '#f2c4a8', 2.5);
      ctx.restore();
    }
    apple(160, 48, .77, -.3);
    apple(264, 78, 1, .23);
    ctx.setLineDash([3, 6]);
    shape('M156 80 Q160 102 177 116 M263 114 L259 126', null, '#958573', 1.5);
    ctx.setLineDash([]);
    shape('M181 135 Q200 68 234 133', null, '#976f4e', 5);
    const basket = 'M164 130 Q207 136 251 130 L242 160 Q209 167 175 159Z';
    shape(basket, '#c59163');
    ctx.save();
    ctx.clip(new Path2D(basket));
    for (let x = 145; x < 260; x += 11) {
      shape('M' + x + ' 128 l17 39', null, '#b07b53', 3);
      shape('M' + x + ' 128 l-14 40', null, '#dbad7e', 3);
    }
    ctx.restore();
    shape('M163 128 Q207 134 251 128 L251 135 Q207 141 164 135Z', '#8c6449');
  } else {
    // Connected rule blocks echo the editor's visual rule canvas.
    shape('M157 64 H182 C201 64 186 116 208 116 H220 M252 116 H265 C291 116 276 59 302 59 H312', null, '#879887', 2);
    function block(x, y, path, tint, outline, symbol) {
      ctx.save();
      ctx.translate(x, y);
      const tile = 'M-22 -17 Q-22 -21 -18 -21 H18 Q22 -21 22 -17 V17 Q22 21 18 21 H-18 Q-22 21 -22 17Z';
      shape(tile, tint, outline, 1.5);
      shape(path, null, symbol, 2);
      ctx.restore();
    }
    block(135, 64, 'M-5 -8 L8 0 -5 8Z', '#292725', '#958273', '#d9bd9c');
    block(235, 116, 'M-8 -5 H-2 M3 -5 H8 M-2 -8 V-2 M-8 5 H3 M6 5 H8 M3 2 V8', '#263028', '#718c76', '#b8ceba');
    block(324, 59, 'M-6 9 V-9 Q-1 -12 3 -8 Q7 -5 10 -9 V1 Q6 5 2 1 Q-2 -2 -6 1', '#2c2825', '#9a8574', '#d5bfaa');
    ctx.fillStyle = '#bccbb9';
    for (const [x, y] of [[157,64], [213,116], [257,116], [302,59]]) {
      ctx.beginPath();
      ctx.arc(x, y, 2.8, 0, 2 * Math.PI);
      ctx.fill();
    }
  }
  return art;
}

function templateBrowser(api) {
  const browser = el('div', null, 'cg-browser');
  const list = el('section', null, 'cg-template-list');
  list.append(el('h2', '创建方式', 'cg-panel-title'));
  const preview = el('section', null, 'cg-preview');
  const previewTitle = el('h2', null, 'cg-panel-title');
  const viewport = el('div', null, 'cg-viewport');
  const caption = el('p', null, 'cg-preview-caption');
  preview.append(previewTitle, viewport, caption);

  const choices = [
    {kind:'apple', id:'start', label:'用接苹果开始', title:'接苹果', description:'移动篮子接住苹果，漏接三次结束。', action:api.startExample},
    {kind:'rules', id:'idea', label:'写自己的玩法', title:'自定义玩法', description:'设定玩家操作和胜负条件。', action:api.startIdea},
  ];
  for (const choice of choices) {
    const row = button(choice.id, choice.label, choice.action, 'cg-template-row');
    const arrow = el('span', '→', 'cg-template-arrow');
    arrow.setAttribute('aria-hidden', 'true');
    row.append(arrow);
    list.append(row);
    function showPreview() {
      if (row.dataset.preview === 'active') return;
      const previous = list.querySelector('[data-preview=active]');
      if (previous) delete previous.dataset.preview;
      row.dataset.preview = 'active';
      previewTitle.textContent = '预览 · ' + choice.title;
      viewport.replaceChildren(guideArtwork(choice.kind));
      caption.textContent = choice.description;
    }
    row.onpointerenter = showPreview;
    row.onfocus = showPreview;
    if (choice === choices[0]) showPreview();
  }
  browser.append(list, preview);
  return browser;
}

function projectPrompt(project) {
  const version = project?.personal?.version;
  if (!version || !/^[a-zA-Z0-9_-]{1,96}$/.test(project.id || '')) return '';
  const intro = '用 game-editor-personal 的 get_project 读取项目 ' + project.id + ' 的当前版本、玩法简报和平台要求。';
  if (version.kind === 'catch') {
    return intro + '核对接物规则与简报。若有未实现的规则，请用 save_catch_config 和刚读到的版本号更新，保留已有的其他设置。返回版本号、改动说明和试玩链接。';
  }
  return intro + '根据简报实现玩家动作、系统反馈和结束条件，使用 save_game 和刚读到的版本号保存自包含 HTML，返回新版本和试玩链接。';
}

export function renderCreatorGuide(root, project, api, sectionName) {
  const page = el('div', null, 'creator-guide');
  const version = project?.personal?.version;
  const header = el('header', null, 'cg-heading');
  header.append(el('h1', project ? '继续制作' : '新建游戏'));
  if (browserMode) {
    const localNote = el('p', '保存在此浏览器', 'cg-storage');
    header.append(localNote);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(() => {
        localNote.textContent = '保存在此浏览器 · 已可离线使用';
        localNote.dataset.offline = 'ready';
      }).catch(() => {});
    }
  }
  page.append(header);
  if (project) {
    const current = el('section', null, 'cg-current');
    const copy = el('div', null, 'cg-current-copy');
    const state = version?.previewUrl ? '可试玩' : version ? '待添加游戏代码' : project.generated ? '可试玩' : '草稿';
    copy.append(el('h2', project.name || '未命名游戏'),
      el('p', version ? 'v' + version.revision + ' · ' + state : state));
    const actions = el('div', null, 'btns');
    actions.append(button('start', '继续制作', api.startOrResume, 'btn primary'));
    if (version) actions.append(button('tasks', '查看制作记录', api.openTasks));
    copy.append(actions);
    current.append(copy, guideArtwork(version?.kind === 'catch' ? 'apple' : 'rules'));
    page.append(current);
  } else {
    page.append(templateBrowser(api));
  }

  const ai = el('details',null,'cg-ai');
  ai.append(el('summary','用 AI 帮忙'));
  const intro = el('p','将玩法发给常用的 AI，再把生成的单文件 HTML 粘贴回项目。');
  const chat = button('chat',version ? '回项目添加游戏代码' : '编辑游戏想法',
    version ? api.openImport : project ? api.startOrResume : api.startIdea);
  ai.append(intro,chat);
  page.append(ai);
  root.replaceChildren(page);
  if (browserMode) {
    if (sectionName === 'ai') {
      ai.open = true;
      ai.querySelector('summary').focus();
    }
    return;
  }

  const advanced = el('details',null,'cg-direct');
  advanced.append(el('summary','直接连接工具'));
  ai.append(advanced);
  const mode = el('div', null, 'cg-modes');
  mode.setAttribute('role','group');
  mode.setAttribute('aria-label','AI 制作方式');
  const pane = el('div', null, 'cg-pane');
  const feedback = el('p', null, 'cg-feedback');
  feedback.dataset.guideFeedback = '';
  feedback.setAttribute('role','status');
  advanced.append(mode,pane,feedback);

  let active = '', connection = null, busy = false, readError = '', draft = '', requestId = 0;
  const prompt = projectPrompt(project);
  function currentPage() { return root.contains(page); }

  async function copy(value, message) {
    try {
      await navigator.clipboard.writeText(value);
      if (currentPage()) feedback.textContent = message;
    } catch {
      if (currentPage()) feedback.textContent = '浏览器未允许复制，请选中上方文字后手动复制。';
    }
  }

  function copyBlock(label, value, marker, action, empty) {
    const group = el('div',null,'cg-copy');
    const top = el('div',null,'cg-line');
    const copyButton = button(action,'复制' + label,() => copy(value,label + '已复制。'));
    copyButton.disabled = !value;
    top.append(el('h3',label),copyButton);
    const code = el('pre', value || empty);
    code.dataset[marker] = '';
    group.append(top,code);
    return group;
  }

  function codexPane() {
    const status = el('p',null,'cg-status');
    status.dataset.guideCodexAccess = '';
    if (!connection) status.textContent = readError || '正在读取本机连接设置…';
    else if (connection.lastCodexAccess) status.textContent = '最近一次工具访问 · ' + new Date(connection.lastCodexAccess).toLocaleString();
    else status.textContent = '本次启动后还没有外部工具访问记录。';
    pane.append(el('p','在运行编辑器的电脑上执行注册命令。'),
      copyBlock('注册命令',connection?.codexCommand,'guideCommand','copy-command','连接个人版服务后显示本机命令。'),
      el('p','在新的 Codex 对话中发送项目提示。'),
      copyBlock('项目提示',prompt,'guidePrompt','copy-prompt','创建或打开项目后可复制提示。'));
    const line = el('div',null,'cg-connection');
    const refresh = button('refresh-connection','刷新连接记录',() => requestConnection());
    refresh.disabled = busy;
    line.append(status,refresh);
    pane.append(line);
  }

  function ollamaPane() {
    const model = connection?.model;
    const models = connection?.models || [];
    const status = el('p',null,'cg-status');
    status.dataset.guideConnectionStatus = '';
    if (!connection) status.textContent = readError || '正在检测本机 Ollama 服务…';
    else if (!connection.ollamaAvailable) {
      status.append('未检测到 Ollama 服务。已安装时可在终端运行 ',el('code','ollama serve'),'，再点击「重新检测」。初次使用可先下载安装。 ',
        officialLink('Ollama 官方下载 ↗','https://ollama.com/download'));
    }
    else if (!models.length) {
      status.append('已连接 Ollama，还没有已安装的模型。选定模型后，在终端运行 ',el('code','ollama pull 模型名'),
        '，将“模型名”替换为目录中的完整名称。下载结束后点击「重新检测」。 ',
        officialLink('Ollama 官方模型目录 ↗','https://ollama.com/library'));
    }
    else status.textContent = '已连接 Ollama · 检测到 ' + models.length + ' 个已安装模型。';
    const select = el('select');
    select.dataset.guideModel = '';
    select.add(new Option('关闭本地模型',''));
    for (const name of models) select.add(new Option(name,name));
    if (model && !models.includes(model)) {
      const missing = new Option(model + '（当前未检测到）',model);
      missing.disabled = true;
      select.add(missing);
    }
    select.value = draft;
    select.disabled = busy || !connection || (!models.length && !model);
    const controls = el('div',null,'btns');
    const save = button('save-model','保存模型设置',() => requestConnection(draft),'btn primary');
    const reload = button('refresh-models','重新检测',() => requestConnection());
    reload.disabled = busy;
    const changed = () => { save.disabled = busy || !connection || draft === model || (!!draft && !models.includes(draft)); };
    select.onchange = () => {draft = select.value;feedback.textContent = '';changed();};
    changed();
    const label = el('label','本地模型','cg-model');
    label.append(select);
    controls.append(save,reload);
    pane.append(status,label,controls,el('p','模型设置仅在本次编辑器服务运行期间生效。'));
  }

  function render() {
    if (!currentPage()) return;
    codex.setAttribute('aria-pressed', String(active === 'codex'));
    ollama.setAttribute('aria-pressed', String(active === 'ollama'));
    pane.replaceChildren();
    if (active === 'codex') codexPane();
    else if (active === 'ollama') ollamaPane();
  }

  function setMode(value) {
    active = value;
    connection = null;
    busy = false;
    requestConnection();
  }

  const codex = button('codex','Codex',() => setMode('codex'),'cg-tab');
  const ollama = button('ollama','Ollama 本地模型',() => setMode('ollama'),'cg-tab');
  mode.append(codex,ollama);

  async function requestConnection(selectedModel) {
    if (busy) return;
    const id = ++requestId;
    busy = true; readError = ''; feedback.textContent = '';
    render();
    const saving = selectedModel !== undefined;
    try {
      const response = await editorFetch('./api/ai/connection' + (!saving && active === 'ollama' ? '?discover=ollama' : ''),saving ? {
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:selectedModel}),
      } : {cache:'no-store'});
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '个人版服务暂时无法读取设置。');
      if (!currentPage() || requestId !== id) return;
      // Disabling a model does not probe the service again.
      connection = saving && data.ollamaAvailable === null && connection
        ? {...data,ollamaAvailable:connection.ollamaAvailable,models:connection.models}
        : data;
      draft = data.model;
      if (saving) feedback.textContent = draft ? '已启用 ' + draft + '。' : '已保存，当前进程已关闭本地模型。';
    } catch (error) {
      if (!currentPage() || requestId !== id) return;
      const detail = responseError(error);
      if (saving) feedback.textContent = '模型设置未保存。' + detail + ' 请重新检测后再试。';
      else {
        connection = null;
        readError = '无法读取 AI 连接设置。请确认个人版服务已启动，再重新检测。';
        feedback.textContent = detail;
      }
    } finally {
      if (id === requestId) {
        busy = false;
        render();
      }
    }
  }
  render();
  if (sectionName === 'ai') {
    ai.open = true;
    advanced.open = true;
    advanced.querySelector('summary').focus();
  }
}

function responseError(error) {
  return error instanceof Error ? error.message : '请求失败。';
}
