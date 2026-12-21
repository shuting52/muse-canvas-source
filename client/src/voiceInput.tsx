// Voice input for the Agent composer and the bottom generator.
//
// Primary path: the browser's Web Speech API
// (SpeechRecognition / webkitSpeechRecognition, zh-CN, interim
// results streamed into the text box as the user speaks). When the
// browser has no speech recognition — or it errors out (network /
// service refused) — we fall back to recording with MediaRecorder,
// uploading the audio to the space's blob storage and asking a
// background agent to transcribe it for real
// (requestTranscription → completeTranscription), then filling the
// text box with the transcript. When neither path is available the
// user gets a clear permission/browser hint, never a dead button.

import { useEffect, useRef, useState } from "react";
import { fileToBase64 } from "./standalone/client";
import { api } from "./api";
import { IconMic, IconStop } from "./icons";

interface SpeechAlternativeLike {
  transcript: string;
}
interface SpeechResultLike {
  isFinal: boolean;
  0: SpeechAlternativeLike;
}
interface SpeechEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechResultLike>;
}
interface SpeechErrorLike {
  error: string;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechEventLike) => void) | null;
  onerror: ((event: SpeechErrorLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function speechRecognitionCtor(): SpeechRecognitionCtor | null {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

type Phase = "idle" | "listening" | "recording" | "transcribing";

export function VoiceInputButton({
  value,
  onChange,
  onFinal,
  autoSend = false,
  showToast,
  label = "语音输入",
  tone = "glass",
}: {
  value: string;
  onChange: (text: string) => void;
  // Called with the finished text when autoSend is on.
  onFinal?: (text: string) => void;
  autoSend?: boolean;
  showToast: (msg: string) => void;
  label?: string;
  // "glass" sits on the dark canvas; "paper" sits on the light home composer.
  tone?: "glass" | "paper";
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [seconds, setSeconds] = useState(0);

  const phaseRef = useRef<Phase>("idle");
  phaseRef.current = phase;
  const callbacksRef = useRef({ onChange, onFinal, autoSend, showToast });
  callbacksRef.current = { onChange, onFinal, autoSend, showToast };

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const baseRef = useRef("");
  const finalRef = useRef("");
  const settledRef = useRef(true);
  const fallbackTriedRef = useRef(false);
  const pollTimerRef = useRef<number | undefined>(undefined);

  const setPhaseBoth = (next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  useEffect(() => {
    if (phase !== "listening" && phase !== "recording") return;
    setSeconds(0);
    const timer = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  useEffect(
    () => () => {
      settledRef.current = true;
      try {
        recognitionRef.current?.abort();
      } catch {
        /* already stopped */
      }
      try {
        if (recorderRef.current && recorderRef.current.state !== "inactive") {
          recorderRef.current.stop();
        }
      } catch {
        /* already stopped */
      }
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
    },
    [],
  );

  // Recognition finished (user tapped stop, or the browser ended the
  // session after a pause): keep the final text in the box, and send
  // it straight away when 说完自动发送 is on.
  const settleRecognition = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    recognitionRef.current = null;
    setPhaseBoth("idle");
    const text = `${baseRef.current}${finalRef.current}`.trim();
    callbacksRef.current.onChange(text);
    if (!finalRef.current.trim()) {
      callbacksRef.current.showToast("没听清，再点麦克风说一次，或者直接打字");
      return;
    }
    if (callbacksRef.current.autoSend) {
      callbacksRef.current.onFinal?.(text);
    } else {
      callbacksRef.current.showToast("已填入输入框，检查一下再发送");
    }
  };

  const startRecording = async () => {
    const { showToast: toast } = callbacksRef.current;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setPhaseBoth("idle");
      toast("这个浏览器不支持语音输入：请用 Chrome / Edge / Safari 打开画布，并允许麦克风权限；也可以直接打字");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setPhaseBoth("idle");
      toast("麦克风没打开：在浏览器地址栏/设置里允许这个页面使用麦克风，再点一次麦克风；也可以直接打字");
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
      const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
      void transcribeRecording(blob);
    };
    recorder.start(250);
    setPhaseBoth("recording");
    toast("正在录音，说完再点一次麦克风，录音会转成文字填入输入框");
  };

  const transcribeRecording = async (blob: Blob) => {
    const { showToast: toast, onChange: change, onFinal: final, autoSend: send } =
      callbacksRef.current;
    if (blob.size < 800) {
      setPhaseBoth("idle");
      toast("录音太短没听清，再点麦克风说一次");
      return;
    }
    setPhaseBoth("transcribing");
    try {
      const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
      const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: blob.type || "audio/webm" });
      const { dataBase64, mimeType } = await fileToBase64(file);
      const uploaded = await api.uploadMedia({ dataBase64, mimeType, filename: file.name });
      const job = await api.requestTranscription({ audioUrl: uploaded.url, mimeType });
      if (!job.spawned) {
        setPhaseBoth("idle");
        toast("转写任务没派出去，再点麦克风说一次");
        return;
      }
      let tries = 0;
      pollTimerRef.current = window.setInterval(() => {
        tries += 1;
        void (async () => {
          try {
            const status = await api.transcriptionStatus({ jobId: job.jobId });
            if (status.status === "done") {
              if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
              setPhaseBoth("idle");
              const text = `${baseRef.current}${status.text}`.trim();
              change(text);
              if (send) final?.(text);
              else toast("语音已转成文字填入输入框，检查一下再发送");
            } else if (status.status === "failed") {
              if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
              setPhaseBoth("idle");
              toast(status.error || "语音转写失败，再说一次");
            } else if (tries > 72) {
              if (pollTimerRef.current) window.clearInterval(pollTimerRef.current);
              setPhaseBoth("idle");
              toast("语音转写等太久了，再点麦克风说一次");
            }
          } catch {
            /* transient poll failure: keep waiting */
          }
        })();
      }, 2500);
    } catch (e) {
      setPhaseBoth("idle");
      toast(e instanceof Error ? `语音上传失败：${e.message}` : "语音上传失败，再试一次");
    }
  };

  const startListening = () => {
    const { showToast: toast, onChange: change } = callbacksRef.current;
    baseRef.current = value.trim() ? `${value.replace(/\s+$/, "")} ` : "";
    finalRef.current = "";
    fallbackTriedRef.current = false;
    const Ctor = speechRecognitionCtor();
    if (!Ctor) {
      void startRecording();
      return;
    }
    const recognition = new Ctor();
    recognition.lang = "zh-CN";
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (!result) continue;
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) finalRef.current += transcript;
        else interim += transcript;
      }
      change(`${baseRef.current}${finalRef.current}${interim}`);
    };
    recognition.onerror = (event) => {
      if (settledRef.current) return;
      // No speech yet / aborted by stop: onend settles it.
      if (event.error === "no-speech" || event.error === "aborted") return;
      // Recognition service refused or unreachable: fall back to
      // recording + background transcription instead of dying.
      settledRef.current = true;
      recognitionRef.current = null;
      if (!fallbackTriedRef.current) {
        fallbackTriedRef.current = true;
        toast(
          event.error === "not-allowed" || event.error === "service-not-allowed"
            ? "浏览器语音识别被拒，改用录音转写：请允许麦克风权限"
            : "浏览器语音识别不可用，改用录音转写",
        );
        void startRecording();
      } else {
        setPhaseBoth("idle");
        toast("语音输入不可用：在浏览器设置里允许麦克风权限，再点一次；也可以直接打字");
      }
    };
    recognition.onend = () => settleRecognition();
    recognitionRef.current = recognition;
    settledRef.current = false;
    try {
      recognition.start();
      setPhaseBoth("listening");
    } catch {
      settledRef.current = true;
      recognitionRef.current = null;
      void startRecording();
    }
  };

  const toggle = () => {
    if (phaseRef.current === "listening") {
      try {
        recognitionRef.current?.stop();
      } catch {
        settleRecognition();
      }
      // Some browsers never fire onend after stop(); settle anyway.
      window.setTimeout(() => settleRecognition(), 1200);
      return;
    }
    if (phaseRef.current === "recording") {
      try {
        recorderRef.current?.stop();
      } catch {
        setPhaseBoth("idle");
      }
      return;
    }
    if (phaseRef.current === "transcribing") {
      callbacksRef.current.showToast("正在把录音转成文字，稍等一下");
      return;
    }
    startListening();
  };

  const active = phase === "listening" || phase === "recording";
  const paper = tone === "paper";
  const ariaLabel =
    phase === "listening"
      ? `停止语音输入（正在听，已 ${seconds} 秒）`
      : phase === "recording"
        ? `停止录音并转成文字（已录 ${seconds} 秒）`
        : phase === "transcribing"
          ? "正在把录音转成文字"
          : `${label}：点击开始说话，中文实时填入输入框`;

  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-pressed={active}
        title={ariaLabel}
        onClick={toggle}
        className={`relative grid h-11 w-11 shrink-0 place-items-center rounded-full transition active:scale-95 ${
          active
            ? "voice-listening bg-rose-500 text-white"
            : phase === "transcribing"
              ? paper
                ? "bg-orange-100 text-[#b44d08]"
                : "bg-cyan-400/20 text-cyan-200"
              : paper
                ? "text-[#8a7a63] hover:bg-black/[0.05] hover:text-[#2b2118]"
                : "text-[#c9c9d1] hover:bg-white/10 hover:text-white"
        }`}
      >
        {phase === "transcribing" ? (
          <span
            aria-hidden="true"
            className={`animate-spin rounded-full border-2 ${
              paper
                ? "border-orange-200 border-t-[#e86a17]"
                : "border-cyan-200/30 border-t-cyan-200"
            }`}
            style={{ width: 18, height: 18 }}
          />
        ) : active ? (
          <IconStop size={17} />
        ) : (
          <IconMic size={19} />
        )}
      </button>
      {active && (
        <span
          className={`flex items-center gap-1.5 text-xs font-medium ${paper ? "text-rose-600" : "text-rose-200"}`}
          role="status"
        >
          <span aria-hidden="true" className="flex h-4 items-center gap-[3px]">
            {[0, 1, 2, 3].map((i) => (
              <span
                key={i}
                className={`voice-bar w-[3px] rounded-full ${paper ? "bg-rose-500" : "bg-rose-300"}`}
                style={{ height: 14, animationDelay: `${i * 0.13}s` }}
              />
            ))}
          </span>
          {phase === "listening" ? "正在听" : "录音中"} {seconds}s
        </span>
      )}
      {phase === "transcribing" && (
        <span
          className={`text-xs font-medium ${paper ? "text-[#b44d08]" : "text-cyan-200"}`}
          role="status"
        >
          转写中…
        </span>
      )}
    </span>
  );
}
