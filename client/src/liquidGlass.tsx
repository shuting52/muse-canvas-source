// Pure CSS/SVG Liquid Glass controls (v0.8.6 — used by the Home Page and the
// infinite canvas again).
//
// The @moerat/liquid-glass WebGL2 <GlassScene> / OffscreenCanvas worker loop
// glitched inside Android WebView: solid white boxes over media, flickering
// tab bar and vanished labels (v0.8.5). These components keep the same public
// API and a glassy look (specular rim, soft inner glow, spring-sliding pill
// indicator, pointer drag-to-switch + rubber-band stretch) with plain
// DOM + CSS transforms only — zero WebGL, zero workers, zero flicker, and
// guaranteed visibility on every WebView.
//
// The bottom GlassTabBar is a crystal-clear transparent capsule: NO frosted
// backdrop blur, just a light clear tint and specular rim, with all icons and
// labels painted above the sliding pill. GlassSegmented keeps every Chinese
// category label on a single horizontal line (nowrap, max-content track that
// scrolls inside .lg-chip-scroll).
//
// CSS lives in theme.css under the `lg-*` block.
import {
  Children,
  createContext,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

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

  return { trackRef, registerItem, pillStyle, itemEls };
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
  const { trackRef, registerItem, pillStyle, itemEls } = useSlidingPill(activeKey, items.length);

  // Keep the active segment visible inside a horizontal `.lg-chip-scroll`
  // strip (e.g. tapping a category at the right edge). The pill itself lives
  // inside the track, so it scrolls with the items and stays measured.
  useEffect(() => {
    if (activeKey === null) return;
    const el = itemEls.current.get(activeKey);
    const scroller = el?.closest(".lg-chip-scroll") as HTMLElement | null;
    if (!el || !scroller) return;
    const er = el.getBoundingClientRect();
    const sr = scroller.getBoundingClientRect();
    const pad = 12;
    if (er.left < sr.left + pad) {
      scroller.scrollTo({ left: scroller.scrollLeft + (er.left - sr.left) - pad, behavior: "smooth" });
    } else if (er.right > sr.right - pad) {
      scroller.scrollTo({ left: scroller.scrollLeft + (er.right - sr.right) + pad, behavior: "smooth" });
    }
  }, [activeKey, itemEls]);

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
              <span className="lg-segment-label">{it.props.children}</span>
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

type TabItemRect = { key: string; left: number; width: number; center: number };
type TabDragState = {
  pointerId: number;
  startX: number;
  lastX: number;
  moved: boolean;
  hoverKey: string | null;
  items: TabItemRect[];
  trackRect: DOMRect;
  barRect: DOMRect | null;
};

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
  const { trackRef, registerItem, pillStyle, itemEls } = useSlidingPill(activeKey, tabs.length);
  const barRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<TabDragState | null>(null);
  const suppressClickRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [dragPill, setDragPill] = useState<CSSProperties | null>(null);
  const [barStyle, setBarStyle] = useState<CSSProperties>({});

  const getItemRects = (): TabItemRect[] => {
    const out: TabItemRect[] = [];
    for (const key of keys) {
      const el = itemEls.current.get(key);
      if (!el) continue;
      out.push({
        key,
        left: el.offsetLeft,
        width: el.offsetWidth,
        center: el.offsetLeft + el.offsetWidth / 2,
      });
    }
    return out;
  };

  // Interpolate the lifted lens pill between tab centers and compute the
  // edge rubber-band stretch when the finger is pulled past either end.
  const solveDrag = (drag: TabDragState, clientX: number) => {
    const items = drag.items;
    if (items.length === 0) return null;
    const first = items[0]!;
    const lastItem = items[items.length - 1]!;
    const x = clientX - drag.trackRect.left;
    let left: number;
    let width: number;
    if (x <= first.center) {
      left = first.left;
      width = first.width;
    } else if (x >= lastItem.center) {
      left = lastItem.left;
      width = lastItem.width;
    } else {
      let i = 0;
      while (i < items.length - 2 && x > items[i + 1]!.center) i += 1;
      const a = items[i]!;
      const b = items[i + 1]!;
      const t = Math.max(0, Math.min(1, (x - a.center) / Math.max(1, b.center - a.center)));
      left = a.left + (b.left - a.left) * t;
      width = a.width + (b.width - a.width) * t;
    }
    let nearest = first;
    let best = Infinity;
    for (const it of items) {
      const d = Math.abs(x - it.center);
      if (d < best) {
        best = d;
        nearest = it;
      }
    }
    let edge: { shift: number; scaleX: number; origin: string } | null = null;
    if (drag.barRect) {
      if (clientX < drag.barRect.left) {
        const d = Math.min(48, drag.barRect.left - clientX);
        edge = { shift: -d * 0.16, scaleX: 1 + (d / 48) * 0.06, origin: "right center" };
      } else if (clientX > drag.barRect.right) {
        const d = Math.min(48, clientX - drag.barRect.right);
        edge = { shift: d * 0.16, scaleX: 1 + (d / 48) * 0.06, origin: "left center" };
      }
    }
    return { left, width, nearestKey: nearest.key, edge };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const track = trackRef.current;
    const bar = barRef.current;
    if (!track || !bar) return;
    const items = getItemRects();
    if (items.length === 0) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      lastX: e.clientX,
      moved: false,
      hoverKey: activeKey,
      items,
      trackRect: track.getBoundingClientRect(),
      barRect: bar.getBoundingClientRect(),
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointer capture unavailable */
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (!drag.moved && Math.abs(e.clientX - drag.startX) < 5) return;
    drag.moved = true;
    drag.lastX = e.clientX;
    if (!dragging) setDragging(true);
    const solved = solveDrag(drag, e.clientX);
    if (!solved) return;
    drag.hoverKey = solved.nearestKey;
    const lift = solved.edge ? -3 : -1.5;
    setDragPill({
      width: `${solved.width}px`,
      transform: `translate3d(${solved.left}px, ${lift}px, 0) scaleY(${solved.edge ? 1.06 : 1.03})`,
      opacity: 1,
    });
    setBarStyle(
      solved.edge
        ? {
            transform: `translateX(${solved.edge.shift}px) scaleX(${solved.edge.scaleX})`,
            transformOrigin: solved.edge.origin,
          }
        : { transform: "none" },
    );
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (drag.moved) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 90);
      const solved = solveDrag({ ...drag, barRect: null }, e.clientX);
      const key = solved?.nearestKey ?? drag.hoverKey ?? activeKey;
      if (key && key !== value) onValueChange?.(key);
    }
    setDragging(false);
    setDragPill(null);
    setBarStyle({});
  };

  return (
    <div
      ref={barRef}
      className={`lg-glass lg-tabbar${dragging ? " lg-dragging" : ""}${className ? ` ${className}` : ""}`}
      role="tablist"
      aria-label={rest["aria-label"]}
      style={barStyle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
    >
      <div className="lg-track" ref={trackRef}>
        <span
          className={`lg-pill${dragging ? " lg-pill-dragging" : ""}`}
          style={dragPill ?? pillStyle}
          aria-hidden="true"
        />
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
                if (suppressClickRef.current) return;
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

/* ---------------- GlassMenu ----------------
   Matches @moerat/liquid-glass/react's Menu API (GlassMenu, GlassMenuTrigger,
   GlassMenuPopup, GlassMenuItem, GlassMenuHeading, GlassMenuSeparator,
   GlassMenuActions) with pure CSS: frosted translucent panel, luminous rim,
   spring morph from the trigger, checked / current pills, destructive rows and
   keyboard navigation. Zero WebGL, zero workers, zero flicker. */

type GlassMenuContextValue = {
  open: boolean;
  setOpen: (next: boolean) => void;
  triggerRef: { current: HTMLElement | null };
  contentId: string;
};

const GlassMenuContext = createContext<GlassMenuContextValue | null>(null);

export type GlassMenuProps = {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
};

export function GlassMenu({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  children,
}: GlassMenuProps) {
  const [uncontrolled, setUncontrolled] = useState(defaultOpen);
  const open = openProp ?? uncontrolled;
  // Keep callbacks in refs so `setOpen` (and therefore the context value)
  // stays referentially stable while the menu is open; otherwise inline
  // onOpenChange callbacks would re-run the popup placement effect on every
  // render and could loop.
  const openPropRef = useRef(openProp);
  openPropRef.current = openProp;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const setOpen = useCallback((next: boolean) => {
    if (openPropRef.current === undefined) setUncontrolled(next);
    onOpenChangeRef.current?.(next);
  }, []);
  const triggerRef = useRef<HTMLElement | null>(null);
  const contentId = useId();
  const value = useMemo<GlassMenuContextValue>(
    () => ({ open, setOpen, triggerRef, contentId }),
    [open, setOpen, contentId],
  );
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus?.();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);
  return <GlassMenuContext.Provider value={value}>{children}</GlassMenuContext.Provider>;
}

export type GlassMenuTriggerProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "type" | "children"
> & {
  children?: ReactNode;
};

export function GlassMenuTrigger({
  className,
  children,
  disabled,
  onClick,
  ...rest
}: GlassMenuTriggerProps) {
  const ctx = useContext(GlassMenuContext);
  if (!ctx) return null;
  return (
    <button
      {...rest}
      ref={(el) => {
        ctx.triggerRef.current = el;
      }}
      type="button"
      aria-haspopup="menu"
      aria-expanded={ctx.open}
      aria-controls={ctx.open ? ctx.contentId : undefined}
      disabled={disabled}
      onClick={(e) => {
        onClick?.(e);
        if (!disabled) ctx.setOpen(!ctx.open);
      }}
      className={className ?? "glass"}
    >
      {children}
    </button>
  );
}

export type GlassMenuPopupProps = {
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  offset?: number;
  alignOffset?: number;
  container?: HTMLElement | null;
  material?: "regular" | "clear";
  tint?: string | null;
  appearance?: "light" | "dark";
  radius?: number;
  maxHeight?: number;
  width?: number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  "aria-label"?: string;
};

type PopupPlacement = {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  origin: string;
  ready: boolean;
};

export function GlassMenuPopup({
  side = "bottom",
  align = "start",
  offset = 0,
  alignOffset = 0,
  container,
  material = "regular",
  tint,
  appearance,
  radius = 32,
  maxHeight = 532,
  width,
  className,
  style,
  children,
  ...rest
}: GlassMenuPopupProps) {
  const ctx = useContext(GlassMenuContext);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const [placement, setPlacement] = useState<PopupPlacement>({
    left: 0,
    top: 0,
    width: width ?? 256,
    maxHeight,
    origin: "top right",
    ready: false,
  });
  const open = Boolean(ctx?.open);

  useLayoutEffect(() => {
    if (!open || !ctx) return;
    const place = () => {
      const trigger = ctx.triggerRef.current;
      const panel = popupRef.current;
      if (!trigger || !panel) return;
      const r = trigger.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gap = 8;
      const cssWidth = parseFloat(getComputedStyle(panel).getPropertyValue("--lg-menu-width"));
      const desired = width ?? (Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : 256);
      const w = Math.min(Math.max(desired, 200), Math.max(200, vw - gap * 2));
      const naturalH = Math.min(maxHeight, panel.scrollHeight || 260);
      let actualSide = side;
      let left: number;
      let top: number;
      let origin: string;
      if (side === "left" || side === "right") {
        const spaceRight = vw - r.right - offset - gap;
        const spaceLeft = r.left - offset - gap;
        if (side === "right" && w > spaceRight && spaceLeft > spaceRight) actualSide = "left";
        else if (side === "left" && w > spaceLeft && spaceRight > spaceLeft) actualSide = "right";
        left = actualSide === "right" ? r.right + offset : r.left - offset - w;
        left = Math.min(Math.max(left, gap), Math.max(gap, vw - w - gap));
        const rawTop =
          align === "start"
            ? r.top + alignOffset
            : align === "end"
              ? r.bottom - naturalH - alignOffset
              : r.top + r.height / 2 - naturalH / 2;
        top = Math.min(Math.max(rawTop, gap), Math.max(gap, vh - naturalH - gap));
        origin = actualSide === "right" ? "0% 50%" : "100% 50%";
        setPlacement({ left, top, width: w, maxHeight, origin, ready: true });
        return;
      }
      const below = vh - r.bottom - offset - gap;
      const above = r.top - offset - gap;
      if (side === "bottom" && naturalH > below && above > below) actualSide = "top";
      else if (side === "top" && naturalH > above && below > above) actualSide = "bottom";
      const avail = Math.max(120, actualSide === "bottom" ? below : above);
      const h = Math.min(maxHeight, avail);
      const shownH = Math.min(h, naturalH);
      if (align === "start") left = r.left + alignOffset;
      else if (align === "end") left = r.right - w - alignOffset;
      else left = r.left + r.width / 2 - w / 2;
      left = Math.min(Math.max(left, gap), Math.max(gap, vw - w - gap));
      top = actualSide === "bottom" ? r.bottom + offset : r.top - offset - shownH;
      top = Math.min(Math.max(top, gap), Math.max(gap, vh - shownH - gap));
      const originX = Math.min(Math.max(r.left + r.width / 2 - left, 16), w - 16);
      const originY = actualSide === "bottom" ? 0 : shownH;
      origin = `${originX}px ${originY}px`;
      setPlacement({ left, top, width: w, maxHeight: h, origin, ready: true });
    };
    place();
    const timer = window.setTimeout(place, 40);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, ctx, side, align, offset, alignOffset, maxHeight, width]);

  useEffect(() => {
    if (!open || !ctx) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      const panel = popupRef.current;
      const trigger = ctx.triggerRef.current;
      if (panel?.contains(target)) return;
      if (trigger?.contains(target)) return;
      ctx.setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    const focusTimer = window.setTimeout(() => popupRef.current?.focus({ preventScroll: true }), 20);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.clearTimeout(focusTimer);
    };
  }, [open, ctx]);

  if (!open || !ctx) return null;

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const panel = popupRef.current;
      if (!panel) return;
      const items = Array.from(
        panel.querySelectorAll<HTMLElement>(
          '[role="menuitem"]:not([aria-disabled="true"]), [role="menuitemradio"]:not([aria-disabled="true"]), [role="menuitemcheckbox"]:not([aria-disabled="true"])',
        ),
      );
      if (items.length === 0) return;
      e.preventDefault();
      const idx = items.indexOf(document.activeElement as HTMLElement);
      const next =
        e.key === "ArrowDown"
          ? (idx + 1) % items.length
          : (idx - 1 + items.length) % items.length;
      items[next]?.focus();
    }
  };

  return createPortal(
    <div
      {...rest}
      ref={popupRef}
      id={ctx.contentId}
      role="menu"
      tabIndex={-1}
      data-material={material}
      data-appearance={appearance ?? "dark"}
      onKeyDown={onKeyDown}
      className={`lg-menu-popup${material === "clear" ? " lg-menu-clear" : ""}${className ? ` ${className}` : ""}`}
      style={{
        position: "fixed",
        left: `${placement.left}px`,
        top: `${placement.top}px`,
        width: `${placement.width}px`,
        maxHeight: `${placement.maxHeight}px`,
        borderRadius: `${radius}px`,
        backgroundColor: tint ?? undefined,
        opacity: placement.ready ? 1 : 0,
        ...style,
        ...(({ ["--lg-menu-origin"]: placement.origin }) as CSSProperties),
      }}
    >
      {children}
    </div>,
    container ?? document.body,
  );
}

export type GlassMenuItemProps = {
  onSelect?: (event: { preventDefault: () => void }) => void;
  closeOnSelect?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  subtitle?: ReactNode;
  destructive?: boolean;
  detail?: ReactNode;
  role?: "menuitem" | "menuitemradio" | "menuitemcheckbox";
  checked?: boolean;
  current?: boolean;
  tint?: string | null;
  label?: string;
  className?: string;
  children?: ReactNode;
};

function MenuCheckGlyph() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function GlassMenuItem({
  onSelect,
  closeOnSelect = true,
  disabled = false,
  icon,
  subtitle,
  destructive = false,
  detail,
  role = "menuitem",
  checked,
  current = false,
  tint,
  label,
  className,
  children,
}: GlassMenuItemProps) {
  const ctx = useContext(GlassMenuContext);
  const select = () => {
    if (disabled) return;
    let prevented = false;
    onSelect?.({ preventDefault: () => { prevented = true; } });
    if (closeOnSelect && !prevented) ctx?.setOpen(false);
  };
  const showCheck = (role === "menuitemradio" || role === "menuitemcheckbox") && checked;
  return (
    <div
      role={role}
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      aria-checked={role === "menuitem" ? undefined : Boolean(checked)}
      aria-current={current ? "page" : undefined}
      data-label={label}
      onClick={select}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select();
        }
      }}
      className={`lg-menu-item${destructive ? " lg-menu-destructive" : ""}${current ? " lg-menu-current" : ""}${checked ? " lg-menu-checked" : ""}${disabled ? " lg-menu-disabled" : ""}${className ? ` ${className}` : ""}`}
      style={tint ? ({ ["--lg-menu-item-tint"]: tint } as CSSProperties) : undefined}
    >
      <span className="lg-menu-item-icon" aria-hidden="true">
        {showCheck ? <MenuCheckGlyph /> : icon}
      </span>
      <span className="lg-menu-item-body">
        <span className="lg-menu-item-label">{children}</span>
        {subtitle ? <span className="lg-menu-item-subtitle">{subtitle}</span> : null}
      </span>
      {detail ? <span className="lg-menu-item-detail">{detail}</span> : null}
    </div>
  );
}

export function GlassMenuHeading({
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`lg-menu-heading${className ? ` ${className}` : ""}`} {...rest}>
      {children}
    </div>
  );
}

export function GlassMenuSeparator({
  className,
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      role="separator"
      className={`lg-menu-separator${className ? ` ${className}` : ""}`}
      {...rest}
    />
  );
}

export function GlassMenuActions({
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`lg-menu-actions${className ? ` ${className}` : ""}`} {...rest}>
      {children}
    </div>
  );
}
