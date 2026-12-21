// 工具箱: one-click entry points borrowed from mainstream AI canvas
// workflows, reworded in our own terms and wired to the canvas's
// real generation queue (no copy-prompt path anywhere):
//
//  1. 参考图复刻风格 — upload a reference image + say what to draw;
//     the canvas builds 参考图 → 风格分析（文本） → 同风格生成（图片）
//     nodes and enqueues both generations for real.
//  2. 声音复刻配音 — upload a voice sample + lines; builds
//     声音样本 → 配音节点 and generates through the existing audio
//     generation, matching the sample's timbre as closely as the
//     audio tool allows (honest copy: not a guaranteed exact clone).
//  3. 语音转写 — record in-browser or upload audio; builds
//     音频 → 转写文本 nodes and fills the text node from the real
//     transcription job (requestTranscription → faster-whisper).
//  4. 本地部署 — honest status + export a canvas data package for
//     backup/migration. The canvas itself runs in the Muse space;
//     this page never pretends it is already running locally.
//
//  5. 对标反推 — upload a benchmark video + optional adaptation
//     direction; builds 对标视频 → 剧情结构反推 / 剪辑逻辑反推 /
//     提示词模板 → 改编分镜脚本 nodes and enqueues the three text
//     analyses for real (the generating agent downloads the video,
//     extracts frames and transcribes audio before writing).
//
// 选段合成细化 lives in the compose node's generator panel
// (App.tsx EditPlanEditor), next to the clips it edits.
//  6. 热舞导演 — upload a reference image + BPM/style/one-liner;
//     builds 参考图 → 热舞锚点 → 热舞视频·10s → 抽帧验收 nodes with
//     the locked spec/composition/anchors/beat-axis prompt and
//     enqueues anchor analysis + the 10s video for real.
//
// 导演台/剪辑台 + 时间轴同屏 + 按目标时长精剪 live in
// directorDesk.tsx.
//
//  7. 电商工坊 — multi-reference mode: upload up to 9 product
//     photos, each tagged 主图 / 细节 / 场景， + name/selling
//     points/platform/price, tick the outputs wanted （白底图 /
//     场景图 / 主图套图 / 详情页长图 / 模特上身 / 带货短视频脚本+
//     生成 / 直播切片标题）; builds 商品参考图（多参） + 商品信息 →
//     each output node and enqueues every ticked generation for
//     real, ALL reference photos passed into every generation
//     （主图锁整体外观、细节锁材质做工、场景只作氛围参考）.
//     No photo at all is fine too: pure-text mode takes a written
//     商品外观描述， generates a 商品定版图 from it first, and every
//     output embeds the same appearance spec so the product stays
//     one consistent item across 白底/场景/套图/详情页. Either way,
//     clicking 生成 builds the chain, auto-closes this dialog and
//     locates the new nodes on the canvas — no manual close.

import { useCallback, useEffect, useRef, useState } from "react";
import { bytesToBase64, fileToBase64 } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import {
IconAudio,
IconBolt,
IconCart,
IconCheck,
IconChevronLeft,
IconChevronRight,
IconDownload,
IconImage,
IconMic,
IconStop,
IconTarget,
IconUpload,
IconVolume,
IconX,
} from "./icons";

const FIELDS = actionFields<typeof Actions>();

export type PowerToolKind =
  | "commerce"
  | "benchmark"
  | "hotdance"
  | "style"
  | "voice"
  | "transcribe"
  | "local";

// 电商工坊 outputs the user can tick; each becomes real node(s) +
// generation task(s) on the canvas (video = script + video, 2 tasks).
export type CommerceOutput =
  | "white"
  | "scene"
  | "mainset"
  | "detail"
  | "model"
  | "video"
  | "livetitles";

// 产出尺寸自己选，不再固定： every image/video output (and the
// pure-text 定版图） carries its own aspect, defaulting to the
// platform-common size for that output.
export type CommerceAspect = "1:1" | "3:4" | "4:5" | "4:3" | "9:16" | "16:9";

export const COMMERCE_ASPECT_OPTIONS: CommerceAspect[] = [
  "1:1",
  "3:4",
  "4:5",
  "4:3",
  "9:16",
  "16:9",
];

export const COMMERCE_VIDEO_ASPECT_OPTIONS: CommerceAspect[] = [
  "9:16",
  "16:9",
  "1:1",
  "3:4",
  "4:5",
];

export type CommerceAspectKey = CommerceOutput | "anchor";

export const COMMERCE_DEFAULT_ASPECTS: Record<CommerceAspectKey, CommerceAspect> = {
  anchor: "1:1",
  white: "1:1",
  scene: "3:4",
  mainset: "1:1",
  detail: "3:4",
  model: "3:4",
  video: "9:16",
  livetitles: "3:4",
};

// 对标反推 / 对标换品 options: swapProduct keeps the benchmark's
// structure/rhythm/composition and replaces only the product with
// the user's own (photo + name + selling points).
export type BenchmarkOptions = {
  direction: string;
  swapProduct: boolean;
  productName: string;
  sellingPoints: string;
  productFile: File | null;
};

export type CommerceOptions = {
  productName: string;
  sellingPoints: string;
  platform: string;
  price: string;
  modelStyle: string;
  outputs: CommerceOutput[];
  // Written appearance spec. In pure-text mode (no reference
  // photo) the 定版图 and every output are generated from this
  // description; left empty it is auto-drafted from the product
  // name alone. Optional supplement when photos exist.
  productDesc: string;
  // Per-output aspect the user picked （尺寸自己选）.
  aspects: Record<CommerceAspectKey, CommerceAspect>;
  // True when selling points / appearance were auto-drafted from
  // the name: the brief node says so, for the user to verify.
  autoDrafted: boolean;
};

// 多参模式： each reference photo carries a role so generation
// knows what to lock from it. 主图 locks the whole appearance,
// 细节 locks material/structure/ports, 场景 is atmosphere only.
export type CommerceRefRole = "main" | "detail" | "scene";

export type CommerceRefImage = {
  file: File;
  role: CommerceRefRole;
};

export const COMMERCE_REF_ROLE_META: Array<{
  key: CommerceRefRole;
  label: string;
  hint: string;
}> = [
  { key: "main", label: "主图", hint: "锁定整体款式/配色/Logo" },
  { key: "detail", label: "细节", hint: "锁定材质/做工/接口特写" },
  { key: "scene", label: "场景", hint: "只参考使用场景氛围" },
];

// Canvas-wide reference-image cap is 10 per generation; the
// workshop keeps one slot of headroom.
export const COMMERCE_REF_MAX = 9;

export const COMMERCE_OUTPUT_META: Array<{
  key: CommerceOutput;
  label: string;
  hint: string;
  tasks: number;
}> = [
  { key: "white", label: "白底图", hint: "纯白底主图，平台上架用", tasks: 1 },
  { key: "scene", label: "场景图", hint: "生活化使用场景，氛围感", tasks: 1 },
  { key: "mainset", label: "主图套图", hint: "5 张：卖点/场景/细节/对比/规格", tasks: 1 },
  { key: "detail", label: "详情页长图", hint: "竖版长图：卖点→图解→规格", tasks: 1 },
  { key: "model", label: "模特上身", hint: "真人上身/手持展示", tasks: 1 },
  { key: "video", label: "带货短视频", hint: "口播脚本 + 15秒竖版生成", tasks: 2 },
  { key: "livetitles", label: "直播切片标题", hint: "10 个标题+封面大字+话术", tasks: 1 },
];


// Downscale + re-encode the product photo to JPEG for the vision
// recognition action (accepts jpeg/png only, and a 1024px copy is
// plenty to read appearance/packaging text). Falls back to the raw
// file bytes when it is already jpeg/png.
async function productImageForRecognition(
  file: File,
): Promise<{ dataBase64: string; mimeType: string }> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.85),
    );
    if (!blob) throw new Error("encode failed");
    return {
      dataBase64: bytesToBase64(new Uint8Array(await blob.arrayBuffer())),
      mimeType: "image/jpeg",
    };
  } catch {
    const { dataBase64, mimeType } = await fileToBase64(file);
    return { dataBase64, mimeType };
  }
}

type RecognizedProduct = {
  productName: string;
  category: string;
  sellingPoints: string[];
  visibleText: string;
  uncertain: string[];
};

const COMMERCE_PLATFORMS = ["抖音", "小红书", "淘宝/天猫", "拼多多", "快手", "视频号"] as const;
const COMMERCE_MODEL_STYLES = ["女模特上身", "男模特上身", "手持展示", "手部特写"] as const;

const TABS: Array<{ kind: PowerToolKind; label: string; desc: string }> = [
  { kind: "commerce", label: "电商工坊", desc: "多参商品图或纯文字描述 → 白底/场景/套图/详情/模特/带货视频/直播标题" },
  { kind: "benchmark", label: "对标反推/换品", desc: "对标视频 → 结构/剪辑/模板，可换成你的商品" },
  { kind: "hotdance", label: "热舞导演", desc: "参考图 + 一句话 → 10秒竖屏热舞" },
  { kind: "style", label: "风格复刻", desc: "参考图 → 分析风格 → 同风格生成" },
  { kind: "voice", label: "声音复刻", desc: "声音样本 + 台词 → 配音节点" },
  { kind: "transcribe", label: "语音转写", desc: "录音 / 上传音频 → 文字节点" },
  { kind: "local", label: "本地部署", desc: "数据包导出与本地版说明" },
];

const ASPECT_OPTIONS = ["9:16", "16:9", "1:1", "3:4"] as const;
export type PowerAspect = (typeof ASPECT_OPTIONS)[number];

function FilePick({
  label,
  accept,
  file,
  onPick,
  hint,
}: {
  label: string;
  accept: string;
  file: File | null;
  onPick: (file: File | null) => void;
  hint: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <div>
      <span className="mb-1.5 block text-xs font-medium text-[var(--dim)]">{label}</span>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        aria-label={label}
        className="hidden"
        onChange={(e) => {
          onPick(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        aria-label={file ? `${label}：已选 ${file.name}，点击更换` : `${label}：点击选择文件`}
        onClick={() => inputRef.current?.click()}
        className="flex min-h-12 w-full items-center gap-2.5 rounded-2xl border border-dashed border-white/20 bg-black/30 px-3.5 py-2.5 text-left text-sm transition hover:border-cyan-300/50 hover:bg-black/40"
      >
        <span className="shrink-0 text-cyan-300">
          <IconUpload size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {file ? file.name : "点击选择文件"}
          </span>
          <span className="block text-xs text-[var(--dim)]">
            {file
              ? `${(file.size / 1024 / 1024).toFixed(2)} MB · 点这里可以换一个`
              : hint}
          </span>
        </span>
        {file && (
          <span className="shrink-0 text-emerald-300">
            <IconCheck size={16} />
          </span>
        )}
      </button>
    </div>
  );
}

// 工具箱页签条左右滑动 (2026-12-19, user screenshot of the tab
// strip cut off at 语音…:「这个是不是加个左右滑动的功能呢」):
// touch swipes natively (overflow-x), mouse/pen drags to scroll
// (a real drag suppresses the tab click it ends on), vertical
// mouse wheel converts to horizontal, edge fades + ‹ › arrows
// appear only on the side that still has tabs hidden, and the
// selected tab auto-scrolls into view when it would be clipped.
function PowerToolTabStrip({
  kind,
  onSwitch,
}: {
  kind: PowerToolKind;
  onSwitch: (kind: PowerToolKind) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startLeft: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(false);
  const [dragging, setDragging] = useState(false);

  const syncEdges = () => {
    const el = scrollerRef.current;
    if (!el) return;
    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  };

  // Wheel: vertical wheel over the strip scrolls it sideways.
  // Non-passive listener so the page behind doesn't scroll too.
  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
      const delta = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit;
      if (!delta) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(syncEdges) : null;
    ro?.observe(el);
    syncEdges();
    return () => {
      el.removeEventListener("wheel", onWheel);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Selected tab clipped (e.g. opened straight on 本地部署, or
  // picked while half-hidden) → scroll it fully into view,
  // clear of the arrow/fade zone.
  useEffect(() => {
    const el = scrollerRef.current;
    const tab = el?.querySelector<HTMLElement>(`[data-power-tab="${kind}"]`);
    if (!el || !tab) return;
    const raf = requestAnimationFrame(() => {
      const box = el.getBoundingClientRect();
      const rect = tab.getBoundingClientRect();
      if (rect.left < box.left + 40 || rect.right > box.right - 40) {
        el.scrollTo({
          left: el.scrollLeft + (rect.left - box.left) - (box.width - rect.width) / 2,
          behavior: "smooth",
        });
      }
      syncEdges();
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const nudge = (dir: 1 | -1) => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(180, el.clientWidth * 0.6), behavior: "smooth" });
  };

  const arrowCls =
    "absolute top-[26px] z-20 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-[#141b2c]/90 text-white shadow-lg backdrop-blur transition hover:bg-[#1e2942] active:scale-95";

  return (
    <div className="relative">
      <div
        ref={scrollerRef}
        role="tablist"
        aria-label="工具箱功能（可左右滑动）"
        onScroll={syncEdges}
        onPointerDown={(e) => {
          // Touch keeps native swipe scrolling; only mouse/pen drag.
          if (e.pointerType === "touch" || e.button !== 0) return;
          const el = scrollerRef.current;
          if (!el || el.scrollWidth <= el.clientWidth) return;
          dragRef.current = { startX: e.clientX, startLeft: el.scrollLeft, moved: false };
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;
          const el = scrollerRef.current;
          if (!drag || !el) return;
          const dx = e.clientX - drag.startX;
          if (Math.abs(dx) > 4 && !drag.moved) {
            drag.moved = true;
            setDragging(true);
            // Capture only once it is really a drag: capturing on
            // pointerdown would steal the plain tab click.
            try {
              el.setPointerCapture(e.pointerId);
            } catch {
              /* pointer already gone */
            }
          }
          if (drag.moved) el.scrollLeft = drag.startLeft - dx;
        }}
        onPointerUp={() => {
          if (dragRef.current?.moved) {
            suppressClickRef.current = true;
            window.setTimeout(() => {
              suppressClickRef.current = false;
            }, 0);
          }
          dragRef.current = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          setDragging(false);
        }}
        onClickCapture={(e) => {
          if (suppressClickRef.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        className={`no-scrollbar flex gap-1.5 overflow-x-auto px-5 pb-3 pt-1 select-none [overscroll-behavior-x:contain] [touch-action:pan-x_pan-y] ${
          dragging ? "cursor-grabbing" : "cursor-grab"
        }`}
      >
        {TABS.map((tab) => (
          <button
            key={tab.kind}
            type="button"
            role="tab"
            data-power-tab={tab.kind}
            aria-selected={kind === tab.kind}
            aria-label={`工具箱：${tab.label}`}
            onClick={() => onSwitch(tab.kind)}
            className={`min-h-11 shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm transition active:scale-[0.98] ${
              kind === tab.kind
                ? "bg-white font-semibold text-black"
                : "bg-white/6 text-[#c9c9d1] hover:bg-white/10 hover:text-white"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {canLeft && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 z-10 w-14 bg-gradient-to-r from-[#0c111d]/95 via-[#0c111d]/60 to-transparent"
          />
          <button
            type="button"
            aria-label="工具箱页签向左滑动"
            onClick={() => nudge(-1)}
            className={`${arrowCls} left-1.5`}
          >
            <IconChevronLeft size={17} />
          </button>
        </>
      )}
      {canRight && (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 z-10 w-14 bg-gradient-to-l from-[#0c111d]/95 via-[#0c111d]/60 to-transparent"
          />
          <button
            type="button"
            aria-label="工具箱页签向右滑动"
            onClick={() => nudge(1)}
            className={`${arrowCls} right-1.5`}
          >
            <IconChevronRight size={17} />
          </button>
        </>
      )}
    </div>
  );
}

export function PowerToolsPanel({
  kind,
  onKindChange,
  onClose,
  canvasTitle,
  nodeCount,
  mediaCount,
  onCommerce,
  onBenchmark,
  onHotDance,
  onStyleReplica,
  onVoiceClone,
  onTranscribe,
  onExportPackage,
  onExportJson,
}: {
  kind: PowerToolKind;
  onKindChange: (kind: PowerToolKind) => void;
  onClose: () => void;
  canvasTitle: string;
  nodeCount: number;
  mediaCount: number;
  onCommerce: (refs: CommerceRefImage[], options: CommerceOptions) => Promise<void>;
  onBenchmark: (file: File, options: BenchmarkOptions) => Promise<void>;
  onHotDance: (file: File, bpm: number, style: string, idea: string) => Promise<void>;
  onStyleReplica: (file: File, subject: string, aspect: PowerAspect) => Promise<void>;
  onVoiceClone: (file: File, lines: string, voiceDesc: string) => Promise<void>;
  onTranscribe: (file: File) => Promise<void>;
  onExportPackage: () => void;
  onExportJson: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  // 电商工坊 form — 多参参考图： up to COMMERCE_REF_MAX photos,
  // each tagged 主图/细节/场景. Zero photos = 纯文字模式 (the
  // written 外观描述 drives 定版图 + every output).
  type CommerceRefDraft = {
    id: string;
    file: File;
    role: CommerceRefRole;
    preview: string;
  };
  const [commerceRefs, setCommerceRefs] = useState<CommerceRefDraft[]>([]);
  const commerceRefsRef = useRef<CommerceRefDraft[]>([]);
  commerceRefsRef.current = commerceRefs;
  const commerceRefInputRef = useRef<HTMLInputElement | null>(null);
  const [productName, setProductName] = useState("");
  const [productDesc, setProductDesc] = useState("");
  const [sellingPoints, setSellingPoints] = useState("");
  const [commercePlatform, setCommercePlatform] = useState<string>("抖音");
  const [commercePrice, setCommercePrice] = useState("");
  const [modelStyle, setModelStyle] = useState<string>("女模特上身");
  const [commerceOutputs, setCommerceOutputs] = useState<CommerceOutput[]>([
    "white",
    "scene",
    "mainset",
    "video",
  ]);
  // 尺寸自己选： per-output aspect, platform-common defaults.
  const [commerceAspects, setCommerceAspects] = useState<
    Record<CommerceAspectKey, CommerceAspect>
  >({ ...COMMERCE_DEFAULT_ASPECTS });

  // The 主图 (or first photo) drives auto-recognition.
  const commerceFile =
    commerceRefs.find((r) => r.role === "main")?.file ??
    commerceRefs[0]?.file ??
    null;

  const addCommerceFiles = useCallback((picked: File[]) => {
    const images = picked.filter((f) => f.type.startsWith("image/"));
    if (!images.length) {
      setError("选的不是图片文件，商品参考图请选 JPG/PNG 等图片。");
      return;
    }
    setError("");
    setCommerceRefs((cur) => {
      const seen = new Set(
        cur.map((r) => `${r.file.name}:${r.file.size}:${r.file.lastModified}`),
      );
      const next = [...cur];
      for (const file of images) {
        if (next.length >= COMMERCE_REF_MAX) break;
        const key = `${file.name}:${file.size}:${file.lastModified}`;
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({
          id: `${key}:${Math.random().toString(36).slice(2, 8)}`,
          file,
          // First photo ever added is the 主图； later ones start
          // as 细节 and the user re-tags as needed.
          role: next.length === 0 ? "main" : "detail",
          preview: URL.createObjectURL(file),
        });
      }
      return next;
    });
  }, []);

  const removeCommerceRef = useCallback((id: string) => {
    setCommerceRefs((cur) => {
      const gone = cur.find((r) => r.id === id);
      if (gone) URL.revokeObjectURL(gone.preview);
      return cur.filter((r) => r.id !== id);
    });
  }, []);

  const setCommerceRefRole = useCallback((id: string, role: CommerceRefRole) => {
    setCommerceRefs((cur) => cur.map((r) => (r.id === id ? { ...r, role } : r)));
  }, []);

  // Revoke preview URLs when the panel unmounts (incl. the
  // auto-close right after 生成）.
  useEffect(
    () => () => {
      commerceRefsRef.current.forEach((r) => URL.revokeObjectURL(r.preview));
    },
    [],
  );

  // 自动识别： uploading a product photo vision-reads it and
  // drafts 商品名称/品类/核心卖点 (visible appearance and
  // packaging text only, no invented specs). Empty fields fill
  // automatically; anything the user already typed is never
  // overwritten — the recognized draft stays visible with a
  // 一键填入 button, and everything remains editable.
  const [recognizing, setRecognizing] = useState(false);
  const [recognized, setRecognized] = useState<RecognizedProduct | null>(null);
  const [recognizeError, setRecognizeError] = useState("");
  const productNameRef = useRef("");
  productNameRef.current = productName;
  const sellingPointsRef = useRef("");
  sellingPointsRef.current = sellingPoints;
  const recognizedForRef = useRef("");
  const recognizeSeqRef = useRef(0);
  const [recognizeFillNote, setRecognizeFillNote] = useState("");

  const applyRecognized = useCallback((result: RecognizedProduct, overwrite: boolean) => {
    const filledName = Boolean(
      result.productName && (overwrite || !productNameRef.current.trim()),
    );
    const filledPoints = Boolean(
      result.sellingPoints.length && (overwrite || !sellingPointsRef.current.trim()),
    );
    if (filledName) setProductName(result.productName);
    if (filledPoints) setSellingPoints(result.sellingPoints.join("\n"));
    if (!result.sellingPoints.length) {
      setRecognizeFillNote("没识别出卖点，请手动填写核心卖点。");
    } else if (filledName || filledPoints) {
      setRecognizeFillNote("名称和卖点已自动填充（只写图上看得见的，没编参数功效），请核对后修改。");
    } else {
      setRecognizeFillNote("已保留你填写的内容没覆盖，想用识别结果点「一键填入识别结果」。");
    }
  }, []);

  const recognizeCommerceFile = useCallback(
    async (file: File) => {
      // Sequence guard: a slow recognition of an earlier photo
      // must never overwrite the current photo's result/form.
      const seq = ++recognizeSeqRef.current;
      setRecognizing(true);
      setRecognizeError("");
      try {
        const { dataBase64, mimeType } = await productImageForRecognition(file);
        const result = await api.recognizeProductImage({
          dataBase64,
          mimeType,
          hintName: productNameRef.current.trim(),
        });
        if (recognizeSeqRef.current !== seq) return;
        setRecognized(result);
        applyRecognized(result, false);
      } catch (e) {
        if (recognizeSeqRef.current !== seq) return;
        setRecognizeError(
          e instanceof Error ? `自动识别没成功：${e.message}。可以手动填写，或点重新识别。` : "自动识别没成功，可以手动填写。",
        );
      } finally {
        if (recognizeSeqRef.current === seq) setRecognizing(false);
      }
    },
    [applyRecognized],
  );

  useEffect(() => {
    if (!commerceFile) {
      recognizeSeqRef.current += 1;
      setRecognizing(false);
      setRecognized(null);
      setRecognizeError("");
      setRecognizeFillNote("");
      recognizedForRef.current = "";
      return;
    }
    const key = `${commerceFile.name}:${commerceFile.size}:${commerceFile.lastModified}`;
    if (recognizedForRef.current === key) return;
    recognizedForRef.current = key;
    void recognizeCommerceFile(commerceFile);
  }, [commerceFile, recognizeCommerceFile]);

  // 按名称自动补全： no reference photo and only a product name
  // typed → draft generic selling points + appearance spec from
  // the name (draftCommerceByName, no invented specs/efficacy).
  // Auto-fires after typing pauses when a field is still empty;
  // the button forces it anytime. Only empty fields fill
  // automatically — anything typed stays, with 一键填入 to
  // overwrite. Everything remains editable.
  type DraftedProduct = {
    category: string;
    sellingPoints: string[];
    appearanceDesc: string;
    uncertain: string[];
  };
  const [drafting, setDrafting] = useState(false);
  const [drafted, setDrafted] = useState<DraftedProduct | null>(null);
  const [draftError, setDraftError] = useState("");
  const [draftNote, setDraftNote] = useState("");
  const [autoDrafted, setAutoDrafted] = useState(false);
  const productDescRef = useRef("");
  productDescRef.current = productDesc;
  const draftedForRef = useRef("");
  const draftSeqRef = useRef(0);

  const applyDraft = useCallback((result: DraftedProduct, overwrite: boolean) => {
    const filledPoints = Boolean(
      result.sellingPoints.length && (overwrite || !sellingPointsRef.current.trim()),
    );
    const filledDesc = Boolean(
      result.appearanceDesc && (overwrite || !productDescRef.current.trim()),
    );
    if (filledPoints) setSellingPoints(result.sellingPoints.join("\n"));
    if (filledDesc) setProductDesc(result.appearanceDesc);
    if (filledPoints || filledDesc) {
      setAutoDrafted(true);
      setDraftNote(
        "卖点和外观已按商品名称自动补全（通用卖点，没编参数功效），请核对修改后再生成。",
      );
    } else {
      setDraftNote("已保留你填写的内容没覆盖，想用补全结果点「一键填入补全结果」。");
    }
    return { filledPoints, filledDesc };
  }, []);

  const draftByName = useCallback(
    async (name: string): Promise<DraftedProduct | null> => {
      const seq = ++draftSeqRef.current;
      setDrafting(true);
      setDraftError("");
      try {
        const result = await api.draftCommerceByName({
          productName: name,
          platform: commercePlatform,
          hintDesc: productDescRef.current.trim(),
          hintPoints: sellingPointsRef.current.trim(),
        });
        if (draftSeqRef.current !== seq) return null;
        setDrafted(result);
        draftedForRef.current = name;
        applyDraft(result, false);
        return result;
      } catch (e) {
        if (draftSeqRef.current !== seq) return null;
        setDraftError(
          e instanceof Error
            ? `自动补全没成功：${e.message}。可以手动填写，或点重新补全。`
            : "自动补全没成功，可以手动填写。",
        );
        return null;
      } finally {
        if (draftSeqRef.current === seq) setDrafting(false);
      }
    },
    [applyDraft, commercePlatform],
  );

  // Name-only auto-complete: typing a name with no reference
  // photo and an empty 卖点/外观 field drafts both after a short
  // pause, so 输入商品名称即可.
  useEffect(() => {
    const name = productName.trim();
    if (commerceRefs.length > 0) return;
    if (name.length < 2) return;
    if (sellingPoints.trim() && productDesc.trim()) return;
    if (draftedForRef.current === name) return;
    const timer = window.setTimeout(() => {
      void draftByName(name);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [productName, commerceRefs.length, sellingPoints, productDesc, draftByName]);

  const toggleCommerceOutput = (key: CommerceOutput) =>
    setCommerceOutputs((cur) =>
      cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key],
    );
  // Pure-text mode adds one 商品定版图 task ahead of the outputs.
  const commerceTaskCount =
    COMMERCE_OUTPUT_META.filter((m) => commerceOutputs.includes(m.key)).reduce(
      (sum, m) => sum + m.tasks,
      0,
    ) + (commerceRefs.length === 0 ? 1 : 0);

  // 对标反推 form
  const [benchmarkFile, setBenchmarkFile] = useState<File | null>(null);
  const [benchmarkDirection, setBenchmarkDirection] = useState("");
  const [benchmarkSwap, setBenchmarkSwap] = useState(false);
  const [benchmarkProductName, setBenchmarkProductName] = useState("");
  const [benchmarkSellingPoints, setBenchmarkSellingPoints] = useState("");
  const [benchmarkProductFile, setBenchmarkProductFile] = useState<File | null>(null);

  // 热舞导演 form
  const [hotFile, setHotFile] = useState<File | null>(null);
  const [hotBpm, setHotBpm] = useState(120);
  const [hotStyle, setHotStyle] = useState("爵士热舞");
  const [hotIdea, setHotIdea] = useState("");
  const [hotPreview, setHotPreview] = useState("");

  useEffect(() => {
    if (!hotFile) {
      setHotPreview("");
      return;
    }
    const url = URL.createObjectURL(hotFile);
    setHotPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [hotFile]);

  // 风格复刻 form
  const [styleFile, setStyleFile] = useState<File | null>(null);
  const [styleSubject, setStyleSubject] = useState("");
  const [styleAspect, setStyleAspect] = useState<PowerAspect>("9:16");
  const [stylePreview, setStylePreview] = useState("");

  // 声音复刻 form
  const [voiceFile, setVoiceFile] = useState<File | null>(null);
  const [voiceLines, setVoiceLines] = useState("");
  const [voiceDesc, setVoiceDesc] = useState("");

  // 语音转写 form
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (!styleFile) {
      setStylePreview("");
      return;
    }
    const url = URL.createObjectURL(styleFile);
    setStylePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [styleFile]);

  useEffect(() => {
    if (!recording) return;
    setRecordSecs(0);
    const timer = window.setInterval(() => setRecordSecs((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(
    () => () => {
      try {
        if (recorderRef.current && recorderRef.current.state !== "inactive") {
          recorderRef.current.stop();
        }
      } catch {
        /* already stopped */
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  const switchKind = (next: PowerToolKind) => {
    setError("");
    setDone("");
    onKindChange(next);
  };

  const run = async (fn: () => Promise<void>, okText: string) => {
    setBusy(true);
    setError("");
    setDone("");
    try {
      await fn();
      setDone(okText);
    } catch (e) {
      setError(e instanceof Error ? e.message : "没成功，再试一次");
    } finally {
      setBusy(false);
    }
  };

  const toggleRecord = async () => {
    if (recording) {
      try {
        recorderRef.current?.stop();
      } catch {
        setRecording(false);
      }
      return;
    }
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("这个浏览器不支持录音：请用 Chrome / Edge / Safari 打开画布并允许麦克风，或者直接上传音频文件转写。");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError("麦克风没打开：在浏览器设置里允许这个页面使用麦克风，再点录音；或者直接上传音频文件。");
      return;
    }
    streamRef.current = stream;
    chunksRef.current = [];
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find(
      (candidate) => MediaRecorder.isTypeSupported(candidate),
    );
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setRecording(false);
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
      if (blob.size < 800) {
        setError("录音太短没听清，再录一次，或者上传音频文件。");
        return;
      }
      const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
      setAudioFile(
        new File([blob], `录音转写-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.${ext}`, {
          type: blob.type || "audio/webm",
        }),
      );
      setDone("录音好了，点「开始转写」把这段话变成文字节点。");
    };
    recorder.start(250);
    setRecording(true);
  };

  const inputCls =
    "w-full rounded-2xl border border-white/10 bg-black/40 px-3.5 py-2.5 text-sm leading-relaxed outline-none placeholder:text-[var(--dim)]/80 focus:border-cyan-300/40";
  const primaryCls =
    "flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-black shadow-lg transition hover:brightness-90 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60";

  return (
    <div
      className="absolute inset-0 z-40 grid place-items-end bg-black/55 p-0 sm:place-items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="工具箱"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="glass-strong sheet-up flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-[28px] sm:rounded-[28px]">
        <header className="flex items-center gap-2.5 px-5 pb-2 pt-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-cyan-400/15 text-cyan-300">
            <IconBolt size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold leading-tight">工具箱</h2>
            <p className="truncate text-xs text-[var(--dim)]">
              {TABS.find((t) => t.kind === kind)?.desc}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭工具箱"
            onClick={onClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-[var(--text)]"
          >
            <IconX size={18} />
          </button>
        </header>

        <PowerToolTabStrip kind={kind} onSwitch={switchKind} />

        <div className="agent-scroll min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          {kind === "commerce" && (
            <div className="flex flex-col gap-3.5">
              <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                两种玩法：①多参模式——上传多张商品参考图（最多 {COMMERCE_REF_MAX} 张），
                每张标好主图/细节/场景，全部真实传给每一项生成，主图锁整体外观、细节锁材质做工、
                场景只作氛围参考；主图还会自动识别商品名称和核心卖点填好（只写图上看得见的，不编参数功效）。
                ②纯文字模式——没有商品图，只输入商品名称即可：核心卖点和外观描述会自动补全
                （通用卖点不编参数功效，补好可编辑核对），先按外观设定生成一张商品定版图，
                白底/场景/套图/详情页都生成同一个商品。每项产出的尺寸都能自己选，不再固定。
                点生成后弹窗会自动关闭并定位到新建的节点链，生成好了自动填回节点。
              </p>
              <div>
                <span className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  商品参考图（多参，可多选；不传就走纯文字生成）
                  {commerceRefs.length > 0 && ` · 已选 ${commerceRefs.length}/${COMMERCE_REF_MAX} 张`}
                </span>
                <input
                  ref={commerceRefInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  aria-label="添加商品参考图（可多选）"
                  className="hidden"
                  onChange={(e) => {
                    addCommerceFiles(Array.from(e.target.files ?? []));
                    e.target.value = "";
                  }}
                />
                {commerceRefs.length > 0 && (
                  <div className="mb-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {commerceRefs.map((ref, index) => (
                      <div
                        key={ref.id}
                        className="overflow-hidden rounded-2xl border border-white/12 bg-black/30"
                      >
                        <div className="relative">
                          <img
                            src={ref.preview}
                            alt={`商品参考图 ${index + 1}（${COMMERCE_REF_ROLE_META.find((m) => m.key === ref.role)?.label}）预览`}
                            className="h-24 w-full object-cover"
                          />
                          <button
                            type="button"
                            aria-label={`删除商品参考图 ${index + 1}`}
                            onClick={() => removeCommerceRef(ref.id)}
                            className="absolute right-1 top-1 grid h-8 w-8 place-items-center rounded-full bg-black/65 text-white backdrop-blur transition active:scale-95"
                          >
                            <IconX size={14} />
                          </button>
                        </div>
                        <div
                          className="flex gap-1 p-1.5"
                          role="group"
                          aria-label={`商品参考图 ${index + 1} 的标注`}
                        >
                          {COMMERCE_REF_ROLE_META.map((meta) => (
                            <button
                              key={meta.key}
                              type="button"
                              aria-label={`把参考图 ${index + 1} 标为${meta.label}（${meta.hint}）`}
                              aria-pressed={ref.role === meta.key}
                              title={meta.hint}
                              onClick={() => setCommerceRefRole(ref.id, meta.key)}
                              className={`min-h-9 flex-1 rounded-full px-1 py-1 text-xs transition active:scale-[0.97] ${
                                ref.role === meta.key
                                  ? "bg-amber-300 font-semibold text-[#2b1a04]"
                                  : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                              }`}
                            >
                              {meta.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  aria-label={
                    commerceRefs.length
                      ? `继续添加商品参考图（已选 ${commerceRefs.length} 张，最多 ${COMMERCE_REF_MAX} 张）`
                      : "上传商品参考图（可多选，不传走纯文字）"
                  }
                  disabled={commerceRefs.length >= COMMERCE_REF_MAX}
                  onClick={() => commerceRefInputRef.current?.click()}
                  className="flex min-h-12 w-full items-center gap-2.5 rounded-2xl border border-dashed border-white/20 bg-black/30 px-3.5 py-2.5 text-left text-sm transition hover:border-cyan-300/50 hover:bg-black/40 disabled:opacity-50"
                >
                  <span className="shrink-0 text-cyan-300">
                    <IconUpload size={17} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">
                      {commerceRefs.length
                        ? commerceRefs.length >= COMMERCE_REF_MAX
                          ? `已达上限 ${COMMERCE_REF_MAX} 张`
                          : "继续添加参考图"
                        : "点击上传商品参考图（可一次多选）"}
                    </span>
                    <span className="block text-xs text-[var(--dim)]">
                      {commerceRefs.length
                        ? "主图锁外观、细节锁材质做工、场景作氛围参考，全部传入生成"
                        : "没有商品图也可以不传：下面写清外观描述，纯文字生成定版图和详情页"}
                    </span>
                  </span>
                  {commerceRefs.length > 0 && (
                    <span className="shrink-0 text-emerald-300">
                      <IconCheck size={16} />
                    </span>
                  )}
                </button>
              </div>
              {commerceFile && (
                <div className="rounded-2xl border border-amber-300/25 bg-amber-300/8 px-3.5 py-3">
                  {recognizing ? (
                    <p className="flex items-center gap-2 text-[13px] text-amber-100" role="status">
                      <span className="status-blink inline-block h-2 w-2 rounded-full bg-amber-300" />
                      正在识别商品图，自动填充商品名称和核心卖点…
                    </p>
                  ) : recognizeError ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="min-w-0 flex-1 text-[13px] leading-relaxed text-rose-200">
                        {recognizeError}
                      </p>
                      <button
                        type="button"
                        aria-label="重新识别商品图"
                        onClick={() => void recognizeCommerceFile(commerceFile)}
                        className="min-h-11 shrink-0 rounded-full bg-white/10 px-3.5 text-sm text-[var(--text)]"
                      >
                        重新识别
                      </button>
                    </div>
                  ) : recognized ? (
                    <div className="flex flex-col gap-1.5">
                      <p className="text-[13px] leading-relaxed text-amber-100">
                        已识别：{recognized.productName || "（没认出名称）"}
                        {recognized.category ? ` · ${recognized.category}` : ""}。{recognizeFillNote}
                      </p>
                      {recognized.visibleText && (
                        <p className="text-xs leading-relaxed text-[var(--dim)]">
                          图上文字：{recognized.visibleText}
                        </p>
                      )}
                      {recognized.uncertain.length > 0 && (
                        <p className="text-xs leading-relaxed text-amber-200/90">
                          需你确认：{recognized.uncertain.join("；")}
                        </p>
                      )}
                      <div className="mt-0.5 flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          aria-label="用识别结果覆盖填充商品名称和核心卖点"
                          onClick={() => applyRecognized(recognized, true)}
                          className="min-h-11 rounded-full bg-amber-300 px-3.5 text-sm font-semibold text-[#2b1a04]"
                        >
                          一键填入识别结果
                        </button>
                        <button
                          type="button"
                          aria-label="重新识别商品图"
                          onClick={() => void recognizeCommerceFile(commerceFile)}
                          className="min-h-11 rounded-full bg-white/10 px-3.5 text-sm text-[var(--text)]"
                        >
                          重新识别
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
              <div>
                <label htmlFor="power-commerce-name" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  商品名称
                </label>
                <input
                  {...FIELDS.draftCommerceByName.productName}
                  id="power-commerce-name"
                  aria-label="商品名称"
                  value={productName}
                  onChange={(e) => setProductName(e.target.value)}
                  placeholder="例如：冰丝防晒衣 UPF50+（只输名称也能自动补全卖点和外观）"
                  className={inputCls}
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="只输商品名称，自动补全核心卖点和外观描述"
                    disabled={drafting || !productName.trim()}
                    onClick={() => void draftByName(productName.trim())}
                    className="min-h-11 rounded-full bg-amber-300 px-3.5 text-sm font-semibold text-[#2b1a04] transition active:scale-[0.98] disabled:opacity-50"
                  >
                    {drafting ? "正在按名称补全…" : "按名称自动补全卖点和外观"}
                  </button>
                  <span className="text-xs text-[var(--dim)]">
                    没参考图也行：只输名称，卖点和外观自动补好，可编辑
                  </span>
                </div>
                {(drafting || draftError || drafted) && (
                  <div className="mt-2 rounded-2xl border border-amber-300/25 bg-amber-300/8 px-3.5 py-3">
                    {drafting ? (
                      <p className="flex items-center gap-2 text-[13px] text-amber-100" role="status">
                        <span className="status-blink inline-block h-2 w-2 rounded-full bg-amber-300" />
                        正在按商品名称补全核心卖点和外观描述…
                      </p>
                    ) : draftError ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="min-w-0 flex-1 text-[13px] leading-relaxed text-rose-200">
                          {draftError}
                        </p>
                        <button
                          type="button"
                          aria-label="重新按名称自动补全"
                          onClick={() => void draftByName(productName.trim())}
                          className="min-h-11 shrink-0 rounded-full bg-white/10 px-3.5 text-sm text-[var(--text)]"
                        >
                          重新补全
                        </button>
                      </div>
                    ) : drafted ? (
                      <div className="flex flex-col gap-1.5">
                        <p className="text-[13px] leading-relaxed text-amber-100">
                          已按名称补全{drafted.category ? `（${drafted.category}）` : ""}。{draftNote}
                        </p>
                        {drafted.uncertain.length > 0 && (
                          <p className="text-xs leading-relaxed text-amber-200/90">
                            需你核对：{drafted.uncertain.join("；")}
                          </p>
                        )}
                        <div className="mt-0.5 flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            aria-label="用补全结果覆盖填充核心卖点和外观描述"
                            onClick={() => applyDraft(drafted, true)}
                            className="min-h-11 rounded-full bg-amber-300 px-3.5 text-sm font-semibold text-[#2b1a04]"
                          >
                            一键填入补全结果
                          </button>
                          <button
                            type="button"
                            aria-label="重新按名称自动补全"
                            onClick={() => void draftByName(productName.trim())}
                            className="min-h-11 rounded-full bg-white/10 px-3.5 text-sm text-[var(--text)]"
                          >
                            重新补全
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
              <div>
                <label htmlFor="power-commerce-desc" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  {commerceRefs.length
                    ? "外观补充描述（可不写：图上看不清的材质/规格/配色写这里）"
                    : "商品外观描述（可不写：只输名称会自动补全，按它生成定版图、图片和详情页）"}
                </label>
                <textarea
                  id="power-commerce-desc"
                  aria-label="商品外观描述"
                  value={productDesc}
                  onChange={(e) => setProductDesc(e.target.value)}
                  rows={3}
                  placeholder={
                    "写清长什么样，越具体越像同一件货：\n例如：雾霾蓝冰丝防晒衣，立领拉链款，袖口有拇指洞，帽檐可拆，面料带细密网眼透气孔，衣长到胯，无图案无Logo"
                  }
                  className={`${inputCls} resize-none`}
                />
              </div>
              <div>
                <label htmlFor="power-commerce-points" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  核心卖点（可不写：按名称自动补全，一行一条，可编辑）
                </label>
                <textarea
                  id="power-commerce-points"
                  aria-label="核心卖点"
                  value={sellingPoints}
                  onChange={(e) => setSellingPoints(e.target.value)}
                  rows={3}
                  placeholder={"例如：\n上身冰冰凉，35度穿不闷\nUPF50+ 防晒，骑车通勤都行\n可机洗不变形"}
                  className={`${inputCls} resize-none`}
                />
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <span className="mb-1 block text-xs text-[var(--dim)]">主推平台</span>
                  <div className="flex flex-wrap gap-1" role="group" aria-label="主推平台">
                    {COMMERCE_PLATFORMS.map((platform) => (
                      <button
                        key={platform}
                        type="button"
                        aria-label={`主推平台 ${platform}`}
                        aria-pressed={commercePlatform === platform}
                        onClick={() => setCommercePlatform(platform)}
                        className={`min-h-11 rounded-full px-3.5 py-2 text-sm transition ${
                          commercePlatform === platform
                            ? "bg-amber-300 font-semibold text-[#2b1a04]"
                            : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                        }`}
                      >
                        {platform}
                      </button>
                    ))}
                  </div>
                </div>
                <label className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
                  到手价（可不写）
                  <input
                    aria-label="到手价"
                    value={commercePrice}
                    onChange={(e) => setCommercePrice(e.target.value)}
                    placeholder="如 59.9"
                    className="min-h-11 w-24 rounded-full border border-white/10 bg-black/40 px-3 py-2 text-center text-sm text-[var(--text)] outline-none placeholder:text-[var(--dim)]/70 focus:border-cyan-300/40"
                  />
                </label>
              </div>
              <div>
                <span className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  要哪些产出（点选，可多选）
                </span>
                <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="电商产出选择">
                  {COMMERCE_OUTPUT_META.map((meta) => {
                    const active = commerceOutputs.includes(meta.key);
                    return (
                      <button
                        key={meta.key}
                        type="button"
                        aria-label={`产出：${meta.label}（${meta.hint}）`}
                        aria-pressed={active}
                        onClick={() => toggleCommerceOutput(meta.key)}
                        className={`min-h-11 rounded-2xl px-3 py-2 text-left transition active:scale-[0.98] ${
                          active
                            ? "bg-amber-300/90 text-[#2b1a04]"
                            : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                        }`}
                      >
                        <span className="flex items-center gap-1.5 text-sm font-semibold">
                          {active && <IconCheck size={14} />}
                          {meta.label}
                        </span>
                        <span className={`mt-0.5 block text-[11px] leading-snug ${active ? "text-[#5c3d08]" : "text-[var(--dim)]"}`}>
                          {meta.hint}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
              {commerceOutputs.some((k) => k !== "livetitles") && (
                <div>
                  <span className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                    产出尺寸（每项自己选，不再固定）
                  </span>
                  <div className="flex flex-col gap-1.5">
                    {commerceRefs.length === 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="w-20 shrink-0 text-sm">商品定版图</span>
                        <div className="flex flex-wrap gap-1" role="group" aria-label="商品定版图尺寸">
                          {COMMERCE_ASPECT_OPTIONS.map((aspect) => (
                            <button
                              key={aspect}
                              type="button"
                              aria-label={`商品定版图尺寸 ${aspect}`}
                              aria-pressed={commerceAspects.anchor === aspect}
                              onClick={() =>
                                setCommerceAspects((cur) => ({ ...cur, anchor: aspect }))
                              }
                              className={`min-h-9 rounded-full px-3 py-1 text-sm transition active:scale-[0.97] ${
                                commerceAspects.anchor === aspect
                                  ? "bg-amber-300 font-semibold text-[#2b1a04]"
                                  : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                              }`}
                            >
                              {aspect}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {COMMERCE_OUTPUT_META.filter(
                      (m) => m.key !== "livetitles" && commerceOutputs.includes(m.key),
                    ).map((meta) => (
                      <div key={meta.key} className="flex flex-wrap items-center gap-1.5">
                        <span className="w-20 shrink-0 text-sm">{meta.label}</span>
                        <div
                          className="flex flex-wrap gap-1"
                          role="group"
                          aria-label={`${meta.label}尺寸`}
                        >
                          {(meta.key === "video"
                            ? COMMERCE_VIDEO_ASPECT_OPTIONS
                            : COMMERCE_ASPECT_OPTIONS
                          ).map((aspect) => (
                            <button
                              key={aspect}
                              type="button"
                              aria-label={`${meta.label}尺寸 ${aspect}`}
                              aria-pressed={commerceAspects[meta.key] === aspect}
                              onClick={() =>
                                setCommerceAspects((cur) => ({ ...cur, [meta.key]: aspect }))
                              }
                              className={`min-h-9 rounded-full px-3 py-1 text-sm transition active:scale-[0.97] ${
                                commerceAspects[meta.key] === aspect
                                  ? "bg-amber-300 font-semibold text-[#2b1a04]"
                                  : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                              }`}
                            >
                              {aspect}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {commerceOutputs.includes("model") && (
                <div>
                  <span className="mb-1 block text-xs text-[var(--dim)]">模特展示方式</span>
                  <div className="flex flex-wrap gap-1" role="group" aria-label="模特展示方式">
                    {COMMERCE_MODEL_STYLES.map((style) => (
                      <button
                        key={style}
                        type="button"
                        aria-label={`模特展示方式 ${style}`}
                        aria-pressed={modelStyle === style}
                        onClick={() => setModelStyle(style)}
                        className={`min-h-11 rounded-full px-3.5 py-2 text-sm transition ${
                          modelStyle === style
                            ? "bg-amber-300 font-semibold text-[#2b1a04]"
                            : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                        }`}
                      >
                        {style}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <button
                type="button"
                aria-label={`开始生成电商素材包（共 ${commerceTaskCount} 个生成任务）`}
                disabled={busy}
                onClick={() => {
                  void (async () => {
                    const name = productName.trim();
                    if (!name) {
                      setError("写一下商品名称，只输名称也能自动补全卖点和外观。");
                      return;
                    }
                    if (!commerceOutputs.length) {
                      setError("至少勾选一项产出。");
                      return;
                    }
                    // 只输名称即可： missing 卖点/外观 auto-draft
                    // from the name first, then generate with the
                    // drafted text (dialog stays open on failure).
                    let points = sellingPoints.trim();
                    let desc = productDesc.trim();
                    let draftedNow = autoDrafted;
                    if (!points || (!commerceRefs.length && !desc)) {
                      const result = await draftByName(name);
                      if (result) {
                        if (!points && result.sellingPoints.length) {
                          points = result.sellingPoints.join("\n");
                          draftedNow = true;
                        }
                        if (!desc && result.appearanceDesc) {
                          desc = result.appearanceDesc;
                          draftedNow = true;
                        }
                      }
                    }
                    if (!commerceRefs.length && !desc) {
                      setError(
                        "自动补全没补出外观描述：手动写一下商品外观（颜色/材质/款式/细节），或上传参考图走多参模式。",
                      );
                      return;
                    }
                    if (!points) {
                      setError("自动补全没补出核心卖点：手动写一下卖点再生成。");
                      return;
                    }
                    await run(
                      () =>
                        onCommerce(
                          commerceRefs.map(({ file, role }) => ({ file, role })),
                          {
                            productName: name,
                            sellingPoints: points,
                            platform: commercePlatform,
                            price: commercePrice.trim(),
                            modelStyle,
                            outputs: commerceOutputs,
                            productDesc: desc,
                            aspects: commerceAspects,
                            autoDrafted: draftedNow,
                          },
                        ),
                      `已建好电商节点链并开始生成 ${commerceTaskCount} 个任务，好了会自动填回对应节点。`,
                    );
                  })();
                }}
                className={primaryCls}
              >
                <IconCart size={17} />
                {busy
                  ? commerceRefs.length
                    ? `正在上传 ${commerceRefs.length} 张参考图并建节点链…`
                    : "正在按文字建节点链…"
                  : `生成电商素材包（${commerceTaskCount} 个任务${commerceRefs.length ? ` · ${commerceRefs.length} 张参考图多参` : " · 纯文字含定版图"}）`}
              </button>
            </div>
          )}

          {kind === "benchmark" && (
            <div className="flex flex-col gap-3.5">
              <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                上传一条你想对标的视频，写清想改编成什么（可不写）。画布会建好「对标视频 →
                剧情结构反推 / 剪辑逻辑反推 / 提示词模板 → 改编分镜脚本」节点链并直接开始反推：
                后台会真实下载视频、抽帧看画面、转写台词，再拆出钩子与反转位置、镜头节奏和可复用提示词模板。
                只拆结构和方法，人物、台词、场景都换成你自己的，不照抄原片。
              </p>
              <FilePick
                label="对标视频"
                accept="video/*"
                file={benchmarkFile}
                onPick={setBenchmarkFile}
                hint="视频文件（mp4 等，18MB 内），存进空间后作为反推源真实传给分析"
              />
              <div>
                <label htmlFor="power-benchmark-direction" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  改编方向（可不写）
                </label>
                <textarea
                  id="power-benchmark-direction"
                  aria-label="改编方向"
                  value={benchmarkDirection}
                  onChange={(e) => setBenchmarkDirection(e.target.value)}
                  rows={3}
                  placeholder="例如：换成1980年农机厂女厂长创业，保留开场冲突和结尾反转的节奏，人物台词全换新"
                  className={`${inputCls} resize-none`}
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 rounded-2xl bg-black/25 px-3.5 py-3 text-sm">
                <input
                  type="checkbox"
                  aria-label="对标换品：保留结构节奏，只把商品换成我的"
                  checked={benchmarkSwap}
                  onChange={(e) => setBenchmarkSwap(e.target.checked)}
                  className="h-4 w-4 accent-cyan-300"
                />
                <span className="font-medium">对标换品</span>
                <span className="text-xs text-[var(--dim)]">
                  保留钩子/节奏/构图，只把原商品换成我的商品
                </span>
              </label>
              {benchmarkSwap && (
                <div className="flex flex-col gap-3 rounded-2xl bg-black/25 px-3.5 py-3">
                  <FilePick
                    label="我的商品图"
                    accept="image/*"
                    file={benchmarkProductFile}
                    onPick={setBenchmarkProductFile}
                    hint="商品主图，生成时只参考商品（款式/配色/材质/Logo 锁定）"
                  />
                  <div>
                    <label htmlFor="power-benchmark-product" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                      商品名称
                    </label>
                    <input
                      id="power-benchmark-product"
                      aria-label="换品商品名称"
                      value={benchmarkProductName}
                      onChange={(e) => setBenchmarkProductName(e.target.value)}
                      placeholder="例如：红蓝双色充电头"
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="power-benchmark-points" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                      核心卖点（一行一条，只写真实的）
                    </label>
                    <textarea
                      id="power-benchmark-points"
                      aria-label="换品商品核心卖点"
                      value={benchmarkSellingPoints}
                      onChange={(e) => setBenchmarkSellingPoints(e.target.value)}
                      rows={3}
                      placeholder={"红蓝撞色一眼找到\n小巧便携塞包不占地"}
                      className={`${inputCls} resize-none`}
                    />
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--dim)]">
                    画布会多建「商品参考·主图 / 商品信息 → 换品带货脚本 → 换品带货视频」，
                    商品图以换品连线接入（只参考商品），对标视频只参考场景/构图/动作。
                  </p>
                </div>
              )}
              <button
                type="button"
                aria-label="开始对标反推：拆剧情结构、剪辑逻辑和提示词模板"
                disabled={busy}
                onClick={() => {
                  if (!benchmarkFile) {
                    setError("先选一条对标视频，再开始反推。");
                    return;
                  }
                  if (
                    benchmarkSwap &&
                    !benchmarkProductFile &&
                    !benchmarkProductName.trim()
                  ) {
                    setError("对标换品先给商品图或商品名称，不然不知道换成什么。");
                    return;
                  }
                  void run(
                    () =>
                      onBenchmark(benchmarkFile, {
                        direction: benchmarkDirection.trim(),
                        swapProduct: benchmarkSwap,
                        productName: benchmarkProductName.trim(),
                        sellingPoints: benchmarkSellingPoints.trim(),
                        productFile: benchmarkProductFile,
                      }),
                    benchmarkSwap
                      ? "已建好对标换品节点链：三路反推开始分析，换品脚本与带货视频在链尾，商品只换品不换结构。"
                      : "已建好对标反推节点链并开始分析：剧情结构、剪辑逻辑、提示词模板写好会自动填回节点，改编分镜脚本在链尾等你生成分镜表。",
                  );
                }}
                className={primaryCls}
              >
                <IconTarget size={17} />
                {busy ? "正在上传并建节点链…" : benchmarkSwap ? "对标换品：反推并换成我的商品" : "反推结构、剪辑与模板"}
              </button>
            </div>
          )}

          {kind === "hotdance" && (
            <div className="flex flex-col gap-3.5">
              <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                上传一张参考图（定人物和服装，它就是第0帧），填 BPM 和风格，一句话说场景（可不写，没想法按服装×场景兜底）。
                画布会建好「参考图 → 热舞锚点 → 热舞视频·10s → 抽帧验收」节点链：规格锁死
                10s/9:16/24fps，固定低机位头顶28%鞋尖90%，人物五锚点+场景三项逐段重复，
                节拍轴 0-2s钩子、约5s扭身回眸、9.2s定格封面，手机直出质感禁塑料磨皮。
              </p>
              <FilePick
                label="参考图（第0帧）"
                accept="image/*"
                file={hotFile}
                onPick={setHotFile}
                hint="人物全身图最好，存进空间后真实传给生成作首帧"
              />
              {hotPreview && (
                <img
                  src={hotPreview}
                  alt="已选的热舞参考图预览"
                  className="max-h-44 w-full rounded-2xl object-contain bg-black/40"
                />
              )}
              <div className="flex flex-wrap items-end gap-3">
                <label className="flex items-center gap-1.5 text-xs text-[var(--dim)]">
                  BPM
                  <input
                    type="number"
                    min={60}
                    max={180}
                    step={1}
                    aria-label="热舞 BPM"
                    value={hotBpm || ""}
                    onChange={(e) => setHotBpm(Math.max(0, Math.min(180, Number(e.target.value) || 0)))}
                    className="min-h-11 w-20 rounded-full border border-white/10 bg-black/40 px-3 py-2 text-center text-sm text-[var(--text)] outline-none focus:border-cyan-300/40"
                  />
                </label>
                <div>
                  <span className="mb-1 block text-xs text-[var(--dim)]">风格</span>
                  <div className="flex flex-wrap gap-1" role="group" aria-label="热舞风格">
                    {["爵士热舞", "K-pop", "街舞", "拉丁", "手势舞"].map((style) => (
                      <button
                        key={style}
                        type="button"
                        aria-label={`热舞风格 ${style}`}
                        aria-pressed={hotStyle === style}
                        onClick={() => setHotStyle(style)}
                        className={`min-h-11 rounded-full px-3.5 py-2 text-sm transition ${
                          hotStyle === style
                            ? "bg-rose-300 font-semibold text-[#2b0a12]"
                            : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                        }`}
                      >
                        {style}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div>
                <label htmlFor="power-hot-idea" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  一句话场景（可不写）
                </label>
                <input
                  id="power-hot-idea"
                  aria-label="热舞一句话场景"
                  value={hotIdea}
                  onChange={(e) => setHotIdea(e.target.value)}
                  placeholder="例如：天台黄昏，风吹裙摆，结尾走近镜头笑"
                  className={inputCls}
                />
              </div>
              <button
                type="button"
                aria-label="开始热舞导演：建节点链并生成10秒竖屏热舞"
                disabled={busy}
                onClick={() => {
                  if (!hotFile) {
                    setError("先选一张参考图（第0帧），再开始。");
                    return;
                  }
                  if (!hotBpm || hotBpm < 60) {
                    setError("BPM 填 60-180 之间，动作要卡这个节拍。");
                    return;
                  }
                  void run(
                    () => onHotDance(hotFile, hotBpm, hotStyle, hotIdea.trim()),
                    "已建好热舞节点链并开始生成：锚点分析与10秒热舞视频好了会自动填回，抽帧验收清单在链尾。",
                  );
                }}
                className={primaryCls}
              >
                <IconBolt size={17} />
                {busy ? "正在建节点链并开始生成…" : "生成10秒热舞"}
              </button>
            </div>
          )}

          {kind === "style" && (
            <div className="flex flex-col gap-3.5">
              <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                上传一张你喜欢的参考图，写清要画什么。画布会建好「风格参考图 → 风格分析 →
                同风格生成」三个节点并直接开始生成：先拆出参考图的画风、配色、光线和构图，再按这个风格画你的新主体。
              </p>
              <FilePick
                label="参考图"
                accept="image/*"
                file={styleFile}
                onPick={setStyleFile}
                hint="图片文件，存进空间后作为风格参考真实传给生成"
              />
              {stylePreview && (
                <img
                  src={stylePreview}
                  alt="已选的风格参考图预览"
                  className="max-h-44 w-full rounded-2xl object-contain bg-black/40"
                />
              )}
              <div>
                <label htmlFor="power-style-subject" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  要画的新主体
                </label>
                <textarea
                  id="power-style-subject"
                  aria-label="要画的新主体"
                  value={styleSubject}
                  onChange={(e) => setStyleSubject(e.target.value)}
                  rows={3}
                  placeholder="例如：一个穿红棉袄的小女孩站在雪地里抱着橘猫，远处是老厂房烟囱"
                  className={`${inputCls} resize-none`}
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[var(--dim)]">画幅</span>
                <div className="flex gap-1" role="group" aria-label="同风格生成画幅">
                  {ASPECT_OPTIONS.map((aspect) => (
                    <button
                      key={aspect}
                      type="button"
                      aria-label={`画幅 ${aspect}`}
                      aria-pressed={styleAspect === aspect}
                      onClick={() => setStyleAspect(aspect)}
                      className={`min-h-11 rounded-full px-3.5 py-2 text-sm transition ${
                        styleAspect === aspect
                          ? "bg-cyan-300 font-semibold text-[#04121d]"
                          : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                      }`}
                    >
                      {aspect}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                aria-label="开始复刻风格：分析参考图并生成同风格图片"
                disabled={busy}
                onClick={() => {
                  if (!styleFile) {
                    setError("先选一张参考图，再开始复刻。");
                    return;
                  }
                  if (!styleSubject.trim()) {
                    setError("写一下要画的新主体，不然只能照抄参考图。");
                    return;
                  }
                  void run(
                    () => onStyleReplica(styleFile, styleSubject.trim(), styleAspect),
                    "已建好三个节点并开始生成：风格分析写好、同风格图生成好会自动填回节点，关掉工具箱就能在画布上看。",
                  );
                }}
                className={primaryCls}
              >
                <IconImage size={17} />
                {busy ? "正在建节点并开始生成…" : "分析风格并生成同风格图"}
              </button>
            </div>
          )}

          {kind === "voice" && (
            <div className="flex flex-col gap-3.5">
              <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                上传一段声音样本（建议 10–30 秒、单人清晰说话），再写要念的台词。画布会建「声音样本
                → 声音复刻配音」节点，走现有音频生成，尽量贴近样本的音色、语速和语气念出台词。
                如实说：这是音色贴近，不是保证一模一样的克隆；请只用你本人或已获授权的声音。
              </p>
              <FilePick
                label="声音样本"
                accept="audio/*"
                file={voiceFile}
                onPick={setVoiceFile}
                hint="音频文件（mp3 / wav / m4a 等），存进空间后作为音色参考"
              />
              <div>
                <label htmlFor="power-voice-lines" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  要念的台词
                </label>
                <textarea
                  id="power-voice-lines"
                  aria-label="要念的台词"
                  value={voiceLines}
                  onChange={(e) => setVoiceLines(e.target.value)}
                  rows={3}
                  placeholder="例如：厂子不能倒，咱们自己的机器，咱们自己修！"
                  className={`${inputCls} resize-none`}
                />
              </div>
              <div>
                <label htmlFor="power-voice-desc" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  音色补充（可不写）
                </label>
                <input
                  id="power-voice-desc"
                  aria-label="音色补充说明"
                  value={voiceDesc}
                  onChange={(e) => setVoiceDesc(e.target.value)}
                  placeholder="例如：年轻女声，语速偏快，带点倔劲儿"
                  className={inputCls}
                />
              </div>
              <button
                type="button"
                aria-label="开始声音复刻配音：按样本音色生成台词音频"
                disabled={busy}
                onClick={() => {
                  if (!voiceFile) {
                    setError("先选一段声音样本，再开始配音。");
                    return;
                  }
                  if (!voiceLines.trim()) {
                    setError("写一下要念的台词，再开始配音。");
                    return;
                  }
                  void run(
                    () => onVoiceClone(voiceFile, voiceLines.trim(), voiceDesc.trim()),
                    "已建好声音样本和配音节点并开始生成，配音好了会自动填回配音节点。",
                  );
                }}
                className={primaryCls}
              >
                <IconVolume size={17} />
                {busy ? "正在建节点并开始生成…" : "按样本音色生成配音"}
              </button>
            </div>
          )}

          {kind === "transcribe" && (
            <div className="flex flex-col gap-3.5">
              <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                直接录一段话，或者上传已有音频。画布会建「音频 → 转写文本」节点，后台真实转写成中文填回文本节点，之后可以连到脚本、配音或
                Agent 继续用。
              </p>
              <button
                type="button"
                aria-label={recording ? `停止录音（已录 ${recordSecs} 秒）` : "开始录音转写"}
                aria-pressed={recording}
                onClick={() => void toggleRecord()}
                className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-6 py-3 text-[15px] font-semibold transition active:scale-[0.98] ${
                  recording
                    ? "voice-listening bg-rose-500 text-white"
                    : "bg-white/8 text-[var(--text)] hover:bg-white/12"
                }`}
              >
                {recording ? <IconStop size={17} /> : <IconMic size={17} />}
                {recording ? `录音中 ${recordSecs}s · 点这里停` : "点这里录音"}
              </button>
              <FilePick
                label="或上传音频文件"
                accept="audio/*,video/*"
                file={audioFile}
                onPick={setAudioFile}
                hint="音频或带声音的视频文件，都能转成文字"
              />
              <button
                type="button"
                aria-label="开始转写：把音频变成文字节点"
                disabled={busy || recording}
                onClick={() => {
                  if (!audioFile) {
                    setError("先录一段音或选一个音频文件，再开始转写。");
                    return;
                  }
                  void run(
                    () => onTranscribe(audioFile),
                    "已建好音频和转写文本节点，后台转写中，文字好了会自动填回文本节点。",
                  );
                }}
                className={primaryCls}
              >
                <IconAudio size={17} />
                {busy ? "正在上传并派转写任务…" : "开始转写成文字节点"}
              </button>
            </div>
          )}

          {kind === "local" && (
            <div className="flex flex-col gap-3.5 text-[13px] leading-relaxed">
              <p className="text-[var(--dim)]">
                如实说清现状：这个画布现在运行在 Muse 空间里，节点和媒体存在空间的数据库与文件存储中，
                <span className="text-[var(--text)]">还不是装在你电脑本地运行的程序</span>，
                工具箱不会假装已经本地化。下面两个入口是真的能用的：
              </p>
              <div className="rounded-2xl bg-black/30 px-4 py-3.5">
                <p className="font-medium text-[var(--text)]">
                  1 · 导出画布数据包（备份 / 迁移）
                </p>
                <p className="mt-1 text-[var(--dim)]">
                  当前画布「{canvasTitle}」共 {nodeCount} 个节点、{mediaCount}{" "}
                  个带媒体的节点。数据包是一个 JSON 文件，含全部节点、连线、分组、待发布队列、媒体清单（每个媒体的链接）和导入说明，
                  可以存到电脑上备份，之后用项目菜单的「导入 JSON」恢复结构。
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-label="导出画布数据包"
                    onClick={onExportPackage}
                    className="flex min-h-11 items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
                  >
                    <IconDownload size={15} /> 导出数据包
                  </button>
                  <button
                    type="button"
                    aria-label="导出画布 JSON"
                    onClick={onExportJson}
                    className="flex min-h-11 items-center gap-1.5 rounded-full bg-white/8 px-4 py-2 text-sm font-medium text-[var(--text)] transition hover:bg-white/12 active:scale-[0.98]"
                  >
                    <IconDownload size={15} /> 只导画布 JSON
                  </button>
                </div>
              </div>
              <div className="rounded-2xl bg-black/30 px-4 py-3.5">
                <p className="font-medium text-[var(--text)]">2 · 本地版入口（Windows 程序）</p>
                <p className="mt-1 text-[var(--dim)]">
                  本地版走 Windows 程序入口：打开程序先过卡密，再登录你自己的 Muse
                  账号，就能进入这张私有画布的全部内容，节点、生成、Agent
                  都和这里一致。程序本体不在画布里下载，找 Muse 要最新版安装包即可；
                  在那之前，画布在空间里照常打开使用，数据不会丢。
                </p>
              </div>
              <p className="text-[var(--dim)]">
                生成能力（生图 / 视频 / 配音 / 转写）由 Muse
                后台完成，本地程序只是入口和壳，不改变额度口径，顶部「额度」面板看的还是同一份真实记录。
              </p>
            </div>
          )}

          {error && (
            <p role="alert" className="mt-3.5 rounded-2xl bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
              {error}
            </p>
          )}
          {done && (
            <div className="mt-3.5 rounded-2xl bg-emerald-500/12 px-4 py-3 text-sm text-emerald-100">
              <p>{done}</p>
              <button
                type="button"
                aria-label="关掉工具箱，去画布看新节点"
                onClick={onClose}
                className="mt-2 flex min-h-11 items-center gap-1.5 rounded-full bg-emerald-300 px-4 py-2 text-sm font-semibold text-[#04121d] transition hover:brightness-110 active:scale-[0.98]"
              >
                <IconCheck size={15} /> 去画布看
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
