// v0.10.4: IndexedDB-backed media store for large generated files.
//
// Why: localStorage is ~5 MB per origin. A single 10 s MP4 arrives from Muse
// as a base64 `data:video/mp4;base64,…` URL (4–12 MB) and silently threw
// `QuotaExceededError` when jobs (`writeJobs`) or the canvas document
// (`localStore.ts`) tried to persist it — so a video Muse really rendered was
// often lost on save/reload.
//
// Now large media (> 512 KB) and all video / audio data URLs are written to
// IndexedDB (`muse-canvas-media-v1` → object store `blobs`) and replaced by a
// tiny `idb-media://<id>` reference string that fits comfortably in
// localStorage. The UI resolves references to `blob:` object URLs on demand
// (see `mediaView.tsx`).
//
// Backward compatible: existing `data:` / `http(s):` URLs pass through
// untouched. When IndexedDB is unavailable (Node/Bun unit tests, private
// browsing) every helper degrades gracefully to the original URL.

export const MEDIA_DB_NAME = "muse-canvas-media-v1";
export const MEDIA_STORE_NAME = "blobs";
export const MEDIA_URL_PREFIX = "idb-media://";
/** Anything longer than this many characters is kept out of localStorage. */
export const MEDIA_INLINE_MAX_CHARS = 512 * 1024;
/** Every video / audio data URL is kept in IndexedDB regardless of size. */
const AV_DATA_URL_RE = /^data:(video|audio)\//i;

export type MediaStoreAdapter = {
  put(id: string, blob: Blob): Promise<void>;
  get(id: string): Promise<Blob | null>;
  remove(id: string): Promise<void>;
};

let adapterOverride: MediaStoreAdapter | null = null;
let adapterPromise: Promise<MediaStoreAdapter | null> | null = null;

function createIdbAdapter(): Promise<MediaStoreAdapter | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined" || !indexedDB) {
        resolve(null);
        return;
      }
      const req = indexedDB.open(MEDIA_DB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(MEDIA_STORE_NAME)) {
            db.createObjectStore(MEDIA_STORE_NAME);
          }
        } catch {
          /* ignore */
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        resolve({
          put: (id, blob) =>
            new Promise<void>((res, rej) => {
              try {
                const tx = db.transaction(MEDIA_STORE_NAME, "readwrite");
                tx.objectStore(MEDIA_STORE_NAME).put(blob, id);
                tx.oncomplete = () => res();
                tx.onerror = () => rej(tx.error ?? new Error("IndexedDB 写入失败"));
                tx.onabort = () => rej(tx.error ?? new Error("IndexedDB 写入被中止"));
              } catch (e) {
                rej(e instanceof Error ? e : new Error(String(e)));
              }
            }),
          get: (id) =>
            new Promise<Blob | null>((res, rej) => {
              try {
                const tx = db.transaction(MEDIA_STORE_NAME, "readonly");
                const r = tx.objectStore(MEDIA_STORE_NAME).get(id);
                r.onsuccess = () => {
                  const value = r.result;
                  res(value instanceof Blob ? value : value ? (value as Blob) : null);
                };
                r.onerror = () => rej(r.error ?? new Error("IndexedDB 读取失败"));
              } catch (e) {
                rej(e instanceof Error ? e : new Error(String(e)));
              }
            }),
          remove: (id) =>
            new Promise<void>((res, rej) => {
              try {
                const tx = db.transaction(MEDIA_STORE_NAME, "readwrite");
                tx.objectStore(MEDIA_STORE_NAME).delete(id);
                tx.oncomplete = () => res();
                tx.onerror = () => rej(tx.error ?? new Error("IndexedDB 删除失败"));
              } catch (e) {
                rej(e instanceof Error ? e : new Error(String(e)));
              }
            }),
        });
      };
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function getAdapter(): Promise<MediaStoreAdapter | null> {
  if (adapterOverride) return Promise.resolve(adapterOverride);
  if (!adapterPromise) adapterPromise = createIdbAdapter();
  return adapterPromise;
}

export function isIdbMediaRef(url: unknown): url is string {
  return typeof url === "string" && url.startsWith(MEDIA_URL_PREFIX);
}

export function mediaIdFromRef(url: string): string {
  return url.startsWith(MEDIA_URL_PREFIX) ? url.slice(MEDIA_URL_PREFIX.length) : url;
}

/** True when this URL should live in IndexedDB instead of localStorage. */
export function shouldExternalizeMediaUrl(url: unknown): boolean {
  if (typeof url !== "string" || !url.startsWith("data:")) return false;
  if (url.length > MEDIA_INLINE_MAX_CHARS) return true;
  return AV_DATA_URL_RE.test(url);
}

/** Decode a base64 (or percent-encoded) data URL into a Blob. */
export function dataUrlToBlob(dataUrl: string): Blob | null {
  try {
    const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/i.exec(dataUrl);
    if (!match) return null;
    const mime = match[1] || "application/octet-stream";
    const body = match[3] ?? "";
    if (!match[2]) {
      const text = decodeURIComponent(body);
      return new Blob([text], { type: mime });
    }
    if (typeof atob !== "function") return null;
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i) & 0xff;
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

function newMediaId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `media-${Date.now().toString(36)}-${rand}`;
}

const externalizedByDataUrl = new Map<string, string>();

/**
 * Move a large data URL into IndexedDB and return a tiny `idb-media://…`
 * reference. Returns the original URL unchanged when it is small enough for
 * localStorage or when IndexedDB is unavailable / the write fails.
 */
export async function externalizeMediaUrl(
  url: string,
  opts?: { force?: boolean },
): Promise<string> {
  if (!url.startsWith("data:")) return url;
  if (!opts?.force && !shouldExternalizeMediaUrl(url)) return url;
  const already = externalizedByDataUrl.get(url);
  if (already) return already;
  const adapter = await getAdapter();
  if (!adapter) return url;
  const blob = dataUrlToBlob(url);
  if (!blob || blob.size === 0) return url;
  const id = newMediaId();
  try {
    await adapter.put(id, blob);
    const ref = `${MEDIA_URL_PREFIX}${id}`;
    if (externalizedByDataUrl.size >= 32) {
      const first = externalizedByDataUrl.keys().next().value;
      if (first) externalizedByDataUrl.delete(first);
    }
    externalizedByDataUrl.set(url, ref);
    return ref;
  } catch {
    return url;
  }
}

const objectUrlCache = new Map<string, string>();
const resolving = new Map<string, Promise<string>>();

/**
 * v0.14.14: immediately persist a local Blob/File (photo upload, paste, poster)
 * into IndexedDB and return its `idb-media://…` ref. The caller keeps the
 * `blob:` object URL only as an ephemeral runtime preview (cached in
 * `objectUrlCache` so `resolveMediaUrl(ref)` returns the same preview).
 *
 * Returns null when IndexedDB is unavailable / the write fails — caller falls
 * back to its existing path.
 */
export async function persistBlobToIdb(
  blob: Blob,
  opts?: { cacheBlobUrl?: string },
): Promise<{ ref: string; blobUrl: string } | null> {
  if (!blob || !(blob.size > 0)) return null;
  const adapter = await getAdapter();
  if (!adapter) return null;
  const id = newMediaId();
  try {
    await adapter.put(id, blob);
    const ref = `${MEDIA_URL_PREFIX}${id}`;
    let blobUrl = opts?.cacheBlobUrl ?? "";
    if (!blobUrl && typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      blobUrl = URL.createObjectURL(blob);
    }
    if (blobUrl) objectUrlCache.set(ref, blobUrl);
    return { ref, blobUrl };
  } catch {
    return null;
  }
}

/** Synchronous best-effort lookup (returns the input when not resolved yet). */
export function resolveMediaUrlSync(url: string): string {
  if (!isIdbMediaRef(url)) return url;
  return objectUrlCache.get(url) ?? url;
}

/** Resolve an `idb-media://…` reference to a playable `blob:` object URL. */
export async function resolveMediaUrl(url: string): Promise<string> {
  if (!isIdbMediaRef(url)) return url;
  const cached = objectUrlCache.get(url);
  if (cached) return cached;
  const existing = resolving.get(url);
  if (existing) return existing;
  const task = (async () => {
    const adapter = await getAdapter();
    if (!adapter) return url;
    const blob = await adapter.get(mediaIdFromRef(url));
    if (!blob) return url;
    if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      const objectUrl = URL.createObjectURL(blob);
      objectUrlCache.set(url, objectUrl);
      return objectUrl;
    }
    return url;
  })()
    .catch(() => url)
    .finally(() => {
      resolving.delete(url);
    });
  resolving.set(url, task);
  return task;
}

export async function deleteMediaRef(url: string): Promise<void> {
  if (!isIdbMediaRef(url)) return;
  const adapter = await getAdapter();
  if (!adapter) return;
  try {
    await adapter.remove(mediaIdFromRef(url));
  } catch {
    /* best effort */
  }
  const cached = objectUrlCache.get(url);
  if (cached) {
    try {
      URL.revokeObjectURL(cached);
    } catch {
      /* ignore */
    }
    objectUrlCache.delete(url);
  }
}

const NODE_MEDIA_FIELDS = ["mediaUrl", "posterUrl", "thumbUrl"] as const;

/**
 * Walk canvas nodes and move any large inline `data:` media into IndexedDB
 * (used right before saving the canvas so legacy oversized payloads shrink
 * into tiny references). Nodes without large inline media are returned as-is.
 */
export async function externalizeLargeMediaInNodes<N extends Record<string, any>>(
  nodes: N[],
): Promise<N[]> {
  let changedAny = false;
  const out: N[] = [];
  for (const node of nodes) {
    if (!node || typeof node !== "object") {
      out.push(node);
      continue;
    }
    let next: N | null = null;
    for (const field of NODE_MEDIA_FIELDS) {
      const value = node[field];
      if (typeof value === "string" && shouldExternalizeMediaUrl(value)) {
        const ref = await externalizeMediaUrl(value);
        if (ref !== value) {
          next = next ?? ({ ...node } as N);
          (next as Record<string, unknown>)[field] = ref;
        }
      }
    }
    if (Array.isArray(node.versions)) {
      let versionsChanged = false;
      const nextVersions: Array<Record<string, unknown>> = [];
      for (const version of node.versions as Array<Record<string, unknown>>) {
        if (!version || typeof version !== "object") {
          nextVersions.push(version);
          continue;
        }
        let vNext: Record<string, unknown> | null = null;
        for (const field of NODE_MEDIA_FIELDS) {
          const value = version[field];
          if (typeof value === "string" && shouldExternalizeMediaUrl(value)) {
            const ref = await externalizeMediaUrl(value);
            if (ref !== value) {
              vNext = vNext ?? { ...version };
              vNext[field] = ref;
              versionsChanged = true;
            }
          }
        }
        nextVersions.push(vNext ?? version);
      }
      if (versionsChanged) {
        next = next ?? ({ ...node } as N);
        (next as Record<string, unknown>).versions = nextVersions;
      }
    }
    if (next) changedAny = true;
    out.push(next ?? node);
  }
  return changedAny ? out : nodes;
}

export const __mediaStoreTestHooks = {
  /** Swap in a memory adapter (unit tests without a real IndexedDB). */
  setAdapter(adapter: MediaStoreAdapter | null): void {
    adapterOverride = adapter;
    adapterPromise = null;
  },
  resetCaches(): void {
    objectUrlCache.clear();
    resolving.clear();
    externalizedByDataUrl.clear();
  },
  objectUrlCacheSize(): number {
    return objectUrlCache.size;
  },
};
