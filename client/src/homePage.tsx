// Home page = 作品广场 (2026-12-19, user asked for the works-plaza
// effect from his reference screenshot): title + search, category
// tabs （精选画布 / 我的 / 商业广告 / 专业影视 / 短剧漫剧 / 动漫游戏 /
// 教育生活 / 工具箱 / 全部）, and a waterfall of work cards — cover,
// title, local browse count, 查看制作. Only cards with a real cover
// or a real canvas behind them stay (2026-12-19, user: coverless
// text cards have no practical use — the toolbox/web-reference text
// cards and their horizontal strip were removed). His real canvases
// are the 我的/精选 works (cover = the canvas's own thumbnail,
// clicking enters the canvas, 查看制作 shows its production summary
// and enters it); 精选示例 cards are labelled as examples, carry a
// real cover photo + step-by-step production process + node plan
// (reused from the 灵感库 INSPIRATIONS where one exists), and
// 用同款流程新建画布 creates a new canvas with that node chain
// already built. No fake authors or view counts: browse counts are
// this device's own opens, stored locally, starting at 0. 新建画布
// still creates a truly blank canvas; rename/delete live on 我的
// cards and in the detail sheet.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { useDeviceTier } from "./adaptive";
import {
INSPIRATIONS,
type Inspiration,
type InspirationPlanNode,
} from "./creationFlow";
import {
IconCanvasTab,
IconCheck,
IconEye,
IconFilm,
IconLayers,
IconPencil,
IconPlus,
IconSearch,
IconTrash,
IconX,
} from "./icons";
import coverAncientGarden from "./assets/plaza/ancient-garden.jpg";
import coverAnimeCity from "./assets/plaza/anime-city.jpg";
import coverBrandPerfume from "./assets/plaza/brand-perfume.jpg";
import coverCafeVlog from "./assets/plaza/cafe-vlog.jpg";
import coverCatKitchen from "./assets/plaza/cat-kitchen.jpg";
import coverDanceStage from "./assets/plaza/dance-stage.jpg";
import coverFactory1980 from "./assets/plaza/factory-1980.jpg";
import coverHeadphones from "./assets/plaza/headphones.jpg";
import coverHistoryScholar from "./assets/plaza/history-scholar.jpg";
import coverMechaMonster from "./assets/plaza/mecha-monster.jpg";
import coverOnetakeAlley from "./assets/plaza/onetake-alley.jpg";
import coverPosterStage from "./assets/plaza/poster-stage.jpg";
import coverSciencePlanets from "./assets/plaza/science-planets.jpg";
import coverSuspenseDoor from "./assets/plaza/suspense-door.jpg";
import coverTrailerDesert from "./assets/plaza/trailer-desert.jpg";
import coverUgcSkincare from "./assets/plaza/ugc-skincare.jpg";

const FIELDS = actionFields<typeof Actions>();

export type CanvasSummary = ApiResponse<typeof api, "listCanvases">["canvases"][number];
type CanvasNodeDoc = ApiResponse<typeof api, "getCanvas">["nodes"][number];

// Last known canvas list, kept on-device so the home page paints
// real cards instantly on reopen instead of skeleton cards while
// listCanvases is in flight (stale-while-revalidate: the fresh
// list replaces it moments later, and a failed refresh keeps the
// cached cards usable rather than blanking the page).
const HOME_CACHE_KEY = "muse-canvas-home-cache-v1";
// This device's own browse counts per work card （打开/查看制作 +1).
const VIEWS_KEY = "muse-canvas-plaza-views-v1";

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

function readViews(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(VIEWS_KEY) ?? "{}") as unknown;
    if (typeof parsed !== "object" || parsed === null) return {};
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && value > 0) out[key] = Math.floor(value);
    }
    return out;
  } catch {
    return {};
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

/* ---------------- 精选示例 ---------------- */

const PLAZA_TABS = [
  "精选画布",
  "我的",
  "商业广告",
  "专业影视",
  "短剧漫剧",
  "动漫游戏",
  "教育生活",
  "工具箱",
  "全部",
] as const;
type PlazaTab = (typeof PLAZA_TABS)[number];
type PlazaCategory = Exclude<PlazaTab, "精选画布" | "我的" | "全部">;

type PlazaExample = {
  id: string;
  category: PlazaCategory;
  title: string;
  desc: string;
  steps: string[];
  brief: string;
  plan: InspirationPlanNode[];
  // Real cover photo, required: coverless text cards were removed
  // at the user's request, so every example ships a cover.
  cover: string;
  coverAlt: string;
};

// 输入素材约束 (京东灵境式模板卡): what the user must bring.
function inputConstraint(example: PlazaExample): string {
  const needsRef = example.plan.some(
    (n) => n.type === "image" && /定版|角色卡|设定/.test(n.title),
  );
  return needsRef
    ? "输入：先备角色/产品参考图定版，后续镜头引用锁定"
    : "输入：一句话 brief 即可，素材在节点里生成";
}

function fromInspiration(
  inspirationId: string,
  category: PlazaCategory,
  cover: string,
  coverAlt: string,
): PlazaExample {
  const item: Inspiration | undefined = INSPIRATIONS.find(
    (i) => i.id === inspirationId,
  );
  if (!item) throw new Error(`unknown inspiration ${inspirationId}`);
  return {
    id: `example-${item.id}`,
    category,
    title: item.title,
    desc: item.desc,
    steps: item.steps,
    brief: item.brief,
    plan: item.plan,
    cover,
    coverAlt,
  };
}

const PLAZA_EXAMPLES: PlazaExample[] = [
  fromInspiration("ad-brand", "商业广告", coverBrandPerfume, "电影感品牌广告示例封面：金色香水瓶产品大片"),
  fromInspiration("drama-rebirth", "短剧漫剧", coverFactory1980, "重生逆袭短剧示例封面：八十年代工厂里的女主角"),
  fromInspiration("commerce-ugc", "商业广告", coverUgcSkincare, "UGC 口播带货示例封面：主播手持护肤品口播"),
  {
    id: "example-mecha",
    category: "动漫游戏",
    title: "机甲大战怪兽",
    desc: "机甲与怪兽双定版 → 对峙分镜 → 样片验打击感 → 游戏 CG 正片",
    steps: ["定机甲与怪兽造型", "城市夜景场景定版", "对峙/交锋/终结三段分镜", "样片验动作与光影", "正片入序列合成"],
    brief: "游戏 CG 短片：机甲与怪兽在雨夜城市对峙交锋，探照灯与火光拉满打击感。",
    plan: [
      { type: "image", title: "机甲定版", content: "机甲设定图：装甲配色、武器、发光核心写清，正面全身纯色背景，后续每镜引用保一致" },
      { type: "image", title: "怪兽定版", content: "怪兽设定图：体型、鳞甲、发光部位写清，与机甲同框比例标注" },
      { type: "script", title: "交锋分镜表", content: "对峙/冲锋/交锋/终结四段，每段镜号时长景别画面音效" },
      { type: "video", title: "对峙镜·样片", content: "引用 @机甲定版 与 @怪兽定版，先样片验证比例、光影和压迫感", genStage: "sample" },
      { type: "sequence", title: "CG序列", content: "镜头按顺序排，入时间线" },
      { type: "compose", title: "CG成片", content: "拼接镜头，混入环境音与打击音效" },
    ],
    cover: coverMechaMonster,
    coverAlt: "机甲大战怪兽示例封面：雨夜城市里机甲与怪兽对峙",
  },
  fromInspiration("dance-ref", "专业影视", coverDanceStage, "参考舞蹈复刻示例封面：霓虹舞台上的舞者"),
  {
    id: "example-ancient",
    category: "短剧漫剧",
    title: "古风短剧 · 相思引",
    desc: "女主三视图锁脸 → 园林场景定版 → 秒级分镜 → 配音成片",
    steps: ["写一句话梗概与集尾钩子", "女主三视图+服饰定版", "园林场景图定版", "分镜表拆到秒", "逐镜分镜图引用定版生成", "镜头视频+配音入时间线"],
    brief: "古风短剧一集：女主在园林水榭边等一个不会来的人，集尾反转留钩子。",
    plan: [
      { type: "text", title: "一句话梗概", content: "女主：____；等待的人：____；集尾反转：____" },
      { type: "image", title: "角色卡-女主", content: "角色三视图：同一女主正面/侧面/背面全身，古风服饰发型发饰三面一致，纯色背景" },
      { type: "image", title: "场景-园林水榭", content: "江南园林空镜：亭台、荷塘、垂柳、石桥，柔光无人物" },
      { type: "script", title: "第1集·分镜表", content: "镜号/时长/景别/画面提示词/台词，台词标声线" },
      { type: "image", title: "镜01分镜图·样片", content: "引用 @角色卡-女主 与 @场景-园林水榭 生成分镜图，先样片验脸与构图", genStage: "sample" },
      { type: "video", title: "镜01", content: "以分镜图为首帧，慢推镜，衣袂与荷叶微动，台词口型" },
      { type: "audio", title: "第1集·配音", content: "按台词生成配音，标角色音色与情绪" },
      { type: "compose", title: "第1集·成片", content: "按序拼接镜头并混入配音" },
    ],
    cover: coverAncientGarden,
    coverAlt: "古风短剧示例封面：园林水榭边的古装女主",
  },
  fromInspiration("commerce-kit", "工具箱", coverHeadphones, "电商套图示例封面：橙色背景上的耳机商品图"),
  {
    id: "example-anime-city",
    category: "动漫游戏",
    title: "动漫城市黄昏",
    desc: "角色设定集锁长相 → 城市黄昏场景 → 动漫短片样片 → 正片",
    steps: ["角色设定集定版", "城市黄昏场景图", "三镜分镜", "样片验画风一致性", "正片+封面"],
    brief: "动漫短片：少女站在天台看城市黄昏，风吹长发，治愈收尾。",
    plan: [
      { type: "image", title: "角色设定集", content: "动漫角色设定：发型发色、校服、表情三视图，画风关键词写清" },
      { type: "image", title: "场景-城市黄昏", content: "动漫风城市全景：晚霞、轨道、河面反光，无人物" },
      { type: "script", title: "三镜分镜表", content: "远景城市/中景背影/特写侧脸，每镜时长与画面" },
      { type: "video", title: "背影镜·样片", content: "引用 @角色设定集 与 @场景-城市黄昏，样片验画风与长相一致", genStage: "sample" },
      { type: "image", title: "封面", content: "动漫封面：少女侧脸+城市黄昏，标题大字位置留白" },
    ],
    cover: coverAnimeCity,
    coverAlt: "动漫城市黄昏示例封面：少女望着晚霞下的城市",
  },
  fromInspiration("science-explain", "教育生活", coverSciencePlanets, "一分钟科普示例封面：实验室上空的行星轨道"),
  {
    id: "example-trailer",
    category: "专业影视",
    title: "电影预告片",
    desc: "钩子画面定版 → 高潮蒙太奇分镜 → 样片验节奏 → 预告成片",
    steps: ["定一句卖点和钩子画面", "主角与世界观定版", "钩子/铺垫/高潮/定格分镜", "样片验剪辑节奏", "正片+标题定格"],
    brief: "60 秒电影预告片：荒漠峡谷的孤独英雄，钩子开场、高潮蒙太奇、标题定格收尾。",
    plan: [
      { type: "text", title: "卖点与钩子", content: "一句话卖点：____；开场钩子画面：____；结尾定格文案：____" },
      { type: "image", title: "主角定版", content: "主角全身设定图：服装武器体型锁定，纯色背景" },
      { type: "image", title: "世界观场景定版", content: "荒漠峡谷日落全景，色调与光线定版" },
      { type: "script", title: "预告分镜表", content: "钩子/铺垫/高潮蒙太奇/定格四段，标每镜时长与音效点" },
      { type: "video", title: "钩子镜·样片", content: "引用 @主角定版 与 @世界观场景定版，样片验压迫感与节奏", genStage: "sample" },
      { type: "sequence", title: "预告序列", content: "镜头按预告节奏排序，入时间线" },
      { type: "compose", title: "预告成片", content: "拼接+混音效，尾帧标题定格" },
    ],
    cover: coverTrailerDesert,
    coverAlt: "电影预告片示例封面：峡谷日落前的孤独英雄",
  },
  fromInspiration("ad-poster", "商业广告", coverPosterStage, "活动海报示例封面：彩色舞台主视觉"),
  fromInspiration("drama-suspense", "短剧漫剧", coverSuspenseDoor, "悬疑反转示例封面：暗房门缝透出的光"),
  fromInspiration("daily-pet", "教育生活", coverCatKitchen, "萌宠拟人示例封面：系围裙的橘猫在厨房"),
  {
    id: "example-onetake",
    category: "专业影视",
    title: "一镜到底 · 雨夜长街",
    desc: "路线与机位先规划 → 场景定版 → 样片验走位 → 一镜正片",
    steps: ["画路线：起点/转折/终点", "长街场景与主角定版", "分段走位表", "样片验运镜衔接", "一镜正片出片"],
    brief: "一镜到底短片：主角雨夜走过长街，镜头跟随不切，街灯与霓虹一路变化。",
    plan: [
      { type: "text", title: "路线与机位", content: "起点：____；中段转折：____；终点定格：____；运镜方式：跟随/环绕/升降" },
      { type: "image", title: "角色卡-主角", content: "主角三视图定版：脸型发型服装体型三面一致" },
      { type: "image", title: "场景-雨夜长街", content: "雨夜老街空镜：湿地面反光、街灯、霓虹招牌氛围，无人物" },
      { type: "video", title: "一镜·样片", content: "引用 @角色卡-主角 与 @场景-雨夜长街，先样片验证走位与运镜衔接", genStage: "sample" },
      { type: "compose", title: "一镜成片", content: "样片确认后出正片，混入雨声环境音" },
    ],
    cover: coverOnetakeAlley,
    coverAlt: "一镜到底示例封面：雨夜长街上走来的主角",
  },
  fromInspiration("science-history", "教育生活", coverHistoryScholar, "历史人物小传示例封面：烛光下读卷的古人"),
  fromInspiration("daily-vlog", "教育生活", coverCafeVlog, "治愈日常示例封面：窗边咖啡与绿植"),
];

// Waterfall rhythm: cover heights vary deterministically per card.
const ASPECTS = [
  "aspect-[16/10]",
  "aspect-[4/5]",
  "aspect-[16/11]",
  "aspect-square",
  "aspect-[3/4]",
  "aspect-[16/9]",
  "aspect-[5/4]",
] as const;

function aspectFor(seed: string, index: number): string {
  let hash = index * 7;
  for (let i = 0; i < seed.length; i++) hash += seed.charCodeAt(i);
  return ASPECTS[hash % ASPECTS.length] ?? ASPECTS[0];
}

type PlazaCard =
  | { kind: "mine"; canvas: CanvasSummary }
  | { kind: "example"; example: PlazaExample };

function cardKey(card: PlazaCard): string {
  return card.kind === "mine" ? `mine-${card.canvas.id}` : card.example.id;
}

export function HomePage({
  onOpenCanvas,
}: {
  onOpenCanvas: (
    canvas: CanvasSummary,
    opts?: { openPublish?: boolean },
  ) => void;
}) {
  // 自动适配： same phone/tablet/desktop tiers as the canvas.
  const { tier } = useDeviceTier();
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
  const [tab, setTab] = useState<PlazaTab>("精选画布");
  // 京东灵境式双页签：短片（成片向）/ 画布模板（流程向）
  const [mode, setMode] = useState<"short" | "template">("short");
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [locatedKey, setLocatedKey] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [views, setViews] = useState<Record<string, number>>(readViews);
  const [detail, setDetail] = useState<PlazaCard | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [applyError, setApplyError] = useState("");

  const bumpView = useCallback((key: string) => {
    setViews((current) => {
      const next = { ...current, [key]: (current[key] ?? 0) + 1 };
      try {
        localStorage.setItem(VIEWS_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  // The list request gets a per-attempt timeout and automatic
  // retries: one hung request on a flaky phone connection must not
  // leave the home page on skeleton cards forever （点不开）.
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

  useEffect(() => {
    if (canvases) writeHomeCache(canvases);
  }, [canvases]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const editing = Boolean(
        target?.closest("input, textarea, select, [contenteditable]"),
      );
      if (e.key === "Escape") {
        setShortcutsOpen(false);
        setDirectoryOpen(false);
        return;
      }
      if (editing) return;
      if (e.key === "/") {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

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
      setDetail(null);
    } catch (e) {
      setDeleteError(
        e instanceof Error ? `删除失败：${e.message}` : "删除失败，再试一次。",
      );
    } finally {
      setDeleteBusy(false);
    }
  }, [deleteBusy, deleting]);

  const openMine = useCallback(
    (canvas: CanvasSummary, opts?: { openPublish?: boolean }) => {
      bumpView(`mine-${canvas.id}`);
      setOpeningId(canvas.id);
      onOpenCanvas(canvas, opts);
    },
    [bumpView, onOpenCanvas],
  );

  // 用同款流程新建画布： create the canvas, save the example's node
  // chain into it (same shape 灵感库一键套用 builds in-canvas), then
  // enter it. No generation is enqueued — the user edits prompts and
  // generates sample-first, exactly like the in-canvas apply.
  const applyExample = useCallback(
    async (example: PlazaExample) => {
      if (applyingId) return;
      setApplyingId(example.id);
      setApplyError("");
      try {
        const created = await api.createCanvas({ title: example.title });
        const uid = () =>
          `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
        const nodes: CanvasNodeDoc[] = example.plan.map((planNode, i) => ({
          id: uid(),
          type: planNode.type,
          title: planNode.title,
          content: planNode.content,
          mediaUrl: "",
          posterUrl: "",
          thumbUrl: "",
          status: "draft",
          x: i * 450,
          y: 0,
          aspect: "9:16",
          duration: planNode.genStage === "sample" ? 5 : 10,
          count: 1,
          resolution:
            planNode.type === "image"
              ? planNode.genStage === "sample"
                ? "1K"
                : "2K"
              : planNode.type === "video"
                ? planNode.genStage === "sample"
                  ? "720p"
                  : "1080p"
                : "2K",
          groupId: null,
          shots: [],
          localOnly: false,
          asset: /定版|角色卡/.test(planNode.title),
          referenceVideo: false,
          generationError: "",
          generationJobId: null,
          generationStartedAt: null,
          review: planNode.genStage === "sample" ? "pending" : "none",
          version: planNode.genStage ? "R01" : "",
          studioRole: "",
          episode: 0,
          genKind: "image",
          genModel: "",
          sequenceIds: [],
          genStage: planNode.genStage ?? "none",
          sampleNodeId: "",
          locked: false,
        }));
        const clipIds = nodes
          .filter((n) => n.type === "video" || n.type === "audio")
          .map((n) => n.id);
        for (const node of nodes) {
          if (node.type === "sequence") node.sequenceIds = clipIds;
        }
        const edges: { id: string; from: string; to: string }[] = [];
        for (let i = 0; i + 1 < nodes.length; i++) {
          const from = nodes[i];
          const to = nodes[i + 1];
          if (from && to) edges.push({ id: uid(), from: from.id, to: to.id });
        }
        for (const target of nodes.filter(
          (n) => n.type === "sequence" || n.type === "compose",
        )) {
          for (const clipId of clipIds) {
            if (
              clipId !== target.id &&
              !edges.some((e) => e.from === clipId && e.to === target.id)
            ) {
              edges.push({ id: uid(), from: clipId, to: target.id });
            }
          }
        }
        await api.saveCanvas({
          canvasId: created.canvas.id,
          version: 2,
          title: example.title,
          nodes,
          edges,
          groups: [],
          templates: [],
          history: [],
          viewport: { x: 0, y: 0, k: 0 },
          baseNodeIds: [],
          baseEdgeIds: [],
          publishQueue: [],
          basePublishIds: [],
        });
        bumpView(example.id);
        onOpenCanvas({ ...created.canvas, nodeCount: nodes.length });
      } catch (e) {
        setApplyError(
          e instanceof Error
            ? `同款新建失败：${e.message}`
            : "同款新建失败，再试一次。",
        );
        setApplyingId(null);
      }
    },
    [applyingId, bumpView, onOpenCanvas],
  );

  const publishPendingTotal =
    canvases?.reduce((sum, c) => sum + c.publishPendingCount, 0) ?? 0;

  const allCards = useMemo<PlazaCard[]>(() => {
    const mine = canvases ?? [];
    const q = query.trim().toLowerCase();
    const mineCards: PlazaCard[] = mine
      .filter((c) => !q || c.title.toLowerCase().includes(q))
      .map((canvas) => ({ kind: "mine", canvas }));
    const exampleCards: PlazaCard[] = PLAZA_EXAMPLES.filter(
      (e) =>
        !q ||
        e.title.toLowerCase().includes(q) ||
        e.desc.toLowerCase().includes(q) ||
        e.category.includes(q) ||
        "精选示例".includes(q),
    ).map((example) => ({ kind: "example", example }));

    if (tab === "我的") return mineCards;
    if (tab === "全部") return [...mineCards, ...exampleCards];
    if (tab !== "精选画布") {
      const inCategory = exampleCards.filter(
        (c) => c.kind === "example" && c.example.category === tab,
      );
      // Searching inside a category also surfaces matching own works.
      return q ? [...mineCards, ...inCategory] : inCategory;
    }
    // 精选画布： his works with real content first, interleaved with
    // examples so the waterfall reads like a plaza, not a file list.
    const featuredMine = mineCards.filter(
      (c) => c.kind === "mine" && c.canvas.nodeCount > 0,
    );
    const out: PlazaCard[] = [];
    let mi = 0;
    let ei = 0;
    while (mi < featuredMine.length || ei < exampleCards.length) {
      const mineCard = featuredMine[mi];
      if (mineCard) {
        out.push(mineCard);
        mi++;
      }
      for (let k = 0; k < 2 && ei < exampleCards.length; k++) {
        const ex = exampleCards[ei];
        if (ex) out.push(ex);
        ei++;
      }
    }
    return out;
  }, [canvases, query, tab]);

  const cards = useMemo<PlazaCard[]>(() => {
    if (mode === "template")
      return allCards.filter((c) => c.kind === "example");
    return allCards.filter(
      (c) =>
        c.kind === "mine" ||
        c.example.plan.some((n) => n.type === "video" || n.type === "compose"),
    );
  }, [allCards, mode]);

  const locateCard = useCallback((card: PlazaCard) => {
    const key = cardKey(card);
    setLocatedKey(key);
    setDirectoryOpen(false);
    document
      .getElementById(`plaza-card-${key}`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => setLocatedKey(""), 2400);
  }, []);

  const detailCanvas =
    detail?.kind === "mine"
      ? (canvases?.find((c) => c.id === detail.canvas.id) ?? detail.canvas)
      : null;

  const renderMineCard = (canvas: CanvasSummary, index: number) => (
    <article
      key={canvas.id}
      id={`plaza-card-mine-${canvas.id}`}
      className={`mb-5 scroll-mt-24 break-inside-avoid rounded-2xl ${locatedKey === `mine-${canvas.id}` ? "ring-2 ring-cyan-300" : ""}`}
      aria-label={`我的作品：${canvas.title}`}
    >
      <button
        type="button"
        aria-label={`打开画布：${canvas.title}，${canvas.nodeCount} 个节点`}
        onClick={() => openMine(canvas)}
        className="group relative block w-full overflow-hidden rounded-2xl bg-[#14161c] text-left ring-1 ring-white/5 transition hover:ring-white/20"
      >
        <span className={`relative block w-full ${aspectFor(canvas.id, index)}`}>
          {canvas.thumbnailUrl ? (
            <img
              src={canvas.thumbnailUrl}
              alt={`${canvas.title} 封面`}
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <span
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-cyan-300/80"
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
          <span className="absolute left-2.5 top-2.5 rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
            我的作品
          </span>
          <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
            {canvas.nodeCount} 个节点
          </span>
          {openingId === canvas.id && (
            <span className="absolute inset-0 grid place-items-center bg-black/55 text-sm font-semibold text-white">
              正在打开…
            </span>
          )}
        </span>
      </button>
      <h3 className="mt-2.5 truncate text-[15px] font-medium leading-snug">
        {canvas.title}
      </h3>
      <div className="mt-1 flex items-center gap-2 text-[13px] text-[#8b8f9a]">
        <span className="shrink-0">我的画布</span>
        <span
          className="flex shrink-0 items-center gap-1"
          title="本机浏览次数"
        >
          <IconEye size={14} />
          {views[`mine-${canvas.id}`] ?? 0}
        </span>
        <span className="min-w-0 flex-1 truncate">
          更新于 {formatUpdated(canvas.updatedAt)}
        </span>
        <button
          type="button"
          aria-label={`查看制作过程：${canvas.title}`}
          onClick={() => {
            bumpView(`mine-${canvas.id}`);
            setDetail({ kind: "mine", canvas });
          }}
          className="flex min-h-8 shrink-0 items-center gap-1 rounded-full px-1.5 text-[13px] text-[#c9cdd6] transition hover:text-white"
        >
          <IconLayers size={14} />
          查看制作
        </button>
      </div>
      {tab === "我的" &&
        (renamingId === canvas.id ? (
          <div className="mt-2">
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
                className="min-h-10 min-w-0 flex-1 rounded-full border border-cyan-300/35 bg-black/40 px-3.5 text-sm outline-none focus:border-cyan-300/60"
              />
              <button
                type="button"
                aria-label={`保存画布名称：${canvas.title}`}
                disabled={renameBusy}
                onClick={() => void saveRename(canvas)}
                className="flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-white px-3.5 text-sm font-semibold text-black transition hover:brightness-90 disabled:opacity-60"
              >
                <IconCheck size={15} />
                保存
              </button>
              <button
                type="button"
                aria-label="取消改名"
                disabled={renameBusy}
                onClick={() => setRenamingId(null)}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/10 text-[var(--dim)] transition hover:bg-white/5 hover:text-white disabled:opacity-60"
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
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              aria-label={`重命名画布：${canvas.title}`}
              onClick={() => startRename(canvas)}
              className="flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-full border border-white/10 px-3 text-[13px] text-[#d8d8de] transition hover:bg-white/5 hover:text-white"
            >
              <IconPencil size={14} />
              重命名
            </button>
            <button
              type="button"
              aria-label={`删除画布：${canvas.title}`}
              onClick={() => {
                setDeleting(canvas);
                setDeleteError("");
              }}
              className="flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-full border border-white/10 px-3 text-[13px] text-[#d8d8de] transition hover:bg-rose-500/15 hover:text-rose-200"
            >
              <IconTrash size={14} />
              删除
            </button>
          </div>
        ))}
    </article>
  );

  const renderExampleCard = (example: PlazaExample, index: number) => (
    <article
      key={example.id}
      id={`plaza-card-${example.id}`}
      className={`mb-5 scroll-mt-24 break-inside-avoid rounded-2xl ${locatedKey === example.id ? "ring-2 ring-cyan-300" : ""}`}
      aria-label={`精选示例：${example.title}`}
    >
      <button
        type="button"
        aria-label={`查看制作过程：${example.title}（精选示例）`}
        onClick={() => {
          bumpView(example.id);
          setApplyError("");
          setDetail({ kind: "example", example });
        }}
        className="group relative block w-full overflow-hidden rounded-2xl bg-[#14161c] text-left ring-1 ring-white/5 transition hover:ring-white/20"
      >
        <span className={`relative block w-full ${aspectFor(example.id, index)}`}>
          <img
            src={example.cover}
            alt={example.coverAlt}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
          <span className="absolute left-2.5 top-2.5 rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-medium text-amber-200 backdrop-blur-sm">
            精选示例
          </span>
          <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
            {example.category}
          </span>
          <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-gradient-to-t from-black/80 to-transparent px-3 pb-9 pt-8 text-[13px] font-semibold text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
            查看创作画布
          </span>
        </span>
      </button>
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          aria-label={`一键同款新建：${example.title}`}
          disabled={applyingId !== null}
          onClick={() => void applyExample(example)}
          className="min-h-9 shrink-0 rounded-full bg-white px-3.5 text-[13px] font-semibold text-black transition hover:brightness-90 disabled:opacity-60"
        >
          {applyingId === example.id ? "正在建…" : "一键同款"}
        </button>
        <p className="min-w-0 flex-1 truncate text-xs text-[#8b8f9a]" title={inputConstraint(example)}>
          {inputConstraint(example)}
        </p>
      </div>
      <h3 className="mt-2.5 truncate text-[15px] font-medium leading-snug">
        {example.title}
      </h3>
      <div className="mt-1 flex items-center gap-2 text-[13px] text-[#8b8f9a]">
        <span className="min-w-0 flex-1 truncate">精选示例</span>
        <span className="flex shrink-0 items-center gap-1" title="本机浏览次数">
          <IconEye size={14} />
          {views[example.id] ?? 0}
        </span>
        <span className="hidden shrink-0 sm:block">{example.plan.length} 个节点流程</span>
        <button
          type="button"
          aria-label={`查看制作：${example.title}`}
          onClick={() => {
            bumpView(example.id);
            setApplyError("");
            setDetail({ kind: "example", example });
          }}
          className="flex min-h-8 shrink-0 items-center gap-1 rounded-full px-1.5 text-[13px] text-[#c9cdd6] transition hover:text-white"
        >
          <IconLayers size={14} />
          查看制作
        </button>
      </div>
    </article>
  );

  return (
    <div className="h-dvh overflow-y-auto overflow-x-hidden bg-[#09090c] text-[var(--text)]" data-device-tier={tier}>
      <div className="mx-auto w-full max-w-[1520px] px-4 pb-16 pt-safe-offset-5 sm:px-6">
        <header className="flex flex-wrap items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px]">
              作品广场
            </h1>
            <p className="mt-1 text-sm text-[#8b8f9a]">
              你的作品 + 精选示例，点开看制作过程可一键同款
              {canvases ? ` · 我的画布 ${canvases.length} 个` : ""}
              {refreshing && canvases
                ? loadAttempt > 1
                  ? ` · 正在重新连接（第 ${loadAttempt} 次）…`
                  : " · 正在刷新…"
                : ""}
            </p>
          </div>
          <label className="relative block w-full shrink-0 sm:w-[340px]">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#8b8f9a]">
              <IconSearch size={17} />
            </span>
            <input
              ref={searchRef}
              aria-label="搜索作品"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索作品"
              className="min-h-11 w-full rounded-xl border border-white/10 bg-white/[0.04] pl-10 pr-9 text-sm text-white outline-none transition placeholder:text-[#6d7180] focus:border-white/30 focus:bg-white/[0.06]"
            />
            {query && (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => setQuery("")}
                className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-[#8b8f9a] transition hover:bg-white/10 hover:text-white"
              >
                <IconX size={15} />
              </button>
            )}
          </label>
        </header>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <div className="flex rounded-full border border-white/10 bg-white/[0.04] p-1" role="tablist" aria-label="广场双页签">
            {(
              [
                ["short", "短片"],
                ["template", "画布模板"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={mode === value}
                aria-label={`广场页签：${label}`}
                onClick={() => setMode(value)}
                className={`min-h-9 rounded-full px-5 text-sm transition ${mode === value ? "bg-white font-semibold text-black" : "text-[#a7abb8] hover:text-white"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label="打开画布目录搜索定位"
            aria-expanded={directoryOpen}
            onClick={() => setDirectoryOpen((v) => !v)}
            className="min-h-10 rounded-full border border-white/10 px-4 text-sm text-[#d8d8de] transition hover:bg-white/5"
          >
            目录定位
          </button>
          <button
            type="button"
            aria-label="打开快捷键面板"
            onClick={() => setShortcutsOpen(true)}
            className="min-h-10 rounded-full border border-white/10 px-4 text-sm text-[#d8d8de] transition hover:bg-white/5"
          >
            快捷键 ?
          </button>
          <span className="text-xs text-[#6d7180]">
            {mode === "short" ? "成片与可成片的流程" : "模板卡：看输入约束，一键复制同款"}
          </span>
        </div>

        {directoryOpen && (
          <nav aria-label="画布目录" className="mt-3 max-h-64 overflow-y-auto rounded-2xl border border-white/10 bg-white/[0.03] p-2">
            {cards.length === 0 ? (
              <p className="px-3 py-2 text-sm text-[#8b8f9a]">当前列表没有可定位的卡片，换分类或清空搜索。</p>
            ) : (
              cards.map((card) => (
                <button
                  key={cardKey(card)}
                  type="button"
                  aria-label={`定位到：${card.kind === "mine" ? card.canvas.title : card.example.title}`}
                  onClick={() => locateCard(card)}
                  className="flex min-h-10 w-full items-center gap-2 rounded-xl px-3 text-left text-sm text-[#d8dbe3] transition hover:bg-white/[0.06]"
                >
                  <span className="shrink-0 rounded-md bg-white/10 px-1.5 py-0.5 text-[11px]">
                    {card.kind === "mine" ? "我的" : "精选示例"}
                  </span>
                  <span className="min-w-0 flex-1 truncate">
                    {card.kind === "mine" ? card.canvas.title : card.example.title}
                  </span>
                  <span className="shrink-0 text-xs text-[#6d7180]">定位</span>
                </button>
              ))
            )}
          </nav>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-2 border-b border-white/[0.07] pb-4">
          <nav
            className="flex min-w-0 flex-1 flex-wrap items-center gap-1"
            aria-label="作品分类"
          >
            {PLAZA_TABS.map((item) => (
              <button
                key={item}
                type="button"
                aria-label={`作品分类：${item}`}
                aria-pressed={tab === item}
                onClick={() => {
                  setTab(item);
                  if (item === "工具箱") setMode("template");
                  if (item === "我的") setMode("short");
                }}
                className={`min-h-9 shrink-0 rounded-lg px-3.5 py-1.5 text-sm transition ${
                  tab === item
                    ? "bg-white/[0.14] font-semibold text-white"
                    : "text-[#a7abb8] hover:bg-white/[0.06] hover:text-white"
                }`}
              >
                {item}
              </button>
            ))}
          </nav>
          <div className="flex shrink-0 items-center gap-2 max-sm:w-full">
            <button
              type="button"
              aria-label={`打开待发布中心（共 ${publishPendingTotal} 条待发）`}
              disabled={!canvases || canvases.length === 0}
              onClick={() => {
                if (!canvases || canvases.length === 0) return;
                const target =
                  canvases.find((c) => c.publishPendingCount > 0) ??
                  canvases[0];
                if (target) openMine(target, { openPublish: true });
              }}
              className="flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-full bg-rose-400 px-4 py-2 text-sm font-semibold text-black transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50 max-sm:flex-1"
            >
              <IconFilm size={16} />
              待发布
              <span className="rounded-full bg-black px-2 py-0.5 text-xs font-bold leading-none text-rose-200">
                {publishPendingTotal}
              </span>
            </button>
            <button
              type="button"
              aria-label="新建空白画布"
              disabled={creating}
              onClick={() => void createBlank()}
              className="flex min-h-10 shrink-0 items-center justify-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:brightness-90 active:scale-[0.98] disabled:opacity-60 max-sm:flex-1"
            >
              <IconPlus size={16} />
              {creating ? "正在新建…" : "新建画布"}
            </button>
          </div>
        </div>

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
                : "正在打开你的作品…"}
            </p>
            <div className="mt-4 columns-2 gap-5 min-[640px]:columns-3 min-[1100px]:columns-4" aria-label="正在加载作品列表">
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="mb-5 break-inside-avoid animate-pulse">
                  <div className={`rounded-2xl bg-white/5 ${ASPECTS[i % ASPECTS.length]}`} />
                  <div className="mt-3 h-4 w-2/3 rounded bg-white/10" />
                  <div className="mt-2 h-3 w-1/3 rounded bg-white/5" />
                </div>
              ))}
            </div>
          </>
        )}

        {loadError && (
          <div className="mt-8 rounded-[28px] border border-white/10 bg-white/[0.03] px-5 py-8 text-center">
            <p className="text-sm leading-relaxed text-[var(--dim)]">
              作品列表没打开：{loadError}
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

        {canvases !== null && !loadError && cards.length === 0 && (
          <div className="mt-8 rounded-[28px] border border-white/10 bg-white/[0.03] px-5 py-12 text-center">
            <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-cyan-300/10 text-cyan-300">
              <IconCanvasTab size={30} />
            </span>
            <p className="mt-4 text-base font-semibold">
              {query
                ? `没找到「${query}」相关的作品`
                : tab === "我的"
                  ? "还没有画布"
                  : "这个分类暂时没有作品"}
            </p>
            <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
              {query
                ? "换个关键词试试，或清空搜索看全部作品。"
                : "点「新建画布」开一张全新空白画布，或从精选示例一键同款开始创作。"}
            </p>
            {query ? (
              <button
                type="button"
                aria-label="清空搜索看全部作品"
                onClick={() => setQuery("")}
                className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black transition hover:brightness-90"
              >
                清空搜索
              </button>
            ) : (
              <button
                type="button"
                aria-label="新建第一张空白画布"
                disabled={creating}
                onClick={() => void createBlank()}
                className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black transition hover:brightness-90 disabled:opacity-60"
              >
                <IconPlus size={16} />
                {creating ? "正在新建…" : "新建画布"}
              </button>
            )}
          </div>
        )}

        {canvases !== null && cards.length > 0 && (
          <main
            className="mt-6 columns-2 gap-5 min-[640px]:columns-3 min-[1100px]:columns-4"
            aria-label="作品广场列表"
          >
            {cards.map((card, index) =>
              card.kind === "mine"
                ? renderMineCard(card.canvas, index)
                : renderExampleCard(card.example, index),
            )}
          </main>
        )}
      </div>

      {detail && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3 backdrop-blur-sm sm:p-4"
          onClick={() => {
            if (!applyingId) setDetail(null);
          }}
        >
          <div
            className="sheet-up max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-[24px] border border-white/10 bg-[#111318] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={
              detail.kind === "mine"
                ? `制作过程：${detailCanvas?.title ?? detail.canvas.title}`
                : `制作过程：${detail.example.title}`
            }
          >
            {detail.kind === "mine" && detailCanvas ? (
              <>
                <div className="relative aspect-[16/8] w-full overflow-hidden bg-[#0a101d]">
                  {detailCanvas.thumbnailUrl ? (
                    <img
                      src={detailCanvas.thumbnailUrl}
                      alt={`${detailCanvas.title} 封面`}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full flex-col items-center justify-center gap-2 text-cyan-300/80">
                      <IconCanvasTab size={36} />
                      <span className="text-xs text-[var(--dim)]">
                        {detailCanvas.nodeCount === 0 ? "空白画布" : "暂无封面"}
                      </span>
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label="关闭制作过程"
                    onClick={() => setDetail(null)}
                    className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition hover:bg-black/75"
                  >
                    <IconX size={16} />
                  </button>
                </div>
                <div className="p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="min-w-0 flex-1 truncate text-xl font-bold">
                      {detailCanvas.title}
                    </h2>
                    <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white">
                      我的作品
                    </span>
                  </div>
                  <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[#8b8f9a]">
                    <span>我的画布</span>
                    <span className="flex items-center gap-1" title="本机浏览次数">
                      <IconEye size={14} />
                      {views[`mine-${detailCanvas.id}`] ?? 0}
                    </span>
                    <span>{detailCanvas.nodeCount} 个节点</span>
                    <span>更新于 {formatUpdated(detailCanvas.updatedAt)}</span>
                    {detailCanvas.publishPendingCount > 0 && (
                      <span className="text-rose-300">
                        待发布 {detailCanvas.publishPendingCount} 条
                      </span>
                    )}
                  </p>
                  <p className="mt-3 text-sm leading-relaxed text-[#c9cdd6]">
                    这张画布的制作过程就是画布本身：剧本、资产定版、分镜、生成节点和连线都在里面，进去就能接着改、接着生成。
                  </p>
                  <div className="mt-5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-label={`进入画布：${detailCanvas.title}`}
                      onClick={() => openMine(detailCanvas)}
                      className="min-h-11 flex-1 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-black transition hover:brightness-90"
                    >
                      进入画布看制作过程
                    </button>
                    {detailCanvas.publishPendingCount > 0 && (
                      <button
                        type="button"
                        aria-label={`打开待发布中心：${detailCanvas.title}`}
                        onClick={() =>
                          openMine(detailCanvas, { openPublish: true })
                        }
                        className="min-h-11 rounded-full bg-rose-400 px-5 py-2.5 text-sm font-semibold text-black transition hover:brightness-110"
                      >
                        待发布
                      </button>
                    )}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button
                      type="button"
                      aria-label={`重命名画布：${detailCanvas.title}`}
                      onClick={() => {
                        setDetail(null);
                        setTab("我的");
                        startRename(detailCanvas);
                      }}
                      className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-full border border-white/10 px-3 text-sm text-[#d8d8de] transition hover:bg-white/5"
                    >
                      <IconPencil size={14} />
                      重命名
                    </button>
                    <button
                      type="button"
                      aria-label={`删除画布：${detailCanvas.title}`}
                      onClick={() => {
                        setDeleting(detailCanvas);
                        setDeleteError("");
                      }}
                      className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-full border border-white/10 px-3 text-sm text-[#d8d8de] transition hover:bg-rose-500/15 hover:text-rose-200"
                    >
                      <IconTrash size={14} />
                      删除
                    </button>
                  </div>
                </div>
              </>
            ) : detail.kind === "example" ? (
              <>
                <div className="relative aspect-[16/8] w-full overflow-hidden bg-[#14161c]">
                  <img
                    src={detail.example.cover}
                    alt={detail.example.coverAlt}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    aria-label="关闭制作过程"
                    onClick={() => setDetail(null)}
                    className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white backdrop-blur-sm transition hover:bg-black/75"
                  >
                    <IconX size={16} />
                  </button>
                </div>
                <div className="p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="min-w-0 flex-1 text-xl font-bold">
                      {detail.example.title}
                    </h2>
                    <span className="rounded-md bg-amber-300/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                      精选示例
                    </span>
                    <span className="rounded-md bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white">
                      {detail.example.category}
                    </span>
                  </div>
                  <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[#8b8f9a]">
                    <span>精选示例</span>
                    <span className="flex items-center gap-1" title="本机浏览次数">
                      <IconEye size={14} />
                      {views[detail.example.id] ?? 0}
                    </span>
                    <span>{detail.example.plan.length} 个节点流程</span>
                  </p>
                  <p className="mt-3 text-sm leading-relaxed text-[#c9cdd6]">
                    {detail.example.desc}
                  </p>

                  <p className="mt-3 rounded-2xl bg-white/[0.04] px-4 py-3 text-sm leading-relaxed text-[#a7abb8]">
                    只读看制作过程，不会改动原作品。{inputConstraint(detail.example)}。点下面复制画布同款到你的新画布再改。
                  </p>
                  <h3 className="mt-5 text-sm font-semibold text-white">
                    制作过程
                  </h3>
                  <ol className="mt-2.5 space-y-2">
                    {detail.example.steps.map((step, i) => (
                      <li key={step} className="flex items-start gap-2.5 text-sm leading-relaxed text-[#c9cdd6]">
                        <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-cyan-300/15 text-[11px] font-bold text-cyan-200">
                          {i + 1}
                        </span>
                        {step}
                      </li>
                    ))}
                  </ol>

                  <h3 className="mt-5 text-sm font-semibold text-white">
                    节点计划（同款新建后自动建好并连线）
                  </h3>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {detail.example.plan.map((node, i) => (
                      <span key={`${node.title}-${i}`} className="flex items-center gap-1.5">
                        <span className="rounded-full bg-white/[0.07] px-2.5 py-1 text-xs text-[#d8dbe3]">
                          {node.title}
                          {node.genStage === "sample" ? " · 样片" : ""}
                        </span>
                        {i < detail.example.plan.length - 1 && (
                          <span className="text-[10px] text-[#6d7180]">→</span>
                        )}
                      </span>
                    ))}
                  </div>
                  <p className="mt-4 rounded-2xl bg-white/[0.04] px-4 py-3 text-sm leading-relaxed text-[#a7abb8]">
                    提示词摘要：{detail.example.brief}
                  </p>

                  {applyError && (
                    <p role="alert" className="mt-3 rounded-2xl border border-rose-300/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
                      {applyError}
                    </p>
                  )}
                  <button
                    type="button"
                    aria-label={`用同款流程新建画布：${detail.example.title}`}
                    disabled={applyingId !== null}
                    onClick={() => void applyExample(detail.example)}
                    className="mt-5 min-h-12 w-full rounded-full bg-white px-5 py-3 text-[15px] font-semibold text-black transition hover:brightness-90 disabled:opacity-60"
                  >
                    {applyingId === detail.example.id
                      ? "正在复制同款画布…"
                      : "复制画布同款（新建我的画布）"}
                  </button>
                  <p className="mt-2.5 text-center text-xs text-[#6d7180]">
                    新建后节点链已连好，改提示词先出样片验证，不会自动消耗生成额度。
                  </p>
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}

      {shortcutsOpen && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/65 p-4 backdrop-blur-sm" onClick={() => setShortcutsOpen(false)}>
          <div className="sheet-up w-full max-w-md rounded-[24px] border border-white/10 bg-[#111318] p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="快捷键面板">
            <div className="flex items-center gap-2">
              <h2 className="flex-1 text-lg font-bold">快捷键</h2>
              <button type="button" aria-label="关闭快捷键面板" onClick={() => setShortcutsOpen(false)} className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.06] text-white"><IconX size={16} /></button>
            </div>
            <dl className="mt-4 space-y-2.5 text-sm">
              {[
                ["/", "广场：聚焦搜索作品"],
                ["?", "打开/关闭快捷键面板"],
                ["Esc", "关闭弹窗/面板/取消选中"],
                ["A", "画布内：唤出 Agent 全自动"],
                ["空格+拖动", "画布内：平移画布"],
                ["Ctrl/⌘+Z", "画布内：撤销（+Shift 重做）"],
                ["Ctrl/⌘+D", "画布内：复制选中节点"],
                ["Ctrl/⌘+G", "画布内：打组/解组"],
                ["Delete", "画布内：删除选中节点/连线"],
              ].map(([key, desc]) => (
                <div key={key} className="flex items-center gap-3">
                  <dt className="w-24 shrink-0"><kbd className="rounded-md bg-white/10 px-2 py-1 font-mono text-xs text-white">{key}</kbd></dt>
                  <dd className="text-[#c9cdd6]">{desc}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-4 text-xs leading-relaxed text-[#6d7180]">画布内还有迷你地图（右下角）和节点库搜索定位，进去就能用。</p>
          </div>
        </div>
      )}

      {deleting && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/65 p-4 backdrop-blur-sm"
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
