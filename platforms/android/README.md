# Muse无限画布 · 安卓版 v0.5.3（原生创作台 + 登录直开原画布）

**下载 APK**：https://github.com/shuting52/muse-canvas-android/releases/download/v0.5.3/muse-canvas.apk

![安卓预览图](docs/preview-android.jpg)

**双路并存，打开直接进原生创作台**：创作台首页、Skill 中心
（218 个内置技能）、无限画布节点、Agent 全自动，全部跑在 App
本地；画布本地保存，多画布管理。
另有醒目入口「**登录 Muse 打开原画布**」（创作台 + 我的）：
App 内打开 muse.ai 登录，登录成功后遮罩盖住聊天页、自动直达
原画布空间「Muse无限画布」（先试深链，不行自动点底部四宫格
空间入口再点空间名，找不到停下提示手动，绝不乱点），不停聊天
页；与原空间一模一样，原节点、原媒体、Muse 额度真生成，
登录一次保持登录。两条路都在，不用二选一。

- 创作台：一句话/语音下单、精选 Skill、我的画布
- Skill 中心：218 个技能搜索/分类/详情/一键运行
- 无限画布：文本/图片/视频/音频/剧本节点，拖动、双指缩放、
  连线、参考图、一键整理自动编组锁定防误触（点节点打开详情、详情可解锁组）、节点内直接生成、视频/音频播放
- Agent 全自动：一句话规划 → 建节点连线 → 逐个真生成
- 生成通道（二选一或都填）：
  - 各大厂商 API Key：OpenAI / Claude / Gemini / DeepSeek /
    通义千问 / 豆包 / 智谱 GLM / Kimi / 即梦·可灵（中转地址）/
    自定义 OpenAI 兼容。Key 只存本机，文本/图片/视频/语音
    按厂商接口真生成；测试连接在「我的」里。
  - 卡密：登录查余额（api.chengshuting.eu.cc）；没填厂商 Key
    时生成走卡密后端，接口待接入会如实提示、不扣分、不假生成。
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
  直接调系统安装器替换安装，不跳浏览器。「我的」里也有「检查更新」。

## 发版流程（每次照做，否则旧版检测不到更新）

1. 改 `app/build.gradle.kts` 的 versionCode（+1）/ versionName。
2. 改 `.github/workflows/build-apk.yml` 顶部 env 的
   RELEASE_TAG / VERSION_CODE / VERSION_NAME，与上一步一致。
3. 写 `release-notes.txt`（就是 App 更新弹窗里显示的更新内容）。
4. 推送到 main，Actions 自动构建、验签（v1/v2/v3 必须全 true）、
   生成 version.json 并发布 Release（APK + version.json 两个附件缺一不可）。
