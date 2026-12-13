const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let currentMode = 'pipeline';
let config = null;
let busy = false;
let agentMeta = {};
let agentStartTimes = {};   // 记录每个专员开始时间，用于计时
let activeAgents = {};      // 当前看板上的专员状态

// ============ 初始化 ============
async function init() {
  config = await window.electronAPI.getConfig();
  agentMeta = config.models || {};
  renderAgentList();
  updateStatus();
  checkLocalAsync(); // 异步检测本机 Ollama

  // 监听编排事件
  window.electronAPI.onEvent(handleEvent);

  // 绑定事件
  $('#sendBtn').addEventListener('click', send);
  $('#input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  });
  $('#input').addEventListener('input', autoResize);

  $$('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchMode(btn.dataset.mode));
  });

  $('#newChatBtn').addEventListener('click', newChat);
  $('#settingsBtn').addEventListener('click', openSettings);
  $('#historyBtn').addEventListener('click', openHistory);
  $$('.example-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      $('#input').value = chip.dataset.text;
      autoResize();
      $('#input').focus();
    });
  });

  $$('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => $('#' + btn.dataset.close).classList.remove('show'));
  });
  $$('.overlay').forEach((ov) => {
    ov.addEventListener('click', (e) => { if (e.target === ov) ov.classList.remove('show'); });
  });

  // 服务商预设联动：自动填 API 地址
  $('#cfgProviderPreset').addEventListener('change', (e) => {
    const urls = {
      openrouter: 'https://openrouter.ai/api/v1',
      deepseek: 'https://api.deepseek.com/v1',
      custom: ''
    };
    $('#cfgCloudUrl').value = urls[e.target.value] || '';
  });

  // 刷新本地模型列表
  $('#refreshLocalModels').addEventListener('click', async () => {
    const hint = $('#localModelsHint');
    hint.textContent = '正在获取…';
    try {
      const models = await window.electronAPI.listModels('local');
      if (Array.isArray(models) && models.length) {
        hint.textContent = '已安装：' + models.join('、');
        $('#cfgLocalModel').value = models.includes($('#cfgLocalModel').value) ? $('#cfgLocalModel').value : models[0];
      } else {
        hint.textContent = '没查到模型，请确认 Ollama 已启动并安装了模型';
      }
    } catch (e) { hint.textContent = '获取失败：' + e.message; }
  });

  $('#saveSettingsBtn').addEventListener('click', saveSettings);
  $('#clearHistoryBtn').addEventListener('click', clearHistory);
}

function renderAgentList() {
  const list = $('#agentList');
  list.innerHTML = '';
  Object.values(agentMeta).forEach((a) => {
    const el = document.createElement('div');
    el.className = 'agent-item';
    el.innerHTML = `
      <div class="agent-avatar" style="background:${a.color}22;color:${a.color}">${a.avatar}</div>
      <div class="agent-item-text">
        <div class="agent-item-name">${escapeHtml(a.label)}</div>
        <div class="agent-item-role">${escapeHtml(a.role)}</div>
      </div>`;
    list.appendChild(el);
  });
}

function updateStatus() {
  const demo = !!config.demoMode;
  $('#statusDot').classList.toggle('live', !demo);
  $('#statusText').textContent = demo ? '演示模式' : '本机 Ollama';
}

/** 异步检测本机 Ollama 状态，更新顶部状态栏 */
async function checkLocalAsync() {
  try {
    const r = await window.electronAPI.checkOllama();
    if (config.demoMode) return;
    if (r && r.ok) {
      $('#statusDot').classList.add('live');
      $('#statusText').textContent = r.models?.length
        ? `本机 Ollama · ${r.models.length} 个模型`
        : '本机 Ollama（未装模型）';
    } else {
      $('#statusDot').classList.remove('live');
      $('#statusDot').style.background = '#ef4444';
      $('#statusText').textContent = 'Ollama 未运行';
    }
  } catch (_) {}
}

function switchMode(mode) {
  currentMode = mode;
  $$('.mode-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
  $('#currentModeLabel').textContent = mode === 'pipeline' ? '⚙️ 分工流水线' : '🗣️ 圆桌讨论';
  $('#input').placeholder = mode === 'pipeline'
    ? '发一条消息，AI 们会分工协作…（Enter 发送）'
    : '抛出一个话题，让 AI 们展开圆桌讨论…（Enter 发送）';
}

function autoResize() {
  const ta = $('#input');
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
}

// ============ 发送消息 ============
async function send() {
  const text = $('#input').value.trim();
  if (!text || busy) return;
  busy = true;
  $('#input').value = '';
  autoResize();
  setSendLoading(true);

  $('#welcome')?.remove();
  const msg = appendUserMessage(text);
  const orchestrationEl = createOrchestrationBlock();

  // 重置为欢迎态的容器若已删除，直接向 messages 追加
  try {
    const result = await window.electronAPI.sendMessage(text, currentMode);
    if (!result.ok) {
      appendError(orchestrationEl, result.error);
    }
  } catch (e) {
    appendError(orchestrationEl, e.message);
  } finally {
    busy = false;
    setSendLoading(false);
    $('#input').focus();
  }
}

function setSendLoading(on) {
  const btn = $('#sendBtn');
  btn.disabled = on;
  btn.classList.toggle('spinning', on);
  $('#sendIcon').textContent = on ? '◌' : '➤';
}

// ============ 事件渲染 ============
let currentTimeline = null;
let currentPlanCard = null;
let agentCards = {};

function createOrchestrationBlock() {
  const wrap = document.createElement('div');
  wrap.className = 'msg msg-orchestration';
  wrap.innerHTML = `<div class="timeline"></div>`;
  $('#messages').appendChild(wrap);
  currentTimeline = wrap.querySelector('.timeline');
  currentPlanCard = null;
  agentCards = {};
  agentStartTimes = {};
  // 看板保留上一轮的完成态，等 plan/roundtable_start 事件到来时重建
  scrollToBottom();
  return wrap;
}

function handleEvent(evt) {
  switch (evt.type) {
    case 'phase':
      addPhaseLine(evt.title, true);
      break;
    case 'plan':
      removePulsingPhase();
      addPlanCard(evt);
      // 根据计划初始化看板：所有参与的专员先标为待命
      initBoard(evt.tasks.map((t) => t.agent));
      break;
    case 'roundtable_start':
      initBoard(evt.participants || []);
      break;
    case 'agent_start':
      addAgentCard(evt);
      setBoardAgent(evt.agent, 'working', evt.title);
      break;
    case 'agent_done':
      completeAgentCard(evt);
      setBoardAgent(evt.agent, 'done');
      break;
    case 'round_msg':
      addRoundMessage(evt);
      setBoardAgent(evt.agent, 'done', `第${evt.round}轮`);
      break;
    case 'summary':
      removePulsingPhase();
      addSummary(evt.content, true);
      finishBoard();
      break;
    case 'fallback':
      addFallbackLine(evt);
      break;
    case 'error':
      appendError(null, evt.message);
      break;
  }
  scrollToBottom();
}

/** 模型自动切换提示 */
function addFallbackLine(evt) {
  const el = document.createElement('div');
  el.className = 'phase-line';
  el.innerHTML = `<span class="dot" style="background:#f59e0b"></span><span style="color:#f59e0b">🔄 模型切换：${escapeHtml(evt.from)} 不可用 → 改用 ${escapeHtml(evt.to)}</span>`;
  currentTimeline?.appendChild(el);
}

// ============ 实时看板 ============
function initBoard(agentKeys) {
  const board = $('#liveBoard');
  board.innerHTML = '';
  board.classList.add('show');
  activeAgents = {};
  const seen = new Set();
  agentKeys.forEach((key) => {
    if (seen.has(key)) return;
    seen.add(key);
    const a = agentMeta[key] || { avatar: '🤖', label: key, color: '#888' };
    activeAgents[key] = { status: 'idle' };
    const card = document.createElement('div');
    card.className = 'board-card idle';
    card.id = 'board-' + key;
    card.innerHTML = `
      <div class="board-avatar" style="background:${a.color}22;color:${a.color}">${a.avatar}</div>
      <div class="board-info">
        <div class="board-name">${escapeHtml(a.label)}</div>
        <div class="board-state"><span class="state-text">待命</span></div>
      </div>`;
    board.appendChild(card);
  });
}

function setBoardAgent(key, status, title) {
  const card = document.getElementById('board-' + key);
  if (!card) return;
  activeAgents[key] = { ...(activeAgents[key] || {}), status };
  card.classList.remove('idle', 'working', 'done');
  card.classList.add(status);
  const stateEl = card.querySelector('.board-state');
  if (status === 'working') {
    agentStartTimes[key] = Date.now();
    stateEl.innerHTML = `<span class="board-spinner"></span><span class="state-text">工作中…</span>`;
    // 实时计时
    const timer = setInterval(() => {
      if (!activeAgents[key] || activeAgents[key].status !== 'working') return clearInterval(timer);
      const sec = ((Date.now() - agentStartTimes[key]) / 1000).toFixed(1);
      const t = stateEl.querySelector('.state-text');
      if (t) t.textContent = `工作中 ${sec}s`;
    }, 100);
  } else if (status === 'done') {
    const elapsed = agentStartTimes[key]
      ? ((Date.now() - agentStartTimes[key]) / 1000).toFixed(1) + 's'
      : '—';
    stateEl.innerHTML = `<span>✓</span><span class="state-text">完成 ${elapsed}</span>`;
  }
}

function finishBoard() {
  Object.keys(activeAgents).forEach((k) => {
    if (activeAgents[k].status === 'idle') setBoardAgent(k, 'done');
  });
}

/** 打字机效果：逐字显示内容 */
function typeWriter(el, content, done) {
  const full = renderMarkdown(content);
  let i = 0;
  const speed = 12; // ms/字符
  el.classList.add('typing-content');
  const timer = setInterval(() => {
    i += 3;
    el.innerHTML = full.slice(0, i);
    // 光标闪烁效果
    if (i < full.length) el.insertAdjacentHTML('beforeend', '<span class="caret"></span>');
    scrollToBottom();
    if (i >= full.length) {
      clearInterval(timer);
      el.classList.remove('typing-content');
      el.innerHTML = full;
      if (done) done();
    }
  }, speed);
}

function addPhaseLine(title, pulse) {
  removePulsingPhase();
  const el = document.createElement('div');
  el.className = 'phase-line' + (pulse ? ' pulse' : '');
  el.innerHTML = `<span class="dot"></span><span>${escapeHtml(title)}</span>`;
  currentTimeline?.appendChild(el);
}

function removePulsingPhase() {
  currentTimeline?.querySelectorAll('.phase-line.pulse').forEach((el) => {
    el.classList.remove('pulse');
    const dot = el.querySelector('.dot');
    if (dot) dot.style.background = 'var(--green)';
  });
}

function addPlanCard(evt) {
  const card = document.createElement('div');
  card.className = 'plan-card';
  const tasksHtml = evt.tasks.map((t, i) => {
    const a = agentMeta[t.agent] || { avatar: '🤖', label: t.agent };
    return `<div class="plan-task">
      <span class="plan-task-num">${i + 1}</span>
      <span>${a.avatar}</span>
      <span><b>${escapeHtml(t.title)}</b> → ${escapeHtml(a.label)}</span>
    </div>`;
  }).join('');
  card.innerHTML = `<div class="plan-thought">💭 ${escapeHtml(evt.thought)}</div>${tasksHtml}`;
  currentTimeline?.appendChild(card);
  currentPlanCard = card;
}

function addAgentCard(evt) {
  const a = agentMeta[evt.agent] || { avatar: '🤖', label: evt.agent, color: '#888' };
  const card = document.createElement('div');
  card.className = 'agent-card';
  card.innerHTML = `
    <div class="agent-card-head">
      <div class="agent-card-avatar" style="background:${a.color}22;color:${a.color}">${a.avatar}</div>
      <div class="agent-card-title">${escapeHtml(a.label)} · ${escapeHtml(evt.title || '工作中')}</div>
      <div class="agent-card-status running">进行中</div>
    </div>
    <div class="agent-content"><div class="typing"><span></span><span></span><span></span></div></div>`;
  currentTimeline?.appendChild(card);
  agentCards[evt.agent + '_' + evt.title] = card;
}

function completeAgentCard(evt) {
  const card = agentCards[evt.agent + '_' + evt.title];
  if (!card) return;
  const status = card.querySelector('.agent-card-status');
  status.className = 'agent-card-status done';
  status.textContent = '✓ 完成';
  typeWriter(card.querySelector('.agent-content'), evt.content);
}

function addRoundMessage(evt) {
  const a = agentMeta[evt.agent] || { avatar: '🤖', label: evt.agent, color: '#888' };
  const card = document.createElement('div');
  card.className = 'agent-card';
  card.innerHTML = `
    <div class="agent-card-head">
      <div class="agent-card-avatar" style="background:${a.color}22;color:${a.color}">${a.avatar}</div>
      <div class="agent-card-title">${escapeHtml(a.label)}</div>
      <span class="round-badge">第 ${evt.round} 轮</span>
    </div>
    <div class="agent-content">${renderMarkdown(evt.content)}</div>`;
  currentTimeline?.appendChild(card);
  // 圆桌模式下 agent_start 会产生空卡，移除未完成的
  currentTimeline?.querySelectorAll('.agent-card-status.running').forEach((s) => {
    const c = s.closest('.agent-card');
    if (c && !c.querySelector('.agent-content')?.textContent.trim()) c.remove();
  });
}

function addSummary(content, animate) {
  const card = document.createElement('div');
  card.className = 'summary-card';
  card.innerHTML = `
    <div class="summary-head">✨ 最终结果</div>
    <div class="agent-content md summary-body"></div>`;
  currentTimeline?.appendChild(card);
  const body = card.querySelector('.summary-body');
  if (animate) {
    typeWriter(body, content);
  } else {
    body.innerHTML = renderMarkdown(content);
  }
}

function appendError(container, message) {
  const el = document.createElement('div');
  el.className = 'summary-card';
  el.style.borderColor = '#ef4444';
  el.innerHTML = `<div class="summary-head" style="color:#ef4444">⚠️ 出错了</div><div class="agent-content">${escapeHtml(message)}</div>`;
  (container?.querySelector('.timeline') || currentTimeline || $('#messages')).appendChild(el);
}

// ============ 消息辅助 ============
function appendUserMessage(text) {
  const msg = document.createElement('div');
  msg.className = 'msg msg-user';
  msg.innerHTML = `<div class="bubble">${escapeHtml(text)}</div>`;
  $('#messages').appendChild(msg);
  scrollToBottom();
  return msg;
}

function newChat() {
  $('#messages').innerHTML = `
    <div class="welcome" id="welcome">
      <div class="welcome-orb">🎼</div>
      <h1>你只管发一条消息</h1>
      <p>剩下的交给 AI 团队。分工协作，还是圆桌讨论，由你决定。</p>
      <div class="welcome-examples">
        <div class="example-chip" data-text="帮我设计一个科技感 App 的启动页，给出配色和 SVG 草稿">🎨 设计一个科技感 App 启动页</div>
        <div class="example-chip" data-text="写一个 Python 爬虫脚本，抓取网页标题并保存为 CSV，带详细注释">💻 写一个 Python 爬虫脚本</div>
        <div class="example-chip" data-text="分析一下远程办公的利弊，并给出团队管理建议">🔍 分析远程办公的利弊</div>
      </div>
    </div>`;
  $$('.example-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      $('#input').value = chip.dataset.text;
      autoResize();
      $('#input').focus();
    });
  });
  currentTimeline = null;
  activeAgents = {};
  agentStartTimes = {};
  $('#liveBoard').classList.remove('show');
  $('#liveBoard').innerHTML = '';
}

function scrollToBottom() {
  const m = $('#messages');
  m.scrollTop = m.scrollHeight;
}

// ============ 设置面板 ============
function openSettings() {
  const cfg = config;
  const providers = cfg.providers || {};
  $('#cfgLocalUrl').value = providers.local?.baseUrl || 'http://127.0.0.1:11434/v1';
  $('#cfgLocalModel').value = (cfg.models.coordinator?.id) || 'qwen2.5:3b';
  $('#cfgCloudUrl').value = providers.cloud?.baseUrl || 'https://openrouter.ai/api/v1';
  $('#cfgCloudKey').value = providers.cloud?.apiKey || '';
  $('#cfgRounds').value = String(cfg.rounds || 2);
  $('#cfgDemo').checked = !!cfg.demoMode;

  // 根据 URL 猜预设
  const cloudUrl = $('#cfgCloudUrl').value;
  $('#cfgProviderPreset').value = cloudUrl.includes('deepseek') ? 'deepseek' : cloudUrl.includes('openrouter') ? 'openrouter' : 'custom';

  // 异步检测本机状态
  window.electronAPI.checkOllama().then((r) => {
    const el = $('#ollamaStatusText');
    if (r && r.ok) {
      el.innerHTML = ` <b style="color:#10b981">✅ 已连接，检测到 ${r.models?.length || 0} 个模型</b>`;
      $('#localModelsHint').textContent = r.models?.length ? '已安装：' + r.models.join('、') : '没有模型，请先在 Ollama 里安装（见说明）';
    } else {
      el.innerHTML = ' <b style="color:#ef4444">❌ 未检测到 Ollama，请先启动它</b>';
    }
  }).catch(() => {});

  // 每个专员：模型名 + 来源(local/cloud) 下拉
  const list = $('#modelConfigList');
  list.innerHTML = '';
  Object.entries(cfg.models).forEach(([key, m]) => {
    const row = document.createElement('div');
    row.className = 'model-row';
    row.innerHTML = `
      <div class="m-avatar" style="background:${m.color}22;color:${m.color}">${m.avatar}</div>
      <div class="m-label" title="${escapeHtml(m.role)}">${escapeHtml(m.label)}</div>
      <input type="text" class="model-input" data-key="${key}" value="${escapeHtml(m.id)}" placeholder="模型名" />
      <select class="model-provider" data-key="${key}" title="使用本机还是云端">
        <option value="local" ${m.provider !== 'cloud' ? 'selected' : ''}>本机</option>
        <option value="cloud" ${m.provider === 'cloud' ? 'selected' : ''}>云端</option>
      </select>`;
    list.appendChild(row);
  });

  $('#settingsOverlay').classList.add('show');
}

async function saveSettings() {
  const models = { ...config.models };
  $$('.model-input').forEach((input) => {
    const k = input.dataset.key;
    if (models[k]) {
      models[k].id = input.value.trim();
      const sel = document.querySelector(`.model-provider[data-key="${k}"]`);
      if (sel) models[k].provider = sel.value;
    }
  });
  // 本地模型名同步到所有选 local 的专员
  const localModel = $('#cfgLocalModel').value.trim();
  Object.values(models).forEach((m) => { if (m.provider !== 'cloud' && localModel) m.id = localModel; });

  const next = {
    providers: {
      ...(config.providers || {}),
      local: { ...(config.providers?.local || {}), baseUrl: $('#cfgLocalUrl').value.trim(), type: 'local' },
      cloud: { ...(config.providers?.cloud || {}), baseUrl: $('#cfgCloudUrl').value.trim(), apiKey: $('#cfgCloudKey').value.trim(), type: 'cloud' }
    },
    rounds: parseInt($('#cfgRounds').value, 10),
    demoMode: $('#cfgDemo').checked,
    models
  };
  config = await window.electronAPI.saveConfig(next);
  agentMeta = config.models;
  renderAgentList();
  updateStatus();
  checkLocalAsync();
  $('#settingsOverlay').classList.remove('show');
  toast('✅ 设置已保存');
}

// ============ 历史面板 ============
async function openHistory() {
  const history = await window.electronAPI.getHistory();
  const list = $('#historyList');
  list.innerHTML = '';
  if (!history.length) {
    list.innerHTML = '<div class="history-empty">暂无历史对话</div>';
  } else {
    history.forEach((h) => {
      const item = document.createElement('div');
      item.className = 'history-item';
      const modeLabel = h.mode === 'roundtable' ? '🗣️ 圆桌' : '⚙️ 流水线';
      const time = new Date(h.time).toLocaleString('zh-CN');
      item.innerHTML = `
        <div class="history-item-text">${escapeHtml(h.text)}</div>
        <div class="history-item-meta"><span>${modeLabel}</span><span>${time}</span></div>`;
      item.addEventListener('click', () => {
        $('#historyOverlay').classList.remove('show');
        newChat();
        appendUserMessage(h.text);
        const block = createOrchestrationBlock();
        addSummary(h.summary);
      });
      list.appendChild(item);
    });
  }
  $('#historyOverlay').classList.add('show');
}

async function clearHistory() {
  await window.electronAPI.clearHistory();
  openHistory();
  toast('历史已清空');
}

// ============ 工具函数 ============
function toast(msg) {
  let el = $('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(el._timer);
  el._timer = setTimeout(() => el.classList.remove('show'), 2500);
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
  }[c]));
}

/** 轻量 Markdown 渲染（无第三方依赖） */
function renderMarkdown(text) {
  if (!text) return '';
  let html = escapeHtml(text);
  // 代码块
  html = html.replace(/```(\w*)\n?([\s\S]*?)```/g, (_m, lang, code) => `<pre><code>${code}</code></pre>`);
  // 行内代码
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  // 标题
  html = html.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  html = html.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  html = html.replace(/^# (.+)$/gm, '<h1>$1</h1>');
  // 加粗 / 斜体
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/\*(.+?)\*/g, '<em>$1</em>');
  // 引用
  html = html.replace(/^&gt; (.+)$/gm, '<blockquote>$1</blockquote>');
  // 列表
  html = html.replace(/^\s*[-*] (.+)$/gm, '<li>$1</li>');
  html = html.replace(/^\s*\d+\. (.+)$/gm, '<li>$1</li>');
  html = html.replace(/(<li>[\s\S]*?<\/li>)(?![\s\S]*?<li>)/g, '<ul>$1</ul>');
  // 段落
  html = html.split('\n').map((line) => {
    if (/^<(h\d|pre|ul|ol|blockquote|div)/.test(line.trim())) return line;
    if (line.trim() === '') return '';
    return `<p>${line}</p>`;
  }).join('\n');
  return html;
}

init();
