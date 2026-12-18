// 创作流程增强模块 (2026-12-18, user asked to look at mainstream
// AI infinite-canvas products and pick useful features + creation
// flow to bring in; ideas reworded in our own terms, no third-party
// brand copy):
//
// 1. 四视图切换 — 画布 / 列表 / 宫格 / 导航树 over the SAME nodes
//    and edges (AlternateView renders list/grid/tree; the canvas
//    itself stays the spatial view).
// 2. 权限分级 — 自动 / 生成前确认 / 删除确认 (PermissionLevel),
//    governing canvas generation + deletion and passed to the
//    Agent on every send.
// 3. 灵感库 — categorized inspiration cards with a step-by-step
//    flow each; 一键套用 builds the node chain on the canvas, or
//    hands the whole flow to the Agent.
// 4. 创作流程模板 — 一句话 → 澄清规划 → 引用定版 → 样片验证 →
//    组接成片 → 导出复用 (FLOW_STEPS), shown in the inspiration
//    library and on Agent task cards; the server injects the same
//    six stages into every Agent run.
// 5. Agent 任务卡 — AgentTaskCard: 计划 / 待确认 / 进度 / 结果落点
//    for one run, rendered under the user's message in the panel.
//
// 样片→正片 two-stage generation and the 序列 node live in App.tsx
// (they need the generation queue and node rendering); their data
// fields (genStage / sampleNodeId / sequenceIds) are on the node
// schema server-side.

import { useMemo, useState } from "react";
import {
  IconBulb,
  IconCheck,
  IconChat,
  IconClapper,
  IconFilm,
  IconImage,
  IconLayout,
  IconListManage,
  IconSearch,
  IconSparkles,
  IconVideo,
  IconWorkflow,
  IconX,
} from "./icons";

/* ---------------- 创作流程模板 ---------------- */

export const FLOW_STEPS = [
  { key: "idea", label: "一句话", desc: "一句话说清想做什么：形态、画幅、时长、给谁看" },
  { key: "plan", label: "澄清规划", desc: "拆节点计划与依赖顺序，先看计划再动手" },
  { key: "lock", label: "引用定版", desc: "角色/场景/产品先定版，后续每镜都引用它保一致" },
  { key: "sample", label: "样片验证", desc: "先低清样片验证方向，确认了再出高清正片" },
  { key: "assemble", label: "组接成片", desc: "镜头进序列排序，入时间线合成成片+封面" },
  { key: "reuse", label: "导出复用", desc: "导出成片，定版资产沉淀复用到下一条" },
] as const;

export function FlowStepsBar({ activeIndex = -1 }: { activeIndex?: number }) {
  return (
    <ol className="flex flex-wrap items-center gap-1" aria-label="创作流程：一句话到导出复用共六步">
      {FLOW_STEPS.map((step, i) => (
        <li key={step.key} className="flex items-center gap-1">
          <span
            title={`${step.label}：${step.desc}`}
            className={`rounded-full px-2 py-1 text-[11px] font-medium ${
              i === activeIndex
                ? "bg-cyan-300 text-[#04121d]"
                : i < activeIndex
                  ? "bg-emerald-400/15 text-emerald-300"
                  : "bg-white/6 text-[#c9c9d1]"
            }`}
          >
            {i + 1}. {step.label}
          </span>
          {i < FLOW_STEPS.length - 1 && <span className="text-[10px] text-[var(--dim)]">→</span>}
        </li>
      ))}
    </ol>
  );
}

/* ---------------- 权限分级 ---------------- */

export type PermissionLevel = "auto" | "confirm-generate" | "confirm-delete";

export const PERMISSION_META: Record<
  PermissionLevel,
  { label: string; desc: string }
> = {
  auto: { label: "自动", desc: "生成和删除都直接执行，不打断你" },
  "confirm-generate": {
    label: "生成前确认",
    desc: "每次生成前先弹确认，Agent 也只建节点不生成",
  },
  "confirm-delete": {
    label: "删除确认",
    desc: "生成照常，删除节点前先弹确认防误删",
  },
};

const PERMISSION_KEY = "muse-canvas-permission-v1";
export function loadPermission(): PermissionLevel {
  try {
    const raw = localStorage.getItem(PERMISSION_KEY);
    if (raw === "confirm-generate" || raw === "confirm-delete") return raw;
  } catch {
    /* storage unavailable: default 自动 */
  }
  return "auto";
}
export function savePermission(level: PermissionLevel): void {
  try {
    localStorage.setItem(PERMISSION_KEY, level);
  } catch {
    /* ignore */
  }
}

/* ---------------- 四视图 ---------------- */

export type ViewMode = "canvas" | "list" | "grid" | "tree";

export const VIEW_MODES: Array<{ value: ViewMode; label: string }> = [
  { value: "canvas", label: "画布" },
  { value: "list", label: "列表" },
  { value: "grid", label: "宫格" },
  { value: "tree", label: "导航树" },
];

// Minimal node shape the alternate views need — App passes its real
// CanvasNode objects, which structurally satisfy this.
export type FlowNode = {
  id: string;
  title: string;
  type: string;
  status: string;
  content: string;
  mediaUrl: string;
  posterUrl: string;
  thumbUrl: string;
  groupId: string | null;
  review: string;
  genStage: string;
  sequenceIds: string[];
};

const TYPE_LABEL: Record<string, string> = {
  text: "文本",
  image: "图片",
  video: "视频",
  audio: "音频",
  script: "脚本",
  compose: "视频合成",
  config: "生成配置",
  sequence: "序列",
};
const TYPE_COLOR: Record<string, string> = {
  text: "#38bdf8",
  image: "#a78bfa",
  video: "#fb7185",
  audio: "#fbbf24",
  script: "#34d399",
  compose: "#22d3ee",
  config: "#e879f9",
  sequence: "#f97316",
};
const STATUS_LABEL: Record<string, string> = {
  draft: "草稿",
  pending: "待生成",
  generating: "生成中",
  done: "已完成",
  failed: "生成失败",
};

function thumbOf(node: FlowNode): string {
  if (node.type === "image") return node.thumbUrl || node.mediaUrl;
  if (node.type === "video" || node.type === "compose") return node.posterUrl;
  return "";
}

function stageChip(node: FlowNode): string {
  if (node.genStage === "sample") return "样片";
  if (node.genStage === "final") return "正片";
  return "";
}

export function AlternateView({
  mode,
  nodes,
  edges,
  groups,
  selectedIds,
  onLocate,
  onSelect,
  onJoinChat,
}: {
  mode: Exclude<ViewMode, "canvas">;
  nodes: FlowNode[];
  edges: Array<{ id: string; from: string; to: string }>;
  groups: Array<{ id: string; title: string }>;
  selectedIds: string[];
  onLocate: (node: FlowNode) => void;
  onSelect: (ids: string[]) => void;
  onJoinChat: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const groupTitle = useMemo(
    () => new Map(groups.map((g) => [g.id, g.title])),
    [groups],
  );
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        (TYPE_LABEL[n.type] ?? "").includes(q),
    );
  }, [nodes, query]);

  const row = (node: FlowNode, depth = 0) => {
    const thumb = thumbOf(node);
    const selected = selectedIds.includes(node.id);
    return (
      <div
        key={`${node.id}-${depth}`}
        className={`flex items-center gap-2.5 rounded-2xl border px-2.5 py-2 ${
          selected ? "border-cyan-300/50 bg-cyan-400/10" : "border-white/5 bg-white/[0.03]"
        }`}
        style={{ marginLeft: depth * 22 }}
      >
        {thumb ? (
          <img src={thumb} alt="" loading="lazy" decoding="async" className="h-11 w-14 shrink-0 rounded-xl object-cover" />
        ) : (
          <span
            className="grid h-11 w-14 shrink-0 place-items-center rounded-xl bg-white/5 text-[11px] font-medium"
            style={{ color: TYPE_COLOR[node.type] ?? "#9aa7bd" }}
          >
            {TYPE_LABEL[node.type] ?? node.type}
          </span>
        )}
        <button
          type="button"
          aria-label={`定位节点：${node.title}`}
          onClick={() => onLocate(node)}
          className="min-w-0 flex-1 text-left"
        >
          <span className="flex items-center gap-1.5">
            <span className="min-w-0 truncate text-sm font-medium">{node.title}</span>
            {stageChip(node) && (
              <span className="shrink-0 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
                {stageChip(node)}
              </span>
            )}
            {node.review === "pending" && (
              <span className="shrink-0 rounded-full bg-amber-400/15 px-1.5 py-0.5 text-[10px] text-amber-300">待确认</span>
            )}
          </span>
          <span className="mt-0.5 block truncate text-xs text-[var(--dim)]">
            {TYPE_LABEL[node.type] ?? node.type} · {STATUS_LABEL[node.status] ?? node.status}
            {node.groupId && groupTitle.get(node.groupId) ? ` · ${groupTitle.get(node.groupId)}` : ""}
            {node.type === "sequence" ? ` · ${node.sequenceIds.length} 个镜头` : ""}
            {node.content.trim() ? ` · ${node.content.trim().slice(0, 60)}` : ""}
          </span>
        </button>
        <button
          type="button"
          aria-label={`${selected ? "取消选中" : "选中"}节点：${node.title}`}
          aria-pressed={selected}
          onClick={() =>
            onSelect(selected ? selectedIds.filter((id) => id !== node.id) : [...selectedIds, node.id])
          }
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs ${
            selected ? "bg-cyan-300 font-semibold text-[#04121d]" : "bg-white/5 text-[var(--dim)] hover:bg-white/10"
          }`}
        >
          {selected ? <IconCheck size={14} /> : "选"}
        </button>
        <button
          type="button"
          aria-label={`把节点加入对话：${node.title}`}
          onClick={() => onJoinChat([node.id])}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/5 text-cyan-200 hover:bg-cyan-400/20"
        >
          <IconChat size={14} />
        </button>
      </div>
    );
  };

  // 导航树： roots = no incoming edge; children follow edge
  // direction (upstream → downstream), cycle-safe via visited set;
  // nodes trapped in cycles are appended flat so nothing hides.
  const treeRows = useMemo(() => {
    if (mode !== "tree") return [];
    const byId = new Map(filtered.map((n) => [n.id, n]));
    const children = new Map<string, string[]>();
    const hasParent = new Set<string>();
    for (const e of edges) {
      if (!byId.has(e.from) || !byId.has(e.to)) continue;
      children.set(e.from, [...(children.get(e.from) ?? []), e.to]);
      hasParent.add(e.to);
    }
    const out: Array<{ node: FlowNode; depth: number }> = [];
    const visited = new Set<string>();
    const walk = (id: string, depth: number) => {
      if (visited.has(id) || depth > 12) return;
      const node = byId.get(id);
      if (!node) return;
      visited.add(id);
      out.push({ node, depth });
      for (const childId of children.get(id) ?? []) walk(childId, depth + 1);
    };
    for (const node of filtered) if (!hasParent.has(node.id)) walk(node.id, 0);
    for (const node of filtered) if (!visited.has(node.id)) walk(node.id, 0);
    return out;
  }, [mode, filtered, edges]);

  return (
    <div
      className="absolute inset-0 z-20 overflow-y-auto bg-[#05070d]/92 pb-28 pl-[68px] pr-3 pt-[405px] backdrop-blur-sm sm:pl-[76px] sm:pr-6 sm:pt-44"
      role="region"
      aria-label={
        mode === "list" ? "列表视图" : mode === "grid" ? "宫格视图" : "导航树视图"
      }
    >
      <div className="mx-auto w-full max-w-5xl">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex shrink-0 items-center gap-2 whitespace-nowrap text-base font-semibold">
            {mode === "list" ? <IconListManage size={18} /> : mode === "grid" ? <IconLayout size={18} /> : <IconWorkflow size={18} />}
            {mode === "list" ? "列表" : mode === "grid" ? "宫格" : "导航树"}
            <span className="text-xs font-normal text-[var(--dim)]">
              {filtered.length}/{nodes.length} 个节点 · 和画布同一份数据，点节点回画布定位
            </span>
          </h2>
          <span className="flex-1" />
          <label className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]">
              <IconSearch size={14} />
            </span>
            <input
              aria-label="在当前视图搜索节点"
              value={query}
              placeholder="搜索节点…"
              onChange={(e) => setQuery(e.target.value)}
              className="w-36 rounded-full border border-white/10 bg-black/40 py-2 pl-8 pr-3 text-sm outline-none placeholder:text-[var(--dim)] focus:border-cyan-300/40 sm:w-44"
            />
          </label>
        </div>

        {filtered.length === 0 ? (
          <p className="mt-10 text-center text-sm leading-relaxed text-[var(--dim)]">
            {nodes.length === 0
              ? "画布上还没有节点。切回画布建几个节点，或去灵感库一键套用一套流程。"
              : "没有匹配的节点，换个关键词看看。"}
          </p>
        ) : mode === "grid" ? (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {filtered.map((node) => {
              const thumb = thumbOf(node);
              const selected = selectedIds.includes(node.id);
              return (
                <div
                  key={node.id}
                  className={`overflow-hidden rounded-3xl border ${
                    selected ? "border-cyan-300/60" : "border-white/8"
                  } bg-white/[0.03]`}
                >
                  <button
                    type="button"
                    aria-label={`定位节点：${node.title}`}
                    onClick={() => onLocate(node)}
                    className="block w-full text-left"
                  >
                    {thumb ? (
                      <img src={thumb} alt={node.title} loading="lazy" decoding="async" className="aspect-[4/3] w-full object-cover" />
                    ) : (
                      <span
                        className="grid aspect-[4/3] w-full place-items-center bg-white/[0.04] px-3 text-center text-sm font-medium"
                        style={{ color: TYPE_COLOR[node.type] ?? "#9aa7bd" }}
                      >
                        {TYPE_LABEL[node.type] ?? node.type}
                        {node.type === "sequence" ? ` · ${node.sequenceIds.length} 镜` : ""}
                      </span>
                    )}
                    <span className="block truncate px-3 pt-2 text-sm font-medium">{node.title}</span>
                    <span className="block truncate px-3 pb-1 text-xs text-[var(--dim)]">
                      {STATUS_LABEL[node.status] ?? node.status}
                      {stageChip(node) ? ` · ${stageChip(node)}` : ""}
                      {node.review === "pending" ? " · 待确认" : ""}
                    </span>
                  </button>
                  <div className="flex gap-1.5 px-3 pb-3">
                    <button
                      type="button"
                      aria-label={`${selected ? "取消选中" : "选中"}节点：${node.title}`}
                      aria-pressed={selected}
                      onClick={() =>
                        onSelect(selected ? selectedIds.filter((id) => id !== node.id) : [...selectedIds, node.id])
                      }
                      className={`flex-1 rounded-full py-1.5 text-xs ${
                        selected ? "bg-cyan-300 font-semibold text-[#04121d]" : "bg-white/5 text-[#c9c9d1] hover:bg-white/10"
                      }`}
                    >
                      {selected ? "已选" : "选中"}
                    </button>
                    <button
                      type="button"
                      aria-label={`把节点加入对话：${node.title}`}
                      onClick={() => onJoinChat([node.id])}
                      className="flex-1 rounded-full bg-cyan-400/10 py-1.5 text-xs text-cyan-200 hover:bg-cyan-400/20"
                    >
                      加入对话
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : mode === "tree" ? (
          <div className="mt-4 space-y-1.5">
            <p className="pb-1 text-xs text-[var(--dim)]">
              按连线方向排：上游在上、下游缩进在下，看清谁喂给谁、卡在哪一步。
            </p>
            {treeRows.map(({ node, depth }) => row(node, depth))}
          </div>
        ) : (
          <div className="mt-4 space-y-1.5">{filtered.map((node) => row(node))}</div>
        )}
      </div>
    </div>
  );
}

/* ---------------- 灵感库 ---------------- */

export type InspirationPlanNode = {
  type: "text" | "script" | "image" | "video" | "audio" | "sequence" | "compose";
  title: string;
  content: string;
  genStage?: "none" | "sample" | "final";
};

export type Inspiration = {
  id: string;
  category: string;
  title: string;
  desc: string;
  steps: string[];
  brief: string;
  plan: InspirationPlanNode[];
};

export const INSPIRATION_CATEGORIES = ["全部", "短剧", "带货", "舞蹈", "科普", "广告", "日常"];

export const INSPIRATIONS: Inspiration[] = [
  {
    id: "drama-rebirth",
    category: "短剧",
    title: "重生逆袭短剧一集",
    desc: "一句话梗概 → 角色定版 → 分镜表 → 样片验证 → 镜头入序列成片",
    steps: ["写一句话梗概和集尾钩子", "角色三视图+场景定版", "分镜表拆到秒", "先出样片分镜图验证脸和构图", "确认后出正片镜头，入序列合成"],
    brief: "做一集竖版重生逆袭短剧：主角重生回关键节点，当场翻盘，集尾留悬念钩子。",
    plan: [
      { type: "text", title: "一句话梗概", content: "主角重生回命运转折点，当场做出和上一世相反的选择，集尾钩子：____（在这里改成你的故事）" },
      { type: "image", title: "角色卡-主角", content: "角色三视图：同一角色正面/侧面/背面全身并排，纯色背景，脸型五官发型服装体型三面完全一致，写清长相与服装" },
      { type: "script", title: "第1集·分镜表", content: "按梗概拆分镜：镜号/时长/景别/画面提示词/台词，台词标角色音色" },
      { type: "image", title: "镜01分镜图·样片", content: "根据 @角色卡-主角 生成本镜分镜图，严格保持同一人物，只换动作表情机位；先低清样片验证", genStage: "sample" },
      { type: "video", title: "镜01", content: "以 @镜01分镜图·样片 为首帧，动作过程+运镜+台词口型，尾帧衔接下一镜" },
      { type: "sequence", title: "第1集·序列", content: "镜头按播放顺序排好，入时间线合成整集" },
      { type: "compose", title: "第1集·成片", content: "按序列顺序拼接镜头并混入配音，拼成整集" },
    ],
  },
  {
    id: "drama-suspense",
    category: "短剧",
    title: "悬疑反转 30 秒",
    desc: "一个场景、两次反转，靠样片先验节奏再出正片",
    steps: ["定一个封闭场景和反转点", "场景图定版", "6 镜分镜表", "样片验反转节奏", "正片+音效入序列"],
    brief: "30 秒悬疑反转短片：一个封闭场景里，主角发现身边人身份反转，最后一镜再反转。",
    plan: [
      { type: "text", title: "反转设计", content: "场景：____；表面真相：____；第一次反转：____；结尾再反转：____" },
      { type: "image", title: "场景-定版", content: "悬疑氛围空镜场景图：光线压暗、一个视觉焦点道具，无人物" },
      { type: "script", title: "分镜表", content: "6 镜拆分：每镜时长/景别/画面/音效提示，反转镜单独标注" },
      { type: "video", title: "反转镜·样片", content: "先低清样片验证反转节奏和表情，确认后再出正片", genStage: "sample" },
      { type: "sequence", title: "悬疑序列", content: "6 镜按顺序排，入时间线" },
      { type: "compose", title: "悬疑成片", content: "拼接镜头，混入环境音效" },
    ],
  },
  {
    id: "commerce-ugc",
    category: "带货",
    title: "UGC 口播带货",
    desc: "痛点钩子 → 产品定版 → 口播样片 → 正片+字幕感画面",
    steps: ["写痛点钩子和卖点", "产品图定版保外观一致", "口播稿分段", "样片验口播节奏", "正片入序列合成"],
    brief: "一条 UGC 口播带货视频：前 3 秒痛点钩子，产品展示+使用场景，结尾行动号召。",
    plan: [
      { type: "text", title: "卖点与钩子", content: "产品：____；痛点钩子：____；核心卖点三条：____" },
      { type: "image", title: "产品定版图", content: "产品设定图：外观配色Logo清晰，纯色背景，后续每镜引用保一致" },
      { type: "script", title: "口播分镜表", content: "按钩子/展示/场景/号召分段，台词口语化" },
      { type: "video", title: "口播镜·样片", content: "引用 @产品定版图，先样片验证口播节奏与产品露出", genStage: "sample" },
      { type: "audio", title: "口播配音", content: "口播台词全文，标音色和情绪" },
      { type: "sequence", title: "带货序列", content: "镜头顺序排好入时间线" },
      { type: "compose", title: "带货成片", content: "拼接+混口播轨" },
    ],
  },
  {
    id: "commerce-unbox",
    category: "带货",
    title: "开箱测评三段式",
    desc: "开箱惊喜 → 上手实测 → 结论推荐，产品全程定版引用",
    steps: ["定测评结论先行", "产品+桌面场景定版", "三段分镜", "样片验特写质感", "正片合成"],
    brief: "开箱测评视频：开箱第一印象、上手实测、结论推荐，节奏明快。",
    plan: [
      { type: "text", title: "测评结论", content: "产品：____；一句话结论：____；实测三项：____" },
      { type: "image", title: "产品与桌面定版", content: "产品在桌面场景的设定图，光线干净，后续引用" },
      { type: "script", title: "三段分镜表", content: "开箱/实测/结论三段，每段镜头与台词" },
      { type: "video", title: "特写镜·样片", content: "样片验证产品特写质感和手部动作", genStage: "sample" },
      { type: "sequence", title: "测评序列", content: "按三段顺序排镜头" },
      { type: "compose", title: "测评成片", content: "拼接成片" },
    ],
  },
  {
    id: "dance-ref",
    category: "舞蹈",
    title: "参考舞蹈复刻",
    desc: "参考视频锁节奏 → 角色定版 → 分段样片 → 合成整舞",
    steps: ["放参考舞蹈视频并锁风格节奏", "角色图定版锁脸锁服装", "按动作分段", "每段先样片验动作", "正片段入序列合成"],
    brief: "照参考舞蹈视频复刻一段舞：风格速度流畅度跟随参考，角色锁脸锁服装。",
    plan: [
      { type: "text", title: "风格锁定", content: "参考视频的风格/速度/流畅度/质感：____；段数与每段时长：____" },
      { type: "image", title: "角色卡-舞者", content: "舞者全身定妆图：脸型发型服装体型锁定，完整不裁切" },
      { type: "video", title: "舞蹈段1·样片", content: "参考视频生视频，引用 @角色卡-舞者，先样片验动作节奏", genStage: "sample" },
      { type: "video", title: "舞蹈段2", content: "续段：接上一段尾帧动作继续" },
      { type: "sequence", title: "舞蹈序列", content: "各段按顺序排，入时间线" },
      { type: "compose", title: "舞蹈成片", content: "拼接各段，音乐匹配节奏" },
    ],
  },
  {
    id: "dance-scene",
    category: "舞蹈",
    title: "同脸换景跳舞",
    desc: "同一张脸同一支舞，每天换一个场景发一条",
    steps: ["角色定版一次", "首帧图换场景", "样片验脸一致性", "正片生成", "封面+发布文案"],
    brief: "同一角色在不同场景跳同一支舞：脸和服装不变，只换背景天气氛围。",
    plan: [
      { type: "image", title: "角色卡-舞者", content: "角色三视图定版：脸型五官发型服装体型锁定" },
      { type: "image", title: "首帧图·新场景", content: "引用 @角色卡-舞者，同一人物站在新场景里，舞蹈起始姿势" },
      { type: "video", title: "舞蹈视频·样片", content: "以 @首帧图·新场景 为首帧跳舞，样片先验脸一致性", genStage: "sample" },
      { type: "image", title: "封面", content: "吸睛封面：主体大特写+场景氛围+标题大字位置" },
    ],
  },
  {
    id: "science-explain",
    category: "科普",
    title: "一分钟科普讲解",
    desc: "一个问题 → 讲解员定版 → 示意画面 → 配音合成",
    steps: ["定一个具体问题", "讲解员/主体定版", "讲解分镜表", "示意画面样片", "配音+画面合成"],
    brief: "一分钟科普：用通俗比喻讲清一个科学问题，讲解员出镜+示意画面交替。",
    plan: [
      { type: "text", title: "问题与比喻", content: "问题：____；核心比喻：____；结论一句：____" },
      { type: "image", title: "讲解员定版", content: "讲解员半身设定图，亲和表情，纯色背景" },
      { type: "script", title: "讲解分镜表", content: "每段台词通俗易懂，标示意画面" },
      { type: "image", title: "示意画面·样片", content: "关键概念示意图，先样片验准确性", genStage: "sample" },
      { type: "audio", title: "讲解配音", content: "讲解台词全文，标停顿" },
      { type: "sequence", title: "科普序列", content: "画面段按讲解顺序排" },
      { type: "compose", title: "科普成片", content: "拼接+混配音" },
    ],
  },
  {
    id: "science-history",
    category: "科普",
    title: "历史人物小传",
    desc: "人物定版 → 三个关键节点 → 旁白成片",
    steps: ["选人物和三个节点", "人物形象定版", "节点分镜", "样片验年代质感", "旁白合成"],
    brief: "历史人物一分钟小传：三个关键节点讲清一生转折，画面有年代质感。",
    plan: [
      { type: "text", title: "三个节点", content: "人物：____；节点一/二/三：____" },
      { type: "image", title: "人物定版", content: "历史人物形象设定图：服饰发型符合年代" },
      { type: "script", title: "小传分镜表", content: "三节点分镜+旁白台词" },
      { type: "video", title: "节点镜·样片", content: "样片验证年代质感与人物一致性", genStage: "sample" },
      { type: "audio", title: "旁白", content: "旁白全文，沉稳音色" },
      { type: "sequence", title: "小传序列", content: "节点镜头排序" },
      { type: "compose", title: "小传成片", content: "拼接+旁白" },
    ],
  },
  {
    id: "ad-brand",
    category: "广告",
    title: "电影感品牌广告",
    desc: "3 秒钩子 → 产品特写 → 情绪高潮 → 品牌定格",
    steps: ["定品牌调性和钩子", "产品/主体定版", "广告分镜表", "样片验光影质感", "正片+品牌定格"],
    brief: "电影感品牌广告：3 秒钩子、产品特写、情绪高潮、品牌收尾定格。",
    plan: [
      { type: "text", title: "品牌调性", content: "品牌：____；调性关键词：____；钩子画面：____" },
      { type: "image", title: "产品定版图", content: "产品设定图：质感光影拉满，后续引用" },
      { type: "script", title: "广告分镜表", content: "钩子/特写/高潮/定格四段分镜" },
      { type: "video", title: "钩子镜·样片", content: "样片验证光影和镜头语言", genStage: "sample" },
      { type: "sequence", title: "广告序列", content: "四段镜头排序" },
      { type: "compose", title: "广告成片", content: "拼接成片，尾帧品牌定格" },
    ],
  },
  {
    id: "ad-poster",
    category: "广告",
    title: "活动海报一套",
    desc: "主视觉定版 → 三个版式样片 → 选定出正片",
    steps: ["定活动信息和主视觉", "主视觉图定版", "三版式样片", "选一版出高清正片", "沉淀为模板复用"],
    brief: "活动海报：主视觉+标题大字，先出三个版式样片选定再出高清正片。",
    plan: [
      { type: "text", title: "活动信息", content: "活动名：____；时间地点：____；主标题文案：____" },
      { type: "image", title: "主视觉定版", content: "海报主视觉图：主体突出，留标题排版区" },
      { type: "image", title: "版式样片A", content: "引用 @主视觉定版，版式A：标题在上", genStage: "sample" },
      { type: "image", title: "版式样片B", content: "引用 @主视觉定版，版式B：标题居中大字", genStage: "sample" },
      { type: "image", title: "海报正片", content: "选定版式出高清正片，文字准确", genStage: "final" },
    ],
  },
  {
    id: "daily-vlog",
    category: "日常",
    title: "治愈日常小片",
    desc: "一个日常片段 → 氛围定版 → 样片 → 轻合成",
    steps: ["选一个日常瞬间", "氛围参考图定版", "三镜分镜", "样片验氛围", "合成+轻音乐"],
    brief: "治愈日常小片：一个生活瞬间拍出电影感，慢节奏、暖光、轻音乐。",
    plan: [
      { type: "text", title: "日常瞬间", content: "瞬间：____；情绪：____；结尾画面：____" },
      { type: "image", title: "氛围定版图", content: "暖光氛围参考图：色调和光线定版" },
      { type: "script", title: "三镜分镜", content: "远景/中景/特写三镜" },
      { type: "video", title: "主镜·样片", content: "样片验证氛围和节奏", genStage: "sample" },
      { type: "audio", title: "轻音乐BGM", content: "治愈轻音乐风格描述" },
      { type: "sequence", title: "日常序列", content: "三镜排序" },
      { type: "compose", title: "日常成片", content: "拼接+混BGM" },
    ],
  },
  {
    id: "daily-pet",
    category: "日常",
    title: "萌宠拟人短片",
    desc: "宠物定版锁长相 → 拟人动作样片 → 正片",
    steps: ["宠物照片定版", "拟人场景图", "动作样片验长相", "正片生成", "封面"],
    brief: "萌宠拟人短片：宠物保持原长相，做一件拟人的日常小事，萌点拉满。",
    plan: [
      { type: "image", title: "宠物定版", content: "宠物设定图：毛色花纹体型锁定（可上传自家宠物照片引用）" },
      { type: "image", title: "拟人场景图", content: "引用 @宠物定版，同一只宠物在拟人场景里" },
      { type: "video", title: "拟人动作·样片", content: "样片验证长相一致性和动作萌点", genStage: "sample" },
      { type: "image", title: "封面", content: "萌宠大特写封面+标题大字位置" },
    ],
  },
];

export function InspirationLibrary({
  open,
  onClose,
  onApply,
  onApplyWithAgent,
}: {
  open: boolean;
  onClose: () => void;
  onApply: (item: Inspiration) => void;
  onApplyWithAgent: (item: Inspiration) => void;
}) {
  const [category, setCategory] = useState("全部");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  if (!open) return null;
  const items = INSPIRATIONS.filter(
    (item) => category === "全部" || item.category === category,
  );
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-3 backdrop-blur-sm sm:p-4"
      onClick={onClose}
    >
      <div
        className="glass-strong sheet-up flex max-h-[92dvh] w-full max-w-3xl flex-col rounded-[28px] p-4 sm:p-5"
        role="dialog"
        aria-label="灵感库"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <span className="text-cyan-300">
            <IconBulb size={19} />
          </span>
          <h2 className="flex-1 text-base font-semibold">灵感库</h2>
          <button
            type="button"
            aria-label="关闭灵感库"
            onClick={onClose}
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-white"
          >
            <IconX size={15} />
          </button>
        </div>
        <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">
          每张卡是一套分步创作流程：一键套用把节点链建到画布上改提示词就能生成，或交给
          Agent 按流程全自动跑。通用流程：
        </p>
        <div className="mt-2">
          <FlowStepsBar />
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="灵感分类">
          {INSPIRATION_CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              aria-label={`灵感分类：${cat}`}
              aria-pressed={category === cat}
              onClick={() => setCategory(cat)}
              className={`min-h-10 rounded-full px-3.5 py-1.5 text-[13px] transition ${
                category === cat
                  ? "bg-white font-semibold text-black"
                  : "bg-white/5 text-[#c9c9d1] hover:bg-white/10"
              }`}
            >
              {cat}
              <span className="ml-1 text-[11px] opacity-70">
                {cat === "全部"
                  ? INSPIRATIONS.length
                  : INSPIRATIONS.filter((i) => i.category === cat).length}
              </span>
            </button>
          ))}
        </div>
        <div className="agent-scroll mt-3 grid min-h-0 flex-1 gap-2.5 overflow-y-auto pr-0.5 sm:grid-cols-2">
          {items.map((item) => {
            const expanded = expandedId === item.id;
            return (
              <article
                key={item.id}
                className="glass-soft rounded-3xl border border-white/10 p-4"
                aria-label={`灵感：${item.title}`}
              >
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-cyan-400/12 px-2 py-0.5 text-[11px] font-medium text-cyan-200">
                    {item.category}
                  </span>
                  <span className="text-[11px] text-[var(--dim)]">{item.plan.length} 个节点</span>
                </div>
                <h3 className="mt-2 text-[15px] font-semibold">{item.title}</h3>
                <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">{item.desc}</p>
                {expanded && (
                  <ol className="mt-2.5 space-y-1.5">
                    {item.steps.map((step, i) => (
                      <li key={step} className="flex gap-2 text-[13px] leading-relaxed text-[#d8d8de]">
                        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-white/8 text-[11px] font-semibold text-cyan-200">
                          {i + 1}
                        </span>
                        {step}
                      </li>
                    ))}
                  </ol>
                )}
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    aria-label={`一键套用灵感：${item.title}`}
                    onClick={() => onApply(item)}
                    className="flex min-h-10 items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-[13px] font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
                  >
                    <IconSparkles size={14} /> 一键套用
                  </button>
                  <button
                    type="button"
                    aria-label={`交给 Agent 按流程做：${item.title}`}
                    onClick={() => onApplyWithAgent(item)}
                    className="flex min-h-10 items-center gap-1.5 rounded-full bg-cyan-400/15 px-3.5 py-1.5 text-[13px] font-medium text-cyan-100 transition hover:bg-cyan-400/25 active:scale-[0.98]"
                  >
                    <IconFilm size={14} /> 交给 Agent
                  </button>
                  <button
                    type="button"
                    aria-label={`${expanded ? "收起" : "查看"}流程步骤：${item.title}`}
                    aria-expanded={expanded}
                    onClick={() => setExpandedId(expanded ? null : item.id)}
                    className="min-h-10 rounded-full px-3 py-1.5 text-[13px] text-[#c9c9d1] hover:bg-white/8"
                  >
                    {expanded ? "收起步骤" : "看步骤"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-[var(--dim)]">
          <IconClapper size={12} />
          套用只建节点不自动生成（不耗额度）；样片节点先低清验证，确认后再出正片。
          <IconImage size={12} />
          <IconVideo size={12} />
        </p>
      </div>
    </div>
  );
}

/* ---------------- Agent 任务卡 ---------------- */

export function AgentTaskCard({
  planLabel,
  pendingLabel,
  progressLabel,
  resultLabel,
  flowIndex,
  onLocateResult,
}: {
  planLabel: string;
  pendingLabel: string;
  progressLabel: string;
  resultLabel: string;
  flowIndex: number;
  onLocateResult?: () => void;
}) {
  const rows: Array<{ label: string; value: string }> = [
    { label: "计划", value: planLabel },
    { label: "待确认", value: pendingLabel },
    { label: "进度", value: progressLabel },
    { label: "结果落点", value: resultLabel },
  ];
  return (
    <div
      className="mt-2 w-full max-w-[88%] rounded-3xl border border-white/8 bg-white/[0.03] px-3.5 py-3"
      role="status"
      aria-label={`Agent 任务卡：${progressLabel}`}
    >
      <div className="flex items-center gap-2">
        <span className="text-[12px] font-semibold text-cyan-100">任务卡</span>
        <span className="min-w-0 flex-1">
          <FlowStepsBar activeIndex={flowIndex} />
        </span>
      </div>
      <dl className="mt-2 space-y-1">
        {rows.map((rowItem) => (
          <div key={rowItem.label} className="flex gap-2 text-[12px] leading-relaxed">
            <dt className="w-14 shrink-0 font-medium text-[var(--dim)]">{rowItem.label}</dt>
            <dd className="min-w-0 flex-1 text-[#d8d8de]">{rowItem.value}</dd>
          </div>
        ))}
      </dl>
      {onLocateResult && (
        <button
          type="button"
          aria-label="定位任务结果节点"
          onClick={onLocateResult}
          className="mt-2 min-h-10 rounded-full bg-cyan-400/15 px-4 py-1.5 text-[13px] font-medium text-cyan-100 transition hover:bg-cyan-400/25 active:scale-[0.98]"
        >
          定位结果节点
        </button>
      )}
    </div>
  );
}
