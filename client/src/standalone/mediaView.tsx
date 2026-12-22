// v0.10.4: React glue for IndexedDB-backed media references
// (`idb-media://…` → `blob:` object URL). Keeps `mediaStore.ts` free of React
// so unit tests can import the store directly.
import {
  useEffect,
  useState,
  type AnchorHTMLAttributes,
  type AudioHTMLAttributes,
  type ImgHTMLAttributes,
  type VideoHTMLAttributes,
} from "react";
import { isIdbMediaRef, resolveMediaUrl, resolveMediaUrlSync } from "./mediaStore";

/**
 * Returns a directly renderable URL for `url`:
 *   - `data:` / `http(s):` / `blob:` pass through unchanged;
 *   - `idb-media://…` resolves asynchronously to a `blob:` object URL.
 */
export function useMediaSrc(url: string | null | undefined): string {
  const raw = typeof url === "string" ? url : "";
  const [resolved, setResolved] = useState<string>(() => resolveMediaUrlSync(raw));

  useEffect(() => {
    let alive = true;
    if (!raw) {
      setResolved("");
      return;
    }
    if (!isIdbMediaRef(raw)) {
      setResolved(raw);
      return;
    }
    const sync = resolveMediaUrlSync(raw);
    if (sync !== raw) {
      setResolved(sync);
      return;
    }
    setResolved(raw);
    void resolveMediaUrl(raw).then((next) => {
      if (alive && next) setResolved(next);
    });
    return () => {
      alive = false;
    };
  }, [raw]);

  return resolved;
}

/** `<img>` that transparently resolves IndexedDB media references. */
export function MediaImg({
  src,
  ...rest
}: ImgHTMLAttributes<HTMLImageElement> & { src?: string | null }) {
  const resolved = useMediaSrc(src);
  return <img {...rest} src={resolved || undefined} />;
}

/** `<audio>` that transparently resolves IndexedDB media references. */
export function MediaAudio({
  src,
  ...rest
}: AudioHTMLAttributes<HTMLAudioElement> & { src?: string | null }) {
  const resolved = useMediaSrc(src);
  return <audio {...rest} src={resolved || undefined} />;
}

/** `<video>` that transparently resolves IndexedDB media references. */
export function MediaVideo({
  src,
  poster,
  ...rest
}: VideoHTMLAttributes<HTMLVideoElement> & {
  src?: string | null;
  poster?: string | null;
}) {
  const resolved = useMediaSrc(src);
  const resolvedPoster = useMediaSrc(poster);
  return <video {...rest} src={resolved || undefined} poster={resolvedPoster || undefined} />;
}

/** `<a download>` that transparently resolves IndexedDB media references. */
export function MediaLink({
  href,
  ...rest
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href?: string | null }) {
  const resolved = useMediaSrc(href);
  return <a {...rest} href={resolved || undefined} />;
}
