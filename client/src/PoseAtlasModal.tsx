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
  IconTrash,
  IconUpload,
  IconUser,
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
  buildAtlasMixPrompt,
  buildAtlasPrompt,
  buildAtlasThreeViewPrompt,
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

/** v0.14.12 — 合成台：一个参考槽（本地照片或参考库选用）。 */
export type PoseAtlasComposeSlot = {
  role: "face" | "portrait" | "outfit" | "pose" | "characterRef" | "character";
  title: string;
  prompt: string;
  imageUrl?: string;
  thumbUrl?: string;
  file?: File;
  useDepth?: boolean;
};

/** v0.14.12 — 合成台：一键送入画布并生成（muse-image-2.0）。 */
export type PoseAtlasComposeRequest = {
  mode: "three-view" | "mix";
  title: string;
  prompt: string;
  aspect: "16:9" | "9:16";
  slots: PoseAtlasComposeSlot[];
};

type AtlasTab = AtlasKind | "compose";
type ComposeMode = "three-view" | "mix";
type ComposePickTarget = "characterRef" | "portrait" | "costume" | "pose" | "character";
type ComposePhoto = { file: File; previewUrl: string; name: string };

const COMPOSE_USE_LABEL: Record<ComposePickTarget, string> = {
  characterRef: "选用为角色卡版式",
  portrait: "选用为人像",
  costume: "选用为服装参考",
  pose: "选用为姿势参考",
  character: "选用为角色卡风格",
};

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
  pickerKind = null,
  onPick,
  onComposeGenerate,
}: {
  open: boolean;
  onClose: () => void;
  selectedNode: PoseAtlasSelectedNode | null;
  onAddToCanvas: (pick: PoseAtlasPick) => void;
  onFillSelected: (pick: PoseAtlasPick) => void;
  showToast?: (msg: string) => void;
  /** v0.14.12: picker mode used inside 视频复刻 — opens on this tab. */
  pickerKind?: AtlasKind | null;
  /** v0.14.12: picker mode callback — selecting fills the 视频复刻 reference slot. */
  onPick?: (pick: PoseAtlasPick) => void;
  /** v0.14.12 合成台: 一键送入画布并生成（muse-image-2.0）。 */
  onComposeGenerate?: (req: PoseAtlasComposeRequest) => Promise<void> | void;
}): ReactElement | null {
  const picker = Boolean(onPick);
  const [tab, setTab] = useState<AtlasTab>("character");
  const pickerKindRef = useRef<AtlasKind | null>(null);
  // ---- v0.14.12 合成台 state ----
  const [composeMode, setComposeMode] = useState<ComposeMode>("three-view");
  const [composeFace, setComposeFace] = useState<ComposePhoto | null>(null);
  const [composeFaceRef, setComposeFaceRef] = useState<PoseAtlasPick | null>(null);
  const [composePortrait, setComposePortrait] = useState<PoseAtlasPick | null>(null);
  const [composePortraitPhoto, setComposePortraitPhoto] = useState<ComposePhoto | null>(null);
  const [composeCostume, setComposeCostume] = useState<PoseAtlasPick | null>(null);
  const [composeCostumePhoto, setComposeCostumePhoto] = useState<ComposePhoto | null>(null);
  const [composePose, setComposePose] = useState<PoseAtlasPick | null>(null);
  const [composePosePhoto, setComposePosePhoto] = useState<ComposePhoto | null>(null);
  const [composeCharacter, setComposeCharacter] = useState<PoseAtlasPick | null>(null);
  const [composePickTarget, setComposePickTarget] = useState<ComposePickTarget | null>(null);
  const [composeBusy, setComposeBusy] = useState(false);
  const [composeError, setComposeError] = useState("");
  const composePhotoUrlsRef = useRef<string[]>([]);
  const composeFaceInputRef = useRef<HTMLInputElement | null>(null);
  const composePortraitInputRef = useRef<HTMLInputElement | null>(null);
  const composeCostumeInputRef = useRef<HTMLInputElement | null>(null);
  const composePoseInputRef = useRef<HTMLInputElement | null>(null);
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

  // v0.14.12 picker mode: jump to the requested library tab on open.
  useEffect(() => {
    if (!open) {
      pickerKindRef.current = null;
      return;
    }
    if (pickerKind && pickerKindRef.current !== pickerKind) {
      pickerKindRef.current = pickerKind;
      setTab(pickerKind);
      setDetail(null);
    }
  }, [open, pickerKind]);

  // v0.14.12 compose: revoke local photo preview URLs on unmount.
  useEffect(
    () => () => {
      for (const u of composePhotoUrlsRef.current) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          /* ignore */
        }
      }
      composePhotoUrlsRef.current = [];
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
    if (tab === "compose") return;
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
    (kind: AtlasKind | "compose"): void => {
      setTab(kind);
      setDetail(null);
      if (kind === "compose") return;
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
    if (tab !== "compose") void fetchTab(tab, false, { items: [], total: 0 }, next);
  }, [fetchTab, tab]);

  const openDetail = useCallback((item: AtlasItem): void => {
    setDetail(item);
    setUseDepth(false);
    setDetailImg("loading");
    setDetailImgAttempt(0);
    setCopied(false);
  }, []);

  const activeKind: AtlasKind = tab === "compose" ? "character" : tab;
  const active = tabs[activeKind];
  const chipRows = useMemo(() => atlasChipRows(activeKind, stats), [activeKind, stats]);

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

  // ---- v0.14.12 合成台 helpers ----
  const makeComposePhoto = useCallback((file: File): ComposePhoto => {
    const previewUrl = URL.createObjectURL(file);
    composePhotoUrlsRef.current.push(previewUrl);
    return { file, previewUrl, name: file.name };
  }, []);

  const dropComposePhoto = (cur: ComposePhoto | null) => {
    if (!cur) return;
    try {
      URL.revokeObjectURL(cur.previewUrl);
    } catch {
      /* ignore */
    }
  };

  const enterComposePick = (target: ComposePickTarget, kind: AtlasKind) => {
    setComposeError("");
    setComposePickTarget(target);
    switchTab(kind);
  };

  const applyComposePick = (pick: PoseAtlasPick) => {
    const target = composePickTarget;
    if (!target) return;
    if (target === "characterRef") setComposeFaceRef(pick);
    else if (target === "portrait") {
      dropComposePhoto(composePortraitPhoto);
      setComposePortraitPhoto(null);
      setComposePortrait(pick);
    } else if (target === "costume") {
      dropComposePhoto(composeCostumePhoto);
      setComposeCostumePhoto(null);
      setComposeCostume(pick);
    } else if (target === "pose") {
      dropComposePhoto(composePosePhoto);
      setComposePosePhoto(null);
      setComposePose(pick);
    } else if (target === "character") setComposeCharacter(pick);
    setComposePickTarget(null);
    setDetail(null);
    setTab("compose");
  };

  const composePrompt = useMemo(() => {
    if (composeMode === "three-view") {
      return buildAtlasThreeViewPrompt({
        characterRef: composeFaceRef
          ? { title: composeFaceRef.title, prompt: composeFaceRef.prompt }
          : null,
      });
    }
    return buildAtlasMixPrompt({
      portrait: composePortrait
        ? { source: "atlas", title: composePortrait.title, prompt: composePortrait.prompt }
        : composePortraitPhoto
          ? { source: "photo", title: composePortraitPhoto.name }
          : null,
      outfit: composeCostume
        ? { source: "atlas", title: composeCostume.title, prompt: composeCostume.prompt }
        : composeCostumePhoto
          ? { source: "photo", title: composeCostumePhoto.name }
          : null,
      pose: composePose
        ? {
            source: "atlas",
            title: composePose.title,
            prompt: composePose.prompt,
            useDepth: composePose.useDepth,
          }
        : composePosePhoto
          ? { source: "photo", title: composePosePhoto.name }
          : null,
      character: composeCharacter
        ? { source: "atlas", title: composeCharacter.title, prompt: composeCharacter.prompt }
        : null,
    });
  }, [
    composeMode,
    composeFaceRef,
    composePortrait,
    composePortraitPhoto,
    composeCostume,
    composeCostumePhoto,
    composePose,
    composePosePhoto,
    composeCharacter,
  ]);

  const composeSlots = useMemo<PoseAtlasComposeSlot[]>(() => {
    const slots: PoseAtlasComposeSlot[] = [];
    if (composeMode === "three-view") {
      if (composeFace) {
        slots.push({
          role: "face",
          title: "我的照片（身份锁）",
          prompt:
            "用户上传的真实照片：以这张照片中人物的面部五官、脸型、发型、神态与肤色为唯一身份锚，严格保持是同一个人。",
          file: composeFace.file,
        });
      }
      if (composeFaceRef) {
        slots.push({
          role: "characterRef",
          title: `参考角色卡版式 · ${composeFaceRef.title}`,
          prompt: composeFaceRef.prompt,
          imageUrl: composeFaceRef.imageUrl,
          thumbUrl: composeFaceRef.thumbnailUrl,
        });
      }
      return slots;
    }
    if (composePortrait) {
      slots.push({
        role: "portrait",
        title: `人像 · ${composePortrait.title}`,
        prompt: `人物身份锚（参考库人像）：${composePortrait.prompt}`,
        imageUrl: composePortrait.imageUrl,
        thumbUrl: composePortrait.thumbnailUrl,
      });
    } else if (composePortraitPhoto) {
      slots.push({
        role: "portrait",
        title: `我的照片 · ${composePortraitPhoto.name}`,
        prompt: "用户上传的真实照片：以这张照片中人物的面部五官、脸型、发型、神态为唯一身份锚，严格保持是同一个人。",
        file: composePortraitPhoto.file,
      });
    }
    if (composeCostume) {
      slots.push({
        role: "outfit",
        title: `服装 · ${composeCostume.title}`,
        prompt: `服装参考（参考库服装）：${composeCostume.prompt}`,
        imageUrl: composeCostume.imageUrl,
        thumbUrl: composeCostume.thumbnailUrl,
      });
    } else if (composeCostumePhoto) {
      slots.push({
        role: "outfit",
        title: `服装参考 · ${composeCostumePhoto.name}`,
        prompt: "用户上传的服装参考图：把人物服装换成参考中的款式、配色、面料与细节。",
        file: composeCostumePhoto.file,
      });
    }
    if (composePose) {
      slots.push({
        role: "pose",
        title: `姿势${composePose.useDepth ? "（Depth 深度图）" : ""} · ${composePose.title}`,
        prompt: `姿势参考（参考库姿势${composePose.useDepth ? " · Depth 深度图" : ""}）：${composePose.prompt}`,
        imageUrl: composePose.imageUrl,
        thumbUrl: composePose.thumbnailUrl,
        useDepth: composePose.useDepth,
      });
    } else if (composePosePhoto) {
      slots.push({
        role: "pose",
        title: `姿势参考 · ${composePosePhoto.name}`,
        prompt: "用户上传的姿势参考图：按参考图的姿势、肢体朝向、镜头景别与构图复现。",
        file: composePosePhoto.file,
      });
    }
    if (composeCharacter) {
      slots.push({
        role: "character",
        title: `角色卡风格 · ${composeCharacter.title}`,
        prompt: `角色卡风格参考：${composeCharacter.prompt}`,
        imageUrl: composeCharacter.imageUrl,
        thumbUrl: composeCharacter.thumbnailUrl,
      });
    }
    return slots;
  }, [
    composeMode,
    composeFace,
    composeFaceRef,
    composePortrait,
    composePortraitPhoto,
    composeCostume,
    composeCostumePhoto,
    composePose,
    composePosePhoto,
    composeCharacter,
  ]);

  const handleComposeGenerate = async (): Promise<void> => {
    if (composeBusy || !onComposeGenerate) return;
    if (composeMode === "three-view" && !composeFace) {
      setComposeError("先上传「我的照片」作为身份锚");
      return;
    }
    if (!composeSlots.length) {
      setComposeError("先上传照片或从参考库选用至少一个素材");
      return;
    }
    setComposeBusy(true);
    setComposeError("");
    try {
      await onComposeGenerate({
        mode: composeMode,
        title: composeMode === "three-view" ? "同款三视图 · 角色设定卡" : "自由组合合成",
        prompt: composePrompt,
        aspect: composeMode === "three-view" ? "16:9" : "9:16",
        slots: composeSlots,
      });
      showToast?.(
        composeMode === "three-view"
          ? "同款三视图已送入画布并开始生成（muse-image-2.0）"
          : "自由组合合成已送入画布并开始生成（muse-image-2.0）",
      );
      onClose();
    } catch (e) {
      setComposeError(e instanceof Error ? e.message : "送入画布失败，请重试");
    } finally {
      setComposeBusy(false);
    }
  };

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
      data-pose-atlas-picker={picker ? "true" : undefined}
      style={picker ? { zIndex: 90 } : undefined}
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
              {detail ? atlasItemTitle(detail) : tab === "compose" ? "合成台" : "参考库"}
            </h2>
            <p className="pose-atlas-sub">
              {picker
                ? detail
                  ? `从参考库选用 · ${ATLAS_KIND_LABEL[detail.type]}`
                  : `从参考库选择 · ${ATLAS_KIND_LABEL[activeKind]}`
                : detail
                  ? `${ATLAS_KIND_LABEL[detail.type]} · POSE & CHARACTER Atlas`
                  : tab === "compose"
                    ? "POSE & CHARACTER Atlas · 同款三视图 / 自由组合合成"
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

        {/* ---------- v0.14.12 合成台 (5th tab: 同款三视图 / 自由组合合成) ---------- */}
        {tab === "compose" && (
          <>
            <div className="pose-atlas-controls pose-compose-controls">
              <div className="pose-compose-modes" role="tablist" aria-label="合成模式">
                <button
                  type="button"
                  role="tab"
                  aria-selected={composeMode === "three-view"}
                  data-compose-mode="three-view"
                  aria-label="同款三视图模式"
                  onClick={() => {
                    setComposeMode("three-view");
                    setComposeError("");
                  }}
                  className={`pose-compose-mode-btn ${composeMode === "three-view" ? "is-active" : ""}`}
                >
                  同款三视图
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={composeMode === "mix"}
                  data-compose-mode="mix"
                  aria-label="自由组合合成模式"
                  onClick={() => {
                    setComposeMode("mix");
                    setComposeError("");
                  }}
                  className={`pose-compose-mode-btn ${composeMode === "mix" ? "is-active" : ""}`}
                >
                  自由组合合成
                </button>
              </div>
            </div>
            <div className="lg-modal-body pose-atlas-body pose-compose-body">
              {composeMode === "three-view" ? (
                <>
                  <p className="pose-compose-lead">
                    上传 1 张「我的照片」，自动生成 <b>3:2 横版角色设定卡</b>：正面 / 侧面 / 背面完整全身三视图 +
                    右侧服装单品拆解与材质特写 + 5 色色卡，严格保持我的照片面部五官 / 发型 / 神态一致，无文字水印。
                  </p>
                  <input
                    ref={composeFaceInputRef}
                    type="file"
                    accept="image/*"
                    aria-label="上传我的照片（相册）"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      dropComposePhoto(composeFace);
                      setComposeFace(makeComposePhoto(f));
                      setComposeError("");
                    }}
                  />
                  <div className="pose-compose-slot" data-compose-slot="face">
                    <div className="pose-compose-slot-head">
                      <span className="pose-compose-slot-title">① 上传我的照片</span>
                      <span className="pose-compose-tag is-required">必选 · 身份锚</span>
                    </div>
                    {composeFace ? (
                      <div className="pose-compose-photo">
                        <img
                          src={composeFace.previewUrl}
                          alt="我的照片预览"
                          className="pose-compose-photo-img"
                        />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/85">
                          {composeFace.name}
                        </span>
                        <button
                          type="button"
                          aria-label="换成另一张我的照片"
                          onClick={() => composeFaceInputRef.current?.click()}
                          className="pose-compose-mini-btn"
                        >
                          换图
                        </button>
                        <button
                          type="button"
                          aria-label="移除我的照片"
                          onClick={() => {
                            dropComposePhoto(composeFace);
                            setComposeFace(null);
                          }}
                          className="pose-compose-mini-btn"
                        >
                          <IconTrash size={11} />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label="上传我的照片"
                        data-compose-upload="face"
                        onClick={() => composeFaceInputRef.current?.click()}
                        className="pose-compose-upload"
                      >
                        <IconUpload size={14} />
                        <span>上传我的照片（相册 / 拍照）</span>
                      </button>
                    )}
                  </div>
                  <div className="pose-compose-slot" data-compose-slot="characterRef">
                    <div className="pose-compose-slot-head">
                      <span className="pose-compose-slot-title">② 参考角色卡版式</span>
                      <span className="pose-compose-tag">可选</span>
                    </div>
                    {composeFaceRef ? (
                      <div className="pose-compose-photo">
                        <img
                          src={composeFaceRef.thumbnailUrl || composeFaceRef.imageUrl}
                          alt={`参考角色卡：${composeFaceRef.title}`}
                          className="pose-compose-photo-img"
                        />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/85">
                          角色卡 · {composeFaceRef.title}
                        </span>
                        <button
                          type="button"
                          aria-label="更换参考角色卡版式"
                          onClick={() => enterComposePick("characterRef", "character")}
                          className="pose-compose-mini-btn"
                        >
                          换一张
                        </button>
                        <button
                          type="button"
                          aria-label="移除参考角色卡版式"
                          onClick={() => setComposeFaceRef(null)}
                          className="pose-compose-mini-btn"
                        >
                          <IconTrash size={11} />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label="从角色卡选版式"
                        data-compose-pick="characterRef"
                        onClick={() => enterComposePick("characterRef", "character")}
                        className="pose-compose-pick"
                      >
                        <IconLayers size={13} />
                        <span>从「角色卡」选一版式</span>
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <p className="pose-compose-lead">
                    自由组合（任意子集，可混搭）：<b>我的照片 / 人像</b> + <b>服装参考</b> + <b>姿势参考（含 Depth）</b> +{' '}
                    <b>角色卡风格</b>（可选），自动拼成中文合成提示词。
                  </p>
                  <input
                    ref={composePortraitInputRef}
                    type="file"
                    accept="image/*"
                    aria-label="上传我的照片或人像"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      dropComposePhoto(composePortraitPhoto);
                      setComposePortrait(null);
                      setComposePortraitPhoto(makeComposePhoto(f));
                      setComposeError("");
                    }}
                  />
                  <div className="pose-compose-slot" data-compose-slot="portrait">
                    <div className="pose-compose-slot-head">
                      <span className="pose-compose-slot-title">① 我的照片 / 人像</span>
                      <span className="pose-compose-tag">身份锁</span>
                    </div>
                    {composePortrait ? (
                      <div className="pose-compose-photo">
                        <img
                          src={composePortrait.thumbnailUrl || composePortrait.imageUrl}
                          alt={`人像：${composePortrait.title}`}
                          className="pose-compose-photo-img"
                        />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/85">
                          人像 · {composePortrait.title}
                        </span>
                        <button
                          type="button"
                          aria-label="更换人像参考"
                          onClick={() => enterComposePick("portrait", "portrait")}
                          className="pose-compose-mini-btn"
                        >
                          换一张
                        </button>
                        <button
                          type="button"
                          aria-label="移除人像参考"
                          onClick={() => setComposePortrait(null)}
                          className="pose-compose-mini-btn"
                        >
                          <IconTrash size={11} />
                        </button>
                      </div>
                    ) : composePortraitPhoto ? (
                      <div className="pose-compose-photo">
                        <img
                          src={composePortraitPhoto.previewUrl}
                          alt="我的照片预览"
                          className="pose-compose-photo-img"
                        />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/85">
                          {composePortraitPhoto.name}
                        </span>
                        <button
                          type="button"
                          aria-label="更换我的照片或人像"
                          onClick={() => composePortraitInputRef.current?.click()}
                          className="pose-compose-mini-btn"
                        >
                          换图
                        </button>
                        <button
                          type="button"
                          aria-label="移除我的照片或人像"
                          onClick={() => {
                            dropComposePhoto(composePortraitPhoto);
                            setComposePortraitPhoto(null);
                          }}
                          className="pose-compose-mini-btn"
                        >
                          <IconTrash size={11} />
                        </button>
                      </div>
                    ) : (
                      <div className="pose-compose-slot-actions">
                        <button
                          type="button"
                          aria-label="上传我的照片或人像"
                          data-compose-upload="portrait"
                          onClick={() => composePortraitInputRef.current?.click()}
                          className="pose-compose-pick"
                        >
                          <IconUpload size={13} />
                          <span>上传我的照片</span>
                        </button>
                        <button
                          type="button"
                          aria-label="从人像库选"
                          data-compose-pick="portrait"
                          onClick={() => enterComposePick("portrait", "portrait")}
                          className="pose-compose-pick"
                        >
                          <IconUser size={13} />
                          <span>从「人像」选</span>
                        </button>
                      </div>
                    )}
                  </div>
                  <input
                    ref={composeCostumeInputRef}
                    type="file"
                    accept="image/*"
                    aria-label="上传服装参考图"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      dropComposePhoto(composeCostumePhoto);
                      setComposeCostume(null);
                      setComposeCostumePhoto(makeComposePhoto(f));
                      setComposeError("");
                    }}
                  />
                  <div className="pose-compose-slot" data-compose-slot="outfit">
                    <div className="pose-compose-slot-head">
                      <span className="pose-compose-slot-title">② 服装参考</span>
                      <span className="pose-compose-tag">可选</span>
                    </div>
                    {composeCostume ? (
                      <div className="pose-compose-photo">
                        <img
                          src={composeCostume.thumbnailUrl || composeCostume.imageUrl}
                          alt={`服装：${composeCostume.title}`}
                          className="pose-compose-photo-img"
                        />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/85">
                          服装 · {composeCostume.title}
                        </span>
                        <button
                          type="button"
                          aria-label="更换服装参考"
                          onClick={() => enterComposePick("costume", "costume")}
                          className="pose-compose-mini-btn"
                        >
                          换一张
                        </button>
                        <button
                          type="button"
                          aria-label="移除服装参考"
                          onClick={() => setComposeCostume(null)}
                          className="pose-compose-mini-btn"
                        >
                          <IconTrash size={11} />
                        </button>
                      </div>
                    ) : composeCostumePhoto ? (
                      <div className="pose-compose-photo">
                        <img
                          src={composeCostumePhoto.previewUrl}
                          alt="服装参考预览"
                          className="pose-compose-photo-img"
                        />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/85">
                          {composeCostumePhoto.name}
                        </span>
                        <button
                          type="button"
                          aria-label="更换服装参考图"
                          onClick={() => composeCostumeInputRef.current?.click()}
                          className="pose-compose-mini-btn"
                        >
                          换图
                        </button>
                        <button
                          type="button"
                          aria-label="移除服装参考图"
                          onClick={() => {
                            dropComposePhoto(composeCostumePhoto);
                            setComposeCostumePhoto(null);
                          }}
                          className="pose-compose-mini-btn"
                        >
                          <IconTrash size={11} />
                        </button>
                      </div>
                    ) : (
                      <div className="pose-compose-slot-actions">
                        <button
                          type="button"
                          aria-label="上传服装参考图"
                          data-compose-upload="outfit"
                          onClick={() => composeCostumeInputRef.current?.click()}
                          className="pose-compose-pick"
                        >
                          <IconUpload size={13} />
                          <span>上传服装</span>
                        </button>
                        <button
                          type="button"
                          aria-label="从服装库选"
                          data-compose-pick="costume"
                          onClick={() => enterComposePick("costume", "costume")}
                          className="pose-compose-pick"
                        >
                          <IconLayers size={13} />
                          <span>从「服装」选</span>
                        </button>
                      </div>
                    )}
                  </div>
                  <input
                    ref={composePoseInputRef}
                    type="file"
                    accept="image/*"
                    aria-label="上传姿势参考图"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (!f) return;
                      dropComposePhoto(composePosePhoto);
                      setComposePose(null);
                      setComposePosePhoto(makeComposePhoto(f));
                      setComposeError("");
                    }}
                  />
                  <div className="pose-compose-slot" data-compose-slot="pose">
                    <div className="pose-compose-slot-head">
                      <span className="pose-compose-slot-title">③ 姿势参考（含 Depth）</span>
                      <span className="pose-compose-tag">可选</span>
                    </div>
                    {composePose ? (
                      <div className="pose-compose-photo">
                        <img
                          src={composePose.thumbnailUrl || composePose.imageUrl}
                          alt={`姿势：${composePose.title}`}
                          className="pose-compose-photo-img"
                        />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/85">
                          姿势 · {composePose.title}
                          {composePose.useDepth ? " · Depth" : ""}
                        </span>
                        <button
                          type="button"
                          aria-label="更换姿势参考"
                          onClick={() => enterComposePick("pose", "pose")}
                          className="pose-compose-mini-btn"
                        >
                          换一张
                        </button>
                        <button
                          type="button"
                          aria-label="移除姿势参考"
                          onClick={() => setComposePose(null)}
                          className="pose-compose-mini-btn"
                        >
                          <IconTrash size={11} />
                        </button>
                      </div>
                    ) : composePosePhoto ? (
                      <div className="pose-compose-photo">
                        <img
                          src={composePosePhoto.previewUrl}
                          alt="姿势参考预览"
                          className="pose-compose-photo-img"
                        />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/85">
                          {composePosePhoto.name}
                        </span>
                        <button
                          type="button"
                          aria-label="更换姿势参考图"
                          onClick={() => composePoseInputRef.current?.click()}
                          className="pose-compose-mini-btn"
                        >
                          换图
                        </button>
                        <button
                          type="button"
                          aria-label="移除姿势参考图"
                          onClick={() => {
                            dropComposePhoto(composePosePhoto);
                            setComposePosePhoto(null);
                          }}
                          className="pose-compose-mini-btn"
                        >
                          <IconTrash size={11} />
                        </button>
                      </div>
                    ) : (
                      <div className="pose-compose-slot-actions">
                        <button
                          type="button"
                          aria-label="上传姿势参考图"
                          data-compose-upload="pose"
                          onClick={() => composePoseInputRef.current?.click()}
                          className="pose-compose-pick"
                        >
                          <IconUpload size={13} />
                          <span>上传姿势图</span>
                        </button>
                        <button
                          type="button"
                          aria-label="从姿势库选（含 Depth）"
                          data-compose-pick="pose"
                          onClick={() => enterComposePick("pose", "pose")}
                          className="pose-compose-pick"
                        >
                          <IconLayers size={13} />
                          <span>从「姿势」选</span>
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="pose-compose-slot" data-compose-slot="character">
                    <div className="pose-compose-slot-head">
                      <span className="pose-compose-slot-title">④ 角色卡风格</span>
                      <span className="pose-compose-tag">可选</span>
                    </div>
                    {composeCharacter ? (
                      <div className="pose-compose-photo">
                        <img
                          src={composeCharacter.thumbnailUrl || composeCharacter.imageUrl}
                          alt={`角色卡风格：${composeCharacter.title}`}
                          className="pose-compose-photo-img"
                        />
                        <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/85">
                          角色卡 · {composeCharacter.title}
                        </span>
                        <button
                          type="button"
                          aria-label="更换角色卡风格"
                          onClick={() => enterComposePick("character", "character")}
                          className="pose-compose-mini-btn"
                        >
                          换一张
                        </button>
                        <button
                          type="button"
                          aria-label="移除角色卡风格"
                          onClick={() => setComposeCharacter(null)}
                          className="pose-compose-mini-btn"
                        >
                          <IconTrash size={11} />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        aria-label="从角色卡选风格"
                        data-compose-pick="character"
                        onClick={() => enterComposePick("character", "character")}
                        className="pose-compose-pick"
                      >
                        <IconLayers size={13} />
                        <span>从「角色卡」选风格</span>
                      </button>
                    )}
                  </div>
                </>
              )}

              <div className="pose-compose-preview-wrap">
                <div className="flex items-center justify-between gap-2">
                  <span className="pose-compose-preview-label">合成提示词预览</span>
                  <span className="pose-compose-preview-meta">
                    {composeMode === "three-view"
                      ? "3:2 横版 · muse-image-2.0"
                      : "muse-image-2.0 · 自由组合"}
                  </span>
                </div>
                <pre className="pose-compose-preview" data-compose-prompt="true">
                  {composePrompt}
                </pre>
              </div>
              {composeError && (
                <p role="alert" className="pose-compose-error">
                  {composeError}
                </p>
              )}
            </div>
            <div className="pose-atlas-actions" role="group" aria-label="合成台操作">
              <button
                type="button"
                aria-label={
                  composeMode === "three-view"
                    ? "同款三视图一键送入画布并生成"
                    : "自由组合一键送入画布并生成"
                }
                data-compose-generate="true"
                disabled={
                  composeBusy ||
                  !onComposeGenerate ||
                  (composeMode === "three-view" ? !composeFace : composeSlots.length === 0)
                }
                className="pose-atlas-btn pose-atlas-btn-primary pose-atlas-btn-grow"
                onClick={() => void handleComposeGenerate()}
              >
                <IconSparkles size={13} />
                <span>{composeBusy ? "正在送入画布…" : "一键送入画布并生成"}</span>
              </button>
            </div>
          </>
        )}

        {/* ---------- grid view controls ---------- */}
        {tab !== "compose" && !detail && (
          <div className="pose-atlas-controls">
            {composePickTarget && (
              <div className="pose-compose-picking" role="status" data-compose-picking={composePickTarget}>
                <span className="min-w-0 flex-1 truncate">
                  合成台选材：{COMPOSE_USE_LABEL[composePickTarget]}
                </span>
                <button
                  type="button"
                  aria-label="取消合成台选材"
                  onClick={() => {
                    setComposePickTarget(null);
                    switchTab("compose");
                  }}
                  className="pose-compose-mini-btn"
                >
                  取消
                </button>
              </div>
            )}
            <div className="pose-atlas-tabs" role="tablist" aria-label="参考库分类">
              {(ATLAS_KINDS as AtlasTab[])
                .concat(picker ? [] : ["compose"])
                .map((kind) => {
                  const count = kind === "compose" ? null : tabCount(kind);
                  const label = kind === "compose" ? "合成台" : ATLAS_KIND_LABEL[kind];
                  return (
                    <button
                      key={kind}
                      type="button"
                      role="tab"
                      data-atlas-tab={kind}
                      aria-selected={tab === kind}
                      aria-label={`${label}${count ? `（${count}）` : ""}`}
                      onClick={() => {
                        setComposePickTarget(null);
                        switchTab(kind);
                      }}
                      className={`pose-atlas-tab ${tab === kind ? "is-active" : ""}`}
                    >
                      <span>{label}</span>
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
                  aria-label={`搜索${ATLAS_KIND_LABEL[activeKind]}`}
                  value={active.query}
                  placeholder={atlasKindHint(activeKind)}
                  onChange={(e) => setField(activeKind, { query: e.target.value }, { debounce: true })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      setField(activeKind, { query: e.currentTarget.value });
                    }
                  }}
                  className="pose-atlas-search-input"
                />
                {active.query && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    className="pose-atlas-search-clear"
                    onClick={() => setField(activeKind, { query: "" })}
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
                const field = PRIMARY_FIELD[activeKind];
                const selected = active[field] === chip.value;
                return (
                  <button
                    key={`p-${chip.value || "all"}`}
                    type="button"
                    aria-label={`${chipRows.primaryLabel}筛选：${chip.label}${chip.count ? `（${chip.count}）` : ""}`}
                    aria-pressed={selected}
                    onClick={() => setField(activeKind, { [field]: chip.value })}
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
                const field = SECONDARY_FIELD[activeKind];
                const selected = active[field] === chip.value;
                return (
                  <button
                    key={`s-${chip.value || "all"}`}
                    type="button"
                    aria-label={`${chipRows.secondaryLabel}筛选：${chip.label}${chip.count ? `（${chip.count}）` : ""}`}
                    aria-pressed={selected}
                    onClick={() => setField(activeKind, { [field]: chip.value })}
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
            {picker && (
              <p className="pose-atlas-picker-hint" data-atlas-picker-hint="true">
                点开任一参考图 → 选用后自动填入视频复刻参考图槽 + 追加中文提示词
              </p>
            )}
          </div>
        )}

        {/* ---------- grid body ---------- */}
        {tab !== "compose" && !detail && (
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
                  onClick={() => void fetchTab(activeKind, false)}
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
                    onClick={() => void fetchTab(activeKind, true)}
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
        {tab !== "compose" && detail && detailUrls && (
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
                {picker
                  ? "选用后会填入「视频复刻」参考图槽，并自动追加这段中文提示词。"
                  : selectedNode
                    ? `当前选中节点：${selectedNode.title}${selectedNode.locked ? "（已锁定，解锁后才能填入）" : ""}`
                    : "未选中画布节点：点「加入画布」新建参考图节点"}
              </p>
              <p className="pose-atlas-attr">{POSE_ATLAS_ATTRIBUTION}</p>
              {detail.license && <p className="pose-atlas-license">{detail.license}</p>}
            </div>

            {/* ---------- one-tap canvas actions (or picker / 合成台选材 action) ---------- */}
            {composePickTarget ? (
              <div className="pose-atlas-actions" role="group" aria-label="合成台选材操作">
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
                  aria-label={`${COMPOSE_USE_LABEL[composePickTarget]}：${picked ? atlasItemTitle(detail) : ""}`}
                  data-compose-use={composePickTarget}
                  disabled={!picked}
                  className="pose-atlas-btn pose-atlas-btn-primary pose-atlas-btn-grow"
                  onClick={() => {
                    if (!picked) return;
                    applyComposePick(picked);
                  }}
                >
                  <IconCheck size={13} />
                  <span>{COMPOSE_USE_LABEL[composePickTarget]}</span>
                </button>
              </div>
            ) : picker ? (
              <div className="pose-atlas-actions" role="group" aria-label="选用参考图操作">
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
                  aria-label={`选用：${picked ? atlasItemTitle(detail) : "参考图"}`}
                  data-atlas-pick="true"
                  disabled={!picked}
                  className="pose-atlas-btn pose-atlas-btn-primary pose-atlas-btn-grow"
                  onClick={() => {
                    if (!picked) return;
                    onPick?.(picked);
                    onClose();
                  }}
                >
                  <IconCheck size={13} />
                  <span>选用为复刻参考</span>
                </button>
              </div>
            ) : (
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
            )}
          </>
        )}
      </div>
    </div>
  );
}
