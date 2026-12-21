# Muse无限画布 · 网页版（原项目独立构建 / Muse 空间）

网页版就是原项目 `client/` 的完整界面，手机与电脑同一套专业布局。现在支持两种用法：

## 1. 独立部署（自带后端 / 流量池）

1. 在仓库根目录构建独立前端：
   ```bash
   bun install
   bun run build:standalone
   ```
   产物在 `client/dist/`（`index.html` + `assets/`，静态站点可直接托管）。
2. 默认情况下页面把画布操作 `POST` 到同源的 `./actions`。如果 action 网关 / 流量池后端在别的域名，打开首页顶栏「后端」，填后端地址（如 `https://pool.example.com` → 实际请求 `https://pool.example.com/actions`），可选填 Bearer Token；配置只存在本机 `localStorage`（`muse-canvas-api-base` / `muse-canvas-api-token`）。
3. 请求协议：`POST {base}/actions`，JSON `{ "action": "...", "args": { ... } }`，返回该 action 的结果（与 Muse 空间 action 协议一致）。

## 2. 在 Muse 空间内使用（原空间）

1. 登录 [Muse](https://muse.ai)
2. 打开空间「Muse无限画布」
3. 创作台首页（一句话全自动出片）、Skill 中心 218 技能、短剧工作室、Agent 全自动、电商大师/短剧大师、电商工坊、艺术字助手、工具箱、待发布中心、API Key 设置中心（各大厂商自有 Key）全部原样，原节点、真生成。

## 功能与源码说明

- 本仓库根目录即网页版完整源码：`client/`（React 前端）、`server/`（typed actions）、`drizzle/`（数据模型迁移）、`space.json`（空间元数据）。
- 客户端已从 `@hatch/space-sdk` 解耦：`client/src/standalone/` 提供独立的 `createActionClient` / `spaceQueryClient` / `fileToBase64` / `actionFields`，默认请求 `./actions`，可配置后端/流量池地址；`client/build-standalone.mjs` 不需要平台 SDK tarball 就能构建 `client/dist/`。
- 服务端 `server/src/actions.ts` 的生成队列、Agent 回填、数据库与媒体存储仍由 Muse 空间运行时（`@hatch/space-sdk`）提供；在 Muse 空间构建时 `scripts/install-muse-sdk.mjs` 会在平台 tarball 存在时自动安装 SDK。
- 仓库不含数据库、生成媒体、账号与任何密钥；各大厂商 API Key 只存在使用者自己的浏览器里。

安卓 APK 与 Windows exe 同样直接运行这套 `client/` 独立构建，三端完全一致，下载见上级 [`../README.md`](../README.md)。
