# Muse画布大王 · 三端入口

一个画布，三个入口：安卓 APK、Windows exe、网页版。下载链接与使用方法如下，源码都在本仓库 `platforms/` 下，可自行构建。

## 🤖 安卓端（APK）

- **下载**：[muse-canvas.apk（v0.1.0）](https://github.com/shuting52/muse-canvas-android/releases/download/v0.1.0/muse-canvas.apk)
- **安装**：下载后点开安装；系统提示未知来源时允许本次安装即可。
- **功能**：原生无限画布形态版——文本/图片/视频/音频/脚本/合成节点、连线、拖动画布、本地保存。
- **如实说明**：安卓端生成尚未接入（不假生成）；真生成请用 Windows 端登录 Muse 私有画布，或网页版空间。
- **源码**：[`android/`](android/)（Kotlin 原生，包名 `top.muse.canvas`）；独立仓库 [https://github.com/shuting52/muse-canvas-android](https://github.com/shuting52/muse-canvas-android)
- **构建**：本仓库 Actions → 「Build Android APK」→ Run workflow，产物 `muse-canvas-apk`；本地需 JDK 17 + Gradle 8.7，在 `platforms/android/` 执行 `gradle assembleDebug`。

## 🪟 Windows 端（exe）

- **下载**：[MuseCanvasWindows.exe（v0.7.2，便携版）](https://github.com/shuting52/muse-canvas-windows/releases/download/v0.7.2/MuseCanvasWindows.exe)
- **使用**：双击运行免安装。未签名，SmartScreen 提示时点「更多信息 → 仍要运行」。
- **流程**：① 首屏卡密登录门，输入卡密验证（显示档位与积分）；② 过卡密后登录自己的 Muse 账号，自动进入私有画布「Muse画布大王」，全部功能真生成；③ 第二页签为本地画布（多画布、节点连线、资产库、Agent、待发布、一键整理、本地保存），生成走卡密后端，接口待接入时不扣分、不假生成。
- **源码**：[`windows/`](windows/)（Electron）；独立仓库 [https://github.com/shuting52/muse-canvas-windows](https://github.com/shuting52/muse-canvas-windows)
- **构建**：本仓库 Actions → 「Build Windows exe」→ Run workflow，产物 `MuseCanvasWindows`；本地在 `platforms/windows/` 执行 `npm install && npm run dist`。

## 🌐 网页版

- **私有画布（真生成）**：登录 [Muse](https://muse.ai)，打开自己的空间「Muse画布大王」——创作台首页、218 Skill、短剧工作室、Agent 全自动、电商工坊、艺术字助手、API Key 设置中心都在这里。本仓库根目录（`client/` + `server/`）就是它的完整源码。
- **公开体验版**：[打开公开版](https://muse.ai/s/libtvshi-wu-xian-hua-bu-gong-kai-ban-lxr75xhxnxfxexuvxb/bHWreMPeRSXSTwNwsJ2nELylxtP0QmYHtSMCip_Jb5M)——本地形态体验界面与节点操作，生成待接入（卡密+积分路线，接入前不扣分、不假生成）。
- **说明与自部署**：见 [`web/README.md`](web/README.md)。

## 版本记录

| 日期 | 端 | 版本 | 内容 |
|---|---|---|---|
| 2026-12-20 | 三端 | — | 主仓库新增 `platforms/` 三端入口：安卓/Windows 源码并入、Actions 一键构建、README 下载链接齐全；仓库改为公开 |
| 2026-12-18 | Windows | v0.7.2 | 卡密门 + 登录 Muse 自动进私有画布 + 本地画布页签 |
| 2026-12-17 | 安卓 | v0.1.0 | 原生画布形态版首发 |
