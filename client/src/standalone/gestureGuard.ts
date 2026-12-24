// v0.14.14 — pure canvas gesture guard helpers (touch / pinch / edge-gesture).
//
// Android WebView (vivo / FuntouchOS) can deliver a second finger while a
// single-finger pan/tap/long-press timer is still armed, and the system edge
// back-swipe can fire pointercancel mid-drag. These helpers centralise the
// decisions App.tsx makes so they are unit-testable:
//   - a second pointer ALWAYS cancels any single-finger tap/long-press/pan
//     state before the pinch snapshot starts;
//   - a node popup opens only on a clean single-finger tap (no drag, no pinch,
//     no remaining finger) — dragging the canvas or a node never opens it;
//   - a pinch releases only when fewer than two fingers remain, and its last
//     animation-frame viewport is flushed (never treated as a tap);
//   - the canvas surface keeps `touch-action: none` and its native touchmove
//     guard prevents default only for canvas/pinch gestures so system scroll and
//     edge gestures cannot fight the canvas drag.

export const DRAG_TAP_SLOP = 8;
/** A pinch needs exactly two fingers; a third finger is ignored. */
export const PINCH_POINTER_COUNT = 2;

export function isPinchStart(activePointerCount: number): boolean {
  return activePointerCount === PINCH_POINTER_COUNT;
}

export function isPinchEnd(remainingPointerCount: number): boolean {
  return remainingPointerCount < PINCH_POINTER_COUNT;
}

/**
 * A clean node tap:
 *   - it started as a single-node press (tapNodeId present)
 *   - the pointer never moved past the drag slop
 *   - no second finger ever joined (pinch did not replace the gesture)
 *   - no other pointer is still down on release
 */
export function isCleanNodeTap(input: {
  tapNodeId: string | null | undefined;
  moved: boolean;
  movedPx: number;
  remainingPointers: number;
  pinched?: boolean;
  slop?: number;
}): boolean {
  const slop = input.slop ?? DRAG_TAP_SLOP;
  if (!input.tapNodeId) return false;
  if (input.moved || input.pinched === true) return false;
  if (!Number.isFinite(input.movedPx) || input.movedPx > slop) return false;
  if (input.remainingPointers !== 0) return false;
  return true;
}

/** True when a pan that moved passed the slop must suppress the popup on release. */
export function panShouldSuppressPopup(moved: boolean, dx: number, dy: number, slop = DRAG_TAP_SLOP): boolean {
  return moved || Math.hypot(dx, dy) > slop;
}

/**
 * Native touchmove guard: preventDefault is only safe (and only needed) when
 * two or more fingers are on the canvas (pinch) or the canvas gesture is
 * active. Plain single-finger page scroll inside a panel stays untouched.
 */
export function shouldPreventCanvasTouchMove(input: {
  touchCount: number;
  gestureActive: boolean;
  targetInsideSurface: boolean;
}): boolean {
  if (!input.targetInsideSurface) return false;
  if (input.touchCount >= PINCH_POINTER_COUNT) return true;
  return input.gestureActive;
}

/**
 * Decide whether a pointercancel should abort silently (system edge-swipe /
 * browser takeover). It must never be treated as a drop or a tap, and a
 * cancelled pinch flushes its last coalesced frame.
 */
export function pointerCancelDecision(kind: string | undefined, remainingPointers: number): {
  silent: boolean;
  flushPinchFrame: boolean;
  suppressPopup: boolean;
} {
  const isPinch = kind === "pinch";
  return {
    silent: true,
    flushPinchFrame: isPinch && remainingPointers < PINCH_POINTER_COUNT,
    suppressPopup: true,
  };
}
