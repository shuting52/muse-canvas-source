// v0.14.3 — Native Canvas 「视频复刻」 Crystal-clear Liquid Glass modal
// (v0.14.4: restyled to light clear glass over the desert-dunes wallpaper).
//
// Works from three entry points:
//   • Home screen 2×2 「视频复刻」 tile
//   • Canvas 「+」 add-node menu (视频复刻)
//   • Any video node action bar (复刻) — receives initialVideoUrl
//
// Pure browser analysis (client/src/standalone/videoReplica.ts): measured
// specs + cut points + audio presence + 10% composition-grid keyframes +
// 4×3 contact sheet, three modes (微生理档 / 强动词档 / 拉片逐镜复刻),
// optional face-swap reference, copyable prompts and auto-wired Canvas
// pipeline (Muse Image 2 首帧 → muse-video-2.0 复刻节点), plus 定向返工.

import { useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import { api } from "./api";
import { fileToBase64 } from "./standalone/client";
import {
  ABSTRACT_TRANSLATIONS,
  MUSE_PITFALLS,
  REPLICA_ISSUE_META,
  REPLICA_MODE_META,
  analyzeVideoSource,
  buildReplicaNodeSpecs,
  buildReplicaPromptPack,
  buildTargetedRework,
  emptyReplicaAnalysis,
  type ReplicaAnalysis,
  type ReplicaBuildPayload,
  type ReplicaIssue,
  type ReplicaMode,
  type ReplicaPromptPack,
} from "./standalone/videoReplica";
import {
  IconCheck,
  IconCopy,
  IconImage,
  IconSparkles,
  IconUpload,
  IconVideo,
  IconWand,
  IconX,
} from "./icons";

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

function promptBlock(
  key: string,
  title: string,
  text: string,
  copied: string | null,
  onCopy: (key: string, text: string) => void,
  defaultOpen = false,
): ReactElement {
  return (
    <details
      key={key}
      className="replica-prompt-block group rounded-[18px] border border-white/[0.10] bg-white/[0.05]"
      open={defaultOpen}
    >
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 py-2 text-[13px] font-semibold text-[#F5F3FF]">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <button
          type="button"
          aria-label={`复制：${title}`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onCopy(key, text);
          }}
          className="flex min-h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white/10 px-2 text-[11px] text-white/80 transition active:scale-95"
        >
          {copied === key ? <IconCheck size={12} /> : <IconCopy size={12} />}
          {copied === key ? "已复制" : "复制"}
        </button>
      </summary>
      <pre className="replica-prompt-text max-h-[220px] overflow-y-auto whitespace-pre-wrap break-words border-t border-white/[0.08] px-3 py-2.5 text-[11px] leading-relaxed text-[#E8E5FF]/85">
        {text}
      </pre>
    </details>
  );
}

export function VideoReplicaModal({
  open,
  onClose,
  initialVideoUrl,
  initialVideoTitle,
  context = "home",
  onBuild,
}: {
  open: boolean;
  onClose: () => void;
  initialVideoUrl?: string;
  initialVideoTitle?: string;
  context?: "home" | "canvas";
  onBuild: (payload: ReplicaBuildPayload) => Promise<void> | void;
}): ReactElement | null {
  const [videoUrl, setVideoUrl] = useState("");
  const [videoName, setVideoName] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<ReplicaAnalysis | null>(null);
  const [analysisError, setAnalysisError] = useState("");
  const [mode, setMode] = useState<ReplicaMode>("strong");
  const [faceSwap, setFaceSwap] = useState(false);
  const [faceFile, setFaceFile] = useState<File | null>(null);
  const [facePreview, setFacePreview] = useState("");
  const [faceUploading, setFaceUploading] = useState(false);
  const [faceError, setFaceError] = useState("");
  const [copied, setCopied] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState("");
  const [reworkIssue, setReworkIssue] = useState<ReplicaIssue>("push-in");
  const [reworkRange, setReworkRange] = useState("");
  const [reworkText, setReworkText] = useState("");
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const faceInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlRef = useRef<string>("");

  // Reset / load initial video whenever the modal opens.
  useEffect(() => {
    if (!open) return;
    setCopied(null);
    setBuildError("");
    setAnalysisError("");
    setReworkText("");
    setFaceError("");
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = "";
    }
    setFaceFile(null);
    setFacePreview("");
    if (initialVideoUrl) {
      setVideoUrl(initialVideoUrl);
      setVideoName(initialVideoTitle || "画布视频");
      setAnalysis(null);
      setAnalyzing(true);
      analyzeVideoSource(initialVideoUrl, { fileName: initialVideoTitle || "画布视频" })
        .then((res) => {
          setAnalysis(res);
          setAnalysisError("");
        })
        .catch((err: unknown) => {
          setAnalysis(null);
          setAnalysisError(err instanceof Error ? err.message : "分析失败，试试上传本地视频文件。");
        })
        .finally(() => setAnalyzing(false));
    } else {
      setVideoUrl("");
      setVideoName("");
      setAnalysis(null);
      setAnalyzing(false);
    }
  }, [open, initialVideoUrl, initialVideoTitle]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(
    () => () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    },
    [],
  );

  const pickVideo = async (file: File) => {
    if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    const url = URL.createObjectURL(file);
    objectUrlRef.current = url;
    setVideoUrl(url);
    setVideoName(file.name);
    setAnalysis(null);
    setAnalysisError("");
    setReworkText("");
    setAnalyzing(true);
    try {
      const res = await analyzeVideoSource(file, { fileName: file.name });
      setAnalysis(res);
    } catch (err) {
      setAnalysis(null);
      setAnalysisError(err instanceof Error ? err.message : "分析失败，换一个 MP4/MOV/WebM 试试。");
    } finally {
      setAnalyzing(false);
    }
  };

  const pickFace = (file: File) => {
    if (!file.type.startsWith("image/")) {
      setFaceError("换脸参考图需要是图片（JPG/PNG/WebP）。");
      return;
    }
    if (facePreview) URL.revokeObjectURL(facePreview);
    setFaceError("");
    setFaceFile(file);
    setFacePreview(URL.createObjectURL(file));
    setFaceSwap(true);
  };

  const pack: ReplicaPromptPack | null = useMemo(() => {
    if (!analysis || !analysis.duration) return null;
    return buildReplicaPromptPack({
      mode,
      analysis,
      faceSwap,
      faceRefName: faceFile?.name,
    });
  }, [analysis, mode, faceSwap, faceFile]);

  const doCopy = async (key: string, text: string) => {
    const ok = await copyText(text);
    setCopied(ok ? key : null);
    window.setTimeout(() => setCopied((cur) => (cur === key ? null : cur)), 1600);
  };

  const uploadFaceRef = async (): Promise<string> => {
    if (!faceSwap || !faceFile) return "";
    setFaceUploading(true);
    setFaceError("");
    try {
      const { dataBase64, mimeType } = await fileToBase64(faceFile);
      const res = await api.uploadMedia({ dataBase64, mimeType, filename: faceFile.name });
      return res.url;
    } catch (err) {
      setFaceError(err instanceof Error ? `换脸参考图上传失败：${err.message}` : "换脸参考图上传失败");
      return "";
    } finally {
      setFaceUploading(false);
    }
  };

  const handleBuild = async () => {
    if (!pack || !analysis || building) return;
    setBuilding(true);
    setBuildError("");
    try {
      let faceRefUrl = "";
      if (faceSwap && faceFile) {
        faceRefUrl = await uploadFaceRef();
        if (!faceRefUrl) {
          setBuildError("换脸参考图没传上去：检查网络或取消换脸再试。");
          setBuilding(false);
          return;
        }
      }
      const title =
        analysis.fileName && analysis.fileName !== "画布视频"
          ? `视频复刻 · ${analysis.fileName.replace(/\.[a-z0-9]+$/i, "").slice(0, 18)}`
          : "视频复刻";
      const payload: ReplicaBuildPayload = {
        pack,
        analysis,
        mode,
        faceSwap: Boolean(faceSwap && faceRefUrl),
        faceRefUrl,
        faceRefName: faceFile?.name ?? "",
        title,
      };
      await onBuild(payload);
      onClose();
    } catch (err) {
      setBuildError(err instanceof Error ? `搭建画布失败：${err.message}` : "搭建画布失败，再试一次。");
    } finally {
      setBuilding(false);
    }
  };

  const handleRework = () => {
    if (!analysis) return;
    const res = buildTargetedRework({
      issue: reworkIssue,
      timeRange: reworkRange,
      mode,
      analysis,
      previousPrompt: pack?.planA ?? "",
      faceSwap,
    });
    setReworkText(res.patch);
  };

  if (!open) return null;

  const usedAnalysis = analysis ?? emptyReplicaAnalysis();
  const nodePreview = pack && analysis ? buildReplicaNodeSpecs({
    pack,
    analysis,
    mode,
    faceSwap: Boolean(faceSwap && faceFile),
    faceRefUrl: faceSwap && faceFile ? "pending-upload" : "",
    faceRefName: faceFile?.name ?? "",
    title: "preview",
  }) : null;

  return (
    <div
      className="lg-modal-scrim fixed inset-0 z-[80] flex items-center justify-center p-3"
      role="presentation"
      data-video-replica-modal={context}
      onClick={onClose}
    >
      <div
        className="lg-modal-sheet replica-modal-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="视频复刻"
        data-liquid-glass="modal"
        style={{ width: "min(460px, 100%)", maxHeight: "92dvh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lg-modal-head replica-modal-head">
          <div className="min-w-0 flex-1">
            <h2 className="lg-modal-title flex items-center gap-1.5">
              <IconVideo size={17} /> 视频复刻
            </h2>
            <p className="mt-0.5 text-[10.5px] leading-tight text-white/55">
              1 段视频一键同款 / 换脸 · 10% 网格拆解 · 定向返工
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭视频复刻"
            className="lg-modal-close"
            onClick={onClose}
          >
            <IconX size={16} />
          </button>
        </div>

        <div className="lg-modal-body replica-modal-body space-y-3">
          {/* 1) Video source */}
          <section aria-label="参考视频">
            <input
              ref={videoInputRef}
              type="file"
              accept="video/mp4,video/quicktime,video/webm,video/*"
              aria-label="上传参考视频"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void pickVideo(f);
              }}
            />
            {!videoUrl ? (
              <button
                type="button"
                aria-label="上传本地视频"
                onClick={() => videoInputRef.current?.click()}
                className="replica-dropzone flex min-h-[92px] w-full flex-col items-center justify-center gap-1.5 rounded-[20px] border border-dashed border-white/25 bg-white/[0.05] px-4 py-3 text-center transition active:scale-[0.99]"
              >
                <span className="replica-upload-icon grid h-10 w-10 place-items-center rounded-full text-white">
                  <IconUpload size={18} />
                </span>
                <span className="text-[13px] font-semibold text-white">
                  上传 1 段视频（MP4 / MOV / WebM）
                </span>
                <span className="text-[10.5px] leading-snug text-white/50">
                  也可以在画布里点任意视频节点的「复刻」直接带入
                </span>
              </button>
            ) : (
              <div className="flex items-center gap-2.5 rounded-[18px] border border-white/[0.10] bg-white/[0.05] p-2">
                <video
                  src={videoUrl}
                  muted
                  playsInline
                  preload="metadata"
                  className="h-[58px] w-[44px] shrink-0 rounded-[12px] bg-black/50 object-cover"
                  aria-label="参考视频预览"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[12.5px] font-semibold text-white">
                    {videoName || "参考视频"}
                  </p>
                  <p className="mt-0.5 text-[10.5px] text-white/50">
                    {analyzing
                      ? "正在浏览器里拆解（分辨率 / 时长 / 切点 / 关键帧）…"
                      : analysis
                        ? `${analysis.width}×${analysis.height} · ${analysis.aspectRatio} · ${analysis.duration.toFixed(2)}s`
                        : analysisError || "等待分析"}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="更换参考视频"
                  onClick={() => videoInputRef.current?.click()}
                  className="min-h-8 shrink-0 rounded-full border border-white/15 bg-white/10 px-2.5 text-[11px] font-medium text-white/85 transition active:scale-95"
                >
                  换一个
                </button>
              </div>
            )}
            {analysisError && (
              <p role="alert" className="mt-1.5 rounded-full bg-rose-500/15 px-3 py-1 text-[11px] text-rose-100">
                {analysisError}
              </p>
            )}
          </section>

          {/* 2) Three modes */}
          <section aria-label="复刻模式">
            <div
              role="radiogroup"
              aria-label="复刻模式"
              className="replica-mode-grid grid grid-cols-3 gap-1.5"
            >
              {(Object.keys(REPLICA_MODE_META) as ReplicaMode[]).map((m) => {
                const meta = REPLICA_MODE_META[m];
                const active = mode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={`复刻模式：${meta.label}，${meta.subtitle}`}
                    onClick={() => setMode(m)}
                    className={`replica-mode-btn flex min-h-[58px] flex-col items-start gap-0.5 rounded-[16px] border px-2 py-1.5 text-left transition active:scale-[0.98] ${
                      active
                        ? "is-active border-white/40 text-white"
                        : "border-white/[0.10] bg-white/[0.045] text-white/70"
                    }`}
                  >
                    <span className="text-[13px] leading-none">{meta.emoji}</span>
                    <span className="text-[11.5px] font-bold leading-tight">{meta.label}</span>
                    <span className="line-clamp-2 text-[9px] leading-tight text-white/55">{meta.subtitle}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-1 px-0.5 text-[10px] text-white/45">
              {REPLICA_MODE_META[mode].label} · {REPLICA_MODE_META[mode].words}
            </p>
          </section>

          {/* 3) Face swap slot — 2-row stack (full-width toggle + full-width upload bar)
              so nothing can be squished into an oval at 360px / enlarged font. */}
          <section aria-label="换脸锁脸" className="replica-face-row flex flex-col gap-2 rounded-[18px] border border-white/[0.10] bg-white/[0.045] p-2">
            <input
              ref={faceInputRef}
              type="file"
              accept="image/*"
              aria-label="上传换脸参考图"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) pickFace(f);
              }}
            />
            <button
              type="button"
              role="switch"
              aria-checked={faceSwap}
              aria-label="换脸锁脸 方案B"
              onClick={() => setFaceSwap((v) => !v)}
              className={`replica-face-toggle flex min-h-9 w-full items-center gap-2 rounded-[14px] px-3 text-left text-[12px] font-semibold transition ${
                faceSwap
                  ? "is-on text-white"
                  : "border border-white/15 bg-white/[0.06] text-white/70"
              }`}
            >
              <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full ${faceSwap ? "bg-white/25" : "bg-white/10"}`}>
                {faceSwap ? <IconCheck size={11} /> : <IconWand size={11} />}
              </span>
              <span className="min-w-0 flex-1 truncate">换脸锁脸 · 方案 B</span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${faceSwap ? "bg-white/20 text-white" : "bg-white/10 text-white/60"}`}>
                {faceSwap ? "已开启" : "未开启"}
              </span>
            </button>
            {facePreview ? (
              <div className="flex w-full min-w-0 items-center gap-2 rounded-2xl border border-white/20 bg-white/[0.05] px-3 py-2">
                <img
                  src={facePreview}
                  alt="换脸参考图预览"
                  className="h-9 w-9 shrink-0 rounded-[10px] object-cover ring-1 ring-white/25"
                />
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-white/70">
                  {faceFile?.name || "换脸参考图"}
                </span>
                <button
                  type="button"
                  aria-label="更换换脸参考图"
                  onClick={() => faceInputRef.current?.click()}
                  className="min-h-8 shrink-0 whitespace-nowrap rounded-full border border-white/15 px-3 text-[11px] font-semibold text-white/75"
                >
                  换图
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="上传换脸参考图（可选）"
                onClick={() => faceInputRef.current?.click()}
                className="replica-face-upload flex min-h-[44px] w-full items-center justify-center gap-2 whitespace-nowrap rounded-2xl border border-dashed border-white/25 bg-white/[0.05] px-3.5 py-2.5 text-[12px] font-medium text-white/65 transition hover:bg-white/[0.06] active:scale-[0.99]"
              >
                <span className="grid h-4 w-4 shrink-0 place-items-center">
                  <IconImage size={16} />
                </span>
                <span className="truncate">上传换脸参考图（可选）</span>
              </button>
            )}
          </section>
          {faceError && (
            <p role="alert" className="rounded-[14px] bg-rose-500/15 px-3 py-1.5 text-[11px] text-rose-100">
              {faceError}
            </p>
          )}

          {/* 4) Analysis + 10% grid preview */}
          <section aria-label="原片拆解" className="rounded-[18px] border border-white/[0.10] bg-white/[0.04] p-2.5">
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-bold text-white">原片拆解</span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[9.5px] font-semibold text-[#A9A3FF]">
                10% 网格
              </span>
              {analyzing && (
                <span className="text-[10px] text-cyan-200">分析中…</span>
              )}
            </div>
            <div className="mt-1.5 grid grid-cols-4 gap-1.5 text-center">
              {[
                { k: "尺寸", v: analysis ? `${usedAnalysis.width}×${usedAnalysis.height}` : "—" },
                { k: "画幅", v: analysis ? usedAnalysis.aspectRatio : "—" },
                { k: "时长", v: analysis ? `${usedAnalysis.duration.toFixed(1)}s` : "—" },
                {
                  k: "切点",
                  v: analysis ? `${usedAnalysis.cuts.length} 个` : "—",
                },
              ].map((item) => (
                <div key={item.k} className="rounded-[12px] bg-black/25 px-1 py-1.5">
                  <p className="text-[9px] text-white/45">{item.k}</p>
                  <p className="mt-0.5 truncate text-[11px] font-bold text-white">{item.v}</p>
                </div>
              ))}
            </div>
            <p className="mt-1.5 text-[10px] leading-snug text-white/55">
              {analysis
                ? `音频：${
                    analysis.hasAudio === true
                      ? `有${analysis.audioBpm ? ` · 约 ${analysis.audioBpm} BPM` : ""}`
                      : analysis.hasAudio === false
                        ? "无音轨"
                        : "未读取（以实测为准）"
                  } · 分段：${analysis.segments.length} 段${
                    analysis.segments.length > 1
                      ? `（${analysis.segments.map((s) => `${s.start.toFixed(1)}–${s.end.toFixed(1)}s`).join(" / ")}）`
                      : ""
                  }`
                : "上传视频后自动测量分辨率 / 画幅 / 精确时长 / 切点 / 音频，并提取带 10% 坐标网格的关键帧。"}
            </p>
            <div
              className="replica-grid-strip no-scrollbar mt-2 flex gap-2 overflow-x-auto pb-0.5"
              data-replica-grid-preview="true"
            >
              {analysis && analysis.keyframes.length > 0 ? (
                analysis.keyframes.map((kf) => (
                  <figure key={kf.time} className="w-[86px] shrink-0">
                    <img
                      src={kf.gridDataUrl}
                      alt={`${kf.time.toFixed(1)} 秒 10% 网格关键帧`}
                      className="h-[112px] w-[86px] rounded-[12px] border border-white/20 object-cover"
                    />
                    <figcaption className="mt-0.5 text-center text-[9px] text-white/55">
                      {kf.time.toFixed(1)}s · 10% 网格
                    </figcaption>
                  </figure>
                ))
              ) : (
                <div className="flex h-[112px] w-full items-center justify-center rounded-[12px] border border-dashed border-white/15 bg-black/20 text-[10.5px] text-white/40">
                  {analyzing ? "正在生成 10% 网格关键帧…" : "10% 网格关键帧预览（上传视频后出现）"}
                </div>
              )}
            </div>
            {analysis?.contactSheetDataUrl && (
              <details className="mt-2">
                <summary className="cursor-pointer text-[10.5px] font-medium text-white/60">
                  展开 4×3 抽帧拼图（每格带时间戳）
                </summary>
                <img
                  src={analysis.contactSheetDataUrl}
                  alt="4×3 抽帧拼图"
                  className="mt-1.5 w-full rounded-[12px] border border-white/15"
                />
              </details>
            )}
            {analysis?.warnings.map((w) => (
              <p key={w} className="mt-1 text-[10px] leading-snug text-amber-200/90">
                · {w}
              </p>
            ))}
          </section>

          {/* 5) Auto-wire actions */}
          <section className="flex w-full min-w-0 items-center gap-[5px]" aria-label="生成提示词与画布">
            <button
              type="button"
              aria-label="复制全部提示词"
              disabled={!pack}
              onClick={() => pack && void doCopy("all", pack.fullText)}
              className="flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/20 bg-white/10 px-[10px] text-[12px] font-semibold text-white/85 transition active:scale-[0.97] disabled:opacity-40"
            >
              {copied === "all" ? <IconCheck size={14} /> : <IconCopy size={14} />}
              {copied === "all" ? "已复制" : "复制全部"}
            </button>
            <button
              type="button"
              aria-label="自动搭到画布"
              disabled={!pack || building || faceUploading}
              onClick={() => void handleBuild()}
              className="replica-cta flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-full px-[10px] text-[12px] font-bold transition active:scale-[0.98] disabled:opacity-45"
            >
              <IconSparkles size={15} />
              {building
                ? "正在搭画布…"
                : context === "canvas"
                  ? "搭到当前画布"
                  : "自动搭到新画布"}
            </button>
          </section>
          {buildError && (
            <p role="alert" className="rounded-[14px] bg-rose-500/15 px-3 py-1.5 text-[11px] text-rose-100">
              {buildError}
            </p>
          )}
          {nodePreview && (
            <p className="-mt-1 px-0.5 text-[10px] leading-snug text-white/45">
              将自动创建 {nodePreview.nodes.length} 个节点并连线：原片拆解速览 → 干净首帧（Muse Image 2）→{" "}
              {nodePreview.videoIndices.length} 个 Muse Video 2 复刻节点
              {faceSwap && faceFile ? "（附换脸参考图）" : ""}
            </p>
          )}

          {/* 6) Prompt outputs (collapsed group so modes / grid / rework all stay above the fold) */}
          {pack && (
            <details
              aria-label="提示词"
              className="replica-prompt-group rounded-[18px] border border-white/[0.10] bg-white/[0.04] px-3 py-2"
            >
              <summary className="flex min-h-8 cursor-pointer items-center gap-2 text-[12px] font-semibold text-white/85">
                <span className="inline-flex shrink-0 items-center"><IconWand size={13} /></span>
                <span className="min-w-0 flex-1">
                  提示词包（拆解 / 干净首帧 / 方案 A / 方案 B{pack.lapianTable ? " / 拉片表" : ""}）
                </span>
                <span className="shrink-0 whitespace-nowrap text-[10px] font-normal text-white/45">点开复制</span>
              </summary>
              <div className="mt-2 space-y-1.5">
                {promptBlock("overview", "原片拆解速览", pack.overview, copied, doCopy)}
                {promptBlock("clean", "干净首帧生图提示词（Muse Image 2）", pack.cleanFirstFramePrompt, copied, doCopy)}
                {promptBlock("planA", "方案 A · I2V 首帧驱动提示词", pack.planA, copied, doCopy)}
                {promptBlock(
                  "planB",
                  faceSwap ? "方案 B · 换脸版 T2V 提示词" : "方案 B · 纯文直出 T2V 提示词",
                  pack.planB,
                  copied,
                  doCopy,
                )}
                {pack.lapianTable ? promptBlock("lapian", "拉片逐镜拆解表", pack.lapianTable, copied, doCopy) : null}
                <details className="rounded-[18px] border border-white/[0.08] bg-white/[0.03] px-3 py-2">
                  <summary className="cursor-pointer text-[11.5px] font-semibold text-white/75">
                    抽象词翻译对照（5 组）· Muse 5 硬坑
                  </summary>
                  <div className="mt-1.5 space-y-1 text-[10.5px] leading-relaxed text-white/65">
                    {ABSTRACT_TRANSLATIONS.map((t) => (
                      <p key={t.abstract}>
                        <span className="font-semibold text-[#A9A3FF]">{t.abstract}</span> → {t.concrete}
                      </p>
                    ))}
                    <div className="my-1.5 h-px bg-white/10" />
                    {MUSE_PITFALLS.map((p) => (
                      <p key={p}>· {p}</p>
                    ))}
                  </div>
                </details>
              </div>
            </details>
          )}

          {/* 7) Targeted rework */}
          <section
            aria-label="定向返工"
            data-replica-rework="true"
            className="replica-rework rounded-[18px] border border-white/[0.12] p-2.5"
          >
            <div className="flex items-center gap-2">
              <h3 className="text-[13px] font-bold text-white">定向返工</h3>
              <span className="text-[10px] text-white/50">只改 1–2 段，不推倒重写</span>
            </div>
            <div className="no-scrollbar mt-2 flex gap-1.5 overflow-x-auto pb-0.5" role="radiogroup" aria-label="返工问题">
              {(Object.keys(REPLICA_ISSUE_META) as ReplicaIssue[]).map((it) => {
                const active = reworkIssue === it;
                return (
                  <button
                    key={it}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-label={`返工问题：${REPLICA_ISSUE_META[it].label}`}
                    onClick={() => setReworkIssue(it)}
                    className={`replica-issue-btn min-h-8 shrink-0 whitespace-nowrap rounded-full border px-2.5 text-[11px] font-medium transition ${
                      active
                        ? "is-active border-white/45 text-white"
                        : "border-white/[0.12] bg-white/[0.05] text-white/65"
                    }`}
                  >
                    {REPLICA_ISSUE_META[it].label}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex items-center gap-1.5">
              <input
                aria-label="返工时间段"
                value={reworkRange}
                onChange={(e) => setReworkRange(e.target.value)}
                placeholder="时间段，如 第 3–5 秒 / 第 2 段"
                className="min-h-9 min-w-0 flex-1 rounded-full border border-white/15 bg-black/30 px-3 text-[11.5px] text-white outline-none placeholder:text-white/35 focus:border-[#8B84FF]"
              />
              <button
                type="button"
                aria-label="生成定向返工补丁"
                disabled={!analysis}
                onClick={handleRework}
                className="replica-rework-btn min-h-9 shrink-0 rounded-full px-3.5 text-[11.5px] font-bold text-white transition active:scale-95 disabled:opacity-40"
              >
                生成补丁
              </button>
            </div>
            <p className="mt-1.5 text-[10px] leading-snug text-white/50">
              {REPLICA_ISSUE_META[reworkIssue].diagnosis}
            </p>
            {reworkText ? (
              <div className="mt-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold text-white/70">返工补丁（可直接追加/替换）</span>
                  <button
                    type="button"
                    aria-label="复制返工补丁"
                    onClick={() => void doCopy("rework", reworkText)}
                    className="flex min-h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-white/10 px-2 text-[10px] text-white/80"
                  >
                    {copied === "rework" ? <IconCheck size={11} /> : <IconCopy size={11} />}
                    {copied === "rework" ? "已复制" : "复制"}
                  </button>
                </div>
                <pre className="mt-1 max-h-[150px] overflow-y-auto whitespace-pre-wrap break-words rounded-[12px] bg-black/30 p-2 text-[10.5px] leading-relaxed text-[#E8E5FF]/85">
                  {reworkText}
                </pre>
              </div>
            ) : (
              <p className="mt-1.5 text-[10.5px] text-white/40">
                选一个问题 + 填时间段，生成只改这一段的精准补丁。
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
