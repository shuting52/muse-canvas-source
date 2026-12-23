// v0.14.0 — Pure CSS Liquid Glass. The @glass-hq/liquid-glass WebGL2 /
// OffscreenCanvas live engine is PERMANENTLY DISABLED.
//
// History: v0.13.9 turned the @glass-hq/liquid-glass "live" refraction engine
// on whenever a capability probe passed (WebGL2 + OffscreenCanvas + popover +
// light-dark). On the user's vivo Android 13 WebView (V2219A) that engine's
// multi-pass GPU snapshot compositor broke catastrophically inside scrollable
// pages:
//   • giant solid-black WebGL tile bands across the account pool card,
//   • horizontally sliced glass cards leaking text outside their box
//     (授权状态 / 后台保活),
//   • a collapsed bottom tab capsule that only painted two round buttons.
//
// Pure CSS Liquid Glass (translucent fill + backdrop-filter blur(24px)
// saturate(175%) brightness(1.05) + crisp 1px top-left specular border +
// inset rim + layered shadow in theme.css) renders rock-solid at 60fps on the
// same device with zero black bands, zero clipped cards and a complete tab bar.
//
// So this runtime NEVER calls glass(), NEVER creates a WebGL2 context or
// OffscreenCanvas, and ALWAYS marks the document `html.lg-fallback`. Elements
// keep their `data-liquid-glass="..."` opt-in attribute — CSS styles them and
// nothing is mounted behind them. Zero WebGL2 canvas / backdrop snapshots can
// ever touch cards, modals or the bottom tab bar.

export type LiquidGlassEngineProbe = {
  /** Always false: the WebGL2 live engine is disabled app-wide (v0.14.0). */
  webgl2: boolean;
  offscreenCanvas: boolean;
  popover: boolean;
  lightDark: boolean;
};

export type LiquidGlassEngineMode = "fallback";

/** The only engine mode in v0.14.0: the pure CSS Liquid Glass recipe. */
export const LIQUID_GLASS_ENGINE_MODE: LiquidGlassEngineMode = "fallback";

export const LIQUID_GLASS_LAUNCH_BACKDROP = "#eef6ff";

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

/**
 * Informational capability report only. It deliberately does NOT create a
 * WebGL2 context: probing the GPU driver can itself allocate/crash a context
 * on buggy Android WebViews, and the live engine is disabled everywhere
 * regardless of the answer. `webgl2` is therefore always `false`.
 */
export function probeLiquidGlassEngine(
  _doc?: Document,
  win: Window = typeof window !== "undefined" ? window : ({} as Window),
): LiquidGlassEngineProbe {
  return {
    webgl2: false,
    offscreenCanvas:
      typeof (win as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas !== "undefined" ||
      (typeof OffscreenCanvas !== "undefined"),
    popover: hasPopover(),
    lightDark: hasLightDark(),
  };
}

/** The WebGL2 live engine is permanently off — CSS Liquid Glass is the only mode. */
export function supportsLiquidGlassEngine(
  _doc?: Document,
  _win?: Window,
): boolean {
  return false;
}

export type GlassPresetOptions = {
  material: "regular" | "clear";
  appearance: "light" | "auto";
  tint?: string;
  radius?: number | "capsule";
};

/** Options derived from the `data-liquid-glass` preset attribute (kept for API
 *  compatibility + diagnostics; the CSS rules read the attribute directly). */
export function glassOptionsFromAttr(value: string | null): GlassPresetOptions {
  const preset = String(value ?? "").trim();
  const base: GlassPresetOptions = {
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

function markCssMode(): void {
  if (typeof document === "undefined") return;
  const html = document.documentElement;
  if (!html) return;
  html.classList.remove("lg-live");
  html.classList.add("lg-fallback");
  html.dataset.lgEngine = "fallback";
  // Defensive: strip any leftover live-engine host hooks (e.g. from a cached
  // older render) so a host can never be left transparent without a surface.
  try {
    document
      .querySelectorAll("[data-lg-surface], [data-lg-tone], [data-lg-flipped]")
      .forEach((el) => {
        el.removeAttribute("data-lg-surface");
        el.removeAttribute("data-lg-tone");
        el.removeAttribute("data-lg-flipped");
      });
  } catch {
    /* ignore: no DOM query support in this shell */
  }
}

/**
 * Boot the liquid glass runtime. Always selects the pure CSS Liquid Glass
 * mode (`html.lg-fallback`) — no WebGL2 engine, no OffscreenCanvas, no
 * snapshot canvases, no scroll/resize listeners. Returns a no-op disposer.
 */
export function initLiquidGlassRuntime(): () => void {
  if (typeof document === "undefined") return () => {};
  markCssMode();
  return () => {};
}
