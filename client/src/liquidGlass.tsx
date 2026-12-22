// Clean flat UI controls (v0.9.7 — Liquid Glass theme removed).
//
// This module used to implement the Liquid Glass segmented control, bottom
// tab bar and menu with sliding spring pills, pointer drag physics, rubber
// band stretch and specular rims. The user asked to cancel the LiquidGlass
// theme completely, so these components now render plain, crisp, flat DOM
// controls with the same public API:
//
//   • GlassSegmented / GlassSegmentedItem — flat white capsule, active item
//     gets a sky-blue pill (no sliding pill, no drag, no snap bounce).
//   • GlassTabBar / GlassTab — crisp white bottom tab bar, sky-blue active
//     pill (#E6F2FF / #0F7AF5). Taps switch tabs; no drag / wobble / bounce.
//   • GlassMenu family — flat rounded menu card with keyboard navigation and
//     outside-click close; no morph / slide highlight animation.
//
// Zero WebGL, zero workers, zero backdrop-filter, zero liquid-glass rims.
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
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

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

  // Keep the active segment visible inside a horizontal `.lg-chip-scroll`
  // strip (e.g. tapping a category at the right edge).
  const itemEls = useRef<Map<string, HTMLButtonElement>>(new Map());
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
  }, [activeKey]);

  return (
    <div
      className={`lg-glass lg-segmented${className ? ` ${className}` : ""}`}
      role={kind === "tabs" ? "tablist" : "radiogroup"}
      aria-label={rest["aria-label"]}
    >
      <div className="lg-track">
        {items.map((it) => {
          const key = String(it.props.value);
          const active = key === activeKey;
          return (
            <button
              key={key}
              ref={(el) => {
                if (el) itemEls.current.set(key, el);
                else itemEls.current.delete(key);
              }}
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

  return (
    <div
      className={`lg-glass lg-tabbar${className ? ` ${className}` : ""}`}
      role="tablist"
      aria-label={rest["aria-label"]}
    >
      <div className="lg-track">
        {tabs.map((t) => {
          const key = String(t.props.value);
          const active = key === activeKey;
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={(e) => {
                e.stopPropagation();
                if (!active) onValueChange?.(key);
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
   Same public API as before: GlassMenu, GlassMenuTrigger, GlassMenuPopup,
   GlassMenuItem, GlassMenuHeading, GlassMenuSeparator, GlassMenuActions.
   Flat rounded card, keyboard navigation, outside-click / Escape close. */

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
  radius = 20,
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
        setPlacement({ left, top, width: w, maxHeight, ready: true });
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
      setPlacement({ left, top, width: w, maxHeight: h, ready: true });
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
  tint: _tint,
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
