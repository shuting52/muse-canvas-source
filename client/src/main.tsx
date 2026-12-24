import { spaceQueryClient } from "./standalone/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Component, StrictMode, type CSSProperties, type ErrorInfo, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./shell";
import { hardReopenCanvas } from "./reopen";
import {
  LICENSE_MACHINE_STORAGE_KEY,
  LICENSE_STORAGE_KEY,
  redactLicenseSecrets,
} from "./standalone/licenseClient";
import { initLiquidGlassRuntime } from "./standalone/liquidGlassRuntime";
import { installMuseBackBridge } from "./backNav";
import "./theme.css";

// v0.14.7: expose window.__museHandleBack before React mounts so Android's
// hardware / gesture back always reaches the layered JS navigation bridge
// (during boot it safely answers "root").
installMuseBackBridge();

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// The boot retry counter (client/index.html) is reset in
// waitForStylesheet below, once the stylesheet is confirmed
// applied — not here. Clearing it at bundle-exec time would
// refund the async-CSS recovery budget on every reload and turn
// a stale-CSS 404 into an infinite reload loop (found in the
// 2026-12-19 white-screen self-check simulation).

// The boot watchdog's last-resort recovery navigates to a
// cache-busting ?muse-boot=<ts> URL (stale cached HTML pointing at
// a previous build's JS). It worked — we are running — so strip the
// param to keep the address clean for history/reopen logic.
try {
  const url = new URL(window.location.href);
  if (url.searchParams.has("muse-boot")) {
    url.searchParams.delete("muse-boot");
    window.history.replaceState(null, "", url.toString());
  }
} catch {
  /* URL/history unavailable in this shell: param is harmless */
}

/* ------------------------------------------------------------------ */
/* v0.11.3: sanitized crash report helpers for the ErrorBoundary       */
/* ------------------------------------------------------------------ */

function collectBoundaryRedactionSecrets(): string[] {
  const out: string[] = [];
  try {
    if (typeof localStorage === "undefined") return out;
    const raw = localStorage.getItem(LICENSE_STORAGE_KEY);
    if (raw) {
      try {
        const lic = JSON.parse(raw) as {
          key?: unknown;
          machineId?: unknown;
          machineLabel?: unknown;
        };
        if (typeof lic?.key === "string") out.push(lic.key);
        if (typeof lic?.machineId === "string") out.push(lic.machineId);
        if (typeof lic?.machineLabel === "string") out.push(lic.machineLabel);
      } catch {
        /* malformed stored license: nothing extra to redact */
      }
    }
    const machineId = localStorage.getItem(LICENSE_MACHINE_STORAGE_KEY);
    if (machineId) out.push(machineId);
  } catch {
    /* storage unavailable: shape-based scrubbing below still applies */
  }
  return out;
}

function sanitizeBoundaryText(text: string): string {
  let out = String(text ?? "");
  try {
    out = redactLicenseSecrets(out, collectBoundaryRedactionSecrets());
  } catch {
    /* never let redaction fail the crash screen */
  }
  // Shape-based scrub: raw 64-hex machine ids / hashes, XXXX-XXXX-XXXX
  // device codes & card keys, and 43-char base64 keys.
  return out
    .replace(/\b[a-f0-9]{64}\b/gi, "****")
    .replace(/\b[A-Z0-9]{4}(?:-[A-Z0-9]{4}){2,3}\b/g, "****")
    .replace(/\b[A-Za-z0-9+/]{43}=\b/g, "****");
}

function describeBoundaryError(error: unknown): { text: string; frames: string } {
  const err = error instanceof Error ? error : new Error(String(error ?? "未知错误"));
  const name = err.name || "Error";
  const message = err.message || String(error ?? "");
  const rawText = message ? `${name}: ${message}` : name;
  const stackLines = String(err.stack ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && line !== rawText && !line.startsWith(`${name}:`));
  return {
    text: sanitizeBoundaryText(rawText).slice(0, 600),
    frames: sanitizeBoundaryText(stackLines.slice(0, 3).join("\n")).slice(0, 900),
  };
}

async function copyBoundaryText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to execCommand */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// Last line of defence on the open path: if anything throws while
// rendering (a node shape a phone webview chokes on, a panel bug),
// the user gets a readable 画布没打开 screen instead of a blank page.
// v0.11.3: the real (sanitized) error line + top frames are shown in a
// selectable box and can be copied with 「复制报错」 so a live runtime
// error can be diagnosed from her phone. 重新打开画布 reloads cleanly.
type CanvasErrorBoundaryState = {
  failed: boolean;
  errorText: string;
  errorFrames: string;
  copied: boolean;
};

class CanvasErrorBoundary extends Component<{ children: ReactNode }, CanvasErrorBoundaryState> {
  override state: CanvasErrorBoundaryState = {
    failed: false,
    errorText: "",
    errorFrames: "",
    copied: false,
  };
  private copiedTimer: number | null = null;

  static getDerivedStateFromError(error: unknown): Partial<CanvasErrorBoundaryState> {
    const desc = describeBoundaryError(error);
    return { failed: true, errorText: desc.text, errorFrames: desc.frames, copied: false };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    const desc = describeBoundaryError(error);
    const componentLines = String(info?.componentStack ?? "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(" < ");
    const frames = [
      desc.frames,
      componentLines ? `组件: ${componentLines}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    this.setState({
      errorText: desc.text,
      errorFrames: sanitizeBoundaryText(frames).slice(0, 1200),
    });
  }

  override componentWillUnmount(): void {
    if (this.copiedTimer !== null) window.clearTimeout(this.copiedTimer);
  }

  private copyErrorReport = async (): Promise<void> => {
    const report = [this.state.errorText, this.state.errorFrames]
      .filter(Boolean)
      .join("\n");
    await copyBoundaryText(report || "未知错误");
    this.setState({ copied: true });
    if (this.copiedTimer !== null) window.clearTimeout(this.copiedTimer);
    this.copiedTimer = window.setTimeout(() => {
      this.setState({ copied: false });
      this.copiedTimer = null;
    }, 2000);
  };

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const btnBase: CSSProperties = {
      minHeight: 46,
      padding: "10px 16px",
      border: "1px solid rgba(255,255,255,0.8)",
      borderRadius: "999px",
      boxShadow: "0 8px 18px rgba(10, 132, 255, 0.24), inset 0 1px 0 rgba(255,255,255,0.7)",
      fontSize: 14,
      fontWeight: 800,
      color: "#374151",
      cursor: "pointer",
      fontFamily: "inherit",
      transition: "transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1)",
    };
    return (
      <div
        style={{
          display: "grid",
          placeItems: "center",
          minHeight: "100dvh",
          padding: "20px 16px",
          textAlign: "center",
          colorScheme: "light",
          background: "linear-gradient(170deg, #C3D0DE 0%, #D7DCE2 46%, #E7D6BC 100%)",
          color: "#111827",
          fontFamily:
            '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
        }}
      >
        <style>{`.canvas-error-btn:active{transform:scale(0.95)!important}`}</style>
        <div
          className="muse-q-pop"
          data-liquid-glass="modal"
          style={{
            width: "100%",
            maxWidth: 460,
            padding: "24px 20px 20px",
            textAlign: "left",
            background: "linear-gradient(145deg, rgba(255,255,255,0.52) 0%, rgba(255,255,255,0.42) 55%, rgba(255,255,255,0.48) 100%)",
            border: "1px solid rgba(255,255,255,0.78)",
            borderRightColor: "rgba(255,255,255,0.38)",
            borderBottomColor: "rgba(255,255,255,0.38)",
            borderRadius: 28,
            boxShadow: "0 24px 54px rgba(15,23,42,0.22), 0 8px 18px rgba(15,23,42,0.1), 0 1px 2px rgba(15,23,42,0.06), inset 0 1px 0 rgba(255,255,255,0.85), inset 0 -1px 0 rgba(15,23,42,0.06)",
            backdropFilter: "blur(28px) saturate(175%) brightness(1.06)",
            WebkitBackdropFilter: "blur(28px) saturate(175%) brightness(1.06)",
            boxSizing: "border-box",
          }}
        >
          <p
            style={{
              margin: "0 0 6px",
              fontSize: 21,
              fontWeight: 800,
              textAlign: "center",
              color: "#111827",
            }}
          >
            画布没打开
          </p>
          <p
            style={{
              margin: "0 0 14px",
              fontSize: 13,
              lineHeight: 1.6,
              textAlign: "center",
              color: "#5B6475",
            }}
          >
            节点和生成好的图片视频都还在，点下面重新打开就能接着用。
          </p>

          <p style={{ margin: "0 0 6px", fontSize: 11, fontWeight: 700, color: "#5B6475" }}>
            错误信息（已脱敏，可选中复制）
          </p>
          <div
            role="alert"
            aria-label="已脱敏的错误信息"
            style={{
              padding: "10px 12px",
              background: "rgba(238, 246, 255, 0.76)",
              border: "1px solid rgba(17,24,39,0.06)",
              borderRadius: 16,
              fontFamily:
                "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
              fontSize: 12,
              lineHeight: 1.55,
              color: "#111827",
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              maxHeight: 180,
              overflowY: "auto",
              userSelect: "text",
              WebkitUserSelect: "text",
              cursor: "text",
            }}
          >
            {this.state.errorText || "未知错误"}
            {this.state.errorFrames ? (
              <>
                {"\n"}
                <span style={{ color: "#5B6475" }}>{this.state.errorFrames}</span>
              </>
            ) : null}
          </div>

          <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
            <button
              type="button"
              className="canvas-error-btn"
              aria-label="复制报错"
              onClick={() => void this.copyErrorReport()}
              style={{ ...btnBase, flex: 1, background: "rgba(255,255,255,0.56)" }}
            >
              {this.state.copied ? "已复制 ✓" : "复制报错"}
            </button>
            <button
              type="button"
              className="canvas-error-btn"
              aria-label="重新打开画布"
              onClick={hardReopenCanvas}
              style={{
                ...btnBase,
                flex: 1.35,
                background: "linear-gradient(180deg, #5AC8FA 0%, #0A84FF 100%)",
                color: "#FFFFFF",
              }}
            >
              重新打开画布
            </button>
          </div>
        </div>
      </div>
    );
  }
}

// The stylesheet loads async (see client/index.html) so first
// paint is never blocked white. Normally it beats this bundle and
// is already applied. If it is still in flight, keep the boot shell
// up for up to 0.4s rather than flashing unstyled content; after
// that mount anyway — critical inline styles keep it usable, and
// the sheet applies the moment it lands.
// A stylesheet error is recovered by the head script (cache-
// busting reload), so mounting on error here only happens once
// its retry budget is spent.
function waitForStylesheet(): Promise<void> {
  // Bundle + stylesheet both arrived: the next cold open gets its
  // full automatic-retry budget again.
  const clearRetryCounter = () => {
    try {
      sessionStorage.removeItem("muse-canvas-boot-retries");
    } catch {
      /* storage unavailable: watchdog counter expires on its own */
    }
  };
  const link = document.querySelector<HTMLLinkElement>(
    'link[rel="stylesheet"]',
  );
  // A 404 stylesheet still gets an (empty) sheet object, so
  // require actual rules before calling it ready — otherwise the
  // retry counter clears every reload and CSS recovery loops.
  // v0.11.3: file:// stylesheets can throw SecurityError on cssRules;
  // never let that crash module startup before React mounts.
  let ruleCount = 0;
  try {
    ruleCount = link?.sheet?.cssRules?.length ?? 0;
  } catch {
    ruleCount = 0;
  }
  const cssReady = !link || link.media === "all" || ruleCount > 0;
  if (cssReady) {
    clearRetryCounter();
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (cssReady: boolean) => {
      if (settled) return;
      settled = true;
      if (cssReady) clearRetryCounter();
      resolve();
    };
    link.addEventListener("load", () => done(true), { once: true });
    link.addEventListener("error", () => done(false), { once: true });
    window.setTimeout(() => done(false), 400);
  });
}

// If you edit this file: keep `<QueryClientProvider client={spaceQueryClient}>`
// wrapping the app (one shared QueryClient for the whole app, from
// ./standalone/client), and keep BOTH the `hatch-space-root` class AND the
// `data-hatch-space-root` attribute on the outer div. The host/runtime styles
// select on `.hatch-space-root[data-hatch-space-root]` to apply mobile
// safe-area insets (notches, gesture bars, etc.), correct viewport sizing, and
// the hosting header/chrome offsets — dropping either breaks layout silently.
(window as unknown as Record<string, unknown>).__canvasBuild = "2026-12-24-v0.14.10-horizontal-sheet-drag-tap-studio-tabs";
void waitForStylesheet().then(() => {
  document.getElementById("boot-overlay")?.remove();
  // v0.14.0: pure CSS Liquid Glass everywhere — the WebGL2 live engine is
  // permanently disabled (it black-banded / sliced cards on vivo Android 13).
  initLiquidGlassRuntime();
  createRoot(rootEl).render(
    <StrictMode>
      <QueryClientProvider client={spaceQueryClient}>
        <div className="hatch-space-root lg-app" data-hatch-space-root>
          <CanvasErrorBoundary>
            <App />
          </CanvasErrorBoundary>
        </div>
      </QueryClientProvider>
    </StrictMode>,
  );
});
