// Standalone backend endpoint for the decoupled canvas client.
//
// The original client called `@hatch/space-sdk/client`'s `createActionClient`,
// which POSTs `{ action, args }` to `./actions` inside a Muse space. This
// adapter keeps that default (`./actions`) so the bundle still works inside a
// Muse space, and lets standalone builds (Web / Windows / Android) point at
// their own action gateway or traffic-pool backend by saving a base URL in
// localStorage under `muse-canvas-api-base`.
//
// Offline local mode: a standalone build with NO backend URL configured has
// nothing to POST to (file:// in the APK/Electron, or a static web host). In
// that case canvas project actions (list/create/get/save/rename/delete/import/
// export) are served from the localStorage store in `./localStore.ts`, and
// remote-only AI / generation / Agent actions throw a clear ActionError with
// next-step guidance instead of failing silently.

import { ActionError } from "./errors";
import { hasStoredApiKey, runLocalAction } from "./localStore";

export { ActionError } from "./errors";

export const API_BASE_STORAGE_KEY = "muse-canvas-api-base";
export const API_TOKEN_STORAGE_KEY = "muse-canvas-api-token";
export const DEFAULT_ACTION_ENDPOINT = "./actions";

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function getStoredApiBase(): string {
  const storage = safeStorage();
  if (!storage) return "";
  try {
    return (storage.getItem(API_BASE_STORAGE_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

export function setStoredApiBase(value: string): void {
  const storage = safeStorage();
  if (!storage) return;
  const trimmed = value.trim();
  try {
    if (trimmed) storage.setItem(API_BASE_STORAGE_KEY, trimmed);
    else storage.removeItem(API_BASE_STORAGE_KEY);
  } catch {
    /* storage unavailable: keep the default endpoint */
  }
}

export function getStoredApiToken(): string {
  const storage = safeStorage();
  if (!storage) return "";
  try {
    return (storage.getItem(API_TOKEN_STORAGE_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

export function setStoredApiToken(value: string): void {
  const storage = safeStorage();
  if (!storage) return;
  const trimmed = value.trim();
  try {
    if (trimmed) storage.setItem(API_TOKEN_STORAGE_KEY, trimmed);
    else storage.removeItem(API_TOKEN_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

// The user-configured backend base URL ("" = not configured).
export function getConfiguredBackendBase(): string {
  return getStoredApiBase();
}

// True when this bundle is the standalone build (Web / Windows / Android),
// where there is no Muse space host serving `./actions`. build-standalone.mjs
// defines __MUSE_STANDALONE__ = true; inside a Muse space the identifier is
// absent, so the typeof guards below stay safe.
export function isStandaloneBuild(): boolean {
  try {
    if (typeof __MUSE_STANDALONE__ !== "undefined" && __MUSE_STANDALONE__) {
      return true;
    }
  } catch {
    /* not defined in the Muse space build */
  }
  try {
    return (
      typeof location !== "undefined" &&
      (location.protocol === "file:" || location.protocol === "content:")
    );
  } catch {
    return false;
  }
}

// Offline local mode: standalone runtime AND no backend URL configured.
// Every call re-reads localStorage, so saving a backend URL in 后端设置
// switches the next request straight back to the remote gateway.
export function isLocalStandaloneMode(): boolean {
  if (getConfiguredBackendBase()) return false;
  try {
    if (
      typeof document !== "undefined" &&
      document.documentElement.dataset.museLocalMode === "1"
    ) {
      return true;
    }
  } catch {
    /* ignore */
  }
  return isStandaloneBuild();
}

export function hasConfiguredApiKey(): boolean {
  return hasStoredApiKey();
}

function actionFeatureLabel(action: string): string {
  switch (action) {
    case "sendAgentMessage":
    case "stopAgentRun":
    case "listAgentMessages":
      return "AI 对话 / 全自动建画布";
    case "enqueueGeneration":
    case "cancelGeneration":
    case "retryGenerationBackfill":
      return "AI 生成（图片 / 视频 / 音频）";
    case "requestTranscription":
    case "transcriptionStatus":
      return "语音转写";
    case "recognizeProductImage":
      return "商品图识别";
    case "draftCommerceByName":
      return "电商文案生成";
    case "testApiKey":
    case "generateWithApiKey":
      return "API Key 测试 / 生成";
    case "createAgentSkill":
    case "deleteAgentSkill":
    case "importSkillFromWeb":
      return "技能管理";
    default:
      return "这个功能";
  }
}

// Friendly, actionable explanation for remote-only actions in local mode.
export function localOfflineMessage(feature = "AI 生成和 Agent 功能"): string {
  if (hasStoredApiKey()) {
    return `离线本地模式：本机已保存 API Key，但${feature}需要连接后端转发，暂时用不了。请点右上角「后端」填写后端地址后再试；画布的新建、编辑和保存在本机照常可用。`;
  }
  return `离线本地模式：还没配置后端地址，也没有保存 API Key，${feature}需要连接后端才能用。点「+ 新建」可以在本机直接新建画布、编辑节点并自动保存在本机；想用 AI 能力，点右上角「后端」填地址，或点「API Key」填你自己的 Key。`;
}

// Turn a configured base URL (for example `https://pool.example.com`,
// `https://pool.example.com/api`, `/api`) into the action endpoint. A value
// that already ends in `/actions` is used as-is.
export function resolveActionEndpoint(rawBase: string = getStoredApiBase()): string {
  const base = rawBase.trim();
  if (!base) return DEFAULT_ACTION_ENDPOINT;
  const withoutTrailingSlash = base.replace(/\/+$/, "");
  if (/\/actions$/i.test(withoutTrailingSlash)) return withoutTrailingSlash;
  return `${withoutTrailingSlash}/actions`;
}

export function getActionEndpoint(): string {
  return resolveActionEndpoint();
}

function pickErrorMessage(data: unknown): string | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  for (const key of ["error", "message", "detail"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export async function invokeAction<T>(action: string, args: unknown): Promise<T> {
  if (isLocalStandaloneMode()) {
    const local = runLocalAction(action, args);
    if (local.handled) return local.result as T;
    throw new ActionError(
      localOfflineMessage(actionFeatureLabel(action)),
      503,
      "LOCAL_OFFLINE",
    );
  }

  const endpoint = getActionEndpoint();
  const token = getStoredApiToken();
  const sameOrigin = endpoint.startsWith("./") || endpoint.startsWith("/");
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      credentials: sameOrigin ? "same-origin" : "omit",
      body: JSON.stringify({ action, args: args ?? {} }),
    });
  } catch (error) {
    throw new ActionError(
      `连不上后端（${endpoint}）：${error instanceof Error ? error.message : String(error)}`,
      0,
    );
  }

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!response.ok) {
    throw new ActionError(
      pickErrorMessage(data) ?? `请求失败（HTTP ${response.status}）`,
      response.status,
    );
  }

  return data as T;
}
