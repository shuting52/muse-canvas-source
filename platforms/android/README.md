# Muse无限画布 · 安卓版 v0.8.0（原项目独立版 + Muse.ai 登录直连）

**下载 APK**：https://github.com/shuting52/muse-canvas-source/releases/latest/download/muse-canvas.apk

![安卓预览图](docs/preview-android.jpg)

**直接加载打包在 APK 里的原项目独立构建**：WebView 打开 `file:///android_asset/web/index.html`（由 `client/` 独立构建而来），不再套壳打开 `muse.ai/s/libtvshi-wu-xian-hua-bu`，也没有 `PROBE` 自动点击脚本。

- 原项目全部功能：创作台首页（一句话全自动出片）、Skill 中心 218 技能、无限画布、短剧工作室、Agent 全自动、电商大师 / 短剧大师、艺术字助手、工具箱 / 电商工坊、待发布中心、API Key 设置中心（Key 只存本机）。
- 首次打开若缺少打包资源会提示先构建前端产物；正常 CI / 本地构建会把 `client/dist` 同步进 `app/src/main/assets/web/`。
- 三端总览（安卓/Windows/网页）：https://github.com/shuting52/muse-canvas-source/blob/main/platforms/README.md

## 后端 / 流量池地址配置

- 页面首页顶栏「后端」按钮：填写 action 网关或流量池后端地址（如 `https://pool.example.com`，会自动拼成 `https://pool.example.com/actions`），可选填 Bearer Token。
- 配置存在 WebView 本机 `localStorage`（`muse-canvas-api-base` / `muse-canvas-api-token`），留空默认 `./actions`（Muse 空间内直接可用）。
- 可选自定义独立页面地址：`SharedPreferences`（`muse-canvas` / `standalone_url`），或用
  `adb shell am start -n top.muse.canvas/.MainActivity --es standalone_url https://...` 启动一次即可记住。
- 画布操作统一 `POST {base}/actions`，JSON `{ "action": "...", "args": { ... } }`，与 Muse 空间 action 协议一致。

## 本地构建

```bash
# 仓库根目录
bun install
bun run build:standalone:android   # 先构建独立前端到 platforms/android/app/src/main/assets/web

# 再构建 APK
cd platforms/android
gradle assembleDebug
# 产物：app/build/outputs/apk/debug/app-debug.apk
```

GitHub Actions「Build Android APK」已加入前面两步：先 `bun install && bun run build:standalone:android`，再 `gradle assembleDebug`。

## 应用内更新与统一签名（v0.4.0 起沿用）

- 固定 release 签名（v1+v2+v3 全开），所有版本同一证书，可直接覆盖安装，
  不用手动卸载旧版。keystore 只存本地 `signing/`（不进仓库）与 GitHub
  Actions Secrets（`SIGNING_KEYSTORE_BASE64` / `SIGNING_STORE_PASSWORD` /
  `SIGNING_KEY_ALIAS` / `SIGNING_KEY_PASSWORD`），工作流构建时解码使用；
  Secret 缺失时构建直接失败，不会产出 debug 签名包。
- App 启动自动检查
  `https://github.com/shuting52/muse-canvas-source/releases/latest/download/version.json`（旧 `muse-canvas-android` 地址作为兜底），
  发现新版弹窗显示更新内容，应用内下载（进度条）→ 校验大小与 SHA-256 →
  直接调系统安装器替换安装，不跳浏览器。

## 发版流程（每次照做，否则旧版检测不到更新）

1. 改 `app/build.gradle.kts` 的 versionCode（+1）/ versionName。
2. 改 `.github/workflows/build-apk.yml` 顶部 env 的
   RELEASE_TAG / VERSION_CODE / VERSION_NAME，与上一步一致。
3. 写 `release-notes.txt`（就是 App 更新弹窗里显示的更新内容）。
4. 推送到 main，Actions 自动构建、验签（v1/v2/v3 必须全 true）、
   生成 version.json 并发布 Release（APK + version.json 两个附件缺一不可）。

## 版本记录

- **v0.8.0（2026-12-22）**：深色 LibTV 首页（Liquid Glass Tab Bar：首页/作品/技能/我的）；Liquid Glass Segmented；44 个题材；`MuseAuthActivity` 应用内登录 muse.ai 并自动识别（CookieManager + 页面 JS 探测 + 空间 actions 探测），`window.MuseAndroid.museFetch/getMuseAuthStatus/openMuseLogin/logoutMuse` Cookie 桥，登录后直接调用 Muse 空间生成；@Allin1828 Muse Video2 X 精选提示词卡；全新 SVG 图标（自适应矢量 + mipmap PNG）。
- **v0.7.0（2026-12-22）**：手机画布极简改版（仿 LibTV：顶栏只留关闭/项目名/菜单+Agent，左下 `+` 底部面板，右下撤销/重做/`···` 胶囊）；修复预览图路径 `./assets/...`；应用内更新改读 `muse-canvas-source` Releases 并支持 `window.MuseAndroid.checkUpdate()`；统一签名 v1+v2+v3 支持 Gradle 属性/环境变量 keystore。
- **v0.6.0（2026-12-22）**：原项目独立版：WebView 直接加载打包的 `client/` 独立构建，删掉 `muse.ai` 套壳与 `PROBE` 自动进入脚本；新增「后端」设置与可选 `standalone_url`。
- v0.5.5–v0.5.0：旧版套壳 / 原生备用版本（已被 v0.6.0 取代）。
