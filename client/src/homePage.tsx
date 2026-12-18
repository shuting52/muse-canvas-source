// Home page: a simple canvas project list (not the retired mobile
// app shell — no tab bar, no assets/mine pages). Opening the space
// lands here; tapping a card enters that canvas, and the canvas's
// 返回主页 button comes back. 新建画布 creates a truly blank canvas
// server-side (zero nodes) and enters it immediately.

import { useCallback, useEffect, useRef, useState } from "react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import {
IconCanvasTab,
IconCheck,
IconFilm,
IconPencil,
IconPlus,
IconTrash,
IconX,
} from "./icons";

const FIELDS = actionFields<typeof Actions>();

export type CanvasSummary = ApiResponse<typeof api, "listCanvases">["canvases"][number];

// Last known canvas list, kept on-device so the home page paints
// real cards instantly on reopen instead of skeleton cards while
// listCanvases is in flight (stale-while-revalidate: the fresh
// list replaces it moments later, and a failed refresh keeps the
// cached cards usable rather than blanking the page).
const HOME_CACHE_KEY = "muse-canvas-home-cache-v1";

function readHomeCache(): CanvasSummary[] | null {
  try {
    const raw = localStorage.getItem(HOME_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { canvases?: unknown };
    if (!Array.isArray(parsed.canvases)) return null;
    return parsed.canvases.filter(
      (c): c is CanvasSummary =>
        typeof c === "object" &&
        c !== null &&
        typeof (c as CanvasSummary).id === "string" &&
        typeof (c as CanvasSummary).title === "string",
    );
  } catch {
    return null;
  }
}

function writeHomeCache(canvases: CanvasSummary[]): void {
  try {
    localStorage.setItem(
      HOME_CACHE_KEY,
      JSON.stringify({ at: Date.now(), canvases }),
    );
  } catch {
    /* storage unavailable: home just loads from the server */
  }
}

function formatUpdated(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const time = date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (sameDay) return `今天 ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${time}`;
  return date.toLocaleDateString("zh-CN", {
    year: date.getFullYear() === now.getFullYear() ? undefined : "numeric",
    month: "numeric",
    day: "numeric",
  });
}

export function HomePage({
  onOpenCanvas,
}: {
  onOpenCanvas: (
    canvas: CanvasSummary,
    opts?: { openPublish?: boolean },
  ) => void;
}) {
  const [canvases, setCanvases] = useState<CanvasSummary[] | null>(
    readHomeCache,
  );
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [deleting, setDeleting] = useState<CanvasSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  const [openingId, setOpeningId] = useState<string | null>(null);

  // The list request gets a per-attempt timeout and automatic
  // retries: one hung request on a flaky phone connection must not
  // leave the home page on skeleton cards forever （点不开）.
  // Attempts are short (7s) with growing backoff and the attempt
  // count is shown, so a slow open reads as recovering, not dead.
  // With a cached list on screen a failed refresh is silent: the
  // cards stay tappable and the next open tries again.
  const load = useCallback(async () => {
    setLoadError("");
    setRefreshing(true);
    let lastError: unknown = null;
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        setLoadAttempt(attempt + 1);
        if (attempt > 0) {
          await new Promise((resolve) =>
            window.setTimeout(resolve, attempt * 1200),
          );
        }
        try {
          const res = await Promise.race([
            api.listCanvases({}),
            new Promise<never>((_, reject) =>
              window.setTimeout(() => reject(new Error("加载超时")), 7000),
            ),
          ]);
          setCanvases(res.canvases);
          writeHomeCache(res.canvases);
          return;
        } catch (e) {
          lastError = e;
        }
      }
      setCanvases((current) => {
        if (!current) {
          setLoadError(
            lastError instanceof Error
              ? lastError.message
              : "画布列表没加载出来，点重试再试一次。",
          );
        }
        return current;
      });
    } finally {
      setRefreshing(false);
      setLoadAttempt(0);
    }
  }, []);

  // Keep the on-device cache in step with renames/deletes so a
  // reopen never resurrects a stale name or a deleted card.
  useEffect(() => {
    if (canvases) writeHomeCache(canvases);
  }, [canvases]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (renamingId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingId]);

  const createBlank = useCallback(async () => {
    if (creating) return;
    setCreating(true);
    setActionError("");
    try {
      const res = await api.createCanvas({});
      onOpenCanvas(res.canvas);
    } catch (e) {
      setActionError(
        e instanceof Error ? `新建画布失败：${e.message}` : "新建画布失败，再试一次。",
      );
      setCreating(false);
    }
  }, [creating, onOpenCanvas]);

  const startRename = useCallback((canvas: CanvasSummary) => {
    setRenamingId(canvas.id);
    setRenameValue(canvas.title);
    setRenameError("");
  }, []);

  const saveRename = useCallback(
    async (canvas: CanvasSummary) => {
      const title = renameValue.trim();
      if (!title) {
        setRenameError("画布名不能为空，写一个名字再保存。");
        renameInputRef.current?.focus();
        return;
      }
      if (title === canvas.title) {
        setRenamingId(null);
        return;
      }
      setRenameBusy(true);
      setRenameError("");
      try {
        const res = await api.renameCanvas({ canvasId: canvas.id, title });
        setCanvases((list) =>
          list
            ? list
                .map((item) => (item.id === canvas.id ? res.canvas : item))
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            : list,
        );
        setRenamingId(null);
      } catch (e) {
        setRenameError(
          e instanceof Error ? `改名失败：${e.message}` : "改名失败，再试一次。",
        );
      } finally {
        setRenameBusy(false);
      }
    },
    [renameValue],
  );

  const confirmDelete = useCallback(async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await api.deleteCanvas({ canvasId: deleting.id });
      setCanvases((list) =>
        list ? list.filter((item) => item.id !== deleting.id) : list,
      );
      setDeleting(null);
    } catch (e) {
      setDeleteError(
        e instanceof Error ? `删除失败：${e.message}` : "删除失败，再试一次。",
      );
    } finally {
      setDeleteBusy(false);
    }
  }, [deleteBusy, deleting]);

  return (
    <div className="h-dvh overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <div className="mx-auto w-full max-w-6xl px-4 pb-16 pt-safe-offset-6 sm:px-6">
        <header className="flex flex-wrap items-end gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-[28px] font-bold leading-tight tracking-tight sm:text-4xl">
              Muse画布大王
            </h1>
            <p className="mt-1.5 text-sm text-[var(--dim)]">
              我的画布{canvases ? ` · ${canvases.length} 个` : ""}
              {refreshing && canvases
                ? loadAttempt > 1
                  ? ` · 正在重新连接（第 ${loadAttempt} 次）…`
                  : " · 正在刷新…"
                : ""}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 max-sm:w-full">
            <button
              type="button"
              aria-label={`打开待发布中心（共 ${canvases?.reduce((sum, c) => sum + c.publishPendingCount, 0) ?? 0} 条待发）`}
              disabled={!canvases || canvases.length === 0}
              onClick={() => {
                if (!canvases || canvases.length === 0) return;
                // Jump into the canvas that actually has items
                // waiting (most recently updated first); if the
                // queue is empty everywhere, open the newest canvas
                // so the center's empty-state guide shows.
                const target =
                  canvases.find((c) => c.publishPendingCount > 0) ??
                  canvases[0];
                if (target) onOpenCanvas(target, { openPublish: true });
              }}
              className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-rose-400 px-5 py-3 text-[15px] font-semibold text-black shadow-[0_10px_28px_rgba(251,113,133,0.35)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50 max-sm:flex-1"
            >
              <IconFilm size={18} />
              待发布
              <span className="rounded-full bg-black px-2 py-0.5 text-xs font-bold leading-none text-rose-200">
                {canvases?.reduce((sum, c) => sum + c.publishPendingCount, 0) ?? 0}
              </span>
            </button>
            <button
              type="button"
              aria-label="新建空白画布"
              disabled={creating}
              onClick={() => void createBlank()}
              className="flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-full bg-white px-5 py-3 text-[15px] font-semibold text-black shadow-lg transition hover:brightness-90 active:scale-[0.98] disabled:opacity-60 max-sm:flex-1"
            >
              <IconPlus size={18} />
              {creating ? "正在新建…" : "新建画布"}
            </button>
          </div>
        </header>

        {actionError && (
          <p role="alert" className="mt-4 rounded-2xl border border-rose-300/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
            {actionError}
          </p>
        )}

        {canvases === null && !loadError && (
          <>
          <p className="mt-6 text-sm text-[var(--dim)]" role="status">
            {loadAttempt > 1
              ? `连接有点慢，正在自动重试（第 ${loadAttempt} 次）…`
              : "正在打开你的画布…"}
          </p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="正在加载画布列表">
            {[0, 1, 2].map((i) => (
              <div key={i} className="glass-soft animate-pulse rounded-[28px] border border-white/10 p-3">
                <div className="aspect-[16/10] rounded-3xl bg-white/5" />
                <div className="mt-4 h-4 w-2/3 rounded bg-white/10" />
                <div className="mt-2.5 h-3 w-1/3 rounded bg-white/5" />
              </div>
            ))}
          </div>
          </>
        )}

        {loadError && (
          <div className="glass-soft mt-8 rounded-[28px] border border-white/10 px-5 py-8 text-center">
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              画布列表没打开：{loadError}
              <br />
              你的画布和节点都还在，点下面重新加载。
            </p>
            <button
              type="button"
              aria-label="重新加载画布列表"
              onClick={() => void load()}
              className="mt-4 min-h-11 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
            >
              重新加载
            </button>
          </div>
        )}

        {canvases !== null && canvases.length === 0 && !loadError && (
          <div className="glass-soft mt-8 rounded-[28px] border border-white/10 px-5 py-12 text-center">
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-cyan-300/10 text-cyan-300">
              <IconCanvasTab size={30} />
            </span>
            <p className="mt-4 text-base font-semibold">还没有画布</p>
            <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
              点「新建画布」开一张全新空白画布，从素材、模板、角色、灵感或短剧开始创作。
            </p>
            <button
              type="button"
              aria-label="新建第一张空白画布"
              disabled={creating}
              onClick={() => void createBlank()}
              className="mt-5 inline-flex min-h-12 items-center gap-2 rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-black transition hover:brightness-90 active:scale-[0.98] disabled:opacity-60"
            >
              <IconPlus size={18} />
              {creating ? "正在新建…" : "新建画布"}
            </button>
          </div>
        )}

        {canvases !== null && canvases.length > 0 && (
          <main className="mt-7 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-label="画布列表">
            {canvases.map((canvas) => (
              <article
                key={canvas.id}
                className="glass-soft overflow-hidden rounded-[28px] border border-white/10 transition hover:border-cyan-300/30 hover:brightness-110"
              >
                <button
                  type="button"
                  aria-label={`打开画布：${canvas.title}，${canvas.nodeCount} 个节点`}
                  onClick={() => {
                    // Instant tap feedback: opening mounts the whole
                    // workspace, which can take a beat on a phone —
                    // the card must show the tap registered.
                    setOpeningId(canvas.id);
                    onOpenCanvas(canvas);
                  }}
                  className="block w-full text-left active:brightness-125"
                >
                  <span className="relative block aspect-[16/10] w-full overflow-hidden bg-[#0a101d]">
                    {canvas.thumbnailUrl ? (
                      <img
                        src={canvas.thumbnailUrl}
                        alt={`${canvas.title} 缩略图`}
                        loading="lazy"
                        decoding="async"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span
                        className="flex h-full flex-col items-center justify-center gap-2 text-cyan-300/80"
                        style={{
                          backgroundImage:
                            "radial-gradient(circle, rgba(148,197,255,0.22) 1.1px, transparent 1.3px)",
                          backgroundSize: "22px 22px",
                        }}
                      >
                        <IconCanvasTab size={34} />
                        <span className="text-xs text-[var(--dim)]">
                          {canvas.nodeCount === 0 ? "空白画布" : "暂无封面"}
                        </span>
                      </span>
                    )}
                    <span className="glass absolute bottom-3 right-3 rounded-full px-2.5 py-1 text-[11px] font-medium text-white">
                      {canvas.nodeCount} 个节点
                    </span>
                    {openingId === canvas.id && (
                      <span className="absolute inset-0 grid place-items-center bg-black/55 text-sm font-semibold text-white">
                        正在打开…
                      </span>
                    )}
                  </span>
                  <span className="block px-4 pb-1 pt-3.5">
                    <span className="block truncate text-[16px] font-semibold leading-snug">
                      {canvas.title}
                    </span>
                    <span className="mt-1 block text-xs text-[var(--dim)]">
                      {canvas.nodeCount} 个节点 · 更新于 {formatUpdated(canvas.updatedAt)}
                    </span>
                  </span>
                </button>

                <div className="px-3 pb-3 pt-1.5">
                  {renamingId === canvas.id ? (
                    <div>
                      <div className="flex items-center gap-2">
                        <input
                          ref={renameInputRef}
                          aria-label={`画布新名称：${canvas.title}`}
                          value={renameValue}
                          {...FIELDS.renameCanvas.title}
                          disabled={renameBusy}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void saveRename(canvas);
                            if (e.key === "Escape") setRenamingId(null);
                          }}
                          className="min-h-11 min-w-0 flex-1 rounded-full border border-cyan-300/35 bg-black/40 px-3.5 text-sm outline-none focus:border-cyan-300/60"
                        />
                        <button
                          type="button"
                          aria-label={`保存画布名称：${canvas.title}`}
                          disabled={renameBusy}
                          onClick={() => void saveRename(canvas)}
                          className="flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-white px-3.5 text-sm font-semibold text-black transition hover:brightness-90 disabled:opacity-60"
                        >
                          <IconCheck size={15} />
                          保存
                        </button>
                        <button
                          type="button"
                          aria-label="取消改名"
                          disabled={renameBusy}
                          onClick={() => setRenamingId(null)}
                          className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-white/10 text-[var(--dim)] transition hover:bg-white/5 hover:text-white disabled:opacity-60"
                        >
                          <IconX size={16} />
                        </button>
                      </div>
                      {renameError && (
                        <p role="alert" className="px-1.5 pt-2 text-xs leading-relaxed text-rose-300">
                          {renameError}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={`重命名画布：${canvas.title}`}
                        onClick={() => startRename(canvas)}
                        className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full border border-white/10 px-3 text-sm text-[#d8d8de] transition hover:bg-white/5 hover:text-white active:scale-[0.99]"
                      >
                        <IconPencil size={15} />
                        重命名
                      </button>
                      <button
                        type="button"
                        aria-label={`删除画布：${canvas.title}`}
                        onClick={() => {
                          setDeleting(canvas);
                          setDeleteError("");
                        }}
                        className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full border border-white/10 px-3 text-sm text-[#d8d8de] transition hover:bg-rose-500/15 hover:text-rose-200 active:scale-[0.99]"
                      >
                        <IconTrash size={15} />
                        删除
                      </button>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </main>
        )}
      </div>

      {deleting && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => { if (!deleteBusy) setDeleting(null); }}>
          <div
            className="glass-strong sheet-up w-full max-w-sm space-y-3 rounded-[28px] p-5"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={`删除画布确认：${deleting.title}`}
          >
            <h2 className="text-base font-semibold">删除这张画布？</h2>
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              「{deleting.title}」的 {deleting.nodeCount} 个节点、连线、生成记录和
              Agent 会话都会被删除，删了找不回来。其他画布不受影响。
            </p>
            {deleteError && (
              <p role="alert" className="rounded-2xl border border-rose-300/25 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">
                {deleteError}
              </p>
            )}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                aria-label="取消删除画布"
                disabled={deleteBusy}
                onClick={() => setDeleting(null)}
                className="min-h-11 flex-1 rounded-full border border-white/10 px-4 py-2.5 text-sm transition hover:bg-white/5 disabled:opacity-60"
              >
                取消
              </button>
              <button
                type="button"
                aria-label={`确认删除画布：${deleting.title}`}
                disabled={deleteBusy}
                onClick={() => void confirmDelete()}
                className="min-h-11 flex-1 rounded-full bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
              >
                {deleteBusy ? "正在删除…" : "确认删除"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
