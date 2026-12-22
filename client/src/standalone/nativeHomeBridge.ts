// v0.12.0 — WebView ↔ native Jetpack Compose + Backdrop 2.0.1 Liquid Glass Home bridge.
//
// The WebView keeps owning 100% of the business logic (localStore, IndexedDB,
// museDirect, account pool, quota, licenseClient, prompts, watermark parsers,
// autopilot, avSync, KeepAlive …). This module pushes a lightweight JSON
// snapshot up to the native Compose layer
//
//     window.MuseAndroid.pushHomeSnapshot(json)
//
// and receives native user actions back through
//
//     window.__museNativeHomeAction(actionJson)
//
// On Web / Windows standalone builds (no `window.MuseAndroid.pushHomeSnapshot`)
// every function here is a safe no-op. The snapshot NEVER carries raw license
// keys, device codes or server URLs — only `****` masks and display labels.

export type NativeHomeTab = "home" | "canvas" | "settings";

export type NativeHomePrompt = {
  id: string;
  kind: "video" | "image";
  category: string;
  title: string;
  subtitle: string;
  tags: string[];
  /** Relative asset path under assets/web/ (e.g. "assets/img-forest-blue.webp"). */
  cover: string;
  hasVideo: boolean;
};

export type NativeHomeCanvas = {
  id: string;
  title: string;
  nodeCount: number;
  edgeCount: number;
  updatedAt: string;
};

export type NativeHomeAccounts = {
  total: number;
  available: number;
  activeLabel: string;
  quotaLabel: string;
};

export type NativeHomeDirect = {
  mode: "direct" | "space" | "custom" | "local";
  label: string;
  detail: string;
  ready: boolean;
};

export type NativeHomeSnapshot = {
  schema: 1;
  tab: NativeHomeTab;
  screen: "home" | "canvas";
  /** True only when Compose may sit on top of the WebView (license OK + home + no WebView modal). */
  nativeEligible: boolean;
  /** Hard license gate: must be true before Compose is ever shown. */
  licenseUnlocked: boolean;
  license: {
    unlocked: boolean;
    /** Always "****" — never exposes the raw card key. */
    maskedKey: string;
    /** Always "****" — never exposes the raw device code / machine id. */
    maskedDevice: string;
    planLabel: string;
    statusLabel: string;
  };
  canvases: NativeHomeCanvas[];
  prompts: NativeHomePrompt[];
  accountsSummary: NativeHomeAccounts;
  directStatus: NativeHomeDirect;
  keepAliveEnabled: boolean;
  appVersion: string;
  versionCode: number;
};

export type NativeHomeAction =
  | { type: "openCanvas"; id: string }
  | { type: "createCanvas" }
  | { type: "renameCanvas"; id: string; title: string }
  | { type: "deleteCanvas"; id: string }
  | { type: "openWatermarkModal" }
  | { type: "openPrompt"; id: string }
  | { type: "openSettingsSection"; section: NativeSettingsSection }
  | { type: "openBackupExport" }
  | { type: "openBackupImport" }
  | { type: "openAccountPool" }
  | { type: "refreshQuotas" };

export type NativeSettingsSection = "accounts" | "direct" | "license" | "backend";

export const NATIVE_HOME_SCHEMA = 1;
export const MASKED_SECRET = "****";
export const MAX_TITLE_LENGTH = 120;

/** Data the HomePage renderer supplies each push. */
export type NativeHomeData = {
  tab: NativeHomeTab;
  tabIndex?: number;
  screen: "home" | "canvas";
  licenseUnlocked: boolean;
  licensePlanLabel?: string;
  licenseStatusLabel?: string;
  /** True while any WebView modal/sheet/composer is covering the home page. */
  webOverlay: boolean;
  canvases: Array<Partial<NativeHomeCanvas> & { id: string; title: string }>;
  prompts: Array<
    Omit<NativeHomePrompt, "cover"> & { cover: string } & Record<string, unknown>
  >;
  accounts: Partial<NativeHomeAccounts>;
  direct: Partial<NativeHomeDirect>;
  keepAliveEnabled: boolean;
  appVersion: string;
  versionCode: number;
};

function clampStr(value: unknown, max = 240): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Normalize a bundled asset URL (e.g. "./assets/x.webp") to "assets/x.webp". */
export function normalizeAssetPath(raw: unknown): string {
  let s = String(raw ?? "").trim();
  if (!s) return "";
  try {
    s = s.replace(/^https?:\/\/[^/]+\//i, "");
  } catch {
    /* keep raw */
  }
  s = s.replace(/^\.?\/+/, "").replace(/^\/+/, "");
  const webIdx = s.indexOf("web/assets/");
  if (webIdx >= 0) s = s.slice(webIdx + 4);
  const idx = s.indexOf("assets/web/");
  if (idx > 0) s = s.slice(idx + "assets/web/".length);
  if (s.startsWith("web/")) s = s.slice(4);
  // Drop query/hash noise.
  s = s.split(/[?#]/)[0] ?? "";
  return s.slice(0, 300);
}

/** Normalize a snapshot input into the exact JSON shape Compose parses. */
export function buildNativeHomeSnapshot(input: NativeHomeData & { tabIndex?: number }): NativeHomeSnapshot {
  const licenseUnlocked = input.licenseUnlocked === true;
  const screen: "home" | "canvas" = input.screen === "canvas" ? "canvas" : "home";
  // LICENSE GATE LOCK: an unlicensed session can NEVER become native-eligible.
  const nativeEligible = licenseUnlocked && screen === "home" && input.webOverlay !== true;

  const canvases: NativeHomeCanvas[] = (Array.isArray(input.canvases) ? input.canvases : [])
    .filter((c) => c && typeof c.id === "string" && c.id.length > 0)
    .slice(0, 200)
    .map((c) => ({
      id: clampStr(c.id, 128),
      title: clampStr(c.title, MAX_TITLE_LENGTH) || "未命名画布",
      nodeCount: Math.max(0, Math.floor(Number(c.nodeCount ?? 0) || 0)),
      edgeCount: Math.max(0, Math.floor(Number(c.edgeCount ?? 0) || 0)),
      updatedAt: clampStr(c.updatedAt, 40),
    }));

  const prompts: NativeHomePrompt[] = (Array.isArray(input.prompts) ? input.prompts : [])
    .filter((p) => p && typeof p.id === "string" && p.id.length > 0)
    .slice(0, 64)
    .map((p) => ({
      id: clampStr(p.id, 128),
      kind: p.kind === "video" ? "video" : "image",
      category: clampStr(p.category, 16) || (p.kind === "video" ? "视频" : "图片"),
      title: clampStr(p.title, 80),
      subtitle: clampStr(p.subtitle, 140),
      tags: (Array.isArray(p.tags) ? p.tags : []).map((t) => clampStr(t, 24)).slice(0, 4),
      cover: normalizeAssetPath(p.cover),
      hasVideo: Boolean(p.hasVideo ?? p.video),
    }));

  const total = Math.max(0, Math.floor(Number(input.accounts?.total ?? 0) || 0));
  const available = Math.max(0, Math.min(total, Math.floor(Number(input.accounts?.available ?? 0) || 0)));
  const accountsSummary: NativeHomeAccounts = {
    total,
    available,
    activeLabel: clampStr(input.accounts?.activeLabel, 60),
    quotaLabel: clampStr(input.accounts?.quotaLabel, 80),
  };

  const mode = (
    ["direct", "space", "custom", "local"].includes(String(input.direct?.mode))
      ? input.direct?.mode
      : "local"
  ) as NativeHomeDirect["mode"];
  const directStatus: NativeHomeDirect = {
    mode,
    label: clampStr(input.direct?.label, 40) || (mode === "direct" ? "直连模式" : mode === "space" ? "Muse 空间" : mode === "custom" ? "自定义后端" : "本地离线"),
    detail: clampStr(input.direct?.detail, 120),
    ready: input.direct?.ready === true,
  };

  return {
    schema: NATIVE_HOME_SCHEMA,
    tab: input.tab === "canvas" || input.tab === "settings" ? input.tab : "home",
    screen,
    nativeEligible,
    licenseUnlocked,
    license: {
      unlocked: licenseUnlocked,
      // Always masked — raw key / device code / server URL never leave the WebView.
      maskedKey: MASKED_SECRET,
      maskedDevice: MASKED_SECRET,
      planLabel: clampStr(input.licensePlanLabel, 60),
      statusLabel: licenseUnlocked ? "已授权" : "未授权",
    },
    canvases,
    prompts,
    accountsSummary,
    directStatus,
    keepAliveEnabled: input.keepAliveEnabled === true,
    appVersion: clampStr(input.appVersion, 24),
    versionCode: Math.max(0, Math.floor(Number(input.versionCode ?? 0) || 0)),
  };
}

/** Compose may show only when licensed, on home, and no WebView modal is open. */
export function isNativeHomeVisible(snap: Pick<NativeHomeSnapshot, "licenseUnlocked" | "screen" | "nativeEligible">): boolean {
  return snap.licenseUnlocked === true && snap.screen === "home" && snap.nativeEligible === true;
}

export function serializeNativeHomeSnapshot(snap: NativeHomeSnapshot): string {
  return JSON.stringify(snap);
}

const SETTINGS_SECTIONS: readonly string[] = ["accounts", "direct", "license", "backend"];

/** Validate an incoming native action payload. Returns null for unknown/malformed actions. */
export function parseNativeHomeAction(raw: unknown): NativeHomeAction | null {
  let obj: Record<string, unknown> | null = null;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object") obj = parsed as Record<string, unknown>;
    } catch {
      return null;
    }
  } else if (raw && typeof raw === "object") {
    obj = raw as Record<string, unknown>;
  }
  if (!obj) return null;
  const type = String(obj.type ?? "");
  const id = clampStr(obj.id, 128);
  switch (type) {
    case "openCanvas":
    case "deleteCanvas":
    case "openPrompt":
      return id ? { type, id } : null;
    case "renameCanvas": {
      const title = clampStr(obj.title, MAX_TITLE_LENGTH);
      return id && title ? { type, id, title } : null;
    }
    case "createCanvas":
      return { type };
    case "openWatermarkModal":
      return { type };
    case "openBackupExport":
      return { type };
    case "openBackupImport":
      return { type };
    case "openAccountPool":
      return { type };
    case "refreshQuotas":
      return { type };
    case "openSettingsSection": {
      const section = String(obj.section ?? "");
      if (!SETTINGS_SECTIONS.includes(section)) return null;
      return { type, section: section as NativeSettingsSection };
    }
    default:
      return null;
  }
}

export type NativeHomeActionController = {
  getData: () => NativeHomeData;
  onAction: (action: NativeHomeAction) => void | Promise<void>;
};

type NativeHost = {
  pushHomeSnapshot?: (json: string) => void;
  hasNativeHome?: () => boolean;
};

function nativeHost(): NativeHost | null {
  try {
    if (typeof window === "undefined") return null;
    const host = (window as unknown as { MuseAndroid?: NativeHost }).MuseAndroid;
    return host ?? null;
  } catch {
    return null;
  }
}

/** True only inside the v0.12.0+ Android APK with the native Compose Home host. */
export function hasNativeHomeHost(): boolean {
  const host = nativeHost();
  if (!host || typeof host.pushHomeSnapshot !== "function") return false;
  try {
    return typeof host.hasNativeHome !== "function" || host.hasNativeHome() === true;
  } catch {
    return false;
  }
}

// ---- runtime state ----
let controller: NativeHomeActionController | null = null;
let cachedData: NativeHomeData | null = null;
let screenState: { screen: "home" | "canvas"; webOverlay: boolean } = {
  screen: "home",
  webOverlay: false,
};
let lastSerialized = "";
let installedActionHandler = false;

/** Called by the shell when the canvas screen opens/closes. */
export function setNativeHomeScreenState(patch: {
  screen?: "home" | "canvas";
  webOverlay?: boolean;
}): void {
  screenState = {
    screen: patch.screen ?? screenState.screen,
    webOverlay: patch.webOverlay ?? screenState.webOverlay,
  };
  // Entering a canvas must hide Compose immediately even if HomePage unmounted.
  if (screenState.screen === "canvas" && cachedData) {
    pushNativeHomeSnapshot(true);
  }
}

export function registerNativeHomeController(next: NativeHomeActionController): () => void {
  controller = next;
  installNativeHomeActionHandler();
  pushNativeHomeSnapshot(true);
  return () => {
    if (controller === next) controller = null;
  };
}

function installNativeHomeActionHandler(): void {
  if (installedActionHandler || typeof window === "undefined") return;
  installedActionHandler = true;
  (window as unknown as { __museNativeHomeAction?: (json: string) => void }).__museNativeHomeAction = (
    json: string,
  ) => {
    const action = parseNativeHomeAction(json);
    if (!action || !controller) return;
    try {
      const ret = controller.onAction(action);
      if (ret && typeof (ret as Promise<void>).catch === "function") {
        (ret as Promise<void>).catch(() => undefined);
      }
    } catch {
      /* action handlers are defensive; never crash the WebView */
    }
  };
}

/** Build the snapshot from current state and push it to Compose. */
export function pushNativeHomeSnapshot(force = false): boolean {
  let data: NativeHomeData | null = null;
  if (controller) {
    try {
      data = controller.getData();
      cachedData = data;
    } catch {
      data = cachedData;
    }
  } else {
    // HomePage unmounted (e.g. the canvas editor opened): keep pushing with the
    // cached snapshot so the screen switch can still hide the native layer.
    data = cachedData;
  }
  if (!data) return false;
  const host = nativeHost();
  if (!host || typeof host.pushHomeSnapshot !== "function") return false;
  try {
    if (typeof host.hasNativeHome === "function" && host.hasNativeHome() !== true) return false;
  } catch {
    return false;
  }
  const effective: NativeHomeData = {
    ...data,
    screen: data.screen === "canvas" ? "canvas" : screenState.screen,
    webOverlay: Boolean(data.webOverlay || screenState.webOverlay),
    licenseUnlocked: data.licenseUnlocked === true,
  };
  const snap = buildNativeHomeSnapshot(effective);
  const json = serializeNativeHomeSnapshot(snap);
  if (!force && json === lastSerialized) return true;
  lastSerialized = json;
  try {
    host.pushHomeSnapshot(json);
    return true;
  } catch {
    return false;
  }
}

/** Test / diagnostics helper. */
export function getLastNativeHomeSnapshot(): NativeHomeSnapshot | null {
  if (!cachedData) return null;
  return buildNativeHomeSnapshot({
    ...cachedData,
    screen: cachedData.screen === "canvas" ? "canvas" : screenState.screen,
    webOverlay: Boolean(cachedData.webOverlay || screenState.webOverlay),
  });
}

export function resetNativeHomeBridgeForTests(): void {
  controller = null;
  cachedData = null;
  screenState = { screen: "home", webOverlay: false };
  lastSerialized = "";
  installedActionHandler = false;
}
