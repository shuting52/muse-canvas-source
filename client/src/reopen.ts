// Hard reopen escape hatch for the canvas open path.
//
// A plain refetch cannot rescue every "画布打不开": a hung first
// request dedupes the retry away, a stale saved viewport can open
// onto empty space far from every node, and a render crash leaves
// a blank page with no button at all. Clearing the saved viewports
// (layout only — nodes, media and jobs live on the server and are
// untouched) and reloading the page always lands back on a fresh,
// readable frame of the real canvas.
//
// Multi-canvas viewports are keyed per canvas
// (muse-canvas-viewport-<canvasId>-<bucket>), so clear every key with the
// prefix, not just the legacy per-bucket ones. And because opening
// the space now lands on the home page, a bare reload would dump
// the user back on the project list mid-rescue — so remember which
// canvas was open and leave a short-lived reopen target that the
// App shell consumes on mount to go straight back into that canvas.

export const CURRENT_CANVAS_KEY = "muse-canvas-current";
export const REOPEN_TARGET_KEY = "muse-canvas-reopen-target";

export type CanvasRef = { canvasId: string; title: string };

export function rememberCurrentCanvas(ref: CanvasRef | null): void {
  try {
    if (ref) sessionStorage.setItem(CURRENT_CANVAS_KEY, JSON.stringify(ref));
    else sessionStorage.removeItem(CURRENT_CANVAS_KEY);
  } catch {
    /* storage unavailable: reopen falls back to the home page */
  }
}

export function consumeReopenTarget(): CanvasRef | null {
  try {
    const raw = localStorage.getItem(REOPEN_TARGET_KEY);
    if (!raw) return null;
    localStorage.removeItem(REOPEN_TARGET_KEY);
    const parsed = JSON.parse(raw) as Partial<CanvasRef> & { at?: number };
    // Only honour a target left by a hard reopen moments ago; a
    // stale one must never skip the home page on a fresh open.
    if (
      typeof parsed.canvasId !== "string" ||
      !parsed.canvasId ||
      typeof parsed.at !== "number" ||
      Date.now() - parsed.at > 2 * 60 * 1000
    ) {
      return null;
    }
    return {
      canvasId: parsed.canvasId,
      title: typeof parsed.title === "string" ? parsed.title : "未命名画布",
    };
  } catch {
    return null;
  }
}

export function hardReopenCanvas(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith("muse-canvas-viewport")) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    /* localStorage unavailable: reload alone still helps */
  }
  try {
    const raw = sessionStorage.getItem(CURRENT_CANVAS_KEY);
    if (raw) {
      const ref = JSON.parse(raw) as Partial<CanvasRef>;
      if (typeof ref.canvasId === "string" && ref.canvasId) {
        localStorage.setItem(
          REOPEN_TARGET_KEY,
          JSON.stringify({
            canvasId: ref.canvasId,
            title: typeof ref.title === "string" ? ref.title : "未命名画布",
            at: Date.now(),
          }),
        );
      }
    }
  } catch {
    /* ignore: reload lands on the home page, canvas one tap away */
  }
  window.location.reload();
}
