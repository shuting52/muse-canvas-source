// v0.11.6 — Zero-config watermark-free media downloader.
//
// The app ships NO parser server and asks the user for NO API / endpoint /
// service configuration: every platform resolver is built in.
//
//   • Android App: `window.MuseAndroid.parseShareUrlAsync(reqId, url)` runs the
//     built-in native OkHttp parsers (platforms/android/.../BuiltinMediaParser.kt)
//     on a background thread pool — transparent redirects, mobile UA, zero CORS
//     issues. Result arrives at `window.__museParseCallback(reqId, resultJson)`.
//   • Web preview (no native bridge): direct media URLs always work; X / Twitter
//     (api.fxtwitter.com → api.vxtwitter.com) and TikTok (www.tikwm.com) get a
//     clean JS fetch fallback when CORS allows; other platforms answer honestly
//     that the built-in native parser lives in the Android App.
//   • WeChat Channels (视频号) → honest message (WeChat encrypts the link) with
//     a one-tap local-file import path.
//   • Never fabricates success: every failure carries an honest code + message.

export type MediaPlatform =
  | "douyin"
  | "kuaishou"
  | "youtube"
  | "tiktok"
  | "x"
  | "xiaohongshu"
  | "bilibili"
  | "wechat_channels"
  | "unknown";

export type MediaKind = "video" | "image";

export const PLATFORM_LABELS: Record<MediaPlatform, string> = {
  douyin: "抖音",
  kuaishou: "快手",
  youtube: "YouTube",
  tiktok: "TikTok",
  x: "X / Twitter",
  xiaohongshu: "小红书",
  bilibili: "B站",
  wechat_channels: "微信视频号",
  unknown: "其他链接",
};

export type ParsedMediaItem = {
  kind: MediaKind;
  mediaUrl: string;
  coverUrl?: string;
  title?: string;
};

export type ResolveErrorCode =
  | "empty"
  | "invalid_url"
  | "wechat_channels_unsupported"
  | "unsupported_platform"
  | "native_unavailable"
  | "request_failed"
  | "http_error"
  | "parse_failed";

export type ResolveResult =
  | {
      ok: true;
      platform: MediaPlatform;
      protocol: "direct" | "builtin";
      title?: string;
      items: ParsedMediaItem[];
    }
  | {
      ok: false;
      code: ResolveErrorCode;
      message: string;
      platform: MediaPlatform;
      canConfigure: false;
      canLocalImport: boolean;
    };

/* ---------------- URL extraction & platform detection ---------------- */

const URL_RE = /https?:\/\/[^\s<>"'`，。！？、；：）】》」』}\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+/gi;
const SHORT_HOSTS = [
  "v\\.douyin\\.com",
  "v\\.kuaishou\\.com",
  "xhslink\\.com",
  "b23\\.tv",
  "youtu\\.be",
  "vm\\.tiktok\\.com",
  "vt\\.tiktok\\.com",
  "t\\.co",
  "m\\.youtube\\.com",
  "www\\.youtube\\.com",
  "www\\.douyin\\.com",
  "www\\.xiaohongshu\\.com",
  "www\\.bilibili\\.com",
];
const BARE_SHORT_RE = new RegExp(
  `(?<![\\w./])((?:${SHORT_HOSTS.join("|")})/[A-Za-z0-9_\\-./?=&%#]+)`,
  "gi",
);

function cleanUrlTail(raw: string): string {
  let s = raw.replace(/[\u200b-\u200f\u2028-\u202f\ufeff]/g, "").trim();
  // Balanced-bracket trimming: keep a trailing ")" only when the URL opened one (rare).
  while (/[.,;:!?)\]}〉，。！？、；：）】》」』]+$/.test(s)) {
    const last = s.slice(-1);
    if (last === ")" && (s.match(/\(/g)?.length ?? 0) >= (s.match(/\)/g)?.length ?? 0)) break;
    s = s.slice(0, -1);
  }
  return s;
}

/** Extract clean URLs from pasted text / share copy, in first-seen order. */
export function extractUrls(input: string): string[] {
  if (typeof input !== "string" || !input.trim()) return [];
  const text = input.replace(/\u3000/g, " ").replace(/[\u200b-\u200f\ufeff]/g, "");
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (u: string) => {
    const c = cleanUrlTail(u);
    if (!c || seen.has(c)) return;
    if (!/^https?:\/\//i.test(c)) return;
    try {
      const parsed = new URL(c);
      if (!parsed.hostname.includes(".")) return;
    } catch {
      return;
    }
    seen.add(c);
    out.push(c);
  };
  for (const m of text.matchAll(URL_RE)) push(m[0]);
  for (const m of text.matchAll(BARE_SHORT_RE)) push(`https://${m[1]}`);
  return out;
}

/** Normalize a single pasted link (trims quotes/spaces, adds https:// to bare hosts). */
export function normalizePastedUrl(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.replace(/[\u200b-\u200f\ufeff]/g, "").trim();
  if (!trimmed) return null;
  const fromText = extractUrls(trimmed);
  if (fromText.length) return fromText[0] ?? null;
  const candidate = cleanUrlTail(trimmed);
  if (!candidate || /\s/.test(candidate)) return null;
  const withScheme = /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`;
  try {
    const parsed = new URL(withScheme);
    if (!parsed.hostname.includes(".")) return null;
    return withScheme;
  } catch {
    return null;
  }
}

function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Detect the sharing platform from a URL. */
export function detectPlatform(url: string): MediaPlatform {
  let host = "";
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "unknown";
  }
  if (
    hostMatches(host, "douyin.com") ||
    hostMatches(host, "iesdouyin.com") ||
    hostMatches(host, "douyinvod.com")
  ) {
    return "douyin";
  }
  if (
    hostMatches(host, "kuaishou.com") ||
    hostMatches(host, "gifshow.com") ||
    hostMatches(host, "kuaishouapp.com")
  ) {
    return "kuaishou";
  }
  if (
    hostMatches(host, "youtube.com") ||
    hostMatches(host, "youtu.be") ||
    hostMatches(host, "youtube-nocookie.com")
  ) {
    return "youtube";
  }
  if (hostMatches(host, "tiktok.com") || hostMatches(host, "tiktokv.com")) return "tiktok";
  if (hostMatches(host, "x.com") || hostMatches(host, "twitter.com") || host === "t.co") return "x";
  if (hostMatches(host, "xiaohongshu.com") || host === "xhslink.com") return "xiaohongshu";
  if (
    hostMatches(host, "bilibili.com") ||
    host === "b23.tv" ||
    hostMatches(host, "bilibili.tv")
  ) {
    return "bilibili";
  }
  if (
    host === "channels.weixin.qq.com" ||
    host === "finder.video.qq.com" ||
    (hostMatches(host, "weixin.qq.com") && /\/(sph|channels|finder|wechannels)/i.test(url)) ||
    host === "weixin.qq.com"
  ) {
    return "wechat_channels";
  }
  return "unknown";
}

const VIDEO_EXT = /\.(mp4|m4v|mov|webm)(?:$|[?#])/i;
const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|bmp)(?:$|[?#])/i;

/** Direct media file URL (no parser needed) → its kind. */
export function detectDirectMedia(url: string): { kind: MediaKind } | null {
  let pathname = "";
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  if (VIDEO_EXT.test(pathname)) return { kind: "video" };
  if (IMAGE_EXT.test(pathname)) return { kind: "image" };
  return null;
}

/* ---------------- Response helpers ---------------- */

function asHttpUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (!/^https?:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    if (!u.hostname) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function fail(
  code: ResolveErrorCode,
  message: string,
  platform: MediaPlatform,
  extra?: Partial<{ canLocalImport: boolean }>,
): ResolveResult {
  return {
    ok: false,
    code,
    message,
    platform,
    canConfigure: false,
    canLocalImport: extra?.canLocalImport ?? true,
  };
}

function normalizeItemKind(value: unknown, url: string): MediaKind {
  if (value === "image" || value === "photo") return "image";
  if (value === "video" || value === "gif") return "video";
  return detectDirectMedia(url)?.kind ?? "video";
}

function itemFrom(urlValue: unknown, kindValue: unknown, coverValue?: unknown, titleValue?: unknown): ParsedMediaItem | null {
  const url = asHttpUrl(urlValue);
  if (!url) return null;
  const cover = asHttpUrl(coverValue);
  const title = typeof titleValue === "string" && titleValue.trim() ? titleValue.trim().slice(0, 120) : undefined;
  return {
    kind: normalizeItemKind(kindValue, url),
    mediaUrl: url,
    ...(cover ? { coverUrl: cover } : {}),
    ...(title ? { title } : {}),
  };
}

/* ---------------- Built-in parser responses (shared shape with Kotlin) ---- */

export type BuiltinParsePayload = {
  ok?: boolean;
  platform?: string;
  title?: string;
  items?: Array<Record<string, unknown>>;
  error?: string;
  code?: string;
  canLocalImport?: boolean;
};

/**
 * Parse the JSON returned by the native `parseShareUrlAsync` bridge
 * (BuiltinMediaParser.kt) — `{ ok, platform, title?, items:[{kind,mediaUrl,
 * coverUrl?,title?}], error? }` — into a ResolveResult. Never fabricates ok.
 */
export function parseBuiltinPayload(payload: unknown, platformHint: MediaPlatform = "unknown"): ResolveResult {
  let obj: BuiltinParsePayload | null = null;
  if (typeof payload === "string") {
    try {
      obj = JSON.parse(payload) as BuiltinParsePayload;
    } catch {
      obj = null;
    }
  } else if (payload && typeof payload === "object") {
    obj = payload as BuiltinParsePayload;
  }
  const platform = ((): MediaPlatform => {
    const p = typeof obj?.platform === "string" ? obj.platform : "";
    return (Object.keys(PLATFORM_LABELS) as MediaPlatform[]).includes(p as MediaPlatform)
      ? (p as MediaPlatform)
      : platformHint;
  })();
  if (!obj) return fail("parse_failed", "内置解析返回的数据格式不对（不是有效 JSON）", platform);
  if (obj.ok !== true) {
    const msg = typeof obj.error === "string" && obj.error.trim() ? obj.error.trim() : "内置解析没有拿到可下载的媒体";
    const code = (typeof obj.code === "string" && obj.code ? obj.code : "parse_failed") as ResolveErrorCode;
    return fail(code, msg, platform, { canLocalImport: obj.canLocalImport !== false });
  }
  const items: ParsedMediaItem[] = [];
  if (Array.isArray(obj.items)) {
    for (const raw of obj.items) {
      if (!raw || typeof raw !== "object") continue;
      const it = itemFrom(
        (raw as Record<string, unknown>).mediaUrl ?? (raw as Record<string, unknown>).url,
        (raw as Record<string, unknown>).kind ?? (raw as Record<string, unknown>).type,
        (raw as Record<string, unknown>).coverUrl ?? (raw as Record<string, unknown>).thumb,
        (raw as Record<string, unknown>).title,
      );
      if (it) items.push(it);
    }
  }
  if (!items.length) {
    return fail("parse_failed", "内置解析没有拿到可下载的媒体链接（可能内容已删除、私密或平台页面结构调整）", platform);
  }
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim().slice(0, 120) : undefined;
  return {
    ok: true,
    platform,
    protocol: "builtin",
    ...(title ? { title } : {}),
    items,
  };
}

/* ---------------- Public zero-auth JSON parsers (X / TikTok) ---------------- */

/** Parse an api.fxtwitter.com/... response into watermark-free media items. */
export function parseFxTwitterResponse(json: unknown): ResolveResult {
  const platform: MediaPlatform = "x";
  if (!json || typeof json !== "object") return fail("parse_failed", "X 解析返回格式不正确", platform);
  const root = json as Record<string, any>;
  if (root.code !== undefined && Number(root.code) !== 200) {
    return fail("parse_failed", `X 解析失败：${String(root.message ?? root.code ?? "未知错误")}`, platform);
  }
  const tweet = root.tweet && typeof root.tweet === "object" ? root.tweet : null;
  if (!tweet) return fail("parse_failed", "X 推文里没有找到媒体信息", platform);
  const title = typeof tweet.text === "string" ? tweet.text.trim().slice(0, 120) : undefined;
  const items: ParsedMediaItem[] = [];
  const media = tweet.media && typeof tweet.media === "object" ? tweet.media : {};
  const all: Array<Record<string, any>> = Array.isArray(media.all)
    ? media.all
    : [
        ...(Array.isArray(media.videos) ? media.videos : []),
        ...(Array.isArray(media.photos) ? media.photos : []),
      ];
  for (const entry of all) {
    if (!entry || typeof entry !== "object") continue;
    const type = String(entry.type ?? "").toLowerCase();
    if (type === "photo" || type === "image") {
      const it = itemFrom(entry.url, "image", entry.thumbnail_url ?? entry.url, title);
      if (it) items.push(it);
      continue;
    }
    // video / gif — pick the highest-bitrate MP4 variant.
    const variants: Array<Record<string, any>> = Array.isArray(entry.variants) ? entry.variants : [];
    let bestUrl = "";
    let bestBitrate = -1;
    for (const v of variants) {
      const vu = asHttpUrl(v?.url);
      if (!vu) continue;
      const contentType = String(v?.content_type ?? v?.contentType ?? "").toLowerCase();
      if (contentType && !contentType.includes("mp4")) continue;
      const br = Number(v?.bitrate ?? 0);
      if (br > bestBitrate) {
        bestBitrate = br;
        bestUrl = vu;
      }
    }
    if (!bestUrl) bestUrl = asHttpUrl(entry.url) ?? "";
    if (!bestUrl) continue;
    const it = itemFrom(bestUrl, "video", entry.thumbnail_url ?? entry.poster ?? undefined, title);
    if (it) items.push(it);
  }
  if (!items.length) return fail("parse_failed", "这条 X 推文里没有可下载的视频或图片", platform);
  return { ok: true, platform, protocol: "builtin", ...(title ? { title } : {}), items };
}

/** Parse an api.vxtwitter.com/... response (fallback for X). */
export function parseVxTwitterResponse(json: unknown): ResolveResult {
  const platform: MediaPlatform = "x";
  if (!json || typeof json !== "object") return fail("parse_failed", "X 解析返回格式不正确", platform);
  const root = json as Record<string, any>;
  const list: Array<Record<string, any>> = Array.isArray(root.media_extended) ? root.media_extended : [];
  const title = typeof root.text === "string" ? root.text.trim().slice(0, 120) : undefined;
  const items: ParsedMediaItem[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const type = String(entry.type ?? "").toLowerCase();
    const it = itemFrom(
      entry.url,
      type === "image" ? "image" : "video",
      entry.thumbnail_url ?? undefined,
      title,
    );
    if (it) items.push(it);
  }
  if (!items.length) return fail("parse_failed", "这条 X 推文里没有可下载的视频或图片", platform);
  return { ok: true, platform, protocol: "builtin", ...(title ? { title } : {}), items };
}

function tikwmAbs(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const s = value.trim();
  if (/^https?:\/\//i.test(s)) return asHttpUrl(s);
  return asHttpUrl(`https://www.tikwm.com/${s.replace(/^\/+/, "")}`);
}

/** Parse a www.tikwm.com/api JSON response (watermark-free TikTok). */
export function parseTikwmResponse(json: unknown): ResolveResult {
  const platform: MediaPlatform = "tiktok";
  if (!json || typeof json !== "object") return fail("parse_failed", "TikTok 解析返回格式不正确", platform);
  const root = json as Record<string, any>;
  if (Number(root.code ?? -1) !== 0) {
    return fail("parse_failed", `TikTok 解析失败：${String(root.msg ?? root.code ?? "未知错误")}`, platform);
  }
  const data = root.data && typeof root.data === "object" ? root.data : null;
  if (!data) return fail("parse_failed", "TikTok 没有返回媒体数据（可能已删除、私密或地区限制）", platform);
  const title = typeof data.title === "string" ? data.title.trim().slice(0, 120) : undefined;
  const items: ParsedMediaItem[] = [];
  const images: unknown[] = Array.isArray(data.images) ? data.images : [];
  if (images.length) {
    for (const raw of images) {
      const u = tikwmAbs(raw);
      if (!u) continue;
      items.push({ kind: "image", mediaUrl: u, ...(title ? { title } : {}) });
    }
  } else {
    const videoUrl = tikwmAbs(data.hdplay) ?? tikwmAbs(data.play) ?? tikwmAbs(data.wmplay);
    const cover = tikwmAbs(data.origin_cover) ?? tikwmAbs(data.cover);
    const it = itemFrom(videoUrl, "video", cover ?? undefined, title);
    if (it) items.push(it);
  }
  if (!items.length) return fail("parse_failed", "TikTok 没有返回可下载的视频或图片", platform);
  return { ok: true, platform, protocol: "builtin", ...(title ? { title } : {}), items };
}

/* ---------------- Native Android bridge (window.MuseAndroid) ---------------- */

export type GallerySaveResult = {
  ok: boolean;
  uri?: string;
  savedPath?: string;
  error?: string;
  /** True when the current platform has no Android MediaStore bridge. */
  unsupported?: boolean;
};

type BridgeWindow = Window & {
  MuseAndroid?: {
    saveMediaToGalleryAsync?: (
      reqId: string,
      urlOrBase64: string,
      mimeType: string,
      fileName: string,
    ) => void;
    peekClipboardUrl?: () => string;
    parseShareUrlAsync?: (reqId: string, url: string) => void;
    hasBuiltinParser?: () => boolean;
  };
  __museGalleryCallback?: (reqId: string, resultJson: string) => void;
  __museParseCallback?: (reqId: string, resultJson: string) => void;
};

type PendingCall<T> = {
  resolve: (r: T) => void;
  timer: ReturnType<typeof setTimeout>;
};

const galleryPending = new Map<string, PendingCall<GallerySaveResult>>();
let gallerySeq = 0;
const parsePending = new Map<string, PendingCall<unknown>>();
let parseSeq = 0;

function bridgeWindow(): BridgeWindow | null {
  try {
    if (typeof window === "undefined" || !window) return null;
    return window as unknown as BridgeWindow;
  } catch {
    return null;
  }
}

export function resolveGalleryCallback(reqId: string, resultJson: unknown): boolean {
  const call = galleryPending.get(reqId);
  if (!call) return false;
  galleryPending.delete(reqId);
  try {
    clearTimeout(call.timer);
  } catch {
    /* ignore */
  }
  let parsed: any = null;
  if (typeof resultJson === "string") {
    try {
      parsed = JSON.parse(resultJson);
    } catch {
      parsed = null;
    }
  } else if (resultJson && typeof resultJson === "object") {
    parsed = resultJson;
  }
  call.resolve({
    ok: Boolean(parsed?.ok),
    uri: typeof parsed?.uri === "string" ? parsed.uri : undefined,
    savedPath: typeof parsed?.savedPath === "string" ? parsed.savedPath : undefined,
    error: typeof parsed?.error === "string" ? parsed.error : undefined,
  });
  return true;
}

export function resolveNativeParserCallback(reqId: string, resultJson: unknown): boolean {
  const call = parsePending.get(reqId);
  if (!call) return false;
  parsePending.delete(reqId);
  try {
    clearTimeout(call.timer);
  } catch {
    /* ignore */
  }
  let parsed: any = null;
  if (typeof resultJson === "string") {
    try {
      parsed = JSON.parse(resultJson);
    } catch {
      parsed = null;
    }
  } else if (resultJson && typeof resultJson === "object") {
    parsed = resultJson;
  }
  call.resolve(parsed);
  return true;
}

function installBridgeCallbacks(w: BridgeWindow): void {
  if (typeof w.__museGalleryCallback !== "function") {
    w.__museGalleryCallback = (reqId: string, resultJson: string) => {
      resolveGalleryCallback(reqId, resultJson);
    };
  }
  if (typeof w.__museParseCallback !== "function") {
    w.__museParseCallback = (reqId: string, resultJson: string) => {
      resolveNativeParserCallback(reqId, resultJson);
    };
  }
}

export function hasGalleryBridge(): boolean {
  const w = bridgeWindow();
  return Boolean(w?.MuseAndroid?.saveMediaToGalleryAsync);
}

/** True when the Android App's built-in zero-config parser bridge is present. */
export function hasBuiltinParserBridge(): boolean {
  const w = bridgeWindow();
  const b = w?.MuseAndroid;
  if (!b) return false;
  if (typeof b.hasBuiltinParser === "function") {
    try {
      return Boolean(b.hasBuiltinParser());
    } catch {
      /* fall through to method check */
    }
  }
  return typeof b.parseShareUrlAsync === "function";
}

/** Call the Android built-in parser bridge; never throws. Resolves with the raw JSON payload. */
export function parseShareUrlNative(url: string, timeoutMs = 60000): Promise<unknown> {
  const w = bridgeWindow();
  const bridge = w?.MuseAndroid?.parseShareUrlAsync;
  if (!w || typeof bridge !== "function") {
    return Promise.resolve({
      ok: false,
      error: "当前平台没有安卓内置解析桥（仅安卓 App 内支持平台链接解析）",
    });
  }
  installBridgeCallbacks(w);
  parseSeq += 1;
  const reqId = `parse-${Date.now().toString(36)}-${parseSeq.toString(36)}`;
  return new Promise<unknown>((resolve) => {
    const timer = setTimeout(() => {
      parsePending.delete(reqId);
      resolve({ ok: false, error: "内置解析超时（平台响应较慢），请稍后重试" });
    }, timeoutMs);
    parsePending.set(reqId, { resolve, timer });
    try {
      bridge(reqId, url);
    } catch (e) {
      const call = parsePending.get(reqId);
      if (call) {
        clearTimeout(call.timer);
        parsePending.delete(reqId);
      }
      resolve({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });
}

/** Save a media URL / data URL / base64 to Android gallery via MediaStore. Never rejects. */
export function saveMediaToGallery(opts: {
  urlOrBase64: string;
  mimeType: string;
  fileName: string;
  timeoutMs?: number;
}): Promise<GallerySaveResult> {
  const w = bridgeWindow();
  const bridge = w?.MuseAndroid?.saveMediaToGalleryAsync;
  if (!w || typeof bridge !== "function") {
    return Promise.resolve({
      ok: false,
      unsupported: true,
      error: "当前平台没有安卓相册桥（仅安卓 App 内支持保存到手机相册）",
    });
  }
  installBridgeCallbacks(w);
  gallerySeq += 1;
  const reqId = `gal-${Date.now().toString(36)}-${gallerySeq.toString(36)}`;
  const timeoutMs = opts.timeoutMs ?? 180000;
  return new Promise<GallerySaveResult>((resolve) => {
    const timer = setTimeout(() => {
      galleryPending.delete(reqId);
      resolve({ ok: false, error: "保存相册超时（文件较大或网络较慢），请稍后重试" });
    }, timeoutMs);
    galleryPending.set(reqId, { resolve, timer });
    try {
      bridge(reqId, opts.urlOrBase64, opts.mimeType, opts.fileName);
    } catch (e) {
      /* c8 ignore next 4 */
      const call = galleryPending.get(reqId);
      if (call) {
        clearTimeout(call.timer);
        galleryPending.delete(reqId);
      }
      resolve({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });
}

/** Read the Android clipboard once (user tap only) and return the first detected link. Never throws. */
export function peekClipboardUrl(): { url: string; platform: MediaPlatform; text: string } | null {
  try {
    const w = bridgeWindow();
    const bridge = w?.MuseAndroid?.peekClipboardUrl;
    if (typeof bridge !== "function") return null;
    const raw = bridge();
    if (!raw) return null;
    let parsed: any = null;
    try {
      parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
    if (!parsed?.ok) return null;
    const text = typeof parsed.text === "string" ? parsed.text : "";
    const candidate = typeof parsed.url === "string" && parsed.url.trim() ? parsed.url.trim() : extractUrls(text)[0] ?? "";
    if (!candidate) return null;
    const url = normalizePastedUrl(candidate);
    if (!url) return null;
    const platform = detectPlatform(url);
    // Only offer links we can actually act on: supported platforms or direct media.
    if (platform === "unknown" && !detectDirectMedia(url)) return null;
    return { url, platform, text };
  } catch {
    return null;
  }
}

/* ---------------- Orchestration ---------------- */

export type ResolveOptions = {
  fetchImpl?: typeof fetch;
  /** Test seam: override the native parser call. */
  nativeParse?: (url: string, timeoutMs?: number) => Promise<unknown>;
  timeoutMs?: number;
};

async function fetchJson(doFetch: typeof fetch, url: string, timeoutMs: number): Promise<{ ok: boolean; status: number; json: unknown; error?: string }> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await doFetch(url, {
      method: "GET",
      headers: { Accept: "application/json" },
      credentials: "omit",
      signal: controller?.signal,
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json };
  } catch (e) {
    return { ok: false, status: 0, json: null, error: e instanceof Error ? e.message : String(e) };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Resolve one pasted link to downloadable media — zero configuration.
 * Never fabricates success: every failure carries an honest code + message.
 */
export async function resolveMediaLink(input: string, opts?: ResolveOptions): Promise<ResolveResult> {
  const url = normalizePastedUrl(input);
  if (!url) {
    const text = String(input ?? "").trim();
    if (!text) return fail("empty", "请先粘贴分享链接或直接媒体地址", "unknown");
    return fail("invalid_url", "没有在里面找到有效的链接（需要 http/https 开头的地址）", "unknown");
  }
  const platform = detectPlatform(url);

  // 1) Direct media URL — no parser needed.
  const direct = detectDirectMedia(url);
  if (direct) {
    return { ok: true, platform, protocol: "direct", items: [{ kind: direct.kind, mediaUrl: url }] };
  }

  // 2) WeChat Channels — honestly unsupported for pure-link watermark-free parsing.
  if (platform === "wechat_channels") {
    return fail(
      "wechat_channels_unsupported",
      "微信视频号有微信端加密，纯链接无法去水印下载。可以把视频先保存/转发到本机，再用「选本地视频/图片二创」直接放进画布。",
      platform,
      { canLocalImport: true },
    );
  }

  const timeoutMs = opts?.timeoutMs ?? 60000;

  // 3) Android App: built-in native zero-config parsers (no API config anywhere).
  const nativeParse = opts?.nativeParse ?? (hasBuiltinParserBridge() ? parseShareUrlNative : null);
  if (nativeParse) {
    const payload = await nativeParse(url, timeoutMs);
    return parseBuiltinPayload(payload, platform);
  }

  // 4) Web preview fallback: public zero-auth JSON endpoints for X / TikTok.
  const doFetch = opts?.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!doFetch) {
    return fail("request_failed", "当前环境无法发起网络请求", platform);
  }
  if (platform === "x") {
    const m = url.match(/(?:twitter\.com|x\.com)\/([^/?#]+)\/status\/(\d+)/i);
    if (m) {
      const user = m[1] ?? "";
      const id = m[2] ?? "";
      const fx = await fetchJson(doFetch, `https://api.fxtwitter.com/${user}/status/${id}`, timeoutMs);
      if (fx.ok && fx.json) {
        const parsed = parseFxTwitterResponse(fx.json);
        if (parsed.ok) return parsed;
      }
      const vx = await fetchJson(doFetch, `https://api.vxtwitter.com/${user}/status/${id}`, timeoutMs);
      if (vx.ok && vx.json) {
        const parsed = parseVxTwitterResponse(vx.json);
        if (parsed.ok) return parsed;
      }
      return fail("request_failed", "X 解析服务暂时连不上（网页预览可能被跨域拦截）；在安卓 App 内使用内置解析即可免配置直接解析。", platform);
    }
    return fail("unsupported_platform", "t.co 短链需要先在安卓 App 内展开（内置解析）；请直接粘贴 x.com/.../status/... 链接。", platform);
  }
  if (platform === "tiktok") {
    const api = `https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`;
    const res = await fetchJson(doFetch, api, timeoutMs);
    if (res.ok && res.json) {
      const parsed = parseTikwmResponse(res.json);
      if (parsed.ok) return parsed;
    }
    return fail("request_failed", "TikTok 解析服务暂时连不上（网页预览可能被跨域拦截）；在安卓 App 内使用内置解析即可免配置直接解析。", platform);
  }
  if (platform === "unknown") {
    return fail(
      "unsupported_platform",
      "没有识别到支持的平台链接。可以直接粘贴 .mp4 / .m4v / .mov / .webm 或 .jpg / .png / .webp 直链，或用「选本地视频/图片二创」。",
      platform,
    );
  }
  return fail(
    "native_unavailable",
    `${PLATFORM_LABELS[platform]}链接由安卓 App 内置解析器免配置解析（当前是网页预览，无法跨域抓取）。在 App 里点「解析并下载」即可；也可以先用「选本地视频/图片二创」。`,
    platform,
  );
}

/* ---------------- Mime / filename helpers ---------------- */

export function guessMimeFromUrl(url: string, kind: MediaKind): string {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    /* keep raw */
  }
  const ext = (/\.([a-z0-9]+)$/i.exec(path)?.[1] ?? "").toLowerCase();
  const map: Record<string, string> = {
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
    avif: "image/avif",
    bmp: "image/bmp",
  };
  return map[ext] ?? (kind === "video" ? "video/mp4" : "image/jpeg");
}

export function extensionForMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes("mp4")) return "mp4";
  if (m.includes("webm")) return "webm";
  if (m.includes("quicktime")) return "mov";
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  return "bin";
}

export function buildGalleryFileName(prefix: string, kind: MediaKind, mime: string): string {
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T]/g, "")
    .slice(0, 14);
  const safePrefix = (prefix || "muse-canvas").replace(/[^\w\u4e00-\u9fa5-]+/g, "_").slice(0, 24) || "muse-canvas";
  return `${safePrefix}_${kind === "video" ? "video" : "image"}_${stamp}.${extensionForMime(mime)}`;
}

/** Test surface (pure functions). */
export const __mediaDownloaderExports = {
  extractUrls,
  detectPlatform,
  detectDirectMedia,
  parseFxTwitterResponse,
  parseVxTwitterResponse,
  parseTikwmResponse,
  parseBuiltinPayload,
  resolveMediaLink,
  resolveNativeParserCallback,
  resolveGalleryCallback,
};
