# Muse画布大王 · 安卓端 v0.4.0

**下载 APK**：https://github.com/shuting52/muse-canvas-android/releases/download/v0.4.0/muse-canvas.apk

**与原画布空间一模一样**：打开 App → 登录你自己的 Muse 账号（只登录一次，保持登录）→ 自动进入空间「Muse画布大王」。创作台首页、218 Skill、短剧工作室、Agent 全自动、电商工坊、艺术字助手全部原样，原节点、真生成（用自己账号额度）。

- 不再是本地画布壳子；旧版 v0.1.0 本地形态已停用。
- 支持上传参考图/视频/音频（文件选择）、语音输入（麦克风权限）、下载成片到系统下载目录、返回键后退。
- 登录后全屏遮罩盖住聊天页，自动点底部四宫格空间入口→找「Muse画布大王」→进入画布才揭开遮罩；找不到停下提示手动打开，遮罩上有「手动操作」可关。
- 安装：点开 APK，未知来源提示时允许本次安装。
- 三端总览（安卓/Windows/网页）：../README.md
- 正式版构建在独立仓库 https://github.com/shuting52/muse-canvas-android（Actions 用 Secrets 里的固定签名构建发 Release）；本目录 `gradle assembleDebug` 只出调试包，签名与正式版不同、不能覆盖正式版。

## 应用内更新与统一签名（v0.4.0 起）

- 固定 release 签名（v1+v2+v3 全开），所有版本同一证书，可直接覆盖安装，
  不用手动卸载旧版。keystore 只存本地 `signing/`（不进仓库）与 GitHub
  Actions Secrets（`SIGNING_KEYSTORE_BASE64` / `SIGNING_STORE_PASSWORD` /
  `SIGNING_KEY_ALIAS` / `SIGNING_KEY_PASSWORD`），工作流构建时解码使用；
  Secret 缺失时构建直接失败，不会产出 debug 签名包。
- v0.1.0–v0.3.0 是每次构建新生成的 debug 签名（各版证书不一致），
  升 v0.4.0 需先卸载旧版再装、重新登录一次；之后走应用内更新直接替换。
- App 启动自动检查
  `https://github.com/shuting52/muse-canvas-android/releases/latest/download/version.json`，
  发现新版弹窗显示更新内容，应用内下载（进度条）→ 校验大小与 SHA-256 →
  直接调系统安装器替换安装，不跳浏览器。顶部也有「检查更新」按钮。

## 发版流程（每次照做，否则旧版检测不到更新）

1. 改 `app/build.gradle.kts` 的 versionCode（+1）/ versionName。
2. 改 `.github/workflows/build-apk.yml` 顶部 env 的
   RELEASE_TAG / VERSION_CODE / VERSION_NAME，与上一步一致。
3. 写 `release-notes.txt`（就是 App 更新弹窗里显示的更新内容）。
4. 推送到 main，Actions 自动构建、验签（v1/v2/v3 必须全 true）、
   生成 version.json 并发布 Release（APK + version.json 两个附件缺一不可）。
