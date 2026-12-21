# Muse无限画布 · 安卓版 v0.5.5（全屏直进原空间，无壳子）

**下载 APK**：https://github.com/shuting52/muse-canvas-android/releases/download/v0.5.5/muse-canvas.apk

![安卓预览图](docs/preview-android.jpg)

**打开即全屏原画布空间**：无顶部按钮、无底部 Tab、无原生备用，就是原空间界面。直达空间深链，登录一次保持登录；深链没直达自动改走主页空间入口，超时露出页面并出现「重试进画布」。

- 原空间全部功能：创作台、Skill 中心、短剧工作室、艺术字助手、工具箱、Agent 全自动、一键整理自动编组锁定、点节点看详情——与空间画布一模一样，原节点原媒体、Muse 额度真生成
- 安装：点开 APK，未知来源提示时允许本次安装。v0.4.0 及以后
  统一签名，可直接覆盖安装，不用卸载旧版。
- 三端总览（安卓/Windows/网页）：https://github.com/shuting52/muse-canvas-source/blob/main/platforms/README.md

## 应用内更新与统一签名（v0.4.0 起）

- 固定 release 签名（v1+v2+v3 全开），所有版本同一证书，可直接覆盖安装，
  不用手动卸载旧版。keystore 只存本地 `signing/`（不进仓库）与 GitHub
  Actions Secrets（`SIGNING_KEYSTORE_BASE64` / `SIGNING_STORE_PASSWORD` /
  `SIGNING_KEY_ALIAS` / `SIGNING_KEY_PASSWORD`），工作流构建时解码使用；
  Secret 缺失时构建直接失败，不会产出 debug 签名包。
- App 启动自动检查
  `https://github.com/shuting52/muse-canvas-android/releases/latest/download/version.json`，
  发现新版弹窗显示更新内容，应用内下载（进度条）→ 校验大小与 SHA-256 →
  直接调系统安装器替换安装，不跳浏览器。

## 发版流程（每次照做，否则旧版检测不到更新）

1. 改 `app/build.gradle.kts` 的 versionCode（+1）/ versionName。
2. 改 `.github/workflows/build-apk.yml` 顶部 env 的
   RELEASE_TAG / VERSION_CODE / VERSION_NAME，与上一步一致。
3. 写 `release-notes.txt`（就是 App 更新弹窗里显示的更新内容）。
4. 推送到 main，Actions 自动构建、验签（v1/v2/v3 必须全 true）、
   生成 version.json 并发布 Release（APK + version.json 两个附件缺一不可）。
