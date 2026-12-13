const https = require('https');
const http = require('http');
const config = require('./config');

/**
 * 统一 AI 网关
 * - 支持任意 OpenAI 兼容端点（本机 Ollama / OpenRouter / DeepSeek 等）
 * - 失败自动切换备用模型（借鉴 GitHub cligpt-revived）
 */

function hintForStatus(status, message = '') {
  switch (status) {
    case 401: return '密钥被拒绝，检查 API Key';
    case 402: return '密钥有效但余额不足';
    case 404: return '模型不存在或端点错误';
    case 429: return '请求过快或额度用尽';
    case 500: case 502: case 503: case 504: return '服务暂时不可用';
    default: return '';
  }
}

/** 判断失败是否与"这个模型"有关（可换模型解决） */
function looksModelScoped(message) {
  const text = String(message || '');
  if (!/model|模型/i.test(text)) return false;
  return /not found|does not exist|no such|unknown|unsupported|invalid|不存在|不支持|无权/i.test(text);
}

/** 单次请求某个端点 */
function requestOnce({ baseUrl, apiKey, modelId, messages, temperature, maxTokens, timeout }) {
  const cfg = config.load();
  const normalized = String(baseUrl).replace(/\/+$/, '');
  const url = new URL(`${normalized}/chat/completions`);
  const isHttps = url.protocol === 'https:';
  const client = isHttps ? https : http;

  const body = JSON.stringify({
    model: modelId,
    messages,
    temperature: temperature ?? cfg.temperature,
    max_tokens: maxTokens || 2048,
    stream: false
  });

  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
    'HTTP-Referer': 'https://github.com/',
    'X-Title': 'AI Orchestra'
  };
  // 本地 Ollama 不需要密钥；有密钥才加 Authorization
  if (apiKey && apiKey !== 'none') headers['Authorization'] = `Bearer ${apiKey}`;

  return new Promise((resolve, reject) => {
    const req = client.request(
      { hostname: url.hostname, port: url.port || (isHttps ? 443 : 80), path: url.pathname, method: 'POST', headers, timeout },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            try {
              const json = JSON.parse(data);
              const content = json.choices?.[0]?.message?.content || json.choices?.[0]?.text || '';
              resolve({ ok: true, content, usage: json.usage, model: json.model || modelId });
            } catch (e) {
              reject(Object.assign(new Error('响应解析失败'), { status: res.statusCode, switchable: true }));
            }
          } else {
            let detail = data;
            try {
              const j = JSON.parse(data);
              detail = j.error?.message || j.message || data;
            } catch (_) {}
            const err = new Error(`HTTP ${res.statusCode}: ${String(detail).slice(0, 200)}`);
            err.status = res.statusCode;
            err.hint = hintForStatus(res.statusCode, detail);
            // 可切换：429/5xx/404模型问题；不可切换：401/402（密钥问题，换了也没用）
            err.switchable = res.status === 429 || res.status >= 500 ||
              (res.status === 404 && looksModelScoped(detail)) || res.status === 408;
            reject(err);
          }
        });
      }
    );
    req.on('timeout', () => req.destroy(Object.assign(new Error('请求超时'), { status: 408, switchable: true })));
    req.on('error', (e) => reject(Object.assign(new Error(`连接失败: ${e.message}`), { status: 0, switchable: true })));
    req.write(body);
    req.end();
  });
}

/**
 * 调用模型，失败时沿备用链自动切换。
 * @param {object} opts { modelId, providerKey, messages, temperature, maxTokens, timeout, emit, fallbacks }
 */
async function callModel(opts) {
  const cfg = config.load();
  const { modelId, providerKey, messages, temperature, maxTokens, timeout = 180000, emit } = opts;

  // 构建尝试链：[主(provider+model), ...fallbacks]
  const chain = [];
  const primaryKey = providerKey || 'local';
  const primaryProvider = cfg.providers[primaryKey] || cfg.providers.local;
  chain.push({ providerKey: primaryKey, provider: primaryProvider, modelId });

  for (const fb of (opts.fallbacks || [])) {
    const p = cfg.providers[fb];
    if (!p) continue;
    // 云端 fallback 没有密钥就跳过；本地总可用
    if (p.type === 'cloud' && !p.apiKey) continue;
    if (fb === primaryKey) continue;
    chain.push({
      providerKey: fb,
      provider: p,
      modelId: opts.fallbackModel || p.defaultModel || pickDefaultModel(fb)
    });
  }

  let lastErr = null;
  for (let i = 0; i < chain.length; i++) {
    const step = chain[i];
    if (emit && i > 0) {
      emit({ type: 'fallback', from: chain[i - 1].modelId, to: step.modelId, provider: step.providerKey, reason: lastErr?.message });
    }
    try {
      const result = await requestOnce({
        baseUrl: step.provider.baseUrl,
        apiKey: step.provider.apiKey,
        modelId: step.modelId,
        messages, temperature, maxTokens, timeout
      });
      result.provider = step.providerKey;
      result.usedFallback = i > 0;
      return result;
    } catch (e) {
      lastErr = e;
      if (e.switchable === false) break; // 密钥/余额问题，换也没用
    }
  }
  throw new Error(`${lastErr?.message || '所有模型都不可用'}${lastErr?.hint ? ' · ' + lastErr.hint : ''}`);
}

function pickDefaultModel(providerKey) {
  if (providerKey === 'cloud') return 'openai/gpt-4o-mini';
  return 'qwen2.5:3b';
}

/** 列出某个 provider 的可用模型 */
async function listModels(providerKey) {
  const cfg = config.load();
  const p = cfg.providers[providerKey] || cfg.providers.local;
  const normalized = String(p.baseUrl).replace(/\/+$/, '');
  const url = new URL(`${normalized}/models`);
  const client = url.protocol === 'https:' ? https : http;
  const headers = { 'HTTP-Referer': 'https://github.com/' };
  if (p.apiKey && p.apiKey !== 'none') headers['Authorization'] = `Bearer ${p.apiKey}`;

  return new Promise((resolve, reject) => {
    const req = client.request(
      { hostname: url.hostname, port: url.port || (url.protocol === 'https:' ? 443 : 80), path: url.pathname, method: 'GET', headers, timeout: 10000 },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            const j = JSON.parse(data);
            const rows = Array.isArray(j.data) ? j.data : Array.isArray(j) ? j : [];
            resolve(rows.map((r) => (typeof r === 'string' ? r : r.id)).filter(Boolean).sort());
          } catch (e) { reject(new Error('模型列表解析失败')); }
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    req.end();
  });
}

/** 健康检查：本地 Ollama 是否在跑、有哪些模型 */
async function checkLocal() {
  const cfg = config.load();
  const p = cfg.providers.local;
  const url = new URL(String(p.baseUrl).replace(/\/+$/, '') + '/models');
  return new Promise((resolve) => {
    const req = http.request(
      { hostname: url.hostname, port: url.port || 80, path: url.pathname, method: 'GET', timeout: 3000 },
      (res) => {
        let d = '';
        res.on('data', (c) => (d += c));
        res.on('end', () => {
          try {
            const j = JSON.parse(d);
            // /v1/models 返回 data[].id；兼容 /api/tags 的 models[].name
            const ids = Array.isArray(j.data) ? j.data.map((m) => m.id) :
              Array.isArray(j.models) ? j.models.map((m) => m.name || m.model) : [];
            resolve({ ok: true, models: ids.filter(Boolean) });
          }
          catch (e) { resolve({ ok: res.statusCode < 500, models: [] }); }
        });
      }
    );
    req.on('error', () => resolve({ ok: false, models: [] }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, models: [] }); });
    req.end();
  });
}

module.exports = { callModel, listModels, checkLocal };
