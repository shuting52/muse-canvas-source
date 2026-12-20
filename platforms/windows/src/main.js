const { app, BrowserWindow, Menu, shell } = require('electron');
const path = require('path');
let win;
function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 950, minWidth: 980, minHeight: 620,
    backgroundColor: '#0b0e14', title: 'Muse画布大王',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, webviewTag: true, partition: 'persist:muse-canvas' }
  });
  win.maximize();
  win.loadFile(path.join(__dirname, 'shell.html'));
  // 登录弹窗等在同登录态子窗口打开；其它外链走系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(muse\.ai|.*\.meta\.ai|accounts\.google\.com|.*\.facebook\.com)/.test(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { width: 1100, height: 800, title: 'Muse画布大王', webPreferences: { partition: 'persist:muse-canvas', contextIsolation: true, nodeIntegration: false } } };
    }
    shell.openExternal(url); return { action: 'deny' };
  });
  const menu = Menu.buildFromTemplate([
    { label: '画布', submenu: [
      { label: '打开原画布（真生成）', click: () => win.webContents.executeJavaScript("document.getElementById('btnReal').click()") },
      { label: '本地画布', click: () => win.webContents.executeJavaScript("document.getElementById('btnLocal').click()") },
      { type: 'separator' },
      { label: '刷新', accelerator: 'CmdOrCtrl+R', click: () => win.webContents.executeJavaScript("document.getElementById('wv').reload()") },
      { label: '后退', accelerator: 'Alt+Left', click: () => win.webContents.executeJavaScript("var w=document.getElementById('wv');if(w.canGoBack())w.goBack()") },
      { label: '前进', accelerator: 'Alt+Right', click: () => win.webContents.executeJavaScript("var w=document.getElementById('wv');if(w.canGoForward())w.goForward()") },
      { type: 'separator' },
      { label: '退出', role: 'quit' }
    ]},
    { label: '说明', submenu: [
      { label: '怎么打开原画布', click: () => win.webContents.executeJavaScript("alert('1. 在本窗口登录你的 Muse 账号（只登录一次，保持登录）\\n2. 在左侧栏或 Library 里打开空间「Muse画布大王」\\n3. 那就是你的原画布：原节点、原媒体、真生成\\n\\n本地版只是离线示例，不能生成。')") }
    ]}
  ]);
  Menu.setApplicationMenu(menu);
}
app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
