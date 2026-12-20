# Muse画布大王 · 三端入口

安卓端已改**原生 App**（打开直接进画布，不靠空间）；Windows/网页仍是登录 Muse 自动进入原画布空间。

## 🤖 安卓原生版（APK v0.5.0）

- **下载**：[muse-canvas.apk](https://github.com/shuting52/muse-canvas-android/releases/download/v0.5.0/muse-canvas.apk)
- **打开直接用**：不用登录 Muse 账号、不用进空间。创作台首页、Skill 中心（218 个内置技能）、无限画布节点（文本/图片/视频/音频/剧本，拖动/缩放/连线/参考图）、Agent 全自动建节点生成，全部在 App 本地，画布本地保存。
- **生成通道**：各大厂商 API Key（OpenAI/Claude/Gemini/DeepSeek/通义/豆包/智谱/Kimi/即梦·可灵中转/自定义，Key 只存本机）+ 卡密登录查余额；没填 Key 时走卡密后端，接口待接入如实提示不扣分。
- **安装**：点开 APK 安装；未知来源提示时允许本次安装。v0.4.0 起统一固定签名 v1+v2+v3，可直接覆盖安装不用卸载。
- **应用内更新**：启动自动检测，弹窗显示更新内容，应用内下载进度条，满后直接安装替换，不跳浏览器；「我的」里可手动检查。
- **源码**：[`android/`](android/)；独立仓库 https://github.com/shuting52/muse-canvas-android

## 🪟 Windows 端（exe v0.8.1）

- **下载**：[MuseCanvasWindows.exe（便携版）](https://github.com/shuting52/muse-canvas-windows/releases/download/v0.8.1/MuseCanvasWindows.exe)
- **使用**：双击运行免安装，登录 Muse（只登录一次，保持登录），自动进入原空间。未签名，SmartScreen 点「更多信息 → 仍要运行」。
- **源码**：[`windows/`](windows/)；独立仓库 https://github.com/shuting52/muse-canvas-windows
- **构建**：主仓库 Actions「Build Windows exe」一键构建；本地在 `platforms/windows/` 执行 `npm install && npm run dist`。

## 🌐 网页版

- 登录 [Muse](https://muse.ai) → 打开空间「Muse画布大王」，这就是原空间本身，手机与电脑同一套专业布局。
- 本仓库根目录（`client/` + `server/`）是它的完整源码；说明见 [`web/README.md`](web/README.md)。

## 自动进入说明

三端自动进入只点空间入口与空间名「Muse画布大王」，找不到就停下提示手动打开，绝不乱点；安卓/Windows 顶部都有「自动进画布」重试按钮。登录态保存在本机，下次打开直接进画布。

## 版本记录

| 日期 | 端 | 版本 | 内容 |
|---|---|---|---|
| 2026-12-20 | 安卓 | v0.5.0 | 原生版：打开直接进画布不靠空间；创作台/Skill中心218/画布节点/Agent，生成走厂商APIKey+卡密后端 |
| 2026-12-20 | 安卓 | v0.4.0 | 应用内更新（启动检测/更新内容弹窗/下载进度条/直链安装）+ 统一固定签名 v1+v2+v3 可覆盖安装 |
| 2026-12-20 | 安卓 | v0.3.0 | 改为登录 Muse 自动进原空间（真功能真生成），去掉本地壳 |
| 2026-12-20 | Windows | v0.8.1 | 改为登录 Muse 自动进原空间（真功能真生成），去掉卡密门与本地壳 |
| 2026-12-20 | 网页 | — | 网页版即原空间，三端说明统一 |
| 2026-12-18 | Windows | v0.7.2 | 旧版：卡密门 + 本地页签（已停用） |
| 2026-12-17 | 安卓 | v0.1.0 | 旧版：本地画布形态（已停用） |
