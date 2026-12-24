// v0.14.14 — honest official Muse model routing for the canvas + direct mode.
//
// The 9 official `dev.meta.ai` model ids shown in「模型选择」fall into two
// groups:
//   1. Chat-runnable inside the user's own Muse VM chat (direct mode):
//        muse-image-2.0  → image generation (Muse Image 2)
//        muse-image-1.0  → image generation (Muse Image 1, web-search image)
//        muse-video-2.0  → video generation (Muse Video 2)
//        muse-wonder-1.0 → reasoning / script (Muse Wonder)
//        muse-spark-1.3  → reasoning / script (Muse Spark 1.3)
//        muse-ember-1.1  → reasoning / script (Muse Ember 1.1)
//   2. Specialized Model-API endpoints that are NOT available inside direct
//      VM chat (they require an API Key against https://api.meta.ai/v1):
//        muse-voice-transcribe-1.0 (ASR)
//        muse-realtime-voice-1.0   (realtime voice)
//        sam-3.1                   (image/video segmentation)
//
// Before v0.14.14 selecting ANY of them either got silently rewritten to
// muse-image-2.0 / Muse 脚本 (muse-image-1.0 lost, Wonder/Spark/Ember ignored)
// or — for the API-only endpoints — silently ran a stale wrong model and burned
// quota. This module is the single source of truth used by ModelSelect,
// homePage, studioPanel, App.tsx and museDirect.ts.

export type MuseModelModality = "image" | "video" | "script" | "text" | "audio" | "api-only";

export type MuseModelRoute = {
  id: string;
  /** Human-readable display name used in prompts / toasts. */
  label: string;
  /** Short second line for the model picker. */
  desc: string;
  modality: MuseModelModality;
  /** False for API-only endpoints that direct VM chat cannot run. */
  directSupported: boolean;
  /** Stored value written into node.genModel / params.model. */
  modelValue: string;
};

export const DIRECT_API_ONLY_HINT = "需 API Key 直连，画布直连暂不支持";

export const OFFICIAL_MUSE_MODEL_ROUTES: Record<string, MuseModelRoute> = {
  "muse-image-2.0": {
    id: "muse-image-2.0",
    label: "Muse Image 2",
    desc: "高清生图/改图",
    modality: "image",
    directSupported: true,
    modelValue: "muse-image-2.0",
  },
  "muse-image-1.0": {
    id: "muse-image-1.0",
    label: "Muse Image 1",
    desc: "联网搜索生图",
    modality: "image",
    directSupported: true,
    modelValue: "muse-image-1.0",
  },
  "muse-video-2.0": {
    id: "muse-video-2.0",
    label: "Muse Video 2",
    desc: "30s 音画同步",
    modality: "video",
    directSupported: true,
    modelValue: "muse-video-2.0",
  },
  "muse-wonder-1.0": {
    id: "muse-wonder-1.0",
    label: "Muse Wonder",
    desc: "旗舰推理/剧本",
    modality: "script",
    directSupported: true,
    modelValue: "muse-wonder-1.0",
  },
  "muse-spark-1.3": {
    id: "muse-spark-1.3",
    label: "Muse Spark 1.3",
    desc: "主力脚本/Agent",
    modality: "script",
    directSupported: true,
    modelValue: "muse-spark-1.3",
  },
  "muse-ember-1.1": {
    id: "muse-ember-1.1",
    label: "Muse Ember 1.1",
    desc: "极速批量执行",
    modality: "script",
    directSupported: true,
    modelValue: "muse-ember-1.1",
  },
  "muse-voice-transcribe-1.0": {
    id: "muse-voice-transcribe-1.0",
    label: "Muse Voice Transcribe",
    desc: "语音转文字",
    modality: "api-only",
    directSupported: false,
    modelValue: "muse-voice-transcribe-1.0",
  },
  "muse-realtime-voice-1.0": {
    id: "muse-realtime-voice-1.0",
    label: "Muse Realtime Voice",
    desc: "实时语音对话",
    modality: "api-only",
    directSupported: false,
    modelValue: "muse-realtime-voice-1.0",
  },
  "sam-3.1": {
    id: "sam-3.1",
    label: "SAM 3.1",
    desc: "图视频抠图分割",
    modality: "api-only",
    directSupported: false,
    modelValue: "sam-3.1",
  },
};

const MODEL_ALIASES: Array<[RegExp, string]> = [
  [/^muse[\s-]*image[\s-]*2(?:\.0)?$/, "muse-image-2.0"],
  [/^muse[\s-]*image[\s-]*1(?:\.0)?$/, "muse-image-1.0"],
  [/^muse[\s-]*video[\s-]*2(?:\.0)?$/, "muse-video-2.0"],
  [/^muse[\s-]*wonder(?:[\s-]*1(?:\.0)?)?$/, "muse-wonder-1.0"],
  [/^muse[\s-]*spark(?:[\s-]*1(?:\.3)?)?$/, "muse-spark-1.3"],
  [/^muse[\s-]*ember(?:[\s-]*1(?:\.1)?)?$/, "muse-ember-1.1"],
  [/^muse[\s-]*voice[\s-]*transcribe(?:[\s-]*1(?:\.0)?)?$/, "muse-voice-transcribe-1.0"],
  [/^muse[\s-]*realtime[\s-]*voice(?:[\s-]*1(?:\.0)?)?$/, "muse-realtime-voice-1.0"],
  [/^sam(?:[\s-]*3(?:\.1)?)?$/, "sam-3.1"],
];

/** Normalize any stored/selected model value to an official route, or null. */
export function resolveMuseModelRoute(raw: unknown): MuseModelRoute | null {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) return null;
  const lower = text.toLowerCase();
  if (OFFICIAL_MUSE_MODEL_ROUTES[lower]) return OFFICIAL_MUSE_MODEL_ROUTES[lower];
  for (const [re, id] of MODEL_ALIASES) {
    if (re.test(lower)) return OFFICIAL_MUSE_MODEL_ROUTES[id] ?? null;
  }
  for (const route of Object.values(OFFICIAL_MUSE_MODEL_ROUTES)) {
    if (route.label.toLowerCase() === lower) return route;
  }
  return null;
}

export function isApiOnlyMuseModel(raw: unknown): boolean {
  const route = resolveMuseModelRoute(raw);
  return Boolean(route && !route.directSupported);
}

export function isLegacyMuseVideoClassic(raw: unknown): boolean {
  const lower = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return lower === "muse video" || lower === "muse-video" || lower === "muse-video-1.0";
}

/** Crisp honest notice for API-only official models inside direct VM chat. */
export function apiOnlyDirectMessage(raw: unknown): string {
  const route = resolveMuseModelRoute(raw);
  const label = route?.label ?? (typeof raw === "string" && raw.trim() ? raw.trim() : "该模型");
  return `「${label}」${DIRECT_API_ONLY_HINT}（请改选 Muse Image 2 / Muse Image 1 / Muse Video 2 / Muse Wonder 等画布直连模型；要用它请在设置里配置 API Key 走官方 API）`;
}

export type DirectModelRouteResult =
  | { ok: true; modelValue: string; route: MuseModelRoute | null }
  | { ok: false; code: "MODEL_API_ONLY"; modelValue: string; route: MuseModelRoute; message: string };

/**
 * Check whether a model may run in direct VM chat. API-only endpoints return
 * an explicit refusal instead of silently running a different model.
 */
export function assertDirectModelRunnable(raw: unknown): DirectModelRouteResult {
  const route = resolveMuseModelRoute(raw);
  if (route && !route.directSupported) {
    return {
      ok: false,
      code: "MODEL_API_ONLY",
      modelValue: route.id,
      route,
      message: apiOnlyDirectMessage(route.id),
    };
  }
  return { ok: true, modelValue: route?.modelValue ?? String(raw ?? "").trim(), route };
}

/**
 * Route a selected model to the node's generation type consistently:
 *   image node: muse-image-2.0 / muse-image-1.0 (default Muse Image 2)
 *   video/compose: muse-video-2.0 (legacy "Muse Video" stays classic)
 *   script/text: muse-wonder-1.0 / muse-spark-1.3 / muse-ember-1.1
 *   audio: Muse Audio
 * API-only ids are preserved untouched so the caller can show the honest
 * refusal (never silently replaced with a different model).
 */
export function normalizeModelForNodeType(nodeType: string, raw: unknown, fallbackModel = ""): string {
  const value = typeof raw === "string" ? raw.trim() : "";
  const route = resolveMuseModelRoute(value);
  if (route && !route.directSupported) return route.id;
  const kind =
    nodeType === "compose" ? "video" : nodeType === "config" ? "image" : nodeType;
  if (kind === "image") {
    if (route?.modality === "image") return route.modelValue;
    // Legacy saved canvases used plain "Muse Image" → upgrade to Image 2.
    if (/^muse[\s-]*image$/i.test(value)) return "muse-image-2.0";
    return "muse-image-2.0";
  }
  if (kind === "video") {
    if (route?.modality === "video") return route.modelValue;
    if (isLegacyMuseVideoClassic(value)) return "Muse Video";
    return "muse-video-2.0";
  }
  if (kind === "script" || kind === "text") {
    if (route?.modality === "script" || route?.modality === "text") return route.modelValue;
    return fallbackModel || (kind === "script" ? "Muse 脚本" : "Muse 文本");
  }
  if (kind === "audio") {
    if (route?.modality === "audio") return route.modelValue;
    return fallbackModel || "Muse Audio";
  }
  return value || fallbackModel;
}

/** Display label for the generator / model select (honest id + name). */
export function modelDisplayLabel(raw: unknown): string {
  const route = resolveMuseModelRoute(raw);
  if (route) return route.directSupported ? route.label : `${route.label}（${DIRECT_API_ONLY_HINT}）`;
  return typeof raw === "string" && raw.trim() ? raw.trim() : "";
}

/** Prompt line naming the exact official model to use (no silent rewrite). */
export function officialModelPromptSpec(nodeType: string, raw: unknown): {
  modelId: string;
  label: string;
  line: string;
} {
  const value = normalizeModelForNodeType(nodeType, raw);
  const route = resolveMuseModelRoute(value);
  if (nodeType === "image") {
    if (route?.id === "muse-image-1.0") {
      return {
        modelId: "muse-image-1.0",
        label: "Muse Image 1",
        line: "图片模型：Muse Image 1（muse-image-1.0，联网搜索生图）。请务必用 Muse Image 1（muse-image-1.0）生成，不要换旧版或其它模型",
      };
    }
    return {
      modelId: "muse-image-2.0",
      label: "Muse Image 2",
      line: "图片模型：muse-image-2.0（请务必用 Muse Image 2 生成，不要换旧版或其它模型）",
    };
  }
  if (nodeType === "video" || nodeType === "compose") {
    if (route?.id === "muse-video-2.0") {
      return {
        modelId: "muse-video-2.0",
        label: "Muse Video 2",
        line: "视频模型：Muse Video 2（muse-video-2.0，30 秒音画同步）。请务必用 Muse Video 2（muse-video-2.0）生成，不要换其他模型",
      };
    }
    return {
      modelId: "Muse Video",
      label: "Muse Video",
      line: "视频模型：Muse Video（经典）",
    };
  }
  if (nodeType === "script" || nodeType === "text") {
    if (route && (route.modality === "script" || route.modality === "text")) {
      return {
        modelId: route.id,
        label: route.label,
        line: `${nodeType === "script" ? "脚本模型" : "文本模型"}：${route.label}（${route.id}，${route.desc}）`,
      };
    }
    const fallback = nodeType === "script" ? "Muse 脚本" : "Muse 文本";
    return {
      modelId: fallback,
      label: fallback,
      line: `${nodeType === "script" ? "脚本模型" : "文本模型"}：${fallback}`,
    };
  }
  if (nodeType === "audio") {
    return {
      modelId: "Muse Audio",
      label: "Muse Audio",
      line: "音频模型：Muse Audio（请务必用 Muse Audio 生成，不要换其他模型）",
    };
  }
  return { modelId: value || "Muse", label: value || "Muse", line: `${value || "Muse"}` };
}
