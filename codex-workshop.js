import {editorFetch} from './editor-service.js';

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

export function createCodexWorkshop(project, {start, canLoad, loadVersion, briefChanged}) {
  const section = element('section');
  section.className = 'pw-codex';
  const title = element('h2', '用本机 Codex 制作');
  const plan = element('p', project.brief.gameplay);
  plan.className = 'pw-codex-brief';
  const status = element('p');
  status.setAttribute('role', 'status');
  const stages = element('ol');
  stages.className = 'pw-codex-stages';
  stages.setAttribute('aria-label', '制作进度');
  const brief = element('li', '已保存玩法');
  const generation = element('li', '待生成游戏');
  const saved = element('li', '待保存新版本');
  stages.append(brief, generation, saved);
  const issue = element('p');
  issue.setAttribute('role', 'alert');
  const form = element('form');
  const label = element('label');
  const caption = element('span');
  const instruction = element('textarea');
  instruction.rows = 2;
  instruction.maxLength = 16000;
  instruction.dataset.codexInstruction = '';
  label.append(caption, instruction);
  const submit = element('button');
  submit.className = 'btn primary';
  submit.type = 'submit';
  submit.dataset.codexSubmit = '';
  const refresh = element('button', '重新检测');
  refresh.type = 'button';
  refresh.className = 'btn';
  refresh.onclick = () => detectAndStart();
  const load = element('button', '刷新项目版本');
  load.type = 'button';
  load.className = 'btn';
  load.onclick = async () => { await loadVersion(); render(); };
  form.append(label, submit, refresh, load);
  section.append(title, plan, stages, status, issue, form);

  let submittedTask = null, startRequested = start;
  let task = null, available = null, checking = false, readError = '', submitError = '', timer;
  const path = '/api/personal/projects/' + encodeURIComponent(project.id) + '/codex-task';
  const active = () => task?.state === 'queued' || task?.state === 'running';
  const hasResult = () => task?.state === 'succeeded' && task.resultRevision > project.personal.version.revision;

  function render() {
    const pending = project.personal.version.kind === 'pending';
    const missing = available === false && !active()
      ? '未找到本机 Codex。请使用同一 Windows 或 Mac 用户账户打开或更新 Codex App，再点「重新检测」。也可以安装 Codex CLI。' : '';
    const message = readError || task?.message || missing || (available ? '已找到本机 Codex。' : '正在检测本机 Codex…');
    if (status.textContent !== message) status.textContent = message;
    const detail = [submitError, missing && message !== missing ? missing : ''].filter(Boolean).join(' ');
    if (issue.textContent !== detail) issue.textContent = detail;
    issue.hidden = !detail;
    stages.hidden = !pending && !task;
    generation.textContent = ({queued:'等待 Codex 启动', running:'Codex 制作中', succeeded:'已生成游戏', failed:'制作中断'})[task?.state] || '待生成游戏';
    saved.textContent = task?.resultRevision ? '已保存 v' + task.resultRevision : '待保存新版本';
    caption.textContent = pending ? '补充要求（可选）' : project.personal.version.kind === 'catch'
      ? '下一版想改什么？Codex 会另存为 HTML 版本。单独改接物数值可用「调整玩法」。' : '下一版想改什么？';
    instruction.placeholder = pending ? '例如，用方向键移动角色。' : '例如，加入第二关，并保留当前操作方式。';
    submit.textContent = task?.state === 'failed' ? '重试制作' : pending ? '用 Codex 开始制作' : '让 Codex 制作新版本';
    label.hidden = pending && active();
    instruction.readOnly = active();
    submit.hidden = active();
    submit.disabled = checking || !available || hasResult() || (!pending && !instruction.value.trim());
    refresh.hidden = checking || (available && !readError && !submitError);
    load.hidden = !hasResult() && !submitError && task?.state !== 'failed';
  }

  async function check(begin = false) {
    if (checking || !section.isConnected) return;
    clearTimeout(timer);
    checking = true;
    const submitted = instruction.value.trim();
    if (begin) submitError = '';
    readError = '';
    render();
    try {
      const response = await editorFetch(path, begin ? {
        method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({revision:project.personal.version.revision, instruction:submitted}),
      } : {cache:'no-store'});
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '暂时无法读取制作任务。');
      if (!section.isConnected) return;
      if (begin && data.task) submittedTask = {id:data.task.id, instruction:submitted};
      if (data.task?.state === 'succeeded' && data.task.id === submittedTask?.id &&
          instruction.value.trim() === submittedTask.instruction) instruction.value = '';
      task = data.task;
      available = data.available;
      if (hasResult() && canLoad()) {
        await loadVersion();
      }
    } catch (failure) {
      const message = failure.message || '无法连接编辑器服务，请重新检测。';
      if (begin) submitError = message; else readError = message;
    } finally {
      checking = false;
      if (section.isConnected) {
        render();
        if (active() && !readError) timer = setTimeout(() => check(), 1000);
      }
    }
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (submit.disabled || active()) return;
    if (briefChanged()) {
      submitError = '请先回到游戏想法页保存修改，再制作新版本。';
      render();
      return;
    }
    check(true);
  };
  instruction.oninput = render;
  async function detectAndStart() {
    await check();
    if (startRequested && available && !task && !readError && section.isConnected) {
      startRequested = false;
      await check(true);
    }
  }
  return {section, render, initialize:detectAndStart};
}
