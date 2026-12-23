// 音乐MV settings panel.
//
// 输入歌名/歌词 → Agent 按歌词逐句写剧本 → 一句一镜的应景分镜表 →
// 每句一个应景分镜图节点 + 镜头视频节点 → 歌曲音频 → 合成成片+封面。
// Sends a structured /音乐MV run to the canvas Agent (settings.musicMv
// branches the server-side pipeline guide); the panel itself never
// invents lyrics — with only a song name the Agent must verify the
// lyrics first and stop to ask for them when it cannot.

import { useRef, useState } from "react";
import { actionFields } from "./standalone/fields";
import { fileToBase64 } from "./standalone/client";
import type { Actions } from "../../server/src/actions";
import { api } from "./api";
import { IconCheck, IconMusic, IconUpload, IconX } from "./icons";

const FIELDS = actionFields<typeof Actions>();

type MvScope = "chorus" | "verse-chorus" | "full";
type MvForm = "story" | "singer" | "scenery";
type MvProtagonist = "female" | "male" | "duo" | "none" | "custom";

const SCOPES: Array<{ value: MvScope; label: string; hint: string }> = [
  { value: "chorus", label: "副歌高光", hint: "只做副歌，最省额度，先看效果" },
  { value: "verse-chorus", label: "主歌+副歌", hint: "主歌叙事进副歌爆发" },
  { value: "full", label: "全曲逐句", hint: "整首歌一句一镜，最耗额度" },
];
const FORMS: Array<{ value: MvForm; label: string }> = [
  { value: "story", label: "剧情演绎" },
  { value: "singer", label: "演唱+应景空镜" },
  { value: "scenery", label: "纯风景应景" },
];
const PROTAGONISTS: Array<{ value: MvProtagonist; label: string }> = [
  { value: "female", label: "女主角" },
  { value: "male", label: "男主角" },
  { value: "duo", label: "双人" },
  { value: "none", label: "无主角" },
  { value: "custom", label: "自定义" },
];
const STYLES = [
  "电影感",
  "真人写实",
  "国风",
  "2D漫剧",
  "3D动画",
  "复古胶片",
  "水墨国风",
  "赛博朋克",
];
const ASPECTS = ["16:9", "9:16", "1:1"] as const;
const MAX_LYRICS_CHARS = 20000;

export function MusicMvPanel({
  canvasId,
  open,
  onClose,
  onStarted,
  showToast,
}: {
  canvasId: string;
  open: boolean;
  onClose: () => void;
  onStarted: (sessionId: string) => void;
  showToast: (msg: string) => void;
}) {
  const [songTitle, setSongTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [scope, setScope] = useState<MvScope>("chorus");
  const [form, setForm] = useState<MvForm>("story");
  const [protagonist, setProtagonist] = useState<MvProtagonist>("female");
  const [protagonistDesc, setProtagonistDesc] = useState("");
  const [style, setStyle] = useState("电影感");
  const [aspect, setAspect] = useState<(typeof ASPECTS)[number]>("16:9");
  const [maxShots, setMaxShots] = useState(16);
  const [subtitles, setSubtitles] = useState(true);
  const [mode, setMode] = useState<"fullauto" | "auto" | "confirm">("fullauto");
  const [protagonistImage, setProtagonistImage] = useState<File | null>(null);
  const [songAudio, setSongAudio] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const lyricsFileRef = useRef<HTMLInputElement | null>(null);
  const imageFileRef = useRef<HTMLInputElement | null>(null);
  const audioFileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const lyricLines = lyrics
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean).length;

  const readLyricsFile = async (file: File) => {
    if (!/\.(txt|md)$/i.test(file.name) && !file.type.startsWith("text/")) {
      setError("歌词文件只能上传 .txt / .md 文本");
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) {
        setError("这个歌词文件是空的，换一个再试");
        return;
      }
      setLyrics(text.slice(0, MAX_LYRICS_CHARS));
      setError(
        text.length > MAX_LYRICS_CHARS
          ? `歌词较长，已取前 ${MAX_LYRICS_CHARS} 字`
          : "",
      );
    } catch {
      setError("歌词文件读不出来，换一个 .txt / .md 再试");
    }
  };

  const pickMedia = (
    file: File,
    kind: "image" | "audio",
    set: (f: File | null) => void,
  ) => {
    if (!file.type.startsWith(`${kind}/`)) {
      setError(kind === "image" ? "主角图只能上传图片文件" : "歌曲只能上传音频文件");
      return;
    }
    if (file.size > 18 * 1024 * 1024) {
      setError(`「${file.name}」超过 18MB，换个小一点的文件`);
      return;
    }
    setError("");
    set(file);
  };

  const start = async () => {
    const title = songTitle.trim();
    const lyricText = lyrics.trim();
    if (!title && !lyricText) {
      setError("先填歌名，或把歌词粘贴进来——填歌名就行，Agent 会先查证歌词");
      return;
    }
    if (lyricText.length > MAX_LYRICS_CHARS) {
      setError(`歌词太长了（${lyricText.length} 字），删到 ${MAX_LYRICS_CHARS} 字以内再开始`);
      return;
    }
    if (protagonist === "custom" && !protagonistDesc.trim()) {
      setError("选了自定义主角，先写一句主角长相/服装，比如「穿红裙的长发女孩」");
      return;
    }
    setError("");
    setSending(true);
    try {
      const attachments: Array<{
        name: string;
        type: string;
        url: string;
        nodeId: null;
      }> = [];
      for (const file of [protagonistImage, songAudio]) {
        if (!file) continue;
        const { dataBase64, mimeType } = await fileToBase64(file);
        const uploaded = await api.uploadMedia({
          dataBase64,
          mimeType: mimeType || file.type || "application/octet-stream",
          filename: file.name,
        });
        attachments.push({
          name: file.name,
          type: mimeType || file.type,
          url: uploaded.url,
          nodeId: null,
        });
      }
      const scopeLabel =
        SCOPES.find((s) => s.value === scope)?.label ?? "副歌高光";
      const formLabel = FORMS.find((f) => f.value === form)?.label ?? "剧情演绎";
      const protagonistLabel =
        PROTAGONISTS.find((p) => p.value === protagonist)?.label ?? "女主角";
      const content = [
        `/音乐MV`,
        title
          ? `歌名：《${title}》${artist.trim() ? `，歌手：${artist.trim()}` : ""}`
          : `歌名未填，按下面歌词做MV`,
        lyricText
          ? `歌词原文（逐字照用，一句一镜）：\n${lyricText}`
          : `没有粘贴歌词：先查证《${title}》${artist.trim() ? `（${artist.trim()}）` : ""}的歌词原文与主歌/副歌结构，查不到或没把握就停下请我粘贴歌词，绝不编造歌词冒充原词。`,
        ``,
        `音乐MV设置：段落 ${scopeLabel} · 形式 ${formLabel} · 主角 ${protagonistLabel}${protagonistDesc.trim() ? `（${protagonistDesc.trim()}）` : ""} · 风格 ${style} · 画幅 ${aspect} · 一句一镜最多 ${maxShots} 镜 · 歌词字幕${subtitles ? "开" : "关"}`,
        `应景要求：根据歌词写剧本，每个画面都要应景对应那句歌词的景——歌词写什么景画面就拍什么景，逐句建应景分镜图节点和镜头视频节点，最后合成成片+封面。`,
        protagonistImage
          ? `附件「${protagonistImage.name}」是主角图：主角形象严格锁定它。`
          : "",
        songAudio
          ? `附件「${songAudio.name}」是我上传的歌曲音频：合成时用它作音轨，不要另生成歌曲。`
          : "",
        style === "真人写实"
          ? `风格硬锁：真人写实=现实生活写实。人物场景严格按现实生活的样子生成（普通长相、真实皮肤纹理、日常服装、真实生活空间、自然光），禁止混入动漫/3D/插画等任何其它风格，禁止 AI 感油腻味（塑料磨皮、网红脸、油光、CG 感）。`
          : `风格锁定：全片统一「${style}」一种风格，不混入其它风格。`,
      ]
        .filter(Boolean)
        .join("\n");
      const res = await api.sendAgentMessage({
        canvasId,
        sessionId: null,
        content,
        skillName: "音乐MV",
        skillTemplate: "",
        settings: {
          mode,
          mediaKind: "video",
          model: "智能模型",
          aspect,
          resolution: "720P",
          duration: 5,
          style,
          count: 1,
          musicMv: {
            songTitle: title,
            artist: artist.trim(),
            hasLyrics: Boolean(lyricText),
            scope,
            form,
            protagonist,
            protagonistDesc: protagonistDesc.trim(),
            maxShots,
            subtitles,
            hasSongAudio: Boolean(songAudio),
            hasProtagonistImage: Boolean(protagonistImage),
          },
        },
        attachments,
        references: [],
      });
      if (!res.spawned) {
        setError("Agent 没能启动，在 Agent 面板里点「重试发送」再试一次");
        onStarted(res.sessionId);
        return;
      }
      showToast("音乐MV已开工，Agent 正在逐句写剧本、搭应景画面");
      onStarted(res.sessionId);
    } catch (e) {
      setError(e instanceof Error ? `发送失败：${e.message}` : "发送失败，再试一次");
    } finally {
      setSending(false);
    }
  };

  const chip = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-[13px] transition active:scale-[0.98] ${
      active
        ? "bg-white font-semibold text-black"
        : "border border-white/10 bg-white/5 text-[#d8d8de] hover:bg-white/10"
    }`;
  const label = "mb-1.5 block text-[11px] text-[var(--dim)]";
  const inputCls =
    "w-full rounded-2xl border border-white/8 bg-black/40 px-3.5 py-3 text-sm leading-relaxed outline-none placeholder:text-[var(--dim)]/80 focus:border-violet-300/40";

  return (
    <aside
      aria-label="音乐MV设置面板"
      className="agent-panel-in glass-strong absolute right-0 top-0 z-40 flex h-full w-full flex-col border-l pb-safe sm:w-[440px]"
    >
      <div className="flex items-center gap-2 px-4 pb-2 pt-safe-offset-3">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-violet-400/15 text-violet-300">
          <IconMusic size={17} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold leading-tight">音乐MV</h2>
          <p className="truncate text-[11px] text-[var(--dim)]">
            歌名/歌词 → 逐句剧本 → 每句应景画面 → 合成成片
          </p>
        </div>
        <button
          type="button"
          aria-label="关闭音乐MV面板"
          onClick={onClose}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#c9c9d1] transition hover:bg-white/10 hover:text-white"
        >
          <IconX size={17} />
        </button>
      </div>

      <div className="agent-scroll min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <div>
            <span className={label}>歌名</span>
            <input
              aria-label="歌名"
              value={songTitle}
              {...FIELDS.sendAgentMessage.settings.musicMv.songTitle}
              placeholder="比如：起风了"
              onChange={(e) => { setSongTitle(e.target.value); if (error) setError(""); }}
              className={inputCls}
            />
          </div>
          <div className="w-28">
            <span className={label}>歌手（可选）</span>
            <input
              aria-label="歌手（可选，帮 Agent 查准歌词）"
              value={artist}
              {...FIELDS.sendAgentMessage.settings.musicMv.artist}
              placeholder="歌手名"
              onChange={(e) => setArtist(e.target.value)}
              className={inputCls}
            />
          </div>
        </div>

        <div className="mt-4">
          <span className={label}>
            歌词（可选：不贴只填歌名，Agent 先查证歌词，查不到会请你补，不编造）
          </span>
          <textarea
            aria-label="歌词原文，一行一句"
            value={lyrics}
            rows={7}
            placeholder={"把歌词粘贴进来，一行一句。\n每一句都会对应一个应景画面：\n歌词写什么景，画面就拍什么景。"}
            onChange={(e) => { setLyrics(e.target.value); if (error) setError(""); }}
            className={`${inputCls} resize-none`}
          />
          <div className="mt-1.5 flex items-center gap-2">
            <button
              type="button"
              aria-label="上传歌词文本文件（.txt 或 .md）"
              onClick={() => lyricsFileRef.current?.click()}
              className="flex min-h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-[#d8d8de] transition hover:bg-white/10"
            >
              <IconUpload size={13} /> 上传歌词文件
            </button>
            <span className="flex-1 text-right text-[11px] text-[var(--dim)]">
              {lyricLines > 0
                ? `已贴 ${lyricLines} 句 · ${lyrics.length} 字`
                : "还没贴歌词"}
            </span>
          </div>
          <input
            ref={lyricsFileRef}
            type="file"
            accept=".txt,.md,text/plain,text/markdown"
            aria-label="选择歌词文本文件"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void readLyricsFile(file);
              e.target.value = "";
            }}
          />
        </div>

        <div className="mt-5 space-y-4">
          <div>
            <span className={label}>
              做哪一段（{SCOPES.find((s) => s.value === scope)?.hint}）
            </span>
            <div className="flex flex-wrap gap-1.5">
              {SCOPES.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  aria-label={`段落：${s.label}，${s.hint}`}
                  aria-pressed={scope === s.value}
                  onClick={() => setScope(s.value)}
                  className={chip(scope === s.value)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className={label}>形式</span>
              <div className="flex flex-wrap gap-1.5">
                {FORMS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    aria-label={`形式：${f.label}`}
                    aria-pressed={form === f.value}
                    onClick={() => setForm(f.value)}
                    className={chip(form === f.value)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className={label}>画幅</span>
              <div className="flex flex-wrap gap-1.5">
                {ASPECTS.map((a) => (
                  <button
                    key={a}
                    type="button"
                    aria-label={`画幅 ${a}`}
                    aria-pressed={aspect === a}
                    onClick={() => setAspect(a)}
                    className={chip(aspect === a)}
                  >
                    {a}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <span className={label}>主角（全片锁同一张脸）</span>
            <div className="flex flex-wrap gap-1.5">
              {PROTAGONISTS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  aria-label={`主角：${p.label}`}
                  aria-pressed={protagonist === p.value}
                  onClick={() => setProtagonist(p.value)}
                  className={chip(protagonist === p.value)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <input
              aria-label="主角描述（可选）"
              value={protagonistDesc}
              {...FIELDS.sendAgentMessage.settings.musicMv.protagonistDesc}
              placeholder="主角描述（可选）：比如「穿白裙的长发女孩，站在海边」"
              onChange={(e) => setProtagonistDesc(e.target.value)}
              className={`${inputCls} mt-2`}
            />
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                aria-label="上传主角图（可选，锁定主角形象）"
                onClick={() => imageFileRef.current?.click()}
                className="flex min-h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-[#d8d8de] transition hover:bg-white/10"
              >
                <IconUpload size={13} />
                {protagonistImage ? `主角图：${protagonistImage.name}` : "上传主角图（可选）"}
              </button>
              {protagonistImage && (
                <button
                  type="button"
                  aria-label="移除主角图"
                  onClick={() => setProtagonistImage(null)}
                  className="min-h-9 rounded-full border border-white/10 px-3 py-1.5 text-xs text-rose-200 transition hover:bg-white/10"
                >
                  移除
                </button>
              )}
              <button
                type="button"
                aria-label="上传歌曲音频（可选，合成时作音轨）"
                onClick={() => audioFileRef.current?.click()}
                className="flex min-h-9 items-center gap-1.5 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-[#d8d8de] transition hover:bg-white/10"
              >
                <IconUpload size={13} />
                {songAudio ? `歌曲：${songAudio.name}` : "上传歌曲音频（可选）"}
              </button>
              {songAudio && (
                <button
                  type="button"
                  aria-label="移除歌曲音频"
                  onClick={() => setSongAudio(null)}
                  className="min-h-9 rounded-full border border-white/10 px-3 py-1.5 text-xs text-rose-200 transition hover:bg-white/10"
                >
                  移除
                </button>
              )}
            </div>
            <input
              ref={imageFileRef}
              type="file"
              accept="image/*"
              aria-label="选择主角图"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) pickMedia(file, "image", setProtagonistImage);
                e.target.value = "";
              }}
            />
            <input
              ref={audioFileRef}
              type="file"
              accept="audio/*"
              aria-label="选择歌曲音频"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) pickMedia(file, "audio", setSongAudio);
                e.target.value = "";
              }}
            />
          </div>

          <div>
            <span className={label}>风格（只选一种，全片统一不混搭）</span>
            <div className="flex flex-wrap gap-1.5">
              {STYLES.map((s) => (
                <button
                  key={s}
                  type="button"
                  aria-label={`风格 ${s}`}
                  aria-pressed={style === s}
                  onClick={() => setStyle(s)}
                  className={chip(style === s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className={label}>
              最多镜数：一句一镜，本次最多{" "}
              <span className="text-sm font-semibold text-white">{maxShots} 镜</span>
              （超出的句子列待续清单，说「继续做MV剩下的句」续跑）
            </span>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-[var(--dim)]">4</span>
              <input
                aria-label="最多镜数（4 到 40 镜）"
                {...FIELDS.sendAgentMessage.settings.musicMv.maxShots}
                type="range"
                value={maxShots}
                onChange={(e) => setMaxShots(Number(e.target.value))}
                className="min-w-0 flex-1 accent-violet-400"
              />
              <span className="text-[11px] text-[var(--dim)]">40</span>
              <input
                type="number"
                aria-label="最多镜数数值"
                {...FIELDS.sendAgentMessage.settings.musicMv.maxShots}
                value={maxShots}
                onChange={(e) => {
                  const v = Math.round(Number(e.target.value));
                  if (Number.isFinite(v)) setMaxShots(Math.min(40, Math.max(4, v)));
                }}
                className="w-16 rounded-xl border border-white/10 bg-black/40 px-2 py-1.5 text-center text-sm outline-none focus:border-violet-300/40"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <span className={label}>歌词字幕</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  aria-label="歌词字幕：开，逐句卡点显示"
                  aria-pressed={subtitles}
                  onClick={() => setSubtitles(true)}
                  className={chip(subtitles)}
                >
                  开·逐句字幕
                </button>
                <button
                  type="button"
                  aria-label="歌词字幕：关"
                  aria-pressed={!subtitles}
                  onClick={() => setSubtitles(false)}
                  className={chip(!subtitles)}
                >
                  关
                </button>
              </div>
            </div>
            <div>
              <span className={label}>执行模式</span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  aria-label="执行模式：全自动，逐句生成并合成成片和封面"
                  aria-pressed={mode === "fullauto"}
                  onClick={() => setMode("fullauto")}
                  className={chip(mode === "fullauto")}
                >
                  全自动
                </button>
                <button
                  type="button"
                  aria-label="执行模式：自动生成首批"
                  aria-pressed={mode === "auto"}
                  onClick={() => setMode("auto")}
                  className={chip(mode === "auto")}
                >
                  自动生成
                </button>
                <button
                  type="button"
                  aria-label="执行模式：只建剧本分镜和节点，我确认后再生成"
                  aria-pressed={mode === "confirm"}
                  onClick={() => setMode("confirm")}
                  className={chip(mode === "confirm")}
                >
                  先确认
                </button>
              </div>
            </div>
          </div>

          <p className="rounded-2xl bg-black/30 px-3.5 py-2.5 text-xs leading-relaxed text-[var(--dim)]">
            全自动：Agent 先核歌词、逐句写剧本，再定版主角/场景，排逐句分镜表，为每一句建应景分镜图和镜头视频节点并逐句生成，最后生成歌曲音频、合成成片、做封面，中途可在
            Agent 面板插话或点「停止全自动」。一句一条视频，全曲逐句很耗额度，建议先副歌高光看效果。
          </p>
        </div>
      </div>

      <div className="border-t border-white/5 px-4 pb-safe-offset-3 pt-3">
        {error && (
          <p role="alert" className="mb-2 text-[13px] leading-relaxed text-rose-300">
            {error}
          </p>
        )}
        <button
          type="button"
          aria-label="开始做音乐MV"
          onClick={() => void start()}
          disabled={sending}
          className="flex w-full items-center justify-center gap-2 rounded-full bg-violet-400 px-6 py-3 text-[15px] font-semibold text-black shadow-lg transition hover:brightness-110 active:scale-[0.99] disabled:cursor-wait disabled:opacity-60"
        >
          {sending ? (
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-black/25 border-t-black"
            />
          ) : (
            <IconCheck size={16} />
          )}
          {sending ? "正在开工…" : "开始做MV"}
        </button>
      </div>
    </aside>
  );
}
