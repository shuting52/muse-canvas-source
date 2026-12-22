// 直播复刻 P0/P1 (2026-12-21, user: 看直播间功能复刻到空间画布）:
// 计划表自动建文本/配置/结果节点连线、重跑对比、任务五段耗时、
// 框选批量下载。Agent 多任务并行/技能联网入库在服务端 actions，
// 框选加入对话（N)/打组/左侧资产墙同步在 App.tsx 本体。
// Explicitly NO 账号池 (user said 不要账号池）.

import { useEffect, useMemo, useState} from "react";
import { MediaVideo } from "./standalone/mediaView";
import {
IconCheck,
IconDownload,
IconImage,
IconLayers,
IconScript,
IconSparkles,
IconVideo,
IconAudio,
IconText,
IconX,
} from "./icons";

export type LiveNode = {
id: string;
type: string;
title: string;
content: string;
mediaUrl: string;
posterUrl: string;
thumbUrl: string;
version: string;
status: string;
};

/* ---------------- 批量下载 ---------------- */

function extOf(url: string, type: string): string {
const m = url.split("?")[0]?.match(/\.([a-z0-9]{2,5})$/i);
if (m?.[1]) return m[1].toLowerCase();
return type === "video" || type === "compose"
? "mp4"
: type === "audio"
? "mp3"
: type === "image"
? "jpg"
: "txt";
}

function saveBlob(blob: Blob, filename: string) {
const url = URL.createObjectURL(blob);
const a = document.createElement("a");
a.href = url;
a.download = filename;
document.body.appendChild(a);
a.click();
a.remove();
window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// Downloads every selected node that has something to download:
// media nodes fetch their real bytes, text/script/config nodes save
// their content as.txt. Sequential with a small gap so the browser
// does not drop parallel downloads. Returns counts for the toast.
export async function batchDownloadNodes(
nodes: LiveNode[],
): Promise<{ done: number; skipped: number; failed: number}> {
let done = 0;
let skipped = 0;
let failed = 0;
for (const [i, node] of nodes.entries()) {
const safe = (node.title || `节点${i + 1}`).replace(/[\\/:*?"<>|]/g, "_").slice(0, 60);
try {
if (node.mediaUrl &&!node.mediaUrl.startsWith("blob:")) {
const res = await fetch(node.mediaUrl);
if (!res.ok) throw new Error(String(res.status));
saveBlob(await res.blob(), `${safe}.${extOf(node.mediaUrl, node.type)}`);
done += 1;
} else if (node.content.trim()) {
saveBlob(
new Blob([`\n\n${node.content}`], { type: "text/plain;charset=utf-8"}),
`${safe}.txt`,
);
done += 1;
} else {
skipped += 1;
continue;
}
} catch {
failed += 1;
}
await new Promise((r) => window.setTimeout(r, 350));
}
return { done, skipped, failed};
}

/* ---------------- 计划表 ---------------- */

export type PlanKind = "image" | "video" | "text" | "audio";
export type PlanRow = { title: string; kind: PlanKind; prompt: string; count: number};

const KIND_WORDS: Array<{ kind: PlanKind; words: string[]; label: string}> = [
{ kind: "video", words: ["视频", "video", "镜头", "成片"], label: "视频"},
{ kind: "audio", words: ["音频", "配音", "audio", "旁白", "音乐"], label: "音频"},
{ kind: "text", words: ["文本", "文案", "text", "脚本词"], label: "文本"},
{ kind: "image", words: ["图片", "图", "image", "海报", "封面"], label: "图片"},
];

export function planKindLabel(kind: PlanKind): string {
return KIND_WORDS.find((k) => k.kind === kind)?.label?? "图片";
}

// One row per line: 标题 | 类型 | 提示词 | 数量（后两段可省，
// 分隔符 | / ｜ / Tab / 逗号都认）。No separator = whole line is
// the prompt, kind defaults to 图片.
export function parsePlanRows(text: string): PlanRow[] {
const rows: PlanRow[] = [];
for (const raw of text.split(/\r?\n/)) {
const line = raw.trim();
if (!line || /^#/.test(line)) continue;
const parts = line.split(/\s*[|｜\t]\s*/).filter((p) => p.trim());
let title = "";
let kind: PlanKind = "image";
let prompt = line;
let count = 1;
if (parts.length >= 2) {
title = parts[0]?? "";
const rest = parts.slice(1);
const kindPart = rest.find((p) =>
KIND_WORDS.some((k) => k.words.some((w) => p.toLowerCase() === w || p === k.label)),
);
if (kindPart) {
kind =
KIND_WORDS.find((k) =>
k.words.some((w) => kindPart.toLowerCase() === w || kindPart === k.label),
)?.kind?? "image";
}
const countPart = rest.find((p) => /^\d{1,2}\s*(张|条|个)?$/.test(p.trim()));
if (countPart) count = Math.min(8, Math.max(1, parseInt(countPart, 10) || 1));
prompt = rest.filter((p) => p!== kindPart && p!== countPart).join("，") || title;
}
rows.push({
title: (title || prompt).slice(0, 40),
kind,
prompt,
count,
});
if (rows.length >= 30) break;
}
return rows;
}

const PLAN_EXAMPLE = [
"开场海报 | 图片 | 霓虹夜市大字海报，标题逐字「夜市开张」 | 2",
"主角定版 | 图片 | 主角全身定版图，白色背景，服装发型固定",
"开场镜头 | 视频 | 镜头推进夜市街道，人流穿梭，9:16",
"旁白 | 音频 | 热闹夜市开场旁白，年轻女声",
"发布文案 | 文本 | 写三条抖音发布文案带话题",
].join("\n");

export function PlanTablePanel({
open,
onClose,
onBuild,
}: {
open: boolean;
onClose: () => void;
onBuild: (rows: PlanRow[], autoGenerate: boolean) => void;
}) {
const [text, setText] = useState("");
const [autoGenerate, setAutoGenerate] = useState(false);
const rows = useMemo(() => parsePlanRows(text), [text]);
if (!open) return null;
return (
<div
className="absolute inset-0 z-50 grid place-items-center bg-black/55 p-3"
role="dialog"
aria-modal="true"
aria-label="计划表建节点"
onClick={onClose}
>
<div
className="glass-strong glass-pop-center flex max-h-[88dvh] w-full max-w-xl flex-col rounded-[28px] p-4"
onClick={(e) => e.stopPropagation()}
>
<div className="flex items-center gap-2">
<span className="text-cyan-300">
<IconScript size={18} />
</span>
<h2 className="flex-1 text-base font-semibold">计划表 · 自动建节点连线</h2>
<button
type="button"
aria-label="关闭计划表"
onClick={onClose}
className="grid h-9 w-9 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-white"
>
<IconX size={16} />
</button>
</div>
<p className="pt-1 text-xs leading-relaxed text-[var(--dim)]">
一行一条：标题 | 类型（图片/视频/文本/音频）| 提示词 | 数量。每行自动建
「文本节点 → 生成配置节点 → 结果节点」并连线、打成一组，配置节点会组装上游提示词计数生成。
</p>
<textarea
aria-label="计划表内容，一行一条"
value={text}
onChange={(e) => setText(e.target.value)}
rows={8}
placeholder={PLAN_EXAMPLE}
className="agent-scroll mt-2.5 w-full flex-1 resize-none rounded-2xl border border-white/10 bg-black/40 px-3 py-2.5 font-mono text-[13px] leading-relaxed outline-none placeholder:text-[var(--dim)]/70 focus:border-cyan-300/40"
/>
<div className="flex flex-wrap items-center gap-2 pt-2.5">
<button
type="button"
aria-label="填入计划表示例"
onClick={() => setText(PLAN_EXAMPLE)}
className="rounded-full border border-white/12 px-3.5 py-2 text-xs hover:bg-white/5"
>
填示例
</button>
<span className="text-xs text-[var(--dim)]" role="status">
{rows.length
? `解析 ${rows.length} 条 → 建 ${rows.length * 3} 个节点、${rows.length * 2} 条连线`
: "还没解析到条目"}
</span>
<label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-[#d8d8de]">
<input
type="checkbox"
aria-label="建好后立即全部生成"
checked={autoGenerate}
onChange={(e) => setAutoGenerate(e.target.checked)}
className="h-4 w-4 accent-cyan-300"
/>
建好立即生成
</label>
</div>
{rows.length > 0 && (
<ul className="agent-scroll mt-2 max-h-28 overflow-y-auto rounded-2xl bg-black/30 px-3 py-2" aria-label="计划表预览">
{rows.map((row, i) => (
<li key={i} className="flex items-center gap-2 py-0.5 text-xs">
<span className="shrink-0 rounded-full bg-cyan-400/15 px-2 py-0.5 font-medium text-cyan-200">
{planKindLabel(row.kind)}
{row.count > 1? ` ×${row.count}`: ""}
</span>
<span className="min-w-0 flex-1 truncate">{row.title}</span>
<span className="hidden min-w-0 flex-1 truncate text-[var(--dim)] sm:block">{row.prompt}</span>
</li>
))}
</ul>
)}
<button
type="button"
aria-label={`按计划表建 ${rows.length} 组节点并连线`}
disabled={!rows.length}
onClick={() => {
onBuild(rows, autoGenerate);
onClose();
}}
className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-full bg-cyan-300 text-[15px] font-semibold text-[#04121d] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
>
<IconLayers size={16} /> 建 {rows.length} 组节点并连线{autoGenerate? " + 立即生成": ""}
</button>
</div>
</div>
);
}

/* ---------------- 任务五段耗时 ---------------- */

export type FiveStageJob = {
status: string;
createdAt: string;
spawnedAt: string | null;
claimedAt: string | null;
finishedAt: string | null;
updatedAt: string;
};

function fmtSecs(ms: number): string {
const secs = Math.max(0, Math.round(ms / 1000));
if (secs < 60) return `${secs}s`;
return `${Math.floor(secs / 60)}m${String(secs % 60).padStart(2, "0")}s`;
}

// 五段：入队 → 派单 → 接单 → 生成 → 回填完成。每段耗时来自服务端
// 真实时间戳（created/spawned/claimed/finished），当前段实时跳秒，
// 老任务缺戳的段显示 —，不编造。
export function FiveStageTiming({ job, compact = false}: { job: FiveStageJob; compact?: boolean}) {
const active = job.status === "queued" || job.status === "running";
const [now, setNow] = useState(() => Date.now());
useEffect(() => {
if (!active) return;
const t = window.setInterval(() => setNow(Date.now()), 1000);
return () => window.clearInterval(t);
}, [active]);

const t = (v: string | null) => (v? new Date(v).getTime(): null);
const created = t(job.createdAt);
const spawned = t(job.spawnedAt);
const claimed = t(job.claimedAt);
const finished = t(job.finishedAt)?? (!active? t(job.updatedAt): null);
const terminal =!active;

type Stage = { label: string; state: "done" | "active" | "todo" | "failed"; dur: string};
const seg = (
label: string,
from: number | null,
to: number | null,
reached: boolean,
): Stage => {
if (to!== null && from!== null)
return { label, state: "done", dur: fmtSecs(to - from)};
if (reached && active && from!== null)
return { label, state: "active", dur: fmtSecs(now - from)};
if (reached && terminal)
return {
label,
state: job.status === "done" || job.status === "awaiting-backfill"? "done": "failed",
dur: from!== null && finished!== null? fmtSecs(finished - from): "—",
};
return { label, state: "todo", dur: "—"};
};

const stages: Stage[] = [
seg("入队", created, spawned?? claimed, true),
seg("派单", spawned, claimed, spawned!== null),
seg("接单", claimed, claimed, claimed!== null),
seg("生成", claimed, finished, claimed!== null || job.status === "running"),
{
label: job.status === "failed"? "失败": job.status === "cancelled"? "已停": job.status === "awaiting-backfill"? "待回传": "回填完成",
state: terminal? (job.status === "done" || job.status === "awaiting-backfill"? "done": "failed"): "todo",
dur:
terminal && created!== null && finished!== null
? `总 ${fmtSecs(finished - created)}`
: active && created!== null
? `总 ${fmtSecs(now - created)}`
: "—",
},
];
// 接单 is an instant: show its wait-from-spawn instead of 0s.
if (stages[2] && claimed!== null && spawned!== null) {
stages[2] = {...stages[2], state: "done", dur: fmtSecs(claimed - spawned)};
}

return (
<div
className={`flex items-stretch gap-1 ${compact? "": "pt-1"}`}
role="group"
aria-label={`任务五段耗时：${stages.map((s) => `${s.label} ${s.dur}`).join("，")}`}
>
{stages.map((stage, i) => (
<div key={stage.label} className="flex min-w-0 flex-1 items-center gap-1">
<div
className={`min-w-0 flex-1 rounded-lg px-1 py-1 text-center ${
stage.state === "done"
? "bg-emerald-400/12 text-emerald-200"
: stage.state === "active"
? "bg-cyan-400/15 text-cyan-200"
: stage.state === "failed"
? "bg-rose-500/15 text-rose-200"
: "bg-white/4 text-[var(--dim)]"
}`}
>
<div className="truncate text-[10px] leading-tight">
{stage.state === "done"? "✓ ": stage.state === "active"? "● ": ""}
{stage.label}
</div>
<div className="truncate font-mono text-[10px] leading-tight">{stage.dur}</div>
</div>
{i < stages.length - 1 && <span aria-hidden="true" className="shrink-0 text-[9px] text-[var(--dim)]">›</span>}
</div>
))}
</div>
);
}

/* ---------------- 重跑对比 ---------------- */

function CompareSide({
node,
onRerun,
onDownload,
}: {
node: LiveNode;
onRerun: (node: LiveNode) => void;
onDownload: (node: LiveNode) => void;
}) {
const thumb = node.thumbUrl || node.posterUrl || (node.type === "image"? node.mediaUrl: "");
return (
<div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-black/35">
<div className="relative aspect-[4/5] w-full overflow-hidden bg-white/4 sm:aspect-square">
{node.type === "video" || node.type === "compose"? (
node.mediaUrl? (
<MediaVideo src={node.mediaUrl} poster={node.posterUrl || undefined} controls playsInline className="h-full w-full object-contain" aria-label={`对比视频 ${node.title}`} />
): (
<span className="grid h-full place-items-center text-[var(--dim)]"><IconVideo size={30} /></span>
)
): thumb? (
<img src={thumb} alt={node.title} className="h-full w-full object-contain" />
): (
<span className="grid h-full place-items-center px-3 text-center text-xs leading-relaxed text-[var(--dim)]">
{node.content.trim()? node.content.slice(0, 300): "还没有结果，先生成或重跑"}
</span>
)}
{node.version && (
<span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-semibold text-cyan-200">
{node.version}
</span>
)}
</div>
<div className="flex items-center gap-1.5 px-2.5 py-2">
<span className="min-w-0 flex-1 truncate text-xs font-medium" title={node.title}>{node.title}</span>
<button
type="button"
aria-label={`重跑节点 ${node.title}`}
onClick={() => onRerun(node)}
className="flex shrink-0 items-center gap-1 rounded-full bg-cyan-300 px-2.5 py-1.5 text-[11px] font-semibold text-[#04121d] hover:brightness-110"
>
<IconSparkles size={12} /> 重跑
</button>
<button
type="button"
aria-label={`下载节点 ${node.title}`}
onClick={() => onDownload(node)}
className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-white/12 hover:bg-white/5"
>
<IconDownload size={13} />
</button>
</div>
{node.content.trim() && (
<p className="line-clamp-3 px-2.5 pb-2.5 text-[11px] leading-relaxed text-[var(--dim)]">{node.content}</p>
)}
</div>
);
}

export function ComparePanel({
nodes,
candidates,
onPick,
onClose,
onRerun,
onDownload,
}: {
// Exactly the two sides being compared (null = picker mode).
nodes: [LiveNode, LiveNode] | null;
candidates: LiveNode[];
onPick: (ids: [string, string]) => void;
onClose: () => void;
onRerun: (node: LiveNode) => void;
onDownload: (node: LiveNode) => void;
}) {
const [picked, setPicked] = useState<string[]>([]);
if (!nodes && candidates.length === 0) return null;
return (
<div
className="absolute inset-0 z-50 grid place-items-center bg-black/55 p-3"
role="dialog"
aria-modal="true"
aria-label="重跑对比"
onClick={onClose}
>
<div
className="glass-strong glass-pop-center flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-y-auto rounded-[28px] p-4"
onClick={(e) => e.stopPropagation()}
>
<div className="flex items-center gap-2 pb-2.5">
<span className="text-cyan-300"><IconLayers size={18} /></span>
<h2 className="flex-1 text-base font-semibold">重跑对比</h2>
<span className="hidden text-xs text-[var(--dim)] sm:block">左右对照版本/结果，不满意直接重跑一侧</span>
<button
type="button"
aria-label="关闭重跑对比"
onClick={onClose}
className="grid h-9 w-9 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-white"
>
<IconX size={16} />
</button>
</div>
{nodes? (
<div className="flex gap-2.5">
<CompareSide node={nodes[0]} onRerun={onRerun} onDownload={onDownload} />
<CompareSide node={nodes[1]} onRerun={onRerun} onDownload={onDownload} />
</div>
): (
<>
<p className="pb-2 text-xs text-[var(--dim)]">勾选两个有结果的节点并排对比（已选 {picked.length}/2）</p>
<div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
{candidates.slice(0, 40).map((node) => {
const on = picked.includes(node.id);
const thumb = node.thumbUrl || node.posterUrl || (node.type === "image"? node.mediaUrl: "");
return (
<button
key={node.id}
type="button"
aria-label={`${on? "取消选择": "选择"}对比节点 ${node.title}`}
aria-pressed={on}
onClick={() =>
setPicked((cur) =>
on? cur.filter((id) => id!== node.id): [...cur.slice(-1), node.id],
)
}
className={`overflow-hidden rounded-2xl border text-left ${on? "border-cyan-300": "border-white/10"}`}
>
<span className="relative block aspect-square w-full bg-white/4">
{thumb? (
<img src={thumb} alt="" loading="lazy" className="h-full w-full object-cover" />
): (
<span className="grid h-full place-items-center text-[var(--dim)]">
{node.type === "audio"? <IconAudio size={22} />: node.type === "video"? <IconVideo size={22} />: node.type === "image"? <IconImage size={22} />: <IconText size={22} />}
</span>
)}
{on && (
<span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-cyan-300 text-black">
<IconCheck size={12} />
</span>
)}
</span>
<span className="block truncate px-2 py-1.5 text-[11px]">{node.title}{node.version? ` ${node.version}`: ""}</span>
</button>
);
})}
</div>
<button
type="button"
aria-label="开始对比选中的两个节点"
disabled={picked.length!== 2}
onClick={() => {
const [a, b] = picked;
if (a && b) onPick([a, b]);
}}
className="mt-3 flex min-h-11 w-full items-center justify-center rounded-full bg-cyan-300 text-[15px] font-semibold text-[#04121d] hover:brightness-110 disabled:opacity-40"
>
并排对比
</button>
</>
)}
</div>
</div>
);
}

/* ---------------- 额度消耗预估 ---------------- */

// Consumption estimate for one generation (mirrors the server's
// estimateQuota): video = 1 条 per job, image = count 张, audio =
// 1 条; text/script/compose-merge spend no media quota. Estimate
// of consumption only — never a remaining-balance claim.
export function estimateQuotaLabel(
  type: string,
  count: number,
  isCompose = false,
): string {
  if (type === "video" && !isCompose)
    return "预估消耗：视频额度 1 条（按任务数估算，不代表剩余额度）";
  if (type === "image")
    return `预估消耗：图片生成 ${Math.max(1, Math.min(8, count))} 张（不代表剩余额度）`;
  if (type === "audio") return "预估消耗：音频生成 1 条（不代表剩余额度）";
  if (isCompose || type === "compose") return "预估消耗：合成拼片不耗生成额度";
  return "预估消耗：文本/脚本不耗媒体生成额度";
}

export function estimateQuotaBatch(
  items: Array<{ type: string; count: number }>,
): string {
  let video = 0;
  let image = 0;
  let audio = 0;
  for (const item of items) {
    if (item.type === "video") video += 1;
    else if (item.type === "image") image += Math.max(1, Math.min(8, item.count));
    else if (item.type === "audio") audio += 1;
  }
  const parts: string[] = [];
  if (video) parts.push(`视频额度 ${video} 条`);
  if (image) parts.push(`图片 ${image} 张`);
  if (audio) parts.push(`音频 ${audio} 条`);
  return parts.length
    ? `预估消耗：${parts.join(" + ")}（按任务数估算，不代表剩余额度）`
    : "预估消耗：不耗媒体生成额度";
}

/* ---------------- 参考语义开关 ---------------- */

export type RefSemantics = {
  product: boolean;
  person: boolean;
  scene: boolean;
  composition: boolean;
  action: boolean;
  weights: {
    product: number;
    person: number;
    scene: number;
    composition: number;
    action: number;
  };
};

export const REF_SEMANTIC_KEYS = [
  { key: "product", label: "商品" },
  { key: "person", label: "人物" },
  { key: "scene", label: "场景" },
  { key: "composition", label: "构图" },
  { key: "action", label: "动作" },
] as const;

export function refSemanticsSummary(sem: RefSemantics): string {
  const on = REF_SEMANTIC_KEYS.filter((k) => sem[k.key]);
  const off = REF_SEMANTIC_KEYS.filter((k) => !sem[k.key]);
  if (!off.length) return "全部参考";
  return `只参考${on.map((k) => `${k.label}${sem.weights[k.key]}`).join("、") || "（无）"}`;
}

// 只参考商品/人物/场景/构图/动作 + 权重： toggles + weight sliders
// for one reference node. At least one aspect stays on.
export function RefSemanticsEditor({
  nodeTitle,
  value,
  onChange,
  showToast,
}: {
  nodeTitle: string;
  value: RefSemantics;
  onChange: (next: RefSemantics) => void;
  showToast: (msg: string) => void;
}) {
  const onCount = REF_SEMANTIC_KEYS.filter((k) => value[k.key]).length;
  return (
    <div className="space-y-1.5" aria-label={`参考语义：${nodeTitle}`}>
      <p className="text-[11px] leading-relaxed text-[var(--dim)]">
        连到下游生成时，只取打开的方面（权重越高越严格对齐这张参考）；关掉的方面不照抄它。
        当前：{refSemanticsSummary(value)}。
      </p>
      {REF_SEMANTIC_KEYS.map(({ key, label }) => {
        const on = value[key];
        return (
          <div key={key} className="flex items-center gap-2">
            <button
              type="button"
              aria-label={`${on ? "关闭" : "打开"}只参考${label}：${nodeTitle}`}
              aria-pressed={on}
              onClick={() => {
                if (on && onCount <= 1) {
                  showToast("参考语义至少保留一项，全关就等于不参考这张图了");
                  return;
                }
                onChange({ ...value, [key]: !on });
              }}
              className={`flex min-h-9 w-[92px] shrink-0 items-center justify-center gap-1 rounded-full px-2 text-xs font-semibold transition active:scale-[0.98] ${
                on
                  ? "bg-cyan-300 text-[#04121d]"
                  : "border border-white/12 bg-white/[0.04] text-[var(--dim)]"
              }`}
            >
              {on ? "✓ " : ""}只参考{label}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              disabled={!on}
              aria-label={`${label}参考权重：${nodeTitle}`}
              value={value.weights[key]}
              onChange={(e) =>
                onChange({
                  ...value,
                  weights: { ...value.weights, [key]: Number(e.target.value) },
                })
              }
              className="min-w-0 flex-1 accent-cyan-300 disabled:opacity-30"
            />
            <span className="w-9 shrink-0 text-right font-mono text-[11px] text-[var(--dim)]">
              {on ? value.weights[key] : "—"}
            </span>
          </div>
        );
      })}
    </div>
  );
}
