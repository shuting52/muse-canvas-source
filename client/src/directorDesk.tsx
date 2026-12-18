// 导演台 / 剪辑台分工 + 画布与时间轴同屏 + 按目标时长精剪.
//
// Borrowed workflow shape (reworded, no third-party branding): the
// director desk is where shots are planned and generated on the
// canvas; the editing desk keeps a timeline docked at the bottom of
// the same screen so clips can be reviewed, trimmed to a target
// duration and composed without leaving the canvas. The dock is
// always present (collapsed to a slim bar on the director desk,
// expanded on the editing desk) and can be folded away manually.
//
// Fine-cut is deterministic local math, not a model call: given the
// real clip durations (probed from the media files, falling back to
// the node duration) and a target total, it allocates each clip a
// kept length proportional to its original length, trims from the
// middle (the first clip keeps its opening hook), and writes the
// result into the compose node's existing 选段合成方案 lines, which
// the merge job already applies for real with ffmpeg.

import {
  IconChevronDown,
  IconChevronUp,
  IconClapper,
  IconCompose,
  IconFilm,
  IconLock,
} from "./icons";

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

const TARGET_PRESETS = [15, 30, 60, 90];

/**
 * Bottom timeline dock: canvas stays visible above it. Collapsed it
 * is one slim bar （片段数/总时长/展开）; expanded it shows the ruler,
 * proportional clip blocks (click to locate on canvas), the target
 * duration fine-cut controls and compose.
 */
export function TimelineDock({
  mode,
  open,
  clips,
  sourceLabel,
  composeTitle,
  targetSeconds,
  onTargetChange,
  onToggleOpen,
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
  onToggleOpen: () => void;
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

  return (
    <section
      aria-label="时间轴"
      className="glass-strong absolute bottom-safe-offset-3 left-[64px] right-2 z-20 rounded-[24px] sm:right-3"
    >
      <div className="flex min-h-11 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5">
        <span className="flex items-center gap-1.5 text-[13px] font-semibold">
          <span className={mode === "editor" ? "text-cyan-300" : "text-rose-300"}>
            {mode === "editor" ? <IconCompose size={15} /> : <IconClapper size={15} />}
          </span>
          {mode === "editor" ? "剪辑台 · 时间轴" : "导演台 · 时间轴"}
        </span>
        <span className="text-xs text-[var(--dim)]">
          {clips.length
            ? `${clips.length} 个片段（${readyCount} 个已生成）· 共 ${formatSeconds(total)} · ${sourceLabel}`
            : "还没有视频片段：生成或上传视频镜头后，这里按顺序排成时间轴"}
        </span>
        <span className="flex-1" />
        {open && clips.length > 0 && (
          <>
            <label className="flex items-center gap-1 text-xs text-[var(--dim)]">
              目标时长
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
                className="min-h-9 w-[4.5rem] rounded-full border border-white/10 bg-black/40 px-2 py-1 text-center text-[13px] text-[var(--text)] outline-none focus:border-cyan-300/40"
              />
              秒
            </label>
            <span className="hidden items-center gap-1 md:flex" role="group" aria-label="目标时长快捷档位">
              {TARGET_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-label={`目标时长设为 ${preset} 秒`}
                  aria-pressed={targetSeconds === preset}
                  onClick={() => onTargetChange(preset)}
                  className={`min-h-9 rounded-full px-2.5 py-1 text-xs transition ${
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
              className="flex min-h-9 items-center gap-1 rounded-full bg-cyan-300 px-3.5 py-1.5 text-[13px] font-semibold text-[#04121d] transition hover:brightness-110 active:scale-[0.98]"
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
              className="flex min-h-9 items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-[13px] font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
            >
              <IconFilm size={14} /> 合成成片
            </button>
          </>
        )}
        <span className="flex items-center gap-0.5 rounded-full bg-white/6 p-0.5" role="group" aria-label="导演台剪辑台切换">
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
              className={`min-h-8 whitespace-nowrap rounded-full px-2.5 py-1 text-xs transition ${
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
          onClick={onToggleOpen}
          className="flex min-h-9 items-center gap-1 rounded-full bg-white/6 px-3 py-1.5 text-[13px] text-[#d8d8de] transition hover:bg-white/10 hover:text-white"
        >
          {open ? <IconChevronDown size={14} /> : <IconChevronUp size={14} />}
          {open ? "收起" : "展开"}
        </button>
      </div>

      {open && (
        <div className="px-3 pb-3">
          {clips.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-white/15 px-3.5 py-3 text-xs leading-relaxed text-[var(--dim)]">
              时间轴和画布同屏：上面画布里生成/上传的视频镜头会自动排到这里（连入合成节点或编成序列的按那个顺序）。
              在剪辑台输入目标时长点「精剪」，每段裁多少会自动算好写进合成方案，再点「合成成片」拼出来。
            </p>
          ) : (
            <>
              {/* Ruler: 5s ticks across the total duration. */}
              <div className="relative mb-1 h-4" aria-hidden="true">
                {Array.from(
                  { length: Math.floor(total / 5) + 1 },
                  (_, i) => i * 5,
                ).map((tick) => (
                  <span
                    key={tick}
                    className="absolute top-0 -translate-x-1/2 text-[10px] leading-none text-[var(--dim)]"
                    style={{ left: `${total > 0 ? (tick / total) * 100 : 0}%` }}
                  >
                    {tick}s
                  </span>
                ))}
              </div>
              <div
                className="flex gap-1 overflow-x-auto pb-1 no-scrollbar"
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
                      className={`relative h-[68px] shrink-0 overflow-hidden rounded-xl border text-left transition hover:brightness-125 ${
                        dropped
                          ? "border-rose-400/50 opacity-55"
                          : "border-white/12"
                      }`}
                      style={{ width: `max(76px, ${widthPct}%)` }}
                    >
                      {clip.posterUrl ? (
                        <img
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
                      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-1.5 pb-1 pt-4">
                        <span className="block truncate text-[11px] font-medium leading-tight text-white">
                          {index + 1}. {clip.title}
                        </span>
                        <span className="block text-[10px] leading-tight text-white/75">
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
                          className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-amber-300 text-[#3a2703]"
                          title="已锁定：不会被重做/删除/移动"
                        >
                          <IconLock size={11} />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--dim)]">
                {preview
                  ? preview.shortBy > 0
                    ? `片段总长 ${formatSeconds(preview.totalBefore)}，比目标 ${targetSeconds}s 还差 ${formatSeconds(preview.shortBy)}：精剪会整段保留、不拉伸凑时长，要补时长就再加镜头。`
                    : `精剪预览：${formatSeconds(preview.totalBefore)} → ${formatSeconds(preview.totalAfter)}，按各段长度等比裁剪（首段保留开头钩子，其余裁两头留中间）${preview.droppedTitles.length ? `，舍弃 ${preview.droppedTitles.length} 段过短片段` : ""}。点「按 ${targetSeconds}s 精剪」把方案写进${composeTitle ? `「${composeTitle}」` : "合成节点"}，合成时照方案拼。`
                  : "输入目标时长后这里预览精剪结果。"}
                时长带「（估）」的是还没探到文件真实时长、按节点时长估算。
              </p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
