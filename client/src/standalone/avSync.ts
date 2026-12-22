// v0.11.0 — Canvas audio-video sync (音画同步) pure helper.
//
// What is REAL here:
//   - Master-clock sync between a playing <video> element and its paired
//     <audio> track(s): drift beyond 0.12s is corrected by seeking the audio
//     to (video.currentTime - audioOffsetMs/1000); an optional fitRate
//     (clamped to [0.85, 1.15]) stretches/squeezes the audio so its duration
//     lines up neatly with the video track on compose preview.
//   - Per-clip audioOffsetMs slider range [-2000, +2000] ms; positive means
//     the audio is delayed (starts later than the picture).
//   - Helper that extracts paired shot dialogue + duration + audio pacing
//     anchor text for video prompts (buildGenerationPrompt()).
//
// What is NOT pretended here:
//   - Lip-sync (逐字唇形同步) needs a dedicated external model API (e.g.
//     Wav2Lip). Timeline/preview A/V sync is real; prompt copy says so
//     honestly instead of claiming the model performs lip-sync.

export const AV_DRIFT_TOLERANCE_SEC = 0.12;
export const AV_AUDIO_OFFSET_MIN_MS = -2000;
export const AV_AUDIO_OFFSET_MAX_MS = 2000;
export const AV_FIT_RATE_MIN = 0.85;
export const AV_FIT_RATE_MAX = 1.15;

/** Clamp an audio offset (ms) into the supported [-2000, +2000] range. */
export function clampAudioOffsetMs(value: unknown): number {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : NaN;
  if (!Number.isFinite(n)) return 0;
  return Math.max(
    AV_AUDIO_OFFSET_MIN_MS,
    Math.min(AV_AUDIO_OFFSET_MAX_MS, Math.round(n)),
  );
}

/** Human label for the offset slider, e.g. `+200ms` / `-150ms` / `0ms`. */
export function formatAudioOffsetMs(value: unknown): string {
  const ms = clampAudioOffsetMs(value);
  return `${ms > 0 ? "+" : ""}${ms}ms`;
}

/**
 * Audio playbackRate so audioDuration/r ≈ videoDuration.
 * Returns 1 when either duration is missing/invalid; otherwise the ratio
 * clamped to [0.85, 1.15] (never stretches audio beyond ±15%).
 */
export function computeFitRate(
  videoDurationSec: unknown,
  audioDurationSec: unknown,
  opts?: { enabled?: boolean; min?: number; max?: number },
): number {
  if (opts?.enabled === false) return 1;
  const v = Number(videoDurationSec);
  const a = Number(audioDurationSec);
  const min = typeof opts?.min === "number" ? opts.min : AV_FIT_RATE_MIN;
  const max = typeof opts?.max === "number" ? opts.max : AV_FIT_RATE_MAX;
  if (!Number.isFinite(v) || !Number.isFinite(a) || v <= 0 || a <= 0) return 1;
  const raw = a / v;
  if (Math.abs(raw - 1) < 0.005) return 1;
  return Math.max(min, Math.min(max, raw));
}

export type AvDriftResult = {
  /** audio.currentTime - expectedAudioTime (seconds). Positive = audio ahead. */
  driftSec: number;
  /** Expected audio position for this video frame (already offset+clamped). */
  expectedAudioSec: number;
  /** `ok` when |drift| <= tolerance, otherwise `seek-audio`. */
  action: "ok" | "seek-audio";
};

/**
 * Compare the audio clock with the video master clock.
 * expectedAudio = videoTime - audioOffsetMs/1000 (positive offset delays audio).
 */
export function evaluateAvDrift(
  videoTimeSec: number,
  audioTimeSec: number,
  audioOffsetMs: number = 0,
  toleranceSec: number = AV_DRIFT_TOLERANCE_SEC,
): AvDriftResult {
  const vt = Number.isFinite(videoTimeSec) ? Math.max(0, videoTimeSec) : 0;
  const at = Number.isFinite(audioTimeSec) ? Math.max(0, audioTimeSec) : 0;
  const offsetSec = clampAudioOffsetMs(audioOffsetMs) / 1000;
  const tol = Number.isFinite(toleranceSec) && toleranceSec > 0 ? toleranceSec : AV_DRIFT_TOLERANCE_SEC;
  const expectedAudioSec = Math.max(0, vt - offsetSec);
  const driftSec = at - expectedAudioSec;
  return {
    driftSec,
    expectedAudioSec,
    action: Math.abs(driftSec) > tol + 1e-9 ? "seek-audio" : "ok",
  };
}

/** Minimal clock surface shared by HTMLAudioElement / HTMLVideoElement / test fakes. */
export type AvMediaClock = {
  currentTime: number;
  duration?: number;
  playbackRate?: number;
  paused?: boolean;
  ended?: boolean;
  play?: () => Promise<void> | void;
  pause?: () => void;
};

/**
 * Master-clock sync controller: the video is the clock; every attached audio
 * follows it (play / pause / seek / drift correction). A drift larger than
 * `toleranceSec` (default 0.12s) triggers an immediate audio seek.
 */
export class MasterClockSync {
  audioOffsetMs: number;
  toleranceSec: number;
  fitRate: number;
  private audios: AvMediaClock[] = [];
  private destroyed = false;
  private corrections = 0;

  constructor(opts?: {
    audioOffsetMs?: number;
    toleranceSec?: number;
    fitRate?: number;
    videoDurationSec?: number;
    audioDurationSec?: number;
    fitRateEnabled?: boolean;
  }) {
    this.audioOffsetMs = clampAudioOffsetMs(opts?.audioOffsetMs ?? 0);
    this.toleranceSec =
      typeof opts?.toleranceSec === "number" && opts.toleranceSec > 0
        ? opts.toleranceSec
        : AV_DRIFT_TOLERANCE_SEC;
    const explicitRate =
      typeof opts?.fitRate === "number" && Number.isFinite(opts.fitRate)
        ? Math.max(AV_FIT_RATE_MIN, Math.min(AV_FIT_RATE_MAX, opts.fitRate))
        : null;
    this.fitRate =
      explicitRate ??
      computeFitRate(opts?.videoDurationSec, opts?.audioDurationSec, {
        enabled: opts?.fitRateEnabled,
      });
  }

  attach(audio: AvMediaClock): void {
    if (!this.audios.includes(audio)) this.audios.push(audio);
    this.applyRate(audio);
  }

  detach(audio: AvMediaClock): void {
    const i = this.audios.indexOf(audio);
    if (i >= 0) this.audios.splice(i, 1);
  }

  setAudioOffsetMs(ms: unknown): void {
    this.audioOffsetMs = clampAudioOffsetMs(ms);
  }

  setFitRate(rate: number): void {
    if (!Number.isFinite(rate)) return;
    this.fitRate = Math.max(AV_FIT_RATE_MIN, Math.min(AV_FIT_RATE_MAX, rate));
    for (const a of this.audios) this.applyRate(a);
  }

  /** Number of drift corrections applied so far (tests/diagnostics). */
  correctionCount(): number {
    return this.corrections;
  }

  private applyRate(audio: AvMediaClock): void {
    try {
      audio.playbackRate = this.fitRate;
    } catch {
      /* read-only mock clock */
    }
  }

  /**
   * Align every attached audio to the given video time. Seeks only audio
   * whose drift exceeds the tolerance; returns the per-audio decisions.
   */
  syncNow(videoTimeSec: number): AvDriftResult[] {
    if (this.destroyed) return [];
    const results: AvDriftResult[] = [];
    for (const audio of this.audios) {
      const cur = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
      const res = evaluateAvDrift(videoTimeSec, cur, this.audioOffsetMs, this.toleranceSec);
      if (res.action === "seek-audio") {
        try {
          audio.currentTime = res.expectedAudioSec;
          this.corrections += 1;
        } catch {
          /* clock not ready */
        }
      }
      this.applyRate(audio);
      results.push(res);
    }
    return results;
  }

  /** Explicit seek (scrub): always sets every audio to exact expected time. */
  seek(videoTimeSec: number): void {
    if (this.destroyed) return;
    const vt = Number.isFinite(videoTimeSec) ? Math.max(0, videoTimeSec) : 0;
    const expected = Math.max(0, vt - this.audioOffsetMs / 1000);
    for (const audio of this.audios) {
      try {
        audio.currentTime = expected;
      } catch {
        /* ignore */
      }
      this.applyRate(audio);
    }
  }

  play(): void {
    if (this.destroyed) return;
    for (const audio of this.audios) {
      try {
        const p = audio.play?.();
        if (p && typeof (p as Promise<void>).catch === "function") {
          void (p as Promise<void>).catch(() => {});
        }
      } catch {
        /* autoplay blocked: next play event / seek retries */
      }
    }
  }

  pause(): void {
    for (const audio of this.audios) {
      try {
        audio.pause?.();
      } catch {
        /* ignore */
      }
    }
  }

  destroy(): void {
    this.pause();
    this.audios = [];
    this.destroyed = true;
  }
}

/* ------------------------------------------------------------------ */
/* Paired shot dialogue + duration + audio pacing anchor for prompts  */
/* ------------------------------------------------------------------ */

export type AvShotLike = {
  no?: string;
  duration?: string;
  shot?: string;
  visual?: string;
  dialogue?: string;
};

export type AvPacingAudioInput = {
  title?: string;
  durationSec?: number;
  offsetMs?: number;
  text?: string;
};

export type AvPacingInput = {
  nodeType: string;
  nodeTitle?: string;
  videoDurationSec?: number | string | null;
  dialogue?: string;
  audioTracks?: AvPacingAudioInput[];
};

export type AvPacing = {
  version: 1;
  dialogue: string;
  videoDurationSec: number | null;
  audioDurationSec: number | null;
  audioOffsetMs: number;
  fitRate: number;
  audioTitle: string;
  promptBlock: string;
};

/** Parse `"4s"` / `"4.5秒"` / `4` into seconds; null when unusable. */
export function parseDurationSec(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value !== "string") return null;
  const m = value.match(/(\d+(?:\.\d+)?)\s*(?:s|秒|sec|secs)?/i);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Pull `台词：…` / `对白：…` / `旁白：…` out of free text. */
export function extractDialogueFromText(text: string | undefined | null): string {
  if (!text) return "";
  const m = text.match(/(?:台词|对白|旁白|口播)[：:]\s*([^\n]+)/);
  if (!m) return "";
  return m[1]!
    .replace(/^[「“"『]/, "")
    .replace(/[」”"』]$/, "")
    .trim()
    .slice(0, 240);
}

function shotNoOf(text: string): string {
  const m = text.match(/镜(?:头)?\s*(\d+)/) || text.match(/第\s*(\d+)\s*镜/);
  return m ? String(Number(m[1])) : "";
}

/**
 * Find the storyboard shot paired with a video node: matches the shot number
 * in the video title (`镜01…`) against the script shots; falls back to a
 * dialogue written in the video title/content itself.
 */
export function extractPairedShotDialogue(
  videoTitle: string,
  videoContent: string,
  shots: AvShotLike[] = [],
): { dialogue: string; durationSec: number | null; shotNo: string } {
  const wanted = shotNoOf(videoTitle || "");
  if (wanted) {
    const hit = shots.find((s) => shotNoOf(`镜${s.no ?? ""}`) === wanted);
    if (hit) {
      const dialogue = (hit.dialogue ?? "").trim() || extractDialogueFromText(hit.visual);
      if (dialogue) {
        return { dialogue, durationSec: parseDurationSec(hit.duration), shotNo: wanted };
      }
    }
  }
  const inline =
    extractDialogueFromText(videoTitle) || extractDialogueFromText(videoContent);
  return { dialogue: inline, durationSec: null, shotNo: wanted };
}

/**
 * Build the paired A/V pacing anchor used by video prompts: dialogue,
 * shot duration, paired audio duration + offset and the fitted rate.
 * Returns null for non-video nodes or when there is nothing paired (no
 * dialogue and no audio track) — callers then leave the prompt untouched.
 */
export function buildAvPacing(input: AvPacingInput): AvPacing | null {
  const nodeType = String(input.nodeType || "");
  if (nodeType !== "video" && nodeType !== "compose") return null;
  const dialogue = (input.dialogue ?? "").trim().slice(0, 300);
  const tracks = (input.audioTracks ?? []).filter(Boolean);
  if (!dialogue && tracks.length === 0) return null;
  const videoDurationSec = parseDurationSec(input.videoDurationSec);
  const track = tracks[0];
  const audioDurationSec = track ? parseDurationSec(track.durationSec ?? null) : null;
  const audioOffsetMs = clampAudioOffsetMs(track?.offsetMs ?? 0);
  const fitRate = computeFitRate(videoDurationSec, audioDurationSec);
  const audioTitle = (track?.title ?? "").trim().slice(0, 60);
  const audioText = (track?.text ?? "").trim().slice(0, 160);

  const lines: string[] = ["音画同步节奏（时间轴按下面参数对齐）："];
  if (videoDurationSec) {
    lines.push(`- 本镜头时长：${videoDurationSec} 秒。`);
  }
  if (dialogue) {
    lines.push(`- 镜头配对台词/旁白：${dialogue}`);
  }
  if (track) {
    const parts: string[] = [];
    if (audioTitle) parts.push(`「${audioTitle}」`);
    if (audioDurationSec) parts.push(`约 ${audioDurationSec} 秒`);
    if (audioOffsetMs !== 0) parts.push(`音画偏移 ${formatAudioOffsetMs(audioOffsetMs)}`);
    if (audioDurationSec && videoDurationSec && fitRate !== 1) {
      parts.push(`播放速率 ${fitRate.toFixed(2)}× 拟合镜头时长`);
    }
    lines.push(`- 配对配音：${parts.join("，") || "已连入"}${audioText ? `；台词内容：${audioText}` : ""}`);
  }
  if (dialogue || track) {
    lines.push(
      "- 节奏要求：台词/旁白要在镜头时长内自然说完，动作起落与台词重音卡点，不要拖出镜头时长。",
    );
  }
  lines.push(
    "（说明：画布时间线与预览已按主时钟真实对齐视频与配音轨，偏移超过 0.12 秒自动纠正；逐字唇形同步 lip-sync 需另接 Wav2Lip 等外部模型，这里不冒充已做唇形同步。）",
  );

  return {
    version: 1,
    dialogue,
    videoDurationSec,
    audioDurationSec,
    audioOffsetMs,
    fitRate,
    audioTitle,
    promptBlock: lines.join("\n"),
  };
}

/**
 * Safely format an AvPacing (from job.params.avPacing, possibly loaded from
 * old persisted jobs) into a prompt block. Unknown shapes yield "".
 */
export function formatAvPacingPrompt(raw: unknown): string {
  if (!raw || typeof raw !== "object") return "";
  const o = raw as Record<string, unknown>;
  if (typeof o.promptBlock === "string" && o.promptBlock.trim()) {
    return o.promptBlock.trim();
  }
  const dialogue = typeof o.dialogue === "string" ? o.dialogue : "";
  const tracks: AvPacingAudioInput[] =
    typeof o.audioTitle === "string" || typeof o.audioDurationSec === "number"
      ? [
          {
            title: typeof o.audioTitle === "string" ? o.audioTitle : "",
            durationSec:
              typeof o.audioDurationSec === "number" ? o.audioDurationSec : undefined,
            offsetMs: typeof o.audioOffsetMs === "number" ? o.audioOffsetMs : 0,
          },
        ]
      : [];
  const built = buildAvPacing({
    nodeType: "video",
    videoDurationSec:
      typeof o.videoDurationSec === "number" ? o.videoDurationSec : null,
    dialogue,
    audioTracks: tracks,
  });
  return built?.promptBlock ?? "";
}
