// v0.13.8 — 短剧工作室: true full-auto pipeline + unified latest Muse models.
//
// The 短剧工作室 modal is locked to 全自动: one tap builds the whole pipeline
// end-to-end (大纲 → 三视图/场景资产 → 分镜表 → 逐镜分镜图 → 镜头视频 → 配音
// → 自动合成整集 → 生成封面) with zero manual "click generate" steps, while
// the Agent panel offers 停止全自动 to cancel the run.
//
// Every generation step routes through the latest Muse models already
// registered in this repo (App.tsx TYPE_META / GEN_KIND_META / museDirect):
//   video / compose → muse-video-2.0 (Muse Video 2, 4–30s 音画同步)
//   image           → muse-image-2.0 (Muse Image 2, up to 10 reference images)
//   audio           → Muse Audio
//   script          → Muse 脚本
//   text            → Muse 文本
//
// Pure constants + functions only (no DOM / React), so the regression test
// can import this module directly under bun.

export const STUDIO_FULLAUTO_MODE = "fullauto" as const;

/** Latest Muse model id per canvas node type (registered in App.tsx). */
export const STUDIO_LATEST_MODELS = {
  script: "Muse 脚本",
  text: "Muse 文本",
  image: "muse-image-2.0",
  audio: "Muse Audio",
  video: "muse-video-2.0",
  compose: "muse-video-2.0",
  config: "muse-image-2.0",
} as const;

export type StudioLatestNodeType = keyof typeof STUDIO_LATEST_MODELS;

/** The locked end-to-end chain (used in prompts + UI copy). */
export const STUDIO_FULLAUTO_CHAIN =
  "大纲 → 角色三视图/场景道具资产 → 分镜表 → 逐镜分镜图（按三视图）→ 镜头视频（以分镜图为首帧）→ 配音 → 自动合成整集 → 生成封面";

/** Crisp 1–2 line UI summary shown inside the 短剧工作室 modal. */
export const STUDIO_FULLAUTO_SUMMARY =
  "全自动模式将统一使用 Muse 最新模型自动走完全流程，随时可停止";

/** The single, latest Muse model for a canvas node type ("" for unknown). */
export function latestMuseModelForNodeType(type: string): string {
  return (STUDIO_LATEST_MODELS as Record<string, string>)[type] ?? "";
}

/**
 * Force every 短剧工作室 node onto the latest registered Muse model:
 * legacy hints such as "Muse Video" / "智能模型" are never used when the
 * latest model exists (muse-video-2.0 wins for every video/compose step).
 */
export function forceStudioLatestModel(type: string, _requested?: unknown): string {
  return latestMuseModelForNodeType(type);
}

/** Instruction block appended to the Muse Agent prompt. */
export const STUDIO_BLUEPRINT_RULE =
  "【全自动·一次成片】不要停下来问我确认，也不要只做首批、只建结构或让我再点生成按钮。请在画布蓝图（muse-canvas 代码块）里一次建齐整条流水线的全部节点与连线：" +
  STUDIO_FULLAUTO_CHAIN +
  "。逐镜分镜图按角色三视图生成，逐镜镜头视频以对应分镜图为首帧；每一集都完整走完全链并自动合成整集、生成封面，直到全部自动生成完成。";

export const STUDIO_FULLAUTO_MODEL_RULE =
  "【统一使用 Muse 最新模型】所有视频/合成节点必须写 \"model\":\"muse-video-2.0\"（Muse Video 2，4–30 秒音画同步，最长 30 秒，按分镜时长设置 duration，整秒）；所有图片节点写 \"model\":\"muse-image-2.0\"（Muse Image 2，支持最多 10 张参考图编辑与组合，禁止使用旧版 Muse Image / muse-image-1.0）；所有配音/音频节点写 \"model\":\"Muse Audio\"；所有脚本/分镜节点写 \"model\":\"Muse 脚本\"；所有文本节点写 \"model\":\"Muse 文本\"；禁止使用旧版 Muse Video 或其他旧模型。";

export type StudioSourceKind = "idea" | "script" | "upload" | "ecommerce";

export interface StudioScriptOptions {
  fidelity: "原著优先" | "适度改编" | "爽点重写";
  extractCharacters: boolean;
  autoEpisodes: boolean;
  notes?: string;
  chars?: number;
  chapters?: number;
}

export interface StudioUploadOptions {
  fileName?: string;
  chars?: number;
  chapters?: number;
  splitRule: "按章" | "按字数" | "按场次";
  extractDialogue: boolean;
}

export interface StudioEcomOptions {
  productName: string;
  category?: string;
  sellingPoints?: string;
  priceHook?: string;
  audience?: string;
  cta: string;
  plotTemplate: "痛点反转" | "测评种草" | "沉浸剧情" | "达人带货";
  imageName?: string;
}

const FIDELITY_RULE: Record<StudioScriptOptions["fidelity"], string> = {
  原著优先: "保留原著主线、人物关系与名场面，只做短剧节奏压缩，不新增强冲突或原著没有的角色",
  适度改编: "保留原著主线与名场面，压缩铺垫、强化每集结尾钩子，可小幅调整配角戏份",
  爽点重写: "只保留原著人设与核心设定，按短剧爽点节奏重写冲突、反转和打脸段落",
};

const SPLIT_RULE: Record<StudioUploadOptions["splitRule"], string> = {
  按章: "严格按原文章节拆分，每一章按情节节点拆成对应集数，不跨章合并",
  按字数: "按字数拆分，约每 1500 字 1 集，在场景或冲突切换处下刀，不切断对白",
  按场次: "按场次 / 场景切换拆分，每个场景或连续冲突为一集",
};

const ECOM_TEMPLATE_RULE: Record<StudioEcomOptions["plotTemplate"], string> = {
  痛点反转: "前 3 秒先演痛点场景（尴尬/麻烦/显丑），紧接着反转展示使用效果与爽感",
  测评种草: "真实测评对比（使用前 vs 使用后 / 普通款 vs 本商品），用细节和体验种草",
  沉浸剧情: "把商品自然植入冲突剧情，靠剧情推进带出卖点，不硬广口播",
  达人带货: "达人第一视角强推，节奏快、卖点密集，结尾叠加价格钩子与转化 CTA",
};

export function buildStudioAutoContent(args: {
  body: string;
  episodes: number;
  genres: string[];
  style: string;
  aspect: string;
  market: "domestic" | "overseas";
  episodeDuration: number;
  sourceKind?: StudioSourceKind;
  script?: StudioScriptOptions;
  upload?: StudioUploadOptions;
  ecommerce?: StudioEcomOptions;
}): string {
  const { body, episodes, genres, style, aspect, market, episodeDuration } = args;
  const sourceKind: StudioSourceKind = args.sourceKind ?? "idea";
  const styleRule =
    style === "真人写实"
      ? "风格硬锁：真人写实=现实生活写实。人物场景严格按现实生活的样子生成（普通长相、真实皮肤纹理、日常服装、真实生活空间、自然光、手机直出感），禁止混入动漫/3D/插画/赛博朋克等任何其它风格，禁止 AI 感油腻味（塑料磨皮、网红脸、油光、CG 感、样板间场景）。"
      : `风格锁定：全片统一「${style}」一种风格，不混入其它风格。`;
  const episodeRule =
    episodes > 1
      ? `共 ${episodes} 集：每一集都按上述全自动流水线完整走完（逐镜分镜图、逐镜镜头视频、配音、自动合成整集、封面），不要只做第 1 集或只建大纲结构。`
      : "第 1 集完整走完全自动流水线（逐镜分镜图、逐镜镜头视频、配音、自动合成整集、封面），不要只跑首批或等我点生成。";
  // v0.14.10: each starting tab contributes its own tailored instruction
  // block so the full-auto prompt really consumes that tab's fields.
  const sourceRules: string[] = [];
  if (sourceKind === "idea") {
    sourceRules.push("起点：一句话想法 —— 先把这一句话扩成有主角目标、核心冲突、每集钩子的完整短剧大纲，再进入全自动流水线。");
  } else if (sourceKind === "script" && args.script) {
    const sc = args.script;
    sourceRules.push(
      `剧本/小说改编：原文${sc.chars ? ` ${sc.chars} 字` : ""}${sc.chapters ? `，识别到 ${sc.chapters} 章` : ""}。改编忠实度「${sc.fidelity}」：${FIDELITY_RULE[sc.fidelity]}。`,
      `人物与场景：${sc.extractCharacters ? "自动提取全部人物、关系、场景、道具，生成角色三视图与场景资产后再出分镜" : "不单独生成角色三视图，按原文人物描述直接出分镜"}。`,
      `分集方式：${sc.autoEpisodes ? "按章节 / 情节节点自动分集，每集结尾留强钩子" : "不自动按章分集，按完整故事处理"}。`,
      sc.notes?.trim() ? `角色与剧情备注（必须照做）：${sc.notes.trim()}` : "",
    );
  } else if (sourceKind === "upload" && args.upload) {
    const up = args.upload;
    sourceRules.push(
      `上传剧本文件${up.fileName ? `「${up.fileName}」` : ""}：已本地解析${up.chars ? ` ${up.chars} 字` : ""}${up.chapters ? `，识别到 ${up.chapters} 章` : ""}。`,
      `拆分规则「${up.splitRule}」：${SPLIT_RULE[up.splitRule]}。`,
      `人物与对白：${up.extractDialogue ? "自动提取人物表、人物关系与对白，保留原对白作为台词基础" : "不单独提取对白，直接按剧情改编"}。`,
    );
  } else if (sourceKind === "ecommerce" && args.ecommerce) {
    const ec = args.ecommerce;
    sourceRules.push(
      "电商短剧：商品植入剧情带货，卖点只使用下面提供的商品信息，不虚构功效、不夸大承诺。",
      `商品名称：${ec.productName}${ec.category?.trim() ? ` · 类目：${ec.category.trim()}` : ""}`,
      ec.sellingPoints?.trim() ? `核心卖点与痛点：${ec.sellingPoints.trim()}` : "",
      ec.priceHook?.trim() ? `价格 / 优惠钩子：${ec.priceHook.trim()}` : "",
      ec.audience?.trim() ? `目标人群：${ec.audience.trim()}` : "",
      `剧情套路模板「${ec.plotTemplate}」：${ECOM_TEMPLATE_RULE[ec.plotTemplate]}。`,
      `转化 CTA 口径「${ec.cta}」：结尾与关键转折处用这句话引导转化，全片口径统一。`,
      ec.imageName?.trim() ? `商品参考图「${ec.imageName}」已作为附件发送：生成商品图/分镜图/镜头视频时必须参考它，保持商品外观、颜色、包装一致。` : "",
    );
  }
  const settingLine =
    sourceKind === "ecommerce"
      ? `短剧设置：${episodes} 集 · 剧情套路 ${args.ecommerce?.plotTemplate ?? "按内容自选"} · 风格 ${style} · 画幅 ${aspect} · ${market === "overseas" ? "出海（英文台词）" : "国内市场"} · 单集约 ${episodeDuration} 秒`
      : `短剧设置：${episodes} 集 · 题材 ${genres.length ? genres.join("、") : "按内容自选"} · 风格 ${style} · 画幅 ${aspect} · ${market === "overseas" ? "出海（英文台词）" : "国内市场"} · 单集约 ${episodeDuration} 秒`;
  return [
    "/短剧工作室",
    body,
    "",
    ...sourceRules.filter(Boolean),
    ...(sourceRules.length ? [""] : []),
    settingLine,
    styleRule,
    `执行模式：全自动（默认锁定，零人工干预）。${STUDIO_BLUEPRINT_RULE}`,
    STUDIO_FULLAUTO_MODEL_RULE,
    episodeRule,
  ].join("\n");
}
