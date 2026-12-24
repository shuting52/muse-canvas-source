// v0.14.11 — POSE & CHARACTER Atlas (https://ai-pose-gallery.anhao.app)
// reference-library client.
//
// Primary data source: the public, read-only, zero-API-Key, CORS-enabled
// Remote MCP endpoint, Streamable HTTP JSON-RPC (`tools/call`):
//   POST https://ai-pose-gallery.anhao.app/mcp
//   body: { jsonrpc:"2.0", id, method:"tools/call", params:{ name, arguments } }
//   reply: { jsonrpc:"2.0", id, result:{ content:[{ type:"text", text:"<json>" }] } }
// Tool names / argument schemas / response fields mirror the deployed MCP
// server (anhao/ai-pose-gallery-zh · functions/mcp/server.ts):
//   get_gallery_stats · search_characters · search_poses · search_costumes
//   search_portraits · get_item_detail · compose_character_recipe
//   build_character_sheet_prompt
//
// Automatic source fallback: when the Worker endpoint is rate limited or
// offline (Cloudflare 429 / Error 1027 owner plan limit / no network), the
// client reads the exact same real datasets and original thumbnails/HD
// images from the upstream MIT repository on GitHub raw. No mocked data.
//
// Nothing is bundled into the APK (the upstream library is ~6.8 GB); only
// lightweight per-session memory + localStorage result caching lives here.

export type AtlasKind = "character" | "pose" | "costume" | "portrait";
export type AtlasSource = "mcp" | "fallback";

export const POSE_ATLAS_SITE = "https://ai-pose-gallery.anhao.app";
export const POSE_ATLAS_MCP_URL = `${POSE_ATLAS_SITE}/mcp`;
export const POSE_ATLAS_RAW_BASE =
  "https://raw.githubusercontent.com/anhao/ai-pose-gallery-zh/main";
export const POSE_ATLAS_ATTRIBUTION =
  "来源：POSE & CHARACTER Atlas · 仅供学习与创作参考";

export interface AtlasCount {
  name: string;
  count: number;
}

export interface AtlasStats {
  totals: {
    characters: number;
    poses_total: number;
    poses_sfw: number;
    costumes_total: number;
    costumes_sfw: number;
    portraits: number;
    total_items: number;
  };
  character_categories: AtlasCount[];
  character_styles: AtlasCount[];
  pose_categories_sfw: AtlasCount[];
  pose_angles: string[];
  costume_sources: AtlasCount[];
  costume_categories_sfw: AtlasCount[];
  portrait_lengths: AtlasCount[];
  portrait_hairstyles: AtlasCount[];
  source: AtlasSource;
}

export interface AtlasItem {
  type: AtlasKind;
  id: string;
  name?: string;
  name_en?: string;
  title?: string;
  title_en?: string;
  category?: string;
  category_en?: string;
  style?: string;
  gender?: string;
  age?: string;
  height?: string;
  hair?: string;
  hair_en?: string;
  outfit_summary?: string;
  outfit_summary_en?: string;
  tags?: string[];
  palette?: string[];
  dimensions?: { width: number; height: number };
  image_url: string;
  thumbnail_url: string;
  preview_url?: string;
  page_url?: string;
  license?: string;
  // pose
  pose_number?: string;
  system?: string;
  system_en?: string;
  angle?: string;
  angle_en?: string;
  is_nsfw?: boolean;
  mode?: "mannequin" | "depth";
  mannequin_url?: string;
  depth_url?: string;
  depth_thumbnail_url?: string;
  // costume
  tier?: "现实" | "二次元";
  japanese_name?: string;
  english_keywords?: string;
  source?: string;
  source_url?: string;
  views?: Array<{
    id: string;
    label: string;
    image_url: string;
    thumbnail_url: string;
  }>;
  // portrait
  section?: string;
  hair_length?: string;
  hairstyle?: string;
  hairstyle_en?: string;
  featured?: boolean;
  popular?: boolean;
}

export interface AtlasQuery {
  query?: string;
  category?: string;
  style?: string;
  angle?: string;
  tier?: string;
  hairLength?: string;
  hairstyle?: string;
  offset?: number;
  limit?: number;
}

/** Facets derived from the raw dataset in fallback mode (fills the chip rows). */
export interface AtlasFacets {
  character_categories?: AtlasCount[];
  character_styles?: AtlasCount[];
  pose_categories_sfw?: AtlasCount[];
  pose_angles?: string[];
  costume_sources?: AtlasCount[];
  costume_categories_sfw?: AtlasCount[];
  portrait_lengths?: AtlasCount[];
  portrait_hairstyles?: AtlasCount[];
  totals?: Partial<AtlasStats["totals"]>;
}

export interface AtlasSearchResult {
  items: AtlasItem[];
  totalMatched: number;
  offset: number;
  source: AtlasSource;
  facets?: AtlasFacets;
}

const NSFW_POSE_SYSTEMS = new Set(["全身单人・性感系", "双人缠绵"]);
const NSFW_COSTUME_CATEGORIES = new Set(["内衣・睡衣", "性感穿搭"]);
const POSE_ANGLES = ["正面", "斜侧", "侧面", "俯视", "仰视"] as const;
const POSE_ANGLE_ALIASES: Record<string, string> = {
  正面: "正面",
  front: "正面",
  "front view": "正面",
  斜侧: "斜侧",
  "three-quarter": "斜侧",
  "three quarter": "斜侧",
  "3/4": "斜侧",
  "3/4 view": "斜侧",
  diag: "斜侧",
  diagonal: "斜侧",
  侧面: "侧面",
  side: "侧面",
  "side view": "侧面",
  俯视: "俯视",
  high: "俯视",
  "high angle": "俯视",
  top: "俯视",
  仰视: "仰视",
  low: "仰视",
  "low angle": "仰视",
};

const MCP_TIMEOUT_MS = 9000;
const STATS_TIMEOUT_MS = 6000;
const CACHE_PREFIX = "muse-canvas-pose-atlas-v1:";
const CACHE_TTL_MS = 30 * 60 * 1000;
const PAGE_LIMIT = 20;

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === "object" && (err as { name?: string }).name === "AbortError");
}

function clampLimit(raw: unknown): number {
  const n = typeof raw === "number" && Number.isFinite(raw) ? Math.round(raw) : PAGE_LIMIT;
  return Math.max(1, Math.min(20, n));
}

function clampOffset(raw: unknown): number {
  const n = typeof raw === "number" && Number.isFinite(raw) ? Math.round(raw) : 0;
  return Math.max(0, n);
}

function countBy<T>(items: T[], key: (item: T) => string): AtlasCount[] {
  const map = new Map<string, number>();
  for (const item of items) {
    const k = key(item);
    if (!k) continue;
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"));
}

function tokens(query?: string): string[] {
  if (!query) return [];
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

function matchesAll(haystack: string, list: string[]): boolean {
  if (!list.length) return true;
  const h = haystack.toLowerCase();
  return list.every((t) => h.includes(t));
}

function rawUrl(rawPath: string | undefined): string {
  if (!rawPath) return "";
  if (/^https?:\/\//i.test(rawPath)) return rawPath;
  if (rawPath.startsWith("data:")) return rawPath;
  return `${POSE_ATLAS_RAW_BASE}/${rawPath.replace(/^\/+/, "")}`;
}

function poseDepthImagePath(rawPath: string): string {
  if (!rawPath || /^https?:\/\//i.test(rawPath)) return rawPath;
  const clean = rawPath.replace(/^\/+/, "");
  if (clean.startsWith("img/depth/")) return clean;
  if (clean.startsWith("img/")) {
    return `img/depth/${clean.slice("img/".length).replace(/\.(png|jpe?g)$/i, ".webp")}`;
  }
  return clean;
}

function poseDepthThumbPath(rawPath: string): string {
  if (!rawPath || /^https?:\/\//i.test(rawPath)) return rawPath;
  const clean = rawPath.replace(/^\/+/, "");
  if (clean.startsWith("thumbs/depth/")) return clean;
  if (clean.startsWith("thumbs/")) {
    return `thumbs/depth/${clean.slice("thumbs/".length).replace(/\.(jpe?g|png)$/i, ".webp")}`;
  }
  return clean;
}

function isNsfwPose(item: { 体系?: string }): boolean {
  return NSFW_POSE_SYSTEMS.has(item.体系 ?? "");
}

function isNsfwCostume(item: { 敏感?: boolean; 分类?: string }): boolean {
  return Boolean(item.敏感) || NSFW_COSTUME_CATEGORIES.has(item.分类 ?? "");
}

function costumeAttribution(item: {
  source?: string;
  来源?: string;
  来源地址?: string;
}): { source: string; source_url: string; license: string } {
  if (item.source === "charadb") {
    return {
      source: item.来源 || "たき AI · CharaDB",
      source_url: item.来源地址 || "https://charadb-2fi.pages.dev/",
      license:
        "Metadata CC0; images loaded from original site for personal AI reference only (no real-person, minor, or redistribution use)",
    };
  }
  if (item.source === "shisei") {
    return {
      source: item.来源 || "Shisei · wquguru",
      source_url: item.来源地址 || "https://github.com/wquguru/shisei",
      license: "CC0 1.0 (AI-generated Chinese historical costume reference; attribution appreciated)",
    };
  }
  if (item.source === "gia-anime") {
    return {
      source: item.来源 || "ギア · 动漫服装 (@giaaibusi)",
      source_url: item.来源地址 || "https://ai-costume-anime-gallery.pages.dev/",
      license:
        "Original creator ギア (@giaaibusi); free for personal learning & AI generation reference, no commercial resale/redistribution",
    };
  }
  return {
    source: "ギア · 现实服装 (@giaaibusi)",
    source_url: "https://ai-costume-gallery.pages.dev/",
    license:
      "Original creator ギア (@giaaibusi); free for personal learning & AI generation reference, no commercial resale/redistribution",
  };
}

/* ------------------------------------------------------------------ */
/* Lightweight localStorage result cache                               */
/* ------------------------------------------------------------------ */

type CacheEntry<T> = { t: number; v: T };

function cacheGet<T>(key: string): T | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (!parsed || typeof parsed.t !== "number") return null;
    if (Date.now() - parsed.t > CACHE_TTL_MS) {
      localStorage.removeItem(CACHE_PREFIX + key);
      return null;
    }
    return parsed.v;
  } catch {
    return null;
  }
}

function cacheSet<T>(key: string, value: T): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(CACHE_PREFIX + key, JSON.stringify({ t: Date.now(), v: value }));
  } catch {
    /* quota / private mode: cache is optional */
  }
}

/* ------------------------------------------------------------------ */
/* Remote MCP (Streamable HTTP JSON-RPC, stateless)                    */
/* ------------------------------------------------------------------ */

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } catch (err) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (timedOut) throw new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）`);
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

function parseMcpPayload(rawText: string, contentType: string): unknown {
  if (contentType.includes("text/event-stream")) {
    const dataLines = rawText
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    const last = dataLines[dataLines.length - 1];
    if (!last) throw new Error("MCP 返回为空");
    return JSON.parse(last);
  }
  return JSON.parse(rawText);
}

async function mcpCall<T>(
  name: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
  timeoutMs = MCP_TIMEOUT_MS,
): Promise<T> {
  const res = await fetchWithTimeout(
    POSE_ATLAS_MCP_URL,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    },
    timeoutMs,
    signal,
  );
  if (!res.ok) throw new Error(`MCP HTTP ${res.status}`);
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const rawText = await res.text();
  if (!contentType.includes("json") && !contentType.includes("event-stream")) {
    throw new Error("MCP 返回了非 JSON 响应（可能被限流）");
  }
  const payload = parseMcpPayload(rawText, contentType);
  const msg = (Array.isArray(payload) ? payload[0] : payload) as
    | {
        result?: {
          content?: Array<{ type?: string; text?: string }>;
          isError?: boolean;
        };
        error?: { message?: string };
      }
    | undefined;
  if (msg?.error) throw new Error(msg.error.message || "MCP 调用失败");
  const content = msg?.result?.content;
  const textBlock = content?.find((block) => block.type === "text")?.text;
  if (msg?.result?.isError) {
    throw new Error(textBlock?.slice(0, 240) || `MCP 工具 ${name} 返回错误`);
  }
  if (!textBlock) throw new Error("MCP 返回内容为空");
  try {
    return JSON.parse(textBlock) as T;
  } catch {
    throw new Error("MCP 返回内容无法解析");
  }
}

/* ------------------------------------------------------------------ */
/* GitHub raw real-dataset fallback (same files the site deploys)      */
/* ------------------------------------------------------------------ */

interface RawCharacter {
  id: string;
  姓名: string;
  性别: string;
  年龄: string;
  身高: string;
  画风: string;
  分类: string;
  发型: string;
  标题: string;
  标签: string[];
  穿搭摘要: string;
  色卡: string[];
  宽: number;
  高: number;
  字节数: number;
  缩略图: string;
  原图: string;
  检索: string;
}

interface RawPose {
  id: string;
  体系: string;
  姿势编号: string;
  分类: string;
  姿势名称: string;
  角度: string;
  缩略图: string;
  原图: string;
  检索: string;
}

interface RawCostumeView {
  id: string;
  label: string;
  缩略图: string;
  预览图: string;
  原图: string;
}

interface RawCostume {
  id: string;
  source?: "charadb" | "gia-anime" | "shisei";
  一级分类?: "现实" | "二次元";
  来源?: string;
  来源地址?: string;
  日文名称?: string;
  敏感?: boolean;
  分类: string;
  服装名称: string;
  标签: string[];
  关键词: string;
  缩略图: string;
  预览图: string;
  原图: string;
  views?: RawCostumeView[];
  检索: string;
}

interface RawPortrait {
  id: string;
  分区: string;
  发长: string;
  发型名称: string;
  标题: string;
  宽: number;
  高: number;
  字节数: number;
  精选: boolean;
  热门: boolean;
  缩略图: string;
  原图: string;
  检索: string;
}

const rawDatasetCache = new Map<string, Promise<unknown>>();

async function loadRawDataset<T>(file: string, signal?: AbortSignal): Promise<T> {
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  const cached = rawDatasetCache.get(file);
  if (cached) return cached as Promise<T>;
  const task = (async () => {
    const res = await fetchWithTimeout(
      `${POSE_ATLAS_RAW_BASE}/data/${file}`,
      { method: "GET", cache: "force-cache" },
      20000,
      signal,
    );
    if (!res.ok) throw new Error(`原始数据 HTTP ${res.status}`);
    return (await res.json()) as T;
  })();
  rawDatasetCache.set(file, task);
  try {
    return (await task) as T;
  } catch (err) {
    rawDatasetCache.delete(file);
    throw err;
  }
}

function serializeCharacter(r: RawCharacter): AtlasItem {
  return {
    type: "character",
    id: r.id,
    name: r.姓名,
    category: r.分类,
    style: r.画风,
    gender: r.性别,
    age: r.年龄,
    height: r.身高,
    hair: r.发型,
    title: r.标题,
    outfit_summary: r.穿搭摘要,
    tags: r.标签 ?? [],
    palette: r.色卡 ?? [],
    dimensions: { width: r.宽, height: r.高 },
    image_url: rawUrl(r.原图),
    thumbnail_url: rawUrl(r.缩略图),
    page_url: `${POSE_ATLAS_SITE}/characters`,
    license: "Original AI Pose Gallery character sheet (free for AI learning & creative reference)",
  };
}

function serializePose(r: RawPose): AtlasItem {
  const mannequinUrl = rawUrl(r.原图);
  const mannequinThumb = rawUrl(r.缩略图);
  return {
    type: "pose",
    id: r.id,
    pose_number: r.姿势编号,
    system: r.体系,
    category: r.分类,
    name: r.姿势名称,
    angle: r.角度,
    is_nsfw: isNsfwPose(r),
    mode: "mannequin",
    image_url: mannequinUrl,
    thumbnail_url: mannequinThumb,
    mannequin_url: mannequinUrl,
    depth_url: rawUrl(poseDepthImagePath(r.原图)),
    depth_thumbnail_url: rawUrl(poseDepthThumbPath(r.缩略图)),
    page_url: `${POSE_ATLAS_SITE}/poses`,
    license:
      "Original creator ギア (@giaaibusi); free for personal learning & AI reference, no resale/redistribution",
  };
}

function serializeCostume(r: RawCostume): AtlasItem {
  const attr = costumeAttribution(r);
  const tier: "现实" | "二次元" = r.一级分类 === "二次元" ? "二次元" : "现实";
  return {
    type: "costume",
    id: r.id,
    tier,
    category: r.分类,
    name: r.服装名称,
    ...(r.日文名称 ? { japanese_name: r.日文名称 } : {}),
    tags: r.标签 ?? [],
    english_keywords: r.关键词 ?? "",
    is_nsfw: isNsfwCostume(r),
    image_url: rawUrl(r.原图 || r.预览图),
    preview_url: rawUrl(r.预览图 || r.原图),
    thumbnail_url: rawUrl(r.缩略图),
    ...(r.views?.length
      ? {
          views: r.views.map((v) => ({
            id: v.id,
            label: v.label,
            image_url: rawUrl(v.原图 || v.预览图),
            thumbnail_url: rawUrl(v.缩略图),
          })),
        }
      : {}),
    source: attr.source,
    source_url: attr.source_url,
    license: attr.license,
    page_url: `${POSE_ATLAS_SITE}/costumes`,
  };
}

function serializePortrait(r: RawPortrait): AtlasItem {
  return {
    type: "portrait",
    id: r.id,
    section: r.分区,
    hair_length: r.发长,
    hairstyle: r.发型名称,
    title: r.标题,
    featured: r.精选,
    popular: r.热门,
    dimensions: { width: r.宽, height: r.高 },
    image_url: rawUrl(r.原图),
    thumbnail_url: rawUrl(r.缩略图),
    page_url: `${POSE_ATLAS_SITE}/portraits`,
    license: "CC0 1.0 Public Domain (commercial use allowed)",
  };
}

async function loadCharactersRaw(signal?: AbortSignal): Promise<RawCharacter[]> {
  return loadRawDataset<RawCharacter[]>("character-zh.json", signal);
}

async function loadPosesRaw(signal?: AbortSignal): Promise<RawPose[]> {
  return loadRawDataset<RawPose[]>("pose-zh.json", signal);
}

async function loadCostumesRaw(signal?: AbortSignal): Promise<RawCostume[]> {
  const [giaReal, anime, giaAnime, shisei] = await Promise.all([
    loadRawDataset<RawCostume[]>("costume-zh.json", signal),
    loadRawDataset<RawCostume[]>("costume-anime-zh.json", signal),
    loadRawDataset<RawCostume[]>("costume-gia-anime-zh.json", signal),
    loadRawDataset<RawCostume[]>("costume-shisei-zh.json", signal),
  ]);
  return [...giaReal, ...anime, ...giaAnime, ...shisei];
}

async function loadPortraitsRaw(signal?: AbortSignal): Promise<RawPortrait[]> {
  return loadRawDataset<RawPortrait[]>("portrait-zh.json", signal);
}

export function atlasFacetsForCharacters(list: RawCharacter[]): AtlasFacets {
  return {
    character_categories: countBy(list, (c) => c.分类),
    character_styles: countBy(list, (c) => c.画风),
    totals: { characters: list.length },
  };
}

export function atlasFacetsForPoses(list: RawPose[]): AtlasFacets {
  const sfw = list.filter((p) => !isNsfwPose(p));
  return {
    pose_categories_sfw: countBy(sfw, (p) => p.分类),
    pose_angles: [...POSE_ANGLES],
    totals: { poses_total: list.length, poses_sfw: sfw.length },
  };
}

export function atlasFacetsForCostumes(list: RawCostume[]): AtlasFacets {
  const sfw = list.filter((c) => !isNsfwCostume(c));
  return {
    costume_sources: countBy(list, (c) => c.source || "gia-real"),
    costume_categories_sfw: countBy(sfw, (c) => c.分类),
    totals: { costumes_total: list.length, costumes_sfw: sfw.length },
  };
}

export function atlasFacetsForPortraits(list: RawPortrait[]): AtlasFacets {
  return {
    portrait_lengths: countBy(list, (p) => p.发长),
    portrait_hairstyles: countBy(list, (p) => p.发型名称),
    totals: { portraits: list.length },
  };
}

async function searchFallback(
  kind: AtlasKind,
  q: AtlasQuery,
  safeMode: boolean,
  signal?: AbortSignal,
): Promise<AtlasSearchResult> {
  const limit = clampLimit(q.limit);
  const offset = clampOffset(q.offset);
  const queryTokens = tokens(q.query);
  const cat = q.category?.trim().toLowerCase() ?? "";

  if (kind === "character") {
    const list = await loadCharactersRaw(signal);
    const styleFilter = q.style?.trim().toLowerCase() ?? "";
    const matched = list.filter((item) => {
      if (cat && item.分类.toLowerCase() !== cat) return false;
      if (styleFilter && item.画风.toLowerCase() !== styleFilter) return false;
      return matchesAll(item.检索 ?? "", queryTokens);
    });
    return {
      items: matched.slice(offset, offset + limit).map(serializeCharacter),
      totalMatched: matched.length,
      offset,
      source: "fallback",
      facets: atlasFacetsForCharacters(list),
    };
  }

  if (kind === "pose") {
    const list = await loadPosesRaw(signal);
    const angleRaw = q.angle?.trim().toLowerCase() ?? "";
    const angle = angleRaw ? POSE_ANGLE_ALIASES[angleRaw] ?? q.angle?.trim() ?? "" : "";
    const matched = list.filter((item) => {
      if (safeMode && isNsfwPose(item)) return false;
      if (cat && !item.分类.toLowerCase().includes(cat)) return false;
      if (angle && item.角度 !== angle) return false;
      return matchesAll(item.检索 ?? "", queryTokens);
    });
    return {
      items: matched.slice(offset, offset + limit).map(serializePose),
      totalMatched: matched.length,
      offset,
      source: "fallback",
      facets: atlasFacetsForPoses(list),
    };
  }

  if (kind === "costume") {
    const list = await loadCostumesRaw(signal);
    const tier = q.tier?.trim() ?? "";
    const matched = list.filter((item) => {
      if (safeMode && isNsfwCostume(item)) return false;
      const itemTier = item.一级分类 === "二次元" ? "二次元" : "现实";
      if (tier && itemTier !== tier) return false;
      if (cat && !item.分类.toLowerCase().includes(cat)) return false;
      return matchesAll(`${item.检索 ?? ""} ${item.关键词 ?? ""}`, queryTokens);
    });
    return {
      items: matched.slice(offset, offset + limit).map(serializeCostume),
      totalMatched: matched.length,
      offset,
      source: "fallback",
      facets: atlasFacetsForCostumes(list),
    };
  }

  const list = await loadPortraitsRaw(signal);
  const hairLength = q.hairLength?.trim() ?? "";
  const hairstyle = q.hairstyle?.trim() ?? "";
  const matched = list.filter((item) => {
    if (hairLength && item.发长 !== hairLength) return false;
    if (hairstyle && item.发型名称 !== hairstyle) return false;
    return matchesAll(item.检索 ?? "", queryTokens);
  });
  return {
    items: matched.slice(offset, offset + limit).map(serializePortrait),
    totalMatched: matched.length,
    offset,
    source: "fallback",
    facets: atlasFacetsForPortraits(list),
  };
}

/* ------------------------------------------------------------------ */
/* Public search API (MCP first → real-data fallback)                  */
/* ------------------------------------------------------------------ */

function normalizeItems(items: unknown, kind: AtlasKind, source: AtlasSource): AtlasItem[] {
  if (!Array.isArray(items)) return [];
  const base = source === "fallback" ? POSE_ATLAS_RAW_BASE : POSE_ATLAS_SITE;
  return (items as AtlasItem[]).map((item) => {
    const fix = (url: string | undefined): string => {
      if (!url) return "";
      if (/^(https?:|data:|blob:)/i.test(url)) return url;
      return `${base}/${url.replace(/^\/+/, "")}`;
    };
    return {
      ...item,
      type: item.type ?? kind,
      image_url: fix(item.image_url),
      thumbnail_url: fix(item.thumbnail_url || item.image_url),
      ...(item.preview_url ? { preview_url: fix(item.preview_url) } : {}),
      ...(item.mannequin_url ? { mannequin_url: fix(item.mannequin_url) } : {}),
      ...(item.depth_url ? { depth_url: fix(item.depth_url) } : {}),
      ...(item.depth_thumbnail_url ? { depth_thumbnail_url: fix(item.depth_thumbnail_url) } : {}),
      ...(item.views?.length
        ? {
            views: item.views.map((v) => ({
              ...v,
              image_url: fix(v.image_url),
              thumbnail_url: fix(v.thumbnail_url || v.image_url),
            })),
          }
        : {}),
    };
  });
}

export async function searchPoseAtlas(
  kind: AtlasKind,
  q: AtlasQuery,
  safeMode: boolean,
  signal?: AbortSignal,
): Promise<AtlasSearchResult> {
  const limit = clampLimit(q.limit ?? PAGE_LIMIT);
  const offset = clampOffset(q.offset);
  const cacheable = offset === 0 && !q.query?.trim();
  const cacheKey = `search:${kind}:${safeMode ? "sfw" : "all"}:${JSON.stringify({ ...q, limit, offset })}`;
  if (cacheable) {
    const hit = cacheGet<AtlasSearchResult>(cacheKey);
    if (hit) return hit;
  }

  try {
    const common: Record<string, unknown> = { limit, offset };
    if (q.query?.trim()) common.query = q.query.trim();
    let result: AtlasSearchResult;

    if (kind === "character") {
      if (q.category) common.category = q.category;
      if (q.style) common.style = q.style;
      const res = await mcpCall<{ total_matched: number; offset: number; items: unknown }>(
        "search_characters",
        common,
        signal,
      );
      result = {
        items: normalizeItems(res.items, kind, "mcp"),
        totalMatched: res.total_matched ?? 0,
        offset: res.offset ?? offset,
        source: "mcp",
      };
    } else if (kind === "pose") {
      common.include_nsfw = !safeMode;
      common.use_depth = false;
      if (q.category) common.category = q.category;
      if (q.angle) common.angle = q.angle;
      const res = await mcpCall<{ total_matched: number; offset: number; items: unknown }>(
        "search_poses",
        common,
        signal,
      );
      result = {
        items: normalizeItems(res.items, kind, "mcp"),
        totalMatched: res.total_matched ?? 0,
        offset: res.offset ?? offset,
        source: "mcp",
      };
    } else if (kind === "costume") {
      common.include_nsfw = !safeMode;
      if (q.category) common.category = q.category;
      if (q.tier) common.tier = q.tier;
      const res = await mcpCall<{ total_matched: number; offset: number; items: unknown }>(
        "search_costumes",
        common,
        signal,
      );
      result = {
        items: normalizeItems(res.items, kind, "mcp"),
        totalMatched: res.total_matched ?? 0,
        offset: res.offset ?? offset,
        source: "mcp",
      };
    } else {
      if (q.hairLength) common.hair_length = q.hairLength;
      if (q.hairstyle) common.hairstyle = q.hairstyle;
      const res = await mcpCall<{ total_matched: number; offset: number; items: unknown }>(
        "search_portraits",
        common,
        signal,
      );
      result = {
        items: normalizeItems(res.items, kind, "mcp"),
        totalMatched: res.total_matched ?? 0,
        offset: res.offset ?? offset,
        source: "mcp",
      };
    }
    if (cacheable) cacheSet(cacheKey, result);
    return result;
  } catch (err) {
    if (isAbortError(err)) throw err;
    const fallback = await searchFallback(kind, { ...q, limit, offset }, safeMode, signal);
    if (cacheable) cacheSet(cacheKey, fallback);
    return fallback;
  }
}

function emptyStats(source: AtlasSource): AtlasStats {
  return {
    totals: {
      characters: 0,
      poses_total: 0,
      poses_sfw: 0,
      costumes_total: 0,
      costumes_sfw: 0,
      portraits: 0,
      total_items: 0,
    },
    character_categories: [],
    character_styles: [],
    pose_categories_sfw: [],
    pose_angles: [...POSE_ANGLES],
    costume_sources: [],
    costume_categories_sfw: [],
    portrait_lengths: [],
    portrait_hairstyles: [],
    source,
  };
}

export async function getPoseAtlasStats(signal?: AbortSignal): Promise<AtlasStats | null> {
  const cached = cacheGet<AtlasStats>("stats");
  if (cached) return cached;
  try {
    const res = await mcpCall<Partial<AtlasStats>>("get_gallery_stats", {}, signal, STATS_TIMEOUT_MS);
    const stats: AtlasStats = {
      ...emptyStats("mcp"),
      ...res,
      totals: { ...emptyStats("mcp").totals, ...(res.totals ?? {}) },
      source: "mcp",
    };
    cacheSet("stats", stats);
    return stats;
  } catch (err) {
    if (isAbortError(err)) throw err;
    // MCP unavailable: return null. Facets are derived lazily per tab from the
    // same real raw datasets each tab's fallback search already loads (so
    // opening the modal never downloads all 4.6 MB up front).
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Presentation helpers                                                */
/* ------------------------------------------------------------------ */

export const ATLAS_KIND_LABEL: Record<AtlasKind, string> = {
  character: "角色卡",
  pose: "姿势",
  costume: "服装",
  portrait: "人像",
};

export const ATLAS_KINDS: AtlasKind[] = ["character", "pose", "costume", "portrait"];

export function atlasItemTitle(item: AtlasItem): string {
  if (item.type === "character") return item.name || item.title || item.id;
  if (item.type === "pose") {
    return [item.pose_number, item.name].filter(Boolean).join(" · ") || item.id;
  }
  if (item.type === "costume") return item.name || item.id;
  return item.title || item.hairstyle || item.id;
}

export function atlasItemSubtitle(item: AtlasItem): string {
  if (item.type === "character") {
    return [item.title, item.style, item.category].filter(Boolean).join(" · ");
  }
  if (item.type === "pose") {
    return [item.system, item.category, item.angle].filter(Boolean).join(" · ");
  }
  if (item.type === "costume") {
    return [item.category, item.tier].filter(Boolean).join(" · ");
  }
  return [item.hairstyle, item.hair_length, item.section].filter(Boolean).join(" · ");
}

export function atlasNodeTitle(item: AtlasItem): string {
  const prefix = ATLAS_KIND_LABEL[item.type];
  return `${prefix} · ${atlasItemTitle(item)}`.slice(0, 60);
}

export function atlasImageUrls(
  item: AtlasItem,
  useDepth = false,
): { imageUrl: string; thumbnailUrl: string } {
  if (item.type === "pose") {
    if (useDepth && item.depth_url) {
      return {
        imageUrl: item.depth_url,
        thumbnailUrl: item.depth_thumbnail_url || item.depth_url,
      };
    }
    return {
      imageUrl: item.mannequin_url || item.image_url,
      thumbnailUrl: item.thumbnail_url || item.mannequin_url || item.image_url,
    };
  }
  return {
    imageUrl: item.image_url,
    thumbnailUrl: item.thumbnail_url || item.image_url,
  };
}

export function atlasAspectFor(item: AtlasItem): "9:16" | "16:9" | "1:1" | "3:4" | "4:5" | "4:3" | "21:9" {
  const allowed: Array<{ label: string; ratio: number }> = [
    { label: "9:16", ratio: 9 / 16 },
    { label: "16:9", ratio: 16 / 9 },
    { label: "1:1", ratio: 1 },
    { label: "3:4", ratio: 3 / 4 },
    { label: "4:5", ratio: 4 / 5 },
    { label: "4:3", ratio: 4 / 3 },
    { label: "21:9", ratio: 21 / 9 },
  ];
  const dims = item.dimensions;
  let target = 4 / 3;
  if (dims && dims.width > 0 && dims.height > 0) target = dims.width / dims.height;
  else if (item.type === "pose" || item.type === "costume") target = 3 / 4;
  else if (item.type === "portrait") target = 4 / 5;
  let best = allowed[0]!;
  for (const option of allowed) {
    if (Math.abs(Math.log(option.ratio / target)) < Math.abs(Math.log(best.ratio / target))) {
      best = option;
    }
  }
  return best.label as "9:16" | "16:9" | "1:1" | "3:4" | "4:5" | "4:3" | "21:9";
}

/** Assemble a Chinese prompt description from the item's real metadata. */
export function buildAtlasPrompt(item: AtlasItem, useDepth = false): string {
  const tags = (item.tags ?? []).map((t) => t.trim()).filter(Boolean);
  const lines: string[] = [];
  if (item.type === "character") {
    lines.push(`${[item.name, item.title].filter(Boolean).join("｜")}（原创角色设定卡）`);
    const meta: string[] = [];
    if (item.style) meta.push(`画风：${item.style}`);
    if (item.gender) meta.push(`性别：${item.gender}`);
    if (item.age) meta.push(`年龄：${item.age}`);
    if (item.height) meta.push(`身高：${item.height}`);
    if (item.category) meta.push(`分类：${item.category}`);
    if (item.hair) meta.push(`发型：${item.hair}`);
    if (meta.length) lines.push(meta.join("；"));
    if (item.outfit_summary) lines.push(`穿搭：${item.outfit_summary}`);
    if (tags.length) lines.push(`标签：${tags.join("、")}`);
    if (item.palette?.length) lines.push(`配色：${item.palette.join("、")}`);
    lines.push("三视图角色设定卡：正面／侧面／背面三视图 + 服装拆解，保持同一人物脸型、五官、发型、体型与服装细节一致。");
  } else if (item.type === "pose") {
    lines.push(`姿势参考：${[item.pose_number, item.name].filter(Boolean).join(" · ")}`);
    const meta: string[] = [];
    if (item.system) meta.push(item.system);
    if (item.category) meta.push(item.category);
    if (item.angle) meta.push(`${item.angle}角度`);
    if (meta.length) lines.push(meta.join("；"));
    lines.push(
      useDepth
        ? "Depth 深度图姿势参考（可用于 ControlNet Depth），锁定人体姿态与空间关系。"
        : "白模人台姿势参考，锁定人体姿态、重心与四肢角度，人物外观按主提示词。",
    );
  } else if (item.type === "costume") {
    lines.push(`服装参考：${item.name ?? ""}`);
    const meta: string[] = [];
    if (item.category) meta.push(`分类：${item.category}`);
    if (item.tier) meta.push(item.tier);
    if (item.source) meta.push(`来源：${item.source}`);
    if (meta.length) lines.push(meta.join("；"));
    if (tags.length) lines.push(`标签：${tags.join("、")}`);
    if (item.english_keywords) lines.push(`英文关键词：${item.english_keywords}`);
    lines.push("服装穿搭参考：保持版型、配色、材质与层次细节一致。");
  } else {
    lines.push(`人像发型参考：${item.title ?? item.hairstyle ?? ""}`);
    const meta: string[] = [];
    if (item.hairstyle) meta.push(`发型：${item.hairstyle}`);
    if (item.hair_length) meta.push(item.hair_length);
    if (item.section) meta.push(item.section);
    if (meta.length) lines.push(meta.join("；"));
    lines.push("CC0 人像发型参考：保持自然脸型与发型细节。");
  }
  return lines.join("。").slice(0, 600);
}

export function atlasKindHint(kind: AtlasKind): string {
  if (kind === "character") return "搜索角色名 / 标签 / 穿搭，如 旗袍、JK、针织";
  if (kind === "pose") return "搜索姿势 / 编号，如 坐姿、P001、回头";
  if (kind === "costume") return "搜索服装 / 关键词，如 汉服、水手服、denim";
  return "搜索发型 / 发长，如 波波头、短发、wolf cut";
}

/** Chip rows for the active tab, populated from real returned categories. */
export function atlasChipRows(
  kind: AtlasKind,
  stats: AtlasStats | null,
): {
  primaryLabel: string;
  primary: AtlasChip[];
  secondaryLabel: string;
  secondary: AtlasChip[];
} {
  const all = (label = "全部"): AtlasChip => ({ label, value: "" });
  const toChips = (list: AtlasCount[] | undefined): AtlasChip[] =>
    (list ?? []).map((c) => ({ label: c.name, value: c.name, count: c.count }));
  if (kind === "character") {
    return {
      primaryLabel: "分类",
      primary: [all(), ...toChips(stats?.character_categories)],
      secondaryLabel: "风格",
      secondary: [all(), ...toChips(stats?.character_styles)],
    };
  }
  if (kind === "pose") {
    return {
      primaryLabel: "分类",
      primary: [all(), ...toChips(stats?.pose_categories_sfw)],
      secondaryLabel: "角度",
      secondary: [all(), ...(stats?.pose_angles ?? [...POSE_ANGLES]).map((a) => ({ label: a, value: a }))],
    };
  }
  if (kind === "costume") {
    const sources = stats?.costume_sources ?? [];
    const countOf = (names: string[]) =>
      sources
        .filter((s) => names.includes(s.name.replace(/^gia-/, "gia-")))
        .reduce((sum, s) => sum + s.count, 0);
    const realCount = countOf(["gia-real", "shisei"]);
    const animeCount = countOf(["gia-anime", "charadb"]);
    const tiers: AtlasChip[] = [
      { label: "现实", value: "现实", ...(realCount ? { count: realCount } : {}) },
      { label: "二次元", value: "二次元", ...(animeCount ? { count: animeCount } : {}) },
    ];
    return {
      primaryLabel: "分类",
      primary: [all(), ...toChips(stats?.costume_categories_sfw)],
      secondaryLabel: "类型",
      secondary: [all(), ...tiers],
    };
  }
  return {
    primaryLabel: "发长",
    primary: [all(), ...toChips(stats?.portrait_lengths)],
    secondaryLabel: "发型",
    secondary: [all(), ...toChips(stats?.portrait_hairstyles)],
  };
}

export interface AtlasChip {
  label: string;
  value: string;
  count?: number;
}

/** Merge lazily derived fallback facets into an existing stats object. */
export function mergeAtlasFacets(base: AtlasStats | null, facets: AtlasFacets | undefined): AtlasStats | null {
  if (!facets) return base;
  const prev = base ?? emptyStats("fallback");
  return {
    ...prev,
    character_categories: facets.character_categories?.length
      ? facets.character_categories
      : prev.character_categories,
    character_styles: facets.character_styles?.length ? facets.character_styles : prev.character_styles,
    pose_categories_sfw: facets.pose_categories_sfw?.length
      ? facets.pose_categories_sfw
      : prev.pose_categories_sfw,
    pose_angles: facets.pose_angles?.length ? facets.pose_angles : prev.pose_angles,
    costume_sources: facets.costume_sources?.length ? facets.costume_sources : prev.costume_sources,
    costume_categories_sfw: facets.costume_categories_sfw?.length
      ? facets.costume_categories_sfw
      : prev.costume_categories_sfw,
    portrait_lengths: facets.portrait_lengths?.length ? facets.portrait_lengths : prev.portrait_lengths,
    portrait_hairstyles: facets.portrait_hairstyles?.length
      ? facets.portrait_hairstyles
      : prev.portrait_hairstyles,
    totals: { ...prev.totals, ...(facets.totals ?? {}) },
  };
}

/** Clear the lightweight result cache (used by tests / manual refresh). */
export function clearPoseAtlasCache(): void {
  try {
    if (typeof localStorage === "undefined") return;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(CACHE_PREFIX)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

// ------------------------------------------------------------------ 合成台 (v0.14.12)
// 同款三视图 / 自由组合合成（人像 + 服装 + 姿势 + 角色卡）提示词构建器。

export type AtlasComposeSourceInfo = {
  source: "photo" | "atlas";
  title?: string;
  prompt?: string;
  useDepth?: boolean;
};

export type AtlasThreeViewInput = {
  characterRef?: { title: string; prompt: string } | null;
};

export type AtlasMixInput = {
  portrait?: AtlasComposeSourceInfo | null;
  outfit?: AtlasComposeSourceInfo | null;
  pose?: AtlasComposeSourceInfo | null;
  character?: AtlasComposeSourceInfo | null;
};

/** Mode A · 同款三视图：我的照片 → 3:2 角色设定卡（三视图 + 单品拆解 + 5 色色卡）。 */
export function buildAtlasThreeViewPrompt(input: AtlasThreeViewInput): string {
  const ref = input.characterRef;
  return [
    "【同款三视图 · 角色设定卡｜3:2 横版】",
    "以「我的照片」作为唯一人物身份锚：严格保持我的照片中的面部五官、脸型、眼型、鼻梁、唇形、发型、神态与肤色，是同一个人；不要换脸、不要瘦脸滤镜、不要过度磨皮。",
    "",
    "输出一张 3:2 横版角色设定卡（浅色干净纯色背景，统一柔光，无文字、无水印、无 Logo、无边框）：",
    "① 左侧约 60%：同一人物的「正面 / 侧面（90°） / 背面」三视图完整全身站立，头顶到脚底完整入画、不裁切，自然放松站姿，三视图中的服装、发型、身形比例完全一致；",
    "② 右侧约 40%：服装单品拆解与材质特写——外套 / 内搭 / 下装 / 鞋履 / 配饰分件平铺，写实呈现面料纹理、缝线、纽扣与光泽；",
    "③ 右下方：5 色色卡（从服装主色中提取 5 个纯色色块并排，不写文字）；",
    "④ 画质：写实棚拍级质感，自然皮肤纹理与毛孔、真实布料垂坠，光影统一；",
    "⑤ 严格禁止：文字、数字、标签、水印、Logo、签名、边框、多手指、肢体穿模、改变人物身份。",
    ...(ref
      ? [
          "",
          `【参考角色卡版式 · ${ref.title}】`,
          "仅参考它的版式构图、分栏比例、画风质感与配色氛围；人物身份必须换成「我的照片」里的人。",
          ref.prompt,
        ]
      : []),
  ].join("\n");
}

/** Mode B · 自由组合合成（任意子集：人像 + 服装 + 姿势 + 角色卡风格）。 */
export function buildAtlasMixPrompt(input: AtlasMixInput): string {
  const { portrait, outfit, pose, character } = input;
  const lines: string[] = ["【自由组合合成｜写实成片】"];
  if (!portrait && !outfit && !pose && !character) {
    return "【自由组合合成】先上传「我的照片」或从 人像 / 服装 / 姿势 / 角色卡 中选用参考素材，提示词会自动生成。";
  }
  lines.push("把以下参考素材整合为一张写实成片，各槽位按下面的优先级生效：");
  if (portrait) {
    lines.push(
      "",
      "【人物身份锁 · 我的照片 / 人像】",
      portrait.source === "atlas" && portrait.prompt
        ? portrait.prompt
        : `严格保持「${portrait.title || "我的照片"}」中人物的面部五官、脸型、眼型、鼻梁、唇形、发型、神态与肤色一致，是同一个人；不要换脸、不要过度磨皮。`,
    );
  }
  if (outfit) {
    lines.push(
      "",
      "【服装替换 · 服装参考】",
      outfit.source === "atlas" && outfit.prompt
        ? outfit.prompt
        : `把人物服装换成「${outfit.title || "上传的服装参考"}」中的款式、配色、面料与细节，保持自然垂坠与真实褶皱。`,
      "服装替换只改穿搭，不改变人物身份与脸型。",
    );
  }
  if (pose) {
    const depthNote =
      pose.source === "atlas" && pose.useDepth
        ? "以 Depth 深度图为准锁定人体比例、景别与前后遮挡关系；"
        : "";
    lines.push(
      "",
      "【姿势与构图 · 姿势参考（含 Depth）】",
      depthNote +
        (pose.source === "atlas" && pose.prompt
          ? pose.prompt
          : `按「${pose.title || "上传的姿势参考"}」的姿势、肢体朝向、镜头景别与构图复现，手部五指自然、肢体不穿模、脚底不打滑。`),
      "人物身份与服装仍按上面的槽位执行，姿势只决定动作、角度与构图。",
    );
  }
  if (character) {
    lines.push(
      "",
      "【角色卡风格 · 可选】",
      character.prompt || `参考「${character.title || "角色卡"}」的画风与质感氛围。`,
      "仅参考画风质感与版式氛围，不替换人物身份。",
    );
  }
  lines.push(
    "",
    "【成片要求】写实摄影质感，自然皮肤纹理与细微毛孔，柔和清晰的主光，背景干净，构图完整不裁切；禁止文字、字幕、水印、Logo、边框、多手指、肢体穿模、换脸、五官漂移与塑料磨皮。",
  );
  return lines.join("\n");
}
