// 短剧工作室 settings panel.
//
// Four starting points （一句话想法 / 粘贴剧本或小说 / 上传剧本文本 /
// 电商短剧） plus structured drama settings （集数 / 题材 / 风格 /
// 画幅 / 面向市场 / 单集时长）. 开始创作 sends the structured
// parameters to the canvas Agent as a /短剧工作室 run; the Agent
// then executes the six-stage pipeline on the canvas （大纲 → 资产区
// 锁脸 → 按集分镜 → 生成 → 配音 → 时间线） and reports in the Agent
// panel.

import { useRef, useState } from "react";
import { actionFields } from "./standalone/fields";
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import { IconCheck, IconClapper, IconUpload, IconX } from "./icons";

const FIELDS = actionFields<typeof Actions>();

export type StudioSourceKind = "idea" | "script" | "upload" | "ecommerce";

const SOURCE_TABS: Array<{ kind: StudioSourceKind; label: string; hint: string }> = [
  { kind: "idea", label: "一句话想法", hint: "一句话，扩成整部短剧" },
  { kind: "script", label: "粘贴剧本/小说", hint: "已有文本，拆解改编" },
  { kind: "upload", label: "上传剧本文件", hint: ".txt / .md 文本" },
  { kind: "ecommerce", label: "电商短剧", hint: "商品植入剧情带货" },
];

// 热门短剧 / AI 视频题材库（44 个，可多选最多 6 个）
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
const STYLES = ["真人写实", "3D动画", "2D漫剧", "国风", "赛博朋克", "电影感"];
const ASPECTS = ["9:16", "16:9", "1:1", "3:4"] as const;
const EPISODE_DURATIONS = [60, 90, 120];

const MAX_SOURCE_CHARS = 26000;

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
  const [episodes, setEpisodes] = useState(1);
  const [genres, setGenres] = useState<string[]>([]);
  const [customGenres, setCustomGenres] = useState<string[]>([]);
  const [customGenreInput, setCustomGenreInput] = useState("");
  const [genreError, setGenreError] = useState("");
  const [style, setStyle] = useState("真人写实");
  const [aspect, setAspect] = useState<(typeof ASPECTS)[number]>("9:16");
  const [market, setMarket] = useState<"domestic" | "overseas">("domestic");
  const [episodeDuration, setEpisodeDuration] = useState(90);
  const [mode, setMode] = useState<"fullauto" | "auto" | "confirm">("fullauto");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const toggleGenre = (genre: string) => {
    setGenreError("");
    setGenres((list) => {
      if (list.includes(genre)) return list.filter((g) => g !== genre);
      if (list.length >= 6) {
        setGenreError("题材最多选 6 个，先取消一个再选");
        return list;
      }
      return [...list, genre];
    });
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
    return `电商短剧商品：${product.trim()}${sellingPoints.trim() ? `\n核心卖点：${sellingPoints.trim()}` : ""}`;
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
              : "先写商品描述",
      );
      return;
    }
    setError("");
    setSending(true);
    const content = [
      `/短剧工作室`,
      body,
      ``,
      `短剧设置：${episodes} 集 · 题材 ${genres.length ? genres.join("、") : "按内容自选"} · 风格 ${style} · 画幅 ${aspect} · ${market === "overseas" ? "出海（英文台词）" : "国内市场"} · 单集约 ${episodeDuration} 秒`,
      style === "真人写实"
        ? `风格硬锁：真人写实=现实生活写实。人物场景严格按现实生活的样子生成（普通长相、真实皮肤纹理、日常服装、真实生活空间、自然光、手机直出感），禁止混入动漫/3D/插画/赛博朋克等任何其它风格，禁止 AI 感油腻味（塑料磨皮、网红脸、油光、CG 感、样板间场景）。`
        : `风格锁定：全片统一「${style}」一种风格，不混入其它风格。`,
      episodes > 1
        ? `额度保护：第 1 集完整做（三视图/场景资产+分镜表+分镜图+前 2 镜视频+配音+时间线），其余集先建大纲与分镜结构。`
        : `先做第 1 集全链路试跑。`,
    ].join("\n");
    try {
      const res = await api.sendAgentMessage({
        canvasId,
        sessionId: null,
        content,
        skillName: "短剧工作室",
        skillTemplate: "",
        settings: {
          mode,
          mediaKind: "video",
          model: "智能模型",
          aspect,
          resolution: "720P",
          duration: 10,
          style,
          count: 1,
          studio: { sourceKind, episodes, genres, market, episodeDuration },
        },
        attachments: [],
        references: [],
      });
      if (!res.spawned) {
        setError("Agent 没能启动，在 Agent 面板里点「重试发送」再试一次");
        onStarted(res.sessionId);
        return;
      }
      showToast("短剧工作室已开工，Agent 正在画布上搭流水线");
      onStarted(res.sessionId);
    } catch (e) {
      setError(e instanceof Error ? `发送失败：${e.message}` : "发送失败，再试一次");
    } finally {
      setSending(false);
    }
  };

  const chip = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-[13px] transition active:scale-[0.98] ${
      active
        ? "bg-white font-semibold text-black"
        : "border border-white/10 bg-white/5 text-[#d8d8de] hover:bg-white/10"
    }`;
  const label = "mb-1.5 block text-[11px] text-[var(--dim)]";
  const inputCls =
    "w-full rounded-2xl border border-white/8 bg-black/40 px-3.5 py-3 text-sm leading-relaxed outline-none placeholder:text-[var(--dim)]/80 focus:border-cyan-300/40";

  return (
    <aside
      aria-label="短剧工作室设置面板"
      className="agent-panel-in glass-strong absolute right-0 top-0 z-40 flex h-full w-full flex-col border-l pb-safe sm:w-[440px]"
    >
      <div className="flex items-center gap-2 px-4 pb-2 pt-safe-offset-3">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-rose-400/15 text-rose-300">
          <IconClapper size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold leading-tight">短剧工作室</h2>
          <p className="truncate text-[11px] text-[var(--dim)]">
            剧本 → 三视图/场景 → 分镜表 → 分镜图 → 镜头视频 → 配音 → 时间线
          </p>
        </div>
        <button
          type="button"
          aria-label="关闭短剧工作室面板"
          onClick={onClose}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#c9c9d1] transition hover:bg-white/10 hover:text-white"
        >
          <IconX size={17} />
        </button>
      </div>

      <div className="agent-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {/* four starting points */}
        <div className="grid grid-cols-4 gap-1 rounded-2xl bg-black/30 p-1" role="tablist" aria-label="短剧起点">
          {SOURCE_TABS.map((tab) => (
            <button
              key={tab.kind}
              type="button"
              role="tab"
              aria-selected={sourceKind === tab.kind}
              aria-label={`起点：${tab.label}`}
              onClick={() => {
                setSourceKind(tab.kind);
                setError("");
              }}
              className={`rounded-xl px-1 py-2 text-[12px] leading-tight transition ${
                sourceKind === tab.kind
                  ? "bg-white font-semibold text-black"
                  : "text-[#c9c9d1] hover:bg-white/5"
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
            <textarea
              aria-label="一句话想法"
              value={idea}
              rows={3}
              placeholder="比如：被退婚的女主重生回三年前，靠先知一步步逆袭成集团总裁，前夫跪求复合…"
              onChange={(e) => setIdea(e.target.value)}
              className={`${inputCls} resize-none`}
            />
          )}
          {sourceKind === "script" && (
            <>
              <textarea
                aria-label="粘贴剧本或小说"
                value={scriptText}
                {...FIELDS.sendAgentMessage.content}
                rows={8}
                placeholder="把剧本或小说原文粘贴进来，Agent 会拆人物、场景和分集…"
                onChange={(e) => setScriptText(e.target.value)}
                className={`${inputCls} resize-none`}
              />
              <p className="mt-1 text-right text-[11px] text-[var(--dim)]">
                {scriptText.length} / {MAX_SOURCE_CHARS} 字
              </p>
            </>
          )}
          {sourceKind === "upload" && (
            <div>
              <button
                type="button"
                aria-label="上传剧本文本文件（.txt 或 .md）"
                onClick={() => fileRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-white/15 bg-black/30 px-4 py-5 text-sm text-[#d8d8de] transition hover:bg-white/5"
              >
                <IconUpload size={16} />
                {uploadName ? `已选「${uploadName}」，点这里换一个` : "选择 .txt / .md 剧本文件"}
              </button>
              {uploadText && (
                <p className="mt-2 line-clamp-4 whitespace-pre-wrap rounded-2xl bg-black/30 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--dim)]">
                  {uploadText.slice(0, 400)}…
                </p>
              )}
              {uploadText && (
                <p className="mt-1 text-right text-[11px] text-[var(--dim)]">
                  共 {uploadText.length} 字
                </p>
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
            </div>
          )}
          {sourceKind === "ecommerce" && (
            <div className="space-y-2.5">
              <textarea
                aria-label="商品描述"
                value={product}
                rows={2}
                placeholder="商品描述：比如「便携榨汁杯，USB 充电，办公室和健身房都能用」"
                onChange={(e) => setProduct(e.target.value)}
                className={`${inputCls} resize-none`}
              />
              <textarea
                aria-label="核心卖点"
                value={sellingPoints}
                rows={2}
                placeholder="核心卖点：30 秒鲜榨、好清洗、第二件半价…"
                onChange={(e) => setSellingPoints(e.target.value)}
                className={`${inputCls} resize-none`}
              />
            </div>
          )}
        </div>

        {/* structured settings */}
        <div className="mt-5 space-y-4">
          <div>
            <span className={label}>
              集数：<span className="text-sm font-semibold text-white">{episodes} 集</span>
              {episodes > 1 && "（多集先建结构：第 1 集完整生成，其余集建大纲与分镜）"}
              {episodes === 1 && "（先 1 集试跑全链路）"}
            </span>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-[var(--dim)]">1</span>
              <input
                aria-label="集数（1 到 100 集）"
                {...FIELDS.sendAgentMessage.settings.studio.episodes}
                type="range"
                value={episodes}
                onChange={(e) => setEpisodes(Number(e.target.value))}
                className="min-w-0 flex-1 accent-rose-400"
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
                className="w-16 rounded-xl border border-white/10 bg-black/40 px-2 py-1.5 text-center text-sm outline-none focus:border-cyan-300/40"
              />
            </div>
          </div>

          <div>
            <span className={label}>题材（可多选，最多 6 个，已选 {genres.length}/6；没有合适的就自定义输入）</span>
            <div className="flex flex-wrap gap-1.5">
              {GENRES.map((genre) => (
                <button
                  key={genre}
                  type="button"
                  aria-label={`题材 ${genre}`}
                  aria-pressed={genres.includes(genre)}
                  onClick={() => toggleGenre(genre)}
                  className={chip(genres.includes(genre))}
                >
                  {genre}
                </button>
              ))}
              {customGenres.map((genre) => (
                <span
                  key={`custom-${genre}`}
                  className="flex items-center gap-1 rounded-full bg-cyan-300 py-1.5 pl-3 pr-1.5 text-[13px] font-semibold text-black"
                >
                  {genre}
                  <button
                    type="button"
                    aria-label={`删除自定义题材 ${genre}`}
                    onClick={() => removeCustomGenre(genre)}
                    className="grid h-5 w-5 place-items-center rounded-full bg-black/15 text-[11px] leading-none"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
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
                className="min-h-10 min-w-0 flex-1 rounded-full border border-white/10 bg-black/40 px-3.5 text-sm outline-none placeholder:text-[var(--dim)]/80 focus:border-cyan-300/40"
              />
              <button
                type="button"
                aria-label="添加自定义题材"
                onClick={addCustomGenre}
                className="min-h-10 shrink-0 rounded-full bg-white px-4 text-sm font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
              >
                添加题材
              </button>
            </div>
            {genreError && (
              <p role="alert" className="mt-1.5 text-xs leading-relaxed text-rose-300">
                {genreError}
              </p>
            )}
          </div>

          <div>
            <span className={label}>风格（只选一种，全片统一不混搭）</span>
            <div className="flex flex-wrap gap-1.5">
              {STYLES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-label={`风格 ${s}`}
                  aria-pressed={style === s}
                  onClick={() => setStyle(s)}
                  className={chip(style === s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          {style === "真人写实" && (
            <p className="rounded-2xl bg-emerald-400/10 px-3.5 py-2.5 text-xs leading-relaxed text-emerald-200 ring-1 ring-emerald-300/20">
              真人写实硬锁：严格按现实生活的场景人物生成——普通长相、真实皮肤纹理、日常服装、真实生活空间、自然光；禁止混入动漫/3D/插画等其它风格，禁止 AI 感油腻味（塑料磨皮、网红脸、油光、样板间）。
            </p>
          )}

          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className={label}>画幅</span>
              <div className="flex flex-wrap gap-1.5">
                {ASPECTS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    aria-label={`画幅 ${a}`}
                    aria-pressed={aspect === a}
                    onClick={() => setAspect(a)}
                    className={chip(aspect === a)}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className={label}>单集时长目标</span>
              <div className="flex flex-wrap gap-1.5">
                {EPISODE_DURATIONS.map((d) => (
                  <button
                    key={d}
                    type="button"
                    aria-label={`单集时长 ${d} 秒`}
                    aria-pressed={episodeDuration === d}
                    onClick={() => setEpisodeDuration(d)}
                    className={chip(episodeDuration === d)}
                  >
                    {d} 秒
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className={label}>面向市场</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  aria-label="面向市场：国内"
                  aria-pressed={market === "domestic"}
                  onClick={() => setMarket("domestic")}
                  className={chip(market === "domestic")}
                >
                  国内
                </button>
                <button
                  type="button"
                  aria-label="面向市场：出海（英文台词）"
                  aria-pressed={market === "overseas"}
                  onClick={() => setMarket("overseas")}
                  className={chip(market === "overseas")}
                >
                  出海·英文台词
                </button>
              </div>
            </div>
            <div>
              <span className={label}>执行模式</span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-label="执行模式：全自动，一句话跑完整链到成片和封面"
                  aria-pressed={mode === "fullauto"}
                  onClick={() => setMode("fullauto")}
                  className={chip(mode === "fullauto")}
                >
                  全自动
                </button>
                <button
                  type="button"
                  aria-label="执行模式：自动生成首批"
                  aria-pressed={mode === "auto"}
                  onClick={() => setMode("auto")}
                  className={chip(mode === "auto")}
                >
                  自动生成
                </button>
                <button
                  type="button"
                  aria-label="执行模式：只建结构，我确认后再生成"
                  aria-pressed={mode === "confirm"}
                  onClick={() => setMode("confirm")}
                  className={chip(mode === "confirm")}
                >
                  先确认
                </button>
              </div>
            </div>
          </div>

          <p className="rounded-2xl bg-black/30 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--dim)]">
            全自动：Agent 自主走完整链——大纲→三视图/场景资产→分镜表→逐镜分镜图（根据三视图生成）→镜头视频（以分镜图为首帧）→配音→自动合成整集→生成封面，中途可在 Agent 面板插话或点「停止全自动」。
            自动生成只跑首批（资产图+前 2 镜分镜图、第 1 集前 2 镜视频、配音 1 条），其余点分镜表「按三视图生成分镜图」或组头「整组生成」续跑。
          </p>
        </div>
      </div>

      <div className="border-t border-white/5 px-4 pb-safe-offset-3 pt-3">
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
          className="flex w-full items-center justify-center gap-2 rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-black shadow-lg transition hover:brightness-90 active:scale-[0.99] disabled:cursor-wait disabled:opacity-60"
        >
          {sending ? (
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-black/25 border-t-black"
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
