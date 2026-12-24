// v0.14.9 — shared「模型选择」玻璃下拉。
// 1) Muse 官方模型区（Meta Model API：dev.meta.ai/docs/models，2026-12-23 实测）：
//    智能调度置顶，随后按类型分组：视频 / 图片 / 推理脚本 / 语音音频 / 图像分割；
//    Muse Audio / Muse 脚本 / Muse Video classic 作为兼容入口保留。
// 2) 外部 API Key 模型：复用既有「API Key 设置中心」存储 muse-canvas-api-keys-v1
//    （apiKeys.tsx / Settings 同一个 store），已配置显示「已配置」，未配置显示
//    「去配Key」并直达各官方开放平台。
// 3) 页脚声明：网页会话直连走已登录的 Muse 账号池；API Key 直连官方 →
//    https://dev.meta.ai/ （Base https://api.meta.ai/v1）。
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { GlassSelect, type GlassSelectOption } from "./GlassSelect";
import {
  DIRECT_API_ONLY_HINT,
  isApiOnlyMuseModel,
  modelDisplayLabel,
  resolveMuseModelRoute,
} from "./standalone/modelRouting";
import {
  IconAudio,
  IconFilm,
  IconImage,
  IconScript,
  IconSparkles,
  IconVideo,
} from "./icons";

/** Generation defaults shared with the canvas (same key as App.tsx). */
export const GEN_PREFS_KEY = "muse-canvas-gen-prefs-v1";
/** API Key 设置中心 storage (kept in sync with apiKeys.tsx). */
export const API_KEYS_STORAGE_KEY = "muse-canvas-api-keys-v1";

export const MUSE_MODEL_API_ORIGIN = "https://dev.meta.ai/";
export const MUSE_MODEL_API_BASE = "https://api.meta.ai/v1";

export type HotModelId =
  | "auto"
  | "video"
  | "muse-video-2.0"
  | "muse-image-2.0"
  | "muse-image-1.0"
  | "muse-wonder-1.0"
  | "muse-spark-1.3"
  | "muse-ember-1.1"
  | "muse-voice-transcribe-1.0"
  | "muse-realtime-voice-1.0"
  | "sam-3.1"
  | "image"
  | "audio"
  | "script"
  | "kling"
  | "veo3"
  | "sora2"
  | "seedance"
  | "wan"
  | "runway"
  | "midjourney"
  | "flux";

export type HotModel = {
  id: HotModelId;
  name: string;
  desc: string;
  badge: string;
  /** Which modelByKind bucket this option writes in muse-canvas-gen-prefs-v1. */
  prefKind?: "video" | "image" | "audio" | "script";
  /** Stored genModel value when it differs from the display name. */
  modelValue?: string;
  /** External models route through the user's configured API Key / backend. */
  external?: boolean;
  /** v0.14.9: option list group heading. */
  group?: string;
  /** v0.14.9: second line inside the dropdown row (official model details). */
  optionDesc?: string;
  /** v0.14.9: compact trigger name after「模型选择 ·」. */
  triggerName?: string;
  /** v0.14.9: icon family used by hotModelIcon. */
  iconKind?: "sparkles" | "video" | "image" | "audio" | "script" | "film";
  /** v0.14.14: API-only official endpoint (direct VM chat cannot run it). */
  apiOnly?: boolean;
};

const GROUP_VIDEO = "Muse 官方 · 视频";
const GROUP_IMAGE = "Muse 官方 · 图片";
const GROUP_REASON = "Muse 官方 · 推理 / 脚本";
const GROUP_VOICE = "Muse 官方 · 语音 / 音频";
const GROUP_SEGMENT = "Muse 官方 · 图像分割";
const GROUP_COMPAT = "兼容模型 · 旧画布入口";
export const HOT_MODEL_SECONDARY_GROUP = "更多模型 · 外部 API Key";

export const HOT_MODELS: HotModel[] = [
  // 智能调度永远置顶
  {
    id: "auto",
    name: "智能调度",
    desc: "一键出片",
    badge: "一键出片",
    triggerName: "智能调度",
    iconKind: "sparkles",
  },
  // Muse 官方 · 视频（Meta Model API: muse-video-2.0）
  {
    id: "muse-video-2.0",
    name: "Muse Video 2",
    desc: "30s 音画同步",
    badge: "30s 新",
    prefKind: "video",
    modelValue: "muse-video-2.0",
    group: GROUP_VIDEO,
    optionDesc: "最多 20 参考图 · 5 视频 · 5 音频",
    triggerName: "Muse Video 2",
    iconKind: "video",
  },
  // Muse 官方 · 图片
  {
    id: "muse-image-2.0",
    name: "Muse Image 2",
    desc: "高清生图/改图",
    badge: "2.0 新",
    prefKind: "image",
    modelValue: "muse-image-2.0",
    group: GROUP_IMAGE,
    optionDesc: "最多 10 张参考图",
    triggerName: "Muse Image 2",
    iconKind: "image",
  },
  {
    id: "muse-image-1.0",
    name: "Muse Image 1",
    desc: "联网搜索生图",
    badge: "可联网",
    prefKind: "image",
    modelValue: "muse-image-1.0",
    group: GROUP_IMAGE,
    optionDesc: "对话式改图 · 联网搜索",
    triggerName: "Muse Image 1",
    iconKind: "image",
  },
  // Muse 官方 · 推理 / 脚本
  {
    id: "muse-wonder-1.0",
    name: "Muse Wonder",
    desc: "旗舰推理/剧本",
    badge: "旗舰",
    prefKind: "script",
    modelValue: "muse-wonder-1.0",
    group: GROUP_REASON,
    optionDesc: "1M 上下文 · 长程 Agent",
    triggerName: "Muse Wonder",
    iconKind: "script",
  },
  {
    id: "muse-spark-1.3",
    name: "Muse Spark 1.3",
    desc: "主力脚本/Agent",
    badge: "1.3 新",
    prefKind: "script",
    modelValue: "muse-spark-1.3",
    group: GROUP_REASON,
    optionDesc: "1M 上下文 · 官方推荐",
    triggerName: "Muse Spark 1.3",
    iconKind: "script",
  },
  {
    id: "muse-ember-1.1",
    name: "Muse Ember 1.1",
    desc: "极速批量执行",
    badge: "1.1 新",
    prefKind: "script",
    modelValue: "muse-ember-1.1",
    group: GROUP_REASON,
    optionDesc: "快速低成本 · 批量/路由",
    triggerName: "Muse Ember 1.1",
    iconKind: "script",
  },
  // Muse 官方 · 语音 / 音频
  // v0.14.14: API-only endpoints — direct VM chat cannot run them; the
  // picker + generation path show an explicit honest hint instead of a
  // silent wrong-model run.
  {
    id: "muse-voice-transcribe-1.0",
    name: "Muse Voice Transcribe",
    desc: "语音转文字",
    badge: "需Key",
    apiOnly: true,
    modelValue: "muse-voice-transcribe-1.0",
    group: GROUP_VOICE,
    optionDesc: `${DIRECT_API_ONLY_HINT} · 25 语言 · 说话人分离`,
    triggerName: "Muse Voice Transcribe",
    iconKind: "audio",
  },
  {
    id: "muse-realtime-voice-1.0",
    name: "Muse Realtime Voice",
    desc: "实时语音对话",
    badge: "需Key",
    apiOnly: true,
    modelValue: "muse-realtime-voice-1.0",
    group: GROUP_VOICE,
    optionDesc: `${DIRECT_API_ONLY_HINT} · 11 语言（含普通话）`,
    triggerName: "Muse Realtime Voice",
    iconKind: "audio",
  },
  // Muse 官方 · 图像分割
  {
    id: "sam-3.1",
    name: "SAM 3.1",
    desc: "图视频抠图分割",
    badge: "需Key",
    apiOnly: true,
    modelValue: "sam-3.1",
    group: GROUP_SEGMENT,
    optionDesc: `${DIRECT_API_ONLY_HINT} · 文本提示框选/蒙版 · 视频追踪`,
    triggerName: "SAM 3.1",
    iconKind: "image",
  },
  // 兼容旧画布入口
  {
    id: "audio",
    name: "Muse Audio",
    desc: "配音 · 音色",
    badge: "兼容",
    prefKind: "audio",
    group: GROUP_COMPAT,
    triggerName: "Muse Audio",
    iconKind: "audio",
  },
  {
    id: "script",
    name: "Muse 脚本",
    desc: "分镜/台词",
    badge: "兼容",
    prefKind: "script",
    modelValue: "Muse 脚本",
    group: GROUP_COMPAT,
    triggerName: "Muse 脚本",
    iconKind: "script",
  },
  {
    id: "video",
    name: "Muse Video",
    desc: "镜头视频（经典）",
    badge: "兼容",
    prefKind: "video",
    group: GROUP_COMPAT,
    triggerName: "Muse Video",
    iconKind: "video",
  },
  // 外部 API Key 模型（需要自备 Key；未配置时显示去配Key + 官方平台直达）
  { id: "kling", name: "Kling 可灵", desc: "运动镜头", badge: "动漫SOTA", prefKind: "video", external: true, group: HOT_MODEL_SECONDARY_GROUP, iconKind: "film" },
  { id: "veo3", name: "Veo 3", desc: "电影级视频", badge: "声画同步", prefKind: "video", external: true, group: HOT_MODEL_SECONDARY_GROUP, iconKind: "film" },
  { id: "sora2", name: "Sora 2", desc: "创意长镜头", badge: "热门视频", prefKind: "video", external: true, group: HOT_MODEL_SECONDARY_GROUP, iconKind: "film" },
  { id: "seedance", name: "Seedance 即梦", desc: "丝滑转场", badge: "短剧爆款", prefKind: "video", external: true, group: HOT_MODEL_SECONDARY_GROUP, iconKind: "film" },
  { id: "wan", name: "Wan 万相", desc: "写实动作", badge: "开源强", prefKind: "video", external: true, group: HOT_MODEL_SECONDARY_GROUP, iconKind: "film" },
  { id: "runway", name: "Runway Gen-4", desc: "专业影视", badge: "运镜控", prefKind: "video", external: true, group: HOT_MODEL_SECONDARY_GROUP, iconKind: "film" },
  { id: "midjourney", name: "Midjourney", desc: "艺术生图", badge: "美学最强", prefKind: "image", external: true, group: HOT_MODEL_SECONDARY_GROUP, iconKind: "image" },
  { id: "flux", name: "Flux", desc: "精准控图", badge: "高还原", prefKind: "image", external: true, group: HOT_MODEL_SECONDARY_GROUP, iconKind: "image" },
];

export function hotModelIcon(id: HotModelId): ReactNode {
  const kind = HOT_MODELS.find((m) => m.id === id)?.iconKind ?? "sparkles";
  if (kind === "video") return <IconVideo size={20} />;
  if (kind === "image") return <IconImage size={20} />;
  if (kind === "audio") return <IconAudio size={20} />;
  if (kind === "script") return <IconScript size={20} />;
  if (kind === "film") return <IconFilm size={20} />;
  return <IconSparkles size={20} />;
}

// Persist the tapped model into the shared canvas generation defaults
// (muse-canvas-gen-prefs-v1) so new nodes in a canvas start with it.
export function persistHotModelPick(id: HotModelId): void {
  const picked = HOT_MODELS.find((m) => m.id === id);
  if (!picked) return;
  try {
    const raw = localStorage.getItem(GEN_PREFS_KEY);
    const prefs = (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    const prev =
      prefs.modelByKind && typeof prefs.modelByKind === "object"
        ? { ...(prefs.modelByKind as Record<string, unknown>) }
        : {};
    const apiOnly = picked.apiOnly === true || isApiOnlyMuseModel(id);
    if (id === "auto") {
      prev.image = "智能模型";
      prev.video = "智能模型";
      prev.audio = "智能模型";
      prev.text = "智能模型";
    } else if (apiOnly) {
      // v0.14.14: never poison modelByKind with an API-only endpoint — it
      // would silently try to run as the image/script model and fail later.
    } else if (picked.prefKind) {
      prev[picked.prefKind] = picked.modelValue ?? picked.name;
    }
    localStorage.setItem(
      GEN_PREFS_KEY,
      JSON.stringify({
        ...prefs,
        modelByKind: prev,
        ...(picked.external
          ? { modelRoute: "api-key-backend", lastExternalModel: picked.name }
          : apiOnly
            ? { modelRoute: "api-key-only", lastApiOnlyModel: picked.name }
            : {}),
      }),
    );
  } catch {
    /* storage unavailable: picker still highlights the choice */
  }
}

/** Official API open-platform console for each external API-key model. */
export const HOT_MODEL_API_URLS: Partial<Record<HotModelId, string>> = {
  kling: "https://app.klingai.com/cn/dev/api-key",
  veo3: "https://aistudio.google.com/apikey",
  sora2: "https://platform.openai.com/api-keys",
  seedance: "https://console.volcengine.com/ark",
  wan: "https://bailian.console.aliyun.com/",
  runway: "https://dev.runwayml.com/",
  midjourney: "https://www.midjourney.com/",
  flux: "https://dashboard.bfl.ai/",
};

/** Extra note for models without an official direct API. */
export const HOT_MODEL_API_NOTES: Partial<Record<HotModelId, string>> = {
  midjourney: "官方暂无直连 API · 可配中转 Key",
};

type SavedApiKey = {
  presetId?: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  enabled?: boolean;
};

/**
 * Read the existing API Key 设置中心 storage (apiKeys.tsx STORAGE_KEY:
 * muse-canvas-api-keys-v1). Never invents a second disconnected store.
 */
export function loadModelApiKeys(): Record<string, SavedApiKey> {
  try {
    const raw = localStorage.getItem(API_KEYS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, SavedApiKey>)
      : {};
  } catch {
    return {};
  }
}

const EXTERNAL_KEY_PRESETS: Partial<
  Record<HotModelId, { presets: string[]; urlHint?: RegExp }>
> = {
  kling: { presets: ["jimeng-kling", "custom"], urlHint: /kling/i },
  veo3: { presets: ["gemini"], urlHint: /gemini|googleapis/i },
  sora2: { presets: ["openai"], urlHint: /openai/i },
  seedance: { presets: ["doubao", "jimeng-kling", "custom"], urlHint: /volc|ark|jimeng|seedance/i },
  wan: { presets: ["qwen", "custom"], urlHint: /dashscope|bailian|aliyuncs|wan/i },
  runway: { presets: ["custom"], urlHint: /runway/i },
  midjourney: { presets: ["custom"], urlHint: /midjourney/i },
  flux: { presets: ["custom"], urlHint: /bfl\.ai|flux/i },
};

export function isExternalModelKeyConfigured(
  id: HotModelId,
  saved: Record<string, SavedApiKey> = loadModelApiKeys(),
): boolean {
  const rule = EXTERNAL_KEY_PRESETS[id];
  if (!rule) return false;
  for (const presetId of rule.presets) {
    const entry = saved[presetId];
    if (!entry || !String(entry.apiKey ?? "").trim()) continue;
    if (presetId === "custom" && rule.urlHint) {
      const hay = `${entry.baseUrl ?? ""} ${entry.model ?? ""}`;
      if (!rule.urlHint.test(hay)) continue;
    }
    return true;
  }
  return false;
}

export const MODEL_SELECT_TRIGGER_PREFIX = "模型选择";

export function modelSelectTriggerLabel(m: HotModel): string {
  const short = m.triggerName ?? m.name;
  return `${MODEL_SELECT_TRIGGER_PREFIX} · ${short}`;
}

/** Build the complete「模型选择」option list (Muse official first, then external). */
export function buildHotSelectOptions(
  saved: Record<string, SavedApiKey> = loadModelApiKeys(),
): GlassSelectOption[] {
  return HOT_MODELS.map((m) => {
    const opt: GlassSelectOption = {
      value: m.id,
      label: `${m.name} · ${m.desc}`,
      triggerLabel: modelSelectTriggerLabel(m),
      badge: m.id === "auto" ? "默认" : m.badge,
      group: m.group,
      icon: hotModelIcon(m.id),
      text: `${m.name} ${m.desc} ${m.modelValue ?? ""}`,
      ...(m.optionDesc ? { desc: m.optionDesc } : {}),
    };
    if (m.external) {
      opt.apiKey = {
        configured: isExternalModelKeyConfigured(m.id, saved),
        url: HOT_MODEL_API_URLS[m.id],
      };
      if (HOT_MODEL_API_NOTES[m.id]) opt.desc = HOT_MODEL_API_NOTES[m.id];
    }
    if (m.apiOnly === true || isApiOnlyMuseModel(m.id)) {
      // Honest hint in the dropdown row + trigger label.
      const route = resolveMuseModelRoute(m.id);
      opt.badge = "需Key";
      opt.desc = route ? `${DIRECT_API_ONLY_HINT} · ${route.desc}` : DIRECT_API_ONLY_HINT;
      opt.triggerLabel = `${MODEL_SELECT_TRIGGER_PREFIX} · ${modelDisplayLabel(m.id)}`;
    }
    return opt;
  });
}

export function ModelSelect({
  value,
  onChange,
  open,
  onOpenChange,
}: {
  value: HotModelId;
  onChange: (id: HotModelId) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const bump = () => setRev((v) => v + 1);
    window.addEventListener("storage", bump);
    window.addEventListener("focus", bump);
    document.addEventListener("visibilitychange", bump);
    return () => {
      window.removeEventListener("storage", bump);
      window.removeEventListener("focus", bump);
      document.removeEventListener("visibilitychange", bump);
    };
  }, []);
  // Re-read the API Key store whenever the dropdown opens / closes.
  useEffect(() => {
    setRev((v) => v + 1);
  }, [open]);

  const options = useMemo(() => buildHotSelectOptions(), [open, rev]);

  return (
    <GlassSelect
      aria-label="模型选择"
      value={value}
      options={options}
      placeholder="模型选择"
      className="model-select"
      open={open}
      onOpenChange={onOpenChange}
      tempo="quick"
      onValueChange={(next) => {
        const id = next as HotModelId;
        persistHotModelPick(id);
        onChange(id);
      }}
    />
  );
}
