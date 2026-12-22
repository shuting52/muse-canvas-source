// Muse.ai in-app login, auto-recognition & direct action bridge.
//
// The standalone app (Android APK / Windows / Web) can run without any custom
// backend: the user signs in to https://muse.ai inside the in-app login sheet
// (Android WebView / Electron login window) and the app detects the session
// automatically. Once logged in with access to the user's Muse space (the
// default fallback is slug `libtvshi-wu-xian-hua-bu`, but users can configure
// their own slug / space URL), every typed action (`listCanvases`,
// `createCanvas`, `enqueueGeneration`, `sendAgentMessage`, …) is POSTed to
// that space's own runtime endpoint `https://muse.ai/s/<slug>/actions` with
// the user's Muse session cookies — so AI generation runs directly on Muse,
// with no CORS problem (the native bridge performs the request with
// HttpURLConnection and the WebView CookieManager; Electron does the same in
// the main process).
//
// Detection:
//   1. Android/Electron bridge `getMuseAuthStatus()` reports whether session
//      cookies exist (native CookieManager / Electron session cookies).
//   2. A real action probe (`listCanvases`) against the configured space
//      endpoint proves the session works: HTTP 2xx → loggedIn + spaceAccess;
//      401 → session expired. When the configured slug answers 403 / 404 the
//      client attempts a read-only discovery (GET /api/spaces, /s, /, /api/me)
//      and probes candidate slugs until one answers HTTP 2xx, saving the first
//   3. If the space is not accessible (403 / 404) but the user IS logged in
//      and verified (`loggedIn: true, spaceAccess: false`), the app stays
//      ready in built-in Muse direct mode (v0.8.9, see ./museDirect.ts): the
//      user's own Muse personal VM is reached through the Hatch Noise
//      gateway, without needing any Muse space.
// The result is cached in localStorage so `invokeAction` can route
// synchronously on the next request.

import { callNativeAsyncBridge } from "./nativeAsync";

export const MUSE_ORIGIN = "https://muse.ai";
/** Fallback space slug only — users can configure their own space. */
export const DEFAULT_MUSE_SPACE_SLUG = "libtvshi-wu-xian-hua-bu";
/** localStorage key holding the user's configured Muse space slug. */
export const MUSE_SPACE_SLUG_STORAGE_KEY = "muse-canvas-muse-space-slug";
export const MUSE_SPACE_SLUG_CHANGE_EVENT = "muse-space-slug-changed";

// ---------- Configurable Muse space slug / URL ----------
// Accepts a bare slug (`my-canvas`), a space URL
// (`https://muse.ai/s/my-canvas`) or an actions URL
// (`https://muse.ai/s/my-canvas/actions`) and normalizes it to the slug.
const SPACE_SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const spaceSlugListeners = new Set<() => void>();

function notifySpaceSlugChanged(): void {
  for (const fn of spaceSlugListeners) {
    try {
      fn();
    } catch {
      /* ignore listener errors */
    }
  }
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(MUSE_SPACE_SLUG_CHANGE_EVENT));
    }
  } catch {
    /* CustomEvent unavailable */
  }
}

export function subscribeMuseSpaceSlug(fn: () => void): () => void {
  spaceSlugListeners.add(fn);
  return () => spaceSlugListeners.delete(fn);
}

/** Normalize a Muse space slug / URL into the bare slug ("" when invalid). */
export function parseMuseSpaceSlug(input: string | null | undefined): string {
  let raw = typeof input === "string" ? input.trim() : "";
  if (!raw) return "";
  raw = raw.replace(/^[<"'\s]+|[>"'\s]+$/g, "");
  const pathMatch = raw.match(/(?:^|\/)s\/([^/?#\s]+)/i);
  const captured = pathMatch?.[1];
  if (captured) {
    try {
      raw = decodeURIComponent(captured);
    } catch {
      raw = captured;
    }
  } else if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      const q = url.searchParams.get("space") ?? url.searchParams.get("slug");
      if (!q) return "";
      raw = q.trim();
    } catch {
      return "";
    }
  }
  raw = raw.replace(/^\/+|\/+$/g, "");
  if (!raw || !SPACE_SLUG_PATTERN.test(raw)) return "";
  return raw;
}

function getStoredMuseSpaceSlug(): string {
  const storage = safeStorage();
  if (!storage) return "";
  try {
    return parseMuseSpaceSlug(storage.getItem(MUSE_SPACE_SLUG_STORAGE_KEY));
  } catch {
    return "";
  }
}

function writeStoredMuseSpaceSlug(slug: string): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(MUSE_SPACE_SLUG_STORAGE_KEY, slug);
  } catch {
    /* storage unavailable */
  }
}

function syncMuseSpaceSlugToNative(slug: string): void {
  const bridge = hasNativeMuseBridge();
  if (!bridge) return;
  try {
    if (bridge === "android") window.MuseAndroid?.setMuseSpaceSlug?.(slug);
    else window.MuseDesktop?.setMuseSpaceSlug?.(slug);
  } catch {
    /* optional bridge method */
  }
}

/**
 * Current Muse space slug. Reads localStorage first, then the native
 * preference (Android SharedPreferences / Electron userData) and finally
 * falls back to DEFAULT_MUSE_SPACE_SLUG.
 */
export function getMuseSpaceSlug(): string {
  const stored = getStoredMuseSpaceSlug();
  if (stored) return stored;
  const bridge = hasNativeMuseBridge();
  if (bridge) {
    try {
      const raw =
        bridge === "android"
          ? window.MuseAndroid?.getMuseSpaceSlug?.()
          : window.MuseDesktop?.getMuseSpaceSlug?.();
      const slug = parseMuseSpaceSlug(typeof raw === "string" ? raw : "");
      if (slug) {
        writeStoredMuseSpaceSlug(slug);
        return slug;
      }
    } catch {
      /* fall back to default */
    }
  }
  return DEFAULT_MUSE_SPACE_SLUG;
}

/**
 * Save the user's Muse space slug (localStorage + native preferences).
 * Accepts a bare slug or a full `https://muse.ai/s/<slug>` / actions URL.
 * Empty input restores the default slug. Throws on an invalid non-empty input.
 */
export function setMuseSpaceSlug(input: string): string {
  const raw = (input ?? "").trim();
  const slug = raw ? parseMuseSpaceSlug(raw) : DEFAULT_MUSE_SPACE_SLUG;
  if (!slug) {
    throw new Error(
      `无法识别 Muse 空间地址「${raw}」：请填写空间 slug（如 my-canvas）或完整链接 https://muse.ai/s/my-canvas`,
    );
  }
  writeStoredMuseSpaceSlug(slug);
  syncMuseSpaceSlugToNative(slug);
  notifySpaceSlugChanged();
  return slug;
}

export function getMuseSpaceUrl(slug?: string): string {
  const resolved = parseMuseSpaceSlug(slug) || getMuseSpaceSlug();
  return `${MUSE_ORIGIN}/s/${resolved}`;
}

export function getMuseSpaceActionsUrl(slug?: string): string {
  return `${getMuseSpaceUrl(slug)}/actions`;
}

// Adopt a slug captured by the native login sheet (e.g. the user navigated to
// their own /s/<slug> inside MuseAuthActivity / the Electron login window).
function adoptNativeSpaceSlug(native: { spaceSlug?: string } | null): void {
  if (!native?.spaceSlug) return;
  const slug = parseMuseSpaceSlug(native.spaceSlug);
  if (!slug) return;
  if (getStoredMuseSpaceSlug() !== slug) {
    writeStoredMuseSpaceSlug(slug);
    notifySpaceSlugChanged();
  }
}

// v2 (v0.8.1): v1 caches could contain the old false-positive
// "loggedIn: true" from anonymous cookies — start clean.
const AUTH_CACHE_KEY = "muse-canvas-muse-auth-v2";
const CHANGE_EVENT = "muse-auth-changed";
// Web-only fallback: a Bearer token pasted in the plain browser build is kept
// in localStorage and only ever sent as Authorization to muse.ai.
const WEB_TOKEN_KEY = "muse-canvas-muse-bearer-token";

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
  /** The Muse space slug this status refers to. */
  spaceSlug?: string;
  profile: MuseProfile;
  source: MuseAuthSource;
  checkedAt: number;
  note?: string;
};

export type BaseFetchResult = {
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
      spaceSlug:
        typeof parsed.spaceSlug === "string" ? parseMuseSpaceSlug(parsed.spaceSlug) || undefined : undefined,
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
  spaceSlug?: string;
  profile: MuseProfile;
  updatedAt: number;
};

function parseNativeAuth(raw: string | null | undefined): NativeAuthInfo | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as Record<string, unknown>;
    const prof = (p.profile ?? {}) as Record<string, unknown>;
    const pick = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    const rawSlug = pick(p.spaceSlug);
    return {
      loggedIn: Boolean(p.loggedIn),
      hasSessionCookies: Boolean(p.hasSessionCookies),
      authCookie: Boolean(p.authCookie),
      spaceAccess: Boolean(p.spaceAccess),
      spaceSlug: rawSlug ? parseMuseSpaceSlug(rawSlug) || undefined : undefined,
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
      spaceSlug: status.spaceSlug ?? getMuseSpaceSlug(),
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
  const timeoutMs = init.timeoutMs ?? 60000;
  const optionsJson = JSON.stringify({
    method: init.method ?? "GET",
    headers: init.headers ?? {},
    body: init.body ?? null,
    timeoutMs,
  });
  try {
    let raw: string | undefined;
    // v0.9.9: Android exposes the fire-and-forget museFetchAsync so no HTTP
    // request ever runs synchronously on the JavaBridge thread (which froze
    // the whole WebView in v0.9.8 under a slow VPN connection).
    const androidAsync = bridge === "android" ? window.MuseAndroid?.museFetchAsync : undefined;
    if (bridge === "android" && typeof androidAsync === "function") {
      const android = window.MuseAndroid;
      const reply = await callNativeAsyncBridge(
        (reqId) => androidAsync.call(android, reqId, url, optionsJson),
        timeoutMs,
      );
      if (reply == null) {
        return {
          ok: false,
          status: 0,
          body: "",
          error: `请求超时（${Math.round(timeoutMs / 1000)} 秒），请稍后再试`,
        };
      }
      raw = reply;
    } else {
      raw =
        bridge === "android"
          ? await window.MuseAndroid?.museFetch?.(url, optionsJson)
          : await window.MuseDesktop?.museFetch?.(url, optionsJson);
    }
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

function webBearerToken(): string {
  const storage = safeStorage();
  if (!storage) return "";
  try {
    return (storage.getItem(WEB_TOKEN_KEY) ?? "").trim();
  } catch {
    return "";
  }
}

// Plain browser fetch (used only when the page itself is on muse.ai).
async function webFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
): Promise<BaseFetchResult> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), init.timeoutMs ?? 30000);
  const headers: Record<string, string> = { ...(init.headers ?? {}) };
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (
      (host === "muse.ai" || host.endsWith(".muse.ai")) &&
      !headers.Authorization &&
      !headers.authorization
    ) {
      const token = webBearerToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    /* relative URL */
  }
  try {
    const res = await fetch(url, {
      method: init.method ?? "GET",
      headers,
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

/**
 * Cookie-authenticated fetch to muse.ai (native bridge when available, plain
 * fetch otherwise). Shared with ./museDirect.ts so the direct-mode bootstrap
 * uses the exact same session cookies without CORS.
 */
export function museBridgeFetch(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number },
): Promise<BaseFetchResult> {
  return bridgeOrWebFetch(url, init);
}

// Probe a space's actions endpoint with a cheap read-only action. This is the
// real proof that the Muse session is valid for the configured canvas space.
async function probeMuseSpace(slug?: string): Promise<BaseFetchResult> {
  return bridgeOrWebFetch(getMuseSpaceActionsUrl(slug), {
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

// True when a probe answered HTTP 2xx with a non-empty JSON object.
function isSpaceProbeOk(res: BaseFetchResult): boolean {
  if (!res.ok) return false;
  const parsed = parseJsonSafe(res.body);
  return (
    parsed !== null &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    Object.keys(parsed as Record<string, unknown>).length > 0
  );
}

// Static / system routes on muse.ai — never treated as a space slug.
const RESERVED_SPACE_SEGMENTS = new Set([
  "s", "api", "actions", "login", "signin", "sign-in", "signup", "sign-up",
  "register", "auth", "otp", "verify", "verification", "security", "challenge",
  "2fa", "mfa", "password", "reset", "callback", "code", "dashboard", "home",
  "settings", "account", "profile", "me", "new", "create", "explore", "discover",
  "search", "templates", "template", "assets", "static", "public", "share", "invite",
  "pricing", "about", "terms", "privacy", "help", "support", "blog", "docs", "app",
  "embed", "members", "billing", "upgrade", "download", "downloads", "faq",
  "contact", "legal", "status", "notifications",
]);

function looksLikeDiscoverableSlug(slug: string): boolean {
  if (!slug || !SPACE_SLUG_PATTERN.test(slug)) return false;
  if (slug.length < 2) return false;
  if (RESERVED_SPACE_SEGMENTS.has(slug.toLowerCase())) return false;
  if (/^\d+$/.test(slug)) return false;
  return true;
}

function collectSlugCandidatesFromText(text: string, out: Set<string>): void {
  if (!text) return;
  const pathRe = /\/s\/([A-Za-z0-9][A-Za-z0-9._-]{0,79})/g;
  let match: RegExpExecArray | null;
  while ((match = pathRe.exec(text)) !== null) {
    const slug = parseMuseSpaceSlug(`/s/${match[1]}`);
    if (slug && looksLikeDiscoverableSlug(slug)) out.add(slug);
  }
  const fieldRe = /"(?:slug|space[_-]?slug|spaceSlug|space[_-]?handle|handle)"\s*:\s*"([^"]{1,80})"/gi;
  while ((match = fieldRe.exec(text)) !== null) {
    const slug = parseMuseSpaceSlug(match[1]);
    if (slug && looksLikeDiscoverableSlug(slug)) out.add(slug);
  }
}

function collectSlugCandidatesFromJson(value: unknown, out: Set<string>, depth = 0): void {
  if (depth > 7 || value == null) return;
  if (typeof value === "string") {
    collectSlugCandidatesFromText(value, out);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectSlugCandidatesFromJson(item, out, depth + 1);
    return;
  }
  if (typeof value === "object") {
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      const lower = key.toLowerCase();
      if (
        typeof val === "string" &&
        ["slug", "spaceslug", "space_slug", "handle", "subdomain"].includes(lower)
      ) {
        const slug = parseMuseSpaceSlug(val);
        if (slug && looksLikeDiscoverableSlug(slug)) out.add(slug);
      }
      collectSlugCandidatesFromJson(val, out, depth + 1);
    }
  }
}

const MUSE_DISCOVERY_URLS = [
  `${MUSE_ORIGIN}/api/spaces`,
  `${MUSE_ORIGIN}/s`,
  `${MUSE_ORIGIN}/`,
  `${MUSE_ORIGIN}/api/me`,
];

/**
 * Ask Muse for the spaces the signed-in account can see (read-only GETs with
 * the user's own session) and collect candidate slugs from JSON / HTML.
 */
async function collectAccessibleMuseSpaceCandidates(): Promise<string[]> {
  const found = new Set<string>();
  for (const url of MUSE_DISCOVERY_URLS) {
    const res = await bridgeOrWebFetch(url, {
      method: "GET",
      headers: { accept: "application/json, text/html;q=0.9, */*;q=0.8" },
      timeoutMs: 12000,
    });
    if (res.status < 200 || res.status >= 300 || !res.body) continue;
    const parsed = parseJsonSafe(res.body);
    if (parsed && typeof parsed === "object") collectSlugCandidatesFromJson(parsed, found);
    else collectSlugCandidatesFromText(res.body, found);
    if (found.size >= 12) break;
  }
  return [...found];
}

/**
 * Auto-detect the logged-in user's accessible space: probe each discovered
 * candidate with a cheap `listCanvases` action until one answers HTTP 2xx
 * JSON. Caps probes at 8 so we never hammer muse.ai.
 */
async function discoverAccessibleMuseSpace(): Promise<{ slug: string; probe: BaseFetchResult } | null> {
  let candidates: string[] = [];
  try {
    candidates = await collectAccessibleMuseSpaceCandidates();
  } catch {
    candidates = [];
  }
  const configured = getMuseSpaceSlug();
  const ordered = candidates.filter((s) => s !== configured).slice(0, 8);
  for (const slug of ordered) {
    const probe = await probeMuseSpace(slug);
    if (isSpaceProbeOk(probe)) return { slug, probe };
    if (probe.status === 401) break;
  }
  return null;
}

type SpaceProbeOutcome = { slug: string; probe: BaseFetchResult; discovered: boolean };

async function probeConfiguredSpaceWithDiscovery(skipDiscovery = false): Promise<SpaceProbeOutcome> {
  const configured = getMuseSpaceSlug();
  const probe = await probeMuseSpace(configured);
  if (isSpaceProbeOk(probe)) return { slug: configured, probe, discovered: false };
  if (!skipDiscovery && (probe.status === 403 || probe.status === 404)) {
    const found = await discoverAccessibleMuseSpace();
    if (found) {
      writeStoredMuseSpaceSlug(found.slug);
      syncMuseSpaceSlugToNative(found.slug);
      notifySpaceSlugChanged();
      return { slug: found.slug, probe: found.probe, discovered: true };
    }
  }
  return { slug: configured, probe, discovered: false };
}

export type MuseSpaceTestTone = "ok" | "warn" | "err";

export type MuseSpaceTestResult = {
  slug: string;
  ok: boolean;
  status: number;
  access: boolean;
  tone: MuseSpaceTestTone;
  message: string;
};

/**
 * 「保存并检测」: normalize + save the given slug (localStorage + native
 * prefs), then probe that exact space once. Auto-discovery is skipped here so
 * the user sees the real result for the address they typed (green 2xx / amber
 * 403 / red 404/error). The cached auth status is refreshed afterwards.
 */
export async function saveAndTestMuseSpaceSlug(input: string): Promise<MuseSpaceTestResult> {
  const raw = (input ?? "").trim();
  const parsed = raw ? parseMuseSpaceSlug(raw) : DEFAULT_MUSE_SPACE_SLUG;
  if (!parsed) {
    return {
      slug: "",
      ok: false,
      status: 0,
      access: false,
      tone: "err",
      message: `无法识别「${raw}」：请填写空间 slug（如 my-canvas）或完整链接 https://muse.ai/s/my-canvas`,
    };
  }
  const slug = setMuseSpaceSlug(parsed);
  const probe = await probeMuseSpace(slug);
  let tone: MuseSpaceTestTone;
  let ok = false;
  let message: string;
  if (isSpaceProbeOk(probe)) {
    ok = true;
    tone = "ok";
    message = `保存成功，已连接 Muse 空间「${slug}」（HTTP ${probe.status}）`;
  } else if (probe.status === 401) {
    tone = "err";
    message = `已保存空间地址「${slug}」，但 Muse.ai 登录已失效（HTTP 401），请先重新登录 Muse.ai 再检测。`;
  } else if (probe.status === 403) {
    tone = "warn";
    message = `已保存空间地址「${slug}」，但当前账号无权访问该空间（HTTP 403）。可确认这是你自己的 Muse 空间链接，或改用有权限的账号登录；直连模式（无需空间）仍可使用。`;
  } else if (probe.status === 404) {
    tone = "err";
    message = `找不到 Muse 空间「${slug}」（HTTP 404）。请检查链接是否填对（例如 https://muse.ai/s/你的空间）。`;
  } else if (probe.status === 0) {
    tone = "err";
    message = `连不上 muse.ai：${probe.error ?? "网络异常"}`;
  } else {
    tone = "err";
    message = `Muse 空间「${slug}」返回 HTTP ${probe.status}，暂时无法检测。`;
  }
  try {
    await refreshMuseAuth({ skipDiscovery: true });
  } catch {
    /* cache refresh is best-effort */
  }
  return { slug, ok, status: probe.status, access: ok, tone, message };
}

let refreshInFlight: Promise<MuseAuthStatus> | null = null;

/**
 * Re-check the Muse.ai login state and save it to the cache.
 * Safe to call on every home mount / after login / after focus.
 * `skipDiscovery` is used right after 「保存并检测」 so the user sees the real
 * result for the slug they typed instead of an automatic switch.
 */
export function refreshMuseAuth(opts?: { skipDiscovery?: boolean }): Promise<MuseAuthStatus> {
  if (refreshInFlight && !opts?.skipDiscovery) return refreshInFlight;
  const skipDiscovery = Boolean(opts?.skipDiscovery);
  let task: Promise<MuseAuthStatus>;
  task = (async () => {
    const prev = getCachedMuseAuth();
    let next: MuseAuthStatus;

    if (isInsideMuseSpace()) {
      next = {
        loggedIn: true,
        spaceAccess: true,
        spaceChecked: true,
        spaceSlug: getMuseSpaceSlug(),
        profile: prev.profile,
        source: "muse-space",
        checkedAt: Date.now(),
        note: "运行在 Muse 空间内，直接使用当前 Muse 登录态",
      };
    } else {
      const bridge = hasNativeMuseBridge();
      if (bridge) {
        const native = await readNativeAuth(bridge);
        adoptNativeSpaceSlug(native);
        // No cookies at all and no verified login → definitely signed out.
        if (!native || (!native.hasSessionCookies && !native.loggedIn)) {
          next = {
            loggedIn: false,
            spaceAccess: false,
            spaceChecked: false,
            spaceSlug: getMuseSpaceSlug(),
            profile: {},
            source: bridge,
            checkedAt: Date.now(),
            note: "还没有登录 Muse.ai",
          };
        } else {
          const outcome = await probeConfiguredSpaceWithDiscovery(skipDiscovery);
          const probe = outcome.probe;
          const slug = outcome.slug;
          // STRICT: spaceAccess requires a real HTTP 2xx JSON answer from the
          // space's own actions endpoint. Anonymous visitors can get 403 (or
          // an HTML/error 200) — that must never be reported as logged in.
          if (isSpaceProbeOk(probe)) {
            next = {
              loggedIn: true,
              spaceAccess: true,
              spaceChecked: true,
              spaceSlug: slug,
              profile: native.profile,
              source: bridge,
              checkedAt: Date.now(),
              note: outcome.discovered
                ? `已自动识别可访问的 Muse 空间「${slug}」，并切换过去`
                : undefined,
            };
          } else if (probe.status === 401) {
            next = {
              loggedIn: false,
              spaceAccess: false,
              spaceChecked: true,
              spaceSlug: slug,
              profile: {},
              source: bridge,
              checkedAt: Date.now(),
              note: "Muse.ai 登录已失效，请重新登录",
            };
          } else if (probe.status === 403 || probe.status === 404) {
            // 403/404 without a verified native login = still not signed in.
            // Only a session that MuseAuthActivity actually verified (saved
            // PREF_MUSE_LOGGED_IN) can be "logged in, no space access".
            const verified = native.loggedIn && native.hasSessionCookies;
            const status = probe.status;
            next = {
              loggedIn: verified,
              spaceAccess: false,
              spaceChecked: true,
              spaceSlug: slug,
              profile: verified ? native.profile : {},
              source: bridge,
              checkedAt: Date.now(),
              note: verified
                ? status === 403
                  ? `已登录 Muse.ai · 当前账号访问不了空间「${slug}」（HTTP 403），已启用直连模式（无需空间）：对话与生成直接走你账号自己的 Muse VM。想用空间功能可在「··· → 后端」填写自己的空间链接。`
                  : `已登录 Muse.ai · 找不到空间「${slug}」（HTTP 404），已启用直连模式（无需空间）：对话与生成直接走你账号自己的 Muse VM。想用空间功能可在「··· → 后端」填写自己的空间链接。`
                : status === 403
                  ? "还没有登录 Muse.ai"
                  : `还没有登录 Muse.ai，且当前空间地址「${slug}」返回 HTTP 404`,
            };
          } else {
            // Network error / unexpected status: only trust a previously
            // verified native login, never cookie heuristics.
            const verified = native.loggedIn && native.hasSessionCookies;
            next = {
              loggedIn: verified,
              spaceAccess: false,
              spaceChecked: probe.status > 0,
              spaceSlug: slug,
              profile: verified ? native.profile : {},
              source: bridge,
              checkedAt: Date.now(),
              note:
                probe.status > 0
                  ? `Muse 空间「${slug}」返回 HTTP ${probe.status}，暂时无法调用 Muse 生成`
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
        const outcome = await probeConfiguredSpaceWithDiscovery(skipDiscovery).catch(
          (): SpaceProbeOutcome => ({
            slug: getMuseSpaceSlug(),
            probe: { ok: false, status: 0, body: "", error: "CORS" },
            discovered: false,
          }),
        );
        const probe = outcome.probe;
        const slug = outcome.slug;
        if (isSpaceProbeOk(probe)) {
          next = {
            loggedIn: true,
            spaceAccess: true,
            spaceChecked: true,
            spaceSlug: slug,
            profile: prev.profile,
            source: "web",
            checkedAt: Date.now(),
            note: outcome.discovered
              ? `已自动识别可访问的 Muse 空间「${slug}」，并切换过去`
              : undefined,
          };
        } else {
          next = {
            loggedIn: false,
            spaceAccess: false,
            spaceChecked: probe.status > 0,
            spaceSlug: slug,
            profile: {},
            source: "web",
            checkedAt: Date.now(),
            note:
              probe.status === 403 || probe.status === 404
                ? `Muse 空间「${slug}」返回 HTTP ${probe.status}，请在「··· → 后端」更换空间地址`
                : probe.status === 401
                  ? "Muse.ai 登录已失效，请重新登录"
                  : "网页版请在 App 内登录 Muse.ai，或在「后端」填写自己的后端地址",
          };
        }
        writeCache(next);
      }
    }

    lastEmittedKey = ""; // always notify listeners after an explicit refresh
    emit(next);
    return next;
  })().finally(() => {
    if (refreshInFlight === task) refreshInFlight = null;
  });
  refreshInFlight = task;
  return refreshInFlight;
}

// ---------- 「粘贴 Cookie / Token 绑定」 ----------

export type MuseCredentialImportResult = {
  ok: boolean;
  kind: string;
  count: number;
  error?: string;
};

export type MuseImportResult = MuseCredentialImportResult & {
  /** Result of the immediate server verification (only present when ok). */
  status?: MuseAuthStatus;
};

function parseImportResult(raw: unknown): MuseCredentialImportResult {
  try {
    const obj =
      typeof raw === "string"
        ? (JSON.parse(raw) as Record<string, unknown>)
        : (raw as Record<string, unknown>);
    if (!obj || typeof obj !== "object") {
      return { ok: false, kind: "invalid", count: 0, error: "原生桥接返回异常" };
    }
    return {
      ok: Boolean(obj.ok),
      kind: typeof obj.kind === "string" ? obj.kind : "unknown",
      count: typeof obj.count === "number" ? obj.count : 0,
      error: typeof obj.error === "string" ? obj.error : undefined,
    };
  } catch {
    return { ok: false, kind: "invalid", count: 0, error: "原生桥接返回异常" };
  }
}

function extractProfileFromBody(raw: string): MuseProfile {
  const out: MuseProfile = {};
  const parsed = parseJsonSafe(raw);
  if (!parsed || typeof parsed !== "object") return out;
  const walk = (obj: unknown, depth: number): void => {
    if (!obj || typeof obj !== "object" || depth > 4) return;
    const o = obj as Record<string, unknown>;
    if (!out.name) {
      for (const k of ["name", "display_name", "displayName", "full_name", "username"]) {
        const v = o[k];
        if (typeof v === "string" && v.trim() && v.length <= 80) {
          out.name = v.trim();
          break;
        }
      }
    }
    if (!out.email) {
      for (const k of ["email", "email_address"]) {
        const v = o[k];
        if (typeof v === "string" && v.includes("@") && v.length < 120) {
          out.email = v.trim();
          break;
        }
      }
    }
    if (!out.avatarUrl) {
      for (const k of ["avatar_url", "avatarUrl", "picture", "profile_picture", "profilePicUrl"]) {
        const v = o[k];
        if (typeof v === "string" && v.startsWith("http")) {
          out.avatarUrl = v;
          break;
        }
      }
    }
    for (const k of ["user", "profile", "data", "account"]) walk(o[k], depth + 1);
  };
  walk(parsed, 0);
  return out;
}

// True only when the JSON body describes a real signed-in Muse user (same
// strict check as Kotlin / Electron): `{user:null}` and errors are false.
export function hasVerifiedMuseUser(raw: string): boolean {
  if (!raw) return false;
  try {
    const root = JSON.parse(raw) as Record<string, unknown> | null;
    if (!root || typeof root !== "object") return false;
    const hasId = (o: Record<string, unknown>): boolean => {
      for (const k of ["id", "user_id", "userId", "uid", "email", "username", "handle"]) {
        const v = o[k];
        if (typeof v === "string" && v.trim() && v.trim() !== "null") return true;
        if (typeof v === "number" && v > 0) return true;
      }
      if (o.authenticated === true || o.loggedIn === true) return true;
      for (const k of ["name", "display_name", "displayName"]) {
        const v = o[k];
        if (typeof v === "string" && v.trim() && v.trim() !== "null") return true;
      }
      return false;
    };
    for (const k of ["user", "profile", "account", "data", "me", "viewer", "currentUser"]) {
      const nested = root[k];
      if (
        nested &&
        typeof nested === "object" &&
        !Array.isArray(nested) &&
        hasId(nested as Record<string, unknown>)
      ) {
        return true;
      }
    }
    for (const k of ["id", "user_id", "userId", "uid", "email", "username", "handle"]) {
      const v = root[k];
      if (typeof v === "string" && v.trim() && v.trim() !== "null") return true;
      if (typeof v === "number" && v > 0) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Strictly verify the current credentials against Muse's own endpoints —
 * POST `/s/.../actions` (listCanvases) first, then GET `/api/me` — and update
 * the cached auth status honestly. Used right after 「粘贴 Cookie / Token 绑定」.
 */
export async function verifyAndRefreshMuseAuth(): Promise<MuseAuthStatus> {
  const prev = getCachedMuseAuth();
  const bridge = hasNativeMuseBridge();
  const source: MuseAuthSource = bridge ?? "web";
  let next: MuseAuthStatus;

  if (isInsideMuseSpace()) {
    next = {
      loggedIn: true,
      spaceAccess: true,
      spaceChecked: true,
      spaceSlug: getMuseSpaceSlug(),
      profile: prev.profile,
      source: "muse-space",
      checkedAt: Date.now(),
      note: "运行在 Muse 空间内，直接使用当前 Muse 登录态",
    };
  } else {
    const native = bridge ? await readNativeAuth(bridge) : null;
    adoptNativeSpaceSlug(native);
    const baseProfile = native?.profile ?? prev.profile;
    const outcome = await probeConfiguredSpaceWithDiscovery(false);
    const probe = outcome.probe;
    const slug = outcome.slug;
    if (isSpaceProbeOk(probe)) {
      let profile = baseProfile;
      if (!profile.name && !profile.email) {
        const me = await bridgeOrWebFetch(`${MUSE_ORIGIN}/api/me`, {
          method: "GET",
          headers: { accept: "application/json" },
          timeoutMs: 15000,
        });
        if (me.status === 200) {
          const p = extractProfileFromBody(me.body);
          if (p.name || p.email || p.avatarUrl) profile = p;
        }
      }
      next = {
        loggedIn: true,
        spaceAccess: true,
        spaceChecked: true,
        spaceSlug: slug,
        profile,
        source,
        checkedAt: Date.now(),
        note: outcome.discovered
          ? `已自动识别可访问的 Muse 空间「${slug}」，并切换过去`
          : undefined,
      };
    } else {
      const me = await bridgeOrWebFetch(`${MUSE_ORIGIN}/api/me`, {
        method: "GET",
        headers: { accept: "application/json" },
        timeoutMs: 15000,
      });
      if (me.status === 200 && hasVerifiedMuseUser(me.body)) {
        const p = extractProfileFromBody(me.body);
        const missingSpace = probe.status === 403 || probe.status === 404;
        next = {
          loggedIn: true,
          spaceAccess: false,
          spaceChecked: true,
          spaceSlug: slug,
          profile: p.name || p.email || p.avatarUrl ? p : baseProfile,
          source,
          checkedAt: Date.now(),
          note: missingSpace
            ? `已登录 Muse.ai · 当前账号${probe.status === 403 ? "访问不了" : "找不到"}空间「${slug}」（HTTP ${probe.status}），已启用直连模式（无需空间）：对话与生成直接走你账号自己的 Muse VM。`
            : `已登录 Muse.ai，已启用直连模式（无需空间）：对话与生成直接走你账号自己的 Muse VM。`,
        };
      } else if (probe.status === 401 || me.status === 401) {
        next = {
          loggedIn: false,
          spaceAccess: false,
          spaceChecked: true,
          spaceSlug: slug,
          profile: {},
          source,
          checkedAt: Date.now(),
          note: "Muse.ai 凭证无效或已过期（HTTP 401）",
        };
      } else if (probe.status > 0 || me.status > 0) {
        const code = probe.status > 0 ? probe.status : me.status;
        next = {
          loggedIn: false,
          spaceAccess: false,
          spaceChecked: true,
          spaceSlug: slug,
          profile: {},
          source,
          checkedAt: Date.now(),
          note: `Muse 服务器未认可当前凭证（HTTP ${code}），请确认粘贴的是 muse.ai 的登录 Cookie / Token`,
        };
      } else {
        next = {
          loggedIn: false,
          spaceAccess: false,
          spaceChecked: false,
          spaceSlug: slug,
          profile: {},
          source,
          checkedAt: Date.now(),
          note: `连不上 muse.ai：${probe.error ?? me.error ?? "网络异常"}`,
        };
      }
    }
  }

  writeCache(next);
  if (bridge) persistNativeAuth(bridge, next);
  lastEmittedKey = "";
  emit(next);
  return next;
}

/**
 * 「粘贴 Cookie / Token 绑定」: sends the pasted raw text to the native
 * bridge (Android / Windows Electron) which auto-detects Cookie-Editor JSON /
 * Cookie header / Bearer token, applies it, then immediately verifies it
 * against Muse's /actions + /api/me endpoints. On the plain web build only a
 * Bearer token can be stored (cookies of another origin are not writable).
 */
export async function importMuseCredentials(raw: string): Promise<MuseImportResult> {
  const text = (raw ?? "").trim();
  if (!text) {
    return { ok: false, kind: "empty", count: 0, error: "请先粘贴 Cookie、Cookie-Editor JSON 或 Bearer Token" };
  }
  const bridge = hasNativeMuseBridge();
  if (bridge) {
    try {
      const fn =
        bridge === "android"
          ? window.MuseAndroid?.importMuseCredentials
          : window.MuseDesktop?.importMuseCredentials;
      if (typeof fn === "function") {
        const rawRes = await fn(text);
        const res = parseImportResult(rawRes);
        if (!res.ok) return res;
        const status = await verifyAndRefreshMuseAuth();
        return { ...res, status };
      }
    } catch (e) {
      return { ok: false, kind: "error", count: 0, error: e instanceof Error ? e.message : String(e) };
    }
  }
  // Plain web build: cookies cannot be written for muse.ai from another
  // origin — only a Bearer token can be stored and tried (CORS permitting).
  let token = "";
  if (/^bearer\s+/i.test(text)) token = text.replace(/^bearer\s+/i, "").trim();
  else if (!/[;=\n]/.test(text) && !text.startsWith("[") && !text.startsWith("{")) token = text.trim();
  if (!token) {
    return {
      ok: false,
      kind: "unsupported",
      count: 0,
      error: "网页版浏览器无法直接写入 muse.ai Cookie，请在安卓 / Windows App 内粘贴，或改用 Bearer Token / 自定义后端地址",
    };
  }
  try {
    const storage = safeStorage();
    if (!storage) return { ok: false, kind: "bearer-token", count: 0, error: "浏览器本地存储不可用，无法保存 Token" };
    storage.setItem(WEB_TOKEN_KEY, token);
  } catch {
    return { ok: false, kind: "bearer-token", count: 0, error: "浏览器本地存储不可用，无法保存 Token" };
  }
  const status = await verifyAndRefreshMuseAuth();
  return { ok: true, kind: "bearer-token", count: 1, status };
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
  try {
    safeStorage()?.removeItem(WEB_TOKEN_KEY);
  } catch {
    /* ignore */
  }
  writeCache({
    loggedIn: false,
    spaceAccess: false,
    spaceChecked: false,
    spaceSlug: getMuseSpaceSlug(),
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
  const slug = getMuseSpaceSlug();
  const res = await bridgeOrWebFetch(getMuseSpaceActionsUrl(slug), {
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
    throw makeMuseError(`当前 Muse.ai 账号无权访问空间「${slug}」`, 403, res.body);
  }
  if (res.status === 404) {
    throw makeMuseError(
      `找不到 Muse 空间「${slug}」（HTTP 404），请在「··· → 后端」或「更换空间地址」检查空间链接`,
      404,
      res.body,
    );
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
