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
  /**
   * v0.14.13: Android native CORS-free image download for Muse reference
   * attachments (any https image URL → base64). Result JSON
   * { ok, status, mime, base64, bytes, error? } arrives via
   * `window.__museFetchCallback(reqId, resultJson)`.
   */
  downloadRefImageAsync?: (reqId: string, url: string, optionsJson: string) => void;
  /** Windows Electron: same reference-image download, Promise JSON. */
  downloadRefImage?: (url: string, optionsJson: string) => string | Promise<string>;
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
  /** v0.13.6: open the login sheet tagged with the pool account id to update in place. */
  openMuseReloginForPool?: (accountId: string) => void;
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
  /** Save a UTF-8 text backup (JSON) to the device Downloads folder. */
  saveTextFile?: (fileName: string, content: string, mimeType: string) => void;
  /**
   * v0.14.12 客户端下载: start a direct in-app download of the Android APK
   * (kind="android") or the Windows installer (kind="windows") — no browser
   * navigation, no GitHub URL shown. Returns JSON { ok, kind, error? } sync on
   * Android; progress arrives via `window.__museClientDownloadProgress`.
   */
  downloadClientPackage?: (kind: string) => string | Promise<string>;
  /** Electron only: subscribe to client-download progress pushes (JSON string). */
  onClientDownloadProgress?: (cb: (payloadJson: string) => void) => void;
}

interface Window {
  MuseAndroid?: MuseNativeBridge;
  MuseDesktop?: MuseNativeBridge;
  __museAuthChanged?: () => void;
  /** Native WebSocket bridge -> JS event hook: (connId, type, payloadJson). */
  __museWsEvent?: (connId: string, eventType: string, payloadJson: string) => void;
  /** v0.9.6 pool login sheet finished with a brand-new account logged in. */
  __museAccountLoginDone?: (resultJson?: string) => void;
  /** v0.9.6 pool login sheet closed without logging in (native restored previous cookies). */
  __musePoolFreshLoginCancelled?: () => void;
  /** v0.13.6 in-place relogin sheet finished — updates the tagged pool account. */
  __museAccountReloginDone?: (resultJson?: string) => void;
  /** v0.13.6 in-place relogin sheet cancelled (native restored previous cookies). */
  __museAccountReloginCancelled?: (accountId?: string) => void;
  /** v0.9.9 async native HTTP bridge callback: (reqId, resultJson). */
  __museFetchCallback?: (reqId: string, resultJson: string) => void;
  /** v0.14.12 客户端下载 progress: JSON { kind, progress, status, message?, savedPath? }. */
  __museClientDownloadProgress?: (payloadJson: string) => void;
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
