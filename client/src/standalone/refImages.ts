// v0.14.13 — real reference-image attachments for Muse direct mode.
//
// Root cause fixed here: before v0.14.13 the direct-mode prompt builder only
// wrote the reference node titles into the text prompt ("直连模式暂不支持把
// 本地参考图上传到 Muse 对话") and /chat/stream carried `items:[{type:"text"}]`
// only — so Muse Image 2 / Muse Video 2 generated from text alone and ignored
// every reference image the user uploaded or picked from the reference library.
//
// Muse's own /chat/stream accepts image items in the same request:
//   { type: "image", filename, mime_type, data_base64 }
// (verified format used by open-source Muse clients; JPEG / PNG / GIF / WebP,
// ≤ 2 MiB per image, ≤ 4 MiB whole JSON body). This module turns every canvas
// reference image — local `data:` uploads, `idb-media://` store refs, `blob:`
// local previews, and cross-origin `https://` reference-library URLs — into
// real image items, compresses them to fit the Muse budget, binds them to
// `参考图1…参考图N` in the prompt, and fails honestly (never a silent text-only
// generation) when a reference cannot be loaded.

import { callNativeAsyncBridge } from "./nativeAsync";
import { resolveMediaUrl } from "./mediaStore";

export const MAX_DIRECT_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_DIRECT_CHAT_BODY_BYTES = 4 * 1024 * 1024;
/** Leave room inside the 4 MiB body for the text prompt + JSON scaffolding. */
export const DIRECT_CHAT_TEXT_RESERVE_BYTES = 512 * 1024;
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;
const SUPPORTED_IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const MIME_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
};

export type DirectChatImageItem = {
  type: "image";
  filename: string;
  mime_type: string;
  data_base64: string;
};

export type DirectChatItem = DirectChatImageItem | { type: "text"; text: string };

export type ReferenceBindingEntry = {
  index: number;
  title: string;
  roleLabel: string;
  roleRule: string;
  note: string;
  mimeType?: string;
};

export type ResolvedRefImage = ReferenceBindingEntry & {
  refIndex: number;
  nodeId: string;
  mimeType: string;
  filename: string;
  base64: string;
  byteLength: number;
  sourceKind: "data" | "idb" | "blob" | "http" | "native";
};

type RefLike = {
  nodeId?: unknown;
  title?: unknown;
  type?: unknown;
  url?: unknown;
  content?: unknown;
  role?: unknown;
  semantics?: unknown;
  /** v0.14.14: local preview / IndexedDB reference was lost after a restart. */
  localRefInvalid?: unknown;
};

/** v0.14.14: exact node warning shown when a local reference preview is lost. */
export const LOCAL_REF_INVALID_TEXT = "⚠️ 本地参考图已失效，请重新上传";

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

/* ------------------------------------------------------------------ */
/* Role descriptions — the exact role words the prompt must carry.     */
/* ------------------------------------------------------------------ */

export function describeReferenceRole(ref: RefLike): {
  key: string;
  label: string;
  rule: string;
} {
  const role = str(ref.role);
  const title = str(ref.title);
  const content = str(ref.content);
  const text = `${title} ${content}`;
  if (/我的照片|身份锁/.test(title) || /唯一身份锚|唯一身份/.test(content)) {
    return {
      key: "identity",
      label: "人物身份锚",
      rule:
        "唯一身份锚：严格保持参考图中的面部五官、脸型、发型、神态、肤色与体型，必须是同一个人；不要换脸、不要瘦脸滤镜、不要过度磨皮。",
    };
  }
  if (role === "product-main" || /商品.*(主图|定版)/.test(text)) {
    return {
      key: "product-main",
      label: "商品主图锁定",
      rule: "锁定商品整体款式/配色/材质/Logo，只换背景与版式。",
    };
  }
  if (role === "product-detail" || /商品.*细节/.test(text)) {
    return { key: "product-detail", label: "商品细节参考", rule: "锁定材质、做工与接口等细节。" };
  }
  if (role === "product-scene" || /商品.*场景/.test(text)) {
    return { key: "product-scene", label: "商品场景参考", rule: "只参考使用场景与氛围，商品外观以主图为准。" };
  }
  if (role === "head-lock" || /头图锁定/.test(title)) {
    return {
      key: "head-lock",
      label: "头图版式锁定",
      rule: "版式/背景/字体风格/装饰/配色/光影/边框全按头图，只换主标题文字。",
    };
  }
  if (role === "character-three-view" || /角色卡|三视图|四视图/.test(text)) {
    if (/版式|风格|画风/.test(text) || /参考角色卡/.test(title)) {
      return {
        key: "style",
        label: "风格参考",
        rule: "只参考它的版式构图、画风质感与配色氛围；人物身份以人物身份锚（我的照片）为准。",
      };
    }
    return {
      key: "character",
      label: "角色身份与服装参考",
      rule: "严格保持该角色参考中的脸型五官发型、服装与体型一致。",
    };
  }
  if (role === "storyboard-frame" || /分镜图/.test(title)) {
    return {
      key: "storyboard",
      label: "分镜首帧参考",
      rule: "以这张分镜图为首帧与构图基准，只按提示词让画面动起来。",
    };
  }
  if (role === "scene" || /^场景[-·]/.test(title)) {
    return { key: "scene", label: "场景参考", rule: "参考场景的空间结构、光线与氛围。" };
  }
  if (role === "prop" || /^道具[-·]/.test(title)) {
    return { key: "prop", label: "道具参考", rule: "参考道具的造型、材质与颜色。" };
  }
  if (role === "style-reference" || /风格参考|风格复刻/.test(text)) {
    return {
      key: "style",
      label: "风格参考",
      rule: "复刻这张图的画风/媒介、配色、光线、构图与质感；主体与内容按提示词换新。",
    };
  }
  if (/服装/.test(text)) {
    return {
      key: "outfit",
      label: "服装参考",
      rule: "把人物服装换成参考图中的款式、配色、面料与细节，只改穿搭，不改变人物身份与脸型。",
    };
  }
  if (/姿势|Depth|深度图/i.test(text)) {
    return {
      key: "pose",
      label: "姿势参考",
      rule: "按参考图的姿势、肢体朝向、镜头景别与构图复现；人物身份与服装仍按对应槽位执行。",
    };
  }
  if (/角色卡|风格/.test(text)) {
    return {
      key: "style",
      label: "风格参考",
      rule: "只参考画风质感与版式氛围，不替换人物身份。",
    };
  }
  if (/艺术字|参考图/.test(text)) {
    return { key: "reference", label: "参考图", rule: "按提示词中写明的用途真实参照这张参考图。" };
  }
  return {
    key: "reference",
    label: "参考图",
    rule: "按提示词中写明的用途真实参照这张参考图（主体外观/构图/配色与细节以图为准）。",
  };
}

/* ------------------------------------------------------------------ */
/* Prompt binding block — 参考图1 / 参考图2 … exact index & role.       */
/* ------------------------------------------------------------------ */

export function buildReferenceBindingBlock(entries: ReferenceBindingEntry[]): string {
  if (!entries.length) return "";
  const lines: string[] = [
    "",
    `【参考图附件 · 已真实随本条消息上传（共 ${entries.length} 张，按顺序编号）】`,
  ];
  entries.forEach((entry, i) => {
    const n = i + 1;
    const mime = entry.mimeType ? `，${entry.mimeType}` : "";
    lines.push(`参考图${n}（附件第 ${n} 张${mime}）=「${entry.title}」｜角色：${entry.roleLabel}`);
    lines.push(`  · 用法：${entry.roleRule}`);
    if (entry.note) lines.push(`  · 参考说明：${entry.note}`);
  });
  lines.push(
    "使用铁律：参考图1…参考图N 就是本条消息真实附带的第 1…N 张图片附件（不是文字链接）。提示词里写到「参考图1 / 图1」「参考图2 / 图2」…时，一律指对应编号的附件；必须逐张真实参照每一张参考图，人物身份、服装、姿势、风格、商品细节以对应参考图为准，不得忽略参考图只按文字想象。",
  );
  return `\n${lines.join("\n")}`;
}

/* ------------------------------------------------------------------ */
/* Reference selection + evidence for binding entries.                 */
/* ------------------------------------------------------------------ */

export function isAttachableImageReference(ref: unknown): ref is RefLike {
  if (!ref || typeof ref !== "object") return false;
  const r = ref as RefLike;
  if (str(r.type) === "image") return true;
  // Some Agent-enqueued references omit type but carry an image role.
  const role = str(r.role);
  if (role.startsWith("product-") || role === "style-reference" || role === "storyboard-frame") {
    return /\.(jpg|jpeg|png|webp|gif)(\?|#|$)/i.test(str(r.url)) || str(r.url).startsWith("data:image/");
  }
  return false;
}

function clipNote(text: string, max = 260): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

export function bindingEntryFromRef(ref: RefLike, index: number): ReferenceBindingEntry {
  const desc = describeReferenceRole(ref);
  return {
    index: index + 1,
    title: str(ref.title) || `参考图${index + 1}`,
    roleLabel: desc.label,
    roleRule: desc.rule,
    note: clipNote(str(ref.content)),
  };
}

/* ------------------------------------------------------------------ */
/* Byte helpers (no Node Buffer / no extra deps).                      */
/* ------------------------------------------------------------------ */

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    let part = "";
    for (let j = 0; j < slice.length; j += 1) part += String.fromCharCode(slice[j] ?? 0);
    binary += part;
  }
  if (typeof btoa === "function") return btoa(binary);
  // Minimal fallback for runtimes without btoa.
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i] ?? 0;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += chars[b0 >> 2];
    out += chars[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    out += b1 === undefined ? "=" : chars[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)];
    out += b2 === undefined ? "=" : chars[b2 & 63];
  }
  return out;
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, "");
  if (typeof atob === "function") {
    const bin = atob(clean);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i) & 0xff;
    return out;
  }
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const lookup = new Map<string, number>();
  for (let i = 0; i < chars.length; i += 1) lookup.set(chars[i]!, i);
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of clean) {
    if (ch === "=") break;
    const v = lookup.get(ch);
    if (v === undefined) continue;
    buffer = (buffer << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

export function decodeDataUrl(url: string): { bytes: Uint8Array; mime: string } {
  const match = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/i.exec(url);
  if (!match) throw new Error("不是有效的 data: 图片地址");
  const mime = (match[1] || "application/octet-stream").toLowerCase();
  const params = match[2] || "";
  const body = match[3] ?? "";
  if (/;base64/i.test(params)) {
    return { bytes: base64ToBytes(body), mime };
  }
  const text = decodeURIComponent(body);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i) & 0xff;
  return { bytes, mime };
}

/** Normalize aliases like image/jpg → image/jpeg; strip parameters/case. */
export function normalizeImageMime(mime: unknown): string {
  const bare = String(mime ?? "")
    .split(";", 1)[0]
    ?.trim()
    .toLowerCase() ?? "";
  if (bare === "image/jpg" || bare === "image/pjpeg") return "image/jpeg";
  return bare;
}

/** True when the string is well-formed base64 (padding optional). */
export function isValidBase64(value: string): boolean {
  const clean = String(value ?? "").replace(/\s+/g, "");
  if (clean.length < 4 || clean.length % 4 !== 0) return false;
  return /^[A-Za-z0-9+/]+={0,2}$/.test(clean);
}

/**
 * v0.14.14: safe image MIME resolution when a CDN omits or mismatches the
 * Content-Type header. Real magic-byte sniffing wins over a wrong/missing
 * header; header MIME is only used when bytes are not recognizable.
 */
export function resolveImageMime(
  headerMime: unknown,
  bytes: Uint8Array,
  url = "",
): { mime: string; sniffed: string; header: string; mismatch: boolean } {
  const header = normalizeImageMime(headerMime);
  const sniffed = sniffImageMime(bytes);
  let mime = "";
  if (sniffed && SUPPORTED_IMAGE_MIMES.has(sniffed)) mime = sniffed;
  else if (header && SUPPORTED_IMAGE_MIMES.has(header)) mime = header;
  else mime = mimeFromUrl(url);
  const mismatch = Boolean(sniffed && header && header.startsWith("image/") && header !== sniffed);
  return { mime, sniffed, header, mismatch };
}

export function sniffImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return "image/png";
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return "image/gif";
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return "image/webp";
  return "";
}

function mimeFromUrl(url: string): string {
  const path = url.split(/[?#]/, 1)[0] ?? url;
  const ext = (path.split(".").pop() ?? "").toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "gif") return "image/gif";
  if (ext === "webp") return "image/webp";
  return "";
}

const ALLOWED_REF_HOSTS_NOTE =
  "https 图片（参考库/外部链接）通过 Android 原生下载通道读取，不受网页 CORS 限制";

/* ------------------------------------------------------------------ */
/* Loading raw bytes from every reference source.                      */
/* ------------------------------------------------------------------ */

type LoadedBytes = { bytes: Uint8Array; mime: string; sourceKind: ResolvedRefImage["sourceKind"] };

export type RefImageIo = {
  /** Override for tests: replace network/image processing. */
  loadUrl: (url: string) => Promise<{ bytes: Uint8Array; mime: string; sourceKind: ResolvedRefImage["sourceKind"] }>;
  prepare: (
    bytes: Uint8Array,
    mime: string,
    maxBytes: number,
  ) => Promise<{ bytes: Uint8Array; mime: string }>;
};

let ioOverride: Partial<RefImageIo> | null = null;

/** Test hook (never used in production). */
export const __refImagesTestHooks = {
  setIo(io: Partial<RefImageIo> | null): void {
    ioOverride = io;
  },
};

type NativeDownloadReply = {
  ok?: boolean;
  status?: number;
  mime?: string;
  base64?: string;
  bytes?: number;
  error?: string;
};

async function loadViaAndroidNative(url: string, timeoutMs = 30000): Promise<LoadedBytes> {
  const android = typeof window !== "undefined" ? window.MuseAndroid : undefined;
  const fn = android?.downloadRefImageAsync;
  if (!android || typeof fn !== "function") throw new Error("原生下载通道不可用");
  const optionsJson = JSON.stringify({ timeoutMs, maxBytes: MAX_DOWNLOAD_BYTES });
  const reply = await callNativeAsyncBridge(
    (reqId) => fn.call(android, reqId, url, optionsJson),
    timeoutMs + 15000,
  );
  if (reply == null) throw new Error(`下载超时（${Math.round(timeoutMs / 1000)} 秒）`);
  let parsed: NativeDownloadReply;
  try {
    parsed = JSON.parse(String(reply)) as NativeDownloadReply;
  } catch {
    throw new Error("原生下载返回格式异常");
  }
  if (!parsed.ok || !parsed.base64) {
    const status = typeof parsed.status === "number" && parsed.status > 0 ? `（HTTP ${parsed.status}）` : "";
    throw new Error(`${parsed.error || "下载失败"}${status}`);
  }
  const bytes = base64ToBytes(parsed.base64);
  if (!bytes.length) throw new Error("下载到的图片是空文件");
  // v0.14.14: magic-byte sniffing wins over missing/mismatched CDN headers.
  const { mime } = resolveImageMime(parsed.mime, bytes, url);
  if (!mime || !SUPPORTED_IMAGE_MIMES.has(mime)) {
    const got = normalizeImageMime(parsed.mime) || sniffImageMime(bytes) || "未知";
    throw new Error(`返回的不是支持的图片格式（${got}），只支持 JPG / PNG / GIF / WebP`);
  }
  return { bytes, mime, sourceKind: "native" };
}

async function loadViaFetch(url: string): Promise<LoadedBytes> {
  const res = await fetch(url, { credentials: "omit" });
  if (!res.ok) throw new Error(`下载失败（HTTP ${res.status}）`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (!buf.length) throw new Error("下载到的图片是空文件");
  const headerMime = normalizeImageMime(res.headers.get("content-type"));
  const resolved = resolveImageMime(headerMime, buf, url);
  if (headerMime && !headerMime.startsWith("image/") && !resolved.sniffed) {
    throw new Error(`返回的不是图片（${headerMime}）`);
  }
  const mime = resolved.mime;
  if (!mime || !SUPPORTED_IMAGE_MIMES.has(mime)) {
    throw new Error(`返回的不是支持的图片格式（${headerMime || "未知"}），只支持 JPG / PNG / GIF / WebP`);
  }
  return { bytes: buf, mime, sourceKind: "http" };
}

async function loadBlobUrl(url: string): Promise<LoadedBytes> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(`${LOCAL_REF_INVALID_TEXT}（本地预览 blob 图片读不到）`);
  }
  if (!res.ok) throw new Error(`${LOCAL_REF_INVALID_TEXT}（本地预览 blob 图片读不到）`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (!buf.length) throw new Error("本地预览图片是空文件");
  const { mime } = resolveImageMime(res.headers.get("content-type"), buf, url);
  return { bytes: buf, mime: mime || "image/jpeg", sourceKind: "blob" };
}

/** v0.14.14: probe whether a blob: URL still resolves to readable bytes. */
export async function probeBlobUrl(url: string): Promise<boolean> {
  if (!url.startsWith("blob:")) return false;
  try {
    const res = await fetch(url);
    if (!res.ok) return false;
    const buf = new Uint8Array(await res.arrayBuffer());
    return buf.length > 0;
  } catch {
    return false;
  }
}

export type DanglingLocalRef = {
  nodeId: string;
  field: "mediaUrl" | "posterUrl" | "thumbUrl";
  url: string;
  kind: "blob" | "idb";
  reason: string;
};

type LocalRefNodeLike = Record<string, unknown> & { id?: unknown };

/**
 * v0.14.14: detect every node whose local preview/blob (or IndexedDB media
 * ref) no longer resolves. `blob:` URLs from a previous app session never
 * survive a WebView restart — previously they were silently cleared and the
 * user only learned about it minutes later when generation failed.
 */
export async function findDanglingLocalRefs(
  nodes: LocalRefNodeLike[],
  opts?: {
    probeBlob?: (url: string) => Promise<boolean>;
    probeIdb?: (url: string) => Promise<boolean>;
  },
): Promise<DanglingLocalRef[]> {
  const probeBlob = opts?.probeBlob ?? probeBlobUrl;
  const probeIdb =
    opts?.probeIdb ??
    (async (url: string): Promise<boolean> => {
      const resolved = await resolveMediaUrl(url).catch(() => url);
      return Boolean(resolved && resolved !== url);
    });
  const out: DanglingLocalRef[] = [];
  for (const node of Array.isArray(nodes) ? nodes : []) {
    if (!node || typeof node !== "object") continue;
    const nodeId = typeof node.id === "string" ? node.id : "";
    const url = typeof node.mediaUrl === "string" ? node.mediaUrl : "";
    if (node.localRefInvalid === true) {
      out.push({
        nodeId,
        field: "mediaUrl",
        url,
        kind: url.startsWith("idb-media://") ? "idb" : "blob",
        reason: "已标记本地参考图失效",
      });
      continue;
    }
    if (url.startsWith("blob:")) {
      const ok = await probeBlob(url).catch(() => false);
      if (!ok) {
        out.push({
          nodeId,
          field: "mediaUrl",
          url,
          kind: "blob",
          reason: "blob 本地预览已无法读取（常见于重启 App 后）",
        });
      }
    } else if (url.startsWith("idb-media://")) {
      const ok = await probeIdb(url).catch(() => false);
      if (!ok) {
        out.push({
          nodeId,
          field: "mediaUrl",
          url,
          kind: "idb",
          reason: "IndexedDB 本地大图已丢失",
        });
      }
    }
  }
  return out;
}

/** Pure: mark dangling local-ref nodes with the exact warning flag + copy. */
export function applyDanglingLocalRefMarks<N extends Record<string, unknown>>(
  nodes: N[],
  dangling: Array<Pick<DanglingLocalRef, "nodeId">>,
): { nodes: N[]; changed: boolean } {
  const ids = new Set(dangling.map((d) => String(d.nodeId ?? "")).filter(Boolean));
  if (!ids.size) return { nodes, changed: false };
  let changed = false;
  const next = nodes.map((node) => {
    if (!node || typeof node !== "object") return node;
    const id = typeof node.id === "string" ? node.id : "";
    if (!ids.has(id)) return node;
    if (node.localRefInvalid === true && node.localRefError === LOCAL_REF_INVALID_TEXT) return node;
    changed = true;
    return {
      ...node,
      localRefInvalid: true,
      localRefError: LOCAL_REF_INVALID_TEXT,
    } as N;
  });
  return { nodes: next, changed };
}

async function loadViaDesktopNative(url: string, timeoutMs = 30000): Promise<LoadedBytes> {
  const desktop = typeof window !== "undefined" ? window.MuseDesktop : undefined;
  const fn = desktop?.downloadRefImage;
  if (!desktop || typeof fn !== "function") throw new Error("桌面下载通道不可用");
  const reply = await fn.call(desktop, url, JSON.stringify({ timeoutMs, maxBytes: MAX_DOWNLOAD_BYTES }));
  let parsed: NativeDownloadReply;
  try {
    parsed = JSON.parse(String(reply)) as NativeDownloadReply;
  } catch {
    throw new Error("桌面下载返回格式异常");
  }
  if (!parsed.ok || !parsed.base64) {
    const status = typeof parsed.status === "number" && parsed.status > 0 ? `（HTTP ${parsed.status}）` : "";
    throw new Error(`${parsed.error || "下载失败"}${status}`);
  }
  const bytes = base64ToBytes(parsed.base64);
  if (!bytes.length) throw new Error("下载到的图片是空文件");
  // v0.14.14: magic-byte sniffing wins over missing/mismatched CDN headers.
  const { mime } = resolveImageMime(parsed.mime, bytes, url);
  if (!mime || !SUPPORTED_IMAGE_MIMES.has(mime)) {
    const got = normalizeImageMime(parsed.mime) || sniffImageMime(bytes) || "未知";
    throw new Error(`返回的不是支持的图片格式（${got}），只支持 JPG / PNG / GIF / WebP`);
  }
  return { bytes, mime, sourceKind: "native" };
}

async function defaultLoadUrl(url: string): Promise<LoadedBytes> {
  if (url.startsWith("data:")) {
    const { bytes, mime } = decodeDataUrl(url);
    if (!bytes.length) throw new Error("data 图片内容为空");
    const resolved = mime.startsWith("image/") ? mime : sniffImageMime(bytes) || mime;
    return { bytes, mime: resolved, sourceKind: "data" };
  }
  if (url.startsWith("idb-media://")) {
    const blobUrl = await resolveMediaUrl(url);
    if (!blobUrl || blobUrl === url) throw new Error(`${LOCAL_REF_INVALID_TEXT}（本地大图已从浏览器存储里丢失）`);
    const loaded = await loadBlobUrl(blobUrl);
    return { ...loaded, sourceKind: "idb" };
  }
  if (url.startsWith("blob:")) return loadBlobUrl(url);
  if (/^https?:\/\//i.test(url)) {
    // Prefer the Android native downloader (bypasses WebView CORS for
    // ai-pose-gallery.anhao.app / raw.githubusercontent.com / CDN URLs).
    const android = typeof window !== "undefined" ? window.MuseAndroid : undefined;
    if (android && typeof android.downloadRefImageAsync === "function") {
      return loadViaAndroidNative(url);
    }
    const desktop = typeof window !== "undefined" ? window.MuseDesktop : undefined;
    if (desktop && typeof desktop.downloadRefImage === "function") {
      try {
        return await loadViaDesktopNative(url);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        throw new Error(`${msg}（桌面端图片下载失败）`);
      }
    }
    try {
      return await loadViaFetch(url);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`${msg}（跨域或网络失败；参考库/外部图片需要 App 原生下载通道）`);
    }
  }
  throw new Error(`不支持的图片地址（${url.slice(0, 40)}…）`);
}

/* ------------------------------------------------------------------ */
/* Normalize / compress images into Muse's 2 MiB-per-image budget.     */
/* ------------------------------------------------------------------ */

function canvasImageOpsAvailable(): boolean {
  return typeof document !== "undefined" && typeof document.createElement === "function";
}

async function decodeImageBitmap(bytes: Uint8Array, mime: string): Promise<{
  width: number;
  height: number;
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  close: () => void;
}> {
  const blob = new Blob([bytes], { type: mime || "image/png" });
  if (typeof createImageBitmap === "function") {
    const bmp = await createImageBitmap(blob);
    return {
      width: bmp.width,
      height: bmp.height,
      draw: (ctx, w, h) => ctx.drawImage(bmp, 0, 0, w, h),
      close: () => {
        try {
          bmp.close?.();
        } catch {
          /* ignore */
        }
      },
    };
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = url;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      close: () => URL.revokeObjectURL(url),
    };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

async function canvasEncodeJpeg(
  src: Awaited<ReturnType<typeof decodeImageBitmap>>,
  maxSide: number,
  quality: number,
): Promise<Uint8Array> {
  const scale = Math.min(1, maxSide / Math.max(src.width, src.height));
  const w = Math.max(1, Math.round(src.width * scale));
  const h = Math.max(1, Math.round(src.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("画布不可用，无法压缩图片");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  src.draw(ctx, w, h);
  const dataUrl = canvas.toDataURL("image/jpeg", quality);
  const match = /^data:[^;]+;base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) throw new Error("图片压缩失败");
  return base64ToBytes(match[1] ?? "");
}

async function defaultPrepare(
  bytes: Uint8Array,
  mime: string,
  maxBytes: number,
): Promise<{ bytes: Uint8Array; mime: string }> {
  const lower = (mime || "").toLowerCase();
  if (SUPPORTED_IMAGE_MIMES.has(lower) && bytes.length <= maxBytes) {
    return { bytes, mime: lower };
  }
  if (!canvasImageOpsAvailable()) {
    if (!SUPPORTED_IMAGE_MIMES.has(lower)) {
      throw new Error(`不支持的图片格式（${lower || "未知"}），只支持 JPG / PNG / GIF / WebP`);
    }
    throw new Error(
      `图片 ${(bytes.length / 1024 / 1024).toFixed(2)}MB 超过 Muse 单张 ${(maxBytes / 1024 / 1024).toFixed(2)}MB 限制，且当前环境无法压缩`,
    );
  }
  let src: Awaited<ReturnType<typeof decodeImageBitmap>>;
  try {
    src = await decodeImageBitmap(bytes, lower);
  } catch {
    throw new Error(`图片无法解码（${lower || "未知格式"}），换一张 JPG / PNG / WebP 图片再试`);
  }
  try {
    const sides = [2048, 1600, 1280, 1024, 800, 640];
    const qualities = [0.9, 0.82, 0.72];
    let smallest: Uint8Array | null = null;
    for (const side of sides) {
      for (const q of qualities) {
        const out = await canvasEncodeJpeg(src, side, q);
        if (!smallest || out.length < smallest.length) smallest = out;
        if (out.length <= maxBytes) return { bytes: out, mime: "image/jpeg" };
      }
    }
    throw new Error(
      `压缩后仍超过单张 ${(maxBytes / 1024 / 1024).toFixed(2)}MB 限制（${(
        (smallest?.length ?? bytes.length) /
        1024 /
        1024
      ).toFixed(2)}MB）`,
    );
  } finally {
    src.close();
  }
}

/* ------------------------------------------------------------------ */
/* Budget + attachment resolution.                                     */
/* ------------------------------------------------------------------ */

export function perImageRawBudget(imageCount: number, textBytes: number): number {
  if (imageCount <= 0) return MAX_DIRECT_IMAGE_BYTES;
  const usable = Math.max(
    0,
    MAX_DIRECT_CHAT_BODY_BYTES - DIRECT_CHAT_TEXT_RESERVE_BYTES - Math.max(0, textBytes),
  );
  // base64 expands bytes by 4/3; keep a small JSON-structure margin.
  const totalRaw = Math.floor((usable * 3) / 4) - 4096 * imageCount;
  return Math.max(0, Math.min(MAX_DIRECT_IMAGE_BYTES, Math.floor(totalRaw / imageCount)));
}

function extForMime(mime: string): string {
  return MIME_EXT[mime] ?? "jpg";
}

/**
 * Resolve EVERY image reference into a real attachment. Resolves in reference
 * order so `参考图1…N` in the prompt, the image items in `/chat/stream`, and
 * the order the user picked them are identical. Any failure throws an Error
 * naming the failed reference — the caller must abort, never fall back to a
 * text-only prompt.
 */
export async function resolveDirectReferenceAttachments(
  referenceMedia: unknown[],
  opts?: { textBytes?: number },
): Promise<ResolvedRefImage[]> {
  const refs = (Array.isArray(referenceMedia) ? referenceMedia : []).filter(isAttachableImageReference);
  if (!refs.length) return [];
  const load = ioOverride?.loadUrl ?? defaultLoadUrl;
  const prepare = ioOverride?.prepare ?? defaultPrepare;
  const budget = perImageRawBudget(refs.length, opts?.textBytes ?? 0);
  if (budget < 32 * 1024) {
    throw new Error(
      `参考图太多或提示词太长，已超出 Muse 单条消息 4MB 附件上限（本次 ${refs.length} 张）。减少一些参考图或精简提示词再生成。`,
    );
  }
  const out: ResolvedRefImage[] = [];
  for (let i = 0; i < refs.length; i += 1) {
    const ref = refs[i]!;
    const entry = bindingEntryFromRef(ref, i);
    const url = str(ref.url);
    try {
      if (ref.localRefInvalid === true) {
        throw new Error(`${LOCAL_REF_INVALID_TEXT}`);
      }
      if (!url) {
        throw new Error(`没有可用的图片地址（参考节点可能还没生成好，或${LOCAL_REF_INVALID_TEXT}）`);
      }
      const loaded = await load(url);
      const prepared = await prepare(loaded.bytes, loaded.mime, budget);
      const declared = normalizeImageMime(prepared.mime || loaded.mime);
      // v0.14.14: validate actual bytes + normalize the MIME with magic-byte
      // sniffing (a wrong header on a CDN image must not corrupt the attachment).
      const sniffed = sniffImageMime(prepared.bytes);
      const mime = sniffed && SUPPORTED_IMAGE_MIMES.has(sniffed) ? sniffed : declared;
      if (!SUPPORTED_IMAGE_MIMES.has(mime)) {
        throw new Error(`不支持的图片格式（${mime || sniffed || "未知"}），只支持 JPG / PNG / GIF / WebP`);
      }
      if (!prepared.bytes.length) throw new Error("图片内容为空");
      if (prepared.bytes.length > MAX_DIRECT_IMAGE_BYTES) {
        throw new Error(
          `图片 ${(prepared.bytes.length / 1024 / 1024).toFixed(2)}MB 超过 Muse 单张 2MB 限制（${prepared.bytes.length} bytes）`,
        );
      }
      const base64 = bytesToBase64(prepared.bytes);
      if (!isValidBase64(base64)) throw new Error("图片 base64 编码异常，已中止发送");
      out.push({
        ...entry,
        refIndex: i,
        nodeId: str(ref.nodeId),
        mimeType: mime,
        filename: `reference_${i + 1}.${extForMime(mime)}`,
        base64,
        byteLength: prepared.bytes.length,
        sourceKind: loaded.sourceKind,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const err = new Error(
        `参考图${i + 1}「${entry.title}」没能附带到 Muse：${msg}。已取消这次生成，不会用纯文字代替参考图。`,
      ) as Error & { code?: string; refIndex?: number };
      err.code = "REF_ATTACH_FAILED";
      err.refIndex = i;
      throw err;
    }
  }
  // Final aggregate verification before the request is ever sent.
  verifyChatImageBudget(out);
  return out;
}

export function verifyChatImageBudget(images: ResolvedRefImage[] | DirectChatImageItem[], textBytes = 0): void {
  let totalBase64 = 0;
  images.forEach((img, i) => {
    const b64 = "base64" in img ? img.base64 : img.data_base64;
    const mime = "mimeType" in img ? img.mimeType : img.mime_type;
    if (!b64) throw new Error(`参考图${i + 1} 附件内容为空`);
    if (!SUPPORTED_IMAGE_MIMES.has(String(mime).toLowerCase())) {
      throw new Error(`参考图${i + 1} 格式 Muse 不支持（${mime}）`);
    }
    totalBase64 += b64.length;
  });
  if (totalBase64 * 0.75 > MAX_DIRECT_IMAGE_BYTES * Math.max(1, images.length) + 1024) {
    throw new Error("参考图附件总大小异常");
  }
  if (totalBase64 + textBytes + 8192 > MAX_DIRECT_CHAT_BODY_BYTES) {
    throw new Error(
      `参考图附件合计 ${(totalBase64 / 1024 / 1024).toFixed(2)}MB（base64）超出 Muse 单条消息 4MB 上限，请减少参考图数量或精简提示词。`,
    );
  }
}

export function toChatImageItems(images: ResolvedRefImage[]): DirectChatImageItem[] {
  return images.map((img) => ({
    type: "image",
    filename: img.filename,
    mime_type: img.mimeType,
    data_base64: img.base64,
  }));
}

/** Build the `/chat/stream` items array: image items first (in 参考图1…N order), then text. */
export function buildChatStreamItems(text: string, images: ResolvedRefImage[] = []): DirectChatItem[] {
  const items: DirectChatItem[] = [];
  for (const img of images) {
    items.push({
      type: "image",
      filename: img.filename,
      mime_type: img.mimeType,
      data_base64: img.base64,
    });
  }
  if (text.trim()) items.push({ type: "text", text });
  return items;
}

/** Pre-submit verification: attachments must be present and well-formed. */
export function verifyChatStreamItemsForImages(
  items: DirectChatItem[],
  expectedImageCount: number,
  text: string,
): void {
  const imageItems = items.filter((it): it is DirectChatImageItem => it.type === "image");
  if (expectedImageCount > 0) {
    if (imageItems.length !== expectedImageCount) {
      throw new Error(
        `参考图附件数量不一致（应有 ${expectedImageCount} 张，实际 ${imageItems.length} 张），已中止发送`,
      );
    }
    imageItems.forEach((img, i) => {
      if (!img.data_base64 || img.data_base64.length < 32) {
        throw new Error(`参考图${i + 1} 附件数据为空，已中止发送`);
      }
      if (!isValidBase64(img.data_base64)) {
        throw new Error(`参考图${i + 1} 附件 base64 数据损坏，已中止发送`);
      }
      const mime = normalizeImageMime(img.mime_type);
      if (!SUPPORTED_IMAGE_MIMES.has(mime)) {
        throw new Error(`参考图${i + 1} 格式不支持（${img.mime_type}），已中止发送`);
      }
      if (!img.filename) throw new Error(`参考图${i + 1} 缺少文件名，已中止发送`);
      const ext = img.filename.split(".").pop()?.toLowerCase() ?? "";
      const wantExt = extForMime(mime);
      if (ext && ext !== wantExt && !(ext === "jpeg" && wantExt === "jpg")) {
        throw new Error(`参考图${i + 1} 文件名后缀与格式不一致（${img.filename} / ${mime}），已中止发送`);
      }
      const rawBytes = Math.floor((img.data_base64.length * 3) / 4);
      if (rawBytes > MAX_DIRECT_IMAGE_BYTES + 64) {
        throw new Error(`参考图${i + 1} 超过单张 2MB 上限，已中止发送`);
      }
    });
    if (text.trim() && !items.some((it) => it.type === "text" && it.text === text)) {
      throw new Error("文本提示词没有进入 items（Muse 带图时会忽略顶层 message），已中止发送");
    }
  }
}

/* ------------------------------------------------------------------ */
/* v0.14.14: server attachments echo + rich /chat/stream rejection copy */
/* ------------------------------------------------------------------ */

/** Count the attachments Muse echoes back in a /chat/stream JSON reply. */
export function extractAttachmentsEcho(data: unknown): number | null {
  if (!data || typeof data !== "object") return null;
  const raw = (data as Record<string, unknown>).attachments;
  if (raw === undefined || raw === null) return null;
  if (Array.isArray(raw)) return raw.length;
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  return null;
}

export function checkAttachmentsEcho(
  sentImages: number,
  data: unknown,
): { ok: boolean; echoed: number | null; message?: string } {
  if (sentImages <= 0) return { ok: true, echoed: extractAttachmentsEcho(data) };
  const echoed = extractAttachmentsEcho(data);
  if (echoed === null) return { ok: true, echoed: null };
  if (echoed < sentImages) {
    return {
      ok: false,
      echoed,
      message: `Muse 只收下了 ${echoed}/${sentImages} 张参考图（附件未全部入队），已中止本次生成`,
    };
  }
  return { ok: true, echoed };
}

/** Shorten an error body for the user-facing diagnostic line. */
function snippet(text: string, max = 240): string {
  const clean = String(text ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/**
 * v0.14.14: crisp diagnostic when Muse rejects an image-bearing /chat/stream
 * request — exact HTTP status, error snippet, and attachments sent vs echoed.
 * Never lets the caller silently fall back to a text-only generation.
 */
export function buildChatStreamRejectionDetail(params: {
  status: number;
  bodyText?: string;
  sentImages: number;
  echoedImages?: number | null;
  reason?: string;
}): string {
  const status = Number.isFinite(params.status) ? Math.round(params.status) : 0;
  const sent = Math.max(0, params.sentImages | 0);
  const echoed = params.echoedImages ?? null;
  const reason = snippet(params.reason ?? "", 160);
  const body = snippet(params.bodyText ?? "", 240);
  const attachNote =
    sent > 0
      ? `已发送参考图 ${sent} 张，服务端回显 ${echoed === null ? "0 张（未回显 attachments）" : `${echoed} 张`}`
      : "本次未附带参考图";
  const head = status > 0 ? `HTTP ${status}` : "请求失败";
  const parts = [`Muse 拒绝了带参考图的 /chat/stream 请求（${head}）`];
  if (reason) parts.push(reason);
  parts.push(attachNote);
  if (body) parts.push(`错误片段：${body}`);
  return `${parts.join("；")}。已取消这次生成，不会用纯文字代替参考图。`;
}

export const REF_IMAGE_IO_NOTE = ALLOWED_REF_HOSTS_NOTE;
