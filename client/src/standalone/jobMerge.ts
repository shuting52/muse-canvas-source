// v0.9.4: pure generation-job → canvas node merge (used by App.tsx
// mergeJobs and the regression test /workspace/.research/direct-job-loop-test.ts).
//
// Fixes the infinite "「第1集剧本」生成好了，已填回节点" toast loop:
//   - a completed script/text job now CLEARS node.generationJobId and fills
//     script shots / text content, so the node leaves 生成中 immediately;
//   - a job can only apply to the node it was enqueued for (stale done jobs
//     from earlier runs never re-apply while a new run is registering);
//   - 已填回 notifications are deduplicated by (jobId, nodeId) across polls;
//   - a stale canvas snapshot must never downgrade a locally finished node
//     back to 生成中 (helper `serverGenerationSnapshotIsStale`).
//
// v0.10.3: stale / orphan `generating` node reaper (pure, testable):
//   - hard wall-clock timeouts mirror museDirect (script/image/audio 4 min,
//     video/compose 9 min);
//   - a `generating` node with no live job in the current session is an
//     orphan once it has been waiting more than ORPHAN_GRACE_MS after the
//     initial mount grace period (an actively tracked live job is never
//     reaped before its hard timeout).

export const GENERATION_TIMEOUT_MS: Record<string, number> = {
  script: 4 * 60 * 1000,
  text: 4 * 60 * 1000,
  image: 4 * 60 * 1000,
  audio: 4 * 60 * 1000,
  video: 9 * 60 * 1000,
  compose: 9 * 60 * 1000,
};

/** Longer fallback (config hub nodes mirror a downstream job). */
export const DEFAULT_GENERATION_TIMEOUT_MS = 9 * 60 * 1000;
/** Minimum wait before a no-live-job `generating` node is treated as orphan. */
export const ORPHAN_GRACE_MS = 15 * 1000;

export function generationTimeoutMsFor(nodeType: string): number {
  return GENERATION_TIMEOUT_MS[nodeType] ?? DEFAULT_GENERATION_TIMEOUT_MS;
}

export type ReapReason = "timeout" | "orphan" | "disconnected";

export type ReapedGeneratingNode = {
  nodeId: string;
  title: string;
  nodeType: string;
  reason: ReapReason;
  elapsedMs: number;
  message: string;
};

export type ReapGeneratingResult<N extends MergeNodeLike> = {
  nodes: N[];
  changed: boolean;
  reaped: ReapedGeneratingNode[];
};

export function staleGeneratingMessage(reason: ReapReason, nodeType: string): string {
  if (reason === "orphan") {
    return "等待超时（App 切后台或任务已中断），点击重试即可";
  }
  if (reason === "disconnected") {
    return "生成中直连通道已断开，自动重连仍失败。点「重试」重新生成";
  }
  const minutes = Math.max(1, Math.round(generationTimeoutMsFor(nodeType) / 60000));
  return `等待超时（超过 ${minutes} 分钟没有返回结果），点「重试」重新生成`;
}

/**
 * v0.14.14: resume-time reaper for stalled generating nodes whose persisted
 * deadline has passed, or whose direct WebSocket dropped and the single
 * automatic reconnect + status re-check still failed. Clears the spinning
 * 「生成中」 state and leaves a failed node with the one-tap 「重试生成」 button.
 */
export type ResumeStallJob = {
  id: string;
  nodeId: string;
  status: string;
  createdAt?: string;
  deadlineAt?: string | null;
};

export type ReapedStalledNode = {
  nodeId: string;
  title: string;
  nodeType: string;
  reason: "timeout" | "disconnected";
  message: string;
};

export function reapDisconnectedGeneratingNodes<N extends MergeNodeLike>(params: {
  nodes: N[];
  jobs: ResumeStallJob[];
  now: number;
  socketDropped: boolean;
  reconnectFailed: boolean;
}): { nodes: N[]; changed: boolean; reaped: ReapedStalledNode[] } {
  const jobById = new Map<string, ResumeStallJob>();
  const runningByNode = new Map<string, ResumeStallJob>();
  for (const j of params.jobs ?? []) {
    if (!j || typeof j.id !== "string") continue;
    jobById.set(j.id, j);
    if ((j.status === "running" || j.status === "queued") && typeof j.nodeId === "string") {
      runningByNode.set(j.nodeId, j);
    }
  }
  const reaped: ReapedStalledNode[] = [];
  let changed = false;
  const nodes = params.nodes.map((node) => {
    if (node.status !== "generating") return node;
    const nodeId = String(node.id ?? "");
    const nodeType = String(node.type ?? "");
    const jobId = typeof node.generationJobId === "string" ? node.generationJobId : "";
    const job = (jobId ? jobById.get(jobId) : undefined) ?? runningByNode.get(nodeId);
    const startedRaw = node.generationDeadlineAt ?? job?.deadlineAt ?? null;
    let deadlineMs = NaN;
    if (typeof startedRaw === "string" && startedRaw.trim()) {
      deadlineMs = Date.parse(startedRaw);
    } else {
      const started = parseGeneratingStartedAt(node.generationStartedAt);
      if (Number.isFinite(started)) deadlineMs = started + generationTimeoutMsFor(nodeType);
    }
    const deadlinePassed = Number.isFinite(deadlineMs) && params.now >= deadlineMs;
    let reason: "timeout" | "disconnected" | null = null;
    if (deadlinePassed) reason = "timeout";
    else if (params.socketDropped && params.reconnectFailed) reason = "disconnected";
    if (!reason) return node;
    const message = staleGeneratingMessage(reason, nodeType);
    changed = true;
    reaped.push({
      nodeId,
      title: String(node.title ?? ""),
      nodeType,
      reason,
      message,
    });
    return {
      ...node,
      status: "failed",
      generationError: message,
      generationJobId: null,
      generationStartedAt: null,
      generationDeadlineAt: null,
    } as N;
  });
  return { nodes, changed, reaped };
}

/**
 * v0.10.4: short, human-readable failure reason shown on failed node cards.
 * Collapses whitespace, strips the internal 「直连生成失败：」 prefix and
 * truncates cleanly so a 1–2 line placeholder shows the REAL error instead of
 * only the generic 「上次生成没成功」 copy.
 */
export function conciseGenerationError(text: unknown, max = 120): string {
  const cleaned = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  const body = cleaned.replace(/^(?:直连生成失败|生成失败|生成任务没发出去)：\s*/, "");
  if (body.length <= max) return body;
  return `${body.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

function parseGeneratingStartedAt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : NaN;
  }
  return NaN;
}

/**
 * v0.10.3: reap stale / orphan `generating` nodes so a killed backgrounded
 * WebView can never leave the canvas blocked forever.
 *
 * A node in `status: "generating"` is reaped when either:
 *   - it has a LIVE job in this session whose elapsed time exceeded the hard
 *     wall-clock timeout for its type (reason `timeout`), or
 *   - no live job exists for it (reason `orphan`) AND it has been waiting
 *     more than ORPHAN_GRACE_MS, AND the app has been mounted at least
 *     ORPHAN_GRACE_MS (so the first status poll after reload can report jobs
 *     that are genuinely alive, and a freshly started node whose jobId is
 *     still registering is never killed early).
 *
 * Reaped nodes become `status: "failed"`, clear generationJobId /
 * generationStartedAt and carry an honest message. The caller decides
 * whether to auto-retry an orphan once via directAutopilot.
 */
export function reapStaleGeneratingNodes<N extends MergeNodeLike>(params: {
  nodes: N[];
  liveJobIds: Iterable<string>;
  now: number;
  mountedAt: number;
  orphanGraceMs?: number;
}): ReapGeneratingResult<N> {
  const live = new Set<string>();
  for (const id of params.liveJobIds) {
    if (typeof id === "string" && id) live.add(id);
  }
  const orphanGraceMs = params.orphanGraceMs ?? ORPHAN_GRACE_MS;
  const mountGracePassed = params.now - params.mountedAt >= orphanGraceMs;
  const reaped: ReapedGeneratingNode[] = [];
  let changed = false;
  const nodes = params.nodes.map((node) => {
    if (node.status !== "generating") return node;
    const nodeType = String(node.type ?? "");
    const started = parseGeneratingStartedAt(node.generationStartedAt);
    const elapsedMs = Number.isFinite(started) ? Math.max(0, params.now - started) : Infinity;
    const jobId =
      typeof node.generationJobId === "string" && node.generationJobId
        ? node.generationJobId
        : "";
    const hasLiveJob = Boolean(jobId) && live.has(jobId);
    const timeoutMs = generationTimeoutMsFor(nodeType);
    const startedKnown = Number.isFinite(started);
    const deadlineRaw = node.generationDeadlineAt;
    const deadlineMs = typeof deadlineRaw === "string" ? Date.parse(deadlineRaw) : NaN;
    const overTimeout = Number.isFinite(deadlineMs)
      ? params.now >= deadlineMs
      : startedKnown && elapsedMs > timeoutMs;

    let reason: ReapReason | null = null;
    if (hasLiveJob) {
      // Actively tracked job: never kill early; only its hard wall-clock
      // timeout turns it into an honest failure.
      if (overTimeout) reason = "timeout";
    } else if (overTimeout || !startedKnown) {
      // Past the hard limit (or missing start timestamp) with no live job:
      // clearly an orphan, but wait for the mount grace period so a live
      // server job after reload gets its first status poll before we touch it.
      if (mountGracePassed) reason = "orphan";
    } else if (Number.isFinite(elapsedMs) && elapsedMs > orphanGraceMs && mountGracePassed) {
      reason = "orphan";
    }
    if (!reason) return node;

    const message = staleGeneratingMessage(reason, nodeType);
    changed = true;
    reaped.push({
      nodeId: String(node.id),
      title: String(node.title ?? ""),
      nodeType,
      reason,
      elapsedMs,
      message,
    });
    return {
      ...node,
      status: "failed",
      generationError: message,
      generationJobId: null,
      generationStartedAt: null,
      generationDeadlineAt: null,
    } as N;
  });
  return { nodes, changed, reaped };
}

export type MergeJobLike = {
  id: string;
  nodeId: string;
  status: string;
  nodeType: string;
  title?: string;
  resultMediaUrl: string;
  resultPosterUrl: string;
  resultThumbUrl: string;
  extraMediaUrls: string[];
  resultText: string;
  resultShots: unknown[];
  error: string;
  createdAt: string;
};

export type MergeNodeLike = Record<string, any>;

export type FinishedNotice = { jobId: string; nodeId: string; title: string };

export type MergeJobsResult<N extends MergeNodeLike> = {
  nodes: N[];
  changed: boolean;
  finished: FinishedNotice[];
};

/** A job may only touch the node it belongs to (and only the current run). */
export function jobMatchesNode(node: MergeNodeLike, job: MergeJobLike): boolean {
  if (node.generationJobId === job.id) return true;
  if (node.status !== "generating" || node.generationJobId) return false;
  // Newly registered node (generationJobId not written yet): ignore done jobs
  // from earlier runs so an old result never fills back instantly.
  const started = node.generationStartedAt ? Date.parse(String(node.generationStartedAt)) : NaN;
  const created = job.createdAt ? Date.parse(String(job.createdAt)) : NaN;
  if (Number.isFinite(started) && Number.isFinite(created) && created < started - 1500) {
    return false;
  }
  return true;
}

/**
 * True when a polled "server" canvas snapshot would roll a locally completed
 * node back to 生成中 (stale local document snapshot in direct mode).
 */
export function serverGenerationSnapshotIsStale(
  local: MergeNodeLike,
  server: MergeNodeLike,
  jobs: MergeJobLike[],
): boolean {
  if (local.status !== "done" && local.status !== "failed") return false;
  if (server.status !== "generating" && server.status !== "pending") return false;
  if (!server.generationJobId) return true;
  if (server.generationJobId === local.generationJobId) return true;
  const serverJob = jobs.find((j) => j.id === server.generationJobId);
  if (!serverJob) return false;
  return (
    serverJob.status === "done" ||
    serverJob.status === "failed" ||
    serverJob.status === "cancelled"
  );
}

function shotsEqual(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
  } catch {
    return false;
  }
}

/**
 * Merge a polled job list into the node list. `notified` is a persistent set
 * of `${jobId}:${nodeId}` keys already toasted: each completed job can fire
 * the 已填回 notification exactly once. Mutates `notified` for new entries.
 */
export function mergeJobsIntoNodes<N extends MergeNodeLike>(
  nodes: N[],
  jobs: MergeJobLike[],
  notified: Set<string>,
): MergeJobsResult<N> {
  let next: N[] = [...nodes];
  let changed = false;
  const finished: FinishedNotice[] = [];

  for (const job of jobs) {
    const node = next.find((n) => n.id === job.nodeId);
    if (!node) continue;
    if (!jobMatchesNode(node, job)) continue;
    if (job.status === "done") {
      const patch: Partial<MergeNodeLike> = {
        status: "done",
        generationError: "",
        // v0.9.4: clear the job link so the node is fully settled; the job
        // itself is acknowledged in `notified` and nothing polls it again.
        generationJobId: null,
        generationStartedAt: null,
      };
      if (job.resultMediaUrl) {
        patch.mediaUrl = job.resultMediaUrl;
        patch.posterUrl = job.resultPosterUrl;
        patch.thumbUrl = job.resultThumbUrl;
        patch.localOnly = false;
      }
      const resultText = String(job.resultText ?? "");
      if (job.nodeType === "text" && resultText.trim()) patch.content = resultText;
      if (job.nodeType === "script" && Array.isArray(job.resultShots) && job.resultShots.length) {
        patch.shots = job.resultShots;
      }
      const already =
        node.status === "done" &&
        !node.generationError &&
        (job.resultMediaUrl ? node.mediaUrl === job.resultMediaUrl : true) &&
        (job.nodeType === "text" && resultText.trim()
          ? node.content === resultText
          : true) &&
        (job.nodeType === "script" && Array.isArray(job.resultShots) && job.resultShots.length
          ? shotsEqual(node.shots, job.resultShots)
          : true);
      if (!already) {
        changed = true;
        const key = `${job.id}:${node.id}`;
        if (node.status === "generating" && !notified.has(key)) {
          notified.add(key);
          finished.push({ jobId: job.id, nodeId: node.id, title: String(node.title ?? "") });
        }
        // A/B 保留旧版: the outgoing take stays in versions, never lost.
        const outgoingChanged =
          (job.resultMediaUrl && node.mediaUrl && node.mediaUrl !== job.resultMediaUrl) ||
          (job.nodeType === "text" &&
            resultText.trim() &&
            String(node.content ?? "").trim() &&
            node.content !== resultText);
        if (outgoingChanged) {
          const archiveId = `ver-${job.id}`.slice(0, 80);
          patch.versions = [
            {
              id: archiveId,
              label: node.version || `旧版 ${(node.versions?.length ?? 0) + 1}`,
              mediaUrl: String(node.mediaUrl ?? "").startsWith("blob:") ? "" : node.mediaUrl,
              posterUrl: node.posterUrl,
              thumbUrl: node.thumbUrl,
              content: node.content,
              version: node.version,
              createdAt: new Date().toISOString(),
              jobId: node.generationJobId ?? job.id,
            },
            ...(Array.isArray(node.versions) ? node.versions : []).filter(
              (v: any) => v.id !== archiveId,
            ),
          ].slice(0, 20);
        }
        next = next.map((n) => (n.id === node.id ? ({ ...n, ...patch } as N) : n));
      }
      // Extra images (count > 1) become sibling nodes.
      (job.extraMediaUrls ?? []).forEach((url, i) => {
        const siblingId = `${job.nodeId}-extra-${job.id}-${i + 1}`.slice(0, 64);
        if (next.some((n) => n.id === siblingId || n.mediaUrl === url)) return;
        changed = true;
        const base = next.find((n) => n.id === job.nodeId) ?? node;
        next = [
          ...next,
          {
            ...base,
            id: siblingId,
            title: `${base.title} ${i + 2}`,
            mediaUrl: url,
            posterUrl: "",
            thumbUrl: "",
            x: base.x + 380 * (i + 1),
            groupId: null,
            generationJobId: null,
          } as N,
        ];
      });
    } else if (job.status === "awaiting-backfill") {
      const message =
        job.error ||
        "结果已生成并暂存，待回传到节点。点节点详情里的「重试回传」，不用重新生成、不耗额度。";
      if (node.status !== "failed" || node.generationError !== message) {
        changed = true;
        next = next.map((n) =>
          n.id === node.id
            ? ({
                ...n,
                status: "failed",
                generationError: message,
                generationJobId: job.id,
                generationStartedAt: null,
              } as N)
            : n,
        );
      }
    } else if (job.status === "cancelled") {
      if (node.status === "generating") {
        changed = true;
        next = next.map((n) =>
          n.id === node.id
            ? ({
                ...n,
                status: "draft",
                generationError: "",
                generationStartedAt: null,
              } as N)
            : n,
        );
      }
    } else if (job.status === "failed") {
      if (node.status !== "failed" || node.generationError !== job.error) {
        changed = true;
        next = next.map((n) =>
          n.id === node.id
            ? ({
                ...n,
                status: "failed",
                generationError: job.error || "生成失败，再试一次。",
                generationJobId: job.id,
                generationStartedAt: null,
              } as N)
            : n,
        );
      }
    } else if (node.status !== "generating" || node.generationJobId !== job.id) {
      // queued/running: keep the node in 生成中 (also restores state after refresh).
      changed = true;
      next = next.map((n) =>
        n.id === node.id
          ? ({
              ...n,
              status: "generating",
              generationJobId: job.id,
              generationStartedAt: n.generationStartedAt ?? job.createdAt,
            } as N)
          : n,
      );
    }
  }

  // 生成配置 hub nodes mirror their downstream job's state.
  for (const job of jobs) {
    const mirrors = next.filter(
      (n) => n.type === "config" && n.id !== job.nodeId && n.generationJobId === job.id,
    );
    for (const mirror of mirrors) {
      const patch: Partial<MergeNodeLike> | null =
        job.status === "done"
          ? { status: "done", generationError: "", generationJobId: null, generationStartedAt: null }
          : job.status === "awaiting-backfill"
            ? {
                status: "failed",
                generationError:
                  job.error ||
                  "结果已生成并暂存，待回传。点下游节点详情里的「重试回传」。",
                generationStartedAt: null,
              }
            : job.status === "failed"
              ? {
                  status: "failed",
                  generationError: job.error || "生成失败，再试一次。",
                  generationStartedAt: null,
                }
              : job.status === "cancelled"
                ? { status: "draft", generationError: "", generationStartedAt: null }
                : mirror.status !== "generating"
                  ? {
                      status: "generating",
                      generationStartedAt: mirror.generationStartedAt ?? job.createdAt,
                    }
                  : null;
      if (
        patch &&
        (mirror.status !== patch.status ||
          mirror.generationError !== (patch.generationError ?? mirror.generationError))
      ) {
        changed = true;
        next = next.map((n) => (n.id === mirror.id ? ({ ...n, ...patch } as N) : n));
      }
    }
  }

  return { nodes: next, changed, finished };
}
