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
   * v0.9.5 Android native AGSL Liquid Glass bottom tab bar (MainActivity,
   * NativeLiquidTabBar.kt). `hasNativeLiquidTabBar()` is true on Android
   * builds that draw the bottom tabs natively, so the DOM GlassTabBar is hidden.
   */
  hasNativeLiquidTabBar?: () => boolean;
  /** Show/hide the native bar (hidden inside modals, drawers, and by native IME). */
  setLiquidTabBarVisible?: (visible: boolean) => void;
  /** Selected tab index (0=home, 1=works, 2=skills, 3=me). */
  setLiquidTabBarSelected?: (index: number) => void;
  /** JSON array of { id, label } items for the native bar. */
  setLiquidTabBarItems?: (json: string) => void;
  /** Ask the native bar to re-capture the WebView pixels behind the glass. */
  notifyLiquidTabBarScroll?: () => void;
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
}

interface Window {
  MuseAndroid?: MuseNativeBridge;
  MuseDesktop?: MuseNativeBridge;
  __museAuthChanged?: () => void;
  /** Native WebSocket bridge -> JS event hook: (connId, type, payloadJson). */
  __museWsEvent?: (connId: string, eventType: string, payloadJson: string) => void;
  /** Native AGSL tab bar -> JS tab selection callback (home|works|skills|me). */
  __museSelectHomeTab?: (tabId: string) => void;
  /** v0.9.6 pool login sheet finished with a brand-new account logged in. */
  __museAccountLoginDone?: (resultJson?: string) => void;
  /** v0.9.6 pool login sheet closed without logging in (native restored previous cookies). */
  __musePoolFreshLoginCancelled?: () => void;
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
