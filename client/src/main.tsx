import { spaceQueryClient } from "@hatch/space-sdk/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./shell";
import { hardReopenCanvas } from "./reopen";
import "./theme.css";

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// The bundle arrived and ran: reset the boot watchdog's automatic
// retry counter (client/index.html) so the next cold open gets its
// full set of retries again instead of jumping to the fault page.
try {
  sessionStorage.removeItem("muse-canvas-boot-retries");
} catch {
  /* storage unavailable: watchdog counter expires on its own */
}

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

// If you edit this file: keep `<QueryClientProvider client={spaceQueryClient}>`
// wrapping the app (every space shares the SDK's QueryClient), and keep
// BOTH the `hatch-space-root` class AND the `data-hatch-space-root`
// attribute on the outer div. The SDK styles select on
// `.hatch-space-root[data-hatch-space-root]` to apply mobile safe-area
// insets (notches, gesture bars, etc.), correct viewport sizing, and the
// hosting header/chrome offsets — dropping either breaks layout silently.
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={spaceQueryClient}>
      <div className="hatch-space-root" data-hatch-space-root>
        <CanvasErrorBoundary>
          <App />
        </CanvasErrorBoundary>
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
