// 导演台 / 剪辑台分工 + 画布与时间轴同屏 + 按目标时长精剪.
//
// Borrowed workflow shape (reworded, no third-party branding): the
// director desk is where shots are planned and generated on the
// canvas; the editing desk keeps a timeline docked at the bottom of
// the same screen so clips can be reviewed, trimmed to a target
// duration and composed without leaving the canvas. The dock is
// always present but defaults to a slim 36px bar on open;
// expanding defaults to a comfortable ~150px (98px read as too
// small to work in), the top-edge grip drags to resize, and
// collapsing leaves only the slim bar.
//
// Fine-cut is deterministic local math, not a model call: given the
// real clip durations (probed from the media files, falling back to
// the node duration) and a target total, it allocates each clip a
// kept length proportional to its original length, trims from the
// middle (the first clip keeps its opening hook), and writes the
// result into the compose node's existing 选段合成方案 lines, which
// the merge job already applies for real with ffmpeg.

import {
useEffect,
useRef,
useState,
type KeyboardEvent as ReactKeyboardEvent,
type PointerEvent as ReactPointerEvent,
} from "react";
import {
IconChevronDown,
IconChevronUp,
IconClapper,
IconCompose,
IconFilm,
IconLock,
} from "./icons";
import { MediaImg } from "./standalone/mediaView";

export type DeskMode = "director" | "editor";

export const DESK_MODE_KEY = "muse-canvas-desk-mode";

export function loadDeskMode(): DeskMode {
  try {
    return localStorage.getItem(DESK_MODE_KEY) === "editor"
      ? "editor"
      : "director";
  } catch {
    return "director";
  }
}

export function saveDeskMode(mode: DeskMode): void {
  try {
    localStorage.setItem(DESK_MODE_KEY, mode);
  } catch {
    /* storage unavailable: mode just resets next open */
  }
}

export type TimelineClip = {
  id: string;
  title: string;
  posterUrl: string;
  mediaUrl: string;
  // Real duration probed from the media file when available,
  // otherwise the node's planned duration.
  duration: number;
  durationProbed: boolean;
  locked: boolean;
  ready: boolean;
};

export type FineCutEdit = {
  nodeId: string;
  trimStart: number;
  trimEnd: number | null;
  transition: string;
  keep: number;
};

export type FineCutResult = {
  edits: FineCutEdit[];
  totalBefore: number;
  totalAfter: number;
  droppedTitles: string[];
  // Seconds short of the target when the clips are already shorter
  // than the target (nothing is stretched to fake the length).
  shortBy: number;
};

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Allocate `target` seconds across clips proportionally to their
 * lengths. Clips that would keep less than 0.8s are dropped (except
 * the first, which carries the hook); the kept lengths sum to the
 * target exactly (0.1s granularity) whenever the source is longer.
 */
export function fineCutPlan(
  clips: Array<{ id: string; title: string; duration: number }>,
  target: number,
): FineCutResult {
  const usable = clips.filter((clip) => clip.duration > 0);
  const totalBefore = round1(
    usable.reduce((sum, clip) => sum + clip.duration, 0),
  );
  if (!usable.length || target <= 0) {
    return {
      edits: [],
      totalBefore,
      totalAfter: 0,
      droppedTitles: [],
      shortBy: round1(Math.max(0, target - totalBefore)),
    };
  }
  if (totalBefore <= target) {
    // Already at/under target: keep every clip whole, report the gap
    // honestly instead of stretching or looping footage.
    return {
      edits: usable.map((clip) => ({
        nodeId: clip.id,
        trimStart: 0,
        trimEnd: null,
        transition: "硬切",
        keep: round1(clip.duration),
      })),
      totalBefore,
      totalAfter: totalBefore,
      droppedTitles: [],
      shortBy: round1(target - totalBefore),
    };
  }
  // Drop tail clips whose proportional share would be a blink, then
  // re-allocate over the survivors.
  let survivors = [...usable];
  const droppedTitles: string[] = [];
  for (;;) {
    const total = survivors.reduce((sum, clip) => sum + clip.duration, 0);
    const blink = survivors.findIndex(
      (clip, index) => index > 0 && (clip.duration / total) * target < 0.8,
    );
    if (blink < 0 || survivors.length <= 1) break;
    const [dropped] = survivors.splice(blink, 1);
    if (dropped) droppedTitles.push(dropped.title);
  }
  const total = survivors.reduce((sum, clip) => sum + clip.duration, 0);
  const keeps = survivors.map((clip) =>
    Math.max(0.8, round1((clip.duration / total) * target)),
  );
  // Fix rounding drift on the longest clip so the sum is exact.
  const drift = round1(target - keeps.reduce((sum, keep) => sum + keep, 0));
  if (drift !== 0 && keeps.length) {
    let longest = 0;
    keeps.forEach((keep, index) => {
      if (keep > (keeps[longest] ?? 0)) longest = index;
    });
    keeps[longest] = Math.max(0.5, round1((keeps[longest] ?? 0) + drift));
  }
  const edits = survivors.map((clip, index) => {
    const keep = Math.min(keeps[index] ?? clip.duration, clip.duration);
    // First clip keeps its opening (hook); the rest trim both ends
    // evenly so the middle — usually the action — survives.
    const trimStart =
      index === 0 ? 0 : round1(Math.max(0, (clip.duration - keep) / 2));
    const trimEnd = round1(Math.min(clip.duration, trimStart + keep));
    return {
      nodeId: clip.id,
      trimStart,
      trimEnd: trimEnd >= clip.duration - 0.05 ? null : trimEnd,
      transition: "硬切",
      keep: round1((trimEnd >= clip.duration - 0.05 ? clip.duration : trimEnd) - trimStart),
    };
  });
  return {
    edits,
    totalBefore,
    totalAfter: round1(edits.reduce((sum, edit) => sum + edit.keep, 0)),
    droppedTitles,
    shortBy: 0,
  };
}

export function formatSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0s";
  const rounded = round1(seconds);
  return Number.isInteger(rounded) ? `${rounded}s` : `${rounded.toFixed(1)}s`;
}

const SLIM_BAR_HEIGHT = 36;
const DEFAULT_EXPANDED_HEIGHT = 150;
const MIN_EXPANDED_HEIGHT = 110;
// v2: ignore heights saved under the old ~98px default.
const TIMELINE_HEIGHT_KEY = "muse-canvas-timeline-height-v2";

function clampTimelineHeight(height: number): number {
  // 自动适配： the dock never takes more than ~42% of the screen
  // height, so a phone in landscape (or a short window) keeps the
  // canvas usable above it instead of the dock eating half the
  // screen.
  const max =
    typeof window !== "undefined"
      ? Math.max(MIN_EXPANDED_HEIGHT, Math.min(320, window.innerHeight * 0.42))
      : 320;
  return Math.round(Math.max(MIN_EXPANDED_HEIGHT, Math.min(max, height)));
}

function loadTimelineHeight(): number {
  try {
    const saved = Number(localStorage.getItem(TIMELINE_HEIGHT_KEY));
    if (Number.isFinite(saved) && saved > 0) return clampTimelineHeight(saved);
  } catch {
    /* storage unavailable: default height */
  }
  return clampTimelineHeight(DEFAULT_EXPANDED_HEIGHT);
}

function saveTimelineHeight(height: number): void {
  try {
    localStorage.setItem(TIMELINE_HEIGHT_KEY, String(height));
  } catch {
    /* storage unavailable: height just resets next open */
  }
}

const TARGET_PRESETS = [15, 30, 60, 90];

/**
 * Bottom timeline dock: canvas stays visible above it. Collapsed it
 * is one slim 36px bar （片段数/总时长/展开） — that is also the
 * default on open, even on the editing desk, so the canvas keeps
 * the screen. Expanded it defaults to ~150px: one header row with
 * comfortable buttons, a ruler, readable clip blocks and a one-line
 * fine-cut preview (two lines when dragged taller). The grip on the top edge drags
 * to resize (persisted per device); dragging a collapsed bar up
 * expands it, dragging an expanded dock far down folds it back to
 * the slim bar.
 */
export function TimelineDock({
  mode,
  open,
  clips,
  sourceLabel,
  composeTitle,
  targetSeconds,
  onTargetChange,
  onOpenChange,
  onSwitchMode,
  onSelectClip,
  onFineCut,
  onCompose,
}: {
  mode: DeskMode;
  open: boolean;
  clips: TimelineClip[];
  sourceLabel: string;
  composeTitle: string | null;
  targetSeconds: number;
  onTargetChange: (seconds: number) => void;
  onOpenChange: (open: boolean) => void;
  onSwitchMode: (mode: DeskMode) => void;
  onSelectClip: (clipId: string) => void;
  onFineCut: () => void;
  onCompose: () => void;
}) {
  const total = clips.reduce((sum, clip) => sum + clip.duration, 0);
  const readyCount = clips.filter((clip) => clip.ready).length;
  const preview =
    clips.length && targetSeconds > 0
      ? fineCutPlan(clips, targetSeconds)
      : null;
  const previewText = preview
    ? preview.shortBy > 0
      ? `片段总长 ${formatSeconds(preview.totalBefore)}，比目标 ${targetSeconds}s 还差 ${formatSeconds(preview.shortBy)}：精剪整段保留、不拉伸凑时长，要补时长就再加镜头。时长带「（估）」的是按节点时长估算。`
      : `精剪预览：${formatSeconds(preview.totalBefore)} → ${formatSeconds(preview.totalAfter)}，等比裁剪（首段留开头钩子，其余裁两头）${preview.droppedTitles.length ? `，舍弃 ${preview.droppedTitles.length} 段过短片段` : ""}。点「按 ${targetSeconds}s 精剪」写入${composeTitle ? `「${composeTitle}」` : "合成节点"}。`
    : "输入目标时长后这里预览精剪结果。时长带「（估）」的是按节点时长估算。";

  const [expandedHeight, setExpandedHeight] = useState(loadTimelineHeight);
  // Rotation / window resize: re-clamp to the new screen height so
  // the dock shrinks back instead of covering the canvas.
  useEffect(() => {
    const onResize = () =>
      setExpandedHeight((h) => clampTimelineHeight(h));
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
    };
  }, []);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{
    startY: number;
    startHeight: number;
    wasOpen: boolean;
    rawHeight: number;
  } | null>(null);

  const applyHeight = (height: number) => {
    const next = clampTimelineHeight(height);
    setExpandedHeight(next);
    saveTimelineHeight(next);
    return next;
  };

  const onHandlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startY: e.clientY,
      startHeight: open ? expandedHeight : DEFAULT_EXPANDED_HEIGHT,
      wasOpen: open,
      rawHeight: open ? expandedHeight : DEFAULT_EXPANDED_HEIGHT,
    };
    setDragging(true);
  };
  const onHandlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dy = drag.startY - e.clientY;
    drag.rawHeight = drag.startHeight + dy;
    if (!drag.wasOpen) {
      // Dragging the slim bar up expands the dock.
      if (dy > 10) {
        onOpenChange(true);
        setExpandedHeight(clampTimelineHeight(drag.rawHeight));
      }
      return;
    }
    setExpandedHeight(clampTimelineHeight(drag.rawHeight));
  };
  const onHandlePointerUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    if (!drag) return;
    // Dragged well below the minimum: fold back to the slim bar.
    if (drag.wasOpen && drag.rawHeight < MIN_EXPANDED_HEIGHT - 28) {
      onOpenChange(false);
      return;
    }
    applyHeight(drag.rawHeight);
  };
  const onHandleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) onOpenChange(true);
      else applyHeight(expandedHeight + 16);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (open && expandedHeight <= MIN_EXPANDED_HEIGHT + 8) onOpenChange(false);
      else if (open) applyHeight(expandedHeight - 16);
    } else if (e.key === "Home") {
      e.preventDefault();
      applyHeight(DEFAULT_EXPANDED_HEIGHT);
    }
  };

  return (
    <section
      aria-label="时间轴"
      style={{ height: open ? expandedHeight : SLIM_BAR_HEIGHT }}
      className={`glass-strong absolute bottom-safe-offset-3 left-[64px] right-2 z-20 flex flex-col overflow-hidden rounded-[18px] max-sm:left-2 max-sm:right-2 sm:right-3 ${
        dragging ? "" : "transition-[height] duration-200 ease-out"
      }`}
    >
      {/* Drag grip: resize the expanded dock, pull the slim bar up
          to expand, push down past the minimum to fold away. */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="拖拽调整剪辑台高度"
        aria-orientation="vertical"
        aria-valuemin={MIN_EXPANDED_HEIGHT}
        aria-valuemax={320}
        aria-valuenow={open ? expandedHeight : SLIM_BAR_HEIGHT}
        title={open ? "拖拽调高 · 向下拖到底收起" : "向上拖展开剪辑台"}
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
        onPointerCancel={onHandlePointerUp}
        onKeyDown={onHandleKeyDown}
        className="absolute left-1/2 top-0 z-10 grid h-4 w-28 -translate-x-1/2 cursor-ns-resize touch-none place-items-start justify-center outline-none focus-visible:ring-1 focus-visible:ring-cyan-300/60"
      >
        <span
          className={`mt-1 h-1 w-10 rounded-full transition ${
            dragging ? "bg-cyan-300/80" : "bg-white/30"
          }`}
        />
      </div>

      <div className={`no-scrollbar flex shrink-0 flex-nowrap items-center gap-1.5 overflow-x-auto px-2.5 ${open ? "h-11" : "h-9"}`}>
        <span className="flex shrink-0 items-center gap-1 text-[13px] font-semibold">
          <span className={mode === "editor" ? "text-cyan-300" : "text-rose-300"}>
            {mode === "editor" ? <IconCompose size={15} /> : <IconClapper size={15} />}
          </span>
          <span className="hidden min-[480px]:inline">
            {mode === "editor" ? "剪辑台" : "导演台"}
          </span>
          <span className="hidden font-normal text-[var(--dim)] sm:inline">· 时间轴</span>
        </span>
        <span
          className={`min-w-0 truncate text-xs text-[var(--dim)] ${
            open ? "hidden sm:block" : ""
          }`}
        >
          {clips.length ? (
            <>
              {clips.length}段（{readyCount}已生成）·{formatSeconds(total)}
              <span className="hidden lg:inline"> · {sourceLabel}</span>
            </>
          ) : (
            "还没有视频片段"
          )}
        </span>
        <span className="min-w-1 flex-1" />
        {open && clips.length > 0 && (
          <>
            <label className="flex shrink-0 items-center gap-1 text-xs text-[var(--dim)]">
              目标
              <input
                type="number"
                min={3}
                max={600}
                step={1}
                aria-label="目标成片时长（秒）"
                value={targetSeconds || ""}
                onChange={(e) =>
                  onTargetChange(
                    Math.max(0, Math.min(600, Number(e.target.value) || 0)),
                  )
                }
                className="h-8 min-h-8 w-14 rounded-full border border-white/10 bg-black/40 px-1.5 text-center text-[13px] text-[var(--text)] outline-none focus:border-cyan-300/40"
              />
              秒
            </label>
            <span className="hidden shrink-0 items-center gap-1 xl:flex" role="group" aria-label="目标时长快捷档位">
              {TARGET_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-label={`目标时长设为 ${preset} 秒`}
                  aria-pressed={targetSeconds === preset}
                  onClick={() => onTargetChange(preset)}
                  className={`h-8 min-h-8 rounded-full px-2.5 text-xs transition ${
                    targetSeconds === preset
                      ? "bg-cyan-300 font-semibold text-[#04121d]"
                      : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                  }`}
                >
                  {preset}s
                </button>
              ))}
            </span>
            <button
              type="button"
              aria-label={`按目标时长 ${targetSeconds} 秒精剪：自动算每段裁剪并写进合成方案`}
              onClick={onFineCut}
              className="flex h-8 min-h-8 shrink-0 items-center rounded-full bg-cyan-300 px-3 text-xs font-semibold text-[#04121d] transition hover:brightness-110 active:scale-[0.98]"
            >
              按 {targetSeconds || "—"}s 精剪
            </button>
            <button
              type="button"
              aria-label={
                composeTitle
                  ? `按精剪方案合成成片到「${composeTitle}」`
                  : "按精剪方案新建合成节点并合成成片"
              }
              onClick={onCompose}
              className="flex h-8 min-h-8 shrink-0 items-center gap-1 rounded-full bg-white px-3 text-xs font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
            >
              <IconFilm size={20} /> 合成成片
            </button>
          </>
        )}
        <span className="flex shrink-0 items-center gap-0.5 rounded-full bg-white/6 p-0.5" role="group" aria-label="导演台剪辑台切换">
          {(
            [
              { value: "director", label: "导演台" },
              { value: "editor", label: "剪辑台" },
            ] as Array<{ value: DeskMode; label: string }>
          ).map((item) => (
            <button
              key={item.value}
              type="button"
              aria-label={`时间轴切换到${item.label}`}
              aria-pressed={mode === item.value}
              onClick={() => onSwitchMode(item.value)}
              className={`whitespace-nowrap rounded-full px-2.5 text-xs transition ${open ? "h-7 min-h-7" : "h-6 min-h-6"} ${
                mode === item.value
                  ? item.value === "editor"
                    ? "bg-cyan-300 font-semibold text-[#04121d]"
                    : "bg-rose-300 font-semibold text-[#2b0a12]"
                  : "text-[#c9c9d1] hover:bg-white/10 hover:text-white"
              }`}
            >
              {item.label}
            </button>
          ))}
        </span>
        <button
          type="button"
          aria-label={open ? "收起时间轴" : "展开时间轴"}
          aria-expanded={open}
          onClick={() => onOpenChange(!open)}
          className={`flex shrink-0 items-center gap-0.5 rounded-full bg-white/6 px-2.5 text-xs text-[#d8d8de] transition hover:bg-white/10 hover:text-white ${open ? "h-8 min-h-8" : "h-7 min-h-7"}`}
        >
          {open ? <IconChevronDown size={14} /> : <IconChevronUp size={14} />}
          {open ? "收起" : "展开"}
        </button>
      </div>

      {open && (
        <div className="flex min-h-0 flex-1 flex-col px-2.5 pb-2">
          {clips.length === 0 ? (
            <p className="flex min-h-0 flex-1 items-center overflow-hidden rounded-xl border border-dashed border-white/15 px-3 py-2 text-[13px] leading-relaxed text-[var(--dim)]">
              画布里生成/上传的视频镜头会自动排到这里。输入目标时长点「精剪」，每段裁多少自动算好写进合成方案，再点「合成成片」拼出来。
            </p>
          ) : (
            <>
              {/* Ruler: 5s ticks across the total duration. */}
              <div className="relative h-4 shrink-0" aria-hidden="true">
                {Array.from(
                  { length: Math.floor(total / 5) + 1 },
                  (_, i) => i * 5,
                ).map((tick) => (
                  <span
                    key={tick}
                    className="absolute top-0.5 -translate-x-1/2 text-[10px] leading-none text-[var(--dim)]"
                    style={{ left: `${total > 0 ? (tick / total) * 100 : 0}%` }}
                  >
                    {tick}s
                  </span>
                ))}
              </div>
              <div
                className="no-scrollbar flex min-h-0 flex-1 gap-1.5 overflow-x-auto"
                role="list"
                aria-label="时间轴片段"
              >
                {clips.map((clip, index) => {
                  const widthPct =
                    total > 0 ? Math.max(7, (clip.duration / total) * 100) : 12;
                  const planned = preview?.edits.find(
                    (edit) => edit.nodeId === clip.id,
                  );
                  const dropped = preview
                    ? !planned && preview.droppedTitles.includes(clip.title)
                    : false;
                  return (
                    <button
                      key={clip.id}
                      type="button"
                      role="listitem"
                      aria-label={`片段 ${index + 1}「${clip.title}」${formatSeconds(clip.duration)}${clip.ready ? "" : "，待生成"}${clip.locked ? "，已锁定" : ""}，点击在画布定位`}
                      onClick={() => onSelectClip(clip.id)}
                      className={`relative h-full min-h-0 shrink-0 overflow-hidden rounded-lg border text-left transition hover:brightness-125 ${
                        dropped
                          ? "border-rose-400/50 opacity-55"
                          : "border-white/12"
                      }`}
                      style={{ width: `max(92px, ${widthPct}%)` }}
                    >
                      {clip.posterUrl ? (
                        <MediaImg
                          src={clip.posterUrl}
                          alt=""
                          loading="lazy"
                          className="absolute inset-0 h-full w-full object-cover"
                        />
                      ) : (
                        <span className="absolute inset-0 grid place-items-center bg-[radial-gradient(120%_120%_at_50%_0%,#1d2b3f_0%,#0d1420_72%)] text-cyan-300/70">
                          <IconFilm size={20} />
                        </span>
                      )}
                      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 pb-1.5 pt-5">
                        <span className="block truncate text-xs font-medium leading-tight text-white">
                          {index + 1}. {clip.title}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] leading-tight text-white/75">
                          {formatSeconds(clip.duration)}
                          {clip.durationProbed ? "" : "（估）"}
                          {planned && planned.keep < clip.duration - 0.05
                            ? ` → 留 ${formatSeconds(planned.keep)}`
                            : ""}
                          {dropped ? " · 精剪将舍弃" : ""}
                          {!clip.ready ? " · 待生成" : ""}
                        </span>
                      </span>
                      {clip.locked && (
                        <span
                          className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-amber-300 text-[#3a2703]"
                          title="已锁定：不会被重做/删除/移动"
                        >
                          <IconLock size={11} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <p
                title={previewText}
                className={`mt-1 shrink-0 text-[11px] leading-4 text-[var(--dim)] ${
                  expandedHeight >= 170 ? "line-clamp-2" : "truncate"
                }`}
              >
                {previewText}
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
