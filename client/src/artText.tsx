// 艺术字助手: one-click artistic-lettering images, sitting left of
// 短剧工作室 in the top bar (2026-12-19 user request). Eight uses —
// 姓氏头像壁纸 / 艺术字海报 / 产品详情 / 直播展台背景 /
// 婚庆请柬迎宾 / 节日贺卡 / 店铺招牌Logo字 / 表情包改字 — each
// with its own layout recipe. The flow borrows the 电商详情 skill's
// discipline: 文案确认 (the exact wording is previewed and locked
// before generating) → 风格锁定 (one named style recipe, written
// into the brief node and the prompt) → 小样多版 (count 1/2/4
// variants in one node to pick from). Generation itself is the
// canvas's real queue: App builds 文案与风格锁定 → 艺术字成图 nodes
// (plus the reference image node when one is uploaded) and enqueues
// immediately; the result backfills the image node in place.

import { useEffect, useRef, useState } from "react";
import { IconCheck, IconSparkles, IconText, IconUpload, IconX } from "./icons";

export type ArtTextCategory =
  | "surname"
  | "poster"
  | "product"
  | "live"
  | "wedding"
  | "festival"
  | "sign"
  | "meme";

export type ArtTextAspect = "9:16" | "16:9" | "1:1" | "3:4";

export type ArtTextOptions = {
  category: ArtTextCategory;
  mainText: string;
  subtitle: string;
  style: string;
  aspect: ArtTextAspect;
  extra: string;
  count: number;
};

export type ArtTextCategoryMeta = {
  key: ArtTextCategory;
  label: string;
  hint: string;
  mainLabel: string;
  mainPlaceholder: string;
  subtitleLabel: string;
  subtitlePlaceholder: string;
  extraLabel: string;
  extraPlaceholder: string;
  defaultAspect: ArtTextAspect;
  defaultStyle: string;
  // Scene + layout recipe spliced into the generation prompt.
  scene: string;
  layout: string;
};

export const ART_TEXT_CATEGORIES: ArtTextCategoryMeta[] = [
  {
    key: "surname",
    label: "姓氏头像壁纸",
    hint: "一个姓氏做主角，头像/壁纸都能用",
    mainLabel: "姓氏（或名字）",
    mainPlaceholder: "例如：张",
    subtitleLabel: "副标题（可不写）",
    subtitlePlaceholder: "例如：张氏 · 平安喜乐",
    extraLabel: "想要的元素（可不写）",
    extraPlaceholder: "例如：梅花、祥云、星空、猫咪",
    defaultAspect: "1:1",
    defaultStyle: "国潮纹样",
    scene: "姓氏主题头像/壁纸图：姓氏本身就是画面绝对主角，装饰元素（花鸟、祥云、星光、山水等）围绕字形生长、与笔画自然融合，背景干净有氛围、不抢字",
    layout: "姓氏大字居中占画面约 55%–65%，四周留足呼吸感；副标题小字排在正下方居中；头像裁切时字仍完整，关键笔画不贴边",
  },
  {
    key: "poster",
    label: "艺术字海报",
    hint: "标题字即主视觉，活动/宣传海报",
    mainLabel: "海报主标题",
    mainPlaceholder: "例如：夏日狂欢节",
    subtitleLabel: "副标题（可不写）",
    subtitlePlaceholder: "例如：8月1日–8月7日 · 全场五折起",
    extraLabel: "海报主题/氛围（可不写）",
    extraPlaceholder: "例如：夏日海边、冰饮、西瓜、清凉感",
    defaultAspect: "3:4",
    defaultStyle: "3D立体",
    scene: "艺术字海报：主标题做成强烈的艺术字主视觉，主题元素融入笔画与背景（材质、光影、漂浮小元素呼应主题），一眼抓人、缩略图也读得清标题",
    layout: "主标题占画面上半部或正中、字号最大层级最强；副标题在标题下方小一号排齐；上下留安全边距，重要文字不贴边不被元素遮挡",
  },
  {
    key: "product",
    label: "产品详情",
    hint: "产品图+卖点大字，详情页/主图",
    mainLabel: "卖点大字（主标题）",
    mainPlaceholder: "例如：冰感防晒 一穿就凉",
    subtitleLabel: "副标题/卖点小字（可不写）",
    subtitlePlaceholder: "例如：UPF50+ · 可机洗 · 男女同款",
    extraLabel: "产品与卖点补充（可不写）",
    extraPlaceholder: "例如：冰丝防晒衣，35度穿不闷，骑车通勤都行",
    defaultAspect: "3:4",
    defaultStyle: "金属质感",
    scene: "电商产品详情图：产品是画面主体（上传了参考图就严格锁定它的外观、配色与 Logo，只换背景与版式），卖点大字做艺术字标题与产品呼应，背景衬托产品质感",
    layout: "卖点大字在上部或侧边、层级最强，产品居中偏下完整露出不裁切，副标题小字排在大字下方；只写用户给的卖点，不编造价格、功效、销量",
  },
  {
    key: "live",
    label: "直播展台背景",
    hint: "直播间背景墙，中间留给主播",
    mainLabel: "展台大字（品牌/活动名）",
    mainPlaceholder: "例如：淑婷优选",
    subtitleLabel: "副标题（可不写）",
    subtitlePlaceholder: "例如：每晚8点开播 · 好物专场",
    extraLabel: "展台氛围（可不写）",
    extraPlaceholder: "例如：暖光货架、绿植、节日彩带",
    defaultAspect: "16:9",
    defaultStyle: "霓虹发光",
    scene: "直播展台背景墙：像真实直播间的布景墙/展台，品牌大字做成立体发光字或灯箱字挂在背景上，货架、灯光、装饰营造带货氛围",
    layout: "大字排在画面上部或左右两侧，画面正中留出干净区域给主播和产品（不要在正中堆字堆物）；副标题在上部大字下方；整体在手机小窗里也读得清品牌名",
  },
  {
    key: "wedding",
    label: "婚庆请柬迎宾",
    hint: "新人名字+日期，请柬/迎宾牌",
    mainLabel: "新人名字（主标题）",
    mainPlaceholder: "例如：张伟 ❤ 李娜",
    subtitleLabel: "日期/地点（可不写）",
    subtitlePlaceholder: "例如：2026.10.01 · 幸福大酒店",
    extraLabel: "婚礼氛围（可不写）",
    extraPlaceholder: "例如：香槟玫瑰、森系绿植、星空蓝",
    defaultAspect: "3:4",
    defaultStyle: "甜心奶油",
    scene: "婚庆请柬/迎宾牌：新人名字做优雅艺术字主标题，花艺、丝带、光点等婚礼元素轻盈环绕，浪漫高级、不俗艳",
    layout: "名字居中层级最强，日期地点小字排在名字下方居中，四周花艺留白平衡；文字区域干净，方便打印成请柬或迎宾牌",
  },
  {
    key: "festival",
    label: "节日贺卡",
    hint: "节日祝福大字，贺卡/朋友圈图",
    mainLabel: "祝福大字",
    mainPlaceholder: "例如：新年快乐",
    subtitleLabel: "副标题（可不写）",
    subtitlePlaceholder: "例如：愿新的一年，平安顺遂",
    extraLabel: "节日/元素（可不写）",
    extraPlaceholder: "例如：春节、灯笼、烟花、生肖马",
    defaultAspect: "3:4",
    defaultStyle: "国潮纹样",
    scene: "节日贺卡图：祝福语做喜庆艺术字主视觉，节日标志元素（灯笼、烟花、花朵、月亮等按节日选）与字形融合，氛围浓但不杂乱",
    layout: "祝福大字居中偏上、层级最强，副标题小字在下方居中，底部可留一小块干净区域方便加落款；发朋友圈缩略图也读得清祝福",
  },
  {
    key: "sign",
    label: "店铺招牌Logo字",
    hint: "店名艺术字，招牌/Logo 都能用",
    mainLabel: "店铺名（Logo 字）",
    mainPlaceholder: "例如：老张面馆",
    subtitleLabel: "副标题/品类（可不写）",
    subtitlePlaceholder: "例如：手工拉面 · 二十年老店",
    extraLabel: "行业与感觉（可不写）",
    extraPlaceholder: "例如：面馆，要烟火气、老字号感觉",
    defaultAspect: "16:9",
    defaultStyle: "书法笔意",
    scene: "店铺招牌/Logo 艺术字：店名做成有辨识度的招牌字，正面平视呈现（像招牌门头或 Logo 定稿图），字形结构稳、远看也认得出，配一个小图形符号呼应行业",
    layout: "店名横排居中、字距均匀层级最强，副标题小字在店名下方居中；背景简洁衬字，画面干净可直接拿去做招牌或头像",
  },
  {
    key: "meme",
    label: "表情包改字",
    hint: "大字配表情，聊天斗图用",
    mainLabel: "表情包文字",
    mainPlaceholder: "例如：我太难了",
    subtitleLabel: "小字补充（可不写）",
    subtitlePlaceholder: "例如：（小声）",
    extraLabel: "表情/角色（可不写）",
    extraPlaceholder: "例如：抱头崩溃的橘猫、捂脸笑",
    defaultAspect: "1:1",
    defaultStyle: "童趣圆润",
    scene: "表情包图：一个表情夸张、情绪到位的角色（动物或卡通人物，上传了参考图就保持那个角色）配大号艺术字，情绪和文字互相放大，聊天里一眼看懂",
    layout: "角色占画面主体，文字大字排在上部或下部、描边醒目不挡脸；背景简洁纯色或轻氛围，缩成聊天小图也读得清字",
  },
];

export const ART_TEXT_STYLES: Array<{ label: string; recipe: string }> = [
  { label: "霓虹发光", recipe: "霓虹灯管字：笔画是发光的灯管，带辉光与光晕，夜色深色背景衬托，边缘有真实灯管的亮芯与散射" },
  { label: "金属质感", recipe: "金属立体字：拉丝/抛光金属材质，倒角高光与环境反射真实，厚重有分量，投影扎实" },
  { label: "书法笔意", recipe: "书法艺术字：毛笔笔锋、飞白与墨色浓淡，笔画有提按顿挫，留白讲究，可带一枚小印章点缀（印章不要出现可读错字）" },
  { label: "童趣圆润", recipe: "童趣圆润字：笔画圆滚滚、糖果配色，带小星星/云朵/笑脸等可爱小元素，描边干净，亲切好读" },
  { label: "甜心奶油", recipe: "甜心奶油字：奶油裱花/软糖质感，粉彩配色，笔画柔软圆润带高光，点缀小花小爱心，温柔浪漫" },
  { label: "国潮纹样", recipe: "国潮艺术字：汉字结构融入祥云/回纹/花鸟等中式纹样，红金或青绿配色，现代排版+传统纹样，精致不土" },
  { label: "黑金高级", recipe: "黑金高级字：深黑底+鎏金笔画，金箔/烫金质感，细线条与大留白，克制奢华" },
  { label: "冰晶透亮", recipe: "冰晶字：笔画是透亮冰块/水晶材质，折射与霜花纹理，冷色光，清凉通透" },
  { label: "火焰炽热", recipe: "火焰字：笔画带真实火焰与火星，熔岩般的橙红渐变，热浪感强但字形仍完整可读" },
  { label: "水墨晕染", recipe: "水墨字：墨色在宣纸上晕染，浓淡干湿分明，配远山/枝叶等淡墨意境，清雅留白" },
  { label: "像素游戏", recipe: "像素游戏字：8-bit 像素块拼字，复古游戏配色与描边，带小像素图标点缀，怀旧街机感" },
  { label: "3D立体", recipe: "3D 立体字：饱满的立体厚度与斜切面，渐变配色+柔和投影，现代海报感，层级跳脱" },
];

export function artTextCategoryMeta(key: ArtTextCategory): ArtTextCategoryMeta {
  return ART_TEXT_CATEGORIES.find((c) => c.key === key) ?? ART_TEXT_CATEGORIES[0]!;
}

export function artTextStyleRecipe(style: string): string {
  return ART_TEXT_STYLES.find((s) => s.label === style)?.recipe ?? style;
}

// Per-character decomposition （共N字、第1字「羊」…): naming each
// character in order is the strongest prompt lever against the
// image model inventing pseudo-characters （羊年大吉 → 乱字）.
// The server adds the same lock plus a hard verification gate:
// the generating agent must read the finished image back
// character-by-character, and a mismatch is refused and
// regenerated instead of delivered.
function spellChars(value: string): string {
  const chars = [...value].filter((c) => c.trim());
  return `共 ${chars.length} 个字，顺序依次是：${chars
    .map((c, i) => `第${i + 1}字「${c}」`)
    .join("、")}`;
}

// The full generation prompt for one 艺术字成图 node. Wording is
// locked verbatim （文案确认）: the model may style the letters but
// must not rewrite, add or drop a single character.
export function buildArtTextPrompt(options: ArtTextOptions, hasReference: boolean): string {
  const meta = artTextCategoryMeta(options.category);
  const lines = [
    `${meta.label}艺术字图片（画幅 ${options.aspect}）：${meta.scene}。`,
    `主标题文字（逐字锁定，一个字都不能改、不能多、不能少）：「${options.mainText}」，${spellChars(options.mainText)}。每个字都必须是真实存在的标准字形（原文简体写简体、繁体写繁体），笔画完整结构正确，不许多一笔少一笔、不许自创字/形近伪字/把两个字粘成一个。`,
    options.subtitle
      ? `副标题文字（逐字锁定）：「${options.subtitle}」，${spellChars(options.subtitle)}，同样逐字标准字形。`
      : "没有副标题，画面里不要自己编任何小字、字母、拼音、英文或印章字。",
    `风格锁定「${options.style}」：${artTextStyleRecipe(options.style)}。整张图只用这一种风格，配色与材质统一，不要混搭别的字效。`,
    `版式：${meta.layout}。`,
    options.extra ? `补充要求：${options.extra}` : "",
    hasReference
      ? "参考图锁定：严格保持参考图里主体（产品/角色/场景）的外观、配色与关键细节不变，只按上面的版式与风格加艺术字、换背景氛围；参考图上原有的文字不要照抄进画面。"
      : "",
    "文字铁律：画面里只允许出现上面锁定的主标题与副标题文字，逐字准确、无错别字、无多余字母/拼音/英文、无乱码伪字、无水印；装饰元素不进入笔画内部改变字形、不遮挡笔画，字效宁可简单、字形必须正确，层级清楚、远看近看都读得清。生成后会逐字验字，错一个字自动重生成，验不过不交付。",
    options.count > 1
      ? `出 ${options.count} 版小样：同一文案、同一风格锁定，每版换一种构图/配色细节，方便挑一版定稿。`
      : "出一版定稿级成图：构图完整、细节精致，可直接使用。",
  ];
  return lines.filter(Boolean).join("\n");
}

// 锁头图批量： one head image locks the whole design — layout,
// background, lettering style/material, decorations, palette,
// lighting, frame — and every following image only swaps the
// wording. The user types one line per image (max 100); each line
// becomes its own canvas node generated from the head image as
// reference, queued a few at a time with pause/resume, and every
// image still goes through the server's 验字 gate.
export const HEAD_LOCK_MAX = 100;

export type HeadLockOptions = {
  lines: string[];
  subtitle: string;
  aspect: ArtTextAspect;
};

export function buildHeadLockPrompt(
  line: string,
  subtitle: string,
  aspect: ArtTextAspect,
  index: number,
  total: number,
): string {
  return [
    `锁头图批量第 ${index + 1}/${total} 张（画幅 ${aspect}）：严格按照参考的「头图锁定」图片的设计生成这一张。`,
    "头图锁定铁律（最高优先级）：版式构图、背景、字体风格与材质、装饰元素及其位置、配色、光影、边框，全部与头图保持一致——看起来就是同一套设计模板出的图。唯一允许变化的是文字内容本身：把头图上的主标题换成下面锁定的新文字，字的位置、大小层级、字体效果与头图的主标题一致（新文字长短不同时只微调字号适配原位置，不改版式）。除文字外其它一律不变：不换背景、不增删装饰、不改配色、不改构图、不加新元素。",
    `主标题文字（逐字锁定，一个字都不能改、不能多、不能少）：「${line}」，${spellChars(line)}。每个字都必须是真实存在的标准字形，笔画完整结构正确，不许多一笔少一笔、不许自创字/形近伪字。`,
    subtitle
      ? `副标题文字（逐字锁定）：「${subtitle}」，${spellChars(subtitle)}，位置与样式按头图的副标题来。`
      : "没有副标题：头图上的副标题/小字位置不要自己编新小字，其它装饰照旧。",
    "头图上原有的旧文字不要照抄进画面，只保留新锁定的文字；画面里不许出现多余字母/拼音/英文/水印。生成后会逐字验字并核对与头图的设计一致性，错字或版式跑偏自动重生成，验不过不交付。",
  ].join("\n");
}

const ASPECTS: ArtTextAspect[] = ["9:16", "16:9", "1:1", "3:4"];
const COUNTS = [1, 2, 4];

export function ArtTextPanel({
  open,
  onClose,
  onGenerate,
  onGenerateBatch,
}: {
  open: boolean;
  onClose: () => void;
  onGenerate: (file: File | null, options: ArtTextOptions) => Promise<void>;
  onGenerateBatch: (file: File, options: HeadLockOptions) => Promise<void>;
}) {
  const [mode, setMode] = useState<"single" | "batch">("single");
  const [batchText, setBatchText] = useState("");
  const [batchSubtitle, setBatchSubtitle] = useState("");
  const [batchAspect, setBatchAspect] = useState<ArtTextAspect>("1:1");
  const [category, setCategory] = useState<ArtTextCategory>("surname");
  const [mainText, setMainText] = useState("");
  const [subtitle, setSubtitle] = useState("");
  const [style, setStyle] = useState("国潮纹样");
  const [aspect, setAspect] = useState<ArtTextAspect>("1:1");
  const [extra, setExtra] = useState("");
  const [count, setCount] = useState(2);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!file) {
      setPreview("");
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (!open) return null;

  const meta = artTextCategoryMeta(category);

  const pickCategory = (key: ArtTextCategory) => {
    const next = artTextCategoryMeta(key);
    setCategory(key);
    setAspect(next.defaultAspect);
    setStyle(next.defaultStyle);
    setError("");
    setDone("");
  };

  const start = async () => {
    if (!mainText.trim()) {
      setError(`先写${meta.mainLabel}，艺术字的主角就是它。`);
      return;
    }
    setBusy(true);
    setError("");
    setDone("");
    try {
      await onGenerate(file, {
        category,
        mainText: mainText.trim(),
        subtitle: subtitle.trim(),
        style,
        aspect,
        extra: extra.trim(),
        count,
      });
      setDone(
        `已建好节点并开始生成：文案与风格锁定 → ${meta.label}成图（${count} 版小样）。生成后会自动逐字验字，错字自动重生成、验不过不交付；好了会自动填回画布节点，关掉面板就能看。`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "没成功，再试一次");
    } finally {
      setBusy(false);
    }
  };

  const batchLines = batchText
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const startBatch = async () => {
    if (!file) {
      setError("先选一张头图：后面的图全部按它的设计生成，只换文字。");
      return;
    }
    if (!batchLines.length) {
      setError("先写要批量生成的文字，每行一条，一行就是一张图。");
      return;
    }
    if (batchLines.length > HEAD_LOCK_MAX) {
      setError(
        `一次最多批量 ${HEAD_LOCK_MAX} 张，你写了 ${batchLines.length} 行，删掉多出的 ${batchLines.length - HEAD_LOCK_MAX} 行再生成。`,
      );
      return;
    }
    setBusy(true);
    setError("");
    setDone("");
    try {
      await onGenerateBatch(file, {
        lines: batchLines,
        subtitle: batchSubtitle.trim(),
        aspect: batchAspect,
      });
      setDone(
        `已锁定头图并开始批量生成 ${batchLines.length} 张：全部按头图设计、只换文字，逐张回填并验字。关掉面板能在画布上看队列进度，可暂停/继续。`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "没成功，再试一次");
    } finally {
      setBusy(false);
    }
  };

  const inputCls =
    "w-full rounded-2xl border border-white/10 bg-black/40 px-3.5 py-2.5 text-sm leading-relaxed outline-none placeholder:text-[var(--dim)]/80 focus:border-amber-300/40";
  const chipCls = (active: boolean) =>
    `min-h-11 rounded-full px-3.5 py-2 text-sm transition active:scale-[0.98] ${
      active
        ? "bg-amber-300 font-semibold text-[#2b1a04]"
        : "bg-white/6 text-[#c9c9d1] hover:bg-white/10 hover:text-white"
    }`;

  return (
    <div
      className="absolute inset-0 z-40 grid place-items-end bg-black/55 p-0 sm:place-items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="艺术字助手"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="glass-strong sheet-up flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-[28px] sm:rounded-[28px]">
        <header className="flex items-center gap-2.5 px-5 pb-2 pt-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-amber-300/15 text-amber-300">
            <IconText size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold leading-tight">艺术字助手</h2>
            <p className="truncate text-xs text-[var(--dim)]">
              选用途、写文字、定风格，自动验字防乱码
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭艺术字助手"
            onClick={onClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-[var(--text)]"
          >
            <IconX size={18} />
          </button>
        </header>

        <div className="agent-scroll min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          <div className="flex flex-col gap-3.5">
            <div className="grid grid-cols-2 gap-1 rounded-full bg-black/40 p-1" role="group" aria-label="艺术字生成模式">
              <button
                type="button"
                aria-label="模式：单张生成"
                aria-pressed={mode === "single"}
                onClick={() => { setMode("single"); setError(""); setDone(""); }}
                className={`min-h-11 rounded-full px-3 py-2 text-sm transition active:scale-[0.98] ${mode === "single" ? "bg-amber-300 font-semibold text-[#2b1a04]" : "text-[#c9c9d1] hover:text-white"}`}
              >
                单张生成
              </button>
              <button
                type="button"
                aria-label="模式：锁头图批量（头图锁定设计，只换文字，最多100张）"
                aria-pressed={mode === "batch"}
                onClick={() => { setMode("batch"); setError(""); setDone(""); }}
                className={`min-h-11 rounded-full px-3 py-2 text-sm transition active:scale-[0.98] ${mode === "batch" ? "bg-amber-300 font-semibold text-[#2b1a04]" : "text-[#c9c9d1] hover:text-white"}`}
              >
                锁头图批量
              </button>
            </div>
            {mode === "batch" ? (
              <>
                <p className="text-xs leading-relaxed text-[var(--dim)]">
                  选一张头图锁定它的版式、背景、字体风格、装饰和配色，后面每行文字生成一张，只变文字、其它全部不变。一次最多 {HEAD_LOCK_MAX} 张，逐张回填并验字。
                </p>
                <div>
                  <span className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                    头图（锁定设计：版式/背景/字体/装饰/配色全按它）
                  </span>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    aria-label="锁头图批量的头图"
                    className="hidden"
                    onChange={(e) => {
                      setFile(e.target.files?.[0] ?? null);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    aria-label={file ? `头图：已选 ${file.name}，点击更换` : "头图：点击选择一张作为设计模板"}
                    onClick={() => fileRef.current?.click()}
                    className="flex min-h-12 w-full items-center gap-2.5 rounded-2xl border border-dashed border-white/20 bg-black/30 px-3.5 py-2.5 text-left text-sm transition hover:border-amber-300/50 hover:bg-black/40"
                  >
                    <span className="shrink-0 text-amber-300">
                      <IconUpload size={17} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {file ? file.name : "点击选择头图"}
                      </span>
                      <span className="block text-xs text-[var(--dim)]">
                        {file ? "已锁定这张的设计，点这里可以换一张" : "比如已生成好的一张姓氏壁纸/贺卡/海报"}
                      </span>
                    </span>
                    {file && (
                      <span className="shrink-0 text-emerald-300">
                        <IconCheck size={16} />
                      </span>
                    )}
                  </button>
                  {preview && (
                    <img
                      src={preview}
                      alt="已锁定的头图预览"
                      className="mt-2 max-h-44 w-full rounded-2xl bg-black/40 object-contain"
                    />
                  )}
                </div>
                <div>
                  <label htmlFor="art-text-batch-lines" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                    批量文字（每行一条，一行一张图）
                  </label>
                  <textarea
                    id="art-text-batch-lines"
                    aria-label="批量文字，每行一条"
                    value={batchText}
                    onChange={(e) => setBatchText(e.target.value)}
                    placeholder={"例如：\n张氏平安\n李氏喜乐\n王氏顺遂"}
                    rows={6}
                    className={`${inputCls} resize-y`}
                  />
                  <p className={`mt-1 text-xs ${batchLines.length > HEAD_LOCK_MAX ? "text-rose-300" : "text-[var(--dim)]"}`}>
                    已写 {batchLines.length} 行 = {batchLines.length} 张（上限 {HEAD_LOCK_MAX} 张）
                    {batchLines.length > HEAD_LOCK_MAX ? `，超出 ${batchLines.length - HEAD_LOCK_MAX} 张，删掉多出的行` : ""}
                  </p>
                </div>
                <div>
                  <label htmlFor="art-text-batch-subtitle" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                    统一副标题（可不写，写了每张都带）
                  </label>
                  <input
                    id="art-text-batch-subtitle"
                    aria-label="统一副标题"
                    value={batchSubtitle}
                    onChange={(e) => setBatchSubtitle(e.target.value)}
                    placeholder="例如：平安喜乐 · 万事顺遂"
                    className={inputCls}
                  />
                </div>
                <div>
                  <span className="mb-1 block text-xs text-[var(--dim)]">画幅（跟头图一致最好）</span>
                  <div className="flex gap-1" role="group" aria-label="锁头图批量画幅">
                    {ASPECTS.map((item) => (
                      <button
                        key={item}
                        type="button"
                        aria-label={`批量画幅 ${item}`}
                        aria-pressed={batchAspect === item}
                        onClick={() => setBatchAspect(item)}
                        className={chipCls(batchAspect === item)}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
                {error && <p className="text-sm text-rose-300">{error}</p>}
                {done && <p className="text-sm leading-relaxed text-emerald-300">{done}</p>}
                <button
                  type="button"
                  aria-label={`开始锁头图批量生成 ${batchLines.length} 张`}
                  disabled={busy}
                  onClick={() => void startBatch()}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-black shadow-lg transition hover:brightness-90 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
                >
                  <IconSparkles size={17} />
                  {busy ? "正在锁定头图并建批量节点…" : `锁头图批量生成（${batchLines.length} 张）`}
                </button>
                {done && (
                  <button
                    type="button"
                    aria-label="关掉艺术字助手，去画布看批量队列"
                    onClick={onClose}
                    className="min-h-11 w-full rounded-full bg-white/8 px-4 py-2 text-sm font-medium transition hover:bg-white/12"
                  >
                    去画布看批量进度
                  </button>
                )}
              </>
            ) : (
              <>
            <div>
              <span className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                做什么用
              </span>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="group" aria-label="艺术字用途">
                {ART_TEXT_CATEGORIES.map((item) => {
                  const active = category === item.key;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-label={`用途：${item.label}（${item.hint}）`}
                      aria-pressed={active}
                      onClick={() => pickCategory(item.key)}
                      className={`min-h-11 rounded-2xl px-2.5 py-2 text-left transition active:scale-[0.98] ${
                        active
                          ? "bg-amber-300 text-[#2b1a04]"
                          : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                      }`}
                    >
                      <span className="flex items-center gap-1 text-[13px] font-semibold leading-snug">
                        {active && <IconCheck size={13} />}
                        {item.label}
                      </span>
                      <span
                        className={`mt-0.5 block text-[11px] leading-snug ${
                          active ? "text-[#5c3d08]" : "text-[var(--dim)]"
                        }`}
                      >
                        {item.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label htmlFor="art-text-main" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                {meta.mainLabel}
              </label>
              <input
                id="art-text-main"
                aria-label={meta.mainLabel}
                value={mainText}
                onChange={(e) => setMainText(e.target.value)}
                placeholder={meta.mainPlaceholder}
                className={`${inputCls} text-base font-semibold`}
              />
            </div>
            <div>
              <label htmlFor="art-text-subtitle" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                {meta.subtitleLabel}
              </label>
              <input
                id="art-text-subtitle"
                aria-label={meta.subtitleLabel}
                value={subtitle}
                onChange={(e) => setSubtitle(e.target.value)}
                placeholder={meta.subtitlePlaceholder}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="art-text-extra" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                {meta.extraLabel}
              </label>
              <input
                id="art-text-extra"
                aria-label={meta.extraLabel}
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                placeholder={meta.extraPlaceholder}
                className={inputCls}
              />
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                艺术字风格（锁定一种，整图统一）
              </span>
              <div className="flex flex-wrap gap-1" role="group" aria-label="艺术字风格">
                {ART_TEXT_STYLES.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    aria-label={`风格 ${item.label}`}
                    aria-pressed={style === item.label}
                    onClick={() => setStyle(item.label)}
                    className={chipCls(style === item.label)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-x-5 gap-y-3">
              <div>
                <span className="mb-1 block text-xs text-[var(--dim)]">画幅</span>
                <div className="flex gap-1" role="group" aria-label="艺术字画幅">
                  {ASPECTS.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-label={`画幅 ${item}`}
                      aria-pressed={aspect === item}
                      onClick={() => setAspect(item)}
                      className={chipCls(aspect === item)}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <span className="mb-1 block text-xs text-[var(--dim)]">小样版数（挑一版定稿）</span>
                <div className="flex gap-1" role="group" aria-label="小样版数">
                  {COUNTS.map((item) => (
                    <button
                      key={item}
                      type="button"
                      aria-label={`出 ${item} 版小样`}
                      aria-pressed={count === item}
                      onClick={() => setCount(item)}
                      className={chipCls(count === item)}
                    >
                      {item} 版
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                参考图（可不传：产品图/角色图/喜欢的样式图，传了就锁定主体）
              </span>
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                aria-label="艺术字参考图"
                className="hidden"
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                aria-label={file ? `参考图：已选 ${file.name}，点击更换` : "参考图：点击选择图片"}
                onClick={() => fileRef.current?.click()}
                className="flex min-h-12 w-full items-center gap-2.5 rounded-2xl border border-dashed border-white/20 bg-black/30 px-3.5 py-2.5 text-left text-sm transition hover:border-amber-300/50 hover:bg-black/40"
              >
                <span className="shrink-0 text-amber-300">
                  <IconUpload size={17} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {file ? file.name : "点击选择参考图（可不传）"}
                  </span>
                  <span className="block text-xs text-[var(--dim)]">
                    {file
                      ? `${(file.size / 1024 / 1024).toFixed(2)} MB · 点这里可以换一张`
                      : "产品详情建议传产品图，表情包可传角色图"}
                  </span>
                </span>
                {file && (
                  <span className="shrink-0 text-emerald-300">
                    <IconCheck size={16} />
                  </span>
                )}
              </button>
              {preview && (
                <img
                  src={preview}
                  alt="已选的艺术字参考图预览"
                  className="mt-2 max-h-40 w-full rounded-2xl bg-black/40 object-contain"
                />
              )}
            </div>

            {/* 文案确认: exact wording previewed before generating,
                like the 电商详情 skill's copy-confirm step. */}
            <div className="rounded-2xl bg-black/30 px-4 py-3.5" aria-label="文案确认预览">
              <p className="text-xs font-medium text-[var(--dim)]">
                文案确认（生成时逐字锁定；生成后自动验字，错字重生成、验不过不交付）
              </p>
              <p className="mt-1.5 break-words text-xl font-bold leading-snug text-amber-100">
                {mainText.trim() || "（先写主标题）"}
              </p>
              {subtitle.trim() && (
                <p className="mt-0.5 break-words text-sm text-[#d8d8de]">{subtitle.trim()}</p>
              )}
              <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
                {meta.label} · 风格锁定「{style}」· {aspect} · {count} 版小样
                {file ? " · 参考图锁定主体" : ""}
              </p>
            </div>

            {error && <p className="text-sm text-rose-300">{error}</p>}
            {done && <p className="text-sm leading-relaxed text-emerald-300">{done}</p>}

            <button
              type="button"
              aria-label={`开始生成${meta.label}艺术字（${count} 版小样）`}
              disabled={busy}
              onClick={() => void start()}
              className="flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-black shadow-lg transition hover:brightness-90 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60"
            >
              <IconSparkles size={17} />
              {busy ? "正在建节点并开始生成…" : `生成${meta.label}（${count} 版小样）`}
            </button>
            {done && (
              <button
                type="button"
                aria-label="关掉艺术字助手，去画布看新节点"
                onClick={onClose}
                className="min-h-11 w-full rounded-full bg-white/8 px-4 py-2 text-sm font-medium transition hover:bg-white/12"
              >
                去画布看节点
              </button>
            )}
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
