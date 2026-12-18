// App shell: home (canvas project list) <-> one open canvas.
//
// This module is deliberately tiny and is the only thing the entry
// bundle must download/parse before first paint, so the home page
// opens in well under a second even on a slow phone connection.
// The canvas workspace (App.tsx — nodes, generator, Agent panel,
// studio, skill center, publish center) is a separate lazy chunk:
// it downloads when a canvas is opened, and is prefetched in the
// background once the home page is up so tapping a card still
// feels instant. Before this split, first paint waited on the
// whole ~590KB workspace bundle and a slow network left users on
// the boot watchdog's 打开得有点慢 fault page (2026-12-18 report).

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

type Screen =
  | { kind: "home" }
  | { kind: "canvas"; canvasId: string; title: string; openPublish?: boolean };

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
    (canvas: CanvasSummary, opts?: { openPublish?: boolean }) => {
      const next: Screen = {
        kind: "canvas",
        canvasId: canvas.id,
        title: canvas.title,
        openPublish: opts?.openPublish,
      };
      pushHistory(next);
      rememberCurrentCanvas({ canvasId: canvas.id, title: canvas.title });
      setScreen(next);
    },
    [pushHistory],
  );

  // 返回主页 button: the workspace has already flushed autosave
  // before calling this. Prefer a real history back so the browser
  // back/forward stack stays truthful; fall back to plain state.
  const backHome = useCallback(async (): Promise<boolean> => {
    rememberCurrentCanvas(null);
    const state = window.history.state as HistoryState;
    if (state?.museCanvasScreen?.kind === "canvas") {
      const leavingCanvasId =
        screenRef.current.kind === "canvas" ? screenRef.current.canvasId : null;
      window.history.back();
      // popstate flips the screen; if the shell swallows it, the
      // timeout below still lands the user on the home page (only
      // if they have not already opened another canvas meanwhile).
      window.setTimeout(() => {
        if (
          screenRef.current.kind === "canvas" &&
          screenRef.current.canvasId === leavingCanvasId
        ) {
          setScreen({ kind: "home" });
        }
      }, 350);
      return true;
    }
    setScreen({ kind: "home" });
    return true;
  }, []);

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
      // Back to home: flush any pending canvas edits in the
      // background (the workspace also flushes on unmount), then
      // show the project list.
      rememberCurrentCanvas(null);
      void flushRef.current?.();
      setScreen({ kind: "home" });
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

  if (screen.kind === "home") {
    return <HomePage onOpenCanvas={openCanvas} />;
  }
  return (
    <Suspense
      fallback={
        <CanvasChunkFallback onBackHome={() => void backHome()} />
      }
    >
      <CanvasWorkspace
        key={screen.canvasId}
        canvasId={screen.canvasId}
        initialPublishOpen={screen.openPublish}
        onBackHome={backHome}
        onRegisterFlush={registerFlush}
      />
    </Suspense>
  );
}
