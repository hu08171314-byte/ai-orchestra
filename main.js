const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');

// 无 GPU 环境下禁用硬件加速，避免 GPU 进程崩溃
app.disableHardwareAcceleration();
const config = require('./src/engine/config');
const orchestrator = require('./src/engine/orchestrator');
const gateway = require('./src/engine/gateway');

let mainWindow = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    title: 'AI Orchestra · 一个对话框调度多 AI 协作',
    backgroundColor: '#0f1117',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'src', 'renderer', 'index.html'));

  // 外链用系统浏览器打开
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ============ IPC 处理 ============

ipcMain.handle('ai:send', async (_event, { text, mode }) => {
  const emit = (payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('orchestrator:event', payload);
    }
  };
  try {
    const summary = await orchestrator.run(text, mode, emit);
    config.addHistory({
      id: Date.now(),
      text,
      mode,
      summary,
      time: new Date().toISOString()
    });
    return { ok: true, summary };
  } catch (e) {
    emit({ type: 'error', message: e.message || '未知错误' });
    return { ok: false, error: e.message || '未知错误' };
  }
});

ipcMain.handle('config:get', () => config.load());
ipcMain.handle('config:save', (_e, next) => config.save(next));
ipcMain.handle('history:get', () => config.load().history || []);
ipcMain.handle('history:clear', () => config.clearHistory());
ipcMain.handle('shell:openExternal', (_e, url) => shell.openExternal(url));
ipcMain.handle('app:version', () => app.getVersion());

// 本地 Ollama 健康检查 + 模型列表
ipcMain.handle('ollama:check', () => gateway.checkLocal());
ipcMain.handle('models:list', (_e, providerKey) => gateway.listModels(providerKey).catch((err) => ({ error: err.message })));
