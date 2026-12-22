// Injected by client/build-standalone.mjs (Web / Windows / Android builds).
// Undefined in the Muse space build, so code checks via `typeof`.
declare const __MUSE_STANDALONE__: boolean | undefined;

// Android WebView JS bridge (MainActivity.addJavascriptInterface) and
// Windows Electron preload bridge (preload.js). Both expose the same
// Muse.ai login/session API.
interface MuseNativeBridge {
  checkUpdate?: () => void;
  getVersionName?: () => string;
  getVersionCode?: () => number;
  /** JSON: { loggedIn, hasSessionCookies, authCookie, spaceAccess, spaceSlug, profile, updatedAt } (sync on Android, Promise on Electron) */
  getMuseAuthStatus?: () => string | Promise<string>;
  /** Persist the JS-verified status back into native prefs. */
  setMuseAuthStatus?: (json: string) => void;
  /** Configured Muse space slug (localStorage + native prefs stay in sync). */
  getMuseSpaceSlug?: () => string;
  setMuseSpaceSlug?: (slug: string) => void;
  /** Open the in-app Muse.ai login sheet (WebView / Electron window). */
  openMuseLogin?: () => void;
  /**
   * 「粘贴 Cookie / Token 绑定」: import a Cookie-Editor JSON array, a raw
   * Cookie header or a Bearer token into the native session.
   * returns JSON: { ok, kind, count, error? } (sync on Android, Promise on Electron)
   */
  importMuseCredentials?: (raw: string) => string | Promise<string>;
  /** Clear Muse.ai session cookies + saved profile. */
  logoutMuse?: () => void | Promise<void>;
  /**
   * Cookie-authenticated HTTP request to muse.ai (no CORS).
   * optionsJson: { method, headers, body, timeoutMs }
   * returns JSON: { ok, status, body, error? }
   */
  museFetch?: (url: string, optionsJson: string) => string | Promise<string>;
  /**
   * v0.9.9 Android: non-blocking museFetch. Returns immediately; the JSON
   * result is delivered on the UI thread via
   * `window.__museFetchCallback(reqId, resultJson)`. Never performs network
   * I/O on the JavaBridge thread.
   */
  museFetchAsync?: (reqId: string, url: string, optionsJson: string) => void;
  /**
   * v0.9.8: request muse.ai with an EXPLICIT per-account Cookie header (for
   * reading standby accounts' quota/name WITHOUT touching the active WebView
   * CookieManager session).
   * optionsJson: { method, headers, body, timeoutMs, cookieHeader, token }
   * returns JSON: { ok, status, body, finalUrl?, location?, error? }
   * On Android v0.9.8 this was synchronous and froze the WebView; it is now
   * only a fast error stub — use fetchWithCookieAsync instead.
   */
  fetchWithCookie?: (url: string, optionsJson: string) => string | Promise<string>;
  /**
   * v0.9.9: non-blocking per-account request. Returns immediately; the JSON
   * result is delivered via `window.__museFetchCallback(reqId, resultJson)`.
   */
  fetchWithCookieAsync?: (reqId: string, url: string, optionsJson: string) => void;
  /** Electron only: subscribe to auth-changed pushes from the main process. */
  onAuthChanged?: (cb: () => void) => void;
  /**
   * v0.9.0 Android native OkHttp WebSocket bridge (MainActivity wsOpen etc.).
   * Events arrive on `window.__museWsEvent(connId, eventType, payloadJson)`.
   */
  hasNativeWs?: () => boolean;
  wsOpen?: (connId: string, url: string, headersJson: string) => void;
  wsSendBinary?: (connId: string, base64Data: string) => void;
  wsSendText?: (connId: string, text: string) => void;
  wsClose?: (connId: string, code: number, reason: string) => void;
  /**
   * v0.9.6 multi-account Muse pool (Android MuseAccountPool.kt).
   * Snapshot JSON: { cookieHeader, token, loggedIn, hasSessionCookies, spaceAccess, spaceSlug, profile, updatedAt }.
   */
  getMuseAccountSnapshot?: () => string | Promise<string>;
  /** Clear muse.ai cookies, write the given account's cookies/token/profile and mark it active. */
  applyMuseAccount?: (json: string) => string | Promise<string>;
  /** Clear the current muse.ai session (no active pool account). */
  clearMuseAccount?: () => string | Promise<string>;
  /** Save current session as backup, clear cookies, open the login sheet in fresh-account mode. */
  openMuseLoginForPool?: () => void;
  /** Native Toast for user-facing notices (account failover etc.). */
  showToast?: (msg: string) => void;
  // ---- v0.11.0 Android background keep-alive ----
  updateKeepAlive?: (active: boolean, title: string, text: string) => void;
  isIgnoringBatteryOptimizations?: () => boolean;
  requestIgnoreBatteryOptimizations?: () => void;
  // ---- v0.11.0 card-key licensing ----
  /** JSON { machineId, machineLabel } (sync on Android, Promise on Windows). */
  getLicenseMachine?: () => string | Promise<string>;
  /** Android: non-blocking license POST; result via __museFetchCallback(reqId, resultJson). */
  licensePostAsync?: (reqId: string, url: string, bodyJson: string) => void;
  /** Windows Electron IPC: POST JSON to an allowed license host. */
  licensePost?: (url: string, bodyJson: string) => string | Promise<string>;
  // ---- v0.11.5 watermark-free downloader (Android MediaGalleryBridge) ----
  /** Fire-and-forget gallery save; result via `window.__museGalleryCallback(reqId, resultJson)`. */
  saveMediaToGalleryAsync?: (
    reqId: string,
    urlOrBase64: string,
    mimeType: string,
    fileName: string,
  ) => void;
  /** Read clipboard text once (user tap only) → JSON { ok, text, url }. */
  peekClipboardUrl?: () => string;
  // ---- v0.11.6 zero-config built-in share-link parsers (BuiltinMediaParser) ----
  /** True when the Android APK ships built-in platform parsers (always true on v0.11.6+). */
  hasBuiltinParser?: () => boolean;
  /**
   * Fire-and-forget built-in parse for a pasted share link (background OkHttp,
   * never blocks JS). Result arrives at `window.__museParseCallback(reqId, resultJson)`.
   */
  parseShareUrlAsync?: (reqId: string, url: string) => void;
  // ---- v0.12.0 native Compose + Backdrop 2.0.1 Liquid Glass Home ----
  /** True inside v0.12.0+ Android APK with the native Compose Home host. */
  hasNativeHome?: () => boolean;
  /** Push the lightweight JSON snapshot to the native Compose layer. */
  pushHomeSnapshot?: (json: string) => void;
  /** Save a UTF-8 text backup (JSON) to the device Downloads folder. */
  saveTextFile?: (fileName: string, content: string, mimeType: string) => void;
}

interface Window {
  MuseAndroid?: MuseNativeBridge;
  MuseDesktop?: MuseNativeBridge;
  /** v0.11.5 gallery save callback: (reqId, resultJson). */
  __museGalleryCallback?: (reqId: string, resultJson: string) => void;
  /** v0.11.6 built-in parser callback: (reqId, resultJson). */
  __museParseCallback?: (reqId: string, resultJson: string) => void;
  __museAuthChanged?: () => void;
  /** Native WebSocket bridge -> JS event hook: (connId, type, payloadJson). */
  __museWsEvent?: (connId: string, eventType: string, payloadJson: string) => void;
  /** v0.9.6 pool login sheet finished with a brand-new account logged in. */
  __museAccountLoginDone?: (resultJson?: string) => void;
  /** v0.9.6 pool login sheet closed without logging in (native restored previous cookies). */
  __musePoolFreshLoginCancelled?: () => void;
  /** v0.9.9 async native HTTP bridge callback: (reqId, resultJson). */
  __museFetchCallback?: (reqId: string, resultJson: string) => void;
  /** v0.12.0 native Compose Home action dispatcher: (actionJson). */
  __museNativeHomeAction?: (actionJson: string) => void;
}

declare module "*.css";
declare module "*.jpg" {
  const src: string;
  export default src;
}
declare module "*.png" {
  const src: string;
  export default src;
}
declare module "*.mp4" {
  const src: string;
  export default src;
}
declare module "*.webm" {
  const src: string;
  export default src;
}
declare module "*.webp" {
  const src: string;
  export default src;
}
