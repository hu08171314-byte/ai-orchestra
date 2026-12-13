const { contextBridge, ipcRenderer } = require('electron');

// 安全桥接：只暴露必要的 API 给渲染进程
contextBridge.exposeInMainWorld('electronAPI', {
  // 发送消息给编排引擎
  sendMessage: (text, mode) => ipcRenderer.invoke('ai:send', { text, mode }),

  // 监听编排过程的实时事件
  onEvent: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('orchestrator:event', handler);
    return () => ipcRenderer.removeListener('orchestrator:event', handler);
  },

  // 配置相关
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (config) => ipcRenderer.invoke('config:save', config),

  // 获取历史会话
  getHistory: () => ipcRenderer.invoke('history:get'),
  clearHistory: () => ipcRenderer.invoke('history:clear'),

  // 打开外部链接
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),

  // 应用版本
  getVersion: () => ipcRenderer.invoke('app:version'),

  // 本地 Ollama 健康检查 / 模型列表
  checkOllama: () => ipcRenderer.invoke('ollama:check'),
  listModels: (providerKey) => ipcRenderer.invoke('models:list', providerKey)
});
