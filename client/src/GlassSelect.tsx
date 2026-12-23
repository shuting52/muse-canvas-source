// v0.14.8 — GlassSelect: a compact collapsible select whose frosted list
// swells straight out of its trigger capsule on a 12 px liquid bridge neck,
// holds for a beat, then settles into a rounded-3xl frosted card — and closes
// by the same motion played backwards.
//
// Motion follows liquidglass.onemorethink.dev/docs/select (tempo: quick):
//   • opens in 250 ms, closes in 200 ms, cubic-bezier(0.22, 1, 0.36, 1)
//   • options 0..7 rise in staggered with transition-delay:
//     calc(var(--glass-i) * 24ms); option 8+ share option 8's delay
//   • press-point light bloom — radial-gradient brightening pulse anchored at
//     the finger via --press-x / --press-y
//   • outside tap, Escape, option select and the Android hardware Back button
//     (controlled `open` prop) all close the dropdown cleanly
//
// Pure CSS keyframes + React pointer events — zero WebGL2, zero extra deps.
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export type GlassSelectTempo = "quick" | "default";

export type GlassSelectOption = {
  value: string;
  /** Main line shown on the trigger and in the list (e.g. Muse Video 2 · 30s 音画同步). */
  label: string;
  /** Compact badge pill (e.g. 30s 新). */
  badge?: string;
  /** Optional second line inside the list row. */
  desc?: string;
  /** Group heading shown above the first option of this group. */
  group?: string;
  icon?: ReactNode;
  disabled?: boolean;
  /** Typeahead text; defaults to `label`. */
  text?: string;
};

/** Exact Select tempo (onemorethink docs/select: quick = 250 / 200 ms). */
export const GLASS_SELECT_MOTION = {
  tempo: {
    quick: { open: 250, close: 200 },
    default: { open: 320, close: 260 },
  },
  easing: "cubic-bezier(0.22, 1, 0.36, 1)",
  staggerMs: 24,
  maxStaggerIndex: 8,
  neckPx: 12,
} as const;

export type GlassSelectProps = {
  /** Section label rendered above the trigger (e.g. 热门模型). */
  label?: ReactNode;
  /** Subtle right-aligned hint beside the label (e.g. 点一下切换默认). */
  hint?: ReactNode;
  value: string | null;
  onValueChange?: (value: string) => void;
  options: GlassSelectOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  /** Controlled open state — HomePage wires the Android Back button to it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  tempo?: GlassSelectTempo;
  "aria-label"?: string;
};

type Phase = "closed" | "opening" | "open" | "closing";

type Placement = {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  side: "bottom" | "top";
  triggerCenterX: number;
  triggerEdgeY: number;
  ready: boolean;
};

const EMPTY_PLACEMENT: Placement = {
  left: 0,
  top: 0,
  width: 0,
  maxHeight: 0,
  side: "bottom",
  triggerCenterX: 0,
  triggerEdgeY: 0,
  ready: false,
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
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

/**
 * Press-point radial light bloom: writes --press-x / --press-y on the glass
 * element and restarts the bloom keyframes from that exact point.
 * Exported for the regression test.
 */
export function bloomGlassAt(el: HTMLElement | null, clientX: number, clientY: number): void {
  if (!el) return;
  const r = el.getBoundingClientRect();
  const x = r.width > 0 ? clamp(((clientX - r.left) / r.width) * 100, 0, 100) : 50;
  const y = r.height > 0 ? clamp(((clientY - r.top) / r.height) * 100, 0, 100) : 50;
  el.style.setProperty("--press-x", `${x.toFixed(1)}%`);
  el.style.setProperty("--press-y", `${y.toFixed(1)}%`);
  el.classList.remove("is-blooming");
  // Force a reflow so re-pressing the same element restarts the keyframes.
  void el.offsetWidth;
  el.classList.add("is-blooming");
  const holder = el as HTMLElement & { __gsBloomTimer?: number };
  if (holder.__gsBloomTimer) window.clearTimeout(holder.__gsBloomTimer);
  holder.__gsBloomTimer = window.setTimeout(() => {
    el.classList.remove("is-blooming");
    holder.__gsBloomTimer = undefined;
  }, 560);
}

function CheckGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function ChevronGlyph() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function GlassSelect({
  label,
  hint,
  value,
  onValueChange,
  options,
  placeholder = "请选择",
  disabled = false,
  className,
  open: openProp,
  onOpenChange,
  tempo = "quick",
  ...rest
}: GlassSelectProps) {
  const ariaLabel = rest["aria-label"];
  const listId = useId();
  const motion = GLASS_SELECT_MOTION.tempo[tempo] ?? GLASS_SELECT_MOTION.tempo.quick;

  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = openProp ?? uncontrolledOpen;
  const openRef = useRef(open);
  openRef.current = open;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const controlledRef = useRef(openProp !== undefined);
  controlledRef.current = openProp !== undefined;
  const setOpen = useCallback((next: boolean) => {
    if (!controlledRef.current) setUncontrolledOpen(next);
    onOpenChangeRef.current?.(next);
  }, []);

  const selectedIndex = useMemo(
    () => options.findIndex((o) => o.value === value),
    [options, value],
  );
  const selected = selectedIndex >= 0 ? options[selectedIndex] ?? null : null;

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const optionEls = useRef<Map<number, HTMLElement>>(new Map());

  const [phase, setPhase] = useState<Phase>("closed");
  const phaseRef = useRef<Phase>("closed");
  phaseRef.current = phase;
  const [placement, setPlacement] = useState<Placement>(EMPTY_PLACEMENT);
  const [activeIndex, setActiveIndex] = useState(0);
  const activeIndexRef = useRef(0);

  const enterTimer = useRef<number | null>(null);
  const closeTimer = useRef<number | null>(null);

  const setActive = useCallback((idx: number) => {
    activeIndexRef.current = idx;
    setActiveIndex(idx);
  }, []);

  const clearTimers = useCallback(() => {
    if (enterTimer.current !== null) {
      window.clearTimeout(enterTimer.current);
      enterTimer.current = null;
    }
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  /* ---- open / close state machine (250 ms open · 200 ms close) ---- */
  useLayoutEffect(() => {
    if (disabled && open) return;
    if (open) {
      if (phaseRef.current === "closed" || phaseRef.current === "closing") {
        clearTimers();
        const idx = selectedIndex >= 0 ? selectedIndex : 0;
        activeIndexRef.current = idx;
        setActiveIndex(idx);
        setPlacement((p) => ({ ...p, ready: false }));
        setPhase("opening");
      }
    } else if (phaseRef.current === "opening" || phaseRef.current === "open") {
      if (enterTimer.current !== null) {
        window.clearTimeout(enterTimer.current);
        enterTimer.current = null;
      }
      if (prefersReducedMotion()) {
        setPhase("closed");
        setPlacement((p) => ({ ...p, ready: false }));
        return;
      }
      setPhase("closing");
      closeTimer.current = window.setTimeout(() => {
        closeTimer.current = null;
        setPhase("closed");
        setPlacement((p) => ({ ...p, ready: false }));
      }, motion.close);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, disabled, motion.close, selectedIndex]);

  /* ---- measure the trigger & list, shrink to fit, flip when tight ---- */
  useLayoutEffect(() => {
    if (phase !== "opening" || placement.ready) return;
    const trigger = triggerRef.current;
    const popup = popupRef.current;
    if (!trigger || !popup) return;
    const r = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const gap = GLASS_SELECT_MOTION.neckPx;
    const width = Math.min(Math.max(r.width, 220), Math.max(220, vw - margin * 2));
    const left = clamp(r.left, margin, Math.max(margin, vw - width - margin));
    const natural = Math.max(120, popup.scrollHeight);
    const below = vh - r.bottom - gap - margin;
    const above = r.top - gap - margin;
    const preferTop = natural > below && above > below;
    const avail = Math.max(140, preferTop ? above : below);
    const maxHeight = Math.min(avail, 620);
    const shownHeight = Math.min(natural, maxHeight);
    const top = preferTop
      ? Math.max(margin, r.top - gap - shownHeight)
      : Math.min(vh - margin - shownHeight, r.bottom + gap);
    setPlacement({
      left,
      top,
      width,
      maxHeight,
      side: preferTop ? "top" : "bottom",
      triggerCenterX: r.left + r.width / 2,
      triggerEdgeY: preferTop ? r.top : r.bottom,
      ready: true,
    });
  }, [phase, placement.ready]);

  /* ---- once placed, the 250 ms opening keyframes run, then settle ---- */
  useEffect(() => {
    if (phase !== "opening" || !placement.ready) return;
    if (prefersReducedMotion()) {
      setPhase("open");
      return;
    }
    const t = window.setTimeout(() => {
      enterTimer.current = null;
      setPhase("open");
    }, motion.open);
    enterTimer.current = t;
    return () => {
      if (enterTimer.current === t) {
        window.clearTimeout(t);
        enterTimer.current = null;
      }
    };
  }, [phase, placement.ready, motion.open]);

  /* ---- outside pointerdown closes ---- */
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popupRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open, setOpen]);

  /* ---- desktop keyboard focus lands on the listbox after opening ---- */
  useEffect(() => {
    if (!open || !placement.ready) return;
    let coarse = false;
    try {
      coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    } catch {
      coarse = false;
    }
    if (coarse) return;
    const t = window.setTimeout(() => {
      try {
        popupRef.current?.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }, 30);
    return () => window.clearTimeout(t);
  }, [open, placement.ready]);

  const closeAndFocusTrigger = useCallback(() => {
    setOpen(false);
    try {
      triggerRef.current?.focus({ preventScroll: true });
    } catch {
      /* ignore */
    }
  }, [setOpen]);

  const chooseOption = useCallback(
    (opt: GlassSelectOption, index: number, el: HTMLElement | null, point?: { clientX: number; clientY: number }) => {
      if (opt.disabled) return;
      onValueChange?.(opt.value);
      setActive(index);
      if (el) {
        if (point) bloomGlassAt(el, point.clientX, point.clientY);
        else {
          const r = el.getBoundingClientRect();
          bloomGlassAt(el, r.left + r.width / 2, r.top + r.height / 2);
        }
      }
      setOpen(false);
    },
    [onValueChange, setActive, setOpen],
  );

  const moveActive = useCallback(
    (dir: 1 | -1) => {
      const enabled = options.map((o, i) => ({ o, i })).filter(({ o }) => !o.disabled);
      if (enabled.length === 0) return;
      const pos = enabled.findIndex(({ i }) => i === activeIndexRef.current);
      const nextPos = pos < 0 ? 0 : (pos + dir + enabled.length) % enabled.length;
      const next = enabled[nextPos];
      if (next) {
        setActive(next.i);
        try {
          optionEls.current.get(next.i)?.scrollIntoView({ block: "nearest" });
        } catch {
          /* ignore */
        }
      }
    },
    [options, setActive],
  );

  const onPopupKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveActive(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveActive(-1);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const enabled = options.map((o, i) => ({ o, i })).filter(({ o }) => !o.disabled);
      if (enabled.length > 0) {
        const pick = e.key === "Home" ? enabled[0] : enabled[enabled.length - 1];
        if (pick) setActive(pick.i);
      }
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const idx = activeIndexRef.current;
      const opt = options[idx];
      if (opt && !opt.disabled) chooseOption(opt, idx, optionEls.current.get(idx) ?? null);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeAndFocusTrigger();
    } else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const needle = e.key.toLowerCase();
      const start = activeIndexRef.current + 1;
      const ordered = [...options.keys()].slice(start).concat([...options.keys()].slice(0, start));
      for (const i of ordered) {
        const opt = options[i];
        if (!opt || opt.disabled) continue;
        const text = (opt.text ?? `${opt.label} ${opt.desc ?? ""}`).toLowerCase();
        if (text.startsWith(needle)) {
          setActive(i);
          break;
        }
      }
    }
  };

  const onTriggerPointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (disabled) return;
    bloomGlassAt(triggerRef.current, e.clientX, e.clientY);
  };

  const show = phase !== "closed" && !(disabled && open);
  const neckWidth = placement.ready ? Math.min(120, Math.max(48, placement.width * 0.3)) : 64;
  const layerStyle = {
    "--gs-open-ms": `${motion.open}ms`,
    "--gs-close-ms": `${motion.close}ms`,
  } as CSSProperties;

  return (
    <div
      className={`glass-select${open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
      data-glass-select="true"
      data-open={open ? "true" : "false"}
      data-phase={phase}
    >
      {(label != null || hint != null) && (
        <div className="gs-head">
          {label != null ? <h2 className="gs-label">{label}</h2> : null}
          {hint != null ? <span className="gs-hint">{hint}</span> : null}
        </div>
      )}
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        className="gs-trigger"
        data-glass-select-trigger="true"
        onPointerDown={onTriggerPointerDown}
        onClick={(e) => {
          e.stopPropagation();
          if (disabled) return;
          setOpen(!open);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <span className="gs-trigger-icon" aria-hidden="true">
          {selected?.icon ?? null}
        </span>
        <span className="gs-trigger-body">
          <span className="gs-trigger-label">{selected ? selected.label : placeholder}</span>
        </span>
        {selected?.badge ? <span className="gs-trigger-badge">{selected.badge}</span> : null}
        <span className="gs-chevron" aria-hidden="true">
          <ChevronGlyph />
        </span>
      </button>

      {show &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="gs-layer"
            data-glass-select-layer="true"
            data-phase={phase}
            data-ready={placement.ready ? "true" : "false"}
            data-side={placement.side}
            data-tempo={tempo}
            style={layerStyle}
          >
            {placement.ready ? (
              <span
                aria-hidden="true"
                className="gs-neck"
                data-side={placement.side}
                style={{
                  left: `${placement.triggerCenterX - neckWidth / 2}px`,
                  top: `${placement.side === "bottom" ? placement.triggerEdgeY : placement.triggerEdgeY - GLASS_SELECT_MOTION.neckPx}px`,
                  width: `${neckWidth}px`,
                  height: `${GLASS_SELECT_MOTION.neckPx}px`,
                }}
              />
            ) : null}
            <div
              ref={popupRef}
              id={listId}
              role="listbox"
              tabIndex={-1}
              aria-label={ariaLabel}
              aria-activedescendant={activeIndex >= 0 ? `${listId}-opt-${activeIndex}` : undefined}
              className="gs-popup"
              data-glass-select-popup="true"
              onKeyDown={onPopupKeyDown}
              style={{
                position: "fixed",
                left: `${placement.left}px`,
                top: `${placement.top}px`,
                width: `${placement.width}px`,
                maxHeight: placement.ready ? `${placement.maxHeight}px` : undefined,
                visibility: placement.ready ? undefined : "hidden",
                opacity: placement.ready ? undefined : 0,
              }}
            >
              {options.map((opt, i) => {
                const prevGroup = i > 0 ? options[i - 1]?.group : undefined;
                const showGroup = Boolean(opt.group) && opt.group !== prevGroup;
                const isSelected = opt.value === value;
                const glassI = Math.min(i, GLASS_SELECT_MOTION.maxStaggerIndex);
                const optionStyle = { "--glass-i": glassI } as CSSProperties;
                return (
                  <Fragment key={opt.value}>
                    {showGroup ? (
                      <div className="gs-group-label" role="presentation" style={optionStyle}>
                        {opt.group}
                      </div>
                    ) : null}
                    <div
                      id={`${listId}-opt-${i}`}
                      ref={(el) => {
                        if (el) optionEls.current.set(i, el);
                        else optionEls.current.delete(i);
                      }}
                      role="option"
                      aria-selected={isSelected}
                      aria-disabled={opt.disabled || undefined}
                      data-glass-option="true"
                      data-value={opt.value}
                      className={`gs-option${isSelected ? " is-selected" : ""}${
                        opt.disabled ? " is-disabled" : ""
                      }${activeIndex === i ? " is-active" : ""}`}
                      style={optionStyle}
                      onPointerDown={(e) => e.stopPropagation()}
                      onMouseEnter={() => setActive(i)}
                      onClick={(e) => {
                        e.stopPropagation();
                        chooseOption(opt, i, e.currentTarget as HTMLElement, e);
                      }}
                    >
                      <span className="gs-option-icon" aria-hidden="true">
                        {opt.icon ?? null}
                      </span>
                      <span className="gs-option-body">
                        <span className="gs-option-label">{opt.label}</span>
                        {opt.desc ? <span className="gs-option-desc">{opt.desc}</span> : null}
                      </span>
                      {opt.badge ? <span className="gs-option-badge">{opt.badge}</span> : null}
                      <span className="gs-option-check" aria-hidden="true">
                        {isSelected ? <CheckGlyph /> : null}
                      </span>
                    </div>
                  </Fragment>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
