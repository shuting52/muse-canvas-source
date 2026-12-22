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
}

interface Window {
  MuseAndroid?: MuseNativeBridge;
  MuseDesktop?: MuseNativeBridge;
  __museAuthChanged?: () => void;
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
