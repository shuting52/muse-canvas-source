// v0.10.2: direct-mode end-to-end autopilot scheduler.
//
// After a ```muse-canvas blueprint creates script → image → video → compose
// nodes in built-in Muse direct mode, nothing used to generate the downstream
// nodes automatically (users had to tap 「立即生成」 on every card). This module
// provides the pure planning logic + a tiny localStorage registry:
//
//   - registerAutopilotRun(canvasId, runId, nodeIds) remembers which nodes
//     belong to a blueprint run;
//   - planAutopilotTick(nodes, edges, state) returns the next ready nodes to
//     auto-trigger (dependency-complete, not done/generating/failed/stopped,
//     not already auto-triggered once, capped concurrency);
//   - `triggered` (per run + node id) is the loop guard; `blocked` (per run +
//     node id) records nodes the user stopped — those never auto-restart;
//   - autopilotStageLabel() produces the honest creative stage copy
//     (正在编剧 / 正在绘制画面 / 正在生成视频 / 正在合成成片 / 正在创作).
//
// Pure functions only touch plain objects, so the regression test can import
// them under bun without a DOM.

export const AUTOPILOT_STORE_KEY = "muse-canvas-direct-autopilot-v1";
export const AUTOPILOT_EVENT = "muse-canvas-direct-autopilot";

export type AutopilotCanvasState = {
  enabled: boolean;
  /** runId → canvas node ids created by that blueprint run. */
  runs: Record<string, string[]>;
  /** `${runId}:${nodeId}` keys already auto-triggered (loop guard). */
  triggered: string[];
  /** `${runId}:${nodeId}` keys stopped/failed: never auto-triggered again. */
  blocked: string[];
  updatedAt: number;
};

export type AutopilotNode = {
  id: string;
  type: string;
  title?: string;
  status?: string;
  mediaUrl?: string;
  locked?: boolean;
  studioRole?: string;
  asset?: boolean;
  shots?: unknown[];
};

export type AutopilotEdge = { from: string; to: string };

export type AutopilotTickPlan = {
  trigger: Array<{ runId: string; nodeId: string }>;
  activeCount: number;
  pendingReady: number;
};

export type AutopilotStageSummary = {
  label: string;
  running: number;
  total: number;
  done: number;
  pending: number;
};

const AUTO_TYPES = new Set(["script", "image", "video", "audio", "compose"]);

export function autopilotKey(runId: string, nodeId: string): string {
  return `${runId}:${nodeId}`;
}

export function emptyAutopilotState(): AutopilotCanvasState {
  return { enabled: true, runs: {}, triggered: [], blocked: [], updatedAt: Date.now() };
}

export function normalizeAutopilotState(raw: unknown): AutopilotCanvasState {
  const base = emptyAutopilotState();
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<AutopilotCanvasState>;
  const runs: Record<string, string[]> = {};
  if (r.runs && typeof r.runs === "object") {
    for (const [runId, ids] of Object.entries(r.runs)) {
      if (!Array.isArray(ids)) continue;
      const clean = ids.filter((id): id is string => typeof id === "string" && id.length > 0);
      if (clean.length) runs[runId] = Array.from(new Set(clean));
    }
  }
  return {
    enabled: r.enabled !== false,
    runs,
    triggered: Array.isArray(r.triggered)
      ? r.triggered.filter((k): k is string => typeof k === "string").slice(-400)
      : [],
    blocked: Array.isArray(r.blocked)
      ? r.blocked.filter((k): k is string => typeof k === "string").slice(-400)
      : [],
    updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : Date.now(),
  };
}

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function readAll(): Record<string, AutopilotCanvasState> {
  const storage = safeStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(AUTOPILOT_STORE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, AutopilotCanvasState> = {};
    for (const [canvasId, value] of Object.entries(parsed as Record<string, unknown>)) {
      out[canvasId] = normalizeAutopilotState(value);
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, AutopilotCanvasState>): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(AUTOPILOT_STORE_KEY, JSON.stringify(all));
  } catch {
    /* quota — autopilot stays best-effort */
  }
}

function emitAutopilotChange(canvasId: string): void {
  try {
    if (typeof window === "undefined") return;
    if (typeof window.dispatchEvent !== "function" || typeof CustomEvent !== "function") return;
    window.dispatchEvent(new CustomEvent(AUTOPILOT_EVENT, { detail: { canvasId } }));
  } catch {
    /* non-browser (tests) */
  }
}

export function getAutopilotState(canvasId: string): AutopilotCanvasState {
  if (!canvasId) return emptyAutopilotState();
  return readAll()[canvasId] ?? emptyAutopilotState();
}

function saveAutopilotState(canvasId: string, state: AutopilotCanvasState): AutopilotCanvasState {
  const next = { ...state, updatedAt: Date.now() };
  const all = readAll();
  all[canvasId] = next;
  writeAll(all);
  emitAutopilotChange(canvasId);
  return next;
}

/** Register the nodes a direct blueprint run created (idempotent). */
export function registerAutopilotRun(
  canvasId: string,
  runId: string,
  nodeIds: string[],
): AutopilotCanvasState {
  const cur = getAutopilotState(canvasId);
  const clean = nodeIds.filter((id) => typeof id === "string" && id.length > 0);
  if (!canvasId || !runId || !clean.length) return cur;
  const existing = cur.runs[runId] ?? [];
  const merged = Array.from(new Set([...existing, ...clean]));
  if (merged.length === existing.length) return cur;
  return saveAutopilotState(canvasId, {
    ...cur,
    enabled: cur.enabled !== false,
    runs: { ...cur.runs, [runId]: merged },
  });
}

export function setAutopilotEnabled(canvasId: string, enabled: boolean): AutopilotCanvasState {
  const cur = getAutopilotState(canvasId);
  if (cur.enabled === enabled) return cur;
  return saveAutopilotState(canvasId, { ...cur, enabled });
}

/** Record these run+node pairs as auto-triggered (never trigger them again). */
export function markAutopilotTriggered(
  canvasId: string,
  items: Array<{ runId: string; nodeId: string }>,
): AutopilotCanvasState {
  const cur = getAutopilotState(canvasId);
  const keys = new Set(cur.triggered);
  let changed = false;
  for (const it of items) {
    const key = autopilotKey(it.runId, it.nodeId);
    if (!keys.has(key)) {
      keys.add(key);
      changed = true;
    }
  }
  if (!changed) return cur;
  return saveAutopilotState(canvasId, {
    ...cur,
    triggered: Array.from(keys).slice(-400),
  });
}

/** Record a stopped/failed node so autopilot never restarts it. */
export function markAutopilotBlocked(canvasId: string, nodeId: string): AutopilotCanvasState {
  const cur = getAutopilotState(canvasId);
  if (!canvasId || !nodeId) return cur;
  const blocked = new Set(cur.blocked);
  let changed = false;
  for (const [runId, ids] of Object.entries(cur.runs)) {
    if (!ids.includes(nodeId)) continue;
    const key = autopilotKey(runId, nodeId);
    if (!blocked.has(key)) {
      blocked.add(key);
      changed = true;
    }
  }
  if (!changed) return cur;
  return saveAutopilotState(canvasId, {
    ...cur,
    blocked: Array.from(blocked).slice(-400),
  });
}

export function runIdOfAutopilotNode(state: AutopilotCanvasState, nodeId: string): string | null {
  for (const [runId, ids] of Object.entries(state.runs)) {
    if (ids.includes(nodeId)) return runId;
  }
  return null;
}

/** Upstream node is finished enough for dependents to start. */
function upstreamReady(node: AutopilotNode): boolean {
  if (node.type === "text") return true;
  if (node.status === "failed" || node.status === "generating") return false;
  if (node.type === "script") return node.status === "done";
  if (node.type === "image" || node.type === "video" || node.type === "audio" || node.type === "compose") {
    return node.status === "done" || Boolean(node.mediaUrl);
  }
  return node.status === "done";
}

function autoRank(node: AutopilotNode): number {
  if (node.type === "script") return 0;
  if (node.type === "image") {
    if (node.studioRole === "character" || node.studioRole === "scene" || node.studioRole === "prop" || node.asset) {
      return 1;
    }
    if (node.studioRole === "storyboard-frame") return 2;
    return 2;
  }
  if (node.type === "video") return 3;
  if (node.type === "audio") return 4;
  if (node.type === "compose") return 5;
  return 9;
}

function titleCompare(a: AutopilotNode, b: AutopilotNode): number {
  const ta = a.title ?? "";
  const tb = b.title ?? "";
  const byTitle = ta.localeCompare(tb, "zh-CN", { numeric: true });
  return byTitle !== 0 ? byTitle : a.id.localeCompare(b.id);
}

/**
 * Pick the next ready nodes to auto-trigger for one tick.
 * Rules:
 *   - only blueprint-registered nodes (state.runs) of auto types;
 *   - skip locked / generating / done / failed / already-triggered / blocked;
 *   - every upstream must be satisfied (script done, image/video/audio/compose
 *     done or carrying media; text prompt nodes are always satisfied);
 *   - compose additionally needs at least one video/audio/compose upstream and
 *     all of those done;
 *   - at most maxConcurrent active jobs and maxPerTick triggers per tick, in
 *     dependency order (script → assets → other images → video → audio →
 *     compose).
 */
export function planAutopilotTick(args: {
  nodes: AutopilotNode[];
  edges: AutopilotEdge[];
  state: AutopilotCanvasState;
  maxConcurrent?: number;
  maxPerTick?: number;
}): AutopilotTickPlan {
  const maxConcurrent = Math.max(1, args.maxConcurrent ?? 2);
  const maxPerTick = Math.max(1, Math.min(maxConcurrent, args.maxPerTick ?? maxConcurrent));
  const { nodes, edges, state } = args;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const parentsOf = new Map<string, AutopilotNode[]>();
  for (const e of edges) {
    if (!e.from || !e.to || e.from === e.to) continue;
    const from = nodeById.get(e.from);
    if (!from) continue;
    const list = parentsOf.get(e.to);
    if (list) list.push(from);
    else parentsOf.set(e.to, [from]);
  }

  const entries: Array<{ runId: string; node: AutopilotNode }> = [];
  const seen = new Set<string>();
  for (const [runId, ids] of Object.entries(state.runs ?? {})) {
    for (const id of ids) {
      if (seen.has(id)) continue;
      const node = nodeById.get(id);
      if (!node) continue;
      seen.add(id);
      entries.push({ runId, node });
    }
  }
  const activeCount = entries.filter((e) => e.node.status === "generating").length;
  if (!state.enabled) return { trigger: [], activeCount, pendingReady: 0 };

  const triggered = new Set(state.triggered);
  const blocked = new Set(state.blocked);
  const candidates: Array<{ runId: string; node: AutopilotNode }> = [];

  for (const { runId, node } of entries) {
    const key = autopilotKey(runId, node.id);
    if (blocked.has(key) || triggered.has(key)) continue;
    if (!AUTO_TYPES.has(node.type)) continue;
    if (node.locked) continue;
    if (node.status === "generating" || node.status === "done" || node.status === "failed") continue;
    if (node.status && node.status !== "draft" && node.status !== "pending") continue;
    const parents = parentsOf.get(node.id) ?? [];
    if (node.type === "compose") {
      const clips = parents.filter(
        (p) => p.type === "video" || p.type === "compose" || p.type === "audio",
      );
      if (!clips.length || !clips.every(upstreamReady)) continue;
    } else if (!parents.every(upstreamReady)) {
      continue;
    }
    candidates.push({ runId, node });
  }

  candidates.sort(
    (a, b) => autoRank(a.node) - autoRank(b.node) || titleCompare(a.node, b.node),
  );
  const slots = Math.min(maxPerTick, Math.max(0, maxConcurrent - activeCount));
  const trigger = candidates.slice(0, slots).map(({ runId, node }) => ({ runId, nodeId: node.id }));
  return { trigger, activeCount, pendingReady: candidates.length };
}

/** Honest creative stage status for the autopilot progress pill. */
export function autopilotStageLabel(
  nodes: AutopilotNode[],
  state: AutopilotCanvasState,
): AutopilotStageSummary {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const registered: AutopilotNode[] = [];
  const seen = new Set<string>();
  for (const ids of Object.values(state.runs ?? {})) {
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const node = byId.get(id);
      if (node) registered.push(node);
    }
  }
  const total = registered.length;
  const done = registered.filter((n) => n.status === "done" || Boolean(n.mediaUrl)).length;
  const runningNodes = registered.filter((n) => n.status === "generating");
  const pending = registered.filter(
    (n) => n.status !== "done" && n.status !== "failed" && !n.mediaUrl,
  ).length;

  let label = "";
  if (!total) return { label, running: 0, total: 0, done: 0, pending: 0 };
  if (!state.enabled) {
    label = "全自动已暂停";
  } else if (done === total) {
    label = "创作完成";
  } else if (runningNodes.some((n) => n.type === "script")) {
    label = "正在编剧…";
  } else if (runningNodes.some((n) => n.type === "image")) {
    label = "正在绘制画面…";
  } else if (runningNodes.some((n) => n.type === "video")) {
    label = "正在生成视频…";
  } else if (runningNodes.some((n) => n.type === "audio")) {
    label = "正在配音…";
  } else if (runningNodes.some((n) => n.type === "compose")) {
    label = "正在合成成片…";
  } else {
    label = pending > 0 ? "正在创作…" : "创作完成";
  }
  return { label, running: runningNodes.length, total, done, pending };
}
