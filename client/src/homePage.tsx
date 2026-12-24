// Home page = Liquid Glass luminous creation desk (v0.14.0).
// v0.14.0: PURE CSS Liquid Glass over the fixed scenic dunes/mountain
// wallpaper (no WebGL2 live engine — disabled app-wide after the vivo Android
// 13 WebView black-band / sliced-card crashes in v0.13.9), iOS blue #007AFF
// accent, slate ink #111827 / #3f4756. v0.14.4: back to the glassapp.dev
// Desert Dunes + Dark Mountain Ridge wallpaper with clear light CSS Liquid
// Glass (dark aurora retired). (prev v0.13.7: soft marshmallow/cloud background (#FFF9FC → #F5F9FF), plump pure
// white #FFFFFF cards with soft glossy layered shadows (zero ink borders or
// hard offset blocks), cocoa text #35313E / muted #766F85, juicy macaron
// pastels (sky #5AB8FF, strawberry #FF8FB1, mint #5ED6A3, butter #FFD666,
// lavender #B89BFF) and springy Q-bounce press/pop motion.
// compact top bar (brand + Muse.ai connection pill + ··· GlassMenu), a
// prominent「+ 新建画布创作」hero card with a quick prompt input that expands
// to the full composer, a horizontal rail of recent projects, a 热门模型
// horizontal strip, and「创作精选」category-filtered 2-column cover cards
// (full-bleed cover + dark bottom gradient, crisp text never clipped)
// including @Allin1828's X Muse Video2 prompt card.
// v0.9.1 also removes scroll-time backdrop blur layers, raster-thrashing
// scroll handlers and multi-layer shadows from this page for 60fps WebView.
// The infinite canvas workspace keeps its separate dark theme untouched.
//
// v0.8.8: Muse space slug/URL is configurable (auto-detected when the
// configured slug answers 403/404), duplicate status text fixed.
// v0.8.7: X prompt cards keep only cover/play/title; preview video plays
// unmuted with a tap-to-unmute fallback if autoplay with sound is blocked.
// (GlassTabBar / GlassTab, GlassSegmented / GlassSegmentedItem, GlassMenu
// family) for the whole Home Page. v0.9.7 removed the Liquid Glass theme
// completely: no WebGL / no AGSL / no backdrop-filter — the components are now
// clean flat rounded controls, and the bottom tab bar is a crisp white capsule
// with a sky-blue active pill (#E6F2FF / #0F7AF5) that docks away on scroll.
//
// Bottom navigation (./liquidGlass):
// 首页 / 作品 / 技能 / 设置 — every tab is a real view:
//   • 首页: hero, recent projects, hot models, featured picks
//   • 作品: 我的作品 / 推荐案例 (flat segmented control) + backup + 待发布
//   • 技能: full 创作精选 grid with category pills + search
//   • 设置: Muse.ai 直连模式 + Muse 账号池 (both collapsed by default, v0.10.1),
//           backend, API key, 客户端下载, 检查更新, storage stats
// All previous capabilities are preserved: 我的作品 open/rename/delete/export,
// 推荐案例 做同款 + 制作过程 detail, backup import/export, 待发布, 客户端下载,
// API Key 设置, 后端设置, 离线提示 + 登录 Muse.ai.

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  KeepAliveDetails,
  LicenseStatusDetails,
  keepAliveRowSubtitle,
  useKeepAlive,
  useLicenseStatus,
} from "./LicenseGateModal";
import { SettingsModal } from "./settingsModals";
import { VideoReplicaModal } from "./VideoReplicaModal";
import { ModelSelect, HOT_MODELS, isExternalModelKeyConfigured, type HotModelId } from "./ModelSelect";
import { MUSE_MODEL_API_ORIGIN, MUSE_MODEL_API_BASE } from "./ModelSelect";
import { apiOnlyDirectMessage, isApiOnlyMuseModel } from "./standalone/modelRouting";
import { SkillMarkdown, markdownToPlainText, plainSkillText } from "./SkillMarkdown";
import { SkillCover, SkillUsageTags } from "./SkillLibraryVisual";
import { useMuseBackHandler } from "./backNav";
import shutingSkillsData from "../public/shuting-skills-index.json";
import {
  buildReplicaNodeSpecs,
  type ReplicaBuildPayload,
} from "./standalone/videoReplica";
import museLogo from "./assets/muse-logo.png";
import { actionFields } from "./standalone/fields";
import { fileToBase64 } from "./standalone/client";
import {
  getConfiguredBackendBase,
  isLocalStandaloneMode,
  localOfflineMessage,
  resolveActionEndpoint,
} from "./standalone/backend";
import { ActionError } from "./standalone/errors";
import {
  getMuseSpaceSlug,
  getMuseSpaceUrl,
  hasNativeMuseBridge,
  openMuseLogin,
  logoutMuse,
} from "./standalone/museClient";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { BackendSettings } from "./backendSettings";
import { useDeviceTier } from "./adaptive";
import { useMuseAuth } from "./useMuseAuth";
import { MuseCredentialImport } from "./MuseCredentialImport";
import { MuseAccountPoolCard, useAccountPool } from "./MuseAccountPoolCard";
import { subscribePoolNotice } from "./standalone/museAccountPool";
import { MediaImg } from "./standalone/mediaView";
import { BrandMark } from "./brand";
import {
  CREATION_PROMPTS,
  PROMPT_CATEGORIES,
  type PromptPick,
} from "./promptPicks";
import {
  INSPIRATIONS,
  type Inspiration,
  type InspirationPlanNode,
} from "./creationFlow";
import {
  IconArrowUp,
  IconBolt,
  IconCanvasTab,
  IconCheck,
  IconChevronUp,
  IconDownload,
  IconEye,
  IconFilm,
  IconMore,
  IconPencil,
  IconPlay,
  IconPlus,
  IconSearch,
  IconSliders,
  IconSparkles,
  IconTrash,
  IconUpload,
  IconVolume,
  IconWand,
  IconX,
  IconHome,
  IconSettings,
} from "./icons";
import { VoiceInputButton } from "./voiceInput";
import {
  GlassMenu,
  GlassMenuItem,
  GlassMenuHeading,
  GlassMenuPopup,
  GlassMenuSeparator,
  GlassMenuTrigger,
  GlassSegmented,
  GlassSegmentedItem,
  GlassTab,
  GlassTabBar,
} from "./liquidGlass";
const ApiKeysPanel = lazy(() => import("./apiKeys").then((m) => ({ default: m.ApiKeysPanel })));
import coverAncientGarden from "./assets/plaza/ancient-garden.jpg";
import coverAnimeCity from "./assets/plaza/anime-city.jpg";
import coverBrandPerfume from "./assets/plaza/brand-perfume.jpg";
import coverCafeVlog from "./assets/plaza/cafe-vlog.jpg";
import coverCatKitchen from "./assets/plaza/cat-kitchen.jpg";
import coverDanceStage from "./assets/plaza/dance-stage.jpg";
import coverEnglishKids from "./assets/skills/english-kids.jpg";
import coverFactory1980 from "./assets/plaza/factory-1980.jpg";
import coverHeadphones from "./assets/plaza/headphones.jpg";
import coverMvStage from "./assets/skills/mvstage.jpg";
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

// v0.14.3: compact 131-skill index bundled from shuting52/shuting-muse-skills.
export type ShutingSkill = {
  dir: string;
  name: string;
  category: string;
  sub_skills: number;
  desc: string;
  /** v0.14.9: real repo preview image URL (raw.githubusercontent.com) when present. */
  preview?: string;
};
const SHUTING_SKILLS = shutingSkillsData as ShutingSkill[];
const SHUTING_RAW_BASE =
  "https://raw.githubusercontent.com/shuting52/shuting-muse-skills/main/skills/";
const SHUTING_MD_CACHE_PREFIX = "muse-canvas-shuting-skill-md-v1:";

// v0.14.12 — 客户端下载（安卓 App / Windows）：应用内直下，不跳浏览器、不在 UI 展示仓库地址。
const CLIENT_DOWNLOAD_URLS: Record<"android" | "windows", string> = {
  android: "https://github.com/shuting52/muse-canvas-source/releases/latest/download/muse-canvas.apk",
  windows: "https://github.com/shuting52/muse-canvas-windows/releases/latest/download/MuseCanvasWindows.exe",
};
type ClientDownloadKind = "android" | "windows";
type ClientDownloadState = {
  kind: ClientDownloadKind;
  status: "downloading" | "done" | "error";
  progress: number;
  message: string;
};

function homeUid(): string {
  return `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function makeHomeCanvasNode(
  type: CanvasNodeDoc["type"],
  title: string,
  content: string,
  i: number,
  extra: Partial<CanvasNodeDoc> = {},
): CanvasNodeDoc {
  return {
    id: homeUid(),
    type,
    title,
    content,
    mediaUrl: "",
    posterUrl: "",
    thumbUrl: "",
    status: "draft",
    x: i * 420,
    y: 0,
    aspect: "9:16",
    duration: type === "video" ? 10 : 10,
    count: 1,
    resolution: type === "video" ? "720p" : "2K",
    groupId: null,
    shots: [],
    localOnly: false,
    asset: false,
    referenceVideo: false,
    generationError: "",
    generationJobId: null,
    generationStartedAt: null,
    review: "none",
    version: "",
    studioRole: "",
    episode: 0,
    genKind: type === "video" ? "video" : type === "image" ? "image" : "text",
    genModel:
      type === "video" ? "muse-video-2.0" : type === "image" ? "muse-image-2.0" : "Muse 文本",
    sequenceIds: [],
    genStage: "none",
    sampleNodeId: "",
    locked: false,
    scale: 1,
    refSemantics: {
      product: true,
      person: true,
      scene: true,
      composition: true,
      action: true,
      weights: { product: 100, person: 100, scene: 80, composition: 80, action: 80 },
    },
    versions: [],
    ...extra,
  };
}

const DANCE_LOCK_STARTER = [
  "【锁脸句】参考图是人物的脸部参考：严格保持参考图中人物的脸型、五官和长相一致，是同一个人；发型、妆容、服装、动作、场景和画质全部按下面的描述来画。",
  "",
  "【热舞动作复刻 · dance-video-ref2v】",
  "以上传的舞者参考图作为唯一角色，生成 9:16 竖屏全身热舞视频；角色身份、脸、发型、服装全程严格一致。",
  "动作风格、速度与流畅度参考舞蹈视频复刻；每个动作写清 SPEED（快/慢）与 FLOW（Fluid 连续流畅 / Sharp 顿点回弹）。",
  "用 ref2v 参考生视频通道；音乐贴合舞步节奏，不生成打击乐拟音；手部解剖结构精准、五指自然不畸形。",
  "禁止项：换脸、五官比例漂移、过度磨皮、多手指、肢体穿模、脚底打滑、头脚裁切、文字、字幕、水印、Logo。",
].join("\n");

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

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to execCommand */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/* ---------------- 推荐案例 ---------------- */

type PlazaCategory =
  | "商业广告"
  | "专业影视"
  | "短剧漫剧"
  | "动漫游戏"
  | "教育生活"
  | "工具箱";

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

// 精选技能 (16 + 1) — cover cards on the home feed / 技能 tab. Tapping a card
// loads the skill + example prompt into the composer (or, for the X prompt
// card, opens its full-prompt preview).
type FeaturedSkill = {
  name: string;
  category: string;
  desc: string;
  tags: string[];
  input: string;
  output: string;
  duration: string;
  spec: string;
  cover: string;
  coverAlt: string;
  example: string;
  placeholder: string;
};

const FEATURED_SKILLS: FeaturedSkill[] = [
  {
    name: "英语启蒙动画",
    category: "动画",
    desc: "3D萌宠森林故事30秒：小兔子豚鼠大灰狼演小剧情学英文，双语字幕",
    tags: ["英语启蒙", "儿童动画"],
    input: "一句话主题/句型",
    output: "30秒萌宠故事成片+双语字幕+封面",
    duration: "30秒",
    spec: "16:9 · 3D萌宠 · 双语字幕",
    cover: coverEnglishKids,
    coverAlt: "英语启蒙动画技能封面：3D大灰狼小兔子豚鼠在森林石洞前",
    example: "用英语启蒙动画做一条30秒萌宠森林故事：小兔子和豚鼠在山洞边玩球，球滚进洞里，大灰狼来帮忙却被回声吓到，最后发现只是回声，句型 It's just an echo! 重复三遍，中英双语字幕。",
    placeholder: "写一句话主题或句型，萌宠森林故事全自动出片…",
  },
  {
    name: "口播包装",
    category: "口播",
    desc: "一段稿子变口播视频：大字标题、关键词贴纸、配音一条龙",
    tags: ["口播", "带货"],
    input: "口播稿/一句话主题",
    output: "口播成片+封面",
    duration: "30–60秒",
    spec: "9:16竖版",
    cover: coverUgcSkincare,
    coverAlt: "口播包装技能封面：主播手持护肤品口播",
    example: "把这段话做成口播视频：每天喝够八杯水，皮肤真的会变好，坚持一周就能看出来。",
    placeholder: "粘贴口播稿，或写一句话主题，口播包装帮你做成视频…",
  },
  {
    name: "手绘知识动画",
    category: "科普",
    desc: "白板手绘逐笔长出来，边画边讲一个知识点",
    tags: ["手绘", "科普"],
    input: "知识点/讲解稿",
    output: "手绘动画+封面",
    duration: "45–90秒",
    spec: "9:16/16:9",
    cover: coverSciencePlanets,
    coverAlt: "手绘知识动画技能封面：行星轨道讲解画面",
    example: "用手绘动画讲讲：为什么月亮看起来总跟着人走？",
    placeholder: "写一个知识点，手绘动画边画边讲…",
  },
  {
    name: "推演讲解画板",
    category: "科普",
    desc: "假设→推演→结论，箭头图表一步步推给观众看",
    tags: ["推演", "逻辑"],
    input: "问题/事件/观点",
    output: "推演讲解画板+封面",
    duration: "60–120秒",
    spec: "16:9/9:16",
    cover: coverHistoryScholar,
    coverAlt: "推演讲解画板技能封面：烛光下推演的历史人物",
    example: "推演讲解画板：如果当年郑和下西洋没有停下来，会发生什么？",
    placeholder: "抛一个问题或事件，推演讲解画板一步步推给你看…",
  },
  {
    name: "资讯快报",
    category: "口播",
    desc: "一条热点变快讯：标题条+要点字幕+快讯配音",
    tags: ["资讯", "热点"],
    input: "资讯原文/热点一句话",
    output: "快报成片+封面",
    duration: "20–45秒",
    spec: "9:16竖版",
    cover: coverPosterStage,
    coverAlt: "资讯快报技能封面：彩色舞台快讯画面",
    example: "把这条资讯做成快报：本地新地铁线下月开通，首班车提前到五点半。",
    placeholder: "粘贴资讯原文或写一句热点，马上出快报…",
  },
  {
    name: "万物定格动画",
    category: "动画",
    desc: "黏土/纸片逐帧小剧场，手工感拉满的治愈短片",
    tags: ["定格", "治愈"],
    input: "小故事/产品图",
    output: "万物定格动画+封面",
    duration: "15–40秒",
    spec: "9:16/1:1",
    cover: coverCatKitchen,
    coverAlt: "万物定格动画技能封面：系围裙的橘猫在厨房",
    example: "做一条万物定格动画：小橘猫第一次自己煎鸡蛋，煎糊了还偷偷藏起来。",
    placeholder: "写一个小故事，万物定格动画逐帧演出来…",
  },
  {
    name: "知识百大口播",
    category: "口播",
    desc: "讲解员口播+示意图穿插，知识号日更神器",
    tags: ["知识", "日更"],
    input: "知识点/讲解稿",
    output: "知识百大口播+封面",
    duration: "40–90秒",
    spec: "9:16竖版",
    cover: coverCafeVlog,
    coverAlt: "知识百大口播技能封面：窗边咖啡讲解氛围",
    example: "讲一个职场知识：为什么开会越开越长？三招把会议砍到十五分钟。",
    placeholder: "写一个知识点，讲解员口播+示意图讲明白…",
  },
  {
    name: "电商大师",
    category: "电商",
    desc: "套图9张构成可调·主图视频·主图优化·详情图·白底图，案例一键同款",
    tags: ["电商", "套图"],
    input: "商品图或商品名称",
    output: "套图/主图视频/优化图",
    duration: "逐张生成",
    spec: "比例可选",
    cover: coverHeadphones,
    coverAlt: "电商大师技能封面：橙色背景耳机商品图",
    example: "用电商大师给我的降噪耳机做套图9张：营销1细节2卖点2场景2人物2，卖点是40小时续航、主动降噪。",
    placeholder: "写商品名和卖点（可上传商品图），电商大师出套图…",
  },
  {
    name: "短剧大师",
    category: "短剧",
    desc: "上传剧本/生成剧本/短剧出海，28风格，5–30集先成第1集、其余建结构续跑",
    tags: ["短剧", "出海"],
    input: "剧本文件/一句话/出海地域",
    output: "第1集成片+封面，其余集结构续跑",
    duration: "每集0-1/1-2/2-3分钟",
    spec: "16:9/9:16",
    cover: coverFactory1980,
    coverAlt: "短剧大师技能封面：八十年代工厂女主角",
    example: "用短剧大师做10集出海短剧：北美英语，华人女孩被豪门认亲逆袭，9:16，每集1-2分钟。",
    placeholder: "一句话想法、上传剧本，或选地域语言做短剧出海…",
  },
  {
    name: "短剧工作室",
    category: "短剧",
    desc: "一句话成剧：三视图锁脸→分镜图→镜头→配音成片",
    tags: ["短剧", "锁脸"],
    input: "一句话/剧本/小说",
    output: "一集短剧+封面",
    duration: "约60秒/集",
    spec: "9:16竖版",
    cover: coverFactory1980,
    coverAlt: "短剧工作室技能封面：八十年代工厂女主角",
    example: "做一集短剧：女主重生回1980年，退亲后重启倒闭的农机厂，第一集结尾留钩子。",
    placeholder: "一句话想法、粘贴剧本或小说，短剧工作室全自动成集…",
  },
  {
    name: "音乐MV",
    category: "影视",
    desc: "输入歌名/歌词逐句写剧本，每句一个应景画面，合成MV成片",
    tags: ["音乐MV", "逐句应景"],
    input: "歌名/歌词（可传主角图、歌曲）",
    output: "逐句应景MV成片+封面",
    duration: "副歌约40–80秒",
    spec: "16:9/9:16 · 一句一镜",
    cover: coverMvStage,
    coverAlt: "音乐MV技能封面：舞台灯光下的演唱画面",
    example: "用音乐MV做一条MV：歌名《起风了》，先查证歌词，副歌逐句写剧本，每句一个应景画面，女主角剧情演绎，16:9，歌词字幕开，全自动合成成片+封面。",
    placeholder: "写歌名，或把歌词贴进来，音乐MV逐句应景开拍…",
  },
  {
    name: "电商套图",
    category: "电商",
    desc: "一张商品图出全套：白底图、主图5张、详情页",
    tags: ["电商", "上架"],
    input: "商品图+卖点（可纯文字）",
    output: "套图+详情页",
    duration: "5–8张图",
    spec: "1:1/3:4",
    cover: coverHeadphones,
    coverAlt: "电商套图技能封面：橙色背景耳机商品图",
    example: "为我的降噪耳机做电商套图：卖点是40小时续航、主动降噪、佩戴不夹头，主推抖音。",
    placeholder: "写商品名和卖点（可上传商品图），出全套上架图…",
  },
  {
    name: "舞蹈复刻",
    category: "影视",
    desc: "参考舞蹈视频复刻动作节奏，锁脸锁服装出片",
    tags: ["舞蹈", "复刻"],
    input: "参考视频+角色图",
    output: "舞蹈成片+封面",
    duration: "10–30秒",
    spec: "9:16竖版",
    cover: coverDanceStage,
    coverAlt: "舞蹈复刻技能封面：霓虹舞台上的舞者",
    example: "复刻一条街舞短视频：霓虹舞台、快节奏卡点，角色服装全程锁定。",
    placeholder: "上传参考舞蹈视频和角色图，说清风格节奏…",
  },
  {
    name: "万物讲解师",
    category: "科普",
    desc: "任何东西都能讲：拟人讲解员带你看懂原理和冷知识",
    tags: ["讲解", "科普"],
    input: "对象一句话/参考图",
    output: "讲解成片+封面",
    duration: "45–90秒",
    spec: "9:16竖版",
    cover: coverMechaMonster,
    coverAlt: "万物讲解师技能封面：机甲怪兽讲解画面",
    example: "讲解一下：为什么飞机翅膀尖要翘起来？",
    placeholder: "写一个想被讲透的东西，万物讲解师开讲…",
  },
  {
    name: "一键拍电影导演大师",
    category: "影视",
    desc: "一句话拍成导演级短片：分镜、光影、镜头语言全包",
    tags: ["电影", "导演"],
    input: "一句话想法/梗概",
    output: "电影短片+海报",
    duration: "60–120秒",
    spec: "16:9横版",
    cover: coverTrailerDesert,
    coverAlt: "一键拍电影导演大师技能封面：沙漠公路电影画面",
    example: "拍一条短片：老邮递员最后一次送信，收信人等了四十年。",
    placeholder: "一句话想法，导演大师拍成电影短片…",
  },
  {
    name: "二游番剧动漫大师",
    category: "动画",
    desc: "做一集你的番：角色设定、番剧分镜、高光一幕",
    tags: ["二次元", "番剧"],
    input: "角色/世界观一句话",
    output: "番剧短片+封面",
    duration: "45–90秒",
    spec: "16:9/9:16",
    cover: coverAnimeCity,
    coverAlt: "二游番剧动漫大师技能封面：动漫城市夜景",
    example: "做一集校园番：转学生第一天就撞见了天台上的秘密社团。",
    placeholder: "写角色和世界观，番剧大师开播…",
  },
  {
    name: "爆款带货营销",
    category: "电商",
    desc: "3秒钩子+卖点爆破+价格锚点，一条冲转化",
    tags: ["带货", "爆款"],
    input: "商品名+卖点+价格",
    output: "带货成片+封面",
    duration: "25–45秒",
    spec: "9:16竖版",
    cover: coverBrandPerfume,
    coverAlt: "爆款带货营销技能封面：香水商品特写",
    example: "为我的保温杯做爆款带货：保温12小时、不漏水，卖39块9。",
    placeholder: "写商品名、卖点和价格，爆款带货开拍…",
  },
  {
    name: "从夯到拉",
    category: "口播",
    desc: "梯队排行锐评：从夯排到拉，逐个点名有理有据",
    tags: ["排行", "锐评"],
    input: "一组对象/品类",
    output: "排行成片+封面",
    duration: "45–90秒",
    spec: "9:16竖版",
    cover: coverSuspenseDoor,
    coverAlt: "从夯到拉技能封面：悬疑感门后画面",
    example: "把常见的奶茶小料从夯到拉排个队，按口感和性价比。",
    placeholder: "列一组东西，从夯到拉排给你看…",
  },
  {
    name: "单人K歌MV",
    category: "影视",
    desc: "一个人唱出故事感：舞台氛围+歌词字幕卡点",
    tags: ["K歌", "MV"],
    input: "歌名/歌词片段",
    output: "K歌MV+封面",
    duration: "30–60秒",
    spec: "9:16/16:9",
    cover: coverAncientGarden,
    coverAlt: "单人K歌MV技能封面：古风园林氛围画面",
    example: "做一条K歌MV：古风氛围，唱副歌最有情绪的那段。",
    placeholder: "写歌名或贴歌词，K歌MV开唱…",
  },
];

// v0.11.4: skill templates have their own「技能模板」section + categories;
// 创作精选 uses PROMPT_CATEGORIES (全部 / 视频 / 图片) only.
const SKILL_CATEGORIES = ["全部", "短剧", "口播", "动画", "电商", "科普", "影视"] as const;

const VOICE_PRESETS = [
  "智能音色",
  "沉稳男声",
  "亲切女声",
  "活力青年声",
  "温柔旁白声",
  "新闻主播声",
  "故事童声",
] as const;

const QUICK_PROMPTS = [
  "做一条30秒口播：普通人怎么开始存钱",
  "手绘讲讲黑洞是什么",
  "一集古风短剧：她在园林等一个不会来的人",
  "给我的水杯做电商套图，卖点是保温12小时",
] as const;

type PlazaCard =
  | { kind: "mine"; canvas: CanvasSummary }
  | { kind: "example"; example: PlazaExample };

type HomeTab = "home" | "works" | "skills" | "me";

/* 顶部打字机标语: kept from the creation desk (「淑婷画布」只要你有想法，
   我都能帮你搞定。), restyled for the dark LibTV home. */
const SLOGAN = "「淑婷画布」只要你有想法，我都能帮你搞定。";
const SLOGAN_BRAND_LEN = "「淑婷画布」".length;

function TypewriterSlogan() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let timer = 0;
    let i = 0;
    let deleting = false;
    const tick = () => {
      if (cancelled) return;
      if (!deleting) {
        i += 1;
        setCount(i);
        if (i >= SLOGAN.length) {
          deleting = true;
          timer = window.setTimeout(tick, 2400);
          return;
        }
        timer = window.setTimeout(tick, 115);
      } else {
        i -= 1;
        setCount(i);
        if (i <= 0) {
          deleting = false;
          timer = window.setTimeout(tick, 550);
          return;
        }
        timer = window.setTimeout(tick, 42);
      }
    };
    timer = window.setTimeout(tick, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, []);
  const typed = SLOGAN.slice(0, count);
  // v0.9.9: never render the blinking blue caret while no text has been typed
  // yet (count === 0) — it showed up as a stray tiny blue vertical bar `|`
  // under the top-left logo before the typewriter started.
  const showCursor = count > 0;
  return (
    <p
      aria-label={SLOGAN}
      className="mt-4 flex h-8 items-center justify-center text-center text-[clamp(11px,3.6vw,15px)] font-semibold leading-none tracking-wide text-white/70"
    >
      <span aria-hidden="true" className="relative inline-block whitespace-nowrap">
        <span className="invisible">
          {SLOGAN}
          <span className="ml-1 inline-block h-[1.05em] w-[3px]" />
        </span>
        <span className="absolute left-0 top-0">
          <span className="bg-gradient-to-r from-[#0A84FF] via-[#0066CC] to-[#111827] bg-clip-text text-transparent">
            {typed.slice(0, SLOGAN_BRAND_LEN)}
          </span>
          {typed.slice(SLOGAN_BRAND_LEN)}
          {showCursor && (
            <span className="typewriter-cursor ml-1 inline-block h-[1.05em] w-[3px] rounded-full bg-[#111827] align-[-0.14em]" />
          )}
        </span>
      </span>
    </p>
  );
}

export function HomePage({
  onOpenCanvas,
}: {
  onOpenCanvas: (
    canvas: CanvasSummary,
    opts?: { openPublish?: boolean; agentSessionId?: string; openStudio?: boolean },
  ) => void;
}) {
  // 自动适配： same phone/tablet/desktop tiers as the canvas.
  const { tier } = useDeviceTier();
  const { muse, refreshing: museRefreshing, refresh: refreshMuse } = useMuseAuth();
  const { summary: poolSummary } = useAccountPool();
  // v0.14.1: live status for the grouped Settings rows + their independent modals.
  const licenseStatus = useLicenseStatus();
  const keepAliveState = useKeepAlive();
  // v0.9.6: account-pool notices (e.g. quota failover toast) shown as banner.
  const [poolNotice, setPoolNotice] = useState("");
  useEffect(() => {
    const unsub = subscribePoolNotice((msg) => {
      setPoolNotice(msg);
      window.setTimeout(() => {
        setPoolNotice((cur) => (cur === msg ? "" : cur));
      }, 8000);
    });
    return unsub;
  }, []);
  const [tab, setTab] = useState<HomeTab>("home");
  // v0.14.1: grouped Settings rows each open their own independent Liquid Glass modal.
  const [settingsModal, setSettingsModal] = useState<
    "direct" | "pool" | "license" | "keepalive" | null
  >(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Scroll-aware bottom tab bar: the GlassTabBar docks away while the list
  // scrolls down and springs back on scroll-up / near the top / tab tap.
  // v0.9.1: a single passive scroll listener coalesced with rAF and only
  // calling setState when the minimized boolean actually flips.
  const [tabbarMinimized, setTabbarMinimized] = useState(false);
  const tabbarMinimizedRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const [canvases, setCanvases] = useState<CanvasSummary[] | null>(readHomeCache);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [creating, setCreating] = useState(false);
  const [apiKeysOpen, setApiKeysOpen] = useState(false);
  const [backendOpen, setBackendOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  // v0.14.12: in-app direct client download state (安卓 App / Windows)
  const [clientDownload, setClientDownload] = useState<ClientDownloadState | null>(null);
  useEffect(() => {
    const handler = (payloadJson: string) => {
      try {
        const o = JSON.parse(payloadJson) as {
          kind?: string;
          progress?: number;
          status?: string;
          message?: string;
          savedPath?: string;
        };
        const kind: ClientDownloadKind = o.kind === "windows" ? "windows" : "android";
        setClientDownload((prev) => {
          if (prev && prev.kind !== kind) return prev;
          if (o.status === "done") {
            return {
              kind,
              status: "done",
              progress: 100,
              message: o.savedPath
                ? `已保存到系统「下载」文件夹：${o.savedPath}`
                : "已保存到系统「下载」文件夹",
            };
          }
          if (o.status === "error") {
            return { kind, status: "error", progress: 0, message: o.message || "下载失败，请重试" };
          }
          const p = typeof o.progress === "number" ? Math.max(0, Math.min(100, Math.round(o.progress))) : -1;
          return { kind, status: "downloading", progress: p, message: o.message || "正在下载…" };
        });
      } catch {
        /* ignore malformed progress payload */
      }
    };
    window.__museClientDownloadProgress = handler;
    window.MuseDesktop?.onClientDownloadProgress?.((json) => handler(json));
    return () => {
      if (window.__museClientDownloadProgress === handler) delete window.__museClientDownloadProgress;
    };
  }, []);
  const [menuOpen, setMenuOpen] = useState(false);
  const [actionError, setActionError] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameModalCanvas, setRenameModalCanvas] = useState<CanvasSummary | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameError, setRenameError] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [deleting, setDeleting] = useState<CanvasSummary | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [manageSelected, setManageSelected] = useState<string[]>([]);
  const [manageBusy, setManageBusy] = useState(false);
  const [manageError, setManageError] = useState("");
  const [manageConfirm, setManageConfirm] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const renameModalInputRef = useRef<HTMLInputElement | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [worksTab, setWorksTab] = useState<"recommended" | "mine">("mine");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [views, setViews] = useState<Record<string, number>>(readViews);
  const [detail, setDetail] = useState<PlazaCard | null>(null);
  const [xPrompt, setXPrompt] = useState<PromptPick | null>(null);
  const [xCopied, setXCopied] = useState(false);
  const [xNeedsUnmute, setXNeedsUnmute] = useState(false);
  const xVideoRef = useRef<HTMLVideoElement | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [applyError, setApplyError] = useState("");
  // 创作台输入框：想法 + 技能 + 音色 + 画幅 + 参考素材
  const [prompt, setPrompt] = useState("");
  const [skill, setSkill] = useState("");
  const [voice, setVoice] = useState<string>("智能音色");
  const [aspect, setAspect] = useState<"9:16" | "16:9" | "1:1">("9:16");
  const [files, setFiles] = useState<File[]>([]);
  const [menu, setMenu] = useState<"skill" | "voice" | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState("");
  const [skillCategory, setSkillCategory] = useState<string>("全部");
  // v0.11.4: 创作精选 = prompt cards only (全部 / 视频 / 图片); skills live in 技能模板.
  const [promptCategory, setPromptCategory] = useState<string>("全部");
  const [skillsView, setSkillsView] = useState<"prompts" | "skills" | "library">("prompts");
  // v0.14.3: 视频复刻 modal + 131-skill library index (shuting52/shuting-muse-skills).
  const [replicaOpen, setReplicaOpen] = useState(false);
  const [libraryCategory, setLibraryCategory] = useState("全部");
  const [librarySkill, setLibrarySkill] = useState<ShutingSkill | null>(null);
  const [libraryMd, setLibraryMd] = useState("");
  const [libraryMdState, setLibraryMdState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [libraryMdError, setLibraryMdError] = useState("");
  const [skillApplyBusy, setSkillApplyBusy] = useState(false);
  const [copiedLibrary, setCopiedLibrary] = useState(false);
  const [tileBusy, setTileBusy] = useState<string | null>(null);
  const [modelPick, setModelPick] = useState<HotModelId>("auto");
  const [hotSelectOpen, setHotSelectOpen] = useState(false);
  const [hotModelHint, setHotModelHint] = useState<string | null>(null);
  const hotModelHintTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (hotModelHintTimer.current) window.clearTimeout(hotModelHintTimer.current);
    },
    [],
  );
  const [museBusy, setMuseBusy] = useState(false);
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [versionName, setVersionName] = useState("0.14.14");
  const [canCheckUpdate, setCanCheckUpdate] = useState(false);

  const applyTabbarMinimized = useCallback((next: boolean) => {
    if (tabbarMinimizedRef.current === next) return;
    tabbarMinimizedRef.current = next;
    setTabbarMinimized(next);
  }, []);

  // The tab-bar dock collapses/reveals from the scroll container: hide while
  // scrolling down, spring back on scroll-up / near the top / any tap.
  // Native passive listener + requestAnimationFrame avoids React scroll-event
  // overhead and never calls setState while isMinimized is unchanged.
  const handleHomeScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const top = el.scrollTop;
    const last = lastScrollTopRef.current;
    const delta = top - last;
    lastScrollTopRef.current = top;
    if (top <= 12) {
      applyTabbarMinimized(false);
      return;
    }
    if (delta > 6 && top > 56) applyTabbarMinimized(true);
    else if (delta < -4) applyTabbarMinimized(false);
  }, [applyTabbarMinimized]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        handleHomeScroll();
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [handleHomeScroll]);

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
          // Auth problems won't fix themselves by retrying.
          if (
            e instanceof ActionError &&
            (e.code === "MUSE_AUTH" || e.code === "MUSE_FORBIDDEN")
          ) {
            break;
          }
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
      setLoadAttempt(0);
    }
  }, []);

  useEffect(() => {
    if (canvases) writeHomeCache(canvases);
  }, [canvases]);

  useEffect(() => {
    // Static first paint first: the creation desk renders from
    // cache/skeleton immediately; the server list fills in after
    // the first frame so a slow action never hangs the home page.
    const t = window.setTimeout(() => void load(), 350);
    return () => window.clearTimeout(t);
  }, [load]);

  // Reload the canvas list whenever the Muse.ai connection state changes
  // (after login → data comes from the Muse space; after logout → local store).
  const authKey = `${muse.loggedIn}|${muse.spaceAccess}`;
  const authKeyRef = useRef(authKey);
  useEffect(() => {
    if (authKeyRef.current === authKey) return;
    authKeyRef.current = authKey;
    void load();
  }, [authKey, load]);

  // Once Muse.ai is connected (space OR direct mode), clear a stale
  // "离线本地模式" composer error.
  useEffect(() => {
    if (muse.loggedIn) {
      setComposerError((cur) => (cur.includes("离线本地") || cur.includes("Muse") ? "" : cur));
    }
  }, [muse.loggedIn, muse.spaceAccess]);

  useEffect(() => {
    try {
      if (window.MuseAndroid?.getVersionName) {
        setVersionName(window.MuseAndroid.getVersionName() || "0.14.9");
      }
      setCanCheckUpdate(Boolean(window.MuseAndroid?.checkUpdate));
    } catch {
      /* not android */
    }
  }, []);

  // X prompt preview video: try unmuted autoplay first. If the browser or
  // WebView rejects unmuted autoplay, keep the video playing muted and show a
  // tap-to-unmute pill so sound is always one tap away.
  useEffect(() => {
    const video = xVideoRef.current;
    if (!xPrompt?.video || !video) return;
    let cancelled = false;
    setXNeedsUnmute(false);
    video.muted = false;
    video.volume = 1;
    const playWithSound = async () => {
      try {
        await video.play();
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof Error ? err.name : "";
        if (name === "NotAllowedError") {
          video.muted = true;
          try {
            await video.play();
          } catch {
            /* native controls remain available for a manual tap */
          }
          if (!cancelled) setXNeedsUnmute(true);
        } else if (name !== "AbortError") {
          setXNeedsUnmute(true);
        }
      }
    };
    void playWithSound();
    return () => {
      cancelled = true;
    };
  }, [xPrompt?.id, xPrompt?.video]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const editing = Boolean(
        target?.closest("input, textarea, select, [contenteditable]"),
      );
      if (e.key === "Escape") {
        setMenu(null);
        setMenuOpen(false);
        return;
      }
      if (editing) return;
      if (e.key === "/" && !menuOpen && tab === "works") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, tab]);

  useEffect(() => {
    if (renamingId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingId]);

  useEffect(() => {
    if (!renameModalCanvas) return;
    const timer = window.setTimeout(() => {
      renameModalInputRef.current?.focus();
      renameModalInputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [renameModalCanvas]);

  const switchTab = useCallback((next: HomeTab) => {
    setTab(next);
    setSettingsModal(null);
    setQuery("");
    setMenuOpen(false);
    setHotSelectOpen(false);
    tabbarMinimizedRef.current = false;
    setTabbarMinimized(false);
    lastScrollTopRef.current = 0;
    window.setTimeout(() => {
      scrollRef.current?.scrollTo({ top: 0 });
    }, 0);
  }, []);

  const startMuseLogin = useCallback(() => {
    if (museBusy) return;
    setMuseBusy(true);
    openMuseLogin();
    // Android/Electron sheets detect the login themselves and call
    // window.__museAuthChanged; web falls back to polling.
    window.setTimeout(() => {
      refreshMuse();
      setMuseBusy(false);
    }, 2000);
  }, [museBusy, refreshMuse]);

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

  // v0.14.3 — 2×2 tile: 短剧工作室 → create a canvas and land on its StudioPanel.
  const openStudioFromHome = useCallback(async () => {
    if (tileBusy) return;
    setTileBusy("studio");
    setActionError("");
    try {
      const res = await api.createCanvas({ title: "短剧工作室 · 新短剧" });
      onOpenCanvas(res.canvas, { openStudio: true });
    } catch (e) {
      setActionError(e instanceof Error ? `打开短剧工作室失败：${e.message}` : "打开短剧工作室失败，再试一次。");
      setTileBusy(null);
    }
  }, [onOpenCanvas, tileBusy]);

  // v0.14.3 — 2×2 tile: 热舞 · 锁脸 → canvas pre-wired with dance-video-ref2v +
  // local-face-lock prompt starter (image 锁脸参考 → Muse Video 2 ref2v).
  const openDanceLockFromHome = useCallback(async () => {
    if (tileBusy) return;
    setTileBusy("dance");
    setActionError("");
    try {
      const created = await api.createCanvas({ title: "热舞 · 锁脸" });
      const imagePrompt = [
        "锁脸定妆参考图（正面 / 半侧脸，淡妆，正脸或半侧脸）：严格保持参考图中人物的脸型、五官和长相一致，是同一个人；",
        "9:16 竖屏全身 / 半身定妆照，干净背景，单侧柔和主光 5600K，真实皮肤纹理，发丝清晰，手部解剖结构精准，手指形态自然不畸形。",
      ].join("");
      const videoPrompt = [
        DANCE_LOCK_STARTER,
        "",
        "【生成】固定机位全身全身热舞，头顶与脚底完整入画不裁脚，实时 1 倍速无慢放；曲风与实测 BPM 的节拍贴合动作；角色始终同一人。",
      ].join("\n");
      const brief = makeHomeCanvasNode("text", "热舞 · 锁脸 提示词", DANCE_LOCK_STARTER, 0, {
        x: 0,
        y: -180,
        aspect: "9:16",
        genKind: "text",
        genModel: "Muse 文本",
      });
      const refImg = makeHomeCanvasNode("image", "舞者参考图（锁脸）", imagePrompt, 1, {
        x: 0,
        y: 0,
        aspect: "9:16",
        genKind: "image",
        genModel: "muse-image-2.0",
      });
      const video = makeHomeCanvasNode("video", "热舞视频 · 锁脸 ref2v", videoPrompt, 2, {
        x: 460,
        y: 0,
        aspect: "9:16",
        duration: 10,
        resolution: "720p",
        genKind: "video",
        genModel: "muse-video-2.0",
      });
      const nodes: CanvasNodeDoc[] = [brief, refImg, video];
      const edges = [{ id: homeUid(), from: refImg.id, to: video.id, kind: "" as const }];
      await api.saveCanvas({
        canvasId: created.canvas.id,
        version: 2,
        title: "热舞 · 锁脸",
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
      onOpenCanvas({ ...created.canvas, title: "热舞 · 锁脸", nodeCount: nodes.length, edgeCount: edges.length });
    } catch (e) {
      setActionError(e instanceof Error ? `创建热舞·锁脸画布失败：${e.message}` : "创建热舞·锁脸画布失败，再试一次。");
      setTileBusy(null);
    }
  }, [onOpenCanvas, tileBusy]);

  // v0.14.3 — 视频复刻 modal「自动搭到新画布」: save the wired 首帧 → 复刻
  // 节点链 and enter the canvas.
  const buildReplicaFromHome = useCallback(
    async (payload: ReplicaBuildPayload) => {
      const specs = buildReplicaNodeSpecs(payload);
      const created = await api.createCanvas({ title: payload.title });
      const nodes: CanvasNodeDoc[] = specs.nodes.map((spec, i) =>
        makeHomeCanvasNode(spec.kind, spec.title, spec.content, i, {
          x: i * 420,
          y: spec.kind === "video" ? 0 : -180,
          aspect: spec.aspect,
          duration: spec.duration,
          resolution: spec.resolution,
          status: spec.status,
          mediaUrl: spec.mediaUrl,
          referenceVideo: spec.referenceVideo,
          genKind: spec.genKind,
          genModel: spec.genModel,
        }),
      );
      const edges = specs.edges
        .map(([from, to]) => {
          const a = nodes[from];
          const b = nodes[to];
          return a && b ? { id: homeUid(), from: a.id, to: b.id, kind: "" as const } : null;
        })
        .filter((e): e is { id: string; from: string; to: string; kind: "" } => e !== null);
      await api.saveCanvas({
        canvasId: created.canvas.id,
        version: 2,
        title: payload.title,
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
      onOpenCanvas({ ...created.canvas, title: payload.title, nodeCount: nodes.length, edgeCount: edges.length });
    },
    [onOpenCanvas],
  );

  const openLibrarySkill = useCallback(async (item: ShutingSkill) => {
    setLibrarySkill(item);
    setLibraryMd("");
    setLibraryMdError("");
    setLibraryMdState("loading");
    const cacheKey = `${SHUTING_MD_CACHE_PREFIX}${item.dir}`;
    try {
      const cached = localStorage.getItem(cacheKey);
      if (cached && cached.trim()) {
        setLibraryMd(cached);
        setLibraryMdState("ready");
        return;
      }
    } catch {
      /* storage unavailable */
    }
    try {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 12000);
      const res = await fetch(`${SHUTING_RAW_BASE}${item.dir}/SKILL.md`, {
        signal: ctrl.signal,
        cache: "no-store",
      });
      window.clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (!text.trim() || /^404: Not Found/i.test(text.trim())) throw new Error("SKILL.md 不存在");
      setLibraryMd(text);
      setLibraryMdState("ready");
      try {
        localStorage.setItem(cacheKey, text.slice(0, 180000));
      } catch {
        /* ignore quota */
      }
    } catch (e) {
      const offline = typeof navigator !== "undefined" && navigator.onLine === false;
      setLibraryMdError(
        offline
          ? "当前离线：联网后重新点开会拉取真实 SKILL.md（已保留技能简介）。"
          : `暂时没拉到 SKILL.md（${e instanceof Error ? e.message : "网络错误"}），可稍后重试或直接套用简介里的技能。`,
      );
      setLibraryMdState("error");
    }
  }, []);

  const applyLibrarySkill = useCallback(async () => {
    const item = librarySkill;
    if (!item || skillApplyBusy) return;
    setSkillApplyBusy(true);
    try {
      const created = await api.createCanvas({ title: item.name.slice(0, 30) || "技能" });
      const content = [
        `/${item.name}`,
        "",
        `【技能】${item.name} · ${item.category}`,
        item.desc,
        "",
        libraryMd || "（线上 SKILL.md 未读取：联网后重新打开详情可加载全文）",
      ].join("\n").slice(0, 19500);
      const node = makeHomeCanvasNode("text", `技能 · ${item.name}`, content, 0, {
        x: 0,
        y: 0,
        aspect: aspect,
        genKind: "text",
        genModel: "Muse 文本",
      });
      await api.saveCanvas({
        canvasId: created.canvas.id,
        version: 2,
        title: item.name.slice(0, 30) || "技能",
        nodes: [node],
        edges: [],
        groups: [],
        templates: [],
        history: [],
        viewport: { x: 0, y: 0, k: 0 },
        baseNodeIds: [],
        baseEdgeIds: [],
        publishQueue: [],
        basePublishIds: [],
      });
      setLibrarySkill(null);
      onOpenCanvas({ ...created.canvas, nodeCount: 1, edgeCount: 0 });
    } catch (e) {
      setLibraryMdError(e instanceof Error ? `套用到画布失败：${e.message}` : "套用到画布失败，再试一次。");
    } finally {
      setSkillApplyBusy(false);
    }
  }, [aspect, skillApplyBusy, libraryMd, librarySkill, onOpenCanvas]);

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
        setCanvases((list) => {
          const next = list
            ? list
                .map((item) => (item.id === canvas.id ? res.canvas : item))
                .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            : list;
          if (next) writeHomeCache(next);
          return next;
        });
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

  const openRenameModal = useCallback((canvas: CanvasSummary) => {
    setRenameModalCanvas(canvas);
    setRenameValue(canvas.title);
    setRenameError("");
  }, []);

  const saveRenameModal = useCallback(async () => {
    if (!renameModalCanvas || renameBusy) return;
    const title = renameValue.trim();
    if (!title) {
      setRenameError("画布名不能为空，写一个名字再保存。");
      renameModalInputRef.current?.focus();
      return;
    }
    if (title === renameModalCanvas.title) {
      setRenameModalCanvas(null);
      return;
    }
    setRenameBusy(true);
    setRenameError("");
    try {
      const res = await api.renameCanvas({ canvasId: renameModalCanvas.id, title });
      setCanvases((list) => {
        const next = list
          ? list
              .map((item) => (item.id === renameModalCanvas.id ? res.canvas : item))
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          : list;
        if (next) writeHomeCache(next);
        return next;
      });
      setRenameModalCanvas(null);
    } catch (e) {
      setRenameError(
        e instanceof Error ? `改名失败：${e.message}` : "改名失败，再试一次。",
      );
    } finally {
      setRenameBusy(false);
    }
  }, [renameBusy, renameModalCanvas, renameValue]);

  const confirmDelete = useCallback(async () => {
    if (!deleting || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError("");
    try {
      await api.deleteCanvas({ canvasId: deleting.id });
      setCanvases((list) => {
        const next = list ? list.filter((item) => item.id !== deleting.id) : list;
        if (next) writeHomeCache(next);
        return next;
      });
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

  const batchDeleteManaged = useCallback(async () => {
    if (!manageSelected.length || manageBusy) return;
    setManageBusy(true); setManageError("");
    const failed: string[] = []; const done: string[] = [];
    for (const id of manageSelected) {
      try { await api.deleteCanvas({ canvasId: id }); done.push(id); }
      catch { failed.push(id); }
    }
    if (done.length) setCanvases((list) => { const next = list ? list.filter((i) => !done.includes(i.id)) : list; if (next) writeHomeCache(next); return next; });
    setManageSelected(failed); setManageConfirm(false); setManageBusy(false);
    if (failed.length) setManageError(`有 ${failed.length} 张没删掉，已保留选中，可重试。`);
    else setManageOpen(false);
  }, [manageBusy, manageSelected]);

  // 画布库导入导出备份： whole-library backup download + restore
  // as new canvases (never overwrites), per-canvas export too.
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryNote, setLibraryNote] = useState("");
  const libraryFileRef = useRef<HTMLInputElement | null>(null);

  const downloadJson = useCallback((filename: string, payload: unknown) => {
    // v0.12.0: Android APK — hand the JSON backup to the native MediaStore
    // saver (blob: anchors do not download inside Android WebView).
    try {
      const text = JSON.stringify(payload, null, 2);
      if (window.MuseAndroid?.saveTextFile) {
        window.MuseAndroid.saveTextFile(filename, text, "application/json");
        return;
      }
    } catch {
      /* fall back to the browser download below */
    }
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  }, []);

  const exportLibrary = useCallback(
    async (canvas?: CanvasSummary) => {
      if (libraryBusy) return;
      setLibraryBusy(true);
      setLibraryNote("");
      try {
        const res = await api.exportCanvasLibrary(
          canvas ? { canvasIds: [canvas.id] } : {},
        );
        downloadJson(
          canvas
            ? `${canvas.title}-画布备份.json`
            : `Muse无限画布-画布库备份-${res.canvasCount}张.json`,
          {
            app: "muse-canvas",
            kind: "canvas-library-backup",
            version: 1,
            exportedAt: res.exportedAt,
            canvasCount: res.canvasCount,
            totalNodes: res.totalNodes,
            totalEdges: res.totalEdges,
            canvases: res.canvases,
            readme:
              "画布库备份：在主页「作品」里点「导入备份」选这个文件恢复（导入为新画布，不覆盖现有）。媒体文件在空间链接里，文档内含链接。",
          },
        );
        setLibraryNote(
          `已导出 ${res.canvasCount} 张画布（${res.totalNodes} 个节点、${res.totalEdges} 条连线）`,
        );
      } catch (e) {
        setLibraryNote(
          e instanceof Error ? `导出失败：${e.message}` : "导出失败，再试一次。",
        );
      } finally {
        setLibraryBusy(false);
      }
    },
    [downloadJson, libraryBusy],
  );

  const importLibrary = useCallback(
    async (file: File) => {
      if (libraryBusy) return;
      setLibraryBusy(true);
      setLibraryNote("");
      try {
        const parsed: unknown = JSON.parse(await file.text());
        const raw =
          parsed && typeof parsed === "object"
            ? (parsed as Record<string, unknown>)
            : {};
        // Accept: library backup {canvases:[{title,data}]}, a single
        // canvas data package {canvas:{...}}, or a bare canvas doc.
        let entries: Array<{ title: string; data: unknown }> = [];
        if (Array.isArray(raw.canvases)) {
          entries = (raw.canvases as Array<Record<string, unknown>>)
            .filter((c) => c && typeof c === "object" && c.data)
            .map((c) => ({
              title: typeof c.title === "string" ? c.title : "",
              data: c.data,
            }));
        } else if (raw.canvas && typeof raw.canvas === "object") {
          entries = [
            {
              title: typeof raw.title === "string" ? raw.title : "",
              data: {
                version: 2,
                viewport: { x: 0, y: 0, k: 0 },
                ...(raw.canvas as Record<string, unknown>),
              },
            },
          ];
        } else if (Array.isArray(raw.nodes)) {
          entries = [
            {
              title: typeof raw.title === "string" ? raw.title : "",
              data: { version: 2, viewport: { x: 0, y: 0, k: 0 }, ...raw },
            },
          ];
        }
        if (!entries.length) {
          setLibraryNote("导入失败：不是画布库备份文件（没找到画布数据）。");
          return;
        }
        // Old/hand-made backups may miss node fields the schema
        // requires; fill honest defaults before sending.
        entries = entries.map((entry) => {
          const data = { ...(entry.data as Record<string, unknown>) };
          if (Array.isArray(data.nodes)) {
            data.nodes = (data.nodes as Array<Record<string, unknown>>).map(
              (n) => ({
                mediaUrl: "",
                posterUrl: "",
                thumbUrl: "",
                status: "draft",
                ...n,
              }),
            );
          }
          if (Array.isArray(data.edges)) {
            data.edges = (data.edges as Array<Record<string, unknown>>).map(
              (e) => ({ kind: "", ...e }),
            );
          }
          return { ...entry, data };
        });
        const res = await api.importCanvasLibrary({
          canvases: entries.slice(0, 50) as never,
        });
        setLibraryNote(
          `已导入 ${res.imported.length} 张画布（${res.totalNodes} 个节点、${res.totalEdges} 条连线），在「我的作品」里打开`,
        );
        setWorksTab("mine");
        setTab("works");
        void load();
      } catch (e) {
        setLibraryNote(
          e instanceof Error ? `导入失败：${e.message}` : "导入失败，文件读不出来。",
        );
      } finally {
        setLibraryBusy(false);
      }
    },
    [libraryBusy, load],
  );

  const openMine = useCallback(
    (canvas: CanvasSummary, opts?: { openPublish?: boolean; agentSessionId?: string }) => {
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
          scale: 1,
          refSemantics: {
            product: true,
            person: true,
            scene: true,
            composition: true,
            action: true,
            weights: { product: 100, person: 100, scene: 80, composition: 80, action: 80 },
          },
          versions: [],
        }));
        const clipIds = nodes
          .filter((n) => n.type === "video" || n.type === "audio")
          .map((n) => n.id);
        for (const node of nodes) {
          if (node.type === "sequence") node.sequenceIds = clipIds;
        }
        const edges: { id: string; from: string; to: string; kind: "" }[] = [];
        for (let i = 0; i + 1 < nodes.length; i++) {
          const from = nodes[i];
          const to = nodes[i + 1];
          if (from && to) edges.push({ id: uid(), from: from.id, to: to.id, kind: "" });
        }
        for (const target of nodes.filter(
          (n) => n.type === "sequence" || n.type === "compose",
        )) {
          for (const clipId of clipIds) {
            if (
              clipId !== target.id &&
              !edges.some((e) => e.from === clipId && e.to === target.id)
            ) {
              edges.push({ id: uid(), from: clipId, to: target.id, kind: "" });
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
        onOpenCanvas({ ...created.canvas, nodeCount: nodes.length, edgeCount: edges.length });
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

  const sortedCanvases = useMemo<CanvasSummary[]>(
    () =>
      [...(canvases ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [canvases],
  );

  const filteredMine = useMemo<CanvasSummary[]>(() => {
    const q = query.trim().toLowerCase();
    return sortedCanvases.filter(
      (c) => !q || c.title.toLowerCase().includes(q),
    );
  }, [sortedCanvases, query]);

  const filteredExamples = useMemo<PlazaExample[]>(() => {
    const q = query.trim().toLowerCase();
    return PLAZA_EXAMPLES.filter(
      (e) =>
        !q ||
        e.title.toLowerCase().includes(q) ||
        e.desc.toLowerCase().includes(q) ||
        e.category.includes(q),
    );
  }, [query]);

  // 创作精选 (v0.11.4): ONLY video & image prompt cards — skill/workflow
  // templates are filtered separately (filteredSkillTemplates) and never mixed
  // into 创作精选. Category pills are 全部 / 视频 / 图片.
  const filteredPicks = useMemo<PromptPick[]>(() => {
    const q = query.trim().toLowerCase();
    return CREATION_PROMPTS.filter((pick) => {
      if (promptCategory !== "全部" && pick.category !== promptCategory) return false;
      if (
        q &&
        !pick.title.toLowerCase().includes(q) &&
        !pick.subtitle.toLowerCase().includes(q) &&
        !pick.tags.some((t) => t.toLowerCase().includes(q)) &&
        !(pick.authorHandle ?? "").toLowerCase().includes(q) &&
        !(pick.sourceLabel ?? "").toLowerCase().includes(q) &&
        !pick.prompt.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [query, promptCategory]);

  // 技能模板 (separated from 创作精选): skill/workflow templates with their
  // own categories (短剧 / 口播 / 动画 / 电商 / 科普 / 影视).
  const filteredSkillTemplates = useMemo<FeaturedSkill[]>(() => {
    const q = query.trim().toLowerCase();
    return FEATURED_SKILLS.filter((item) => {
      if (skillCategory !== "全部" && item.category !== skillCategory) return false;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.desc.toLowerCase().includes(q) &&
        !item.tags.some((t) => t.toLowerCase().includes(q))
      ) {
        return false;
      }
      return true;
    });
  }, [query, skillCategory]);

  const libraryCategories = useMemo(
    () => ["全部", ...Array.from(new Set(SHUTING_SKILLS.map((item) => item.category)))],
    [],
  );

  const filteredLibrary = useMemo<ShutingSkill[]>(() => {
    const q = query.trim().toLowerCase();
    return SHUTING_SKILLS.filter((item) => {
      if (libraryCategory !== "全部" && item.category !== libraryCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.dir.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [libraryCategory, query]);

  const featuredSkill = FEATURED_SKILLS.find((s) => s.name === skill);

  const pickSkill = useCallback(
    (item: FeaturedSkill) => {
      setSkill(item.name);
      setMenu(null);
      setComposerError("");
      setComposerOpen(true);
      setPrompt((cur) => (cur.trim() ? cur : item.example));
      setTab("home");
      window.setTimeout(() => {
        document
          .getElementById("home-composer")
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
        promptRef.current?.focus();
      }, 180);
    },
    [],
  );

  const loadXPrompt = useCallback((xp: PromptPick) => {
    setPrompt(xp.prompt);
    setSkill("");
    setMenu(null);
    setComposerError("");
    setComposerOpen(true);
    setXPrompt(null);
    setTab("home");
    window.setTimeout(() => {
      document
        .getElementById("home-composer")
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      promptRef.current?.focus();
    }, 200);
  }, []);

  const addFiles = useCallback((picked: File[]) => {
    const media = picked.filter((f) => /^(image|video|audio)\//.test(f.type));
    if (!media.length) {
      setComposerError("只能上传图片、视频或音频作参考素材。");
      return;
    }
    const tooBig = media.find((f) => f.size > 18 * 1024 * 1024);
    if (tooBig) {
      setComposerError(`「${tooBig.name}」超过 18MB，换个小一点的文件。`);
      return;
    }
    setComposerError("");
    setFiles((list) => [...list, ...media].slice(0, 8));
  }, []);

  // 创作台发送：新建画布 → 上传参考素材 → sendAgentMessage 全自动
  // → 进画布并打开 Agent 面板看它建节点生成。输入不丢：失败留在
  // 首页报错，画布已建好也会出现在「我的作品」里。
  const sendComposer = useCallback(async () => {
    const text = prompt.trim();
    if (sending) return;
    if (!text && !files.length) {
      setComposerError("先写一句话想法，或点一张精选技能卡，再发送。");
      setComposerOpen(true);
      window.setTimeout(() => promptRef.current?.focus(), 60);
      return;
    }
    // 离线本地模式（独立版未配置后端地址且未登录 Muse.ai）：AI 自动建画布
    // 需要后端或 Muse.ai，不白建一张空画布，直接给出能照着操作的提示。
    if (isLocalStandaloneMode()) {
      setComposerOpen(true);
      setComposerError(localOfflineMessage("AI 自动建画布 / 全自动生成"));
      return;
    }
    setSending(true);
    setComposerError("");
    try {
      const title =
        (text.replace(/\s+/g, " ").slice(0, 24) || skill || "新创作").trim() ||
        "新创作";
      const created = await api.createCanvas({ title });
      const attachments: Array<{
        name: string;
        type: string;
        url: string;
        nodeId: null;
      }> = [];
      for (const file of files) {
        const { dataBase64, mimeType } = await fileToBase64(file);
        const res = await api.uploadMedia({
          dataBase64,
          mimeType,
          filename: file.name,
        });
        attachments.push({
          name: file.name,
          type: mimeType,
          url: res.url,
          nodeId: null,
        });
      }
      const content = skill
        ? `/${skill} ${text || featuredSkill?.example || "按这个技能开始创作"}`
        : text || "根据我上传的参考素材开始创作，先盘点素材再规划成片。";
      const res = await api.sendAgentMessage({
        canvasId: created.canvas.id,
        sessionId: null,
        content,
        skillName: skill,
        skillTemplate: "",
        settings: {
          mode: "fullauto",
          mediaKind: "video",
          aspect,
          voice: voice === "智能音色" ? "" : voice,
        },
        attachments,
        references: [],
      });
      onOpenCanvas(created.canvas, { agentSessionId: res.sessionId });
    } catch (e) {
      setComposerOpen(true);
      setComposerError(
        e instanceof Error
          ? `发送失败：${e.message}。输入还在，检查网络再点发送。`
          : "发送失败，输入还在，再点一次发送。",
      );
      setSending(false);
    }
  }, [aspect, featuredSkill, files, onOpenCanvas, prompt, sending, skill, voice]);

  const detailCanvas =
    detail?.kind === "mine"
      ? (canvases?.find((c) => c.id === detail.canvas.id) ?? detail.canvas)
      : null;

  /* ---------------- shared pieces ---------------- */

  const composerErrorBlock = composerError ? (
    <div
      role="alert"
      className="mx-1 mt-2 rounded-2xl border border-rose-300/25 bg-rose-500/10 px-3.5 py-2.5 text-[13px] leading-relaxed text-rose-100"
    >
      <p>{composerError}</p>
      {!muse.loggedIn && (
        <button
          type="button"
          aria-label="登录 Muse.ai 后直接生成"
          disabled={museBusy}
          onClick={() => {
            setMuseBusy(true);
            openMuseLogin();
            window.setTimeout(() => {
              refreshMuse();
              setMuseBusy(false);
            }, 2000);
          }}
          className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-cyan-300 px-3.5 text-[13px] font-bold text-black disabled:opacity-60"
        >
          <MuseCloudIcon size={15} />
          {museBusy ? "正在打开登录…" : "登录 Muse.ai"}
        </button>
      )}
    </div>
  ) : null;

  const dataSourceLabel = getConfiguredBackendBase()
    ? "自定义后端"
    : muse.loggedIn && muse.spaceAccess
      ? "Muse 空间"
      : muse.loggedIn
        ? "Muse 直连"
        : "本机离线";

  /* ---------------- prompt cards (创作精选: video + image prompts) ---------------- */

  const renderPickCard = (xp: PromptPick) => (
    <button
      key={xp.id}
      type="button"
      aria-label={`查看提示词：${xp.title}`}
      onClick={() => {
        setXCopied(false);
        setXNeedsUnmute(false);
        setXPrompt(xp);
      }}
      className="lg-card home-media group relative block w-full overflow-hidden rounded-[22px] text-left transition active:scale-[0.98]"
      style={{ aspectRatio: "3 / 4" }}
    >
      <img
        src={xp.cover}
        alt={xp.coverAlt}
        loading="lazy"
        decoding="async"
        onError={(e) => {
          e.currentTarget.style.visibility = "hidden";
        }}
        className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
      />
      <span className="absolute inset-x-0 bottom-0 h-[72%] bg-gradient-to-t from-black via-black/60 to-transparent" />
      <span className="absolute left-2.5 top-2.5 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-semibold leading-none text-white/85">
        {xp.kind === "video" ? "视频提示词" : "图片提示词"}
      </span>
      {xp.video && (
        <span className="glass absolute right-2.5 top-2.5 grid h-8 w-8 place-items-center rounded-full text-white shadow-[0_6px_18px_rgba(0,0,0,0.45)]">
          <IconPlay size={14} />
        </span>
      )}
      <span className="absolute inset-x-0 bottom-0 flex flex-col gap-1 p-3.5 pb-4">
        <span className="whitespace-normal break-words text-[15px] font-bold leading-snug text-white">
          {xp.title}
        </span>
        <span className="line-clamp-2 text-[11px] leading-snug text-white/70">
          {xp.subtitle}
        </span>
      </span>
    </button>
  );

  /* ---------------- skill template cards (技能模板, separate from 创作精选) ---------------- */

  const renderSkillCard = (item: FeaturedSkill) => {
    const selected = skill === item.name;
    return (
      <button
        key={item.name}
        type="button"
        aria-label={selected ? `技能已装入输入框：${item.name}` : `用这个技能：${item.name}`}
        aria-pressed={selected}
        onClick={() => pickSkill(item)}
        className={`lg-card home-media group relative block w-full overflow-hidden rounded-[22px] text-left transition active:scale-[0.98] ${
          selected ? "glass-active ring-2 ring-cyan-300/50" : ""
        }`}
        style={{ aspectRatio: "3 / 4" }}
      >
        <img
          src={item.cover}
          alt={item.coverAlt}
          loading="lazy"
          decoding="async"
          onError={(e) => {
            e.currentTarget.style.visibility = "hidden";
          }}
          className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
        />
        <span className="absolute inset-x-0 bottom-0 h-[72%] bg-gradient-to-t from-black via-black/62 to-transparent" />
        <span className="absolute left-2.5 top-2.5 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-semibold leading-none text-white/85">
          技能模板 · {item.category}
        </span>
        {selected && (
          <span className="absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full bg-cyan-300 text-black">
            <IconCheck size={14} />
          </span>
        )}
        <span className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 p-3">
          <span className="whitespace-normal break-words text-[15px] font-bold leading-snug text-white">
            {item.name}
          </span>
          <span className="flex flex-wrap items-center gap-1.5 text-[11px] leading-none text-white/70">
            <span className="rounded-full bg-white/15 px-2 py-1 font-medium text-white">
              {item.duration} · {item.spec}
            </span>
            <span className="line-clamp-1 min-w-0">{item.tags.join(" · ")}</span>
          </span>
        </span>
      </button>
    );
  };

  const promptCategoryPills = (
    <div className="lg-chip-scroll no-scrollbar" role="tablist" aria-label="提示词分类">
      <GlassSegmented
        kind="tabs"
        value={promptCategory}
        onValueChange={(v) => setPromptCategory(v)}
        aria-label="提示词分类"
        className="seg-glass"
      >
        {PROMPT_CATEGORIES.map((cat) => (
          <GlassSegmentedItem key={cat} value={cat}>
            {cat}
          </GlassSegmentedItem>
        ))}
      </GlassSegmented>
    </div>
  );

  const skillCategoryPills = (
    <div className="lg-chip-scroll no-scrollbar" role="tablist" aria-label="技能模板分类">
      <GlassSegmented
        kind="tabs"
        value={skillCategory}
        onValueChange={(v) => setSkillCategory(v)}
        aria-label="技能模板分类"
        className="seg-glass"
      >
        {SKILL_CATEGORIES.map((cat) => (
          <GlassSegmentedItem key={cat} value={cat}>
            {cat}
          </GlassSegmentedItem>
        ))}
      </GlassSegmented>
    </div>
  );

  /* ---------------- mine / example cards ---------------- */

  const renderMineCard = (canvas: CanvasSummary) => (
    <article
      key={canvas.id}
      className="overflow-hidden rounded-[22px] border border-white/[0.08] bg-white/[0.045] shadow-[0_6px_20px_rgba(15,76,129,0.10)]"
      aria-label={`我的作品：${canvas.title}`}
    >
      <button
        type="button"
        aria-label={`打开画布：${canvas.title}，${canvas.nodeCount} 个节点`}
        onClick={() => openMine(canvas)}
        className="home-media group relative block aspect-[4/3] w-full text-left"
      >
        <span className="relative block h-full w-full overflow-hidden bg-[#12141a]">
          {canvas.thumbnailUrl ? (
            <MediaImg
              src={canvas.thumbnailUrl}
              alt={`${canvas.title} 封面`}
              loading="lazy"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <>
              {/* v0.11.4: empty-canvas placeholder — a compact + badge pinned
                  to the top, no duplicate「空白画布」text colliding with the
                  bottom title/stats block. */}
              <span
                className="absolute inset-0"
                aria-hidden="true"
                style={{
                  backgroundImage:
                    "radial-gradient(circle, rgba(148,197,255,0.16) 1px, transparent 1.2px)",
                  backgroundSize: "22px 22px",
                }}
              />
              <span
                className="absolute inset-x-0 top-2.5 flex justify-center text-cyan-300/80"
                aria-hidden="true"
              >
                <span className="grid h-9 w-9 place-items-center rounded-full border border-cyan-300/25 bg-cyan-300/10">
                  {canvas.nodeCount === 0 ? <IconPlus size={19} /> : <IconCanvasTab size={19} />}
                </span>
              </span>
            </>
          )}
          <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent p-2.5 pt-7">
            <span className="block whitespace-normal break-words text-[13.5px] font-bold leading-snug text-white">
              {canvas.title}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10.5px] leading-tight text-white/65">
              <span className="whitespace-nowrap">
                {canvas.nodeCount} 节点 · {canvas.edgeCount ?? 0} 连线
              </span>
              <span className="whitespace-nowrap">{formatUpdated(canvas.updatedAt)}</span>
            </span>
          </span>
          {canvas.publishPendingCount > 0 && (
            <span className="absolute left-2.5 top-2.5 rounded-full bg-rose-400 px-2.5 py-1 text-[10px] font-bold leading-none text-black">
              待发布 {canvas.publishPendingCount}
            </span>
          )}
          {openingId === canvas.id && (
            <span className="absolute inset-0 grid place-items-center bg-black/60 text-sm font-semibold text-white">
              正在打开…
            </span>
          )}
        </span>
      </button>
      <div className="p-2.5">
        {renamingId === canvas.id ? (
          <div>
            <div className="flex items-center gap-1.5">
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
                className="min-h-10 min-w-0 flex-1 rounded-full border border-cyan-300/50 bg-black/40 px-3.5 text-sm text-white outline-none focus:border-cyan-300"
              />
              <button
                type="button"
                aria-label={`保存画布名称：${canvas.title}`}
                disabled={renameBusy}
                onClick={() => void saveRename(canvas)}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-cyan-300 text-black disabled:opacity-60"
              >
                <IconCheck size={16} />
              </button>
              <button
                type="button"
                aria-label="取消改名"
                disabled={renameBusy}
                onClick={() => setRenamingId(null)}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/10 text-white/65 disabled:opacity-60"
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
          /* v0.11.4: 打开画布 is always a full-width single-line pill on its
             own row; the 4 compact round action buttons sit evenly below it
             so the label can never be squeezed into a vertical column. */
          <div className="flex flex-col gap-2">
            <button
              type="button"
              aria-label={`进入画布：${canvas.title}`}
              onClick={() => openMine(canvas)}
              style={{ whiteSpace: "nowrap" }}
              className="flex min-h-10 w-full items-center justify-center whitespace-nowrap rounded-full bg-gradient-to-r from-[#33A8FF] to-[#0F7AF5] px-3 text-[13px] font-bold text-white transition active:scale-[0.98]"
            >
              打开画布
            </button>
            <div className="grid grid-cols-4 gap-1.5">
              <button
                type="button"
                aria-label={`查看制作过程：${canvas.title}`}
                title="预览制作过程"
                onClick={() => {
                  bumpView(`mine-${canvas.id}`);
                  setDetail({ kind: "mine", canvas });
                }}
                className="grid h-9 w-full place-items-center rounded-full border border-white/10 text-white/70 transition hover:bg-white/10"
              >
                <IconEye size={15} />
              </button>
              <button
                type="button"
                aria-label={`重命名画布：${canvas.title}`}
                title="重命名"
                onClick={() => startRename(canvas)}
                className="grid h-9 w-full place-items-center rounded-full border border-white/10 text-white/70 transition hover:bg-white/10"
              >
                <IconPencil size={15} />
              </button>
              <button
                type="button"
                aria-label={`导出画布备份：${canvas.title}`}
                title="导出这张画布的备份 JSON"
                disabled={libraryBusy}
                onClick={() => void exportLibrary(canvas)}
                className="grid h-9 w-full place-items-center rounded-full border border-white/10 text-white/70 transition hover:bg-white/10 disabled:opacity-50"
              >
                <IconDownload size={15} />
              </button>
              <button
                type="button"
                aria-label={`删除画布：${canvas.title}`}
                title="删除"
                onClick={() => {
                  setDeleting(canvas);
                  setDeleteError("");
                }}
                className="grid h-9 w-full place-items-center rounded-full border border-white/10 text-white/70 transition hover:bg-rose-500/20 hover:text-rose-200"
              >
                <IconTrash size={15} />
              </button>
            </div>
          </div>
        )}
      </div>
    </article>
  );

  const renderExampleCard = (example: PlazaExample) => (
    <article
      key={example.id}
      className="overflow-hidden rounded-[22px] border border-white/[0.08] bg-white/[0.045] shadow-[0_6px_20px_rgba(15,76,129,0.10)]"
      aria-label={`推荐案例：${example.title}`}
    >
      <button
        type="button"
        aria-label={`查看制作过程：${example.title}（推荐案例）`}
        onClick={() => {
          bumpView(example.id);
          setApplyError("");
          setDetail({ kind: "example", example });
        }}
        className="home-media group relative block aspect-[3/4] w-full text-left"
      >
        <span className="relative block h-full w-full overflow-hidden bg-[#12141a]">
          <img
            src={example.cover}
            alt={example.coverAlt}
            loading="lazy"
            decoding="async"
            onError={(e) => {
              e.currentTarget.style.visibility = "hidden";
            }}
            className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.04]"
          />
          <span className="absolute inset-x-0 bottom-0 h-[72%] bg-gradient-to-t from-black via-black/60 to-transparent" />
          <span className="absolute left-2.5 top-2.5 rounded-full bg-black/55 px-2.5 py-1 text-[10px] font-medium leading-none text-amber-200">
            {example.category}
          </span>
          <span className="absolute inset-x-0 bottom-0 flex flex-col gap-1.5 p-3">
            <span className="whitespace-normal break-words text-[15px] font-bold leading-snug text-white">
              {example.title}
            </span>
            <span className="flex flex-wrap items-center gap-1.5 text-[11px] leading-none text-white/70">
              <span className="rounded-full bg-white/15 px-2 py-1 font-medium text-white">
                {example.plan.length} 节点
              </span>
              <span className="flex items-center gap-1">
                <IconEye size={12} /> {views[example.id] ?? 0}
              </span>
            </span>
          </span>
        </span>
      </button>
      <div className="flex items-center gap-1.5 p-2.5">
        <button
          type="button"
          aria-label={`做同款新建画布：${example.title}`}
          disabled={applyingId !== null}
          onClick={() => void applyExample(example)}
          className="min-h-10 flex-1 rounded-full bg-gradient-to-r from-[#33A8FF] to-[#0F7AF5] px-3 text-[13px] font-bold text-white transition active:scale-[0.98] disabled:opacity-60"
        >
          {applyingId === example.id ? "正在建同款…" : "做同款"}
        </button>
        <button
          type="button"
          aria-label={`查看制作：${example.title}`}
          onClick={() => {
            bumpView(example.id);
            setApplyError("");
            setDetail({ kind: "example", example });
          }}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/10 text-white/70 transition hover:bg-white/10"
        >
          <IconPlay size={15} />
        </button>
      </div>
    </article>
  );

  /* ---------------- views ---------------- */

  const renderHomeView = () => (
    <>
      {/* v0.14.3 compact merged hero: one sleek input card + 空白画布 / 发送生成
          action row right inside the same glass card + quick starter chips. */}
      <section
        className="lg-card home-hero-compact mt-3 box-border w-full overflow-hidden"
        data-liquid-glass="hero"
        aria-label="一句话创作"
      >
        <div className="home-hero-input box-border w-full rounded-[22px] p-[8px]">
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*,audio/*"
            multiple
            aria-label="选择参考素材文件"
            className="hidden"
            onChange={(e) => {
              addFiles(e.target.files ? Array.from(e.target.files) : []);
              e.target.value = "";
            }}
          />
          {!composerOpen ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendComposer();
              }}
              className="flex flex-col gap-2"
            >
              <div className="flex min-h-11 items-center gap-2 pl-2 pr-0.5">
                <span className="shrink-0 text-[#FF7AC6]">
                  <IconSparkles size={16} />
                </span>
                <input
                  ref={quickInputRef}
                  aria-label="一句话快速创作"
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="说一句话直接生成，或传图/视频…"
                  className="h-10 w-full min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap bg-transparent text-[13px] text-white outline-none placeholder:text-white/45"
                />
              </div>
              {files.length > 0 && (
                <ul className="flex flex-wrap gap-1 px-1" aria-label="已选参考素材">
                  {files.map((file, i) => (
                    <li
                      key={`${file.name}-${i}`}
                      className="flex max-w-[190px] items-center gap-1 rounded-full bg-[#8B84FF]/20 py-0.5 pl-2.5 pr-1 text-[10.5px] text-[#E8E5FF] ring-1 ring-[#8B84FF]/30"
                    >
                      <span className="truncate">{file.name}</span>
                      <button
                        type="button"
                        aria-label={`移除参考素材：${file.name}`}
                        onClick={() => setFiles((list) => list.filter((_, j) => j !== i))}
                        className="grid h-5 w-5 shrink-0 place-items-center rounded-full"
                      >
                        <IconX size={10} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {composerErrorBlock}
              <div className="home-hero-actions flex w-full min-w-0 items-center gap-[5px]">
                <button
                  type="button"
                  aria-label="上传参考素材（图片/视频/音频）"
                  onClick={() => fileRef.current?.click()}
                  className="relative grid h-[32px] w-[32px] shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.06] text-white/70 transition active:scale-95"
                >
                  <IconUpload size={15} />
                  {files.length > 0 && (
                    <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[#FF7AC6] px-1 text-[9px] font-bold text-black">
                      {files.length}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  aria-label="展开完整输入（技能 / 音色 / 画幅 / 上传）"
                  onClick={() => {
                    setComposerOpen(true);
                    setMenu(null);
                    window.setTimeout(() => promptRef.current?.focus(), 80);
                  }}
                  className="grid h-[32px] w-[32px] shrink-0 place-items-center rounded-full border border-white/10 bg-white/[0.06] text-white/70 transition active:scale-95"
                  title="更多：技能 / 音色 / 画幅 / 上传"
                >
                  <IconSliders size={14} />
                </button>
                <button
                  type="button"
                  aria-label="空白画布"
                  disabled={creating}
                  onClick={() => void createBlank()}
                  className="flex h-[36px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border border-white/20 bg-white/[0.08] px-[8px] text-[12px] font-semibold text-white/85 transition active:scale-[0.97] disabled:opacity-55"
                >
                  {creating ? "新建中…" : "空白画布"}
                </button>
                <button
                  type="button"
                  aria-label="发送生成"
                  disabled={sending}
                  onClick={() => void sendComposer()}
                  className="home-hero-cta ml-auto flex h-[36px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full px-[10px] text-[12.5px] font-bold transition disabled:opacity-60"
                >
                  {sending ? (
                    <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                  ) : (
                    <IconArrowUp size={15} />
                  )}
                  {sending ? "正在生成…" : "发送生成"}
                </button>
              </div>
            </form>
          ) : (
            <div className="rounded-[20px] p-1.5">
              <div className="flex items-center gap-2 px-1 pb-1.5">
                <span className="flex-1 text-[11.5px] font-semibold text-[#A9A3FF]">一句话创作 · 完整输入</span>
                <button
                  type="button"
                  aria-label="收起完整输入"
                  onClick={() => {
                    setComposerOpen(false);
                    setMenu(null);
                  }}
                  className="flex min-h-8 items-center gap-1 rounded-full px-2.5 text-[11px] text-white/60 transition hover:bg-white/10 hover:text-white"
                >
                  <IconChevronUp size={13} /> 收起
                </button>
              </div>
              {skill && (
                <div className="mb-1.5 flex items-center gap-2 px-1">
                  <span className="flex items-center gap-1.5 rounded-full bg-[#8B84FF]/20 px-2.5 py-1 text-[11.5px] font-semibold text-[#C9C5FF] ring-1 ring-[#8B84FF]/30">
                    <IconWand size={12} /> /{skill}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[10.5px] text-white/45">
                    {featuredSkill ? `${featuredSkill.output} · ${featuredSkill.duration}` : ""}
                  </span>
                  <button
                    type="button"
                    aria-label="取消已选技能"
                    onClick={() => setSkill("")}
                    className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white/55 transition hover:bg-white/10"
                  >
                    <IconX size={13} />
                  </button>
                </div>
              )}
              <label className="sr-only" htmlFor="home-prompt">
                创作想法输入框
              </label>
              <textarea
                id="home-prompt"
                ref={promptRef}
                aria-label="创作想法输入框"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void sendComposer();
                  }
                }}
                rows={3}
                placeholder={
                  featuredSkill?.placeholder ??
                  "说说你想做什么：口播、知识动画、短剧、电商套图……一句话就行"
                }
                className="min-h-[84px] w-full resize-none rounded-[16px] bg-black/25 px-2.5 py-2 text-[14px] leading-relaxed text-white outline-none placeholder:text-white/35"
              />
              {files.length > 0 && (
                <ul className="mt-1 flex flex-wrap gap-1.5 px-1" aria-label="已选参考素材">
                  {files.map((file, i) => (
                    <li
                      key={`${file.name}-${i}`}
                      className="flex max-w-[200px] items-center gap-1.5 rounded-full bg-[#8B84FF]/15 py-1 pl-3 pr-1 text-[11px] text-[#E8E5FF] ring-1 ring-[#8B84FF]/30"
                    >
                      <span className="truncate">{file.name}</span>
                      <button
                        type="button"
                        aria-label={`移除参考素材：${file.name}`}
                        onClick={() => setFiles((list) => list.filter((_, j) => j !== i))}
                        className="grid h-6 w-6 shrink-0 place-items-center rounded-full transition hover:bg-white/10"
                      >
                        <IconX size={12} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {composerErrorBlock}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  aria-label="上传参考素材（图片/视频/音频）"
                  onClick={() => fileRef.current?.click()}
                  className="flex min-h-9 items-center gap-1.5 rounded-full border border-white/12 px-3 text-[12px] text-white/75 transition hover:bg-white/10"
                >
                  <IconUpload size={14} />
                  上传
                  {files.length > 0 && (
                    <span className="rounded-full bg-[#FF7AC6] px-1.5 text-[10px] font-bold leading-4 text-black">
                      {files.length}
                    </span>
                  )}
                </button>
                <div className="relative">
                  <button
                    type="button"
                    aria-label={skill ? `已选技能：${skill}，点击更换` : "选择技能"}
                    aria-expanded={menu === "skill"}
                    onClick={() => setMenu(menu === "skill" ? null : "skill")}
                    className={`flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[12px] transition ${
                      skill
                        ? "border-[#8B84FF]/60 bg-[#8B84FF]/20 font-semibold text-[#C9C5FF]"
                        : "border-white/12 text-white/75 hover:bg-white/10"
                    }`}
                  >
                    <IconWand size={14} />
                    {skill || "技能"}
                  </button>
                  {menu === "skill" && (
                    <div
                      className="glass-strong glass-pop absolute bottom-full left-0 z-30 mb-2 max-h-[320px] w-[min(280px,calc(100vw-120px))] overflow-y-auto rounded-3xl p-2 sm:w-[280px]"
                      role="menu"
                      aria-label="精选技能菜单"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        aria-label="不用技能，自由创作"
                        onClick={() => {
                          setSkill("");
                          setMenu(null);
                          promptRef.current?.focus();
                        }}
                        className="flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 text-left text-sm text-white/75 transition hover:bg-white/10"
                      >
                        <IconSparkles size={15} />
                        不用技能，自由创作
                      </button>
                      {FEATURED_SKILLS.map((item) => (
                        <button
                          key={item.name}
                          type="button"
                          role="menuitem"
                          aria-label={`选择技能：${item.name}`}
                          onClick={() => pickSkill(item)}
                          className={`flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 text-left transition hover:bg-white/10 ${
                            skill === item.name ? "bg-[#8B84FF]/20" : ""
                          }`}
                        >
                          <img
                            src={item.cover}
                            alt=""
                            loading="lazy"
                            decoding="async"
                            className="h-9 w-12 shrink-0 rounded-lg object-cover"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold text-white">/{item.name}</span>
                            <span className="block truncate text-xs text-white/45">
                              {item.output} · {item.duration}
                            </span>
                          </span>
                          {skill === item.name && (
                            <span className="shrink-0 text-[#C9C5FF]">
                              <IconCheck size={16} />
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="relative">
                  <button
                    type="button"
                    aria-label={`配音音色：${voice}，点击更换`}
                    aria-expanded={menu === "voice"}
                    onClick={() => setMenu(menu === "voice" ? null : "voice")}
                    className="flex min-h-9 items-center gap-1.5 rounded-full border border-white/12 px-3 text-[12px] text-white/75 transition hover:bg-white/10"
                  >
                    <IconVolume size={14} />
                    {voice}
                  </button>
                  {menu === "voice" && (
                    <div
                      className="glass-strong glass-pop absolute bottom-full left-0 z-30 mb-2 w-[min(200px,calc(100vw-200px))] rounded-3xl p-2 sm:w-[200px]"
                      role="menu"
                      aria-label="配音音色菜单"
                    >
                      {VOICE_PRESETS.map((item) => (
                        <button
                          key={item}
                          type="button"
                          role="menuitem"
                          aria-label={`选择音色：${item}`}
                          onClick={() => {
                            setVoice(item);
                            setMenu(null);
                            promptRef.current?.focus();
                          }}
                          className={`flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 text-left text-sm transition hover:bg-white/10 ${
                            voice === item ? "bg-[#8B84FF]/20 font-semibold text-[#C9C5FF]" : "text-white/75"
                          }`}
                        >
                          <IconVolume size={14} />
                          <span className="flex-1">{item}</span>
                          {voice === item && <IconCheck size={15} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <GlassSegmented
                  kind="radio"
                  value={aspect}
                  onValueChange={(v) => {
                    if (v === "9:16" || v === "16:9" || v === "1:1") setAspect(v);
                  }}
                  aria-label="成片画幅"
                  className="seg-glass"
                >
                  <GlassSegmentedItem value="9:16">9:16</GlassSegmentedItem>
                  <GlassSegmentedItem value="16:9">16:9</GlassSegmentedItem>
                  <GlassSegmentedItem value="1:1">1:1</GlassSegmentedItem>
                </GlassSegmented>
                <span className="flex-1" />
                <VoiceInputButton
                  value={prompt}
                  onChange={setPrompt}
                  showToast={(msg) => setComposerError(msg)}
                  label="语音输入想法"
                  tone="paper"
                />
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="空白画布"
                  disabled={creating}
                  onClick={() => void createBlank()}
                  className="flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/20 bg-white/[0.08] px-3 text-[12px] font-semibold text-white/85 transition active:scale-[0.97] disabled:opacity-55"
                >
                  <IconPlus size={14} /> 空白画布
                </button>
                <button
                  type="button"
                  aria-label="发送生成"
                  disabled={sending}
                  onClick={() => void sendComposer()}
                  className="home-hero-cta ml-auto flex min-h-9 min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-full px-3 text-[12.5px] font-bold transition disabled:opacity-60"
                >
                  {sending ? "正在建画布…" : "发送生成"}
                  {!sending && <IconArrowUp size={15} />}
                </button>
              </div>
            </div>
          )}
          {!composerOpen && composerErrorBlock}
        </div>

        <div
          className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto px-0.5 pb-0.5"
          aria-label="快捷想法"
        >
          {QUICK_PROMPTS.map((item) => (
            <button
              key={item}
              type="button"
              aria-label={`填入快捷想法：${item}`}
              onClick={() => {
                setPrompt(item);
                setComposerOpen(true);
                window.setTimeout(() => promptRef.current?.focus(), 80);
              }}
              className="min-h-8 shrink-0 whitespace-nowrap rounded-full border border-white/[0.10] bg-white/[0.05] px-3 text-[11px] text-white/65 transition hover:bg-white/[0.10] hover:text-white"
            >
              {item}
            </button>
          ))}
        </div>
      </section>

      {/* v0.14.3: 2×2 Quick Creation Tiles — prime above-the-fold position */}
      <section className="mt-3" aria-label="快捷创作">
        <div className="home-tiles">
          <button
            type="button"
            aria-label="短剧工作室，全自动成片"
            disabled={tileBusy !== null}
            onClick={() => void openStudioFromHome()}
            className="home-tile home-tile--studio"
          >
            <span className="home-tile-emoji" aria-hidden="true">🎬</span>
            <span className="min-w-0 flex-1">
              <span className="home-tile-title">{tileBusy === "studio" ? "打开中…" : "短剧工作室"}</span>
              <span className="home-tile-sub">全自动成片</span>
            </span>
          </button>
          <button
            type="button"
            aria-label="视频复刻，1段视频一键同款/换脸"
            onClick={() => setReplicaOpen(true)}
            className="home-tile home-tile--replica"
          >
            <span className="home-tile-emoji" aria-hidden="true">🔁</span>
            <span className="min-w-0 flex-1">
              <span className="home-tile-title">视频复刻</span>
              <span className="home-tile-sub">1段视频一键同款/换脸</span>
            </span>
          </button>
          <button
            type="button"
            aria-label="热舞 · 锁脸，参考图直出"
            disabled={tileBusy !== null}
            onClick={() => void openDanceLockFromHome()}
            className="home-tile home-tile--dance"
          >
            <span className="home-tile-emoji" aria-hidden="true">💃</span>
            <span className="min-w-0 flex-1">
              <span className="home-tile-title">{tileBusy === "dance" ? "创建中…" : "热舞 · 锁脸"}</span>
              <span className="home-tile-sub">参考图直出</span>
            </span>
          </button>
          <button
            type="button"
            aria-label="空白画布，自由编排"
            disabled={creating}
            onClick={() => void createBlank()}
            className="home-tile home-tile--blank"
          >
            <span className="home-tile-emoji" aria-hidden="true">✨</span>
            <span className="min-w-0 flex-1">
              <span className="home-tile-title">空白画布</span>
              <span className="home-tile-sub">自由编排</span>
            </span>
          </button>
        </div>
        {actionError && (
          <p role="alert" className="mt-2 rounded-2xl border border-rose-300/25 bg-rose-500/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-rose-100">
            {actionError}
          </p>
        )}
      </section>

      {/* Recent projects rail */}
      <section className="home-defer mt-4" aria-label="最近项目">
        <div className="flex items-end justify-between gap-2">
          <h2 className="text-[17px] font-bold tracking-tight text-white">最近项目</h2>
          {(canvases?.length ?? 0) > 0 && (
            <button type="button" aria-label="管理项目" onClick={() => { setManageSelected([]); setManageError(""); setManageConfirm(false); setManageOpen(true); }} className="min-h-8 rounded-full px-2 text-xs font-medium text-white/45 transition hover:text-white">管理项目</button>
          )}
          {(canvases?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => switchTab("works")}
              className="min-h-8 rounded-full px-2 text-xs font-medium text-white/45 transition hover:text-white"
            >
              全部 {canvases?.length} 个 →
            </button>
          )}
        </div>
        <div className="no-scrollbar mt-2.5 flex gap-2.5 overflow-x-auto pb-1">
          {canvases === null &&
            [0, 1, 2].map((i) => (
              <div
                key={i}
                className="home-recent-card shrink-0 animate-pulse rounded-[18px] border border-white/[0.06] bg-white/[0.04]"
              />
            ))}
          {canvases !== null && sortedCanvases.length === 0 && (
            <button
              type="button"
              onClick={() => void createBlank()}
              className="home-recent-card flex shrink-0 flex-col items-center justify-center gap-1.5 rounded-[18px] border border-dashed border-white/[0.12] bg-white/[0.02] text-[11px] text-white/45 transition hover:bg-white/[0.05] hover:text-white/75"
            >
              <IconPlus size={18} />
              还没有画布，点上面新建
            </button>
          )}
          {sortedCanvases.slice(0, 10).map((c) => (
            <div
              key={c.id}
              className="home-recent-card relative shrink-0"
            >
              <button
                type="button"
                aria-label={`打开最近项目：${c.title}`}
                onClick={() => openMine(c)}
                className="lg-card home-media relative block h-full w-full overflow-hidden rounded-[18px] p-0 text-left transition active:scale-[0.97]"
              >
                {c.thumbnailUrl ? (
                  <MediaImg
                    src={c.thumbnailUrl}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-cover opacity-70"
                  />
                ) : (
                  <span
                    className="absolute inset-0 flex items-center justify-center text-white/25"
                    style={{
                      backgroundImage:
                        "radial-gradient(circle, rgba(148,197,255,0.14) 1px, transparent 1.2px)",
                      backgroundSize: "18px 18px",
                    }}
                  >
                    <IconCanvasTab size={24} />
                  </span>
                )}
                <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent p-2.5 pt-6">
                  <span className="block truncate text-[13px] font-semibold leading-tight text-white">
                    {c.title}
                  </span>
                  <span className="mt-0.5 block text-[10px] text-white/50">
                    {c.nodeCount} 节点
                  </span>
                </span>
              </button>
              <GlassMenu>
                <GlassMenuTrigger
                  aria-label={`最近项目操作：${c.title}`}
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="glass absolute right-1.5 top-1.5 z-10 grid h-9 min-h-9 w-9 min-w-9 place-items-center rounded-full p-0 text-[#0a2239] transition active:scale-95"
                >
                  <IconMore size={15} />
                </GlassMenuTrigger>
                <GlassMenuPopup
                  aria-label={`最近项目菜单：${c.title}`}
                  appearance="light"
                  side="bottom"
                  align="end"
                  width={190}
                  radius={22}
                  maxHeight={220}
                >
                  <GlassMenuHeading>最近项目</GlassMenuHeading>
                  <GlassMenuItem
                    icon={<IconCanvasTab size={15} />}
                    subtitle="进入画布"
                    onSelect={() => openMine(c)}
                  >
                    打开
                  </GlassMenuItem>
                  <GlassMenuItem
                    icon={<IconPencil size={15} />}
                    subtitle="修改项目名称"
                    onSelect={() => openRenameModal(c)}
                  >
                    重命名 / 编辑
                  </GlassMenuItem>
                  <GlassMenuItem
                    destructive
                    icon={<IconTrash size={15} />}
                    subtitle="从本机移除"
                    onSelect={() => {
                      setDeleteError("");
                      setDeleting(c);
                    }}
                  >
                    删除
                  </GlassMenuItem>
                </GlassMenuPopup>
              </GlassMenu>
            </div>
          ))}
        </div>
        {loadError && (
          <p role="alert" className="mt-2 rounded-2xl border border-rose-300/25 bg-rose-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-rose-100">
            作品列表没打开：{loadError}{" "}
            <button
              type="button"
              onClick={() => void load()}
              className="ml-1 font-semibold text-white underline underline-offset-2"
            >
              重新加载
            </button>
          </p>
        )}
      </section>

      {/* 模型选择 — v0.14.9: label row removed; GlassSelect trigger reads「模型选择 · 当前模型」.
          Muse 官方模型置顶（Meta Model API 实测清单），外部模型带 API Key 状态 + 官方平台直达。 */}
      <section className="home-defer mt-4" aria-label="模型选择">
        <ModelSelect
          value={modelPick}
          open={hotSelectOpen}
          onOpenChange={setHotSelectOpen}
          onChange={(id) => {
            setModelPick(id);
            const picked = HOT_MODELS.find((m) => m.id === id);
            if (hotModelHintTimer.current) {
              window.clearTimeout(hotModelHintTimer.current);
              hotModelHintTimer.current = null;
            }
            if (picked && (picked.apiOnly === true || isApiOnlyMuseModel(id))) {
              // v0.14.14: honest API-only hint (never a silent wrong-model run).
              setHotModelHint(apiOnlyDirectMessage(id));
              hotModelHintTimer.current = window.setTimeout(() => setHotModelHint(null), 5200);
            } else if (picked?.external) {
              const configured = isExternalModelKeyConfigured(id);
              setHotModelHint(
                configured
                  ? `已选「${picked.name}」· 已配置 API Key，将按你的 Key / 后端路由生成`
                  : `已选「${picked.name}」· 还没配 API Key，可点右侧「去配Key」到官方开放平台`,
              );
              hotModelHintTimer.current = window.setTimeout(
                () => setHotModelHint(null),
                3600,
              );
            } else {
              setHotModelHint(null);
            }
          }}
        />
      </section>
      {hotModelHint && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 bottom-24 z-40 flex justify-center px-4"
        >
          <span className="glass max-w-[92%] rounded-full px-3.5 py-2 text-center text-[11px] font-medium leading-snug text-cyan-100 shadow-lg">
            {hotModelHint}
          </span>
        </div>
      )}

    </>
  );

  const renderWorksView = () => (
    <>
      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <div>
          <h2 className="text-[20px] font-bold tracking-tight text-white">我的画布</h2>
          <p className="mt-0.5 text-[11px] text-white/40">
            画布库 {canvases?.length ?? 0} 张 ·{" "}
            {(canvases ?? []).reduce((sum, c) => sum + c.nodeCount, 0)} 节点 ·{" "}
            {(canvases ?? []).reduce((sum, c) => sum + (c.edgeCount ?? 0), 0)} 连线
            {publishPendingTotal > 0 ? ` · 待发布 ${publishPendingTotal}` : ""}
          </p>
        </div>
        <span className="flex-1" />
        <GlassSegmented
          kind="tabs"
          value={worksTab}
          onValueChange={(v) => {
            if (v === "mine" || v === "recommended") setWorksTab(v);
          }}
          aria-label="我的作品与推荐案例"
          className="seg-glass"
        >
          <GlassSegmentedItem value="mine">我的作品</GlassSegmentedItem>
          <GlassSegmentedItem value="recommended">推荐案例</GlassSegmentedItem>
        </GlassSegmented>
      </div>

      {/* v0.11.4: 搜索我的画布 on its own full-width row; 导出备份 / 导入备份
          evenly side-by-side on the row below (no awkward wrapping). */}
      <div className="mt-3 flex flex-col gap-2">
        <label className="relative block w-full">
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-white/35">
            <IconSearch size={16} />
          </span>
          <input
            ref={searchRef}
            aria-label="搜索作品或案例"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={worksTab === "mine" ? "搜索我的画布" : "搜索推荐案例"}
            className="min-h-11 w-full rounded-full border border-white/[0.08] bg-white/[0.045] pl-10 pr-9 text-sm text-white outline-none transition placeholder:text-white/30 focus:border-cyan-300/50"
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setQuery("")}
              className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-white/55 transition hover:bg-white/10"
            >
              <IconX size={15} />
            </button>
          )}
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            aria-label="导出全部画布库备份"
            disabled={libraryBusy || !canvases?.length}
            onClick={() => void exportLibrary()}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-white/[0.08] bg-white/[0.04] px-3 text-[13px] font-medium text-white/70 transition hover:bg-white/[0.08] disabled:opacity-40"
          >
            <IconDownload size={14} /> 导出备份
          </button>
          <button
            type="button"
            aria-label="导入画布库备份"
            disabled={libraryBusy}
            onClick={() => libraryFileRef.current?.click()}
            className="flex min-h-11 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-white/[0.08] bg-white/[0.04] px-3 text-[13px] font-medium text-white/70 transition hover:bg-white/[0.08] disabled:opacity-40"
          >
            <IconUpload size={14} /> 导入备份
          </button>
        </div>
        <input
          ref={libraryFileRef}
          type="file"
          accept="application/json,.json"
          aria-label="选择要导入的画布库备份文件"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void importLibrary(file);
          }}
        />
      </div>
      {libraryNote && (
        <p role="status" className="mt-3 rounded-2xl border border-emerald-300/25 bg-emerald-400/10 px-4 py-2.5 text-sm text-emerald-100">
          {libraryNote}
        </p>
      )}
      {applyError && (
        <p role="alert" className="mt-3 rounded-2xl border border-rose-300/25 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">
          {applyError}
        </p>
      )}

      {canvases === null && !loadError && (
        <>
          <p className="mt-5 text-sm text-white/45" role="status">
            {loadAttempt > 1
              ? `连接有点慢，正在自动重试（第 ${loadAttempt} 次）…`
              : "正在打开你的作品…"}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3" aria-label="正在加载作品列表">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="animate-pulse overflow-hidden rounded-[22px] border border-white/[0.06] bg-white/[0.04]">
                <div className="aspect-[4/3] bg-white/[0.05]" />
                <div className="p-3">
                  <div className="h-3.5 w-2/3 rounded bg-white/10" />
                  <div className="mt-2 h-3 w-1/3 rounded bg-white/[0.06]" />
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {loadError && (
        <div className="mt-5 rounded-[24px] border border-white/[0.08] bg-white/[0.04] px-5 py-8 text-center">
          <p className="text-sm leading-relaxed text-white/65">
            作品列表没打开：{loadError}
            <br />
            你的画布和节点都还在，点下面重新加载。
          </p>
          <button
            type="button"
            aria-label="重新加载画布列表"
            onClick={() => void load()}
            className="mt-4 min-h-11 rounded-full bg-gradient-to-r from-[#33A8FF] to-[#0F7AF5] px-6 py-2.5 text-sm font-bold text-white"
          >
            重新加载
          </button>
        </div>
      )}

      {canvases !== null && !loadError && worksTab === "mine" && (
        filteredMine.length === 0 ? (
          <div className="mt-5 rounded-[24px] border border-white/[0.08] bg-white/[0.04] px-5 py-12 text-center">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-cyan-300/15 text-cyan-200">
              <IconCanvasTab size={26} />
            </span>
            <p className="mt-3 text-base font-semibold text-white">
              {query ? `没找到「${query}」相关的作品` : "还没有画布"}
            </p>
            <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-white/45">
              {query
                ? "换个关键词试试，或清空搜索看全部作品。"
                : "回「首页」写一句话发送，或点「+ 新建画布创作」开一张空白画布。"}
            </p>
            {query ? (
              <button
                type="button"
                aria-label="清空搜索看全部作品"
                onClick={() => setQuery("")}
                className="mt-5 min-h-11 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black"
              >
                清空搜索
              </button>
            ) : (
              <button
                type="button"
                aria-label="新建第一张空白画布"
                disabled={creating}
                onClick={() => void createBlank()}
                className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-gradient-to-r from-[#33A8FF] to-[#0F7AF5] px-6 py-2.5 text-sm font-bold text-white disabled:opacity-60"
              >
                <IconPlus size={16} />
                {creating ? "正在新建…" : "新建画布"}
              </button>
            )}
          </div>
        ) : (
          <main className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3" aria-label="我的作品列表">
            {filteredMine.map((canvas) => renderMineCard(canvas))}
          </main>
        )
      )}

      {canvases !== null && !loadError && worksTab === "recommended" && (
        filteredExamples.length === 0 ? (
          <div className="mt-5 rounded-[24px] border border-white/[0.08] bg-white/[0.04] px-5 py-12 text-center">
            <p className="text-base font-semibold text-white">没找到「{query}」相关的案例</p>
            <button
              type="button"
              aria-label="清空搜索看全部推荐案例"
              onClick={() => setQuery("")}
              className="mt-5 min-h-11 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black"
            >
              清空搜索
            </button>
          </div>
        ) : (
          <main className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-3" aria-label="推荐案例列表">
            {filteredExamples.map((example) => renderExampleCard(example))}
          </main>
        )
      )}
    </>
  );

  const renderSkillsView = () => (
    <>
      <div className="mt-4 flex items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-[20px] font-bold tracking-tight text-white">
            {skillsView === "prompts" ? "创作精选" : skillsView === "skills" ? "技能模板" : "我的技能库"}
          </h2>
          <p className="mt-0.5 text-[11px] leading-snug text-white/45">
            {skillsView === "prompts"
              ? "只收录视频和图片提示词；点一张装进输入框，改一句话就能发送"
              : skillsView === "skills"
                ? "分步工作流模板（与创作精选分开放置）；点一张装进输入框或交给 Agent 自动跑"
                : `shuting-muse-skills 技能库（131）· 分类筛选 + 即时搜索，点开按需拉取真实 SKILL.md`}
          </p>
        </div>
      </div>
      <div className="no-scrollbar mt-2.5 overflow-x-auto pb-0.5">
        <GlassSegmented
          kind="tabs"
          value={skillsView}
          onValueChange={(v) => {
            if (v === "prompts" || v === "skills" || v === "library") {
              setSkillsView(v);
              setQuery("");
              if (v === "library") setLibraryCategory("全部");
            }
          }}
          aria-label="技能页分区"
          className="seg-glass"
        >
          <GlassSegmentedItem value="prompts">创作精选</GlassSegmentedItem>
          <GlassSegmentedItem value="skills">技能模板</GlassSegmentedItem>
          <GlassSegmentedItem value="library">我的技能库 {SHUTING_SKILLS.length}</GlassSegmentedItem>
        </GlassSegmented>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <label className="relative block min-w-[180px] flex-1">
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-white/35">
            <IconSearch size={16} />
          </span>
          <input
            aria-label={
              skillsView === "prompts"
                ? "搜索视频或图片提示词"
                : skillsView === "skills"
                  ? "搜索技能模板"
                  : "搜索我的技能库"
            }
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              skillsView === "prompts"
                ? "搜索视频 / 图片提示词"
                : skillsView === "skills"
                  ? "搜索技能模板"
                  : "搜索 131 个技能：拉片 / 舞蹈 / 复刻 / 口播…"
            }
            className="min-h-11 w-full rounded-full border border-white/[0.08] bg-white/[0.045] pl-10 pr-9 text-sm text-white outline-none transition placeholder:text-white/30 focus:border-[#8B84FF]/60"
          />
          {query && (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setQuery("")}
              className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-white/55 transition hover:bg-white/10"
            >
              <IconX size={15} />
            </button>
          )}
        </label>
      </div>
      {skillsView === "prompts" && <div className="mt-2.5">{promptCategoryPills}</div>}
      {skillsView === "skills" && <div className="mt-2.5">{skillCategoryPills}</div>}
      {skillsView === "library" && (
        <div
          className="no-scrollbar mt-2.5 flex gap-1.5 overflow-x-auto pb-0.5"
          role="tablist"
          aria-label="技能库分类"
        >
          {libraryCategories.map((cat) => {
            const active = libraryCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`技能分类：${cat}`}
                onClick={() => setLibraryCategory(cat)}
                className={`shuting-cat-pill min-h-8 shrink-0 whitespace-nowrap rounded-full border px-3 text-[11px] font-medium transition ${
                  active
                    ? "is-active"
                    : "border-white/[0.12] bg-white/[0.05] text-white/65"
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>
      )}
      {skillsView === "prompts" ? (
        filteredPicks.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-10 text-center text-sm text-white/50">
            没有匹配「{query}」的提示词，换个关键词或分类试试。
          </p>
        ) : (
          <>
            <p className="glass mt-3 inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-medium text-[var(--dim)]">
              共 {filteredPicks.length} 张提示词 · {promptCategory}
            </p>
            <div className="mt-1 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
              {filteredPicks.map((card) => renderPickCard(card))}
            </div>
          </>
        )
      ) : skillsView === "skills" ? (
        filteredSkillTemplates.length === 0 ? (
          <p className="mt-4 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-10 text-center text-sm text-white/50">
            没有匹配「{query}」的技能模板，换个关键词或分类试试。
          </p>
        ) : (
          <>
            <p className="mt-3 text-[11px] text-white/35">
              共 {filteredSkillTemplates.length} 个技能模板 · {skillCategory}
            </p>
            <div className="mt-1 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
              {filteredSkillTemplates.map((item) => renderSkillCard(item))}
            </div>
          </>
        )
      ) : filteredLibrary.length === 0 ? (
        <p className="mt-4 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-10 text-center text-sm text-white/50">
          没有匹配「{query}」的技能，换个关键词或分类试试。
        </p>
      ) : (
        <>
          <div className="mt-3 flex items-center gap-2">
            <p className="glass inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-medium text-[#C9C5FF]">
              共 {filteredLibrary.length} 个技能 · {libraryCategory}
            </p>
            <span className="text-[10px] text-white/35">点开按需拉取 SKILL.md · 可一键套用到画布</span>
          </div>
          <div className="mt-2 flex flex-col gap-1.5">
            {filteredLibrary.map((item) => (
              <button
                key={item.dir}
                type="button"
                aria-label={`查看技能：${item.name}`}
                onClick={() => void openLibrarySkill(item)}
                className="shuting-skill-card"
                data-skill-cover={item.preview ? "real" : "category"}
              >
                <SkillCover skill={item} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] font-bold text-white">
                      {plainSkillText(item.name)}
                    </span>
                    <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[9px] font-medium text-white/65">
                      {item.category}
                    </span>
                  </span>
                  <span className="mt-0.5 line-clamp-2 block text-[10.5px] leading-snug text-white/55">
                    {plainSkillText(item.desc || item.dir)}
                  </span>
                  <SkillUsageTags skill={item} compact />
                  <span className="mt-1 block text-[9.5px] text-white/35">
                    {item.dir} · {item.sub_skills} 个子技能
                  </span>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  );

  const renderMeView = () => {
    const directSubtitle = muse.loggedIn
      ? poolSummary.total > 0
        ? `已登录 · 账号 ${poolSummary.total}`
        : `已登录${muse.profile.name ? ` · ${muse.profile.name}` : ""}`
      : "未登录 · 点击登录";
    const poolSubtitle =
      poolSummary.total > 0
        ? `可用 ${poolSummary.available} / 共 ${poolSummary.total}${
            poolSummary.activeLabel ? ` · 当前：${poolSummary.activeLabel}` : ""
          }`
        : "暂无账号 · 点击添加";
    const keepAliveSubtitle = keepAliveRowSubtitle(keepAliveState);
    return (
    <>
      <section className="mt-5 flex items-center gap-3.5" aria-label="应用信息">
        <div className="min-w-0 flex-1">
          <h2 className="text-[20px] font-bold tracking-tight text-white">设置</h2>
        </div>
      </section>

      {/* v0.14.1: ONE grouped Liquid Glass card (Figure-1 style) — every row
          opens its own independent Liquid Glass modal window. */}
      <section
        className="settings-group mt-4 overflow-hidden"
        data-liquid-glass="card"
        aria-label="账号与授权"
      >
        <button
          type="button"
          aria-label="打开直连模式"
          onClick={() => setSettingsModal("direct")}
          className="settings-row border-b border-white/[0.06]"
        >
          <span className="settings-badge settings-badge--blue" aria-hidden="true">
            <span className="settings-live-dot" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white">直连模式</span>
            <span className="block truncate text-xs text-white/40">{directSubtitle}</span>
          </span>
          <span className="settings-chevron" aria-hidden="true">›</span>
        </button>
        <button
          type="button"
          aria-label="打开 Muse 账号池"
          onClick={() => setSettingsModal("pool")}
          className="settings-row border-b border-white/[0.06]"
        >
          <span className="settings-badge settings-badge--muse" aria-hidden="true">
            <img src={museLogo} alt="" className="h-5 w-5 rounded-[6px] object-cover" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white">Muse 账号池</span>
            <span className="block truncate text-xs text-white/40">{poolSubtitle}</span>
          </span>
          <span className="settings-chevron" aria-hidden="true">›</span>
        </button>
        <button
          type="button"
          aria-label="打开授权状态"
          onClick={() => setSettingsModal("license")}
          className="settings-row border-b border-white/[0.06]"
        >
          <span className="settings-badge settings-badge--emerald" aria-hidden="true">钥</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white">授权状态</span>
            <span className="block truncate text-xs text-white/40">{licenseStatus.subtitle}</span>
          </span>
          <span className="settings-chevron" aria-hidden="true">›</span>
        </button>
        <button
          type="button"
          aria-label="打开后台保活"
          onClick={() => setSettingsModal("keepalive")}
          className="settings-row"
        >
          <span className="settings-badge settings-badge--amber" aria-hidden="true">
            <IconBolt size={18} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white">后台保活</span>
            <span className="block truncate text-xs text-white/40">{keepAliveSubtitle}</span>
          </span>
          <span className="settings-chevron" aria-hidden="true">›</span>
        </button>
      </section>

      {/* Settings list */}
      <section className="mt-4 overflow-hidden rounded-[24px] border border-white/[0.08] bg-white/[0.04]" aria-label="连接与设置">
        <button
          type="button"
          aria-label="打开后端设置"
          onClick={() => setBackendOpen(true)}
          className="settings-row border-b border-white/[0.06]"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-cyan-300/15 text-cyan-200">
            <IconSliders size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white">后端 / 流量池地址</span>
            <span className="block truncate text-xs text-white/40">
              {getConfiguredBackendBase()
                ? resolveActionEndpoint()
                : muse.loggedIn && muse.spaceAccess
                  ? `自动：Muse 空间 · ${muse.spaceSlug || getMuseSpaceSlug()}`
                  : muse.loggedIn
                    ? "自动：Muse 直连模式（无需空间）"
                    : "未配置 · 默认 ./actions"}
            </span>
          </span>
          <span className="text-white/30">›</span>
        </button>
        <button
          type="button"
          aria-label="打开 API Key 设置中心"
          onClick={() => setApiKeysOpen(true)}
          className="settings-row border-b border-white/[0.06]"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-violet-300/15 text-violet-200">
            <IconBolt size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white">API Key</span>
            <span className="block truncate text-xs text-white/40">各大厂商大模型 API，Key 只存本机</span>
          </span>
          <span className="text-white/30">›</span>
        </button>
        <button
          type="button"
          aria-label="打开客户端下载"
          onClick={() => setDownloadsOpen(true)}
          className="settings-row border-b border-white/[0.06]"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-sky-300/15 text-sky-200">
            <IconDownload size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white">客户端下载</span>
            <span className="block truncate text-xs text-white/40">安卓 App · Windows · 应用内直下</span>
          </span>
          <span className="text-white/30">›</span>
        </button>
        {canCheckUpdate && (
          <button
            type="button"
            aria-label="检查应用内更新"
            onClick={() => window.MuseAndroid?.checkUpdate?.()}
            className="settings-row border-b border-white/[0.06]"
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-300/15 text-emerald-200">
              <IconDownload size={17} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-white">检查更新</span>
              <span className="block truncate text-xs text-white/40">当前 v{versionName} · 应用内下载安装</span>
            </span>
            <span className="text-white/30">›</span>
          </button>
        )}
        <button
          type="button"
          aria-label={`打开待发布中心（共 ${publishPendingTotal} 条待发）`}
          disabled={!canvases || canvases.length === 0}
          onClick={() => {
            if (!canvases || canvases.length === 0) return;
            const target = canvases.find((c) => c.publishPendingCount > 0) ?? canvases[0];
            if (target) openMine(target, { openPublish: true });
          }}
          className="settings-row disabled:opacity-40"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-rose-400/15 text-rose-200">
            <IconFilm size={17} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-semibold text-white">待发布中心</span>
            <span className="block truncate text-xs text-white/40">
              {publishPendingTotal > 0 ? `${publishPendingTotal} 条待发` : "成片 + 封面 + 文案统一排队"}
            </span>
          </span>
          {publishPendingTotal > 0 && (
            <span className="rounded-full bg-rose-400 px-2 py-0.5 text-[11px] font-bold text-black">
              {publishPendingTotal}
            </span>
          )}
          <span className="text-white/30">›</span>
        </button>
      </section>
    </>
    );
  };


  // v0.14.7: detect the host so 客户端下载 marks the ACTUAL platform as 使用中
  // (Android bridge → 安卓 App; Windows bridge → Windows; pure web → fallback).
  const nativeHost: "android" | "windows" | "web" =
    typeof window !== "undefined" && window.MuseAndroid
      ? "android"
      : typeof window !== "undefined" && window.MuseDesktop
        ? "windows"
        : "web";

  // v0.14.12: start a direct in-app client download (never navigates the browser,
  // never shows a GitHub URL). Android → MainActivity downloadClientPackage()
  // (DownloadManager + system notification + progress callback); Windows →
  // Electron IPC; pure web → streamed fetch → Blob save.
  const startClientDownload = useCallback(
    (kind: ClientDownloadKind) => {
      setClientDownload((prev) => {
        if (prev && prev.kind === kind && prev.status === "downloading") return prev;
        return { kind, status: "downloading", progress: -1, message: "正在连接下载…" };
      });
      let nativeStarted = false;
      // Android app can download BOTH the APK (android) and the Windows
      // installer (windows) through MainActivity.downloadClientPackage(kind);
      // the Windows desktop app uses the Electron client-download IPC.
      const androidBridge = window.MuseAndroid;
      const desktopBridge = window.MuseDesktop;
      if (androidBridge?.downloadClientPackage) {
        try {
          const ret = androidBridge.downloadClientPackage(kind);
          const raw = typeof ret === "string" ? ret : "";
          let ok = true;
          let error = "";
          try {
            const o = JSON.parse(raw || "{}") as { ok?: boolean; error?: string };
            if (o.ok === false) {
              ok = false;
              error = o.error || "无法开始下载";
            }
          } catch {
            /* non-JSON return → assume started */
          }
          if (!ok) throw new Error(error);
          nativeStarted = true;
        } catch (e) {
          setClientDownload({
            kind,
            status: "error",
            progress: 0,
            message: e instanceof Error ? e.message : "无法开始下载",
          });
          return;
        }
      } else if (desktopBridge?.downloadClientPackage) {
        try {
          const ret = desktopBridge.downloadClientPackage(kind);
          if (ret && typeof (ret as Promise<string>).then === "function") {
            void (ret as Promise<string>).then((raw) => {
              try {
                const o = JSON.parse(raw || "{}") as { ok?: boolean; error?: string };
                if (o.ok === false) {
                  setClientDownload({
                    kind,
                    status: "error",
                    progress: 0,
                    message: o.error || "下载失败，请重试",
                  });
                }
              } catch {
                /* ignore */
              }
            }).catch((e: unknown) => {
              setClientDownload({
                kind,
                status: "error",
                progress: 0,
                message: e instanceof Error ? e.message : "无法开始下载",
              });
            });
          }
          nativeStarted = true;
        } catch (e) {
          setClientDownload({
            kind,
            status: "error",
            progress: 0,
            message: e instanceof Error ? e.message : "无法开始下载",
          });
          return;
        }
      }
      if (nativeStarted) return;
      // Pure-web fallback: streamed fetch → Blob save (no new tab / no navigation).
      void (async () => {
        try {
          const res = await fetch(CLIENT_DOWNLOAD_URLS[kind], { cache: "no-store" });
          if (!res.ok) throw new Error(`下载服务器返回 ${res.status}`);
          const total = Number(res.headers.get("content-length")) || 0;
          const reader = res.body?.getReader();
          if (!reader) throw new Error("当前环境不支持流式下载");
          const chunks: Uint8Array[] = [];
          let done = 0;
          for (;;) {
            const { done: finished, value } = await reader.read();
            if (finished) break;
            if (value) {
              chunks.push(value);
              done += value.length;
              setClientDownload({
                kind,
                status: "downloading",
                progress: total ? Math.min(99, Math.round((done / total) * 100)) : -1,
                message: "正在下载…",
              });
            }
          }
          const blob = new Blob(chunks as BlobPart[], { type: "application/octet-stream" });
          const href = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = href;
          a.download = kind === "android" ? "muse-canvas.apk" : "MuseCanvasWindows.exe";
          a.style.display = "none";
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(href), 60000);
          setClientDownload({
            kind,
            status: "done",
            progress: 100,
            message: "已保存到系统「下载」文件夹",
          });
        } catch (e) {
          setClientDownload({
            kind,
            status: "error",
            progress: 0,
            message: e instanceof Error ? e.message : "下载失败，请重试",
          });
        }
      })();
    },
    [],
  );

  // v0.14.7: Android hardware / gesture back — close the top-most modal /
  // drawer / menu first, then switch a non-Home tab (作品 / 技能 / 设置) back
  // to 首页. On 首页 with nothing open we return false → Android gets "root"
  // and waits for a second press before leaving the app.
  useMuseBackHandler(() => {
    if (hotSelectOpen) { setHotSelectOpen(false); return true; }
    if (menuOpen) { setMenuOpen(false); return true; }
    if (menu) { setMenu(null); return true; }
    if (replicaOpen) { setReplicaOpen(false); return true; }
    if (librarySkill) { setLibrarySkill(null); return true; }
    if (settingsModal) { setSettingsModal(null); return true; }
    if (renameModalCanvas) {
      if (!renameBusy) setRenameModalCanvas(null);
      return true;
    }
    if (deleting) {
      if (!deleteBusy) setDeleting(null);
      return true;
    }
    if (manageOpen) {
      if (manageConfirm && !manageBusy) { setManageConfirm(false); return true; }
      if (!manageBusy) setManageOpen(false);
      return true;
    }
    if (xPrompt) { setXPrompt(null); return true; }
    if (detail) {
      if (!applyingId) setDetail(null);
      return true;
    }
    if (downloadsOpen) { setDownloadsOpen(false); return true; }
    if (backendOpen) { setBackendOpen(false); return true; }
    if (apiKeysOpen) { setApiKeysOpen(false); return true; }
    if (composerOpen) { setComposerOpen(false); return true; }
    if (tab !== "home") { switchTab("home"); return true; }
    return false;
  });

  return (
    <div
      className="home-minimal relative z-[1] h-dvh overflow-hidden text-[#111827]"
      data-device-tier={tier}
    >
      <div
        aria-hidden="true"
        className="home-ambient-grid pointer-events-none absolute inset-0"
      />

      <div
        ref={scrollRef}
        onClick={() => applyTabbarMinimized(false)}
        className="home-scroll relative h-dvh overflow-y-auto overflow-x-hidden"
      >
        <div className="mx-auto w-full max-w-[1080px] px-[14px] pb-36 pt-safe-offset-4 sm:px-6">
          {/* Top bar: brand + Muse.ai status pill + ··· menu */}
          <header className="home-header-glass flex items-center gap-2" data-liquid-glass="24">
            <div className="flex min-w-0 items-center gap-2.5">
              <BrandMark size={32} className="shrink-0" />
              <div className="min-w-0">
                <p className="whitespace-nowrap text-[15px] font-bold leading-tight tracking-tight text-white">
                  淑婷画布
                </p>
                <p className="text-[10px] leading-tight text-white/35 max-sm:hidden">
                  Muse无限画布 · {dataSourceLabel} · v{versionName}
                </p>
              </div>
            </div>
            <span className="flex-1" />

            {muse.loggedIn && muse.spaceAccess ? (
              <button
                type="button"
                aria-label="已连接 Muse.ai，查看账号"
                onClick={() => switchTab("me")}
                className="glass flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold text-emerald-200 transition active:scale-[0.97]"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                <span className="whitespace-nowrap">已连接</span>
              </button>
            ) : muse.loggedIn ? (
              <button
                type="button"
                aria-label="Muse.ai 直连模式已就绪，查看账号"
                onClick={() => switchTab("me")}
                className="glass flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold text-emerald-200 transition active:scale-[0.97]"
              >
                <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                <span className="whitespace-nowrap">直连</span>
              </button>
            ) : (
              <button
                type="button"
                aria-label="登录 Muse.ai"
                disabled={museBusy}
                onClick={startMuseLogin}
                className="glass flex min-h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold text-white transition active:scale-[0.97] disabled:opacity-60"
              >
                <MuseCloudIcon size={13} />
                {museBusy ? "打开中…" : "登录"}
              </button>
            )}

            <GlassMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <GlassMenuTrigger
                aria-label="更多设置：后端、API Key、客户端下载、检查更新"
                className="glass grid h-9 w-9 shrink-0 place-items-center rounded-full text-white transition active:scale-[0.97]"
              >
                <IconMore size={18} />
              </GlassMenuTrigger>
              <GlassMenuPopup
                aria-label="更多设置"
                appearance="light"
                side="bottom"
                align="end"
                width={272}
                radius={26}
                maxHeight={480}
              >
                <GlassMenuHeading>设置与更新</GlassMenuHeading>
                <GlassMenuItem
                  icon={<IconSliders size={16} />}
                  subtitle="流量池 / 独立后端地址"
                  onSelect={() => setBackendOpen(true)}
                >
                  后端设置
                </GlassMenuItem>
                <GlassMenuItem
                  icon={<IconBolt size={16} />}
                  subtitle="厂商 API Key 管理"
                  onSelect={() => setApiKeysOpen(true)}
                >
                  API Key
                </GlassMenuItem>
                <GlassMenuItem
                  icon={<IconDownload size={16} />}
                  subtitle="安卓 App / Windows · 应用内直下"
                  onSelect={() => setDownloadsOpen(true)}
                >
                  客户端下载
                </GlassMenuItem>
                {canCheckUpdate && (
                  <GlassMenuItem
                    icon={<IconUpload size={16} />}
                    subtitle={`当前 v${versionName} · 应用内安装`}
                    onSelect={() => window.MuseAndroid?.checkUpdate?.()}
                  >
                    检查更新
                  </GlassMenuItem>
                )}
                <GlassMenuSeparator />
                {muse.loggedIn ? (
                  <GlassMenuItem
                    destructive
                    icon={<MuseCloudIcon size={16} />}
                    subtitle="清除本机 Muse.ai 会话"
                    onSelect={() => {
                      logoutMuse();
                      refreshMuse();
                    }}
                  >
                    退出 Muse.ai
                  </GlassMenuItem>
                ) : (
                  <GlassMenuItem
                    icon={<MuseCloudIcon size={16} />}
                    subtitle="自动识别登录并返回"
                    onSelect={() => startMuseLogin()}
                  >
                    登录 Muse.ai
                  </GlassMenuItem>
                )}
              </GlassMenuPopup>
            </GlassMenu>
          </header>

          {tab === "home" && <TypewriterSlogan />}
          {tab === "home" && renderHomeView()}
          {tab === "works" && renderWorksView()}
          {tab === "skills" && renderSkillsView()}
          {tab === "me" && renderMeView()}
        </div>
      </div>

      {/* v0.14.0: ONE sleek centered floating capsule tab bar (首页 / 作品 /
          技能 / 设置) with the translucent Apple-blue active lens pill.
          Pure CSS Liquid Glass — no WebGL2 engine. The detached round
          magnifying-glass search bubble was removed per user request. */}
      <div
        className={`home-tabbar-dock pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-[calc(env(safe-area-inset-bottom,0px)+10px)]${tabbarMinimized ? " is-minimized" : ""}`}
      >
        <div className="app-tabbar pointer-events-auto">
          <GlassTabBar
            data-liquid-glass="capsule"
            value={tab}
            onValueChange={(v) => {
              if (v === "home" || v === "works" || v === "skills" || v === "me") {
                switchTab(v);
              }
            }}
            aria-label="主导航"
          >
            <GlassTab value="home" icon={<IconHome size={24} />} label="首页" />
            <GlassTab value="works" icon={<IconCanvasTab size={24} />} label="作品" />
            <GlassTab value="skills" icon={<IconWand size={24} />} label="技能" />
            <GlassTab value="me" icon={<IconSettings size={24} />} label="设置" />
          </GlassTabBar>
        </div>
      </div>

      {/* v0.14.1: independent Liquid Glass modal windows for the 4 grouped Settings rows */}
      {settingsModal === "direct" && (
        <SettingsModal
          title="直连模式"
          ariaLabel="直连模式窗口"
          testId="direct"
          onClose={() => setSettingsModal(null)}
        >
          <div className="flex items-center gap-2 text-xs font-semibold text-[#0a84ff]">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                muse.loggedIn && muse.spaceAccess
                  ? "bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
                  : muse.loggedIn
                    ? "bg-cyan-300 shadow-[0_0_8px_rgba(34,211,238,0.8)]"
                    : "bg-white/25"
              }`}
            />
            {muse.loggedIn
              ? `已登录${muse.profile.name ? ` · ${muse.profile.name}` : ""}${
                  muse.spaceAccess ? " · 空间可用" : " · 直连模式就绪（无需空间）"
                }`
              : "未登录 · 登录 Muse.ai 后即可直连使用"}
          </div>
          {poolSummary.total > 0 && poolSummary.activeLabel && (
            <p
              className="mt-2 text-[11px] font-semibold text-cyan-200"
              aria-label={`账号池当前账号 ${poolSummary.activeLabel}，可用 ${poolSummary.available} / 共 ${poolSummary.total}`}
            >
              当前账号：「{poolSummary.activeLabel}」 · 可用 {poolSummary.available} / 共 {poolSummary.total}
            </p>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {muse.loggedIn ? (
              <>
                <button
                  type="button"
                  aria-label="重新检测 Muse.ai 登录态"
                  disabled={museRefreshing}
                  onClick={refreshMuse}
                  className="min-h-10 rounded-full bg-cyan-300 px-4 text-sm font-bold text-white disabled:opacity-60"
                >
                  {museRefreshing ? "检测中…" : "重新检测"}
                </button>
                <button
                  type="button"
                  aria-label="退出 Muse.ai 登录"
                  onClick={() => {
                    logoutMuse();
                    refreshMuse();
                  }}
                  className="muse-soft-btn min-h-10 rounded-full px-4 text-sm text-white/75"
                >
                  退出登录
                </button>
              </>
            ) : (
              <button
                type="button"
                aria-label="登录 Muse.ai"
                disabled={museBusy}
                onClick={startMuseLogin}
                className="flex min-h-11 items-center gap-2 rounded-full bg-gradient-to-r from-[#33A8FF] to-[#0F7AF5] px-5 text-sm font-bold text-white shadow-[0_6px_18px_rgba(15,122,245,0.22)] disabled:opacity-60"
              >
                <MuseCloudIcon size={16} />
                {museBusy ? "正在打开 Muse.ai 登录…" : "登录 Muse.ai"}
              </button>
            )}
            {muse.loggedIn && muse.spaceAccess && (
              <a
                href={getMuseSpaceUrl(muse.spaceSlug || getMuseSpaceSlug())}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-cyan-200/80 underline underline-offset-2"
              >
                在浏览器打开空间
              </a>
            )}
          </div>
          {!muse.loggedIn && !hasNativeMuseBridge() && (
            <p className="mt-2.5 text-[11px] leading-relaxed text-white/35">
              安卓 / Windows App 内可一键登录并自动识别；网页版浏览器无法在站外读取 muse.ai 登录态，请在 App 内登录或使用后端地址。
            </p>
          )}
          <MuseCredentialImport className="mt-3" showAccountPool={false} />
          {/* v0.14.11: model direct-connection note moved here from the model
              dropdown footer (no longer overlaps the bottom row when scrolling). */}
          <div className="model-select-note mt-3 border-t border-white/55 pt-2.5" data-settings-model-note="true">
            <p className="model-select-note-main">
              <strong>Muse 官方模型</strong>：网页会话直连走你已登录的 Muse 账号池；API Key
              直连官方 →
              <a
                className="model-select-note-link"
                href={MUSE_MODEL_API_ORIGIN}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="打开 Meta Model API 开放平台 dev.meta.ai（新窗口）"
                onClick={(e) => e.stopPropagation()}
              >
                dev.meta.ai ↗
              </a>
            </p>
            <p className="model-select-note-sub">
              官方接口 Base：{MUSE_MODEL_API_BASE} · 外部模型需自备 API Key
            </p>
          </div>
        </SettingsModal>
      )}
      {settingsModal === "pool" && (
        <SettingsModal
          title="Muse 账号池"
          ariaLabel="Muse 账号池窗口"
          testId="pool"
          onClose={() => setSettingsModal(null)}
        >
          <MuseAccountPoolCard variant="modal" />
        </SettingsModal>
      )}
      {settingsModal === "license" && (
        <SettingsModal
          title="授权状态"
          ariaLabel="授权状态窗口"
          testId="license"
          onClose={() => setSettingsModal(null)}
        >
          <LicenseStatusDetails status={licenseStatus} compact />
        </SettingsModal>
      )}
      {settingsModal === "keepalive" && (
        <SettingsModal
          title="后台保活"
          ariaLabel="后台保活窗口"
          testId="keepalive"
          onClose={() => setSettingsModal(null)}
        >
          <KeepAliveDetails state={keepAliveState} compact />
        </SettingsModal>
      )}

      {/* v0.14.3: 131 技能库详情面板（按需拉取真实 SKILL.md，离线也能看简介） */}
      {librarySkill && (
        <div
          className="lg-modal-scrim fixed inset-0 z-[85] flex items-center justify-center p-4"
          role="presentation"
          data-library-skill-modal={librarySkill.dir}
          onClick={() => setLibrarySkill(null)}
        >
          <div
            className="lg-modal-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={`技能详情：${librarySkill.name}`}
            data-liquid-glass="modal"
            style={{ width: "min(440px, 100%)", maxHeight: "86dvh" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="lg-modal-head">
              <div className="min-w-0 flex-1">
                <h2 className="lg-modal-title truncate">{librarySkill.name}</h2>
                <p className="mt-0.5 text-[10.5px] text-white/50">
                  {librarySkill.category} · {librarySkill.dir}
                </p>
              </div>
              <button
                type="button"
                aria-label="关闭技能详情"
                className="lg-modal-close"
                onClick={() => setLibrarySkill(null)}
              >
                <IconX size={16} />
              </button>
            </div>
            <div className="lg-modal-body space-y-2.5">
              <div className="shuting-skill-detail-cover">
                <SkillCover skill={librarySkill} hero />
              </div>
              <p className="rounded-[14px] bg-white/[0.06] px-3 py-2 text-[11.5px] leading-relaxed text-white/75">
                {plainSkillText(librarySkill.desc || "（暂无简介）")}
              </p>
              <SkillUsageTags skill={librarySkill} />
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[#8B84FF]/20 px-2.5 py-1 text-[10.5px] font-semibold text-[#C9C5FF]">
                  {libraryMdState === "loading"
                    ? "正在拉取 SKILL.md…"
                    : libraryMdState === "ready"
                      ? "SKILL.md 已加载（已缓存）"
                      : libraryMdState === "error"
                        ? "SKILL.md 未加载"
                        : "等待加载"}
                </span>
                <button
                  type="button"
                  aria-label="重新拉取 SKILL.md"
                  onClick={() => void openLibrarySkill(librarySkill)}
                  className="min-h-8 rounded-full border border-white/15 bg-white/[0.06] px-2.5 text-[10.5px] text-white/75"
                >
                  重试
                </button>
              </div>
              {libraryMdState === "error" && (
                <p role="alert" className="rounded-[12px] bg-amber-400/15 px-3 py-1.5 text-[10.5px] leading-relaxed text-amber-100">
                  {libraryMdError}
                </p>
              )}
              {libraryMdState === "ready" && (
                <div
                  className="shuting-skill-md-rendered max-h-[38dvh] overflow-y-auto rounded-[14px] p-3"
                  data-skill-rendered="true"
                >
                  <SkillMarkdown source={libraryMd} />
                </div>
              )}
              {libraryMdState === "loading" && (
                <div className="flex items-center justify-center gap-2 rounded-[14px] bg-black/25 py-8 text-[11.5px] text-white/55">
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/20 border-t-[#8B84FF]" />
                  正在从 GitHub 拉取真实 SKILL.md…
                </div>
              )}
              {libraryMdState === "error" && libraryMdError.startsWith("套用") && (
                <p role="alert" className="text-[11px] text-rose-200">{libraryMdError}</p>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="复制技能全文"
                  disabled={!libraryMd}
                  onClick={() => {
                    void (async () => {
                      try {
                        await navigator.clipboard.writeText(
                          markdownToPlainText(libraryMd) || plainSkillText(librarySkill.desc),
                        );
                        setCopiedLibrary(true);
                        window.setTimeout(() => setCopiedLibrary(false), 1500);
                      } catch {
                        /* clipboard unavailable */
                      }
                    })();
                  }}
                  className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.08] px-3 text-[11.5px] font-semibold text-white/80"
                >
                  {copiedLibrary ? <IconCheck size={13} /> : <IconDownload size={13} />}
                  {copiedLibrary ? "已复制" : "复制全文"}
                </button>
                <button
                  type="button"
                  aria-label="一键套用到画布"
                  disabled={skillApplyBusy}
                  onClick={() => void applyLibrarySkill()}
                  className="home-hero-cta flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-full px-4 text-[12.5px] font-bold transition disabled:opacity-50"
                >
                  <IconSparkles size={14} />
                  {skillApplyBusy ? "正在建画布…" : "一键套用到画布"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* v0.14.3: 首页「视频复刻」弹窗（自动搭到新画布） */}
      <VideoReplicaModal
        open={replicaOpen}
        onClose={() => setReplicaOpen(false)}
        context="home"
        onBuild={buildReplicaFromHome}
      />

      {/* v0.9.6: account-pool notice banner (quota auto-switch etc.) */}
      {poolNotice && (
        <div className="pointer-events-none fixed inset-x-0 top-3 z-[70] flex justify-center px-4">
          <div
            role="status"
            className="glass-strong pointer-events-auto max-w-md rounded-full px-4 py-2 text-center text-xs font-semibold leading-relaxed text-[var(--text)] shadow-lg"
          >
            {poolNotice}
          </div>
        </div>
      )}

      {/* ---- 精选提示词 preview modal（视频 / 图片提示词通用） ---- */}
      {xPrompt && (
        <div
          className="fixed inset-0 z-50 grid place-items-end bg-black/70 p-0 sm:place-items-center sm:p-4"
          onClick={() => setXPrompt(null)}
        >
          <div
            className="sheet-up flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[28px] border border-white/10 bg-[#111318] shadow-2xl sm:rounded-[28px]"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={`精选提示词：${xPrompt.title}`}
          >
            <div
              className={`home-media relative w-full shrink-0 overflow-hidden bg-black ${
                xPrompt.video ? "aspect-[3/4] max-h-[46dvh]" : "aspect-[4/5] max-h-[46dvh]"
              }`}
            >
              {xPrompt.video ? (
                <video
                  key={xPrompt.id}
                  ref={xVideoRef}
                  src={xPrompt.video}
                  poster={xPrompt.cover}
                  controls
                  autoPlay
                  loop
                  playsInline
                  preload="auto"
                  aria-label={xPrompt.coverAlt}
                  onVolumeChange={(e) => setXNeedsUnmute(e.currentTarget.muted)}
                  className="h-full w-full object-contain"
                />
              ) : (
                <img
                  src={xPrompt.cover}
                  alt={xPrompt.coverAlt}
                  decoding="async"
                  className="h-full w-full object-cover"
                />
              )}
              <span className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black via-black/50 to-transparent" />
              {xPrompt.video && xNeedsUnmute && (
                <button
                  type="button"
                  aria-label="点击开启视频声音"
                  onClick={() => {
                    const video = xVideoRef.current;
                    if (!video) return;
                    video.muted = false;
                    video.volume = 1;
                    setXNeedsUnmute(false);
                    void video.play().catch(() => {
                      /* native controls remain available for a manual tap */
                    });
                  }}
                  className="absolute left-3 top-3 z-10 inline-flex min-h-9 items-center gap-1.5 rounded-full bg-gradient-to-r from-[#33A8FF] to-[#0F7AF5] px-3.5 text-xs font-bold text-white shadow-[0_4px_12px_rgba(0,0,0,0.28)] transition active:scale-[0.97]"
                >
                  <IconVolume size={15} /> 点击开启声音
                </button>
              )}
              <button
                type="button"
                aria-label="关闭提示词预览"
                onClick={() => setXPrompt(null)}
                className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white transition hover:bg-black/75"
              >
                <IconX size={16} />
              </button>
              <div className="pointer-events-none absolute inset-x-0 bottom-0 p-4">
                <h2 className="text-xl font-bold leading-snug text-white">
                  {xPrompt.title}
                </h2>
              </div>
            </div>
            <div className="agent-scroll min-h-0 flex-1 overflow-y-auto p-4">
              <p className="text-sm leading-relaxed text-white/65">{xPrompt.subtitle}</p>
              <div className="mt-3 rounded-2xl border border-white/[0.08] bg-black/35 p-3.5">
                <p className="mb-1.5 text-[11px] font-semibold tracking-wide text-cyan-200">
                  完整提示词（{xPrompt.prompt.length} 字）
                </p>
                <p className="max-h-[34dvh] overflow-y-auto whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[#d5d9e3]">
                  {xPrompt.prompt}
                </p>
              </div>
              {xPrompt.sourceLabel && xPrompt.sourceUrl ? (
                <p className="mt-2 text-[11px] leading-relaxed text-white/35">
                  提示词与预览画面来自 {xPrompt.sourceLabel}（
                  <a
                    href={xPrompt.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-cyan-200/80 underline underline-offset-2"
                  >
                    查看原帖
                  </a>
                  {xPrompt.sourcePageUrl ? (
                    <>
                      {" · "}
                      <a
                        href={xPrompt.sourcePageUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-cyan-200/80 underline underline-offset-2"
                      >
                        提示词库
                      </a>
                    </>
                  ) : null}
                  ）。
                </p>
              ) : xPrompt.authorHandle && xPrompt.sourceUrl ? (
                <p className="mt-2 text-[11px] leading-relaxed text-white/35">
                  提示词与预览画面来自 {xPrompt.authorHandle} 的 X 帖子（
                  <a
                    href={xPrompt.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-cyan-200/80 underline underline-offset-2"
                  >
                    查看原帖
                  </a>
                  ）。
                </p>
              ) : (
                <p className="mt-2 text-[11px] leading-relaxed text-white/35">
                  {xPrompt.kind === "image" ? "图片提示词" : "视频提示词"} · 点下方「装入输入框」直接去创作台生成。
                </p>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-white/[0.08] p-3.5">
              <button
                type="button"
                aria-label="把提示词装入输入框"
                onClick={() => loadXPrompt(xPrompt)}
                className="min-h-11 flex-1 rounded-full bg-gradient-to-r from-[#33A8FF] to-[#0F7AF5] px-4 text-sm font-bold text-white transition active:scale-[0.98]"
              >
                装入输入框
              </button>
              <button
                type="button"
                aria-label="复制完整提示词"
                onClick={() => {
                  void copyTextToClipboard(xPrompt.prompt).then((ok) => setXCopied(ok));
                }}
                className="min-h-11 rounded-full border border-white/15 px-4 text-sm font-semibold text-white/85 transition hover:bg-white/10"
              >
                {xCopied ? "已复制 ✓" : "复制提示词"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---- detail modal (制作过程) ---- */}
      {detail && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-3 sm:p-4"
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
                <div className="home-media relative aspect-[16/8] w-full overflow-hidden bg-[#0a101d]">
                  {detailCanvas.thumbnailUrl ? (
                    <MediaImg
                      src={detailCanvas.thumbnailUrl}
                      alt={`${detailCanvas.title} 封面`}
                      loading="lazy"
                      decoding="async"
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
                    className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white transition hover:bg-black/75"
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
                    <span>
                      {detailCanvas.nodeCount} 个节点 · {detailCanvas.edgeCount ?? 0} 条连线
                      {detailCanvas.groupCount ? ` · ${detailCanvas.groupCount} 个编组` : ""}
                    </span>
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
                        onClick={() => openMine(detailCanvas, { openPublish: true })}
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
                        setTab("works");
                        setWorksTab("mine");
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
                <div className="home-media relative aspect-[16/8] w-full overflow-hidden bg-[#14161c]">
                  <img
                    src={detail.example.cover}
                    alt={detail.example.coverAlt}
                    loading="lazy"
                    decoding="async"
                    onError={(e) => {
                      e.currentTarget.style.visibility = "hidden";
                    }}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    aria-label="关闭制作过程"
                    onClick={() => setDetail(null)}
                    className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-black/55 text-white transition hover:bg-black/75"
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
                  <h3 className="mt-5 text-sm font-semibold text-white">制作过程</h3>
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

      {/* ---- rename / edit project title modal (recent projects) ---- */}
      {renameModalCanvas && (
        <div
          className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4"
          onClick={() => {
            if (!renameBusy) setRenameModalCanvas(null);
          }}
        >
          <div
            className="glass-strong sheet-up w-full max-w-sm space-y-3 rounded-[28px] p-5"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={`重命名项目：${renameModalCanvas.title}`}
          >
            <h2 className="text-base font-semibold">重命名 / 编辑项目</h2>
            <p className="text-xs leading-relaxed text-[var(--dim)]">
              修改后立即保存到本机；画布里的标题也会同步更新。
            </p>
            <input
              ref={renameModalInputRef}
              aria-label={`项目新名称：${renameModalCanvas.title}`}
              value={renameValue}
              {...FIELDS.renameCanvas.title}
              disabled={renameBusy}
              maxLength={120}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void saveRenameModal();
                if (e.key === "Escape" && !renameBusy) setRenameModalCanvas(null);
              }}
              className="min-h-11 w-full rounded-2xl border border-cyan-300/50 bg-white/85 px-4 text-sm text-[#0a2239] outline-none focus:border-cyan-300"
            />
            {renameError && (
              <p role="alert" className="rounded-2xl border border-rose-300/25 bg-rose-500/10 px-3.5 py-2.5 text-xs leading-relaxed text-rose-200">
                {renameError}
              </p>
            )}
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                aria-label="取消重命名"
                disabled={renameBusy}
                onClick={() => setRenameModalCanvas(null)}
                className="min-h-11 flex-1 rounded-full border border-white/10 px-4 py-2.5 text-sm transition hover:bg-white/5 disabled:opacity-60"
              >
                取消
              </button>
              <button
                type="button"
                aria-label="保存项目名称"
                disabled={renameBusy}
                onClick={() => void saveRenameModal()}
                className="min-h-11 flex-1 rounded-full bg-gradient-to-r from-[#33A8FF] to-[#0F7AF5] px-4 py-2.5 text-sm font-semibold text-white transition active:scale-[0.98] disabled:opacity-60"
              >
                {renameBusy ? "正在保存…" : "保存"}
              </button>
            </div>
          </div>
        </div>
      )}

      {manageOpen && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4" onClick={() => { if (!manageBusy) setManageOpen(false); }}>
          <div className="glass-strong sheet-up flex max-h-[85vh] w-full max-w-md flex-col space-y-3 rounded-[28px] p-5" data-liquid-glass="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="管理项目">
            <h2 className="text-base font-semibold">管理项目（已选 {manageSelected.length} / {sortedCanvases.length}）</h2>
            <div className="flex gap-2">
              <button type="button" aria-label="全选项目" disabled={manageBusy} onClick={() => setManageSelected(sortedCanvases.map((c) => c.id))} className="min-h-9 rounded-full border border-white/10 px-3 text-sm disabled:opacity-60">全选</button>
              <button type="button" aria-label="取消全选项目" disabled={manageBusy} onClick={() => setManageSelected([])} className="min-h-9 rounded-full border border-white/10 px-3 text-sm disabled:opacity-60">取消全选</button>
            </div>
            <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto">
              {sortedCanvases.map((c) => (
                <label key={c.id} className="flex cursor-pointer items-center gap-2.5 rounded-2xl bg-white/[0.05] px-3.5 py-2.5 text-sm">
                  <input type="checkbox" aria-label={`选择项目：${c.title}`} checked={manageSelected.includes(c.id)} disabled={manageBusy} onChange={(e) => setManageSelected((list) => e.target.checked ? [...list, c.id] : list.filter((id) => id !== c.id))} />
                  <span className="min-w-0 flex-1 truncate">{c.title}</span>
                  <span className="shrink-0 text-xs text-white/45">{c.nodeCount} 节点</span>
                </label>
              ))}
            </div>
            {manageError && <p role="alert" className="rounded-2xl border border-rose-300/25 bg-rose-500/10 px-3.5 py-2.5 text-sm text-rose-200">{manageError}</p>}
            {manageConfirm ? (
              <div className="flex gap-2">
                <button type="button" aria-label="取消批量删除" disabled={manageBusy} onClick={() => setManageConfirm(false)} className="min-h-11 flex-1 rounded-full border border-white/10 px-4 text-sm disabled:opacity-60">取消</button>
                <button type="button" aria-label="确认批量删除项目" disabled={manageBusy} onClick={() => void batchDeleteManaged()} className="min-h-11 flex-1 rounded-full bg-rose-500 px-4 text-sm font-semibold text-white disabled:opacity-60">{manageBusy ? "正在删除…" : `确认删除 ${manageSelected.length} 张`}</button>
              </div>
            ) : (
              <div className="flex gap-2">
                <button type="button" aria-label="关闭管理项目" disabled={manageBusy} onClick={() => setManageOpen(false)} className="min-h-11 flex-1 rounded-full border border-white/10 px-4 text-sm disabled:opacity-60">关闭</button>
                <button type="button" aria-label="批量删除所选项目" disabled={!manageSelected.length || manageBusy} onClick={() => setManageConfirm(true)} className="min-h-11 flex-1 rounded-full bg-rose-500 px-4 text-sm font-semibold text-white disabled:opacity-60">批量删除（{manageSelected.length}）</button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---- delete confirm ---- */}
      {deleting && (
        <div
          className="fixed inset-0 z-[60] grid place-items-center bg-black/70 p-4"
          onClick={() => {
            if (!deleteBusy) setDeleting(null);
          }}
        >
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

      {/* ---- 客户端下载 modal（v0.14.12：仅安卓 App / Windows，应用内直下，不跳浏览器、不暴露仓库） ---- */}
      {downloadsOpen && (() => {
        const rows: Array<{ kind: ClientDownloadKind; title: string; iconClass: string }> = [
          {
            kind: "android",
            title: `安卓 App · v${versionName}`,
            iconClass: "bg-gradient-to-br from-[#33A8FF] to-[#0F7AF5] text-black",
          },
          { kind: "windows", title: "Windows · v0.14.14", iconClass: "bg-white text-black" },
        ];
        const dl = clientDownload;
        return (
          <div
            className="fixed inset-0 z-50 grid place-items-end bg-black/60 p-3 sm:place-items-center"
            role="dialog"
            aria-modal="true"
            aria-label="客户端下载"
            data-client-download-modal="true"
            onClick={() => setDownloadsOpen(false)}
          >
            <div
              className="sheet-up w-full max-w-md rounded-[24px] border border-white/10 bg-[#111318] p-5 text-white shadow-2xl"
              data-liquid-glass="modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-extrabold">客户端下载</h2>
                  <p className="mt-0.5 text-[11px] text-white/45">应用内直接下载 · 不跳浏览器</p>
                </div>
                <button
                  type="button"
                  aria-label="关闭客户端下载"
                  onClick={() => setDownloadsOpen(false)}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-white/60 transition hover:bg-white/10"
                >
                  <IconX size={17} />
                </button>
              </div>
              <div className="mt-4 space-y-2.5">
                {rows.map((row) => {
                  const isCurrent = nativeHost === row.kind;
                  const mine = dl && dl.kind === row.kind ? dl : null;
                  const busy = mine?.status === "downloading";
                  return (
                    <button
                      key={row.kind}
                      type="button"
                      aria-label={
                        isCurrent
                          ? `${row.title} 使用中`
                          : `下载${row.kind === "android" ? "安卓 App" : "Windows"}客户端`
                      }
                      data-client-kind={row.kind}
                      data-client-current={isCurrent ? "true" : "false"}
                      disabled={isCurrent || Boolean(busy)}
                      onClick={() => startClientDownload(row.kind)}
                      className="client-download-row"
                    >
                      <span
                        className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${row.iconClass}`}
                      >
                        <IconDownload size={18} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-bold">{row.title}</span>
                        {mine?.status === "downloading" && (
                          <>
                            <span
                              className="mt-0.5 block text-[11px] text-white/60"
                              data-client-progress-text={mine.progress}
                            >
                              正在下载… {mine.progress >= 0 ? `${mine.progress}%` : "连接中"}
                            </span>
                            <span className="client-download-progress">
                              <span
                                style={{
                                  width: `${mine.progress >= 0 ? Math.max(4, mine.progress) : 8}%`,
                                }}
                              />
                            </span>
                          </>
                        )}
                        {mine?.status === "done" && (
                          <span className="mt-0.5 block text-[11px] text-emerald-200">
                            已保存到系统「下载」文件夹
                          </span>
                        )}
                        {mine?.status === "error" && (
                          <span className="mt-0.5 block text-[11px] text-rose-200">{mine.message}</span>
                        )}
                      </span>
                      {isCurrent ? (
                        <span className="shrink-0 text-[13px] font-semibold text-cyan-200">使用中</span>
                      ) : (
                        <span className="shrink-0 text-[13px] font-semibold text-cyan-200">
                          {busy
                            ? mine.progress >= 0
                              ? `${mine.progress}%`
                              : "下载中"
                            : mine?.status === "done"
                              ? "已下载"
                              : mine?.status === "error"
                                ? "重试"
                                : "下载"}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              {dl && (
                <div
                  className={`client-download-status${dl.status === "error" ? " is-error" : ""}`}
                  role="status"
                  data-client-download-status={dl.status}
                >
                  {dl.status === "downloading"
                    ? `${dl.kind === "android" ? "安卓 App" : "Windows"}：${dl.message}${
                        dl.progress >= 0 ? ` ${dl.progress}%` : ""
                      }`
                    : dl.message}
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {apiKeysOpen && (
        <Suspense fallback={null}>
          <ApiKeysPanel onClose={() => setApiKeysOpen(false)} />
        </Suspense>
      )}
      {backendOpen && (
        <BackendSettings
          onClose={() => {
            setBackendOpen(false);
            // Switching between 离线本地 / 后端 / Muse.ai modes changes where
            // the canvas list comes from: refresh right away.
            void load();
          }}
        />
      )}
    </div>
  );
}

// Small cloud-check glyph used by the Muse.ai status pills / login buttons.
function MuseCloudIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M7.5 18.5h9.2a4.3 4.3 0 0 0 .6-8.56 6 6 0 0 0-11.6 1.86A3.4 3.4 0 0 0 7.5 18.5Z" />
      <path d="m9.2 12.8 2 2 3.6-3.8" />
    </svg>
  );
}
