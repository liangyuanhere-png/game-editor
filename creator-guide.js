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

function section(title) {
  const card = el('section', null, 'cg-card');
  card.append(el('h2', title));
  return card;
}

function sampleCard(api) {
  const card = el('section',null,'cg-example');
  const copy = el('div',null,'cg-example-copy');
  copy.append(el('h2','接苹果'),el('p','左右移动篮子接住苹果。漏接三次，本局结束。'),
    button('start','用接苹果开始 →',api.startExample,'btn primary'),
    el('small','不用安装 AI，下一步可以改游戏规则。'));
  const field = el('div',null,'cg-field');
  field.setAttribute('aria-hidden','true');
  field.append(el('span','🍎','cg-apple'),el('span','🧺','cg-basket'));
  card.append(copy,field);
  return card;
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
  header.append(el('h1',project ? '继续制作游戏' : '做你的第一个游戏'),
    el('p',project ? '从上次保存的地方继续。' : '先做一个能在浏览器里玩的小游戏，试玩后再调整。'));
  if (browserMode) {
    const localNote = el('p','项目保存在当前浏览器，下次用同一浏览器打开这个链接即可继续。');
    header.append(localNote);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(() => {
        localNote.textContent = '项目保存在当前浏览器。已可离线使用，下次打开这个链接即可继续。';
      }).catch(() => {});
    }
  }
  page.append(header);
  if (project) {
    const current = section(project.name || '未命名游戏');
    const playable = Boolean(version?.previewUrl);
    current.append(el('p',playable ? '游戏已经可以玩了。试一局，再决定想改哪条规则。' :
      version ? '游戏想法已保存。下一步可以把做好的网页游戏放进项目。' :
      project.generated ? '打开项目，试试已有的游戏规则。' : '继续填写游戏想法，再做出第一个版本。'));
    const actions = el('div',null,'btns');
    actions.append(button('start','继续制作 →',api.startOrResume,'btn primary'));
    if (version) actions.append(button('tasks','查看制作记录',api.openTasks));
    current.append(actions);
    page.append(current);
  } else {
    page.append(sampleCard(api));
    const custom = section('有自己的游戏想法？');
    custom.classList.add('cg-own');
    custom.append(el('p','写下玩家要做什么，以及怎样算赢或输。'),
      button('idea','写自己的玩法 →',api.startIdea));
    page.append(custom);
  }

  const ai = el('details',null,'cg-ai');
  ai.append(el('summary','我想用 AI 帮忙'));
  const intro = el('p','可以把游戏想法复制到自己常用的 AI，拿到网页代码后粘贴回项目。');
  const chat = button('chat',version ? '回项目添加游戏代码' : '先写下游戏想法',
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
  advanced.append(el('p','选择你想连接的工具，查看对应的设置。'),mode,pane,feedback);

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
    pane.append(el('p','如果你使用 Codex 命令行，在运行编辑器的电脑上打开终端，粘贴并运行这条命令。'),
      copyBlock('注册命令',connection?.codexCommand,'guideCommand','copy-command','连接个人版服务后显示本机命令。'),
      el('p','新开一个 Codex 对话，粘贴下面的项目提示，让它读取你的想法并保存游戏。'),
      copyBlock('项目提示',prompt,'guidePrompt','copy-prompt','先创建游戏，或从项目库打开已有游戏。'),
      el('p','Codex 保存后，回到项目刷新版本并试玩。'));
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
    const next = '自定义游戏保存想法后，可以在项目里选择用这个模型制作。';
    pane.append(status,label,controls,
      el('p',model ? '当前模型 · ' + model : connection ? '尚未选择模型。' : '等待个人版服务返回当前模型。'),
      el('p','此设置在当前编辑器服务进程内生效，重启服务后需重新确认。' + next));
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
