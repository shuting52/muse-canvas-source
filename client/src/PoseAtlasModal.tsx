// v0.14.11 — 参考库 modal（POSE & CHARACTER Atlas · ai-pose-gallery）。
//
// Pure CSS Liquid Glass (desert-dunes light sheet, zero <canvas>, zero WebGL2):
//   • 4 library tabs: 角色卡 / 姿势 / 服装 / 人像
//   • live search + real category/style filter chips (from MCP stats or the
//     raw dataset facets), SFW safe mode ON by default（安全模式 · 已开启）
//   • 2-column lazy thumbnail grid with shimmer + honest error state
//   • detail lightbox: HD image + metadata + tags + pose 白模/Depth toggle
//     + honest attribution (`来源：POSE & CHARACTER Atlas · 仅供学习与创作参考`)
//   • one-tap canvas actions: 加入画布 / 填入当前节点 / 复制提示词
//
// Data comes live from https://ai-pose-gallery.anhao.app/mcp (zero API key);
// when the Worker is rate-limited the data layer transparently falls back to
// the same real datasets on GitHub raw (see standalone/poseAtlas.ts).

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { useMuseBackHandler } from "./backNav";
import {
  IconArrowLeft,
  IconCheck,
  IconCharacter,
  IconCopy,
  IconImage,
  IconLayers,
  IconSearch,
  IconSparkles,
  IconX,
} from "./icons";
import {
  ATLAS_KINDS,
  ATLAS_KIND_LABEL,
  POSE_ATLAS_ATTRIBUTION,
  atlasAspectFor,
  atlasChipRows,
  atlasImageUrls,
  atlasItemSubtitle,
  atlasItemTitle,
  atlasKindHint,
  atlasNodeTitle,
  buildAtlasPrompt,
  getPoseAtlasStats,
  mergeAtlasFacets,
  searchPoseAtlas,
  type AtlasItem,
  type AtlasKind,
  type AtlasQuery,
  type AtlasSource,
  type AtlasStats,
} from "./standalone/poseAtlas";

export interface PoseAtlasPick {
  kind: AtlasKind;
  item: AtlasItem;
  useDepth: boolean;
  imageUrl: string;
  thumbnailUrl: string;
  prompt: string;
  title: string;
  aspect: ReturnType<typeof atlasAspectFor>;
}

export interface PoseAtlasSelectedNode {
  id: string;
  title: string;
  type: string;
  locked: boolean;
}

export function makeAtlasPick(item: AtlasItem, useDepth: boolean): PoseAtlasPick {
  const { imageUrl, thumbnailUrl } = atlasImageUrls(item, useDepth);
  return {
    kind: item.type,
    item,
    useDepth,
    imageUrl,
    thumbnailUrl,
    prompt: buildAtlasPrompt(item, useDepth),
    title: atlasNodeTitle(item),
    aspect: atlasAspectFor(item),
  };
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the textarea fallback */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

interface TabState {
  query: string;
  category: string;
  style: string;
  angle: string;
  tier: string;
  hairLength: string;
  hairstyle: string;
  items: AtlasItem[];
  total: number;
  loading: boolean;
  loadingMore: boolean;
  error: string;
  source: AtlasSource | null;
  loaded: boolean;
}

function emptyTab(): TabState {
  return {
    query: "",
    category: "",
    style: "",
    angle: "",
    tier: "",
    hairLength: "",
    hairstyle: "",
    items: [],
    total: 0,
    loading: false,
    loadingMore: false,
    error: "",
    source: null,
    loaded: false,
  };
}

function initialTabs(): Record<AtlasKind, TabState> {
  return {
    character: emptyTab(),
    pose: emptyTab(),
    costume: emptyTab(),
    portrait: emptyTab(),
  };
}

const PRIMARY_FIELD: Record<AtlasKind, "category" | "hairLength"> = {
  character: "category",
  pose: "category",
  costume: "category",
  portrait: "hairLength",
};

const SECONDARY_FIELD: Record<AtlasKind, "style" | "angle" | "tier" | "hairstyle"> = {
  character: "style",
  pose: "angle",
  costume: "tier",
  portrait: "hairstyle",
};

function AtlasCard({
  item,
  onOpen,
}: {
  item: AtlasItem;
  onOpen: (item: AtlasItem) => void;
}): ReactElement {
  const [state, setState] = useState<"loading" | "ok" | "error">("loading");
  const title = atlasItemTitle(item);
  const subtitle = atlasItemSubtitle(item);
  const thumb = atlasImageUrls(item).thumbnailUrl;
  return (
    <button
      type="button"
      data-atlas-item={`${item.type}:${item.id}`}
      data-atlas-kind={item.type}
      aria-label={`查看详情：${title}`}
      onClick={() => onOpen(item)}
      className="pose-atlas-card"
    >
      <span className="pose-atlas-thumb">
        {state === "loading" && <span className="atlas-shimmer" aria-hidden="true" />}
        {state === "error" ? (
          <span className="pose-atlas-thumb-error" data-atlas-thumb-error="true">
            <IconImage size={18} />
            缩略图加载失败
          </span>
        ) : (
          <img
            src={thumb}
            alt={title}
            loading="lazy"
            decoding="async"
            draggable={false}
            onLoad={() => setState("ok")}
            onError={() => setState("error")}
            className={`pose-atlas-thumb-img ${state === "ok" ? "is-ok" : ""}`}
          />
        )}
        <span className="pose-atlas-card-kind">{ATLAS_KIND_LABEL[item.type]}</span>
        {item.type === "pose" && item.depth_url && (
          <span className="pose-atlas-card-depth">Depth</span>
        )}
      </span>
      <span className="pose-atlas-card-body">
        <span className="pose-atlas-card-title">{title}</span>
        {subtitle && <span className="pose-atlas-card-sub">{subtitle}</span>}
      </span>
    </button>
  );
}

function DetailMeta({ item }: { item: AtlasItem }): ReactElement {
  const rows: Array<[string, string]> = [];
  if (item.type === "character") {
    if (item.category) rows.push(["分类", item.category]);
    if (item.style) rows.push(["画风", item.style]);
    if (item.gender) rows.push(["性别", item.gender]);
    if (item.age) rows.push(["年龄", item.age]);
    if (item.height) rows.push(["身高", item.height]);
    if (item.hair) rows.push(["发型", item.hair]);
    if (item.title) rows.push(["标题", item.title]);
  } else if (item.type === "pose") {
    if (item.pose_number) rows.push(["编号", item.pose_number]);
    if (item.system) rows.push(["体系", item.system]);
    if (item.category) rows.push(["分类", item.category]);
    if (item.angle) rows.push(["角度", item.angle]);
  } else if (item.type === "costume") {
    if (item.category) rows.push(["分类", item.category]);
    if (item.tier) rows.push(["类型", item.tier]);
    if (item.source) rows.push(["来源", item.source]);
    if (item.japanese_name) rows.push(["日文", item.japanese_name]);
  } else {
    if (item.section) rows.push(["分区", item.section]);
    if (item.hair_length) rows.push(["发长", item.hair_length]);
    if (item.hairstyle) rows.push(["发型", item.hairstyle]);
    if (item.featured) rows.push(["精选", "是"]);
    if (item.popular) rows.push(["热门", "是"]);
  }
  if (!rows.length) return <></>;
  return (
    <dl className="pose-atlas-meta-grid">
      {rows.map(([k, v]) => (
        <div key={`${k}-${v}`} className="pose-atlas-meta-item">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PoseAtlasModal({
  open,
  onClose,
  selectedNode,
  onAddToCanvas,
  onFillSelected,
  showToast,
}: {
  open: boolean;
  onClose: () => void;
  selectedNode: PoseAtlasSelectedNode | null;
  onAddToCanvas: (pick: PoseAtlasPick) => void;
  onFillSelected: (pick: PoseAtlasPick) => void;
  showToast?: (msg: string) => void;
}): ReactElement | null {
  const [tab, setTab] = useState<AtlasKind>("character");
  const [safeMode, setSafeMode] = useState(true);
  const [tabs, setTabs] = useState<Record<AtlasKind, TabState>>(initialTabs);
  const [stats, setStats] = useState<AtlasStats | null>(null);
  const [detail, setDetail] = useState<AtlasItem | null>(null);
  const [useDepth, setUseDepth] = useState(false);
  const [detailImg, setDetailImg] = useState<"loading" | "ok" | "error">("loading");
  const [detailImgAttempt, setDetailImgAttempt] = useState(0);
  const [copied, setCopied] = useState(false);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const safeRef = useRef(safeMode);
  safeRef.current = safeMode;
  const statsReqRef = useRef(false);
  const seqRef = useRef<Record<AtlasKind, number>>({
    character: 0,
    pose: 0,
    costume: 0,
    portrait: 0,
  });
  const abortRef = useRef<Partial<Record<AtlasKind, AbortController>>>({});
  const debounceRef = useRef<Partial<Record<AtlasKind, number>>>({});
  const copyTimerRef = useRef<number | undefined>(undefined);

  const fetchTab = useCallback(
    async (
      kind: AtlasKind,
      append: boolean,
      override?: Partial<TabState>,
      safeOverride?: boolean,
    ): Promise<void> => {
      const base = { ...tabsRef.current[kind], ...(override ?? {}) };
      const safe = safeOverride ?? safeRef.current;
      const seq = (seqRef.current[kind] ?? 0) + 1;
      seqRef.current[kind] = seq;
      try {
        abortRef.current[kind]?.abort();
      } catch {
        /* already settled */
      }
      const ctrl = new AbortController();
      abortRef.current[kind] = ctrl;
      const limit = 20;
      const q: AtlasQuery = {
        query: base.query.trim() || undefined,
        category: base.category || undefined,
        style: kind === "character" ? base.style || undefined : undefined,
        angle: kind === "pose" ? base.angle || undefined : undefined,
        tier: kind === "costume" ? base.tier || undefined : undefined,
        hairLength: kind === "portrait" ? base.hairLength || undefined : undefined,
        hairstyle: kind === "portrait" ? base.hairstyle || undefined : undefined,
        offset: append ? base.items.length : 0,
        limit,
      };
      setTabs((prev) => ({
        ...prev,
        [kind]: {
          ...prev[kind],
          loading: !append,
          loadingMore: append,
          error: "",
          ...(append ? {} : { items: [], total: 0 }),
        },
      }));
      try {
        const res = await searchPoseAtlas(kind, q, safe, ctrl.signal);
        if (seqRef.current[kind] !== seq) return;
        setTabs((prev) => {
          const cur = prev[kind];
          const items = append
            ? [
                ...cur.items,
                ...res.items.filter(
                  (it) => !cur.items.some((x) => x.id === it.id && x.type === it.type),
                ),
              ]
            : res.items;
          return {
            ...prev,
            [kind]: {
              ...cur,
              items,
              total: res.totalMatched,
              loading: false,
              loadingMore: false,
              error: "",
              source: res.source,
              loaded: true,
            },
          };
        });
        if (res.facets) {
          setStats((prev) => mergeAtlasFacets(prev, res.facets));
        }
      } catch (err) {
        if (
          (err && typeof err === "object" && (err as { name?: string }).name === "AbortError") ||
          seqRef.current[kind] !== seq
        ) {
          return;
        }
        setTabs((prev) => ({
          ...prev,
          [kind]: {
            ...prev[kind],
            loading: false,
            loadingMore: false,
            error: err instanceof Error ? err.message : "加载失败",
            loaded: true,
          },
        }));
      }
    },
    [],
  );

  // Open: try MCP stats once per mount; load the active tab's first page.
  useEffect(() => {
    if (!open) {
      setDetail(null);
      return;
    }
    if (!statsReqRef.current) {
      statsReqRef.current = true;
      const ctrl = new AbortController();
      void getPoseAtlasStats(ctrl.signal)
        .then((res) => {
          if (res) setStats((prev) => (prev ? mergeAtlasFacets(prev, res) ?? res : res));
        })
        .catch(() => {
          /* fallback facets will fill chips as tabs load */
        });
    }
    const cur = tabsRef.current[tab];
    if (!cur.loaded && !cur.loading) void fetchTab(tab, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);

  // Abort in-flight requests + timers when the modal unmounts.
  useEffect(
    () => () => {
      for (const kind of ATLAS_KINDS) {
        try {
          abortRef.current[kind]?.abort();
        } catch {
          /* ignore */
        }
        const timer = debounceRef.current[kind];
        if (timer) window.clearTimeout(timer);
      }
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    },
    [],
  );

  // Android hardware / gesture back: detail → grid → close modal.
  useMuseBackHandler(() => {
    if (!open) return false;
    if (detail) {
      setDetail(null);
      return true;
    }
    onClose();
    return true;
  });

  // Escape: detail → grid → close modal.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (detail) setDetail(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, detail, onClose]);

  const setField = useCallback(
    (
      kind: AtlasKind,
      patch: Partial<TabState>,
      opts?: { debounce?: boolean; append?: boolean },
    ): void => {
      setTabs((prev) => ({ ...prev, [kind]: { ...prev[kind], ...patch } }));
      const pending = debounceRef.current[kind];
      if (pending) {
        window.clearTimeout(pending);
        debounceRef.current[kind] = undefined;
      }
      if (opts?.debounce) {
        debounceRef.current[kind] = window.setTimeout(() => {
          debounceRef.current[kind] = undefined;
          void fetchTab(kind, false);
        }, 350);
      } else {
        void fetchTab(kind, false, patch, undefined);
      }
    },
    [fetchTab],
  );

  const switchTab = useCallback(
    (kind: AtlasKind): void => {
      setTab(kind);
      setDetail(null);
      const cur = tabsRef.current[kind];
      if (!cur.loaded && !cur.loading) void fetchTab(kind, false);
    },
    [fetchTab],
  );

  const toggleSafe = useCallback((): void => {
    const next = !safeRef.current;
    safeRef.current = next;
    setSafeMode(next);
    for (const kind of ATLAS_KINDS) {
      seqRef.current[kind] = (seqRef.current[kind] ?? 0) + 1;
      try {
        abortRef.current[kind]?.abort();
      } catch {
        /* ignore */
      }
      const timer = debounceRef.current[kind];
      if (timer) {
        window.clearTimeout(timer);
        debounceRef.current[kind] = undefined;
      }
    }
    setTabs((prev) => {
      const nextTabs = { ...prev };
      for (const kind of ATLAS_KINDS) {
        nextTabs[kind] = {
          ...prev[kind],
          items: [],
          total: 0,
          loaded: false,
          loading: false,
          loadingMore: false,
          error: "",
        };
      }
      return nextTabs;
    });
    void fetchTab(tab, false, { items: [], total: 0 }, next);
  }, [fetchTab, tab]);

  const openDetail = useCallback((item: AtlasItem): void => {
    setDetail(item);
    setUseDepth(false);
    setDetailImg("loading");
    setDetailImgAttempt(0);
    setCopied(false);
  }, []);

  const active = tabs[tab];
  const chipRows = useMemo(() => atlasChipRows(tab, stats), [tab, stats]);

  const tabCount = useCallback(
    (kind: AtlasKind): number | null => {
      if (!stats) return null;
      const t = stats.totals;
      if (kind === "character") return t.characters || null;
      if (kind === "pose") return t.poses_sfw || t.poses_total || null;
      if (kind === "costume") return t.costumes_sfw || t.costumes_total || null;
      return t.portraits || null;
    },
    [stats],
  );

  const picked = useMemo(
    () => (detail ? makeAtlasPick(detail, useDepth) : null),
    [detail, useDepth],
  );

  const handleCopy = useCallback(
    async (text: string): Promise<void> => {
      const ok = await copyText(text);
      if (!ok) {
        showToast?.("复制失败，请长按提示词手动复制");
        return;
      }
      setCopied(true);
      showToast?.("已复制中文提示词");
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1600);
    },
    [showToast],
  );

  if (!open) return null;

  const detailUrls = detail ? atlasImageUrls(detail, useDepth) : null;
  const sourceLabel =
    active.source === "mcp"
      ? "数据源：MCP 实时接口"
      : active.source === "fallback"
        ? "数据源：GitHub 原仓真实数据（MCP 限流自动切换）"
        : active.loading
          ? "正在连接 POSE & CHARACTER Atlas…"
          : "";

  return (
    <div
      className="lg-modal-scrim fixed inset-0 z-[80] flex items-center justify-center p-3"
      role="presentation"
      data-pose-atlas-modal="true"
      onClick={onClose}
    >
      <div
        className="lg-modal-sheet pose-atlas-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="参考库 · POSE & CHARACTER Atlas"
        data-liquid-glass="modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* ---------- header ---------- */}
        <div className="lg-modal-head pose-atlas-head">
          {detail ? (
            <button
              type="button"
              aria-label="返回参考库列表"
              className="pose-atlas-back"
              onClick={() => setDetail(null)}
            >
              <IconArrowLeft size={15} />
            </button>
          ) : (
            <span className="pose-atlas-badge" aria-hidden="true">
              <IconCharacter size={16} />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="lg-modal-title">
              {detail ? atlasItemTitle(detail) : "参考库"}
            </h2>
            <p className="pose-atlas-sub">
              {detail
                ? `${ATLAS_KIND_LABEL[detail.type]} · POSE & CHARACTER Atlas`
                : "POSE & CHARACTER Atlas · 角色卡 / 姿势 / 服装 / 人像"}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭参考库"
            className="lg-modal-close"
            onClick={onClose}
          >
            <IconX size={15} />
          </button>
        </div>

        {/* ---------- grid view controls ---------- */}
        {!detail && (
          <div className="pose-atlas-controls">
            <div className="pose-atlas-tabs" role="tablist" aria-label="参考库分类">
              {ATLAS_KINDS.map((kind) => {
                const count = tabCount(kind);
                return (
                  <button
                    key={kind}
                    type="button"
                    role="tab"
                    data-atlas-tab={kind}
                    aria-selected={tab === kind}
                    aria-label={`${ATLAS_KIND_LABEL[kind]}${count ? `（${count}）` : ""}`}
                    onClick={() => switchTab(kind)}
                    className={`pose-atlas-tab ${tab === kind ? "is-active" : ""}`}
                  >
                    <span>{ATLAS_KIND_LABEL[kind]}</span>
                    {count ? <span className="pose-atlas-tab-count">{count}</span> : null}
                  </button>
                );
              })}
            </div>

            <div className="pose-atlas-search-row">
              <div className="pose-atlas-search">
                <span className="pose-atlas-search-icon" aria-hidden="true">
                  <IconSearch size={13} />
                </span>
                <input
                  aria-label={`搜索${ATLAS_KIND_LABEL[tab]}`}
                  value={active.query}
                  placeholder={atlasKindHint(tab)}
                  onChange={(e) => setField(tab, { query: e.target.value }, { debounce: true })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      setField(tab, { query: e.currentTarget.value });
                    }
                  }}
                  className="pose-atlas-search-input"
                />
                {active.query && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    className="pose-atlas-search-clear"
                    onClick={() => setField(tab, { query: "" })}
                  >
                    <IconX size={11} />
                  </button>
                )}
              </div>
              <button
                type="button"
                aria-label={
                  safeMode ? "安全模式：已开启，点击关闭" : "安全模式：已关闭，点击开启"
                }
                aria-pressed={safeMode}
                data-atlas-sfw={safeMode ? "on" : "off"}
                onClick={toggleSafe}
                className={`pose-atlas-sfw ${safeMode ? "is-on" : "is-off"}`}
              >
                <span className="pose-atlas-sfw-dot" aria-hidden="true" />
                {safeMode ? "安全模式 · 已开启" : "安全模式 · 已关闭"}
              </button>
            </div>

            <div
              className="pose-atlas-chips"
              role="group"
              aria-label={`${chipRows.primaryLabel}筛选`}
            >
              <span className="pose-atlas-chips-label">{chipRows.primaryLabel}</span>
              {chipRows.primary.map((chip) => {
                const field = PRIMARY_FIELD[tab];
                const selected = active[field] === chip.value;
                return (
                  <button
                    key={`p-${chip.value || "all"}`}
                    type="button"
                    aria-label={`${chipRows.primaryLabel}筛选：${chip.label}${chip.count ? `（${chip.count}）` : ""}`}
                    aria-pressed={selected}
                    onClick={() => setField(tab, { [field]: chip.value })}
                    className={`pose-atlas-chip ${selected ? "is-active" : ""}`}
                  >
                    {chip.label}
                    {chip.count ? (
                      <span className="pose-atlas-chip-count">{chip.count}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            <div
              className="pose-atlas-chips"
              role="group"
              aria-label={`${chipRows.secondaryLabel}筛选`}
            >
              <span className="pose-atlas-chips-label">{chipRows.secondaryLabel}</span>
              {chipRows.secondary.map((chip) => {
                const field = SECONDARY_FIELD[tab];
                const selected = active[field] === chip.value;
                return (
                  <button
                    key={`s-${chip.value || "all"}`}
                    type="button"
                    aria-label={`${chipRows.secondaryLabel}筛选：${chip.label}${chip.count ? `（${chip.count}）` : ""}`}
                    aria-pressed={selected}
                    onClick={() => setField(tab, { [field]: chip.value })}
                    className={`pose-atlas-chip ${selected ? "is-active" : ""}`}
                  >
                    {chip.label}
                    {chip.count ? (
                      <span className="pose-atlas-chip-count">{chip.count}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <div className="pose-atlas-meta" role="status">
              <span data-atlas-source={active.source ?? "none"}>{sourceLabel}</span>
              {active.loaded && !active.error && (
                <span className="pose-atlas-total">
                  共 {active.total.toLocaleString("en-US")} 条
                </span>
              )}
            </div>
          </div>
        )}

        {/* ---------- grid body ---------- */}
        {!detail && (
          <div className="lg-modal-body pose-atlas-body">
            {active.loading && active.items.length === 0 ? (
              <div className="pose-atlas-grid" aria-busy="true" aria-label="正在加载参考资产">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="pose-atlas-card pose-atlas-card-skeleton">
                    <span className="pose-atlas-thumb">
                      <span className="atlas-shimmer" aria-hidden="true" />
                    </span>
                    <span className="pose-atlas-card-body">
                      <span className="pose-atlas-skel-line" />
                      <span className="pose-atlas-skel-line is-short" />
                    </span>
                  </div>
                ))}
              </div>
            ) : active.error && active.items.length === 0 ? (
              <div className="pose-atlas-empty" role="alert" data-atlas-error="true">
                <span className="pose-atlas-empty-icon" aria-hidden="true">
                  <IconImage size={22} />
                </span>
                <p className="pose-atlas-empty-title">参考库暂时不可用</p>
                <p className="pose-atlas-empty-desc">
                  MCP 端点与 GitHub 原始数据源都无法连接（可能离线或被限流）：{active.error}
                </p>
                <button
                  type="button"
                  aria-label="重试加载参考库"
                  className="pose-atlas-retry"
                  onClick={() => void fetchTab(tab, false)}
                >
                  重试
                </button>
              </div>
            ) : active.items.length === 0 && active.loaded ? (
              <div className="pose-atlas-empty">
                <span className="pose-atlas-empty-icon" aria-hidden="true">
                  <IconSearch size={22} />
                </span>
                <p className="pose-atlas-empty-title">没有找到匹配的参考资产</p>
                <p className="pose-atlas-empty-desc">换个关键词，或点「全部」清除筛选再试。</p>
              </div>
            ) : (
              <>
                <div className="pose-atlas-grid" role="list" aria-label="参考资产列表">
                  {active.items.map((item) => (
                    <AtlasCard
                      key={`${item.type}:${item.id}`}
                      item={item}
                      onOpen={openDetail}
                    />
                  ))}
                </div>
                {active.loadingMore && (
                  <p className="pose-atlas-loading-more" role="status">
                    正在加载更多…
                  </p>
                )}
                {!active.loadingMore && active.items.length < active.total && (
                  <button
                    type="button"
                    aria-label="加载更多参考资产"
                    className="pose-atlas-more"
                    onClick={() => void fetchTab(tab, true)}
                  >
                    加载更多（已显示 {active.items.length} / 共{" "}
                    {active.total.toLocaleString("en-US")}）
                  </button>
                )}
                {active.error && active.items.length > 0 && (
                  <p role="alert" className="pose-atlas-inline-error">
                    加载更多失败：{active.error}
                  </p>
                )}
              </>
            )}
            <p className="pose-atlas-attr">{POSE_ATLAS_ATTRIBUTION}</p>
          </div>
        )}

        {/* ---------- detail body ---------- */}
        {detail && detailUrls && (
          <>
            <div className="lg-modal-body pose-atlas-body pose-atlas-detail">
              <div className="pose-atlas-hd-wrap" data-atlas-detail-image>
                {detailImg === "loading" && (
                  <span className="atlas-shimmer" aria-hidden="true" />
                )}
                {detailImg === "error" ? (
                  <div className="pose-atlas-hd-error" role="alert">
                    <p>大图加载失败（网络不稳或资源被限流）</p>
                    <button
                      type="button"
                      aria-label="重新加载大图"
                      className="pose-atlas-retry"
                      onClick={() => {
                        setDetailImg("loading");
                        setDetailImgAttempt((n) => n + 1);
                      }}
                    >
                      重新加载大图
                    </button>
                  </div>
                ) : (
                  <img
                    key={`${detailUrls.imageUrl}-${detailImgAttempt}`}
                    src={detailUrls.imageUrl}
                    alt={atlasItemTitle(detail)}
                    draggable={false}
                    onLoad={() => setDetailImg("ok")}
                    onError={() => setDetailImg("error")}
                    className={`pose-atlas-hd ${detailImg === "ok" ? "is-ok" : ""}`}
                  />
                )}
              </div>

              {detail.type === "pose" && detail.depth_url && (
                <div className="pose-atlas-depth" role="group" aria-label="姿势图模式">
                  <button
                    type="button"
                    aria-pressed={!useDepth}
                    data-atlas-depth="mannequin"
                    onClick={() => {
                      setUseDepth(false);
                      setDetailImg("loading");
                      setDetailImgAttempt((n) => n + 1);
                    }}
                    className={`pose-atlas-depth-btn ${!useDepth ? "is-active" : ""}`}
                  >
                    白模
                  </button>
                  <button
                    type="button"
                    aria-pressed={useDepth}
                    data-atlas-depth="depth"
                    onClick={() => {
                      setUseDepth(true);
                      setDetailImg("loading");
                      setDetailImgAttempt((n) => n + 1);
                    }}
                    className={`pose-atlas-depth-btn ${useDepth ? "is-active" : ""}`}
                  >
                    Depth 深度图
                  </button>
                  <span className="pose-atlas-depth-hint">白模 / Depth 双图均来自真实数据</span>
                </div>
              )}

              <p className="pose-atlas-detail-title">{atlasItemTitle(detail)}</p>
              <DetailMeta item={detail} />
              {detail.outfit_summary && (
                <p className="pose-atlas-summary">{detail.outfit_summary}</p>
              )}
              {detail.english_keywords && (
                <p className="pose-atlas-keywords">英文关键词：{detail.english_keywords}</p>
              )}
              {!!detail.tags?.length && (
                <div className="pose-atlas-tags" aria-label="标签">
                  {detail.tags.slice(0, 24).map((tag) => (
                    <span key={tag} className="pose-atlas-tag">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
              {!!detail.palette?.length && (
                <div className="pose-atlas-tags" aria-label="配色">
                  {detail.palette.map((color) => (
                    <span key={color} className="pose-atlas-palette">
                      {color}
                    </span>
                  ))}
                </div>
              )}
              {picked && (
                <div className="pose-atlas-prompt" aria-label="中文提示词">
                  <span className="pose-atlas-prompt-label">中文提示词</span>
                  <p>{picked.prompt}</p>
                </div>
              )}
              <p className="pose-atlas-target">
                {selectedNode
                  ? `当前选中节点：${selectedNode.title}${selectedNode.locked ? "（已锁定，解锁后才能填入）" : ""}`
                  : "未选中画布节点：点「加入画布」新建参考图节点"}
              </p>
              <p className="pose-atlas-attr">{POSE_ATLAS_ATTRIBUTION}</p>
              {detail.license && <p className="pose-atlas-license">{detail.license}</p>}
            </div>

            {/* ---------- one-tap canvas actions ---------- */}
            <div className="pose-atlas-actions" role="group" aria-label="加入画布操作">
              <button
                type="button"
                aria-label="复制提示词"
                className="pose-atlas-btn pose-atlas-btn-ghost"
                onClick={() => picked && void handleCopy(picked.prompt)}
              >
                {copied ? <IconCheck size={13} /> : <IconCopy size={13} />}
                <span>{copied ? "已复制" : "复制提示词"}</span>
              </button>
              <button
                type="button"
                aria-label="填入当前节点"
                disabled={!selectedNode || selectedNode.locked || !picked}
                title={
                  !selectedNode
                    ? "先在画布上选中一个节点"
                    : selectedNode.locked
                      ? "当前节点已锁定，解锁后才能填入"
                      : `把参考图与中文提示词填入「${selectedNode.title}」`
                }
                className="pose-atlas-btn pose-atlas-btn-soft"
                onClick={() => {
                  if (!picked) return;
                  onFillSelected(picked);
                  onClose();
                }}
              >
                <IconLayers size={13} />
                <span>填入当前节点</span>
              </button>
              <button
                type="button"
                aria-label="加入画布"
                disabled={!picked}
                className="pose-atlas-btn pose-atlas-btn-primary"
                onClick={() => {
                  if (!picked) return;
                  onAddToCanvas(picked);
                  onClose();
                }}
              >
                <IconSparkles size={13} />
                <span>加入画布</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
