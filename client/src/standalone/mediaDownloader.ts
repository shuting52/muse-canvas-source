// v0.11.5 — Watermark-free media downloader (client-side link parser).
//
// The app ships NO bundled/shared parser server and never fakes a download.
// Behaviour:
//   • Pasted text / share copy (e.g. 「复制打开抖音… https://v.douyin.com/xxxx/」)
//     → extract clean https URLs, detect the platform.
//   • Direct .mp4 / .webm / .mov / .jpg / .png / .webp links → no server needed.
//   • WeChat Channels (视频号) → honestly reported as unsupported for pure-link
//     watermark-free parsing (WeChat encrypts the media); the UI offers local
//     file import instead.
//   • Any other platform link → requires the user's own parser endpoint
//     configured in 设置 → 无水印下载服务 (localStorage):
//       1. cobalt JSON API  — POST { url, videoQuality: "1080", downloadMode: "auto" }
//          responses: tunnel / redirect / picker (or error)
//       2. custom yt-dlp JSON API — POST { url }
//          response: { ok, title, kind: "video"|"image", mediaUrl, coverUrl?, items? }
//   • Endpoint URLs are validated: https only by default, private / localhost
//     hosts blocked unless the user explicitly enables the dev toggle.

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
export type ParserProtocol = "cobalt" | "ytdlp";

export const MEDIA_PARSER_STORAGE_KEY = "muse-canvas-media-parser-v1";

export type ParserConfig = {
  protocol: ParserProtocol;
  endpoint: string;
  /** Explicit opt-in for http:// / localhost / private-network parser endpoints (local dev only). */
  devAllowPrivate?: boolean;
};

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

export const PARSER_PROTOCOL_LABELS: Record<ParserProtocol, string> = {
  cobalt: "cobalt JSON API",
  ytdlp: "自定义 yt-dlp JSON API",
};

export const PARSER_PROTOCOL_DOCS: Record<ParserProtocol, { request: string; response: string }> = {
  cobalt: {
    request: 'POST {endpoint} · { "url": "<链接>", "videoQuality": "1080", "downloadMode": "auto" }',
    response: 'status: "tunnel" | "redirect" → { url } ；"picker" → picker[] 列表；"error" → error.code',
  },
  ytdlp: {
    request: 'POST {endpoint} · { "url": "<链接>" }',
    response: '{ ok, title, kind: "video"|"image", mediaUrl, coverUrl?, items?: [{ kind, mediaUrl, coverUrl? }] }',
  },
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
  | "invalid_endpoint"
  | "insecure_endpoint"
  | "blocked_url"
  | "wechat_channels_unsupported"
  | "no_parser_configured"
  | "request_failed"
  | "http_error"
  | "parse_failed"
  | "parser_error";

export type ResolveResult =
  | {
      ok: true;
      platform: MediaPlatform;
      protocol: "direct" | ParserProtocol;
      title?: string;
      items: ParsedMediaItem[];
    }
  | {
      ok: false;
      code: ResolveErrorCode;
      message: string;
      platform: MediaPlatform;
      canConfigure: boolean;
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
  while (/[.,;:!?)\]}>，。！？、；：）】》」』]+$/.test(s)) {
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

/** Direct media file URL (no parser server needed) → its kind. */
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

/* ---------------- Endpoint validation ---------------- */

function isPrivateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return true;
  if (h === "::1" || h === "::" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80")) {
    return true;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) {
    const parts = h.split(".").map((n) => Number(n));
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (h === "metadata.google.internal") return true;
  return false;
}

export type EndpointValidation =
  | { ok: true; url: string }
  | { ok: false; code: "invalid_endpoint" | "insecure_endpoint" | "blocked_url"; message: string };

/**
 * Validate a parser endpoint. https only by default; private / localhost hosts
 * are blocked unless the user explicitly enabled the dev toggle.
 */
export function validateParserEndpoint(
  endpoint: string,
  opts?: { devAllowPrivate?: boolean },
): EndpointValidation {
  const raw = String(endpoint ?? "").trim();
  if (!raw) return { ok: false, code: "invalid_endpoint", message: "解析服务地址不能为空" };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, code: "invalid_endpoint", message: "解析服务地址格式不正确，需要完整的 https:// 地址" };
  }
  const host = parsed.hostname.toLowerCase();
  const priv = isPrivateHost(host);
  if (parsed.protocol !== "https:") {
    if (parsed.protocol === "http:" && priv && opts?.devAllowPrivate) {
      return { ok: true, url: parsed.toString() };
    }
    return {
      ok: false,
      code: parsed.protocol === "http:" ? "insecure_endpoint" : "invalid_endpoint",
      message:
        parsed.protocol === "http:"
          ? "解析服务默认只允许 https://（本机开发地址请在下方勾选「允许本机 / 私有地址」）"
          : "解析服务地址只支持 http(s) 链接",
    };
  }
  if (priv && !opts?.devAllowPrivate) {
    return {
      ok: false,
      code: "blocked_url",
      message: "出于安全考虑，默认禁止把解析请求发往本机 / 私有网络地址（如确为本地开发请勾选「允许本机 / 私有地址」）",
    };
  }
  return { ok: true, url: parsed.toString() };
}

/* ---------------- Parser config (localStorage) ---------------- */

function storageOrNull(): Storage | null {
  try {
    if (typeof localStorage === "undefined" || !localStorage) return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function normalizeParserConfig(input: Partial<ParserConfig> | null | undefined): ParserConfig {
  const protocol: ParserProtocol = input?.protocol === "ytdlp" ? "ytdlp" : "cobalt";
  return {
    protocol,
    endpoint: String(input?.endpoint ?? "").trim(),
    devAllowPrivate: Boolean(input?.devAllowPrivate),
  };
}

export function loadParserConfig(storage?: Storage | null): ParserConfig | null {
  const s = storage === undefined ? storageOrNull() : storage;
  if (!s) return null;
  try {
    const raw = s.getItem(MEDIA_PARSER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ParserConfig>;
    const cfg = normalizeParserConfig(parsed);
    if (!cfg.endpoint) return null;
    return cfg;
  } catch {
    return null;
  }
}

export function saveParserConfig(config: Partial<ParserConfig>, storage?: Storage | null): ParserConfig {
  const cfg = normalizeParserConfig(config);
  const s = storage === undefined ? storageOrNull() : storage;
  if (s) {
    try {
      if (!cfg.endpoint) s.removeItem(MEDIA_PARSER_STORAGE_KEY);
      else s.setItem(MEDIA_PARSER_STORAGE_KEY, JSON.stringify(cfg));
    } catch {
      /* storage full / private mode — keep in-memory config returned below */
    }
  }
  return cfg;
}

export function clearParserConfig(storage?: Storage | null): void {
  const s = storage === undefined ? storageOrNull() : storage;
  try {
    s?.removeItem(MEDIA_PARSER_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------------- Response parsers ---------------- */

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
  extra?: Partial<{ canConfigure: boolean; canLocalImport: boolean }>,
): ResolveResult {
  return {
    ok: false,
    code,
    message,
    platform,
    canConfigure: extra?.canConfigure ?? true,
    canLocalImport: extra?.canLocalImport ?? true,
  };
}

const COBALT_ERROR_TEXT: Record<string, string> = {
  "error.api.link.invalid": "这个链接解析服务无法识别",
  "error.api.content.video.unavailable": "内容不可用（可能已删除、私密或地区限制）",
  "error.api.content.video.empty": "没取到可下载的媒体",
  "error.api.content.audio.missing": "该内容没有可用音轨",
  "error.api.rate_limit": "解析服务被限流，请稍后再试",
  "error.api.auth.jwt.missing": "解析服务需要登录（cobalt：缺少访问令牌）",
  "error.api.auth.jwt.invalid": "解析服务的访问令牌无效",
  "error.api.unsupported": "解析服务不支持这个平台或链接",
};

/** Parse a cobalt JSON API response (tunnel / redirect / picker / error). */
export function parseCobaltResponse(json: unknown, platform: MediaPlatform = "unknown"): ResolveResult {
  if (!json || typeof json !== "object") {
    return fail("parse_failed", "解析服务返回的不是 JSON 对象", platform);
  }
  const obj = json as Record<string, unknown>;
  const status = typeof obj.status === "string" ? obj.status.toLowerCase() : "";
  if (status === "error" || typeof obj.error === "object" || typeof obj.error === "string") {
    const errCode =
      typeof obj.error === "object" && obj.error
        ? String((obj.error as Record<string, unknown>).code ?? "")
        : String(obj.error ?? "");
    const text =
      COBALT_ERROR_TEXT[errCode] ??
      (typeof obj.text === "string" && obj.text.trim() ? obj.text.trim() : "") ??
      "";
    return fail(
      "parser_error",
      `解析服务返回错误：${text || errCode || "未知错误"}${errCode && text ? `（${errCode}）` : ""}`,
      platform,
    );
  }
  if (status === "picker" && Array.isArray(obj.picker)) {
    const items: ParsedMediaItem[] = [];
    for (const entry of obj.picker as Array<Record<string, unknown>>) {
      if (!entry || typeof entry !== "object") continue;
      const url = asHttpUrl(entry.url);
      if (!url) continue;
      const type = String(entry.type ?? "video").toLowerCase();
      const cover = asHttpUrl(entry.thumb);
      items.push({
        kind: type === "photo" || type === "image" ? "image" : "video",
        mediaUrl: url,
        ...(cover ? { coverUrl: cover } : {}),
      });
    }
    if (!items.length) return fail("parse_failed", "解析服务返回了空列表（picker 里没有可用媒体）", platform);
    return { ok: true, platform, protocol: "cobalt", items };
  }
  // tunnel / redirect — both carry a final media url. Older/minimal servers
  // simply omit status and return { url }.
  const url = asHttpUrl(obj.url);
  if ((status === "tunnel" || status === "redirect" || status === "") && url) {
    const filename = typeof obj.filename === "string" && obj.filename.trim() ? obj.filename.trim() : undefined;
    const directKind = detectDirectMedia(url)?.kind;
    return {
      ok: true,
      platform,
      protocol: "cobalt",
      title: filename,
      items: [{ kind: directKind ?? "video", mediaUrl: url }],
    };
  }
  return fail("parse_failed", "无法识别解析服务返回格式（需要 cobalt 的 tunnel / redirect / picker）", platform);
}

/** Parse a custom yt-dlp JSON API response: { ok, title, kind, mediaUrl, coverUrl?, items? }. */
export function parseYtdlpResponse(json: unknown, platform: MediaPlatform = "unknown"): ResolveResult {
  if (!json || typeof json !== "object") {
    return fail("parse_failed", "解析服务返回的不是 JSON 对象", platform);
  }
  const obj = json as Record<string, unknown>;
  if (obj.ok === false) {
    const msg = typeof obj.error === "string" && obj.error.trim() ? obj.error.trim() : "解析服务返回失败";
    return fail("parser_error", `解析服务返回错误：${msg}`, platform);
  }
  const kindOf = (value: unknown, url: string): MediaKind => {
    if (value === "image" || value === "video") return value;
    return detectDirectMedia(url)?.kind ?? "video";
  };
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim() : undefined;
  const items: ParsedMediaItem[] = [];
  if (Array.isArray(obj.items)) {
    for (const entry of obj.items as Array<Record<string, unknown>>) {
      if (!entry || typeof entry !== "object") continue;
      const url = asHttpUrl(entry.mediaUrl ?? entry.url);
      if (!url) continue;
      const cover = asHttpUrl(entry.coverUrl ?? entry.thumbUrl ?? entry.thumbnail);
      items.push({
        kind: kindOf(entry.kind ?? entry.type, url),
        mediaUrl: url,
        ...(cover ? { coverUrl: cover } : {}),
        ...(typeof entry.title === "string" && entry.title.trim() ? { title: entry.title.trim() } : {}),
      });
    }
  }
  if (!items.length) {
    const url = asHttpUrl(obj.mediaUrl ?? obj.url);
    if (!url) {
      return fail("parse_failed", "解析服务没有返回可用的 mediaUrl，或缺少 kind / items 字段", platform);
    }
    const cover = asHttpUrl(obj.coverUrl ?? obj.thumbUrl ?? obj.thumbnail);
    items.push({
      kind: kindOf(obj.kind ?? obj.type, url),
      mediaUrl: url,
      ...(cover ? { coverUrl: cover } : {}),
      ...(title ? { title } : {}),
    });
  }
  return { ok: true, platform, protocol: "ytdlp", title, items };
}

export function parseParserResponse(
  protocol: ParserProtocol,
  json: unknown,
  platform: MediaPlatform = "unknown",
): ResolveResult {
  return protocol === "ytdlp" ? parseYtdlpResponse(json, platform) : parseCobaltResponse(json, platform);
}

/* ---------------- Orchestration ---------------- */

export type ResolveOptions = {
  config?: ParserConfig | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export function buildParserRequestBody(protocol: ParserProtocol, url: string): Record<string, unknown> {
  return protocol === "ytdlp"
    ? { url }
    : { url, videoQuality: "1080", downloadMode: "auto" };
}

/**
 * Resolve one pasted link to downloadable media.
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
      "微信视频号有微信端加密，纯链接无法去水印下载。可以把视频先保存/转发到本机，再用「选本地视频上画布二创」直接放进画布。",
      platform,
      { canConfigure: false, canLocalImport: true },
    );
  }

  // 3) Any platform link needs the user's parser endpoint.
  const config = opts?.config === undefined ? loadParserConfig() : opts.config;
  if (!config || !config.endpoint) {
    return fail(
      "no_parser_configured",
      `这是${PLATFORM_LABELS[platform]}链接，需要先到「设置 → 无水印下载服务」配置你自己的解析服务地址（cobalt 或自定义 yt-dlp）。本机不内置公共解析服务，也不会伪造下载结果；也可以直接贴 .mp4 / .jpg 直链，或先用「选本地视频/图片二创」。`,
      platform,
      { canConfigure: true, canLocalImport: true },
    );
  }
  const endpointCheck = validateParserEndpoint(config.endpoint, {
    devAllowPrivate: config.devAllowPrivate,
  });
  if (!endpointCheck.ok) {
    return fail(endpointCheck.code, endpointCheck.message, platform, {
      canConfigure: true,
      canLocalImport: true,
    });
  }

  // 4) Call the parser server.
  const doFetch = opts?.fetchImpl ?? (typeof fetch === "function" ? fetch : null);
  if (!doFetch) {
    return fail("request_failed", "当前环境无法发起网络请求", platform);
  }
  const protocol: ParserProtocol = config.protocol === "ytdlp" ? "ytdlp" : "cobalt";
  const body = buildParserRequestBody(protocol, url);
  let res: Response;
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutMs = opts?.timeoutMs ?? 45000;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    res = await doFetch(endpointCheck.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      signal: controller?.signal,
    });
  } catch (e) {
    if (timer) clearTimeout(timer);
    const reason = e instanceof Error ? e.message : String(e);
    return fail(
      "request_failed",
      `连不上解析服务（${reason || "网络错误"}）。请检查地址是否可访问，或在「设置 → 无水印下载服务」重新测试。`,
      platform,
    );
  }
  if (timer) clearTimeout(timer);

  let json: unknown = null;
  let rawText = "";
  try {
    rawText = await res.text();
    json = rawText ? JSON.parse(rawText) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    // Cobalt may answer with a JSON error object on non-2xx.
    if (json && typeof json === "object") {
      const parsed = parseParserResponse(protocol, json, platform);
      if (parsed.ok === false && parsed.code === "parser_error") return parsed;
    }
    return fail(
      "http_error",
      `解析服务返回 HTTP ${res.status}${rawText ? `：${rawText.slice(0, 120)}` : ""}`,
      platform,
    );
  }
  if (json === null) {
    return fail("parse_failed", "解析服务返回的不是有效 JSON（检查地址是否指向 API 根路径）", platform);
  }
  return parseParserResponse(protocol, json, platform);
}

/* ---------------- Android gallery bridge wrappers ---------------- */

export type GallerySaveResult = {
  ok: boolean;
  uri?: string;
  savedPath?: string;
  error?: string;
  /** True when the current platform has no Android MediaStore bridge. */
  unsupported?: boolean;
};

type GalleryWindow = Window & {
  MuseAndroid?: {
    saveMediaToGalleryAsync?: (
      reqId: string,
      urlOrBase64: string,
      mimeType: string,
      fileName: string,
    ) => void;
    peekClipboardUrl?: () => string;
  };
  __museGalleryCallback?: (reqId: string, resultJson: string) => void;
};

type GalleryPending = {
  resolve: (r: GallerySaveResult) => void;
  timer: ReturnType<typeof setTimeout>;
};

const galleryPending = new Map<string, GalleryPending>();
let gallerySeq = 0;

function galleryWindow(): GalleryWindow | null {
  try {
    if (typeof window === "undefined" || !window) return null;
    return window as unknown as GalleryWindow;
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

function installGalleryCallback(w: GalleryWindow): void {
  if (typeof w.__museGalleryCallback === "function") return;
  w.__museGalleryCallback = (reqId: string, resultJson: string) => {
    resolveGalleryCallback(reqId, resultJson);
  };
}

export function hasGalleryBridge(): boolean {
  const w = galleryWindow();
  return Boolean(w?.MuseAndroid?.saveMediaToGalleryAsync);
}

/** Save a media URL / data URL / base64 to Android gallery via MediaStore. Never rejects. */
export function saveMediaToGallery(opts: {
  urlOrBase64: string;
  mimeType: string;
  fileName: string;
  timeoutMs?: number;
}): Promise<GallerySaveResult> {
  const w = galleryWindow();
  const bridge = w?.MuseAndroid?.saveMediaToGalleryAsync;
  if (!w || typeof bridge !== "function") {
    return Promise.resolve({
      ok: false,
      unsupported: true,
      error: "当前平台没有安卓相册桥（仅安卓 App 内支持保存到手机相册）",
    });
  }
  installGalleryCallback(w);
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
    const w = galleryWindow();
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
  parseCobaltResponse,
  parseYtdlpResponse,
  validateParserEndpoint,
  resolveMediaLink,
};
