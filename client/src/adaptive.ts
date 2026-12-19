// 自动适配 (2026-12-19, user: 用手机操作就用手机尺寸呈现):
// one shared device-tier definition for the whole canvas — home
// page, workspace framing, top bar, generator and panels all read
// the same phone / tablet / desktop split, so rotating the phone
// or dragging the window across a tier re-presents the canvas at
// that device's size instead of leaving a desktop layout squeezed
// onto a phone screen (or vice versa).
//
// Tier boundaries match the per-device saved-viewport buckets the
// canvas already used (phone <640, tablet <1100, desktop above),
// so existing saved viewports keep restoring under the same keys.

import { useEffect, useState } from "react";

export type DeviceTier = "phone" | "tablet" | "desktop";

export function tierForWidth(width: number): DeviceTier {
  if (width < 640) return "phone";
  if (width < 1100) return "tablet";
  return "desktop";
}

export const TIER_LABEL: Record<DeviceTier, string> = {
  phone: "手机",
  tablet: "平板",
  desktop: "桌面",
};

export interface TierLayout {
  // Opening frame: fit the whole board to the screen whenever the
  // fit zoom stays at or above this floor (a typical few-node
  // workflow fits whole even on a phone, presented phone-sized;
  // pinch/double-tap zooms in to read). Below it the board is a
  // huge multi-zone project that would shrink to dots, so anchor
  // its top-left at the floor zoom and let the user pan from
  // there; 适应全部 still shows everything at once.
  floorK: number;
  // A saved viewport may restore down to this zoom (the user
  // deliberately zoomed out last visit) instead of being clamped
  // back up to a desktop-readable zoom on a phone.
  restoreFloorK: number;
  // Zoom for an empty canvas, sized so a fresh node fits the
  // screen width on that device.
  emptyK: number;
  // Screen space the floating chrome owns: top bar above, slim
  // timeline dock + zoom cluster below, margin beside the rail.
  // The fit frame centers the board in what is left.
  topReserve: number;
  bottomReserve: number;
  sideReserve: number;
}

export const TIER_LAYOUT: Record<DeviceTier, TierLayout> = {
  phone: {
    floorK: 0.22,
    restoreFloorK: 0.18,
    emptyK: 0.85,
    topReserve: 68,
    bottomReserve: 112,
    sideReserve: 12,
  },
  tablet: {
    floorK: 0.3,
    restoreFloorK: 0.24,
    emptyK: 0.95,
    topReserve: 72,
    bottomReserve: 120,
    sideReserve: 14,
  },
  desktop: {
    floorK: 0.45,
    restoreFloorK: 0.35,
    emptyK: 1,
    topReserve: 76,
    bottomReserve: 128,
    sideReserve: 16,
  },
};

// Window-level tier for surfaces that are not the canvas wrap
// (home page): tracks resize + rotation live.
export function useDeviceTier(): { tier: DeviceTier; width: number } {
  const [width, setWidth] = useState(() =>
    typeof window === "undefined" ? 0 : window.innerWidth,
  );
  useEffect(() => {
    const update = () => setWidth(window.innerWidth);
    update();
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);
  return { tier: tierForWidth(width), width };
}
