// Nana 导演台面板 — 新增文件。挂载方式见 main.tsx 的两行新增：
// import + <NanaDirectorLauncher />。原项目逻辑零改动；规划走
// nanaDirectorCore 的确定性拆镜，落节点走已有 applyCanvasOps，
// 生成走已有 enqueueGeneration 队列，Agent 精修走 sendAgentMessage。
import { useCallback, useEffect, useMemo, useRef, useState} from "react";
import { api} from "./api";
import {
NANA_SAMPLE_SCRIPT,
NANA_STAGES,
assetGate,
planScript,
type NanaPlan,
} from "./nanaDirectorCore";

type CanvasSummary = { id: string; title: string; nodeCount: number};
type Aspect = "9:16" | "16:9" | "1:1" | "3:4" | "4:5" | "4:3";

interface StoredRun {
plan: NanaPlan;
assetNodeIds: Record<string, string>;
sequenceNodeIds: Record<string, string>;
placedAt: string;
}

const AGENT_TEMPLATE = [
"Nana 导演台（画布版）：按 outline->assets->shots->sequences->prompts->reviewer 六阶段规划剧本。",
"台词原文锁定不改写不新增；不跳阶段；每阶段产物落画布节点连线分区排版。",
"Sequence 同场景内组装、5-15 秒整数、每个 Shot 恰好出现一次。",
"提示词含七个标题（生成规格/导演原则/场景设定/声音设定/氛围与画质/画面内容/生成限制），画面内容内逐 Shot 写 shot1(0s-3s) 整数连续时间轴，台词恰好出现一次。",
"资产门禁：人物/场景/道具没有真实参考图节点时只标缺参考图，禁止生成，不拿文字冒充参考图。",
"同场景串行，上一条尾帧作下一条关系帧，跨场景清空。未经用户确认不触发生成。",
].join("\n");

function storageKey(canvasId: string): string {
return `nana-director:${canvasId}`;
}

function loadRun(canvasId: string): StoredRun | null {
try {
const raw = localStorage.getItem(storageKey(canvasId));
return raw? (JSON.parse(raw) as StoredRun): null;
} catch {
return null;
}
}

export function NanaDirectorLauncher() {
const [open, setOpen] = useState(false);
return (
<>
<button
type="button"
onClick={() => setOpen(true)}
style={{
position: "fixed",
right: 16,
bottom: "calc(16px + env(safe-area-inset-bottom))",
zIndex: 9990,
minHeight: 44,
padding: "10px 18px",
borderRadius: 999,
border: "1px solid rgba(255,255,255,.25)",
background: "#7c3aed",
color: "#fff",
fontSize: 14,
fontWeight: 700,
boxShadow: "0 8px 28px rgba(0,0,0,.45)",
cursor: "pointer",
}}
>
Nana 导演台
</button>
{open && <NanaDirectorPanel onClose={() => setOpen(false)} />}
</>
);
}

function NanaDirectorPanel({ onClose}: { onClose: () => void}) {
const [canvases, setCanvases] = useState<CanvasSummary[]>([]);
const [canvasId, setCanvasId] = useState("");
const [title, setTitle] = useState("Nana导演台项目");
const [script, setScript] = useState("");
const [aspect, setAspect] = useState<Aspect>("9:16");
const [plan, setPlan] = useState<NanaPlan | null>(null);
const [run, setRun] = useState<StoredRun | null>(null);
const [bound, setBound] = useState<Map<string, string>>(new Map());
const [busy, setBusy] = useState("");
const [message, setMessage] = useState("");
const stopRef = useRef(false);

const refreshCanvases = useCallback(async () => {
const res = await api.listCanvases({});
setCanvases(res.canvases);
setCanvasId((prev) => prev || res.canvases[0]?.id || "");
}, []);

useEffect(() => {
void refreshCanvases().catch((e: unknown) =>
setMessage(`读画布列表失败：${e instanceof Error? e.message: String(e)}`),
);
}, [refreshCanvases]);

useEffect(() => {
if (!canvasId) return;
const stored = loadRun(canvasId);
setRun(stored);
if (stored) {
setPlan(stored.plan);
setScript(stored.plan.sourceText);
setTitle(stored.plan.title);
}
}, [canvasId]);

const gate = useMemo(
() => (plan? assetGate(plan, bound): null),
[plan, bound],
);

const refreshGate = useCallback(async () => {
if (!canvasId ||!run) return;
const data = await api.getCanvas({ canvasId});
const next = new Map<string, string>();
for (const [assetId, nodeId] of Object.entries(run.assetNodeIds)) {
const node = data.nodes.find((n) => n.id === nodeId);
if (node && node.mediaUrl) next.set(assetId, nodeId);
}
setBound(next);
}, [canvasId, run]);

useEffect(() => {
void refreshGate().catch(() => undefined);
}, [refreshGate]);

async function ensureCanvas(): Promise<string> {
if (canvasId) return canvasId;
const created = await api.createCanvas({ title: title.trim() || "Nana导演台项目"});
setCanvasId(created.canvas.id);
await refreshCanvases();
return created.canvas.id;
}

function doPlan() {
if (!script.trim()) {
setMessage("先粘贴剧本，或点「填入样例剧本」试流程。");
return;
}
const next = planScript(title, script);
setPlan(next);
setBound(new Map());
setMessage(
next.issues.length === 0
? `拆镜完成：${next.scenes.length} 场、${next.assets.length} 个资产、${next.shots.length} 个镜头、${next.sequences.length} 个段落，校验全过。`
: `拆镜完成但有 ${next.issues.length} 个校验问题，见下方。`,
);
}

async function placeNodes() {
if (!plan) return;
setBusy("落节点中");
try {
const id = await ensureCanvas();
const data = await api.getCanvas({ canvasId: id});
const baseX = data.nodes.reduce((m, n) => Math.max(m, n.x), -500) + 560;
const stamp = Date.now().toString(36);
const nid = (key: string) => `nana-${stamp}-${key}`.slice(0, 64);
const groups = ["剧本", "场景", "资产", "镜头", "段落提示词", "审核"].map(
(label, i) => ({ id: nid(`g${i}`), title: `Nana导演台·${label}`}),
);
type NodeInput = NonNullable<Parameters<typeof api.applyCanvasOps>[0]["nodes"]>[number];
const nodes: NodeInput[] = [];
const edges: Array<{ id: string; from: string; to: string}> = [];
const assetNodeIds: Record<string, string> = {};
const sequenceNodeIds: Record<string, string> = {};
const colX = [0, 440, 880, 1320, 1760, 2200];
const scriptNodeId = nid("script");
nodes.push({
id: scriptNodeId, type: "text", title: `剧本·${plan.title}`,
content: plan.sourceText.slice(0, 20000), x: baseX + (colX[0]?? 0), y: 0,
aspect, duration: 10, groupId: groups[0]?.id?? null, review: "pending", version: "R01",
});
plan.scenes.forEach((scene, i) => {
const nodeId = nid(scene.id);
nodes.push({
id: nodeId, type: "text", title: scene.title,
content: scene.rawText.slice(0, 20000), x: baseX + (colX[1]?? 0), y: i * 340,
aspect, duration: 10, groupId: groups[1]?.id?? null, review: "pending", version: "R01",
studioRole: "scene",
});
edges.push({ id: nid(`e-s-${scene.id}`), from: scriptNodeId, to: nodeId});
});
plan.assets.forEach((asset, i) => {
const nodeId = nid(asset.id);
assetNodeIds[asset.id] = nodeId;
nodes.push({
id: nodeId, type: "image",
title: `${asset.kind === "character"? "人物": asset.kind === "scene"? "场景": "道具"}参考·${asset.name}（缺参考图）`,
content: asset.design, x: baseX + (colX[2]?? 0), y: i * 340,
aspect, duration: 10, groupId: groups[2]?.id?? null, asset: true,
review: "pending", version: "R01",
studioRole: asset.kind === "character"? "character": asset.kind === "scene"? "scene": "prop",
});
});
plan.shots.forEach((shot, i) => {
const nodeId = nid(shot.id);
nodes.push({
id: nodeId, type: "text", title: `镜头${shot.order + 1}·${shot.subject}`,
content: [
`景别：${shot.framing}`, `机位：${shot.camera}`, `动作：${shot.action}`,
`结束状态：${shot.endState}`, `时长候选：${shot.durationSeconds}s`,
...shot.dialogue.map((d) => `台词 ${d.speaker}：「${d.line}」`),
].join("\n"),
x: baseX + (colX[3]?? 0), y: i * 300, aspect, duration: shot.durationSeconds,
groupId: groups[3]?.id?? null, review: "pending", version: "R01",
});
edges.push({ id: nid(`e-sc-${shot.id}`), from: nid(shot.sceneId), to: nodeId});
});
plan.sequences.forEach((seq, i) => {
const nodeId = nid(seq.id);
sequenceNodeIds[seq.id] = nodeId;
nodes.push({
id: nodeId, type: "video", title: seq.title, content: seq.prompt,
x: baseX + (colX[4]?? 0), y: i * 420, aspect, duration: seq.durationSeconds,
resolution: "720p", groupId: groups[4]?.id?? null, review: "pending", version: "R01",
studioRole: "shot-video",
});
for (const shotId of seq.shotIds) {
edges.push({ id: nid(`e-sh-${shotId}`), from: nid(shotId), to: nodeId});
}
for (const assetId of seq.assetIds) {
const from = assetNodeIds[assetId];
if (from) edges.push({ id: nid(`e-as-${seq.id}-${assetId}`), from, to: nodeId});
}
const prev = plan.sequences[i - 1];
if (prev && prev.sceneId === seq.sceneId) {
edges.push({ id: nid(`e-rel-${seq.id}`), from: nid(prev.id), to: nodeId});
}
});
const reviewNodeId = nid("review");
nodes.push({
id: reviewNodeId, type: "text", title: "导演台审核",
content: [
`场景 ${plan.scenes.length} / 资产 ${plan.assets.length} / 镜头 ${plan.shots.length} / 段落 ${plan.sequences.length}`,
`总时长 ${plan.sequences.reduce((a, s) => a + s.durationSeconds, 0)}s`,
plan.issues.length? `校验问题：\n${plan.issues.join("\n")}`: "校验：全过（时长/覆盖/时间轴/台词）。",
"资产门禁：资产节点绑上真实参考图前禁止生成。",
].join("\n"),
x: baseX + (colX[5]?? 0), y: 0, aspect, duration: 10,
groupId: groups[5]?.id?? null, review: "pending", version: "R01",
});
for (const seq of plan.sequences) {
edges.push({ id: nid(`e-rv-${seq.id}`), from: nid(seq.id), to: reviewNodeId});
}
for (let i = 0; i < nodes.length; i += 60) {
await api.applyCanvasOps({
canvasId: id,
groups: i === 0? groups: [],
nodes: nodes.slice(i, i + 60),
edges: i === 0? edges.slice(0, 240): [],
updates: [],
});
}
if (edges.length > 240) {
await api.applyCanvasOps({ canvasId: id, groups: [], nodes: [], edges: edges.slice(240, 480), updates: []});
}
const stored: StoredRun = {
plan, assetNodeIds, sequenceNodeIds, placedAt: new Date().toISOString(),
};
localStorage.setItem(storageKey(id), JSON.stringify(stored));
setRun(stored);
setBound(new Map());
setMessage(`已落 ${nodes.length} 个节点、${edges.length} 条连线到画布。资产节点还是缺参考图状态，绑图后点「刷新门禁」。`);
} catch (e) {
setMessage(`落节点失败：${e instanceof Error? e.message: String(e)}`);
} finally {
setBusy("");
}
}

async function agentRefine() {
if (!script.trim()) {
setMessage("先粘贴剧本再交 Agent 精修。");
return;
}
setBusy("交 Agent 中");
try {
const id = await ensureCanvas();
const res = await api.sendAgentMessage({
canvasId: id,
sessionId: null,
content: `用 Nana 导演台协议规划下面剧本，只建节点不生成，资产缺参考图就标缺图停在门禁前。\n\n${script}`,
skillName: "Nana 导演台（画布版）",
skillTemplate: AGENT_TEMPLATE,
settings: {
mode: "confirm", mediaKind: "video", model: "智能模型",
aspect: aspect === "9:16"? "9:16": aspect === "16:9"? "16:9": "智能",
resolution: "720P", duration: 10, style: "", count: 1,
permission: "confirm-generate", studio: null, voice: "",
},
attachments: [],
references: [],
});
setMessage(res.spawned? "已交画布 Agent 精修，进度在画布 Agent 面板看。": `Agent 未启动：${res.error?? "未知原因"}`);
} catch (e) {
setMessage(`交 Agent 失败：${e instanceof Error? e.message: String(e)}`);
} finally {
setBusy("");
}
}

async function generateSerial() {
if (!plan ||!run ||!gate) return;
await refreshGate();
if (!gate.pass) {
setMessage(`资产门禁未过：还缺 ${gate.missing.map((m) => m.name).join("、")} 的参考图，已阻止生成。`);
return;
}
if (plan.issues.length > 0) {
setMessage("校验未全过，已阻止生成。先修下方问题。");
return;
}
if (!window.confirm(`将按顺序生成 ${plan.sequences.length} 条视频，会花生成额度。确认开始？`)) return;
stopRef.current = false;
setBusy("串行生成中");
try {
let prevPoster = "";
let prevSceneId = "";
for (const seq of plan.sequences) {
if (stopRef.current) {
setMessage("已停止后续生成，已生成的保留。");
return;
}
const nodeId = run.sequenceNodeIds[seq.id];
if (!nodeId) continue;
const data = await api.getCanvas({ canvasId});
const referenceMedia = seq.assetIds.flatMap((assetId) => {
const assetNodeId = run.assetNodeIds[assetId];
const node = data.nodes.find((n) => n.id === assetNodeId);
if (!node?.mediaUrl) return [];
const asset = plan.assets.find((a) => a.id === assetId);
return [{
nodeId: node.id, title: node.title, type: "image" as const,
url: node.mediaUrl, content: "",
role: asset?.kind === "character"? "character-three-view": asset?.kind === "scene"? "scene": "prop",
}];
});
if (prevPoster && prevSceneId === seq.sceneId) {
referenceMedia.push({
nodeId: "", title: "上一条关系帧", type: "image" as const,
url: prevPoster, content: "", role: "storyboard-frame",
});
}
setMessage(`生成中：${seq.title}（${seq.durationSeconds}s）`);
const job = await api.enqueueGeneration({
canvasId, nodeId, nodeType: "video", title: seq.title,
content: seq.prompt, prompt: seq.prompt,
params: { model: "Muse Video", aspect, resolution: "720p", duration: seq.durationSeconds, count: 1, textLock: null},
referenceMedia: referenceMedia.slice(0, 10),
agentRunId: null,
});
let done = false;
for (let attempt = 0; attempt < 120 &&!stopRef.current; attempt += 1) {
await new Promise((r) => window.setTimeout(r, 5000));
const status = await api.generationStatus({ canvasId});
const current = status.jobs.find((j) => j.id === job.jobId);
if (current?.status === "done") {
prevPoster = current.resultPosterUrl || "";
prevSceneId = seq.sceneId;
done = true;
break;
}
if (current?.status === "failed" || current?.status === "cancelled") {
setMessage(`${seq.title} 生成失败：${current.error || current.status}，已停下，后面没生成。`);
return;
}
}
if (!done) {
setMessage(`${seq.title} 等待超时，已停下串行队列，去画布看该节点状态。`);
return;
}
}
setMessage("全部段落生成完成。关系帧用的是上一条海报帧参考，真尾帧抽取未实现，连续性请抽帧核。");
} catch (e) {
setMessage(`生成失败：${e instanceof Error? e.message: String(e)}`);
} finally {
setBusy("");
}
}

const stageDone = (stage: string): boolean => {
if (!plan) return false;
if (stage === "reviewer") return plan.issues.length === 0;
return true;
};

return (
<div
style={{
position: "fixed", inset: 0, zIndex: 9991,
background: "rgba(3,5,10,.72)", display: "flex", justifyContent: "flex-end",
}}
onClick={onClose}
>
<div
style={{
width: "min(560px, 100vw)", height: "100dvh", overflowY: "auto",
background: "#0b0f1a", color: "#eef2f8", padding: "18px 16px 40px",
boxSizing: "border-box",
fontFamily: '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,sans-serif',
}}
onClick={(e) => e.stopPropagation()}
>
<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center"}}>
<h2 style={{ margin: 0, fontSize: 19}}>Nana 导演台</h2>
<button type="button" onClick={onClose} style={btnGhost}>关闭</button>
</div>
<p style={{ color: "#9aa7bd", fontSize: 13, lineHeight: 1.6}}>
剧本拆镜六阶段：大纲/场景 → 资产 → 镜头 → 段落 → 提示词 → 审核。缺参考图不生成；没你确认不花额度。
</p>
<label style={labelStyle}>目标画布</label>
<select value={canvasId} onChange={(e) => setCanvasId(e.target.value)} style={inputStyle}>
<option value="">新建一张画布</option>
{canvases.map((c) => (
<option key={c.id} value={c.id}>{c.title}（{c.nodeCount} 节点）</option>
))}
</select>
<label style={labelStyle}>项目名</label>
<input value={title} onChange={(e) => setTitle(e.target.value)} style={inputStyle} />
<label style={labelStyle}>画幅</label>
<select value={aspect} onChange={(e) => setAspect(e.target.value as Aspect)} style={inputStyle}>
{(["9:16", "16:9", "1:1", "3:4", "4:5", "4:3"] as Aspect[]).map((a) => (
<option key={a} value={a}>{a}</option>
))}
</select>
<label style={labelStyle}>剧本（场次标题一行，台词写「角色：台词」，画面写…）</label>
<textarea
value={script}
onChange={(e) => setScript(e.target.value)}
rows={10}
placeholder="粘贴完整剧本…"
style={{...inputStyle, resize: "vertical", lineHeight: 1.6}}
/>
<div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12}}>
<button type="button" style={btnGhost} onClick={() => setScript(NANA_SAMPLE_SCRIPT)}>填入样例剧本</button>
<button type="button" style={btnPrimary} onClick={doPlan}>本地拆镜规划</button>
<button type="button" style={btnGhost} disabled={Boolean(busy)} onClick={() => void agentRefine()}>交 Agent 精修</button>
</div>
{plan && (
<>
<div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 16}}>
{NANA_STAGES.map((s) => (
<span key={s.id} style={{
padding: "4px 10px", borderRadius: 999, fontSize: 12,
background: stageDone(s.id)? "#14532d": "#3f1d1d",
color: "#fff",
}}>
{stageDone(s.id)? "✓ ": "✗ "}{s.label}
</span>
))}
</div>
<p style={{ fontSize: 13, color: "#c6d0e0", lineHeight: 1.7}}>
{plan.scenes.length} 场 · {plan.assets.length} 资产 · {plan.shots.length} 镜头 ·{" "}
{plan.sequences.length} 段落 · 总时长 {plan.sequences.reduce((a, s) => a + s.durationSeconds, 0)}s
</p>
{plan.sequences.map((seq) => (
<details key={seq.id} style={{ marginBottom: 8, background: "#111827", borderRadius: 10, padding: "8px 12px"}}>
<summary style={{ cursor: "pointer", fontSize: 13}}>
{seq.title} · {seq.durationSeconds}s · {seq.shotIds.length} 镜
</summary>
<pre style={{ whiteSpace: "pre-wrap", fontSize: 12, lineHeight: 1.6, color: "#c6d0e0"}}>{seq.prompt}</pre>
</details>
))}
{plan.issues.length > 0 && (
<div style={{ background: "#3f1d1d", borderRadius: 10, padding: "10px 12px", fontSize: 13, lineHeight: 1.7}}>
{plan.issues.map((issue) => <div key={issue}>✗ {issue}</div>)}
</div>
)}
{gate && (
<div style={{ background: "#111827", borderRadius: 10, padding: "10px 12px", marginTop: 10, fontSize: 13, lineHeight: 1.8}}>
<strong>资产门禁{gate.pass? "：已通过 ✓": "：未通过，禁止生成"}</strong>
{gate.items.map((item) => (
<div key={item.assetId}>{item.bound? "✓": "✗ 缺参考图"} {item.name}</div>
))}
</div>
)}
<div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14}}>
<button type="button" style={btnPrimary} disabled={Boolean(busy)} onClick={() => void placeNodes()}>落到画布节点</button>
<button type="button" style={btnGhost} disabled={Boolean(busy) ||!run} onClick={() => void refreshGate()}>刷新门禁</button>
<button
type="button" style={btnDanger}
disabled={Boolean(busy) ||!run ||!gate?.pass || plan.issues.length > 0}
onClick={() => void generateSerial()}
>
确认后串行生成
</button>
{busy === "串行生成中" && (
<button type="button" style={btnGhost} onClick={() => { stopRef.current = true;}}>停止后续生成</button>
)}
</div>
</>
)}
{busy && <p style={{ color: "#fbbf24", fontSize: 13}}>{busy}…</p>}
{message && <p style={{ color: "#a7f3d0", fontSize: 13, lineHeight: 1.7}}>{message}</p>}
</div>
</div>
);
}

const labelStyle: React.CSSProperties = {
display: "block", marginTop: 14, marginBottom: 6, fontSize: 13, color: "#9aa7bd",
};
const inputStyle: React.CSSProperties = {
width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 10,
border: "1px solid rgba(255,255,255,.16)", background: "#111827", color: "#eef2f8",
fontSize: 14,
};
const btnPrimary: React.CSSProperties = {
minHeight: 44, padding: "10px 18px", borderRadius: 999, border: "none",
background: "#7c3aed", color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer",
};
const btnGhost: React.CSSProperties = {
minHeight: 44, padding: "10px 16px", borderRadius: 999,
border: "1px solid rgba(255,255,255,.25)", background: "transparent",
color: "#eef2f8", fontSize: 14, cursor: "pointer",
};
const btnDanger: React.CSSProperties = {
minHeight: 44, padding: "10px 18px", borderRadius: 999, border: "none",
background: "#b91c1c", color: "#fff", fontSize: 14, fontWeight: 700, cursor: "pointer",
};
