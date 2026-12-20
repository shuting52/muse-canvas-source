// Nana 导演台（画布版）核心逻辑 — 新增文件，不改原项目任何逻辑。
//
// Ported from the Agent-owned planning protocol of
// nawusijia/Nana_Animation_auto (MIT): outline -> assets -> shots ->
// sequences -> prompts -> reviewer, with locked dialogue, 5-15s
// integer sequences, seven-heading prompts and an asset gate.
// Planning here is deterministic (rule-based parsing) so it works
// offline in the panel; the panel can also hand the same script to
// the canvas Agent for a creative pass. Generation itself always
// goes through the canvas' existing generation queue.

export type NanaStage =
| "outline"
| "assets"
| "shots"
| "sequences"
| "prompts"
| "reviewer";

export const NANA_STAGES: Array<{ id: NanaStage; label: string}> = [
{ id: "outline", label: "大纲/场景"},
{ id: "assets", label: "资产"},
{ id: "shots", label: "镜头"},
{ id: "sequences", label: "段落"},
{ id: "prompts", label: "提示词"},
{ id: "reviewer", label: "审核"},
];

export interface NanaAsset {
id: string;
kind: "character" | "scene" | "prop";
name: string;
design: string;
}

export interface NanaShot {
id: string;
sceneId: string;
order: number;
durationSeconds: number;
sourceText: string;
framing: string;
camera: string;
subject: string;
action: string;
endState: string;
dialogue: Array<{ speaker: string; line: string}>;
assetIds: string[];
}

export interface NanaScene {
id: string;
title: string;
rawText: string;
location: string;
}

export interface NanaSequence {
id: string;
sceneId: string;
order: number;
title: string;
shotIds: string[];
durationSeconds: number;
assetIds: string[];
prompt: string;
endState: string;
}

export interface NanaPlan {
title: string;
sourceText: string;
scenes: NanaScene[];
assets: NanaAsset[];
shots: NanaShot[];
sequences: NanaSequence[];
issues: string[];
}

export const NANA_PROMPT_HEADINGS = [
"\u3010生成规格\u3011",
"\u3010导演原则\u3011",
"\u3010场景设定\u3011",
"\u3010声音设定\u3011",
"\u3010氛围与画质\u3011",
"\u3010画面内容\u3011",
"\u3010生成限制\u3011",
] as const;

const SCENE_HEADING =
/^(?:#{1,3}\s*)?(?:第\s*[0-9一二三四五六七八九十]+\s*[场幕集]|场景\s*[0-9一二三四五六七八九十]*|SCENE\s*\d+|INT\.|EXT\.|内景|外景)[^\n]*$/i;
const DIALOGUE_LINE =
/^([^：:\[\]（）()]{1,12})[：:]\s*[「“"']?(.+?)[」”"']?\s*$/;
const ACTION_LINE = /^[\]]\s*(.*)$/;

function cleanLine(line: string): string {
return line.replace(/\s+/g, " ").trim();
}

function splitScenes(source: string): NanaScene[] {
const lines = source.split(/\r?\n/);
const scenes: NanaScene[] = [];
let current: { title: string; body: string[]} | null = null;
for (const raw of lines) {
const line = raw.trim();
if (line && SCENE_HEADING.test(line)) {
if (current && current.body.join("").trim()) {
scenes.push(makeScene(scenes.length, current.title, current.body));
}
current = { title: cleanLine(line.replace(/^#{1,3}\s*/, "")), body: []};
} else if (current) {
current.body.push(raw);
} else if (line) {
current = { title: "第1场", body: [raw]};
}
}
if (current && current.body.join("").trim()) {
scenes.push(makeScene(scenes.length, current.title, current.body));
}
if (scenes.length === 0 && source.trim()) {
scenes.push(makeScene(0, "第1场", source.split(/\r?\n/)));
}
return scenes;
}

function makeScene(index: number, title: string, body: string[]): NanaScene {
const rawText = body.join("\n").trim();
const location =
title.replace(/^(?:第\s*[0-9一二三四五六七八九十]+\s*[场幕集]|场景\s*[0-9一二三四五六七八九十]*)\s*[｜|·:：-]?\s*/, "") ||
title;
return { id: `scene-${index + 1}`, title, rawText, location};
}

interface ParsedLine {
kind: "dialogue" | "action" | "narration";
speaker: string;
text: string;
raw: string;
}

function parseLines(rawText: string): ParsedLine[] {
const out: ParsedLine[] = [];
for (const raw of rawText.split(/\r?\n/)) {
const line = raw.trim();
if (!line) continue;
const action = line.match(ACTION_LINE);
if (action) {
out.push({ kind: "action", speaker: "", text: cleanLine(action[1]?? ""), raw: line});
continue;
}
const dialogue = line.match(DIALOGUE_LINE);
// A speaker label is short and has no sentence punctuation; this
// keeps ordinary prose with a colon from becoming fake dialogue.
if (
dialogue &&
!/[，。！？、；,.!?;]/.test(dialogue[1]?? "") &&
(dialogue[2]?? "").length > 0
) {
out.push({
kind: "dialogue",
speaker: cleanLine(dialogue[1]?? ""),
text: cleanLine(dialogue[2]?? ""),
raw: line,
});
continue;
}
out.push({ kind: "narration", speaker: "", text: cleanLine(line), raw: line});
}
return out;
}

function shotDuration(line: ParsedLine): number {
if (line.kind === "dialogue") {
return Math.min(6, Math.max(2, Math.ceil(line.text.length / 5)));
}
return Math.min(5, Math.max(2, Math.ceil(line.text.length / 14)));
}

function framingFor(line: ParsedLine, index: number): string {
if (index === 0) return "全景建立镜头";
if (line.kind === "dialogue") return "中近景";
return "中景";
}

export function planScript(title: string, sourceText: string): NanaPlan {
const scenes = splitScenes(sourceText);
const characterNames = new Map<string, number>();
const sceneLines = scenes.map((scene) => parseLines(scene.rawText));
for (const lines of sceneLines) {
for (const line of lines) {
if (line.kind === "dialogue" && line.speaker) {
characterNames.set(line.speaker, (characterNames.get(line.speaker)?? 0) + 1);
}
}
}

const assets: NanaAsset[] = [];
for (const name of characterNames.keys()) {
assets.push({
id: `char-${assets.length + 1}`,
kind: "character",
name,
design: `人物资产「${name}」：绑定真实参考图后锁定脸、发型与服装，全片不换人。参考图未绑前禁止生成。`,
});
}
for (const scene of scenes) {
assets.push({
id: `loc-${scene.id}`,
kind: "scene",
name: scene.location,
design: `场景资产「${scene.location}」：绑定真实场景参考图，锁定空间布局与光线方向。参考图未绑前禁止生成。`,
});
}
const characterAssetId = new Map(
assets.filter((a) => a.kind === "character").map((a) => [a.name, a.id]),
);

const shots: NanaShot[] = [];
scenes.forEach((scene, sceneIndex) => {
const lines = sceneLines[sceneIndex]?? [];
const usable = lines.length > 0? lines: [{ kind: "action" as const, speaker: "", text: scene.rawText, raw: scene.rawText}];
usable.forEach((line, lineIndex) => {
const assetIds = [`loc-${scene.id}`];
const speakerAsset = line.speaker? characterAssetId.get(line.speaker): undefined;
if (speakerAsset) assetIds.unshift(speakerAsset);
shots.push({
id: `shot-${shots.length + 1}`,
sceneId: scene.id,
order: shots.length,
durationSeconds: shotDuration(line),
sourceText: line.raw,
framing: framingFor(line, lineIndex),
camera: line.kind === "dialogue"? "固定机位，轻微呼吸感": "缓慢推近",
subject: line.speaker || scene.location,
action: line.kind === "dialogue"? "开口说话（台词见下）": line.text,
endState: line.kind === "dialogue"? `${line.speaker}说完，视线停在对方身上`: line.text,
dialogue:
line.kind === "dialogue"
? [{ speaker: line.speaker, line: line.text}]
: [],
assetIds,
});
});
});

const sequences: NanaSequence[] = [];
for (const scene of scenes) {
const sceneShots = shots.filter((s) => s.sceneId === scene.id);
let bucket: NanaShot[] = [];
let bucketSeconds = 0;
const flush = () => {
if (bucket.length === 0) return;
// A lone short shot still becomes a legal 5s sequence; the
// prompt timeline stretches that shot to fill the window.
const duration = Math.max(5, Math.min(15, bucketSeconds));
const seq: NanaSequence = {
id: `sequence-${sequences.length + 1}`,
sceneId: scene.id,
order: sequences.length,
title: `${scene.title} · 段${sequences.filter((s) => s.sceneId === scene.id).length + 1}`,
shotIds: bucket.map((s) => s.id),
durationSeconds: duration,
assetIds: [...new Set(bucket.flatMap((s) => s.assetIds))],
prompt: "",
endState: bucket[bucket.length - 1]?.endState?? "",
};
seq.prompt = compilePrompt(seq, bucket, scene, assets);
sequences.push(seq);
bucket = [];
bucketSeconds = 0;
};
for (const shot of sceneShots) {
if (bucket.length > 0 && bucketSeconds + shot.durationSeconds > 15) flush();
bucket.push(shot);
bucketSeconds += shot.durationSeconds;
if (bucketSeconds >= 10) flush();
}
flush();
}

const plan: NanaPlan = {
title: title.trim() || "未命名导演台项目",
sourceText,
scenes,
assets,
shots,
sequences,
issues: [],
};
plan.issues = validatePlan(plan);
return plan;
}

function compilePrompt(
seq: NanaSequence,
seqShots: NanaShot[],
scene: NanaScene,
assets: NanaAsset[],
): string {
const assetNames = seq.assetIds
.map((id) => assets.find((a) => a.id === id)?.name?? id)
.join("、");
// Integer timeline, continuous from 0 to the sequence duration.
const weights = seqShots.map((s) => s.durationSeconds);
const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
const spans: Array<{ start: number; end: number}> = [];
let cursor = 0;
seqShots.forEach((shot, i) => {
const isLast = i === seqShots.length - 1;
const length = isLast
? seq.durationSeconds - cursor
: Math.max(1, Math.round((shot.durationSeconds / totalWeight) * seq.durationSeconds));
spans.push({ start: cursor, end: Math.min(seq.durationSeconds, cursor + length)});
cursor = spans[i]?.end?? cursor;
});
const shotBlocks = seqShots.map((shot, i) => {
const span = spans[i]?? { start: 0, end: seq.durationSeconds};
const dialogue = shot.dialogue
.map((d) => `${d.speaker}：「${d.line}」`)
.join(" ");
return [
`shot${i + 1}(${span.start}s-${span.end}s)`,
`${shot.framing}，${shot.camera}。主体：${shot.subject}。动作：${shot.action}。结束状态：${shot.endState}。${dialogue}`,
].join("\n");
});
return [
"\u3010生成规格\u3011",
`单条视频 ${seq.durationSeconds} 秒，整数秒时间轴；同场景串行生成，上一条尾帧作关系帧参考（首条除外）。`,
"\u3010导演原则\u3011",
"台词原文锁定，不改写、不新增；动作有因果与重量；首帧直接是有效画面，尾帧停在可见状态。",
"\u3010场景设定\u3011",
`${scene.title}（${scene.location}）。出场资产：${assetNames}。人物与场景外观以绑定的参考图为准，不在文字里重复描述外貌。`,
"\u3010声音设定\u3011",
"台词按原文逐句说出，口型与说话人对应；环境声与画面动作对应，不加旁白。",
"\u3010氛围与画质\u3011",
"电影级写实视频质感，材质清晰，光影与色彩统一，避免游戏过场与廉价贴图式特效。",
"\u3010画面内容\u3011",
shotBlocks.join("\n"),
"\u3010生成限制\u3011",
"不写淡入淡出等后期转场；不出现资产编号、上传说明、水印与无关文字；不换脸、不换服装、不多出人物。",
].join("\n");
}

export function validatePlan(plan: NanaPlan): string[] {
const issues: string[] = [];
if (plan.scenes.length === 0) issues.push("没有识别到任何场景，先粘贴剧本。");
if (plan.shots.length === 0) issues.push("没有拆出任何镜头。");
const seenShots = new Map<string, number>();
for (const seq of plan.sequences) {
if (
!Number.isInteger(seq.durationSeconds) ||
seq.durationSeconds < 5 ||
seq.durationSeconds > 15
) {
issues.push(`${seq.title} 时长 ${seq.durationSeconds}s 不在 5–15 秒整数范围内。`);
}
const sceneIds = new Set(
seq.shotIds.map((id) => plan.shots.find((s) => s.id === id)?.sceneId),
);
if (sceneIds.size > 1) issues.push(`${seq.title} 跨了多个场景，必须拆开。`);
for (const id of seq.shotIds) seenShots.set(id, (seenShots.get(id)?? 0) + 1);
for (const heading of NANA_PROMPT_HEADINGS) {
if (!seq.prompt.includes(heading)) {
issues.push(`${seq.title} 提示词缺 ${heading}。`);
}
}
const spans = [...seq.prompt.matchAll(/^shot\d+\((\d+)s-(\d+)s\)$/gm)].map(
(m) => ({ start: Number(m[1]), end: Number(m[2])}),
);
if (spans.length!== seq.shotIds.length) {
issues.push(`${seq.title} 时间轴镜头数与段落镜头数不一致。`);
} else {
let expect = 0;
for (const span of spans) {
if (span.start!== expect || span.end <= span.start) {
issues.push(`${seq.title} 时间轴不连续（期望从 ${expect}s 开始）。`);
break;
}
expect = span.end;
}
if (expect!== seq.durationSeconds) {
issues.push(`${seq.title} 时间轴结束 ${expect}s ≠ 段落时长 ${seq.durationSeconds}s。`);
}
}
for (const shotId of seq.shotIds) {
const shot = plan.shots.find((s) => s.id === shotId);
for (const d of shot?.dialogue?? []) {
const occurrences = seq.prompt.split(d.line).length - 1;
if (occurrences!== 1) {
issues.push(`${seq.title} 台词「${d.line}」在提示词中出现 ${occurrences} 次，应恰好 1 次。`);
}
}
}
}
for (const shot of plan.shots) {
const count = seenShots.get(shot.id)?? 0;
if (count!== 1) issues.push(`镜头 ${shot.id} 被段落引用 ${count} 次，应恰好 1 次。`);
}
return issues;
}

export interface NanaGateItem {
assetId: string;
name: string;
kind: NanaAsset["kind"];
bound: boolean;
nodeId: string;
}

// Asset gate: every asset a sequence uses must have a real reference
// image node on the canvas before generation may start.
export function assetGate(
plan: NanaPlan,
boundNodeByAssetId: Map<string, string>,
): { items: NanaGateItem[]; pass: boolean; missing: NanaGateItem[]} {
const usedIds = [...new Set(plan.sequences.flatMap((s) => s.assetIds))];
const items = usedIds.map((id) => {
const asset = plan.assets.find((a) => a.id === id);
const nodeId = boundNodeByAssetId.get(id)?? "";
return {
assetId: id,
name: asset?.name?? id,
kind: asset?.kind?? ("prop" as const),
bound: Boolean(nodeId),
nodeId,
};
});
const missing = items.filter((i) =>!i.bound);
return { items, pass: missing.length === 0, missing};
}

export const NANA_SAMPLE_SCRIPT = `第1场｜雨夜便利店
雨声敲着玻璃门，温然推门进来，收起滴水的伞。
温然：老板，还有热豆浆吗？
老板：最后一杯，刚热好。
温然接过豆浆，指尖碰到杯壁，轻轻缩了一下。
温然：谢谢。这雨下得，跟八年前一样。
第2场｜便利店门口
江迟站在屋檐下，手里举着一把没打开的伞。
江迟：伞给你，我顺路。
温然：你每次都说顺路。
江迟把伞塞进她手里，转身走进雨里，背影很快被雨幕吞没。`;
