// v0.10.2: canvas connection-line styling helpers.
// Color-codes each edge by what it connects (which function feeds which), and
// flags edges touching a currently generating node so the UI can animate them
// slightly faster/brighter. Pure functions so tests can check them without DOM.

/** Accent color for an edge from `fromType` → `toType`. */
export function edgeAccentColor(fromType: string, toType: string): string {
  if (fromType === "script" && toType === "image") return "#FBBF24"; // 剧本 → 资产/分镜图
  if (fromType === "image" && toType === "video") return "#22D3EE"; // 图片/参考 → 视频
  if (fromType === "video" && toType === "compose") return "#A78BFA"; // 视频 → 合成
  if (fromType === "audio" && toType === "compose") return "#34D399"; // 音频 → 合成
  if ((fromType === "image" || fromType === "script") && toType === "image") return "#60A5FA";
  return "#94A3B8"; // 默认 slate-blue
}

/** True when either endpoint is currently generating (animate brighter). */
export function edgeIsActive(fromStatus?: string, toStatus?: string): boolean {
  return fromStatus === "generating" || toStatus === "generating";
}

/** Core stroke width in screen pixels (before /k world scaling). */
export function edgeCoreWidth(args: {
  selected: boolean;
  hovered: boolean;
  highlighted: boolean;
  visible: boolean;
}): number {
  if (args.selected || args.hovered) return 2.4;
  if (args.highlighted) return 2.0;
  return args.visible ? 1.6 : 1.0;
}
