// Preload bridge for the bundled client page (contextIsolation on).
// Mirrors the Android `window.MuseAndroid` bridge so the same
// client/src/standalone/museClient.ts drives Muse.ai login, auto-detection
// and cookie-authenticated requests to the private Muse space on Windows.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("MuseDesktop", {
  getMuseAuthStatus: () => ipcRenderer.invoke("muse-auth-status"),
  setMuseAuthStatus: (json) => ipcRenderer.send("muse-set-auth-status", json),
  getMuseSpaceSlug: () => ipcRenderer.sendSync("muse-get-space-slug"),
  setMuseSpaceSlug: (slug) => ipcRenderer.send("muse-set-space-slug", slug),
  openMuseLogin: () => ipcRenderer.send("muse-open-login"),
  importMuseCredentials: (raw) => ipcRenderer.invoke("muse-import-credentials", raw),
  logoutMuse: () => ipcRenderer.invoke("muse-logout"),
  museFetch: (url, optionsJson) => ipcRenderer.invoke("muse-fetch", url, optionsJson),
  fetchWithCookie: (url, optionsJson) => ipcRenderer.invoke("muse-fetch-with-cookie", url, optionsJson),
  downloadRefImage: (url, optionsJson) => ipcRenderer.invoke("ref-image-download", url, optionsJson),
  licensePost: (url, bodyJson) => ipcRenderer.invoke("license-post", url, bodyJson),
  getLicenseMachine: () => ipcRenderer.invoke("license-machine"),
  // v0.14.12 客户端下载: in-app direct download (no browser, no repo URL in UI).
  downloadClientPackage: (kind) => ipcRenderer.invoke("client-download", kind),
  onClientDownloadProgress: (cb) => {
    if (typeof cb !== "function") return;
    const listener = (_event, payloadJson) => {
      try {
        cb(payloadJson);
      } catch {
        /* ignore callback errors */
      }
    };
    ipcRenderer.on("client-download-progress", listener);
    return () => ipcRenderer.removeListener("client-download-progress", listener);
  },
  onAuthChanged: (cb) => {
    if (typeof cb !== "function") return;
    const listener = (_event, status) => {
      try {
        cb(status);
      } catch {
        /* ignore callback errors */
      }
    };
    ipcRenderer.on("muse-auth-changed", listener);
    return () => ipcRenderer.removeListener("muse-auth-changed", listener);
  },
});
