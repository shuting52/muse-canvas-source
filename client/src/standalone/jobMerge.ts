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
