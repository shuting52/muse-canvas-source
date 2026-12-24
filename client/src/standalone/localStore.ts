// Local standalone canvas store (localStorage).
//
// When the standalone Web / Windows / Android build runs with no backend URL
// configured, `POST ./actions` cannot work: on file:// (APK / Electron) there
// is no server, and a static web host has no action gateway. Canvas projects
// and their documents then live in this device's localStorage so 新建画布、
// 打开画布、编辑节点/连线、重命名、删除、导入导出备份 all work offline and
// persist across restarts. Remote AI / generation / Agent actions still need
// a real backend and fail with a clear, friendly ActionError (see backend.ts).

import { ActionError } from "./errors";

const STORE_KEY = "muse-canvas-local-store-v1";
const API_KEYS_STORAGE_KEY = "muse-canvas-api-keys-v1";
// ~1.5MB binary as base64: keeps the whole store comfortably inside the
// usual ~5MB localStorage quota (data URLs live in the canvas documents).
// v0.14.13: phone photos are often 3–10 MB, and reference images must
// persist as real image data (not a reload-lost blob: preview) so they can
// be attached to Muse. Large data URLs are moved into IndexedDB on save
// (mediaStore.externalizeLargeMediaInNodes) and never stay in localStorage.
const MAX_LOCAL_MEDIA_BASE64_CHARS = 20_000_000;

type JsonRecord = Record<string, unknown>;

type LocalCanvasDoc = {
  version: number;
  title: string;
  nodes: JsonRecord[];
  edges: JsonRecord[];
  groups: JsonRecord[];
  templates: JsonRecord[];
  history: JsonRecord[];
  viewport: { x: number; y: number; k: number };
  publishQueue: JsonRecord[];
};

type LocalCanvasRecord = {
  id: string;
  title: string;
  data: LocalCanvasDoc;
  createdAt: string;
  updatedAt: string;
};

type LocalStore = { canvases: LocalCanvasRecord[] };

type LocalCanvasSummary = {
  id: string;
  title: string;
  nodeCount: number;
  edgeCount: number;
  groupCount: number;
  publishPendingCount: number;
  thumbnailUrl: string;
  createdAt: string;
  updatedAt: string;
};

export type LocalActionResult =
  | { handled: true; result: unknown }
  | { handled: false };

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function recordList(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((item) => str(item)).filter((item) => item.length > 0)
    : [];
}

function safeLocalStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

// True when the user has saved at least one API key in the 本机设置 (only used
// to word the offline hint accurately — local mode itself is decided by
// whether a backend URL is configured).
export function hasStoredApiKey(): boolean {
  const storage = safeLocalStorage();
  if (!storage) return false;
  try {
    const raw = storage.getItem(API_KEYS_STORAGE_KEY);
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return false;
    return Object.values(parsed).some(
      (entry) =>
        isRecord(entry) && typeof entry.apiKey === "string" && entry.apiKey.trim().length > 0,
    );
  } catch {
    return false;
  }
}

// v0.14.14: exact warning shown on a node whose local reference preview was
// lost (blob: URLs never survive a WebView restart).
const LOCAL_REF_INVALID_TEXT = "⚠️ 本地参考图已失效，请重新上传";

function stripBlobRefs(node: JsonRecord): JsonRecord {
  const next: JsonRecord = { ...node };
  if (str(next.mediaUrl).startsWith("blob:")) {
    // App.tsx persists local uploads into IndexedDB (idb-media://) before
    // saving, so a persisted blob: only comes from a legacy doc or a crash
    // mid-upload. Never clear it silently — mark it clearly on the node.
    next.mediaUrl = "";
    next.localOnly = true;
    next.localRefInvalid = true;
    next.localRefError = LOCAL_REF_INVALID_TEXT;
  }
  if (str(next.posterUrl).startsWith("blob:")) next.posterUrl = "";
  if (str(next.thumbUrl).startsWith("blob:")) next.thumbUrl = "";
  return next;
}

function normalizeDoc(input: unknown, fallbackTitle: string): LocalCanvasDoc {
  const raw = isRecord(input) ? input : {};
  const title =
    str(raw.title).trim().slice(0, 120) || fallbackTitle || "未命名画布";
  const viewportRaw = isRecord(raw.viewport) ? raw.viewport : {};
  const x =
    typeof viewportRaw.x === "number" && Number.isFinite(viewportRaw.x)
      ? viewportRaw.x
      : 0;
  const y =
    typeof viewportRaw.y === "number" && Number.isFinite(viewportRaw.y)
      ? viewportRaw.y
      : 0;
  const kRaw =
    typeof viewportRaw.k === "number" && Number.isFinite(viewportRaw.k)
      ? viewportRaw.k
      : 0;
  const k = Math.min(5, Math.max(0, kRaw));
  return {
    version: typeof raw.version === "number" ? raw.version : 2,
    title,
    nodes: recordList(raw.nodes).map(stripBlobRefs),
    edges: recordList(raw.edges),
    groups: recordList(raw.groups),
    templates: recordList(raw.templates),
    history: recordList(raw.history).slice(0, 100),
    viewport: { x, y, k },
    publishQueue: recordList(raw.publishQueue).slice(0, 100),
  };
}

function readStore(): LocalStore {
  const storage = safeLocalStorage();
  if (!storage) return { canvases: [] };
  try {
    const raw = storage.getItem(STORE_KEY);
    if (!raw) return { canvases: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed.canvases)) {
      return { canvases: [] };
    }
    const canvases: LocalCanvasRecord[] = [];
    for (const item of parsed.canvases) {
      if (!isRecord(item)) continue;
      const id = str(item.id);
      if (!id) continue;
      const now = new Date().toISOString();
      const createdAt = str(item.createdAt, now);
      const updatedAt = str(item.updatedAt, createdAt);
      const data = normalizeDoc(item.data, str(item.title, "未命名画布"));
      canvases.push({
        id,
        title: str(item.title).trim() || data.title || "未命名画布",
        data,
        createdAt,
        updatedAt,
      });
    }
    return { canvases };
  } catch {
    return { canvases: [] };
  }
}

function writeStore(store: LocalStore): void {
  const storage = safeLocalStorage();
  if (!storage) {
    throw new ActionError(
      "这台设备不允许本地存储（localStorage 不可用），离线画布没法保存。",
      500,
      "LOCAL_STORAGE_UNAVAILABLE",
    );
  }
  try {
    storage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    throw new ActionError(
      "本机存储空间不够了（离线画布保存在本机，约 5MB 上限）。可以先导出画布备份、删掉一些大素材，或配置后端地址把画布存到后端。",
      507,
      "LOCAL_STORAGE_FULL",
    );
  }
}

function summarize(record: LocalCanvasRecord): LocalCanvasSummary {
  const { data } = record;
  const thumbNode = data.nodes.find((n) => {
    const type = str(n.type);
    if (type === "image") return Boolean(str(n.thumbUrl) || str(n.mediaUrl));
    if (type === "video" || type === "compose") return Boolean(str(n.posterUrl));
    return false;
  });
  const rawThumb = thumbNode
    ? str(thumbNode.type) === "image"
      ? str(thumbNode.thumbUrl) || str(thumbNode.mediaUrl)
      : str(thumbNode.posterUrl)
    : "";
  return {
    id: record.id,
    title: record.title || data.title || "未命名画布",
    nodeCount: data.nodes.length,
    edgeCount: data.edges.length,
    groupCount: data.groups.length,
    publishPendingCount: data.publishQueue.filter(
      (it) => str(it.status) !== "published",
    ).length,
    thumbnailUrl: rawThumb.startsWith("blob:") ? "" : rawThumb,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function docResponse(record: LocalCanvasRecord): JsonRecord {
  return {
    ...record.data,
    canvasId: record.id,
    updatedAt: record.updatedAt,
    baseNodeIds: [],
    baseEdgeIds: [],
    basePublishIds: [],
  };
}

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function listCanvases(): unknown {
  const records = readStore()
    .canvases.slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { canvases: records.map(summarize) };
}

function createCanvas(args: JsonRecord): unknown {
  const store = readStore();
  let title = str(args.title).trim().slice(0, 120);
  if (!title) {
    let maxN = 0;
    for (const canvas of store.canvases) {
      const match = canvas.title.match(/^未命名画布\s*(\d+)$/);
      if (match?.[1]) maxN = Math.max(maxN, Number(match[1]));
    }
    title = `未命名画布 ${maxN + 1}`;
  }
  const now = new Date().toISOString();
  const record: LocalCanvasRecord = {
    id: newId("local"),
    title,
    data: {
      version: 2,
      title,
      nodes: [],
      edges: [],
      groups: [],
      templates: [],
      history: [],
      viewport: { x: 0, y: 0, k: 0 },
      publishQueue: [],
    },
    createdAt: now,
    updatedAt: now,
  };
  store.canvases.push(record);
  writeStore(store);
  return { canvas: summarize(record), data: docResponse(record) };
}

function getCanvas(args: JsonRecord): unknown {
  const canvasId = str(args.canvasId);
  const record = readStore().canvases.find((c) => c.id === canvasId);
  if (!record) {
    throw new ActionError(
      "这张画布不在本机里（可能已删除，或是在连接后端时创建的远端画布）。返回主页重新选择或新建。",
      404,
      "LOCAL_NOT_FOUND",
    );
  }
  return docResponse(record);
}

function saveCanvas(args: JsonRecord): unknown {
  const store = readStore();
  const canvasId = str(args.canvasId);
  const record = store.canvases.find((c) => c.id === canvasId);
  if (!record) {
    throw new ActionError(
      "这张画布不存在或已经被删除，存不上。返回主页重新选择。",
      404,
      "LOCAL_NOT_FOUND",
    );
  }
  const incoming = normalizeDoc(args, record.title);
  const incomingNodeIds = new Set(incoming.nodes.map((n) => str(n.id)));
  const baseNodeIds = new Set(stringList(args.baseNodeIds));
  const storedNodes = new Map(
    record.data.nodes.map((n) => [str(n.id), n] as const),
  );
  const mergedNodes = incoming.nodes.map((node) => {
    const stored = storedNodes.get(str(node.id));
    if (!stored) return node;
    // v0.14.14: a stale autosave that still carries a stripped blob: preview
    // must never wipe a good stored data:/idb-media:// reference.
    if (
      node.localRefInvalid === true &&
      (str(stored.mediaUrl).startsWith("data:") || str(stored.mediaUrl).startsWith("idb-media://")) &&
      (str(node.mediaUrl) === "" || str(node.mediaUrl).startsWith("blob:"))
    ) {
      return {
        ...node,
        mediaUrl: stored.mediaUrl,
        posterUrl: str(node.posterUrl) || str(stored.posterUrl),
        thumbUrl: str(node.thumbUrl) || str(stored.thumbUrl),
        localOnly: false,
        localRefInvalid: false,
        localRefError: "",
      };
    }
    // v0.9.3: a direct-mode async media backfill (data URL written by the
    // Noise listener before the React canvas merged it) must not be wiped
    // by a stale autosave that still carries the waiting draft node.
    // v0.10.4: large media now lives in IndexedDB as an idb-media:// ref.
    if (
      !str(node.mediaUrl) &&
      (str(stored.mediaUrl).startsWith("data:") || str(stored.mediaUrl).startsWith("idb-media://")) &&
      str(node.status) !== "done"
    ) {
      return {
        ...node,
        mediaUrl: stored.mediaUrl,
        posterUrl: str(node.posterUrl) || str(stored.posterUrl),
        thumbUrl: str(node.thumbUrl) || str(stored.thumbUrl),
        status: stored.status,
      };
    }
    // A poster/thumbnail already written locally must not be wiped by a
    // stale autosave from a client that has not merged it yet.
    if (str(stored.mediaUrl) === str(node.mediaUrl)) {
      const next: JsonRecord = { ...node };
      if (!str(next.posterUrl) && str(stored.posterUrl)) {
        next.posterUrl = stored.posterUrl;
      }
      if (!str(next.thumbUrl) && str(stored.thumbUrl)) {
        next.thumbUrl = stored.thumbUrl;
      }
      return next;
    }
    return node;
  });
  const preservedNodes = record.data.nodes.filter((n) => {
    const id = str(n.id);
    return !incomingNodeIds.has(id) && !baseNodeIds.has(id);
  });
  const finalNodes = [...mergedNodes, ...preservedNodes].slice(0, 500);
  const finalNodeIds = new Set(finalNodes.map((n) => str(n.id)));

  const incomingEdgeIds = new Set(incoming.edges.map((e) => str(e.id)));
  const baseEdgeIds = new Set(stringList(args.baseEdgeIds));
  const preservedEdges = record.data.edges.filter((e) => {
    const id = str(e.id);
    return (
      !incomingEdgeIds.has(id) &&
      !baseEdgeIds.has(id) &&
      finalNodeIds.has(str(e.from)) &&
      finalNodeIds.has(str(e.to))
    );
  });
  const finalEdges = [...incoming.edges, ...preservedEdges]
    .filter(
      (e) => finalNodeIds.has(str(e.from)) && finalNodeIds.has(str(e.to)),
    )
    .slice(0, 1000);

  const incomingGroupIds = new Set(incoming.groups.map((g) => str(g.id)));
  const referencedGroupIds = new Set(
    finalNodes.map((n) => str(n.groupId)).filter((id) => id.length > 0),
  );
  const preservedGroups = record.data.groups.filter(
    (g) =>
      !incomingGroupIds.has(str(g.id)) && referencedGroupIds.has(str(g.id)),
  );
  const finalGroups = [...incoming.groups, ...preservedGroups].slice(0, 100);

  const title = incoming.title.trim() || record.title;
  const updatedAt = new Date().toISOString();
  record.title = title;
  record.data = {
    version: 2,
    title,
    nodes: finalNodes,
    edges: finalEdges,
    groups: finalGroups,
    templates: incoming.templates,
    history: incoming.history,
    viewport: { x: 0, y: 0, k: 0 },
    publishQueue: incoming.publishQueue,
  };
  record.updatedAt = updatedAt;
  writeStore(store);
  return { ok: true, canvasId, updatedAt };
}

function renameCanvas(args: JsonRecord): unknown {
  const store = readStore();
  const canvasId = str(args.canvasId);
  const record = store.canvases.find((c) => c.id === canvasId);
  if (!record) {
    throw new ActionError("这张画布不存在或已经被删除。", 404, "LOCAL_NOT_FOUND");
  }
  const title = str(args.title).trim().slice(0, 120);
  if (!title) {
    throw new ActionError("画布名不能为空，写一个名字再保存。", 400, "LOCAL_BAD_TITLE");
  }
  record.title = title;
  record.data.title = title;
  record.updatedAt = new Date().toISOString();
  writeStore(store);
  return { ok: true, canvas: summarize(record) };
}

function deleteCanvas(args: JsonRecord): unknown {
  const store = readStore();
  const canvasId = str(args.canvasId);
  const before = store.canvases.length;
  store.canvases = store.canvases.filter((c) => c.id !== canvasId);
  const deleted = store.canvases.length < before;
  if (deleted) writeStore(store);
  return { ok: true, deleted, deletedJobs: 0, deletedSessions: 0 };
}

function exportCanvasLibrary(args: JsonRecord): unknown {
  const wanted = new Set(stringList(args.canvasIds));
  const records = readStore()
    .canvases.slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .filter((c) => !wanted.size || wanted.has(c.id));
  const canvases = records.map((record) => ({
    id: record.id,
    title: record.title,
    nodeCount: record.data.nodes.length,
    edgeCount: record.data.edges.length,
    groupCount: record.data.groups.length,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    data: {
      ...record.data,
      baseNodeIds: [],
      baseEdgeIds: [],
      basePublishIds: [],
    },
  }));
  return {
    exportedAt: new Date().toISOString(),
    canvasCount: canvases.length,
    totalNodes: canvases.reduce((sum, c) => sum + c.nodeCount, 0),
    totalEdges: canvases.reduce((sum, c) => sum + c.edgeCount, 0),
    canvases,
  };
}

function importCanvasLibrary(args: JsonRecord): unknown {
  const entries = recordList(args.canvases).slice(0, 50);
  if (!entries.length) {
    throw new ActionError("导入失败：备份文件里没有画布数据。", 400, "LOCAL_BAD_IMPORT");
  }
  const store = readStore();
  const takenTitles = new Set(store.canvases.map((c) => c.title));
  const imported: LocalCanvasSummary[] = [];
  let totalNodes = 0;
  let totalEdges = 0;
  for (const entry of entries) {
    const doc = normalizeDoc(entry.data, str(entry.title, "导入的画布"));
    let title = (str(entry.title).trim() || doc.title || "导入的画布").slice(0, 110);
    if (takenTitles.has(title)) {
      let suffix = 1;
      while (takenTitles.has(`${title}（导入${suffix > 1 ? suffix : ""}）`)) suffix += 1;
      title = `${title}（导入${suffix > 1 ? suffix : ""}）`;
    }
    takenTitles.add(title);
    const nodes = doc.nodes.map((n) => {
      const status = str(n.status);
      const next: JsonRecord = { ...n };
      if (status === "generating" || status === "pending") {
        next.status = "failed";
        next.generationError = "导入的节点生成状态已重置，点「重试」重新生成。";
      }
      next.generationJobId = null;
      next.generationStartedAt = null;
      return next;
    });
    const nodeIds = new Set(nodes.map((n) => str(n.id)));
    const edges = doc.edges.filter(
      (e) => nodeIds.has(str(e.from)) && nodeIds.has(str(e.to)),
    );
    const publishQueue = doc.publishQueue.map((it) =>
      str(it.status) === "publishing" ? { ...it, status: "pending" } : it,
    );
    const now = new Date().toISOString();
    const record: LocalCanvasRecord = {
      id: newId("local"),
      title,
      data: { ...doc, title, nodes, edges, publishQueue },
      createdAt: now,
      updatedAt: now,
    };
    store.canvases.push(record);
    imported.push(summarize(record));
    totalNodes += nodes.length;
    totalEdges += edges.length;
  }
  writeStore(store);
  return { imported, totalNodes, totalEdges };
}

function uploadMedia(args: JsonRecord): unknown {
  const dataBase64 = str(args.dataBase64);
  const mimeType = str(args.mimeType, "application/octet-stream");
  const filename = str(args.filename, "file");
  if (!dataBase64) {
    throw new ActionError("上传内容为空，再选一次文件。", 400, "LOCAL_EMPTY_UPLOAD");
  }
  if (dataBase64.length > MAX_LOCAL_MEDIA_BASE64_CHARS) {
    throw new ActionError(
      "离线本地模式下单个素材约 15MB 以内才能存进本机画布。换个小一点的图片/视频，或点右上角「后端」配置后端地址后再上传。",
      413,
      "LOCAL_UPLOAD_TOO_BIG",
    );
  }
  const ext =
    (filename.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "") ||
    "bin";
  return {
    url: `data:${mimeType};base64,${dataBase64}`,
    key: `${newId("local-media")}.${ext}`,
  };
}

function patchNodeMedia(
  args: JsonRecord,
  field: "posterUrl" | "thumbUrl",
  nextUrl: string,
): unknown {
  const store = readStore();
  const canvasId = str(args.canvasId);
  const nodeId = str(args.nodeId);
  const mediaUrl = str(args.mediaUrl);
  const record = store.canvases.find((c) => c.id === canvasId);
  if (!record) return { ok: true, updated: false };
  let updated = false;
  record.data.nodes = record.data.nodes.map((node) => {
    if (str(node.id) !== nodeId) return node;
    if (mediaUrl && str(node.mediaUrl) !== mediaUrl) return node;
    updated = true;
    return { ...node, [field]: nextUrl };
  });
  if (updated) {
    record.updatedAt = new Date().toISOString();
    writeStore(store);
  }
  return { ok: true, updated };
}

function emptyUsage(): unknown {
  return {
    checkedAt: new Date().toISOString(),
    status: "ok",
    video: {
      success24h: 0,
      failed24h: 0,
      success7d: 0,
      failed7d: 0,
      quotaFailed7d: 0,
      quotaFailed24h: 0,
      active: 0,
      queued: 0,
      running: 0,
      lastQuotaFailAt: null,
      lastSuccessAt: null,
      earliestRolloutAt: null,
      daily: [],
    },
    image: { success24h: 0, success7d: 0, failed7d: 0, active: 0 },
    audio: { success24h: 0, success7d: 0, failed7d: 0, active: 0 },
    compose7d: 0,
    pausedFullauto: null,
  };
}

// Routes one action to the local store. Returns `{ handled: false }` for
// actions that truly need a remote AI / generation backend so the caller can
// answer with a friendly offline message.
export function runLocalAction(action: string, rawArgs: unknown): LocalActionResult {
  const args: JsonRecord = isRecord(rawArgs) ? rawArgs : {};
  switch (action) {
    case "listCanvases":
      return { handled: true, result: listCanvases() };
    case "createCanvas":
      return { handled: true, result: createCanvas(args) };
    case "getCanvas":
      return { handled: true, result: getCanvas(args) };
    case "saveCanvas":
      return { handled: true, result: saveCanvas(args) };
    case "renameCanvas":
      return { handled: true, result: renameCanvas(args) };
    case "deleteCanvas":
      return { handled: true, result: deleteCanvas(args) };
    case "exportCanvasLibrary":
      return { handled: true, result: exportCanvasLibrary(args) };
    case "importCanvasLibrary":
      return { handled: true, result: importCanvasLibrary(args) };
    case "uploadMedia":
      return { handled: true, result: uploadMedia(args) };
    case "setNodePoster":
      return {
        handled: true,
        result: patchNodeMedia(args, "posterUrl", str(args.posterUrl)),
      };
    case "setNodeThumb":
      return {
        handled: true,
        result: patchNodeMedia(args, "thumbUrl", str(args.thumbUrl)),
      };
    // Background/polling helpers stay quiet in local mode (no generation
    // jobs exist offline), so the canvas opens without error banners.
    case "generationStatus":
      return { handled: true, result: { jobs: [] } };
    case "generationUsage":
      return { handled: true, result: emptyUsage() };
    case "ensureVideoPosters":
    case "ensureImageThumbs":
      return { handled: true, result: { missing: 0, spawned: false, nodeIds: [] } };
    case "listAgentMessages":
      return {
        handled: true,
        result: { sessions: [], activeSessionId: null, messages: [], runs: [] },
      };
    case "listAgentSkills":
      return { handled: true, result: { skills: [] } };
    default:
      return { handled: false };
  }
}
