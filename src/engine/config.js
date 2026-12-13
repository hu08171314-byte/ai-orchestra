const fs = require('fs');
const path = require('path');
const { app } = require('electron');

/**
 * Provider = 一个模型服务端点。
 * 默认 providerLocal 走本机 Ollama（无需密钥）；providerCloud 走任意 OpenAI 兼容 API。
 * 借鉴 GitHub cligpt-revived 的设计：一个端点失败可自动切换到备用模型。
 */
const DEFAULT_PROVIDERS = {
  local: {
    label: '本机 Ollama（免费·无需密钥）',
    baseUrl: 'http://127.0.0.1:11434/v1',
    apiKey: '',
    type: 'local'
  },
  cloud: {
    label: '云端 API（OpenRouter / DeepSeek 等）',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiKey: '',
    type: 'cloud'
  }
};

// 默认全部走本地模型。每个角色可指定 provider + model，以及失败时的备用链。
const DEFAULT_MODELS = {
  coordinator: {
    id: 'qwen2.5:3b', provider: 'local', fallbacks: ['cloud'],
    label: '总管 · 本地 Qwen', role: '任务拆解与最终汇总', avatar: '🎯', color: '#7c5cff'
  },
  design: {
    id: 'qwen2.5:3b', provider: 'local', fallbacks: ['cloud'],
    label: '制图 · 本地 Qwen', role: '视觉方案 / 图像提示词 / SVG', avatar: '🎨', color: '#10a37f'
  },
  code: {
    id: 'qwen2.5:3b', provider: 'local', fallbacks: ['cloud'],
    label: '代码 · 本地 Qwen', role: '编写与审查代码', avatar: '💻', color: '#d97757'
  },
  upload: {
    id: 'qwen2.5:3b', provider: 'local', fallbacks: ['cloud'],
    label: '文件 · 本地 Qwen', role: '文件处理与内容整理', avatar: '📤', color: '#4285f4'
  },
  researcher: {
    id: 'qwen2.5:3b', provider: 'local', fallbacks: ['cloud'],
    label: '调研 · 本地 Qwen', role: '信息检索与快速问答', avatar: '🔍', color: '#f59e0b'
  }
};

const DEFAULT_CONFIG = {
  providers: DEFAULT_PROVIDERS,
  models: DEFAULT_MODELS,
  pipelineAgents: ['design', 'code', 'upload', 'researcher'],
  roundtableAgents: ['design', 'code', 'upload', 'researcher'],
  rounds: 2,
  temperature: 0.7,
  demoMode: false,
  // 兼容旧字段：从旧配置迁移时会用到
  apiKey: '',
  baseUrl: '',
  history: []
};

let configPath = null;
let cached = null;

function getConfigPath() {
  if (configPath) return configPath;
  const userData = app ? app.getPath('userData') : path.join(__dirname, '..', '..', 'data');
  if (!fs.existsSync(userData)) fs.mkdirSync(userData, { recursive: true });
  configPath = path.join(userData, 'config.json');
  return configPath;
}

function load() {
  if (cached) return cached;
  const p = getConfigPath();
  if (fs.existsSync(p)) {
    try {
      const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      const merged = { ...DEFAULT_CONFIG, ...raw };
      // 深合并 providers
      merged.providers = { ...DEFAULT_PROVIDERS };
      for (const k of Object.keys(raw.providers || {})) {
        merged.providers[k] = { ...(DEFAULT_PROVIDERS[k] || {}), ...raw.providers[k] };
      }
      // 深合并 models（旧配置里没有 provider 字段时补默认）
      merged.models = { ...DEFAULT_MODELS };
      for (const k of Object.keys(raw.models || {})) {
        merged.models[k] = { ...(DEFAULT_MODELS[k] || {}), ...raw.models[k] };
      }
      // 迁移旧版：旧配置只有 apiKey/baseUrl，没有 providers
      if (raw.apiKey && !raw.providers) {
        merged.providers.cloud.apiKey = raw.apiKey;
        merged.providers.cloud.baseUrl = raw.baseUrl || 'https://openrouter.ai/api/v1';
      }
      // 迁移：旧配置的模型 ID 是云端格式（含 /）且没指定 provider → 默认改走本地模型
      // 这样旧用户升级后不会因云端模型名在本地不存在而报错
      for (const k of Object.keys(merged.models)) {
        const m = merged.models[k];
        const oldRaw = (raw.models || {})[k] || {};
        if (!oldRaw.provider && String(m.id).includes('/')) {
          m.id = 'qwen2.5:3b';
          m.provider = 'local';
          m.label = m.label.replace(/·\s*(Claude|ChatGPT-4o|豆包\/Gemini|GPT-4o-mini)/, '· 本地 Qwen');
        }
      }
      cached = merged;
      return cached;
    } catch (e) {
      console.error('配置读取失败，使用默认配置', e.message);
    }
  }
  cached = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  return cached;
}

function save(next) {
  const merged = { ...load(), ...next };
  cached = merged;
  const p = getConfigPath();
  fs.writeFileSync(p, JSON.stringify(merged, null, 2), 'utf8');
  return merged;
}

function addHistory(entry) {
  const cfg = load();
  cfg.history = cfg.history || [];
  cfg.history.unshift(entry);
  cfg.history = cfg.history.slice(0, 30);
  save({ history: cfg.history });
}

function clearHistory() {
  save({ history: [] });
}

module.exports = {
  load, save, addHistory, clearHistory,
  DEFAULT_MODELS, DEFAULT_PROVIDERS
};
