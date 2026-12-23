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

export function buildStudioAutoContent(args: {
  body: string;
  episodes: number;
  genres: string[];
  style: string;
  aspect: string;
  market: "domestic" | "overseas";
  episodeDuration: number;
}): string {
  const { body, episodes, genres, style, aspect, market, episodeDuration } = args;
  const styleRule =
    style === "真人写实"
      ? "风格硬锁：真人写实=现实生活写实。人物场景严格按现实生活的样子生成（普通长相、真实皮肤纹理、日常服装、真实生活空间、自然光、手机直出感），禁止混入动漫/3D/插画/赛博朋克等任何其它风格，禁止 AI 感油腻味（塑料磨皮、网红脸、油光、CG 感、样板间场景）。"
      : `风格锁定：全片统一「${style}」一种风格，不混入其它风格。`;
  const episodeRule =
    episodes > 1
      ? `共 ${episodes} 集：每一集都按上述全自动流水线完整走完（逐镜分镜图、逐镜镜头视频、配音、自动合成整集、封面），不要只做第 1 集或只建大纲结构。`
      : "第 1 集完整走完全自动流水线（逐镜分镜图、逐镜镜头视频、配音、自动合成整集、封面），不要只跑首批或等我点生成。";
  return [
    "/短剧工作室",
    body,
    "",
    `短剧设置：${episodes} 集 · 题材 ${genres.length ? genres.join("、") : "按内容自选"} · 风格 ${style} · 画幅 ${aspect} · ${market === "overseas" ? "出海（英文台词）" : "国内市场"} · 单集约 ${episodeDuration} 秒`,
    styleRule,
    `执行模式：全自动（默认锁定，零人工干预）。${STUDIO_BLUEPRINT_RULE}`,
    STUDIO_FULLAUTO_MODEL_RULE,
    episodeRule,
  ].join("\n");
}
