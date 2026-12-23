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
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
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
  "data-liquid-glass"?: string;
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
  const keysKey = keys.join("|");
  const activeKey = value !== null && keys.includes(String(value)) ? String(value) : null;

  // v0.14.1: ONE real sliding glass lens pill rendered behind the active
  // segment with an elastic translate3d spring (instead of toggling a static
  // background class on the active button).
  const trackRef = useRef<HTMLDivElement | null>(null);
  const itemEls = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [lens, setLens] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const place = () => {
      if (!activeKey) {
        setLens(null);
        return;
      }
      const el = itemEls.current.get(activeKey);
      if (!el) {
        setLens(null);
        return;
      }
      const x = el.offsetLeft;
      const w = el.offsetWidth;
      setLens((prev) => (prev && prev.x === x && prev.w === w ? prev : { x, w }));
    };
    place();
    const track = trackRef.current;
    let ro: ResizeObserver | undefined;
    if (track && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(place);
      ro.observe(track);
    }
    window.addEventListener("resize", place);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", place);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, keysKey]);

  // Keep the active segment visible inside a horizontal `.lg-chip-scroll`
  // strip (e.g. tapping a category at the right edge).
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
      className={`lg-glass lg-segmented has-lens${className ? ` ${className}` : ""}`}
      role={kind === "tabs" ? "tablist" : "radiogroup"}
      aria-label={rest["aria-label"]}
      data-liquid-glass={rest["data-liquid-glass"]}
    >
      <div className="lg-track" ref={trackRef}>
        <span
          aria-hidden="true"
          className={`lg-lens lg-lens-seg${lens ? " is-ready" : ""}`}
          style={lens ? { transform: `translate3d(${lens.x}px, 0, 0)`, width: `${lens.w}px` } : undefined}
        />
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

/* ---------------- GlassTabBar + GlassLens ----------------
   v0.14.8 — liquidglass.onemorethink.dev/docs/tabs interaction & motion
   rebuilt in pure React pointer physics + CSS (zero WebGL2):

   • Resting (data-glass-moving="false"): the active tab wears a soft
     translucent frosted highlight (rgba(255,255,255,0.56), 1px
     rgba(255,255,255,0.68) rim) inside the frosted capsule track.
   • Press / drag / travel (data-glass-moving="true"): that highlight hides
     (opacity 0) and the floating crystal GlassLens (data-glass-traveling)
     lifts up (scale 1.08 × 1.04) and follows the finger via translate3d with
     subtle velocity stretch (scaleX up to 1.12) and a press-point radial
     light bloom.
   • On release the lens springs onto the target tab (cubic-bezier(0.32,
     1.24, 0.42, 1) = TAB_LENS_SPRING), pauses briefly, then settles back
     into the flat resting pill.

   Keyboard / ARIA: role="tablist" + role="tab" (roving tabIndex), Left/Right/
   Home/End move the selection through the same lens travel, Enter/Space click
   the focused tab. prefers-reduced-motion jumps instantly with no lens. */

type GlassTabBarProps = {
  value: string | null;
  onValueChange?: (value: string) => void;
  "aria-label"?: string;
  "data-liquid-glass"?: string;
  className?: string;
  children?: ReactNode;
};

type TabElementProps = { value: string; icon?: ReactNode; label?: ReactNode; children?: ReactNode };

/** Exact elastic spring for the travelling GlassLens. */
export const TAB_LENS_SPRING = "cubic-bezier(0.32, 1.24, 0.42, 1)";

/** v0.14.8 GlassTabs + GlassLens motion constants (exported for tests). */
export const TAB_LENS_MOTION = {
  travelMs: 420,
  settlePauseMs: 140,
  pressScaleX: 1.08,
  pressScaleY: 1.04,
  maxStretchX: 1.12,
  dragThresholdPx: 6,
  /** finger velocity (px/ms) → extra scaleX, capped at maxStretchX */
  stretchPerVelocity: 0.02,
  spring: TAB_LENS_SPRING,
} as const;

type TabDragState = {
  pointerId: number;
  key: string | null;
  startX: number;
  startY: number;
  dragging: boolean;
  lastX: number;
  lastT: number;
  vx: number;
  preview: string | null;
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
  const keysKey = keys.join("|");
  const activeKey = value !== null && keys.includes(String(value)) ? String(value) : null;

  const barRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lensRef = useRef<HTMLSpanElement | null>(null);
  const itemEls = useRef<Map<string, HTMLButtonElement>>(new Map());
  const geomRef = useRef<{ w: number } | null>(null);
  const dragRef = useRef<TabDragState | null>(null);

  // Moving = the GlassLens is out (press · drag · spring travel · settle pause).
  // Traveling = the lens is springing/settling rather than following a finger.
  const [moving, setMoving] = useState(false);
  const movingRef = useRef(false);
  const [traveling, setTraveling] = useState(false);
  const travelingRef = useRef(false);
  const [dragKey, setDragKey] = useState<string | null>(null);
  const dragKeyRef = useRef<string | null>(null);

  const settleTimer = useRef<number | null>(null);
  const tapTimer = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const activeKeyRef = useRef<string | null>(activeKey);
  activeKeyRef.current = activeKey;
  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;
  const reduceMotionRef = useRef(false);

  const applyMoving = useCallback((next: boolean) => {
    movingRef.current = next;
    setMoving(next);
  }, []);
  const applyTraveling = useCallback((next: boolean) => {
    travelingRef.current = next;
    setTraveling(next);
  }, []);
  const applyDragKey = useCallback((next: string | null) => {
    dragKeyRef.current = next;
    setDragKey(next);
  }, []);

  const clearTimers = useCallback(() => {
    if (settleTimer.current !== null) {
      window.clearTimeout(settleTimer.current);
      settleTimer.current = null;
    }
    if (tapTimer.current !== null) {
      window.clearTimeout(tapTimer.current);
      tapTimer.current = null;
    }
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    reduceMotionRef.current = mq.matches;
    const onChange = () => {
      reduceMotionRef.current = mq.matches;
    };
    try {
      mq.addEventListener("change", onChange);
    } catch {
      /* older WebView: reduced-motion is read once at mount */
    }
    return () => {
      try {
        mq.removeEventListener("change", onChange);
      } catch {
        /* ignore */
      }
    };
  }, []);

  const setLensVars = useCallback((x: number, sx: number, sy: number) => {
    const lensEl = lensRef.current;
    if (!lensEl) return;
    lensEl.style.setProperty("--lens-x", `${x}px`);
    lensEl.style.setProperty("--lens-sx", sx.toFixed(3));
    lensEl.style.setProperty("--lens-sy", sy.toFixed(3));
  }, []);

  const placeLensOnKey = useCallback(
    (key: string | null, sx = TAB_LENS_MOTION.pressScaleX, sy = TAB_LENS_MOTION.pressScaleY) => {
      const track = trackRef.current;
      const lensEl = lensRef.current;
      if (!track || !lensEl) return;
      const el = key ? itemEls.current.get(key) : undefined;
      if (!el) return;
      const w = el.offsetWidth;
      geomRef.current = { w };
      lensEl.style.width = `${w}px`;
      const maxX = Math.max(0, track.offsetWidth - w);
      const x = Math.max(0, Math.min(maxX, el.offsetLeft));
      setLensVars(x, sx, sy);
    },
    [setLensVars],
  );

  // While resting, keep the hidden lens parked on the active tab so the next
  // press / keyboard travel starts from the right spot.
  useLayoutEffect(() => {
    if (dragRef.current?.dragging) return;
    if (!movingRef.current) placeLensOnKey(activeKey);
    const track = trackRef.current;
    const onResize = () => {
      if (!movingRef.current) placeLensOnKey(activeKeyRef.current);
    };
    let ro: ResizeObserver | undefined;
    if (track && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(onResize);
      ro.observe(track);
    }
    window.addEventListener("resize", onResize);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [activeKey, keysKey, placeLensOnKey]);

  const scheduleSettle = useCallback(
    (delayMs: number) => {
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(() => {
        settleTimer.current = null;
        const lensEl = lensRef.current;
        if (lensEl) lensEl.classList.remove("is-traveling");
        applyTraveling(false);
        applyMoving(false);
        applyDragKey(null);
      }, delayMs);
    },
    [applyDragKey, applyMoving, applyTraveling],
  );

  const beginTravel = useCallback(
    (targetKey: string | null, activate: boolean) => {
      clearTimers();
      if (!targetKey) return;
      applyDragKey(null);
      applyMoving(true);
      applyTraveling(true);
      const lensEl = lensRef.current;
      if (lensEl) {
        lensEl.classList.add("is-traveling");
        // Flush styles so the travel transition starts from the current spot.
        void lensEl.offsetWidth;
      }
      placeLensOnKey(targetKey);
      if (activate && targetKey !== activeKeyRef.current) {
        suppressClick.current = true;
        // The synthetic click after a pointer-captured drag lands on the bar
        // (never on a tab), so release the one-shot guard on the next tick.
        window.setTimeout(() => {
          suppressClick.current = false;
        }, 40);
        onValueChangeRef.current?.(targetKey);
      }
      scheduleSettle(TAB_LENS_MOTION.travelMs + TAB_LENS_MOTION.settlePauseMs);
    },
    [applyDragKey, applyMoving, applyTraveling, clearTimers, placeLensOnKey, scheduleSettle],
  );

  const activateViaKeyboard = useCallback(
    (key: string) => {
      if (key === activeKeyRef.current) return;
      if (reduceMotionRef.current) {
        onValueChangeRef.current?.(key);
        return;
      }
      clearTimers();
      const lensEl = lensRef.current;
      applyDragKey(null);
      applyMoving(true);
      applyTraveling(false);
      if (lensEl) lensEl.classList.remove("is-traveling");
      placeLensOnKey(activeKeyRef.current);
      if (lensEl) {
        void lensEl.offsetWidth;
        lensEl.classList.add("is-traveling");
      }
      applyTraveling(true);
      placeLensOnKey(key);
      onValueChangeRef.current?.(key);
      scheduleSettle(TAB_LENS_MOTION.travelMs + TAB_LENS_MOTION.settlePauseMs);
    },
    [applyDragKey, applyMoving, applyTraveling, clearTimers, placeLensOnKey, scheduleSettle],
  );

  const tabKeyAt = useCallback((clientX: number): string | null => {
    let best: { key: string; dist: number } | null = null;
    let inside: string | null = null;
    for (const [key, el] of itemEls.current) {
      const r = el.getBoundingClientRect();
      const center = r.left + r.width / 2;
      const dist = Math.abs(clientX - center);
      if (clientX >= r.left && clientX <= r.right) inside = key;
      if (!best || dist < best.dist) best = { key, dist };
    }
    return inside ?? best?.key ?? null;
  }, []);

  const bloomLensAt = useCallback((clientX: number, clientY: number) => {
    const lensEl = lensRef.current;
    if (!lensEl) return;
    const r = lensEl.getBoundingClientRect();
    const px = r.width > 0 ? Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)) : 50;
    const py = r.height > 0 ? Math.max(0, Math.min(100, ((clientY - r.top) / r.height) * 100)) : 50;
    lensEl.style.setProperty("--press-x", `${px.toFixed(1)}%`);
    lensEl.style.setProperty("--press-y", `${py.toFixed(1)}%`);
    lensEl.classList.remove("is-blooming");
    void lensEl.offsetWidth;
    lensEl.classList.add("is-blooming");
    const holder = lensEl as HTMLSpanElement & { __lensBloomTimer?: number };
    if (holder.__lensBloomTimer) window.clearTimeout(holder.__lensBloomTimer);
    holder.__lensBloomTimer = window.setTimeout(() => {
      lensEl.classList.remove("is-blooming");
      holder.__lensBloomTimer = undefined;
    }, 560);
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    if (reduceMotionRef.current) return;
    clearTimers();
    const key = tabKeyAt(e.clientX) ?? activeKeyRef.current;
    dragRef.current = {
      pointerId: e.pointerId,
      key,
      startX: e.clientX,
      startY: e.clientY,
      dragging: false,
      lastX: e.clientX,
      lastT: typeof performance !== "undefined" ? performance.now() : Date.now(),
      vx: 0,
      preview: key,
    };
    applyMoving(true);
    applyTraveling(false);
    const lensEl = lensRef.current;
    if (lensEl) lensEl.classList.remove("is-traveling");
    // The crystal lens opens where the press lands (selected tab: in place;
    // another tab: glass grows out of the press while the resting pill fades).
    placeLensOnKey(key);
    bloomLensAt(e.clientX, e.clientY);
    applyDragKey(key !== activeKeyRef.current ? key : null);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.dragging) {
      if (Math.abs(dx) < TAB_LENS_MOTION.dragThresholdPx || Math.abs(dx) < Math.abs(dy)) return;
      d.dragging = true;
      try {
        barRef.current?.setPointerCapture(e.pointerId);
      } catch {
        /* pointer capture unavailable */
      }
    }
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const dt = Math.max(1, now - d.lastT);
    d.vx = (e.clientX - d.lastX) / dt;
    d.lastX = e.clientX;
    d.lastT = now;
    const track = trackRef.current;
    const geom = geomRef.current;
    if (!track || !lensRef.current || !geom) return;
    const tr = track.getBoundingClientRect();
    const maxX = Math.max(0, tr.width - geom.w);
    const clamped = Math.max(0, Math.min(maxX, e.clientX - tr.left - geom.w / 2));
    // Subtle velocity stretch: scaleX 1.08 → up to 1.12 while the finger flies.
    const stretch = Math.min(
      TAB_LENS_MOTION.maxStretchX - TAB_LENS_MOTION.pressScaleX,
      Math.abs(d.vx) * TAB_LENS_MOTION.stretchPerVelocity,
    );
    setLensVars(clamped, TAB_LENS_MOTION.pressScaleX + stretch, TAB_LENS_MOTION.pressScaleY);
    const key = tabKeyAt(e.clientX);
    if (key && key !== d.preview) {
      d.preview = key;
      applyDragKey(key !== activeKeyRef.current ? key : null);
    }
  };

  const endPointer = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    try {
      barRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    if (!d.dragging) {
      // Short tap: the button's own click switches the tab. If no click lands
      // (released outside a tab) spring the lens back to the active tab.
      clearTimers();
      tapTimer.current = window.setTimeout(() => {
        tapTimer.current = null;
        beginTravel(activeKeyRef.current, false);
      }, 80);
      return;
    }
    const target = cancelled ? activeKeyRef.current : d.preview ?? activeKeyRef.current;
    beginTravel(target, !cancelled && target !== activeKeyRef.current);
  };

  const handleTabClick = (key: string, e: ReactMouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    if (tapTimer.current !== null) {
      window.clearTimeout(tapTimer.current);
      tapTimer.current = null;
    }
    if (reduceMotionRef.current) {
      if (key !== activeKeyRef.current) onValueChangeRef.current?.(key);
      return;
    }
    if (key === activeKeyRef.current) {
      if (movingRef.current) {
        // Pressed the selected tab: the lens opened in place — pause, settle.
        applyTraveling(true);
        const lensEl = lensRef.current;
        if (lensEl) {
          lensEl.classList.add("is-traveling");
          void lensEl.offsetWidth;
        }
        scheduleSettle(TAB_LENS_MOTION.travelMs + TAB_LENS_MOTION.settlePauseMs);
      }
      return;
    }
    if (movingRef.current) {
      // Pointer tap on another tab: the lens is already under the finger.
      clearTimers();
      applyDragKey(null);
      applyTraveling(true);
      const lensEl = lensRef.current;
      if (lensEl) {
        lensEl.classList.add("is-traveling");
        void lensEl.offsetWidth;
      }
      placeLensOnKey(key);
      onValueChangeRef.current?.(key);
      scheduleSettle(TAB_LENS_MOTION.travelMs + TAB_LENS_MOTION.settlePauseMs);
      return;
    }
    // Enter / Space keyboard activation: travel the hidden lens from the old
    // tab to the new one.
    activateViaKeyboard(key);
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    if (keys.length === 0) return;
    const currentIdx = activeKeyRef.current ? keys.indexOf(activeKeyRef.current) : -1;
    let nextIdx: number;
    if (e.key === "ArrowRight") nextIdx = (currentIdx + 1 + keys.length) % keys.length;
    else if (e.key === "ArrowLeft") nextIdx = (currentIdx - 1 + keys.length) % keys.length;
    else if (e.key === "Home") nextIdx = 0;
    else nextIdx = keys.length - 1;
    const nextKey = keys[nextIdx];
    if (!nextKey) return;
    e.preventDefault();
    itemEls.current.get(nextKey)?.focus();
    if (nextKey !== activeKeyRef.current) activateViaKeyboard(nextKey);
  };

  return (
    <div
      ref={barRef}
      className={`lg-glass lg-tabbar${className ? ` ${className}` : ""}`}
      role="tablist"
      aria-label={rest["aria-label"]}
      aria-orientation="horizontal"
      data-liquid-glass={rest["data-liquid-glass"]}
      data-glass-moving={moving ? "true" : "false"}
      data-glass-traveling={traveling ? "true" : "false"}
      data-glass-lens="true"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => endPointer(e, false)}
      onPointerCancel={(e) => endPointer(e, true)}
      onKeyDown={onKeyDown}
    >
      <div className="lg-track" ref={trackRef}>
        <span
          ref={lensRef}
          aria-hidden="true"
          className="lg-lens lg-lens-tab"
          data-glass-lens-visual="true"
        />
        {tabs.map((t) => {
          const key = String(t.props.value);
          const active = key === activeKey;
          return (
            <button
              key={key}
              ref={(el) => {
                if (el) itemEls.current.set(key, el);
                else itemEls.current.delete(key);
              }}
              type="button"
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              data-value={key}
              onClick={(e) => handleTabClick(key, e)}
              className={`lg-item lg-tab-item${active ? " lg-active" : ""}${
                dragKey === key && !active ? " lg-tab-preview" : ""
              }`}
            >
              {active ? (
                <span className="lg-tab-highlight" data-glass-highlight="true" aria-hidden="true" />
              ) : null}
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
   v0.11.5 — iOS 26 `Menu` motion grammar (liquidglass.onemorethink.dev/docs/menu
   v3.4.6) rebuilt with pure GPU-composited transform / clip-path / opacity —
   zero backdrop-filter, zero WebGL, zero idle rAF loop once settled:

   • Opening: the button's own glass is thrown towards the menu as a pill and
     swells into it. The edge facing the menu (`reach`) and the size (`size`)
     run on springs of their own, so the glass lands past the menu (~1/7 of
     the travel) and comes back, then takes the menu's own corners. Menu items
     come into focus under the clipped glass zoomed ~1.18 → 1.0 and fade in.
     While open the trigger's own visual button hides (it BECAME the menu).
   • Closing: shrinks box-to-box back into the trigger's rect; timers + rAF are
     cancelled the moment it settles (no idle frame loop).
   • Edge flipping: `side` (bottom/top/left/right) + `align` (start/center/end)
     + `offset`; flips to the opposite side when viewport room is tight.
   • Structure: GlassMenuGroup + quiet GlassMenuLabel, GlassMenuSeparator
     hairline, GlassMenuItem (icon + label + optional shortcut), destructive
     red row, GlassMenuCheckboxItem / GlassMenuRadioGroup + GlassMenuRadioItem
     with a trailing checkmark and closeOnSelect=false.
   • Surface theme follows the active appearance: warm-cream sketchbook card
     on light (Home/Settings), sleek dark elevated card on dark (Canvas). */

export type MenuTempo = "quick" | "default";

/** Exact MENU v3.4.6 spring choreography (exported for tests + tuning). */
export const MENU_MOTION = {
  tempo: {
    quick: { open: 250, close: 200, timeScale: 1 },
    default: { open: 320, close: 260, timeScale: 0.78 },
  },
  springs: {
    /** leading edge facing the menu — leads ahead, slight overshoot (~1/7 travel) */
    reach: { stiffness: 520, damping: 24, mass: 1 },
    /** primary-axis size */
    size: { stiffness: 420, damping: 28, mass: 1 },
    /** cross-axis displacement */
    reachAcross: { stiffness: 460, damping: 30, mass: 1 },
    /** cross-axis size */
    sizeAcross: { stiffness: 440, damping: 32, mass: 1 },
    /** items zoom 1.18 → 1.0 */
    contentZoom: { stiffness: 360, damping: 30, mass: 1 },
    fade: { stiffness: 420, damping: 34, mass: 1 },
  },
  contentZoomFrom: 1.18,
  overshootRatio: 1 / 7,
  restEpsilon: 0.0015,
  restVelocity: 0.02,
  maxDurationMs: 900,
} as const;

type GlassMenuContextValue = {
  open: boolean;
  setOpen: (next: boolean) => void;
  triggerRef: { current: HTMLElement | null };
  contentId: string;
  /** true while a menu is shrinking back into its trigger (keeps the trigger hidden) */
  fading: boolean;
  setFading: (next: boolean) => void;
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
  const [fading, setFading] = useState(false);
  const value = useMemo<GlassMenuContextValue>(
    () => ({ open, setOpen, triggerRef, contentId, fading, setFading }),
    [open, setOpen, contentId, fading],
  );
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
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
  style,
  ...rest
}: GlassMenuTriggerProps) {
  const ctx = useContext(GlassMenuContext);
  if (!ctx) return null;
  // While the menu is out (or shrinking back) the trigger's own glass IS the
  // menu — its visual button hides so it feels like the button became the menu.
  const hidden = ctx.open || ctx.fading;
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
      data-menu-open={hidden ? "true" : "false"}
      disabled={disabled}
      onClick={(e) => {
        onClick?.(e);
        if (!disabled) ctx.setOpen(!ctx.open);
      }}
      style={{
        ...style,
        opacity: hidden ? 0 : style?.opacity,
        pointerEvents: hidden ? "none" : style?.pointerEvents,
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
  /** v0.11.5: "quick" (default, 250/200ms) or "default" (320/260ms). */
  tempo?: MenuTempo;
  /** v0.11.5: explicit anchor rect (defaults to the GlassMenuTrigger's own rect). */
  anchorRect?: { left: number; top: number; right?: number; bottom?: number; width: number; height: number } | null;
  children?: ReactNode;
  "aria-label"?: string;
};

type ActualSide = "top" | "bottom" | "left" | "right";

type PopupPlacement = {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  shownHeight: number;
  actualSide: ActualSide;
  ready: boolean;
};

type SpringState = { x: number; v: number };
type Springs = {
  reach: SpringState;
  size: SpringState;
  reachAcross: SpringState;
  sizeAcross: SpringState;
  zoom: SpringState;
  fade: SpringState;
};

function newSprings(): Springs {
  return {
    reach: { x: 0, v: 0 },
    size: { x: 0, v: 0 },
    reachAcross: { x: 0, v: 0 },
    sizeAcross: { x: 0, v: 0 },
    zoom: { x: MENU_MOTION.contentZoomFrom, v: 0 },
    fade: { x: 0, v: 0 },
  };
}

function stepSpring(
  s: SpringState,
  target: number,
  stiffness: number,
  damping: number,
  dt: number,
): void {
  if (dt <= 0) return;
  const steps = Math.max(1, Math.min(8, Math.ceil(dt / 0.008)));
  const h = dt / steps;
  for (let i = 0; i < steps; i += 1) {
    const a = -stiffness * (s.x - target) - damping * s.v;
    s.v += a * h;
    s.x += s.v * h;
  }
}

function nearest(v: number, target: number): boolean {
  return Math.abs(v - target) < MENU_MOTION.restEpsilon;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

type RectLike = { left: number; top: number; right: number; bottom: number; width: number; height: number };

function normalizeRect(r: { left: number; top: number; right?: number; bottom?: number; width: number; height: number }): RectLike {
  return {
    left: r.left,
    top: r.top,
    width: r.width,
    height: r.height,
    right: r.right ?? r.left + r.width,
    bottom: r.bottom ?? r.top + r.height,
  };
}

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
      : false;
  } catch {
    return false;
  }
}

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
  tempo = "quick",
  anchorRect,
  ...rest
}: GlassMenuPopupProps) {
  const ctx = useContext(GlassMenuContext);
  const open = Boolean(ctx?.open);

  const [visible, setVisible] = useState(false);
  const [phase, setPhase] = useState<"opening" | "open" | "closing">("opening");
  const [placement, setPlacement] = useState<PopupPlacement>({
    left: 0,
    top: 0,
    width: width ?? 256,
    maxHeight,
    shownHeight: 260,
    actualSide: side === "top" ? "top" : side === "left" ? "left" : side === "right" ? "right" : "bottom",
    ready: false,
  });

  const popupRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const placementRef = useRef(placement);
  placementRef.current = placement;
  const sourceRectRef = useRef<RectLike | null>(null);
  const alignRef = useRef(align);
  alignRef.current = align;
  const tempoRef = useRef(tempo);
  tempoRef.current = tempo;
  const anchorRef = useRef(anchorRect);
  anchorRef.current = anchorRect;
  const springsRef = useRef<Springs | null>(null);
  const rafRef = useRef<number | null>(null);
  const modeRef = useRef<"opening" | "closing" | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  /* ---- placement (viewport + edge flipping) ---- */
  useLayoutEffect(() => {
    if (open) setVisible(true);
  }, [open]);

  useLayoutEffect(() => {
    if (!visible) return;
    const place = () => {
      const panel = popupRef.current;
      if (!panel) return;
      const triggerEl = ctx?.triggerRef.current ?? null;
      const rect = anchorRef.current
        ? normalizeRect(anchorRef.current)
        : triggerEl
          ? normalizeRect(triggerEl.getBoundingClientRect())
          : normalizeRect({ left: 8, top: 8, width: 44, height: 44 });
      sourceRectRef.current = rect;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const gap = 8;
      const cssWidth = parseFloat(getComputedStyle(panel).getPropertyValue("--lg-menu-width"));
      const desired = width ?? (Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : 256);
      const w = Math.min(Math.max(desired, 200), Math.max(200, vw - gap * 2));
      const naturalH = Math.min(maxHeight, Math.max(1, panel.scrollHeight || 260));
      let actualSide: ActualSide = side;
      let left: number;
      let top: number;
      if (side === "left" || side === "right") {
        const spaceRight = vw - rect.right - offset - gap;
        const spaceLeft = rect.left - offset - gap;
        if (side === "right" && w > spaceRight && spaceLeft > spaceRight) actualSide = "left";
        else if (side === "left" && w > spaceLeft && spaceRight > spaceLeft) actualSide = "right";
        left = actualSide === "right" ? rect.right + offset : rect.left - offset - w;
        left = Math.min(Math.max(left, gap), Math.max(gap, vw - w - gap));
        const rawTop =
          align === "start"
            ? rect.top + alignOffset
            : align === "end"
              ? rect.bottom - naturalH - alignOffset
              : rect.top + rect.height / 2 - naturalH / 2;
        top = Math.min(Math.max(rawTop, gap), Math.max(gap, vh - naturalH - gap));
        setPlacement({
          left,
          top,
          width: w,
          maxHeight,
          shownHeight: naturalH,
          actualSide,
          ready: true,
        });
        return;
      }
      const below = vh - rect.bottom - offset - gap;
      const above = rect.top - offset - gap;
      if (side === "bottom" && naturalH > below && above > below) actualSide = "top";
      else if (side === "top" && naturalH > above && below > above) actualSide = "bottom";
      const avail = Math.max(120, actualSide === "bottom" ? below : above);
      const h = Math.min(maxHeight, avail);
      const shownH = Math.min(h, naturalH);
      if (align === "start") left = rect.left + alignOffset;
      else if (align === "end") left = rect.right - w - alignOffset;
      else left = rect.left + rect.width / 2 - w / 2;
      left = Math.min(Math.max(left, gap), Math.max(gap, vw - w - gap));
      top = actualSide === "bottom" ? rect.bottom + offset : rect.top - offset - shownH;
      top = Math.min(Math.max(top, gap), Math.max(gap, vh - shownH - gap));
      setPlacement({
        left,
        top,
        width: w,
        maxHeight: h,
        shownHeight: shownH,
        actualSide,
        ready: true,
      });
    };
    place();
    const onResize = (ev?: Event) => {
      // Scrolling inside the menu list (overflow-y: auto) must not re-place the
      // popup mid-gesture — capture scroll listeners on window see inner scrolls.
      const t = ev?.target as Node | null;
      if (t && popupRef.current?.contains(t)) return;
      if (!modeRef.current) place();
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
    };
  }, [visible, ctx, side, align, offset, alignOffset, maxHeight, width]);

  /* ---- frame application (DOM-only, no React re-render per frame) ---- */
  const applyFrame = useCallback(() => {
    const sp = springsRef.current;
    const P = placementRef.current;
    const T = sourceRectRef.current;
    const surface = surfaceRef.current;
    const content = popupRef.current;
    if (!sp || !surface || !content || !T || !P.ready) return;
    const fLeft = P.left;
    const fTop = P.top;
    const fW = P.width;
    const fH = P.shownHeight;
    const alignNow = alignRef.current;
    let boxLeft: number;
    let boxTop: number;
    let boxW: number;
    let boxH: number;
    if (P.actualSide === "bottom" || P.actualSide === "top") {
      const near =
        P.actualSide === "bottom"
          ? lerp(T.bottom, fTop, sp.reach.x)
          : lerp(T.top, fTop + fH, sp.reach.x);
      const h = Math.max(2, lerp(T.height, fH, sp.size.x));
      boxTop = P.actualSide === "bottom" ? near : near - h;
      boxH = h;
      const w = Math.max(2, lerp(T.width, fW, sp.sizeAcross.x));
      if (alignNow === "start") boxLeft = lerp(T.left, fLeft, sp.reachAcross.x);
      else if (alignNow === "end") boxLeft = lerp(T.right, fLeft + fW, sp.reachAcross.x) - w;
      else boxLeft = lerp(T.left + T.width / 2, fLeft + fW / 2, sp.reachAcross.x) - w / 2;
      boxW = w;
    } else {
      const near =
        P.actualSide === "right"
          ? lerp(T.right, fLeft, sp.reach.x)
          : lerp(T.left, fLeft + fW, sp.reach.x);
      const w = Math.max(2, lerp(T.width, fW, sp.size.x));
      boxLeft = P.actualSide === "right" ? near : near - w;
      boxW = w;
      const h = Math.max(2, lerp(T.height, fH, sp.sizeAcross.x));
      if (alignNow === "start") boxTop = lerp(T.top, fTop, sp.reachAcross.x);
      else if (alignNow === "end") boxTop = lerp(T.bottom, fTop + fH, sp.reachAcross.x) - h;
      else boxTop = lerp(T.top + T.height / 2, fTop + fH / 2, sp.reachAcross.x) - h / 2;
      boxH = h;
    }
    const triggerRadius = Math.max(0, Math.min(T.width, T.height) / 2);
    const corner = lerp(triggerRadius, radius, clamp01(sp.size.x));
    surface.style.transform = `translate3d(${boxLeft - fLeft}px, ${boxTop - fTop}px, 0) scale(${boxW / fW}, ${boxH / fH})`;
    surface.style.borderRadius = `${Math.max(0, corner)}px`;
    surface.style.opacity = "1";
    content.style.opacity = String(clamp01(sp.fade.x));
    content.style.transform = `scale(${sp.zoom.x})`;
    content.style.transformOrigin =
      P.actualSide === "bottom"
        ? `${alignNow === "start" ? "0% 0%" : alignNow === "end" ? "100% 0%" : "50% 0%"}`
        : P.actualSide === "top"
          ? `${alignNow === "start" ? "0% 100%" : alignNow === "end" ? "100% 100%" : "50% 100%"}`
          : P.actualSide === "right"
            ? `0% ${alignNow === "start" ? "0%" : alignNow === "end" ? "100%" : "50%"}`
            : `100% ${alignNow === "start" ? "0%" : alignNow === "end" ? "100%" : "50%"}`;
    const inTop = Math.max(0, boxTop - fTop);
    const inLeft = Math.max(0, boxLeft - fLeft);
    const inRight = Math.max(0, fLeft + fW - (boxLeft + boxW));
    const inBottom = Math.max(0, fTop + fH - (boxTop + boxH));
    content.style.clipPath = `inset(${inTop}px ${inRight}px ${inBottom}px ${inLeft}px round ${Math.max(0, corner)}px)`;
  }, [radius]);

  const applyFinal = useCallback(() => {
    const surface = surfaceRef.current;
    const content = popupRef.current;
    if (surface) {
      surface.style.transform = "translate3d(0, 0, 0) scale(1, 1)";
      surface.style.borderRadius = `${radius}px`;
      surface.style.opacity = "1";
    }
    if (content) {
      content.style.opacity = "1";
      content.style.transform = "scale(1)";
      content.style.clipPath = "inset(0px 0px 0px 0px round " + radius + "px)";
    }
  }, [radius]);

  /* ---- animation driver (starts only on open/close; stops completely on settle) ---- */
  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const tick = useCallback(
    (now: number) => {
      const sp = springsRef.current;
      const mode = modeRef.current;
      if (!sp || !mode) return;
      const anim = (tick as unknown as { last?: number });
      const last = anim.last ?? now;
      anim.last = now;
      const rawDt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      const scale = MENU_MOTION.tempo[tempoRef.current]?.timeScale ?? 1;
      const dt = rawDt * scale;
      const st = MENU_MOTION.springs;
      const opening = mode === "opening";
      stepSpring(sp.reach, opening ? 1 : 0, st.reach.stiffness, st.reach.damping, dt);
      stepSpring(sp.size, opening ? 1 : 0, st.size.stiffness, st.size.damping, dt);
      stepSpring(sp.reachAcross, opening ? 1 : 0, st.reachAcross.stiffness, st.reachAcross.damping, dt);
      stepSpring(sp.sizeAcross, opening ? 1 : 0, st.sizeAcross.stiffness, st.sizeAcross.damping, dt);
      stepSpring(sp.zoom, opening ? 1 : 1.1, st.contentZoom.stiffness, st.contentZoom.damping, dt);
      stepSpring(sp.fade, opening ? 1 : 0, st.fade.stiffness, st.fade.damping, dt);
      applyFrame();
      const settled =
        (opening
          ? nearest(sp.reach.x, 1) && nearest(sp.size.x, 1) && nearest(sp.reachAcross.x, 1) && nearest(sp.sizeAcross.x, 1) && nearest(sp.zoom.x, 1) && nearest(sp.fade.x, 1)
          : nearest(sp.reach.x, 0) && nearest(sp.size.x, 0) && nearest(sp.reachAcross.x, 0) && nearest(sp.sizeAcross.x, 0) && nearest(sp.fade.x, 0)) &&
        Math.abs(sp.reach.v) < MENU_MOTION.restVelocity &&
        Math.abs(sp.size.v) < MENU_MOTION.restVelocity &&
        Math.abs(sp.fade.v) < MENU_MOTION.restVelocity;
      const timedOut = now - (tick as unknown as { start?: number }).start! > MENU_MOTION.maxDurationMs;
      if (!settled && !timedOut) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }
      // ---- settled: clean up timers / rAF immediately (zero idle frame loop) ----
      stopRaf();
      (tick as unknown as { last?: number }).last = undefined;
      (tick as unknown as { start?: number }).start = undefined;
      if (mode === "opening") {
        modeRef.current = null;
        applyFinal();
        setPhase("open");
        ctx?.setFading(false);
      } else {
        modeRef.current = null;
        springsRef.current = null;
        setVisible(false);
        setPhase("opening");
        ctx?.setFading(false);
        try {
          ctx?.triggerRef.current?.focus?.({ preventScroll: true });
        } catch {
          /* ignore */
        }
      }
    },
    [applyFinal, applyFrame, ctx, stopRaf],
  );

  const runAnim = useCallback(
    (mode: "opening" | "closing") => {
      stopRaf();
      modeRef.current = mode;
      const t = tick as unknown as { last?: number; start?: number };
      t.last = undefined;
      t.start = performance.now();
      applyFrame();
      rafRef.current = requestAnimationFrame(tick);
    },
    [applyFrame, stopRaf, tick],
  );

  // Start opening once placement is ready; start closing when open flips false.
  useLayoutEffect(() => {
    if (!visible || !placement.ready) return;
    if (open) {
      if (modeRef.current === "opening") return;
      setPhase("opening");
      if (!springsRef.current) springsRef.current = newSprings();
      if (prefersReducedMotion()) {
        stopRaf();
        modeRef.current = null;
        applyFinal();
        setPhase("open");
        return;
      }
      runAnim("opening");
    } else if (modeRef.current !== "closing") {
      if (!springsRef.current || prefersReducedMotion()) {
        stopRaf();
        springsRef.current = null;
        setVisible(false);
        ctx?.setFading(false);
        return;
      }
      ctx?.setFading(true);
      setPhase("closing");
      runAnim("closing");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, visible, placement.ready]);

  // Unmount / visibility cleanup — never leave a rAF loop behind.
  useEffect(() => {
    return () => {
      stopRaf();
      springsRef.current = null;
      modeRef.current = null;
    };
  }, [stopRaf]);

  // Outside pointerdown closes. v0.11.6: only a pointer truly outside BOTH the
  // popup panel and its trigger may close the menu; an item tap (even on an
  // inner icon/span) is never treated as outside-close. The same predicate is
  // exported for the touch-sequence regression test.
  useEffect(() => {
    if (!open || !ctx) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (!isMenuOutsidePointer(popupRef.current, ctx.triggerRef.current, target)) return;
      ctx.setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [open, ctx]);

  useEffect(() => {
    if (!open) return;
    // Desktop keyboard/screen-reader focus lands on the menu shortly after
    // open. On touch devices we skip this: focusing the scrolling panel 40ms
    // after the trigger tap could race the user's next tap on a menu item.
    let coarse = false;
    try {
      coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    } catch {
      coarse = false;
    }
    if (coarse) return;
    const focusTimer = window.setTimeout(() => {
      try {
        popupRef.current?.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }, 40);
    return () => window.clearTimeout(focusTimer);
  }, [open]);

  if (!visible || !ctx) return null;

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

  const P = placement;
  const radiusNow = radius;
  return createPortal(
    <div
      className="lg-menu-layer"
      data-menu-layer="true"
      data-phase={phase}
      data-appearance={appearance ?? "dark"}
      data-side={P.actualSide}
      data-tempo={tempo}
    >
      <div
        ref={surfaceRef}
        className="lg-menu-surface"
        data-menu-surface="true"
        aria-hidden="true"
        style={{
          position: "fixed",
          left: `${P.left}px`,
          top: `${P.top}px`,
          width: `${P.width}px`,
          height: `${P.shownHeight}px`,
          backgroundColor: tint ?? undefined,
          borderRadius: `${radiusNow}px`,
          opacity: P.ready ? undefined : 0,
          transform: P.ready ? undefined : "none",
        }}
      />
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
          left: `${P.left}px`,
          top: `${P.top}px`,
          width: `${P.width}px`,
          maxHeight: `${P.maxHeight}px`,
          borderRadius: `${radiusNow}px`,
          overflowY: "auto",
          overscrollBehavior: "contain",
          ...(P.ready
            ? {}
            : { visibility: "hidden", opacity: 0, pointerEvents: "none" }),
          // v0.11.6: the layer is pointer-events:none (inherited) — the popup
          // itself MUST opt back in to receive taps while opening/open.
          pointerEvents: phase === "closing" ? "none" : P.ready ? "auto" : "none",
          ...style,
        }}
      >
        {children}
      </div>
    </div>,
    container ?? document.body,
  );
}

/**
 * v0.11.6: outside-close predicate. A pointerdown closes the menu only when it
 * lands outside BOTH the popup panel and its trigger (the trigger keeps
 * toggling itself). Exported so the touch-sequence regression test can replay
 * pointerdown → pointerup → click against a portalled menu without a browser.
 */
export function isMenuOutsidePointer(
  panel: { contains(target: unknown): boolean } | null,
  trigger: { contains(target: unknown): boolean } | null,
  target: unknown,
): boolean {
  if (target == null) return false;
  if (panel && panel.contains(target)) return false;
  if (trigger && trigger.contains(target)) return false;
  return true;
}

/**
 * v0.11.6: menu-item selection contract. `onSelect` runs SYNCHRONOUSLY before
 * the menu is asked to close, so React state updates (opening a modal, adding
 * a node, starting a download) can never be dropped during the close
 * animation / portal unmount. Exported for the regression tests.
 */
export function runMenuItemSelect(opts: {
  disabled?: boolean;
  closeOnSelect?: boolean;
  onSelect?: (event: { preventDefault: () => void }) => void;
  setOpen: (open: boolean) => void;
}): { selected: boolean; closed: boolean } {
  if (opts.disabled) return { selected: false, closed: false };
  let prevented = false;
  opts.onSelect?.({ preventDefault: () => { prevented = true; } });
  const closed = Boolean(opts.closeOnSelect !== false && !prevented);
  if (closed) opts.setOpen(false);
  return { selected: true, closed };
}

export type GlassMenuItemProps = {
  onSelect?: (event: { preventDefault: () => void }) => void;
  closeOnSelect?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  subtitle?: ReactNode;
  destructive?: boolean;
  detail?: ReactNode;
  shortcut?: ReactNode;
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
  shortcut,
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
    runMenuItemSelect({
      disabled,
      closeOnSelect,
      onSelect,
      setOpen: (next) => ctx?.setOpen(next),
    });
  };
  const isCheckRole = role === "menuitemradio" || role === "menuitemcheckbox";
  const showTrailingCheck = isCheckRole && checked;
  return (
    <div
      role={role}
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled || undefined}
      aria-checked={role === "menuitem" ? undefined : Boolean(checked)}
      aria-current={current ? "page" : undefined}
      data-label={label}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => {
        // Never let a menu tap leak into the canvas pan/select gesture under it.
        e.stopPropagation();
        select();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          select();
        }
      }}
      className={`lg-menu-item${destructive ? " lg-menu-destructive" : ""}${current ? " lg-menu-current" : ""}${checked ? " lg-menu-checked" : ""}${disabled ? " lg-menu-disabled" : ""}${className ? ` ${className}` : ""}`}
    >
      {icon ? (
        <span className="lg-menu-item-icon" aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className="lg-menu-item-body">
        <span className="lg-menu-item-label">{children}</span>
        {subtitle ? <span className="lg-menu-item-subtitle">{subtitle}</span> : null}
      </span>
      {detail ? <span className="lg-menu-item-detail">{detail}</span> : null}
      {shortcut ? <GlassMenuShortcut>{shortcut}</GlassMenuShortcut> : null}
      {showTrailingCheck ? (
        <span className="lg-menu-check" aria-hidden="true" data-menu-check="true">
          <MenuCheckGlyph />
        </span>
      ) : null}
    </div>
  );
}

/** Quiet option that stays on/off; keeps the menu open by default. */
export function GlassMenuCheckboxItem({
  checked = false,
  onCheckedChange,
  closeOnSelect = false,
  onSelect,
  ...rest
}: Omit<GlassMenuItemProps, "role" | "checked"> & {
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
}) {
  const ctx = useContext(GlassMenuContext);
  return (
    <div
      role="menuitemcheckbox"
      aria-checked={Boolean(checked)}
      tabIndex={rest.disabled ? -1 : 0}
      data-label={rest.label}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (rest.disabled) return;
        let prevented = false;
        onSelect?.({ preventDefault: () => { prevented = true; } });
        onCheckedChange?.(!checked);
        if (closeOnSelect && !prevented) ctx?.setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          (e.currentTarget as HTMLElement).click();
        }
      }}
      className={`lg-menu-item lg-menu-check-item${checked ? " lg-menu-checked" : ""}${rest.destructive ? " lg-menu-destructive" : ""}${rest.disabled ? " lg-menu-disabled" : ""}${rest.className ? ` ${rest.className}` : ""}`}
    >
      {rest.icon ? (
        <span className="lg-menu-item-icon" aria-hidden="true">
          {rest.icon}
        </span>
      ) : null}
      <span className="lg-menu-item-body">
        <span className="lg-menu-item-label">{rest.children}</span>
        {rest.subtitle ? <span className="lg-menu-item-subtitle">{rest.subtitle}</span> : null}
      </span>
      {rest.shortcut ? <GlassMenuShortcut>{rest.shortcut}</GlassMenuShortcut> : null}
      <span className="lg-menu-check" aria-hidden="true" data-menu-check="true">
        {checked ? <MenuCheckGlyph /> : null}
      </span>
    </div>
  );
}

type RadioGroupValue = {
  value: string | undefined;
  onValueChange?: (value: string) => void;
};
const GlassMenuRadioContext = createContext<RadioGroupValue | null>(null);

/** One choice among a few (shared value); radio items keep the menu open. */
export function GlassMenuRadioGroup({
  value,
  onValueChange,
  children,
  className,
  ...rest
}: {
  value?: string;
  onValueChange?: (value: string) => void;
  children?: ReactNode;
  className?: string;
} & Omit<HTMLAttributes<HTMLDivElement>, "onChange">) {
  return (
    <GlassMenuRadioContext.Provider value={{ value, onValueChange }}>
      <div role="group" className={`lg-menu-group lg-menu-radio-group${className ? ` ${className}` : ""}`} {...rest}>
        {children}
      </div>
    </GlassMenuRadioContext.Provider>
  );
}

export function GlassMenuRadioItem({
  value,
  checked,
  closeOnSelect = false,
  onSelect,
  ...rest
}: Omit<GlassMenuItemProps, "role"> & { value: string }) {
  const ctx = useContext(GlassMenuContext);
  const group = useContext(GlassMenuRadioContext);
  const isChecked = checked ?? (group ? group.value === value : false);
  return (
    <div
      role="menuitemradio"
      aria-checked={isChecked}
      tabIndex={rest.disabled ? -1 : 0}
      data-value={value}
      data-label={rest.label}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (rest.disabled) return;
        let prevented = false;
        onSelect?.({ preventDefault: () => { prevented = true; } });
        group?.onValueChange?.(value);
        if (closeOnSelect && !prevented) ctx?.setOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          (e.currentTarget as HTMLElement).click();
        }
      }}
      className={`lg-menu-item lg-menu-radio-item${isChecked ? " lg-menu-checked" : ""}${rest.destructive ? " lg-menu-destructive" : ""}${rest.disabled ? " lg-menu-disabled" : ""}${rest.className ? ` ${rest.className}` : ""}`}
    >
      {rest.icon ? (
        <span className="lg-menu-item-icon" aria-hidden="true">
          {rest.icon}
        </span>
      ) : null}
      <span className="lg-menu-item-body">
        <span className="lg-menu-item-label">{rest.children}</span>
        {rest.subtitle ? <span className="lg-menu-item-subtitle">{rest.subtitle}</span> : null}
      </span>
      {rest.shortcut ? <GlassMenuShortcut>{rest.shortcut}</GlassMenuShortcut> : null}
      <span className="lg-menu-check" aria-hidden="true" data-menu-check="true">
        {isChecked ? <MenuCheckGlyph /> : null}
      </span>
    </div>
  );
}

/** Group of related items with an optional quiet label. */
export function GlassMenuGroup({
  label,
  children,
  className,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { label?: ReactNode }) {
  const ariaLabel = rest["aria-label"] ?? (typeof label === "string" ? label : undefined);
  return (
    <div role="group" aria-label={ariaLabel} className={`lg-menu-group${className ? ` ${className}` : ""}`} {...rest}>
      {label ? <GlassMenuLabel>{label}</GlassMenuLabel> : null}
      {children}
    </div>
  );
}

/** Quiet group label (11px, muted). */
export function GlassMenuLabel({
  className,
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={`lg-menu-label${className ? ` ${className}` : ""}`} {...rest}>
      {children}
    </div>
  );
}

/** Keyboard shortcut hint shown at the trailing edge of a menu item. */
export function GlassMenuShortcut({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  return (
    <span className={`lg-menu-shortcut${className ? ` ${className}` : ""}`} aria-hidden="true">
      {children}
    </span>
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
