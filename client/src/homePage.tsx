// Home page = 创作台 (2026-12-20, 参考 huasheng.cn 花生 AI 首页形态
// 按用户要求重写广场): 大标题 + 大输入框（上传/技能/音色/画幅/语音/
// 发送，发送直达 Agent 全自动建画布），下方 16 张精选技能横卡（缩略图
// +标题+简介+标签+输入/产出/耗时/规格），再下推荐案例/我的作品双
// 页签视频卡（做同款/查看制作）。保留：我的作品（打开/重命名/删除）、
// 待发布、新建空白画布、推荐案例同款建链与制作详情。浏览数是本机
// 打开次数，本地存储从 0 开始，不编造作者与播放量。

import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { actionFields } from "./standalone/fields";
import { fileToBase64 } from "./standalone/client";
import { isLocalStandaloneMode, localOfflineMessage } from "./standalone/backend";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { BackendSettings } from "./backendSettings";
import { useDeviceTier } from "./adaptive";
import {
INSPIRATIONS,
type Inspiration,
type InspirationPlanNode,
} from "./creationFlow";
import {
IconArrowUp,
IconCanvasTab,
IconCheck,
IconDownload,
IconEye,
IconFilm,
IconLayers,
IconPencil,
IconPlay,
IconPlus,
IconSearch,
IconSparkles,
IconTrash,
IconUpload,
IconVolume,
IconWand,
IconX,
} from "./icons";
import { VoiceInputButton } from "./voiceInput";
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

// 精选技能横卡 (2026-12-20, 参考 huasheng.cn 花生 AI 首页形态重写
// 广场为创作台): 16 张精选技能，缩略图+标题+简介+标签+输入/产出/
// 耗时/规格，点卡把技能装进上方大输入框，发送直达 Agent 全自动
// 建画布。技能本体在 skillCenter.tsx CORE_SKILLS + 服务端
// SKILL_GUIDES，这里只放首页展示与示例句。
type FeaturedSkill = {
  name: string;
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
    name: "电商套图",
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

/* 顶部打字机标语（2026-12-20 用户指定位置：顶栏与大标题之间
   居中）：逐字打出 → 停留 → 逐字删掉 → 再打，不间断循环，
   光标常闪。不可见全文占位，起始位置固定不跳动。 */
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
  return (
    <p
      aria-label={SLOGAN}
      className="mt-4 flex h-9 items-center justify-center text-center text-[clamp(12px,3.9vw,26px)] font-bold leading-none tracking-wide text-[#2b2118] sm:mt-10 sm:h-11"
    >
      <span aria-hidden="true" className="relative inline-block whitespace-nowrap">
        <span className="invisible">
          {SLOGAN}
          <span className="ml-1 inline-block h-[1.05em] w-[3px]" />
        </span>
        <span className="absolute left-0 top-0">
          <span className="text-[#e86a17]">{typed.slice(0, SLOGAN_BRAND_LEN)}</span>
          {typed.slice(SLOGAN_BRAND_LEN)}
          <span className="typewriter-cursor ml-1 inline-block h-[1.05em] w-[3px] rounded-full bg-[#e86a17] align-[-0.14em]" />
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
    opts?: { openPublish?: boolean; agentSessionId?: string },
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
  const [apiKeysOpen, setApiKeysOpen] = useState(false);
  const [backendOpen, setBackendOpen] = useState(false);
  const [downloadsOpen, setDownloadsOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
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
  const [worksTab, setWorksTab] = useState<"recommended" | "mine">(
    "recommended",
  );
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [views, setViews] = useState<Record<string, number>>(readViews);
  const [detail, setDetail] = useState<PlazaCard | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [applyError, setApplyError] = useState("");
  // 创作台输入框：想法 + 技能 + 音色 + 画幅 + 参考素材
  const [prompt, setPrompt] = useState("");
  const [skill, setSkill] = useState("");
  const [voice, setVoice] = useState<string>("智能音色");
  const [aspect, setAspect] = useState<"9:16" | "16:9" | "1:1">("9:16");
  const [files, setFiles] = useState<File[]>([]);
  const [menu, setMenu] = useState<"skill" | "voice" | null>(null);
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState("");
  const promptRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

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
    // Static first paint first: the creation desk renders from
    // cache/skeleton immediately; the server list fills in after
    // the first frame so a slow action never hangs the home page.
    const t = window.setTimeout(() => void load(), 350);
    return () => window.clearTimeout(t);
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const editing = Boolean(
        target?.closest("input, textarea, select, [contenteditable]"),
      );
      if (e.key === "Escape") {
        setMenu(null);
        setMobileMenuOpen(false);
        return;
      }
      if (editing) return;
      if (e.key === "/" && !mobileMenuOpen) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileMenuOpen]);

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

  // 画布库导入导出备份： whole-library backup download + restore
  // as new canvases (never overwrites), per-canvas export too.
  const [libraryBusy, setLibraryBusy] = useState(false);
  const [libraryNote, setLibraryNote] = useState("");
  const libraryFileRef = useRef<HTMLInputElement | null>(null);

  const downloadJson = useCallback((filename: string, payload: unknown) => {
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
              "画布库备份：在主页「我的作品」点「导入备份」选这个文件恢复（导入为新画布，不覆盖现有）。媒体文件在空间链接里，文档内含链接。",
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

  const filteredMine = useMemo<CanvasSummary[]>(() => {
    const q = query.trim().toLowerCase();
    return (canvases ?? []).filter(
      (c) => !q || c.title.toLowerCase().includes(q),
    );
  }, [canvases, query]);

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

  const featuredSkill = FEATURED_SKILLS.find((s) => s.name === skill);

  const pickSkill = useCallback(
    (item: FeaturedSkill) => {
      setSkill(item.name);
      setMenu(null);
      setComposerError("");
      setPrompt((cur) => (cur.trim() ? cur : item.example));
      document
        .getElementById("home-composer")
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
      window.setTimeout(() => promptRef.current?.focus(), 350);
    },
    [],
  );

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
      promptRef.current?.focus();
      return;
    }
    // 离线本地模式（独立版未配置后端地址）：AI 自动建画布需要后端，
    // 不白建一张空画布，直接给出能照着操作的提示。
    if (isLocalStandaloneMode()) {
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

  const renderMineCard = (canvas: CanvasSummary) => (
    <article
      key={canvas.id}
      className="overflow-hidden rounded-3xl bg-white shadow-[0_2px_16px_rgba(80,55,20,0.08)] ring-1 ring-black/[0.04]"
      aria-label={`我的作品：${canvas.title}`}
    >
      <button
        type="button"
        aria-label={`打开画布：${canvas.title}，${canvas.nodeCount} 个节点`}
        onClick={() => openMine(canvas)}
        className="group relative block w-full text-left"
      >
        <span className="relative block aspect-video w-full overflow-hidden bg-[#efe7d8]">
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
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[#b98a4e]"
              style={{
                backgroundImage:
                  "radial-gradient(circle, rgba(185,138,78,0.35) 1.1px, transparent 1.3px)",
                backgroundSize: "22px 22px",
              }}
            >
              <IconCanvasTab size={34} />
              <span className="text-xs text-[#8a7a63]">
                {canvas.nodeCount === 0 ? "空白画布" : "暂无封面"}
              </span>
            </span>
          )}
          <span className="absolute left-2.5 top-2.5 rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
            我的作品
          </span>
          <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
            {canvas.nodeCount} 节点 · {canvas.edgeCount ?? 0} 连线
          </span>
          {canvas.publishPendingCount > 0 && (
            <span className="absolute bottom-2.5 left-2.5 rounded-md bg-rose-500 px-2 py-0.5 text-[11px] font-semibold text-white">
              待发布 {canvas.publishPendingCount}
            </span>
          )}
          {openingId === canvas.id && (
            <span className="absolute inset-0 grid place-items-center bg-black/55 text-sm font-semibold text-white">
              正在打开…
            </span>
          )}
        </span>
      </button>
      <div className="p-4">
        <h3 className="truncate text-[15px] font-semibold leading-snug text-[#2b2118]">
          {canvas.title}
        </h3>
        <p className="mt-1 flex items-center gap-2 text-[13px] text-[#8a7a63]">
          <span className="flex shrink-0 items-center gap-1" title="本机浏览次数">
            <IconEye size={14} />
            {views[`mine-${canvas.id}`] ?? 0}
          </span>
          <span className="min-w-0 flex-1 truncate">
            更新于 {formatUpdated(canvas.updatedAt)}
          </span>
        </p>
        {renamingId === canvas.id ? (
          <div className="mt-3">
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
                className="min-h-10 min-w-0 flex-1 rounded-full border border-orange-300 bg-orange-50 px-3.5 text-sm text-[#2b2118] outline-none focus:border-orange-400"
              />
              <button
                type="button"
                aria-label={`保存画布名称：${canvas.title}`}
                disabled={renameBusy}
                onClick={() => void saveRename(canvas)}
                className="flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-[#2b2118] px-3.5 text-sm font-semibold text-white transition hover:brightness-125 disabled:opacity-60"
              >
                <IconCheck size={15} />
                保存
              </button>
              <button
                type="button"
                aria-label="取消改名"
                disabled={renameBusy}
                onClick={() => setRenamingId(null)}
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-black/10 text-[#8a7a63] transition hover:bg-black/[0.04] disabled:opacity-60"
              >
                <IconX size={16} />
              </button>
            </div>
            {renameError && (
              <p role="alert" className="px-1.5 pt-2 text-xs leading-relaxed text-rose-600">
                {renameError}
              </p>
            )}
          </div>
        ) : (
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              aria-label={`进入画布：${canvas.title}`}
              onClick={() => openMine(canvas)}
              className="min-h-10 flex-1 rounded-full bg-[#e86a17] px-3 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98]"
            >
              打开画布
            </button>
            <button
              type="button"
              aria-label={`查看制作过程：${canvas.title}`}
              onClick={() => {
                bumpView(`mine-${canvas.id}`);
                setDetail({ kind: "mine", canvas });
              }}
              className="flex min-h-10 shrink-0 items-center gap-1 rounded-full border border-black/10 px-3 text-[13px] text-[#5c4d3a] transition hover:bg-black/[0.04]"
            >
              <IconLayers size={14} />
              查看制作
            </button>
            <button
              type="button"
              aria-label={`重命名画布：${canvas.title}`}
              onClick={() => startRename(canvas)}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-black/10 text-[#5c4d3a] transition hover:bg-black/[0.04]"
            >
              <IconPencil size={15} />
            </button>
            <button
              type="button"
              aria-label={`导出画布备份：${canvas.title}`}
              title="导出这张画布的备份 JSON"
              disabled={libraryBusy}
              onClick={() => void exportLibrary(canvas)}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-black/10 text-[#5c4d3a] transition hover:bg-black/[0.04] disabled:opacity-50"
            >
              <IconDownload size={15} />
            </button>
            <button
              type="button"
              aria-label={`删除画布：${canvas.title}`}
              onClick={() => {
                setDeleting(canvas);
                setDeleteError("");
              }}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-black/10 text-[#5c4d3a] transition hover:bg-rose-50 hover:text-rose-600"
            >
              <IconTrash size={15} />
            </button>
          </div>
        )}
      </div>
    </article>
  );

  const renderExampleCard = (example: PlazaExample) => (
    <article
      key={example.id}
      className="overflow-hidden rounded-3xl bg-white shadow-[0_2px_16px_rgba(80,55,20,0.08)] ring-1 ring-black/[0.04]"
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
        className="group relative block w-full text-left"
      >
        <span className="relative block aspect-video w-full overflow-hidden bg-[#efe7d8]">
          <img
            src={example.cover}
            alt={example.coverAlt}
            loading="lazy"
            decoding="async"
            onError={(e) => { e.currentTarget.style.visibility = "hidden"; }}
            className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
          <span className="absolute inset-0 grid place-items-center">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-black/45 text-white backdrop-blur-sm transition group-hover:scale-110">
              <IconPlay size={20} />
            </span>
          </span>
          <span className="absolute left-2.5 top-2.5 rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-medium text-amber-200 backdrop-blur-sm">
            推荐案例
          </span>
          <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
            {example.category} · {example.plan.length} 节点
          </span>
        </span>
      </button>
      <div className="p-4">
        <h3 className="truncate text-[15px] font-semibold leading-snug text-[#2b2118]">
          {example.title}
        </h3>
        <p className="mt-1 line-clamp-2 min-h-[2.5rem] text-[13px] leading-relaxed text-[#8a7a63]">
          {example.desc}
        </p>
        <p className="mt-1 flex items-center gap-2 text-[13px] text-[#8a7a63]">
          <span className="flex shrink-0 items-center gap-1" title="本机浏览次数">
            <IconEye size={14} />
            {views[example.id] ?? 0}
          </span>
          <span className="min-w-0 flex-1 truncate">{inputConstraint(example)}</span>
        </p>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            aria-label={`做同款新建画布：${example.title}`}
            disabled={applyingId !== null}
            onClick={() => void applyExample(example)}
            className="min-h-10 flex-1 rounded-full bg-[#e86a17] px-3 text-sm font-semibold text-white transition hover:brightness-110 active:scale-[0.98] disabled:opacity-60"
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
            className="flex min-h-10 shrink-0 items-center gap-1 rounded-full border border-black/10 px-3 text-[13px] text-[#5c4d3a] transition hover:bg-black/[0.04]"
          >
            <IconLayers size={14} />
            查看制作
          </button>
        </div>
      </div>
    </article>
  );

  return (
    <div
      className="h-dvh overflow-y-auto overflow-x-hidden text-[#2b2118]"
      data-device-tier={tier}
      style={{
        background:
          "radial-gradient(90% 480px at 50% -80px, #ffe3c2 0%, transparent 60%), linear-gradient(180deg, #faf5ec 0%, #f6efe3 100%)",
      }}
    >
      <div className="mx-auto w-full max-w-[1240px] px-4 pb-16 pt-safe-offset-4 sm:px-6">
        {/* 顶栏：手机一屏一行（品牌 + 待发布 + 新建 + 更多），三端下载 / API Key / 后端收进「更多」 */}
        <header className="flex items-center gap-2">
          <span className="flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-white/80 p-1.5 text-sm font-semibold shadow-sm ring-1 ring-black/[0.04] sm:py-1.5 sm:pl-2 sm:pr-3.5">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-[#e86a17] text-white">
              <IconSparkles size={15} />
            </span>
            <span className="max-sm:hidden">创作台</span>
          </span>
          <span className="min-w-0 flex-1 truncate text-[13px] text-[#8a7a63] max-sm:hidden">
            {canvases ? `我的画布 ${canvases.length} 个` : ""}
            {refreshing && canvases
              ? loadAttempt > 1
                ? ` · 正在重新连接（第 ${loadAttempt} 次）…`
                : " · 正在刷新…"
              : ""}
          </span>
          <span className="flex-1 sm:hidden" />
          <div className="hidden items-center gap-2 sm:flex">
            <button
              type="button"
              aria-label="打开三端下载：安卓、Windows 安装包与网页端说明"
              onClick={() => setDownloadsOpen(true)}
              className="flex min-h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#e86a17] px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:brightness-110 active:scale-[0.98]"
            >
              <IconDownload size={15} />
              三端下载
            </button>
            <button
              type="button"
              aria-label="打开 API Key 设置中心"
              onClick={() => setApiKeysOpen(true)}
              className="flex min-h-10 shrink-0 items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#2b2118] shadow-sm ring-1 ring-black/[0.05] transition hover:bg-orange-50 active:scale-[0.98]"
            >
              API Key
            </button>
            <button
              type="button"
              aria-label="打开后端 / 流量池地址设置"
              onClick={() => setBackendOpen(true)}
              className="flex min-h-10 shrink-0 items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-[#2b2118] shadow-sm ring-1 ring-black/[0.05] transition hover:bg-orange-50 active:scale-[0.98]"
            >
              后端
            </button>
          </div>
          <button
            type="button"
            aria-label={`打开待发布中心（共 ${publishPendingTotal} 条待发）`}
            disabled={!canvases || canvases.length === 0}
            onClick={() => {
              if (!canvases || canvases.length === 0) return;
              const target =
                canvases.find((c) => c.publishPendingCount > 0) ?? canvases[0];
              if (target) openMine(target, { openPublish: true });
            }}
            className="flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-white px-2.5 py-2 text-xs font-semibold text-[#2b2118] shadow-sm ring-1 ring-black/[0.05] transition hover:bg-orange-50 active:scale-[0.98] disabled:opacity-50 sm:gap-2 sm:px-4 sm:text-sm"
          >
            <span className="max-sm:hidden"><IconFilm size={16} /></span>
            待发布
            <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white sm:px-2 sm:text-xs">
              {publishPendingTotal}
            </span>
          </button>
          <button
            type="button"
            aria-label="新建空白画布"
            disabled={creating}
            onClick={() => void createBlank()}
            className="flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-[#2b2118] px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:brightness-125 active:scale-[0.98] disabled:opacity-60 sm:gap-2 sm:px-4 sm:text-sm"
          >
            <IconPlus size={15} />
            {creating ? "正在新建…" : (<><span className="sm:hidden">新建</span><span className="max-sm:hidden">新建画布</span></>)}
          </button>
          <div className="relative shrink-0 sm:hidden">
            <button
              type="button"
              aria-label="更多设置：三端下载、API Key、后端"
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((open) => !open)}
              className="grid h-10 w-10 place-items-center rounded-full bg-white text-[#2b2118] shadow-sm ring-1 ring-black/[0.05] transition hover:bg-orange-50 active:scale-[0.98]"
            >
              <span className="text-base font-bold leading-none tracking-[0.18em]" aria-hidden="true">···</span>
            </button>
            {mobileMenuOpen && (
              <>
                <button
                  type="button"
                  aria-label="关闭更多菜单"
                  className="fixed inset-0 z-30 cursor-default"
                  onClick={() => setMobileMenuOpen(false)}
                />
                <div
                  className="glass-pop-center absolute right-0 top-full z-40 mt-2 w-48 rounded-2xl bg-white p-1.5 shadow-[0_18px_50px_rgba(80,55,20,0.25)] ring-1 ring-black/[0.06]"
                  role="menu"
                  aria-label="更多设置"
                >
                  <button
                    type="button"
                    role="menuitem"
                    aria-label="打开三端下载：安卓、Windows 安装包与网页端说明"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setDownloadsOpen(true);
                    }}
                    className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-[#2b2118] transition hover:bg-orange-50"
                  >
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#e86a17] text-white">
                      <IconDownload size={14} />
                    </span>
                    三端下载
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-label="打开 API Key 设置中心"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setApiKeysOpen(true);
                    }}
                    className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-[#2b2118] transition hover:bg-orange-50"
                  >
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-orange-100 text-[11px] font-bold text-[#b44d08]">
                      Key
                    </span>
                    API Key
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    aria-label="打开后端 / 流量池地址设置"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setBackendOpen(true);
                    }}
                    className="flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-left text-sm font-medium text-[#2b2118] transition hover:bg-orange-50"
                  >
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-orange-100 text-[11px] font-bold text-[#b44d08]">
                      后
                    </span>
                    后端
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        {/* 打字机标语：顶栏下方居中，不间断循环 */}
        <TypewriterSlogan />

        {/* 大标题 + 大输入框 */}
        <section className="mx-auto mt-3 max-w-3xl text-center sm:mt-6" aria-label="创作台输入">
          <h1 className="text-balance text-[clamp(24px,7.2vw,34px)] font-extrabold leading-[1.16] tracking-tight sm:text-[46px] sm:leading-tight">
            <span className="inline-block">一句话，</span><span className="inline-block">做成一条视频</span>
          </h1>
          <p className="mx-auto mt-2.5 max-w-xl text-balance text-[14px] leading-relaxed text-[#7a6a55] sm:mt-3 sm:text-[15px]">
            选个技能、说清想法，Agent 全自动建画布、生成画面、配音、合成成片再出封面，你只管看结果。
          </p>

          <div
            id="home-composer"
            className="relative mt-4 scroll-mt-24 rounded-[26px] bg-white p-3 text-left shadow-[0_14px_40px_rgba(120,72,20,0.14)] ring-1 ring-black/[0.05] sm:mt-7 sm:rounded-[28px] sm:p-4 sm:shadow-[0_18px_50px_rgba(120,72,20,0.16)]"
          >
            {actionError && (
              <p role="alert" className="mb-2.5 rounded-2xl bg-rose-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-rose-700 ring-1 ring-rose-200">
                {actionError}
              </p>
            )}
            {skill && (
              <p className="mb-2 flex items-center gap-2 px-1.5">
                <span className="flex items-center gap-1.5 rounded-full bg-orange-100 px-3 py-1 text-[13px] font-semibold text-[#b44d08]">
                  <IconWand size={13} /> /{skill}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs text-[#8a7a63]">
                  {featuredSkill
                    ? `输入：${featuredSkill.input} · 产出：${featuredSkill.output} · ${featuredSkill.duration} · ${featuredSkill.spec}`
                    : ""}
                </span>
                <button
                  type="button"
                  aria-label="取消已选技能"
                  onClick={() => setSkill("")}
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[#8a7a63] transition hover:bg-black/[0.05]"
                >
                  <IconX size={15} />
                </button>
              </p>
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
              rows={2}
              placeholder={
                featuredSkill?.placeholder ??
                "说说你想做什么：口播、知识动画、短剧、电商套图……一句话就行"
              }
              className="min-h-[76px] w-full resize-none rounded-2xl bg-transparent px-1.5 py-1 text-base leading-relaxed text-[#2b2118] outline-none placeholder:text-[#b3a48d] sm:min-h-[96px] sm:px-2 sm:py-1.5"
            />
            {files.length > 0 && (
              <ul className="mt-1 flex flex-wrap gap-1.5 px-1" aria-label="已选参考素材">
                {files.map((file, i) => (
                  <li
                    key={`${file.name}-${i}`}
                    className="flex max-w-[220px] items-center gap-1.5 rounded-full bg-orange-50 py-1 pl-3 pr-1 text-xs text-[#7a4a1e] ring-1 ring-orange-200"
                  >
                    <span className="truncate">{file.name}</span>
                    <button
                      type="button"
                      aria-label={`移除参考素材：${file.name}`}
                      onClick={() =>
                        setFiles((list) => list.filter((_, j) => j !== i))
                      }
                      className="grid h-6 w-6 shrink-0 place-items-center rounded-full transition hover:bg-orange-100"
                    >
                      <IconX size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {composerError && (
              <p role="alert" className="mx-1 mt-2 rounded-2xl bg-rose-50 px-3.5 py-2.5 text-[13px] leading-relaxed text-rose-700 ring-1 ring-rose-200">
                {composerError}
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1.5 sm:mt-2.5">
              <button
                type="button"
                aria-label="上传参考素材（图片/视频/音频）"
                onClick={() => fileRef.current?.click()}
                className="flex min-h-9 items-center gap-1.5 rounded-full border border-black/10 px-3 text-[13px] text-[#5c4d3a] transition hover:bg-orange-50 sm:min-h-10 sm:px-3.5 sm:text-sm"
              >
                <IconUpload size={15} />
                上传
                {files.length > 0 && (
                  <span className="rounded-full bg-[#e86a17] px-1.5 text-[11px] font-bold leading-4 text-white">
                    {files.length}
                  </span>
                )}
              </button>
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
              <div className="relative">
                <button
                  type="button"
                  aria-label={skill ? `已选技能：${skill}，点击更换` : "选择技能"}
                  aria-expanded={menu === "skill"}
                  onClick={() => setMenu(menu === "skill" ? null : "skill")}
                  className={`flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] transition sm:min-h-10 sm:px-3.5 sm:text-sm ${
                    skill
                      ? "border-orange-300 bg-orange-100 font-semibold text-[#b44d08]"
                      : "border-black/10 text-[#5c4d3a] hover:bg-orange-50"
                  }`}
                >
                  <IconWand size={15} />
                  {skill || "技能"}
                </button>
                {menu === "skill" && (
                  <div
                    className="absolute bottom-full left-0 z-30 mb-2 max-h-[320px] w-[min(280px,calc(100vw-120px))] overflow-y-auto rounded-3xl bg-white p-2 shadow-[0_18px_50px_rgba(80,55,20,0.25)] ring-1 ring-black/[0.06] sm:w-[280px]"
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
                      className="flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 text-left text-sm text-[#5c4d3a] transition hover:bg-orange-50"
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
                        className={`flex min-h-11 w-full items-center gap-2.5 rounded-2xl px-2.5 text-left transition hover:bg-orange-50 ${
                          skill === item.name ? "bg-orange-100" : ""
                        }`}
                      >
                        <img
                          src={item.cover}
                          alt=""
                          loading="lazy"
                          className="h-9 w-12 shrink-0 rounded-lg object-cover"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-[#2b2118]">
                            /{item.name}
                          </span>
                          <span className="block truncate text-xs text-[#8a7a63]">
                            {item.output} · {item.duration}
                          </span>
                        </span>
                        {skill === item.name && (
                          <span className="shrink-0 text-[#e86a17]">
                            <IconCheck size={16} />
                          </span>
                        )}
                      </button>
                    ))}
                    <p className="px-3 py-2 text-xs leading-relaxed text-[#8a7a63]">
                      更多技能在画布顶栏「Skill」中心里，一百多个都能一键运行。
                    </p>
                  </div>
                )}
              </div>
              <div className="relative">
                <button
                  type="button"
                  aria-label={`配音音色：${voice}，点击更换`}
                  aria-expanded={menu === "voice"}
                  onClick={() => setMenu(menu === "voice" ? null : "voice")}
                  className="flex min-h-9 items-center gap-1.5 rounded-full border border-black/10 px-3 text-[13px] text-[#5c4d3a] transition hover:bg-orange-50 sm:min-h-10 sm:px-3.5 sm:text-sm"
                >
                  <IconVolume size={15} />
                  {voice}
                </button>
                {menu === "voice" && (
                  <div
                    className="absolute bottom-full left-0 z-30 mb-2 w-[min(200px,calc(100vw-200px))] rounded-3xl bg-white p-2 shadow-[0_18px_50px_rgba(80,55,20,0.25)] ring-1 ring-black/[0.06] sm:w-[200px]"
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
                        className={`flex min-h-11 w-full items-center gap-2 rounded-2xl px-3 text-left text-sm transition hover:bg-orange-50 ${
                          voice === item
                            ? "bg-orange-100 font-semibold text-[#b44d08]"
                            : "text-[#5c4d3a]"
                        }`}
                      >
                        <IconVolume size={14} />
                        <span className="flex-1">{item}</span>
                        {voice === item && <IconCheck size={15} />}
                      </button>
                    ))}
                    <p className="px-3 py-2 text-xs leading-relaxed text-[#8a7a63]">
                      想用自己的声音：点「上传」传一段录音，Agent 按它贴近配音。
                    </p>
                  </div>
                )}
              </div>
            </div>
            <div className="mt-2 flex items-center gap-1.5 sm:gap-2">
              <div
                className="flex shrink-0 rounded-full border border-black/10 p-0.5"
                role="group"
                aria-label="成片画幅"
              >
                {(["9:16", "16:9", "1:1"] as const).map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-label={`画幅：${item}`}
                    aria-pressed={aspect === item}
                    onClick={() => setAspect(item)}
                    className={`min-h-8 rounded-full px-2 text-xs transition sm:min-h-9 sm:px-3 sm:text-[13px] ${
                      aspect === item
                        ? "bg-[#2b2118] font-semibold text-white"
                        : "text-[#8a7a63] hover:text-[#2b2118]"
                    }`}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <span className="flex-1" />
              <VoiceInputButton
                value={prompt}
                onChange={setPrompt}
                showToast={(msg) => setComposerError(msg)}
                label="语音输入想法"
                tone="paper"
              />
              <button
                type="button"
                aria-label={sending ? "正在发送并建画布" : "发送，全自动建画布生成"}
                disabled={sending}
                onClick={() => void sendComposer()}
                className="flex min-h-10 shrink-0 items-center gap-1 rounded-full bg-[#e86a17] px-3.5 text-[13px] font-bold text-white shadow-[0_8px_24px_rgba(232,106,23,0.4)] transition hover:brightness-110 active:scale-[0.97] disabled:opacity-60 sm:min-h-11 sm:gap-1.5 sm:px-5 sm:text-sm"
              >
                {sending ? "正在建画布…" : "发送"}
                {!sending && <IconArrowUp size={15} />}
              </button>
            </div>
          </div>

          <div
            className="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto px-0.5 pb-1 sm:mt-4 sm:flex-wrap sm:justify-center sm:overflow-visible sm:px-0 sm:pb-0"
            aria-label="快捷想法"
          >
            {QUICK_PROMPTS.map((item) => (
              <button
                key={item}
                type="button"
                aria-label={`填入快捷想法：${item}`}
                onClick={() => {
                  setPrompt(item);
                  promptRef.current?.focus();
                }}
                className="min-h-9 shrink-0 whitespace-nowrap rounded-full bg-white/70 px-3.5 text-[13px] text-[#7a6a55] ring-1 ring-black/[0.05] transition hover:bg-white hover:text-[#2b2118]"
              >
                {item}
              </button>
            ))}
          </div>
        </section>

        {/* 精选技能横卡 */}
        <section className="mt-12" aria-label="精选技能">
          <div className="flex flex-wrap items-end gap-2">
            <h2 className="text-xl font-bold tracking-tight">精选技能</h2>
            <p className="pb-0.5 text-[13px] text-[#8a7a63]">
              点一张装进输入框，改一句话就能发送；输入、产出、成片时长、规格都写在卡上
            </p>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURED_SKILLS.map((item) => {
              const selected = skill === item.name;
              return (
                <article
                  key={item.name}
                  className={`flex gap-3.5 rounded-3xl bg-white p-3.5 shadow-[0_2px_16px_rgba(80,55,20,0.08)] transition ${
                    selected
                      ? "ring-2 ring-[#e86a17]"
                      : "ring-1 ring-black/[0.04] hover:ring-orange-200"
                  }`}
                  aria-label={`精选技能：${item.name}`}
                >
                  <img
                    src={item.cover}
                    alt={item.coverAlt}
                    loading="lazy"
                    decoding="async"
                    onError={(e) => { e.currentTarget.style.visibility = "hidden"; }}
                    className="h-[104px] w-[88px] shrink-0 rounded-2xl bg-[#efe7d8] object-cover"
                  />
                  <div className="flex min-w-0 flex-1 flex-col">
                    <h3 className="truncate text-[15px] font-bold text-[#2b2118]">
                      {item.name}
                    </h3>
                    <p className="mt-0.5 line-clamp-2 text-[13px] leading-relaxed text-[#7a6a55]">
                      {item.desc}
                    </p>
                    <p className="mt-1.5 flex flex-wrap gap-1">
                      {item.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-orange-50 px-2 py-0.5 text-[11px] font-medium text-[#b44d08] ring-1 ring-orange-100"
                        >
                          {tag}
                        </span>
                      ))}
                      <span className="rounded-full bg-black/[0.04] px-2 py-0.5 text-[11px] text-[#7a6a55]">
                        {item.duration} · {item.spec}
                      </span>
                    </p>
                    <p className="mt-1.5 truncate text-xs text-[#8a7a63]" title={`输入：${item.input}；产出：${item.output}`}>
                      输入：{item.input} → {item.output}
                    </p>
                    <button
                      type="button"
                      aria-label={selected ? `技能已装入输入框：${item.name}` : `用这个技能：${item.name}`}
                      aria-pressed={selected}
                      onClick={() => pickSkill(item)}
                      className={`mt-2 flex min-h-9 items-center justify-center gap-1 self-start rounded-full px-4 text-[13px] font-semibold transition active:scale-[0.97] ${
                        selected
                          ? "bg-orange-100 text-[#b44d08]"
                          : "bg-[#2b2118] text-white hover:brightness-125"
                      }`}
                    >
                      {selected ? (
                        <>
                          <IconCheck size={14} /> 已装入输入框
                        </>
                      ) : (
                        "用这个技能"
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* 推荐案例 / 我的作品 */}
        <section className="mt-12" aria-label="作品区">
          <div className="flex flex-wrap items-center gap-3">
            <div
              className="flex rounded-full bg-white p-1 shadow-sm ring-1 ring-black/[0.05]"
              role="tablist"
              aria-label="推荐案例与我的作品页签"
            >
              {(
                [
                  ["recommended", "推荐案例"],
                  ["mine", "我的作品"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={worksTab === value}
                  aria-label={`页签：${label}`}
                  onClick={() => setWorksTab(value)}
                  className={`min-h-10 rounded-full px-5 text-sm transition ${
                    worksTab === value
                      ? "bg-[#2b2118] font-bold text-white"
                      : "text-[#7a6a55] hover:text-[#2b2118]"
                  }`}
                >
                  {label}
                  {value === "mine" && canvases ? ` ${canvases.length}` : ""}
                </button>
              ))}
            </div>
            <label className="relative block min-w-[200px] flex-1 sm:max-w-[320px]">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[#b3a48d]">
                <IconSearch size={16} />
              </span>
              <input
                ref={searchRef}
                aria-label="搜索作品"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索作品"
                className="min-h-11 w-full rounded-full border border-black/[0.06] bg-white pl-10 pr-9 text-sm text-[#2b2118] shadow-sm outline-none transition placeholder:text-[#b3a48d] focus:border-orange-300"
              />
              {query && (
                <button
                  type="button"
                  aria-label="清空搜索"
                  onClick={() => setQuery("")}
                  className="absolute right-1.5 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-[#8a7a63] transition hover:bg-black/[0.05]"
                >
                  <IconX size={15} />
                </button>
              )}
            </label>
            <p className="text-[13px] text-[#8a7a63] max-sm:hidden">
              {worksTab === "recommended"
                ? "看中哪个点「做同款」，节点链直接建进你的新画布"
                : "你的全部画布，点开接着做"}
            </p>
            <div className="flex items-center gap-2" aria-label="画布库备份">
              <span className="hidden text-[13px] text-[#8a7a63] lg:inline">
                画布库 {canvases?.length ?? 0} 张 ·{" "}
                {(canvases ?? []).reduce((sum, c) => sum + c.nodeCount, 0)} 节点 ·{" "}
                {(canvases ?? []).reduce((sum, c) => sum + (c.edgeCount ?? 0), 0)} 连线
              </span>
              <button
                type="button"
                aria-label="导出全部画布库备份"
                disabled={libraryBusy || !canvases?.length}
                onClick={() => void exportLibrary()}
                className="flex min-h-10 items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 text-[13px] font-medium text-[#5c4d3a] shadow-sm transition hover:bg-black/[0.03] disabled:opacity-50"
              >
                <IconDownload size={14} /> 导出备份
              </button>
              <button
                type="button"
                aria-label="导入画布库备份"
                disabled={libraryBusy}
                onClick={() => libraryFileRef.current?.click()}
                className="flex min-h-10 items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 text-[13px] font-medium text-[#5c4d3a] shadow-sm transition hover:bg-black/[0.03] disabled:opacity-50"
              >
                <IconUpload size={14} /> 导入备份
              </button>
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
          </div>
          {libraryNote && (
            <p role="status" className="mt-3 rounded-2xl bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 ring-1 ring-emerald-200">
              {libraryNote}
            </p>
          )}

          {applyError && (
            <p role="alert" className="mt-4 rounded-2xl bg-rose-50 px-4 py-3 text-sm text-rose-700 ring-1 ring-rose-200">
              {applyError}
            </p>
          )}

          {canvases === null && !loadError && (
            <>
              <p className="mt-6 text-sm text-[#8a7a63]" role="status">
                {loadAttempt > 1
                  ? `连接有点慢，正在自动重试（第 ${loadAttempt} 次）…`
                  : "正在打开你的作品…"}
              </p>
              <div
                className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
                aria-label="正在加载作品列表"
              >
                {[0, 1, 2].map((i) => (
                  <div key={i} className="animate-pulse overflow-hidden rounded-3xl bg-white">
                    <div className="aspect-video bg-orange-100/70" />
                    <div className="p-4">
                      <div className="h-4 w-2/3 rounded bg-black/10" />
                      <div className="mt-2 h-3 w-1/3 rounded bg-black/[0.06]" />
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {loadError && (
            <div className="mt-8 rounded-[28px] bg-white px-5 py-8 text-center shadow-sm ring-1 ring-black/[0.05]">
              <p className="text-sm leading-relaxed text-[#7a6a55]">
                作品列表没打开：{loadError}
                <br />
                你的画布和节点都还在，点下面重新加载。
              </p>
              <button
                type="button"
                aria-label="重新加载画布列表"
                onClick={() => void load()}
                className="mt-4 min-h-11 rounded-full bg-[#e86a17] px-6 py-2.5 text-sm font-bold text-white transition hover:brightness-110 active:scale-[0.98]"
              >
                重新加载
              </button>
            </div>
          )}

          {canvases !== null &&
            !loadError &&
            worksTab === "recommended" &&
            (filteredExamples.length === 0 ? (
              <div className="mt-8 rounded-[28px] bg-white px-5 py-12 text-center shadow-sm ring-1 ring-black/[0.05]">
                <p className="text-base font-semibold">没找到「{query}」相关的案例</p>
                <button
                  type="button"
                  aria-label="清空搜索看全部推荐案例"
                  onClick={() => setQuery("")}
                  className="mt-5 min-h-11 rounded-full bg-[#2b2118] px-6 py-2.5 text-sm font-semibold text-white transition hover:brightness-125"
                >
                  清空搜索
                </button>
              </div>
            ) : (
              <main
                className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
                aria-label="推荐案例列表"
              >
                {filteredExamples.map((example) => renderExampleCard(example))}
              </main>
            ))}

          {canvases !== null &&
            !loadError &&
            worksTab === "mine" &&
            (filteredMine.length === 0 ? (
              <div className="mt-8 rounded-[28px] bg-white px-5 py-12 text-center shadow-sm ring-1 ring-black/[0.05]">
                <span className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-orange-100 text-[#e86a17]">
                  <IconCanvasTab size={30} />
                </span>
                <p className="mt-4 text-base font-semibold">
                  {query ? `没找到「${query}」相关的作品` : "还没有画布"}
                </p>
                <p className="mx-auto mt-1.5 max-w-sm text-sm leading-relaxed text-[#7a6a55]">
                  {query
                    ? "换个关键词试试，或清空搜索看全部作品。"
                    : "在上方输入框写一句话发送，或点「新建画布」开一张空白画布。"}
                </p>
                {query ? (
                  <button
                    type="button"
                    aria-label="清空搜索看全部作品"
                    onClick={() => setQuery("")}
                    className="mt-5 min-h-11 rounded-full bg-[#2b2118] px-6 py-2.5 text-sm font-semibold text-white transition hover:brightness-125"
                  >
                    清空搜索
                  </button>
                ) : (
                  <button
                    type="button"
                    aria-label="新建第一张空白画布"
                    disabled={creating}
                    onClick={() => void createBlank()}
                    className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-full bg-[#e86a17] px-6 py-2.5 text-sm font-bold text-white transition hover:brightness-110 disabled:opacity-60"
                  >
                    <IconPlus size={16} />
                    {creating ? "正在新建…" : "新建画布"}
                  </button>
                )}
              </div>
            ) : (
              <main
                className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
                aria-label="我的作品列表"
              >
                {filteredMine.map((canvas) => renderMineCard(canvas))}
              </main>
            ))}
        </section>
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
                <div className="relative aspect-[16/8] w-full overflow-hidden bg-[#14161c]">
                  <img
                    src={detail.example.cover}
                    alt={detail.example.coverAlt}
                    onError={(e) => { e.currentTarget.style.visibility = "hidden"; }}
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
      {downloadsOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-end bg-black/45 p-3 sm:place-items-center"
          role="dialog"
          aria-modal="true"
          aria-label="三端下载"
          onClick={() => setDownloadsOpen(false)}
        >
          <div
            className="sheet-up w-full max-w-md rounded-[24px] bg-[#fffaf2] p-5 text-[#2b2118] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold">三端下载</h2>
              </div>
              <button
                type="button"
                aria-label="关闭三端下载"
                onClick={() => setDownloadsOpen(false)}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#8a7a63] transition hover:bg-black/[0.05]"
              >
                <IconX size={17} />
              </button>
            </div>
            <div className="mt-4 space-y-2.5">
              <a
                href="https://github.com/shuting52/muse-canvas-source/releases/latest/download/muse-canvas.apk"
                target="_blank"
                rel="noreferrer"
                aria-label="下载安卓安装包（GitHub Releases 最新版）"
                className="flex min-h-14 items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-black/[0.05] transition hover:bg-orange-50 active:scale-[0.99]"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#e86a17] text-white">
                  <IconDownload size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold">安卓 App · v0.7.0</span>
                </span>
                <span className="shrink-0 text-[13px] font-semibold text-[#b44d08]">下载</span>
              </a>
              {typeof window !== "undefined" && window.MuseAndroid?.checkUpdate && (
                <button
                  type="button"
                  aria-label="检查应用内更新"
                  onClick={() => window.MuseAndroid?.checkUpdate?.()}
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-[#e86a17]/25 bg-orange-50 px-4 py-2.5 text-[13px] font-semibold text-[#b44d08] transition hover:bg-orange-100 active:scale-[0.99]"
                >
                  <IconDownload size={16} /> 检查应用内更新
                </button>
              )}
              <a
                href="https://github.com/shuting52/muse-canvas-windows/releases/latest/download/MuseCanvasWindows.exe"
                target="_blank"
                rel="noreferrer"
                aria-label="下载 Windows 安装包（GitHub Releases 最新版）"
                className="flex min-h-14 items-center gap-3 rounded-2xl bg-white px-4 py-3 shadow-sm ring-1 ring-black/[0.05] transition hover:bg-orange-50 active:scale-[0.99]"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#2b2118] text-white">
                  <IconDownload size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold">Windows · v0.9.0</span>
                </span>
                <span className="shrink-0 text-[13px] font-semibold text-[#b44d08]">下载</span>
              </a>
              <div className="flex min-h-14 items-center gap-3 rounded-2xl bg-orange-100/70 px-4 py-3 ring-1 ring-orange-200/70">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white text-[#b44d08]">
                  <IconSparkles size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold">网页端 · 当前空间</span>
                </span>
                <span className="shrink-0 text-[13px] font-semibold text-[#b44d08]">使用中</span>
              </div>
            </div>
          </div>
        </div>
      )}
      {apiKeysOpen && (<Suspense fallback={null}><ApiKeysPanel onClose={() => setApiKeysOpen(false)} /></Suspense>)}
      {backendOpen && (
        <BackendSettings
          onClose={() => {
            setBackendOpen(false);
            // Switching between 离线本地 and 后端模式 changes where the
            // canvas list comes from: refresh right away.
            void load();
          }}
        />
      )}
    </div>
  );
}
