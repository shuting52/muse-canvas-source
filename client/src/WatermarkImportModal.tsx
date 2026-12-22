// v0.11.6 — 无水印下载全链路 UI（手绘可爱涂鸦风）：
//   • 零配置：没有任何 API / 服务地址 / endpoint 设置项。平台解析全部内置
//     （安卓 App 走原生 BuiltinMediaParser，网页预览对 X / TikTok 走公共
//     零认证 JSON，直链永远可用）。
//   • 流程：粘贴分享文案或链接 → 识别平台 → 内置解析 → 下载媒体 →
//     可选保存到手机相册（Android MediaStore）→ 可选自动放入画布 →
//     可选一键「用它二创」。
//   • 诚实：微信视频号说明加密不支持纯链接（一键改用本地视频/图片二创）；
//     任何失败都给出真实原因，绝不伪造成功。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  IconCheck,
  IconDownload,
  IconLink,
  IconSparkles,
  IconVideo,
  IconImage,
  IconX,
} from "./icons";
import {
  PLATFORM_LABELS,
  buildGalleryFileName,
  detectDirectMedia,
  detectPlatform,
  guessMimeFromUrl,
  hasBuiltinParserBridge,
  hasGalleryBridge,
  normalizePastedUrl,
  peekClipboardUrl,
  resolveMediaLink,
  saveMediaToGallery,
  type MediaKind,
  type MediaPlatform,
  type ParsedMediaItem,
} from "./standalone/mediaDownloader";
import { blobToDataUrl, externalizeMediaUrl, storeBlobMedia } from "./standalone/mediaStore";

/** localStorage: 主页「去水印」下载后待放入新画布的媒体引用（小 JSON，无二进制）。 */
export const WM_PENDING_KEY = "muse-canvas-pending-watermark-media";

export type WatermarkInsertPayload = {
  kind: MediaKind;
  title: string;
  /** `idb-media://…` (or remote URL fallback) that can be persisted on the node. */
  mediaRef: string;
  posterRef?: string;
  sourceUrl: string;
  platform: MediaPlatform;
  fileName: string;
  /** true when bytes truly live in IndexedDB (offline-safe). */
  storedOffline: boolean;
};

type StageKey = "detect" | "parse" | "download" | "gallery" | "insert" | "remix";
const STAGE_ORDER: Array<{ key: StageKey; label: string }> = [
  { key: "detect", label: "识别链接" },
  { key: "parse", label: "内置解析" },
  { key: "download", label: "下载媒体" },
  { key: "gallery", label: "保存相册" },
  { key: "insert", label: "放入画布" },
];

type StageState = "idle" | "active" | "done" | "skip" | "error";

export type WatermarkImportModalProps = {
  open: boolean;
  onClose: () => void;
  /** Insert the resolved media into the active canvas and return the new node id. */
  onInsertToCanvas: (payload: WatermarkInsertPayload) => Promise<string | null> | string | null;
  /** Open the local file picker (image/video) to put on the canvas. */
  onPickLocal: () => void;
  /** Open the Agent panel prefilled to remix (二创) this node. */
  onStartRemix?: (nodeId: string, nodeTitle: string) => void;
  showToast?: (msg: string) => void;
};

export function WatermarkImportModal({
  open,
  onClose,
  onInsertToCanvas,
  onPickLocal,
  onStartRemix,
  showToast,
}: WatermarkImportModalProps) {
  const [linkText, setLinkText] = useState("");
  const [clipboardHint, setClipboardHint] = useState<{ url: string; platform: MediaPlatform } | null>(null);
  const [saveToGallery, setSaveToGallery] = useState(true);
  const [autoInsert, setAutoInsert] = useState(true);
  const [startRemix, setStartRemix] = useState(false);
  const [stages, setStages] = useState<Partial<Record<StageKey, StageState>>>({});
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCanLocal, setErrorCanLocal] = useState(false);
  const [items, setItems] = useState<ParsedMediaItem[] | null>(null);
  const [resultNote, setResultNote] = useState<string | null>(null);
  const [insertedNodeId, setInsertedNodeId] = useState<string | null>(null);
  const [insertedTitle, setInsertedTitle] = useState("");
  const [galleryNote, setGalleryNote] = useState<string | null>(null);
  const runSeq = useRef(0);

  const detectedUrl = useMemo(() => normalizePastedUrl(linkText), [linkText]);
  const platform: MediaPlatform | null = useMemo(() => {
    if (!detectedUrl) return null;
    if (detectDirectMedia(detectedUrl)) return "unknown";
    return detectPlatform(detectedUrl);
  }, [detectedUrl]);
  const isDirect = useMemo(() => Boolean(detectedUrl && detectDirectMedia(detectedUrl)), [detectedUrl]);
  const isWechat = platform === "wechat_channels";
  const isAndroidGallery = useMemo(() => (open ? hasGalleryBridge() : false), [open]);
  const hasNativeParser = useMemo(() => (open ? hasBuiltinParserBridge() : false), [open]);

  const reset = useCallback(() => {
    runSeq.current += 1;
    setLinkText("");
    setClipboardHint(null);
    setStages({});
    setRunning(false);
    setError(null);
    setErrorCanLocal(false);
    setItems(null);
    setResultNote(null);
    setInsertedNodeId(null);
    setInsertedTitle("");
    setGalleryNote(null);
  }, []);

  // Clipboard peek: only once when the modal opens (explicit user tap) — never polled.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const peek = peekClipboardUrl();
    if (alive && peek) {
      setClipboardHint({ url: peek.url, platform: peek.platform });
    }
    return () => {
      alive = false;
    };
  }, [open]);

  if (!open) return null;

  const setStage = (key: StageKey, state: StageState) =>
    setStages((cur) => ({ ...cur, [key]: state }));

  const fail = (message: string, opts?: { canLocal?: boolean }) => {
    setError(message);
    setErrorCanLocal(Boolean(opts?.canLocal));
  };

  const finish = () => {
    setRunning(false);
  };

  const downloadItem = async (item: ParsedMediaItem, sourceUrl: string) => {
    const seq = runSeq.current;
    const mime = guessMimeFromUrl(item.mediaUrl, item.kind);
    let mediaBlob: Blob | null = null;
    setStage("download", "active");
    try {
      const res = await fetch(item.mediaUrl, { credentials: "omit" });
      if (res.ok) {
        const b = await res.blob();
        if (b.size > 0) mediaBlob = b;
      }
    } catch {
      mediaBlob = null;
    }
    if (seq !== runSeq.current) return;

    let mediaRef = item.mediaUrl;
    let storedOffline = false;
    if (mediaBlob) {
      const ref = await storeBlobMedia(mediaBlob);
      if (seq !== runSeq.current) return;
      if (ref) {
        mediaRef = ref;
        storedOffline = true;
      } else {
        const dataUrl = await blobToDataUrl(mediaBlob);
        const ext = dataUrl ? await externalizeMediaUrl(dataUrl, { force: true }) : item.mediaUrl;
        if (seq !== runSeq.current) return;
        mediaRef = ext || item.mediaUrl;
        storedOffline = mediaRef.startsWith("idb-media://");
      }
    }
    setStage("download", mediaBlob ? "done" : "skip");
    if (!mediaBlob) {
      setResultNote("浏览器没能直接读取媒体字节（可能被跨域拦截）；画布会先引用原链接，安卓相册保存仍走原生下载。");
    }

    // Optional poster for video nodes (best-effort; App's poster extractor retries).
    let posterRef: string | undefined;
    if (item.kind === "image") {
      posterRef = mediaRef;
    } else if (item.coverUrl) {
      try {
        const pr = await fetch(item.coverUrl, { credentials: "omit" });
        if (pr.ok) {
          const pb = await pr.blob();
          if (pb.size > 0) {
            const pref = await storeBlobMedia(pb);
            if (pref) posterRef = pref;
          }
        }
      } catch {
        /* poster is optional */
      }
    }
    if (seq !== runSeq.current) return;

    // Gallery save (Android MediaStore; honest skip on other platforms).
    let gallerySaved = false;
    if (saveToGallery) {
      setStage("gallery", "active");
      setGalleryNote(null);
      if (!isAndroidGallery) {
        setStage("gallery", "skip");
        setGalleryNote("当前不是安卓 App，已跳过「保存到手机相册」，媒体会直接进画布。");
      } else {
        const fileName = buildGalleryFileName(
          item.title || (item.kind === "video" ? "muse-video" : "muse-image"),
          item.kind,
          mime,
        );
        const saved = await saveMediaToGallery({
          urlOrBase64: item.mediaUrl,
          mimeType: mime,
          fileName,
        });
        if (seq !== runSeq.current) return;
        if (saved.ok) {
          gallerySaved = true;
          setStage("gallery", "done");
          setGalleryNote(saved.savedPath ? `已保存到相册：${saved.savedPath}` : "已保存到手机相册");
        } else {
          setStage("gallery", "error");
          setGalleryNote(`保存相册失败：${saved.error ?? "未知错误"}（不影响放入画布）`);
        }
      }
    } else {
      setStage("gallery", "skip");
    }
    if (seq !== runSeq.current) return;

    // Auto insert into canvas.
    let nodeId: string | null = null;
    const nodeTitle = (
      item.title ||
      (item.kind === "video" ? "无水印视频" : "无水印图片")
    ).slice(0, 60);
    if (autoInsert) {
      setStage("insert", "active");
      nodeId = await onInsertToCanvas({
        kind: item.kind,
        title: nodeTitle,
        mediaRef,
        posterRef,
        sourceUrl,
        platform: platform ?? "unknown",
        fileName: buildGalleryFileName(
          item.title || "muse",
          item.kind,
          mime,
        ),
        storedOffline,
      });
      if (seq !== runSeq.current) return;
      if (nodeId) {
        setStage("insert", "done");
        setInsertedNodeId(nodeId);
        setInsertedTitle(nodeTitle);
      } else {
        setStage("insert", "error");
        fail("没能放进画布（画布可能还没打开）。媒体已下载，稍后可在画布里点「+」重新上传。");
      }
    } else {
      setStage("insert", "skip");
    }
    if (seq !== runSeq.current) return;

    if (startRemix && nodeId && onStartRemix) {
      setStage("remix", "active");
      onStartRemix(nodeId, nodeTitle);
      setStage("remix", "done");
    }
    showToast?.(
      gallerySaved && nodeId
        ? "已保存到相册并放入画布，可以「用它二创」了"
        : nodeId
          ? "已放入画布，选中节点点「用它二创」即可开工"
          : gallerySaved
            ? "已保存到手机相册"
            : "下载完成",
    );
    finish();
  };

  const runDownload = async () => {
    if (running) return;
    const seq = runSeq.current + 1;
    runSeq.current = seq;
    setRunning(true);
    setError(null);
    setErrorCanLocal(false);
    setItems(null);
    setResultNote(null);
    setInsertedNodeId(null);
    setGalleryNote(null);
    setStages({});
    setStage("detect", "active");

    const url = normalizePastedUrl(linkText);
    if (!url) {
      setStage("detect", "error");
      fail("没有找到有效链接：请粘贴分享文案或 https:// 开头的链接。");
      finish();
      return;
    }
    const plat = detectPlatform(url);
    const direct = detectDirectMedia(url);
    setStage("detect", "done");
    if (!direct && plat === "wechat_channels") {
      setStage("parse", "error");
      fail(
        "微信视频号有微信端加密，纯链接无法去水印下载。请把视频先保存/转发到本机，再点下面「选本地视频/图片二创」。",
        { canLocal: true },
      );
      finish();
      return;
    }
    setStage("parse", "active");
    const result = await resolveMediaLink(url);
    if (seq !== runSeq.current) return;
    if (!result.ok) {
      setStage("parse", "error");
      fail(result.message, { canLocal: result.canLocalImport });
      finish();
      return;
    }
    setStage("parse", "done");
    setItems(result.items);
    if (result.items.length > 1) {
      setResultNote(`解析到 ${result.items.length} 个媒体，点一个下载：`);
      finish();
      return;
    }
    const only = result.items[0];
    if (only) await downloadItem(only, url);
  };

  const stageList = STAGE_ORDER.filter((s) => s.key !== "remix" || startRemix);

  return (
    <div
      className="fixed inset-0 z-[85] grid place-items-end bg-black/60 p-0 sm:place-items-center sm:p-4"
      onClick={() => {
        if (!running) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="无水印下载"
    >
      <div
        className="wm-card sheet-up flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden sm:rounded-[26px]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="wm-card-head flex items-center gap-2 px-4 py-3">
          <span className="wm-sticker grid h-9 w-9 shrink-0 place-items-center rounded-full">
            <IconDownload size={17} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-black leading-tight tracking-tight">无水印下载</h2>
            <p className="text-[11px] leading-tight opacity-60">内置解析 · 免配置 · 下载后进相册 / 画布 / 一键二创</p>
          </div>
          <button
            type="button"
            aria-label="关闭无水印下载"
            disabled={running}
            onClick={onClose}
            className="wm-icon-btn grid h-9 w-9 place-items-center rounded-full disabled:opacity-40"
          >
            <IconX size={16} />
          </button>
        </div>

        <div className="wm-card-body min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {/* Clipboard hint (one-tap fill) */}
          {clipboardHint && clipboardHint.url !== detectedUrl && !running && (
            <button
              type="button"
              aria-label={`填入剪贴板链接：${clipboardHint.url}`}
              onClick={() => setLinkText(clipboardHint.url)}
              className="wm-clip mt-3 flex w-full items-center gap-2 rounded-2xl px-3 py-2 text-left text-[12px]"
            >
              <IconLink size={14} />
              <span className="min-w-0 flex-1">
                <span className="block font-bold">剪贴板里发现分享链接 · 点此填入</span>
                <span className="block truncate opacity-70">{clipboardHint.url}</span>
              </span>
            </button>
          )}

          {/* Link textarea */}
          <label className="mt-3 block">
            <span className="mb-1 block text-[12px] font-bold">粘贴分享文案或链接</span>
            <textarea
              aria-label="分享链接或文案"
              value={linkText}
              onChange={(e) => {
                setLinkText(e.target.value);
                setError(null);
                setItems(null);
              }}
              disabled={running}
              rows={3}
              placeholder={"例如：\n复制打开抖音… https://v.douyin.com/xxxx/\n或直接贴 .mp4 / .jpg 直链（无需解析）"}
              className="wm-input w-full resize-none rounded-2xl px-3 py-2.5 text-[13px] leading-relaxed outline-none"
            />
          </label>

          {/* Platform badge + honest status */}
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {detectedUrl ? (
              <>
                <span className="wm-badge">
                  {isDirect
                    ? `直链 · ${detectDirectMedia(detectedUrl)?.kind === "video" ? "视频" : "图片"}（无需解析）`
                    : `识别到：${PLATFORM_LABELS[platform ?? "unknown"]}`}
                </span>
                {!isDirect && !isWechat && (
                  <span className="wm-badge wm-badge-soft">
                    {hasNativeParser ? "内置解析 · 免配置" : "免配置 · App 内支持全部平台"}
                  </span>
                )}
              </>
            ) : (
              <span className="text-[11px] opacity-50">内置支持抖音 / 快手 / YouTube / TikTok / X / 小红书 / B站 · 视频号请用本地上画布</span>
            )}
          </div>
          {isWechat && (
            <p className="wm-note mt-2 text-[12px] leading-relaxed">
              微信视频号有微信端加密，纯链接去水印下载暂不支持。可以点下方「选本地视频上画布二创」直接继续。
            </p>
          )}

          {/* Options */}
          <div className="mt-3 grid gap-1.5">
            <ToggleRow
              label="保存到手机相册"
              hint={isAndroidGallery ? "存入 相册 › Pictures/MuseCanvas 或 Movies/MuseCanvas" : "仅安卓 App 内可用，本设备会自动跳过"}
              checked={saveToGallery}
              onChange={setSaveToGallery}
              disabled={running}
            />
            <ToggleRow
              label="自动放入画布"
              hint="下载完成直接建成图片 / 视频节点（IndexedDB 存大文件）"
              checked={autoInsert}
              onChange={setAutoInsert}
              disabled={running}
            />
            <ToggleRow
              label="直接发起二创"
              hint="放入画布后立刻打开 Agent 并预填二创指令"
              checked={startRemix}
              onChange={setStartRemix}
              disabled={running}
            />
          </div>

          {/* Progress stages */}
          {(running || Object.keys(stages).length > 0) && (
            <ol className="wm-stages mt-3" aria-label="下载进度">
              {stageList.map((s) => {
                const st = stages[s.key] ?? "idle";
                return (
                  <li key={s.key} data-state={st} className="wm-stage">
                    <span className="wm-stage-dot" aria-hidden="true">
                      {st === "done" ? <IconCheck size={11} /> : st === "error" ? "!" : st === "skip" ? "–" : ""}
                    </span>
                    <span className="flex-1">{s.label}</span>
                    <span className="text-[10px] font-bold opacity-60">
                      {st === "active" ? "进行中…" : st === "done" ? "完成" : st === "skip" ? "跳过" : st === "error" ? "失败" : ""}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}

          {resultNote && <p className="wm-note mt-2 text-[12px] leading-relaxed">{resultNote}</p>}
          {galleryNote && (
            <p className="wm-note mt-2 text-[12px] leading-relaxed" role="status">
              {galleryNote}
            </p>
          )}
          {error && (
            <div className="wm-error mt-3 rounded-2xl px-3 py-2.5 text-[12px] leading-relaxed" role="alert">
              <p className="font-bold">{error}</p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {errorCanLocal && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onPickLocal();
                    }}
                    className="wm-btn wm-btn-primary"
                  >
                    <IconVideo size={13} /> 选本地视频/图片二创
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Picker result items (multi media) */}
          {items && items.length > 1 && (
            <div className="mt-3 grid gap-2">
              {items.map((it, i) => (
                <button
                  key={`${it.mediaUrl}-${i}`}
                  type="button"
                  disabled={running}
                  aria-label={`下载第 ${i + 1} 个${it.kind === "video" ? "视频" : "图片"}`}
                  onClick={() => void downloadItem(it, detectedUrl ?? "")}
                  className="wm-pick flex items-center gap-2 rounded-2xl px-3 py-2.5 text-left text-[13px] font-bold"
                >
                  {it.kind === "video" ? <IconVideo size={15} /> : <IconImage size={15} />}
                  <span className="min-w-0 flex-1 truncate">
                    {it.title || `${it.kind === "video" ? "视频" : "图片"} ${i + 1}`}
                  </span>
                  <IconDownload size={14} />
                </button>
              ))}
            </div>
          )}

          {/* Success: one-tap remix */}
          {insertedNodeId && (
            <div className="wm-success mt-3 flex flex-wrap items-center gap-2 rounded-2xl px-3 py-2.5">
              <span className="min-w-0 flex-1 text-[12px] font-bold">
                已放入画布：{insertedTitle || "无水印素材"}
              </span>
              {onStartRemix && (
                <button
                  type="button"
                  aria-label="用它二创"
                  onClick={() => {
                    onStartRemix(insertedNodeId, insertedTitle || "无水印素材");
                    onClose();
                  }}
                  className="wm-btn wm-btn-butter"
                >
                  <IconSparkles size={13} /> 用它二创
                </button>
              )}
            </div>
          )}

          {/* Primary actions */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="解析并下载"
              disabled={running || !linkText.trim()}
              onClick={() => void runDownload()}
              className="wm-btn wm-btn-primary min-h-11 flex-1 justify-center text-[14px] disabled:opacity-45"
            >
              <IconDownload size={15} /> {running ? "正在处理…" : "解析并下载"}
            </button>
            <button
              type="button"
              aria-label="选本地视频或图片上画布二创"
              disabled={running}
              onClick={() => {
                onClose();
                onPickLocal();
              }}
              className="wm-btn wm-btn-butter min-h-11"
            >
              <IconVideo size={15} /> 选本地视频/图片二创
            </button>
            {Object.keys(stages).length > 0 && !running && (
              <button type="button" onClick={reset} className="wm-btn wm-btn-ghost min-h-11">
                清空重来
              </button>
            )}
          </div>
          <p className="mt-2 text-[11px] leading-relaxed opacity-50">
            解析全部内置、不用填任何 API 或服务地址：安卓 App 内使用原生内置解析；.mp4 / .jpg 直链哪里都能直接下载；微信视频号请用「选本地视频/图片二创」。
          </p>
        </div>
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="wm-toggle flex items-center gap-2.5 rounded-2xl px-3 py-2">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only"
      />
      <span className={`wm-checkbox grid h-5 w-5 shrink-0 place-items-center rounded-md ${checked ? "is-on" : ""}`} aria-hidden="true">
        {checked ? <IconCheck size={12} /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-bold">{label}</span>
        <span className="block text-[10.5px] leading-snug opacity-60">{hint}</span>
      </span>
    </label>
  );
}
