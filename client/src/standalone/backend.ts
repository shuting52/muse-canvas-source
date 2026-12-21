// Standalone backend endpoint for the decoupled canvas client.
//
// The original client called `@hatch/space-sdk/client`'s `createActionClient`,
// which POSTs `{ action, args }` to `./actions` inside a Muse space. This
// adapter keeps that default (`./actions`) so the bundle still works inside a
// Muse space, and lets standalone builds (Web / Windows / Android) point at
// their own action gateway or traffic-pool backend by saving a base URL in
// localStorage under `muse-canvas-api-base`.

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

export class ActionError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ActionError";
    this.status = status;
    if (code) this.code = code;
  }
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
