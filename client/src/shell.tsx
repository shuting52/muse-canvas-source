// App shell: home (canvas project list) <-> one open canvas.
//
// NOTE (verified 2026-12-18 evening): the SDK bundler emits ONE JS
// file with no code splitting, so the lazy() below does not create
// a separate chunk today — first paint still waits on the whole
// bundle, and the boot watchdog in client/index.html is what
// protects slow/stale-cache opens. The lazy boundary is kept so
// the workspace splits automatically if the bundler gains
// splitting, and so the chunk-retry/fallback UI below stays the
// single open-canvas path either way.

import {
Suspense,
lazy,
useCallback,
useEffect,
useRef,
useState,
type ComponentType,
} from "react";
import type { CanvasWorkspaceProps } from "./App";
import { HomePage, type CanvasSummary } from "./homePage";
import { LicenseGateModal, useLicenseLifecycle } from "./LicenseGateModal";
import { useMuseBackHandler } from "./backNav";
import {
consumeReopenTarget,
hardReopenCanvas,
rememberCurrentCanvas,
} from "./reopen";

// Chunk download with bounded automatic retries: one stalled
// request on a flaky connection must not strand the user on a
// spinner. Only after every attempt fails does the error reach
// the boundary in main.tsx, whose 重新打开画布 button hard-reopens
// straight back into this canvas.
function importCanvasWorkspace(
  attempt = 0,
): Promise<{ default: ComponentType<CanvasWorkspaceProps> }> {
  return import("./App")
    .then((mod) => ({ default: mod.CanvasWorkspace }))
    .catch(async (error: unknown) => {
      if (attempt >= 3) throw error;
      await new Promise((resolve) =>
        window.setTimeout(resolve, 1000 * (attempt + 1)),
      );
      return importCanvasWorkspace(attempt + 1);
    });
}

const CanvasWorkspace = lazy(importCanvasWorkspace);

let canvasChunkPrefetched = false;
function prefetchCanvasChunk(): void {
  if (canvasChunkPrefetched) return;
  canvasChunkPrefetched = true;
  void import("./App").catch(() => {
    // Prefetch is best-effort; opening a canvas retries for real.
    canvasChunkPrefetched = false;
  });
}

// Shown while the workspace chunk downloads. Only after 15s —
// well past the automatic import retries above — does it offer a
// manual escape （重新打开画布 / 返回主页） instead of an endless
// spinner.
function CanvasChunkFallback({ onBackHome }: { onBackHome: () => void }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 15000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="grid h-dvh place-items-center bg-[var(--bg)] px-6 text-[var(--dim)]">
      <div className="w-full max-w-md space-y-4">
        <div className="grid grid-cols-3 gap-3" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3"
            >
              <div className="h-3 w-2/3 rounded bg-white/10" />
              <div className="mt-3 h-20 rounded-xl bg-white/5" />
              <div className="mt-3 h-3 w-1/2 rounded bg-white/10" />
            </div>
          ))}
        </div>
        <p className="text-center text-sm">正在打开画布…</p>
        {slow && (
          <div className="space-y-2 text-center">
            <p className="text-xs">
              打开得有点慢，正在自动重试。你的画布和节点都还在，可以再等一下，或点重新打开。
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={hardReopenCanvas}
                className="min-h-11 rounded-full bg-white px-6 py-2.5 text-sm font-semibold text-black"
              >
                重新打开画布
              </button>
              <button
                type="button"
                aria-label="返回主页"
                onClick={onBackHome}
                className="min-h-11 rounded-full border border-white/15 px-6 py-2.5 text-sm text-[var(--text)]"
              >
                返回主页
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// v0.13.9: fixed full-bleed scenic wallpaper behind EVERY screen (home, settings,
// canvas workspace, modals, side panels) — pale blue sky → dark slate mountain
// ridge → warm sunlit desert dunes, so the liquid glass always has real
// contrast to refract (glassapp.dev/liquid-glass optics). Same-origin asset
// copied from client/public/ to the bundle root (works on web, file:// and
// Android assets with zero CORS). `data-lg-ignore` keeps it out of what the
// glass engine samples as content.
// v0.14.4: back to the glassapp.dev Desert Dunes + Dark Mountain Ridge photo
// (the v0.14.2 dark aurora blobs are retired).
function GlassWallpaper() {
  return (
    <div className="lg-wallpaper" aria-hidden="true">
      <img
        src="./liquid-glass-wallpaper.jpg"
        alt=""
        decoding="async"
        draggable={false}
      />
    </div>
  );
}

type Screen =
  | { kind: "home" }
  | { kind: "canvas"; canvasId: string; title: string; openPublish?: boolean; agentSessionId?: string; openStudio?: boolean };

type HistoryState = { museCanvasScreen?: Screen } | null;

export function App() {
  // Fresh opens land on the home page. The one exception: a hard
  // reopen （重新打开画布） reloads the page mid-rescue and leaves a
  // short-lived target so the user lands back inside the canvas
  // they were trying to open instead of the project list.
  const [screen, setScreen] = useState<Screen>(() => {
    const target = consumeReopenTarget();
    return target
      ? { kind: "canvas", canvasId: target.canvasId, title: target.title }
      : { kind: "home" };
  });
  // v0.11.0: card-key license gate (launch + 6h silent re-verification).
  const license = useLicenseLifecycle();
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const flushRef = useRef<(() => Promise<boolean>) | null>(null);
  const registerFlush = useCallback(
    (flush: (() => Promise<boolean>) | null) => {
      flushRef.current = flush;
    },
    [],
  );

  const pushHistory = useCallback((next: Screen) => {
    try {
      window.history.pushState({ museCanvasScreen: next }, "");
    } catch {
      /* history unavailable in this shell: in-page state still works */
    }
  }, []);

  const openCanvas = useCallback(
    (
      canvas: CanvasSummary,
      opts?: { openPublish?: boolean; agentSessionId?: string; openStudio?: boolean },
    ) => {
      const next: Screen = {
        kind: "canvas",
        canvasId: canvas.id,
        title: canvas.title,
        openPublish: opts?.openPublish,
        agentSessionId: opts?.agentSessionId,
        openStudio: opts?.openStudio,
      };
      pushHistory(next);
      rememberCurrentCanvas({ canvasId: canvas.id, title: canvas.title });
      setScreen(next);
    },
    [pushHistory],
  );

  // 返回主页 button: v0.9.7 — switch to Home IMMEDIATELY on tap so the very
  // next frame paints the Home Page. History bookkeeping and any pending
  // autosave flush run afterwards in the background (the workspace also
  // flushes from its unmount effect).
  const backHome = useCallback(async (): Promise<boolean> => {
    rememberCurrentCanvas(null);
    setScreen({ kind: "home" });
    try {
      const state = window.history.state as HistoryState;
      if (state?.museCanvasScreen?.kind === "canvas") {
        // Fire-and-forget: popstate lands us on the previous (home) entry.
        // We already switched React state, so even if popstate is swallowed
        // the UI is Home right now.
        window.history.back();
      } else {
        window.history.replaceState({ museCanvasScreen: { kind: "home" } }, "");
      }
    } catch {
      /* history unavailable in this shell: in-page state still works */
    }
    return true;
  }, []);

  // v0.14.7: layered Android back — CanvasWorkspace registers a closer handler
  // (sheets → canvas → Home); this shell handler is the fallback for the
  // Suspense loading screen while the workspace chunk is still mounting.
  useMuseBackHandler(() => {
    if (screenRef.current.kind === "canvas") {
      void backHome();
      return true;
    }
    return false;
  });

  useEffect(() => {
    try {
      window.history.replaceState(
        { museCanvasScreen: screenRef.current },
        "",
      );
    } catch {
      /* ignore */
    }
    // Landing straight in a canvas via a reopen target: remember it
    // as current so a further 重新打开 still returns here.
    if (screenRef.current.kind === "canvas") {
      rememberCurrentCanvas({
        canvasId: screenRef.current.canvasId,
        title: screenRef.current.title,
      });
    }
    const onPopState = (event: PopStateEvent) => {
      const state = event.state as HistoryState;
      const target = state?.museCanvasScreen;
      if (target?.kind === "canvas") {
        rememberCurrentCanvas({
          canvasId: target.canvasId,
          title: target.title,
        });
        setScreen(target);
        return;
      }
      // Back to home: show the project list right away, then flush any
      // pending canvas edits in the background (deferred one macrotask so
      // the Home Page paints first).
      rememberCurrentCanvas(null);
      setScreen({ kind: "home" });
      const runFlush = flushRef.current;
      if (runFlush) window.setTimeout(() => void runFlush(), 0);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Home is painted; warm the workspace chunk in idle time so the
  // first card tap opens the canvas without a download wait. The
  // delay keeps it from competing with the canvas list + card
  // thumbnails on a slow connection.
  useEffect(() => {
    if (screen.kind !== "home") return;
    const timer = window.setTimeout(() => {
      if ("requestIdleCallback" in window) {
        window.requestIdleCallback(() => prefetchCanvasChunk(), {
          timeout: 3000,
        });
      } else {
        prefetchCanvasChunk();
      }
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [screen.kind]);

  // Plain full-viewport shell. v0.8.6 removed the @moerat/liquid-glass WebGL2
  // <GlassScene> from the Home Page too (it painted white boxes and flickered
  // in Android WebView), so both the Home Page and the canvas workspace use
  // the pure CSS materials in theme.css / liquidGlass.tsx and never flicker or
  // lose their bottom buttons. `overflow-hidden` + `100dvh` keep the layout
  // stable so the page never bounces or flashes.
  if (screen.kind === "home") {
    return (
      <div className="relative h-dvh w-full overflow-hidden">
        <GlassWallpaper />
        <HomePage onOpenCanvas={openCanvas} />
        <LicenseGateModal manager={license.manager} snap={license.snap} />
      </div>
    );
  }
  return (
    <div className="relative h-dvh w-full overflow-hidden">
      <GlassWallpaper />
      <LicenseGateModal manager={license.manager} snap={license.snap} />
      <Suspense
        fallback={
          <CanvasChunkFallback onBackHome={() => void backHome()} />
        }
      >
        <CanvasWorkspace
          key={screen.canvasId}
          canvasId={screen.canvasId}
          initialPublishOpen={screen.openPublish}
          initialAgentSessionId={screen.agentSessionId}
          initialStudioOpen={screen.openStudio}
          onBackHome={backHome}
          onRegisterFlush={registerFlush}
        />
      </Suspense>
    </div>
  );
}
