// 待发布中心： finished videos queued for short-video platforms.
//
// Honest boundary (also shown in the UI): the canvas has no
// platform publishing API and cannot log in for the user. The five
// first-wave platforms publish through Muse's browser automation
// on the user's own logged-in creator accounts; when a platform
// asks for QR/SMS verification the run stops and the item is
// marked 待你登录. Other creator platforms are listed as 待接入
// and cannot be selected until they are really wired up.

import { useMemo, useState } from "react";
import { actionFields } from "./standalone/fields";
import type { Actions } from "../../server/src/actions";
import type { ApiResponse } from "./api";
import type { api } from "./api";
import { IconCheck, IconCopy, IconFilm, IconSparkles, IconX } from "./icons";

const FIELDS = actionFields<typeof Actions>();

type CanvasData = ApiResponse<typeof api, "getCanvas">;
export type PublishItem = CanvasData["publishQueue"][number];

export interface PublishVideoNode {
id: string;
title: string;
mediaUrl: string;
posterUrl: string;
thumbUrl: string;
studioRole: string;
episode: number;
}

export interface PublishPlatform {
id: string;
name: string;
supported: boolean;
creatorUrl?: string;
flow?: string;
}

export const PUBLISH_PLATFORMS: PublishPlatform[] = [
{
id: "douyin",
name: "抖音",
supported: true,
creatorUrl: "https://creator.douyin.com/",
flow: "创作者中心 → 内容管理 → 发布视频（扫码登录）",
},
{
id: "kuaishou",
name: "快手",
supported: true,
creatorUrl: "https://cp.kuaishou.com/",
flow: "创作者服务平台 → 内容发布（扫码登录）",
},
{
id: "xiaohongshu",
name: "小红书",
supported: true,
creatorUrl: "https://creator.xiaohongshu.com/",
flow: "创作服务平台 → 发布笔记 → 上传视频（扫码登录）",
},
{
id: "weixin-channels",
name: "微信视频号",
supported: true,
creatorUrl: "https://channels.weixin.qq.com/",
flow: "视频号助手 → 内容管理 → 视频 → 发表动态（微信扫码）",
},
{
id: "weibo",
name: "微博",
supported: true,
creatorUrl: "https://weibo.com/",
flow: "微博首页发微博上传视频 / 创作者中心（扫码或账号登录）",
},
{
id: "doudian",
name: "抖店",
supported: true,
creatorUrl: "https://fxg.jinritemai.com/",
flow: "抖店后台 → 商品管理 → 发布商品（说「上传到抖店」=「上架到抖店」，直接开始；类目选项重复先去重选最匹配；弹窗挡住把原话告诉你）",
},
{ id: "bilibili", name: "B站", supported: false},
{ id: "toutiao", name: "今日头条 / 西瓜视频", supported: false},
{ id: "baijiahao", name: "百家号", supported: false},
{ id: "tencent-video", name: "腾讯视频", supported: false},
{ id: "zhihu", name: "知乎", supported: false},
{ id: "dayuhao", name: "大鱼号", supported: false},
{ id: "qiehao", name: "企鹅号", supported: false},
{ id: "sohuhao", name: "搜狐号", supported: false},
{ id: "wangyihao", name: "网易号", supported: false},
{ id: "iqiyihao", name: "爱奇艺号", supported: false},
];

export const SUPPORTED_PLATFORM_IDS = PUBLISH_PLATFORMS.filter(
(p) => p.supported,
).map((p) => p.id);

export function platformName(id: string): string {
return PUBLISH_PLATFORMS.find((p) => p.id === id)?.name?? id;
}

const STATUS_META: Record<PublishItem["status"], { label: string; color: string}> = {
pending: { label: "待发布", color: "#fbbf24"},
"copy-ready": { label: "文案已备", color: "#38bdf8"},
publishing: { label: "发布中", color: "#22d3ee"},
published: { label: "已发布", color: "#34d399"},
"needs-login": { label: "发布失败 · 待你登录", color: "#fb7185"},
failed: { label: "发布失败", color: "#fb7185"},
scheduled: { label: "已排期", color: "#a78bfa"},
};

const RESULT_META: Record<string, { label: string; color: string}> = {
published: { label: "已发布", color: "#34d399"},
"needs-login": { label: "待你登录", color: "#fb7185"},
failed: { label: "失败", color: "#fb7185"},
skipped: { label: "已跳过", color: "#9aa7bd"},
};

async function copyText(text: string): Promise<boolean> {
try {
await navigator.clipboard.writeText(text);
return true;
} catch {
const area = document.createElement("textarea");
area.value = text;
area.style.position = "fixed";
area.style.opacity = "0";
document.body.appendChild(area);
area.select();
let ok = false;
try {
ok = document.execCommand("copy");
} catch {
ok = false;
}
area.remove();
return ok;
}
}

const CART_META: Record<string, { label: string; color: string }> = {
none: { label: "未挂车", color: "#9aa7bd" },
pending: { label: "待挂车", color: "#fbbf24" },
attached: { label: "已挂车", color: "#34d399" },
failed: { label: "挂车失败", color: "#fb7185" },
"needs-login": { label: "挂车待登录", color: "#fb7185" },
};
const AI_META: Record<string, { label: string; color: string }> = {
pending: { label: "AI标识待设置", color: "#fbbf24" },
labeled: { label: "AI已标识", color: "#34d399" },
"not-needed": { label: "平台无AI标识入口", color: "#9aa7bd" },
failed: { label: "AI标识失败", color: "#fb7185" },
};

function copyPackText(item: PublishItem): string {
const lines = [`《${item.title}》发布文案包`, ""];
if (item.attachCart && item.productUrl)
lines.push(`挂车商品：${item.productName || "商品"} ${item.productUrl}`, "");
if (item.aiDisclosure !== "not-needed")
lines.push(`AI标识：${item.aiLabelText || "内容由AI生成"}`, "");
for (const platformId of item.platforms) {
const copy = item.copies.find((c) => c.platform === platformId);
lines.push(``);
if (copy && (copy.title || copy.body)) {
if (copy.title) lines.push(`标题：${copy.title}`);
if (copy.body) lines.push(copy.body);
if (copy.hashtags) lines.push(copy.hashtags);
if (copy.activity) lines.push(`活动标签：${copy.activity}`);
} else {
lines.push("（文案还没生成）");
}
lines.push("");
}
return lines.join("\n").trim();
}

export function PublishCenter({
items,
videos,
busyIds,
onClose,
onAdd,
onUpdate,
onRemove,
onGenerateCopy,
onPublish,
onLocate,
showToast,
}: {
items: PublishItem[];
videos: PublishVideoNode[];
busyIds: string[];
onClose: () => void;
onAdd: (nodeId: string) => void;
onUpdate: (id: string, patch: Partial<PublishItem>) => void;
onRemove: (id: string) => void;
onGenerateCopy: (item: PublishItem) => void;
onPublish: (item: PublishItem) => void;
onLocate: (nodeId: string) => void;
showToast: (msg: string) => void;
}) {
const [selectedId, setSelectedId] = useState<string>("");
const [addNodeId, setAddNodeId] = useState("");
const [copyPlatform, setCopyPlatform] = useState("");
// 发布确认门：每条发布都必须由用户当场明确确认，才会真的用
// 其已登录创作者账号对外发布；不确认绝不启动发布任务。
const [confirmPublishId, setConfirmPublishId] = useState("");
const item = items.find((it) => it.id === selectedId)?? items[0]?? null;
const queuedNodeIds = useMemo(() => new Set(items.map((it) => it.nodeId)), [items]);
const addable = videos.filter((v) => v.mediaUrl &&!queuedNodeIds.has(v.id));
const activeCopyPlatform =
item && item.platforms.includes(copyPlatform)
? copyPlatform
: (item?.platforms[0]?? "");
const activeCopy = item?.copies.find((c) => c.platform === activeCopyPlatform);
const publishedPlatforms = new Set(
(item?.results?? []).filter((r) => r.status === "published").map((r) => r.platform),
);
const remainingPlatforms = (item?.platforms?? []).filter(
(id) => SUPPORTED_PLATFORM_IDS.includes(id) &&!publishedPlatforms.has(id),
);

const patchCopy = (field: "title" | "body" | "hashtags" | "activity", value: string) => {
if (!item ||!activeCopyPlatform) return;
const copies = item.platforms.map((platform) => {
const existing = item.copies.find((c) => c.platform === platform)?? {
platform,
title: "",
body: "",
hashtags: "",
activity: "",
};
return platform === activeCopyPlatform? {...existing, [field]: value}: existing;
});
onUpdate(item.id, { copies});
};

return (
<div
className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-6"
onClick={onClose}
>
<div
role="dialog"
aria-label="待发布中心"
className="glass-strong sheet-up flex max-h-[94dvh] w-full flex-col rounded-t-[28px] pb-safe sm:max-w-[760px] sm:rounded-[28px]"
onClick={(e) => e.stopPropagation()}
>
<div className="flex items-center gap-2 px-5 pb-2 pt-4">
<span className="grid h-8 w-8 place-items-center rounded-full bg-rose-400/15 text-rose-300">
<IconFilm size={17} />
</span>
<h2 className="text-base font-semibold">待发布中心</h2>
<span className="rounded-full bg-amber-400/15 px-2 py-0.5 text-xs font-medium text-amber-200">
{items.filter((it) => it.status!== "published").length} 条待发
</span>
<span className="flex-1" />
<button
type="button"
aria-label="关闭待发布中心"
onClick={onClose}
className="grid h-9 w-9 place-items-center rounded-full text-[#c9c9d1] transition hover:bg-white/10 hover:text-white"
>
<IconX size={17} />
</button>
</div>
<p className="mx-5 mb-3 rounded-2xl bg-black/30 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--dim)]">
真实发布走 Muse 浏览器自动化 + 你本人已登录的创作者账号：首批支持抖音、快手、小红书、微信视频号、微博。
登录失效、要扫码/短信验证码时必须停下由你本人验证，画布不会代输密码验证码，也不会假装发布成功。
其余平台在平台库里标「待接入」，还没接通就不能选。创作者收益资格（实名、粉丝门槛、活动规则）由各平台决定。
</p>

<div className="flex flex-wrap items-center gap-2 px-5 pb-3">
<select
aria-label="选择要加入待发布的画布视频"
value={addNodeId}
onChange={(e) => setAddNodeId(e.target.value)}
className="min-w-[180px] flex-1 rounded-full border border-white/10 bg-black/40 px-3.5 py-2 text-sm outline-none"
>
<option value="">从画布选一条已生成视频加入待发布…</option>
{addable.map((v) => (
<option key={v.id} value={v.id}>
{v.title}
{v.episode > 0? `（第${v.episode}集）`: ""}
</option>
))}
</select>
<button
type="button"
aria-label="加入待发布队列"
disabled={!addNodeId}
onClick={() => {
onAdd(addNodeId);
setAddNodeId("");
}}
className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:brightness-90 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
>
加入待发布
</button>
</div>

<div className="agent-scroll min-h-0 flex-1 overflow-y-auto px-5 pb-5">
{items.length === 0? (
<p className="py-10 text-center text-sm leading-relaxed text-[var(--dim)]">
待发布队列是空的。选中画布上的成片/视频节点点「加入待发布」，或在上面选一条视频加入。
</p>
): (
<>
<div className="flex flex-wrap gap-2 pb-3">
{items.map((it) => (
<button
key={it.id}
type="button"
aria-label={`查看待发布条目：${it.title}`}
aria-pressed={item?.id === it.id}
onClick={() => setSelectedId(it.id)}
className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-[13px] transition active:scale-[0.98] ${
item?.id === it.id
? "bg-white font-semibold text-black"
: "border border-white/10 bg-white/5 text-[#d8d8de] hover:bg-white/10"
}`}
>
<span className="max-w-[180px] truncate">{it.title}</span>
<span
className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
style={{
background: `${STATUS_META[it.status].color}22`,
color: STATUS_META[it.status].color,
}}
>
{STATUS_META[it.status].label}
</span>
{it.attachCart && (
<span className="rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={{ background: `${CART_META[it.cartStatus]?.color ?? "#9aa7bd"}22`, color: CART_META[it.cartStatus]?.color ?? "#9aa7bd" }}>
{CART_META[it.cartStatus]?.label ?? it.cartStatus}
</span>
)}
<span className="rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={{ background: `${AI_META[it.aiDisclosure]?.color ?? "#9aa7bd"}22`, color: AI_META[it.aiDisclosure]?.color ?? "#9aa7bd" }}>
{AI_META[it.aiDisclosure]?.label ?? it.aiDisclosure}
</span>
</button>
))}
</div>

{item && (
<div className="space-y-4">
<div className="flex items-start gap-3">
{item.coverUrl? (
<img
src={item.coverUrl}
alt=""
loading="lazy"
className="h-24 w-[68px] shrink-0 rounded-xl object-cover"
/>
): (
<span className="grid h-24 w-[68px] shrink-0 place-items-center rounded-xl bg-white/5 text-[var(--dim)]">
<IconFilm size={24} />
</span>
)}
<div className="min-w-0 flex-1">
<input
{...FIELDS.saveCanvas.publishQueue.title}
                        aria-label="待发布标题"
value={item.title}
onChange={(e) => onUpdate(item.id, { title: e.target.value})}
className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm font-medium outline-none focus:border-cyan-300/40"
/>
<p className="mt-1.5 truncate text-xs text-[var(--dim)]">
{item.videoUrl? "视频已就绪": "⚠ 视频还没生成好，生成完再发布"}
{item.coverUrl? " · 封面已带上": " · 无封面（发布时用视频截帧）"}
</p>
<div className="mt-2 flex flex-wrap gap-1.5">
<button
type="button"
aria-label={`定位视频节点：${item.title}`}
onClick={() => onLocate(item.nodeId)}
className="rounded-full bg-white/5 px-3 py-1.5 text-xs text-[#c9c9d1] transition hover:bg-white/10 active:scale-[0.98]"
>
定位节点
</button>
<button
type="button"
aria-label={`移出待发布：${item.title}`}
onClick={() => onRemove(item.id)}
className="rounded-full bg-white/5 px-3 py-1.5 text-xs text-[#c9c9d1] transition hover:bg-rose-500/20 hover:text-rose-200 active:scale-[0.98]"
>
移出队列
</button>
</div>
</div>
</div>

<section aria-label="目标平台">
<h3 className="mb-2 text-[13px] font-semibold">目标平台</h3>
<div className="flex flex-wrap gap-1.5">
{PUBLISH_PLATFORMS.map((platform) => {
const checked = item.platforms.includes(platform.id);
const done = publishedPlatforms.has(platform.id);
return (
<button
key={platform.id}
type="button"
disabled={!platform.supported}
aria-label={
platform.supported
? `${checked? "取消": "选择"}发布到${platform.name}`
: `${platform.name}待接入，暂不能发布`
}
aria-pressed={checked}
title={
platform.supported
? platform.flow
: "待接入：还没接通这个平台的发布流程"
}
onClick={() =>
onUpdate(item.id, {
platforms: checked
? item.platforms.filter((id) => id!== platform.id)
: [...item.platforms, platform.id],
})
}
className={`rounded-full px-3 py-1.5 text-[13px] transition active:scale-[0.98] ${
!platform.supported
? "cursor-not-allowed border border-white/5 bg-white/[0.03] text-[#6b7686]"
: checked
? "bg-cyan-300 font-semibold text-[#04121d]"
: "border border-white/10 bg-white/5 text-[#d8d8de] hover:bg-white/10"
}`}
>
{platform.name}
{!platform.supported && (
<span className="ml-1 text-[10px]">待接入</span>
)}
{done && <span className="ml-1 text-[10px]">已发布</span>}
</button>
);
})}
</div>
<p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
{item.platforms
.filter((id) => SUPPORTED_PLATFORM_IDS.includes(id))
.map((id) => {
const p = PUBLISH_PLATFORMS.find((x) => x.id === id);
return p? `${p.name}：${p.flow}`: "";
})
.filter(Boolean)
.join("；")}
</p>
</section>

<section aria-label="挂车与AI标识" className="rounded-2xl bg-black/25 px-3.5 py-3">
<div className="mb-2 flex flex-wrap items-center gap-2">
<h3 className="text-[13px] font-semibold">挂车与 AI 标识</h3>
<span className="rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ background: `${CART_META[item.cartStatus]?.color ?? "#9aa7bd"}22`, color: CART_META[item.cartStatus]?.color ?? "#9aa7bd" }}>
{CART_META[item.cartStatus]?.label ?? item.cartStatus}
</span>
<span className="rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ background: `${AI_META[item.aiDisclosure]?.color ?? "#9aa7bd"}22`, color: AI_META[item.aiDisclosure]?.color ?? "#9aa7bd" }}>
{AI_META[item.aiDisclosure]?.label ?? item.aiDisclosure}
</span>
<label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-[#d8d8de]">
<input
type="checkbox"
aria-label="发布时挂车（挂商品链接）"
checked={item.attachCart}
onChange={(e) =>
onUpdate(item.id, {
attachCart: e.target.checked,
cartStatus: e.target.checked
? item.productUrl
? "pending"
: item.cartStatus === "none"
? "pending"
: item.cartStatus
: "none",
})
}
className="h-4 w-4 accent-rose-400"
/>
发布时挂车
</label>
</div>
<div className="grid gap-2 sm:grid-cols-2">
<input
{...FIELDS.updatePublishItem.productName}
aria-label="挂车商品名称"
value={item.productName}
onChange={(e) => onUpdate(item.id, { productName: e.target.value })}
placeholder="商品名称（如：红蓝双色充电头）"
className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none placeholder:text-[var(--dim)]/70 focus:border-rose-300/40"
/>
<input
{...FIELDS.updatePublishItem.productUrl}
aria-label="挂车商品链接"
value={item.productUrl}
onChange={(e) =>
onUpdate(item.id, {
productUrl: e.target.value.trim(),
cartStatus:
item.attachCart && e.target.value.trim()
? "pending"
: item.cartStatus,
})
}
placeholder="商品链接 https://…（平台商品页/橱窗链接）"
inputMode="url"
className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none placeholder:text-[var(--dim)]/70 focus:border-rose-300/40"
/>
</div>
{item.attachCart && !item.productUrl && (
<p role="alert" className="pt-1.5 text-xs text-amber-300">
已开挂车但还没填商品链接：填上平台商品链接，发布时才会挂车并回填状态。
</p>
)}
{item.productUrl && !/^https?:\/\//.test(item.productUrl) && (
<p role="alert" className="pt-1.5 text-xs text-amber-300">
商品链接要以 http:// 或 https:// 开头，不然平台挂不上。
</p>
)}
<div className="flex flex-wrap items-center gap-2 pt-2.5">
<label className="flex items-center gap-1.5 text-xs text-[#c9c9d1]">
挂车状态
<select
aria-label="挂车状态"
value={item.cartStatus}
onChange={(e) =>
onUpdate(item.id, {
cartStatus: e.target.value as PublishItem["cartStatus"],
})
}
className="rounded-full border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs outline-none"
>
<option value="none">未挂车</option>
<option value="pending">待挂车</option>
<option value="attached">已挂车</option>
<option value="failed">挂车失败</option>
<option value="needs-login">待登录</option>
</select>
</label>
<label className="flex items-center gap-1.5 text-xs text-[#c9c9d1]">
AI标识
<select
aria-label="AI标识状态"
value={item.aiDisclosure}
onChange={(e) =>
onUpdate(item.id, {
aiDisclosure: e.target.value as PublishItem["aiDisclosure"],
})
}
className="rounded-full border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs outline-none"
>
<option value="pending">待设置</option>
<option value="labeled">已标识</option>
<option value="not-needed">平台无入口</option>
<option value="failed">标识失败</option>
</select>
</label>
<input
{...FIELDS.updatePublishItem.aiLabelText}
aria-label="AI标识文案"
value={item.aiLabelText}
onChange={(e) => onUpdate(item.id, { aiLabelText: e.target.value })}
placeholder="AI标识文案"
className="min-w-[140px] flex-1 rounded-full border border-white/10 bg-black/40 px-3 py-1.5 text-xs outline-none placeholder:text-[var(--dim)]/70 focus:border-rose-300/40"
/>
</div>
<p className="pt-1.5 text-[11px] leading-relaxed text-[var(--dim)]">
全自动发布时按这里挂商品链接、勾 AI 生成标识，逐平台结果（已挂车/失败/待登录、AI已标识/无入口）会回填到下面发布记录。
</p>
</section>

<section aria-label="发布文案">
<div className="mb-2 flex flex-wrap items-center gap-2">
<h3 className="text-[13px] font-semibold">发布文案</h3>
<button
type="button"
aria-label="生成发布文案"
disabled={busyIds.includes(item.id)}
onClick={() => onGenerateCopy(item)}
className="flex items-center gap-1 rounded-full bg-rose-400 px-3 py-1.5 text-xs font-semibold text-black transition hover:brightness-110 active:scale-[0.98] disabled:cursor-wait disabled:opacity-50"
>
<IconSparkles size={13} />
{busyIds.includes(item.id)? "Agent 正在写…": "生成发布文案"}
</button>
<button
type="button"
aria-label="复制全部平台文案包"
onClick={() =>
void copyText(copyPackText(item)).then((ok) =>
showToast(ok? "文案包已复制，可粘贴手动发布": "复制失败，手动选中复制"),
)
}
className="flex items-center gap-1 rounded-full bg-white/5 px-3 py-1.5 text-xs text-[#c9c9d1] transition hover:bg-white/10 active:scale-[0.98]"
>
<IconCopy size={13} /> 复制文案包
</button>
</div>
<div className="flex flex-wrap gap-1.5 pb-2">
{item.platforms
.filter((id) => SUPPORTED_PLATFORM_IDS.includes(id))
.map((id) => (
<button
key={id}
type="button"
aria-label={`编辑${platformName(id)}文案`}
aria-pressed={activeCopyPlatform === id}
onClick={() => setCopyPlatform(id)}
className={`rounded-full px-3 py-1 text-xs transition active:scale-[0.98] ${
activeCopyPlatform === id
? "bg-white font-semibold text-black"
: "border border-white/10 bg-white/5 text-[#d8d8de]"
}`}
>
{platformName(id)}
{item.copies.some((c) => c.platform === id && c.title)
? ""
: " · 未写"}
</button>
))}
</div>
{activeCopyPlatform && (
<div className="space-y-2">
<input
{...FIELDS.saveCanvas.publishQueue.copies.title}
                          aria-label={`${platformName(activeCopyPlatform)}发布标题`}
value={activeCopy?.title?? ""}
onChange={(e) => patchCopy("title", e.target.value)}
placeholder={`${platformName(activeCopyPlatform)}标题（点「生成发布文案」让 Agent 按平台写，也可手写）`}
className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none placeholder:text-[var(--dim)]/70 focus:border-cyan-300/40"
/>
<textarea
{...FIELDS.saveCanvas.publishQueue.copies.body}
                          aria-label={`${platformName(activeCopyPlatform)}发布正文`}
value={activeCopy?.body?? ""}
onChange={(e) => patchCopy("body", e.target.value)}
placeholder="正文"
rows={3}
className="w-full resize-none rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm leading-relaxed outline-none placeholder:text-[var(--dim)]/70 focus:border-cyan-300/40"
/>
<input
{...FIELDS.saveCanvas.publishQueue.copies.hashtags}
                          aria-label={`${platformName(activeCopyPlatform)}话题标签`}
value={activeCopy?.hashtags?? ""}
onChange={(e) => patchCopy("hashtags", e.target.value)}
placeholder="话题标签，如 #重生 #年代剧 #短剧"
className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none placeholder:text-[var(--dim)]/70 focus:border-cyan-300/40"
/>
<input
{...FIELDS.saveCanvas.publishQueue.copies.activity}
                          aria-label={`${platformName(activeCopyPlatform)}活动标签`}
value={activeCopy?.activity?? ""}
onChange={(e) => patchCopy("activity", e.target.value)}
placeholder="活动标签（平台活动/挑战，没有就留空）"
className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none placeholder:text-[var(--dim)]/70 focus:border-cyan-300/40"
/>
<button
type="button"
aria-label={`复制${platformName(activeCopyPlatform)}文案`}
onClick={() => {
const c = activeCopy;
const text = c
? [c.title, c.body, c.hashtags, c.activity]
.filter(Boolean)
.join("\n")
: "";
void copyText(text).then((ok) =>
showToast(
ok
? `${platformName(activeCopyPlatform)}文案已复制`
: "复制失败，手动选中复制",
),
);
}}
className="flex items-center gap-1 rounded-full bg-white/5 px-3 py-1.5 text-xs text-[#c9c9d1] transition hover:bg-white/10 active:scale-[0.98]"
>
<IconCopy size={13} /> 复制{platformName(activeCopyPlatform)}文案
</button>
</div>
)}
</section>

<section aria-label="排期与发布">
<div className="flex flex-wrap items-center gap-2">
<label className="flex items-center gap-2 text-[13px] text-[#c9c9d1]">
排期
<input
type="datetime-local"
aria-label="排期发布时间"
value={item.scheduledAt.slice(0, 16)}
onChange={(e) => {
const value = e.target.value;
onUpdate(item.id, {
scheduledAt: value? new Date(value).toISOString(): "",
status:
value && new Date(value).getTime() > Date.now()
? "scheduled"
: item.status === "scheduled"
? "pending"
: item.status,
});
}}
className="rounded-full border border-white/10 bg-black/40 px-3 py-1.5 text-sm outline-none"
/>
</label>
<span className="text-xs text-[var(--dim)]">
排期由平台定时或 Agent 到点执行，前提是登录态有效
</span>
</div>
{item.status === "needs-login" && (
<p className="mt-2 rounded-2xl bg-rose-500/10 px-3.5 py-2.5 text-[13px] leading-relaxed text-rose-200">
待你登录：
{item.results
.filter((r) => r.status === "needs-login")
.map((r) => `${platformName(r.platform)}（${r.message || "请扫码/短信验证"}）`)
.join("；") || "有平台登录失效"}
。在 Muse 浏览器里打开对应创作者中心扫码登录后，再点「全自动发布」续发未成功的平台。
</p>
)}
<div className="mt-3 flex flex-wrap items-center gap-2">
<button
type="button"
aria-label="全自动发布到所选平台"
disabled={busyIds.includes(item.id) || remainingPlatforms.length === 0}
onClick={() => setConfirmPublishId(item.id)}
className="flex min-h-11 items-center gap-1.5 rounded-full bg-rose-400 px-6 text-sm font-semibold text-black shadow-[0_8px_24px_rgba(251,113,133,0.35)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
>
<IconFilm size={16} />
{item.status === "publishing" || busyIds.includes(item.id)
? "发布中…看 Agent 面板进度"
: remainingPlatforms.length === 0
? "所选平台全部已发布"
: `全自动发布（${remainingPlatforms.map(platformName).join("、")}）`}
</button>
{publishedPlatforms.size > 0 && remainingPlatforms.length > 0 && (
<span className="flex items-center gap-1 text-xs text-emerald-300">
<IconCheck size={13} />
已发布平台自动跳过，防重复
</span>
)}
</div>
{confirmPublishId === item.id && remainingPlatforms.length > 0 && (
<div
role="alertdialog"
aria-label="确认发布"
className="mt-3 rounded-2xl bg-rose-500/10 px-4 py-3 text-[13px] leading-relaxed text-rose-100"
>
<p>
确认把《{item.title}》发布到
{remainingPlatforms.map(platformName).join("、")}？
发布会用你本人已登录的创作者账号上传视频、封面和上面文案；
{item.attachCart && item.productUrl
? `并挂车商品「${item.productName || "商品"}」；`
: ""}
按「{item.aiLabelText || "内容由AI生成"}」设置 AI 标识，逐平台回填挂车/AI标识状态；
未登录/要验证码的平台会停下等你验证。
</p>
<div className="mt-2.5 flex flex-wrap gap-2">
<button
type="button"
aria-label="确认发布到所选平台"
onClick={() => {
setConfirmPublishId("");
onPublish(item);
}}
className="flex min-h-10 items-center rounded-full bg-rose-400 px-5 text-sm font-semibold text-black transition hover:brightness-110 active:scale-[0.98]"
>
确认发布
</button>
<button
type="button"
aria-label="取消发布"
onClick={() => setConfirmPublishId("")}
className="flex min-h-10 items-center rounded-full bg-white/10 px-5 text-sm text-[#d8d8de] transition hover:bg-white/15 active:scale-[0.98]"
>
取消，先不发
</button>
</div>
</div>
)}
</section>

{item.results.length > 0 && (
<section aria-label="发布记录">
<h3 className="mb-2 text-[13px] font-semibold">发布记录</h3>
<ul className="space-y-1.5">
{item.results.map((r) => (
<li
key={r.platform}
className="flex flex-wrap items-center gap-2 rounded-xl bg-black/25 px-3 py-2 text-[13px]"
>
<span className="font-medium">{platformName(r.platform)}</span>
<span
className="rounded-full px-1.5 py-0.5 text-[10px] font-medium"
style={{
background: `${RESULT_META[r.status]?.color?? "#9aa7bd"}22`,
color: RESULT_META[r.status]?.color?? "#9aa7bd",
}}
>
{RESULT_META[r.status]?.label?? r.status}
</span>
{r.cartStatus && r.cartStatus !== "none" && (
<span className="rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={{ background: `${CART_META[r.cartStatus]?.color ?? "#9aa7bd"}22`, color: CART_META[r.cartStatus]?.color ?? "#9aa7bd" }}>
{CART_META[r.cartStatus]?.label ?? r.cartStatus}
</span>
)}
{r.aiDisclosure && (
<span className="rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={{ background: `${AI_META[r.aiDisclosure]?.color ?? "#9aa7bd"}22`, color: AI_META[r.aiDisclosure]?.color ?? "#9aa7bd" }}>
{AI_META[r.aiDisclosure]?.label ?? r.aiDisclosure}
</span>
)}
{r.at && (
<span className="text-xs text-[var(--dim)]">
{new Date(r.at).toLocaleString("zh-CN", {
month: "numeric",
day: "numeric",
hour: "2-digit",
minute: "2-digit",
})}
</span>
)}
{r.url? (
<a
href={r.url}
target="_blank"
rel="noreferrer"
className="min-w-0 flex-1 truncate text-cyan-300 underline-offset-2 hover:underline"
>
{r.url}
</a>
): (
r.message && (
<span className="min-w-0 flex-1 text-xs text-[var(--dim)]">
{r.message}
</span>
)
)}
</li>
))}
</ul>
</section>
)}
</div>
)}
</>
)}
</div>
</div>
</div>
);
}
