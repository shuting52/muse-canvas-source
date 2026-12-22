# Muse无限画布 Windows 版 v0.10.4（原项目独立版）

**下载**：https://github.com/shuting52/muse-canvas-windows/releases/latest/download/MuseCanvasWindows.exe

![Windows预览图](docs/preview-windows.jpg)

**直接运行原项目 `client/` 的完整独立界面**：不再套壳打开 `muse.ai/s/libtvshi-wu-xian-hua-bu`，也没有 `PROBE` 自动点击脚本。Electron 直接加载 `client/` 的独立构建（`platforms/windows/web/index.html`，本地开发时也可回退读 `client/dist/index.html`）。

## 功能（与原项目一致）

- 创作台首页（一句话全自动出片）、精选技能卡、Skill 中心 218 个技能、短剧工作室、Agent 全自动、电商大师 / 短剧大师、艺术字助手、工具箱 / 电商工坊、待发布中心、API Key 设置中心（各大厂商自有 Key，只存本机）全部内置。
- 无限画布：文本 / 图片 / 视频 / 音频 / 剧本 / 视频合成 / 生成配置 / 序列节点，连线、分组、一键整理、A/B 对比、待回填等与网页版/安卓版同一套代码。

## 后端 / 流量池地址配置

- 菜单「画布 → 后端 / 流量池地址…」（`Ctrl+,`）打开设置窗口：填你的 action 网关或流量池后端地址（如 `https://pool.example.com`，会自动拼成 `https://pool.example.com/actions`），可选填 Bearer Token。
- 配置存在本机 `localStorage`（`muse-canvas-api-base` / `muse-canvas-api-token`），下一次请求立即生效；留空默认 `./actions`（在 Muse 空间里直接可用）。
- 画布操作统一 `POST {base}/actions`，JSON 请求体 `{ "action": "...", "args": { ... } }`，返回对应 action 的结果，与 Muse 空间 action 协议一致。

## 本地开发 / 构建

1. 仓库根目录安装依赖并构建独立前端：
   ```bash
   bun install
   bun run build:standalone:windows   # 输出到 platforms/windows/web
   ```
2. 在 `platforms/windows/`：
   ```bash
   npm install
   npm start        # 本地运行（需先完成上一步）
   npm run dist     # 打包便携 exe
   ```
3. 也可以只在根目录 `bun run build:standalone` 构建到 `client/dist`，桌面端会自动回退读取它。
4. GitHub Actions「Build Windows exe」已改为先构建独立前端再打包便携 exe。

三端总览：https://github.com/shuting52/muse-canvas-source/blob/main/platforms/README.md

## 版本记录

- **v0.10.4（2026-12-22）**：同步安卓 v0.10.4：深度修复视频直连生成——等待视频期间 WS 断线改为退避自动重连并继续轮询 /chat/history；下载前自动重连重试（视频/音频超时 180s）；媒体提取支持 sandbox://workspace/、/media/...、外部 https CDN 直链、{ video_url } / { url+mime_type } 对象与 data:video/...；大媒体（>512KB 或所有视频/音频）存入 IndexedDB 并仅存 idb-media:// 小引用（QuotaExceeded 逐级瘦身兜底）；失败卡片显示真实错误；视频提示词明确要求 MP4；版本号 0.10.4。

- **v0.10.3（2026-12-22）**：同步安卓 v0.10.3：修复 App 切后台/被杀后生成节点永远卡在「生成中」——过期/孤儿节点自动回收（脚本/图片/音频 4 分钟、视频/合成 9 分钟硬超时；重开 App 后无活任务的孤儿 15 秒后回收、清空 jobId/开始时间并释放并发；全自动下孤儿最多自动重试 1 次，第二次失败并停止自动重跑）；停止生成找不到旧 jobId 也立即清除生成中；全自动状态胶囊诚实显示「X/Y · N 失败」+「重试失败项」；删除设置页副标题与首页底部说明两行文字；版本号 0.10.3。

- **v0.10.2（2026-12-22）**：同步安卓 v0.10.2：创意加载文案「正在创作 / 正在编剧」；直连模式全自动下游生成（蓝图脚本 → 资产/分镜图 → 视频 → 配音 → 合成，最多 2 并发，run+节点只触发一次，停止/失败不重启，账号池自动切号，顶部全自动状态胶囊可暂停/开启）；连线美化（细线 + 按功能配色 + 纯 CSS 动态流光）；版本号 0.10.2。

- **v0.10.1（2026-12-22）**：同步安卓 v0.10.1：「我的」改为「设置」+ 齿轮图标；设置页「直连模式」与「Muse 账号池」默认折叠收纳（含「全部刷新」移入展开区域、后台额度刷新保持非阻塞）；删除过长的直连模式说明文案；版本号 0.10.1。

- **v0.10.0（2026-12-22）**：同步安卓 v0.10.0：换新头像启动图标 / 首页 Logo / favicon / Windows 图标；修复 Muse 额度读取（两段式懒加载设置模块发现 `fetchSubscriptionAction`、完整 HTTP 诊断、临时失败重试、登录跳转判失效）；账号卡片按钮收紧成一行；版本号 0.10.0。

- **v0.9.9（2026-12-22）**：同步安卓 v0.9.9 紧急修复：额度查询/登录探测改为全异步非阻塞（`fetchWithCookieAsync` 风格回调桥 + 超时兜底，后台自动发现限 8 个 chunk / 12 秒，手动刷新限 24 个 chunk / 30 秒并显示进度；自动刷新延迟 1.2 秒），修复首页 Logo 下方杂散蓝色小竖条（打字机光标未打字时不显示）；版本号 0.9.9。

- **v0.9.8（2026-12-22）**：同步安卓 v0.9.8：Muse 账号池实时额度显示（fetchSubscriptionAction，每号独立 Cookie 读取、进度条/重置时间/加购包、诚实降级不伪造 0%）、自动读取账号真实名字/邮箱（保留手动昵称，默认备注自动更新）、内置 Muse Logo 与紧凑扁平账号卡片；Windows 主进程新增 fetchWithCookie 原生桥；版本号 0.9.8。

- **v0.9.7（2026-12-22）**：同步安卓 v0.9.7：修复直连异步视频/图片「生成失败」误判（识别受理回复并等待文件返回，超时诚实报错）；左上角 × 返回首页即时切换；彻底移除 LiquidGlass 液态玻璃主题（清爽扁平底部 Tab 栏 / 分段控件 / 菜单 / 白卡片，零 backdrop-filter）；版本号 0.9.7。

- **v0.9.6（2026-12-22）**：同步安卓 v0.9.6：删除冗余「本空间画布（自动识别）」卡片；底部 Tab 栏背景透明化（原生 AGSL 底栏 8%→2%→5% 通透玻璃，DOM 回退底栏同步透明）；新增多账号 Muse 账号池 + 视频额度不足自动切换下一个号（账号池管理、登录新账号/粘贴 Cookie 新增、自动重试与失效提示）；版本号 0.9.6。

- **v0.9.5（2026-12-22）**：同步安卓 v0.9.5：安卓端新增原生 AGSL 真液态玻璃底栏（Backdrop 折射+色散，真实采样底下的页面像素），首页浅蓝玻璃卡片新增纯 CSS 彩虹高光细边；Windows/网页端保留原 CSS 液态玻璃底栏；版本号 0.9.5。
- **v0.9.4（2026-12-22）**：同步安卓 v0.9.4：修复剧本填回死循环与重复弹「已填回节点」、解锁图片/视频直连生成与超时诚实失败、移除空间地址/Slug 设置界面、Liquid Glass 拖拽/回弹/共享高亮交互升级；版本号 0.9.4。
- **v0.9.3（2026-12-22）**：同步安卓 v0.9.3：直连模式全自动搭画布（解析 muse-canvas 蓝图真实建节点连线）、修复假完成、接收 Noise WS 异步生成媒体并回填节点；版本号 0.9.3。
- **v0.9.2（2026-12-22）**：同步安卓 v0.9.2 紧急修复（修复 v0.9.1 启动闪退）；版本号 0.9.2。
- **v0.9.1（2026-12-22）**：首页改为通透浅蓝渐变与高对比白玻璃卡片，移除滚动卡片/菜单 backdrop-filter 与重阴影，安卓端修复 WebView 滚动卡顿。
- **v0.9.0（2026-12-22）**：重构为原项目独立架构：直接加载 `client/` 独立构建，删除 `muse.ai` webview 套壳与 `PROBE` 模拟点击；清理旧版 `shell.html` / `index.html` / `app.js`；新增「后端 / 流量池地址」设置窗口。
- v0.8.5–v0.8.2：旧版套壳进原空间（已被 v0.9.0 取代）。
