// v0.10.5: auto-close the Agent panel once a fresh canvas build actually
// landed new nodes on the canvas (direct-mode Muse blueprint op or a
// backend Agent's fresh nodes from the canvas poll).
//
// The panel is a full-screen drawer on a phone, so once the canvas blueprint
// has been built the user wants to SEE the nodes (and the top autopilot pill)
// instead of the 「正在编剧…」 chat screen. This module is the pure guard +
// delay timer behind that behaviour:
//
//   - at most ONE auto-close per runId (a Set ref): re-renders, repeated
//     polls, later media nodes of the same run, and reopening the Agent
//     history for that run never collapse the panel again;
//   - createdNodeCount === 0 (only updates/backfills, or a text-only reply)
//     never schedules a close and does not consume the runId;
//   - the panel must currently be open, and stays open if the user closed
//     it / switched panel / switched canvas during the short delay;
//   - the delay timer is cancelled cleanly (manual close, opening another
//     panel, canvas switch/unmount).

export const CANVAS_BUILT_AUTOCLOSE_DELAY_MS = 600;

export type CanvasBuiltEvent = {
  runId: string;
  createdNodeCount: number;
};

export type CanvasBuiltAutoCloserOptions = {
  /** Current Agent panel visibility (read at fire time, never stale). */
  isPanelOpen: () => boolean;
  /** Collapse the Agent panel after the delay (App.tsx: setAgentOpen(false) + toast). */
  onAutoClose: (event: CanvasBuiltEvent) => void;
  delayMs?: number;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
};

export type CanvasBuiltAutoCloser = {
  /**
   * Feed a build result. Returns true when this event earned a first-time
   * auto-close schedule (fresh runId, createdNodeCount > 0, panel open).
   */
  onCanvasBuilt: (event: CanvasBuiltEvent) => boolean;
  /** Cancel a pending close (manual close / another panel / canvas switch). */
  cancelPending: () => void;
  /** Cancel and forget every handled runId (canvas switch / unmount). */
  reset: () => void;
  hasHandled: (runId: string) => boolean;
  isPending: () => boolean;
};

const defaultSetTimeout = (cb: () => void, ms: number): unknown =>
  globalThis.setTimeout(cb, ms) as unknown;

const defaultClearTimeout = (handle: unknown): void => {
  globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
};

export function createCanvasBuiltAutoCloser(
  opts: CanvasBuiltAutoCloserOptions,
): CanvasBuiltAutoCloser {
  const delayMs =
    typeof opts.delayMs === "number" && Number.isFinite(opts.delayMs)
      ? Math.max(0, opts.delayMs)
      : CANVAS_BUILT_AUTOCLOSE_DELAY_MS;
  const schedule = opts.setTimeoutFn ?? defaultSetTimeout;
  const cancel = opts.clearTimeoutFn ?? defaultClearTimeout;
  const handled = new Set<string>();
  let timer: unknown = null;
  let pending: CanvasBuiltEvent | null = null;

  const cancelPending = (): void => {
    if (timer !== null) {
      cancel(timer);
      timer = null;
    }
    pending = null;
  };

  const onCanvasBuilt = (event: CanvasBuiltEvent): boolean => {
    if (!event || typeof event.runId !== "string" || !event.runId) return false;
    const created = event.createdNodeCount;
    if (typeof created !== "number" || !Number.isFinite(created) || created <= 0) {
      // Nothing was actually added to the canvas (updates only / text reply):
      // never auto-close, and leave the runId unconsumed.
      return false;
    }
    if (handled.has(event.runId)) return false;
    // Consume the runId immediately — even if the panel is closed right now,
    // so reopening Agent history / polling old runs for it never closes later.
    handled.add(event.runId);
    if (!opts.isPanelOpen()) return false;
    cancelPending();
    pending = { runId: event.runId, createdNodeCount: created };
    timer = schedule(() => {
      timer = null;
      const evt = pending;
      pending = null;
      if (!evt) return;
      if (!opts.isPanelOpen()) return; // closed / switched panel during the wait
      opts.onAutoClose(evt);
    }, delayMs);
    return true;
  };

  return {
    onCanvasBuilt,
    cancelPending,
    reset: () => {
      cancelPending();
      handled.clear();
    },
    hasHandled: (runId: string) => handled.has(runId),
    isPending: () => timer !== null,
  };
}

/** Light toast shown after the panel collapses. */
export function canvasBuiltToastText(createdNodeCount: number, autopilotRunning: boolean): string {
  const n = Math.max(
    0,
    Math.floor(Number.isFinite(createdNodeCount) ? createdNodeCount : 0),
  );
  return autopilotRunning
    ? `已搭好画布（${n} 个节点），正在全自动生成…`
    : `已搭好画布（${n} 个节点）`;
}
