// v0.9.6 — Local multi-account Muse.ai pool (on-device only, no server).
//
// Stores several muse.ai logins in localStorage (`muse-canvas-account-pool-v1`)
// and mirrors the ACTIVE account's credentials into the Android WebView
// CookieManager / SharedPreferences via `window.MuseAndroid` whenever the
// active account changes. When a direct-mode request fails because the current
// account ran out of video quota (or its session became invalid), `museDirect`
// marks that account `exhausted` / `invalid` and switches to the next healthy
// `standby` account, then retries the request once (each account tried at most
// once — zero infinite loops).
//
// Security notes:
//   • Credentials stay in localStorage on this device and are NEVER logged.
//   • Switching accounts clears the old muse.ai cookies before writing the new
//     account's cookies (MuseAccountPool.kt on Android), so the WebView /
//     native fetch / Noise WS always use exactly one account at a time.

import {
  MUSE_AUTO_DISCOVERY_BUDGET_MS,
  MUSE_AUTO_DISCOVERY_MAX_CHUNKS,
  MUSE_MANUAL_DISCOVERY_BUDGET_MS,
  MUSE_MANUAL_DISCOVERY_MAX_CHUNKS,
  conciseMuseQuotaError,
  hasMuseQuotaData,
  hasNativeMuseQuotaBridge,
  isMuseQuotaAvailable,
  isMuseQuotaExhausted,
  museQuotaFailureNotice,
  normalizeMuseQuotaSnapshot,
  readMuseQuotaAndIdentity,
  type MuseIdentity,
  type MuseQuotaSnapshot,
} from "./museQuota";

export const ACCOUNT_POOL_STORAGE_KEY = "muse-canvas-account-pool-v1";
export const ACCOUNT_POOL_CHANGED_EVENT = "muse-account-pool-changed";
export const ACCOUNT_POOL_NOTICE_EVENT = "muse-account-pool-notice";
/** v0.13.6: which pool account is being re-logged in (in-place update target). */
export const ACCOUNT_RELOGIN_TARGET_KEY = "muse-canvas-account-relogin-target-v1";

const AUTH_CACHE_KEY = "muse-canvas-muse-auth-v2";
const WEB_TOKEN_KEY = "muse-canvas-muse-bearer-token";
const POOL_VERSION = 1;

export type MusePoolAccountStatus = "active" | "standby" | "exhausted" | "invalid";
export type MusePoolAuthSource = "webview" | "paste";
/** v0.13.7: why an account is disabled (only quota_full auto-wakes). */
export type MusePoolDisabledReason = "quota_full" | "manual";

export type MusePoolProfile = {
  name?: string;
  email?: string;
  avatarUrl?: string;
  /** Muse user id (when the login sheet / /api/me provided it). */
  id?: string;
  /** v0.13.7: handle / username when Muse returns one. */
  username?: string;
};

export type MusePoolAccount = {
  id: string;
  label: string;
  email?: string;
  userId?: string;
  /** Raw `Cookie` header for muse.ai (never logged). */
  cookieHeader: string;
  token?: string;
  authSource: MusePoolAuthSource;
  status: MusePoolAccountStatus;
  exhaustedReason?: string;
  exhaustedAt?: number;
  lastUsedAt?: number;
  createdAt: number;
  /** Extra profile metadata mirrored to native prefs on switch. */
  spaceAccess?: boolean;
  profile?: MusePoolProfile;
  /** v0.9.8: auto-read real display name from Muse (shown as subtitle if renamed). */
  displayName?: string;
  /** v0.9.8: true when the user manually renamed the label (never auto-overwritten). */
  customLabel?: boolean;
  /** v0.9.8: live quota snapshot read via Muse `fetchSubscriptionAction`. */
  quota?: MuseQuotaSnapshot;
  /** v0.13.7: most recently added account → bouncy NEW pill until renamed / replaced. */
  isNew?: boolean;
  /** v0.13.7: one-tap disabled (rotation skips it; quota_full auto-wakes on recovery). */
  disabled?: boolean;
  disabledReason?: MusePoolDisabledReason;
  disabledAt?: number;
};

export type MuseAccountPool = {
  version: number;
  accounts: MusePoolAccount[];
  activeId: string | null;
  autoSwitchOnQuota: boolean;
};

export type MusePoolNativeSnapshot = {
  cookieHeader: string;
  token: string;
  loggedIn: boolean;
  hasSessionCookies?: boolean;
  spaceAccess?: boolean;
  spaceSlug?: string;
  profile?: MusePoolProfile;
  updatedAt?: number;
};

type NativePoolBridge = {
  getMuseAccountSnapshot?: () => string | Promise<string>;
  applyMuseAccount?: (json: string) => string | Promise<string>;
  clearMuseAccount?: () => string | Promise<string>;
  openMuseLoginForPool?: () => void;
  /** v0.13.6: open the Muse login sheet tagged with the pool account to update in place. */
  openMuseReloginForPool?: (accountId: string) => void;
  /** v0.14.3: pass the expected email hint to the native login sheet (prefill + capture). */
  setMuseReloginHint?: (accountId: string, expectedEmail: string) => void;
  /** v0.14.3: restore the pre-relogin native session backup (on email mismatch). */
  restoreMusePoolBackup?: () => string | Promise<string>;
  /** v0.14.3: drop the relogin backup after a verified matching login. */
  consumeMusePoolBackup?: () => string | Promise<string>;
  /** v0.14.3: clear all native muse.ai cookies / saved profile / token. */
  clearAllMuseAccounts?: () => string | Promise<string>;
  showToast?: (msg: string) => void;
};

export type MuseReloginTarget = {
  accountId: string;
  wasActive: boolean;
  startedAt: number;
  /** v0.14.3: strict email lock — a different email must never overwrite this account. */
  expectedEmail?: string;
};

export type ActiveAccountChangeInfo = {
  id: string | null;
  label: string;
  previousId?: string | null;
  previousLabel?: string;
  reason: "switch" | "fresh-login" | "paste" | "sync" | "delete" | "failover" | "relogin";
};

// ---------------------------------------------------------------- storage

function safeStorage(): Storage | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage;
  } catch {
    return null;
  }
}

function newAccountId(): string {
  const rand = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, "0");
  return `acct-${Date.now().toString(36)}-${rand.slice(0, 6)}`;
}

function optionalString(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function normalizeProfile(v: unknown): MusePoolProfile | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const out: MusePoolProfile = {};
  if (typeof o.name === "string" && o.name.trim()) out.name = o.name.trim().slice(0, 80);
  if (typeof o.email === "string" && o.email.trim()) out.email = o.email.trim().slice(0, 120);
  if (typeof o.avatarUrl === "string" && o.avatarUrl.trim()) out.avatarUrl = o.avatarUrl.trim();
  if (typeof o.id === "string" && o.id.trim()) out.id = o.id.trim().slice(0, 80);
  if (typeof o.username === "string" && o.username.trim()) out.username = o.username.trim().slice(0, 80);
  return Object.keys(out).length ? out : undefined;
}

function inferCustomLabel(
  label: string | undefined,
  displayName?: string,
  email?: string,
  profileName?: string,
): boolean {
  if (!label) return false;
  if (/^账号\s*\d+$/.test(label)) return false;
  if (/^Muse\s*账号$/.test(label) || label === "Muse账号") return false;
  if (/^ID\s+\S+$/.test(label)) return false;
  if (email) {
    const low = email.toLowerCase();
    if (label.toLowerCase() === low || label.toLowerCase() === low.split("@")[0]) return false;
  }
  if (displayName && label === displayName) return false;
  if (profileName && label === profileName) return false;
  return true;
}

function normalizePool(raw: unknown): MuseAccountPool {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const rawAccounts = Array.isArray(o.accounts) ? o.accounts : [];
  const accounts: MusePoolAccount[] = [];
  const seenIds = new Set<string>();
  for (const item of rawAccounts) {
    if (!item || typeof item !== "object") continue;
    const a = item as Record<string, unknown>;
    let id = optionalString(a.id) ?? newAccountId();
    if (seenIds.has(id)) id = newAccountId();
    seenIds.add(id);
    const statusRaw = optionalString(a.status);
    const status: MusePoolAccountStatus =
      statusRaw === "active" || statusRaw === "standby" || statusRaw === "exhausted" || statusRaw === "invalid"
        ? statusRaw
        : "standby";
    const profile = normalizeProfile(a.profile);
    const email = optionalString(a.email)?.slice(0, 120) ?? profile?.email;
    const userId = optionalString(a.userId)?.slice(0, 80) ?? profile?.id;
    const displayName = optionalString(a.displayName)?.slice(0, 80) ?? profile?.name;
    const rawLabel = optionalString(a.label)?.slice(0, 60) ?? "";
    // Legacy auto labels (账号 1/2/3, ID ..., Muse账号) are ignored → show email.
    const generic = /^账号\s*\d+$/.test(rawLabel) || /^Muse\s*账号$/.test(rawLabel) || rawLabel === "Muse账号" || /^ID\s+\S+$/.test(rawLabel);
    const labelRaw = generic ? (email ?? "") : rawLabel;
    const customLabel =
      (typeof a.customLabel === "boolean"
        ? a.customLabel
        : inferCustomLabel(labelRaw, displayName, email, profile?.name)) && !generic;
    const quota = normalizeMuseQuotaSnapshot(a.quota);
    const disabled = a.disabled === true ? true : undefined;
    const disabledReason: MusePoolDisabledReason | undefined = disabled
      ? a.disabledReason === "quota_full"
        ? "quota_full"
        : "manual"
      : undefined;
    const disabledAt = disabled && typeof a.disabledAt === "number" ? a.disabledAt : undefined;
    accounts.push({
      id,
      label: labelRaw,
      email,
      userId,
      cookieHeader: typeof a.cookieHeader === "string" ? a.cookieHeader : "",
      token: optionalString(a.token),
      authSource: a.authSource === "paste" ? "paste" : "webview",
      status,
      exhaustedReason: optionalString(a.exhaustedReason)?.slice(0, 300),
      exhaustedAt: typeof a.exhaustedAt === "number" ? a.exhaustedAt : undefined,
      lastUsedAt: typeof a.lastUsedAt === "number" ? a.lastUsedAt : undefined,
      createdAt: typeof a.createdAt === "number" ? a.createdAt : Date.now(),
      spaceAccess: a.spaceAccess === true ? true : undefined,
      profile,
      displayName,
      customLabel,
      quota,
      isNew: a.isNew === true ? true : undefined,
      disabled,
      disabledReason,
      disabledAt,
    });
  }
  // v0.13.7: only ONE account may carry the NEW badge (the most recently added).
  const newOnes = accounts.filter((a) => a.isNew === true);
  if (newOnes.length > 1) {
    const keep = newOnes.reduce((a, b) => ((b.createdAt ?? 0) >= (a.createdAt ?? 0) ? b : a));
    for (const a of newOnes) if (a.id !== keep.id) delete a.isNew;
  }
  let activeId = optionalString(o.activeId) ?? null;
  const actives = accounts.filter((a) => a.status === "active");
  if (activeId && !actives.some((a) => a.id === activeId)) {
    activeId = actives[0]?.id ?? null;
  }
  if (!activeId && actives.length > 0) activeId = actives[0]?.id ?? null;
  for (const a of accounts) {
    if (a.status === "active" && a.id !== activeId) a.status = "standby";
  }
  if (activeId) {
    const cur = accounts.find((a) => a.id === activeId);
    if (cur && cur.status !== "active") cur.status = "active";
  }
  return {
    version: POOL_VERSION,
    accounts,
    activeId,
    // Default ON per v0.9.6 spec.
    autoSwitchOnQuota: o.autoSwitchOnQuota !== false,
  };
}

function readRawPool(): MuseAccountPool | null {
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACCOUNT_POOL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    return normalizePool(parsed);
  } catch {
    return null;
  }
}

function writePool(pool: MuseAccountPool): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(
      ACCOUNT_POOL_STORAGE_KEY,
      JSON.stringify({
        version: POOL_VERSION,
        accounts: pool.accounts,
        activeId: pool.activeId,
        autoSwitchOnQuota: pool.autoSwitchOnQuota,
      }),
    );
  } catch {
    /* storage unavailable: pool stays in memory only for this call */
  }
}

// ---------------------------------------------------------- native bridge

function nativeBridge(): NativePoolBridge | null {
  try {
    if (typeof window === "undefined") return null;
    const b = (window.MuseAndroid ?? window.MuseDesktop) as unknown as NativePoolBridge | undefined;
    return b ?? null;
  } catch {
    return null;
  }
}

function parseSnapshot(raw: unknown): MusePoolNativeSnapshot | null {
  if (!raw) return null;
  try {
    const o = (typeof raw === "string" ? JSON.parse(raw) : raw) as Record<string, unknown>;
    if (!o || typeof o !== "object") return null;
    return {
      cookieHeader: typeof o.cookieHeader === "string" ? o.cookieHeader : "",
      token: typeof o.token === "string" ? o.token.trim() : "",
      loggedIn: Boolean(o.loggedIn),
      hasSessionCookies: Boolean(o.hasSessionCookies),
      spaceAccess: Boolean(o.spaceAccess),
      spaceSlug: optionalString(o.spaceSlug),
      profile: normalizeProfile(o.profile),
      updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : undefined,
    };
  } catch {
    return null;
  }
}

export function readNativeSnapshotSync(): MusePoolNativeSnapshot | null {
  const bridge = nativeBridge();
  if (!bridge?.getMuseAccountSnapshot) return null;
  try {
    const raw = bridge.getMuseAccountSnapshot();
    if (raw && typeof (raw as unknown as Promise<unknown>).then === "function") return null;
    return parseSnapshot(raw);
  } catch {
    return null;
  }
}

export async function readNativeSnapshot(): Promise<MusePoolNativeSnapshot | null> {
  const bridge = nativeBridge();
  if (!bridge?.getMuseAccountSnapshot) return null;
  try {
    return parseSnapshot(await bridge.getMuseAccountSnapshot());
  } catch {
    return null;
  }
}

function readLegacyAuthCache(): { loggedIn?: boolean; spaceAccess?: boolean; profile?: MusePoolProfile } | null {
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(AUTH_CACHE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== "object") return null;
    return {
      loggedIn: Boolean(o.loggedIn),
      spaceAccess: Boolean(o.spaceAccess),
      profile: normalizeProfile(o.profile),
    };
  } catch {
    return null;
  }
}

function readLegacySnapshot(): MusePoolNativeSnapshot | null {
  const storage = safeStorage();
  const cache = readLegacyAuthCache();
  let token = "";
  try {
    token = (storage?.getItem(WEB_TOKEN_KEY) ?? "").trim();
  } catch {
    token = "";
  }
  const profile = cache?.profile;
  const loggedIn = Boolean(cache?.loggedIn);
  if (!loggedIn && !token && !profile?.name && !profile?.email) return null;
  return {
    cookieHeader: "",
    token,
    loggedIn,
    spaceAccess: Boolean(cache?.spaceAccess),
    profile,
  };
}

function looksLikeAuthCookieHeader(cookieHeader: string): boolean {
  if (!cookieHeader) return false;
  return cookieHeader.split(";").some((piece) => {
    const name = piece.trim().split("=")[0]?.trim().toLowerCase() ?? "";
    return (
      name === "c_user" ||
      name === "xs" ||
      name === "uid" ||
      name === "user_id" ||
      name.includes("session") ||
      name.includes("token") ||
      name.includes("auth") ||
      name === "hatch_session" ||
      name.startsWith("__host-") ||
      name.startsWith("__secure-")
    );
  });
}

// ------------------------------------------------------------- listeners

const poolListeners = new Set<(pool: MuseAccountPool) => void>();
const noticeListeners = new Set<(message: string) => void>();
const activeChangeListeners = new Set<(info: ActiveAccountChangeInfo) => void>();

// v0.14.3: relogin email mismatch notifications (UI shows a 1-tap retry).
export type ReloginMismatchInfo = {
  accountId: string;
  expectedEmail: string;
  actualEmail: string;
  notice: string;
};
const reloginMismatchListeners = new Set<(info: ReloginMismatchInfo) => void>();

export function subscribeReloginMismatch(fn: (info: ReloginMismatchInfo) => void): () => void {
  reloginMismatchListeners.add(fn);
  return () => reloginMismatchListeners.delete(fn);
}

function emitReloginMismatch(info: ReloginMismatchInfo): void {
  for (const fn of reloginMismatchListeners) {
    try {
      fn(info);
    } catch {
      /* ignore listener error */
    }
  }
}

export function subscribeAccountPool(fn: (pool: MuseAccountPool) => void): () => void {
  poolListeners.add(fn);
  return () => poolListeners.delete(fn);
}

export function subscribePoolNotice(fn: (message: string) => void): () => void {
  noticeListeners.add(fn);
  return () => noticeListeners.delete(fn);
}

/** Fired whenever the active account changes (switch / failover / delete / fresh login / paste). */
export function onActiveAccountChanged(fn: (info: ActiveAccountChangeInfo) => void): () => void {
  activeChangeListeners.add(fn);
  return () => activeChangeListeners.delete(fn);
}

function emitPoolChanged(pool: MuseAccountPool): void {
  for (const fn of poolListeners) {
    try {
      fn(normalizePool(pool));
    } catch {
      /* listener errors never break the pool */
    }
  }
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(ACCOUNT_POOL_CHANGED_EVENT, { detail: pool }));
    }
  } catch {
    /* CustomEvent unavailable */
  }
}

function notifyActiveChanged(info: ActiveAccountChangeInfo): void {
  for (const fn of activeChangeListeners) {
    try {
      fn(info);
    } catch {
      /* ignore */
    }
  }
}

/**
 * User-facing toast/banner: used by the automatic failover engine. Shows an
 * Android native Toast when available and also broadcasts on window so the
 * Home Page can render a banner on Web / Windows.
 */
export function emitPoolNotice(message: string): void {
  for (const fn of noticeListeners) {
    try {
      fn(message);
    } catch {
      /* ignore */
    }
  }
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(ACCOUNT_POOL_NOTICE_EVENT, { detail: { message, at: Date.now() } }));
    }
  } catch {
    /* ignore */
  }
  try {
    nativeBridge()?.showToast?.(message);
  } catch {
    /* native toast optional */
  }
}

// ---------------------------------------------------------- account helpers

// v0.14.3: the account title is ALWAYS the real login email. Legacy generic
// "账号 1/2/3" labels are ignored everywhere and replaced by the email (or a
// clean 「待读取邮箱」 placeholder while the email is genuinely unknown).
export function isGenericAccountLabel(label?: string | null): boolean {
  const s = String(label ?? "").trim();
  if (!s) return true;
  if (/^账号\s*\d+$/.test(s)) return true;
  if (/^ID\s+\S+$/.test(s)) return true;
  if (/^Muse\s*账号$/.test(s) || s === "Muse账号") return true;
  return false;
}

export function accountEmail(acc: Pick<MusePoolAccount, "email" | "profile">): string {
  return optionalString(acc.email) ?? optionalString(acc.profile?.email) ?? "";
}

export const ACCOUNT_EMAIL_PLACEHOLDER = "待读取邮箱";

/** Primary UI title for an account: real email (with optional custom rename prefix), never 账号 N. */
export function accountDisplayLabel(acc: MusePoolAccount): string {
  const email = accountEmail(acc);
  const custom = Boolean(acc.customLabel) && !isGenericAccountLabel(acc.label);
  if (email) {
    if (custom && acc.label.trim().toLowerCase() !== email.toLowerCase()) {
      return `${acc.label.trim()} · ${email}`;
    }
    return email;
  }
  if (custom) return acc.label.trim();
  return ACCOUNT_EMAIL_PLACEHOLDER;
}

function makeAutoLabel(_pool: MuseAccountPool, profile: MusePoolProfile | undefined, email: string | undefined, _userId: string | undefined): string {
  const emailVal = optionalString(email) || optionalString(profile?.email) || "";
  // No email yet → leave the label empty (UI shows 待读取邮箱); never 账号 N.
  return emailVal.slice(0, 120);
}

function accountFromSnapshot(
  pool: MuseAccountPool,
  snap: MusePoolNativeSnapshot,
  authSource: MusePoolAuthSource,
): MusePoolAccount {
  const profile = snap.profile ? { ...snap.profile } : undefined;
  const email = optionalString(snap.profile?.email);
  const userId = optionalString(snap.profile?.id);
  const now = Date.now();
  return {
    id: newAccountId(),
    label: makeAutoLabel(pool, profile, email, userId),
    email,
    userId,
    cookieHeader: snap.cookieHeader || "",
    token: optionalString(snap.token),
    authSource,
    status: "active",
    createdAt: now,
    lastUsedAt: now,
    spaceAccess: snap.spaceAccess === true ? true : undefined,
    profile,
    displayName: optionalString(profile?.name),
    customLabel: false,
  };
}

function parseCookieHeaderMap(header: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const piece of String(header ?? "").split(";")) {
    const trimmed = piece.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    if (name) map.set(name, trimmed.slice(eq + 1).trim());
  }
  return map;
}

/** Stable auth-cookie names only (never weak shared cookies like datr). */
const AUTH_COOKIE_NAMES = [
  "hatch_sess",
  "hatch_gw",
  "c_user",
  "xs",
  "session",
  "session_id",
  "sid",
  "uid",
  "user_id",
];

export function museAuthCookieFingerprint(header: string): string {
  const map = parseCookieHeaderMap(header);
  for (const name of AUTH_COOKIE_NAMES) {
    const v = map.get(name);
    if (v && v.length >= 4) return `${name}=${v}`;
  }
  return "";
}

export type MuseIdentityCandidate = {
  userId?: string;
  email?: string;
  username?: string;
  cookieHeader?: string;
  token?: string;
  name?: string;
};

/** v0.13.7: compare real identity keys (userId / email / handle / auth cookie). */
export function isSameMuseIdentity(a: MusePoolAccount, cand: MuseIdentityCandidate): boolean {
  const email = optionalString(cand.email)?.toLowerCase();
  const userId = optionalString(cand.userId);
  const username = optionalString(cand.username)?.toLowerCase();
  if (a.userId && userId && a.userId === userId) return true;
  const aEmail = optionalString(a.email ?? a.profile?.email)?.toLowerCase();
  if (aEmail && email && aEmail === email) return true;
  const aUser = optionalString(a.profile?.username)?.toLowerCase();
  if (username && aUser && aUser === username) return true;
  if (cand.token && a.token && a.token === cand.token) return true;
  if (cand.cookieHeader && a.cookieHeader) {
    if (a.cookieHeader.trim() === cand.cookieHeader.trim()) return true;
    const fa = museAuthCookieFingerprint(a.cookieHeader);
    const fb = museAuthCookieFingerprint(cand.cookieHeader);
    if (fa && fb && fa === fb) return true;
  }
  return false;
}

function sameAccount(a: MusePoolAccount, snap: MusePoolNativeSnapshot, email?: string, userId?: string): boolean {
  return isSameMuseIdentity(a, {
    userId: optionalString(snap.profile?.id) ?? userId,
    email: optionalString(snap.profile?.email) ?? email,
    username: optionalString(snap.profile?.username),
    cookieHeader: snap.cookieHeader,
    token: snap.token,
  });
}

/**
 * v0.13.7: duplicate login detection — find the pool account that already
 * matches this real identity (userId / email lowercase / handle / auth cookie
 * fingerprint). Used to update in place instead of adding a duplicate entry.
 */
export function findDuplicateAccount(
  pool: MuseAccountPool,
  cand: MuseIdentityCandidate,
  excludeId?: string,
): MusePoolAccount | null {
  return pool.accounts.find((a) => a.id !== excludeId && isSameMuseIdentity(a, cand)) ?? null;
}

/** True when the user gave this account a custom name (never auto-overwrite). */
export function isCustomAccountLabel(acc: Pick<MusePoolAccount, "label" | "customLabel">): boolean {
  return acc.customLabel === true;
}

/**
 * Merge auto-read Muse identity (name / email / id / avatar) into an account.
 * When the account was NOT manually renamed, its label follows the real
 * display name (prefer name, fall back to email local part). A manually
 * renamed account keeps its label; the real identity is shown as subtitle.
 */
export function applyIdentityToAccount(acc: MusePoolAccount, identity?: MuseIdentity | null): boolean {
  if (!identity) return false;
  let changed = false;
  const profile: MusePoolProfile = { ...(acc.profile ?? {}) };
  if (identity.name) {
    const name = identity.name.trim().slice(0, 80);
    if (name && acc.displayName !== name) {
      acc.displayName = name;
      changed = true;
    }
    if (name && profile.name !== name) {
      profile.name = name;
      changed = true;
    }
  }
  if (identity.email) {
    const email = identity.email.trim().slice(0, 120);
    if (email && acc.email !== email) {
      acc.email = email;
      changed = true;
    }
    if (email && profile.email !== email) {
      profile.email = email;
      changed = true;
    }
  }
  if (identity.id) {
    const id = identity.id.trim().slice(0, 80);
    if (id && acc.userId !== id) {
      acc.userId = id;
      changed = true;
    }
    if (id && profile.id !== id) {
      profile.id = id;
      changed = true;
    }
  }
  if (identity.username) {
    const uname = identity.username.trim().slice(0, 80);
    if (uname && profile.username !== uname) {
      profile.username = uname;
      changed = true;
    }
  }
  if (identity.avatarUrl && profile.avatarUrl !== identity.avatarUrl) {
    profile.avatarUrl = identity.avatarUrl;
    changed = true;
  }
  if (Object.keys(profile).length > 0) acc.profile = profile;
  if (!acc.customLabel) {
    // v0.14.3: auto label = the real email only (never display name / 账号 N).
    const emailVal = identity.email ?? accountEmail(acc);
    const clean = String(emailVal ?? "").trim().slice(0, 120);
    if (clean !== acc.label) {
      acc.label = clean;
      changed = true;
    }
  }
  return changed;
}

/**
 * Insert or update an account from a native session snapshot. With
 * `activate !== false` the account becomes the single active account and any
 * previously active account becomes `standby` (its credentials stay intact).
 */
function upsertAccountFromSnapshot(
  pool: MuseAccountPool,
  snap: MusePoolNativeSnapshot,
  authSource: MusePoolAuthSource,
  opts?: { activate?: boolean; label?: string; markNew?: boolean },
): MusePoolAccount {
  const activate = opts?.activate !== false;
  const existing = pool.accounts.find((a) => sameAccount(a, snap));
  let target: MusePoolAccount;
  if (existing) {
    target = existing;
    if (snap.cookieHeader) target.cookieHeader = snap.cookieHeader;
    if (snap.token) target.token = snap.token;
    // v0.13.7: re-login / duplicate detection updates THIS account in place:
    // clear invalid/exhausted state and its stale quota error (never stamp NEW,
    // never reorder, never rename a custom label).
    if (snap.cookieHeader || snap.token) {
      if (target.status === "invalid" || target.status === "exhausted") {
        target.status = "standby";
        delete target.exhaustedReason;
        delete target.exhaustedAt;
      }
      if (target.disabled && target.disabledReason === "manual") {
        delete target.disabled;
        delete target.disabledReason;
        delete target.disabledAt;
      }
      if (target.quota) {
        const cleaned: MuseQuotaSnapshot = { ...target.quota };
        delete cleaned.error;
        delete cleaned.errorDetail;
        delete cleaned.sessionExpired;
        target.quota = hasMuseQuotaData(cleaned) ? cleaned : undefined;
      }
    }
    const email = optionalString(snap.profile?.email);
    const userId = optionalString(snap.profile?.id);
    const name = optionalString(snap.profile?.name);
    if (email) target.email = email;
    if (userId) target.userId = userId;
    if (snap.profile) target.profile = { ...target.profile, ...snap.profile };
    applyIdentityToAccount(target, {
      name,
      email,
      id: userId,
      avatarUrl: optionalString(snap.profile?.avatarUrl),
    });
    if (snap.spaceAccess !== undefined) target.spaceAccess = snap.spaceAccess === true ? true : undefined;
    if (opts?.label && opts.label.trim()) {
      const rawLabel = opts.label.trim().slice(0, 60);
      if (isGenericAccountLabel(rawLabel)) {
        target.label = accountEmail(target);
        target.customLabel = false;
      } else {
        target.label = rawLabel;
        target.customLabel = true;
      }
    } else if (!target.customLabel) {
      target.label = accountEmail(target);
    }
    if (activate && target.id !== pool.activeId) target.authSource = authSource;
  } else {
    target = accountFromSnapshot(pool, snap, authSource);
    if (opts?.label && opts.label.trim()) {
      const rawLabel = opts.label.trim().slice(0, 60);
      if (isGenericAccountLabel(rawLabel)) {
        target.label = accountEmail(target);
        target.customLabel = false;
      } else {
        target.label = rawLabel;
        target.customLabel = true;
      }
    }
    if (opts?.markNew) {
      for (const a of pool.accounts) delete a.isNew;
      target.isNew = true;
    }
    pool.accounts.push(target);
  }
  if (activate) {
    for (const a of pool.accounts) {
      if (a.id !== target.id && a.status === "active") a.status = "standby";
    }
    target.status = "active";
    delete target.exhaustedReason;
    delete target.exhaustedAt;
    target.lastUsedAt = Date.now();
    pool.activeId = target.id;
  } else if (!pool.activeId) {
    target.status = "active";
    pool.activeId = target.id;
  } else if (target.status === "active" && target.id !== pool.activeId) {
    target.status = "standby";
  }
  return target;
}

/** Push the active account's credentials into the Android CookieManager / prefs. */
export function syncActiveAccountToNative(pool?: MuseAccountPool): boolean {
  const p = pool ?? readAccountPool();
  const bridge = nativeBridge();
  if (!bridge) return false;
  try {
    const active = p.accounts.find((a) => a.id === p.activeId) ?? null;
    if (active) {
      if (typeof bridge.applyMuseAccount !== "function") return false;
      const payload = {
        id: active.id,
        label: accountDisplayLabel(active),
        email: accountEmail(active) || undefined,
        userId: active.userId ?? active.profile?.id,
        cookieHeader: active.cookieHeader,
        token: active.token ?? "",
        loggedIn: Boolean(active.cookieHeader || active.token),
        spaceAccess: active.spaceAccess === true,
        profile: {
          name: active.profile?.name ?? accountDisplayLabel(active),
          email: accountEmail(active) || undefined,
          avatarUrl: active.profile?.avatarUrl,
          id: active.userId ?? active.profile?.id,
        },
      };
      const r = bridge.applyMuseAccount(JSON.stringify(payload));
      if (r && typeof (r as unknown as Promise<unknown>).then === "function") {
        (r as unknown as Promise<unknown>).catch(() => undefined);
      }
      return true;
    }
    if (typeof bridge.clearMuseAccount === "function") {
      const r = bridge.clearMuseAccount();
      if (r && typeof (r as unknown as Promise<unknown>).then === "function") {
        (r as unknown as Promise<unknown>).catch(() => undefined);
      }
      return true;
    }
  } catch {
    /* native sync failure never crashes the UI */
  }
  return false;
}

// ---------------------------------------------------------- public API

/**
 * Load the account pool. On first load (no pool key yet) the existing single
 * logged-in Muse.ai session is migrated into the pool as the active account
 * so current users never lose their session.
 */
export function ensureAccountPoolMigrated(opts?: { snapshot?: MusePoolNativeSnapshot | null }): MuseAccountPool {
  const existing = readRawPool();
  if (existing) return existing;
  const pool: MuseAccountPool = {
    version: POOL_VERSION,
    accounts: [],
    activeId: null,
    autoSwitchOnQuota: true,
  };
  const snap = opts?.snapshot ?? readNativeSnapshotSync() ?? readLegacySnapshot();
  const legacy = readLegacyAuthCache();
  const hasCred = Boolean(snap?.cookieHeader || snap?.token);
  const isLoggedIn = Boolean(snap?.loggedIn || (legacy?.loggedIn && (hasCred || looksLikeAuthCookieHeader(snap?.cookieHeader ?? ""))));
  if (snap && (isLoggedIn || (snap.cookieHeader && looksLikeAuthCookieHeader(snap.cookieHeader) && legacy?.loggedIn))) {
    const acc = accountFromSnapshot(pool, snap, snap.cookieHeader ? "webview" : "paste");
    pool.accounts.push(acc);
    pool.activeId = acc.id;
  }
  writePool(pool);
  return pool;
}

export function readAccountPool(): MuseAccountPool {
  return ensureAccountPoolMigrated();
}

export function getActiveAccount(pool?: MuseAccountPool): MusePoolAccount | null {
  const p = pool ?? ensureAccountPoolMigrated();
  return p.accounts.find((a) => a.id === p.activeId) ?? null;
}

export function getPoolSummary(pool?: MuseAccountPool): {
  total: number;
  available: number;
  activeId: string | null;
  activeLabel: string;
  exhausted: number;
  invalid: number;
  disabled: number;
  autoSwitchOnQuota: boolean;
} {
  const p = pool ?? ensureAccountPoolMigrated();
  const active = p.accounts.find((a) => a.id === p.activeId) ?? null;
  // v0.13.7: disabled accounts are never counted as available for rotation.
  const available = p.accounts.filter(
    (a) => !a.disabled && (a.status === "active" || a.status === "standby"),
  ).length;
  return {
    total: p.accounts.length,
    available,
    activeId: active?.id ?? null,
    activeLabel: active ? accountDisplayLabel(active) : "",
    exhausted: p.accounts.filter((a) => a.status === "exhausted").length,
    invalid: p.accounts.filter((a) => a.status === "invalid").length,
    disabled: p.accounts.filter((a) => a.disabled === true).length,
    autoSwitchOnQuota: p.autoSwitchOnQuota,
  };
}

/**
 * v0.14.3: one-tap clear ALL accounts. Wipes every saved account, clears the
 * active native muse.ai session/cookies/token, removes pending relogin state
 * and cached auth entries. Caller MUST confirm with the user first.
 */
export function clearAllAccounts(): { ok: boolean; removed: number } {
  const pool = ensureAccountPoolMigrated();
  const removed = pool.accounts.length;
  const next: MuseAccountPool = {
    version: pool.version,
    accounts: [],
    activeId: null,
    autoSwitchOnQuota: pool.autoSwitchOnQuota,
  };
  writePool(next);
  clearPendingReloginTarget();
  const storage = safeStorage();
  if (storage) {
    try {
      storage.removeItem(AUTH_CACHE_KEY);
      storage.removeItem(WEB_TOKEN_KEY);
    } catch {
      /* ignore */
    }
  }
  const bridge = nativeBridge();
  try {
    if (bridge && typeof bridge.clearAllMuseAccounts === "function") {
      const r = bridge.clearAllMuseAccounts();
      if (r && typeof (r as unknown as Promise<unknown>).then === "function") {
        (r as unknown as Promise<unknown>).catch(() => undefined);
      }
    } else if (bridge && typeof bridge.clearMuseAccount === "function") {
      const r = bridge.clearMuseAccount();
      if (r && typeof (r as unknown as Promise<unknown>).then === "function") {
        (r as unknown as Promise<unknown>).catch(() => undefined);
      }
    }
  } catch {
    /* native cleanup is best-effort */
  }
  emitPoolChanged(next);
  emitPoolNotice(removed > 0 ? `已清空全部 ${removed} 个账号，需要重新登录` : "账号池已经是空的");
  return { ok: true, removed };
}

export function addAccountToPool(
  input: {
    label?: string;
    email?: string;
    userId?: string;
    cookieHeader: string;
    token?: string;
    authSource?: MusePoolAuthSource;
    profile?: MusePoolProfile;
    spaceAccess?: boolean;
  },
  opts?: { activate?: boolean },
): MusePoolAccount {
  const pool = ensureAccountPoolMigrated();
  const snap: MusePoolNativeSnapshot = {
    cookieHeader: input.cookieHeader ?? "",
    token: input.token ?? "",
    loggedIn: true,
    spaceAccess: input.spaceAccess,
    profile: {
      ...(input.profile ?? {}),
      email: input.email ?? input.profile?.email,
      id: input.userId ?? input.profile?.id,
    },
  };
  const activate = opts?.activate !== false;
  const prev = pool.accounts.find((a) => a.id === pool.activeId) ?? null;
  const acc = upsertAccountFromSnapshot(pool, snap, input.authSource ?? "paste", {
    activate,
    label: input.label,
  });
  if (input.email) acc.email = input.email;
  if (input.userId) acc.userId = input.userId;
  writePool(pool);
  if (activate) {
    syncActiveAccountToNative(pool);
    if (!prev || prev.id !== acc.id) {
      notifyActiveChanged({
        id: acc.id,
        label: acc.label,
        previousId: prev?.id,
        previousLabel: prev?.label,
        reason: "paste",
      });
    }
  }
  emitPoolChanged(pool);
  return acc;
}

export function switchActiveAccount(id: string, opts?: { silent?: boolean }): boolean {
  const pool = ensureAccountPoolMigrated();
  const target = pool.accounts.find((a) => a.id === id);
  if (!target) return false;
  const prev = pool.accounts.find((a) => a.id === pool.activeId) ?? null;
  if (prev && prev.id === target.id) {
    target.status = "active";
    writePool(pool);
    return true;
  }
  if (prev && prev.status === "active") prev.status = "standby";
  target.status = "active";
  delete target.exhaustedReason;
  delete target.exhaustedAt;
  // v0.13.7: an explicit 「切换」 always clears a disabled flag.
  if (target.disabled) {
    delete target.disabled;
    delete target.disabledReason;
    delete target.disabledAt;
  }
  target.lastUsedAt = Date.now();
  pool.activeId = target.id;
  writePool(pool);
  syncActiveAccountToNative(pool);
  if (!opts?.silent) {
    emitPoolChanged(pool);
    notifyActiveChanged({
      id: target.id,
      label: target.label,
      previousId: prev?.id,
      previousLabel: prev?.label,
      reason: "switch",
    });
  }
  autoRefreshQuotaIfStale(target.id);
  return true;
}

export function markAccountStatus(
  id: string,
  status: "exhausted" | "invalid",
  reason?: string,
): MuseAccountPool {
  const pool = ensureAccountPoolMigrated();
  const acc = pool.accounts.find((a) => a.id === id);
  if (!acc) return pool;
  acc.status = status;
  acc.exhaustedReason = reason ? reason.replace(/\s+/g, " ").trim().slice(0, 300) : undefined;
  acc.exhaustedAt = Date.now();
  if (pool.activeId === id) pool.activeId = null;
  writePool(pool);
  emitPoolChanged(pool);
  return pool;
}

/** 「恢复可用」: an exhausted / invalid account goes back to `standby`. */
export function resetAccountToStandby(id: string): boolean {
  const pool = ensureAccountPoolMigrated();
  const acc = pool.accounts.find((a) => a.id === id);
  if (!acc) return false;
  acc.status = "standby";
  delete acc.exhaustedReason;
  delete acc.exhaustedAt;
  writePool(pool);
  emitPoolChanged(pool);
  return true;
}

export function renameAccount(id: string, label: string): boolean {
  const pool = ensureAccountPoolMigrated();
  const acc = pool.accounts.find((a) => a.id === id);
  if (!acc) return false;
  const next = label.trim().slice(0, 60);
  if (!next) return false;
  // v0.14.7: fallback email entry — if she types a real email into 待读取邮箱 /
  // 改名, store it as the account's login email (not just a custom note).
  if (/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(next)) {
    const email = next.toLowerCase();
    acc.email = email;
    acc.label = email;
    acc.customLabel = false;
    acc.profile = { ...(acc.profile ?? {}), email };
    delete acc.isNew;
    writePool(pool);
    emitPoolChanged(pool);
    return true;
  }
  acc.label = next;
  acc.customLabel = true;
  // v0.13.7: renaming the newly added account clears its NEW badge.
  delete acc.isNew;
  writePool(pool);
  emitPoolChanged(pool);
  return true;
}

/** v0.13.7: true when the verified quota snapshot shows the weekly quota is used up. */
export function isQuotaExhausted(q?: MuseQuotaSnapshot | null): boolean {
  return isMuseQuotaExhausted(q);
}

/**
 * v0.13.7: one-tap disable. The account is skipped by rotation/failover; if it
 * was the active account the pool switches to the next healthy account.
 * `quota_full` accounts auto-wake when refreshAccountQuota sees quota again;
 * `manual` accounts stay disabled until the user enables them explicitly.
 */
export function disableAccount(
  id: string,
  reason: MusePoolDisabledReason = "manual",
): { ok: boolean; label?: string; switchedTo?: string } {
  const pool = ensureAccountPoolMigrated();
  const acc = pool.accounts.find((a) => a.id === id);
  if (!acc) return { ok: false };
  acc.disabled = true;
  acc.disabledReason = reason;
  acc.disabledAt = Date.now();
  let switchedTo: string | undefined;
  if (pool.activeId === id || acc.status === "active") {
    acc.status = "standby";
    pool.activeId = null;
    const next = pool.accounts.find(
      (a) =>
        a.id !== id &&
        !a.disabled &&
        a.status === "standby" &&
        !isMuseQuotaExhausted(a.quota) &&
        a.quota?.sessionExpired !== true,
    );
    if (next) {
      next.status = "active";
      delete next.exhaustedReason;
      delete next.exhaustedAt;
      next.lastUsedAt = Date.now();
      pool.activeId = next.id;
      switchedTo = next.id;
    }
    writePool(pool);
    syncActiveAccountToNative(pool);
    emitPoolChanged(pool);
    if (next) {
      notifyActiveChanged({
        id: next.id,
        label: next.label,
        previousId: acc.id,
        previousLabel: acc.label,
        reason: "failover",
      });
    }
  } else {
    writePool(pool);
    emitPoolChanged(pool);
  }
  emitPoolNotice(
    reason === "quota_full"
      ? `「${accountDisplayLabel(acc)}」额度已满，已禁用 · 额度恢复后自动唤醒`
      : `已禁用「${accountDisplayLabel(acc)}」`,
  );
  return { ok: true, label: accountDisplayLabel(acc), switchedTo };
}

/** v0.13.7: manual enable — always clears the disabled flag immediately. */
export function enableAccount(id: string): boolean {
  const pool = ensureAccountPoolMigrated();
  const acc = pool.accounts.find((a) => a.id === id);
  if (!acc) return false;
  const wasDisabled = acc.disabled === true;
  delete acc.disabled;
  delete acc.disabledReason;
  delete acc.disabledAt;
  if (!pool.activeId) {
    acc.status = "active";
    acc.lastUsedAt = Date.now();
    pool.activeId = acc.id;
    writePool(pool);
    syncActiveAccountToNative(pool);
    emitPoolChanged(pool);
    notifyActiveChanged({ id: acc.id, label: acc.label, reason: "switch" });
  } else {
    if (acc.status === "active") acc.status = "standby";
    writePool(pool);
    emitPoolChanged(pool);
  }
  if (wasDisabled) emitPoolNotice(`已启用「${accountDisplayLabel(acc)}」`);
  return true;
}

export function removeAccount(id: string): MuseAccountPool {
  const pool = ensureAccountPoolMigrated();
  const idx = pool.accounts.findIndex((a) => a.id === id);
  if (idx < 0) return pool;
  const wasActive = pool.activeId === id;
  const prev = pool.accounts[idx];
  if (!prev) return pool;
  pool.accounts.splice(idx, 1);
  if (wasActive) {
    pool.activeId = null;
    const next = pool.accounts.find((a) => a.status === "standby") ?? null;
    if (next) {
      next.status = "active";
      delete next.exhaustedReason;
      delete next.exhaustedAt;
      next.lastUsedAt = Date.now();
      pool.activeId = next.id;
    }
    writePool(pool);
    syncActiveAccountToNative(pool);
    emitPoolChanged(pool);
    if (pool.activeId) {
      const cur = pool.accounts.find((a) => a.id === pool.activeId);
      notifyActiveChanged({
        id: pool.activeId,
        label: cur?.label ?? "",
        previousId: prev.id,
        previousLabel: prev.label,
        reason: "delete",
      });
    }
  } else {
    writePool(pool);
    emitPoolChanged(pool);
  }
  return pool;
}

export function setAutoSwitchOnQuota(enabled: boolean): MuseAccountPool {
  const pool = ensureAccountPoolMigrated();
  pool.autoSwitchOnQuota = Boolean(enabled);
  writePool(pool);
  emitPoolChanged(pool);
  return pool;
}

/**
 * Sync the pool with the current native Muse session. Called after the normal
 * 「登录 Muse.ai」 flow (and on refresh) so a freshly logged-in account is
 * captured into the pool. If the native session belongs to a different
 * account than the active pool entry, that account becomes active and the
 * previous one stays in the pool as `standby`.
 */
export async function syncPoolWithNativeSession(snapIn?: MusePoolNativeSnapshot | null): Promise<MuseAccountPool> {
  const pool = ensureAccountPoolMigrated();
  const snap = snapIn ?? (await readNativeSnapshot()) ?? readLegacySnapshot();
  if (!snap) return pool;
  const hasCred = Boolean(snap.cookieHeader || snap.token);
  if (!snap.loggedIn || !hasCred) return pool;
  const active = pool.accounts.find((a) => a.id === pool.activeId) ?? null;
  const matchesActive =
    active &&
    active.cookieHeader === (snap.cookieHeader || "") &&
    (active.token ?? "") === (snap.token || "");
  if (matchesActive) {
    // Refresh metadata only — never change statuses of a healthy session.
    let changed = false;
    if (snap.profile) {
      const nextProfile = { ...active.profile, ...snap.profile };
      if (JSON.stringify(nextProfile) !== JSON.stringify(active.profile ?? null)) {
        active.profile = nextProfile;
        changed = true;
      }
      if (applyIdentityToAccount(active, {
        name: optionalString(snap.profile.name),
        email: optionalString(snap.profile.email),
        id: optionalString(snap.profile.id),
        avatarUrl: optionalString(snap.profile.avatarUrl),
      })) {
        changed = true;
      }
    }
    if (snap.spaceAccess !== undefined) {
      const nextSpace = snap.spaceAccess === true ? true : undefined;
      if (active.spaceAccess !== nextSpace) {
        active.spaceAccess = nextSpace;
        changed = true;
      }
    }
    if (changed) {
      writePool(pool);
      emitPoolChanged(pool);
    }
    autoRefreshQuotaIfStale(active.id);
    return pool;
  }
  // Different credentials than the active pool entry → a new/changed login.
  const prev = active;
  const dup = findDuplicateAccount(pool, {
    userId: optionalString(snap.profile?.id),
    email: optionalString(snap.profile?.email),
    username: optionalString(snap.profile?.username),
    cookieHeader: snap.cookieHeader,
    token: snap.token,
  });
  const acc = upsertAccountFromSnapshot(pool, snap, "webview", { activate: true, markNew: !dup });
  writePool(pool);
  syncActiveAccountToNative(pool);
  emitPoolChanged(pool);
  if (dup) {
    emitPoolNotice(`检测到「${accountDisplayLabel(acc)}」之前已登录，已自动更新凭证，未重复添加`);
  }
  if (!prev || prev.id !== acc.id) {
    notifyActiveChanged({
      id: acc.id,
      label: acc.label,
      previousId: prev?.id,
      previousLabel: prev?.label,
      reason: "sync",
    });
  }
  autoRefreshQuota(acc.id);
  return pool;
}

/**
 * 「+ 登录新账号」 (fresh session): first store the current active account's
 * credentials in the pool (and back them up natively), then the Android login
 * sheet clears muse.ai cookies and logs into a brand-new Account B. On success
 * `window.__museAccountLoginDone` calls `completePoolFreshLogin()`; on cancel
 * the native side restores the backup so the user is never logged out.
 */
export function openMuseLoginForPool(): { ok: boolean; error?: string } {
  const pool = ensureAccountPoolMigrated();
  // v0.13.6: a fresh-account login must never inherit a stale relogin target.
  clearPendingReloginTarget();
  const snap = readNativeSnapshotSync();
  if (snap && (snap.cookieHeader || snap.token)) {
    // Make sure the currently active account is saved before cookies are cleared.
    upsertAccountFromSnapshot(pool, { ...snap, loggedIn: true }, "webview", { activate: true });
    writePool(pool);
    emitPoolChanged(pool);
  }
  const bridge = nativeBridge();
  if (bridge && typeof bridge.openMuseLoginForPool === "function") {
    try {
      bridge.openMuseLoginForPool();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return {
    ok: false,
    error: "当前环境不支持一键登录新账号（安卓 App 内可用）；可以改用「粘贴 Cookie/Token 添加新号」",
  };
}

/** Called from `window.__museAccountLoginDone` after a fresh-session login succeeds. */
export async function completePoolFreshLogin(snapIn?: MusePoolNativeSnapshot | null): Promise<MuseAccountPool> {
  const pool = ensureAccountPoolMigrated();
  const snap = snapIn ?? (await readNativeSnapshot());
  if (!snap || !(snap.cookieHeader || snap.token)) {
    emitPoolChanged(pool);
    return pool;
  }
  const prev = pool.accounts.find((a) => a.id === pool.activeId) ?? null;
  // v0.13.7: duplicate login detection — same userId / email / handle / auth
  // cookie updates the existing account in place (no duplicate entry, no NEW).
  const dup = findDuplicateAccount(pool, {
    userId: optionalString(snap.profile?.id),
    email: optionalString(snap.profile?.email),
    username: optionalString(snap.profile?.username),
    cookieHeader: snap.cookieHeader,
    token: snap.token,
  });
  const acc = upsertAccountFromSnapshot(pool, { ...snap, loggedIn: true }, "webview", {
    activate: true,
    markNew: !dup,
  });
  writePool(pool);
  emitPoolChanged(pool);
  emitPoolNotice(
    dup
      ? `检测到「${accountDisplayLabel(acc)}」之前已登录，已自动更新凭证，未重复添加`
      : `已添加新账号「${accountDisplayLabel(acc)}」`,
  );
  if (!prev || prev.id !== acc.id) {
    notifyActiveChanged({
      id: acc.id,
      label: acc.label,
      previousId: prev?.id,
      previousLabel: prev?.label,
      reason: "fresh-login",
    });
  }
  autoRefreshQuota(acc.id);
  return pool;
}

/** Called when the fresh-session login sheet was cancelled and the native side restored the backup. */
export function handlePoolFreshLoginCancelled(): MuseAccountPool {
  const pool = ensureAccountPoolMigrated();
  emitPoolChanged(pool);
  return pool;
}

// ------------------------------------------------- v0.13.6 in-place relogin

function writePendingReloginTarget(target: MuseReloginTarget): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.setItem(ACCOUNT_RELOGIN_TARGET_KEY, JSON.stringify(target));
  } catch {
    /* storage unavailable: pending target stays in memory only */
  }
}

/** The account id currently waiting for a 「重新登录」 login-sheet result, if any. */
export function readPendingReloginTarget(): MuseReloginTarget | null {
  const storage = safeStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACCOUNT_RELOGIN_TARGET_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Record<string, unknown>;
    const accountId = optionalString(o.accountId);
    if (!accountId) return null;
    return {
      accountId,
      wasActive: o.wasActive === true,
      startedAt: typeof o.startedAt === "number" ? o.startedAt : 0,
      expectedEmail: optionalString(o.expectedEmail),
    };
  } catch {
    return null;
  }
}

export function clearPendingReloginTarget(): void {
  const storage = safeStorage();
  if (!storage) return;
  try {
    storage.removeItem(ACCOUNT_RELOGIN_TARGET_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * v0.13.6: 「重新登录」 for one pool account (e.g. [需重登] / expired session).
 *
 * The target account id is persisted so when the login sheet succeeds the
 * result updates THAT exact account in place (cookies/token/profile) without
 * creating a duplicate account, preserving its label / order / note. Native
 * only backs up and clears the login WebView's CookieManager jar (restored on
 * cancel) — every saved account's cookieHeader in the pool localStorage stays
 * untouched, so 账号 1 and the other accounts are never wiped.
 */
export function openReloginForPool(id: string): { ok: boolean; error?: string } {
  const pool = ensureAccountPoolMigrated();
  const acc = pool.accounts.find((a) => a.id === id);
  if (!acc) return { ok: false, error: "账号不存在" };
  // Pool already holds every account's saved credentials, and the native side
  // backs up the current session before clearing only the login jar — so we
  // deliberately do NOT upsert the native snapshot here (it could rename or
  // overwrite the account being re-logged with a stale session).
  const target = acc;
  const wasActive = pool.activeId === id || target.status === "active";
  const expectedEmail = accountEmail(acc);
  writePendingReloginTarget({ accountId: id, wasActive, startedAt: Date.now(), expectedEmail: expectedEmail || undefined });
  const bridge = nativeBridge();
  if (bridge && typeof bridge.openMuseReloginForPool === "function") {
    try {
      // v0.14.3 strict email lock: hand the expected email to the login sheet
      // (prefill + capture) so logging into Account B can never overwrite A.
      if (expectedEmail && typeof bridge.setMuseReloginHint === "function") {
        try {
          bridge.setMuseReloginHint(id, expectedEmail);
        } catch {
          /* hint is optional */
        }
      }
      bridge.openMuseReloginForPool(id);
      return { ok: true };
    } catch (e) {
      clearPendingReloginTarget();
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  clearPendingReloginTarget();
  return {
    ok: false,
    error: "当前环境不支持一键重新登录（安卓 App 内可用）；可以改用「+ 粘贴 Cookie/Token」更新该账号",
  };
}

/**
 * v0.13.6: called from `window.__museAccountReloginDone` when the tagged login
 * sheet finished. Updates the pending target account IN PLACE (same id, same
 * label, same order), clears its stale quota error, resets its status from
 * `invalid` to `standby` (or `active` if it was active / nothing else is),
 * restores the native session to the pool's active account, then refreshes
 * that account's live quota and reports the result honestly.
 */
export async function completePoolRelogin(snapIn?: MusePoolNativeSnapshot | null): Promise<{
  ok: boolean;
  accountId?: string;
  label?: string;
  refreshed?: boolean;
  error?: string;
  errorDetail?: string;
  mismatch?: boolean;
  expectedEmail?: string;
  actualEmail?: string;
}> {
  const pending = readPendingReloginTarget();
  const pool = ensureAccountPoolMigrated();
  if (!pending) {
    emitPoolChanged(pool);
    return { ok: false, error: "没有待重新登录的账号" };
  }
  const target = pool.accounts.find((a) => a.id === pending.accountId);
  if (!target) {
    clearPendingReloginTarget();
    emitPoolChanged(pool);
    return { ok: false, error: "该账号已不存在" };
  }
  const snap = snapIn ?? (await readNativeSnapshot());
  clearPendingReloginTarget();
  if (!snap || !(snap.cookieHeader || snap.token)) {
    writePool(pool);
    emitPoolChanged(pool);
    return { ok: false, accountId: target.id, label: accountDisplayLabel(target), error: "登录结果没有可用的凭证" };
  }
  // v0.14.3: strict email-locked one-tap relogin. If the new session belongs
  // to a DIFFERENT email than the account being re-logged, never overwrite it:
  // restore the backed-up native session, keep account A untouched, and tell
  // the user exactly which email logged in.
  const expectedEmail = (pending.expectedEmail || accountEmail(target)).trim();
  const actualEmail = (optionalString(snap.profile?.email) || "").trim();
  if (
    expectedEmail &&
    actualEmail &&
    actualEmail.toLowerCase() !== expectedEmail.toLowerCase()
  ) {
    const bridge = nativeBridge();
    try {
      if (bridge && typeof bridge.restoreMusePoolBackup === "function") {
        await Promise.resolve(bridge.restoreMusePoolBackup());
      } else {
        syncActiveAccountToNative(pool);
      }
    } catch {
      syncActiveAccountToNative(pool);
    }
    const notice = `本次登录的是 ${actualEmail}，与需要重登的 ${expectedEmail} 不一致，已取消覆盖`;
    emitReloginMismatch({ accountId: target.id, expectedEmail, actualEmail, notice });
    emitPoolNotice(notice);
    emitPoolChanged(pool);
    return {
      ok: false,
      accountId: target.id,
      label: accountDisplayLabel(target),
      mismatch: true,
      expectedEmail,
      actualEmail,
      error: notice,
    };
  }
  const wasCustom = Boolean(target.customLabel) && !isGenericAccountLabel(target.label);
  const label = accountDisplayLabel(target); // display label preserved / email locked
  // Update THAT exact account in place — never append a duplicate account.
  const bridgeOk = nativeBridge();
  try {
    if (bridgeOk && typeof bridgeOk.consumeMusePoolBackup === "function") {
      await Promise.resolve(bridgeOk.consumeMusePoolBackup());
    }
  } catch {
    /* backup cleanup is best-effort */
  }
  // Update THAT exact account in place — never append a duplicate 账号 3.
  target.cookieHeader = snap.cookieHeader || target.cookieHeader;
  target.token = optionalString(snap.token);
  target.authSource = "webview";
  const email = optionalString(snap.profile?.email);
  const userId = optionalString(snap.profile?.id);
  const name = optionalString(snap.profile?.name);
  if (email) target.email = email;
  if (userId) target.userId = userId;
  if (name) target.displayName = name;
  if (snap.profile) target.profile = { ...(target.profile ?? {}), ...snap.profile };
  if (!wasCustom) {
    // Keep the account title locked to its real email (never 账号 N).
    target.label = (email || accountEmail(target) || "").slice(0, 120);
  }
  if (snap.spaceAccess !== undefined) {
    target.spaceAccess = snap.spaceAccess === true ? true : undefined;
  }
  delete target.exhaustedReason;
  delete target.exhaustedAt;
  // Immediately clear the stale quota error; the live refresh below replaces it.
  if (target.quota) {
    const cleaned: MuseQuotaSnapshot = { ...target.quota };
    delete cleaned.error;
    delete cleaned.sessionExpired;
    target.quota = hasMuseQuotaData(cleaned) ? cleaned : undefined;
  }
  const shouldActivate = pending.wasActive || !pool.activeId;
  if (shouldActivate) {
    for (const a of pool.accounts) {
      if (a.id !== target.id && a.status === "active") a.status = "standby";
    }
    target.status = "active";
    target.lastUsedAt = Date.now();
    pool.activeId = target.id;
  } else {
    target.status = "standby";
  }
  writePool(pool);
  // The login sheet just signed into the re-logged account. When it stays a
  // standby account, put the pool's active account (账号 1) back into the
  // native CookieManager so the active session is unchanged.
  syncActiveAccountToNative(pool);
  emitPoolChanged(pool);
  if (shouldActivate) {
    notifyActiveChanged({ id: target.id, label, reason: "relogin" });
  }
  emitPoolNotice(`已重新登录「${accountDisplayLabel(target)}」，正在刷新额度…`);
  let refreshed = false;
  let refreshError: string | undefined;
  let refreshErrorDetail: string | undefined;
  try {
    const res = await refreshAccountQuota(target.id, { allowBrowserFetch: true, manual: true });
    refreshed = res.ok;
    refreshError = res.ok ? undefined : res.error;
    refreshErrorDetail = res.ok ? undefined : res.errorDetail;
    if (res.ok) emitPoolNotice(`已刷新「${label}」额度`);
    else emitPoolNotice(museQuotaFailureNotice(label, res.error, res.errorDetail));
  } catch (e) {
    refreshError = e instanceof Error ? e.message : String(e);
    emitPoolNotice(museQuotaFailureNotice(label, refreshError));
  }
  return {
    ok: true,
    accountId: target.id,
    label,
    refreshed,
    error: refreshError,
    errorDetail: refreshErrorDetail,
  };
}

/** Called when the re-login sheet was closed without logging in. */
export function handlePoolReloginCancelled(): MuseAccountPool {
  clearPendingReloginTarget();
  const pool = ensureAccountPoolMigrated();
  emitPoolChanged(pool);
  return pool;
}

/**
 * 「+ 粘贴 Cookie/Token 添加新号」: saves the active account first, applies
 * the pasted credentials to the native session, verifies them against Muse,
 * then appends/updates the new account in the pool as active. On failure the
 * previous active account is re-applied to native so nobody gets logged out.
 */
export async function addPoolAccountFromPaste(raw: string): Promise<{
  ok: boolean;
  error?: string;
  accountId?: string;
  note?: string;
}> {
  const text = (raw ?? "").trim();
  if (!text) return { ok: false, error: "请先粘贴 Cookie、Cookie-Editor JSON 或 Bearer Token" };
  const pool = ensureAccountPoolMigrated();
  const snapBefore = readNativeSnapshotSync();
  if (snapBefore && (snapBefore.cookieHeader || snapBefore.token)) {
    upsertAccountFromSnapshot(pool, { ...snapBefore, loggedIn: true }, "webview", { activate: true });
    writePool(pool);
  }
  const previousPool = normalizePool(JSON.parse(JSON.stringify(pool)));
  try {
    const mc = await import("./museClient");
    const res = await mc.importMuseCredentials(text);
    if (!res?.ok) {
      syncActiveAccountToNative(previousPool);
      return { ok: false, error: res?.error ?? "无法识别凭证格式" };
    }
    const after = await readNativeSnapshot();
    const loggedIn = Boolean(res.status?.loggedIn);
    const hasCred = Boolean(after && (after.cookieHeader || after.token));
    if (!loggedIn || !hasCred) {
      // Verification failed: put the previous account's cookies back.
      syncActiveAccountToNative(previousPool);
      await mc.refreshMuseAuth().catch(() => undefined);
      return {
        ok: false,
        error: res.status?.note ?? "Muse 服务器未认可这组凭证，已保持当前账号不变",
      };
    }
    const prev = pool.accounts.find((a) => a.id === pool.activeId) ?? null;
    const afterSnap: MusePoolNativeSnapshot = {
      ...(after as MusePoolNativeSnapshot),
      loggedIn: true,
      profile: after?.profile ?? res.status?.profile,
    };
    const dup = findDuplicateAccount(pool, {
      userId: optionalString(afterSnap.profile?.id),
      email: optionalString(afterSnap.profile?.email),
      username: optionalString(afterSnap.profile?.username),
      cookieHeader: afterSnap.cookieHeader,
      token: afterSnap.token,
    });
    const acc = upsertAccountFromSnapshot(pool, afterSnap, "paste", {
      activate: true,
      markNew: !dup,
    });
    writePool(pool);
    emitPoolChanged(pool);
    emitPoolNotice(
      dup
        ? `检测到「${accountDisplayLabel(acc)}」之前已登录，已自动更新凭证，未重复添加`
        : `已添加新账号「${accountDisplayLabel(acc)}」`,
    );
    notifyActiveChanged({
      id: acc.id,
      label: accountDisplayLabel(acc),
      previousId: prev?.id,
      previousLabel: prev?.label,
      reason: "paste",
    });
    autoRefreshQuota(acc.id);
    return { ok: true, accountId: acc.id, note: res.status?.note };
  } catch (e) {
    syncActiveAccountToNative(previousPool);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// ---------------------------------------------------------- v0.9.8 live quota

// v0.9.9: automatic quota refreshes are scheduled after a short delay so the
// Home Page paints and feels instantly responsive; all reads are non-blocking
// (async native callback bridge) and background discovery is strictly capped.
export const QUOTA_AUTO_REFRESH_DELAY_MS = 1200;

const quotaRefreshInFlight = new Map<string, Promise<{ ok: boolean; error?: string; errorDetail?: string }>>();
const lastQuotaAttemptAt = new Map<string, number>();
const lastQuotaSuccessAt = new Map<string, number>();
const quotaAutoTimers = new Map<string, ReturnType<typeof setTimeout>>();
let staleRefreshInFlight: Promise<{ ok: number; failed: number }> | null = null;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, Math.max(0, ms));
    try {
      (timer as unknown as { unref?: () => void }).unref?.();
    } catch {
      /* browser timer numbers have no unref */
    }
  });
}

function scheduleAutoRefreshQuota(id: string, delayMs = QUOTA_AUTO_REFRESH_DELAY_MS): void {
  if (!hasNativeMuseQuotaBridge()) return;
  const existing = quotaAutoTimers.get(id);
  if (existing) {
    try {
      clearTimeout(existing);
    } catch {
      /* ignore */
    }
  }
  const timer = setTimeout(() => {
    quotaAutoTimers.delete(id);
    void refreshAccountQuota(id).catch(() => undefined);
  }, Math.max(0, delayMs));
  try {
    (timer as unknown as { unref?: () => void }).unref?.();
  } catch {
    /* ignore */
  }
  quotaAutoTimers.set(id, timer);
}

function autoRefreshQuota(id: string): void {
  scheduleAutoRefreshQuota(id);
}

function autoRefreshQuotaIfStale(id: string, maxAgeMs = 5 * 60 * 1000): void {
  if (!hasNativeMuseQuotaBridge()) return;
  const pool = ensureAccountPoolMigrated();
  const acc = pool.accounts.find((a) => a.id === id);
  if (!acc) return;
  const q = acc.quota;
  if (q && q.readAt && !q.error && hasMuseQuotaData(q) && Date.now() - q.readAt < maxAgeMs) return;
  const lastAttempt = lastQuotaAttemptAt.get(id) ?? 0;
  if (Date.now() - lastAttempt < 45_000) return;
  scheduleAutoRefreshQuota(id);
}

/**
 * Read one account's live Muse quota + real name/email using THAT account's
 * cookies (native async `fetchWithCookieAsync` bridge; never disturbs the
 * active session, never blocks the JS/UI thread). Never invents a quota on
 * failure — `quota.error` explains what happened.
 */
export async function refreshAccountQuota(
  id: string,
  opts?: { allowBrowserFetch?: boolean; manual?: boolean },
): Promise<{ ok: boolean; error?: string; errorDetail?: string }> {
  const running = quotaRefreshInFlight.get(id);
  if (running) return running;
  const task = (async (): Promise<{ ok: boolean; error?: string; errorDetail?: string }> => {
    const pool0 = ensureAccountPoolMigrated();
    const acc = pool0.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    lastQuotaAttemptAt.set(id, Date.now());
    const isActive = pool0.activeId === id;
    const manual = opts?.manual === true;
    const useBrowser = opts?.allowBrowserFetch === true && isActive && !hasNativeMuseQuotaBridge();
    let res: {
      ok: boolean;
      quota: MuseQuotaSnapshot;
      identity?: MuseIdentity;
      sessionExpired?: boolean;
    };
    try {
      res = await readMuseQuotaAndIdentity(
        { cookieHeader: acc.cookieHeader, token: acc.token },
        {
          allowBrowserFetch: useBrowser,
          fetchIdentity: true,
          maxDiscoveryChunks: manual
            ? MUSE_MANUAL_DISCOVERY_MAX_CHUNKS
            : MUSE_AUTO_DISCOVERY_MAX_CHUNKS,
          discoveryBudgetMs: manual
            ? MUSE_MANUAL_DISCOVERY_BUDGET_MS
            : MUSE_AUTO_DISCOVERY_BUDGET_MS,
        },
      );
    } catch (e) {
      res = {
        ok: false,
        quota: { readAt: 0, error: e instanceof Error ? e.message : String(e) },
      };
    }
    const pool = ensureAccountPoolMigrated();
    const target = pool.accounts.find((a) => a.id === id);
    if (!target) return { ok: false, error: "账号已被删除" };
    let changed = false;
    const prev = target.quota;
    let autoWokeLabel: string | undefined;
    if (res.ok) {
      target.quota = res.quota;
      lastQuotaSuccessAt.set(id, res.quota.readAt || Date.now());
      changed = true;
      // v0.13.7: auto-wake a quota_full disabled account once Muse reports
      // usable quota again. Manually disabled accounts are NEVER auto-woken.
      if (
        target.disabled === true &&
        target.disabledReason === "quota_full" &&
        isMuseQuotaAvailable(res.quota)
      ) {
        delete target.disabled;
        delete target.disabledReason;
        delete target.disabledAt;
        if (target.status === "exhausted" || target.status === "invalid") target.status = "standby";
        autoWokeLabel = target.label;
        if (!pool.activeId) {
          for (const a of pool.accounts) {
            if (a.id !== target.id && a.status === "active") a.status = "standby";
          }
          target.status = "active";
          target.lastUsedAt = Date.now();
          pool.activeId = target.id;
          syncActiveAccountToNative(pool);
        }
      }
    } else {
      const conciseError = conciseMuseQuotaError(res.quota.error, res.quota.errorDetail);
      target.quota = {
        ...(prev ?? {}),
        readAt: prev?.readAt ?? 0,
        error: conciseError,
        errorDetail: res.quota.errorDetail ?? prev?.errorDetail ?? null,
        sessionExpired: res.sessionExpired === true ? true : prev?.sessionExpired === true ? true : undefined,
      };
      changed = true;
    }
    if (res.identity) {
      if (applyIdentityToAccount(target, res.identity)) changed = true;
    }
    if (changed) {
      writePool(pool);
      emitPoolChanged(pool);
    }
    if (autoWokeLabel) emitPoolNotice(`「${autoWokeLabel}」额度已恢复，已自动唤醒`);
    return {
      ok: res.ok,
      error: res.ok
        ? undefined
        : conciseMuseQuotaError(res.quota.error, res.quota.errorDetail),
      errorDetail: res.ok ? undefined : (res.quota.errorDetail ?? undefined),
    };
  })();
  quotaRefreshInFlight.set(id, task);
  try {
    return await task;
  } finally {
    quotaRefreshInFlight.delete(id);
  }
}

/** Refresh every account's quota sequentially (manual 「全部刷新」, with progress UI). */
export async function refreshAllAccountQuotas(
  ids?: string[],
  opts?: { manual?: boolean },
): Promise<{
  ok: number;
  failed: number;
  errors: string[];
}> {
  const manual = opts?.manual !== false;
  const pool = ensureAccountPoolMigrated();
  const targets = ids
    ? pool.accounts.filter((a) => ids.includes(a.id))
    : pool.accounts.slice();
  let ok = 0;
  let failed = 0;
  const errors: string[] = [];
  for (const acc of targets) {
    const r = await refreshAccountQuota(acc.id, { allowBrowserFetch: true, manual });
    if (r.ok) ok += 1;
    else {
      failed += 1;
      if (r.error) errors.push(museQuotaFailureNotice(accountDisplayLabel(acc), r.error, r.errorDetail));
    }
    // Yield to the UI thread between accounts so taps/scroll stay responsive.
    await delay(30);
  }
  return { ok, failed, errors };
}

/**
 * Auto-refresh stale or missing quota snapshots. On environments without a
 * native quota bridge (plain web) this is a no-op unless `opts.force`.
 *
 * v0.9.9: non-blocking — waits `delayMs` (default 1.2s) after mount before the
 * first read, uses relaxed background discovery limits (max 8 chunks / 12s)
 * and yields between accounts so the Home Page stays instantly responsive.
 */
export async function refreshStaleAccountQuotas(
  maxAgeMs = 5 * 60 * 1000,
  opts?: { force?: boolean; delayMs?: number },
): Promise<{ ok: number; failed: number }> {
  if (!hasNativeMuseQuotaBridge() && !opts?.force) return { ok: 0, failed: 0 };
  if (!opts?.force) await delay(opts?.delayMs ?? QUOTA_AUTO_REFRESH_DELAY_MS);
  if (staleRefreshInFlight) return staleRefreshInFlight;
  const task = (async (): Promise<{ ok: number; failed: number }> => {
    const pool = ensureAccountPoolMigrated();
    const now = Date.now();
    let ok = 0;
    let failed = 0;
    for (const acc of pool.accounts) {
      const q = acc.quota;
      const fresh = q && q.readAt && !q.error && hasMuseQuotaData(q) && now - q.readAt <= maxAgeMs;
      if (fresh) continue;
      const lastAttempt = lastQuotaAttemptAt.get(acc.id) ?? 0;
      if (!opts?.force && now - lastAttempt < 45_000) continue;
      const r = await refreshAccountQuota(acc.id, {
        allowBrowserFetch: Boolean(opts?.force),
        manual: Boolean(opts?.force),
      });
      if (r.ok) ok += 1;
      else failed += 1;
      await delay(30);
    }
    return { ok, failed };
  })();
  staleRefreshInFlight = task;
  try {
    return await task;
  } finally {
    staleRefreshInFlight = null;
  }
}

/** Last successful quota read timestamp for an account (0 when never). */
export function getLastQuotaSuccessAt(id: string): number {
  return lastQuotaSuccessAt.get(id) ?? 0;
}

// Global hooks called by the Android / Electron bridge.
declare global {
  interface Window {
    __museAccountLoginDone?: (resultJson?: string) => void;
    __musePoolFreshLoginCancelled?: () => void;
    __museAccountReloginDone?: (resultJson?: string) => void;
    __museAccountReloginCancelled?: (accountId?: string) => void;
  }
}

if (typeof window !== "undefined") {
  window.__museAccountLoginDone = () => {
    void completePoolFreshLogin();
    try {
      window.__museAuthChanged?.();
    } catch {
      /* optional */
    }
  };
  window.__musePoolFreshLoginCancelled = () => {
    handlePoolFreshLoginCancelled();
    try {
      window.__museAuthChanged?.();
    } catch {
      /* optional */
    }
  };
  window.__museAccountReloginDone = () => {
    void completePoolRelogin();
    try {
      window.__museAuthChanged?.();
    } catch {
      /* optional */
    }
  };
  window.__museAccountReloginCancelled = () => {
    handlePoolReloginCancelled();
    try {
      window.__museAuthChanged?.();
    } catch {
      /* optional */
    }
  };
}
