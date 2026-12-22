// v0.9.9 — async callback bridge for Android @JavascriptInterface network calls.
//
// Android WebView's @JavascriptInterface runs on the JavaBridge thread while
// the page's JS execution BLOCKS synchronously until the method returns. Any
// network request performed inside such a method (OkHttp / HttpURLConnection)
// therefore freezes the whole WebView (taps, scrolling, tab switches) for the
// full duration of the request — on a slow VPN link this looked like a total
// app hang in v0.9.8.
//
// From v0.9.9 every native HTTP bridge method is fire-and-forget:
//   window.MuseAndroid.fetchWithCookieAsync(reqId, url, optionsJson)
//   window.MuseAndroid.museFetchAsync(reqId, url, optionsJson)
// The Kotlin side answers on its own background executor via
//   webView.post { webView.evaluateJavascript(
//     "window.__museFetchCallback && window.__museFetchCallback(reqId, resultJson)") }
// and this module turns that callback back into a Promise with a JS-side
// timeout so a missing reply can never hang a caller or the UI.

/** Hard default for one async bridge request (quota reads). */
export const NATIVE_ASYNC_BRIDGE_TIMEOUT_MS = 15000;
/** Upper bound for any async bridge request (direct-mode space actions). */
export const NATIVE_ASYNC_BRIDGE_MAX_TIMEOUT_MS = 185000;

type PendingCall = {
  resolve: (value: string | null) => void;
  timer: ReturnType<typeof setTimeout>;
};

const pendingCalls = new Map<string, PendingCall>();
let reqSeq = 0;
let defaultTimeoutMs = NATIVE_ASYNC_BRIDGE_TIMEOUT_MS;
let timeoutCapMs = NATIVE_ASYNC_BRIDGE_MAX_TIMEOUT_MS;

/** Test hook: shorten the JS-side timeout so timeout fallback tests stay fast. */
export function configureNativeAsyncBridgeTimeoutForTests(ms: number): void {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
    resetNativeAsyncBridgeTimeoutForTests();
    return;
  }
  defaultTimeoutMs = Math.max(10, ms);
  timeoutCapMs = Math.max(10, Math.min(ms, NATIVE_ASYNC_BRIDGE_MAX_TIMEOUT_MS));
}

/** Restore production timeouts (15s default / 185s max). */
export function resetNativeAsyncBridgeTimeoutForTests(): void {
  defaultTimeoutMs = NATIVE_ASYNC_BRIDGE_TIMEOUT_MS;
  timeoutCapMs = NATIVE_ASYNC_BRIDGE_MAX_TIMEOUT_MS;
}

function nextReqId(): string {
  reqSeq += 1;
  return `mc-${Date.now().toString(36)}-${reqSeq.toString(36)}-${Math.floor(Math.random() * 0xffffff)
    .toString(16)
    .padStart(6, "0")}`;
}

type CallbackWindow = Window & {
  __museFetchCallback?: (reqId: string, resultJson: string) => void;
};

function callbackWindow(): CallbackWindow | null {
  try {
    if (typeof window === "undefined") return null;
    return window as unknown as CallbackWindow;
  } catch {
    return null;
  }
}

/** Resolve one pending async bridge call from the native callback. */
export function resolveNativeAsyncCallback(reqId: unknown, resultJson: unknown): boolean {
  const id = String(reqId ?? "");
  const call = pendingCalls.get(id);
  if (!call) return false;
  pendingCalls.delete(id);
  try {
    clearTimeout(call.timer);
  } catch {
    /* ignore */
  }
  let raw = "";
  if (typeof resultJson === "string") raw = resultJson;
  else {
    try {
      raw = JSON.stringify(resultJson ?? null);
    } catch {
      raw = "";
    }
  }
  call.resolve(raw);
  return true;
}

/** Install `window.__museFetchCallback` (called by the Android bridge). */
export function installNativeAsyncBridgeCallback(): void {
  const w = callbackWindow();
  if (!w) return;
  if (typeof w.__museFetchCallback === "function") return;
  w.__museFetchCallback = (reqId: string, resultJson: string) => {
    resolveNativeAsyncCallback(reqId, resultJson);
  };
}

/** Number of bridge requests still waiting for a native reply (tests/debug). */
export function pendingNativeAsyncCount(): number {
  return pendingCalls.size;
}

/**
 * Fire one async bridge request and await its callback as a Promise.
 * Resolves `null` on timeout (or when `submit` throws); never rejects.
 */
export function callNativeAsyncBridge(
  submit: (reqId: string) => void,
  timeoutMs?: number,
): Promise<string | null> {
  installNativeAsyncBridgeCallback();
  const reqId = nextReqId();
  const requested =
    typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : defaultTimeoutMs;
  const ms = Math.max(10, Math.min(requested, timeoutCapMs));
  return new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => {
      if (!pendingCalls.has(reqId)) return;
      pendingCalls.delete(reqId);
      resolve(null);
    }, ms);
    pendingCalls.set(reqId, { resolve, timer });
    try {
      submit(reqId);
    } catch {
      const call = pendingCalls.get(reqId);
      if (call) {
        pendingCalls.delete(reqId);
        try {
          clearTimeout(call.timer);
        } catch {
          /* ignore */
        }
        resolve(null);
      }
    }
  });
}
