# Muse画布大王 · Windows 端 v0.7.2

**下载（便携版 exe，免安装）**：https://github.com/shuting52/muse-canvas-windows/releases/download/v0.7.2/MuseCanvasWindows.exe

**流程：先过卡密，再登录自己的 Muse 账号，即可使用画布私有版所有内容。**

1. 启动首屏是全屏卡密登录门：输入卡密验证（https://api.chengshuting.eu.cc，本机持久机器码），成功显示档位与积分；未过卡密不能进主界面。
2. 过卡密后默认打开「原画布（真生成）」页签：登录你自己的 Muse 账号（只登录一次，保持登录），自动进入空间「Muse画布大王」，私有版全部功能、原节点、真生成。
3. 本地画布保留为第二页签：主页多画布、节点连线、参考视频/资产库/a键Agent/待确认/待发布/一键整理、本地保存；生成走卡密后端扣分（生成接口待接入时不扣分、不假生成）。
4. 顶部显示卡密档位与积分，可刷新积分；「退出卡密」回登录门。

便携版 exe，未签名，SmartScreen 点「更多信息 → 仍要运行」。

- **独立仓库**：https://github.com/shuting52/muse-canvas-windows
- **三端总览**（安卓/Windows/网页）：见上级 [`../README.md`](../README.md)
- **构建**：本目录 `npm install && npm run dist`（electron-builder portable x64）；或用主仓库 Actions「Build Windows exe」一键构建。
