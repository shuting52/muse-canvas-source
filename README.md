# Muse无限画布（公开源码 · 安卓 / Windows / 网页三端）

无限画布 AI 创作工作台的完整原代码：React 前端 + 服务端 typed actions + Drizzle 数据模型与迁移 + 构建配置。这是私有版画布（Muse 空间 slug：`libtvshi-wu-xian-hua-bu`）的源码快照，**2026-12-20 同步空间当前最新源码**：创作台首页（手绘卡通贴纸主题、最近项目横向滑动 +「管理项目」窗口多选/全选批量删除、额度管家）、Skill 中心 **218 个技能**（全带预览图）、电商大师 / 短剧大师、艺术字助手（锁头图批量）、英语启蒙动画（默认 3D 萌宠森林故事）、电商工坊、工具箱、短剧工作室、Agent 全自动、待发布中心。**2026-12-22 起三端直接运行 `client/` 独立构建（原项目独立架构：不再套壳打开 muse.ai、不再注入 `PROBE` 脚本自动点击，后端/流量池地址可配置）**。此后画布每次更新同步本仓库。

本页预览图为 **2026-12-20 从运行中的私有画布截取的旧界面**（桌面 1440 宽压缩至 1280，手机图为真实手机视口），当前界面已更新，预览图仅作功能示意、以实际运行界面为准，存放在 [`docs/preview/`](docs/preview/)，并嵌入下方对应功能章节。

> 本仓库只包含代码与界面预览图，不包含任何用户数据：没有数据库（`app.db`）、没有生成的图片/视频/音频媒体原文件（blobs）、没有账号信息、没有密钥/token/密码/卡密。预览图里出现的画布内容是机主自己的项目画面，仅作界面展示。



> **v0.14.14（versionCode 73）更新**：🛠️ 全面加固画布 6 大隐患：① 参考图管线 — body_chunk 分片上传审计 + UTF-8 编解码递归缺陷修复 + 附件 MIME/大小/base64 校验与 magic-byte 嗅探 + attachments 回显检查 + Muse 拒绝带图请求时的清晰诊断（精确 HTTP 状态、错误片段、已发送/回显张数，绝不静默退回纯文字）；安卓 RefImageDownloader 只跟随 301/302/303/307/308 重定向并防循环/非 http(s)、浏览器化请求头、按文件头嗅探真实图片类型。② 账号池额度 409 — 精确驱逐失效 Next-Action 缓存，fetch 监听同时捕获 Next-Action 与严格校验的邮箱线索（不碰密码/验证码），消除「暂未读取到额度：暂未读取到额度」同义反复，「详情 ▾」始终带精确状态/原因。③ 本地参考图 blob: 预览 — 拖入/上传立即写入 IndexedDB（idb-media://）再保存节点，blob: 仅作会话预览；画布恢复时检测失效本地引用并在节点标注「⚠️ 本地参考图已失效，请重新上传」。④ 触摸/双指/边缘手势 — 第二指落下立即取消单指轻点/长按/拖动/框选计时并进入捏合，干净轻点才弹面板，touch-action:none + overscroll-behavior:contain + 非 passive 触摸防护，pointercancel 静默中止。⑤ 官方 Muse 模型诚实路由 — Muse Image 2 / Image 1 / Video 2 / Wonder / Spark 1.3 / Ember 1.1 按类型准确路由并写入提示词；Voice Transcribe / Realtime Voice / SAM 3.1（API-only）在模型选择器/首页/短剧工作室/生成器/直连队列明确提示「需 API Key 直连，画布直连暂不支持」并阻止静默跑错模型。⑥ 后台断线恢复 — 任务持久化截止时间，App 回前台/原生 onResume 自动一次重连 + 一次状态复查并清理超时/断线任务（失败节点带「重试生成」一键按钮），KeepAliveService 看门狗在后台无进度 2 分钟时提示「生成进度长时间未更新，点开画布自动检测并重试」。保留 v0.14.13 全部功能（直连参考图真实附带、视频复刻 3-in-1、参考库合成台、沙丘壁纸纯 CSS 液态玻璃零 WebGL2、永久签名可覆盖安装）。versionCode 73。
> **v0.14.13（versionCode 72）更新**：🖼️ 修复「画布生成的图完全不遵循参考图」—— 直连模式提交生成此前只发纯文字（/chat/stream items 只有 text，提示词还写着「直连模式暂不支持把本地参考图上传到 Muse 对话」），本地照片/参考库高清图/上游连线参考图全被静默丢弃。现在参考图按 Muse /chat/stream 图片条目格式 {type:"image", filename, mime_type, data_base64} 与文字同轮真实上传：支持 data:/idb-media://blob: 本地图与 https 参考库图（安卓原生 RefImageDownloader 后台下载绕开 CORS，Windows 新增 ref-image-download IPC）、大图自动压缩（单张≤2MB、整条≤4MB）、本地存储上限提到 15MB；合成台槽位顺序固定为 我的照片（人物身份锚）→ 服装参考 → 姿势参考 → 风格参考，提示词附带「参考图1/2…」编号绑定块；任何参考图加载失败都点名报错并中止生成（不再用纯文字代替浪费额度）；提示词不再内联 base64 大图；>32KB 请求体分片上传。保留 v0.14.12 全部功能。versionCode 72。
> **v0.14.12（versionCode 71）更新**：🎬 视频复刻 3-in-1 全家桶：自动拆镜时间轴（逐帧亮度 + RGB 颜色直方图差分检测镜头切点，每镜首帧缩略图 / 精确起止时间 / 自动生成的机位·动作·构图提示词 / 10% 构图网格切换 / 仅重做这一段 / 锁定不重跑 / 拆分·合并·切点微调）+ 联动参考库（选角色卡 / 选服装 / 选姿势（含 Depth）/ 选人像，自动填参考图槽并追加中文提示词）+ 热舞卡点（Web Audio 能量包络 → BPM / 拍点 / 重拍坠落；节奏卡点模式、锁脸一致性强化、多段首尾衔接）；「三端下载」改为「客户端下载」：移除网页端，只留 安卓 App 与 Windows，安卓原生 downloadClientPackage(kind)（DownloadManager + 系统通知 + 进度回传）与 Windows IPC 应用内直下，不跳浏览器、不暴露仓库地址；参考库新增第 5 个标签「合成台」：同款三视图（我的照片 → 3:2 角色设定卡三视图 + 单品拆解 + 5 色色卡）与自由组合合成（我的照片/人像 + 服装 + 姿势含 Depth + 角色卡风格任意混搭），一键送入画布并用 muse-image-2.0 生成；底部节点面板不再显示参考库网址（改为「已绑定参考图」）；节点右侧「＋」快捷按钮缩小至 30px。versionCode 71。
> **v0.14.11（versionCode 70）更新**：🎨 新增「参考库」——对接 POSE & CHARACTER Atlas（ai-pose-gallery.anhao.app，公开只读 MCP，零 API Key）：角色卡 / 姿势 / 服装 / 人像 四库实时搜索、真实分类筛选、安全模式默认开启、两列缩略图懒加载、详情页高清图 + 白模/Depth 切换、一键加入画布 / 填入当前节点 / 复制提示词（MCP 限流自动切 GitHub 原仓真实数据源）。画布节点弹窗再缩小：底部紧凑生成面板约 191px 高、圆角 18px，粘贴链接 / 上传 / 参考图 / 模型 / 比例 / 清晰度 / 时长 / 数量 / 状态全部可见（360/390px 零裁切）；干净轻点只弹底部面板，节点操作栏改成贴顶单行条（「操作」按需打开，两弹窗互斥不叠加）。双指缩放跟手：transform 立即写入 + rAF 合并 + 实时中点锚定 + 手势期间禁用过渡。模型直连说明移到 设置 → 直连模式。全站弹窗 / 选择器约 15% 紧凑。versionCode 70。
> **v0.14.10（versionCode 69）更新**：📐 画布节点弹窗改为紧凑横版贴底玻璃面板（固定在底部 ＋ / 撤销 / 重做 / … 工具栏上方，最高约 40% 屏高；顶部标题 + 删除/收起/关闭，两行提示词旁直接「立即生成 / 重新生成」，链接/上传/参考槽位/模型/画幅/分辨率/时长/数量/状态收进横向滑动参数条，360px / 390px 零裁切零遮挡）；修复拖动画布、拖动节点、双指缩放松手误弹窗，只有干净轻点节点（≤ 8px、单指、未捏合）才弹，轻点空白正常关闭；短剧工作室四个起点各用各的字段——「一句话」灵感胶囊，`剧本/小说` 大粘贴区（实时字数/章节数）+ 改编忠实度 + 自动提取人物场景 + 自动分集 + 备注，`上传文件` 上传卡片 + 拆分规则 + 人物对白提取，`电商短剧` 商品名称/类目/卖点痛点/价格钩子/目标人群/CTA 口径/剧情套路模板/商品参考图（真实上传为附件）；提示词构建器真正消费当前标签页专属字段。保留 v0.14.9 全部功能。versionCode 69。

> **v0.14.9（versionCode 68）更新**：🎯 首页删除「热门模型 / 点一下切换默认」标题行，「模型选择」触发胶囊显示 `模型选择 · 当前模型`；Muse 官方模型按类型分组（Muse Video 2 / Muse Image 2 / Muse Image 1 / Muse Wonder / Muse Spark 1.3 / Muse Ember 1.1 / Muse Voice Transcribe / Muse Realtime Voice / SAM 3.1，Muse Audio / Muse 脚本 / Muse Video 保留兼容），外部 API Key 模型显示「已配置」或「去配Key」+ 官方平台直达，下拉页脚说明网页会话账号池直连与 `dev.meta.ai` API Key 直连；短剧工作室题材/风格/画幅/单集时长目标全部收进紧凑 GlassSelect（风格扩到 20 种）并新增模型选择（默认 `muse-video-2.0` + `muse-image-2.0`）；131 技能库新增分类封面 + 使用说明标签，详情改用安全 Markdown 渲染不再显示 `#` / `**` / 反引号等原始源码。保留 v0.14.8 全部功能。versionCode 68。

> **v0.14.8（versionCode 67）更新**：🫧 首页「热门模型」升级为紧凑可收纳的玻璃下拉 **GlassSelect**（单行磨砂触发胶囊 + 展开磨砂列表，Muse 最新模型置顶：智能调度 / Muse Video 2 / Muse Image 2 / Muse Audio / Muse 脚本，备用外部模型归入「更多模型」分组；250ms 展开 / 200ms 收起、12px 液态连接颈、选项每项 24ms 错峰升起、按压落点光晕、展开箭头旋转 180°、返回键优先收起下拉）+ 底栏悬浮胶囊升级为 **GlassTabs + GlassLens**（静息：0.34 清透胶囊 + 0.56 柔和高亮药丸细 1px 描边；按压/拖动：水晶透镜浮起 1.08×1.04、跟手 + 速度拉伸最高 1.12、落点光晕，松手弹性滑到目标页停留后落回静息；去掉过厚白色粗边；无放大镜）+ 键盘/读屏支持 + 保留 v0.14.7 全部修复。100% 纯 CSS + React 指针物理（零 WebGL2、html.lg-fallback、canvases=0）。versionCode 67。

> **v0.14.7（versionCode 66）更新**：🪟 画布单弹窗互斥（点节点只开底部生成器抽屉，详情与生成器严格互斥，不再双弹窗重叠）+ 点击「立即生成」后节点立刻「生成中…」且生成器自动收起 + 安卓返回键逐层返回（弹窗/菜单/详情/生成器→画布→首页，首页 2 秒内双击才退出）+ 全站生图模型升级 Muse Image 2（`muse-image-2.0`，旧版自动兼容）+ 更新弹窗改「更新 / 修复 / 优化」动态彩色标签卡片 + 账号邮箱/额度接口 409 自动重新发现（fetch 实时捕获 Next-Action，点击「待读取邮箱」可手填邮箱）+ 卡密激活一次后重启/升级/进画布不再重复弹验证 + 三端下载移除更新按钮并修正「使用中」平台标记。保留 v0.14.6 全部 KeepAliveService FGS 修复与界面功能。versionCode 66。

> **v0.14.6（versionCode 65）更新**：🛡️ 修复 Android 13 前台服务超时崩溃（`ForegroundServiceDidNotStartInTimeException`，vivo V2219A 实测）：保活服务 `KeepAliveService` 的 `onStartCommand` 在**所有路径**（空 intent / `ACTION_STOP` / 缺 extra / 内部异常）都先无条件 `startForeground()`（`FOREGROUND_SERVICE_TYPE_DATA_SYNC`，与清单 `dataSync` 一致，失败即 `stopSelf()` 取消系统超时）；已运行时更新通知改用 `NotificationManager.notify` 原地刷新，不再重复 `startForegroundService()`；只有应用在前台（Activity 可见）才新启动前台服务，后台启动安全跳过；`startForegroundService` 全链路捕获 `ForegroundServiceStartNotAllowedException / IllegalStateException / SecurityException`；停止一律 `Context.stopService`（绝不用 `ACTION_STOP`）；新增 `IMPORTANCE_LOW` 通道 + 专用小图标 `ic_stat_muse` + 极简 `Notification.Builder` 兜底。v0.14.5 全部界面与功能（沙丘壁纸 + 清透亮色 CSS 液态玻璃、官网级底栏胶囊、2×2 瓦片、单行「↑ 发送生成」、视频复刻两行「上传换脸参考图（可选）」、131 技能库、账号池真实邮箱/清空全部/严格邮箱锁重登）保持不变。versionCode 65。

---

## 三端入口（安卓 / Windows / 网页 · 原项目独立架构）

三端都直接运行原项目 `client/` 的完整界面（同一套 React/TypeScript 源码与 `bun run build:standalone` 构建产物）：**不再套壳打开 `muse.ai/s/libtvshi-wu-xian-hua-bu`，也没有 `PROBE` 自动点击脚本**。Windows/安卓内置独立构建，可在首页「后端」（Windows 还可在菜单「画布 → 后端 / 流量池地址…」）填自己的 action 网关或流量池地址；默认请求 `./actions`，兼容 Muse 空间零配置使用。

| 端 | 下载 / 打开 | 当前版本 | 说明 |
|---|---|---|---|
| 🤖 安卓 APK | [下载 muse-canvas.apk](https://github.com/shuting52/muse-canvas-source/releases/latest/download/muse-canvas.apk) | v0.14.14 | WebView 直接加载 APK 内置的 `client/` 独立构建（`file:///android_asset/web/index.html`）：**🏜️ 玻璃官网（glassapp.dev）沙漠沙丘 + 深色山脊实景壁纸 + 清透亮色 CSS 液态玻璃（半透明白 0.34–0.52 + backdrop-filter blur(24px) saturate(175%) brightness(1.05) + 1px 白色高光描边，正文 #111827 / 主色 #007AFF；纯 CSS，零 WebGL2）+ 官网级悬浮底栏胶囊（清透胶囊体 + 亮镜面 1px 描边 + 水晶滑动药丸 + 弹性滑行/手指拖动，无放大镜）+ 首页紧凑合并输入卡（空白画布 / 发送生成单行）+ 2×2 快捷创作瓦片（短剧工作室 / 视频复刻 / 热舞·锁脸 / 空白画布）+ 原生「视频复刻」工作流 + 131 技能库 + 设置分组 4 个独立弹窗 + 账号池真实邮箱 / 清空全部 / 严格邮箱锁重登 + 启动 #D7DCE2 + 短剧工作室全自动（统一 Muse 最新模型 muse-video-2.0 等）**；创作台、Skill 中心 218 技能、无限画布、Agent 全自动、待发布、API Key 全部内置；**应用内更新** + 统一固定签名 v1+v2+v3（可覆盖安装不用卸载）。源码 [`platforms/android/`](platforms/android/)，发布在 https://github.com/shuting52/muse-canvas-source |
| 🪟 Windows exe | [下载 MuseCanvasWindows.exe](https://github.com/shuting52/muse-canvas-windows/releases/latest/download/MuseCanvasWindows.exe) | v0.14.14 | Electron 直接加载 `client/` 独立构建；便携版免安装，未签名（SmartScreen 点「更多信息 → 仍要运行」）；菜单「画布 → 后端 / 流量池地址…」可配置后端。源码 [`platforms/windows/`](platforms/windows/)，独立仓库 https://github.com/shuting52/muse-canvas-windows |

| 🌐 网页版 | 部署 `client/dist/`，或登录 [Muse](https://muse.ai) 打开空间「Muse无限画布」 | 随空间/构建更新 | 同一套原项目界面，功能最全；独立部署在首页「后端」填 action 网关/流量池地址即可；说明 [`platforms/web/`](platforms/web/) |

三端总览、构建方法（GitHub Actions 一键构建 APK / exe）见 [`platforms/README.md`](platforms/README.md)。

---
## 使用方法（最快上手）

1. **打开空间先到创作台首页**：顶部打字机标语下是大输入框——「一句话，做成一条视频」。在输入框写一句话想法（可上传参考图/视频/音频、点「技能」选技能、选配音音色与画幅 9:16 / 16:9 / 1:1、点麦克风语音输入），点「发送」即全自动建画布、生成画面、配音、合成成片再出封面。
2. **精选技能卡**：首页第一排 15 张精选技能（英语启蒙动画、口播包装、手绘知识动画、电商大师、短剧大师等），点一张装进输入框，改一句话就能发送；卡上写清输入、产出、成片时长与规格。
3. **推荐案例做同款 / 我的作品**：首页下方「推荐案例」点「做同款」把整条节点链建进新画布；「我的作品」管理全部画布（进入、重命名、删除）；右上角「新建画布」是真正空白的画布，各画布节点、生成任务、Agent 会话互相隔离。
4. **进画布后**：顶栏一行——返回主页 / 工具 / 艺术字助手 / 短剧工作室 / Agent / Skill / 待发布 / 更多。选中节点用底部生成器写提示词点「立即生成」，就在画布里直接生成并回填该节点（没有复制提示词去聊天的流程）；`@` 引用角色/参考图节点，`/` 唤起模板。
5. **Agent 全自动（默认）**：顶栏「Agent」或画布空白处按 `a` 唤出面板，一句话下单后自动跑完整链：规划 → 建节点连线 → 分批生成 → 失败重试 → 合成成片 → 封面；额度受阻会暂停并报告，点「继续全自动」复用已完成节点续跑；执行中可插话补充，排队按序执行。
6. **Skill 中心**：顶栏「Skill」打开，218 个技能全带预览图，可搜索、按分类筛选，点「一键运行」直接发给 Agent；也可导入自定义技能（粘贴/上传 .md）。
7. **成片后**：「待发布」中心把成片+封面+文案排队到抖音/小红书/快手/视频号/抖店，填好标题话题后发布。

![创作台首页 · 打字机标语 + 一句话输入 + 精选技能](docs/preview/home.jpg)

手机上同一套创作台：

![手机创作台首页](docs/preview/mobile-home.jpg)

## 1. 无限画布与节点流水线

画布是无限平移/缩放的节点工作台（Liquid Glass 深蓝黑主题，手机与桌面同一套专业布局）。八种节点：**文本、图片、视频、音频、剧本、视频合成、生成配置、序列**。连接线加粗高对比带箭头与流动虚线示方向，选中节点上游线变琥珀色、下游线变青色，可「找上游 / 找下游」定位。分镜类任务强制走真引用流水线：**角色三视图锁脸 → 逐镜分镜图（真传入三视图+场景/道具图）→ 镜头视频（分镜图作首帧+三视图锁脸）→ 配音 → 时间线合成 → 封面**，缺三视图的分镜图、没有已生成分镜图的镜头视频会被服务端拦住。

下图是真实项目画布（英语启蒙动画一集）：左侧秒级分镜表，中间三主角三视图与逐镜分镜图，右侧镜头视频与合成节点，连线齐全：

![画布全景 · 分镜表 + 三视图锁角 + 分镜图 + 合成](docs/preview/canvas.jpg)

顶栏「工具」下拉统一收纳：电商大师 / 短剧大师 / 电商工坊 / 对标反推 / 故事脚本生成 / 角色三视图 / 首帧图生视频 / 批量生成视频：

![顶栏工具下拉](docs/preview/tools-dropdown.jpg)

「更多」分组菜单收纳资产库、一键整理、连线开关、视频额度、工具箱、灵感库、导演台/剪辑台、权限分级、节点状态筛选等：

![更多功能菜单](docs/preview/more-menu.jpg)

## 2. Agent 创作面板与全自动

右侧 Agent 面板：多会话、历史记录；输入想法/剧本，或用 `/` 选技能、`@` 添加主体、从本地/画布/资产库加附件。节点工具条、右键菜单、多选都能「加入对话」，引用以芯片形式带精确节点 ID。三种执行模式：**全自动（默认）/ 自动 / 确认**。输入框支持中文语音输入（实时识别流式填入，可「说完发送」；浏览器不支持时走录音上传后台转写）。

![Agent 面板 · 探索专业创作模式 + 全自动输入框](docs/preview/agent.jpg)

## 3. Skill 中心（218 个技能）

内置 218 个技能，全部带对应预览图，置顶含英语启蒙动画、电商大师、短剧大师、舞蹈复刻、热舞导演、脑洞造物局等；分类含英语启蒙 / 电商 / 短剧 / 舞蹈 / 口播知识 / 带货广告 / 动画风格 / 图片封面 / 艺术字 / 分镜反推 / 人像封面 / 工具箱等。卡片写清输入、产出、时长、规格，点「一键运行」直接发给 Agent 全自动出片，「详情」看步骤与约束；支持导入自定义技能。

![Skill 中心 · 218 个技能全带预览图](docs/preview/skill-center.jpg)

### 英语启蒙动画（置顶精选）

默认效果为 **3D 皮克斯萌宠森林故事 30 秒**：固定角色灰毛小兔子 + 三色豚鼠 + 脸颊贴创可贴的大灰狼（先三视图锁角 + 森林石洞场景定版），围绕主题/句型编小剧情（玩耍 → 小意外误会 → 求助 → 反转揭晓 → 开心收尾），台词简单英文短句、核心句重复 2–3 遍，表情夸张多特写，萌宠童声英文配音，底部中英双语字幕（英文大字、中文小字）逐句对齐验字，最后合成 30 秒成片 + 三主角封面。明确说跟读/单词列表/成语时可切儿童跟读动画 / 单词卡视频 / 成语寓言英语模式。

![英语启蒙动画 · 萌宠森林故事画布（三视图+分镜图流水线）](docs/preview/english-kids.jpg)

## 4. 电商大师 / 短剧大师

**电商大师**五种模式一站出电商素材：套图 9 张构成（营销1·细节2·卖点2·场景2·人物2 可调）/ 主图视频 / 主图优化（发散·稳定·混合 1–4 张）/ 详情图 / 白底图（主体占比可调），比例可选（1:1/3:4/4:5/4:3/9:16/16:9），案例一键同款；商品图多参锁定外观，没图可纯文字生成，只给名称自动补卖点。

![电商大师面板](docs/preview/ecommerce-master.jpg)

**短剧大师**三种起点成剧：上传剧本（txt/md/doc/pdf ≤10 万字）/ 生成剧本 / 短剧出海（地域+语言本地化），28 风格，16:9/9:16，5/10/20/30 集，每集 0-1/1-2/2-3 分钟；第 1 集全链生成成片+封面，其余集建大纲与分镜结构续跑。

![短剧大师面板](docs/preview/drama-master.jpg)

## 5. 短剧工作室

顶栏「短剧工作室」打开设置面板：四种起点（一句话想法 / 粘贴剧本或小说 / 上传剧本文本文件 / 电商短剧商品+卖点），集数 1–100、题材、风格（真人写实/3D动画/2D漫剧/国风等）、画幅、单集时长 60/90/120 秒、面向市场（国内/出海英文台词）、执行模式。开始创作后按组建流水线：剧本组 → 资产区三视图锁脸 → 分集组秒级分镜 → 配音 → 时间线一键合成整集 + 社交封面。

![短剧工作室设置面板](docs/preview/studio.jpg)

## 6. 艺术字助手（锁头图批量）

顶栏「艺术字助手」：8 种用途（姓氏头像壁纸/艺术字海报/产品详情/直播展台/婚庆请柬/节日贺卡/店铺招牌/表情包改字）× 12 种风格，文案逐字锁定生成并验字（乱码自动修复/重生，验字不过不交付）。**锁头图批量**：锁定一张头图的设计，后面每行输入一条文字就生成一张，版式/配色/字体/背景全部不变、只变文字，单批最多 100 张。

![艺术字助手面板](docs/preview/art-text.jpg)

## 7. 工具箱与电商工坊

「更多 → 工具箱」收纳：电商工坊（上传参考图自动识别商品名/类目/核心卖点并填充，支持多参参考图、无图纯文字生成、只给名称自动补全卖点、尺寸自选，建好画布弹窗自动关闭）、对标反推、热舞导演、风格复刻、声音复刻、语音转写、本地部署页等。

![工具箱 · 电商工坊](docs/preview/toolbox.jpg)

## 8. 待发布中心

成片+封面+文案统一排队：按平台（抖音/小红书/快手/视频号/抖店）填标题、话题、活动信息后发布；首页与画布顶栏「待发布」徽标显示待发数量。

![待发布中心](docs/preview/publish-center.jpg)

## 9. 支持 API Key 调用（各大厂商大模型）

画布内置 **API Key 设置中心**（首页顶栏「API Key」/ 画布「更多 → API Key」），支持市面上各大厂商 AI 大模型的 API，自己填 Key、选模型、用自有 API 生成：

| 厂商预设 | 接口地址（预填，可改） | 类型 |
|---|---|---|
| OpenAI | `https://api.openai.com/v1` | 文本 / 图像 |
| Claude（Anthropic） | `https://api.anthropic.com/v1` | 文本 |
| Gemini（Google） | `https://generativelanguage.googleapis.com/v1beta/openai` | 文本 / 图像 |
| DeepSeek | `https://api.deepseek.com/v1` | 文本 |
| 通义千问（阿里云百炼） | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 文本 / 图像 / 视频 |
| 豆包（火山方舟） | `https://ark.cn-beijing.volces.com/api/v3` | 文本 / 图像 / 视频 |
| 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4` | 文本 / 图像 / 视频 |
| Kimi（月之暗面） | `https://api.moonshot.cn/v1` | 文本 |
| 即梦 / 可灵 | 需自备厂商或中转的 OpenAI 兼容地址（两家官方协议各异） | 图像 / 视频 |
| 自定义 | 任意 OpenAI 兼容接口 | 任意 |

用法：选厂商 → 粘贴你在该厂商平台创建的 API Key → 选/填模型名 → 「测试连接」（真调厂商 `/models` 接口验证，成功后可从厂商模型列表里选）→ 「保存并启用」→ 面板内「用自有 API 生成」文本/图片，真走你的厂商余额出结果。

安全与边界（说清）：

- **Key 只存你本机浏览器**（localStorage），服务端不落库、不记录；测试/生成时随请求转发一次到你选的厂商地址（浏览器直连多数厂商会被 CORS 拦，所以经服务端转发）。只允许 https 公网域名地址，内网/本机地址与跳转会被拦截。
- 没填 Key 也能用画布自带生成；启用自有 Key 不会偷偷扣厂商余额，只有你点「用自有 API 生成」才调用。画布内 Agent 批量生成目前仍走画布自带通道。
- Key 无效/余额不足/限流时，面板会原样显示厂商返回的错误，不假装成功。

### 附：对外售卖的卡密 + 积分后端

私有画布本体运行在 Muse 空间内。对外售卖/二次开发另有独立的卡密+积分后端（Cloudflare Worker + D1，`https://api.chengshuting.eu.cc`，卡密校验 `https://license.chengshuting.eu.cc`）：`GET /api/pricing` 查定价（图片 90 点/张；视频 720p 120 点/秒、1080p 180 点/秒；音频 5 点/句；文本 2 点/千字，1 点 = 1 分，暂定）；`POST /api/login` `{key, machine}` 卡密登录换 token（铂金 1 个月赠 30000 点、星耀 1 年赠 300000 点）；`GET /api/balance`（Bearer token）查余额流水；`POST /api/generate` 提交生成（扣分、失败自动退款）；`GET /api/task/:id` 轮询任务；`POST /api/admin/topup` 管理员充值。

该后端生成走可插拔 provider：未配置时 `/api/generate` 返回 503「生成接口待接入」，不扣分、不假生成。接入自有生成 API 只需配置 `GENERATION_PROVIDER_BASE_URL` / `GENERATION_PROVIDER_API_KEY`（secret 注入，不进代码/聊天）/ `GENERATION_{IMAGE,VIDEO,AUDIO,TEXT}_MODEL`；协议为 `POST {base}/generate`（Bearer 鉴权）→ `{task_id}` 或 `{status:"done",result}`，`GET {base}/tasks/{id}` 轮询。明确不接 fal.ai。Windows / 安卓 / 网页三端现已直接运行原项目 `client/` 独立构建，后端 / 流量池地址可在首页「后端」（Windows 菜单「后端 / 流量池地址…」）里配置，可指向你的 action 网关或流量池后端。

## 技术栈与目录

- 前端：React + TypeScript + Tailwind CSS v4，入口 `client/src/main.tsx`，画布主体 `client/src/App.tsx`，首页 `client/src/homePage.tsx`，Agent 面板 `client/src/agentPanel.tsx`，Skill 中心 `client/src/skillCenter.tsx`（技能定义+预览图映射 `skillCovers.ts`，预览图在 `client/src/assets/skills/` 与 `client/src/assets/plaza/`），电商/短剧大师 `client/src/masters.tsx`，艺术字 `client/src/artText.tsx`，工具箱/电商工坊 `client/src/powerTools.tsx`，短剧工作室 `client/src/studioPanel.tsx`，待发布 `client/src/publishCenter.tsx`，语音输入 `client/src/voiceInput.tsx`，后端/流量池设置 `client/src/backendSettings.tsx`。
- 独立客户端运行时：`client/src/standalone/backend.ts`（`POST {base}/actions` 适配器，默认 `./actions`，localStorage 可配后端/流量池地址与 Token）、`client/src/standalone/client.ts`（`createActionClient` / `spaceQueryClient` / `fileToBase64` / `bytesToBase64`）、`client/src/standalone/fields.ts`（`actionFields` 独立实现）。
- 服务端：typed actions `server/src/actions.ts`（含全部技能指南 `SKILL_GUIDES`、生成队列、Agent 任务派发、文字验字治理），数据模型 `server/src/schema.ts`，迁移 `drizzle/*.sql`。
- 构建配置：`space.json`、`package.json`、`client/build.mjs`（Muse 空间 SDK 构建，缺失时自动回退独立构建）、`client/build-standalone.mjs`（独立构建，`bun-plugin-tailwind`）、`types/hatch-space-sdk.d.ts`（无 SDK 时的类型声明）、`scripts/install-muse-sdk.mjs`（Muse 空间环境自动装回平台 SDK）、各 `tsconfig*.json`。

## 本地运行 / 二次开发说明（诚实版）

客户端已从 Muse 平台 SDK 解耦（`client/src/standalone/`），可直接独立构建并打包进 Web / Windows / Android：

```bash
bun install                       # 独立环境不需要 /opt/hatch/.../space-sdk.tgz
bun run build:standalone          # -> client/dist/
bun run build:standalone:windows  # -> platforms/windows/web/
bun run build:standalone:android  # -> platforms/android/app/src/main/assets/web/
bun run typecheck                 # client + server 类型检查
```

客户端默认把画布操作 `POST ./actions`（Muse 空间里由平台运行时直接提供，零配置兼容），也可在首页「后端」配置自己的 action 网关 / 流量池地址（localStorage `muse-canvas-api-base` / `muse-canvas-api-token`）。服务端 `server/src/actions.ts` 里的生成队列、Agent 任务、数据库与媒体存储仍由 Muse 空间运行时（`@hatch/space-sdk` 与 `ctx.db` / `ctx.agent` / `ctx.blobs` 等）提供；把 `client/dist/` 指向实现了同样 `POST /actions` 协议的后端（例如你的卡密+积分后端 / 外部账号流量池）即可独立运行界面。在 Muse 空间里构建时 `scripts/install-muse-sdk.mjs` 会自动安装平台 SDK tarball；`bun run build:client` 有 SDK 时走 SDK 构建，没有时自动回退 `client/build-standalone.mjs`。没有后端时界面能打开但生成/存储不可用，需接后端或 Muse 运行时。售卖版走上面的卡密+积分后端 + 自有生成 API 接入路线。

## 未包含的内容

数据库与用户数据、生成的媒体原文件、账号信息、任何密钥/token/密码/卡密、公开版画布代码（未完成功能不进仓库）。



## 三端同步预览（一键整理自动编组锁定）

![三端预览图](docs/preview/three-ends-grouping.jpg)

网页空间、安卓 v0.13.5、Windows v0.13.5 三端统一：都直接运行原项目 `client/` 独立构建，不再套壳打开 muse.ai、不再注入 `PROBE` 脚本自动点击；后端/流量池地址可配置（默认 `./actions` 兼容 Muse 空间）。「科幻导演台」「Nana导演台」入口已删除。
