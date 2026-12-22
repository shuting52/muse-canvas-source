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

export const ACCOUNT_POOL_STORAGE_KEY = "muse-canvas-account-pool-v1";
export const ACCOUNT_POOL_CHANGED_EVENT = "muse-account-pool-changed";
export const ACCOUNT_POOL_NOTICE_EVENT = "muse-account-pool-notice";

const AUTH_CACHE_KEY = "muse-canvas-muse-auth-v2";
const WEB_TOKEN_KEY = "muse-canvas-muse-bearer-token";
const POOL_VERSION = 1;

export type MusePoolAccountStatus = "active" | "standby" | "exhausted" | "invalid";
export type MusePoolAuthSource = "webview" | "paste";

export type MusePoolProfile = {
  name?: string;
  email?: string;
  avatarUrl?: string;
  /** Muse user id (when the login sheet / /api/me provided it). */
  id?: string;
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
  showToast?: (msg: string) => void;
};

export type ActiveAccountChangeInfo = {
  id: string | null;
  label: string;
  previousId?: string | null;
  previousLabel?: string;
  reason: "switch" | "fresh-login" | "paste" | "sync" | "delete" | "failover";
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
  return Object.keys(out).length ? out : undefined;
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
    accounts.push({
      id,
      label: optionalString(a.label)?.slice(0, 60) ?? `账号 ${accounts.length + 1}`,
      email: optionalString(a.email)?.slice(0, 120),
      userId: optionalString(a.userId)?.slice(0, 80),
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
    });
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

function makeAutoLabel(pool: MuseAccountPool, profile: MusePoolProfile | undefined, email: string | undefined, userId: string | undefined): string {
  const candidate =
    optionalString(profile?.name) ||
    optionalString(profile?.email) ||
    optionalString(email) ||
    (userId ? `ID ${userId}` : "");
  if (candidate) return candidate.slice(0, 40);
  const used = new Set(pool.accounts.map((a) => a.label));
  let i = 1;
  while (used.has(`账号 ${i}`)) i += 1;
  return `账号 ${i}`;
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
  };
}

function sameAccount(a: MusePoolAccount, snap: MusePoolNativeSnapshot, email?: string, userId?: string): boolean {
  const snapEmail = optionalString(snap.profile?.email) ?? email;
  const snapUserId = optionalString(snap.profile?.id) ?? userId;
  if (a.userId && snapUserId && a.userId === snapUserId) return true;
  if (a.email && snapEmail && a.email.toLowerCase() === snapEmail.toLowerCase()) return true;
  if (a.cookieHeader && snap.cookieHeader && a.cookieHeader === snap.cookieHeader) return true;
  if (a.token && snap.token && a.token === snap.token) return true;
  return false;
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
  opts?: { activate?: boolean; label?: string },
): MusePoolAccount {
  const activate = opts?.activate !== false;
  const existing = pool.accounts.find((a) => sameAccount(a, snap));
  let target: MusePoolAccount;
  if (existing) {
    target = existing;
    if (snap.cookieHeader) target.cookieHeader = snap.cookieHeader;
    if (snap.token) target.token = snap.token;
    const email = optionalString(snap.profile?.email);
    const userId = optionalString(snap.profile?.id);
    if (email) target.email = email;
    if (userId) target.userId = userId;
    if (snap.profile) target.profile = { ...target.profile, ...snap.profile };
    if (snap.spaceAccess !== undefined) target.spaceAccess = snap.spaceAccess === true ? true : undefined;
    if (opts?.label && opts.label.trim()) target.label = opts.label.trim().slice(0, 60);
    else if (/^账号\s*\d+$/.test(target.label)) {
      const better = makeAutoLabel(pool, target.profile, target.email, target.userId);
      if (!/^账号\s*\d+$/.test(better)) target.label = better;
    }
    if (activate && target.id !== pool.activeId) target.authSource = authSource;
  } else {
    target = accountFromSnapshot(pool, snap, authSource);
    if (opts?.label && opts.label.trim()) target.label = opts.label.trim().slice(0, 60);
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
        label: active.label,
        email: active.email ?? active.profile?.email,
        userId: active.userId ?? active.profile?.id,
        cookieHeader: active.cookieHeader,
        token: active.token ?? "",
        loggedIn: Boolean(active.cookieHeader || active.token),
        spaceAccess: active.spaceAccess === true,
        profile: {
          name: active.profile?.name ?? active.label,
          email: active.email ?? active.profile?.email,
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
  autoSwitchOnQuota: boolean;
} {
  const p = pool ?? ensureAccountPoolMigrated();
  const active = p.accounts.find((a) => a.id === p.activeId) ?? null;
  const available = p.accounts.filter((a) => a.status === "active" || a.status === "standby").length;
  return {
    total: p.accounts.length,
    available,
    activeId: active?.id ?? null,
    activeLabel: active?.label ?? "",
    exhausted: p.accounts.filter((a) => a.status === "exhausted").length,
    invalid: p.accounts.filter((a) => a.status === "invalid").length,
    autoSwitchOnQuota: p.autoSwitchOnQuota,
  };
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
  acc.label = next;
  writePool(pool);
  emitPoolChanged(pool);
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
      if (snap.profile.email && active.email !== snap.profile.email) {
        active.email = snap.profile.email;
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
    return pool;
  }
  // Different credentials than the active pool entry → a new/changed login.
  const prev = active;
  const acc = upsertAccountFromSnapshot(pool, snap, "webview", { activate: true });
  writePool(pool);
  syncActiveAccountToNative(pool);
  emitPoolChanged(pool);
  if (!prev || prev.id !== acc.id) {
    notifyActiveChanged({
      id: acc.id,
      label: acc.label,
      previousId: prev?.id,
      previousLabel: prev?.label,
      reason: "sync",
    });
  }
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
  const acc = upsertAccountFromSnapshot(pool, { ...snap, loggedIn: true }, "webview", { activate: true });
  writePool(pool);
  emitPoolChanged(pool);
  if (!prev || prev.id !== acc.id) {
    notifyActiveChanged({
      id: acc.id,
      label: acc.label,
      previousId: prev?.id,
      previousLabel: prev?.label,
      reason: "fresh-login",
    });
  }
  return pool;
}

/** Called when the fresh-session login sheet was cancelled and the native side restored the backup. */
export function handlePoolFreshLoginCancelled(): MuseAccountPool {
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
    const acc = upsertAccountFromSnapshot(
      pool,
      { ...(after as MusePoolNativeSnapshot), loggedIn: true, profile: after?.profile ?? res.status?.profile },
      "paste",
      { activate: true },
    );
    writePool(pool);
    emitPoolChanged(pool);
    notifyActiveChanged({
      id: acc.id,
      label: acc.label,
      previousId: prev?.id,
      previousLabel: prev?.label,
      reason: "paste",
    });
    return { ok: true, accountId: acc.id, note: res.status?.note };
  } catch (e) {
    syncActiveAccountToNative(previousPool);
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

// Global hooks called by the Android / Electron bridge.
declare global {
  interface Window {
    __museAccountLoginDone?: (resultJson?: string) => void;
    __musePoolFreshLoginCancelled?: () => void;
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
}
