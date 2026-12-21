// Pure CSS/SVG Liquid Glass controls (v0.8.1).
//
// Replaces @moerat/liquid-glass's WebGL2 <GlassScene> / <GlassTabBar> /
// <GlassSegmented> on the standalone app: those ran a WebGL2 worker loop
// that flickered/jittered inside Android WebView and made the mobile
// canvas bottom controls disappear completely. These components keep the
// same public API and the translucent frosted-glass look (specular rim,
// soft inner glow, smooth spring-sliding pill indicator) with plain
// DOM + CSS transforms only — zero WebGL, zero workers, zero flicker,
// and guaranteed visibility on every WebView.
//
// CSS lives in theme.css under the `lg-*` block.
import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";

type PillRect = { left: number; width: number; ready: boolean };

function useSlidingPill(activeKey: string | null, count: number) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const itemEls = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [rect, setRect] = useState<PillRect>({ left: 0, width: 0, ready: false });

  const registerItem = useCallback(
    (key: string) => (el: HTMLButtonElement | null) => {
      if (el) itemEls.current.set(key, el);
      else itemEls.current.delete(key);
    },
    [],
  );

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track || activeKey === null) {
      setRect((prev) => (prev.ready ? { left: prev.left, width: prev.width, ready: false } : prev));
      return;
    }
    const el = itemEls.current.get(activeKey);
    if (!el) return;
    // Button's offsetParent is the positioned `.lg-track`, so offsetLeft is
    // already relative to the track/pill origin.
    const nextLeft = el.offsetLeft;
    const nextWidth = el.offsetWidth;
    setRect((prev) =>
      prev.ready && Math.abs(prev.left - nextLeft) < 0.5 && Math.abs(prev.width - nextWidth) < 0.5
        ? prev
        : { left: nextLeft, width: nextWidth, ready: true },
    );
  }, [activeKey]);

  useLayoutEffect(() => {
    measure();
  }, [measure, count]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(track);
    itemEls.current.forEach((el) => ro.observe(el));
    window.addEventListener("resize", measure);
    // Web fonts can settle after first paint; measure once more shortly after.
    const timer = window.setTimeout(measure, 120);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
      window.clearTimeout(timer);
    };
  }, [measure, count]);

  const pillStyle: CSSProperties = {
    width: `${rect.width}px`,
    transform: `translateX(${rect.left}px)`,
    opacity: rect.ready ? 1 : 0,
  };

  return { trackRef, registerItem, pillStyle };
}

/* ---------------- GlassSegmented ---------------- */

type GlassSegmentedProps = {
  kind?: "radio" | "tabs";
  value: string | null;
  onValueChange?: (value: string) => void;
  "aria-label"?: string;
  className?: string;
  children?: ReactNode;
};

type ItemElementProps = { value: string; children?: ReactNode; disabled?: boolean };

export function GlassSegmented({
  kind = "radio",
  value,
  onValueChange,
  className,
  children,
  ...rest
}: GlassSegmentedProps) {
  const items = useMemo(() => {
    return Children.toArray(children).filter(
      (child): child is ReactElement<ItemElementProps> => isValidElement<ItemElementProps>(child),
    );
  }, [children]);
  const keys = items.map((it) => String(it.props.value));
  const activeKey = value !== null && keys.includes(String(value)) ? String(value) : null;
  const { trackRef, registerItem, pillStyle } = useSlidingPill(activeKey, items.length);

  return (
    <div
      className={`lg-glass lg-segmented ${className ?? ""}`}
      role={kind === "tabs" ? "tablist" : "radiogroup"}
      aria-label={rest["aria-label"]}
    >
      <div className="lg-track" ref={trackRef}>
        <span className="lg-pill" style={pillStyle} aria-hidden="true" />
        {items.map((it) => {
          const key = String(it.props.value);
          const active = key === activeKey;
          return (
            <button
              key={key}
              ref={registerItem(key)}
              type="button"
              role={kind === "tabs" ? "tab" : "radio"}
              aria-selected={kind === "tabs" ? active : undefined}
              aria-checked={kind === "tabs" ? undefined : active}
              disabled={Boolean(it.props.disabled)}
              onClick={(e) => {
                e.stopPropagation();
                if (!active) onValueChange?.(key);
              }}
              className={`lg-item lg-segment-item${active ? " lg-active" : ""}`}
            >
              {it.props.children}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function GlassSegmentedItem(_props: ItemElementProps) {
  return null;
}

/* ---------------- GlassTabBar ---------------- */

type GlassTabBarProps = {
  value: string | null;
  onValueChange?: (value: string) => void;
  "aria-label"?: string;
  className?: string;
  children?: ReactNode;
};

type TabElementProps = { value: string; icon?: ReactNode; label?: ReactNode; children?: ReactNode };

export function GlassTabBar({
  value,
  onValueChange,
  className,
  children,
  ...rest
}: GlassTabBarProps) {
  const tabs = useMemo(() => {
    return Children.toArray(children).filter(
      (child): child is ReactElement<TabElementProps> => isValidElement<TabElementProps>(child),
    );
  }, [children]);
  const keys = tabs.map((t) => String(t.props.value));
  const activeKey = value !== null && keys.includes(String(value)) ? String(value) : null;
  const { trackRef, registerItem, pillStyle } = useSlidingPill(activeKey, tabs.length);

  return (
    <div
      className={`lg-glass lg-tabbar ${className ?? ""}`}
      role="tablist"
      aria-label={rest["aria-label"]}
    >
      <div className="lg-track" ref={trackRef}>
        <span className="lg-pill" style={pillStyle} aria-hidden="true" />
        {tabs.map((t) => {
          const key = String(t.props.value);
          const active = key === activeKey;
          return (
            <button
              key={key}
              ref={registerItem(key)}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={(e) => {
                e.stopPropagation();
                onValueChange?.(key);
              }}
              className={`lg-item lg-tab-item${active ? " lg-active" : ""}`}
            >
              <span className="lg-tab-icon">{t.props.icon}</span>
              <span className="lg-tab-label">{t.props.label ?? t.props.children}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function GlassTab(_props: TabElementProps) {
  return null;
}
