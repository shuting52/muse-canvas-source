// Muse.ai in-app login, auto-recognition & direct action bridge.
//
// The standalone app (Android APK / Windows / Web) can run without any custom
// backend: the user signs in to https://muse.ai inside the in-app login sheet
// (Android WebView / Electron login window) and the app detects the session
// automatically. Once logged in with access to the private space
// 「Muse无限画布」(slug `libtvshi-wu-xian-hua-bu`), every typed action
// (`listCanvases`, `createCanvas`, `enqueueGeneration`, `sendAgentMessage`, …)
// is POSTed to that space's own runtime endpoint
// `https://muse.ai/s/libtvshi-wu-xian-hua-bu/actions` with the user's Muse
// session cookies — so AI generation runs directly on Muse, with no CORS
// problem (the native bridge performs the request with HttpURLConnection and
// the WebView CookieManager; Electron does the same in the main process).
//
// Detection:
//   1. Android/Electron bridge `getMuseAuthStatus()` reports whether session
//      cookies exist (native CookieManager / Electron session cookies).
//   2. A real action probe (`listCanvases`) against the space endpoints proves
//      the session works: HTTP 2xx → loggedIn + spaceAccess; 403 → logged in
//      but this account cannot access the space; 401 → session expired.
// The result is cached in localStorage so `invokeAction` can route
// synchronously on the next request.

export const MUSE_ORIGIN = "https://muse.ai";
export const MUSE_SPACE_SLUG = "libtvshi-wu-xian-hua-bu";
export const MUSE_SPACE_URL = `${MUSE_ORIGIN}/s/${MUSE_SPACE_SLUG}`;
export const MUSE_ACTION_ENDPOINT = `${MUSE_SPACE_URL}/actions`;

// v2 (v0.8.1): v1 caches could contain the old false-positive
// "loggedIn: true" from anonymous cookies — start clean.
const AUTH_CACHE_KEY = "muse-canvas-muse-auth-v2";
const CHANGE_EVENT = "muse-auth-changed";

export type MuseProfile = {
  name?: string;
  email?: string;
  avatarUrl?: string;
};

export type MuseAuthSource = "android" | "desktop" | "web" | "muse-space" | "none";

export type MuseAuthStatus = {
  loggedIn: boolean;
  /** True when the space actions endpoint answered for this session. */
  spaceAccess: boolean;
  /** Whether the space probe actually reached muse.ai (false = unknown/offline). */
  spaceChecked: boolean;
  profile: MuseProfile;
  source: MuseAuthSource;
  checkedAt: number;
  note?: string;
};

type BaseFetchResult = {
  ok: boolean;
  status: number;
  body: string;
  error?: string;
};

export type MuseHttpError = Error & {
  museStatus: number;
  museBody: string;
  museNetwork: boolean;
};

function makeMuseError(message: string, status: number, body: string, network = false): MuseHttpError {
  const e = new Error(message) as MuseHttpError;
  e.name = "MuseHttpError";
  e.museStatus = status;
  e.museBody = body;
  e.museNetwork = network;
  return e;
}

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function defaultStatus(): MuseAuthStatus {
  return {
    loggedIn: false,
    spaceAccess: false,
    spaceChecked: false,
    profile: {},
    source: "none",
    checkedAt: 0,
  };
}

export function getCachedMuseAuth(): MuseAuthStatus {
  const storage = safeStorage();
  if (!storage) return defaultStatus();
  try {
    const raw = storage.getItem(AUTH_CACHE_KEY);
    if (!raw) return defaultStatus();
    const parsed = JSON.parse(raw) as Partial<MuseAuthStatus> | null;
    if (!parsed || typeof parsed !== "object") return defaultStatus();
    return {
      loggedIn: Boolean(parsed.loggedIn),
      spaceAccess: Boolean(parsed.spaceAccess),
      spaceChecked: Boolean(parsed.spaceChecked),
      profile:
        parsed.profile && typeof parsed.profile === "object"
          ? {
              name: typeof parsed.profile.name === "string" ? parsed.profile.name : undefined,
              email: typeof parsed.profile.email === "string" ? parsed.profile.email : undefined,
              avatarUrl:
                typeof parsed.profile.avatarUrl === "string" ? parsed.profile.avatarUrl : undefined,
            }
          : {},
      source: (parsed.source as MuseAuthSource) ?? "none",
      checkedAt: typeof parsed.checkedAt === "number" ? parsed.checkedAt : 0,
      note: typeof parsed.note === "string" ? parsed.note : undefined,
    };
  } catch {
    return defaultStatus();
  }
}

function writeCache(status: MuseAuthStatus): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(AUTH_CACHE_KEY, JSON.stringify(status));
  } catch {
    /* storage unavailable: routing falls back to local mode */
  }
}

// Listeners notified whenever the auth status is refreshed.
const listeners = new Set<(status: MuseAuthStatus) => void>();
let lastEmittedKey = "";

function statusKey(s: MuseAuthStatus): string {
  return `${s.loggedIn}|${s.spaceAccess}|${s.source}|${s.profile.name ?? ""}|${s.profile.email ?? ""}`;
}

function emit(status: MuseAuthStatus): void {
  const key = statusKey(status);
  if (key === lastEmittedKey) return;
  lastEmittedKey = key;
  for (const fn of listeners) {
    try {
      fn(status);
    } catch {
      /* ignore listener errors */
    }
  }
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: status }));
    }
  } catch {
    /* CustomEvent unavailable */
  }
}

export function subscribeMuseAuth(fn: (status: MuseAuthStatus) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function museAuthEventName(): string {
  return CHANGE_EVENT;
}

export function hasNativeMuseBridge(): "android" | "desktop" | null {
  try {
    if (typeof window === "undefined") return null;
    if (window.MuseAndroid?.museFetch) return "android";
    if (window.MuseDesktop?.museFetch) return "desktop";
  } catch {
    /* no bridge */
  }
  return null;
}

// True when the page itself is served from muse.ai (the web space build):
// `./actions` already runs with the page's own Muse session.
export function isInsideMuseSpace(): boolean {
  try {
    if (typeof __MUSE_STANDALONE__ !== "undefined" && __MUSE_STANDALONE__) {
      return false;
    }
  } catch {
    /* not standalone */
  }
  try {
    return typeof location !== "undefined" && /(^|\.)muse\.ai$/i.test(location.hostname);
  } catch {
    return false;
  }
}

export function isMuseConnected(): boolean {
  const s = getCachedMuseAuth();
  return s.loggedIn && s.spaceAccess;
}

export function isMuseLoggedIn(): boolean {
  return getCachedMuseAuth().loggedIn;
}

type NativeAuthInfo = {
  loggedIn: boolean;
  hasSessionCookies: boolean;
  authCookie: boolean;
  spaceAccess: boolean;
  profile: MuseProfile;
  updatedAt: number;
};

function parseNativeAuth(raw: string | null | undefined): NativeAuthInfo | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Record<string, unknown>;
    const prof = (p.profile ?? {}) as Record<string, unknown>;
    const pick = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    return {
      loggedIn: Boolean(p.loggedIn),
      hasSessionCookies: Boolean(p.hasSessionCookies),
      authCookie: Boolean(p.authCookie),
      spaceAccess: Boolean(p.spaceAccess),
      profile: {
        name: pick(prof.name) ?? pick(p.profileName),
        email: pick(prof.email) ?? pick(p.profileEmail),
        avatarUrl: pick(prof.avatarUrl) ?? pick(p.profileAvatar),
      },
      updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

async function readNativeAuth(bridge: "android" | "desktop"): Promise<NativeAuthInfo | null> {
  try {
    const raw =
      bridge === "android"
        ? await window.MuseAndroid?.getMuseAuthStatus?.()
        : await window.MuseDesktop?.getMuseAuthStatus?.();
    return parseNativeAuth(typeof raw === "string" ? raw : null);
  } catch {
    return null;
  }
}

function persistNativeAuth(bridge: "android" | "desktop", status: MuseAuthStatus): void {
  try {
    const payload = JSON.stringify({
      loggedIn: status.loggedIn,
      spaceAccess: status.spaceAccess,
      profile: status.profile,
      updatedAt: status.checkedAt,
    });
    if (bridge === "android") window.MuseAndroid?.setMuseAuthStatus?.(payload);
    else window.MuseDesktop?.setMuseAuthStatus?.(payload);
  } catch {
    /* optional */
  }
}

// Perform an HTTP request through the native bridge (cookies included, no CORS).
async function bridgeFetch(
  bridge: "android" | "desktop",
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
): Promise<BaseFetchResult> {
  const optionsJson = JSON.stringify({
    method: init.method ?? "GET",
    headers: init.headers ?? {},
    body: init.body ?? null,
    timeoutMs: init.timeoutMs ?? 60000,
  });
  try {
    const raw =
      bridge === "android"
        ? await window.MuseAndroid?.museFetch?.(url, optionsJson)
        : await window.MuseDesktop?.museFetch?.(url, optionsJson);
    if (!raw) return { ok: false, status: 0, body: "", error: "原生桥接不可用" };
    const parsed = JSON.parse(String(raw)) as Record<string, unknown>;
    const status = typeof parsed.status === "number" ? parsed.status : 0;
    const body = typeof parsed.body === "string" ? parsed.body : "";
    const error = typeof parsed.error === "string" ? parsed.error : undefined;
    return { ok: status >= 200 && status < 300, status, body, error };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      body: "",
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

// Plain browser fetch (used only when the page itself is on muse.ai).
async function webFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
): Promise<BaseFetchResult> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), init.timeoutMs ?? 30000);
  try {
    const res = await fetch(url, {
      method: init.method ?? "GET",
      headers: init.headers,
      body: init.body,
      credentials: "include",
      signal: ctrl.signal,
    });
    const body = await res.text();
    return { ok: res.ok, status: res.status, body };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      body: "",
      error: e instanceof Error ? e.message : String(e),
    };
  } finally {
    window.clearTimeout(timer);
  }
}

function bridgeOrWebFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
): Promise<BaseFetchResult> {
  const bridge = hasNativeMuseBridge();
  if (bridge) return bridgeFetch(bridge, url, init);
  return webFetch(url, init);
}

// Probe the space's actions endpoint with a cheap read-only action. This is the
// real proof that the Muse session is valid for the canvas space.
async function probeMuseSpace(): Promise<BaseFetchResult> {
  return bridgeOrWebFetch(MUSE_ACTION_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ action: "listCanvases", args: {} }),
    timeoutMs: 15000,
  });
}

function parseJsonSafe(text: string): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

let refreshInFlight: Promise<MuseAuthStatus> | null = null;

/**
 * Re-check the Muse.ai login state and save it to the cache.
 * Safe to call on every home mount / after login / after focus.
 */
export function refreshMuseAuth(): Promise<MuseAuthStatus> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const prev = getCachedMuseAuth();
    let next: MuseAuthStatus;

    if (isInsideMuseSpace()) {
      next = {
        loggedIn: true,
        spaceAccess: true,
        spaceChecked: true,
        profile: prev.profile,
        source: "muse-space",
        checkedAt: Date.now(),
        note: "运行在 Muse 空间内，直接使用当前 Muse 登录态",
      };
    } else {
      const bridge = hasNativeMuseBridge();
      if (bridge) {
        const native = await readNativeAuth(bridge);
        // No cookies at all and no verified login → definitely signed out.
        if (!native || (!native.hasSessionCookies && !native.loggedIn)) {
          next = {
            loggedIn: false,
            spaceAccess: false,
            spaceChecked: false,
            profile: {},
            source: bridge,
            checkedAt: Date.now(),
            note: "还没有登录 Muse.ai",
          };
        } else {
          const probe = await probeMuseSpace();
          const parsed = parseJsonSafe(probe.body);
          const parsedObj =
            parsed && typeof parsed === "object" && !Array.isArray(parsed)
              ? (parsed as Record<string, unknown>)
              : null;
          const looksLikeCanvases = Boolean(parsedObj && Array.isArray(parsedObj.canvases));
          // STRICT: spaceAccess requires a real HTTP 2xx JSON answer from the
          // space's own actions endpoint. Anonymous visitors can get 403 (or
          // an HTML/error 200) — that must never be reported as logged in.
          if (probe.ok && parsedObj !== null && (looksLikeCanvases || Object.keys(parsedObj).length > 0)) {
            next = {
              loggedIn: true,
              spaceAccess: true,
              spaceChecked: true,
              profile: native.profile,
              source: bridge,
              checkedAt: Date.now(),
            };
          } else if (probe.status === 401) {
            next = {
              loggedIn: false,
              spaceAccess: false,
              spaceChecked: true,
              profile: {},
              source: bridge,
              checkedAt: Date.now(),
              note: "Muse.ai 登录已失效，请重新登录",
            };
          } else if (probe.status === 403) {
            // 403 without a verified native login = still not signed in.
            // Only a session that MuseAuthActivity actually verified (saved
            // PREF_MUSE_LOGGED_IN) can be "logged in, no space access".
            const verified = native.loggedIn && native.hasSessionCookies;
            next = {
              loggedIn: verified,
              spaceAccess: false,
              spaceChecked: true,
              profile: verified ? native.profile : {},
              source: bridge,
              checkedAt: Date.now(),
              note: verified
                ? "已登录 Muse.ai，但当前账号无法访问空间「Muse无限画布」"
                : "还没有登录 Muse.ai",
            };
          } else {
            // Network error / unexpected status: only trust a previously
            // verified native login, never cookie heuristics.
            const verified = native.loggedIn && native.hasSessionCookies;
            next = {
              loggedIn: verified,
              spaceAccess: false,
              spaceChecked: probe.status > 0,
              profile: verified ? native.profile : {},
              source: bridge,
              checkedAt: Date.now(),
              note:
                probe.status > 0
                  ? `Muse 空间返回 HTTP ${probe.status}，暂时无法调用 Muse 生成`
                  : `连不上 muse.ai：${probe.error ?? "网络异常"}`,
            };
          }
        }
        writeCache(next);
        persistNativeAuth(bridge, next);
      } else {
        // Plain browser outside muse.ai: try the same-origin/public probe. A
        // cross-origin fetch to muse.ai is normally blocked by CORS, so this
        // only succeeds when the page is served from muse.ai already.
        const probe = await probeMuseSpace().catch(
          (): BaseFetchResult => ({ ok: false, status: 0, body: "", error: "CORS" }),
        );
        const webParsed = parseJsonSafe(probe.body);
        const webObj =
          webParsed && typeof webParsed === "object" && !Array.isArray(webParsed)
            ? (webParsed as Record<string, unknown>)
            : null;
        if (probe.ok && webObj !== null && Object.keys(webObj).length > 0) {
          next = {
            loggedIn: true,
            spaceAccess: true,
            spaceChecked: true,
            profile: prev.profile,
            source: "web",
            checkedAt: Date.now(),
          };
        } else {
          next = {
            loggedIn: false,
            spaceAccess: false,
            spaceChecked: false,
            profile: {},
            source: "web",
            checkedAt: Date.now(),
            note: "网页版请在 App 内登录 Muse.ai，或在「后端」填写自己的后端地址",
          };
        }
        writeCache(next);
      }
    }

    lastEmittedKey = ""; // always notify listeners after an explicit refresh
    emit(next);
    return next;
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export function openMuseLogin(): void {
  const bridge = hasNativeMuseBridge();
  try {
    if (bridge === "android") {
      window.MuseAndroid?.openMuseLogin?.();
      return;
    }
    if (bridge === "desktop") {
      window.MuseDesktop?.openMuseLogin?.();
      return;
    }
  } catch {
    /* fall through to web */
  }
  try {
    if (typeof window !== "undefined") {
      window.open(MUSE_ORIGIN, "_blank", "noopener");
    }
  } catch {
    /* popup blocked */
  }
  // Best-effort: if the browser shares cookies and CORS allows, the probe
  // picks the fresh session up; otherwise the UI explains the App path.
  let tries = 0;
  const timer = window.setInterval(() => {
    tries += 1;
    void refreshMuseAuth().finally(() => {
      if (tries >= 8) window.clearInterval(timer);
    });
  }, 2500);
}

export function logoutMuse(): void {
  const bridge = hasNativeMuseBridge();
  try {
    if (bridge === "android") window.MuseAndroid?.logoutMuse?.();
    else if (bridge === "desktop") window.MuseDesktop?.logoutMuse?.();
  } catch {
    /* ignore */
  }
  writeCache({
    loggedIn: false,
    spaceAccess: false,
    spaceChecked: false,
    profile: {},
    source: bridge ?? "web",
    checkedAt: Date.now(),
    note: "已退出 Muse.ai 登录",
  });
  lastEmittedKey = "";
  emit(getCachedMuseAuth());
}

/**
 * POST one typed action to the Muse space endpoint (`{action, args}` JSON),
 * authenticated with the user's Muse session cookies via the native bridge.
 */
export async function museActionPost(action: string, args: unknown): Promise<unknown> {
  const body = JSON.stringify({ action, args: args ?? {} });
  const res = await bridgeOrWebFetch(MUSE_ACTION_ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
    },
    body,
    timeoutMs: 180000,
  });
  if (res.status === 0) {
    throw makeMuseError(`连不上 muse.ai：${res.error ?? "网络异常"}`, 0, "", true);
  }
  if (res.status === 401) {
    throw makeMuseError("Muse.ai 登录已失效，请在主页重新登录 Muse.ai", 401, res.body);
  }
  if (res.status === 403) {
    throw makeMuseError("当前 Muse.ai 账号无权访问空间「Muse无限画布」", 403, res.body);
  }
  if (!res.ok) {
    const parsed = parseJsonSafe(res.body) as Record<string, unknown> | null;
    const msg =
      parsed && typeof parsed.error === "string" && parsed.error.trim()
        ? parsed.error.trim()
        : `Muse 空间返回 HTTP ${res.status}`;
    throw makeMuseError(msg, res.status, res.body);
  }
  const parsed = parseJsonSafe(res.body);
  if (parsed === null) return res.body;
  return parsed;
}

// Global hook the Android activity / Electron main process calls after the
// login sheet closes so the page picks up the new session instantly.
declare global {
  interface Window {
    __museAuthChanged?: () => void;
  }
}

if (typeof window !== "undefined") {
  window.__museAuthChanged = () => {
    void refreshMuseAuth();
  };
  // Electron preload can forward an auth-changed event as well.
  try {
    window.MuseDesktop?.onAuthChanged?.(() => {
      void refreshMuseAuth();
    });
  } catch {
    /* not desktop */
  }
  // Refresh once the page regains focus (e.g. after logging in in a browser
  // tab on desktop web) — throttled to at most once every 20s.
  try {
    window.addEventListener("focus", () => {
      if (Date.now() - getCachedMuseAuth().checkedAt > 20000 && hasNativeMuseBridge()) {
        void refreshMuseAuth();
      }
    });
  } catch {
    /* ignore */
  }
}
