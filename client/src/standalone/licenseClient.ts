// v0.11.1 — Card-key licensing + single-machine binding (卡密验证 + 绑定机器).
// v0.11.1: card keys and device codes are always masked as **** in UI text.
//
// PROTOCOL (inspected read-only from shuting52/kami-admin-build admin.py and
// shuting52/hunjian license_core.py + cloud_config.json — not guessed):
//   Primary server : https://license.chengshuting.eu.cc
//   Backup server  : https://1550807331-be0wfgadnb.ap-guangzhou.tencentscf.com
//   POST /activate  body {"key": "<卡密>", "machine": "<machine id>"}
//   POST /check     body {"key": "<卡密>", "machine": "<machine id>"}
//   POST /unbind    body {"key": "<卡密>", "machine": "<machine id>"}
//   Success JSON: { ok: true, tier, tier_label, duration_seconds, permanent,
//                   remaining_seconds, expires, created, activated, unbind_count }
//   Failure JSON: { ok: false, error: "<reason text>" }  (HTTP 200)
//     e.g. 卡密无效 / 已过期 / 已禁用 / 已绑定其他设备 …（客户端按关键词归类）
//   Admin endpoints in kami-admin-build (/admin/create, /admin/list,
//   /admin/extend, /admin/ban, /admin/disable, /admin/reset_machine…) are
//   admin-password protected and are NOT used by this client.
//
// RULES implemented here:
//   - No/invalid stored license → `needsGate: true` (blocking modal asks 卡密).
//   - Once verified: never re-prompt while machineId matches AND not expired.
//   - Launch + every 6h online silent re-check; expired / banned / disabled /
//     unbound / bound-to-another-machine clears the valid state and re-opens
//     the gate with the exact honest reason.
//   - Network unreachable while the cached license is still unexpired on the
//     same machineId → offline grace, never lock out a paying user.
//   - Never fabricates a key and never includes a bypass/backdoor.

import { callNativeAsyncBridge } from "./nativeAsync";

export const LICENSE_STORAGE_KEY = "muse-canvas-license-v1";
export const LICENSE_MACHINE_STORAGE_KEY = "muse-canvas-machine-id-v1";
export const LICENSE_PRIMARY_URL = "https://license.chengshuting.eu.cc";
export const LICENSE_BACKUP_URL =
  "https://1550807331-be0wfgadnb.ap-guangzhou.tencentscf.com";
export const LICENSE_SERVER_URLS = [LICENSE_PRIMARY_URL, LICENSE_BACKUP_URL];
export const LICENSE_ALLOWED_HOSTS = [
  "license.chengshuting.eu.cc",
  "1550807331-be0wfgadnb.ap-guangzhou.tencentscf.com",
];
export const LICENSE_REVERIFY_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const LICENSE_CHECK_TICK_MS = 5 * 60 * 1000;
export const LICENSE_REQUEST_TIMEOUT_MS = 12_000;

export const LICENSE_MASK = "****";

/**
 * UI display helper for 卡密 / 设备码 / device ids. Always returns the fixed
 * mask with zero plaintext characters (not even prefix/suffix length hints).
 */
export function maskSecret(_value: string): string {
  return LICENSE_MASK;
}

/**
 * Defensive redaction for server/native error strings that might echo a card
 * key, hashed machine id, or short device code. UI cards still call
 * maskSecret() directly; this keeps accidental echoes out of error bubbles.
 */
export function redactLicenseSecrets(
  text: string,
  secrets: Array<string | null | undefined>,
): string {
  let out = String(text ?? "");
  const needles = new Set<string>();
  for (const secret of secrets) {
    const raw = String(secret ?? "").trim();
    if (raw.length < 3) continue;
    needles.add(raw);
    needles.add(raw.toUpperCase());
    needles.add(raw.toLowerCase());
    const compact = raw.replace(/-/g, "");
    if (compact.length >= 3 && compact !== raw) {
      needles.add(compact);
      needles.add(compact.toUpperCase());
      needles.add(compact.toLowerCase());
    }
  }
  for (const needle of [...needles].sort((a, b) => b.length - a.length)) {
    if (needle.length >= 3) out = out.split(needle).join(LICENSE_MASK);
  }
  return out;
}

export const LICENSE_REASON = {
  none: "请先输入卡密，激活本机授权后继续使用",
  expired: "卡密已过期",
  banned: "卡密已被后台封禁或解绑",
  disabled: "卡密已被后台封禁或解绑",
  unbound: "卡密已被后台封禁或解绑",
  boundOther: "已在其他设备绑定，本机已失效",
  invalid: "卡密无效",
  network: "连接不上卡密验证服务器，请检查网络后重试",
  mismatchLocal: "已在其他设备绑定，本机已失效",
} as const;

export type LicenseApiResponse = {
  ok?: boolean;
  error?: string;
  tier?: string;
  tier_label?: string;
  duration_seconds?: number;
  permanent?: boolean;
  remaining_seconds?: number;
  expires?: string | number | null;
  created?: string;
  activated?: string;
  unbind_count?: number;
  machine?: string;
  banned?: boolean;
  disabled?: boolean;
  expired?: boolean;
  unbound?: boolean;
};

export type LicenseStoredStatus =
  | "valid"
  | "expired"
  | "banned"
  | "disabled"
  | "unbound"
  | "bound-other"
  | "invalid";

export type StoredLicense = {
  key: string;
  machineId: string;
  machineLabel: string;
  status: LicenseStoredStatus;
  /** Epoch ms; null when permanent (see `permanent`). */
  expiresAt: number | null;
  /** Epoch ms of last successful server verification. */
  verifiedAt: number;
  /** Human plan label, e.g. 星耀·1年 / 王者·永久. */
  plan: string;
  permanent: boolean;
};

export type LicenseSnapshot = {
  licensed: boolean;
  needsGate: boolean;
  /** Honest reason shown in the gate modal. */
  reason: string;
  license: StoredLicense | null;
  machineId: string;
  machineLabel: string;
  verifying: boolean;
  lastError: string;
};

export type LicenseKeyValueStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

export type LicenseTransportResult = {
  networkError: boolean;
  status: number;
  json: LicenseApiResponse | null;
  error?: string;
};

export type LicenseTransport = (
  url: string,
  path: string,
  payload: Record<string, unknown>,
) => Promise<LicenseTransportResult>;

const TIER_LABELS: Record<string, string> = {
  trial15: "青铜·15分钟试用",
  experience1h: "白银·1小时体验",
  hour: "白银·1小时体验",
  day: "黄金·1天",
  month: "铂金·1个月",
  quarter: "钻石·1季度",
  year: "星耀·1年",
  forever: "王者·永久",
  custom: "自定义",
};

/** Normalize a pasted card key: trim spaces/newlines only (same as hunjian). */
export function normalizeLicenseKey(raw: unknown): string {
  return String(raw ?? "").trim();
}

export function tierLabelOf(tier: unknown, tierLabel?: unknown): string {
  const t = String(tier ?? "").trim();
  const label = String(tierLabel ?? "").trim();
  if (t && TIER_LABELS[t]) return TIER_LABELS[t]!;
  if (label && label !== t) return label;
  if (t === "forever") return TIER_LABELS.forever!;
  return t || label || "";
}

/** Parse server `expires` (ISO UTC string or epoch sec/ms) into epoch ms. */
export function parseExpiresAt(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value > 1e12 ? Math.round(value) : Math.round(value * 1000);
  }
  const text = String(value).trim();
  if (!text || text === "永久") return null;
  if (/^\d+(\.\d+)?$/.test(text)) {
    const n = Number(text);
    if (!Number.isFinite(n) || n <= 0) return null;
    return n > 1e12 ? Math.round(n) : Math.round(n * 1000);
  }
  const ms = Date.parse(text.replace(" ", "T"));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Map the exact /activate + /check success schema into the stored license.
 * Exported for tests: fields tier/tier_label/duration_seconds/permanent/
 * remaining_seconds/expires/created/activated/unbind_count.
 */
export function licenseFromApiResponse(
  key: string,
  machineId: string,
  machineLabel: string,
  json: LicenseApiResponse,
  nowMs: number,
): StoredLicense {
  const tier = String(json.tier ?? "").trim();
  const permanent = Boolean(json.permanent) || tier === "forever";
  let expiresAt = permanent ? null : parseExpiresAt(json.expires);
  if (
    !permanent &&
    expiresAt === null &&
    typeof json.remaining_seconds === "number" &&
    Number.isFinite(json.remaining_seconds)
  ) {
    expiresAt = nowMs + Math.max(0, json.remaining_seconds) * 1000;
  }
  return {
    key,
    machineId,
    machineLabel,
    status: "valid",
    expiresAt,
    verifiedAt: nowMs,
    plan: tierLabelOf(tier, json.tier_label) || "已授权",
    permanent,
  };
}

export type LicenseFailureKind =
  | "expired"
  | "banned"
  | "disabled"
  | "unbound"
  | "bound-other"
  | "invalid"
  | "unknown";

/** Classify a server error message (kami/hunjian error wording). */
export function classifyLicenseError(
  errorText: string,
  json?: LicenseApiResponse | null,
): { kind: LicenseFailureKind; reason: string } {
  if (json?.banned) return { kind: "banned", reason: LICENSE_REASON.banned };
  if (json?.disabled) return { kind: "disabled", reason: LICENSE_REASON.disabled };
  if (json?.unbound) return { kind: "unbound", reason: LICENSE_REASON.unbound };
  if (json?.expired) return { kind: "expired", reason: LICENSE_REASON.expired };
  const e = String(errorText ?? "");
  if (/封|封禁|拉黑|banned/i.test(e)) {
    return { kind: "banned", reason: LICENSE_REASON.banned };
  }
  if (/禁用|停用|解绑了|已解绑|被解绑|管理员解绑|后台解绑|disabled/i.test(e)) {
    return { kind: "disabled", reason: LICENSE_REASON.disabled };
  }
  if (/过期|到期|expired/i.test(e)) {
    return { kind: "expired", reason: LICENSE_REASON.expired };
  }
  if (/其他设备|别的设备|别的电脑|另一台|已绑定|绑定了|绑定在|换机|已被绑定|other device|bound to/i.test(e)) {
    return { kind: "bound-other", reason: LICENSE_REASON.boundOther };
  }
  if (/无效|不存在|错误|invalid|not found/i.test(e)) {
    return { kind: "invalid", reason: LICENSE_REASON.invalid };
  }
  return { kind: "unknown", reason: e.trim() ? e.trim() : "卡密验证失败" };
}

/** Is the cached license still locally unexpired for this same machine? */
export function isLicenseLocallyValid(
  lic: StoredLicense | null | undefined,
  machineId: string,
  nowMs: number,
): boolean {
  if (!lic || !lic.key) return false;
  if (lic.status !== "valid") return false;
  if (lic.machineId !== machineId) return false;
  if (lic.permanent) return true;
  if (lic.expiresAt !== null) return lic.expiresAt > nowMs;
  // Server gave no expiry and key isn't permanent: trust it only until the
  // next scheduled re-verification interval.
  return nowMs - lic.verifiedAt < LICENSE_REVERIFY_INTERVAL_MS;
}

export function readStoredLicense(
  storage: LicenseKeyValueStorage | null | undefined,
): StoredLicense | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(LICENSE_STORAGE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== "object") return null;
    if (typeof o.key !== "string" || typeof o.machineId !== "string") return null;
    return {
      key: o.key,
      machineId: o.machineId,
      machineLabel: typeof o.machineLabel === "string" ? o.machineLabel : "",
      status: (typeof o.status === "string" ? o.status : "invalid") as LicenseStoredStatus,
      expiresAt: typeof o.expiresAt === "number" ? o.expiresAt : null,
      verifiedAt: typeof o.verifiedAt === "number" ? o.verifiedAt : 0,
      plan: typeof o.plan === "string" ? o.plan : "",
      permanent: Boolean(o.permanent),
    };
  } catch {
    return null;
  }
}

export function writeStoredLicense(
  storage: LicenseKeyValueStorage | null | undefined,
  lic: StoredLicense | null,
): void {
  if (!storage) return;
  try {
    if (!lic) storage.removeItem(LICENSE_STORAGE_KEY);
    else storage.setItem(LICENSE_STORAGE_KEY, JSON.stringify(lic));
  } catch {
    /* storage unavailable: state stays in memory for this session */
  }
}

export function defaultStorage(): LicenseKeyValueStorage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* ignore */
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* HTTP transport (Android OkHttp async bridge / Windows IPC / fetch) */
/* ------------------------------------------------------------------ */

type LicenseBridgeWindow = Window & {
  MuseAndroid?: {
    licensePostAsync?: (reqId: string, url: string, bodyJson: string) => void;
  };
  MuseDesktop?: {
    licensePost?: (url: string, bodyJson: string) => string | Promise<string>;
  };
};

function bridgeWindow(): LicenseBridgeWindow | null {
  try {
    if (typeof window === "undefined") return null;
    return window as unknown as LicenseBridgeWindow;
  } catch {
    return null;
  }
}

export function licenseHostAllowed(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return false;
    return LICENSE_ALLOWED_HOSTS.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function parseBridgeEnvelope(raw: string | null): LicenseTransportResult {
  if (!raw) return { networkError: true, status: 0, json: null, error: "网络连接超时" };
  try {
    const env = JSON.parse(raw) as {
      ok?: boolean;
      status?: number;
      body?: string;
      error?: string;
    };
    const status = typeof env.status === "number" ? env.status : 0;
    if (!status && env.error) {
      return { networkError: true, status: 0, json: null, error: env.error };
    }
    let json: LicenseApiResponse | null = null;
    if (typeof env.body === "string" && env.body.trim()) {
      try {
        json = JSON.parse(env.body) as LicenseApiResponse;
      } catch {
        json = null;
      }
    }
    return {
      networkError: false,
      status,
      json,
      error: env.error || (json ? undefined : "卡密服务器返回了无法解析的内容"),
    };
  } catch {
    return { networkError: true, status: 0, json: null, error: "原生响应无法解析" };
  }
}

/**
 * Build the real transport. Android: `window.MuseAndroid.licensePostAsync`
 * (non-blocking OkHttp; result via __museFetchCallback). Windows:
 * `window.MuseDesktop.licensePost` IPC. Web: fetch with timeout (CORS may
 * block file:// origins — treated as network error / offline grace).
 */
export function createLicenseTransport(opts?: {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): LicenseTransport {
  const timeoutMs = opts?.timeoutMs ?? LICENSE_REQUEST_TIMEOUT_MS;
  return async (url, path, payload) => {
    if (!licenseHostAllowed(url)) {
      return {
        networkError: true,
        status: 0,
        json: null,
        error: "只允许请求卡密验证服务器",
      };
    }
    const target = `${url.replace(/\/+$/, "")}${path}`;
    const body = JSON.stringify(payload);
    const w = bridgeWindow();
    const android = w?.MuseAndroid;
    if (android && typeof android.licensePostAsync === "function") {
      const raw = await callNativeAsyncBridge(
        (reqId) => android.licensePostAsync!(reqId, target, body),
        timeoutMs,
      );
      return parseBridgeEnvelope(raw);
    }
    const desktop = w?.MuseDesktop;
    if (desktop && typeof desktop.licensePost === "function") {
      try {
        const raw = await desktop.licensePost(target, body);
        return parseBridgeEnvelope(typeof raw === "string" ? raw : JSON.stringify(raw));
      } catch (e) {
        return {
          networkError: true,
          status: 0,
          json: null,
          error: e instanceof Error ? e.message : "桌面桥接请求失败",
        };
      }
    }
    const fetchFn = opts?.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
    if (!fetchFn) {
      return { networkError: true, status: 0, json: null, error: "当前环境不支持网络请求" };
    }
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => {
          try {
            controller.abort();
          } catch {
            /* ignore */
          }
        }, timeoutMs)
      : null;
    try {
      const res = await fetchFn(target, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body,
        signal: controller?.signal,
      });
      const text = await res.text();
      let json: LicenseApiResponse | null = null;
      try {
        json = JSON.parse(text) as LicenseApiResponse;
      } catch {
        json = null;
      }
      return {
        networkError: false,
        status: res.status,
        json,
        error: json ? undefined : `卡密服务器返回异常（HTTP ${res.status}）`,
      };
    } catch (e) {
      return {
        networkError: true,
        status: 0,
        json: null,
        error: e instanceof Error ? e.message : "网络请求失败",
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };
}

/* ------------------------------------------------------------------ */
/* License manager                                                    */
/* ------------------------------------------------------------------ */

export type LicenseManagerOptions = {
  storage?: LicenseKeyValueStorage | null;
  transport?: LicenseTransport;
  servers?: string[];
  machineId: string;
  machineLabel: string;
  now?: () => number;
  onChange?: (snap: LicenseSnapshot) => void;
};

export class LicenseManager {
  private storage: LicenseKeyValueStorage | null;
  private transport: LicenseTransport;
  private servers: string[];
  private now: () => number;
  private machineId: string;
  private machineLabel: string;
  private license: StoredLicense | null = null;
  private needsGate = true;
  private reason: string = LICENSE_REASON.none;
  private verifying = false;
  private lastError = "";
  private listeners = new Set<(snap: LicenseSnapshot) => void>();

  constructor(opts: LicenseManagerOptions) {
    this.storage = opts.storage ?? null;
    this.transport = opts.transport ?? createLicenseTransport();
    this.servers =
      opts.servers && opts.servers.length
        ? opts.servers.slice()
        : LICENSE_SERVER_URLS.slice();
    this.now = opts.now ?? (() => Date.now());
    this.machineId = opts.machineId;
    this.machineLabel = opts.machineLabel;
    if (opts.onChange) this.listeners.add(opts.onChange);
    this.hydrateFromStorage();
  }

  private hydrateFromStorage(): void {
    const stored = readStoredLicense(this.storage);
    const now = this.now();
    if (!stored || !stored.key) {
      this.license = null;
      this.needsGate = true;
      this.reason = LICENSE_REASON.none;
      return;
    }
    if (stored.machineId !== this.machineId) {
      // Saved state belongs to a different device (restored backup / copied
      // storage): never keep it valid; ask again with the honest reason.
      this.license = { ...stored, status: "bound-other" };
      this.needsGate = true;
      this.reason = LICENSE_REASON.mismatchLocal;
      writeStoredLicense(this.storage, this.license);
      return;
    }
    if (stored.status !== "valid") {
      this.license = stored;
      this.needsGate = true;
      this.reason = this.reasonForStatus(stored.status, "");
      return;
    }
    if (!isLicenseLocallyValid(stored, this.machineId, now)) {
      this.license = { ...stored, status: "expired" };
      this.needsGate = true;
      this.reason = LICENSE_REASON.expired;
      writeStoredLicense(this.storage, this.license);
      return;
    }
    this.license = stored;
    this.needsGate = false;
    this.reason = "";
  }

  private redactMessage(
    message: string,
    extraSecrets: Array<string | null | undefined> = [],
  ): string {
    return redactLicenseSecrets(message, [
      ...extraSecrets,
      this.license?.key,
      this.machineId,
      this.machineLabel,
    ]);
  }

  private reasonForStatus(status: LicenseStoredStatus, fallback: string): string {
    switch (status) {
      case "expired":
        return LICENSE_REASON.expired;
      case "banned":
        return LICENSE_REASON.banned;
      case "disabled":
        return LICENSE_REASON.disabled;
      case "unbound":
        return LICENSE_REASON.unbound;
      case "bound-other":
        return LICENSE_REASON.boundOther;
      case "invalid":
        return LICENSE_REASON.invalid;
      default:
        return this.redactMessage(fallback || "卡密验证失败");
    }
  }

  getSnapshot(): LicenseSnapshot {
    return {
      licensed: !this.needsGate && this.license?.status === "valid",
      needsGate: this.needsGate,
      reason: this.reason,
      license: this.license ? { ...this.license } : null,
      machineId: this.machineId,
      machineLabel: this.machineLabel,
      verifying: this.verifying,
      lastError: this.lastError,
    };
  }

  subscribe(fn: (snap: LicenseSnapshot) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const fn of [...this.listeners]) {
      try {
        fn(snap);
      } catch {
        /* ignore listener errors */
      }
    }
  }

  /** Key currently cached (used to prefill / remember the last card key). */
  cachedKey(): string {
    return this.license?.key ?? "";
  }

  /** Open the gate intentionally (e.g.「更换卡密」) without destroying state. */
  openGate(reason?: string): void {
    this.needsGate = true;
    this.reason = reason ?? this.reason ?? LICENSE_REASON.none;
    this.emit();
  }

  /** Close the gate again (cancel「更换卡密」 when already licensed). */
  closeGateIfLicensed(): void {
    if (this.license && isLicenseLocallyValid(this.license, this.machineId, this.now())) {
      this.needsGate = false;
      this.reason = "";
      this.emit();
    }
  }

  private async postWithFallback(
    path: "/activate" | "/check" | "/unbind",
    key: string,
  ): Promise<LicenseTransportResult> {
    const payload = { key, machine: this.machineId };
    let last: LicenseTransportResult = {
      networkError: true,
      status: 0,
      json: null,
      error: LICENSE_REASON.network,
    };
    for (let i = 0; i < this.servers.length; i += 1) {
      const server = this.servers[i]!;
      const res = await this.transport(server, path, payload);
      last = res;
      if (res.networkError) continue; // try backup server
      if (
        res.json &&
        res.json.ok === false &&
        String(res.json.error ?? "") === "卡密无效" &&
        i < this.servers.length - 1
      ) {
        // Dual-server transition: an old card may still live on the backup.
        continue;
      }
      return res;
    }
    return last;
  }

  /** Map a server answer into license state; returns true when valid. */
  private applyServerResult(key: string, res: LicenseTransportResult): boolean {
    const now = this.now();
    if (res.networkError) {
      this.lastError = this.redactMessage(res.error || LICENSE_REASON.network, [key]);
      // Offline grace: cached, same-machine, unexpired license keeps working.
      if (this.license && isLicenseLocallyValid(this.license, this.machineId, now)) {
        this.needsGate = false;
        this.reason = "";
        // Do NOT refresh verifiedAt on offline grace.
        this.emit();
        return true;
      }
      this.needsGate = true;
      this.reason =
        this.license?.status === "expired"
          ? LICENSE_REASON.expired
          : LICENSE_REASON.network;
      this.emit();
      return false;
    }
    const json = res.json;
    if (json && json.ok === true) {
      if (json.machine && String(json.machine) !== this.machineId) {
        this.failWith(key, "bound-other", LICENSE_REASON.boundOther);
        return false;
      }
      const next = licenseFromApiResponse(key, this.machineId, this.machineLabel, json, now);
      if (!next.permanent && next.expiresAt !== null && next.expiresAt <= now) {
        this.failWith(key, "expired", LICENSE_REASON.expired);
        return false;
      }
      this.license = next;
      this.needsGate = false;
      this.reason = "";
      this.lastError = "";
      writeStoredLicense(this.storage, next);
      this.emit();
      return true;
    }
    const errorText = String(json?.error ?? res.error ?? "卡密验证失败");
    const classified = classifyLicenseError(errorText, json);
    const status: LicenseStoredStatus =
      classified.kind === "expired"
        ? "expired"
        : classified.kind === "banned"
          ? "banned"
          : classified.kind === "disabled" ||
              classified.kind === "unbound"
            ? "disabled"
            : classified.kind === "bound-other"
              ? "bound-other"
              : "invalid";
    this.failWith(key, status, this.redactMessage(classified.reason, [key]));
    return false;
  }

  private failWith(key: string, status: LicenseStoredStatus, reason: string): void {
    const now = this.now();
    const prev = this.license;
    const cleared: StoredLicense = {
      key: key || prev?.key || "",
      machineId: this.machineId,
      machineLabel: this.machineLabel,
      status,
      expiresAt: prev?.expiresAt ?? null,
      verifiedAt: prev?.verifiedAt ?? 0,
      plan: prev?.plan ?? "",
      permanent: false,
    };
    this.license = cleared;
    this.needsGate = true;
    this.reason = this.redactMessage(reason, [key]);
    this.lastError = this.reason;
    writeStoredLicense(this.storage, cleared);
    // Keep `now` referenced for parity with other state transitions.
    void now;
    this.emit();
  }

  /** First-time activation / re-submitting a card key (`/activate`). */
  async activate(rawKey: string): Promise<LicenseSnapshot> {
    const key = normalizeLicenseKey(rawKey);
    if (!key) {
      this.lastError = "请先输入卡密";
      this.emit();
      return this.getSnapshot();
    }
    // Remember an existing same-machine valid license so a typo while
    //「更换卡密」never locks a paying user out of the app.
    const prevValid =
      this.license && isLicenseLocallyValid(this.license, this.machineId, this.now())
        ? { ...this.license }
        : null;
    this.verifying = true;
    this.lastError = "";
    this.emit();
    try {
      const res = await this.postWithFallback("/activate", key);
      this.verifying = false;
      this.applyServerResult(key, res);
    } catch (e) {
      this.verifying = false;
      this.lastError = this.redactMessage(
        e instanceof Error ? e.message : "卡密验证失败",
        [key],
      );
      this.applyServerResult(key, {
        networkError: true,
        status: 0,
        json: null,
        error: this.lastError,
      });
    }
    if (!this.getSnapshot().licensed && prevValid) {
      // New key rejected / unreachable: keep the existing valid license
      // cached; the gate stays open with the honest error until cancelled.
      const reason = this.reason;
      this.license = prevValid;
      writeStoredLicense(this.storage, prevValid);
      this.needsGate = true;
      this.reason = reason;
      this.emit();
    }
    return this.getSnapshot();
  }

  /** Silent re-verification of the cached key (`/check`). */
  async verifyNow(): Promise<LicenseSnapshot> {
    const key = this.license?.key ?? "";
    if (!key) {
      this.needsGate = true;
      this.reason = LICENSE_REASON.none;
      this.emit();
      return this.getSnapshot();
    }
    this.verifying = true;
    this.emit();
    try {
      const res = await this.postWithFallback("/check", key);
      this.verifying = false;
      this.lastError = res.networkError
        ? this.redactMessage(res.error || LICENSE_REASON.network, [key])
        : "";
      this.applyServerResult(key, res);
    } catch (e) {
      this.verifying = false;
      this.lastError = this.redactMessage(
        e instanceof Error ? e.message : "卡密验证失败",
        [key],
      );
      this.applyServerResult(key, {
        networkError: true,
        status: 0,
        json: null,
        error: this.lastError,
      });
    }
    return this.getSnapshot();
  }

  /** True when the periodic 6h online re-check is due. */
  reverifyDue(): boolean {
    const lic = this.license;
    if (!lic || !lic.key || lic.status !== "valid") return false;
    const now = this.now();
    if (!isLicenseLocallyValid(lic, this.machineId, now)) return true;
    return now - lic.verifiedAt >= LICENSE_REVERIFY_INTERVAL_MS;
  }

  /** Launch check (always when a cached key exists) / periodic 6h tick. */
  async checkIfNeeded(opts?: { launch?: boolean }): Promise<LicenseSnapshot> {
    if (!this.license?.key) return this.getSnapshot();
    if (opts?.launch || this.reverifyDue()) return this.verifyNow();
    return this.getSnapshot();
  }
}

/* ------------------------------------------------------------------ */
/* Machine identity + singleton hook helpers                          */
/* ------------------------------------------------------------------ */

export type MachineIdentity = { machineId: string; machineLabel: string };

function fallbackMachineIdentity(storage: LicenseKeyValueStorage | null): MachineIdentity {
  let id = "";
  try {
    id = storage?.getItem(LICENSE_MACHINE_STORAGE_KEY) ?? "";
  } catch {
    id = "";
  }
  if (!id) {
    id = `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      storage?.setItem(LICENSE_MACHINE_STORAGE_KEY, id);
    } catch {
      /* ignore */
    }
  }
  return { machineId: id, machineLabel: "" };
}

/** Resolve the native privacy-safe device fingerprint (Android/Windows). */
export async function resolveMachineIdentity(): Promise<MachineIdentity> {
  const w = bridgeWindow() as (LicenseBridgeWindow & {
    MuseAndroid?: { getLicenseMachine?: () => string };
    MuseDesktop?: { getLicenseMachine?: () => string | Promise<string> };
  }) | null;
  try {
    const android = w?.MuseAndroid;
    if (android && typeof android.getLicenseMachine === "function") {
      const raw = await android.getLicenseMachine();
      const o = JSON.parse(String(raw)) as { machineId?: string; machineLabel?: string };
      if (o.machineId) {
        return {
          machineId: String(o.machineId),
          machineLabel: String(o.machineLabel ?? ""),
        };
      }
    }
    const desktop = w?.MuseDesktop;
    if (desktop && typeof desktop.getLicenseMachine === "function") {
      const raw = await desktop.getLicenseMachine();
      const o = JSON.parse(String(raw)) as { machineId?: string; machineLabel?: string };
      if (o.machineId) {
        return {
          machineId: String(o.machineId),
          machineLabel: String(o.machineLabel ?? ""),
        };
      }
    }
  } catch {
    /* fall through to web id */
  }
  return fallbackMachineIdentity(defaultStorage());
}

let singletonManager: LicenseManager | null = null;
let singletonLoading: Promise<LicenseManager> | null = null;

/** Lazily create the shared LicenseManager (identity resolved once). */
export function getLicenseManager(): Promise<LicenseManager> {
  if (singletonManager) return Promise.resolve(singletonManager);
  if (!singletonLoading) {
    singletonLoading = resolveMachineIdentity().then((ident) => {
      singletonManager = new LicenseManager({
        storage: defaultStorage(),
        machineId: ident.machineId,
        machineLabel: ident.machineLabel,
      });
      return singletonManager;
    });
  }
  return singletonLoading;
}

/** Test seam: swap / reset the shared manager. */
export function __setLicenseManagerForTests(m: LicenseManager | null): void {
  singletonManager = m;
  singletonLoading = m ? Promise.resolve(m) : null;
}
