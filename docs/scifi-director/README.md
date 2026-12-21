# 科幻导演台 + Nana 导演台 Agent 全自动（2026-12-21）

- 新增文件：client/src/sciFiDirectorCore.ts（三部曲数据/12阶段/五门禁/预算/QC/交付/Agent模板）、client/src/sciFiDirector.tsx（入口+面板）、client/src/directorAgent.ts（两导演台共用 Agent 发送/轮询/反馈规范 + Nana 全自动模板）。
- 已有文件改动：client/src/main.tsx 纯增 2 行挂载 SciFiDirectorLauncher；client/src/nanaDirector.tsx（以仓库 HEAD 含精修修复版为基线）加 Agent全自动·规划落节点 / Agent全自动·串行生成（过资产门禁才放行），原精修/本地拆镜/落节点/串行生成保留。
- Agent 接入：画布已有 sendAgentMessage mode=fullauto + skillName/skillTemplate；规划阶段 permission=confirm-generate 停门禁，确认后 permission=auto 生成。两技能另注册为自定义 Agent 技能（技能菜单/Skill 中心可见）：「科幻导演」「Nana导演台」。
- 门禁：科幻五道（创意/预算/分镜图/换模型/超支）在面板勾选放行对应阶段；Nana 资产门禁未过禁止全自动生成。A/B 基准图已通过不重做，C 进行中不重复生成；画布 6 资产不改。
- 工具口径：GPT Image 2.6 / LibTV MAGI-2 未连接，用户已批准 Muse 原生生成。
