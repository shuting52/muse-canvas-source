# Muse画布大王（私有画布原代码）

## 预览

![主页 · 多画布](docs/preview/home.jpg)

![画布 · 三视图资产与连线](docs/preview/canvas.jpg)

![待发布中心](docs/preview/publish-center.jpg)

LibTV 式无限画布 AI 创作工作台的完整原代码：前端 React 客户端 + 服务端 actions + Drizzle 数据模型与迁移 + 构建配置。这是私有版画布（Muse 空间 slug：`libtvshi-wu-xian-hua-bu`）的源码快照，推送于 2026-12-18。

> 本仓库只包含代码，不包含任何用户数据：没有数据库（`app.db`）、没有生成的图片/视频/音频媒体（blobs）、没有账号信息、没有密钥/token/密码。

## 功能清单

- **项目主页 / 多画布**：画布卡片（缩略图、节点数、更新时间）、新建真正空白的画布、重命名、删除（带确认）、画布间数据与生成/Agent 会话隔离，画布内可返回主页。
- **无限画布节点**：文本、图片、视频、音频、剧本、视频合成、生成配置共七种节点；拖拽、缩放、连线，连接线加粗带箭头与流动方向，可开关；选中节点上下游高亮（上游琥珀 / 下游青色），找上游/找下游定位，点线显示「A → B」。
- **画布内直接生成**：节点上点生成即入队，后台 Agent 真生成并回填节点（图/视频/音频/文本），带停止生成、队列位置、失败原因；无复制提示词流程。
- **Agent 创作面板**：技能菜单（含自定义技能）、`@` 引用节点、「加入对话」、任务中途插话排队、全自动 / 自动 / 确认三种模式；全自动默认开启，一句话下单后自动规划、建节点、连线、批量生成、失败重试、合成成片并生成封面，额度受阻时暂停并可继续。
- **语音输入**：Agent 输入框与底部生成器均支持中文语音转文字（浏览器实时识别，识别结果可编辑；无 Web Speech 时走录音上传后台转写）。
- **短剧工作室**：1–100 集、资产三视图锁脸卡、秒级分镜表；强制流水线「三视图锁脸 → 逐镜分镜图（真引用三视图+场景图）→ 镜头视频（分镜图作首帧+三视图锁脸）→ 配音 → 时间线合成」，缺分镜图会被拦住并可一键补齐。
- **待确认清单**：点「待确认」弹窗列出全部未确认素材（缩略图/类型/版本），可定位、单条或批量确认/弃用。
- **待发布中心**：成片一键加入待发布（带封面）、勾选平台、Agent 按平台写标题/正文/话题/活动标签、逐平台自动发布并回填结果链接与失败原因、防重复发布、排期。首批真实路径：抖音、快手、小红书、微信视频号、微博；其余平台在库中标记为待接入。
- **额度可视化**：顶部额度徽标带绿/黄/红状态灯，打开画布与每次生成后自动重新检测；统计近 7 天/24 小时视频生成成功、失败与撞墙记录及每日柱状图（口径为画布真实记录，Muse 不公开确切余额，不编造剩余条数）。
- **一键整理画布**：按剧本 → 资产区 → 分集 → 配音 → 时间线工位分区排齐，只动位置，可撤销恢复。
- **节点库**：左侧节点列表，元素计数、类型筛选、名称/提示词搜索、缩略图网格与状态点、点击定位、批量加入对话。
- **Liquid Glass 主题**：深蓝黑画布 + 毛玻璃浮层，手机与桌面同一套专业画布布局。

## 技术栈

- 前端：React 19 + TypeScript + Tailwind CSS v4 + TanStack Query，入口 `client/src/main.tsx`，画布主体 `client/src/App.tsx`，Agent 面板 `client/src/agentPanel.tsx`，主页 `client/src/homePage.tsx`，待发布 `client/src/publishCenter.tsx`，短剧工作室 `client/src/studioPanel.tsx`，语音输入 `client/src/voiceInput.tsx`。
- 服务端：Muse TypeScript 空间 actions，入口 `server/src/actions.ts`（全部 typed actions：画布存取、生成队列、Agent 会话/运行、语音转写、待发布等），数据模型 `server/src/schema.ts`（Drizzle ORM + SQLite）。
- 数据库迁移：`drizzle/0001`–`0009`（画布状态、生成队列、Agent 面板、全自动/语音转写、多画布项目等）。
- 运行时：Bun 1.3（`packageManager` 见 `package.json`），空间元数据 `space.json`。

## 目录结构

```
client/
  index.html          页面入口
  build.mjs           前端构建脚本
  tsconfig.json
  src/                React 源码（App / Agent 面板 / 主页 / 待发布 / 短剧 / 语音 / 主题）
server/
  tsconfig.json
  src/
    actions.ts        全部服务端 actions
    schema.ts         Drizzle 数据模型
drizzle/              SQL 迁移（0001–0009）+ meta/_journal.json
package.json          依赖与脚本（typecheck / build）
bun.lock              锁文件
bunfig.toml           Bun 配置
tsconfig.base.json    共享 TS 配置
space.json            Muse 空间元数据
```

## 本地运行 / 部署说明（诚实版）

这份代码是 **Muse TypeScript 空间（web artifact）** 的源码，它的完整运行依赖 Muse 平台运行时：

- `@hatch/space-sdk` 是 Muse 内部 SDK（`package.json` 里指向平台本地路径 `file:/opt/hatch/...`），不在公开 npm 上；在普通电脑上直接 `bun install` 会因为这个依赖装不上，需要在 Muse 空间构建环境里构建，或自行把 SDK 换成等价实现。
- 在 Muse 空间环境内：`bun run typecheck` 做类型检查，`bun run build` 构建服务端（`server/dist/actions.js`）与前端（`client/dist/`）。
- **生成依赖 Muse 账号额度**：图片/视频/音频/文本的真生成走服务端 `ctx.agent.spawnTask` 后台 Agent，消耗空间所属 Muse 账号的生成额度（视频额度有近 7 天窗口限制）。把代码部署到别处不会自带生成能力；要脱离 Muse 真生成，需要另接付费生成 API（如 fal.ai）+ 卡密/积分系统——这条路线已规划但**尚未部署**。
- **待发布依赖本人登录态**：自动发布走用户本人在各平台创作者中心的登录状态，代码不保存、不代输任何平台密码/验证码；未登录时发布会停在「待扫码登录」。
- **公开版未包含、已暂停**：另有一个静态公开版画布（访客复制提示词到自己的 AI 工具，不消耗机主额度），其代码不在本仓库内，公开工程目前暂停，专注私有版。

## 未包含的内容

- `node_modules/`、构建产物（`client/dist*`、`server/dist/`、`.space-build*`、`.tsbuildinfo*`）
- 用户数据：`app.db*` 数据库、媒体 `blobs/`、审计截图 `audits/`
- 内部文档：`DATA-PLAN.md`、`AGENTS.md`（构建计划与内部说明，非产品代码）
- 应用图标 `icon.webp`（由 Muse 运行时托管）
- 任何密钥、token、密码、卡密
