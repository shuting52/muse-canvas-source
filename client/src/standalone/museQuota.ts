// v0.9.9 — Muse.ai live quota + account identity reader (on-device only).
//
// v0.9.9 hotfix: Android quota reads now go through the NON-BLOCKING
// `fetchWithCookieAsync(reqId, url, optionsJson)` bridge + the
// `window.__museFetchCallback(reqId, resultJson)` callback, wrapped in a
// Promise with a 15s JS-side timeout. No network call ever runs synchronously
// on the JavaBridge thread, so the Home Page / account card can never freeze.
// Automatic background discovery is strictly capped (max 8 JS chunks, 12s
// budget); a manual 「刷新额度 / 全部刷新」 click may scan up to 24 chunks
// while showing its progress indicator.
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
export const MUSE_ORIGIN = "https://muse.ai";

/** Background (automatic) discovery limits — never scan dozens of chunks on startup. */
export const MUSE_AUTO_DISCOVERY_MAX_CHUNKS = 8;
export const MUSE_AUTO_DISCOVERY_BUDGET_MS = 12000;
/** Manual 「刷新额度 / 全部刷新」 discovery limits (still bounded, with progress UI). */
export const MUSE_MANUAL_DISCOVERY_MAX_CHUNKS = 24;
export const MUSE_MANUAL_DISCOVERY_BUDGET_MS = 30000;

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
  /** Honest failure reason for the latest attempt (null after success). */
  error?: string | null;
  /** True when Muse explicitly told us the session is no longer signed in. */
  sessionExpired?: boolean;
};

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
  error?: string;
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
 * Extract the Next.js server action id paired with `fetchSubscriptionAction`
 * from a JS chunk, e.g.
 *   createServerReference)("40e0249e…","x","fetchSubscriptionAction")
 */
export function extractMuseSubActionIdFromScript(js: string): string | null {
  const text = String(js ?? "");
  if (!text.includes("fetchSubscriptionAction")) return null;
  const m =
    /createServerReference\)?\(?\s*["']([0-9a-f]{32,64})["'][^)]{0,200}["']fetchSubscriptionAction["']/i.exec(text);
  if (m && m[1]) return m[1].toLowerCase();
  // Fallback: nearest 32–64 char hex string before the name (same heuristic
  // as 叠号's protocol_muse.rs `extract_muse_sub_action_id_from_script`).
  let from = 0;
  while (from < text.length) {
    const pos = text.indexOf("fetchSubscriptionAction", from);
    if (pos < 0) break;
    const slice = text.slice(Math.max(0, pos - 260), pos);
    const refIdx = slice.lastIndexOf("createServerReference");
    const part = refIdx >= 0 ? slice.slice(refIdx) : slice;
    const hexes = part.match(/["']([0-9a-f]{32,64})["']/gi) ?? [];
    for (let i = hexes.length - 1; i >= 0; i -= 1) {
      const id = hexes[i]!.replace(/^["']|["']$/g, "").toLowerCase();
      if (/^[0-9a-f]{32,64}$/.test(id)) return id;
    }
    from = pos + 1;
  }
  return null;
}

/** Extract `/_next/static/...js` script paths from a Muse HTML page. */
export function extractNextScriptPaths(html: string, limit = 64): string[] {
  const text = String(html ?? "");
  const out: string[] = [];
  const re = /\/_next\/static\/[A-Za-z0-9_./-]+?\.js/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const p = m[0];
    if (!out.includes(p)) {
      out.push(p);
      if (out.length >= limit) break;
    }
  }
  return out;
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
  const emailRaw = pickString(raw, ["email", "email_address", "emailAddress", "user_email", "userEmail", "contact_email"]);
  if (emailRaw && EMAIL_RE.test(emailRaw)) out.email = emailRaw.toLowerCase();
  const id = str(pickString(raw, ["id", "user_id", "userId", "uid"]));
  if (id && id !== "0" && id !== "null" && id.length <= 80) out.id = id;
  const avatar = pickString(raw, ["avatar_url", "avatarUrl", "picture", "profile_picture", "profilePicUrl"]);
  if (avatar && /^https?:\/\//i.test(avatar)) out.avatarUrl = avatar;
  return out;
}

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
  for (const key of ["user", "profile", "account", "data", "me", "viewer", "currentUser"]) {
    const nested = o[key];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      foundUserObj = true;
      const idn = identityFromObject(nested as Record<string, unknown>);
      Object.assign(merged, { ...idn, ...merged, name: merged.name ?? idn.name, email: merged.email ?? idn.email });
    }
  }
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
    return { loggedOut: loggedOutRe.test(text), identity: {} };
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
  return { loggedOut: loggedOutRe.test(text), identity: {} };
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
    error: typeof o.error === "string" && o.error ? o.error : undefined,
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

export function resolveMuseQuotaTransport(opts?: {
  transport?: MuseHttpTransport;
  allowBrowserFetch?: boolean;
}): { transport: MuseHttpTransport | null; kind: "native" | "browser" | "none" } {
  if (opts?.transport) return { transport: opts.transport, kind: "native" };
  const native = getNativeMuseQuotaBridge();
  if (native) return { transport: createNativeCookieTransport(native), kind: "native" };
  if (opts?.allowBrowserFetch && typeof fetch === "function") {
    return { transport: createBrowserFetchTransport(), kind: "browser" };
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
    return /auth|unauthor|login|session|expired/i.test(res.body) || res.body.trim() === "";
  }
  return false;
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

async function fetchMuseIdentityFromMe(
  transport: MuseHttpTransport,
  auth: MuseHttpAuth,
): Promise<{ status: number; identity?: MuseIdentity; loggedIn?: boolean; error?: string }> {
  const res = await transport(
    `${MUSE_ORIGIN}/api/me`,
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
    return { status: 200, identity: parsed.identity, loggedIn: parsed.loggedIn };
  }
  return { status: res.status, error: res.error };
}

async function discoverMuseSubActionId(
  transport: MuseHttpTransport,
  auth: MuseHttpAuth,
  maxChunks: number,
  budgetMs = MUSE_AUTO_DISCOVERY_BUDGET_MS,
): Promise<{ actionId?: string; identity?: MuseIdentity; loggedOut?: boolean; error?: string }> {
  const htmlRes = await transport(
    `${MUSE_ORIGIN}/`,
    {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "User-Agent": MUSE_BROWSER_UA,
      },
      timeoutMs: 20000,
    },
    auth,
  );
  const finalUrl = `${htmlRes.finalUrl ?? ""} ${htmlRes.location ?? ""}`;
  if (/auth\.muse\.ai/i.test(finalUrl)) {
    return { loggedOut: true, error: "登录已失效，请重新登录" };
  }
  if (isAuthFailureResponse(htmlRes)) {
    return { loggedOut: true, error: "登录已失效，请重新登录" };
  }
  if (htmlRes.status === 0) {
    return { error: htmlRes.error ? `连不上 muse.ai：${htmlRes.error}` : "连不上 muse.ai" };
  }
  if (isMuseWaf403(htmlRes)) {
    return { error: "Muse 返回 403（可能被风控拦截），请稍后再试" };
  }
  if (!htmlRes.body) {
    return { error: "Muse 首页返回为空，暂未读取到额度" };
  }
  const htmlInfo = parseMuseHtmlIdentity(htmlRes.body);
  if (htmlInfo.loggedOut) {
    return { loggedOut: true, identity: htmlInfo.identity, error: "登录已失效，请重新登录" };
  }
  const identity = Object.keys(htmlInfo.identity).length ? htmlInfo.identity : undefined;
  const capChunks = Math.max(1, Math.min(maxChunks, 32));
  const paths = extractNextScriptPaths(htmlRes.body, capChunks);
  const startedAt = Date.now();
  const deadline = startedAt + Math.max(1000, budgetMs);
  for (const path of paths) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const res = await transport(
      `${MUSE_ORIGIN}${path}`,
      {
        method: "GET",
        headers: { Accept: "*/*", "User-Agent": MUSE_BROWSER_UA },
        timeoutMs: Math.min(10000, Math.max(1000, remaining)),
      },
      {}, // static chunks: no cookies needed
    );
    if (!res.ok || !res.body) continue;
    const id = extractMuseSubActionIdFromScript(res.body);
    if (id) return { actionId: id, identity };
  }
  return { identity, error: "未找到 Muse 额度接口（Muse 可能已更新），暂未读取到额度" };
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
  let sessionExpired = false;
  let lastError = "";

  const cached = readCachedMuseActionId();
  const firstId = opts?.explicitActionId ?? cached ?? DEFAULT_MUSE_SUB_ACTION_ID;
  let quota: MuseQuotaSnapshot | null = null;

  // 1) Try the cached / well-known action id first.
  let attempt = await postMuseSubscription(transport, firstId, auth);
  if (attempt.quota) {
    quota = attempt.quota;
  } else if (isAuthFailureResponse(attempt.res)) {
    sessionExpired = true;
    lastError = "登录已失效，请重新登录";
  } else if (attempt.res.status === 0) {
    lastError = attempt.res.error ? `连不上 muse.ai：${attempt.res.error}` : "连不上 muse.ai";
  } else if (isMuseWaf403(attempt.res)) {
    lastError = "Muse 返回 403（可能被风控拦截），请稍后再试";
  }

  // 2) If that failed (missing / stale action id or changed response), discover.
  // v0.9.9: automatic/background reads scan at most 8 chunks within a 12s
  // budget; manual refresh passes higher (still bounded) limits.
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
      lastError = discovery.error ?? "登录已失效，请重新登录";
    } else if (discovery.actionId) {
      if (discovery.actionId !== firstId) {
        attempt = await postMuseSubscription(transport, discovery.actionId, auth);
        if (attempt.quota) {
          quota = attempt.quota;
          writeCachedMuseActionId(discovery.actionId);
        } else if (isAuthFailureResponse(attempt.res)) {
          sessionExpired = true;
          lastError = "登录已失效，请重新登录";
        } else if (isMuseWaf403(attempt.res)) {
          lastError = "Muse 返回 403（可能被风控拦截），请稍后再试";
        } else if (attempt.res.status === 0) {
          lastError = attempt.res.error ? `连不上 muse.ai：${attempt.res.error}` : "连不上 muse.ai";
        } else {
          lastError = "Muse 返回的额度格式已变化，暂未读取到额度";
        }
      } else {
        lastError = "Muse 返回的额度格式已变化，暂未读取到额度";
      }
    } else {
      lastError = discovery.error ?? "未找到 Muse 额度接口（Muse 可能已更新），暂未读取到额度";
    }
  }

  // 3) Identity: only when the quota read succeeded (or we still know nothing).
  if (!sessionExpired && opts?.fetchIdentity !== false && (!identity.name && !identity.email)) {
    const me = await fetchMuseIdentityFromMe(transport, auth);
    if (me.status === 200 && me.identity) {
      identity = mergeIdentity(identity, me.identity);
    }
  }

  if (quota) {
    const merged: MuseQuotaSnapshot = {
      ...quota,
      readAt,
      error: null,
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
        error: lastError || "登录已失效，请重新登录",
        sessionExpired: true,
      },
    };
  }

  return {
    ok: false,
    identity: Object.keys(identity).length ? identity : undefined,
    quota: { readAt: 0, error: lastError || "暂未读取到额度" },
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
  if (typeof o.error === "string" && o.error.trim()) out.error = o.error.trim().slice(0, 240);
  if (o.sessionExpired === true) out.sessionExpired = true;
  return out;
}
