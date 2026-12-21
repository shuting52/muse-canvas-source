const { app, BrowserWindow, Menu, dialog, shell } = require("electron");
const fs = require("fs");
const path = require("path");

let win = null;
let settingsWin = null;

function resolveWebEntry() {
  const candidates = [
    // Bundled by `bun run build:standalone:windows` (copied into platforms/windows/web)
    path.join(__dirname, "..", "web", "index.html"),
    // Local checkout: root `bun run build:standalone` writes client/dist
    path.join(__dirname, "..", "..", "..", "client", "dist", "index.html"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function openSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 620,
    height: 480,
    parent: win || undefined,
    modal: Boolean(win),
    resizable: false,
    title: "后端设置 · Muse无限画布",
    backgroundColor: "#05070d",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: "persist:muse-canvas",
    },
  });
  settingsWin.loadFile(path.join(__dirname, "settings.html"));
  settingsWin.on("closed", () => {
    settingsWin = null;
  });
}

function createWindow() {
  const entry = resolveWebEntry();
  win = new BrowserWindow({
    width: 1500,
    height: 950,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: "#05070d",
    title: "Muse无限画布",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      // The bundled page is loaded from app files (file://) and talks to a
      // user-configured action gateway / traffic-pool backend, so cross-origin
      // fetch must not be blocked by the file:// origin's opaque CORS policy.
      webSecurity: false,
      partition: "persist:muse-canvas",
    },
  });
  win.maximize();

  if (!entry) {
    dialog.showErrorBox(
      "还没有构建前端页面",
      "找不到 client/dist/index.html。\n\n请先在本仓库根目录运行：\n  bun install\n  bun run build:standalone:windows\n然后再启动 Windows 端。",
    );
    app.quit();
    return;
  }
  win.loadFile(entry);

  // 外链一律走系统浏览器，窗口内不打开任意远程页面。
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url === win.webContents.getURL()) return;
    if (/^https?:\/\//i.test(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  const menu = Menu.buildFromTemplate([
    {
      label: "画布",
      submenu: [
        {
          label: "重新加载",
          accelerator: "CmdOrCtrl+R",
          click: () => win && !win.isDestroyed() && win.webContents.reload(),
        },
        {
          label: "回到主页",
          accelerator: "CmdOrCtrl+Shift+H",
          click: () =>
            win &&
            !win.isDestroyed() &&
            win.webContents.executeJavaScript(
              "localStorage.removeItem('muse-canvas-reopen-target'); sessionStorage.removeItem('muse-canvas-current'); window.location.reload()",
            ),
        },
        { type: "separator" },
        {
          label: "后端 / 流量池地址…",
          accelerator: "CmdOrCtrl+,",
          click: openSettingsWindow,
        },
        { type: "separator" },
        {
          label: "开发者工具",
          accelerator: "F12",
          click: () => win && !win.isDestroyed() && win.webContents.toggleDevTools(),
        },
        { type: "separator" },
        { label: "退出", role: "quit" },
      ],
    },
    {
      label: "说明",
      submenu: [
        {
          label: "使用说明",
          click: () =>
            dialog.showMessageBox(win, {
              type: "info",
              title: "Muse无限画布 Windows 版",
              message: "直接运行原项目 client/ 的完整独立版",
              detail:
                "· 创作台、Skill 中心、无限画布、短剧工作室、Agent 全自动、待发布、API Key 设置全部内置，不再套壳打开 muse.ai，也不再自动模拟点击。\n" +
                "· 菜单「画布 → 后端 / 流量池地址…」里配置后端网关或流量池地址（默认 ./actions 用于 Muse 空间；独立版填你的后端地址，如 https://pool.example.com → POST https://pool.example.com/actions）。\n" +
                "· 数据（画布、设置、API Key）只保存在本机。",
            }),
        },
        {
          label: "打开后端设置",
          click: openSettingsWindow,
        },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

app.whenReady().then(() => {
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
