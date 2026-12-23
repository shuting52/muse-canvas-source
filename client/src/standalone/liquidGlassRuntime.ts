// v0.13.8 — Glass-HQ/liquid-glass runtime with a safe CSS fallback.
//
// The app theme uses @glass-hq/liquid-glass (MIT) for real WebGL2 liquid
// glass refraction on the key surfaces (header, composer pill, tab bar, hero
// card, account pool card, modals, license gate). That engine needs WebGL2,
// OffscreenCanvas, popovers and CSS light-dark() (Chrome 123+ / Safari 17.5+
// / Firefox 128+). Older Android WebViews (e.g. vivo V2219A Android 13) may
// not support it or may lose the WebGL context — this module detects that
// BEFORE calling glass(), catches every runtime error (including
// webglcontextlost), and flips the page to the crisp CSS Liquid Glass
// fallback (html.lg-fallback) so there are never white boxes, crashes or
// stalls.
//
// Elements opt in with `data-liquid-glass="capsule|card|hero|modal|panel|<px>"`.
// On the live engine path glass() draws the refraction layer behind the
// element; theme.css makes the host transparent while `html.lg-live` and
// `[data-lg-surface]` are present. On fallback the same opt-in selector gets
// the CSS backdrop-filter frosted glass recipe.

import {
  glass,
  refreshGlass,
  setGlassBackdrop,
  type Glass,
  type GlassOptions,
} from "@glass-hq/liquid-glass";

export type LiquidGlassEngineProbe = {
  webgl2: boolean;
  offscreenCanvas: boolean;
  popover: boolean;
  lightDark: boolean;
};

export type LiquidGlassEngineMode = "live" | "fallback";

export const LIQUID_GLASS_LAUNCH_BACKDROP = "#eef6ff";

function canCreateWebGL2(doc: Document): boolean {
  try {
    const canvas = doc.createElement("canvas");
    const gl = canvas.getContext("webgl2");
    if (!gl) return false;
    try {
      const ext = gl.getExtension("WEBGL_lose_context");
      ext?.loseContext();
    } catch {
      /* losing the probe context is best-effort */
    }
    return true;
  } catch {
    return false;
  }
}

function hasPopover(): boolean {
  try {
    if (typeof HTMLElement === "undefined") return false;
    const proto = HTMLElement.prototype as unknown as {
      showPopover?: unknown;
      popover?: unknown;
    };
    return typeof proto.showPopover === "function" || "popover" in proto;
  } catch {
    return false;
  }
}

function hasLightDark(): boolean {
  try {
    if (typeof CSS === "undefined" || typeof CSS.supports !== "function") return false;
    return CSS.supports("color", "light-dark(white, black)");
  } catch {
    return false;
  }
}

/** Runtime capability check performed before glass() is ever called. */
export function probeLiquidGlassEngine(
  doc: Document = document,
  win: Window = window,
): LiquidGlassEngineProbe {
  return {
    webgl2: canCreateWebGL2(doc),
    offscreenCanvas:
      typeof (win as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas !== "undefined" ||
      typeof OffscreenCanvas !== "undefined",
    popover: hasPopover(),
    lightDark: hasLightDark(),
  };
}

export function supportsLiquidGlassEngine(
  doc: Document = document,
  win: Window = window,
): boolean {
  try {
    const probe = probeLiquidGlassEngine(doc, win);
    return probe.webgl2 && probe.offscreenCanvas && probe.popover && probe.lightDark;
  } catch {
    return false;
  }
}

/** Options derived from the `data-liquid-glass` preset attribute. */
export function glassOptionsFromAttr(value: string | null): GlassOptions {
  const preset = String(value ?? "").trim();
  const base: GlassOptions = {
    material: "regular",
    appearance: "light",
    tint: "rgba(255,255,255,0.14)",
  };
  if (preset === "capsule") return { ...base, radius: "capsule" };
  if (preset === "modal" || preset === "hero") return { ...base, radius: 28 };
  if (preset === "card" || preset === "panel") return { ...base, radius: 24 };
  if (preset === "dark") return { ...base, appearance: "auto", tint: undefined };
  if (/^\d+$/.test(preset)) return { ...base, radius: Number(preset) };
  return base;
}

const instances = new Map<HTMLElement, Glass>();
let observer: MutationObserver | null = null;
let scanRaf = 0;
let refreshRaf = 0;
let live = false;
let disposed = false;
let onLost: ((event: Event) => void) | null = null;
let onScrollResize: (() => void) | null = null;

function scheduleScan(): void {
  if (!live || disposed || scanRaf) return;
  scanRaf = requestAnimationFrame(() => {
    scanRaf = 0;
    if (!live || disposed) return;
    attachAll();
    scheduleRefresh();
  });
}

function scheduleRefresh(): void {
  if (!live || disposed || refreshRaf) return;
  refreshRaf = requestAnimationFrame(() => {
    refreshRaf = 0;
    if (!live || disposed) return;
    try {
      refreshGlass();
    } catch {
      deactivate();
    }
  });
}

function attachOne(el: HTMLElement): void {
  if (!live || instances.has(el) || el.hasAttribute("data-lg-surface")) return;
  try {
    const g = glass(el, glassOptionsFromAttr(el.getAttribute("data-liquid-glass")));
    instances.set(el, g);
  } catch {
    // Any engine failure → seamless CSS fallback, never a white box.
    deactivate();
  }
}

function attachAll(): void {
  if (!live) return;
  const root = document.body ?? document.documentElement;
  if (!root) return;
  const hosts = root.querySelectorAll<HTMLElement>("[data-liquid-glass]");
  hosts.forEach((el) => attachOne(el));
}

function detachAll(): void {
  for (const [el, g] of instances) {
    try {
      g.remove();
    } catch {
      /* already gone */
    }
    try {
      el.removeAttribute("data-lg-surface");
      el.removeAttribute("data-lg-tone");
      el.removeAttribute("data-lg-flipped");
    } catch {
      /* ignore */
    }
  }
  instances.clear();
}

function markFallback(): void {
  const html = document.documentElement;
  if (!html) return;
  html.classList.remove("lg-live");
  html.classList.add("lg-fallback");
  html.dataset.lgEngine = "fallback";
}

function deactivate(): void {
  if (!live) {
    markFallback();
    return;
  }
  live = false;
  detachAll();
  markFallback();
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  if (onLost) {
    document.removeEventListener("webglcontextlost", onLost, true);
    onLost = null;
  }
  if (onScrollResize) {
    window.removeEventListener("scroll", onScrollResize, true);
    window.removeEventListener("resize", onScrollResize);
    onScrollResize = null;
  }
}

/**
 * Boot the liquid glass runtime. Returns a disposer. When the engine is not
 * supported the page stays on the CSS Liquid Glass fallback (html.lg-fallback).
 */
export function initLiquidGlassRuntime(): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return () => {};
  }
  const html = document.documentElement;
  disposed = false;

  if (!supportsLiquidGlassEngine(document, window)) {
    live = false;
    markFallback();
    return () => {};
  }

  try {
    setGlassBackdrop(LIQUID_GLASS_LAUNCH_BACKDROP);
  } catch {
    /* backdrop colour is optional */
  }

  live = true;
  html.classList.remove("lg-fallback");
  html.classList.add("lg-live");
  html.dataset.lgEngine = "live";

  try {
    attachAll();
  } catch {
    deactivate();
    return () => {};
  }

  if (document.body) {
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === "childList" && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
          scheduleScan();
          return;
        }
        if (m.type === "attributes") {
          scheduleRefresh();
          return;
        }
      }
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-liquid-glass"],
    });
  }

  onLost = (event: Event) => {
    const target = event.target as Element | null;
    if (target && target.tagName === "CANVAS") {
      try {
        event.preventDefault();
      } catch {
        /* ignore */
      }
      // WebGL2 context lost: stop using refraction and let the crisp CSS
      // liquid glass fallback take over immediately.
      deactivate();
    }
  };
  document.addEventListener("webglcontextlost", onLost, true);

  onScrollResize = () => scheduleRefresh();
  window.addEventListener("scroll", onScrollResize, true);
  window.addEventListener("resize", onScrollResize, { passive: true });

  return () => {
    disposed = true;
    if (live) {
      live = false;
      detachAll();
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (onLost) {
        document.removeEventListener("webglcontextlost", onLost, true);
        onLost = null;
      }
      if (onScrollResize) {
        window.removeEventListener("scroll", onScrollResize, true);
        window.removeEventListener("resize", onScrollResize);
        onScrollResize = null;
      }
      html.classList.remove("lg-live");
    }
  };
}
