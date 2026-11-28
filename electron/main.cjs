/**
 * Electron 主进程 —— 桌面版外壳（P8 打包）
 * 用自定义 app:// 协议加载 dist，避免 file:// 下 ES Module 的 CORS 限制。
 */
const { app, BrowserWindow, protocol, net, Menu, screen, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const DIST = path.join(__dirname, '..', 'dist');

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#050507',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // preload 需要读取 os.userInfo()（meta 破墙用真实系统用户名）
      backgroundThrottling: false,
      autoplayPolicy: 'user-gesture-required',
    },
  });

  Menu.setApplicationMenu(null);

  // 自动化冒烟：不显示、不抢焦点（开发时不能干扰用户的主屏和鼠标）
  const headless = Boolean(process.env.ECHO_SMOKE);
  win.loadURL('app://bundle/index.html');
  win.once('ready-to-show', () => {
    if (headless) return;
    // 就在用户启动它的那块屏幕（主屏）上打开，并正常获取焦点
    win.show();
    win.focus();
  });

  win.webContents.on('before-input-event', (event, input) => {
    if (input.key === 'F11' && input.type === 'keyDown') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    }
  });

  // 只在验收脚本里输出日志
  if (process.env.ECHO_VERBOSE) {
    win.webContents.on('console-message', (_e, level, message) => {
      console.log(`[renderer:${level}] ${message}`);
    });
    win.webContents.on('did-fail-load', (_e, code, desc, url) => {
      console.log(`[fail-load] ${code} ${desc} ${url}`);
    });
  }
}

/** 玩家自己的地图目录：%APPDATA%/<app>/maps，首次启动从内置的示例拷一份 */
function userMapsDir() {
  return path.join(app.getPath('userData'), 'maps');
}

function seedUserMaps() {
  const dir = userMapsDir();
  try {
    fs.mkdirSync(dir, { recursive: true });
    const bundled = path.join(DIST, 'maps');
    if (!fs.existsSync(bundled)) return;
    for (const f of fs.readdirSync(bundled)) {
      const dst = path.join(dir, f);
      // 只补缺失的文件，不覆盖玩家改过的内容
      if (!fs.existsSync(dst)) fs.copyFileSync(path.join(bundled, f), dst);
    }
  } catch (e) {
    console.log('[maps] seed failed', e.message);
  }
}

app.whenReady().then(() => {
  seedUserMaps();
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
    // maps/ 与 audio/ 优先读玩家目录：放进去就生效，不用重打包
    if (rel.startsWith('maps/') || rel.startsWith('audio/')) {
      const userFile = path.join(app.getPath('userData'), rel);
      if (fs.existsSync(userFile)) return net.fetch(pathToFileURL(userFile).toString());
    }
    return net.fetch(pathToFileURL(path.join(DIST, rel)).toString());
  });
  createWindow();

  // 编辑器里的"导出 JSON"走系统保存对话框；外部链接交给浏览器
  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(({ url: target }) => {
      // 相对地址（编辑器的 ./?map=local）要按打开它的页面解析成 app:// 再判断
      let abs = target;
      try {
        abs = new URL(target, contents.getURL()).toString();
      } catch {
        /* 保持原样 */
      }
      if (abs.startsWith('app://')) {
        return { action: 'allow', overrideBrowserWindowOptions: { width: 1480, height: 920, autoHideMenuBar: true } };
      }
      shell.openExternal(abs);
      return { action: 'deny' };
    });
  });

  if (process.env.ECHO_SMOKE) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const img = await win.webContents.capturePage();
          const outDir = app.isPackaged ? app.getPath('temp') : path.join(__dirname, '..', '_verify');
          const outFile = path.join(outDir, 'echo-terminus-smoke.png');
          require('fs').writeFileSync(outFile, img.toPNG());
          const osUser = await win.webContents.executeJavaScript('window.__ECHO_OS_USER ?? "MISSING"');
          console.log('[smoke] captured ' + outFile + ' | osUser=' + osUser);
        } catch (e) {
          console.log('[smoke] capture failed', e.message);
        }
        app.quit();
      }, 3500);
    });
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
