// Direct-mode canvas building helpers (v0.9.3).
//
// In built-in Muse direct mode (logged in to muse.ai without an accessible
// space) there is no server-side Agent runtime: the Agent panel talks straight
// to the user's personal Muse VM over the Noise gateway. This module turns the
// structured canvas blueprint Muse returns (a ```muse-canvas JSON block with
// nodes/edges) into real canvas nodes + edges:
//
//   1. parse the blueprint out of the assistant reply (defensive JSON repair),
//   2. auto-layout + materialise full canvas node objects,
//   3. apply the op to the local canvas document (localStore) and queue it in
//      localStorage so the React canvas can merge it into live state,
//   4. track honest autopilot progress (`computeDirectStages`) from facts,
//      never from an optimistic "done" flag.
//
// Media that Muse delivers asynchronously later (delta.presentation / workspace
// files) is written as an `updates` op onto the matching waiting node (or a
// new media node when none is waiting).

import { runLocalAction } from "./localStore";
import { forceStudioLatestModel } from "./studioAuto";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export const DIRECT_CANVAS_OPS_KEY = "muse-canvas-direct-canvas-ops-v1";
export const DIRECT_CANVAS_OPS_EVENT = "muse-canvas-direct-ops";

export type DirectRunMeta = {
  mode: "direct";
  /** A real plan was received (blueprint JSON or a substantive text plan). */
  planReceived: boolean;
  blueprintReceived: boolean;
  blueprintNodeCount: number;
  createdNodes: number;
  createdEdges: number;
  mediaAttached: number;
  composeDone: boolean;
  coverDone: boolean;
  awaitingMedia: boolean;
  /** Reply was only a short acknowledgement like 「生成好了我直接发你」. */
  ackOnly: boolean;
  /** Plain non-ack text reply with no blueprint: offer the draft-node fallback. */
  draftFallback: boolean;
  /** Namespaced canvas node ids still waiting for Muse-generated media. */
  waitingNodeIds: string[];
};

export type DirectStageInput = Partial<DirectRunMeta> & {
  running?: boolean;
  status?: string;
};

export type DirectStageState = {
  planning: boolean;
  nodes: boolean;
  generate: boolean;
  compose: boolean;
  cover: boolean;
  complete: boolean;
};

export type DirectCanvasNodeSpec = {
  id: string;
  type: string;
  title: string;
  content?: string;
  mediaUrl?: string;
  posterUrl?: string;
  thumbUrl?: string;
  status?: string;
  x?: number;
  y?: number;
  aspect?: string;
  duration?: number;
  count?: number;
  resolution?: string;
  /** v0.11.6: optional model hint (e.g. "muse-video-2.0" / "Muse Video"). */
  model?: string;
  /** v0.13.8: 短剧工作室 runs force every node onto Muse's latest model. */
  forceLatestMuseModel?: boolean;
  shots?: unknown[];
  asset?: boolean;
  review?: string;
  version?: string;
  studioRole?: string;
  episode?: number;
};

export type DirectCanvasUpdateSpec = {
  id: string;
  patch: Record<string, unknown>;
};

export type DirectCanvasEdgeSpec = {
  id: string;
  from: string;
  to: string;
};

export type DirectCanvasOp = {
  id: string;
  canvasId: string;
  runId: string;
  createdAt: string;
  /** Full canvas node objects (materialised by materializeDirectNode). */
  nodes: Array<Record<string, unknown>>;
  updates: DirectCanvasUpdateSpec[];
  edges: DirectCanvasEdgeSpec[];
};

export type MuseBlueprintNode = {
  id: string;
  type: string;
  title: string;
  text: string;
  prompt: string;
  content: string;
  aspect?: string;
  duration?: number;
  count?: number;
  resolution?: string;
  /** v0.11.6: optional model hint from the blueprint (e.g. "muse-video-2.0"). */
  model?: string;
  x?: number;
  y?: number;
  shots?: Array<{ id: string; no: string; duration: string; shot: string; visual: string; dialogue: string }>;
  asset?: boolean;
  studioRole?: string;
  rawType: string;
};

export type MuseBlueprintEdge = { from: string; to: string };

export type MuseCanvasBlueprint = {
  title: string;
  nodes: MuseBlueprintNode[];
  edges: MuseBlueprintEdge[];
};

export type DirectCanvasDefaults = {
  aspect?: string;
  resolution?: string;
  duration?: number;
  count?: number;
};

// ---------------------------------------------------------------------------
// Small value helpers
// ---------------------------------------------------------------------------

const NODE_TYPES = ["text", "image", "video", "audio", "script", "compose", "config", "sequence"] as const;
export type DirectNodeType = (typeof NODE_TYPES)[number];
const VALID_ASPECTS = ["9:16", "16:9", "1:1", "3:4", "4:5", "4:3", "21:9"] as const;
const VALID_REVIEW = ["none", "pending", "confirmed", "discarded"] as const;
const VALID_STUDIO_ROLE = [
  "",
  "outline",
  "character",
  "scene",
  "prop",
  "episode-script",
  "storyboard-frame",
  "shot-video",
  "dubbing",
  "timeline",
  "doctor",
] as const;

const TYPE_LABEL: Record<DirectNodeType, string> = {
  text: "文本",
  image: "图片",
  video: "视频",
  audio: "音频",
  script: "脚本",
  compose: "视频合成",
  config: "生成配置",
  sequence: "序列",
};

function asStr(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : fallback;
}

function asNum(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function clampNum(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function sanitizeIdPart(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);
  return cleaned || "n";
}

function runSuffixOf(runId: string): string {
  const cleaned = runId.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return cleaned.slice(-6) || "run";
}

let opCounter = 0;
function newOpId(): string {
  opCounter += 1;
  return `dop-${Date.now().toString(36)}-${opCounter.toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function initialDirectRunMeta(): DirectRunMeta {
  return {
    mode: "direct",
    planReceived: false,
    blueprintReceived: false,
    blueprintNodeCount: 0,
    createdNodes: 0,
    createdEdges: 0,
    mediaAttached: 0,
    composeDone: false,
    coverDone: false,
    awaitingMedia: false,
    ackOnly: false,
    draftFallback: false,
    waitingNodeIds: [],
  };
}

/**
 * Honest autopilot stage state for a direct-mode run. Every stage is derived
 * from a fact (blueprint/plan text received, real nodes created, real media
 * attached) and never from the run merely being marked done.
 */
export function computeDirectStages(m: DirectStageInput): DirectStageState {
  const planning = Boolean(m.planReceived);
  const nodes = (m.createdNodes ?? 0) > 0;
  const generate = (m.mediaAttached ?? 0) > 0;
  const compose = Boolean(m.composeDone);
  const cover = Boolean(m.coverDone);
  const running = Boolean(m.running) || m.status === "running" || m.status === "queued";
  const settled = !running && !m.awaitingMedia;
  const complete = nodes && settled && m.status !== "cancelled" && m.status !== "failed";
  return { planning, nodes, generate, compose, cover, complete };
}

// ---------------------------------------------------------------------------
// Blueprint parsing
// ---------------------------------------------------------------------------

function mapBlueprintType(raw: string): { type: DirectNodeType; studioRole?: string; asset?: boolean } {
  const t = raw.trim().toLowerCase();
  if (t === "character" || t === "角色" || t === "角色三视图" || t === "三视图") {
    return { type: "image", studioRole: "character", asset: true };
  }
  if (t === "scene" || t === "场景") return { type: "image", studioRole: "scene", asset: true };
  if (t === "prop" || t === "道具") return { type: "image", studioRole: "prop", asset: true };
  if (t === "script" || t === "story" || t === "脚本" || t === "分镜") return { type: "script" };
  if (t === "image" || t === "picture" || t === "photo" || t === "图片" || t === "图" || t === "storyboard-frame") {
    return { type: "image" };
  }
  if (t === "video" || t === "clip" || t === "movie" || t === "视频" || t === "shot-video") return { type: "video" };
  if (t === "audio" || t === "music" || t === "sound" || t === "voice" || t === "音频" || t === "配音") {
    return { type: "audio" };
  }
  if (t === "compose" || t === "timeline" || t === "合成" || t === "成片") return { type: "compose" };
  if (t === "text" || t === "文案" || t === "文本") return { type: "text" };
  if (t === "config") return { type: "config" };
  if (t === "sequence") return { type: "sequence" };
  return { type: "text" };
}

function normalizeBlueprintAspect(value: unknown): string | undefined {
  const raw = asStr(value).trim();
  if (!raw) return undefined;
  if ((VALID_ASPECTS as readonly string[]).includes(raw)) return raw;
  const map: Record<string, string> = {
    "竖版": "9:16",
    "竖屏": "9:16",
    "竖": "9:16",
    "横版": "16:9",
    "横屏": "16:9",
    "横": "16:9",
    "方形": "1:1",
    "方图": "1:1",
    "portrait": "9:16",
    "landscape": "16:9",
    "square": "1:1",
  };
  const mapped = map[raw.toLowerCase()] ?? map[raw];
  if (mapped) return mapped;
  // "9：16" full-width colon / "9x16"
  const normalized = raw.replace(/[：xX]/g, ":").replace(/\s+/g, "");
  if ((VALID_ASPECTS as readonly string[]).includes(normalized)) return normalized;
  return undefined;
}

function normalizeBlueprintShots(value: unknown): MuseBlueprintNode["shots"] | undefined {
  if (!Array.isArray(value)) return undefined;
  const shots: NonNullable<MuseBlueprintNode["shots"]> = [];
  value.forEach((raw, idx) => {
    if (!raw || typeof raw !== "object") return;
    const s = raw as Record<string, unknown>;
    const visual = asStr(s.visual ?? s.prompt ?? s.text ?? s.description ?? s.content).trim();
    const dialogue = asStr(s.dialogue ?? s.line ?? s.台词 ?? s.dialog).trim();
    if (!visual && !dialogue) return;
    shots.push({
      id: asStr(s.id).trim() || `bshot-${idx + 1}`,
      no: asStr(s.no ?? s.index ?? idx + 1).trim() || String(idx + 1),
      duration: asStr(s.duration ?? s.time ?? "4s").trim() || "4s",
      shot: asStr(s.shot ?? s.frame ?? s.camera ?? "全景").trim() || "全景",
      visual: visual.slice(0, 2000),
      dialogue: dialogue.slice(0, 1000),
    });
  });
  return shots.length ? shots : undefined;
}

function repairJsonText(input: string): string {
  let out = input.replace(/^\uFEFF/, "").trim();
  // Curly quotes → straight quotes (only safe outside of already valid JSON;
  // called only when a first parse failed).
  out = out.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
  // Strip line comments (// …) outside strings, line by line.
  out = out
    .split("\n")
    .map((line) => line.replace(/^\s*\/\/.*$/, ""))
    .join("\n");
  // Trailing commas before } or ].
  out = out.replace(/,\s*([}\]])/g, "$1");
  return out;
}

function tryParseJsonObject(text: string): Record<string, unknown> | null {
  if (!text) return null;
  const attempts = [text, repairJsonText(text)];
  for (const attempt of attempts) {
    try {
      const v: unknown = JSON.parse(attempt);
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {
      /* try next */
    }
  }
  return null;
}

/** Extract the first balanced `{…}` block that mentions "nodes" from text. */
function extractBalancedObject(text: string): string | null {
  const starts: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "{") starts.push(i);
  }
  for (const start of starts) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          const candidate = text.slice(start, i + 1);
          if (/"nodes"\s*:/.test(candidate)) return candidate;
          break;
        }
      }
    }
  }
  return null;
}

function blueprintFromObject(obj: Record<string, unknown>): MuseCanvasBlueprint | null {
  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : Array.isArray(obj.Node) ? obj.Node : null;
  if (!rawNodes || rawNodes.length === 0) return null;
  const nodes: MuseBlueprintNode[] = [];
  const usedIds = new Set<string>();
  for (let i = 0; i < rawNodes.length && nodes.length < 120; i += 1) {
    const raw = rawNodes[i];
    if (!raw || typeof raw !== "object") continue;
    const n = raw as Record<string, unknown>;
    let id = asStr(n.id ?? n.nodeId ?? n.node_id ?? n.key).trim();
    if (!id) id = `n${i + 1}`;
    id = id.slice(0, 40);
    if (usedIds.has(id)) {
      let suffix = 2;
      while (usedIds.has(`${id}-${suffix}`)) suffix += 1;
      id = `${id}-${suffix}`;
    }
    usedIds.add(id);
    const rawType = asStr(n.type ?? n.kind ?? n.nodeType ?? "text").trim() || "text";
    const mapped = mapBlueprintType(rawType);
    const prompt = asStr(n.prompt ?? n.promptText ?? n.prompt_text ?? n.instruction).trim();
    const text = asStr(n.text ?? n.content ?? n.description ?? n.body ?? n.script).trim();
    const title =
      asStr(n.title ?? n.name).trim().slice(0, 200) ||
      `${TYPE_LABEL[mapped.type]} ${i + 1}`;
    const content =
      mapped.type === "image" || mapped.type === "video" || mapped.type === "audio" || mapped.type === "compose" || mapped.type === "config"
        ? prompt || text
        : text || prompt;
    const node: MuseBlueprintNode = {
      id,
      type: mapped.type,
      title,
      text,
      prompt,
      content: content.slice(0, 20000),
      rawType,
    };
    const aspect = normalizeBlueprintAspect(n.aspect ?? n.ratio);
    if (aspect) node.aspect = aspect;
    const blueprintModel = asStr(n.model ?? n.videoModel ?? n.video_model).trim();
    if (blueprintModel) node.model = blueprintModel.slice(0, 40);
    const duration = asNum(n.duration ?? n.seconds);
    if (duration !== undefined) {
      // v0.11.6: Muse Video 2 (muse-video-2.0) supports 4–30 whole seconds.
      node.duration =
        mapped.type === "video"
          ? clampInt(duration, 4, 30, 10)
          : clampNum(duration, 1, 60, 10);
    }
    const count = asNum(n.count ?? n.quantity);
    if (count !== undefined) node.count = clampInt(count, 1, 8, 1);
    const resolution = asStr(n.resolution ?? n.quality).trim();
    if (resolution) node.resolution = resolution.slice(0, 20);
    const x = asNum(n.x);
    const y = asNum(n.y);
    if (x !== undefined) node.x = x;
    if (y !== undefined) node.y = y;
    const shots = normalizeBlueprintShots(n.shots ?? n.storyboard ?? n.frames);
    if (shots) node.shots = shots;
    if (mapped.asset || n.asset === true) node.asset = true;
    if (mapped.studioRole) node.studioRole = mapped.studioRole;
    else if (typeof n.studioRole === "string" && (VALID_STUDIO_ROLE as readonly string[]).includes(n.studioRole)) {
      node.studioRole = n.studioRole;
    }
    nodes.push(node);
  }
  if (!nodes.length) return null;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const byTitle = new Map(nodes.map((n) => [n.title, n.id]));
  const resolveRef = (raw: unknown): string => {
    const key = asStr(raw).trim();
    if (!key) return "";
    if (byId.has(key)) return key;
    const byTitleHit = byTitle.get(key);
    if (byTitleHit) return byTitleHit;
    return "";
  };
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : Array.isArray(obj.links) ? obj.links : [];
  const edges: MuseBlueprintEdge[] = [];
  const seenPairs = new Set<string>();
  for (const raw of rawEdges.slice(0, 240)) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>;
    const from = resolveRef(e.from ?? e.source ?? e.src);
    const to = resolveRef(e.to ?? e.target ?? e.dst);
    if (!from || !to || from === to) continue;
    const pair = `${from}->${to}`;
    if (seenPairs.has(pair)) continue;
    seenPairs.add(pair);
    edges.push({ from, to });
  }
  return {
    title: asStr(obj.title ?? obj.name).trim().slice(0, 120),
    nodes,
    edges,
  };
}

/**
 * Parse a ```muse-canvas / ```json blueprint block out of an assistant reply.
 * Returns null when the reply has no valid blueprint.
 */
export function parseMuseCanvasBlueprint(text: string): MuseCanvasBlueprint | null {
  if (!text) return null;
  const fenceRe = /```[ \t]*([A-Za-z0-9_-]+)?[^\n]*\n?([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  const candidates: Array<{ lang: string; body: string }> = [];
  while ((match = fenceRe.exec(text)) !== null) {
    const lang = (match[1] ?? "").toLowerCase();
    candidates.push({ lang, body: match[2] ?? "" });
  }
  // Prefer explicitly labelled muse-canvas / canvas blocks.
  candidates.sort((a, b) => {
    const rank = (l: string) => (l === "muse-canvas" || l === "canvas" ? 0 : l === "json" ? 1 : 2);
    return rank(a.lang) - rank(b.lang);
  });
  for (const cand of candidates) {
    if (!/"nodes"\s*:/.test(cand.body) && !/nodes/.test(cand.body)) continue;
    const obj = tryParseJsonObject(cand.body);
    if (obj) {
      const bp = blueprintFromObject(obj);
      if (bp) return bp;
    }
    // Repair failed: try the first balanced object inside the block.
    const inner = extractBalancedObject(cand.body);
    if (inner) {
      const innerObj = tryParseJsonObject(inner);
      if (innerObj) {
        const bp = blueprintFromObject(innerObj);
        if (bp) return bp;
      }
    }
  }
  // No usable fence: look for a bare JSON object with a nodes array.
  const bare = extractBalancedObject(text);
  if (bare) {
    const obj = tryParseJsonObject(bare);
    if (obj) {
      const bp = blueprintFromObject(obj);
      if (bp) return bp;
    }
  }
  return null;
}

/** Remove the blueprint JSON fence from text shown in the chat bubble. */
export function stripMuseCanvasFence(text: string): string {
  if (!text) return "";
  let out = text.replace(/```[ \t]*(?:muse-canvas|canvas)[^\n]*\n?[\s\S]*?```/gi, "\n");
  out = out.replace(/```[ \t]*json[^\n]*\n?([\s\S]*?)```/gi, (whole, body: string) => {
    if (/"nodes"\s*:/.test(body) && blueprintFromObjectSafe(body)) return "\n";
    return whole;
  });
  // Also drop bare {"nodes": ...} blueprint JSON that wasn't fenced.
  if (/^\s*\{[\s\S]*"nodes"\s*:[\s\S]*\}\s*$/.test(out.trim())) {
    const body = out.trim();
    if (parseMuseCanvasBlueprint("```muse-canvas\n" + body + "\n```")) return "";
  }
  return out.replace(/\n{3,}/g, "\n\n").trim();
}

function blueprintFromObjectSafe(body: string): boolean {
  const obj = tryParseJsonObject(body);
  if (!obj) return false;
  return Boolean(blueprintFromObject(obj));
}

const ACK_HINT_RE = /生成好了|做好了我|做好后|稍等|等一下|待会|稍后|一会儿|马上|正在(生成|制作|处理|画)|处理中|这就(给|发|生成)|发(给)?你|开始生成|马上回来/;

/** True for short acknowledgement-only replies like 「好，那就按这个稿子。生成好了我直接发你。」 */
export function isAckOnlyReply(text: string): boolean {
  const cleaned = stripMuseCanvasFence(text).replace(/\s+/g, " ").trim();
  if (!cleaned) return false;
  if (cleaned.length > 90) return false;
  return ACK_HINT_RE.test(cleaned);
}

/** True when the reply promises a later delivery (used to decide async wait). */
export function promisesLaterDelivery(text: string): boolean {
  const cleaned = stripMuseCanvasFence(text).replace(/\s+/g, " ").trim();
  if (!cleaned) return false;
  return ACK_HINT_RE.test(cleaned);
}

// ---------------------------------------------------------------------------
// Node materialisation + layout
// ---------------------------------------------------------------------------

function normalizeShotsForNode(value: unknown): Array<{ id: string; no: string; duration: string; shot: string; visual: string; dialogue: string }> {
  if (!Array.isArray(value)) return [];
  const out: Array<{ id: string; no: string; duration: string; shot: string; visual: string; dialogue: string }> = [];
  value.forEach((raw, idx) => {
    if (!raw || typeof raw !== "object") return;
    const s = raw as Record<string, unknown>;
    out.push({
      id: asStr(s.id).trim() || `shot-${idx + 1}`,
      no: asStr(s.no ?? idx + 1),
      duration: asStr(s.duration ?? "4s"),
      shot: asStr(s.shot ?? "全景"),
      visual: asStr(s.visual).slice(0, 2000),
      dialogue: asStr(s.dialogue).slice(0, 1000),
    });
  });
  return out.slice(0, 60);
}

/** Build a complete canvas node object (same shape as App's blankNode). */
export function materializeDirectNode(spec: DirectCanvasNodeSpec, fallbackIndex = 0): Record<string, unknown> {
  const type: DirectNodeType = (NODE_TYPES as readonly string[]).includes(spec.type)
    ? (spec.type as DirectNodeType)
    : "text";
  const aspect = spec.aspect && (VALID_ASPECTS as readonly string[]).includes(spec.aspect)
    ? spec.aspect
    : type === "image" || type === "video" || type === "compose"
      ? "9:16"
      : "16:9";
  const review = spec.review && (VALID_REVIEW as readonly string[]).includes(spec.review) ? spec.review : "none";
  const studioRole =
    spec.studioRole && (VALID_STUDIO_ROLE as readonly string[]).includes(spec.studioRole) ? spec.studioRole : "";
  const x = typeof spec.x === "number" && Number.isFinite(spec.x) ? spec.x : (fallbackIndex % 4) * 360;
  const y = typeof spec.y === "number" && Number.isFinite(spec.y) ? spec.y : Math.floor(fallbackIndex / 4) * 340;
  const mediaUrl = spec.mediaUrl ?? "";
  const status = spec.status && ["draft", "pending", "generating", "done", "failed"].includes(spec.status)
    ? spec.status
    : mediaUrl
      ? "done"
      : "draft";
  return {
    id: spec.id,
    type,
    title: (spec.title || `${TYPE_LABEL[type]} ${fallbackIndex + 1}`).slice(0, 200),
    content: (spec.content ?? "").slice(0, 20000),
    mediaUrl,
    posterUrl: spec.posterUrl ?? "",
    thumbUrl: spec.thumbUrl ?? "",
    status,
    x,
    y,
    aspect,
    duration: type === "video"
      ? clampNum(spec.duration, 4, 30, 10)
      : clampNum(spec.duration, 1, 60, type === "audio" ? 10 : 10),
    count: clampInt(spec.count, 1, 8, 1),
    resolution: spec.resolution ? spec.resolution.slice(0, 20) : type === "video" || type === "compose" ? "720p" : "2K",
    groupId: null,
    shots: type === "script" ? normalizeShotsForNode(spec.shots) : [],
    localOnly: false,
    asset: Boolean(spec.asset),
    referenceVideo: false,
    generationError: "",
    generationJobId: null,
    generationStartedAt: null,
    review,
    version: (spec.version ?? "").slice(0, 10),
    studioRole,
    episode: clampInt(spec.episode, 0, 100, 0),
    genKind: type === "video" || type === "compose" ? "video" : type === "audio" ? "audio" : type === "text" || type === "script" ? "text" : "image",
    // v0.11.6: new video nodes default to Muse Video 2 (muse-video-2.0, 30s 音画同步).
    // v0.13.8: 短剧工作室 runs (forceLatestMuseModel) lock every node type to
    // Muse's latest registered model: video/compose → muse-video-2.0,
    // image → muse-image-2.0 (Muse Image 2), audio → Muse Audio, script → Muse 脚本, text → Muse 文本.
    genModel: spec.forceLatestMuseModel
      ? forceStudioLatestModel(type)
      : type === "video"
        ? spec.model === "Muse Video"
          ? "Muse Video"
          : "muse-video-2.0"
        : "",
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
  };
}

function layoutBlueprintNodes(
  nodes: MuseBlueprintNode[],
  edges: MuseBlueprintEdge[],
  existingNodes: Array<Record<string, unknown>>,
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const hasExplicit = nodes.every((n) => typeof n.x === "number" && typeof n.y === "number");
  if (hasExplicit) {
    for (const n of nodes) positions.set(n.id, { x: n.x as number, y: n.y as number });
    return positions;
  }
  // Layer by edges (from → to), left-to-right columns.
  const layer = new Map<string, number>();
  for (const n of nodes) layer.set(n.id, 0);
  for (let pass = 0; pass < nodes.length; pass += 1) {
    let changed = false;
    for (const e of edges) {
      const from = layer.get(e.from);
      const to = layer.get(e.to);
      if (from === undefined || to === undefined) continue;
      if (to < from + 1) {
        layer.set(e.to, Math.min(from + 1, nodes.length - 1));
        changed = true;
      }
    }
    if (!changed) break;
  }
  let baseX = 0;
  let baseY = 0;
  if (existingNodes.length > 0) {
    let maxRight = -Infinity;
    let minTop = Infinity;
    for (const n of existingNodes) {
      const x = asNum(n.x) ?? 0;
      const y = asNum(n.y) ?? 0;
      maxRight = Math.max(maxRight, x + 340);
      minTop = Math.min(minTop, y);
    }
    baseX = Number.isFinite(maxRight) ? maxRight + 140 : 0;
    baseY = Number.isFinite(minTop) ? minTop : 0;
  }
  const rowByLayer = new Map<number, number>();
  for (const n of nodes) {
    const l = layer.get(n.id) ?? 0;
    const row = rowByLayer.get(l) ?? 0;
    rowByLayer.set(l, row + 1);
    const x = typeof n.x === "number" ? n.x : baseX + l * 380;
    const y = typeof n.y === "number" ? n.y : baseY + row * 340;
    positions.set(n.id, { x, y });
  }
  return positions;
}

export type BuiltBlueprintOp = {
  op: DirectCanvasOp;
  nodes: Array<Record<string, unknown>>;
  edges: DirectCanvasEdgeSpec[];
  idMap: Record<string, string>;
  waitingNodes: Array<{ id: string; type: string; title: string }>;
};

export function buildBlueprintCanvasOp(args: {
  canvasId: string;
  runId: string;
  blueprint: MuseCanvasBlueprint;
  existingNodes?: Array<Record<string, unknown>>;
  defaults?: DirectCanvasDefaults;
  /** v0.13.8: force all nodes onto Muse's latest models (短剧工作室). */
  forceLatestMuseModels?: boolean;
}): BuiltBlueprintOp {
  const { canvasId, runId, blueprint } = args;
  const existingNodes = args.existingNodes ?? [];
  const defaults = args.defaults ?? {};
  const suffix = runSuffixOf(runId);
  const existingIds = new Set(existingNodes.map((n) => asStr(n.id)).filter(Boolean));
  const positions = layoutBlueprintNodes(blueprint.nodes, blueprint.edges, existingNodes);
  const idMap: Record<string, string> = {};
  const usedFinalIds = new Set(existingIds);
  const nodes: Array<Record<string, unknown>> = [];
  const waitingNodes: Array<{ id: string; type: string; title: string }> = [];
  const defaultAspect = normalizeBlueprintAspect(defaults.aspect);

  // Root ids: dn-<runSuffix>-<nodeId>
  for (let i = 0; i < blueprint.nodes.length; i += 1) {
    const bn = blueprint.nodes[i];
    if (!bn) continue;
    let finalId = `dn-${suffix}-${sanitizeIdPart(bn.id)}`;
    if (usedFinalIds.has(finalId)) {
      let n = 2;
      while (usedFinalIds.has(`${finalId}-${n}`)) n += 1;
      finalId = `${finalId}-${n}`;
    }
    usedFinalIds.add(finalId);
    idMap[bn.id] = finalId;
    const pos = positions.get(bn.id) ?? { x: i * 360, y: 0 };
    const spec: DirectCanvasNodeSpec = {
      id: finalId,
      type: bn.type,
      title: bn.title,
      content: bn.content,
      x: pos.x,
      y: pos.y,
      aspect: bn.aspect ?? defaultAspect,
      duration: bn.duration ?? defaults.duration,
      count: bn.count ?? defaults.count,
      resolution: bn.resolution ?? defaults.resolution,
      model: bn.model,
      forceLatestMuseModel: Boolean(args.forceLatestMuseModels),
      shots: bn.shots,
      asset: bn.asset,
      studioRole: bn.studioRole,
      review: "none",
      version: "",
    };
    const node = materializeDirectNode(spec, i);
    nodes.push(node);
    const nodeType = asStr(node.type);
    if (nodeType === "image" || nodeType === "video" || nodeType === "audio" || nodeType === "compose") {
      waitingNodes.push({ id: finalId, type: nodeType, title: asStr(node.title) });
    }
  }
  const edges: DirectCanvasEdgeSpec[] = [];
  let edgeSeq = 0;
  for (const e of blueprint.edges) {
    const from = idMap[e.from];
    const to = idMap[e.to];
    if (!from || !to || from === to) continue;
    edgeSeq += 1;
    edges.push({ id: `de-${suffix}-${edgeSeq}`, from, to });
  }
  const op: DirectCanvasOp = {
    id: newOpId(),
    canvasId,
    runId,
    createdAt: new Date().toISOString(),
    nodes,
    updates: [],
    edges,
  };
  return { op, nodes, edges, idMap, waitingNodes };
}

export function makeDirectUpdateOp(
  canvasId: string,
  runId: string,
  updates: DirectCanvasUpdateSpec[],
): DirectCanvasOp {
  return {
    id: newOpId(),
    canvasId,
    runId,
    createdAt: new Date().toISOString(),
    nodes: [],
    updates,
    edges: [],
  };
}

export function makeDirectNodesOp(
  canvasId: string,
  runId: string,
  nodes: Array<Record<string, unknown>>,
  edges: DirectCanvasEdgeSpec[] = [],
): DirectCanvasOp {
  return {
    id: newOpId(),
    canvasId,
    runId,
    createdAt: new Date().toISOString(),
    nodes,
    updates: [],
    edges,
  };
}

// ---------------------------------------------------------------------------
// Local canvas document access (localStorage via localStore)
// ---------------------------------------------------------------------------

export function readLocalCanvasDoc(canvasId: string): Record<string, unknown> | null {
  if (!canvasId) return null;
  const res = runLocalAction("getCanvas", { canvasId });
  if (!res.handled || !res.result || typeof res.result !== "object") return null;
  return res.result as Record<string, unknown>;
}

export function localCanvasNodes(canvasId: string): Array<Record<string, unknown>> {
  const doc = readLocalCanvasDoc(canvasId);
  if (!doc || !Array.isArray(doc.nodes)) return [];
  return doc.nodes.filter((n): n is Record<string, unknown> => Boolean(n) && typeof n === "object");
}

export type ApplyOpResult = {
  applied: boolean;
  addedNodes: number;
  updatedNodes: number;
  addedEdges: number;
};

/**
 * Apply one direct-mode canvas op to the local canvas document (localStore).
 * Idempotent: existing node ids are skipped, duplicate edges/pairs ignored.
 */
export function applyDirectCanvasOpToLocalDoc(canvasId: string, op: DirectCanvasOp): ApplyOpResult {
  const doc = readLocalCanvasDoc(canvasId);
  if (!doc) return { applied: false, addedNodes: 0, updatedNodes: 0, addedEdges: 0 };
  const nodes = Array.isArray(doc.nodes) ? [...(doc.nodes as Array<Record<string, unknown>>)] : [];
  const edges = Array.isArray(doc.edges) ? [...(doc.edges as Array<Record<string, unknown>>)] : [];
  const nodeById = new Map<string, Record<string, unknown>>();
  for (const n of nodes) nodeById.set(asStr(n.id), n);
  let addedNodes = 0;
  let updatedNodes = 0;
  let addedEdges = 0;
  for (const rawNode of op.nodes) {
    const node = { ...rawNode };
    const id = asStr(node.id);
    if (!id || nodeById.has(id)) continue;
    nodeById.set(id, node);
    nodes.push(node);
    addedNodes += 1;
  }
  for (const up of op.updates) {
    const cur = nodeById.get(up.id);
    if (!cur) continue;
    const next = { ...cur, ...up.patch };
    nodeById.set(up.id, next);
    const idx = nodes.findIndex((n) => asStr(n.id) === up.id);
    if (idx >= 0) nodes[idx] = next;
    updatedNodes += 1;
  }
  const nodeIdSet = new Set(nodes.map((n) => asStr(n.id)));
  const edgePairs = new Set(edges.map((e) => `${asStr(e.from)}->${asStr(e.to)}`));
  const edgeIds = new Set(edges.map((e) => asStr(e.id)));
  for (const e of op.edges) {
    if (!e.from || !e.to || e.from === e.to) continue;
    if (!nodeIdSet.has(e.from) || !nodeIdSet.has(e.to)) continue;
    const pair = `${e.from}->${e.to}`;
    if (edgeIds.has(e.id) || edgePairs.has(pair)) continue;
    edgeIds.add(e.id);
    edgePairs.add(pair);
    edges.push({ id: e.id, from: e.from, to: e.to, kind: "" });
    addedEdges += 1;
  }
  if (!addedNodes && !updatedNodes && !addedEdges) {
    return { applied: true, addedNodes: 0, updatedNodes: 0, addedEdges: 0 };
  }
  const saved = runLocalAction("saveCanvas", {
    canvasId,
    version: 2,
    title: asStr(doc.title) || "未命名项目",
    nodes,
    edges,
    groups: Array.isArray(doc.groups) ? doc.groups : [],
    templates: Array.isArray(doc.templates) ? doc.templates : [],
    history: Array.isArray(doc.history) ? doc.history : [],
    viewport: { x: 0, y: 0, k: 0 },
    publishQueue: Array.isArray(doc.publishQueue) ? doc.publishQueue : [],
    baseNodeIds: [],
    baseEdgeIds: [],
    basePublishIds: [],
  });
  return {
    applied: saved.handled,
    addedNodes: saved.handled ? addedNodes : 0,
    updatedNodes: saved.handled ? updatedNodes : 0,
    addedEdges: saved.handled ? addedEdges : 0,
  };
}

// ---------------------------------------------------------------------------
// Pending op queue (read by listAgentMessages, merged + acked by the panel)
// ---------------------------------------------------------------------------

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function readAllDirectCanvasOps(): DirectCanvasOp[] {
  const storage = safeStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(DIRECT_CANVAS_OPS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((op): op is DirectCanvasOp => Boolean(op) && typeof op === "object" && typeof (op as DirectCanvasOp).id === "string");
  } catch {
    return [];
  }
}

function writeAllDirectCanvasOps(ops: DirectCanvasOp[]): void {
  const storage = safeStorage();
  if (!storage) return;
  const capped = ops.slice(-120);
  try {
    storage.setItem(DIRECT_CANVAS_OPS_KEY, JSON.stringify(capped));
  } catch {
    // Quota: keep only the most recent ops (media data URLs can be large).
    try {
      storage.setItem(DIRECT_CANVAS_OPS_KEY, JSON.stringify(capped.slice(-8)));
    } catch {
      /* ignore */
    }
  }
}

export function enqueueDirectCanvasOp(op: DirectCanvasOp): void {
  const all = readAllDirectCanvasOps();
  if (all.some((o) => o.id === op.id)) return;
  all.push(op);
  writeAllDirectCanvasOps(all);
}

export function listPendingDirectCanvasOps(canvasId: string): DirectCanvasOp[] {
  return readAllDirectCanvasOps().filter((o) => o.canvasId === canvasId);
}

export function ackDirectCanvasOps(canvasId: string, opIds: string[]): void {
  if (!opIds.length) return;
  const ids = new Set(opIds);
  const rest = readAllDirectCanvasOps().filter((o) => !(o.canvasId === canvasId && ids.has(o.id)));
  writeAllDirectCanvasOps(rest);
}

/** Tell the open Agent panel / canvas that new ops are waiting to be merged. */
export function notifyDirectCanvasOps(): void {
  try {
    if (typeof window === "undefined") return;
    if (typeof window.dispatchEvent !== "function" || typeof CustomEvent !== "function") return;
    window.dispatchEvent(new CustomEvent(DIRECT_CANVAS_OPS_EVENT));
  } catch {
    /* non-browser (tests) */
  }
}

// ---------------------------------------------------------------------------
// Draft fallback node (plain-text reply, no blueprint)
// ---------------------------------------------------------------------------

export function enqueueDraftNodeFromReply(
  canvasId: string,
  runId: string,
  replyText: string,
): { created: boolean; op: DirectCanvasOp | null } {
  const suffix = runSuffixOf(runId);
  const nodeId = `dn-${suffix}-draft`;
  const existingNodes = localCanvasNodes(canvasId);
  if (existingNodes.some((n) => asStr(n.id) === nodeId)) {
    return { created: false, op: null };
  }
  let maxRight = -Infinity;
  let minTop = Infinity;
  for (const n of existingNodes) {
    maxRight = Math.max(maxRight, (asNum(n.x) ?? 0) + 340);
    minTop = Math.min(minTop, asNum(n.y) ?? 0);
  }
  const x = Number.isFinite(maxRight) ? maxRight + 140 : 0;
  const y = Number.isFinite(minTop) ? minTop : 0;
  const body = replyText.trim().slice(0, 19000);
  const node = materializeDirectNode(
    {
      id: nodeId,
      type: "text",
      title: "草稿 · Muse 文字回复",
      content: `（本地草稿，来自 Muse 的文字回复；尚未在 Muse 生成）\n\n${body}`,
      x,
      y,
      status: "draft",
      review: "none",
    },
    existingNodes.length,
  );
  const op = makeDirectNodesOp(canvasId, runId, [node]);
  applyDirectCanvasOpToLocalDoc(canvasId, op);
  enqueueDirectCanvasOp(op);
  return { created: true, op };
}

/** Place a new media node to the right of existing canvas nodes. */
export function nextMediaNodePosition(
  existingNodes: Array<Record<string, unknown>>,
  seq: number,
): { x: number; y: number } {
  if (!existingNodes.length) return { x: seq * 40, y: 0 };
  let maxRight = -Infinity;
  let minTop = Infinity;
  for (const n of existingNodes) {
    maxRight = Math.max(maxRight, (asNum(n.x) ?? 0) + 340);
    minTop = Math.min(minTop, asNum(n.y) ?? 0);
  }
  return {
    x: (Number.isFinite(maxRight) ? maxRight + 140 : 0) + Math.min(seq - 1, 2) * 40,
    y: (Number.isFinite(minTop) ? minTop : 0) + Math.min(seq - 1, 2) * 40,
  };
}
