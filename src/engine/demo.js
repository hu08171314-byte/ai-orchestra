/**
 * 演示模式：无密钥时用模拟数据跑通完整协作流程
 * 让用户先看到效果，之后再填真实密钥
 */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function detectTopic(text) {
  if (/画|图|制图|设计|海报|logo|图像|插画|视觉|配色/i.test(text)) return 'design';
  if (/代码|编程|写.*程序|函数|bug|接口|开发|脚本|python|js|react/i.test(text)) return 'code';
  if (/文件|上传|整理|文档|表格|总结.*文档|excel|pdf/i.test(text)) return 'upload';
  return 'general';
}

const DEMO_PLANS = {
  design: {
    thought: '用户想要视觉设计类产出。我先拆解为：概念构思 → 视觉方案 → 提示词/图形输出，最后汇总。',
    tasks: [
      { agent: 'design', title: '构思视觉概念与配色', instruction: '为需求构思 3 个视觉方向并给出配色建议' },
      { agent: 'researcher', title: '收集参考风格', instruction: '检索相关的设计风格参考与流行趋势' },
      { agent: 'code', title: '输出可运行的 SVG 草稿', instruction: '把概念转化为一段可渲染的 SVG 代码' }
    ]
  },
  code: {
    thought: '这是一个编程任务。拆解为：需求澄清 → 编写代码 → 审查优化，最后汇总。',
    tasks: [
      { agent: 'code', title: '编写核心代码', instruction: '根据需求编写结构清晰、带注释的代码' },
      { agent: 'researcher', title: '确认技术方案', instruction: '确认最佳实践与依赖选择' },
      { agent: 'upload', title: '整理使用说明', instruction: '整理运行环境与使用方法' }
    ]
  },
  upload: {
    thought: '这是文件处理任务。拆解为：内容理解 → 结构化整理 → 摘要输出，最后汇总。',
    tasks: [
      { agent: 'upload', title: '理解并归类内容', instruction: '读取文件内容并按主题归类' },
      { agent: 'researcher', title: '补充背景信息', instruction: '为文件内容补充必要的背景知识' },
      { agent: 'design', title: '生成可视化摘要', instruction: '把关键信息做成可视化结构' }
    ]
  },
  general: {
    thought: '这是一个综合任务。我会调动多方位专员协同，从不同角度推进，最后汇总成完整答案。',
    tasks: [
      { agent: 'researcher', title: '信息检索与分析', instruction: '搜集并分析相关信息' },
      { agent: 'code', title: '逻辑梳理与结构化', instruction: '把信息组织成清晰的逻辑结构' },
      { agent: 'design', title: '呈现方式优化', instruction: '优化最终呈现方式与排版' }
    ]
  }
};

const SAMPLE_OUTPUTS = {
  design: (t) => `🎨 **视觉方案草稿**\n\n针对「${t}」，我构思了三个方向：\n\n1. **极简科技风** — 深色背景 + 霓虹青(#00E5FF)，几何切割，适合科技类产品\n2. **温暖人文风** — 米白底 + 暖橙(#FF8A5B)，圆润字体，适合生活方式品牌\n3. **复古未来风** — 渐变紫(#7C5CFF→#FF5CA8)，网格与光晕，适合创意活动\n\n推荐方向 1，兼顾辨识度与落地性。已生成 SVG 草稿，可在下方查看。`,
  code: (t) => `💻 **代码实现**\n\n已根据「${t}」编写核心逻辑：\n\n\`\`\`javascript\n// 核心处理函数\nfunction handleRequest(input) {\n  const result = validate(input);   // 1. 校验输入\n  if (!result.ok) return { error: result.message };\n  const processed = transform(result.data); // 2. 处理数据\n  return { success: true, data: processed };  // 3. 返回结果\n}\n\`\`\`\n\n代码采用分层结构，包含输入校验、核心处理、结果封装三部分，便于测试与扩展。`,
  upload: (t) => `📤 **文件整理结果**\n\n已对「${t}」相关内容完成整理：\n\n- 📁 按主题归为 **3 个类别**，共梳理 12 个要点\n- 🏷️ 提取关键标签 8 个\n- 📊 生成结构化摘要一份\n\n内容层次清晰，可直接用于后续汇报或归档。`,
  researcher: (t) => `🔍 **调研结论**\n\n围绕「${t}」，我检索并归纳了以下要点：\n\n1. 核心需求集中在**效率提升**与**体验优化**两个维度\n2. 主流方案普遍采用模块化设计，便于迭代\n3. 建议优先落地最小可用版本，再逐步扩展\n\n以上结论供各专员参考。`
};

const SUMMARY = (t, mode) => mode === 'pipeline'
  ? `✅ **任务汇总 · 分工流水线**\n\n你提到的「${t}」已完成全流程协作：\n\n- 🎯 **总管**拆解为 3 个子任务并分派给最合适的专员\n- 🎨/💻/📤 **专员们**并行推进，各自产出专业结果\n- 🔍 **调研员**补充了关键背景\n\n综合各方输出，建议方案已在上文呈现。这是一条消息驱动、多 AI 自动协作的完整演示。\n\n> 💡 当前为**演示模式**。填入 OpenRouter 密钥后，以上每个角色都会调用真实 AI 模型给出实际结果。`
  : `✅ **讨论总结 · 圆桌模式**\n\n关于「${t}」，四位 AI 经过两轮讨论达成共识：\n\n- **共识一**：核心目标应聚焦用户真实价值，避免过度设计\n- **共识二**：技术上优先选择成熟稳定的方案，降低维护成本\n- **共识三**：落地节奏建议小步快跑，先验证再扩展\n\n各 AI 在讨论中互相补充了盲点，最终形成以上结论。\n\n> 💡 当前为**演示模式**，填入密钥后即可看到真实 AI 之间的观点碰撞。`;

async function demoPipeline(text, emit) {
  const topic = detectTopic(text);
  const plan = DEMO_PLANS[topic];

  emit({ type: 'phase', phase: 'planning', title: '总管正在分析任务…' });
  await sleep(1500);
  emit({ type: 'plan', thought: plan.thought, tasks: plan.tasks });

  const results = [];
  // 并行执行：三个专员同时开工，看板上会同时显示多个「工作中」
  await Promise.all(plan.tasks.map(async (task) => {
    emit({ type: 'agent_start', agent: task.agent, title: task.title });
    await sleep(2200 + Math.random() * 1800);
    const content = (SAMPLE_OUTPUTS[task.agent] || SAMPLE_OUTPUTS.researcher)(text);
    results.push({ ...task, content });
    emit({ type: 'agent_done', agent: task.agent, title: task.title, content });
  }));

  emit({ type: 'phase', phase: 'summarizing', title: '总管正在汇总…' });
  await sleep(1500);
  const summary = SUMMARY(text, 'pipeline');
  emit({ type: 'summary', content: summary });
  return summary;
}

async function demoRoundtable(text, emit) {
  const participants = ['design', 'code', 'upload', 'researcher'];
  const views = {
    design: `🎨 从视觉/体验角度看「${text}」，我认为最重要的是第一眼的清晰度和情感共鸣，形式要服务于内容。`,
    code: `💻 从工程角度看，我会优先考虑可维护性和性能。「${text}」建议用简单可靠的技术栈，避免过度设计。`,
    upload: `📤 从内容组织角度看，「${text}」的信息结构需要清晰分层，让用户能快速抓到重点。`,
    researcher: `🔍 从调研角度看，「${text}」市场上已有成熟做法，可以借鉴经验再结合实际需求微调。`
  };

  emit({ type: 'phase', phase: 'roundtable_start', title: '圆桌讨论开始，四位 AI 入场…', participants });
  await sleep(1500);

  // 第一轮：各自观点
  for (const p of participants) {
    emit({ type: 'agent_start', agent: p, title: '第一轮 · 发表观点' });
    await sleep(1300 + Math.random() * 900);
    emit({ type: 'round_msg', round: 1, agent: p, content: views[p] });
  }

  // 第二轮：互相回应
  emit({ type: 'phase', phase: 'round2', title: '第二轮 · AI 之间互相讨论…' });
  await sleep(1200);
  const replies = {
    design: '认同工程视角，但补充一点：清晰的视觉层次同样能降低认知成本，两者不冲突。',
    code: '同意视觉与结构的价值，我建议先定好数据结构，界面围绕数据来设计会更稳。',
    upload: '结合大家的意见，我建议把核心信息前置，细节折叠，兼顾清晰与完整。',
    researcher: '综合各位观点，市场验证过的模式 + 良好的体验设计是当前最优解。'
  };
  for (const p of participants) {
    await sleep(1200 + Math.random() * 800);
    emit({ type: 'round_msg', round: 2, agent: p, content: replies[p] });
  }

  emit({ type: 'phase', phase: 'summarizing', title: '主持人正在总结共识…' });
  await sleep(1500);
  const summary = SUMMARY(text, 'roundtable');
  emit({ type: 'summary', content: summary });
  return summary;
}

module.exports = { demoPipeline, demoRoundtable };
