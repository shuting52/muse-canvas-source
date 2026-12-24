// Native Canvas 「视频复刻」 engine (v0.14.3, upgraded v0.14.12).
//
// v0.14.12 3-in-1 powerhouse:
//   • 自动拆镜（逐帧亮度 + 颜色直方图差分）→ 每镜首帧缩略图 / 时长 /
//     自动生成的机位 · 动作 · 构图提示词 / 仅重做这一段 / 锁定不重跑 /
//     合并 / 拆分 / 微调切点。
//   • 参考库（POSE & CHARACTER Atlas）联动：角色卡 / 服装 / 姿势（含 Depth）/ 人像。
//   • 热舞卡点：Web Audio decodeAudioData 能量包络 onset → BPM / 拍点 / 重拍坠落；
//     节奏卡点模式 + 锁脸一致性强化 + 多段首尾衔接。
//
// Pure browser <video> + <canvas> analyzer + prompt builder — zero server,
// zero ffmpeg on Android. Fuses the measured engineering methodology from:
//   • https://github.com/Jasper1277/muse-video-replica (MIT):
//     4-step workflow, measured specs, 10% composition coordinate grid,
//     5 abstract→concrete translations, 3 templates (微生理档 / 强动词档 /
//     干净首帧), 5 hard Muse pitfalls, targeted 1–2 segment rework (定向返工).
//   • shuting52/shuting-muse-skills → skills/local-lapian (拉片 1:1 逐镜头拆解)
//     and skills/local-dance-video-ref2v (参考舞动作复刻).
//
// The analyzer measures width/height/aspect ratio, exact duration, estimated
// cut points (sampled frame-diff histogram / luma delta), audio presence and
// beat peaks (Web Audio decode when a local file is provided), extracts
// keyframes with a crisp 10% composition coordinate grid overlay, and a
// 4×3 contact sheet. The prompt builder turns those measurements into
// copyable, structured Muse Video 2 prompts.

export type ReplicaMode = "micro" | "strong" | "lapian";

export type ReplicaIssue =
  | "push-in"
  | "face-drift"
  | "limb-glitch"
  | "rhythm"
  | "lighting";

export type ReplicaKeyframe = {
  /** Seconds in the source video. */
  time: number;
  /** Plain keyframe (no grid). */
  dataUrl: string;
  /** Same frame with a 10% composition coordinate grid overlay. */
  gridDataUrl: string;
};

export type ReplicaSegment = {
  index: number;
  start: number;
  end: number;
  duration: number;
  /** v0.14.12: 1-based shot number this generation segment belongs to. */
  shot?: number;
  /** v0.14.12: 锁定不重跑 — full-auto build preserves the original shot. */
  locked?: boolean;
};

/** v0.14.12: auto-generated per-shot camera / action / composition prompt. */
export type ReplicaShotPrompt = {
  camera: string;
  action: string;
  composition: string;
  /** Combined Chinese prompt for the shot timeline card. */
  text: string;
};

/** v0.14.12: one detected shot (scene cut → cut) with its first-frame thumb. */
export type ReplicaShot = ReplicaSegment & {
  index: number;
  /** First frame of the shot (plain JPEG data URL, ~96px wide). */
  thumbDataUrl: string;
  /** Same first frame with the 10% composition grid overlay. */
  gridThumbUrl: string;
  prompt: ReplicaShotPrompt;
  /** Average frame-diff motion index inside the shot (0 = static). */
  motion: number;
  /** Average luminance 0–1 inside the shot. */
  brightness: number;
  /** Luminance centroid (0–1) of the first frame — subject placement. */
  centroidX?: number;
  centroidY?: number;
};

export type ReplicaAnalysis = {
  fileName: string;
  width: number;
  height: number;
  /** Normalised ratio such as "9:16", "16:9", "3:4", "1:1". */
  aspectRatio: string;
  /** Human label, e.g. "9:16 竖屏". */
  aspectLabel: string;
  duration: number;
  cuts: number[];
  segments: ReplicaSegment[];
  /** v0.14.12: detected shots (scene cuts) with first-frame thumbs + prompts. */
  shots: ReplicaShot[];
  /** true/false when measured; null when the browser could not tell. */
  hasAudio: boolean | null;
  /** Seconds of detected beat/energy peaks (empty when unavailable). */
  audioPeaks: number[];
  /** v0.14.12: beat grid timestamps (seconds) consistent with audioBpm. */
  audioBeats: number[];
  /** v0.14.12: key drop markers (seconds) — strongest energy rises. */
  audioDrops: number[];
  /** Estimated BPM from beat peaks (null when not measurable). */
  audioBpm: number | null;
  keyframes: ReplicaKeyframe[];
  contactSheetDataUrl: string;
  warnings: string[];
  sourceKind: "file" | "url";
};

/** v0.14.12: reference-library pick attached to 视频复刻. */
export type ReplicaReferenceInfo = {
  source: "face" | "atlas";
  kindLabel?: string;
  title?: string;
  prompt?: string;
};

/** v0.14.12: 热舞卡点 / 锁脸防崩 / 首尾衔接 toggles. */
export type ReplicaFlags = {
  beatSync?: boolean;
  faceLock?: boolean;
  continuity?: boolean;
};

export type ReplicaPromptInput = {
  mode: ReplicaMode;
  analysis: ReplicaAnalysis;
  faceSwap?: boolean;
  faceRefName?: string;
  note?: string;
  /** v0.14.12: edited generation segments (from the shot timeline). */
  segments?: ReplicaSegment[];
  flags?: ReplicaFlags;
  reference?: ReplicaReferenceInfo | null;
  /** v0.14.12: only redo this shot (1-based); others are preserved. */
  reworkOnlyShot?: number | null;
};

export type ReplicaPromptPack = {
  mode: ReplicaMode;
  overview: string;
  cleanFirstFramePrompt: string;
  planA: string;
  planB: string;
  /** Per-segment prompts (each ≤ 10s) — far easier to paste into Muse. */
  planASegments: string[];
  planBSegments: string[];
  /** v0.14.12: effective generation segments (shot timeline edits). */
  segments: ReplicaSegment[];
  lapianTable: string;
  pitfalls: string[];
  checklist: string[];
  fullText: string;
};

export type ReplicaReworkInput = {
  issue: ReplicaIssue;
  timeRange: string;
  mode: ReplicaMode;
  analysis: ReplicaAnalysis;
  previousPrompt?: string;
  faceSwap?: boolean;
};

export type ReplicaReworkResult = {
  issue: ReplicaIssue;
  issueLabel: string;
  diagnosis: string;
  changeNote: string;
  patch: string;
  fullPrompt: string;
};

// --------------------------------------------------------------- constants

export const REPLICA_MODE_META: Record<
  ReplicaMode,
  { label: string; subtitle: string; emoji: string; words: string }
> = {
  micro: {
    label: "微生理档",
    subtitle: "近景自拍 · 微表情",
    emoji: "🫧",
    words: "1,200–3,500 字 · 单条 ≤10 秒",
  },
  strong: {
    label: "强动词档",
    subtitle: "全身舞 · 变装 · 多镜快切",
    emoji: "💃",
    words: "500–1,200 字/段 · 超 10 秒拆段",
  },
  lapian: {
    label: "拉片逐镜复刻",
    subtitle: "逐镜头拆解 · 时间轴 1:1",
    emoji: "🎞️",
    words: "逐镜头 SH01/SH02… · 每条自包含",
  },
};

export const REPLICA_ISSUE_META: Record<
  ReplicaIssue,
  { label: string; hint: string; diagnosis: string; patch: string; changeNote: string }
> = {
  "push-in": {
    label: "第 N 秒镜头乱推",
    hint: "机位位移 / 数字变焦",
    diagnosis: "构图坐标或机位没写死，模型按默认电影运镜自动推进。",
    patch:
      "【机位与景别锁定】全程固定机位（或严格按原片实测位移），禁止数字变焦、禁止自动推拉、禁止切镜；把头顶与双眼连线坐标写死，并把时间轴里的「推进 / 拉近 / 运镜跟随」等动词全部删掉。",
    changeNote: "只改【开场构图与机位】/【镜头与剪辑逻辑】一段：删运镜动词，补固定机位与坐标锁定。",
  },
  "face-drift": {
    label: "脸型漂移",
    hint: "换脸 / 中途变脸",
    diagnosis: "人物骨相与恒定锚点权重不足，或参考帧被脸部微纹理分散注意力。",
    patch:
      "【人物骨相、肤质与恒定锚点】脸型、眼型、鼻梁、唇形全程严格锁定同一人；保留真实毛孔与暗部轻噪点、禁塑料磨皮；恒定锚点写全 2–3 个（如左肩细黑肩带、右颊小痣、锁骨链）；负面清单加「禁止换脸、五官比例漂移、蜡像皮肤」。",
    changeNote: "只改【人物骨相、肤质与恒定锚点】+ 负面清单两处，其余时间轴原样保留。",
  },
  "limb-glitch": {
    label: "手脚穿模",
    hint: "多手指 / 肢体穿模 / 道具瞬移",
    diagnosis: "高能量动作叠加小道具或镜面背景，触发 Muse 物理短板。",
    patch:
      "【肢体与道具】手部解剖结构精准、五指自然、禁多手指与肢体穿模；删掉手中零碎小包/小道具与大镜面背景；脚底不打滑、不裁头脚；旋转裙摆写死同色安全裤；复杂手指交互简化为大轮廓肢体动作。",
    changeNote: "只改动作时间轴中的道具/肢体描述 + 负面清单；必要时删掉触发短板的小道具。",
  },
  rhythm: {
    label: "节奏对不上",
    hint: "卡点错位 / 动作被快进吞掉",
    diagnosis: "时间轴没按真实秒数写，或超过 10 秒未拆段导致模型硬快进。",
    patch:
      "【分段节拍时间轴】按实测切点与节拍重写该段为真实秒数（不写「大约」「快一点」），删除慢动作与倍速漂移；超过 10 秒就在原片切点拆段，每段 ≤10.0 秒；第 2 段起沿用上一段末帧接续；「主体与穿搭锁定」段落逐字复用。",
    changeNote: "只重写受影响时间段的时间轴，其他段落不动。",
  },
  lighting: {
    label: "光影跑偏",
    hint: "影棚感 / 高光过曝 / 磨皮塑料",
    diagnosis: "主光方向、色温或画质缺陷层缺失，模型默认补成影棚布光。",
    patch:
      "【场景、光线与真实画质缺陷】重写主光方向、色温与阴影落点（如单侧柔窗光、3200K 暖黄床头灯）；写明手机高感颗粒与快动作轻动态拖影；负面清单加「禁 HDR 锐化、禁影棚精修、禁磨皮塑料」。",
    changeNote: "只改【场景、光线与真实画质缺陷】一段 + 负面清单，动作时间轴原样保留。",
  },
};

/** 5 组抽象词 → 可执行指令（Jasper1277/muse-video-replica, MIT）。 */
export const ABSTRACT_TRANSLATIONS: Array<{ abstract: string; concrete: string }> = [
  {
    abstract: "高级感 / 电影级画质",
    concrete: "35mm 景深衰减、单侧柔窗光、中性略冷白平衡、暗部保留细节与轻微高感颗粒",
  },
  {
    abstract: "氛围感十足 / 唯美动人",
    concrete: "黄昏蓝灰窗光叠加 3200K 暖黄床头灯、晚风带起颊边两缕碎发、背景散景光斑",
  },
  {
    abstract: "绝美 / 精致五官 / 网红脸",
    concrete: "柔和鹅蛋脸、横向舒展杏眼配自然卧蚕、浅窄双眼皮、直窄鼻梁与浅珊瑚粉薄唇",
  },
  {
    abstract: "动作流畅 / 张力很强",
    concrete: "实时 1 倍速无慢放、跨步重心落地、干脆顿点接 180 度转身甩发、快动作带轻微动态拖影",
  },
  {
    abstract: "超写实 8K / 真实感强",
    concrete: "手机前置直出质感、720p 轻微压缩感、鼻翼可见微毛孔、轻微手持呼吸漂移，禁 HDR 锐化",
  },
];

/** Muse 的 5 个工程硬坑 + 4 类硬复刻片子（来源同 SKILL.md）。 */
export const MUSE_PITFALLS: string[] = [
  "硬坑 1 · 参考图文件名含中文会触发上游 HTTP 400：首帧文件名一律纯英文/数字/下划线（如 v01_first_frame.png），上传顺序图在前、文在后。",
  "硬坑 2 · 单条时长硬顶 10 秒：超过 10 秒必须拆段（优先切在原片切点），每段 ≤10.0 秒；第 2 段起用上一段末帧接续；主体与穿搭锁定段逐字复用。",
  "硬坑 3 · 原生带声但不能传原曲：必须显式写声音层（安静片也要写底噪、呼吸声、无配乐）；版权热歌改用同 BPM 纯节拍，成片后期再贴原声。",
  "硬坑 4 · 原生画质上限 720p / 24fps：不要堆 4K 60fps 画质词，动作节奏照真实秒数写，清晰度后期再超分。",
  "硬坑 5 · 剧烈动作配小包和拐角镜：高能量舞蹈复刻主动删掉手提小包、避开大镜子墙面；旋转短裙写死同色安全裤。",
  "慎用 · 大段中文普通话口播/对白：改闭口微表情或轻动口型无声出片，后期另配。",
  "慎用 · 超 20 秒复杂多人群舞长镜：拆成 6–10 秒高光切片，或用切镜节奏掩盖接缝。",
  "慎用 · 大镜面反射 + 复杂手部近景魔术：避开大镜子背景，复杂手指交互简化成大轮廓肢体。",
  "慎用 · 要求原生 4K 60fps 的商用成片：原生只有 720p/24fps，高规格商用另选实拍或高分模型。",
];

export const REPLICA_CHECKLIST: string[] = [
  "无「高级感 / 绝美 / 电影级画质 / 氛围感拉满」这类空词（全部翻成光影、镜头、物理指令）。",
  "时间轴从 0.00 秒连续覆盖到本段结束，没有空档。",
  "每个坐标、秒数、BPM 都有测量来源（10% 网格 / 实测时长 / 切点）。",
  "声音层明确写了（安静片也要写底噪、呼吸、无配乐）。",
  "负面清单写全（换脸、五官漂移、多手指、穿模、切镜、数字变焦、水印、文字、Logo）。",
  "左右方位统一写「以观看者视角为准」。",
  "多段之间「主体与穿搭锁定」段落逐字一致。",
  "首帧文件名纯英文数字下划线（如 v01_first_frame.png），图在前、文在后。",
];

// --------------------------------------------------------------- formatting helpers

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${String(m).padStart(2, "0")}:${rest.toFixed(2).padStart(5, "0")}`;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x || 1;
}

export function aspectRatioOf(width: number, height: number): string {
  if (!width || !height) return "9:16";
  const g = gcd(width, height);
  let rw = Math.round(width / g);
  let rh = Math.round(height / g);
  // Collapse near-common ratios (e.g. 1080×1920 → 9:16 exact already; 720×1280
  // → 9:16; 576×1024 → 9:16) and fall back to a clean 2-decimal ratio.
  const known: Array<[string, number]> = [
    ["9:16", 9 / 16],
    ["16:9", 16 / 9],
    ["3:4", 3 / 4],
    ["4:3", 4 / 3],
    ["1:1", 1],
    ["21:9", 21 / 9],
    ["4:5", 4 / 5],
    ["2:3", 2 / 3],
  ];
  const ratio = width / height;
  for (const [label, value] of known) {
    if (Math.abs(ratio - value) / value < 0.02) return label;
  }
  if (rw > 99 || rh > 99) {
    const g2 = gcd(ratio * 100, 100);
    rw = Math.round((ratio * 100) / g2);
    rh = Math.round(100 / g2);
  }
  return `${rw}:${rh}`;
}

export function aspectLabelOf(width: number, height: number): string {
  const ratio = aspectRatioOf(width, height);
  if (height >= width * 1.05) return `${ratio} 竖屏`;
  if (width > height * 1.05) return `${ratio} 横屏`;
  return `${ratio} 方形`;
}

/** Split a clip into ≤10.0 s segments, preferring measured cut points. */
export function segmentDuration(
  duration: number,
  cuts: number[],
  maxLen = 10.0,
): ReplicaSegment[] {
  const total = Math.max(0, duration);
  if (!total) return [];
  if (total <= maxLen + 0.001) {
    return [{ index: 1, start: 0, end: round2(total), duration: round2(total) }];
  }
  const sorted = [...new Set(cuts.map(round2))]
    .filter((c) => c > 0.4 && c < total - 0.4)
    .sort((a, b) => a - b);
  const points: number[] = [0];
  let cur = 0;
  while (cur < total - 0.05) {
    const limit = cur + maxLen;
    if (total - cur <= maxLen + 0.001) {
      points.push(total);
      break;
    }
    const inside = sorted.filter((c) => c > cur + 0.5 && c <= limit + 0.001);
    const next = inside.length ? (inside[inside.length - 1] as number) : limit;
    points.push(Math.min(total, next));
    cur = next;
    if (points.length > 40) break;
  }
  const out: ReplicaSegment[] = [];
  for (let i = 0; i + 1 < points.length; i += 1) {
    const start = round2(points[i] as number);
    const end = round2(points[i + 1] as number);
    if (end - start < 0.05) continue;
    out.push({
      index: out.length + 1,
      start,
      end,
      duration: round2(end - start),
    });
  }
  return out;
}

// ------------------------------------------------- v0.14.12 shot timeline helpers

export function formatShotClock(seconds: number): string {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${String(m).padStart(2, "0")}:${rest.toFixed(1).padStart(4, "0")}`;
}

export function formatShotRange(start: number, end: number): string {
  return `${formatShotClock(start)}–${formatShotClock(end)}`;
}

/** Auto-generate the camera / action / composition prompt for one shot. */
export function describeShotPrompt(opts: {
  index: number;
  start: number;
  end: number;
  duration: number;
  aspectLabel: string;
  aspectRatio: string;
  motion: number;
  brightness: number;
  centroidX?: number;
  centroidY?: number;
}): ReplicaShotPrompt {
  const { index, start, end, duration, aspectLabel, aspectRatio, motion, brightness } = opts;
  const cx = opts.centroidX ?? 0.5;
  const cy = opts.centroidY ?? 0.5;
  const side = cx < 0.43 ? "偏左" : cx > 0.57 ? "偏右" : "居中";
  const height = cy < 0.43 ? "偏上" : cy > 0.57 ? "偏下" : "居中";
  const camera =
    motion < 0.035
      ? "固定机位（画面几乎静止，无数字变焦）"
      : motion < 0.08
        ? "轻微手持呼吸 / 小幅跟拍（无数字变焦）"
        : "动作幅度大 · 机位跟随（禁数字变焦）";
  const pace = motion < 0.035 ? "节奏平稳" : motion < 0.08 ? "节奏中等" : "节奏明快 · 强动词";
  const bright = Math.round(brightness * 100);
  const action = `镜头 ${index}（${formatShotRange(start, end)}，${duration.toFixed(1)}s）：主体在画面${side}完成连续动作，${pace}（运动指数 ${motion.toFixed(2)} / 亮度 ${bright}%）`;
  const composition = `${aspectLabel}（${aspectRatio}）· 主体重心${side}${height === "居中" ? "" : height}（画宽 ${Math.round(cx * 100)}% / 画高 ${Math.round(cy * 100)}%）；10% 网格：头顶约 14% / 眼线约 34% / 肩线约 48%`;
  const text = `【镜头 ${index} · ${formatShotRange(start, end)} · ${duration.toFixed(1)}s】\n机位：${camera}。\n动作：${action}。\n构图：${composition}。`;
  return { camera, action, composition, text };
}

function refreshShotPrompt(shot: ReplicaShot, aspectLabel: string, aspectRatio: string): ReplicaShot {
  const prompt = describeShotPrompt({
    index: shot.index,
    start: shot.start,
    end: shot.end,
    duration: shot.duration,
    aspectLabel,
    aspectRatio,
    motion: shot.motion,
    brightness: shot.brightness,
    centroidX: shot.centroidX,
    centroidY: shot.centroidY,
  });
  return { ...shot, prompt };
}

function reindexShots(shots: ReplicaShot[], aspectLabel: string, aspectRatio: string): ReplicaShot[] {
  return shots.map((s, i) =>
    refreshShotPrompt({ ...s, index: i + 1, shot: i + 1 }, aspectLabel, aspectRatio),
  );
}

/** Light manual tweak: move the cut boundary between shot i and shot i+1. */
export function resizeShotBoundary(
  shots: ReplicaShot[],
  shotIndex: number,
  newBoundary: number,
  aspectLabel: string,
  aspectRatio: string,
): ReplicaShot[] {
  if (shotIndex < 0 || shotIndex >= shots.length - 1) return shots;
  const a = shots[shotIndex] as ReplicaShot;
  const b = shots[shotIndex + 1] as ReplicaShot;
  const t = Math.max(round2(a.start + 0.2), Math.min(round2(b.end - 0.2), round2(newBoundary)));
  if (!(t > a.start + 0.19 && t < b.end - 0.19)) return shots;
  const next = shots.map((s, i) =>
    i === shotIndex
      ? { ...s, end: t, duration: round2(t - s.start) }
      : i === shotIndex + 1
        ? { ...s, start: t, duration: round2(s.end - t) }
        : s,
  );
  return reindexShots(next, aspectLabel, aspectRatio);
}

/** Split one shot in two at `atTime` (seconds). */
export function splitShotAt(
  shots: ReplicaShot[],
  shotIndex: number,
  atTime: number,
  aspectLabel: string,
  aspectRatio: string,
): ReplicaShot[] {
  const shot = shots[shotIndex];
  if (!shot) return shots;
  const t = Math.max(round2(shot.start + 0.2), Math.min(round2(shot.end - 0.2), round2(atTime)));
  if (!(t > shot.start + 0.19 && t < shot.end - 0.19)) return shots;
  const first: ReplicaShot = { ...shot, end: t, duration: round2(t - shot.start), locked: shot.locked };
  const second: ReplicaShot = {
    ...shot,
    start: t,
    end: shot.end,
    duration: round2(shot.end - t),
    locked: false,
  };
  const next = [...shots.slice(0, shotIndex), first, second, ...shots.slice(shotIndex + 1)];
  return reindexShots(next, aspectLabel, aspectRatio);
}

/** Merge shot i with the next shot. */
export function mergeShotsWithNext(
  shots: ReplicaShot[],
  shotIndex: number,
  aspectLabel: string,
  aspectRatio: string,
): ReplicaShot[] {
  if (shotIndex < 0 || shotIndex >= shots.length - 1) return shots;
  const a = shots[shotIndex] as ReplicaShot;
  const b = shots[shotIndex + 1] as ReplicaShot;
  const merged: ReplicaShot = {
    ...a,
    end: b.end,
    duration: round2(b.end - a.start),
    motion: round2((a.motion + b.motion) / 2),
    brightness: round2((a.brightness + b.brightness) / 2),
    locked: Boolean(a.locked && b.locked),
  };
  const next = [...shots.slice(0, shotIndex), merged, ...shots.slice(shotIndex + 2)];
  return reindexShots(next, aspectLabel, aspectRatio);
}

/** 节奏卡点模式: snap internal cut boundaries to the nearest beat (≤ tolerance). */
export function snapShotsToBeats(
  shots: ReplicaShot[],
  beats: number[],
  aspectLabel: string,
  aspectRatio: string,
  tolerance = 0.22,
): ReplicaShot[] {
  if (shots.length < 2 || !beats.length) return shots;
  let cur = shots.map((s) => ({ ...s }));
  for (let i = 0; i < cur.length - 1; i += 1) {
    const a = cur[i] as ReplicaShot;
    const b = cur[i + 1] as ReplicaShot;
    let best = a.end;
    let bestD = tolerance + 0.0001;
    for (const beat of beats) {
      const d = Math.abs(beat - a.end);
      if (d < bestD && beat > a.start + 0.2 && beat < b.end - 0.2) {
        best = beat;
        bestD = d;
      }
    }
    if (best !== a.end) {
      cur = cur.map((s, idx) =>
        idx === i
          ? { ...s, end: round2(best), duration: round2(best - s.start) }
          : idx === i + 1
            ? { ...s, start: round2(best), duration: round2(s.end - best) }
            : s,
      );
    }
  }
  return reindexShots(cur, aspectLabel, aspectRatio);
}

/** Expand edited shots into ≤10 s generation segments (keeps shot number + lock). */
export function generationSegmentsFromShots(shots: ReplicaShot[], maxLen = 10.0): ReplicaSegment[] {
  const out: ReplicaSegment[] = [];
  for (const shot of shots) {
    if (!(shot.duration > 0.05)) continue;
    if (shot.duration <= maxLen + 0.001) {
      out.push({
        index: out.length + 1,
        start: shot.start,
        end: shot.end,
        duration: round2(shot.duration),
        shot: shot.index,
        locked: Boolean(shot.locked),
      });
      continue;
    }
    const parts = Math.ceil(shot.duration / maxLen);
    for (let p = 0; p < parts; p += 1) {
      const start = round2(shot.start + (shot.duration * p) / parts);
      const end = round2(shot.start + (shot.duration * (p + 1)) / parts);
      if (end - start < 0.05) continue;
      out.push({
        index: out.length + 1,
        start,
        end,
        duration: round2(end - start),
        shot: shot.index,
        locked: Boolean(shot.locked),
      });
    }
  }
  return out;
}

/** 热舞卡点 / 锁脸防崩 / 首尾衔接 prompt blocks (v0.14.12). */
export const FACE_LOCK_BLOCK: string = [
  "【锁脸一致性强化 · 防崩】",
  "- 身份唯一锚：以首帧 / 换脸参考图中的人物骨相为唯一身份锚，脸型、眼型、鼻梁、唇形、发际线与肤色全程锁定同一人，绝不中途换脸。",
  "- 舞蹈参考（dance-video-ref2v）：动作幅度与卡点以参考视频为准；甩头、转身、弯腰、回眸等大幅度动作后五官比例立即回到锚定状态，不拉伸、不融化。",
  "- 微生理：保留真实毛孔、细微汗感与自然呼吸起伏，禁塑料磨皮与蜡像皮肤。",
  "- 强动词：动作写具体动词（跨步、下沉、上提、转身、甩发、定格），不写抽象形容词。",
  "- 负面追加：禁止换脸、五官比例漂移、脸型融化、多手指、肢体穿模、道具瞬移、蜡像皮肤。",
].join("\n");

export function referenceBlockOf(ref?: ReplicaReferenceInfo | null): string {
  if (!ref || ref.source !== "atlas") return "";
  return [
    `【参考库设定 · ${ref.kindLabel ?? "参考图"}${ref.title ? ` · ${ref.title}` : ""}】`,
    ref.prompt?.trim() || "以上传的参考图为准，锁定人物、服装与姿势设定。",
    "（参考图已放入参考图槽：人物 / 服装 / 姿势以上述设定为准，动作与镜头仍按本段提示词执行；不要复制图上的文字、边框或水印。）",
  ].join("\n");
}

export function beatSummaryLine(a: ReplicaAnalysis): string {
  if (a.hasAudio === false) return "无音轨（节拍分析跳过）";
  if (!a.audioBpm && !a.audioBeats.length) {
    return a.hasAudio === null ? "未能读取（以实测为准）" : "未检测到稳定节拍";
  }
  const beatPart = a.audioBpm ? `约 ${a.audioBpm} BPM` : "节拍网格";
  const drops = a.audioDrops.length
    ? ` · 重拍坠落 ${a.audioDrops.slice(0, 4).map((t) => `${t.toFixed(1)}s`).join(" / ")}`
    : "";
  const beats = a.audioBeats.length
    ? ` · 拍点 ${a.audioBeats.slice(0, 8).map((t) => `${t.toFixed(2)}s`).join(" / ")}${a.audioBeats.length > 8 ? " …" : ""}`
    : "";
  return `${beatPart}${beats}${drops}`;
}

function beatBlockFor(a: ReplicaAnalysis, seg: ReplicaSegment): string {
  if (a.hasAudio === false) {
    return "【节奏卡点模式】原片无音轨：按实测切点与动作自然顿点卡点，不虚构 BPM。";
  }
  const localBeats = (a.audioBeats.length ? a.audioBeats : [])
    .filter((b) => b >= seg.start - 0.06 && b <= seg.end + 0.06)
    .map((b) => round2(b - seg.start));
  const localDrops = a.audioDrops
    .filter((d) => d >= seg.start - 0.06 && d <= seg.end + 0.06)
    .map((d) => round2(d - seg.start));
  const step = a.audioBpm ? round2(60 / a.audioBpm) : 0.5;
  const shown = localBeats.length
    ? localBeats.slice(0, 16).map((t) => `${t.toFixed(2)}s`).join(" / ")
    : `每 ${step.toFixed(2)}s 一拍`;
  return [
    `【节奏卡点模式${a.audioBpm ? ` · BPM ${a.audioBpm}` : ""}】`,
    `- 本段拍点（相对本段 0.00s）：${shown}`,
    localDrops.length
      ? `- 重拍坠落：${localDrops.map((t) => `${t.toFixed(2)}s`).join(" / ")}（能量骤升处换动作 / 切镜 / 定格）`
      : "- 无明显重拍坠落：以每拍动作顿点为准",
    "- 动作顿点与镜头切点对齐最近拍点（误差 ≤ 0.08s），重拍落地对应定点或甩发定格；禁止倍速漂移与慢动作。",
  ].join("\n");
}

function continuityBlockFor(seg: ReplicaSegment, prev?: ReplicaSegment): string {
  const prevEnd = prev ? prev.end : seg.start;
  return [
    "【多段首尾衔接 · 上一段末帧】",
    `- 本段第 0 帧严格承接上一段最后 0.3 秒末帧（原片 ${prevEnd.toFixed(2)}s 处）：同一人物、同一服装、同一机位、同一场景光线。`,
    "- 动作从上一段结束姿态自然接续，不重新摆姿势、不跳帧、不换装、不换景；首帧构图与上一段末帧保持一致。",
  ].join("\n");
}

function enrichSegmentPrompt(
  base: string,
  a: ReplicaAnalysis,
  seg: ReplicaSegment,
  prev: ReplicaSegment | undefined,
  input: ReplicaPromptInput,
): string {
  const parts: string[] = [base];
  if (input.reference?.source === "atlas") parts.push("", referenceBlockOf(input.reference));
  if (input.flags?.faceLock) parts.push("", FACE_LOCK_BLOCK);
  if (input.flags?.beatSync) parts.push("", beatBlockFor(a, seg));
  if (input.flags?.continuity && prev) parts.push("", continuityBlockFor(seg, prev));
  return parts.join("\n");
}

// --------------------------------------------------------------- prompt builders

function measuredSpecLine(a: ReplicaAnalysis): string {
  const audio =
    a.hasAudio === true ? "有音轨" : a.hasAudio === false ? "无音轨" : "未能读取（浏览器限制，以实测为准）";
  const cuts =
    a.cuts.length > 0
      ? `${a.cuts.length} 个候选切点（${a.cuts.map((t) => `${t.toFixed(2)}s`).join(" / ")}）`
      : "未检测到明显硬切（一镜到底候选）";
  const bpm = a.audioBpm ? ` · 节拍约 ${a.audioBpm} BPM` : "";
  return `实测规格：${a.width}×${a.height} · 画幅 ${a.aspectRatio}（${a.aspectLabel}）· 精确时长 ${a.duration.toFixed(2)} 秒 · ${cuts} · 音频：${audio}${bpm}`;
}

function segmentLine(segs: ReplicaSegment[]): string {
  if (!segs.length) return "分段建议：—";
  return `分段建议（≤10 秒/段）：${segs
    .map(
      (s) =>
        `${s.shot ? `镜头${s.shot}·` : ""}第${s.index}段 ${s.start.toFixed(2)}–${s.end.toFixed(2)}s（${s.duration.toFixed(2)}s）${s.locked ? "〔锁定不重跑〕" : ""}`,
    )
    .join(" / ")}`;
}

function cleanFirstFramePrompt(a: ReplicaAnalysis, faceSwap?: boolean): string {
  const orient = a.height >= a.width ? "vertical portrait" : "horizontal landscape";
  const ratioWord = a.aspectRatio.replace(":", " ");
  const face = faceSwap
    ? "Use the attached face reference as the identity anchor: keep the same face shape, features and likeness of that person; hairstyle, makeup, outfit, action, scene and image quality follow the description below. "
    : "";
  return (
    `${face}Photorealistic ${orient} portrait, 24-year-old East Asian adult, soft oval face, naturally spaced almond eyes with subtle under-eye contour, straight slender nose, light coral-pink lips, long dark straight hair, wearing a plain clean outfit with natural fabric folds, standing in a clean wall-and-window room, soft single-side window light at 5600K, phone front lens 24mm equivalent, shallow depth of field, visible skin pores, mild sensor noise, no text, no watermark, no logo, no border, no sticker. Aspect ratio ${ratioWord}, ${a.aspectRatio}.`
  );
}

function timelineSkeleton(a: ReplicaAnalysis, seg: ReplicaSegment, strong: boolean): string {
  const cutsIn = a.cuts.filter((c) => c > seg.start + 0.25 && c < seg.end - 0.25);
  const marks: number[] = [seg.start, ...cutsIn, seg.end];
  if (marks.length === 2) {
    // No measured cut inside: give 4 honest beat slots around the segment.
    const d = seg.end - seg.start;
    marks.splice(1, 0, round2(seg.start + d * 0.25), round2(seg.start + d * 0.5), round2(seg.start + d * 0.75));
  }
  const lines: string[] = [];
  for (let i = 0; i + 1 < marks.length; i += 1) {
    const s = (marks[i] as number) - seg.start;
    const e = (marks[i + 1] as number) - seg.start;
    if (e - s < 0.05) continue;
    if (strong) {
      lines.push(
        `- ${s.toFixed(2)}–${e.toFixed(2)} 秒：{强动词写重心移动、手臂/腰胯/步伐轨迹与视线；卡点爆发写转身甩发或切镜换装；收尾写物理惯性回落与定格}。`,
      );
    } else {
      lines.push(
        `- ${s.toFixed(2)}–${e.toFixed(2)} 秒｜{节拍名}：{按「眼球先动 → 眼皮慢半拍 → 头部跟转 → 发丝滞后」写；写清视线落点、呼吸微伏与停顿}。`,
      );
    }
  }
  return lines.join("\n");
}

function buildMicroSegment(
  a: ReplicaAnalysis,
  seg: ReplicaSegment,
  opts: { faceSwap?: boolean; note?: string },
): string {
  const firstSentence = opts.faceSwap
    ? "以上传的换脸参考图锁定人物身份（严格保持参考图中人物的脸型、五官与长相一致，是同一个人），并用第 0 帧参考图锁定构图、服装、曝光与背景层次。"
    : "以上传的参考图作为第 0 帧，用它锁定人物骨相、妆发、服装、构图、曝光与背景层次。";
  const noteLine = opts.note ? `\n补充要求：${opts.note}` : "";
  return [
    `【第 ${seg.index} 段 · 微生理档】时长严格 ${seg.duration.toFixed(2)} 秒（原片 ${seg.start.toFixed(2)}–${seg.end.toFixed(2)} 秒）`,
    firstSentence,
    `生成一条时长严格为 ${seg.duration.toFixed(2)} 秒、${a.aspectLabel}（${a.aspectRatio}）、24fps 的写实一镜到底视频。所有方位均以观看者视角为准。`,
    "",
    "【开场构图与机位】",
    "手机前置固定支架 / 手持轻呼吸漂移（二选一，按网格读数保留与原片一致的机位），全程不切镜、不使用数字变焦。",
    "头顶位于画高 {X%}；双眼连线在画高 {Y1%} 到 {Y2%}；左眼约在画宽 {X1%}、右眼约在画宽 {X2%}；肩线在画高 {S%}（请对照 10% 网格关键帧填实测坐标）。",
    "中后段位移：{第 T 秒头顶和眼线如何变化；写清是相机物理推进，还是人物自己前后移动；量不到就删掉这一行}。",
    "",
    "【人物骨相、肤质与恒定锚点】",
    "{成年年龄段与脸型、眼型与卧蚕、鼻梁、唇色；保留真实毛孔与暗部轻噪点，禁塑料磨皮}。",
    "恒定锚点：{2–3 个全程不变的小细节，如左肩细黑肩带、右颊小棕痣、细金锁骨链}。",
    "",
    "【场景、光线与真实画质缺陷】",
    "{前中后景层级、主光方向与色温、高光与阴影落点、手机高感颗粒、快动作轻动态拖影}。",
    "",
    "【逐秒微动作时间轴】",
    timelineSkeleton(a, seg, false),
    "",
    "【声音与连续性】",
    `{环境底噪 + 精确 ${seg.duration.toFixed(2)} 秒的拟音或轻呼吸声 + 同风格纯节拍或明确无配乐 + 无对白、不对口型}。`,
    "",
    "【负面限制清单】",
    "禁止换脸、五官比例漂移、过度磨皮、蜡像皮肤、多手指、恒定锚点消失、突然切镜、数字变焦、慢动作、文字、字幕、水印、Logo、边框。",
  ].join("\n") + noteLine;
}

function buildStrongSegment(
  a: ReplicaAnalysis,
  seg: ReplicaSegment,
  opts: { faceSwap?: boolean; note?: string },
): string {
  const firstSentence = opts.faceSwap
    ? "以上传的换脸参考图锁定人物身份（严格保持参考图中人物的脸型、五官与长相一致，是同一个人），用第 0 帧参考图保持人物、穿搭、机位与场景高度一致。"
    : "以上传的参考图作为第 0 帧，保持人物、穿搭、机位与场景高度一致。";
  const cont =
    seg.index > 1
      ? `本段为全片第 ${seg.index} 段（原片 ${seg.start.toFixed(2)}–${seg.end.toFixed(2)} 秒），时长 ${seg.duration.toFixed(2)} 秒，严格延续上一段的同一人物、服装、发型、场景与光线，动作时间轴从 0.00 秒起算。\n`
      : "";
  const noteLine = opts.note ? `\n补充要求：${opts.note}` : "";
  return [
    `【第 ${seg.index} 段 · 强动词档】时长严格 ${seg.duration.toFixed(2)} 秒（原片 ${seg.start.toFixed(2)}–${seg.end.toFixed(2)} 秒）`,
    firstSentence,
    cont.trimEnd(),
    `生成一条 ${seg.duration.toFixed(2)} 秒、${a.aspectLabel}（${a.aspectRatio}）、24fps 的固定机位全身实拍 / 多镜头卡点短片。左右方位以观众视角为准。`,
    "",
    "【主体与恒定锁定】",
    "{人物外貌、发型、穿搭版型与面料、2 个恒定锚点；多段长片每段一字不改原样复用本段}。",
    "",
    "【场景与光影质感】",
    "{地点、干净背景陈设、主光方向与色温、手机直出颗粒与轻动态模糊，禁影棚精修}。",
    "",
    "【镜头与剪辑逻辑】",
    `{一镜到底，或在精确第 ${a.cuts.length ? `${round2(Math.max(seg.start, (a.cuts.find((c) => c > seg.start && c < seg.end) ?? seg.start + seg.duration / 2) - seg.start)).toFixed(2)}` : "X.XX"} 秒硬切至近景；全身镜写死头顶与脚底完整入画不裁脚；实时 1 倍速无慢放}。`,
    "",
    "【分段节拍时间轴】",
    timelineSkeleton(a, seg, true),
    "",
    "【声音与节奏】",
    `{具体环境底噪 + 精确秒数点击/脚步拟音 + 曲风与实测 BPM${a.audioBpm ? `（约 ${a.audioBpm} BPM）` : "（如 120 BPM 电子节拍）"} + 无对白}。`,
    "",
    "【否定清单】",
    "禁止换脸、多手指、肢体穿模、脚底打滑、头脚裁切、道具瞬移、背景多余镜面分身、衣物异常变形、过度磨皮、慢动作、文字、字幕、水印、Logo。",
  ].join("\n") + noteLine;
}

function buildLapianSegment(a: ReplicaAnalysis, seg: ReplicaSegment): string {
  return [
    `### SH0${seg.index}｜${seg.start.toFixed(1)}–${seg.end.toFixed(1)} 秒｜时长 ${seg.duration.toFixed(1)} 秒｜画幅 ${a.aspectRatio}`,
    "画面描述：{主体、外形、服装、场景、道具、构图（按 10% 网格写头顶/眼线/肩线百分比）}",
    "运镜：{固定 / 推 / 拉 / 摇 / 移 / 跟随；方向与速度，起止状态；禁止数字变焦}",
    "动作节拍：{精确到 0.5 秒的动作与变速要求，从 sync-map 原样搬入，不简化}",
    "光影与色调：{主光方向、色温、影调、色调、质感瑕疵}",
    "转场方式：{硬切 / 甩镜 / 叠化 / 无}",
    "音频说明：{原声/配乐/对白/静音段 + BPM；逐句台词带 timecode}",
    "禁止项：禁止换脸、五官比例漂移、多手指、肢体穿模、道具瞬移、文字、字幕、水印、Logo、突然切镜、数字变焦、慢动作。",
  ].join("\n");
}

function buildLapianTable(a: ReplicaAnalysis): string {
  const segs = a.segments.length
    ? a.segments
    : [{ index: 1, start: 0, end: round2(a.duration), duration: round2(a.duration) }];
  const rows = segs.map(
    (s) =>
      `| SH0${s.index} | ${s.start.toFixed(1)}–${s.end.toFixed(1)}s | {景别} | {运镜} | {内容一句话} | {音频/台词} |`,
  );
  return [
    "【拉片表 · 1:1 逐镜头拆解】",
    "| 镜头 | Timecode | 景别 | 运镜 | 内容一句话 | 音频 |",
    "|---|---|---|---|---|---|",
    ...rows,
    "",
    "【音画同步时间轴 sync-map】",
    "| 时间 | 画面 | 动作节拍 | 台词 | BGM | 自然音/音效 |",
    "|---|---|---|---|---|---|",
    ...segs.map(
      (s) =>
        `| ${s.start.toFixed(1)}–${s.end.toFixed(1)}s | {画面} | {动作节拍(0.5s)} | {台词或无} | {BPM/无} | {音效或无} |`,
    ),
  ].join("\n");
}

function buildPlanB(
  a: ReplicaAnalysis,
  seg: ReplicaSegment,
  strong: boolean,
  opts: { faceSwap?: boolean },
): string {
  const orient = a.height >= a.width ? "vertical 9:16" : a.width > a.height ? "horizontal 16:9" : "square 1:1";
  const identity = opts.faceSwap
    ? "Face identity locked to the attached face reference image: keep the exact same face shape, features and likeness; hairstyle, makeup and outfit follow this prompt."
    : "Original fictional face (not any real person).";
  const en = `Photorealistic ${orient} phone-camera video, 24fps, one adult performer, ${identity} ${
    strong
      ? "full-body shot, head and feet fully in frame, real-time 1x speed, crisp weight shifts and sharp beat accents, clean uncluttered background, single-side soft key light at 5600K, mild sensor noise, slight motion blur on fast moves."
      : "close-up selfie framing, fixed phone mount with subtle handheld breathing, natural skin pores, real under-eye texture, soft single-side window light, warm practical lamp in background, shallow depth of field, mild high-ISO grain, no beauty smoothing."
  } No text, no watermark, no logo, no border.`;
  const body = strong
    ? buildStrongSegment({ ...a, duration: seg.duration }, seg, opts)
    : buildMicroSegment({ ...a, duration: seg.duration }, seg, opts);
  // Strip the I2V first-line and swap in the T2V lead sentence.
  const lines = body.split("\n");
  const filtered = lines.filter((l) => !/^(以上传的|本段为全片第)/.test(l));
  return [
    `【第 ${seg.index} 段 · 方案 B（纯文直出${opts.faceSwap ? " / 换脸版" : ""} T2V 提示词）】`,
    opts.faceSwap
      ? "以上传的换脸参考图锁定人物身份：严格保持参考图中人物的脸型、五官与长相一致，是同一个人；发型、妆容、服装、动作、场景和画质按下面描述来画。"
      : "",
    en,
    "",
    ...filtered,
  ]
    .filter((line, i, arr) => !(line === "" && arr[i - 1] === ""))
    .join("\n");
}

export function buildReplicaPromptPack(input: ReplicaPromptInput): ReplicaPromptPack {
  const { analysis: a, mode } = input;
  const faceSwap = Boolean(input.faceSwap);
  const opts = { faceSwap, note: input.note };
  const segs: ReplicaSegment[] = input.segments?.length
    ? input.segments
    : a.segments.length
      ? a.segments
      : [{ index: 1, start: 0, end: round2(a.duration), duration: round2(a.duration) }];
  const lockedSegs = segs.filter((s) => s.locked);
  const reworkOnly = input.reworkOnlyShot ?? null;
  const beatLine = `节拍分析：${beatSummaryLine(a)}`;
  const atlasLine =
    input.reference?.source === "atlas"
      ? `参考库参考图：${input.reference.kindLabel ?? "参考图"} · ${input.reference.title ?? ""}（中文提示词已追加到每段）`
      : "";

  const overview = [
    "【原片拆解速览】",
    `文件：${a.fileName || "参考视频"}`,
    measuredSpecLine(a),
    beatLine,
    ...(atlasLine ? [atlasLine] : []),
    segmentLine(segs),
    ...(lockedSegs.length
      ? [
          `已锁定不重跑：${lockedSegs
            .map((s) => `第${s.index}段（${s.start.toFixed(2)}–${s.end.toFixed(2)}s）`)
            .join(" / ")} — 保留原片这一段，不重新生成`,
        ]
      : []),
    ...(reworkOnly != null
      ? [`仅重做镜头 ${reworkOnly}：其余镜头全部保留原片，不重新生成。`]
      : []),
    "还原抓手（对照 10% 网格关键帧填实测值）：",
    "- 构图坐标：头顶 __% / 双眼连线 __%–__% / 左眼 __% / 右眼 __% / 肩线 __%",
    "- 恒定锚点：__（全程不变的小细节，写 2–3 个）",
    "- 动作节拍：__ 秒 __ 动作；__ 秒 __ 动作（按实测切点/节拍写，不写「大约」）",
    "- 光影与画质缺陷：主光方向 __ / 色温 __ / 暗部颗粒 __ / 动态拖影 __",
    "- 已剥离：水印 / 贴纸 / 硬字幕 / 黑边（没有写「无」）",
    "Muse 提醒：单条硬顶 10 秒；原生 720p/24fps；首帧文件名纯英文数字下划线；原曲传不进去要显式写声音层。",
  ].join("\n");

  const cleanFirst = cleanFirstFramePrompt(a, faceSwap);
  const cleanFirstOut = input.flags?.faceLock
    ? `${cleanFirst} Identity anchor: keep the exact same facial geometry as the face reference, natural skin pores and slight sensor noise, no beauty smoothing, no facial drift.`
    : cleanFirst;

  let planASegments: string[];
  let planBSegments: string[];
  let lapianTable = "";
  const enrich = (base: string, i: number): string =>
    enrichSegmentPrompt(base, a, segs[i] as ReplicaSegment, i > 0 ? (segs[i - 1] as ReplicaSegment) : undefined, input);

  if (mode === "micro") {
    planASegments = segs.map((s, i) => enrich(buildMicroSegment(a, s, opts), i));
    planBSegments = segs.map((s, i) => enrich(buildPlanB(a, s, false, opts), i));
  } else if (mode === "strong") {
    planASegments = segs.map((s, i) => enrich(buildStrongSegment(a, s, opts), i));
    planBSegments = segs.map((s, i) => enrich(buildPlanB(a, s, true, opts), i));
  } else {
    lapianTable = buildLapianTable(a);
    planASegments = segs.map((s, i) => enrich(buildLapianSegment(a, s), i));
    planBSegments = segs.map((s, i) => enrich(buildLapianSegment(a, s), i));
  }

  const planA = [
    `===== 方案 A（I2V 首帧驱动 · ${REPLICA_MODE_META[mode].label}）=====`,
    `首帧文件名：${faceSwap ? "v01_first_frame_face.png" : "v01_first_frame.png"}（纯 ASCII，图在前、文在后）`,
    ...(faceSwap && input.faceRefName ? [`换脸参考图：${input.faceRefName}（先锁脸，再按首帧驱动）`] : []),
    "",
    ...planASegments.flatMap((p, i) => (i === 0 ? [p] : ["", "---", "", p])),
  ].join("\n");

  const planB = [
    `===== 方案 B（${faceSwap ? "换脸版 T2V" : "纯文直出 T2V"}）=====`,
    ...planBSegments.flatMap((p, i) => (i === 0 ? [p] : ["", "---", "", p])),
  ].join("\n");

  const pitfalls = [...MUSE_PITFALLS];
  const checklist = [...REPLICA_CHECKLIST];

  const fullText = [
    overview,
    "",
    "===== 干净首帧生图提示词（首帧有水印/贴纸/需要换原创脸时用）=====",
    cleanFirstOut,
    "",
    ...(lapianTable ? [lapianTable, ""] : []),
    planA,
    "",
    planB,
    "",
    "===== 终检清单 =====",
    ...checklist.map((c) => `- [ ] ${c}`),
    "",
    "===== Muse 5 个硬坑 =====",
    ...pitfalls.map((p) => `- ${p}`),
  ].join("\n");

  return {
    mode,
    overview,
    cleanFirstFramePrompt: cleanFirstOut,
    planA,
    planB,
    planASegments,
    planBSegments,
    segments: segs,
    lapianTable,
    pitfalls,
    checklist,
    fullText,
  };
}

export function buildTargetedRework(input: ReplicaReworkInput): ReplicaReworkResult {
  const meta = REPLICA_ISSUE_META[input.issue];
  const range = input.timeRange.trim() || "第 1 段 / 全段";
  const segs = input.analysis.segments.length
    ? input.analysis.segments
    : [
        {
          index: 1,
          start: 0,
          end: round2(input.analysis.duration),
          duration: round2(input.analysis.duration),
        },
      ];
  const segHit = /第\s*(\d+)\s*段/.exec(range);
  const seg =
    (segHit ? segs.find((s) => s.index === Number(segHit[1])) : undefined) ??
    (segs[0] as ReplicaSegment);
  const segPrompt =
    input.mode === "strong"
      ? buildStrongSegment(input.analysis, seg, { faceSwap: input.faceSwap })
      : input.mode === "micro"
        ? buildMicroSegment(input.analysis, seg, { faceSwap: input.faceSwap })
        : buildLapianSegment(input.analysis, seg);

  const patch = [
    `【定向返工 · 只改 1–2 段，不改写全篇】`,
    `问题：${meta.label}（${meta.hint}）· 时间段：${range}`,
    `诊断：${meta.diagnosis}`,
    `改动对照：${meta.changeNote}`,
    "",
    `【直接追加/替换到提示词的补丁】`,
    meta.patch,
    "",
    `【只替换受影响时间段（${range}）的段落模板（其余已对上的描写原样保留）】`,
    segPrompt,
  ].join("\n");

  const basePrompt = (input.previousPrompt ?? "").trim();
  const fullPrompt = [
    basePrompt || `（上一版提示词为空：以下为按实测规格重建的 ${meta.label} 修正段）`,
    "",
    `【返工修订 · ${meta.label} · ${range}】`,
    meta.patch,
    "",
    "其余段落（构图/人物/场景/时间轴中已对上的描写）一字不改，只把上面这个补丁合并进对应段落。",
  ].join("\n");

  return {
    issue: input.issue,
    issueLabel: meta.label,
    diagnosis: meta.diagnosis,
    changeNote: meta.changeNote,
    patch,
    fullPrompt,
  };
}

// --------------------------------------------------------------- browser analyzer

type VideoWithAudioBits = HTMLVideoElement & {
  mozHasAudio?: boolean;
  webkitAudioDecodedByteCount?: number;
  audioTracks?: { length: number };
};

function waitForEvent(target: EventTarget, name: string, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let done = false;
    const timer = window.setTimeout(() => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error(`等待 ${name} 超时`));
    }, timeoutMs);
    const onOk = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      cleanup();
      resolve();
    };
    const onErr = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      cleanup();
      reject(new Error("无法解码这个视频文件"));
    };
    const cleanup = () => {
      target.removeEventListener(name, onOk);
      target.removeEventListener("error", onErr);
    };
    target.addEventListener(name, onOk, { once: true });
    target.addEventListener("error", onErr, { once: true });
  });
}

function seekVideo(video: HTMLVideoElement, time: number, timeoutMs = 8000): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - time) < 0.005) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      video.removeEventListener("seeked", finish);
      resolve();
    };
    const timer = window.setTimeout(finish, timeoutMs);
    video.addEventListener("seeked", finish, { once: true });
    try {
      video.currentTime = Math.max(0, time);
    } catch {
      finish();
    }
  });
}

function drawGridOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): void {
  ctx.save();
  ctx.lineWidth = Math.max(1, w / 420);
  ctx.font = `600 ${Math.max(9, Math.round(w / 34))}px system-ui, sans-serif`;
  ctx.textBaseline = "top";
  for (let i = 1; i <= 9; i += 1) {
    const p = i / 10;
    const strongLine = i === 5;
    const x = p * w;
    const y = p * h;
    ctx.strokeStyle = strongLine ? "rgba(255,255,255,0.78)" : "rgba(255,255,255,0.42)";
    ctx.lineWidth = strongLine ? Math.max(1.4, w / 300) : Math.max(1, w / 460);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
    // 10% labels along the top edge and left edge.
    const label = `${i * 10}%`;
    ctx.fillStyle = "rgba(8, 6, 20, 0.68)";
    const tw = ctx.measureText(label).width + 6;
    const th = Math.max(12, Math.round(w / 26));
    ctx.fillRect(x + 2, 2, tw, th);
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.fillText(label, x + 5, 3);
    ctx.fillStyle = "rgba(8, 6, 20, 0.68)";
    ctx.fillRect(2, y + 2, tw, th);
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.fillText(label, 5, y + 3);
  }
  ctx.restore();
}

function lumaSignature(ctx: CanvasRenderingContext2D, w: number, h: number): Float32Array {
  const data = ctx.getImageData(0, 0, w, h).data;
  const out = new Float32Array(w * h);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 1) {
    out[j] = ((data[i] ?? 0) * 0.299 + (data[i + 1] ?? 0) * 0.587 + (data[i + 2] ?? 0) * 0.114) / 255;
  }
  return out;
}

function signatureDiff(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return sum / n;
}

/** 4×4×4 RGB color histogram (normalised, 0..1 per bin). */
function colorHistogram(ctx: CanvasRenderingContext2D, w: number, h: number): Float32Array {
  const data = ctx.getImageData(0, 0, w, h).data;
  const bins = new Float32Array(64);
  const pixels = Math.max(1, w * h);
  for (let i = 0; i < data.length; i += 4) {
    const r = (data[i] ?? 0) >> 6;
    const g = (data[i + 1] ?? 0) >> 6;
    const b = (data[i + 2] ?? 0) >> 6;
    const idx = (r << 4) | (g << 2) | b;
    bins[idx] = (bins[idx] ?? 0) + 1;
  }
  for (let k = 0; k < bins.length; k += 1) bins[k] = (bins[k] ?? 0) / pixels;
  return bins;
}

function histogramDiff(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return sum / 2;
}

/** Mean luminance + luminance-weighted centroid (subject placement). */
function frameStats(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): { brightness: number; cx: number; cy: number } {
  const data = ctx.getImageData(0, 0, w, h).data;
  let lumSum = 0;
  let total = 0;
  let sx = 0;
  let sy = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const l = ((data[i] ?? 0) * 0.299 + (data[i + 1] ?? 0) * 0.587 + (data[i + 2] ?? 0) * 0.114) / 255;
      lumSum += l;
      const wt = l * l + 0.001;
      total += wt;
      sx += wt * ((x + 0.5) / w);
      sy += wt * ((y + 0.5) / h);
    }
  }
  return {
    brightness: lumSum / Math.max(1, w * h),
    cx: total > 0 ? sx / total : 0.5,
    cy: total > 0 ? sy / total : 0.5,
  };
}

async function analyzeAudio(file: File): Promise<{
  hasAudio: boolean | null;
  peaks: number[];
  beats: number[];
  drops: number[];
  bpm: number | null;
}> {
  if (file.size > 40 * 1024 * 1024) return { hasAudio: null, peaks: [], beats: [], drops: [], bpm: null };
  const AC: typeof AudioContext | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return { hasAudio: null, peaks: [], beats: [], drops: [], bpm: null };
  let ctx: AudioContext | null = null;
  try {
    ctx = new AC();
    const buf = await file.arrayBuffer();
    const audio = await ctx.decodeAudioData(buf.slice(0));
    const ch = audio.getChannelData(0);
    if (!ch || audio.duration <= 0) return { hasAudio: false, peaks: [], beats: [], drops: [], bpm: null };
    const step = Math.max(1, Math.floor(audio.sampleRate * 0.05));
    const frames = Math.floor(ch.length / step);
    const rms: number[] = [];
    for (let f = 0; f < frames; f += 1) {
      let sum = 0;
      const start = f * step;
      for (let i = 0; i < step; i += 1) {
        const v = ch[start + i] ?? 0;
        sum += v * v;
      }
      rms.push(Math.sqrt(sum / step));
    }
    if (!rms.length) return { hasAudio: true, peaks: [], beats: [], drops: [], bpm: null };
    // Silence check: a track whose energy never rises above the noise floor
    // is treated as silent (no fake BPM / beats).
    const maxRms = rms.reduce((m, v) => (v > m ? v : m), 0);
    if (maxRms < 0.004) return { hasAudio: false, peaks: [], beats: [], drops: [], bpm: null };
    const mean = rms.reduce((s, v) => s + v, 0) / rms.length;
    const peakThreshold = Math.max(mean * 1.9, 0.08);
    const peaks: number[] = [];
    for (let i = 1; i + 1 < rms.length; i += 1) {
      const v = rms[i] ?? 0;
      if (v > peakThreshold && v >= (rms[i - 1] ?? 0) && v >= (rms[i + 1] ?? 0)) {
        const t = i * 0.05;
        if (!peaks.length || t - (peaks[peaks.length - 1] as number) > 0.18) peaks.push(round2(t));
      }
    }
    let bpm: number | null = null;
    let period = 0.5;
    if (peaks.length >= 4) {
      const gaps: number[] = [];
      for (let i = 1; i < peaks.length; i += 1) gaps.push((peaks[i] as number) - (peaks[i - 1] as number));
      gaps.sort((a, b) => a - b);
      const med = gaps[Math.floor(gaps.length / 2)] ?? 0;
      if (med > 0.2 && med < 1.5) {
        const est = 60 / med;
        bpm = Math.round(Math.max(60, Math.min(200, est)));
        period = 60 / bpm;
      }
    }
    // Beat timestamps on a consistent grid from the first detected onset.
    const beats: number[] = [];
    if (bpm) {
      const anchor = peaks.length ? (peaks[0] as number) : 0;
      for (let k = 0; k < 128; k += 1) {
        const t = round2(anchor + k * period);
        if (t > audio.duration + 0.05) break;
        beats.push(t);
      }
    }
    // Key drop markers: the strongest energy rises across 0.5 s windows.
    const win = 10; // 10 × 50 ms = 0.5 s
    const avg: number[] = [];
    for (let i = 0; i + win <= rms.length; i += win) {
      let s = 0;
      for (let j = 0; j < win; j += 1) s += rms[i + j] ?? 0;
      avg.push(s / win);
    }
    const jumps: Array<{ t: number; d: number }> = [];
    for (let i = 1; i < avg.length; i += 1) {
      jumps.push({ t: i * 0.5, d: (avg[i] ?? 0) - (avg[i - 1] ?? 0) });
    }
    jumps.sort((a, b) => b.d - a.d);
    const drops: number[] = [];
    for (const j of jumps) {
      if (drops.length >= 4) break;
      if (j.d <= Math.max(mean * 0.6, 0.03)) break;
      if (drops.some((t) => Math.abs(t - j.t) < 1.2)) continue;
      drops.push(round2(j.t));
    }
    drops.sort((a, b) => a - b);
    return { hasAudio: true, peaks: peaks.slice(0, 24), beats: beats.slice(0, 64), drops, bpm };
  } catch {
    return { hasAudio: null, peaks: [], beats: [], drops: [], bpm: null };
  } finally {
    try {
      await ctx?.close();
    } catch {
      /* ignore */
    }
  }
}

export async function analyzeVideoSource(
  source: File | string,
  opts?: { fileName?: string },
): Promise<ReplicaAnalysis> {
  const isFile = typeof source !== "string";
  const objectUrl = isFile ? URL.createObjectURL(source) : "";
  let url = isFile ? objectUrl : source;
  const fileName = opts?.fileName ?? (isFile ? source.name : source.split("/").pop()?.split("?")[0] ?? "参考视频");
  const warnings: string[] = [];

  const video = document.createElement("video") as VideoWithAudioBits;
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  if (!isFile) video.crossOrigin = "anonymous";
  video.src = url;

  try {
    await waitForEvent(video, "loadedmetadata", 15000);
  } catch (err) {
    if (!isFile && video.crossOrigin) {
      // Retry without crossOrigin: canvas taint is handled below.
      video.crossOrigin = null as unknown as string;
      video.src = url;
      await waitForEvent(video, "loadedmetadata", 15000);
      warnings.push("跨域视频无法读取像素，关键帧网格可能为空；可先下载到本地再上传。");
    } else {
      if (isFile) URL.revokeObjectURL(objectUrl);
      throw err;
    }
  }

  const width = video.videoWidth || 0;
  const height = video.videoHeight || 0;
  const duration = Number.isFinite(video.duration) ? video.duration : 0;
  if (!width || !height || !duration) {
    if (isFile) URL.revokeObjectURL(objectUrl);
    throw new Error("读不到视频尺寸或时长，换一个 MP4/MOV/WebM 文件试试。");
  }

  // ---- Sample frames across the clip (dense ~4 fps for shot detection, capped at 60) ----
  const sampleCount = Math.min(60, Math.max(8, Math.ceil(duration * 4)));
  const sampleW = 48;
  const sampleH = Math.max(16, Math.round((sampleW * height) / width));
  const sampleCanvas = document.createElement("canvas");
  sampleCanvas.width = sampleW;
  sampleCanvas.height = sampleH;
  const sCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });

  const times: number[] = [];
  for (let i = 0; i < sampleCount; i += 1) {
    const t = Math.min(Math.max(0.001, duration - 0.03), (duration * i) / Math.max(1, sampleCount - 1));
    times.push(round2(t));
  }
  const signatures: Array<Float32Array | null> = [];
  const hists: Array<Float32Array | null> = [];
  const lumas: number[] = [];
  const centroids: Array<{ x: number; y: number }> = [];
  for (const t of times) {
    await seekVideo(video, t);
    if (!sCtx) {
      signatures.push(null);
      hists.push(null);
      lumas.push(0);
      centroids.push({ x: 0.5, y: 0.5 });
      continue;
    }
    try {
      sCtx.drawImage(video, 0, 0, sampleW, sampleH);
      signatures.push(lumaSignature(sCtx, sampleW, sampleH));
      hists.push(colorHistogram(sCtx, sampleW, sampleH));
      const stats = frameStats(sCtx, sampleW, sampleH);
      lumas.push(stats.brightness);
      centroids.push({ x: stats.cx, y: stats.cy });
    } catch {
      signatures.push(null);
      hists.push(null);
      lumas.push(0);
      centroids.push({ x: 0.5, y: 0.5 });
    }
  }
  // ---- Cut detection: adaptive threshold on luma + color-histogram delta ----
  const diffs: number[] = [];
  for (let i = 1; i < signatures.length; i += 1) {
    const a = signatures[i - 1];
    const b = signatures[i];
    const ha = hists[i - 1];
    const hb = hists[i];
    const lumaD = a && b ? signatureDiff(a, b) : 0;
    const histD = ha && hb ? histogramDiff(ha, hb) : 0;
    diffs.push(lumaD + 0.45 * histD);
  }
  const meanDiff = diffs.length ? diffs.reduce((s, v) => s + v, 0) / diffs.length : 0;
  const variance = diffs.length
    ? diffs.reduce((s, v) => s + (v - meanDiff) * (v - meanDiff), 0) / diffs.length
    : 0;
  const threshold = Math.max(0.17, meanDiff + 1.5 * Math.sqrt(variance));
  const cuts: number[] = [];
  for (let i = 0; i < diffs.length; i += 1) {
    const d = diffs[i] ?? 0;
    const t = times[i + 1] ?? 0;
    if (d >= threshold && t > 0.25 && t < duration - 0.15) {
      if (!cuts.length || t - (cuts[cuts.length - 1] as number) > 0.35) cuts.push(round2(t));
    }
  }
  if (!cuts.length) warnings.push("未检测到明显硬切：按一镜到底处理（可手动在时间轴拆分切点）。");

  const segments = segmentDuration(duration, cuts);

  // ---- Keyframes + 10% grid overlays ----
  const kfTimes: number[] = [];
  const candidates = [0.05, duration * 0.25, duration * 0.5, duration * 0.75, Math.max(0.05, duration - 0.08)];
  for (const t of candidates) {
    const safe = Math.min(Math.max(0.02, t), Math.max(0.02, duration - 0.02));
    if (!kfTimes.some((x) => Math.abs(x - safe) < 0.12)) kfTimes.push(round2(safe));
  }
  const kfW = Math.min(420, width);
  const kfH = Math.max(1, Math.round((kfW * height) / width));
  const kfCanvas = document.createElement("canvas");
  kfCanvas.width = kfW;
  kfCanvas.height = kfH;
  const kfCtx = kfCanvas.getContext("2d");
  const keyframes: ReplicaKeyframe[] = [];
  for (const t of kfTimes) {
    await seekVideo(video, t);
    if (!kfCtx) continue;
    try {
      kfCtx.drawImage(video, 0, 0, kfW, kfH);
      const plain = kfCanvas.toDataURL("image/jpeg", 0.82);
      drawGridOverlay(kfCtx, kfW, kfH);
      const grid = kfCanvas.toDataURL("image/jpeg", 0.82);
      keyframes.push({ time: t, dataUrl: plain, gridDataUrl: grid });
    } catch {
      warnings.push("该视频源受跨域限制，关键帧无法画到画布（上传本地文件即可生成 10% 网格图）。");
      break;
    }
  }

  // ---- 4×3 contact sheet ----
  let contactSheetDataUrl = "";
  try {
    const cols = 4;
    const rows = 3;
    const cellW = 160;
    const cellH = Math.max(90, Math.round((cellW * height) / width));
    const sheet = document.createElement("canvas");
    sheet.width = cols * cellW;
    sheet.height = rows * cellH;
    const sheetCtx = sheet.getContext("2d");
    if (sheetCtx) {
      sheetCtx.fillStyle = "#0B0A18";
      sheetCtx.fillRect(0, 0, sheet.width, sheet.height);
      const cells = cols * rows;
      for (let i = 0; i < cells; i += 1) {
        const t = Math.min(Math.max(0.001, duration - 0.03), (duration * i) / Math.max(1, cells - 1));
        await seekVideo(video, t);
        const x = (i % cols) * cellW;
        const y = Math.floor(i / cols) * cellH;
        try {
          sheetCtx.drawImage(video, x, y, cellW, cellH);
        } catch {
          break;
        }
        sheetCtx.fillStyle = "rgba(8, 6, 20, 0.72)";
        sheetCtx.fillRect(x + 3, y + cellH - 18, 54, 15);
        sheetCtx.fillStyle = "#FFFFFF";
        sheetCtx.font = "600 11px system-ui, sans-serif";
        sheetCtx.fillText(`${t.toFixed(1)}s`, x + 6, y + cellH - 6);
      }
      contactSheetDataUrl = sheet.toDataURL("image/jpeg", 0.78);
    }
  } catch {
    contactSheetDataUrl = "";
  }

  // ---- v0.14.12: Build detected shots (scene cut → cut) + first-frame thumbs ----
  const shotBounds: number[] = [0, ...cuts, round2(duration)];
  const shots: ReplicaShot[] = [];
  const thumbW = 96;
  const thumbH = Math.max(1, Math.round((thumbW * height) / width));
  const thumbCanvas = document.createElement("canvas");
  thumbCanvas.width = thumbW;
  thumbCanvas.height = thumbH;
  const thumbCtx = thumbCanvas.getContext("2d");
  let thumbBlocked = false;
  let shotCounter = 0;
  for (let i = 0; i + 1 < shotBounds.length; i += 1) {
    const start = round2(shotBounds[i] as number);
    const end = round2(shotBounds[i + 1] as number);
    const dur = round2(end - start);
    if (dur < 0.05) continue;
    shotCounter += 1;
    let motionSum = 0;
    let motionN = 0;
    let brightSum = 0;
    let brightN = 0;
    let cX = 0;
    let cY = 0;
    let cN = 0;
    for (let s = 0; s < times.length; s += 1) {
      const t = times[s] as number;
      if (t < start - 0.05 || t > end + 0.05) continue;
      brightSum += lumas[s] ?? 0;
      brightN += 1;
      cX += centroids[s]?.x ?? 0.5;
      cY += centroids[s]?.y ?? 0.5;
      cN += 1;
      // Only count frame diffs whose BOTH samples sit inside this shot — never
      // the cut into the next shot and never the first frame decode artifact.
      if (s > 0 && t > start + 0.05 && t < end - 0.05) {
        const prevT = times[s - 1] ?? 0;
        if (prevT >= start + 0.04) {
          motionSum += diffs[s - 1] ?? 0;
          motionN += 1;
        }
      }
    }
    let thumbDataUrl = "";
    let gridThumbUrl = "";
    if (thumbCtx && !thumbBlocked) {
      try {
        await seekVideo(video, Math.min(Math.max(0.02, start + 0.04), Math.max(0.02, duration - 0.03)));
        thumbCtx.drawImage(video, 0, 0, thumbW, thumbH);
        thumbDataUrl = thumbCanvas.toDataURL("image/jpeg", 0.72);
        drawGridOverlay(thumbCtx, thumbW, thumbH);
        gridThumbUrl = thumbCanvas.toDataURL("image/jpeg", 0.72);
      } catch {
        thumbBlocked = true;
        warnings.push("该视频源受跨域限制，分镜缩略图无法生成（上传本地文件即可）。");
      }
    }
    const motion = round2(motionN ? motionSum / motionN : 0);
    const brightness = round2(brightN ? brightSum / brightN : 0);
    const centroidX = round2(cN ? cX / cN : 0.5);
    const centroidY = round2(cN ? cY / cN : 0.5);
    const prompt = describeShotPrompt({
      index: shotCounter,
      start,
      end,
      duration: dur,
      aspectLabel: aspectLabelOf(width, height),
      aspectRatio: aspectRatioOf(width, height),
      motion,
      brightness,
      centroidX,
      centroidY,
    });
    shots.push({
      index: shotCounter,
      shot: shotCounter,
      start,
      end,
      duration: dur,
      thumbDataUrl,
      gridThumbUrl,
      prompt,
      motion,
      brightness,
      centroidX,
      centroidY,
      locked: false,
    });
  }

  // ---- Audio presence (v0.14.12: BPM / beat grid / key drop markers) ----
  let hasAudio: boolean | null = null;
  let audioPeaks: number[] = [];
  let audioBeats: number[] = [];
  let audioDrops: number[] = [];
  let audioBpm: number | null = null;
  if (isFile) {
    const audio = await analyzeAudio(source);
    hasAudio = audio.hasAudio;
    audioPeaks = audio.peaks;
    audioBeats = audio.beats;
    audioDrops = audio.drops;
    audioBpm = audio.bpm;
  } else {
    if (typeof video.mozHasAudio === "boolean") hasAudio = video.mozHasAudio;
    else if (typeof video.audioTracks?.length === "number") hasAudio = video.audioTracks.length > 0;
  }

  if (isFile) URL.revokeObjectURL(objectUrl);

  return {
    fileName,
    width,
    height,
    aspectRatio: aspectRatioOf(width, height),
    aspectLabel: aspectLabelOf(width, height),
    duration: round2(duration),
    cuts,
    segments,
    shots,
    hasAudio,
    audioPeaks,
    audioBeats,
    audioDrops,
    audioBpm,
    keyframes,
    contactSheetDataUrl,
    warnings,
    sourceKind: isFile ? "file" : "url",
  };
}

/** v0.14.12: capture a first-frame thumbnail (+ 10% grid version) for a split shot. */
export async function captureShotThumb(
  source: string,
  time: number,
): Promise<{ thumbDataUrl: string; gridThumbUrl: string }> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  if (!source.startsWith("blob:") && !source.startsWith("data:")) video.crossOrigin = "anonymous";
  video.src = source;
  try {
    await waitForEvent(video, "loadedmetadata", 10000);
    const w = video.videoWidth || 96;
    const h = video.videoHeight || 96;
    const tw = 96;
    const th = Math.max(1, Math.round((tw * h) / w));
    const canvas = document.createElement("canvas");
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext("2d");
    await seekVideo(video, Math.max(0.02, time));
    if (!ctx) return { thumbDataUrl: "", gridThumbUrl: "" };
    ctx.drawImage(video, 0, 0, tw, th);
    const thumbDataUrl = canvas.toDataURL("image/jpeg", 0.72);
    drawGridOverlay(ctx, tw, th);
    const gridThumbUrl = canvas.toDataURL("image/jpeg", 0.72);
    return { thumbDataUrl, gridThumbUrl };
  } catch {
    return { thumbDataUrl: "", gridThumbUrl: "" };
  } finally {
    try {
      video.pause();
      video.removeAttribute("src");
      video.load();
    } catch {
      /* ignore */
    }
  }
}

/** A no-media placeholder analysis used in tests / before a video is chosen. */
export function emptyReplicaAnalysis(): ReplicaAnalysis {
  return {
    fileName: "",
    width: 1080,
    height: 1920,
    aspectRatio: "9:16",
    aspectLabel: "9:16 竖屏",
    duration: 0,
    cuts: [],
    segments: [],
    shots: [],
    hasAudio: null,
    audioPeaks: [],
    audioBeats: [],
    audioDrops: [],
    audioBpm: null,
    keyframes: [],
    contactSheetDataUrl: "",
    warnings: [],
    sourceKind: "file",
  };
}

export function fileNameAscii(title: string): string {
  const cleaned = title.replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned || "v01_first_frame";
}

// ------------------------------------------------- canvas node specs (auto-wire)

export const CANVAS_ASPECTS = ["9:16", "16:9", "1:1", "3:4", "4:5", "4:3", "21:9"] as const;
export type CanvasAspect = (typeof CANVAS_ASPECTS)[number];

export function canvasAspectFor(a: ReplicaAnalysis): CanvasAspect {
  const hit = CANVAS_ASPECTS.find((x) => x === a.aspectRatio);
  if (hit) return hit;
  if (a.height > a.width) return "9:16";
  if (a.width > a.height) return "16:9";
  return "1:1";
}

export type ReplicaNodeSpec = {
  kind: "text" | "image" | "video";
  title: string;
  content: string;
  genKind: "text" | "image" | "video";
  genModel: string;
  duration: number;
  aspect: CanvasAspect;
  resolution: string;
  mediaUrl: string;
  status: "draft" | "done";
  referenceVideo: boolean;
};

export type ReplicaCanvasSpecs = {
  nodes: ReplicaNodeSpec[];
  edges: Array<[number, number]>;
  /** Which node index is the 首帧 image node (or -1). */
  firstFrameIndex: number;
  /** Video node indices in order. */
  videoIndices: number[];
};

export type ReplicaAtlasRef = {
  kindLabel: string;
  title: string;
  prompt: string;
  imageUrl: string;
  thumbUrl: string;
};

export type ReplicaBuildPayload = {
  pack: ReplicaPromptPack;
  analysis: ReplicaAnalysis;
  mode: ReplicaMode;
  faceSwap: boolean;
  faceRefUrl: string;
  faceRefName: string;
  title: string;
  /** v0.14.12: edited shot-derived segments (defaults to pack.segments). */
  segments?: ReplicaSegment[];
  /** v0.14.12: only redo this shot (1-based); others preserved. */
  reworkOnlyShot?: number | null;
  /** v0.14.12: reference-library pick (角色卡 / 服装 / 姿势 / 人像). */
  atlasRef?: ReplicaAtlasRef | null;
};

/** Build the wired Canvas pipeline: 原片拆解 + 干净首帧 Muse Image 2 (+换脸参考图) → Muse Video 2 复刻节点。 */
export function buildReplicaNodeSpecs(payload: ReplicaBuildPayload): ReplicaCanvasSpecs {
  const { pack, analysis, mode, faceSwap, faceRefUrl, faceRefName } = payload;
  const aspect = canvasAspectFor(analysis);
  const allSegs: ReplicaSegment[] = payload.segments?.length
    ? payload.segments
    : pack.segments?.length
      ? pack.segments
      : analysis.segments.length
        ? analysis.segments
        : [{ index: 1, start: 0, end: analysis.duration, duration: analysis.duration }];
  const reworkOnly = payload.reworkOnlyShot ?? null;
  let active: ReplicaSegment[];
  let skipped: ReplicaSegment[];
  if (reworkOnly != null) {
    active = allSegs.filter((s) => (s.shot ?? s.index) === reworkOnly && !s.locked);
    skipped = allSegs.filter((s) => !active.includes(s));
  } else {
    active = allSegs.filter((s) => !s.locked);
    skipped = allSegs.filter((s) => s.locked);
  }
  const maxShot = allSegs.reduce((m, s) => Math.max(m, s.shot ?? s.index), 1);
  const nodes: ReplicaNodeSpec[] = [];
  const edges: Array<[number, number]> = [];

  const overviewLines = [pack.overview];
  if (skipped.length) {
    overviewLines.push(
      "",
      `【保留原片 · 不重跑】${skipped
        .map((s) => `第${s.index}段（镜头${s.shot ?? s.index} ${s.start.toFixed(2)}–${s.end.toFixed(2)}s）`)
        .join(" / ")}`,
    );
  }
  if (reworkOnly != null) overviewLines.push("", `【仅重做这一段】镜头 ${reworkOnly}（其余镜头保留原片）`);

  // 0) Overview text node (context / checklist / pitfalls)
  nodes.push({
    kind: "text",
    title: "原片拆解速览",
    content: [...overviewLines, "", "【终检清单】", ...pack.checklist.map((c) => `- [ ] ${c}`)].join("\n").slice(0, 19000),
    genKind: "text",
    genModel: "Muse 文本",
    duration: 10,
    aspect,
    resolution: "2K",
    mediaUrl: "",
    status: "draft",
    referenceVideo: false,
  });

  let faceRefIndex = -1;
  if (faceSwap && faceRefUrl) {
    faceRefIndex = nodes.length;
    const atlas = payload.atlasRef ?? null;
    nodes.push({
      kind: "image",
      title: atlas ? `参考图 · ${atlas.kindLabel}` : "换脸参考图",
      content: atlas
        ? [
            `参考库设定（${atlas.kindLabel} · ${atlas.title}）：`,
            atlas.prompt,
            "",
            "人物 / 服装 / 姿势以此参考图为准；发型、妆容、动作、场景和画质按视频提示词执行。",
          ].join("\n").slice(0, 19000)
        : "换脸锁脸参考图：严格保持参考图中人物的脸型、五官和长相一致，是同一个人；发型、妆容、服装、动作、场景和画质全部按提示词来画。",
      genKind: "image",
      genModel: "muse-image-2.0",
      duration: 10,
      aspect,
      resolution: "2K",
      mediaUrl: faceRefUrl,
      status: "done",
      referenceVideo: false,
    });
  }

  const firstFrameIndex = nodes.length;
  nodes.push({
    kind: "image",
    title: faceSwap && faceRefName ? `干净首帧 · 换脸锁脸` : "干净首帧 · Muse Image 2",
    content: pack.cleanFirstFramePrompt,
    genKind: "image",
    genModel: "muse-image-2.0",
    duration: 10,
    aspect,
    resolution: "2K",
    mediaUrl: "",
    status: "draft",
    referenceVideo: false,
  });
  if (faceRefIndex >= 0) edges.push([faceRefIndex, firstFrameIndex]);

  const videoIndices: number[] = [];
  const prompts = faceSwap ? pack.planBSegments : pack.planASegments;
  const packSegs = pack.segments?.length ? pack.segments : allSegs;
  let prevVideo = -1;
  for (const seg of active) {
    const promptIdx = packSegs.findIndex((p) => p.index === seg.index);
    const prompt =
      prompts[promptIdx >= 0 ? promptIdx : 0] ?? prompts[prompts.length - 1] ?? pack.planA;
    const idx = nodes.length;
    videoIndices.push(idx);
    const shotNo = seg.shot ?? seg.index;
    const label =
      maxShot > 1
        ? `复刻镜头 ${shotNo}/${maxShot} · ${seg.start.toFixed(1)}–${seg.end.toFixed(1)}s${reworkOnly != null ? " · 仅重做这一段" : ""}`
        : "视频复刻 · Muse Video 2";
    nodes.push({
      kind: "video",
      title: label,
      content: prompt.slice(0, 19500),
      genKind: "video",
      genModel: "muse-video-2.0",
      duration: Math.max(4, Math.min(30, Math.round(seg.duration || 10))),
      aspect,
      resolution: "720p",
      mediaUrl: "",
      status: "draft",
      referenceVideo: false,
    });
    // First video node is driven by the clean first frame; later segments
    // continue from the previous segment's output.
    if (prevVideo < 0) {
      edges.push([firstFrameIndex, idx]);
      if (faceRefIndex >= 0) edges.push([faceRefIndex, idx]);
    } else {
      edges.push([prevVideo, idx]);
    }
    prevVideo = idx;
  }

  // Keep the overview text node at the left, not wired into generation, so
  // it never pollutes the I2V prompt.
  void mode;

  return { nodes, edges, firstFrameIndex, videoIndices };
}
