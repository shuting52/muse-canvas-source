// Injected by client/build-standalone.mjs (Web / Windows / Android builds).
// Undefined in the Muse space build, so code checks via `typeof`.
declare const __MUSE_STANDALONE__: boolean | undefined;

// Android WebView JS bridge (MainActivity.addJavascriptInterface).
interface Window {
  MuseAndroid?: {
    checkUpdate?: () => void;
    getVersionName?: () => string;
    getVersionCode?: () => number;
  };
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
declare module "*.webp" {
  const src: string;
  export default src;
}
