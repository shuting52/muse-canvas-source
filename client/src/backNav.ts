// v0.14.7 — layered Android hardware / gesture back navigation bridge.
//
// MainActivity registers an OnBackPressedCallback that calls
// `window.__museHandleBack()`. Views register their own handler while mounted
// (HomePage, CanvasWorkspace, nested cards such as MuseAccountPoolCard). The
// most recently mounted handler gets the first chance to close its top-most
// modal / drawer / menu / panel and return true → JS answers "handled".
// When no layer is open any more:
//   • CanvasWorkspace returns back to 首页 (handled);
//   • HomePage switches a non-Home tab back to 首页 (handled);
//   • on 首页 with nothing open nobody handles it → "root" → Android waits
//     for a second press within 2 seconds before leaving the app.
import { useEffect, useRef } from "react";

export type MuseBackResult = "handled" | "root";
export type MuseBackHandler = () => boolean;

const handlers: MuseBackHandler[] = [];

/** Register a back handler; returns an unregister function. */
export function registerMuseBackHandler(handler: MuseBackHandler): () => void {
  handlers.push(handler);
  return () => {
    const i = handlers.lastIndexOf(handler);
    if (i >= 0) handlers.splice(i, 1);
  };
}

/** Run the registered handlers top-most first; "handled" as soon as one closes a layer. */
export function handleMuseBack(): MuseBackResult {
  for (let i = handlers.length - 1; i >= 0; i -= 1) {
    const fn = handlers[i];
    if (!fn) continue;
    try {
      if (fn()) return "handled";
    } catch {
      /* a broken layer must never block the rest of the back chain */
    }
  }
  return "root";
}

/** Expose the bridge MainActivity calls via evaluateJavascript. */
export function installMuseBackBridge(): void {
  if (typeof window === "undefined") return;
  (window as unknown as { __museHandleBack?: () => MuseBackResult }).__museHandleBack =
    () => handleMuseBack();
}

/** React hook: registers the latest handler closure while the component is mounted. */
export function useMuseBackHandler(handler: MuseBackHandler): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => registerMuseBackHandler(() => ref.current()), []);
}
