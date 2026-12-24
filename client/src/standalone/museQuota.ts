// v0.13.5 — Muse.ai live quota + account identity reader (on-device only).
// v0.13.5: safe redirect follower (301/302/303/307/308, max 5 hops, relative
// Location + trailing-slash normalization, muse.ai-only host allowlist with
// cookies preserved per hop, self-redirect / A→B→A loop detection reported
// honestly) mirrored in the Android OkHttp loop and Windows bridge; a redirect
// to the exact same normalized URL never spins retries anymore.
// v0.10.0 note:
//
// v0.9.9: Android quota reads go through the NON-BLOCKING
// `fetchWithCookieAsync(reqId, url, optionsJson)` bridge + the
// `window.__museFetchCallback(reqId, resultJson)` callback, wrapped in a
// Promise with a 15s JS-side timeout. No network call ever runs synchronously
// on the JavaBridge thread, so the Home Page / account card can never freeze.
//
// v0.10.0 discovery fix (real-device v0.9.9: 「未找到 Muse 额度接口」 on the
// active account): `fetchSubscriptionAction` lives in a LAZY-LOADED settings
// module chunk that is NOT part of the home page's initial 55 script tags.
// Discovery now follows the two-stage lazy loader the same way the open-source
// CodexBar `museai.js` does: fetch page chunks in small parallel batches →
// find the Turbopack/webpack lazy import `e.A(<module>).then(({…Settings…` →
// locate that module's loader mapping in the chunk map (`,<module>,x=>{x.v(y=>
// Promise.all(["static/immutable/chunks/…"]`) → fetch those settings chunks
// → read the new `fetchSubscriptionAction` action id. Limits: background auto
// discovery up to 48 page chunks / 15s, manual 「刷新额度 / 全部刷新」 up to 96
// page chunks / 35s, settings chunks up to 32, batches of 4 (matches the
// native 4-thread pool).
//
// v0.10.0 diagnostics (real-device v0.9.9: 「Muse 首页返回为空」 on the standby
// account): every failure now reports the actual HTTP status, content-type,
// body size and redirect target (never cookie values), classifies Meta/Muse
// auth redirects (auth.muse.ai / auth.meta.com / login) as an expired session,
// retries a transient/empty home-page response once, and never collapses a
// non-2xx response into a misleading 「返回为空」. On Android, OkHttp's
// automatic gzip decompression is used (callers never send Accept-Encoding and
// the native bridge strips any caller-supplied one).
//
// Muse.ai has no public REST `/api/usage` endpoint. Its settings dialog calls
// the Next.js Server Action `fetchSubscriptionAction` via a POST to
// https://muse.ai/ with `Next-Action: <hex id>`, `Accept: text/x-component`
// and a JSON-ish body `[{"includeAgreement":true}]`. The response is React
// Flight (`text/x-component`) text whose JSON line contains the subscription
// object (`subscriptionType`, `tier.name`, `usage.state`, `usage.percentUsed`,
// `usage.quotaStatus`, `usage.resetsAt`, `usageRowLabel`, `usageRowValueLabel`,
// `topupBalance`, `topupTotal`, …).
//
// Protocol fields and the well-known fallback action id were cross-checked
// against the open-source 「叠号」 project (ldjx7/multi-agent-account-manager,
// Apache-2.0, `src-tauri/src/protocol_muse.rs` + `AccountWebActivity.kt`).
// Adapted logic here: React Flight subscription mapping, action-id discovery
// from `createServerReference("…","…","fetchSubscriptionAction")`, and the
// `[{"includeAgreement":true}]` request body. Re-implemented in TypeScript
// for the on-device Muse无限画布 WebView.
//
// Rules:
//   • Cookies/tokens are NEVER logged. Every request is made on behalf of ONE
//     specific account via the native `fetchWithCookie` bridge (Android
//     OkHttp / Windows Electron) so standby accounts can be read WITHOUT
//     touching the active WebView CookieManager session.
//   • If the read fails or the payload shape changed, we return an honest error
//     and never fabricate a 0% quota.
//   • Discovered action ids are cached in localStorage under
//     `muse-canvas-muse-sub-action-id` ONLY after a successful subscription
//     response.

import {
  NATIVE_ASYNC_BRIDGE_TIMEOUT_MS,
  callNativeAsyncBridge,
} from "./nativeAsync";

export const MUSE_QUOTA_ACTION_ID_CACHE_KEY = "muse-canvas-muse-sub-action-id";
/** v0.14.14: last valid email clue captured by MuseAuthActivity's fetch spy. */
export const MUSE_QUOTA_EMAIL_HINT_KEY = "muse-canvas-muse-email-hint-v1";
export const MUSE_ORIGIN = "https://muse.ai";

/** Max redirect hops followed per Muse HTTP request (JS layer + native bridges). */
export const MUSE_REDIRECT_MAX_HOPS = 5;
const MUSE_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * v0.13.5: redirect host allowlist — only https://muse.ai and *.muse.ai,
 * never Meta/Muse sign-in hosts (those mean the session is logged out) and
 * never any external domain (so cookies are never leaked off-domain).
 */
export function isMuseRedirectHostAllowed(hostname: string): boolean {
  const h = String(hostname ?? "").trim().toLowerCase();
  if (!h) return false;
  if (h === "auth.muse.ai" || h.endsWith(".auth.muse.ai")) return false;
  return h === "muse.ai" || h.endsWith(".muse.ai");
}

/**
 * v0.13.5: canonical Muse URL — requires https, drops the fragment, resolves
 * relative references against the current request URL and turns an empty path
 * into "/" so `https://muse.ai` and `https://muse.ai/` are the same URL
 * (trailing-slash redirects no longer oscillate).
 */
export function normalizeMuseUrl(raw: string, base: string = `${MUSE_ORIGIN}/`): string | null {
  try {
    const u = new URL(String(raw ?? "").trim(), base);
    if (u.protocol !== "https:") return null;
    u.hash = "";
    if (!u.pathname) u.pathname = "/";
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * v0.13.7: merge `Set-Cookie` headers from a response into a Cookie header.
 * This is the missing piece behind Muse's `307 → https://muse.ai/` self-redirect
 * loop: the OIDC edge sets a cookie (e.g. `hatch_gw` / `datr`) on a 307 back
 * to `/` and expects the retry to carry it. Without the merge every retry
 * looks identical, so the loop detector stops with 「检测到循环跳转」.
 *
 * Handles `Max-Age<=0` / past `Expires` deletion, ignores cookies scoped to
 * other domains (never accepts a foreign cookie), and reports `changed`.
 */
export function mergeMuseSetCookies(
  cookieHeader: string,
  setCookies?: string[] | string | null,
): { header: string; changed: boolean } {
  const list = Array.isArray(setCookies)
    ? setCookies
    : typeof setCookies === "string"
      ? [setCookies]
      : [];
  const jar = new Map<string, string>();
  for (const piece of String(cookieHeader ?? "").split(";")) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    if (name) jar.set(name, trimmed.slice(eq + 1).trim());
  }
  let changed = false;
  const now = Date.now();
  for (const raw of list) {
    const line = String(raw ?? "").trim();
    if (!line) continue;
    const parts = line.split(";");
    const nv = parts[0] ?? "";
    const eq = nv.indexOf("=");
    if (eq <= 0) continue;
    const name = nv.slice(0, eq).trim();
    const value = nv.slice(eq + 1).trim();
    if (!name) continue;
    let expired = value === "";
    let domainOk = true;
    for (let i = 1; i < parts.length; i += 1) {
      const attr = parts[i]!.trim();
      const low = attr.toLowerCase();
      if (low.startsWith("max-age=")) {
        const secs = Number(attr.slice(8).trim());
        if (Number.isFinite(secs) && secs <= 0) expired = true;
      } else if (low.startsWith("domain=")) {
        const d = attr
          .slice(7)
          .trim()
          .toLowerCase()
          .replace(/^\./, "");
        if (d && d !== "muse.ai" && !d.endsWith(".muse.ai")) domainOk = false;
      } else if (low.startsWith("expires=")) {
        const t = Date.parse(attr.slice(8).trim());
        if (Number.isFinite(t) && t <= now) expired = true;
      }
    }
    if (!domainOk) continue;
    if (expired) {
      if (jar.delete(name)) changed = true;
    } else if (jar.get(name) !== value) {
      jar.set(name, value);
      changed = true;
    }
  }
  const header = Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
  if (header !== String(cookieHeader ?? "")) changed = true;
  return { header, changed };
}

/** Background (automatic) discovery limits — non-blocking, batched, bounded. */
export const MUSE_AUTO_DISCOVERY_MAX_CHUNKS = 64;
export const MUSE_AUTO_DISCOVERY_BUDGET_MS = 18000;
/** Manual 「刷新额度 / 全部刷新」 discovery limits (still bounded, with progress UI). */
export const MUSE_MANUAL_DISCOVERY_MAX_CHUNKS = 180;
export const MUSE_MANUAL_DISCOVERY_BUDGET_MS = 45000;
/** v0.14.7: chunk-name hints scanned FIRST (settings / billing / usage / quota …). */
export const MUSE_CHUNK_PRIORITY_RE =
  /(^|[-_.])(settings|billing|usage|quota|sub|subscription|plan|account|profile|me|auth|layout|app|main)([-_.]|$)/i;

/** Order chunk paths so settings / billing / usage / quota / account chunks come first. */
export function prioritizeMuseChunkPaths(paths: string[]): string[] {
  const hot: string[] = [];
  const rest: string[] = [];
  for (const p of paths) {
    const file = String(p).split("/").pop() ?? String(p);
    if (MUSE_CHUNK_PRIORITY_RE.test(file) || MUSE_CHUNK_PRIORITY_RE.test(String(p))) hot.push(p);
    else rest.push(p);
  }
  return [...hot, ...rest];
}

/** Identity/profile REST endpoints probed after (and even when) quota fails. */
export const MUSE_IDENTITY_PATHS = [
  "/api/auth/session",
  "/api/me",
  "/api/profile",
  "/api/user",
  "/api/account",
  "/api/subscription",
  "/api/billing",
  "/api/quota",
  "/api/usage",
] as const;
export type MuseIdentityPath = (typeof MUSE_IDENTITY_PATHS)[number];
/** Parallel requests per batch (matches the Android 4-thread native pool). */
export const MUSE_DISCOVERY_BATCH_SIZE = 4;
/** Max lazy-loaded settings chunks fetched for one candidate settings module. */
export const MUSE_SETTINGS_CHUNK_MAX = 32;

/** Well-known `fetchSubscriptionAction` id (fallback before live discovery). */
export const DEFAULT_MUSE_SUB_ACTION_ID = "40e0249eeae158685b6a8d0c3b203f53dd4f2c7d63";

export type MuseQuotaSnapshot = {
  /** Display plan label, e.g. "Free" / "Power" / "Maximum" / usageRowLabel. */
  tier?: string | null;
  /** Raw tier code/name from Muse (e.g. "PRODUCT_TIER_2", "Plus"). */
  tierCode?: string | null;
  /** 0..100 used percentage (null when unlimited or unknown). */
  percentUsed?: number | null;
  /** Remaining percentage (100 - percentUsed). */
  remainingPercent?: number | null;
  /** ISO date string of the next reset when Muse reports it. */
  resetsAt?: string | null;
  /** e.g. "NORMAL" / "LOW" / "DEPLETED" / "SUFFICIENT". */
  quotaStatus?: string | null;
  /** Raw usage.state, e.g. "ACTIVE" / "UNLIMITED". */
  state?: string | null;
  unlimited?: boolean;
  /** Muse's own value label (e.g. "已使用 12%"). */
  planValue?: string | null;
  /** e.g. "0% used (1B tokens left)" — from statusSubtitle / usageRowFooter. */
  tokensLeftLabel?: string | null;
  /** Top-up pack label, e.g. "已使用 70%" or topupRowValueLabel. */
  topupLabel?: string | null;
  topupTitle?: string | null;
  topupRemaining?: number | null;
  topupTotal?: number | null;
  topupPercentUsed?: number | null;
  /** Last successful read time (ms epoch). 0 when never succeeded. */
  readAt: number;
  /** v0.13.7: short human-readable failure line for the card (no HTTP walls). */
  error?: string | null;
  /** v0.13.7: raw technical diagnostic kept for the expandable 「详情」 toggle. */
  errorDetail?: string | null;
  /** True when Muse explicitly told us the session is no longer signed in. */
  sessionExpired?: boolean;
};

/** v0.13.7: concise, human-friendly quota failure lines (UI default text). */
export const MUSE_QUOTA_ERR_COPY = {
  authExpired: "登录已失效，点「重新登录」",
  generic: "暂未读取到额度，点「刷新额度」重试",
  transient: "Muse 服务暂时不可用，请稍后再试",
  forbidden: "Muse 暂时拒绝访问（403），请稍后再试",
  network: "连不上 muse.ai，请检查网络后重试",
  unsupported: "当前环境不支持读取额度（请在 App 内使用）",
} as const;

/** v0.14.14: drop duplicated prefixes like 「A：A」 / 「A，A」. */
function stripTautology(text: string): string {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const parts = s.split(/[：:]\s*/).filter(Boolean);
  if (parts.length === 2 && parts[0] === parts[1]) return parts[0]!;
  return s;
}

function isGenericQuotaErrorText(text: string): boolean {
  const s = String(text ?? "").trim();
  if (!s) return true;
  if (s === MUSE_QUOTA_ERR_COPY.generic) return true;
  if (/^暂未(?:读取|读到)到?额度/.test(s)) return true;
  if (/^未返回邮箱\/额度字段/.test(s)) return true;
  return false;
}

/** v0.14.14: always a concrete diagnostic for the 「详情 ▾」 toggle. */
export function buildQuotaFailureDetail(params: {
  status?: number;
  bodySnippet?: string;
  note?: string;
}): string {
  const parts: string[] = [];
  const status = typeof params.status === "number" && Number.isFinite(params.status) ? params.status : 0;
  if (status > 0) parts.push(`HTTP ${status}`);
  else parts.push("未拿到 HTTP 响应（网络失败或超时）");
  const snippet = String(params.bodySnippet ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (snippet) parts.push(`返回片段：${snippet}`);
  const note = String(params.note ?? "").trim();
  if (note && !isGenericQuotaErrorText(note)) parts.push(note);
  if (parts.length === 1 && status > 0) parts.push("未返回邮箱/额度字段（Muse 可能已更新接口）");
  return parts.join("；");
}

/** v0.14.7/14: one concise honest reason — never the tautological fallback twice. */
export function conciseMuseQuotaError(error?: string | null, errorDetail?: string | null): string {
  const err = stripTautology(String(error ?? ""));
  const detail = String(errorDetail ?? "").trim();
  const combined = `${err} ${detail}`;
  if (/409|Server Action unavailable/i.test(combined)) {
    return "Muse 更新了额度接口（409 Server Action unavailable），点「刷新额度」自动重新发现";
  }
  if (
    /登录已失效|重新登录|logged\s*out|unauthori[sz]ed|session\s*expired|(?:^|[^0-9])401(?:[^0-9]|$)/i.test(
      combined,
    )
  ) {
    return MUSE_QUOTA_ERR_COPY.authExpired;
  }
  if (/HTTP\s*404/i.test(combined) || (/\b404\b/.test(detail) && !err)) {
    return "HTTP 404（接口未找到），未返回邮箱/额度字段，点「刷新额度」重试";
  }
  if (err && !isGenericQuotaErrorText(err)) {
    // Never let a detail repeat the error line (A：A).
    const detailTail = detail && detail !== err && !detail.startsWith(err) ? `（${detail.slice(0, 80)}）` : "";
    return `${err}${detailTail}`.slice(0, 200);
  }
  const http = detail.match(/HTTP\s*\d{3}/i)?.[0];
  if (http) {
    const why = /Server Action unavailable/i.test(detail)
      ? "（Server Action 不可用）"
      : /未返回邮箱\/额度字段/.test(detail)
        ? "（未返回邮箱/额度字段）"
        : "（未读取到额度数据）";
    return `${http}${why}，点「刷新额度」重试`;
  }
  if (detail) {
    const first = detail
      .replace(/^[：:，,\s]+/, "")
      .split(/[（(]/)[0]
      ?.trim()
      .slice(0, 72);
    if (first && !isGenericQuotaErrorText(first)) return `${first}，点「刷新额度」重试`;
  }
  return "Muse 未返回额度数据（接口可能已变更或登录态过期），点「刷新额度」重试";
}

/** Card/notice line: 「xxx」额度读取失败：<real concise reason>. */
export function museQuotaFailureNotice(
  label?: string | null,
  error?: string | null,
  errorDetail?: string | null,
): string {
  const clean = String(label ?? "").trim();
  const who = clean && clean !== "待读取邮箱" ? `「${clean}」` : "当前账号";
  const reason = stripTautology(conciseMuseQuotaError(error, errorDetail));
  const line = `${who}额度读取失败：${reason}`;
  return stripTautology(line);
}

/** v0.14.7: receive live Next-Action ids captured by MuseAuthActivity's fetch spy. */
export type MuseQuotaNetCapturePayload = {
  actionIds?: string[];
  email?: string;
};

const SYSTEM_EMAIL_RE = /^(?:no-?reply|noreply|notifications?|mailer-daemon|postmaster|support|alerts?|system)@/i;

/** v0.14.14: strict email validation for spy-captured clues (never OTPs). */
export function normalizeMuseEmailHint(raw: unknown): string | null {
  const s = String(raw ?? "").trim().toLowerCase();
  if (!s || s.length < 5 || s.length > 120) return null;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(s)) return null;
  if (SYSTEM_EMAIL_RE.test(s)) return null;
  const local = s.split("@", 1)[0] ?? "";
  if (/^\d{4,8}$/.test(local)) return null; // OTP-like, never a real user email
  return s;
}

export function readCachedMuseEmailHint(): string | null {
  try {
    return normalizeMuseEmailHint(storage()?.getItem(MUSE_QUOTA_EMAIL_HINT_KEY));
  } catch {
    return null;
  }
}

export function writeCachedMuseEmailHint(email: unknown): boolean {
  const clean = normalizeMuseEmailHint(email);
  if (!clean) return false;
  try {
    storage()?.setItem(MUSE_QUOTA_EMAIL_HINT_KEY, clean);
    return true;
  } catch {
    return false;
  }
}

export function clearCachedMuseEmailHint(): void {
  try {
    storage()?.removeItem(MUSE_QUOTA_EMAIL_HINT_KEY);
  } catch {
    /* storage unavailable */
  }
}

/**
 * v0.14.14: evict the cached Next-Action id when Muse answers 409 / Server
 * Action unavailable for the id we actually used. Leaves a newer cached id
 * untouched (concurrent rotation race).
 */
export function evictStaleMuseActionId(res: MuseHttpResponse, usedId?: string | null): boolean {
  if (!isMuseServerActionUnavailable(res)) return false;
  const cached = readCachedMuseActionId();
  if (!cached) return false;
  const used = String(usedId ?? "").trim().toLowerCase();
  if (!used || cached.toLowerCase() === used) {
    clearCachedMuseActionId();
    return true;
  }
  return false;
}

export function installMuseQuotaNetCapture(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as { __museQuotaNetCapture?: (payload: unknown) => void };
  w.__museQuotaNetCapture = (payload: unknown) => {
    try {
      const p = (payload && typeof payload === "object" ? payload : {}) as MuseQuotaNetCapturePayload;
      const ids = Array.isArray(p.actionIds) ? p.actionIds : [];
      for (const raw of ids) {
        const id = String(raw ?? "").trim().toLowerCase();
        if (/^[0-9a-f]{32,64}$/.test(id)) {
          writeCachedMuseActionId(id);
          break;
        }
      }
      // v0.14.14: also keep the spy-captured real email (strictly validated,
      // never passwords / OTP codes) as an identity hint for the next read.
      if (p.email !== undefined) writeCachedMuseEmailHint(p.email);
    } catch {
      /* ignore */
    }
  };
}
installMuseQuotaNetCapture();

export type MuseIdentity = {
  name?: string;
  email?: string;
  username?: string;
  id?: string;
  avatarUrl?: string;
};

export type MuseHttpRequest = {
  method: string;
  headers?: Record<string, string>;
  body?: string | null;
  timeoutMs?: number;
};

export type MuseHttpResponse = {
  ok: boolean;
  status: number;
  body: string;
  finalUrl?: string;
  location?: string;
  /** Response Content-Type header (diagnostics only). */
  contentType?: string;
  /** Response Content-Encoding header (diagnostics only). */
  contentEncoding?: string;
  error?: string;
  /** v0.13.5: a redirect pointed back to an already-requested URL (loop). */
  redirectLoop?: boolean;
  /** v0.13.5: redirect hops already followed by the transport. */
  redirects?: number;
  /** v0.13.5: redirect hop limit reached before a final response. */
  redirectLimitReached?: boolean;
  /** v0.13.7: raw Set-Cookie headers observed (merged into the next hop's Cookie). */
  setCookies?: string[];
};

export type MuseHttpAuth = {
  cookieHeader?: string;
  token?: string;
};

export type MuseHttpTransport = (
  url: string,
  req: MuseHttpRequest,
  auth?: MuseHttpAuth,
) => Promise<MuseHttpResponse>;

export type MuseQuotaReadResult = {
  ok: boolean;
  quota: MuseQuotaSnapshot;
  identity?: MuseIdentity;
  sessionExpired?: boolean;
};

export type MuseQuotaReadOptions = {
  transport?: MuseHttpTransport;
  /** Allow plain browser `fetch` (active session only, CORS may block). */
  allowBrowserFetch?: boolean;
  /** Override the first action id to try (tests). */
  explicitActionId?: string | null;
  /** Missing identity to look up via /api/me (default true). */
  fetchIdentity?: boolean;
  /** Max JS chunks to scan during action-id discovery (default 8, capped). */
  maxDiscoveryChunks?: number;
  /** Overall time budget for the discovery phase in ms (default 12000). */
  discoveryBudgetMs?: number;
};

type CookieFetchBridge = {
  /** v0.9.9 Android: fire-and-forget, replies via window.__museFetchCallback. */
  fetchWithCookieAsync?: (reqId: string, url: string, optionsJson: string) => void;
  /** Electron (Promise) / legacy Android (sync — no longer called by the client). */
  fetchWithCookie?: (url: string, optionsJson: string) => string | Promise<string> | Record<string, unknown>;
};

// ------------------------------------------------------------------ helpers

function storage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function readCachedMuseActionId(): string | null {
  try {
    const v = storage()?.getItem(MUSE_QUOTA_ACTION_ID_CACHE_KEY)?.trim() ?? "";
    return /^[0-9a-f]{32,64}$/i.test(v) ? v : null;
  } catch {
    return null;
  }
}

export function writeCachedMuseActionId(id: string): void {
  const clean = String(id ?? "").trim();
  if (!/^[0-9a-f]{32,64}$/i.test(clean)) return;
  try {
    storage()?.setItem(MUSE_QUOTA_ACTION_ID_CACHE_KEY, clean);
  } catch {
    /* storage unavailable */
  }
}

/** v0.14.7: drop a dead cached Next-Action id (e.g. 409 Server Action unavailable). */
export function clearCachedMuseActionId(): void {
  try {
    storage()?.removeItem(MUSE_QUOTA_ACTION_ID_CACHE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** v0.14.7: true when Muse rotated its Server Action hash (HTTP 409). */
export function isMuseServerActionUnavailable(res: MuseHttpResponse): boolean {
  if (res.status === 409) return true;
  return /Server Action unavailable/i.test(String(res.body ?? ""));
}

function str(v: unknown): string | undefined {
  if (typeof v === "string") {
    const t = v.trim();
    return t ? t : undefined;
  }
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  return undefined;
}

function num(v: unknown): number | undefined {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

function clampPct(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

// ------------------------------------------------------- subscription mapping

const TIER_CODE_LABELS: Array<[RegExp, string]> = [
  [/HATCH_FREE|^FREE$/i, "Free"],
  [/PRODUCT_TIER_1|TIER_1|POWER|^PRO$/i, "Power"],
  [/PRODUCT_TIER_2|TIER_2|MAXIMUM|^MAX$/i, "Maximum"],
  [/PRODUCT_TIER_3|TIER_3|ULTRA/i, "Ultra"],
  [/PRODUCT_TIER_4|TIER_4|ENTERPRISE/i, "Enterprise"],
];

export function formatMuseTierLabel(raw: string | null | undefined, subType?: string | null): string {
  const t = String(raw ?? "").trim();
  if (t) {
    for (const [re, label] of TIER_CODE_LABELS) {
      if (re.test(t)) return label;
    }
    return t;
  }
  const st = String(subType ?? "").trim().toUpperCase();
  if (st === "FREE") return "Free";
  if (st === "PAID") return "订阅版";
  if (st === "COMPLIMENTARY") return "赠送版";
  return "Muse";
}

/** Convert Muse resetsAt (epoch seconds/ms or ISO string) to an ISO string. */
export function normalizeMuseResetIso(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (raw <= 1_000_000_000) return null;
    const ms = raw > 100_000_000_000 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw === "string" && raw.trim()) {
    const t = raw.trim();
    if (/^\d{9,14}$/.test(t)) return normalizeMuseResetIso(Number(t));
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

/** "12月29日 15:59" / "即将重置" in local time. */
export function formatMuseResetLabel(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diff = d.getTime() - nowMs;
  if (diff <= 0) return "即将重置";
  const pad = (n: number) => String(n).padStart(2, "0");
  const hhmm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const now = new Date(nowMs);
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`;
  }
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${hhmm}`;
}

/**
 * Map one Muse subscription object (or `{subscription:{...}}` wrapper) into a
 * normalized quota snapshot. Returns null when the node doesn't look like a
 * subscription usage payload (changed shape / unrelated JSON).
 */
export function mapMuseSubscriptionNode(node: unknown): MuseQuotaSnapshot | null {
  if (!node || typeof node !== "object" || Array.isArray(node)) return null;
  const root = node as Record<string, unknown>;
  let s = root;
  const subWrap = root.subscription;
  if (subWrap && typeof subWrap === "object" && !Array.isArray(subWrap)) {
    const sw = subWrap as Record<string, unknown>;
    const usageW = sw.usage;
    if (usageW && typeof usageW === "object" && !Array.isArray(usageW)) s = sw;
  }
  const usageRaw = s.usage;
  if (!usageRaw || typeof usageRaw !== "object" || Array.isArray(usageRaw)) return null;
  const u = usageRaw as Record<string, unknown>;
  const hasUsageKeys = ["state", "percentUsed", "percent_used", "quotaStatus", "quota_status"].some(
    (k) => k in u,
  );
  if (!hasUsageKeys) return null;

  const subType = str(s.subscriptionType) ?? str(s.subscription_type) ?? null;
  const tierRaw = s.tier;
  let tierCode: string | null = null;
  let tierName: string | null = null;
  if (typeof tierRaw === "string") {
    tierCode = tierRaw;
    tierName = tierRaw;
  } else if (tierRaw && typeof tierRaw === "object" && !Array.isArray(tierRaw)) {
    const t = tierRaw as Record<string, unknown>;
    tierCode = str(t.code) ?? str(t.id) ?? str(t.name) ?? null;
    tierName = str(t.name) ?? str(t.label) ?? null;
  }
  const usageRowLabel = str(s.usageRowLabel) ?? str(s.usage_row_label) ?? null;
  const tierSource = usageRowLabel ?? tierName ?? tierCode ?? subType;
  const tier = formatMuseTierLabel(tierSource, subType);

  const state = str(u.state) ?? null;
  const quotaStatus = str(u.quotaStatus) ?? str(u.quota_status) ?? null;
  const rawPct = num(u.percentUsed) ?? num(u.percent_used);
  const unlimited = String(state ?? "").toUpperCase() === "UNLIMITED";
  let percentUsed: number | null = null;
  if (!unlimited) {
    if (typeof rawPct === "number") {
      percentUsed = clampPct(rawPct);
    } else {
      const st = String(quotaStatus ?? "").toUpperCase();
      if (st === "DEPLETED" || st === "EXHAUSTED") percentUsed = 100;
    }
  }
  const remainingPercent = percentUsed == null ? null : Math.max(0, 100 - percentUsed);

  const rawValue = str(s.usageRowValueLabel) ?? str(s.usage_row_value_label) ?? null;
  const statusUpper = String(quotaStatus ?? "").toUpperCase();
  const planValue =
    rawValue ??
    (unlimited
      ? "无限额度"
      : percentUsed != null
        ? `已使用 ${percentUsed}%`
        : statusUpper === "DEPLETED" || statusUpper === "EXHAUSTED"
          ? "已用尽"
          : statusUpper === "LOW"
            ? "额度偏低"
            : statusUpper === "SUFFICIENT" || statusUpper === "NORMAL"
              ? "额度充足"
              : null);

  const resetsRaw =
    (u as Record<string, unknown>).resetsAt ??
    (u as Record<string, unknown>).resets_at ??
    (s as Record<string, unknown>).resetsAt ??
    (s as Record<string, unknown>).resets_at;
  const resetsAt = normalizeMuseResetIso(resetsRaw);
  const tokensLeftLabel =
    str(s.statusSubtitle) ??
    str(s.status_subtitle) ??
    str(s.usageRowFooter) ??
    str(s.usage_row_footer) ??
    null;

  const topupVal = str(s.topupRowValueLabel) ?? str(s.topup_row_value_label) ?? null;
  const topupBal = num(s.topupBalance) ?? num(s.topup_balance);
  const topupTot = num(s.topupTotal) ?? num(s.topup_total);
  let topupTitle: string | null = null;
  let topupLabel: string | null = null;
  let topupRemaining: number | null = null;
  let topupTotal: number | null = null;
  let topupPercentUsed: number | null = null;
  if (topupVal || (typeof topupTot === "number" && topupTot > 0)) {
    topupTitle = str(s.topupRowLabel) ?? str(s.topup_row_label) ?? "额外的使用额度";
    if (typeof topupBal === "number") topupRemaining = topupBal;
    if (typeof topupTot === "number") topupTotal = topupTot;
    if (typeof topupTot === "number" && topupTot > 0 && typeof topupBal === "number") {
      topupPercentUsed = clampPct(((topupTot - topupBal) / topupTot) * 100);
    }
    topupLabel = topupVal ?? (topupPercentUsed != null ? `已使用 ${topupPercentUsed}%` : null);
  }

  return {
    tier,
    tierCode,
    percentUsed,
    remainingPercent,
    resetsAt,
    quotaStatus,
    state,
    unlimited,
    planValue,
    tokensLeftLabel,
    topupLabel,
    topupTitle,
    topupRemaining,
    topupTotal,
    topupPercentUsed,
    readAt: 0,
  };
}

const USAGE_HINT_RE = /"(?:percentUsed|percent_used|quotaStatus|quota_status|subscriptionType|usageRowValueLabel|usage_row_value_label|topupBalance|topup_balance)"/;

function findMuseSubscriptionInValue(val: unknown, depth = 0): MuseQuotaSnapshot | null {
  if (depth > 5) return null;
  const direct = mapMuseSubscriptionNode(val);
  if (direct) return direct;
  if (!val || typeof val !== "object") return null;
  if (Array.isArray(val)) {
    for (const child of val) {
      const found = findMuseSubscriptionInValue(child, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const child of Object.values(val as Record<string, unknown>)) {
    const found = findMuseSubscriptionInValue(child, depth + 1);
    if (found) return found;
  }
  return null;
}

/**
 * Parse a React Flight (`text/x-component`) subscription response body.
 * Each line looks like `1:{"subscription":{...}}` or `0:["$",...]`.
 */
export function parseMuseSubscriptionResponse(body: string): MuseQuotaSnapshot | null {
  const text = String(body ?? "");
  if (!text.trim()) return null;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const start = trimmed.search(/[{[]/);
    if (start < 0) continue;
    const jsonPart = trimmed.slice(start);
    if (!USAGE_HINT_RE.test(jsonPart)) continue;
    try {
      const val = JSON.parse(jsonPart) as unknown;
      const found = findMuseSubscriptionInValue(val, 0);
      if (found) return found;
    } catch {
      /* not a complete JSON line — keep scanning */
    }
  }
  return null;
}

// --------------------------------------------------------- action-id discovery

/**
 * v0.14.7: read a Next.js server action id paired with ANY subscription/quota/
 * usage/billing/plan/account/credits/tokens action name (Muse renames actions
 * and rotates hashes on each deploy — never rely on one literal name).
 */
const MUSE_ACTION_NAME_RE =
  /(?:fetch|get|load|read)(?:Subscription|Quota|Usage|Billing|Plan|Account|Credits|Tokens)(?:Action)?/gi;

export type MuseActionCandidate = { id: string; name: string };

export function extractMuseActionCandidatesFromScript(js: string): MuseActionCandidate[] {
  const text = String(js ?? "");
  if (!text) return [];
  const out: MuseActionCandidate[] = [];
  const seen = new Set<string>();
  const push = (rawId: string, name: string) => {
    const clean = String(rawId ?? "").toLowerCase();
    if (!/^[0-9a-f]{32,64}$/.test(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push({ id: clean, name });
  };
  // Exact fetchSubscriptionAction hits first (highest confidence).
  let from = 0;
  while (from < text.length) {
    const pos = text.indexOf("fetchSubscriptionAction", from);
    if (pos < 0) break;
    const slice = text.slice(Math.max(0, pos - 300), pos);
    const refIdx = slice.lastIndexOf("createServerReference");
    const part = refIdx >= 0 ? slice.slice(refIdx) : slice;
    const hexes = part.match(/["']([0-9a-f]{32,64})["']/gi) ?? [];
    for (let i = hexes.length - 1; i >= 0; i -= 1) {
      const id = hexes[i]!.replace(/^["']|["']$/g, "");
      push(id, "fetchSubscriptionAction");
      break;
    }
    from = pos + 1;
  }
  // Broadened: renamed subscription/quota/usage/billing/plan/account/credits/tokens actions.
  MUSE_ACTION_NAME_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MUSE_ACTION_NAME_RE.exec(text)) !== null) {
    const name = m[0];
    const pos = m.index;
    const before = text.slice(Math.max(0, pos - 300), pos);
    const refIdx = before.lastIndexOf("createServerReference");
    const part = refIdx >= 0 ? before.slice(refIdx) : before;
    const hexes = part.match(/["']([0-9a-f]{32,64})["']/gi) ?? [];
    let found = false;
    for (let i = hexes.length - 1; i >= 0; i -= 1) {
      const id = hexes[i]!.replace(/^["']|["']$/g, "");
      if (/^[0-9a-f]{32,64}$/i.test(id)) {
        push(id, name);
        found = true;
        break;
      }
    }
    if (!found) {
      const after = text.slice(pos + name.length, pos + name.length + 140);
      const hexesA = after.match(/["']([0-9a-f]{32,64})["']/gi) ?? [];
      if (hexesA[0]) push(hexesA[0].replace(/^["']|["']$/g, ""), name);
    }
  }
  return out;
}

/**
 * Extract the Next.js server action id paired with `fetchSubscriptionAction`
 * from a JS chunk, e.g.
 *   createServerReference)("40e0249e…","x","fetchSubscriptionAction")
 *   (0,d.createServerReference)("40447f…",d.callServer,void 0,d.findSourceMapURL,"fetchSubscriptionAction")
 *   "40447f…",x.callServer,"fetchSubscriptionAction"
 */
export function extractMuseSubActionIdFromScript(js: string): string | null {
  const list = extractMuseActionCandidatesFromScript(js);
  return list.length ? list[0]!.id : null;
}

/**
 * Extract Next.js chunk paths from HTML / a loader expression. Handles both
 * `/_next/static/...` and relative `static/(immutable/)?chunks/...js` paths
 * (Turbopack + webpack, CodexBar museai.js `chunkPaths`).
 */
export function extractNextScriptPaths(html: string, limit = 180): string[] {
  const text = String(html ?? "");
  const out: string[] = [];
  const seen = new Set<string>();
  const cap = Math.max(1, Math.min(limit, 256));
  const re = /(?:\/_next\/)?static\/(?:immutable\/)?chunks\/[A-Za-z0-9_~.-]+\.js/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0]!;
    const p = raw.startsWith("/_next/") ? raw : `/_next/${raw.replace(/^\//, "")}`;
    if (!seen.has(p)) {
      seen.add(p);
      out.push(p);
      if (out.length >= cap) break;
    }
  }
  return out;
}

/**
 * Find candidate Turbopack/webpack lazy settings module ids from chunk text:
 *   e.A(434304).then(({preloadHatchSettingsData:e})=>e({}))
 * Returns numeric module ids whose lazy import snippet mentions `Settings`.
 */
export function findMuseSettingsModuleIds(text: string): string[] {
  const src = String(text ?? "");
  const out: string[] = [];
  const re = /\.A\((\d{1,10})\)\.then\(\s*\(?[^\n;]{0,160}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const id = m[1]!;
    if (/Settings/.test(m[0]!) && !out.includes(id)) {
      out.push(id);
      if (out.length >= 6) break;
    }
  }
  return out;
}

/**
 * Resolve a lazy module id to its chunk list using the Turbopack module map,
 * e.g. `,434304,s=>{s.v(t=>Promise.all(["static/chunks/settings.js"].map(t=>s.l(t))))}`.
 */
export function extractMuseSettingsLoaderPaths(text: string, moduleId: string): string[] {
  const src = String(text ?? "");
  const id = String(moduleId ?? "").replace(/[^0-9]/g, "");
  if (!id) return [];
  const re = new RegExp(
    `[,{\\[]${id},[A-Za-z0-9_$]+=>\\{[A-Za-z0-9_$]+\\.v\\([A-Za-z0-9_$]+=>Promise\\.all\\(\\[([^\\]]*)\\]`,
    "g",
  );
  const out: string[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    for (const p of extractNextScriptPaths(m[1] ?? "", MUSE_SETTINGS_CHUNK_MAX)) {
      if (!seen.has(p)) {
        seen.add(p);
        out.push(p);
      }
    }
    if (out.length >= MUSE_SETTINGS_CHUNK_MAX) break;
  }
  return out.slice(0, MUSE_SETTINGS_CHUNK_MAX);
}

// ------------------------------------------------------------ identity parsing

const BAD_NAME_RE = /^(?:Meta|Muse|Hark|User|Account|Profile|Settings|Hatch|Home|Chat|Loading|Unknown|Guest|Anonymous|Log in|Sign up)$/i;
const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function pickString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  const lowerKeys = keys.map((k) => k.toLowerCase());
  const entries = Object.entries(obj);
  for (const key of keys) {
    const direct = obj[key];
    const v = str(direct);
    if (v) return v;
  }
  for (const lower of lowerKeys) {
    for (const [k, raw] of entries) {
      if (k.toLowerCase() === lower) {
        const v = raw && typeof raw === "object" ? str((raw as Record<string, unknown>).display_name) ?? str((raw as Record<string, unknown>).username) ?? str((raw as Record<string, unknown>).name) : str(raw);
        if (v) return v;
      }
    }
  }
  return undefined;
}

function cleanName(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const s = v.replace(/\s+/g, " ").trim();
  if (s.length < 1 || s.length > 80) return undefined;
  if (BAD_NAME_RE.test(s)) return undefined;
  if (s.includes("@")) return undefined;
  if (/^https?:\/\//i.test(s)) return undefined;
  if (/^\d+$/.test(s)) return undefined;
  return s;
}

function identityFromObject(raw: Record<string, unknown>): MuseIdentity {
  const out: MuseIdentity = {};
  const name =
    cleanName(pickString(raw, ["display_name", "displayName", "full_name", "fullName", "name"])) ??
    cleanName(pickString(raw, ["preferred_username", "username", "handle"])) ??
    cleanName(pickString(raw, ["display"]));
  if (name) out.name = name;
  const username = str(pickString(raw, ["username", "handle", "preferred_username"]));
  if (username && username.length <= 80) out.username = username;
  const emailRaw = pickString(raw, ["email", "email_address", "emailAddress", "user_email", "userEmail", "contact_email", "login_email", "mail"]);
  if (emailRaw && EMAIL_RE.test(emailRaw)) out.email = emailRaw.toLowerCase();
  const id = str(pickString(raw, ["id", "user_id", "userId", "uid"]));
  if (id && id !== "0" && id !== "null" && id.length <= 80) out.id = id;
  const avatar = pickString(raw, ["avatar_url", "avatarUrl", "picture", "profile_picture", "profilePicUrl"]);
  if (avatar && /^https?:\/\//i.test(avatar)) out.avatarUrl = avatar;
  return out;
}

/** v0.14.3: read the email claim out of a JWT Bearer token (best effort). */
export function emailFromJwtToken(token?: string): string | undefined {
  const raw = String(token ?? "").replace(/^Bearer\s+/i, "").trim();
  const parts = raw.split(".");
  if (parts.length < 2) return undefined;
  try {
    const payload = parts[1] ?? "";
    const b64 = payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "=");
    const json = typeof atob === "function" ? atob(b64) : "";
    if (!json) return undefined;
    const obj = JSON.parse(json) as Record<string, unknown>;
    for (const key of ["email", "email_address", "user_email", "upn", "preferred_username"]) {
      const v = obj[key];
      if (typeof v === "string" && EMAIL_RE.test(v.trim())) return v.trim().toLowerCase();
    }
  } catch {
    /* malformed JWT: ignore */
  }
  return undefined;
}

/** v0.14.3: pull the first `"email":"..."` / escaped `\"email\":\"...\"` from HTML/JSON text. */
export function extractEmailFromRawText(text: string): string | undefined {
  const src = String(text ?? "");
  const patterns = [
    /\\"email\\"\s*:\s*\\"([^"\\]+@[^"\\]+\.[A-Za-z]{2,})\\"/i,
    /"email"\s*:\s*"([^"]+@[^"]+\.[A-Za-z]{2,})"/i,
  ];
  for (const re of patterns) {
    const m = src.match(re);
    const v = m?.[1]?.trim().toLowerCase();
    if (v && EMAIL_RE.test(v)) return v;
  }
  return undefined;
}

/** v0.14.7: alias — a candidate action / REST response that parses as quota data is cached. */
export const parseQuotaPayload = parseMuseSubscriptionResponse;

/**
 * Parse `GET /api/me` JSON. Handles `{user:{...}}`, `{user:null}`, root-level
 * user objects and error payloads.
 */
export function parseMuseMeResponse(text: string): { loggedIn: boolean; identity: MuseIdentity } {
  const raw = String(text ?? "").trim();
  if (!raw) return { loggedIn: false, identity: {} };
  let root: unknown;
  try {
    root = JSON.parse(raw);
  } catch {
    return { loggedIn: false, identity: {} };
  }
  if (!root || typeof root !== "object" || Array.isArray(root)) return { loggedIn: false, identity: {} };
  const o = root as Record<string, unknown>;
  const merged: MuseIdentity = {};
  let foundUserObj = false;
  const mergeNested = (obj: Record<string, unknown>, depth: number) => {
    if (depth > 4) return;
    for (const key of ["user", "profile", "account", "data", "me", "viewer", "currentUser", "session"]) {
      const nested = obj[key];
      if (nested && typeof nested === "object" && !Array.isArray(nested)) {
        foundUserObj = true;
        const idn = identityFromObject(nested as Record<string, unknown>);
        if (idn.name && !merged.name) merged.name = idn.name;
        if (idn.email && !merged.email) merged.email = idn.email;
        if (idn.username && !merged.username) merged.username = idn.username;
        if (idn.id && !merged.id) merged.id = idn.id;
        if (idn.avatarUrl && !merged.avatarUrl) merged.avatarUrl = idn.avatarUrl;
        mergeNested(nested as Record<string, unknown>, depth + 1);
      }
    }
  };
  mergeNested(o, 0);
  const rootIdn = identityFromObject(o);
  if (rootIdn.name && !merged.name) merged.name = rootIdn.name;
  if (rootIdn.email && !merged.email) merged.email = rootIdn.email;
  if (rootIdn.username && !merged.username) merged.username = rootIdn.username;
  if (rootIdn.id && !merged.id) merged.id = rootIdn.id;
  if (rootIdn.avatarUrl && !merged.avatarUrl) merged.avatarUrl = rootIdn.avatarUrl;
  const verified =
    Boolean(merged.id || merged.email || merged.username || merged.name) ||
    o.authenticated === true ||
    o.loggedIn === true ||
    (foundUserObj && Object.keys(merged).length > 0);
  return { loggedIn: verified, identity: merged };
}

function extractBalancedJsonAt(text: string, start: number): string | null {
  if (text[start] !== "{") return null;
  let depth = 0;
  let inStr = false;
  let escape = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inStr) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') {
      inStr = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Parse the server-rendered `prelude.user` object embedded in muse.ai HTML
 * (both plain `"prelude":{"user":{…}}` and RSC-escaped
 * `\"prelude\":{\"user\":{…}}` forms).
 */
export function parseMuseHtmlIdentity(html: string): { loggedOut: boolean; identity: MuseIdentity } {
  const text = String(html ?? "");
  const loggedOutRe = /\\?"kind\\?"\s*:\s*\\?"loggedOut\\?"/;
  const escaped = text.includes('\\"prelude\\"');
  const needle = escaped ? '\\"prelude\\"' : '"prelude"';
  let idx = text.indexOf(needle);
  if (idx < 0) {
    // Still detect an explicit logged-out prelude marker anywhere.
    const fallbackEmail = extractEmailFromRawText(text);
    return {
      loggedOut: loggedOutRe.test(text),
      identity: fallbackEmail ? { email: fallbackEmail } : {},
    };
  }
  while (idx >= 0) {
    const slice = text.slice(idx, Math.min(text.length, idx + 6000));
    const userKey = escaped ? '\\"user\\"' : '"user"';
    const uIdx = slice.indexOf(userKey);
    if (uIdx >= 0) {
      const rawSlice = slice.slice(uIdx + userKey.length);
      if (escaped) {
        const unescaped = rawSlice
          .replace(/\\\\/g, "\u0000")
          .replace(/\\"/g, '"')
          .replace(/\\n/g, "\n")
          .replace(/\u0000/g, "\\");
        const brace = unescaped.indexOf("{");
        if (brace >= 0) {
          const jsonStr = extractBalancedJsonAt(unescaped, brace);
          if (jsonStr) {
            try {
              const user = JSON.parse(jsonStr) as Record<string, unknown>;
              const kind = str(user.kind);
              if (kind === "loggedOut") return { loggedOut: true, identity: {} };
              const identity = identityFromObject(user);
              if (!identity.email) {
                const fe = extractEmailFromRawText(text);
                if (fe) identity.email = fe;
              }
              if (Object.keys(identity).length > 0) return { loggedOut: false, identity };
            } catch {
              /* malformed prelude: fall through */
            }
          }
        }
      } else {
        const brace = rawSlice.indexOf("{");
        if (brace >= 0) {
          const jsonStr = extractBalancedJsonAt(rawSlice, brace);
          if (jsonStr) {
            try {
              const user = JSON.parse(jsonStr) as Record<string, unknown>;
              const kind = str(user.kind);
              if (kind === "loggedOut") return { loggedOut: true, identity: {} };
              const identity = identityFromObject(user);
              if (!identity.email) {
                const fe = extractEmailFromRawText(text);
                if (fe) identity.email = fe;
              }
              if (Object.keys(identity).length > 0) return { loggedOut: false, identity };
            } catch {
              /* malformed prelude */
            }
          }
        }
      }
    }
    idx = text.indexOf(needle, idx + needle.length);
  }
  const fallbackEmail = extractEmailFromRawText(text);
  return {
    loggedOut: loggedOutRe.test(text),
    identity: fallbackEmail ? { email: fallbackEmail } : {},
  };
}

function mergeIdentity(base: MuseIdentity, add?: MuseIdentity | null): MuseIdentity {
  if (!add) return { ...base };
  return {
    ...base,
    ...add,
    name: add.name ?? base.name,
    email: add.email ?? base.email,
    username: add.username ?? base.username,
    id: add.id ?? base.id,
    avatarUrl: add.avatarUrl ?? base.avatarUrl,
  };
}

// ---------------------------------------------------------------- HTTP transports

function normalizeHttpResponse(raw: unknown): MuseHttpResponse {
  let o: Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      o = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return { ok: false, status: 0, body: "", error: "原生请求返回格式异常" };
    }
  } else if (raw && typeof raw === "object") {
    o = raw as Record<string, unknown>;
  } else {
    return { ok: false, status: 0, body: "", error: "原生请求无返回" };
  }
  const status = typeof o.status === "number" ? o.status : Number(o.status) || 0;
  const body = typeof o.body === "string" ? o.body : "";
  const ok = typeof o.ok === "boolean" ? o.ok : status >= 200 && status < 300;
  return {
    ok,
    status,
    body,
    finalUrl: typeof o.finalUrl === "string" && o.finalUrl ? o.finalUrl : undefined,
    location: typeof o.location === "string" && o.location ? o.location : undefined,
    contentType: typeof o.contentType === "string" && o.contentType ? o.contentType : undefined,
    contentEncoding:
      typeof o.contentEncoding === "string" && o.contentEncoding ? o.contentEncoding : undefined,
    error: typeof o.error === "string" && o.error ? o.error : undefined,
    redirectLoop: o.redirectLoop === true ? true : undefined,
    redirects: typeof o.redirects === "number" && Number.isFinite(o.redirects) ? o.redirects : undefined,
    redirectLimitReached: o.redirectLimitReached === true ? true : undefined,
    setCookies: Array.isArray(o.setCookies)
      ? o.setCookies.filter((x): x is string => typeof x === "string")
      : typeof o.setCookie === "string"
        ? [o.setCookie]
        : undefined,
  };
}

/**
 * Native bridge transport: explicit `Cookie` header per request (never touches
 * CookieManager). v0.9.9: prefers the async callback bridge so the Android
 * JavaBridge thread never blocks on network I/O; every call is wrapped in a
 * Promise with a JS-side timeout (max 15s).
 */
export function createNativeCookieTransport(bridge: CookieFetchBridge): MuseHttpTransport {
  return async (url, req, auth) => {
    const optionsJson = JSON.stringify({
      method: req.method,
      headers: req.headers ?? {},
      body: req.body ?? null,
      timeoutMs: req.timeoutMs ?? 20000,
      cookieHeader: auth?.cookieHeader ?? "",
      token: auth?.token ?? "",
    });
    const requested = req.timeoutMs && req.timeoutMs > 0 ? req.timeoutMs : NATIVE_ASYNC_BRIDGE_TIMEOUT_MS;
    const jsTimeoutMs = Math.min(requested, NATIVE_ASYNC_BRIDGE_TIMEOUT_MS);
    const asyncFn = bridge.fetchWithCookieAsync;
    if (typeof asyncFn === "function") {
      const raw = await callNativeAsyncBridge(
        (reqId) => asyncFn.call(bridge, reqId, url, optionsJson),
        jsTimeoutMs,
      );
      if (raw == null) {
        return {
          ok: false,
          status: 0,
          body: "",
          error: `读取额度超时（${Math.round(jsTimeoutMs / 1000)} 秒），稍后再试`,
        };
      }
      return normalizeHttpResponse(raw);
    }
    const fn = bridge.fetchWithCookie;
    if (typeof fn !== "function") {
      return { ok: false, status: 0, body: "", error: "原生额度读取接口不可用" };
    }
    // Electron (ipcRenderer.invoke → Promise) / test fallback. Never a sync
    // Android call: Android always exposes fetchWithCookieAsync.
    try {
      const pending = Promise.resolve(fn.call(bridge, url, optionsJson));
      const raw = await Promise.race([
        pending,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), jsTimeoutMs)),
      ]);
      if (raw == null) {
        return {
          ok: false,
          status: 0,
          body: "",
          error: `读取额度超时（${Math.round(jsTimeoutMs / 1000)} 秒），稍后再试`,
        };
      }
      return normalizeHttpResponse(raw);
    } catch (e) {
      return { ok: false, status: 0, body: "", error: e instanceof Error ? e.message : String(e) };
    }
  };
}

/** Browser `fetch` fallback (active session only; cross-origin CORS may block). */
export function createBrowserFetchTransport(): MuseHttpTransport {
  return async (url, req) => {
    try {
      const res = await fetch(url, {
        method: req.method,
        headers: req.headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : (req.body ?? undefined),
        credentials: "include",
        cache: "no-store",
      });
      const body = await res.text();
      return { ok: res.ok, status: res.status, body, finalUrl: res.url };
    } catch (e) {
      return { ok: false, status: 0, body: "", error: e instanceof Error ? e.message : String(e) };
    }
  };
}

export function getNativeMuseQuotaBridge(): CookieFetchBridge | null {
  try {
    if (typeof window === "undefined") return null;
    const w = window as unknown as { MuseAndroid?: CookieFetchBridge; MuseDesktop?: CookieFetchBridge };
    if (
      w.MuseAndroid &&
      (typeof w.MuseAndroid.fetchWithCookieAsync === "function" ||
        typeof w.MuseAndroid.fetchWithCookie === "function")
    ) {
      return w.MuseAndroid;
    }
    if (w.MuseDesktop && typeof w.MuseDesktop.fetchWithCookie === "function") return w.MuseDesktop;
  } catch {
    /* ignore */
  }
  return null;
}

export function hasNativeMuseQuotaBridge(): boolean {
  return Boolean(getNativeMuseQuotaBridge());
}

function withoutRedirectBodyHeaders(headers?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers ?? {})) {
    if (/^(content-type|content-length|next-action)$/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * v0.13.5: follow Muse redirects safely at the JS layer too (defense in depth
 * for bridges that return a 3xx):
 *   • 301 / 302 / 303 / 307 / 308, max 5 hops
 *   • relative Location, trailing-slash normalization (https://muse.ai → /)
 *   • only https://muse.ai or *.muse.ai (never auth hosts / external domains,
 *     so cookies can never leak off-domain)
 *   • self-redirect / A→B→A loops are detected immediately and reported
 *     honestly instead of retrying in a loop
 *   • cookies + Origin/Referer/User-Agent travel with every hop
 */
export function withMuseRedirectFollow(transport: MuseHttpTransport): MuseHttpTransport {
  return async (url, req, auth) => {
    // Keep the caller's exact URL for the first request (only Location targets
    // are normalized) so a trailing-slash redirect (https://muse.ai →
    // https://muse.ai/) is followed once and then detected as a self-loop.
    let currentUrl = String(url ?? "").trim();
    let currentReq: MuseHttpRequest = { ...req, headers: { ...(req.headers ?? {}) } };
    let hops = 0;
    // v0.13.7: track (url → Cookie header at that visit). Revisiting the same
    // URL with a DIFFERENT Cookie header (Set-Cookie was merged from the 3xx)
    // is progress, not a loop. Only the exact same URL + same cookie = loop.
    const visited = new Map<string, string>();
    visited.set(currentUrl, String(auth?.cookieHeader ?? ""));
    for (;;) {
      const res = await transport(currentUrl, currentReq, auth);
      if (res.setCookies && res.setCookies.length && auth) {
        const merged = mergeMuseSetCookies(auth.cookieHeader ?? "", res.setCookies);
        if (merged.changed) auth.cookieHeader = merged.header;
      }
      if (!MUSE_REDIRECT_STATUSES.has(res.status) || !res.location) return res;
      if (isMuseAuthRedirect(res)) return res;
      // Native layers already merged Set-Cookie across their own hops before
      // deciding there is a loop; trust their verdict (their setCookies were
      // still applied above for the next outer attempt).
      if (res.redirectLoop || res.redirectLimitReached) return res;
      const nextUrl = normalizeMuseUrl(res.location, currentUrl);
      if (!nextUrl) return res;
      let nextHost = "";
      try {
        nextHost = new URL(nextUrl).hostname;
      } catch {
        return res;
      }
      if (!isMuseRedirectHostAllowed(nextHost)) return res;
      const nextCookie = String(auth?.cookieHeader ?? "");
      if (visited.has(nextUrl) && visited.get(nextUrl) === nextCookie) {
        return { ...res, redirectLoop: true, redirects: hops };
      }
      if (hops >= MUSE_REDIRECT_MAX_HOPS) {
        return { ...res, redirectLimitReached: true, redirects: hops };
      }
      // 303 (and 301/302 for non-GET/HEAD) → GET without body; 307/308 keep
      // the original method and body (Next.js Server Action POSTs rely on 307).
      if (
        res.status === 303 ||
        ((res.status === 301 || res.status === 302) &&
          currentReq.method !== "GET" &&
          currentReq.method !== "HEAD")
      ) {
        currentReq = {
          ...currentReq,
          method: "GET",
          body: null,
          headers: withoutRedirectBodyHeaders(currentReq.headers),
        };
      }
      visited.set(nextUrl, nextCookie);
      currentUrl = nextUrl;
      hops += 1;
    }
  };
}

export function resolveMuseQuotaTransport(opts?: {
  transport?: MuseHttpTransport;
  allowBrowserFetch?: boolean;
}): { transport: MuseHttpTransport | null; kind: "native" | "browser" | "none" } {
  if (opts?.transport) return { transport: withMuseRedirectFollow(opts.transport), kind: "native" };
  const native = getNativeMuseQuotaBridge();
  if (native) return { transport: withMuseRedirectFollow(createNativeCookieTransport(native)), kind: "native" };
  if (opts?.allowBrowserFetch && typeof fetch === "function") {
    return { transport: withMuseRedirectFollow(createBrowserFetchTransport()), kind: "browser" };
  }
  return { transport: null, kind: "none" };
}

// ----------------------------------------------------------------- main reader

const MUSE_BROWSER_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36";

function isMuseWaf403(res: MuseHttpResponse): boolean {
  if (res.status !== 403) return false;
  const t = res.body.trimStart().toLowerCase();
  return (
    t.startsWith("<") ||
    t.includes("<!doctype html") ||
    t.includes("<html") ||
    t.includes("just a moment") ||
    t.includes("cloudflare") ||
    t.includes("attention required")
  );
}

function isAuthFailureResponse(res: MuseHttpResponse): boolean {
  if (res.status === 401) return true;
  if (res.status === 403 && !isMuseWaf403(res)) {
    return (
      /auth|unauthor|login|session|expired|forbidden/i.test(res.body) || res.body.trim() === ""
    );
  }
  return false;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

function sanitizeMuseSnippet(body: string, max = 90): string {
  const raw = String(body ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw) return "";
  const sliced = raw.slice(0, max);
  return sliced.length < raw.length ? `${sliced}…` : sliced;
}

/** Strip query/fragment from a redirect Location (may contain auth tokens). */
function sanitizeMuseLocation(loc: string): string {
  const s = String(loc ?? "").trim();
  if (!s) return "";
  try {
    const u = new URL(s, `${MUSE_ORIGIN}/`);
    return `${u.origin}${u.pathname}`;
  } catch {
    return /\.muse\.ai/i.test(s) ? s.replace(/[?#].*$/, "").slice(0, 120) : "外部地址";
  }
}

/** True for redirects to a Meta/Muse sign-in surface (session expired). */
export function isMuseAuthRedirect(res: Pick<MuseHttpResponse, "location" | "finalUrl">): boolean {
  const loc = `${res.location ?? ""} ${res.finalUrl ?? ""}`;
  if (!loc.trim()) return false;
  return /auth\.(?:muse\.ai|meta\.com)|accountscenter\.meta\.com|facebook\.com\/login|\/login(?:[?#/]|$)|\/signin(?:[?#/]|$)|\/signup(?:[?#/]|$)|\/oauth(?:[/?#]|$)/i.test(
    loc,
  );
}

/**
 * Compact, sanitized HTTP diagnostic: status, content-type, body size and
 * redirect target (never request cookies / tokens / URL query strings).
 */
export function describeMuseHttpResponse(res: MuseHttpResponse): string {
  const parts: string[] = [`HTTP ${res.status}`];
  const ct = String(res.contentType ?? "")
    .split(";")[0]
    ?.trim();
  if (ct) parts.push(ct);
  parts.push(res.body ? `${res.body.length} 字节` : "空响应");
  if (res.location) parts.push(`跳转至 ${sanitizeMuseLocation(res.location)}`);
  if (res.redirectLoop) parts.push("检测到循环跳转，已停止");
  else if (res.redirectLimitReached) {
    parts.push(`已跟随 ${res.redirects ?? MUSE_REDIRECT_MAX_HOPS} 次跳转仍未结束`);
  }
  if (res.contentEncoding) parts.push(`编码 ${res.contentEncoding.split(",")[0]?.trim()}`);
  return parts.join(" / ");
}

/** Diagnostic + a short body snippet for small JSON/plain error responses. */
function museResponseDetail(res: MuseHttpResponse): string {
  const base = describeMuseHttpResponse(res);
  const raw = String(res.body ?? "").trim();
  if (!raw) return base;
  const ct = String(res.contentType ?? "").toLowerCase();
  const looksJson = ct.includes("json") || raw.startsWith("{") || raw.startsWith("[");
  if ((looksJson && raw.length <= 260) || raw.length <= 120) {
    return `${base}：${sanitizeMuseSnippet(raw, 90)}`;
  }
  return base;
}

function isTransientMuseStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/** Transient home-page failure worth one quick retry (network/5xx/empty body). */
function shouldRetryMuseHome(res: MuseHttpResponse): boolean {
  if (res.status === 0) return true;
  if (isTransientMuseStatus(res.status)) return true;
  if (res.status >= 200 && res.status < 300 && !String(res.body ?? "").trim()) return true;
  return false;
}

type MuseHomeFailure = { kind: "loggedOut" | "error"; error: string; errorDetail: string };

/**
 * Classify the home-page response. Returns null only when it is a 2xx page
 * with a non-empty body that is safe to scan for scripts.
 *
 * v0.13.7: `error` is the concise card line; `errorDetail` keeps the raw HTTP
 * diagnostic for the expandable 「详情」 toggle.
 */
function classifyMuseHomeResponse(res: MuseHttpResponse): MuseHomeFailure | null {
  if (res.status >= 300 && res.status < 400) {
    if (isMuseAuthRedirect(res)) {
      return {
        kind: "loggedOut",
        error: MUSE_QUOTA_ERR_COPY.authExpired,
        errorDetail: `HTTP ${res.status} 跳转至 ${sanitizeMuseLocation(res.location || res.finalUrl || "")}`,
      };
    }
    return {
      kind: "error",
      error: MUSE_QUOTA_ERR_COPY.generic,
      errorDetail: `Muse 首页发生跳转（${museResponseDetail(res)}）`,
    };
  }
  if (res.status === 401) {
    return { kind: "loggedOut", error: MUSE_QUOTA_ERR_COPY.authExpired, errorDetail: "HTTP 401" };
  }
  if (res.status === 403) {
    if (isMuseWaf403(res)) {
      return {
        kind: "error",
        error: MUSE_QUOTA_ERR_COPY.forbidden,
        errorDetail: `Muse 返回 403（可能被风控拦截）（${describeMuseHttpResponse(res)}）`,
      };
    }
    if (isAuthFailureResponse(res)) {
      return { kind: "loggedOut", error: MUSE_QUOTA_ERR_COPY.authExpired, errorDetail: "HTTP 403" };
    }
    return {
      kind: "error",
      error: MUSE_QUOTA_ERR_COPY.generic,
      errorDetail: `Muse 首页拒绝访问（${museResponseDetail(res)}）`,
    };
  }
  if (res.status === 0) {
    const raw = res.error ?? "";
    const timedOut = /超时|timeout/i.test(raw);
    return {
      kind: "error",
      error: timedOut ? "读取额度超时，请稍后再试" : MUSE_QUOTA_ERR_COPY.network,
      errorDetail: raw ? `连不上 muse.ai：${raw}` : "连不上 muse.ai",
    };
  }
  if (res.status < 200 || res.status >= 300) {
    return {
      kind: "error",
      error: MUSE_QUOTA_ERR_COPY.generic,
      errorDetail: `Muse 首页请求失败（${museResponseDetail(res)}）`,
    };
  }
  if (!res.body || !res.body.trim()) {
    return {
      kind: "error",
      error: MUSE_QUOTA_ERR_COPY.generic,
      errorDetail: `Muse 首页返回为空（${museResponseDetail(res)}）`,
    };
  }
  return null;
}

async function postMuseSubscription(
  transport: MuseHttpTransport,
  actionId: string,
  auth: MuseHttpAuth,
): Promise<{ res: MuseHttpResponse; quota: MuseQuotaSnapshot | null }> {
  const res = await transport(
    `${MUSE_ORIGIN}/`,
    {
      method: "POST",
      headers: {
        Accept: "text/x-component",
        "Content-Type": "text/plain;charset=UTF-8",
        "Next-Action": actionId,
        Origin: MUSE_ORIGIN,
        Referer: `${MUSE_ORIGIN}/`,
        "Sec-Fetch-Site": "same-origin",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Dest": "empty",
        "Accept-Language": "en-US,en;q=0.9",
        "User-Agent": MUSE_BROWSER_UA,
      },
      body: '[{"includeAgreement":true}]',
      timeoutMs: 20000,
    },
    auth,
  );
  if (!res.ok && !isAuthFailureResponse(res)) return { res, quota: null };
  const quota = res.ok ? parseMuseSubscriptionResponse(res.body) : null;
  return { res, quota };
}

async function fetchMuseIdentityFromPath(
  transport: MuseHttpTransport,
  auth: MuseHttpAuth,
  path: MuseIdentityPath,
): Promise<{
  status: number;
  identity?: MuseIdentity;
  loggedIn?: boolean;
  quota?: MuseQuotaSnapshot | null;
  error?: string;
}> {
  const res = await transport(
    `${MUSE_ORIGIN}${path}`,
    {
      method: "GET",
      headers: {
        Accept: "application/json",
        Origin: MUSE_ORIGIN,
        Referer: `${MUSE_ORIGIN}/`,
        "User-Agent": MUSE_BROWSER_UA,
      },
      timeoutMs: 12000,
    },
    auth,
  );
  if (res.status === 200) {
    const parsed = parseMuseMeResponse(res.body);
    // v0.14.7: some REST endpoints answer a quota/subscription payload directly.
    const quota = parseMuseSubscriptionResponse(res.body);
    return { status: 200, identity: parsed.identity, loggedIn: parsed.loggedIn, quota };
  }
  return { status: res.status, error: res.error };
}

async function discoverMuseSubActionId(
  transport: MuseHttpTransport,
  auth: MuseHttpAuth,
  maxChunks: number,
  budgetMs = MUSE_AUTO_DISCOVERY_BUDGET_MS,
): Promise<{
  actionId?: string;
  actionIds?: string[];
  identity?: MuseIdentity;
  loggedOut?: boolean;
  error?: string;
  errorDetail?: string;
  checkedChunks?: number;
  totalChunks?: number;
}> {
  // v0.13.7: send proper browser navigation headers so Muse's OIDC edge treats
  // this like the real signed-in browser tab: signed-in → 200 page with the
  // `prelude.user` identity; signed-out → 307 to auth.muse.ai (expired session).
  const pageReq = {
    method: "GET",
    headers: {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "Sec-Fetch-Dest": "document",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Site": "none",
      "Upgrade-Insecure-Requests": "1",
      "User-Agent": MUSE_BROWSER_UA,
    },
    timeoutMs: 20000,
  };
  let htmlRes = await transport(`${MUSE_ORIGIN}/`, pageReq, auth);
  let homeFailure = classifyMuseHomeResponse(htmlRes);
  // v0.10.0: one quick retry for transient network / 5xx / empty responses
  // (the real-device v0.9.9 standby account got a misleading 「返回为空」).
  if (homeFailure && homeFailure.kind === "error" && shouldRetryMuseHome(htmlRes)) {
    await sleepMs(300);
    htmlRes = await transport(`${MUSE_ORIGIN}/`, pageReq, auth);
    homeFailure = classifyMuseHomeResponse(htmlRes);
  }
  if (homeFailure) {
    if (homeFailure.kind === "loggedOut") {
      return { loggedOut: true, error: homeFailure.error, errorDetail: homeFailure.errorDetail };
    }
    return { error: homeFailure.error, errorDetail: homeFailure.errorDetail };
  }
  const htmlInfo = parseMuseHtmlIdentity(htmlRes.body);
  if (htmlInfo.loggedOut) {
    return {
      loggedOut: true,
      identity: htmlInfo.identity,
      error: MUSE_QUOTA_ERR_COPY.authExpired,
      errorDetail: "Muse 首页 prelude 显示已退出登录",
    };
  }
  const identity = Object.keys(htmlInfo.identity).length ? htmlInfo.identity : undefined;
  const capChunks = Math.max(1, Math.min(maxChunks, MUSE_MANUAL_DISCOVERY_MAX_CHUNKS));
  // v0.14.7: prioritize settings/billing/usage/quota/account chunks first.
  const allPaths = prioritizeMuseChunkPaths(
    extractNextScriptPaths(htmlRes.body, MUSE_MANUAL_DISCOVERY_MAX_CHUNKS),
  );
  const paths = allPaths.slice(0, capChunks);
  const startedAt = Date.now();
  const deadline = startedAt + Math.max(1000, budgetMs);
  const chunkHeaders = { Accept: "*/*", "User-Agent": MUSE_BROWSER_UA };
  const candidates: string[] = [];
  const collectCandidates = (body: string) => {
    if (!body || candidates.length >= 12) return;
    for (const c of extractMuseActionCandidatesFromScript(body)) {
      if (candidates.length >= 12) break;
      if (!candidates.includes(c.id)) candidates.push(c.id);
    }
  };
  const fetchChunk = async (path: string, cookieAuth: MuseHttpAuth): Promise<string> => {
    const remaining = deadline - Date.now();
    const res = await transport(
      `${MUSE_ORIGIN}${path}`,
      {
        method: "GET",
        headers: chunkHeaders,
        timeoutMs: Math.min(10000, Math.max(1000, remaining)),
      },
      cookieAuth,
    );
    return res.ok && res.body ? res.body : "";
  };
  const fetchChunkBatch = async (batchPaths: string[], cookieAuth: MuseHttpAuth): Promise<string[]> => {
    if (!batchPaths.length) return [];
    return Promise.all(batchPaths.map((p) => fetchChunk(p, cookieAuth).catch(() => "")));
  };

  let allText = "";
  let checkedChunks = 0;
  const triedSettingsModules = new Set<string>();
  const checkedSettingsPaths = new Set<string>();
  let settingsModulesTried = 0;

  // Stage 2: follow the lazy settings module (`e.A(<id>).then(({…Settings…`) to
  // its loader mapping (Turbopack/webpack module map) and scan its chunks for
  // `fetchSubscriptionAction`. This is where Muse actually keeps the action.
  const trySettingsModules = async (): Promise<string[] | null> => {
    if (!allText) return null;
    const modules = findMuseSettingsModuleIds(allText).filter(
      (id) => !triedSettingsModules.has(id),
    );
    for (const moduleId of modules) {
      if (settingsModulesTried >= 4 || Date.now() >= deadline) break;
      const settingsPaths = extractMuseSettingsLoaderPaths(allText, moduleId).filter(
        (p) => !checkedSettingsPaths.has(p),
      );
      if (!settingsPaths.length) continue; // map chunk not fetched yet — retry later
      triedSettingsModules.add(moduleId);
      settingsModulesTried += 1;
      for (let i = 0; i < settingsPaths.length; i += MUSE_DISCOVERY_BATCH_SIZE) {
        if (Date.now() >= deadline) break;
        const batch = settingsPaths
          .slice(i, i + MUSE_DISCOVERY_BATCH_SIZE)
          .filter((p) => !checkedSettingsPaths.has(p));
        batch.forEach((p) => checkedSettingsPaths.add(p));
        const bodies = await fetchChunkBatch(batch, {}); // static chunks: no cookies
        for (const body of bodies) {
          if (!body) continue;
          collectCandidates(body);
        }
        if (candidates.length) return candidates.slice();
      }
    }
    return null;
  };

  // Stage 1: fetch the home page's own chunks in small parallel batches.
  for (let i = 0; i < paths.length; i += MUSE_DISCOVERY_BATCH_SIZE) {
    if (Date.now() >= deadline) break;
    const batch = paths.slice(i, i + MUSE_DISCOVERY_BATCH_SIZE);
    const bodies = await fetchChunkBatch(batch, {});
    checkedChunks += bodies.length;
    for (const body of bodies) if (body) allText += "\n" + body;
    if (allText.length > 8 * 1024 * 1024) break;
    for (const body of bodies) {
      if (!body) continue;
      collectCandidates(body);
    }
    if (candidates.length) {
      return {
        actionId: candidates[0],
        actionIds: candidates.slice(),
        identity,
        checkedChunks,
        totalChunks: allPaths.length,
      };
    }
    const settingsHit = await trySettingsModules();
    if (settingsHit && settingsHit.length) {
      return {
        actionId: settingsHit[0],
        actionIds: settingsHit,
        identity,
        checkedChunks,
        totalChunks: allPaths.length,
      };
    }
  }
  // A settings hint in the last batch may only resolve once the map chunk is in.
  const finalSettingsHit = await trySettingsModules();
  if (finalSettingsHit && finalSettingsHit.length) {
    return {
      actionId: finalSettingsHit[0],
      actionIds: finalSettingsHit,
      identity,
      checkedChunks,
      totalChunks: allPaths.length,
    };
  }

  const checkedNote =
    allPaths.length > paths.length
      ? `已检查页面脚本 ${checkedChunks}/${allPaths.length} 个`
      : `已检查 ${checkedChunks} 个页面脚本`;
  return {
    identity,
    checkedChunks,
    totalChunks: allPaths.length,
    error: MUSE_QUOTA_ERR_COPY.generic,
    errorDetail: `未找到 Muse 额度接口（Muse 可能已更新）（${checkedNote}）`,
  };
}

/**
 * Read one account's live Muse quota + identity using THAT account's cookies.
 * Never throws; failures return `ok:false` with an honest error message.
 */
export async function readMuseQuotaAndIdentity(
  input: MuseHttpAuth,
  opts?: MuseQuotaReadOptions,
): Promise<MuseQuotaReadResult> {
  const readAt = Date.now();
  const resolved = resolveMuseQuotaTransport(opts);
  if (!resolved.transport) {
    return {
      ok: false,
      quota: { readAt: 0, error: "当前环境不支持读取账号额度（请在 App 内使用）" },
    };
  }
  const transport = resolved.transport;
  const auth: MuseHttpAuth = {
    cookieHeader: String(input.cookieHeader ?? ""),
    token: String(input.token ?? ""),
  };
  let identity: MuseIdentity = {};
  // v0.14.3: a JWT Bearer token often carries the login email claim.
  const jwtEmail = emailFromJwtToken(auth.token);
  if (jwtEmail) identity = { email: jwtEmail };
  // v0.14.14: fall back to the live fetch-spy captured email hint.
  if (!identity.email) {
    const hintEmail = readCachedMuseEmailHint();
    if (hintEmail) identity = { ...identity, email: hintEmail };
  }
  let sessionExpired = false;
  let lastError = "";
  let lastErrorDetail = "";

  const cached = readCachedMuseActionId();
  const firstId = opts?.explicitActionId ?? cached ?? DEFAULT_MUSE_SUB_ACTION_ID;
  let quota: MuseQuotaSnapshot | null = null;

  // v0.13.7: map a failed POST into { sessionExpired, concise error, detail }.
  const classifyPostFailure = (res: MuseHttpResponse): {
    sessionExpired?: boolean;
    error?: string;
    errorDetail?: string;
    diag?: string;
  } => {
    if (isAuthFailureResponse(res)) {
      return {
        sessionExpired: true,
        error: MUSE_QUOTA_ERR_COPY.authExpired,
        errorDetail: `HTTP ${res.status}`, 
      };
    }
    if (res.status === 0) {
      const raw = res.error ?? "";
      const timedOut = /超时|timeout/i.test(raw);
      return {
        error: timedOut ? "读取额度超时，请稍后再试" : MUSE_QUOTA_ERR_COPY.network,
        errorDetail: raw ? `连不上 muse.ai：${raw}` : "连不上 muse.ai",
      };
    }
    if (isMuseWaf403(res)) {
      return {
        error: MUSE_QUOTA_ERR_COPY.forbidden,
        errorDetail: `Muse 返回 403（可能被风控拦截）（${describeMuseHttpResponse(res)}）`,
      };
    }
    if (isTransientMuseStatus(res.status)) {
      return {
        error: MUSE_QUOTA_ERR_COPY.transient,
        errorDetail: `Muse 服务暂时不可用（${museResponseDetail(res)}）`,
      };
    }
    return { diag: museResponseDetail(res) };
  };

  // 1) Try the cached / well-known action id first.
  let attempt = await postMuseSubscription(transport, firstId, auth);
  let firstPostDiag = "";
  let saw409 = false;
  let lastHttpStatus = attempt.res.status;
  let lastBodySnippet = sanitizeMuseSnippet(String(attempt.res.body ?? ""), 120);
  if (attempt.quota) {
    quota = attempt.quota;
  } else {
    if (isMuseServerActionUnavailable(attempt.res)) {
      // v0.14.7/14: Muse redeployed and rotated its Server Action hash — drop
      // the dead cached id immediately so we never keep hammering it.
      saw409 = true;
      evictStaleMuseActionId(attempt.res, firstId);
    }
    const f = classifyPostFailure(attempt.res);
    if (f.sessionExpired) {
      sessionExpired = true;
      lastError = f.error ?? MUSE_QUOTA_ERR_COPY.authExpired;
      lastErrorDetail = f.errorDetail ?? "";
    } else if (f.error) {
      lastError = f.error;
      lastErrorDetail = f.errorDetail ?? "";
    } else {
      // Stale action id (400/404/409) or unparsed response → run discovery.
      firstPostDiag = f.diag || museResponseDetail(attempt.res);
    }
  }

  // 2) If that failed (missing / stale action id or changed response), discover.
  // v0.10.0: two-stage lazy settings-module discovery, batched & bounded.
  if (!quota && !sessionExpired && !lastError) {
    const discovery = await discoverMuseSubActionId(
      transport,
      auth,
      opts?.maxDiscoveryChunks ?? MUSE_AUTO_DISCOVERY_MAX_CHUNKS,
      opts?.discoveryBudgetMs ?? MUSE_AUTO_DISCOVERY_BUDGET_MS,
    );
    identity = mergeIdentity(identity, discovery.identity);
    if (discovery.loggedOut) {
      sessionExpired = true;
      lastError = discovery.error ?? MUSE_QUOTA_ERR_COPY.authExpired;
      lastErrorDetail = discovery.errorDetail ?? lastErrorDetail;
    } else if (discovery.actionId) {
      // v0.14.7: try EVERY discovered candidate (renamed/changed action names)
      // until one returns a valid quota payload, then cache that winner.
      const candidateIds = (discovery.actionIds?.length ? discovery.actionIds : [discovery.actionId]).filter(
        (id, i, arr) => Boolean(id) && arr.indexOf(id) === i && id !== firstId,
      );
      let lastCandidateDiag = "";
      let tried = 0;
      for (const candidateId of candidateIds) {
        tried += 1;
        attempt = await postMuseSubscription(transport, candidateId, auth);
        if (attempt.quota) {
          quota = attempt.quota;
          writeCachedMuseActionId(candidateId);
          lastError = "";
          lastErrorDetail = "";
          break;
        }
        if (isMuseServerActionUnavailable(attempt.res)) {
          saw409 = true;
          lastHttpStatus = attempt.res.status;
          lastBodySnippet = sanitizeMuseSnippet(String(attempt.res.body ?? ""), 120);
          lastCandidateDiag = museResponseDetail(attempt.res);
          evictStaleMuseActionId(attempt.res, candidateId);
          continue;
        }
        const f = classifyPostFailure(attempt.res);
        if (f.sessionExpired) {
          sessionExpired = true;
          lastError = f.error ?? MUSE_QUOTA_ERR_COPY.authExpired;
          lastErrorDetail = f.errorDetail ?? "";
          break;
        } else if (f.error) {
          lastError = f.error;
          lastErrorDetail = f.errorDetail ?? "";
          break;
        }
        lastCandidateDiag = museResponseDetail(attempt.res);
        if (attempt.res.status === 400 || attempt.res.status === 404 || attempt.res.status === 409) {
          lastErrorDetail = `Muse 额度接口已变更（${lastCandidateDiag}）`;
        } else {
          lastErrorDetail = `Muse 返回的额度格式已变化（${lastCandidateDiag}）`;
        }
      }
      if (!quota && !sessionExpired) {
        lastError = MUSE_QUOTA_ERR_COPY.generic;
        if (saw409) {
          lastErrorDetail =
            "Muse 更新了额度接口（409 Server Action unavailable），请点「刷新额度」自动重新发现，或展开详情查看" +
            (lastCandidateDiag ? `（候选 ${tried} 个：${lastCandidateDiag}）` : "");
        } else if (!lastErrorDetail) {
          lastErrorDetail = `Muse 返回的额度格式已变化（${firstPostDiag || describeMuseHttpResponse(attempt.res)}）`;
        }
      }
    } else {
      lastError = discovery.error ?? MUSE_QUOTA_ERR_COPY.generic;
      lastErrorDetail = discovery.errorDetail ?? "未找到 Muse 额度接口（Muse 可能已更新）";
      if (saw409) {
        lastErrorDetail =
          "Muse 更新了额度接口（409 Server Action unavailable），请点「刷新额度」自动重新发现，或展开详情查看" +
          (firstPostDiag ? `（接口首次返回：${firstPostDiag}）` : "");
      } else if (firstPostDiag && !lastErrorDetail.includes("HTTP")) {
        lastErrorDetail = `${lastErrorDetail}（接口首次返回：${firstPostDiag}）`;
      }
    }
  }

  // 3) Identity: probe REST endpoints (including when quota discovery failed!)
  // — the account email must still be readable even if the quota action rotated.
  // v0.14.7: adds /api/auth/session + /api/account + subscription/billing/quota/
  // usage endpoints and also harvests a quota payload when one answers directly.
  if (!sessionExpired && opts?.fetchIdentity !== false && (!identity.email || !quota)) {
    for (const path of MUSE_IDENTITY_PATHS) {
      const me = await fetchMuseIdentityFromPath(transport, auth, path);
      if (me.status === 200) {
        if (me.identity) identity = mergeIdentity(identity, me.identity);
        if (!quota && me.quota) quota = me.quota;
        if (identity.email && quota) break;
      }
    }
  }

  if (quota) {
    const merged: MuseQuotaSnapshot = {
      ...quota,
      readAt,
      error: null,
      errorDetail: null,
      sessionExpired: undefined,
    };
    return {
      ok: true,
      quota: merged,
      identity: Object.keys(identity).length ? identity : undefined,
    };
  }

  if (sessionExpired) {
    return {
      ok: false,
      sessionExpired: true,
      identity: Object.keys(identity).length ? identity : undefined,
      quota: {
        readAt: 0,
        error: lastError || MUSE_QUOTA_ERR_COPY.authExpired,
        errorDetail: lastErrorDetail || "登录已失效",
        sessionExpired: true,
      },
    };
  }

  // v0.14.14: always carry a concrete diagnostic (exact HTTP status / reason /
  // body snippet) so 「详情 ▾」 is never empty and the short line is never a
  // tautology like 「暂未读取到额度：暂未读取到额度」.
  const finalDetail =
    lastErrorDetail && !isGenericQuotaErrorText(lastErrorDetail)
      ? lastErrorDetail
      : buildQuotaFailureDetail({
          status: lastHttpStatus,
          bodySnippet: lastBodySnippet,
          note: lastErrorDetail || lastError,
        });
  return {
    ok: false,
    identity: Object.keys(identity).length ? identity : undefined,
    quota: {
      readAt: 0,
      error: lastError || MUSE_QUOTA_ERR_COPY.generic,
      errorDetail: finalDetail,
    },
  };
}

// --------------------------------------------------------------- quota helpers

export function hasMuseQuotaData(q?: MuseQuotaSnapshot | null): boolean {
  if (!q) return false;
  return (
    typeof q.percentUsed === "number" ||
    q.unlimited === true ||
    Boolean(q.quotaStatus) ||
    Boolean(q.tier) ||
    Boolean(q.planValue)
  );
}

/** True when the account's weekly plan quota is used up and no top-up remains. */
export function isMuseQuotaExhausted(q?: MuseQuotaSnapshot | null): boolean {
  if (!q || !hasMuseQuotaData(q)) return false;
  if (q.unlimited) return false;
  const status = String(q.quotaStatus ?? "").toUpperCase();
  const topupLeft = typeof q.topupRemaining === "number" && q.topupRemaining > 0;
  if (topupLeft) return false;
  if (typeof q.topupPercentUsed === "number" && q.topupPercentUsed < 100) return false;
  if (q.topupLabel && !/已用尽|用尽|used up|exhausted|100\s*%/i.test(q.topupLabel) && q.topupPercentUsed == null) {
    // Text-only top-up label that doesn't say exhausted — don't claim exhausted.
    if (typeof q.percentUsed === "number" && q.percentUsed >= 100) return false;
  }
  if (typeof q.percentUsed === "number" && q.percentUsed >= 100) return true;
  return status === "DEPLETED" || status === "EXHAUSTED";
}

/** v0.13.7: true when a verified quota snapshot shows usable quota again. */
export function isMuseQuotaAvailable(q?: MuseQuotaSnapshot | null): boolean {
  if (!q || !hasMuseQuotaData(q)) return false;
  if (isMuseQuotaExhausted(q)) return false;
  if (q.unlimited === true) return true;
  const st = String(q.quotaStatus ?? "").toUpperCase();
  if (st === "DEPLETED" || st === "EXHAUSTED") return false;
  if (typeof q.percentUsed === "number") return q.percentUsed < 100;
  if (typeof q.remainingPercent === "number") return q.remainingPercent > 0;
  return st === "SUFFICIENT" || st === "NORMAL" || st === "LOW";
}

/** Validate + normalize a persisted quota snapshot (localStorage). */
export function normalizeMuseQuotaSnapshot(raw: unknown): MuseQuotaSnapshot | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const out: MuseQuotaSnapshot = {
    readAt: typeof o.readAt === "number" && Number.isFinite(o.readAt) ? o.readAt : 0,
  };
  const setStr = (key: "tier" | "tierCode" | "resetsAt" | "quotaStatus" | "state" | "planValue" | "tokensLeftLabel" | "topupLabel" | "topupTitle") => {
    const v = str(o[key]);
    if (v) out[key] = v.slice(0, 200);
  };
  for (const k of ["tier", "tierCode", "resetsAt", "quotaStatus", "state", "planValue", "tokensLeftLabel", "topupLabel", "topupTitle"] as const) {
    setStr(k);
  }
  const setNum = (key: "percentUsed" | "remainingPercent" | "topupRemaining" | "topupTotal" | "topupPercentUsed") => {
    const v = num(o[key]);
    if (typeof v === "number" && Number.isFinite(v)) out[key] = v;
    else if (o[key] === null) out[key] = null;
  };
  for (const k of ["percentUsed", "remainingPercent", "topupRemaining", "topupTotal", "topupPercentUsed"] as const) {
    setNum(k);
  }
  if (o.unlimited === true) out.unlimited = true;
  if (typeof o.error === "string" && o.error.trim()) out.error = o.error.trim().slice(0, 120);
  if (typeof o.errorDetail === "string" && o.errorDetail.trim()) out.errorDetail = o.errorDetail.trim().slice(0, 400);
  if (o.sessionExpired === true) out.sessionExpired = true;
  return out;
}
