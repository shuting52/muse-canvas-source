// 短剧工作室 settings panel (v0.13.8 — Liquid Glass + locked 全自动).
//
// Four starting points （一句话想法 / 粘贴剧本或小说 / 上传剧本文本 /
// 电商短剧） plus structured drama settings （集数 / 题材 / 风格 /
// 画幅 / 面向市场 / 单集时长）. 开始创作 ALWAYS runs 全自动: one tap sends
// the structured parameters to the canvas Agent, which builds the whole
// pipeline end-to-end on the canvas （大纲 → 三视图/场景道具资产 →
// 分镜表 → 逐镜分镜图 → 镜头视频 → 配音 → 自动合成整集 → 生成封面）
// with zero manual generate clicks. Every step is forced onto Muse's latest
// registered models (video/compose → muse-video-2.0, image → muse-image-2.0,
// audio → Muse Audio, script → Muse 脚本, text → Muse 文本). A clean
// 「停止全自动」 button in the Agent panel cancels the run at any time.

import { useLayoutEffect, useRef, useState } from "react";
import { actionFields } from "./standalone/fields";
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import { setAutopilotEnabled } from "./standalone/directAutopilot";
import {
  STUDIO_FULLAUTO_MODE,
  STUDIO_FULLAUTO_SUMMARY,
  STUDIO_LATEST_MODELS,
  buildStudioAutoContent,
} from "./standalone/studioAuto";
import { IconCheck, IconClapper, IconUpload, IconX } from "./icons";
import { GlassSelect, type GlassSelectOption } from "./GlassSelect";
import { ModelSelect, HOT_MODELS, type HotModelId } from "./ModelSelect";
import { fileToBase64 } from "./standalone/client";
import {
  DIRECT_API_ONLY_HINT,
  isApiOnlyMuseModel,
  resolveMuseModelRoute,
} from "./standalone/modelRouting";

const FIELDS = actionFields<typeof Actions>();

export type StudioSourceKind = "idea" | "script" | "upload" | "ecommerce";

const SOURCE_TABS: Array<{ kind: StudioSourceKind; label: string; hint: string }> = [
  { kind: "idea", label: "一句话", hint: "一句话，扩成整部短剧" },
  { kind: "script", label: "剧本/小说", hint: "已有文本，拆解改编" },
  { kind: "upload", label: "上传文件", hint: ".txt / .md 文本" },
  { kind: "ecommerce", label: "电商短剧", hint: "商品植入剧情带货" },
];

// 热门短剧 / AI 视频题材库（67 个，可多选最多 6 个，没有合适的可自定义输入）
const GENRES = [
  "重生", "逆袭", "霸总", "甜宠", "悬疑", "年代", "都市", "古风",
  "科幻", "搞笑", "家庭", "职场", "玄幻", "乡村", "穿越", "系统",
  "战神", "赘婿", "豪门", "婆媳", "亲情", "励志", "创业", "农村致富",
  "军旅", "警匪", "谍战", "武侠", "仙侠", "末世", "复仇", "闪婚",
  "萌宝", "团宠", "马甲", "读心", "异能", "怪谈", "治愈", "美食",
  "校园", "青春", "体育", "医疗", "律师", "消防", "非遗", "赶海",
  "种田", "直播带货", "认亲", "真假千金", "先婚后爱", "破镜重圆",
  "穿书", "民国", "宫斗", "宅斗", "修仙", "灵异", "神医", "双强",
  "无限流", "赛博朋克", "权谋", "奇幻治愈", "娱乐圈",
];
const STYLES = [
  // 原有 6 种风格
  "真人写实", "3D动画", "2D漫剧", "国风", "赛博朋克", "电影感",
  // v0.14.9 新增 14 种实用短剧风格
  "皮克斯3D", "吉卜力手绘", "日系动漫", "水墨新中式", "港风胶片", "韩系唯美",
  "美式复古漫画", "黏土定格", "油画厚涂", "极简扁平插画", "暗黑哥特", "梦幻仙境",
  "纪实抓拍", "赛璐璐复古动画",
];
const ASPECTS = ["9:16", "16:9", "1:1", "3:4"] as const;
const EPISODE_DURATIONS = [60, 90, 120];
const GENRE_OPTIONS: GlassSelectOption[] = GENRES.map((g) => ({ value: g, label: g, text: g }));
const STYLE_OPTIONS: GlassSelectOption[] = STYLES.map((st) => ({ value: st, label: st, text: st }));
const ASPECT_OPTIONS: GlassSelectOption[] = ASPECTS.map((a) => ({ value: a, label: a, text: a }));
const EPISODE_DURATION_OPTIONS: GlassSelectOption[] = EPISODE_DURATIONS.map((d) => ({
  value: String(d),
  label: `${d} 秒`,
  text: String(d),
}));
const MARKETS: Array<{ value: "domestic" | "overseas"; label: string }> = [
  { value: "domestic", label: "国内" },
  { value: "overseas", label: "出海·英文台词" },
];

const MAX_SOURCE_CHARS = 26000;

// v0.14.10: each starting tab renders its own purpose-built fields.
const IDEA_INSPIRATIONS = [
  "被退婚的女主重生回三年前，靠先知一步步逆袭成集团总裁",
  "闪婚后才发现老公是顶头上司，还是个隐藏宠妻狂魔",
  "外卖员其实是隐藏首富，被前女友当众羞辱后亮出身份",
  "农村女孩带着空间回村种田，带全村一起暴富",
  "真假千金归位，假千金靠祖传医术在豪门逆袭",
  "离婚当天，落魄妻子被首富家族接回继承家业",
];
const SCRIPT_FIDELITIES: Array<"原著优先" | "适度改编" | "爽点重写"> = ["原著优先", "适度改编", "爽点重写"];
const UPLOAD_SPLIT_RULES: Array<"按章" | "按字数" | "按场次"> = ["按章", "按字数", "按场次"];
const ECOM_CTAS = ["立即下单", "领券下单", "进直播间", "点左下角链接", "关注店铺"];
const ECOM_TEMPLATES: Array<"痛点反转" | "测评种草" | "沉浸剧情" | "达人带货"> = ["痛点反转", "测评种草", "沉浸剧情", "达人带货"];

/** 本地统计正文字数（不含空白）。 */
export function countScriptChars(text: string): number {
  return text.replace(/\s/g, "").length;
}

/** 本地识别章节标题：第X章/节/回/卷/集、Chapter N、序章/楔子/尾声/番外。 */
export function countScriptChapters(text: string): number {
  return (
    text.match(
      /^\s*(?:第\s*[0-9一二三四五六七八九十百千万零〇两]+\s*[章节回卷集]|Chapter\s*\d+|序章|楔子|尾声|番外)/gim,
    ) ?? []
  ).length;
}

export function StudioPanel({
  canvasId,
  open,
  onClose,
  onStarted,
  showToast,
}: {
  canvasId: string;
  open: boolean;
  onClose: () => void;
  onStarted: (sessionId: string) => void;
  showToast: (msg: string) => void;
}) {
  const [sourceKind, setSourceKind] = useState<StudioSourceKind>("idea");
  const [idea, setIdea] = useState("");
  const [scriptText, setScriptText] = useState("");
  const [uploadName, setUploadName] = useState("");
  const [uploadText, setUploadText] = useState("");
  const [product, setProduct] = useState("");
  const [sellingPoints, setSellingPoints] = useState("");
  // v0.14.10: tab-tailored fields — 剧本/小说
  const [scriptFidelity, setScriptFidelity] = useState<"原著优先" | "适度改编" | "爽点重写">("适度改编");
  const [scriptExtract, setScriptExtract] = useState(true);
  const [scriptAutoEpisodes, setScriptAutoEpisodes] = useState(true);
  const [scriptNotes, setScriptNotes] = useState("");
  // v0.14.10: tab-tailored fields — 上传文件
  const [uploadSplitRule, setUploadSplitRule] = useState<"按章" | "按字数" | "按场次">("按章");
  const [uploadExtractDialogue, setUploadExtractDialogue] = useState(true);
  // v0.14.10: tab-tailored fields — 电商短剧
  const [productCategory, setProductCategory] = useState("");
  const [priceHook, setPriceHook] = useState("");
  const [audience, setAudience] = useState("");
  const [ecomCta, setEcomCta] = useState("立即下单");
  const [ecomTemplate, setEcomTemplate] = useState<"痛点反转" | "测评种草" | "沉浸剧情" | "达人带货">("痛点反转");
  const [productImage, setProductImage] = useState<File | null>(null);
  const [productImagePreview, setProductImagePreview] = useState("");
  const productImageRef = useRef<HTMLInputElement | null>(null);
  const [episodes, setEpisodes] = useState(1);
  const [genres, setGenres] = useState<string[]>([]);
  const [customGenres, setCustomGenres] = useState<string[]>([]);
  const [customGenreInput, setCustomGenreInput] = useState("");
  const [genreError, setGenreError] = useState("");
  // v0.14.9: 题材 collapsed into a GlassSelect multi-select popup.
  const [genreOpen, setGenreOpen] = useState(false);
  const [style, setStyle] = useState("真人写实");
  const [aspect, setAspect] = useState<(typeof ASPECTS)[number]>("9:16");
  const [market, setMarket] = useState<"domestic" | "overseas">("domestic");
  const [episodeDuration, setEpisodeDuration] = useState(90);
  // v0.14.9: 短剧工作室 模型选择 (default Muse latest: muse-video-2.0 + muse-image-2.0).
  const [studioModel, setStudioModel] = useState<HotModelId>("muse-video-2.0");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);
  // v0.14.1: sliding white glass pill indicator behind the active source tab
  // (elastic translate3d spring, same motion as the bottom tab bar lens).
  const tabbarRef = useRef<HTMLDivElement | null>(null);
  const tabEls = useRef<Map<StudioSourceKind, HTMLButtonElement>>(new Map());
  const [tabLens, setTabLens] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const el = tabEls.current.get(sourceKind);
      if (!el) return;
      const x = el.offsetLeft;
      const w = el.offsetWidth;
      setTabLens((prev) => (prev && prev.x === x && prev.w === w ? prev : { x, w }));
    };
    place();
    const bar = tabbarRef.current;
    let ro: ResizeObserver | undefined;
    if (bar && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(place);
      ro.observe(bar);
    }
    window.addEventListener("resize", place);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [open, sourceKind]);

  if (!open) return null;

  // v0.14.9: multi-select keeps the exact max-6 rule + error message.
  const applyGenreSelection = (next: string[]) => {
    if (next.length > 6) {
      setGenreError("题材最多选 6 个，先取消一个再选");
      return;
    }
    setGenreError("");
    setGenres(next);
  };

  // 自定义题材： no chip fits -> type your own, it becomes a
  // selected chip (counts toward the 6) and can be removed.
  const addCustomGenre = () => {
    const value = customGenreInput.trim().replace(/\s+/g, "");
    if (!value) {
      setGenreError("先输入自定义题材，比如「海岛民宿创业」");
      return;
    }
    if (value.length > 12) {
      setGenreError("自定义题材最多 12 个字，写短一点");
      return;
    }
    if (genres.includes(value) || GENRES.includes(value)) {
      setGenreError(`「${value}」已经在题材里了`);
      return;
    }
    if (genres.length >= 6) {
      setGenreError("题材最多选 6 个，先取消一个再添加自定义题材");
      return;
    }
    setCustomGenres((list) => [...list, value]);
    setGenres((list) => [...list, value]);
    setCustomGenreInput("");
    setGenreError("");
  };
  const removeCustomGenre = (genre: string) => {
    setCustomGenres((list) => list.filter((g) => g !== genre));
    setGenres((list) => list.filter((g) => g !== genre));
  };

  const readUpload = async (file: File) => {
    if (!/\.(txt|md)$/i.test(file.name) && !file.type.startsWith("text/")) {
      setError("只能上传 .txt / .md 剧本文本文件");
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) {
        setError("这个文件是空的，换一个剧本文件");
        return;
      }
      setUploadName(file.name);
      setUploadText(text.slice(0, MAX_SOURCE_CHARS));
      setError(
        text.length > MAX_SOURCE_CHARS
          ? `文件较长，已取前 ${MAX_SOURCE_CHARS} 字送 Agent 拆解`
          : "",
      );
    } catch {
      setError("文件读不出来，换一个 .txt / .md 再试");
    }
  };

  const readProductImage = (file: File) => {
    if (!file.type.startsWith("image/")) {
      setError("商品参考图请上传图片文件（jpg / png / webp）");
      return;
    }
    if (productImagePreview) {
      try {
        URL.revokeObjectURL(productImagePreview);
      } catch {
        /* ignore */
      }
    }
    setProductImage(file);
    setProductImagePreview(URL.createObjectURL(file));
    setError("");
  };

  const clearProductImage = () => {
    if (productImagePreview) {
      try {
        URL.revokeObjectURL(productImagePreview);
      } catch {
        /* ignore */
      }
    }
    setProductImage(null);
    setProductImagePreview("");
    if (productImageRef.current) productImageRef.current.value = "";
  };

  const sourceBody = (): string | null => {
    if (sourceKind === "idea") {
      if (!idea.trim()) return null;
      return `一句话想法：${idea.trim()}`;
    }
    if (sourceKind === "script") {
      if (!scriptText.trim()) return null;
      return `剧本/小说原文（拆解改编）：\n${scriptText.trim().slice(0, MAX_SOURCE_CHARS)}`;
    }
    if (sourceKind === "upload") {
      if (!uploadText.trim()) return null;
      return `上传剧本文件「${uploadName}」内容（拆解改编）：\n${uploadText.trim()}`;
    }
    if (!product.trim()) return null;
    return [
      `电商短剧商品：${product.trim()}`,
      productCategory.trim() ? `类目：${productCategory.trim()}` : "",
      sellingPoints.trim() ? `核心卖点与痛点：${sellingPoints.trim()}` : "",
      priceHook.trim() ? `价格 / 优惠钩子：${priceHook.trim()}` : "",
      audience.trim() ? `目标人群：${audience.trim()}` : "",
      `剧情套路模板：${ecomTemplate}`,
      `转化 CTA 口径：${ecomCta}`,
    ]
      .filter(Boolean)
      .join("\n");
  };

  const start = async () => {
    const body = sourceBody();
    if (!body) {
      setError(
        sourceKind === "idea"
          ? "先写一句话想法，比如「被退婚的女主重生后逆袭成总裁」"
          : sourceKind === "script"
            ? "先把剧本或小说粘贴进来"
            : sourceKind === "upload"
              ? "先上传一个 .txt / .md 剧本文件"
              : "先写商品名称，比如「便携榨汁杯」",
      );
      return;
    }
    setError("");
    setSending(true);
    const pickedModel = HOT_MODELS.find((m) => m.id === studioModel);
    // v0.14.14: API-only endpoints cannot run inside direct VM chat — refuse
    // honestly instead of silently starting a wrong-model video run.
    if (pickedModel && (pickedModel.apiOnly === true || isApiOnlyMuseModel(studioModel))) {
      setError(`「${pickedModel.name}」${DIRECT_API_ONLY_HINT}，短剧工作室请改选 Muse Video 2 / Muse Image 2 等画布直连模型`);
      return;
    }
    // v0.14.14: route by modality — only a video model drives the studio
    // video pipeline; anything else routes consistently to Muse Video 2.
    const pickedRoute = resolveMuseModelRoute(studioModel);
    const studioModelValue =
      !pickedModel || studioModel === "auto"
        ? STUDIO_LATEST_MODELS.video
        : pickedRoute?.modality === "video"
          ? pickedRoute.modelValue
          : STUDIO_LATEST_MODELS.video;
    const scriptChars = countScriptChars(scriptText);
    const scriptChapters = countScriptChapters(scriptText);
    const uploadChars = countScriptChars(uploadText);
    const uploadChapters = countScriptChapters(uploadText);
    // v0.14.10: the prompt builder consumes the active tab's tailored fields.
    const content = buildStudioAutoContent({
      body,
      episodes,
      genres,
      style,
      aspect,
      market,
      episodeDuration,
      sourceKind,
      script:
        sourceKind === "script"
          ? {
              fidelity: scriptFidelity,
              extractCharacters: scriptExtract,
              autoEpisodes: scriptAutoEpisodes,
              notes: scriptNotes,
              chars: scriptChars,
              chapters: scriptChapters,
            }
          : undefined,
      upload:
        sourceKind === "upload"
          ? {
              fileName: uploadName,
              chars: uploadChars,
              chapters: uploadChapters,
              splitRule: uploadSplitRule,
              extractDialogue: uploadExtractDialogue,
            }
          : undefined,
      ecommerce:
        sourceKind === "ecommerce"
          ? {
              productName: product.trim(),
              category: productCategory.trim(),
              sellingPoints: sellingPoints.trim(),
              priceHook: priceHook.trim(),
              audience: audience.trim(),
              cta: ecomCta,
              plotTemplate: ecomTemplate,
              imageName: productImage?.name,
            }
          : undefined,
    });
    try {
      // 全自动 is the only mode: make sure the autopilot scheduler is on so
      // every blueprint node (script → assets → frames → shots → dubbing →
      // compose → cover) is generated without another tap.
      try {
        setAutopilotEnabled(canvasId, true);
      } catch {
        /* storage unavailable: scheduler still defaults to enabled */
      }
      // 电商短剧的商品参考图真正随消息上传，Agent 生成时当参考图使用。
      const attachments: Array<{ name: string; type: string; url: string; nodeId: null }> = [];
      if (sourceKind === "ecommerce" && productImage) {
        const { dataBase64, mimeType } = await fileToBase64(productImage);
        const uploaded = await api.uploadMedia({
          dataBase64,
          mimeType: mimeType || productImage.type || "image/png",
          filename: productImage.name,
        });
        attachments.push({
          name: productImage.name,
          type: mimeType || productImage.type || "image/png",
          url: uploaded.url,
          nodeId: null,
        });
      }
      const res = await api.sendAgentMessage({
        canvasId,
        sessionId: null,
        content,
        skillName: "短剧工作室",
        skillTemplate: "",
        settings: {
          mode: STUDIO_FULLAUTO_MODE,
          mediaKind: "video",
          // v0.14.9: default Muse Video 2 (muse-video-2.0); follows 模型选择.
          model: studioModelValue,
          aspect,
          resolution: "720P",
          duration: 10,
          style,
          count: 1,
          studio: { sourceKind, episodes, genres, market, episodeDuration },
        },
        attachments,
        references: [],
      });
      if (!res.spawned) {
        setError("Agent 没能启动，在 Agent 面板里点「重试发送」再试一次");
        onStarted(res.sessionId);
        return;
      }
      showToast("短剧工作室已开工，正在全自动走完整流程");
      onStarted(res.sessionId);
    } catch (e) {
      setError(e instanceof Error ? `发送失败：${e.message}` : "发送失败，再试一次");
    } finally {
      setSending(false);
    }
  };

  const scriptChars = countScriptChars(scriptText);
  const scriptChapters = countScriptChapters(scriptText);
  const uploadChars = countScriptChars(uploadText);
  const uploadChapters = countScriptChapters(uploadText);

  const chip = (active: boolean) =>
    `studio-chip${active ? " is-active" : ""}`;
  const label = "mb-1.5 block text-[11px] text-[var(--dim)]";
  const inputCls = "studio-input w-full rounded-2xl px-3.5 py-3 text-sm leading-relaxed";
  const inputSm = "studio-input w-full rounded-2xl px-3 py-2.5 text-[13px] leading-snug";
  const genreFooter = (
    <div className="studio-genre-footer">
      <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#3f4756]">
        <span>可多选 · 最多 6 个 · 已选 {genres.length}/6</span>
        {customGenres.length > 0 && (
          <span className="text-[10px] text-[#5b6475]">自定义 {customGenres.length} 个</span>
        )}
      </div>
      {customGenres.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {customGenres.map((genre) => (
            <span key={`custom-${genre}`} className="studio-chip is-active gap-1 pr-1.5">
              {genre}
              <button
                type="button"
                aria-label={`删除自定义题材 ${genre}`}
                onClick={() => removeCustomGenre(genre)}
                className="grid h-5 w-5 place-items-center rounded-full bg-black/20 text-[11px] leading-none"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="mt-2 flex items-center gap-2">
        <input
          aria-label="自定义题材输入框"
          value={customGenreInput}
          maxLength={12}
          placeholder="没有合适的题材？自己输入，如：海岛民宿创业"
          onChange={(e) => {
            setCustomGenreInput(e.target.value);
            if (genreError) setGenreError("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addCustomGenre();
            }
          }}
          className="studio-input min-h-10 min-w-0 flex-1 rounded-full px-3.5 text-sm outline-none"
        />
        <button
          type="button"
          aria-label="添加自定义题材"
          onClick={addCustomGenre}
          className="studio-chip is-active min-h-10 shrink-0 px-3.5 text-sm"
        >
          添加题材
        </button>
      </div>
      {genreError && (
        <p role="alert" className="mt-1.5 text-xs leading-relaxed text-rose-600">
          {genreError}
        </p>
      )}
    </div>
  );

  return (
    <aside
      aria-label="短剧工作室设置面板"
      data-studio-mode={STUDIO_FULLAUTO_MODE}
      className="studio-panel agent-panel-in absolute right-0 top-0 z-40 flex h-full w-full flex-col pb-safe sm:w-[440px]"
    >
      <div className="flex items-center gap-2 px-4 pb-2 pt-safe-offset-3">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-gradient-to-br from-[#5AC8FA]/25 to-[#0A84FF]/25 text-[#8ECBFF] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]">
          <IconClapper size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold leading-tight text-white">短剧工作室</h2>
          <p className="truncate text-[11px] text-[var(--dim)]">
            全自动 · 大纲 → 三视图/场景 → 分镜表 → 分镜图 → 镜头视频 → 配音 → 整集合成 → 封面
          </p>
        </div>
        <button
          type="button"
          aria-label="关闭短剧工作室面板"
          onClick={onClose}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#c9d6ea] transition hover:bg-white/10 hover:text-white"
        >
          <IconX size={17} />
        </button>
      </div>

      <div className="agent-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {/* four starting points */}
        <div
          ref={tabbarRef}
          className="studio-tabbar relative grid grid-cols-4 gap-1 rounded-2xl p-1"
          role="tablist"
          aria-label="短剧起点"
        >
          <span
            aria-hidden="true"
            className={`studio-tab-lens${tabLens ? " is-ready" : ""}`}
            style={tabLens ? { transform: `translate3d(${tabLens.x}px, 0, 0)`, width: `${tabLens.w}px` } : undefined}
          />
          {SOURCE_TABS.map((tab) => (
            <button
              key={tab.kind}
              ref={(el) => {
                if (el) tabEls.current.set(tab.kind, el);
                else tabEls.current.delete(tab.kind);
              }}
              type="button"
              role="tab"
              aria-selected={sourceKind === tab.kind}
              aria-label={`起点：${tab.label}`}
              onClick={() => {
                setSourceKind(tab.kind);
                setError("");
              }}
              className={`studio-tab relative z-[1] whitespace-nowrap rounded-xl px-1 py-2 text-[12px] leading-tight transition ${
                sourceKind === tab.kind ? "is-active font-semibold" : "hover:bg-white/5"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-[11px] text-[var(--dim)]">
          {SOURCE_TABS.find((t) => t.kind === sourceKind)?.hint}
        </p>

        <div className="mt-3">
          {sourceKind === "idea" && (
            <div className="space-y-2">
              <textarea
                aria-label="一句话想法"
                value={idea}
                rows={3}
                placeholder="比如：被退婚的女主重生回三年前，靠先知一步步逆袭成集团总裁，前夫跪求复合…"
                onChange={(e) => setIdea(e.target.value)}
                className={`${inputCls} resize-none`}
              />
              <div className="studio-chips" role="group" aria-label="一句话灵感">
                {IDEA_INSPIRATIONS.map((line) => (
                  <button
                    key={line}
                    type="button"
                    aria-label={`灵感填一填：${line}`}
                    aria-pressed={idea === line}
                    onClick={() => setIdea(line)}
                    className={chip(idea === line)}
                  >
                    {line.length > 18 ? `${line.slice(0, 18)}…` : line}
                  </button>
                ))}
              </div>
            </div>
          )}

          {sourceKind === "script" && (
            <div className="space-y-2.5">
              <div className="relative">
                <textarea
                  aria-label="粘贴剧本或小说"
                  value={scriptText}
                  {...FIELDS.sendAgentMessage.content}
                  rows={9}
                  placeholder="把剧本或小说原文整段粘贴进来，Agent 会按你的改编设置拆人物、场景和分集…"
                  onChange={(e) => setScriptText(e.target.value)}
                  className={`${inputCls} resize-none pb-9`}
                />
                <span
                  aria-live="polite"
                  className="pointer-events-none absolute bottom-2.5 right-3 rounded-full bg-black/25 px-2.5 py-0.5 text-[10px] text-[var(--dim)]"
                >
                  {scriptChars} 字 · {scriptChapters ? `识别到 ${scriptChapters} 章` : "未识别到章节标记"} · 上限 {MAX_SOURCE_CHARS}
                </span>
              </div>
              {scriptText.length > MAX_SOURCE_CHARS && (
                <p className="text-[11px] leading-relaxed text-amber-300">
                  原文较长，仅前 {MAX_SOURCE_CHARS} 字送 Agent 拆解
                </p>
              )}
              <div>
                <span className={label}>改编忠实度</span>
                <div className="studio-chips" role="group" aria-label="改编忠实度">
                  {SCRIPT_FIDELITIES.map((f) => (
                    <button
                      key={f}
                      type="button"
                      aria-label={`改编忠实度：${f}`}
                      aria-pressed={scriptFidelity === f}
                      onClick={() => setScriptFidelity(f)}
                      className={chip(scriptFidelity === f)}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
              <div className="studio-chips" role="group" aria-label="剧本解析选项">
                <button
                  type="button"
                  role="switch"
                  aria-checked={scriptExtract}
                  aria-label="自动提取人物与场景"
                  onClick={() => setScriptExtract((v) => !v)}
                  className={chip(scriptExtract)}
                >
                  自动提取人物与场景：{scriptExtract ? "开" : "关"}
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={scriptAutoEpisodes}
                  aria-label="按章节/情节自动分集"
                  onClick={() => setScriptAutoEpisodes((v) => !v)}
                  className={chip(scriptAutoEpisodes)}
                >
                  按章节/情节自动分集：{scriptAutoEpisodes ? "开" : "关"}
                </button>
              </div>
              <textarea
                aria-label="角色或剧情备注（可选）"
                value={scriptNotes}
                rows={2}
                placeholder="可选备注：主角人设、必须保留的名场面、想删掉的支线…"
                onChange={(e) => setScriptNotes(e.target.value)}
                className={`${inputCls} resize-none`}
              />
            </div>
          )}

          {sourceKind === "upload" && (
            <div className="space-y-2.5">
              <button
                type="button"
                aria-label="上传剧本文本文件（.txt 或 .md）"
                onClick={() => fileRef.current?.click()}
                className="studio-input flex min-h-24 w-full flex-col items-center justify-center gap-1.5 rounded-2xl border-dashed px-4 py-5 text-sm"
              >
                <IconUpload size={20} />
                <span>{uploadName ? `已选「${uploadName}」· 点击更换文件` : "点击选择 / 替换剧本文件"}</span>
                <span className="text-[11px] text-[var(--dim)]">本地直接解析 .txt / .md 文本（原文件不上传）</span>
              </button>
              {uploadText && (
                <>
                  <p className="studio-auto-summary line-clamp-4 whitespace-pre-wrap px-3.5 py-2.5 text-xs leading-relaxed">
                    {uploadText.slice(0, 400)}…
                  </p>
                  <p className="text-right text-[11px] text-[var(--dim)]">
                    {uploadName} · 共 {uploadChars} 字 · {uploadChapters ? `识别到 ${uploadChapters} 章` : "未识别到章节标记"}
                  </p>
                </>
              )}
              <input
                ref={fileRef}
                type="file"
                accept=".txt,.md,text/plain,text/markdown"
                aria-label="选择剧本文本文件"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void readUpload(file);
                  e.target.value = "";
                }}
              />
              <div>
                <span className={label}>拆分规则</span>
                <div className="studio-chips" role="group" aria-label="拆分规则">
                  {UPLOAD_SPLIT_RULES.map((rule) => (
                    <button
                      key={rule}
                      type="button"
                      aria-label={`拆分规则：${rule}`}
                      aria-pressed={uploadSplitRule === rule}
                      onClick={() => setUploadSplitRule(rule)}
                      className={chip(uploadSplitRule === rule)}
                    >
                      {rule === "按章" ? "按章" : rule === "按字数" ? "按字数" : "按场次"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="studio-chips" role="group" aria-label="人物与对白提取">
                <button
                  type="button"
                  role="switch"
                  aria-checked={uploadExtractDialogue}
                  aria-label="人物与对白提取"
                  onClick={() => setUploadExtractDialogue((v) => !v)}
                  className={chip(uploadExtractDialogue)}
                >
                  人物与对白提取：{uploadExtractDialogue ? "开" : "关"}
                </button>
              </div>
            </div>
          )}

          {sourceKind === "ecommerce" && (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  aria-label="商品名称"
                  value={product}
                  placeholder="商品名称 · 便携榨汁杯"
                  onChange={(e) => setProduct(e.target.value)}
                  className={inputSm}
                />
                <input
                  aria-label="商品类目"
                  value={productCategory}
                  placeholder="类目 · 小家电 / 美妆"
                  onChange={(e) => setProductCategory(e.target.value)}
                  className={inputSm}
                />
              </div>
              <textarea
                aria-label="核心卖点与痛点"
                value={sellingPoints}
                rows={2}
                placeholder="核心卖点与痛点：30 秒鲜榨、USB 充电、好清洗；痛点是办公室没时间做果汁…"
                onChange={(e) => setSellingPoints(e.target.value)}
                className={`${inputCls} resize-none`}
              />
              <div className="grid grid-cols-[1.25fr_1fr] gap-2.5">
                <input
                  aria-label="价格 / 优惠钩子"
                  value={priceHook}
                  placeholder="价格 / 优惠钩子 · 第二件半价"
                  onChange={(e) => setPriceHook(e.target.value)}
                  className={inputSm}
                />
                <input
                  aria-label="目标人群"
                  value={audience}
                  placeholder="目标人群 · 上班族 / 宝妈"
                  onChange={(e) => setAudience(e.target.value)}
                  className={inputSm}
                />
              </div>
              <div>
                <span className={label}>转化 CTA 口径</span>
                <div className="studio-chips" role="group" aria-label="转化 CTA 口径">
                  {ECOM_CTAS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`转化 CTA：${c}`}
                      aria-pressed={ecomCta === c}
                      onClick={() => setEcomCta(c)}
                      className={chip(ecomCta === c)}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className={label}>剧情套路模板</span>
                <div className="studio-chips" role="group" aria-label="剧情套路模板">
                  {ECOM_TEMPLATES.map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-label={`剧情套路模板：${t}`}
                      aria-pressed={ecomTemplate === t}
                      onClick={() => setEcomTemplate(t)}
                      className={chip(ecomTemplate === t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className={label}>商品参考图</span>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    aria-label="上传商品参考图"
                    onClick={() => productImageRef.current?.click()}
                    className="studio-input flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border-dashed p-0"
                  >
                    {productImagePreview ? (
                      <img src={productImagePreview} alt="商品参考图预览" className="h-full w-full object-cover" />
                    ) : (
                      <IconUpload size={18} />
                    )}
                  </button>
                  <div className="min-w-0 flex-1 text-[11px] leading-relaxed text-[var(--dim)]">
                    {productImage ? (
                      <>
                        <span className="block truncate text-[var(--text)]">{productImage.name}</span>
                        <button
                          type="button"
                          aria-label="移除商品参考图"
                          onClick={clearProductImage}
                          className="text-rose-300 underline"
                        >
                          移除
                        </button>
                      </>
                    ) : (
                      <>
                        上传 1 张商品图（jpg / png / webp）
                        <br />
                        会随消息上传，生成时保持商品外观一致
                      </>
                    )}
                  </div>
                </div>
                <input
                  ref={productImageRef}
                  type="file"
                  accept="image/*"
                  aria-label="选择商品参考图"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) readProductImage(file);
                    e.target.value = "";
                  }}
                />
              </div>
            </div>
          )}
        </div>

        {/* structured settings */}
        <div className="mt-5 space-y-4">
          <div>
            <span className={label}>
              集数：<span className="text-sm font-semibold text-white">{episodes} 集</span>
              {episodes === 1 ? "（1 集全自动跑完整条流水线）" : "（每集都全自动走完整条流水线）"}
            </span>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-[var(--dim)]">1</span>
              <input
                aria-label="集数（1 到 100 集）"
                {...FIELDS.sendAgentMessage.settings.studio.episodes}
                type="range"
                value={episodes}
                onChange={(e) => setEpisodes(Number(e.target.value))}
                className="min-w-0 flex-1 accent-[#0a84ff]"
              />
              <span className="text-[11px] text-[var(--dim)]">100</span>
              <input
                type="number"
                aria-label="集数数值"
                {...FIELDS.sendAgentMessage.settings.studio.episodes}
                value={episodes}
                onChange={(e) => {
                  const v = Math.round(Number(e.target.value));
                  if (Number.isFinite(v)) setEpisodes(Math.min(100, Math.max(1, v)));
                }}
                className="studio-input w-16 rounded-xl px-2 py-1.5 text-center text-sm outline-none"
              />
            </div>
          </div>

          {sourceKind === "idea" && (
          <div>
            <GlassSelect
              label="题材"
              hint={`可多选 · 最多 6 个 · 已选 ${genres.length}/6`}
              aria-label="题材（可多选，最多 6 个）"
              multiple
              values={genres}
              onValuesChange={applyGenreSelection}
              options={GENRE_OPTIONS}
              triggerText={
                genres.length
                  ? `${genres.join("、")} (${genres.length}/6)`
                  : "题材 · 已选 0/6"
              }
              open={genreOpen}
              onOpenChange={(next) => {
                setGenreOpen(next);
                if (!next) setGenreError("");
              }}
              compact
              footer={genreFooter}
            />
            {!genreOpen && genreError && (
              <p role="alert" className="mt-1.5 text-xs leading-relaxed text-rose-600">
                {genreError}
              </p>
            )}
          </div>
          )}

          <div>
            <GlassSelect
              label="风格"
              hint="只选一种 · 全片统一不混搭"
              aria-label="风格（单选）"
              value={style}
              onValueChange={setStyle}
              options={STYLE_OPTIONS}
              compact
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <GlassSelect
                label="画幅"
                aria-label="画幅"
                value={aspect}
                onValueChange={(next) => {
                  if (next === "9:16" || next === "16:9" || next === "1:1" || next === "3:4") {
                    setAspect(next);
                  }
                }}
                options={ASPECT_OPTIONS}
                compact
              />
            </div>
            <div className="min-w-0">
              <GlassSelect
                label="单集时长目标"
                aria-label="单集时长目标"
                value={String(episodeDuration)}
                onValueChange={(next) => {
                  const d = Number(next);
                  if (EPISODE_DURATIONS.includes(d)) setEpisodeDuration(d);
                }}
                options={EPISODE_DURATION_OPTIONS}
                compact
              />
            </div>
          </div>

          <div>
            <span className={label}>面向市场</span>
            <div className="studio-chips" role="group" aria-label="面向市场">
              {MARKETS.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  aria-label={`面向市场：${m.label}`}
                  aria-pressed={market === m.value}
                  onClick={() => setMarket(m.value)}
                  className={chip(market === m.value)}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <ModelSelect value={studioModel} onChange={setStudioModel} />
          </div>

          <div>
            <span className={label}>执行模式（默认锁定，全自动零人工干预）</span>
            <div className="studio-chips" role="group" aria-label="执行模式">
              <button
                type="button"
                aria-label="执行模式：全自动，一句话跑完整链到成片和封面"
                aria-pressed="true"
                data-mode="fullauto"
                className="studio-chip is-locked cursor-default"
              >
                全自动
              </button>
              <span className="text-[11px] text-[var(--dim)]">
                无需逐个点生成 · 可随时停止
              </span>
            </div>
          </div>

          <p className="studio-auto-summary px-3.5 py-2.5 text-xs leading-relaxed">
            {STUDIO_FULLAUTO_SUMMARY}
          </p>
        </div>
      </div>

      <div className="border-t border-white/10 px-4 pb-safe-offset-3 pt-3">
        {error && (
          <p role="alert" className="mb-2 text-[13px] leading-relaxed text-rose-300">
            {error}
          </p>
        )}
        <button
          type="button"
          aria-label="开始创作短剧"
          onClick={() => void start()}
          disabled={sending}
          className="studio-cta flex w-full items-center justify-center gap-2 px-6 py-3 text-[15px] disabled:cursor-wait disabled:opacity-60"
        >
          {sending ? (
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
            />
          ) : (
            <IconCheck size={16} />
          )}
          {sending ? "正在开工…" : `开始创作${episodes > 1 ? `（${episodes} 集）` : ""}`}
        </button>
      </div>
    </aside>
  );
}
