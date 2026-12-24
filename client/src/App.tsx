// Muse无限画布 — infinite AI creation canvas, media-first (v2).
//
// Interaction model: near-black dotted
// canvas, slim left icon rail, project menu top-left, zoom + minimap
// bottom-right, media nodes as big preview cards with the title above
// the card, a script node as an editable storyboard table, and —
// the core interaction — selecting a node pops a floating generator panel at
// the bottom center with a large prompt box (@ references, / slash
// templates), model/aspect/duration/count params and a 生成 button.
// 生成 runs inside the canvas: it enqueues a generation job on the
// server, which spawns a background agent task that generates the
// media and writes it back onto the node. The client polls job
// status and merges results in place — no copy-to-chat step.

import {
Suspense,
lazy,
useCallback,
useEffect,
useMemo,
useRef,
useState,
type PointerEvent as ReactPointerEvent,
type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useMuseBackHandler } from "./backNav";
import { actionFields } from "./standalone/fields";
import { bytesToBase64, fileToBase64 } from "./standalone/client";
import { ActionError, getMuseConnectionMode } from "./standalone/backend";
import {
  conciseGenerationError,
  mergeJobsIntoNodes,
  reapDisconnectedGeneratingNodes,
  reapStaleGeneratingNodes,
  serverGenerationSnapshotIsStale,
  type MergeJobLike,
} from "./standalone/jobMerge";
import {
  externalizeLargeMediaInNodes,
  externalizeMediaUrl,
  isIdbMediaRef,
  persistBlobToIdb,
  resolveMediaUrl,
} from "./standalone/mediaStore";
import {
  applyDanglingLocalRefMarks,
  findDanglingLocalRefs,
  LOCAL_REF_INVALID_TEXT,
} from "./standalone/refImages";
import {
  DRAG_TAP_SLOP,
  isCleanNodeTap,
  isPinchEnd,
  isPinchStart,
  pointerCancelDecision,
  shouldPreventCanvasTouchMove,
} from "./standalone/gestureGuard";
import {
  apiOnlyDirectMessage,
  assertDirectModelRunnable,
  DIRECT_API_ONLY_HINT,
  isApiOnlyMuseModel,
  modelDisplayLabel,
  normalizeModelForNodeType,
  resolveMuseModelRoute,
} from "./standalone/modelRouting";
import { recheckStalledDirectTasksOnce } from "./standalone/museDirect";
import { MediaAudio, MediaImg, MediaLink, MediaVideo, useMediaSrc } from "./standalone/mediaView";
import {
  ackDirectCanvasOps,
  listPendingDirectCanvasOps,
  type DirectCanvasOp,
} from "./standalone/directCanvas";
import {
  CANVAS_BUILT_AUTOCLOSE_DELAY_MS,
  canvasBuiltToastText,
  createCanvasBuiltAutoCloser,
  type CanvasBuiltAutoCloser,
} from "./standalone/canvasBuiltAutoClose";
import {
  AUTOPILOT_EVENT,
  autopilotFailedNodeIds,
  autopilotStageLabel,
  formatAutopilotProgress,
  getAutopilotState,
  markAutopilotBlocked,
  markAutopilotOrphanRetry,
  markAutopilotTriggered,
  planAutopilotTick,
  registerAutopilotRun,
  retryAutopilotNodes,
  runIdOfAutopilotNode,
  setAutopilotEnabled,
  type AutopilotCanvasState,
} from "./standalone/directAutopilot";
import { edgeAccentColor, edgeCoreWidth, edgeIsActive } from "./standalone/edgeStyle";
import {
  AV_AUDIO_OFFSET_MAX_MS,
  AV_AUDIO_OFFSET_MIN_MS,
  MasterClockSync,
  buildAvPacing,
  clampAudioOffsetMs,
  computeFitRate,
  extractPairedShotDialogue,
  formatAudioOffsetMs,
  type AvPacing,
} from "./standalone/avSync";
import { computeKeepAliveState } from "./standalone/keepAlive";
import { openMuseLogin, getCachedMuseAuth, subscribeMuseAuth } from "./standalone/museClient";
import {
  GlassMenu,
  GlassMenuActions,
  GlassMenuHeading,
  GlassMenuItem,
  GlassMenuPopup,
  GlassMenuSeparator,
  GlassMenuTrigger,
  GlassSegmented,
  GlassSegmentedItem,
} from "./liquidGlass";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { AgentPanel, type AgentAttachment, type AgentSignal } from "./agentPanel";
import { SkillCenter } from "./skillCenter";
import {
  ComparePanel,
  FiveStageTiming,
  PlanTablePanel,
  RefSemanticsEditor,
  batchDownloadNodes,
  estimateQuotaBatch,
  estimateQuotaLabel,
  planKindLabel,
  refSemanticsSummary,
  type PlanRow,
} from "./liveReplica";
import {
COMMERCE_OUTPUT_META,
PowerToolsPanel,
type BenchmarkOptions,
type CommerceOptions,
type CommerceRefImage,
type CommerceRefRole,
type PowerAspect,
type PowerToolKind,
} from "./powerTools";
import { VoiceInputButton } from "./voiceInput";
import {
ArtTextPanel,
artTextCategoryMeta,
artTextStyleRecipe,
buildArtTextPrompt,
buildHeadLockPrompt,
HEAD_LOCK_MAX,
type ArtTextOptions,
type HeadLockOptions,
} from "./artText";
import {
TimelineDock,
fineCutPlan,
formatSeconds,
loadDeskMode,
saveDeskMode,
type DeskMode,
type TimelineClip,
} from "./directorDesk";
import { StudioPanel } from "./studioPanel";
import { closeOpenGlassSelect } from "./GlassSelect";
import { VideoReplicaModal } from "./VideoReplicaModal";
import {
  PoseAtlasModal,
  type PoseAtlasComposeRequest,
  type PoseAtlasPick,
} from "./PoseAtlasModal";
import {
  buildReplicaNodeSpecs,
  type ReplicaBuildPayload,
} from "./standalone/videoReplica";
import { MusicMvPanel } from "./musicMv";
import {
DramaMasterPanel,
EcommerceMasterPanel,
SUITE_PART_META,
type EcommerceMasterOptions,
type SuitePart,
} from "./masters";
import {
PublishCenter,
SUPPORTED_PLATFORM_IDS,
platformName,
type PublishItem,
} from "./publishCenter";
const ApiKeysPanel = lazy(() => import("./apiKeys").then((m) => ({ default: m.ApiKeysPanel })));
import { hardReopenCanvas } from "./reopen";
import { TIER_LABEL, TIER_LAYOUT, tierForWidth } from "./adaptive";
import {
FLOW_STEPS,
InspirationLibrary,
PERMISSION_META,
loadPermission,
savePermission,
type Inspiration,
type PermissionLevel,
} from "./creationFlow";
import {
IconArrowLeft,
IconAsset,
IconBot,
IconBulb,
IconCart,
IconCompose,
IconFolder,
IconGauge,
IconTemplate,
IconAudio,
IconBolt,
IconCharacter,
IconCheck,
IconChevronDown,
IconChevronUp,
IconClapper,
IconCopy,
IconDownload,
IconEraser,
IconFilm,
IconFit,
IconGroup,
IconHistory, IconImage,
IconChat,
IconLayout,
IconLayers,
IconLink,
IconListManage,
IconLock,
IconTarget,
IconUnlock,
IconExpand,
IconMenu,
IconMore,
IconMusic,
IconMinus,
IconPause,
IconPlay,
IconPencil,
IconPlus,
IconRedo,
IconScript,
IconStop,
IconSearch,
IconSliders,
IconSparkles,
IconText,
IconTrash,
IconUndo,
IconUpload,
IconVideo,
IconVolume,
IconVolumeMute,
IconWand,
IconWorkflow,
IconX,
} from "./icons";

const FIELDS = actionFields<typeof Actions>();

type CanvasData = ApiResponse<typeof api, "getCanvas">;
type CanvasNode = CanvasData["nodes"][number];
type CanvasEdge = Omit<CanvasData["edges"][number], "kind"> & {
  kind?: "" | "person-swap" | "product-swap";
};
type CanvasGroup = CanvasData["groups"][number];
type Template = CanvasData["templates"][number];
type HistoryItem = CanvasData["history"][number];
type GenJob = ApiResponse<typeof api, "generationStatus">["jobs"][number];
type GenerationUsage = ApiResponse<typeof api, "generationUsage">;
type Shot = CanvasNode["shots"][number];
type NodeType = CanvasNode["type"];
type NodeStatus = CanvasNode["status"];
type Aspect = CanvasNode["aspect"];
type Viewport = { x: number; y: number; k: number };

const MIN_K = 0.12;
const MAX_K = 2.5;
const TITLE_H = 28;
const RAIL_W = 56;
// Canvas-first on every width (phone app shell removed 2026-12-17,
// user: 不好操作): the left icon rail is always present, so framing
// math always reserves RAIL_W for it.

const TYPE_META: Record<
  NodeType,
  {
    label: string;
    color: string;
    icon: (props: { size?: number }) => ReactNode;
    defaultTitle: string;
    placeholder: string;
    media: boolean;
    model: string;
  }
> = {
  script: {
    label: "脚本",
    color: "#34d399",
    icon: IconScript,
    defaultTitle: "故事脚本",
    placeholder: "写一句话故事梗概，点「生成分镜表」直接拆成分镜：镜号、时长、景别、画面提示词、台词…",
    media: false,
    model: "Muse 脚本",
  },
  text: {
    label: "文本",
    color: "#38bdf8",
    icon: IconText,
    defaultTitle: "文本",
    placeholder: "写提示词、剧本、台词或任何文本…输入 @ 引用其他节点，输入 / 唤起快捷模板",
    media: false,
    model: "Muse 文本",
  },
  image: {
    label: "图片",
    color: "#a78bfa",
    icon: IconImage,
    defaultTitle: "图片",
    placeholder: "描述想要的画面：主体、场景、光线、风格…输入 @ 引用角色/参考图节点，输入 / 唤起九宫格、三视图等模板",
    media: true,
    // v0.14.7: Meta's latest image model (Muse Image 2, up to 10 reference images).
    model: "muse-image-2.0",
  },
  video: {
    label: "视频",
    color: "#fb7185",
    icon: IconVideo,
    defaultTitle: "视频",
    placeholder: "描述镜头运动、动作和节奏…输入 @ 引用首帧图节点，输入 / 唤起运镜模板",
    media: true,
    model: "muse-video-2.0",
  },
  compose: {
    label: "视频合成",
    color: "#22d3ee",
    icon: IconCompose,
    defaultTitle: "视频合成",
    placeholder: "合成说明（可不写）：配音/BGM 怎么混…片段顺序、裁剪、转场在下方「选段合成」里排，保存后点「合成并导出」拼成片",
    media: true,
    // v0.13.8: latest Muse Video 2 (muse-video-2.0) is the default video model.
    model: "muse-video-2.0",
  },
  audio: {
    label: "音频",
    color: "#fbbf24",
    icon: IconAudio,
    defaultTitle: "音频",
    placeholder: "描述配音台词、音色或 BGM 风格…",
    media: true,
    model: "Muse Audio",
  },
  config: {
    label: "生成配置",
    color: "#e879f9",
    icon: IconSliders,
    defaultTitle: "生成配置",
    placeholder: "补充提示词（可不写）：和上游连入的提示词、参考图一起组装后生成…",
    media: false,
    model: "muse-image-2.0",
  },
  sequence: {
    label: "序列",
    color: "#f97316",
    icon: IconFilm,
    defaultTitle: "序列",
    placeholder: "序列说明（可不写）：镜头顺序、转场、节奏…把视频镜头连到这个节点左侧排序，点「入时间线」拼成片",
    media: false,
    model: "Muse Video",
  },
};

// 生成配置 hub: the four generation kinds on its card tabs, each
// with its real Muse model (never a third-party model name).
type GenKind = CanvasNode["genKind"];
const GEN_KIND_META: Record<GenKind, { label: string; model: string }> = {
  image: { label: "生图", model: "muse-image-2.0" },
  text: { label: "文本", model: "Muse 文本" },
  video: { label: "视频", model: "muse-video-2.0" },
  audio: { label: "音频", model: "Muse Audio" },
};
const GEN_KINDS: GenKind[] = ["image", "text", "video", "audio"];

// v0.11.6: Muse Video 2 (muse-video-2.0) — 4–30s synchronized audio-video model.
// 720p / 24fps / H.264 + synchronized AAC audio; ratios 9:16 16:9 3:4 4:3 1:1 21:9.
const MUSE_VIDEO2_MODEL_ID = "muse-video-2.0";
const MUSE_VIDEO2_MODEL_LABEL = "Muse Video 2（30s 音画同步）";
// v0.14.7: Meta's latest Dec 16, 2026 image model — Muse Image 2.
const MUSE_IMAGE2_MODEL_ID = "muse-image-2.0";
const MUSE_IMAGE2_MODEL_LABEL = "Muse Image 2";
const VIDEO_DURATION_MIN = 4;
const VIDEO_DURATION_MAX = 30;
const VIDEO_DURATION_OPTIONS = [5, 10, 15, 20, 30];
const VIDEO_RATIOS = ["9:16", "16:9", "3:4", "4:3", "1:1", "21:9"] as const;

/** Model choices for a node/card: video & compose offer Muse Video 2 first + classic Muse Video. */
function modelChoicesFor(kind: string, fallbackModel: string): string[] {
  if (kind === "video" || kind === "compose") return ["智能模型", MUSE_VIDEO2_MODEL_ID, "Muse Video"];
  // v0.14.14: Muse Image 1 is an official chat-runnable model — honor it.
  if (kind === "image") return ["智能模型", MUSE_IMAGE2_MODEL_ID, "muse-image-1.0"];
  // v0.14.14: reasoning/script models route to script/text nodes.
  if (kind === "script" || kind === "text") {
    return ["智能模型", fallbackModel, "muse-wonder-1.0", "muse-spark-1.3", "muse-ember-1.1"];
  }
  return ["智能模型", fallbackModel];
}

/** Human label for the stored model value (value itself stays stable). */
function modelLabelFor(value: string): string {
  if (value === MUSE_VIDEO2_MODEL_ID) return MUSE_VIDEO2_MODEL_LABEL;
  if (value === "Muse Video") return "Muse Video（经典）";
  const route = resolveMuseModelRoute(value);
  if (route) {
    return route.directSupported ? `${route.label}（${route.id}）` : `${route.label}（${DIRECT_API_ONLY_HINT}）`;
  }
  if (value === MUSE_IMAGE2_MODEL_ID || value === "Muse Image" || value === "muse-image-1.0") {
    return MUSE_IMAGE2_MODEL_LABEL;
  }
  return modelDisplayLabel(value) || value;
}

/** Resolve a stored genModel to one of the offered choices (legacy values keep working). */
function resolveGenModel(kind: string, raw: string | undefined, fallbackModel: string): string {
  // v0.14.14: API-only official endpoints are preserved so generation can
  // refuse honestly with the exact hint instead of silently running another
  // model. Explicit muse-image-1.0 stays Muse Image 1; legacy plain "Muse
  // Image" still upgrades to Muse Image 2.
  const check = assertDirectModelRunnable(raw);
  if (!check.ok) return check.modelValue;
  if (kind === "image" && raw === "Muse Image") return MUSE_IMAGE2_MODEL_ID;
  return normalizeModelForNodeType(kind, raw, fallbackModel);
}

/** 4–30 whole seconds for Muse Video 2. */
function clampVideoDuration(value: unknown): number {
  const n = typeof value === "number" ? Math.round(value) : Number(value);
  if (!Number.isFinite(n)) return 10;
  return Math.min(VIDEO_DURATION_MAX, Math.max(VIDEO_DURATION_MIN, n));
}

/** Quick chips 5/10/15/20/30s, plus the current custom value if it sits between. */
function videoDurationChoices(current: number): number[] {
  const list = [...VIDEO_DURATION_OPTIONS];
  if (Number.isFinite(current) && current >= VIDEO_DURATION_MIN && current <= VIDEO_DURATION_MAX && !list.includes(current)) {
    list.push(current);
    list.sort((a, b) => a - b);
  }
  return list;
}

// 参考图上限： a generation may feed at most 10 reference images.
// The generator panel and 生成配置 card show x/10, warn in red and
// block 生成 past the cap; the server enforces the same on enqueue.
const REF_IMAGE_LIMIT = 10;

// Remembered generation defaults （模型/分辨率/时长记住默认）:
// whatever the user last picked in the generator panel or on a
// 生成配置 card becomes the default for new nodes on this device.
// Video defaults: 720P, 10s (5/10/15s tiers).
type GenPrefs = {
  modelByKind: Record<string, string>;
  videoResolution: "720p" | "1080p";
  videoDuration: number;
  imageResolution: string;
  audioDuration: number;
};
const GEN_PREFS_KEY = "muse-canvas-gen-prefs-v1";
function loadGenPrefs(): GenPrefs {
  const fallback: GenPrefs = {
    modelByKind: {},
    videoResolution: "720p",
    videoDuration: 10,
    imageResolution: "2K",
    audioDuration: 10,
  };
  try {
    const raw = localStorage.getItem(GEN_PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<GenPrefs>;
    return {
      modelByKind:
        parsed.modelByKind && typeof parsed.modelByKind === "object"
          ? parsed.modelByKind
          : {},
      videoResolution: parsed.videoResolution === "1080p" ? "1080p" : "720p",
      videoDuration:
        Number.isInteger(parsed.videoDuration) &&
        (parsed.videoDuration as number) >= VIDEO_DURATION_MIN &&
        (parsed.videoDuration as number) <= VIDEO_DURATION_MAX
          ? (parsed.videoDuration as number)
          : 10,
      imageResolution: ["1K", "2K", "4K"].includes(parsed.imageResolution ?? "")
        ? (parsed.imageResolution as string)
        : "2K",
      audioDuration: [5, 10, 15].includes(parsed.audioDuration ?? 0)
        ? (parsed.audioDuration as number)
        : 10,
    };
  } catch {
    return fallback;
  }
}
function rememberGenPrefs(patch: Partial<GenPrefs>): void {
  try {
    localStorage.setItem(
      GEN_PREFS_KEY,
      JSON.stringify({ ...loadGenPrefs(), ...patch }),
    );
  } catch {
    /* storage unavailable: defaults just stay at 720P/10s */
  }
}
function rememberGenModel(kind: string, model: string): void {
  const prefs = loadGenPrefs();
  rememberGenPrefs({
    modelByKind: { ...prefs.modelByKind, [kind]: model },
  });
}

const TYPE_ORDER: NodeType[] = ["text", "image", "video", "audio", "script", "config", "sequence", "compose"];
const ASPECTS: Aspect[] = [...VIDEO_RATIOS, "4:5"];

const STATUS_META: Record<NodeStatus, { label: string; color: string }> = {
  draft: { label: "草稿", color: "#9a9aa5" },
  pending: { label: "待生成", color: "#fbbf24" },
  generating: { label: "生成中", color: "#22d3ee" },
  done: { label: "已完成", color: "#34d399" },
  failed: { label: "生成失败", color: "#fb7185" },
};

// 短剧工作室 review states shown on studio nodes.
type ReviewState = CanvasNode["review"];
const REVIEW_META: Record<Exclude<ReviewState, "none">, { label: string; color: string }> = {
  pending: { label: "待确认", color: "#fbbf24" },
  confirmed: { label: "已确认", color: "#34d399" },
  discarded: { label: "已弃用", color: "#fb7185" },
};

const STUDIO_ROLE_LABEL: Record<string, string> = {
  outline: "剧本",
  character: "角色卡",
  scene: "场景",
  prop: "道具",
  "episode-script": "分镜表",
  "storyboard-frame": "分镜图",
  "shot-video": "镜头",
  dubbing: "配音",
  timeline: "时间线",
  doctor: "剧本医生",
};

// 三视图 → 分镜图 → 镜头视频 chain: what role a node plays as a
// generation reference. Mirrors the server's referenceRoleOf so the
// job record, node chips and warnings all agree.
function referenceRoleOf(node: CanvasNode): string {
  // 对标反推源 (mirrors the server): analysis role wins over the
  // reference-video mark so reverse-engineering never mimics motion.
  if (/^对标视频/.test(node.title) && (node.type === "video" || node.type === "compose"))
    return "benchmark-video";
  // 参考视频生视频： explicitly marked video nodes travel as
  // reference-video references (mirrors the server).
  if (node.referenceVideo && (node.type === "video" || node.type === "compose"))
    return "reference-video";
  if (node.studioRole === "storyboard-frame" || /分镜图/.test(node.title))
    return "storyboard-frame";
  if (node.studioRole === "character" || /三视图|四视图|角色卡/.test(node.title))
    return "character-three-view";
  if (node.studioRole === "scene" || /^场景[-·]/.test(node.title)) return "scene";
  if (node.studioRole === "prop" || /^道具[-·]/.test(node.title)) return "prop";
  // 工具箱一键入口 (mirrors the server): style-replica reference
  // image and voice-clone sample travel with explicit roles.
  if (/风格参考/.test(node.title) && node.type === "image") return "style-reference";
  // 锁头图批量： the head image locks the whole design, only the
  // wording changes (mirrors the server).
  if (/^头图锁定/.test(node.title) && node.type === "image") return "head-lock";
  if (/声音样本/.test(node.title) && node.type === "audio") return "voice-sample";
  // 电商工坊多参参考图 (mirrors the server): 主图 locks the whole
  // product appearance, 细节 locks material/structure, 场景 is
  // atmosphere only. The pure-text 商品定版图 is the main lock.
  if (/^商品参考·主图/.test(node.title) && node.type === "image") return "product-main";
  if (/^商品定版图/.test(node.title) && node.type === "image") return "product-main";
  if (/^商品参考·细节/.test(node.title) && node.type === "image") return "product-detail";
  if (/^商品参考·场景/.test(node.title) && node.type === "image") return "product-scene";
  return "";
}

function referenceRoleRank(role: string): number {
  return role === "storyboard-frame"
    ? 0
    : role === "character-three-view"
      ? 1
      : role === "scene"
        ? 2
        : role === "prop"
          ? 3
          : role === "head-lock"
            ? 4
            : role === "product-main"
              ? 5
              : role === "product-detail"
                ? 6
                : role === "product-scene"
                  ? 7
                  : role === "style-reference" || role === "voice-sample"
                    ? 8
                    : role === "benchmark-video"
                      ? 9
                      : role === "reference-video"
                        ? 10
                        : 11;
}

/* ------------------------------------------------------------------ */
/* 选段合成方案 (compose edit plan)                                     */
/*                                                                    */
/* The compose node's content carries the user's clip plan as        */
/* human-readable lines — order, per-clip trim and the transition   */
/* into the next clip — so it autosaves with the canvas, shows in   */
/* the prompt box, and rides into the merge job's prompt where the  */
/* background agent applies it with ffmpeg (trim + xfade). The      */
/* node id in each line is the authority; titles are for humans.    */
/* ------------------------------------------------------------------ */

type ClipEdit = {
  nodeId: string;
  trimStart: number;
  // null = 取到片段结尾.
  trimEnd: number | null;
  transition: string;
  // v0.11.0: 音画偏移（毫秒，-2000..+2000，正数=配音比画面晚开始）.
  audioOffsetMs: number;
};

const TRANSITIONS = ["硬切", "叠化", "淡入淡出", "闪白", "左滑", "右滑"] as const;

const EDIT_PLAN_LINE =
  /^片段「.*?」\(id:([^)]+)\)\s*裁剪\s*([\d.]+)-([\d.]+|结尾)s\s*转场：(\S+?)(?:\s*音画偏移：([+-]?\d+)ms)?\s*$/;

function parseEditPlan(content: string): ClipEdit[] {
  const edits: ClipEdit[] = [];
  for (const line of content.split("\n")) {
    const match = line.trim().match(EDIT_PLAN_LINE);
    if (!match) continue;
    const [, nodeId, startRaw, endRaw, transition, offsetRaw] = match;
    if (!nodeId) continue;
    edits.push({
      nodeId,
      trimStart: Math.max(0, Number(startRaw) || 0),
      trimEnd: endRaw === "结尾" ? null : Math.max(0, Number(endRaw) || 0),
      transition: (TRANSITIONS as readonly string[]).includes(transition ?? "")
        ? (transition as string)
        : "硬切",
      audioOffsetMs: clampAudioOffsetMs(offsetRaw ?? 0),
    });
  }
  return edits;
}

function formatEditPlan(
  content: string,
  clips: CanvasNode[],
  edits: Array<{
    nodeId: string;
    trimStart: number;
    trimEnd: number | null;
    transition: string;
    audioOffsetMs?: number;
  }>,
): string {
  const byId = new Map(clips.map((c) => [c.id, c]));
  // Keep the user's own note lines; drop the previous plan block.
  const noteLines = content
    .split("\n")
    .filter((line) => !EDIT_PLAN_LINE.test(line.trim()) && line.trim() !== "【选段合成方案】")
    .join("\n")
    .trim();
  const planLines = edits
    .filter((edit) => byId.has(edit.nodeId))
    .map((edit) => {
      const clip = byId.get(edit.nodeId);
      const end = edit.trimEnd === null ? "结尾" : edit.trimEnd.toFixed(1);
      const offset = edit.audioOffsetMs
        ? ` 音画偏移：${formatAudioOffsetMs(edit.audioOffsetMs)}`
        : "";
      return `片段「${clip?.title ?? edit.nodeId}」(id:${edit.nodeId}) 裁剪 ${edit.trimStart.toFixed(1)}-${end}s 转场：${edit.transition}${offset}`;
    });
  return [noteLines, "【选段合成方案】", ...planLines]
    .filter(Boolean)
    .join("\n")
    .slice(0, 20000);
}

/* ------------------------------------------------------------------ */
/* 剪辑台时间轴来源 (timeline dock clip source)                        */
/*                                                                    */
/* Priority: selected sequence → selected/first compose node's      */
/* wired clips (saved 选段方案 order first, then sequence order,     */
/* then title) → every generated video shot on the canvas.           */
/* Benchmark/reference videos never enter the timeline.              */
/* ------------------------------------------------------------------ */

function timelineSource(
  nodes: CanvasNode[],
  edges: CanvasEdge[],
  selectedId: string | null,
): { compose: CanvasNode | null; clips: CanvasNode[]; sourceLabel: string } {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const selected = selectedId ? byId.get(selectedId) : undefined;
  const isClip = (n: CanvasNode) => n.type === "video" || n.type === "compose";
  const sortByTitle = (a: CanvasNode, b: CanvasNode) =>
    a.title.localeCompare(b.title, "zh-CN", { numeric: true });

  if (selected?.type === "sequence") {
    const listed = selected.sequenceIds
      .map((id) => byId.get(id))
      .filter((n): n is CanvasNode => n !== undefined && isClip(n));
    const listedIds = new Set(listed.map((n) => n.id));
    const wired = edges
      .filter((e) => e.to === selected.id && !listedIds.has(e.from))
      .map((e) => byId.get(e.from))
      .filter((n): n is CanvasNode => n !== undefined && isClip(n));
    const compose =
      edges
        .filter((e) => e.from === selected.id)
        .map((e) => byId.get(e.to))
        .find((n): n is CanvasNode => n !== undefined && n.type === "compose") ??
      nodes.find((n) => n.type === "compose") ??
      null;
    return {
      compose,
      clips: [...listed, ...wired],
      sourceLabel: `来自序列「${selected.title}」`,
    };
  }

  const compose =
    selected?.type === "compose"
      ? selected
      : (nodes.find((n) => n.type === "compose") ??
        nodes.find((n) => n.studioRole === "timeline") ??
        null);
  if (compose) {
    const upstream = edges
      .filter((e) => e.to === compose.id)
      .map((e) => byId.get(e.from))
      .filter((n): n is CanvasNode => n !== undefined);
    const planOrder = new Map(
      parseEditPlan(compose.content).map((edit, i) => [edit.nodeId, i]),
    );
    const seq = upstream.find((n) => n.type === "sequence");
    const seqOrder = new Map((seq?.sequenceIds ?? []).map((id, i) => [id, i]));
    const clips = upstream
      .filter(isClip)
      .sort((a, b) =>
        planOrder.has(a.id) || planOrder.has(b.id)
          ? (planOrder.get(a.id) ?? 999) - (planOrder.get(b.id) ?? 999)
          : seqOrder.has(a.id) || seqOrder.has(b.id)
            ? (seqOrder.get(a.id) ?? 999) - (seqOrder.get(b.id) ?? 999)
            : sortByTitle(a, b),
      );
    if (clips.length) {
      return { compose, clips, sourceLabel: `来自「${compose.title}」连入片段` };
    }
  }

  const shots = nodes
    .filter(
      (n) =>
        n.type === "video" &&
        n.mediaUrl &&
        !n.mediaUrl.startsWith("blob:") &&
        referenceRoleOf(n) !== "benchmark-video" &&
        !n.referenceVideo,
    )
    .sort(sortByTitle)
    .slice(0, 30);
  return { compose, clips: shots, sourceLabel: "画布视频镜头" };
}

// 角色卡-林晚 → 林晚；场景-林家老屋 → 林家老屋 (for matching a shot's
// 出场 assets by name in its visual/dialogue text).
function assetNameOf(node: CanvasNode): string {
  const match = node.title.match(/^(?:角色卡|场景|道具)[-·](.+)$/);
  return (match?.[1] ?? node.title).trim();
}

function shotNoOf(node: CanvasNode): number {
  const match = node.title.match(/镜\s*(\d+)/);
  return match ? Number(match[1]) : 0;
}

function bumpVersion(version: string): string {
  const match = version.match(/R(\d+)/i);
  const next = (match ? Number(match[1]) : 1) + 1;
  return `R${String(next).padStart(2, "0")}`;
}

const SLASH_TEMPLATES: Array<{ name: string; desc: string; text: string }> = [
  {
    name: "多机位九宫格",
    desc: "同一场景 9 个机位拼成一张图",
    text: "多机位九宫格：同一场景、同一主体，9 个不同机位（全景、特写、俯拍、仰拍、侧面、背面、过肩、主观视角、远景）拼成 3×3 网格，画面风格与光线保持一致",
  },
  {
    name: "角色三视图",
    desc: "正面 / 侧面 / 背面设定图",
    text: "角色三视图：同一角色正面、侧面、背面全身站立并排，纯色背景，服装、发型、体型完全一致，角色设定图风格",
  },
  {
    name: "剧情推演四宫格",
    desc: "一个动作的四个阶段",
    text: "剧情推演四宫格：同一角色同一场景，按时间顺序画出动作的四个阶段（起始、发展、高潮、收尾）拼成 2×2 网格，人物与服装保持一致",
  },
  {
    name: "光影校正",
    desc: "主光方向与氛围光",
    text: "光影校正：主光从左前方 45° 打入，面部保留柔和阴影层次，背景加一层氛围轮廓光，整体电影感布光，避免死黑和过曝",
  },
];

let uidCounter = 0;
function uid(): string {
  uidCounter += 1;
  return `${Date.now().toString(36)}-${uidCounter.toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function nodeScale(node: CanvasNode): number {
  return clamp(node.scale ?? 1, 0.35, 2.5);
}
function baseNodeW(node: CanvasNode): number {
  if (node.type === "sequence") return 360;
  if (node.type === "config") return 340;
  if (node.type === "script") return 420;
  if (node.type === "compose") return 340;
  if (node.type === "text") return 300;
  if (node.type === "audio") return 320;
  if (node.aspect === "9:16") return 240;
  if (node.aspect === "3:4") return 270;
  if (node.aspect === "4:5") return 280;
  if (node.aspect === "1:1") return 300;
  if (node.aspect === "4:3") return 320;
  return 340;
}

function nodeW(node: CanvasNode): number {
  return Math.round(baseNodeW(node) * nodeScale(node));
}

function shotRowH(shot: Shot): number {
  const lines = Math.max(
    Math.ceil(shot.visual.length / 6.5),
    Math.ceil(shot.dialogue.length / 6.5),
    1,
  );
  return Math.max(52, 30 + Math.min(lines, 5) * 23);
}

// Timeline strip height inside a compose node (ruler + clip blocks).
const COMPOSE_STRIP_H = 56;

// 生成配置 card fixed height: kind tabs + input counts + supplement
// prompt + model/params row + 开始生成 button. Fixed rows take ~304px,
// so 384 leaves the supplement textarea ~80px (status line included).
const CONFIG_CARD_H = 384;

function cardH(node: CanvasNode): number {
  if (node.type === "sequence")
    return clamp(118 + Math.max(1, node.sequenceIds.length) * 42, 196, 430);
  if (node.type === "config") return CONFIG_CARD_H;
  if (node.type === "compose") {
    const preview =
      node.aspect === "9:16" ? 380 : node.aspect === "3:4" || node.aspect === "4:5" ? 350 : node.aspect === "1:1" ? 300 : node.aspect === "4:3" ? 240 : 191;
    return preview + COMPOSE_STRIP_H;
  }
  if (node.type === "image" || node.type === "video") {
    const w = baseNodeW(node);
    if (node.aspect === "16:9") return Math.round((w * 9) / 16);
    if (node.aspect === "4:3") return Math.round((w * 3) / 4);
    if (node.aspect === "9:16") return 380;
    if (node.aspect === "3:4" || node.aspect === "4:5") return 350;
    return w;
  }
  if (node.type === "audio") return 104;
  if (node.type === "script") return 42 + (node.shots.length ? node.shots.reduce((sum, shot) => sum + shotRowH(shot), 0) : 46) + 54;
  const lines = Math.ceil((node.content.length || 12) / 17) + node.content.split("\n").length - 1;
  return clamp(56 + lines * 23, 118, 280);
}

function nodeHeight(node: CanvasNode): number {
  const caption =
    TYPE_META[node.type].media && node.type !== "compose" && node.content.trim() ? 36 : 0;
  const reviewBar = node.review !== "none" ? 42 : 0;
  const refBar =
    node.studioRole === "storyboard-frame" || node.studioRole === "shot-video" ? 36 : 0;
  const composeBar = node.type === "compose" ? 46 : 0;
  // 样片/正片 action bar under image/video cards.
  const stageBar = node.type === "image" || node.type === "video" ? 42 : 0;
  return Math.round(
    (TITLE_H + cardH(node) + caption + reviewBar + composeBar + refBar + stageBar) *
      nodeScale(node),
  );
}

function portY(node: CanvasNode): number {
  return (TITLE_H + cardH(node) / 2) * nodeScale(node);
}

function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const bend = Math.max(48, Math.abs(x2 - x1) / 2);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
}


function blankNode(type: NodeType, x: number, y: number, patch?: Partial<CanvasNode>): CanvasNode {
  const prefs = loadGenPrefs();
  return {
    id: uid(),
    type,
    title: TYPE_META[type].defaultTitle,
    content: "",
    mediaUrl: "",
    posterUrl: "",
    thumbUrl: "",
    status: "draft",
    x,
    y,
    aspect: "16:9",
    // Remembered defaults: video 10s (5/10/15 tiers), audio ditto.
    duration: type === "audio" ? prefs.audioDuration : prefs.videoDuration,
    count: 1,
    // Video/compose default 720P; image/config remembered clarity.
    resolution:
      type === "video" || type === "compose"
        ? prefs.videoResolution
        : prefs.imageResolution,
    groupId: null,
    shots: type === "script" ? [{ id: uid(), no: "1", duration: "4s", shot: "全景", visual: "", dialogue: "" }] : [],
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
    // Remembered model for this kind ("" = the kind's Muse model).
    genModel: prefs.modelByKind[type === "config" ? "image" : type] ?? "",
    sequenceIds: [],
    genStage: "none",
    sampleNodeId: "",
    locked: false,
    scale: 1,
    refSemantics: {
      product: true,
      person: true,
      scene: true,
      composition: true,
      action: true,
      weights: { product: 100, person: 100, scene: 80, composition: 80, action: 80 },
    },
    versions: [],
    ...patch,
  };
}

function formatElapsed(startedAt: string | null, now: number): string {
  if (!startedAt) return "";
  const secs = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  const m = Math.floor(secs / 60);
  const rest = secs % 60;
  return m > 0 ? `已等 ${m} 分 ${String(rest).padStart(2, "0")} 秒` : `已等 ${rest} 秒`;
}

/** v0.9.7: honest live note from a direct job (e.g. 「Muse 已开始生成，正在等待文件返回…」). */
function jobProgressNote(job: GenJob | null): string {
  if (!job) return "";
  const p = (job as unknown as { progress?: unknown }).progress;
  return typeof p === "string" ? p.trim() : "";
}

/* ------------------------------------------------------------------ */
/* 生成配置 hub: input counts + assembled prompt                        */
/*                                                                    */
/* Upstream nodes wired into the hub are its inputs: text/script     */
/* nodes are 提示词， image nodes 参考图， video/compose 参考视频，    */
/* audio 参考音频. 开始生成 assembles upstream prompt text + the     */
/* hub's supplement + @reference expansion into one prompt and       */
/* enqueues real generation into a downstream target node.           */
/* ------------------------------------------------------------------ */

function configInputCounts(parents: CanvasNode[]): {
  prompts: number;
  images: number;
  videos: number;
  audios: number;
} {
  return {
    prompts: parents.filter((n) => n.type === "text" || n.type === "script" || n.type === "config").length,
    images: parents.filter((n) => n.type === "image").length,
    videos: parents.filter((n) => n.type === "video" || n.type === "compose").length,
    audios: parents.filter((n) => n.type === "audio").length,
  };
}

function assembleConfigPrompt(
  node: CanvasNode,
  parents: CanvasNode[],
  allNodes: CanvasNode[],
): { prompt: string; referenceNodes: CanvasNode[] } {
  const promptParents = parents.filter(
    (n) => n.type === "text" || n.type === "script" || n.type === "config",
  );
  const mediaParents = parents.filter(
    (n) => n.type === "image" || n.type === "video" || n.type === "compose" || n.type === "audio",
  );
  const parentText = (n: CanvasNode): string => {
    if (n.type === "script" && n.shots.length) {
      const shots = n.shots
        .map((shot) => `镜${shot.no} ${shot.duration} ${shot.shot}：${shot.visual}${shot.dialogue ? `｜台词：${shot.dialogue}` : ""}`)
        .join("\n");
      return [n.content.trim(), shots].filter(Boolean).join("\n");
    }
    return n.content.trim();
  };
  const supplement = node.content.trim();
  const scanText = [supplement, ...promptParents.map(parentText)].join("\n");
  const parentIds = new Set(parents.map((n) => n.id));
  const refs = allNodes.filter(
    (n) => n.id !== node.id && !parentIds.has(n.id) && scanText.includes(`@${n.title}`),
  );
  const lines: string[] = [];
  const withText = promptParents.filter((n) => parentText(n));
  if (withText.length) {
    lines.push("【上游提示词】");
    for (const parent of withText) lines.push(`- 「${parent.title}」：${parentText(parent)}`);
  }
  if (supplement) lines.push("", "【补充提示词】", supplement);
  if (refs.length) {
    lines.push("", "【@引用展开】");
    for (const ref of refs) {
      lines.push(
        `- @${ref.title}（${TYPE_META[ref.type].label}）${ref.content.trim() ? `：${ref.content.trim().slice(0, 600)}` : ""}${ref.mediaUrl && /^https?:\/\//i.test(ref.mediaUrl) ? `（媒体：${ref.mediaUrl}）` : ""}`,
      );
    }
  }
  if (mediaParents.length) {
    lines.push("", "【参考素材】");
    for (const parent of mediaParents) {
      const kindLabel =
        parent.type === "image"
          ? "参考图"
          : parent.type === "audio"
            ? "参考音频"
            : parent.referenceVideo
              ? "参考视频（已设为参考，参考其动作/运镜/节奏生成）"
              : "参考视频";
      lines.push(
        `- ${kindLabel}「${parent.title}」${parent.mediaUrl && /^https?:\/\//i.test(parent.mediaUrl) ? `（媒体：${parent.mediaUrl}）` : "（见参考媒体/附件）"}${parent.content.trim() ? `，说明：${parent.content.trim().slice(0, 300)}` : ""}`,
      );
    }
  }
  const referenceNodes = [...mediaParents, ...refs].filter(
    (n, i, arr) => arr.findIndex((m) => m.id === n.id) === i,
  );
  return { prompt: lines.join("\n").trim(), referenceNodes };
}

/* ------------------------------------------------------------------ */
/* Video node player — poster image first, video only on play          */
/*                                                                    */
/* The old preview fetched every on-screen video's metadata + first   */
/* frame (concurrency-capped). On the user's network a wall of shot   */
/* nodes starved: most sat on 正在加载画面 forever and clicking a     */
/* node selected it / popped the generator instead of playing. Now:   */
/* the node shows its stored poster frame (a plain small image,       */
/* extracted server-side by the generating/backfill agent, or        */
/* locally on upload) and the video file itself is not fetched at     */
/* all until the user presses play. Play/pause/seek/mute/expand are   */
/* custom controls inside the node; every pointer event in the        */
/* player stops propagation so canvas drag/select/generator never     */
/* fight playback. Double-click or the expand button opens the big    */
/* modal player. Load failure / slow load surface a retry instead of  */
/* an endless spinner.                                                */
/* ------------------------------------------------------------------ */

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// Extract one frame as a small JPEG. Used for local uploads (fast,
// file already on device) and as the client-side fallback when the
// server backfill has not produced a poster yet. Sequential callers
// only — never a wall of parallel video loads.
async function extractPosterJpeg(src: string, timeoutMs = 25000): Promise<Blob | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    // Only external URLs need CORS mode for an untainted canvas.
    // Same-origin blob paths and local object URLs must NOT set it:
    // the blob endpoint sends no CORS headers, and a CORS-mode
    // request without them fails even same-origin.
    if (/^https?:\/\//.test(src)) video.crossOrigin = "anonymous";
    let settled = false;
    const finish = (blob: Blob | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      try {
        video.load();
      } catch {
        /* already gone */
      }
      resolve(blob);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    video.onloadedmetadata = () => {
      const target =
        Number.isFinite(video.duration) && video.duration > 0
          ? Math.min(0.5, video.duration / 2)
          : 0.5;
      try {
        video.currentTime = target;
      } catch {
        finish(null);
      }
    };
    video.onseeked = () => {
      try {
        const scale = video.videoWidth > 480 ? 480 / video.videoWidth : 1;
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
        canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
        const ctx2d = canvas.getContext("2d");
        if (!ctx2d || canvas.width < 2 || canvas.height < 2) {
          finish(null);
          return;
        }
        ctx2d.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => finish(blob), "image/jpeg", 0.82);
      } catch {
        finish(null);
      }
    };
    video.onerror = () => finish(null);
    video.src = src;
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  return bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
}

// Shrink an image to a width-480 JPEG thumbnail. Used for local
// uploads (file already on device) and as the client-side fallback
// when the server backfill has not produced a thumbnail yet.
// Sequential callers only. No crossOrigin: same-origin blob paths
// must not use CORS mode (the blob endpoint sends no CORS headers),
// and a cross-origin image without CORS would taint the canvas and
// resolve null — the server backfill covers those.
// Probe a clip's real duration from its media file metadata, so
// the timeline ruler and fine-cut math use true lengths instead of
// the node's planned 5/10/15s tier. Metadata only — the video body
// is not downloaded. Null = could not probe (caller falls back to
// the node duration and labels it 估）.
async function probeClipDuration(src: string, timeoutMs = 9000): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    let settled = false;
    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute("src");
      try {
        video.load();
      } catch {
        /* already gone */
      }
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    video.onloadedmetadata = () => {
      const duration = video.duration;
      finish(
        Number.isFinite(duration) && duration > 0
          ? Math.round(duration * 10) / 10
          : null,
      );
    };
    video.onerror = () => finish(null);
    video.src = src;
  });
}

async function extractThumbJpeg(src: string, timeoutMs = 25000): Promise<Blob | null> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (blob: Blob | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(blob);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    img.onload = () => {
      try {
        const scale = img.naturalWidth > 480 ? 480 / img.naturalWidth : 1;
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx2d = canvas.getContext("2d");
        if (!ctx2d || canvas.width < 2 || canvas.height < 2) {
          finish(null);
          return;
        }
        ctx2d.drawImage(img, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => finish(blob), "image/jpeg", 0.82);
      } catch {
        finish(null);
      }
    };
    img.onerror = () => finish(null);
    img.src = src;
  });
}

// Cache-busting query for image reload retries. Local object URLs
// and data URLs must stay untouched.
function withRetryBust(url: string, bust: number): string {
  if (!bust || url.startsWith("blob:") || url.startsWith("data:")) return url;
  return `${url}${url.includes("?") ? "&" : "?"}r=${bust}`;
}

const VIDEO_PLAY_EVENT = "canvas-video-play";

/* Playable-video hook shared by the in-node player and the big modal.
   Two real-device failure modes shaped this:
   1. The <video> element must already exist when the user taps, and
      play() must be called synchronously inside that tap. Mounting
      the element on click and calling play() from an effect loses
      the user gesture, and mobile browsers (iOS especially) then
      reject playback with sound — the poster just sits there.
      So the element is always mounted with preload="none" (nothing
      is fetched until play) under the poster image.
   2. Some blob gateways serve the whole file without byte-range
      support; iOS Safari refuses to stream MP4 that way and seeking
      is impossible, while desktop Chromium tolerates it. If direct
      playback errors or stalls, we download the file once into a
      local object URL (with progress) and play from memory, which
      also makes seeking instant. If that async play() is blocked,
      a big tap-to-play button is shown — that tap is the gesture. */
function usePlayableVideo(rawMediaUrl: string, playEventId: string) {
  // v0.10.4: resolve idb-media:// references (large videos in IndexedDB) to a
  // playable blob: object URL before wiring <video>, fetch or download.
  const mediaUrl = useMediaSrc(rawMediaUrl);
  const [started, setStarted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const [blockedSound, setBlockedSound] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, setMuted] = useState(false);
  const [localSrc, setLocalSrc] = useState("");
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const localSrcRef = useRef("");
  const fallbackTriedRef = useRef(false);
  const downloadingRef = useRef(false);
  const seekingRef = useRef(false);
  const wantPlayRef = useRef(false);
  const [hasPlayed, setHasPlayed] = useState(false);
  const mutedRef = useRef(false);
  mutedRef.current = muted;

  // Reset everything when the node gets a different video.
  useEffect(() => {
    setStarted(false);
    setPlaying(false);
    setBuffering(false);
    setError("");
    setNotice("");
    setDownloadPct(null);
    setBlockedSound(false);
    setNeedsTap(false);
    setTime(0);
    setDuration(0);
    setHasPlayed(false);
    wantPlayRef.current = false;
    setLocalSrc("");
    fallbackTriedRef.current = false;
    downloadingRef.current = false;
    if (localSrcRef.current) {
      URL.revokeObjectURL(localSrcRef.current);
      localSrcRef.current = "";
    }
  }, [mediaUrl]);

  useEffect(
    () => () => {
      if (localSrcRef.current) URL.revokeObjectURL(localSrcRef.current);
    },
    [],
  );

  // Only one video plays at a time (nodes and the modal share this).
  useEffect(() => {
    const onOtherPlay = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail !== playEventId) videoRef.current?.pause();
    };
    window.addEventListener(VIDEO_PLAY_EVENT, onOtherPlay);
    return () => window.removeEventListener(VIDEO_PLAY_EVENT, onOtherPlay);
  }, [playEventId]);

  const fallbackDownload = useCallback(
    async (reason: string) => {
      if (fallbackTriedRef.current || downloadingRef.current || !mediaUrl) return;
      fallbackTriedRef.current = true;
      downloadingRef.current = true;
      setError("");
      setBlockedSound(false);
      setNotice(reason);
      setDownloadPct(0);
      setBuffering(true);
      try {
        const res = await fetch(mediaUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const total = Number(res.headers.get("content-length") ?? 0);
        let blob: Blob;
        if (res.body && total > 0) {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.length;
              setDownloadPct(Math.min(99, Math.round((received / total) * 100)));
            }
          }
          blob = new Blob(chunks as BlobPart[], {
            type: res.headers.get("content-type") || "video/mp4",
          });
        } else {
          blob = await res.blob();
        }
        if (blob.size === 0) throw new Error("文件为空");
        const url = URL.createObjectURL(
          blob.type ? blob : new Blob([blob], { type: "video/mp4" }),
        );
        localSrcRef.current = url;
        setLocalSrc(url);
        setDownloadPct(null);
        setNotice(wantPlayRef.current ? "视频已下载到本地" : "");
        setNeedsTap(wantPlayRef.current);
      } catch (err) {
        setDownloadPct(null);
        setBuffering(false);
        setNotice("");
        setError(
          `视频下载失败（${err instanceof Error ? err.message : "网络错误"}），检查网络后重试，或先下载到本地看`,
        );
      } finally {
        downloadingRef.current = false;
      }
    },
    [mediaUrl],
  );

  const playNow = useCallback(
    (mutedOverride?: boolean) => {
      const video = videoRef.current;
      if (!video) return;
      setStarted(true);
      wantPlayRef.current = true;
      setError("");
      setNeedsTap(false);
      window.dispatchEvent(new CustomEvent(VIDEO_PLAY_EVENT, { detail: playEventId }));
      video.muted = mutedOverride ?? mutedRef.current;
      setBuffering(video.readyState < 3);
      void video.play().catch((err: unknown) => {
        wantPlayRef.current = false;
        setPlaying(false);
        setBuffering(false);
        const name = err instanceof Error ? err.name : "";
        if (name === "NotAllowedError") {
          if (!video.muted) setBlockedSound(true);
          else setNeedsTap(true);
        } else if (name === "NotSupportedError") {
          void fallbackDownload("浏览器不支持直连播放这个视频，正在下载到本地播放…");
        } else if (name !== "AbortError") {
          setNeedsTap(true);
        }
      });
    },
    [playEventId, fallbackDownload],
  );

  // Local copy ready: try to play immediately; if the browser wants
  // a fresh gesture, needsTap keeps the big play button up.
  useEffect(() => {
    if (localSrc && started && wantPlayRef.current) playNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localSrc]);

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused || video.ended) {
      if (video.ended) video.currentTime = 0;
      playNow();
    } else {
      wantPlayRef.current = false;
      video.pause();
    }
  }, [playNow]);

  const retry = useCallback(() => {
    const video = videoRef.current;
    setError("");
    setNotice("");
    setBlockedSound(false);
    if (localSrcRef.current) {
      playNow();
      return;
    }
    fallbackTriedRef.current = false;
    if (video) {
      video.load();
      playNow();
    }
  }, [playNow]);

  // Stall watchdog: direct streaming that never becomes playable
  // (no range support, dead connection) falls back to local download
  // instead of spinning forever.
  useEffect(() => {
    if (!started || playing || error || downloadPct !== null) return;
    const timer = window.setTimeout(() => {
      const video = videoRef.current;
      if (!video || !wantPlayRef.current || video.readyState >= 3) return;
      if (!localSrcRef.current) {
        void fallbackDownload("直连加载太慢，正在把视频下载到本地播放…");
      } else {
        setNotice("本地视频加载有点慢，点播放键再试一次");
        setNeedsTap(true);
        setBuffering(false);
      }
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [started, playing, error, downloadPct, fallbackDownload]);

  const handlers = {
    onLoadedMetadata: (e: { currentTarget: HTMLVideoElement }) =>
      setDuration(e.currentTarget.duration || 0),
    onCanPlay: () => {
      setBuffering(false);
      setNotice("");
    },
    onPlaying: () => {
      setPlaying(true);
      setHasPlayed(true);
      setBuffering(false);
      setNotice("");
      setNeedsTap(false);
      setBlockedSound(false);
    },
    onPause: () => {
      // Paused by another node starting, or by the user: no longer
      // "trying to play", so the stall watchdog must not fire.
      wantPlayRef.current = false;
      setPlaying(false);
    },
    onWaiting: () => setBuffering(true),
    onStalled: () => setBuffering(true),
    onTimeUpdate: (e: { currentTarget: HTMLVideoElement }) => {
      if (!seekingRef.current) setTime(e.currentTarget.currentTime);
    },
    onEnded: () => setPlaying(false),
    onError: () => {
      const code = videoRef.current?.error?.code ?? 0;
      setPlaying(false);
      setBuffering(false);
      if (!localSrcRef.current && !fallbackTriedRef.current) {
        void fallbackDownload(
          code === 4
            ? "浏览器不支持直连播放这个视频，正在下载到本地播放…"
            : "视频直连加载失败，正在下载到本地播放…",
        );
        return;
      }
      setError(
        code === 2
          ? "网络中断，视频没加载完，检查网络后重试"
          : code === 3
            ? "视频解码失败，这个文件可能损坏了，可以下载下来用本地播放器试试"
            : code === 4
              ? "这个浏览器不支持该视频格式，可以下载下来用本地播放器看"
              : "视频加载失败，检查网络后重试",
      );
    },
  };

  const seekTo = useCallback((next: number) => {
    const video = videoRef.current;
    setTime(next);
    if (video) {
      try {
        video.currentTime = next;
      } catch {
        /* metadata not ready yet */
      }
    }
  }, []);

  return {
    videoRef,
    src: localSrc || mediaUrl,
    isLocal: Boolean(localSrc),
    started,
    setStarted,
    playing,
    buffering,
    error,
    notice,
    downloadPct,
    blockedSound,
    needsTap,
    time,
    duration,
    muted,
    setMuted: (m: boolean) => {
      setMuted(m);
      if (videoRef.current) videoRef.current.muted = m;
    },
    seekingRef,
    hasPlayed,
    playNow,
    togglePlay,
    retry,
    seekTo,
    handlers,
  };
}

/* ------------------------------------------------------------------ */
/* v0.11.0 音画同步 — paired audio tracks follow the video master clock */
/* ------------------------------------------------------------------ */

type AvAudioTrack = { id: string; title: string; mediaUrl: string };

function AvSyncAudioTrack({
  track,
  offsetMs,
  videoRef,
}: {
  track: AvAudioTrack;
  offsetMs: number;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}) {
  const src = useMediaSrc(track.mediaUrl);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  useEffect(() => {
    const audio = audioRef.current;
    const video = videoRef.current;
    if (!audio || !video) return;
    const sync = new MasterClockSync({ audioOffsetMs: offsetMs });
    sync.attach(audio);
    const applyFit = () => {
      try {
        const vd = video.duration;
        const ad = audio.duration;
        if (Number.isFinite(vd) && Number.isFinite(ad) && vd > 0 && ad > 0) {
          sync.setFitRate(computeFitRate(vd, ad));
        }
      } catch {
        /* metadata not ready */
      }
    };
    const onPlay = () => {
      sync.syncNow(video.currentTime);
      sync.play();
    };
    const onPause = () => sync.pause();
    const onSeeking = () => sync.seek(video.currentTime);
    const onTimeUpdate = () => sync.syncNow(video.currentTime);
    const onEnded = () => sync.pause();
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("seeking", onSeeking);
    video.addEventListener("seeked", onSeeking);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("ended", onEnded);
    audio.addEventListener("loadedmetadata", applyFit);
    video.addEventListener("loadedmetadata", applyFit);
    applyFit();
    if (!video.paused && !video.ended) {
      sync.syncNow(video.currentTime);
      sync.play();
    }
    return () => {
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("seeking", onSeeking);
      video.removeEventListener("seeked", onSeeking);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("ended", onEnded);
      audio.removeEventListener("loadedmetadata", applyFit);
      video.removeEventListener("loadedmetadata", applyFit);
      sync.destroy();
    };
  }, [src, offsetMs, videoRef]);
  if (!src) return null;
  return (
    <audio
      ref={audioRef}
      src={src}
      preload="auto"
      aria-label={`配对音轨（音画同步）：${track.title}`}
      data-av-sync-track={track.id}
      className="hidden"
    />
  );
}

function AvSyncAudioTracks({
  tracks,
  offsetMs,
  videoRef,
}: {
  tracks: AvAudioTrack[];
  offsetMs: number;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}) {
  if (!tracks.length) return null;
  return (
    <>
      {tracks.map((track) => (
        <AvSyncAudioTrack
          key={`${track.id}|${offsetMs}`}
          track={track}
          offsetMs={offsetMs}
          videoRef={videoRef}
        />
      ))}
    </>
  );
}

function VideoNodePlayer({
  node,
  nearView,
  onOpenBig,
  onRetryPoster,
  pairedAudios = [],
  audioOffsetMs = 0,
}: {
  node: CanvasNode;
  nearView: boolean;
  onOpenBig: () => void;
  onRetryPoster: () => void;
  // v0.11.0: paired audio tracks + per-clip 音画偏移 for synced preview.
  pairedAudios?: AvAudioTrack[];
  audioOffsetMs?: number;
}) {
  const [posterFailed, setPosterFailed] = useState(false);
  // Poster loads from canvas near-viewport math (latched), not the
  // browser's loading=lazy heuristic inside the scaled canvas.
  const [posterStarted, setPosterStarted] = useState(nearView);
  useEffect(() => {
    if (nearView) setPosterStarted(true);
  }, [nearView]);
  const player = usePlayableVideo(node.mediaUrl, node.id);
  const mediaSrc = useMediaSrc(node.mediaUrl);
  const posterSrc = useMediaSrc(node.posterUrl);
  const isTimeline = node.studioRole === "timeline" || node.type === "compose";
  const showPoster = Boolean(node.posterUrl) && !posterFailed;
  const {
    started,
    playing,
    buffering,
    error,
    notice,
    downloadPct,
    blockedSound,
    needsTap,
    time,
    duration,
    muted,
  } = player;

  const ctrlBtn =
    "grid h-8 w-8 shrink-0 place-items-center rounded-full text-white transition hover:bg-white/15 active:scale-95";

  return (
    <div
      role="group"
      aria-label={`视频：${node.title}`}
      className="relative h-full w-full cursor-pointer bg-black"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        player.togglePlay();
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        player.videoRef.current?.pause();
        onOpenBig();
      }}
    >
      {/* Always mounted so play() can run inside the tap gesture;
          preload="none" means nothing downloads until then. */}
      <video
        key={player.src}
        ref={player.videoRef}
        src={player.src}
        aria-label={node.title}
        playsInline
        preload="none"
        muted={muted}
        className="absolute inset-0 h-full w-full bg-black object-contain"
        {...player.handlers}
      />
      {/* v0.11.0: paired audio tracks follow the video master clock */}
      {started && pairedAudios.length > 0 && (
        <AvSyncAudioTracks
          key={player.src}
          tracks={pairedAudios}
          offsetMs={audioOffsetMs}
          videoRef={player.videoRef}
        />
      )}
      {showPoster && posterStarted && !player.hasPlayed && (
        <img
          src={posterSrc}
          alt={`${node.title} 封面`}
          draggable={false}
          loading="eager"
          decoding="async"
          onError={() => setPosterFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      {/* v0.11.4: compact no-poster backdrop — the old centered column (40px
          icon + 2 lines + button + pb-10) overflowed short 16:9 cards and
          collided with the centered play button. Icon stays top-center, the
          caption + retry chip sit in a slim bottom strip, and the middle is
          left free for the play button. */}
      {!showPoster && !player.hasPlayed && (
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(120%_120%_at_50%_0%,#23232b_0%,#141419_70%)]">
          <span className="absolute left-1/2 top-[14%] -translate-x-1/2 text-[#55555f]">
            <IconVideo size={24} />
          </span>
          <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1.5">
            <span className="min-w-0 truncate text-[10px] leading-tight text-[var(--dim)]">
              {posterFailed ? "封面没加载出来 · 点播放直接看" : "封面生成中 · 点播放直接看"}
            </span>
            <button
              type="button"
              aria-label={`重新生成封面：${node.title}`}
              onClick={(e) => {
                e.stopPropagation();
                setPosterFailed(false);
                onRetryPoster();
              }}
              className="pointer-events-auto shrink-0 rounded-full border border-white/15 bg-black/45 px-2 py-0.5 text-[10px] leading-tight text-[#d8d8de] transition hover:bg-white/10 active:scale-[0.98]"
            >
              重新生成封面
            </button>
          </div>
        </div>
      )}

      {/* buffering / downloading overlay — poster stays visible */}
      {started && (buffering || downloadPct !== null) && !error && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 grid place-items-center bg-black/25"
        >
          <div className="flex w-3/4 max-w-[220px] flex-col items-center gap-2">
            <span className="h-9 w-9 animate-spin rounded-full border-[3px] border-white/25 border-t-white" />
            {downloadPct !== null && (
              <>
                <span className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                  <span
                    className="block h-full rounded-full bg-cyan-300 transition-[width]"
                    style={{ width: `${downloadPct}%` }}
                  />
                </span>
                <span className="text-center text-[11px] leading-snug text-white/90">
                  {notice} {downloadPct}%
                </span>
              </>
            )}
          </div>
        </div>
      )}

      {/* error / blocked-sound / needs-tap message with real exits */}
      {started && (error || blockedSound || (needsTap && notice)) && !playing && (
        <div
          className="absolute inset-x-2 bottom-12 rounded-xl border border-white/10 bg-black/85 px-3 py-2.5 text-center backdrop-blur"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="text-xs leading-relaxed text-[#e6e6eb]">
            {error ||
              (blockedSound
                ? "浏览器拦截了带声音播放，可以先静音播放，再点喇叭打开声音"
                : notice)}
          </p>
          <div className="mt-1.5 flex flex-wrap justify-center gap-2">
            {blockedSound && !error ? (
              <button
                type="button"
                aria-label={`静音播放：${node.title}`}
                onClick={() => {
                  player.setMuted(true);
                  player.playNow(true);
                }}
                className="rounded-full bg-white px-3.5 py-1 text-xs font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
              >
                静音播放
              </button>
            ) : (
              <button
                type="button"
                aria-label={`重新加载视频：${node.title}`}
                onClick={player.retry}
                className="rounded-full bg-white px-3.5 py-1 text-xs font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
              >
                重试
              </button>
            )}
            <a
              aria-label={`下载视频：${node.title}`}
              href={mediaSrc}
              download
              target="_blank"
              rel="noreferrer"
              className="rounded-full border border-white/20 px-3.5 py-1 text-xs text-white transition hover:bg-white/10"
            >
              下载
            </a>
            <button
              type="button"
              aria-label={`放大播放：${node.title}`}
              onClick={() => {
                player.videoRef.current?.pause();
                onOpenBig();
              }}
              className="rounded-full border border-white/20 px-3.5 py-1 text-xs text-white transition hover:bg-white/10 active:scale-[0.98]"
            >
              放大播放
            </button>
          </div>
        </div>
      )}

      {/* center play button */}
      {!playing && downloadPct === null && (
        <button
          type="button"
          aria-label={`播放视频：${node.title}`}
          onClick={(e) => {
            e.stopPropagation();
            player.togglePlay();
          }}
          className="absolute left-1/2 top-1/2 grid h-14 w-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 text-white shadow-[0_8px_28px_rgba(0,0,0,0.55)] backdrop-blur-sm transition hover:bg-black/70 hover:scale-105 active:scale-95"
        >
          <span className="translate-x-[2px]">
            <IconPlay size={26} />
          </span>
        </button>
      )}

      {/* badges + expand + download */}
      <div className="absolute left-2 top-2 flex items-center gap-1.5">
        {isTimeline && (
          <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-semibold text-white shadow">
            成片
          </span>
        )}
        {!started && node.duration > 0 && (
          <span className="rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white backdrop-blur-sm">
            {formatClock(node.duration)}
          </span>
        )}
      </div>
      <div className="absolute right-2 top-2 flex items-center gap-1.5">
        <a
          aria-label={`下载视频：${node.title}`}
          title="下载视频"
          href={mediaSrc}
          download
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition hover:bg-black/75 active:scale-95"
        >
          <IconDownload size={15} />
        </a>
        <button
          type="button"
          aria-label={`放大播放：${node.title}`}
          title="放大播放（双击画面也可以）"
          onClick={(e) => {
            e.stopPropagation();
            player.videoRef.current?.pause();
            onOpenBig();
          }}
          className="grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition hover:bg-black/75 active:scale-95"
        >
          <IconExpand size={15} />
        </button>
      </div>

      {/* in-node controls once playback has started */}
      {started && (
        <div
          className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-1.5 pb-1 pt-5"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label={playing ? `暂停视频：${node.title}` : `播放视频：${node.title}`}
            onClick={player.togglePlay}
            className={ctrlBtn}
          >
            {playing ? <IconPause size={16} /> : <IconPlay size={16} />}
          </button>
          <span className="shrink-0 text-[11px] tabular-nums text-white/90">
            {formatClock(time)}/{formatClock(duration || node.duration)}
          </span>
          <input
            type="range"
            aria-label={`播放进度：${node.title}`}
            min={0}
            max={duration > 0 ? duration : node.duration || 1}
            step={0.1}
            value={Math.min(time, duration > 0 ? duration : time)}
            onPointerDown={() => {
              player.seekingRef.current = true;
            }}
            onPointerUp={() => {
              player.seekingRef.current = false;
            }}
            onChange={(e) => player.seekTo(Number(e.target.value))}
            className="h-1 min-h-0 min-w-0 flex-1 cursor-pointer accent-cyan-300"
          />
          <button
            type="button"
            aria-label={muted ? `取消静音：${node.title}` : `静音：${node.title}`}
            onClick={() => player.setMuted(!muted)}
            className={ctrlBtn}
          >
            {muted ? <IconVolumeMute size={16} /> : <IconVolume size={16} />}
          </button>
        </div>
      )}
    </div>
  );
}

/* Big modal player: native controls for seek/fullscreen, plus the
   same gesture-safe start, local-download fallback and error exits
   as the node player. Autoplay is attempted on open; when the
   browser blocks it, a big play button is the gesture. */
function BigVideoPlayer({
  node,
  onClose,
  pairedAudios = [],
  audioOffsetMs = 0,
}: {
  node: CanvasNode;
  onClose: () => void;
  pairedAudios?: AvAudioTrack[];
  audioOffsetMs?: number;
}) {
  const player = usePlayableVideo(node.mediaUrl, `modal-${node.id}`);
  const mediaSrc = useMediaSrc(node.mediaUrl);
  const posterSrc = useMediaSrc(node.posterUrl);
  const { playing, buffering, error, notice, downloadPct, blockedSound } = player;

  useEffect(() => {
    player.playNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-black/88 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-label={`放大播放：${node.title}`}
      onClick={onClose}
    >
      <div
        className="flex max-h-full w-full max-w-3xl flex-col items-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex w-full items-center gap-2 px-1">
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-white">
            {node.title}
            {(node.studioRole === "timeline" || node.type === "compose") && (
              <span className="ml-2 rounded-full bg-rose-500 px-2 py-0.5 text-[11px] font-semibold text-white">
                成片
              </span>
            )}
            {pairedAudios.length > 0 && (
              <span
                className="ml-2 rounded-full bg-cyan-400/15 px-2 py-0.5 text-[11px] font-semibold text-cyan-200"
                title={`视频主时钟对齐 ${pairedAudios.length} 条配对配音轨 · 偏移 ${formatAudioOffsetMs(audioOffsetMs)}；逐字唇形同步需外部 Wav2Lip 模型`}
              >
                音画同步 {formatAudioOffsetMs(audioOffsetMs)}
              </span>
            )}
          </p>
          <a
            aria-label={`下载视频：${node.title}`}
            href={mediaSrc}
            download
            target="_blank"
            rel="noreferrer"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/15 text-white transition hover:bg-white/10"
          >
            <IconDownload size={16} />
          </a>
          <button
            type="button"
            aria-label="关闭大窗播放"
            autoFocus
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/15 text-white transition hover:bg-white/10"
          >
            <IconX size={16} />
          </button>
        </div>
        <div className="relative">
          <video
            key={player.src}
            ref={player.videoRef}
            src={player.src}
            poster={posterSrc || undefined}
            aria-label={node.title}
            controls
            playsInline
            preload="auto"
            className="max-h-[80dvh] w-auto max-w-full rounded-2xl bg-black shadow-2xl"
            {...player.handlers}
          />
          {pairedAudios.length > 0 && (
            <AvSyncAudioTracks
              key={player.src}
              tracks={pairedAudios}
              offsetMs={audioOffsetMs}
              videoRef={player.videoRef}
            />
          )}
          {!playing && downloadPct === null && !error && (
            <button
              type="button"
              aria-label={`播放视频：${node.title}`}
              onClick={() => player.togglePlay()}
              className="absolute left-1/2 top-1/2 grid h-16 w-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-white shadow-[0_8px_28px_rgba(0,0,0,0.55)] backdrop-blur-sm transition hover:bg-black/75 active:scale-95"
            >
              <span className="translate-x-[2px]">
                <IconPlay size={30} />
              </span>
            </button>
          )}
          {(buffering || downloadPct !== null) && !error && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 grid place-items-center"
            >
              <div className="flex w-3/4 max-w-[260px] flex-col items-center gap-2">
                <span className="h-10 w-10 animate-spin rounded-full border-[3px] border-white/25 border-t-white" />
                {downloadPct !== null && (
                  <>
                    <span className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                      <span
                        className="block h-full rounded-full bg-cyan-300 transition-[width]"
                        style={{ width: `${downloadPct}%` }}
                      />
                    </span>
                    <span className="text-center text-xs leading-snug text-white/90">
                      {notice} {downloadPct}%
                    </span>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
        {(error || blockedSound) && !playing && (
          <div className="mt-3 w-full max-w-md rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-center">
            <p className="text-xs leading-relaxed text-[#e6e6eb]">
              {error || "浏览器拦截了带声音播放，可以先静音播放，再用播放器喇叭打开声音"}
            </p>
            <div className="mt-1.5 flex flex-wrap justify-center gap-2">
              {blockedSound && !error ? (
                <button
                  type="button"
                  aria-label={`静音播放：${node.title}`}
                  onClick={() => {
                    player.setMuted(true);
                    player.playNow(true);
                  }}
                  className="rounded-full bg-white px-3.5 py-1 text-xs font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
                >
                  静音播放
                </button>
              ) : (
                <button
                  type="button"
                  aria-label={`重新加载视频：${node.title}`}
                  onClick={player.retry}
                  className="rounded-full bg-white px-3.5 py-1 text-xs font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
                >
                  重试
                </button>
              )}
              <a
                aria-label={`下载视频：${node.title}`}
                href={mediaSrc}
                download
                target="_blank"
                rel="noreferrer"
                className="rounded-full border border-white/20 px-3.5 py-1 text-xs text-white transition hover:bg-white/10"
              >
                下载
              </a>
            </div>
          </div>
        )}
        <p className="mt-2 text-xs text-white/60">点空白处或按 Esc 关闭</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Image node — thumbnail first, click for the original               */
/*                                                                    */
/* Generated images are ~1MB webp originals. Rendering them          */
/* full-size with loading="lazy" inside the scaled canvas left a     */
/* wall of asset cards black on slow networks (lazy-load thresholds  */
/* are computed against the unscaled layout, and a failed/slow load  */
/* showed only black + alt text, with no retry). Now the node shows  */
/* its width-480 thumbnail (backfilled server-side for older nodes), */
/* loading starts from the canvas's own near-viewport math instead   */
/* of the browser's lazy heuristic, a labelled placeholder covers    */
/* the wait, failures auto-retry twice then offer a manual reload,   */
/* and clicking the picture opens the original in the big viewer.    */
/* Selection/drag happen via the title bar, same as video nodes.     */
/* ------------------------------------------------------------------ */

function NodeImage({
  node,
  nearView,
  onOpenBig,
}: {
  node: CanvasNode;
  nearView: boolean;
  onOpenBig: () => void;
}) {
  const thumb = useMediaSrc(node.thumbUrl);
  const full = useMediaSrc(node.mediaUrl);
  // Latch: once the node has been near the viewport its picture
  // loads (eagerly) and stays loaded when panning away.
  const [started, setStarted] = useState(nearView);
  const [useFull, setUseFull] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [bust, setBust] = useState(0);
  const retryTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (nearView) setStarted(true);
  }, [nearView]);
  useEffect(() => () => window.clearTimeout(retryTimerRef.current), []);

  const baseSrc = useFull || !thumb ? full : thumb;
  const src = started ? withRetryBust(baseSrc, bust) : "";

  // A load that is merely slow must say so (and offer a manual
  // reload) instead of sitting black forever; the in-flight load
  // keeps going and clears this when it lands.
  useEffect(() => {
    if (!started || loaded || failed) return;
    const timer = window.setTimeout(() => setSlow(true), 15000);
    return () => window.clearTimeout(timer);
  }, [started, loaded, failed, src]);

  const reload = () => {
    window.clearTimeout(retryTimerRef.current);
    setFailed(false);
    setLoaded(false);
    setSlow(false);
    setAttempt(0);
    setBust((b) => b + 1);
  };

  const onError = () => {
    // Thumbnail broken but original may be fine: fall through to it.
    if (!useFull && thumb && thumb !== full) {
      setUseFull(true);
      setAttempt(0);
      return;
    }
    if (attempt < 3) {
      const next = attempt + 1;
      setAttempt(next);
      retryTimerRef.current = window.setTimeout(
        () => setBust((b) => b + 1),
        next === 1 ? 1000 : next === 2 ? 3000 : 6000,
      );
    } else {
      setFailed(true);
    }
  };

  return (
    <div
      role="group"
      aria-label={`图片：${node.title}`}
      className="relative h-full w-full cursor-zoom-in bg-[radial-gradient(120%_120%_at_50%_0%,#23232b_0%,#141419_70%)]"
      onPointerEnter={() => {
        // Warm the HTTP cache with the original so clicking through
        // to the big viewer swaps in fast instead of starting cold.
        if (full && !full.startsWith("blob:") && !originalImageCache.has(full)) {
          void fetch(full, { cache: "force-cache" }).catch(() => undefined);
        }
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onOpenBig();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {src && !failed && (
        <img
          key={src}
          src={src}
          alt={node.title}
          draggable={false}
          loading="eager"
          decoding="async"
          onLoad={() => {
            setLoaded(true);
            setSlow(false);
          }}
          onError={onError}
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${loaded ? "opacity-100" : "opacity-0"}`}
        />
      )}
      {!loaded && !failed && (
        <div className="absolute inset-0 grid place-items-center px-5 text-center">
          <div className="space-y-2">
            <span
              aria-hidden="true"
              className="mx-auto block h-8 w-8 animate-spin rounded-full border-[3px] border-cyan-300/25 border-t-cyan-300"
            />
            <p className="text-xs text-[var(--dim)]">
              {slow ? "图片加载较慢，网络可能不稳" : "图片加载中…"}
            </p>
            {slow && (
              <button
                type="button"
                aria-label={`重新加载图片：${node.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  reload();
                }}
                className="rounded-full border border-white/15 px-3 py-1 text-xs text-[#d8d8de] transition hover:bg-white/10 active:scale-[0.98]"
              >
                重新加载
              </button>
            )}
          </div>
        </div>
      )}
      {failed && (
        <div className="absolute inset-0 grid place-items-center px-5 text-center">
          <div className="space-y-2">
            <div className="flex justify-center text-[#55555f]">
              <IconImage size={36} />
            </div>
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              图片没加载出来，网络可能不稳
            </p>
            <button
              type="button"
              aria-label={`重新加载图片：${node.title}`}
              onClick={(e) => {
                e.stopPropagation();
                reload();
              }}
              className="rounded-full bg-white px-3.5 py-1 text-xs font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
            >
              重新加载
            </button>
          </div>
        </div>
      )}
      {loaded && (
        <button
          type="button"
          aria-label={`放大看图：${node.title}`}
          title="点开看原图"
          onClick={(e) => {
            e.stopPropagation();
            onOpenBig();
          }}
          className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition hover:bg-black/75 active:scale-95"
        >
          <IconExpand size={15} />
        </button>
      )}
    </div>
  );
}

/* Big image viewer — progressive: thumbnail first, original swaps in.
   Root cause of the "原图没加载出来" black screen (2026-12-19, art-text
   original): the viewer hid the (already loaded) thumbnail the moment
   the ~1MB+ webp original errored, retried only twice at 0.8s/2s by
   appending a ?r= cache-bust (re-downloading from scratch, bypassing
   any good cache), then dead-ended on black. Now:
   - the thumbnail stays on screen the whole time (loading AND failed),
     labelled 预览图， so the user always sees the picture;
   - the original is fetched with progress + a stall watchdog (25s with
     no bytes = dead connection, abort and retry), up to 4 attempts with
     growing backoff, retries bypassing a possibly-poisoned HTTP cache
     via cache:"reload" instead of mutating the blob URL;
   - a loaded original is kept in a module-level cache, so reopening
     the same picture is instant and never re-downloads;
   - 下载原图 saves the fetched bytes as a real local file (the old
     <a download> on a ./blobs/ URL just opened a tab in the shell
     iframe); if the original is still loading/failing, the download
     queues and fires automatically once it lands. */
const originalImageCache = new Map<string, { url: string; type: string }>();

function downloadOriginalFile(objectUrl: string, title: string, type: string) {
  const ext =
    type === "image/png"
      ? "png"
      : type === "image/jpeg"
        ? "jpg"
        : type === "image/gif"
          ? "gif"
          : "webp";
  const safeTitle = (title || "原图").replace(/[\\/:*?"<>|]/g, " ").trim() || "原图";
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = `${safeTitle}.${ext}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function BigImageViewer({ node, onClose }: { node: CanvasNode; onClose: () => void }) {
  const mediaSrc = useMediaSrc(node.mediaUrl);
  const thumbSrc = useMediaSrc(node.thumbUrl);
  const cached = originalImageCache.get(mediaSrc);
  const [originalUrl, setOriginalUrl] = useState(cached?.url ?? "");
  const [originalType, setOriginalType] = useState(cached?.type ?? "");
  const [decoded, setDecoded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [progressPct, setProgressPct] = useState<number | null>(null);
  const [receivedKb, setReceivedKb] = useState(0);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [downloadQueued, setDownloadQueued] = useState(false);
  const runRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const downloadQueuedRef = useRef(false);
  downloadQueuedRef.current = downloadQueued;

  const load = useCallback(async () => {
    const hit = originalImageCache.get(mediaSrc);
    if (hit) {
      setOriginalUrl(hit.url);
      setOriginalType(hit.type);
      setFailed(false);
      return;
    }
    const run = ++runRef.current;
    setFailed(false);
    const delays = [0, 1000, 2500, 5000];
    for (let i = 0; i < delays.length; i++) {
      if (run !== runRef.current) return;
      setAttempt(i);
      setProgressPct(null);
      setReceivedKb(0);
      const delay = delays[i] ?? 0;
      if (delay > 0) await new Promise((r) => window.setTimeout(r, delay));
      if (run !== runRef.current) return;
      const controller = new AbortController();
      abortRef.current = controller;
      let stallTimer = window.setTimeout(() => controller.abort(), 25000);
      const armStall = () => {
        window.clearTimeout(stallTimer);
        stallTimer = window.setTimeout(() => controller.abort(), 25000);
      };
      try {
        const res = await fetch(mediaSrc, {
          signal: controller.signal,
          // First try may reuse the HTTP cache; retries must not
          // replay a cached failure, so they go back to the network
          // (without mutating the blob URL with a cache-bust query).
          cache: i === 0 ? "default" : "reload",
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const total = Number(res.headers.get("content-length") ?? 0);
        const type = res.headers.get("content-type") || "image/webp";
        let blob: Blob;
        if (res.body) {
          const reader = res.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              armStall();
              chunks.push(value);
              received += value.length;
              if (run === runRef.current) {
                setReceivedKb(Math.round(received / 1024));
                if (total > 0) {
                  setProgressPct(Math.min(99, Math.round((received / total) * 100)));
                }
              }
            }
          }
          blob = new Blob(chunks as BlobPart[], { type });
        } else {
          blob = await res.blob();
        }
        if (blob.size === 0) throw new Error("文件为空");
        const url = URL.createObjectURL(blob);
        // Cap the cache so a long session does not pin every original.
        if (originalImageCache.size >= 16) {
          const oldest = originalImageCache.entries().next().value as
            | [string, { url: string; type: string }]
            | undefined;
          if (oldest && oldest[0] !== mediaSrc) {
            URL.revokeObjectURL(oldest[1].url);
            originalImageCache.delete(oldest[0]);
          }
        }
        originalImageCache.set(mediaSrc, { url, type: blob.type || type });
        if (run !== runRef.current) return;
        setOriginalUrl(url);
        setOriginalType(blob.type || type);
        setProgressPct(100);
        if (downloadQueuedRef.current) {
          setDownloadQueued(false);
          downloadOriginalFile(url, node.title, blob.type || type);
        }
        return;
      } catch {
        // fall through to the next attempt
      } finally {
        window.clearTimeout(stallTimer);
      }
    }
    if (run === runRef.current) {
      setFailed(true);
      setProgressPct(null);
    }
  }, [mediaSrc, node.title]);

  useEffect(() => {
    void load();
    return () => {
      runRef.current += 1;
      abortRef.current?.abort();
    };
  }, [load]);

  const onDownload = () => {
    if (originalUrl) {
      downloadOriginalFile(originalUrl, node.title, originalType);
      return;
    }
    // Queue it: fires by itself the moment the original lands.
    setDownloadQueued(true);
    if (failed) void load();
  };

  const showThumb = Boolean(node.thumbUrl) && !thumbFailed && !decoded;
  const loading = !originalUrl && !failed;

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-black/88 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-label={`放大看图：${node.title}`}
      onClick={onClose}
    >
      <div
        className="flex max-h-full w-full max-w-3xl flex-col items-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-2 flex w-full items-center gap-2 px-1">
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-white">{node.title}</p>
          <button
            type="button"
            aria-label={`下载原图：${node.title}`}
            title={downloadQueued ? "原图加载好会自动下载" : "下载原图到本地"}
            onClick={onDownload}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/15 text-white transition hover:bg-white/10 active:scale-95"
          >
            {downloadQueued ? (
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-white/25 border-t-white"
              />
            ) : (
              <IconDownload size={16} />
            )}
          </button>
          <button
            type="button"
            aria-label="关闭大图"
            autoFocus
            onClick={onClose}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/15 text-white transition hover:bg-white/10"
          >
            <IconX size={16} />
          </button>
        </div>
        <div className="relative grid min-h-[240px] w-full place-items-center">
          {showThumb && (
            <img
              src={thumbSrc}
              alt={node.title}
              draggable={false}
              loading="eager"
              decoding="async"
              onError={() => setThumbFailed(true)}
              style={{ gridArea: "1 / 1" }}
              className="max-h-[76dvh] w-auto max-w-full rounded-2xl object-contain shadow-2xl"
            />
          )}
          {originalUrl && (
            <img
              key={originalUrl}
              src={originalUrl}
              alt={node.title}
              draggable={false}
              decoding="async"
              onLoad={() => setDecoded(true)}
              style={{ gridArea: "1 / 1" }}
              className={`max-h-[76dvh] w-auto max-w-full rounded-2xl object-contain shadow-2xl transition-opacity duration-200 ${decoded ? "opacity-100" : "opacity-0"}`}
            />
          )}
          {!showThumb && !decoded && (
            <div
              style={{ gridArea: "1 / 1" }}
              className="grid min-h-[240px] w-full max-w-md place-items-center rounded-2xl bg-white/5 px-5 text-center"
            >
              <div className="space-y-2">
                <div className="flex justify-center text-[#55555f]">
                  <IconImage size={40} />
                </div>
                <p className="text-xs text-[var(--dim)]">
                  {failed ? "图片没加载出来，网络可能不稳" : "图片加载中…"}
                </p>
              </div>
            </div>
          )}
          {(showThumb || decoded) && (
            <span className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-[11px] text-white backdrop-blur-sm">
              {decoded ? "原图" : "预览图"}
            </span>
          )}
        </div>
        {loading && (
          <div className="mt-3 flex w-full max-w-md flex-col items-center gap-1.5" aria-live="polite">
            <div className="flex items-center gap-2 text-xs text-white/90">
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-white/25 border-t-white"
              />
              <span>
                {attempt > 0
                  ? `原图加载没成功，正在自动重试（第 ${attempt + 1} 次）…`
                  : "原图加载中，先看预览图…"}
                {progressPct !== null
                  ? ` ${progressPct}%`
                  : receivedKb > 0
                    ? ` 已下载 ${receivedKb}KB`
                    : ""}
              </span>
            </div>
            {progressPct !== null && (
              <span className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                <span
                  className="block h-full rounded-full bg-cyan-300 transition-[width]"
                  style={{ width: `${progressPct}%` }}
                />
              </span>
            )}
            {downloadQueued && (
              <p className="text-[11px] text-white/70">原图加载好会自动开始下载</p>
            )}
          </div>
        )}
        {failed && (
          <div className="mt-3 w-full max-w-md rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-center">
            <p className="text-xs leading-relaxed text-[#e6e6eb]">
              {showThumb
                ? "原图没加载出来，先看上面的预览图。网络稳一点再重新加载，或直接下载原图。"
                : "原图没加载出来，网络可能不稳，重新加载或直接下载原图。"}
            </p>
            <div className="mt-1.5 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                aria-label={`重新加载原图：${node.title}`}
                onClick={() => void load()}
                className="rounded-full bg-white px-3.5 py-1 text-xs font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
              >
                重新加载
              </button>
              <button
                type="button"
                aria-label={`下载原图：${node.title}`}
                onClick={onDownload}
                className="rounded-full border border-white/20 px-3.5 py-1 text-xs text-white transition hover:bg-white/10 active:scale-[0.98]"
              >
                {downloadQueued ? "下载排队中…" : "下载原图"}
              </button>
            </div>
          </div>
        )}
        <p className="mt-2 text-xs text-white/60">点空白处或按 Esc 关闭</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Node card — media first, title above the card, no form fields       */
/* ------------------------------------------------------------------ */

/* Timeline strip inside a 视频合成 node: ruler ticks + one block per
   connected clip (poster thumb when the clip has one), widths
   proportional to clip durations — the compose-node timeline look. */
function ComposeTimeline({ clips }: { clips: CanvasNode[] }) {
  const videos = clips.filter((c) => c.type === "video" || c.type === "compose");
  const audios = clips.filter((c) => c.type === "audio");
  const total = Math.max(
    20,
    videos.reduce((sum, c) => sum + (c.duration || 5), 0),
  );
  const ticks: number[] = [];
  for (let t = 0; t <= total; t += 5) ticks.push(t);
  return (
    <div
      className="shrink-0 border-t border-white/8 bg-black/35 px-2.5 pb-2 pt-1"
      style={{ height: COMPOSE_STRIP_H }}
      aria-label={`合成时间线：${videos.length} 个视频片段${audios.length ? `，${audios.length} 条音频` : ""}`}
    >
      <div className="relative h-3.5 text-[9px] leading-none text-[var(--dim)]">
        {ticks.map((t) => (
          <span
            key={t}
            className="absolute -translate-x-1/2 whitespace-nowrap"
            style={{ left: `${(t / total) * 100}%` }}
          >
            {Math.floor(t / 60)}:{String(t % 60).padStart(2, "0")}
          </span>
        ))}
      </div>
      <div className="mt-1 flex h-7 gap-1 overflow-hidden rounded-lg">
        {videos.length === 0 ? (
          <div className="grid flex-1 place-items-center rounded-lg border border-dashed border-white/15 text-[11px] text-[var(--dim)]">
            把视频节点连到左侧，这里按顺序排成片段
          </div>
        ) : (
          videos.map((clip) => (
            <div
              key={clip.id}
              className="relative min-w-8 overflow-hidden rounded-md bg-cyan-400/15"
              style={{ flexGrow: clip.duration || 5, flexBasis: 0 }}
              title={`${clip.title} · ${clip.duration || 5}s${clip.mediaUrl ? "" : "（还没生成）"}`}
            >
              {clip.posterUrl && (
                <MediaImg
                  src={clip.posterUrl}
                  alt=""
                  draggable={false}
                  loading="lazy"
                  decoding="async"
                  className="absolute inset-0 h-full w-full object-cover opacity-80"
                />
              )}
              <span className="absolute inset-x-0 bottom-0 truncate bg-black/55 px-1 text-[9px] leading-3.5 text-white/90">
                {clip.title}
              </span>
              {!clip.mediaUrl && (
                <span className="absolute right-0.5 top-0.5 rounded bg-amber-400/85 px-1 text-[8px] font-semibold leading-3 text-black">
                  待生成
                </span>
              )}
            </div>
          ))
        )}
      </div>
      {audios.length > 0 && (
        <p className="mt-1 truncate text-[10px] leading-none text-amber-200/90">
          音频轨：{audios.map((a) => a.title).join("、")}
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 生成配置 hub card                                                    */
/*                                                                    */
/* Tabs switch the generation kind （生图/文本/视频/音频）; the      */
/* middle summarises wired-in inputs by kind and edits the           */
/* supplement prompt; 组装提示词 shows the full assembled prompt;    */
/* the bottom picks the (real Muse) model + params and 开始生成     */
/* enqueues into a downstream target node. While generating the      */
/* button becomes 停止生成 (real cancel: late backfill is ignored).  */
/* ------------------------------------------------------------------ */

function ConfigCard({
  node,
  parents,
  downstream,
  assembledPrompt,
  genJob,
  queueAhead,
  onPatch,
  onGenerate,
  onCancel,
}: {
  node: CanvasNode;
  parents: CanvasNode[];
  downstream: CanvasNode[];
  assembledPrompt: string;
  genJob: GenJob | null;
  queueAhead: number;
  onPatch: (id: string, patch: Partial<CanvasNode>) => void;
  onGenerate: (node: CanvasNode) => void;
  onCancel: (node: CanvasNode) => void;
}) {
  const [view, setView] = useState<"main" | "assembled" | "params">("main");
  const [now, setNow] = useState(() => Date.now());
  const generating = node.status === "generating";
  useEffect(() => {
    if (!generating) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [generating]);

  const kind = node.genKind;
  const kindMeta = GEN_KIND_META[kind];
  const counts = configInputCounts(parents);
  const modelOptions = modelChoicesFor(kind, kindMeta.model);
  const modelValue = resolveGenModel(kind, node.genModel, kindMeta.model);
  const imageRes = ["1K", "2K", "4K"].includes(node.resolution) ? node.resolution : "2K";
  // Video clarity defaults to 720P; 1080P only when picked.
  const videoRes = node.resolution === "1080p" ? "1080p" : "720p";
  const refImagesOver = counts.images > REF_IMAGE_LIMIT;
  const markedRefVideos = parents.filter((n) => n.referenceVideo).length;
  const resLabel = imageRes === "4K" ? "最高" : imageRes === "2K" ? "高清" : "标准";
  const paramSummary =
    kind === "image"
      ? `${resLabel} · ${node.aspect} · ${node.count}张`
      : kind === "video"
        ? `${videoRes.toUpperCase()} · ${node.aspect} · ${node.duration}s`
        : kind === "audio"
          ? `约 ${node.duration}s`
          : "文本生成";
  const target = downstream.find((n) => n.type === kind) ?? null;
  const cancelled = !generating && genJob?.status === "cancelled";

  const switchKind = (next: GenKind) => {
    // Switching kind applies the remembered defaults for that kind
    // （模型记住默认、视频 720P/10s 起步） unless this card already
    // carries a valid value for it.
    const prefs = loadGenPrefs();
    onPatch(node.id, {
      genKind: next,
      genModel: prefs.modelByKind[next] ?? "",
      resolution:
        next === "image"
          ? ["1K", "2K", "4K"].includes(node.resolution)
            ? node.resolution
            : prefs.imageResolution
          : next === "video"
            ? node.resolution === "720p" || node.resolution === "1080p"
              ? node.resolution
              : prefs.videoResolution
            : node.resolution,
      duration:
        next === "video"
          ? [5, 10, 15, 20, 30].includes(node.duration)
            ? node.duration
            : clampVideoDuration(prefs.videoDuration)
          : next === "audio"
            ? [5, 10, 15].includes(node.duration)
              ? node.duration
              : prefs.audioDuration
            : node.duration,
    });
  };

  // 四槽位计数： 提示词 / 参考图 x/10 / 参考视频 / 参考音频.
  const countChip = (
    label: string,
    value: number,
    icon: ReactNode,
    opts?: { limit?: number; marked?: number },
  ) => {
    const over = opts?.limit !== undefined && value > opts.limit;
    return (
      <div
        className={`rounded-2xl px-2 py-2 text-center ${over ? "bg-rose-500/20 ring-1 ring-rose-400/60" : "bg-black/35"}`}
        aria-label={opts?.limit ? `${label} ${value}/${opts.limit}` : `${label} ${value}`}
      >
        <div className="flex items-center justify-center gap-1 text-[11px] text-[var(--dim)]">
          {icon}
          {label}
        </div>
        <div
          className={`mt-0.5 text-base font-semibold ${
            over ? "text-rose-300" : value > 0 ? "text-fuchsia-200" : "text-[#55555f]"
          }`}
        >
          {opts?.limit ? `${value}/${opts.limit}` : value}
          {opts?.marked ? (
            <span className="ml-1 align-middle text-[10px] font-medium text-rose-300">
              已设参考 {opts.marked}
            </span>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col px-3.5 pb-3.5 pt-3">
      {/* kind tabs */}
      <div className="flex rounded-full bg-black/40 p-1" role="tablist" aria-label="生成类型">
        {GEN_KINDS.map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={kind === k}
            aria-label={`生成类型 ${GEN_KIND_META[k].label}`}
            onClick={() => switchKind(k)}
            className={`min-h-9 flex-1 rounded-full text-sm transition ${
              kind === k ? "bg-fuchsia-300 font-semibold text-[#2b0a2e]" : "text-[#c9c9d1] hover:bg-white/8"
            }`}
          >
            {GEN_KIND_META[k].label}
          </button>
        ))}
      </div>

      {/* middle: inputs / assembled prompt / params */}
      <div className="min-h-0 flex-1 pt-2.5">
        {view === "main" && (
          <div className="flex h-full flex-col">
            <div className="grid grid-cols-4 gap-1.5" aria-label="输入汇总（四槽位）">
              {countChip("提示词", counts.prompts, <IconText size={12} />)}
              {countChip("参考图", counts.images, <IconImage size={12} />, {
                limit: REF_IMAGE_LIMIT,
              })}
              {countChip("参考视频", counts.videos, <IconVideo size={12} />, {
                marked: markedRefVideos,
              })}
              {countChip("参考音频", counts.audios, <IconAudio size={12} />)}
            </div>
            {refImagesOver && (
              <p role="alert" className="mt-1.5 text-[11px] font-medium leading-snug text-rose-300">
                参考图 {counts.images}/{REF_IMAGE_LIMIT} 超过上限，删掉多余的参考图连线再开始生成。
              </p>
            )}
            <p className="mt-1.5 truncate text-[11px] text-[var(--dim)]" title={parents.map((n) => n.title).join("、")}>
              {parents.length
                ? `上游：${parents.map((n) => n.title).join("、")}`
                : "还没连上游：把文本 / 图片 / 视频 / 音频节点连到左侧圆点"}
            </p>
            <p className="mt-1 text-[11px] leading-snug text-fuchsia-200/90" role="status" aria-label="组装计数">
              组装计数：上游 {parents.length} 个（提示词 {counts.prompts} · 参考图 {counts.images} · 参考视频 {counts.videos} · 参考音频 {counts.audios}）
              {" "}· 组装提示词 {assembledPrompt.length} 字 · 本次生成 {kind === "image" ? `${node.count} 张` : kind === "video" ? `${node.duration}s 视频` : kind === "audio" ? `${node.duration}s 音频` : "1 条文本"}
              {" "}· 下游 {downstream.length} 个
            </p>
            <textarea
              aria-label={`${node.title} 补充提示词`}
              value={node.content}
              {...FIELDS.saveCanvas.nodes.content}
              rows={2}
              placeholder={TYPE_META.config.placeholder}
              onChange={(e) => onPatch(node.id, { content: e.target.value })}
              className="mt-1.5 w-full flex-1 resize-none rounded-2xl border border-white/5 bg-black/40 px-3 py-2 text-sm leading-relaxed outline-none placeholder:text-[var(--dim)]/80 focus:border-fuchsia-300/40"
            />
            <div className="mt-1.5 flex items-center gap-2">
              <button
                type="button"
                aria-label="查看组装提示词"
                onClick={() => setView("assembled")}
                className="flex items-center gap-1.5 rounded-full border border-fuchsia-300/30 bg-fuchsia-400/10 px-3 py-1.5 text-xs font-medium text-fuchsia-200 transition hover:bg-fuchsia-400/20"
              >
                <IconSparkles size={13} /> 组装提示词
              </button>
              <span className="min-w-0 flex-1 truncate text-right text-[11px] text-[var(--dim)]">
                {target ? `回填到下游「${target.title}」` : `生成后自动新建${TYPE_META[kind].label}节点回填`}
              </span>
            </div>
          </div>
        )}
        {view === "assembled" && (
          <div className="flex h-full flex-col">
            <div className="flex items-center gap-2">
              <span className="flex-1 text-xs font-medium text-fuchsia-200">
                组装后的完整提示词（上游 + 补充 + @展开）· {assembledPrompt.length} 字
              </span>
              <button
                type="button"
                aria-label="返回编辑补充提示词"
                onClick={() => setView("main")}
                className="rounded-full border border-white/10 px-3 py-1 text-xs hover:bg-white/5"
              >
                返回编辑
              </button>
            </div>
            <div className="agent-scroll mt-1.5 min-h-0 flex-1 overflow-y-auto rounded-2xl bg-black/40 px-3 py-2">
              {assembledPrompt ? (
                <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-[#e6e6eb]">{assembledPrompt}</p>
              ) : (
                <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                  还没有可组装的内容：连入上游文本/参考节点，或在补充提示词里写一句。
                </p>
              )}
            </div>
          </div>
        )}
        {view === "params" && (
          <div className="flex h-full flex-col gap-2.5 overflow-y-auto">
            <div className="flex items-center gap-2">
              <span className="flex-1 text-xs font-medium text-fuchsia-200">生成参数</span>
              <button
                type="button"
                aria-label="完成参数设置"
                onClick={() => setView("main")}
                className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-black hover:brightness-90"
              >
                完成
              </button>
            </div>
            {(kind === "image" || kind === "video") && (
              <Seg label="画幅" value={node.aspect} options={ASPECTS.map((a) => ({ value: a, label: a }))}
                onChange={(v) => onPatch(node.id, { aspect: v })} />
            )}
            {kind === "image" && (
              <>
                <Seg label="清晰度" value={imageRes}
                  options={[
                    { value: "1K", label: "标准 1K" },
                    { value: "2K", label: "高清 2K" },
                    { value: "4K", label: "最高 4K" },
                  ]}
                  onChange={(v) => onPatch(node.id, { resolution: v })} />
                <Seg label="数量" value={node.count}
                  options={[1, 2, 4].map((c) => ({ value: c, label: `${c}张` }))}
                  onChange={(v) => onPatch(node.id, { count: v })} />
              </>
            )}
            {kind === "video" && (
              <>
                <Seg label="清晰度" value={videoRes}
                  options={[{ value: "720p", label: "720P" }, { value: "1080p", label: "1080P" }]}
                  onChange={(v) => onPatch(node.id, { resolution: v })} />
                <Seg label="时长" value={node.duration}
                  options={videoDurationChoices(node.duration).map((d) => ({ value: d, label: `${d}s` }))}
                  onChange={(v) => onPatch(node.id, { duration: v })} />
              </>
            )}
            {kind === "audio" && (
              <Seg label="时长" value={node.duration}
                options={[5, 10, 15].map((d) => ({ value: d, label: `${d}s` }))}
                onChange={(v) => onPatch(node.id, { duration: v })} />
            )}
            {kind === "text" && (
              <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                文本生成没有画幅/时长参数，组装提示词会整段喂给 {kindMeta.model}。
              </p>
            )}
          </div>
        )}
      </div>

      {/* status line */}
      {generating && (
        <p className="flex items-center gap-1.5 pt-1.5 text-xs text-cyan-200" role="status">
          <span aria-hidden="true" className="h-3 w-3 animate-spin rounded-full border-2 border-cyan-300/25 border-t-cyan-300" />
          {genJob?.error?.startsWith("验字未通过")
            ? "验字发现错字，正在自动修字/重生成…"
            : jobProgressNote(genJob)
              ? jobProgressNote(genJob)
              : genJob?.status === "queued" || queueAhead > 0
                ? `排队中${queueAhead > 0 ? ` · 前面还有 ${queueAhead} 个生成任务` : ""}`
                : "生成中"}
          <span className="text-[var(--dim)]">
            {formatElapsed(node.generationStartedAt ?? genJob?.createdAt ?? null, now)} · 好了自动填回下游节点
          </span>
        </p>
      )}
      {genJob && (generating || genJob.status === "done" || genJob.status === "failed") && (
        <FiveStageTiming job={genJob} />
      )}
      {!generating && node.status === "failed" && (
        <p className="line-clamp-2 pt-1.5 text-xs leading-relaxed text-rose-300" role="status">
          生成失败：{node.generationError || genJob?.error || "没有返回原因，再试一次。"}
        </p>
      )}
      {cancelled && (
        <p className="pt-1.5 text-xs text-[var(--dim)]" role="status">
          已停止生成，后台即使生成完也不会填回。
        </p>
      )}

      {/* model + params + start */}
      <div className="flex items-center gap-2 pt-2.5">
        <select
          aria-label="生成模型"
          value={modelValue}
          onChange={(e) => onPatch(node.id, { genModel: e.target.value })}
          className="min-h-10 min-w-0 flex-1 rounded-full border border-white/10 bg-white/5 px-3 text-[13px] font-medium text-[var(--text)] outline-none"
        >
          {modelOptions.map((model) => (
            <option key={model} value={model}>
              {modelLabelFor(model)}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-label={`生成参数：${paramSummary}，点击修改`}
          onClick={() => setView(view === "params" ? "main" : "params")}
          className="min-h-10 shrink-0 rounded-full border border-white/10 bg-white/5 px-3.5 text-[13px] text-[#d8d8de] transition hover:bg-white/10"
        >
          {paramSummary}
        </button>
      </div>
      {isApiOnlyMuseModel(modelValue) && (
        <p className="pt-1 text-[11px] font-semibold text-amber-200" role="status">
          ⚠️ {apiOnlyDirectMessage(modelValue)}
        </p>
      )}
      {generating ? (
        <button
          type="button"
          aria-label={`停止生成：${node.title}`}
          onClick={() => onCancel(node)}
          className="mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-full bg-rose-500 text-[15px] font-semibold text-white shadow-[0_10px_28px_rgba(244,63,94,0.35)] transition hover:brightness-110 active:scale-[0.98]"
        >
          <IconStop size={15} /> 停止生成
        </button>
      ) : (
        <button
          type="button"
          aria-label={
            refImagesOver
              ? `参考图超限 ${counts.images}/${REF_IMAGE_LIMIT}，不能开始生成`
              : `开始生成：${node.title}`
          }
          disabled={refImagesOver}
          onClick={() => onGenerate(node)}
          className="mt-2 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-full bg-fuchsia-300 text-[15px] font-semibold text-[#2b0a2e] shadow-[0_10px_28px_rgba(232,121,249,0.35)] transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-rose-500/30 disabled:text-rose-200 disabled:shadow-none"
        >
          <IconSparkles size={16} />{" "}
          {refImagesOver
            ? `参考图超限 ${counts.images}/${REF_IMAGE_LIMIT}`
            : node.status === "failed"
              ? "重新开始生成"
              : "开始生成"}
        </button>
      )}
    </div>
  );
}

function NodeCard({
  node,
  selected,
  highlighted,
  dimmed,
  hideFloating,
  connectTarget,
  k,
  renaming,
  genJob,
  inView,
  nearView,
  onPatch,
  onRenameDone,
  onGenerateShots,
  onFillStoryboard,
  onRetry,
  onReshoot,
  onOpenVideo,
  onOpenImage,
  onRetryPoster,
  upstreamClips,
  downstreamNodes,
  assembledPrompt,
  queueAhead,
  onAddDownstream,
  onConfigGenerate,
  onCancelGenerate,
  sequenceClips,
  onSequenceReorder,
  onSequenceToTimeline,
  onSequenceAddSelected,
  onCreateSample,
  onConfirmSample,
  groupTitle,
  groupLocked,
  onOpenDetail,
}: {
  node: CanvasNode;
  // Owning group (for the 防误触 badge) + detail opener.
  groupTitle: string;
  groupLocked: boolean;
  onOpenDetail: (node: CanvasNode) => void;
  selected: boolean;
  highlighted: boolean;
  dimmed: boolean;
  // A drag (node move / port connect) is in flight: floating layers
  // on the card (the big +) hide until pointerup.
  hideFloating: boolean;
  // A port-drag line is hovering this node: releasing now connects
  // to it, so the card rings up and its facing port lights.
  connectTarget: boolean;
  k: number;
  renaming: boolean;
  genJob: GenJob | null;
  inView: boolean;
  // Within a generous margin of the viewport: media starts loading
  // from this (canvas math), not the browser's lazy heuristic.
  nearView: boolean;
  onPatch: (id: string, patch: Partial<CanvasNode>) => void;
  onRenameDone: () => void;
  onGenerateShots: (node: CanvasNode) => void;
  onFillStoryboard: (node: CanvasNode) => void;
  onRetry: (node: CanvasNode) => void;
  onReshoot: (node: CanvasNode) => void;
  onOpenVideo: (node: CanvasNode) => void;
  onOpenImage: (node: CanvasNode) => void;
  onRetryPoster: (node: CanvasNode) => void;
  // Direct parents, for the compose node's timeline strip and the
  // 生成配置 hub's input summary.
  upstreamClips: CanvasNode[];
  // Direct children + assembled prompt, 生成配置 hub only.
  downstreamNodes: CanvasNode[];
  assembledPrompt: string;
  // Active generation jobs ahead of this node's job (queue position).
  queueAhead: number;
  onAddDownstream: (node: CanvasNode) => void;
  onConfigGenerate: (node: CanvasNode) => void;
  onCancelGenerate: (node: CanvasNode) => void;
  // 序列 node: ordered clips + reorder / 入时间线 / add-selected.
  sequenceClips: CanvasNode[];
  onSequenceReorder: (node: CanvasNode, ids: string[]) => void;
  onSequenceToTimeline: (node: CanvasNode) => void;
  onSequenceAddSelected: (node: CanvasNode) => void;
  // 样片→正片 two-stage actions (image/video cards).
  onCreateSample: (node: CanvasNode) => void;
  onConfirmSample: (node: CanvasNode) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  // Where the + press started: a drag that starts on the + and
  // releases back on it must not also fire click and pop the menu.
  const plusDownRef = useRef<{ x: number; y: number } | null>(null);
  const generating = node.status === "generating";
  useEffect(() => {
    if (!generating) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [generating]);
  const meta = TYPE_META[node.type];
  const Icon = meta.icon;
  const status = STATUS_META[node.status];
  // v0.10.4: concise REAL failure reason for failed cards (1–2 lines).
  const failureText = conciseGenerationError(node.generationError || genJob?.error || "");
  const w = baseNodeW(node);
  const h = cardH(node);
  const cardScale = nodeScale(node);
  // Port dot stays ~14px on screen at any zoom; the invisible hit
  // area around it stays ~30px so touch still works zoomed out.
  const dot = clamp(16 / k, 8, 34);
  const hit = clamp(46 / k, 30, 76);
  const py = TITLE_H + cardH(node) / 2;

  const port = (side: "in" | "out") => (
    <div
      data-port={side}
      data-node-id={node.id}
      title={side === "in" ? "输入端口：把上游节点的线拖到这里" : "输出端口：拖到下游节点左侧圆点连线"}
      className="absolute z-10 grid cursor-crosshair place-items-center"
      style={{
        width: hit,
        height: hit,
        left: side === "in" ? -hit / 2 : w - hit / 2,
        top: py - hit / 2,
      }}
    >
      <span
        className="rounded-full border-2 transition-transform hover:scale-125"
        style={{
          width: dot,
          height: dot,
          background: selected || connectTarget ? "var(--accent)" : "#26262e",
          borderColor: selected || connectTarget ? "var(--accent)" : "#55555f",
          transform: connectTarget ? "scale(1.45)" : undefined,
          boxShadow: connectTarget ? "0 0 0 6px rgba(34,211,238,0.25)" : undefined,
        }}
      />
    </div>
  );

  const patchShot = (shotId: string, patch: Partial<Shot>) =>
    onPatch(node.id, { shots: node.shots.map((s) => (s.id === shotId ? { ...s, ...patch } : s)) });

  const reviewMeta = node.review !== "none" ? REVIEW_META[node.review] : null;
  const isTimeline = node.studioRole === "timeline" || node.type === "compose";
  // 三视图 → 分镜图 → 镜头视频 reference bar: chips naming the real
  // reference sources wired into this node, or a loud warning when
  // a stage is missing (frame without three-view, video without
  // frame) so the gap is visible before anyone hits 生成.
  // v0.11.0: paired audio tracks + per-clip offset for A/V-synced preview.
  const pairedAudios: AvAudioTrack[] = upstreamClips
    .filter((c) => c.type === "audio" && c.mediaUrl)
    .map((c) => ({ id: c.id, title: c.title, mediaUrl: c.mediaUrl }));
  const clipAudioOffsetMs =
    parseEditPlan(node.content).find((e) => e.audioOffsetMs !== 0)?.audioOffsetMs ?? 0;
  const refParents = [...upstreamClips]
    .filter((n) => referenceRoleOf(n))
    .sort((a, b) => referenceRoleRank(referenceRoleOf(a)) - referenceRoleRank(referenceRoleOf(b)));
  const frameParent = refParents.find((n) => referenceRoleOf(n) === "storyboard-frame");
  const threeViewParents = refParents.filter(
    (n) => referenceRoleOf(n) === "character-three-view",
  );
  const showRefBar =
    node.studioRole === "storyboard-frame" || node.studioRole === "shot-video";
  const refWarning =
    node.studioRole === "storyboard-frame" && !threeViewParents.length
      ? "⚠ 缺三视图参考：把出场角色三视图连到左侧，分镜图必须根据三视图生成"
      : node.studioRole === "storyboard-frame" &&
          !threeViewParents.some((n) => n.mediaUrl)
        ? "⚠ 三视图还没生成好，先生成三视图再生成分镜图"
        : node.studioRole === "shot-video" && !frameParent
          ? "⚠ 缺分镜图：先按三视图补分镜图，再生成视频"
          : node.studioRole === "shot-video" && frameParent && !frameParent.mediaUrl
            ? "⚠ 分镜图还没生成好，等分镜图完成再生成视频"
            : "";

  return (
    <div
      data-node={node.id}
      data-connect-target={connectTarget || undefined}
      className={`absolute ${highlighted || connectTarget ? "rounded-2xl" : ""} ${highlighted ? "node-highlight" : ""}`}
      style={{
        left: node.x,
        top: node.y,
        width: w,
        zIndex: selected || connectTarget ? 6 : 2,
        outline: connectTarget ? `${3 / k}px solid rgba(34,211,238,0.95)` : undefined,
        outlineOffset: connectTarget ? 5 / k : undefined,
        // Selection focus fade only (upstream/downstream stay bright).
        // 0.38, not near-invisible: at 0.14 the board looked like a
        // dark overlay was stuck over it.
        opacity: dimmed ? 0.38 : 1,
        transition: "opacity 0.2s",
        // 编组缩放： card scales around its top-left; nodeW/nodeHeight
        // already report the scaled size for bounds/edges.
        transform: cardScale !== 1 ? `scale(${cardScale})` : undefined,
        transformOrigin: "0 0",
      }}
    >
      {port("in")}
      {port("out")}
      {selected && !hideFloating && (
        <button
          type="button"
          aria-label={`添加下游节点：${node.title}`}
          title="添加下游节点（也可以从右侧圆点拖线到空白处）"
          data-node-quick-add="true"
          className="glass-circle node-quick-add absolute z-20 grid place-items-center rounded-full text-white"
          style={{
            width: 30,
            height: 30,
            left: w + 22 / k,
            top: py,
            transform: `translate(-50%, -50%) scale(${1 / k})`,
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            plusDownRef.current = { x: e.clientX, y: e.clientY };
          }}
          onClick={(e) => {
            e.stopPropagation();
            const down = plusDownRef.current;
            plusDownRef.current = null;
            if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) return;
            onAddDownstream(node);
          }}
        >
          <IconPlus size={14} />
        </button>
      )}

      {/* Title above the card. Drag/select handle = title bar (video card clicks play instead). */}
      <div className="flex cursor-grab items-center gap-1.5 px-0.5 active:cursor-grabbing" style={{ height: TITLE_H }}>
        <span style={{ color: meta.color }}>
          <Icon size={14} />
        </span>
        {renaming ? (
          <input
            aria-label="节点改名"
            autoFocus
            defaultValue={node.title}
            {...FIELDS.saveCanvas.nodes.title}
            onBlur={(e) => {
              onPatch(node.id, { title: e.target.value.trim() || node.title });
              onRenameDone();
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") onRenameDone();
            }}
            className="min-w-0 flex-1 rounded-md border border-cyan-300/50 bg-black/60 px-1.5 py-0.5 text-[13px] text-[var(--text)] outline-none"
          />
        ) : (
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#d8d8de]" title="双击改名">
            {node.title}
          </span>
        )}
        {node.studioRole && STUDIO_ROLE_LABEL[node.studioRole] && (
          <span className="shrink-0 rounded-full bg-rose-400/15 px-1.5 py-0.5 text-[10px] text-rose-300">
            {STUDIO_ROLE_LABEL[node.studioRole]}
            {node.episode > 0 ? ` · 第${node.episode}集` : ""}
          </span>
        )}
        {reviewMeta && (
          <span
            className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
            style={{ background: `${reviewMeta.color}22`, color: reviewMeta.color }}
          >
            {reviewMeta.label}
            {node.version ? ` ${node.version}` : ""}
          </span>
        )}
        {node.asset && (
          <span className="shrink-0 rounded-full bg-cyan-400/15 px-1.5 py-0.5 text-[10px] text-cyan-300">资产</span>
        )}
        {node.genStage === "sample" && (
          <span className="shrink-0 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">样片·待确认</span>
        )}
        {node.genStage === "final" && (
          <span className="shrink-0 rounded-full bg-emerald-400/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-200">正片</span>
        )}
        {node.referenceVideo && (node.type === "video" || node.type === "compose") && (
          <span
            className="shrink-0 rounded-full bg-rose-400/20 px-1.5 py-0.5 text-[10px] font-medium text-rose-200"
            title="已设为参考视频：连到生成配置/视频节点计入参考视频槽位，生成时参考其动作/运镜/节奏"
          >
            参考视频
          </span>
        )}
        {/^对标视频/.test(node.title) && (node.type === "video" || node.type === "compose") && (
          <span
            className="shrink-0 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200"
            title="对标视频：下游反推节点会下载它抽帧+转写，拆剧情结构/剪辑逻辑/提示词模板"
          >
            对标反推源
          </span>
        )}
        {node.locked && (
          <span
            className="flex shrink-0 items-center gap-0.5 rounded-full bg-amber-300 px-1.5 py-0.5 text-[10px] font-semibold text-[#3a2703]"
            title="已锁定资产：不会被重做、删除、移动或编辑，解锁后才能改"
          >
            <IconLock size={10} /> 已锁定
          </span>
        )}
        {groupLocked && !node.locked && (
          <span
            className="flex shrink-0 items-center gap-0.5 rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200"
            title={`在已锁定组「${groupTitle}」里防误触：拖不动、删不掉，点节点看详情，点组标题锁图标解锁`}
          >
            <IconLock size={10} /> 组已锁定
          </span>
        )}
        {node.status !== "draft" && (
          <span
            className="flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
            style={{ background: `${status.color}22`, color: status.color }}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${node.status === "generating" ? "status-blink" : ""}`} style={{ background: status.color }} />
            {status.label}
          </span>
        )}
        <button
          type="button"
          aria-label={`打开节点详情：${node.title}`}
          title="打开节点详情（点节点卡片也可以）"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenDetail(node);
          }}
          className="shrink-0 rounded-full bg-white/8 px-2 py-0.5 text-[10px] font-medium text-[#d8d8de] transition hover:bg-white/15 hover:text-white"
        >
          详情
        </button>
      </div>

      <div
        data-local-ref-invalid={(node as unknown as Record<string, unknown>).localRefInvalid === true ? "true" : undefined}
        className="glass-soft relative overflow-hidden rounded-[20px] border"
        style={{
          height: h,
          borderColor: selected ? "rgba(125,211,252,0.85)" : "rgba(255,255,255,0.12)",
          boxShadow: selected
            ? "inset 0 1px 0 rgba(255,255,255,0.35), 0 0 0 1.5px rgba(34,211,238,0.75), 0 0 26px rgba(34,211,238,0.28), 0 18px 44px rgba(0,0,0,0.55)"
            : undefined,
          opacity: node.review === "discarded" ? 0.45 : 1,
          filter: node.review === "discarded" ? "grayscale(0.7)" : undefined,
        }}
      >
        {(node.type === "image" || node.type === "video") &&
          (node.mediaUrl ? (
            node.type === "image" ? (
              <NodeImage
                key={`${node.mediaUrl}|${node.thumbUrl}`}
                node={node}
                nearView={nearView}
                onOpenBig={() => onOpenImage(node)}
              />
            ) : (
              <VideoNodePlayer
                key={node.mediaUrl}
                node={node}
                nearView={nearView}
                onOpenBig={() => onOpenVideo(node)}
                onRetryPoster={() => onRetryPoster(node)}
                pairedAudios={pairedAudios}
                audioOffsetMs={clipAudioOffsetMs}
              />
            )
          ) : (
            <div className="grid h-full place-items-center bg-[radial-gradient(120%_120%_at_50%_0%,#23232b_0%,#141419_70%)] px-5 text-center">
              <div className="space-y-2">
                <div className="flex justify-center text-[#55555f]">
                  <Icon size={44} />
                </div>
                <p className="text-sm font-medium text-[#c9c9d1]">
                  {node.localOnly ? "文件需重新拖入" : "上传或生成"}
                </p>
                <p
                  className={`text-xs leading-relaxed ${
                    node.status === "failed" && failureText
                      ? "line-clamp-2 text-rose-200"
                      : "text-[var(--dim)]"
                  }`}
                  title={node.status === "failed" && failureText ? failureText : undefined}
                >
                  {node.localOnly
                    ? "上次拖入的文件太大没能存下，刷新后要重新拖一次"
                    : node.status === "failed"
                      ? failureText || "上次生成没成功，点下面「重试」直接在画布里重新生成"
                      : "把文件拖进画布，或选中后在底部写提示词点「立即生成」，直接在画布里出图"}
                </p>
              </div>
            </div>
          ))}

        {node.type === "config" && (
          <ConfigCard
            node={node}
            parents={upstreamClips}
            downstream={downstreamNodes}
            assembledPrompt={assembledPrompt}
            genJob={genJob}
            queueAhead={queueAhead}
            onPatch={onPatch}
            onGenerate={onConfigGenerate}
            onCancel={onCancelGenerate}
          />
        )}

        {node.type === "compose" && (
          <div className="flex h-full flex-col">
            <div className="relative min-h-0 flex-1">
              {node.mediaUrl ? (
                <VideoNodePlayer
                  key={node.mediaUrl}
                  node={node}
                  nearView={nearView}
                  onOpenBig={() => onOpenVideo(node)}
                  onRetryPoster={() => onRetryPoster(node)}
                  pairedAudios={pairedAudios}
                  audioOffsetMs={clipAudioOffsetMs}
                />
              ) : (
                <div className="grid h-full place-items-center bg-[radial-gradient(120%_120%_at_50%_0%,#173042_0%,#0b1220_72%)] px-5 text-center">
                  <div className="space-y-2">
                    <div className="flex justify-center text-cyan-300/80">
                      <IconCompose size={44} />
                    </div>
                    <p className="text-sm font-medium text-[#dbeafe]">
                      {upstreamClips.some((c) => c.type === "video" || c.type === "compose")
                        ? `${upstreamClips.filter((c) => c.type === "video" || c.type === "compose").length} 个片段已连入`
                        : "视频合成"}
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--dim)]">
                      {node.status === "failed"
                        ? conciseGenerationError(node.generationError || genJob?.error || "") ||
                          "上次合成没成功，看下面原因，点「重新合成」再试"
                        : "把视频 / 音频节点连到左侧，点下面「合成」拼成一条成片"}
                    </p>
                  </div>
                </div>
              )}
            </div>
            <ComposeTimeline clips={upstreamClips} />
          </div>
        )}

        {node.type === "audio" && (
          <div className="flex h-full flex-col justify-center gap-2.5 px-4">
            <div className="flex h-9 items-center gap-[3px]" aria-hidden="true">
              {Array.from({ length: 42 }, (_, i) => (
                <span
                  key={i}
                  className="w-[3px] shrink-0 rounded-full"
                  style={{
                    height: `${22 + Math.abs(Math.sin(i * 1.7)) * 72}%`,
                    background: node.mediaUrl ? "#fbbf24" : "#3a3a44",
                    opacity: node.mediaUrl ? 0.9 : 1,
                  }}
                />
              ))}
            </div>
            {node.mediaUrl ? (
              <MediaAudio src={node.mediaUrl} controls preload="none" className="w-full" />
            ) : (
              <p className="text-xs text-[var(--dim)]">
                {node.localOnly ? "文件需重新拖入" : node.status === "failed" ? "生成失败，点「重试」重新生成" : "上传或生成 · 选中后在底部写配音 / BGM 描述点「立即生成」"}
              </p>
            )}
          </div>
        )}

        {node.type === "text" && (
          <div className="h-full overflow-hidden px-4 py-3.5">
            {node.content.trim() ? (
              <p className="whitespace-pre-wrap text-[15px] leading-relaxed text-[#e6e6eb]">{node.content}</p>
            ) : (
              <p className="text-sm leading-relaxed text-[var(--dim)]">空文本节点。选中后在底部生成器里写提示词，或双击直接编辑。</p>
            )}
          </div>
        )}

        {node.type === "script" && (
          <div className="flex h-full flex-col">
            <div
              className="grid shrink-0 items-center gap-1 border-b border-white/5 px-2.5 text-[11px] text-[var(--dim)]"
              style={{ gridTemplateColumns: "28px 38px 44px 1fr 1fr 18px", height: 42 }}
            >
              <span>镜号</span>
              <span>时长</span>
              <span>景别</span>
              <span>画面提示词</span>
              <span>台词</span>
              <span />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {node.shots.map((shot) => (
                <div
                  key={shot.id}
                  className="grid items-start gap-1 border-b border-white/5 px-2.5 py-2"
                  style={{ gridTemplateColumns: "28px 38px 44px 1fr 1fr 18px", minHeight: shotRowH(shot) }}
                >
                  <input aria-label={`镜号 ${shot.no}`} value={shot.no} {...FIELDS.saveCanvas.nodes.shots.no}
                    onChange={(e) => patchShot(shot.id, { no: e.target.value })}
                    className="w-full min-w-0 bg-transparent text-[13px] text-[var(--dim)] outline-none" />
                  <input aria-label={`镜头 ${shot.no} 时长`} value={shot.duration} {...FIELDS.saveCanvas.nodes.shots.duration}
                    onChange={(e) => patchShot(shot.id, { duration: e.target.value })}
                    className="w-full min-w-0 bg-transparent text-[13px] outline-none" />
                  <input aria-label={`镜头 ${shot.no} 景别`} value={shot.shot} {...FIELDS.saveCanvas.nodes.shots.shot}
                    onChange={(e) => patchShot(shot.id, { shot: e.target.value })}
                    className="w-full min-w-0 bg-transparent text-[13px] outline-none" />
                  <textarea aria-label={`镜头 ${shot.no} 画面提示词`} value={shot.visual} {...FIELDS.saveCanvas.nodes.shots.visual}
                    rows={clamp(Math.ceil(shot.visual.length / 6.5), 1, 5)}
                    onChange={(e) => patchShot(shot.id, { visual: e.target.value })}
                    className="w-full min-w-0 resize-none bg-transparent text-[13px] leading-snug outline-none" />
                  <textarea aria-label={`镜头 ${shot.no} 台词`} value={shot.dialogue} {...FIELDS.saveCanvas.nodes.shots.dialogue}
                    rows={clamp(Math.ceil(shot.dialogue.length / 6.5), 1, 5)}
                    onChange={(e) => patchShot(shot.id, { dialogue: e.target.value })}
                    className="w-full min-w-0 resize-none bg-transparent text-[13px] leading-snug text-[#c9c9d1] outline-none" />
                  <button type="button" aria-label={`删除镜头 ${shot.no}`}
                    onClick={() => onPatch(node.id, { shots: node.shots.filter((s) => s.id !== shot.id) })}
                    className="grid h-6 w-5 place-items-center rounded text-[var(--dim)] hover:text-rose-300">
                    <IconX size={12} />
                  </button>
                </div>
              ))}
              {node.shots.length === 0 && (
                <p className="px-3 py-4 text-sm text-[var(--dim)]">还没有分镜。选中后在底部写一句话故事，点「立即生成分镜表」直接拆好，或手动添加一行。</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2 border-t border-white/5 px-2.5" style={{ height: 54 }}>
              <button type="button" aria-label="添加一行分镜"
                onClick={() =>
                  onPatch(node.id, {
                    shots: [...node.shots, { id: uid(), no: String(node.shots.length + 1), duration: "4s", shot: "", visual: "", dialogue: "" }],
                  })
                }
                className="flex items-center gap-1 rounded-full border border-white/10 px-2.5 py-1.5 text-xs hover:bg-white/5">
                <IconPlus size={13} /> 添加一行
              </button>
              <span className="flex-1" />
              <button type="button" aria-label="按三视图生成分镜图"
                title="逐镜建分镜图节点，以出场角色三视图+场景图为参考生成，并连到对应镜头视频"
                onClick={() => onGenerateShots(node)}
                className="flex items-center gap-1.5 rounded-full bg-white px-3.5 py-1.5 text-[13px] font-semibold text-black transition hover:brightness-90">
                <IconImage size={14} /> 按三视图生成分镜图
              </button>
            </div>
          </div>
        )}
        {node.type === "sequence" && (
          <div className="flex h-full flex-col" onPointerDown={(e) => e.stopPropagation()}>
            <div className="flex shrink-0 items-center gap-2 border-b border-white/5 px-3.5 py-2.5">
              <span className="text-orange-300"><IconFilm size={15} /></span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                {sequenceClips.length} 个镜头 · 按顺序入时间线
              </span>
              <span className="shrink-0 text-[11px] text-[var(--dim)]">
                总时长约 {sequenceClips.reduce((sum, c) => sum + (c.type === "audio" ? 0 : c.duration), 0)}s
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
              {sequenceClips.length === 0 ? (
                <p className="px-2 py-3 text-[13px] leading-relaxed text-[var(--dim)]">
                  还没有镜头：把视频节点拖线连到序列左侧，或框选视频点「编成序列」，也可以先选中镜头再点下面「加入选中镜头」。
                </p>
              ) : (
                sequenceClips.map((clip, i) => (
                  <div key={clip.id} className="flex items-center gap-2 rounded-xl px-1.5 py-1 hover:bg-white/[0.04]">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-orange-400/15 text-[11px] font-bold text-orange-200">
                      {i + 1}
                    </span>
                    {clip.posterUrl ? (
                      <MediaImg src={clip.posterUrl} alt="" loading="lazy" decoding="async" className="h-8 w-11 shrink-0 rounded-lg object-cover" />
                    ) : (
                      <span className="grid h-8 w-11 shrink-0 place-items-center rounded-lg bg-white/5 text-[10px] text-[var(--dim)]">
                        {clip.type === "audio" ? "音频" : "视频"}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px]">{clip.title}</span>
                      <span className="block text-[11px] text-[var(--dim)]">
                        {clip.mediaUrl ? "已生成" : "待生成"} · {clip.duration}s
                      </span>
                    </span>
                    <button type="button" aria-label={`上移镜头：${clip.title}`} disabled={i === 0}
                      onClick={() => {
                        const ids = sequenceClips.map((c) => c.id);
                        const prev = ids[i - 1];
                        if (prev) { ids[i - 1] = clip.id; ids[i] = prev; onSequenceReorder(node, ids); }
                      }}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#c9c9d1] hover:bg-white/10 disabled:opacity-30">
                      <IconChevronUp size={14} />
                    </button>
                    <button type="button" aria-label={`下移镜头：${clip.title}`} disabled={i === sequenceClips.length - 1}
                      onClick={() => {
                        const ids = sequenceClips.map((c) => c.id);
                        const next = ids[i + 1];
                        if (next) { ids[i + 1] = clip.id; ids[i] = next; onSequenceReorder(node, ids); }
                      }}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#c9c9d1] hover:bg-white/10 disabled:opacity-30">
                      <IconChevronDown size={14} />
                    </button>
                    <button type="button" aria-label={`从序列移除：${clip.title}`}
                      onClick={() => onSequenceReorder(node, sequenceClips.filter((c) => c.id !== clip.id).map((c) => c.id))}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-rose-500/20 hover:text-rose-200">
                      <IconX size={13} />
                    </button>
                  </div>
                ))
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-white/5 px-2.5 py-2">
              <button type="button" aria-label={`入时间线：${node.title}`}
                onClick={() => onSequenceToTimeline(node)}
                className="flex min-h-10 items-center gap-1.5 rounded-full bg-orange-400 px-4 py-1.5 text-[13px] font-semibold text-black transition hover:brightness-110 active:scale-[0.98]">
                <IconCompose size={14} /> 入时间线
              </button>
              <button type="button" aria-label={`加入选中镜头到序列：${node.title}`}
                onClick={() => onSequenceAddSelected(node)}
                className="min-h-10 rounded-full bg-white/6 px-3 py-1.5 text-[13px] text-[#d8d8de] hover:bg-white/10">
                加入选中镜头
              </button>
              <button type="button" aria-label={`按镜号排序序列：${node.title}`}
                onClick={() =>
                  onSequenceReorder(
                    node,
                    [...sequenceClips]
                      .sort((a, b) => a.title.localeCompare(b.title, "zh-CN", { numeric: true }))
                      .map((c) => c.id),
                  )
                }
                className="min-h-10 rounded-full bg-white/6 px-3 py-1.5 text-[13px] text-[#d8d8de] hover:bg-white/10">
                按镜号排序
              </button>
            </div>
          </div>
        )}
        {((node as unknown as Record<string, unknown>).localRefInvalid === true || node.localOnly) && (
          <div
            role="status"
            className="pointer-events-none absolute inset-x-1.5 bottom-1.5 z-10 rounded-xl bg-rose-500/90 px-2 py-1 text-center text-[10px] font-semibold text-white shadow-lg"
          >
            {LOCAL_REF_INVALID_TEXT}
          </div>
        )}
      </div>

      {meta.media && node.type !== "compose" && node.content.trim() && (
        <p className="mt-1.5 line-clamp-2 px-0.5 text-xs leading-snug text-[var(--dim)]">{node.content}</p>
      )}

      {showRefBar && (
        <div
          className="mt-1.5 flex min-h-[30px] items-center gap-1.5 px-0.5"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {refWarning ? (
            <span className="min-w-0 flex-1 truncate rounded-full bg-amber-400/15 px-2.5 py-1 text-[11px] font-medium text-amber-200" title={refWarning}>
              {refWarning}
            </span>
          ) : (
            <span
              className="min-w-0 flex-1 truncate rounded-full bg-cyan-400/10 px-2.5 py-1 text-[11px] text-cyan-200"
              title={`参考：${refParents.map((n) => n.title).join("、")}`}
            >
              参考：{refParents.map((n) => n.title).join("、")}
            </span>
          )}
          {node.studioRole === "shot-video" && !frameParent && (
            <button
              type="button"
              aria-label={`补分镜图：${node.title}`}
              onClick={() => onFillStoryboard(node)}
              className="shrink-0 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
            >
              补分镜图
            </button>
          )}
        </div>
      )}

      {/* 视频合成 action bar: merge upstream clips into one film. */}
      {node.type === "compose" && (
        <div className="mt-2 flex items-center gap-2" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            aria-label={`合成成片：${node.title}`}
            disabled={generating}
            onClick={() => onRetry(node)}
            className="flex min-h-10 items-center gap-1.5 rounded-full bg-cyan-300 px-5 text-sm font-semibold text-[#04121d] shadow-[0_8px_24px_rgba(34,211,238,0.35)] transition hover:brightness-110 active:scale-[0.97] disabled:cursor-wait disabled:opacity-60"
          >
            <IconCompose size={16} />
            {generating ? "合成中…" : node.mediaUrl ? "重新合成" : "合成"}
          </button>
          <span className="text-xs text-[var(--dim)]">
            {upstreamClips.filter((c) => c.type === "video" || c.type === "compose").length} 个视频
            {upstreamClips.some((c) => c.type === "audio")
              ? ` · ${upstreamClips.filter((c) => c.type === "audio").length} 条音频`
              : ""}
          </span>
        </div>
      )}


      {/* 样片→正片 action bar (image/video cards) */}
      {(node.type === "image" || node.type === "video") && (
        <div className="mt-2 flex items-center gap-1.5" onPointerDown={(e) => e.stopPropagation()}>
          {node.genStage === "none" && (
            <button type="button" aria-label={`先出样片验证：${node.title}`}
              title="就在本节点低清出样片验证方向，确认后原地升级高清正片，不另建节点，省额度"
              onClick={() => onCreateSample(node)}
              className="flex min-h-9 items-center gap-1 rounded-full bg-amber-400/15 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-400/25 active:scale-[0.98]">
              <IconSparkles size={13} /> 先出样片
            </button>
          )}
          {node.genStage === "sample" && (
            <>
              <span className="rounded-full bg-amber-400/12 px-2.5 py-1.5 text-[11px] text-amber-200">
                样片{node.mediaUrl ? "已出，方向对了就确认原地升级" : "待生成，点立即生成就在本节点出样片"}
              </span>
              <button type="button" aria-label={node.mediaUrl ? `确认样片出正片：${node.title}` : `样片还没生成，先生成样片：${node.title}`}
                title={node.mediaUrl ? "样片方向确认，在本节点原地出高清正片" : "先生成并看过样片，才能确认出正片"}
                disabled={generating || !node.mediaUrl}
                onClick={() => onConfirmSample(node)}
                className="flex min-h-9 items-center gap-1 rounded-full bg-emerald-400 px-3.5 py-1.5 text-xs font-semibold text-black transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50">
                <IconCheck size={13} /> 确认出正片
              </button>
            </>
          )}
          {node.genStage === "final" && (
            <span className="rounded-full bg-emerald-400/12 px-2.5 py-1.5 text-[11px] text-emerald-200">
              正片 · 样片确认后原地升级
            </span>
          )}
        </div>
      )}

      {/* 短剧工作室 review bar: 确认 / 弃用 / 重拍 (+ 时间线一键合成） */}
      {reviewMeta && (
        <div
          className="mt-2 flex items-center gap-1.5"
          onPointerDown={(e) => e.stopPropagation()}
        >
          {isTimeline && (
            <button
              type="button"
              aria-label={`一键合成整集：${node.title}`}
              disabled={generating}
              onClick={() => onRetry(node)}
              className="flex items-center gap-1 rounded-full bg-rose-400 px-3 py-1.5 text-xs font-semibold text-black transition hover:brightness-110 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
            >
              <IconFilm size={13} />
              {generating ? "合成中…" : node.mediaUrl ? "重新合成" : "一键合成"}
            </button>
          )}
          {node.review !== "confirmed" && (
            <button
              type="button"
              aria-label={`确认节点：${node.title}`}
              onClick={() => onPatch(node.id, { review: "confirmed" })}
              className="flex items-center gap-1 rounded-full bg-emerald-400/15 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-400/25 active:scale-[0.98]"
            >
              <IconCheck size={13} /> 确认
            </button>
          )}
          {node.review !== "discarded" ? (
            <button
              type="button"
              aria-label={`弃用节点：${node.title}`}
              onClick={() => onPatch(node.id, { review: "discarded" })}
              className="rounded-full bg-white/5 px-3 py-1.5 text-xs text-[#c9c9d1] transition hover:bg-rose-500/20 hover:text-rose-200 active:scale-[0.98]"
            >
              弃用
            </button>
          ) : (
            <button
              type="button"
              aria-label={`恢复待确认：${node.title}`}
              onClick={() => onPatch(node.id, { review: "pending" })}
              className="rounded-full bg-white/5 px-3 py-1.5 text-xs text-[#c9c9d1] transition hover:bg-white/10 active:scale-[0.98]"
            >
              恢复
            </button>
          )}
          {!isTimeline && (
            <button
              type="button"
              aria-label={`重拍节点：${node.title}（生成新版本 ${bumpVersion(node.version)}）`}
              disabled={generating}
              onClick={() => onReshoot(node)}
              className="flex items-center gap-1 rounded-full bg-white/5 px-3 py-1.5 text-xs text-[#c9c9d1] transition hover:bg-white/10 hover:text-white active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
            >
              <IconSparkles size={13} /> 重拍 {bumpVersion(node.version)}
            </button>
          )}
        </div>
      )}
      {generating && node.type !== "config" && (
        <div
          className="absolute left-0 z-10 flex flex-col items-center justify-center gap-2 rounded-2xl px-5 text-center"
          style={{
            top: TITLE_H,
            width: w,
            height: h,
            background: "rgba(255,255,255,0.68)",
          }}
        >
          <span
            aria-hidden="true"
            className="h-9 w-9 animate-spin rounded-full border-[3px] border-cyan-300/25 border-t-cyan-300"
          />
          <p className="text-sm font-medium text-cyan-100">
            {genJob?.error?.startsWith("验字未通过")
              ? "验字发现错字，正在自动修字/重生成…"
              : jobProgressNote(genJob)
                ? jobProgressNote(genJob)
                : genJob?.status === "queued" || queueAhead > 0
                  ? `排队中${queueAhead > 0 ? ` · 前面还有 ${queueAhead} 个` : "，马上开始生成…"}`
                  : "生成中…"}
          </p>
          <p className="text-xs text-[#b9b9c2]">
            {formatElapsed(node.generationStartedAt ?? genJob?.createdAt ?? null, now)}
            {" · "}好了会自动出现在这里
          </p>
          <button
            type="button"
            aria-label={`停止生成：${node.title}`}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onCancelGenerate(node);
            }}
            className="mt-1 flex items-center gap-1.5 rounded-full bg-rose-500 px-4 py-1.5 text-[13px] font-semibold text-white transition hover:brightness-110 active:scale-[0.98]"
          >
            <IconStop size={13} /> 停止生成
          </button>
        </div>
      )}
      {node.status === "failed" && node.type !== "config" && (
        <div
          className="absolute left-0 z-20 rounded-xl border border-rose-300/25 bg-[#1c1116]/95 px-3.5 py-2.5 shadow-xl"
          style={{
            top:
              TITLE_H +
              h +
              (meta.media && node.type !== "compose" && node.content.trim() ? 44 : 8) +
              (reviewMeta ? 42 : 0) +
              (node.type === "compose" ? 46 : 0),
            width: w,
          }}
        >
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-rose-200">生成失败</p>
              <p className="mt-0.5 line-clamp-3 text-xs leading-relaxed text-[#d8d8de]">
                {node.generationError || genJob?.error || "没有返回原因，再试一次。"}
              </p>
            </div>
            {inView && (
              <button
                type="button"
                aria-label={`关闭失败提示：${node.title}`}
                onClick={() => onPatch(node.id, { status: "draft", generationError: "" })}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-[var(--text)]"
              >
                <IconX size={13} />
              </button>
            )}
          </div>
          {inView && (
            <button
              type="button"
              aria-label={`重试生成：${node.title}`}
              onClick={() => onRetry(node)}
              className="mt-2 flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-[13px] font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
            >
              <IconSparkles size={14} /> 重试生成
            </button>
          )}
        </div>
      )}
    </div>
  );
}


/* ------------------------------------------------------------------ */
/* 待确认 / 已确认清单弹窗                                               */
/*                                                                    */
/* Tapping 待确认 N (or 已确认 N) opens the full list instead of      */
/* only dimming the canvas: every node in that review state with     */
/* thumbnail, role, group/episode, version and generation status;    */
/* tap a row to locate it on the canvas, confirm/discard inline, or  */
/* multi-select for batch confirm/discard. State lives on the nodes  */
/* themselves, so it persists through the normal autosave.           */
/* ------------------------------------------------------------------ */

const REVIEW_ROLE_LABEL: Record<string, string> = {
  outline: "剧本",
  character: "角色三视图",
  scene: "场景",
  prop: "道具",
  "episode-script": "分镜表",
  "storyboard-frame": "分镜图",
  "shot-video": "镜头视频",
  dubbing: "配音",
  timeline: "时间线",
  doctor: "剧本医生",
};

function reviewNodeTypeLabel(node: CanvasNode): string {
  return REVIEW_ROLE_LABEL[node.studioRole] ?? TYPE_META[node.type].label;
}

function ReviewListModal({
  kind,
  nodes,
  groups,
  onClose,
  onLocate,
  onSetReview,
}: {
  kind: "pending" | "confirmed";
  nodes: CanvasNode[];
  groups: CanvasGroup[];
  onClose: () => void;
  onLocate: (node: CanvasNode) => void;
  onSetReview: (ids: string[], review: "pending" | "confirmed" | "discarded") => void;
}) {
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [groupFilter, setGroupFilter] = useState("all");
  const [checked, setChecked] = useState<string[]>([]);
  const listAll = nodes.filter((n) => n.review === kind);
  const typeOptions = [...new Set(listAll.map((n) => reviewNodeTypeLabel(n)))];
  const groupTitleOf = (node: CanvasNode) =>
    groups.find((g) => g.id === node.groupId)?.title ?? "";
  const groupOptions = [...new Set(listAll.map(groupTitleOf).filter(Boolean))];
  const filtered = listAll.filter((n) => {
    if (query.trim() && !n.title.includes(query.trim())) return false;
    if (typeFilter !== "all" && reviewNodeTypeLabel(n) !== typeFilter) return false;
    if (groupFilter !== "all" && groupTitleOf(n) !== groupFilter) return false;
    return true;
  });
  const effectiveChecked = checked.filter((id) => listAll.some((n) => n.id === id));
  const allFilteredChecked =
    filtered.length > 0 && filtered.every((n) => effectiveChecked.includes(n.id));
  const statusLabel = (node: CanvasNode) =>
    node.status === "done"
      ? "已生成"
      : node.status === "generating"
        ? "生成中"
        : node.status === "failed"
          ? "生成失败"
          : "未生成";
  const thumbOf = (node: CanvasNode) =>
    node.thumbUrl ||
    node.posterUrl ||
    (node.type === "image" && node.mediaUrl && !node.mediaUrl.startsWith("blob:")
      ? node.mediaUrl
      : "");
  const toggleChecked = (id: string) =>
    setChecked((list) =>
      list.includes(id) ? list.filter((x) => x !== id) : [...list, id],
    );
  const batch = (review: "pending" | "confirmed" | "discarded") => {
    if (!effectiveChecked.length) return;
    onSetReview(effectiveChecked, review);
    setChecked([]);
  };
  const title = kind === "pending" ? "待确认清单" : "已确认清单";
  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/60 backdrop-blur-[2px] sm:items-center sm:p-6"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={title}
        className="glass-strong sheet-up flex max-h-[92dvh] w-full flex-col rounded-t-[28px] pb-safe sm:max-w-[640px] sm:rounded-[28px]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-5 pb-2 pt-4">
          <h2 className="text-base font-semibold">{title}</h2>
          <span
            className="rounded-full px-2 py-0.5 text-xs font-medium"
            style={{
              background: kind === "pending" ? "rgba(251,191,36,0.16)" : "rgba(52,211,153,0.16)",
              color: kind === "pending" ? "#fcd34d" : "#6ee7b7",
            }}
          >
            {listAll.length} 个
          </span>
          <span className="flex-1" />
          <button
            type="button"
            aria-label={`关闭${title}`}
            onClick={onClose}
            className="grid h-9 w-9 place-items-center rounded-full text-[#c9c9d1] transition hover:bg-white/10 hover:text-white"
          >
            <IconX size={17} />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
          <input
            aria-label="搜索节点标题"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索标题…"
            className="min-w-[140px] flex-1 rounded-full border border-white/10 bg-black/40 px-3.5 py-2 text-sm outline-none placeholder:text-[var(--dim)] focus:border-cyan-300/40"
          />
          <select
            aria-label="按类型筛选"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-full border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none"
          >
            <option value="all">全部类型</option>
            {typeOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            aria-label="按分组筛选"
            value={groupFilter}
            onChange={(e) => setGroupFilter(e.target.value)}
            className="rounded-full border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none"
          >
            <option value="all">全部分组</option>
            {groupOptions.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        </div>
        <div className="agent-scroll min-h-0 flex-1 overflow-y-auto px-3 pb-2">
          {listAll.length === 0 ? (
            <p className="px-3 py-10 text-center text-sm text-[var(--dim)]">
              {kind === "pending"
                ? "全部确认完了，没有待确认节点。"
                : "还没有已确认节点。"}
            </p>
          ) : filtered.length === 0 ? (
            <p className="px-3 py-10 text-center text-sm text-[var(--dim)]">
              没有符合筛选的节点，换个关键词或类型试试。
            </p>
          ) : (
            filtered.map((node) => {
              const thumb = thumbOf(node);
              const Icon = TYPE_META[node.type].icon;
              const meta = [
                reviewNodeTypeLabel(node),
                groupTitleOf(node),
                node.episode > 0 ? `第${node.episode}集` : "",
                node.version,
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <div
                  key={node.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`定位节点：${node.title}`}
                  onClick={() => onLocate(node)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") onLocate(node);
                  }}
                  className="flex cursor-pointer items-center gap-3 rounded-2xl px-2 py-2 transition hover:bg-white/5"
                >
                  <input
                    type="checkbox"
                    aria-label={`选择节点：${node.title}`}
                    checked={effectiveChecked.includes(node.id)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleChecked(node.id)}
                    className="h-5 w-5 shrink-0 accent-cyan-300"
                  />
                  {thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      loading="lazy"
                      className="h-14 w-14 shrink-0 rounded-xl object-cover"
                    />
                  ) : (
                    <span className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-white/5 text-[var(--dim)]">
                      <Icon size={22} />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-[var(--text)]">
                      {node.title}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-[var(--dim)]">
                      {meta}
                    </span>
                    <span
                      className="mt-1 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-medium"
                      style={{
                        background: `${STATUS_META[node.status].color}22`,
                        color: STATUS_META[node.status].color,
                      }}
                    >
                      {statusLabel(node)}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
                    {kind === "pending" ? (
                      <button
                        type="button"
                        aria-label={`确认节点：${node.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetReview([node.id], "confirmed");
                        }}
                        className="rounded-full bg-emerald-400/15 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-400/25 active:scale-[0.98]"
                      >
                        确认
                      </button>
                    ) : (
                      <button
                        type="button"
                        aria-label={`恢复待确认：${node.title}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSetReview([node.id], "pending");
                        }}
                        className="rounded-full bg-white/5 px-3 py-1.5 text-xs text-[#c9c9d1] transition hover:bg-white/10 active:scale-[0.98]"
                      >
                        恢复待确认
                      </button>
                    )}
                    <button
                      type="button"
                      aria-label={`弃用节点：${node.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSetReview([node.id], "discarded");
                      }}
                      className="rounded-full bg-white/5 px-3 py-1.5 text-xs text-[#c9c9d1] transition hover:bg-rose-500/20 hover:text-rose-200 active:scale-[0.98]"
                    >
                      弃用
                    </button>
                  </span>
                </div>
              );
            })
          )}
        </div>
        {listAll.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 border-t border-white/5 px-5 py-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm text-[#c9c9d1]">
              <input
                type="checkbox"
                aria-label="全选当前筛选节点"
                checked={allFilteredChecked}
                onChange={() =>
                  setChecked(
                    allFilteredChecked ? [] : filtered.map((n) => n.id),
                  )
                }
                className="h-5 w-5 accent-cyan-300"
              />
              全选
            </label>
            <span className="text-xs text-[var(--dim)]">
              已选 {effectiveChecked.length} 个
            </span>
            <span className="flex-1" />
            {kind === "pending" ? (
              <button
                type="button"
                aria-label="批量确认所选节点"
                disabled={!effectiveChecked.length}
                onClick={() => batch("confirmed")}
                className="rounded-full bg-emerald-400 px-4 py-2 text-sm font-semibold text-black transition hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
              >
                批量确认
              </button>
            ) : (
              <button
                type="button"
                aria-label="批量恢复待确认所选节点"
                disabled={!effectiveChecked.length}
                onClick={() => batch("pending")}
                className="rounded-full bg-white/10 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/15 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
              >
                批量恢复待确认
              </button>
            )}
            <button
              type="button"
              aria-label="批量弃用所选节点"
              disabled={!effectiveChecked.length}
              onClick={() => batch("discarded")}
              className="rounded-full bg-rose-500/15 px-4 py-2 text-sm font-medium text-rose-200 transition hover:bg-rose-500/25 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
            >
              批量弃用
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Floating generator panel — the core interaction                    */
/* ------------------------------------------------------------------ */

function Seg<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  // v0.9.7: flat clean segmented control (Liquid Glass theme removed).
  const current = options.find((opt) => opt.value === value) ?? options[0];
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <span className="mr-0.5 hidden text-[11px] text-[var(--dim)] sm:inline">{label}</span>
      <GlassSegmented
        kind="radio"
        value={current === undefined ? null : String(current.value)}
        onValueChange={(v) => {
          const hit = options.find((opt) => String(opt.value) === v);
          if (hit) onChange(hit.value);
        }}
        aria-label={label}
        className="seg-glass"
      >
        {options.map((opt) => (
          <GlassSegmentedItem key={String(opt.value)} value={String(opt.value)}>
            {opt.label}
          </GlassSegmentedItem>
        ))}
      </GlassSegmented>
    </div>
  );
}

/* 选段合成细化 editor inside the compose node's generator panel:
   reorder the wired clips, trim each clip's in/out points, pick the
   transition into the next clip, then 合成并导出. The plan is saved
   into the compose node's content (see formatEditPlan) and the
   merge job applies it for real with ffmpeg. */
function EditPlanEditor({
  node,
  clips,
  audios,
  onPatch,
  onGenerate,
  showToast,
}: {
  node: CanvasNode;
  clips: CanvasNode[];
  audios: CanvasNode[];
  onPatch: (id: string, patch: Partial<CanvasNode>) => void;
  onGenerate: (node: CanvasNode) => void;
  showToast: (msg: string) => void;
}) {
  const clipIdsKey = clips.map((c) => c.id).join(",");
  const [edits, setEdits] = useState<ClipEdit[]>([]);
  const [dirty, setDirty] = useState(false);

  // (Re)build the editor rows from the saved plan whenever the
  // compose node or its wired clip set changes. Clips not in the
  // saved plan append at the end, whole-clip, hard cut.
  useEffect(() => {
    const saved = parseEditPlan(node.content);
    const byId = new Map(clips.map((c) => [c.id, c]));
    const rows: ClipEdit[] = [];
    for (const edit of saved) {
      if (byId.has(edit.nodeId) && !rows.some((r) => r.nodeId === edit.nodeId)) {
        rows.push(edit);
      }
    }
    for (const clip of clips) {
      if (!rows.some((r) => r.nodeId === clip.id)) {
        rows.push({ nodeId: clip.id, trimStart: 0, trimEnd: null, transition: "硬切", audioOffsetMs: 0 });
      }
    }
    setEdits(rows);
    setDirty(false);
    // node.content is the saved plan source; re-running on every
    // keystroke in the prompt box would fight the editor, so key on
    // the node + clip set only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [node.id, clipIdsKey]);

  if (!clips.length) {
    return (
      <div className="mt-2 rounded-2xl border border-dashed border-white/20 px-3.5 py-3 text-xs leading-relaxed text-[var(--dim)]">
        还没连片段：把视频节点拖线连到这个合成节点左侧，这里就能排顺序、裁剪每段、选转场，再合成导出成片。
      </div>
    );
  }

  const byId = new Map(clips.map((c) => [c.id, c]));
  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= edits.length) return;
    const next = [...edits];
    const [row] = next.splice(index, 1);
    if (!row) return;
    next.splice(target, 0, row);
    setEdits(next);
    setDirty(true);
  };
  const patchEdit = (index: number, patch: Partial<ClipEdit>) => {
    setEdits((list) => list.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    setDirty(true);
  };
  const savePlan = (): string => {
    const content = formatEditPlan(node.content, clips, edits);
    onPatch(node.id, { content });
    setDirty(false);
    return content;
  };
  const readyClips = edits.filter((edit) => byId.get(edit.nodeId)?.mediaUrl).length;

  return (
    <div className="mt-2 rounded-2xl bg-black/30 px-3 py-2.5" aria-label="选段合成编辑">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-cyan-200">选段合成</span>
        <span className="text-[11px] text-[var(--dim)]">
          {edits.length} 个片段（{readyClips} 个已生成）
          {audios.length ? ` · 配音轨 ${audios.length} 条自动混音` : ""}
          {dirty ? " · 有未保存的调整" : ""}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          aria-label="保存选段方案到合成节点"
          onClick={() => {
            savePlan();
            showToast("选段方案已保存到合成节点，点「合成」就按这个顺序、裁剪和转场拼");
          }}
          className="min-h-11 rounded-full bg-white/8 px-3.5 py-1.5 text-xs font-medium transition hover:bg-white/12 sm:min-h-8"
        >
          保存方案
        </button>
        {node.mediaUrl && !node.mediaUrl.startsWith("blob:") && (
          <MediaLink
            href={node.mediaUrl}
            download={`${node.title}.mp4`}
            target="_blank"
            rel="noreferrer"
            aria-label={`下载成片 ${node.title}`}
            className="flex min-h-11 items-center gap-1 rounded-full bg-emerald-300 px-3.5 py-1.5 text-xs font-semibold text-[#04121d] transition hover:brightness-110 sm:min-h-8"
          >
            <IconDownload size={13} /> 下载成片
          </MediaLink>
        )}
        <button
          type="button"
          aria-label="按选段方案合成并导出成片"
          disabled={node.status === "generating"}
          onClick={() => {
            if (!readyClips) {
              showToast("连入的片段还没生成好，先把片段生成出来再合成");
              return;
            }
            const content = savePlan();
            showToast("按选段方案合成中：顺序、裁剪、转场都照方案拼，好了填回这个节点可下载");
            // Let the saved plan land in state before the generate
            // request is assembled from it.
            window.setTimeout(() => onGenerate({ ...node, content }), 90);
          }}
          className="min-h-11 rounded-full bg-cyan-300 px-3.5 py-1.5 text-xs font-semibold text-[#04121d] transition hover:brightness-110 disabled:cursor-wait disabled:opacity-60 sm:min-h-8"
        >
          {node.status === "generating" ? "合成中…" : "合成并导出"}
        </button>
      </div>
      <ol className="mt-2 flex flex-col gap-1.5">
        {edits.map((edit, index) => {
          const clip = byId.get(edit.nodeId);
          if (!clip) return null;
          return (
            <li
              key={edit.nodeId}
              className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl bg-white/5 px-2.5 py-2"
            >
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-cyan-400/20 text-xs font-bold text-cyan-200">
                {index + 1}
              </span>
              {(clip.posterUrl || clip.thumbUrl) && (
                <MediaImg
                  src={clip.posterUrl || clip.thumbUrl}
                  alt=""
                  className="h-9 w-7 shrink-0 rounded-md object-cover"
                  loading="lazy"
                />
              )}
              <span className="min-w-0 flex-1 basis-28">
                <span className="block truncate text-[13px] font-medium">{clip.title}</span>
                <span className="block text-[11px] text-[var(--dim)]">
                  {clip.mediaUrl ? "已生成" : "待生成"}
                </span>
              </span>
              <span className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={`片段 ${clip.title} 上移`}
                  disabled={index === 0}
                  onClick={() => move(index, -1)}
                  className="grid h-11 w-9 place-items-center rounded-full bg-white/6 text-sm transition hover:bg-white/12 disabled:opacity-35 sm:h-8"
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={`片段 ${clip.title} 下移`}
                  disabled={index === edits.length - 1}
                  onClick={() => move(index, 1)}
                  className="grid h-11 w-9 place-items-center rounded-full bg-white/6 text-sm transition hover:bg-white/12 disabled:opacity-35 sm:h-8"
                >
                  ↓
                </button>
              </span>
              <label className="flex items-center gap-1 text-[11px] text-[var(--dim)]">
                入点
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  aria-label={`片段 ${clip.title} 裁剪入点（秒）`}
                  value={edit.trimStart}
                  onChange={(e) =>
                    patchEdit(index, { trimStart: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="min-h-11 w-16 rounded-full border border-white/10 bg-black/40 px-2 py-1 text-center text-xs text-[var(--text)] outline-none focus:border-cyan-300/40 sm:min-h-8"
                />
                秒
              </label>
              <label className="flex items-center gap-1 text-[11px] text-[var(--dim)]">
                出点
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  aria-label={`片段 ${clip.title} 裁剪出点（秒，空为结尾）`}
                  value={edit.trimEnd === null ? "" : edit.trimEnd}
                  placeholder="结尾"
                  onChange={(e) =>
                    patchEdit(index, {
                      trimEnd:
                        e.target.value === ""
                          ? null
                          : Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                  className="min-h-11 w-16 rounded-full border border-white/10 bg-black/40 px-2 py-1 text-center text-xs text-[var(--text)] outline-none placeholder:text-[var(--dim)]/70 focus:border-cyan-300/40 sm:min-h-8"
                />
                秒
              </label>
              <label className="flex items-center gap-1 text-[11px] text-[var(--dim)]">
                转场
                <select
                  aria-label={`片段 ${clip.title} 到下一段的转场`}
                  value={edit.transition}
                  disabled={index === edits.length - 1}
                  onChange={(e) => patchEdit(index, { transition: e.target.value })}
                  className="min-h-11 rounded-full border border-white/10 bg-black/40 px-2 py-1 text-xs text-[var(--text)] outline-none disabled:opacity-40 sm:min-h-8"
                >
                  {TRANSITIONS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              {/* v0.11.0: per-clip 音画偏移微调 (-2000ms .. +2000ms) */}
              <label className="flex items-center gap-1.5 text-[11px] text-[var(--dim)]" aria-label={`片段 ${clip.title} 音画偏移`}>
                音画偏移
                <input
                  type="range"
                  min={AV_AUDIO_OFFSET_MIN_MS}
                  max={AV_AUDIO_OFFSET_MAX_MS}
                  step={50}
                  aria-label={`片段 ${clip.title} 音画偏移（毫秒，正数配音延后）`}
                  value={edit.audioOffsetMs}
                  onChange={(e) => patchEdit(index, { audioOffsetMs: clampAudioOffsetMs(e.target.value) })}
                  className="h-11 w-24 accent-[#22d3ee] sm:h-8"
                />
                <span className="w-14 text-right tabular-nums text-[var(--text)]">
                  {formatAudioOffsetMs(edit.audioOffsetMs)}
                </span>
              </label>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 text-[11px] leading-relaxed text-[var(--dim)]">
        转场指这一段到下一段之间（叠化/淡入淡出/闪白/滑动约 0.5
        秒）；裁剪入点/出点按秒填，出点留空取到结尾。方案保存在合成节点里，合成时照方案拼。
        音画偏移范围 -2000～+2000ms（正数=配音比画面晚开始），预览时视频为主时钟对齐配对配音轨，偏差超过 0.12 秒自动纠正并按 0.85×–1.15× 拟合时长；逐字唇形同步（lip-sync）需另接 Wav2Lip 等外部模型，这里不冒充已做唇形同步。
      </p>
    </div>
  );
}

function GeneratorPanel({
  node,
  allNodes,
  upstream,
  collapsed,
  lifted,
  shifted,
  textareaRef,
  onToggleCollapse,
  onClose,
  onPatch,
  onGenerate,
  onDelete,
  onUpload,
  onOpenActions,
  showToast,
}: {
  node: CanvasNode;
  allNodes: CanvasNode[];
  upstream: CanvasNode[];
  collapsed: boolean;
  // Timeline dock is expanded below: sit above it so canvas,
  // generator and timeline stay on one screen.
  lifted: boolean;
  // 节点详情 drawer is open on the right: shift left on wide
  // screens so the drawer never covers 生成按钮.
  shifted: boolean;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  onToggleCollapse: () => void;
  onClose: () => void;
  onPatch: (id: string, patch: Partial<CanvasNode>) => void;
  onGenerate: (node: CanvasNode) => void;
  onDelete?: (node: CanvasNode) => void;
  onUpload: (node: CanvasNode) => void;
  // v0.14.11: toggles the slim top-docked quick-action bar (mutually
  // exclusive with this bottom sheet — the two never show together).
  onOpenActions: () => void;
  showToast: (msg: string) => void;
}) {
  const meta = TYPE_META[node.type];
  const Icon = meta.icon;
  const [menu, setMenu] = useState<{ kind: "at" | "slash"; query: string; start: number } | null>(null);
  // v0.14.12: reference-library assets stay bound behind a clean label — the
  // upstream atlas URL is never rendered as visible text in the bottom panel.
  const [linkEditing, setLinkEditing] = useState(false);
  const isLibraryBoundMedia = /^https?:\/\/(?:[a-z0-9-]+\.)*ai-pose-gallery\.anhao\.app\//i.test(
    node.mediaUrl,
  );

  const detectMenu = (value: string, cursor: number) => {
    const before = value.slice(0, cursor);
    const at = before.match(/@([^\s@]*)$/);
    if (at) {
      setMenu({ kind: "at", query: at[1] ?? "", start: cursor - (at[0]?.length ?? 0) });
      return;
    }
    const slash = before.match(/(?:^|\s)\/([^\s/]*)$/);
    if (slash) {
      const token = `/${slash[1] ?? ""}`;
      setMenu({ kind: "slash", query: slash[1] ?? "", start: cursor - token.length });
      return;
    }
    setMenu(null);
  };

  const insertAtCursor = (replacement: string) => {
    const el = textareaRef.current;
    const value = node.content;
    const start = menu ? menu.start : (el?.selectionStart ?? value.length);
    const end = el?.selectionStart ?? value.length;
    const next = `${value.slice(0, start)}${replacement}${value.slice(end)}`;
    onPatch(node.id, { content: next.slice(0, 20000) });
    setMenu(null);
    requestAnimationFrame(() => {
      el?.focus();
      const pos = start + replacement.length;
      el?.setSelectionRange(pos, pos);
    });
  };

  const atCandidates = allNodes
    .filter((n) => n.id !== node.id && (!menu?.query || n.title.includes(menu.query)))
    .slice(0, 8);
  const slashCandidates = SLASH_TEMPLATES.filter(
    (t) => !menu?.query || t.name.includes(menu.query) || t.desc.includes(menu.query),
  );
  // Reference slots feeding this generation: upstream chain + @refs.
  const refPool = [...upstream, ...allNodes.filter((n) => n.id !== node.id && node.content.includes(`@${n.title}`))]
    .filter((n, i, arr) => arr.findIndex((m) => m.id === n.id) === i);
  const refImageCount = refPool.filter((n) => n.type === "image").length;
  const refVideoCount = refPool.filter(
    (n) => n.type === "video" || n.type === "compose",
  ).length;
  const markedRefVideoCount = refPool.filter((n) => n.referenceVideo).length;
  const refAudioCount = refPool.filter((n) => n.type === "audio").length;
  const refImagesOver = node.type !== "compose" && refImageCount > REF_IMAGE_LIMIT;
  const modelOptions = modelChoicesFor(node.type, meta.model);
  const modelValue = resolveGenModel(node.type, node.genModel, meta.model);

  // v0.14.11: compact bottom-docked sheet. Short primary label (the full
  // aria-label stays descriptive) so the pill button stays slim beside the
  // 1–2 line prompt box; every parameter is a visible wrap-row chip.
  const generateLabel = node.locked
    ? "已锁定"
    : refImagesOver
      ? `超限 ${refImageCount}/${REF_IMAGE_LIMIT}`
      : node.status === "generating"
        ? node.studioRole === "timeline" || node.type === "compose"
          ? "合成中…"
          : "生成中…"
        : node.type === "compose"
          ? node.mediaUrl
            ? "重新合成"
            : "合成"
          : node.studioRole === "timeline"
            ? "一键合成"
            : node.status === "failed"
              ? "重新生成"
              : node.type === "script"
                ? "生成分镜表"
                : node.type === "sequence"
                  ? "入时间线"
                  : "立即生成";

  return (
    <section
      aria-label={`${node.title} 生成器`}
      data-variant="horizontal-bottom-sheet"
      data-compact="v01411"
      className={`glass-strong sheet-up agent-scroll canvas-gen-sheet absolute left-2 right-2 z-30 overflow-x-hidden overflow-y-auto rounded-[18px] px-2.5 pb-1.5 pt-1 max-sm:bottom-[calc(env(safe-area-inset-bottom,0px)+82px)] max-sm:max-h-[46dvh] sm:max-h-[50dvh] md:right-auto md:w-[min(540px,calc(100vw-76px))] md:-translate-x-1/2 ${shifted ? "md:left-[calc(50%+28px)] xl:left-[calc(50%-162px)]" : "md:left-[calc(50%+28px)]"} ${lifted ? "bottom-safe-offset-30 max-sm:max-h-[34dvh] md:max-h-[calc(100dvh-13rem)]" : "bottom-safe-offset-16 md:max-h-[calc(100dvh-9.5rem)]"}`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Row 1: slim header — icon + title + 操作 toggle + delete / collapse / close */}
      <div className="flex items-center gap-1">
        <span style={{ color: meta.color }} className="shrink-0">
          <Icon size={14} />
        </span>
        <span className="min-w-0 flex-1 truncate text-[12px] font-semibold leading-tight">
          {node.title}
        </span>
        {upstream.length > 0 && (
          <span className="hidden max-w-[26%] truncate text-[10px] text-[var(--dim)] lg:inline" title={upstream.map((u) => u.title).join("、")}>
            上游：{upstream.map((u) => u.title).join("、")}
          </span>
        )}
        <button
          type="button"
          aria-label="打开节点操作栏"
          title="更多操作：加入对话 / 上游 / 下游 / 详情 / 复制 / 锁定 / 只重做这个 / 删除…"
          onClick={onOpenActions}
          className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-white/10 bg-cyan-400/10 px-2 text-[10.5px] font-semibold text-cyan-100 transition hover:bg-cyan-400/20 active:scale-[0.97]"
        >
          <IconSliders size={11} /> 操作
        </button>
        <button
          type="button"
          aria-label={`删除节点：${node.title}`}
          title="删除此节点"
          onClick={() => onDelete?.(node)}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-rose-300 transition hover:bg-rose-500/20 hover:text-rose-200"
        >
          <IconTrash size={14} />
        </button>
        <button type="button" aria-label={collapsed ? "展开生成器" : "收起生成器"} onClick={onToggleCollapse}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-[var(--text)]">
          {collapsed ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
        </button>
        <button type="button" aria-label="关闭生成器（取消选中）" onClick={onClose}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-[var(--text)]">
          <IconX size={14} />
        </button>
      </div>

      {!collapsed && (
        <div className="mt-0.5">
          {node.locked && (
            <p role="status" className="mb-1 flex items-center gap-1.5 rounded-[12px] bg-amber-300/15 px-2 py-1 text-[10.5px] font-medium leading-snug text-amber-200">
              <span className="shrink-0"><IconLock size={12} /></span>
              这个资产已锁定：不会被重做、删除、移动或编辑。要改它先在「操作」栏解锁。
            </p>
          )}
          {/* Row 2: compact prompt box + slim primary pill */}
          <div className="flex items-stretch gap-1.5">
            <div className="relative min-w-0 flex-1">
              {menu && (
                <div className="absolute bottom-full left-0 z-10 mb-2 max-h-64 w-[min(18rem,100%)] overflow-y-auto rounded-2xl border border-white/10 bg-[#1f1f26] p-1.5 shadow-2xl" role="menu"
                  aria-label={menu.kind === "at" ? "引用节点" : "快捷模板"}>
                  <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-[var(--dim)]">
                    {menu.kind === "at" ? "引用节点（@）" : "快捷模板（/）"}
                  </p>
                  {menu.kind === "at" &&
                    (atCandidates.length === 0 ? (
                      <p className="px-2.5 py-2 text-sm text-[var(--dim)]">没有可引用的节点</p>
                    ) : (
                      atCandidates.map((n) => {
                        const NIcon = TYPE_META[n.type].icon;
                        return (
                          <button key={n.id} type="button" role="menuitem" aria-label={`引用节点 ${n.title}`}
                            onClick={() => insertAtCursor(`@${n.title} `)}
                            className="flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5">
                            <span style={{ color: TYPE_META[n.type].color }}>
                              <NIcon size={15} />
                            </span>
                            <span className="min-w-0 flex-1 truncate">{n.title}</span>
                            <span className="text-xs text-[var(--dim)]">{TYPE_META[n.type].label}</span>
                          </button>
                        );
                      })
                    ))}
                  {menu.kind === "slash" &&
                    slashCandidates.map((t) => (
                      <button key={t.name} type="button" role="menuitem" aria-label={`插入模板 ${t.name}`}
                        onClick={() => insertAtCursor(t.text)}
                        className="flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left hover:bg-white/5">
                        <span className="text-cyan-300">
                          <IconWand size={15} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm">{t.name}</span>
                          <span className="block truncate text-xs text-[var(--dim)]">{t.desc}</span>
                        </span>
                      </button>
                    ))}
                </div>
              )}
              <textarea
                ref={textareaRef}
                aria-label={`${node.title} 提示词`}
                value={node.content}
                {...FIELDS.saveCanvas.nodes.content}
                rows={2}
                readOnly={node.locked}
                placeholder={node.locked ? "已锁定，解锁后才能编辑" : meta.placeholder}
                onChange={(e) => {
                  onPatch(node.id, { content: e.target.value });
                  detectMenu(e.target.value, e.target.selectionStart ?? e.target.value.length);
                }}
                onClick={(e) => detectMenu(node.content, (e.target as HTMLTextAreaElement).selectionStart ?? 0)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setMenu(null);
                  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") onGenerate(node);
                }}
                className="h-[42px] min-h-[42px] w-full resize-none rounded-[14px] border border-white/10 bg-black/25 py-1 pl-2.5 pr-9 text-[11.5px] leading-[1.35] outline-none placeholder:text-[var(--dim)]/80 focus:border-cyan-300/40"
              />
              <div className="absolute bottom-0.5 right-0.5 origin-bottom-right scale-90">
                <VoiceInputButton
                  value={node.content}
                  onChange={(text) => onPatch(node.id, { content: text.slice(0, 20000) })}
                  showToast={showToast}
                  label={`语音输入提示词到 ${node.title}`}
                />
              </div>
            </div>
            <button type="button"
              aria-label={node.locked ? `「${node.title}」已锁定，解锁后才能生成` : refImagesOver ? `参考图超限 ${refImageCount}/${REF_IMAGE_LIMIT}，不能生成` : `立即生成：${node.title}`}
              onClick={() => onGenerate(node)}
              disabled={node.locked || node.status === "generating" || refImagesOver}
              className="canvas-gen-main-btn"
            >
              {node.status === "generating" ? (
                <span aria-hidden="true" className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-black/25 border-t-black" />
              ) : (
                <IconSparkles size={14} />
              )}
              <span>{generateLabel}</span>
            </button>
          </div>

          {node.type === "compose" && (
            <div className="mt-1.5">
              <EditPlanEditor
                node={node}
                clips={(() => {
                  // Default row order mirrors buildGenerationRequest:
                  // saved plan first, then sequence order, then title.
                  const planOrder = new Map(
                    parseEditPlan(node.content).map((edit, i) => [edit.nodeId, i]),
                  );
                  const seq = upstream.find((u) => u.type === "sequence");
                  const seqOrder = new Map((seq?.sequenceIds ?? []).map((id, i) => [id, i]));
                  return upstream
                    .filter((u) => u.type === "video" || u.type === "compose")
                    .sort((a, b) =>
                      planOrder.has(a.id) || planOrder.has(b.id)
                        ? (planOrder.get(a.id) ?? 999) - (planOrder.get(b.id) ?? 999)
                        : seqOrder.has(a.id) || seqOrder.has(b.id)
                          ? (seqOrder.get(a.id) ?? 999) - (seqOrder.get(b.id) ?? 999)
                          : a.title.localeCompare(b.title, "zh-CN", { numeric: true }),
                    );
                })()}
                audios={upstream.filter((u) => u.type === "audio")}
                onPatch={onPatch}
                onGenerate={onGenerate}
                showToast={showToast}
              />
            </div>
          )}

          {/* Rows 3–4: ALL core controls visible at a glance — compact
              flex-wrap chips, never hidden in a horizontal marquee. */}
          <div
            className="mt-1 flex flex-wrap items-center gap-1"
            role="group"
            aria-label="生成参数"
          >
            {meta.media && node.type !== "compose" && (
              <>
                <label className={`canvas-gen-link${isLibraryBoundMedia ? " is-bound" : ""}`}>
                  <span className="shrink-0 text-[var(--dim)]">
                    <IconLink size={11} />
                  </span>
                  {isLibraryBoundMedia && !linkEditing ? (
                    <button
                      type="button"
                      aria-label={`${node.title} 已绑定参考图（点击替换或清除链接）`}
                      data-library-bound-link="true"
                      onClick={() => setLinkEditing(true)}
                      className="min-w-0 flex-1 truncate whitespace-nowrap bg-transparent text-left text-[10px] font-semibold text-[var(--text)] outline-none"
                    >
                      已绑定参考图
                    </button>
                  ) : (
                    <input
                      aria-label={`${node.title} 媒体链接（也可以粘贴链接预览）`}
                      value={
                        isLibraryBoundMedia
                          ? ""
                          : node.mediaUrl.startsWith("blob:")
                            ? ""
                            : node.mediaUrl
                      }
                      {...FIELDS.saveCanvas.nodes.mediaUrl}
                      autoFocus={isLibraryBoundMedia && linkEditing}
                      placeholder={isLibraryBoundMedia ? "粘贴新链接替换…" : "粘贴链接…"}
                      onBlur={() => {
                        if (isLibraryBoundMedia) setLinkEditing(false);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Escape" && isLibraryBoundMedia) setLinkEditing(false);
                      }}
                      onChange={(e) => onPatch(node.id, { mediaUrl: e.target.value.trim(), posterUrl: "", thumbUrl: "", localOnly: false, localRefInvalid: false, localRefError: "", status: e.target.value.trim() ? "done" : node.status })}
                    />
                  )}
                  {isLibraryBoundMedia && linkEditing && (
                    <button
                      type="button"
                      aria-label={`清除 ${node.title} 已绑定的参考图链接`}
                      onClick={() => {
                        onPatch(node.id, { mediaUrl: "", posterUrl: "", thumbUrl: "", localOnly: false, localRefInvalid: false, localRefError: "", status: "draft" });
                        setLinkEditing(false);
                      }}
                      className="shrink-0 whitespace-nowrap rounded-full bg-white/10 px-1.5 text-[9.5px] font-semibold text-[var(--dim)]"
                    >
                      清除
                    </button>
                  )}
                </label>
                <button type="button" aria-label={`上传文件到 ${node.title}`} onClick={() => onUpload(node)} className="canvas-gen-chip">
                  <IconUpload size={11} /> 上传
                </button>
              </>
            )}

            {(node.type === "image" || node.type === "video" || node.type === "audio") && (
              <>
                <span
                  className={`canvas-gen-chip ${refImagesOver ? "is-warn" : "is-muted"}`}
                  aria-label={`参考图 ${refImageCount}/${REF_IMAGE_LIMIT}`}
                >
                  参考图 {refImageCount}/{REF_IMAGE_LIMIT}
                </span>
                {refVideoCount > 0 && (
                  <span
                    className="canvas-gen-chip is-muted"
                    aria-label={`参考视频 ${refVideoCount} 个${markedRefVideoCount ? `，其中已设为参考 ${markedRefVideoCount} 个` : ""}`}
                  >
                    参考视频 {refVideoCount}
                    {markedRefVideoCount > 0 && (
                      <span className="text-rose-300"> 已设参考 {markedRefVideoCount}</span>
                    )}
                  </span>
                )}
                {refAudioCount > 0 && (
                  <span className="canvas-gen-chip is-muted" aria-label={`参考音频 ${refAudioCount}`}>
                    参考音频 {refAudioCount}
                  </span>
                )}
                {refImagesOver && (
                  <span role="alert" className="canvas-gen-chip is-warn">
                    参考图超限 {REF_IMAGE_LIMIT} 张，删掉多余连线/@引用
                  </span>
                )}
              </>
            )}

            <label className="canvas-gen-chip" title="生成模型">
              <span className="canvas-gen-chip-label">模型</span>
              <select aria-label="生成模型" value={modelValue}
                onChange={(e) => onPatch(node.id, { genModel: e.target.value })}
                className="max-w-[92px] bg-transparent text-[10.5px] font-semibold text-[var(--text)] outline-none">
                {modelOptions.map((model) => (
                  <option key={model} value={model} title={modelLabelFor(model)}>{modelLabelFor(model).replace(/（[^）]*）/g, "").trim()}</option>
                ))}
              </select>
            </label>

            {(node.type === "image" || node.type === "video" || node.type === "compose") && (
              <label className="canvas-gen-chip" title="画幅比例">
                <span className="canvas-gen-chip-label">比例</span>
                <select aria-label="画幅" value={node.aspect}
                  onChange={(e) => onPatch(node.id, { aspect: e.target.value as Aspect })}
                  className="bg-transparent text-[11px] font-semibold text-[var(--text)] outline-none">
                  {ASPECTS.map((a) => (
                    <option key={a} value={a}>{a}</option>
                  ))}
                </select>
              </label>
            )}

            {node.type === "image" && (
              <label className="canvas-gen-chip" title="清晰度">
                <span className="canvas-gen-chip-label">清晰度</span>
                <select aria-label="分辨率" value={node.resolution}
                  onChange={(e) => onPatch(node.id, { resolution: e.target.value })}
                  className="bg-transparent text-[11px] font-semibold text-[var(--text)] outline-none">
                  {["1K", "2K", "4K"].map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </label>
            )}

            {node.type === "video" && (
              <>
                <label className="canvas-gen-chip" title="清晰度">
                  <span className="canvas-gen-chip-label">清晰度</span>
                  <select aria-label="分辨率" value={node.resolution === "1080p" ? "1080p" : "720p"}
                    onChange={(e) => onPatch(node.id, { resolution: e.target.value })}
                    className="bg-transparent text-[11px] font-semibold text-[var(--text)] outline-none">
                    <option value="720p">720P</option>
                    <option value="1080p">1080P</option>
                  </select>
                </label>
                <label className="canvas-gen-chip" title="时长">
                  <span className="canvas-gen-chip-label">时长</span>
                  <select aria-label="时长" value={node.duration}
                    onChange={(e) => onPatch(node.id, { duration: Number(e.target.value) })}
                    className="bg-transparent text-[11px] font-semibold text-[var(--text)] outline-none">
                    {videoDurationChoices(node.duration).map((d) => (
                      <option key={d} value={d}>{d}s</option>
                    ))}
                  </select>
                </label>
              </>
            )}

            {node.type === "audio" && (
              <label className="canvas-gen-chip" title="时长">
                <span className="canvas-gen-chip-label">时长</span>
                <select aria-label="时长" value={node.duration}
                  onChange={(e) => onPatch(node.id, { duration: Number(e.target.value) })}
                  className="bg-transparent text-[11px] font-semibold text-[var(--text)] outline-none">
                  {[5, 10, 15].map((d) => (
                    <option key={d} value={d}>{d}s</option>
                  ))}
                </select>
              </label>
            )}

            {(node.type === "image" || node.type === "video") && (
              <label className="canvas-gen-chip" title="数量">
                <span className="canvas-gen-chip-label">数量</span>
                <select aria-label="数量" value={node.count}
                  onChange={(e) => onPatch(node.id, { count: Number(e.target.value) })}
                  className="bg-transparent text-[11px] font-semibold text-[var(--text)] outline-none">
                  {[1, 2, 4].map((c) => (
                    <option key={c} value={c}>×{c}</option>
                  ))}
                </select>
              </label>
            )}

            <label className="canvas-gen-chip" title="状态">
              <span className="canvas-gen-chip-label">状态</span>
              <select aria-label={`${node.title} 状态`} value={node.status}
                onChange={(e) => onPatch(node.id, { status: e.target.value as NodeStatus })}
                className="bg-transparent text-[11px] font-semibold text-[var(--text)] outline-none">
                {(Object.keys(STATUS_META) as NodeStatus[]).filter((key) => key !== "pending").map((key) => (
                  <option key={key} value={key}>{STATUS_META[key].label}</option>
                ))}
              </select>
            </label>
          </div>

          <p className="mt-0.5 truncate text-[10px] font-medium text-cyan-200/90" role="status">
            {estimateQuotaLabel(
              node.type,
              node.count,
              node.type === "compose" || node.studioRole === "timeline",
            )}
            {node.mediaUrl || node.content.trim() ? " · 重跑保留旧版" : ""}
          </p>
        </div>
      )}
    </section>
  );
}
/* ------------------------------------------------------------------ */
/* Minimap                                                             */
/* ------------------------------------------------------------------ */

function Minimap({
  nodes,
  viewport,
  wrapSize,
  onJump,
}: {
  nodes: CanvasNode[];
  viewport: Viewport;
  wrapSize: { w: number; h: number };
  onJump: (worldX: number, worldY: number) => void;
}) {
  const compact = wrapSize.w > 0 && wrapSize.w < 640;
  const W = compact ? 104 : 168;
  const H = compact ? 70 : 112;
  const k = viewport.k > 0 ? viewport.k : 1;
  const viewRect = { x: -viewport.x / k, y: -viewport.y / k, w: wrapSize.w / k, h: wrapSize.h / k };
  let minX = viewRect.x;
  let minY = viewRect.y;
  let maxX = viewRect.x + viewRect.w;
  let maxY = viewRect.y + viewRect.h;
  for (const node of nodes) {
    minX = Math.min(minX, node.x);
    minY = Math.min(minY, node.y);
    maxX = Math.max(maxX, node.x + nodeW(node));
    maxY = Math.max(maxY, node.y + nodeHeight(node));
  }
  const pad = 90;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;
  const scale = Math.min(W / (maxX - minX), H / (maxY - minY));
  const offX = (W - (maxX - minX) * scale) / 2;
  const offY = (H - (maxY - minY) * scale) / 2;
  const toMapX = (x: number) => offX + (x - minX) * scale;
  const toMapY = (y: number) => offY + (y - minY) * scale;

  const jumpFromEvent = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = ((e.clientX - rect.left) / rect.width) * W;
    const my = ((e.clientY - rect.top) / rect.height) * H;
    onJump(minX + (mx - offX) / scale, minY + (my - offY) / scale);
  };

  return (
    <div
      role="button"
      aria-label="小地图，点击或拖动跳转视口"
      title="小地图：点击跳转"
      className="relative cursor-pointer touch-none overflow-hidden rounded-xl border border-white/10 bg-black/60 shadow-xl backdrop-blur"
      style={{ width: W, height: H }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        jumpFromEvent(e);
      }}
      onPointerMove={(e) => {
        if (e.buttons > 0) jumpFromEvent(e);
      }}
    >
      {nodes.map((node) => (
        <div key={node.id} className="absolute rounded-[2px] opacity-75"
          style={{
            left: toMapX(node.x),
            top: toMapY(node.y),
            width: Math.max(3, nodeW(node) * scale),
            height: Math.max(3, nodeHeight(node) * scale),
            background: TYPE_META[node.type].color,
          }} />
      ))}
      <div className="absolute rounded-[3px] border border-cyan-300/80 bg-cyan-300/10"
        style={{ left: toMapX(viewRect.x), top: toMapY(viewRect.y), width: viewRect.w * scale, height: viewRect.h * scale }} />
    </div>
  );
}

function MenuItem({
  icon,
  label,
  hint,
  danger,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" role="menuitem" aria-label={label} onClick={onClick}
      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm hover:bg-white/5 max-md:min-h-12 max-md:text-[15px] ${danger ? "text-rose-300" : ""}`}>
      <span className={danger ? "" : "text-[var(--dim)]"}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 text-[11px] text-[var(--dim)]">{hint}</span>}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Canvas app                                                          */
/* ------------------------------------------------------------------ */

// v0.14.10: drag-vs-tap slop — movement beyond 8 screen px is a drag,
// never a node tap (so panning/dragging never opens the popup on release).
// v0.14.14: DRAG_TAP_SLOP + gesture helpers now live in standalone/gestureGuard.ts.

type Gesture =
  | { kind: "pan"; pointerId: number; startX: number; startY: number; orig: Viewport; moved: boolean; background: boolean }
  | {
      kind: "node";
      pointerId: number;
      ids: string[];
      startWorld: { x: number; y: number };
      startClient: { x: number; y: number };
      orig: Map<string, { x: number; y: number }>;
      // v0.14.10: true once the pointer moved past DRAG_TAP_SLOP — a drag
      // must never be mistaken for a tap on pointerup.
      moved: boolean;
      // Single-node tap (no drag) opens 节点详情 on pointerup;
      // null for group-title drags and multi-select drags.
      tapNodeId: string | null;
      // Group title of a locked group: drag is refused （防误触）,
      // a tap just selects the group and hints how to unlock.
      lockedGroupTitle?: string;
    }
  | { kind: "connect"; pointerId: number; nodeId: string; side: "in" | "out"; seq: number }
  | { kind: "marquee"; pointerId: number; startX: number; startY: number }
  | {
      // v0.14.11: stable pinch snapshot. The world point under the initial
      // two-finger midpoint (anchorWorldX/Y) stays locked under the live
      // midpoint: zoom = clamp(startZoom * dist / startDist) and
      // pan = liveMid - anchor * zoom. Viewport updates are coalesced to one
      // requestAnimationFrame and written to the world transform immediately.
      kind: "pinch";
      startDist: number;
      startZoom: number;
      startPanX: number;
      startPanY: number;
      startMidX: number;
      startMidY: number;
      anchorWorldX: number;
      anchorWorldY: number;
    }
  | {
      kind: "group-scale";
      pointerId: number;
      groupId: string;
      center: { x: number; y: number };
      startDist: number;
      orig: Map<string, { x: number; y: number; scale: number }>;
    };

type SaveState = "saved" | "dirty" | "saving" | "error";
type RailPanel = "workflow" | "assets" | "history" | "files" | "library" | null;

type ContextMenuState = {
  x: number;
  y: number;
  worldX: number;
  worldY: number;
  kind: "blank" | "node" | "group";
  nodeId?: string;
  groupId?: string;
} | null;

function sanitizeImport(raw: unknown): {
  title: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  groups: CanvasGroup[];
  templates: Template[];
} | null {
  if (!raw || typeof raw !== "object") return null;
  let data = raw as Record<string, unknown>;
  // 工具箱数据包 wraps the document under `canvas`; unwrap it so a
  // backup package restores through the same 导入 JSON path.
  if (
    !Array.isArray(data.nodes) &&
    data.canvas &&
    typeof data.canvas === "object" &&
    Array.isArray((data.canvas as Record<string, unknown>).nodes)
  ) {
    data = data.canvas as Record<string, unknown>;
  }
  if (!Array.isArray(data.nodes)) return null;
  const types = Object.keys(TYPE_META) as NodeType[];
  const statuses = Object.keys(STATUS_META) as NodeStatus[];
  const nodes: CanvasNode[] = [];
  for (const item of data.nodes.slice(0, 500)) {
    if (!item || typeof item !== "object") continue;
    const n = item as Record<string, unknown>;
    const type = types.includes(n.type as NodeType) ? (n.type as NodeType) : "text";
    const base = blankNode(type, 0, 0);
    nodes.push({
      ...base,
      id: typeof n.id === "string" && n.id ? n.id.slice(0, 64) : uid(),
      title: typeof n.title === "string" ? n.title.slice(0, 200) : TYPE_META[type].defaultTitle,
      content: typeof n.content === "string" ? n.content.slice(0, 20000) : "",
      mediaUrl: typeof n.mediaUrl === "string" && !n.mediaUrl.startsWith("blob:") ? n.mediaUrl.slice(0, 4000) : "",
      posterUrl:
        typeof n.posterUrl === "string" && !n.posterUrl.startsWith("blob:") ? n.posterUrl.slice(0, 4000) : "",
      thumbUrl:
        typeof n.thumbUrl === "string" && !n.thumbUrl.startsWith("blob:") ? n.thumbUrl.slice(0, 4000) : "",
      status:
        n.status === "pending" || n.status === "generating"
          ? "failed"
          : statuses.includes(n.status as NodeStatus)
            ? (n.status as NodeStatus)
            : "draft",
      x: typeof n.x === "number" && Number.isFinite(n.x) ? n.x : 0,
      y: typeof n.y === "number" && Number.isFinite(n.y) ? n.y : 0,
      scale: typeof n.scale === "number" && Number.isFinite(n.scale) ? clamp(n.scale, 0.35, 2.5) : 1,
      aspect: ASPECTS.includes(n.aspect as Aspect) ? (n.aspect as Aspect) : "16:9",
      duration: typeof n.duration === "number" ? clamp(n.duration, 1, 60) : 10,
      count: typeof n.count === "number" ? clamp(Math.round(n.count), 1, 8) : 1,
      resolution: typeof n.resolution === "string" ? n.resolution.slice(0, 20) : "2K",
      groupId: typeof n.groupId === "string" ? n.groupId.slice(0, 64) : null,
      shots: Array.isArray(n.shots)
        ? (n.shots as Array<Record<string, unknown>>).slice(0, 60).map((s, i) => ({
            id: typeof s.id === "string" && s.id ? s.id.slice(0, 64) : uid(),
            no: typeof s.no === "string" ? s.no.slice(0, 20) : String(i + 1),
            duration: typeof s.duration === "string" ? s.duration.slice(0, 20) : "4s",
            shot: typeof s.shot === "string" ? s.shot.slice(0, 40) : "",
            visual: typeof s.visual === "string" ? s.visual.slice(0, 2000) : "",
            dialogue: typeof s.dialogue === "string" ? s.dialogue.slice(0, 1000) : "",
          }))
        : base.shots,
      localOnly: n.localOnly === true,
      asset: n.asset === true,
      referenceVideo: n.referenceVideo === true,
      generationError:
        n.status === "pending" || n.status === "generating"
          ? "导入的节点生成状态已重置，点「重试」重新生成。"
          : typeof n.generationError === "string"
            ? n.generationError.slice(0, 1000)
            : "",
      generationJobId: null,
      generationStartedAt: null,
      review: (["none", "pending", "confirmed", "discarded"] as const).includes(
        n.review as ReviewState,
      )
        ? (n.review as ReviewState)
        : "none",
      version: typeof n.version === "string" ? n.version.slice(0, 10) : "",
      studioRole: (typeof n.studioRole === "string" && n.studioRole in STUDIO_ROLE_LABEL
        ? n.studioRole
        : "") as CanvasNode["studioRole"],
      episode:
        typeof n.episode === "number" && Number.isFinite(n.episode)
          ? clamp(Math.round(n.episode), 0, 100)
          : 0,
      genKind: (["image", "text", "video", "audio"] as const).includes(n.genKind as GenKind)
        ? (n.genKind as GenKind)
        : "image",
      genModel: typeof n.genModel === "string" ? n.genModel.slice(0, 60) : "",
      sequenceIds: Array.isArray(n.sequenceIds)
        ? (n.sequenceIds as unknown[])
            .filter((id): id is string => typeof id === "string")
            .map((id) => id.slice(0, 64))
            .slice(0, 120)
        : [],
      genStage: (["none", "sample", "final"] as const).includes(
        n.genStage as CanvasNode["genStage"],
      )
        ? (n.genStage as CanvasNode["genStage"])
        : "none",
      sampleNodeId: typeof n.sampleNodeId === "string" ? n.sampleNodeId.slice(0, 64) : "",
      locked: n.locked === true,
      refSemantics: (() => {
        const raw =
          n.refSemantics && typeof n.refSemantics === "object"
            ? (n.refSemantics as Record<string, unknown>)
            : {};
        const weights =
          raw.weights && typeof raw.weights === "object"
            ? (raw.weights as Record<string, unknown>)
            : {};
        const w = (key: string, fallback: number) =>
          typeof weights[key] === "number" && Number.isFinite(weights[key])
            ? clamp(Math.round(weights[key] as number), 0, 100)
            : fallback;
        return {
          product: raw.product !== false,
          person: raw.person !== false,
          scene: raw.scene !== false,
          composition: raw.composition !== false,
          action: raw.action !== false,
          weights: {
            product: w("product", 100),
            person: w("person", 100),
            scene: w("scene", 80),
            composition: w("composition", 80),
            action: w("action", 80),
          },
        };
      })(),
      versions: Array.isArray(n.versions)
        ? (n.versions as Array<Record<string, unknown>>)
            .filter((v) => v && typeof v === "object")
            .slice(0, 20)
            .map((v) => ({
              id: typeof v.id === "string" && v.id ? v.id.slice(0, 80) : uid(),
              label: typeof v.label === "string" ? v.label.slice(0, 40) : "",
              mediaUrl:
                typeof v.mediaUrl === "string" && !v.mediaUrl.startsWith("blob:")
                  ? v.mediaUrl.slice(0, 4000)
                  : "",
              posterUrl: typeof v.posterUrl === "string" ? v.posterUrl.slice(0, 4000) : "",
              thumbUrl: typeof v.thumbUrl === "string" ? v.thumbUrl.slice(0, 4000) : "",
              content: typeof v.content === "string" ? v.content.slice(0, 20000) : "",
              version: typeof v.version === "string" ? v.version.slice(0, 10) : "",
              createdAt: typeof v.createdAt === "string" ? v.createdAt.slice(0, 40) : "",
              jobId: typeof v.jobId === "string" ? v.jobId.slice(0, 64) : "",
            }))
        : [],
    });
  }
  const ids = new Set(nodes.map((n) => n.id));
  const edges: CanvasEdge[] = [];
  if (Array.isArray(data.edges)) {
    for (const item of data.edges.slice(0, 1000)) {
      if (!item || typeof item !== "object") continue;
      const e = item as Record<string, unknown>;
      if (typeof e.from === "string" && typeof e.to === "string" && ids.has(e.from) && ids.has(e.to) && e.from !== e.to) {
        edges.push({
          id: typeof e.id === "string" && e.id ? e.id.slice(0, 64) : uid(),
          from: e.from,
          to: e.to,
          kind: e.kind === "person-swap" || e.kind === "product-swap" ? e.kind : "",
        });
      }
    }
  }
  const groups: CanvasGroup[] = Array.isArray(data.groups)
    ? (data.groups as Array<Record<string, unknown>>)
        .filter((g) => typeof g.id === "string")
        .map((g) => ({
          id: (g.id as string).slice(0, 64),
          title: typeof g.title === "string" ? g.title.slice(0, 120) : "组",
          locked: g.locked === true,
        }))
    : [];
  return {
    title: typeof data.title === "string" ? data.title.slice(0, 120) : "未命名项目",
    nodes,
    edges,
    groups,
    templates: [],
  };
}

export type CanvasWorkspaceProps = {
  canvasId: string;
  // True when entered from the home page's 待发布 button: land
  // straight in the 待发布中心 instead of making the user hunt.
  initialPublishOpen?: boolean;
  // 首页创作台发送后直达： land with the Agent panel open on the
  // session the home composer just started (full-auto building).
  initialAgentSessionId?: string;
  /** v0.14.3: 首页 2×2 「短剧工作室」 tile lands directly on StudioPanel. */
  initialStudioOpen?: boolean;
  onBackHome: () => Promise<boolean>;
  onRegisterFlush: (flush: (() => Promise<boolean>) | null) => void;
};

// The workspace is lazy-loaded by shell.tsx so the home page never
// waits on this module's download/parse.
export function CanvasWorkspace({
  canvasId,
  initialPublishOpen,
  initialAgentSessionId,
  initialStudioOpen,
  onBackHome,
  onRegisterFlush,
}: CanvasWorkspaceProps) {
  // Initial load only: one bounded retry, and no focus/reconnect
  // refetch — live updates come from the polls below, and a failed
  // background refetch must never replace the open canvas. The
  // workspace is remounted per canvasId (key in App), so every
  // piece of state below belongs to exactly one canvas.
  const canvasQuery = useQuery({
    queryKey: ["canvas", canvasId],
    // A hung first request must not spin 正在打开画布 forever: race
    // each attempt against an 8s timeout so the retries below can
    // actually fire on a flaky phone connection. The canvas
    // document is small (tens of KB), so 8s of silence means a
    // stalled request, not a big download — retrying beats waiting.
    queryFn: () =>
      Promise.race([
        api.getCanvas({ canvasId }),
        new Promise<never>((_, reject) =>
          window.setTimeout(
            () => reject(new Error("打开画布超时，正在重试")),
            8000,
          ),
        ),
      ]),
    // Local-mode misses / offline-only actions will never succeed on
    // retry: surface them immediately instead of spinning 7s.
    retry: (failureCount, error) => {
      if (
        error instanceof ActionError &&
        (error.code === "LOCAL_NOT_FOUND" ||
          error.code === "LOCAL_OFFLINE" ||
          error.code === "LOCAL_STORAGE_UNAVAILABLE")
      ) {
        return false;
      }
      return failureCount < 3;
    },
    retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 4000),
    // Never serve a cached document on (re)entry: returning from the
    // home page must show the latest saved canvas (edits made last
    // visit, generation backfills that landed while away), not the
    // snapshot from the first visit. gcTime 0 drops the cache on
    // unmount so each entry fetches fresh; while mounted nothing
    // refetches this query (polls merge updates in place).
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [loadSlow, setLoadSlow] = useState(false);

  const [loaded, setLoaded] = useState(false);
  const [title, setTitle] = useState("未命名项目");
  const [nodes, setNodes] = useState<CanvasNode[]>([]);
  const [edges, setEdges] = useState<CanvasEdge[]>([]);
  const [groups, setGroups] = useState<CanvasGroup[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, k: 0.85 });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  // 连线只在点按（不移动）时选中：左键拖动画布平移时不弹换人物/换品条。
  const pendingEdgeRef = useRef<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [savedAt, setSavedAt] = useState("");
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [connecting, setConnecting] = useState<{ nodeId: string; side: "in" | "out"; x: number; y: number; targetId: string | null } | null>(null);
  // True for the whole node-drag / port-connect gesture (pointerdown
  // → pointerup). While it is on, every floating layer that would
  // cover the canvas — bottom generator, node toolbar, the big +,
  // batch bar, edge toolbar — stays hidden, and only pops back when
  // the drag ends (user request 2026-12-18: 拖完再弹下面的内容).
  const [dragActive, setDragActive] = useState(false);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [createMenu, setCreateMenu] = useState<{ x: number; y: number; worldX: number; worldY: number } | null>(null);
  const [railPanel, setRailPanel] = useState<RailPanel>(null);
  const [projectMenu, setProjectMenu] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  // 节点库 (left library panel): search + type filter + multi-check.
  const [libraryQuery, setLibraryQuery] = useState("");
  const [libraryType, setLibraryType] = useState<"all" | NodeType>("all");
  const [libraryChecked, setLibraryChecked] = useState<string[]>([]);
  const [libraryLimit, setLibraryLimit] = useState(60);
  // 资产库 (top entry + left rail): search + media-type filter.
  const [assetQuery, setAssetQuery] = useState("");
  const [assetType, setAssetType] = useState<"all" | "image" | "video" | "audio">("all");
  // 直播复刻：左侧资产墙勾选 / 计划表 / 重跑对比。
  const [assetChecked, setAssetChecked] = useState<string[]>([]);
  const [planOpen, setPlanOpen] = useState(false);
  const [compareIds, setCompareIds] = useState<[string, string] | null>(null);
  const [comparePickerOpen, setComparePickerOpen] = useState(false);
  // A/B 对比： current take vs one archived old version of same node.
  const [compareVersion, setCompareVersion] = useState<{
    nodeId: string;
    versionId: string;
  } | null>(null);
  // 换人物/换品手动连线： armed from a character/product node, the
  // next tapped node becomes the swap target.
  const [swapConnect, setSwapConnect] = useState<{
    fromId: string;
    kind: "person-swap" | "product-swap";
  } | null>(null);
  const swapConnectRef = useRef<typeof swapConnect>(null);
  swapConnectRef.current = swapConnect;
  const [generatorCollapsed, setGeneratorCollapsed] = useState(false);
  // v0.14.10: drag-vs-tap gating. Panning the canvas, dragging a node,
  // marquee-selecting or pinching suppresses the generator sheet on
  // release; only a clean tap on a node re-opens it. Suppression is scoped
  // to the node that was selected during the gesture, so selecting another
  // node later opens the sheet normally.
  const [generatorSuppressed, setGeneratorSuppressed] = useState(false);
  const [generatorSuppressedFor, setGeneratorSuppressedFor] = useState<string | null>(null);
  const suppressGeneratorFor = (id: string | null) => {
    setGeneratorSuppressed(true);
    setGeneratorSuppressedFor(id);
  };
  const allowGenerator = () => {
    setGeneratorSuppressed(false);
    setGeneratorSuppressedFor(null);
  };
  const [genJobs, setGenJobs] = useState<GenJob[]>([]);
  // v0.10.2: direct-mode end-to-end autopilot state (blueprint nodes that
  // auto-run downstream once their upstream dependencies are done).
  const [autopilotState, setAutopilotState] = useState<AutopilotCanvasState>(() =>
    getAutopilotState(canvasId),
  );
  const [autopilotTick, setAutopilotTick] = useState(0);
  const autopilotBusyRef = useRef(false);
  useEffect(() => {
    const onAuto = () => setAutopilotState(getAutopilotState(canvasId));
    window.addEventListener(AUTOPILOT_EVENT, onAuto);
    return () => window.removeEventListener(AUTOPILOT_EVENT, onAuto);
  }, [canvasId]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [toast, setToast] = useState("");
  // v0.14.9: single-node delete undo snapshot (non-blocking glass undo pill).
  const [deleteUndo, setDeleteUndo] = useState<{
    nodes: CanvasNode[];
    edges: CanvasEdge[];
    count: number;
  } | null>(null);
  const deleteUndoTimerRef = useRef<number | undefined>(undefined);
  // Shown when a generation / Agent action hits LOCAL_OFFLINE: one-tap
  // "登录 Muse.ai" right inside the canvas.
  const [museHint, setMuseHint] = useState(false);
  useEffect(() => {
    if (!museHint) return;
    return subscribeMuseAuth((status) => {
      if (status.loggedIn) setMuseHint(false);
    });
  }, [museHint]);
  const [agentOpen, setAgentOpen] = useState(Boolean(initialAgentSessionId));
  const [agentSignal, setAgentSignal] = useState<AgentSignal>(
    initialAgentSessionId
      ? { seq: Date.now(), sessionId: initialAgentSessionId }
      : null,
  );
  const [agentActive, setAgentActive] = useState(false);
  const [studioOpen, setStudioOpen] = useState(Boolean(initialStudioOpen));
  // v0.14.11: 参考库 modal (POSE & CHARACTER Atlas) + slim top action bar state.
  const [poseAtlasOpen, setPoseAtlasOpen] = useState(false);
  // v0.14.11: on a clean node tap ONLY the compact bottom generator sheet shows.
  // The slim single-row quick-action bar is docked to the top and toggled on
  // demand from the generator header's 「操作」 pill (mutually exclusive, so the
  // two popups never appear together).
  const [nodeActionsOpen, setNodeActionsOpen] = useState(false);
  // v0.14.3: native 「视频复刻」 modal (from + menu / video node 复刻 button).
  const [replicaOpen, setReplicaOpen] = useState(false);
  const [replicaVideoUrl, setReplicaVideoUrl] = useState("");
  const [replicaVideoTitle, setReplicaVideoTitle] = useState("");
  // 待确认/已确认 buttons only open the list modal. They must NOT
  // leave a persistent canvas filter behind: the old reviewFilter
  // stayed on after the modal closed and dimmed every non-matching
  // node to 14% opacity, which read as a dark overlay stuck over
  // the whole canvas (user bug report 2026-12-18).
  const [reviewListOpen, setReviewListOpen] = useState<"pending" | "confirmed" | null>(null);
  // 待发布 queue (persisted in the canvas document) + center open
  // state + items with an Agent copy/publish task in flight.
  const [publishQueue, setPublishQueue] = useState<PublishItem[]>([]);
  const [publishOpen, setPublishOpen] = useState(initialPublishOpen ?? false);
  // Skill 中心 (built-in + custom skills, one-click run to Agent).
  const [skillCenterOpen, setSkillCenterOpen] = useState(false);
  // 工具箱： 风格复刻 / 声音复刻 / 语音转写 / 本地部署 one-click
  // entry points (powerTools.tsx), wired to the real generation
  // and transcription queues below.
  const [powerToolsKind, setPowerToolsKind] = useState<PowerToolKind | null>(null);
  const [apiKeysOpen, setApiKeysOpen] = useState(false);
  // 艺术字助手 (artText.tsx): top-bar button left of 短剧工作室.
  const [artTextOpen, setArtTextOpen] = useState(false);
  // 音乐MV (musicMv.tsx): prominent top-bar entry left of 艺术字助手 —
  // 歌名/歌词 → 逐句剧本 → 每句应景画面节点 → 合成成片.
  const [musicMvOpen, setMusicMvOpen] = useState(false);
  // 电商大师 / 短剧大师 (masters.tsx): prominent entries in the
  // 工具 dropdown + 更多 menu + start cards.
  const [ecommerceMasterOpen, setEcommerceMasterOpen] = useState(false);
  const [dramaMasterOpen, setDramaMasterOpen] = useState(false);
  // 锁头图批量 queue: up to 100 wording lines generated from one
  // locked head image, a few at a time so a big batch never floods
  // the generation queue at once. The ref holds the live queue;
  // the state mirrors progress for the floating pill （暂停/继续/
  // 取消剩余）. Completion is observed from node statuses below.
  const headLockBatchRef = useRef<{
    queue: Array<{ node: CanvasNode; head: CanvasNode }>;
    active: Map<string, "starting" | "generating">;
    paused: boolean;
    total: number;
    finished: number;
    failed: number;
  } | null>(null);
  const [headLockBatch, setHeadLockBatch] = useState<{
    total: number;
    finished: number;
    failed: number;
    active: number;
    queued: number;
    paused: boolean;
  } | null>(null);
  // 导演台 / 剪辑台分工： director = plan & generate on the canvas;
  // editor = timeline expanded under the same canvas for fine-cut +
  // compose. The dock always opens as a slim bar by default (user:
  // expanded it ate too much screen); switching to the editing desk
  // or tapping 展开 / dragging the grip up expands it to ~150px.
  const [deskMode, setDeskMode] = useState<DeskMode>(() => loadDeskMode());
  const [timelineOpen, setTimelineOpen] = useState<boolean>(false);
  const [targetSeconds, setTargetSeconds] = useState(60);
  // Real clip durations probed from media files (node duration is
  // only the planned tier); keyed by node id + media url.
  const [clipDurations, setClipDurations] = useState<Record<string, number>>({});
  const clipDurationTriedRef = useRef(new Set<string>());
  // 只留画布视图（列表/宫格/导航树入口已按用户要求去掉）。
  // 灵感库 (categorized flow cards, one-click apply).
  const [inspirationOpen, setInspirationOpen] = useState(false);
  // 权限分级： auto / 生成前确认 / 删除确认 (persisted per device,
  // also passed to the Agent on every send).
  const [permission, setPermission] = useState<PermissionLevel>(() => loadPermission());
  const [permissionMenuOpen, setPermissionMenuOpen] = useState(false);
  // 顶栏整理：次要功能收进「更多」菜单，主栏只留一行。
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  // 顶栏中间「工具」收纳下拉：电商工坊等 6 个快捷入口统一收在这里，
  // 不再单独一排占画布（2026-12-19 用户指红框位置）。
  const [quickToolsOpen, setQuickToolsOpen] = useState(false);
  const permissionRef = useRef<PermissionLevel>(permission);
  permissionRef.current = permission;
  // One shared confirmation dialog for the permission gates.
  const [confirmGate, setConfirmGate] = useState<{
    title: string;
    desc: string;
    confirmLabel: string;
  } | null>(null);
  const confirmActionRef = useRef<(() => void) | null>(null);
  // Confirmed generate/delete actions bypass the gate exactly for
  // the calls they were confirmed for (batch = one confirm).
  const gateBypassRef = useRef(0);
  // Rejector for a pending withGenerateGate promise, so cancelling
  // the confirm dialog unwinds the caller (panel busy state) instead
  // of leaving it pending forever.
  const gateRejectRef = useRef<((e: Error) => void) | null>(null);
  // handleGenerate routes sequence nodes here (defined below).
  const sequenceToTimelineRef = useRef<((node: CanvasNode) => void) | null>(null);
  const locateNodeRef = useRef<((node: CanvasNode) => void) | null>(null);
  const askConfirm = useCallback(
    (title: string, desc: string, confirmLabel: string, action: () => void) => {
      confirmActionRef.current = action;
      setConfirmGate({ title, desc, confirmLabel });
    },
    [],
  );
  const [publishBusyIds, setPublishBusyIds] = useState<string[]>([]);
  // 视频额度可视化： usage stats from generation_jobs (all canvases),
  // refreshed on open and whenever a generation finishes/fails.
  const [usage, setUsage] = useState<GenerationUsage | null>(null);
  const [usageOpen, setUsageOpen] = useState(false);
  const [quotaBudget, setQuotaBudget] = useState<number>(() => {
    try { return Number(localStorage.getItem("muse-canvas-quota-budget-seconds")) || 0; } catch { return 0; }
  });
  const [usageLoading, setUsageLoading] = useState(false);
  const [usageError, setUsageError] = useState("");
  // 连接线显示开关： on = all lines bright with flow + arrows,
  // off = lines faded back. Remembered per device.
  const [edgesVisible, setEdgesVisible] = useState<boolean>(() => {
    try {
      return localStorage.getItem("muse-canvas-edges-visible") !== "0";
    } catch {
      return true;
    }
  });
  const [hoverEdgeId, setHoverEdgeId] = useState<string | null>(null);
  // 找上游/找下游 picker when a node has several neighbours.
  const [neighborMenu, setNeighborMenu] = useState<{
    nodeId: string;
    dir: "up" | "down";
  } | null>(null);
  // 一键整理 undo chip: full pre-organize snapshot (positions +
  // group membership + group lock states), because organize now
  // also auto-groups and locks — undo must restore all three.
  const [layoutUndo, setLayoutUndo] = useState<{
    positions: Map<string, { x: number; y: number }>;
    groupIds: Map<string, string | null>;
    groups: CanvasGroup[];
    createdGroupIds: string[];
  } | null>(null);
  // 节点详情： clicking a node (tap without dragging) opens this
  // detail drawer; drag still moves, shift-click still multi-selects.
  const [detailNodeId, setDetailNodeId] = useState<string | null>(null);
  const [videoModalId, setVideoModalId] = useState<string | null>(null);
  const [imageModalId, setImageModalId] = useState<string | null>(null);
  const [startCardsOpen, setStartCardsOpen] = useState(false);
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  // LibTV-style clean mobile canvas chrome (phone tier < 640px): a
  // bottom-left + sheet for node/quick creation and a bottom-right
  // undo/redo/··· capsule whose ··· sheet holds zoom/fit/desks/tools.
  const [mobilePlusOpen, setMobilePlusOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
  // Downstream/upstream add menu (node right-side + / port drag).
  const [downstreamMenu, setDownstreamMenu] = useState<{
    nodeId: string;
    side: "in" | "out";
    x: number;
    y: number;
    worldX: number;
    worldY: number;
  } | null>(null);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  const wrapRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  // v0.14.11: rAF-coalesced viewport commits for pinch zoom (imperative DOM
  // transform first → React state once per frame, flushed on pointerup/cancel).
  const pinchRafRef = useRef<number | null>(null);
  const pendingViewportRef = useRef<Viewport | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = useRef<string | null>(null);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const initializedRef = useRef(false);
  const framedRef = useRef(false);
  // Last wrap size the adaptive-resize effect has seen; null until
  // the opening frame lands, so the first real size never counts
  // as a "resize" and re-frames over the restored viewport.
  const prevSizeRef = useRef<{ w: number; h: number } | null>(null);
  const dirtyRef = useRef(false);
  const gestureRef = useRef<Gesture | null>(null);
  // Single-instance guard for the 添加下游节点 menu: each port-drag
  // gets a seq, and only the first pointerup for that seq may open
  // the menu (a pointercancel + pointerup pair, or a double-fired
  // up, must never pop it twice). consumedMenuRef does the same for
  // picking a type: one menu instance creates at most one node.
  const connectSeqRef = useRef(0);
  const consumedConnectSeqRef = useRef(0);
  const consumedMenuRef = useRef<object | null>(null);
  const longPressRef = useRef<{ timer: number; x: number; y: number } | null>(null);
  const lastTapRef = useRef<{ t: number; x: number; y: number } | null>(null);
  const pointersRef = useRef(new Map<number, { x: number; y: number }>());
  const toastTimerRef = useRef<number | undefined>(undefined);
  const genJobsRef = useRef<GenJob[]>([]);
  const mergeJobsRef = useRef<((jobs: GenJob[]) => void) | null>(null);
  // v0.10.3: stale / orphan generating-node reaper bookkeeping.
  // - sessionJobIdsRef: direct-mode jobs enqueued by THIS page session (a job
  //   persisted in localStorage from a previous session has no live promise
  //   anymore; treating it as live was what kept the node stuck 22+ minutes);
  // - mountedAtRef: mount grace so the first status poll after reload can
  //   report jobs that are genuinely alive before any orphan is reaped;
  // - lastReapAtRef: throttle (5s) for the periodic sweep.
  const sessionJobIdsRef = useRef<Set<string>>(new Set());
  const mountedAtRef = useRef<number>(Date.now());
  const lastReapAtRef = useRef<number>(0);
  // Signature → last handled time: prevents a same-tick double sweep from
  // counting one orphan as two (which would wrongly exhaust its 1 auto-retry).
  const reapHandledRef = useRef<Map<string, number>>(new Map());
  // (jobId:nodeId) already announced as 已填回 — one toast per completed job.
  const notifiedJobKeysRef = useRef<Set<string>>(new Set());
  // Poster backfill bookkeeping: which missing posters we already
  // asked the server about, and which the client extractor tried.
  const posterSeenRef = useRef(new Set<string>());
  const posterAttemptedRef = useRef(new Set<string>());
  const posterExtractRunningRef = useRef(false);
  const posterExtractTimerRef = useRef<number | undefined>(undefined);
  const prevMissingPosterCountRef = useRef(0);
  // Same bookkeeping for image thumbnails.
  const thumbSeenRef = useRef(new Set<string>());
  const thumbAttemptedRef = useRef(new Set<string>());
  const thumbExtractRunningRef = useRef(false);
  const thumbExtractTimerRef = useRef<number | undefined>(undefined);
  // Every node/edge id this client has ever seen; sent with autosave
  // so the server preserves Agent-added nodes we have not merged yet
  // while still honoring deletions of nodes we did see.
  const seenNodeIdsRef = useRef(new Set<string>());
  const seenPublishIdsRef = useRef(new Set<string>());
  const seenEdgeIdsRef = useRef(new Set<string>());
  const savingRef = useRef(false);
  const saveQueuedRef = useRef(false);
  const lastSavedHashRef = useRef("");
  const bgErrorToastedRef = useRef(false);
  genJobsRef.current = genJobs;
  const stateRef = useRef({ canvasId, nodes, edges, groups, templates, history, title, viewport, selectedIds, selectedEdgeId, selectedGroupId, size, spaceDown, videoModalId, imageModalId, detailNodeId, publishQueue, reviewListOpen, publishOpen, usageOpen, neighborMenu, templatePickerOpen, confirmClear, startCardsOpen, agentOpen, studioOpen, poseAtlasOpen, nodeActionsOpen });
  stateRef.current = { canvasId, nodes, edges, groups, templates, history, title, viewport, selectedIds, selectedEdgeId, selectedGroupId, size, spaceDown, videoModalId, imageModalId, detailNodeId, publishQueue, reviewListOpen, publishOpen, usageOpen, neighborMenu, templatePickerOpen, confirmClear, startCardsOpen, agentOpen, studioOpen, poseAtlasOpen, nodeActionsOpen };

  // Overlay self-heal: a modal whose content node is gone (deleted,
  // media cleared) must not linger as an invisible layer — clear
  // the stale open state so the canvas is never covered by nothing.
  useEffect(() => {
    if (videoModalId && !nodes.some((n) => n.id === videoModalId && n.mediaUrl)) {
      setVideoModalId(null);
    }
    if (imageModalId && !nodes.some((n) => n.id === imageModalId && n.mediaUrl)) {
      setImageModalId(null);
    }
    if (neighborMenu && !nodes.some((n) => n.id === neighborMenu.nodeId)) {
      setNeighborMenu(null);
    }
    if (detailNodeId && !nodes.some((n) => n.id === detailNodeId)) {
      setDetailNodeId(null);
    }
  }, [nodes, videoModalId, imageModalId, neighborMenu, detailNodeId]);

  useEffect(() => {
    for (const node of nodes) seenNodeIdsRef.current.add(node.id);
  }, [nodes]);
  useEffect(() => {
    for (const edge of edges) seenEdgeIdsRef.current.add(edge.id);
  }, [edges]);
  useEffect(() => {
    for (const item of publishQueue) seenPublishIdsRef.current.add(item.id);
  }, [publishQueue]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(""), 3000);
  }, []);

  // v0.10.5: id of the Agent run currently executing (fed by AgentPanel), so
  // the backend canvas-poll path can key its one-time auto-close per run.
  const agentActiveRunIdRef = useRef<string | null>(null);

  // v0.10.5: auto-close the full-screen Agent panel ~600ms after a fresh
  // build actually created nodes on the canvas (per-runId once-guard).
  // The workspace remounts per canvasId, so the guard + timer belong to one
  // canvas; unmount / canvas switch resets them.
  const canvasAutoCloseRef = useRef<CanvasBuiltAutoCloser | null>(null);
  if (!canvasAutoCloseRef.current) {
    canvasAutoCloseRef.current = createCanvasBuiltAutoCloser({
      isPanelOpen: () => Boolean(stateRef.current.agentOpen),
      delayMs: CANVAS_BUILT_AUTOCLOSE_DELAY_MS,
      onAutoClose: (event) => {
        setAgentOpen(false);
        let autopilotRunning = false;
        try {
          const auto = getAutopilotState(canvasId);
          const summary = autopilotStageLabel(stateRef.current.nodes, auto);
          autopilotRunning =
            auto.enabled &&
            summary.total > 0 &&
            summary.running + summary.pending > 0 &&
            summary.failed < summary.total;
        } catch {
          /* ignore autopilot probe */
        }
        showToast(canvasBuiltToastText(event.createdNodeCount, autopilotRunning));
      },
    });
  }

  const openAgent = useCallback((signal?: Omit<NonNullable<AgentSignal>, "seq">) => {
    // Explicit user re-open: never auto-collapse the panel right after.
    canvasAutoCloseRef.current?.cancelPending();
    setAgentOpen(true);
    setStudioOpen(false);
    setMusicMvOpen(false);
    setRailPanel(null);
    setProjectMenu(false);
    if (signal) setAgentSignal({ ...signal, seq: Date.now() });
  }, []);

  const openReplica = useCallback((opts?: { videoUrl?: string; title?: string }) => {
    setReplicaVideoUrl(opts?.videoUrl ?? "");
    setReplicaVideoTitle(opts?.title ?? "");
    setReplicaOpen(true);
    setMoreMenuOpen(false);
    setQuickToolsOpen(false);
    setProjectMenu(false);
    setStartCardsOpen(false);
    setMobilePlusOpen(false);
    setCreateMenu(null);
    setContextMenu(null);
  }, []);

  const openStudio = useCallback(() => {
    canvasAutoCloseRef.current?.cancelPending();
    setStudioOpen(true);
    setAgentOpen(false);
    setMusicMvOpen(false);
    setRailPanel(null);
    setProjectMenu(false);
    setStartCardsOpen(false);
  }, []);

  const closeAgentPanel = useCallback(() => {
    canvasAutoCloseRef.current?.cancelPending();
    setAgentOpen(false);
  }, []);

  const openMusicMv = useCallback(() => {
    setMusicMvOpen(true);
    setAgentOpen(false);
    setStudioOpen(false);
    setRailPanel(null);
    setProjectMenu(false);
    setStartCardsOpen(false);
    setMoreMenuOpen(false);
    setQuickToolsOpen(false);
  }, []);

  // Cancel a pending auto-close cleanly when the panel is closed by any
  // path, another panel takes over, or the canvas changes / unmounts.
  useEffect(() => {
    if (!agentOpen) canvasAutoCloseRef.current?.cancelPending();
  }, [agentOpen]);
  useEffect(() => {
    if (
      studioOpen ||
      publishOpen ||
      skillCenterOpen ||
      powerToolsKind ||
      apiKeysOpen ||
      artTextOpen ||
      ecommerceMasterOpen ||
      dramaMasterOpen ||
      inspirationOpen ||
      usageOpen ||
      startCardsOpen ||
      templatePickerOpen ||
      reviewListOpen
    ) {
      canvasAutoCloseRef.current?.cancelPending();
    }
  }, [
    studioOpen,
    publishOpen,
    skillCenterOpen,
    powerToolsKind,
    apiKeysOpen,
    artTextOpen,
    ecommerceMasterOpen,
    dramaMasterOpen,
    inspirationOpen,
    usageOpen,
    startCardsOpen,
    templatePickerOpen,
    reviewListOpen,
  ]);
  useEffect(() => {
    return () => {
      canvasAutoCloseRef.current?.reset();
    };
  }, [canvasId]);

  const handleAgentRunActiveChange = useCallback(
    (active: boolean, activeRunId?: string | null) => {
      agentActiveRunIdRef.current = activeRunId ?? null;
      setAgentActive(active);
    },
    [],
  );

  // 节点加入对话： open the Agent panel with these nodes as reference
  // chips in the composer (node id + type + title + prompt/media),
  // so 「这个视频帮我写发布文案」 points at exactly those nodes.
  const joinChat = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      setContextMenu(null);
      openAgent({ referenceNodeIds: ids, focus: true });
      showToast(
        ids.length > 1
          ? `已把 ${ids.length} 个节点加入对话，在右侧直接说要求`
          : "已加入对话，在右侧直接说要求，比如「这个视频帮我写发布文案」",
      );
    },
    [openAgent, showToast],
  );

  // 框选批量下载 （直播复刻）: media bytes / text content, sequential.
  const downloadSelected = useCallback(
    async (ids: string[]) => {
      const targets = stateRef.current.nodes.filter((n) => ids.includes(n.id));
      if (!targets.length) return;
      showToast(`正在批量下载 ${targets.length} 个节点…`);
      const { done, skipped, failed } = await batchDownloadNodes(targets);
      showToast(
        `批量下载完成：成功 ${done} 个${skipped ? `，${skipped} 个还没结果跳过` : ""}${failed ? `，${failed} 个下载失败` : ""}`,
      );
    },
    [showToast],
  );

  // 设为参考视频 toggle (toolbar button + right-click menu): the
  // badge shows on the node, wired-in slots count it as 参考视频，
  // and generation receives it as role=reference-video.
  const toggleReferenceVideo = useCallback(
    (node: CanvasNode) => {
      const next = !node.referenceVideo;
      dirtyRef.current = true;
      setSaveState((prev) => (prev === "saving" ? prev : "dirty"));
      setNodes((list) =>
        list.map((n) => (n.id === node.id ? { ...n, referenceVideo: next } : n)),
      );
      showToast(
        next
          ? `「${node.title}」已设为参考视频，连到生成配置/视频节点就会按参考视频生成`
          : `「${node.title}」已取消参考视频标记`,
      );
    },
    [showToast],
  );

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    setSaveState((prev) => (prev === "saving" ? prev : "dirty"));
  }, []);

  // v0.10.3: stale / orphan generating-node reaper. Runs on canvas load, when
  // the app returns to the foreground (visibilitychange → visible), on the
  // autopilot tick and every 5s while any node is `generating`. A node is
  // reaped when its live job exceeded the hard wall-clock timeout (4 min for
  // script/image/audio, 9 min for video/compose) or when no live job exists
  // for it in THIS session (orphan from a killed/backgrounded WebView) after
  // the grace periods. Orphan nodes get at most one automatic retry when
  // autopilot is enabled; otherwise they become `failed` + blocked with an
  // honest message so the slot / downstream nodes are never stuck forever.
  const runStaleReaper = useCallback(
    (force = false): void => {
      if (!loaded) return;
      const now = Date.now();
      if (!force && now - lastReapAtRef.current < 4000) return;
      lastReapAtRef.current = now;
      const cur = stateRef.current;
      if (!cur.nodes.some((n) => n.status === "generating")) return;
      let mode = "local";
      try {
        mode = getMuseConnectionMode();
      } catch {
        /* ignore */
      }
      const liveJobIds: string[] = [];
      for (const job of genJobsRef.current) {
        if (job.status !== "running" && job.status !== "queued") continue;
        // Direct mode: only jobs enqueued in this page session still have a
        // live wait/download promise. A persisted "running" row from a
        // previous session is an orphan, not a live job.
        if (mode === "direct" && !sessionJobIdsRef.current.has(job.id)) continue;
        liveJobIds.push(job.id);
      }
      const res = reapStaleGeneratingNodes({
        nodes: cur.nodes,
        liveJobIds,
        now,
        mountedAt: mountedAtRef.current,
      });
      if (!res.changed) return;
      const handled = reapHandledRef.current;
      if (handled.size > 120) handled.clear();
      const freshItems = res.reaped.filter((item) => {
        const orig = cur.nodes.find((n) => n.id === item.nodeId);
        const sig = `${item.nodeId}|${String(orig?.generationJobId ?? "")}|${String(orig?.generationStartedAt ?? "")}`;
        const last = handled.get(sig) ?? 0;
        if (now - last < 3000) return false;
        handled.set(sig, now);
        return true;
      });
      if (!freshItems.length) return;
      const patches = new Map<string, Partial<CanvasNode>>();
      const autoRetried: string[] = [];
      for (const item of freshItems) {
        let retried = false;
        if (item.reason === "orphan") {
          const rec = markAutopilotOrphanRetry(canvasId, item.nodeId);
          retried = rec.retried;
        }
        if (retried) {
          // One automatic retry: back to draft with the triggered guard
          // released so the next autopilot tick re-triggers it.
          patches.set(item.nodeId, {
            status: "draft",
            generationError: "",
            generationJobId: null,
            generationStartedAt: null,
          });
          autoRetried.push(item.title || "节点");
        } else {
          patches.set(item.nodeId, {
            status: "failed",
            generationError: item.message,
            generationJobId: null,
            generationStartedAt: null,
          });
          markAutopilotBlocked(canvasId, item.nodeId);
        }
      }
      markDirty();
      setNodes((list) =>
        list.map((n) => {
          const patch = patches.get(n.id);
          return patch ? ({ ...n, ...patch } as CanvasNode) : n;
        }),
      );
      setAutopilotState(getAutopilotState(canvasId));
      if (autoRetried.length) {
        setAutopilotTick((t) => t + 1);
        showToast(`「${autoRetried[0]}」上次生成中断，已自动重试（最多 1 次）`);
      } else {
        const first = freshItems[0];
        if (first) {
          showToast(
            `「${first.title || "节点"}」${first.reason === "orphan" ? "生成已中断" : "等待超时"}，点重试即可继续`,
          );
        }
      }
    },
    [canvasId, loaded, markDirty, showToast],
  );

  const lastResumeRecoveryRef = useRef(0);
  const resumeRecoveryInFlightRef = useRef(false);
  // v0.14.14: resume-time direct WebSocket recovery + stuck-task reaper.
  // Triggered by visibilitychange → visible and the native Android resume
  // signal. Performs at most ONE reconnect + ONE status re-check, then fails
  // any generating node whose deadline passed or whose socket stayed dropped
  // — leaving the one-tap 「重试生成」 button instead of an endless 生成中.
  const recoverStalledGeneratingOnResume = useCallback(async (): Promise<void> => {
    if (!loaded || resumeRecoveryInFlightRef.current) return;
    const now = Date.now();
    if (now - lastResumeRecoveryRef.current < 1500) return;
    lastResumeRecoveryRef.current = now;
    if (!stateRef.current.nodes.some((n) => n.status === "generating")) return;
    let mode = "local";
    try {
      mode = getMuseConnectionMode();
    } catch {
      /* ignore */
    }
    let socketDropped = false;
    let reconnectFailed = false;
    resumeRecoveryInFlightRef.current = true;
    try {
      if (mode === "direct") {
        const recheck = await recheckStalledDirectTasksOnce().catch(() => null);
        if (recheck) {
          socketDropped = recheck.socketWasClosed;
          reconnectFailed = recheck.reconnectFailed;
        }
      }
      try {
        const res = await api.generationStatus({ canvasId });
        mergeJobsRef.current?.(res.jobs);
      } catch {
        /* offline: the local deadline reaper below still settles nodes */
      }
      const jobs = (genJobsRef.current ?? []).map((j) => ({
        id: j.id,
        nodeId: j.nodeId,
        status: j.status,
        createdAt: j.createdAt,
        deadlineAt: (j as unknown as { deadlineAt?: string | null }).deadlineAt ?? null,
      }));
      const res = reapDisconnectedGeneratingNodes({
        nodes: stateRef.current.nodes,
        jobs,
        now: Date.now(),
        socketDropped,
        reconnectFailed,
      });
      if (res.changed) {
        markDirty();
        setNodes(res.nodes as CanvasNode[]);
        const first = res.reaped[0];
        if (first) {
          showToast(`「${first.title || "节点"}」${first.message}`);
        }
      }
      runStaleReaper(true);
    } finally {
      resumeRecoveryInFlightRef.current = false;
    }
  }, [canvasId, loaded, markDirty, runStaleReaper, showToast]);

  useEffect(() => {
    if (!loaded) return;
    runStaleReaper(true);
    const onResumeSignal = () => {
      runStaleReaper(true);
      void recoverStalledGeneratingOnResume();
    };
    const onVisible = () => {
      try {
        if (document.visibilityState === "visible") onResumeSignal();
      } catch {
        /* ignore */
      }
    };
    try {
      document.addEventListener("visibilitychange", onVisible);
    } catch {
      /* ignore */
    }
    // Native Android resume hook (MainActivity.onResume → JS).
    try {
      (window as unknown as Record<string, unknown>).__museNativeResume = onResumeSignal;
      window.addEventListener("muse-native-resume", onResumeSignal);
    } catch {
      /* ignore */
    }
    const timer = window.setInterval(() => {
      if (stateRef.current.nodes.some((n) => n.status === "generating")) {
        runStaleReaper(false);
      }
    }, 5000);
    return () => {
      window.clearInterval(timer);
      try {
        document.removeEventListener("visibilitychange", onVisible);
      } catch {
        /* ignore */
      }
      try {
        delete (window as unknown as Record<string, unknown>).__museNativeResume;
        window.removeEventListener("muse-native-resume", onResumeSignal);
      } catch {
        /* ignore */
      }
    };
  }, [loaded, runStaleReaper, recoverStalledGeneratingOnResume]);

  // v0.10.3: 「重试失败项」 — reset failed / blocked autopilot nodes to draft
  // and release their blocked + triggered guards so the next tick reruns them.
  const retryFailedAutopilotNodes = useCallback(() => {
    const cur = getAutopilotState(canvasId);
    const ids = autopilotFailedNodeIds(stateRef.current.nodes, cur);
    if (!ids.length) return;
    const idSet = new Set(ids);
    markDirty();
    setNodes((list) =>
      list.map((n) =>
        idSet.has(n.id) && n.status !== "done"
          ? {
              ...n,
              status: "draft" as const,
              generationError: "",
              generationJobId: null,
              generationStartedAt: null,
            }
          : n,
      ),
    );
    setAutopilotState(retryAutopilotNodes(canvasId, ids));
    setAutopilotTick((t) => t + 1);
    showToast(`已重置 ${ids.length} 个失败节点，正在重试`);
  }, [canvasId, markDirty, showToast]);

  // 导演台/剪辑台切换： editor expands the timeline dock under the
  // canvas; director folds it back to the slim bar. Same nodes,
  // same canvas — only the working surface changes.
  const switchDeskMode = useCallback(
    (mode: DeskMode) => {
      setDeskMode(mode);
      saveDeskMode(mode);
      setTimelineOpen(mode === "editor");
      showToast(
        mode === "editor"
          ? "剪辑台：底部时间轴已展开，顶边可拖拽调高，按目标时长精剪、合成成片"
          : "导演台：专注建节点和生成，时间轴收成底部细条，点展开或上拖随时看",
      );
    },
    [showToast],
  );

  // 资产锁定/解锁 （只改指定资产）: locked nodes refuse regenerate,
  // delete, drag-move, organize and edits everywhere (client guards
  // below + server enqueue/applyCanvasOps guards).
  const setNodesLocked = useCallback(
    (ids: string[], locked: boolean) => {
      if (!ids.length) return;
      const idSet = new Set(ids);
      markDirty();
      setNodes((list) =>
        list.map((n) => (idSet.has(n.id) ? { ...n, locked } : n)),
      );
      showToast(
        locked
          ? `已锁定 ${ids.length} 个资产：重做/批量生成/删除/整理都不会动它们`
          : `已解锁 ${ids.length} 个资产，现在可以改了`,
      );
    },
    [markDirty, showToast],
  );

  // 编组锁定（防误触）: distinct from the asset lock above. A
  // locked group's members cannot be dragged singly, deleted or
  // ungrouped (dragging the group title still moves the whole
  // group as one unit, and the group can be scaled) — the accidents that wreck
  // a tidy board — while clicking a member still opens its detail
  // and explicit buttons （整组生成/确认、单个生成） still work.
  // 一键整理 auto-groups + locks; manual 打组 locks too. Unlock
  // from the group header lock button / group context menu /
  // node detail.
  const lockedGroupOf = useCallback(
    (node: CanvasNode): CanvasGroup | undefined =>
      node.groupId
        ? stateRef.current.groups.find((g) => g.id === node.groupId && g.locked)
        : undefined,
    [],
  );
  const setGroupLocked = useCallback(
    (groupId: string, locked: boolean) => {
      const group = stateRef.current.groups.find((g) => g.id === groupId);
      if (!group || group.locked === locked) return;
      markDirty();
      setGroups((list) =>
        list.map((g) => (g.id === groupId ? { ...g, locked } : g)),
      );
      showToast(
        locked
          ? `「${group.title}」已锁定防误触：组内节点单独拖不动、删不掉；拖组标题可整组移动，组头按钮/右下角手柄可整组缩放`
          : `「${group.title}」已解锁：现在可以单独拖动组内节点、解组了`,
      );
    },
    [markDirty, showToast],
  );

  // 编组单独缩放： scale every member's position (around the group
  // centre) and card scale together, so the whole group grows /
  // shrinks as one unit without touching other groups. Works
  // locked or not (explicit button/handle); per-node asset-locked
  // members stay put.
  const scaleGroup = useCallback(
    (groupId: string, factor: number) => {
      const s = stateRef.current;
      const group = s.groups.find((g) => g.id === groupId);
      const members = s.nodes.filter((n) => n.groupId === groupId && !n.locked);
      if (!group || !members.length) return;
      const minX = Math.min(...members.map((n) => n.x));
      const minY = Math.min(...members.map((n) => n.y));
      const maxX = Math.max(...members.map((n) => n.x + nodeW(n)));
      const maxY = Math.max(...members.map((n) => n.y + nodeHeight(n)));
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      // Clamp the factor so no member leaves the 0.35–2.5 scale band.
      let f = factor;
      for (const n of members) {
        const cur = nodeScale(n);
        f = Math.min(f, 2.5 / cur);
        f = Math.max(f, Math.min(factor, 0.35 / cur));
      }
      if (Math.abs(f - 1) < 0.01) {
        showToast(
          factor > 1
            ? `「${group.title}」已经放到最大了`
            : `「${group.title}」已经缩到最小了`,
        );
        return;
      }
      markDirty();
      const ids = new Set(members.map((n) => n.id));
      setNodes((list) =>
        list.map((n) =>
          ids.has(n.id)
            ? {
                ...n,
                x: Math.round(cx + (n.x - cx) * f),
                y: Math.round(cy + (n.y - cy) * f),
                scale: clamp(nodeScale(n) * f, 0.35, 2.5),
              }
            : n,
        ),
      );
      setSelectedGroupId(groupId);
      showToast(
        `「${group.title}」已${f > 1 ? "放大" : "缩小"}（整组 ${members.length} 个节点一起${f > 1 ? "放大" : "缩小"}，其它组不动）`,
      );
    },
    [markDirty, showToast],
  );

  /* ---------- 视频额度可视化 (auto-detect from real job records) ---------- */
  // Muse does not expose an exact account video-quota balance, so
  // the badge/panel visualize this space's own generation_jobs:
  // successes, failures and quota-wall hits in the last 24h / 7d.
  // Refreshed when the canvas opens, when the panel opens, and
  // whenever a generation finishes or fails (see polling effect) —
  // never on a tight timer.
  const usageInFlightRef = useRef(false);
  const fetchUsage = useCallback(async () => {
    if (usageInFlightRef.current) return;
    usageInFlightRef.current = true;
    setUsageLoading(true);
    try {
      const data = await api.generationUsage({
        tzOffsetMinutes: -new Date().getTimezoneOffset(),
      });
      setUsage(data);
      setUsageError("");
    } catch {
      setUsageError("额度统计没拉到，网络恢复后点「重新检测」。");
    } finally {
      usageInFlightRef.current = false;
      setUsageLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!loaded) return;
    // Deferred: node thumbnails/posters get the connection first;
    // the quota badge can land a couple of seconds later.
    const timer = window.setTimeout(() => void fetchUsage(), 2500);
    return () => window.clearTimeout(timer);
  }, [loaded, fetchUsage]);

  // A generation just finished/failed (terminal set changed): the
  // usage numbers moved, so re-detect once, debounced.
  const terminalSigRef = useRef("");
  useEffect(() => {
    if (!loaded) return;
    const sig = genJobs
      .filter((j) => j.status === "done" || j.status === "failed")
      .map((j) => `${j.id}:${j.status}`)
      .join(",");
    if (!sig || sig === terminalSigRef.current) return;
    terminalSigRef.current = sig;
    const timer = window.setTimeout(() => void fetchUsage(), 800);
    return () => window.clearTimeout(timer);
  }, [genJobs, loaded, fetchUsage]);

  useEffect(() => {
    try {
      localStorage.setItem("muse-canvas-edges-visible", edgesVisible ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [edgesVisible]);

  // The 撤销整理 chip lingers long enough to use, then gets out of
  // the way (Ctrl+Z still undoes the layout afterwards).
  useEffect(() => {
    if (!layoutUndo) return;
    const timer = window.setTimeout(() => setLayoutUndo(null), 15000);
    return () => window.clearTimeout(timer);
  }, [layoutUndo]);

  /* ---------- viewport helpers ---------- */

  const boundsOf = useCallback((list: CanvasNode[]) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const node of list) {
      minX = Math.min(minX, node.x);
      minY = Math.min(minY, node.y);
      maxX = Math.max(maxX, node.x + nodeW(node));
      maxY = Math.max(maxY, node.y + nodeHeight(node));
    }
    return { minX, minY, maxX, maxY, bw: maxX - minX, bh: maxY - minY };
  }, []);

  // 自动适配 framing: present the board at the current device's
  // size. The usable rect is the screen minus the floating chrome
  // (left rail, top bar, bottom dock/zoom cluster, per-tier
  // reserves in adaptive.ts); the whole board fits inside it
  // whenever the fit zoom stays readable for that tier (phone
  // floor — a phone shows the board phone-sized, not at desktop
  // zoom with nodes spilling off-screen). A board too big
  // to read whole anchors its top-left clear of the rail/top bar
  // at the floor zoom; only the manual 适应全部 button shrinks
  // below the floor to show everything at once.
  const frameAdaptive = useCallback(
    (list: CanvasNode[]) => {
      const { w, h } = stateRef.current.size;
      if (w === 0 || h === 0) return;
      const layout = TIER_LAYOUT[tierForWidth(w)];
      if (list.length === 0) {
        setViewport({
          x: RAIL_W + (w - RAIL_W) / 2,
          y: h / 2,
          k: layout.emptyK,
        });
        return;
      }
      const b = boundsOf(list);
      const availW = Math.max(80, w - RAIL_W - layout.sideReserve * 2);
      const availH = Math.max(80, h - layout.topReserve - layout.bottomReserve);
      const fitK = Math.min(availW / b.bw, availH / b.bh);
      if (fitK >= layout.floorK) {
        const k = Math.min(fitK, 1);
        setViewport({
          x: RAIL_W + layout.sideReserve + availW / 2 - (b.minX + b.bw / 2) * k,
          y: layout.topReserve + availH / 2 - (b.minY + b.bh / 2) * k,
          k,
        });
        return;
      }
      const k = layout.floorK;
      setViewport({
        x: RAIL_W + layout.sideReserve - b.minX * k,
        y: layout.topReserve - b.minY * k,
        k,
      });
    },
    [boundsOf],
  );

  const fitAll = useCallback(
    (list: CanvasNode[]) => {
      const { w, h } = stateRef.current.size;
      if (w === 0 || h === 0 || list.length === 0) return;
      const layout = TIER_LAYOUT[tierForWidth(w)];
      const b = boundsOf(list);
      const availW = Math.max(80, w - RAIL_W - layout.sideReserve * 2);
      const availH = Math.max(80, h - layout.topReserve - layout.bottomReserve);
      const k = clamp(Math.min(availW / b.bw, availH / b.bh), MIN_K, 1.05);
      setViewport({
        x: RAIL_W + layout.sideReserve + availW / 2 - (b.minX + b.bw / 2) * k,
        y: layout.topReserve + availH / 2 - (b.minY + b.bh / 2) * k,
        k,
      });
    },
    [boundsOf],
  );

  const centerOnNode = useCallback((node: CanvasNode, minK = 0) => {
    const { size: s, viewport: vp } = stateRef.current;
    const k = clamp(Math.max(vp.k, minK), MIN_K, MAX_K);
    setViewport({
      x: RAIL_W + (s.w - RAIL_W) / 2 - (node.x + nodeW(node) / 2) * k,
      y: s.h / 2 - (node.y + nodeHeight(node) / 2) * k,
      k,
    });
  }, []);

  const zoomAt = useCallback((relX: number, relY: number, factor: number) => {
    setViewport((vp) => {
      const k = clamp(vp.k * factor, MIN_K, MAX_K);
      const ratio = k / vp.k;
      return { x: relX - (relX - vp.x) * ratio, y: relY - (relY - vp.y) * ratio, k };
    });
  }, []);

  /* ---------- load + autosave (dirty-only; load never writes back) ---------- */

  useEffect(() => {
    const data = canvasQuery.data;
    if (!data || initializedRef.current) return;
    initializedRef.current = true;
    setTitle(data.title);
    setNodes(data.nodes);
    setEdges(data.edges);
    setGroups(data.groups);
    setTemplates(data.templates);
    setHistory(data.history);
    setPublishQueue(data.publishQueue ?? []);
    setLoaded(true);
    // v0.14.14: after restore, detect any dangling blob:/idb-media:// local
    // reference and mark the node clearly (never silently fail at generation).
    void (async () => {
      try {
        const dangling = await findDanglingLocalRefs(
          data.nodes as unknown as Array<Record<string, unknown>>,
        );
        if (!dangling.length) return;
        const marked = applyDanglingLocalRefMarks(
          data.nodes as unknown as Array<Record<string, unknown>>,
          dangling,
        );
        if (marked.changed) {
          setNodes(marked.nodes as unknown as CanvasNode[]);
          markDirty();
          showToast(`${LOCAL_REF_INVALID_TEXT}（已标在对应节点上）`);
        }
      } catch {
        /* best-effort local check */
      }
    })();
  }, [canvasQuery.data]);

  // Slow first load: the manual-reopen prompt waits until several
  // automatic attempts have already failed (failureCount >= 2,
  // roughly 18s of timeouts+backoff) — before that the status line
  // alone says 自动重试中， so a merely slow open never reads as a
  // fault. A 30s backstop covers a request that hangs without
  // ever failing an attempt.
  useEffect(() => {
    if (loaded) return;
    if (canvasQuery.failureCount >= 2) {
      setLoadSlow(true);
      return;
    }
    const timer = window.setTimeout(() => setLoadSlow(true), 30000);
    return () => window.clearTimeout(timer);
  }, [loaded, canvasQuery.failureCount]);

  // A background refetch failure after load: toast once per episode,
  // canvas stays open and usable.
  useEffect(() => {
    if (!loaded) return;
    if (canvasQuery.isError && !bgErrorToastedRef.current) {
      bgErrorToastedRef.current = true;
      showToast("后台同步抖了一下，画布照常能用，生成结果会自动填回");
    }
    if (canvasQuery.isSuccess) bgErrorToastedRef.current = false;
  }, [loaded, canvasQuery.isError, canvasQuery.isSuccess, showToast]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => observer.disconnect();
  }, [loaded]);

  // First frame once we know the screen size: restore this device
  // tier's viewport from localStorage, or auto-fit the board to
  // this screen. The restore zoom floor is per-tier (a phone
  // viewport the user pinched out to must not snap back to a
  // desktop-readable zoom on reopen), and a viewport saved at a
  // different exact size within the tier (another phone, rotated)
  // is center-anchored onto the current size. The server never
  // stores a viewport.
  useEffect(() => {
    if (!loaded || framedRef.current || size.w === 0) return;
    framedRef.current = true;
    prevSizeRef.current = size;
    const bucket = tierForWidth(size.w);
    const layout = TIER_LAYOUT[bucket];
    try {
      const raw =
        localStorage.getItem(`muse-canvas-viewport-${canvasId}-${bucket}`) ??
        (canvasId === "legacy-main"
          ? localStorage.getItem(`muse-canvas-viewport-${bucket}`)
          : null);
      if (raw) {
        const saved = JSON.parse(raw) as Viewport & { w?: number; h?: number };
        if (Number.isFinite(saved.x) && Number.isFinite(saved.y) && saved.k > 0) {
          const shifted = {
            x: saved.x + (Number.isFinite(saved.w) ? (size.w - (saved.w ?? size.w)) / 2 : 0),
            y: saved.y + (Number.isFinite(saved.h) ? (size.h - (saved.h ?? size.h)) / 2 : 0),
          };
          const k = clamp(saved.k, layout.restoreFloorK, MAX_K);
          const ratio = k / saved.k;
          const restored = {
            x: size.w / 2 - (size.w / 2 - shifted.x) * ratio,
            y: size.h / 2 - (size.h / 2 - shifted.y) * ratio,
            k,
          };
          // Sanity: nodes move between visits (Agent builds new
          // zones, 整理画布 re-lays the board), so a saved viewport
          // can point at empty space with every node off-screen —
          // which reads exactly like 画布打不开. Only restore it
          // when at least one node would actually be visible.
          const list = stateRef.current.nodes;
          const margin = 240;
          const anyVisible =
            list.length === 0 ||
            list.some(
              (node) =>
                node.x * k + restored.x + nodeW(node) * k > -margin &&
                node.x * k + restored.x < size.w + margin &&
                node.y * k + restored.y + nodeHeight(node) * k > -margin &&
                node.y * k + restored.y < size.h + margin,
            );
          if (anyVisible) {
            setViewport(restored);
            return;
          }
        }
      }
    } catch {
      /* localStorage unavailable: auto-fit below */
    }
    frameAdaptive(stateRef.current.nodes);
  }, [loaded, size, frameAdaptive, canvasId]);

  useEffect(() => {
    if (!framedRef.current || size.w === 0) return;
    const bucket = tierForWidth(size.w);
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          `muse-canvas-viewport-${canvasId}-${bucket}`,
          JSON.stringify({ ...viewport, w: size.w, h: size.h }),
        );
      } catch {
        /* ignore */
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [viewport, size, canvasId]);

  // 实时适配： rotation / window resize after the opening frame.
  // Crossing a device tier (phone↔tablet↔desktop) or flipping
  // orientation re-fits the board to the new screen size — that
  // is the moment the presentation size changes. A same-tier
  // resize (dragging a desktop window, mobile browser chrome or
  // keyboard showing/hiding) keeps the world point at screen
  // center fixed, so content never jumps or slides off-screen.
  useEffect(() => {
    if (!framedRef.current || size.w === 0 || size.h === 0) return;
    const prev = prevSizeRef.current;
    prevSizeRef.current = size;
    if (!prev || (prev.w === size.w && prev.h === size.h)) return;
    const tier = tierForWidth(size.w);
    const tierChanged = tierForWidth(prev.w) !== tier;
    const orientationFlipped = prev.w >= prev.h !== size.w >= size.h;
    if (tierChanged || orientationFlipped) {
      frameAdaptive(stateRef.current.nodes);
      showToast(`已按${TIER_LABEL[tier]}尺寸适配画布`);
      return;
    }
    const dx = (size.w - prev.w) / 2;
    const dy = (size.h - prev.h) / 2;
    setViewport((vp) => ({ ...vp, x: vp.x + dx, y: vp.y + dy }));
  }, [size, frameAdaptive, showToast]);

  const doSave = useCallback(async () => {
    // Single-flight: a save requested mid-save queues exactly one
    // follow-up with the latest state instead of racing full-document
    // writes against generation/Agent writes on the server.
    if (savingRef.current) {
      saveQueuedRef.current = true;
      return;
    }
    const s = stateRef.current;
    // v0.10.4: move oversized inline data: media (e.g. a legacy 6 MB video
    // data URL) into IndexedDB before serialising the canvas so localStorage's
    // ~5 MB quota never fails the save. Existing refs pass through untouched
    // and the data URL→ref mapping is cached, keeping the save hash stable.
    let nodesForSave = s.nodes;
    try {
      nodesForSave = await externalizeLargeMediaInNodes(s.nodes);
    } catch {
      nodesForSave = s.nodes;
    }
    const payload = {
      canvasId,
      version: 2 as const,
      title: s.title,
      nodes: nodesForSave,
      edges: s.edges,
      groups: s.groups,
      templates: s.templates,
      history: s.history,
      viewport: { x: 0, y: 0, k: 0 },
      baseNodeIds: [...seenNodeIdsRef.current].slice(0, 1000),
      baseEdgeIds: [...seenEdgeIdsRef.current].slice(0, 2000),
      publishQueue: s.publishQueue,
      basePublishIds: [...seenPublishIdsRef.current].slice(0, 200),
    };
    // Hash the document only (seen-id lists grow without edits).
    const hash = JSON.stringify({
      canvasId: payload.canvasId,
      title: payload.title, nodes: payload.nodes, edges: payload.edges,
      groups: payload.groups, templates: payload.templates, history: payload.history,
      publishQueue: payload.publishQueue,
    });
    if (hash === lastSavedHashRef.current) {
      dirtyRef.current = false;
      setSaveState("saved");
      return;
    }
    savingRef.current = true;
    setSaveState("saving");
    try {
      const res = await api.saveCanvas(payload);
      lastSavedHashRef.current = hash;
      // Edits made while saving stay dirty and trigger the follow-up.
      if (!saveQueuedRef.current) dirtyRef.current = false;
      setSaveState(saveQueuedRef.current ? "dirty" : "saved");
      setSavedAt(new Date(res.updatedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }));
    } catch {
      // Inline indicator only （保存失败，点重试） — never a popup, and
      // no automatic retry loop; the next edit or a tap retries.
      setSaveState("error");
    } finally {
      savingRef.current = false;
      if (saveQueuedRef.current) {
        saveQueuedRef.current = false;
        void doSave();
      }
    }
  }, [canvasId]);

  // Flush pending edits before returning home / switching canvas:
  // wait out the debounce and any in-flight save, and report
  // failure honestly so the caller can stay on the canvas instead
  // of silently dropping edits.
  const flushSave = useCallback(async (): Promise<boolean> => {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (savingRef.current || saveQueuedRef.current) {
        await new Promise((resolve) => window.setTimeout(resolve, 100));
        continue;
      }
      if (!dirtyRef.current) return true;
      await doSave();
      if (!dirtyRef.current && !savingRef.current && !saveQueuedRef.current) {
        return true;
      }
      if (!savingRef.current && dirtyRef.current) {
        // doSave failed (inline 保存失败 state) or edits landed
        // during the save; one more pass decides.
        await new Promise((resolve) => window.setTimeout(resolve, 120));
        if (!dirtyRef.current) return true;
        await doSave();
        return !dirtyRef.current;
      }
    }
    return !dirtyRef.current;
  }, [doSave]);

  const flushSaveRef = useRef(flushSave);
  flushSaveRef.current = flushSave;

  /* ---------- 待发布 queue ---------- */

  const updatePublishItemLocal = useCallback(
    (id: string, patch: Partial<PublishItem>) => {
      markDirty();
      setPublishQueue((list) =>
        list.map((it) =>
          it.id === id ? { ...it, ...patch, updatedAt: new Date().toISOString() } : it,
        ),
      );
    },
    [markDirty],
  );

  // 加入待发布： snapshot the video + its cover (same-group 封面 image
  // first, then the video poster) into the queue. One active entry
  // per video node — re-adding opens the existing entry instead of
  // duplicating it.
  const addToPublish = useCallback(
    (nodeId: string) => {
      const s = stateRef.current;
      const node = s.nodes.find((n) => n.id === nodeId);
      if (!node) return;
      const existing = s.publishQueue.find((it) => it.nodeId === nodeId);
      setContextMenu(null);
      setPublishOpen(true);
      if (existing) {
        showToast(`「${node.title}」已在待发布队列里（${existing.platforms.length} 个平台）`);
        return;
      }
      const cover =
        s.nodes.find(
          (n) =>
            n.type === "image" &&
            n.mediaUrl &&
            n.title.includes("封面") &&
            ((node.groupId && n.groupId === node.groupId) ||
              (node.episode > 0 && n.episode === node.episode)),
        ) ??
        s.nodes.find(
          (n) => n.type === "image" && n.mediaUrl && n.title.includes("封面"),
        );
      const now = new Date().toISOString();
      const item: PublishItem = {
        id: `pub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        nodeId: node.id,
        title: node.title,
        videoUrl: node.mediaUrl,
        coverUrl: cover ? cover.thumbUrl || cover.mediaUrl : node.posterUrl,
        coverNodeId: cover?.id ?? "",
        platforms: [...SUPPORTED_PLATFORM_IDS],
        status: "pending",
        scheduledAt: "",
        productName: "",
        productUrl: "",
        attachCart: false,
        cartStatus: "none",
        aiDisclosure: "pending",
        aiLabelText: "内容由AI生成",
        copies: [],
        results: [],
        createdAt: now,
        updatedAt: now,
      };
      markDirty();
      setPublishQueue((list) => [item, ...list]);
      showToast(
        node.mediaUrl
          ? `已加入待发布：${node.title}（默认抖音/快手/小红书/视频号/微博）`
          : `已加入待发布：${node.title}，视频生成好后才能发布`,
      );
    },
    [markDirty, showToast],
  );

  const removePublishItem = useCallback(
    (id: string) => {
      markDirty();
      setPublishQueue((list) => list.filter((it) => it.id !== id));
      showToast("已移出待发布队列");
    },
    [markDirty, showToast],
  );

  // Copy generation / publishing run as Agent tasks (browser
  // automation on the user's logged-in creator accounts). The item
  // must be saved first so the Agent reads the same queue entry.
  const sendPublishAgentTask = useCallback(
    async (item: PublishItem, kind: "copy" | "publish") => {
      const node = stateRef.current.nodes.find((n) => n.id === item.nodeId);
      const published = new Set(
        item.results.filter((r) => r.status === "published").map((r) => r.platform),
      );
      const targets = item.platforms.filter(
        (id) => SUPPORTED_PLATFORM_IDS.includes(id) && !published.has(id),
      );
      if (kind === "publish") {
        if (!item.videoUrl && !node?.mediaUrl) {
          showToast("视频还没生成好，生成完成后再全自动发布");
          return;
        }
        if (targets.length === 0) {
          showToast("所选平台全部已发布，不会重复发布");
          return;
        }
      } else if (item.platforms.length === 0) {
        showToast("先勾选至少一个目标平台，再生成文案");
        return;
      }
      setPublishBusyIds((list) => [...new Set([...list, item.id])]);
      try {
        await flushSave();
        const platformList = (kind === "publish" ? targets : item.platforms)
          .map((id) => `${platformName(id)}(${id})`)
          .join("、");
        const copyLines = item.copies
          .filter((c) => targets.includes(c.platform))
          .map(
            (c) =>
              `- ${platformName(c.platform)}：标题「${c.title}」正文「${c.body}」话题「${c.hashtags}」活动「${c.activity}」`,
          )
          .join("\n");
        const content =
          kind === "copy"
            ? `为待发布条目生成发布文案。条目 id：${item.id}，画布 id：${canvasId}，标题：《${item.title}》，视频节点：${item.nodeId}，目标平台：${platformList}。先 getCanvas 读 publishQueue 该条目和视频节点/分镜内容理解视频讲什么，再按「待发布规则」为每个平台分别写标题/正文/话题标签/活动标签，用 updatePublishItem 回填 copies 并置 status=copy-ready。`
            : `全自动发布待发布条目。条目 id：${item.id}，画布 id：${canvasId}，标题：《${item.title}》，视频节点：${item.nodeId}，视频 url：${node?.mediaUrl || item.videoUrl}，封面 url：${item.coverUrl || "无（用视频截帧）"}，本次发布平台：${platformList}${item.scheduledAt ? `，排期时间：${item.scheduledAt}（在平台里设定时发布）` : ""}。${published.size ? `已发布平台 ${[...published].map(platformName).join("、")} 必须跳过防重复。` : ""}各平台文案：\n${copyLines || "（条目里还没有文案，先按待发布规则补写并回填，再发布）"}\n挂车：${item.attachCart && item.productUrl ? `发布时挂商品「${item.productName || "商品"}」链接 ${item.productUrl}，逐平台回填 results[].cartStatus（attached/failed/needs-login）+ productUrl，条目级 cartStatus 同步回填` : "本条不挂车"}。AI标识：按「${item.aiLabelText || "内容由AI生成"}」在平台勾选/填写 AI 生成标识，逐平台回填 results[].aiDisclosure（labeled/not-needed/failed），条目级 aiDisclosure 同步回填。按「待发布规则」逐平台打开创作者中心检查登录态：已登录就上传发布并回填真实结果链接，未登录/要验证码就置 needs-login 停下让我扫码，绝不代输密码验证码，绝不编造发布成功、挂车成功或 AI 已标识。`;
        if (kind === "publish") {
          updatePublishItemLocal(item.id, {
            status: "publishing",
            videoUrl: node?.mediaUrl || item.videoUrl,
            cartStatus:
              item.attachCart && item.productUrl ? "pending" : item.cartStatus,
            aiDisclosure:
              item.aiDisclosure === "labeled" ? "labeled" : "pending",
          });
        }
        const res = await api.sendAgentMessage({
          canvasId,
          sessionId: null,
          content,
          skillName: kind === "copy" ? "发布文案生成" : "全自动发布",
          skillTemplate: "",
          settings: { mode: "fullauto" },
          attachments: [],
          references: node
            ? [
                {
                  nodeId: node.id,
                  title: node.title,
                  type: node.type,
                  url: node.mediaUrl,
                  content: node.content.slice(0, 500),
                  thumbUrl: node.thumbUrl,
                  posterUrl: node.posterUrl,
                  status: node.status,
                },
              ]
            : [],
        });
        setPublishOpen(false);
        openAgent({ sessionId: res.sessionId });
        showToast(
          kind === "copy"
            ? "Agent 正在按平台写发布文案，写好回填到待发布条目"
            : `Agent 正在逐平台发布（${targets.map(platformName).join("、")}），登录失效会停下让你扫码`,
        );
      } catch {
        showToast("任务没发出去，网络恢复后再点一次");
        if (kind === "publish") updatePublishItemLocal(item.id, { status: "pending" });
      } finally {
        setPublishBusyIds((list) => list.filter((id) => id !== item.id));
      }
    },
    [canvasId, flushSave, openAgent, showToast, updatePublishItemLocal],
  );

  useEffect(() => {
    onRegisterFlush(() => flushSaveRef.current());
    return () => onRegisterFlush(null);
  }, [onRegisterFlush]);

  // Browser/phone back or a canvas switch unmounts the workspace:
  // fire the pending save from the still-live refs so the last
  // edits land server-side even without the 返回主页 button.
  // v0.9.7: defer the full-document save to the next macrotask so
  // unmounting the canvas never blocks the Home Page paint.
  useEffect(
    () => () => {
      if (dirtyRef.current) {
        const run = flushSaveRef.current;
        window.setTimeout(() => void run(), 0);
      }
    },
    [],
  );

  // v0.9.7: tapping the top-left × returns Home instantly. The view
  // switch happens synchronously (next frame paints Home); the pending
  // save (which serializes the whole canvas document) is flushed in the
  // background afterwards.
  const handleBackHome = useCallback(() => {
    const run = flushSaveRef.current;
    void onBackHome();
    window.setTimeout(() => void run(), 0);
  }, [onBackHome]);

  useEffect(() => {
    if (!loaded || !dirtyRef.current) return;
    const timer = window.setTimeout(() => void doSave(), 1200);
    return () => window.clearTimeout(timer);
  }, [nodes, edges, groups, templates, history, title, publishQueue, loaded, doSave]);

  /* ---------- node operations ---------- */

  const patchNode = useCallback(
    (id: string, patch: Partial<CanvasNode>) => {
      // 模型/分辨率/时长记住默认： any param pick in the generator
      // panel or on a 生成配置 card becomes the new-node default.
      const node = stateRef.current.nodes.find((n) => n.id === id);
      if (node?.locked && patch.locked !== false) return;
      if (node) {
        const kind = node.type === "config" ? (patch.genKind ?? node.genKind) : node.type;
        if (patch.genModel) rememberGenModel(kind, patch.genModel);
        if (patch.resolution === "720p" || patch.resolution === "1080p") {
          if (kind === "video" || node.type === "compose")
            rememberGenPrefs({ videoResolution: patch.resolution });
        } else if (
          patch.resolution &&
          ["1K", "2K", "4K"].includes(patch.resolution) &&
          kind === "image"
        ) {
          rememberGenPrefs({ imageResolution: patch.resolution });
        }
        if (patch.duration && [5, 10, 15].includes(patch.duration)) {
          if (kind === "video" || node.type === "compose")
            rememberGenPrefs({ videoDuration: patch.duration });
          else if (kind === "audio")
            rememberGenPrefs({ audioDuration: patch.duration });
        }
      }
      markDirty();
      setNodes((list) => list.map((n) => (n.id === id ? { ...n, ...patch } : n)));
    },
    [markDirty],
  );

  const addNodes = useCallback(
    (newNodes: CanvasNode[], newEdges: CanvasEdge[], select = true) => {
      markDirty();
      setNodes((list) => [...list, ...newNodes]);
      if (newEdges.length) setEdges((list) => [...list, ...newEdges]);
      if (select && newNodes.length) {
        setSelectedIds(newNodes.map((n) => n.id));
        setSelectedEdgeId(null);
        setSelectedGroupId(null);
        setGeneratorCollapsed(false);
        allowGenerator();
        setDetailNodeId(null);
      }
    },
    [markDirty],
  );

  const viewCenterWorld = useCallback(() => {
    const s = stateRef.current;
    return {
      x: (RAIL_W + (s.size.w - RAIL_W) / 2 - s.viewport.x) / s.viewport.k,
      y: (s.size.h / 2 - s.viewport.y) / s.viewport.k,
    };
  }, []);

  const addNode = useCallback(
    (type: NodeType, at?: { x: number; y: number }, patch?: Partial<CanvasNode>) => {
      const s = stateRef.current;
      const cascade = (s.nodes.length % 5) * 28;
      const center = viewCenterWorld();
      const node = blankNode(
        type,
        at ? at.x : center.x - 160 + cascade,
        at ? at.y : center.y - 130 + cascade,
        patch,
      );
      if (type === "compose" && !patch?.title) {
        const count = s.nodes.filter((n) => n.type === "compose").length;
        node.title = `视频合成 ${count + 1}`;
      }
      addNodes([node], []);
      setCreateMenu(null);
      setContextMenu(null);
      setDownstreamMenu(null);
      setRailPanel(null);
      showToast(
        type === "compose"
          ? "已添加视频合成节点，把视频 / 音频连到它左侧，点「合成」拼成片"
          : type === "config"
            ? "已添加生成配置节点，把上游文本/参考连到它左侧，点「开始生成」生成到下游"
            : type === "sequence"
              ? "已添加序列节点，把视频镜头连到它左侧排序，点「入时间线」拼成片"
              : `已添加${TYPE_META[type].label}节点，底部写提示词点「立即生成」`,
      );
      return node;
    },
    [addNodes, showToast, viewCenterWorld],
  );

  // v0.14.11: 参考库 → canvas. 「加入画布」 creates a real image reference node
  // on the current canvas (HD image URL + real thumbnail + Chinese prompt);
  // 「填入当前节点」 wires a new reference-image node upstream of the selected
  // node (so it counts as 参考图) and appends the Chinese prompt into it.
  const addPoseAtlasToCanvas = useCallback(
    (pick: PoseAtlasPick) => {
      const s = stateRef.current;
      const center = viewCenterWorld();
      const cascade = (s.nodes.length % 5) * 28;
      const node = blankNode("image", center.x - 160 + cascade, center.y - 130 + cascade, {
        title: pick.title,
        content: pick.prompt,
        mediaUrl: pick.imageUrl,
        thumbUrl: pick.thumbnailUrl,
        status: "done",
        aspect: pick.aspect,
        asset: true,
        genKind: "image",
      });
      addNodes([node], []);
      showToast(`已加入画布：${pick.title}（HD 参考图 + 中文提示词）`);
    },
    [addNodes, showToast, viewCenterWorld],
  );

  const fillSelectedNodeFromPoseAtlas = useCallback(
    (pick: PoseAtlasPick) => {
      const s = stateRef.current;
      const target =
        s.selectedIds.length === 1 ? s.nodes.find((n) => n.id === s.selectedIds[0]) : undefined;
      if (!target) {
        showToast("先在画布上选中一个节点，再点「填入当前节点」");
        return;
      }
      if (target.locked) {
        showToast("这个节点已锁定，解锁后才能填入");
        return;
      }
      // Already wired the same reference image → don't duplicate the node/edge.
      const existingRef = s.nodes.find(
        (n) =>
          n.type === "image" &&
          n.mediaUrl === pick.imageUrl &&
          s.edges.some((e) => e.from === n.id && e.to === target.id),
      );
      let refNode: CanvasNode | null = null;
      let edge: CanvasEdge | null = null;
      if (!existingRef) {
        refNode = blankNode("image", target.x - nodeW(target) * 0.5 - 220, target.y, {
          title: pick.title,
          content: pick.prompt,
          mediaUrl: pick.imageUrl,
          thumbUrl: pick.thumbnailUrl,
          status: "done",
          aspect: pick.aspect,
          asset: true,
          genKind: "image",
        });
        edge = { id: uid(), from: refNode.id, to: target.id };
      }
      const current = target.content.trim();
      const nextContent = current
        ? current.includes(pick.prompt)
          ? current
          : `${current}\n${pick.prompt}`
        : pick.prompt;
      patchNode(target.id, { content: nextContent.slice(0, 20000) });
      if (refNode) addNodes([refNode], edge ? [edge] : [], false);
      setSelectedIds([target.id]);
      setSelectedEdgeId(null);
      setSelectedGroupId(null);
      setNodeActionsOpen(false);
      allowGenerator();
      setGeneratorCollapsed(false);
      showToast(
        existingRef
          ? `已把中文提示词填入「${target.title}」（同一张参考图已连好）`
          : `已填入「${target.title}」：新增 1 张参考图 + 中文提示词`,
      );
    },
    [addNodes, patchNode, showToast],
  );

  // v0.9.3: direct-mode Muse canvas builder — merge the ops the Noise listener
  // produced (new nodes/edges from a blueprint, media backfills onto waiting
  // nodes) into the live React canvas state. The local canvas document was
  // already updated by the direct agent before the op was queued; this keeps
  // the open canvas in sync immediately (and autosave persists it).
  const applyDirectCanvasOps = useCallback(
    (ops: DirectCanvasOp[]): boolean => {
      if (!loaded) return false;
      if (!ops.length) return true;
      const cur = stateRef.current;
      const nodeById = new Map(cur.nodes.map((n) => [n.id, n] as const));
      const nextNodes: CanvasNode[] = [...cur.nodes];
      const nextEdges: CanvasEdge[] = [...cur.edges];
      let created = 0;
      let updated = 0;
      let edgesAdded = 0;
      const createdIds: string[] = [];
      const createdByRun = new Map<string, string[]>();
      // v0.10.5: nodes ACTUALLY added to the live canvas in this apply, per
      // runId — the signal that a fresh build landed (0 = updates/backfill
      // only, never auto-closes the Agent panel).
      const freshCreatedByRun = new Map<string, number>();
      for (const op of ops) {
        const runNodes: string[] = [];
        let opCreated = 0;
        for (const rawNode of op.nodes ?? []) {
          const node = rawNode as unknown as CanvasNode;
          const id = typeof node.id === "string" ? node.id : "";
          if (!id) continue;
          if (nodeById.has(id)) {
            // Already on canvas (e.g. reloaded after the local doc was written):
            // still remember it for autopilot.
            runNodes.push(id);
            continue;
          }
          nodeById.set(id, node);
          nextNodes.push(node);
          createdIds.push(id);
          runNodes.push(id);
          created += 1;
          opCreated += 1;
        }
        if (opCreated > 0 && op.runId) {
          freshCreatedByRun.set(
            op.runId,
            (freshCreatedByRun.get(op.runId) ?? 0) + opCreated,
          );
        }
        if (runNodes.length && op.runId) {
          const list = createdByRun.get(op.runId) ?? [];
          list.push(...runNodes);
          createdByRun.set(op.runId, list);
        }
        for (const up of op.updates ?? []) {
          const idx = nextNodes.findIndex((n) => n.id === up.id);
          if (idx < 0) continue;
          const merged = {
            ...nextNodes[idx],
            ...(up.patch as Partial<CanvasNode>),
          } as CanvasNode;
          nextNodes[idx] = merged;
          nodeById.set(up.id, merged);
          updated += 1;
        }
        for (const e of op.edges ?? []) {
          if (!e.from || !e.to || e.from === e.to) continue;
          if (!nodeById.has(e.from) || !nodeById.has(e.to)) continue;
          if (nextEdges.some((x) => x.id === e.id || (x.from === e.from && x.to === e.to))) continue;
          nextEdges.push({ id: e.id, from: e.from, to: e.to, kind: "" });
          edgesAdded += 1;
        }
      }
      // v0.10.2: direct-mode end-to-end autopilot — remember the nodes this
      // blueprint op carries (created now or already on canvas) so the
      // scheduler auto-runs them downstream in dependency order.
      if (createdByRun.size > 0) {
        try {
          if (getMuseConnectionMode() === "direct") {
            for (const [runId, ids] of createdByRun) {
              registerAutopilotRun(canvasId, runId, ids);
            }
            setAutopilotState(getAutopilotState(canvasId));
            setAutopilotTick((t) => t + 1);
          }
        } catch {
          /* ignore connection-mode probe */
        }
      }
      if (!created && !updated && !edgesAdded) return true;
      markDirty();
      setNodes(nextNodes);
      if (edgesAdded) setEdges(nextEdges);
      if (created > 0) {
        showToast(
          `Muse 已在画布建了 ${created} 个节点${edgesAdded ? `、${edgesAdded} 条连线` : ""}`,
        );
        const frameTimer = window.setTimeout(() => frameAdaptive(nextNodes), 80);
        void frameTimer;
      } else if (updated > 0) {
        showToast(`Muse 已回填 ${updated} 个节点的生成内容`);
      }
      // v0.10.5: a fresh build run actually created nodes → fire onCanvasBuilt
      // (guarded per runId inside so re-renders / polling / reopened history
      // never collapse the panel again). App waits ~600ms, then closes the
      // Agent panel and leaves autopilot running on the visible canvas.
      if (freshCreatedByRun.size > 0) {
        for (const [runId, createdNodeCount] of freshCreatedByRun) {
          canvasAutoCloseRef.current?.onCanvasBuilt({ runId, createdNodeCount });
        }
      }
      return true;
    },
    [loaded, canvasId, markDirty, showToast, frameAdaptive],
  );

  // v0.10.2: merge pending direct canvas ops at app level too, so a blueprint
  // that arrives while the Agent panel is closed still lands on the canvas
  // (and the autopilot scheduler can kick off downstream generation).
  useEffect(() => {
    if (!loaded) return;
    let mode = "local";
    try {
      mode = getMuseConnectionMode();
    } catch {
      /* ignore */
    }
    if (mode !== "direct") return;
    const sweep = () => {
      const pending = listPendingDirectCanvasOps(canvasId);
      if (!pending.length) return;
      if (applyDirectCanvasOps(pending)) {
        ackDirectCanvasOps(canvasId, pending.map((o) => o.id));
      }
    };
    const onOps = () => {
      window.setTimeout(sweep, 60);
    };
    const initial = window.setTimeout(sweep, 1200);
    window.addEventListener("muse-canvas-direct-ops", onOps);
    return () => {
      window.clearTimeout(initial);
      window.removeEventListener("muse-canvas-direct-ops", onOps);
    };
  }, [loaded, canvasId, applyDirectCanvasOps]);

  const deleteNodes = useCallback(
    (ids: string[]) => {
      if (!ids.length) return;
      const lockedIds = stateRef.current.nodes
        .filter((n) => ids.includes(n.id) && n.locked)
        .map((n) => n.id);
      if (lockedIds.length) {
        ids = ids.filter((id) => !lockedIds.includes(id));
        showToast(
          ids.length
            ? `${lockedIds.length} 个已锁定资产没删（解锁后才能删），其余照常删除`
            : "已锁定资产不能删除，先解锁再删",
        );
        if (!ids.length) return;
      }
      // 编组锁定防误触： members of a locked group cannot be
      // deleted until the group is unlocked from its header.
      const groupLockedNodes = stateRef.current.nodes.filter(
        (n) => ids.includes(n.id) && lockedGroupOf(n),
      );
      if (groupLockedNodes.length) {
        const groupTitles = [
          ...new Set(
            groupLockedNodes
              .map((n) => lockedGroupOf(n)?.title)
              .filter((t): t is string => Boolean(t)),
          ),
        ].join("、");
        ids = ids.filter((id) => !groupLockedNodes.some((n) => n.id === id));
        showToast(
          ids.length
            ? `${groupLockedNodes.length} 个节点在已锁定组「${groupTitles}」里没删（点组标题锁图标解锁后才能删），其余照常删除`
            : `这个节点在已锁定组「${groupTitles}」里，点组标题的锁图标解锁后才能删`,
        );
        if (!ids.length) return;
      }
      // 删除节点直接删、直接自动保存，不弹任何 window.confirm（旧版 Android
      // WebView 可能拦截/忽略系统确认框）。v0.14.9: capture an undo snapshot
      // and show a non-blocking glass 撤销 pill instead of a blocking dialog.
      const idSet = new Set(ids);
      const removedNodes = stateRef.current.nodes.filter((n) => idSet.has(n.id));
      const removedEdges = stateRef.current.edges.filter(
        (e) => idSet.has(e.from) || idSet.has(e.to),
      );
      markDirty();
      setNodes((list) => list.filter((n) => !idSet.has(n.id)));
      setEdges((list) => list.filter((e) => !idSet.has(e.from) && !idSet.has(e.to)));
      setSelectedIds((cur) => cur.filter((id) => !idSet.has(id)));
      // Close every sheet/overlay pointing at a deleted node.
      setDetailNodeId((cur) => (cur && idSet.has(cur) ? null : cur));
      setVideoModalId((cur) => (cur && idSet.has(cur) ? null : cur));
      setImageModalId((cur) => (cur && idSet.has(cur) ? null : cur));
      setNeighborMenu((cur) => (cur && idSet.has(cur.nodeId) ? null : cur));
      setContextMenu((cur) => (cur && cur.kind === "node" && cur.nodeId && idSet.has(cur.nodeId) ? null : cur));
      if (removedNodes.length) {
        setDeleteUndo({ nodes: removedNodes, edges: removedEdges, count: removedNodes.length });
        if (deleteUndoTimerRef.current) window.clearTimeout(deleteUndoTimerRef.current);
        deleteUndoTimerRef.current = window.setTimeout(() => setDeleteUndo(null), 6000);
      }
      showToast(ids.length > 1 ? `已删除 ${ids.length} 个节点` : "节点已删除");
      // v0.14.9: flush the project save right away (next macrotask after the
      // React state commit) so a reload cannot resurrect the deleted node.
      window.setTimeout(() => {
        if (dirtyRef.current) void doSave();
      }, 0);
    },
    [doSave, lockedGroupOf, markDirty, showToast],
  );

  const undoDeleteNodes = useCallback(() => {
    const snap = deleteUndo;
    if (!snap) return;
    if (deleteUndoTimerRef.current) window.clearTimeout(deleteUndoTimerRef.current);
    markDirty();
    setNodes((list) => {
      const have = new Set(list.map((n) => n.id));
      return [...list, ...snap.nodes.filter((n) => !have.has(n.id))];
    });
    setEdges((list) => {
      const have = new Set(list.map((e) => e.id));
      return [...list, ...snap.edges.filter((e) => !have.has(e.id))];
    });
    setDeleteUndo(null);
    showToast(snap.count > 1 ? `已恢复 ${snap.count} 个节点` : "已恢复节点");
    window.setTimeout(() => {
      if (dirtyRef.current) void doSave();
    }, 0);
  }, [deleteUndo, doSave, markDirty, showToast]);

  const duplicateNodes = useCallback(
    (ids: string[]) => {
      const s = stateRef.current;
      const sources = s.nodes.filter((n) => ids.includes(n.id));
      if (!sources.length) return;
      const idMap = new Map<string, string>();
      const copies = sources.map((source) => {
        const id = uid();
        idMap.set(source.id, id);
        return {
          ...source,
          id,
          title: source.title.endsWith("副本") ? source.title : `${source.title} 副本`,
          x: source.x + 44,
          y: source.y + 44,
          groupId: null,
          status: source.status === "generating" || source.status === "pending" ? "draft" : source.status,
          generationError: "",
          generationJobId: null,
          generationStartedAt: null,
          locked: false,
          shots: source.shots.map((shot) => ({ ...shot, id: uid() })),
        };
      });
      const copyEdges = s.edges
        .filter((e) => idMap.has(e.from) && idMap.has(e.to))
        .map((e) => ({ id: uid(), from: idMap.get(e.from) ?? e.from, to: idMap.get(e.to) ?? e.to }));
      addNodes(copies, copyEdges);
      showToast("已复制节点");
    },
    [addNodes, showToast],
  );

  // 资产库「加入画布」: drop a copy of the asset at the viewport
  // center (same media, reference-video mark kept) so it can be
  // wired into a 生成配置 / video node right away.
  const insertAssetToCanvas = useCallback(
    (source: CanvasNode) => {
      const center = viewCenterWorld();
      const cascade = (stateRef.current.nodes.length % 5) * 28;
      const copy: CanvasNode = {
        ...source,
        id: uid(),
        title: source.title.endsWith("副本") ? source.title : `${source.title} 副本`,
        x: center.x - nodeW(source) / 2 + cascade,
        y: center.y - nodeHeight(source) / 2 + cascade,
        groupId: null,
        status: source.mediaUrl ? "done" : "draft",
        generationError: "",
        generationJobId: null,
        generationStartedAt: null,
        shots: source.shots.map((shot) => ({ ...shot, id: uid() })),
      };
      addNodes([copy], []);
      if (stateRef.current.size.w <= 768) setRailPanel(null);
      showToast(
        copy.referenceVideo
          ? `已把参考视频「${source.title}」加入画布，连到生成配置/视频节点即可参考生成`
          : `已把「${source.title}」加入画布`,
      );
    },
    [addNodes, showToast, viewCenterWorld],
  );

  /* ---------- 一键整理画布 (workstation layout, instant local) ---------- */
  // Every node goes to its 工位： existing groups keep their zone
  // (剧本 → 资产区 → 第N集/分镜 → 配音 → 时间线/封面 in pipeline
  // order), ungrouped nodes fall into semantic lanes by role/type.
  // Inside a zone, nodes form aligned columns by upstream→downstream
  // topological depth with uniform gaps and no overlap; tall columns
  // wrap into side-by-side stacks. After layout the lanes become
  // real groups （自动编组） and every group on the board is locked
  // （编组锁定防误触： members can't be dragged/deleted/ungrouped
  // until unlocked from the group header; clicking a node still
  // opens its detail). Content, edges, status and media are
  // untouched; locked assets stay exactly where they are and are
  // not pulled into a new group. The pre-organize snapshot
  // (positions + membership + lock states) is kept for one-tap
  // undo. The Agent 整理画布 skill remains for semantic re-zoning
  // by conversation.
  const layoutAnimRef = useRef<number | undefined>(undefined);
  const autoLayout = useCallback(() => {
    const { nodes: list, edges: links, groups: groupList } = stateRef.current;
    if (!list.length) {
      showToast("画布是空的，先建几个节点再整理");
      return;
    }
    window.cancelAnimationFrame(layoutAnimRef.current ?? 0);

    // Topological depth (upstream → downstream), cycle-safe.
    const depth = new Map<string, number>(list.map((n) => [n.id, 0]));
    for (let i = 0; i < list.length; i++) {
      let changed = false;
      for (const e of links) {
        const next = (depth.get(e.from) ?? 0) + 1;
        if (next > (depth.get(e.to) ?? 0) && next <= list.length) {
          depth.set(e.to, next);
          changed = true;
        }
      }
      if (!changed) break;
    }

    const roleRank = (node: CanvasNode): number => {
      switch (node.studioRole) {
        case "outline":
        case "doctor":
          return 0;
        case "character":
        case "scene":
        case "prop":
          return 1;
        case "episode-script":
          return 2;
        case "storyboard-frame":
          return 3;
        case "shot-video":
          return 4;
        case "dubbing":
          return 5;
        case "timeline":
          return 6;
        default:
          break;
      }
      if (node.asset) return 1;
      switch (node.type) {
        case "script":
        case "text":
          return 0;
        case "image":
          return 1;
        case "config":
          return 2;
        case "video":
          return 4;
        case "audio":
          return 5;
        case "compose":
          return 6;
        default:
          return 3;
      }
    };
    const zoneRank = (title: string, members: CanvasNode[]): number => {
      if (/剧本|大纲|梗概/.test(title)) return 0;
      if (/资产|角色|场景|道具/.test(title)) return 1;
      const ep = title.match(/第\s*(\d+)\s*集/);
      if (ep) return 20 + Number(ep[1]);
      if (/分镜|镜头/.test(title)) return 30;
      if (/配音|音频|音乐/.test(title)) return 40;
      if (/时间线|成片|合成|封面/.test(title)) return 50;
      const ranks = members.map(roleRank);
      return 10 + (ranks.length ? Math.min(...ranks) : 3);
    };

    type Zone = {
      key: string;
      rank: number;
      members: CanvasNode[];
      // Existing group this zone belongs to, or the lane name that
      // becomes a new auto-group after layout.
      groupId?: string;
      laneName?: string;
    };
    const zones: Zone[] = [];
    for (const group of groupList) {
      const members = list.filter((n) => n.groupId === group.id);
      // Locked assets stay put: they keep their group but take no
      // slot in the layout (no gap where they would have gone).
      const movable = members.filter((n) => !n.locked);
      if (movable.length) {
        zones.push({
          key: group.id,
          rank: zoneRank(group.title, members),
          members: movable,
          groupId: group.id,
        });
      }
    }
    const groupedIds = new Set(
      list.filter((n) => n.groupId && groupList.some((g) => g.id === n.groupId)).map((n) => n.id),
    );
    const laneNames = ["剧本区", "资产/图片区", "分镜表/配置区", "分镜图区", "视频区", "配音区", "合成区"];
    const lanes = new Map<number, CanvasNode[]>();
    for (const node of list) {
      if (groupedIds.has(node.id)) continue;
      // A locked asset is never moved or pulled into a new group
      // by organize; it stays exactly where the user pinned it.
      if (node.locked) continue;
      const rank = roleRank(node);
      const lane = lanes.get(rank) ?? [];
      lane.push(node);
      lanes.set(rank, lane);
    }
    for (const [rank, members] of lanes) {
      zones.push({
        key: `lane-${rank}-${laneNames[rank] ?? ""}`,
        rank: rank === 0 ? 0 : rank === 1 ? 1 : 10 + rank,
        members,
        laneName: laneNames[rank] ?? "整理区",
      });
    }
    zones.sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key));

    // 自动编组： each lane becomes a real, locked group. Titles are
    // de-duplicated against existing groups （剧本区 → 剧本区 2) so a
    // second organize never merges two different zones by name;
    // after the first organize every node is grouped, so re-running
    // creates no new groups at all.
    const usedTitles = new Set(groupList.map((g) => g.title));
    const newGroups: CanvasGroup[] = [];
    const autoGroupIdByNode = new Map<string, string>();
    for (const zone of zones) {
      if (!zone.laneName || !zone.members.length) continue;
      let title = zone.laneName;
      for (let i = 2; usedTitles.has(title); i++) title = `${zone.laneName} ${i}`;
      usedTitles.add(title);
      const group: CanvasGroup = { id: uid(), title, locked: true };
      newGroups.push(group);
      for (const member of zone.members) autoGroupIdByNode.set(member.id, group.id);
    }
    // 编组锁定防误触： every group that has members ends the
    // organize locked, new and existing alike. Empty placeholder
    // groups (no frame on the board) keep their state.
    const groupsWithMembers = new Set(
      list.map((n) => n.groupId).filter((id): id is string => Boolean(id)),
    );
    const finalGroups: CanvasGroup[] = [
      ...groupList.map((g) => (groupsWithMembers.has(g.id) ? { ...g, locked: true } : g)),
      ...newGroups,
    ];

    // Lay out one zone at a local origin; returns placed positions
    // plus the zone's width/height for shelf packing.
    const GAP_X = 120;
    const GAP_Y = 64;
    const MAX_STACK_H = 1180;
    const layoutZone = (members: CanvasNode[]) => {
      const columns = new Map<number, CanvasNode[]>();
      for (const node of members) {
        const d = depth.get(node.id) ?? 0;
        const col = columns.get(d) ?? [];
        col.push(node);
        columns.set(d, col);
      }
      const placed = new Map<string, { x: number; y: number }>();
      let zoneW = 0;
      let zoneH = 0;
      let colX = 0;
      for (const d of [...columns.keys()].sort((a, b) => a - b)) {
        const col = (columns.get(d) ?? []).sort(
          (a, b) =>
            a.episode - b.episode ||
            roleRank(a) - roleRank(b) ||
            a.title.localeCompare(b.title, "zh-CN", { numeric: true }) ||
            a.y - b.y,
        );
        // Wrap a tall column into parallel stacks so an asset wall
        // becomes a tidy grid instead of one endless tower.
        let stackX = colX;
        let y = 0;
        let stackW = 0;
        for (const node of col) {
          const h = nodeHeight(node);
          if (y > 0 && y + h > MAX_STACK_H) {
            stackX += stackW + GAP_X;
            y = 0;
            stackW = 0;
          }
          placed.set(node.id, { x: stackX, y });
          y += h + GAP_Y;
          stackW = Math.max(stackW, nodeW(node));
          zoneH = Math.max(zoneH, y - GAP_Y);
        }
        colX = stackX + stackW + GAP_X;
        zoneW = Math.max(zoneW, colX - GAP_X);
      }
      return { placed, w: zoneW, h: zoneH };
    };

    // Shelf-pack zones left → right in pipeline order, wrapping to
    // a new row when the row gets too wide to read.
    const ROW_MAX_W = 4200;
    const ZONE_GAP_X = 220;
    const ZONE_GAP_Y = 260;
    const target = new Map<string, { x: number; y: number }>();
    let rowX = 40;
    let rowY = 40;
    let rowH = 0;
    for (const zone of zones) {
      const { placed, w, h } = layoutZone(zone.members);
      if (rowX > 40 && rowX + w > ROW_MAX_W) {
        rowX = 40;
        rowY += rowH + ZONE_GAP_Y;
        rowH = 0;
      }
      for (const [id, pos] of placed) {
        target.set(id, { x: rowX + pos.x, y: rowY + pos.y });
      }
      rowX += w + ZONE_GAP_X;
      rowH = Math.max(rowH, h);
    }

    // Locked assets stay exactly where they are (they were never
    // given a layout slot above).
    const before = new Map(list.map((n) => [n.id, { x: n.x, y: n.y }]));
    setLayoutUndo({
      positions: before,
      groupIds: new Map(list.map((n) => [n.id, n.groupId])),
      groups: groupList,
      createdGroupIds: newGroups.map((g) => g.id),
    });
    // Clear selection so the whole tidy board (and its lines) shows
    // at full strength instead of selection-focus dimming.
    setSelectedIds([]);
    setSelectedEdgeId(null);
    setSelectedGroupId(null);
    markDirty();
    setGroups(finalGroups);
    const finalNodes = list.map((n) => ({
      ...n,
      ...(target.get(n.id) ?? { x: n.x, y: n.y }),
      groupId: autoGroupIdByNode.get(n.id) ?? n.groupId,
    }));

    // Smooth glide into place (skipped for reduced motion / huge
    // boards), then fit the whole board once.
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || list.length > 220) {
      setNodes(finalNodes);
      fitAll(finalNodes);
    } else {
      // Membership first, so the new group frames glide together
      // with their members instead of popping in at the end.
      setNodes(
        list.map((n) => {
          const groupId = autoGroupIdByNode.get(n.id);
          return groupId ? { ...n, groupId } : n;
        }),
      );
      const start = performance.now();
      const DURATION = 480;
      let finished = false;
      // rAF can stall in a backgrounded/throttled tab; never leave
      // the board un-moved while claiming it was organized.
      const fallback = window.setTimeout(() => {
        if (finished) return;
        finished = true;
        setNodes(finalNodes);
        fitAll(finalNodes);
      }, DURATION + 220);
      const step = (nowMs: number) => {
        if (finished) return;
        const t = clamp((nowMs - start) / DURATION, 0, 1);
        const ease = 1 - Math.pow(1 - t, 3);
        setNodes(
          stateRef.current.nodes.map((n) => {
            const from = before.get(n.id);
            const to = target.get(n.id);
            if (!from || !to) return n;
            return {
              ...n,
              x: from.x + (to.x - from.x) * ease,
              y: from.y + (to.y - from.y) * ease,
            };
          }),
        );
        if (t < 1) {
          layoutAnimRef.current = window.requestAnimationFrame(step);
        } else {
          finished = true;
          window.clearTimeout(fallback);
          setNodes(finalNodes);
          fitAll(finalNodes);
        }
      };
      layoutAnimRef.current = window.requestAnimationFrame(step);
    }
    const lockedGroupCount = finalGroups.filter((g) => g.locked).length;
    showToast(
      newGroups.length
        ? `已一键整理并自动编组：新建 ${newGroups.length} 组（${newGroups.map((g) => g.title).join("、")}），共 ${lockedGroupCount} 组已锁定防误触；点节点看详情，点组标题锁图标解锁`
        : `已一键整理 ${list.length} 个节点到各自工位，${lockedGroupCount} 组已锁定防误触；点节点看详情，点组标题锁图标解锁`,
    );
  }, [fitAll, markDirty, showToast]);

  const undoLayout = useCallback(() => {
    const before = layoutUndo;
    if (!before) return;
    window.cancelAnimationFrame(layoutAnimRef.current ?? 0);
    markDirty();
    // Restore positions, group membership and lock states; nodes
    // or groups created after the organize are left alone.
    setNodes(
      stateRef.current.nodes.map((n) => {
        const pos = before.positions.get(n.id);
        if (!pos) return n;
        return {
          ...n,
          x: pos.x,
          y: pos.y,
          groupId: before.groupIds.has(n.id) ? (before.groupIds.get(n.id) ?? null) : n.groupId,
        };
      }),
    );
    const restoredIds = new Set(before.groups.map((g) => g.id));
    const createdIds = new Set(before.createdGroupIds);
    setGroups([
      ...before.groups,
      ...stateRef.current.groups.filter(
        (g) => !restoredIds.has(g.id) && !createdIds.has(g.id),
      ),
    ]);
    setLayoutUndo(null);
    showToast("已撤销整理，节点回到原位、编组与锁定恢复原样");
  }, [layoutUndo, markDirty, showToast]);

  /* ---------- groups & workflow templates ---------- */

  const groupSelected = useCallback((idsArg?: string[]) => {
    const s = stateRef.current;
    const ids = idsArg && idsArg.length ? idsArg : s.selectedIds;
    if (ids.length < 2) {
      showToast("先框选（Shift+拖拽）或 Shift 点选至少 2 个节点再打组");
      return;
    }
    // 编组锁定防误触： a member of a locked group cannot be pulled
    // into a new group until its group is unlocked.
    const movableIds = ids.filter((id) => {
      const node = s.nodes.find((n) => n.id === id);
      return node && !lockedGroupOf(node);
    });
    if (movableIds.length < 2) {
      showToast("选中的节点在已锁定组里，先点组标题的锁图标解锁，再重新打组");
      return;
    }
    // 编组即锁定防误触 (same as 一键整理自动编组）.
    const group: CanvasGroup = { id: uid(), title: `组 ${s.groups.length + 1}`, locked: true };
    markDirty();
    setGroups((list) => [...list, group]);
    setNodes((list) => list.map((n) => (movableIds.includes(n.id) ? { ...n, groupId: group.id } : n)));
    setSelectedGroupId(group.id);
    showToast(
      movableIds.length < ids.length
        ? `已打组并锁定防误触（${ids.length - movableIds.length} 个已锁定组内节点没动）：点节点看详情，点组标题锁图标解锁后可拖动/解组`
        : "已打组并锁定防误触：点节点看详情，点组标题锁图标解锁后可拖动整组/解组",
    );
  }, [lockedGroupOf, markDirty, showToast]);

  const ungroup = useCallback(
    (groupId: string) => {
      const group = stateRef.current.groups.find((g) => g.id === groupId);
      if (group?.locked) {
        setContextMenu(null);
        showToast(`「${group.title}」已锁定防误触，点组标题的锁图标解锁后才能解组`);
        return;
      }
      markDirty();
      setGroups((list) => list.filter((g) => g.id !== groupId));
      setNodes((list) => list.map((n) => (n.groupId === groupId ? { ...n, groupId: null } : n)));
      setSelectedGroupId(null);
      setContextMenu(null);
      showToast("已解组");
    },
    [markDirty, showToast],
  );

  const saveAsWorkflow = useCallback(
    (nodeIds: string[], name: string) => {
      const s = stateRef.current;
      const members = s.nodes.filter((n) => nodeIds.includes(n.id));
      if (!members.length) return;
      const minX = Math.min(...members.map((n) => n.x));
      const minY = Math.min(...members.map((n) => n.y));
      const template: Template = {
        id: uid(),
        title: name,
        nodes: members.map((n) => ({
          ...n,
          x: n.x - minX,
          y: n.y - minY,
          groupId: null,
          mediaUrl: n.mediaUrl.startsWith("blob:") ? "" : n.mediaUrl,
          posterUrl: n.mediaUrl.startsWith("blob:") || n.posterUrl.startsWith("blob:") ? "" : n.posterUrl,
          thumbUrl: n.mediaUrl.startsWith("blob:") || n.thumbUrl.startsWith("blob:") ? "" : n.thumbUrl,
          status: n.status === "generating" || n.status === "pending" ? "draft" : n.status,
          generationError: "",
          generationJobId: null,
          generationStartedAt: null,
        })),
        edges: s.edges
          .filter((e) => nodeIds.includes(e.from) && nodeIds.includes(e.to))
          .map((e) => ({ ...e, kind: e.kind ?? "" })),
      };
      markDirty();
      setTemplates((list) => [template, ...list].slice(0, 50));
      setContextMenu(null);
      showToast(`已存为工作流「${name}」，在左侧工作流栏点击即可再次插入`);
    },
    [markDirty, showToast],
  );

  const insertTemplate = useCallback(
    (template: Template) => {
      const center = viewCenterWorld();
      const idMap = new Map<string, string>();
      const newNodes = template.nodes.map((n) => {
        const id = uid();
        idMap.set(n.id, id);
        return {
          ...n,
          id,
          x: center.x - 200 + n.x,
          y: center.y - 160 + n.y,
          groupId: null,
          status: n.status === "generating" || n.status === "pending" ? "draft" : n.status,
          generationError: "",
          generationJobId: null,
          generationStartedAt: null,
          shots: n.shots.map((shot) => ({ ...shot, id: uid() })),
        };
      });
      const newEdges = template.edges
        .filter((e) => idMap.has(e.from) && idMap.has(e.to))
        .map((e) => ({ id: uid(), from: idMap.get(e.from) ?? e.from, to: idMap.get(e.to) ?? e.to }));
      addNodes(newNodes, newEdges);
      setRailPanel(null);
      showToast(`已插入工作流「${template.title}」`);
    },
    [addNodes, showToast, viewCenterWorld],
  );

  /* ---------- generation request ---------- */

  const upstreamOf = useCallback((nodeId: string): CanvasNode[] => {
    const s = stateRef.current;
    const byId = new Map(s.nodes.map((n) => [n.id, n]));
    const parents = new Map<string, string[]>();
    for (const e of s.edges) {
      const arr = parents.get(e.to) ?? [];
      arr.push(e.from);
      parents.set(e.to, arr);
    }
    const order: string[] = [];
    const seen = new Set<string>([nodeId]);
    const queue = [...(parents.get(nodeId) ?? [])];
    while (queue.length) {
      const id = queue.shift();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      order.push(id);
      queue.push(...(parents.get(id) ?? []));
    }
    return order.reverse().map((id) => byId.get(id)).filter((n): n is CanvasNode => Boolean(n));
  }, []);

  // Assemble the full generation request for a node: its prompt,
  // @ references, upstream context and params. Used by the in-canvas
  // 立即生成 button (enqueue). There is no copy-prompt path anywhere in this private canvas.
  const buildGenerationRequest = useCallback(
    (node: CanvasNode, extraRefs: CanvasNode[] = []) => {
      const s = stateRef.current;
      const meta = TYPE_META[node.type];
      // v0.14.13: never paste giant data:/idb-media: URLs into the prompt text
      // (they used to eat the 30000-char prompt budget and bury the actual
      // instructions). Only real http(s) media URLs belong in the text.
      const textMediaUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : "");
      // Direct mode resolves blob: local previews itself when attaching
      // reference images; server/space mode still cannot read blob: URLs.
      const keepBlobRefUrl = getMuseConnectionMode() === "direct";
      const refMediaUrl = (u: string) =>
        u.startsWith("blob:") ? (keepBlobRefUrl ? u : "") : u;
      const upstream = upstreamOf(node.id);
      const refs = s.nodes.filter(
        (n) => n.id !== node.id && node.content.includes(`@${n.title}`),
      );
      const resolution =
        node.type === "video" || node.type === "compose"
          ? node.resolution === "1080p"
            ? "1080p"
            : "720p"
          : node.resolution;
      const model = resolveGenModel(node.type, node.genModel, meta.model);
      const params = {
        model,
        aspect: node.aspect,
        resolution,
        duration: node.duration,
        count: node.count,
      };
      const paramLine: string[] = [`模型：${model}`];
      if (node.type === "image" || node.type === "video" || node.type === "compose")
        paramLine.push(`画幅：${node.aspect}`, `数量：${node.count}`);
      if (node.type === "image") paramLine.push(`分辨率：${resolution}`);
      if (node.type === "video") paramLine.push(`分辨率：${resolution}`, `时长：${clampVideoDuration(node.duration)}s`);
      if (node.type === "audio") paramLine.push(`时长：约 ${node.duration}s`);

      const lines = [
        `类型：${meta.label}节点「${node.title}」`,
        paramLine.join(" · "),
        ``,
        node.type === "script" ? `一句话故事 / 梗概：` : `提示词：`,
        node.content.trim() || "（还没写提示词，请先帮我想一版）",
      ];
      if (node.type === "script") {
        lines.push(``, `请拆成分镜表（镜号 / 时长 / 景别 / 画面提示词 / 台词）。`);
        if (node.shots.some((shot) => shot.visual.trim())) {
          lines.push(``, `现有分镜表（在此基础上完善）：`);
          for (const shot of node.shots) {
            lines.push(`- 镜${shot.no} ${shot.duration} ${shot.shot}：${shot.visual}${shot.dialogue ? `｜台词：${shot.dialogue}` : ""}`);
          }
        }
      }
      if (refs.length) {
        lines.push(``, `@引用的节点：`);
        for (const ref of refs) {
          const mu = textMediaUrl(ref.mediaUrl);
          lines.push(`- @${ref.title}（${TYPE_META[ref.type].label}）${ref.content.trim() ? `：${ref.content.trim().slice(0, 400)}` : ""}${mu ? `（媒体：${mu}）` : ""}`);
        }
      }
      if (upstream.length) {
        lines.push(``, `上游节点（上下文）：`);
        for (const up of upstream) {
          const text = up.content.trim().slice(0, 500);
          const mu = textMediaUrl(up.mediaUrl);
          lines.push(`- ${TYPE_META[up.type].label}「${up.title}」${text ? `：${text}` : ""}${mu ? `（媒体：${mu}）` : ""}`);
          if (up.type === "script" && up.shots.length) {
            for (const shot of up.shots) lines.push(`  · 镜${shot.no} ${shot.shot}：${shot.visual}`);
          }
        }
      }
      if (textMediaUrl(node.mediaUrl)) {
        lines.push(``, `当前节点已有媒体（在此基础上改）：${textMediaUrl(node.mediaUrl)}`);
      }

      // Timeline 一键合成： upstream shot clips in episode/shot order
      // (titles carry 镜01、镜02…), dubbing last. The merge task
      // concatenates referenceMedia in exactly this order.
      const isTimeline = node.studioRole === "timeline" || node.type === "compose";
      if (isTimeline) {
        // 选段方案 order wins first (the user's explicit clip plan
        // in this node's content), then 序列 order, then title.
        const plan = parseEditPlan(node.content);
        const planOrder = new Map(plan.map((edit, i) => [edit.nodeId, i]));
        const planById = new Map(plan.map((edit) => [edit.nodeId, edit]));
        const seqUpstream = upstream.find((n) => n.type === "sequence");
        const seqOrder = new Map((seqUpstream?.sequenceIds ?? []).map((id, i) => [id, i]));
        const clips = upstream
          .filter((n) => n.type === "video" || n.type === "compose")
          .sort((a, b) =>
            planOrder.has(a.id) || planOrder.has(b.id)
              ? (planOrder.get(a.id) ?? 999) - (planOrder.get(b.id) ?? 999)
              : seqOrder.has(a.id) || seqOrder.has(b.id)
                ? (seqOrder.get(a.id) ?? 999) - (seqOrder.get(b.id) ?? 999)
                : a.title.localeCompare(b.title, "zh-CN", { numeric: true }),
          );
        const dubs = upstream.filter((n) => n.type === "audio");
        lines.push(``, `一键合成：按下面顺序拼接已生成的镜头片段${dubs.length ? "，并混入配音轨" : ""}，拼成整集视频。`);
        if (plan.length) {
          lines.push(
            `选段方案（顺序/裁剪/转场严格照此执行，转场指该片段到下一片段之间）：`,
          );
        }
        clips.forEach((clip, i) => {
          const edit = planById.get(clip.id);
          const editText = edit
            ? ` 裁剪 ${edit.trimStart.toFixed(1)}-${edit.trimEnd === null ? "结尾" : `${edit.trimEnd.toFixed(1)}`}s 转场：${edit.transition}${edit.audioOffsetMs ? ` 音画偏移：${formatAudioOffsetMs(edit.audioOffsetMs)}` : ""}`
            : "";
          lines.push(
            `${i + 1}. 片段「${clip.title}」(id:${clip.id})${editText}${clip.mediaUrl && /^https?:\/\//i.test(clip.mediaUrl) ? `（媒体：${clip.mediaUrl}）` : "（见参考媒体）"}`,
          );
        });
        for (const dub of dubs) {
          lines.push(
            `配音：${dub.title}${dub.mediaUrl && /^https?:\/\//i.test(dub.mediaUrl) ? `（媒体：${dub.mediaUrl}）` : "（见参考媒体）"}`,
          );
        }
        // v0.11.0: paired dialogue + duration + audio pacing anchor (音画同步).
        const firstPlanOffset = plan.find((e) => e.audioOffsetMs !== 0)?.audioOffsetMs ?? 0;
        const avPacing = buildAvPacing({
          nodeType: "compose",
          nodeTitle: node.title,
          videoDurationSec: node.duration,
          audioTracks: dubs.map((dub, i) => ({
            title: dub.title,
            durationSec: dub.duration,
            offsetMs: i === 0 ? firstPlanOffset : 0,
            text: dub.content.trim().slice(0, 160),
          })),
        });
        if (avPacing) lines.push(``, avPacing.promptBlock);
        const referenceMedia = [...clips, ...dubs].slice(0, 20).map((n) => ({
          nodeId: n.id,
          title: n.title,
          type: n.type,
          url: refMediaUrl(n.mediaUrl),
          content: n.content.trim().slice(0, 2000),
          role: referenceRoleOf(n),
          semantics: n.refSemantics,
          swapKind: "" as const,
        }));
        return {
          prompt: lines.join("\n").slice(0, 30000),
          params: avPacing ? { ...params, avPacing } : params,
          referenceMedia,
        };
      }

      // v0.14.13: explicit extraRefs keep their caller order (e.g. 合成台
      // slots: 我的照片 → 服装 → 姿势 → 版式参考) so 参考图1…N in the
      // prompt always matches the attached image order; role rank only orders
      // the remaining (@-mentioned / upstream) references.
      const extraOrder = new Map(extraRefs.map((n, i) => [n.id, i]));
      const referenceNodes = [...extraRefs, ...refs, ...upstream]
        .filter((n, i, arr) => arr.findIndex((m) => m.id === n.id) === i)
        .sort((a, b) => {
          const ai = extraOrder.get(a.id);
          const bi = extraOrder.get(b.id);
          if (ai !== undefined && bi !== undefined) return ai - bi;
          if (ai !== undefined) return -1;
          if (bi !== undefined) return 1;
          return referenceRoleRank(referenceRoleOf(a)) - referenceRoleRank(referenceRoleOf(b));
        });
      const swapKindByParent = new Map(
        s.edges
          .filter((e) => e.to === node.id && e.kind)
          .map((e) => [e.from, e.kind as "person-swap" | "product-swap"]),
      );
      const referenceMedia = referenceNodes.slice(0, 20).map((n) => ({
        nodeId: n.id,
        title: n.title,
        type: n.type,
        url: refMediaUrl(n.mediaUrl),
        content: n.content.trim().slice(0, 2000),
        role: referenceRoleOf(n),
        semantics: n.refSemantics,
        swapKind: swapKindByParent.get(n.id) ?? ("" as const),
      }));
      // 参考语义 / 换人换品手动连线 lock lines (server enforces the
      // same from stored nodes + edge kinds as a backstop).
      const narrowed = referenceNodes.filter(
        (n) => refSemanticsSummary(n.refSemantics) !== "全部参考",
      );
      if (narrowed.length) {
        lines.push(
          ``,
          `参考语义锁定：${narrowed.map((n) => `「${n.title}」${refSemanticsSummary(n.refSemantics)}`).join("；")}。只取打开的方面，权重越高越严格对齐；关掉的方面不要照抄这张参考。`,
        );
      }
      for (const n of referenceNodes) {
        const kind = swapKindByParent.get(n.id);
        if (kind === "person-swap")
          lines.push(
            ``,
            `换人物锁定：「${n.title}」是手动连线换进来的人物，只换人物（脸/发型/服装/体型按它），场景、构图、动作、商品保持不变。`,
          );
        if (kind === "product-swap")
          lines.push(
            ``,
            `换品锁定：「${n.title}」是手动连线换进来的商品，只换商品（款式/配色/材质/Logo 按它），人物、场景、构图、动作保持不变。`,
          );
      }
      // 三视图 → 分镜图 → 镜头视频 lock lines, so the generating
      // agent knows exactly which references to feed and what to
      // keep identical (the server appends the same lock as a
      // backstop for Agent-enqueued jobs).
      const refTitles = referenceMedia
        .filter((r) => r.role)
        .map((r) => r.title)
        .join("、");
      if (node.studioRole === "storyboard-frame") {
        lines.push(
          ``,
          `分镜图锁定：根据参考媒体里的角色三视图（+场景图/道具图）生成本镜分镜图，严格保持同一人物脸型、五官、发型发色、服装、体型一致，只换本镜动作、表情、机位和场景；单帧电影画面，不是三视图排版。`,
        );
        if (refTitles) lines.push(`参考来源：${refTitles}`);
      } else if (
        node.studioRole === "shot-video" ||
        referenceMedia.some((r) => r.role === "storyboard-frame")
      ) {
        lines.push(
          ``,
          `分镜锁定：以参考媒体里的分镜图为首帧/构图基准，人物长相、发型、服装、体型严格对齐角色三视图参考，只按提示词让画面动起来。`,
        );
        if (refTitles) lines.push(`参考来源：${refTitles}`);
      }
      if (node.genStage === "sample") {
        lines.push(
          ``,
          `样片验证：就在本节点出低清样片，先验证方向（构图/人物一致性/动作节奏），不用追求最终画质；生成参数已按样片档（图片 1K / 视频 720p 短时长），结果直接回填本节点，不另建节点。`,
        );
      } else if (node.genStage === "final") {
        lines.push(
          ``,
          `正片生成：样片已确认，就在本节点原地升级高清正片。严格以参考媒体里的样片（本节点当前媒体）为基准保持构图、人物、服装、动作一致，只提升画质与细节，不要改方向，结果直接回填本节点，不另建节点。`,
        );
      }
      const refVideoTitles = referenceMedia
        .filter((r) => r.role === "reference-video")
        .map((r) => r.title)
        .join("、");
      if (refVideoTitles) {
        lines.push(
          ``,
          `参考视频锁定：参考媒体里的「${refVideoTitles}」是用户设定的参考视频（role=reference-video，带真实媒体链接）。生成时必须下载它并抽关键帧真实传入，参考其动作、运镜、节奏与风格生成新视频；主体与场景按提示词，不要逐帧复制原视频。`,
        );
      }
      const benchmarkTitles = referenceMedia
        .filter((r) => r.role === "benchmark-video")
        .map((r) => r.title)
        .join("、");
      if (benchmarkTitles) {
        lines.push(
          ``,
          `对标反推锁定：参考媒体里的「${benchmarkTitles}」是对标视频（role=benchmark-video，带真实媒体链接）。必须下载它、ffprobe 读时长、ffmpeg 抽帧逐帧看画面、有音轨转写台词，再按提示词拆剧情结构/剪辑逻辑/提示词模板；下载不了就如实失败，不要凭标题编造。只拆方法，不照抄原台词与人物。`,
        );
      }
      const styleRefTitles = referenceMedia
        .filter((r) => r.role === "style-reference")
        .map((r) => r.title)
        .join("、");
      if (styleRefTitles) {
        lines.push(
          ``,
          `风格复刻锁定：参考媒体里的「${styleRefTitles}」是风格参考图（role=style-reference，带真实媒体链接）。生成时必须下载它并作为参考图真实传入，复刻其画风/媒介、配色、光线、构图与质感；主体、场景和内容按提示词换新，不要照抄参考图的原主体。`,
        );
      }
      const voiceSampleTitles = referenceMedia
        .filter((r) => r.role === "voice-sample")
        .map((r) => r.title)
        .join("、");
      if (voiceSampleTitles) {
        lines.push(
          ``,
          `声音复刻锁定：参考媒体里的「${voiceSampleTitles}」是声音样本（role=voice-sample，带真实媒体链接）。生成配音前必须下载样本并确认其音色、语速和语气，生成时尽量贴近样本念台词；没听过样本不要凭空配音冒充复刻。`,
        );
      }
      // 电商工坊多参锁定： every product reference travels with a
      // role; all of them must be fed into generation, each for
      // what its role locks. A 商品定版图 without media yet is the
      // pure-text mode — the written appearance spec in the prompt
      // is then the lock.
      const productRefs = referenceMedia.filter((r) =>
        r.role.startsWith("product-"),
      );
      if (productRefs.length) {
        const describe = (role: string, duty: string) => {
          const titles = productRefs
            .filter((r) => r.role === role)
            .map((r) => `「${r.title}」${r.url ? "" : "（还没生成，按提示词里的外观设定文字生成同一商品）"}`)
            .join("、");
          return titles ? `${titles}${duty}` : "";
        };
        lines.push(
          ``,
          `电商多参锁定：参考媒体里有 ${productRefs.length} 张商品参考图，生成时必须全部下载并作为参考图真实传入（多参模式，一张都不能漏）：${[
            describe("product-main", "锁定商品整体款式/配色/材质/Logo"),
            describe("product-detail", "锁定材质、做工与接口等细节"),
            describe("product-scene", "只参考使用场景与氛围，商品外观仍以主图为准"),
          ]
            .filter(Boolean)
            .join("；")}。同一商品只换背景/场景/版式，不要改款、不要多加配件、不要出现其他品牌。`,
        );
      }
      // v0.11.0: video nodes — paired shot dialogue + duration + audio pacing.
      let avPacing: AvPacing | null = null;
      if (node.type === "video") {
        const scriptUpstream = upstream.find((u) => u.type === "script" && u.shots.length);
        const paired = extractPairedShotDialogue(
          node.title,
          node.content,
          scriptUpstream?.shots ?? [],
        );
        const audioParents = upstream.filter((u) => u.type === "audio");
        const clipOffset =
          parseEditPlan(node.content).find((e) => e.audioOffsetMs !== 0)?.audioOffsetMs ?? 0;
        avPacing = buildAvPacing({
          nodeType: "video",
          nodeTitle: node.title,
          videoDurationSec: node.duration,
          dialogue: paired.dialogue,
          audioTracks: audioParents.map((a, i) => ({
            title: a.title,
            durationSec: a.duration,
            offsetMs: i === 0 ? clipOffset : 0,
            text: a.content.trim().slice(0, 160),
          })),
        });
        if (avPacing) lines.push(``, avPacing.promptBlock);
      }
      return {
        prompt: lines.join("\n").slice(0, 30000),
        params: avPacing ? { ...params, avPacing } : params,
        referenceMedia,
      };
    },
    [upstreamOf],
  );

  // 生成配置 hub 开始生成： assemble upstream inputs + supplement +
  // @expansion, then enqueue real generation into the downstream
  // target node of the chosen kind — creating and wiring that node
  // on the spot when none is connected yet. The hub mirrors the
  // job state (generating / queue / failed / cancelled).
  const handleConfigGenerate = useCallback(
    async (configNode: CanvasNode): Promise<boolean> => {
      const s = stateRef.current;
      const config = s.nodes.find((n) => n.id === configNode.id) ?? configNode;
      if (config.locked) {
        showToast(`「${config.title}」已锁定，先解锁再开始生成`);
        return false;
      }
      if (config.status === "generating") {
        showToast(`「${config.title}」正在生成中，好了会自动填回下游节点`);
        return false;
      }
      const byId = new Map(s.nodes.map((n) => [n.id, n]));
      const parents = s.edges
        .filter((e) => e.to === config.id)
        .map((e) => byId.get(e.from))
        .filter((n): n is CanvasNode => Boolean(n));
      const downstream = s.edges
        .filter((e) => e.from === config.id)
        .map((e) => byId.get(e.to))
        .filter((n): n is CanvasNode => Boolean(n));
      const { prompt: assembled, referenceNodes } = assembleConfigPrompt(config, parents, s.nodes);
      const refImageCount = referenceNodes.filter((n) => n.type === "image").length;
      if (refImageCount > REF_IMAGE_LIMIT) {
        showToast(
          `参考图 ${refImageCount}/${REF_IMAGE_LIMIT} 超过上限，删掉多余的参考图连线/@引用再开始生成`,
        );
        return false;
      }
      if (!assembled) {
        showToast("先把上游文本/参考节点连进来，或写一句补充提示词，再开始生成");
        return false;
      }
      const kind = config.genKind;
      const kindMeta = GEN_KIND_META[kind];
      const existing = downstream.filter((n) => n.type === kind);
      let target =
        existing.find((n) => n.status !== "generating" && !n.locked) ??
        existing.find((n) => !n.locked) ??
        null;
      if (!target && existing.length) {
        showToast("下游目标节点已锁定，先解锁再开始生成");
        return false;
      }
      if (target && target.status === "generating") {
        showToast(`下游「${target.title}」正在生成中，好了再生成下一版`);
        return false;
      }
      const resolution =
        kind === "image"
          ? ["1K", "2K", "4K"].includes(config.resolution)
            ? config.resolution
            : "2K"
          : kind === "video"
            ? config.resolution === "1080p"
              ? "1080p"
              : "720p"
            : config.resolution;
      const model = resolveGenModel(kind, config.genModel, kindMeta.model);
      // v0.14.14: API-only official model → honest refusal in direct mode.
      {
        const modelCheck = assertDirectModelRunnable(model);
        if (!modelCheck.ok && getMuseConnectionMode() === "direct") {
          const msg = modelCheck.message;
          showToast(msg);
          patchNode(config.id, { status: "failed", generationError: msg, generationStartedAt: null });
          return false;
        }
      }
      const params = {
        model,
        aspect: config.aspect,
        resolution,
        duration: config.duration,
        count: config.count,
      };
      const startedAt = new Date().toISOString();
      const targetPatch: Partial<CanvasNode> = {
        content: assembled.slice(0, 20000),
        aspect: config.aspect,
        duration: config.duration,
        count: config.count,
        resolution,
        status: "generating",
        generationError: "",
        generationJobId: null,
        generationStartedAt: startedAt,
      };
      if (!target) {
        target = blankNode(kind, config.x + nodeW(config) + 130, config.y, {
          title: `${config.title}·${TYPE_META[kind].label}结果`,
          ...targetPatch,
        });
        addNodes([target], [{ id: uid(), from: config.id, to: target.id }], false);
      } else {
        patchNode(target.id, targetPatch);
      }
      patchNode(config.id, {
        status: "generating",
        generationError: "",
        generationJobId: null,
        generationStartedAt: startedAt,
      });
      markDirty();
      setHistory((list) =>
        [{ id: uid(), at: startedAt, title: config.title, type: kind, prompt: assembled.slice(0, 2000) }, ...list].slice(0, 100),
      );
      const prompt = [
        `类型：${TYPE_META[kind].label}（由生成配置节点「${config.title}」组装上游输入生成）`,
        `模型：${model} · 画幅：${config.aspect} · 分辨率：${resolution} · 时长：${config.duration}s · 数量：${config.count}`,
        "",
        assembled,
      ]
        .join("\n")
        .slice(0, 30000);
      try {
        const res = await api.enqueueGeneration({
          canvasId,
          nodeId: target.id,
          nodeType: kind,
          title: target.title,
          content: assembled.slice(0, 20000),
          prompt,
          params,
          referenceMedia: referenceNodes.slice(0, 20).map((n) => ({
            nodeId: n.id,
            title: n.title,
            type: n.type,
            url:
              n.mediaUrl.startsWith("blob:")
                ? getMuseConnectionMode() === "direct"
                  ? n.mediaUrl
                  : ""
                : n.mediaUrl,
            content: n.content.trim().slice(0, 2000),
            role: referenceRoleOf(n),
            semantics: n.refSemantics,
            swapKind: "" as const,
          })),
        });
        sessionJobIdsRef.current.add(res.jobId);
        patchNode(target.id, { generationJobId: res.jobId });
        patchNode(config.id, { generationJobId: res.jobId });
        showToast(
          res.queueAhead > 0
            ? `「${config.title}」已排队，前面还有 ${res.queueAhead} 个生成任务，好了自动填回「${target.title}」`
            : res.spawned
              ? `「${config.title}」开始生成，好了自动填回「${target.title}」`
              : `「${config.title}」已排队，等待后台领取生成`,
        );
        return true;
      } catch (e) {
        const message = e instanceof Error ? e.message : "生成任务没发出去";
        patchNode(target.id, {
          status: "failed",
          generationError: `生成任务没发出去：${message}`,
          generationStartedAt: null,
        });
        patchNode(config.id, {
          status: "failed",
          generationError: `生成任务没发出去：${message}`,
          generationStartedAt: null,
        });
        setMuseHint(true);
        showToast(
          e instanceof ActionError && e.code === "LOCAL_OFFLINE"
            ? "离线本地模式：登录 Muse.ai 即可直接生成（点上方「登录 Muse.ai」），或在主页「··· → 后端」填后端地址"
            : e instanceof ActionError && e.code === "REF_ATTACH_FAILED"
              ? message
              : "生成任务没发出去，生成配置节点上可以重试",
        );
        return false;
      }
    },
    [addNodes, markDirty, patchNode, showToast],
  );

  // 停止生成： real cancel — the server marks the job cancelled and
  // terminal, so a late backfill is ignored. Every node mirroring
  // the job (target + 生成配置 hub) returns to draft.
  // v0.10.3: always clears the local `generating` state + frees the
  // autopilot slot even when the job no longer exists in memory / the
  // direct job store (orphan from a killed/backgrounded app).
  const handleCancelGenerate = useCallback(
    async (node: CanvasNode) => {
      const current = stateRef.current.nodes.find((n) => n.id === node.id) ?? node;
      const jobId = current.generationJobId;
      const clearMatchingNodes = (match: (n: CanvasNode) => boolean): boolean => {
        const matchedIds: string[] = [];
        for (const n of stateRef.current.nodes) {
          if (n.status === "generating" && match(n)) matchedIds.push(n.id);
        }
        if (!matchedIds.length) return false;
        markDirty();
        // v0.10.2: user clicked 停止生成 — autopilot must never restart it.
        for (const id of matchedIds) markAutopilotBlocked(canvasId, id);
        setAutopilotState(getAutopilotState(canvasId));
        const idSet = new Set(matchedIds);
        setNodes((list) =>
          list.map((n) =>
            idSet.has(n.id) && n.status === "generating"
              ? {
                  ...n,
                  status: "draft" as const,
                  generationError: "",
                  generationJobId: null,
                  generationStartedAt: null,
                }
              : n,
          ),
        );
        return true;
      };

      if (!jobId) {
        // No job id: the node may be an interrupted/orphan registration that
        // is still marked `generating`. Clear it locally instead of refusing.
        if (clearMatchingNodes((n) => n.id === current.id)) {
          showToast(`已停止「${current.title}」的生成`);
        } else {
          showToast("生成任务还在登记，稍等一下再停止");
        }
        return;
      }
      try {
        const res = await api.cancelGeneration({ jobId });
        if (res.cancelled) {
          markDirty();
          // v0.10.2: user clicked 停止生成 — autopilot must never restart it.
          setAutopilotState(markAutopilotBlocked(canvasId, current.id));
          setNodes((list) =>
            list.map((n) =>
              n.generationJobId === jobId
                ? {
                    ...n,
                    status: "draft" as const,
                    generationError: "",
                    generationJobId: null,
                    generationStartedAt: null,
                  }
                : n,
            ),
          );
          showToast(`已停止「${current.title}」的生成，后台结果不会填回`);
        } else if (res.status === "done") {
          showToast("已经生成好了，来不及停止");
        } else if (
          res.status == null ||
          res.status === "failed" ||
          res.status === "cancelled" ||
          res.status === "awaiting-backfill"
        ) {
          // Job not found (status null — orphan from a previous session) or
          // already terminal: clear any node still stuck `generating` for
          // this job so the slot frees and the user can retry immediately.
          if (clearMatchingNodes((n) => n.generationJobId === jobId)) {
            showToast(`已停止「${current.title}」的生成`);
          } else {
            showToast(
              res.status === "cancelled" ? "这个生成已经停了" : "这个生成已经结束了",
            );
          }
        } else {
          showToast("这个生成已经结束了");
        }
      } catch (e) {
        // Backend unreachable: still clear a node with no live job (orphan),
        // otherwise report the real error.
        const live = genJobsRef.current.some(
          (j) => j.id === jobId && (j.status === "running" || j.status === "queued"),
        );
        if (!live && clearMatchingNodes((n) => n.generationJobId === jobId)) {
          showToast(`已停止「${current.title}」的生成`);
        } else {
          showToast(e instanceof Error ? `停止失败：${e.message}` : "停止失败，再试一次");
        }
      }
    },
    [canvasId, markDirty, showToast],
  );

  // 换人物/换品手动连线： arm from the character/product node, then
  // tap the target node on the canvas to wire the swap edge.
  const startSwapConnect = useCallback(
    (node: CanvasNode, kind: "person-swap" | "product-swap") => {
      setSwapConnect({ fromId: node.id, kind });
      setDetailNodeId(null);
      showToast(
        kind === "person-swap"
          ? `换人物连线中：点选要换人物的分镜图/视频节点（「${node.title}」只换人物）`
          : `换品连线中：点选要换商品的画面/视频节点（「${node.title}」只换商品）`,
      );
    },
    [showToast],
  );

  // 待回传重试： apply the staged result without regenerating.
  const retryBackfill = useCallback(
    async (node: CanvasNode) => {
      const job =
        genJobsRef.current.find(
          (j) => j.nodeId === node.id && j.status === "awaiting-backfill",
        ) ??
        (node.generationJobId
          ? genJobsRef.current.find((j) => j.id === node.generationJobId)
          : undefined);
      if (!job) {
        showToast("没找到待回传的生成结果，等任务状态刷新后再试");
        return;
      }
      try {
        const res = await api.retryGenerationBackfill({ jobId: job.id });
        if (res.status === "done") {
          showToast(`「${node.title}」回传好了，已填回节点（没重新生成）`);
          const status = await api.generationStatus({ canvasId });
          mergeJobsRef.current?.(status.jobs);
        } else if (res.status === "awaiting-backfill") {
          showToast("结果还暂存着没落到节点：确认节点还在画布上，再点一次重试回传");
        } else {
          showToast(`回传状态：${res.status}`);
        }
      } catch (e) {
        showToast(e instanceof Error ? `重试回传失败：${e.message}` : "重试回传失败，再试一次");
      }
    },
    [canvasId, showToast],
  );

  // A/B 恢复旧版： swap current take with an archived version (the
  // current take goes into history, so nothing is lost either way).
  const restoreVersion = useCallback(
    (node: CanvasNode, versionId: string) => {
      const current = stateRef.current.nodes.find((n) => n.id === node.id) ?? node;
      const old = current.versions.find((v) => v.id === versionId);
      if (!old) return;
      const archiveCurrent = {
        id: `ver-restore-${Date.now().toString(36)}`,
        label: current.version || "恢复前版本",
        mediaUrl: current.mediaUrl.startsWith("blob:") ? "" : current.mediaUrl,
        posterUrl: current.posterUrl,
        thumbUrl: current.thumbUrl,
        content: current.content,
        version: current.version,
        createdAt: new Date().toISOString(),
        jobId: current.generationJobId ?? "",
      };
      markDirty();
      patchNode(current.id, {
        mediaUrl: old.mediaUrl || current.mediaUrl,
        posterUrl: old.posterUrl,
        thumbUrl: old.thumbUrl,
        content: old.content || current.content,
        version: old.version || current.version,
        status: "done",
        generationError: "",
        versions: [
          archiveCurrent,
          ...current.versions.filter((v) => v.id !== versionId),
        ].slice(0, 20),
      });
      showToast(`已恢复旧版「${old.label || "旧版"}」，恢复前的版本也保留在历史里`);
    },
    [markDirty, patchNode, showToast],
  );

  // 生成 = enqueue a job; the server spawns the generating agent and
  // the result lands back on this node. No clipboard, no modal.
  const handleGenerate = useCallback(
    async (
      node: CanvasNode,
      extraRefs: CanvasNode[] = [],
      // In-place stage upgrades （先出样片 / 确认出正片） patch the
      // node and generate in the same click: stateRef still holds
      // the pre-patch node, so the patch rides along as an override
      // and wins over the stored fields for this request.
      override?: Partial<CanvasNode>,
      // v0.10.2: autopilot calls pass { auto: true } so the 生成前确认 gate
      // does not pop up — the whole point is hands-free downstream generation.
      // v0.14.7: closeSheet closes the generator drawer / node detail sheet
      // the moment generation actually starts (manual clicks from those
      // sheets only); validation failures return before it ever closes.
      opts?: { auto?: boolean; closeSheet?: boolean },
    ): Promise<boolean> => {
      const stored = stateRef.current.nodes.find((n) => n.id === node.id) ?? node;
      const current = override ? { ...stored, ...override } : stored;
      if (current.locked) {
        showToast(`「${current.title}」已锁定，不会重新生成；先解锁再生成`);
        return false;
      }
      // 序列节点不直接生成：它把排好序的镜头送入时间线。
      if (current.type === "sequence") {
        sequenceToTimelineRef.current?.(current);
        return false;
      }
      // v0.14.7: empty prompt validation for manual generation of media
      // nodes (image / video / audio). Keeps the drawer open so the user
      // can write the prompt; compose prompt is optional by design.
      if (
        !opts?.auto &&
        (current.type === "image" || current.type === "video" || current.type === "audio") &&
        current.studioRole !== "timeline" &&
        !current.content.trim()
      ) {
        showToast(`「${current.title}」还没写提示词：先在生成器里写一句画面/镜头描述，再点「立即生成」`);
        return false;
      }
      // 权限：生成前确认 — one dialog per generate action. 全自动/自动模式
      // (direct autopilot) bypasses the manual gate.
      if (permissionRef.current === "confirm-generate" && gateBypassRef.current <= 0 && !opts?.auto) {
        askConfirm(
          "生成前确认",
          `将生成「${current.title}」（${TYPE_META[current.type].label}）。${estimateQuotaLabel(current.type, current.count, current.type === "compose" || current.studioRole === "timeline")}。样片先低清验证、正片再高清，能省额度。确认开始生成？`,
          "确认生成",
          () => {
            gateBypassRef.current += 1;
            void handleGenerate(current, extraRefs, override, opts);
          },
        );
        return false;
      }
      if (gateBypassRef.current > 0) gateBypassRef.current -= 1;
      if (current.type === "config") return handleConfigGenerate(current);
      if (current.status === "generating") {
        showToast(`「${current.title}」正在生成中，好了会自动出现`);
        return false;
      }
      // v0.14.14: API-only official endpoints never silently run a wrong model
      // in direct VM chat — refuse with the explicit honest hint.
      {
        const modelCheck = assertDirectModelRunnable(
          resolveGenModel(current.type, current.genModel, TYPE_META[current.type].model),
        );
        if (!modelCheck.ok && getMuseConnectionMode() === "direct") {
          const msg = modelCheck.message;
          showToast(msg);
          patchNode(current.id, {
            status: "failed",
            generationError: msg,
            generationStartedAt: null,
          });
          return false;
        }
      }
      // 三视图 → 分镜图 → 镜头视频 hard chain (client pre-check; the
      // server enforces the same on enqueue): never generate a shot
      // video without its storyboard frame, never generate a frame
      // without the character three-view it must be based on.
      {
        const s = stateRef.current;
        const byId = new Map(s.nodes.map((n) => [n.id, n]));
        const parents = s.edges
          .filter((e) => e.to === current.id)
          .map((e) => byId.get(e.from))
          .filter((n): n is CanvasNode => Boolean(n));
        const pool = [...extraRefs, ...parents, ...s.nodes.filter((n) => current.content.includes(`@${n.title}`))];
        if (current.type !== "compose" && current.studioRole !== "timeline") {
          // Count the same pool generation will feed: whole upstream
          // chain + @refs + extras (panel shows this as x/10).
          const refImageCount = [...extraRefs, ...upstreamOf(current.id), ...s.nodes.filter((n) => current.content.includes(`@${n.title}`))]
            .filter((n, i, arr) => arr.findIndex((m) => m.id === n.id) === i)
            .filter((n) => n.type === "image").length;
          if (refImageCount > REF_IMAGE_LIMIT) {
            showToast(
              `参考图 ${refImageCount}/${REF_IMAGE_LIMIT} 超过上限，删掉多余的参考图连线/@引用再生成`,
            );
            return false;
          }
        }
        if (current.studioRole === "shot-video") {
          const frame = pool.find((n) => referenceRoleOf(n) === "storyboard-frame");
          if (!frame) {
            showToast(`「${current.title}」缺分镜图：先在分镜表点「按三视图生成分镜图」补齐，再生成视频`);
            return false;
          }
          if (!frame.mediaUrl) {
            showToast(`「${frame.title}」还没生成好，等分镜图完成再生成「${current.title}」`);
            return false;
          }
        }
        if (current.studioRole === "storyboard-frame") {
          const threeViews = pool.filter(
            (n) => referenceRoleOf(n) === "character-three-view",
          );
          if (!threeViews.length && s.nodes.some((n) => referenceRoleOf(n) === "character-three-view" && n.mediaUrl)) {
            showToast(`「${current.title}」缺三视图参考：把出场角色三视图连到它左侧再生成`);
            return false;
          }
          if (threeViews.length && !threeViews.some((n) => n.mediaUrl)) {
            showToast(`三视图还没生成好，先生成三视图，再按三视图生成「${current.title}」`);
            return false;
          }
        }
      }
      const { prompt, params, referenceMedia } = buildGenerationRequest(current, extraRefs);
      const startedAt = new Date().toISOString();
      patchNode(current.id, {
        status: "generating",
        generationError: "",
        generationJobId: null,
        generationStartedAt: startedAt,
      });
      markDirty();
      setHistory((list) =>
        [{ id: uid(), at: startedAt, title: current.title, type: current.type, prompt: current.content.slice(0, 2000) }, ...list].slice(0, 100),
      );
      // v0.14.7: the moment the node enters 生成中…, close the generator
      // drawer / node detail sheet right away (before awaiting the API or
      // the generation itself). The async task keeps running untouched and
      // fills the node back; nothing re-opens a sheet while generating.
      if (opts?.closeSheet) {
        setDetailNodeId(null);
        setSelectedIds([]);
        setGeneratorCollapsed(false);
        showToast(`已开始生成「${current.title}」，好了会自动填回节点`);
        allowGenerator();
      }
      try {
        const res = await api.enqueueGeneration({
          canvasId,
          nodeId: current.id,
          nodeType: current.type,
          title: current.title,
          content: current.content,
          prompt,
          params,
          referenceMedia,
        });
        sessionJobIdsRef.current.add(res.jobId);
        patchNode(current.id, { generationJobId: res.jobId });
        showToast(
          res.queueAhead > 0
            ? `「${current.title}」已排队，前面还有 ${res.queueAhead} 个生成任务，好了会自动填回`
            : res.spawned
              ? `「${current.title}」开始生成，好了会自动填回节点`
              : `「${current.title}」已排队，等待后台领取生成`,
        );
        return true;
      } catch (e) {
        const message = e instanceof Error ? e.message : "生成任务没发出去";
        patchNode(current.id, {
          status: "failed",
          generationError: `生成任务没发出去：${message}`,
          generationStartedAt: null,
        });
        setMuseHint(true);
        showToast(
          e instanceof ActionError && e.code === "LOCAL_OFFLINE"
            ? "离线本地模式：登录 Muse.ai 即可直接生成（点上方「登录 Muse.ai」），或在主页「··· → 后端」填后端地址"
            : e instanceof ActionError && (e.code === "REF_ATTACH_FAILED" || e.code === "MODEL_API_ONLY")
              ? message
              : "生成任务没发出去，节点上可以重试",
        );
        return false;
      }
    },
    [askConfirm, buildGenerationRequest, handleConfigGenerate, markDirty, patchNode, showToast, upstreamOf],
  );

  // v0.10.2: direct-mode end-to-end autopilot scheduler. Once a blueprint's
  // nodes are registered, this effect watches node/edge state and triggers
  // the next dependency-complete nodes automatically in dependency order.
  // v0.11.4: up to 4 independent image/video nodes at once (was 2) and
  // video → video ordering edges no longer serialize shots (see
  // planAutopilotTick / isAutopilotBlockingParent). The persisted per-run+node
  // `triggered` guard prevents duplicate / loop triggers; `blocked` nodes
  // (user 停止生成 / failure) never auto-restart; the toggle in the status pill
  // pauses the whole scheduler.
  useEffect(() => {
    if (!loaded) return;
    if (autopilotBusyRef.current) return;
    let mode = "local";
    try {
      mode = getMuseConnectionMode();
    } catch {
      /* ignore */
    }
    if (mode !== "direct") return;
    // v0.10.3: sweep stale/orphan generating nodes on every autopilot tick
    // (throttled internally) before planning the next triggers.
    runStaleReaper(false);
    const state = getAutopilotState(canvasId);
    if (!state.enabled) return;
    if (!Object.keys(state.runs).length) return;
    const plan = planAutopilotTick({
      nodes: stateRef.current.nodes,
      edges: stateRef.current.edges,
      state,
      maxConcurrent: 4,
      maxPerTick: 4,
    });
    if (!plan.trigger.length) return;
    autopilotBusyRef.current = true;
    // Persist the guard BEFORE enqueueing so re-entrant renders can never
    // duplicate a run+node trigger.
    setAutopilotState(markAutopilotTriggered(canvasId, plan.trigger));
    void (async () => {
      for (const item of plan.trigger) {
        const node = stateRef.current.nodes.find((n) => n.id === item.nodeId);
        if (!node) continue;
        try {
          await handleGenerate(node, [], undefined, { auto: true });
        } catch {
          /* handleGenerate reports failures itself */
        }
      }
    })().finally(() => {
      autopilotBusyRef.current = false;
      setAutopilotTick((t) => t + 1);
    });
  }, [loaded, canvasId, nodes, edges, autopilotTick, handleGenerate, runStaleReaper]);

  const batchGenerate = useCallback(
    async (
      candidates: CanvasNode[],
      refsByNodeId?: Map<string, CanvasNode[]>,
    ) => {
      const s = stateRef.current;
      const byId = new Map(s.nodes.map((n) => [n.id, n]));
      // Dependency order: 资产三视图/场景/道具 → 分镜图 → 其他 →
      // 镜头视频 → 配音 → 时间线. Shot videos whose storyboard
      // frame is not generated yet are skipped (not failed) with a
      // summary — rerun 整组生成 once the frames land.
      const rank = (n: CanvasNode): number => {
        if (n.studioRole === "character" || n.studioRole === "scene" || n.studioRole === "prop") return 0;
        if (n.studioRole === "storyboard-frame") return 1;
        if (n.studioRole === "shot-video") return 3;
        if (n.studioRole === "dubbing") return 4;
        if (n.studioRole === "timeline") return 5;
        return 2;
      };
      const frameReady = (video: CanvasNode): boolean => {
        const pool = [
          ...(refsByNodeId?.get(video.id) ?? []),
          ...s.edges
            .filter((e) => e.to === video.id)
            .map((e) => byId.get(e.from))
            .filter((n): n is CanvasNode => Boolean(n)),
        ];
        const frame = pool.find((n) => referenceRoleOf(n) === "storyboard-frame");
        return Boolean(frame?.mediaUrl);
      };
      const lockedSkipped = candidates.filter((n) => n.locked).length;
      const sorted = candidates
        .filter((n) => !n.locked && n.status !== "generating" && n.type !== "sequence")
        .sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title, "zh-CN", { numeric: true }));
      const targets = sorted.filter(
        (n) => n.studioRole !== "shot-video" || frameReady(n),
      );
      const skippedVideos = sorted.length - targets.length;
      if (!targets.length) {
        showToast(
          lockedSkipped
            ? `选中的 ${lockedSkipped} 个节点已锁定，不会重做；解锁后才能生成`
            : skippedVideos
              ? "镜头视频缺已生成的分镜图：先按三视图生成分镜图，好了再整组生成视频"
              : "选中的节点都在生成中",
        );
        return;
      }
      if (lockedSkipped) {
        showToast(`${lockedSkipped} 个已锁定资产跳过不重做，其余 ${targets.length} 个照常生成`);
      }
      // 权限：生成前确认 — the whole batch confirms once.
      if (permissionRef.current === "confirm-generate" && gateBypassRef.current <= 0) {
        askConfirm(
          "生成前确认",
          `将批量生成 ${targets.length} 个节点${skippedVideos ? `（另有 ${skippedVideos} 个镜头视频等分镜图）` : ""}。${estimateQuotaBatch(targets)}。确认开始？`,
          "确认批量生成",
          () => {
            gateBypassRef.current += targets.length;
            void batchGenerate(candidates, refsByNodeId);
          },
        );
        return;
      }
      showToast(`开始批量生成 ${targets.length} 个节点…`);
      let ok = 0;
      for (const target of targets) {
        // Sequential enqueue keeps the queue ordered; generation
        // itself runs in the background per job.
        if (await handleGenerate(target, refsByNodeId?.get(target.id) ?? [])) ok += 1;
      }
      if (ok > 0) {
        showToast(
          skippedVideos
            ? `已开始生成 ${ok} 个节点；${skippedVideos} 个镜头视频等分镜图好了再整组生成`
            : `已开始生成 ${ok} 个节点，好了会自动填回`,
        );
      }
    },
    [askConfirm, handleGenerate, showToast],
  );

  // 重拍： bump the review version (R01 → R02…), back to 待确认，
  // and generate a fresh take in place.
  const handleReshoot = useCallback(
    (node: CanvasNode) => {
      const current = stateRef.current.nodes.find((n) => n.id === node.id) ?? node;
      if (current.status === "generating") {
        showToast(`「${current.title}」正在生成中，好了再重拍`);
        return;
      }
      const version = bumpVersion(current.version);
      patchNode(current.id, { version, review: "pending" });
      showToast(`「${current.title}」重拍 ${version}，生成好了回来确认`);
      void handleGenerate({ ...current, version, review: "pending" });
    },
    [handleGenerate, patchNode, showToast],
  );

  // 计划表自动建节点连线 （直播复刻）: each row becomes
  // 文本（提示词） → 生成配置（计数组装） → 结果节点， all rows in
  // one unlocked group so prompts stay editable; optional immediate
  // generation runs each config hub in turn.
  const buildPlanTable = useCallback(
    (rows: PlanRow[], autoGenerate: boolean) => {
      if (!rows.length) return;
      const s = stateRef.current;
      const originX = s.nodes.length
        ? Math.max(...s.nodes.map((n) => n.x + nodeW(n))) + 180
        : viewCenterWorld().x - 640;
      const originY = s.nodes.length
        ? Math.min(...s.nodes.map((n) => n.y))
        : viewCenterWorld().y - rows.length * 230;
      const group: CanvasGroup = {
        id: uid(),
        title: `计划表 · ${rows.length} 条`,
        locked: false,
      };
      const newNodes: CanvasNode[] = [];
      const newEdges: CanvasEdge[] = [];
      const configIds: string[] = [];
      rows.forEach((row, i) => {
        const y = originY + i * 470;
        const text = blankNode("text", originX, y, {
          title: `${row.title}·提示词`,
          content: row.prompt,
          groupId: group.id,
        });
        const config = blankNode("config", originX + 440, y, {
          title: `${row.title}·生成配置`,
          content: "",
          genKind: row.kind,
          count: row.count,
          aspect: row.kind === "video" ? "9:16" : "16:9",
          groupId: group.id,
        });
        const result = blankNode(row.kind, originX + 920, y, {
          title: `${row.title}·${planKindLabel(row.kind)}结果`,
          content: row.prompt,
          count: row.count,
          aspect: row.kind === "video" ? "9:16" : "16:9",
          groupId: group.id,
          version: "R01",
          review: "pending",
        });
        newNodes.push(text, config, result);
        newEdges.push(
          { id: uid(), from: text.id, to: config.id },
          { id: uid(), from: config.id, to: result.id },
        );
        configIds.push(config.id);
      });
      markDirty();
      setGroups((list) => [...list, group]);
      addNodes(newNodes, newEdges, false);
      setSelectedIds(newNodes.map((n) => n.id));
      fitAll([...s.nodes, ...newNodes]);
      showToast(
        `计划表已建 ${rows.length} 组（文本→配置→结果，共 ${newNodes.length} 节点 ${newEdges.length} 连线）${autoGenerate ? "，正在逐组生成" : "，点配置节点「开始生成」即可"}`,
      );
      if (autoGenerate) {
        window.setTimeout(() => {
          void (async () => {
            for (const id of configIds) {
              const cfg = stateRef.current.nodes.find((n) => n.id === id);
              if (cfg) await handleGenerate(cfg);
            }
          })();
        }, 700);
      }
    },
    [addNodes, fitAll, handleGenerate, markDirty, showToast, viewCenterWorld],
  );

  // Group-header ops （短剧按集分组 / 资产区）: generate everything in
  // the group that is not generated yet, or confirm the whole group.
  const groupGenerate = useCallback(
    (group: CanvasGroup) => {
      const members = stateRef.current.nodes.filter((n) => n.groupId === group.id);
      const targets = members.filter(
        (n) =>
          !n.locked &&
          (n.type === "image" || n.type === "video" || n.type === "audio") &&
          n.studioRole !== "timeline" &&
          n.review !== "discarded" &&
          n.status !== "done" &&
          n.status !== "generating",
      );
      if (!targets.length) {
        showToast(`「${group.title}」里没有待生成的节点（已生成的不会重复生成）`);
        return;
      }
      showToast(`「${group.title}」整组生成 ${targets.length} 个节点…`);
      void batchGenerate(targets);
    },
    [batchGenerate, showToast],
  );

  const groupConfirm = useCallback(
    (group: CanvasGroup) => {
      const pending = stateRef.current.nodes.filter(
        (n) => n.groupId === group.id && n.review === "pending",
      );
      if (!pending.length) {
        showToast(`「${group.title}」里没有待确认的节点`);
        return;
      }
      markDirty();
      const ids = new Set(pending.map((n) => n.id));
      setNodes((list) =>
        list.map((n) => (ids.has(n.id) ? { ...n, review: "confirmed" as const } : n)),
      );
      showToast(`「${group.title}」已整组确认 ${pending.length} 个节点`);
    },
    [markDirty, showToast],
  );

  // 待确认/已确认清单弹窗： confirm/discard one or many nodes.
  // Review state lives on the nodes, so autosave persists it —
  // same path as the node-card 确认/弃用 buttons and 整组确认.
  const setNodesReview = useCallback(
    (ids: string[], review: "pending" | "confirmed" | "discarded") => {
      if (!ids.length) return;
      markDirty();
      const idSet = new Set(ids);
      setNodes((list) =>
        list.map((n) => (idSet.has(n.id) ? { ...n, review } : n)),
      );
      showToast(
        review === "confirmed"
          ? `已确认 ${ids.length} 个节点`
          : review === "discarded"
            ? `已弃用 ${ids.length} 个节点`
            : `已恢复待确认 ${ids.length} 个节点`,
      );
    },
    [markDirty, showToast],
  );


  /* ---------- 序列节点 + 样片→正片 + 灵感套用 ---------- */

  // Ordered clips of a sequence: sequenceIds order first, then any
  // wired-in clip not yet listed (so connecting a shot is enough).
  const sequenceClipsOf = useCallback((seq: CanvasNode): CanvasNode[] => {
    const st = stateRef.current;
    const byId = new Map(st.nodes.map((n) => [n.id, n]));
    const listed = seq.sequenceIds
      .map((id) => byId.get(id))
      .filter((n): n is CanvasNode => n !== undefined && n.id !== seq.id);
    const listedIds = new Set(listed.map((n) => n.id));
    const wired = st.edges
      .filter((e) => e.to === seq.id && !listedIds.has(e.from))
      .map((e) => byId.get(e.from))
      .filter(
        (n): n is CanvasNode =>
          n !== undefined && (n.type === "video" || n.type === "compose" || n.type === "audio"),
      );
    return [...listed, ...wired];
  }, []);

  // 入时间线： sequence → compose node with clips wired in sequence
  // order (reuses the downstream compose node when one exists).
  const sequenceToTimeline = useCallback(
    (seqInput: CanvasNode) => {
      const st = stateRef.current;
      const seq = st.nodes.find((n) => n.id === seqInput.id) ?? seqInput;
      const clips = sequenceClipsOf(seq);
      if (!clips.length) {
        showToast("序列里还没有镜头：把视频节点连到序列左侧，或框选视频点「编成序列」");
        return;
      }
      const orderText = clips
        .map((clip, i) => `${i + 1}. ${clip.title}${clip.mediaUrl ? "" : "（待生成）"}`)
        .join("\n");
      const content = `按序列「${seq.title}」的顺序拼接：\n${orderText}\n音频轨自动混音，拼成一条成片。`;
      const existing = st.edges
        .filter((e) => e.from === seq.id)
        .map((e) => st.nodes.find((n) => n.id === e.to))
        .find((n): n is CanvasNode => n !== undefined && n.type === "compose");
      markDirty();
      if (existing) {
        patchNode(existing.id, { content });
        patchNode(seq.id, { sequenceIds: clips.map((c) => c.id) });
        const have = new Set(st.edges.map((e) => `${e.from}->${e.to}`));
        const missing = clips
          .filter((c) => !have.has(`${c.id}->${existing.id}`))
          .map((c) => ({ id: uid(), from: c.id, to: existing.id }));
        if (missing.length) setEdges((list) => [...list, ...missing]);
        setSelectedIds([existing.id]);
        showToast(`已按序列顺序更新「${existing.title}」，点「合成」拼成片`);
        return;
      }
      const compose = blankNode("compose", seq.x + nodeW(seq) + 150, seq.y, {
        title: seq.title.replace(/序列/g, "成片") === seq.title ? `${seq.title}·成片` : seq.title.replace(/序列/g, "成片"),
        content,
        aspect: clips.find((c) => c.type === "video")?.aspect ?? seq.aspect,
      });
      patchNode(seq.id, { sequenceIds: clips.map((c) => c.id) });
      addNodes(
        [compose],
        [
          { id: uid(), from: seq.id, to: compose.id },
          ...clips.map((c) => ({ id: uid(), from: c.id, to: compose.id })),
        ],
      );
      showToast(`已入时间线：${clips.length} 个镜头按序列顺序连入「${compose.title}」，点「合成」拼成片`);
    },
    [addNodes, markDirty, patchNode, sequenceClipsOf, showToast],
  );
  sequenceToTimelineRef.current = sequenceToTimeline;

  const createSequenceFromSelected = useCallback(() => {
    const st = stateRef.current;
    const clips = st.nodes
      .filter(
        (n) =>
          st.selectedIds.includes(n.id) &&
          (n.type === "video" || n.type === "compose" || n.type === "audio"),
      )
      .sort((a, b) => a.title.localeCompare(b.title, "zh-CN", { numeric: true }));
    if (!clips.length) {
      showToast("先选中视频镜头节点，再点「编成序列」");
      return;
    }
    const maxX = Math.max(...clips.map((c) => c.x + nodeW(c)));
    const minY = Math.min(...clips.map((c) => c.y));
    const seq = blankNode("sequence", maxX + 140, minY, {
      title: `序列·${clips.length}镜`,
      content: "镜头已按标题顺序排好，可在卡片上上下调整，再点「入时间线」。",
      sequenceIds: clips.map((c) => c.id),
      aspect: clips[0]?.aspect ?? "9:16",
    });
    addNodes([seq], clips.map((c) => ({ id: uid(), from: c.id, to: seq.id })));
    showToast(`已编成序列：${clips.length} 个镜头，卡片上调顺序后点「入时间线」`);
  }, [addNodes, showToast]);

  const sequenceAddSelected = useCallback(
    (seq: CanvasNode) => {
      const st = stateRef.current;
      const current = sequenceClipsOf(seq).map((c) => c.id);
      const additions = st.nodes.filter(
        (n) =>
          st.selectedIds.includes(n.id) &&
          n.id !== seq.id &&
          (n.type === "video" || n.type === "compose" || n.type === "audio") &&
          !current.includes(n.id),
      );
      if (!additions.length) {
        showToast("先在画布上选中要加入的视频镜头，再点「加入选中镜头」");
        return;
      }
      markDirty();
      patchNode(seq.id, { sequenceIds: [...current, ...additions.map((n) => n.id)] });
      const have = new Set(st.edges.map((e) => `${e.from}->${e.to}`));
      const missing = additions
        .filter((n) => !have.has(`${n.id}->${seq.id}`))
        .map((n) => ({ id: uid(), from: n.id, to: seq.id }));
      if (missing.length) setEdges((list) => [...list, ...missing]);
      showToast(`已加入 ${additions.length} 个镜头到序列末尾`);
    },
    [markDirty, patchNode, sequenceClipsOf, showToast],
  );

  // 按目标时长精剪： allocate the target across timeline clips
  // (directorDesk.fineCutPlan), write the result into the compose
  // node's 选段合成方案 (creating + wiring the compose node when
  // none exists), so the existing merge job applies the trims for
  // real. Locked clips keep their place in the plan; a locked
  // compose node refuses the rewrite.
  const applyFineCut = useCallback(
    (composeAfter: boolean) => {
      const st = stateRef.current;
      const selectedId = st.selectedIds.length === 1 ? (st.selectedIds[0] ?? null) : null;
      const { compose, clips } = timelineSource(st.nodes, st.edges, selectedId);
      if (!clips.length) {
        showToast("时间轴上还没有片段：先生成或上传视频镜头，再精剪");
        return;
      }
      if (!targetSeconds || targetSeconds < 3) {
        showToast("先填目标成片时长（至少 3 秒），再点精剪");
        return;
      }
      if (compose?.locked) {
        showToast(`「${compose.title}」已锁定，先解锁再精剪`);
        return;
      }
      const timed = clips.map((clip) => ({
        id: clip.id,
        title: clip.title,
        duration:
          clipDurations[`${clip.id}|${clip.mediaUrl}`] ?? clip.duration,
      }));
      const plan = fineCutPlan(timed, targetSeconds);
      if (!plan.edits.length) {
        showToast("片段时长读不出来，没法精剪；等片段生成好再试");
        return;
      }
      const keptClips = plan.edits
        .map((edit) => clips.find((clip) => clip.id === edit.nodeId))
        .filter((clip): clip is CanvasNode => clip !== undefined);
      const note = `按目标时长 ${targetSeconds}s 精剪：${formatSeconds(plan.totalBefore)} → ${formatSeconds(plan.totalAfter)}${plan.shortBy > 0 ? `（素材还差 ${formatSeconds(plan.shortBy)}，整段保留不拉伸）` : ""}${plan.droppedTitles.length ? `，舍弃过短片段：${plan.droppedTitles.join("、")}` : ""}。`;
      markDirty();
      let composeNode: CanvasNode;
      if (!compose) {
        const maxX = Math.max(...keptClips.map((clip) => clip.x + nodeW(clip)));
        const minY = Math.min(...keptClips.map((clip) => clip.y));
        composeNode = blankNode("compose", maxX + 150, minY, {
          title: `精剪成片·${targetSeconds}s`,
          aspect: keptClips.find((clip) => clip.type === "video")?.aspect ?? "9:16",
        });
        const created = composeNode;
        addNodes(
          [created],
          keptClips.map((clip) => ({ id: uid(), from: clip.id, to: created.id })),
          false,
        );
      } else {
        composeNode = compose;
        const existing = compose;
        const have = new Set(st.edges.map((e) => `${e.from}->${e.to}`));
        const missing = keptClips
          .filter((clip) => !have.has(`${clip.id}->${existing.id}`))
          .map((clip) => ({ id: uid(), from: clip.id, to: existing.id }));
        if (missing.length) setEdges((list) => [...list, ...missing]);
      }
      const baseContent = composeNode.content
        .split("\n")
        .filter((line) => !line.startsWith("按目标时长"))
        .join("\n");
      const content = formatEditPlan(
        [note, baseContent].join("\n"),
        keptClips,
        plan.edits,
      );
      // patchNode refuses locked nodes; compose lock checked above.
      patchNode(composeNode.id, { content });
      setSelectedIds([composeNode.id]);
      setTimelineOpen(true);
      if (deskMode !== "editor") {
        setDeskMode("editor");
        saveDeskMode("editor");
      }
      showToast(
        composeAfter
          ? `精剪方案已写入「${composeNode.title}」：${note}正在合成成片…`
          : `精剪完成：${note}方案已写入「${composeNode.title}」，点「合成成片」拼出来`,
      );
      if (composeAfter) {
        const target = composeNode;
        // Let the saved plan + wiring land before assembling the
        // merge request from them (same pattern as EditPlanEditor).
        window.setTimeout(() => void handleGenerate({ ...target, content }), 120);
      }
    },
    [addNodes, clipDurations, deskMode, handleGenerate, markDirty, patchNode, showToast, targetSeconds],
  );

  // 样片→正片原地升级 (user 2026-12-19: 「明明可以直接生成，你非要
  // 另外搞一个；点击左边的生成可以在左边直接呈现嘛」): 先出样片 and
  // 确认出正片 never spawn a duplicate node to the right any more.
  // The same node flips genStage (none → sample → final), swaps to
  // the stage's params, and generates in place, so the result lands
  // on the node the user clicked. Title/position/edges/group/role
  // all stay put; the stage badge （样片·待确认 / 正片） carries the
  // stage instead of a ·样片/·正片 title suffix on a second node.

  // Legacy duplicate from the old flow: a sample/final child wired
  // straight out of this node (title 「原名·样片/·正片」 or
  // sampleNodeId pointing back). Clicking 先出样片/确认出正片 on the
  // left node adopts that child's result back onto the left node
  // and merges the duplicate away instead of regenerating.
  const findLegacyStageChild = useCallback(
    (node: CanvasNode, stages: Array<CanvasNode["genStage"]>): CanvasNode | null => {
      const st = stateRef.current;
      const byId = new Map(st.nodes.map((n) => [n.id, n]));
      const baseTitle = node.title.replace(/·样片$/, "").replace(/·正片$/, "");
      const children = st.edges
        .filter((e) => e.from === node.id)
        .map((e) => byId.get(e.to))
        .filter((n): n is CanvasNode => {
          if (!n) return false;
          return (
            n.type === node.type &&
            stages.includes(n.genStage) &&
            (n.sampleNodeId === node.id ||
              n.title === `${baseTitle}·样片` ||
              n.title === `${baseTitle}·正片`)
          );
        });
      // A finished final beats a sample; anything with media beats
      // an empty shell.
      children.sort(
        (a, b) =>
          Number(Boolean(b.mediaUrl)) - Number(Boolean(a.mediaUrl)) ||
          Number(b.genStage === "final") - Number(a.genStage === "final"),
      );
      return children[0] ?? null;
    },
    [],
  );

  // Fold a legacy sample/final child back into its parent node:
  // media/stage/params move left, downstream edges, sequence slots
  // and publish-queue entries rewire to the parent, child removed.
  const mergeLegacyStageChild = useCallback(
    (node: CanvasNode, child: CanvasNode): Partial<CanvasNode> => {
      const patch: Partial<CanvasNode> = {
        mediaUrl: child.mediaUrl || node.mediaUrl,
        posterUrl: child.posterUrl || (child.mediaUrl ? "" : node.posterUrl),
        thumbUrl: child.thumbUrl || (child.mediaUrl ? "" : node.thumbUrl),
        status: child.mediaUrl ? "done" : node.status,
        genStage: child.genStage,
        review: child.review === "none" ? "pending" : child.review,
        version: child.version || node.version || "R01",
        resolution: child.resolution,
        duration: child.duration,
        count: child.count,
        content: node.content.trim() ? node.content : child.content,
        sampleNodeId: "",
        generationError: "",
        generationJobId: null,
        generationStartedAt: null,
      };
      markDirty();
      setNodes((list) =>
        list
          .filter((n) => n.id !== child.id)
          .map((n) => {
            if (n.id === node.id) return { ...n, ...patch };
            let next = n;
            if (next.sampleNodeId === child.id) next = { ...next, sampleNodeId: "" };
            if (next.sequenceIds.includes(child.id)) {
              next = {
                ...next,
                sequenceIds: [
                  ...new Set(
                    next.sequenceIds.map((id) => (id === child.id ? node.id : id)),
                  ),
                ],
              };
            }
            return next;
          }),
      );
      setEdges((list) => {
        const seen = new Set<string>();
        const out: CanvasEdge[] = [];
        for (const e of list) {
          const from = e.from === child.id ? node.id : e.from;
          const to = e.to === child.id ? node.id : e.to;
          if (from === to) continue;
          const key = `${from}->${to}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push({ ...e, from, to });
        }
        return out;
      });
      setPublishQueue((list) =>
        list.map((it) => (it.nodeId === child.id ? { ...it, nodeId: node.id } : it)),
      );
      setSelectedIds([node.id]);
      return patch;
    },
    [markDirty],
  );

  const generateSampleInPlace = useCallback(
    (nodeInput: CanvasNode) => {
      const st = stateRef.current;
      const node = st.nodes.find((n) => n.id === nodeInput.id) ?? nodeInput;
      if (node.type !== "image" && node.type !== "video") return;
      if (node.locked) {
        showToast(`「${node.title}」已锁定，先解锁再出样片`);
        return;
      }
      if (node.status === "generating") {
        showToast(`「${node.title}」正在生成中，好了会直接呈现在这个节点上`);
        return;
      }
      const legacy = findLegacyStageChild(node, ["sample", "final"]);
      if (legacy?.status === "generating") {
        showToast("右边的样片正在生成，好了再点一次「先出样片」，会直接呈现到这个节点上");
        return;
      }
      if (legacy?.locked) {
        showToast(`右边的「${legacy.title}」已锁定，先解锁它再合并到这个节点`);
        return;
      }
      if (legacy?.mediaUrl) {
        mergeLegacyStageChild(node, legacy);
        showToast(
          `已把右边的${legacy.genStage === "final" ? "正片" : "样片"}直接呈现到「${node.title}」原节点，重复节点合并掉了，不用重新生成`,
        );
        return;
      }
      // Empty legacy shell: fold it away first, then generate here.
      if (legacy) mergeLegacyStageChild(node, legacy);
      const patch: Partial<CanvasNode> = {
        genStage: "sample",
        review: "pending",
        version: node.version || "R01",
        count: 1,
        resolution: node.type === "image" ? "1K" : "720p",
        duration: node.type === "video" ? Math.min(node.duration, 5) : node.duration,
        sampleNodeId: "",
      };
      // Direct setNodes, not patchNode: stage params must not become
      // the remembered generation defaults.
      markDirty();
      setNodes((list) => list.map((n) => (n.id === node.id ? { ...n, ...patch } : n)));
      setSelectedIds([node.id]);
      showToast(
        `「${node.title}」开始在本节点出低清样片，好了直接呈现，方向对了点「确认出正片」原地升级`,
      );
      void handleGenerate(node, [], patch);
    },
    [findLegacyStageChild, handleGenerate, markDirty, mergeLegacyStageChild, showToast],
  );

  // 样片→正片第二段： the confirmed sample upgrades in place to the
  // high-quality final — same node, high params, the sample media
  // itself rides along as the reference so direction/identity hold.
  const confirmSampleToFinal = useCallback(
    (nodeInput: CanvasNode) => {
      const st = stateRef.current;
      const sample = st.nodes.find((n) => n.id === nodeInput.id) ?? nodeInput;
      if (sample.genStage !== "sample") return;
      if (sample.locked) {
        showToast(`「${sample.title}」已锁定，先解锁再出正片`);
        return;
      }
      if (sample.status === "generating") {
        showToast(`「${sample.title}」正在生成中，好了再确认出正片`);
        return;
      }
      const legacy = findLegacyStageChild(sample, ["final"]);
      if (legacy?.status === "generating") {
        showToast("右边的正片正在生成，好了再点一次「确认出正片」，会直接呈现到这个节点上");
        return;
      }
      if (legacy?.locked) {
        showToast(`右边的「${legacy.title}」已锁定，先解锁它再合并到这个节点`);
        return;
      }
      if (legacy?.mediaUrl) {
        mergeLegacyStageChild(sample, legacy);
        showToast(
          `已把右边的正片直接呈现到「${sample.title.replace(/·样片$/, "")}」原节点，重复节点合并掉了，不用重新生成`,
        );
        return;
      }
      // Two-stage means the sample must actually exist and be
      // reviewed before the expensive final is generated.
      if (!sample.mediaUrl) {
        showToast("样片还没生成：先点「先出样片」在本节点出低清样片，看过方向对了再确认出正片");
        return;
      }
      if (legacy) mergeLegacyStageChild(sample, legacy);
      const patch: Partial<CanvasNode> = {
        title: sample.title.replace(/·样片$/, "") || sample.title,
        genStage: "final",
        review: "pending",
        version: sample.version || "R01",
        count: 1,
        resolution: sample.type === "image" ? "2K" : "1080p",
        duration: sample.type === "video" ? Math.max(sample.duration, 10) : sample.duration,
        sampleNodeId: "",
      };
      markDirty();
      setNodes((list) => list.map((n) => (n.id === sample.id ? { ...n, ...patch } : n)));
      setSelectedIds([sample.id]);
      showToast("样片已确认，正在本节点原地出高清正片（以样片为参考保持一致），好了直接呈现");
      // The sample snapshot as extraRef puts the sample media into
      // referenceMedia (self-reference) for the final generation.
      void handleGenerate(sample, [sample], patch);
    },
    [findLegacyStageChild, handleGenerate, markDirty, mergeLegacyStageChild, showToast],
  );

  // 灵感库一键套用： build the flow's node chain left→right in
  // blank space right of existing content. No generation is
  // enqueued — the user edits prompts and generates (sample first).
  const applyInspiration = useCallback(
    (item: Inspiration) => {
      const st = stateRef.current;
      const startX = st.nodes.length
        ? Math.max(...st.nodes.map((n) => n.x + nodeW(n))) + 180
        : viewCenterWorld().x - 700;
      const startY = st.nodes.length
        ? Math.min(...st.nodes.map((n) => n.y))
        : viewCenterWorld().y - 220;
      const created: CanvasNode[] = [];
      const createdEdges: CanvasEdge[] = [];
      let cursorX = startX;
      for (const planNode of item.plan) {
        const node = blankNode(planNode.type, cursorX, startY, {
          title: planNode.title,
          content: planNode.content,
          aspect: "9:16",
          resolution:
            planNode.type === "image"
              ? planNode.genStage === "sample"
                ? "1K"
                : "2K"
              : planNode.type === "video"
                ? planNode.genStage === "sample"
                  ? "720p"
                  : "1080p"
                : "2K",
          duration: planNode.genStage === "sample" ? 5 : 10,
          review: planNode.genStage === "sample" ? "pending" : "none",
          version: planNode.genStage ? "R01" : "",
          genStage: planNode.genStage ?? "none",
          asset: /定版|角色卡/.test(planNode.title),
        });
        created.push(node);
        cursorX += nodeW(node) + 130;
      }
      for (let i = 0; i + 1 < created.length; i++) {
        const from = created[i];
        const to = created[i + 1];
        if (from && to) createdEdges.push({ id: uid(), from: from.id, to: to.id });
      }
      // Sequence in the plan collects the plan's video clips;
      // compose collects sequence + clips (入时间线 shape).
      const seqNode = created.find((n) => n.type === "sequence");
      const clipNodes = created.filter((n) => n.type === "video" || n.type === "audio");
      if (seqNode) {
        seqNode.sequenceIds = clipNodes.map((n) => n.id);
        for (const clip of clipNodes) {
          if (!createdEdges.some((e) => e.from === clip.id && e.to === seqNode.id)) {
            createdEdges.push({ id: uid(), from: clip.id, to: seqNode.id });
          }
        }
      }
      const composeNode = created.find((n) => n.type === "compose");
      if (composeNode) {
        for (const clip of clipNodes) {
          if (!createdEdges.some((e) => e.from === clip.id && e.to === composeNode.id)) {
            createdEdges.push({ id: uid(), from: clip.id, to: composeNode.id });
          }
        }
      }
      setInspirationOpen(false);
      setStartCardsOpen(false);
      addNodes(created, createdEdges, false);
      const first = created[0];
      if (first) {
        setSelectedIds([first.id]);
        window.setTimeout(() => locateNodeRef.current?.(first), 60);
      }
      showToast(`已套用「${item.title}」：${created.length} 个节点建好，改提示词先出样片验证`);
    },
    [addNodes, showToast, viewCenterWorld],
  );

  const applyInspirationWithAgent = useCallback(
    (item: Inspiration) => {
      setInspirationOpen(false);
      setStartCardsOpen(false);
      openAgent({
        skillRun: {
          name: "灵感流程",
          template: [
            `灵感流程「${item.title}」（${item.category}）：${item.desc}`,
            `分步流程：${item.steps.map((step, i) => `${i + 1}. ${step}`).join("；")}`,
            `节点计划：${item.plan.map((n) => `${n.title}（${n.type}${n.genStage === "sample" ? "，样片" : ""}）`).join(" → ")}`,
            `通用创作流程：${FLOW_STEPS.map((s) => s.label).join(" → ")}。样片先低清验证、确认再正片；镜头先入序列排序再入时间线合成。`,
          ].join("\n"),
          prompt: item.brief,
        },
      });
    },
    [openAgent],
  );

  /* ---------- generation polling: merge results into nodes ---------- */

  const mergeJobs = useCallback(
    (jobs: GenJob[]) => {
      setGenJobs(jobs);
      // v0.10.3: in direct mode a job row persisted from a PREVIOUS page
      // session has no live promise anymore (the WebView was killed or the app
      // was closed mid-generation). Never let its stale `running` / `failed`
      // row resurrect or permanently block a node — the stale-node reaper
      // handles those nodes honestly (orphan → at most one auto-retry).
      // `done` results are still merged so a result that landed before the
      // app closed is never lost.
      let connMode = "local";
      try {
        connMode = getMuseConnectionMode();
      } catch {
        /* ignore */
      }
      const sessionLive = sessionJobIdsRef.current;
      const effectiveJobs =
        connMode === "direct"
          ? jobs.filter((job) => {
              if (
                job.status === "running" ||
                job.status === "queued" ||
                job.status === "failed" ||
                job.status === "cancelled"
              ) {
                return sessionLive.has(job.id);
              }
              return true;
            })
          : jobs;
      // v0.10.2: a failed / cancelled / awaiting-backfill autopilot node is
      // marked blocked so it will never be auto-restarted.
      let blockedAny = false;
      for (const job of effectiveJobs) {
        if (job.status !== "failed" && job.status !== "cancelled" && job.status !== "awaiting-backfill") continue;
        const st = getAutopilotState(canvasId);
        if (!runIdOfAutopilotNode(st, job.nodeId)) continue;
        const before = st.blocked.length;
        const next = markAutopilotBlocked(canvasId, job.nodeId);
        if (next.blocked.length !== before) blockedAny = true;
      }
      if (blockedAny) {
        setAutopilotState(getAutopilotState(canvasId));
        setAutopilotTick((t) => t + 1);
      }
      const cur = stateRef.current.nodes;
      const res = mergeJobsIntoNodes(
        cur,
        effectiveJobs as unknown as MergeJobLike[],
        notifiedJobKeysRef.current,
      );
      if (res.changed) {
        setNodes(res.nodes as CanvasNode[]);
        // Server mode persists completion server-side; direct/local modes keep
        // the canvas in localStorage, so the finished node MUST be saved here
        // (otherwise the Agent-panel canvas poll reads the stale 生成中 doc
        // and replays the done job forever → infinite toast + stuck spinner).
        try {
          const mode = getMuseConnectionMode();
          if (mode === "direct" || mode === "local") markDirty();
        } catch {
          /* ignore connection-mode probe */
        }
      }
      if (res.finished.length) {
        const titles = res.finished.map((f) => f.title);
        showToast(
          titles.length > 1
            ? `${titles.length} 个节点生成好了，已填回画布`
            : `「${titles[0]}」生成好了，已填回节点`,
        );
      }
    },
    [canvasId, markDirty, showToast],
  );
  mergeJobsRef.current = mergeJobs;

  useEffect(() => {
    if (!loaded) return;
    let cancelled = false;
    let inFlight = false;
    let skipTicks = 0;
    const poll = async () => {
      if (inFlight || skipTicks > 0) {
        if (skipTicks > 0) skipTicks -= 1;
        return;
      }
      inFlight = true;
      try {
        const res = await api.generationStatus({ canvasId });
        if (!cancelled) mergeJobs(res.jobs);
      } catch {
        skipTicks = 2; // back off ~9s after a failure, no hammering
      } finally {
        inFlight = false;
      }
    };
    void poll();
    const timer = window.setInterval(() => {
      const s = stateRef.current;
      const active =
        s.nodes.some((n) => n.status === "generating") ||
        genJobsRef.current.some(
          (j) =>
            j.status === "queued" ||
            j.status === "running" ||
            j.status === "awaiting-backfill",
        );
      if (active) void poll();
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loaded, mergeJobs]);

  /* ---------- Agent panel: merge server canvas changes live ---------- */

  // While the Agent is running (or its panel is open), poll the
  // stored canvas and merge what it created: brand-new nodes/edges/
  // groups appear in place, and generation state on existing nodes
  // refreshes — without overwriting prompts the user is editing.
  useEffect(() => {
    if (!loaded || (!agentActive && !agentOpen && !publishOpen)) return;
    let cancelled = false;
    let inFlight = false;
    let skipTicks = 0;
    const poll = async () => {
      if (inFlight) return;
      if (skipTicks > 0) {
        skipTicks -= 1;
        return;
      }
      inFlight = true;
      try {
        const data = await api.getCanvas({ canvasId });
        if (cancelled) return;
        const current = stateRef.current;
        const currentIds = new Set(current.nodes.map((n) => n.id));
        const fresh = data.nodes.filter((n) => !currentIds.has(n.id));
        const serverById = new Map(data.nodes.map((n) => [n.id, n]));
        let changed = fresh.length > 0;
        const merged = current.nodes.map((node) => {
          const server = serverById.get(node.id);
          if (!server) return node;
          // Studio fields the Agent set on an existing node follow
          // the server only while the local copy is still unset, so
          // a user's 确认/弃用 click is never reverted by polling.
          const studioPatch: Partial<CanvasNode> = {};
          if (!node.groupId && server.groupId) studioPatch.groupId = server.groupId;
          if (!node.asset && server.asset) studioPatch.asset = true;
          if (node.review === "none" && server.review !== "none") studioPatch.review = server.review;
          if (!node.version && server.version) studioPatch.version = server.version;
          if (!node.studioRole && server.studioRole) studioPatch.studioRole = server.studioRole;
          if (!node.episode && server.episode) studioPatch.episode = server.episode;
          const base = Object.keys(studioPatch).length ? { ...node, ...studioPatch } : node;
          if (base !== node) changed = true;
          const generationChanged =
            server.generationJobId !== node.generationJobId ||
            server.status !== node.status ||
            server.mediaUrl !== node.mediaUrl ||
            server.posterUrl !== node.posterUrl ||
            server.thumbUrl !== node.thumbUrl ||
            server.generationError !== node.generationError;
          if (!generationChanged) return base;
          // v0.9.4: never let a stale local-doc snapshot in direct mode
          // downgrade a finished node back to 生成中 (that caused the
          // endless 已填回 toast loop).
          if (
            serverGenerationSnapshotIsStale(
              node,
              server as unknown as MergeJobLike,
              genJobsRef.current as unknown as MergeJobLike[],
            )
          ) {
            return base;
          }
          // Only generation-owned fields follow the server; title,
          // prompt, position and shots the user may be editing stay.
          if (
            server.status === "generating" ||
            server.status === "done" ||
            server.status === "failed"
          ) {
            changed = true;
            return {
              ...base,
              status: server.status,
              mediaUrl: server.mediaUrl || node.mediaUrl,
              posterUrl:
                server.mediaUrl === node.mediaUrl
                  ? server.posterUrl || node.posterUrl
                  : server.posterUrl,
              thumbUrl:
                server.mediaUrl === node.mediaUrl
                  ? server.thumbUrl || node.thumbUrl
                  : server.thumbUrl,
              localOnly: server.localOnly,
              generationError: server.generationError,
              generationJobId: server.generationJobId,
              generationStartedAt: server.generationStartedAt,
              shots:
                server.type === "script" && server.status === "done" && server.shots.length
                  ? server.shots
                  : node.shots,
              content:
                server.type === "text" && server.status === "done" ? server.content : node.content,
            };
          }
          return base;
        });
        if (changed) setNodes([...merged, ...fresh]);
        const currentEdgeIds = new Set(current.edges.map((e) => e.id));
        const freshEdges = data.edges.filter((e) => !currentEdgeIds.has(e.id));
        if (freshEdges.length) setEdges([...current.edges, ...freshEdges]);
        const currentGroupIds = new Set(current.groups.map((g) => g.id));
        const freshGroups = data.groups.filter((g) => !currentGroupIds.has(g.id));
        if (freshGroups.length) setGroups([...current.groups, ...freshGroups]);
        if (fresh.length > 0) {
          showToast(`Agent 已在画布建好 ${fresh.length} 个新节点`);
          // v0.10.5: backend Agent builds commit fresh nodes through this
          // poll (direct mode fires from applyDirectCanvasOps instead — skip
          // it here so one build never keys two auto-closes).
          let directMode = false;
          try {
            directMode = getMuseConnectionMode() === "direct";
          } catch {
            /* ignore connection-mode probe */
          }
          if (!directMode) {
            canvasAutoCloseRef.current?.onCanvasBuilt({
              runId:
                agentActiveRunIdRef.current ||
                `server-build-${fresh[0]?.id ?? "batch"}`,
              createdNodeCount: fresh.length,
            });
          }
        }
        // 待发布 results/copies the Agent wrote back: per item the
        // newer updatedAt wins, so local edits are never clobbered.
        const localPublish = stateRef.current.publishQueue;
        const serverPublishById = new Map((data.publishQueue ?? []).map((it) => [it.id, it]));
        const mergedPublish = localPublish.map((it) => {
          const server = serverPublishById.get(it.id);
          return server && server.updatedAt > it.updatedAt ? server : it;
        });
        const localPublishIds = new Set(localPublish.map((it) => it.id));
        const freshPublish = (data.publishQueue ?? []).filter((it) => !localPublishIds.has(it.id));
        if (
          freshPublish.length > 0 ||
          mergedPublish.some((it, i) => it !== localPublish[i])
        ) {
          setPublishQueue([...mergedPublish, ...freshPublish]);
        }
      } catch {
        skipTicks = 2; // back off after a failure; canvas stays usable
      } finally {
        inFlight = false;
      }
    };
    const timer = window.setInterval(() => void poll(), 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [agentActive, agentOpen, publishOpen, loaded, showToast]);

  /* ---------- video posters: backfill missing frames ---------- */

  const missingPoster = useCallback(
    (n: CanvasNode) =>
      (n.type === "video" || n.type === "compose") && Boolean(n.mediaUrl) && !n.mediaUrl.startsWith("blob:") && !n.posterUrl,
    [],
  );

  // Client-side fallback extractor: strictly one video at a time, so
  // it can never recreate the wall-of-loads starvation. Runs only
  // after the server backfill had a head start.
  const runPosterExtractor = useCallback(async () => {
    if (posterExtractRunningRef.current) return;
    posterExtractRunningRef.current = true;
    try {
      for (;;) {
        const next = stateRef.current.nodes.find(
          (n) => missingPoster(n) && !posterAttemptedRef.current.has(`${n.id}|${n.mediaUrl}`),
        );
        if (!next) return;
        posterAttemptedRef.current.add(`${next.id}|${next.mediaUrl}`);
        // v0.11.4: direct-mode videos are stored as `idb-media://…` refs in
        // IndexedDB (mediaStore.ts). A <video> element cannot load that scheme,
        // so the poster extraction silently failed for EVERY direct video and
        // the node kept showing the「封面生成中…」empty frame forever. Resolve
        // the ref to its blob: URL first.
        let playable = next.mediaUrl;
        if (isIdbMediaRef(playable)) {
          const resolved = await resolveMediaUrl(playable).catch(() => playable);
          if (resolved) playable = resolved;
        }
        const blob = await extractPosterJpeg(playable).catch(() => null);
        if (!blob) continue;
        try {
          const dataBase64 = await blobToBase64(blob);
          let posterUrl = `data:image/jpeg;base64,${dataBase64}`;
          try {
            const res = await api.uploadMedia({
              dataBase64,
              mimeType: "image/jpeg",
              filename: "poster.jpg",
            });
            if (res?.url) posterUrl = res.url;
          } catch {
            /* standalone/offline keeps the local data URL */
          }
          // v0.11.4: keep the poster as a tiny idb-media:// ref (forced into
          // IndexedDB) so it never blows localStorage or gets truncated on
          // reload; useMediaSrc() resolves it for the poster <img>.
          const storedPosterUrl = await externalizeMediaUrl(posterUrl, { force: true });
          await api.setNodePoster({ canvasId, nodeId: next.id, posterUrl: storedPosterUrl, mediaUrl: next.mediaUrl });
          setNodes((list) =>
            list.map((n) =>
              n.id === next.id && n.mediaUrl === next.mediaUrl ? { ...n, posterUrl: storedPosterUrl } : n,
            ),
          );
        } catch {
          /* server backfill / retry button remain */
        }
      }
    } finally {
      posterExtractRunningRef.current = false;
    }
  }, [missingPoster]);

  const schedulePosterExtractor = useCallback(
    (delayMs: number) => {
      window.clearTimeout(posterExtractTimerRef.current);
      posterExtractTimerRef.current = window.setTimeout(() => void runPosterExtractor(), delayMs);
    },
    [runPosterExtractor],
  );

  const missingPosterSig = nodes
    .filter(missingPoster)
    .map((n) => `${n.id}|${n.mediaUrl}`)
    .join(";;");

  useEffect(() => {
    const count = missingPosterSig ? missingPosterSig.split(";;").length : 0;
    if (loaded && prevMissingPosterCountRef.current > 0 && count === 0) {
      showToast("视频封面已补齐，点节点上的播放键就能看");
    }
    prevMissingPosterCountRef.current = count;
  }, [loaded, missingPosterSig, showToast]);

  useEffect(() => {
    if (!loaded || !missingPosterSig) return;
    let cancelled = false;
    const fresh = stateRef.current.nodes.filter(
      (n) => missingPoster(n) && !posterSeenRef.current.has(`${n.id}|${n.mediaUrl}`),
    );
    fresh.forEach((n) => posterSeenRef.current.add(`${n.id}|${n.mediaUrl}`));
    if (fresh.length) {
      void api.ensureVideoPosters({ canvasId, force: false }).catch(() => {});
    }
    // v0.11.4: direct-mode videos have no server backfill agent — start the
    // local extractor quickly instead of leaving 段1–段4 on「封面生成中」.
    schedulePosterExtractor(3000);
    // Merge posters as the backfill agent writes them, without
    // touching anything the user is editing.
    let polls = 0;
    const timer = window.setInterval(() => {
      polls += 1;
      if (polls > 45 || !stateRef.current.nodes.some(missingPoster)) {
        window.clearInterval(timer);
        return;
      }
      void (async () => {
        try {
          const data = await api.getCanvas({ canvasId });
          if (cancelled) return;
          const serverById = new Map(data.nodes.map((n) => [n.id, n]));
          setNodes((list) => {
            let changed = false;
            const merged = list.map((n) => {
              const server = serverById.get(n.id);
              if (server?.posterUrl && !n.posterUrl && server.mediaUrl === n.mediaUrl) {
                changed = true;
                return { ...n, posterUrl: server.posterUrl };
              }
              return n;
            });
            return changed ? merged : list;
          });
        } catch {
          /* next poll retries; canvas stays usable */
        }
      })();
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loaded, missingPosterSig, missingPoster, schedulePosterExtractor]);

  const retryPoster = useCallback(
    (node: CanvasNode) => {
      posterAttemptedRef.current.delete(`${node.id}|${node.mediaUrl}`);
      posterSeenRef.current.delete(`${node.id}|${node.mediaUrl}`);
      if (node.posterUrl) patchNode(node.id, { posterUrl: "" });
      void api.ensureVideoPosters({ canvasId, force: true }).catch(() => {});
      schedulePosterExtractor(8000);
      showToast(`正在重新生成「${node.title}」的封面…`);
    },
    [patchNode, schedulePosterExtractor, showToast],
  );

  /* ---------- image thumbnails: backfill missing small pictures ---------- */

  const missingThumb = useCallback(
    (n: CanvasNode) =>
      n.type === "image" && Boolean(n.mediaUrl) && !n.mediaUrl.startsWith("blob:") && !n.thumbUrl,
    [],
  );

  // Client-side fallback: strictly one image at a time, after the
  // server backfill had a head start. The original is only shrunk,
  // never regenerated.
  const runThumbExtractor = useCallback(async () => {
    if (thumbExtractRunningRef.current) return;
    thumbExtractRunningRef.current = true;
    try {
      for (;;) {
        const next = stateRef.current.nodes.find(
          (n) => missingThumb(n) && !thumbAttemptedRef.current.has(`${n.id}|${n.mediaUrl}`),
        );
        if (!next) return;
        thumbAttemptedRef.current.add(`${next.id}|${next.mediaUrl}`);
        const blob = await extractThumbJpeg(next.mediaUrl).catch(() => null);
        if (!blob) continue;
        try {
          const res = await api.uploadMedia({
            dataBase64: await blobToBase64(blob),
            mimeType: "image/jpeg",
            filename: "thumb.jpg",
          });
          await api.setNodeThumb({ canvasId, nodeId: next.id, thumbUrl: res.url, mediaUrl: next.mediaUrl });
          setNodes((list) =>
            list.map((n) =>
              n.id === next.id && n.mediaUrl === next.mediaUrl ? { ...n, thumbUrl: res.url } : n,
            ),
          );
        } catch {
          /* server backfill remains */
        }
      }
    } finally {
      thumbExtractRunningRef.current = false;
    }
  }, [missingThumb]);

  const missingThumbSig = nodes
    .filter(missingThumb)
    .map((n) => `${n.id}|${n.mediaUrl}`)
    .join(";;");

  useEffect(() => {
    if (!loaded || !missingThumbSig) return;
    let cancelled = false;
    const fresh = stateRef.current.nodes.filter(
      (n) => missingThumb(n) && !thumbSeenRef.current.has(`${n.id}|${n.mediaUrl}`),
    );
    fresh.forEach((n) => thumbSeenRef.current.add(`${n.id}|${n.mediaUrl}`));
    if (fresh.length) {
      void api.ensureImageThumbs({ canvasId, force: false }).catch(() => {});
    }
    window.clearTimeout(thumbExtractTimerRef.current);
    thumbExtractTimerRef.current = window.setTimeout(() => void runThumbExtractor(), 12000);
    // Merge thumbnails as the backfill agent writes them, without
    // touching anything the user is editing.
    let polls = 0;
    const timer = window.setInterval(() => {
      polls += 1;
      if (polls > 45 || !stateRef.current.nodes.some(missingThumb)) {
        window.clearInterval(timer);
        return;
      }
      void (async () => {
        try {
          const data = await api.getCanvas({ canvasId });
          if (cancelled) return;
          const serverById = new Map(data.nodes.map((n) => [n.id, n]));
          setNodes((list) => {
            let changed = false;
            const merged = list.map((n) => {
              const server = serverById.get(n.id);
              if (server?.thumbUrl && !n.thumbUrl && server.mediaUrl === n.mediaUrl) {
                changed = true;
                return { ...n, thumbUrl: server.thumbUrl };
              }
              return n;
            });
            return changed ? merged : list;
          });
        } catch {
          /* next poll retries; canvas stays usable */
        }
      })();
    }, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loaded, missingThumbSig, missingThumb, runThumbExtractor]);

  const openVideoModal = useCallback((node: CanvasNode) => {
    window.dispatchEvent(new CustomEvent(VIDEO_PLAY_EVENT, { detail: "modal" }));
    setVideoModalId(node.id);
  }, []);

  const openImageModal = useCallback((node: CanvasNode) => {
    setImageModalId(node.id);
  }, []);

  const createMediaNodeFromAttachment = useCallback(
    (attachment: AgentAttachment): string | null => {
      const center = viewCenterWorld();
      const cascade = (stateRef.current.nodes.length % 5) * 36;
      const type: NodeType = attachment.type.startsWith("video") ? "video" : "image";
      const node = blankNode(type, center.x - 170 + cascade, center.y - 130 + cascade, {
        title: attachment.name.replace(/\.[^.]+$/, "").slice(0, 60) || TYPE_META[type].defaultTitle,
        mediaUrl: attachment.url,
        status: "done",
      });
      addNodes([node], [], false);
      showToast("已把参考文件建成画布节点");
      return node.id;
    },
    [addNodes, showToast, viewCenterWorld],
  );

  /* ---------- preset workflow templates （从模板开始） ---------- */

  const insertPresetTemplate = useCallback(
    (kind: "drama" | "ecommerce" | "dance" | "science") => {
      const center = viewCenterWorld();
      const ox = center.x - 640;
      const oy = center.y - 320;
      const made: CanvasNode[] = [];
      const links: CanvasEdge[] = [];
      const put = (type: NodeType, dx: number, dy: number, patch?: Partial<CanvasNode>) => {
        const node = blankNode(type, ox + dx, oy + dy, patch);
        made.push(node);
        return node;
      };
      const link = (from: CanvasNode, to: CanvasNode) =>
        links.push({ id: uid(), from: from.id, to: to.id });

      if (kind === "drama") {
        const character = put("image", 0, 0, {
          title: "角色卡-主角",
          content: "同一角色三视图：正面/侧面/背面全身并排，纯色背景；长相（脸型/五官/发型发色）、服装、体型三面完全一致。角色描述：",
          aspect: "3:4",
          studioRole: "character",
          asset: true,
          review: "pending",
          version: "R01",
        });
        const scene = put("image", 0, 470, {
          title: "场景-主场景",
          content: "主场景空镜：写清地点、时间、光线和氛围，无人物",
          aspect: "9:16",
          studioRole: "scene",
          asset: true,
          review: "pending",
          version: "R01",
        });
        const script = put("script", 420, 160, {
          title: "剧情脚本",
          content: "一句话故事：写下主角、冲突和反转，15-30 秒剧情短片。",
          shots: [
            { id: uid(), no: "1", duration: "4s", shot: "全景", visual: "开场建立场景与主角状态", dialogue: "" },
            { id: uid(), no: "2", duration: "4s", shot: "近景", visual: "冲突出现，主角表情变化", dialogue: "" },
            { id: uid(), no: "3", duration: "4s", shot: "中景", visual: "反转与收尾，情绪落点", dialogue: "" },
          ],
        });
        [0, 1, 2].forEach((i) => {
          const img = put("image", 980, i * 520, {
            title: `镜0${i + 1}分镜图`,
            content: `@角色卡-主角 @场景-主场景 按脚本第 ${i + 1} 镜画面生成：根据角色三视图，严格保持同一人物脸型五官发型服装体型，只换本镜动作表情机位场景；单帧画面，不是三视图排版`,
            aspect: "9:16",
            studioRole: "storyboard-frame",
            review: "pending",
            version: "R01",
          });
          const vid = put("video", 1360, i * 520, {
            title: `镜0${i + 1}`,
            content: `以 @镜0${i + 1}分镜图 为首帧，@角色卡-主角 锁脸，镜头缓慢运动，动作自然流畅`,
            aspect: "9:16",
            studioRole: "shot-video",
            review: "pending",
            version: "R01",
          });
          link(script, img);
          link(character, img);
          link(scene, img);
          link(img, vid);
          link(character, vid);
        });
        const audio = put("audio", 980, 1580, {
          title: "配音 / BGM",
          content: "情绪贴合剧情的背景音乐，台词配音自然口语化",
        });
        link(script, audio);
      } else if (kind === "ecommerce") {
        const info = put("text", 0, 200, {
          title: "商品信息",
          content: "商品名、核心卖点、价格、目标人群写在这里，Agent 和生成都会引用它。",
        });
        const titles = ["商品主图", "使用场景图", "细节特写图"];
        titles.forEach((title, i) => {
          const img = put("image", 420, i * 264, {
            title,
            content: `电商套图：${title}，商品外观配色全套一致，背景干净，突出卖点`,
            aspect: "1:1",
          });
          link(info, img);
          if (i === 0) {
            const vid = put("video", 850, 120, {
              title: "带货口播视频",
              content: "UGC 带货结构：痛点钩子→产品展示→使用效果→行动号召，竖版",
              aspect: "9:16",
            });
            const audio = put("audio", 850, 560, {
              title: "口播配音",
              content: "口播台词：先说痛点，再讲卖点，最后报价格和下单理由，语气热情",
            });
            link(img, vid);
            link(info, audio);
          }
        });
      } else if (kind === "dance") {
        const character = put("image", 0, 80, {
          title: "角色三视图",
          content: "角色三视图：同一角色正面、侧面、背面全身并排，纯色背景，服装发型体型完全一致。角色描述：",
        });
        const first = put("image", 440, 80, {
          title: "舞蹈首帧图",
          content: "@角色三视图 同一角色，站在舞台中央摆好舞蹈起始姿势，竖版，全身入镜",
          aspect: "9:16",
        });
        const vid = put("video", 800, 80, {
          title: "舞蹈视频",
          content: "以 @舞蹈首帧图 为首帧，@角色三视图 锁脸锁服装，同一角色跳一段节奏感强的舞蹈，动作连贯，镜头轻微跟随，竖版 15 秒",
          aspect: "9:16",
          duration: 15,
        });
        const audio = put("audio", 440, 560, {
          title: "舞蹈 BGM",
          content: "节奏明快的流行舞曲伴奏，15 秒，卡点清晰",
          duration: 15,
        });
        link(character, first);
        link(first, vid);
        link(character, vid);
        link(audio, vid);
      } else {
        const script = put("script", 0, 160, {
          title: "科普讲解脚本",
          content: "科学问题：写下要讲清的问题，讲解通俗易懂，先抛悬念再揭晓原理。",
          shots: [
            { id: uid(), no: "1", duration: "4s", shot: "全景", visual: "抛出问题对应的生活场景", dialogue: "" },
            { id: uid(), no: "2", duration: "5s", shot: "特写", visual: "原理示意画面，直观易懂", dialogue: "" },
            { id: uid(), no: "3", duration: "4s", shot: "中景", visual: "结论与生活应用收尾", dialogue: "" },
          ],
        });
        [0, 1].forEach((i) => {
          const img = put("image", 540, i * 300, {
            title: `讲解画面 ${i + 1}`,
            content: "科普示意画面，主体清晰，标注感构图，画面直观",
          });
          const vid = put("video", 970, i * 300, {
            title: `讲解视频 ${i + 1}`,
            content: "画面缓慢推进，关键元素依次亮起，配合讲解节奏",
          });
          link(script, img);
          link(img, vid);
        });
        const audio = put("audio", 540, 640, {
          title: "讲解配音",
          content: "讲解台词：语速适中，像朋友聊天一样把原理讲清",
        });
        link(script, audio);
      }

      addNodes(made, links, false);
      const first = made[0];
      if (first) setSelectedIds([first.id]);
      setTemplatePickerOpen(false);
      setStartCardsOpen(false);
      showToast("模板已插入画布，改提示词点「立即生成」，或打开 Agent 让它帮你做");
    },
    [addNodes, showToast, viewCenterWorld],
  );

  const startFromCharacter = useCallback(() => {
    const center = viewCenterWorld();
    const character = blankNode("image", center.x - 420, center.y - 160, {
      title: "角色",
      content: "角色设定图：同一角色正面全身，纯色背景，写清长相、发型、服装和体型。角色描述：",
      aspect: "3:4",
    });
    addNodes([character], [], false);
    setStartCardsOpen(false);
    openAgent({ prefill: "/角色四视图", focus: true });
    showToast("已建角色节点，在 Agent 里描述角色，生成四视图锁定形象");
  }, [addNodes, openAgent, showToast, viewCenterWorld]);

  /* ---------- script → storyboard images / batch video ---------- */

  // 按三视图生成分镜图： for every shot in the script, build (or
  // reuse) a 分镜图 node wired 三视图/场景/道具 → 分镜图 → 镜头视频，
  // then enqueue frame generation with the asset images as real
  // references. Existing frames/videos are reused in place — this
  // is also the 补分镜图 path for canvases built before frames
  // existed (their videos stay untouched, frames slot in before
  // them). Already-generated frames are skipped, never regenerated.
  const generateShots = useCallback(
    (script: CanvasNode) => {
      const shots = script.shots.filter((shot) => shot.visual.trim());
      if (!shots.length) {
        showToast("分镜表是空的：先填画面提示词，或选中脚本在底部点「立即生成分镜表」");
        return;
      }
      const s = stateRef.current;
      const assets = s.nodes.filter(
        (n) =>
          n.type === "image" &&
          referenceRoleOf(n) !== "" &&
          referenceRoleOf(n) !== "storyboard-frame" &&
          n.review !== "discarded",
      );
      const characters = assets.filter((n) => referenceRoleOf(n) === "character-three-view");
      const scenes = assets.filter((n) => referenceRoleOf(n) === "scene");
      const props = assets.filter((n) => referenceRoleOf(n) === "prop");
      const pickAssets = (shot: Shot): CanvasNode[] => {
        const text = `${shot.visual} ${shot.dialogue}`;
        const mentioned = (list: CanvasNode[]) =>
          list.filter(
            (a) => text.includes(`@${a.title}`) || (assetNameOf(a) && text.includes(assetNameOf(a))),
          );
        const chars = mentioned(characters);
        const sceneHits = mentioned(scenes);
        return [
          ...(chars.length ? chars : characters.slice(0, 4)),
          ...(sceneHits.length ? sceneHits : scenes.length === 1 ? scenes : []),
          ...mentioned(props),
        ];
      };
      const ep = script.episode;
      const epPrefix = ep > 0 ? `第${ep}集·` : "";
      const pad = (no: string) => String(Number(no) || 0).padStart(2, "0");
      const sameEpisode = (n: CanvasNode) => ep === 0 || n.episode === ep || n.episode === 0;
      const existingFrames = s.nodes.filter(
        (n) => n.studioRole === "storyboard-frame" && sameEpisode(n),
      );
      const existingVideos = s.nodes.filter(
        (n) => n.studioRole === "shot-video" && sameEpisode(n),
      );
      const aspect: Aspect =
        existingVideos[0]?.aspect ?? (ep > 0 ? "9:16" : script.aspect);
      const frameW = aspect === "9:16" ? 240 : aspect === "3:4" ? 270 : aspect === "4:5" ? 280 : aspect === "1:1" ? 300 : aspect === "4:3" ? 320 : 340;
      const frameH = aspect === "9:16" ? 380 : aspect === "3:4" || aspect === "4:5" ? 350 : aspect === "1:1" ? 300 : aspect === "4:3" ? 240 : 191;
      const spacing = frameH + 130;
      const scriptRight = script.x + nodeW(script);
      const colTop = script.y;
      const colBottom = script.y + shots.length * spacing;
      const reusableIds = new Set([...existingFrames, ...existingVideos].map((n) => n.id));
      const columnFree = (x: number) =>
        !s.nodes.some(
          (n) =>
            n.id !== script.id &&
            !reusableIds.has(n.id) &&
            n.x < x + frameW &&
            n.x + nodeW(n) > x &&
            n.y < colBottom &&
            n.y + nodeHeight(n) > colTop,
        );
      const videoXs = existingVideos.map((n) => n.x);
      const candidates = [
        scriptRight + 120,
        ...(videoXs.length ? [Math.min(...videoXs) - frameW - 120] : []),
      ].filter((x) => x > scriptRight + 40);
      let colX = candidates.find(columnFree) ?? scriptRight + 120;
      while (!columnFree(colX)) colX += frameW + 120;

      const newNodes: CanvasNode[] = [];
      const newEdges: CanvasEdge[] = [];
      const edgeKeys = new Set(s.edges.map((e) => `${e.from}->${e.to}`));
      const link = (from: string, to: string) => {
        const key = `${from}->${to}`;
        if (edgeKeys.has(key) || from === to) return;
        edgeKeys.add(key);
        newEdges.push({ id: uid(), from, to });
      };
      const frames: CanvasNode[] = [];
      const refsByNodeId = new Map<string, CanvasNode[]>();
      let createdFrames = 0;
      shots.forEach((shot, i) => {
        const shotAssets = pickAssets(shot);
        const shotChars = shotAssets.filter(
          (n) => referenceRoleOf(n) === "character-three-view",
        );
        const no = Number(shot.no) || i + 1;
        const video = existingVideos.find((n) => shotNoOf(n) === no);
        let frame = existingFrames.find((n) => shotNoOf(n) === no);
        if (!frame) {
          createdFrames += 1;
          frame = blankNode("image", colX, video ? video.y : script.y + i * spacing, {
            title: `${epPrefix}镜${pad(shot.no)}分镜图`,
            content: [
              shotAssets.map((a) => `@${a.title}`).join(" "),
              `${shot.shot ? `${shot.shot}，` : ""}${shot.visual}`,
              shot.dialogue ? `台词氛围：「${shot.dialogue}」` : "",
              "根据角色三视图生成本镜分镜图：严格保持同一人物脸型、五官、发型发色、服装、体型一致，只换本镜动作、表情、机位和场景；单帧电影画面，不是三视图排版。",
            ]
              .filter(Boolean)
              .join("。"),
            aspect,
            groupId: script.groupId,
            studioRole: "storyboard-frame",
            episode: ep,
            review: ep > 0 || script.review !== "none" ? "pending" : "none",
            version: ep > 0 || script.review !== "none" ? "R01" : "",
          });
          newNodes.push(frame);
        }
        frames.push(frame);
        refsByNodeId.set(frame.id, [script, ...shotAssets]);
        link(script.id, frame.id);
        for (const asset of shotAssets) link(asset.id, frame.id);
        let targetVideo = video;
        if (!targetVideo && ep > 0) {
          const range = shot.duration.match(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/);
          const secs = range
            ? Math.max(1, Math.round(Number(range[2]) - Number(range[1])))
            : Math.max(1, Math.round(Number(shot.duration.match(/\d+(?:\.\d+)?/)?.[0] ?? 5)));
          targetVideo = blankNode("video", frame.x + frameW + 120, frame.y, {
            title: `${epPrefix}镜${pad(shot.no)}`,
            content: `以 @${frame.title} 为首帧，${shotChars.map((a) => `@${a.title}`).join(" ")} 锁脸：${shot.shot ? `${shot.shot}，` : ""}${shot.visual}${shot.dialogue ? `。台词：${shot.dialogue}` : ""}`,
            aspect,
            duration: clamp(secs, 1, 60),
            groupId: script.groupId,
            studioRole: "shot-video",
            episode: ep,
            review: "pending",
            version: "R01",
          });
          newNodes.push(targetVideo);
        }
        if (targetVideo) {
          link(frame.id, targetVideo.id);
          for (const ch of shotChars) link(ch.id, targetVideo.id);
        }
      });
      if (newNodes.length || newEdges.length) addNodes(newNodes, newEdges, false);
      const toGenerate = frames.filter(
        (n) => n.status !== "done" && n.status !== "generating" && n.review !== "discarded",
      );
      const doneCount = frames.filter((n) => n.status === "done").length;
      if (!characters.length) {
        showToast("画布上还没有角色三视图：先生成三视图，分镜图才能根据三视图锁脸生成");
      }
      if (!toGenerate.length) {
        showToast(`分镜图已齐（${frames.length} 张，已生成 ${doneCount} 张），连线已补全`);
        return;
      }
      showToast(
        `按三视图${createdFrames ? `新建 ${createdFrames} 个` : "补齐"}分镜图，开始生成 ${toGenerate.length} 张${doneCount ? `（已生成的 ${doneCount} 张跳过）` : ""}…`,
      );
      void batchGenerate(toGenerate, refsByNodeId);
    },
    [addNodes, batchGenerate, showToast],
  );

  // 补分镜图 from a shot video that has none: find its episode
  // script and run the same 按三视图生成分镜图 flow.
  const fillStoryboardForVideo = useCallback(
    (video: CanvasNode) => {
      const s = stateRef.current;
      const byId = new Map(s.nodes.map((n) => [n.id, n]));
      const script =
        s.edges
          .filter((e) => e.to === video.id)
          .map((e) => byId.get(e.from))
          .find((n) => n?.type === "script") ??
        s.nodes.find(
          (n) =>
            n.studioRole === "episode-script" &&
            (video.episode === 0 || n.episode === video.episode) &&
            (video.groupId === null || n.groupId === video.groupId),
        ) ??
        s.nodes.find((n) => n.type === "script" && n.shots.length);
      if (!script) {
        showToast("没找到分镜表：先建脚本节点拆好分镜，再点「按三视图生成分镜图」");
        return;
      }
      generateShots(script);
    },
    [generateShots, showToast],
  );

  const batchVideos = useCallback(() => {
    const s = stateRef.current;
    const hasVideoDownstream = new Set(
      s.edges.filter((e) => s.nodes.find((n) => n.id === e.to)?.type === "video").map((e) => e.from),
    );
    const images = s.nodes.filter((n) => n.type === "image" && !hasVideoDownstream.has(n.id));
    if (!s.nodes.some((n) => n.type === "image")) {
      showToast("画布上还没有图片节点，先添加图片或用脚本「生成分镜」");
      return;
    }
    if (!images.length) {
      // Every image already has a downstream video: generate the
      // ones that are not done yet instead of dead-ending.
      const imageIds = new Set(s.nodes.filter((n) => n.type === "image").map((n) => n.id));
      const downstreamIds = new Set(
        s.edges.filter((e) => imageIds.has(e.from)).map((e) => e.to),
      );
      const pendingVideos = s.nodes.filter(
        (n) => n.type === "video" && downstreamIds.has(n.id) && n.status !== "done" && n.status !== "generating",
      );
      if (!pendingVideos.length) {
        showToast("下游视频都已经生成好了");
        return;
      }
      setSelectedIds(pendingVideos.map((n) => n.id));
      showToast(`开始批量生成 ${pendingVideos.length} 个视频…`);
      void batchGenerate(pendingVideos);
      return;
    }
    const newNodes: CanvasNode[] = [];
    const newEdges: CanvasEdge[] = [];
    const refsByNodeId = new Map<string, CanvasNode[]>();
    const byId = new Map(s.nodes.map((n) => [n.id, n]));
    for (const img of images) {
      const isFrame = img.studioRole === "storyboard-frame";
      const characters = s.edges
        .filter((e) => e.to === img.id)
        .map((e) => byId.get(e.from))
        .filter(
          (n): n is CanvasNode =>
            Boolean(n) && referenceRoleOf(n as CanvasNode) === "character-three-view",
        );
      const vid = blankNode("video", img.x + nodeW(img) + 90, img.y, {
        title: isFrame
          ? img.title.replace(/分镜图$/, "")
          : img.title.replace(/^分镜图/, "分镜视频") === img.title
            ? `${img.title} · 视频`
            : img.title.replace(/^分镜图/, "分镜视频"),
        content: isFrame
          ? `以 @${img.title} 为首帧，${characters.map((a) => `@${a.title}`).join(" ")} 锁脸，镜头缓慢运动，主体动作自然流畅`
          : "以首帧图为起点，镜头缓慢运动，主体动作自然流畅",
        aspect: img.aspect,
        groupId: img.groupId,
        studioRole: isFrame ? "shot-video" : "",
        episode: img.episode,
        review: isFrame ? "pending" : "none",
        version: isFrame ? "R01" : "",
      });
      newNodes.push(vid);
      newEdges.push({ id: uid(), from: img.id, to: vid.id });
      for (const ch of characters) newEdges.push({ id: uid(), from: ch.id, to: vid.id });
      refsByNodeId.set(vid.id, [img, ...characters]);
    }
    addNodes(newNodes, newEdges);
    showToast(`已建 ${newNodes.length} 个视频节点，开始逐个生成…`);
    void batchGenerate(newNodes, refsByNodeId);
  }, [addNodes, batchGenerate, showToast]);

  /* ---------- top quick entries (moved from bottom) ---------- */

  const quickStory = useCallback(() => {
    const center = viewCenterWorld();
    const script = blankNode("script", center.x - 220, center.y - 180, { title: "故事脚本" });
    addNodes([script], []);
    showToast("在底部写一句话故事，点「生成分镜表」直接拆好分镜");
    requestAnimationFrame(() => promptRef.current?.focus());
  }, [addNodes, showToast, viewCenterWorld]);

  const quickCharacter = useCallback(() => {
    const center = viewCenterWorld();
    const img = blankNode("image", center.x - 170, center.y - 140, {
      title: "角色三视图",
      content: "角色三视图：同一角色正面、侧面、背面全身站立并排，纯色背景，服装、发型、体型完全一致，角色设定图风格。角色描述：",
    });
    addNodes([img], []);
    showToast("补上角色描述，点「立即生成」直接出图；之后用 @角色三视图 引用它锁一致性");
    requestAnimationFrame(() => promptRef.current?.focus());
  }, [addNodes, showToast, viewCenterWorld]);

  const quickFirstFrame = useCallback(() => {
    const center = viewCenterWorld();
    const img = blankNode("image", center.x - 430, center.y - 120, { title: "首帧图" });
    const vid = blankNode("video", center.x + 10, center.y - 120, {
      title: "图生视频",
      content: "以 @首帧图 为首帧，镜头缓慢推近，主体动作自然流畅",
    });
    addNodes([img, vid], [{ id: uid(), from: img.id, to: vid.id }]);
    setSelectedIds([img.id]);
    showToast("先点「立即生成」出首帧图，再选中视频节点点「立即生成」出动态");
  }, [addNodes, showToast, viewCenterWorld]);

  /* ---------- media files: drop / pick, persist via blobs ---------- */

  const attachFile = useCallback(
    async (nodeId: string, file: File) => {
      const objectUrl = URL.createObjectURL(file);
      // v0.14.14: persist the blob into IndexedDB (idb-media://) IMMEDIATELY
      // before the node is saved — blob: stays only as an ephemeral runtime
      // preview (cached in mediaStore), so a restart never loses a local
      // reference image.
      const persisted = await persistBlobToIdb(file, { cacheBlobUrl: objectUrl }).catch(() => null);
      const immediateUrl = persisted?.ref || objectUrl;
      patchNode(nodeId, {
        mediaUrl: immediateUrl,
        posterUrl: "",
        thumbUrl: "",
        localOnly: !persisted,
        localRefInvalid: false,
        localRefError: "",
        status: "done",
      });
      // Video uploads get their poster extracted from the local file
      // right away (fast, no network), so the node shows its picture
      // as soon as it lands and after every refresh. Image uploads
      // likewise get a small thumbnail made locally, so the node
      // never has to load the full-size original to show its picture.
      const posterPromise = file.type.startsWith("video/")
        ? extractPosterJpeg(objectUrl, 15000).catch(() => null)
        : Promise.resolve(null);
      const thumbPromise = file.type.startsWith("image/")
        ? extractThumbJpeg(objectUrl, 15000).catch(() => null)
        : Promise.resolve(null);
      const MAX_PERSIST = 18 * 1024 * 1024;
      if (file.size > MAX_PERSIST) {
        showToast(
          persisted
            ? `「${file.name}」超过 18MB，已保存到本机（刷新后仍在），没同步到空间`
            : `「${file.name}」超过 18MB，没能存进空间：刷新后需重新拖入`,
        );
        return;
      }
      try {
        const { dataBase64, mimeType } = await fileToBase64(file);
        const res = await api.uploadMedia({ dataBase64, mimeType, filename: file.name });
        let posterUrl = "";
        const posterBlob = await posterPromise;
        if (posterBlob) {
          try {
            const posterRes = await api.uploadMedia({
              dataBase64: await blobToBase64(posterBlob),
              mimeType: "image/jpeg",
              filename: "poster.jpg",
            });
            posterUrl = posterRes.url;
          } catch {
            posterUrl = ""; // backfill will extract it later
          }
        }
        let thumbUrl = "";
        const thumbBlob = await thumbPromise;
        if (thumbBlob) {
          try {
            const thumbRes = await api.uploadMedia({
              dataBase64: await blobToBase64(thumbBlob),
              mimeType: "image/jpeg",
              filename: "thumb.jpg",
            });
            thumbUrl = thumbRes.url;
          } catch {
            thumbUrl = ""; // backfill will make it later
          }
        }
        patchNode(nodeId, {
          mediaUrl: res.url,
          posterUrl,
          thumbUrl,
          localOnly: false,
          localRefInvalid: false,
          localRefError: "",
          status: "done",
        });
        // Keep the cached blob URL alive while the idb-media ref exists.
        if (!persisted) URL.revokeObjectURL(objectUrl);
        showToast("文件已存进空间，刷新后还在");
      } catch {
        showToast(
          persisted
            ? "文件已保存在本机（刷新后仍在），只是没同步到空间"
            : "文件没存上（网络问题），当前只是本地预览，刷新后需重新拖入",
        );
      }
    },
    [patchNode, showToast],
  );

  const dropFiles = useCallback(
    (files: File[], worldX: number, worldY: number) => {
      const media = files.filter((f) => /^(image|video|audio)\//.test(f.type));
      if (!media.length) {
        showToast("只能拖图片 / 视频 / 音频文件进来");
        return;
      }
      // Grid, not a 48px-offset stack: multi-selecting素材 used to
      // bury every node under the next one. Center the grid on the
      // drop / view-center point.
      const cols = Math.min(4, Math.ceil(Math.sqrt(media.length)));
      const rows = Math.ceil(media.length / cols);
      const cellW = 380;
      const cellH = 300;
      const newNodes: CanvasNode[] = [];
      media.forEach((file, i) => {
        const type: NodeType = file.type.startsWith("image") ? "image" : file.type.startsWith("video") ? "video" : "audio";
        const col = i % cols;
        const row = Math.floor(i / cols);
        newNodes.push(
          blankNode(
            type,
            worldX - (cols * cellW) / 2 + col * cellW + 20,
            worldY - (rows * cellH) / 2 + row * cellH + 20,
            {
              title: file.name.replace(/\.[^.]+$/, "").slice(0, 60) || TYPE_META[type].defaultTitle,
            },
          ),
        );
      });
      addNodes(newNodes, []);
      showToast(`已添加 ${newNodes.length} 个素材节点，正在存进空间…`);
      newNodes.forEach((node, i) => {
        const file = media[i];
        if (file) void attachFile(node.id, file);
      });
    },
    [addNodes, attachFile, showToast],
  );

  /* ---------- export / import ---------- */

  const exportJson = useCallback(() => {
    const s = stateRef.current;
    const payload = JSON.stringify(
      { app: "muse-canvas", version: 2, exportedAt: new Date().toISOString(), title: s.title, nodes: s.nodes, edges: s.edges, groups: s.groups },
      null,
      2,
    );
    const url = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "Muse无限画布.json";
    a.click();
    URL.revokeObjectURL(url);
    showToast("已导出 JSON");
  }, [showToast]);

  /* ---------- 工具箱： 风格复刻 / 声音复刻 / 语音转写 / 本地部署 ---------- */

  // Upload a picked file into space blob storage (with a thumbnail
  // for images) and return its real URL — the same storage every
  // canvas media node uses, so generation references resolve.
  const uploadToSpace = useCallback(async (file: File) => {
    if (file.size > 18 * 1024 * 1024) {
      throw new Error(`「${file.name}」超过 18MB，存不进空间，换个小一点的文件。`);
    }
    const objectUrl = URL.createObjectURL(file);
    try {
      const thumbPromise = file.type.startsWith("image/")
        ? extractThumbJpeg(objectUrl, 15000).catch(() => null)
        : Promise.resolve(null);
      const posterPromise = file.type.startsWith("video/")
        ? extractPosterJpeg(objectUrl, 20000).catch(() => null)
        : Promise.resolve(null);
      const { dataBase64, mimeType } = await fileToBase64(file);
      const res = await api.uploadMedia({ dataBase64, mimeType, filename: file.name });
      let thumbUrl = "";
      const thumbBlob = await thumbPromise;
      if (thumbBlob) {
        try {
          const thumbRes = await api.uploadMedia({
            dataBase64: await blobToBase64(thumbBlob),
            mimeType: "image/jpeg",
            filename: "thumb.jpg",
          });
          thumbUrl = thumbRes.url;
        } catch {
          thumbUrl = ""; // backfill will make it later
        }
      }
      let posterUrl = "";
      const posterBlob = await posterPromise;
      if (posterBlob) {
        try {
          const posterRes = await api.uploadMedia({
            dataBase64: await blobToBase64(posterBlob),
            mimeType: "image/jpeg",
            filename: "poster.jpg",
          });
          posterUrl = posterRes.url;
        } catch {
          posterUrl = ""; // backfill will make it later
        }
      }
      return { url: res.url, thumbUrl, posterUrl };
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }, []);

  // Blank space for a new tool chain: right of existing content so
  // it never lands on top of the user's nodes.
  const toolChainOrigin = useCallback(() => {
    const st = stateRef.current;
    if (!st.nodes.length) {
      const center = viewCenterWorld();
      return { x: center.x - 560, y: center.y - 220 };
    }
    return {
      x: Math.max(...st.nodes.map((n) => n.x + nodeW(n))) + 180,
      y: Math.min(...st.nodes.map((n) => n.y)),
    };
  }, [viewCenterWorld]);

  // v0.14.3 — 「视频复刻」自动搭到当前画布: 原片拆解速览 + 干净首帧 Muse Image 2
  // (+ 换脸参考图) → Muse Video 2 复刻节点，已连线，草稿态等你点生成。
  const buildReplicaOnCanvas = useCallback(
    async (payload: ReplicaBuildPayload) => {
      const specs = buildReplicaNodeSpecs(payload);
      const origin = toolChainOrigin();
      const nodes = specs.nodes.map((spec, i) =>
        blankNode(
          spec.kind,
          origin.x + i * 420,
          origin.y + (spec.kind === "video" ? 220 : 0),
          {
            title: spec.title,
            content: spec.content,
            aspect: spec.aspect,
            duration: spec.duration,
            resolution: spec.resolution,
            status: spec.status,
            mediaUrl: spec.mediaUrl,
            genKind: spec.genKind,
            genModel: spec.genModel,
            referenceVideo: spec.referenceVideo,
          },
        ),
      );
      const edges = specs.edges
        .map(([from, to]) => {
          const a = nodes[from];
          const b = nodes[to];
          return a && b ? { id: uid(), from: a.id, to: b.id, kind: "" as const } : null;
        })
        .filter((e): e is { id: string; from: string; to: string; kind: "" } => e !== null);
      addNodes(nodes, edges, true);
      showToast(
        `视频复刻已建好 ${nodes.length} 个节点并连线（干净首帧 Muse Image 2 → 复刻视频 muse-video-2.0），写好后点生成`,
      );
      setReplicaOpen(false);
    },
    [addNodes, showToast, toolChainOrigin],
  );

  // One permission confirm for a whole one-click chain (style
  // replica enqueues two generations; the user confirms once).
  const withGenerateGate = useCallback(
    (count: number, title: string, desc: string, run: () => Promise<void>) => {
      if (permissionRef.current === "confirm-generate" && gateBypassRef.current <= 0) {
        return new Promise<void>((resolve, reject) => {
          gateRejectRef.current = reject;
          askConfirm(title, desc, "确认开始", () => {
            gateRejectRef.current = null;
            gateBypassRef.current += count;
            run().then(resolve, reject);
          });
        });
      }
      return run();
    },
    [askConfirm],
  );

  // v0.14.12 参考库 · 合成台 → 画布：同款三视图 / 自由组合合成
  // 参考图（我的照片 / 人像 / 服装 / 姿势 / 角色卡）真实上传或直接用参考库 HD 图，
  // 自动创建 muse-image-2.0 图片节点并立即开始生成。
  const composeAtlasGenerate = useCallback(
    async (req: PoseAtlasComposeRequest) => {
      if (!req.slots.length) throw new Error("至少需要一个参考素材");
      if (stateRef.current.nodes.length + req.slots.length + 2 > 490) {
        throw new Error("这张画布节点快满了，换一张画布再合成。");
      }
      const origin = toolChainOrigin();
      const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const refNodes: CanvasNode[] = [];
      let x = origin.x;
      for (const slot of req.slots) {
        let url = slot.imageUrl || "";
        let thumbUrl = slot.thumbUrl || "";
        if (!url && slot.file) {
          const up = await uploadToSpace(slot.file);
          url = up.url;
          thumbUrl = up.thumbUrl || "";
        }
        if (!url) {
          if (!slot.file) throw new Error(`参考素材「${slot.title}」没有图片地址，无法送给 Muse`);
          throw new Error(`参考素材「${slot.title}」上传失败，未能存进画布`);
        }
        const refNode = blankNode("image", x, origin.y, {
          title: `${slot.title} · ${stamp}`.slice(0, 40),
          content: slot.prompt,
          mediaUrl: url,
          thumbUrl,
          status: "done",
          aspect: "3:4",
          asset: true,
          genKind: "image",
          genModel: MUSE_IMAGE2_MODEL_ID,
        });
        refNodes.push(refNode);
        x += nodeW(refNode) + 120;
      }
      if (!refNodes.length) {
        throw new Error("参考素材没有成功准备好（检查上传网络再试）");
      }
      const targetNode = blankNode("image", x, origin.y, {
        title: `${req.title} · ${stamp}`.slice(0, 40),
        content: req.prompt,
        aspect: req.aspect,
        genKind: "image",
        genModel: MUSE_IMAGE2_MODEL_ID,
        count: 1,
      });
      const edges = refNodes.map((r) => ({ id: uid(), from: r.id, to: targetNode.id }));
      addNodes([...refNodes, targetNode], edges, true);
      setSelectedIds([targetNode.id]);
      window.setTimeout(() => locateNodeRef.current?.(targetNode), 80);
      let composeStarted = true;
      await withGenerateGate(
        1,
        "生成前确认",
        `将用 Muse Image 2（muse-image-2.0）生成「${req.title}」，附 ${refNodes.length} 张参考图。确认开始？`,
        async () => {
          composeStarted = await handleGenerate(targetNode, refNodes);
        },
      );
      if (!composeStarted) {
        throw new Error("参考图没能真实附带发送，本次合成已取消（看上方错误提示）");
      }
      showToast(
        req.mode === "three-view"
          ? "同款三视图已送入画布并开始生成（Muse Image 2）"
          : "自由组合合成已送入画布并开始生成（Muse Image 2）",
      );
    },
    [addNodes, handleGenerate, showToast, toolChainOrigin, uploadToSpace, withGenerateGate],
  );

  // 电商工坊 (2026-12-20 全面优化）: two input modes, one chain.
  // 多参模式 — up to 9 reference photos tagged 主图/细节/场景，
  // ALL of them wired into and fed to every generation （主图锁
  // 整体外观、细节锁材质做工、场景只作氛围）. 纯文字模式 — no
  // photo: the written 外观描述 generates a 商品定版图 first and
  // every output embeds the same appearance spec, so 白底/场景/
  // 套图/详情页 all show the same product. Clicking 生成 builds
  // the chain, auto-closes the toolbox dialog and locates the
  // new nodes — the popup never needs a manual close.
  const runCommerce = useCallback(
    async (refs: CommerceRefImage[], options: CommerceOptions) => {
      const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const points = options.sellingPoints
        .split(/\n|；|;/)
        .map((p) => p.trim())
        .filter(Boolean);
      const desc = options.productDesc.trim();
      const textMode = refs.length === 0;
      // 尺寸自己选： per-output aspect from the panel, with a
      // layout step tall enough for that aspect's card.
      const aspectOf = (key: keyof typeof options.aspects) => options.aspects[key];
      const stepFor = (aspect: string) =>
        aspect === "9:16"
          ? 580
          : aspect === "3:4" || aspect === "4:5"
            ? 550
            : aspect === "1:1"
              ? 510
              : aspect === "4:3"
                ? 440
                : 400;
      const priceLine = options.price
        ? `到手价：${options.price} 元（价格锚点，文案可提，不要编造原价/折扣）`
        : "价格：没定，文案不要编造价格和折扣";

      // Upload every reference photo before touching the canvas:
      // a failed upload throws with the dialog still open, so the
      // filled form is never lost.
      const roleOrder: Record<CommerceRefRole, number> = { main: 0, detail: 1, scene: 2 };
      const roleLabel: Record<CommerceRefRole, string> = {
        main: "主图",
        detail: "细节",
        scene: "场景",
      };
      const roleDuty: Record<CommerceRefRole, string> = {
        main: "锁定商品整体款式、配色、材质与 Logo",
        detail: "锁定材质、做工与接口等细节",
        scene: "只参考使用场景与氛围，商品外观仍以主图为准",
      };
      const sortedRefs = [...refs].sort((a, b) => roleOrder[a.role] - roleOrder[b.role]);
      const uploaded = await Promise.all(
        sortedRefs.map(async (ref) => ({ ref, ...(await uploadToSpace(ref.file)) })),
      );

      const origin = toolChainOrigin();
      // Reference photos in a compact grid (1 col for a single
      // photo, 2 cols for multi-reference) left of the outputs.
      const refCols = uploaded.length <= 1 ? 1 : 2;
      const cellW = 340;
      const cellH = 500;
      const counters: Record<CommerceRefRole, number> = { main: 0, detail: 0, scene: 0 };
      const refNodes = uploaded.map(({ ref, url, thumbUrl }, i) => {
        counters[ref.role] += 1;
        const sameRole = uploaded.filter((u) => u.ref.role === ref.role).length;
        const suffix = sameRole > 1 ? `${counters[ref.role]}` : "";
        return blankNode(
          "image",
          origin.x + (i % refCols) * cellW,
          origin.y + Math.floor(i / refCols) * cellH,
          {
            title: `商品参考·${roleLabel[ref.role]}${suffix}·${options.productName.slice(0, 12)}`,
            content: [
              `用户上传的商品参考图（${roleLabel[ref.role]}）：${options.productName}。${roleDuty[ref.role]}。`,
              `下游所有电商产出都以全部 ${uploaded.length} 张参考图多参锁定外观，一张都不能漏。`,
              desc && ref.role === "main" ? `外观补充描述：${desc}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
            mediaUrl: url,
            thumbUrl,
            status: "done",
            aspect: "1:1",
            asset: true,
          },
        );
      });
      const refRows = Math.max(1, Math.ceil(refNodes.length / refCols));

      // 纯文字模式： the 定版图 is generated from the written spec
      // and becomes the appearance anchor for the whole set.
      const anchorNode = textMode
        ? blankNode("image", origin.x, origin.y, {
            title: `商品定版图·${options.productName.slice(0, 12)}·${stamp}`,
            aspect: aspectOf("anchor"),
            asset: true,
            content: [
              `${options.productName} 商品定版图（纯文字生成，没有实拍图）：严格按外观设定画出这件商品——${desc}。`,
              "纯白背景，商品居中占画面约 80%，完整不裁切，45 度角能看清整体款式与关键细节，光线均匀、色彩真实，底部一道柔和自然投影。",
              "这是全套电商素材的定版基准：款式、配色、材质、细节以这张为准，下游白底图/场景图/主图套图/详情页长图都生成同一件商品。画面里不要文字、不要水印、不要人物和道具；外观设定里没写的 Logo、图案、配件不要自己加。",
            ].join("\n"),
          })
        : null;
      const lockNodes = anchorNode ? [anchorNode] : refNodes;

      const briefNode = blankNode(
        "text",
        origin.x,
        origin.y + (textMode ? cellH : refRows * cellH),
        {
          title: `商品信息·${stamp}`,
          content: [
            `商品：${options.productName}`,
            `主推平台：${options.platform}`,
            priceLine,
            textMode
              ? `外观设定（纯文字定版依据，所有产出按此生成同一件商品）：${desc}`
              : desc
                ? `外观补充描述：${desc}`
                : "",
            "核心卖点：",
            ...points.map((p, i) => `${i + 1}. ${p}`),
            options.autoDrafted
              ? "注：核心卖点/外观为按商品名称自动补全的草稿（通用卖点），请核对与实物一致再上架。"
              : "",
            "文案口径：卖点只写上面这些，不要编造功效、销量、评价和资质；平台违禁词（最/第一/国家级等绝对化用语）不要用。",
          ]
            .filter(Boolean)
            .join("\n"),
          status: "done",
        },
      );

      const lockLine = () =>
        textMode
          ? `商品外观严格按外观设定生成同一件商品（纯文字模式，没有实拍图）：${desc}。所有产出必须是同一款式、同一配色、同一材质与细节，只换背景/场景/版式；设定里没写的 Logo、图案、配件不要自己加，不要出现其他品牌。`
          : `商品外观多参锁定（共 ${refNodes.length} 张参考图，生成时全部真实传入、一张不能漏）：${refNodes
              .map((n) => {
                const role: CommerceRefRole = n.title.includes("·细节")
                  ? "detail"
                  : n.title.includes("·场景")
                    ? "scene"
                    : "main";
                return `@${n.title} ${roleDuty[role]}`;
              })
              .join("；")}。款式、配色、材质、Logo 与细节一模一样，只换背景/场景/版式，不要改款、不要多加配件、不要出现其他品牌。${
              desc ? `外观补充描述：${desc}。` : ""
            }`;

      const colX = origin.x + (textMode ? 1 : refCols) * cellW + 100;
      const outNodes: CanvasNode[] = [];
      const outEdges: Array<{ id: string; from: string; to: string }> = anchorNode
        ? [{ id: uid(), from: briefNode.id, to: anchorNode.id }]
        : [];
      const genQueue: Array<{ node: CanvasNode; refs: CanvasNode[] }> = anchorNode
        ? [{ node: anchorNode, refs: [briefNode] }]
        : [];
      let cursorY = origin.y;
      const place = (node: CanvasNode, step: number) => {
        outNodes.push(node);
        outEdges.push(
          ...lockNodes.map((n) => ({ id: uid(), from: n.id, to: node.id })),
          { id: uid(), from: briefNode.id, to: node.id },
        );
        cursorY += step;
        return node;
      };
      for (const meta of COMMERCE_OUTPUT_META) {
        if (!options.outputs.includes(meta.key)) continue;
        if (meta.key === "white") {
          const node = place(
            blankNode("image", colX, cursorY, {
              title: `白底图·${stamp}`,
              aspect: aspectOf("white"),
              content: [
                `${options.productName} 电商白底主图：纯白背景（#FFFFFF），商品居中占画面约 80%，完整不裁切，底部一道柔和自然投影，光线均匀无色偏，边缘干净无抠图毛边。`,
                lockLine(),
                "画面里不要文字、不要水印、不要道具、不要人物，符合平台白底图上架规范。",
              ].join("\n"),
            }),
            stepFor(aspectOf("white")),
          );
          genQueue.push({ node, refs: [...lockNodes, briefNode] });
        } else if (meta.key === "scene") {
          const node = place(
            blankNode("image", colX, cursorY, {
              title: `场景图·${stamp}`,
              aspect: aspectOf("scene"),
              content: [
                `${options.productName} 生活化场景图（${options.platform} 风格）：把商品放进真实使用场景里，环境干净明亮、生活气息强，商品是画面绝对主体、清晰锐利，氛围衬托卖点：${points.join("；")}。`,
                lockLine(),
                "自然光、真实手机/相机拍摄质感，不要影棚感，不要文字水印。",
              ].join("\n"),
            }),
            stepFor(aspectOf("scene")),
          );
          genQueue.push({ node, refs: [...lockNodes, briefNode] });
        } else if (meta.key === "mainset") {
          const node = place(
            blankNode("image", colX, cursorY, {
              title: `主图套图·${stamp}`,
              aspect: aspectOf("mainset"),
              count: 5,
              content: [
                `${options.productName} 电商主图套图共 5 张，同一商品、同一套配色与光线、版式风格统一，每张一个主题：`,
                `①卖点主图：商品大特写 + 一句核心卖点大字「${points[0] ?? options.productName}」；②场景图：真实使用场景；③细节特写：材质/做工近景；④对比图：使用前后或与普通款对比（只比真实差异，不贬低具体品牌）；⑤规格图：尺寸/容量/适用人群信息排版。`,
                lockLine(),
                "图上文字简短准确、字号大而清楚，不要错别字，不要水印。",
              ].join("\n"),
            }),
            stepFor(aspectOf("mainset")),
          );
          genQueue.push({ node, refs: [...lockNodes, briefNode] });
        } else if (meta.key === "detail") {
          const node = place(
            blankNode("image", colX, cursorY, {
              title: `详情页长图·${stamp}`,
              aspect: aspectOf("detail"),
              content: [
                `${options.productName} 电商详情页长图（${options.platform}，画幅 ${aspectOf("detail")}），从上到下分节排版：`,
                `①头图区：商品大图 + 商品名「${options.productName}」+ 核心卖点一句；②痛点区：没用它时的麻烦（画面+短句）；③卖点图解区：逐条图解卖点——${points.join("；")}；④细节特写区：材质做工近景；⑤规格参数区：尺寸/材质/适用人群表格感排版；⑥场景收尾区：使用场景 + 行动号召${options.price ? `（到手价 ${options.price} 元）` : ""}。`,
                lockLine(),
                "整图版式统一、留白舒服、文字简短准确无错别字；卖点只写商品信息里有的，不要编造功效和参数。",
              ].join("\n"),
            }),
            stepFor(aspectOf("detail")),
          );
          genQueue.push({ node, refs: [...lockNodes, briefNode] });
        } else if (meta.key === "model") {
          const node = place(
            blankNode("image", colX, cursorY, {
              title: `模特展示·${stamp}`,
              aspect: aspectOf("model"),
              content: [
                `${options.productName} ${options.modelStyle}展示图（${options.platform} 风格）：真人自然展示商品，姿态放松、表情自然，商品清晰完整、是画面主体，场景干净明亮衬托卖点：${points.join("；")}。`,
                lockLine(),
                "真实拍摄质感，保留皮肤纹理，禁塑料磨皮；不要文字水印，不要复刻任何真人长相。",
              ].join("\n"),
            }),
            stepFor(aspectOf("model")),
          );
          genQueue.push({ node, refs: [...lockNodes, briefNode] });
        } else if (meta.key === "video") {
          const scriptNode = blankNode("script", colX, cursorY, {
            title: `带货脚本·${stamp}`,
            aspect: aspectOf("video"),
            content: [
              `为「${options.productName}」写 15 秒带货短视频口播分镜（${options.platform}，画幅 ${aspectOf("video")}），拆成分镜表：镜号/时长/景别/画面提示词/口播台词。`,
              `结构：0-3s 痛点钩子（一句话戳中人）→ 3-8s 商品展示+上手演示 → 8-12s 核心卖点逐条（${points.join("；")}）→ 12-15s ${options.price ? `价格锚点（到手价 ${options.price} 元）+` : ""}行动号召（点购物车/进直播间）。`,
              `台词口语化、像真人安利，不要念广告腔；卖点只写商品信息里的，不要编造功效销量；画面提示词写清商品外观锁定（${
                textMode
                  ? `按外观设定生成同一件商品：${desc}`
                  : `${lockNodes.map((n) => `@${n.title}`).join("、")} 多参参考`
              }）。`,
            ].join("\n"),
          });
          place(scriptNode, 0);
          const videoNode = blankNode("video", colX + nodeW(scriptNode) + 140, cursorY, {
            title: `带货短视频·${stamp}`,
            aspect: aspectOf("video"),
            duration: 15,
            content: [
              `${options.productName} 15 秒带货短视频（${options.platform} UGC 安利风，画幅 ${aspectOf("video")}）：真人手持/使用商品对镜头口播，节奏明快。`,
              `口播要点：先痛点钩子，再展示商品，逐条说卖点——${points.join("；")}，${options.price ? `最后报到手价 ${options.price} 元并号召点购物车` : "最后号召点购物车/进直播间"}。台词以 @${scriptNode.title} 脚本为准。`,
              lockLine(),
              "手机直出质感、自然光、真实皮肤纹理；商品全程清晰露出，不要字幕水印，不要其他品牌露出。",
            ].join("\n"),
          });
          outNodes.push(videoNode);
          outEdges.push(
            ...lockNodes.map((n) => ({ id: uid(), from: n.id, to: videoNode.id })),
            { id: uid(), from: scriptNode.id, to: videoNode.id },
          );
          cursorY += Math.max(560, stepFor(aspectOf("video")));
          genQueue.push(
            { node: scriptNode, refs: [...lockNodes, briefNode] },
            { node: videoNode, refs: [...lockNodes, scriptNode] },
          );
        } else if (meta.key === "livetitles") {
          const node = place(
            blankNode("text", colX, cursorY, {
              title: `直播切片标题·${stamp}`,
              content: [
                `为「${options.productName}」（${options.platform} 直播带货）写直播切片文案包，分节输出：`,
                `①切片标题 10 个：每个 ≤20 字，带钩子（痛点/反差/价格/场景），逐个编号，卖点只用这些——${points.join("；")}${options.price ? `；到手价 ${options.price} 元可写进标题` : ""}。`,
                "②封面大字 5 组：每组主标题（≤8 字）+ 副标题（≤12 字）。",
                "③开场留人话术 3 句、憋单话术 2 句、逼单话术 2 句：口语化、像真人主播，不要绝对化违禁词（最/第一/国家级），不要编造库存和销量。",
                "④话题标签 8 个：品类词+场景词+人群词。",
              ].join("\n"),
            }),
            380,
          );
          genQueue.push({ node, refs: [...lockNodes, briefNode] });
        }
      }
      addNodes([...lockNodes, briefNode, ...outNodes], outEdges, false);
      const firstOut = outNodes[0];
      if (firstOut) setSelectedIds([firstOut.id]);
      // 自动关弹窗 + 定位节点： the chain is on the canvas, so
      // close the toolbox right away and fly to the new nodes;
      // the generate-confirm (when the permission asks for one)
      // then appears over the canvas, not over the form.
      setPowerToolsKind(null);
      const locateTarget = lockNodes[0] ?? briefNode;
      window.setTimeout(() => locateNodeRef.current?.(locateTarget), 80);
      const labels = COMMERCE_OUTPUT_META.filter((m) =>
        options.outputs.includes(m.key),
      ).map((m) => m.label);
      try {
        await withGenerateGate(
          genQueue.length,
          "生成前确认",
          `将开始电商素材包生成：${textMode ? "商品定版图（纯文字）+" : ""}${labels.join("、")}，共 ${genQueue.length} 个生成任务（${
            textMode
              ? "按外观描述生成同一件商品"
              : `${refNodes.length} 张参考图多参锁定外观`
          }）。确认开始？`,
          async () => {
            for (const item of genQueue) {
              await handleGenerate(item.node, item.refs);
            }
          },
        );
      } catch {
        showToast("已建好电商节点链并定位，生成已取消：想生成时点节点上的「立即生成」就行");
        return;
      }
      showToast(
        `电商素材包已开始：${labels.join("、")}好了会自动填回节点${
          textMode ? "（纯文字定版）" : `（${refNodes.length} 张参考图多参）`
        }`,
      );
    },
    [addNodes, handleGenerate, showToast, toolChainOrigin, uploadToSpace, withGenerateGate],
  );
  // 电商大师 (masters.tsx): five modes on one product brief —
  // 套图 (composition 营销/细节/卖点/场景/人物， default 1/2/2/2/2=9,
  // each its own node + generation), 主图视频 (script + video),
  // 主图优化 （发散/稳定/混合 1-4 variants on the uploaded main
  // image), 详情图， 白底图 (subject-ratio slider). Multi-reference
  // lock and pure-text 定版图 work exactly like 电商工坊； clicking
  // 开始生成 builds the chain, auto-closes the panel and locates
  // the new nodes.
  const runEcommerceMaster = useCallback(
    async (refs: CommerceRefImage[], options: EcommerceMasterOptions) => {
      const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const points = options.sellingPoints
        .split(/\n|；|;/)
        .map((p) => p.trim())
        .filter(Boolean);
      const desc = options.productDesc.trim();
      const textMode = refs.length === 0;
      const stepFor = (aspect: string) =>
        aspect === "9:16"
          ? 580
          : aspect === "3:4" || aspect === "4:5"
            ? 550
            : aspect === "1:1"
              ? 510
              : aspect === "4:3"
                ? 440
                : 400;
      const priceLine = options.price
        ? `到手价：${options.price} 元（价格锚点，文案可提，不要编造原价/折扣）`
        : "价格：没定，文案不要编造价格和折扣";
      const modeLabel =
        options.mode === "suite"
          ? "套图"
          : options.mode === "mainvideo"
            ? "主图视频"
            : options.mode === "optimize"
              ? "主图优化"
              : options.mode === "detail"
                ? "详情图"
                : "白底图";

      const roleOrder: Record<CommerceRefRole, number> = { main: 0, detail: 1, scene: 2 };
      const roleLabel: Record<CommerceRefRole, string> = {
        main: "主图",
        detail: "细节",
        scene: "场景",
      };
      const roleDuty: Record<CommerceRefRole, string> = {
        main: "锁定商品整体款式、配色、材质与 Logo",
        detail: "锁定材质、做工与接口等细节",
        scene: "只参考使用场景与氛围，商品外观仍以主图为准",
      };
      const sortedRefs = [...refs].sort((a, b) => roleOrder[a.role] - roleOrder[b.role]);
      const uploaded = await Promise.all(
        sortedRefs.map(async (ref) => ({ ref, ...(await uploadToSpace(ref.file)) })),
      );

      const origin = toolChainOrigin();
      const refCols = uploaded.length <= 1 ? 1 : 2;
      const cellW = 340;
      const cellH = 500;
      const counters: Record<CommerceRefRole, number> = { main: 0, detail: 0, scene: 0 };
      const refNodes = uploaded.map(({ ref, url, thumbUrl }, i) => {
        counters[ref.role] += 1;
        const sameRole = uploaded.filter((u) => u.ref.role === ref.role).length;
        const suffix = sameRole > 1 ? `${counters[ref.role]}` : "";
        return blankNode(
          "image",
          origin.x + (i % refCols) * cellW,
          origin.y + Math.floor(i / refCols) * cellH,
          {
            title: `商品参考·${roleLabel[ref.role]}${suffix}·${options.productName.slice(0, 12)}`,
            content: [
              `用户上传的商品参考图（${roleLabel[ref.role]}）：${options.productName}。${roleDuty[ref.role]}。`,
              `下游所有电商大师产出都以全部 ${uploaded.length} 张参考图多参锁定外观，一张都不能漏。`,
              desc && ref.role === "main" ? `外观补充描述：${desc}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
            mediaUrl: url,
            thumbUrl,
            status: "done",
            aspect: "1:1",
            asset: true,
          },
        );
      });
      const refRows = Math.max(1, Math.ceil(refNodes.length / refCols));

      const anchorNode = textMode
        ? blankNode("image", origin.x, origin.y, {
            title: `商品定版图·${options.productName.slice(0, 12)}·${stamp}`,
            aspect: options.aspect,
            asset: true,
            content: [
              `${options.productName} 商品定版图（纯文字生成，没有实拍图）：严格按外观设定画出这件商品——${desc}。`,
              "纯白背景，商品居中占画面约 80%，完整不裁切，45 度角能看清整体款式与关键细节，光线均匀、色彩真实，底部一道柔和自然投影。",
              "这是电商大师全套素材的定版基准：款式、配色、材质、细节以这张为准，下游所有产出都生成同一件商品。画面里不要文字、不要水印、不要人物和道具；外观设定里没写的 Logo、图案、配件不要自己加。",
            ].join("\n"),
          })
        : null;
      const lockNodes = anchorNode ? [anchorNode] : refNodes;

      const suiteTotal = SUITE_PART_META.reduce((sum, part) => sum + options.suite[part.key], 0);
      const briefNode = blankNode(
        "text",
        origin.x,
        origin.y + (textMode ? cellH : refRows * cellH),
        {
          title: `商品信息·电商大师${modeLabel}·${stamp}`,
          content: [
            `商品：${options.productName}`,
            `电商大师模式：${modeLabel}（比例 ${options.aspect}）`,
            options.mode === "suite"
              ? `套图构成：${SUITE_PART_META.map((part) => `${part.label}${options.suite[part.key]}`).join("·")}，共 ${suiteTotal} 张`
              : options.mode === "optimize"
                ? `优化策略：${options.optimizeStrategy === "diverge" ? "发散" : options.optimizeStrategy === "stable" ? "稳定" : "混合"}，${options.optimizeCount} 张`
                : options.mode === "white"
                  ? `白底图主体占比：${options.whiteRatio}%`
                  : options.mode === "mainvideo"
                    ? `主图视频时长：${options.videoDuration} 秒`
                    : "",
            `主推平台：${options.platform}`,
            priceLine,
            textMode
              ? `外观设定（纯文字定版依据，所有产出按此生成同一件商品）：${desc}`
              : desc
                ? `外观补充描述：${desc}`
                : "",
            "核心卖点：",
            ...points.map((p, i) => `${i + 1}. ${p}`),
            options.autoDrafted
              ? "注：核心卖点/外观为按商品名称自动补全的草稿（通用卖点），请核对与实物一致再上架。"
              : "",
            "文案口径：卖点只写上面这些，不要编造功效、销量、评价和资质；平台违禁词（最/第一/国家级等绝对化用语）不要用。",
          ]
            .filter(Boolean)
            .join("\n"),
          status: "done",
        },
      );

      const lockLine = () =>
        textMode
          ? `商品外观严格按外观设定生成同一件商品（纯文字模式，没有实拍图）：${desc}。所有产出必须是同一款式、同一配色、同一材质与细节，只换背景/场景/版式；设定里没写的 Logo、图案、配件不要自己加，不要出现其他品牌。`
          : `商品外观多参锁定（共 ${refNodes.length} 张参考图，生成时全部真实传入、一张不能漏）：${refNodes
              .map((n) => {
                const role: CommerceRefRole = n.title.includes("·细节")
                  ? "detail"
                  : n.title.includes("·场景")
                    ? "scene"
                    : "main";
                return `@${n.title} ${roleDuty[role]}`;
              })
              .join("；")}。款式、配色、材质、Logo 与细节一模一样，只换背景/场景/版式，不要改款、不要多加配件、不要出现其他品牌。${
              desc ? `外观补充描述：${desc}。` : ""
            }`;

      const colX = origin.x + (textMode ? 1 : refCols) * cellW + 100;
      const outNodes: CanvasNode[] = [];
      const outEdges: Array<{ id: string; from: string; to: string }> = anchorNode
        ? [{ id: uid(), from: briefNode.id, to: anchorNode.id }]
        : [];
      const genQueue: Array<{ node: CanvasNode; refs: CanvasNode[] }> = anchorNode
        ? [{ node: anchorNode, refs: [briefNode] }]
        : [];
      const place = (node: CanvasNode) => {
        outNodes.push(node);
        outEdges.push(
          ...lockNodes.map((n) => ({ id: uid(), from: n.id, to: node.id })),
          { id: uid(), from: briefNode.id, to: node.id },
        );
        genQueue.push({ node, refs: [...lockNodes, briefNode] });
        return node;
      };

      if (options.mode === "suite") {
        // One column per part so the 9-image composition reads at a
        // glance: 营销 | 细节 | 卖点 | 场景 | 人物.
        const partPrompt: Record<SuitePart, (index: number) => string> = {
          marketing: () =>
            `${options.productName} 电商营销头图（${options.platform}，画幅 ${options.aspect}）：海报感构图，商品大特写占画面主体，活动氛围背景（与商品配色协调的渐变/场景虚化），一句核心卖点大字「${points[0] ?? options.productName}」排在上方或侧边，字号大而清楚${options.price ? `，到手价 ${options.price} 元做价格角标` : ""}。`,
          detail: (index) =>
            `${options.productName} 细节特写图 ${index + 1}（画幅 ${options.aspect}）：微距近景拍材质纹理/做工/接口/关键结构，浅景深，商品局部占满画面，旁边一句小字标注这个细节的卖点（从核心卖点里选对应的一条：${points.join("；")}），光线把质感打出来。`,
          selling: (index) =>
            `${options.productName} 卖点图解图 ${index + 1}（画幅 ${options.aspect}）：只讲一条卖点「${points[index % Math.max(1, points.length)] ?? options.productName}」，商品主体 + 图解元素（标注线/对比小图/图标感排版）把这条卖点讲明白，标题大字就是这条卖点，版式干净留白舒服。`,
          scene: (index) =>
            `${options.productName} 场景图 ${index + 1}（${options.platform} 风格，画幅 ${options.aspect}）：把商品放进真实使用场景里${index > 0 ? "（换一个与上一张不同的场景/角度）" : ""}，环境干净明亮、生活气息强，商品是画面绝对主体、清晰锐利，氛围衬托卖点：${points.join("；")}。自然光、真实拍摄质感，不要文字水印。`,
          person: (index) =>
            `${options.productName} 人物展示图 ${index + 1}（${options.platform} 风格，画幅 ${options.aspect}）：真人${index % 2 === 0 ? "上身/使用" : "手持"}自然展示商品，姿态放松、表情自然，商品清晰完整、是画面主体，场景干净明亮衬托卖点：${points.join("；")}。真实拍摄质感，保留皮肤纹理，禁塑料磨皮；不要文字水印，不要复刻任何真人长相。`,
        };
        let partCol = 0;
        for (const part of SUITE_PART_META) {
          const count = options.suite[part.key];
          if (count <= 0) continue;
          for (let i = 0; i < count; i += 1) {
            place(
              blankNode("image", colX + partCol * cellW, origin.y + i * stepFor(options.aspect), {
                title: `${part.label}${count > 1 ? i + 1 : ""}·${stamp}`,
                aspect: options.aspect,
                content: [
                  partPrompt[part.key](i),
                  lockLine(),
                  "全套套图统一配色与光线、版式风格一致；图上文字简短准确、不要错别字、不要水印；卖点只写商品信息里有的，不要编造功效和参数。",
                ].join("\n"),
              }),
            );
          }
          partCol += 1;
        }
      } else if (options.mode === "mainvideo") {
        const scriptNode = blankNode("script", colX, origin.y, {
          title: `主图视频脚本·${stamp}`,
          aspect: options.aspect,
          content: [
            `为「${options.productName}」写 ${options.videoDuration} 秒电商主图视频分镜（${options.platform}，画幅 ${options.aspect}），拆成分镜表：镜号/时长/景别/画面提示词/口播台词。`,
            `结构：0-3s 商品大特写+核心卖点钩子 → 中段上手演示+卖点逐条（${points.join("；")}）→ 结尾商品定格+${options.price ? `到手价 ${options.price} 元+` : ""}行动号召。主图视频没有真人口播也可以，用画面字幕感文案推进。`,
            `画面提示词写清商品外观锁定（${
              textMode
                ? `按外观设定生成同一件商品：${desc}`
                : `${lockNodes.map((n) => `@${n.title}`).join("、")} 多参参考`
            }），商品全程清晰露出、不变形不换款。`,
          ].join("\n"),
        });
        place(scriptNode);
        const videoNode = blankNode("video", colX + nodeW(scriptNode) + 140, origin.y, {
          title: `主图视频·${stamp}`,
          aspect: options.aspect,
          duration: options.videoDuration,
          content: [
            `${options.productName} ${options.videoDuration} 秒电商主图视频（${options.platform}，画幅 ${options.aspect}）：开场商品大特写推镜，中段上手演示与场景切换逐条展示卖点——${points.join("；")}，结尾商品定格${options.price ? `并露出到手价 ${options.price} 元` : ""}。分镜以 @${scriptNode.title} 脚本为准。`,
            lockLine(),
            "画面明亮干净、节奏明快，商品全程清晰完整不裁切；不要水印，不要其他品牌露出，图上文字简短准确无错别字。",
          ].join("\n"),
        });
        outNodes.push(videoNode);
        outEdges.push(
          ...lockNodes.map((n) => ({ id: uid(), from: n.id, to: videoNode.id })),
          { id: uid(), from: scriptNode.id, to: videoNode.id },
        );
        genQueue.push({ node: videoNode, refs: [...lockNodes, scriptNode] });
      } else if (options.mode === "optimize") {
        const strategyLine = (index: number) => {
          const diverge =
            "发散优化：大胆换构图/配色/背景场景探索新版式（换角度、换氛围、换排版层级），但商品本身一模一样；目标是点击率更高的新主图。";
          const stable =
            "稳定优化：保留原主图构图与背景，只修光影、清晰度、主体占比和卖点文字层级，让主体更突出、卖点一眼看清，不换版式。";
          if (options.optimizeStrategy === "diverge") return diverge;
          if (options.optimizeStrategy === "stable") return stable;
          return index % 2 === 0 ? stable : diverge;
        };
        for (let i = 0; i < options.optimizeCount; i += 1) {
          place(
            blankNode("image", colX + i * cellW, origin.y, {
              title: `主图优化${options.optimizeCount > 1 ? i + 1 : ""}·${stamp}`,
              aspect: options.aspect,
              content: [
                `${options.productName} 电商主图优化版 ${i + 1}（${options.platform}，画幅 ${options.aspect}）：先真实查看参考主图，诊断主体占比/卖点可见度/配色对比/文字层级/背景干扰，再按策略改。`,
                strategyLine(i),
                `核心卖点大字只用这一句「${points[0] ?? options.productName}」，字号大、对比强、缩略图尺寸也读得清${options.price ? `；到手价 ${options.price} 元可做价格角标` : ""}。`,
                lockLine(),
                "图上文字简短准确、不要错别字、不要水印；卖点只写商品信息里有的，不要编造功效和参数。",
              ].join("\n"),
            }),
          );
        }
      } else if (options.mode === "detail") {
        place(
          blankNode("image", colX, origin.y, {
            title: `详情图·${stamp}`,
            aspect: options.aspect,
            content: [
              `${options.productName} 电商详情页长图（${options.platform}，画幅 ${options.aspect}），从上到下分节排版：`,
              `①头图区：商品大图 + 商品名「${options.productName}」+ 核心卖点一句；②痛点区：没用它时的麻烦（画面+短句）；③卖点图解区：逐条图解卖点——${points.join("；")}；④细节特写区：材质做工近景；⑤规格参数区：尺寸/材质/适用人群表格感排版（没给的参数标待填，不编造）；⑥场景收尾区：使用场景 + 行动号召${options.price ? `（到手价 ${options.price} 元）` : ""}。`,
              lockLine(),
              "整图版式统一、留白舒服、文字简短准确无错别字；卖点只写商品信息里有的，不要编造功效和参数。",
            ].join("\n"),
          }),
        );
      } else {
        place(
          blankNode("image", colX, origin.y, {
            title: `白底图·${stamp}`,
            aspect: options.aspect,
            content: [
              `${options.productName} 电商白底主图（画幅 ${options.aspect}）：纯白背景（#FFFFFF），商品居中占画面约 ${options.whiteRatio}%，完整不裁切，底部一道柔和自然投影，光线均匀无色偏，边缘干净无抠图毛边。`,
              lockLine(),
              "画面里不要文字、不要水印、不要道具、不要人物，符合平台白底图上架规范。",
            ].join("\n"),
          }),
        );
      }

      addNodes([...lockNodes, briefNode, ...outNodes], outEdges, false);
      const firstOut = outNodes[0];
      if (firstOut) setSelectedIds([firstOut.id]);
      setEcommerceMasterOpen(false);
      const locateTarget = lockNodes[0] ?? briefNode;
      window.setTimeout(() => locateNodeRef.current?.(locateTarget), 80);
      try {
        await withGenerateGate(
          genQueue.length,
          "生成前确认",
          `将开始电商大师${modeLabel}生成，共 ${genQueue.length} 个生成任务（${
            textMode
              ? "按外观描述生成同一件商品"
              : `${refNodes.length} 张参考图多参锁定外观`
          }）。确认开始？`,
          async () => {
            for (const item of genQueue) {
              await handleGenerate(item.node, item.refs);
            }
          },
        );
      } catch {
        showToast("已建好电商大师节点链并定位，生成已取消：想生成时点节点上的「立即生成」就行");
        return;
      }
      showToast(
        `电商大师${modeLabel}已开始：${genQueue.length} 个任务，好了会自动填回节点${
          textMode ? "（纯文字定版）" : `（${refNodes.length} 张参考图多参）`
        }`,
      );
    },
    [addNodes, handleGenerate, showToast, toolChainOrigin, uploadToSpace, withGenerateGate],
  );
  // 艺术字助手： category + exact wording + locked style (+ optional
  // reference image) → 文案与风格锁定 text node (+ 参考图 node) →
  // 艺术字成图 image node, enqueued for real right away; variants
  // land in the same node as 小样 to pick from.
  const runArtText = useCallback(
    async (file: File | null, options: ArtTextOptions) => {
      const meta = artTextCategoryMeta(options.category);
      const uploaded = file ? await uploadToSpace(file) : null;
      const origin = toolChainOrigin();
      const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const briefNode = blankNode("text", origin.x, origin.y, {
        title: `文案与风格锁定·${stamp}`,
        content: [
          `用途：${meta.label}（画幅 ${options.aspect}，${options.count} 版小样）`,
          `主标题（逐字锁定）：「${options.mainText}」`,
          options.subtitle ? `副标题（逐字锁定）：「${options.subtitle}」` : "副标题：无，不许自己编小字",
          `风格锁定「${options.style}」：${artTextStyleRecipe(options.style)}`,
          options.extra ? `补充要求：${options.extra}` : "",
          uploaded ? "参考图：锁定主体外观/配色/细节，只加艺术字与背景氛围" : "",
          "文案已确认：生成时逐字照用，无错别字、无多余文字、无水印；生成后自动逐字验字，错字自动修字/重生成、验不过不交付。不满意只重做成图节点，不改文案。",
        ].filter(Boolean).join("\n"),
        status: "done",
      });
      const refNode = uploaded
        ? blankNode("image", origin.x, origin.y + 430, {
            title: `艺术字参考图·${stamp}`,
            content: "用户上传的艺术字参考图：锁定主体外观、配色与关键细节，成图只按文案与风格锁定加字、换背景氛围。",
            mediaUrl: uploaded.url,
            thumbUrl: uploaded.thumbUrl,
            status: "done",
            aspect: options.aspect,
            asset: true,
          })
        : null;
      const artNode = blankNode("image", origin.x + nodeW(briefNode) + 140, origin.y, {
        title: `${meta.label}·${options.mainText.slice(0, 12)}·${stamp}`,
        content: buildArtTextPrompt(options, Boolean(uploaded)),
        aspect: options.aspect,
        count: options.count,
      });
      const refs = refNode ? [briefNode, refNode] : [briefNode];
      addNodes(
        refNode ? [briefNode, refNode, artNode] : [briefNode, artNode],
        refs.map((n) => ({ id: uid(), from: n.id, to: artNode.id })),
        false,
      );
      setSelectedIds([artNode.id]);
      window.setTimeout(() => locateNodeRef.current?.(artNode), 80);
      await withGenerateGate(
        1,
        "生成前确认",
        `将开始生成${meta.label}艺术字：「${options.mainText}」${options.subtitle ? ` / 「${options.subtitle}」` : ""}，风格锁定「${options.style}」，${options.aspect}，${options.count} 版小样。确认开始？`,
        async () => {
          await handleGenerate(artNode, refs);
        },
      );
      showToast(`${meta.label}艺术字已开始生成，${options.count} 版小样好了会自动填回节点`);
    },
    [addNodes, handleGenerate, showToast, toolChainOrigin, uploadToSpace, withGenerateGate],
  );

  // 锁头图批量 queue pump: at most 4 batch images generating at
  // once; the rest wait in line. Pause stops starting new ones
  // (in-flight ones finish), resume continues, cancel drops the
  // remaining queue. Progress pill mirrors the ref.
  const syncHeadLockBatch = useCallback(() => {
    const batch = headLockBatchRef.current;
    if (!batch) return;
    setHeadLockBatch({
      total: batch.total,
      finished: batch.finished,
      failed: batch.failed,
      active: batch.active.size,
      queued: batch.queue.length,
      paused: batch.paused,
    });
  }, []);

  const pumpHeadLockBatch = useCallback(() => {
    const batch = headLockBatchRef.current;
    if (!batch || batch.paused) return;
    while (batch.active.size < 4 && batch.queue.length) {
      const item = batch.queue.shift();
      if (!item) break;
      batch.active.set(item.node.id, "starting");
      void handleGenerate(item.node, [item.head]).then((ok) => {
        const current = headLockBatchRef.current;
        if (!current || ok) return;
        // Enqueue refused (locked/full): count it finished-failed
        // and keep the queue moving instead of stalling.
        if (current.active.delete(item.node.id)) {
          current.finished += 1;
          current.failed += 1;
          syncHeadLockBatch();
          pumpHeadLockBatch();
        }
      });
    }
    syncHeadLockBatch();
  }, [handleGenerate, syncHeadLockBatch]);

  // Batch completion is observed from node statuses (the same
  // poll that backfills results), so progress stays truthful
  // across pause/resume and per-node 停止生成.
  useEffect(() => {
    const batch = headLockBatchRef.current;
    if (!batch || !batch.active.size) return;
    let changed = false;
    for (const [nodeId, phase] of [...batch.active.entries()]) {
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) {
        batch.active.delete(nodeId);
        batch.finished += 1;
        changed = true;
      } else if (node.status === "generating") {
        if (phase !== "generating") {
          batch.active.set(nodeId, "generating");
          changed = true;
        }
      } else if (node.status === "done" || node.status === "failed") {
        batch.active.delete(nodeId);
        batch.finished += 1;
        if (node.status === "failed") batch.failed += 1;
        changed = true;
      } else if (node.status === "draft" && phase === "generating") {
        // User stopped this one mid-flight.
        batch.active.delete(nodeId);
        batch.finished += 1;
        changed = true;
      }
    }
    if (!changed) return;
    if (!batch.queue.length && !batch.active.size) {
      const { total, finished, failed } = batch;
      headLockBatchRef.current = null;
      setHeadLockBatch({ total, finished, failed, active: 0, queued: 0, paused: false });
      showToast(
        failed
          ? `锁头图批量完成 ${finished}/${total}，其中 ${failed} 张失败（节点上有原因，可单独重试）`
          : `锁头图批量全部完成 ${finished}/${total} 张，已按头图设计逐张回填`,
      );
      return;
    }
    syncHeadLockBatch();
    pumpHeadLockBatch();
  }, [nodes, pumpHeadLockBatch, showToast, syncHeadLockBatch]);

  // 锁头图批量： head image node （头图锁定， design template) + one
  // image node per wording line in a grid, each wired to the head
  // and generated from it as reference — only the text changes.
  // Max 100 lines; queued 4 at a time with pause/resume.
  const runArtTextBatch = useCallback(
    async (file: File, options: HeadLockOptions) => {
      const lines = options.lines.map((line) => line.trim()).filter(Boolean);
      if (!lines.length) throw new Error("先写要批量生成的文字，每行一条。");
      if (lines.length > HEAD_LOCK_MAX) {
        throw new Error(`一次最多批量 ${HEAD_LOCK_MAX} 张，你写了 ${lines.length} 行。`);
      }
      if (headLockBatchRef.current) {
        throw new Error("上一批锁头图批量还在跑，等它完成或在进度条上取消剩余，再开始新一批。");
      }
      if (stateRef.current.nodes.length + lines.length + 1 > 490) {
        throw new Error("这张画布节点快满了，换一张画布再批量生成。");
      }
      const uploaded = await uploadToSpace(file);
      const origin = toolChainOrigin();
      const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const headNode = blankNode("image", origin.x, origin.y, {
        title: `头图锁定·${stamp}`,
        content:
          "头图锁定：这张图是整批的设计模板——版式构图、背景、字体风格与材质、装饰元素、配色、光影、边框全部锁定。后面每张只换主标题文字，其它一律不变；头图上的旧文字不照抄。",
        mediaUrl: uploaded.url,
        thumbUrl: uploaded.thumbUrl,
        status: "done",
        aspect: options.aspect,
        asset: true,
      });
      const cols = Math.min(10, Math.max(2, Math.ceil(Math.sqrt(lines.length))));
      const gridX = origin.x + nodeW(headNode) + 180;
      const batchNodes = lines.map((line, i) =>
        blankNode("image", gridX + (i % cols) * 400, origin.y + Math.floor(i / cols) * 560, {
          title: `头图批量${i + 1}·${line.slice(0, 12)}·${stamp}`,
          content: buildHeadLockPrompt(line, options.subtitle, options.aspect, i, lines.length),
          aspect: options.aspect,
          count: 1,
        }),
      );
      addNodes(
        [headNode, ...batchNodes],
        batchNodes.map((n) => ({ id: uid(), from: headNode.id, to: n.id })),
        false,
      );
      setSelectedIds([headNode.id]);
      window.setTimeout(() => locateNodeRef.current?.(headNode), 80);
      await withGenerateGate(
        lines.length,
        "生成前确认",
        `将锁头图批量生成 ${lines.length} 张：全部按头图设计、只换文字，逐张验字。确认开始？`,
        async () => {
          headLockBatchRef.current = {
            queue: batchNodes.map((node) => ({ node, head: headNode })),
            active: new Map(),
            paused: false,
            total: lines.length,
            finished: 0,
            failed: 0,
          };
          syncHeadLockBatch();
          pumpHeadLockBatch();
        },
      );
      showToast(`锁头图批量开始：共 ${lines.length} 张，按头图设计逐张生成回填，可暂停/继续`);
    },
    [
      addNodes,
      pumpHeadLockBatch,
      showToast,
      syncHeadLockBatch,
      toolChainOrigin,
      uploadToSpace,
      withGenerateGate,
    ],
  );

  const runStyleReplica = useCallback(
    async (file: File, subject: string, aspect: PowerAspect) => {
      const { url, thumbUrl } = await uploadToSpace(file);
      const origin = toolChainOrigin();
      const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const refNode = blankNode("image", origin.x, origin.y, {
        title: `风格参考图·${stamp}`,
        content: "用户上传的风格参考图：复刻它的画风、配色、光线、构图与质感，主体按同风格生成节点换新。",
        mediaUrl: url,
        thumbUrl,
        status: "done",
        aspect,
        asset: true,
      });
      const analysisNode = blankNode("text", origin.x + nodeW(refNode) + 130, origin.y, {
        title: `风格分析·${stamp}`,
        content: [
          `分析上游 @${refNode.title} 这张参考图的风格，写成可直接复用的风格说明，分节写清：`,
          "①画风与媒介（写实/插画/3D/水墨等，笔触与质感）②配色（主色、辅色、饱和度与冷暖）③光线与氛围（光源方向、明暗、时间感）④构图与镜头（景别、视角、留白）⑤可复用提示词（一句能直接拼进生图提示词的风格句）。",
          "必须真实查看参考图再写，不要只看标题编造。",
        ].join("\n"),
      });
      const targetNode = blankNode(
        "image",
        origin.x + nodeW(refNode) + 130 + nodeW(analysisNode) + 130,
        origin.y,
        {
          title: `同风格生成·${stamp}`,
          content: `${subject}\n风格严格复刻 @${refNode.title} 的画风、配色、光线、构图与质感，只换主体与内容，不要照抄参考图的原主体。`,
          aspect,
        },
      );
      addNodes(
        [refNode, analysisNode, targetNode],
        [
          { id: uid(), from: refNode.id, to: analysisNode.id },
          { id: uid(), from: refNode.id, to: targetNode.id },
          { id: uid(), from: analysisNode.id, to: targetNode.id },
        ],
        false,
      );
      setSelectedIds([targetNode.id]);
      window.setTimeout(() => locateNodeRef.current?.(targetNode), 80);
      await withGenerateGate(
        2,
        "生成前确认",
        "将开始风格复刻：先分析参考图风格，再生成同风格图片（2 个生成任务）。确认开始？",
        async () => {
          await handleGenerate(analysisNode, [refNode]);
          await handleGenerate(targetNode, [refNode, analysisNode]);
        },
      );
      showToast("风格复刻已开始：风格分析与同风格图生成好会自动填回节点");
    },
    [addNodes, handleGenerate, showToast, toolChainOrigin, uploadToSpace, withGenerateGate],
  );

  // 对标反推： upload a benchmark video, build the node chain
  // 对标视频 → 剧情结构反推 / 剪辑逻辑反推 / 提示词模板 → 改编分镜脚本
  // and enqueue the three text analyses. The generating agent
  // downloads the real video, extracts frames and transcribes audio
  // (server text guide + benchmark-video role), so the analysis is
  // grounded in the actual clip, not its title. Only structure and
  // method are borrowed — characters/lines/scenes are rewritten.
  const runBenchmark = useCallback(
    async (file: File, options: BenchmarkOptions) => {
      const direction = options.direction;
      const { url, posterUrl } = await uploadToSpace(file);
      const productUpload = options.productFile
        ? await uploadToSpace(options.productFile)
        : null;
      const origin = toolChainOrigin();
      const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const directionLine = direction
        ? `改编方向：${direction}`
        : "改编方向：还没定，先把结构和方法拆清楚，改编时换人物、换台词、换场景。";
      const benchNode = blankNode("video", origin.x, origin.y + 260, {
        title: `对标视频·${stamp}`,
        content: [
          "用户上传的对标视频：下游三个反推节点会下载它抽帧+转写，拆剧情结构、剪辑逻辑和提示词模板。",
          directionLine,
        ].join("\n"),
        mediaUrl: url,
        posterUrl,
        status: "done",
        aspect: "9:16",
        asset: true,
        // 对标换品： the benchmark only lends scene/composition/
        // action — its product and person are never taken.
        refSemantics: options.swapProduct
          ? {
              product: false,
              person: false,
              scene: true,
              composition: true,
              action: true,
              weights: { product: 0, person: 0, scene: 80, composition: 90, action: 90 },
            }
          : undefined,
      });
      const colX = origin.x + nodeW(benchNode) + 140;
      const structureNode = blankNode("text", colX, origin.y, {
        title: `剧情结构反推·${stamp}`,
        content: [
          `反推上游 @${benchNode.title} 的剧情结构，必须真实下载视频抽帧看画面、转写台词后再写，时间点对得上真实时长。分节写清：`,
          "①一句话梗概与题材定位 ②开场钩子（前3秒靠什么留人，逐秒写）③逐段结构表（时间段 / 发生了什么 / 情绪走向 / 信息增量）④冲突与反转（埋点在哪、爆点在哪、间隔多久）⑤人物关系与动机 ⑥结尾钩子（为什么想看下一集/评论）⑦可借鉴的结构公式（一句能套用的骨架）与必须换掉的原片元素。",
          directionLine,
          "只拆结构，不逐字照抄原台词，不复刻原人物长相。",
        ].join("\n"),
      });
      const editingNode = blankNode("text", colX, origin.y + 300, {
        title: `剪辑逻辑反推·${stamp}`,
        content: [
          `反推上游 @${benchNode.title} 的剪辑逻辑，必须真实下载视频抽帧、按时间点逐镜看后再写。分节写清：`,
          "①镜头清单表（起止时间 / 景别 / 运镜 / 画面内容 / 转场方式）②节奏曲线（平均镜头时长、最快最慢段落、停顿与加速点）③景别与机位规律（特写给谁、什么时候切反应镜头）④声音设计（台词密度、音效点、配乐进出与情绪关系）⑤字幕与画面文字规律 ⑥可直接执行的剪辑参数（目标总时长、每镜时长范围、转场选择、精剪取舍原则）。",
          directionLine,
        ].join("\n"),
      });
      const templateNode = blankNode("text", colX, origin.y + 600, {
        title: `提示词模板·${stamp}`,
        content: [
          `把上游 @${benchNode.title} 反推成可复用的提示词模板，必须真实下载视频抽帧看画面后再写。分节给出可直接复制改变量的模板（变量用【】标出）：`,
          "①角色三视图模板 ②场景模板 ③分镜图模板（按原片景别/构图规律）④镜头视频模板（运镜/动作/节奏/时长）⑤配音台词模板（语气与句式节奏，台词内容换新）⑥封面模板（构图与标题位置）⑦负面约束（不要出现的原片人物、品牌、字幕样式）。",
          directionLine,
          "模板只借方法与节奏，主体、台词、场景全部按改编方向换新。",
        ].join("\n"),
      });
      const scriptNode = blankNode(
        "script",
        colX + nodeW(structureNode) + 140,
        origin.y + 260,
        {
          title: options.swapProduct
            ? `换品带货脚本·${stamp}`
            : `改编分镜脚本·${stamp}`,
          content: [
            options.swapProduct
              ? `对标换品：保留对标视频的钩子位置、反转节奏、构图和动作，只把商品换成「${options.productName || "我的商品"}」。卖点只用商品信息节点里用户给的，不编造功效销量。${direction ? `改编方向：${direction}。` : ""}`
              : direction
                ? `按对标结构改编：${direction}。`
                : "按对标结构改编：人物、台词、场景全部换新，只保留钩子位置、反转节奏和剪辑逻辑。",
            `结构看 @${structureNode.title}，节奏看 @${editingNode.title}，画面提示词套 @${templateNode.title}。`,
            "点「立即生成分镜表」拆成分镜；生成前可先改这段梗概。",
          ].join("\n"),
          aspect: "9:16",
        },
      );
      const chainNodes: CanvasNode[] = [
        benchNode,
        structureNode,
        editingNode,
        templateNode,
        scriptNode,
      ];
      const chainEdges: CanvasEdge[] = [
        { id: uid(), from: benchNode.id, to: structureNode.id },
        { id: uid(), from: benchNode.id, to: editingNode.id },
        { id: uid(), from: benchNode.id, to: templateNode.id },
        { id: uid(), from: structureNode.id, to: scriptNode.id },
        { id: uid(), from: editingNode.id, to: scriptNode.id },
        { id: uid(), from: templateNode.id, to: scriptNode.id },
      ];
      if (options.swapProduct) {
        // 对标换品 chain: 商品图/信息 → 换品脚本 → 换品带货视频，
        // product wired with a product-swap edge (only the product
        // is taken), benchmark wired for scene/composition/action.
        const productInfoNode = blankNode("text", origin.x, origin.y + 760, {
          title: `商品信息·${options.productName || "换品"}`,
          content: [
            `商品名称：${options.productName || "（未填，看商品图）"}`,
            options.sellingPoints
              ? `核心卖点：\n${options.sellingPoints}`
              : "核心卖点：（未填，只按商品图可见特征写，不编造）",
            "换品规则：只换商品，保留对标的钩子/节奏/构图/动作；卖点价格只用这里给的真实信息。",
          ].join("\n"),
          asset: true,
        });
        chainNodes.push(productInfoNode);
        chainEdges.push({ id: uid(), from: productInfoNode.id, to: scriptNode.id });
        let productNode: CanvasNode | null = null;
        if (productUpload) {
          productNode = blankNode("image", origin.x, origin.y + 1040, {
            title: `商品参考·主图·换品${stamp}`,
            content: `换品商品主图：${options.productName || "我的商品"}，生成时只参考商品（款式/配色/材质/Logo 锁定），不参考它的背景构图。`,
            mediaUrl: productUpload.url,
            thumbUrl: productUpload.thumbUrl,
            status: "done",
            aspect: "1:1",
            asset: true,
            refSemantics: {
              product: true,
              person: false,
              scene: false,
              composition: false,
              action: false,
              weights: { product: 100, person: 0, scene: 0, composition: 0, action: 0 },
            },
          });
          chainNodes.push(productNode);
          chainEdges.push({
            id: uid(),
            from: productNode.id,
            to: scriptNode.id,
            kind: "product-swap",
          });
        }
        const swapVideoNode = blankNode(
          "video",
          colX + nodeW(structureNode) + 140 + nodeW(scriptNode) + 140,
          origin.y + 260,
          {
            title: `换品带货视频·${options.productName || stamp}`,
            aspect: "9:16",
            duration: 15,
            content: [
              `对标换品带货视频：按 @${scriptNode.title} 的分镜生成，保留对标视频的钩子、节奏、构图和动作，只把商品换成「${options.productName || "我的商品"}」。`,
              productNode
                ? `商品外观严格按 @${productNode.title}（只参考商品），不要改款、不要多加配件、不要出现原商品或其它品牌。`
                : "商品外观按商品信息节点的外观/卖点文字生成同一件商品。",
              "人物、台词换新，不照抄原片；卖点只用商品信息里给的，不编造功效销量，不用绝对化违禁词。",
            ].join("\n"),
            review: "pending",
            version: "R01",
          },
        );
        chainNodes.push(swapVideoNode);
        chainEdges.push({ id: uid(), from: scriptNode.id, to: swapVideoNode.id });
        chainEdges.push({ id: uid(), from: benchNode.id, to: swapVideoNode.id });
        if (productNode)
          chainEdges.push({
            id: uid(),
            from: productNode.id,
            to: swapVideoNode.id,
            kind: "product-swap",
          });
        chainEdges.push({ id: uid(), from: productInfoNode.id, to: swapVideoNode.id });
      }
      addNodes(chainNodes, chainEdges, false);
      setSelectedIds([structureNode.id]);
      window.setTimeout(() => locateNodeRef.current?.(benchNode), 80);
      await withGenerateGate(
        3,
        "生成前确认",
        "将开始对标反推：剧情结构、剪辑逻辑、提示词模板三个文本分析任务（会真实下载对标视频抽帧转写）。确认开始？",
        async () => {
          await handleGenerate(structureNode, [benchNode]);
          await handleGenerate(editingNode, [benchNode]);
          await handleGenerate(templateNode, [benchNode]);
        },
      );
      showToast(
        options.swapProduct
          ? "对标换品已开始：三路反推写好后，点换品脚本生成分镜，再生成换品带货视频（只换商品）"
          : "对标反推已开始：三路分析写好会自动填回节点，链尾是改编分镜脚本",
      );
    },
    [addNodes, handleGenerate, showToast, toolChainOrigin, uploadToSpace, withGenerateGate],
  );

  // 热舞导演： reference image (frame 0) + BPM/style/one-liner →
  // 参考图 → 热舞锚点 → 热舞视频·10s → 抽帧验收. Spec, composition,
  // anchors and beat axis are locked in the prompt verbatim; the
  // anchor node analysis reads the real reference image, and the
  // video generation receives it as the first frame reference.
  const runHotDance = useCallback(
    async (file: File, bpm: number, style: string, idea: string) => {
      const { url, thumbUrl } = await uploadToSpace(file);
      const origin = toolChainOrigin();
      const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const sceneLine = idea
        ? `一句话场景：${idea}`
        : "一句话场景：没定，按服装×场景兜底矩阵挑一套与参考图服装最搭的场景（吊带裙×天台黄昏 / 工装裤×地下通道 / 改良旗袍×老街茶馆 / 运动套装×篮球场边 / 皮裙×霓虹小巷 / 碎花裙×海边栈道），在锚点节点写明选了哪套。";
      const refNode = blankNode("image", origin.x, origin.y, {
        title: `参考图·热舞${stamp}`,
        content: "热舞参考图：第0帧，定人物长相、发型、服装、配饰、妆容、鞋子，整条视频不换人换装。",
        mediaUrl: url,
        thumbUrl,
        status: "done",
        aspect: "9:16",
        asset: true,
      });
      const anchorNode = blankNode("text", origin.x + nodeW(refNode) + 130, origin.y, {
        title: `热舞锚点·${stamp}`,
        content: [
          `真实查看上游 @${refNode.title} 参考图，定八项锚点并逐项写死（生成视频时逐字重复）：`,
          "人物五锚点：①发型（长度/颜色/造型）②服装（款式/颜色/材质）③配饰（没有写无）④妆容（浓淡/唇色/眼妆）⑤鞋子（款式/颜色/跟高）。",
          "场景三项：⑥地点 ⑦光线（时段/方向/色温）⑧背景元素。",
          sceneLine,
          `规格锁死：10s / 9:16 / 24fps / 参考图第0帧。构图锁死：固定低机位，头顶约28%、鞋尖约90%，微屈膝起势，结尾走近一小步定格。风格：${style}，BPM：${bpm}。节拍轴：0-2s钩子、约5s扭身回眸、9.2s定格封面。`,
          "输出格式：八项锚点逐行「锚点名：内容」，最后给一句可直接拼进视频提示词的锚点串。",
        ].join("\n"),
      });
      const videoNode = blankNode(
        "video",
        origin.x + nodeW(refNode) + 130 + nodeW(anchorNode) + 130,
        origin.y,
        {
          title: `热舞视频·10s ${stamp}`,
          aspect: "9:16",
          duration: 10,
          content: [
            `${style}热舞，${bpm} BPM，10秒竖屏 9:16 24fps，参考图 @${refNode.title} 为第0帧，单镜头不切镜不变焦。`,
            sceneLine,
            "构图锁死：固定低机位轻微仰拍，全身入画，头顶位于画面约28%处、鞋尖约90%处，左右居中；微屈膝起势，结尾向镜头走近一小步定格；不推拉摇移、不裁头裁脚。",
            `锚点逐字重复（以 @${anchorNode.title} 为准）：发型、服装、配饰、妆容、鞋子、地点、光线、背景元素八项全程不变，不换人换装换场景。`,
            `节拍轴卡 ${bpm} BPM：0-2s 钩子动作（甩发/扭胯/指向镜头，第一拍就动）；2-5s 主舞段髋部律动+手臂线条；约5s 扭身回眸停顿半拍；5-9.2s 副歌段幅度最大；9.2s 走近一小步定格成封面帧保持到10s。`,
            "手机直出质感：shot on smartphone, natural skin texture with pores, slight sensor noise, flyaway hairs, imperfect ambient light；禁塑料皮肤、过度磨皮、影棚精修、CGI感。",
            "限制：无品牌Logo与可读文字、无字幕水印、不多手指不变形、不换脸；音乐匹配 BPM 节奏律动，不加打击音效。",
          ].join("\n"),
        },
      );
      const checkNode = blankNode(
        "text",
        origin.x + nodeW(refNode) + 130 + nodeW(anchorNode) + 130 + nodeW(videoNode) + 130,
        origin.y,
        {
          title: `抽帧验收·${stamp}`,
          content: [
            `视频 @${videoNode.title} 生成后抽 0/2/5/9.2 秒四帧逐项验收，按锚点名报偏差：`,
            "□ 规格 10s/9:16/24fps □ 构图 头顶28%/鞋尖90%/固定低机位 □ 发型 □ 服装 □ 配饰 □ 妆容 □ 鞋子 □ 地点 □ 光线 □ 背景元素",
            "□ 节拍轴 0-2s钩子 / 约5s扭身回眸 / 9.2s定格封面 □ 质感 手机直出无塑料磨皮 □ 限制 无Logo文字字幕水印",
            "哪项漂移就点名哪项（如「配饰锚点漂移：耳环消失」），不合格只重做视频节点并改对应提示词项。",
          ].join("\n"),
        },
      );
      addNodes(
        [refNode, anchorNode, videoNode, checkNode],
        [
          { id: uid(), from: refNode.id, to: anchorNode.id },
          { id: uid(), from: refNode.id, to: videoNode.id },
          { id: uid(), from: anchorNode.id, to: videoNode.id },
          { id: uid(), from: videoNode.id, to: checkNode.id },
        ],
        false,
      );
      setSelectedIds([videoNode.id]);
      window.setTimeout(() => locateNodeRef.current?.(refNode), 80);
      await withGenerateGate(
        2,
        "生成前确认",
        `将开始热舞导演：先分析参考图定八项锚点，再生成10秒竖屏热舞（${style}，${bpm} BPM）。确认开始？`,
        async () => {
          await handleGenerate(anchorNode, [refNode]);
          await handleGenerate(videoNode, [refNode, anchorNode]);
        },
      );
      showToast("热舞导演已开始：锚点与10秒视频好了会自动填回，链尾抽帧验收按名核对");
    },
    [addNodes, handleGenerate, showToast, toolChainOrigin, uploadToSpace, withGenerateGate],
  );

  const runVoiceClone = useCallback(
    async (file: File, lines: string, voiceDesc: string) => {
      const { url } = await uploadToSpace(file);
      const origin = toolChainOrigin();
      const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const sampleNode = blankNode("audio", origin.x, origin.y, {
        title: `声音样本·${stamp}`,
        content: "用户上传的声音样本：配音时贴近它的音色、语速和语气。",
        mediaUrl: url,
        status: "done",
        asset: true,
      });
      const dubNode = blankNode("audio", origin.x + nodeW(sampleNode) + 130, origin.y, {
        title: `声音复刻配音·${stamp}`,
        content: [
          `台词：${lines}`,
          `音色要求：贴近 @${sampleNode.title} 样本的音色、语速和语气念出台词${voiceDesc ? `；补充：${voiceDesc}` : ""}。`,
          "只念台词，不要加背景音乐，不要念出说明文字。",
        ].join("\n"),
        studioRole: "dubbing",
        duration: Math.min(60, Math.max(5, Math.ceil(lines.length / 4))),
      });
      addNodes(
        [sampleNode, dubNode],
        [{ id: uid(), from: sampleNode.id, to: dubNode.id }],
        false,
      );
      setSelectedIds([dubNode.id]);
      window.setTimeout(() => locateNodeRef.current?.(dubNode), 80);
      await withGenerateGate(
        1,
        "生成前确认",
        "将按声音样本的音色生成配音（1 个音频生成任务）。确认开始？",
        async () => {
          await handleGenerate(dubNode, [sampleNode]);
        },
      );
      showToast("声音复刻配音已开始，好了会自动填回配音节点");
    },
    [addNodes, handleGenerate, showToast, toolChainOrigin, uploadToSpace, withGenerateGate],
  );

  const runTranscribe = useCallback(
    async (file: File) => {
      const { url } = await uploadToSpace(file);
      const origin = toolChainOrigin();
      const stamp = new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
      const audioNode = blankNode("audio", origin.x, origin.y, {
        title: file.name.replace(/\.[^.]+$/, "").slice(0, 40) || `转写音频·${stamp}`,
        content: "待转写音频：转写结果填回下游文本节点。",
        mediaUrl: url,
        status: "done",
      });
      const textNode = blankNode("text", origin.x + nodeW(audioNode) + 130, origin.y, {
        title: `转写文本·${stamp}`,
        content: "正在转写…文字好了会自动填到这里。",
        status: "generating",
        generationStartedAt: new Date().toISOString(),
      });
      addNodes(
        [audioNode, textNode],
        [{ id: uid(), from: audioNode.id, to: textNode.id }],
        false,
      );
      setSelectedIds([textNode.id]);
      window.setTimeout(() => locateNodeRef.current?.(textNode), 80);
      const job = await api.requestTranscription({
        audioUrl: url,
        mimeType: file.type || "audio/webm",
      });
      if (!job.spawned) {
        patchNode(textNode.id, {
          status: "failed",
          content: "转写任务没派出去，再打开工具箱「语音转写」重试一次。",
          generationStartedAt: null,
        });
        throw new Error("转写任务没派出去，再试一次。");
      }
      showToast("转写中，文字好了会自动填回文本节点");
      // Poll in the background (panel may close meanwhile) and fill
      // the text node for real when the transcription job lands.
      let tries = 0;
      const timer = window.setInterval(() => {
        tries += 1;
        void (async () => {
          try {
            const status = await api.transcriptionStatus({ jobId: job.jobId });
            if (status.status === "done") {
              window.clearInterval(timer);
              patchNode(textNode.id, {
                status: "done",
                content: status.text || "（没听出可转写的语音）",
                generationStartedAt: null,
              });
              showToast("语音转写好了，已填回文本节点");
            } else if (status.status === "failed") {
              window.clearInterval(timer);
              patchNode(textNode.id, {
                status: "failed",
                content: `转写失败：${status.error || "再试一次"}`,
                generationStartedAt: null,
              });
              showToast(status.error || "语音转写失败，再试一次");
            } else if (tries > 160) {
              window.clearInterval(timer);
              patchNode(textNode.id, {
                status: "failed",
                content: "转写等太久了，再打开工具箱「语音转写」重试一次。",
                generationStartedAt: null,
              });
            }
          } catch {
            /* transient poll failure: keep waiting */
          }
        })();
      }, 3000);
    },
    [addNodes, patchNode, showToast, toolChainOrigin, uploadToSpace],
  );

  // 本地部署数据包： the whole canvas document + a media inventory
  // + import notes in one JSON file for backup/migration. Honest
  // scope: media files stay at their space URLs (listed, not
  // embedded), and this does not make the canvas run locally.
  const exportDataPackage = useCallback(() => {
    const s = stateRef.current;
    const mediaInventory = s.nodes
      .filter((n) => n.mediaUrl && !n.mediaUrl.startsWith("blob:"))
      .map((n) => ({
        nodeId: n.id,
        title: n.title,
        type: n.type,
        mediaUrl: n.mediaUrl,
        posterUrl: n.posterUrl || "",
        thumbUrl: n.thumbUrl || "",
      }));
    const payload = JSON.stringify(
      {
        app: "muse-canvas",
        kind: "canvas-data-package",
        version: 2,
        exportedAt: new Date().toISOString(),
        title: s.title,
        canvas: {
          title: s.title,
          nodes: s.nodes,
          edges: s.edges,
          groups: s.groups,
          templates: s.templates,
          history: s.history,
          publishQueue: s.publishQueue,
        },
        mediaInventory,
        readme: [
          "这是 Muse无限画布 的画布数据包（备份/迁移用）。",
          "恢复结构：在画布项目菜单点「导入 JSON」选这个文件（或只导出的画布 JSON）。",
          "媒体文件不在包内嵌：mediaInventory 里是每个媒体在空间存储中的链接，链接有效期内可下载保存到本地。",
          "画布当前运行在 Muse 空间；本地版走 Windows 程序入口（卡密 → 登录 Muse 账号 → 进入私有画布），数据包本身不改变运行位置。",
        ].join("\n"),
      },
      null,
      2,
    );
    const url = URL.createObjectURL(new Blob([payload], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${s.title || "Muse无限画布"}-数据包.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已导出数据包：${s.nodes.length} 个节点、${mediaInventory.length} 个媒体链接`);
  }, [showToast]);

  const importJson = useCallback(
    async (file: File) => {
      try {
        const parsed: unknown = JSON.parse(await file.text());
        const data = sanitizeImport(parsed);
        if (!data) {
          showToast("导入失败：不是有效的画布 JSON");
          return;
        }
        markDirty();
        setTitle(data.title);
        setNodes(data.nodes);
        setEdges(data.edges);
        setGroups(data.groups);
        setSelectedIds([]);
        setSelectedEdgeId(null);
        setSelectedGroupId(null);
        setProjectMenu(false);
        frameAdaptive(data.nodes);
        showToast(`已导入 ${data.nodes.length} 个节点`);
      } catch {
        showToast("导入失败：文件读不出来");
      }
    },
    [frameAdaptive, markDirty, showToast],
  );

  /* ---------- gestures ---------- */

  const toWorld = useCallback((clientX: number, clientY: number) => {
    const rect = surfaceRef.current?.getBoundingClientRect();
    const vp = stateRef.current.viewport;
    const relX = clientX - (rect?.left ?? 0);
    const relY = clientY - (rect?.top ?? 0);
    return { x: (relX - vp.x) / vp.k, y: (relY - vp.y) / vp.k, relX, relY };
  }, []);

  // Which node a port-drag would connect to if released at this
  // screen point: dropping anywhere on the target node's body
  // counts (not just its port dot), and so does landing within
  // 56px of the facing port. The same test drives the hover ring
  // during the drag and the drop itself, so what lights up is
  // exactly what connects.
  const connectTargetAt = (relX: number, relY: number, sourceId: string, side: "in" | "out"): string | null => {
    const s = stateRef.current;
    const vp = s.viewport;
    let best: { id: string; score: number } | null = null;
    for (const node of s.nodes) {
      if (node.id === sourceId) continue;
      const left = node.x * vp.k + vp.x;
      const top = node.y * vp.k + vp.y;
      const w = nodeW(node) * vp.k;
      const h = nodeHeight(node) * vp.k;
      const portScreenX = side === "out" ? left : left + w;
      const portScreenY = top + portY(node) * vp.k;
      const portDist = Math.hypot(portScreenX - relX, portScreenY - relY);
      const inside =
        relX >= left - 6 && relX <= left + w + 6 && relY >= top - 6 && relY <= top + h + 6;
      if (!inside && portDist >= 56) continue;
      const score = inside ? portDist - 10000 : portDist;
      if (!best || score < best.score) best = { id: node.id, score };
    }
    return best?.id ?? null;
  };

  const closeMenus = useCallback(() => {
    setContextMenu(null);
    setCreateMenu(null);
    setDownstreamMenu(null);
    setNeighborMenu(null);
    setProjectMenu(false);
    setRailPanel(null);
  }, []);

  // The ONLY way the 添加下游节点 menu opens: it replaces every other
  // floating layer (create/context/neighbor menus, rail, project
  // menu) instead of stacking on top of them, and the generator
  // panel hides while it is open (render condition below), so a
  // port drag can never show two panels at once.
  const openDownstreamMenuAt = useCallback(
    (menu: { nodeId: string; side: "in" | "out"; x: number; y: number; worldX: number; worldY: number }) => {
      setContextMenu(null);
      setCreateMenu(null);
      setNeighborMenu(null);
      setProjectMenu(false);
      setRailPanel(null);
      setDownstreamMenu(menu);
    },
    [],
  );

  // Touch long-press: node -> operation menu, blank -> add menu.
  // Fires only if the finger stays put; any real drag cancels it.
  const armLongPress = (e: ReactPointerEvent<HTMLDivElement>, nodeId: string | null) => {
    if (e.pointerType !== "touch") return;
    if (longPressRef.current) window.clearTimeout(longPressRef.current.timer);
    const startX = e.clientX;
    const startY = e.clientY;
    const timer = window.setTimeout(() => {
      longPressRef.current = null;
      gestureRef.current = null;
      pointersRef.current.clear();
      // The press turned into a menu, not a drag: floating layers
      // come back alongside it instead of staying hidden.
      setDragActive(false);
      setConnecting(null);
      try {
        navigator.vibrate?.(12);
      } catch {
        /* no haptics */
      }
      const world = toWorld(startX, startY);
      const { w, h } = stateRef.current.size;
      if (nodeId) {
        setSelectedIds([nodeId]);
        setGeneratorCollapsed(false);
        allowGenerator();
        setDetailNodeId(null);
        setDownstreamMenu(null);
        setCreateMenu(null);
        setContextMenu({
          x: clamp(world.relX, 8, Math.max(8, w - 232)),
          y: clamp(world.relY, 8, Math.max(8, h - 380)),
          worldX: world.x,
          worldY: world.y,
          kind: "node",
          nodeId,
        });
      } else {
        setDownstreamMenu(null);
        setContextMenu(null);
        setCreateMenu({
          x: clamp(world.relX, 8, Math.max(8, w - 248)),
          y: clamp(world.relY, 8, Math.max(8, h - 380)),
          worldX: world.x,
          worldY: world.y,
        });
      }
    }, 520);
    longPressRef.current = { timer, x: startX, y: startY };
  };
  const cancelLongPress = () => {
    if (longPressRef.current) {
      window.clearTimeout(longPressRef.current.timer);
      longPressRef.current = null;
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button === 2) return;
    const pointers = pointersRef.current;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (isPinchStart(pointers.size)) {
      // v0.14.14: a second finger cleanly cancels any single-finger tap /
      // long-press / pan / connect / marquee state before the pinch starts.
      cancelLongPress();
      pendingEdgeRef.current = null;
      lastTapRef.current = null;
      const [a, b] = [...pointers.values()];
      if (a && b) {
        const rect = surfaceRef.current?.getBoundingClientRect();
        const orig = stateRef.current.viewport;
        const startMidX = (a.x + b.x) / 2 - (rect?.left ?? 0);
        const startMidY = (a.y + b.y) / 2 - (rect?.top ?? 0);
        const startDist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
        // v0.14.11: capture BOTH pointers on the surface so a finger that
        // slides over a floating panel keeps feeding the pinch (otherwise
        // the zoom stops following the fingers).
        try {
          for (const id of pointers.keys()) surfaceRef.current?.setPointerCapture(id);
        } catch {
          /* pointer already gone */
        }
        if (pinchRafRef.current !== null) {
          window.cancelAnimationFrame(pinchRafRef.current);
          pinchRafRef.current = null;
        }
        pendingViewportRef.current = null;
        gestureRef.current = {
          kind: "pinch",
          startDist,
          startZoom: orig.k,
          startPanX: orig.x,
          startPanY: orig.y,
          startMidX,
          startMidY,
          anchorWorldX: (startMidX - orig.x) / orig.k,
          anchorWorldY: (startMidY - orig.y) / orig.k,
        };
        setConnecting(null);
        setMarquee(null);
        closeMenus();
        // v0.14.10: pinch-zoom never opens the node popup on release.
        suppressGeneratorFor(stateRef.current.selectedIds[0] ?? null);
        setDragActive(true);
      }
      return;
    }
    if (pointers.size > 2) return;

    const target = e.target as HTMLElement;
    const surface = surfaceRef.current;
    const capture = () => {
      try {
        surface?.setPointerCapture(e.pointerId);
      } catch {
        /* pointer already gone */
      }
    };
    const s = stateRef.current;

    if (s.spaceDown || e.button === 1) {
      e.preventDefault();
      capture();
      closeMenus();
      gestureRef.current = { kind: "pan", pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, orig: s.viewport, moved: false, background: false };
      return;
    }

    const portEl = target.closest<HTMLElement>("[data-port]");
    if (portEl?.dataset.nodeId) {
      capture();
      const side = portEl.dataset.port === "in" ? "in" : "out";
      const nodeId = portEl.dataset.nodeId;
      const world = toWorld(e.clientX, e.clientY);
      gestureRef.current = { kind: "connect", pointerId: e.pointerId, nodeId, side, seq: ++connectSeqRef.current };
      setDragActive(true);
      setConnecting({ nodeId, side, x: world.x, y: world.y, targetId: connectTargetAt(world.relX, world.relY, nodeId, side) });
      setSelectedIds([nodeId]);
      setSelectedEdgeId(null);
      setSelectedGroupId(null);
      suppressGeneratorFor(nodeId);
      closeMenus();
      return;
    }

    const groupScaleEl = target.closest<HTMLElement>("[data-group-scale]");
    if (groupScaleEl?.dataset.groupScale) {
      const groupId = groupScaleEl.dataset.groupScale;
      const members = s.nodes.filter((n) => n.groupId === groupId && !n.locked);
      if (members.length) {
        capture();
        setDragActive(true);
        setSelectedGroupId(groupId);
        setSelectedIds(members.map((n) => n.id));
        setSelectedEdgeId(null);
        suppressGeneratorFor(members.length === 1 ? members[0]!.id : null);
        closeMenus();
        const minX = Math.min(...members.map((n) => n.x));
        const minY = Math.min(...members.map((n) => n.y));
        const maxX = Math.max(...members.map((n) => n.x + nodeW(n)));
        const maxY = Math.max(...members.map((n) => n.y + nodeHeight(n)));
        const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
        const world = toWorld(e.clientX, e.clientY);
        gestureRef.current = {
          kind: "group-scale",
          pointerId: e.pointerId,
          groupId,
          center,
          startDist: Math.max(40, Math.hypot(world.x - center.x, world.y - center.y)),
          orig: new Map(
            members.map((n) => [n.id, { x: n.x, y: n.y, scale: nodeScale(n) }]),
          ),
        };
        return;
      }
    }

    const groupTitleEl = target.closest<HTMLElement>("[data-group-title]");
    const nodeEl = target.closest<HTMLElement>("[data-node]");
    const nodeId = nodeEl?.dataset.node;
    const interactive = target.closest("input, textarea, select, button, a, video, audio");

    if (groupTitleEl?.dataset.groupTitle && !interactive) {
      const groupId = groupTitleEl.dataset.groupTitle;
      const memberIds = s.nodes.filter((n) => n.groupId === groupId).map((n) => n.id);
      capture();
      setDragActive(true);
      setSelectedGroupId(groupId);
      setSelectedIds(memberIds);
      setSelectedEdgeId(null);
      suppressGeneratorFor(memberIds.length === 1 ? memberIds[0]! : null);
      closeMenus();
      const world = toWorld(e.clientX, e.clientY);
      gestureRef.current = {
        kind: "node",
        moved: false,
        pointerId: e.pointerId,
        ids: memberIds,
        startWorld: world,
        startClient: { x: e.clientX, y: e.clientY },
        // 编组单独移动： dragging the group title moves the whole
        // group as one unit, locked or not — the lock only stops
        // members being dragged/deleted individually （防误触）.
        // Per-node asset-locked members stay put.
        orig: new Map(
          s.nodes
            .filter((n) => memberIds.includes(n.id) && !n.locked)
            .map((n) => [n.id, { x: n.x, y: n.y }]),
        ),
        tapNodeId: null,
      };
      return;
    }

    if (nodeId) {
      closeMenus();
      if (e.shiftKey) {
        setSelectedIds((cur) => (cur.includes(nodeId) ? cur.filter((id) => id !== nodeId) : [...cur, nodeId]));
        setSelectedEdgeId(null);
        pointers.delete(e.pointerId);
        return;
      }
      const dragIds = s.selectedIds.includes(nodeId) && s.selectedIds.length > 1 ? s.selectedIds : [nodeId];
      if (dragIds.length === 1) {
        // v0.14.10: selection happens on press, but the popup opens only
        // after a clean tap on pointerup (see cleanTap below).
        setSelectedIds([nodeId]);
        setDetailNodeId(null);
        // v0.14.11: pressing another node closes the top action bar so the
        // bottom generator sheet takes over on a clean tap.
        setNodeActionsOpen(false);
      }
      setSelectedEdgeId(null);
      setSelectedGroupId(null);
      if (interactive) {
        pointers.delete(e.pointerId);
        return;
      }
      capture();
      // v0.14.10: pressing a node suppresses the sheet until a clean tap
      // is confirmed on pointerup — dragging it keeps the sheet closed.
      suppressGeneratorFor(nodeId);
      // Hide the generator/toolbar from the first pixel of the
      // drag; they pop back on pointerup, not while dragging.
      setDragActive(true);
      armLongPress(e, nodeId);
      const world = toWorld(e.clientX, e.clientY);
      gestureRef.current = {
        kind: "node",
        moved: false,
        pointerId: e.pointerId,
        ids: dragIds,
        startWorld: world,
        startClient: { x: e.clientX, y: e.clientY },
        // Locked assets and members of a locked group （防误触） can
        // be selected / tapped for detail but never dragged.
        orig: new Map(
          s.nodes
            .filter((n) => dragIds.includes(n.id) && !n.locked && !lockedGroupOf(n))
            .map((n) => [n.id, { x: n.x, y: n.y }]),
        ),
        tapNodeId: dragIds.length === 1 ? nodeId : null,
      };
      return;
    }

    // Interactive elements that live inside the surface but outside
    // any node （起始卡按钮、组标题按钮/输入框） must keep their own
    // click: capturing the pointer on the surface here retargets
    // pointerup/click to the surface, so the button never fires —
    // that is why 「从素材开始」 (and every other start card) looked
    // dead. Let the press through untouched.
    if (interactive) {
      pointers.delete(e.pointerId);
      return;
    }

    capture();
    closeMenus();
    if (e.shiftKey) {
      const rect = surfaceRef.current?.getBoundingClientRect();
      const relX = e.clientX - (rect?.left ?? 0);
      const relY = e.clientY - (rect?.top ?? 0);
      gestureRef.current = { kind: "marquee", pointerId: e.pointerId, startX: relX, startY: relY };
      setMarquee({ x1: relX, y1: relY, x2: relX, y2: relY });
      return;
    }
    armLongPress(e, null);
    gestureRef.current = { kind: "pan", pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, orig: s.viewport, moved: false, background: true };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (
      longPressRef.current &&
      Math.hypot(e.clientX - longPressRef.current.x, e.clientY - longPressRef.current.y) > 12
    ) {
      cancelLongPress();
    }
    const pointers = pointersRef.current;
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const gesture = gestureRef.current;
    if (!gesture) return;
    if (gesture.kind === "pinch") {
      const [a, b] = [...pointers.values()];
      if (!a || !b || gesture.startDist === 0) return;
      const rect = surfaceRef.current?.getBoundingClientRect();
      const midX = (a.x + b.x) / 2 - (rect?.left ?? 0);
      const midY = (a.y + b.y) / 2 - (rect?.top ?? 0);
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
      // v0.14.11: live-midpoint pinch from the stable snapshot — the world
      // point under the fingers stays locked under the live midpoint.
      const k = clamp((gesture.startZoom * dist) / gesture.startDist, MIN_K, MAX_K);
      const next: Viewport = {
        x: midX - gesture.anchorWorldX * k,
        y: midY - gesture.anchorWorldY * k,
        k,
      };
      pendingViewportRef.current = next;
      // Write the transform to the world layer right now (zero lag), and
      // coalesce the React state update to one requestAnimationFrame.
      const world = worldRef.current;
      if (world) {
        world.style.transition = "none";
        world.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.k})`;
      }
      if (pinchRafRef.current === null) {
        pinchRafRef.current = window.requestAnimationFrame(() => {
          pinchRafRef.current = null;
          const pending = pendingViewportRef.current;
          if (pending) setViewport(pending);
        });
      }
      return;
    }
    if (gesture.pointerId !== e.pointerId) return;
    if (gesture.kind === "pan") {
      const dx = e.clientX - gesture.startX;
      const dy = e.clientY - gesture.startY;
      if (!gesture.moved && Math.hypot(dx, dy) > DRAG_TAP_SLOP) {
        // v0.14.10: a real pan hides the generator sheet for the whole
        // drag and keeps it suppressed on release (no accidental popup).
        gesture.moved = true;
        if (gesture.background) setDragActive(true);
        suppressGeneratorFor(stateRef.current.selectedIds[0] ?? null);
      }
      setViewport({ ...gesture.orig, x: gesture.orig.x + dx, y: gesture.orig.y + dy });
    } else if (gesture.kind === "node") {
      // Tap dead-zone （v0.14.10: 8px）: under 8 screen px is a tap,
      // not a drag — the node must not creep on every tap.
      if (
        Math.hypot(e.clientX - gesture.startClient.x, e.clientY - gesture.startClient.y) <= DRAG_TAP_SLOP
      ) {
        return;
      }
      gesture.moved = true;
      const world = toWorld(e.clientX, e.clientY);
      const dx = world.x - gesture.startWorld.x;
      const dy = world.y - gesture.startWorld.y;
      if (gesture.orig.size && (dx !== 0 || dy !== 0)) markDirty();
      setNodes((list) =>
        list.map((n) => {
          const orig = gesture.orig.get(n.id);
          return orig ? { ...n, x: orig.x + dx, y: orig.y + dy } : n;
        }),
      );
    } else if (gesture.kind === "group-scale") {
      const world = toWorld(e.clientX, e.clientY);
      const dist = Math.hypot(world.x - gesture.center.x, world.y - gesture.center.y);
      let f = clamp(dist / gesture.startDist, 0.4, 2.2);
      for (const orig of gesture.orig.values()) {
        f = Math.min(f, 2.5 / orig.scale);
        f = Math.max(f, Math.min(clamp(dist / gesture.startDist, 0.4, 2.2), 0.35 / orig.scale));
      }
      if (Math.abs(f - 1) > 0.005) markDirty();
      setNodes((list) =>
        list.map((n) => {
          const orig = gesture.orig.get(n.id);
          return orig
            ? {
                ...n,
                x: Math.round(gesture.center.x + (orig.x - gesture.center.x) * f),
                y: Math.round(gesture.center.y + (orig.y - gesture.center.y) * f),
                scale: clamp(orig.scale * f, 0.35, 2.5),
              }
            : n;
        }),
      );
    } else if (gesture.kind === "connect") {
      const world = toWorld(e.clientX, e.clientY);
      setConnecting({
        nodeId: gesture.nodeId,
        side: gesture.side,
        x: world.x,
        y: world.y,
        targetId: connectTargetAt(world.relX, world.relY, gesture.nodeId, gesture.side),
      });
    } else if (gesture.kind === "marquee") {
      const rect = surfaceRef.current?.getBoundingClientRect();
      setMarquee({ x1: gesture.startX, y1: gesture.startY, x2: e.clientX - (rect?.left ?? 0), y2: e.clientY - (rect?.top ?? 0) });
    }
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    cancelLongPress();
    if (gestureRef.current?.kind !== "pan") pendingEdgeRef.current = null;
    pointersRef.current.delete(e.pointerId);
    const gesture = gestureRef.current;
    if (!gesture) {
      if (pointersRef.current.size === 0) setDragActive(false);
      return;
    }
    if (gesture.kind === "pinch") {
      if (isPinchEnd(pointersRef.current.size)) {
        // Flush the last coalesced frame immediately so the viewport never
        // gets stuck one frame behind the fingers.
        if (pinchRafRef.current !== null) {
          window.cancelAnimationFrame(pinchRafRef.current);
          pinchRafRef.current = null;
        }
        const pending = pendingViewportRef.current;
        pendingViewportRef.current = null;
        if (pending) setViewport(pending);
        gestureRef.current = null;
        setDragActive(false);
      }
      return;
    }
    if (gesture.pointerId !== e.pointerId) return;
    gestureRef.current = null;
    // Drag finished: the generator/toolbar may pop back now (the
    // connect branch below may still replace them with the
    // 添加下游节点 menu or the new edge's toolbar).
    setDragActive(false);
    const s = stateRef.current;

    if (gesture.kind === "node") {
      const movedPx = Math.hypot(
        e.clientX - gesture.startClient.x,
        e.clientY - gesture.startClient.y,
      );
      // v0.14.10/14: a clean tap on a node = single pointer, never pinched,
      // never dragged past DRAG_TAP_SLOP, and no finger still down.
      const cleanTap = isCleanNodeTap({
        tapNodeId: gesture.tapNodeId,
        moved: gesture.moved,
        movedPx,
        remainingPointers: pointersRef.current.size,
        pinched: false,
        slop: DRAG_TAP_SLOP,
      });
      if (!cleanTap && gesture.tapNodeId) {
        // Dragged a node: keep the generator sheet closed on release.
        suppressGeneratorFor(gesture.tapNodeId);
      }
      if (cleanTap) {
        // 点节点打开详情： a tap (not a drag) on a single node.
        // Locked-group members open detail too — the lock only
        // stops dragging/deleting, never looking.
        const node = s.nodes.find((n) => n.id === gesture.tapNodeId);
        const swap = swapConnectRef.current;
        if (node && swap && node.id !== swap.fromId) {
          // 换人物/换品手动连线： this tap picks the swap target.
          const from = s.nodes.find((n) => n.id === swap.fromId);
          setSwapConnect(null);
          if (from) {
            markDirty();
            setEdges((list) => {
              const existing = list.find(
                (e) => e.from === from.id && e.to === node.id,
              );
              if (existing)
                return list.map((e) =>
                  e.id === existing.id ? { ...e, kind: swap.kind } : e,
                );
              return [
                ...list,
                { id: uid(), from: from.id, to: node.id, kind: swap.kind },
              ];
            });
            setSelectedIds([node.id]);
            openNodeDetail(node.id);
            showToast(
              swap.kind === "person-swap"
                ? `已连线换人物：「${from.title}」→「${node.title}」，生成时只换人物，场景/构图/动作/商品不变`
                : `已连线换品：「${from.title}」→「${node.title}」，生成时只换商品，人物/场景/构图/动作不变`,
            );
          }
        } else if (node) {
          // v0.14.7: tapping a node opens ONLY the bottom generator drawer.
          // Node detail is explicit (toolbar「详情」/ menu); never stack both.
          // v0.14.11: a clean tap shows ONLY the compact bottom generator
          // sheet — the slim top action bar stays closed until toggled.
          setSelectedIds([node.id]);
          setSelectedEdgeId(null);
          setNodeActionsOpen(false);
          allowGenerator();
          setGeneratorCollapsed(false);
          setDetailNodeId(null);
        }
      }
    }
    if (gesture.kind === "pan" && gesture.moved) {
      // v0.14.10: releasing after panning the canvas never opens the popup.
      suppressGeneratorFor(s.selectedIds[0] ?? null);
    }
    if (gesture.kind === "pan" && gesture.background && !gesture.moved) {
      const pendingEdge = pendingEdgeRef.current;
      pendingEdgeRef.current = null;
      if (pendingEdge) {
        setSelectedEdgeId(pendingEdge);
        setSelectedIds([]);
        setSelectedGroupId(null);
        allowGenerator();
        return;
      }
      setSelectedIds([]);
      setSelectedEdgeId(null);
      setSelectedGroupId(null);
      setDetailNodeId(null);
      allowGenerator();
      // Double-tap blank canvas = add-node menu (touch twin of
      // double-click; phones have no reliable dblclick).
      const now = Date.now();
      const last = lastTapRef.current;
      if (last && now - last.t < 380 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 48) {
        lastTapRef.current = null;
        const world = toWorld(e.clientX, e.clientY);
        const { w, h } = stateRef.current.size;
        setCreateMenu({
          x: clamp(world.relX, 8, Math.max(8, w - 248)),
          y: clamp(world.relY, 8, Math.max(8, h - 380)),
          worldX: world.x,
          worldY: world.y,
        });
      } else {
        lastTapRef.current = { t: now, x: e.clientX, y: e.clientY };
      }
    }
    if (gesture.kind === "marquee") {
      const rect = surfaceRef.current?.getBoundingClientRect();
      const x2 = e.clientX - (rect?.left ?? 0);
      const y2 = e.clientY - (rect?.top ?? 0);
      const wx1 = (Math.min(gesture.startX, x2) - s.viewport.x) / s.viewport.k;
      const wy1 = (Math.min(gesture.startY, y2) - s.viewport.y) / s.viewport.k;
      const wx2 = (Math.max(gesture.startX, x2) - s.viewport.x) / s.viewport.k;
      const wy2 = (Math.max(gesture.startY, y2) - s.viewport.y) / s.viewport.k;
      const picked = s.nodes
        .filter((n) => n.x + nodeW(n) > wx1 && n.x < wx2 && n.y + nodeHeight(n) > wy1 && n.y < wy2)
        .map((n) => n.id);
      setSelectedIds(picked);
      setSelectedEdgeId(null);
      setMarquee(null);
      // A marquee drag is not a tap: only a single picked node stays
      // selected without popping the sheet open.
      suppressGeneratorFor(picked.length === 1 ? picked[0]! : null);
      if (picked.length > 1) showToast(`已框选 ${picked.length} 个节点，Ctrl+G 打组`);
    }
    if (gesture.kind === "connect") {
      setConnecting(null);
      // One drag, one outcome: if this seq already produced a menu
      // or a connection (double-fired pointerup), ignore the repeat.
      if (consumedConnectSeqRef.current === gesture.seq) return;
      consumedConnectSeqRef.current = gesture.seq;
      const rect = surfaceRef.current?.getBoundingClientRect();
      const relX = e.clientX - (rect?.left ?? 0);
      const relY = e.clientY - (rect?.top ?? 0);
      // Same hit test as the hover ring: anywhere on the target
      // node's body (or near its facing port) connects on release.
      const targetId = connectTargetAt(relX, relY, gesture.nodeId, gesture.side);
      if (targetId) {
        const from = gesture.side === "out" ? gesture.nodeId : targetId;
        const to = gesture.side === "out" ? targetId : gesture.nodeId;
        if (s.edges.some((edge) => edge.from === from && edge.to === to)) {
          showToast("这两个节点已经连上了");
        } else {
          const edge: CanvasEdge = { id: uid(), from, to };
          markDirty();
          setEdges((list) => [...list, edge]);
          // Wiring a clip into a sequence appends it to the order.
          const targetNode = s.nodes.find((n) => n.id === to);
          const sourceNode = s.nodes.find((n) => n.id === from);
          if (
            targetNode?.type === "sequence" &&
            sourceNode &&
            (sourceNode.type === "video" || sourceNode.type === "compose" || sourceNode.type === "audio") &&
            !targetNode.sequenceIds.includes(from)
          ) {
            patchNode(to, { sequenceIds: [...targetNode.sequenceIds, from] });
          }
          setSelectedEdgeId(edge.id);
          setSelectedIds([]);
          showToast("已连接：上游输出 → 下游输入");
        }
      } else {
        // Dropped on blank (or just tapped the port): open the
        // 添加下游节点 menu at the drop point.
        const world = toWorld(e.clientX, e.clientY);
        const { w, h } = stateRef.current.size;
        openDownstreamMenuAt({
          nodeId: gesture.nodeId,
          side: gesture.side,
          x: clamp(relX, 8, Math.max(8, w - 232)),
          y: clamp(relY, 8, Math.max(8, h - 420)),
          worldX: world.x,
          worldY: world.y,
        });
      }
    }
  };

  // A cancelled pointer (browser gesture takeover, second finger,
  // webview interruption) aborts the gesture silently: it must NOT
  // be treated as a drop, or the 添加下游节点 menu pops up mid-drag.
  const onPointerCancel = (e: ReactPointerEvent<HTMLDivElement>) => {
    cancelLongPress();
    pointersRef.current.delete(e.pointerId);
    const gesture = gestureRef.current;
    if (!gesture) {
      if (pointersRef.current.size === 0) setDragActive(false);
      return;
    }
    if (gesture.kind === "pinch") {
      const cancelDecision = pointerCancelDecision(gesture.kind, pointersRef.current.size);
      if (isPinchEnd(pointersRef.current.size)) {
        if (pinchRafRef.current !== null) {
          window.cancelAnimationFrame(pinchRafRef.current);
          pinchRafRef.current = null;
        }
        const pending = cancelDecision.flushPinchFrame ? pendingViewportRef.current : null;
        pendingViewportRef.current = null;
        if (pending) setViewport(pending);
        gestureRef.current = null;
        setDragActive(false);
      }
      suppressGeneratorFor(stateRef.current.selectedIds[0] ?? null);
      return;
    }
    if (gesture.pointerId !== e.pointerId) return;
    gestureRef.current = null;
    setDragActive(false);
    setConnecting(null);
    setMarquee(null);
    // A cancelled pointer never opens the popup.
    suppressGeneratorFor(stateRef.current.selectedIds[0] ?? null);
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const nodeEl = target.closest<HTMLElement>("[data-node]");
    if (nodeEl?.dataset.node) {
      if (target.closest("input, textarea, select, button, video, audio")) return;
      const nodeId = nodeEl.dataset.node;
      setSelectedIds([nodeId]);
      allowGenerator();
      setGeneratorCollapsed(false);
      setDetailNodeId(null);
      // Double-click title renames; double-click card focuses prompt.
      if ((e.target as HTMLElement).closest("span")?.textContent && e.clientY - (nodeEl.getBoundingClientRect().top) < TITLE_H * stateRef.current.viewport.k + 6) {
        setRenamingId(nodeId);
      } else {
        requestAnimationFrame(() => promptRef.current?.focus());
      }
      return;
    }
    if (target.closest("input, textarea, select, button")) return;
    const world = toWorld(e.clientX, e.clientY);
    const { w, h } = stateRef.current.size;
    setContextMenu(null);
    setDownstreamMenu(null);
    setCreateMenu({
      x: clamp(world.relX, RAIL_W + 8, Math.max(RAIL_W + 8, w - 248)),
      y: clamp(world.relY, 8, Math.max(8, h - 340)),
      worldX: world.x,
      worldY: world.y,
    });
  };

  const onContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.target as HTMLElement;
    const world = toWorld(e.clientX, e.clientY);
    const { w, h } = stateRef.current.size;
    const x = clamp(world.relX, 8, Math.max(8, w - 220));
    const y = clamp(world.relY, 8, Math.max(8, h - 320));
    const nodeEl = target.closest<HTMLElement>("[data-node]");
    const groupEl = target.closest<HTMLElement>("[data-group-frame]");
    setCreateMenu(null);
    setDownstreamMenu(null);
    if (nodeEl?.dataset.node) {
      const nodeId = nodeEl.dataset.node;
      if (!stateRef.current.selectedIds.includes(nodeId)) setSelectedIds([nodeId]);
      setContextMenu({ x, y, worldX: world.x, worldY: world.y, kind: "node", nodeId });
    } else if (groupEl?.dataset.groupFrame) {
      setContextMenu({ x, y, worldX: world.x, worldY: world.y, kind: "group", groupId: groupEl.dataset.groupFrame });
    } else {
      setContextMenu({ x, y, worldX: world.x, worldY: world.y, kind: "blank" });
    }
  };

  /* wheel zoom (non-passive so the page itself never zooms/scrolls) */
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = surface.getBoundingClientRect();
      zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-e.deltaY * 0.0016));
    };
    surface.addEventListener("wheel", onWheel, { passive: false });
    return () => surface.removeEventListener("wheel", onWheel);
  }, [zoomAt, loaded]);

  /* keyboard shortcuts */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const editing = Boolean(target?.closest("input, textarea, select, [contenteditable]"));
      if (e.code === "Space" && !editing && !target?.closest("button")) {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }
      if (e.key === "Escape") {
        // Close the topmost overlay first — every full-screen layer
        // must be Esc-dismissible, even while a field inside it has
        // focus, so no backdrop can ever trap the canvas.
        const o = stateRef.current;
        // v0.14.11: the 参考库 modal owns its own Esc (detail → grid → close).
        if (o.poseAtlasOpen) return;
        if (o.nodeActionsOpen) { setNodeActionsOpen(false); return; }
        if (o.videoModalId) { setVideoModalId(null); return; }
        if (o.imageModalId) { setImageModalId(null); return; }
        if (o.reviewListOpen) { setReviewListOpen(null); return; }
        if (o.publishOpen) { setPublishOpen(false); return; }
        if (o.usageOpen) { setUsageOpen(false); return; }
        if (o.neighborMenu) { setNeighborMenu(null); return; }
        if (o.templatePickerOpen) { setTemplatePickerOpen(false); return; }
        if (o.confirmClear) { setConfirmClear(false); return; }
        if (o.startCardsOpen && o.nodes.length > 0) { setStartCardsOpen(false); return; }
        if (o.detailNodeId) { setDetailNodeId(null); return; }
        if (editing) return;
        if (o.agentOpen) { closeAgentPanel(); return; }
        if (o.studioOpen) { setStudioOpen(false); return; }
        closeMenus();
        setSelectedIds([]);
        setSelectedEdgeId(null);
        setSelectedGroupId(null);
        return;
      }
      if (editing) return;
      // 按 a 键唤出 Agent 全自动 (input/textarea/select focus above
      // already returned, so typing "a" in a prompt never triggers).
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        openAgent({ focus: true, fullAuto: true });
        showToast("Agent 全自动已打开，说一句话开始创作");
        return;
      }
      const s = stateRef.current;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") {
        e.preventDefault();
        if (s.selectedIds.length) duplicateNodes(s.selectedIds);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") {
        e.preventDefault();
        if (e.shiftKey && s.selectedGroupId) ungroup(s.selectedGroupId);
        else groupSelected();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (s.selectedEdgeId) {
          markDirty();
          setEdges((list) => list.filter((edge) => edge.id !== s.selectedEdgeId));
          setSelectedEdgeId(null);
          showToast("连线已删除");
        } else if (s.selectedIds.length) {
          deleteNodes(s.selectedIds);
        }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [closeMenus, deleteNodes, duplicateNodes, groupSelected, markDirty, openAgent, showToast, ungroup]);

  /* ---------- derived ---------- */

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selectedNode = selectedIds.length === 1 ? (nodeById.get(selectedIds[0] ?? "") ?? null) : null;
  // v0.14.7: single-sheet rule — the canvas shows AT MOST ONE sheet at a
  // time. Explicitly opening node detail collapses the bottom generator
  // drawer; selecting a node / expanding the generator closes detail.
  const openNodeDetail = useCallback((nodeId: string) => {
    setGeneratorCollapsed(true);
    setDetailNodeId(nodeId);
  }, []);
  const selectedUpstream = useMemo(
    () => (selectedNode ? upstreamOf(selectedNode.id) : []),
    [selectedNode, upstreamOf, edges, nodes],
  );
  // 剪辑台时间轴： clips from the selected sequence / compose node /
  // canvas shots, with real durations probed from the media files.
  const timeline = useMemo(
    () => timelineSource(nodes, edges, selectedNode?.id ?? null),
    [nodes, edges, selectedNode],
  );
  const timelineClips = useMemo<TimelineClip[]>(
    () =>
      timeline.clips.map((clip) => {
        const probed = clipDurations[`${clip.id}|${clip.mediaUrl}`];
        return {
          id: clip.id,
          title: clip.title,
          posterUrl: clip.posterUrl || clip.thumbUrl,
          mediaUrl: clip.mediaUrl,
          duration: probed ?? clip.duration,
          durationProbed: probed !== undefined,
          locked: clip.locked,
          ready: Boolean(clip.mediaUrl),
        };
      }),
    [timeline, clipDurations],
  );
  useEffect(() => {
    let cancelled = false;
    const pending = timeline.clips.filter((clip) => {
      if (!clip.mediaUrl || clip.mediaUrl.startsWith("blob:")) return false;
      const key = `${clip.id}|${clip.mediaUrl}`;
      return !clipDurationTriedRef.current.has(key);
    });
    if (!pending.length) return;
    void (async () => {
      for (const clip of pending) {
        if (cancelled) return;
        const key = `${clip.id}|${clip.mediaUrl}`;
        clipDurationTriedRef.current.add(key);
        const duration = await probeClipDuration(clip.mediaUrl);
        if (cancelled || duration === null) continue;
        setClipDurations((cur) =>
          cur[key] === duration ? cur : { ...cur, [key]: duration },
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [timeline]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return nodes.filter((n) => n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)).slice(0, 8);
  }, [nodes, searchQuery]);
  // 资产库 collects every image/video/audio node with real media
  // (plus anything explicitly marked 资产）, searchable/filterable.
  const assetNodes = useMemo(
    () =>
      nodes.filter(
        (n) =>
          (n.type === "image" || n.type === "video" || n.type === "compose" || n.type === "audio") &&
          (n.asset || (n.mediaUrl && !n.mediaUrl.startsWith("blob:"))),
      ),
    [nodes],
  );
  const filteredAssets = useMemo(() => {
    const q = assetQuery.trim().toLowerCase();
    return assetNodes.filter((n) => {
      const kind = n.type === "compose" ? "video" : n.type;
      return (
        (assetType === "all" || kind === assetType) &&
        (!q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q))
      );
    });
  }, [assetNodes, assetQuery, assetType]);

  const libraryNodes = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    return nodes.filter(
      (n) =>
        (libraryType === "all" || n.type === libraryType) &&
        (!q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)),
    );
  }, [nodes, libraryQuery, libraryType]);

  const groupBounds = useMemo(() => {
    const map = new Map<string, { x: number; y: number; w: number; h: number; members: CanvasNode[] }>();
    for (const group of groups) {
      const members = nodes.filter((n) => n.groupId === group.id);
      if (!members.length) continue;
      const b = boundsOf(members);
      map.set(group.id, { x: b.minX - 20, y: b.minY - 46, w: b.bw + 40, h: b.bh + 66, members });
    }
    return map;
  }, [groups, nodes, boundsOf]);

  const k = viewport.k;
  // 自动适配： current device tier from the live wrap size; the
  // top bar compacts further on narrow phones so every entry
  // stays visible without overflowing the row.
  const tier = tierForWidth(size.w);
  // Before the first ResizeObserver tick size.w is 0; fall back to the
  // window width so a desktop browser never flashes the phone chrome.
  const isMobileUi =
    tierForWidth(size.w > 0 ? size.w : typeof window !== "undefined" ? window.innerWidth : 1024) ===
    "phone";
  const compactTop = size.w > 0 && size.w < 400;
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) ?? null;
  const selectedEdgeMid = (() => {
    if (!selectedEdge) return null;
    const from = nodeById.get(selectedEdge.from);
    const to = nodeById.get(selectedEdge.to);
    if (!from || !to) return null;
    return { x: (from.x + nodeW(from) + to.x) / 2, y: (from.y + portY(from) + to.y + portY(to)) / 2 };
  })();

  // Connection-line focus: with a node selected, its upstream lines
  // glow amber and downstream lines cyan, related nodes stay full
  // strength and everything else fades — source and destination
  // read at a glance. A selected/hovered line highlights its ends.
  const edgeFocus = useMemo(() => {
    const upEdges = new Set<string>();
    const downEdges = new Set<string>();
    const related = new Set<string>(selectedIds);
    for (const edge of edges) {
      if (selectedIds.includes(edge.to)) {
        upEdges.add(edge.id);
        related.add(edge.from);
      }
      if (selectedIds.includes(edge.from)) {
        downEdges.add(edge.id);
        related.add(edge.to);
      }
    }
    const focusEdgeId = selectedEdgeId ?? hoverEdgeId;
    if (focusEdgeId) {
      const edge = edges.find((e) => e.id === focusEdgeId);
      if (edge) {
        related.add(edge.from);
        related.add(edge.to);
      }
    }
    return {
      upEdges,
      downEdges,
      related,
      // Hovering a line only brightens that line; dimming the rest
      // of the board is reserved for an actual selection.
      active: selectedIds.length > 0 || Boolean(selectedEdgeId),
    };
  }, [edges, selectedIds, selectedEdgeId, hoverEdgeId]);

  const saveLabel =
    saveState === "saving" ? "保存中…" : saveState === "dirty" ? "待保存" : saveState === "error" ? "保存失败，点重试" : savedAt ? `已保存 ${savedAt}` : "已保存";
  const saveDot = saveState === "error" ? "#fb7185" : saveState === "saved" ? "#34d399" : "#fbbf24";

  // Generation queue position: active jobs in creation order; a
  // node's queueAhead is how many active jobs were enqueued before
  // its own.
  const queueAheadByJobId = useMemo(() => {
    const active = genJobs
      .filter((j) => j.status === "queued" || j.status === "running")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return new Map(active.map((j, i) => [j.id, i]));
  }, [genJobs]);

  const locateNode = useCallback(
    (node: CanvasNode) => {
      centerOnNode(node, 0.85);
      setSelectedIds([node.id]);
      allowGenerator();
      setSelectedEdgeId(null);
      setHighlightId(node.id);
      window.setTimeout(() => setHighlightId(null), 1800);
    },
    [centerOnNode],
  );
  locateNodeRef.current = locateNode;

  // 找上游/找下游： direct neighbours along connection lines.
  const neighborsOf = useCallback((nodeId: string, dir: "up" | "down"): CanvasNode[] => {
    const s = stateRef.current;
    const byId = new Map(s.nodes.map((n) => [n.id, n]));
    const ids = s.edges
      .filter((e) => (dir === "up" ? e.to === nodeId : e.from === nodeId))
      .map((e) => (dir === "up" ? e.from : e.to));
    return [...new Set(ids)]
      .map((id) => byId.get(id))
      .filter((n): n is CanvasNode => Boolean(n))
      .sort((a, b) => a.title.localeCompare(b.title, "zh-CN", { numeric: true }));
  }, []);

  const findNeighbors = useCallback(
    (node: CanvasNode, dir: "up" | "down") => {
      const list = neighborsOf(node.id, dir);
      const label = dir === "up" ? "上游" : "下游";
      if (!list.length) {
        showToast(`「${node.title}」没有${label}节点${dir === "up" ? "，它是这条线的源头" : "，它是这条线的终点"}`);
        return;
      }
      const only = list[0];
      if (list.length === 1 && only) {
        locateNode(only);
        showToast(`已定位${label}「${only.title}」`);
        return;
      }
      setNeighborMenu({ nodeId: node.id, dir });
    },
    [locateNode, neighborsOf, showToast],
  );

  /* ---------- undo / redo (structure + layout) ---------- */
  // Snapshots track structure (add/delete/connect/move/rename/group),
  // debounced so a drag or a burst of adds is one step. Media,
  // generation status and prompt text always keep their current
  // values on undo, so undoing a layout change can never un-generate
  // a finished shot.
  type DocSnapshot = {
    nodes: CanvasNode[];
    edges: CanvasEdge[];
    groups: CanvasGroup[];
    title: string;
  };
  const undoStackRef = useRef<DocSnapshot[]>([]);
  const redoStackRef = useRef<DocSnapshot[]>([]);
  const prevDocRef = useRef<DocSnapshot | null>(null);
  const lastSigRef = useRef("");
  const applyingHistoryRef = useRef(false);
  const docSig = useCallback(
    (ns: CanvasNode[], es: CanvasEdge[], gs: CanvasGroup[], t: string) =>
      JSON.stringify({
        t,
        n: ns.map((n) => [n.id, n.type, n.title, Math.round(n.x), Math.round(n.y), n.groupId]),
        e: es.map((e) => [e.from, e.to]),
        g: gs.map((g) => [g.id, g.title, g.locked]),
      }),
    [],
  );
  const snapshotDoc = useCallback((): DocSnapshot => {
    const st = stateRef.current;
    return JSON.parse(
      JSON.stringify({ nodes: st.nodes, edges: st.edges, groups: st.groups, title: st.title }),
    ) as DocSnapshot;
  }, []);

  useEffect(() => {
    if (!loaded) return;
    const timer = window.setTimeout(() => {
      const sig = docSig(nodes, edges, groups, title);
      if (sig === lastSigRef.current) return;
      if (applyingHistoryRef.current || !prevDocRef.current) {
        lastSigRef.current = sig;
        prevDocRef.current = snapshotDoc();
        return;
      }
      undoStackRef.current = [...undoStackRef.current.slice(-49), prevDocRef.current];
      redoStackRef.current = [];
      setUndoCount(undoStackRef.current.length);
      setRedoCount(0);
      lastSigRef.current = sig;
      prevDocRef.current = snapshotDoc();
    }, 700);
    return () => window.clearTimeout(timer);
  }, [nodes, edges, groups, title, loaded, docSig, snapshotDoc]);

  const applySnapshot = useCallback(
    (snap: DocSnapshot) => {
      const cur = new Map(stateRef.current.nodes.map((n) => [n.id, n]));
      const merged = snap.nodes.map((sn) => {
        const c = cur.get(sn.id);
        if (!c) return sn;
        return {
          ...sn,
          content: c.content,
          mediaUrl: c.mediaUrl,
          posterUrl: c.posterUrl,
          thumbUrl: c.thumbUrl,
          status: c.status,
          shots: c.shots,
          generationError: c.generationError,
          generationJobId: c.generationJobId,
          generationStartedAt: c.generationStartedAt,
          review: c.review,
          version: c.version,
          asset: c.asset,
          aspect: c.aspect,
          duration: c.duration,
          count: c.count,
          resolution: c.resolution,
        };
      });
      applyingHistoryRef.current = true;
      markDirty();
      setNodes(merged);
      setEdges(snap.edges);
      setGroups(snap.groups);
      setTitle(snap.title);
      setSelectedIds([]);
      setSelectedEdgeId(null);
      setSelectedGroupId(null);
      prevDocRef.current = { ...snap, nodes: merged };
      lastSigRef.current = docSig(merged, snap.edges, snap.groups, snap.title);
      window.setTimeout(() => {
        applyingHistoryRef.current = false;
      }, 900);
    },
    [docSig, markDirty],
  );

  const undo = useCallback(() => {
    const prev = undoStackRef.current[undoStackRef.current.length - 1];
    if (!prev) return;
    undoStackRef.current = undoStackRef.current.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current, snapshotDoc()];
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    applySnapshot(prev);
    showToast("已撤销");
  }, [applySnapshot, showToast, snapshotDoc]);

  const redo = useCallback(() => {
    const next = redoStackRef.current[redoStackRef.current.length - 1];
    if (!next) return;
    redoStackRef.current = redoStackRef.current.slice(0, -1);
    undoStackRef.current = [...undoStackRef.current, snapshotDoc()];
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    applySnapshot(next);
    showToast("已重做");
  }, [applySnapshot, showToast, snapshotDoc]);

  /* ---------- downstream / upstream node creation ---------- */
  const createLinkedNode = useCallback(
    (type: NodeType) => {
      const menu = downstreamMenu;
      if (!menu || consumedMenuRef.current === menu) return;
      consumedMenuRef.current = menu;
      const source = stateRef.current.nodes.find((n) => n.id === menu.nodeId);
      if (!source) {
        setDownstreamMenu(null);
        return;
      }
      const node = blankNode(type, menu.worldX, menu.worldY - TITLE_H);
      if (type === "compose") {
        const count = stateRef.current.nodes.filter((n) => n.type === "compose").length;
        node.title = `视频合成 ${count + 1}`;
      }
      const edge: CanvasEdge =
        menu.side === "out"
          ? { id: uid(), from: source.id, to: node.id }
          : { id: uid(), from: node.id, to: source.id };
      addNodes([node], [edge]);
      setDownstreamMenu(null);
      showToast(
        menu.side === "out"
          ? `已添加下游${TYPE_META[type].label}节点并连线`
          : `已添加上游${TYPE_META[type].label}节点并连线`,
      );
    },
    [addNodes, downstreamMenu, showToast],
  );

  // The big + on a selected node: menu floats beside the node.
  const openDownstreamMenu = useCallback(
    (node: CanvasNode) => {
      const st = stateRef.current;
      const screenX = (node.x + nodeW(node)) * st.viewport.k + st.viewport.x + 44;
      const screenY = (node.y + portY(node)) * st.viewport.k + st.viewport.y - 40;
      openDownstreamMenuAt({
        nodeId: node.id,
        side: "out",
        x: clamp(screenX, 8, Math.max(8, st.size.w - 232)),
        y: clamp(screenY, 8, Math.max(8, st.size.h - 420)),
        worldX: node.x + nodeW(node) + 120,
        worldY: node.y + TITLE_H,
      });
    },
    [openDownstreamMenuAt],
  );

  // v0.14.11: slim single-row quick-action bar docked at the TOP, right below
  // the canvas header (never floating over the node). On a clean node tap ONLY
  // the compact bottom generator sheet shows; this bar opens on demand from the
  // generator header's 「操作」 pill and is mutually exclusive with the bottom
  // sheet, so the two popups never appear together.
  const nodeTopActionBar = () => {
    if (dragActive || detailOpen) return null;
    if (!selectedIds.length) return null;
    const first = stateRef.current.nodes.find((n) => n.id === selectedIds[0]);
    if (!first) return null;
    const multi = selectedIds.length > 1;
    if (!nodeActionsOpen && !multi) return null;
    const node = first;
    const btn =
      "grid h-8 w-8 place-items-center rounded-full text-[#374151] transition hover:bg-black/5 active:scale-95";
    const pill = "inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 text-[11px] font-semibold transition active:scale-95";
    return (
      <div
        className="canvas-top-actions glass-strong"
        role="toolbar"
        aria-label={multi ? `已选 ${selectedIds.length} 个节点的操作栏` : `节点操作栏：${node.title}`}
        data-variant="top-node-actions"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {!multi && (
          <button
            type="button"
            aria-label="返回底部生成器"
            title="收起操作栏，回到生成器"
            onClick={() => setNodeActionsOpen(false)}
            className="inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white px-2.5 text-[11px] font-bold text-black shadow-sm transition hover:brightness-95 active:scale-95"
          >
            <IconChevronDown size={13} /> 生成
          </button>
        )}
        {multi && <span className="px-1.5 text-[11px] font-semibold text-[var(--dim)]">已选 {selectedIds.length}</span>}
        <button
          type="button"
          aria-label={multi ? `把选中的 ${selectedIds.length} 个节点加入对话` : "加入对话"}
          title="把节点带进右侧 Agent 对话，精确指代它"
          className={`${pill} bg-cyan-500/15 text-cyan-800 hover:bg-cyan-500/25`}
          onClick={() => joinChat(multi ? selectedIds : [node.id])}
        >
          <IconChat size={13} /> 加入对话
        </button>
        {!multi && (
          <>
            <button
              type="button"
              aria-label={`找上游节点（${neighborsOf(node.id, "up").length} 个）`}
              title="沿连接线找来源节点并定位"
              className={`${pill} bg-amber-400/20 text-amber-800 hover:bg-amber-400/30`}
              onClick={() => findNeighbors(node, "up")}
            >
              ← 上游 {neighborsOf(node.id, "up").length}
            </button>
            <button
              type="button"
              aria-label={`找下游节点（${neighborsOf(node.id, "down").length} 个）`}
              title="沿连接线找去向节点并定位"
              className={`${pill} bg-cyan-500/15 text-cyan-800 hover:bg-cyan-500/25`}
              onClick={() => findNeighbors(node, "down")}
            >
              下游 {neighborsOf(node.id, "down").length} →
            </button>
          </>
        )}
        {!multi && (
          <button type="button" aria-label={`打开节点详情：${node.title}`} title="打开节点详情"
            className={`${pill} bg-black/5 text-[#1f2937] hover:bg-black/10`}
            onClick={() => openNodeDetail(node.id)}>
            <IconExpand size={13} /> 详情
          </button>
        )}
        <button type="button" aria-label="复制节点" title="复制（Ctrl+D）" className={btn}
          onClick={() => duplicateNodes(multi ? selectedIds : [node.id])}>
          <IconCopy size={15} />
        </button>
        <button
          type="button"
          aria-label={
            multi
              ? `锁定选中的 ${selectedIds.length} 个资产`
              : node.locked
                ? `解锁资产：${node.title}`
                : `锁定资产：${node.title}`
          }
          aria-pressed={!multi && node.locked}
          title={
            !multi && node.locked
              ? "已锁定：不会被重做/删除/移动/编辑，点这里解锁"
              : "锁定资产：只改指定资产时其余不动，锁定的不会被重做/删除/移动"
          }
          className={`${pill} ${
            !multi && node.locked
              ? "bg-amber-300 text-[#3a2703] hover:brightness-105"
              : "bg-amber-400/20 text-amber-800 hover:bg-amber-400/30"
          }`}
          onClick={() =>
            multi
              ? setNodesLocked(selectedIds, true)
              : setNodesLocked([node.id], !node.locked)
          }
        >
          {!multi && node.locked ? <IconUnlock size={13} /> : <IconLock size={13} />}
          {!multi && node.locked ? "解锁" : "锁定"}
        </button>
        {!multi && !node.locked && node.type !== "config" && node.type !== "sequence" && (
          <button
            type="button"
            aria-label={`只重做这个资产：${node.title}，其余不动`}
            title="只重做这一个资产，其余节点一律不动"
            className={`${pill} bg-black/5 text-[#1f2937] hover:bg-black/10`}
            onClick={() => void handleGenerate(node)}
          >
            <IconTarget size={13} /> 只重做这个
          </button>
        )}
        {(node.type === "video" || node.type === "compose") && node.mediaUrl && !multi && (
          <button type="button" aria-label={`放大播放：${node.title}`} title="放大播放" className={btn}
            onClick={() => openVideoModal(node)}>
            <IconPlay size={15} />
          </button>
        )}
        {(node.type === "video" || node.type === "compose") && node.mediaUrl && !multi && (
          <button
            type="button"
            aria-label={`视频复刻：${node.title}`}
            title="视频复刻：拆解这条视频 → 干净首帧 + Muse Video 2 同款/换脸"
            className={`${pill} bg-cyan-500/15 text-cyan-800 hover:bg-cyan-500/25`}
            onClick={() => openReplica({ videoUrl: node.mediaUrl, title: node.title })}
          >
            <IconRedo size={13} /> 复刻
          </button>
        )}
        {(node.type === "video" || node.type === "compose") && node.mediaUrl && !multi && (
          <button
            type="button"
            aria-label={`加入待发布：${node.title}`}
            title="加入待发布队列，选平台、写文案、全自动发布"
            className={`${pill} bg-rose-400/15 text-rose-800 hover:bg-rose-400/25`}
            onClick={() => addToPublish(node.id)}
          >
            <IconFilm size={13} /> 加入待发布
          </button>
        )}
        {(node.type === "video" || node.type === "compose") && !multi && (
          <button
            type="button"
            aria-label={node.referenceVideo ? `取消参考视频：${node.title}` : `设为参考视频：${node.title}`}
            aria-pressed={node.referenceVideo}
            title="设为参考视频：连到生成配置/视频节点计入参考视频槽位，生成时参考其动作/运镜/节奏"
            className={`${pill} ${
              node.referenceVideo
                ? "bg-rose-400 text-black hover:brightness-105"
                : "bg-rose-400/15 text-rose-800 hover:bg-rose-400/25"
            }`}
            onClick={() => toggleReferenceVideo(node)}
          >
            <IconVideo size={13} /> {node.referenceVideo ? "参考视频✓" : "设为参考视频"}
          </button>
        )}
        {node.mediaUrl && !multi && (
          <MediaLink aria-label="下载媒体" title="下载" className={btn} href={node.mediaUrl} download target="_blank" rel="noreferrer">
            <IconDownload size={15} />
          </MediaLink>
        )}
        {!multi && (
          <button type="button" aria-label="改名" title="改名" className={btn} onClick={() => setRenamingId(node.id)}>
            <IconPencil size={15} />
          </button>
        )}
        <button type="button" aria-label="打组" title="打组（Ctrl+G）" className={btn} onClick={() => groupSelected()}>
          <IconGroup size={15} />
        </button>
        <button type="button" aria-label="删除节点" title="删除（Delete）"
          className="grid h-8 w-8 place-items-center rounded-full text-rose-600 transition hover:bg-rose-500/15 active:scale-95"
          onClick={() => deleteNodes(multi ? selectedIds : [node.id])}>
          <IconTrash size={15} />
        </button>
      </div>
    );
  };

  // v0.11.3: ALL hooks MUST run before the `if (!loaded)` early returns
  // below. Previously these keep-alive useEffects sat after the early
  // return, so the first render (loaded=false) ran fewer hooks than the
  // loaded render → React "Rendered more hooks than during the previous
  // render" crash → top-level ErrorBoundary 「画布没打开」 on every canvas
  // open. Keep them here above every early return.
  const autopilotSummary = autopilotStageLabel(nodes, autopilotState);
  const hasAutopilotRun = Object.keys(autopilotState.runs ?? {}).length > 0;
  const keepAlive = computeKeepAliveState({
    autopilotEnabled: autopilotState.enabled,
    autopilotLabel: autopilotSummary.label,
    autopilotProgress: formatAutopilotProgress(autopilotSummary),
    autopilotTotal: autopilotSummary.total,
    autopilotDone: autopilotSummary.done,
    autopilotRunning: autopilotSummary.running,
    generatingNodes: nodes.filter((n) => n.status === "generating").length,
    runningJobs: genJobs.filter((j) => j.status === "running").length,
    queuedJobs: genJobs.filter((j) => j.status === "queued").length,
    agentActive,
  });
  const keepAliveKey = `${keepAlive.active ? 1 : 0}|${keepAlive.title}|${keepAlive.text}`;
  useEffect(() => {
    try {
      window.MuseAndroid?.updateKeepAlive?.(keepAlive.active, keepAlive.title, keepAlive.text);
    } catch {
      /* bridge unavailable (web/Windows) */
    }
  }, [keepAliveKey]);
  useEffect(
    () => () => {
      try {
        window.MuseAndroid?.updateKeepAlive?.(false, "", "");
      } catch {
        /* ignore */
      }
    },
    [],
  );

  // v0.14.7: Android hardware / gesture back — layered from the top-most
  // modal / menu / panel / sheet down to the canvas, then back to 首页.
  // Each press closes exactly ONE layer and answers "handled".
  useMuseBackHandler(() => {
    // v0.14.11: 参考库 modal closes first (PoseAtlasModal also registers its
    // own detail→grid→close handler; this is the App-level guarantee).
    if (poseAtlasOpen) { setPoseAtlasOpen(false); return true; }
    if (videoModalId) { setVideoModalId(null); return true; }
    if (imageModalId) { setImageModalId(null); return true; }
    if (confirmGate) {
      setConfirmGate(null);
      confirmActionRef.current = null;
      gateRejectRef.current?.(new Error("已取消生成：节点已建好留在画布上，想生成时点节点「立即生成」就行。"));
      gateRejectRef.current = null;
      return true;
    }
    if (confirmClear) { setConfirmClear(false); return true; }
    if (templatePickerOpen) { setTemplatePickerOpen(false); return true; }
    if (neighborMenu) { setNeighborMenu(null); return true; }
    if (reviewListOpen) { setReviewListOpen(null); return true; }
    if (usageOpen) { setUsageOpen(false); return true; }
    if (publishOpen) { setPublishOpen(false); return true; }
    if (powerToolsKind) { setPowerToolsKind(null); return true; }
    if (apiKeysOpen) { setApiKeysOpen(false); return true; }
    if (skillCenterOpen) { setSkillCenterOpen(false); return true; }
    if (artTextOpen) { setArtTextOpen(false); return true; }
    if (planOpen) { setPlanOpen(false); return true; }
    if (compareIds || comparePickerOpen || compareVersion) {
      setCompareIds(null);
      setComparePickerOpen(false);
      setCompareVersion(null);
      return true;
    }
    if (inspirationOpen) { setInspirationOpen(false); return true; }
    if (musicMvOpen) { setMusicMvOpen(false); return true; }
    if (ecommerceMasterOpen) { setEcommerceMasterOpen(false); return true; }
    if (dramaMasterOpen) { setDramaMasterOpen(false); return true; }
    if (replicaOpen) { setReplicaOpen(false); return true; }
    if (studioOpen) {
      if (closeOpenGlassSelect()) return true;
      setStudioOpen(false);
      return true;
    }
    if (agentOpen) { closeAgentPanel(); return true; }
    if (startCardsOpen && nodes.length > 0) { setStartCardsOpen(false); return true; }
    if (contextMenu) { setContextMenu(null); return true; }
    if (createMenu) { setCreateMenu(null); return true; }
    if (downstreamMenu) { setDownstreamMenu(null); return true; }
    if (permissionMenuOpen) { setPermissionMenuOpen(false); return true; }
    if (projectMenu) { setProjectMenu(false); return true; }
    if (quickToolsOpen) { setQuickToolsOpen(false); return true; }
    if (moreMenuOpen) { setMoreMenuOpen(false); return true; }
    if (mobilePlusOpen) { setMobilePlusOpen(false); return true; }
    if (mobileMoreOpen) { setMobileMoreOpen(false); return true; }
    if (railPanel) { setRailPanel(null); return true; }
    if (detailNodeId) { setDetailNodeId(null); return true; }
    if (timelineOpen) { setTimelineOpen(false); return true; }
    if (swapConnect) { setSwapConnect(null); return true; }
    if (nodeActionsOpen) { setNodeActionsOpen(false); return true; }
    if (selectedIds.length > 0 || selectedEdgeId || selectedGroupId) {
      setSelectedIds([]);
      setSelectedEdgeId(null);
      setSelectedGroupId(null);
      setGeneratorCollapsed(false);
      allowGenerator();
      return true;
    }
    // Canvas root: hardware back returns to 首页 instead of exiting the app.
    void onBackHome();
    return true;
  });
  // v0.14.11: clear the top action bar whenever nothing is selected.
  // (Placed BEFORE the `if (!loaded)` early returns — hooks must run on
  // every render or React throws "Rendered more hooks than during the
  // previous render".)
  useEffect(() => {
    if (!selectedIds.length || detailNodeId) setNodeActionsOpen(false);
  }, [selectedIds.length, detailNodeId]);
  useEffect(
    () => () => {
      if (pinchRafRef.current !== null) {
        window.cancelAnimationFrame(pinchRafRef.current);
        pinchRafRef.current = null;
      }
    },
    [],
  );
  // v0.14.14: touch / pinch / Android edge-gesture guard. Non-passive native
  // listeners (React synthetic touchmove is passive) let the canvas own
  // multi-touch and active drags without preventing normal panel scrolling.
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const onTouchStart = (ev: TouchEvent) => {
      if (ev.touches.length >= 2) {
        if (longPressRef.current) {
          window.clearTimeout(longPressRef.current.timer);
          longPressRef.current = null;
        }
        pendingEdgeRef.current = null;
        if (ev.cancelable) ev.preventDefault();
      }
    };
    const onTouchMove = (ev: TouchEvent) => {
      if (
        !shouldPreventCanvasTouchMove({
          touchCount: ev.touches.length,
          gestureActive: gestureRef.current !== null,
          targetInsideSurface: true,
        })
      ) {
        return;
      }
      if (ev.cancelable) ev.preventDefault();
    };
    const onGesture = (ev: Event) => {
      if (ev.cancelable) ev.preventDefault();
    };
    el.addEventListener("touchstart", onTouchStart, { passive: false });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("gesturestart", onGesture, { passive: false });
    el.addEventListener("gesturechange", onGesture, { passive: false });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("gesturestart", onGesture);
      el.removeEventListener("gesturechange", onGesture);
    };
  }, [loaded]);
  // Full-screen load states only before the first successful load.
  // Once the canvas is open, a failed background refetch keeps the
  // canvas on screen (one toast, see effect above) — it must never
  // bounce the user back to 正在打开/重新打开 in a loop.
  if (!loaded) {
    if (canvasQuery.isError) {
      const loadErrorText =
        canvasQuery.error instanceof Error ? canvasQuery.error.message.trim() : "";
      const localMissing =
        canvasQuery.error instanceof ActionError &&
        canvasQuery.error.code === "LOCAL_NOT_FOUND";
      return (
        <div className="grid h-dvh place-items-center bg-[var(--bg)] px-6 text-center">
          <div className="space-y-3">
            <p className="text-[var(--text)]">
              {loadErrorText
                ? `画布没打开：${loadErrorText}`
                : "画布没打开，可能是网络抖了一下。节点和生成好的图片视频都还在，点下面重新打开。"}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {!localMissing && (
                <button type="button" onClick={hardReopenCanvas}
                  className="min-h-11 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black">
                  重新打开画布
                </button>
              )}
              <button type="button" aria-label="返回主页" onClick={() => void onBackHome()}
                className={`min-h-11 rounded-full px-6 py-2.5 text-sm ${localMissing ? "bg-white font-semibold text-black" : "border border-white/15 text-[var(--text)]"}`}>
                返回主页
              </button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="grid h-dvh place-items-center bg-[var(--bg)] px-6 text-[var(--dim)]">
        <div className="w-full max-w-md space-y-4">
          <div className="grid grid-cols-3 gap-3" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
                <div className="h-3 w-2/3 rounded bg-white/10" />
                <div className="mt-3 h-20 rounded-xl bg-white/5" />
                <div className="mt-3 h-3 w-1/2 rounded bg-white/10" />
              </div>
            ))}
          </div>
          <p className="text-center text-sm">
            {canvasQuery.failureCount > 0
              ? `正在自动重试打开画布（第 ${canvasQuery.failureCount + 1} 次）…`
              : "正在打开画布…"}
          </p>
          {loadSlow && (
            <div className="space-y-2 text-center">
              <p className="text-xs">打开得有点慢，正在自动重试，可能是网络或后台生成占着。数据不会丢，可以再等一下，或点重新打开。</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" onClick={hardReopenCanvas}
                  className="min-h-11 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black">
                  重新打开画布
                </button>
                <button type="button" aria-label="返回主页" onClick={() => void onBackHome()}
                  className="min-h-11 rounded-full border border-white/15 px-6 py-2.5 text-sm text-[var(--text)]">
                  返回主页
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Left icon rail: node types first, then character /
  // skills / assets / workflow / files / upload. Every icon acts.
  const railBtn = (label: string, icon: ReactNode, onClick: () => void, active = false) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
      className={`grid h-11 w-11 place-items-center rounded-xl transition sm:h-10 sm:w-11 ${
        active ? "bg-white/10 text-white" : "text-[#b9b9c2] hover:bg-white/5 hover:text-white"
      }`}
    >
      {icon}
    </button>
  );
  const railPanelBtn = (panel: Exclude<RailPanel, null>, label: string, icon: ReactNode) =>
    railBtn(
      label,
      icon,
      () => {
        setRailPanel((cur) => (cur === panel ? null : panel));
        setProjectMenu(false);
      },
      railPanel === panel,
    );

  const videoModalNode = videoModalId ? (nodeById.get(videoModalId) ?? null) : null;
  const imageModalNode = imageModalId ? (nodeById.get(imageModalId) ?? null) : null;
  const detailNode = detailNodeId ? (nodeById.get(detailNodeId) ?? null) : null;
  const detailGroup = detailNode?.groupId
    ? (groups.find((g) => g.id === detailNode.groupId) ?? null)
    : null;
  // v0.14.7: single-sheet mutual exclusion + render-level guard.
  // detailOpen && composerExpanded must be impossible at render time.
  const detailOpen = Boolean(detailNode);
  const composerAvailable =
    Boolean(selectedNode) &&
    selectedNode?.type !== "config" &&
    !dragActive &&
    !connecting &&
    !downstreamMenu &&
    // v0.14.11: the slim top action bar and the bottom generator sheet are
    // mutually exclusive — never two popups at once.
    !nodeActionsOpen &&
    !(generatorSuppressed && generatorSuppressedFor === selectedNode?.id);
  const composerVisible = composerAvailable && !detailOpen;
  const composerExpanded = composerVisible && !generatorCollapsed;


  const contextNode = contextMenu?.nodeId ? nodeById.get(contextMenu.nodeId) : undefined;
  const contextGroup = contextMenu?.groupId ? groups.find((g) => g.id === contextMenu.groupId) : undefined;
  return (
    <div
      className="lg-app relative z-[1] h-dvh overflow-hidden bg-[var(--bg)] text-[var(--text)]"
      data-device-tier={tier}
      data-mobile-ui={isMobileUi ? "true" : undefined}
      data-viewport-k={k.toFixed(3)}
    >
      <main ref={wrapRef} className="absolute inset-0">
        <div
          ref={surfaceRef}
          className={`absolute inset-0 touch-none select-none ${spaceDown ? "cursor-grabbing" : "cursor-grab"}`}
          style={{
            // v0.14.14: explicit touch/overscroll guard so Android/vivo edge
            // gestures and browser pinch-zoom never fight canvas drag.
            touchAction: "none",
            overscrollBehavior: "contain",
            WebkitUserSelect: "none",
            // v0.13.9: transparent canvas over the fixed scenic wallpaper —
            // only a fine light dot grid follows pan, so the glass surfaces
            // (top bar, panels, nodes, dialogs) refract the dunes/ridge photo.
            backgroundImage:
              "radial-gradient(circle, rgba(17,24,39,0.12) 1px, transparent 1.3px)",
            backgroundSize: `${26 * k}px ${26 * k}px`,
            backgroundPosition: `${viewport.x}px ${viewport.y}px`,
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            const world = toWorld(e.clientX, e.clientY);
            dropFiles(Array.from(e.dataTransfer.files), world.x, world.y);
          }}
        >
          <div
            ref={worldRef}
            className="canvas-world absolute left-0 top-0"
            style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${k})`, transformOrigin: "0 0", transition: "none" }}
          >
            {/* group frames */}
            {groups.map((group) => {
              const b = groupBounds.get(group.id);
              if (!b) return null;
              const active = selectedGroupId === group.id;
              return (
                <div
                  key={group.id}
                  data-group-frame={group.id}
                  data-group-locked={group.locked || undefined}
                  className="absolute rounded-3xl border border-dashed"
                  style={{
                    left: b.x,
                    top: b.y,
                    width: b.w,
                    height: b.h,
                    // Locked （防误触） reads amber, unlocked cyan.
                    borderColor: group.locked
                      ? active
                        ? "rgba(251,191,36,0.85)"
                        : "rgba(251,191,36,0.45)"
                      : active
                        ? "rgba(34,211,238,0.7)"
                        : "rgba(34,211,238,0.3)",
                    background: group.locked
                      ? "rgba(251,191,36,0.045)"
                      : "rgba(34,211,238,0.04)",
                    zIndex: 0,
                  }}
                >
                  <div
                    data-group-title={group.id}
                    className="flex cursor-grab items-center gap-2 px-3 pt-2 active:cursor-grabbing"
                    title={
                      group.locked
                        ? "拖动组标题整组移动（锁定只防组内节点单独拖动/删除）；右下角手柄拖动整组缩放"
                        : "拖动组标题整组移动；右下角手柄拖动整组缩放"
                    }
                  >
                    <span className={group.locked ? "text-amber-300" : "text-cyan-300"}>
                      <IconGroup size={14} />
                    </span>
                    <input
                      aria-label={`组名：${group.title}`}
                      value={group.title}
                      disabled={group.locked}
                      title={group.locked ? "已锁定，解锁后才能改组名" : undefined}
                      {...FIELDS.saveCanvas.groups.title}
                      onChange={(e) => {
                        markDirty();
                        setGroups((list) => list.map((g) => (g.id === group.id ? { ...g, title: e.target.value } : g)));
                      }}
                      className={`min-w-0 flex-1 bg-transparent text-[13px] font-medium outline-none disabled:cursor-default ${group.locked ? "text-amber-100" : "text-cyan-100"}`}
                    />
                    <button
                      type="button"
                      aria-label={group.locked ? `解锁组：${group.title}` : `锁定组防误触：${group.title}`}
                      aria-pressed={group.locked}
                      title={
                        group.locked
                          ? "解锁这一组：解锁后可拖动整组、解组、删除组内节点"
                          : "锁定这一组防误触：组内节点拖不动、删不掉，点节点仍可看详情"
                      }
                      onClick={() => setGroupLocked(group.id, !group.locked)}
                      className={`flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition active:scale-[0.98] ${
                        group.locked
                          ? "bg-amber-300 text-[#3a2703] hover:brightness-110"
                          : "bg-white/8 text-[#d8d8de] hover:bg-white/15"
                      }`}
                    >
                      {group.locked ? <IconUnlock size={12} /> : <IconLock size={12} />}
                      {group.locked ? "解锁" : "锁定"}
                    </button>
                    <button
                      type="button"
                      aria-label={`缩小整组：${group.title}`}
                      title="整组缩小（组内节点一起缩小，其它组不动）"
                      onClick={() => scaleGroup(group.id, 1 / 1.18)}
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/8 text-sm font-bold text-[#d8d8de] transition hover:bg-white/15 active:scale-[0.95]"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      aria-label={`放大整组：${group.title}`}
                      title="整组放大（组内节点一起放大，其它组不动）"
                      onClick={() => scaleGroup(group.id, 1.18)}
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/8 text-sm font-bold text-[#d8d8de] transition hover:bg-white/15 active:scale-[0.95]"
                    >
                      ＋
                    </button>
                    {(() => {
                      const scriptInGroup = b.members.find(
                        (n) => n.studioRole === "episode-script" || (n.type === "script" && n.shots.length),
                      );
                      if (!scriptInGroup) return null;
                      const frameCount = b.members.filter(
                        (n) => n.studioRole === "storyboard-frame",
                      ).length;
                      const shotCount = scriptInGroup.shots.filter((sh) => sh.visual.trim()).length;
                      return (
                        <button
                          type="button"
                          aria-label={`补分镜图：${group.title}`}
                          title="按三视图逐镜补齐分镜图（已生成的跳过，不耗视频额度）"
                          onClick={() => generateShots(scriptInGroup)}
                          className="flex shrink-0 items-center gap-1 rounded-full bg-amber-300 px-2.5 py-1 text-[11px] font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
                        >
                          <IconImage size={12} /> 补分镜图{frameCount < shotCount ? ` ${frameCount}/${shotCount}` : ""}
                        </button>
                      );
                    })()}
                    {b.members.some(
                      (n) =>
                        !n.locked &&
                        (n.type === "image" || n.type === "video" || n.type === "audio") &&
                        n.studioRole !== "timeline" &&
                        n.review !== "discarded" &&
                        n.status !== "done" &&
                        n.status !== "generating",
                    ) && (
                      <button
                        type="button"
                        aria-label={`整组生成：${group.title}`}
                        title="生成组内还没生成的节点"
                        onClick={() => groupGenerate(group)}
                        className="flex shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
                      >
                        <IconSparkles size={12} /> 整组生成
                      </button>
                    )}
                    {b.members.some((n) => n.review === "pending") && (
                      <button
                        type="button"
                        aria-label={`整组确认：${group.title}`}
                        title="把组内待确认节点全部确认"
                        onClick={() => groupConfirm(group)}
                        className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-400/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300 transition hover:bg-emerald-400/25 active:scale-[0.98]"
                      >
                        <IconCheck size={12} /> 整组确认
                      </button>
                    )}
                  </div>
                  <div
                    data-group-scale={group.id}
                    role="button"
                    aria-label={`拖动缩放整组：${group.title}`}
                    title="拖动缩放整组（往外拖放大、往里拖缩小）"
                    className="absolute z-10 grid cursor-nwse-resize place-items-center rounded-full border border-white/25 bg-[#141824]/90 text-[11px] text-cyan-200 shadow-lg"
                    style={{
                      width: 30 / k,
                      height: 30 / k,
                      right: -15 / k,
                      bottom: -15 / k,
                      fontSize: 13 / k,
                    }}
                  >
                    ⤡
                  </div>
                </div>
              );
            })}

            <svg className="absolute left-0 top-0 overflow-visible" width="1" height="1" aria-hidden="true" style={{ zIndex: 1 }}>
              {edges.map((edge) => {
                const from = nodeById.get(edge.from);
                const to = nodeById.get(edge.to);
                if (!from || !to) return null;
                const x1 = from.x + nodeW(from);
                const y1 = from.y + portY(from);
                const x2 = to.x;
                const y2 = to.y + portY(to);
                const d = edgePath(x1, y1, x2, y2);
                const selected = edge.id === selectedEdgeId;
                const hovered = edge.id === hoverEdgeId;
                const isUp = edgeFocus.upEdges.has(edge.id);
                const isDown = edgeFocus.downEdges.has(edge.id);
                const highlighted = selected || hovered || isUp || isDown;
                const focusDimmed = edgeFocus.active && !highlighted;
                // v0.10.2: color-code by function (script→image amber,
                // image→video cyan, video→compose violet, audio→compose
                // emerald, fallback slate) and keep lines thin + calm.
                const accent = edgeAccentColor(from.type, to.type);
                const activeEdge = edgeIsActive(from.status, to.status);
                const screenW = edgeCoreWidth({
                  selected,
                  hovered,
                  highlighted,
                  visible: edgesVisible,
                });
                const stroke = selected || hovered
                  ? accent
                  : isUp
                    ? "#fbbf24"
                    : isDown
                      ? "#22d3ee"
                      : edgesVisible
                        ? accent
                        : "#5b6b82";
                const opacity = focusDimmed
                  ? 0.22
                  : edgesVisible || highlighted
                    ? activeEdge
                      ? 0.95
                      : 0.66
                    : 0.4;
                const arrow = 7 / k;
                return (
                  <g key={edge.id} opacity={opacity}>
                    <path d={d} fill="none" stroke="transparent" strokeWidth={20 / k}
                      style={{ pointerEvents: "stroke", cursor: "pointer" }}
                      onPointerDown={() => {
                        // 不拦截：拖动照常平移画布；松手时没移动才算点选连线。
                        pendingEdgeRef.current = edge.id;
                      }}
                      onPointerEnter={() => setHoverEdgeId(edge.id)}
                      onPointerLeave={() =>
                        setHoverEdgeId((cur) => (cur === edge.id ? null : cur))
                      }>
                      <title>{`${from.title} → ${to.title}`}</title>
                    </path>
                    {/* faint halo only on selected / active edges — never on every line */}
                    {(selected || hovered || activeEdge || isUp || isDown) && (
                      <path d={d} fill="none" stroke={accent} strokeOpacity={0.18}
                        strokeWidth={(screenW + 2.6) / k} strokeLinecap="round"
                        style={{ pointerEvents: "none" }} />
                    )}
                    <path d={d} fill="none" stroke={stroke}
                      strokeWidth={screenW / k} strokeLinecap="round"
                      style={{ pointerEvents: "none" }} />
                    {/* lightweight CSS dash flow: gentle idle, faster on generating edges */}
                    {(highlighted || edgesVisible) && !focusDimmed && (
                      <path d={d} fill="none" className={activeEdge ? "edge-flow edge-flow-active" : "edge-flow"}
                        stroke={highlighted || activeEdge ? "#ffffff" : accent}
                        strokeOpacity={highlighted ? 0.9 : activeEdge ? 0.75 : 0.36}
                        strokeWidth={(highlighted ? 1.4 : activeEdge ? 1.25 : 1.05) / k}
                        strokeDasharray={highlighted || activeEdge ? `${7 / k} ${7 / k}` : `${5 / k} ${11 / k}`}
                        strokeLinecap="round"
                        style={{ pointerEvents: "none" }} />
                    )}
                    {/* arrowhead at the target port */}
                    <polygon
                      points={`${x2},${y2} ${x2 - arrow},${y2 - arrow * 0.55} ${x2 - arrow},${y2 + arrow * 0.55}`}
                      fill={stroke}
                      style={{ pointerEvents: "none" }}
                    />
                    <circle cx={x1} cy={y1} r={(activeEdge ? 2.6 : 2.1) / k} fill={stroke} style={{ pointerEvents: "none" }} />
                    {/* tiny colored port dot at the target so the type color reads on both ends */}
                    <circle cx={x2 - arrow * 1.5} cy={y2} r={1.5 / k} fill={accent} fillOpacity={0.9} style={{ pointerEvents: "none" }} />
                  </g>
                );
              })}
              {connecting &&
                (() => {
                  const node = nodeById.get(connecting.nodeId);
                  if (!node) return null;
                  const px = connecting.side === "out" ? node.x + nodeW(node) : node.x;
                  const py = node.y + portY(node);
                  // Hovering a target node: the line end snaps to
                  // its facing port, so the connection reads as
                  // already made before the finger lifts.
                  const target = connecting.targetId ? nodeById.get(connecting.targetId) : undefined;
                  const tx = target
                    ? connecting.side === "out"
                      ? target.x
                      : target.x + nodeW(target)
                    : connecting.x;
                  const ty = target ? target.y + portY(target) : connecting.y;
                  const d = connecting.side === "out" ? edgePath(px, py, tx, ty) : edgePath(tx, ty, px, py);
                  return (
                    <g style={{ pointerEvents: "none" }}>
                      <path d={d} fill="none" stroke="#22d3ee"
                        strokeWidth={(target ? 3.4 : 2.4) / k}
                        strokeDasharray={target ? undefined : `${7 / k} ${6 / k}`}
                        strokeLinecap="round" />
                      <circle cx={tx} cy={ty} r={(target ? 6 : 4) / k} fill="#22d3ee" />
                    </g>
                  );
                })()}
            </svg>

            {nodes.map((node) => (
              <NodeCard
                key={node.id}
                node={node}
                selected={selectedIds.includes(node.id)}
                highlighted={node.id === highlightId}
                dimmed={edgeFocus.active && !edgeFocus.related.has(node.id)}
                hideFloating={dragActive}
                connectTarget={connecting?.targetId === node.id}
                k={k}
                renaming={renamingId === node.id}
                genJob={genJobs.find((j) => j.id === node.generationJobId) ?? null}
                inView={
                  size.w === 0 ||
                  (node.x * k + viewport.x + nodeW(node) * k > 0 &&
                    node.x * k + viewport.x < size.w &&
                    node.y * k + viewport.y + nodeHeight(node) * k > 0 &&
                    node.y * k + viewport.y < size.h)
                }
                nearView={
                  size.w === 0 ||
                  (node.x * k + viewport.x + nodeW(node) * k > -900 &&
                    node.x * k + viewport.x < size.w + 900 &&
                    node.y * k + viewport.y + nodeHeight(node) * k > -900 &&
                    node.y * k + viewport.y < size.h + 900)
                }
                onPatch={patchNode}
                onRenameDone={() => setRenamingId(null)}
                onGenerateShots={generateShots}
                onFillStoryboard={fillStoryboardForVideo}
                onRetry={(n) => void handleGenerate(n)}
                onReshoot={handleReshoot}
                onOpenVideo={openVideoModal}
                onOpenImage={openImageModal}
                onRetryPoster={retryPoster}
                upstreamClips={edges
                  .filter((e) => e.to === node.id)
                  .map((e) => nodeById.get(e.from))
                  .filter((n): n is CanvasNode => Boolean(n))
                  .sort((a, b) =>
                    a.title.localeCompare(b.title, "zh-CN", { numeric: true }),
                  )}
                downstreamNodes={
                  node.type === "config"
                    ? edges
                        .filter((e) => e.from === node.id)
                        .map((e) => nodeById.get(e.to))
                        .filter((n): n is CanvasNode => Boolean(n))
                    : []
                }
                assembledPrompt={
                  node.type === "config"
                    ? assembleConfigPrompt(
                        node,
                        edges
                          .filter((e) => e.to === node.id)
                          .map((e) => nodeById.get(e.from))
                          .filter((n): n is CanvasNode => Boolean(n)),
                        nodes,
                      ).prompt
                    : ""
                }
                queueAhead={queueAheadByJobId.get(node.generationJobId ?? "") ?? 0}
                onAddDownstream={openDownstreamMenu}
                onConfigGenerate={(n) => void handleGenerate(n)}
                onCancelGenerate={(n) => void handleCancelGenerate(n)}
                sequenceClips={node.type === "sequence" ? sequenceClipsOf(node) : []}
                onSequenceReorder={(seq, ids) => patchNode(seq.id, { sequenceIds: ids })}
                onSequenceToTimeline={sequenceToTimeline}
                onSequenceAddSelected={sequenceAddSelected}
                onCreateSample={generateSampleInPlace}
                onConfirmSample={confirmSampleToFinal}
                groupTitle={groups.find((g) => g.id === node.groupId)?.title ?? ""}
                groupLocked={Boolean(
                  node.groupId && groups.find((g) => g.id === node.groupId)?.locked,
                )}
                onOpenDetail={(n) => {
                  setSelectedIds([n.id]);
                  setSelectedEdgeId(null);
                  openNodeDetail(n.id);
                }}
              />
            ))}

            {!dragActive && selectedEdge && selectedEdgeMid && (() => {
              const fromNode = nodeById.get(selectedEdge.from);
              const toNode = nodeById.get(selectedEdge.to);
              if (!fromNode || !toNode) return null;
              return (
                <div
                  className="glass-strong absolute z-20 flex max-w-[420px] items-center gap-1 rounded-full py-1 pl-3 pr-1 shadow-lg"
                  style={{ left: selectedEdgeMid.x, top: selectedEdgeMid.y, transform: `translate(-50%, -50%) scale(${1 / k})` }}
                  onPointerDown={(e) => e.stopPropagation()}
                  role="toolbar"
                  aria-label={`连线：${fromNode.title} 到 ${toNode.title}`}
                >
                  <span className="min-w-0 truncate text-xs font-medium text-cyan-100">
                    {fromNode.title} <span className="text-cyan-300">→</span> {toNode.title}
                    {selectedEdge.kind === "person-swap" && (
                      <span className="ml-1.5 rounded-full bg-amber-400/25 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">换人物</span>
                    )}
                    {selectedEdge.kind === "product-swap" && (
                      <span className="ml-1.5 rounded-full bg-emerald-400/25 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">换品</span>
                    )}
                  </span>
                  {(
                    [
                      { kind: "person-swap" as const, label: "换人物" },
                      { kind: "product-swap" as const, label: "换品" },
                      { kind: "" as const, label: "普通" },
                    ]
                  ).map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      aria-label={`把这条连线设为${opt.label}连线`}
                      aria-pressed={(selectedEdge.kind ?? "") === opt.kind}
                      onClick={() => {
                        markDirty();
                        setEdges((list) =>
                          list.map((e) =>
                            e.id === selectedEdge.id ? { ...e, kind: opt.kind } : e,
                          ),
                        );
                        showToast(
                          opt.kind === "person-swap"
                            ? "已设为换人物连线：生成时只换人物"
                            : opt.kind === "product-swap"
                              ? "已设为换品连线：生成时只换商品"
                              : "已设为普通连线",
                        );
                      }}
                      className={`shrink-0 rounded-full px-2 py-1.5 text-[11px] font-medium ${
                        (selectedEdge.kind ?? "") === opt.kind
                          ? "bg-cyan-300 font-semibold text-[#04121d]"
                          : "bg-white/[0.07] text-[#c9c9d1] hover:bg-white/12"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                  <button type="button" aria-label={`定位上游节点：${fromNode.title}`}
                    onClick={() => locateNode(fromNode)}
                    className="shrink-0 rounded-full bg-amber-400/15 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-400/25">
                    定位上游
                  </button>
                  <button type="button" aria-label={`定位下游节点：${toNode.title}`}
                    onClick={() => locateNode(toNode)}
                    className="shrink-0 rounded-full bg-cyan-400/15 px-2.5 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-400/25">
                    定位下游
                  </button>
                  <button type="button" aria-label="删除这条连线" title="删除连线（Delete）"
                    onClick={() => {
                      markDirty();
                      setEdges((list) => list.filter((edge) => edge.id !== selectedEdge.id));
                      setSelectedEdgeId(null);
                      showToast("连线已删除");
                    }}
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-cyan-200 hover:bg-rose-500/20 hover:text-rose-200">
                    <IconX size={14} />
                  </button>
                </div>
              );
            })()}
          </div>

          {!isMobileUi && (nodes.length === 0 || startCardsOpen) && (
            <div className={`absolute inset-0 z-20 grid place-items-center overflow-y-auto py-20 pl-[68px] pr-3 sm:px-4 sm:py-16 ${nodes.length > 0 ? "bg-black/45 backdrop-blur-[2px]" : ""}`}
              onClick={(e) => {
                // Backdrop tap closes the start cards (only when the
                // canvas has nodes behind them; on an empty canvas
                // this IS the empty state).
                if (nodes.length > 0 && e.target === e.currentTarget) setStartCardsOpen(false);
              }}>
              <div className="w-full max-w-2xl">
                <div className="relative text-center">
                  <p className="text-[15px] text-[#c9c9d1]">
                    双击画布
                    <span className="glass-circle mx-3 inline-grid h-9 w-9 translate-y-2.5 place-items-center rounded-full text-cyan-300">
                      <IconSparkles size={16} />
                    </span>
                    创建节点
                  </p>
                  {nodes.length > 0 && (
                    <button type="button" aria-label="关闭起始卡" onClick={() => setStartCardsOpen(false)}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="glass-circle absolute right-0 top-0 grid h-10 w-10 place-items-center rounded-full text-[#c9c9d1] hover:text-white">
                      <IconX size={15} />
                    </button>
                  )}
                </div>
                {/* 开始入口统一小卡管理：一个面板内小尺寸网格，
                    图标+标题+一行说明，不占大片画布 */}
                <div className="glass-soft mx-auto mt-6 grid max-w-xl grid-cols-2 gap-1.5 rounded-[24px] border border-white/10 p-2 sm:grid-cols-3">
                  {[
                    {
                      label: "从素材开始",
                      desc: "上传本地素材",
                      icon: <IconFolder size={18} />,
                      color: "#38bdf8",
                      action: () => {
                        uploadTargetRef.current = null;
                        mediaInputRef.current?.click();
                      },
                    },
                    {
                      label: "从模板开始",
                      desc: "挑模板自由编辑",
                      icon: <IconTemplate size={18} />,
                      color: "#a78bfa",
                      action: () => {
                        setStartCardsOpen(false);
                        setTemplatePickerOpen(true);
                      },
                    },
                    {
                      label: "从角色开始",
                      desc: "设计角色形象",
                      icon: <IconCharacter size={18} />,
                      color: "#fb7185",
                      action: startFromCharacter,
                    },
                    {
                      label: "从灵感开始",
                      desc: "流程卡一键套用",
                      icon: <IconBulb size={18} />,
                      color: "#22d3ee",
                      action: () => {
                        setStartCardsOpen(false);
                        setInspirationOpen(true);
                      },
                    },
                    {
                      label: "电商大师",
                      desc: "套图9张·主图视频·优化",
                      icon: <IconCart size={18} />,
                      color: "#fcd34d",
                      action: () => {
                        setStartCardsOpen(false);
                        setEcommerceMasterOpen(true);
                      },
                    },
                    {
                      label: "短剧大师",
                      desc: "剧本/出海·28风格·5–30集",
                      icon: <IconClapper size={18} />,
                      color: "#fda4af",
                      action: () => {
                        setStartCardsOpen(false);
                        setDramaMasterOpen(true);
                      },
                    },
                    {
                      label: "从短剧开始",
                      desc: "大纲→三视图→成片",
                      icon: <IconClapper size={18} />,
                      color: "#fb7185",
                      action: openStudio,
                    },
                    {
                      label: "视频复刻",
                      desc: "1段视频一键同款/换脸",
                      icon: <IconRedo size={18} />,
                      color: "#22d3ee",
                      action: () => openReplica(),
                    },
                  ].map((card) => (
                    <button key={card.label} type="button" aria-label={card.label} title={`${card.label}：${card.desc}`} onClick={card.action}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="flex min-h-14 items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left transition hover:bg-white/6 active:scale-[0.99]">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/5" style={{ color: card.color }}>
                        {card.icon}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-semibold leading-tight">{card.label}</span>
                        <span className="mt-0.5 block truncate text-[11px] leading-tight text-[var(--dim)]">{card.desc}</span>
                      </span>
                    </button>
                  ))}
                </div>
                <p className="mt-4 text-center text-xs text-[var(--dim)]">
                  双击或长按空白自由生成 · 单指拖动画布 · 双指捏合缩放 · 把文件拖进画布，或点右上角 Agent 直接说想法。
                </p>
              </div>
            </div>
          )}

          {marquee && (
            <div className="pointer-events-none absolute z-20 rounded-md border border-cyan-300/70 bg-cyan-300/10"
              style={{
                left: Math.min(marquee.x1, marquee.x2),
                top: Math.min(marquee.y1, marquee.y2),
                width: Math.abs(marquee.x2 - marquee.x1),
                height: Math.abs(marquee.y2 - marquee.y1),
              }} />
          )}

          {dragOver && (
            <div className="pointer-events-none absolute inset-3 z-40 grid place-items-center rounded-3xl border-2 border-dashed border-cyan-300/70 bg-cyan-300/5">
              <p className="rounded-full bg-black/70 px-5 py-2.5 text-sm font-medium">松开，把文件放进画布</p>
            </div>
          )}

          {/* Port-drag hint: what releasing right now will do. */}
          {connecting && (
            <div className="pointer-events-none absolute left-1/2 top-safe-offset-32 z-30 max-w-[92vw] -translate-x-1/2">
              <p className="glass truncate rounded-full px-4 py-2 text-[13px] font-medium text-cyan-100">
                {connecting.targetId
                  ? `松手连线到「${nodeById.get(connecting.targetId)?.title ?? "目标节点"}」`
                  : connecting.side === "out"
                    ? "拖到目标节点上松手连线 · 拖到空白松手添加下游"
                    : "拖到上游节点上松手连线 · 拖到空白松手添加上游"}
              </p>
            </div>
          )}
        </div>


        {/* ---- left rail (desktop/tablet only; mobile uses the + sheet) ---- */}
        <nav aria-label="画布工具栏"
          className={`glass no-scrollbar absolute left-2 top-1/2 z-30 max-h-[calc(100dvh-10rem)] -translate-y-1/2 flex-col gap-0.5 overflow-y-auto rounded-[22px] p-1.5 sm:left-3 sm:max-h-[94dvh] ${isMobileUi ? "hidden" : "flex"}`}>
          {railBtn("添加文本节点", <IconText size={18} />, () => addNode("text"))}
          {railBtn("添加图片节点", <IconImage size={18} />, () => addNode("image"))}
          {railBtn("添加视频节点", <IconVideo size={18} />, () => addNode("video"))}
          {railBtn("添加音频节点", <IconAudio size={18} />, () => addNode("audio"))}
          {railBtn("添加脚本节点", <IconScript size={18} />, () => addNode("script"))}
          {railBtn("添加视频合成节点", <IconCompose size={18} />, () => addNode("compose"))}
          {railBtn("添加生成配置节点", <IconSliders size={18} />, () => addNode("config"))}
          {railBtn("添加序列节点", <IconFilm size={18} />, () => addNode("sequence"))}
          <span className="mx-2 my-1 h-px bg-white/8" />
          {railBtn("从角色开始", <IconCharacter size={18} />, startFromCharacter)}
          {railBtn("计划表建节点", <IconScript size={18} />, () => setPlanOpen(true), planOpen)}
          {railBtn("重跑对比", <IconLayers size={18} />, () => { setCompareIds(null); setComparePickerOpen(true); }, comparePickerOpen)}
          {railBtn("Skill中心", <IconWand size={18} />, () => setSkillCenterOpen(true), skillCenterOpen)}
          {railBtn("灵感库", <IconBulb size={18} />, () => setInspirationOpen(true), inspirationOpen)}
          {railPanelBtn("library", "节点库", <IconListManage size={18} />)}
          {railPanelBtn("assets", "资产库", <IconAsset size={18} />)}
          {railPanelBtn("workflow", "工作流", <IconWorkflow size={18} />)}
          <span className="mx-2 my-1 h-px bg-white/8" />
          {railPanelBtn("files", "文件夹", <IconFolder size={18} />)}
          {railPanelBtn("history", "生成历史", <IconHistory size={18} />)}
          {railBtn("上传文件建节点", <IconUpload size={18} />, () => {
            uploadTargetRef.current = null;
            mediaInputRef.current?.click();
          })}
        </nav>

        {/* ---- rail flyout panel ---- */}
        {railPanel && (
          <aside aria-label={railPanel === "library" ? "节点库面板" : railPanel === "assets" ? "资产库面板" : `${railPanel} 面板`}
            className={`glass-strong glass-pop absolute left-[62px] top-1/2 z-40 max-h-[82dvh] -translate-y-1/2 overflow-y-auto rounded-[28px] p-2 max-sm:inset-x-2 max-sm:bottom-safe-offset-3 max-sm:left-2 max-sm:top-auto max-sm:max-h-[62dvh] max-sm:w-auto max-sm:max-w-none max-sm:translate-y-0 sm:left-[70px] ${
              railPanel === "library" || railPanel === "assets"
                ? "w-[min(348px,calc(100vw-76px))]"
                : "w-60 max-w-[calc(100vw-76px)]"
            }`}>
            {railPanel === "library" && (
              <>
                <div className="flex items-center gap-2 px-2.5 pb-1 pt-1.5">
                  <p className="flex-1 text-sm font-semibold">
                    画布元素 {nodes.length}
                    <span className="ml-2 text-[11px] font-normal text-[var(--dim)]">
                      点卡片定位 · 勾选后可批量加入对话
                    </span>
                  </p>
                  <button type="button" aria-label="关闭节点库" onClick={() => setRailPanel(null)}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-white">
                    <IconX size={15} />
                  </button>
                </div>
                <div className="relative px-1.5 pb-2">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-[calc(50%+4px)] text-[var(--dim)]">
                    <IconSearch size={14} />
                  </span>
                  <input
                    aria-label="搜索节点"
                    value={libraryQuery}
                    placeholder="搜索节点（按节点名 / 提示词）"
                    onChange={(e) => {
                      setLibraryQuery(e.target.value);
                      setLibraryLimit(60);
                    }}
                    className="w-full rounded-full border border-white/10 bg-black/40 py-2 pl-8 pr-3 text-sm outline-none placeholder:text-[var(--dim)] focus:border-cyan-300/40"
                  />
                </div>
                <div className="flex flex-wrap gap-1 px-1.5 pb-2" role="group" aria-label="节点类型筛选">
                  {(
                    [
                      { value: "all", label: "全部" },
                      ...TYPE_ORDER.map((t) => ({ value: t, label: TYPE_META[t].label })),
                    ] as Array<{ value: "all" | NodeType; label: string }>
                  ).map((item) => {
                    const count =
                      item.value === "all" ? nodes.length : nodes.filter((n) => n.type === item.value).length;
                    const active = libraryType === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        aria-label={`筛选${item.label}节点`}
                        aria-pressed={active}
                        onClick={() => {
                          setLibraryType(item.value);
                          setLibraryLimit(60);
                        }}
                        className={`rounded-full px-2.5 py-1.5 text-xs transition ${
                          active ? "bg-white font-semibold text-black" : "bg-white/5 text-[#c9c9d1] hover:bg-white/10"
                        }`}
                      >
                        {item.label} {count}
                      </button>
                    );
                  })}
                </div>
                {libraryNodes.length === 0 ? (
                  <p className="px-2.5 py-3 text-sm leading-relaxed text-[var(--dim)]">
                    {nodes.length === 0
                      ? "画布上还没有节点，建好后会出现在这里。"
                      : "没有匹配的节点，换个关键词或类型看看。"}
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 px-1.5 pb-1.5">
                    {libraryNodes.slice(0, libraryLimit).map((node) => {
                      const meta = TYPE_META[node.type];
                      const Icon = meta.icon;
                      const checked = libraryChecked.includes(node.id);
                      const thumb =
                        node.type === "image"
                          ? node.thumbUrl || node.mediaUrl
                          : node.type === "video" || node.type === "compose"
                            ? node.posterUrl
                            : "";
                      const statusDot =
                        node.status === "generating"
                          ? { color: "#22d3ee", label: "生成中" }
                          : node.status === "failed"
                            ? { color: "#fb7185", label: "失败" }
                            : node.review === "pending"
                              ? { color: "#fbbf24", label: "待确认" }
                              : node.review === "confirmed"
                                ? { color: "#34d399", label: "已确认" }
                                : node.review === "discarded"
                                  ? { color: "#fb7185", label: "已弃用" }
                                  : node.status === "done"
                                    ? { color: "#34d399", label: "已完成" }
                                    : { color: "#9a9aa5", label: "草稿" };
                      return (
                        <div
                          key={node.id}
                          className={`relative overflow-hidden rounded-2xl border bg-black/30 ${
                            checked ? "border-cyan-300/70" : "border-white/8"
                          }`}
                        >
                          <button
                            type="button"
                            aria-label={`定位节点 ${node.title}`}
                            onClick={() => {
                              locateNode(node);
                              if (size.w <= 768) setRailPanel(null);
                            }}
                            className="block w-full text-left"
                          >
                            <span className="relative block aspect-[4/3] w-full overflow-hidden bg-white/4">
                              {thumb && !thumb.startsWith("blob:") ? (
                                <img src={thumb} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                              ) : (
                                <span className="flex h-full flex-col items-center justify-center gap-1 px-2 text-center" style={{ color: meta.color }}>
                                  <Icon size={24} />
                                  {node.content.trim() && (
                                    <span className="line-clamp-2 text-[10px] leading-snug text-[var(--dim)]">
                                      {node.content.trim()}
                                    </span>
                                  )}
                                </span>
                              )}
                              <span
                                className="absolute left-1.5 top-1.5 rounded-full px-1.5 py-px text-[10px] font-medium text-black"
                                style={{ background: meta.color }}
                              >
                                {meta.label}
                              </span>
                            </span>
                            <span className="flex items-center gap-1.5 px-2 py-1.5">
                              <span
                                className={`h-2 w-2 shrink-0 rounded-full ${node.status === "generating" ? "status-blink" : ""}`}
                                style={{ background: statusDot.color }}
                                title={statusDot.label}
                              />
                              <span className="min-w-0 flex-1 truncate text-xs">{node.title}</span>
                              <span className="shrink-0 text-[10px] text-[var(--dim)]">{statusDot.label}</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`${checked ? "取消勾选" : "勾选"}节点 ${node.title}`}
                            aria-pressed={checked}
                            onClick={() =>
                              setLibraryChecked((cur) =>
                                checked ? cur.filter((id) => id !== node.id) : [...cur, node.id],
                              )
                            }
                            className={`absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-md border text-[11px] ${
                              checked
                                ? "border-cyan-300 bg-cyan-300 text-black"
                                : "border-white/30 bg-black/55 text-transparent hover:text-white/70"
                            }`}
                          >
                            <IconCheck size={13} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
                {libraryNodes.length > libraryLimit && (
                  <button
                    type="button"
                    aria-label={`加载更多节点（还剩 ${libraryNodes.length - libraryLimit} 个）`}
                    onClick={() => setLibraryLimit((cur) => cur + 60)}
                    className="mx-1.5 mb-1.5 w-[calc(100%-12px)] rounded-full border border-white/10 py-2 text-sm hover:bg-white/5"
                  >
                    加载更多（已显示 {libraryLimit} / {libraryNodes.length}）
                  </button>
                )}
                {libraryChecked.length > 0 && (
                  <div className="sticky bottom-0 flex items-center gap-2 rounded-2xl bg-[#141824]/95 px-2.5 py-2 backdrop-blur">
                    <span className="flex-1 text-xs text-[var(--dim)]">已选 {libraryChecked.length} 个</span>
                    <button
                      type="button"
                      aria-label="清空节点库勾选"
                      onClick={() => setLibraryChecked([])}
                      className="rounded-full border border-white/10 px-3 py-1.5 text-xs hover:bg-white/5"
                    >
                      清空
                    </button>
                    <button
                      type="button"
                      aria-label={`把勾选的 ${libraryChecked.length} 个节点加入对话`}
                      onClick={() => {
                        joinChat(libraryChecked);
                        setLibraryChecked([]);
                      }}
                      className="flex items-center gap-1.5 rounded-full bg-cyan-300 px-3.5 py-1.5 text-xs font-semibold text-[#04121d] hover:brightness-110"
                    >
                      <IconChat size={13} /> 加入对话（{libraryChecked.length}）
                    </button>
                    <button
                      type="button"
                      aria-label={`批量下载勾选的 ${libraryChecked.length} 个节点`}
                      onClick={() => void downloadSelected(libraryChecked)}
                      className="flex items-center gap-1.5 rounded-full bg-emerald-300 px-3.5 py-1.5 text-xs font-semibold text-[#04150c] hover:brightness-110"
                    >
                      <IconDownload size={13} /> 批量下载
                    </button>
                  </div>
                )}
              </>
            )}
            {railPanel === "files" && (
              <>
                <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-[var(--dim)]">文件夹 · 项目文件</p>
                <MenuItem icon={<IconTemplate size={15} />} label="打开起始卡" hint="素材/模板/角色/灵感/短剧"
                  onClick={() => { setStartCardsOpen(true); setRailPanel(null); }} />
                <MenuItem icon={<IconDownload size={15} />} label="导出 JSON"
                  onClick={() => { exportJson(); setRailPanel(null); }} />
                <MenuItem icon={<IconUpload size={15} />} label="导入 JSON"
                  onClick={() => fileInputRef.current?.click()} />
                <MenuItem icon={<IconFit size={15} />} label="适应全部节点"
                  onClick={() => { fitAll(nodes); setRailPanel(null); }} />
                <MenuItem icon={<IconLayout size={15} />} label="一键整理画布" hint="自动编组+锁定"
                  onClick={() => { autoLayout(); setRailPanel(null); }} />
                <div className="my-1.5 h-px bg-white/5" />
                <MenuItem icon={<IconEraser size={15} />} label="清空画布" danger
                  onClick={() => { setConfirmClear(true); setRailPanel(null); }} />
                <p className="px-2.5 pb-2 pt-1 text-[11px] leading-relaxed text-[var(--dim)]">
                  {saveLabel} · {nodes.length} 个节点 {edges.length} 条连线，改动自动保存。
                </p>
              </>
            )}
            {railPanel === "workflow" && (
              <>
                <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-[var(--dim)]">我的工作流（点击插入画布）</p>
                {templates.length === 0 ? (
                  <p className="px-2.5 py-2 text-sm leading-relaxed text-[var(--dim)]">
                    还没有保存的工作流。框选几个节点 Ctrl+G 打组，右键组选「存为工作流」，下次一键插入。
                  </p>
                ) : (
                  templates.map((template) => (
                    <div key={template.id} className="flex items-center gap-1 rounded-xl px-1 py-0.5 hover:bg-white/5">
                      <button type="button" aria-label={`插入工作流 ${template.title}`}
                        onClick={() => insertTemplate(template)}
                        className="flex min-w-0 flex-1 items-center gap-2.5 px-1.5 py-2 text-left text-sm">
                        <span className="text-cyan-300">
                          <IconWorkflow size={15} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{template.title}</span>
                        <span className="shrink-0 text-[11px] text-[var(--dim)]">{template.nodes.length} 节点</span>
                      </button>
                      <button type="button" aria-label={`删除工作流 ${template.title}`}
                        onClick={() => {
                          markDirty();
                          setTemplates((list) => list.filter((t) => t.id !== template.id));
                        }}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:text-rose-300">
                        <IconTrash size={14} />
                      </button>
                    </div>
                  ))
                )}
              </>
            )}
            {railPanel === "assets" && (
              <>
                <div className="flex items-center gap-2 px-2.5 pb-1 pt-1.5">
                  <p className="flex-1 text-sm font-semibold">
                    资产墙 {assetNodes.length}
                    <span className="ml-2 text-[11px] font-normal text-emerald-300">
                      ● 与画布同步 · 点卡片定位 · 勾选批量操作
                    </span>
                  </p>
                  <button type="button" aria-label="关闭资产墙" onClick={() => setRailPanel(null)}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-white">
                    <IconX size={15} />
                  </button>
                </div>
                <div className="relative px-1.5 pb-2">
                  <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-[calc(50%+4px)] text-[var(--dim)]">
                    <IconSearch size={14} />
                  </span>
                  <input
                    aria-label="搜索资产"
                    value={assetQuery}
                    placeholder="搜索资产（按名称 / 提示词）"
                    onChange={(e) => setAssetQuery(e.target.value)}
                    className="w-full rounded-full border border-white/10 bg-black/40 py-2 pl-8 pr-3 text-sm outline-none placeholder:text-[var(--dim)] focus:border-cyan-300/40"
                  />
                </div>
                <div className="flex flex-wrap gap-1 px-1.5 pb-2" role="group" aria-label="资产类型筛选">
                  {(
                    [
                      { value: "all", label: "全部" },
                      { value: "image", label: "图片" },
                      { value: "video", label: "视频" },
                      { value: "audio", label: "音频" },
                    ] as Array<{ value: "all" | "image" | "video" | "audio"; label: string }>
                  ).map((item) => {
                    const count =
                      item.value === "all"
                        ? assetNodes.length
                        : assetNodes.filter(
                            (n) => (n.type === "compose" ? "video" : n.type) === item.value,
                          ).length;
                    const active = assetType === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        aria-label={`筛选${item.label}资产`}
                        aria-pressed={active}
                        onClick={() => setAssetType(item.value)}
                        className={`rounded-full px-2.5 py-1.5 text-xs transition ${
                          active ? "bg-white font-semibold text-black" : "bg-white/5 text-[#c9c9d1] hover:bg-white/10"
                        }`}
                      >
                        {item.label} {count}
                      </button>
                    );
                  })}
                </div>
                {assetNodes.length === 0 ? (
                  <p className="px-2.5 py-3 text-sm leading-relaxed text-[var(--dim)]">
                    还没有资产。生成或上传图片/视频/音频后会自动收集到这里；右键节点也可「创建资产」。
                  </p>
                ) : filteredAssets.length === 0 ? (
                  <p className="px-2.5 py-3 text-sm leading-relaxed text-[var(--dim)]">
                    没有匹配的资产，换个关键词或类型看看。
                  </p>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5 px-1.5 pb-1.5" aria-label="资产墙（与画布同步）">
                    {filteredAssets.slice(0, 90).map((node) => {
                      const meta = TYPE_META[node.type];
                      const Icon = meta.icon;
                      const thumb =
                        node.type === "image"
                          ? node.thumbUrl || node.mediaUrl
                          : node.type === "video" || node.type === "compose"
                            ? node.posterUrl
                            : "";
                      const checked = assetChecked.includes(node.id);
                      return (
                        <div key={node.id} className={`relative overflow-hidden rounded-2xl border bg-black/30 ${checked ? "border-cyan-300/80" : "border-white/8"}`}>
                          <button
                            type="button"
                            aria-label={`定位资产 ${node.title}`}
                            onClick={() => {
                              locateNode(node);
                              if (size.w <= 768) setRailPanel(null);
                            }}
                            className="block w-full text-left"
                          >
                            <span className="relative block aspect-[4/3] w-full overflow-hidden bg-white/4">
                              {thumb && !thumb.startsWith("blob:") ? (
                                <img src={thumb} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
                              ) : (
                                <span className="flex h-full items-center justify-center" style={{ color: meta.color }}>
                                  <Icon size={26} />
                                </span>
                              )}
                              <span
                                className="absolute left-1.5 top-1.5 rounded-full px-1.5 py-px text-[10px] font-medium text-black"
                                style={{ background: meta.color }}
                              >
                                {meta.label}
                              </span>
                              {node.referenceVideo && (
                                <span className="absolute bottom-1.5 left-1.5 rounded-full bg-rose-400 px-1.5 py-px text-[10px] font-semibold text-black">
                                  参考视频
                                </span>
                              )}
                            </span>
                            <span className="flex items-center gap-1 px-2 py-1.5 text-xs">
                              <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${node.status === "generating" ? "status-blink bg-cyan-300" : node.status === "failed" ? "bg-rose-400" : "bg-emerald-400"}`} />
                              <span className="min-w-0 flex-1 truncate">{node.title}</span>
                            </span>
                          </button>
                          <button
                            type="button"
                            aria-label={`${checked ? "取消勾选" : "勾选"}资产 ${node.title}`}
                            aria-pressed={checked}
                            onClick={() =>
                              setAssetChecked((cur) =>
                                checked ? cur.filter((id) => id !== node.id) : [...cur, node.id],
                              )
                            }
                            className={`absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-md border text-[11px] ${
                              checked
                                ? "border-cyan-300 bg-cyan-300 text-black"
                                : "border-white/30 bg-black/55 text-transparent hover:text-white/70"
                            }`}
                          >
                            <IconCheck size={13} />
                          </button>
                          <div className="px-2 pb-2">
                            <button
                              type="button"
                              aria-label={`把资产 ${node.title} 加入画布`}
                              onClick={() => insertAssetToCanvas(node)}
                              className="flex w-full items-center justify-center gap-1 rounded-full bg-cyan-300 px-3 py-1.5 text-xs font-semibold text-[#04121d] transition hover:brightness-110 active:scale-[0.98]"
                            >
                              <IconPlus size={13} /> 加入画布
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {filteredAssets.length > 90 && (
                  <p className="px-2.5 pb-2 text-[11px] text-[var(--dim)]">
                    只显示前 90 个，用搜索缩小范围（共 {filteredAssets.length} 个）。
                  </p>
                )}
                {assetChecked.length > 0 && (
                  <div className="sticky bottom-0 flex flex-wrap items-center gap-1.5 rounded-2xl bg-[#141824]/95 px-2.5 py-2 backdrop-blur">
                    <span className="flex-1 text-xs text-[var(--dim)]">资产墙已选 {assetChecked.length} 个</span>
                    <button type="button" aria-label="清空资产墙勾选" onClick={() => setAssetChecked([])}
                      className="rounded-full border border-white/10 px-3 py-1.5 text-xs hover:bg-white/5">清空</button>
                    <button type="button" aria-label={`把资产墙勾选的 ${assetChecked.length} 个加入对话`}
                      onClick={() => { joinChat(assetChecked); setAssetChecked([]); }}
                      className="flex items-center gap-1 rounded-full bg-cyan-300 px-3 py-1.5 text-xs font-semibold text-[#04121d] hover:brightness-110">
                      <IconChat size={13} /> 加入对话（{assetChecked.length}）
                    </button>
                    <button type="button" aria-label={`批量下载资产墙勾选的 ${assetChecked.length} 个`}
                      onClick={() => void downloadSelected(assetChecked)}
                      className="flex items-center gap-1 rounded-full bg-emerald-300 px-3 py-1.5 text-xs font-semibold text-[#04150c] hover:brightness-110">
                      <IconDownload size={13} /> 批量下载
                    </button>
                    <button type="button" aria-label="把资产墙勾选的节点打组"
                      onClick={() => groupSelected(assetChecked)}
                      className="flex items-center gap-1 rounded-full border border-white/15 px-3 py-1.5 text-xs hover:bg-white/5">
                      <IconGroup size={13} /> 打组
                    </button>
                  </div>
                )}
              </>
            )}
            {railPanel === "history" && (
              <>
                <p className="px-2.5 pb-1 pt-1.5 text-[11px] font-medium text-[var(--dim)]">任务五段耗时（入队→派单→接单→生成→回填完成）</p>
                {genJobs.length === 0 ? (
                  <p className="px-2.5 pb-2 text-xs leading-relaxed text-[var(--dim)]">还没有生成任务，生成一次后这里按五段显示每段耗时。</p>
                ) : (
                  <div className="space-y-2 px-1.5 pb-2">
                    {genJobs.slice(0, 8).map((job) => (
                      <div key={job.id} className="rounded-2xl bg-black/30 px-2 py-1.5">
                        <p className="flex items-center gap-1.5 truncate text-xs">
                          <span className="min-w-0 flex-1 truncate">{job.title}</span>
                          <span className="shrink-0 text-[10px] text-[var(--dim)]">
                            {job.status === "done" ? "已完成" : job.status === "awaiting-backfill" ? "待回传" : job.status === "failed" ? "失败" : job.status === "cancelled" ? "已停止" : job.status === "running" ? "生成中" : "排队中"}
                          </span>
                        </p>
                        <FiveStageTiming job={job} compact />
                        {job.status === "failed" && job.error && (
                          <p className="mt-1 rounded-lg bg-rose-500/10 px-2 py-1 text-[11px] leading-relaxed text-rose-200">
                            失败原话：{job.error}
                          </p>
                        )}
                        <button type="button" aria-label={`打开查看任务节点：${job.title}`}
                          onClick={() => {
                            const node = nodes.find((n) => n.id === job.nodeId);
                            if (node) { locateNode(node); openNodeDetail(node.id); setSelectedIds([node.id]); }
                            else showToast("这个任务的节点不在当前画布（可能已删除）");
                          }}
                          className="mt-1 rounded-full bg-cyan-400/15 px-2.5 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-400/25">
                          打开查看
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-[var(--dim)]">生成历史（点一条用原提示词新建节点并立即生成）</p>
                {history.length === 0 ? (
                  <p className="px-2.5 py-2 text-sm leading-relaxed text-[var(--dim)]">还没有生成记录。选中节点在底部点「立即生成」后会出现在这里。</p>
                ) : (
                  history.map((item) => (
                    <button key={item.id} type="button" aria-label={`用历史提示词立即生成 ${item.title}`}
                      onClick={() => {
                        const node = addNode(item.type, undefined, { title: item.title, content: item.prompt });
                        if (item.type === "compose") {
                          showToast("已建视频合成节点，把视频 / 音频连到它左侧再点「合成」");
                        } else {
                          void handleGenerate(node);
                        }
                      }}
                      className="w-full rounded-xl px-2.5 py-2 text-left hover:bg-white/5">
                      <span className="flex items-center gap-2 text-sm">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: TYPE_META[item.type].color }} />
                        <span className="min-w-0 flex-1 truncate">{item.title}</span>
                        <span className="shrink-0 text-[11px] text-[var(--dim)]">
                          {new Date(item.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                        </span>
                      </span>
                      {item.prompt && <span className="mt-0.5 line-clamp-2 block pl-4 text-xs text-[var(--dim)]">{item.prompt}</span>}
                    </button>
                  ))
                )}
              </>
            )}
          </aside>
        )}

        {/* ---- multi-select batch generation (hidden while dragging) ---- */}
        {selectedIds.length > 1 && !dragActive && (
          <div className={`glass agent-scroll absolute left-[calc(50%+28px)] z-30 flex max-h-[45dvh] w-[calc(100vw-76px)] max-w-[calc(100vw-76px)] -translate-x-1/2 flex-wrap items-center justify-center gap-1.5 overflow-y-auto rounded-[28px] p-1.5 max-sm:bottom-[calc(env(safe-area-inset-bottom,0px)+94px)] max-sm:left-1/2 max-sm:w-[calc(100vw-1rem)] max-sm:max-w-[calc(100vw-1rem)] sm:w-auto sm:rounded-full ${timelineOpen ? "bottom-safe-offset-30 max-md:bottom-safe-offset-64" : "bottom-safe-offset-16 max-md:bottom-safe-offset-48"}`}
            role="toolbar" aria-label="批量操作">
            <span className="shrink-0 whitespace-nowrap px-2 text-[13px] text-[var(--dim)]">
              已选 {selectedIds.length} 个节点
            </span>
            <button type="button" aria-label={`全部生成选中的 ${selectedIds.length} 个节点`}
              onClick={() =>
                void batchGenerate(nodes.filter((n) => selectedIds.includes(n.id)))
              }
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 py-2 text-[13px] font-semibold text-black transition hover:brightness-90 active:scale-[0.98]">
              <IconSparkles size={15} /> 全部生成
            </button>
            <button type="button" aria-label={`只重做选中的 ${selectedIds.length} 个节点，其余不动`}
              title="只重做选中的资产：已锁定的跳过，没选中的一律不动"
              onClick={() =>
                void batchGenerate(nodes.filter((n) => selectedIds.includes(n.id)))
              }
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-300 px-3.5 py-2 text-[13px] font-semibold text-[#3a2703] transition hover:brightness-110 active:scale-[0.98]">
              <IconTarget size={15} /> 只重做选中
            </button>
            <button type="button" aria-label={`锁定选中的 ${selectedIds.length} 个资产`}
              title="锁定后不会被重做、删除、移动或编辑"
              onClick={() => setNodesLocked(selectedIds, true)}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-amber-400/15 px-3.5 py-2 text-[13px] font-medium text-amber-200 transition hover:bg-amber-400/25">
              <IconLock size={15} /> 锁定
            </button>
            <button type="button" aria-label={`解锁选中的 ${selectedIds.length} 个资产`}
              onClick={() => setNodesLocked(selectedIds, false)}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-[13px] text-[#d8d8de] transition hover:bg-white/10 hover:text-white">
              <IconUnlock size={15} /> 解锁
            </button>
            <button type="button" aria-label={`把选中的 ${selectedIds.length} 个节点加入对话`}
              onClick={() => joinChat(selectedIds)}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-cyan-400/15 px-3.5 py-2 text-[13px] font-medium text-cyan-200 transition hover:bg-cyan-400/25">
              <IconChat size={15} /> 加入对话（{selectedIds.length}）
            </button>
            <button type="button" aria-label={`批量下载选中的 ${selectedIds.length} 个节点`}
              onClick={() => void downloadSelected(selectedIds)}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-emerald-400/15 px-3.5 py-2 text-[13px] font-medium text-emerald-200 transition hover:bg-emerald-400/25">
              <IconDownload size={15} /> 批量下载
            </button>
            {selectedIds.length === 2 && (
              <button type="button" aria-label="对比选中的两个节点"
                onClick={() => {
                  const [a, b] = selectedIds;
                  if (a && b) setCompareIds([a, b]);
                }}
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-violet-400/15 px-3.5 py-2 text-[13px] font-medium text-violet-200 transition hover:bg-violet-400/25">
                <IconLayers size={15} /> 对比
              </button>
            )}
            <button type="button" aria-label="把选中的镜头编成序列" onClick={createSequenceFromSelected}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-orange-400/15 px-3 py-2 text-[13px] font-medium text-orange-200 transition hover:bg-orange-400/25">
              <IconFilm size={15} /> 编成序列
            </button>
            <button type="button" aria-label="把选中的节点打组" onClick={() => groupSelected()}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-[13px] text-[#d8d8de] transition hover:bg-white/10 hover:text-white">
              <IconGroup size={15} /> 打组
            </button>
            <button type="button" aria-label="删除选中的节点" onClick={() => deleteNodes(selectedIds)}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 py-2 text-[13px] text-[#d8d8de] transition hover:bg-rose-500/20 hover:text-rose-200">
              <IconTrash size={15} /> 删除
            </button>
          </div>
        )}

        {/* ---- bottom-right: minimap + zoom ---- */}
        <div className={`absolute right-3 z-20 flex-col items-end gap-2 max-md:right-2 ${timelineOpen ? "bottom-safe-offset-30 max-md:bottom-safe-offset-46" : "bottom-safe-offset-16 max-md:bottom-safe-offset-32"} ${isMobileUi ? "hidden" : selectedNode ? "hidden sm:flex" : "flex"}`}>
          <div className="hidden sm:block">
          <Minimap
            nodes={nodes}
            viewport={viewport}
            wrapSize={size}
            onJump={(worldX, worldY) =>
              setViewport((vp) => ({ ...vp, x: size.w / 2 - worldX * vp.k, y: size.h / 2 - worldY * vp.k }))
            }
          />
          </div>
          <div className="glass flex items-center gap-0.5 rounded-full px-1.5 py-1">
            <button type="button" aria-label="撤销" title="撤销（Ctrl+Z）"
              disabled={undoCount === 0}
              onClick={undo}
              className="grid h-11 w-9 place-items-center rounded-full transition hover:bg-white/5 disabled:opacity-30 sm:h-8 sm:w-8">
              <IconUndo size={15} />
            </button>
            <button type="button" aria-label="重做" title="重做（Ctrl+Shift+Z）"
              disabled={redoCount === 0}
              onClick={redo}
              className="grid h-11 w-9 place-items-center rounded-full transition hover:bg-white/5 disabled:opacity-30 sm:h-8 sm:w-8">
              <IconRedo size={15} />
            </button>
            <span className="mx-0.5 h-5 w-px bg-white/10" />
            <button type="button" aria-label="缩小画布" title="缩小"
              onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.25)}
              className="grid h-11 w-9 place-items-center rounded-full hover:bg-white/5 sm:h-8 sm:w-8">
              <IconMinus size={15} />
            </button>
            <button type="button" aria-label="重置缩放为 100%" title="重置为 100%"
              onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / k)}
              className="min-h-11 w-11 text-center font-mono text-xs text-[var(--dim)] hover:text-[var(--text)] sm:min-h-8">
              {Math.round(k * 100)}%
            </button>
            <button type="button" aria-label="放大画布" title="放大"
              onClick={() => zoomAt(size.w / 2, size.h / 2, 1.25)}
              className="grid h-11 w-9 place-items-center rounded-full hover:bg-white/5 sm:h-8 sm:w-8">
              <IconPlus size={15} />
            </button>
            <span className="mx-0.5 h-5 w-px bg-white/10" />
            <button type="button" aria-label="适应全部节点" title="适应全部节点"
              onClick={() => fitAll(nodes)}
              className="grid h-11 w-9 place-items-center rounded-full hover:bg-white/5 sm:h-8 sm:w-8">
              <IconFit size={15} />
            </button>
            <button type="button" aria-label="一键整理画布" title="一键整理：工位排版后自动编组并锁定防误触（可撤销）"
              onClick={autoLayout}
              className="grid h-11 w-9 place-items-center rounded-full hover:bg-white/5 sm:h-8 sm:w-8">
              <IconLayout size={15} />
            </button>
          </div>
        </div>

        {/* ---- v0.14.11: slim top-docked single-row node quick-action bar ---- */}
        {poseAtlasOpen ? null : nodeTopActionBar()}

        {/* ---- mobile canvas UI (LibTV-style clean layout, phone tier <640px) ---- */}
        {isMobileUi && !agentOpen && !studioOpen && !ecommerceMasterOpen && !dramaMasterOpen && (
          <>
            {/* Top bar: close/back · project title dropdown · compact Menu/List/Agent pill */}
            <div className="pointer-events-none absolute inset-x-3 top-safe-offset-3 z-30 flex items-center gap-2">
              <button
                type="button"
                aria-label="返回主页"
                title="保存当前画布并返回主页"
                onClick={() => {
                  setMobilePlusOpen(false);
                  setMobileMoreOpen(false);
                  setProjectMenu(false);
                  void handleBackHome();
                }}
                className="glass pointer-events-auto grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--text)] active:scale-95"
              >
                <IconX size={20} />
              </button>
              <button
                type="button"
                aria-label="项目菜单"
                aria-expanded={projectMenu}
                onClick={() => {
                  setProjectMenu((cur) => !cur);
                  setMobilePlusOpen(false);
                  setMobileMoreOpen(false);
                  setRailPanel(null);
                  setMoreMenuOpen(false);
                  setQuickToolsOpen(false);
                }}
                className="glass pointer-events-auto flex min-h-11 min-w-0 flex-1 items-center gap-1.5 rounded-full px-4 py-2 text-left active:scale-[0.99]"
              >
                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{title}</span>
                <span className="shrink-0 text-[var(--dim)]">
                  {projectMenu ? <IconChevronUp size={15} /> : <IconChevronDown size={15} />}
                </span>
              </button>
              <div className="glass pointer-events-auto flex min-h-11 shrink-0 items-center rounded-full p-1">
                <button
                  type="button"
                  aria-label="打开参考库"
                  title="参考库：角色卡 / 姿势 / 服装 / 人像，一键加入画布"
                  onClick={() => {
                    setMobilePlusOpen(false);
                    setMobileMoreOpen(false);
                    setProjectMenu(false);
                    setPoseAtlasOpen(true);
                  }}
                  className="grid h-9 w-9 place-items-center rounded-full text-sky-700 active:bg-white/10"
                >
                  <IconCharacter size={18} />
                </button>
                <span className="mx-0.5 h-5 w-px bg-white/12" />
                <button
                  type="button"
                  aria-label="节点列表"
                  title="节点列表"
                  onClick={() => {
                    setMobilePlusOpen(false);
                    setMobileMoreOpen(false);
                    setProjectMenu(false);
                    setRailPanel((cur) => (cur === "library" ? null : "library"));
                  }}
                  className="grid h-9 w-9 place-items-center rounded-full text-[var(--text)] active:bg-white/10"
                >
                  <IconListManage size={18} />
                </button>
                <span className="mx-0.5 h-5 w-px bg-white/12" />
                <button
                  type="button"
                  aria-label="打开 Agent 创作面板"
                  title="和 Agent 一起创作"
                  onClick={() => {
                    setMobilePlusOpen(false);
                    setMobileMoreOpen(false);
                    setProjectMenu(false);
                    openAgent({ focus: true });
                  }}
                  className="relative grid h-9 w-9 place-items-center rounded-full text-cyan-200 active:bg-white/10"
                >
                  <IconBot size={18} />
                  {agentActive && (
                    <span className="status-blink absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-cyan-300" />
                  )}
                </button>
              </div>
            </div>

            {/* Project title dropdown (mobile bottom-sheet style) */}
            {projectMenu && (
              <>
                <button
                  type="button"
                  aria-label="关闭项目菜单"
                  onClick={() => setProjectMenu(false)}
                  className="fixed inset-0 z-30 cursor-default bg-transparent"
                />
                <div
                  className="glass-strong glass-pop fixed inset-x-2 top-safe-offset-16 z-40 max-h-[72dvh] overflow-y-auto rounded-[28px] p-2"
                  role="menu"
                  aria-label="项目菜单"
                >
                  <label className="block px-2.5 pb-1 pt-1.5">
                    <span className="mb-1 block text-[11px] text-[var(--dim)]">项目名</span>
                    <input
                      aria-label="项目名"
                      value={title}
                      {...FIELDS.saveCanvas.title}
                      onChange={(e) => {
                        markDirty();
                        setTitle(e.target.value);
                      }}
                      className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none focus:border-cyan-300/40"
                    />
                  </label>
                  <div className="relative px-2.5 pb-1 pt-1">
                    <span className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-[var(--dim)]">
                      <IconSearch size={14} />
                    </span>
                    <input
                      aria-label="搜索节点"
                      value={searchQuery}
                      placeholder="搜索节点，定位高亮…"
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full rounded-full border border-white/10 bg-black/40 py-2 pl-8 pr-3 text-sm outline-none placeholder:text-[var(--dim)] focus:border-cyan-300/40"
                    />
                  </div>
                  {searchQuery.trim() &&
                    (searchResults.length === 0 ? (
                      <p className="px-4 py-2 text-sm text-[var(--dim)]">没有匹配的节点</p>
                    ) : (
                      searchResults.map((node) => (
                        <button
                          key={node.id}
                          type="button"
                          aria-label={`定位节点：${node.title}`}
                          onClick={() => {
                            locateNode(node);
                            setProjectMenu(false);
                          }}
                          className="flex min-h-12 w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-[15px] hover:bg-white/5"
                        >
                          <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: TYPE_META[node.type].color }} />
                          <span className="min-w-0 flex-1 truncate">{node.title}</span>
                          <span className="text-xs text-[var(--dim)]">{TYPE_META[node.type].label}</span>
                        </button>
                      ))
                    ))}
                  <div className="my-1.5 h-px bg-white/5" />
                  <MenuItem icon={<IconArrowLeft size={15} />} label="返回主页" hint="保存并回主页"
                    onClick={() => { setProjectMenu(false); void handleBackHome(); }} />
                  <MenuItem icon={<IconFit size={15} />} label="适应全部节点" hint="看全貌"
                    onClick={() => { fitAll(nodes); setProjectMenu(false); }} />
                  <MenuItem icon={<IconExpand size={15} />} label="自动适配当前屏幕" hint={`${TIER_LABEL[tier]}尺寸`}
                    onClick={() => { frameAdaptive(nodes); setProjectMenu(false); showToast(`已按${TIER_LABEL[tier]}尺寸适配画布`); }} />
                  <MenuItem icon={<IconLayout size={15} />} label="一键整理画布" hint="自动编组+锁定"
                    onClick={() => { autoLayout(); setProjectMenu(false); }} />
                  <MenuItem icon={<IconPlus size={15} />} label="添加节点与快捷工具" hint="从素材/模板开始"
                    onClick={() => { setProjectMenu(false); setMobilePlusOpen(true); }} />
                  <MenuItem icon={<IconBot size={15} />} label="打开 Agent 创作面板" hint="技能/自动生成"
                    onClick={() => { setProjectMenu(false); openAgent({ focus: true }); }} />
                  <MenuItem icon={<IconClapper size={15} />} label="打开短剧工作室" hint="大纲/三视图/分镜图/拼集"
                    onClick={() => { setProjectMenu(false); openStudio(); }} />
                  <MenuItem icon={<IconDownload size={15} />} label="导出 JSON"
                    onClick={() => { exportJson(); setProjectMenu(false); }} />
                  <MenuItem icon={<IconUpload size={15} />} label="导入 JSON"
                    onClick={() => { setProjectMenu(false); fileInputRef.current?.click(); }} />
                  <MenuItem icon={<IconEraser size={15} />} label="清空画布" danger
                    onClick={() => { setConfirmClear(true); setProjectMenu(false); }} />
                  <div className="my-1.5 h-px bg-white/5" />
                  <button type="button" aria-label="保存状态"
                    onClick={() => { if (saveState === "error") void doSave(); }}
                    className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-[var(--dim)] hover:bg-white/5">
                    <span className="h-2 w-2 rounded-full" style={{ background: saveDot }} />
                    {saveLabel} · {nodes.length} 个节点 {edges.length} 条连线
                  </button>
                </div>
              </>
            )}

            {/* Empty-canvas hint: unobstructed, never blocks gestures */}
            {nodes.length === 0 && !mobilePlusOpen && !mobileMoreOpen && !projectMenu && (
              <div className="pointer-events-none absolute inset-x-6 top-1/2 z-10 -translate-y-1/2 text-center">
                <div className="glass mx-auto inline-block rounded-3xl px-5 py-3.5 text-center">
                  <p className="text-[15px] font-semibold text-[#c9c9d1]">画布是空的</p>
                  <p className="mt-1.5 text-xs leading-relaxed text-[var(--dim)]">
                    点左下角 + 添加节点或选模板 · 双击空白也能创建
                  </p>
                </div>
              </div>
            )}

            {/* Mobile floating Liquid Glass controls (pure CSS, restored in v0.8.1):
                bottom-left `+` GlassMenu (node types + quick tools) and
                bottom-right [撤销 | 重做 | ···] capsule whose `···` opens a
                GlassMenu (zoom / mode / publish / tools). Both popups render
                through a portal with fixed positioning, so Android WebView
                never clips them; zero WebGL, zero flicker. */}
            {!timelineOpen && (
              <>
                <GlassMenu
                  open={mobilePlusOpen}
                  onOpenChange={(next) => {
                    setMobilePlusOpen(next);
                    if (next) {
                      setMobileMoreOpen(false);
                      setProjectMenu(false);
                      setRailPanel(null);
                    }
                  }}
                >
                  <GlassMenuTrigger
                    aria-label="添加节点和快捷工具"
                    title="添加节点 / 快捷工具"
                    className="glass-circle pointer-events-auto fixed bottom-[calc(env(safe-area-inset-bottom,0px)+20px)] left-4 z-40 grid h-12 w-12 place-items-center rounded-full text-white"
                  >
                    {mobilePlusOpen ? <IconX size={22} /> : <IconPlus size={24} />}
                  </GlassMenuTrigger>
                  <GlassMenuPopup
                    aria-label="添加节点和快捷工具"
                    side="top"
                    align="start"
                    width={340}
                    radius={28}
                    maxHeight={560}
                  >
                    <GlassMenuHeading>添加节点</GlassMenuHeading>
                    <GlassMenuActions aria-label="节点类型" className="lg-menu-actions-grid">
                      {(["text", "image", "video", "audio", "script", "compose", "config", "sequence"] as NodeType[]).map((type) => {
                        const meta = TYPE_META[type];
                        const Icon = meta.icon;
                        return (
                          <GlassMenuItem
                            key={type}
                            icon={<span style={{ color: meta.color }}><Icon size={18} /></span>}
                            onSelect={() => addNode(type)}
                          >
                            {meta.label}
                          </GlassMenuItem>
                        );
                      })}
                    </GlassMenuActions>
                    <GlassMenuSeparator />
                    <GlassMenuHeading>快捷工具</GlassMenuHeading>
                    {([
                      { label: "从素材开始", desc: "上传本地素材", icon: <IconFolder size={17} />, color: "#38bdf8", action: () => { uploadTargetRef.current = null; mediaInputRef.current?.click(); } },
                      { label: "从模板开始", desc: "挑模板自由编辑", icon: <IconTemplate size={17} />, color: "#a78bfa", action: () => setTemplatePickerOpen(true) },
                      { label: "从角色开始", desc: "设计角色形象", icon: <IconCharacter size={17} />, color: "#fb7185", action: startFromCharacter },
                      { label: "参考库", desc: "角色卡·姿势·服装·人像", icon: <IconCharacter size={17} />, color: "#38bdf8", action: () => setPoseAtlasOpen(true) },
                      { label: "从灵感开始", desc: "流程卡一键套用", icon: <IconBulb size={17} />, color: "#22d3ee", action: () => setInspirationOpen(true) },
                      { label: "电商大师", desc: "套图9张·主图视频", icon: <IconCart size={17} />, color: "#fcd34d", action: () => setEcommerceMasterOpen(true) },
                      { label: "短剧大师", desc: "剧本/出海·28风格", icon: <IconClapper size={17} />, color: "#fda4af", action: () => setDramaMasterOpen(true) },
                      { label: "从短剧开始", desc: "大纲→三视图→成片", icon: <IconFilm size={17} />, color: "#fb7185", action: openStudio },
                      { label: "视频复刻", desc: "1段视频一键同款/换脸", icon: <IconRedo size={17} />, color: "#22d3ee", action: () => openReplica() },
                      { label: "计划表建节点", desc: "按计划批量建节点", icon: <IconScript size={17} />, color: "#34d399", action: () => setPlanOpen(true) },
                      { label: "Skill 中心", desc: "218 技能一键跑", icon: <IconWand size={17} />, color: "#c4b5fd", action: () => setSkillCenterOpen(true) },
                      { label: "上传文件", desc: "图片/视频/音频", icon: <IconUpload size={17} />, color: "#38bdf8", action: () => { uploadTargetRef.current = null; mediaInputRef.current?.click(); } },
                    ] as Array<{ label: string; desc: string; icon: ReactNode; color: string; action: () => void }>).map((card) => (
                      <GlassMenuItem
                        key={card.label}
                        icon={<span style={{ color: card.color }}>{card.icon}</span>}
                        subtitle={card.desc}
                        onSelect={card.action}
                      >
                        {card.label}
                      </GlassMenuItem>
                    ))}
                  </GlassMenuPopup>
                </GlassMenu>

                <div className="glass pointer-events-auto fixed bottom-[calc(env(safe-area-inset-bottom,0px)+20px)] right-4 z-40 flex items-center gap-0.5 rounded-full p-1">
                  <button
                    type="button"
                    aria-label="撤销"
                    title="撤销"
                    disabled={undoCount === 0}
                    onClick={undo}
                    className="grid h-10 w-10 place-items-center rounded-full transition active:bg-white/10 disabled:opacity-30"
                  >
                    <IconUndo size={18} />
                  </button>
                  <button
                    type="button"
                    aria-label="重做"
                    title="重做"
                    disabled={redoCount === 0}
                    onClick={redo}
                    className="grid h-10 w-10 place-items-center rounded-full transition active:bg-white/10 disabled:opacity-30"
                  >
                    <IconRedo size={18} />
                  </button>
                  <span className="mx-0.5 h-5 w-px bg-white/15" />
                  <GlassMenu
                    open={mobileMoreOpen}
                    onOpenChange={(next) => {
                      setMobileMoreOpen(next);
                      if (next) {
                        setMobilePlusOpen(false);
                        setProjectMenu(false);
                        setRailPanel(null);
                      }
                    }}
                  >
                    <GlassMenuTrigger
                      aria-label="更多画布功能"
                      title="缩放/适应 · 导演台/剪辑台 · 待发布 · 更多工具"
                      className="grid h-10 w-10 place-items-center rounded-full transition active:bg-white/10"
                    >
                      <IconMore size={20} />
                    </GlassMenuTrigger>
                    <GlassMenuPopup
                      aria-label="更多画布功能"
                      side="top"
                      align="end"
                      width={324}
                      radius={28}
                      maxHeight={600}
                    >
                      <GlassMenuHeading>{`画布与工具 · 缩放 ${Math.round(k * 100)}%`}</GlassMenuHeading>
                      <GlassMenuActions aria-label="缩放与适应" className="lg-menu-actions-grid">
                        <GlassMenuItem
                          icon={<IconMinus size={17} />}
                          closeOnSelect={false}
                          label="缩小画布"
                          onSelect={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.25)}
                        >
                          缩小
                        </GlassMenuItem>
                        <GlassMenuItem
                          icon={<IconPlus size={17} />}
                          closeOnSelect={false}
                          label="放大画布"
                          onSelect={() => zoomAt(size.w / 2, size.h / 2, 1.25)}
                        >
                          放大
                        </GlassMenuItem>
                        <GlassMenuItem
                          icon={<IconTarget size={17} />}
                          closeOnSelect={false}
                          label="重置缩放为 100%"
                          onSelect={() => zoomAt(size.w / 2, size.h / 2, 1 / k)}
                        >
                          {`${Math.round(k * 100)}%`}
                        </GlassMenuItem>
                        <GlassMenuItem
                          icon={<IconFit size={17} />}
                          label="适应全部节点"
                          onSelect={() => fitAll(nodes)}
                        >
                          适应全部
                        </GlassMenuItem>
                      </GlassMenuActions>

                      <GlassMenuSeparator />
                      <GlassMenuItem
                        icon={<IconUndo size={16} />}
                        disabled={undoCount === 0}
                        label="撤销"
                        onSelect={undo}
                      >
                        撤销
                      </GlassMenuItem>
                      <GlassMenuItem
                        icon={<IconRedo size={16} />}
                        disabled={redoCount === 0}
                        label="重做"
                        onSelect={redo}
                      >
                        重做
                      </GlassMenuItem>
                      <GlassMenuItem
                        icon={<IconLayout size={16} />}
                        subtitle="自动编组 + 锁定防误触 · 可撤销"
                        label="一键整理画布"
                        onSelect={autoLayout}
                      >
                        一键整理画布
                      </GlassMenuItem>

                      <GlassMenuSeparator />
                      <GlassMenuHeading>模式</GlassMenuHeading>
                      <GlassMenuItem
                        role="menuitemradio"
                        checked={deskMode === "director"}
                        icon={<IconClapper size={16} />}
                        subtitle="分镜、分镜表与镜头编排"
                        label="导演台"
                        onSelect={() => switchDeskMode("director")}
                      >
                        导演台
                      </GlassMenuItem>
                      <GlassMenuItem
                        role="menuitemradio"
                        checked={deskMode === "editor"}
                        icon={<IconFilm size={16} />}
                        subtitle="时间线剪辑与合成"
                        label="剪辑台"
                        onSelect={() => switchDeskMode("editor")}
                      >
                        剪辑台
                      </GlassMenuItem>

                      <GlassMenuSeparator />
                      <GlassMenuItem
                        icon={<IconFilm size={16} />}
                        detail={`${publishQueue.filter((it) => it.status !== "published").length} 条待发`}
                        label="待发布"
                        onSelect={() => setPublishOpen(true)}
                      >
                        待发布
                      </GlassMenuItem>

                      <GlassMenuSeparator />
                      <GlassMenuHeading>更多工具</GlassMenuHeading>
                      <GlassMenuActions aria-label="更多工具" className="lg-menu-actions-3">
                        {([
                          { label: "资产库", icon: <IconAsset size={17} />, action: () => setRailPanel("assets") },
                          { label: "节点库", icon: <IconListManage size={17} />, action: () => setRailPanel("library") },
                          { label: "生成历史", icon: <IconHistory size={17} />, action: () => setRailPanel("history") },
                          { label: "Skill 中心", icon: <IconWand size={17} />, action: () => setSkillCenterOpen(true) },
                          { label: "灵感库", icon: <IconBulb size={17} />, action: () => setInspirationOpen(true) },
                          { label: "工具箱", icon: <IconBolt size={17} />, action: () => setPowerToolsKind((cur) => cur ?? "commerce") },
                          { label: "艺术字助手", icon: <IconText size={17} />, action: () => setArtTextOpen(true) },
                          { label: "API Key", icon: <IconSliders size={17} />, action: () => setApiKeysOpen(true) },
                          { label: "额度", icon: <IconGauge size={17} />, action: () => { setUsageOpen(true); void fetchUsage(); } },
                        ] as Array<{ label: string; icon: ReactNode; action: () => void }>).map((item) => (
                          <GlassMenuItem
                            key={item.label}
                            icon={item.icon}
                            label={`打开${item.label}`}
                            onSelect={item.action}
                          >
                            {item.label}
                          </GlassMenuItem>
                        ))}
                      </GlassMenuActions>
                    </GlassMenuPopup>
                  </GlassMenu>
                </div>
              </>
            )}
          </>
        )}

        {/* ---- generator panel (生成配置 node carries its own card controls) ----
            Hidden for the whole node/connect drag and while the
            添加下游节点 menu is open; it pops up only after the
            drag ends (pointerup) with a node still selected.
            v0.14.7: never rendered while the node detail modal is open. */}
        {composerVisible && selectedNode && (
          <GeneratorPanel
            node={selectedNode}
            allNodes={nodes}
            upstream={selectedUpstream}
            collapsed={generatorCollapsed}
            lifted={timelineOpen}
            shifted={false}
            textareaRef={promptRef}
            onToggleCollapse={() => {
              setDetailNodeId(null);
              setGeneratorCollapsed((cur) => !cur);
            }}
            onClose={() => setSelectedIds([])}
            onPatch={patchNode}
            onGenerate={(n) => void handleGenerate(n, undefined, undefined, { closeSheet: true })}
            onDelete={(n) => deleteNodes([n.id])}
            onUpload={(node) => {
              uploadTargetRef.current = node.id;
              mediaInputRef.current?.click();
            }}
            onOpenActions={() => setNodeActionsOpen(true)}
            showToast={showToast}
          />
        )}

        {/* ---- double-click free generation menu ---- */}
        {createMenu && (
          <div className="glass-strong glass-pop-center absolute z-40 w-64 rounded-[28px] p-2"
            style={{ left: createMenu.x, top: createMenu.y }} role="menu" aria-label="自由生成菜单">
            <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-[var(--dim)]">在这里自由生成</p>
            {[
              { label: "文生图", desc: "图片节点 + 底部生成器", type: "image" as NodeType, icon: <IconImage size={16} /> },
              { label: "文生视频", desc: "视频节点 + 底部生成器", type: "video" as NodeType, icon: <IconVideo size={16} /> },
              { label: "故事脚本", desc: "分镜表脚本节点", type: "script" as NodeType, icon: <IconScript size={16} /> },
              { label: "文本", desc: "提示词 / 台词文本", type: "text" as NodeType, icon: <IconText size={16} /> },
              { label: "音频", desc: "配音 / BGM", type: "audio" as NodeType, icon: <IconAudio size={16} /> },
              { label: "视频合成", desc: "连入片段拼成片", type: "compose" as NodeType, icon: <IconCompose size={16} /> },
              { label: "生成配置", desc: "上游输入汇总，开始生成到下游", type: "config" as NodeType, icon: <IconSliders size={16} /> },
              { label: "序列", desc: "镜头排序，入时间线成片", type: "sequence" as NodeType, icon: <IconFilm size={16} /> },
            ].map((item) => (
              <button key={item.label} type="button" role="menuitem" aria-label={`新建${item.label}`}
                onClick={() => {
                  addNode(item.type, { x: createMenu.worldX - 160, y: createMenu.worldY - TITLE_H });
                  requestAnimationFrame(() => promptRef.current?.focus());
                }}
                className="flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left hover:bg-white/5 max-md:min-h-12">
                <span style={{ color: TYPE_META[item.type].color }}>{item.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm">{item.label}</span>
                  <span className="block text-xs text-[var(--dim)]">{item.desc}</span>
                </span>
              </button>
            ))}
            <div className="my-1.5 h-px bg-white/5" />
            <MenuItem icon={<IconRedo size={15} />} label="视频复刻" hint="1段视频一键同款/换脸"
              onClick={() => openReplica()} />
            <MenuItem icon={<IconUpload size={15} />} label="上传文件" hint="图片/视频/音频"
              onClick={() => {
                uploadTargetRef.current = null;
                setCreateMenu(null);
                mediaInputRef.current?.click();
              }} />
          </div>
        )}

        {/* ---- add downstream/upstream node menu ---- */}
        {downstreamMenu && (
          <div
            className="glass-strong glass-pop-center absolute z-40 w-56 rounded-[28px] p-2"
            style={{ left: downstreamMenu.x, top: downstreamMenu.y }}
            role="menu"
            aria-label={downstreamMenu.side === "out" ? "添加下游节点" : "添加上游节点"}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <p className="px-3 pb-1 pt-2 text-[13px] text-[var(--dim)]">
              {downstreamMenu.side === "out" ? "添加下游节点" : "添加上游节点"}
            </p>
            {(
              [
                { type: "video" as NodeType, icon: <IconVideo size={20} /> },
                { type: "image" as NodeType, icon: <IconImage size={20} /> },
                { type: "audio" as NodeType, icon: <IconAudio size={20} /> },
                { type: "text" as NodeType, icon: <IconText size={20} /> },
                { type: "script" as NodeType, icon: <IconScript size={20} /> },
                { type: "config" as NodeType, icon: <IconSliders size={20} /> },
                { type: "compose" as NodeType, icon: <IconCompose size={20} /> },
                { type: "sequence" as NodeType, icon: <IconFilm size={20} /> },
              ]
            ).map((item) => (
              <button
                key={item.type}
                type="button"
                role="menuitem"
                aria-label={`添加${TYPE_META[item.type].label}节点并连线`}
                onClick={() => createLinkedNode(item.type)}
                className="flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 text-left text-base text-white transition hover:bg-white/8 active:bg-white/12"
              >
                <span style={{ color: TYPE_META[item.type].color }}>{item.icon}</span>
                {TYPE_META[item.type].label}
              </button>
            ))}
          </div>
        )}

        {/* ---- 剪辑台时间轴 dock: canvas + timeline on one screen,
            always present, foldable; expanded on the editing desk ---- */}
        {!dragActive && (!isMobileUi || timelineOpen) && (
          <TimelineDock
            mode={deskMode}
            open={timelineOpen}
            clips={timelineClips}
            sourceLabel={timeline.sourceLabel}
            composeTitle={timeline.compose?.title ?? null}
            targetSeconds={targetSeconds}
            onTargetChange={setTargetSeconds}
            onOpenChange={setTimelineOpen}
            onSwitchMode={switchDeskMode}
            onSelectClip={(clipId) => {
              const clip = nodes.find((n) => n.id === clipId);
              if (clip) locateNode(clip);
            }}
            onFineCut={() => applyFineCut(false)}
            onCompose={() => applyFineCut(true)}
          />
        )}

        {/* ---- context menu ---- */}
        {contextMenu && (
          <div className="glass-strong glass-pop-center absolute z-40 max-h-[70dvh] w-60 overflow-y-auto rounded-[28px] p-2"
            style={{ left: contextMenu.x, top: contextMenu.y }} role="menu" aria-label="节点菜单">
            {contextMenu.kind === "blank" && (
              <>
                <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-[var(--dim)]">添加节点</p>
                {TYPE_ORDER.map((type) => {
                  const meta = TYPE_META[type];
                  const Icon = meta.icon;
                  return (
                    <button key={type} type="button" role="menuitem" aria-label={`添加${meta.label}节点`}
                      onClick={() => addNode(type, { x: contextMenu.worldX - 160, y: contextMenu.worldY - TITLE_H })}
                      className="flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5 max-md:min-h-12 max-md:text-[15px]">
                      <span style={{ color: meta.color }}>
                        <Icon size={16} />
                      </span>
                      {meta.label}节点
                    </button>
                  );
                })}
              </>
            )}
            {contextMenu.kind === "node" && contextNode && (
              <>
                <MenuItem icon={<IconExpand size={15} />} label="打开节点详情" hint="右侧面板"
                  onClick={() => {
                    setContextMenu(null);
                    setSelectedIds([contextNode.id]);
                    openNodeDetail(contextNode.id);
                  }} />
                {(contextNode.type === "video" || contextNode.type === "compose") && contextNode.mediaUrl && (
                  <MenuItem icon={<IconPlay size={15} />} label="放大播放" hint="双击画面"
                    onClick={() => { setContextMenu(null); openVideoModal(contextNode); }} />
                )}
                {(contextNode.type === "video" || contextNode.type === "compose") && contextNode.mediaUrl && (
                  <MenuItem icon={<IconRedo size={15} />} label="视频复刻" hint="1段视频同款/换脸"
                    onClick={() => { setContextMenu(null); openReplica({ videoUrl: contextNode.mediaUrl, title: contextNode.title }); }} />
                )}
                {(contextNode.type === "video" || contextNode.type === "compose") && (
                  <MenuItem icon={<IconFilm size={15} />} label="加入待发布" hint="选平台全自动发布"
                    onClick={() => addToPublish(contextNode.id)} />
                )}
                {contextNode.type === "image" && contextNode.mediaUrl && (
                  <MenuItem icon={<IconExpand size={15} />} label="放大看图" hint="点画面"
                    onClick={() => { setContextMenu(null); openImageModal(contextNode); }} />
                )}
                <MenuItem
                  icon={<IconSparkles size={15} />}
                  label={
                    contextNode.status === "generating"
                      ? "生成中…"
                      : contextNode.type === "config"
                        ? "开始生成"
                        : contextNode.status === "failed"
                          ? "重试生成"
                          : "立即生成"
                  }
                  onClick={() => {
                    setContextMenu(null);
                    void handleGenerate(contextNode);
                  }}
                />
                {(contextNode.type === "image" || contextNode.type === "video") && contextNode.genStage === "none" && (
                  <MenuItem icon={<IconSparkles size={15} />} label="先出样片" hint="本节点低清验证"
                    onClick={() => { setContextMenu(null); generateSampleInPlace(contextNode); }} />
                )}
                {contextNode.genStage === "sample" && (
                  <MenuItem icon={<IconCheck size={15} />} label="确认样片出正片" hint="原地高清升级"
                    onClick={() => { setContextMenu(null); confirmSampleToFinal(contextNode); }} />
                )}
                {contextNode.type === "sequence" && (
                  <MenuItem icon={<IconCompose size={15} />} label="入时间线" hint="按序列顺序成片"
                    onClick={() => { setContextMenu(null); sequenceToTimeline(contextNode); }} />
                )}
                <MenuItem
                  icon={<IconChat size={15} />}
                  label={
                    selectedIds.length > 1 && selectedIds.includes(contextNode.id)
                      ? `加入对话（${selectedIds.length} 个节点）`
                      : "加入对话"
                  }
                  hint="带进 Agent"
                  onClick={() =>
                    joinChat(
                      selectedIds.length > 1 && selectedIds.includes(contextNode.id)
                        ? selectedIds
                        : [contextNode.id],
                    )
                  }
                />
                <MenuItem icon={<IconLink size={15} />} label={`找上游（${neighborsOf(contextNode.id, "up").length} 个）`} hint="沿连线定位来源"
                  onClick={() => { setContextMenu(null); findNeighbors(contextNode, "up"); }} />
                <MenuItem icon={<IconLink size={15} />} label={`找下游（${neighborsOf(contextNode.id, "down").length} 个）`} hint="沿连线定位去向"
                  onClick={() => { setContextMenu(null); findNeighbors(contextNode, "down"); }} />
                <MenuItem
                  icon={contextNode.locked ? <IconUnlock size={15} /> : <IconLock size={15} />}
                  label={contextNode.locked ? "解锁资产" : "锁定资产"}
                  hint={contextNode.locked ? "解锁后才能改" : "不重做/不删/不动"}
                  onClick={() => {
                    setNodesLocked([contextNode.id], !contextNode.locked);
                    setContextMenu(null);
                  }}
                />
                {!contextNode.locked && contextNode.type !== "config" && contextNode.type !== "sequence" && (
                  <MenuItem icon={<IconTarget size={15} />} label="只重做这个资产" hint="其余不动"
                    onClick={() => {
                      setContextMenu(null);
                      void handleGenerate(contextNode);
                    }} />
                )}
                <MenuItem icon={<IconCopy size={15} />} label="复制" hint="Ctrl+D"
                  onClick={() => { duplicateNodes([contextNode.id]); setContextMenu(null); }} />
                <MenuItem icon={<IconPencil size={15} />} label="改名"
                  onClick={() => { setRenamingId(contextNode.id); setContextMenu(null); }} />
                <MenuItem icon={<IconAsset size={15} />} label={contextNode.asset ? "取消资产标记" : "创建资产"}
                  onClick={() => {
                    patchNode(contextNode.id, { asset: !contextNode.asset });
                    setContextMenu(null);
                    showToast(contextNode.asset ? "已取消资产标记" : "已加入资产库，在顶部资产库查看");
                  }} />
                {(contextNode.type === "video" || contextNode.type === "compose") && (
                  <MenuItem
                    icon={<IconVideo size={15} />}
                    label={contextNode.referenceVideo ? "取消参考视频" : "设为参考视频"}
                    hint="连下游计参考槽位"
                    onClick={() => {
                      toggleReferenceVideo(contextNode);
                      setContextMenu(null);
                    }}
                  />
                )}
                {contextNode.type === "image" && (
                  <MenuItem icon={<IconCharacter size={15} />} label="换人物手动连线" hint="点选目标只换人"
                    onClick={() => { setContextMenu(null); startSwapConnect(contextNode, "person-swap"); }} />
                )}
                {contextNode.type === "image" && (
                  <MenuItem icon={<IconCart size={15} />} label="换品手动连线" hint="点选目标只换商品"
                    onClick={() => { setContextMenu(null); startSwapConnect(contextNode, "product-swap"); }} />
                )}
                {genJobs.some((j) => j.nodeId === contextNode.id && j.status === "awaiting-backfill") && (
                  <MenuItem icon={<IconDownload size={15} />} label="重试回传" hint="结果已暂存不重生成"
                    onClick={() => { setContextMenu(null); void retryBackfill(contextNode); }} />
                )}
                {contextNode.mediaUrl && (
                  <MediaLink role="menuitem" aria-label="下载媒体" href={contextNode.mediaUrl} download target="_blank" rel="noreferrer"
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-sm hover:bg-white/5"
                    onClick={() => setContextMenu(null)}>
                    <span className="text-[var(--dim)]"><IconDownload size={15} /></span>
                    下载媒体
                  </MediaLink>
                )}
                <MenuItem icon={<IconWorkflow size={15} />} label="存为工作流"
                  onClick={() => saveAsWorkflow(selectedIds.length > 1 ? selectedIds : [contextNode.id], `${contextNode.title} 工作流`)} />
                <div className="my-1.5 h-px bg-white/5" />
                <MenuItem icon={<IconTrash size={15} />} label="删除" hint="Delete" danger
                  onClick={() => { deleteNodes([contextNode.id]); setContextMenu(null); }} />
              </>
            )}
            {contextMenu.kind === "group" && contextGroup && (
              <>
                <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-[var(--dim)]">
                  {contextGroup.title}
                  {contextGroup.locked ? " · 已锁定防误触" : ""}
                </p>
                <MenuItem
                  icon={contextGroup.locked ? <IconUnlock size={15} /> : <IconLock size={15} />}
                  label={contextGroup.locked ? "解锁组" : "锁定组防误触"}
                  hint={contextGroup.locked ? "可拖动/解组" : "拖不动删不掉"}
                  onClick={() => {
                    setGroupLocked(contextGroup.id, !contextGroup.locked);
                    setContextMenu(null);
                  }}
                />
                <MenuItem icon={<IconPlus size={15} />} label="放大整组" hint="整组一起放大"
                  onClick={() => { scaleGroup(contextGroup.id, 1.18); setContextMenu(null); }} />
                <MenuItem icon={<IconGroup size={15} />} label="缩小整组" hint="整组一起缩小"
                  onClick={() => { scaleGroup(contextGroup.id, 1 / 1.18); setContextMenu(null); }} />
                <MenuItem icon={<IconSparkles size={15} />} label="整组生成" hint="未生成的节点"
                  onClick={() => { groupGenerate(contextGroup); setContextMenu(null); }} />
                <MenuItem icon={<IconCheck size={15} />} label="整组确认" hint="待确认→已确认"
                  onClick={() => { groupConfirm(contextGroup); setContextMenu(null); }} />
                <MenuItem icon={<IconWorkflow size={15} />} label="存为工作流"
                  onClick={() =>
                    saveAsWorkflow(nodes.filter((n) => n.groupId === contextGroup.id).map((n) => n.id), contextGroup.title)
                  } />
                <MenuItem icon={<IconGroup size={15} />} label="解组"
                  hint={contextGroup.locked ? "先解锁组" : "Ctrl+Shift+G"}
                  onClick={() => ungroup(contextGroup.id)} />
                <div className="my-1.5 h-px bg-white/5" />
                <MenuItem icon={<IconTrash size={15} />} label="删除组内节点"
                  hint={contextGroup.locked ? "先解锁组" : undefined} danger
                  onClick={() => {
                    if (contextGroup.locked) {
                      setContextMenu(null);
                      showToast(`「${contextGroup.title}」已锁定防误触，点组标题的锁图标解锁后才能删除组内节点`);
                      return;
                    }
                    deleteNodes(nodes.filter((n) => n.groupId === contextGroup.id).map((n) => n.id));
                    ungroup(contextGroup.id);
                  }} />
              </>
            )}
          </div>
        )}

        <div className={`pointer-events-none absolute inset-x-2 top-safe-offset-3 z-30 items-start gap-1 sm:inset-x-3 sm:gap-2 ${isMobileUi ? "hidden" : "flex"}`}>
        {/* ---- top-left: back home + project name/menu ---- */}
        <div className="pointer-events-none flex min-w-0 flex-1 items-start gap-1 sm:gap-2">
          <button
            type="button"
            aria-label="返回主页"
            title="保存当前画布并返回主页"
            onClick={() => { setQuickToolsOpen(false); void handleBackHome(); }}
            className="glass pointer-events-auto flex min-h-11 shrink-0 items-center gap-1.5 rounded-full py-2 pl-1.5 pr-1.5 text-sm font-semibold text-cyan-100 transition hover:brightness-125 active:scale-[0.98] xl:pl-3 xl:pr-3.5"
          >
            <IconArrowLeft size={17} />
            <span className="max-xl:hidden">返回主页</span>
          </button>
          <div className="pointer-events-auto relative min-w-0 max-[359px]:hidden">
          <button type="button" aria-label="项目菜单" title="项目菜单：改名 / 搜索节点 / 导出导入" aria-expanded={projectMenu}
            onClick={() => {
              setProjectMenu((cur) => !cur);
              setRailPanel(null);
              setQuickToolsOpen(false);
              setMoreMenuOpen(false);
            }}
            className="glass flex min-h-11 max-w-full items-center gap-1 rounded-full py-2 pl-1 pr-1 transition hover:brightness-125 sm:pl-2.5 sm:pr-2 xl:max-w-[340px] xl:pl-3.5 xl:pr-2.5">
            <span className="truncate text-xs font-semibold max-sm:hidden sm:text-sm">{title}</span>
            <span className="h-2 w-2 shrink-0 rounded-full max-xl:hidden" style={{ background: saveDot }} title={saveLabel} />
            <span className="shrink-0 text-[var(--dim)] sm:max-xl:hidden">
              <IconMenu size={15} />
            </span>
          </button>

          {projectMenu && (
            <div className="glass-strong glass-pop mt-2 max-h-[72dvh] w-72 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-[28px] p-2" role="menu" aria-label="项目菜单">
              <label className="block px-2.5 pb-1 pt-1.5">
                <span className="mb-1 block text-[11px] text-[var(--dim)]">项目名</span>
                <input aria-label="项目名" value={title} {...FIELDS.saveCanvas.title}
                  onChange={(e) => {
                    markDirty();
                    setTitle(e.target.value);
                  }}
                  className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2 text-sm outline-none focus:border-cyan-300/40" />
              </label>
              <div className="relative px-2.5 pb-1 pt-1">
                <span className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-[var(--dim)]">
                  <IconSearch size={14} />
                </span>
                <input aria-label="搜索节点" value={searchQuery} placeholder="搜索节点，定位高亮…"
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full rounded-full border border-white/10 bg-black/40 py-2 pl-8 pr-3 text-sm outline-none placeholder:text-[var(--dim)] focus:border-cyan-300/40" />
              </div>
              {searchQuery.trim() &&
                (searchResults.length === 0 ? (
                  <p className="px-4 py-2 text-sm text-[var(--dim)]">没有匹配的节点</p>
                ) : (
                  searchResults.map((node) => (
                    <button key={node.id} type="button" aria-label={`定位节点：${node.title}`}
                      onClick={() => {
                        locateNode(node);
                        setProjectMenu(false);
                      }}
                      className="flex w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5 max-md:min-h-12 max-md:text-[15px]">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: TYPE_META[node.type].color }} />
                      <span className="min-w-0 flex-1 truncate">{node.title}</span>
                      <span className="text-xs text-[var(--dim)]">{TYPE_META[node.type].label}</span>
                    </button>
                  ))
                ))}
              <div className="my-1.5 h-px bg-white/5" />
              <MenuItem icon={<IconArrowLeft size={15} />} label="返回主页" hint="保存并回主页"
                onClick={() => { setProjectMenu(false); void handleBackHome(); }} />
              <MenuItem icon={<IconFit size={15} />} label="适应全部节点" hint="看全貌"
                onClick={() => { fitAll(nodes); setProjectMenu(false); }} />
              <MenuItem icon={<IconExpand size={15} />} label="自动适配当前屏幕" hint={`${TIER_LABEL[tier]}尺寸`}
                onClick={() => {
                  frameAdaptive(nodes);
                  setProjectMenu(false);
                  showToast(`已按${TIER_LABEL[tier]}尺寸适配画布`);
                }} />
              <MenuItem icon={<IconLayout size={15} />} label="一键整理画布" hint="自动编组+锁定"
                onClick={() => { autoLayout(); setProjectMenu(false); }} />
              <MenuItem icon={<IconTemplate size={15} />} label="打开起始卡" hint="素材/模板/角色/灵感/短剧"
                onClick={() => { setStartCardsOpen(true); setProjectMenu(false); }} />
              <MenuItem icon={<IconBot size={15} />} label="打开 Agent 创作面板" hint="技能/自动生成"
                onClick={() => openAgent({ focus: true })} />
              <MenuItem icon={<IconClapper size={15} />} label="打开短剧工作室" hint="大纲/三视图/分镜图/拼集"
                onClick={openStudio} />
              <MenuItem icon={<IconMusic size={15} />} label="打开音乐MV" hint="歌名/歌词逐句应景"
                onClick={openMusicMv} />
              <MenuItem icon={<IconDownload size={15} />} label="导出 JSON"
                onClick={() => { exportJson(); setProjectMenu(false); }} />
              <MenuItem icon={<IconUpload size={15} />} label="导入 JSON"
                onClick={() => fileInputRef.current?.click()} />
              <MenuItem icon={<IconEraser size={15} />} label="清空画布" danger
                onClick={() => { setConfirmClear(true); setProjectMenu(false); }} />
              <div className="my-1.5 h-px bg-white/5" />
              <button type="button" aria-label="保存状态"
                onClick={() => { if (saveState === "error") void doSave(); }}
                className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-xs text-[var(--dim)] hover:bg-white/5">
                <span className="h-2 w-2 rounded-full" style={{ background: saveDot }} />
                {saveLabel} · {nodes.length} 个节点 {edges.length} 条连线
              </button>
              <p className="px-2.5 pb-2 pt-1 text-[11px] leading-relaxed text-[var(--dim)]">
                按 a 键唤出 Agent 全自动 · 双击/长按空白自由生成 · 单指拖动画布 · 双指捏合缩放 · 长按节点出菜单（视频可设为参考视频）· 「更多」菜单里有资产库/视图/工具/模式 · Shift+拖拽框选，Ctrl+G 打组（编组即锁定防误触；拖组标题整组移动，组头＋/−或右下角手柄整组缩放）· 一键整理后自动编组并锁定 · 点节点打开详情，拖动移动节点 · 滚轮缩放，空格+拖拽平移
              </p>
            </div>
          )}
          </div>
        </div>
        {/* ---- top bar, ONE flex row (2026-12-19 overlap fix):
            left （返回主页+画布名， title truncates) | center 「工具」
            dropdown | right （艺术字助手/短剧/Agent/Skill/待发布/更多）.
            Previously the three groups were separately absolutely
            positioned and adding 艺术字助手 widened the right group
            until it covered the centered 工具 button. In one flex
            row they can never overlap: the left/right sections are
            flex-1 (tool stays centered while there is room; the
            right section is also min-w-max, since a plain flex-1
            section shrinks below its content and the buttons
            overflow left over the tool — probe-caught), the
            canvas title truncates first, full labels only at xl,
            and on phones Agent/Skill collapse to icons and the
            title to a menu icon so every entry stays visible and
            tappable at 360px. The container is pointer-events-none
            so its transparent span never blocks canvas drags. ---- */}
        {!agentOpen && !studioOpen && !musicMvOpen && !ecommerceMasterOpen && !dramaMasterOpen && !dragActive && (
          <>
            {quickToolsOpen && (
              <button type="button" aria-label="关闭工具菜单" onClick={() => setQuickToolsOpen(false)}
                className="pointer-events-auto fixed inset-0 z-20 cursor-default bg-transparent" />
            )}
            <div className="pointer-events-auto relative shrink-0">
              <button type="button" aria-label="打开工具菜单" aria-expanded={quickToolsOpen} aria-haspopup="menu"
                title="工具：电商大师 / 短剧大师 / 电商工坊 / 对标反推 / 故事脚本生成 / 角色三视图 / 首帧图生视频 / 批量生成视频"
                onClick={() => { setQuickToolsOpen((cur) => !cur); setMoreMenuOpen(false); setProjectMenu(false); }}
                className={`glass flex min-h-11 shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full py-2 pl-1 pr-0.5 text-xs font-medium transition hover:brightness-125 active:scale-[0.98] sm:gap-1 sm:pl-2.5 sm:pr-2 xl:gap-1.5 xl:pl-3.5 xl:pr-3 xl:text-sm ${quickToolsOpen ? "text-cyan-100" : "text-[var(--text)]"}`}>
                <span className="text-amber-300 max-xl:hidden"><IconBolt size={16} /></span>
                工具
                <span className="text-[var(--dim)]">{quickToolsOpen ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}</span>
              </button>
              {quickToolsOpen && (
                <div className="glass-strong glass-pop fixed inset-x-2 top-safe-offset-16 z-40 grid grid-cols-2 gap-1 rounded-[24px] p-2 sm:absolute sm:inset-x-auto sm:left-1/2 sm:top-full sm:mt-2 sm:w-[min(360px,calc(100vw-1rem))] sm:-translate-x-1/2"
                  role="menu" aria-label="工具菜单">
                  <button type="button" role="menuitem" aria-label="打开音乐MV" title="音乐MV：输入歌名/歌词，逐句剧本分镜，每句应景画面，生成合成"
                    onClick={openMusicMv}
                    className="col-span-2 flex min-h-11 items-center gap-2 whitespace-nowrap rounded-2xl bg-violet-400 px-3 py-2 text-left text-sm font-semibold text-black transition hover:brightness-110">
                    <IconMusic size={16} />
                    音乐MV
                    <span className="text-xs font-medium text-black/70">歌名/歌词逐句应景</span>
                  </button>
                  <button type="button" role="menuitem" aria-label="打开电商大师" title="电商大师：套图9张构成/主图视频/主图优化/详情图/白底图，案例一键同款"
                    onClick={() => { setQuickToolsOpen(false); setEcommerceMasterOpen(true); }}
                    className="col-span-1 flex min-h-11 items-center gap-2 whitespace-nowrap rounded-2xl bg-amber-300 px-3 py-2 text-left text-sm font-semibold text-black transition hover:brightness-110">
                    <IconCart size={16} />
                    电商大师
                  </button>
                  <button type="button" role="menuitem" aria-label="打开短剧大师" title="短剧大师：上传剧本/生成剧本/短剧出海，28风格，5–30集"
                    onClick={() => { setQuickToolsOpen(false); setDramaMasterOpen(true); }}
                    className="col-span-1 flex min-h-11 items-center gap-2 whitespace-nowrap rounded-2xl bg-rose-300 px-3 py-2 text-left text-sm font-semibold text-black transition hover:brightness-110">
                    <IconClapper size={16} />
                    短剧大师
                  </button>
                  {[
                    { label: "参考库", icon: <IconCharacter size={16} />, action: () => setPoseAtlasOpen(true) },
                    { label: "电商工坊", icon: <IconCart size={16} />, action: () => setPowerToolsKind("commerce") },
                    { label: "对标反推", icon: <IconTarget size={16} />, action: () => setPowerToolsKind("benchmark") },
                    { label: "故事脚本生成", icon: <IconClapper size={16} />, action: quickStory },
                    { label: "角色三视图", icon: <IconCharacter size={16} />, action: quickCharacter },
                    { label: "首帧图生视频", icon: <IconFilm size={16} />, action: quickFirstFrame },
                    { label: "批量生成视频", icon: <IconVideo size={16} />, action: batchVideos },
                  ].map((item) => (
                    <button key={item.label} type="button" role="menuitem" aria-label={item.label} title={item.label}
                      onClick={() => { setQuickToolsOpen(false); item.action(); }}
                      className="flex min-h-11 items-center gap-2 whitespace-nowrap rounded-2xl px-3 py-2 text-left text-sm text-[#d8d8de] transition hover:bg-white/8 hover:text-white">
                      <span className="shrink-0 text-cyan-300">{item.icon}</span>
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* ---- top bar right group: 艺术字助手/短剧/Agent/Skill/待发布/更多；
            视图/工具/模式收进「更多」分组菜单，功能一个不少 ---- */}
        {!agentOpen && !studioOpen && !musicMvOpen && !ecommerceMasterOpen && !dramaMasterOpen && (
          <>
            {moreMenuOpen && (
              <button type="button" aria-label="关闭更多菜单" onClick={() => setMoreMenuOpen(false)}
                className="pointer-events-auto fixed inset-0 z-20 cursor-default bg-transparent" />
            )}
            <div className="pointer-events-none flex min-w-max flex-1 items-center justify-end gap-0.5 sm:gap-1.5 xl:gap-2">
              <button type="button" aria-label="打开音乐MV" title="音乐MV：输入歌名/歌词，逐句写剧本，每句一个应景画面节点，生成合成成片"
                onClick={openMusicMv}
                className="pointer-events-auto flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-violet-400 py-2 pl-1.5 pr-2 text-xs font-semibold text-black shadow-[0_10px_28px_rgba(167,139,250,0.4)] transition hover:brightness-110 active:scale-[0.98] sm:pl-2.5 sm:pr-3 xl:gap-1.5 xl:pl-3.5 xl:pr-4 xl:text-sm">
                <span><IconMusic size={16} /></span>
                {compactTop ? "MV" : "音乐MV"}
              </button>
              <button type="button" aria-label="打开艺术字助手" title="艺术字助手：姓氏头像壁纸/艺术字海报/产品详情/直播展台/婚庆请柬/节日贺卡/店铺招牌/表情包改字，一键建节点直接生成"
                onClick={() => { setMoreMenuOpen(false); setQuickToolsOpen(false); setArtTextOpen(true); }}
                className="glass pointer-events-auto flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full py-2 pl-0.5 pr-0.5 text-xs font-medium text-amber-100 transition hover:brightness-125 active:scale-[0.98] sm:pl-1.5 sm:pr-1.5 xl:gap-2 xl:pl-3 xl:pr-3.5 xl:text-sm">
                <span className={`text-amber-300 ${compactTop ? "" : "max-xl:hidden"}`}><IconText size={17} /></span>
                {!compactTop && <>艺术字<span className="max-xl:hidden">助手</span></>}
              </button>
              <button type="button" aria-label="打开短剧工作室" title="短剧工作室：剧本→三视图/场景→分镜表→分镜图→镜头视频→配音→时间线"
                onClick={() => { setMoreMenuOpen(false); setQuickToolsOpen(false); openStudio(); }}
                className="glass pointer-events-auto flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full py-2 pl-0.5 pr-0.5 text-xs font-medium text-rose-100 transition hover:brightness-125 active:scale-[0.98] sm:pl-1.5 sm:pr-1.5 xl:gap-2 xl:pl-3 xl:pr-3.5 xl:text-sm">
                <span className={`text-rose-300 ${compactTop ? "" : "max-xl:hidden"}`}><IconClapper size={17} /></span>
                {!compactTop && <>短剧<span className="max-xl:hidden">工作室</span></>}
              </button>
              <button type="button" aria-label="打开 Agent 创作面板" title="和 Agent 一起创作：技能、@主体、自动建节点生成"
                onClick={() => { setMoreMenuOpen(false); setQuickToolsOpen(false); openAgent({ focus: true }); }}
                className="glass pointer-events-auto flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full py-2 pl-0.5 pr-0.5 text-xs font-medium text-cyan-100 transition hover:brightness-125 active:scale-[0.98] sm:pl-1.5 sm:pr-1.5 xl:gap-2 xl:pl-3 xl:pr-3.5 xl:text-sm">
                <span className="relative text-cyan-300 sm:max-xl:hidden">
                  <IconBot size={17} />
                  {agentActive && <span className="status-blink absolute -right-1 -top-1 h-2 w-2 rounded-full bg-cyan-300" />}
                </span>
                <span className="max-sm:hidden">Agent</span>
                {agentActive && <span className="text-xs text-cyan-300 max-xl:hidden">运行中…</span>}
              </button>
              <button type="button" aria-label="打开 Skill 中心" title="Skill 中心：内置技能（含舞蹈复刻）+ 自定义技能，查看步骤、一键运行、导入 Skill"
                onClick={() => { setMoreMenuOpen(false); setQuickToolsOpen(false); setSkillCenterOpen(true); }}
                className="glass pointer-events-auto flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full py-2 pl-0.5 pr-0.5 text-xs font-medium text-violet-100 transition hover:brightness-125 active:scale-[0.98] sm:pl-1.5 sm:pr-1.5 xl:gap-2 xl:pl-3 xl:pr-3.5 xl:text-sm">
                <span className="text-violet-300 sm:max-xl:hidden"><IconWand size={17} /></span>
                <span className="max-sm:hidden">Skill</span>
              </button>
              <button type="button"
                aria-label={`打开待发布中心（${publishQueue.filter((it) => it.status !== "published").length} 条待发）`}
                title="待发布：选平台、生成文案、全自动发布到抖音/快手/小红书/视频号/微博"
                onClick={() => { setMoreMenuOpen(false); setQuickToolsOpen(false); setPublishOpen(true); }}
                className="pointer-events-auto flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-rose-400 py-2 pl-0.5 pr-0.5 text-xs font-semibold text-black shadow-[0_10px_28px_rgba(251,113,133,0.35)] transition hover:brightness-110 active:scale-[0.98] sm:pl-1.5 sm:pr-1.5 xl:gap-1.5 xl:pl-3 xl:pr-3.5 xl:text-sm">
                <span><IconFilm size={16} /></span>
                <span className="max-xl:hidden">待发布</span>
                <span className="rounded-full bg-black px-1.5 py-0.5 text-[11px] font-bold leading-none text-rose-200">
                  {publishQueue.filter((it) => it.status !== "published").length}
                </span>
              </button>
              <div className="pointer-events-auto relative shrink-0">
                <button type="button" aria-label="更多功能菜单" aria-expanded={moreMenuOpen}
                  title="更多：工具 / 模式"
                  onClick={() => { setMoreMenuOpen((cur) => !cur); setQuickToolsOpen(false); setProjectMenu(false); }}
                  className={`glass flex min-h-11 items-center gap-1 whitespace-nowrap rounded-full py-2 pl-0.5 pr-0.5 text-xs font-medium transition hover:brightness-125 active:scale-[0.98] sm:pl-1.5 sm:pr-1.5 xl:gap-1.5 xl:pl-3 xl:pr-3.5 xl:text-sm ${moreMenuOpen ? "text-cyan-100" : "text-[var(--text)]"}`}>
                  <span className="text-cyan-300"><IconMore size={17} /></span>
                  <span className="max-xl:hidden">更多</span>
                </button>
                {moreMenuOpen && (
                  <div className="glass-strong glass-pop absolute right-0 top-full z-40 mt-2 max-h-[78dvh] w-80 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-[24px] p-2.5"
                    role="menu" aria-label="更多功能">
                    {/* 工具 */}
                    <p className="px-2 pb-1 pt-3 text-[11px] font-semibold tracking-wide text-[var(--dim)]">大师</p>
                    <button type="button" aria-label="打开音乐MV" aria-pressed={musicMvOpen}
                      title="音乐MV：输入歌名/歌词，逐句写剧本，每句一个应景画面节点，生成合成成片+封面"
                      onClick={openMusicMv}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl bg-violet-400/15 px-2.5 py-2 text-left text-sm font-medium text-violet-100 hover:bg-violet-400/25">
                      <span className="text-violet-300"><IconMusic size={16} /></span>
                      <span className="flex-1">音乐MV</span>
                      <span className="text-xs text-violet-200/80">逐句应景</span>
                    </button>
                    <button type="button" aria-label="打开电商大师" aria-pressed={ecommerceMasterOpen}
                      title="电商大师：套图9张构成（营销1细节2卖点2场景2人物2可调）/主图视频/主图优化发散稳定混合/详情图/白底图主体占比，案例一键同款"
                      onClick={() => { setMoreMenuOpen(false); setEcommerceMasterOpen(true); }}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl bg-amber-300/15 px-2.5 py-2 text-left text-sm font-medium text-amber-100 hover:bg-amber-300/25">
                      <span className="text-amber-300"><IconCart size={16} /></span>
                      <span className="flex-1">电商大师</span>
                      <span className="text-xs text-amber-200/80">套图/主图视频/优化</span>
                    </button>
                    <button type="button" aria-label="打开短剧大师" aria-pressed={dramaMasterOpen}
                      title="短剧大师：上传剧本（txt/md/doc/pdf≤10万字）/生成剧本/短剧出海地域语言，28风格，16:9/9:16，5/10/20/30集"
                      onClick={() => { setMoreMenuOpen(false); setDramaMasterOpen(true); }}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl bg-rose-300/15 px-2.5 py-2 text-left text-sm font-medium text-rose-100 hover:bg-rose-300/25">
                      <span className="text-rose-300"><IconClapper size={16} /></span>
                      <span className="flex-1">短剧大师</span>
                      <span className="text-xs text-rose-200/80">剧本/出海/28风格</span>
                    </button>
                    <p className="px-2 pb-1 pt-3 text-[11px] font-semibold tracking-wide text-[var(--dim)]">工具</p>
                    <button type="button" aria-label="打开参考库（角色卡/姿势/服装/人像）"
                      title="参考库：POSE & CHARACTER Atlas 角色卡 / 姿势 / 服装 / 人像，一键加入画布"
                      onClick={() => { setMoreMenuOpen(false); setPoseAtlasOpen(true); }}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5">
                      <span className="text-sky-300"><IconCharacter size={16} /></span>
                      <span className="flex-1">参考库</span>
                      <span className="text-xs text-[var(--dim)]">角色·姿势·服装·人像</span>
                    </button>
                    <button type="button" aria-label={`打开资产库（${assetNodes.length} 个资产）`} aria-pressed={railPanel === "assets"}
                      title="资产库：画布上的图片/视频/音频都在这，搜索、定位、加入画布"
                      onClick={() => { setRailPanel((cur) => (cur === "assets" ? null : "assets")); setProjectMenu(false); setMoreMenuOpen(false); }}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5">
                      <span className="text-cyan-300"><IconAsset size={16} /></span>
                      <span className="flex-1">资产库</span>
                      <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[11px] font-semibold leading-none text-cyan-100">{assetNodes.length}</span>
                    </button>
                    <button type="button" aria-label="一键整理画布" title="把节点按分组/工位整齐排布，整理后自动编组并锁定防误触（可撤销）"
                      onClick={() => { setMoreMenuOpen(false); autoLayout(); }}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5">
                      <span className="text-cyan-300"><IconLayout size={16} /></span>
                      <span className="flex-1">一键整理</span>
                      <span className="text-xs text-[var(--dim)]">自动编组+锁定 · 可撤销</span>
                    </button>
                    <button type="button" aria-label={edgesVisible ? "淡化连接线" : "高亮显示连接线"} aria-pressed={edgesVisible}
                      title={edgesVisible ? "连接线高亮中，点一下淡化" : "连接线已淡化，点一下高亮显示"}
                      onClick={() => setEdgesVisible((cur) => !cur)}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5">
                      <span className={edgesVisible ? "text-cyan-300" : "text-[var(--dim)]"}><IconLink size={16} /></span>
                      <span className="flex-1">连线{edges.length > 0 ? ` ${edges.length}` : ""}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${edgesVisible ? "bg-cyan-400/15 text-cyan-200" : "bg-white/8 text-[var(--dim)]"}`}>{edgesVisible ? "开" : "关"}</span>
                    </button>
                    <button type="button" aria-label="查看视频额度使用情况" title="视频额度使用可视化（按画布真实生成记录统计）"
                      onClick={() => { setMoreMenuOpen(false); setUsageOpen(true); void fetchUsage(); }}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${usage?.status === "blocked" ? "status-blink" : ""}`}
                        style={{ background: usage?.status === "blocked" ? "#fb7185" : usage?.status === "warn" ? "#fbbf24" : usage ? "#34d399" : "#9aa7bd" }} aria-hidden="true" />
                      <span className="text-[var(--dim)]"><IconGauge size={16} /></span>
                      <span className="flex-1">额度</span>
                      {usage && <span className="text-xs text-[var(--dim)]">7天 {usage.video.success7d} 条</span>}
                    </button>
                    <button type="button" aria-label="打开工具箱：电商工坊、对标反推、热舞导演、风格复刻、声音复刻、语音转写、本地部署" aria-pressed={powerToolsKind !== null}
                      title="工具箱：电商工坊（商品图出套图/详情/带货视频）/ 对标视频反推结构与模板 / 参考图复刻风格 / 声音复刻配音 / 录音转文字节点 / 本地部署与数据包导出"
                      onClick={() => { setMoreMenuOpen(false); setPowerToolsKind((cur) => (cur ? null : "commerce")); }}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5">
                      <span className="text-amber-300"><IconBolt size={16} /></span>
                      <span className="flex-1">工具箱</span>
                      <span className="text-xs text-[var(--dim)]">电商/对标/复刻/转写</span>
                    </button>
                    <button type="button" aria-label="打开 API Key 设置中心" title="各大厂商大模型 API Key：OpenAI/Claude/Gemini/DeepSeek/通义/豆包/智谱/Kimi/即梦可灵，Key 只存本机"
                      onClick={() => { setMoreMenuOpen(false); setApiKeysOpen(true); }}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5">
                      <span className="text-cyan-300"><IconBolt size={16} /></span>
                      <span className="flex-1">API Key</span>
                      <span className="text-xs text-[var(--dim)]">各大厂商模型</span>
                    </button>
                    <button type="button" aria-label="打开灵感库" title="灵感库：分类流程卡，一键套用到画布或交给 Agent"
                      onClick={() => { setMoreMenuOpen(false); setInspirationOpen(true); }}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5">
                      <span className="text-amber-300"><IconBulb size={16} /></span>
                      <span className="flex-1">灵感库</span>
                      <span className="text-xs text-[var(--dim)]">流程卡一键套用</span>
                    </button>
                    {/* 模式 — Liquid Glass Segmented */}
                    <p className="px-2 pb-1.5 pt-3 text-[11px] font-semibold tracking-wide text-[var(--dim)]">模式</p>
                    <GlassSegmented
                      kind="radio"
                      value={deskMode}
                      onValueChange={(v) => {
                        if (v === "director" || v === "editor") {
                          switchDeskMode(v);
                          setMoreMenuOpen(false);
                        }
                      }}
                      aria-label="导演台剪辑台切换"
                      className="seg-glass w-full"
                    >
                      <GlassSegmentedItem value="director">导演台</GlassSegmentedItem>
                      <GlassSegmentedItem value="editor">剪辑台</GlassSegmentedItem>
                    </GlassSegmented>
                    <button type="button" aria-label={`权限分级：当前${PERMISSION_META[permission].label}，点击切换`}
                      aria-expanded={permissionMenuOpen} title={`权限：${PERMISSION_META[permission].desc}`}
                      onClick={() => setPermissionMenuOpen((cur) => !cur)}
                      className="mt-1 flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 py-2 text-left text-sm hover:bg-white/5">
                      <span className="text-cyan-300"><IconSliders size={16} /></span>
                      <span className="flex-1">权限</span>
                      <span className="text-xs text-[var(--dim)]">{PERMISSION_META[permission].label}</span>
                      <span className="text-[var(--dim)]">{permissionMenuOpen ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}</span>
                    </button>
                    {permissionMenuOpen && (
                      <div role="group" aria-label="权限分级" className="pb-1">
                        <p className="px-2.5 pb-1 text-[11px] text-[var(--dim)]">权限分级（画布生成/删除和 Agent 都按这个执行）</p>
                        {(Object.keys(PERMISSION_META) as PermissionLevel[]).map((level) => (
                          <button key={level} type="button" role="menuitemradio"
                            aria-label={`权限设为${PERMISSION_META[level].label}`} aria-checked={permission === level}
                            onClick={() => { setPermission(level); savePermission(level); setPermissionMenuOpen(false); setMoreMenuOpen(false); showToast(`权限已设为「${PERMISSION_META[level].label}」：${PERMISSION_META[level].desc}`); }}
                            className={`flex w-full items-start gap-2 rounded-2xl px-2.5 py-2 text-left hover:bg-white/5 ${permission === level ? "bg-cyan-400/10" : ""}`}>
                            <span className={`mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full ${permission === level ? "bg-cyan-300 text-[#04121d]" : "bg-white/8 text-[var(--dim)]"}`}>
                              {permission === level ? <IconCheck size={12} /> : null}
                            </span>
                            <span className="min-w-0">
                              <span className="block text-sm font-medium">{PERMISSION_META[level].label}</span>
                              <span className="block text-xs leading-relaxed text-[var(--dim)]">{PERMISSION_META[level].desc}</span>
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    {nodes.some((n) => n.review !== "none") && (
                      <>
                        <p className="px-2 pb-1.5 pt-3 text-[11px] font-semibold tracking-wide text-[var(--dim)]">节点状态</p>
                        <div className="grid grid-cols-3 gap-1 rounded-2xl bg-white/5 p-1" role="group" aria-label="节点状态筛选">
                          {([
                            { value: "all", label: "全部" },
                            { value: "pending", label: "待确认" },
                            { value: "confirmed", label: "已确认" },
                          ] as Array<{ value: "all" | "pending" | "confirmed"; label: string }>).map((item) => (
                            <button key={item.value} type="button"
                              aria-label={item.value === "all" ? "显示全部节点（取消选中，恢复画布亮度）" : `打开${item.label}清单（${nodes.filter((n) => n.review === item.value).length} 个）`}
                              aria-pressed={item.value === "all" ? reviewListOpen === null : reviewListOpen === item.value}
                              onClick={() => {
                                setMoreMenuOpen(false);
                                if (item.value === "all") { setReviewListOpen(null); setSelectedIds([]); setSelectedEdgeId(null); setSelectedGroupId(null); }
                                else setReviewListOpen(item.value);
                              }}
                              className={`min-h-10 whitespace-nowrap rounded-xl px-1 py-2 text-[13px] transition ${(item.value === "all" ? reviewListOpen === null : reviewListOpen === item.value) ? "bg-white font-semibold text-black" : "text-[#c9c9d1] hover:bg-white/10"}`}>
                              {item.label}{item.value !== "all" && ` ${nodes.filter((n) => n.review === item.value).length}`}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
        </div>

        {museHint && !getCachedMuseAuth().loggedIn && (
          <div
            role="status"
            className="glass-strong glass-pop absolute left-1/2 top-safe-offset-16 z-[75] flex w-max max-w-[94vw] -translate-x-1/2 items-center gap-2 rounded-full py-1.5 pl-4 pr-1.5 text-[13px] font-medium text-white shadow-lg"
          >
            <span className="text-cyan-300">
              <IconSparkles size={15} />
            </span>
            <span>登录 Muse.ai 即可直接生成</span>
            <button
              type="button"
              aria-label="登录 Muse.ai"
              onClick={() => {
                openMuseLogin();
                window.setTimeout(() => {
                  if (getCachedMuseAuth().loggedIn) setMuseHint(false);
                }, 4000);
              }}
              className="min-h-9 rounded-full bg-cyan-300 px-3.5 text-[13px] font-bold text-[#04121d]"
            >
              登录 Muse.ai
            </button>
            <button
              type="button"
              aria-label="关闭登录提示"
              onClick={() => setMuseHint(false)}
              className="grid h-8 w-8 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white"
            >
              <IconX size={14} />
            </button>
          </div>
        )}

        {/* v0.10.2: direct-mode autopilot status pill (honest creative stage copy) + pause toggle */}
        {/* v0.10.3: honest failed count (`X/Y · N 失败`) + one-tap 「重试失败项」 */}
        {hasAutopilotRun && autopilotSummary.total > 0 && autopilotSummary.label && (
          <div
            role="status"
            aria-label={`全自动创作状态：${autopilotSummary.label}，已完成 ${autopilotSummary.done}/${autopilotSummary.total}${autopilotSummary.failed > 0 ? `，失败 ${autopilotSummary.failed}` : ""}`}
            className="glass absolute left-1/2 top-safe-offset-16 z-[65] flex w-max max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-medium text-cyan-100"
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${
                autopilotState.enabled && autopilotSummary.running > 0
                  ? "animate-pulse bg-cyan-300"
                  : autopilotSummary.failed > 0
                    ? "bg-rose-400"
                    : "bg-white/40"
              }`}
            />
            <span className="min-w-0 truncate">
              {autopilotSummary.label} · {formatAutopilotProgress(autopilotSummary)}
            </span>
            {autopilotSummary.failed > 0 && autopilotState.enabled && (
              <button
                type="button"
                aria-label="重试失败项"
                onClick={retryFailedAutopilotNodes}
                className="shrink-0 rounded-full bg-rose-400/90 px-2.5 py-1 text-[11px] font-semibold text-[#2a0710] transition hover:bg-rose-300 active:scale-[0.97]"
              >
                重试失败项
              </button>
            )}
            <button
              type="button"
              aria-label={autopilotState.enabled ? "停止全自动" : "继续全自动"}
              onClick={() => {
                if (!autopilotState.enabled) {
                  // v0.13.8: 继续全自动 resumes the autopilot scheduler.
                  setAutopilotState(setAutopilotEnabled(canvasId, true));
                  setAutopilotTick((t) => t + 1);
                  return;
                }
                // v0.13.8: 停止全自动 — pause the scheduler AND cancel every
                // queued/running generation of this canvas (finished media kept).
                setAutopilotState(setAutopilotEnabled(canvasId, false));
                setAutopilotTick((t) => t + 1);
                void (async () => {
                  try {
                    const st = await api.generationStatus({ canvasId });
                    const active = (st.jobs ?? []).filter(
                      (j) => j.status === "queued" || j.status === "running",
                    );
                    let cancelled = 0;
                    for (const j of active) {
                      try {
                        const r = await api.cancelGeneration({ jobId: j.id });
                        if (r.cancelled) cancelled += 1;
                      } catch {
                        /* job already settled */
                      }
                    }
                    if (cancelled > 0) {
                      showToast(`已停止全自动：取消 ${cancelled} 个未完成生成，已生成的结果保留`);
                    } else {
                      showToast("已停止全自动，已生成的结果保留");
                    }
                  } catch {
                    showToast("已停止全自动，已生成的结果保留");
                  }
                })();
              }}
              className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-white/20 active:scale-[0.97]"
            >
              {autopilotState.enabled ? "停止全自动" : "继续全自动"}
            </button>
          </div>
        )}

        {toast && (
          <div role="status"
            className="glass-strong absolute left-1/2 top-safe-offset-32 z-[70] flex w-max max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full px-4 py-2.5 text-center text-sm font-medium text-white">
            <IconCheck size={15} />
            {toast}
          </div>
        )}

        {deleteUndo && (
          <div
            role="status"
            aria-label="删除后可撤销"
            className="glass-strong absolute bottom-safe-offset-24 left-1/2 z-[72] flex -translate-x-1/2 items-center gap-3 rounded-full px-4 py-2 text-sm font-medium text-white shadow-xl"
          >
            <span>{deleteUndo.count > 1 ? `已删除 ${deleteUndo.count} 个节点` : "节点已删除"}</span>
            <button
              type="button"
              aria-label="撤销删除节点"
              onClick={undoDeleteNodes}
              className="min-h-8 rounded-full bg-white/15 px-3 py-1 text-xs font-bold text-white transition hover:bg-white/25 active:scale-95"
            >
              撤销
            </button>
          </div>
        )}

        {headLockBatch && (
          <div
            role="status"
            aria-label={`锁头图批量进度：已完成 ${headLockBatch.finished}/${headLockBatch.total} 张`}
            className="glass-strong absolute bottom-safe-offset-24 left-1/2 z-[70] flex w-max max-w-[94vw] -translate-x-1/2 flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-full px-4 py-2 text-sm font-medium text-white"
          >
            <span>
              锁头图批量 {headLockBatch.finished}/{headLockBatch.total}
              {headLockBatch.active > 0 ? ` · 生成中 ${headLockBatch.active}` : ""}
              {headLockBatch.queued > 0 ? ` · 排队 ${headLockBatch.queued}` : ""}
              {headLockBatch.failed > 0 ? ` · 失败 ${headLockBatch.failed}` : ""}
              {headLockBatch.paused ? " · 已暂停" : ""}
            </span>
            <span className="h-1.5 w-24 overflow-hidden rounded-full bg-white/15" aria-hidden="true">
              <span
                className="block h-full rounded-full bg-amber-300 transition-all"
                style={{ width: `${headLockBatch.total ? Math.round((headLockBatch.finished / headLockBatch.total) * 100) : 0}%` }}
              />
            </span>
            {headLockBatch.queued > 0 || headLockBatch.active > 0 ? (
              <>
                <button
                  type="button"
                  aria-label={headLockBatch.paused ? "继续锁头图批量生成" : "暂停锁头图批量生成（已开始的会生成完）"}
                  onClick={() => {
                    const batch = headLockBatchRef.current;
                    if (!batch) return;
                    batch.paused = !batch.paused;
                    syncHeadLockBatch();
                    if (!batch.paused) pumpHeadLockBatch();
                  }}
                  className="min-h-11 rounded-full bg-white/10 px-3.5 py-1.5 text-[13px] transition hover:bg-white/20 active:scale-[0.98]"
                >
                  {headLockBatch.paused ? "继续" : "暂停"}
                </button>
                {headLockBatch.queued > 0 && (
                  <button
                    type="button"
                    aria-label="取消锁头图批量剩余排队的张数"
                    onClick={() => {
                      const batch = headLockBatchRef.current;
                      if (!batch) return;
                      const dropped = batch.queue.length;
                      batch.queue = [];
                      batch.finished += dropped;
                      batch.failed += dropped;
                      if (!batch.active.size) {
                        headLockBatchRef.current = null;
                        setHeadLockBatch({ ...headLockBatch, finished: batch.finished, failed: batch.failed, queued: 0, active: 0, paused: false });
                      } else {
                        syncHeadLockBatch();
                      }
                      showToast(`已取消剩余 ${dropped} 张排队，已开始的会生成完`);
                    }}
                    className="min-h-11 rounded-full bg-rose-500/80 px-3.5 py-1.5 text-[13px] transition hover:bg-rose-500 active:scale-[0.98]"
                  >
                    取消剩余
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                aria-label="关闭锁头图批量进度"
                onClick={() => setHeadLockBatch(null)}
                className="min-h-11 rounded-full bg-white/10 px-3.5 py-1.5 text-[13px] transition hover:bg-white/20 active:scale-[0.98]"
              >
                关闭
              </button>
            )}
          </div>
        )}

        {/* Not display:none — some webviews refuse a programmatic
            click() on a display:none file input, which reads as
            「点了没反应」. Keep it rendered but invisible. */}
        <input ref={fileInputRef} type="file" accept="application/json,.json" aria-label="选择要导入的画布 JSON 文件"
          className="pointer-events-none absolute h-px w-px opacity-0"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importJson(file);
            e.target.value = "";
          }} />
        <input ref={mediaInputRef} type="file" accept="image/*,video/*,audio/*" multiple aria-label="选择要上传的媒体文件"
          className="pointer-events-none absolute h-px w-px opacity-0"
          onChange={(e) => {
            const files = e.target.files ? Array.from(e.target.files) : [];
            const targetId = uploadTargetRef.current;
            if (files.length && targetId) {
              const file = files[0];
              if (file) void attachFile(targetId, file);
            } else if (files.length) {
              // Picked from 「从素材开始」: close the start cards so
              // they don't keep covering the new nodes.
              setStartCardsOpen(false);
              const center = viewCenterWorld();
              dropFiles(files, center.x, center.y);
            }
            e.target.value = "";
          }} />
      </main>

      {reviewListOpen && (
        <ReviewListModal
          kind={reviewListOpen}
          nodes={nodes}
          groups={groups}
          onClose={() => setReviewListOpen(null)}
          onLocate={(node) => {
            setReviewListOpen(null);
            locateNode(node);
          }}
          onSetReview={setNodesReview}
        />
      )}

      {/* ---------- 视频额度使用可视化 panel ---------- */}
      {usageOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/55 backdrop-blur-[2px]"
          onClick={() => setUsageOpen(false)}
        >
          <div
            role="dialog"
            aria-label="视频额度使用情况"
            className="glass-strong sheet-up absolute inset-x-2 bottom-safe-offset-3 max-h-[88dvh] overflow-y-auto rounded-[28px] p-5 sm:inset-x-auto sm:bottom-auto sm:right-3 sm:top-safe-offset-3 sm:w-[430px]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2">
              <span className="text-cyan-300">
                <IconGauge size={19} />
              </span>
              <h2 className="flex-1 text-base font-semibold">视频额度使用</h2>
              <button
                type="button"
                aria-label="重新检测额度使用"
                onClick={() => void fetchUsage()}
                className="rounded-full border border-white/12 px-3 py-1.5 text-xs text-[#d8d8de] transition hover:bg-white/8"
              >
                {usageLoading ? "检测中…" : "重新检测"}
              </button>
              <button
                type="button"
                aria-label="关闭额度面板"
                onClick={() => setUsageOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-white"
              >
                <IconX size={15} />
              </button>
            </div>

            {!usage && (
              <p className="py-8 text-center text-sm text-[var(--dim)]">
                {usageError || "正在统计画布的真实生成记录…"}
              </p>
            )}
            {usage && (
              <>
                <div className="mt-4 flex items-center gap-3 rounded-3xl border border-white/8 bg-black/30 px-4 py-3.5">
                  <span
                    className={`h-4 w-4 shrink-0 rounded-full ${usage.status === "blocked" ? "status-blink" : ""}`}
                    style={{
                      background:
                        usage.status === "blocked"
                          ? "#fb7185"
                          : usage.status === "warn"
                            ? "#fbbf24"
                            : "#34d399",
                      boxShadow: `0 0 14px ${
                        usage.status === "blocked"
                          ? "rgba(251,113,133,0.8)"
                          : usage.status === "warn"
                            ? "rgba(251,191,36,0.8)"
                            : "rgba(52,211,153,0.8)"
                      }`,
                    }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="text-[15px] font-semibold">
                      {usage.status === "blocked"
                        ? "已撞墙：视频额度用完了"
                        : usage.status === "warn"
                          ? "接近撞墙：用量偏高"
                          : "正常：没撞到额度墙"}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--dim)]">
                      {usage.status === "blocked"
                        ? `最近一次视频生成因额度失败${
                            usage.video.lastQuotaFailAt
                              ? `（${new Date(usage.video.lastQuotaFailAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}）`
                              : ""
                          }，之后还没有成功生成。`
                        : usage.status === "warn"
                          ? usage.video.quotaFailed24h > 0
                            ? "近 24 小时撞过额度墙，之后又有成功生成，先省着点用。"
                            : "近 24 小时生成量明显高于近 7 天日均，额度消耗很快。"
                          : "近 7 天没有因额度失败的视频生成。"}
                    </p>
                  </div>
                </div>

                <div className="mt-3 rounded-3xl border border-white/8 bg-black/30 px-4 py-3.5" aria-label="额度管家">
                  <p className="text-sm font-semibold">额度管家（本空间账号）</p>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--dim)]">
                    近 7 天已生成视频约 {usage.video.usedSeconds7d} 秒
                    {usage.video.earliestRolloutAt
                      ? ` · 最早一笔预计 ${new Date(usage.video.earliestRolloutAt).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })} 滚出 7 天窗口（重置预估）`
                      : ""}
                    。{usage.status === "blocked" ? "当前账号视频额度已用完，派单已暂停，恢复后点继续。" : "派单前先看这里：额度不够就先停新单，不硬派。"}
                  </p>
                  <label className="mt-2 flex items-center gap-2 text-xs text-[var(--dim)]">
                    周预算秒数（作者预估，自己填）
                    <input aria-label="周视频预算秒数" type="number" min={0} max={100000}
                      value={quotaBudget || ""}
                      onChange={(e) => {
                        const v = Math.max(0, Number(e.target.value) || 0);
                        setQuotaBudget(v);
                        try { localStorage.setItem("muse-canvas-quota-budget-seconds", String(v)); } catch { /* ignore */ }
                      }}
                      placeholder="如 600"
                      className="w-24 rounded-xl border border-white/12 bg-black/40 px-2.5 py-1.5 text-sm text-white outline-none" />
                  </label>
                  {quotaBudget > 0 && (
                    <p className="mt-1.5 text-xs font-semibold" style={{ color: quotaBudget - usage.video.usedSeconds7d > 0 ? "#34d399" : "#fb7185" }}>
                      预估还剩 {Math.max(0, quotaBudget - usage.video.usedSeconds7d)} 秒
                      {quotaBudget - usage.video.usedSeconds7d <= 0 ? "（已用完，暂停派单）" : ""}
                    </p>
                  )}
                </div>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {[
                    {
                      label: "近 7 天视频成功",
                      value: `${usage.video.success7d} 条`,
                      sub: `近 24 小时 ${usage.video.success24h} 条`,
                      color: "#34d399",
                    },
                    {
                      label: "近 7 天视频失败",
                      value: `${usage.video.failed7d} 条`,
                      sub: `其中额度失败 ${usage.video.quotaFailed7d} 次`,
                      color: usage.video.quotaFailed7d > 0 ? "#fb7185" : "#9aa7bd",
                    },
                    {
                      label: "近 24 小时失败",
                      value: `${usage.video.failed24h} 条`,
                      sub: `额度失败 ${usage.video.quotaFailed24h} 次`,
                      color: usage.video.quotaFailed24h > 0 ? "#fbbf24" : "#9aa7bd",
                    },
                    {
                      label: "排队 / 生成中视频",
                      value: `${usage.video.active} 条`,
                      sub: `排队 ${usage.video.queued} · 生成中 ${usage.video.running}`,
                      color: "#22d3ee",
                    },
                  ].map((item) => (
                    <div key={item.label} className="rounded-3xl border border-white/8 bg-black/30 px-4 py-3">
                      <p className="text-[11px] text-[var(--dim)]">{item.label}</p>
                      <p className="mt-1 text-xl font-bold" style={{ color: item.color }}>
                        {item.value}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--dim)]">{item.sub}</p>
                    </div>
                  ))}
                </div>

                {/* 近 7 天每日视频成功柱状图 */}
                <div className="mt-3 rounded-3xl border border-white/8 bg-black/30 px-4 py-3.5">
                  <p className="text-xs font-medium text-[#d8d8de]">
                    近 7 天每日视频生成成功
                    <span className="ml-2 font-normal text-[var(--dim)]">红点 = 当天撞额度墙</span>
                  </p>
                  <div className="mt-3 flex h-28 items-end gap-2" role="img"
                    aria-label={`近7天每日视频成功条数：${usage.video.daily.map((d) => `${d.date} ${d.success}条`).join("，")}`}>
                    {usage.video.daily.map((day, i) => {
                      const max = Math.max(1, ...usage.video.daily.map((d) => d.success));
                      const pct = Math.max(day.success > 0 ? 10 : 3, (day.success / max) * 100);
                      const weekday = "日一二三四五六"[new Date(`${day.date}T12:00:00`).getDay()] ?? "";
                      return (
                        <div key={day.date} className="flex min-w-0 flex-1 flex-col items-center gap-1">
                          <span className="text-[11px] font-semibold text-cyan-100">{day.success}</span>
                          <div className="flex h-16 w-full items-end">
                            <div
                              className="w-full rounded-t-lg transition-all"
                              style={{
                                height: `${pct}%`,
                                background:
                                  day.quotaFailed > 0
                                    ? "linear-gradient(180deg,#fda4af,#fb7185)"
                                    : "linear-gradient(180deg,#67e8f9,#0891b2)",
                                opacity: day.success > 0 ? 1 : 0.25,
                              }}
                            />
                          </div>
                          <span className="flex items-center gap-0.5 text-[10px] text-[var(--dim)]">
                            {day.quotaFailed > 0 && (
                              <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-label={`当天额度失败 ${day.quotaFailed} 次`} />
                            )}
                            {i === usage.video.daily.length - 1 ? "今天" : `周${weekday}`}
                          </span>
                          <span className="-mt-1 text-[10px] text-[var(--dim)]">{day.date.slice(5)}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
                  图片近 7 天成功 {usage.image.success7d} 张（24 小时 {usage.image.success24h} 张）
                  · 音频成功 {usage.audio.success7d} 条（24 小时 {usage.audio.success24h} 条）
                  · 合成拼片 {usage.compose7d} 条（拼片不耗视频生成额度，不计入视频数）
                </p>

                {usage.status !== "ok" && usage.video.earliestRolloutAt && (
                  <p className="mt-2 rounded-2xl border border-amber-300/25 bg-amber-300/8 px-3.5 py-2.5 text-xs leading-relaxed text-amber-100">
                    按近 7 天滚动估算：最早一条成功视频将在{" "}
                    {new Date(usage.video.earliestRolloutAt).toLocaleString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    滚出 7 天窗口，额度可能随之恢复一部分。这是估算，不保证到点就能生成。
                  </p>
                )}

                {usage.pausedFullauto && (
                  <div className="mt-2 rounded-2xl border border-rose-300/25 bg-rose-300/8 px-3.5 py-2.5">
                    <p className="text-xs leading-relaxed text-rose-100">
                      有一个全自动任务因额度暂停了：
                      {usage.pausedFullauto.progress || "等待额度恢复"}。
                    </p>
                    {usage.pausedFullauto.canvasId === canvasId ? (
                      <button
                        type="button"
                        aria-label="打开 Agent 继续全自动"
                        onClick={() => {
                          setUsageOpen(false);
                          openAgent({
                            sessionId: usage.pausedFullauto?.sessionId,
                            focus: true,
                          });
                        }}
                        className="mt-2 rounded-full bg-rose-400 px-4 py-2 text-xs font-semibold text-[#2b0a12] transition hover:brightness-110"
                      >
                        打开 Agent · 继续全自动
                      </button>
                    ) : (
                      <p className="mt-1 text-[11px] text-[var(--dim)]">
                        它在另一张画布里，返回主页进那张画布，点 Agent 里的「继续全自动」续跑。
                      </p>
                    )}
                  </div>
                )}

                <div className="mt-3 space-y-1.5 text-[11px] leading-relaxed text-[var(--dim)]">
                  <p>
                    状态灯规则：红 = 最近一次视频因额度失败且之后无成功；黄 = 近 24
                    小时撞过额度墙，或 24 小时成功量达到近 7 天日均 2 倍且不少于 5 条；绿 = 其余情况。
                  </p>
                  <p>
                    Muse 不公开视频额度确切余额，以上为画布内实际生成记录统计（全部画布汇总，合成拼片不计）；账号免费周额度重置时间以
                    Muse 订阅页为准。打开画布、每次生成结束/失败后会自动重新检测。
                  </p>
                  <p>
                    上次检测：
                    {new Date(usage.checkedAt).toLocaleString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                      second: "2-digit",
                    })}
                    {usageError ? ` · ${usageError}` : ""}
                  </p>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* ---------- 找上游/找下游 picker ---------- */}
      {neighborMenu && (() => {
        const source = nodeById.get(neighborMenu.nodeId);
        const list = neighborsOf(neighborMenu.nodeId, neighborMenu.dir);
        const label = neighborMenu.dir === "up" ? "上游" : "下游";
        return (
          <div className="fixed inset-0 z-50 bg-black/45" onClick={() => setNeighborMenu(null)}>
            <div
              role="dialog"
              aria-label={`选择要定位的${label}节点`}
              className="glass-strong sheet-up absolute inset-x-3 bottom-safe-offset-3 mx-auto max-h-[70dvh] max-w-md overflow-y-auto rounded-[28px] p-3"
              onClick={(e) => e.stopPropagation()}
            >
              <p className="px-2 pb-2 pt-1 text-sm font-semibold">
                「{source?.title ?? ""}」的{label}有 {list.length} 个，点一个定位过去
              </p>
              {list.map((node) => (
                <button
                  key={node.id}
                  type="button"
                  aria-label={`定位${label}节点：${node.title}`}
                  onClick={() => {
                    setNeighborMenu(null);
                    locateNode(node);
                  }}
                  className="flex min-h-12 w-full items-center gap-2.5 rounded-2xl px-3 text-left text-sm hover:bg-white/6"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: TYPE_META[node.type].color }} />
                  <span className="min-w-0 flex-1 truncate">{node.title}</span>
                  <span className="shrink-0 text-xs text-[var(--dim)]">
                    {TYPE_META[node.type].label} · {STATUS_META[node.status].label}
                  </span>
                </button>
              ))}
              <button
                type="button"
                aria-label="取消选择上下游节点"
                onClick={() => setNeighborMenu(null)}
                className="mt-1 w-full rounded-full border border-white/10 py-2.5 text-sm hover:bg-white/5"
              >
                取消
              </button>
            </div>
          </div>
        );
      })()}

      {/* ---------- 撤销整理 chip ---------- */}
      {layoutUndo && (
        <div
          className="glass-strong absolute bottom-safe-offset-20 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-full py-1.5 pl-4 pr-1.5 shadow-lg"
          role="status"
        >
          <span className="whitespace-nowrap text-sm">已整理 · 已编组锁定</span>
          <button
            type="button"
            aria-label="撤销整理，恢复节点原位和编组锁定状态"
            onClick={undoLayout}
            className="flex min-h-10 items-center gap-1 whitespace-nowrap rounded-full bg-cyan-300 px-3.5 text-sm font-semibold text-[#04121d] transition hover:brightness-110"
          >
            <IconUndo size={14} /> 撤销整理
          </button>
          <button
            type="button"
            aria-label="关闭整理提示"
            onClick={() => setLayoutUndo(null)}
            className="grid h-9 w-9 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-white"
          >
            <IconX size={14} />
          </button>
        </div>
      )}

      {swapConnect && (
        <div
          role="status"
          className="glass-strong absolute left-1/2 top-16 z-40 flex max-w-[92vw] -translate-x-1/2 items-center gap-2 rounded-full py-1.5 pl-4 pr-1.5 shadow-xl"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className="truncate text-[13px] font-medium text-cyan-100">
            {swapConnect.kind === "person-swap" ? "换人物连线中" : "换品连线中"}：
            点选目标节点完成连线
          </span>
          <button
            type="button"
            aria-label="取消换人换品连线"
            onClick={() => setSwapConnect(null)}
            className="shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-[#d8d8de] hover:bg-white/15"
          >
            取消
          </button>
        </div>
      )}

      {/* ---------- 节点详情 (explicit 详情 / menu only — single sheet) ---------- */}
      {detailNode && !composerExpanded && (
        <aside
          role="dialog"
          aria-label={`节点详情：${detailNode.title}`}
          className="glass-strong sheet-up absolute z-40 flex flex-col overflow-hidden rounded-[28px] shadow-2xl max-sm:inset-x-3 max-sm:bottom-safe-offset-3 max-sm:max-h-[74dvh] sm:bottom-20 sm:right-3 sm:top-20 sm:w-[380px]"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <div className="flex shrink-0 items-center gap-2 px-4 pb-2 pt-3.5">
            <span style={{ color: TYPE_META[detailNode.type].color }}>
              {(() => {
                const DetailIcon = TYPE_META[detailNode.type].icon;
                return <DetailIcon size={17} />;
              })()}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-semibold" title={detailNode.title}>
                {detailNode.title}
              </p>
              <p className="text-[11px] text-[var(--dim)]">
                {TYPE_META[detailNode.type].label}节点 · {STATUS_META[detailNode.status].label}
                {detailGroup ? ` · ${detailGroup.title}` : " · 未编组"}
              </p>
            </div>
            <button
              type="button"
              aria-label={`删除此节点：${detailNode.title}`}
              title="删除此节点"
              onClick={() => deleteNodes([detailNode.id])}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-rose-300 transition hover:bg-rose-500/20 hover:text-rose-200"
            >
              <IconTrash size={16} />
            </button>
            <button
              type="button"
              aria-label="关闭节点详情"
              onClick={() => setDetailNodeId(null)}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[var(--dim)] transition hover:bg-white/10 hover:text-white"
            >
              <IconX size={16} />
            </button>
          </div>

          <div className="agent-scroll min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 pb-4">
            {/* preview */}
            {detailNode.type === "image" && detailNode.mediaUrl && (
              <button
                type="button"
                aria-label={`打开大图：${detailNode.title}`}
                onClick={() => openImageModal(detailNode)}
                className="block w-full overflow-hidden rounded-2xl border border-white/10"
              >
                <MediaImg
                  src={detailNode.thumbUrl || detailNode.mediaUrl}
                  alt={detailNode.title}
                  className="max-h-64 w-full object-contain bg-black/40"
                />
              </button>
            )}
            {(detailNode.type === "video" || detailNode.type === "compose") &&
              detailNode.mediaUrl && (
                <MediaVideo
                  key={detailNode.mediaUrl}
                  src={detailNode.mediaUrl}
                  poster={detailNode.posterUrl || undefined}
                  controls
                  playsInline
                  preload="metadata"
                  aria-label={`视频预览：${detailNode.title}`}
                  className="max-h-64 w-full rounded-2xl border border-white/10 bg-black object-contain"
                />
              )}
            {detailNode.type === "audio" && detailNode.mediaUrl && (
              <MediaAudio
                src={detailNode.mediaUrl}
                controls
                preload="none"
                aria-label={`音频预览：${detailNode.title}`}
                className="w-full"
              />
            )}
            {!detailNode.mediaUrl &&
              (detailNode.type === "image" ||
                detailNode.type === "video" ||
                detailNode.type === "compose" ||
                detailNode.type === "audio") && (
                <p className="rounded-2xl border border-dashed border-white/12 px-3.5 py-3 text-[13px] leading-relaxed text-[var(--dim)]">
                  {detailNode.status === "generating"
                    ? "正在生成中，好了会自动回到这个节点。"
                    : detailNode.status === "failed"
                      ? "上次生成没成功，看下面原因，点「重新生成」再试。"
                      : "还没有媒体：在底部生成器写提示词点「立即生成」，或把文件拖进画布。"}
                </p>
              )}

            {detailNode.generationError && (
              <p className="rounded-2xl bg-rose-500/12 px-3.5 py-2.5 text-[13px] leading-relaxed text-rose-200">
                {detailNode.generationError}
              </p>
            )}

            {/* prompt / content */}
            <section aria-label="节点内容">
              <h3 className="pb-1.5 text-xs font-semibold text-[var(--dim)]">
                {detailNode.type === "script" ? "故事梗概 / 提示词" : "提示词 / 内容"}
              </h3>
              {detailNode.content.trim() ? (
                <p className="max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-2xl bg-white/[0.04] px-3.5 py-2.5 text-[13px] leading-relaxed text-[#e6e6eb]">
                  {detailNode.content}
                </p>
              ) : (
                <p className="rounded-2xl bg-white/[0.04] px-3.5 py-2.5 text-[13px] text-[var(--dim)]">
                  还没写内容。选中节点后在底部生成器里写提示词。
                </p>
              )}
            </section>

            {detailNode.type === "script" && detailNode.shots.length > 0 && (
              <section aria-label="分镜表">
                <h3 className="pb-1.5 text-xs font-semibold text-[var(--dim)]">
                  分镜表 · {detailNode.shots.length} 镜
                </h3>
                <div className="space-y-1.5">
                  {detailNode.shots.map((shot) => (
                    <p
                      key={shot.id}
                      className="rounded-xl bg-white/[0.04] px-3 py-2 text-[12px] leading-relaxed text-[#d8d8de]"
                    >
                      <span className="font-semibold text-emerald-300">
                        镜{shot.no}
                      </span>{" "}
                      {shot.duration} {shot.shot}
                      {shot.visual ? ` · ${shot.visual}` : ""}
                      {shot.dialogue ? ` · 台词：${shot.dialogue}` : ""}
                    </p>
                  ))}
                </div>
              </section>
            )}

            {/* params */}
            <section aria-label="节点参数">
              <h3 className="pb-1.5 text-xs font-semibold text-[var(--dim)]">参数</h3>
              <dl className="grid grid-cols-3 gap-1.5 text-center">
                {[
                  ["画幅", detailNode.aspect],
                  ["分辨率", detailNode.resolution],
                  ["时长", `${detailNode.duration}s`],
                  ["数量", String(detailNode.count)],
                  [
                    "模型",
                    modelLabelFor(detailNode.genModel || TYPE_META[detailNode.type].model),
                  ],
                  [
                    "状态",
                    detailNode.review !== "none"
                      ? `${REVIEW_META[detailNode.review].label}${detailNode.version ? ` ${detailNode.version}` : ""}`
                      : STATUS_META[detailNode.status].label,
                  ],
                ].map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-white/[0.04] px-1.5 py-2">
                    <dt className="text-[10px] text-[var(--dim)]">{label}</dt>
                    <dd className="truncate text-[12px] font-medium" title={value}>
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
              {(detailNode.studioRole || detailNode.episode > 0 || detailNode.asset) && (
                <p className="pt-1.5 text-[12px] text-[var(--dim)]">
                  {[
                    detailNode.studioRole
                      ? STUDIO_ROLE_LABEL[detailNode.studioRole]
                      : "",
                    detailNode.episode > 0 ? `第${detailNode.episode}集` : "",
                    detailNode.asset ? "资产" : "",
                    detailNode.referenceVideo ? "参考视频" : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              )}
            </section>

            {/* group + lock */}
            <section aria-label="所属编组">
              <h3 className="pb-1.5 text-xs font-semibold text-[var(--dim)]">所属编组</h3>
              {detailGroup ? (
                <div className="flex items-center gap-2 rounded-2xl bg-white/[0.04] px-3.5 py-2.5">
                  <span className={detailGroup.locked ? "text-amber-300" : "text-cyan-300"}>
                    <IconGroup size={15} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">
                      {detailGroup.title}
                    </span>
                    <span className="block text-[11px] text-[var(--dim)]">
                      {detailGroup.locked
                        ? "已锁定防误触：拖不动、删不掉"
                        : "未锁定：可拖动整组"}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={
                      detailGroup.locked
                        ? `解锁组：${detailGroup.title}`
                        : `锁定组防误触：${detailGroup.title}`
                    }
                    aria-pressed={detailGroup.locked}
                    onClick={() => setGroupLocked(detailGroup.id, !detailGroup.locked)}
                    className={`flex shrink-0 items-center gap-1 rounded-full px-3 py-1.5 text-xs font-semibold transition active:scale-[0.98] ${
                      detailGroup.locked
                        ? "bg-amber-300 text-[#3a2703] hover:brightness-110"
                        : "bg-white/10 text-[#d8d8de] hover:bg-white/15"
                    }`}
                  >
                    {detailGroup.locked ? <IconUnlock size={13} /> : <IconLock size={13} />}
                    {detailGroup.locked ? "解锁组" : "锁定组"}
                  </button>
                </div>
              ) : (
                <p className="rounded-2xl bg-white/[0.04] px-3.5 py-2.5 text-[13px] text-[var(--dim)]">
                  未编组。点「一键整理」会自动编组并锁定防误触。
                </p>
              )}
            </section>

            {/* 参考语义开关 */}
            {(detailNode.type === "image" ||
              detailNode.type === "video" ||
              detailNode.type === "compose") && (
              <section aria-label="参考语义">
                <h3 className="pb-1.5 text-xs font-semibold text-[var(--dim)]">
                  参考语义（只参考…）
                </h3>
                <div className="rounded-2xl bg-white/[0.04] px-3.5 py-3">
                  <RefSemanticsEditor
                    nodeTitle={detailNode.title}
                    value={detailNode.refSemantics}
                    onChange={(next) => {
                      markDirty();
                      patchNode(detailNode.id, { refSemantics: next });
                    }}
                    showToast={showToast}
                  />
                  <div className="flex flex-wrap gap-1.5 pt-2.5">
                    <button
                      type="button"
                      aria-label={`换人物手动连线：${detailNode.title}`}
                      onClick={() => startSwapConnect(detailNode, "person-swap")}
                      className="flex min-h-9 items-center gap-1 rounded-full bg-amber-400/15 px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-400/25 active:scale-[0.98]"
                    >
                      <IconCharacter size={13} /> 换人物手动连线
                    </button>
                    <button
                      type="button"
                      aria-label={`换品手动连线：${detailNode.title}`}
                      onClick={() => startSwapConnect(detailNode, "product-swap")}
                      className="flex min-h-9 items-center gap-1 rounded-full bg-emerald-400/15 px-3 text-xs font-medium text-emerald-200 transition hover:bg-emerald-400/25 active:scale-[0.98]"
                    >
                      <IconCart size={13} /> 换品手动连线
                    </button>
                  </div>
                </div>
              </section>
            )}

            {/* 待回传重试 */}
            {genJobs.some(
              (j) => j.nodeId === detailNode.id && j.status === "awaiting-backfill",
            ) && (
              <section aria-label="待回传">
                <div className="rounded-2xl bg-amber-400/12 px-3.5 py-3">
                  <p className="text-[13px] leading-relaxed text-amber-100">
                    结果已生成并暂存，待回传到这个节点。重试回传不用重新生成、不耗额度。
                  </p>
                  <button
                    type="button"
                    aria-label={`重试回传：${detailNode.title}`}
                    onClick={() => void retryBackfill(detailNode)}
                    className="mt-2 flex min-h-10 items-center gap-1.5 rounded-full bg-amber-300 px-4 text-[13px] font-semibold text-[#3a2703] transition hover:brightness-110 active:scale-[0.98]"
                  >
                    <IconDownload size={14} /> 重试回传
                  </button>
                </div>
              </section>
            )}

            {/* A/B 版本历史 */}
            {detailNode.versions.length > 0 && (
              <section aria-label="A/B 版本历史">
                <h3 className="pb-1.5 text-xs font-semibold text-[var(--dim)]">
                  A/B 版本历史（旧版保留 {detailNode.versions.length} 个）
                </h3>
                <div className="space-y-1.5">
                  {detailNode.versions.map((v) => (
                    <div
                      key={v.id}
                      className="flex items-center gap-2.5 rounded-2xl bg-white/[0.04] px-2.5 py-2"
                    >
                      {v.thumbUrl || v.posterUrl || (detailNode.type === "image" && v.mediaUrl) ? (
                        <MediaImg
                          src={v.thumbUrl || v.posterUrl || v.mediaUrl}
                          alt=""
                          loading="lazy"
                          className="h-11 w-11 shrink-0 rounded-xl object-cover"
                        />
                      ) : (
                        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/[0.06] text-[var(--dim)]">
                          <IconLayers size={17} />
                        </span>
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] font-medium">
                          {v.label || "旧版"}
                          {v.version ? ` · ${v.version}` : ""}
                        </span>
                        <span className="block truncate text-[11px] text-[var(--dim)]">
                          {v.createdAt
                            ? new Date(v.createdAt).toLocaleString("zh-CN", {
                                month: "numeric",
                                day: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })
                            : ""}
                          {v.content && detailNode.type === "text"
                            ? ` · ${v.content.slice(0, 40)}`
                            : ""}
                        </span>
                      </span>
                      <button
                        type="button"
                        aria-label={`A/B 对比当前版与旧版 ${v.label || ""}：${detailNode.title}`}
                        onClick={() =>
                          setCompareVersion({ nodeId: detailNode.id, versionId: v.id })
                        }
                        className="shrink-0 rounded-full bg-cyan-400/15 px-2.5 py-1.5 text-[11px] font-medium text-cyan-200 transition hover:bg-cyan-400/25 active:scale-[0.98]"
                      >
                        A/B 对比
                      </button>
                      <button
                        type="button"
                        aria-label={`恢复旧版 ${v.label || ""}：${detailNode.title}`}
                        onClick={() => restoreVersion(detailNode, v.id)}
                        className="shrink-0 rounded-full bg-white/[0.08] px-2.5 py-1.5 text-[11px] font-medium text-[#d8d8de] transition hover:bg-white/15 active:scale-[0.98]"
                      >
                        恢复
                      </button>
                      {v.mediaUrl && (
                        <MediaLink
                          aria-label={`下载旧版 ${v.label || ""}：${detailNode.title}`}
                          href={v.mediaUrl}
                          download
                          target="_blank"
                          rel="noreferrer"
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.08] text-[#d8d8de] transition hover:bg-white/15"
                        >
                          <IconDownload size={13} />
                        </MediaLink>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* neighbours */}
            {(["up", "down"] as const).map((dir) => {
              const list = neighborsOf(detailNode.id, dir);
              if (!list.length) return null;
              return (
                <section key={dir} aria-label={dir === "up" ? "上游节点" : "下游节点"}>
                  <h3 className="pb-1.5 text-xs font-semibold text-[var(--dim)]">
                    {dir === "up" ? `上游 ${list.length} 个` : `下游 ${list.length} 个`}
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {list.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        aria-label={`定位${dir === "up" ? "上游" : "下游"}节点：${n.title}`}
                        onClick={() => {
                          locateNode(n);
                          setDetailNodeId(n.id);
                        }}
                        className="max-w-full truncate rounded-full bg-white/[0.06] px-3 py-1.5 text-xs text-[#d8d8de] transition hover:bg-white/12"
                      >
                        {dir === "up" ? "← " : "→ "}
                        {n.title}
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}

            {/* actions */}
            <section aria-label="节点操作" className="flex flex-wrap gap-1.5 pb-1">
              <button
                type="button"
                aria-label={`定位节点：${detailNode.title}`}
                onClick={() => locateNode(detailNode)}
                className="flex min-h-10 items-center gap-1.5 rounded-full bg-cyan-400/15 px-3.5 text-[13px] font-medium text-cyan-200 transition hover:bg-cyan-400/25 active:scale-[0.98]"
              >
                <IconTarget size={14} /> 定位节点
              </button>
              {detailNode.type !== "sequence" && (
                <button
                  type="button"
                  aria-label={
                    detailNode.locked
                      ? `「${detailNode.title}」已锁定资产，解锁后才能生成`
                      : `生成节点：${detailNode.title}`
                  }
                  disabled={detailNode.locked || detailNode.status === "generating"}
                  onClick={() => void handleGenerate(detailNode, undefined, undefined, { closeSheet: true })}
                  className="flex min-h-10 items-center gap-1.5 rounded-full bg-white px-3.5 text-[13px] font-semibold text-black transition hover:brightness-90 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <IconSparkles size={14} />
                  {detailNode.status === "generating"
                    ? "生成中…"
                    : detailNode.status === "failed"
                      ? "重新生成"
                      : detailNode.mediaUrl || detailNode.content
                        ? "只重做这个"
                        : "立即生成"}
                </button>
              )}
              {(detailNode.type === "video" || detailNode.type === "compose") &&
                detailNode.mediaUrl && (
                  <button
                    type="button"
                    aria-label={`放大播放：${detailNode.title}`}
                    onClick={() => openVideoModal(detailNode)}
                    className="flex min-h-10 items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 text-[13px] font-medium text-[#d8d8de] transition hover:bg-white/15 active:scale-[0.98]"
                  >
                    <IconPlay size={14} /> 放大播放
                  </button>
                )}
              {detailNode.mediaUrl && (
                <MediaLink
                  aria-label={`下载媒体：${detailNode.title}`}
                  href={detailNode.mediaUrl}
                  download
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-10 items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 text-[13px] font-medium text-[#d8d8de] transition hover:bg-white/15 active:scale-[0.98]"
                >
                  <IconDownload size={14} /> 下载
                </MediaLink>
              )}
              <button
                type="button"
                aria-label={`把节点加入对话：${detailNode.title}`}
                onClick={() => joinChat([detailNode.id])}
                className="flex min-h-10 items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 text-[13px] font-medium text-[#d8d8de] transition hover:bg-white/15 active:scale-[0.98]"
              >
                <IconChat size={14} /> 加入对话
              </button>
              <button
                type="button"
                aria-label={`复制节点：${detailNode.title}`}
                onClick={() => duplicateNodes([detailNode.id])}
                className="flex min-h-10 items-center gap-1.5 rounded-full bg-white/[0.08] px-3.5 text-[13px] font-medium text-[#d8d8de] transition hover:bg-white/15 active:scale-[0.98]"
              >
                <IconCopy size={14} /> 复制
              </button>
              <button
                type="button"
                aria-label={
                  detailNode.locked
                    ? `解锁资产：${detailNode.title}`
                    : `锁定资产：${detailNode.title}`
                }
                aria-pressed={detailNode.locked}
                onClick={() => setNodesLocked([detailNode.id], !detailNode.locked)}
                className={`flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition active:scale-[0.98] ${
                  detailNode.locked
                    ? "bg-amber-300 text-[#3a2703] hover:brightness-110"
                    : "bg-amber-400/15 text-amber-200 hover:bg-amber-400/25"
                }`}
              >
                {detailNode.locked ? <IconUnlock size={14} /> : <IconLock size={14} />}
                {detailNode.locked ? "解锁资产" : "锁定资产"}
              </button>
              <button
                type="button"
                aria-label={`删除节点：${detailNode.title}`}
                onClick={() => deleteNodes([detailNode.id])}
                className="flex min-h-10 items-center gap-1.5 rounded-full bg-rose-500/15 px-3.5 text-[13px] font-medium text-rose-200 transition hover:bg-rose-500/25 active:scale-[0.98]"
              >
                <IconTrash size={14} /> 删除
              </button>
            </section>
          </div>
        </aside>
      )}

      {/* ---------- Agent creation panel ---------- */}
      <AgentPanel
        canvasId={canvasId}
        open={agentOpen}
        permission={permission}
        signal={agentSignal}
        nodes={nodes}
        onClose={closeAgentPanel}
        onCreateMediaNode={createMediaNodeFromAttachment}
        onApplyDirectCanvasOps={applyDirectCanvasOps}
        onRunActiveChange={handleAgentRunActiveChange}
        onLocateNode={(nodeId) => {
          const node = stateRef.current.nodes.find((n) => n.id === nodeId);
          if (!node) {
            showToast("这个节点已经不在画布上了");
            return;
          }
          if (stateRef.current.size.w <= 768) closeAgentPanel();
          locateNode(node);
        }}
        onOpenStudio={openStudio}
        onOpenMusicMv={openMusicMv}
        showToast={showToast}
      />

      {/* ---------- v0.14.3 视频复刻 modal ---------- */}
      <VideoReplicaModal
        open={replicaOpen}
        onClose={() => setReplicaOpen(false)}
        initialVideoUrl={replicaVideoUrl || undefined}
        initialVideoTitle={replicaVideoTitle || undefined}
        context="canvas"
        onBuild={buildReplicaOnCanvas}
      />

      {/* ---------- v0.14.11 参考库 modal (POSE & CHARACTER Atlas) ---------- */}
      <PoseAtlasModal
        open={poseAtlasOpen}
        onClose={() => setPoseAtlasOpen(false)}
        selectedNode={
          selectedNode
            ? {
                id: selectedNode.id,
                title: selectedNode.title,
                type: selectedNode.type,
                locked: selectedNode.locked,
              }
            : null
        }
        onAddToCanvas={addPoseAtlasToCanvas}
        onFillSelected={fillSelectedNodeFromPoseAtlas}
        onComposeGenerate={composeAtlasGenerate}
        showToast={showToast}
      />

      {/* ---------- 短剧工作室 settings panel ---------- */}
      <StudioPanel
        canvasId={canvasId}
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        onStarted={(sessionId) => openAgent({ sessionId })}
        showToast={showToast}
      />

      {/* ---------- 音乐MV settings panel ---------- */}
      <MusicMvPanel
        canvasId={canvasId}
        open={musicMvOpen}
        onClose={() => setMusicMvOpen(false)}
        onStarted={(sessionId) => openAgent({ sessionId })}
        showToast={showToast}
      />

      <EcommerceMasterPanel
        open={ecommerceMasterOpen}
        onClose={() => setEcommerceMasterOpen(false)}
        onRun={runEcommerceMaster}
        showToast={showToast}
      />
      <DramaMasterPanel
        canvasId={canvasId}
        open={dramaMasterOpen}
        onClose={() => setDramaMasterOpen(false)}
        onStarted={(sessionId) => {
          setDramaMasterOpen(false);
          openAgent({ sessionId });
        }}
        showToast={showToast}
      />

      <InspirationLibrary
        open={inspirationOpen}
        onClose={() => setInspirationOpen(false)}
        onApply={applyInspiration}
        onApplyWithAgent={applyInspirationWithAgent}
      />

      {/* 权限确认弹窗（生成前确认 / 删除确认） */}
      {confirmGate && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => { setConfirmGate(null); confirmActionRef.current = null; gateRejectRef.current?.(new Error("已取消生成：节点已建好留在画布上，想生成时点节点「立即生成」就行。")); gateRejectRef.current = null; }}>
          <div className="glass-strong sheet-up w-full max-w-sm space-y-3 rounded-[28px] p-5"
            role="dialog" aria-label={confirmGate.title}
            onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-semibold">{confirmGate.title}</h2>
            <p className="text-sm leading-relaxed text-[var(--dim)]">{confirmGate.desc}</p>
            <p className="text-xs text-[var(--dim)]">
              当前权限：{PERMISSION_META[permission].label}（顶部「权限」可切换）
            </p>
            <div className="flex gap-2 pt-1">
              <button type="button" aria-label="取消"
                onClick={() => { setConfirmGate(null); confirmActionRef.current = null; gateRejectRef.current?.(new Error("已取消生成：节点已建好留在画布上，想生成时点节点「立即生成」就行。")); gateRejectRef.current = null; }}
                className="min-h-11 flex-1 rounded-full border border-white/10 px-4 py-2.5 text-sm hover:bg-white/5">
                取消
              </button>
              <button type="button" aria-label={confirmGate.confirmLabel}
                onClick={() => {
                  const action = confirmActionRef.current;
                  confirmActionRef.current = null;
                  setConfirmGate(null);
                  action?.();
                }}
                className="min-h-11 flex-1 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-black hover:brightness-90">
                {confirmGate.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {apiKeysOpen && (<Suspense fallback={null}><ApiKeysPanel onClose={() => setApiKeysOpen(false)} /></Suspense>)}
      {powerToolsKind && (
        <PowerToolsPanel
          kind={powerToolsKind}
          onKindChange={setPowerToolsKind}
          onClose={() => setPowerToolsKind(null)}
          canvasTitle={title}
          nodeCount={nodes.length}
          mediaCount={nodes.filter((n) => n.mediaUrl && !n.mediaUrl.startsWith("blob:")).length}
          onCommerce={runCommerce}
          onBenchmark={runBenchmark}
          onHotDance={runHotDance}
          onStyleReplica={runStyleReplica}
          onVoiceClone={runVoiceClone}
          onTranscribe={runTranscribe}
          onExportPackage={exportDataPackage}
          onExportJson={exportJson}
        />
      )}

      <ArtTextPanel
        open={artTextOpen}
        onClose={() => setArtTextOpen(false)}
        onGenerate={runArtText}
        onGenerateBatch={runArtTextBatch}
      />

      <PlanTablePanel
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        onBuild={buildPlanTable}
      />

      {(compareIds || comparePickerOpen || compareVersion) && (
        <ComparePanel
          nodes={
            compareVersion
              ? (() => {
                  const node = nodes.find((n) => n.id === compareVersion.nodeId);
                  const old = node?.versions.find(
                    (v) => v.id === compareVersion.versionId,
                  );
                  if (!node || !old) return null;
                  return [
                    { ...node, title: `${node.title}（当前版）` },
                    {
                      ...node,
                      id: `${node.id}-ab-${old.id}`,
                      title: `${node.title}（${old.label || "旧版"}）`,
                      mediaUrl: old.mediaUrl,
                      posterUrl: old.posterUrl,
                      thumbUrl: old.thumbUrl,
                      content: old.content,
                      version: old.version,
                    },
                  ];
                })()
              : compareIds
                ? (() => {
                    const a = nodes.find((n) => n.id === compareIds[0]);
                    const b = nodes.find((n) => n.id === compareIds[1]);
                    return a && b ? [a, b] : null;
                  })()
                : null
          }
          candidates={nodes.filter(
            (n) => n.mediaUrl || n.content.trim(),
          )}
          onPick={(ids) => {
            setCompareIds(ids);
            setComparePickerOpen(false);
          }}
          onClose={() => {
            setCompareIds(null);
            setComparePickerOpen(false);
            setCompareVersion(null);
          }}
          onRerun={(node) => {
            const full = nodes.find((n) => n.id === node.id);
            if (full) handleReshoot(full);
          }}
          onDownload={(node) => void downloadSelected([node.id])}
        />
      )}

      <SkillCenter
        open={skillCenterOpen}
        onClose={() => setSkillCenterOpen(false)}
        onCompare={() => {
          setSkillCenterOpen(false);
          setCompareIds(null);
          setComparePickerOpen(true);
        }}
        onRun={(name, template, prompt) => {
          setSkillCenterOpen(false);
          openAgent({ skillRun: { name, template, prompt } });
        }}
        showToast={showToast}
      />

      {publishOpen && (
        <PublishCenter
          items={publishQueue}
          videos={nodes
            .filter((n) => n.type === "video" || n.type === "compose")
            .map((n) => ({
              id: n.id,
              title: n.title,
              mediaUrl: n.mediaUrl,
              posterUrl: n.posterUrl,
              thumbUrl: n.thumbUrl,
              studioRole: n.studioRole,
              episode: n.episode,
            }))}
          busyIds={publishBusyIds}
          onClose={() => setPublishOpen(false)}
          onAdd={addToPublish}
          onUpdate={updatePublishItemLocal}
          onRemove={removePublishItem}
          onGenerateCopy={(item) => void sendPublishAgentTask(item, "copy")}
          onPublish={(item) => void sendPublishAgentTask(item, "publish")}
          onLocate={(nodeId) => {
            setPublishOpen(false);
            const node = nodes.find((n) => n.id === nodeId);
            if (node) locateNode(node);
          }}
          showToast={showToast}
        />
      )}

      {/* ---------- preset template picker ---------- */}
      {templatePickerOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setTemplatePickerOpen(false)}>
          <div className="glass-strong sheet-up w-full max-w-lg rounded-[28px] p-5" role="dialog" aria-label="选择模板"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2">
              <h2 className="flex-1 text-base font-semibold">从模板开始</h2>
              <button type="button" aria-label="关闭模板选择" onClick={() => setTemplatePickerOpen(false)}
                className="grid h-8 w-8 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-white">
                <IconX size={15} />
              </button>
            </div>
            <p className="mt-1 text-[13px] text-[var(--dim)]">点选一套插入画布，节点和连线都建好，改提示词点「立即生成」就能生成。</p>
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {[
                { kind: "drama" as const, label: "剧情短片", desc: "三视图+场景 → 分镜表 → 3 张分镜图 → 3 条视频 + 配音", icon: <IconClapper size={20} />, color: "#34d399" },
                { kind: "ecommerce" as const, label: "电商带货", desc: "商品信息 → 套图三张 → 口播视频 + 配音", icon: <IconImage size={20} />, color: "#fbbf24" },
                { kind: "dance" as const, label: "舞蹈短视频", desc: "角色三视图 → 首帧图 → 舞蹈视频 + BGM", icon: <IconCharacter size={20} />, color: "#fb7185" },
                { kind: "science" as const, label: "科普讲解", desc: "讲解脚本 → 示意画面 → 讲解视频 + 配音", icon: <IconBulb size={20} />, color: "#38bdf8" },
              ].map((tpl) => (
                <button key={tpl.kind} type="button" aria-label={`插入模板 ${tpl.label}`}
                  onClick={() => insertPresetTemplate(tpl.kind)}
                  className="glass-soft rounded-3xl border border-white/10 p-4 text-left transition hover:brightness-125 active:scale-[0.99]">
                  <span style={{ color: tpl.color }}>{tpl.icon}</span>
                  <span className="mt-2.5 block text-sm font-semibold">{tpl.label}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-[var(--dim)]">{tpl.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ---------- big video player （双击 / 放大键） ---------- */}
      {videoModalNode && videoModalNode.mediaUrl && (
        <BigVideoPlayer
          node={videoModalNode}
          onClose={() => setVideoModalId(null)}
          pairedAudios={nodes
            .filter(
              (n) =>
                n.type === "audio" &&
                n.mediaUrl &&
                edges.some((e) => e.to === videoModalNode.id && e.from === n.id),
            )
            .map((n) => ({ id: n.id, title: n.title, mediaUrl: n.mediaUrl }))}
          audioOffsetMs={
            parseEditPlan(videoModalNode.content).find((e) => e.audioOffsetMs !== 0)
              ?.audioOffsetMs ?? 0
          }
        />
      )}

      {/* ---------- big image viewer （点图片 / 放大键） ---------- */}
      {imageModalNode && imageModalNode.mediaUrl && (
        <BigImageViewer node={imageModalNode} onClose={() => setImageModalId(null)} />
      )}

      {/* ---------- clear confirm ---------- */}
      {confirmClear && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setConfirmClear(false)}>
          <div className="glass-strong sheet-up w-full max-w-sm space-y-3 rounded-[28px] p-5"
            onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-semibold">清空整张画布？</h2>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              {nodes.length} 个节点和 {edges.length} 条连线都会被删除，并立即自动保存。想留底的话，先在项目菜单里「导出 JSON」存一份。
            </p>
            <div className="flex gap-2 pt-1">
              <button type="button" aria-label="取消清空" onClick={() => setConfirmClear(false)}
                className="flex-1 rounded-full border border-white/10 px-4 py-2.5 text-sm hover:bg-white/5">
                取消
              </button>
              <button type="button" aria-label="确认清空画布"
                onClick={() => {
                  markDirty();
                  setNodes([]);
                  setEdges([]);
                  setGroups([]);
                  setSelectedIds([]);
                  setSelectedEdgeId(null);
                  setSelectedGroupId(null);
                  setDetailNodeId(null);
                  setConfirmClear(false);
                  showToast("画布已清空");
                }}
                className="flex-1 rounded-full bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white hover:brightness-110">
                清空画布
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
