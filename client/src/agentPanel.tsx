// Agent creation panel (right-side session).
//
// The user describes an idea or picks a /skill, optionally @-references
// canvas nodes （主体）, uploads reference files, and tunes creation
// settings (model / ratio / clarity / duration / style / count).
// Sending stores the message server-side and spawns a background
// agent that plans a workflow, creates nodes + edges on the canvas
// (applyCanvasOps), optionally enqueues generation (auto mode), and
// reports progress + a final summary back into this conversation.
// Sessions persist server-side; 新会话 starts fresh, history can be
// reopened from the header.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fileToBase64 } from "./standalone/client";
import { actionFields } from "./standalone/fields";
import { MediaImg } from "./standalone/mediaView";
import {
  ackDirectCanvasOps,
  computeDirectStages,
  enqueueDraftNodeFromReply,
  notifyDirectCanvasOps,
  type DirectCanvasOp,
  type DirectRunMeta,
} from "./standalone/directCanvas";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import { BUILTIN_SKILLS, loadDisabledSkills } from "./skillCenter";
import {
IconArrowUp,
IconAt,
IconBot,
IconCheck,
IconChevronDown,
IconCube,
IconHistory,
IconImage,
IconListManage,
IconPenSquare,
IconPlus,
IconSearch,
IconBolt,
IconSliders,
IconSparkles,
IconStop,
IconTarget,
IconTrash,
IconUpload,
IconVideo,
IconWand,
IconX,
} from "./icons";
import { VoiceInputButton } from "./voiceInput";
import {
AgentTaskCard,
PERMISSION_META,
type PermissionLevel,
} from "./creationFlow";
import { setAutopilotEnabled } from "./standalone/directAutopilot";

const FIELDS = actionFields<typeof Actions>();

type CanvasNode = ApiResponse<typeof api, "getCanvas">["nodes"][number];
type AgentData = ApiResponse<typeof api, "listAgentMessages">;
type AgentMessage = AgentData["messages"][number];
type AgentRun = AgentData["runs"][number];
type AgentRunDirect = AgentRun & { direct?: DirectRunMeta | null };
type AgentDataDirect = AgentData & { canvasOps?: DirectCanvasOp[] };
type AgentSession = AgentData["sessions"][number];
type CustomSkill = ApiResponse<typeof api, "listAgentSkills">["skills"][number];

export type AgentAttachment = {
  name: string;
  type: string;
  url: string;
  nodeId: string | null;
};
export type AgentReference = {
  nodeId: string;
  title: string;
  type: CanvasNode["type"];
  url: string;
  content: string;
  thumbUrl: string;
  posterUrl: string;
  status: string;
};

const NODE_TYPE_LABEL: Record<CanvasNode["type"], string> = {
  text: "文本",
  image: "图片",
  video: "视频",
  audio: "音频",
  script: "脚本",
  compose: "视频合成",
  config: "生成配置",
  sequence: "序列",
};
export type StudioSettings = {
  sourceKind: "idea" | "script" | "upload" | "ecommerce" | "generate" | "overseas";
  episodes: number;
  genres: string[];
  market: "domestic" | "overseas";
  episodeDuration: number;
  dramaMaster?: boolean;
  region?: string;
  language?: string;
  durationBand?: string;
};

type Settings = {
  mode: "fullauto" | "auto" | "confirm";
  permission: PermissionLevel;
  mediaKind: "video" | "image" | "3d";
  model: string;
  aspect: "智能" | "21:9" | "16:9" | "4:3" | "1:1" | "3:4" | "9:16" | "3:2" | "2:3" | "4:5";
  resolution: "智能" | "480P" | "720P" | "1080P";
  duration: number;
  style: string;
  count: number;
  studio: StudioSettings | null;
  voice: string;
};

const DEFAULT_SETTINGS: Settings = {
  mode: "fullauto",
  permission: "auto",
  mediaKind: "video",
  model: "智能模型",
  aspect: "智能",
  resolution: "720P",
  duration: 10,
  style: "",
  count: 1,
  studio: null,
  voice: "",
};

const PILLS = ["音乐MV", "口播包装", "手绘知识动画", "资讯快报", "万物定格动画", "舞蹈复刻", "热舞导演", "短剧工作室", "艺术字助手", "整理画布"];

const MODE_LABEL: Record<Settings["mode"], string> = {
  fullauto: "全自动",
  auto: "自动模式",
  confirm: "确认模式",
};

const OFFICIAL_SKILLS: Array<{ name: string; desc: string }> = BUILTIN_SKILLS.map((s) => ({ name: s.name, desc: s.desc }));

const ASPECTS: Settings["aspect"][] = ["智能", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16", "3:2", "2:3", "4:5"];
const RESOLUTIONS: Settings["resolution"][] = ["智能", "480P", "720P", "1080P"];
const STYLES = ["", "电影感", "写实", "动漫", "广告大片", "治愈清新", "赛博朋克"];
const MODELS: Record<Settings["mediaKind"], string[]> = {
  // v0.11.6: Muse Video 2 (muse-video-2.0) is the top/default video model option.
  video: ["智能模型", "muse-video-2.0", "Muse Video"],
  image: ["智能模型", "muse-image-2.0"],
  "3d": ["智能模型", "muse-image-2.0 · 3D风格渲染"],
};
const MODEL_LABELS: Record<string, string> = {
  "muse-video-2.0": "Muse Video 2（30s 音画同步）",
  "muse-image-2.0": "Muse Image 2",
  "Muse Video": "Muse Video（经典）",
};
function agentModelLabel(model: string): string {
  return MODEL_LABELS[model] ?? model;
}

function aspectRect(aspect: Settings["aspect"]): { w: number; h: number } {
  if (aspect === "智能") return { w: 16, h: 16 };
  const [a = 1, b = 1] = aspect.split(":").map(Number);
  const scale = 20 / Math.max(a, b);
  return { w: Math.max(7, Math.round(a * scale)), h: Math.max(7, Math.round(b * scale)) };
}

function nodeReference(node: CanvasNode): AgentReference {
  const shotsText =
    node.type === "script" && node.shots.length
      ? node.shots
          .map((shot) => `镜${shot.no} ${shot.shot}：${shot.visual}${shot.dialogue ? `｜台词：${shot.dialogue}` : ""}`)
          .join("\n")
      : "";
  const content = [node.content.trim(), shotsText].filter(Boolean).join("\n").slice(0, 2000);
  return {
    nodeId: node.id,
    title: node.title,
    type: node.type,
    url: node.mediaUrl.startsWith("blob:") ? "" : node.mediaUrl,
    content,
    thumbUrl: node.thumbUrl.startsWith("blob:") ? "" : node.thumbUrl,
    posterUrl: node.posterUrl.startsWith("blob:") ? "" : node.posterUrl,
    status: node.status,
  };
}

function referenceThumb(ref: AgentReference): string {
  if (ref.type === "image") return ref.thumbUrl || ref.url;
  if (ref.type === "video" || ref.type === "compose") return ref.posterUrl;
  return "";
}

type MenuKind = "add" | "settings" | "skills" | "at" | "mode" | "history" | "canvasAdd" | "assetAdd" | null;

export type AgentSignal = {
  seq: number;
  prefill?: string;
  /** v0.11.5: prefill the composer with a ready-to-edit draft. */
  draft?: string;
  openSkills?: boolean;
  focus?: boolean;
  // Adopt this session (e.g. one the 短剧工作室 panel just started).
  sessionId?: string;
  // 节点加入对话： bring these canvas nodes in as reference chips.
  referenceNodeIds?: string[];
  // 按 a 键唤出： switch the panel to 全自动 mode on open.
  fullAuto?: boolean;
  // Skill 中心一键运行： send this skill message immediately.
  skillRun?: { name: string; template: string; prompt: string };
} | null;

export function AgentPanel({
  canvasId,
  open,
  permission,
  signal,
  nodes,
  onClose,
  onCreateMediaNode,
  onApplyDirectCanvasOps,
  onRunActiveChange,
  onLocateNode,
  onOpenStudio,
  onOpenMusicMv,
  showToast,
}: {
  canvasId: string;
  open: boolean;
  // 权限分级 from the canvas toolbar; sent with every message so
  // the Agent honors 生成前确认 / 删除确认 server-side too.
  permission: PermissionLevel;
  signal: AgentSignal;
  nodes: CanvasNode[];
  onClose: () => void;
  onCreateMediaNode: (attachment: AgentAttachment) => string | null;
  // Direct mode: merge ops (nodes/edges/media backfills Muse produced) into
  // the live React canvas state. Returns false if the canvas isn't ready yet
  // (the ops stay queued and are retried on the next poll).
  onApplyDirectCanvasOps?: (ops: DirectCanvasOp[]) => boolean;
  // v0.10.5: also report the active run id so App can key its one-time
  // Agent-panel auto-close per run (backend canvas-poll path).
  onRunActiveChange: (active: boolean, activeRunId?: string | null) => void;
  onLocateNode: (nodeId: string) => void;
  onOpenStudio: () => void;
  onOpenMusicMv: () => void;
  showToast: (msg: string) => void;
}) {
  const [sessionId, setSessionId] = useState<string | null | undefined>(undefined);
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [runs, setRuns] = useState<AgentRun[]>([]);
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<AgentAttachment[]>([]);
  const [references, setReferences] = useState<AgentReference[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [skillName, setSkillName] = useState("");
  const [skillTemplate, setSkillTemplate] = useState("");
  const [menu, setMenu] = useState<MenuKind>(null);
  const [inlineMenu, setInlineMenu] = useState<{ kind: "slash" | "at"; query: string; start: number } | null>(null);
  const [skillSearch, setSkillSearch] = useState("");
  const [customSkills, setCustomSkills] = useState<CustomSkill[]>([]);
  const [skillModal, setSkillModal] = useState<"create" | "manage" | null>(null);
  const [newSkill, setNewSkill] = useState({ name: "", description: "", template: "" });
  const [skillError, setSkillError] = useState("");
  const [checked, setChecked] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  // 语音输入：说完自动发送 (default off — transcript lands in the
  // box for a quick check first).
  const [voiceAutoSend, setVoiceAutoSend] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [pendingSkillRun, setPendingSkillRun] = useState<{ name: string; template: string; prompt: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<string | null | undefined>(undefined);
  sessionRef.current = sessionId;

  const activeRuns = useMemo(
    () =>
      runs
        .filter((r) => r.status === "queued" || r.status === "running")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [runs],
  );
  const activeRun = activeRuns[0] ?? null;
  const queueIndexByRunId = useMemo(
    () => new Map(activeRuns.map((r, i) => [r.id, i])),
    [activeRuns],
  );
  const runById = useMemo(() => new Map(runs.map((r) => [r.id, r])), [runs]);
  const sessionTitle =
    sessionId && sessions.find((s) => s.id === sessionId)?.title
      ? (sessions.find((s) => s.id === sessionId)?.title ?? "新会话")
      : "新会话";

  const fetchInFlightRef = useRef(false);
  const fetchSkipRef = useRef(0);
  const fetchData = useCallback(async (target?: string | null) => {
    // Single-flight with failure backoff: overlapping 3s polls piled
    // up behind slow requests and starved the canvas load.
    if (fetchInFlightRef.current) return;
    if (target === undefined && fetchSkipRef.current > 0) {
      fetchSkipRef.current -= 1;
      return;
    }
    fetchInFlightRef.current = true;
    try {
      const wanted = target !== undefined ? target : sessionRef.current;
      const res = (await (wanted === undefined
        ? api.listAgentMessages({ canvasId })
        : api.listAgentMessages({ canvasId, sessionId: wanted }))) as AgentDataDirect;
      setSessions(res.sessions);
      // Only adopt the server's active session on first load or when
      // it matches what we asked for, so polling never yanks the
      // user out of a fresh 新会话 they just opened.
      if (sessionRef.current === undefined || sessionRef.current === res.activeSessionId) {
        if (sessionRef.current === undefined) setSessionId(res.activeSessionId);
        setMessages(res.messages);
        setRuns(res.runs);
      }
      // Direct mode: Muse produced canvas nodes/edges/media — merge them into
      // the live canvas, then acknowledge so they don't re-apply.
      const ops = Array.isArray(res.canvasOps) ? res.canvasOps : [];
      if (ops.length && onApplyDirectCanvasOps) {
        const applied = onApplyDirectCanvasOps(ops);
        if (applied) ackDirectCanvasOps(canvasId, ops.map((op) => op.id));
      }
    } catch {
      fetchSkipRef.current = 2;
    } finally {
      fetchInFlightRef.current = false;
    }
  }, [canvasId, onApplyDirectCanvasOps]);

  // Direct-mode ops wake the panel immediately instead of waiting for the 3s
  // poll: museDirect dispatches this event right after queueing an op.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onDirectOps = () => {
      window.setTimeout(() => void fetchData(), 120);
    };
    window.addEventListener("muse-canvas-direct-ops", onDirectOps);
    return () => window.removeEventListener("muse-canvas-direct-ops", onDirectOps);
  }, [fetchData]);

  const fetchSkills = useCallback(async () => {
    try {
      const res = await api.listAgentSkills({});
      setCustomSkills(res.skills);
    } catch {
      /* skills menu still shows official ones */
    }
  }, []);

  // The panel is always mounted (so a running Agent keeps reporting
  // with it closed), but its first fetch must not compete with the
  // canvas load itself on a phone connection: give getCanvas a head
  // start, then check for an active run. Skills load on first open.
  useEffect(() => {
    const timer = window.setTimeout(() => void fetchData(), 2500);
    return () => window.clearTimeout(timer);
  }, [fetchData]);

  useEffect(() => {
    if (open) {
      void fetchData();
      void fetchSkills();
    }
  }, [open, fetchData, fetchSkills]);

  useEffect(() => {
    onRunActiveChange(Boolean(activeRun), activeRun?.id ?? null);
  }, [activeRun, onRunActiveChange]);

  useEffect(() => {
    if (!open && !activeRun) return;
    const timer = window.setInterval(() => void fetchData(), 3000);
    return () => window.clearInterval(timer);
  }, [open, activeRun, fetchData]);

  useEffect(() => {
    if (!activeRun) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeRun]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && open) el.scrollTop = el.scrollHeight;
  }, [messages, runs, open]);

  // Parent signals: open with a prefilled /skill, open the skill
  // menu, or just focus the input （从灵感开始 / 从角色开始 / 技能栏）.
  const signalSeq = signal?.seq ?? 0;
  useEffect(() => {
    if (!signal || signalSeq === 0) return;
    if (signal.sessionId) {
      setSessionId(signal.sessionId);
      sessionRef.current = signal.sessionId;
      void fetchData(signal.sessionId);
    }
    if (signal.prefill) {
      const name = signal.prefill.replace(/^\//, "").trim();
      setSkillName(name);
      setSkillTemplate("");
      setInput((cur) => (cur.includes(`/${name}`) ? cur : `/${name} ${cur}`));
    }
    if (signal.draft) {
      setInput(signal.draft);
    }
    if (signal.fullAuto) {
      setSettings((cur) => ({ ...cur, mode: "fullauto" }));
    }
    if (signal.openSkills) {
      setMenu("skills");
      void fetchSkills();
    }
    if (signal.skillRun) {
      setSkillName(signal.skillRun.name);
      setSkillTemplate(signal.skillRun.template);
      setMenu(null);
      setPendingSkillRun(signal.skillRun);
    }
    if (signal.referenceNodeIds?.length) {
      const picked = signal.referenceNodeIds
        .map((id) => nodes.find((n) => n.id === id))
        .filter((n): n is CanvasNode => Boolean(n));
      if (picked.length) {
        setReferences((list) => {
          const known = new Set(list.map((r) => r.nodeId));
          return [...list, ...picked.filter((n) => !known.has(n.id)).map(nodeReference)];
        });
        setInput((cur) => {
          const tokens = picked.map((n) => `@${n.title}`).filter((t) => !cur.includes(t));
          return tokens.length
            ? `${cur}${cur && !cur.endsWith(" ") ? " " : ""}${tokens.join(" ")} `
            : cur;
        });
      }
    }
    if (signal.focus || signal.prefill || signal.draft) {
      window.setTimeout(() => textareaRef.current?.focus(), 60);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signalSeq]);

  const pickSkill = useCallback(
    (name: string, template = "") => {
      // 短剧工作室 / 音乐MV have their own structured settings panels.
      if (name === "短剧工作室") {
        setMenu(null);
        setInlineMenu(null);
        onOpenStudio();
        return;
      }
      if (name === "音乐MV") {
        setMenu(null);
        setInlineMenu(null);
        onOpenMusicMv();
        return;
      }
      setSkillName(name);
      setSkillTemplate(template);
      setMenu(null);
      setInlineMenu(null);
      setInput((cur) => {
        if (name === "Goal") return cur.startsWith("目标：") ? cur : `目标：${cur.replace(/^\/Goal\s*/, "")}`;
        const token = `/${name}`;
        if (cur.includes(token)) return cur;
        // Replace a half-typed /token if present, else prepend.
        const replaced = cur.replace(/(?:^|\s)\/[^\s/]*$/, (m) => `${m.startsWith(" ") ? " " : ""}${token} `);
        return replaced === cur ? `${token} ${cur}` : replaced;
      });
      window.setTimeout(() => textareaRef.current?.focus(), 30);
    },
    [onOpenStudio, onOpenMusicMv],
  );

  const addReference = useCallback((node: CanvasNode) => {
    setReferences((list) =>
      list.some((r) => r.nodeId === node.id) ? list : [...list, nodeReference(node)],
    );
  }, []);

  const insertReference = useCallback(
    (node: CanvasNode) => {
      addReference(node);
      setMenu(null);
      setInlineMenu(null);
      setInput((cur) => {
        const token = `@${node.title}`;
        if (cur.includes(token)) return cur;
        const replaced = cur.replace(/@[^\s@]*$/, `${token} `);
        return replaced === cur ? `${cur}${cur && !cur.endsWith(" ") ? " " : ""}${token} ` : replaced;
      });
      window.setTimeout(() => textareaRef.current?.focus(), 30);
    },
    [addReference],
  );

  const onInputChange = (value: string, cursor: number) => {
    setInput(value);
    const before = value.slice(0, cursor);
    const at = before.match(/@([^\s@]*)$/);
    if (at) {
      setInlineMenu({ kind: "at", query: at[1] ?? "", start: cursor - (at[0]?.length ?? 0) });
      return;
    }
    const slash = before.match(/(?:^|\s)\/([^\s/]*)$/);
    if (slash) {
      setInlineMenu({ kind: "slash", query: slash[1] ?? "", start: cursor - (slash[1]?.length ?? 0) - 1 });
      return;
    }
    setInlineMenu(null);
  };

  const uploadFiles = useCallback(
    async (files: File[]) => {
      const media = files.filter((f) => /^(image|video)\//.test(f.type));
      if (!media.length) {
        showToast("只能添加图片或视频作为参考");
        return;
      }
      setUploading(true);
      for (const file of media.slice(0, 4)) {
        if (file.size > 18 * 1024 * 1024) {
          showToast(`「${file.name}」超过 18MB，没能上传`);
          continue;
        }
        try {
          const { dataBase64, mimeType } = await fileToBase64(file);
          const res = await api.uploadMedia({ dataBase64, mimeType, filename: file.name });
          setAttachments((list) =>
            [...list, { name: file.name, type: mimeType, url: res.url, nodeId: null }].slice(0, 8),
          );
        } catch {
          showToast(`「${file.name}」上传失败，再试一次`);
        }
      }
      setUploading(false);
      setMenu(null);
    },
    [showToast],
  );

  const sendPayload = useCallback(
    async (payload: {
      content: string;
      skillName: string;
      skillTemplate: string;
      settings: Settings;
      attachments: AgentAttachment[];
      references: AgentReference[];
    }) => {
      setSending(true);
      try {
        const res = await api.sendAgentMessage({
          canvasId,
          sessionId: sessionRef.current ?? null,
          content: payload.content,
          skillName: payload.skillName,
          skillTemplate: payload.skillTemplate,
          settings: { ...payload.settings, permission },
          attachments: payload.attachments,
          references: payload.references,
        });
        setSessionId(res.sessionId);
        sessionRef.current = res.sessionId;
        await fetchData(res.sessionId);
        if (res.queued) {
          showToast(`并行已满 4 个，已排队（前面 ${res.queuePosition} 条），有槽位自动执行`);
        } else if (res.spawned && res.activeRuns > 1) {
          showToast(`已并行启动（同时执行 ${res.activeRuns} 个任务），不用等上一个`);
        } else if (!res.spawned) {
          showToast("Agent 没能启动，面板里可以重试发送");
        }
        return true;
      } catch (e) {
        showToast(e instanceof Error ? `发送失败：${e.message}` : "发送失败，再试一次");
        return false;
      } finally {
        setSending(false);
      }
    },
    [canvasId, fetchData, permission, showToast],
  );

  const handleSend = useCallback(async (contentOverride?: string) => {
    const content = (contentOverride ?? input).trim();
    if (!content) {
      showToast("先输入想法、剧本，或点麦克风说话、点一个技能胶囊");
      textareaRef.current?.focus();
      return;
    }
    if (sending) return;
    const ok = await sendPayload({
      content,
      skillName,
      skillTemplate,
      settings,
      attachments,
      references,
    });
    if (ok) {
      setInput("");
      setAttachments([]);
      setReferences([]);
      setSkillName("");
      setSkillTemplate("");
      setMenu(null);
      setInlineMenu(null);
    }
  }, [attachments, input, references, sendPayload, sending, settings, showToast, skillName, skillTemplate]);

  // Skill 中心一键运行： fire the queued skill message with the
  // panel's current settings/attachments/references, then clear the
  // composer skill state like a normal send.
  useEffect(() => {
    if (!pendingSkillRun || sending) return;
    const run = pendingSkillRun;
    setPendingSkillRun(null);
    void (async () => {
      const ok = await sendPayload({
        content: run.prompt,
        skillName: run.name,
        skillTemplate: run.template,
        settings,
        attachments,
        references,
      });
      if (ok) {
        setAttachments([]);
        setReferences([]);
        setSkillName("");
        setSkillTemplate("");
        showToast(`技能「${run.name}」已发送给 Agent，正在按技能流程执行`);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSkillRun]);

  const retryRun = useCallback(
    (run: AgentRun, continueFullAuto = false) => {
      const original = messages.find((m) => m.id === run.userMessageId);
      if (!original) return;
      const detected =
        OFFICIAL_SKILLS.find((s) => original.content.includes(`/${s.name}`))?.name ?? "";
      const baseSettings = original.settings ?? settings;
      if (continueFullAuto) {
        try {
          setAutopilotEnabled(canvasId, true);
        } catch {
          /* storage unavailable: scheduler still defaults to enabled */
        }
      }
      void sendPayload({
        // 继续全自动： resume the chain reusing finished nodes
        // instead of regenerating everything from scratch.
        content: continueFullAuto
          ? `继续全自动（复用已完成节点，不要重复生成已完成的；只补未生成/失败的、未完成的合成与封面）：${original.content.replace(/^继续全自动（[^）]*）：/, "")}`
          : original.content,
        skillName: detected,
        skillTemplate: "",
        settings: continueFullAuto ? { ...baseSettings, mode: "fullauto" } : baseSettings,
        attachments: original.attachments,
        references: original.references,
      });
    },
    [canvasId, messages, sendPayload, settings],
  );

  const stopFullAuto = useCallback(
    async (run: AgentRun) => {
      if (stopping) return;
      setStopping(true);
      try {
        // v0.13.8: 「停止全自动」 also pauses the canvas autopilot scheduler so
        // no further pipeline nodes are auto-triggered after this tap.
        try {
          setAutopilotEnabled(canvasId, false);
        } catch {
          /* storage unavailable: stopAgentRun below still cancels the run */
        }
        const res = await api.stopAgentRun({ runId: run.id });
        showToast(
          res.stopped
            ? `已停止全自动：取消 ${res.cancelledJobs} 个未完成生成，已生成的结果保留，可点「继续全自动」恢复`
            : "这个任务已经结束了，不用再停",
        );
        await fetchData(run.sessionId);
      } catch (e) {
        showToast(e instanceof Error ? `停止失败：${e.message}` : "停止失败，再试一次");
      } finally {
        setStopping(false);
      }
    },
    [canvasId, fetchData, showToast, stopping],
  );

  const newSession = useCallback(() => {
    setSessionId(null);
    sessionRef.current = null;
    setMessages([]);
    setRuns([]);
    setMenu(null);
    window.setTimeout(() => textareaRef.current?.focus(), 30);
  }, []);

  const openSession = useCallback(
    (id: string) => {
      setSessionId(id);
      sessionRef.current = id;
      setMenu(null);
      void fetchData(id);
    },
    [fetchData],
  );

  const saveSkill = useCallback(async () => {
    const name = newSkill.name.trim().replace(/^\//, "");
    if (!name) {
      setSkillError("先填技能名称");
      return;
    }
    if (!newSkill.template.trim()) {
      setSkillError("先填提示词模板，Agent 会按它执行");
      return;
    }
    try {
      await api.createAgentSkill({
        name,
        description: newSkill.description.trim(),
        template: newSkill.template.trim(),
      });
      await fetchSkills();
      setSkillModal(null);
      setNewSkill({ name: "", description: "", template: "" });
      setSkillError("");
      showToast(`技能「${name}」已保存，在技能菜单里就能用`);
      pickSkill(name, newSkill.template.trim());
    } catch (e) {
      setSkillError(e instanceof Error ? e.message : "保存失败，再试一次");
    }
  }, [fetchSkills, newSkill, pickSkill, showToast]);

  const skillCandidates = useMemo(() => {
    const q = skillSearch.trim().toLowerCase();
    const disabled = loadDisabledSkills();
    const official = OFFICIAL_SKILLS.filter(
      (s) => !disabled.has(s.name) && (!q || s.name.toLowerCase().includes(q) || s.desc.includes(q)),
    );
    const custom = customSkills.filter(
      (s) => !disabled.has(s.name) && (!q || s.name.toLowerCase().includes(q) || s.description.includes(q)),
    );
    return { official, custom };
  }, [customSkills, skillSearch]);

  const inlineSkillCandidates = useMemo(() => {
    if (!inlineMenu || inlineMenu.kind !== "slash") return [];
    const q = inlineMenu.query.toLowerCase();
    const disabled = loadDisabledSkills();
    return [
      ...OFFICIAL_SKILLS.filter((s) => !disabled.has(s.name) && s.name.toLowerCase().includes(q)).map((s) => ({ ...s, template: "", custom: false })),
      ...customSkills
        .filter((s) => !disabled.has(s.name) && s.name.toLowerCase().includes(q))
        .map((s) => ({ name: s.name, desc: s.description, template: s.template, custom: true })),
    ].slice(0, 8);
  }, [customSkills, inlineMenu]);

  const inlineNodeCandidates = useMemo(() => {
    if (!inlineMenu || inlineMenu.kind !== "at") return [];
    const q = inlineMenu.query.toLowerCase();
    return nodes.filter((n) => n.title.toLowerCase().includes(q)).slice(0, 8);
  }, [inlineMenu, nodes]);

  const assetNodes = useMemo(
    () => nodes.filter((n) => n.asset || (n.mediaUrl && !n.mediaUrl.startsWith("blob:"))),
    [nodes],
  );

  // 全自动 stage checklist, derived from the run's 【全自动·阶段】
  // progress messages so the panel shows exactly where the chain is
  // （规划/建节点/生成 x/y/合成/封面/完成）, including 暂停/已停止.
  // v0.9.3: direct-mode runs carry `run.direct` (honest facts: blueprint
  // received, nodes really created, media really attached) — stages are computed
  // from those facts only, NEVER from run.status === "done".
  const FULLAUTO_STAGES = ["规划", "建节点", "生成", "合成", "封面", "完成"] as const;
  const directMetaOf = (run: AgentRun): DirectRunMeta | null =>
    (run as AgentRunDirect).direct ?? null;
  const renderFullAutoStages = (run: AgentRun) => {
    const dm = directMetaOf(run);
    if (dm) {
      const stopped = run.status === "cancelled";
      const failed = run.status === "failed";
      const running = run.status === "running" || run.status === "queued";
      const stages = computeDirectStages({ ...dm, running, status: run.status });
      const flags = [
        stages.planning,
        stages.nodes,
        stages.generate,
        stages.compose,
        stages.cover,
        stages.complete,
      ];
      const currentIdx = flags.findIndex((f) => !f);
      const statusWord = stopped
        ? "已停止"
        : failed
          ? "已暂停，可继续"
          : running
            ? dm.awaitingMedia
              ? "等待 Muse 后续生成…"
              : "执行中"
            : stages.complete
              ? "已完成"
              : (dm.createdNodes ?? 0) > 0
                ? "已建节点 · 尚未生成完成"
                : "已收到回复 · 未建节点";
      return (
        <div
          className="mt-2 w-full max-w-[88%] rounded-2xl border border-cyan-300/20 bg-cyan-400/8 px-3.5 py-2.5"
          role="status"
          aria-label={`全自动阶段：${statusWord}${dm.mediaAttached ? `，生成 ${dm.mediaAttached}` : ""}`}
        >
          <p className="flex items-center gap-1.5 text-xs font-medium text-cyan-100">
            <IconBolt size={13} />
            全自动 · {statusWord}
            {dm.mediaAttached > 0 && (
              <span className="font-normal text-[var(--dim)]">生成 {dm.mediaAttached}</span>
            )}
          </p>
          <ol className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-1.5">
            {FULLAUTO_STAGES.map((stage, i) => {
              const doneStage = flags[i] ?? false;
              const current = !doneStage && i === currentIdx && !stopped;
              return (
                <li key={stage} className="flex items-center gap-1">
                  <span
                    className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] ${
                      doneStage
                        ? "bg-emerald-400/15 text-emerald-200"
                        : current
                          ? failed
                            ? "bg-amber-400/20 font-medium text-amber-100"
                            : "bg-cyan-300 font-semibold text-[#04121d]"
                          : "bg-white/6 text-[var(--dim)]"
                    }`}
                  >
                    {doneStage ? <IconCheck size={10} /> : null}
                    {stage}
                    {stage === "生成" && dm.mediaAttached > 0 ? ` ${dm.mediaAttached}` : ""}
                  </span>
                  {i < FULLAUTO_STAGES.length - 1 && (
                    <span aria-hidden="true" className="text-[10px] text-[var(--dim)]">
                      ›
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
      );
    }
    const progressTexts = messages
      .filter((m) => m.runId === run.id && m.role === "progress")
      .map((m) => m.content);
    let stageIdx = 0;
    let genCount = "";
    let paused = false;
    for (const text of progressTexts) {
      const match = text.match(/【全自动·(规划|建节点|生成|合成|封面|完成|暂停|已停止)(?:\s+(\d+\/\d+))?】/);
      if (!match) continue;
      if (match[1] === "暂停") paused = true;
      else if (match[1] !== "已停止") {
        paused = false;
        stageIdx = Math.max(stageIdx, FULLAUTO_STAGES.indexOf(match[1] as (typeof FULLAUTO_STAGES)[number]));
      }
      if (match[2]) genCount = match[2];
    }
    if (run.status === "done") stageIdx = FULLAUTO_STAGES.length - 1;
    const stopped = run.status === "cancelled";
    const failed = run.status === "failed";
    return (
      <div
        className="mt-2 w-full max-w-[88%] rounded-2xl border border-cyan-300/20 bg-cyan-400/8 px-3.5 py-2.5"
        role="status"
        aria-label={`全自动阶段：${stopped ? "已停止" : paused || failed ? "已暂停" : FULLAUTO_STAGES[stageIdx]}${genCount ? `，生成 ${genCount}` : ""}`}
      >
        <p className="flex items-center gap-1.5 text-xs font-medium text-cyan-100">
          <IconBolt size={13} />
          全自动{stopped ? " · 已停止" : paused || failed ? " · 已暂停，可继续" : run.status === "done" ? " · 已完成" : " · 执行中"}
          {genCount && <span className="font-normal text-[var(--dim)]">生成 {genCount}</span>}
        </p>
        <ol className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-1.5">
          {FULLAUTO_STAGES.map((stage, i) => {
            const doneStage = run.status === "done" || i < stageIdx;
            const current = !doneStage && i === stageIdx && !stopped;
            return (
              <li key={stage} className="flex items-center gap-1">
                <span
                  className={`flex items-center gap-1 rounded-full px-2 py-1 text-[11px] ${
                    doneStage
                      ? "bg-emerald-400/15 text-emerald-200"
                      : current
                        ? paused || failed
                          ? "bg-amber-400/20 font-medium text-amber-100"
                          : "bg-cyan-300 font-semibold text-[#04121d]"
                        : "bg-white/6 text-[var(--dim)]"
                  }`}
                >
                  {doneStage ? <IconCheck size={10} /> : null}
                  {stage}
                  {stage === "生成" && genCount ? ` ${genCount}` : ""}
                </span>
                {i < FULLAUTO_STAGES.length - 1 && <span aria-hidden="true" className="text-[10px] text-[var(--dim)]">›</span>}
              </li>
            );
          })}
        </ol>
      </div>
    );
  };

  // 成片/封面 (and any named node) in an agent reply becomes a
  // tap-to-locate chip, as long as the node is still on the canvas.
  const renderLocateChips = (content: string) => {
    const found: Array<{ kind: string; node: CanvasNode }> = [];
    const seen = new Set<string>();
    const pattern = /(成片|封面|时间线|节点)节点?[：:]\s*([A-Za-z0-9][A-Za-z0-9_-]{2,63})/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(content)) !== null) {
      const nodeId = match[2] ?? "";
      if (seen.has(nodeId)) continue;
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) continue;
      seen.add(nodeId);
      found.push({ kind: match[1] ?? "节点", node });
    }
    if (!found.length) return null;
    return (
      <div className="mt-2 flex flex-wrap gap-1.5">
        {found.map(({ kind, node }) => (
          <button
            key={node.id}
            type="button"
            aria-label={`定位${kind}节点 ${node.title}`}
            onClick={() => onLocateNode(node.id)}
            className="flex min-h-10 items-center gap-1.5 rounded-full bg-cyan-400/15 py-1 pl-1.5 pr-3 text-xs font-medium text-cyan-100 transition hover:bg-cyan-400/25 active:scale-[0.98]"
          >
            {node.thumbUrl || node.posterUrl ? (
              <MediaImg
                src={node.thumbUrl || node.posterUrl}
                alt=""
                loading="lazy"
                decoding="async"
                className="h-7 w-10 rounded-full object-cover"
              />
            ) : null}
            {kind}：{node.title}
            <span className="text-cyan-300/80">定位 ›</span>
          </button>
        ))}
      </div>
    );
  };

  if (!open) return null;

  const popover =
    "absolute bottom-full left-0 right-0 z-30 mb-2 overflow-hidden rounded-3xl glass-strong shadow-[0_24px_60px_rgba(0,0,0,0.65)]";
  const menuRow =
    "flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-sm transition hover:bg-white/5";
  const iconBtn =
    "grid h-9 w-9 shrink-0 place-items-center rounded-full text-[#c9c9d1] transition hover:bg-white/10 hover:text-white";

  const renderSkillMenu = () => (
    <div className={popover} role="menu" aria-label="技能菜单">
      <div className="border-b border-white/5 p-2.5">
        <div className="relative">
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--dim)]">
            <IconSearch size={15} />
          </span>
          <input
            aria-label="搜索技能"
            value={skillSearch}
            placeholder="搜索技能"
            onChange={(e) => setSkillSearch(e.target.value)}
            className="w-full rounded-xl bg-black/40 py-2.5 pl-9 pr-3 text-sm outline-none placeholder:text-[var(--dim)] focus:ring-1 focus:ring-white/20"
          />
        </div>
      </div>
      <div className="agent-scroll max-h-[46dvh] overflow-y-auto p-1.5">
        <button type="button" role="menuitem" aria-label="Goal 描述你的目标" onClick={() => pickSkill("Goal")} className={`${menuRow} rounded-2xl`}>
          <span className="text-[#e6e6eb]">
            <IconTarget size={17} />
          </span>
          <span className="font-medium">Goal</span>
          <span className="text-[var(--dim)]">描述你的目标</span>
        </button>
        <div className="mx-2 my-1.5 h-px bg-white/5" />
        {skillCandidates.official.map((skill) => (
          <button
            key={skill.name}
            type="button"
            role="menuitem"
            aria-label={`使用技能 ${skill.name}`}
            onClick={() => pickSkill(skill.name)}
            className={`${menuRow} items-start rounded-2xl`}
          >
            <span className="mt-0.5 text-[#e6e6eb]">
              <IconWand size={16} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 font-medium">
                {skill.name}
                <span className="rounded bg-white/10 px-1 py-px text-[10px] font-normal text-[#c9c9d1]">官方</span>
              </span>
              <span className="mt-0.5 line-clamp-1 text-xs text-[var(--dim)]">{skill.desc}</span>
            </span>
          </button>
        ))}
        {skillCandidates.custom.map((skill) => (
          <button
            key={skill.id}
            type="button"
            role="menuitem"
            aria-label={`使用自定义技能 ${skill.name}`}
            onClick={() => pickSkill(skill.name, skill.template)}
            className={`${menuRow} items-start rounded-2xl`}
          >
            <span className="mt-0.5 text-cyan-300">
              <IconWand size={16} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 font-medium">
                {skill.name}
                <span className="rounded bg-cyan-400/15 px-1 py-px text-[10px] font-normal text-cyan-300">自定义</span>
              </span>
              <span className="mt-0.5 line-clamp-1 text-xs text-[var(--dim)]">
                {skill.description || skill.template}
              </span>
            </span>
          </button>
        ))}
        {skillCandidates.official.length === 0 && skillCandidates.custom.length === 0 && (
          <p className="px-3.5 py-3 text-sm text-[var(--dim)]">没有匹配的技能，换个关键词或新建一个。</p>
        )}
      </div>
      <div className="border-t border-white/5 p-1.5">
        <button
          type="button"
          aria-label="新建技能"
          onClick={() => {
            setMenu(null);
            setSkillError("");
            setSkillModal("create");
          }}
          className={`${menuRow} rounded-2xl`}
        >
          <IconPlus size={16} />
          <span className="flex-1">新建技能</span>
          <span className="text-[var(--dim)]">›</span>
        </button>
        <button
          type="button"
          aria-label="管理技能"
          onClick={() => {
            setMenu(null);
            setSkillModal("manage");
            void fetchSkills();
          }}
          className={`${menuRow} rounded-2xl`}
        >
          <IconListManage size={16} />
          <span className="flex-1">管理技能</span>
        </button>
      </div>
    </div>
  );

  const renderSettings = () => (
    <div className={popover} role="dialog" aria-label="创作设置">
      <div className="flex items-center gap-5 border-b border-white/5 px-4 pt-3">
        {(
          [
            { kind: "video", label: "视频" },
            { kind: "image", label: "图片" },
            { kind: "3d", label: "3D 模型" },
          ] as Array<{ kind: Settings["mediaKind"]; label: string }>
        ).map((tab) => (
          <button
            key={tab.kind}
            type="button"
            aria-label={`创作类型 ${tab.label}`}
            aria-pressed={settings.mediaKind === tab.kind}
            onClick={() =>
              setSettings((s) => ({ ...s, mediaKind: tab.kind, model: "智能模型" }))
            }
            className={`border-b-2 pb-2.5 text-sm transition ${
              settings.mediaKind === tab.kind
                ? "border-white font-semibold text-white"
                : "border-transparent text-[var(--dim)] hover:text-white"
            }`}
          >
            {tab.label}
          </button>
        ))}
        <span className="flex-1" />
        <button type="button" aria-label="关闭创作设置" onClick={() => setMenu(null)} className={iconBtn}>
          <IconX size={15} />
        </button>
      </div>
      <div className="agent-scroll max-h-[52dvh] overflow-y-auto p-3">
        <div className="grid grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-3">
          <div>
            <p className="px-1 pb-1.5 text-[11px] text-[var(--dim)]">模型</p>
            <div className="space-y-1">
              {MODELS[settings.mediaKind].map((model) => (
                <button
                  key={model}
                  type="button"
                  aria-label={`模型 ${agentModelLabel(model)}`}
                  aria-pressed={settings.model === model}
                  onClick={() => setSettings((s) => ({ ...s, model }))}
                  className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2.5 text-left text-[13px] transition ${
                    settings.model === model ? "bg-white/10 font-medium text-white" : "text-[#c9c9d1] hover:bg-white/5"
                  }`}
                >
                  <span className="shrink-0 text-[var(--dim)]">
                    <IconCube size={15} />
                  </span>
                  <span className="min-w-0 flex-1 leading-snug">{agentModelLabel(model)}</span>
                  {settings.model === model && <IconCheck size={14} />}
                </button>
              ))}
            </div>
            {settings.mediaKind === "3d" && (
              <p className="px-1 pt-2 text-[11px] leading-relaxed text-[var(--dim)]">
                3D 需求会以 3D 风格渲染图节点呈现在画布上。
              </p>
            )}
          </div>
          <div>
            <p className="px-1 pb-1.5 text-[11px] text-[var(--dim)]">比例</p>
            <div className="grid grid-cols-5 gap-1 rounded-2xl bg-black/30 p-1.5">
              {ASPECTS.map((aspect) => {
                const rect = aspectRect(aspect);
                const active = settings.aspect === aspect;
                return (
                  <button
                    key={aspect}
                    type="button"
                    aria-label={`比例 ${aspect}`}
                    aria-pressed={active}
                    onClick={() => setSettings((s) => ({ ...s, aspect }))}
                    className={`flex flex-col items-center gap-1 whitespace-nowrap rounded-xl px-0 py-2 text-[10px] transition ${
                      active ? "bg-white/12 font-semibold text-white" : "text-[#c9c9d1] hover:bg-white/5"
                    }`}
                  >
                    <span className="grid h-5 place-items-center">
                      {aspect === "智能" ? (
                        <IconCube size={15} />
                      ) : (
                        <span
                          className="rounded-[3px] border-[1.5px] border-current"
                          style={{ width: rect.w, height: rect.h }}
                        />
                      )}
                    </span>
                    {aspect}
                  </button>
                );
              })}
            </div>
            <p className="px-1 pb-1.5 pt-3 text-[11px] text-[var(--dim)]">清晰度</p>
            <div className="grid grid-cols-4 gap-1 rounded-2xl bg-black/30 p-1.5">
              {RESOLUTIONS.map((res) => (
                <button
                  key={res}
                  type="button"
                  aria-label={`清晰度 ${res}`}
                  aria-pressed={settings.resolution === res}
                  onClick={() => setSettings((s) => ({ ...s, resolution: res }))}
                  className={`whitespace-nowrap rounded-xl px-0.5 py-2 text-[11px] transition ${
                    settings.resolution === res
                      ? "bg-white/12 font-semibold text-white"
                      : "text-[#c9c9d1] hover:bg-white/5"
                  }`}
                >
                  {res}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-3 grid grid-cols-3 gap-3 border-t border-white/5 pt-3">
          <div>
            <p className="px-1 pb-1.5 text-[11px] text-[var(--dim)]">时长</p>
            <div className="flex rounded-full bg-black/30 p-0.5">
              {[5, 10, 15, 20, 30].map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-label={`时长 ${d} 秒`}
                  aria-pressed={settings.duration === d}
                  onClick={() => setSettings((s) => ({ ...s, duration: d }))}
                  className={`flex-1 rounded-full px-1 py-1.5 text-xs ${settings.duration === d ? "bg-white font-semibold text-black" : "text-[#c9c9d1]"}`}
                >
                  {d}s
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="px-1 pb-1.5 text-[11px] text-[var(--dim)]">生成数量</p>
            <div className="flex rounded-full bg-black/30 p-0.5">
              {[1, 2, 4].map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`生成数量 ${c}`}
                  aria-pressed={settings.count === c}
                  onClick={() => setSettings((s) => ({ ...s, count: c }))}
                  className={`flex-1 rounded-full px-1 py-1.5 text-xs ${settings.count === c ? "bg-white font-semibold text-black" : "text-[#c9c9d1]"}`}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
          <div>
            <p className="px-1 pb-1.5 text-[11px] text-[var(--dim)]">风格</p>
            <select
              aria-label="风格"
              value={settings.style}
              onChange={(e) => setSettings((s) => ({ ...s, style: e.target.value }))}
              className="w-full rounded-full bg-black/30 px-2.5 py-2 text-xs text-[#e6e6eb] outline-none"
            >
              {STYLES.map((style) => (
                <option key={style || "none"} value={style}>
                  {style || "智能风格"}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>
    </div>
  );

  const renderNodePicker = (kind: "canvasAdd" | "assetAdd") => {
    const list = kind === "assetAdd" ? assetNodes : nodes;
    return (
      <div className={popover} role="dialog" aria-label={kind === "assetAdd" ? "从资产库添加" : "从画布添加"}>
        <p className="border-b border-white/5 px-4 py-3 text-sm font-medium">
          {kind === "assetAdd" ? "从资产库添加" : "从画布添加"}
          <span className="ml-2 text-xs font-normal text-[var(--dim)]">多选后作为 @主体引用</span>
        </p>
        <div className="agent-scroll max-h-[42dvh] overflow-y-auto p-1.5">
          {list.length === 0 ? (
            <p className="px-3 py-3 text-sm text-[var(--dim)]">
              {kind === "assetAdd" ? "资产库还是空的，先生成或上传媒体。" : "画布上还没有节点。"}
            </p>
          ) : (
            list.map((node) => {
              const isChecked = checked.includes(node.id);
              return (
                <button
                  key={node.id}
                  type="button"
                  aria-label={`选择节点 ${node.title}`}
                  aria-pressed={isChecked}
                  onClick={() =>
                    setChecked((cur) => (isChecked ? cur.filter((id) => id !== node.id) : [...cur, node.id]))
                  }
                  className={`${menuRow} rounded-2xl`}
                >
                  <span
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border ${
                      isChecked ? "border-cyan-300 bg-cyan-300 text-black" : "border-white/25 text-transparent"
                    }`}
                  >
                    <IconCheck size={12} />
                  </span>
                  {node.type === "image" && node.mediaUrl ? (
                    <MediaImg src={node.thumbUrl || node.mediaUrl} alt="" loading="lazy" decoding="async" className="h-9 w-12 shrink-0 rounded-md object-cover" />
                  ) : (
                    <span className="grid h-9 w-12 shrink-0 place-items-center rounded-md bg-white/5 text-[var(--dim)]">
                      {node.type === "video" ? <IconVideo size={16} /> : <IconImage size={16} />}
                    </span>
                  )}
                  <span className="min-w-0 flex-1 truncate">{node.title}</span>
                </button>
              );
            })
          )}
        </div>
        <div className="flex items-center gap-2 border-t border-white/5 p-2.5">
          <span className="flex-1 px-1 text-xs text-[var(--dim)]">已选 {checked.length} 个</span>
          <button
            type="button"
            aria-label="取消添加引用"
            onClick={() => {
              setChecked([]);
              setMenu(null);
            }}
            className="rounded-full border border-white/10 px-4 py-2 text-sm hover:bg-white/5"
          >
            取消
          </button>
          <button
            type="button"
            aria-label="添加选中的引用"
            onClick={() => {
              const picked = nodes.filter((n) => checked.includes(n.id));
              picked.forEach(addReference);
              if (picked.length) {
                setInput((cur) => {
                  const tokens = picked.map((n) => `@${n.title}`).filter((t) => !cur.includes(t));
                  return tokens.length ? `${cur}${cur && !cur.endsWith(" ") ? " " : ""}${tokens.join(" ")} ` : cur;
                });
              }
              setChecked([]);
              setMenu(null);
              textareaRef.current?.focus();
            }}
            className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-black hover:brightness-90"
          >
            添加引用
          </button>
        </div>
      </div>
    );
  };

  return (
    <aside
      aria-label="Agent 创作面板"
      className="agent-panel-in glass-strong absolute right-0 top-0 z-40 flex h-full w-full flex-col border-l pb-safe sm:w-[420px]"
    >
      {/* header */}
      <div className="relative flex items-center gap-1 px-3 pb-2 pt-safe-offset-3">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-cyan-400/15 text-cyan-300">
          <IconBot size={17} />
        </span>
        <h2 className="min-w-0 flex-1 truncate px-1 text-[15px] font-semibold">{sessionTitle}</h2>
        <button
          type="button"
          aria-label="历史会话"
          title="历史会话"
          onClick={() => setMenu(menu === "history" ? null : "history")}
          className={iconBtn}
        >
          <IconHistory size={17} />
        </button>
        <button type="button" aria-label="新会话" title="新会话" onClick={newSession} className={iconBtn}>
          <IconPenSquare size={16} />
        </button>
        <button type="button" aria-label="关闭 Agent 面板" title="关闭，回到画布" onClick={onClose} className={iconBtn}>
          <IconX size={17} />
        </button>
        {menu === "history" && (
          <div className="absolute right-3 top-full z-30 w-72 overflow-hidden rounded-3xl glass-strong shadow-2xl" role="menu" aria-label="历史会话列表">
            <button type="button" role="menuitem" aria-label="开始新会话" onClick={newSession} className={menuRow}>
              <IconPlus size={15} /> 新会话
            </button>
            <div className="mx-3 h-px bg-white/5" />
            <div className="agent-scroll max-h-72 overflow-y-auto p-1.5">
              {sessions.length === 0 ? (
                <p className="px-3 py-2.5 text-sm text-[var(--dim)]">还没有历史会话，发送第一条想法后会出现在这里。</p>
              ) : (
                sessions.map((session) => (
                  <button
                    key={session.id}
                    type="button"
                    role="menuitem"
                    aria-label={`打开会话 ${session.title}`}
                    onClick={() => openSession(session.id)}
                    className={`${menuRow} rounded-2xl ${session.id === sessionId ? "bg-white/8" : ""}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{session.title}</span>
                      <span className="block text-[11px] text-[var(--dim)]">
                        {new Date(session.updatedAt).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                        {" · "}
                        {session.messageCount} 条
                      </span>
                    </span>
                    {session.id === sessionId && <IconCheck size={14} />}
                  </button>
                ))
              )}
            </div>
          </div>
        )}
      </div>

      {/* messages / empty state */}
      <div ref={scrollRef} className="agent-scroll min-h-0 flex-1 overflow-y-auto px-4">
        {messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-2 pb-16 text-center">
            <h3 className="text-[26px] font-semibold leading-snug tracking-wide">探索更多专业创作模式</h3>
            <div className="mt-6 flex max-w-[340px] flex-wrap items-center justify-center gap-2.5">
              {PILLS.map((pill) => (
                <button
                  key={pill}
                  type="button"
                  aria-label={`使用技能 ${pill}`}
                  onClick={() => pickSkill(pill)}
                  className="rounded-full border border-white/8 bg-[#222228] px-4 py-2.5 text-sm text-[#e6e6eb] transition hover:bg-[#2b2b33] active:scale-[0.98]"
                >
                  / {pill}
                </button>
              ))}
            </div>
            <p className="mt-7 max-w-[300px] text-[13px] leading-relaxed text-[var(--dim)]">
              点一个技能，或在下面打字、点麦克风直接说。全自动模式一句话下单，Agent 自主建节点、分批生成、合成成片并做封面。
            </p>
          </div>
        ) : (
          <div className="space-y-4 py-3">
            {messages.map((message) => {
              const run = message.runId ? runById.get(message.runId) : undefined;
              const queueIdx = run ? (queueIndexByRunId.get(run.id) ?? 0) : 0;
              if (message.role === "progress") {
                return (
                  <div key={message.id} className="flex items-start gap-2.5 pl-1 text-[13px] text-[var(--dim)]">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300" />
                    <span className="leading-relaxed">{message.content}</span>
                  </div>
                );
              }
              if (message.role === "agent") {
                return (
                  <div key={message.id} className="flex items-start gap-2.5">
                    <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full bg-cyan-400/15 text-cyan-300">
                      <IconSparkles size={14} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="whitespace-pre-wrap text-sm leading-relaxed text-[#e6e6eb]">
                        {message.content}
                      </p>
                      {renderLocateChips(message.content)}
                    </div>
                  </div>
                );
              }
              return (
                <div key={message.id} className="flex flex-col items-end">
                  <div className="max-w-[88%] rounded-3xl rounded-br-lg bg-[#26262e] px-4 py-3">
                    {message.attachments.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {message.attachments.map((att) =>
                          att.type.startsWith("video") ? (
                            <video key={att.url} src={att.url.includes("#") ? att.url : `${att.url}#t=0.1`} muted playsInline preload="metadata" className="h-16 w-24 rounded-xl object-cover" />
                          ) : (
                            <img key={att.url} src={att.url} alt={att.name} loading="lazy" decoding="async" className="h-16 w-24 rounded-xl object-cover" />
                          ),
                        )}
                      </div>
                    )}
                    <p className="whitespace-pre-wrap text-sm leading-relaxed">{message.content}</p>
                    {message.references.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {message.references.map((ref) => (
                          <button
                            key={ref.nodeId}
                            type="button"
                            aria-label={`在画布上定位 @${ref.title}`}
                            onClick={() => onLocateNode(ref.nodeId)}
                            className="flex items-center gap-1.5 rounded-full bg-cyan-400/15 py-0.5 pl-1 pr-2 text-[11px] text-cyan-200 hover:bg-cyan-400/25"
                          >
                            {referenceThumb(ref) ? (
                              <img src={referenceThumb(ref)} alt="" loading="lazy" decoding="async" className="h-5 w-7 rounded-full object-cover" />
                            ) : null}
                            @{ref.title}
                            <span className="text-cyan-300/70">{NODE_TYPE_LABEL[ref.type]}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {message.settings && (
                      <p className="mt-2 text-[11px] text-[var(--dim)]">
                        {MODE_LABEL[message.settings.mode]}
                        {" · 权限 "}
                        {PERMISSION_META[message.settings.permission ?? "auto"].label}
                        {" · "}
                        {agentModelLabel(message.settings.model)}
                        {" · 比例 "}
                        {message.settings.aspect}
                        {" · "}
                        {message.settings.resolution}
                        {message.settings.style ? ` · ${message.settings.style}` : ""}
                        {message.settings.studio
                          ? ` · 短剧 ${message.settings.studio.episodes} 集${message.settings.studio.genres.length ? ` · ${message.settings.studio.genres.join("、")}` : ""} · ${message.settings.studio.market === "overseas" ? "出海英文台词" : "国内"} · 单集 ${message.settings.studio.episodeDuration}s`
                          : ""}
                      </p>
                    )}
                  </div>
                  {run && (() => {
                    const dm = directMetaOf(run);
                    const directRunning = run.status === "running" || run.status === "queued";
                    const directStages = dm
                      ? computeDirectStages({ ...dm, running: directRunning, status: run.status })
                      : null;
                    return (
                      <AgentTaskCard
                        planLabel={
                          dm
                            ? `${MODE_LABEL[run.mode]} · 直连 Muse（无需空间）`
                            : `${MODE_LABEL[run.mode]} · 按六步流程推进（权限：${PERMISSION_META[permission].label}）`
                        }
                        pendingLabel={
                          permission === "confirm-generate"
                            ? "生成前确认：建好节点后停下等你确认再生成"
                            : nodes.filter((n) => n.review === "pending").length > 0
                              ? `${nodes.filter((n) => n.review === "pending").length} 个节点待确认（节点卡上确认/弃用/重拍）`
                              : "无待确认项"
                        }
                        progressLabel={
                          run.status === "queued"
                            ? queueIdx === 0
                              ? "排队中，马上开始"
                              : `排队中 · 前面还有 ${queueIdx} 条`
                            : run.status === "running"
                              ? run.progress || "执行中"
                              : run.status === "done"
                                ? dm
                                  ? (dm.createdNodes ?? 0) > 0
                                    ? dm.mediaAttached > 0
                                      ? `已完成：已建 ${dm.createdNodes} 个节点、回填 ${dm.mediaAttached} 个生成媒体`
                                      : `已建 ${dm.createdNodes} 个节点（未收到生成媒体）`
                                    : dm.ackOnly
                                      ? "已收到 Muse 文字回复（未建节点）"
                                      : "已收到 Muse 文字回复（未建节点）"
                                  : "已完成"
                                : run.status === "cancelled"
                                  ? "已停止，已生成的结果保留"
                                  : `已暂停：${run.error || "运行失败，可重试"}`
                        }
                        resultLabel={
                          dm
                            ? (dm.createdNodes ?? 0) > 0
                              ? `已在画布建 ${dm.createdNodes} 个节点${dm.createdEdges ? `、${dm.createdEdges} 条连线` : ""}${dm.mediaAttached ? ` · 回填 ${dm.mediaAttached} 个生成媒体` : ""}`
                              : "暂未建节点"
                            : nodes.length
                              ? `画布共 ${nodes.length} 个节点，最新「${nodes[nodes.length - 1]?.title ?? ""}」`
                              : "结果将落到画布新节点"
                        }
                        flowIndex={
                          dm && directStages
                            ? directStages.complete
                              ? 5
                              : directStages.generate
                                ? 4
                                : directStages.nodes
                                  ? 3
                                  : directStages.planning
                                    ? 2
                                    : 1
                            : run.status === "done"
                              ? 5
                              : run.status === "queued"
                                ? 0
                                : /合成|封面|成片/.test(run.progress)
                                  ? 4
                                  : /生成|样片/.test(run.progress)
                                    ? 3
                                    : /建节点|节点/.test(run.progress)
                                      ? 2
                                      : 1
                        }
                        onLocateResult={
                          nodes.length
                            ? () => {
                                const last = nodes[nodes.length - 1];
                                if (last) onLocateNode(last.id);
                              }
                            : undefined
                        }
                      />
                    );
                  })()}
                  {run && run.mode === "fullauto" && renderFullAutoStages(run)}
                  {run && (run.status === "queued" || run.status === "running") && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 pr-1 text-[13px] text-cyan-200" role="status">
                      <span aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-cyan-300/25 border-t-cyan-300" />
                      <span className="min-w-0">
                        {run.status === "running"
                          ? run.progress
                          : queueIdx === 0
                            ? "排队中，马上开始…"
                            : `排队等并行槽位 · 前面还有 ${queueIdx} 条，有槽位自动执行`}
                      </span>
                      <span className="text-[var(--dim)]">
                        {Math.max(0, Math.floor((now - new Date(run.createdAt).getTime()) / 1000))}s
                      </span>
                      {run.mode === "fullauto" && (
                        <button
                          type="button"
                          aria-label="停止全自动"
                          onClick={() => void stopFullAuto(run)}
                          disabled={stopping}
                          className="flex min-h-10 items-center gap-1.5 rounded-full border border-rose-300/40 bg-rose-500/15 px-3.5 py-1.5 text-[13px] font-medium text-rose-100 transition hover:bg-rose-500/25 active:scale-[0.98] disabled:opacity-50"
                        >
                          <IconStop size={12} />
                          {stopping ? "正在停止…" : "停止全自动"}
                        </button>
                      )}
                    </div>
                  )}
                  {run && run.status === "failed" && (
                    <div className="mt-2 max-w-[88%] rounded-2xl border border-rose-300/25 bg-[#1c1116] px-3.5 py-2.5">
                      <p className="text-[13px] font-medium text-rose-200">
                        {run.mode === "fullauto" ? "全自动已暂停" : "Agent 运行失败"}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-[#d8d8de]">
                        {run.error || "没有返回原因，再试一次。"}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {run.mode === "fullauto" && (
                          <button
                            type="button"
                            aria-label="继续全自动，复用已完成节点续跑"
                            onClick={() => retryRun(run, true)}
                            disabled={sending}
                            className="flex min-h-10 items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-[13px] font-semibold text-black transition hover:brightness-90 disabled:opacity-50"
                          >
                            <IconBolt size={13} />
                            继续全自动（复用已完成）
                          </button>
                        )}
                        <button
                          type="button"
                          aria-label="重试发送这条需求"
                          onClick={() => retryRun(run)}
                          disabled={sending}
                          className={`min-h-10 rounded-full px-4 py-1.5 text-[13px] font-semibold transition disabled:opacity-50 ${
                            run.mode === "fullauto"
                              ? "border border-white/20 text-white hover:bg-white/10"
                              : "bg-white text-black hover:brightness-90"
                          }`}
                        >
                          重试发送
                        </button>
                      </div>
                    </div>
                  )}
                  {run && run.status === "cancelled" && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 pr-1 text-[13px] text-[var(--dim)]" role="status">
                      <span>已停止，已生成的结果保留在画布上</span>
                      {run.mode === "fullauto" && (
                        <button
                          type="button"
                          aria-label="继续全自动，复用已完成节点续跑"
                          onClick={() => retryRun(run, true)}
                          disabled={sending}
                          className="flex min-h-10 items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-[13px] font-semibold text-black transition hover:brightness-90 disabled:opacity-50"
                        >
                          <IconBolt size={13} />
                          继续全自动
                        </button>
                      )}
                    </div>
                  )}
                  {run && run.status === "done" && (() => {
                    const dm = directMetaOf(run);
                    if (dm) {
                      const created = dm.createdNodes ?? 0;
                      if (created > 0) {
                        return (
                          <p className="mt-1.5 flex items-center gap-1 pr-1 text-[11px] text-emerald-300">
                            <IconCheck size={11} /> 已完成：画布上已建 {created} 个节点
                            {dm.mediaAttached > 0
                              ? `，回填 ${dm.mediaAttached} 个生成媒体`
                              : (dm.waitingNodeIds?.length ?? 0) > 0
                                ? "，暂未收到生成媒体"
                                : ""}
                          </p>
                        );
                      }
                      return (
                        <p className="mt-1.5 flex items-center gap-1 pr-1 text-[11px] text-[var(--dim)]">
                          已收到 Muse 文字回复（未建节点）{dm.ackOnly ? " · 等待后续生成超时" : ""}
                        </p>
                      );
                    }
                    return (
                      <p className="mt-1.5 flex items-center gap-1 pr-1 text-[11px] text-emerald-300">
                        <IconCheck size={11} /> 已完成，节点在画布上
                      </p>
                    );
                  })()}
                  {run && (() => {
                    const dm = directMetaOf(run);
                    if (!dm || !dm.draftFallback || (dm.createdNodes ?? 0) > 0) return null;
                    const reply = [...messages]
                      .reverse()
                      .find((m) => m.runId === run.id && m.role === "agent" && m.content.trim());
                    if (!reply) return null;
                    return (
                      <button
                        type="button"
                        aria-label="按此文字建草稿节点"
                        title="把 Muse 的文字回复建成一个标注为草稿的本地文本节点"
                        onClick={() => {
                          const res = enqueueDraftNodeFromReply(canvasId, run.id, reply.content);
                          notifyDirectCanvasOps();
                          showToast(
                            res.created
                              ? "已把这段文字建成本地草稿节点（标题标注为草稿）"
                              : "草稿节点已在画布上",
                          );
                          void fetchData();
                        }}
                        className="mt-2 flex min-h-10 items-center gap-1.5 rounded-full border border-white/20 px-3.5 py-1.5 text-[13px] font-medium text-white transition hover:bg-white/10 active:scale-[0.98]"
                      >
                        <IconPenSquare size={13} /> 按此文字建草稿节点
                      </button>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 多任务并行： up to 4 runs execute at once; 补充 starts
          immediately, overflow queues for a free slot. */}
      {activeRuns.length > 0 && (
        <div className="px-3 pt-1">
          <div
            className="rounded-2xl border border-cyan-300/20 bg-cyan-400/8 px-3.5 py-2.5"
            role="status"
            aria-label={`Agent 并行任务，共 ${activeRuns.length} 条`}
          >
            <p className="text-xs font-medium text-cyan-100">
              并行任务 · 共 {activeRuns.length} 条
              <span className="ml-1.5 font-normal text-[var(--dim)]">
                最多 4 个同时执行，执行中直接补充要求会并行启动，不用等
              </span>
            </p>
            <div className="mt-1.5 space-y-1">
              {activeRuns.map((run, i) => {
                const msg = messages.find((m) => m.id === run.userMessageId);
                return (
                  <p key={run.id} className="flex items-center gap-2 text-xs text-[#c9c9d1]">
                    <span
                      className={`shrink-0 rounded-full px-2 py-px text-[10px] font-medium ${
                        run.status === "running"
                          ? "bg-cyan-300 text-[#04121d]"
                          : "bg-white/10 text-[#c9c9d1]"
                      }`}
                    >
                      {run.status === "running" ? `并行执行中 ${i + 1}` : "排队等槽位"}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {msg ? msg.content.replace(/\s+/g, " ").slice(0, 48) : run.progress}
                    </span>
                    {run.mode === "fullauto" && (
                      <span className="shrink-0 rounded-full bg-cyan-400/15 px-2 py-px text-[10px] font-medium text-cyan-200">
                        全自动
                      </span>
                    )}
                  </p>
                );
              })}
            </div>
            {activeRun?.mode === "fullauto" && (
              <button
                type="button"
                aria-label="停止全自动"
                onClick={() => void stopFullAuto(activeRun)}
                disabled={stopping}
                className="mt-2 flex min-h-10 items-center gap-1.5 rounded-full border border-rose-300/40 bg-rose-500/15 px-3.5 py-1.5 text-[13px] font-medium text-rose-100 transition hover:bg-rose-500/25 active:scale-[0.98] disabled:opacity-50"
              >
                <IconStop size={12} />
                {stopping ? "正在停止…" : "停止全自动（已生成的保留）"}
              </button>
            )}
          </div>
        </div>
      )}

      {/* composer */}
      <div className="px-3 pb-safe-offset-2 pt-1">
        <div className="relative rounded-[26px] border border-white/10 bg-[#1b1b21] p-3 shadow-[0_18px_44px_rgba(0,0,0,0.5)]">
          {menu === "skills" && renderSkillMenu()}
          {menu === "settings" && renderSettings()}
          {(menu === "canvasAdd" || menu === "assetAdd") && renderNodePicker(menu)}
          {menu === "add" && (
            <div className={popover} role="menu" aria-label="添加参考">
              <p className="px-4 pb-1 pt-3 text-xs text-[var(--dim)]">从本地、画布或资产库添加</p>
              <div className="p-1.5">
                <button
                  type="button"
                  role="menuitem"
                  aria-label="从本地上传图片或视频"
                  onClick={() => fileRef.current?.click()}
                  className={`${menuRow} rounded-2xl`}
                >
                  <IconUpload size={16} />
                  <span className="flex-1">从本地上传</span>
                  <span className="text-xs text-[var(--dim)]">图片 / 视频</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  aria-label="从画布添加节点引用"
                  onClick={() => {
                    setChecked([]);
                    setMenu("canvasAdd");
                  }}
                  className={`${menuRow} rounded-2xl`}
                >
                  <IconCube size={16} />
                  <span className="flex-1">从画布添加</span>
                  <span className="text-xs text-[var(--dim)]">{nodes.length} 个节点</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  aria-label="从资产库添加引用"
                  onClick={() => {
                    setChecked([]);
                    setMenu("assetAdd");
                  }}
                  className={`${menuRow} rounded-2xl`}
                >
                  <IconImage size={16} />
                  <span className="flex-1">从资产库添加</span>
                  <span className="text-xs text-[var(--dim)]">{assetNodes.length} 个资产</span>
                </button>
              </div>
            </div>
          )}
          {menu === "at" && (
            <div className={popover} role="menu" aria-label="引用参考节点">
              <p className="px-4 pb-1 pt-3 text-xs text-[var(--dim)]">引用参考（@添加主体）</p>
              <div className="agent-scroll max-h-[42dvh] overflow-y-auto p-1.5">
                {nodes.length === 0 ? (
                  <p className="px-3 py-2.5 text-sm text-[var(--dim)]">画布上还没有节点，先建一个角色或图片节点再引用。</p>
                ) : (
                  nodes.map((node) => (
                    <button
                      key={node.id}
                      type="button"
                      role="menuitem"
                      aria-label={`引用节点 ${node.title}`}
                      onClick={() => insertReference(node)}
                      className={`${menuRow} rounded-2xl`}
                    >
                      {node.type === "image" && node.mediaUrl ? (
                        <MediaImg src={node.thumbUrl || node.mediaUrl} alt="" loading="lazy" decoding="async" className="h-9 w-12 shrink-0 rounded-md object-cover" />
                      ) : (
                        <span className="grid h-9 w-12 shrink-0 place-items-center rounded-md bg-white/5 text-[var(--dim)]">
                          {node.type === "video" ? <IconVideo size={16} /> : <IconImage size={16} />}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate">@{node.title}</span>
                      {references.some((r) => r.nodeId === node.id) && <IconCheck size={14} />}
                    </button>
                  ))
                )}
              </div>
            </div>
          )}
          {menu === "mode" && (
            <div className="absolute bottom-full right-0 z-30 mb-2 w-72 overflow-hidden rounded-3xl glass-strong shadow-2xl" role="menu" aria-label="生成模式">
              {(
                [
                  {
                    mode: "fullauto",
                    label: "全自动",
                    desc: "一句话下单，Agent 自主走完整链：规划→建节点→分批生成全部媒体→失败自动重试→合成成片→生成封面，中途可插话、可停止",
                  },
                  { mode: "auto", label: "自动模式", desc: "Agent 建节点并生成首批（≤4 图 / ≤2 视频），其余点「立即生成」续跑" },
                  { mode: "confirm", label: "确认模式", desc: "只建节点和提示词，你检查后再点「立即生成」直接生成" },
                ] as Array<{ mode: Settings["mode"]; label: string; desc: string }>
              ).map((item) => (
                <button
                  key={item.mode}
                  type="button"
                  role="menuitem"
                  aria-label={item.label}
                  aria-pressed={settings.mode === item.mode}
                  onClick={() => {
                    setSettings((s) => ({ ...s, mode: item.mode }));
                    setMenu(null);
                  }}
                  className={`${menuRow} items-start`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{item.label}</span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-[var(--dim)]">{item.desc}</span>
                  </span>
                  {settings.mode === item.mode && <IconCheck size={15} />}
                </button>
              ))}
            </div>
          )}
          {inlineMenu?.kind === "slash" && inlineSkillCandidates.length > 0 && (
            <div className={popover} role="menu" aria-label="快捷技能">
              <div className="agent-scroll max-h-[36dvh] overflow-y-auto p-1.5">
                {inlineSkillCandidates.map((skill) => (
                  <button
                    key={skill.name}
                    type="button"
                    role="menuitem"
                    aria-label={`使用技能 ${skill.name}`}
                    onClick={() => pickSkill(skill.name, skill.template)}
                    className={`${menuRow} rounded-2xl`}
                  >
                    <IconWand size={15} />
                    <span className="font-medium">/{skill.name}</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-[var(--dim)]">{skill.desc}</span>
                    <span className="rounded bg-white/10 px-1 py-px text-[10px] text-[#c9c9d1]">
                      {skill.custom ? "自定义" : "官方"}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {inlineMenu?.kind === "at" && inlineNodeCandidates.length > 0 && (
            <div className={popover} role="menu" aria-label="引用节点">
              <div className="agent-scroll max-h-[36dvh] overflow-y-auto p-1.5">
                {inlineNodeCandidates.map((node) => (
                  <button
                    key={node.id}
                    type="button"
                    role="menuitem"
                    aria-label={`引用节点 ${node.title}`}
                    onClick={() => insertReference(node)}
                    className={`${menuRow} rounded-2xl`}
                  >
                    <span className="min-w-0 flex-1 truncate">@{node.title}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {(attachments.length > 0 || references.length > 0 || skillName) && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5">
              {skillName && (
                <span className="flex items-center gap-1 rounded-full bg-white/10 py-1 pl-2.5 pr-1 text-xs">
                  <IconWand size={12} /> /{skillName}
                  <button
                    type="button"
                    aria-label="移除已选技能"
                    onClick={() => {
                      setSkillName("");
                      setSkillTemplate("");
                    }}
                    className="grid h-5 w-5 place-items-center rounded-full hover:bg-white/10"
                  >
                    <IconX size={11} />
                  </button>
                </span>
              )}
              {references.map((ref) => (
                <span key={ref.nodeId} className="flex items-center gap-1.5 rounded-full bg-cyan-400/15 py-1 pl-1.5 pr-1 text-xs text-cyan-100">
                  {referenceThumb(ref) ? (
                    <img src={referenceThumb(ref)} alt="" loading="lazy" decoding="async" className="h-6 w-9 rounded-full object-cover" />
                  ) : null}
                  <span className="max-w-36 truncate">@{ref.title}</span>
                  <span className="shrink-0 text-[10px] text-cyan-300/80">{NODE_TYPE_LABEL[ref.type]}</span>
                  <button
                    type="button"
                    aria-label={`移除引用 ${ref.title}`}
                    onClick={() => setReferences((list) => list.filter((r) => r.nodeId !== ref.nodeId))}
                    className="grid h-5 w-5 place-items-center rounded-full hover:bg-white/10"
                  >
                    <IconX size={11} />
                  </button>
                </span>
              ))}
              {attachments.map((att, i) => (
                <span key={`${att.url}-${i}`} className="relative overflow-hidden rounded-xl">
                  {att.type.startsWith("video") ? (
                    <video src={att.url.includes("#") ? att.url : `${att.url}#t=0.1`} muted playsInline preload="metadata" className="h-14 w-20 object-cover" />
                  ) : (
                    <img src={att.url} alt={att.name} loading="lazy" decoding="async" className="h-14 w-20 object-cover" />
                  )}
                  <button
                    type="button"
                    aria-label={`移除附件 ${att.name}`}
                    onClick={() => setAttachments((list) => list.filter((_, idx) => idx !== i))}
                    className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-white"
                  >
                    <IconX size={11} />
                  </button>
                  {att.nodeId ? (
                    <span className="absolute bottom-1 left-1 rounded-full bg-black/70 px-1.5 py-px text-[10px] text-emerald-300">已建节点</span>
                  ) : (
                    <button
                      type="button"
                      aria-label={`把附件 ${att.name} 建成画布节点`}
                      onClick={() => {
                        const nodeId = onCreateMediaNode(att);
                        if (nodeId) {
                          setAttachments((list) => list.map((a, idx) => (idx === i ? { ...a, nodeId } : a)));
                        }
                      }}
                      className="absolute bottom-1 left-1 rounded-full bg-black/70 px-1.5 py-px text-[10px] text-white hover:bg-black/90"
                    >
                      建节点
                    </button>
                  )}
                </span>
              ))}
              {uploading && <span className="text-xs text-[var(--dim)]">上传中…</span>}
            </div>
          )}

          <textarea
            ref={textareaRef}
            aria-label="Agent 输入框：输入想法、剧本或上传参考"
            {...FIELDS.sendAgentMessage.content}
            value={input}
            rows={3}
            placeholder={
              activeRun
                ? "Agent 并行执行中…直接补充要求（打字或点麦克风说话），发送后并行启动，不用等"
                : "输入想法、剧本，或点麦克风直接说；支持“/”技能、@添加主体，全自动一句话跑完整链"
            }
            onChange={(e) => onInputChange(e.target.value, e.target.selectionStart ?? e.target.value.length)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void handleSend();
              }
              if (e.key === "Escape") {
                setMenu(null);
                setInlineMenu(null);
              }
            }}
            className="w-full resize-none bg-transparent px-1.5 py-1 text-[15px] leading-relaxed outline-none placeholder:text-[#7a7a85]"
          />

          <div className="mt-1 flex flex-wrap items-center gap-1">
            <button
              type="button"
              aria-label="添加参考：从本地、画布或资产库添加"
              title="从本地、画布或资产库添加"
              aria-expanded={menu === "add"}
              onClick={() => setMenu(menu === "add" ? null : "add")}
              className={`${iconBtn} ${menu === "add" ? "bg-white/10 text-white" : ""}`}
            >
              <IconPlus size={19} />
            </button>
            <button
              type="button"
              aria-label="创作设置"
              title="创作设置"
              aria-expanded={menu === "settings"}
              onClick={() => setMenu(menu === "settings" ? null : "settings")}
              className={`${iconBtn} ${menu === "settings" ? "bg-white/10 text-white" : ""}`}
            >
              <IconSliders size={18} />
            </button>
            <button
              type="button"
              aria-label="使用技能"
              title="使用技能"
              aria-expanded={menu === "skills"}
              onClick={() => {
                setMenu(menu === "skills" ? null : "skills");
                void fetchSkills();
              }}
              className={`${iconBtn} ${menu === "skills" ? "bg-white/10 text-white" : ""}`}
            >
              <IconWand size={18} />
            </button>
            <button
              type="button"
              aria-label="引用参考"
              title="引用参考"
              aria-expanded={menu === "at"}
              onClick={() => setMenu(menu === "at" ? null : "at")}
              className={`${iconBtn} ${menu === "at" ? "bg-white/10 text-white" : ""}`}
            >
              <IconAt size={18} />
            </button>
            <VoiceInputButton
              value={input}
              onChange={(text) => {
                setInput(text);
                setInlineMenu(null);
              }}
              autoSend={voiceAutoSend}
              onFinal={(text) => void handleSend(text)}
              showToast={showToast}
              label="语音输入给 Agent"
            />
            <button
              type="button"
              aria-label={`说完自动发送：${voiceAutoSend ? "已开启" : "已关闭"}，点击切换`}
              aria-pressed={voiceAutoSend}
              title="开启后语音说完直接发送给 Agent；关闭时先填入输入框检查"
              onClick={() => {
                setVoiceAutoSend((cur) => !cur);
                showToast(voiceAutoSend ? "说完自动发送已关：语音先填入输入框" : "说完自动发送已开：说完直接发给 Agent");
              }}
              className={`min-h-10 shrink-0 rounded-full px-2.5 py-1.5 text-xs transition ${
                voiceAutoSend
                  ? "bg-cyan-400/20 font-medium text-cyan-100"
                  : "text-[var(--dim)] hover:bg-white/10 hover:text-white"
              }`}
            >
              说完发送{voiceAutoSend ? "·开" : ""}
            </button>
            <span className="flex-1" />
            <button
              type="button"
              aria-label={`生成模式：${MODE_LABEL[settings.mode]}，点击切换`}
              aria-expanded={menu === "mode"}
              onClick={() => setMenu(menu === "mode" ? null : "mode")}
              className={`flex min-h-10 items-center gap-1 rounded-full px-2.5 py-2 text-sm transition hover:bg-white/10 ${
                settings.mode === "fullauto" ? "font-semibold text-cyan-200" : "text-[#e6e6eb]"
              }`}
            >
              {settings.mode === "fullauto" && <IconBolt size={14} />}
              {MODE_LABEL[settings.mode]}
              <IconChevronDown size={14} />
            </button>
            <button
              type="button"
              aria-label="发送给 Agent"
              title="发送（Ctrl+Enter）"
              disabled={sending || !input.trim()}
              onClick={() => void handleSend()}
              className={`grid h-10 w-10 shrink-0 place-items-center rounded-full transition active:scale-95 ${
                input.trim() && !sending
                  ? "bg-white text-black hover:brightness-90"
                  : "bg-[#33333d] text-[#8a8a95]"
              }`}
            >
              {sending ? (
                <span aria-hidden="true" className="h-4 w-4 animate-spin rounded-full border-2 border-black/20 border-t-black" />
              ) : (
                <IconArrowUp size={18} />
              )}
            </button>
          </div>
        </div>
        <p className="pt-1.5 text-center text-[11px] text-[#55555f]">以上内容由 AI 生成</p>
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*,video/*"
        multiple
        aria-label="选择要上传的参考图片或视频"
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          if (files.length) void uploadFiles(files);
          e.target.value = "";
        }}
      />

      {/* create / manage custom skills */}
      {skillModal && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setSkillModal(null)}>
          <div className="w-full max-w-md rounded-3xl border border-white/10 bg-[#1b1b21] p-5 shadow-2xl" role="dialog" aria-label={skillModal === "create" ? "新建技能" : "管理技能"}
            onClick={(e) => e.stopPropagation()}>
            {skillModal === "create" ? (
              <>
                <h3 className="text-base font-semibold">新建技能</h3>
                <p className="mt-1 text-[13px] leading-relaxed text-[var(--dim)]">
                  保存后出现在技能菜单里，选中时 Agent 会按你的提示词模板执行。
                </p>
                <label className="mt-4 block">
                  <span className="mb-1 block text-xs text-[var(--dim)]">技能名称</span>
                  <input
                    aria-label="技能名称"
                    value={newSkill.name}
                    placeholder="如：探店口播"
                    {...FIELDS.createAgentSkill.name}
                    onChange={(e) => setNewSkill((s) => ({ ...s, name: e.target.value }))}
                    className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm outline-none focus:border-cyan-300/40"
                  />
                </label>
                <label className="mt-3 block">
                  <span className="mb-1 block text-xs text-[var(--dim)]">一句话说明</span>
                  <input
                    aria-label="技能说明"
                    value={newSkill.description}
                    placeholder="这个技能是做什么的"
                    {...FIELDS.createAgentSkill.description}
                    onChange={(e) => setNewSkill((s) => ({ ...s, description: e.target.value }))}
                    className="w-full rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm outline-none focus:border-cyan-300/40"
                  />
                </label>
                <label className="mt-3 block">
                  <span className="mb-1 block text-xs text-[var(--dim)]">提示词模板</span>
                  <textarea
                    aria-label="技能提示词模板"
                    value={newSkill.template}
                    rows={5}
                    placeholder="如：按探店口播结构建节点：脚本（钩子→招牌菜特写→价格→地址）+ 分镜图 + 口播音频，语气热情接地气…"
                    {...FIELDS.createAgentSkill.template}
                    onChange={(e) => setNewSkill((s) => ({ ...s, template: e.target.value }))}
                    className="w-full resize-none rounded-xl border border-white/10 bg-black/40 px-3 py-2.5 text-sm leading-relaxed outline-none focus:border-cyan-300/40"
                  />
                </label>
                {skillError && <p className="mt-2 text-[13px] text-rose-300">{skillError}</p>}
                <div className="mt-4 flex gap-2">
                  <button type="button" aria-label="取消新建技能" onClick={() => setSkillModal(null)} className="flex-1 rounded-full border border-white/10 px-4 py-2.5 text-sm hover:bg-white/5">
                    取消
                  </button>
                  <button type="button" aria-label="保存技能" onClick={() => void saveSkill()} className="flex-1 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-black hover:brightness-90">
                    保存技能
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 className="text-base font-semibold">管理技能</h3>
                <p className="mt-1 text-[13px] text-[var(--dim)]">自定义技能可以删除；官方技能不可删除。</p>
                <div className="agent-scroll mt-3 max-h-[50dvh] overflow-y-auto">
                  {customSkills.length === 0 ? (
                    <p className="py-3 text-sm text-[var(--dim)]">还没有自定义技能，点「新建技能」创建第一个。</p>
                  ) : (
                    customSkills.map((skill) => (
                      <div key={skill.id} className="flex items-center gap-2 rounded-2xl px-2 py-2 hover:bg-white/5">
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 text-sm font-medium">
                            {skill.name}
                            <span className="rounded bg-cyan-400/15 px-1 py-px text-[10px] text-cyan-300">自定义</span>
                          </span>
                          <span className="line-clamp-1 text-xs text-[var(--dim)]">{skill.description || skill.template}</span>
                        </span>
                        <button
                          type="button"
                          aria-label={`删除技能 ${skill.name}`}
                          onClick={() =>
                            void api
                              .deleteAgentSkill({ id: skill.id })
                              .then(() => fetchSkills())
                              .then(() => showToast(`技能「${skill.name}」已删除`))
                              .catch(() => showToast("删除失败，再试一次"))
                          }
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[var(--dim)] hover:bg-rose-500/20 hover:text-rose-200"
                        >
                          <IconTrash size={14} />
                        </button>
                      </div>
                    ))
                  )}
                  <div className="my-2 h-px bg-white/5" />
                  {OFFICIAL_SKILLS.map((skill) => (
                    <div key={skill.name} className="flex items-center gap-2 px-2 py-1.5 text-sm text-[#c9c9d1]">
                      <span className="min-w-0 flex-1 truncate">{skill.name}</span>
                      <span className="rounded bg-white/10 px-1 py-px text-[10px]">官方</span>
                    </div>
                  ))}
                </div>
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    aria-label="新建技能"
                    onClick={() => {
                      setSkillError("");
                      setSkillModal("create");
                    }}
                    className="flex-1 rounded-full border border-white/10 px-4 py-2.5 text-sm hover:bg-white/5"
                  >
                    + 新建技能
                  </button>
                  <button type="button" aria-label="关闭管理技能" onClick={() => setSkillModal(null)} className="flex-1 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-black hover:brightness-90">
                    完成
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
