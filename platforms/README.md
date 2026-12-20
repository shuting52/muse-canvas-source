# Muse画布大王 · 三端入口（与原画布空间一模一样）

安卓、Windows、网页三端统一：**登录你自己的 Muse 账号 → 自动进入原画布空间「Muse画布大王」**。创作台首页、218 Skill、短剧工作室、Agent 全自动、电商大师/短剧大师、电商工坊、艺术字助手、工具箱、待发布中心、API Key 设置中心全部原样，原节点、真生成（用自己账号额度）。不再有本地画布壳子。

## 🤖 安卓端（APK v0.4.0）

- **下载**：[muse-canvas.apk](https://github.com/shuting52/muse-canvas-android/releases/download/v0.4.0/muse-canvas.apk)
- **安装**：点开 APK 安装；未知来源提示时允许本次安装。v0.3.0 及更早版本升 v0.4.0 需先卸载旧版一次（换固定签名，登录状态清掉需重登）；之后不用再卸载。
- **应用内更新（v0.4.0 起）**：启动自动检测新版本，弹窗显示更新内容，应用内下载进度条，满后直接安装替换，不跳浏览器；顶部「检查更新」可手动查。统一固定签名 v1+v2+v3，所有版本同一证书可覆盖安装。
- **使用**：打开 App 登录 Muse（只登录一次，保持登录），自动进入原空间。支持上传参考图/视频/音频、语音输入（麦克风权限）、下载成片到系统下载目录。
- **源码**：[`android/`](android/)；独立仓库 https://github.com/shuting52/muse-canvas-android
- **构建**：主仓库 Actions「Build Android APK」一键构建；本地 JDK 17 + Gradle 8.7 在 `platforms/android/` 执行 `gradle assembleDebug`。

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
| 2026-12-20 | 安卓 | v0.4.0 | 应用内更新（启动检测/更新内容弹窗/下载进度条/直链安装）+ 统一固定签名 v1+v2+v3 可覆盖安装 |
| 2026-12-20 | 安卓 | v0.3.0 | 改为登录 Muse 自动进原空间（真功能真生成），去掉本地壳 |
| 2026-12-20 | Windows | v0.8.1 | 改为登录 Muse 自动进原空间（真功能真生成），去掉卡密门与本地壳 |
| 2026-12-20 | 网页 | — | 网页版即原空间，三端说明统一 |
| 2026-12-18 | Windows | v0.7.2 | 旧版：卡密门 + 本地页签（已停用） |
| 2026-12-17 | 安卓 | v0.1.0 | 旧版：本地画布形态（已停用） |
