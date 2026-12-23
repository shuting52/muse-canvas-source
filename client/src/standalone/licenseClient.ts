// v0.13.4 — Hardened client licensing, anti-brute-force cooldown fully removed.
// v0.13.4: the client-side 防爆破冷却倒计时 is completely gone:
// LICENSE_BACKOFF_SECONDS = [], LICENSE_COOLDOWN_ENABLED = false,
// recordActivateFailure never locks, readCooldownState always returns unlocked
// and purges any legacy muse-canvas-license-cooldown-v1 record on startup.
// v0.11.3 — Hardened client licensing (防重签 / 加密存储 / Ed25519).
// v0.11.3: embeds the owner's real Ed25519 SPKI public key; any response that
// carries a `token` field must pass strict Ed25519 signature + exp + mh checks.
// Legacy responses WITHOUT `token` stay compatible while
// LICENSE_REQUIRE_ED25519_TOKEN = false (flip to true after the hardened
// Worker is live to lock out unsigned legacy responses).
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
import { ed25519 } from "@noble/curves/ed25519";
import { sha256 as nobleSha256 } from "@noble/hashes/sha256";

export const LICENSE_STORAGE_KEY = "muse-canvas-license-v1";
export const LICENSE_MACHINE_STORAGE_KEY = "muse-canvas-machine-id-v1";
export const LICENSE_COOLDOWN_STORAGE_KEY = "muse-canvas-license-cooldown-v1";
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
 * v0.13.4: anti-brute-force cooldown disabled completely per the user's direct
 * request. No waiting, no countdown, no persisted lock — the button is only
 * briefly disabled while a single HTTP request is in flight (正在验证卡密…).
 */
export const LICENSE_BACKOFF_SECONDS: readonly number[] = [];
export const LICENSE_COOLDOWN_ENABLED = false;

/**
 * v0.11.3: the owner's REAL Ed25519 public key (SPKI DER, Base64) of the
 * hardened license Worker. Public key only — safe to bundle in the client.
 * Every server response that contains a `token` field is verified strictly
 * against this key (signature + exp + mh); any mismatch/tamper rejects.
 */
export const LICENSE_ED25519_PUBLIC_KEY_B64 =
  "MCowBQYDK2VwAyEAf6gu+QXPNrnX6Afc8Bw/fEHlpIzE8Z3mp/zZbos68ic=";

/**
 * v0.11.3: explicit rollout flag for the Ed25519 session token.
 *
 * - `false` (current): a successful server answer WITHOUT a `token` field is
 *   still accepted so paying users are NOT locked out while the legacy server
 *   is live and the hardened Cloudflare Worker has not been deployed yet.
 * - `true`: every successful answer MUST carry a valid signed `token`; legacy
 *   unsigned responses are rejected (use only once the new Worker is live).
 *
 * Responses that DO carry a `token` field are always strictly verified,
 * regardless of this flag.
 */
export const LICENSE_REQUIRE_ED25519_TOKEN = false;

export const LICENSE_TAMPERED_REASON = "检测到安装包被篡改，请从官方渠道重新安装";
export const LICENSE_TOKEN_INVALID_REASON = "授权令牌校验失败，请重新验证";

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
  tampered: LICENSE_TAMPERED_REASON,
  tokenInvalid: LICENSE_TOKEN_INVALID_REASON,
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
  /** v0.11.2 hardened server additions (ignored by old clients). */
  token?: string;
  token_exp?: number;
  retry_after?: number;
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
  /** v0.11.2: false when the running APK signature is not our pinned cert. */
  integrityOk: boolean;
  /** v0.11.2: anti-brute-force cooldown snapshot (epoch ms + countdown). */
  cooldownUntil: number;
  cooldownFailures: number;
  cooldownRemainingSec: number;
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
  // v0.14.7: once activated & saved on this device, a missing/0 expiry stays
  // unlocked — only an explicit server expired/invalid/revoked/disabled/banned
  // answer (or a stored status other than valid) may re-open the gate.
  if (typeof lic.expiresAt === "number" && lic.expiresAt > 0) return lic.expiresAt > nowMs;
  return true;
}

export function parseStoredLicenseJson(raw: string | null | undefined): StoredLicense | null {
  if (!raw) return null;
  try {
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

export function readStoredLicense(
  storage: LicenseKeyValueStorage | null | undefined,
): StoredLicense | null {
  if (!storage) return null;
  try {
    return parseStoredLicenseJson(storage.getItem(LICENSE_STORAGE_KEY));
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
/* v0.11.2: anti-brute-force cooldown (3s → 10s → 30s → 60s → 300s)   */
/* ------------------------------------------------------------------ */

/** Note: real brute-force enforcement belongs on the hardened server. */
export type LicenseCooldownState = {
  /** Consecutive failed `/activate` attempts. */
  failures: number;
  /** Epoch ms until which `/activate` is blocked (0 when not locked). */
  lockedUntil: number;
  updatedAt: number;
};

export function emptyCooldownState(): LicenseCooldownState {
  return { failures: 0, lockedUntil: 0, updatedAt: 0 };
}

export function computeBackoffSeconds(_consecutiveFailures: number): number {
  return 0; // v0.13.4: cooldown disabled
}

/**
 * v0.13.4: delete any legacy cooldown record (plain localStorage or inside the
 * AndroidKeyStore encrypted envelope) while preserving the license record.
 */
export function purgeLegacyCooldown(
  storage: LicenseKeyValueStorage | null | undefined,
): boolean {
  if (!storage) return false;
  try {
    if (storage.getItem(LICENSE_COOLDOWN_STORAGE_KEY) !== null) {
      storage.removeItem(LICENSE_COOLDOWN_STORAGE_KEY);
      return true;
    }
  } catch {
    /* ignore: nothing to purge */
  }
  return false;
}

export function parseCooldownState(raw: string | null | undefined): LicenseCooldownState {
  if (!raw) return emptyCooldownState();
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    if (!o || typeof o !== "object") return emptyCooldownState();
    const failures =
      typeof o.failures === "number" && Number.isFinite(o.failures) && o.failures > 0
        ? Math.floor(o.failures)
        : 0;
    const lockedUntil =
      typeof o.lockedUntil === "number" && Number.isFinite(o.lockedUntil) && o.lockedUntil > 0
        ? o.lockedUntil
        : 0;
    const updatedAt =
      typeof o.updatedAt === "number" && Number.isFinite(o.updatedAt) ? o.updatedAt : 0;
    return { failures, lockedUntil, updatedAt };
  } catch {
    return emptyCooldownState();
  }
}

export function readCooldownState(
  storage: LicenseKeyValueStorage | null | undefined,
): LicenseCooldownState {
  // v0.13.4: cooldown disabled — always unlocked, and purge any legacy record.
  purgeLegacyCooldown(storage);
  return emptyCooldownState();
}

export function writeCooldownState(
  _storage: LicenseKeyValueStorage | null | undefined,
  _state: LicenseCooldownState,
): void {
  // v0.13.4: no-op — the cooldown record is never written again.
}

export function cooldownRemainingMs(state: LicenseCooldownState, nowMs: number): number {
  return Math.max(0, Math.round(state.lockedUntil - nowMs));
}

export function cooldownRemainingSeconds(state: LicenseCooldownState, nowMs: number): number {
  const ms = cooldownRemainingMs(state, nowMs);
  return ms > 0 ? Math.ceil(ms / 1000) : 0;
}

export function recordActivateFailure(
  _state: LicenseCooldownState,
  nowMs: number,
): LicenseCooldownState {
  // v0.13.4: never locks — lockedUntil stays 0.
  return { failures: 0, lockedUntil: 0, updatedAt: nowMs };
}

export function resetCooldownState(nowMs = 0): LicenseCooldownState {
  return { failures: 0, lockedUntil: 0, updatedAt: nowMs };
}


/* ------------------------------------------------------------------ */
/* v0.11.2: Ed25519 session token verification (hardened Worker)      */
/* ------------------------------------------------------------------ */

/** Token payload issued by /workspace/license-server-hardened. */
export type LicenseTokenPayload = {
  kh: string;
  mh: string;
  tier: string;
  perm: boolean;
  exp: number;
  iat: number;
  jti: string;
};

export type VerifyServerTokenResult =
  | { valid: true; payload: LicenseTokenPayload }
  | { valid: false; error: string };

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** UTF-8 encode with a manual fallback (never throws if TextEncoder is absent). */
function utf8Encode(text: string): Uint8Array {
  try {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text);
  } catch {
    /* fall through to manual encoder */
  }
  const out: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const c2 = text.charCodeAt((i += 1));
      const cp = 0x10000 + ((c - 0xd800) << 10) + (c2 - 0xdc00);
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  return new Uint8Array(out);
}

/** UTF-8 decode with a manual fallback (never throws if TextDecoder is absent). */
function utf8Decode(bytes: Uint8Array): string {
  try {
    if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes);
  } catch {
    /* fall through to manual decoder */
  }
  let out = "";
  for (let i = 0; i < bytes.length; ) {
    const b1 = bytes[i++] ?? 0;
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
    } else if (b1 >= 0xc0 && b1 < 0xe0 && i < bytes.length) {
      const b2 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if (b1 >= 0xe0 && b1 < 0xf0 && i + 1 < bytes.length) {
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f));
    } else if (b1 >= 0xf0 && i + 2 < bytes.length) {
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      const b4 = bytes[i++] ?? 0;
      const cp = ((b1 & 0x07) << 18) | ((b2 & 0x3f) << 12) | ((b3 & 0x3f) << 6) | (b4 & 0x3f);
      const off = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (off >> 10), 0xdc00 + (off & 0x3ff));
    }
  }
  return out;
}

function base64ToBytes(input: string, allowUrlSafe = false): Uint8Array {
  let s = String(input ?? "").trim();
  if (allowUrlSafe || s.includes("-") || s.includes("_")) {
    s = s.replace(/-/g, "+").replace(/_/g, "/");
  }
  const pad = s.length % 4 ? "=".repeat(4 - (s.length % 4)) : "";
  const normalized = s + pad;
  // Prefer atob when present; fall back to a tiny pure-JS decoder so an
  // old/quirky Android WebView can never crash on atob.
  try {
    if (typeof atob === "function") {
      const bin = atob(normalized);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
      return out;
    }
  } catch {
    /* fall through to the manual decoder (also throws on bad input) */
  }
  const clean = normalized.replace(/=+$/, "");
  if (!clean || /[^A-Za-z0-9+/]/.test(clean)) throw new Error("invalid base64");
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < clean.length; i += 1) {
    const idx = B64_ALPHABET.indexOf(clean[i] ?? "");
    if (idx < 0) throw new Error("invalid base64");
    buffer = (buffer << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i += 1) hex += bytes[i]!.toString(16).padStart(2, "0");
  return hex;
}

async function sha256HexText(text: string): Promise<string> {
  const data = utf8Encode(text);
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle && typeof subtle.digest === "function") {
      const buf = await subtle.digest("SHA-256", data);
      return bytesToHex(new Uint8Array(buf));
    }
  } catch {
    /* fall back to @noble/hashes */
  }
  return bytesToHex(nobleSha256(data));
}

/**
 * The hardened Worker stores `mh = sha256("license-machine:v1:" + machine)`.
 * The client's `machineId` is what it sends as `machine`.
 */
export async function computeLicenseMachineHash(machineId: string): Promise<string> {
  return sha256HexText(`license-machine:v1:${String(machineId ?? "").trim()}`);
}

const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

function ed25519RawPublicKey(spki: Uint8Array): Uint8Array | null {
  if (spki.length === 32) return spki;
  if (spki.length === 44) {
    for (let i = 0; i < ED25519_SPKI_PREFIX.length; i += 1) {
      if (spki[i] !== ED25519_SPKI_PREFIX[i]) return null;
    }
    return spki.slice(ED25519_SPKI_PREFIX.length);
  }
  return null;
}

async function verifyEd25519Signature(
  spkiBytes: Uint8Array,
  sigBytes: Uint8Array,
  messageBytes: Uint8Array,
): Promise<boolean> {
  // Web Crypto Ed25519 first (Chromium 113+ / modern WebView).
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle && typeof subtle.importKey === "function" && typeof subtle.verify === "function") {
      const key = await subtle.importKey(
        "spki",
        spkiBytes as unknown as BufferSource,
        { name: "Ed25519" } as AlgorithmIdentifier,
        false,
        ["verify"],
      );
      const ok = await subtle.verify(
        { name: "Ed25519" } as AlgorithmIdentifier,
        key,
        sigBytes as unknown as BufferSource,
        messageBytes as unknown as BufferSource,
      );
      return Boolean(ok);
    }
  } catch {
    /* fall through to pure @noble/curves verify */
  }
  const raw = ed25519RawPublicKey(spkiBytes);
  if (!raw) return false;
  try {
    return ed25519.verify(sigBytes, messageBytes, raw);
  } catch {
    return false;
  }
}

/**
 * Strictly verify a hardened-server session token:
 *   token = base64url(header) . base64url(payload) . base64url(sig)
 * Ed25519 signature over `header.payload`, unexpired `exp`, valid claims, and
 * (when `opts.machineHash` is given) `payload.mh === machineHash`.
 */
export async function verifyServerToken(
  token: string,
  publicKeySpkiB64: string,
  opts?: { machineHash?: string; nowMs?: number },
): Promise<VerifyServerTokenResult> {
  const keyText = String(publicKeySpkiB64 ?? "").trim();
  if (!keyText) return { valid: false, error: "未配置验签公钥" };
  const rawToken = String(token ?? "").trim();
  if (!rawToken || rawToken.length > 4096) return { valid: false, error: "令牌格式错误" };
  const parts = rawToken.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    return { valid: false, error: "令牌格式错误" };
  }
  const [headerPart, payloadPart, sigPart] = parts as [string, string, string];
  let payload: Record<string, unknown>;
  try {
    const header = JSON.parse(
      utf8Decode(base64ToBytes(headerPart, true)),
    ) as Record<string, unknown>;
    if (!header || header.alg !== "Ed25519" || header.typ !== "MLT") {
      return { valid: false, error: "令牌格式错误" };
    }
    payload = JSON.parse(
      utf8Decode(base64ToBytes(payloadPart, true)),
    ) as Record<string, unknown>;
  } catch {
    return { valid: false, error: "令牌格式错误" };
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { valid: false, error: "令牌内容无效" };
  }
  const { kh, mh, tier, perm, exp, iat, jti } = payload as Record<string, unknown>;
  const validShape =
    typeof kh === "string" && /^[0-9a-f]{16}$/.test(kh) &&
    typeof mh === "string" && /^[0-9a-f]{64}$/.test(mh) &&
    typeof tier === "string" && tier.length > 0 && tier.length <= 32 &&
    typeof perm === "boolean" &&
    typeof exp === "number" && Number.isInteger(exp) && exp > 0 &&
    typeof iat === "number" && Number.isInteger(iat) && iat > 0 &&
    typeof jti === "string" && /^[0-9a-f]{16,64}$/.test(jti);
  if (!validShape) return { valid: false, error: "令牌内容无效" };

  let spkiBytes: Uint8Array;
  let sigBytes: Uint8Array;
  try {
    spkiBytes = base64ToBytes(keyText);
    sigBytes = base64ToBytes(sigPart, true);
  } catch {
    return { valid: false, error: "令牌签名无效" };
  }
  if (sigBytes.length !== 64) return { valid: false, error: "令牌签名无效" };
  const signingInput = utf8Encode(`${headerPart}.${payloadPart}`);
  const sigOk = await verifyEd25519Signature(spkiBytes, sigBytes, signingInput);
  if (!sigOk) return { valid: false, error: "令牌签名无效" };

  const nowMs = typeof opts?.nowMs === "number" ? opts.nowMs : Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  if ((exp as number) <= nowSec) return { valid: false, error: "令牌已过期" };
  if ((iat as number) > nowSec + 300) return { valid: false, error: "令牌内容无效" };
  if (opts?.machineHash && mh !== opts.machineHash) {
    return { valid: false, error: "令牌与当前设备不匹配" };
  }
  return {
    valid: true,
    payload: {
      kh: kh as string,
      mh: mh as string,
      tier: tier as string,
      perm: perm as boolean,
      exp: exp as number,
      iat: iat as number,
      jti: jti as string,
    },
  };
}

/* ------------------------------------------------------------------ */
/* v0.11.2: encrypted native license storage adapter + migration      */
/* ------------------------------------------------------------------ */

export type NativeLicenseStorageBridge = {
  loadLicenseRecord?: () => string;
  saveLicenseRecord?: (json: string) => boolean;
  clearLicenseRecord?: () => boolean;
};

type LicenseStorageEnvelope = {
  v: 1;
  license: string | null;
  cooldown: string | null;
};

/**
 * Wrap the Android native encrypted bridge (Keystore AES-256-GCM) as a key-value
 * storage for LicenseManager. The native record holds the license JSON; any
 * legacy cooldown field is stripped on startup (v0.13.4) while the license is
 * preserved. Older plain license JSON is read transparently.
 */
export function createNativeLicenseStorage(
  bridge: NativeLicenseStorageBridge | null | undefined,
): LicenseKeyValueStorage | null {
  if (
    !bridge ||
    typeof bridge.loadLicenseRecord !== "function" ||
    typeof bridge.saveLicenseRecord !== "function"
  ) {
    return null;
  }
  let loaded = false;
  const env: LicenseStorageEnvelope = { v: 1, license: null, cooldown: null };
  const ensureLoaded = () => {
    if (loaded) return;
    loaded = true;
    try {
      const raw = String(bridge.loadLicenseRecord!() ?? "");
      if (!raw) return;
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = null;
      }
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const o = parsed as Record<string, unknown>;
        if (o.v === 1 || "license" in o || "cooldown" in o) {
          env.license = typeof o.license === "string" ? o.license : null;
          // v0.13.4: cooldown disabled — drop the field and rewrite the
          // envelope without it (license record preserved untouched).
          const hadCooldown = "cooldown" in o && o.cooldown !== null && o.cooldown !== undefined;
          env.cooldown = null;
          if (hadCooldown) {
            try {
              bridge.saveLicenseRecord!(JSON.stringify(env));
            } catch {
              /* ignore: in-memory copy stays stripped for this session */
            }
          }
          return;
        }
        // Plain license JSON record written directly (v0.11.2 pre-envelope).
        env.license = raw;
      }
    } catch {
      /* unreadable native record: start empty (tampered/other device) */
    }
  };
  const persist = () => {
    try {
      if (env.license === null && env.cooldown === null) {
        if (typeof bridge.clearLicenseRecord === "function") bridge.clearLicenseRecord();
        else bridge.saveLicenseRecord!("");
      } else {
        bridge.saveLicenseRecord!(JSON.stringify(env));
      }
    } catch {
      /* ignore: in-memory envelope still serves this session */
    }
  };
  return {
    getItem(key: string): string | null {
      ensureLoaded();
      if (key === LICENSE_STORAGE_KEY) return env.license;
      // v0.13.4: cooldown entry is never exposed again.
      if (key === LICENSE_COOLDOWN_STORAGE_KEY) return null;
      return null;
    },
    setItem(key: string, value: string): void {
      ensureLoaded();
      const v = String(value);
      if (key === LICENSE_STORAGE_KEY) {
        env.license = v;
        persist();
      }
      // v0.13.4: LICENSE_COOLDOWN_STORAGE_KEY writes are ignored.
    },
    removeItem(key: string): void {
      ensureLoaded();
      if (key === LICENSE_STORAGE_KEY) {
        env.license = null;
        persist();
      } else if (key === LICENSE_COOLDOWN_STORAGE_KEY) {
        env.cooldown = null;
        persist();
      }
    },
  };
}

export function hasNativeEncryptedLicenseStorage(): boolean {
  try {
    const android = bridgeWindow()?.MuseAndroid;
    return Boolean(
      android &&
        typeof android.loadLicenseRecord === "function" &&
        typeof android.saveLicenseRecord === "function",
    );
  } catch {
    return false;
  }
}

/** Prefer the Android encrypted native bridge; localStorage elsewhere. */
export function createPreferredLicenseStorage(): LicenseKeyValueStorage | null {
  try {
    const native = createNativeLicenseStorage(bridgeWindow()?.MuseAndroid);
    if (native) return native;
  } catch {
    /* bridge quirks must never crash app startup: use localStorage */
  }
  return defaultStorage();
}

export type LegacyStorageMigrationResult = {
  migratedLicense: boolean;
  migratedCooldown: boolean;
  removedPlaintextLicense: boolean;
  removedPlaintextCooldown: boolean;
  skippedReason: string;
};

/**
 * Move an existing valid `localStorage` license (same machineId only) into the
 * encrypted native storage and delete the plaintext localStorage copy. A
 * copied/foreign-machine or malformed record is rejected cleanly (never
 * migrated) and its plaintext copy is still removed.
 */
export function migrateLegacyLicenseStorage(
  targetStorage: LicenseKeyValueStorage | null | undefined,
  machineId: string,
  legacyStorage: LicenseKeyValueStorage | null | undefined = defaultStorage(),
): LegacyStorageMigrationResult {
  const result: LegacyStorageMigrationResult = {
    migratedLicense: false,
    migratedCooldown: false,
    removedPlaintextLicense: false,
    removedPlaintextCooldown: false,
    skippedReason: "",
  };
  if (!targetStorage || !legacyStorage || targetStorage === legacyStorage) return result;

  let rawLicense: string | null = null;
  try {
    rawLicense = legacyStorage.getItem(LICENSE_STORAGE_KEY);
  } catch {
    rawLicense = null;
  }
  if (rawLicense) {
    const stored = parseStoredLicenseJson(rawLicense);
    if (stored && stored.key && stored.machineId === machineId) {
      let existing: StoredLicense | null = null;
      try {
        existing = parseStoredLicenseJson(targetStorage.getItem(LICENSE_STORAGE_KEY));
      } catch {
        existing = null;
      }
      const existingUsable = existing && existing.key && existing.machineId === machineId;
      if (!existingUsable || stored.verifiedAt >= (existing?.verifiedAt ?? 0)) {
        try {
          targetStorage.setItem(LICENSE_STORAGE_KEY, rawLicense);
          result.migratedLicense = true;
        } catch {
          /* keep going: plaintext copy cleanup still applies */
        }
      }
    } else {
      result.skippedReason = stored ? "machine-mismatch" : "invalid-record";
    }
    try {
      legacyStorage.removeItem(LICENSE_STORAGE_KEY);
      result.removedPlaintextLicense = true;
    } catch {
      /* ignore */
    }
  }

  // v0.13.4: cooldown disabled — never migrate a cooldown record; delete any
  // leftover plaintext cooldown and strip any cooldown inside the native store.
  let rawCooldown: string | null = null;
  try {
    rawCooldown = legacyStorage.getItem(LICENSE_COOLDOWN_STORAGE_KEY);
  } catch {
    rawCooldown = null;
  }
  if (rawCooldown !== null) {
    try {
      legacyStorage.removeItem(LICENSE_COOLDOWN_STORAGE_KEY);
      result.removedPlaintextCooldown = true;
    } catch {
      /* ignore */
    }
  }
  purgeLegacyCooldown(targetStorage);
  return result;
}

/* ------------------------------------------------------------------ */
/* HTTP transport (Android OkHttp async bridge / Windows IPC / fetch) */
/* ------------------------------------------------------------------ */

type LicenseBridgeWindow = Window & {
  MuseAndroid?: {
    licensePostAsync?: (reqId: string, url: string, bodyJson: string) => void;
    getLicenseMachine?: () => string;
    verifyAppIntegrity?: () => boolean;
    isDebuggable?: () => boolean;
    loadLicenseRecord?: () => string;
    saveLicenseRecord?: (json: string) => boolean;
    clearLicenseRecord?: () => boolean;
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
  /** v0.11.2: false blocks license unlock (APK signature pin mismatch). */
  integrityOk?: boolean;
  /** v0.11.3: optional override of LICENSE_REQUIRE_ED25519_TOKEN (tests/rollout). */
  requireEd25519Token?: boolean;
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
  private integrityOk: boolean;
  private requireEd25519Token: boolean;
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
    this.integrityOk = opts.integrityOk !== false;
    this.requireEd25519Token = opts.requireEd25519Token ?? LICENSE_REQUIRE_ED25519_TOKEN;
    if (opts.onChange) this.listeners.add(opts.onChange);
    // v0.13.4: purge any leftover anti-brute-force cooldown on startup.
    purgeLegacyCooldown(this.storage);
    this.hydrateFromStorage();
  }

  private hydrateFromStorage(): void {
    const stored = readStoredLicense(this.storage);
    const now = this.now();
    if (!this.integrityOk) {
      // APK signature pin mismatch (repacked / re-signed): never unlock even
      // if a cached record looks valid.
      this.license = stored;
      this.needsGate = true;
      this.reason = LICENSE_REASON.tampered;
      this.lastError = LICENSE_REASON.tampered;
      return;
    }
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
      licensed:
        this.integrityOk && !this.needsGate && this.license?.status === "valid",
      needsGate: this.needsGate,
      reason: this.reason,
      license: this.license ? { ...this.license } : null,
      machineId: this.machineId,
      machineLabel: this.machineLabel,
      verifying: this.verifying,
      lastError: this.lastError,
      integrityOk: this.integrityOk,
      // v0.13.4: cooldown removed — always unlocked.
      cooldownUntil: 0,
      cooldownFailures: 0,
      cooldownRemainingSec: 0,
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
    this.reason = this.integrityOk
      ? reason ?? this.reason ?? LICENSE_REASON.none
      : LICENSE_REASON.tampered;
    this.emit();
  }

  /** Close the gate again (cancel「更换卡密」 when already licensed). */
  closeGateIfLicensed(): void {
    if (!this.integrityOk) return;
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
  private async applyServerResult(
    key: string,
    res: LicenseTransportResult,
  ): Promise<boolean> {
    const now = this.now();
    if (!this.integrityOk) {
      this.needsGate = true;
      this.reason = LICENSE_REASON.tampered;
      this.lastError = LICENSE_REASON.tampered;
      this.emit();
      return false;
    }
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
    // v0.14.7: 429 / 5xx / empty / unparseable responses are transient — never
    // an explicit revocation. Keep an already-activated license unlocked.
    const transientHttp = res.status === 0 || res.status === 429 || res.status >= 500;
    if (!json || transientHttp) {
      this.lastError = this.redactMessage(
        res.error || (res.status ? `卡密服务器暂时异常（HTTP ${res.status}）` : LICENSE_REASON.network),
        [key],
      );
      if (this.license && isLicenseLocallyValid(this.license, this.machineId, now)) {
        this.needsGate = false;
        this.reason = "";
        this.emit();
        return true;
      }
      this.needsGate = true;
      this.reason =
        this.license?.status === "expired" ? LICENSE_REASON.expired : this.lastError;
      this.emit();
      return false;
    }
    if (json && json.ok === true) {
      if (json.machine && String(json.machine) !== this.machineId) {
        this.failWith(key, "bound-other", LICENSE_REASON.boundOther);
        return false;
      }
      // v0.11.3: if the response carries a `token` field, it MUST pass strict
      // Ed25519 verification (signature + exp > now + mh === machineHash).
      // A present-but-empty/malformed/tampered token is rejected immediately —
      // there is no fallback to unlocking without a valid token.
      // Responses WITHOUT `token` stay compatible while the rollout flag is
      // false; with LICENSE_REQUIRE_ED25519_TOKEN = true they are locked out.
      const hasTokenField = json.token !== undefined && json.token !== null;
      if (hasTokenField || this.requireEd25519Token) {
        const serverToken = typeof json.token === "string" ? json.token.trim() : "";
        const machineHash = await computeLicenseMachineHash(this.machineId);
        const verified: VerifyServerTokenResult = serverToken
          ? await verifyServerToken(serverToken, LICENSE_ED25519_PUBLIC_KEY_B64, {
              machineHash,
              nowMs: now,
            })
          : { valid: false, error: "令牌格式错误" };
        if (!verified.valid) {
          this.failWith(
            key,
            "invalid",
            `${LICENSE_REASON.tokenInvalid}：${verified.error}`,
          );
          return false;
        }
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
    // v0.14.7: only an EXPLICIT license rejection may lock the gate. Unrecognized
    // server/application errors keep a locally valid activation unlocked.
    if (classified.kind === "unknown") {
      this.lastError = this.redactMessage(classified.reason, [key]);
      if (this.license && isLicenseLocallyValid(this.license, this.machineId, now)) {
        this.needsGate = false;
        this.reason = "";
        this.emit();
        return true;
      }
      this.needsGate = true;
      this.reason = this.lastError;
      this.emit();
      return false;
    }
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
    if (!this.integrityOk) {
      this.needsGate = true;
      this.reason = LICENSE_REASON.tampered;
      this.lastError = LICENSE_REASON.tampered;
      this.emit();
      return this.getSnapshot();
    }
    const key = normalizeLicenseKey(rawKey);
    if (!key) {
      this.lastError = "请先输入卡密";
      this.emit();
      return this.getSnapshot();
    }
    // v0.13.4: no cooldown / no waiting — only avoid a duplicate concurrent
    // HTTP request while one activation is actively in flight.
    if (this.verifying) return this.getSnapshot();
    // Remember an existing same-machine valid license so a typo while
    //「更换卡密」never locks a paying user out of the app.
    const prevValid =
      this.license && isLicenseLocallyValid(this.license, this.machineId, this.now())
        ? { ...this.license }
        : null;
    this.verifying = true;
    this.lastError = "";
    this.emit();
    let res: LicenseTransportResult;
    try {
      res = await this.postWithFallback("/activate", key);
    } catch (e) {
      res = {
        networkError: true,
        status: 0,
        json: null,
        error: this.redactMessage(
          e instanceof Error ? e.message : "卡密验证失败",
          [key],
        ),
      };
    }
    this.verifying = false;
    await this.applyServerResult(key, res);
    // v0.13.4: cooldown disabled — failures never lock or delay a retry.
    if (!this.getSnapshot().licensed && prevValid) {
      // New key rejected / unreachable: keep the existing valid license
      // cached; the gate stays open with the honest error until cancelled.
      const reason = this.reason;
      this.license = prevValid;
      writeStoredLicense(this.storage, prevValid);
      this.needsGate = true;
      this.reason = reason;
    }
    this.emit();
    return this.getSnapshot();
  }

  /** Silent re-verification of the cached key (`/check`). */
  async verifyNow(): Promise<LicenseSnapshot> {
    if (!this.integrityOk) {
      this.needsGate = true;
      this.reason = LICENSE_REASON.tampered;
      this.lastError = LICENSE_REASON.tampered;
      this.emit();
      return this.getSnapshot();
    }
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
      await this.applyServerResult(key, res);
    } catch (e) {
      this.verifying = false;
      this.lastError = this.redactMessage(
        e instanceof Error ? e.message : "卡密验证失败",
        [key],
      );
      await this.applyServerResult(key, {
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
    if (!this.integrityOk) return false;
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

  /** Explicit re-bind is never automatic: activate() is only called by user action. */
  boundKey(): string {
    return this.license?.key ?? "";
  }
}

/* ------------------------------------------------------------------ */
/* Machine identity + singleton hook helpers                          */
/* ------------------------------------------------------------------ */

export type MachineIdentity = {
  machineId: string;
  machineLabel: string;
  integrityOk?: boolean;
};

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
      const o = JSON.parse(String(raw)) as {
        machineId?: string;
        machineLabel?: string;
        integrityOk?: boolean;
        tampered?: boolean;
      };
      if (o.machineId) {
        let integrityOk = true;
        if (typeof o.integrityOk === "boolean") integrityOk = o.integrityOk;
        else if (typeof o.tampered === "boolean") integrityOk = !o.tampered;
        if (typeof android.verifyAppIntegrity === "function") {
          try {
            integrityOk = integrityOk && Boolean(await android.verifyAppIntegrity());
          } catch {
            /* keep the flag from identityJson */
          }
        }
        return {
          machineId: String(o.machineId),
          machineLabel: String(o.machineLabel ?? ""),
          integrityOk,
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
          integrityOk: true,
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
    singletonLoading = resolveMachineIdentity()
      .catch(() => fallbackMachineIdentity(defaultStorage()))
      .then((ident) => {
        let storage: LicenseKeyValueStorage | null = null;
        try {
          storage = createPreferredLicenseStorage();
        } catch {
          storage = defaultStorage();
        }
        try {
          if (hasNativeEncryptedLicenseStorage()) {
            // v0.11.2: migrate any existing valid localStorage record into the
            // Android encrypted native store and delete the plaintext copy.
            migrateLegacyLicenseStorage(storage, ident.machineId, defaultStorage());
          }
        } catch {
          /* migration is best-effort; never block license manager creation */
        }
        singletonManager = new LicenseManager({
          storage,
          machineId: ident.machineId,
          machineLabel: ident.machineLabel,
          integrityOk: ident.integrityOk !== false,
        });
        return singletonManager;
      });
    singletonLoading.catch((e) => {
      // Last-resort guard: never leave callers hanging on a rejected promise.
      console.error("license manager init failed", e);
      singletonLoading = null;
    });
  }
  return singletonLoading;
}

/** Test seam: swap / reset the shared manager. */
export function __setLicenseManagerForTests(m: LicenseManager | null): void {
  singletonManager = m;
  singletonLoading = m ? Promise.resolve(m) : null;
}
