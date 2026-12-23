# Muse无限画布 · 三端入口（原项目独立架构）

三端现在都直接运行原项目 `client/` 的完整界面：**不再套壳打开 `muse.ai/s/libtvshi-wu-xian-hua-bu`，也没有 `PROBE` 自动点击脚本**。Web / Windows / Android 共用同一套 React + TypeScript 源码和同一套独立构建产物（`client/dist/`，由 `bun run build:standalone` 生成）。

| 端 | 下载 / 打开 | 当前版本 | 说明 |
|---|---|---|---|
| 2026-12-23 | 安卓 | v0.13.5 | 🔧 修复读取额度 307 跳转循环 + 登录页去掉大顶栏（用户指定）：安卓 OkHttp / Windows / JS 传输层统一安全跟随 301/302/303/307/308（最多 5 跳，逐跳保留 Cookie + Origin/Referer + UA，只允许 muse.ai 与 *.muse.ai，支持相对 Location 与尾斜杠规范化，自跳转/循环立即停止并如实提示「检测到循环跳转」）；MuseAuthActivity 全屏显示 Muse.ai 登录页（深色状态栏），删除「登录 Muse.ai / 完成登录后自动返回 / 我已登录 / 粘贴凭证 / 清除缓存 / 刷新 / 浏览器打开」大顶栏，仅保留右上角 36dp 悬浮 × 关闭按钮，自动识别登录静默返回；保留 v0.13.4 全部内容。versionCode 54 |
| 2026-12-23 | 安卓 | v0.13.4 | ⏱️ 彻底去掉防爆破冷却倒计时（用户指定）：LICENSE_BACKOFF_SECONDS = []、LICENSE_COOLDOWN_ENABLED = false；computeBackoffSeconds 恒为 0、recordActivateFailure 永不锁定、writeCooldownState 空操作；「验证并激活本机」只在一次请求进行中短暂禁用（正在验证卡密…），不再出现「请等待 XXs 后重试」；启动 purgeLegacyCooldown 清理 muse-canvas-license-cooldown-v1，AndroidKeyStore 加密信封与旧明文迁移自动剥离 cooldown 字段并保留卡密授权记录；保留 v0.13.0/v0.13.3 双卡密服务器（license.chengshuting.eu.cc 主 + 腾讯云备）、旧 Ed25519 公钥、LICENSE_REQUIRE_ED25519_TOKEN = false、手绘贴纸主题、登录新账号顶栏与全部功能。versionCode 53 |
| 2026-12-23 | 安卓 | v0.13.3 | ↩️ 卡密逻辑完整恢复 v0.13.0（用户指定）：client/src/standalone/licenseClient.ts 与 platforms/android/.../LicenseBridge.kt 逐字 checkout 自 v0.13.0——双服务器回退（https://license.chengshuting.eu.cc 主 + https://1550807331-be0wfgadnb.ap-guangzhou.tencentscf.com 备，网络错误或卡密无效自动尝试备用）、v0.13.0 的 Ed25519 公钥 MCowBQYDK2VwAyEAf6gu+QXPNrnX6Afc8Bw/fEHlpIzE8Z3mp/zZbos68ic=、LICENSE_REQUIRE_ED25519_TOKEN = false、指数退避冷却 3s→10s→30s→60s→300s 持久化（含「请等待 XXs 后重试」倒计时）、AndroidKeyStore 加密信封存储与本地迁移；Windows 允许名单恢复双域名，UA 为 MuseCanvasWindows/0.13.3；完整保留 v0.13.1/v0.13.2 全部非卡密改进：手绘贴纸主题、MuseAuthActivity「登录新账号」新顶栏、Muse Video 2、NOAHVISUALSX 24 prompts、+ 菜单修复、CrashGuard、音画同步、后台保活、直连自动搭画布。versionCode 52 |
| 2026-12-23 | 安卓 | v0.13.2 | 🔑 恢复旧卡密接口 https://license.chengshuting.eu.cc：客户端 / 安卓 LicenseBridge / Windows 只允许这一个域名（不再请求 license-v2，无备用回退）；LICENSE_REQUIRE_ED25519_TOKEN = false（不带 token 的成功响应直接通过，带 token 时仍严格 Ed25519 验签）；取消长时间冷却（移除 3s→10s→30s→60s→300s 指数退避与「请等待 XXs 后重试」倒计时，失败后可立即重试，仅请求进行中禁用按钮）；启动即清除旧 muse-canvas-license-cooldown-v1 记录（残留 294s 倒计时立即失效）；保留 **** 脱敏、不显示服务器地址、AndroidKeyStore、APK 签名固定、R8 与 v0.13.1 全部手绘主题 / 登录新账号顶栏 / Muse Video 2 / NOAHVISUALSX / CrashGuard / 音画同步 / 后台保活 / 直连全自动功能。versionCode 51 |
| 2026-12-23 | 安卓 | v0.13.1 | 🔑 卡密验证切换到全新加固版服务器 license-v2（旧的未加固服务器不再连接、不在允许名单，客户端/安卓 LicenseBridge/Windows 只允许新域名），内置 Ed25519 公钥更新为新公钥（MCowBQYDK2VwAyEAwR2NekkuzRHsBLqG/9VOCl+pCjaOwrcY+94MqORlclM=），开启强制验签 LICENSE_REQUIRE_ED25519_TOKEN = true（每次激活/校验必须携带有效签名令牌：Ed25519 签名 + 未过期 + 本机设备哈希一致，缺失/篡改一律拒绝，不接受无签名响应）；彻底移除旧服务器回退逻辑；保留 **** 脱敏、不显示服务器地址、AndroidKeyStore、APK 签名固定、R8、退避冷却与 v0.13.0 全部手绘贴纸主题 / Muse Video 2 / NOAHVISUALSX / CrashGuard / 音画同步 / 后台保活 / 直连全自动功能。versionCode 50 |
| 2026-12-23 | 安卓 | v0.13.0 | 🎨 恢复 v0.11.6 手绘卡通贴纸主题（纯 WebView：点阵画纸 #FFFDF7 / #2D2A26 炭笔描边 / 硬投影 / 粉彩贴纸胶囊 / 手绘卡密弹窗 / 手绘 ErrorBoundary / GlassDialogs），彻底移除 v0.12.x 原生 Jetpack Compose + Backdrop 2.0.1（删除 com.kyant.backdrop/shapes、NativeHomeScreen/Controller/Bridge、nativeHomeBridge.ts、Compose Gradle 插件与 BOM、ic_launcher_native.png，APK 不再含 libandroidx.graphics.path.so）；彻底移除「去水印 / 无水印下载」（删除 BuiltinMediaParser.kt、MediaGalleryBridge.kt 与全部桥接/弹窗/入口/CSS）；保留 CrashGuard 崩溃捕手 + MuseCanvasApp + 浅色 CrashDialogTheme（纯 WebView 阶段归因）；保留 Muse Video 2（30s 音画同步 / 21:9 / 10 分钟超时）、NOAHVISUALSX 24 张创作精选、+ 菜单点击修复、Ed25519 / R8 / 签名固定全部功能。versionCode 49 |
| 2026-12-23 | 安卓 | v0.12.2 | 🚑 紧急修复 v0.12.1 启动闪退（CrashGuard 抓到 `IllegalStateException: Size is unspecified` at `DrawBackdropNode.updateEffects`）：`onAttach → observeEffects → updateEffects` 在首次布局前读取 `Size.Unspecified.width` 直接抛异常（v0.12.1 的 isFinite 守卫来不及生效）；现在所有 `.width/.height/.minDimension` 读取前都先判断 `size.isSpecified`，覆盖 DrawBackdropModifier / BackdropEffectScope / Blur / Lens / ShapeProvider / LayerBackdrop / Highlight / Shadow / NativeHomeScreen / kyant shapes 全部形状；`NativeHomeController` 在首帧 Compose 前就置 `nativeVisibleNow=true` 让 CrashGuard 正确归因原生阶段并启用安全模式，`setContent`/`onSnapshot` runCatching 降级，新增 `onBackdropFailure` → `CrashGuard.recordNonFatal`；崩溃弹窗改浅色主题 `CrashDialogTheme`（关闭/复制报错清晰可读）；保留 v0.12.1 全部加固。versionCode 48 |
| 2026-12-23 | 安卓 | v0.12.1 | 🚑 紧急修复 v0.12.0 启动闪退（`painterResource(R.mipmap.ic_launcher)` 加载自适应图标 XML 抛 `IllegalArgumentException` → 改用 `drawable-nodpi/ic_launcher_native.png` + BitmapFactory 安全解码）；`LayerBackdrop` 只记录背景层避免自引用 RenderNode 循环；`com.kyant.backdrop` AGSL/RenderEffect/Blur/形状全链路 runCatching + 零尺寸/NaN 守卫；新增 `CrashGuard.kt`（Application 安装 UncaughtExceptionHandler + 脱敏报告 + 下次启动可复制「复制报错」弹窗）+ 原生层安全模式（崩溃后同版本自动回退 WebView 首页，可手动重新启用）；保留 v0.12.0 原生 Compose + Backdrop 2.0.1 液态玻璃首页、v0.11.6 全部功能与加固。versionCode 47 |
| 2026-12-23 | 安卓 | v0.12.0 | 原生 Jetpack Compose + Backdrop 2.0.1 真液态玻璃首页（首页 / 画布 / 设置 / 底部液态玻璃 Tab 栏）：LayerBackdrop + vibrancy + blur(4dp) + lens(16dp,32dp)（API 33+ 真 AGSL 折射与色散，API 31-32 blur+高光，低版本清透玻璃降级）；WebView 底层存活承载无限画布编辑器 / 去水印 / 提示词详情 / 账号池等模态；授权门禁 licenseUnlocked 不满足自动隐藏原生层；原生桥 NativeHomeBridge + nativeHomeBridge.ts（快照 + 12 个动作）；原生后台保活开关 / 电池白名单 / MediaStore 备份导出；AGP 8.7.3 + Kotlin 2.0.21 + Compose BOM 2024.12.01 + compileSdk 35。versionCode 46 |
| 2026-12-22 | 安卓 | v0.11.6 | 修复画布「+」/「···」菜单点选项自己消失（v0.11.5 `.lg-menu-layer` 的 `pointer-events:none` 被 `.lg-menu-popup` 继承 → 点击穿透、全局 pointerdown 误关菜单；已显式 auto + 选项同步执行 + 防冒泡）；去水印彻底零配置：删除「无水印下载服务 / cobalt / yt-dlp」全部 API 配置界面，内置安卓原生 BuiltinMediaParser（直链/X/TikTok/抖音/快手/小红书/B站/YouTube 尽力解析；视频号诚实提示本地导入），保留相册 MediaStore、idb-media:// 上画布、「用它二创」；新增 Muse Video 2（muse-video-2.0，30s 音画同步，4–30 整秒，720p 24fps H.264 + AAC，9:16/16:9/3:4/4:3/1:1/21:9，@Image/@Video/@Audio 参考与 previous_video，20s+ 等待 10 分钟）；保留 NOAHVISUALSX 24 张 / 手绘主题 / Ed25519 / R8 / 签名固定。versionCode 45 |
| 2026-12-22 | 安卓 | v0.11.5 | 导入 NOAHVISUALSX 创作精选 24 张（11 视频 + 13 图片提示词，真实预览图离线 WebP）；无水印下载全链路（链接识别/cobalt/yt-dlp/直链、安卓相册 MediaStore、自动上画布 IndexedDB、一键二创）；全部菜单按 iOS 26 Menu v3.4.6 弹簧动效重做（按钮玻璃飞出膨胀成菜单、收回按钮、深/浅双主题）。versionCode 44；上一条 v0.11.4： 我的画布排版修复：卡片「打开画布」改为独占一行的全宽单行药丸（不再被挤成竖排），4 个圆形操作按钮下一行等宽排布；空画布缩略图去掉重复「空白画布」文字，+ 徽章居中于上方、标题与节点/连线/时间零重叠；搜索独占一行、导出/导入备份两列等宽；创作精选横向分类条右侧留白不被裁边框。创作精选只收视频与图片提示词（2 张 Muse Video 视频提示词 + 7 张图片提示词，分类 全部/视频/图片，计数只算提示词），技能模板完整保留并分到「技能」页的「技能模板」分区。视频生成提速：视频→视频顺序连线不再阻塞调度，并发上限 2→4，历史轮询前 30 秒 2 秒 / 30–90 秒 3 秒 / 之后 4.5 秒，同步 settle 45s/30s→3s 立即释放对话锁，并行异步媒体按 reply_to_message_id + rawPath 认领精确归属；修复直连 idb-media:// 视频封面提取（段1–段4 不再黑灰空框+▶）并整理无封面占位不重叠。保留 v0.11.3 手绘主题 / Ed25519 公钥 / R8 / 签名固定等全部特性；versionCode 43 |
| 2026-12-22 | 安卓 | v0.11.3 | 手绘可爱风（Sketchbook）全界面主题：暖奶油画纸 #FFFDF7 + 点阵纸纹（22px 纯 CSS）、卡片 #FFFEF9 + 2px #2D2A26 手绘描边 + 不对称圆角 + 3px 3.5px 0 硬投影、粉彩天蓝 #7CC4FA / 奶油黄 #FFE58F 按钮与激活贴纸、1.8px #2D2A26 胶囊（#D9F0FF / #FFF0B3）、底部浮空暖奶油药丸导航、主墨 #2D2A26 / 次墨 #6E665C / 珊瑚危险 #FFD9CF·#B42318 / 薄荷成功 #D1FADF·#067647；安卓原生更新/安装弹窗（GlassDialogs.kt）与冷启动 #FFFDF7 同步手绘可爱风；深色无限画布编辑区与流光连线保持不动；修复打开画布即崩（CanvasWorkspace hooks 顺序错误）：保活 useEffect 已移到 `if (!loaded)` 早返回之前，ErrorBoundary 升级为脱敏真实错误 + 复制报错/重新打开画布；锁入真实 Ed25519 公钥严格验签：LICENSE_ED25519_PUBLIC_KEY_B64 = MCowBQYDK2VwAyEAf6gu+QXPNrnX6Afc8Bw/fEHlpIzE8Z3mp/zZbos68ic=（SPKI DER Base64 公钥，安全随包发布）；任何携带 token 字段的服务器响应都必须通过 Ed25519 签名、exp > now、mh === sha256("license-machine:v1:" + machineId) 严格校验，被篡改/过期/设备不匹配立即拒绝；新增 LICENSE_REQUIRE_ED25519_TOKEN = false 兼容开关（旧服务器未返回 token 前不误锁用户，加固 Worker 上线后改为 true 即拒绝无签名旧响应）；保留 v0.11.2 APK 签名固定 / AndroidKeyStore 加密存储 / 退避冷却 / **** 脱敏 / 手绘弹窗 / R8 / 手绘主题首页 / 音画同步 / 后台保活；versionCode 42 |
| 2026-12-22 | 安卓 | v0.11.2 | 客户端安全加固：APK 签名固定防重签（严格比对永久证书 SHA-256 255c9fd4…96d6，仅按证书判定不误伤 debuggable；被篡改重签拒绝激活/校验并提示「检测到安装包被篡改，请从官方渠道重新安装」，界面锁定授权解锁）；AndroidKeyStore AES-256-GCM 加密原生授权存储（muse_lic_sec / muse_canvas_lic_key，AAD 绑定设备指纹，Keystore 失败回退 HMAC 设备绑定 AES-GCM；自动迁移并删除旧 localStorage 明文记录）；连续 /activate 失败指数退避 3s→10s→30s→60s→300s 跨刷新持久化 + 手绘按钮倒计时「请等待 Xs 后重试」+ 有效激活立即重置（真实防爆破仍由服务端负责）；Ed25519 令牌验签接口 verifyServerToken 就绪（LICENSE_ED25519_PUBLIC_KEY_B64 暂空、与现网服务器兼容，不伪造公钥）；R8 isMinifyEnabled + isShrinkResources + 紧凑 ProGuard 保留 @JavascriptInterface 桥接；保留 v0.11.1 手绘弹窗 / **** 脱敏 / 纯白首页 / 音画同步 / 后台保活；versionCode 41 |
| 2026-12-22 | 安卓 | v0.11.1 | 卡密与设备码全区脱敏（maskSecret 统一显示 ****，卡密输入框默认密码隐藏 + 小眼睛临时查看；授权状态卡「卡密：****」「绑定设备码：****」；弹窗「设备码：****」；错误/提示文本敏感串额外脱敏；真实验证请求与存储不变）；手绘可爱卡密弹窗（#FFFDF7 奶油画纸 + 不对称 2.5px #2D2A26 手绘描边 + 4px 5px 硬阴影 + 顶部倾斜和纸胶带 + 内联手绘小锁吉祥物与星星/腮红 + 手绘输入框 + 天蓝主按钮按下回弹 + 仅实际报错显示珊瑚色涂鸦气泡）；删除弹窗底部联网说明整段，弹窗不再出现服务器域名；首页纯白极简 / 音画同步 / 后台保活保持不变；versionCode 40 |
| 2026-12-22 | 安卓 | v0.11.0 | 纯白极简首页（Notion/Linear 风格：#FFFFFF/#F7F8FA、1px #E6E8EC 描边、#111827/#6B7280 文字、#2563EB 强调色、极简底栏与设置卡片；启动页/状态栏/导航栏统一 #FFFFFF 不闪蓝；画布编辑区保持深色）；音画同步（avSync 主时钟控制器 0.12s 误差自动纠正 + 0.85×–1.15× 速率拟合 + 每片段音画偏移 -2000～+2000ms + 预览统一播放/暂停/拖动 + 视频提示词带入配对台词/时长/配音节奏锚点；唇形同步需外部 Wav2Lip 模型并已诚实说明）；真实安卓后台保活（KeepAliveService dataSync 前台服务 + PARTIAL_WAKE_LOCK + WifiLock + muse_keep_alive 低优先级常驻进度通知 + 保活期间不暂停 WebView 计时器 + 设置页一键开启后台白名单）；卡密验证 + 单机绑定（license.chengshuting.eu.cc POST /activate、/check，{key,machine}；设备指纹哈希 + XXXX-XXXX-XXXX 设备码；纯白阻塞弹窗；同机未过期不重复弹窗；启动及每 6 小时静默复验；过期/封禁/解绑/换机立即失效并显示确切原因；网络不可用未过期离线宽限；设置页授权状态行）；versionCode 39 |
| 2026-12-22 | 安卓 | v0.10.5 | 画布搭好自动收起 Agent 面板：直连 Muse 蓝图真正在画布上建出节点后约 0.6 秒，全屏 Agent 面板自动收起回到画布（手机 / 桌面一致），轻提示「已搭好画布（N 个节点），正在全自动生成…」（未在自动生成时「已搭好画布（N 个节点）」）；按 runId 去重（每个运行最多一次，首次加载 / 轮询旧完成任务 / 重开历史 / 后续媒体回填都不会再收起，0 个新节点或纯文字回复不触发）；手动关闭、打开其他面板、切换画布会取消待执行收起；直连蓝图与后端 Agent 轮询两条路径均接入；versionCode 38 |
| 2026-12-22 | 安卓 | v0.10.4 | 深度修复视频直连生成：等待 Muse 渲染视频期间 WS 断线不再直接判失败，改为 2s→4s→6s→8s→10s 退避自动重连（最多连续 6 次）并立刻继续轮询 /chat/history（显示「连接波动，正在重连继续等待视频…」实时进度）；下载前断线自动重连重试（最多 3 次，视频/音频超时 180s）；媒体提取支持 sandbox://workspace/、/media/raw/...、/media/x.mp4、外部 https CDN 直链、{ video_url } 与 { url+mime_type } 对象及 data:video/...；大媒体（>512KB 或所有视频/音频）存入 IndexedDB（muse-canvas-media-v1/blobs）并仅存 idb-media:// 小引用，QuotaExceeded 逐级瘦身兜底；失败卡片直接显示 1–2 行真实错误；视频提示词明确要求输出 MP4；versionCode 37 |
| 2026-12-22 | 安卓 | v0.10.3 | 修复孤儿生成卡死 + 自动超时恢复（脚本/图片/音频 4 分钟、视频/合成 9 分钟硬超时；重开 App 后无活任务的孤儿节点 15 秒后自动回收并清空 jobId/开始时间、释放并发；全自动下孤儿最多自动重试 1 次，第二次诚实失败并停止自动重跑；停止生成在找不到旧 jobId 时也立即清掉生成中；状态胶囊诚实显示「X/Y · N 失败」并带「重试失败项」一键重试）；删除设置页副标题与首页底部说明两行多余文字；versionCode 36 |
| 2026-12-22 | 安卓 | v0.10.2 | 创意加载文案「正在创作 / 正在编剧」（替换「正在直连 Muse（账号自己的 VM 通道）」并精简设置页 VM 通道文案）；直连模式真正的全自动下游生成（蓝图脚本 → 资产/分镜图 → 视频 → 配音 → 合成；最多 2 并发；run+节点只触发一次，停止/失败不重启；沿用账号池自动切号；顶部全自动状态胶囊可暂停/开启）；连线美化（1.6px 细线 + 按功能配色 琥珀/青/紫/翠绿/灰蓝 + 纯 CSS 动态流光 + 小圆点/箭头，光晕只留选中与生成中连线）；versionCode 35 |
| 2026-12-22 | 安卓 | v0.10.1 | 底部 Tab「我的」改名「设置」+ 齿轮图标；设置页「直连模式」与「Muse 账号池」默认折叠收纳（一行状态摘要 + 旋转箭头，账号池的「全部刷新」移入展开区域，折叠时后台额度自动刷新仍非阻塞运行）；删除过长的直连模式介绍、「实时执行 1. session → …」和「直连模式说明：…」两段文案；versionCode 34 |
| 2026-12-22 | 安卓 | v0.10.0 | 换新头像启动图标 / 首页 Logo / favicon / Windows 图标（1:1 方形高清裁剪 + Android 自适应图标图层，账号池仍保留蓝 M 小标）；修复 Muse 额度读取：「未找到 Muse 额度接口」改为两段式懒加载设置模块发现（自动 48 chunk / 15s、手动 96 chunk / 35s、每批 4 个并行、设置 chunk 最多 32 个），「首页返回为空」改为带 HTTP 状态/Content-Type/大小/跳转目标的诊断 + 临时失败重试 + Meta/Muse 登录跳转判失效 + 强制 OkHttp 自动 gzip 解压；账号卡片 4 个胶囊按钮收紧为一行；versionCode 33 |
| 2026-12-22 | 安卓 | v0.9.9 | 紧急修复 v0.9.8 启动卡死：安卓原生网络桥全部改为异步（`fetchWithCookieAsync` / `museFetchAsync`，4 线程守护线程池 + 连接 8s / 读取 10s / 调用 12s 超时 + `window.__museFetchCallback` 回调 + JS 侧 15s 超时）；同步桥降级为立即返回错误的空壳，不再阻塞 JavaBridge/JS 线程；自动查额度延迟 1.2 秒后台执行，后台自动发现限 8 个 chunk / 12 秒，手动刷新限 24 个 chunk / 30 秒并显示进度；修复首页 Logo 下方杂散蓝色小竖条（打字机光标在未打字时不显示）；versionCode 32 |
| 2026-12-22 | 安卓 | v0.9.8 | Muse 账号池实时额度显示（fetchSubscriptionAction 服务器动作，每个账号用自己的 Cookie 单独读取、不切换当前账号；套餐/已用%/彩色进度条/重置时间/加购包；自动发现并缓存 Next-Action ID，失败诚实显示「暂未读取到额度」绝不伪造 0%）；自动读取登录账号真实名字/邮箱（未改名自动更新备注，手动改名的保留原名并以小字显示真实名/邮箱）；内置 Muse Logo 图标；账号池卡片改为紧凑扁平原生布局（切换/恢复可用/刷新额度/改名/删除一行排布，头部全部刷新）；自动切号跳过已知额度耗尽的备用号；versionCode 31 |
| 2026-12-22 | 安卓 | v0.9.7 | 修复异步视频/图片误判「生成失败」（识别「已经开始生成…」等受理回复，等待期间同时监听 subscribe 流 + 轮询 chat/history，视频/合成最长 8 分钟、图片/音频最长 3 分钟，收到文件自动回填；超时诚实报错并附最后回复；额度不足仍立即切号）；左上角 × 返回首页即时切换（保存转后台异步）；彻底移除 LiquidGlass 主题（删除原生 NativeLiquidTabBar.kt 的 AGSL 折射/色散/PixelCopy/弹簧物理，更新弹窗改为扁平白卡片，网页/Windows 底栏与分段控件/卡片/菜单全部改为清爽扁平样式，零 backdrop-filter）；versionCode 30 |
| 🤖 安卓 APK | [下载 muse-canvas.apk](https://github.com/shuting52/muse-canvas-source/releases/latest/download/muse-canvas.apk) | v0.13.5 | 直接加载 APK 内置的 `client/` 独立构建（`file:///android_asset/web/index.html`）；暖奶油手绘卡通贴纸主题（点阵画纸 #FFFDF7 + 2px #2D2A26 手绘描边 + 硬投影 + 粉彩贴纸胶囊）/ 底部手绘药丸导航 / 44 个题材 / Muse.ai 登录自动识别直连生成 / 新头像图标；创作台 / Skill 218 / 无限画布 / 短剧工作室 / Agent 全自动 / 待发布 / API Key 全部内置。源码 [`android/`](android/)，发布在 https://github.com/shuting52/muse-canvas-source |
| 🪟 Windows exe | [下载 MuseCanvasWindows.exe](https://github.com/shuting52/muse-canvas-windows/releases/latest/download/MuseCanvasWindows.exe) | v0.13.5 | Electron 直接加载 `client/` 独立构建；便携版免安装，未签名（SmartScreen 点「更多信息 → 仍要运行」）；菜单「画布 → 后端 / 流量池地址…」可配置后端。源码 [`windows/`](windows/)，独立仓库 https://github.com/shuting52/muse-canvas-windows |
| 🌐 网页版 | 部署 `client/dist/`（独立后端）或登录 [Muse](https://muse.ai) 打开空间「Muse无限画布」 | 随空间/构建更新 | 同一套原项目界面；独立部署可在首页「后端」填 action 网关/流量池地址。说明 [`web/`](web/) |

## 后端 / 流量池怎么接

- 画布的所有操作都走统一协议：`POST {base}/actions`，JSON 请求体 `{ "action": "...", "args": { ... } }`，返回该 action 的结果。
- **默认 `./actions`**：在 Muse 空间里由平台运行时直接提供，零配置可用（保持对 Muse 空间的兼容）。
- **独立部署**：首页顶栏「后端」按钮可填写后端 / 流量池地址（例如 `https://pool.example.com`，会自动请求 `https://pool.example.com/actions`）和可选 Bearer Token，存在本机 `localStorage`（`muse-canvas-api-base` / `muse-canvas-api-token`），下一次请求立即生效。
- **Windows 端**：菜单「画布 → 后端 / 流量池地址…」（`Ctrl+,`）打开同一个配置窗口。
- **安卓端**：使用页面内同一份 localStorage 配置；也可用 `standalone_url`（SharedPreferences `muse-canvas` 或启动 intent extra）改用自定义独立页面 URL。

## 构建方法

```bash
# 仓库根目录
bun install                          # 无需 /opt/hatch/.../space-sdk.tgz

bun run build:standalone             # client/dist/（网页版静态产物）
bun run build:standalone:windows     # platforms/windows/web/（Windows 端内置）
bun run build:standalone:android     # platforms/android/app/src/main/assets/web/（APK 内置）

bun run typecheck                    # client + server TypeScript 检查
```

- GitHub Actions：`.github/workflows/build-windows.yml`、`.github/workflows/build-android.yml` 会先执行 `bun install` + 对应 `build:standalone:*`，再打包 exe / APK。
- 本地 Windows：`cd platforms/windows && npm install && npm start`（或 `npm run dist`，需先完成上面的 Windows 前端构建）。
- 本地安卓：先 `bun run build:standalone:android`，再 `cd platforms/android && gradle assembleDebug`。
- `client/build-standalone.mjs` 使用 Bun 自带构建 + `bun-plugin-tailwind`，不依赖平台本地包 `@hatch/space-sdk`；`client/build.mjs` 在 Muse 空间里仍优先使用 SDK 构建，SDK 不存在时自动回退到独立构建。

## 版本记录

| 日期 | 端 | 版本 | 内容 |
|---|---|---|---|
| 2026-12-22 | 安卓 | v0.9.6 | 删除冗余「本空间画布（自动识别）」卡片（保留最近项目画布列表）；底部 Tab 栏背景透明化：原生 AGSL 底栏玻璃填充改为 0x14FFFFFF→0x05FFFFFF→0x0DFFFFFF（8%→2%→5%），保留折射/色散/高光/水滴放大镜胶囊，DOM 回退 GlassTabBar 同步无磨砂透明玻璃；新增多账号 Muse 账号池（多账号登录新会话、粘贴 Cookie/Token 添加、本机 localStorage 持久化 + 自动迁移已有账号、切换镜像 Cookie 到 Android CookieManager）；视频/图片/音频/脚本直连请求遇到额度不足或 401 登录失效时自动标记当前账号并切换下一个待命账号重试（每个账号最多一次，无可用账号时诚实报错），并提供账号池管理卡片（可用 X / 共 Y、额度不足自动切换开关、切换/恢复可用/删除/改名、当前账号展示）；versionCode 29 |
| 2026-12-22 | 安卓 | v0.9.5 | 安卓原生 AGSL 真液态玻璃底部 Tab 栏：移植 Kyant Backdrop 2.0.1 `RoundedRectRefractionWithDispersion` 着色器（真实硬折射 + 7 通道色散彩虹边）、PixelCopy 实时采样底栏下方 WebView 像素作为 AGSL content 输入、无磨砂通透玻璃；DampedDragAnimation 同款弹簧物理（value 1000/1.0、press 1000/1.0、scale X 250/0.6 / Y 250/0.7、velocity 300/0.5、pressedScale 78/56 放大镜折射、面板偏移 4dp EaseOut）；点按/拖拽切换 4 Tab，双向桥 `window.MuseAndroid.hasNativeLiquidTabBar/setLiquidTabBarVisible/setLiquidTabBarSelected/setLiquidTabBarItems` → `window.__museSelectHomeTab`；仅在首页显示，进入画布/弹窗/键盘自动隐藏；API<33 自动降级；首页浅蓝玻璃卡片新增纯 CSS 彩虹高光边；versionCode 28 |
| 2026-12-22 | 安卓 | v0.9.4 | 修复剧本填回死循环（完成后清 jobId/结束转圈、已填回通知全局去重、直连完成状态写回本机画布不再被旧快照改回生成中）；解锁图片/视频生成（明确出图出视频提示词、下载回填媒体、清晰超时诚实失败、取消即时清除）；剧本回复自动解析分镜表；移除 Muse 空间地址 / Slug 设置 UI；Liquid Glass 拖拽/橡皮筋/速度拉伸/弹簧回弹/共享高亮胶囊交互升级（纯 CSS 无 WebGL）；versionCode 27 |
| 2026-12-22 | 安卓 | v0.9.3 | 直连模式全自动搭画布（解析 Muse ```muse-canvas 蓝图 JSON，真实建节点+连线+自动布局+隐藏 JSON 代码块）；修复假完成（阶段按真实节点/媒体状态显示，纯文字回复不再全绿）；继续监听 Noise WS 接收异步生成媒体并回填等待节点 / 新建媒体节点；纯文字回复提供「按此文字建草稿节点」兜底；versionCode 26 |
| 2026-12-22 | 安卓 | v0.9.2 | 紧急修复 v0.9.1 启动闪退：浅色系统栏设置改到 setContentView 之后 root.post { } 中执行，并全部 runCatching（insetsController 异常时回退 decorView flags）；versionCode 25 |
| 2026-12-22 | 安卓 | v0.9.1 | 首页改浅蓝渐变 + 高对比白玻璃卡片；移除首页/移动端 backdrop-filter、滚动监听改 passive+rAF、轻阴影、content-visibility；修复 Noise XX AAD 握手；最近项目支持重命名/删除；versionCode 24 |
| 2026-12-22 | 安卓 | v0.8.0 | 深色 LibTV 首页（Liquid Glass Tab Bar：首页 / 作品 / 技能 / 我的）；Liquid Glass Segmented（画幅 / 分辨率 / 时长 / 数量 / 导演台·剪辑台）与画布底部 Glass Tab Bar；@moerat/liquid-glass；44 个短剧题材；Muse.ai 登录自动识别直连生成（MuseAuthActivity + museFetch Cookie 桥）；@Allin1828 Muse Video2 X 精选提示词卡；全新 SVG 应用图标（自适应矢量 + 全密度 PNG） |
| 2026-12-22 | 安卓 | v0.6.0 | 重构为原项目独立架构：直接加载打包的 `client/` 独立构建，删除 `muse.ai` 套壳与 `PROBE` 自动点击；新增后端配置 |
| 2026-12-22 | Windows | v0.9.0 | 重构为原项目独立架构：Electron 直接加载 `client/` 独立构建，删除 webview 套壳与 `PROBE`；新增后端设置窗口；清理旧版 `shell.html` / `index.html` / `app.js` |
| 2026-12-22 | 网页 | — | 客户端从 `@hatch/space-sdk` 解耦，新增独立构建脚本与后端/流量池配置；三端文档统一为「Muse无限画布」 |
| 2026-12-21 | 安卓 | v0.5.5 | 旧版：删壳子全屏直进原空间（已被 v0.6.0 取代） |
| 2026-12-21 | Windows | v0.8.5 | 旧版：删壳子全屏直进原空间（已被 v0.9.0 取代） |
| 2026-12-20 | 安卓 | v0.5.0 | 旧版：原生创作台 + 厂商 API Key + 卡密后端 |
| 2026-12-20 | 安卓 | v0.4.0 | 应用内更新（启动检测 / 更新内容弹窗 / 下载进度条 / 直链安装）+ 统一固定签名 v1+v2+v3 可覆盖安装 |
| 2026-12-20 | Windows | v0.8.1 | 旧版：登录 Muse 自动进原空间 |
| 2026-12-18 | Windows | v0.7.2 | 旧版：卡密门 + 本地页签（已停用） |
| 2026-12-17 | 安卓 | v0.1.0 | 旧版：本地画布形态（已停用） |

![安卓预览图](../docs/preview/preview-android.jpg)

![Windows预览图](../docs/preview/preview-windows.jpg)

三端统一：安卓 / Windows / 网页都直接运行原项目 `client/` 独立构建，后端 / 流量池地址可配置。
