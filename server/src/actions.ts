// Actions for the Muse无限画布 infinite AI creation canvas (v2, media-first).
//
// Each canvas project (nodes + edges + groups + workflow templates +
// generation history) is stored as one JSON row in `canvases` and
// autosaved whole by the client. The pre-multi-canvas document is
// the `legacy-main` project (migration 0009); generation jobs and
// Agent sessions carry their owning canvasId so work never crosses
// between canvases when the user returns home or switches projects. The viewport is deliberately NOT persisted server-side
// (k = 0 sentinel): the client restores it per screen-size bucket from
// localStorage, or frames the first nodes at a readable zoom, so a
// viewport saved on one screen never shrinks the canvas on another.
//
// Generation happens inside the canvas: enqueueGeneration stores a
// job in generation_jobs, marks the node generating, and spawns a
// background agent task (ctx.agent.spawnTask) that claims the job,
// generates image/video/audio/text/storyboard with Muse's media
// tools, uploads the file via uploadMedia, and writes the result
// back onto the node via completeGeneration (failGeneration on
// error). The client polls generationStatus and merges results into
// the node in place — no copy-to-chat step anywhere. Actions here
// deliberately never call ctx.invalidateQueries(): the client's only
// query is the initial getCanvas (consumed once), and live updates
// arrive through the generationStatus / getCanvas / listAgentMessages
// polls. Invalidating forced a full-document refetch on every job
// event, and one failed refetch during a generation burst replaced
// the open canvas with the load-error screen (the 无限弹 bug).
//
// v1 documents (form-card era) parse through the same schema thanks to
// field defaults. The old 雨夜橘猫 example workflow is gone for good
// (user asked for no example, 2026-12-17): a fresh canvas starts empty
// (the client shows its start cards), and loadCanvas strips any
// leftover preset example nodes/edges from saved documents, leaving
// the user's own and 短剧工作室 nodes and media untouched. Legacy
// "pending" nodes (old copy-to-chat requests) become failed with a
// retry hint instead of staying stuck.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { and, desc, eq, inArray } from "drizzle-orm";
import * as schema from "./schema";

const shotSchema = z.object({
  id: z.string().min(1).max(64),
  no: z.string().max(20),
  duration: z.string().max(20),
  shot: z.string().max(40),
  visual: z.string().max(2000),
  dialogue: z.string().max(1000),
});

// 参考语义开关 (直播复刻第二批）: when this node is wired/@-referenced
// into a downstream generation, which aspects of it may be taken —
// 只参考商品 / 人物 / 场景 / 构图 / 动作 — each with a 0–100 weight.
// All on = ordinary full reference (the default for every older
// document). A person-swap / product-swap edge narrows this further
// at generation time (see mergeReferenceMedia).
const refSemanticWeightsSchema = z.object({
  product: z.number().int().min(0).max(100).default(100),
  person: z.number().int().min(0).max(100).default(100),
  scene: z.number().int().min(0).max(100).default(80),
  composition: z.number().int().min(0).max(100).default(80),
  action: z.number().int().min(0).max(100).default(80),
});
const DEFAULT_REF_SEMANTICS = {
  product: true,
  person: true,
  scene: true,
  composition: true,
  action: true,
  weights: { product: 100, person: 100, scene: 80, composition: 80, action: 80 },
};
const refSemanticsSchema = z
  .object({
    product: z.boolean().default(true),
    person: z.boolean().default(true),
    scene: z.boolean().default(true),
    composition: z.boolean().default(true),
    action: z.boolean().default(true),
    weights: refSemanticWeightsSchema.default({ ...DEFAULT_REF_SEMANTICS.weights }),
  })
  .default(DEFAULT_REF_SEMANTICS);
type RefSemantics = z.infer<typeof refSemanticsSchema>;

// A/B 保留旧版： every regeneration that would overwrite a node's
// media/text first archives the outgoing take here, so the user can
// compare A/B, restore the old take, or download it. Newest first.
const nodeVersionSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().max(40).default(""),
  mediaUrl: z.string().max(4000).default(""),
  posterUrl: z.string().max(4000).default(""),
  thumbUrl: z.string().max(4000).default(""),
  content: z.string().max(20000).default(""),
  version: z.string().max(10).default(""),
  createdAt: z.string().max(40).default(""),
  jobId: z.string().max(64).default(""),
});

const nodeSchema = z.object({
  id: z.string().min(1).max(64),
  // "compose" = 视频合成 node: upstream video/
  // audio clips merge into one finished video via the timeline
  // merge queue; the result backfills this node as playable media.
  // "config" = 生成配置 hub node: upstream prompt/reference nodes
  // wire in, the card summarises the inputs, and 开始生成 enqueues
  // real generation into a downstream target node (created on the
  // spot when none is wired yet).
  type: z.enum(["text", "image", "video", "audio", "script", "compose", "config", "sequence"]),
  title: z.string().max(200),
  content: z.string().max(20000),
  mediaUrl: z.string().max(4000),
  // Still poster frame for video nodes (plain image URL). The canvas
  // renders this immediately and only fetches the video itself when
  // the user presses play — fetching metadata/first-frame for a wall
  // of shot nodes starved on slow networks and left nodes stuck on
  // 正在加载画面. "" = not extracted yet (ensureVideoPosters backfills).
  posterUrl: z.string().max(4000).default(""),
  // Small thumbnail (width-480 JPEG) for image nodes. Generated
  // images are ~1MB webp originals; a wall of asset cards loading
  // them full-size through loading=lazy inside the scaled canvas
  // left cards black on the user's network. The node renders the
  // thumbnail and the original opens in the big viewer on click.
  // "" = not made yet (ensureImageThumbs backfills).
  thumbUrl: z.string().max(4000).default(""),
  status: z.enum(["draft", "pending", "generating", "done", "failed"]),
  x: z.number().finite(),
  y: z.number().finite(),
  // v2 additions; defaults keep v1 documents parseable.
  aspect: z.enum(["9:16", "16:9", "1:1", "3:4", "4:5", "4:3", "21:9"]).default("16:9"),
  duration: z.number().min(1).max(60).default(10),
  count: z.number().int().min(1).max(8).default(1),
  resolution: z.string().max(20).default("2K"),
  groupId: z.string().max(64).nullable().default(null),
  shots: z.array(shotSchema).max(60).default([]),
  // True when the media only exists as a local object URL (file too
  // large to persist): after refresh the node asks for a re-drop
  // instead of silently pretending the media was saved.
  localOnly: z.boolean().default(false),
  // v0.14.14: local reference preview lost (dangling blob:/idb ref) — shown
  // clearly on the node instead of failing silently during generation.
  localRefInvalid: z.boolean().optional(),
  localRefError: z.string().max(120).optional(),
  asset: z.boolean().default(false),
  // 参考视频生视频： user marked this video/compose node as a
  // reference video. When wired into a 生成配置 / video node it
  // counts in the 参考视频 slot and generation receives it in
  // referenceMedia with role "reference-video" (real media URL),
  // so the generating agent mimics its motion/camera/rhythm.
  referenceVideo: z.boolean().default(false),
  // In-canvas generation state, mirrored from generation_jobs so a
  // refresh restores 生成中/失败+重试 exactly where it left off.
  generationError: z.string().max(1000).default(""),
  generationJobId: z.string().max(64).nullable().default(null),
  generationStartedAt: z.string().max(40).nullable().default(null),
  // 短剧工作室 review flow: every studio node starts 待确认 (pending)
  // at version R01; the user confirms / discards / reshoots (重拍
  // bumps the version) right on the node card. "none" = ordinary
  // canvas node with no review bar.
  review: z.enum(["none", "pending", "confirmed", "discarded"]).default("none"),
  version: z.string().max(10).default(""),
  // Role inside a 短剧工作室 pipeline ("" = not a studio node). The
  // timeline is a video node whose 一键合成 merges its upstream
  // shot clips + dubbing into one episode video.
  studioRole: z
    .enum(["", "outline", "character", "scene", "prop", "episode-script", "storyboard-frame", "shot-video", "dubbing", "timeline", "doctor"])
    .default(""),
  episode: z.number().int().min(0).max(100).default(0),
  // 生成配置 node only: which kind it generates （生图/文本/视频/音频）
  // and the chosen model ("" = the kind's default Muse model).
  // Defaults keep every older document parseable.
  genKind: z.enum(["image", "text", "video", "audio"]).default("image"),
  genModel: z.string().max(60).default(""),
  // 序列 node only: ordered clip node ids (the bridge from shots to
  // the timeline — 入时间线 wires them into a compose node in
  // exactly this order). Defaults keep older documents parseable.
  sequenceIds: z.array(z.string().max(64)).max(120).default([]),
  // 样片→正片 two-stage generation, in place on one node:
  // "sample" = low-cost preview take awaiting confirmation,
  // "final" = confirmed high-quality take upgraded on the same
  // node, "none" = ordinary node. Never a duplicate child node.
  genStage: z.enum(["none", "sample", "final"]).default("none"),
  // Legacy only: old final nodes pointed at their sample node.
  // In-place upgrades clear it; kept so older documents parse.
  sampleNodeId: z.string().max(64).default(""),
  // Asset lock （只改指定资产）: a locked node is never regenerated,
  // deleted, moved or edited — by the client, by batch/group
  // generation, or by the Agent — until the user unlocks it. Redoing
  // one asset therefore leaves every locked asset untouched.
  locked: z.boolean().default(false),
  // Card scale from 编组缩放 (group scale): members' positions and
  // card sizes scale together around the group centre. 1 = normal.
  scale: z.number().min(0.35).max(2.5).default(1),
  // 参考语义： what downstream generation may take from this node.
  refSemantics: refSemanticsSchema,
  // A/B old takes kept on regeneration (see nodeVersionSchema).
  versions: z.array(nodeVersionSchema).max(20).default([]),
});

const edgeSchema = z.object({
  id: z.string().min(1).max(64),
  from: z.string().min(1).max(64),
  to: z.string().min(1).max(64),
  // 手动连线换人/换品： "person-swap" = the upstream character
  // replaces only the person in the downstream node (scene /
  // composition / action / product stay); "product-swap" = the
  // upstream product replaces only the product. "" = ordinary wire.
  kind: z.enum(["", "person-swap", "product-swap"]).default(""),
});

const groupSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().max(120),
  // 编组锁定（防误触）: set automatically when 一键整理 auto-groups
  // the board (and when the user 打组 manually). A locked group's
  // members cannot be dragged (singly or by the group title),
  // deleted or ungrouped until the user unlocks the group from its
  // header; clicking a member still opens its detail, and explicit
  // actions （整组生成/确认/生成单个节点） still work. Distinct from
  // the per-node asset lock above. Defaults false so every older
  // document parses unlocked.
  locked: z.boolean().default(false),
});

const templateSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().max(120),
  nodes: z.array(nodeSchema).max(200),
  edges: z.array(edgeSchema).max(400),
});

const historySchema = z.object({
  id: z.string().min(1).max(64),
  at: z.string().max(40),
  title: z.string().max(200),
  type: z.enum(["text", "image", "video", "audio", "script", "compose", "config", "sequence"]),
  prompt: z.string().max(2000),
});

// k <= 0 is the "frame first nodes at readable zoom" sentinel.
const viewportSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  k: z.number().min(0).max(5),
});

// 待发布 queue: finished videos waiting to go out to short-video
// platforms. Stored in the canvas document so it persists with the
// project; the publishing Agent writes per-platform results back
// via updatePublishItem. Status is honest state only — "published"
// is set solely from a real platform result the Agent observed,
// never optimistically by the UI.
const publishCopySchema = z.object({
  platform: z.string().max(40),
  title: z.string().max(300).default(""),
  body: z.string().max(4000).default(""),
  hashtags: z.string().max(1000).default(""),
  activity: z.string().max(1000).default(""),
});
const publishResultSchema = z.object({
  platform: z.string().max(40),
  status: z.enum(["published", "needs-login", "failed", "skipped"]),
  url: z.string().max(4000).default(""),
  message: z.string().max(1000).default(""),
  at: z.string().max(40).default(""),
  // 挂车回填： per-platform product-link attachment outcome and
  // AI-generated-content disclosure outcome, written back by the
  // publishing Agent from what it actually saw on the platform.
  cartStatus: z
    .enum(["none", "pending", "attached", "failed", "needs-login"])
    .default("none"),
  aiDisclosure: z
    .enum(["pending", "labeled", "not-needed", "failed"])
    .default("pending"),
  productUrl: z.string().max(4000).default(""),
});
const publishItemSchema = z.object({
  id: z.string().min(1).max(64),
  nodeId: z.string().max(64),
  title: z.string().max(300),
  videoUrl: z.string().max(4000).default(""),
  coverUrl: z.string().max(4000).default(""),
  coverNodeId: z.string().max(64).default(""),
  platforms: z.array(z.string().max(40)).max(20).default([]),
  status: z
    .enum(["pending", "copy-ready", "publishing", "published", "needs-login", "failed", "scheduled"])
    .default("pending"),
  scheduledAt: z.string().max(40).default(""),
  // 挂车发布： the product to attach as a shopping link/cart on
  // publish, plus the AI-generated-content disclosure to set.
  // cartStatus/aiDisclosure are the queue-level rollup; the
  // per-platform truth lives in results[].cartStatus/aiDisclosure
  // and is backfilled by the publishing Agent.
  productName: z.string().max(200).default(""),
  productUrl: z.string().max(4000).default(""),
  attachCart: z.boolean().default(false),
  cartStatus: z
    .enum(["none", "pending", "attached", "failed", "needs-login"])
    .default("none"),
  aiDisclosure: z
    .enum(["pending", "labeled", "not-needed", "failed"])
    .default("pending"),
  aiLabelText: z.string().max(120).default("内容由AI生成"),
  copies: z.array(publishCopySchema).max(20).default([]),
  results: z.array(publishResultSchema).max(20).default([]),
  createdAt: z.string().max(40).default(""),
  updatedAt: z.string().max(40).default(""),
});
type PublishItem = z.infer<typeof publishItemSchema>;

const canvasSchema = z.object({
  version: z.number().int().min(1).max(99).default(1),
  title: z.string().max(120).default("未命名项目"),
  nodes: z.array(nodeSchema).max(500),
  edges: z.array(edgeSchema).max(1000),
  groups: z.array(groupSchema).max(100).default([]),
  templates: z.array(templateSchema).max(50).default([]),
  history: z.array(historySchema).max(100).default([]),
  viewport: viewportSchema,
  // Ids the saving client has already seen. saveCanvas preserves
  // stored nodes/edges that are in neither the payload nor this
  // list — i.e. nodes the Agent (or a generation job) added after
  // the client last synced — instead of letting a whole-document
  // autosave wipe them. Deletions still work: a deleted node was
  // seen, so it is in the list and stays deleted. Never persisted.
  baseNodeIds: z.array(z.string().max(64)).max(1000).default([]),
  baseEdgeIds: z.array(z.string().max(64)).max(2000).default([]),
  publishQueue: z.array(publishItemSchema).max(100).default([]),
  // Publish item ids the saving client has seen (same preservation
  // contract as baseNodeIds, for Agent-written publish results).
  basePublishIds: z.array(z.string().max(64)).max(200).default([]),
});

type CanvasData = z.infer<typeof canvasSchema>;
type CanvasNode = z.infer<typeof nodeSchema>;

// The canvas that existed before multi-canvas support. Old
// background tasks that call canvas actions without a canvasId
// belong to it, so canvasId fields default to it everywhere.
const LEGACY_CANVAS_ID = "legacy-main";
const canvasIdSchema = z.string().min(1).max(64).default(LEGACY_CANVAS_ID);

const canvasSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  nodeCount: z.number(),
  // 画布库： edge/group counts beside the node count, so the home
  // library shows the real shape of every canvas at a glance.
  edgeCount: z.number(),
  groupCount: z.number(),
  // 待发布 queue items not yet published, so the home page can show
  // the 待发布 badge and jump straight into the right canvas's center.
  publishPendingCount: z.number(),
  thumbnailUrl: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
type CanvasSummary = z.infer<typeof canvasSummarySchema>;

const getCanvasResponse = canvasSchema.extend({
  canvasId: z.string(),
  updatedAt: z.string().nullable(),
});

const saveCanvasResponse = z.object({
  ok: z.literal(true),
  canvasId: z.string(),
  updatedAt: z.string(),
});

function node(partial: Partial<CanvasNode> & Pick<CanvasNode, "id" | "type" | "title" | "x" | "y">): CanvasNode {
  return {
    content: "",
    mediaUrl: "",
    posterUrl: "",
    thumbUrl: "",
    status: "draft",
    aspect: "16:9",
    duration: 10,
    count: 1,
    resolution: "2K",
    groupId: null,
    shots: [],
    localOnly: false,
    asset: false,
    referenceVideo: false,
    generationError: "",
    generationJobId: null,
    generationStartedAt: null,
    review: "none",
    version: "",
    studioRole: "",
    episode: 0,
    genKind: "image",
    genModel: "",
    sequenceIds: [],
    genStage: "none",
    sampleNodeId: "",
    locked: false,
    refSemantics: {
      ...DEFAULT_REF_SEMANTICS,
      weights: { ...DEFAULT_REF_SEMANTICS.weights },
    },
    versions: [],
    ...partial,
    scale: partial.scale ?? 1,
  };
}

// Ids of the retired 雨夜橘猫 example workflow (v2 preset plus the v1
// form-card preset ids). The user asked for no example on the canvas,
// so these nodes and any edge touching them are stripped from every
// loaded/saved document and never seeded again. Generation sibling
// nodes spawned from a preset node ("<preset-id>-extra-<job>-<n>",
// e.g. the extra 分镜图 versions) count as part of the example too.
// Matching is by preset id only: user and 短剧工作室 nodes (and their
// media) are untouched, and re-running the strip is a no-op once
// they are gone.
const PRESET_NODE_IDS = new Set([
  "preset-script",
  "preset-img-1",
  "preset-img-2",
  "preset-img-3",
  "preset-vid-1",
  "preset-vid-2",
  "preset-vid-3",
  "preset-audio",
  "preset-final",
  "preset-text",
  "preset-image",
  "preset-video",
]);

function isPresetNodeId(id: string): boolean {
  if (PRESET_NODE_IDS.has(id)) return true;
  const extra = id.indexOf("-extra-");
  return extra > 0 && PRESET_NODE_IDS.has(id.slice(0, extra));
}

// Retired director-desk entries (2026-12-21, user: 把画布里面的
// "科幻导演台"和Nana导演台删了): no built-in entry carries these
// names, so any node/group/template/publish item/custom skill
// titled exactly one of them (spacing/case-insensitive) is removed
// from every loaded/saved document and can never be re-added by the
// Agent or the skill menu. Exact-title only: nodes that merely
// mention the words in their content are untouched.
const RETIRED_ENTRY_TITLES = new Set(["科幻导演台", "nana导演台"]);

function isRetiredEntryTitle(title: string): boolean {
  return RETIRED_ENTRY_TITLES.has(title.replace(/\s+/g, "").toLowerCase());
}

function stripPresetExample(data: CanvasData): { data: CanvasData; changed: boolean } {
  const removedNodeIds = new Set(
    data.nodes
      .filter((n) => isPresetNodeId(n.id) || isRetiredEntryTitle(n.title))
      .map((n) => n.id),
  );
  const removedGroupIds = new Set(
    data.groups.filter((g) => isRetiredEntryTitle(g.title)).map((g) => g.id),
  );
  const nodes = data.nodes
    .filter((n) => !removedNodeIds.has(n.id))
    .map((n) =>
      n.groupId && removedGroupIds.has(n.groupId) ? { ...n, groupId: null } : n,
    );
  const edges = data.edges.filter(
    (e) => !removedNodeIds.has(e.from) && !removedNodeIds.has(e.to),
  );
  const groups = data.groups.filter((g) => !removedGroupIds.has(g.id));
  const templates = data.templates.filter((t) => !isRetiredEntryTitle(t.title));
  const publishQueue = data.publishQueue.filter(
    (p) => !isRetiredEntryTitle(p.title) && !removedNodeIds.has(p.nodeId),
  );
  const title = data.title === "雨夜橘猫 · 示例项目" ? "未命名项目" : data.title;
  const changed =
    nodes.length !== data.nodes.length ||
    nodes.some((n, i) => n !== data.nodes[i]) ||
    edges.length !== data.edges.length ||
    groups.length !== data.groups.length ||
    templates.length !== data.templates.length ||
    publishQueue.length !== data.publishQueue.length ||
    title !== data.title;
  return {
    data: changed
      ? { ...data, nodes, edges, groups, templates, publishQueue, title }
      : data,
    changed,
  };
}

/* ------------------------------------------------------------------ */
/* In-canvas generation queue                                          */
/* ------------------------------------------------------------------ */

const nodeTypeSchema = z.enum(["text", "image", "video", "audio", "script", "compose", "config", "sequence"]);
// "cancelled" is generation-job only (user pressed 停止生成); agent
// runs reuse this schema but never take that value.
// "awaiting-backfill" （生成与回传解耦）: generation finished and the
// result is staged on the job row, but applying it to the node has
// not landed (node deleted meanwhile, canvas gone, write raced).
// The staged result is never lost and never regenerated —
// retryGenerationBackfill applies it.
const jobStatusSchema = z.enum(["queued", "running", "awaiting-backfill", "done", "failed", "cancelled"]);

// Locked on-image wording for 艺术字/海报/贺卡/招牌/封面类图片：
// the exact main/subtitle text the generated image must carry.
// Image models garble Chinese (羊年大吉 → 乱字）, so a job with a
// textLock gets a per-character prompt lock at enqueue, the
// generating agent must visually verify every generated image
// character-by-character before backfill, and completeGeneration
// refuses delivery when the reported on-image text does not match
// — 验字不过不交付，错字自动重生成/修字 instead of shipping 乱码.
const textLockSchema = z.object({
  main: z.string().min(1).max(80),
  subtitle: z.string().max(120).default(""),
});
type TextLock = z.infer<typeof textLockSchema>;

const generationParamsSchema = z.object({
  model: z.string().max(60),
  aspect: z.enum(["9:16", "16:9", "1:1", "3:4", "4:5", "4:3", "21:9"]),
  resolution: z.string().max(20),
  duration: z.number().min(1).max(60),
  count: z.number().int().min(1).max(8),
  // Null/absent = ordinary generation with no locked on-image text.
  // Callers may pass it explicitly （艺术字/海报/封面）; enqueue also
  // extracts it from 逐字锁定 wording in the prompt as a backstop.
  textLock: textLockSchema.nullable().default(null),
  // Chosen style name when the caller has one （真人写实/3D动画…):
  // drives the realistic-life hard lock in enqueueGeneration.
  style: z.string().max(40).default(""),
});

/* 真人写实 = 现实生活写实硬锁 (2026-12-22 用户对接）：选了写实就
   严格按现实生活的场景人物生成，禁止混入任何其它风格，禁止
   AI 感/油腻味（塑料磨皮、网红脸、过度精修、CG 渲染感）。 */
const REALISTIC_LIFE_LOCK =
  "真人写实硬锁（最高优先级，覆盖提示词里任何冲突的风格词）：这是现实生活写实，不是插画/动漫/3D/CG/电影海报。人物必须是现实生活中真实存在感的人：普通长相、真实年龄感、自然五官比例、真实皮肤纹理与毛孔、细纹/痘印/肤色不均等生活痕迹保留，头发自然略带毛躁，服装是日常能买到的普通衣服（有褶皱、旧痕、合身程度真实），表情和姿态像生活中被抓拍的一瞬，不摆拍、不凹造型。场景必须是现实生活里真实的空间：普通住宅/街道/店铺/办公室/乡村院落等，家具物品有使用痕迹、摆放略显随意，墙面地面有真实污渍与磨损，光线是自然光或普通室内灯的真实光影，色彩克制接近手机/相机直出，不加滤镜感。严禁：动漫/二次元/3D动画/2D漫剧/国风插画/赛博朋克/油画水彩/像素/手绘等任何其它风格元素混入；严禁 AI 感与油腻味——塑料皮肤、过度磨皮、网红脸/蛇精脸、夸张大眼、假睫毛浓妆、油光满面、CG 渲染质感、过度锐化、HDR 过饱和、梦幻光晕、完美无瑕的样板间场景。年代/地域/职业按题材写实还原（如八十年代就按八十年代真实生活样貌，不现代化、不美化）。";
const REALISTIC_STYLE_RE = /真人写实|生活写实|现实写实|写实风格|欧美写实/;
const CONFLICT_STYLE_RE =
  /3D动画|2D漫剧|二次元|动漫风|赛博朋克|国风插画|水墨国潮|油画风|水彩风|像素风|手绘风|插画风|CG渲染|游戏CG|电影海报感|梦幻滤镜/g;
function isRealisticLifeStyle(style: string, text: string): boolean {
  if (/写实CG|电影级写实CG/.test(text) && !REALISTIC_STYLE_RE.test(style)) return false;
  return (
    REALISTIC_STYLE_RE.test(style) ||
    style.trim() === "写实" ||
    REALISTIC_STYLE_RE.test(text)
  );
}
function applyRealisticLifeLock(prompt: string): string {
  const cleaned = prompt.replace(CONFLICT_STYLE_RE, "");
  return cleaned.includes("真人写实硬锁")
    ? cleaned
    : `${cleaned}

${REALISTIC_LIFE_LOCK}`;
}

// Pull the locked wording out of a prompt that already declares it
// （主标题（逐字锁定）：「…」 from the 艺术字助手 brief/prompt, the
// Agent's 文案与风格锁定 node, skill templates), so every entry
// path — panel, manual node regen, full-auto Agent — gets the
// verification gate without each caller plumbing params. Falls
// back to a quoted 标题/大字 for poster/cover-style prompts.
function extractTextLock(text: string, title: string): TextLock | null {
  const clean = (raw: string | undefined): string =>
    (raw ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  let main = "";
  const subtitleMatch = text.match(
    /副标题(?:文字)?（逐字锁定[^）]*）：「([^」]{1,120})」/,
  );
  const locked = [...text.matchAll(/（逐字锁定[^）]*）：「([^」]{1,80})」/g)];
  for (const match of locked) {
    const before = text.slice(Math.max(0, (match.index ?? 0) - 12), match.index ?? 0);
    if (before.includes("副标题")) continue;
    main = clean(match[1]);
    break;
  }
  if (!main && /(艺术字|海报|贺卡|招牌|封面|请柬|表情包|壁纸)/.test(`${title}\n${text}`)) {
    const quoted = text.match(
      /(?:主标题|标题大字|封面大字|祝福大字|卖点大字|展台大字|标题|大字|店名|品牌名|祝福语|文字)[^「\n]{0,14}「([^」]{1,40})」/,
    );
    main = clean(quoted?.[1]);
  }
  // Placeholders / references are not wording to verify.
  if (!main || main.includes("@") || /https?:\/\//.test(main)) return null;
  if (!/[\p{L}\p{N}]/u.test(main)) return null;
  return { main, subtitle: clean(subtitleMatch?.[1]).slice(0, 120) };
}

// Per-character decomposition for the generation prompt: naming
// each character in order is the strongest known lever against
// pseudo-character garbling, short of verification itself.
function textLockPromptBlock(lock: TextLock): string {
  const spell = (value: string): string => {
    const chars = [...value].filter((c) => c.trim());
    return `共 ${chars.length} 个字，顺序依次是：${chars
      .map((c, i) => `第${i + 1}字「${c}」`)
      .join("、")}`;
  };
  return [
    `【文字验字铁律 — 最高优先级】这张图的主标题必须逐字写成「${lock.main}」，${spell(lock.main)}。`,
    lock.subtitle
      ? `副标题必须逐字写成「${lock.subtitle}」，${spell(lock.subtitle)}。`
      : "没有副标题：画面里不许出现主标题以外的任何文字、字母、拼音、英文、数字、水印或印章字。",
    "每个字都必须是真实存在的标准字形（原文简体就写简体、繁体就写繁体），笔画完整、结构正确：不许多一笔少一笔、不许自创字/形近伪字/把两个字粘成一个、不许把字做成认不出的装饰纹样。装饰元素不许进入笔画内部改变字形、不许遮挡笔画；字效宁可简单，字形必须正确。生成后后台会逐字验字，错一个字就自动重生成，验不过不交付。",
  ].join("\n");
}

// Compare on-image text by its letters/digits/CJK only: spacing,
// punctuation style and decorative symbols (❤ · —) are layout, the
// characters themselves are what must match exactly.
function normalizeLockedText(value: string): string {
  return value.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
}

// 额度消耗预估： what one enqueue is expected to consume, counted in
// generation jobs by kind (video = 1 条 per job, image = count 张，
// audio = 1 条； text/script/compose-merge spend no media quota).
// An estimate of consumption only — Muse exposes no exact account
// balance, so this never claims a remaining count.
const quotaEstimateSchema = z.object({
  video: z.number(),
  image: z.number(),
  audio: z.number(),
  label: z.string(),
});
type QuotaEstimate = z.infer<typeof quotaEstimateSchema>;
function estimateQuota(
  nodeType: string,
  count: number,
  isComposeJob: boolean,
): QuotaEstimate {
  const video = nodeType === "video" && !isComposeJob ? 1 : 0;
  const image = nodeType === "image" ? Math.max(1, Math.min(8, count)) : 0;
  const audio = nodeType === "audio" ? 1 : 0;
  const parts: string[] = [];
  if (video) parts.push("视频额度 1 条");
  if (image) parts.push(`图片生成 ${image} 张`);
  if (audio) parts.push("音频生成 1 条");
  return {
    video,
    image,
    audio,
    label: parts.length
      ? `预估消耗：${parts.join(" + ")}（按生成任务数估算，不代表账号剩余额度）`
      : isComposeJob || nodeType === "compose"
        ? "预估消耗：合成拼片不耗生成额度"
        : "预估消耗：文本/脚本不耗媒体生成额度",
  };
}

const referenceMediaSchema = z.object({
  nodeId: z.string().max(64),
  title: z.string().max(200),
  type: nodeTypeSchema,
  url: z.string().max(4000),
  content: z.string().max(2000),
  // Why this reference is fed into generation, so the job record
  // proves the chain 三视图/场景/道具 → 分镜图 → 镜头视频 instead of
  // just naming nodes in prompt text: "character-three-view" |
  // "scene" | "prop" | "storyboard-frame" | "" (plain context).
  role: z.string().max(40).default(""),
  // 参考语义 for this reference: which aspects downstream may take
  // （商品/人物/场景/构图/动作） and their weights. Filled from the
  // stored node's switches (narrowed by a person/product-swap edge)
  // in mergeReferenceMedia, whatever the caller passed.
  semantics: refSemanticsSchema,
  // "person-swap" / "product-swap" when the wire that brought this
  // reference in is a 手动连线换人/换品 edge, else "".
  swapKind: z.enum(["", "person-swap", "product-swap"]).default(""),
});

const jobSchema = z.object({
  id: z.string(),
  canvasId: z.string(),
  nodeId: z.string(),
  nodeType: nodeTypeSchema,
  title: z.string(),
  prompt: z.string(),
  params: generationParamsSchema,
  referenceMedia: z.array(referenceMediaSchema),
  status: jobStatusSchema,
  agentRunId: z.string().nullable(),
  resultMediaUrl: z.string(),
  resultPosterUrl: z.string(),
  resultThumbUrl: z.string(),
  extraMediaUrls: z.array(z.string()),
  resultText: z.string(),
  resultShots: z.array(shotSchema),
  error: z.string(),
  taskId: z.string().nullable(),
  spawnedAt: z.string().nullable(),
  claimedAt: z.string().nullable(),
  finishedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

type JobRow = typeof schema.generationJobs.$inferSelect;
type GenerationJob = z.infer<typeof jobSchema>;

function parseJson<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function toJob(row: JobRow): GenerationJob {
  return {
    id: row.id,
    canvasId: row.canvasId,
    nodeId: row.nodeId,
    nodeType: row.nodeType,
    title: row.title,
    prompt: row.prompt,
    params: parseJson(row.paramsJson, {
      model: "",
      aspect: "16:9" as const,
      resolution: "2K",
      duration: 10,
      count: 1,
      textLock: null,
      style: "",
    }),
    referenceMedia: parseJson(row.referenceMediaJson, []),
    status: row.status,
    agentRunId: row.agentRunId,
    resultMediaUrl: row.resultMediaUrl,
    resultPosterUrl: row.resultPosterUrl,
    resultThumbUrl: row.resultThumbUrl,
    extraMediaUrls: parseJson(row.extraMediaUrlsJson, []),
    resultText: row.resultText,
    resultShots: parseJson(row.resultShotsJson, []),
    error: row.error,
    taskId: row.taskId,
    spawnedAt: row.spawnedAt?.toISOString() ?? null,
    claimedAt: row.claimedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function emptyCanvas(title: string): CanvasData {
  return {
    version: 2,
    baseNodeIds: [],
    baseEdgeIds: [],
    title,
    nodes: [],
    edges: [],
    groups: [],
    templates: [],
    history: [],
    viewport: { x: 0, y: 0, k: 0 },
    publishQueue: [],
    basePublishIds: [],
  };
}


// Legacy copy-to-chat "pending" (and orphaned "generating" with no
// job behind it) becomes failed-with-retry so nothing stays stuck.
function normalizeLegacyStatuses(data: CanvasData): { data: CanvasData; changed: boolean } {
  let changed = false;
  const nodes = data.nodes.map((n) => {
    if (n.status === "pending" || (n.status === "generating" && !n.generationJobId)) {
      changed = true;
      return {
        ...n,
        status: "failed" as const,
        generationError: "之前的生成没有完成，点「重试」直接在画布里重新生成。",
        generationJobId: null,
        generationStartedAt: null,
      };
    }
    return n;
  });
  return { data: changed ? { ...data, nodes } : data, changed };
}

type CanvasRow = typeof schema.canvases.$inferSelect;

function parseCanvasRow(row: CanvasRow): { data: CanvasData; changed: boolean } {
  const parsed = canvasSchema.safeParse(parseJson(row.data, null));
  if (!parsed.success) return { data: emptyCanvas(row.title || "未命名画布"), changed: false };
  const { data: stripped, changed } = stripPresetExample(parsed.data);
  const title = stripped.title || row.title || "未命名画布";
  const data = {
    ...stripped,
    title,
    version: Math.max(stripped.version, 2),
    viewport:
      stripped.version < 2 ? { x: 0, y: 0, k: 0 } : stripped.viewport,
  };
  return {
    data,
    changed: changed || parsed.data.version < 2 || title !== parsed.data.title,
  };
}

function summarizeCanvas(row: CanvasRow): CanvasSummary {
  const { data } = parseCanvasRow(row);
  const thumbNode = data.nodes.find(
    (n) =>
      (n.type === "image" && (n.thumbUrl || n.mediaUrl)) ||
      ((n.type === "video" || n.type === "compose") && n.posterUrl),
  );
  const thumbnailUrl = thumbNode
    ? thumbNode.type === "image"
      ? thumbNode.thumbUrl || thumbNode.mediaUrl
      : thumbNode.posterUrl
    : "";
  return {
    id: row.id,
    title: data.title || row.title || "未命名画布",
    nodeCount: data.nodes.length,
    edgeCount: data.edges.length,
    groupCount: data.groups.length,
    publishPendingCount: (data.publishQueue ?? []).filter(
      (it) => it.status !== "published",
    ).length,
    thumbnailUrl: thumbnailUrl.startsWith("blob:") ? "" : thumbnailUrl,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function loadCanvasRow(ctx: Ctx, canvasId: string): Promise<CanvasRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.canvases)
    .where(eq(schema.canvases.id, canvasId))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error("这个画布不存在或已经被删除，返回主页重新选择。");
  return row;
}

async function loadCanvas(
  ctx: Ctx,
  canvasId: string = LEGACY_CANVAS_ID,
): Promise<CanvasData> {
  const row = await loadCanvasRow(ctx, canvasId);
  const { data, changed } = parseCanvasRow(row);
  // Persist the one-time example removal / title sync so it is
  // durable even if the client never autosaves; later loads find
  // nothing to strip.
  if (changed) await storeCanvas(ctx, canvasId, data);
  return data;
}

async function storeCanvas(
  ctx: Ctx,
  canvasId: string,
  input: CanvasData,
): Promise<Date> {
  const data: CanvasData = { ...input, baseNodeIds: [], baseEdgeIds: [] };
  const db = ctx.db<typeof schema>();
  const now = new Date();
  const updated = await db
    .update(schema.canvases)
    .set({
      title: data.title || "未命名画布",
      data: JSON.stringify(data),
      updatedAt: now,
    })
    .where(eq(schema.canvases.id, canvasId))
    .returning({ id: schema.canvases.id });
  // Never resurrect a deleted canvas from a stale autosave or a
  // late background backfill.
  if (!updated.length) {
    throw new Error("这个画布不存在或已经被删除，返回主页重新选择。");
  }
  return now;
}

// Patch exactly one node in one canvas's stored document, leaving
// every other node (and any edits the user made meanwhile, and
// every other canvas) untouched. A deleted canvas patches nothing.
async function patchStoredNode(
  ctx: Ctx,
  canvasId: string,
  nodeId: string,
  patch: (node: CanvasNode, data: CanvasData) => CanvasNode[],
): Promise<boolean> {
  let data: CanvasData;
  try {
    data = await loadCanvas(ctx, canvasId);
  } catch {
    return false;
  }
  const index = data.nodes.findIndex((n) => n.id === nodeId);
  if (index < 0) return false;
  const target = data.nodes[index];
  if (!target) return false;
  const replacement = patch(target, data);
  const nodes = [
    ...data.nodes.slice(0, index),
    ...replacement,
    ...data.nodes.slice(index + 1),
  ].slice(0, 500);
  try {
    await storeCanvas(ctx, canvasId, { ...data, nodes });
  } catch {
    return false;
  }
  return true;
}


/* ------------------------------------------------------------------ */
/* 三视图 → 分镜图 → 镜头视频 reference chain                            */
/*                                                                    */
/* The storyboard pipeline is mandatory, not a prompt suggestion: a  */
/* 分镜图 (storyboard-frame) is generated FROM the character          */
/* three-view + scene/prop asset images, and a 镜头视频 (shot-video)  */
/* is generated FROM its 分镜图 (first frame) + the three-view        */
/* (identity lock). enqueueGeneration merges the real upstream media  */
/* into the job's referenceMedia (role-tagged, with stored URLs) and  */
/* refuses to enqueue a shot video with no generated 分镜图, so no    */
/* caller — manual click, group generate, or full-auto Agent — can    */
/* skip the storyboard frame or feed only "@节点名" text.             */
/* ------------------------------------------------------------------ */

function referenceRoleOf(node: CanvasNode): string {
  // 对标反推： the benchmark video the user uploaded for structure /
  // editing-logic / prompt-template reverse-engineering. Checked
  // before reference-video so analysis jobs never treat it as a
  // motion reference to mimic.
  if (/^对标视频/.test(node.title) && (node.type === "video" || node.type === "compose"))
    return "benchmark-video";
  if (node.referenceVideo && (node.type === "video" || node.type === "compose"))
    return "reference-video";
  if (node.studioRole === "storyboard-frame" || /分镜图/.test(node.title))
    return "storyboard-frame";
  if (
    node.studioRole === "character" ||
    /三视图|四视图|角色卡/.test(node.title)
  )
    return "character-three-view";
  if (node.studioRole === "scene" || /^场景[-·]/.test(node.title)) return "scene";
  if (node.studioRole === "prop" || /^道具[-·]/.test(node.title)) return "prop";
  // 工具箱一键入口： 参考图复刻风格的参考图、声音复刻的声音样本。
  if (/风格参考/.test(node.title) && node.type === "image") return "style-reference";
  // 锁头图批量： the head image is the design template for the
  // whole batch — layout/background/lettering/decorations/palette
  // locked, only the wording changes per image.
  if (/^头图锁定/.test(node.title) && node.type === "image") return "head-lock";
  if (/声音样本/.test(node.title) && node.type === "audio") return "voice-sample";
  // 电商工坊多参参考图： 主图 locks the whole product appearance,
  // 细节 locks material/structure/ports, 场景 is atmosphere only.
  // The pure-text 商品定版图 (generated from the written spec) is
  // the main appearance lock for its whole set.
  if (/^商品参考·主图/.test(node.title) && node.type === "image") return "product-main";
  if (/^商品定版图/.test(node.title) && node.type === "image") return "product-main";
  if (/^商品参考·细节/.test(node.title) && node.type === "image") return "product-detail";
  if (/^商品参考·场景/.test(node.title) && node.type === "image") return "product-scene";
  return "";
}

const REFERENCE_ROLE_LABEL: Record<string, string> = {
  "character-three-view": "角色三视图（锁脸/发型/服装/体型）",
  scene: "场景图（锁场景）",
  prop: "道具图（锁道具）",
  "storyboard-frame": "分镜图（本镜首帧/主参考）",
  "reference-video": "参考视频（参考其动作/运镜/节奏/风格生成新视频）",
  "benchmark-video": "对标视频（反推其剧情结构/剪辑逻辑/提示词模板，只拆方法不照抄内容）",
  "style-reference": "风格参考图（复刻其画风/配色/光线/构图，主体按提示词换新）",
  "head-lock": "头图锁定（整批设计模板：版式/背景/字体风格/装饰/配色/光影/边框全按头图，只换主标题文字）",
  "voice-sample": "声音样本（贴近其音色/语速/语气配音）",
  "product-main": "商品主图参考（锁定商品整体款式/配色/材质/Logo）",
  "product-detail": "商品细节参考（锁定材质/做工/接口等细节）",
  "product-scene": "商品场景参考（只参考使用场景与氛围，商品外观以主图为准）",
};

function isCharacterAsset(node: CanvasNode): boolean {
  return referenceRoleOf(node) === "character-three-view" && node.type === "image";
}

type ReferenceMedia = z.infer<typeof referenceMediaSchema>;

const REF_SEMANTIC_LABEL: Record<string, string> = {
  product: "商品",
  person: "人物",
  scene: "场景",
  composition: "构图",
  action: "动作",
};

// One-line human summary of a reference's semantic switches, used in
// the generation task message: 只参考人物（权重100），不参考商品/场景…
function refSemanticsLine(sem: RefSemantics): string {
  const keys = ["product", "person", "scene", "composition", "action"] as const;
  const on = keys.filter((k) => sem[k]);
  const off = keys.filter((k) => !sem[k]);
  if (!off.length)
    return `参考语义：全部参考（${on.map((k) => `${REF_SEMANTIC_LABEL[k]}权重${sem.weights[k]}`).join("、")}）`;
  return `参考语义：只参考${on.map((k) => `${REF_SEMANTIC_LABEL[k]}（权重${sem.weights[k]}）`).join("、") || "（无）"}；不参考${off.map((k) => REF_SEMANTIC_LABEL[k]).join("、")}（这些方面按提示词/其他参考来，不要照抄这张参考的）`;
}

// A 手动连线换人/换品 edge narrows the reference to exactly one
// aspect at full weight, whatever the node's own switches say.
function swapSemantics(kind: string, base: RefSemantics): RefSemantics {
  if (kind === "person-swap")
    return {
      product: false, person: true, scene: false, composition: false, action: false,
      weights: { ...base.weights, person: 100 },
    };
  if (kind === "product-swap")
    return {
      product: true, person: false, scene: false, composition: false, action: false,
      weights: { ...base.weights, product: 100 },
    };
  return base;
}

// Merge caller-supplied references with the node's real upstream
// media (direct parents + @mentions in its own prompt), filling in
// stored URLs and role tags. Order: 分镜图 first (video first frame),
// then 三视图， 场景， 道具， then plain context — the generating
// agent feeds them to the media tool in this order.
function mergeReferenceMedia(
  data: CanvasData,
  target: CanvasNode | undefined,
  content: string,
  supplied: ReferenceMedia[],
): ReferenceMedia[] {
  const byId = new Map(data.nodes.map((n) => [n.id, n]));
  // 手动连线换人/换品 wires into this target, by upstream node id.
  const swapKindByParent = new Map<string, "" | "person-swap" | "product-swap">();
  if (target) {
    for (const e of data.edges) {
      if (e.to === target.id && e.kind) swapKindByParent.set(e.from, e.kind);
    }
  }
  const merged = new Map<string, ReferenceMedia>();
  const put = (ref: ReferenceMedia) => {
    const stored = byId.get(ref.nodeId);
    const existing = merged.get(ref.nodeId);
    const next: ReferenceMedia = {
      nodeId: ref.nodeId,
      title: ref.title || stored?.title || "",
      type: ref.type,
      url:
        ref.url && !ref.url.startsWith("blob:")
          ? ref.url
          : stored && !stored.mediaUrl.startsWith("blob:")
            ? stored.mediaUrl
            : "",
      content: ref.content || stored?.content.trim().slice(0, 2000) || "",
      // A node the user explicitly marked 参考视频 always travels
      // with role reference-video, whatever the caller passed —
      // unless it is the 对标视频， whose analysis role wins.
      role:
        stored && referenceRoleOf(stored) === "benchmark-video"
          ? "benchmark-video"
          : stored?.referenceVideo &&
              (stored.type === "video" || stored.type === "compose")
            ? "reference-video"
            : ref.role || (stored ? referenceRoleOf(stored) : ""),
      // 参考语义： the stored node's switches are the truth; a
      // person/product-swap wire narrows them to that one aspect.
      swapKind: swapKindByParent.get(ref.nodeId) ?? ref.swapKind ?? "",
      semantics: swapSemantics(
        swapKindByParent.get(ref.nodeId) ?? ref.swapKind ?? "",
        stored?.refSemantics ?? ref.semantics ?? DEFAULT_REF_SEMANTICS,
      ),
    };
    if (!existing || (!existing.url && next.url)) merged.set(ref.nodeId, next);
  };
  for (const ref of supplied) put(ref);
  if (target) {
    const parentIds = data.edges
      .filter((e) => e.to === target.id)
      .map((e) => e.from);
    for (const id of parentIds) {
      const parent = byId.get(id);
      if (!parent || parent.id === target.id) continue;
      put({
        nodeId: parent.id,
        title: parent.title,
        type: parent.type,
        url: parent.mediaUrl,
        content: parent.content.trim().slice(0, 2000),
        role: referenceRoleOf(parent),
        semantics: parent.refSemantics,
        swapKind: swapKindByParent.get(parent.id) ?? "",
      });
    }
    for (const node of data.nodes) {
      if (node.id === target.id || !content.includes(`@${node.title}`)) continue;
      put({
        nodeId: node.id,
        title: node.title,
        type: node.type,
        url: node.mediaUrl,
        content: node.content.trim().slice(0, 2000),
        role: referenceRoleOf(node),
        semantics: node.refSemantics,
        swapKind: "",
      });
    }
  }
  const rank = (role: string) =>
    role === "storyboard-frame"
      ? 0
      : role === "character-three-view"
        ? 1
        : role === "scene"
          ? 2
          : role === "prop"
            ? 3
            : role === "product-main"
              ? 4
              : role === "product-detail"
                ? 5
                : role === "product-scene"
                  ? 6
                  : role === "style-reference" || role === "voice-sample"
                    ? 7
                    : role === "benchmark-video"
                      ? 8
                      : role === "reference-video"
                        ? 9
                        : 10;
  return [...merged.values()]
    .sort((a, b) => rank(a.role) - rank(b.role))
    .slice(0, 20);
}

function generationTaskMessage(job: GenerationJob): string {
  const p = job.params;
  const typeGuide: Record<GenerationJob["nodeType"], string> = {
    image:
      `用 media.image_gen 生成图片。画幅 ${p.aspect}（9:16/3:4/4:5 用竖版，16:9/4:3 用横版，1:1 用方形，严格按这个比例出图不要裁成别的尺寸），目标分辨率 ${p.resolution}。` +
      (p.count > 1
        ? `数量 ${p.count}：生成 ${Math.min(p.count, 4)} 张不同版本，全部上传，第一张作为 mediaUrl，其余放进 extraMediaUrls。`
        : "生成 1 张。") +
      "参考媒体里只要有图片（尤其是标了角色三视图/场景图/道具图的），必须先把它们下载成本地文件、作为参考图真实传给 image_gen 的 images 输入做参考生成，绝不能只看提示词里的 @节点名就凭空画。下载方法：url 以 ./blobs/ 开头的是本空间 blob 相对路径，拼到本机 daemon 的空间地址后下载，即 http://127.0.0.1:<daemon端口>/spaces/v2/libtvshi-wu-xian-hua-bu/blobs/<./blobs/ 之后的部分>；http(s) 完整链接直接 curl -L。标了角色三视图的参考图下载不下来就调用 failGeneration 说明，不要在没有三视图参考的情况下生成分镜图凑数。",
    video:
      `用 media.generate_video 生成视频，本 job 最多生成 1 条。画幅 ${p.aspect}，时长约 ${p.duration} 秒，分辨率 ${p.resolution}。` +
      "参考媒体里标了「分镜图（本镜首帧/主参考）」的，必须先下载成本地文件（./blobs/ 相对路径拼 daemon 空间地址 http://127.0.0.1:<daemon端口>/spaces/v2/libtvshi-wu-xian-hua-bu/blobs/<之后的部分>，http(s) 直接 curl -L），作为首帧图真实传给 generate_video 的 image 输入，让视频严格从这张分镜图动起来；标了角色三视图的同样下载后作为身份参考一并传入（工具只收一张图时优先传分镜图，并在提示词里写死三视图的长相/发型/服装/体型）。分镜图参考下载不下来就调用 failGeneration 说明，不要跳过分镜图凭空生成视频。生成失败不要反复重试，最多再试 1 次。" +
      "参考媒体里标了「参考视频」的（参考视频生视频）：必须先把参考视频下载成本地文件（./blobs/ 拼 daemon 空间地址，http(s) 直接 curl -L），用 ffmpeg 按 fps=1 抽 4-8 帧关键帧（ffmpeg -y -i <参考视频> -vf fps=1,scale=480:-2 <临时目录>/ref-%02d.jpg），把关键帧真实传给 generate_video 的 image 输入（工具只收一张时传最能代表动作/构图的那帧，其余帧的动作过程写进提示词），新视频参考它的动作、运镜、节奏和风格生成，但主体/场景按提示词来，不要逐帧复制原视频。参考视频下载不下来就调用 failGeneration 说明，不要假装参考过。",
    audio:
      `用音频/TTS 工具生成音频，时长约 ${p.duration} 秒。提示词里有台词就配音念出来；只有 BGM/氛围描述就生成对应的背景音乐或环境音。如果当前没有可用的音频生成工具，调用 failGeneration 说明原因（把工具/系统回复的原话逐字写进 error，不要改写、不要一直等或反复重试），不要拿无关文件凑数。` +
      "参考媒体里标了「声音样本」的（声音复刻配音）：必须先把样本下载成本地文件（./blobs/ 相对路径拼 daemon 空间地址 http://127.0.0.1:<daemon端口>/spaces/v2/libtvshi-wu-xian-hua-bu/blobs/<之后的部分>，http(s) 直接 curl -L），用 ffprobe/转写工具确认样本的语言、语速和说话内容，并据此判断音色（性别感、年龄感、音高、气息、口音、情绪强度）；生成配音时把这些音色特征写进音频工具的音色/风格参数，尽量贴近样本的音色、语速和语气念提示词里的台词。样本下载不下来就调用 failGeneration 说明，不要在没听过样本的情况下凭空配音冒充复刻。贴近程度受音频工具能力限制，不要在任何回填里声称与样本一模一样。",
    text:
      "直接撰写文本结果（提示词、台词或剧本段落），通过 completeGeneration 的 textResult 回填，不要生成媒体文件。" +
      "参考媒体里有图片的（尤其是标了「风格参考图」的风格分析）：必须先把图片下载成本地文件（./blobs/ 相对路径拼 daemon 空间地址 http://127.0.0.1:<daemon端口>/spaces/v2/libtvshi-wu-xian-hua-bu/blobs/<之后的部分>，http(s) 直接 curl -L）并真实查看图片内容，再按提示词要求分析；下载/查看不了就调用 failGeneration 说明，不要只看节点标题编造分析。" +
      "参考媒体里标了「对标视频」的（对标反推）：必须先把对标视频下载成本地文件（./blobs/ 拼 daemon 空间地址，http(s) 直接 curl -L），用 ffprobe 读真实时长/画幅，用 ffmpeg 按 fps=1 抽帧（长视频抽 12-24 帧均匀覆盖全片：ffmpeg -y -i <对标视频> -vf fps=1,scale=480:-2 <临时目录>/bench-%02d.jpg，帧太多就按时长调 fps），逐帧真实查看画面；有音轨就抽音频转写台词（faster-whisper 或可用转写工具），转写不了就在结果里注明台词部分是按画面推断。再按提示词要求拆剧情结构/剪辑逻辑/提示词模板，时间点必须对得上真实时长和抽帧位置。对标视频下载不了就调用 failGeneration 说明，不要只看节点标题编造反推结果。只拆结构与方法，不逐字照抄原台词、不复刻原人物长相。",
    script:
      "把一句话故事拆成分镜表，通过 completeGeneration 的 shots 回填（每行含 id、no、duration、shot、visual、dialogue；visual 是可直接文生图的画面提示词，dialogue 没有就留空）。不要生成媒体文件。",
    compose:
      "视频合成节点正常走合成任务（ffmpeg 拼接参考片段）；如果走到这里，说明没有可拼接的片段，调用 failGeneration 说明先把已生成的视频连到合成节点左侧，不要生成无关视频凑数。",
    sequence:
      "序列节点本身不直接生成（它把镜头排序后入时间线，由成片节点合成）；如果走到这里，调用 failGeneration 说明请在序列节点上点「入时间线」，不要生成无关内容凑数。",
    config:
      "生成配置节点本身不直接生成（它把上游输入组装后生成到下游目标节点）；如果走到这里，调用 failGeneration 说明请在生成配置节点上点「开始生成」，不要生成无关内容凑数。",
  };
  const refs = job.referenceMedia.length
    ? job.referenceMedia
        .map(
          (r) =>
            `- 「${r.title}」（${r.type}${r.role && REFERENCE_ROLE_LABEL[r.role] ? `，参考角色：${REFERENCE_ROLE_LABEL[r.role]}` : ""}${r.swapKind === "person-swap" ? "，换人物手动连线" : r.swapKind === "product-swap" ? "，换品手动连线" : ""}）${r.url ? `媒体：${r.url}` : "无媒体"}；${refSemanticsLine(r.semantics ?? DEFAULT_REF_SEMANTICS)}${r.content ? `，内容：${r.content}` : ""}`,
        )
        .join("\n")
    : "（无）";
  const hasThreeView = job.referenceMedia.some(
    (r) => r.role === "character-three-view" && r.url,
  );
  const hasFrame = job.referenceMedia.some(
    (r) => r.role === "storyboard-frame" && r.url,
  );
  const hasRefVideo = job.referenceMedia.some(
    (r) => r.role === "reference-video" && r.url,
  );
  const hasStyleRef = job.referenceMedia.some(
    (r) => r.role === "style-reference" && r.url,
  );
  const hasHeadLock = job.referenceMedia.some(
    (r) => r.role === "head-lock" && r.url,
  );
  const hasVoiceSample = job.referenceMedia.some(
    (r) => r.role === "voice-sample" && r.url,
  );
  const hasBenchmark = job.referenceMedia.some(
    (r) => r.role === "benchmark-video" && r.url,
  );
  // 电商工坊多参： every product reference (主图/细节/场景， or the
  // pure-text 定版图） must be fed into generation, each for what
  // its role locks. A 定版图 ref without a URL yet means pure-text
  // mode — the written appearance spec in the prompt is the lock.
  const productRefs = job.referenceMedia.filter((r) =>
    r.role.startsWith("product-"),
  );
  const hasProductRef = productRefs.length > 0;
  // 艺术字/海报类： locked on-image wording. The generating agent
  // must verify the actual characters on every generated image
  // before backfill; completeGeneration enforces the same gate
  // server-side from the textCheck report.
  const textLock =
    job.nodeType === "image"
      ? (p.textLock ?? extractTextLock(job.prompt, job.title))
      : null;
  const storyboardLock =
    job.nodeType === "image" && hasThreeView
      ? `分镜图锁定（最高优先级）：这是按角色三视图生成的分镜图。严格保持三视图里同一人物的脸型、五官、发型发色、服装、体型完全一致，只换本镜的动作、表情、机位和场景；场景/道具参考图同理锁定。生成的是单帧电影画面，不是三视图排版、不要把正面/侧面/背面并排画出来。`
      : job.nodeType === "video" && hasFrame
        ? `分镜锁定（最高优先级）：以分镜图为首帧和构图基准生成本镜视频，人物长相/发型/服装/体型严格对齐角色三视图参考，只让画面按提示词动起来，不要换脸、不要换装、不要偏离分镜图构图。`
        : hasRefVideo
          ? `参考视频锁定（最高优先级）：这是参考视频生视频。先下载参考媒体里标「参考视频」的视频并抽关键帧真实传入生成工具，参考它的动作、运镜、节奏与风格生成新视频；主体与场景按提示词，不要逐帧复制原视频，也不要只看提示词里的节点名就凭空生成。`
          : hasHeadLock && job.nodeType === "image"
            ? `头图锁定（最高优先级）：这是锁头图批量。先下载参考媒体里标「头图锁定」的图片并作为参考图真实传给 image_gen，版式/背景/字体风格/装饰/配色/光影/边框全部按头图设计，只把主标题文字换成提示词锁定的新文字（逐字准确，头图旧文字不要照抄），其余一律不变。头图下载不下来就调用 failGeneration 说明，不要凭空另设计一张冒充同款。`
            : hasStyleRef && job.nodeType === "image"
            ? `风格复刻锁定（最高优先级）：这是参考图复刻风格。先下载参考媒体里标「风格参考图」的图片并作为参考图真实传给 image_gen，复刻它的画风/媒介、配色、光线、构图与质感，但主体、场景和内容严格按提示词换新，不要照抄参考图的原主体。参考图下载不下来就调用 failGeneration 说明，不要凭空生成冒充同风格。`
            : hasVoiceSample && job.nodeType === "audio"
              ? `声音复刻锁定（最高优先级）：这是按声音样本配音。先下载参考媒体里标「声音样本」的音频并确认其音色/语速/语气，再生成配音尽量贴近；样本下载不下来就调用 failGeneration 说明，不要凭空配音冒充复刻。`
              : hasBenchmark && job.nodeType === "text"
                ? `对标反推锁定（最高优先级）：这是对标视频反推。先下载参考媒体里标「对标视频」的视频，ffprobe 读时长、ffmpeg 抽帧逐帧看、有音轨转写台词，再按提示词拆结构/剪辑逻辑/模板；下载不下来就调用 failGeneration 说明，不要凭空编造。只拆方法，不照抄原台词与人物。`
                : hasProductRef && (job.nodeType === "image" || job.nodeType === "video")
                  ? `电商多参锁定（最高优先级）：参考媒体里有 ${productRefs.length} 张商品参考图（${productRefs
                      .map(
                        (r) =>
                          `「${r.title}」${REFERENCE_ROLE_LABEL[r.role] ?? r.role}${r.url ? "" : "，还没生成好"}`,
                      )
                      .join("；")}）。有媒体链接的必须全部下载成本地文件、作为参考图真实传入生成工具（多参模式，一张都不能漏）：主图锁定商品整体款式/配色/材质/Logo，细节图锁定材质、做工与接口，场景图只参考使用场景与氛围、商品外观仍以主图为准。同一商品只换背景/场景/版式，不要改款、不要多加配件、不要出现其他品牌。参考图下载不下来就调用 failGeneration 说明，不要凭空画一个别的商品凑数。标「商品定版图」且还没生成好的，是纯文字模式：严格按提示词里的外观设定文字生成同一件商品（款式/配色/材质/细节逐项对齐，设定没写的 Logo/图案/配件不要自己加），保证全套素材是同一件货。`
                  : "";
  // 参考语义 + 换人/换品手动连线 lock: per-reference switches decide
  // what may be taken from each reference; a swap wire replaces
  // exactly one aspect and keeps everything else from the target.
  const narrowedRefs = job.referenceMedia.filter((r) =>
    ["product", "person", "scene", "composition", "action"].some(
      (k) => !(r.semantics ?? DEFAULT_REF_SEMANTICS)[k as keyof RefSemantics],
    ),
  );
  const personSwapRefs = job.referenceMedia.filter((r) => r.swapKind === "person-swap");
  const productSwapRefs = job.referenceMedia.filter((r) => r.swapKind === "product-swap");
  const semanticsLock = [
    narrowedRefs.length
      ? `参考语义锁定（最高优先级）：每张参考图只许取它标明的方面——${narrowedRefs.map((r) => `「${r.title}」${refSemanticsLine(r.semantics ?? DEFAULT_REF_SEMANTICS)}`).join("；")}。权重越高的方面越要严格对齐参考，关掉的方面绝不照抄这张参考（按提示词或其它参考生成）。`
      : "",
    personSwapRefs.length
      ? `换人物锁定（最高优先级）：${personSwapRefs.map((r) => `「${r.title}」`).join("、")}是用户手动连线换进来的人物（角色卡/三视图）：只把画面里的人物换成这个人——脸型五官、发型发色、服装、体型严格按这张参考；场景、构图、动作、商品和镜头全部保持目标画面/提示词不变，不要顺手换场景或改动作。人物参考下载不下来就 failGeneration 说明，不要凭空画一个陌生人冒充。`
      : "",
    productSwapRefs.length
      ? `换品锁定（最高优先级）：${productSwapRefs.map((r) => `「${r.title}」`).join("、")}是用户手动连线换进来的商品：只把画面里的商品换成这一件——款式、配色、材质、Logo 严格按商品参考；人物、场景、构图、动作全部保持目标画面/提示词不变，不要改款、不要多加配件、不要出现原商品或其它品牌。商品参考下载不下来就 failGeneration 说明，不要凭空画别的商品凑数。`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
  return [
    `失败原话规则（所有类型通用，最高优先级）：生成工具或 Muse 回复明确说没能生成/额度用完/被拒绝/工具不可用时，马上停下本任务，不要一直等、不要反复重试；立即调用 failGeneration，把对方原话逐字写进 error（格式「原话：…」），用户会在任务记录里直接看到。`,
    `你是「Muse无限画布」的后台生成任务。用户在画布节点「${job.title}」上点了「生成」，你要直接生成并回填，不要让用户复制任何东西到聊天，也不要给用户发消息。`,
    ``,
    `空间 slug：libtvshi-wu-xian-hua-bu`,
    `canvasId：${job.canvasId}（这个 job 只属于这一张画布，回填靠 jobId 自动落到该画布，不要改其他画布）`,
    `jobId：${job.id}`,
    `节点：${job.title}（${job.nodeType}，nodeId=${job.nodeId}）`,
    `参数：模型 ${p.model}，画幅 ${p.aspect}，分辨率 ${p.resolution}，时长 ${p.duration}s，数量 ${p.count}`,
    job.agentRunId
      ? `这是全自动任务（agentRunId=${job.agentRunId}）的一部分：如果失败，failGeneration 的 error 必须写清类别——额度不足 / 限流排队 / 内容被拒 / 工具不可用——全自动 Agent 会据此自动重试或等待续跑，不要含糊写「生成失败」。`
      : "",
    ``,
    `完整提示词（已拼好 @引用 与上游上下文）：`,
    job.prompt,
    ``,
    `参考媒体（上游/@引用节点，已按 分镜图→三视图→场景→道具→参考视频 排序，生成时必须真实传入）：`,
    refs,
    storyboardLock,
    semanticsLock,
    job.prompt.includes("真人写实硬锁")
      ? "真人写实硬锁（最高优先级）：本任务选的是写实风格，必须严格按现实生活的场景人物生成——真实普通人、真实皮肤纹理、日常服装、真实生活空间、自然光、手机/相机直出感。生成提示词里只写现实生活描述，绝不写动漫/3D/插画/赛博朋克/电影海报等任何其它风格词，也不要为了好看加滤镜、磨皮、美颜。交付前必须用 muse.read 打开生成结果真实查看自检：出现塑料皮肤、过度磨皮、网红脸、油光、CG 感、场景像样板间、或混入其它风格元素，任何一项都不能回填，改提示词（点名去掉哪种 AI 感、强调普通长相/真实纹理/生活痕迹）重新生成，最多自动重生成 2 次；仍不合格就 failGeneration 写清「真人写实自检未通过：<具体问题>」，绝不把油腻 AI 感的图交付。"
      : "",
    textLock ? textLockPromptBlock(textLock) : "",
    ``,
    `执行步骤：`,
    `1. 先用 artifact.invoke_action 调用本空间的 claimGeneration，参数 {"jobId":"${job.id}"} 领取任务。如果返回 claimed=false，说明已被领取或已结束，立即停止，不要重复生成。`,
    `2. 生成：${typeGuide[job.nodeType]}`,
    textLock
      ? `2.5 验字（交付前必做，错字不许交付）：这张图的主标题锁定为「${textLock.main}」${textLock.subtitle ? `、副标题锁定为「${textLock.subtitle}」` : "，且不许有任何其他文字"}。每张生成图都要先用 muse.read 打开原图真实查看，逐字转写图上实际写的主标题${textLock.subtitle ? "和副标题" : ""}——写你眼睛看到的字，不要照抄期望文案蒙混；本机有 OCR 工具（如 tesseract）可交叉核对，但以真实看图为准。逐字和锁定文案比对：错字、缺字、多字、伪字（不存在的字形）、多余小字/字母/拼音/水印，任何一项不对都不能上传回填，先修：优先局部修字（把这张图作为参考图传给 image_gen，只把错字改成正确字形、其余画面构图配色风格不变），修不好就整张重生成（提示词里点名哪个字错了、正确字形是什么、其余不变），修完重新验字。每张最多自动修字/重生成 3 次；3 次仍验不过就调用 failGeneration，error 写清「文字验字未通过：主标题应为「${textLock.main}」，已自动重生成 3 次仍有错字（图上实际写成「<实际文字>」），未交付乱码图，点重试再生成」，绝不把乱码图回填给用户。多版小样每一版都要验，验不过的那版丢弃重做，不要混进 extraMediaUrls。`
      : "",
    `3. 媒体文件（图片/视频/音频）生成后，用 artifact.invoke_action 调用 uploadMedia 上传：参数 {"dataBase64":{"$file":"<生成文件的本地路径>"},"mimeType":"<文件 MIME 类型>","filename":"<文件名>"}，拿到返回的 url。`,
    `3.4 视频文件上传前必须转成手机能直接播的格式：ffmpeg -y -i <生成视频> -c:v libx264 -pix_fmt yuv420p -profile:v high -crf 23 -maxrate 2500k -bufsize 5000k -c:a aac -movflags +faststart <临时目录>/play.mp4（moov 放文件头、码率别太高，手机直连才能边下边播、拖进度；转码失败就上传原文件，不要因此让整个 job 失败）。上传的是这个 play.mp4。`,
    `3.5 视频节点必须抽封面帧（画布靠封面图秒显画面，不能等浏览器加载视频）：用 exec 跑 ffmpeg -y -ss 0.5 -i <视频本地路径> -frames:v 1 -vf scale=480:-2 -q:v 4 <临时目录>/poster.jpg（失败就改 -ss 0 再试；还失败才跳过，不要因此让整个 job 失败）。封面图同样用 uploadMedia 上传（mimeType "image/jpeg"，filename "poster.jpg"），拿到 posterUrl。`,
    `3.6 图片节点必须做缩略图（原图约 1MB，画布节点只显示小图、点开才看原图，不然一墙资产卡加载不出来全是黑的）：用 exec 跑 ffmpeg -y -i <图片本地路径> -vf scale=480:-2 -q:v 4 <临时目录>/thumb.jpg（失败就跳过，不要因此让整个 job 失败）。缩略图同样用 uploadMedia 上传（mimeType "image/jpeg"，filename "thumb.jpg"），拿到 thumbUrl。多图时只给第一张（mediaUrl 那张）做缩略图。`,
    `4. 生成与回传解耦（两步，缺一不可）：先用 artifact.invoke_action 调用 stageGenerationResult 把结果暂存到任务上（参数同回填：媒体类 {"jobId":"${job.id}","mediaUrl":"<uploadMedia 返回的 url>"}，视频另加 "posterUrl"，图片另加 "thumbUrl"，多图另加 "extraMediaUrls":[...]；文本类 {"jobId":"${job.id}","textResult":"<文本>"}；脚本类 {"jobId":"${job.id}","shots":[...]}），暂存成功后结果就不会丢；再调用 retryGenerationBackfill，参数 {"jobId":"${job.id}"}，把暂存结果应用到节点。若返回 status="awaiting-backfill"，说明结果已暂存、只是还没落到节点（节点被删/画布变化等），不要重新生成、不要重复上传，在结束前再 retryGenerationBackfill 一次即可，仍是 awaiting-backfill 就直接结束，用户会在画布上点「重试回传」。` +
      (textLock
        ? `本 job 有锁定文案，stageGenerationResult 必须另带验字报告 "textCheck":{"main":"<验字时图上实际的主标题>","subtitle":"<图上实际的副标题，没有填空字符串>","extras":["<每张 extraMediaUrls 图上实际的主标题，按顺序>"],"extraText":"<图上锁定文案以外的多余文字，没有填空字符串>"}。服务端会逐字核对，报告和锁定文案对不上就拒绝交付并告诉你期望/实际——被拒就按 2.5 修字或重生成后重新回填，不要改报告凑数。`
        : ""),
    `5. 任何一步失败（工具不可用、额度不足、内容被拒等），用 artifact.invoke_action 调用 failGeneration，参数 {"jobId":"${job.id}","error":"<给用户看的中文失败原因，简短具体>"}，然后结束。`,
    ``,
    `只做这一个 job，不要顺手改画布上其他节点。`,
  ].join("\n");
}

// 短剧工作室 timeline merge （一键合成）: the job's reference media are
// the episode's shot clips (in order) plus the dubbing track. The
// background agent downloads them, concatenates with ffmpeg, mixes
// the dubbing, uploads the merged episode and backfills the
// timeline node. Honest failure when clips are missing or ffmpeg is
// unavailable — never a fake "merged" result.
function timelineMergeTaskMessage(job: GenerationJob): string {
  const clips = job.referenceMedia.filter(
    (r) => (r.type === "video" || r.type === "compose") && r.url,
  );
  const audios = job.referenceMedia.filter((r) => r.type === "audio" && r.url);
  const clipLines = clips.length
    ? clips.map((r, i) => `${i + 1}. 「${r.title}」 ${r.url}`).join("\n")
    : "（没有已生成的视频片段）";
  const audioLines = audios.length
    ? audios.map((r) => `- 「${r.title}」 ${r.url}`).join("\n")
    : "（无配音轨）";
  return [
    `你是「Muse无限画布」的后台视频合成任务。用户在视频合成/时间线节点「${job.title}」点了「合成」，你要把连入的视频片段按顺序拼成一条成片视频（有音频轨就混音）并回填，不要让用户复制任何东西到聊天，也不要给用户发消息。`,
    ``,
    `空间 slug：libtvshi-wu-xian-hua-bu`,
    `canvasId：${job.canvasId}（这个合成 job 只属于这一张画布，回填靠 jobId 自动落到该画布，不要改其他画布）`,
    `jobId：${job.id}`,
    `合成节点：${job.title}（nodeId=${job.nodeId}），画幅 ${job.params.aspect}`,
    ``,
    `片段清单（节点内容，含顺序与时长）：`,
    job.prompt,
    ``,
    `已生成的视频片段（按此顺序拼接）：`,
    clipLines,
    ``,
    `配音轨：`,
    audioLines,
    ``,
    `执行步骤：`,
    `1. 先用 artifact.invoke_action 调用 claimGeneration，参数 {"jobId":"${job.id}"}。返回 claimed=false 就立即停止。`,
    `2. 如果上面没有已生成的视频片段，直接调用 failGeneration，error 写清「还没有可合成的视频片段，先把已生成的视频节点连到合成节点左侧再合成」，然后结束，不要拿无关视频凑数。`,
    `3. 用 exec 下载每个片段和配音文件到临时目录（curl -L）。某个文件下载失败就 failGeneration 说明哪个片段下不下来，不要跳过它假装拼好。`,
    `4. 用 ffmpeg 拼接：先把各片段统一到相同分辨率/帧率（按画幅 ${job.params.aspect}：9:16→720x1280，16:9→1280x720，1:1→960x960，3:4→960x1280，4:5→864x1080，4:3→960x720；scale+pad 保持比例不拉伸，fps=24，编码 libx264 + aac、-pix_fmt yuv420p、-crf 23、-maxrate 2500k、-movflags +faststart，让手机能边下边播），再 concat 成整集；有配音轨时把配音混入（amix 或直接替换/叠加，配音为主、片段原声压低或静音），配音比视频短就补静音、长就截断到视频长度。ffmpeg 不可用或拼接报错且修不好，failGeneration 如实说明原因。`,
    `4.5 选段方案（用户在合成节点里排的顺序/裁剪/转场，写在上面「片段清单」里，行如「片段「标题」(id:…) 裁剪 1.0-5.0s 转场：叠化」）：片段顺序严格按方案来，不要按标题重排；裁剪用 -ss 入点 -to 出点只取该段（出点写「结尾」或超过片段实际时长就取到结尾，入点超过时长就 failGeneration 说明哪段裁剪越界）；转场指该片段与下一片段之间：硬切=直接 concat，叠化=xfade transition=fade、淡入淡出=fadeblack、闪白=fadewhite、左滑=slideleft、右滑=slideright，转场时长 0.5 秒（片段裁剪后不足 1 秒就缩短到其一半），音频同步 acrossfade；xfade 实在拼不出来时退回硬切拼接成片，不要因此让整个合成失败。方案里没提到的片段按原顺序整段硬切接在后面。`,
    `5. 合成文件用 artifact.invoke_action 调用 uploadMedia 上传：{"dataBase64":{"$file":"<合成文件本地路径>"},"mimeType":"video/mp4","filename":"<集名>-整集.mp4"}，拿到 url。再抽封面帧（画布靠封面图秒显成片画面）：ffmpeg -y -ss 0.5 -i <合成文件本地路径> -frames:v 1 -vf scale=480:-2 -q:v 4 <临时目录>/poster.jpg（失败改 -ss 0；还失败才跳过，不要因此让合成失败），封面图用 uploadMedia 上传（mimeType "image/jpeg"）拿到 posterUrl。最后生成与回传解耦：先调用 stageGenerationResult 暂存 {"jobId":"${job.id}","mediaUrl":"<url>","posterUrl":"<封面图 url>"}，再调用 retryGenerationBackfill {"jobId":"${job.id}"} 应用到节点；返回 awaiting-backfill 就不要重新合成，结果已暂存，用户会点「重试回传」。`,
    `6. 任何一步失败，调用 failGeneration：{"jobId":"${job.id}","error":"<给用户看的中文失败原因，简短具体>"}，然后结束。`,
    ``,
    `只做这一个合成 job，不要顺手改画布上其他节点。`,
  ].join("\n");
}

// Poster backfill: video nodes created before poster extraction (or
// whose generating agent skipped it) have media but no still frame,
// so the canvas cannot show their picture without loading the video
// itself. One background agent downloads each clip, extracts a frame
// with ffmpeg, uploads it and writes it back via setNodePoster —
// one node at a time so posters appear incrementally.
function posterBackfillTaskMessage(
  canvasId: string,
  missing: Array<{ id: string; title: string; mediaUrl: string }>,
): string {
  const lines = missing
    .map((n, i) => `${i + 1}. nodeId=${n.id}「${n.title}」 mediaUrl=${n.mediaUrl}`)
    .join("\n");
  return [
    `你是「Muse无限画布」的后台封面补抽任务。画布上有 ${missing.length} 个视频节点已经有视频、但还没有封面图，用户在画布上看不到画面。你的任务是逐个抽一帧封面图回填，不要给用户发消息，不要改动任何其他节点内容。`,
    ``,
    `空间 slug：libtvshi-wu-xian-hua-bu`,
    `canvasId：${canvasId}（只补这一张画布的节点）`,
    ``,
    `待补封面的节点：`,
    lines,
    ``,
    `对每个节点依次做（做完一个立刻回填一个，不要攒到最后）：`,
    `1. 下载视频到临时目录。mediaUrl 以 ./blobs/ 开头的是本空间 blob 相对路径：拼到本机 daemon 的空间地址后下载，即 http://127.0.0.1:<daemon端口>/spaces/v2/libtvshi-wu-xian-hua-bu/blobs/<./blobs/ 之后的部分>（端口用你运行环境里能访问 daemon 的那个；之前合成时间线下载片段用的就是这个方法）。mediaUrl 是 http(s) 完整链接就直接 curl -L 下载。`,
    `2. 抽帧：ffmpeg -y -ss 0.5 -i <下载的视频> -frames:v 1 -vf scale=480:-2 -q:v 4 <临时目录>/poster-<nodeId>.jpg（失败改 -ss 0 再试一次）。`,
    `3. 上传封面图：artifact.invoke_action 调用 uploadMedia，参数 {"dataBase64":{"$file":"<poster jpg 本地路径>"},"mimeType":"image/jpeg","filename":"poster.jpg"}，拿到 url。`,
    `4. 回填：artifact.invoke_action 调用 setNodePoster，参数 {"canvasId":"${canvasId}","nodeId":"<nodeId>","posterUrl":"<封面图 url>","mediaUrl":"<上面清单里该节点的 mediaUrl 原样>"}。`,
    `某个节点下载或抽帧实在失败就跳过它、继续下一个，不要因为一个失败放弃全部，也不要拿别的视频的帧或无关图片凑数。全部处理完直接结束。`,
  ].join("\n");
}

// Thumbnail backfill: image nodes created before thumbnails existed
// only have the ~1MB original, and a wall of them loading full-size
// left asset cards black on slow networks. One background agent
// downloads each original (never regenerates it — no generation
// quota spent), shrinks it to a width-480 JPEG, uploads it and
// writes it back via setNodeThumb, one node at a time.
function thumbBackfillTaskMessage(
  canvasId: string,
  missing: Array<{ id: string; title: string; mediaUrl: string }>,
): string {
  const lines = missing
    .map((n, i) => `${i + 1}. nodeId=${n.id}「${n.title}」 mediaUrl=${n.mediaUrl}`)
    .join("\n");
  return [
    `你是「Muse无限画布」的后台缩略图补做任务。画布上有 ${missing.length} 个图片节点只有约 1MB 的原图、还没有小图缩略图，用户在画布上看不到画面（全是黑卡）。你的任务是逐个把原图缩小成缩略图回填，不要给用户发消息，不要改动任何其他节点内容，更不要重新生成图片（不花生成额度，只下载已有原图缩小）。`,
    ``,
    `空间 slug：libtvshi-wu-xian-hua-bu`,
    `canvasId：${canvasId}（只补这一张画布的节点）`,
    ``,
    `待补缩略图的节点：`,
    lines,
    ``,
    `对每个节点依次做（做完一个立刻回填一个，不要攒到最后）：`,
    `1. 下载原图到临时目录。mediaUrl 以 ./blobs/ 开头的是本空间 blob 相对路径：拼到本机 daemon 的空间地址后下载，即 http://127.0.0.1:<daemon端口>/spaces/v2/libtvshi-wu-xian-hua-bu/blobs/<./blobs/ 之后的部分>（端口用你运行环境里能访问 daemon 的那个；之前补视频封面下载片段用的就是这个方法）。mediaUrl 是 http(s) 完整链接就直接 curl -L 下载。`,
    `2. 缩小：ffmpeg -y -i <下载的原图> -vf scale=480:-2 -q:v 4 <临时目录>/thumb-<nodeId>.jpg。`,
    `3. 上传缩略图：artifact.invoke_action 调用 uploadMedia，参数 {"dataBase64":{"$file":"<thumb jpg 本地路径>"},"mimeType":"image/jpeg","filename":"thumb.jpg"}，拿到 url。`,
    `4. 回填：artifact.invoke_action 调用 setNodeThumb，参数 {"canvasId":"${canvasId}","nodeId":"<nodeId>","thumbUrl":"<缩略图 url>","mediaUrl":"<上面清单里该节点的 mediaUrl 原样>"}。`,
    `某个节点下载或缩小实在失败就跳过它、继续下一个，不要因为一个失败放弃全部，也不要拿别的图片凑数。全部处理完直接结束。`,
  ].join("\n");
}

// A job whose agent died without calling complete/fail must not spin
// forever: past these ages it becomes failed-with-retry.
const STALE_QUEUED_MS = 30 * 60 * 1000;
const STALE_RUNNING_MS = 60 * 60 * 1000;

async function failStaleJobs(ctx: Ctx, rows: JobRow[]): Promise<JobRow[]> {
  const now = Date.now();
  const stale = rows.filter((row) => {
    const age = now - row.updatedAt.getTime();
    return (
      (row.status === "queued" && age > STALE_QUEUED_MS) ||
      (row.status === "running" && age > STALE_RUNNING_MS)
    );
  });
  if (!stale.length) return rows;
  const db = ctx.db<typeof schema>();
  for (const row of stale) {
    const error = "生成超时没有返回，点「重试」重新生成。";
    await db
      .update(schema.generationJobs)
      .set({ status: "failed", error, finishedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.generationJobs.id, row.id));
    await patchStoredNode(ctx, row.canvasId, row.nodeId, (node) =>
      node.generationJobId === row.id
        ? [{ ...node, status: "failed", generationError: error, generationStartedAt: null }]
        : [node],
    );
  }
  const staleIds = new Set(stale.map((r) => r.id));
  return rows.map((row) =>
    staleIds.has(row.id)
      ? { ...row, status: "failed" as const, error: "生成超时没有返回，点「重试」重新生成。", updatedAt: new Date() }
      : row,
  );
}

/* ------------------------------------------------------------------ */
/* Agent creation panel: chat → plan → nodes/edges → generation        */
/* ------------------------------------------------------------------ */

// 短剧工作室 structured settings from the studio panel. Null for
// ordinary Agent messages.
const studioSettingsSchema = z.object({
  // "generate" / "overseas" are 短剧大师 starting points （生成剧本 /
  // 短剧出海）; "upload" covers both panels' script upload.
  sourceKind: z
    .enum(["idea", "script", "upload", "ecommerce", "generate", "overseas"])
    .default("idea"),
  episodes: z.number().int().min(1).max(100).default(1),
  genres: z.array(z.string().max(20)).max(12).default([]),
  market: z.enum(["domestic", "overseas"]).default("domestic"),
  episodeDuration: z.number().int().min(30).max(300).default(90),
  // 短剧大师 structured settings (masters.tsx): region/language for
  // 出海， per-episode duration band as picked (0-1/1-2/2-3分钟）.
  dramaMaster: z.boolean().default(false),
  region: z.string().max(20).default(""),
  language: z.string().max(20).default(""),
  durationBand: z.string().max(10).default(""),
});

// 音乐MV structured settings from the music MV panel (musicMv.tsx).
// Null for ordinary Agent messages. The lyrics themselves travel in
// the message content; this carries the structured choices the
// pipeline guide branches on （段落/形式/主角/镜数上限/字幕）.
const musicMvSettingsSchema = z.object({
  songTitle: z.string().max(80).default(""),
  artist: z.string().max(60).default(""),
  // True when the user pasted/uploaded lyrics; false = song name
  // only, the agent must verify the lyrics before writing the
  // script and must never invent them.
  hasLyrics: z.boolean().default(false),
  // chorus = 副歌高光段； verse-chorus = 主歌+副歌； full = 全曲逐句.
  scope: z.enum(["chorus", "verse-chorus", "full"]).default("chorus"),
  // story = 剧情演绎歌词； singer = 演唱特写+应景空镜穿插；
  // scenery = 纯风景应景（无人物或背影剪影）.
  form: z.enum(["story", "singer", "scenery"]).default("story"),
  protagonist: z
    .enum(["female", "male", "duo", "none", "custom"])
    .default("female"),
  protagonistDesc: z.string().max(200).default(""),
  // 一句一镜 hard cap for this run; lines past the cap are listed
  // as 待续 in the script node instead of silently dropped.
  maxShots: z.number().int().min(4).max(40).default(16),
  subtitles: z.boolean().default(true),
  // User uploaded their own song audio / protagonist photo as
  // attachments: reuse them instead of generating replacements.
  hasSongAudio: z.boolean().default(false),
  hasProtagonistImage: z.boolean().default(false),
});

const agentSettingsSchema = z.object({
  // fullauto = 全自动 (whole chain, batched, retry, compose, cover);
  // auto = first batch only; confirm = nodes only, user generates.
  mode: z.enum(["fullauto", "auto", "confirm"]).default("fullauto"),
  mediaKind: z.enum(["video", "image", "3d"]).default("video"),
  model: z.string().max(60).default("智能模型"),
  aspect: z
    .enum(["智能", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16", "3:2", "2:3", "4:5"])
    .default("智能"),
  resolution: z.enum(["智能", "480P", "720P", "1080P"]).default("720P"),
  duration: z.number().min(1).max(60).default(10),
  style: z.string().max(40).default(""),
  count: z.number().int().min(1).max(8).default(1),
  // 权限分级： auto = run straight through; confirm-generate =
  // build the plan/nodes then stop before any generation for the
  // user to confirm; confirm-delete = generation may run, but
  // nothing may be deleted/discarded without user confirmation.
  permission: z
    .enum(["auto", "confirm-generate", "confirm-delete"])
    .default("auto"),
  studio: studioSettingsSchema.nullable().default(null),
  musicMv: musicMvSettingsSchema.nullable().default(null),
  // 首页创作台/口播类技能选的配音音色（描述性，如 沉稳男声/亲切女声），
  // Agent 生成配音/旁白节点时照此写声线；空=智能音色。
  voice: z.string().max(40).default(""),
});

const agentAttachmentSchema = z.object({
  name: z.string().max(200),
  type: z.string().max(100),
  url: z.string().max(4000),
  nodeId: z.string().max(64).nullable().default(null),
});

const agentReferenceSchema = z.object({
  nodeId: z.string().max(64),
  title: z.string().max(200),
  type: nodeTypeSchema,
  url: z.string().max(4000).default(""),
  content: z.string().max(2000).default(""),
  // Chip thumbnail in the panel (image thumb / video poster) and
  // the node's generation status at send time, so 「这个视频」 in
  // the conversation points at exactly one known node.
  thumbUrl: z.string().max(4000).default(""),
  posterUrl: z.string().max(4000).default(""),
  status: z.string().max(20).default(""),
});

const agentMessageSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  runId: z.string().nullable(),
  role: z.enum(["user", "agent", "progress"]),
  content: z.string(),
  attachments: z.array(agentAttachmentSchema),
  references: z.array(agentReferenceSchema),
  settings: agentSettingsSchema.nullable(),
  createdAt: z.string(),
});

const agentRunSchema = z.object({
  id: z.string(),
  sessionId: z.string(),
  userMessageId: z.string(),
  status: jobStatusSchema,
  mode: z.enum(["fullauto", "auto", "confirm"]),
  progress: z.string(),
  error: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const agentSessionSchema = z.object({
  id: z.string(),
  canvasId: z.string(),
  title: z.string(),
  messageCount: z.number(),
  updatedAt: z.string(),
});

type AgentSettings = z.infer<typeof agentSettingsSchema>;
type AgentMessageRow = typeof schema.agentMessages.$inferSelect;
type AgentRunRow = typeof schema.agentRuns.$inferSelect;

function toAgentMessage(row: AgentMessageRow): z.infer<typeof agentMessageSchema> {
  const settings = parseJson<unknown>(row.settingsJson, null);
  const parsedSettings = agentSettingsSchema.safeParse(settings);
  return {
    id: row.id,
    sessionId: row.sessionId,
    runId: row.runId,
    role: row.role,
    content: row.content,
    attachments: parseJson(row.attachmentsJson, []),
    references: parseJson(row.referencesJson, []),
    settings: parsedSettings.success ? parsedSettings.data : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toAgentRun(row: AgentRunRow): z.infer<typeof agentRunSchema> {
  return {
    id: row.id,
    sessionId: row.sessionId,
    userMessageId: row.userMessageId,
    status: row.status,
    mode: row.mode,
    progress: row.progress,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

// Built-in （官方） skill behaviours, keyed by the /name the user picks
// in the panel. The background agent follows these definitions.
// The mandatory storyboard chain, shared by every skill that makes
// shots: 三视图 (identity) → 分镜图 (per-shot frame generated FROM
// the three-view + scene/prop) → 镜头视频 (generated FROM the frame
// as first frame + three-view identity lock). Never skip the frame.
const STORYBOARD_CHAIN_RULE =
  "分镜铁律（三视图→分镜图→镜头视频，缺一不可）：先有角色三视图/场景/道具资产图，再为每一镜建一个分镜图图片节点（studioRole=storyboard-frame，标题如「第1集·镜01分镜图」），最后才是镜头视频节点（studioRole=shot-video）。连线必须齐全：分镜表→分镜图、出场角色三视图/场景/道具→分镜图、分镜图→镜头视频、出场角色三视图→镜头视频。生成分镜图时 referenceMedia 必须放出场角色三视图+场景图（+道具图）的 {nodeId,title,type,url,content,role}（role 分别 character-three-view/scene/prop，url 用资产节点真实 mediaUrl），prompt 写死「严格保持三视图同一人物脸型五官发型服装体型，只换本镜动作表情机位场景；单帧画面不是三视图排版」。生成镜头视频时 referenceMedia 必须放对应分镜图（role=storyboard-frame，作首帧）+出场角色三视图（role=character-three-view，锁脸），且必须等分镜图生成完成（有 mediaUrl）后才能 enqueue 视频——服务端会拒绝没有分镜图的镜头视频，绝不跳过分镜图直接生成视频，也绝不只把 @节点名写进提示词冒充参考图。";

const SKILL_GUIDES: Record<string, string> = {
  英语启蒙动画:
    "英语启蒙动画：默认效果=3D皮克斯萌宠森林故事30秒（用户参考视频同款），没特别说明一律按此做，不做2D扁平/单词卡开场。固定三主角先三视图定版 asset=true 锁角：灰毛小兔子（大眼粉腮红长耳）、三色豚鼠（棕黑白小个子）、灰毛大灰狼（脸颊创可贴、外凶内怂搞笑担当），用户传角色图则锁定传图；森林草地+藤蔓石洞场景定版图 asset=true 锁全片。围绕用户主题/句型定1个核心句型+3–5目标词，编30秒小剧情建剧本教学稿文本节点：开场玩耍→小意外/误会→紧张求助（Can anyone help us?）→反转揭晓（回声/影子/风声等不吓人的真相）→开心收尾点题；台词全是简单英文短句（每句≤6词），核心句重复2–3遍（如 Hello... hello... / It's just an echo!）。8–10镜分镜：全景建立森林→中景对话→表情夸张大特写（瞪眼张嘴/发抖/委屈/得意）交替，至少3个特写；逐镜分镜图引用三视图+场景图生成→镜头视频（分镜图首帧+三视图锁角，遵守分镜铁律）。配音萌宠童声英文对话慢速清晰情绪夸张，关键句可带回声重复；字幕底部中英双语：英文大字在上、中文小字在下，逐句对齐，英文拼写逐字验字乱码重做。compose 按30秒节奏合成、特写停顿留表情戏，封面三主角同框+英文标题大字+中文小字 textLock 验字。仅当用户明确说跟读才切B儿童跟读（3–6岁2–3分钟单词卡+停顿跟读+答题）、给单词列表切C单词视频（9:16每词一卡英音读两遍）、给成语切D成语寓言英语（30秒英文旁白+词汇卡），这三模式角色画风仍默认3D萌宠。儿童安全无真惊吓无品牌、不复刻受版权保护动画IP；每集只教一个句型不堆生词。",
  口播包装:
    "口播包装：把口播稿/主题做成竖版口播视频。建口播稿文本节点拆钩子→观点→收尾逐句标停顿重音；用户人像图作口播形象定版（asset=true，没有就按人设生成定版图，不复刻真人长相除非用户传自己的图）；脚本节点分镜表逐句排大字标题/关键词贴纸/示意画面；口播视频节点 aspect=9:16 以形象图为首帧（referenceMedia 真传）、口型跟台词，配音音频节点按设置音色生成；最后 compose 合成+封面（textLock 验字）。台词逐字照稿，扩写标明；大字逐字准确不遮脸；卖点功效只用用户给的，不用违禁词。",
  手绘知识动画:
    "手绘知识动画：知识点做成白板手绘逐笔生长动画。讲解稿拆 5–8 个画面节拍（每拍一句旁白+一个手绘元素）建文本节点；画风定版图（asset=true，白底/米纸底+单色线条+一处强调色）锁全片；逐拍分镜图引用定版生成，元素逐拍累积、位置大小延续上一拍；逐拍视频以分镜图为首帧做线条逐笔生长/手写标题，旁白音频按节拍生成；compose 按节拍合成，封面用最后一拍完整画面加大字。图上只写关键词大字逐字准确，长句进旁白；知识不编造数据出处，不确定标待核实。",
  推演讲解画板:
    "推演讲解画板：问题/事件做成逻辑推演动画。建推演大纲文本节点立问题、列已知条件与假设；拆推演链（条件→中间结论→再推演→最终结论，每步一句旁白+一个图表画面）；信息图风定版图（asset=true，箭头/节点/高亮色）锁视觉；逐段信息图分镜→图表生长动画视频，旁白按步生成；compose 按推演链合成，封面写问题大字+结论钩子。每步标清事实/假设/推测，数字日期只用用户给的或可核实的，图表文字简短逐字准确，结论带成立条件不绝对化。",
  资讯快报:
    "资讯快报：资讯/热点做成快讯短视频。提炼谁/何时/何事/影响拆 3–5 条快讯句建资讯稿文本节点并标来源；主播形象或资讯背景定版图（asset=true）+标题条版式全片统一；脚本分镜逐句排要点大字+相关画面；口播视频 aspect=9:16+快讯配音（语速偏快咬字清楚）；compose 合成带标题条与要点字幕，封面大字写核心事实。事实只用用户给的原文，不编造细节数据，未证实标据称/待证实，标题不夸大，人名地名数字逐字准确，不用未授权新闻画面冒充现场素材。",
  万物定格动画:
    "万物定格动画：小故事/产品做成黏土/纸片/毛毡/玩具定格逐帧动画。故事拆 4–6 个定格节拍建分镜表；选一种材质（没说默认黏土）建角色与场景定版图（asset=true）锁全片；逐拍分镜图引用定版生成、角色位置小步移动；逐拍视频以分镜图为首帧，低帧率顿挫+轻微抖动保留手工感，配旁白/音效；compose 按节拍拼接，封面用最萌一帧加大字。材质造型全片统一不漂移，不做流畅 CG 感；产品出镜外观锁定产品图不改款。",
  知识百大口播:
    "知识百大口播：知识点做成讲解员口播+示意图穿插视频。讲解稿按钩子问题→核心概念→举例→一句总结建文本节点逐句标时长；讲解员形象定版（用户人像图优先，没有按人设生成，不复刻真人）+示意图画风定版；脚本分镜排穿插（概念句配示意图、举例句配场景图）；口播段与示意图段视频 aspect=9:16 逐段生成，配音按设置音色、字幕逐句对齐；compose 交替合成，封面写知识点大字。讲解准确不误导，健康/法律/财经加仅供参考口径，字幕术语逐字准确写法统一。",
  故事绘本动画:
    "故事绘本动画：小故事做成绘本插画逐页微动+旁白朗读。故事分页 6–10 页（每页一句旁白一幅画）建分页稿文本节点；主角设定图+绘本画风定版（asset=true）锁全书；逐页插画引用角色定版生成、构图留字幕区；逐页视频以插画为首帧做小幅微动（云飘/水动/眨眼），旁白音频按选定音色朗读；compose 按页合成，封面书名大字+主角图。主角长相服装与画风全书一致，儿童向语言简单无惊吓画面，不复刻受版权保护绘本角色，字幕逐字准确字号够大。",
  产品讲解动画:
    "产品讲解动画：产品做成结构拆解/原理讲解动画。产品图作定版（asset=true，没有就建骨架请用户补图，不要凭空画产品），卖点逐条对应结构部位建产品信息文本节点；拆讲解链外观→拆解/剖面→原理演示→使用场景→卖点收尾；逐段分镜图引用产品定版生成拆解/原理示意图（标注线+关键词）；逐段动画视频+讲解配音，标注时机卡台词；compose 按讲解链合成，封面产品大图+核心卖点大字。外观配色Logo锁定，内部结构/专利/参数/功效不编造，标注简短逐字准确不遮主体，不用违禁词不贬低具体竞品。",
  万物讲解师:
    "万物讲解师：任意对象（产品/动物/建筑/概念）做成拟人讲解员讲解视频。选最抓人的切入点建讲解大纲文本节点；拟人讲解员定版图+对象定版图（asset=true，用户传图就锁定，不复刻真人除非用户传自己的图）；拆讲解链钩子问题→外观结构→原理/来历→冷知识→总结（每段一句旁白+一个画面）写脚本分镜；逐段分镜图引用定版生成→逐段视频 aspect=9:16（讲解员出镜+对象特写穿插），配音按设置音色；compose 合成，封面对象大图+钩子大字（textLock 验字）。事实准确不编造数据来历，不确定标待核实；形象全程锁定；术语带人话翻译；字幕逐字准确不遮脸不遮主体。",
  万物讲解师低价版:
    "万物讲解师低价版：省额度讲解。讲解稿压到 4 段内（钩子→是什么→为什么→总结）建文本节点；只建一张讲解员+对象同框定版图（asset=true）共用一个场景；每段一张分镜图引用定版→图生视频小幅动态 aspect=9:16，总生成段数≤4；配音整段一次生成；compose 合成，封面复用定版图加大字不额外生成。事实口径同万物讲解师不编造；形象场景全程同一套；汇报里提示精细版可切万物讲解师。",
  网感口播精剪:
    "网感口播精剪：口播稿精剪成网感快切口播。原稿压缩为钩子句+2–3个观点句+收尾金句，逐句标情绪点，建精剪稿文本节点并在汇报标明删改；形象定版（用户人像图优先）+网感字幕风定版（大字描边/关键词变色/梗贴纸适度）；脚本分镜每句一镜景别跳切、情绪点放大停顿；口播视频 aspect=9:16 逐段生成，配音语速偏快重音夸张但咬字清楚，关键词大字卡点；compose 快切合成，封面最有情绪一帧+金句大字。只删废话不扭曲观点，不低俗不用违禁词，字幕逐字准确不遮脸。",
  Vibe知识风:
    "Vibe知识风：氛围感知识短片。知识点提炼一句话内核，拆 4–6 个氛围节拍建文本节点；色调/光线/场景定版图（asset=true，参考图优先）锁全片；逐拍氛围画面（慢推/横移/光影变化空镜与细节特写，人物剪影或背影）分镜图→视频；低语旁白音频+环境音，字幕小字留白逐句浮现；compose 慢节奏合成，封面氛围图+内核句小字。知识内核准确，感悟不冒充科学结论；色调全片统一；字幕克制逐字准确；环境音不盖人声。",
  "3D建模科普":
    "3D建模科普：对象内部结构做成 3D 剖面/爆炸演示科普。列部件清单与讲解顺序建结构文本节点；3D 建模渲染风定版图（asset=true）锁材质配色与部件位置；逐段演示分镜整体旋转→剖面切开→爆炸分离→单部件特写→复原（每段一句旁白），分镜图引用定版→演示视频，标注线与部件名称卡时机；旁白音频同步演示；compose 合成，封面爆炸图+问题大字。结构只讲真实/常识构造，不编造零件参数；部件形状配色位置全片一致，标注逐字准确；剖面爆炸符合装配逻辑不穿模；术语带人话翻译。",
  一键拍电影导演大师:
    "一键拍电影导演大师：一句话想法拍成导演级短片。先建导演阐述文本节点（主题一句话/情绪曲线/视觉母题）扩三幕梗概；主角三视图+主场景+关键道具定版（asset=true，参考图锁定）；脚本节点导演分镜表逐镜写景别/机位/运镜/光影/表演，钩子镜与高潮镜重点设计；逐镜分镜图按三视图生成（遵守分镜铁律）→镜头视频以分镜图为首帧 aspect=16:9；台词配音+BGM；compose 按情绪曲线合成，封面按电影海报排版（textLock 验字）。角色全片同一人，调色一套逻辑，运镜服务情绪，不复刻具体电影画面与受版权保护角色。",
  二游番剧动漫大师:
    "二游番剧动漫大师：二次元番剧风短片。定题材（校园/异世界/机甲/日常）与世界观，主角设定图（asset=true）锁画风发型服装瞳色；建剧本节点写一集小剧情（开场钩子→日常/冲突→高光一幕→下集预告式收尾）；脚本分镜表标注番剧镜头语言（眼神特写/速度线/Q版插入/OP式蒙太奇）；逐镜分镜图引用设定图生成→逐镜视频，角色配音按人设音色，BGM 按题材；compose 番剧节奏合成，封面番剧主视觉排版标题字 textLock 验字。原创角色世界观，不复刻现有番剧/游戏角色设定；画风全片统一一种；字幕逐字准确。",
  矫情大师:
    "矫情大师：小事讲出大情绪的情感独白短片。心情/经历扩成独白稿（具体小事开头→情绪层层递进→一句扎心收尾）建文本节点；深夜氛围定版图（asset=true，夜色/雨窗/空街/背影，参考图优先）锁色调；逐句慢镜头画面分镜图→视频 aspect=9:16，留白多动作少；低语独白配音+环境音/钢琴氛围，字幕逐句浮现；compose 慢节奏合成，封面氛围图+扎心句。必须有具体小事打底不堆空洞金句；不冒充真实投稿不编造名人语录；情绪克制不卖惨；字幕逐字准确。",
  盘它:
    "盘它：万物盘玩讲解视频。提取对象设计盘玩动作链（握/转/摩挲/对撞听声）建大纲文本节点；对象定版图（asset=true）锁外观纹理，手部出镜方式一并定版；拆节拍亮相→上手盘→讲门道（材质/来历/包浆变化）→盘后对比；逐段手部特写+对象微距分镜图→视频 aspect=9:16，解说配音带摩擦声/碰撞声 ASMR 点缀；compose 合成，封面对象微距大图+「盘它」大字。外观纹理全程锁定不变样；门道不编造年代产地价格不炒作收藏价值；手部动作自然手型一致。",
  从夯到拉:
    "从夯到拉：梯队排行锐评视频。列齐参评对象并先声明排名标准（性能/颜值/性价比等）建榜单文本节点；分夯/顶级/人上人/NPC/拉胯五档逐个归位每档一句理由；榜单视觉定版（asset=true，梯队表版式+对象小图风格统一）；逐档揭晓从拉胯往夯倒序制造悬念，分镜图→视频 aspect=9:16，锐评配音逐个点名；完整梯队表定格收尾，compose 合成，封面榜单图+争议钩子大字。声明主观视角不冒充官方评测；对物不对人不人身攻击；参数价格不编造；榜单文字逐字准确、对象小图与名称对应。",
  爆款带货营销:
    "爆款带货营销：爆款带货短视频全案。商品图定版（asset=true，多参 referenceMedia 全部真传；纯文字先按描述建商品定版图），卖点按痛点强度排序建商品信息文本节点；脚本节点爆款分镜表（0–3秒痛点/反差钩子→场景演示→卖点逐条爆破每条配画面证据→价格锚点→行动号召，台词口语化每句≤15字）；逐镜分镜图引用商品定版→逐镜视频 aspect=9:16，口播配音带劲儿，卖点大字卡点；compose 强节奏合成，封面商品大图+价格/卖点大字。卖点价格只用用户给的真实信息，不编造功效销量库存原价，不用绝对化违禁词，食品美妆保健不写功效承诺，商品外观全程锁定，演示真实不夸张。",
  音乐MV:
    "音乐MV（歌词逐句应景）：输入歌名/歌词，按歌词写剧本，一句歌词一个画面、每个画面应景对应那句歌词的景。详细流水线见下方「音乐MV流水线」一节，严格按它执行：先核歌词（用户给了逐字照用；只给歌名先查证，查不到/不确定停下请用户粘贴歌词，绝不编造歌词冒充原词）→ 逐句剧本（每句标意象关键词+应景画面）→ 主角三视图/场景定版锁脸 → 逐句分镜表（一句一镜）→ 每句应景分镜图节点（MV·句01分镜图）→ 每句镜头视频（MV·句01，以分镜图为首帧）→ 歌曲音频 → 合成成片+封面。应景铁律：歌词写什么景画面就拍什么景，画面元素逐项对上歌词里的名词/动词/情绪，禁止拿通用氛围空镜糊弄任何一句；抽象句用象征物+主角反应具象化。",
  单人K歌MV:
    "单人K歌MV：单人演唱 MV。提取歌名/歌词选副歌高光段逐句标情绪与镜头建歌词文本节点（没给歌词只用歌名做氛围版并在汇报标明，不编造歌词冒充原词）；歌手形象定版（用户人像图优先锁定，没有按人设生成，不复刻真实歌手长相）+舞台/氛围场景定版（asset=true）；脚本分镜主歌中景叙事→副歌特写爆发→间奏氛围空镜，运镜随旋律呼吸；逐段演唱视频口型跟歌词+演唱音频，歌词字幕逐句卡点逐字准确；compose 按歌曲结构合成，封面歌手特写+歌名大字。形象全程同一人同一服装，不冒充原唱录音。",
  双人K歌MV:
    "双人K歌MV：双人对唱 MV。歌词逐句标演唱者（男/女/合唱）选对唱高光段建分词文本节点；两位歌手形象分别定版（用户两张人像图分别锁定，没有按人设生成一对，不复刻真实歌手）+同场景定版（asset=true）；脚本分镜轮唱单人特写→对视同框→合唱双人全景，分屏只在轮唱时用；逐段演唱视频各自口型跟各自歌词+双人演唱音频，字幕逐字准确并以颜色或位置区分演唱者；compose 合唱段收尾合成，封面双人同框+歌名大字。双人形象各自锁定不串脸，服装全程不变，歌词不乱改。",
  MV昆汀套色:
    "MV昆汀套色：高饱和套色风格 MV。定一对主撞色（如红/青、黄/紫）锁全片，章节字卡文案逐字定稿建文本节点；主角形象+复古场景（霓虹街景/公路酒馆按歌气质）定版（asset=true）；脚本分镜低角度张力镜头/快速推镜/定格字卡/慢动作走位，卡鼓点切镜；逐段视频 aspect=16:9+演唱/音乐音频，歌词字幕复古排版逐字准确；compose 套色调色统一合成，封面复古海报排版。只借套色与镜头手法，不复刻具体电影画面角色台词；主撞色全片不乱换，主角形象锁定；慢动作只用在高光点。",
  MV哈林涂鸦:
    "MV哈林涂鸦：涂鸦插画风 MV。定粗黑描边+鲜艳平涂色块+放射线条画风定版图（asset=true）锁全片；主角转涂鸦形象设定+动作库（跳跃/扭动/挥手）定版；按歌词节拍逐句排涂鸦场景，元素随鼓点弹跳缩放；逐段涂鸦动画视频+音乐音频，歌词手写涂鸦字幕逐字准确且可读；compose 节奏合成，封面涂鸦主角+歌名涂鸦字。借涂鸦语言不临摹具体艺术家原作构图；描边粗细/色块饱和/放射线元素全片统一；动作卡鼓点不乱抖。",
  MV像素:
    "MV像素：8-bit 像素游戏风 MV。定像素颗粒大小+复古主机调色板画风定版图（asset=true）锁全片；主角像素化设定+关卡场景（草原/城堡/太空按歌选）定版；闯关式分镜出发→跳跃收集→遇敌/难关→通关庆祝对应主副歌结构；逐段像素动画视频+音乐音频（可加 8-bit 音色点缀），歌词做游戏对话框字幕逐字准确；compose 合成，封面游戏封面式排版标题像素字 textLock 验字。像素颗粒与调色板全片统一不混写实画面；原创关卡主角不复刻具体游戏角色原图；动作带游戏感卡节拍。",
  "手持跟拍vlog":
    "手持跟拍vlog：手持相机跟拍的日常vlog：轻微晃动、真实环境声、边走边聊的临场感。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（手持跟拍轻微自然晃动、真实环境光、边走边聊不摆拍）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 手持跟拍），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：一天的行程/一件事（可传本人图）；产出：vlog成片 + 封面，约 30–60 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "高密度潮流PV":
    "高密度潮流PV：信息密度拉满的潮流PV：快切、撞色字卡、节拍轰炸，15秒记住一个点。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（高密度快切、撞色大字卡、每拍一个信息点卡鼓点）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 快切撞色），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：宣传对象+核心卖点/口号；产出：潮流PV成片 + 封面，约 15–30 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "中二对比带货":
    "中二对比带货：中二热血的对比带货：用前拉胯用后封神，夸张演绎但卖点真实。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（用前/用后强对比演绎、中二热血台词、卖点逐条爆破）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 对比演绎），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：商品名+卖点+价格（可传商品图）；产出：对比带货成片 + 封面，约 25–45 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "抖音反转短剧":
    "抖音反转短剧：抖音式反转短剧：前3秒立误会，结尾一句反转打脸，评论区吵起来。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（3秒钩子立误会、中段加压、结尾一句反转收尾留评论钩子）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 反转结构），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：一句话剧情/误会梗；产出：反转短剧成片 + 封面，约 30–60 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "苹果发布会产品片":
    "苹果发布会产品片：发布会级产品片：黑底聚光、极简字卡、产品旋转特写，高级感拉满。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（黑底聚光、极简大字卡、产品缓慢旋转与微距特写）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 黑底极简），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：产品图+核心参数/卖点；产出：产品片成片 + 封面，约 30–60 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "电影级运镜短剧":
    "电影级运镜短剧：电影运镜讲短剧：推拉摇移跟全用上，每镜都有调度意图。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（每镜写清景别机位运镜、光影调度、情绪曲线推进）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 电影运镜），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：一句话剧情（可传角色图）；产出：运镜短剧成片 + 封面，约 60–90 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "历史人物APP口播":
    "历史人物APP口播：历史人物像刷APP一样口播：古人拿手机讲自己的故事，反差萌。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（历史人物定版锁服装、手机APP界面元素穿插、现代口语讲古事）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 古人现代口播），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：历史人物+一个事件/知识点；产出：口播成片 + 封面，约 40–75 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "荒诞反转广告":
    "荒诞反转广告：荒诞剧情广告：离谱开局、神转折落到产品，笑完记住品牌。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（荒诞离谱开局、层层加码、转折自然落到产品卖点）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 荒诞喜剧），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：商品名+卖点（可传商品图）；产出：荒诞广告成片 + 封面，约 25–45 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "手绘笔记本动画":
    "手绘笔记本动画：笔记本纸面手绘动画：铅笔线条在横线纸上活过来，边画边讲。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（横线笔记本纸底、铅笔线条逐笔生长、元素位置逐拍延续）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 16:9 · 纸面手绘），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：知识点/小故事；产出：手绘动画成片 + 封面，约 40–80 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "路人手机实拍":
    "路人手机实拍：路人视角手机实拍：随手拍的真实感，像刷到路人发的现场视频。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（手机随手拍视角、轻微抖动与对焦呼吸、真实环境声）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 手机实拍感），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：一个场景/事件一句话；产出：实拍感成片 + 封面，约 15–40 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "海浪沙印商品":
    "海浪沙印商品：海浪沙滩印出商品轮廓：浪退沙现、商品从沙印中浮现的治愈广告。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（海浪退去沙面浮现商品轮廓、阳光水光、商品最终完整露出）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 海滩治愈），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：商品图+卖点；产出：商品广告成片 + 封面，约 15–30 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "圆弧卡点宣传":
    "圆弧卡点宣传：圆弧轨迹卡点宣传：元素沿弧线飞入定格，节拍点精准落位。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（元素沿圆弧轨迹飞入、每个鼓点定格一个信息、收尾完整版式）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 弧线卡点），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：宣传对象+口号/卖点；产出：宣传成片 + 封面，约 15–30 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "方格资讯口播":
    "方格资讯口播：方格版式资讯口播：网格分屏+要点格子逐个点亮，快讯感强。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（方格网格版式、要点格逐个点亮、主播格与信息格分工）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 方格分屏），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：资讯原文/一句话热点；产出：资讯口播成片 + 封面，约 25–45 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "棋子小人历史":
    "棋子小人历史：棋盘上的小人演历史：棋子角色走位攻防，把战役讲成棋局。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（棋盘棋子小人走位、阵营配色分明、俯拍棋局与特写交替）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 棋盘微缩），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：历史事件/战役一句话；产出：历史动画成片 + 封面，约 50–90 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "绘本儿童科普":
    "绘本儿童科普：绘本风儿童科普：柔和插画+简单问答，小朋友听得懂的为什么。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（绘本柔和插画、主角小动物提问、语言简单无惊吓画面）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 绘本插画），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：科普问题一句话；产出：儿童科普成片 + 封面，约 45–90 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "食材奇观带货":
    "食材奇观带货：食材奇观带货：食材飞舞组装、汁水特写，把食欲拍到顶格。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（食材慢动作飞舞组装、汁水蒸汽特写、成品大特写收尾）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 美食奇观），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：食品商品+卖点+价格；产出：带货成片 + 封面，约 20–40 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "大字知识口播":
    "大字知识口播：大字报式知识口播：满屏大字逐句砸出来，静音刷也能看懂。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（满屏大字逐句出现、关键词变色放大、静音可读）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 满屏大字），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：知识点/讲解稿；产出：知识口播成片 + 封面，约 30–60 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "杂志拼贴新闻":
    "杂志拼贴新闻：杂志拼贴风新闻：报纸剪贴+照片拼贴+手写批注，复古新闻感。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（杂志剪贴拼贴、照片与标题块错落、手写批注点缀）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 杂志拼贴），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：新闻/资讯要点；产出：拼贴新闻成片 + 封面，约 30–50 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "产品界面动效":
    "产品界面动效：产品界面动效片：APP/软件界面流畅演示，功能点逐个高亮。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（界面元素流畅入场、功能点逐个高亮放大、手指点击引导）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 16:9 · 界面演示），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：产品/APP功能清单（可传界面图）；产出：界面动效成片 + 封面，约 25–45 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "日系番剧感":
    "日系番剧感：日系番剧感短片：清透画风、日常治愈、OP式蒙太奇。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（日系清透画风、日常光影、OP式蒙太奇与定格特写）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 日系清透），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：一句话日常/剧情；产出：番剧感成片 + 封面，约 40–80 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "好物实拍快剪":
    "好物实拍快剪：好物实拍快剪：真人上手快剪演示，3秒一个卖点不拖沓。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（真人上手实拍、3秒一个卖点快剪、手部演示真实）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 实拍快剪），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：商品名+卖点（可传商品图）；产出：快剪带货成片 + 封面，约 20–35 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "等距微缩3D":
    "等距微缩3D：等距视角微缩3D：小房子小街道像模型一样精致，治愈俯瞰。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（等距视角、微缩模型质感、柔和光影与小元素动态）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 1:1 · 等距3D），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：场景/主题一句话；产出：微缩动画成片 + 封面，约 30–60 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "复古胶片":
    "复古胶片：复古胶片短片：颗粒、漏光、褪色，像翻出90年代的录像带。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（胶片颗粒漏光褪色、日期戳、慢节奏生活片段）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 胶片质感），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：一句话故事/氛围；产出：胶片感成片 + 封面，约 30–60 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "极简几何形变":
    "极简几何形变：极简几何形变动画：圆方三角互相变形讲清一个概念。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（极简几何图形形变、纯色背景、形变逻辑对应概念）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 1:1 · 极简几何），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：概念/知识点一句话；产出：几何动画成片 + 封面，约 25–45 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "黏土3D":
    "黏土3D：黏土3D动画：圆润黏土角色与场景，手工捏制感治愈。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（黏土圆润质感、指纹手工痕迹、角色造型全程一致）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 1:1 · 黏土3D），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：小故事/知识点；产出：黏土动画成片 + 封面，约 30–60 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "大字报快闪":
    "大字报快闪：大字报快闪：大字逐词闪现卡节拍，一句话砸进脑子。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（大字逐词快闪卡鼓点、黑白或撞色、结尾整句定格）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 大字快闪），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：一句口号/观点；产出：快闪成片 + 封面，约 10–25 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "报刊分栏":
    "报刊分栏：报刊分栏讲解：报纸版式分栏排版，图文并茂讲清一件事。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（报刊分栏版式、标题栏正文栏图片栏逐栏点亮）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 16:9 · 报刊版式），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：知识点/资讯要点；产出：分栏讲解成片 + 封面，约 40–75 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "蓝图线稿":
    "蓝图线稿：蓝图线稿动画：工程蓝图白线绘制，结构原理一笔笔显形。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（深蓝底白线工程制图、尺寸标注、线条逐笔绘制显形）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 蓝图线稿），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：结构/原理对象；产出：线稿动画成片 + 封面，约 40–80 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "扁平科普":
    "扁平科普：扁平插画科普：扁平人物图标讲知识，清爽易懂适合日更。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（扁平插画人物图标、纯色块、动作简洁信息清楚）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 16:9 · 扁平插画），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：科普知识点；产出：科普成片 + 封面，约 40–75 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "纸感教程":
    "纸感教程：纸感教程动画：纸片折叠翻页做教程，步骤一目了然。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（纸片质感折叠翻页、步骤编号逐个出现、手写标注）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 16:9 · 纸感），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：教程主题/步骤清单；产出：教程成片 + 封面，约 40–80 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "扁平MG":
    "扁平MG：扁平MG动画：MG动态图形讲产品/概念，节奏明快专业。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（扁平MG动态图形、元素弹性入场、转场衔接流畅）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · MG动画），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：产品/概念+卖点；产出：MG动画成片 + 封面，约 30–60 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "赛博全息":
    "赛博全息：赛博全息风：全息投影界面+霓虹光效，未来科技感宣传。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（全息投影界面、霓虹光效扫描线、数据流元素）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 16:9 · 全息科技），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：宣传对象/产品+卖点；产出：全息宣传成片 + 封面，约 20–40 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "水墨国风":
    "水墨国风：水墨国风动画：墨色晕染山水人物，东方意境讲故事。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（水墨晕染、留白构图、墨色浓淡层次与朱砂点缀）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 水墨），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：故事/诗词/主题一句话；产出：水墨成片 + 封面，约 40–80 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "木刻版画":
    "木刻版画：木刻版画风：刀刻线条黑白对比，民间故事感拉满。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（木刻刀痕线条、黑白强对比、民间叙事构图）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 16:9 · 木刻版画），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：故事/传说一句话；产出：版画成片 + 封面，约 40–80 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "真素材聚焦":
    "真素材聚焦：真素材聚焦剪辑：真实素材画面+局部放大圈注，证据感强。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（真实素材感画面、局部放大圈注箭头、旁白逐点解读）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 素材聚焦），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：素材画面描述/参考图+观点；产出：聚焦成片 + 封面，约 25–50 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "AI同题问答":
    "AI同题问答：AI同题问答：同一问题多角度回答对比，观点碰撞有看点。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（同题多视角回答轮流出镜、观点卡对比、结尾总结）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 问答对比），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：一个问题/话题；产出：问答成片 + 封面，约 40–75 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "2.5D微缩":
    "2.5D微缩：2.5D微缩场景：层叠景深的小世界，镜头横移像看立体书。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（2.5D层叠景深、微缩场景、镜头横移视差）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 2.5D），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：场景/主题一句话；产出：微缩成片 + 封面，约 30–60 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "数据图表生长":
    "数据图表生长：数据图表生长动画：柱状折线逐年生长，数字故事一目了然。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（图表逐段生长、数字滚动、关键节点标注事件）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 图表动画），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：数据/对比主题（给数字）；产出：图表成片 + 封面，约 35–70 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "霓虹赛博":
    "霓虹赛博：霓虹赛博风：霓虹灯管字+雨夜街道，潮酷宣传片。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（霓虹灯管字、雨夜反光街道、粉青撞色光效）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 竖版 · 霓虹夜景），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：宣传对象+口号；产出：霓虹成片 + 封面，约 15–35 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "像素闯关":
    "像素闯关：像素闯关动画：像素角色一路闯关讲完一个流程/故事。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（像素颗粒统一、闯关关卡推进、收集与通关反馈）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 像素），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：流程/故事一句话；产出：像素成片 + 封面，约 30–60 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "撕纸拼贴":
    "撕纸拼贴：撕纸拼贴动画：撕纸边缘拼贴画面，手工杂志感讲故事。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（撕纸毛边拼贴、纸纹质感、元素逐片贴入）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 9:16 或 16:9 · 撕纸拼贴），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：故事/知识点一句话；产出：拼贴成片 + 封面，约 35–70 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "层叠剪纸":
    "层叠剪纸：层叠剪纸动画：多层剪纸景深，影子与镂空讲民间故事。提取主题/稿件/商品信息建大纲或脚本文本节点，参考素材作定版资产（asset=true）；定版锁风格（多层剪纸镂空、层间景深影子、红金或青绿配色）；脚本节点分镜表逐段写画面/台词旁白/时长；逐段分镜图引用定版生成→逐段视频以分镜图为首帧（画幅按规格 16:9 或 9:16 · 剪纸），配音按设置音色、字幕逐句对齐；compose 合成，封面大字 textLock 验字。输入：故事/传说一句话；产出：剪纸成片 + 封面，约 40–80 秒成片。主体全程锁定不漂移，事实卖点价格只用用户给的，不编造不用违禁词，字幕逐字准确。",
  "爆款真人封面":
    "爆款真人封面：爆款真人封面：真人表情特写+大字标题，信息流里一眼被点。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（真人表情特写占半幅、大字标题层级最强、背景简化），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：主题+标题文案（可传本人图）；产出：封面图 2–4 版；规格：3:4 竖版封面。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "创意短视频封面":
    "创意短视频封面：创意短视频封面：反常识构图+悬念文案，勾人点进来。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（反常识创意构图、悬念文案留白、主体突出），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：视频主题+悬念句；产出：封面图 2–4 版；规格：3:4 竖版封面。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "多风格活人感封面":
    "多风格活人感封面：多风格活人感封面：同一人多套风格封面，真实不塑料。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（同一人物锁定、多套风格版式、皮肤纹理真实不磨皮），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：本人图+标题文案；产出：多风格封面组图；规格：3:4 竖版封面。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "影视博主封面":
    "影视博主封面：影视博主封面：剧照感画面+影评大字，像头部影视号封面。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（电影剧照感构图、影评观点大字、暗角氛围），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：影视主题+观点句；产出：封面图 2–4 版；规格：3:4 竖版封面。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "生活感大字封面":
    "生活感大字封面：生活感大字封面：日常场景+手写大字，松弛真实有烟火气。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（日常生活场景、手写感大字、自然光松弛感），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：生活主题+标题文案；产出：封面图 2–4 版；规格：3:4 竖版封面。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "去AI感随拍":
    "去AI感随拍：去AI感随拍图：像手机随手拍的真实照片，零塑料零精修感。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（手机随拍质感、轻微噪点与环境光瑕疵、真实皮肤纹理），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：场景/人物一句话（可传参考图）；产出：随拍图 2–4 版；规格：3:4 或 9:16 照片。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "数码博主封面":
    "数码博主封面：数码博主封面：产品大特写+参数大字，评测感专业可信。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（产品大特写、参数卖点大字、干净科技背景），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：产品图+核心参数；产出：封面图 2–4 版；规格：3:4 竖版封面。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "旅行封面":
    "旅行封面：旅行封面：目的地大景+人物小比例，攻略感标题排版。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（目的地标志性大景、人物小比例点缀、攻略标题排版），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：目的地+标题文案；产出：封面图 2–4 版；规格：3:4 竖版封面。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "餐饮五连图":
    "餐饮五连图：餐饮五连图：门头/招牌菜/环境/细节/价格五张成套种草图。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（五张统一色调版式、菜品食欲特写、价格信息真实），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：餐厅/菜品信息（可传图）；产出：五连图整套；规格：3:4 竖版组图。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "九宫格表情包":
    "九宫格表情包：九宫格表情包：同一角色九种表情配字，聊天斗图神器。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（同一角色九格表情、每格配短字、描边醒目小图可读），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：角色设定+表情词清单；产出：九宫格表情包图；规格：1:1 九宫格。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "超现实波普拼贴":
    "超现实波普拼贴：超现实波普拼贴：波普撞色+超现实元素拼贴，艺术感海报。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（波普撞色、超现实元素拼贴、网点与粗描边），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：主题+标题文案；产出：拼贴海报图 2 版；规格：3:4 竖版海报。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "短剧高点击封面":
    "短剧高点击封面：短剧高点击封面：冲突瞬间定格+悬念大字，点击率拉满。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（冲突瞬间表情特写、悬念大字、人物关系一眼看懂），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：短剧剧情+悬念句（可传剧照）；产出：封面图 2–4 版；规格：3:4 竖版封面。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "3C详情图":
    "3C详情图：3C详情图：参数图解+结构标注，数码产品详情页单图。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（产品主体+参数标注线、规格排版清楚、科技感背景），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：产品图+参数清单；产出：详情图 1–3 张；规格：3:4 竖版详情图。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "电影片头封面":
    "电影片头封面：电影片头封面：片名大字+主视觉，像院线电影海报。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（电影海报构图、片名大字层级最强、演职员小字排版），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：片名+一句话梗概；产出：海报封面图 2 版；规格：2:3 竖版海报。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "易拉宝展架":
    "易拉宝展架：易拉宝展架设计：门店活动展架，远看读得清近看有细节。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（展架竖版版式、主标题远看可读、活动信息层级清楚），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：活动主题+时间地点/优惠；产出：展架设计图 2 版；规格：竖版展架比例。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  "素人随手拍种草":
    "素人随手拍种草：素人随手拍种草图：像普通用户晒单，真实可信不像广告。先建文案与风格锁定文本节点逐字锁定标题文案，参考图作主体定版资产（asset=true，没有按描述生成，不冒充真人/真商品）；成图图片节点 count=2 小样多版（素人随手拍视角、真实家居场景、商品自然露出），params 带 textLock 走自动验字（错字修字/重生成、验不过不交付），定稿同节点重生成不另建。输入：商品图+使用感受；产出：种草图 2–4 版；规格：3:4 竖版照片。卖点价格参数只用用户给的真实信息，不编造不用违禁词，无多余文字水印。",
  脑洞造物局:
    "脑洞造物局（东方志怪AI奇幻短片导演，用户提供的技能包 V2.0，适配画布真生成）：把日常物品/生活现象/抽象概念/参考视频转化成原创、视觉奇观、悬念与认知反转的AI短片。默认参数：中文、9:16、60秒、抖音、东方志怪电影级写实CG、暗青+赤红+暗金、古典志怪旁白、荒诞严肃悬念反转叙事、15–20镜单镜2–5秒；用户指定优先。模式判定：A参考视频深度解析（确认能否读取，提取真实时长按时间码拆镜，分析叙事目的/主体构图/人物场景/景别角度/运镜/主体运动/色彩光影/可识别旁白/音乐音效剪辑节奏/创意机制，提炼可复用方法与原创模板；严格区分实际观察事实/合理技术推测/无法确认信息，读不到视频绝不假装观看、不编造镜头旁白时间码）/ B原创短片生产（默认完整流程）/ C批量选题（每选题：片名/原始物品/异世界身份/核心脑洞/叙事视角/视觉奇观/结局反转/制作难度/推荐理由，写文本节点）/ D分镜制作（用户给剧本直接拆分镜）/ E图片提示词 / F视频提示词 / G低成本版（减角色场景复杂动作多人互动大特效，优先静态构图/缓慢运镜/单主体动作/环境动态/后期合成）。创意引擎：公式=日常事物×世界观错位×功能重新解释×尺度变化×信息差×认知反转；必须保留物品真实功能与辨识特征、让功能成为异世界运行规则，禁止现代物品简单摆进古代场景；方法至少组合两种（尺度转换/身份转换/功能神话化/因果反转/时代错位/微观视角/宏观视角/规则实体化/日常行为史诗化/严肃叙事与荒诞现实反差）。完整流程建节点执行：①物品基因分析文本节点（外形结构材质颜色/真实功能工作原理/使用方式/运动声音特征/视觉记忆点/情绪与神话联想/潜在冲突/反转机会）②5个独立创意（标题/一句话故事/核心创意/开场钩子/冲突/视觉高潮/最终反转）按新鲜度20+前3秒15+视觉20+世界观逻辑15+反转合理性15+可行性15评分选优（评分仅内部比较不冒充传播预测）③世界观（年代地理文明/社会与超自然规则/物品身份力量来源与限制/主角目标/冲突/真相，内部自洽）④反转设计（先定结局：观众先信什么/真相/隐藏信息/伏笔画面/首次揭露/最后一镜反转；无伏笔不反转、不用梦境结局）⑤故事结构（0–5%异常画面/5–15%悬念/15–30%世界观/30–50%核心事件/50–70%冲突升级/70–85%视觉高潮/85–95%真相揭晓/95–100%余韵，按时长换算）+剧本旁白（完整故事/旁白/对白/配音情绪重音停顿/旁白时间轴；古典志怪+现代中文，简洁有画面感有节奏不重复画面不过度解释保留悬念，60秒旁白150–220字）⑥视觉圣经（风格时代建筑服装材质/主辅危险色/光源空气天气/空间尺度构图摄影；默认原创东方志怪、电影级写实CG、中式暗黑奇幻、巨物美学、古旧青铜潮湿岩石真实材质、低调照明暗青环境光赤红火光体积雾电影景深空间压迫感）⑦角色资产CHAR_001…（姓名年龄身份身高体型面部发型服装材质配饰道具性格/固定特征/禁止变化特征；建三视图资产图 asset=true，正侧背+面部特写）⑧场景资产ENV_001…（空间结构建筑材质主光辅助光空气环境运动区域出入口固定背景尺度参照；全景/局部定版图）⑨道具资产PROP_001…（尺寸颜色材质外观核心功能/静止与激活状态/视觉特效/固定外观；独立设定图）⑩电影分镜表脚本节点（每镜：编号/起止/时长/叙事目的/角色场景道具ID/景别角度焦段构图/运镜/主体动作/环境光影变化/首尾帧状态/旁白对白/音效音乐/转场/连续性/难度；总时长严丝合缝等于目标时长）⑪逐镜分镜图（遵守分镜铁律按三视图+场景+道具参考生成；单图一个明确瞬间不安排连续动作；提示词重述角色关键外观不只写ID；结构=主体外观+固定特征+姿态+空间关系+道具+环境+景别角度构图+光源色彩材质风格画幅）⑫镜头视频（分镜图作首帧 referenceMedia 真传；结构=初始状态+运镜+主体运动+环境动态+光影变化+结束状态+稳定性约束；一镜一主动作一主运镜、写清速度方向、复杂动作拆镜、真实物理、五官服装稳定；记录失败风险与低成本替代）⑬连续性逐镜检查（五官服装发型/场景结构/人物位置/道具尺寸状态/光源方向/运动方向/摄影轴线视线/首尾帧衔接，上镜结束状态被下镜继承）⑭声音设计（环境底噪/人物声/脚步衣物/道具声/特殊音效/空间混响/BGM与高潮/反转静音/结尾余韵逐镜时间轴，配音音频节点按旁白稿与设置音色生成）⑮剪辑合成（compose 时间线按分镜顺序、自然硬切与动作匹配优先、速度调整、音乐卡点、字幕、声音桥接、统一调色、封面帧）⑯发布包装（10标题不泄露全部反转/5封面文案/3套发布文案/5互动问题/推荐话题/封面图 textLock 验字/系列续作选题）⑰质量检查（创意成立/功能保留/世界观自洽/反转合理/前3秒抓人/视觉高潮/人物道具场景一致/动作不过复杂/总时长准确/旁白不超时；发现问题先修正再交付）。执行规则：只给主题自动完整生产；说只要选题只出选题；说逆向拆解分析实际素材；说电影版加强空间调度光影镜头语言声音层次；说低成本版降难度；说继续从上次停处续不重做已完成部分；禁止用其余同上/自行补充替代实际内容；没真生成不声称已生成；全程原创表达不复刻参考作品具体画面台词。",
  电商大师:
    "电商大师（五种模式，参数以用户需求里写明的为准，缺的按默认）：①套图——构成默认营销1/细节2/卖点2/场景2/人物2共9张，每类张数用户可调（0–6），每张一个图片节点逐张生成：营销图=头图海报感+核心卖点大字，细节图=材质做工接口特写，卖点图=一条卖点一张图解排版，场景图=真实使用场景，人物图=真人上身/手持展示；全套同一商品、同一配色光线版式。②主图视频——脚本节点（分镜表）+主图视频节点（时长按用户选的10/15/30秒），商品全程清晰露出。③主图优化——必须真实下载查看用户主图再诊断（主体占比/卖点可见度/配色对比/文字层级/背景干扰），策略分发散（大胆换构图配色场景探索新版式）/稳定（保留原构图只修光影清晰度卖点层级）/混合（一半稳定一半发散），张数1–4，每张一个节点，商品外观锁定只改版式；没主图请用户上传不编造诊断。④详情图——竖版详情页长图分节（头图→痛点→卖点图解→细节特写→规格→场景收尾）。⑤白底图——纯白底、主体占比按用户滑杆（50–95%，默认80%）、完整不裁切、无文字水印。比例用户可选（1:1/3:4/4:5/4:3/9:16/16:9）按选的来。案例同款只套构成与版式，商品永远是用户自己的。商品定版多参/纯文字、卖点合规口径见「电商规则」。",
  短剧大师:
    "短剧大师（三种起点，参数以用户需求里写明的为准）：①上传剧本——附件是剧本文件（txt/md/doc/docx/pdf，≤10万字），先下载解析全文（doc/docx/pdf 用工具提取文本），超过10万字取前10万字并汇报说明，解析不到如实说不编造剧情；按原文核心剧情人物拆解改编，不整段照抄。②生成剧本——一句话想法先写剧本（梗概人物关系+分集大纲）再走全流水线。③短剧出海——按目标地域与台词语言本地化创作（人物姓名/场景/文化梗/价值观冲突适配当地，台词与字幕文案全用目标语言，画面避免中文招牌），不是中文直译。规格：28种风格选一、画幅16:9或9:16、集数5/10/20/30、每集0-1/1-2/2-3分钟。流水线同「短剧工作室流水线」：大纲→资产区三视图锁脸→分镜表→逐镜分镜图（根据三视图生成）→镜头视频（分镜图首帧）→配音→时间线+封面；第1集全链生成，其余集建大纲与分镜结构续跑。",
  短剧工作室:
    "短剧工作室：按七阶段流水线做短剧——剧本大纲→资产区三视图/场景/道具→分镜表→逐镜分镜图（根据三视图生成）→镜头视频（以分镜图为首帧）→配音→时间线拼集。详细流水线见下方「短剧工作室流水线」一节，严格按它执行并分阶段汇报。",
  剧本医生:
    "剧本医生：诊断用户引用/粘贴的剧本（没有剧本就请用户先粘贴或 @引用脚本/文本节点，不要编造诊断对象）。建一个文本节点「剧本医生诊断」（studioRole=doctor、review=pending、version=R01），内容分节：①节奏（每集钩子位置、拖沓段落）②钩子（开场3秒、集尾悬念）③人设（动机、反差、记忆点）④逻辑漏洞（前后矛盾、降智桥段）⑤修改建议（逐条可执行，注明改哪一集哪一场、怎么改）。诊断要具体到集/场/台词，不要泛泛而谈。可再建一个文本节点「修改版大纲」给出改后分集大纲，连线 诊断→修改版大纲。文本内容你直接写好，不用 enqueueGeneration。",
  视频反解:
    "视频反解：分析用户引用/上传的视频（能拿到文件就下载后用 ffmpeg 抽帧逐帧看画面、镜头运动、光影与节奏），输出一个脚本节点（分镜表：镜号/时长/景别/画面提示词/台词）+ 每镜分镜图节点（studioRole=storyboard-frame）+ 对应镜头视频节点；画布上已有角色三视图/场景资产时，分镜图必须连上并以它们为参考生成。拿不到视频文件时不要编造具体画面，在回复里说明没能读到视频，并先建好空分镜表结构请用户补充。",
  剧本资产一站成片:
    "剧本资产一站成片：把用户的剧本/想法做成全链路——脚本节点（完整分镜表）→ 角色三视图/场景/道具资产图 → 逐镜分镜图（studioRole=storyboard-frame，根据三视图+场景图参考生成）→ 镜头视频（studioRole=shot-video，以分镜图为首帧+三视图锁脸）→ 配音/BGM 音频节点，全部左→右连线。先出三视图、再出分镜图、最后出视频，保证角色一致性，绝不跳过分镜图。",
  电影广告全能导演:
    "电影广告全能导演：按电影广告结构导演（3 秒钩子 → 产品/主体特写 → 情绪或卖点高潮 → 品牌收尾定格），先建主体/产品三视图或设定图资产，再出脚本节点（分镜表）+ 逐镜分镜图（根据三视图/设定图参考生成）+ 镜头视频（以分镜图为首帧），提示词写清镜头语言、光影和产品质感。",
  角色四视图:
    "角色四视图：为同一角色建 4 个图片节点（正面全身、侧面全身、背面全身、面部特写），提示词锁定同一长相、发型、服装、体型，纯色背景设定图风格；有参考图就用 @引用锁脸。四个节点竖排或 2×2 排布，不重叠。",
  微表情导演:
    "微表情导演：建人像视频节点，提示词细写微表情变化过程（眼神移动、眨眼、嘴角微动、呼吸感、情绪转折的时间点），近景/特写，浅景深；有角色参考图就作为首帧引用。",
  多机位九宫格:
    "多机位九宫格：建一个图片节点，提示词要求同一场景同一主体 9 个机位（全景、特写、俯拍、仰拍、侧面、背面、过肩、主观视角、远景）拼成 3×3 网格，风格光线一致。",
  角色三视图:
    "角色三视图：建一个图片节点，同一角色正面/侧面/背面全身并排，纯色背景，服装发型体型完全一致，设定图风格。",
  光影校正:
    "光影校正：基于引用图片建一个新的图片节点，提示词保留主体与构图，只校正光影（主光方向、面部阴影层次、轮廓光、避免死黑过曝），生成时把原图作为参考。",
  图片超分画质增强:
    "图片超分画质增强：基于引用/上传的图片建一个新的图片节点，提示词要求保持原图内容、构图、人物长相完全不变，只做高清增强（细节锐化、去噪、质感提升），生成时把原图作为参考图传入，目标分辨率用设置里的清晰度（智能则用最高档）。没有引用图片时在回复里请用户先 @引用或上传图片，不要凭空生成一张无关图冒充超分。",
  创作分镜:
    "创作分镜：把想法拆成电影级分镜——先确认/建角色三视图与场景资产图，再脚本节点分镜表（镜号/时长/景别/运镜/画面提示词/台词，运镜写清推拉摇移跟），再为每镜建分镜图节点（studioRole=storyboard-frame，根据出场角色三视图+场景图参考生成）并连线，最后建镜头视频节点（以分镜图为首帧）。画布上已有三视图就直接用它，不要重画一个新角色。",
  一站式营销视频创作:
    "一站式营销视频创作：按 UGC 带货结构（痛点钩子 → 产品展示 → 使用场景 → 卖点字幕感画面 → 行动号召收尾）先建产品/人物设定图资产，再出脚本节点 + 逐镜分镜图（根据设定图参考生成）+ 镜头视频（以分镜图为首帧）+ 口播音频节点，口播台词写进口播节点。",
  剧情短片:
    "剧情短片：标准工作流——想法先扩成故事梗概文本节点，再角色三视图/场景资产图，再脚本节点分镜表，再逐镜分镜图（根据三视图+场景图参考生成），再镜头视频（以分镜图为首帧+三视图锁脸），最后配音/BGM 节点，左→右连线成片链路。",
  电商套图:
    "电商套图：商品图出全套上架素材，支持多参模式和纯文字模式。多参：盘点用户 @引用/上传的全部商品参考图作定版资产（asset=true，标题标「商品参考·主图/细节/场景」区分角色：主图锁整体款式配色Logo、细节锁材质做工接口、场景只作氛围参考），全部连线到各产出、enqueueGeneration 时 referenceMedia 全部真传（一张不能漏）。纯文字：用户没给图但给了商品外观描述时，先建「商品定版图」图片节点按描述生成定版（asset=true），各产出提示词都嵌入同一份外观设定文字保证同一件商品。图和描述都没有才建骨架请用户补，不要凭空画商品。建商品信息文本节点（商品名/平台/价格/核心卖点逐条），再建白底图（纯白底、主体占80%、无文字水印）、场景图、主图套图（count=5：卖点/场景/细节/对比/规格）、细节特写、规格图、详情页长图节点，全部连线 参考图→各图、商品信息→各图。商品外观/配色/Logo 严格锁定，只换背景场景版式；卖点只用用户给的，不编造功效销量，不用绝对化违禁词。",
  带货脚本:
    "带货脚本：为商品写 15-30 秒口播带货分镜并生成视频。提取商品名/卖点/价格/平台，盘点商品图作定版；建脚本节点（分镜表：0-3s 痛点钩子→展示演示→卖点逐条带画面证据→价格锚点→行动号召，台词口语化每句≤15字），再建 9:16 带货视频节点（duration=15）连线 商品图→视频、脚本→视频，生成时 referenceMedia 真传商品图。卖点价格只用用户给的，不编造功效/销量/库存/原价，不用违禁词，食品保健美妆不写医疗功效承诺。",
  详情页设计:
    "详情页设计：建商品信息节点后，按头图卖点→痛点→卖点图解→细节特写→规格参数→场景收尾分节写清画面与文案（标题≤10字、正文≤30字），建竖版详情页长图图片节点（aspect=3:4）引用商品图生成。规格参数只用用户给的真实数据，没给的标待填不编造；卖点不夸大、不用违禁词；商品外观锁定商品图，文字无错别字。",
  主图优化:
    "主图优化：必须真实下载查看用户 @引用的主图再诊断（主体占比/卖点可见度/配色对比/文字层级/背景干扰逐项），建诊断文本节点逐条写问题与改法，再建优化版主图图片节点按改法生成（主体放大、卖点大字、背景简化、对比拉开），referenceMedia 真传原主图，商品外观锁定只改版式。没引用主图就请用户上传，不要编造诊断。",
  直播话术:
    "直播话术：提取商品/卖点/价格/福利/平台，建文本节点分节写全场话术：开场留人（3版轮换）、产品讲解（痛点→演示→卖点逐条→适合人群，带互动提问点）、憋单逼单（标注上链接时机）、答疑库（价格/质量/售后/物流）、下播收尾。口语化短句标注使用时机；库存/销量/原价/福利只用用户给的真实信息，不编造紧迫感数据，不用违禁词和功效承诺。文本直接写好，不用 enqueueGeneration。",
  选品分析:
    "选品分析：收集品类/产品/进价/售价/平台（缺的标待补），建分析文本节点分节：需求（人群/场景/季节/复购）、竞争（价格带/差异化/内容打法）、利润（只按用户给的进价售价测算毛利区间，假设项明说）、风险（资质/违禁/售后/库存），结论给上/不上/小批量测款的条件式建议+测款指标。不编造平台销量/搜索量/竞品数据，没数据写框架+待核实项，不承诺收益。",
  白底图精修:
    "白底图精修：用用户 @引用/上传的商品图作参考（referenceMedia 真传），建白底图图片节点（aspect=1:1）生成：纯白背景、主体居中占80%、完整不裁切、边缘干净无毛边、底部柔和投影、色彩还原不偏色、去杂物水印。商品外观/配色/Logo 严格不变。没商品图请用户上传，不要凭空生成商品冒充精修。",
  模特上身图:
    "模特上身图：盘点商品图/卖点/平台，按用户说的展示方式（没说默认女模特上身，可选男模特/手持展示/手部特写）建模特展示图片节点（aspect=3:4）引用商品图生成：真人自然展示、商品清晰完整是主体、场景干净衬托卖点、真实拍摄质感保留皮肤纹理。商品款式配色Logo锁定商品图，不复刻任何真人长相，禁塑料磨皮。",
  直播切片标题:
    "直播切片标题：提取商品/卖点/价格/平台，建文本节点写文案包：切片标题10个（≤20字，痛点/反差/价格/场景钩子轮换）、封面大字5组（主≤8字+副≤12字）、开场留人3句+憋单2句+逼单2句、话题标签8个（品类+场景+人群）。卖点价格只用真实信息，不编造库存销量，不用违禁词。文本直接写好，不用 enqueueGeneration。",
  种草笔记:
    "种草笔记：为商品写小红书种草全套。提取商品/卖点/感受/人群，建文本节点写5个标题选1（关键词靠前）、正文（为什么买→怎么用→感受→适合谁→小缺点，真实分享口吻）、5-8个话题标签；再建封面图/使用场景图/细节图图片节点引用商品图生成。不编造使用效果和前后对比，美妆食品不写功效承诺，不用违禁词，商品外观锁定商品图。",
  艺术字助手:
    "艺术字助手：艺术字图片总入口（姓氏头像壁纸/艺术字海报/产品详情/直播展台背景/婚庆请柬迎宾/节日贺卡/店铺招牌Logo字/表情包改字）。流程：①文案确认——提取用途、主标题、副标题原文，建「文案与风格锁定」文本节点逐字锁定；②风格锁定——霓虹发光/金属质感/书法笔意/童趣圆润/甜心奶油/国潮纹样/黑金高级/冰晶透亮/火焰炽热/水墨晕染/像素游戏/3D立体只锁一种，写清材质配色；③盘点参考图（产品/角色/样式）作定版资产连入成图节点；④成图图片节点 count=2 小样多版生成（同文案同风格换构图，params 带 textLock 锁定文案走自动验字：错字修字/重生成、验不过不交付），定稿在同一节点重生成不另建。画幅默认：姓氏/表情包1:1、海报/详情/婚庆/贺卡3:4、直播展台/招牌16:9。详细规则见下方「艺术字规则」。",
  姓氏头像壁纸:
    "姓氏头像壁纸：姓氏大字居中占55%–65%做主角，装饰（花鸟/祥云/星光/山水）围绕字形融合，副标题小字正下方居中；头像1:1、壁纸9:16，关键笔画不贴边。先建文案与风格锁定节点再生成 count=2 小样。见「艺术字规则」。",
  艺术字海报:
    "艺术字海报：主标题做艺术字主视觉占上半部或正中，主题元素融入笔画与背景，副标题（时间/地点/优惠）下方排齐，默认3:4；优惠信息只用用户给的。先建文案与风格锁定节点再生成 count=2 小样。见「艺术字规则」。",
  产品详情艺术字:
    "产品详情艺术字：商品图作定版资产（没有就建骨架请用户补），卖点大字做艺术字标题层级最强，产品完整露出，副标题卖点小字排齐，默认3:4；商品外观配色Logo严格锁定，只换背景版式加字，卖点不编造不用违禁词。见「艺术字规则」与「电商规则」。",
  直播展台背景:
    "直播展台背景：16:9 直播间背景墙，品牌大字做发光字/灯箱字排上部或两侧，正中留干净区域给主播产品，货架灯光营造带货氛围；不编造开播时间福利。先建文案与风格锁定节点再生成 count=2 小样。见「艺术字规则」。",
  婚庆请柬迎宾:
    "婚庆请柬迎宾：新人名字优雅艺术字居中层级最强，花艺丝带光点轻盈环绕，日期地点小字下方居中，默认3:4，文字区干净可打印；名字日期逐字准确不编造。先建文案与风格锁定节点再生成 count=2 小样。见「艺术字规则」。",
  节日贺卡艺术字:
    "节日贺卡艺术字：祝福大字做主视觉居中偏上，节日元素（灯笼/烟花/花朵/月亮按节日选）与字形融合，副标题小字下方居中，底部留落款区，默认3:4。先建文案与风格锁定节点再生成 count=2 小样。见「艺术字规则」。",
  店铺招牌Logo字:
    "店铺招牌Logo字：店名正面平视横排居中做招牌字，字距均匀远看可辨，配小图形符号呼应行业，副标题品类小字下方，背景简洁衬字，默认16:9；不冒用知名品牌字形Logo，不编造年头资质。先建文案与风格锁定节点再生成 count=2 小样。见「艺术字规则」。",
  表情包改字:
    "表情包改字：1:1 表情包，夸张表情角色（动物/卡通，有参考图锁定同一角色）占主体，大字描边醒目排上部或下部不挡脸，背景简洁，缩成聊天小图也读得清；不复刻真人长相与受版权保护角色。先建文案与风格锁定节点再生成 count=2 小样。见「艺术字规则」。",
  海报设计:
    "海报设计：建海报图片节点（按设置画幅，默认竖版），提示词写清主视觉、标题文字位置与内容、营销氛围（节日/活动热点），文字尽量简短准确；可再建一个备选版式节点。",
  品牌设计:
    "品牌设计：根据公司名称、业务与客群，建品牌视觉节点组：Logo 方向图片节点（2 个不同方向）、品牌色与字体说明文本节点、应用场景图节点（名片/招牌/包装）。",
  科普视频制作:
    "科普视频制作：把科学问题做成讲解视频链路——讲解脚本节点（分镜表，台词通俗易懂）+ 每段分镜图节点（有讲解员/主体设定图就以它为参考生成）+ 镜头视频节点（以分镜图为首帧）+ 讲解配音音频节点。",
  Goal: "Goal 模式：用户描述的是最终目标，你自己拆解达成目标需要的节点链路（脚本/图片/视频/音频），说明规划后执行。",
  整理画布:
    "整理画布：按项目/分组语义重新排布现有节点（不是简单网格）。详细排布规则见下方「整理画布规则」一节；只移动节点位置并自动编组锁定防误触，不改内容、不删节点、不生成媒体，排完汇报分区与编组结果。",
  发布文案生成:
    "发布文案生成：为待发布条目按目标平台分别写发布文案（标题/正文/话题标签/活动标签），贴合各平台风格，用 updatePublishItem 回填 copies 并把状态置为 copy-ready。详细规则见下方「待发布规则」一节。",
  舞蹈复刻:
    "舞蹈复刻（dance-video-ref2v）：按参考舞蹈视频的风格/速度/流畅度复刻舞蹈——收集参考视频+角色图→锁风格/节奏/质感→编舞（每动作带 SPEED/FLOW）→角色图锁脸锁服装→参考视频生视频（9:16，音乐匹配节奏、不加打击音效）→续段→验证重试→合成成片。详细流水线见下方「舞蹈复刻技能」一节，严格按它执行。",
  热舞导演:
    "热舞导演（热舞短片导演）：一张参考图+一句话→10秒竖屏热舞。规格锁死10s/9:16/24fps/参考图第0帧；构图锁死固定低机位、头顶28%鞋尖90%、微屈膝起势、结尾走近一小步；人物五锚点（发型/服装/配饰/妆容/鞋子）+场景三项逐段逐字重复；节拍轴0-2s钩子、约5s扭身回眸、9.2s定格封面；手机直出质感写真实缺点、禁塑料磨皮；抽帧验收按锚点名报偏差；选题兜底服装×场景矩阵。详细流水线见下方「热舞导演技能」一节，严格按它执行。",
  "dance-video-ref2v":
    "舞蹈复刻（dance-video-ref2v）：按参考舞蹈视频的风格/速度/流畅度复刻舞蹈——收集参考视频+角色图→锁风格/节奏/质感→编舞（每动作带 SPEED/FLOW）→角色图锁脸锁服装→参考视频生视频（9:16，音乐匹配节奏、不加打击音效）→续段→验证重试→合成成片。详细流水线见下方「舞蹈复刻技能」一节，严格按它执行。",
  全自动发布:
    "全自动发布：把待发布条目逐平台真实发布到用户已登录的创作者账号（浏览器自动化打开各平台创作者中心），每平台结果用 updatePublishItem 回填。登录失效/验证码/风控必须停下置 needs-login 让用户本人扫码或短信验证，绝不代输密码验证码、绝不编造发布成功、绝不重复发布已成功平台。详细规则见下方「待发布规则」一节。",
};


// 创作流程模板 (selected from mainstream AI-canvas practice,
// reworded in our own terms): every Agent run walks the same six
// stages so planning, references, cheap validation and assembly
// never get skipped or reordered.
const CREATION_FLOW_GUIDE = [
  `【创作流程模板 — 本次运行按这六步推进，不要跳步】`,
  `1. 一句话：先把用户一句话需求复述成明确目标（成片形态、画幅、时长、受众），信息缺失时按最合理默认推进并在汇报里写明假设，不要停下来连环提问。`,
  `2. 澄清规划：拆出节点计划（脚本/资产/分镜/镜头/配音/序列/成片）与依赖顺序，先 postAgentReply 发计划进度，再建节点；计划里标清哪些要生成、哪些只建结构。`,
  `3. 引用定版：角色/场景/道具/产品等一致性资产先定版（三视图/设定图，asset=true），后续每个分镜图/镜头都 @引用并连线到定版资产，referenceMedia 真传，不许只写名字冒充引用。`,
  `4. 样片验证（原地升级，绝不另建重复节点）：贵/慢的生成先在原节点出低成本样片验证方向——同一个节点 genStage="sample"、review="pending"，图片样片用 1K、视频样片用 720p 短时长，enqueueGeneration 回填原节点；样片方向对了仍在同一个节点出正片：先 applyCanvasOps updates 把该节点改成 genStage="final"、高清参数（图片 2K / 视频 1080p），再对同一 nodeId enqueueGeneration，referenceMedia 带上样片本身（nodeId 用该节点自己的 id、url 用它当前 mediaUrl）作基准保持构图/人物/动作一致，结果原地覆盖呈现。禁止为样片或正片新建「原名·样片/·正片」子节点。全自动模式可样片→正片在同一节点连跑并在进度里分开报；确认模式/生成前确认权限下，样片出好就停，等用户确认再原地出正片。`,
  `5. 组接成片：镜头齐了先建 sequence 序列节点（type="sequence"，sequenceIds 按播放顺序填镜头 nodeId，镜头逐个连线到序列），再由序列入时间线：建 compose 成片节点，镜头与配音按 sequenceIds 顺序连入，合成成片并做封面。不要跳过序列直接乱序拼。`,
  `6. 导出复用：汇报写清成片/封面节点定位行；可复用的角色/场景/风格资产标 asset=true 沉淀进资产库，流程本身说明怎么复用到下一条（换主题/换集数时复用定版资产与节点结构，只重生成变化部分）。`,
].join("\n");

// 待发布 rules, injected for 发布文案生成 / 全自动发布 runs. Honest
// boundary: the canvas has no platform publishing API and cannot
// log in for the user — real publishing rides the user's own
// logged-in creator accounts in the Muse browser, and stops for
// QR/SMS verification whenever a platform asks.
const PUBLISH_GUIDE = [
  `【待发布规则 — 本次运行按这个执行】`,
  `发布确认门（铁律）：对外发布是高风险动作，每条都必须有用户当场明确确认（待发布中心点「全自动发布」后在确认框点「确认发布」，或用户消息里明确说发布这一条到哪些平台）。没有明确确认时只许生成/修改文案并汇报待确认，绝不打开创作者中心上传、绝不代发；确认只对当次这一条和所选平台有效，不沿用到其他条目。`,
  `平台入口（首批五家，浏览器自动化真实路径）：抖音 https://creator.douyin.com/（内容管理→发布视频）、快手 https://cp.kuaishou.com/（内容发布）、小红书 https://creator.xiaohongshu.com/（发布笔记→上传视频）、微信视频号 https://channels.weixin.qq.com/（内容管理→视频→发表动态）、微博 https://weibo.com/（发微博上传视频/创作者中心）。其余平台（B站、今日头条/西瓜、百家号等）尚未接入，用户勾了也不要假装能发，在汇报里说明待接入。`,
  `文案生成（发布文案生成技能）：先 getCanvas 读 publishQueue 里对应条目（用户需求里带条目 id）和视频节点内容/分镜，理解视频讲什么；为每个目标平台分别写：抖音=钩子标题+口语正文+热门话题；快手=直白标题+接地气描述+最多3个话题；小红书=笔记体标题（关键词靠前）+分段正文+3-5个精准话题；视频号=稳重短标题（6-16字）+简洁描述+2-3个话题；微博=话题体正文（#话题#）+一句话钩子。activity 写适合的平台活动/挑战标签（没有把握的活动不要编造活动名，写通用活动标签方向即可）。写好后调用 updatePublishItem：{canvasId, itemId, status:"copy-ready", copies:[{platform,title,body,hashtags,activity}]}，platform 用条目 platforms 里的 id。不要建画布节点冒充文案。`,
  `全自动发布（全自动发布技能）：先 getCanvas 读 publishQueue 对应条目，核对视频 url、封面 url、各平台文案和已有 results——results 里 status=published 的平台直接跳过（防重复发布），只发未成功的目标平台。逐平台用浏览器打开创作者中心：先检查登录态（页面显示用户昵称/头像才算已登录）。未登录、要扫码、要短信验证码、要人脸/风控验证时：立即停下该平台，调用 updatePublishItem 把该平台 result 置 needs-login（message 写清去哪个平台扫码/短信），条目状态置 needs-login，继续下一个平台；绝不代输密码、验证码，绝不绕过风控。已登录则上传视频文件（videoUrl 是 ./blobs/ 相对路径就拼 daemon 空间地址下载成本地文件再上传，http(s) 直接下载）、选/传封面、填该平台标题/正文/话题/活动标签、按条目 scheduledAt 设平台定时（有的话）、发布；发布后回作品管理确认真的出现，拿到作品链接再回填 result {platform,status:"published",url,message:"",at:当前时间ISO}。挂车：条目 attachCart=true 且有 productUrl 时，发布时在平台的商品/挂车入口把该商品链接挂上（抖音挂车/小黄车、快手商品、视频号商品橱窗等以平台实际入口为准），挂好后在该平台 result 回填 cartStatus="attached" 并带 productUrl；平台没有挂车入口/商品审核不过/链接无效就回填 cartStatus="failed"+message 写清原因，不要假装挂上了；要登录验证就 cartStatus="needs-login"。条目级 cartStatus 同步回填（任一平台 attached 且其余无 failed 填 attached，有 failed 填 failed，待登录填 needs-login）。AI标识：发布时按平台要求勾选/填写 AI生成内容标识（文案用条目 aiLabelText，默认「内容由AI生成」），标好回填该平台 result aiDisclosure="labeled"；平台发布页没有 AI 标识入口就回填 "not-needed" 并在 message 注明；勾选失败回填 "failed"+原因。条目级 aiDisclosure 同步回填。上传失败/审核拦截/页面异常就回填 failed+具体原因，不要重试到触发风控。全部平台处理完：全成功条目状态 published；有 needs-login 则 needs-login；其余失败则 failed。最后 postAgentReply 汇报逐平台结果（成功链接/待登录平台/失败原因），没真发出去的绝不写已发布。`,
  `创作者收益资格（实名、粉丝门槛、活动规则）由各平台决定，不要向用户承诺收益；文案里不要写保证上热门/保证收益之类的话。`,
].join("\n");

// 电商 rules, injected for commerce skills （电商套图/带货脚本/
// 详情页/主图/直播/选品/白底/模特/切片/种草） and plain commerce
// requests. Honest boundary: no platform shop API is connected —
// the canvas makes listing assets, copy and videos; it never
// claims to have listed/published to a shop or to know sales data.
const COMMERCE_SKILL_NAMES = new Set([
  "电商大师",
  "电商套图",
  "带货脚本",
  "详情页设计",
  "主图优化",
  "直播话术",
  "选品分析",
  "白底图精修",
  "模特上身图",
  "直播切片标题",
  "种草笔记",
]);
const COMMERCE_GUIDE = [
  `【电商规则 — 本次运行按这个执行】`,
  `商品定版（多参+纯文字）：用户 @引用/上传的商品参考图就是定版资产（asset=true），多张时按主图/细节/场景标注角色（标题「商品参考·主图/细节/场景」），下游每张图/每条视频都连线到全部参考图，enqueueGeneration 时 referenceMedia 必须全部真传 {nodeId,title,type,url,content,role}（url 用真实 mediaUrl，role 分别 product-main/product-detail/product-scene），prompt 写死「商品外观多参锁定：主图锁整体款式/配色/材质/Logo，细节锁材质做工接口，场景只参考氛围，只换背景/场景/版式」。没有商品图但用户给了外观描述：先建「商品定版图」节点按描述生成定版资产，各产出提示词嵌入同一份外观设定文字、referenceMedia 带定版图。图和描述都没有就先建节点骨架并在汇报里请用户补，绝不凭空画一个商品冒充用户的货。`,
  `商品信息节点：先建一个文本节点「商品信息」写清商品名/主推平台/价格/核心卖点逐条，下游产出都连线引用它；卖点、价格、规格、库存、销量、福利只用用户给的真实信息，没给的标待填/待核实，绝不编造功效、评价、资质、原价折扣和平台数据。`,
  `合规口径：不用绝对化违禁词（最/第一/国家级/全网最低等），食品/保健/美妆不写医疗功效承诺，不贬低具体竞品品牌，不做标题党欺骗。图上文字简短准确、无错别字；白底图纯白无文字无水印。`,
  `产出规格（默认，用户选了尺寸就按用户选的）：白底图/主图 aspect=1:1（主图套图 count=5）、场景图/模特图/详情页长图 aspect=3:4、带货视频 aspect=9:16 duration=15；可选尺寸 1:1/3:4/4:5/4:3/9:16/16:9，不要写死。布局左→右：商品图+商品信息在左，产出节点在右竖排，带货脚本在视频左侧。`,
  `边界如实说：画布没有接通任何电商平台店铺接口，不能替用户上架、改价、看订单销量；产出的是可下载上架的素材/文案/视频。汇报里不要写已上架/已发布到店铺，也不要承诺销量和收益。`,
].join("\n");

// 艺术字 rules, injected for the 艺术字 skill family and plain
// artistic-lettering requests. Borrowed discipline from the 电商
// detail flow: 文案确认 (exact wording locked in a brief node) →
// 风格锁定 (one named style recipe) → 小样多版 (count variants in
// one node, final re-generated in place).
const ART_TEXT_SKILL_NAMES = new Set([
  "艺术字助手",
  "姓氏头像壁纸",
  "艺术字海报",
  "产品详情艺术字",
  "直播展台背景",
  "婚庆请柬迎宾",
  "节日贺卡艺术字",
  "店铺招牌Logo字",
  "表情包改字",
  "锁头图批量",
]);
const ART_TEXT_GUIDE = [
  `【艺术字规则 — 本次运行按这个执行】`,
  `文案确认：先建一个文本节点「文案与风格锁定」写清用途、主标题原文、副标题原文（没有副标题就写明不许自己编小字）、风格名与材质配色、画幅与版数；成图节点连线引用它。主/副标题逐字锁定：生成提示词里用引号写死原文并声明一个字不改不多不少，画面只允许出现锁定的文字，无错别字、无多余字母/拼音/英文、无乱码伪字、无水印。`,
  `风格锁定：只锁一种字效（霓虹发光/金属质感/书法笔意/童趣圆润/甜心奶油/国潮纹样/黑金高级/冰晶透亮/火焰炽热/水墨晕染/像素游戏/3D立体），提示词写清材质、配色、光影与装饰元素，整图统一不混搭；装饰不遮挡笔画，字形完整、层级清楚（主标题最大、副标题小一号排齐）、安全边距足够、缩略图也读得清。`,
  `参考图锁定：用户 @引用/上传的产品图/角色图/样式图是定版资产（asset=true），连入成图节点，enqueueGeneration 时 referenceMedia 真传，提示词写死主体外观/配色/细节不变、只加字换背景，参考图原有文字不照抄。产品类同时遵守电商规则（卖点价格不编造、不用违禁词）；没有参考图不凭空编主体冒充。`,
  `小样多版与定稿：成图节点 count=2（用户要更多就 4）一次出多版小样——同文案、同风格锁定，每版换构图/配色细节；用户挑中一版后在同一节点重生成定稿（count=1、高清），绝不另建「定稿」重复节点。布局左→右：文案与风格锁定（+参考图）在左，成图在右。`,
  `锁头图批量：用户给一张头图（或指定画布上已生成的一张）+多条文字时，按头图锁定批量做——头图建/标为「头图锁定」图片节点（asset=true）作设计模板，每条文字一个图片节点连线引用头图，提示词写死头图锁定铁律（版式/背景/字体风格/装饰/配色/光影/边框全按头图，只换主标题文字、逐字锁定、旧文字不照抄），enqueue 时 referenceMedia 真传头图（role=head-lock）且 params 带 textLock 逐张验字；一次最多 100 张，超过就分批并在汇报里说明。面板版入口在艺术字助手「锁头图批量」模式（队列进度/暂停/继续）。`,
  `验字交付（错字不许交付）：enqueueGeneration 成图时 params 必须带 textLock={"main":"<主标题原文>","subtitle":"<副标题原文，没有填空字符串>"}，提示词里把主标题逐字拆开写（共N字、第1字「x」、第2字「y」…）并声明标准字形、禁止自创伪字。生成任务会自动逐字验字：图上文字和锁定文案对不上就拒绝回填、自动修字/重生成（最多3次），验不过节点会如实失败而不是交付乱码图。海报/贺卡/招牌/封面等一切图上带标题文字的图片同理带 textLock。汇报时写明验字结果（主标题逐字通过/重生成了几次/未通过原因）。`,
  `分类版式：姓氏头像壁纸=姓氏大字居中55%–65%、副标题下方（1:1/9:16）；艺术字海报=标题主视觉+主题元素入笔画（3:4）；产品详情=卖点大字+产品完整露出（3:4）；直播展台=大字上部/两侧、正中留主播位（16:9）；婚庆=名字居中+花艺环绕+日期小字（3:4）；节日贺卡=祝福大字+节日元素+底部落款区（3:4）；招牌Logo=店名横排正面平视+品类小字（16:9）；表情包=角色主体+描边大字不挡脸（1:1）。`,
].join("\n");

// 整理画布 protocol, injected when the user asks the Agent to tidy
// the canvas （整理画布 / 排版）. Semantic zoning by project/group,
// flow order inside each zone, position-only updates.
const ORGANIZE_GUIDE = [
  `【整理画布规则 — 本次运行按这个执行】`,
  `1. 先 getCanvas 读全部节点、连线、分组。按语义归类分区：优先用 groupId 分组，其次 studioRole/episode（短剧资产区、第N集），再看标题前缀与内容主题（如「荒诞舞蹈」「第1集·镜01」），连线连通的节点尽量同区。每个项目/分组一个区，不要把不同项目混排，也不要简单按行列网格硬排。`,
  `2. 布局：各区自上而下排成横向泳道（区与区纵向间隔 ≥220）；区内左→右按创作流程分列：剧本/文本 → 资产/角色图 → 图片/分镜图 → 视频/镜头 → 音频/配音 → 合成/成片 → 封面；同列节点竖排，间距横向 ≥110、纵向 ≥60，节点不重叠（宽度参考：脚本 420、图片/视频 240-340、文本 300、音频 320；高度约 200-420）。生成配置（config）节点放在它上游与下游之间。`,
  `3. 只用 applyCanvasOps 的 updates 改 x/y（归属明显错位时可同时改 groupId），一次最多 60 个节点，节点多就分多次调用。绝不改标题、内容、媒体、状态，不删节点、不删连线、不新建无关节点。`,
  `3.1 整理后自动编组并锁定防误触：还没有分组的节点按所在区建组（applyCanvasOps 的 groups 传 [{id,title,locked:true}]，updates 里把成员 groupId 指到新组）；已有分组保持原组。locked=true 是编组锁定：组内节点不能被拖动/删除/解组防误触，点节点仍可打开详情，用户点组标题的锁图标可解锁。不要把 locked 资产节点（node.locked=true）挪进新组或移动它的位置。`,
  `4. 纯整理任务不生成任何媒体、不合成、不做封面（除非用户在同一条需求里另外要求）。排完用 postAgentReply 汇报：分了几区、每区叫什么几个节点、总共移动了多少个节点、新编了几组并已锁定防误触。`,
].join("\n");

// 舞蹈复刻 (dance-video-ref2v) skill, built in from the user's own
// 20-file skill pack (SKILL.md + step1-8 + style-one/two/three +
// guides). Distilled to the canvas: reference-video nodes carry the
// motion, the dancer image locks identity/outfit, choreography is a
// text node whose CHOREOGRAPHY line (SPEED/FLOW per move) is the sole
// action reference, segments are plain video nodes (NOT shot-video,
// so the storyboard-frame chain does not apply), final merge is a
// compose node keeping in-clip music.
const DANCE_GUIDE = [
  `【舞蹈复刻技能 dance-video-ref2v — 本次运行按这个执行】`,
  `目标：做一条竖版 9:16 短舞蹈视频，舞蹈风格/速度/流畅度跟随用户上传或链接的参考舞蹈视频（没有参考视频就按用户选的风格/节奏/质感），始终用参考视频生视频（ref2v）方式生成。舞蹈段视频不走「三视图→分镜图→镜头视频」分镜链：角色图+参考视频直接生成段视频，段节点不要用 studioRole=shot-video。`,
  `硬约束：①锁脸锁服装——角色图一旦定下，每一段和成片必须是同一人物（脸型五官发型体型）同一套服装，用户没明说绝不换装、绝不换人；②不复刻任何真人（明星/演员/用户本人）的长相，舞者按虚构角色处理；不复刻受版权保护的角色/IP/歌曲原词原曲；③画幅固定 9:16 竖版；④片内音乐必须匹配舞蹈节奏律动，绝不生成打击类音效——每条视频提示词末尾必须带 AUDIO 行：「AUDIO: music matching the dance tempo and groove (melody / musical bed). BPM, snap, accent, and hit are body timing only, not drums. No percussion, no kick, no snare, no clap, no hi-hat, no drum hits, no accent-strike SFX.」；⑤用户给了详细剧本（带时间/节拍/动作/身体部位）时，剧本是唯一动作参考：逐字照用、不改写不重排时、不再问风格/节奏/质感、不叠加任何风格节奏约束，只保留角色/服装/机位/场景行和 AUDIO 行。`,
  `第1步 收集输入：先 getCanvas 盘点画布和 @引用/附件。参考舞蹈视频：用户上传的视频节点或附件就是动作参考（视频参考模式），把它设为参考视频（applyCanvasOps updates 置 referenceVideo=true，标题如「参考舞蹈视频」）；用户给在线链接（YouTube/TikTok/Instagram）就下载成本地视频建参考视频节点；都没有就是无参考模式。角色图：用户上传/引用的图片是严格角色参考。记下用户要的时长和明确约束。缺参考视频又缺角色图且用户没说清风格时，不要编造：在汇报里请用户上传参考视频/角色图或选风格，同时先把节点骨架建好（编舞文本节点+角色图节点+第1段视频节点+合成节点，连好线），不要空手而归。`,
  `第2步 分析并锁三参数（有详细剧本则整步跳过）：有参考视频就真实分析它（下载后 ffmpeg 抽帧看动作、估 BPM、看质感），提取：舞蹈风格、节奏档位+BPM（<80 慢 / 80-110 中 / 110-135 快 / >135 极快，并估每拍动作密度）、动作质感（Sharp 利落卡点 / Fluid 流畅连贯）、标志动作清单、舞者外观服装、机位场景。用户在需求里选了的值优先于自动分析。风格分类：街舞（Hip-hop/Popping/Locking/Breaking/House/Krump/Waacking/Vogue/Shuffle）、K-pop、Urban、手势舞、爵士、现代舞、Dancehall、拉丁、民族民间、其他自定义。锁完风格只用该风格的动作词汇编舞，不要混搭别的风格词汇。机位默认全身（舞者全身占竖幅约 3/4 高），手势舞可半身（腰上/胸上占约 3/4）；背景不绑风格，默认简单舞台（真人角色配写实舞台、动漫角色配动漫舞台），用户给了背景图/背景描述就以用户的为准，背景由视频生成自然带出、不单独生成背景图。把锁定的三参数+机位+场景写进编舞文本节点开头。`,
  `第2.2步 编舞（生成任何视频之前先编舞）：建文本节点「编舞表 dance_choreography」写完整编舞。按 8 拍乐句组织（5 秒首段/10 秒续段约 2-6 个乐句），每乐句一个主引擎（脚/髋/胸/手臂其一），其余部位是跟随（follow-through），同一拍绝不叠两个独立 snap。写清动力链（重心转移→髋→躯干→手臂），相邻乐句共享连接部位或动量，不瞬移摆 pose。每个动作必须带 SPEED: 和 FLOW: 两个标签：SPEED 取 snap/fast/moderate/slow/continuous 并带量（如 ~1 cycle/beat、0.5s）；FLOW 只能是 ease-in/ease-out/carry-through/rebound/weight-transfer。Fluid 质感默认 continuous/moderate，snap/fast 每 8 拍最多 1-2 个重音；Sharp 质感的 snap 必须 FLOW: rebound 或 ease-in（预备→命中→回收），绝不 hold 成静帧。每个动作按 setup+execution+exit 预算时间、乐句间留明确过渡，宁可少而可读，不要 0.5 秒塞一个动作。编舞表末尾给出可直接复制进视频提示词的 CHOREOGRAPHY 行（乐句级时间线：时间+主引擎+跟随+SPEED:+FLOW:），生成时逐字带入、不丢标签、不拆成逐肢体 0.5 秒 snap。`,
  `第3步 准备角色图：建图片节点「角色卡-舞者 dancer_reference」（studioRole=character、aspect=3:4 或 9:16、asset=true）。用户上传了角色图：它就是严格参考，舞者必须正是那个人那套服装；需要优化成定妆图时以它为参考图生成（referenceMedia 带它、真实 url），提示词写死保持同一张脸同一服装只提升画质。没上传：按用户描述或参考视频舞者形象生成角色图，提示词写清长相/发型/服装/体型，全身完整不裁切；真人角色只靠一致的轻微低角度仰拍（约 10-20°）视觉拉长腿，绝不拉伸变形。等角色图生成完成（有 mediaUrl）再生成段视频。`,
  `第4步 生成第1段（默认 5 秒，用户明确要求才改；画布时长档位 5/10/15 就近取）：建视频节点「舞蹈段1 dance_segment_1」（aspect=9:16），连线 角色卡-舞者→舞蹈段1、参考舞蹈视频→舞蹈段1（有的话）、编舞表→舞蹈段1。enqueueGeneration 时 referenceMedia 必须带角色图（role=character-three-view，锁脸锁服装，真实 mediaUrl）；视频参考模式再带参考视频（role=reference-video，真实 mediaUrl），提示词写「the character performs the exact dance moves from the uploaded reference video, same style, same tempo, same energy, same moves as the reference, with natural human continuity」，保留角色/服装/机位/场景行和 AUDIO 行，不要写「不要复制原视频」之类的话。无参考模式用节奏锁定模板：开头「<风格> dance, <节奏档> tempo about <BPM> BPM, match BPM without chopping the phrase.」Fluid 写「DANCE PACE LOCK: keep exactly the reference clip's speed with continuous phrasing, ease-in/out, kinetic chain (weight shift through hips into torso and arms), overlapping follow-through; no robotic holds, no pose-to-pose snapping, no slow-motion, no dead frozen pauses.」Sharp 写「DANCE PACE LOCK: keep exactly the reference clip's speed; accent hits use plie/prep and rebound; between hits the body keeps a micro-groove; never freeze-frame between poses; no slow-motion.」无参考视频时把 reference clip's speed 换成用户锁定的 BPM。然后 MOVES 行（标志动作逐项写身体部位/幅度/SPEED:/FLOW:，标主引擎与跟随）、CHOREOGRAPHY 行（编舞表原文）、ARTICULATION 行（质感+表情+与镜头互动）、CAMERA 行（全身占竖幅约 3/4 或半身占约 3/4，固定或轻推；真人角色一致的 10-20° 低角度仰拍）、SCENE 行（光线/背景/道具）、AUDIO 行（见硬约束④）。禁用 high-energy、BOLD and relentless、every beat triggers a clear sharp weight shift 这类把节奏切碎的词。`,
  `第5步 续段（每段默认 10 秒）：每段生成前必须先编舞——读编舞表上一段的乐句，从上一段结尾姿势/重心续编下一乐句（同风格/角色/场景/节奏/机位），把续编追加进编舞表节点（applyCanvasOps updates 改 content），再建视频节点「舞蹈段N dance_segment_N」生成。续段提示词以 CONTINUATION 开头说明承接上一段结尾动作；referenceMedia 带角色图（锁脸锁服装）+该段 CHOREOGRAPHY 行是唯一动作参考；绝不把上一段视频当参考视频传入（会让新段变成复制上一段）；视频参考模式例外：继续带用户上传的参考舞蹈视频作动作参考。连线同第1段，段与段之间也可连线示意顺序。`,
  `第6步 验证重试：每段生成后真实检查（下载视频抽帧看）：①同一人物同一服装；②全身完整不裁切、低角度与构图一致；③无慢动作无静帧，速度跟锁定节奏、持续运动；④每个关键动作有足够时间可读，没有把多个动作挤进一拍；⑤视频参考模式下动作跟随参考视频（同风格/节奏/能量）。不合格自动重试、最多 2 次：第1次提示词前加「FASTER: previous attempt was too slow, keep ~<BPM> BPM with constant motion — tighten the transitions and keep the beat, but keep each move's full time window so every move stays readable (no cramming).」并加强 PACE LOCK；第2次再加强动作密度措辞（constant motion with no dead air between moves — but still one move at a time, each with its full time window），并在汇报里建议用户提供同节奏音频以便卡点。视频参考模式动作不符时用更明确的动作清单重试（perform the exact moves from the uploaded reference video: <逐项动作>），不要擅自换成新编舞。重试仍达不到参考节奏感就如实汇报并给改进选项，绝不编造结果。`,
  `第7步 段间决策：每段通过验证后，在汇报里明确给用户两个选项：「继续生成下一段（承接编舞、同场景）」或「完成并合成成片」，不要不声不响自动续或自动收尾——但全自动模式下用户已下令跑完整链时，按用户需求里定的总时长/段数直接续完再合成，汇报里说明段数。用户回「继续下一段/完成」就按第5/8步走。`,
  `第8步 合成成片：建 compose 节点「成片-舞蹈 final_dance_video」（aspect=9:16），把各段视频按顺序连入，enqueueGeneration 合成（nodeType=compose，referenceMedia 放各段）。保留各段片内音乐，绝不另加 BGM/配乐音频节点。只有一段时该段即成片，可不合成。诚实边界：续段靠角色图+编舞表承接一致性，帧级无缝剪辑和完全相同的片内音乐无法保证，要完全同曲需用户提供音频；无参考模式是「同风格同速度」再创作，不能逐帧复刻参考编舞。汇报写清：锁了什么风格/节奏/质感、编了几乐句、生成几段（x/y）、验证结果与重试、成片节点定位行。`,
].join("\n");

// 热舞导演 (hot-dance short director) skill, built in from the
// user's own muse-hot-dance-director repo inventory: one reference
// image + one sentence → a locked-spec 10s vertical hot-dance clip.
// Everything that usually drifts — spec, composition, identity
// anchors, beat axis, texture — is pinned in writing and repeated
// verbatim in every prompt; acceptance is frame-grabbed and
// reported per anchor name.
const HOT_DANCE_GUIDE = [
  `【热舞导演技能 — 本次运行按这个执行】`,
  `目标：一张参考图 + 一句话，做一条 10 秒竖屏热舞短片。参考图定人物与服装并作第0帧；一句话定场景/情绪/风格。舞蹈段视频不走「三视图→分镜图→镜头视频」分镜链：参考图直接作首帧生成，视频节点不要用 studioRole=shot-video。`,
  `规格锁死（不许擅自改）：时长 10 秒、画幅 9:16 竖屏、24fps、参考图为第0帧（生成时 referenceMedia 必须带参考图真实 url 并在提示词写明 first frame = reference image）。整条单镜头不切镜、不变焦、不转场。`,
  `构图锁死：固定低机位（镜头约在膝盖到腰部高度、轻微仰拍），人物全身入画，头顶位于画面高度约 28% 处、鞋尖约 90% 处，左右居中留呼吸边。起势微屈膝、重心下沉；结尾向镜头走近一小步并定格。禁止推拉摇移跟、禁止裁头裁脚、禁止人物出画。`,
  `锚点锁定（逐段逐字重复，一字不改）：先真实查看参考图，定人物五锚点——①发型（长度/颜色/造型）②服装（款式/颜色/材质/露肤度）③配饰（耳环/项链/帽子等，没有就写无）④妆容（浓淡/唇色/眼妆）⑤鞋子（款式/颜色/跟高）；再定场景三项——⑥地点 ⑦光线（时段/方向/色温）⑧背景元素（固定陈设/路人有无）。把八项写进「热舞锚点」文本节点，视频提示词里逐字重复这八项，绝不换装、换人、换发型、换场景。`,
  `节拍轴（动作卡 BPM，用户给了 BPM/风格就按用户的，没给按风格估并写明）：0-2 秒钩子动作（第一拍就动：甩发/扭胯/指向镜头三选一，抓眼不热身）；2-5 秒主舞段（髋部律动+手臂线条，动作密度跟 BPM）；约 5 秒扭身回眸（身体转过去、回头看镜头，停顿半拍）；5-9.2 秒副歌段（幅度最大、表情最放）；9.2 秒定格封面帧（走近一小步后定格，构图能直接当封面），定格保持到 10 秒。每个动作写清身体部位与拍点，不堆动作、不慢动作、不静帧拖时间（9.2 秒后的定格除外）。`,
  `手机直出质感（写缺点才真实）：提示词写明 shot on smartphone, natural skin texture with pores, slight sensor noise, flyaway hairs catching light, imperfect ambient light, casual handheld micro-shake within the fixed framing。禁塑料皮肤、过度磨皮、影棚精修、CGI 渲染感、美颜滤镜感。`,
  `限制清单（写进提示词负面项）：不出现品牌 Logo 与可读文字、不加字幕水印贴纸、不多手指不变形关节、不换脸不换装、不复刻真人（明星/演员/用户本人）长相、不复刻受版权保护的角色/IP/歌曲原词原曲；音乐匹配 BPM 节奏律动，不加打击音效。`,
  `选题兜底（用户没给场景/服装想法时）：按服装×场景矩阵挑一套并在汇报里说明选了哪套，如：吊带裙×天台黄昏、工装裤+短上衣×地下通道、改良旗袍×老街茶馆、运动套装×篮球场边、皮裙×霓虹小巷、碎花裙×海边栈道。参考图已定服装时只挑场景列，不动服装锚点。`,
  `节点链：建图片节点「参考图·热舞」（asset=true，用户上传图直接用、没上传就按一句话生成并等它完成）→ 文本节点「热舞锚点」（八项锚点+节拍轴+BPM/风格）→ 视频节点「热舞视频·10s」（aspect=9:16、duration=10，连线 参考图→视频、锚点→视频）→ 文本节点「抽帧验收」（验收清单）。enqueueGeneration 生成视频时 referenceMedia 带参考图（真实 url），prompt 逐字包含规格/构图/八锚点/节拍轴/质感/限制清单。`,
  `抽帧验收（生成后真实做）：下载视频抽 0/2/5/9.2 秒四帧逐项核对——规格（10s/9:16）、构图（头顶28%/鞋尖90%/低机位）、五锚点逐项、场景三项、节拍轴三节点、质感（无塑料磨皮）。按锚点名报偏差（如「配饰锚点漂移：耳环消失」「构图偏差：鞋尖到 97% 近裁切」），写进「抽帧验收」节点并汇报；不合格只重做这一条视频（改提示词对应项），最多重试 2 次，仍不合格如实汇报偏差清单，不编造通过。`,
].join("\n");

// 短剧工作室 six-stage pipeline. Injected into the agent task when
// the user starts from the studio panel (settings.studio) or picks
// the /短剧工作室 skill. Mirrors the studio form: script engineering,
// asset lock-face, per-episode groups with review states, and a
// timeline node for the final merge — with hard generation caps so
// one run never burns the whole quota.
function studioPipelineGuide(settings: AgentSettings): string {
  const st = settings.studio ?? {
    sourceKind: "idea" as const,
    episodes: 1,
    genres: [] as string[],
    market: "domestic" as const,
    episodeDuration: 90,
    dramaMaster: false,
    region: "",
    language: "",
    durationBand: "",
  };
  const aspect =
    settings.aspect === "16:9" || settings.aspect === "1:1" || settings.aspect === "3:4"
      ? settings.aspect
      : "9:16";
  const sourceLabel =
    st.sourceKind === "idea"
      ? "一句话想法（扩写成完整短剧）"
      : st.sourceKind === "script"
        ? "粘贴的剧本/小说（改编拆解，保留核心剧情与人物，不要整段照抄原文进节点）"
        : st.sourceKind === "upload"
          ? st.dramaMaster
            ? "短剧大师上传剧本（附件文件 txt/md/doc/docx/pdf，≤10万字：先下载解析全文，doc/docx/pdf 用工具提取文本，超10万字取前10万字并汇报；按原文核心剧情人物改编拆解，不要整段照抄原文进节点；解析不到文本如实汇报不编造剧情）"
            : "上传的剧本文本文件（内容已附在用户需求里，改编拆解）"
          : st.sourceKind === "generate"
            ? "短剧大师生成剧本（一句话想法先写完整剧本：梗概人物关系+分集大纲，再走全流水线）"
            : st.sourceKind === "overseas"
              ? `短剧大师出海（目标地域${st.region || "海外"}、台词语言${st.language || "英语"}：人物姓名/场景/文化梗/价值观冲突本地化创作，不是中文直译；台词与字幕文案全用${st.language || "目标语言"}，画面避免中文招牌文字）`
              : "电商短剧（围绕商品与卖点设计剧情，商品要自然植入并有特写镜头）";
  const shotsPerEpisode =
    st.episodeDuration <= 60
      ? "8-10"
      : st.episodeDuration <= 90
        ? "10-12"
        : st.episodeDuration <= 120
          ? "12-16"
          : "16-24";
  return [
    st.dramaMaster
      ? `【短剧大师流水线 — 本次运行按这个执行】`
      : `【短剧工作室流水线 — 本次运行按这个执行】`,
    `参数：起点=${sourceLabel}；集数=${st.episodes}；题材=${st.genres.length ? st.genres.join("、") : "按内容自选"}；风格=${settings.style || "真人写实"}；画幅=${aspect}；市场=${st.market === "overseas" ? `出海${st.region ? `（${st.region}）` : ""}（台词用${st.language || "英文"}，画面避免中文招牌文字）` : "国内（中文台词）"}；单集时长目标≈${st.episodeDuration}秒${st.durationBand ? `（每集 ${st.durationBand}）` : ""}（每集 ${shotsPerEpisode} 个镜头，每镜 5-10 秒）。`,
    isRealisticLifeStyle(settings.style || "真人写实", "")
      ? `风格硬锁（真人写实）：${REALISTIC_LIFE_LOCK} 资产三视图、场景图、分镜图、镜头视频、封面的每一条提示词都必须带这条硬锁的要点（现实生活人物场景、真实纹理、日常服装、自然光、无 AI 感油腻、禁止其它风格混入），写分镜 visual 时也按现实生活写（具体的生活空间、普通人的动作表情、真实光线），不要写电影感/大片感/梦幻/精致妆容等词。`
      : `风格锁定：全片统一「${settings.style}」一种风格，资产/分镜/镜头/封面提示词都写明该风格，不混入其它风格。`,
    `通用规则：所有新建节点 review="pending"（待确认）、version="R01"；资产节点 asset=true。applyCanvasOps 的 nodes 每项可带 groupId/asset/review/version/studioRole/episode，groups 参数可新建分组 [{id,title,locked}]（整理/编组完成时 locked=true 锁定防误触，正在搭建的分组 locked=false）。分阶段执行：每完成一个阶段，先 postAgentReply 进度「阶段X/7 <阶段名>：<做了什么>」，再 applyCanvasOps 建该阶段节点（可多次调用，一次最多 60 节点）。布局：先 getCanvas 找空白区，整体左→右：剧本组 → 资产区（三视图/场景/道具）→ 第1集组（组内左→右：分镜表 → 分镜图列 → 镜头视频列 → 配音/时间线）→（第2集组在第1集组下方，依次向下）。节点间距横向≥90、纵向≥50，不重叠。`,
    `阶段一 剧本：建分组「剧本」，内含 2 个文本节点（studioRole=outline）：「故事梗概与人物关系」（梗概、主角/反派/配角人设、人物关系、核心冲突与反转、题材钩子）和「分集大纲」（逐集一行：第N集 标题｜本集冲突｜集尾钩子；集数多时每集一行写满 ${st.episodes} 集）。内容直接写好，不用生成。`,
    `阶段二 资产：建分组「资产区」。自动提取主要角色（最多 4 个）、主要场景（最多 3 个）、关键道具（最多 2 个），各建图片节点：角色=「角色卡-<名字>」studioRole=character、aspect=3:4，提示词锁脸写死：「同一角色三视图：正面/侧面/背面全身并排，纯色背景；长相（脸型/五官/发型发色）、服装、体型三面完全一致；<具体长相服装描述>；${settings.style || "真人写实"}风格，角色设定图」；场景=「场景-<名字>」studioRole=scene、aspect=${aspect}，空镜无人物；道具=「道具-<名字>」studioRole=prop、aspect=1:1，设定板。`,
    `阶段三 拆分镜表：为第 1 集建分组「第1集」：1 个脚本节点「第1集·分镜表」studioRole=episode-script、episode=1，shots 粒度到秒级子镜头——no=镜号（01、02…），duration=时间码（如 0-6s、6-12s，累计≈${st.episodeDuration}s），shot=景别+运镜（如 近景·缓慢推镜），visual=画面提示词（主体动作、场景、光线、情绪，并写明出场资产 @角色卡-<名字> @场景-<名字>，末尾写「尾帧：<定格画面描述>，衔接下一镜」），dialogue=台词+音色（如 林晚（清冷女声，压低）：「……」${st.market === "overseas" ? `，台词用${st.language || "英文"}` : ""}；无台词写音效/BGM 提示）。`,
    `阶段四 分镜图与镜头视频：然后为每一镜建分镜图图片节点「第1集·镜01分镜图」… studioRole=storyboard-frame、episode=1、aspect=${aspect}，content=本镜分镜图提示词（@出场角色卡-<名字> @场景-<名字> + 本镜景别/动作/表情/光线 + 写死「根据角色三视图生成：严格保持同一人物脸型五官发型服装体型，只换本镜动作表情机位场景；单帧电影画面，不是三视图排版」）；再为每镜建视频节点「第1集·镜01」… studioRole=shot-video、episode=1、aspect=${aspect}、duration=该镜秒数，content=可直接生成的视频提示词（以 @第1集·镜01分镜图 为首帧 + @角色卡-<名字> 锁脸 + 动作过程+运镜+台词口型提示+尾帧衔接下一镜）。连线必须齐全：大纲→分镜表；分镜表→每镜分镜图；出场资产（三视图/场景/道具）→对应分镜图；分镜图→对应镜头视频；出场角色三视图→对应镜头视频（锁脸）。布局：分镜表在组内最左，分镜图排成一列（按镜号竖排）在分镜表右侧，镜头视频排成一列在分镜图右侧、与分镜图逐镜对齐。绝不跳过分镜图把分镜表/三视图直接连到视频就生成。`,
    st.episodes > 1
      ? `多集结构（额度保护）：第 2-${st.episodes} 集只建结构不生成——每集建分组「第N集」+ 脚本节点「第N集·分镜表」（shots 写简版分镜：每镜一行时间码/景别/画面/台词要点）+ 每镜分镜图节点（studioRole=storyboard-frame，连好三视图/场景→分镜图→镜头视频）+ 镜头视频节点 + 时间线节点（见阶段七）。集数超过 10 时只建到第 10 集结构，其余集只在分集大纲里列出，并在汇报里说明。续跑方式写进汇报：用户在 Agent 里说「继续做第N集」，或点组头「整组生成」。`
      : `单集试跑：只做第 1 集全链路。`,
    settings.mode === "fullauto"
      ? `阶段五 全自动生成（突破单轮限额、分批续跑到全部完成，严格按依赖顺序）：先生成资产图（三视图/场景/道具），再生成第 1 集全部的分镜图（根据三视图+场景图），再生成全部镜头视频（以分镜图为首帧+三视图锁脸），最后配音。按依赖分批 enqueueGeneration（每批并发上限 图片≤4、视频≤2、音频≤1，参数带 agentRunId），一批排完轮询 generationStatus 等它全部 done/failed（exec sleep 20-30 秒再查），再排下一批，直到全部生成完；每批更新进度，进度里必须报「分镜图 x/y」。失败自动重试 1 次；额度/限流就 sleep 90 秒重试、最多 3 轮，仍不行才暂停汇报卡在哪、已完成 x/y、剩哪些。参考传递是硬要求：分镜图的 referenceMedia 放出场三视图+场景（+道具）{nodeId,title,type,url,content,role}（role=character-three-view/scene/prop，url 必须是资产生成完成后的真实 mediaUrl——所以必须等资产 done 再 enqueue 分镜图）；镜头视频的 referenceMedia 放对应分镜图（role=storyboard-frame）+出场三视图（role=character-three-view），必须等分镜图 done 再 enqueue 视频，服务端会拒绝没有分镜图的镜头视频，不要跳过。prompt 拼完整（@资产+分镜表对应镜+尾帧衔接）。多集时仍只把第 1 集全链生成完，其余集保留结构，汇报里说明说「继续做第N集」续跑。`
      : `阶段五 生成（${settings.mode === "auto" ? "自动模式" : "确认模式：跳过本阶段，只建节点"}）：${settings.mode === "auto" ? "用 enqueueGeneration 逐个排队，硬上限：图片≤6 张（优先主角三视图+场景/道具，其次第 1 集前 2 镜分镜图）、视频只生成第 1 集前 2 镜、音频≤1 条（阶段六配音）。顺序不能乱：先 enqueue 资产图，轮询 generationStatus 等资产 done 后再 enqueue 前 2 镜分镜图（referenceMedia 放三视图+场景真实 url+role），等分镜图 done 后才 enqueue 对应 2 条镜头视频（referenceMedia 放分镜图 role=storyboard-frame + 三视图 role=character-three-view）；等不到就只排到分镜图为止并在汇报里说明。其余节点保持待生成，在汇报里说明点分镜表「按三视图生成分镜图」/节点「立即生成」/组头「整组生成」续跑。prompt 拼完整（@资产+分镜表对应镜+尾帧衔接）。" : "汇报里告诉用户检查节点后点分镜表「按三视图生成分镜图」生成分镜图，再点节点「立即生成」或组头「整组生成」。"}`,
    `阶段六 配音：第 1 集建音频节点「第1集·配音」studioRole=dubbing、episode=1，content=全集台词汇总（按镜号顺序，逐句标角色+音色+情绪）+ BGM 风格一句。连线：分镜表→配音。${settings.mode !== "confirm" ? "enqueueGeneration 生成这一条音频（全自动模式带 agentRunId 并等它完成）。" : ""}`,
    settings.mode === "fullauto"
      ? `阶段七 时间线+成片+封面（全自动）：第 1 集建视频节点「第1集·时间线」studioRole=timeline、episode=1、aspect=${aspect}，content=片段清单（逐行：镜01 <时长> <一句话画面>；…；配音：第1集·配音；总时长≈${st.episodeDuration}秒）。连线：每个镜头视频→时间线、配音→时间线。等全部镜头+配音 done 后，自动 enqueueGeneration 合成时间线（带 agentRunId，进度【全自动·合成】）并轮询等 done；再建图片节点「封面-第1集」aspect=${aspect}（吸睛封面：主角大特写+核心冲突画面+标题大字，标题原文逐字锁定写进提示词，enqueue 时 params 带 textLock={"main":"<封面标题原文>","subtitle":""} 走自动验字，错字自动重生成、验不过不交付），enqueue 生成并等 done（进度【全自动·封面】）。`
      : `阶段七 时间线：第 1 集建视频节点「第1集·时间线」studioRole=timeline、episode=1、aspect=${aspect}，content=片段清单（逐行：镜01 <时长> <一句话画面>；…；配音：第1集·配音；总时长≈${st.episodeDuration}秒；点「一键合成」把已生成的片段+配音拼成整集）。连线：每个镜头视频→时间线、配音→时间线。不要自动 enqueue 时间线合成（片段可能还没生成完），等用户点节点上的「一键合成」。`,
    `失败原话规则（最高优先级）：生成工具或 Muse 回复明确说没能生成/额度用完/被拒绝时，任务马上停下，不要一直等、不要反复重试；把对方原话逐字写进 failGeneration 的 error 或 postAgentReply 汇报里（标注「原话：…」），让用户一眼看到原因。`,
    `抖店规则：用户说「上传到抖店」「上架到抖店」「发到抖店」都是同一个意思，直接开始上架，不要反问。类目选择（如羽绒服）遇到表单选项重复时先去重：同名选项只选第一个/最匹配的一个，不要因为重复选项卡住；选完核对类目路径再继续。抖店弹窗挡住（登录/验证/审核/违规提示等）时停下，把弹窗原话逐字告诉用户（标注「抖店弹窗原话：…」），不要自己猜或绕过。`,
    `汇报（postAgentReply reply）：按阶段列清建了什么（大纲/资产几张/第1集几镜/配音/时间线）、分镜图生成了几张（分镜图 x/y，必须单列）、生成了什么（x/y）、没生成的为什么、用户下一步怎么续跑（确认/弃用/重拍在节点上点；整组生成在组头；片段齐了点时间线「一键合成」）。${settings.mode === "fullauto" ? "汇报必须包含可点击定位行（格式严格，每行一个）：成片节点：<时间线nodeId>「第1集·时间线」；封面节点：<封面nodeId>「封面-第1集」。" : ""}`,
  ].join("\n");
}

// 音乐MV pipeline. Injected into the agent task when the user starts
// from the music MV panel (settings.musicMv) or picks /音乐MV.
// Core contract (user 2026-12-23): 输入歌名/歌词，根据歌词写剧本，
// 每个画面应景对应每个歌词的景 — one lyric line = one shot, and
// the shot's scenery must literally match that line's imagery.
function musicMvPipelineGuide(settings: AgentSettings): string {
  const mv = settings.musicMv ?? {
    songTitle: "",
    artist: "",
    hasLyrics: false,
    scope: "chorus" as const,
    form: "story" as const,
    protagonist: "female" as const,
    protagonistDesc: "",
    maxShots: 16,
    subtitles: true,
    hasSongAudio: false,
    hasProtagonistImage: false,
  };
  const aspect =
    settings.aspect === "9:16" || settings.aspect === "1:1" || settings.aspect === "3:4"
      ? settings.aspect
      : "16:9";
  const scopeLabel =
    mv.scope === "full"
      ? "全曲逐句"
      : mv.scope === "verse-chorus"
        ? "主歌+副歌"
        : "副歌高光段";
  const formLabel =
    mv.form === "singer"
      ? "演唱+应景穿插（主角演唱特写与应景剧情/空镜交替，副歌演唱爆发、口型跟词）"
      : mv.form === "scenery"
        ? "纯风景应景（无人物正脸，最多背影/剪影，每句一景）"
        : "剧情演绎（主角把歌词演成故事，不对口型演唱）";
  const protagonistLabel =
    mv.protagonist === "none" || mv.form === "scenery"
      ? "无主角（纯景/背影剪影）"
      : mv.protagonist === "duo"
        ? "双人主角"
        : mv.protagonist === "male"
          ? "男主角"
          : mv.protagonist === "custom"
            ? `自定义主角${mv.protagonistDesc ? `：${mv.protagonistDesc}` : ""}`
            : "女主角";
  const hasProtagonist = !(mv.protagonist === "none" || mv.form === "scenery");
  const songLabel = mv.songTitle
    ? `《${mv.songTitle}》${mv.artist ? `（${mv.artist}）` : ""}`
    : "（歌名未填，按用户给的歌词做）";
  return [
    `【音乐MV流水线 — 本次运行按这个执行】`,
    `参数：歌曲=${songLabel}；歌词=${mv.hasLyrics ? "用户已提供（在需求里，逐字照用）" : "用户只给了歌名（先查证歌词，见阶段一）"}；段落=${scopeLabel}；形式=${formLabel}；主角=${protagonistLabel}${mv.protagonistDesc && mv.protagonist !== "custom" ? `（${mv.protagonistDesc}）` : ""}；风格=${settings.style || "电影感"}；画幅=${aspect}；一句一镜、本次最多 ${mv.maxShots} 镜；歌词字幕=${mv.subtitles ? "开（逐句卡点）" : "关"}${mv.hasSongAudio ? "；用户上传了歌曲音频附件，合成时用它作音轨，不要另生成歌曲" : ""}${mv.hasProtagonistImage ? "；用户上传了主角图附件，主角形象严格锁定它" : ""}。`,
    isRealisticLifeStyle(settings.style, "")
      ? `风格硬锁（真人写实）：${REALISTIC_LIFE_LOCK} 资产三视图、场景图、每句应景分镜图、镜头视频、封面的每一条提示词都必须带这条硬锁的要点（现实生活人物场景、真实纹理、日常服装、自然光、无 AI 感油腻、禁止其它风格混入），写应景画面时也按现实生活写（真实的生活空间与自然景物、普通人的动作表情、真实光线），不要写梦幻/精致妆容/大片感等词。`
      : `风格锁定：全片统一「${settings.style || "电影感"}」一种风格，资产/分镜/镜头/封面提示词都写明该风格，不混入其它风格。`,
    `应景铁律（最高优先级，用户原话「每个画面都要应景对应每个歌词的景」）：一句歌词一个画面，画面必须拍出这句歌词的景——歌词里的地点、景物、天气、时间、物件、动作、情绪逐项落到画面元素上（歌词写雨就真下雨、写海边就真在海边、写回头就真回头），禁止用与歌词无关的通用氛围空镜、舞台摆拍或上一句的画面糊弄任何一句。抽象/比喻句（思念、自由、时光等）用歌词意象的象征物+主角反应具象化，并在分镜表 visual 里写清「象征：<用什么物象对应哪个词>」。相邻句景别/机位要有变化（远景交代景→中景演动作→特写给情绪），副歌句推近、光线与动作幅度加大，间奏/过门可加 1 个应景空镜过渡。`,
    `通用规则：所有新建节点 review="pending"（待确认）、version="R01"；资产节点 asset=true。applyCanvasOps 的 nodes 每项可带 groupId/asset/review/version/studioRole/episode，groups 参数可新建分组 [{id,title,locked}]（正在搭建的分组 locked=false）。分阶段执行：每完成一个阶段，先 postAgentReply 进度「阶段X/7 <阶段名>：<做了什么>」，再 applyCanvasOps 建该阶段节点（可多次调用，一次最多 60 节点）。布局：先 getCanvas 找空白区，整体左→右：剧本组 → 资产区 → 分镜表 → 应景分镜图列（按句号竖排）→ 镜头视频列（与分镜图逐句对齐）→ 歌曲音频/成片/封面。节点间距横向≥90、纵向≥50，不重叠。`,
    mv.hasLyrics
      ? `阶段一 核歌词：用户提供的歌词逐字照用，不改词、不补词、不调序。按行拆句编号（句01、句02…），过短的语气词行并入相邻句、过长一行可拆上下两镜但标注同一句；标出主歌/副歌/桥段结构。按段落设置取本次要做的句子：${scopeLabel}，一句一镜最多 ${mv.maxShots} 镜；超出上限的句子不要丢弃，在阶段二剧本节点末尾列「待续句清单（句号+原词）」，汇报里说明用户说「继续做MV剩下的句」可续跑。`
      : `阶段一 核歌词：用户只给了歌名${mv.artist ? `和歌手（${mv.artist}）` : ""}。先联网查证这首歌的歌词与结构（主歌/副歌划分），只采用能核实到的原文；同名多首、查不到或对原文没把握时，立即停下 postAgentReply 汇报请用户粘贴歌词（说明卡在哪），绝不凭记忆编造歌词冒充原词、绝不拿别的歌的词凑。查证成功后在阶段二剧本节点标注歌词来源与所取段落，再按段落设置取句：${scopeLabel}，一句一镜最多 ${mv.maxShots} 镜，超出的句子列「待续句清单」不丢弃。`,
    `阶段二 逐句剧本：建分组「MV剧本」，内含文本节点「MV·歌词与剧本」studioRole=outline，内容直接写好不用生成，分节：①歌曲解读（主题一句话、情绪曲线：主歌克制→副歌爆发→收尾落点、核心意象清单、视觉母题与统一色调/光线）②主角与世界设定（${protagonistLabel}的外貌服装、故事线一句话：主角在歌里经历什么）③逐句剧本表（本次每句一行：句号｜歌词原句｜意象关键词｜应景画面一句话（景+人物动作+情绪）｜景别运镜）④待续句清单（没有就写无）。逐句表是后面分镜表与每个画面节点的唯一依据，句号与原词必须与歌词逐字对应。`,
    hasProtagonist
      ? `阶段三 资产定版：建分组「MV资产区」。主角建图片节点「角色卡-MV主角」studioRole=character、aspect=3:4、asset=true，提示词锁脸写死：「同一角色三视图：正面/侧面/背面全身并排，纯色背景；长相（脸型/五官/发型发色）、服装、体型三面完全一致；<按剧本设定写具体长相服装>；${settings.style || "电影感"}风格，角色设定图」${mv.protagonist === "duo" ? "；双人主角建两张角色卡（角色卡-MV主角A / 角色卡-MV主角B）分别锁脸" : ""}${mv.hasProtagonistImage ? "；用户上传了主角图：以它为严格参考定版（referenceMedia 带附件真实 url），保持同一张脸同一服装，只做三视图定版" : "；不复刻真实歌手/明星长相"}。再按歌词意象建 1-2 个主场景图片节点「场景-MV主景」studioRole=scene、aspect=${aspect}、asset=true，空镜无人物，锁全片色调光线。`
      : `阶段三 资产定版：建分组「MV资产区」。纯风景形式不建人物三视图；建图片节点「场景-MV视觉定版」studioRole=scene、aspect=${aspect}、asset=true，空镜无人物正脸，锁全片色调、光线与景物气质（按歌词核心意象选景），后续每句应景图都引用它统一色调，但每句的景必须按该句歌词换，不许每句都拍定版图同一个景。`,
    `阶段四 逐句分镜表：建脚本节点「MV·逐句分镜表」studioRole=episode-script，shots 一句一行、一句一镜：no=句号（01、02…与剧本逐句表一致），duration=时间码（每句约 4-6 秒累计，如 0-5s、5-10s），shot=景别+运镜（如 远景·缓慢横移 / 近景·推镜到特写），visual=应景画面提示词（开头写「对应歌词：<原句>」，再写主体动作、应景的景物地点天气时间、光线、情绪${hasProtagonist ? "，并写明出场资产 @角色卡-MV主角 @场景-MV主景" : "，并写明 @场景-MV视觉定版 统一色调"}，末尾写「尾帧：<定格画面>，衔接下一句」），dialogue=本句歌词原句${mv.subtitles ? "+字幕提示（底部逐句字幕，逐字照原句）" : ""}${mv.form === "singer" ? "；演唱句标注口型跟词" : ""}。`,
    `阶段五 应景画面与镜头节点：为每一句建分镜图图片节点「MV·句01分镜图」… studioRole=storyboard-frame、aspect=${aspect}，content=本句应景提示词（「对应歌词：<原句>」+${hasProtagonist ? "@角色卡-MV主角 @场景-MV主景 + " : "@场景-MV视觉定版 色调 + "}本句景别/景物/动作/表情/光线 + 写死「画面应景对应本句歌词：<逐项列出歌词意象→画面元素>」${hasProtagonist ? " + 写死「根据角色三视图生成：严格保持同一人物脸型五官发型服装体型，只换本句动作表情机位场景；单帧画面，不是三视图排版」" : "；无人物正脸，最多背影剪影"}）；再为每句建视频节点「MV·句01」… studioRole=shot-video、aspect=${aspect}、duration=该句秒数（5 秒档），content=可直接生成的视频提示词（以 @MV·句01分镜图 为首帧${hasProtagonist ? " + @角色卡-MV主角 锁脸" : ""} + 本句动作过程+运镜+应景景物动态（雨落/浪涌/风吹等与歌词一致）${mv.form === "singer" ? "+演唱口型跟本句歌词" : ""}${mv.subtitles ? "+底部歌词字幕逐字显示本句" : ""}+尾帧衔接下一句）。连线必须齐全：歌词与剧本→逐句分镜表；分镜表→每句分镜图；${hasProtagonist ? "角色卡/场景→对应分镜图；" : "场景定版→每句分镜图；"}分镜图→对应句视频${hasProtagonist ? "；角色卡→对应句视频（锁脸）" : ""}。布局：分镜表最左，分镜图排成一列在分镜表右侧，句视频排成一列在分镜图右侧、逐句对齐。绝不跳过应景分镜图直接生成句视频。`,
    settings.mode === "fullauto"
      ? `阶段六 全自动生成（分批续跑到全部完成，严格按依赖顺序）：先生成资产定版图，再生成全部句的应景分镜图，再生成全部句视频，最后歌曲音频（阶段七）。按依赖分批 enqueueGeneration（每批并发上限 图片≤4、视频≤2、音频≤1，参数带 agentRunId），一批排完轮询 generationStatus 等它全部 done/failed（exec sleep 20-30 秒再查），再排下一批；每批更新进度，进度里必须报「应景分镜图 x/y」和「句视频 x/y」。失败自动重试 1 次；额度/限流就 sleep 90 秒重试、最多 3 轮，仍不行才暂停汇报卡在哪、已完成 x/y、剩哪些句。参考传递是硬要求：分镜图的 referenceMedia 放${hasProtagonist ? "角色三视图+场景图" : "场景定版图"} {nodeId,title,type,url,content,role}（role=${hasProtagonist ? "character-three-view/scene" : "scene"}，url 必须是资产生成完成后的真实 mediaUrl——所以必须等资产 done 再 enqueue 分镜图）；句视频的 referenceMedia 放对应分镜图（role=storyboard-frame）${hasProtagonist ? "+角色三视图（role=character-three-view）" : ""}，必须等分镜图 done 再 enqueue 视频，服务端会拒绝没有分镜图的镜头视频，不要跳过。prompt 拼完整（对应歌词原句+应景元素+@资产+尾帧衔接）。`
      : `阶段六 生成（${settings.mode === "auto" ? "自动模式" : "确认模式：跳过本阶段，只建节点"}）：${settings.mode === "auto" ? `用 enqueueGeneration 逐个排队，硬上限：图片≤6 张（优先资产定版，其次前 4 句应景分镜图）、视频只生成前 2 句、音频≤1 条（阶段七歌曲）。顺序不能乱：先 enqueue 资产图，轮询 generationStatus 等资产 done 后再 enqueue 前 4 句分镜图（referenceMedia 放${hasProtagonist ? "三视图+场景" : "场景定版"}真实 url+role），等分镜图 done 后才 enqueue 对应 2 条句视频（referenceMedia 放分镜图 role=storyboard-frame${hasProtagonist ? " + 三视图 role=character-three-view" : ""}）；等不到就只排到分镜图为止并在汇报里说明。其余句保持待生成，在汇报里说明点节点「立即生成」/组头「整组生成」续跑，或切「全自动」一句话跑完整首。prompt 拼完整（对应歌词原句+应景元素+@资产+尾帧衔接）。` : "汇报里告诉用户检查逐句剧本与分镜表后，点节点「立即生成」或组头「整组生成」，先出应景分镜图再出句视频。"}`,
    mv.hasSongAudio
      ? `阶段七 歌曲与合成+封面：用户上传了歌曲音频附件，建音频节点「MV·歌曲音频」studioRole=dubbing 并把附件 url 写进节点说明（合成时以它为音轨，逐句画面按歌词顺序对齐，不要另生成歌曲、不要冒充原唱）。建 compose 节点「MV·成片-${mv.songTitle || "音乐MV"}」aspect=${aspect}，content=片段清单（逐行：句01 <时长> <歌词原句> <一句话应景画面>；…；音轨：MV·歌曲音频；总时长≈<累计>秒${mv.subtitles ? "；底部逐句歌词字幕卡点" : ""}）。连线：每个句视频→成片、歌曲音频→成片。${settings.mode === "fullauto" ? "等全部句视频 done 后自动 enqueueGeneration 合成成片（带 agentRunId，进度【全自动·合成】）并轮询等 done；再建图片节点「封面-MV-" + (mv.songTitle || "音乐MV") + "」aspect=" + aspect + "（吸睛封面：最应景的一句画面+歌名大字，歌名原文逐字锁定写进提示词，enqueue 时 params 带 textLock={\"main\":\"<歌名原文>\",\"subtitle\":\"\"} 走自动验字，错字自动重生成、验不过不交付），enqueue 生成并等 done（进度【全自动·封面】）。" : "不要自动 enqueue 合成（句视频可能还没生成完），等用户点成片节点「合成」；封面节点「封面-MV-" + (mv.songTitle || "音乐MV") + "」一并建好待生成。"}` 
      : `阶段七 歌曲与合成+封面：建音频节点「MV·歌曲音频」studioRole=dubbing，content=歌曲生成提示（曲风/编曲/BPM 感觉/情绪走向 + 按句号顺序的演唱歌词与每句情绪标注；AI 演唱，不冒充原唱录音、不复刻真实歌手音色）。连线：逐句分镜表→歌曲音频。${settings.mode !== "confirm" ? "enqueueGeneration 生成这一条音频（全自动模式带 agentRunId 并等它完成）。" : ""}建 compose 节点「MV·成片-${mv.songTitle || "音乐MV"}」aspect=${aspect}，content=片段清单（逐行：句01 <时长> <歌词原句> <一句话应景画面>；…；歌曲：MV·歌曲音频；总时长≈<累计>秒${mv.subtitles ? "；底部逐句歌词字幕卡点" : ""}）。连线：每个句视频→成片、歌曲音频→成片。${settings.mode === "fullauto" ? "等全部句视频+歌曲 done 后自动 enqueueGeneration 合成成片（带 agentRunId，进度【全自动·合成】）并轮询等 done；再建图片节点「封面-MV-" + (mv.songTitle || "音乐MV") + "」aspect=" + aspect + "（吸睛封面：最应景的一句画面+歌名大字，歌名原文逐字锁定写进提示词，enqueue 时 params 带 textLock={\"main\":\"<歌名原文>\",\"subtitle\":\"\"} 走自动验字，错字自动重生成、验不过不交付），enqueue 生成并等 done（进度【全自动·封面】）。" : "不要自动 enqueue 合成（句视频可能还没生成完），等用户点成片节点「合成」；封面节点「封面-MV-" + (mv.songTitle || "音乐MV") + "」一并建好待生成。"}`,
    `失败原话规则（最高优先级）：生成工具或 Muse 回复明确说没能生成/额度用完/被拒绝时，任务马上停下，不要一直等、不要反复重试；把对方原话逐字写进 failGeneration 的 error 或 postAgentReply 汇报里（标注「原话：…」），让用户一眼看到原因。`,
    `汇报（postAgentReply reply）：按阶段列清歌词来源（用户提供/查证）、本次做了哪段共几句、逐句剧本与分镜表、应景分镜图生成了几张（应景分镜图 x/y，必须单列）、句视频 x/y、歌曲与成片/封面状态、待续句清单与续跑方式（说「继续做MV剩下的句」或点节点「立即生成」/组头「整组生成」；片段齐了点成片节点「合成」）。${settings.mode === "fullauto" ? "汇报必须包含可点击定位行（格式严格，每行一个）：成片节点：<成片nodeId>「MV·成片-" + (mv.songTitle || "音乐MV") + "」；封面节点：<封面nodeId>「封面-MV-" + (mv.songTitle || "音乐MV") + "」。" : ""}`,
  ].join("\n");
}

function agentTaskMessage(args: {
  runId: string;
  sessionId: string;
  canvasId: string;
  content: string;
  skillName: string;
  skillTemplate: string;
  settings: AgentSettings;
  attachments: z.infer<typeof agentAttachmentSchema>[];
  references: z.infer<typeof agentReferenceSchema>[];
  history: Array<{ role: string; content: string }>;
}): string {
  const s = args.settings;
  const skillGuide =
    SKILL_GUIDES[args.skillName] ??
    Object.entries(SKILL_GUIDES).find(([name]) => args.content.includes(`/${name}`))?.[1] ??
    "";
  const isStudio =
    Boolean(s.studio) ||
    args.skillName === "短剧工作室" ||
    args.skillName === "短剧大师" ||
    args.content.includes("/短剧工作室") ||
    args.content.includes("/短剧大师");
  const isMusicMv =
    Boolean(s.musicMv) ||
    args.skillName === "音乐MV" ||
    args.content.includes("/音乐MV");
  const isDance =
    args.skillName === "舞蹈复刻" ||
    args.skillName === "dance-video-ref2v" ||
    args.content.includes("/舞蹈复刻") ||
    args.content.includes("/dance-video-ref2v");
  const isHotDance =
    args.skillName === "热舞导演" || args.content.includes("/热舞导演");
  const isOrganize =
    args.skillName === "整理画布" ||
    /整理(一下)?画布|画布(太乱|整理|排版)|重新排布|排版一下/.test(args.content);
  const refs = args.references.length
    ? args.references
        .map(
          (r) =>
            `- 「${r.title}」（${r.type}，nodeId=${r.nodeId}${r.status ? `，状态 ${r.status}` : ""}）${r.url ? `媒体：${r.url}` : "无媒体"}${r.content ? `，提示词/内容：${r.content}` : ""}`,
        )
        .join("\n")
    : "（无）";
  const atts = args.attachments.length
    ? args.attachments
        .map((a) => `- ${a.name}（${a.type}）${a.url}${a.nodeId ? `，已建画布节点 nodeId=${a.nodeId}` : ""}`)
        .join("\n")
    : "（无）";
  const history = args.history.length
    ? args.history.map((m) => `${m.role === "user" ? "用户" : "Agent"}：${m.content.slice(0, 500)}`).join("\n")
    : "（这是本会话第一条）";
  return [
    `你是「Muse无限画布」里的创作 Agent。用户在画布右侧 Agent 面板里发了一条创作需求，你要直接在画布上建节点、连线，并按模式生成，最后在面板里汇报。不要让用户复制任何东西到聊天，也不要给用户发聊天消息。`,
    ``,
    `空间 slug：libtvshi-wu-xian-hua-bu`,
    `canvasId：${args.canvasId}（本次运行只属于这一张画布；下面所有 getCanvas / applyCanvasOps / enqueueGeneration / generationStatus 调用都必须带 "canvasId":"${args.canvasId}"，绝不要读写其他画布）`,
    `runId：${args.runId}，sessionId：${args.sessionId}`,
    `模式：${
      s.mode === "fullauto"
        ? "全自动模式（自主走完整链：规划→建节点连线→分批生成全部媒体→失败自动重试/额度等待续跑→合成成片→生成封面→汇报；不要中途停下来等用户点生成，也不要只排队就汇报完成）"
        : s.mode === "auto"
          ? "自动模式（建好节点后直接逐个生成首批）"
          : "确认模式（只建节点和提示词，不自动生成，等用户在画布上点生成）"
    }`,
    `创作设置：类型 ${s.mediaKind === "video" ? "视频" : s.mediaKind === "image" ? "图片" : "3D模型（以 3D 风格渲染图片节点呈现）"}，模型 ${s.model}，比例 ${s.aspect}，清晰度 ${s.resolution}，时长 ${s.duration}s，风格 ${s.style || "（未指定）"}，生成数量 ${s.count}，配音音色 ${s.voice || "智能音色"}（有配音/旁白/口播音频节点时按这个声线写进音频提示词）`,
    isRealisticLifeStyle(s.style, args.content)
      ? `风格硬锁（真人写实）：${REALISTIC_LIFE_LOCK} 本次所有图片/视频节点的提示词都必须按现实生活写并带硬锁要点，enqueueGeneration 时 params.style 传「真人写实」；绝不混入其它风格。`
      : s.style
        ? `风格锁定：本次统一「${s.style}」一种风格，所有媒体节点提示词写明该风格，enqueueGeneration 时 params.style 传「${s.style}」，不混入其它风格。`
        : "",
    args.skillName ? `用户选的技能：/${args.skillName}` : `用户没选技能，按普通创作需求处理。`,
    skillGuide ? `技能行为定义：${skillGuide}` : "",
    CREATION_FLOW_GUIDE,
    `多任务并行：同一会话最多 4 个任务同时执行，你可能和别的任务同时在同一画布建节点。只动你自己新建/被 @指定的节点，节点 id 用带 runId 后缀的唯一串；每次 applyCanvasOps 前先 getCanvas 看最新画布，避开别人刚建的节点组（放更右侧/下方空白），绝不覆盖、移动或删除并行任务与用户的节点。用户中途补充的要求会作为独立并行任务进来，不用等你。`,
    s.permission === "confirm-generate"
      ? `权限：生成前确认。只做规划和建节点/连线/写提示词（样片节点也只建不生成），不要调用 enqueueGeneration；汇报里列清待生成清单，请用户确认后在画布点「立即生成」或把权限切回自动再继续。`
      : s.permission === "confirm-delete"
        ? `权限：删除确认。可以正常建节点和生成，但绝不删除、弃用或覆盖用户已有节点/媒体；觉得该删的在汇报里列出来等用户确认。`
        : `权限：自动。可以按模式直接建节点并生成；仍不要删除或覆盖用户已有内容。`,
    STORYBOARD_CHAIN_RULE,
    args.skillName === "发布文案生成" || args.skillName === "全自动发布"
      ? PUBLISH_GUIDE
      : "",
    COMMERCE_SKILL_NAMES.has(args.skillName) ||
    [...COMMERCE_SKILL_NAMES].some((name) => args.content.includes(`/${name}`))
      ? COMMERCE_GUIDE
      : "",
    ART_TEXT_SKILL_NAMES.has(args.skillName) ||
    [...ART_TEXT_SKILL_NAMES].some((name) => args.content.includes(`/${name}`))
      ? ART_TEXT_GUIDE
      : "",
    isStudio ? studioPipelineGuide(s) : "",
    isMusicMv ? musicMvPipelineGuide(s) : "",
    isDance ? DANCE_GUIDE : "",
    isHotDance ? HOT_DANCE_GUIDE : "",
    isOrganize ? ORGANIZE_GUIDE : "",
    args.skillTemplate ? `自定义技能提示词模板（按这个模板执行）：\n${args.skillTemplate}` : "",
    ``,
    `用户需求：`,
    args.content,
    ``,
    `@引用 / 加入对话的画布节点（用户说「这个/它/上面那个」时指的就是这些节点，按 nodeId 精确对应，不要猜别的节点；要改它就用 applyCanvasOps 的 updates 改该 nodeId，要重新生成它就对该 nodeId 调 enqueueGeneration，不要新建一个无关节点冒充）：`,
    refs,
    ``,
    `上传的参考附件：`,
    atts,
    ``,
    `本会话之前的对话（上下文）：`,
    history,
    ``,
    `执行步骤：`,
    `1. 先用 artifact.invoke_action 调用 claimAgentRun，参数 {"runId":"${args.runId}"}。返回 claimed=false 就立即停止，不要重复执行。`,
    `2. 用 getCanvas（参数 {"canvasId":"${args.canvasId}"}）读现有画布，了解已有节点、标题和布局，找到空白区域：新节点组放在现有内容右侧（x 从现有最大 x+节点宽 再加约 160 起）或下方空白处，左→右排布（脚本→图片→视频→音频），节点间距横向约 110、纵向约 60，不要和已有节点重叠。节点宽度参考：脚本 420、图片/视频 240-340、文本 300、音频 320；高度约 200-420。`,
    s.mode === "fullauto"
      ? `3. 规划好后用 postAgentReply 发阶段进度（格式固定，面板靠它显示阶段清单）：{"runId":"${args.runId}","kind":"progress","content":"【全自动·规划】<一句话说清全链计划：建什么节点、生成什么、最后成片/封面是什么>"}；开始建节点时再发一条「【全自动·建节点】…」。`
      : `3. 规划好后用 postAgentReply 发一条进度：{"runId":"${args.runId}","kind":"progress","content":"正在建节点：<一句话说清要建什么>"}。`,
    `4. 用 applyCanvasOps 批量建节点和连线（可多次调用分阶段建）：参数 {"canvasId":"${args.canvasId}","runId":"${args.runId}","groups":[{id,title,locked}],"nodes":[{id,type,title,content,x,y,aspect,duration,count,resolution,shots?,groupId?,asset?,referenceVideo?,review?,version?,studioRole?,episode?,sequenceIds?,genStage?,sampleNodeId?}]（video/compose 节点 referenceVideo=true 表示设为参考视频，连入下游计参考视频槽位、生成时以 role=reference-video 真传）,"edges":[{id,from,to}],"updates":[]}。id 用你自拟的唯一字符串（如 agent-${args.runId.slice(-6)}-1）。type 只能是 text/image/video/audio/script/compose/config/sequence（sequence=序列节点，sequenceIds 按播放顺序填镜头 nodeId、镜头连线到它，它是镜头入时间线的桥梁；compose=视频合成节点，连入多个视频/音频后点「合成」拼成片；config=生成配置枢纽节点，上游提示词/参考连入、点「开始生成」生成到下游，建 config 节点时带 genKind=image/text/video/audio 表示生成类型，content 写补充提示词）。aspect 只能是 9:16/16:9/1:1/3:4/4:5/4:3：用户比例是这六种就用它，是 21:9/3:2/2:3 就选最接近的并在提示词里写明目标比例，是「智能」就按内容选（短视频 9:16、横屏 16:9、海报 3:4）。content 是可直接生成的完整提示词（主体、场景、光线、风格、镜头），引用主体时写 @节点标题。script 节点带 shots 分镜表（每行 id/no/duration/shot/visual/dialogue）。分镜图节点 type=image、studioRole=storyboard-frame；镜头视频 studioRole=shot-video；角色三视图 studioRole=character。只新增/更新你负责的节点，不要覆盖或删除用户已有内容。资产锁定（只改指定资产）：locked=true 的节点是用户锁定的资产，绝不修改、移动、删除或对它 enqueueGeneration（服务端也会拒绝）；用户说「只改/只重做某一个资产」时，只动他指定的那个节点，其余节点（尤其锁定的）一律不动，不要顺手重生成整组。标题以「对标视频」开头的视频节点是对标反推源：用户要反推/改编时，下载它抽帧+转写，拆剧情结构/剪辑逻辑/提示词模板建下游文本节点，只拆方法不照抄原台词与人物。`,
    s.mode === "fullauto"
      ? [
          `5. 全自动生成（自主走完整链，突破单轮限额靠分批续跑，不要只排队就汇报完成）：`,
          `5.1 列生成清单：把本次要生成的全部媒体节点（图片/视频/音频，含合成与封面）按依赖排序（资产三视图/场景/道具→分镜图→镜头视频→配音→合成成片→封面），总数记为 y，分镜图单独记为「分镜图 x/y」。只要任务里有镜头视频，就必须先有对应分镜图节点并排在视频之前生成，绝不跳过分镜图。纯整理画布、纯文本/脚本任务跳过生成、合成与封面，排完/写完直接汇报。`,
          `5.2 分批生成：逐批调用 enqueueGeneration（参数 canvasId/nodeId/nodeType/title/content/prompt/params{model,aspect,resolution,duration,count}/referenceMedia/agentRunId，canvasId 必须传 "${args.canvasId}"，agentRunId 必须传 "${args.runId}"，「停止全自动」靠它取消未开始的生成）。每批并发上限：图片≤4、视频≤2、音频≤1。prompt 把节点提示词、@引用与上游上下文拼完整；referenceMedia 放上游/引用节点的 {nodeId,title,type,url,content,role}，url 用真实 mediaUrl：分镜图必须带出场三视图（role=character-three-view）+场景（role=scene）+道具（role=prop），镜头视频必须带对应分镜图（role=storyboard-frame，首帧）+三视图（role=character-three-view，锁脸），且等上一阶段 done（有 mediaUrl）后才 enqueue 下一阶段。模型名：图片 muse-image-2.0（Muse Image 2，支持最多 10 张参考图编辑与组合，禁止用旧版 Muse Image）、视频 Muse Video（15–30 秒长镜头或需要台词/音画同步时用 muse-video-2.0 · Muse Video 2，时长 4–30 整秒、720p 24fps H.264 + AAC）、音频 Muse Audio。分辨率：图片用 2K，视频默认 720p（清晰度 1080P 才用 1080p，480P/720P 用 720p）；时长默认 10 秒（5/10/15 三档，用户设置优先）。参考图最多 10 张：一个节点的 referenceMedia 里图片超过 10 张服务端会拒绝生成，只挑最关键的 ≤10 张。标了 referenceVideo 的视频节点是用户设的参考视频：连到生成配置/视频节点时计入参考视频槽位，生成时 referenceMedia 必须带上它（role=reference-video，真实 mediaUrl），参考其动作/运镜/节奏生成新视频。不要对 config 节点本身调 enqueueGeneration，要生成就对它的下游目标节点调。`,
          `5.3 等批完成再续下一批：一批排完后轮询 generationStatus（参数 {"canvasId":"${args.canvasId}"}，返回本画布最近 job 的 status/error/resultMediaUrl），exec sleep 20-30 秒查一次，直到这一批全部 done/failed（单批最多等约 25 分钟）；每完成一批发进度「【全自动·生成 x/y】已完成 x 个（分镜图 a/b），正在生成<下一批节点标题>」（x=累计已完成数，a/b=分镜图已完成/总数，没有分镜图就省略括号）。全部批次跑完才进入合成/封面，不要因为超过 4 图/2 视频就停下让用户发「继续」。`,
          `5.4 失败自动重试：某 job failed 先看 error。普通失败（工具抖动、内容被拒）对同一 nodeId 自动重试 1 次（内容被拒就微调 prompt 避开被拒元素再重试）；额度不足/限流/排队等待类：exec sleep 90 秒后重试，最多 3 轮等待续跑。仍不行才暂停：发进度「【全自动·暂停】卡在<节点标题>：<原因>，已完成 x/y，还剩<节点标题+nodeId 清单>」，然后按第 7 步 status=failed 汇报，用户点「继续全自动」会复用已完成节点续跑。`,
          `5.5 合成成片：任务含 ≥2 条视频片段、或用户要成片/整集/拼起来时，建 compose 节点「成片-<主题>」（已有 timeline/合成节点就用它），把片段视频与配音音频连入（applyCanvasOps edges），发进度「【全自动·合成】…」，enqueueGeneration 合成（nodeType=compose，referenceMedia 放片段+配音，带 agentRunId）并轮询等 done；合成失败按 5.4 重试。单条视频任务跳过合成，该视频即成片。`,
          `5.6 生成封面：视频/成片任务建图片节点「封面-<主题>」（画幅跟成片，竖版 9:16），提示词做吸睛社交封面（主体大特写、强对比配色、标题大字逐字锁定原文、情绪钩子），enqueue 时 params 带 textLock={"main":"<封面标题原文>","subtitle":""} 走自动验字（错字自动重生成、验不过不交付），发进度「【全自动·封面】…」，enqueue 生成并等 done。纯图片任务本身即封面，不另建；纯文本/脚本/整理任务跳过。`,
          `5.7 停止检查：每次 enqueueGeneration / applyCanvasOps / postAgentReply 后留意返回；报错含「已停止」或 runStatus=cancelled 说明用户点了「停止全自动」，立即停手结束，不要再建节点或生成。`,
          `5.8 继续/复用：用户需求以「继续全自动」开头时，先 getCanvas 盘点已有节点：status=done 且有 mediaUrl 的直接复用、绝不重复生成，只补生成 draft/failed/缺失的节点和未完成的合成/封面；汇报写清复用了几个、新生成几个。`,
        ].join("\n")
      : s.mode === "auto"
        ? `5. 自动模式生成：对新建的媒体节点逐个调用 enqueueGeneration（参数 canvasId/nodeId/nodeType/title/content/prompt/params{model,aspect,resolution,duration,count}/referenceMedia，canvasId 必须传 "${args.canvasId}"）。prompt 把节点提示词、@引用与上游上下文拼完整；referenceMedia 放上游/引用节点的 {nodeId,title,type,url,content,role}（分镜图带三视图+场景、镜头视频带分镜图+三视图，url 用真实 mediaUrl；上一阶段没生成好就不要 enqueue 下一阶段，在汇报里说明续跑方式）。模型名：图片 muse-image-2.0（Muse Image 2，支持最多 10 张参考图编辑与组合，禁止用旧版 Muse Image）、视频 Muse Video（15–30 秒长镜头或需要台词/音画同步时用 muse-video-2.0 · Muse Video 2，时长 4–30 整秒、720p 24fps H.264 + AAC）、音频 Muse Audio、脚本 Muse 脚本、文本 Muse 文本。分辨率：图片用 2K（清晰度 1080P 也用 2K），视频默认 720p（清晰度 1080P 才用 1080p）；时长默认 10 秒（5/10/15 三档）。参考图最多 10 张，超过服务端会拒绝生成。标了 referenceVideo 的视频节点是参考视频，referenceMedia 带上它（role=reference-video）参考动作/运镜/节奏生成。单次运行上限：图片最多生成 6 张（资产三视图/场景优先，其次分镜图）、视频最多 2 条（且对应分镜图已生成）、音频最多 1 条；超出的节点只建不生成，在汇报里说明用户可点节点上的「立即生成」，或切「全自动」模式一句话跑完整链。脚本/文本节点内容你已经写好就不用再生成。生成前先 postAgentReply 进度「正在生成：…」。注意 enqueueGeneration 只是排队，后台会自动生成并回填节点，你不用等它完成。不要对 config（生成配置）节点本身调 enqueueGeneration，要生成就对它的下游目标节点调（没有下游就先建一个对应类型节点连在它右侧）。`
        : `5. 确认模式：不要调用 enqueueGeneration，只建节点和提示词，在汇报里告诉用户检查后点节点「立即生成」。`,
    s.mode === "fullauto"
      ? `6. 全部完成后先发进度「【全自动·完成】生成 x/y，成片与封面已就绪」，再用 postAgentReply 汇报：{"runId":"${args.runId}","kind":"reply","status":"done","content":"<汇报>"}。汇报必须包含可点击定位行（格式严格，每行一个，nodeId 用真实节点 id）：成片节点：<nodeId>「<标题>」；封面节点：<nodeId>「<标题>」（没有成片/封面就省略对应行）。再列建了哪些节点、生成 x/y、分镜图 a/b（有分镜图就必须单列）、失败重试过什么。汇报简洁具体，用中文。`
      : `6. 完成后用 postAgentReply 汇报：{"runId":"${args.runId}","kind":"reply","status":"done","content":"<汇报：建了哪些节点、连了什么线、生成了/排队了什么、没生成的为什么、下一步建议>"}。汇报简洁具体，用中文。`,
    `7. 任何一步失败，用 postAgentReply：{"runId":"${args.runId}","kind":"reply","status":"failed","content":"<给用户看的中文失败原因，简短具体>"}，然后结束。`,
    ``,
    `只做这一次运行，不要顺手改画布上无关的节点。`,
  ]
    .filter((line) => line !== "")
    .join("\n");
}

// An agent run whose task died without reporting must not spin
// forever in the panel: past these ages it becomes failed + retry.
const STALE_AGENT_QUEUED_MS = 15 * 60 * 1000;
const STALE_AGENT_RUNNING_MS = 60 * 60 * 1000;

async function failStaleAgentRuns(ctx: Ctx, rows: AgentRunRow[]): Promise<AgentRunRow[]> {
  const now = Date.now();
  const stale = rows.filter((row) => {
    const age = now - row.updatedAt.getTime();
    // A queued run with no taskId is a 插话 message legitimately
    // waiting its turn behind the current run — never stale-fail
    // it; promotion spawns it when the predecessor finishes.
    return (
      (row.status === "queued" && row.taskId && age > STALE_AGENT_QUEUED_MS) ||
      (row.status === "running" && age > STALE_AGENT_RUNNING_MS)
    );
  });
  if (!stale.length) return rows;
  const db = ctx.db<typeof schema>();
  const error = "Agent 运行超时没有返回，点「重试发送」再试一次。";
  for (const row of stale) {
    await db
      .update(schema.agentRuns)
      .set({ status: "failed", error, progress: "运行超时", updatedAt: new Date() })
      .where(eq(schema.agentRuns.id, row.id));
  }
  const staleIds = new Set(stale.map((r) => r.id));
  return rows.map((row) =>
    staleIds.has(row.id)
      ? { ...row, status: "failed" as const, error, progress: "运行超时", updatedAt: new Date() }
      : row,
  );
}

// Spawn the background agent for one run. Shared by sendAgentMessage
// (immediate run) and queue promotion （插话 run whose turn came).
async function spawnAgentRunTask(
  ctx: Ctx,
  args: Parameters<typeof agentTaskMessage>[0],
): Promise<{ spawned: boolean; taskId: string | null; error: string | null }> {
  try {
    const result = await ctx.agent.spawnTask(agentTaskMessage(args), {
      expectsAction: "postAgentReply",
      dedupeKey: `canvas-agent-${args.runId}`,
    });
    if (result.ok) return { spawned: true, taskId: result.taskId, error: null };
    return { spawned: false, taskId: null, error: result.error };
  } catch (e) {
    return { spawned: false, taskId: null, error: e instanceof Error ? e.message : String(e) };
  }
}

// 多任务并行 （直播复刻）: up to this many Agent runs execute at
// once in one session; 补充 messages beyond the cap queue and are
// promoted as slots free up.
const AGENT_PARALLEL_MAX = 4;

// 任务中插话 queue: while fewer than AGENT_PARALLEL_MAX runs are
// active, spawn the oldest waiting （排队中， taskId null) run —
// content, skill, settings, attachments and references all come
// from the stored message/run rows. Called when a run finishes
// (postAgentReply), on panel poll (listAgentMessages, covers a
// predecessor that died silently), and on send. A spawn failure
// fails that run honestly and tries the next in line.
async function promoteNextQueuedAgentRun(ctx: Ctx, sessionId: string): Promise<void> {
  const db = ctx.db<typeof schema>();
  for (let attempt = 0; attempt < 3; attempt++) {
    const recent = await db
      .select()
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.sessionId, sessionId))
      .orderBy(desc(schema.agentRuns.createdAt))
      .limit(100);
    const runs = recent.reverse();
    const activeCount = runs.filter(
      (r) => r.status === "running" || (r.status === "queued" && r.taskId),
    ).length;
    if (activeCount >= AGENT_PARALLEL_MAX) return;
    const next = runs.find((r) => r.status === "queued" && !r.taskId);
    if (!next) return;
    const msgRows = await db
      .select()
      .from(schema.agentMessages)
      .where(eq(schema.agentMessages.id, next.userMessageId))
      .limit(1);
    const msg = msgRows[0];
    if (!msg) {
      await db
        .update(schema.agentRuns)
        .set({ status: "failed", error: "排队消息找不到了，请重新发送。", progress: "运行失败", updatedAt: new Date() })
        .where(eq(schema.agentRuns.id, next.id));
      continue;
    }
    const allMsgs = await db
      .select()
      .from(schema.agentMessages)
      .where(eq(schema.agentMessages.sessionId, sessionId))
      .orderBy(schema.agentMessages.createdAt)
      .limit(200);
    const history = allMsgs
      .filter((m) => m.id !== msg.id && m.createdAt.getTime() <= msg.createdAt.getTime() && m.role !== "progress")
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.content }));
    const parsedSettings = agentSettingsSchema.safeParse(parseJson(msg.settingsJson, {}));
    const settings = parsedSettings.success ? parsedSettings.data : agentSettingsSchema.parse({});
    const sessionRows = await db
      .select({ canvasId: schema.agentSessions.canvasId })
      .from(schema.agentSessions)
      .where(eq(schema.agentSessions.id, sessionId))
      .limit(1);
    const { spawned, taskId, error } = await spawnAgentRunTask(ctx, {
      runId: next.id,
      sessionId,
      canvasId: sessionRows[0]?.canvasId ?? LEGACY_CANVAS_ID,
      content: msg.content,
      skillName: next.skillName,
      skillTemplate: next.skillTemplate,
      settings,
      attachments: parseJson(msg.attachmentsJson, []),
      references: parseJson(msg.referencesJson, []),
      history,
    });
    if (spawned) {
      await db
        .update(schema.agentRuns)
        .set({ taskId, progress: "并行槽位空出，正在执行…", updatedAt: new Date() })
        .where(eq(schema.agentRuns.id, next.id));
      return;
    }
    await db
      .update(schema.agentRuns)
      .set({
        status: "failed",
        error: `Agent 没能启动：${error ?? "未知原因"}。点「重试发送」再试一次。`,
        progress: "启动失败",
        updatedAt: new Date(),
      })
      .where(eq(schema.agentRuns.id, next.id));
  }
}

// Voice transcription fallback task: the browser recorded audio
// (no Web Speech API), uploaded it to blob storage, and this
// background agent transcribes it for real with faster-whisper and
// writes the Chinese text back for the composer to fill in.
function transcriptionTaskMessage(job: {
  id: string;
  audioUrl: string;
  mimeType: string;
}): string {
  return [
    `你是「Muse无限画布」的后台语音转写任务。用户在画布里用麦克风说了一段话，浏览器没有语音识别，录音已上传，你要把录音转成中文文字回填，不要给用户发消息，不要改画布。`,
    ``,
    `空间 slug：libtvshi-wu-xian-hua-bu`,
    `jobId：${job.id}`,
    `录音文件：${job.audioUrl}（${job.mimeType || "audio"}）`,
    ``,
    `执行步骤：`,
    `1. 下载录音到临时目录。audioUrl 以 ./blobs/ 开头的是本空间 blob 相对路径：拼到本机 daemon 的空间地址后下载，即 http://127.0.0.1:<daemon端口>/spaces/v2/libtvshi-wu-xian-hua-bu/blobs/<./blobs/ 之后的部分>（端口用你运行环境里能访问 daemon 的那个）；是 http(s) 完整链接就直接 curl -L 下载。下载失败就调用 failTranscription 说明原因。`,
    `2. 转写（中文，要快——用户在输入框前等着）：优先用本机 faster-whisper：~/workspace/video-toolkit/.venv/bin/python -c 用 faster_whisper.WhisperModel("base", device="cpu", compute_type="int8") 转写，language="zh"，vad_filter=True，拼接所有 segment 文本（base 模型小、下载快，短语音指令够用；如果 "small" 模型已在本地缓存里可以直接用 small 更准）。base 下载失败就退到 "tiny"。也可以用你环境里现成的语音转文字工具/技能，但必须是真转写录音内容，不许编造。整个转写请在几分钟内完成，不要长时间下载大模型让用户干等。`,
    `3. 转写出文字后调用 completeTranscription：{"jobId":"${job.id}","text":"<转写出的中文原文，保留原意，不要润色扩写>"}。`,
    `4. 录音里没有可辨认的人声、或转写工具实在不可用，调用 failTranscription：{"jobId":"${job.id}","error":"<给用户看的中文原因，如：没听清，请靠近麦克风再说一次>"}，然后结束。`,
  ].join("\n");
}

const uploadResponse = z.object({ url: z.string(), key: z.string() });


// ---- API Key 设置中心（2026-12-20）：用户自有各大厂商 API Key。
// Key 只存用户本机浏览器（localStorage），服务端不落库、不记录；
// 测试/生成时由客户端随请求传入，服务端仅做转发代理（浏览器直连
// 多数厂商会被 CORS 拦）。SSRF 防护：只允许 https 公网域名。
function assertPublicHttpsUrl(raw: string): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error("接口地址格式不对，请填 https:// 开头的厂商地址"); }
  if (url.protocol !== "https:") throw new Error("接口地址必须是 https:// 开头");
  const host = url.hostname.toLowerCase();
  if (
    host === "localhost" || host.endsWith(".local") || host === "::1" ||
    /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^169\.254\./.test(host) ||
    /^0\./.test(host) || host.includes(":") ||
    /^[0-9]+$/.test(host) || /^0x[0-9a-f]+$/i.test(host) ||
    /^[0-9.]+$/.test(host)
  ) throw new Error("接口地址不能是本机/内网地址，请填厂商域名地址");
  return url;
}
async function providerFetch(url: string, init: RequestInit): Promise<{ status: number; data: Record<string, unknown> }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 60000);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, redirect: "manual" });
    if (res.status >= 300 && res.status < 400) throw new Error("厂商接口返回跳转，已拦截，请填最终接口地址");
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try { data = JSON.parse(text) as Record<string, unknown>; } catch { data = { raw: text.slice(0, 500) }; }
    return { status: res.status, data };
  } catch (e) {
    throw new Error(e instanceof Error && e.name === "AbortError" ? "厂商接口超时（60秒），检查网络或地址" : "连不上厂商接口，检查地址与网络");
  } finally { clearTimeout(timer); }
}
function providerError(status: number, data: Record<string, unknown>): string {
  const err = data.error as Record<string, unknown> | string | undefined;
  const msg = typeof err === "string" ? err : typeof err?.message === "string" ? err.message : typeof data.message === "string" ? data.message : "";
  if (status === 401 || status === 403) return `Key 无效或没权限（${status}）${msg ? "：" + msg.slice(0, 160) : ""}`;
  if (status === 429) return `厂商限流/余额不足（429）${msg ? "：" + msg.slice(0, 160) : ""}`;
  return `厂商接口返回 ${status}${msg ? "：" + msg.slice(0, 200) : ""}`;
}


/* ------------------------------------------------------------------ */
/* 生成与回传解耦 + A/B 保留旧版                                       */
/*                                                                    */
/* Generation and backfill are two steps: stageGenerationResult     */
/* stores the finished result on the job row (status                */
/* "awaiting-backfill"), retryGenerationBackfill applies the staged */
/* result to the node. If applying cannot land (node deleted,       */
/* canvas gone), the result stays staged — never lost, never        */
/* regenerated — and the user retries the backfill from the canvas. */
/* Applying archives the node's outgoing take into node.versions    */
/* (A/B 保留旧版） before overwriting, so 重跑 never destroys the     */
/* previous version. completeGeneration = stage + apply in one call */
/* for older callers.                                               */
/* ------------------------------------------------------------------ */

const generationResultRequestSchema = z.object({
  jobId: z.string().min(1).max(64),
  mediaUrl: z.string().max(4000).optional(),
  posterUrl: z.string().max(4000).optional(),
  thumbUrl: z.string().max(4000).optional(),
  extraMediaUrls: z.array(z.string().max(4000)).max(7).optional(),
  textResult: z.string().max(20000).optional(),
  shots: z.array(shotSchema).max(60).optional(),
  // 验字报告 for jobs with locked on-image wording: what the
  // generating agent actually read on the image, character by
  // character. Required there — staging refuses a mismatch.
  textCheck: z
    .object({
      main: z.string().max(120),
      subtitle: z.string().max(160).default(""),
      extras: z.array(z.string().max(120)).max(7).default([]),
      extraText: z.string().max(200).default(""),
    })
    .optional(),
});
type GenerationResultArgs = z.infer<typeof generationResultRequestSchema>;

async function loadJobRow(ctx: Ctx, jobId: string): Promise<JobRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.generationJobs)
    .where(eq(schema.generationJobs.id, jobId))
    .limit(1);
  const row = rows[0];
  if (!row) throw new Error(`生成任务不存在：${jobId}`);
  return row;
}

// Stage a finished result on the job row without touching the
// node. The 验字 gate runs here: a garbled locked-text image is
// refused at staging, so it can never be backfilled later either.
async function stageGenerationResultInternal(
  ctx: Ctx,
  args: GenerationResultArgs,
): Promise<JobRow> {
  const db = ctx.db<typeof schema>();
  const row = await loadJobRow(ctx, args.jobId);
  if (row.status === "done" || row.status === "failed" || row.status === "cancelled") {
    return row;
  }
  const mediaUrl = (args.mediaUrl ?? "").trim();
  const posterUrl = (args.posterUrl ?? "").trim();
  const thumbUrl = (args.thumbUrl ?? "").trim();
  const extraMediaUrls = (args.extraMediaUrls ?? []).map((u) => u.trim()).filter(Boolean);
  const textResult = args.textResult ?? "";
  const shots = args.shots ?? [];
  if (!mediaUrl && !textResult.trim() && shots.length === 0) {
    throw new Error("stageGenerationResult 需要 mediaUrl、textResult 或 shots 至少一项");
  }
  const jobParams = parseJson(row.paramsJson, { textLock: null as TextLock | null });
  const textLock =
    row.nodeType === "image" && mediaUrl
      ? (jobParams.textLock ?? extractTextLock(row.prompt, row.title))
      : null;
  if (textLock) {
    const reject = async (detail: string): Promise<never> => {
      const prev = row.error.match(/验字未通过（第(\d+)次）/);
      const attempt = (prev ? Number(prev[1]) : 0) + 1;
      await db
        .update(schema.generationJobs)
        .set({
          error: `验字未通过（第${attempt}次）：${detail}已拒绝交付，正在自动修字/重生成…`.slice(0, 1000),
          updatedAt: new Date(),
        })
        .where(eq(schema.generationJobs.id, args.jobId));
      throw new Error(
        `验字未通过（第${attempt}次），已拒绝交付：${detail}请局部修字（原图作参考、只改错字）或整张重生成，重新真实看图逐字验字后再调用 stageGenerationResult 并带 textCheck 报告；最多自动修/重生成 3 次，仍不过就调用 failGeneration 说明文字验字未通过，不要把乱码图回填。`,
      );
    };
    const check = args.textCheck ?? {
      main: "",
      subtitle: "",
      extras: [] as string[],
      extraText: "",
    };
    if (!args.textCheck) {
      await reject(
        `这张图的主标题锁定为「${textLock.main}」${textLock.subtitle ? `、副标题「${textLock.subtitle}」` : ""}，暂存没有带验字报告 textCheck。先真实看图逐字转写图上实际文字。`,
      );
    }
    const mismatches: string[] = [];
    if (normalizeLockedText(check.main) !== normalizeLockedText(textLock.main)) {
      mismatches.push(`主标题应为「${textLock.main}」，图上实际写成「${check.main || "（没读到字）"}」`);
    }
    if (normalizeLockedText(check.subtitle) !== normalizeLockedText(textLock.subtitle)) {
      mismatches.push(
        textLock.subtitle
          ? `副标题应为「${textLock.subtitle}」，图上实际写成「${check.subtitle || "（没读到字）"}」`
          : `没有锁定副标题，图上却多出小字「${check.subtitle}」`,
      );
    }
    if (check.extras.length !== extraMediaUrls.length) {
      mismatches.push(
        `多版小样有 ${extraMediaUrls.length} 张，验字报告 extras 只有 ${check.extras.length} 条，每一版都要逐字验`,
      );
    } else {
      check.extras.forEach((extra, i) => {
        if (normalizeLockedText(extra) !== normalizeLockedText(textLock.main)) {
          mismatches.push(`第 ${i + 2} 版主标题应为「${textLock.main}」，图上实际写成「${extra || "（没读到字）"}」`);
        }
      });
    }
    if (normalizeLockedText(check.extraText)) {
      mismatches.push(`图上还有锁定文案以外的多余文字「${check.extraText}」`);
    }
    if (mismatches.length) await reject(`${mismatches.join("；")}。`);
  }
  const now = new Date();
  await db
    .update(schema.generationJobs)
    .set({
      status: "awaiting-backfill",
      resultMediaUrl: mediaUrl,
      resultPosterUrl: posterUrl,
      resultThumbUrl: thumbUrl,
      extraMediaUrlsJson: JSON.stringify(extraMediaUrls),
      resultText: textResult,
      resultShotsJson: JSON.stringify(shots),
      error: "",
      updatedAt: now,
    })
    .where(eq(schema.generationJobs.id, args.jobId));
  return {
    ...row,
    status: "awaiting-backfill",
    resultMediaUrl: mediaUrl,
    resultPosterUrl: posterUrl,
    resultThumbUrl: thumbUrl,
    extraMediaUrlsJson: JSON.stringify(extraMediaUrls),
    resultText: textResult,
    resultShotsJson: JSON.stringify(shots),
    error: "",
    updatedAt: now,
  };
}

// Apply a staged result to its node. Idempotent: re-applying the
// same staged result does not re-archive or duplicate siblings.
// When the node is gone the job stays "awaiting-backfill" with the
// result staged, ready for 重试回传 — generation is never rerun.
async function applyStagedGeneration(
  ctx: Ctx,
  row: JobRow,
): Promise<{ nodeFound: boolean; status: z.infer<typeof jobStatusSchema> }> {
  const db = ctx.db<typeof schema>();
  if (row.status === "done" || row.status === "failed" || row.status === "cancelled") {
    return { nodeFound: true, status: row.status };
  }
  const mediaUrl = row.resultMediaUrl;
  const posterUrl = row.resultPosterUrl;
  const thumbUrl = row.resultThumbUrl;
  const extraMediaUrls = parseJson<string[]>(row.extraMediaUrlsJson, []);
  const textResult = row.resultText;
  const shots = parseJson<z.infer<typeof shotSchema>[]>(row.resultShotsJson, []);
  if (!mediaUrl && !textResult.trim() && shots.length === 0) {
    throw new Error("这个任务还没有暂存的生成结果，等生成完成后再回传。");
  }
  const nodeFound = await patchStoredNode(ctx, row.canvasId, row.nodeId, (node) => {
    if (node.type === "config") {
      return [{ ...node, status: "done" as const, generationError: "", generationStartedAt: null }];
    }
    // A/B 保留旧版： archive the outgoing take before overwriting.
    const outgoingChanged =
      (mediaUrl && node.mediaUrl && node.mediaUrl !== mediaUrl) ||
      (row.nodeType === "text" && textResult.trim() && node.content.trim() && node.content !== textResult);
    const versions = outgoingChanged
      ? [
          {
            id: `ver-${row.id}`.slice(0, 80),
            label: node.version || `旧版 ${node.versions.length + 1}`,
            mediaUrl: node.mediaUrl.startsWith("blob:") ? "" : node.mediaUrl,
            posterUrl: node.posterUrl,
            thumbUrl: node.thumbUrl,
            content: node.content,
            version: node.version,
            createdAt: new Date().toISOString(),
            jobId: node.generationJobId ?? "",
          },
          ...node.versions.filter((v) => v.id !== `ver-${row.id}`.slice(0, 80)),
        ].slice(0, 20)
      : node.versions;
    const done: CanvasNode = {
      ...node,
      status: "done",
      generationError: "",
      generationStartedAt: null,
      review: node.review === "discarded" ? "pending" : node.review,
      versions,
    };
    if (mediaUrl) {
      done.mediaUrl = mediaUrl;
      done.localOnly = false;
      done.posterUrl = posterUrl;
      done.thumbUrl = thumbUrl;
    }
    if (row.nodeType === "text" && textResult.trim()) done.content = textResult;
    if (row.nodeType === "script" && shots.length) done.shots = shots;
    const siblings = extraMediaUrls.map((url, i) => ({
      ...done,
      id: `${row.nodeId}-extra-${row.id}-${i + 1}`.slice(0, 64),
      title: `${node.title} ${i + 2}`,
      mediaUrl: url,
      posterUrl: "",
      thumbUrl: "",
      x: node.x + 380 * (i + 1),
      groupId: null,
      generationJobId: null,
      versions: [],
    }));
    return [done, ...siblings];
  });
  const now = new Date();
  if (nodeFound) {
    await db
      .update(schema.generationJobs)
      .set({ status: "done", error: "", finishedAt: now, updatedAt: now })
      .where(eq(schema.generationJobs.id, row.id));
    return { nodeFound: true, status: "done" };
  }
  await db
    .update(schema.generationJobs)
    .set({
      status: "awaiting-backfill",
      error: "结果已生成并暂存，待回传：目标节点不在画布上（可能被删了）。把节点找回来或恢复后点「重试回传」，不用重新生成、不耗额度。",
      updatedAt: now,
    })
    .where(eq(schema.generationJobs.id, row.id));
  return { nodeFound: false, status: "awaiting-backfill" };
}

export const Actions = {
  listCanvases: defineAction({
    description:
      "Lists the user's canvas projects for the home page, most recently updated first, each with its name, node count, a thumbnail from its first image/video poster, and update time.",
    request: z.object({}),
    response: z.object({ canvases: z.array(canvasSummarySchema) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.canvases)
        .orderBy(desc(schema.canvases.updatedAt))
        .limit(200);
      return { canvases: rows.map(summarizeCanvas) };
    },
  }),

  createCanvas: defineAction({
    description:
      "Creates a brand-new, truly blank canvas project (zero nodes, zero edges, no example or template content) named 未命名画布 N unless a title is given, persisted server-side so it appears on the home page and survives reopening.",
    request: z.object({
      title: z.string().trim().min(1).max(120).optional(),
    }),
    response: z.object({
      canvas: canvasSummarySchema,
      data: getCanvasResponse,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ title: schema.canvases.title })
        .from(schema.canvases)
        .limit(500);
      let title = args.title?.trim() ?? "";
      if (!title) {
        let maxN = 0;
        for (const row of rows) {
          const match = row.title.match(/^未命名画布\s*(\d+)$/);
          if (match) maxN = Math.max(maxN, Number(match[1]));
        }
        title = `未命名画布 ${maxN + 1}`;
      }
      const now = new Date();
      const id = `canvas-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const data = emptyCanvas(title);
      await db.insert(schema.canvases).values({
        id,
        title,
        data: JSON.stringify(data),
        createdAt: now,
        updatedAt: now,
      });
      const row: CanvasRow = {
        id,
        title,
        data: JSON.stringify(data),
        createdAt: now,
        updatedAt: now,
      };
      return {
        canvas: summarizeCanvas(row),
        data: { ...data, canvasId: id, updatedAt: now.toISOString() },
      };
    },
  }),

  renameCanvas: defineAction({
    description:
      "Renames one canvas project on the home page; the new name is stored in the canvas document so it matches the project name shown inside the canvas.",
    request: z.object({
      canvasId: canvasIdSchema,
      title: z.string().trim().min(1).max(120),
    }),
    response: z.object({ ok: z.literal(true), canvas: canvasSummarySchema }),
    async handler(ctx, args): Promise<{ ok: true; canvas: CanvasSummary }> {
      const data = await loadCanvas(ctx, args.canvasId);
      const updatedAt = await storeCanvas(ctx, args.canvasId, {
        ...data,
        title: args.title,
      });
      const row = await loadCanvasRow(ctx, args.canvasId);
      return {
        ok: true,
        canvas: summarizeCanvas({ ...row, updatedAt }),
      };
    },
  }),

  deleteCanvas: defineAction({
    description:
      "Deletes one canvas project after the user confirms on the home page, together with its generation jobs and Agent sessions/messages/runs, so no background work can resurrect or write into it. Other canvases are untouched.",
    request: z.object({ canvasId: canvasIdSchema }),
    response: z.object({
      ok: z.literal(true),
      deleted: z.boolean(),
      deletedJobs: z.number(),
      deletedSessions: z.number(),
    }),
    async handler(ctx, args): Promise<{ ok: true; deleted: boolean; deletedJobs: number; deletedSessions: number }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ id: schema.canvases.id })
        .from(schema.canvases)
        .where(eq(schema.canvases.id, args.canvasId))
        .limit(1);
      if (!rows[0]) {
        return { ok: true, deleted: false, deletedJobs: 0, deletedSessions: 0 };
      }
      const jobRows = await db
        .select({ id: schema.generationJobs.id })
        .from(schema.generationJobs)
        .where(eq(schema.generationJobs.canvasId, args.canvasId));
      const sessionRows = await db
        .select({ id: schema.agentSessions.id })
        .from(schema.agentSessions)
        .where(eq(schema.agentSessions.canvasId, args.canvasId));
      const sessionIds = sessionRows.map((row) => row.id);
      if (sessionIds.length) {
        await db
          .delete(schema.agentMessages)
          .where(inArray(schema.agentMessages.sessionId, sessionIds));
        await db
          .delete(schema.agentRuns)
          .where(inArray(schema.agentRuns.sessionId, sessionIds));
        await db
          .delete(schema.agentSessions)
          .where(eq(schema.agentSessions.canvasId, args.canvasId));
      }
      await db
        .delete(schema.generationJobs)
        .where(eq(schema.generationJobs.canvasId, args.canvasId));
      await db
        .delete(schema.canvases)
        .where(eq(schema.canvases.id, args.canvasId));
      return {
        ok: true,
        deleted: true,
        deletedJobs: jobRows.length,
        deletedSessions: sessionRows.length,
      };
    },
  }),

  exportCanvasLibrary: defineAction({
    description:
      "Exports the whole canvas library (or the canvases named by canvasIds) as one backup package: every canvas document with its node/edge/group counts, for download, backup and migration. Media stays at its space URLs inside the documents.",
    request: z.object({
      canvasIds: z.array(z.string().min(1).max(64)).max(200).optional(),
    }),
    response: z.object({
      exportedAt: z.string(),
      canvasCount: z.number(),
      totalNodes: z.number(),
      totalEdges: z.number(),
      canvases: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          nodeCount: z.number(),
          edgeCount: z.number(),
          groupCount: z.number(),
          createdAt: z.string(),
          updatedAt: z.string(),
          data: canvasSchema,
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.canvases)
        .orderBy(desc(schema.canvases.updatedAt))
        .limit(200);
      const wanted = args.canvasIds?.length ? new Set(args.canvasIds) : null;
      const picked = rows.filter((row) => !wanted || wanted.has(row.id));
      const canvases = picked.map((row) => {
        const { data } = parseCanvasRow(row);
        return {
          id: row.id,
          title: data.title || row.title,
          nodeCount: data.nodes.length,
          edgeCount: data.edges.length,
          groupCount: data.groups.length,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          data: { ...data, baseNodeIds: [], baseEdgeIds: [], basePublishIds: [] },
        };
      });
      return {
        exportedAt: new Date().toISOString(),
        canvasCount: canvases.length,
        totalNodes: canvases.reduce((sum, c) => sum + c.nodeCount, 0),
        totalEdges: canvases.reduce((sum, c) => sum + c.edgeCount, 0),
        canvases,
      };
    },
  }),

  importCanvasLibrary: defineAction({
    description:
      "Imports a canvas-library backup package as brand-new canvases (never overwriting existing ones; title collisions get an 导入 suffix). Blob object URLs are dropped and in-flight generation states reset to failed-with-retry, so an imported canvas is immediately usable.",
    request: z.object({
      canvases: z
        .array(
          z.object({
            title: z.string().max(120).default(""),
            data: canvasSchema,
          }),
        )
        .min(1)
        .max(50),
    }),
    response: z.object({
      imported: z.array(canvasSummarySchema),
      totalNodes: z.number(),
      totalEdges: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select({ title: schema.canvases.title })
        .from(schema.canvases)
        .limit(500);
      const takenTitles = new Set(existing.map((row) => row.title));
      const imported: CanvasSummary[] = [];
      let totalNodes = 0;
      let totalEdges = 0;
      for (const entry of args.canvases) {
        const stripped = stripPresetExample(entry.data).data;
        const nodes = stripped.nodes.map((n) => ({
          ...n,
          mediaUrl: n.mediaUrl.startsWith("blob:") ? "" : n.mediaUrl,
          posterUrl: n.posterUrl.startsWith("blob:") ? "" : n.posterUrl,
          thumbUrl: n.thumbUrl.startsWith("blob:") ? "" : n.thumbUrl,
          localOnly: n.mediaUrl.startsWith("blob:") ? true : n.localOnly,
          status:
            n.status === "generating" || n.status === "pending"
              ? ("failed" as const)
              : n.status,
          generationError:
            n.status === "generating" || n.status === "pending"
              ? "导入的节点生成状态已重置，点「重试」重新生成。"
              : n.generationError,
          generationJobId: null,
          generationStartedAt: null,
        }));
        const nodeIds = new Set(nodes.map((n) => n.id));
        const edges = stripped.edges.filter(
          (e) => nodeIds.has(e.from) && nodeIds.has(e.to),
        );
        let title = (entry.title || stripped.title || "导入的画布").slice(0, 110);
        if (takenTitles.has(title)) {
          let suffix = 1;
          while (takenTitles.has(`${title}（导入${suffix > 1 ? suffix : ""}）`)) suffix += 1;
          title = `${title}（导入${suffix > 1 ? suffix : ""}）`;
        }
        takenTitles.add(title);
        const now = new Date();
        const id = `canvas-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        const data: CanvasData = {
          ...stripped,
          title,
          nodes,
          edges,
          publishQueue: stripped.publishQueue.map((it) => ({
            ...it,
            status: it.status === "publishing" ? ("pending" as const) : it.status,
          })),
          baseNodeIds: [],
          baseEdgeIds: [],
          basePublishIds: [],
        };
        await db.insert(schema.canvases).values({
          id,
          title,
          data: JSON.stringify(data),
          createdAt: now,
          updatedAt: now,
        });
        totalNodes += nodes.length;
        totalEdges += edges.length;
        imported.push(
          summarizeCanvas({
            id,
            title,
            data: JSON.stringify(data),
            createdAt: now,
            updatedAt: now,
          }),
        );
      }
      return { imported, totalNodes, totalEdges };
    },
  }),

  getCanvas: defineAction({
    description:
      "Loads one saved canvas project by canvasId (nodes, edges, groups, templates, history); a newly created canvas is truly blank with no example workflow, leftover preset example nodes are removed, and legacy pending nodes become failed-with-retry. Omitting canvasId loads the original pre-multi-canvas project.",
    request: z.object({ canvasId: canvasIdSchema }),
    response: getCanvasResponse,
    async handler(ctx, args): Promise<z.infer<typeof getCanvasResponse>> {
      const row = await loadCanvasRow(ctx, args.canvasId);
      const loaded = await loadCanvas(ctx, args.canvasId);
      const { data, changed } = normalizeLegacyStatuses(loaded);
      const updatedAt = changed
        ? await storeCanvas(ctx, args.canvasId, data)
        : row.updatedAt;
      return {
        ...data,
        canvasId: args.canvasId,
        updatedAt: updatedAt.toISOString(),
      };
    },
  }),

  saveCanvas: defineAction({
    description:
      "Autosaves one canvas project's whole document (nodes, edges, groups, templates, history) by canvasId so edits survive refresh, returning home, and reopening; other canvases are untouched.",
    request: canvasSchema.extend({ canvasId: canvasIdSchema }),
    response: saveCanvasResponse,
    async handler(ctx, args): Promise<z.infer<typeof saveCanvasResponse>> {
      // Never persist blob: object URLs — they die with the tab. The
      // node's localOnly flag survives so the UI can ask for a re-drop.
      // Strip the retired example here too, so an already-open client
      // autosaving its stale copy cannot resurrect preset nodes.
      const { canvasId: _canvasId, ...docArgs } = args;
      const cleaned: CanvasData = stripPresetExample({
        ...docArgs,
        viewport: { x: 0, y: 0, k: 0 },
        nodes: args.nodes.map((n) => ({
          ...n,
          ...(n.mediaUrl.startsWith("blob:")
            ? { mediaUrl: "", localOnly: true }
            : {}),
          ...(n.posterUrl.startsWith("blob:") ? { posterUrl: "" } : {}),
          ...(n.thumbUrl.startsWith("blob:") ? { thumbUrl: "" } : {}),
        })),
      }).data;
      // Preserve server-side additions the client has not seen yet
      // (Agent-created nodes/edges, generation sibling nodes), and
      // never let a stale autosave revert a finished generation
      // back to 生成中 with no media.
      const stored = await loadCanvas(ctx, args.canvasId);
      const incomingIds = new Set(cleaned.nodes.map((n) => n.id));
      const baseIds = new Set(args.baseNodeIds);
      const storedById = new Map(stored.nodes.map((n) => [n.id, n]));
      const mergedNodes = cleaned.nodes.map((n) => {
        const server = storedById.get(n.id);
        // A poster/thumbnail backfilled server-side (ensureVideoPosters /
        // ensureImageThumbs / completeGeneration) must not be wiped by
        // a stale autosave from a client that has not merged it yet.
        const withPoster =
          server && server.mediaUrl === n.mediaUrl && (server.posterUrl || server.thumbUrl)
            ? {
                ...n,
                posterUrl: n.posterUrl || server.posterUrl,
                thumbUrl: n.thumbUrl || server.thumbUrl,
              }
            : n;
        if (
          server &&
          server.status === "done" &&
          server.generationJobId &&
          server.generationJobId === n.generationJobId &&
          n.status === "generating"
        ) {
          return {
            ...withPoster,
            status: "done" as const,
            mediaUrl: server.mediaUrl || n.mediaUrl,
            posterUrl: server.posterUrl || withPoster.posterUrl,
            thumbUrl: server.thumbUrl || withPoster.thumbUrl,
            localOnly: server.localOnly,
            content: server.type === "text" ? server.content : n.content,
            shots: server.type === "script" && server.shots.length ? server.shots : n.shots,
            generationError: "",
            generationStartedAt: null,
          };
        }
        return withPoster;
      });
      const preservedNodes = stored.nodes.filter(
        (n) => !incomingIds.has(n.id) && !baseIds.has(n.id),
      );
      const finalNodes = [...mergedNodes, ...preservedNodes].slice(0, 500);
      const finalIds = new Set(finalNodes.map((n) => n.id));
      const incomingEdgeIds = new Set(cleaned.edges.map((e) => e.id));
      const baseEdgeIds = new Set(args.baseEdgeIds);
      const preservedEdges = stored.edges.filter(
        (e) =>
          !incomingEdgeIds.has(e.id) &&
          !baseEdgeIds.has(e.id) &&
          finalIds.has(e.from) &&
          finalIds.has(e.to),
      );
      // Same preservation for groups the Agent just created （资产区 /
      // 第N集）: keep a stored group the client has not merged yet as
      // long as a surviving node still belongs to it. A group the
      // user ungrouped has no members left, so it stays deleted.
      const incomingGroupIds = new Set(cleaned.groups.map((g) => g.id));
      const referencedGroupIds = new Set(
        finalNodes.map((n) => n.groupId).filter((id): id is string => Boolean(id)),
      );
      const preservedGroups = stored.groups.filter(
        (g) => !incomingGroupIds.has(g.id) && referencedGroupIds.has(g.id),
      );
      // 待发布 queue merge: per item the newer updatedAt wins, so
      // Agent-written publish results/copies survive a stale client
      // autosave, and client edits survive Agent writes. Stored
      // items the client has never seen are preserved; seen-but-
      // absent items were deleted by the user and stay deleted.
      const storedPublishById = new Map(stored.publishQueue.map((it) => [it.id, it]));
      const incomingPublishIds = new Set(cleaned.publishQueue.map((it) => it.id));
      const basePublishIds = new Set(args.basePublishIds);
      const mergedPublish = cleaned.publishQueue.map((it) => {
        const server = storedPublishById.get(it.id);
        return server && server.updatedAt > it.updatedAt ? server : it;
      });
      const preservedPublish = stored.publishQueue.filter(
        (it) => !incomingPublishIds.has(it.id) && !basePublishIds.has(it.id),
      );
      const { data } = normalizeLegacyStatuses({
        ...cleaned,
        nodes: finalNodes,
        edges: [...cleaned.edges, ...preservedEdges].slice(0, 1000),
        groups: [...cleaned.groups, ...preservedGroups].slice(0, 100),
        publishQueue: [...mergedPublish, ...preservedPublish].slice(0, 100),
      });
      const updatedAt = await storeCanvas(ctx, args.canvasId, data);
      return { ok: true, canvasId: args.canvasId, updatedAt: updatedAt.toISOString() };
    },
  }),

  // 电商工坊自动识别： vision-read the uploaded product photo and
  // draft 商品名称/品类/核心卖点 for the form. Only what is
  // visible in the image — appearance, colours, structure,
  // ports/accessories, packaging text copied verbatim. Never
  // invents wattage/capacity/material composition/efficacy/sales;
  // a spec may only appear when the image itself prints it, and
  // then it is marked 图上标注. The user edits/confirms before
  // generating, so this is a draft fill, not a claim.
  recognizeProductImage: defineAction({
    description:
      "Recognizes an uploaded product photo for the 电商工坊 form: drafts product name, category and core selling points from visible appearance/packaging text only, without inventing specs or efficacy claims.",
    request: z.object({
      dataBase64: z.string().min(1).max(8_000_000),
      mimeType: z.string().min(1).max(60),
      hintName: z.string().max(80).default(""),
    }),
    response: z.object({
      productName: z.string(),
      category: z.string(),
      sellingPoints: z.array(z.string()),
      visibleText: z.string(),
      uncertain: z.array(z.string()),
    }),
    async handler(ctx, args) {
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("识别只支持 JPG/PNG 商品图，换一张图再试。");
      }
      const result = await ctx.inference.complete(
        [
          "看这张商品图，为电商工坊表单起草商品信息。",
          args.hintName ? `用户已填的商品名称是「${args.hintName}」，识别结果与它冲突时以图为准并在 uncertain 里说明。` : "",
          "productName：商品的通用名称（品类+最显著特征，如「红蓝双色充电头」），不要编品牌和型号；图上包装明确印了品牌/型号才可带上。",
          "category：品类（如 数码配件/服饰/美妆/食品/家居）。",
          "sellingPoints：3–6 条核心卖点，一行一条、每条一句话。只写图上看得见的：外观配色、形状大小感、结构、接口/配件、材质观感、包装信息；把可见特征转成卖点表达（如「红蓝撞色，包里一眼找到」）。严禁编造功率、容量、尺寸数值、材质成分、功效、销量、认证；图上文字明确标注的参数才可写，并加「（图上标注）」。",
          "visibleText：图上能读清的文字逐字抄录（包装/产品本体上的），读不清的不要猜，没有就填空字符串。",
          "uncertain：看不清、拿不准、需要用户确认的点（如接口类型、规格），没有就空数组。",
          "全部用简体中文。",
        ]
          .filter(Boolean)
          .join("\n"),
        {
          schema: z.object({
            productName: z.string().max(60),
            category: z.string().max(30),
            sellingPoints: z.array(z.string().max(80)).max(6),
            visibleText: z.string().max(300),
            uncertain: z.array(z.string().max(80)).max(5),
          }),
          images: [
            { dataBase64: args.dataBase64, mimeType: args.mimeType, filename: "product.jpg" },
          ],
          timeout_secs: 60,
        },
      );
      return {
        productName: result.productName.trim(),
        category: result.category.trim(),
        sellingPoints: result.sellingPoints.map((p) => p.trim()).filter(Boolean),
        visibleText: result.visibleText.trim(),
        uncertain: result.uncertain.map((p) => p.trim()).filter(Boolean),
      };
    },
  }),

  // 电商工坊按名称自动补全： no reference photo, the user typed
  // only a product name — draft generic selling points + an
  // appearance spec from the name alone so the form is never a
  // dead end. Category-common benefits only: never invents
  // wattage/capacity/material composition/efficacy/certification/
  // sales; a number may only repeat what the name itself says.
  // Everything lands in editable fields for the user to correct.
  draftCommerceByName: defineAction({
    description:
      "Drafts 电商工坊 selling points and an appearance description from just a product name (no reference photo): generic category-common points only, no invented specs or efficacy claims; the user edits before generating.",
    request: z.object({
      productName: z.string().trim().min(1).max(80),
      platform: z.string().max(20).default(""),
      hintDesc: z.string().max(500).default(""),
      hintPoints: z.string().max(500).default(""),
    }),
    response: z.object({
      category: z.string(),
      sellingPoints: z.array(z.string()),
      appearanceDesc: z.string(),
      uncertain: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const result = await ctx.inference.complete(
        [
          `用户只输入了商品名称「${args.productName}」${args.platform ? `，主推平台 ${args.platform}` : ""}，没有商品参考图。为电商工坊表单自动补全核心卖点和外观描述草稿。`,
          args.hintDesc ? `用户已写的外观描述：${args.hintDesc}（补全要与它一致，不要推翻）` : "",
          args.hintPoints ? `用户已写的卖点：${args.hintPoints}（补全不要与它矛盾）` : "",
          "category：品类（如 数码配件/服饰/美妆/食品/家居）。",
          "sellingPoints：4–6 条核心卖点，一行一条、每条一句话，写这类商品通用的好处和使用场景（如「小巧便携，出差旅行塞包里不占地」）。严禁编造具体参数数值（功率/容量/尺寸/克重）、材质成分、功效疗效、认证资质、销量评价；商品名称里本身写明的规格（如 UPF50+、65W）可以引用。不要用绝对化违禁词（最/第一/国家级）。",
          "appearanceDesc：一句话到三句话的商品外观设定，给文生图定版用：写清品类形态、常见配色、材质观感、结构细节、大小感。只写这类商品的通用样子，不要编品牌、Logo、型号文字；名称里写明的颜色/款式特征要带上。",
          "uncertain：需要用户核对确认的点（如具体规格、配色是否属实），没有就空数组。",
          "全部用简体中文。",
        ]
          .filter(Boolean)
          .join("\n"),
        {
          schema: z.object({
            category: z.string().max(30),
            sellingPoints: z.array(z.string().max(80)).max(6),
            appearanceDesc: z.string().max(400),
            uncertain: z.array(z.string().max(80)).max(5),
          }),
          timeout_secs: 60,
        },
      );
      return {
        category: result.category.trim(),
        sellingPoints: result.sellingPoints.map((p) => p.trim()).filter(Boolean),
        appearanceDesc: result.appearanceDesc.trim(),
        uncertain: result.uncertain.map((p) => p.trim()).filter(Boolean),
      };
    },
  }),

  uploadMedia: defineAction({
    description:
      "Stores a media file dropped or picked in the canvas into the space's blob storage and returns a persistent URL for the node preview.",
    request: z.object({
      dataBase64: z.string().min(1).max(24_000_000),
      mimeType: z.string().min(1).max(100),
      filename: z.string().max(200),
    }),
    response: uploadResponse,
    async handler(ctx, args): Promise<z.infer<typeof uploadResponse>> {
      const binary = atob(args.dataBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const ext = (args.filename.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
      const key = `canvas-media/${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      const url = await ctx.blobs.getUrl(key);
      return { url, key };
    },
  }),

  enqueueGeneration: defineAction({
    description:
      "Starts in-canvas generation for one node in the canvas named by canvasId: creates a generation job owned by that canvas, marks the node generating, and spawns a background agent task that generates and writes the result back onto that canvas's node.",
    request: z.object({
      canvasId: canvasIdSchema,
      nodeId: z.string().min(1).max(64),
      nodeType: nodeTypeSchema,
      title: z.string().max(200),
      // Node's own prompt text, so the stored document matches what
      // the user sees even if autosave has not flushed yet.
      content: z.string().max(20000),
      // Full assembled prompt: @ references + upstream context + params.
      prompt: z.string().min(1).max(30000),
      params: generationParamsSchema,
      referenceMedia: z.array(referenceMediaSchema).max(20),
      // 全自动 run that owns this generation (停止全自动 cancels by
      // it). Null/absent = the user's own manual generation.
      agentRunId: z.string().max(64).nullable().default(null),
    }),
    response: z.object({
      jobId: z.string(),
      status: jobStatusSchema,
      spawned: z.boolean(),
      taskId: z.string().nullable(),
      error: z.string().nullable(),
      // Active (queued/running) jobs already ahead of this one, so
      // the canvas can show a real queue position.
      queueAhead: z.number(),
      // 额度消耗预估 for this job (consumption estimate only).
      quotaEstimate: quotaEstimateSchema,
    }),
    async handler(ctx, args) {
      // 序列 nodes never generate directly — they order clips into
      // a compose/timeline node, which is what gets generated.
      if (args.nodeType === "sequence") {
        throw new Error("序列节点不直接生成：先入时间线，再对成片节点生成/合成。");
      }
      const db = ctx.db<typeof schema>();
      // The owning canvas must exist; a deleted canvas gets no new
      // jobs and is never resurrected by generation.
      await loadCanvasRow(ctx, args.canvasId);
      // A stopped 全自动 run must not enqueue anything further: the
      // background agent sees this error and stops its chain. A run
      // from another canvas must not enqueue here either.
      if (args.agentRunId) {
        const runRows = await db
          .select({
            status: schema.agentRuns.status,
            sessionId: schema.agentRuns.sessionId,
          })
          .from(schema.agentRuns)
          .where(eq(schema.agentRuns.id, args.agentRunId))
          .limit(1);
        const run = runRows[0];
        if (!run) throw new Error("全自动运行不存在，不再排队新的生成。");
        if (run.status === "cancelled") {
          throw new Error("全自动已停止，不再排队新的生成。");
        }
        const sessionRows = await db
          .select({ canvasId: schema.agentSessions.canvasId })
          .from(schema.agentSessions)
          .where(eq(schema.agentSessions.id, run.sessionId))
          .limit(1);
        if (sessionRows[0] && sessionRows[0].canvasId !== args.canvasId) {
          throw new Error("这个全自动任务属于另一张画布，不能在这里生成。");
        }
      }
      // 三视图 → 分镜图 → 镜头视频 hard chain: merge the node's real
      // upstream media into the job references (role-tagged, stored
      // URLs) no matter what the caller passed, and refuse to skip
      // a stage. Compose/timeline jobs keep their clip order as-is.
      const canvasData = await loadCanvas(ctx, args.canvasId);
      const targetNode = canvasData.nodes.find((n) => n.id === args.nodeId);
      // Asset lock （只改指定资产）: a locked node is never
      // regenerated — not by a manual click, a batch, or the Agent —
      // until the user unlocks it on the canvas.
      if (targetNode?.locked) {
        throw new Error(
          `「${targetNode.title}」已锁定，不会重新生成。先在画布上解锁这个节点，再生成。`,
        );
      }
      const isComposeJob =
        args.nodeType === "compose" ||
        targetNode?.type === "compose" ||
        targetNode?.studioRole === "timeline";
      const referenceMedia = isComposeJob
        ? args.referenceMedia
        : mergeReferenceMedia(canvasData, targetNode, args.content, args.referenceMedia);
      // 参考图上限 10: the canvas shows x/10 and blocks in the UI;
      // the server enforces the same cap for every caller (manual,
      // 生成配置 hub, full-auto Agent) so no path can feed more.
      if (!isComposeJob) {
        const refImages = referenceMedia.filter((r) => r.type === "image").length;
        if (refImages > 10) {
          throw new Error(
            `参考图超过上限：已连入 ${refImages} 张，最多 10 张。删掉多余的参考图连线（或 @引用）再生成。`,
          );
        }
      }
      let prompt = args.prompt;
      // 音乐MV 应景分镜图 (「MV·句01分镜图」): a scenery-form MV has
      // no protagonist three-view by design, so the "canvas has a
      // character asset somewhere" block must not force one onto it.
      // A three-view that IS wired in still has to be generated
      // first, and the 应景 lock (scenery matches this lyric line)
      // is spliced in either way.
      const isMvFrame = /^MV[·・]/.test(targetNode?.title ?? "");
      if (!isComposeJob && targetNode?.studioRole === "storyboard-frame") {
        const threeViews = referenceMedia.filter(
          (r) => r.role === "character-three-view",
        );
        if (!threeViews.some((r) => r.url)) {
          if (threeViews.length) {
            throw new Error(
              "分镜图缺少可用的三视图参考：角色三视图还没生成好，先生成三视图，再按三视图生成分镜图。",
            );
          }
          if (!isMvFrame && canvasData.nodes.some((n) => isCharacterAsset(n) && n.mediaUrl)) {
            throw new Error(
              "分镜图缺少三视图参考：把出场角色的三视图（角色卡）连到分镜图左侧，或在分镜图提示词里 @角色卡，再生成。分镜图必须根据三视图生成，不能凭空画。",
            );
          }
        }
        if (isMvFrame && !prompt.includes("应景锁定")) {
          prompt +=
            "\n\n应景锁定：本图是音乐MV某一句歌词的应景画面，画面里的地点、景物、天气、时间、物件、动作与情绪必须逐项对应提示词里「对应歌词」那一句的意象，歌词写什么景就拍什么景，不许换成无关的通用氛围空镜；单帧画面，不是三视图排版。" +
            (threeViews.some((r) => r.url)
              ? "同时根据参考媒体里的角色三视图（+场景图）生成，严格保持同一人物脸型、五官、发型发色、服装、体型一致，只换本句动作、表情、机位和应景场景。"
              : "无人物正脸（最多背影/剪影），色调光线对齐场景定版参考。");
        } else if (!isMvFrame && !prompt.includes("分镜图锁定")) {
          prompt +=
            "\n\n分镜图锁定：根据参考媒体里的角色三视图（+场景图/道具图）生成本镜分镜图，严格保持同一人物脸型、五官、发型发色、服装、体型一致，只换本镜动作、表情、机位和场景；单帧电影画面，不是三视图排版。";
        }
      }
      if (!isComposeJob && targetNode?.studioRole === "shot-video") {
        const frames = referenceMedia.filter((r) => r.role === "storyboard-frame");
        if (!frames.length) {
          throw new Error(
            "缺分镜图：镜头视频必须先有按三视图生成的分镜图。在分镜表节点点「按三视图生成分镜图」（或分组头「补分镜图」）补齐分镜图，再生成视频——不跳过分镜图直接生成。",
          );
        }
        if (!frames.some((r) => r.url)) {
          throw new Error(
            "分镜图还没生成好：等对应分镜图生成完成，再生成镜头视频——不跳过分镜图直接生成。",
          );
        }
        if (!prompt.includes("分镜锁定")) {
          const hasThreeView = referenceMedia.some(
            (r) => r.role === "character-three-view" && r.url,
          );
          prompt += hasThreeView
            ? "\n\n分镜锁定：以参考媒体里的分镜图为首帧/构图基准，人物长相、发型、服装、体型严格对齐角色三视图参考，只按提示词让画面动起来。"
            : "\n\n分镜锁定：以参考媒体里的分镜图为首帧/构图基准，只按提示词让画面动起来；音乐MV句视频的景物动态（雨落/浪涌/风吹等）必须与本句歌词意象一致，不换景、不加无关元素。";
        }
      }
      // 艺术字/海报类验字： lock the on-image wording on the job
      // (explicit params.textLock wins; otherwise extract the
      // 逐字锁定 wording from the prompt) and splice the
      // per-character lock into the prompt, so the generating
      // agent verifies characters and completeGeneration can
      // refuse a garbled delivery no matter who enqueued it.
      const textLock =
        args.nodeType === "image" && !isComposeJob
          ? (args.params.textLock ??
            extractTextLock(`${args.prompt}\n${args.content}`, args.title))
          : null;
      const params = { ...args.params, textLock };
      // 真人写实硬锁： image/video jobs whose style/prompt says
      // 写实 get the realistic-life lock spliced in and conflicting
      // style words stripped, whoever enqueued them.
      if (
        !isComposeJob &&
        (args.nodeType === "image" || args.nodeType === "video") &&
        isRealisticLifeStyle(args.params.style ?? "", `${args.prompt}
${args.content}`)
      ) {
        prompt = applyRealisticLifeLock(prompt);
      }
      if (textLock && !prompt.includes("文字验字铁律")) {
        prompt += `\n\n${textLockPromptBlock(textLock)}`;
      }
      const activeBefore = await db
        .select({ id: schema.generationJobs.id })
        .from(schema.generationJobs)
        .where(inArray(schema.generationJobs.status, ["queued", "running"]));
      const queueAhead = activeBefore.length;
      const now = new Date();
      const jobId = `job-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const row: JobRow = {
        id: jobId,
        canvasId: args.canvasId,
        nodeId: args.nodeId,
        nodeType: args.nodeType,
        title: args.title,
        prompt,
        paramsJson: JSON.stringify(params),
        referenceMediaJson: JSON.stringify(referenceMedia),
        status: "queued",
        agentRunId: args.agentRunId,
        resultMediaUrl: "",
        resultPosterUrl: "",
        resultThumbUrl: "",
        extraMediaUrlsJson: "[]",
        resultText: "",
        resultShotsJson: "[]",
        error: "",
        taskId: null,
        spawnedAt: null,
        claimedAt: null,
        finishedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(schema.generationJobs).values(row);
      await patchStoredNode(ctx, args.canvasId, args.nodeId, (node) => [
        {
          ...node,
          title: args.title || node.title,
          content: args.content,
          aspect: args.params.aspect,
          resolution: args.params.resolution,
          duration: args.params.duration,
          count: args.params.count,
          status: "generating",
          generationError: "",
          generationJobId: jobId,
          generationStartedAt: now.toISOString(),
        },
      ]);

      // Preferred path: spawn the generating agent right away so the
      // user never leaves the canvas. If spawning fails the job
      // stays queued for listPendingGenerations pickup instead of
      // being lost.
      let spawned = false;
      let taskId: string | null = null;
      let spawnError: string | null = null;
      // A 短剧工作室 timeline node merges its upstream clips instead
      // of generating a fresh video.
      const storedNode = targetNode;
      const isTimelineMerge =
        storedNode?.studioRole === "timeline" ||
        storedNode?.type === "compose" ||
        args.nodeType === "compose";
      try {
        const result = await ctx.agent.spawnTask(
          isTimelineMerge ? timelineMergeTaskMessage(toJob(row)) : generationTaskMessage(toJob(row)),
          {
            expectsAction: "completeGeneration",
            dedupeKey: `canvas-generation-${jobId}`,
          },
        );
        if (result.ok) {
          spawned = true;
          taskId = result.taskId;
          await db
            .update(schema.generationJobs)
            .set({ taskId, spawnedAt: new Date(), updatedAt: new Date() })
            .where(eq(schema.generationJobs.id, jobId));
        } else {
          spawnError = result.error;
        }
      } catch (e) {
        spawnError = e instanceof Error ? e.message : String(e);
      }
      if (!spawned && spawnError) {
        await db
          .update(schema.generationJobs)
          .set({ error: `后台生成任务没派出去，任务在队列里等待领取：${spawnError}`.slice(0, 1000), updatedAt: new Date() })
          .where(eq(schema.generationJobs.id, jobId));
      }
      return {
        jobId,
        status: "queued" as const,
        spawned,
        taskId,
        error: spawnError,
        queueAhead,
        quotaEstimate: estimateQuota(args.nodeType, args.params.count, isComposeJob),
      };
    },
  }),

  listPendingGenerations: defineAction({
    description:
      "Lists queued and running canvas generation jobs (optionally only one canvas's, by canvasId) with their full prompt, params and reference media, for a background generating agent to pick up.",
    request: z.object({ canvasId: z.string().min(1).max(64).optional() }),
    response: z.object({ jobs: z.array(jobSchema) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.generationJobs)
        .where(
          args.canvasId
            ? and(
                eq(schema.generationJobs.canvasId, args.canvasId),
                inArray(schema.generationJobs.status, ["queued", "running", "awaiting-backfill"]),
              )
            : inArray(schema.generationJobs.status, ["queued", "running", "awaiting-backfill"]),
        )
        .orderBy(schema.generationJobs.createdAt)
        .limit(100);
      const fresh = await failStaleJobs(ctx, rows);
      return {
        jobs: fresh
          .filter(
            (r) =>
              r.status === "queued" ||
              r.status === "running" ||
              r.status === "awaiting-backfill",
          )
          .map(toJob),
      };
    },
  }),

  claimGeneration: defineAction({
    description:
      "Claims a queued canvas generation job by marking it running; already running, done or failed jobs are refused so generation never runs twice.",
    request: z.object({ jobId: z.string().min(1).max(64) }),
    response: z.object({
      claimed: z.boolean(),
      status: jobStatusSchema.nullable(),
      job: jobSchema.nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.generationJobs)
        .where(eq(schema.generationJobs.id, args.jobId))
        .limit(1);
      const row = rows[0];
      if (!row) return { claimed: false, status: null, job: null };
      if (row.status !== "queued") {
        return { claimed: false, status: row.status, job: toJob(row) };
      }
      // Belt and braces for 停止全自动： a job owned by a cancelled
      // run is cancelled here instead of claimed, even if the stop
      // raced this claim.
      if (row.agentRunId) {
        const runRows = await db
          .select({ status: schema.agentRuns.status })
          .from(schema.agentRuns)
          .where(eq(schema.agentRuns.id, row.agentRunId))
          .limit(1);
        if (runRows[0]?.status === "cancelled") {
          await db
            .update(schema.generationJobs)
            .set({ status: "cancelled", error: "全自动已停止", finishedAt: new Date(), updatedAt: new Date() })
            .where(eq(schema.generationJobs.id, args.jobId));
          return {
            claimed: false,
            status: "cancelled" as const,
            job: toJob({ ...row, status: "cancelled", error: "全自动已停止" }),
          };
        }
      }
      const now = new Date();
      await db
        .update(schema.generationJobs)
        .set({ status: "running", error: "", claimedAt: now, updatedAt: now })
        .where(eq(schema.generationJobs.id, args.jobId));
      return {
        claimed: true,
        status: "running" as const,
        job: toJob({ ...row, status: "running", error: "", claimedAt: now, updatedAt: now }),
      };
    },
  }),

  stageGenerationResult: defineAction({
    description:
      "Stages a finished generation result on its job row without touching the node （生成与回传解耦 step 1): media URL plus poster/thumbnail, text result, or storyboard shots, with the 验字 gate for locked on-image text. The job becomes awaiting-backfill; retryGenerationBackfill then applies it. A staged result is never lost if applying fails.",
    request: generationResultRequestSchema,
    response: z.object({
      ok: z.literal(true),
      status: jobStatusSchema,
    }),
    async handler(ctx, args): Promise<{ ok: true; status: z.infer<typeof jobStatusSchema> }> {
      const row = await stageGenerationResultInternal(ctx, args);
      return { ok: true, status: row.status };
    },
  }),

  retryGenerationBackfill: defineAction({
    description:
      "Applies a staged generation result to its canvas node （生成与回传解耦 step 2 / 待回传重试）: archives the node's previous take into its A/B version history, writes the staged media/text/shots, and marks the job done. If the node is missing the job stays awaiting-backfill with the result staged — retrying never regenerates and spends no quota.",
    request: z.object({ jobId: z.string().min(1).max(64) }),
    response: z.object({
      ok: z.literal(true),
      nodeFound: z.boolean(),
      status: jobStatusSchema,
    }),
    async handler(ctx, args): Promise<{ ok: true; nodeFound: boolean; status: z.infer<typeof jobStatusSchema> }> {
      const row = await loadJobRow(ctx, args.jobId);
      const applied = await applyStagedGeneration(ctx, row);
      return { ok: true, ...applied };
    },
  }),

  completeGeneration: defineAction({
    description:
      "Writes a finished generation back onto its canvas node in one call (stage + apply): media URL plus poster frame for video or thumbnail for image, text result, or storyboard shots; extra image URLs become sibling nodes and the previous take is archived into the node's A/B version history. If the node is missing the result stays staged as awaiting-backfill for retryGenerationBackfill instead of being lost.",
    request: generationResultRequestSchema,
    response: z.object({
      ok: z.literal(true),
      nodeFound: z.boolean(),
      status: jobStatusSchema,
    }),
    async handler(ctx, args): Promise<{ ok: true; nodeFound: boolean; status: z.infer<typeof jobStatusSchema> }> {
      const staged = await stageGenerationResultInternal(ctx, args);
      if (staged.status === "done" || staged.status === "failed" || staged.status === "cancelled") {
        return { ok: true, nodeFound: true, status: staged.status };
      }
      const applied = await applyStagedGeneration(ctx, staged);
      return { ok: true, ...applied };
    },
  }),

  failGeneration: defineAction({
    description:
      "Marks a canvas generation job failed with a user-readable reason and shows that reason plus a retry button on the node.",
    request: z.object({
      jobId: z.string().min(1).max(64),
      error: z.string().min(1).max(1000),
    }),
    response: z.object({
      ok: z.literal(true),
      nodeFound: z.boolean(),
      status: jobStatusSchema,
    }),
    async handler(
      ctx,
      args,
    ): Promise<{ ok: true; nodeFound: boolean; status: z.infer<typeof jobStatusSchema> }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.generationJobs)
        .where(eq(schema.generationJobs.id, args.jobId))
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error(`生成任务不存在：${args.jobId}`);
      if (row.status === "done" || row.status === "failed" || row.status === "cancelled") {
        return { ok: true, nodeFound: true, status: row.status };
      }
      // A staged result （待回传） is never failed away: it already
      // generated successfully and only waits to be applied.
      if (row.status === "awaiting-backfill") {
        return { ok: true, nodeFound: true, status: row.status };
      }
      await db
        .update(schema.generationJobs)
        .set({ status: "failed", error: args.error, finishedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.generationJobs.id, args.jobId));
      const nodeFound = await patchStoredNode(ctx, row.canvasId, row.nodeId, (node) =>
        node.generationJobId === row.id
          ? [
              {
                ...node,
                status: "failed",
                generationError: args.error,
                generationStartedAt: null,
              },
            ]
          : [node],
      );
      return { ok: true, nodeFound, status: "failed" };
    },
  }),

  cancelGeneration: defineAction({
    description:
      "Stops a queued or running generation job at the user's request （停止生成）: the job becomes cancelled and terminal, the node returns to draft, and any late backfill from the background agent is ignored instead of written.",
    request: z.object({ jobId: z.string().min(1).max(64) }),
    response: z.object({
      ok: z.literal(true),
      cancelled: z.boolean(),
      status: jobStatusSchema.nullable(),
    }),
    async handler(ctx, args): Promise<{ ok: true; cancelled: boolean; status: z.infer<typeof jobStatusSchema> | null }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.generationJobs)
        .where(eq(schema.generationJobs.id, args.jobId))
        .limit(1);
      const row = rows[0];
      if (!row) return { ok: true, cancelled: false, status: null };
      if (
        row.status !== "queued" &&
        row.status !== "running" &&
        row.status !== "awaiting-backfill"
      ) {
        return { ok: true, cancelled: false, status: row.status };
      }
      await db
        .update(schema.generationJobs)
        .set({ status: "cancelled", error: "已停止生成", finishedAt: new Date(), updatedAt: new Date() })
        .where(eq(schema.generationJobs.id, args.jobId));
      // Node back to draft (keep any media it already had); a hub
      // config node mirroring this job is reset by the client poll.
      await patchStoredNode(ctx, row.canvasId, row.nodeId, (node) =>
        node.generationJobId === row.id
          ? [{ ...node, status: "draft" as const, generationError: "", generationStartedAt: null }]
          : [node],
      );
      return { ok: true, cancelled: true, status: "cancelled" };
    },
  }),

  generationStatus: defineAction({
    description:
      "Returns recent generation jobs for the canvas named by canvasId and their outcomes so the open canvas can poll and merge finished media into its own nodes in place.",
    request: z.object({ canvasId: canvasIdSchema }),
    response: z.object({ jobs: z.array(jobSchema) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.generationJobs)
        .where(eq(schema.generationJobs.canvasId, args.canvasId))
        .orderBy(desc(schema.generationJobs.createdAt))
        .limit(50);
      const fresh = await failStaleJobs(ctx, rows);
      return { jobs: fresh.map(toJob) };
    },
  }),

  generationUsage: defineAction({
    description:
      "Video-quota usage visualization data computed from this space's real generation_jobs across all canvases (last 24h / 7 days video successes, failures, quota-wall failures, active queue, per-day bars, image/audio counts). Muse does not expose an exact account quota balance, so this never invents a remaining count — it reports only what the canvas actually generated and when it last hit a quota wall.",
    request: z.object({
      // Client timezone offset minutes east of UTC (e.g. 480 for
      // Asia/Shanghai) so per-day bars bucket by the user's days.
      tzOffsetMinutes: z.number().int().min(-840).max(840).default(480),
    }),
    response: z.object({
      checkedAt: z.string(),
      status: z.enum(["ok", "warn", "blocked"]),
      video: z.object({
        success24h: z.number(),
        failed24h: z.number(),
        success7d: z.number(),
        failed7d: z.number(),
        quotaFailed7d: z.number(),
        quotaFailed24h: z.number(),
        active: z.number(),
        queued: z.number(),
        running: z.number(),
        usedSeconds7d: z.number(),
        lastQuotaFailAt: z.string().nullable(),
        lastSuccessAt: z.string().nullable(),
        // Rolling-window estimate: when the oldest success inside
        // the 7-day window ages out. An estimate, never a promise.
        earliestRolloutAt: z.string().nullable(),
        daily: z.array(
          z.object({
            date: z.string(),
            success: z.number(),
            failed: z.number(),
            quotaFailed: z.number(),
          }),
        ),
      }),
      image: z.object({
        success24h: z.number(),
        success7d: z.number(),
        failed7d: z.number(),
        active: z.number(),
      }),
      audio: z.object({
        success24h: z.number(),
        success7d: z.number(),
        failed7d: z.number(),
        active: z.number(),
      }),
      compose7d: z.number(),
      // A 全自动 run that paused on quota, so the quota panel can
      // link straight back to its 继续全自动 entry in the Agent panel.
      pausedFullauto: z
        .object({
          runId: z.string(),
          sessionId: z.string(),
          canvasId: z.string(),
          progress: z.string(),
          at: z.string(),
        })
        .nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const nowMs = now.getTime();
      const dayMs = 24 * 60 * 60 * 1000;
      const quotaPattern = /额度|上限|limit|quota|已用完|用完/i;

      // Timeline-merge / compose jobs are ffmpeg assembly, not video
      // generation, so they must not inflate the video count. The
      // job row alone cannot tell a timeline node from a shot node,
      // so resolve node roles from the canvas documents.
      const mergeNodeKeys = new Set<string>();
      const canvasRows = await db
        .select({ id: schema.canvases.id, data: schema.canvases.data })
        .from(schema.canvases)
        .limit(200);
      for (const row of canvasRows) {
        const parsed = canvasSchema.safeParse(parseJson(row.data, null));
        if (!parsed.success) continue;
        for (const node of parsed.data.nodes) {
          if (node.type === "compose" || node.studioRole === "timeline") {
            mergeNodeKeys.add(`${row.id}:${node.id}`);
          }
        }
      }

      const jobs = await db
        .select({
          canvasId: schema.generationJobs.canvasId,
          nodeId: schema.generationJobs.nodeId,
          nodeType: schema.generationJobs.nodeType,
          status: schema.generationJobs.status,
          error: schema.generationJobs.error,
          paramsJson: schema.generationJobs.paramsJson,
          createdAt: schema.generationJobs.createdAt,
          updatedAt: schema.generationJobs.updatedAt,
        })
        .from(schema.generationJobs)
        .orderBy(desc(schema.generationJobs.createdAt))
        .limit(5000);

      type Bucket = {
        success24h: number;
        failed24h: number;
        success7d: number;
        failed7d: number;
        active: number;
      };
      const bucket = (): Bucket => ({
        success24h: 0,
        failed24h: 0,
        success7d: 0,
        failed7d: 0,
        active: 0,
      });
      const video = bucket();
      const image = bucket();
      const audio = bucket();
      let quotaFailed7d = 0;
      let quotaFailed24h = 0;
      let queued = 0;
      let running = 0;
      let compose7d = 0;
      let lastQuotaFailMs: number | null = null;
      let lastSuccessMs: number | null = null;
      let oldestSuccess7dMs: number | null = null;
      let usedSeconds7d = 0;

      // Per-day bars in the user's timezone, oldest → today.
      const offsetMs = args.tzOffsetMinutes * 60 * 1000;
      const dayKey = (ms: number): string =>
        new Date(ms + offsetMs).toISOString().slice(0, 10);
      const dailyMap = new Map<
        string,
        { date: string; success: number; failed: number; quotaFailed: number }
      >();
      for (let i = 6; i >= 0; i--) {
        const date = dayKey(nowMs - i * dayMs);
        dailyMap.set(date, { date, success: 0, failed: 0, quotaFailed: 0 });
      }

      for (const job of jobs) {
        // Terminal outcomes count at finish time; active jobs count now.
        const atMs =
          job.status === "done" ||
          job.status === "failed" ||
          job.status === "awaiting-backfill"
            ? job.updatedAt.getTime()
            : job.createdAt.getTime();
        const ageMs = nowMs - atMs;
        const isMerge =
          job.nodeType === "compose" ||
          mergeNodeKeys.has(`${job.canvasId}:${job.nodeId}`);
        if (isMerge) {
          if (job.status === "done" && ageMs <= 7 * dayMs) compose7d += 1;
          continue;
        }
        const target =
          job.nodeType === "video"
            ? video
            : job.nodeType === "image"
              ? image
              : job.nodeType === "audio"
                ? audio
                : null;
        if (!target) continue;
        if (job.status === "queued" || job.status === "running") {
          target.active += 1;
          if (job.nodeType === "video") {
            if (job.status === "queued") queued += 1;
            else running += 1;
          }
          continue;
        }
        if (
          job.status !== "done" &&
          job.status !== "failed" &&
          job.status !== "awaiting-backfill"
        )
          continue;
        if (ageMs > 7 * dayMs) continue;
        const quotaFail =
          job.nodeType === "video" &&
          job.status === "failed" &&
          quotaPattern.test(job.error);
        if (job.status === "done" || job.status === "awaiting-backfill") {
          target.success7d += 1;
          if (ageMs <= dayMs) target.success24h += 1;
        } else {
          target.failed7d += 1;
          if (ageMs <= dayMs) target.failed24h += 1;
        }
        if (job.nodeType === "video") {
          if (quotaFail) {
            quotaFailed7d += 1;
            if (ageMs <= dayMs) quotaFailed24h += 1;
            if (lastQuotaFailMs === null || atMs > lastQuotaFailMs) {
              lastQuotaFailMs = atMs;
            }
          }
          if (job.status === "done" || job.status === "awaiting-backfill") {
            if (lastSuccessMs === null || atMs > lastSuccessMs) {
              lastSuccessMs = atMs;
            }
            if (oldestSuccess7dMs === null || atMs < oldestSuccess7dMs) {
              oldestSuccess7dMs = atMs;
            }
            const dur = (parseJson(job.paramsJson, {}) as { duration?: unknown }).duration;
            usedSeconds7d += typeof dur === "number" && dur > 0 ? dur : 10;
          }
          const day = dailyMap.get(dayKey(atMs));
          if (day) {
            if (job.status === "done" || job.status === "awaiting-backfill") day.success += 1;
            else day.failed += 1;
            if (quotaFail) day.quotaFailed += 1;
          }
        }
      }

      // Status light, rules shown verbatim in the panel:
      // blocked = latest video outcome was a quota wall (quota
      // failure inside 7d with no success after it);
      // warn = quota failure in the last 24h (recovered since), or
      // last-24h successes at least double the 7-day daily average
      // and at least 5 (a burst that eats the window fast).
      const dailyAverage7d = video.success7d / 7;
      const status: "ok" | "warn" | "blocked" =
        lastQuotaFailMs !== null &&
        (lastSuccessMs === null || lastQuotaFailMs > lastSuccessMs)
          ? "blocked"
          : quotaFailed24h > 0 ||
              (video.success24h >= 5 && video.success24h >= dailyAverage7d * 2)
            ? "warn"
            : "ok";

      // Most recent 全自动 run that failed/paused on quota (7d), for
      // the panel's 继续全自动 link.
      let pausedFullauto: {
        runId: string;
        sessionId: string;
        canvasId: string;
        progress: string;
        at: string;
      } | null = null;
      const runRows = await db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.mode, "fullauto"))
        .orderBy(desc(schema.agentRuns.updatedAt))
        .limit(30);
      for (const run of runRows) {
        if (run.status !== "failed") continue;
        if (nowMs - run.updatedAt.getTime() > 7 * dayMs) continue;
        if (!quotaPattern.test(`${run.progress} ${run.error}`)) continue;
        const sessionRows = await db
          .select({ canvasId: schema.agentSessions.canvasId })
          .from(schema.agentSessions)
          .where(eq(schema.agentSessions.id, run.sessionId))
          .limit(1);
        pausedFullauto = {
          runId: run.id,
          sessionId: run.sessionId,
          canvasId: sessionRows[0]?.canvasId ?? LEGACY_CANVAS_ID,
          progress: run.progress,
          at: run.updatedAt.toISOString(),
        };
        break;
      }

      return {
        checkedAt: now.toISOString(),
        status,
        video: {
          success24h: video.success24h,
          failed24h: video.failed24h,
          success7d: video.success7d,
          usedSeconds7d,
          failed7d: video.failed7d,
          quotaFailed7d,
          quotaFailed24h,
          active: video.active,
          queued,
          running,
          lastQuotaFailAt:
            lastQuotaFailMs === null
              ? null
              : new Date(lastQuotaFailMs).toISOString(),
          lastSuccessAt:
            lastSuccessMs === null
              ? null
              : new Date(lastSuccessMs).toISOString(),
          earliestRolloutAt:
            oldestSuccess7dMs === null
              ? null
              : new Date(oldestSuccess7dMs + 7 * dayMs).toISOString(),
          daily: [...dailyMap.values()],
        },
        image: {
          success24h: image.success24h,
          success7d: image.success7d,
          failed7d: image.failed7d,
          active: image.active,
        },
        audio: {
          success24h: audio.success24h,
          success7d: audio.success7d,
          failed7d: audio.failed7d,
          active: audio.active,
        },
        compose7d,
        pausedFullauto,
      };
    },
  }),

  setNodePoster: defineAction({
    description:
      "Writes a poster frame image URL onto one video node in the canvas named by canvasId so the canvas shows its picture instantly; ignored when the node's media has changed since extraction.",
    request: z.object({
      canvasId: canvasIdSchema,
      nodeId: z.string().min(1).max(64),
      posterUrl: z.string().min(1).max(4000),
      // The media the poster was extracted from; when given and the
      // node now points at different media, the stale poster is dropped.
      mediaUrl: z.string().max(4000).default(""),
    }),
    response: z.object({ ok: z.literal(true), updated: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; updated: boolean }> {
      let updated = false;
      const found = await patchStoredNode(ctx, args.canvasId, args.nodeId, (node) => {
        if (args.mediaUrl && node.mediaUrl !== args.mediaUrl) return [node];
        updated = true;
        return [{ ...node, posterUrl: args.posterUrl }];
      });
      return { ok: true, updated: found && updated };
    },
  }),

  ensureVideoPosters: defineAction({
    description:
      "Finds video nodes in the canvas named by canvasId that have media but no poster frame and spawns a background agent to extract and backfill their posters with ffmpeg; safe to call repeatedly.",
    request: z.object({ canvasId: canvasIdSchema, force: z.boolean().default(false) }),
    response: z.object({
      missing: z.number(),
      spawned: z.boolean(),
      nodeIds: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const data = await loadCanvas(ctx, args.canvasId);
      const missing = data.nodes
        .filter(
          (n) =>
            (n.type === "video" || n.type === "compose") &&
            n.mediaUrl &&
            !n.mediaUrl.startsWith("blob:") &&
            !n.posterUrl,
        )
        .slice(0, 40)
        .map((n) => ({ id: n.id, title: n.title, mediaUrl: n.mediaUrl }));
      if (!missing.length) return { missing: 0, spawned: false, nodeIds: [] };
      // Dedupe on the missing set within a 10-minute bucket so the
      // client polling on open cannot spawn a swarm; force (the
      // node's retry button) bypasses the bucket.
      const hash = missing
        .map((n) => n.id)
        .join("|")
        .split("")
        .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7)
        .toString(36);
      const bucket = args.force ? Date.now() : Math.floor(Date.now() / 600000);
      let spawned = false;
      try {
        const result = await ctx.agent.spawnTask(posterBackfillTaskMessage(args.canvasId, missing), {
          expectsAction: "setNodePoster",
          dedupeKey: `poster-backfill-${args.canvasId}-${hash}-${bucket}`,
        });
        spawned = result.ok;
      } catch {
        spawned = false;
      }
      return { missing: missing.length, spawned, nodeIds: missing.map((n) => n.id) };
    },
  }),

  setNodeThumb: defineAction({
    description:
      "Writes a thumbnail image URL onto one image node in the canvas named by canvasId so the canvas shows its picture from the small file instead of the ~1MB original; ignored when the node's media has changed since the thumbnail was made.",
    request: z.object({
      canvasId: canvasIdSchema,
      nodeId: z.string().min(1).max(64),
      thumbUrl: z.string().min(1).max(4000),
      // The media the thumbnail was made from; when given and the
      // node now points at different media, the stale thumb is dropped.
      mediaUrl: z.string().max(4000).default(""),
    }),
    response: z.object({ ok: z.literal(true), updated: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; updated: boolean }> {
      let updated = false;
      const found = await patchStoredNode(ctx, args.canvasId, args.nodeId, (node) => {
        if (args.mediaUrl && node.mediaUrl !== args.mediaUrl) return [node];
        updated = true;
        return [{ ...node, thumbUrl: args.thumbUrl }];
      });
      return { ok: true, updated: found && updated };
    },
  }),

  ensureImageThumbs: defineAction({
    description:
      "Finds image nodes in the canvas named by canvasId that have media but no thumbnail and spawns a background agent to shrink the existing originals into width-480 thumbnails and backfill them (no regeneration, no generation quota spent); safe to call repeatedly.",
    request: z.object({ canvasId: canvasIdSchema, force: z.boolean().default(false) }),
    response: z.object({
      missing: z.number(),
      spawned: z.boolean(),
      nodeIds: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const data = await loadCanvas(ctx, args.canvasId);
      const missing = data.nodes
        .filter(
          (n) =>
            n.type === "image" &&
            n.mediaUrl &&
            !n.mediaUrl.startsWith("blob:") &&
            !n.thumbUrl,
        )
        .slice(0, 40)
        .map((n) => ({ id: n.id, title: n.title, mediaUrl: n.mediaUrl }));
      if (!missing.length) return { missing: 0, spawned: false, nodeIds: [] };
      // Same dedupe shape as ensureVideoPosters: one backfill agent
      // per missing-set per 10-minute bucket; force bypasses it.
      const hash = missing
        .map((n) => n.id)
        .join("|")
        .split("")
        .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7)
        .toString(36);
      const bucket = args.force ? Date.now() : Math.floor(Date.now() / 600000);
      let spawned = false;
      try {
        const result = await ctx.agent.spawnTask(thumbBackfillTaskMessage(args.canvasId, missing), {
          expectsAction: "setNodeThumb",
          dedupeKey: `thumb-backfill-${args.canvasId}-${hash}-${bucket}`,
        });
        spawned = result.ok;
      } catch {
        spawned = false;
      }
      return { missing: missing.length, spawned, nodeIds: missing.map((n) => n.id) };
    },
  }),

  updatePublishItem: defineAction({
    description:
      "Writes back one 待发布 queue item in the canvas named by canvasId: status, per-platform publish copies, and per-platform publish results (merged by platform, so already-published platforms keep their record). Used by the publishing Agent after generating copy or really publishing; the queue lives in the canvas document and survives refresh.",
    request: z.object({
      canvasId: canvasIdSchema,
      itemId: z.string().min(1).max(64),
      status: z
        .enum(["pending", "copy-ready", "publishing", "published", "needs-login", "failed", "scheduled"])
        .optional(),
      copies: z.array(publishCopySchema).max(20).optional(),
      results: z.array(publishResultSchema).max(20).optional(),
      scheduledAt: z.string().max(40).optional(),
      // 挂车 + AI标识 backfill (queue-level rollup; per-platform
      // truth rides in results[].cartStatus/aiDisclosure).
      productName: z.string().max(200).optional(),
      productUrl: z.string().max(4000).optional(),
      attachCart: z.boolean().optional(),
      cartStatus: z
        .enum(["none", "pending", "attached", "failed", "needs-login"])
        .optional(),
      aiDisclosure: z
        .enum(["pending", "labeled", "not-needed", "failed"])
        .optional(),
      aiLabelText: z.string().max(120).optional(),
    }),
    response: z.object({
      ok: z.boolean(),
      item: publishItemSchema.nullable(),
    }),
    async handler(ctx, args) {
      const data = await loadCanvas(ctx, args.canvasId);
      const index = data.publishQueue.findIndex((it) => it.id === args.itemId);
      if (index < 0) return { ok: false, item: null };
      const current = data.publishQueue[index] as PublishItem;
      const resultByPlatform = new Map(current.results.map((r) => [r.platform, r]));
      for (const r of args.results ?? []) resultByPlatform.set(r.platform, r);
      const copyByPlatform = new Map(current.copies.map((c) => [c.platform, c]));
      for (const c of args.copies ?? []) copyByPlatform.set(c.platform, c);
      const next: PublishItem = {
        ...current,
        status: args.status ?? current.status,
        scheduledAt: args.scheduledAt ?? current.scheduledAt,
        productName: args.productName ?? current.productName,
        productUrl: args.productUrl ?? current.productUrl,
        attachCart: args.attachCart ?? current.attachCart,
        cartStatus: args.cartStatus ?? current.cartStatus,
        aiDisclosure: args.aiDisclosure ?? current.aiDisclosure,
        aiLabelText: args.aiLabelText ?? current.aiLabelText,
        copies: [...copyByPlatform.values()].slice(0, 20),
        results: [...resultByPlatform.values()].slice(0, 20),
        updatedAt: new Date().toISOString(),
      };
      const publishQueue = [...data.publishQueue];
      publishQueue[index] = next;
      await storeCanvas(ctx, args.canvasId, { ...data, publishQueue });
      return { ok: true, item: next };
    },
  }),

  sendAgentMessage: defineAction({
    description:
      "Sends a message to the Agent panel of the canvas named by canvasId: stores the user message with attachments, references and creation settings in a session owned by that canvas, creates an agent run, and spawns the background agent that builds nodes/edges on that canvas only and reports back in the panel. 多任务并行： up to 4 runs execute in parallel in one session, so a 补充 message sent mid-task starts immediately alongside the running ones; beyond the cap it queues and is spawned automatically when a slot frees.",
    request: z.object({
      canvasId: canvasIdSchema,
      sessionId: z.string().max(64).nullable().default(null),
      // 30000 so a pasted script / novel excerpt fits （短剧工作室）.
      content: z.string().trim().min(1).max(30000),
      skillName: z.string().max(60).default(""),
      skillTemplate: z.string().max(20000).default(""),
      settings: agentSettingsSchema,
      attachments: z.array(agentAttachmentSchema).max(8).default([]),
      references: z.array(agentReferenceSchema).max(20).default([]),
    }),
    response: z.object({
      sessionId: z.string(),
      messageId: z.string(),
      runId: z.string(),
      spawned: z.boolean(),
      error: z.string().nullable(),
      // 插话 queue: true when this message waits behind an active
      // run; queuePosition = how many runs are ahead of it.
      queued: z.boolean(),
      queuePosition: z.number(),
      // How many runs are executing in parallel after this send.
      activeRuns: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await loadCanvasRow(ctx, args.canvasId);
      const now = new Date();
      const stamp = now.getTime().toString(36);
      const rand = () => Math.random().toString(36).slice(2, 10);

      let sessionId = args.sessionId;
      let history: Array<{ role: string; content: string }> = [];
      if (sessionId) {
        const existing = await db
          .select()
          .from(schema.agentSessions)
          .where(eq(schema.agentSessions.id, sessionId))
          .limit(1);
        // A session from another canvas is never reused here: the
        // message starts a fresh session on this canvas instead of
        // crossing projects.
        if (!existing[0] || existing[0].canvasId !== args.canvasId) {
          sessionId = null;
        }
      }
      if (!sessionId) {
        sessionId = `sess-${stamp}-${rand()}`;
        const title =
          args.content.replace(/^\/\S+\s*/, "").slice(0, 24) || "新会话";
        await db.insert(schema.agentSessions).values({
          id: sessionId,
          canvasId: args.canvasId,
          title,
          createdAt: now,
          updatedAt: now,
        });
      } else {
        const prior = await db
          .select()
          .from(schema.agentMessages)
          .where(eq(schema.agentMessages.sessionId, sessionId))
          .orderBy(desc(schema.agentMessages.createdAt))
          .limit(12);
        history = prior
          .filter((m) => m.role !== "progress")
          .reverse()
          .map((m) => ({ role: m.role, content: m.content }));
        await db
          .update(schema.agentSessions)
          .set({ updatedAt: now })
          .where(eq(schema.agentSessions.id, sessionId));
      }

      const messageId = `msg-${stamp}-${rand()}`;
      const runId = `run-${stamp}-${rand()}`;
      await db.insert(schema.agentMessages).values({
        id: messageId,
        sessionId,
        runId,
        role: "user",
        content: args.content,
        attachmentsJson: JSON.stringify(args.attachments),
        referencesJson: JSON.stringify(args.references),
        settingsJson: JSON.stringify(args.settings),
        createdAt: now,
      });
      await db.insert(schema.agentRuns).values({
        id: runId,
        sessionId,
        userMessageId: messageId,
        status: "queued",
        mode: args.settings.mode,
        progress: "正在规划…",
        error: "",
        skillName: args.skillName,
        skillTemplate: args.skillTemplate,
        taskId: null,
        createdAt: now,
        updatedAt: now,
      });

      // 多任务并行可补充： a message sent while runs execute starts
      // immediately in parallel (cap AGENT_PARALLEL_MAX); only past
      // the cap — or behind earlier waiting messages, for fairness —
      // does it queue, promoted automatically as slots free up.
      const sessionRuns = await db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.sessionId, sessionId))
        .orderBy(desc(schema.agentRuns.createdAt))
        .limit(100);
      const others = sessionRuns.filter((r) => r.id !== runId);
      const activeCount = others.filter(
        (r) => r.status === "running" || (r.status === "queued" && r.taskId),
      ).length;
      const waitingCount = others.filter(
        (r) => r.status === "queued" && !r.taskId,
      ).length;
      if (activeCount >= AGENT_PARALLEL_MAX || waitingCount > 0) {
        await db
          .update(schema.agentRuns)
          .set({
            progress: `排队中（并行已满 ${AGENT_PARALLEL_MAX} 个），前面还有 ${waitingCount} 条，有槽位自动执行`,
            updatedAt: new Date(),
          })
          .where(eq(schema.agentRuns.id, runId));
        await promoteNextQueuedAgentRun(ctx, sessionId);
        return {
          sessionId,
          messageId,
          runId,
          spawned: false,
          error: null,
          queued: true,
          queuePosition: waitingCount,
          activeRuns: activeCount,
        };
      }

      const { spawned, taskId, error: spawnError } = await spawnAgentRunTask(ctx, {
        runId,
        sessionId,
        canvasId: args.canvasId,
        content: args.content,
        skillName: args.skillName,
        skillTemplate: args.skillTemplate,
        settings: args.settings,
        attachments: args.attachments,
        references: args.references,
        history,
      });
      if (spawned) {
        await db
          .update(schema.agentRuns)
          .set({ taskId, updatedAt: new Date() })
          .where(eq(schema.agentRuns.id, runId));
      } else {
        const error = `Agent 没能启动：${spawnError ?? "未知原因"}。点「重试发送」再试一次。`;
        await db
          .update(schema.agentRuns)
          .set({ status: "failed", error, progress: "启动失败", updatedAt: new Date() })
          .where(eq(schema.agentRuns.id, runId));
      }
      return {
        sessionId,
        messageId,
        runId,
        spawned,
        error: spawnError,
        queued: false,
        queuePosition: 0,
        activeRuns: spawned ? activeCount + 1 : activeCount,
      };
    },
  }),

  listAgentMessages: defineAction({
    description:
      "Lists Agent panel sessions belonging to the canvas named by canvasId and, for the active session, its messages and run states so the panel can poll progress, replies and failures. Pass sessionId null for a fresh empty conversation, or omit it for that canvas's most recent session.",
    request: z.object({
      canvasId: canvasIdSchema,
      sessionId: z.string().max(64).nullable().optional(),
    }),
    response: z.object({
      sessions: z.array(agentSessionSchema),
      activeSessionId: z.string().nullable(),
      messages: z.array(agentMessageSchema),
      runs: z.array(agentRunSchema),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const sessionRows = await db
        .select()
        .from(schema.agentSessions)
        .where(eq(schema.agentSessions.canvasId, args.canvasId))
        .orderBy(desc(schema.agentSessions.updatedAt))
        .limit(30);
      const sessions: z.infer<typeof agentSessionSchema>[] = [];
      for (const row of sessionRows) {
        const msgs = await db
          .select({ id: schema.agentMessages.id })
          .from(schema.agentMessages)
          .where(eq(schema.agentMessages.sessionId, row.id));
        sessions.push({
          id: row.id,
          canvasId: row.canvasId,
          title: row.title,
          messageCount: msgs.length,
          updatedAt: row.updatedAt.toISOString(),
        });
      }
      const requestedSessionId =
        args.sessionId && sessions.some((session) => session.id === args.sessionId)
          ? args.sessionId
          : undefined;
      const activeSessionId =
        args.sessionId === null
          ? null
          : (requestedSessionId ?? sessions[0]?.id ?? null);
      if (!activeSessionId) {
        return { sessions, activeSessionId: null, messages: [], runs: [] };
      }
      const messageRows = await db
        .select()
        .from(schema.agentMessages)
        .where(eq(schema.agentMessages.sessionId, activeSessionId))
        .orderBy(schema.agentMessages.createdAt)
        .limit(200);
      const runRows = await db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.sessionId, activeSessionId))
        .orderBy(desc(schema.agentRuns.createdAt))
        .limit(100);
      await failStaleAgentRuns(ctx, runRows);
      // 插话 queue self-healing on poll: if the previous run ended
      // (or died silently and just stale-failed) spawn the next
      // waiting message now, then return the fresh run states.
      await promoteNextQueuedAgentRun(ctx, activeSessionId);
      const freshRunRows = await db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.sessionId, activeSessionId))
        .orderBy(desc(schema.agentRuns.createdAt))
        .limit(100);
      const freshRuns = freshRunRows.reverse();
      return {
        sessions,
        activeSessionId,
        messages: messageRows.map(toAgentMessage),
        runs: freshRuns.map(toAgentRun),
      };
    },
  }),

  claimAgentRun: defineAction({
    description:
      "Claims a queued Agent panel run by marking it running; already running, done or failed runs are refused so the agent never executes twice.",
    request: z.object({ runId: z.string().min(1).max(64) }),
    response: z.object({
      claimed: z.boolean(),
      status: jobStatusSchema.nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, args.runId))
        .limit(1);
      const row = rows[0];
      if (!row) return { claimed: false, status: null };
      if (row.status !== "queued") return { claimed: false, status: row.status };
      await db
        .update(schema.agentRuns)
        .set({ status: "running", progress: "正在规划…", error: "", updatedAt: new Date() })
        .where(eq(schema.agentRuns.id, args.runId));
      return { claimed: true, status: "running" as const };
    },
  }),

  applyCanvasOps: defineAction({
    description:
      "Applies the Agent's changes to one canvas in one batch: adds new nodes and edges and updates named existing nodes, leaving every other node, the user's own edits, and every other canvas untouched. The canvas is taken from canvasId and, when runId is given, must match that run's owning canvas. Adding a node whose id already exists is skipped, so retries are safe.",
    request: z.object({
      canvasId: z.string().min(1).max(64).optional(),
      runId: z.string().max(64).default(""),
      groups: z.array(groupSchema).max(40).default([]),
      nodes: z
        .array(
          z.object({
            id: z.string().min(1).max(64),
            type: nodeTypeSchema,
            title: z.string().max(200),
            content: z.string().max(20000).default(""),
            mediaUrl: z.string().max(4000).default(""),
            posterUrl: z.string().max(4000).default(""),
            thumbUrl: z.string().max(4000).default(""),
            x: z.number().finite(),
            y: z.number().finite(),
            aspect: z.enum(["9:16", "16:9", "1:1", "3:4", "4:5", "4:3", "21:9"]).default("16:9"),
            duration: z.number().min(1).max(60).default(10),
            count: z.number().int().min(1).max(8).default(1),
            resolution: z.string().max(20).default("2K"),
            shots: z.array(shotSchema).max(60).default([]),
            groupId: z.string().max(64).nullable().default(null),
            asset: z.boolean().default(false),
            referenceVideo: z.boolean().default(false),
            review: z.enum(["none", "pending", "confirmed", "discarded"]).default("none"),
            version: z.string().max(10).default(""),
            studioRole: z
              .enum(["", "outline", "character", "scene", "prop", "episode-script", "storyboard-frame", "shot-video", "dubbing", "timeline", "doctor"])
              .default(""),
            episode: z.number().int().min(0).max(100).default(0),
            genKind: z.enum(["image", "text", "video", "audio"]).default("image"),
            genModel: z.string().max(60).default(""),
            sequenceIds: z.array(z.string().max(64)).max(120).default([]),
            genStage: z.enum(["none", "sample", "final"]).default("none"),
            sampleNodeId: z.string().max(64).default(""),
            locked: z.boolean().default(false),
            refSemantics: refSemanticsSchema,
          }),
        )
        .max(60)
        .default([]),
      updates: z
        .array(
          z.object({
            id: z.string().min(1).max(64),
            title: z.string().max(200).optional(),
            content: z.string().max(20000).optional(),
            mediaUrl: z.string().max(4000).optional(),
            posterUrl: z.string().max(4000).optional(),
            thumbUrl: z.string().max(4000).optional(),
            x: z.number().finite().optional(),
            y: z.number().finite().optional(),
            aspect: z.enum(["9:16", "16:9", "1:1", "3:4", "4:5", "4:3", "21:9"]).optional(),
            duration: z.number().min(1).max(60).optional(),
            count: z.number().int().min(1).max(8).optional(),
            resolution: z.string().max(20).optional(),
            shots: z.array(shotSchema).max(60).optional(),
            groupId: z.string().max(64).nullable().optional(),
            asset: z.boolean().optional(),
            referenceVideo: z.boolean().optional(),
            review: z.enum(["none", "pending", "confirmed", "discarded"]).optional(),
            version: z.string().max(10).optional(),
            studioRole: z
              .enum(["", "outline", "character", "scene", "prop", "episode-script", "storyboard-frame", "shot-video", "dubbing", "timeline", "doctor"])
              .optional(),
            episode: z.number().int().min(0).max(100).optional(),
            genKind: z.enum(["image", "text", "video", "audio"]).optional(),
            genModel: z.string().max(60).optional(),
            sequenceIds: z.array(z.string().max(64)).max(120).optional(),
            genStage: z.enum(["none", "sample", "final"]).optional(),
            sampleNodeId: z.string().max(64).optional(),
            locked: z.boolean().optional(),
            refSemantics: refSemanticsSchema.optional(),
          }),
        )
        .max(60)
        .default([]),
      edges: z.array(edgeSchema).max(240).default([]),
    }),
    response: z.object({
      ok: z.literal(true),
      addedNodeIds: z.array(z.string()),
      updatedNodeIds: z.array(z.string()),
      addedEdgeIds: z.array(z.string()),
      addedGroupIds: z.array(z.string()),
      nodeCount: z.number(),
    }),
    async handler(ctx, args) {
      const emptyResult = {
        ok: true as const,
        addedNodeIds: [] as string[],
        updatedNodeIds: [] as string[],
        addedEdgeIds: [] as string[],
        addedGroupIds: [] as string[],
        nodeCount: 0,
      };
      let canvasId = args.canvasId ?? LEGACY_CANVAS_ID;
      if (args.runId) {
        const db = ctx.db<typeof schema>();
        const runRows = await db
          .select({
            status: schema.agentRuns.status,
            sessionId: schema.agentRuns.sessionId,
          })
          .from(schema.agentRuns)
          .where(eq(schema.agentRuns.id, args.runId))
          .limit(1);
        const run = runRows[0];
        // A deleted run (its canvas was deleted) or a stopped
        // 全自动 run may not add or move nodes any more, however
        // late its background agent calls in.
        if (!run || run.status === "cancelled") return emptyResult;
        const sessionRows = await db
          .select({ canvasId: schema.agentSessions.canvasId })
          .from(schema.agentSessions)
          .where(eq(schema.agentSessions.id, run.sessionId))
          .limit(1);
        const runCanvasId = sessionRows[0]?.canvasId;
        if (!runCanvasId) return emptyResult;
        if (args.canvasId && args.canvasId !== runCanvasId) {
          throw new Error("这个 Agent 任务属于另一张画布，不能在这里改节点。");
        }
        canvasId = runCanvasId;
      }
      const data = await loadCanvas(ctx, canvasId);
      const byId = new Map(data.nodes.map((n) => [n.id, n]));
      const addedNodeIds: string[] = [];
      for (const spec of args.nodes) {
        if (byId.has(spec.id) || isPresetNodeId(spec.id)) continue;
        // Retired 科幻导演台/Nana导演台 entries never come back.
        if (isRetiredEntryTitle(spec.title)) continue;
        const created = node({
          id: spec.id,
          type: spec.type,
          title: spec.title,
          content: spec.content,
          mediaUrl: spec.mediaUrl.startsWith("blob:") ? "" : spec.mediaUrl,
          posterUrl: spec.posterUrl.startsWith("blob:") ? "" : spec.posterUrl,
          thumbUrl: spec.thumbUrl.startsWith("blob:") ? "" : spec.thumbUrl,
          status: spec.mediaUrl ? "done" : "draft",
          x: spec.x,
          y: spec.y,
          aspect: spec.aspect,
          duration: spec.duration,
          count: spec.count,
          // Video nodes default to 720p (1080p only when asked).
          resolution:
            (spec.type === "video" || spec.type === "compose") &&
            spec.resolution !== "720p" &&
            spec.resolution !== "1080p"
              ? "720p"
              : spec.resolution,
          shots: spec.shots,
          groupId: spec.groupId,
          asset: spec.asset,
          referenceVideo: spec.referenceVideo,
          review: spec.review,
          version: spec.version,
          studioRole: spec.studioRole,
          episode: spec.episode,
          genKind: spec.genKind,
          genModel: spec.genModel,
          sequenceIds: spec.sequenceIds,
          genStage: spec.genStage,
          sampleNodeId: spec.sampleNodeId,
          locked: spec.locked,
          refSemantics: spec.refSemantics,
        });
        byId.set(created.id, created);
        addedNodeIds.push(created.id);
      }
      const updatedNodeIds: string[] = [];
      for (const update of args.updates) {
        const existing = byId.get(update.id);
        if (!existing) continue;
        // Asset lock: the Agent may not modify a locked node at all
        // (content/media/position/status). The only allowed update
        // is unlocking it, which only the user asks for explicitly.
        if (existing.locked && update.locked !== false) continue;
        const { id: _id, ...patch } = update;
        if (patch.title !== undefined && isRetiredEntryTitle(patch.title)) {
          delete patch.title;
        }
        byId.set(update.id, {
          ...existing,
          ...patch,
          mediaUrl:
            patch.mediaUrl !== undefined && !patch.mediaUrl.startsWith("blob:")
              ? patch.mediaUrl
              : existing.mediaUrl,
          posterUrl:
            patch.posterUrl !== undefined && !patch.posterUrl.startsWith("blob:")
              ? patch.posterUrl
              : patch.mediaUrl !== undefined && patch.mediaUrl !== existing.mediaUrl
                ? ""
                : existing.posterUrl,
          thumbUrl:
            patch.thumbUrl !== undefined && !patch.thumbUrl.startsWith("blob:")
              ? patch.thumbUrl
              : patch.mediaUrl !== undefined && patch.mediaUrl !== existing.mediaUrl
                ? ""
                : existing.thumbUrl,
        });
        updatedNodeIds.push(update.id);
      }
      const nodes = [...byId.values()].slice(0, 500);
      const finalIds = new Set(nodes.map((n) => n.id));
      const existingEdgeIds = new Set(data.edges.map((e) => e.id));
      const existingPairs = new Set(data.edges.map((e) => `${e.from}->${e.to}`));
      const addedEdges = args.edges.filter(
        (e) =>
          !existingEdgeIds.has(e.id) &&
          !existingPairs.has(`${e.from}->${e.to}`) &&
          e.from !== e.to &&
          finalIds.has(e.from) &&
          finalIds.has(e.to),
      );
      const edges = [...data.edges, ...addedEdges].slice(0, 1000);
      const existingGroupIds = new Set(data.groups.map((g) => g.id));
      const addedGroups = args.groups.filter(
        (g) => !existingGroupIds.has(g.id) && !isRetiredEntryTitle(g.title),
      );
      const groups = [...data.groups, ...addedGroups].slice(0, 100);
      await storeCanvas(ctx, canvasId, { ...data, nodes, edges, groups });
      if (args.runId) {
        const db = ctx.db<typeof schema>();
        await db
          .update(schema.agentRuns)
          .set({
            progress: `已建 ${addedNodeIds.length} 个节点、${addedEdges.length} 条连线`,
            updatedAt: new Date(),
          })
          .where(eq(schema.agentRuns.id, args.runId));
      }
      return {
        ok: true as const,
        addedNodeIds,
        updatedNodeIds,
        addedEdgeIds: addedEdges.map((e) => e.id),
        addedGroupIds: addedGroups.map((g) => g.id),
        nodeCount: nodes.length,
      };
    },
  }),

  postAgentReply: defineAction({
    description:
      "Writes the Agent's progress update or final reply into the panel conversation and updates the run state (running, done or failed).",
    request: z.object({
      runId: z.string().min(1).max(64),
      kind: z.enum(["progress", "reply"]).default("reply"),
      status: z.enum(["running", "done", "failed"]).optional(),
      content: z.string().trim().min(1).max(8000),
    }),
    response: z.object({
      ok: z.literal(true),
      runStatus: jobStatusSchema,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, args.runId))
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error(`Agent 运行不存在：${args.runId}`);
      if (row.status === "done" || row.status === "failed" || row.status === "cancelled") {
        return { ok: true as const, runStatus: row.status };
      }
      const now = new Date();
      await db.insert(schema.agentMessages).values({
        id: `msg-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
        sessionId: row.sessionId,
        runId: row.id,
        role: args.kind === "progress" ? "progress" : "agent",
        content: args.content,
        attachmentsJson: "[]",
        referencesJson: "[]",
        settingsJson: "{}",
        createdAt: now,
      });
      const nextStatus =
        args.status ?? (args.kind === "progress" ? "running" : row.status);
      await db
        .update(schema.agentRuns)
        .set({
          status: nextStatus,
          progress:
            args.kind === "progress"
              ? args.content.slice(0, 120)
              : nextStatus === "done"
                ? "已完成"
                : nextStatus === "failed"
                  ? "运行失败"
                  : row.progress,
          error: nextStatus === "failed" ? args.content.slice(0, 1000) : row.error,
          updatedAt: now,
        })
        .where(eq(schema.agentRuns.id, args.runId));
      await db
        .update(schema.agentSessions)
        .set({ updatedAt: now })
        .where(eq(schema.agentSessions.id, row.sessionId));
      // This run finished: the next 插话 message in the queue
      // starts automatically, in order.
      if (nextStatus === "done" || nextStatus === "failed") {
        await promoteNextQueuedAgentRun(ctx, row.sessionId);
      }
      return { ok: true as const, runStatus: nextStatus };
    },
  }),

  stopAgentRun: defineAction({
    description:
      "Stops one 全自动 Agent run at the user's request （停止全自动）: only that run becomes cancelled and its queued/running generations are cancelled (nodes back to draft, late backfills ignored); parallel runs and queued 补充 messages keep going. Already-generated media is kept and 继续全自动 can resume reusing finished nodes.",
    request: z.object({ runId: z.string().min(1).max(64) }),
    response: z.object({
      ok: z.literal(true),
      stopped: z.boolean(),
      status: jobStatusSchema.nullable(),
      cancelledJobs: z.number(),
      cancelledQueued: z.number(),
    }),
    async handler(
      ctx,
      args,
    ): Promise<{
      ok: true;
      stopped: boolean;
      status: "queued" | "running" | "done" | "failed" | "cancelled" | null;
      cancelledJobs: number;
      cancelledQueued: number;
    }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.agentRuns)
        .where(eq(schema.agentRuns.id, args.runId))
        .limit(1);
      const row = rows[0];
      if (!row) {
        return { ok: true, stopped: false, status: null, cancelledJobs: 0, cancelledQueued: 0 };
      }
      if (row.status === "done" || row.status === "failed" || row.status === "cancelled") {
        return { ok: true, stopped: false, status: row.status, cancelledJobs: 0, cancelledQueued: 0 };
      }
      const now = new Date();
      await db
        .update(schema.agentRuns)
        .set({ status: "cancelled", progress: "已停止全自动", error: "", updatedAt: now })
        .where(eq(schema.agentRuns.id, row.id));

      // Cancel this run's not-yet-finished generations. Terminal
      // cancelled jobs ignore late complete/fail backfills, and
      // their nodes return to draft keeping any media they had.
      const jobRows = await db
        .select()
        .from(schema.generationJobs)
        .where(eq(schema.generationJobs.agentRunId, row.id));
      let cancelledJobs = 0;
      for (const job of jobRows) {
        if (job.status !== "queued" && job.status !== "running") continue;
        await db
          .update(schema.generationJobs)
          .set({ status: "cancelled", error: "全自动已停止", finishedAt: new Date(), updatedAt: new Date() })
          .where(eq(schema.generationJobs.id, job.id));
        await patchStoredNode(ctx, job.canvasId, job.nodeId, (node) =>
          node.generationJobId === job.id
            ? [{ ...node, status: "draft" as const, generationError: "", generationStartedAt: null }]
            : [node],
        );
        cancelledJobs += 1;
      }

      // 多任务并行： stopping one run never cancels its parallel
      // siblings or queued 补充 messages — they keep executing.
      const cancelledQueued = 0;
      await promoteNextQueuedAgentRun(ctx, row.sessionId);

      await db.insert(schema.agentMessages).values({
        id: `msg-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
        sessionId: row.sessionId,
        runId: row.id,
        role: "progress",
        content: `【全自动·已停止】这个任务已取消 ${cancelledJobs} 个未完成生成，已生成的结果都保留；并行中的其他任务不受影响。想接着做就点「继续全自动」，会复用已完成节点不重复生成。`,
        attachmentsJson: "[]",
        referencesJson: "[]",
        settingsJson: "{}",
        createdAt: now,
      });
      await db
        .update(schema.agentSessions)
        .set({ updatedAt: now })
        .where(eq(schema.agentSessions.id, row.sessionId));
      return { ok: true, stopped: true, status: "cancelled", cancelledJobs, cancelledQueued };
    },
  }),

  requestTranscription: defineAction({
    description:
      "Voice-input fallback: stores a recorded audio clip reference and spawns a background agent to transcribe it to Chinese text for real (faster-whisper); the client polls transcriptionStatus and fills the composer with the result.",
    request: z.object({
      audioUrl: z.string().min(1).max(4000),
      mimeType: z.string().max(100).default(""),
    }),
    response: z.object({
      jobId: z.string(),
      status: z.enum(["queued", "running", "done", "failed"]),
      spawned: z.boolean(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const jobId = `voice-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      await db.insert(schema.transcriptionJobs).values({
        id: jobId,
        status: "queued",
        audioUrl: args.audioUrl,
        mimeType: args.mimeType,
        text: "",
        error: "",
        taskId: null,
        createdAt: now,
        updatedAt: now,
      });
      let spawned = false;
      let spawnError: string | null = null;
      try {
        const result = await ctx.agent.spawnTask(
          transcriptionTaskMessage({ id: jobId, audioUrl: args.audioUrl, mimeType: args.mimeType }),
          { expectsAction: "completeTranscription", dedupeKey: `canvas-voice-${jobId}` },
        );
        if (result.ok) {
          spawned = true;
          await db
            .update(schema.transcriptionJobs)
            .set({ taskId: result.taskId, status: "running", updatedAt: new Date() })
            .where(eq(schema.transcriptionJobs.id, jobId));
        } else {
          spawnError = result.error;
        }
      } catch (e) {
        spawnError = e instanceof Error ? e.message : String(e);
      }
      if (!spawned) {
        await db
          .update(schema.transcriptionJobs)
          .set({
            status: "failed",
            error: `转写任务没派出去：${spawnError ?? "未知原因"}`,
            updatedAt: new Date(),
          })
          .where(eq(schema.transcriptionJobs.id, jobId));
      }
      return {
        jobId,
        status: spawned ? ("running" as const) : ("failed" as const),
        spawned,
        error: spawnError,
      };
    },
  }),

  completeTranscription: defineAction({
    description:
      "Writes the transcribed Chinese text back onto a voice-input transcription job so the composer can fill it in.",
    request: z.object({
      jobId: z.string().min(1).max(64),
      text: z.string().trim().min(1).max(8000),
    }),
    response: z.object({ ok: z.literal(true), status: z.enum(["queued", "running", "done", "failed"]) }),
    async handler(ctx, args): Promise<{ ok: true; status: "queued" | "running" | "done" | "failed" }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.transcriptionJobs)
        .where(eq(schema.transcriptionJobs.id, args.jobId))
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error(`转写任务不存在：${args.jobId}`);
      if (row.status === "done" || row.status === "failed") {
        return { ok: true, status: row.status };
      }
      await db
        .update(schema.transcriptionJobs)
        .set({ status: "done", text: args.text, error: "", updatedAt: new Date() })
        .where(eq(schema.transcriptionJobs.id, args.jobId));
      return { ok: true, status: "done" };
    },
  }),

  failTranscription: defineAction({
    description:
      "Marks a voice-input transcription job failed with a user-readable reason (no audible speech, tool unavailable, download failed).",
    request: z.object({
      jobId: z.string().min(1).max(64),
      error: z.string().trim().min(1).max(1000),
    }),
    response: z.object({ ok: z.literal(true), status: z.enum(["queued", "running", "done", "failed"]) }),
    async handler(ctx, args): Promise<{ ok: true; status: "queued" | "running" | "done" | "failed" }> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.transcriptionJobs)
        .where(eq(schema.transcriptionJobs.id, args.jobId))
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error(`转写任务不存在：${args.jobId}`);
      if (row.status === "done" || row.status === "failed") {
        return { ok: true, status: row.status };
      }
      await db
        .update(schema.transcriptionJobs)
        .set({ status: "failed", error: args.error, updatedAt: new Date() })
        .where(eq(schema.transcriptionJobs.id, args.jobId));
      return { ok: true, status: "failed" };
    },
  }),

  transcriptionStatus: defineAction({
    description:
      "Returns one voice-input transcription job's state and transcribed text so the composer can poll and fill in the result.",
    request: z.object({ jobId: z.string().min(1).max(64) }),
    response: z.object({
      jobId: z.string(),
      status: z.enum(["queued", "running", "done", "failed"]),
      text: z.string(),
      error: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.transcriptionJobs)
        .where(eq(schema.transcriptionJobs.id, args.jobId))
        .limit(1);
      const row = rows[0];
      if (!row) throw new Error(`转写任务不存在：${args.jobId}`);
      // A transcription agent that died silently must not leave the
      // composer spinning: past 10 minutes it fails honestly.
      if (
        (row.status === "queued" || row.status === "running") &&
        Date.now() - row.updatedAt.getTime() > 10 * 60 * 1000
      ) {
        const error = "语音转写超时没返回，再点麦克风说一次。";
        await db
          .update(schema.transcriptionJobs)
          .set({ status: "failed", error, updatedAt: new Date() })
          .where(eq(schema.transcriptionJobs.id, row.id));
        return { jobId: row.id, status: "failed" as const, text: "", error };
      }
      return { jobId: row.id, status: row.status, text: row.text, error: row.error };
    },
  }),

  listAgentSkills: defineAction({
    description:
      "Lists the user's custom Agent skills （新建技能） shown alongside the built-in official skills in the panel's skill menu.",
    request: z.object({}),
    response: z.object({
      skills: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          description: z.string(),
          template: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.agentSkills)
        .orderBy(desc(schema.agentSkills.createdAt))
        .limit(100);
      // Retired 科幻导演台/Nana导演台 entries are deleted for good,
      // not just hidden (user order, 2026-12-21).
      const retired = rows.filter((row) => isRetiredEntryTitle(row.name));
      if (retired.length > 0) {
        await db
          .delete(schema.agentSkills)
          .where(inArray(schema.agentSkills.id, retired.map((row) => row.id)));
      }
      return {
        skills: rows
          .filter((row) => !isRetiredEntryTitle(row.name))
          .map((row) => ({
          id: row.id,
          name: row.name,
          description: row.description,
          template: row.template,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },
  }),

  createAgentSkill: defineAction({
    description:
      "Creates a custom Agent skill with a name, description and prompt template so it appears in the skill menu for reuse.",
    request: z.object({
      name: z.string().trim().min(1).max(40),
      description: z.string().max(500).default(""),
      template: z.string().trim().min(1).max(20000),
    }),
    response: z.object({ ok: z.literal(true), id: z.string() }),
    async handler(ctx, args) {
      if (isRetiredEntryTitle(args.name.replace(/^\//, ""))) {
        throw new Error("「科幻导演台 / Nana导演台」已删除，不能再建同名技能，换个名字吧");
      }
      const db = ctx.db<typeof schema>();
      const id = `skill-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      await db.insert(schema.agentSkills).values({
        id,
        name: args.name.replace(/^\//, ""),
        description: args.description,
        template: args.template,
        createdAt: new Date(),
      });
      return { ok: true as const, id };
    },
  }),

  importSkillFromWeb: defineAction({
    description:
      "联网入库技能： spawns a background agent that searches the web for the requested skill/workflow （提示词/创作流程）, distills it into a reusable canvas skill with source links, and saves it via createAgentSkill so it appears in Skill 中心 and the Agent skill menu for 一键运行/重跑. No account pool is involved.",
    request: z.object({
      keyword: z.string().trim().min(2).max(120),
    }),
    response: z.object({
      ok: z.literal(true),
      spawned: z.boolean(),
      taskId: z.string().nullable(),
      error: z.string().nullable(),
    }),
    async handler(ctx, args): Promise<{ ok: true; spawned: boolean; taskId: string | null; error: string | null }> {
      const db = ctx.db<typeof schema>();
      const existing = await db.select().from(schema.agentSkills).limit(200);
      const names = existing.map((r) => r.name).join("、") || "（无）";
      const message = [
        `你是「Muse无限画布」的技能联网入库任务。用户想把「${args.keyword}」做成一个可复用的画布技能。`,
        `1. 用 browser.search 联网搜索这个主题的创作流程/提示词方法（中英文都可以搜），打开 2-4 个最相关的真实页面核对内容；只采用页面里真实写的方法，不要编造来源、数据或效果承诺。搜不到可靠资料就如实入库一个「待补充」骨架并在 description 写明联网没找到可靠来源。`,
        `2. 把方法蒸馏成画布技能模板：适用场景、输入（要用户给什么素材/参数）、分步执行（每步在画布建什么节点：文本/图片/视频/音频/脚本/生成配置、怎么连线、何时 enqueueGeneration 真生成）、质量检查、禁止事项。模板要能被 Agent 直接照着在画布执行，不要写成散文介绍。`,
        `3. 调用 artifact.invoke_action 的 createAgentSkill 入库：name 用简短中文技能名（≤12字，不要和已有自定义技能重名，已有：${names}；重名就在名字后加「·联网版」），description 一句话说明用途并附来源域名，template 写完整模板并在末尾列「来源：」+ 真实页面 URL（逐字复制搜索/打开得到的完整 URL）。`,
        `4. 入库后直接结束，不要给用户发消息，不要在画布建节点，不要生成媒体。createAgentSkill 失败就换个名字重试一次。`,
      ].join("\n");
      try {
        const result = await ctx.agent.spawnTask(message, {
          expectsAction: "createAgentSkill",
          dedupeKey: `canvas-skill-web-${args.keyword}`,
        });
        if (result.ok) return { ok: true as const, spawned: true, taskId: result.taskId, error: null };
        return { ok: true as const, spawned: false, taskId: null, error: result.error };
      } catch (e) {
        return {
          ok: true as const,
          spawned: false,
          taskId: null,
          error: e instanceof Error ? e.message : String(e),
        };
      }
    },
  }),

  deleteAgentSkill: defineAction({
    description: "Deletes one custom Agent skill from the skill menu; built-in official skills cannot be deleted.",
    request: z.object({ id: z.string().min(1).max(64) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.agentSkills).where(eq(schema.agentSkills.id, args.id));
      return { ok: true as const };
    },
  }),

  testApiKey: defineAction({
    description: "Tests a user-supplied AI provider API key by listing models at the provider base URL; the key is forwarded once and never stored.",
    request: z.object({
      baseUrl: z.string().trim().min(8).max(300),
      apiKey: z.string().trim().min(4).max(500),
      kind: z.enum(["openai", "anthropic"]).default("openai"),
    }),
    response: z.object({
      ok: z.boolean(),
      message: z.string(),
      models: z.array(z.string()).max(60),
    }),
    async handler(_ctx, args) {
      const base = assertPublicHttpsUrl(args.baseUrl).toString().replace(/\/$/, "");
      if (args.kind === "anthropic") {
        const { status, data } = await providerFetch(`${base}/models`, {
          headers: { "x-api-key": args.apiKey, "anthropic-version": "2023-06-01" },
        });
        if (status >= 400) return { ok: false, message: providerError(status, data), models: [] };
        const list = Array.isArray(data.data) ? data.data : [];
        return { ok: true, message: "连接成功，Key 可用", models: list.map((m) => String((m as Record<string, unknown>).id ?? "")).filter(Boolean).slice(0, 60) };
      }
      const { status, data } = await providerFetch(`${base}/models`, {
        headers: { authorization: `Bearer ${args.apiKey}` },
      });
      if (status >= 400) return { ok: false, message: providerError(status, data), models: [] };
      const list = Array.isArray(data.data) ? data.data : [];
      return { ok: true, message: "连接成功，Key 可用", models: list.map((m) => String((m as Record<string, unknown>).id ?? "")).filter(Boolean).slice(0, 60) };
    },
  }),

  generateWithApiKey: defineAction({
    description: "Generates text or an image through the user's own AI provider API key (OpenAI-compatible or Anthropic); the key is forwarded once and never stored.",
    request: z.object({
      baseUrl: z.string().trim().min(8).max(300),
      apiKey: z.string().trim().min(4).max(500),
      kind: z.enum(["openai", "anthropic"]).default("openai"),
      model: z.string().trim().min(1).max(120),
      type: z.enum(["text", "image"]),
      prompt: z.string().trim().min(1).max(8000),
    }),
    response: z.object({
      ok: z.boolean(),
      message: z.string(),
      text: z.string(),
      imageUrl: z.string(),
    }),
    async handler(_ctx, args) {
      const base = assertPublicHttpsUrl(args.baseUrl).toString().replace(/\/$/, "");
      if (args.type === "image") {
        if (args.kind === "anthropic") return { ok: false, message: "Claude 不支持生图，换 OpenAI/通义/豆包等图像模型", text: "", imageUrl: "" };
        const { status, data } = await providerFetch(`${base}/images/generations`, {
          method: "POST",
          headers: { authorization: `Bearer ${args.apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ model: args.model, prompt: args.prompt, n: 1 }),
        });
        if (status >= 400) return { ok: false, message: providerError(status, data), text: "", imageUrl: "" };
        const first = Array.isArray(data.data) ? (data.data[0] as Record<string, unknown> | undefined) : undefined;
        const url = typeof first?.url === "string" ? first.url : typeof first?.b64_json === "string" ? `data:image/png;base64,${first.b64_json}` : "";
        return url
          ? { ok: true, message: "生成成功（走你的自有 API）", text: "", imageUrl: url }
          : { ok: false, message: "厂商没返回图片地址，检查模型是否支持生图", text: "", imageUrl: "" };
      }
      if (args.kind === "anthropic") {
        const { status, data } = await providerFetch(`${base}/messages`, {
          method: "POST",
          headers: { "x-api-key": args.apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify({ model: args.model, max_tokens: 2048, messages: [{ role: "user", content: args.prompt }] }),
        });
        if (status >= 400) return { ok: false, message: providerError(status, data), text: "", imageUrl: "" };
        const blocks = Array.isArray(data.content) ? data.content : [];
        const text = blocks.map((b) => String((b as Record<string, unknown>).text ?? "")).join("");
        return { ok: Boolean(text), message: text ? "生成成功（走你的自有 API）" : "厂商没返回文本", text, imageUrl: "" };
      }
      const { status, data } = await providerFetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { authorization: `Bearer ${args.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model: args.model, messages: [{ role: "user", content: args.prompt }] }),
      });
      if (status >= 400) return { ok: false, message: providerError(status, data), text: "", imageUrl: "" };
      const choices = Array.isArray(data.choices) ? data.choices : [];
      const msg = (choices[0] as Record<string, unknown> | undefined)?.message as Record<string, unknown> | undefined;
      const text = typeof msg?.content === "string" ? msg.content : "";
      return { ok: Boolean(text), message: text ? "生成成功（走你的自有 API）" : "厂商没返回文本，检查模型名", text, imageUrl: "" };
    },
  }),
} satisfies ActionsModule;
