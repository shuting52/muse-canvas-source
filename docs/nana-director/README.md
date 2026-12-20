# Nana 导演台（画布版）

把 nawusijia/Nana_Animation_auto（MIT）的 Agent-owned 拆镜协议移植进画布大王：
outline -> assets -> shots -> sequences -> prompts -> reviewer。

## 文件（全部新增）
- `client/src/nanaDirectorCore.ts`：确定性拆镜、校验、资产门禁、提示词编译。
- `client/src/nanaDirector.tsx`：导演台面板（入口按钮、剧本输入、六阶段状态、落节点、串行生成）。
- 本文件。

## 挂载（已有文件仅加行）
- `client/src/main.tsx`：加一行 import、一行 `<NanaDirectorLauncher />`。
原项目功能与逻辑零改动；不改 schema、不加迁移；状态存画布节点与浏览器 localStorage。

## 规则
- 台词原文锁定；Sequence 同场景 5-15 秒整数；Shot 全覆盖不重不漏。
- 提示词七标题 + shot 整数连续时间轴，台词恰好出现一次。
- 资产门禁：人物/场景/道具无真实参考图节点时禁止生成。
- 生成走画布已有队列，用户确认后同场景串行；关系帧用上一条海报帧参考，
  真尾帧抽取未实现（生成后抽帧核连续性）。
- 不用 ComfyUI / MiniMax H3 本地后端，不要求 API Key。
