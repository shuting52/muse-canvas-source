// 导演台共用 Agent 全自动接入 — 新增文件（2026-12-21）。
// 科幻导演台与 Nana 导演台共用同一套发送/状态反馈规范：
// 点击立即反馈、防重复、轮询 run 状态、完成显示节点数变化、失败报因。
// 走画布已有 sendAgentMessage（mode=fullauto）+ listAgentMessages，
// 不自创入口；技能同时注册为自定义 Agent 技能（技能菜单/Skill 中心可见）。
import { api } from "./api";

export interface DirectorRunState {
  phase: "idle" | "sending" | "queued" | "running" | "done" | "failed";
  text: string;
  canvasId: string;
  sessionId: string;
  runId: string;
  beforeNodes: number | null;
}

export const DIRECTOR_IDLE: DirectorRunState = {
  phase: "idle", text: "", canvasId: "", sessionId: "", runId: "", beforeNodes: null,
};

export function directorActive(s: DirectorRunState): boolean {
  return s.phase === "sending" || s.phase === "queued" || s.phase === "running";
}

export async function startDirectorAgent(args: {
  canvasId: string;
  content: string;
  skillName: string;
  skillTemplate: string;
  aspect: "16:9" | "9:16";
  permission: "auto" | "confirm-generate";
  label: string;
}): Promise<DirectorRunState> {
  let beforeNodes: number | null = null;
  try {
    beforeNodes = (await api.getCanvas({ canvasId: args.canvasId })).nodes.length;
  } catch { /* 读不到只影响完成摘要 */ }
  const res = await api.sendAgentMessage({
    canvasId: args.canvasId,
    sessionId: null,
    content: args.content,
    skillName: args.skillName,
    skillTemplate: args.skillTemplate,
    settings: {
      mode: "fullauto", mediaKind: "video", model: "智能模型",
      aspect: args.aspect, resolution: "720P", duration: 10, style: "", count: 1,
      permission: args.permission, studio: null, voice: "",
    },
    attachments: [],
    references: [],
  });
  if (res.spawned) {
    return { phase: "running", text: `${args.label} Agent 全自动已启动，正在推进…进度显示在这里，也可去 Agent 面板看全过程。`, canvasId: args.canvasId, sessionId: res.sessionId, runId: res.runId, beforeNodes };
  }
  if (res.queued) {
    return { phase: "queued", text: `${args.label} 已排队（前面还有 ${res.queuePosition} 条），轮到自动执行。`, canvasId: args.canvasId, sessionId: res.sessionId, runId: res.runId, beforeNodes };
  }
  return { phase: "failed", text: `Agent 没能启动：${res.error ?? "未知原因"}。再点一次重试。`, canvasId: args.canvasId, sessionId: res.sessionId, runId: res.runId, beforeNodes };
}

export async function pollDirectorAgent(
  state: DirectorRunState,
  label: string,
): Promise<DirectorRunState> {
  if (!directorActive(state) || !state.canvasId || !state.runId) return state;
  const data = await api.listAgentMessages({ canvasId: state.canvasId, sessionId: state.sessionId || undefined });
  const run = data.runs.find((r) => r.id === state.runId);
  if (!run) return state;
  if (run.status === "done") {
    let delta = "";
    try {
      const now = (await api.getCanvas({ canvasId: state.canvasId })).nodes.length;
      if (state.beforeNodes !== null) delta = `画布节点 ${state.beforeNodes} → ${now}（+${now - state.beforeNodes}）。`;
    } catch { /* ignore */ }
    const last = [...data.messages].reverse().find((m) => m.role !== "user");
    return { ...state, phase: "done", text: `${label} Agent 已完成。${delta}${last ? `汇报：${last.content.slice(0, 600)}` : ""}` };
  }
  if (run.status === "failed" || run.status === "cancelled") {
    return { ...state, phase: "failed", text: `${label} Agent 失败：${run.error || run.progress || run.status}。已完成部分保留，可再点一次续跑。` };
  }
  return { ...state, phase: run.status === "queued" ? "queued" : "running", text: `${label} Agent 全自动推进中…${run.progress || ""}（别重复点）` };
}

export const NANA_AGENT_TEMPLATE_FULLAUTO = "Nana 导演台（画布版）Agent 全自动协议：\n按 outline->assets->shots->sequences->prompts->reviewer 六阶段全自动推进，不跳阶段；每完成一阶段先 postAgentReply 发进度「Nana导演台·阶段X/6 <名称>：<做了什么/节点数>」。\n台词原文锁定不改写不新增；每阶段产物落画布节点连线分区排版（剧本→场景→资产→镜头→段落提示词→审核）。\nSequence 同场景内组装、5-15 秒整数、每个 Shot 恰好出现一次；提示词含七个标题（生成规格/导演原则/场景设定/声音设定/氛围与画质/画面内容/生成限制），画面内容内逐 Shot 写 shot1(0s-3s) 整数连续时间轴，台词恰好出现一次。\n资产门禁硬停点：人物/场景/道具没有真实参考图节点（mediaUrl）时只标缺参考图，禁止生成该段落，不拿文字冒充参考图；停下汇报缺哪些资产，等用户补图/确认后再继续。已有真实参考图的资产不重做、不覆盖。\n过资产门禁且用户已确认生成后：调用画布自带生成串行生成各 Sequence（同场景串行，上一条海报帧/尾帧作下一条关系帧，跨场景清空），referenceMedia 真传资产参考图，生成回填原节点；失败自动重试1次，额度/限流等待续跑，仍失败停下报段落标题+原因+已完成/剩余。\n审核阶段：查时长/覆盖/时间轴/台词恰好一次/资产一致性/动作连续，未实际看过的素材标未审核；汇报含节点数变化、已生成清单、门禁状态、审片结论、下一步需用户确认什么。未经用户确认不触发生成；超预算/超时停下汇报。";
