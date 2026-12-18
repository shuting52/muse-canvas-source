// 工具箱: one-click entry points borrowed from mainstream AI canvas
// workflows, reworded in our own terms and wired to the canvas's
// real generation queue (no copy-prompt path anywhere):
//
//  1. 参考图复刻风格 — upload a reference image + say what to draw;
//     the canvas builds 参考图 → 风格分析（文本） → 同风格生成（图片）
//     nodes and enqueues both generations for real.
//  2. 声音复刻配音 — upload a voice sample + lines; builds
//     声音样本 → 配音节点 and generates through the existing audio
//     generation, matching the sample's timbre as closely as the
//     audio tool allows (honest copy: not a guaranteed exact clone).
//  3. 语音转写 — record in-browser or upload audio; builds
//     音频 → 转写文本 nodes and fills the text node from the real
//     transcription job (requestTranscription → faster-whisper).
//  4. 本地部署 — honest status + export a canvas data package for
//     backup/migration. The canvas itself runs in the Muse space;
//     this page never pretends it is already running locally.
//
// 选段合成细化 lives in the compose node's generator panel
// (App.tsx EditPlanEditor), next to the clips it edits.

import { useEffect, useRef, useState } from "react";
import {
  IconAudio,
  IconBolt,
  IconCheck,
  IconDownload,
  IconImage,
  IconMic,
  IconStop,
  IconUpload,
  IconVolume,
  IconX,
} from "./icons";

export type PowerToolKind = "style" | "voice" | "transcribe" | "local";

const TABS: Array<{ kind: PowerToolKind; label: string; desc: string }> = [
  { kind: "style", label: "风格复刻", desc: "参考图 → 分析风格 → 同风格生成" },
  { kind: "voice", label: "声音复刻", desc: "声音样本 + 台词 → 配音节点" },
  { kind: "transcribe", label: "语音转写", desc: "录音 / 上传音频 → 文字节点" },
  { kind: "local", label: "本地部署", desc: "数据包导出与本地版说明" },
];

const ASPECT_OPTIONS = ["9:16", "16:9", "1:1", "3:4"] as const;
export type PowerAspect = (typeof ASPECT_OPTIONS)[number];

function FilePick({
  label,
  accept,
  file,
  onPick,
  hint,
}: {
  label: string;
  accept: string;
  file: File | null;
  onPick: (file: File | null) => void;
  hint: string;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  return (
    <div>
      <span className="mb-1.5 block text-xs font-medium text-[var(--dim)]">{label}</span>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        aria-label={label}
        className="hidden"
        onChange={(e) => {
          onPick(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
      <button
        type="button"
        aria-label={file ? `${label}：已选 ${file.name}，点击更换` : `${label}：点击选择文件`}
        onClick={() => inputRef.current?.click()}
        className="flex min-h-12 w-full items-center gap-2.5 rounded-2xl border border-dashed border-white/20 bg-black/30 px-3.5 py-2.5 text-left text-sm transition hover:border-cyan-300/50 hover:bg-black/40"
      >
        <span className="shrink-0 text-cyan-300">
          <IconUpload size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {file ? file.name : "点击选择文件"}
          </span>
          <span className="block text-xs text-[var(--dim)]">
            {file
              ? `${(file.size / 1024 / 1024).toFixed(2)} MB · 点这里可以换一个`
              : hint}
          </span>
        </span>
        {file && (
          <span className="shrink-0 text-emerald-300">
            <IconCheck size={16} />
          </span>
        )}
      </button>
    </div>
  );
}

export function PowerToolsPanel({
  kind,
  onKindChange,
  onClose,
  canvasTitle,
  nodeCount,
  mediaCount,
  onStyleReplica,
  onVoiceClone,
  onTranscribe,
  onExportPackage,
  onExportJson,
}: {
  kind: PowerToolKind;
  onKindChange: (kind: PowerToolKind) => void;
  onClose: () => void;
  canvasTitle: string;
  nodeCount: number;
  mediaCount: number;
  onStyleReplica: (file: File, subject: string, aspect: PowerAspect) => Promise<void>;
  onVoiceClone: (file: File, lines: string, voiceDesc: string) => Promise<void>;
  onTranscribe: (file: File) => Promise<void>;
  onExportPackage: () => void;
  onExportJson: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  // 风格复刻 form
  const [styleFile, setStyleFile] = useState<File | null>(null);
  const [styleSubject, setStyleSubject] = useState("");
  const [styleAspect, setStyleAspect] = useState<PowerAspect>("9:16");
  const [stylePreview, setStylePreview] = useState("");

  // 声音复刻 form
  const [voiceFile, setVoiceFile] = useState<File | null>(null);
  const [voiceLines, setVoiceLines] = useState("");
  const [voiceDesc, setVoiceDesc] = useState("");

  // 语音转写 form
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSecs, setRecordSecs] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    if (!styleFile) {
      setStylePreview("");
      return;
    }
    const url = URL.createObjectURL(styleFile);
    setStylePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [styleFile]);

  useEffect(() => {
    if (!recording) return;
    setRecordSecs(0);
    const timer = window.setInterval(() => setRecordSecs((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(
    () => () => {
      try {
        if (recorderRef.current && recorderRef.current.state !== "inactive") {
          recorderRef.current.stop();
        }
      } catch {
        /* already stopped */
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
    },
    [],
  );

  const switchKind = (next: PowerToolKind) => {
    setError("");
    setDone("");
    onKindChange(next);
  };

  const run = async (fn: () => Promise<void>, okText: string) => {
    setBusy(true);
    setError("");
    setDone("");
    try {
      await fn();
      setDone(okText);
    } catch (e) {
      setError(e instanceof Error ? e.message : "没成功，再试一次");
    } finally {
      setBusy(false);
    }
  };

  const toggleRecord = async () => {
    if (recording) {
      try {
        recorderRef.current?.stop();
      } catch {
        setRecording(false);
      }
      return;
    }
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("这个浏览器不支持录音：请用 Chrome / Edge / Safari 打开画布并允许麦克风，或者直接上传音频文件转写。");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setError("麦克风没打开：在浏览器设置里允许这个页面使用麦克风，再点录音；或者直接上传音频文件。");
      return;
    }
    streamRef.current = stream;
    chunksRef.current = [];
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find(
      (candidate) => MediaRecorder.isTypeSupported(candidate),
    );
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorderRef.current = recorder;
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      setRecording(false);
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
      if (blob.size < 800) {
        setError("录音太短没听清，再录一次，或者上传音频文件。");
        return;
      }
      const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
      setAudioFile(
        new File([blob], `录音转写-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.${ext}`, {
          type: blob.type || "audio/webm",
        }),
      );
      setDone("录音好了，点「开始转写」把这段话变成文字节点。");
    };
    recorder.start(250);
    setRecording(true);
  };

  const inputCls =
    "w-full rounded-2xl border border-white/10 bg-black/40 px-3.5 py-2.5 text-sm leading-relaxed outline-none placeholder:text-[var(--dim)]/80 focus:border-cyan-300/40";
  const primaryCls =
    "flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-white px-6 py-3 text-[15px] font-semibold text-black shadow-lg transition hover:brightness-90 active:scale-[0.98] disabled:cursor-wait disabled:opacity-60";

  return (
    <div
      className="absolute inset-0 z-40 grid place-items-end bg-black/55 p-0 sm:place-items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="工具箱"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="glass-strong sheet-up flex max-h-[92dvh] w-full max-w-xl flex-col overflow-hidden rounded-t-[28px] sm:rounded-[28px]">
        <header className="flex items-center gap-2.5 px-5 pb-2 pt-4">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-cyan-400/15 text-cyan-300">
            <IconBolt size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold leading-tight">工具箱</h2>
            <p className="truncate text-xs text-[var(--dim)]">
              {TABS.find((t) => t.kind === kind)?.desc}
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭工具箱"
            onClick={onClose}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-white/5 hover:text-[var(--text)]"
          >
            <IconX size={18} />
          </button>
        </header>

        <div
          className="flex gap-1.5 overflow-x-auto px-5 pb-3 pt-1 no-scrollbar"
          role="tablist"
          aria-label="工具箱功能"
        >
          {TABS.map((tab) => (
            <button
              key={tab.kind}
              type="button"
              role="tab"
              aria-selected={kind === tab.kind}
              aria-label={`工具箱：${tab.label}`}
              onClick={() => switchKind(tab.kind)}
              className={`min-h-11 shrink-0 whitespace-nowrap rounded-full px-4 py-2 text-sm transition active:scale-[0.98] ${
                kind === tab.kind
                  ? "bg-white font-semibold text-black"
                  : "bg-white/6 text-[#c9c9d1] hover:bg-white/10 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="agent-scroll min-h-0 flex-1 overflow-y-auto px-5 pb-5">
          {kind === "style" && (
            <div className="flex flex-col gap-3.5">
              <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                上传一张你喜欢的参考图，写清要画什么。画布会建好「风格参考图 → 风格分析 →
                同风格生成」三个节点并直接开始生成：先拆出参考图的画风、配色、光线和构图，再按这个风格画你的新主体。
              </p>
              <FilePick
                label="参考图"
                accept="image/*"
                file={styleFile}
                onPick={setStyleFile}
                hint="图片文件，存进空间后作为风格参考真实传给生成"
              />
              {stylePreview && (
                <img
                  src={stylePreview}
                  alt="已选的风格参考图预览"
                  className="max-h-44 w-full rounded-2xl object-contain bg-black/40"
                />
              )}
              <div>
                <label htmlFor="power-style-subject" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  要画的新主体
                </label>
                <textarea
                  id="power-style-subject"
                  aria-label="要画的新主体"
                  value={styleSubject}
                  onChange={(e) => setStyleSubject(e.target.value)}
                  rows={3}
                  placeholder="例如：一个穿红棉袄的小女孩站在雪地里抱着橘猫，远处是老厂房烟囱"
                  className={`${inputCls} resize-none`}
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-[var(--dim)]">画幅</span>
                <div className="flex gap-1" role="group" aria-label="同风格生成画幅">
                  {ASPECT_OPTIONS.map((aspect) => (
                    <button
                      key={aspect}
                      type="button"
                      aria-label={`画幅 ${aspect}`}
                      aria-pressed={styleAspect === aspect}
                      onClick={() => setStyleAspect(aspect)}
                      className={`min-h-11 rounded-full px-3.5 py-2 text-sm transition ${
                        styleAspect === aspect
                          ? "bg-cyan-300 font-semibold text-[#04121d]"
                          : "bg-white/6 text-[#c9c9d1] hover:bg-white/10"
                      }`}
                    >
                      {aspect}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                aria-label="开始复刻风格：分析参考图并生成同风格图片"
                disabled={busy}
                onClick={() => {
                  if (!styleFile) {
                    setError("先选一张参考图，再开始复刻。");
                    return;
                  }
                  if (!styleSubject.trim()) {
                    setError("写一下要画的新主体，不然只能照抄参考图。");
                    return;
                  }
                  void run(
                    () => onStyleReplica(styleFile, styleSubject.trim(), styleAspect),
                    "已建好三个节点并开始生成：风格分析写好、同风格图生成好会自动填回节点，关掉工具箱就能在画布上看。",
                  );
                }}
                className={primaryCls}
              >
                <IconImage size={17} />
                {busy ? "正在建节点并开始生成…" : "分析风格并生成同风格图"}
              </button>
            </div>
          )}

          {kind === "voice" && (
            <div className="flex flex-col gap-3.5">
              <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                上传一段声音样本（建议 10–30 秒、单人清晰说话），再写要念的台词。画布会建「声音样本
                → 声音复刻配音」节点，走现有音频生成，尽量贴近样本的音色、语速和语气念出台词。
                如实说：这是音色贴近，不是保证一模一样的克隆；请只用你本人或已获授权的声音。
              </p>
              <FilePick
                label="声音样本"
                accept="audio/*"
                file={voiceFile}
                onPick={setVoiceFile}
                hint="音频文件（mp3 / wav / m4a 等），存进空间后作为音色参考"
              />
              <div>
                <label htmlFor="power-voice-lines" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  要念的台词
                </label>
                <textarea
                  id="power-voice-lines"
                  aria-label="要念的台词"
                  value={voiceLines}
                  onChange={(e) => setVoiceLines(e.target.value)}
                  rows={3}
                  placeholder="例如：厂子不能倒，咱们自己的机器，咱们自己修！"
                  className={`${inputCls} resize-none`}
                />
              </div>
              <div>
                <label htmlFor="power-voice-desc" className="mb-1.5 block text-xs font-medium text-[var(--dim)]">
                  音色补充（可不写）
                </label>
                <input
                  id="power-voice-desc"
                  aria-label="音色补充说明"
                  value={voiceDesc}
                  onChange={(e) => setVoiceDesc(e.target.value)}
                  placeholder="例如：年轻女声，语速偏快，带点倔劲儿"
                  className={inputCls}
                />
              </div>
              <button
                type="button"
                aria-label="开始声音复刻配音：按样本音色生成台词音频"
                disabled={busy}
                onClick={() => {
                  if (!voiceFile) {
                    setError("先选一段声音样本，再开始配音。");
                    return;
                  }
                  if (!voiceLines.trim()) {
                    setError("写一下要念的台词，再开始配音。");
                    return;
                  }
                  void run(
                    () => onVoiceClone(voiceFile, voiceLines.trim(), voiceDesc.trim()),
                    "已建好声音样本和配音节点并开始生成，配音好了会自动填回配音节点。",
                  );
                }}
                className={primaryCls}
              >
                <IconVolume size={17} />
                {busy ? "正在建节点并开始生成…" : "按样本音色生成配音"}
              </button>
            </div>
          )}

          {kind === "transcribe" && (
            <div className="flex flex-col gap-3.5">
              <p className="text-[13px] leading-relaxed text-[var(--dim)]">
                直接录一段话，或者上传已有音频。画布会建「音频 → 转写文本」节点，后台真实转写成中文填回文本节点，之后可以连到脚本、配音或
                Agent 继续用。
              </p>
              <button
                type="button"
                aria-label={recording ? `停止录音（已录 ${recordSecs} 秒）` : "开始录音转写"}
                aria-pressed={recording}
                onClick={() => void toggleRecord()}
                className={`flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-6 py-3 text-[15px] font-semibold transition active:scale-[0.98] ${
                  recording
                    ? "voice-listening bg-rose-500 text-white"
                    : "bg-white/8 text-[var(--text)] hover:bg-white/12"
                }`}
              >
                {recording ? <IconStop size={17} /> : <IconMic size={17} />}
                {recording ? `录音中 ${recordSecs}s · 点这里停` : "点这里录音"}
              </button>
              <FilePick
                label="或上传音频文件"
                accept="audio/*,video/*"
                file={audioFile}
                onPick={setAudioFile}
                hint="音频或带声音的视频文件，都能转成文字"
              />
              <button
                type="button"
                aria-label="开始转写：把音频变成文字节点"
                disabled={busy || recording}
                onClick={() => {
                  if (!audioFile) {
                    setError("先录一段音或选一个音频文件，再开始转写。");
                    return;
                  }
                  void run(
                    () => onTranscribe(audioFile),
                    "已建好音频和转写文本节点，后台转写中，文字好了会自动填回文本节点。",
                  );
                }}
                className={primaryCls}
              >
                <IconAudio size={17} />
                {busy ? "正在上传并派转写任务…" : "开始转写成文字节点"}
              </button>
            </div>
          )}

          {kind === "local" && (
            <div className="flex flex-col gap-3.5 text-[13px] leading-relaxed">
              <p className="text-[var(--dim)]">
                如实说清现状：这个画布现在运行在 Muse 空间里，节点和媒体存在空间的数据库与文件存储中，
                <span className="text-[var(--text)]">还不是装在你电脑本地运行的程序</span>，
                工具箱不会假装已经本地化。下面两个入口是真的能用的：
              </p>
              <div className="rounded-2xl bg-black/30 px-4 py-3.5">
                <p className="font-medium text-[var(--text)]">
                  1 · 导出画布数据包（备份 / 迁移）
                </p>
                <p className="mt-1 text-[var(--dim)]">
                  当前画布「{canvasTitle}」共 {nodeCount} 个节点、{mediaCount}{" "}
                  个带媒体的节点。数据包是一个 JSON 文件，含全部节点、连线、分组、待发布队列、媒体清单（每个媒体的链接）和导入说明，
                  可以存到电脑上备份，之后用项目菜单的「导入 JSON」恢复结构。
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    aria-label="导出画布数据包"
                    onClick={onExportPackage}
                    className="flex min-h-11 items-center gap-1.5 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition hover:brightness-90 active:scale-[0.98]"
                  >
                    <IconDownload size={15} /> 导出数据包
                  </button>
                  <button
                    type="button"
                    aria-label="导出画布 JSON"
                    onClick={onExportJson}
                    className="flex min-h-11 items-center gap-1.5 rounded-full bg-white/8 px-4 py-2 text-sm font-medium text-[var(--text)] transition hover:bg-white/12 active:scale-[0.98]"
                  >
                    <IconDownload size={15} /> 只导画布 JSON
                  </button>
                </div>
              </div>
              <div className="rounded-2xl bg-black/30 px-4 py-3.5">
                <p className="font-medium text-[var(--text)]">2 · 本地版入口（Windows 程序）</p>
                <p className="mt-1 text-[var(--dim)]">
                  本地版走 Windows 程序入口：打开程序先过卡密，再登录你自己的 Muse
                  账号，就能进入这张私有画布的全部内容，节点、生成、Agent
                  都和这里一致。程序本体不在画布里下载，找 Muse 要最新版安装包即可；
                  在那之前，画布在空间里照常打开使用，数据不会丢。
                </p>
              </div>
              <p className="text-[var(--dim)]">
                生成能力（生图 / 视频 / 配音 / 转写）由 Muse
                后台完成，本地程序只是入口和壳，不改变额度口径，顶部「额度」面板看的还是同一份真实记录。
              </p>
            </div>
          )}

          {error && (
            <p role="alert" className="mt-3.5 rounded-2xl bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
              {error}
            </p>
          )}
          {done && (
            <div className="mt-3.5 rounded-2xl bg-emerald-500/12 px-4 py-3 text-sm text-emerald-100">
              <p>{done}</p>
              <button
                type="button"
                aria-label="关掉工具箱，去画布看新节点"
                onClick={onClose}
                className="mt-2 flex min-h-11 items-center gap-1.5 rounded-full bg-emerald-300 px-4 py-2 text-sm font-semibold text-[#04121d] transition hover:brightness-110 active:scale-[0.98]"
              >
                <IconCheck size={15} /> 去画布看
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
