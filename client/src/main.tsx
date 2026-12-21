import { spaceQueryClient } from "@hatch/space-sdk/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./shell";
import { NanaDirectorLauncher } from "./nanaDirector";
import { SciFiDirectorLauncher } from "./sciFiDirector";
import { hardReopenCanvas } from "./reopen";
import "./theme.css";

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

// Last line of defence on the open path: if anything throws while
// rendering (a node shape a phone webview chokes on, a panel bug),
// the user gets a readable 画布没打开 screen with a working
// 重新打开 button instead of a blank page. Canvas data lives on
// the server, so reopening never loses nodes or media.
class CanvasErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        style={{
          display: "grid",
          placeItems: "center",
          height: "100dvh",
          padding: "0 24px",
          textAlign: "center",
          background: "#05070d",
          color: "#f2f5fa",
          fontFamily:
            '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif',
        }}
      >
        <div>
          <p style={{ margin: "0 0 8px", fontSize: 17, fontWeight: 600 }}>画布没打开</p>
          <p style={{ margin: "0 0 20px", fontSize: 14, color: "#9aa7bd" }}>
            节点和生成好的图片视频都还在，点下面重新打开就能接着用。
          </p>
          <button
            type="button"
            onClick={hardReopenCanvas}
            style={{
              minHeight: 44,
              padding: "10px 28px",
              border: "none",
              borderRadius: 999,
              background: "#ffffff",
              color: "#000000",
              fontSize: 15,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            重新打开画布
          </button>
        </div>
      </div>
    );
  }
}

// The stylesheet loads async (see client/index.html) so first
// paint is never blocked white. Normally it beats this bundle and
// is already applied. If it is still in flight, keep the dark
// boot shell up for up to 1.5s rather than flashing an unstyled
// plaza; after that mount anyway — critical inline styles keep
// it dark and usable, and the sheet applies the moment it lands.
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
  const cssReady =
    !link ||
    link.media === "all" ||
    Boolean(link.sheet && link.sheet.cssRules.length > 0);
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
// wrapping the app (every space shares the SDK's QueryClient), and keep
// BOTH the `hatch-space-root` class AND the `data-hatch-space-root`
// attribute on the outer div. The SDK styles select on
// `.hatch-space-root[data-hatch-space-root]` to apply mobile safe-area
// insets (notches, gesture bars, etc.), correct viewport sizing, and the
// hosting header/chrome offsets — dropping either breaks layout silently.
(window as unknown as Record<string, unknown>).__canvasBuild = "2026-12-20-static-first-paint";
void waitForStylesheet().then(() => {
  document.getElementById("boot-overlay")?.remove();
  createRoot(rootEl).render(
    <StrictMode>
      <QueryClientProvider client={spaceQueryClient}>
        <div className="hatch-space-root" data-hatch-space-root>
          <CanvasErrorBoundary>
            <App />
            <NanaDirectorLauncher />
            <SciFiDirectorLauncher />
          </CanvasErrorBoundary>
        </div>
      </QueryClientProvider>
    </StrictMode>,
  );
});
