const config = require('./config');
const gateway = require('./gateway');
const demo = require('./demo');

/** 压缩消息，避免上下文过长 */
function compact(messages, maxChars = 12000) {
  let total = messages.reduce((s, m) => s + m.content.length, 0);
  if (total <= maxChars) return messages;
  return messages.map((m, i) => (i === messages.length - 1 ? m : { ...m, content: m.content.slice(0, 3000) }));
}

/** 解析总管输出的 JSON 任务计划 */
function parsePlan(raw) {
  try {
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const obj = JSON.parse(jsonMatch[0]);
      if (Array.isArray(obj.tasks) && obj.tasks.length) {
        return {
          thought: obj.thought || '已将任务拆解并分派给最合适的专员。',
          tasks: obj.tasks.slice(0, 4).map((t) => ({
            agent: t.agent || 'researcher',
            title: t.title || '子任务',
            instruction: t.instruction || t.title || '处理该任务'
          }))
        };
      }
    }
  } catch (_) {}
  return null;
}

/** 调用总管生成任务拆解计划 */
async function makePlan(text, emit) {
  const cfg = config.load();
  const coordinator = cfg.models.coordinator;
  emit({ type: 'phase', phase: 'planning', title: '🎯 总管正在分析你的需求…' });

  const agentList = Object.entries(cfg.models)
    .filter(([k]) => k !== 'coordinator')
    .map(([k, v]) => `- ${k}: ${v.label}（${v.role}）`)
    .join('\n');

  const prompt = `你是一个多AI协作系统的"总管"。用户发来一条消息，请你分析并把任务拆解成 2-4 个子任务，分派给最合适的专员。

可用专员：
${agentList}

用户输入：
"""
${text}
"""

请严格只输出如下 JSON（不要输出其它文字）：
{
  "thought": "一句话说明你的拆解思路",
  "tasks": [
    { "agent": "专员key", "title": "任务简短标题", "instruction": "给该专员的具体执行指令" }
  ]
}`;

  const res = await gateway.callModel({
    modelId: coordinator.id,
    providerKey: coordinator.provider || 'local',
    fallbacks: coordinator.fallbacks || [],
    emit,
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.3,
    maxTokens: 1200
  });

  const plan = parsePlan(res.content);
  if (!plan) {
    // 兜底计划
    return {
      thought: '已调动多位专员从不同角度协作处理。',
      tasks: [
        { agent: 'researcher', title: '信息分析', instruction: text },
        { agent: 'code', title: '结构化处理', instruction: text },
        { agent: 'design', title: '呈现优化', instruction: text }
      ]
    };
  }
  return plan;
}

/** 调用单个专员执行子任务 */
async function runAgent(agentKey, instruction, context, cfg, emit) {
  const agent = cfg.models[agentKey] || cfg.models.researcher;
  const messages = [
    {
      role: 'system',
      content: `你是团队协作中的一位专员：${agent.label}，职责是「${agent.role}」。请专业、简洁地完成任务，直接给出有价值的产出，不要复述任务本身。`
    },
    { role: 'user', content: `任务：${instruction}\n\n背景：${context}` }
  ];
  const res = await gateway.callModel({
    modelId: agent.id,
    providerKey: agent.provider || 'local',
    fallbacks: agent.fallbacks || [],
    emit,
    messages: compact(messages),
    maxTokens: 2048
  });
  return res.content;
}

/** 总管汇总各方产出 */
async function summarize(text, results, emit) {
  const cfg = config.load();
  emit({ type: 'phase', phase: 'summarizing', title: '🎯 总管正在汇总各方成果…' });

  const outputs = results
    .map((r) => `【${cfg.models[r.agent]?.label || r.agent}】${r.title}:\n${r.content}`)
    .join('\n\n---\n\n');

  const coordinator = cfg.models.coordinator;
  const res = await gateway.callModel({
    modelId: coordinator.id,
    providerKey: coordinator.provider || 'local',
    fallbacks: coordinator.fallbacks || [],
    emit,
    messages: [
      { role: 'system', content: '你是多AI协作系统的总管。综合各专员产出，给用户一份结构清晰、重点突出的最终答复。用中文，使用 Markdown。' },
      { role: 'user', content: `用户需求：${text}\n\n各专员产出：\n\n${outputs}\n\n请汇总成最终答复：` }
    ],
    maxTokens: 2500
  });
  return res.content;
}

/** 分工流水线模式 */
async function pipeline(text, emit) {
  const cfg = config.load();
  const plan = await makePlan(text, emit);
  emit({ type: 'plan', thought: plan.thought, tasks: plan.tasks });

  const results = [];
  // 并发执行各专员任务
  await Promise.all(
    plan.tasks.map(async (task) => {
      emit({ type: 'agent_start', agent: task.agent, title: task.title });
      try {
        const content = await runAgent(task.agent, task.instruction, text, cfg, emit);
        results.push({ ...task, content });
        emit({ type: 'agent_done', agent: task.agent, title: task.title, content });
      } catch (e) {
        const err = `⚠️ 该专员调用失败：${e.message}`;
        results.push({ ...task, content: err });
        emit({ type: 'agent_done', agent: task.agent, title: task.title, content: err });
      }
    })
  );

  // 保持计划顺序
  results.sort((a, b) => plan.tasks.findIndex((t) => t.title === a.title) - plan.tasks.findIndex((t) => t.title === b.title));

  const summary = await summarize(text, results, emit);
  emit({ type: 'summary', content: summary });
  return summary;
}

/** 圆桌讨论模式 */
async function roundtable(text, emit) {
  const cfg = config.load();
  const keys = (cfg.roundtableAgents || []).filter((k) => cfg.models[k]);
  const participants = keys.length ? keys : ['design', 'code', 'upload', 'researcher'];
  const rounds = Math.max(1, Math.min(3, cfg.rounds || 2));

  const history = [];
  emit({ type: 'phase', phase: 'roundtable_start', title: '🗣️ 圆桌讨论开始，AI 们正在入场…', participants });

  for (let r = 1; r <= rounds; r++) {
    if (r > 1) emit({ type: 'phase', phase: 'round2', title: `🔄 第 ${r} 轮 · AI 之间互相讨论…` });

    const roundResults = await Promise.all(
      participants.map(async (key) => {
        const agent = cfg.models[key];
        emit({ type: 'agent_start', agent: key, title: `第 ${r} 轮 · ${agent.label}` });
        const others = history
          .filter((h) => h.agent !== key)
          .slice(-4)
          .map((h) => `【${cfg.models[h.agent]?.label || h.agent}】${h.content}`)
          .join('\n');

        const system = `你是圆桌讨论的参与者：${agent.label}（${agent.role}）。`;
        const user = r === 1
          ? `讨论主题：${text}\n\n请从你的专业角度发表观点，简洁有力。`
          : `讨论主题：${text}\n\n其他参与者的观点：\n${others}\n\n请参考并回应他们的观点（表示赞同、补充或提出不同看法），推进讨论。`;

        try {
          const res = await gateway.callModel({
            modelId: agent.id,
            providerKey: agent.provider || 'local',
            fallbacks: agent.fallbacks || [],
            emit,
            messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
            maxTokens: 1200
          });
          const content = res.content;
          history.push({ agent: key, round: r, content });
          emit({ type: 'round_msg', round: r, agent: key, content });
          return { agent: key, content };
        } catch (e) {
          const content = `⚠️ 发言失败：${e.message}`;
          history.push({ agent: key, round: r, content });
          emit({ type: 'round_msg', round: r, agent: key, content });
          return { agent: key, content };
        }
      })
    );
  }

  emit({ type: 'phase', phase: 'summarizing', title: '🎯 主持人正在总结共识…' });
  const transcript = history.map((h) => `【${cfg.models[h.agent]?.label || h.agent}·第${h.round}轮】${h.content}`).join('\n\n');
  const coord = cfg.models.coordinator;
  const res = await gateway.callModel({
    modelId: coord.id,
    providerKey: coord.provider || 'local',
    fallbacks: coord.fallbacks || [],
    emit,
    messages: [
      { role: 'system', content: '你是圆桌讨论的主持人。综合各 AI 的多轮发言，提炼共识、分歧与最终结论。用中文，Markdown 格式，结构清晰。' },
      { role: 'user', content: `讨论主题：${text}\n\n完整发言记录：\n\n${transcript}\n\n请总结：` }
    ],
    maxTokens: 2500
  });
  emit({ type: 'summary', content: res.content });
  return res.content;
}

/** 主入口 */
async function run(text, mode, emit) {
  const cfg = config.load();
  // 只有显式开启演示模式才用模拟数据；否则走真实模型（默认本地 Ollama，无需密钥）
  if (cfg.demoMode) {
    return mode === 'roundtable' ? demo.demoRoundtable(text, emit) : demo.demoPipeline(text, emit);
  }
  return mode === 'roundtable' ? roundtable(text, emit) : pipeline(text, emit);
}

module.exports = { run };
